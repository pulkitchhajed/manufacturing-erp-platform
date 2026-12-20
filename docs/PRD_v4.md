# Manufacturing ERP Platform — Master PRD (v4.0)

> **Supersedes:** *Draft 3 PRD* and fills in missing *Draft 2* specifications (Costing Methods, NFRs, Flow Guide).
> **Status:** Complete Baseline Incorporating All Stakeholder Review Decisions (20 Dec 2026).
> **Note on UI Mockups:** The 35 wireframe screens define the visual direction (`DM Sans`, `#fafaf7` canvas, `#2f6f4f` forest accent, calm hairline tables). **This PRD is the authoritative functional specification** wherever a screen differs or simplifies a requirement.

---

## 1. Product Vision & Core Pillars

An **India-first, multi-entity, configurable Manufacturing ERP** whose primary differentiator over Tally, Zoho, ERPNext, and Odoo is letting businesses **compose their own operational flows, outside operations, fields, checklists, and rules** — while locking down **accounting math, Indian tax law, and physical stock verification**.

### Six Non-Negotiable Product Pillars
1. **Composable Flow & Screen Builder (DAG):** Users decide the steps, branches, approvals, fields, rules, stages, and outside operations for every cycle.
2. **Hybrid In-House + Outsourced Manufacturing (Job Work / ITC-04):** Seamless support for in-house production, outside vendors, Vendor A → Vendor B chains, partial overflow outsourcing, vendor-supplied consumables, and scrap reconciliation.
3. **Mandatory QR + Quantity-Typing Stock Verification:** Signed QR label printing (all thermal + A4 printers) and mandatory **scan QR + type/confirm quantity** gate on every stock movement (all HID/camera scanners).
4. **Legally Compliant Indian Double-Entry Accounting:** Immutable ledgers, Companies Act Rule 3(1) Edit Log, GST (IRN/QR/E-Way Bill/ITC-04/RCM), TDS, MSME Sec 43B(h), Fixed Assets (Schedule II + IT Act WDV), Cost Centres, Budgets, and Multi-Entity Consolidation.
5. **Multi-Entity Architecture + Isolated Super Admin Control Plane:** Legal entities (`company`) under customer accounts (`tenant`), external CA access, and a strictly separate Super Admin console with a **SaaS Plan & Subscription Pricing Calculator**.
6. **Future Mobile-App Ready & Cost-Effective:** OpenAPI-first TypeScript backend powering Web/PWA today and **React Native (Expo)** mobile app later, running lean on India-region (`ap-south-1`) infrastructure.

---

## 2. Hierarchy, Users, Authentication & Permissions

### 2.1 Three-Tier Entity Model
| Level | Owns | Key Rules |
| --- | --- | --- |
| **Platform (Super Admin)** | `platform_admins`, SaaS plans, pricing calculator, unit-cost tracker, tenant health, consent-gated support access | Strictly separate origin/bundle/identity pool. **Cannot** unilaterally delete customer data — requires **Tenant Owner approval**. |
| **Customer Account (`tenant`)** | One or more legal entities (`company`), **Tenant Owner** login (undeletable root role!), multi-entity consolidation group | Multi-entity supported from **Day 1**. |
| **Company (`company`)** | Legal name, **auto-generated unique `company_code`** (e.g., `STEELBOX`), GSTIN, FY, numbering series, CoA, bank details, logo, plants, warehouses, bins, **policies, metering & billing scope** | **Per-company** billing, storage, document counts, and metering (currently unlimited free launch, tracked silently for future pricing). |

### 2.2 Identity, Self-Service Auth & User Management
*(Updates Draft 3: replaces "no self-service / admin-only password reset" with self-service email + password!)*

