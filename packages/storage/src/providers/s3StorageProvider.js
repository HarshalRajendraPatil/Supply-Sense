import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { isNotFoundError, StorageError } from '../errors.js';
import {
  assertSafeStorageKey,
  buildAttachmentDisposition,
  inspectReadableStream,
  normalizeS3Config,
  sha256Hex,
} from '../utils.js';

/**
 * Converts AWS SDK v3 response bodies (Node stream, Web ReadableStream, or AsyncIterable)
 * into a standard Node.js Readable stream.
 */
function toNodeReadable(body) {
  if (!body) {
    throw new StorageError('Empty response body from object storage', 'STORAGE_ERROR', 502);
  }
  if (typeof body.pipe === 'function') return body;
  if (typeof body.transformToWebStream === 'function') {
    return Readable.fromWeb(body.transformToWebStream());
  }
  if (typeof body[Symbol.asyncIterator] === 'function') {
    return Readable.from(body);
  }
  throw new StorageError('Unsupported stream type from object storage', 'STORAGE_ERROR', 502);
}

/**
 * S3-compatible object storage adapter powered by AWS SDK v3.
 * Works seamlessly with AWS S3, Cloudflare R2, Backblaze B2, Supabase Storage S3, and MinIO.
 *
 * Sets `requestChecksumCalculation: 'WHEN_REQUIRED'` and
 * `responseChecksumValidation: 'WHEN_REQUIRED'` so presigned PUT/GET URLs stay
 * compatible with non-AWS S3 providers (R2, MinIO, B2).
 */
export class S3StorageAdapter {
  /**
   * @param {object} [options={}] - Raw S3 config (normalized unless an injected `client` is used).
   * @param {object} [deps] - Optional test seams for injecting a mock `S3Client` or URL signer.
   */
  constructor(options = {}, { client = null, signUrlFn = getSignedUrl } = {}) {
    this.driverName = 's3';
    this.config = client && options.bucket ? options : normalizeS3Config(options);
    this.signUrlFn = signUrlFn;
    this.client =
      client ||
      new S3Client({
        region: this.config.region,
        ...(this.config.endpoint ? { endpoint: this.config.endpoint } : {}),
        forcePathStyle: Boolean(this.config.forcePathStyle),
        credentials: {
          accessKeyId: this.config.accessKeyId,
          secretAccessKey: this.config.secretAccessKey,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
  }

  get bucket() {
    return this.config.bucket;
  }

  /** Generates a presigned S3 PUT URL for direct browser uploads. */
  async createUploadTarget({ storageKey, mimeType, ttlSeconds }) {
    const safeKey = assertSafeStorageKey(storageKey);
    const expiresIn = Math.max(
      60,
      Math.min(3600, Number(ttlSeconds || this.config.presignExpiresSeconds || 600)),
    );
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: safeKey,
      ContentType: mimeType,
    });
    const url = await this.signUrlFn(this.client, command, { expiresIn });
    return {
      mode: 'presigned_s3',
      method: 'PUT',
      url,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      contentType: mimeType,
    };
  }

  /** Generates a presigned S3 GET URL with a safe attachment `Content-Disposition`. */
  async createPresignedDownloadUrl({ storageKey, fileName, mimeType, ttlSeconds = 300 }) {
    const safeKey = assertSafeStorageKey(storageKey);
    const expiresIn = Math.max(60, Math.min(3600, Number(ttlSeconds || 300)));
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: safeKey,
      ResponseContentDisposition: buildAttachmentDisposition(fileName),
      ...(mimeType ? { ResponseContentType: mimeType } : {}),
    });
    const url = await this.signUrlFn(this.client, command, { expiresIn });
    return {
      mode: 'presigned_s3',
      method: 'GET',
      url,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      contentType: mimeType || null,
      fileName: fileName || 'document',
    };
  }

  /** Uploads a buffer directly to the configured S3 bucket and returns size + SHA-256. */
  async putObject(storageKey, buffer, { contentType = 'application/octet-stream' } = {}) {
    const safeKey = assertSafeStorageKey(storageKey);
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        Body: data,
        ContentType: contentType,
        ContentLength: data.length,
      }),
    );
    return {
      storageKey: safeKey,
      size: data.length,
      sha256: sha256Hex(data),
    };
  }

  /**
   * Inspects an uploaded S3 object in a single pass.
   * When `maxBytes` is supplied, runs `HeadObject` first so oversized objects are rejected
   * without downloading the full body.
   */
  async inspectUploadedObject(storageKey, { maxPeekBytes = 4096, maxBytes = null } = {}) {
    const safeKey = assertSafeStorageKey(storageKey);
    try {
      if (maxBytes !== null && maxBytes > 0) {
        const head = await this.client.send(
          new HeadObjectCommand({
            Bucket: this.bucket,
            Key: safeKey,
          }),
        );
        const contentLength = Number(head.ContentLength || 0);
        if (contentLength > maxBytes) {
          return {
            exists: true,
            oversized: true,
            size: contentLength,
            sha256: null,
            headerBytes: null,
            contentType: head.ContentType || null,
          };
        }
      }
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
      const stream = toNodeReadable(response.Body);
      const { size, sha256, headerBytes } = await inspectReadableStream(stream, { maxPeekBytes });
      return {
        exists: true,
        oversized: false,
        size,
        sha256,
        headerBytes,
        contentType: response.ContentType || null,
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return { exists: false, size: 0, sha256: null, headerBytes: null, contentType: null };
      }
      throw new StorageError('Failed to inspect object in S3 storage', 'STORAGE_ERROR', 502, err);
    }
  }

  /** Returns object metadata (`exists`, `size`, `contentType`, and optional `sha256`). */
  async statObject(storageKey, { includeHash = true } = {}) {
    const safeKey = assertSafeStorageKey(storageKey);
    if (includeHash) {
      const inspected = await this.inspectUploadedObject(safeKey, { maxPeekBytes: 0 });
      return {
        exists: inspected.exists,
        size: inspected.size,
        sha256: inspected.sha256,
        contentType: inspected.contentType,
      };
    }
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
      return {
        exists: true,
        size: Number(response.ContentLength || 0),
        sha256: null,
        contentType: response.ContentType || null,
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return { exists: false, size: 0, sha256: null, contentType: null };
      }
      throw new StorageError('Failed to stat object in S3 storage', 'STORAGE_ERROR', 502, err);
    }
  }

  /** Opens a Node.js read stream for an S3 object, mapping missing keys to 404 `StorageError`. */
  async getReadStream(storageKey) {
    const safeKey = assertSafeStorageKey(storageKey);
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
      return toNodeReadable(response.Body);
    } catch (err) {
      if (isNotFoundError(err)) {
        throw new StorageError('Stored document file not found', 'FILE_NOT_FOUND', 404, err);
      }
      throw new StorageError('Failed to read object from S3 storage', 'STORAGE_ERROR', 502, err);
    }
  }

  /** Deletes an S3 object idempotently (ignores missing-key errors). */
  async deleteObject(storageKey) {
    const safeKey = assertSafeStorageKey(storageKey);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: safeKey,
        }),
      );
    } catch (err) {
      if (isNotFoundError(err)) return;
      throw new StorageError('Failed to delete object from S3 storage', 'STORAGE_ERROR', 502, err);
    }
  }

  /** Verifies bucket access via `HeadBucket`. */
  async verifyConnection() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return {
      ok: true,
      driver: this.driverName,
      bucket: this.bucket,
      region: this.config.region,
    };
  }

  /** Destroys underlying AWS SDK HTTP connections during graceful shutdown. */
  async close() {
    this.client?.destroy?.();
  }
}
