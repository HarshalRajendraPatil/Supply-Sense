import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { badRequest } from '../utils/AppError.js';

/**
 * Parses an uploaded CSV or XLSX buffer into an array of normalized lowercase-keyed row objects.
 * @param {Buffer} buffer
 * @param {string} originalFileName
 * @param {string} mimeType
 * @returns {Promise<Array<Record<string, string>>>}
 */
function extractCellScalar(raw) {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'object') {
    if ('result' in raw) return extractCellScalar(raw.result);
    if (Array.isArray(raw.richText)) return raw.richText.map((part) => part?.text || '').join('');
    if ('text' in raw && raw.text !== undefined) return extractCellScalar(raw.text);
    if ('error' in raw) return '';
  }
  return String(raw).trim();
}

export async function parseTabularBuffer(buffer, originalFileName = '', mimeType = '') {
  const lowerName = String(originalFileName).toLowerCase();
  const isXlsx =
    lowerName.endsWith('.xlsx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  if (isXlsx) {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer);
    } catch (err) {
      throw badRequest(`Unable to parse XLSX file: ${err.message}`, 'INVALID_XLSX');
    }
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw badRequest('XLSX file contains no worksheets', 'EMPTY_WORKBOOK');
    }

    let headers = null;
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      if (!headers) {
        const candidate = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          candidate[colNumber] = extractCellScalar(cell.value).toLowerCase();
        });
        if (candidate.some(Boolean)) headers = candidate;
        return;
      }
      const record = {};
      let hasValue = false;
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const key = headers[colNumber];
        if (!key) return;
        const str = extractCellScalar(cell.value);
        if (str !== '') hasValue = true;
        record[key] = str;
      });
      if (hasValue) rows.push(record);
    });
    return rows;
  }

  try {
    const rawText = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const parsed = parseCsv(rawText, {
      columns: (cols) => cols.map((c) => String(c).trim().toLowerCase()),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
    return parsed;
  } catch (err) {
    throw badRequest(`Unable to parse CSV file: ${err.message}`, 'INVALID_CSV');
  }
}
