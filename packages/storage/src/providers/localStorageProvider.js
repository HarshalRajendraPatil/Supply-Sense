import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { StorageError } from '../errors.js';
import { assertSafeStorageKey, inspectReadableStream, sha256Hex } from '../utils.js';

/**
 * Local disk object storage adapter implementing the shared SupplySense storage contract.
 * Keeps HMAC-signed short-lived upload tokens, strict path-traversal guards, and
 * single-pass SHA-256 + magic-byte header inspection for zero-setup dev & tests.
 */
export class LocalStorageAdapter {
  constructor({ baseDir = './storage', signingSecret = 'dev-only-storage-signing-secret-change-in-prod' } = {}) {
    this.driverName = 'local';
    this.baseDir = path.resolve(baseDir);
    this.signingSecret = signingSecret;
  }

  async ensureBaseDir() {
    await fs.mkdir(this.baseDir, { recursive: true });
  }

  /**
   * Resolves a validated storage key to an absolute path strictly inside `this.baseDir`.
   */
  resolveSafePath(storageKey) {
    const safeKey = assertSafeStorageKey(storageKey);
    const resolved = path.resolve(this.baseDir, safeKey);
    // Double-check against path prefix collisions (e.g. `/storage` vs `/storage-evil`).
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new StorageError('Storage path outside permitted root', 'INVALID_STORAGE_KEY', 400);
    }
    return resolved;
  }

  /**
   * Issues an expiring HMAC-SHA256 token authorizing a single binary PUT upload
   * bound to the exact document, organization, storage key, and MIME type.
   */
  createSignedUploadToken({ documentId, organizationId, storageKey, mimeType, ttlSeconds = 600 }) {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const payload = `${documentId}:${organizationId}:${storageKey}:${mimeType}:${expiresAt}`;
    const signature = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    return { token: `${expiresAt}.${signature}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  /**
   * Verifies token expiry and signature using constant-time comparison to avoid timing leaks.
   */
  verifySignedUploadToken({ token, documentId, organizationId, storageKey, mimeType }) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return false;
    const [expiresStr, sig] = token.split('.');
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
    const payload = `${documentId}:${organizationId}:${storageKey}:${mimeType}:${expiresAt}`;
    const expected = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig || '');
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  /**
   * Returns a signed API upload descriptor (`mode: 'signed_api'`) mirroring the S3 adapter shape.
   */
  async createUploadTarget({ documentId, organizationId, storageKey, mimeType, ttlSeconds = 600 }) {
    const safeKey = assertSafeStorageKey(storageKey);
    const signed = this.createSignedUploadToken({
      documentId,
      organizationId,
      storageKey: safeKey,
      mimeType,
      ttlSeconds,
    });
    return {
      mode: 'signed_api',
      method: 'PUT',
      url: `/api/v1/documents/${documentId}/upload/binary?token=${encodeURIComponent(signed.token)}`,
      expiresAt: signed.expiresAt,
      contentType: mimeType,
    };
  }

  async createPresignedDownloadUrl() {
    // Local disk files are served strictly through the authenticated API streaming endpoint
    return null;
  }

  /** Writes a buffer directly to local disk and returns its byte size and SHA-256 digest. */
  async putObject(storageKey, buffer) {
    await this.ensureBaseDir();
    const safeKey = assertSafeStorageKey(storageKey);
    const targetPath = this.resolveSafePath(safeKey);
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, data);
    return {
      storageKey: safeKey,
      size: data.length,
      sha256: sha256Hex(data),
    };
  }

  /** Streams a stored file once to report existence, size, SHA-256, and leading magic bytes. */
  async inspectUploadedObject(storageKey, { maxPeekBytes = 4096 } = {}) {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await fs.access(targetPath);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { exists: false, size: 0, sha256: null, headerBytes: null, contentType: null };
      }
      throw err;
    }
    const stream = fsSync.createReadStream(targetPath);
    const { size, sha256, headerBytes } = await inspectReadableStream(stream, { maxPeekBytes });
    return { exists: true, size, sha256, headerBytes, contentType: null };
  }

  /** Checks existence and size (optionally skipping SHA-256 hashing for fast metadata reads). */
  async statObject(storageKey, { includeHash = true } = {}) {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      const stat = await fs.stat(targetPath);
      if (!includeHash) {
        return { exists: true, size: stat.size, sha256: null, contentType: null };
      }
      const stream = fsSync.createReadStream(targetPath);
      const { sha256 } = await inspectReadableStream(stream, { maxPeekBytes: 0 });
      return { exists: true, size: stat.size, sha256, contentType: null };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { exists: false, size: 0, sha256: null, contentType: null };
      }
      throw err;
    }
  }

  /** Opens a synchronous read stream for a stored object, throwing 404 `StorageError` if missing. */
  createReadStream(storageKey) {
    const targetPath = this.resolveSafePath(storageKey);
    if (!fsSync.existsSync(targetPath)) {
      throw new StorageError('Stored document file not found', 'FILE_NOT_FOUND', 404);
    }
    return fsSync.createReadStream(targetPath);
  }

  /** Async stream accessor matching the shared `S3StorageAdapter` interface. */
  async getReadStream(storageKey) {
    return this.createReadStream(storageKey);
  }

  /** Deletes a stored file idempotently (`force: true` ignores missing files). */
  async deleteObject(storageKey) {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }

  /** Ensures the local storage root directory exists and is writable. */
  async verifyConnection() {
    await this.ensureBaseDir();
    return { ok: true, driver: this.driverName };
  }

  async close() {
    // No persistent sockets to close for local disk
  }
}
