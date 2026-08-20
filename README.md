# Vendor Onboarding – Excel Upload with Approval Workflow (SAP CAP)

A working SAP Cloud Application Programming Model (CAP) project implementing:

- Excel upload → **VendorStaging**
- Field validation + duplicate detection
- Business-rule driven approval routing → **VendorApproval**
- Approve / Reject UI with mandatory comments on rejection
- Promotion to **VendorMaster** on approval
- Full **AuditLog** (who / what / when / old value / new value)

## 1. Project layout

```
vendor-onboarding-capm/
├── package.json
├── db/
│   ├── schema.cds                 # VendorStaging, VendorMaster, VendorApproval, AuditLog, CountryReference, BlacklistedVendor
│   └── data/                      # seed CSVs for CountryReference & BlacklistedVendor
├── srv/
│   ├── vendor-service.cds         # OData service + 4 actions
│   ├── vendor-service.js          # all business logic
│   └── lib/
│       ├── validators.js          # GST / PAN / Credit Limit / IFSC rules
│       └── excel-parser.js        # xlsx (SheetJS) parsing
├── app/
│   └── index.html                 # Upload + Approve/Reject + Audit Trail UI (vanilla JS)
└── test-data/
    └── sample-vendor-upload.xlsx  # ready-to-use test file (valid + invalid + rule-triggering rows)
```

## 2. Staging architecture

```
Excel file
   │  uploadExcel action (parses + validates every row)
   ▼
VendorStaging   ── status: PENDING_VALIDATION → VALIDATED / VALIDATION_FAILED → SUBMITTED
   │  submitForApproval action (applies business rules)
   ▼
VendorApproval  ── status: PENDING → APPROVED / REJECTED
   │  approveVendor action
   ▼
VendorMaster    ── system of record

Every step above also writes to AuditLog.
```

## 3. Validation rules (`srv/lib/validators.js`)

| Field | Rule |
|---|---|
| GST Number | Exactly 15 characters, standard GSTIN pattern (`27AAACA1234A1Z5`) |
| PAN Number | Exactly 10 characters, pattern `ABCDE1234F` |
| Country | Must exist in `CountryReference` with `isActive = true` |
| Credit Limit | `0 < creditLimit < 10,00,00,000` (10 Crores) |
| IFSC | Exactly 11 characters |

## 4. Duplicate detection

Checked against **both** `VendorMaster` (existing vendors) and other rows in the **same uploaded file**:
- GST Number duplicate
- PAN Number duplicate
- Bank Account duplicate

## 5. Business rules → mandatory approval (`submitForApproval`)

A vendor is flagged `requiresApproval = true` and tagged with a reason when:
- **Credit Limit > 1 Crore** (10,000,000)
- **Foreign Vendor** (`Country <> IND`)
- **Blacklisted Vendor** (PAN or GST found in `BlacklistedVendor`)

All submitted vendors go through the approval queue; the reason column tells the reviewer *why* a particular vendor needs scrutiny.

## 6. Approval flow (actions in `vendor-service.cds`)

| Action | Effect |
|---|---|
| `uploadExcel(fileContent, fileName)` | Parses the file, validates every row, inserts into `VendorStaging`. Returns batch summary. |
| `submitForApproval(batchId)` | Moves `VALIDATED` rows into `VendorApproval` (status `PENDING`), applying business rules. |
| `approveVendor(approvalId, comments)` | Creates the row in `VendorMaster`, sets approval to `APPROVED`. |
| `rejectVendor(approvalId, comments)` | Sets approval to `REJECTED`. **`comments` is mandatory** — the action returns a 400 error if empty. |

## 7. Audit trail

Every `INSERT.into(AuditLog)` call records:

```
entityName | entityKey | action | fieldName | oldValue | newValue | performedBy | performedAt
```

Written on: `UPLOAD`, `SUBMIT`, `APPROVE`, `REJECT`, and `CREATE` (when the row lands in `VendorMaster`).
`performedBy` comes from `req.user.id` (wired to your auth strategy — mocked users in dev, XSUAA/IAS in production).

## 8. Running it locally

```bash
cd vendor-onboarding-capm
npm install
npx cds deploy --to sqlite:db.sqlite   # first run only — creates db.sqlite + loads seed CSVs
npx cds watch
```

Notes:
- Always use `npx cds ...` rather than a bare `cds ...` command. If you also have `@sap/cds-dk` installed globally (via npm, yarn, or bun), a bare `cds` command can load two different copies of `@sap/cds` and fail with `ERROR: @sap/cds was loaded from different locations`. `npx` forces resolution to this project's local `node_modules`, so it always matches.
- The `cds deploy` step is what actually creates `db.sqlite` and loads `CountryReference`/`BlacklistedVendor` seed data. Skipping it and going straight to `cds watch` on a fresh checkout can start the server before the tables exist, causing `no such table: ...` errors on the first request — just re-run `cds deploy` once and then `cds watch`.
- The project uses `@cap-js/sqlite` (current CAP driver) rather than the legacy `sqlite3` package.

`cds watch` will then:
- pick up the already-deployed local SQLite file
- start the OData service at `http://localhost:4004/vendor`
- serve the UI at `http://localhost:4004/index.html`

Open `http://localhost:4004/index.html`, upload `test-data/sample-vendor-upload.xlsx`, and walk through Upload → Submit → Approve/Reject → Audit Trail.

### Sample file contents (`test-data/sample-vendor-upload.xlsx`)

| Row | What it demonstrates |
|---|---|
| V1001 | Clean row — passes validation, no approval trigger |
| V1002 | Foreign vendor **and** credit limit > 1 Cr → mandatory approval, two reasons |
| V1003 | PAN matches `BlacklistedVendor` seed data → mandatory approval |
| V1004 | Clean row |
| V1005 | Invalid GST format → fails validation, stays in staging |
| V1006 | PAN duplicates V1001 → duplicate detection failure |

## 9. Extending to production

- Swap `sqlite` for `hana` in `package.json` (`cds.requires.[production].db`) — already stubbed in.
- Add `@sap/xssec` + `xs-security.json` for XSUAA-based auth and replace the mocked `req.user.id` flow with real roles (e.g. restrict `approveVendor`/`rejectVendor` to a `VendorApprover` role via `@requires`/`@restrict` annotations in the service definition).
- For real Excel uploads over OData, either keep the base64-over-JSON approach used here, or expose `uploadExcel`'s parameter with `@Core.MediaType` for a binary multipart upload from Fiori Elements.
- Wrap the staging/master/approval writes in `cds.tx()` if you split logic across multiple service calls, so a failure mid-batch rolls back cleanly (single-request actions here are already atomic per CAP's default transaction handling).
