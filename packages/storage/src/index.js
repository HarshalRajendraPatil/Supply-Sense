/**
 * Public barrel for `@supplysense/storage`.
 * Exports the adapter factory, local/S3 provider classes, typed errors, and stream/key helpers.
 */
export { StorageError, isNotFoundError } from './errors.js';
export { createStorageAdapter } from './storageService.js';
export { LocalStorageAdapter } from './providers/localStorageProvider.js';
export { S3StorageAdapter } from './providers/s3StorageProvider.js';
export {
  assertSafeStorageKey,
  buildAttachmentDisposition,
  inspectReadableStream,
  normalizeS3Config,
  resolveStorageDriver,
  sha256Hex,
} from './utils.js';