| ID | Requirement | Pri | Acceptance Criteria |
| --- | --- | --- | --- |
| **UM-01** | **Login identifier:** **Email + Password** only in 1.0 (no mobile/SMS OTP login yet; **no MFA enforced in 1.0**, though schema includes optional MFA hooks for later). | P0 | Clean email+password login; uniform error message on bad credentials; progressive lockout/rate limit. |
| **UM-02** | **Creation hierarchy:** Super Admin creates the **Tenant Owner** credentials. Tenant Owner (or delegated Company Admin) creates **Company Users**. | P0 | Primary keys bifurcate `tenant_owner` vs `company_user`. Once a username/display name is taken under a company, **no duplicate name** is permitted in that company. |
| **UM-03** | **Self-service password lifecycle:** **Forgot password** (signed single-use email reset link, 15 min expiry), **Change password**, email verification, plus admin force-reset & disable. | P0 | Passwords hashed with **Argon2id** (never stored plaintext/reversible, never logged or displayed). Disabled user sessions terminate in <1 second. |
| **UM-04** | **Immutable Tenant Owner invariant:** Tenant Owner rights **can never be removed** and the account cannot be deleted without transferring ownership first. | P0 | Every orphaned approval/escalation routes automatically to the Tenant Owner. |
| **UM-05** | **Multi-entity switching:** Tenant Owner & authorized group users switch between linked companies inside the app header, switching data, numbering, GSTIN, and permissions instantly. | P0 | Zero data bleed across companies (dual PostgreSQL RLS on `tenant_id` + `company_id`). |
| **UM-06** | **Visiting CA / External Accountant:** Separate login credentials assigned by Tenant Owner, strictly scoped to chosen company(ies) and read/report/tax-filing views. | P0 | Owner can grant, narrow, audit, and instantly revoke access at any time. |
| **UM-07** | **No seat limit at launch:** Unlimited active users per company at launch; system counts active/disabled users in background metering for future plans. | P0 | Creation is never seat-blocked during free launch; Super Admin sees live counts per company. |
| **UM-08** | **Granular RBAC + Field Masking:** Actions = `VIEW`, `CREATE`, `EDIT`, `SUBMIT`, `APPROVE`, `CANCEL`, `AMEND`, `EXPORT`, `PRINT`, `SHARE`, `QR_OVERRIDE`, scoped by **Company → Plant → Warehouse → Document → Field → Record**. | P0 | Hidden fields (e.g., `purchase_rate`, `supplier_bank`, `margin`) are **stripped server-side** from JSON, PDF, CSV, and search filters. |
| **UM-09** | **Active sessions & audit:** Admin views active logins (device, IP, last active) and can revoke any session immediately. | P1 | Revoked session fails on next API call immediately. |

> [!WARNING]
> **Security Recommendation (Super Admin):** While tenant users have **no MFA in 1.0** per your decision, we strongly recommend keeping **TOTP MFA + IP allowlist** on the isolated **Super Admin** login (`admin-api`) once deployed to production, since a compromised Super Admin account could affect every tenant.

---

## 3. Composable Flow, Routing & Screen Builder (Core Differentiator)

Users build **both** the process graph **and** the data/checks inside every step using a **versioned Directed Acyclic Graph (DAG)** — never a flat linear array.

