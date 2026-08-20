'use strict';

// Standard GSTIN pattern: 2 digit state code, 10 char PAN, 1 entity code,
// 'Z' by default, 1 checksum char. Also enforces the "15 characters" rule.
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

// Standard PAN pattern, e.g. ABCDE1234F
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

const CREDIT_LIMIT_MIN = 0;
const CREDIT_LIMIT_MAX = 100000000; // 10 Crores (10,00,00,000)

function validateGST(gst) {
  if (!gst) return 'GST Number is required';
  if (gst.length !== 15) return `GST Number must be exactly 15 characters (got ${gst.length})`;
  if (!GSTIN_REGEX.test(gst)) return 'GST Number format is invalid (expected e.g. 27AAAAA0000A1Z5)';
  return null;
}

function validatePAN(pan) {
  if (!pan) return 'PAN Number is required';
  if (pan.length !== 10) return `PAN Number must be exactly 10 characters (got ${pan.length})`;
  if (!PAN_REGEX.test(pan)) return 'PAN Number format is invalid (expected e.g. ABCDE1234F)';
  return null;
}

function validateCreditLimit(limit) {
  const n = Number(limit);
  if (limit === '' || limit === null || limit === undefined || Number.isNaN(n)) {
    return 'Credit Limit must be a valid number';
  }
  if (n <= CREDIT_LIMIT_MIN) return 'Credit Limit must be greater than 0';
  if (n >= CREDIT_LIMIT_MAX) return 'Credit Limit must be less than 10 Crores (10,00,00,000)';
  return null;
}

function validateIFSC(ifsc) {
  if (!ifsc) return 'IFSC is required';
  if (ifsc.length !== 11) return `IFSC must be exactly 11 characters (got ${ifsc.length})`;
  return null;
}

module.exports = {
  GSTIN_REGEX,
  PAN_REGEX,
  CREDIT_LIMIT_MIN,
  CREDIT_LIMIT_MAX,
  validateGST,
  validatePAN,
  validateCreditLimit,
  validateIFSC
};
