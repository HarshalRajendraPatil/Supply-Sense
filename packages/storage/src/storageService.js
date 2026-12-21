import { LocalStorageAdapter } from './providers/localStorageProvider.js';
import { S3StorageAdapter } from './providers/s3StorageProvider.js';
import { StorageError } from './errors.js';
import { resolveStorageDriver } from './utils.js';

/**
 * Factory creating a configured SupplySense object storage adapter (`local` or `s3`).
 */
export function createStorageAdapter({
  driver,
  local = {},
  s3 = {},
} = {}) {
  const resolved = resolveStorageDriver({ STORAGE_DRIVER: driver });
  if (resolved === 'local') {
    return new LocalStorageAdapter({
      baseDir: local.baseDir || './storage',
      signingSecret: local.signingSecret,
    });
  }
  if (resolved === 's3') {
    return new S3StorageAdapter(s3);
  }
  throw new StorageError(`Unsupported storage driver: "${resolved}"`, 'STORAGE_CONFIG_ERROR', 500);
}