### 3.1 What Users Compose (Block Palette)
- **Process Blocks:** `DOCUMENT`, `IN_HOUSE_OPERATION` (workcenter/machine/labour), **`OUTSIDE_OPERATION` (Job Work)**, `OUTSIDE_OPERATION_RETURN`, `QC_CHECK` (in-house or vendor-site, partial pass/fail), **`CUSTOM_STEP`** (user-named customizable step: custom fields, checklist, photos, notes, attachments, assignee, SLA timer, status transition).
- **Control Blocks:** `CONDITION` (`if/else` via safe JSON Logic — zero `eval()`), `APPROVAL` (single/parallel/sequential; rules configurable by **Tenant Owner** and **Super Admin** templates on taxable value, grand total, qty, vendor, item, margin, plant, etc.), `SPLIT_PARTIAL` (overflow routing e.g. 60% in-house / 40% outside), `REWORK_LOOP` (bounded retries), `NOTIFICATION`.
- **Per-Node Attachments:**
  - **Custom Fields:** Add/pick typed fields (`text`, `number`, `uom_qty`, `select`, `date`, `photo`, `signature`, `party_ref`, `machine_ref`), role-level visibility, required flag.
  - **QR Policy:** `MANDATORY_SCAN_AND_QTY` (default on all stock moves), `SCAN_WITH_SUPERVISOR_OVERRIDE`, `PRINT_NEW_LABELS`.
  - **Stage Binding (`stageKey`):** Automatically registers custom stages in the **Stage-Wise Goods Tracker**.
  - **Posting Trigger:** Attaches only from a **finite safe enum** (`RECEIPT_TO_QC_HOLD`, `RECEIPT_DIRECT_TO_STORE`, `POST_QC_TO_STORE`, `POST_QC_TO_REJECTED`, `POST_PURCHASE_BILL_AP`, `ISSUE_MATERIAL_TO_WIP`, `RECORD_OUTPUT_FG`, `RECORD_SCRAP_RECOVERY`, `BOOK_ABNORMAL_LOSS`, `ISSUE_TO_JOB_WORKER`, `TRANSFER_JOB_WORKER_TO_JOB_WORKER`, `RECEIVE_FROM_JOB_WORKER`, `JOB_WORK_SCRAP_OR_LOSS`, `POST_JOB_WORK_SERVICE_BILL`, `RESERVE_STOCK`, `DISPATCH_STOCK_TO_TRANSIT`, `DELIVER_CONFIRM`, `POST_SALES_INVOICE_AR_COGS`).

### 3.2 Configurable Business Patterns Supported Out-of-the-Box
- Stock posting at **GRN (`QC_HOLD`)** vs. **after QC** (configurable default: `QC_HOLD` + GRNI clearing)
- **Skip QC** for trusted suppliers / specific items
- **Skip PO** for direct/cash emergency purchases
- **Atomic Dispatch + Tax Invoice** OR separate Dispatch → Invoice flow
- **In-house only**, **Outside only**, **Sequential mixed (`In-House → Vendor A → Vendor B → In-House`)**, and **Partial overflow split**

### 3.3 Mandatory Safety & Publish Validation
- **Locked Statutory Guardrails:** Users can freely customize workflows/fields/stages, **but cannot remove or override** GSTIN, HSN/SAC, CGST/SGST/IGST split, IRN/QR fields, balanced `Dr = Cr` posting, or `scan_proof_ids` on stock moves.
- **Report Dependency Guard:** Removing/renaming a field used by any saved report triggers a **warning AND hard-BLOCKS Publish** until the report is updated (or field is hidden/deprecated instead of deleted).
- **Orphaned Approver Fallback:** Always routes to the immutable **Tenant Owner**.
- **Sandbox Dry-Run & Versioning:** Test-run shows exact QR checkpoints, stock moves, and Dr/Cr preview before publishing. In-flight docs keep their original `flow_version_id`; one-click revert creates a new live version.

---

## 4. Universal UoM, Inventory, Manufacturing & Outsourced Job Work

### 4.1 Universal Unit of Measure (UoM) & Dual-UoM Engine
- **Pre-seeded Master (all common manufacturing units + custom tenant units):** `kg`, `g`, `mg`, `MT (tonne)`, `m`, `cm`, `mm`, `ft`, `in`, `sq.m`, `sq.ft`, `cu.m`, `L`, `ml`, `pcs`, `nos`, `sheet`, `roll`, `coil`, `box`, `carton`, `drum`, `bag`, `pallet`, `bundle`, `set`, `pair`, `hour`, `min`.
- **Dual-UoM / Catch-Weight (Tenant Owner Toggle):** Disabled by default for simple items; when enabled per company/item, tracks **both** primary & secondary UoM simultaneously (e.g., buy steel in **`kg`**, count/issue in **`sheets`**, record actual sheet weight variance automatically!).
- **Negative Stock Policy (Tenant Owner Toggle):** `BLOCK` (default) or `WARN_AND_ALLOW` (with mandatory audit log & exception report), configurable per company or item.

