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

  resolveSafePath(storageKey) {
    const safeKey = assertSafeStorageKey(storageKey);
    const resolved = path.resolve(this.baseDir, safeKey);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new StorageError('Storage path outside permitted root', 'INVALID_STORAGE_KEY', 400);
    }
    return resolved;
  }

  createSignedUploadToken({ documentId, organizationId, storageKey, mimeType, ttlSeconds = 600 }) {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const payload = `${documentId}:${organizationId}:${storageKey}:${mimeType}:${expiresAt}`;
    const signature = crypto
      .createHmac('sha256', this.signingSecret)
      .update(payload)
      .digest('base64url');
    return { token: `${expiresAt}.${signature}`, expiresAt: new Date(expiresAt).toISOString() };
  }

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

  createReadStream(storageKey) {
    const targetPath = this.resolveSafePath(storageKey);
    if (!fsSync.existsSync(targetPath)) {
      throw new StorageError('Stored document file not found', 'FILE_NOT_FOUND', 404);
    }
    return fsSync.createReadStream(targetPath);
  }

  async getReadStream(storageKey) {
    return this.createReadStream(storageKey);
  }

  async deleteObject(storageKey) {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }

  async verifyConnection() {
    await this.ensureBaseDir();
    return { ok: true, driver: this.driverName };
  }

  async close() {
    // No persistent sockets to close for local disk
  }
}
