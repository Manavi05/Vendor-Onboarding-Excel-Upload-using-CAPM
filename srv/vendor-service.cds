using vendor.onboarding as db from '../db/schema';

@path: '/vendor'
service VendorService {

  entity VendorStaging  as projection on db.VendorStaging;
  entity VendorApproval as projection on db.VendorApproval;

  @readonly entity VendorMaster       as projection on db.VendorMaster;
  @readonly entity AuditLog           as projection on db.AuditLog;
  @readonly entity CountryReference   as projection on db.CountryReference;
  @readonly entity BlacklistedVendor  as projection on db.BlacklistedVendor;

  /** Parses an uploaded Excel file, validates every row and loads it into VendorStaging. */
  action uploadExcel(fileContent: LargeBinary, fileName: String) returns {
    batchId    : String;
    totalRows  : Integer;
    validRows  : Integer;
    invalidRows: Integer;
  };

  /** Moves all VALIDATED rows of a batch into the VendorApproval queue, applying business rules. */
  action submitForApproval(batchId: String) returns String;

  /** Approves a pending VendorApproval record and promotes the vendor into VendorMaster. */
  action approveVendor(approvalId: UUID, comments: String) returns String;

  /** Rejects a pending VendorApproval record. Comments are mandatory. */
  action rejectVendor(approvalId: UUID, comments: String) returns String;
}