### 4.2 Outsourced / Subcontracted Manufacturing (Job Work & ITC-04)
Supports **all 5 real-world patterns** from Day 1:
1. **Standard:** Send raw/semi-finished material → Vendor processes → Receive back (partial returns allowed).
2. **Direct Vendor A → Vendor B:** Transfer directly between job workers without bringing goods back to the factory (separate linked GST Challan + E-Way Bill tracking!).
3. **Partial / Overflow Outsourcing:** Split one production step (e.g., 60% in-house, 40% outsourced).
4. **Vendor-Supplied Material / Consumables:** Vendor adds paint, fasteners, or chemicals alongside your supplied core material (itemized on service bill).
5. **Scrap Reconciliation (All 3 Modes):** Vendor **(a) returns scrap**, **(b) keeps scrap free** (factored into yield), or **(c) buys/deducts scrap value** against their processing bill!
- **Statutory GST Sec 143 / ITC-04 Tracking:** Virtual `JOB_WORK:{vendor_id}` stock bucket (your balance sheet ownership — NOT a sale). Tracks `itc04_due_date` (`+1 yr` inputs, `+3 yr` capital goods) with **30/60/90-day expiry alerts**.
- **Cost Capitalization & TDS:** Processing charges + two-way transport **capitalize into part inventory cost**; **TDS Sec 194C** auto-evaluated when applicable.
- **Printed Challan QR:** Every outward Job Work Challan prints a **Batch/Challan QR** so small vendors return the sheet and your gate scans the **same QR** on return (no printer needed at vendor site!).

### 4.3 Costing Methods (Replaces Missing Draft 2, Sec 9)
All 5 methods supported per company/item (Ind AS 2 / AS 2 compliant):

| Method | Best For | How Stock / COGS Is Valued |
| --- | --- | --- |
| **Weighted Average** *(default)* | Raw bulk, paint, consumables, trading items | Running moving average recalculated on every receipt / landed-cost adj |
| **FIFO (First-In, First-Out)** | Expiring/batch goods, fluctuating metal rates | Consumes oldest cost layer first; tracks exact remaining layers |
| **Specific Batch / Lot Cost** | Steel coils, heat-number alloys, serialized items | Tracks exact purchase + freight + job-work cost of each specific lot |
| **Standard Costing + Variance** | High-volume repeatable BOM assemblies | Posts standard cost; Purchase Price & Usage/Yield variances booked separately |
| **Job / Process Costing** | Make-to-Order & multi-stage in-house/outsourced | Accumulates actual material + labour + machine + job-work into WIP per order/stage |

- **Scrap Valuation Modes (Tenant Owner selectable):** `NRV / Fixed Scrap Rate` (reduces WIP cost per Ind AS 2) or `Zero-Value Memo Stock` (valued only upon sale).

### 4.4 Stage-Wise Goods Tracker (Derived, Never Manually Typed)
Canonical stages: `ORDERED` → `IN_TRANSIT_IN` → `QC_HOLD` → `RAW_STORE` *(or `REJECTED`)* → `IN_PRODUCTION_WIP` → `JOB_WORK:{vendor}` → `FG_STORE` → `DISPATCHED_IN_TRANSIT` → `WITH_CUSTOMER` *(plus `RETURNED`)* + **custom flow stages**. Supports full backward/forward batch & label genealogy + dwell-time SLA alerts.

---

## 5. Label Printing & Mandatory QR Verification Gate

