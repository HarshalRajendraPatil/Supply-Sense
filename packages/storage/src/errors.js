/**
 * Typed error raised by `@supplysense/storage` providers so API/worker layers
 * can map storage errors to consistent HTTP codes without leaking internals.
 */
export class StorageError extends Error {
  /**
   * @param {string} message - Safe, user-facing error description.
   * @param {string} [code='STORAGE_ERROR'] - Machine-readable error code.
   * @param {number} [statusCode=500] - Suggested HTTP status code.
   * @param {unknown} [cause] - Optional underlying provider error.
   */
  constructor(message, code = 'STORAGE_ERROR', statusCode = 500, cause = undefined) {
    super(message, cause ? { cause } : undefined);
    this.name = 'StorageError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Normalizes "object missing" errors across local filesystem (`ENOENT`),
 * custom `StorageError` (`FILE_NOT_FOUND`), and AWS SDK v3 (`NotFound`, `NoSuchKey`, HTTP 404).
 * @param {unknown} err
 * @returns {boolean}
 */
export function isNotFoundError(err) {
  if (!err) return false;
  if (err.code === 'ENOENT' || err.code === 'FILE_NOT_FOUND') return true;
  if (err.name === 'NotFound' || err.name === 'NoSuchKey') return true;
  const httpStatus = err.$metadata?.httpStatusCode;
  return httpStatus === 404;
}
