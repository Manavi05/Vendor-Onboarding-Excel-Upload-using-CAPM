'use strict';

const XLSX = require('xlsx');

// Accepts a few reasonable header spellings so the template is forgiving.
function pick(row, ...keys) {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
  }
  return '';
}

/**
 * Parses the first worksheet of an uploaded Vendor Onboarding workbook
 * into an array of plain vendor row objects.
 * @param {Buffer} buffer
 */
function parseVendorExcel(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('Workbook has no worksheets');

  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });

  return rawRows.map((row, idx) => ({
    rowNumber:   idx + 2, // +2 because row 1 is the header in the source file
    vendorCode:  String(pick(row, 'Vendor Code', 'VendorCode')).trim(),
    vendorName:  String(pick(row, 'Vendor Name', 'VendorName')).trim(),
    panNumber:   String(pick(row, 'PAN Number', 'PAN')).trim().toUpperCase(),
    gstNumber:   String(pick(row, 'GST Number', 'GST')).trim().toUpperCase(),
    country:     String(pick(row, 'Country')).trim().toUpperCase(),
    bankAccount: String(pick(row, 'Bank Account', 'BankAccount')).trim(),
    ifsc:        String(pick(row, 'IFSC')).trim().toUpperCase(),
    creditLimit: Number(pick(row, 'Credit Limit', 'CreditLimit') || 0)
  })).filter(r => r.vendorCode || r.vendorName); // drop fully blank trailing rows
}

module.exports = { parseVendorExcel };