| Requirement | Specification |
| --- | --- |
| **Compact Signed QR** | `ERP1:<label_code>:<8-char-HMAC>` (≤ 32 chars, crisp on tiny 25×15 mm labels, zero price/GST/customer PII in plaintext, tamper/spoof-proof). |
| **Mandatory Gate (`QR + Qty`)** | **Every** stock move (`GRN Putaway`, `QC`, `Production Issue`, `Transfer`, `Job Work Out/Return`, `FG Pack`, `Dispatch`, `Stock Count`) requires **scanning the physical QR AND typing/confirming the exact quantity**. Server rejects bypasses with `422 QR_VERIFICATION_REQUIRED`. |
| **Split / Remnant Genealogy** | Consuming 40 kg from a 100 kg labeled coil creates linked `parent_label_id` remnant label (60 kg) so scanned qty never goes stale. |
| **Damaged Label Override** | `Shift Supervisor / Store Manager / Tenant Owner` with `QR_OVERRIDE` right: **mandatory photo + reason code + immutable audit log + auto-reprint new signed label** (invalidates old QR). |
| **All Printer Formats** | Native **ZPL** (Zebra), **TSPL** (TSC/Godex), **ESC-POS** thermal (via lightweight local print bridge / WebUSB), **AND A4/Letter sticker grid PDFs** (2×4, 3×8, 4×10) via Playwright. |
| **All Scanner Inputs** | Wired **USB / Bluetooth HID 2D scanners** (keyboard wedge, instant) **+** tablet/phone camera (`BarcodeDetector` / `zxing-js` WASM). |
| **Network Resilience (Online-First)** | App is **online-first** (no multi-hour offline CRDT sync). Transient 4G/Wi-Fi blips use **idempotency keys + local IndexedDB retry buffer** showing *"Not posted yet — retrying safely"* so scans aren't lost or double-posted! |

---

## 6. Accounting, GST, TDS, Compliance & Corrected Reference Example

### 6.1 Full 1.0 Accounting Scope
- **Core:** Chart of Accounts, account groups, double-entry journal, vouchers (Payment, Receipt, Journal, Contra), Day Book, Cash & Bank Book, Trial Balance, P&L, Balance Sheet, Cash Flow, Schedule III formats.
- **Receivables/Payables:** Party ledgers, bill-wise allocation, advances/on-account, dynamic ageing (from `bill_date + terms`), Credit/Debit Notes, **MSME Sec 43B(h)** (`Udyam no`, `Micro/Small` flag, written-agreement `15 vs 45 day` warning!).
- **Tax & E-Invoicing:** GST (CGST/SGST/IGST, Reverse Charge, GSTR-1/2B/3B data), **IRN + Ack No + QR** (GSP adapter), **E-Way Bill** (Part A/B), **ITC-04**, **TDS/TCS** (tenant-owner policy toggle, **defaults to Indian law: credit or payment, whichever is earlier**, with non-blocking statutory warning if overridden!).
- **Freight / Landed Cost:** Tenant Owner policy chooses allocation basis (`WEIGHT | QTY | VALUE | MANUAL`), separate transporter bill toggle, GTA RCM 5% vs. 12% forward charge support.
- **Controls & Depth (all in 1.0):** Period Lock, Year-End Close, **Fixed Assets** (Companies Act Schedule II SLM/WDV + IT Act block WDV half-year rule), **Cost Centres & Budgets**, **Bank Statement Reconciliation**, **Multi-Company Inter-Company GST Invoices & Consolidation**, **Tally XML / Excel dry-run Import**.

### 6.2 Retroactive Amendments & Legal Guardrails
- **IRN issued > 24h:** **BLOCK** edit/cancel → require **Credit Note / Debit Note**.
- **Period locked / GSTR-3B filed:** **BLOCK** backdated edit → require current-period adjustment.
- **Batch already consumed in closed production:** **BLOCK** silent qty rewrite → book explicit **Cost Variance / Adjustment Journal** in open period.
- **Short receipt (GRN 98 kg vs. Bill 100 kg):** **BLOCK** posting 100 kg ITC (CGST Sec 16(2)(b)) → require **Short-Receipt Claim / Debit Note** or *In-Transit* entry.
- **Companies Act Rule 3(1) Edit Log:** Hash-chained, append-only `audit_events` (`UPDATE`/`DELETE` revoked & blocked by DB trigger), cannot be disabled, retained **8 financial years**.
- **DPDP Act 2023 vs. Tax Retention:** Deletion requests **anonymize PII** (names, emails, personal phones) while **retaining immutable GST/accounting vouchers for 8 financial years**.

