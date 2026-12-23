import crypto from 'node:crypto';
import { StorageError } from './errors.js';

/**
 * Computes a lowercase hex SHA-256 digest for an in-memory buffer.
 * @param {Buffer|Uint8Array} buffer
 * @returns {string}
 */
export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Validates that an object storage key is tenant-safe and cannot traverse paths
 * or inject control characters across both Local Disk and S3-compatible providers.
 * @param {string} storageKey
 * @returns {string}
 */
export function assertSafeStorageKey(storageKey) {
  if (!storageKey || typeof storageKey !== 'string') {
    throw new StorageError('Storage key must be a non-empty string', 'INVALID_STORAGE_KEY', 400);
  }
  const trimmed = storageKey.trim();
  if (
    !trimmed ||
    trimmed.startsWith('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.includes('\0') ||
    /[\r\n]/.test(trimmed)
  ) {
    throw new StorageError('Invalid storage key', 'INVALID_STORAGE_KEY', 400);
  }
  return trimmed;
}

/**
 * Single-pass stream inspector computing exact byte length, SHA-256 checksum,
 * and first `maxPeekBytes` (for magic-byte signature validation) without
 * buffering entire large files into Node.js memory.
 * @param {AsyncIterable<Buffer|Uint8Array|string>} readable
 * @param {object} [options]
 * @param {number} [options.maxPeekBytes=4096]
 * @returns {Promise<{ size: number, sha256: string, headerBytes: Buffer }>}
 */
export async function inspectReadableStream(readable, { maxPeekBytes = 4096 } = {}) {
  const hash = crypto.createHash('sha256');
  const peekChunks = [];
  let peekLength = 0;
  let size = 0;

  for await (const rawChunk of readable) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    size += chunk.length;
    hash.update(chunk);

    // Keep only the leading slice needed for MIME magic-byte inspection.
    if (peekLength < maxPeekBytes) {
      const remaining = maxPeekBytes - peekLength;
      const slice = chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
      peekChunks.push(slice);
      peekLength += slice.length;
    }
  }

  return {
    size,
    sha256: hash.digest('hex'),
    headerBytes: Buffer.concat(peekChunks, peekLength),
  };
}

/**
 * Infers sensible defaults for S3-compatible providers:
 * - Cloudflare R2 endpoints use `region: 'auto'`
 * - Localhost/MinIO endpoints default to `forcePathStyle: true`
 * @param {object} [raw={}]
 * @returns {Readonly<object>}
 */
export function normalizeS3Config(raw = {}) {
  const bucket = String(raw.bucket || '').trim();
  const accessKeyId = String(raw.accessKeyId || '').trim();
  const secretAccessKey = String(raw.secretAccessKey || '').trim();
  // Strip trailing slashes so endpoint comparisons and SDK URL construction stay consistent.
  const endpoint = raw.endpoint ? String(raw.endpoint).trim().replace(/\/+$/, '') : undefined;

  const missing = [];
  if (!bucket) missing.push('S3_BUCKET');
  if (!accessKeyId) missing.push('S3_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('S3_SECRET_ACCESS_KEY');
  if (missing.length > 0) {
    throw new StorageError(
      `Missing required S3 storage configuration: ${missing.join(', ')}`,
      'STORAGE_CONFIG_ERROR',
      500,
    );
  }

  if (endpoint) {
    let parsed;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new StorageError('Invalid S3_ENDPOINT URL', 'STORAGE_CONFIG_ERROR', 500);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new StorageError('S3_ENDPOINT must use http:// or https://', 'STORAGE_CONFIG_ERROR', 500);
    }
  }

  const isR2 = Boolean(endpoint && endpoint.toLowerCase().includes('.r2.cloudflarestorage.com'));
  const isLocalEndpoint = Boolean(
    endpoint && /^https?:\/\/(localhost|127\.0\.0\.1|minio|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(endpoint),
  );

  const region = String(raw.region || '').trim() || (isR2 ? 'auto' : 'us-east-1');
  const forcePathStyle =
    raw.forcePathStyle !== undefined ? Boolean(raw.forcePathStyle) : isLocalEndpoint;
  // Clamp presigned URL TTL to [60s, 1h].
  const presignExpiresSeconds = Math.max(
    60,
    Math.min(3600, Number(raw.presignExpiresSeconds || 600)),
  );

  return Object.freeze({
    bucket,
    region,
    endpoint,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
    presignExpiresSeconds,
    isR2,
  });
}

/**
 * Resolves active storage driver from env-like object.
 * Defaults to `'local'` when `STORAGE_DRIVER` is unset.
 * @param {object} [source={}]
 * @returns {'local'|'s3'}
 */
export function resolveStorageDriver(source = {}) {
  const explicit = String(source.STORAGE_DRIVER || '').trim().toLowerCase();
  if (explicit === 's3') return 's3';
  if (explicit === 'local' || !explicit) return 'local';
  throw new StorageError(`Unsupported storage driver: "${explicit}"`, 'STORAGE_CONFIG_ERROR', 500);
}

/**
 * Builds a safe `Content-Disposition: attachment` header value for presigned GETs.
 * Strips CR/LF, null bytes, quotes, and backslashes to prevent header injection.
 * @param {string} [fileName='document']
 * @returns {string}
 */
export function buildAttachmentDisposition(fileName = 'document') {
  const cleaned = String(fileName || 'document')
    .replace(/[\r\n\0"\\]/g, '_')
    .trim()
    .slice(0, 160);
  return `attachment; filename="${cleaned || 'document'}"`;
}
