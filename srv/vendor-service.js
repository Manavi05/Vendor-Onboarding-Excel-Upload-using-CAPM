'use strict';

const cds = require('@sap/cds');
const { v4: uuidv4 } = require('uuid');
const { parseVendorExcel } = require('./lib/excel-parser');
const { validateGST, validatePAN, validateCreditLimit, validateIFSC } = require('./lib/validators');

const CREDIT_LIMIT_APPROVAL_THRESHOLD = 10000000; // 1 Crore -> above this, mandatory approval
const HOME_COUNTRY = 'IND';                        // vendors outside this = "Foreign Vendor"

module.exports = cds.service.impl(async function () {

  const {
    VendorStaging,
    VendorMaster,
    VendorApproval,
    AuditLog,
    CountryReference,
    BlacklistedVendor
  } = this.entities;

  // ---------- small helper: write one audit trail row -------------------
  async function logAudit({ entityName, entityKey, action, fieldName, oldValue, newValue, performedBy }) {
    await INSERT.into(AuditLog).entries({
      ID: uuidv4(),
      entityName,
      entityKey,
      action,
      fieldName: fieldName || null,
      oldValue: oldValue !== undefined && oldValue !== null ? String(oldValue) : null,
      newValue: newValue !== undefined && newValue !== null ? String(newValue) : null,
      performedBy,
      performedAt: new Date().toISOString()
    });
  }

  // =======================================================================
  // 1) UPLOAD  -  parse Excel -> validate every row -> load into staging
  // =======================================================================
  this.on('uploadExcel', async (req) => {
    const { fileContent, fileName } = req.data;
    const user = (req.user && req.user.id) || 'anonymous';

    if (!fileContent) return req.error(400, 'No file content received');

    const buffer = Buffer.isBuffer(fileContent) ? fileContent : Buffer.from(fileContent, 'base64');

    let rows;
    try {
      rows = parseVendorExcel(buffer);
    } catch (e) {
      return req.error(400, `Could not parse Excel file: ${e.message}`);
    }
    if (!rows.length) return req.error(400, 'Excel file contains no data rows');

    const batchId = uuidv4();

    // reference data needed for validation, loaded once up front
    const countries = await SELECT.from(CountryReference).where({ isActive: true });
    const validCountryCodes = new Set(countries.map(c => c.code));

    const existingMaster = await SELECT.from(VendorMaster);
    const existingGST  = new Set(existingMaster.map(v => v.gstNumber).filter(Boolean));
    const existingPAN  = new Set(existingMaster.map(v => v.panNumber).filter(Boolean));
    const existingBank = new Set(existingMaster.map(v => v.bankAccount).filter(Boolean));

    // duplicates can also occur *within* the same file
    const seenGST = new Set();
    const seenPAN = new Set();
    const seenBank = new Set();

    let validCount = 0;
    let invalidCount = 0;
    const stagingEntries = [];

    for (const row of rows) {
      const errors = [];

      if (!row.vendorCode) errors.push('Vendor Code is required');
      if (!row.vendorName) errors.push('Vendor Name is required');

      const panErr = validatePAN(row.panNumber);
      if (panErr) errors.push(panErr);

      const gstErr = validateGST(row.gstNumber);
      if (gstErr) errors.push(gstErr);

      if (!row.country) {
        errors.push('Country is required');
      } else if (!validCountryCodes.has(row.country)) {
        errors.push(`Country '${row.country}' not found in reference table`);
      }

      const creditErr = validateCreditLimit(row.creditLimit);
      if (creditErr) errors.push(creditErr);

      const ifscErr = validateIFSC(row.ifsc);
      if (ifscErr) errors.push(ifscErr);

      if (!row.bankAccount) errors.push('Bank Account is required');

      // ---- duplicate detection ----
      if (row.gstNumber) {
        if (existingGST.has(row.gstNumber)) errors.push('Duplicate GST Number (already in Vendor Master)');
        else if (seenGST.has(row.gstNumber)) errors.push('Duplicate GST Number within the uploaded file');
        else seenGST.add(row.gstNumber);
      }
      if (row.panNumber) {
        if (existingPAN.has(row.panNumber)) errors.push('Duplicate PAN Number (already in Vendor Master)');
        else if (seenPAN.has(row.panNumber)) errors.push('Duplicate PAN Number within the uploaded file');
        else seenPAN.add(row.panNumber);
      }
      if (row.bankAccount) {
        if (existingBank.has(row.bankAccount)) errors.push('Duplicate Bank Account (already in Vendor Master)');
        else if (seenBank.has(row.bankAccount)) errors.push('Duplicate Bank Account within the uploaded file');
        else seenBank.add(row.bankAccount);
      }

      const status = errors.length ? 'VALIDATION_FAILED' : 'VALIDATED';
      status === 'VALIDATED' ? validCount++ : invalidCount++;

      stagingEntries.push({
        ID: uuidv4(),
        vendorCode: row.vendorCode,
        vendorName: row.vendorName,
        panNumber: row.panNumber,
        gstNumber: row.gstNumber,
        country: row.country,
        bankAccount: row.bankAccount,
        ifsc: row.ifsc,
        creditLimit: row.creditLimit,
        status,
        validationErrors: errors.join('; '),
        uploadBatchId: batchId,
        uploadedBy: user
      });
    }

    await INSERT.into(VendorStaging).entries(stagingEntries);

    await logAudit({
      entityName: 'VendorStaging',
      entityKey: batchId,
      action: 'UPLOAD',
      newValue: `${rows.length} row(s) uploaded from "${fileName}" (${validCount} valid / ${invalidCount} invalid)`,
      performedBy: user
    });

    return { batchId, totalRows: rows.length, validRows: validCount, invalidRows: invalidCount };
  });

  // =======================================================================
  // 2) SUBMIT  -  push VALIDATED staging rows into the approval queue,
  //    tagging each one with the business rules that fired
  // =======================================================================
  this.on('submitForApproval', async (req) => {
    const { batchId } = req.data;
    const user = (req.user && req.user.id) || 'anonymous';

    const stagedRows = await SELECT.from(VendorStaging).where({ uploadBatchId: batchId, status: 'VALIDATED' });
    if (!stagedRows.length) return req.error(404, 'No VALIDATED rows found for this batch');

    const blacklist = await SELECT.from(BlacklistedVendor);
    const blacklistedPAN = new Set(blacklist.map(b => b.panNumber).filter(Boolean));
    const blacklistedGST = new Set(blacklist.map(b => b.gstNumber).filter(Boolean));

    let created = 0;
    for (const row of stagedRows) {
      const reasons = [];
      if (Number(row.creditLimit) > CREDIT_LIMIT_APPROVAL_THRESHOLD) reasons.push('Credit Limit > 1 Crore');
      if (row.country !== HOME_COUNTRY) reasons.push('Foreign Vendor');
      if (blacklistedPAN.has(row.panNumber) || blacklistedGST.has(row.gstNumber)) reasons.push('Blacklisted Vendor');

      await INSERT.into(VendorApproval).entries({
        ID: uuidv4(),
        vendor_ID: row.ID,
        vendorCode: row.vendorCode,
        vendorName: row.vendorName,
        requiresApproval: reasons.length > 0,
        approvalReason: reasons.length ? reasons.join(', ') : 'Standard vendor - routine review',
        status: 'PENDING',
        submittedBy: user,
        submittedAt: new Date().toISOString()
      });

      await UPDATE(VendorStaging, row.ID).with({ status: 'SUBMITTED' });

      await logAudit({
        entityName: 'VendorStaging',
        entityKey: row.ID,
        action: 'SUBMIT',
        fieldName: 'status',
        oldValue: 'VALIDATED',
        newValue: 'SUBMITTED',
        performedBy: user
      });

      created++;
    }

    return `${created} vendor(s) submitted for approval`;
  });

  // =======================================================================
  // 3) APPROVE  -  promote the vendor into VendorMaster
  // =======================================================================
  this.on('approveVendor', async (req) => {
    const { approvalId, comments } = req.data;
    const user = (req.user && req.user.id) || 'anonymous';

    const approval = await SELECT.one.from(VendorApproval).where({ ID: approvalId });
    if (!approval) return req.error(404, 'Approval record not found');
    if (approval.status !== 'PENDING') return req.error(400, `Cannot approve a record with status ${approval.status}`);

    const staged = await SELECT.one.from(VendorStaging).where({ ID: approval.vendor_ID });
    if (!staged) return req.error(404, 'Related staging record not found');

    const masterId = uuidv4();
    await INSERT.into(VendorMaster).entries({
      ID: masterId,
      vendorCode: staged.vendorCode,
      vendorName: staged.vendorName,
      panNumber: staged.panNumber,
      gstNumber: staged.gstNumber,
      country: staged.country,
      bankAccount: staged.bankAccount,
      ifsc: staged.ifsc,
      creditLimit: staged.creditLimit,
      isBlacklisted: false,
      status: 'ACTIVE'
    });

    await UPDATE(VendorApproval, approvalId).with({
      status: 'APPROVED',
      approvedBy: user,
      approvedAt: new Date().toISOString(),
      comments: comments || null
    });

    await logAudit({
      entityName: 'VendorApproval',
      entityKey: approvalId,
      action: 'APPROVE',
      fieldName: 'status',
      oldValue: 'PENDING',
      newValue: 'APPROVED',
      performedBy: user
    });

    await logAudit({
      entityName: 'VendorMaster',
      entityKey: masterId,
      action: 'CREATE',
      newValue: `Vendor ${staged.vendorCode} (${staged.vendorName}) created`,
      performedBy: user
    });

    return `Vendor ${staged.vendorCode} approved and added to Vendor Master`;
  });

  // =======================================================================
  // 4) REJECT  -  comments are mandatory
  // =======================================================================
  this.on('rejectVendor', async (req) => {
    const { approvalId, comments } = req.data;
    const user = (req.user && req.user.id) || 'anonymous';

    if (!comments || !comments.trim()) {
      return req.error(400, 'Comments are mandatory when rejecting a vendor');
    }

    const approval = await SELECT.one.from(VendorApproval).where({ ID: approvalId });
    if (!approval) return req.error(404, 'Approval record not found');
    if (approval.status !== 'PENDING') return req.error(400, `Cannot reject a record with status ${approval.status}`);

    await UPDATE(VendorApproval, approvalId).with({
      status: 'REJECTED',
      approvedBy: user,
      approvedAt: new Date().toISOString(),
      comments
    });

    if (approval.vendor_ID) {
      await UPDATE(VendorStaging, approval.vendor_ID).with({
        status: 'VALIDATION_FAILED',
        validationErrors: `Rejected by ${user}: ${comments}`
      });
    }

    await logAudit({
      entityName: 'VendorApproval',
      entityKey: approvalId,
      action: 'REJECT',
      fieldName: 'status',
      oldValue: 'PENDING',
      newValue: 'REJECTED',
      performedBy: user
    });

    return `Vendor ${approval.vendorCode} rejected`;
  });

});
