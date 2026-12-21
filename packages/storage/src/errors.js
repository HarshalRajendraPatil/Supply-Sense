/**
 * Typed error raised by `@supplysense/storage` providers so API/worker layers
 * can map storage errors to consistent HTTP codes without leaking internals.
 */
export class StorageError extends Error {
  constructor(message, code = 'STORAGE_ERROR', statusCode = 500, cause = undefined) {
    super(message, cause ? { cause } : undefined);
    this.name = 'StorageError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isNotFoundError(err) {
  if (!err) return false;
  if (err.code === 'ENOENT' || err.code === 'FILE_NOT_FOUND') return true;
  if (err.name === 'NotFound' || err.name === 'NoSuchKey') return true;
  const httpStatus = err.$metadata?.httpStatusCode;
  return httpStatus === 404;
}
