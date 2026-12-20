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
export async function parseTabularBuffer(buffer, originalFileName = '', mimeType = '') {
  const lowerName = String(originalFileName).toLowerCase();
  const isXlsx =
    lowerName.endsWith('.xlsx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  if (isXlsx) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw badRequest('XLSX file contains no worksheets', 'EMPTY_WORKBOOK');
    }

    const headers = [];
    const rows = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) {
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          headers[colNumber] = String(cell.value ?? '').trim().toLowerCase();
        });
        return;
      }
      const record = {};
      let hasValue = false;
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const key = headers[colNumber];
        if (!key) return;
        const val = cell.value && typeof cell.value === 'object' && 'result' in cell.value
          ? cell.value.result
          : cell.value instanceof Date
            ? cell.value.toISOString().slice(0, 10)
            : cell.value;
        const str = String(val ?? '').trim();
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