### 6.3 Mathematically Reconciled Reference Example (Replacing Broken Draft 3 / Screen 12 Numbers!)
| Step | Exact Verified Numbers |
| --- | --- |
| **PO/26-27/0014** | Steel `5,000 kg @ ₹100.00` (`₹5,00,000` + 18% GST = `₹5,90,000`) + Cartons `500 pcs @ ₹50.00` (`₹25,000` + 18% GST = `₹29,500`) → **Taxable `₹5,25,000.00` \| Grand Total `₹6,19,500.00`** |
| **GRN #0042 + Freight** | `98.00 kg` received → `Dr QC_HOLD ₹9,800.00 / Cr GRNI ₹9,800.00`. Transporter freight `₹500.00` (+5% RCM GTA `₹25.00`) → Landed cost over **98 kg received** = **`₹105.10/kg`** (`₹105.102041`) |
| **Purchase Bill (98 kg)** | `Dr GRNI ₹9,800.00 + Dr Input GST ₹1,764.00 / Cr Supplier ₹11,564.00` (over-billing 100 kg blocked!) |
| **BOM: Large Box v2** | Steel `2 kg × ₹105.10` (`₹210.20`) + Carton `1 × ₹50.00` (`₹50.00`) + Paint `0.1 L × ₹300.00` (`₹30.00`) = **Material `₹290.20`** + In-house Labour/Machine `₹35.00` + Outsourced Powder Coating `₹30.00` (incl. transport) − Expected Scrap `0.04 kg × ₹30.00` (`₹1.20`) = **Total Cost `₹354.00 / box`** |
| **Production (40 boxes)** | Steel used `82.00 kg` (std `80.00` + 2% normal loss `1.60` = `81.60`). Abnormal loss = `0.40 kg × ₹105.10 = ₹42.04` → **`Dr Abnormal Loss Expense ₹42.04`** (not hidden in FG cost!) |
| **Tax Invoice (30 boxes)** | `30 × ₹500.00` = **Sales `₹15,000.00`** + 18% GST `₹2,700.00` = **`₹17,700.00`**. COGS `30 × ₹354.00` = **`₹10,620.00`**. **Gross Profit = `₹4,380.00` (29.2%)**. Profit after abnormal loss = **`₹4,337.96`**. |

---

## 7. Documents, Sharing, Super Admin & SaaS Pricing Calculator

### 7.1 PDFs, Logos & Sharing (Simplified per Review!)
- **Single Rendering Engine:** Shared HTML/CSS template rendered identically for preview & Playwright PDF (DOC-01). Tax invoices **always** include IRN + Ack No + QR SVG when generated.
- **Logo / Letterhead / Signature / Stamp Uploads:** Drag-and-drop PNG/JPG/SVG (≤ 2 MB). **SVGs are strictly sanitized & rasterized to 300-DPI PNG server-side** (eliminates XSS & SSRF!).
- **Sharing Flow:** **1-click Download PDF + Share via WhatsApp (`wa.me` / OS native share sheet) or Email**, plus optional customer-connected **own WhatsApp Business number** (zero platform messaging spend!). Optional expiring share link if enabled by tenant.

### 7.2 Isolated Super Admin Control Plane & SaaS Pricing Calculator
- **Separate app, API, origin & DB table (`platform_admins`).** Never shares the tenant sidebar.
- **Per-Company Metering (Free Launch, Tracked Live):** Users, plants, monthly docs/invoices, storage (GB), GSP API calls, PDF renders, **estimated infra/API ₹ cost per company**.
- **SaaS Plan & Subscription Pricing Calculator (No Payment Gateway Wired Yet):**
  - Composable plan builder (flat / per-company / per-seat / overage / add-ons / coupons / custom enterprise quote)
  - Feature flag matrix & immutable contracted plan snapshots
  - **Unit-Economics Simulator:** inputs expected usage → estimates infra/API cost, 18% GST (SAC `998314`), gross margin %, break-even price
  - Disabled `PaymentGateway` adapter ready for Razorpay/Stripe activation later
- **Consent-Gated Support Access:** Time-limited (max 2h), ticket-linked, logged directly inside the **customer's own Audit Log** with visible banner.
- **Destructive Actions:** Requires **explicit Tenant Owner approval** + backup export option + 7-day soft-delete grace window (**Super Admin cannot unilaterally delete active customer data**).

