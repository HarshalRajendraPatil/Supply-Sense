import path from 'node:path';

const EXTENSION_BY_MIME = Object.freeze({
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
});

/**
 * Validates file content buffer against its declared MIME type using magic bytes
 * (or safe UTF-8 text checks for CSV) per PRD Section 13.2.
 * @param {Buffer} buffer
 * @param {string} declaredMime
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateFileMagicBytes(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, reason: 'File is empty' };
  }

  switch (declaredMime) {
    case 'application/pdf':
      if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF') {
        return { valid: true };
      }
      return { valid: false, reason: 'File header does not match PDF signature' };

    case 'image/png':
      if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      ) {
        return { valid: true };
      }
      return { valid: false, reason: 'File header does not match PNG signature' };

    case 'image/jpeg':
      if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return { valid: true };
      }
      return { valid: false, reason: 'File header does not match JPEG signature' };

    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      if (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
        (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08)
      ) {
        return { valid: true };
      }
      return { valid: false, reason: 'File header does not match XLSX archive signature' };

    case 'text/csv': {
      // Reject obvious binary files containing null bytes
      const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
      if (sample.includes(0x00)) {
        return { valid: false, reason: 'CSV file contains invalid binary null bytes' };
      }
      return { valid: true };
    }

    default:
      return { valid: false, reason: `Unsupported MIME type: ${declaredMime}` };
  }
}

/**
 * Strips path separators and unsafe characters from user-supplied filenames.
 * @param {string} filename
 * @returns {string}
 */
export function sanitizeFileName(filename) {
  const base = path.basename(String(filename || 'document')).replace(/[\r\n\0]/g, '');
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  return cleaned.slice(0, 180) || 'document';
}

/**
 * Returns safe canonical extension for an allowed MIME type.
 * @param {string} mimeType
 * @returns {string}
 */
export function getSafeExtensionForMime(mimeType) {
  return EXTENSION_BY_MIME[mimeType] ?? '.bin';
}
