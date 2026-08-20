namespace vendor.onboarding;

using { cuid, managed } from '@sap/cds/common';

/**
 * Reference table used to validate the Country field on upload.
 */
entity CountryReference : cuid {
  code     : String(3)   @mandatory;   // ISO-3166 alpha-3, e.g. IND, USA
  name     : String(100) @mandatory;
  isActive : Boolean default true;
}

/**
 * Vendors are blacklisted by PAN or GST. Used by the business rule engine
 * to decide whether a vendor needs mandatory manual approval.
 */
entity BlacklistedVendor : cuid {
  panNumber : String(10);
  gstNumber : String(15);
  reason    : String(200);
}

/**
 * Landing zone for every row coming out of the uploaded Excel file.
 * Nothing here is trusted until it has passed validation.
 */
entity VendorStaging : cuid, managed {
  vendorCode       : String(20)  @mandatory;
  vendorName       : String(100) @mandatory;
  panNumber        : String(10);
  gstNumber        : String(15);
  country          : String(3);
  bankAccount      : String(30);
  ifsc             : String(11);
  creditLimit      : Decimal(15,2);

  status           : String(20) default 'PENDING_VALIDATION';
  // PENDING_VALIDATION | VALIDATED | VALIDATION_FAILED | SUBMITTED

  validationErrors : LargeString;              // semi-colon separated list
  uploadBatchId    : String(36);
  uploadedBy       : String(100);

  approvals        : Association to many VendorApproval on approvals.vendor = $self;
}

/**
 * System of record. Only rows that have been through Submit -> Approve
 * land here.
 */
entity VendorMaster : cuid, managed {
  vendorCode    : String(20);
  vendorName    : String(100);
  panNumber     : String(10);
  gstNumber     : String(15);
  country       : String(3);
  bankAccount   : String(30);
  ifsc          : String(11);
  creditLimit   : Decimal(15,2);
  isBlacklisted : Boolean default false;
  status        : String(20) default 'ACTIVE'; // ACTIVE | INACTIVE
}

/**
 * One row per vendor submitted for approval. Holds the workflow state
 * plus the reviewer's decision and comments.
 */
entity VendorApproval : cuid, managed {
  vendor            : Association to VendorStaging;
  vendorCode        : String(20);
  vendorName        : String(100);

  requiresApproval  : Boolean default false;   // true if a business rule fired
  approvalReason    : String(200);             // e.g. "Credit Limit > 1 Crore, Foreign Vendor"

  status            : String(20) default 'PENDING'; // PENDING | APPROVED | REJECTED

  submittedBy       : String(100);
  submittedAt       : Timestamp;

  approvedBy        : String(100);
  approvedAt        : Timestamp;
  comments          : String(1000);
}

/**
 * Generic audit trail: who did what, when, and the before/after value.
 * Written on Upload, Submit, Approve and Reject.
 */
entity AuditLog : cuid {
  entityName  : String(50)  @mandatory;
  entityKey   : String(36)  @mandatory;
  action      : String(20)  @mandatory; // UPLOAD | SUBMIT | APPROVE | REJECT | CREATE
  fieldName   : String(50);
  oldValue    : String(500);
  newValue    : String(500);
  performedBy : String(100);
  performedAt : Timestamp @mandatory;
}
