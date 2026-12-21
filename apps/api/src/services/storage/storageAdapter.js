import { createStorageAdapter, StorageError } from '@supplysense/storage';
import { env } from '../../config/env.js';

export { LocalStorageAdapter, S3StorageAdapter, StorageError } from '@supplysense/storage';

const adaptersByDriver = new Map();
let overrideAdapter = null;

function buildAdapterFor(driver) {
  return createStorageAdapter({
    driver,
    local: {
      baseDir: env.LOCAL_STORAGE_DIR,
      signingSecret: env.STORAGE_SIGNING_SECRET,
    },
    s3: env.s3Config,
  });
}

/**
 * Returns the active default object storage adapter configured by `STORAGE_DRIVER`
 * (`local` or `s3` for AWS S3 / Cloudflare R2 / Backblaze B2 / Supabase S3 / MinIO).
 */
export function getStorageAdapter() {
  if (overrideAdapter) return overrideAdapter;
  return getStorageAdapterForDriver(env.STORAGE_DRIVER);
}

/**
 * Resolves the storage adapter matching a specific document's recorded `storageDriver`.
 * Guarantees pre-existing `local` documents remain readable after migrating new uploads to `s3`.
 */
export function getStorageAdapterForDriver(driverName = env.STORAGE_DRIVER) {
  if (overrideAdapter) return overrideAdapter;
  const driver = driverName === 's3' ? 's3' : 'local';

  if (driver === 's3' && (!env.s3Config.bucket || !env.s3Config.accessKeyId || !env.s3Config.secretAccessKey)) {
    throw new StorageError(
      'S3 storage credentials are required to access S3-stored documents',
      'S3_NOT_CONFIGURED',
      503,
    );
  }

  if (!adaptersByDriver.has(driver)) {
    adaptersByDriver.set(driver, buildAdapterFor(driver));
  }
  return adaptersByDriver.get(driver);
}

export async function closeStorageAdapters() {
  const closing = [];
  for (const adapter of adaptersByDriver.values()) {
    if (typeof adapter.close === 'function') {
      closing.push(adapter.close());
    }
  }
  adaptersByDriver.clear();
  if (overrideAdapter && typeof overrideAdapter.close === 'function') {
    closing.push(overrideAdapter.close());
  }
  await Promise.allSettled(closing);
}

export function resetStorageAdapter(customAdapter = null) {
  overrideAdapter = customAdapter;
  adaptersByDriver.clear();
}