### 7.3 Hybrid Backup & Per-Company Restore
1. **Cluster DR:** Automated continuous PITR in `ap-south-1` (RPO ≤ 5 min, quarterly restore drills).
2. **Per-Company Logical Snapshot Archive:** Nightly/on-demand dependency-ordered encrypted JSONL/Parquet export per `company_id` + S3 manifest + SHA-256 checksums (`backups/t/{tenant}/c/{company}/`). Enables restoring **one single company** into a sandbox or fresh company slot with ID remapping and zero impact on other companies!

---

## 8. Setup Wizard & Non-Functional Requirements (Replacing Missing Draft 2 NFRs)

### 8.1 Complete 4-Step Setup Wizard
- **Step 1:** Company Name, What You Make, FY Start (`1 Apr`), GSTIN → **Auto-generated unique `company_code`**.
- **Step 2:** Pick Starting Flow Template (*Discrete + BOM*, *Hybrid In-House + Job Work*, *Batch/Process + Expiry*, *Trading + Light Assembly*, *Job Work Service Provider*).
- **Step 3:** Company Profile & Logo (drag-drop), Plants & Stores, Default UoM/Dual-UoM toggle, Accounting & Inventory Policies (Negative Stock, Freight basis, TDS default warning, Scrap valuation).
- **Step 4:** Create Initial Team Logins (email + password, role, plant/store scope).

### 8.2 Non-Functional Requirements Baseline
| Metric | Launch Target | Scale Target |
| --- | --- | --- |
| Availability | 99.5% | 99.9% |
| RPO / RTO | ≤ 15 min (5 min PITR) / ≤ 4 hrs | ≤ 5 min / ≤ 1 hr |
| API Latency (standard CRUD) | p95 < 300 ms | p95 < 200 ms |
| QR Scan Verification Latency | p95 < 250 ms | p95 < 150 ms |
| PDF Generation (async/inline) | < 3 sec (single invoice) | < 2 sec |
| Data Residency | **100% India (`ap-south-1` Mumbai)** | 100% India |
| Security Standard | OWASP ASVS Level 2, TLS 1.3, AES-256/KMS at rest, Argon2id | Annual pen-test |
| Statutory Retention | **8 Financial Years** (Edit Log + GST/Tax vouchers) | Immutable cold archive |
| Early Infra Cost Target | **\$60–\$200 / month** (Docker + managed PG + S3) | Auto-scales horizontally |
| Build Velocity Mode | **AI-accelerated development** with strict TS/Zod/OpenAPI contracts, automated RLS & accounting property tests | Continuous CI gates |

---

## 9. Scope Boundary & Open Confirmations
- **In 1.0 (Full Scope Pre-Launch):** Everything in Sections 2–8, including **Fixed Assets, Cost Centres/Budgets, Multi-Company Consolidation, Job Work/ITC-04, Full Visual Flow/Form/PDF/Label Designers, Report Builder, Tally Import, SaaS Pricing Calculator**.
- **Outside 1.0 (Reserved Modular Slots):** Payroll & Attendance, Machine Maintenance/CMMS, Native Mobile App (React Native/Expo consumes the verified OpenAPI contract next!), Customer/Supplier Self-Service Portals, Payment Gateway activation (Razorpay/Stripe), SMS/Phone OTP Login, Multi-currency FX, Full Offline CRDT Sync.
- **Quick Confirmations Requested on 2 Minor Comment Ambiguities:**
  1. **`Q22` ("customer"):** Confirm you meant **`customizable` per customer/company** (user-named step with custom fields, checklist, photos, attachments, assignee, SLA timer, status transition)?
  2. **`Q4` (Payroll & Maintenance):** Confirm **v1.1** (out of 1.0)?
  3. **`Q15` (Super Admin MFA):** Confirm whether **Super Admin alone** should still require TOTP MFA in production while **all tenant users** stay email+password with no MFA in 1.0?
