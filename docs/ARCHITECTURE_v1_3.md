# Manufacturing ERP Platform — Architecture Plan & Developer Specification

> **Version:** 1.3 (**Synchronized 1:1 with [PRD v4.0](file:///C:/Users/pulki/.gemini/antigravity/brain/b1329217-bccb-4ee9-9f51-8c1bd46cb160/prd_v4_final.md)** — incorporates every review comment from Pulkit)
> **Style:** Modular Monolith + Async Worker Pool + **Isolated Super Admin Control Plane (includes SaaS Pricing Calculator & Per-Company Metering)**
> **Design Principle:** *User composes the Flow, Routing & Screens (Composable Blocks); Engine locks the Math, Law & Physical QR Verification.*

---

## 1. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients (HTTPS / TLS 1.3)"]
        WEB["Tenant Web App (React + TS, PWA)"]
        MOB["Shop-Floor Tablet / Phone (Web + QR Scan)"]
        SHARE["Public Share Link Viewer (Read-only Signed Token)"]
        SAUI["Super Admin Console (Separate Origin & Bundle)"]
    end

    subgraph Edge["Edge / Gateway"]
        WAF["WAF + Rate Limiter + TLS Termination"]
        TAPI["Tenant API (Modular Monolith)"]
        SAPI["Control Plane API (Separate Auth Pool, IP Allowlist, Mandatory MFA)"]
    end

    subgraph Core["Modular Monolith Core (Strict Module Boundaries)"]
        IAM["IAM & RBAC (Session, MFA, Field Mask)"]
        TEN["Tenant / Company / Plant / Whse"]
        FLOW["Flow, Routing & Form Builder (DAG + Blocks + JSON Logic)"]
        QR["Label & QR Verification Gate (Print + Scan Verify)"]
        DOC["Document & Numbering Service"]
        POST["Fixed Posting Engines (GL, Stock, JobWork, Tax)"]
        TRACK["Stage-Wise Goods Tracker (Derived Projection)"]
        RPT["Reporting & Query Engine (Read Replica)"]
        AUD["Tamper-Evident Audit Log (Hash-Chained)"]
        MTR["Usage Metering & Quota Gate"]
    end

    subgraph CP["Super Admin Control Plane Modules"]
        SAASPRICE["SaaS Plan & Subscription Pricing Calculator"]
        BILL["Invoicing / Entitlements / Coupons / Overrides"]
        SUPPORT["Consent-Gated Support Access"]
    end

    subgraph Infra["Data & Async Infrastructure (India Region)"]
        PG[("PostgreSQL 16 (Primary + Dual RLS)")]
        PGR[("PostgreSQL Read Replica (Reports)")]
        REDIS[("Redis 7 (Sessions, Rate Limits, BullMQ)")]
        S3[("S3 Object Storage (Per-Tenant Prefix, KMS)")]
        OUTBOX["Transactional Outbox Relay"]
        WRK["Async Workers (PDF Chromium, E-Invoice, WhatsApp, Imports, ClamAV)"]
    end

    subgraph Ext["External Providers (India)"]
        GSP["GST GSP/ASP (IRN, E-Way Bill, GSTR-2B)"]
        WA["WhatsApp Business Cloud API"]
        MAIL["Email (SES / Postmark) & SMS"]
    end

    WEB & MOB --> WAF --> TAPI
    SHARE --> WAF --> TAPI
    SAUI --> WAF --> SAPI
    TAPI --> IAM & TEN & FLOW & QR & DOC & POST & TRACK & RPT & AUD & MTR
    SAPI --> SAASPRICE & BILL & SUPPORT & MTR & TEN
    SAPI -. "Consent-gated, TTL-limited, logged impersonation token" .-> TAPI
    Core --> PG
    RPT --> PGR
    Core --> REDIS
    Core --> OUTBOX --> REDIS --> WRK
    WRK --> PG & S3 & GSP & WA & MAIL
```

### Key Architectural Corrections vs. Draft 3
1. **Separate Super Admin Control Plane:** Distinct subdomain (`admin.example.com`), separate React bundle, separate DB table/identity pool (`platform_admins`), mandatory WebAuthn/TOTP MFA, IP allowlist, and **zero tenant sidebar code**.
2. **Session-Based Auth (NOT password-per-request):** Gateway verifies `(company_code, user_id, password)` **once** on `POST /auth/login` and issues an opaque Redis-backed session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`).
3. **Dual-Level RLS:** PostgreSQL Row-Level Security enforces **both** `tenant_id` **and** `company_id` (not `tenant_id` alone).
4. **Transactional Outbox:** All side effects (PDF generation, WhatsApp sends, IRN calls, notifications) are written to `outbox_events` in the **same DB transaction** as the business document — guaranteeing zero lost or ghost jobs.
5. **Read Replica for Reports:** Heavy ledger/stage/custom-report queries hit the read replica with strict `statement_timeout` (e.g., 10s) and row caps so noisy neighbors never stall live shop-floor transactions.

---

## 2. Recommended Tech Stack

| Layer | Recommended Choice | Why (vs. Draft 3 "NestJS or Django") |
| --- | --- | --- |
| **Backend** | **Node.js 22 + NestJS + TypeScript** (OpenAPI-first REST) | **Most cost-effective for business + mobile readiness:** single language across backend, web, workers, and future **React Native (Expo)** mobile app. Auto-generates typed API clients for web & mobile. Strong DI enforces module boundaries. |
| **Web Frontend** | **React 19 + TypeScript + Vite + TanStack Query/Table + Tailwind** | Matches calm minimalist mockup tokens (`#fafaf7`, `#f3f2ee`, `#2f6f4f`, `DM Sans`). Responsive PWA for tablets/phones today. |
| **Future Mobile App** | **React Native (Expo) + TypeScript** (Phase later, API-ready Day 1!) | Reuses `shared-types`, `flow-engine`, `qr-engine`, native camera QR scanning, push notifications, & secure Keychain/Keystore token storage (use Bearer JWT + rotating refresh token alongside Web HttpOnly cookie!). |
| **Flow Canvas** | **React Flow (`@xyflow/react`)** + keyboard action panel | Real DAG editing (nodes, edges, branches, snap, zoom, undo/redo) + accessible list/keyboard mode (UP-03). |
| **QR / Barcodes** | **`qrcode` / `bwip-js`** (render) + **USB/BT HID wedge + `zxing-js` / `BarcodeDetector`** (scan) | Supports both instant shop-floor handheld laser scanners (HID keyboard mode) and tablet/phone cameras, plus **ZPL/TSPL/PDF** label output. |
| **Expression Engine** | **JSON Logic** (or **CEL**) | Pure data AST, zero `eval()`, serializable in Postgres, identically evaluable in backend & sandbox preview! |
| **Database** | **PostgreSQL 16** + **Kysely** or **Drizzle ORM** | Explicit SQL control for `SET LOCAL`, RLS policies, window functions, `NUMERIC(18,4)`, advisory locks, and triggers (far safer than heavy magic ORMs for accounting ledgers!). |
| **Connection Pooling** | **PgBouncer (`transaction` pooling mode)** | **CRITICAL:** Set RLS vars using `SET LOCAL` inside `BEGIN...COMMIT`, **never** session-level `SET`, or tenants can leak across pooled connections! |
| **Cache / Queue** | **Redis 7 + BullMQ** | Sessions, rate limits, idempotency locks, delayed jobs, DLQ, per-tenant concurrency caps. |
| **PDF Renderer** | **Playwright (Headless Chromium)** in isolated worker | One HTML/CSS template engine for **both** browser preview and final PDF (DOC-01). No SSRF (`route.abort()` external requests!). |
| **Object Storage** | **AWS S3 (`ap-south-1` Mumbai)** / MinIO local | Server-side KMS encryption, per-tenant prefixes, isolated asset domain for uploaded images, ClamAV scan worker. |
| **Infra & Hosting (Cost-Effective India)** | **Phase 1–2:** Single managed VM / Railway / Render or **AWS Lightsail / small ECS Fargate (`ap-south-1` Mumbai)** + managed Postgres (RDS `db.t4g.small` or Neon/Supabase India) + S3 + Cloudflare R2/WAF<br>**Scale:** ECS Fargate + RDS Multi-AZ + ElastiCache + Read Replica | Keeps early infra spend very low (~**\$60–\$200/month** at launch!) while preserving **100% India data residency** and clean Docker portability with zero lock-in to expensive managed services. |
| **Observability** | **OpenTelemetry + Grafana/Loki/Tempo + Sentry** | Structured logs tagged with `tenant_id`, `company_id`, `request_id`, `correlation_id` (**never** passwords/tokens/PII). |

---

## 3. Multi-Tenancy, Data Isolation & Storage

### 3.1 Three-Tier Entity Hierarchy & Billing Scope
Clarifies the Draft 3 ambiguity:
- **`tenant` (Customer Account):** Owns one or more legal entities (`company`), the **immutable/undeletable Tenant Owner** login, and multi-entity consolidation group (**multi-entity supported from Day 1**).
- **`company` (Legal Entity):** Owns **GSTIN, legal name, auto-generated unique `company_code`**, financial years, document numbering series, Chart of Accounts, bank accounts, logo/letterhead, **per-company policies** (Negative Stock, Dual-UoM, Freight basis, TDS warnings, Scrap valuation), and **per-company metering/billing scope** (unlimited users/quotas at free launch, silently metered for future plans).
- **`plant` → `warehouse` → `location` (bin):** Hierarchical stock sites inside a company. System auto-provisions virtual locations per plant: `IN_TRANSIT`, `QC_HOLD`, `RAW_STORE`, `WIP`, `FG_STORE`, `REJECTED`, `SCRAP`, `JOB_WORK:{vendor_id}`.

### 3.2 Dual-Level PostgreSQL RLS Pattern
Every business table contains `tenant_id UUID NOT NULL` and `company_id UUID NOT NULL`. The application connects as **`app_user`** (non-superuser, `NOBYPASSRLS`).

```sql
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_company_isolation ON purchase_orders
  USING (
    tenant_id  = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND company_id = ANY(
      string_to_array(NULLIF(current_setting('app.allowed_company_ids', true), ''), ',')::uuid[]
    )
  )
  WITH CHECK (
    tenant_id  = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND company_id = NULLIF(current_setting('app.active_company_id', true), '')::uuid
  );
```
> **Note:** On **every** HTTP request and **every** queue job, a DB wrapper opens a transaction and executes `SET LOCAL app.tenant_id = ...`, `SET LOCAL app.active_company_id = ...`, and `SET LOCAL app.allowed_company_ids = ...`. Failing to set them returns **zero rows** (fail-closed!).

### 3.3 Object Storage & Backup Strategy
- **Key structure:** `s3://{bucket}/t/{tenant_id}/c/{company_id}/{category}/{yyyy}/{mm}/{uuid}.{ext}`
- **SVG Hardening (UP-01):** Either **reject SVGs with scripts/external refs** via strict allowlist sanitizer (`SVGO` + `DOMPurify`) **or** rasterize uploaded SVGs to high-DPI PNG (300 DPI) on upload and store PNG for PDF rendering.
- **Hybrid Per-Company Export / Restore:**
  1. **Continuous Cluster PITR** (`ap-south-1`, ≤5 min RPO, quarterly automated restore drills) for full DR.
  2. **Logical Per-Company Snapshot Archive:** Nightly/on-demand dependency-ordered encrypted JSONL/Parquet export per `company_id` + referenced S3 manifest + SHA-256 checksums (`backups/t/{tenant}/c/{company}/`). Restores **one single company** cleanly into a sandbox clone or new company slot with ID remapping and zero impact on other companies!

---

## 4. Identity, Authentication & Access Control

### 4.1 Identity Model (Email + Password, Self-Service, Multi-Entity PK Bifurcation)
- **Super Admin** creates the **Tenant Owner** credentials (`scope_type = 'TENANT_OWNER'`, **immutable/undeletable** until ownership is transferred).
- **Tenant Owner** (or delegated Company Admin) creates **Company Users** (`scope_type = 'COMPANY_USER'`) and **External CA / Accountant** logins (`scope_type = 'EXTERNAL_CA'`, strictly scoped & owner-revocable).
- **Primary Key Bifurcation:** `company_id` + unique lowercase `email` / `display_name` (once a name is taken inside a company, no duplicate name is allowed in that company!). Login accepts **Email + Password** (`company_code` only needed if the same email exists across multiple separate companies; **no mobile/OTP login in 1.0**).
- **Setup Wizard Step 1** auto-generates a unique uppercase **`company_code`** (e.g., `STEELBOX`, alias-protected if renamed) and displays it on Company Profile.

### 4.2 Credential & Session Security (1.0 Scope)
- **Hashing:** **Argon2id** (`m=64MiB, t=3, p=1`) — never stored plaintext/reversible.
- **Self-Service Lifecycle (Updated per Review!):** **Forgot Password** (signed, single-use, 15-min email reset link), **Change Password**, email verification, **plus** admin force-reset/disable.
- **MFA Policy:** **No MFA enforced for tenant users in 1.0** (nullable `mfa_secret`/`mfa_enabled` schema hooks kept ready for future toggle). *Recommended:* keep optional TOTP MFA + IP allowlist on isolated Super Admin (`platform_admins`).
- **Brute-Force Protection:** Rate limit & progressive lockout by `(email)` / `(company_code, email)` and IP (5 failures → 15 min cooldown). Uniform error message (`Invalid credentials`).
- **Sessions (Dual-Client Ready for Web + Future Mobile):**
  - **Web:** Opaque 256-bit session token stored in Redis (`sess:{sha256(token)}`) via `HttpOnly`, `Secure`, `SameSite=Lax` cookie + CSRF token.
  - **Future Mobile App (Expo/RN):** Short-lived Access Token (15 min) + **rotating Opaque Refresh Token** (stored in Redis & device **SecureStore/Keychain**), bound to `device_id`, immediately revocable on disable/"End session"!
  - Idle TTL: 12h (web configurable), Absolute TTL: 7 days (web) / 30 days (mobile refresh). Disable user or "End session" **immediately deletes Redis keys** (logout in <1 second, beating UM-06's 1-minute SLA!).
- **MFA:** Schema-ready (TOTP RFC 6238 + hashed recovery codes); disabled for tenant users in 1.0, **recommended** for Super Admins.
- **Super Admin Identity, Support Access & Destructive Actions (SA-05, SA-09):**
  - Separate `platform_admins` table, separate origin, IP allowlist, 30 min idle TTL.
  - **Consent-Gated Support Access:** Super Admin submits access request with ticket ID + reason + duration (max 2h) → **Tenant Owner** approves in **Security → Support Requests** → system mints a scoped **impersonation token** tagged `impersonated_by = admin_id`. Every action writes to the **tenant's Audit Log** with a visible banner.
  - **Destructive Actions (Tenant Owner Approval Rule!):** No second Super Admin required — instead, **Tenant Owner approval is mandatory** (`pending_deletion_requests`), accompanied by an automatic **per-company backup snapshot download** and a **7-day soft-delete grace window**!

### 4.3 8-Step Deny-by-Default Authorization Pipeline
```mermaid
sequenceDiagram
    participant C as Client
    participant MW as Auth & Policy Guard
    participant DB as Postgres (Dual RLS)
    participant AUD as Audit Writer

    C->>MW: Request + Session Cookie + X-Company-Id
    MW->>MW: 1. Validate session (Redis) & tenant status (ACTIVE/GRACE)
    MW->>MW: 2. Check user status (ACTIVE, !must_change_password)
    MW->>MW: 3. Verify company membership (allowed_company_ids)
    MW->>MW: 4. Check plant & warehouse scope
    MW->>MW: 5. Check document action (VIEW|CREATE|EDIT|SUBMIT|APPROVE|CANCEL|AMEND|EXPORT|PRINT|SHARE)
    MW->>MW: 6. Check record-level rule (e.g., own docs, value cap)
    MW->>DB: BEGIN + SET LOCAL app.tenant_id / active_company_id
    DB-->>MW: Result rows
    MW->>AUD: Write audit event (if mutating) + COMMIT
    MW->>MW: 7. Apply field-level mask/redact (strip purchase_rate, bank_details, margin)
    MW-->>C: JSON Response (masked fields omitted, NOT just hidden in CSS!)
```
> **Critical rule:** Hidden fields (like `purchase_rate` on Screen 07) are **stripped server-side in the DTO serializer** and excluded from exports/reports/search filters — never merely CSS-hidden!

---

## 5. Composable Flow, Routing & Screen Builder (Core Differentiator)

Users build **both** the workflow **and** what each step captures/does by dragging composable building blocks onto a **versioned Directed Acyclic Graph (DAG)** stored in `flow_versions.graph_json`:

### 5.1 Composable Block Palette (User Chooses Everything Inside the Flow)
- **Process Steps:** `DOCUMENT`, `IN_HOUSE_OPERATION` (cut, weld, paint, pack — linked to workstation/machine/rate), **`OUTSIDE_OPERATION` (Job Work / Subcontracting)**, `QC_CHECK` (in-house or vendor-site), `CUSTOM_STEP` (user-named with custom fields, checklist, photos, SLA timer).
- **Control Steps:** `CONDITION` (`if/else` via JSON Logic), `APPROVAL` (single/parallel/sequential), `SPLIT_PARTIAL` (e.g., 60% in-house, 40% outsourced), `REWORK_LOOP` (bounded retries), `NOTIFICATION`.
- **Verification & Posting Attachments (Per Node):**
  - `customFields[]` — user picks existing or defines new typed fields (`text`, `number`, `uom_qty`, `select`, `date`, `photo`, `signature`, `party_ref`, `machine_ref`), visibility per role, required/optional.
  - `qrPolicy` — **`MANDATORY_SCAN` (default for all stock moves)**, `SCAN_WITH_SUPERVISOR_OVERRIDE`, `PRINT_NEW_LABELS`.
  - `postingTrigger` — finite canonical command enum (Section 5.2).
  - `stageKey` — binds this step straight into the Stage-Wise Goods Tracker (so **custom in-house or outside stages appear automatically**!).

```json
{
  "schemaVersion": 2,
  "docType": "PRODUCTION_ROUTING",
  "entryNodeId": "issue_steel",
  "nodes": [
    { "id": "issue_steel", "type": "DOCUMENT", "label": "Issue Steel Sheet", "qrPolicy": "MANDATORY_SCAN", "postingTrigger": "ISSUE_MATERIAL_TO_WIP" },
    { "id": "cut_weld",    "type": "IN_HOUSE_OPERATION", "label": "Cut & Weld", "workcenter": "weld_line_1", "customFields": ["operator_id", "machine_id", "scrap_kg"] },
    { "id": "chk_out",     "type": "CONDITION", "label": "Outsource coating?", "expr": { "==": [{ "var": "order.needsPowderCoat" }, true] } },
    { "id": "jw_coat",     "type": "OUTSIDE_OPERATION", "label": "Powder Coating (Vendor)", "challanType": "GST_JOB_WORK_CHALLAN", "allowedLossPct": 1.5, "returnDaysLimit": 365, "qrPolicy": "MANDATORY_SCAN", "postingTrigger": "ISSUE_TO_JOB_WORKER" },
    { "id": "jw_recv",     "type": "OUTSIDE_OPERATION_RETURN", "label": "Receive Coated Parts", "allowPartial": true, "reconcileYield": true, "qrPolicy": "MANDATORY_SCAN", "postingTrigger": "RECEIVE_FROM_JOB_WORKER" },
    { "id": "qc_final",    "type": "QC_CHECK", "label": "Final QC", "allowPartial": true, "onPass": "POST_QC_TO_STORE", "onFail": "POST_QC_TO_REJECTED" },
    { "id": "fg_pack",     "type": "DOCUMENT", "label": "Pack & Label FG", "qrPolicy": "PRINT_NEW_LABELS", "postingTrigger": "RECORD_OUTPUT_FG" }
  ],
  "edges": [
    { "from": "issue_steel", "to": "cut_weld" },
    { "from": "cut_weld",    "to": "chk_out" },
    { "from": "chk_out",     "to": "jw_coat",  "branch": "TRUE" },
    { "from": "chk_out",     "to": "qc_final", "branch": "FALSE" },
    { "from": "jw_coat",     "to": "jw_recv" },
    { "from": "jw_recv",     "to": "qc_final" },
    { "from": "qc_final",    "to": "fg_pack" }
  ]
}
```

### 5.2 Canonical Posting Command Contract
**Resolves the "user builds anything vs. fixed posting engine" tension.**
Flows **cannot** write ledger entries or arithmetic formulas. Instead, flow nodes may only attach one of a **finite enum of `postingTrigger` commands**:
- Purchase: `RECEIPT_TO_QC_HOLD`, `RECEIPT_DIRECT_TO_STORE`, `POST_QC_TO_STORE`, `POST_QC_TO_REJECTED`, `POST_PURCHASE_BILL_AP`
- Production (In-House): `ISSUE_MATERIAL_TO_WIP`, `RECORD_OUTPUT_FG`, `RECORD_SCRAP_RECOVERY`, `BOOK_ABNORMAL_LOSS`
- **Outsourced / Job Work (First-Class!):**
  - `ISSUE_TO_JOB_WORKER` (Company store / WIP → `JOB_WORK:{vendor_id}` virtual location; generates GST Job Work Challan)
  - `TRANSFER_JOB_WORKER_TO_JOB_WORKER` (**Direct Vendor A → Vendor B** chain without bringing goods back to the factory!)
  - `RECEIVE_FROM_JOB_WORKER` (`JOB_WORK:{vendor_id}` → `QC_HOLD` or `WIP` or `RAW/FG_STORE`; reconciles consumed input + scrap/return + job-work service cost)
  - `JOB_WORK_SCRAP_OR_LOSS` (records normal/abnormal vendor wastage or scrap returned vs. retained by vendor)
  - `POST_JOB_WORK_SERVICE_BILL` (accrues vendor processing charge into WIP/item cost + GST ITC + TDS Sec 194C!)
- Sales: `RESERVE_STOCK`, `DISPATCH_STOCK_TO_TRANSIT`, `DELIVER_CONFIRM`, `POST_SALES_INVOICE_AR_COGS`

### 5.3 Outsourced Manufacturing / Job Work Compliance (India GST Sec 143 & ITC-04)
- **Virtual Vendor Locations:** Every Job Worker (`vendor_id`) gets an isolated stock bucket (`JOB_WORK:{vendor_id}`). Ownership stays on **your balance sheet** — it is **NOT** treated as a sale!
- **Statutory Tracking:** Every outward challan records `challan_date`, `material_type (INPUT | CAPITAL_GOOD)`, `hsn_code`, `expected_return_date`, and **`itc04_due_date`** (`+1 year` inputs / `+3 years` capital goods). Alert worker warns at **30/60/90 days** before deadline (auto-flags deemed-supply risk!).
- **Yield & Wastage Reconciliation:** Matches sent qty vs. `(received_good_qty + returned_raw_qty + returned_scrap_qty + vendor_retained_scrap + loss_qty)`. Variance above flow `allowedLossPct` books to **Abnormal Loss** or **Vendor Debit Note**.
- **Flexible Routing Modes:** Supports **(a) In-house only**, **(b) Outside only (full subcontract)**, **(c) Mixed sequential** (`In-House → Vendor A → Vendor B → In-House`), and **(d) Overflow split** (same step run 60% in-house, 40% at vendor).

### 5.4 Static Publish Validator (Blocks Unsafe Flows)
Before a draft becomes `LIVE` (`version + 1`), the validator runs:
1. **Graph integrity:** No unbounded cycles (only explicit `REWORK_LOOP` with max retry), single entry node, every node reachable, every path terminates.
2. **Posting & Job-Work completeness (Error = Block):** Every `ISSUE_TO_JOB_WORKER` must have a reachable `RECEIVE_FROM_JOB_WORKER` (or settlement path); every stock-moving flow must balance `RECEIPT` ↔ `BILL` (via GRNI) and `ISSUE` ↔ `OUTPUT/WIP`. Cannot post `SALES_INVOICE` without a prior or atomic `DISPATCH`.
3. **QR verification completeness (Error = Block):** No node with a stock-moving `postingTrigger` may disable `qrPolicy` unless company admin explicitly holds `ALLOW_QR_BYPASS` policy (audit-logged).
4. **Role/Actor reachability (Error = Block):** Every manual/approval node has ≥1 **active** user matching the role & plant scope.
4. **Report/Field dependency check (Warning + HARD BLOCK):** Scans saved `reports.required_fields` and **blocks Publish** with a warning listing affected reports until updated (or field is hidden/deprecated rather than deleted).
6. **Sandbox Dry-Run:** Executes the candidate graph against a synthetic sample document using an **in-memory/rolled-back DB transaction**, displaying exact QR scan checkpoints, stock moves, and Dr/Cr journal preview before publishing!
7. **Versioning Rule:** Every document stores `flow_version_id` at creation. Older in-flight documents finish on their original version; new documents start on the latest `LIVE` version. Reports union custom fields (`jsonb` with typed registry in `custom_field_defs`) and display `N/A (not captured in v2)` when absent.

---

## 5A. SaaS Plan & Subscription Pricing Calculator (Super Admin — Separate Feature)

Completely **separate** from tenant ERP accounting, inventory, and sales quoting. Lives inside the **isolated Super Admin Control Plane** (`admin-api` + `admin-web`) so platform pricing, plans, usage-based tiers, and future billing can change **with zero code redeploys** and **zero impact on tenant ERP operations**.

### Capabilities
1. **Composable Plan Builder (No Hard-Coded Plans):**
   - Base fee (₹/month or ₹/year with annual discount %)
   - **Included quotas:** companies, active user seats, plants/warehouses, monthly documents/invoices, storage (GB), e-invoice/e-way bill API calls, WhatsApp messages, PDF renders
   - **Feature entitlements (boolean flags):** `flow_designer_full`, `job_work_itc04`, `qr_mandatory_gate`, `fixed_assets`, `budgets_cost_centres`, `consolidation`, `report_builder`, `form_pdf_designer`, `api_webhooks`, `custom_domain`
2. **Modular Pricing & Overage Calculator:**
   - **Pricing models supported:** Flat tier, Per-seat, Per-company, Usage-based/metered overages (e.g., ₹X per extra 100 invoices, ₹Y per GB, ₹Z per WhatsApp msg), Hybrid base + overage
   - **Add-on packs:** Extra seats pack, extra storage pack, extra GST API bundle, dedicated database/cell surcharge
   - **Discounts, Coupons & Custom Enterprise Quotes:** Launch-free (`₹0`) → grandfathered discount % → trial expiry → promo code → per-tenant custom contract override
3. **Interactive Margin & Unit-Economics Simulator (Super Admin Only):**
   - Input estimated customer usage (users, docs/mo, GB storage, WhatsApp/GSP calls, PDF CPU) → computes **estimated infra + 3rd-party API cost**, **18% GST** (platform SaaS billing), **gross profit ₹ & margin %**, and **break-even price**!
4. **Immutable Entitlement & Subscription Versioning:**
   - Existing customers stay on their **contracted plan version** (`subscription_plan_snapshot`) until migrated; changing a public plan never silently breaks or overcharges live tenants.
   - Connects read-only to **`MTR` (Usage Metering)** to enforce hard/soft limits (warn at 80%, soft-block or overage alert at 100%).
5. **Payment Gateway Ready (Later Activation):**
   - Clean adapter (`Razorpay` / `Stripe India` / manual bank invoice) kept **switched off** during Free Launch, ready to enable when monetization starts. GST-compliant B2B SaaS invoice generation (SAC `998314`, customer GSTIN, reverse/forward charge, HSN summary).

---

## 5B. Label Printing & Mandatory QR Scan Verification Engine

Makes **every physical unit/batch verifiable** and turns QR scanning into a **hard transactional gate**, not an optional convenience.

### 5B.1 Label Data Model & Security
- Every trackable unit (batch, lot, coil, sheet bundle, carton, pallet, or serial item) gets a row in **`stock_labels`**:
  - `label_code` (short human-readable ID, e.g. `LB-2612-00491`)
  - **`qr_payload`** = `ERP1:<label_code>:<8-char-HMAC-sig>` — **opaque, compact (≤ 32 chars → prints crisp even on small 25×15 mm stickers!), zero prices/customer/GST data exposed**, and **signed** so nobody can spoof/guess another company's label!
  - `status`: `PRINTED → ACTIVE → PARTIALLY_CONSUMED → CONSUMED | VOID | REPLACED`
  - `parent_label_id` (**split/repack genealogy!** When 100 kg coil `L1` splits into 40 kg `L2` + 60 kg `L3`, both link back to `L1`!).
- **Printer Output Formats:**
  - **Thermal printers:** Native **ZPL** (Zebra), **TSPL** (TSC/Godex), **ESC-POS** via WebUSB / local tiny print bridge agent
  - **Standard office printers:** **A4 Sticker Grid PDF** (e.g., 2×4, 3×8, 4×10 templates) via the shared Playwright PDF engine
  - **Label Designer (blocks):** Company logo, item code/name, batch, qty/UoM, gross/net weight, mfg/exp date, PO/Job-Work ref, QR code.

### 5B.2 Mandatory QR Gate (Server-Side Enforced!)
Every stock-moving API endpoint (`POST /stock/issue`, `/stock/transfer`, `/qc/decide`, `/job-work/dispatch`, `/job-work/receive`, `/dispatch/confirm`, `/stock-count/submit`) **rejects requests with `422 QR_VERIFICATION_REQUIRED`** unless accompanied by valid server-verified **`scan_proof_ids`**:

| Stock Event | What Must Be Scanned | What the Server Verifies |
| --- | --- | --- |
| **Material Inward (GRN)** | Prints & **re-scans** generated label(s) onto each pallet/bundle | Label applied & qty totals match GRN |
| **QC Accept / Reject** | Scan material label + *(optional)* target bin QR | Correct batch inspected; moves to `RAW_STORE` or `REJECTED` |
| **Production Issue** | Scan raw material label + Production Order QR | Right item/grade, not `REJECTED`, not expired, **FIFO/FEFO warning** |
| **Job Work Out / Return** | Scan outward bundle label; print/scan returned label | Vendor ownership match, qty/weight reconciliation, challan linked |
| **Store-to-Store Transfer** | Scan source bin QR + item label + destination bin QR | Exact bin-level accuracy |
| **FG Output / Packing** | Prints FG box label + scans carton/pallet master label | Links FG box to consumed raw material labels (genealogy!) |
| **Sales Dispatch** | Scan FG label against Sales Order / Pick List | Prevents wrong SKU, wrong batch, or over/under-shipping |
| **Physical Stock Count** | Blind scan of every label in bin | Flags missing, extra, or misplaced labels immediately |

> **Real-World Shop-Floor Escape Hatch (Damaged/Unreadable Label):**
> Never silently allow manual bypass! Instead provide a **`Supervisor Override + Reprint`** workflow: requires role permission `QR_OVERRIDE`, mandatory **photo + reason code**, **logs to immutable Audit Edit Log**, immediately marks old label `REPLACED`, and prints a new signed QR label. High override rate triggers an alert to the Owner!

- **Scanner Hardware & Online-First Resilience:**
  - **All Scanner Types:** Wired USB / Bluetooth **HID 2D Barcode/QR Scanners** (keyboard wedge) **+** mobile/tablet cameras (`BarcodeDetector` / `zxing-js` WASM).
  - **Mandatory `QR + Typed Qty` Always:** Even for bulk/drum/bin/pallet items, operators **scan the QR AND type/confirm the exact quantity**.
  - **Transient Network Resilience (Online-First):** No multi-hour offline CRDT sync (avoids split-brain negative stock). Short Wi-Fi/4G drops store pending form/scan attempts in **IndexedDB with `idempotency_key` + auto-retry** showing *"Not posted yet — waiting for connection"* so zero scans are lost or duplicated!
  - **Duplicate/Debounce Guard:** Same QR scanned within 1.5s ignored unless user switches to *Multi-Pack Count* mode.
  - **Audio/Haptic Feedback:** Distinct *OK chime + green flash* vs. *Error buzz + red banner*!

---

## 6. Immutable Posting Engines & Corrected Indian Accounting

All accounting, stock, costing, and tax postings happen inside a **single ACID database transaction** with an **`idempotency_key`** (`UNIQUE`) to guarantee zero duplicate postings on retries.

### 6.1 Corrected Reference Accounting Entries (Fixing All Draft 3 Bugs!)

| Event | Debit (Dr) | Credit (Cr) | Key Rule / Fix |
| --- | --- | --- | --- |
| **1. Material Inward (98 kg @ ₹100)** | Stock — `QC_HOLD` (₹9,800) | **GRNI Clearing** (₹9,800) | Fixes Screen 07/08 contradiction! Material waits in `QC_HOLD` until QC decides. |
| **2a. QC Accept (e.g. 90 kg)** | Stock — `RAW_STORE` (₹9,000) | Stock — `QC_HOLD` (₹9,000) | Supports **partial accept/reject** (fixes Screen 08!). |
| **2b. QC Reject (e.g. 8 kg)** | Stock — `REJECTED` (₹800) | Stock — `QC_HOLD` (₹800) | Locked out of MRP/production reservations. |
| **3. Purchase Bill (Matched 98 kg + 18% GST)** | GRNI Clearing (₹9,800)<br>Input GST CGST/SGST (₹1,764) | Supplier Payable (₹11,564) *(less TDS if applicable)* | **Blocks over-billing 100 kg on 98 kg GRN** (fixes Screen 09 GST Sec 16(2)(b)!). If supplier sent 100 kg bill, require explicit *Short-Receipt Claim / Debit Note* for 2 kg! |
| **4. Landed Cost Freight Bill (Transporter, ₹500)** | Stock — `RAW_STORE` / Landed Cost Adj (₹500) | Transporter Payable (₹500) *(+ RCM GST if GTA 5%)* | Separate transporter vendor bill! Cost per kg over 98 kg = `(₹9,800+₹500)/98 = ₹105.10/kg` (fixes Screen 09 math!). |
| **5. TDS Deduction (at Bill OR Payment, earlier)** | Supplier Payable (TDS amt) | TDS Payable — Sec 194Q/194C | Fixes Screen 10! Tracks cumulative FY party threshold automatically. |
| **6. Production Issue (to WIP)** | WIP Control A/c | Raw Material / Packing / Paint Stock | Uses **batch-wise / configured costing method** (FIFO / Weighted Avg / Specific Batch). |
| **7. Production Output + Normal vs. Abnormal Loss** | FG Store (True std/normal cost)<br>Scrap Store (realizable scrap value)<br>**Abnormal Loss Expense** (0.4 kg × ₹105.10) | WIP Control A/c<br>Labour & Overhead Applied | Abnormal loss stays out of FG inventory valuation (Ind AS 2 / AS 2 compliant!). |
| **8. Sales Dispatch** | Goods-in-Transit / COGS | FG Store (Actual cost) | Decrements stock immediately; links batch + E-Way Bill. |
| **9. Tax Invoice (30 pcs @ ₹400 + 18% GST)** | Customer Receivable (₹14,160) | Sales Revenue (₹12,000)<br>Output GST (₹2,160) | Generates **IRN + Ack No + QR** via GSP. **Locked after IRN** (only 24h cancel or Credit Note!). |
| **10. Payment Receipt / Supplier Payment** | Bank / Cash | Party Receivable (or vice versa) | Allocates bill-wise against `open_items`, recalculates ageing dynamically from `bill_date + agreed_terms` (fixes Screen 30!). |
| **11. Job Work Dispatch (Outsourced)** | Stock — `JOB_WORK:{vendor}` | Stock — `WIP` / `RAW_STORE` | **Memo/ownership stays ours** (NOT a sale!). Generates GST Challan + ITC-04 timer. |
| **12. Job Work Return + Service Bill** | Stock — `QC_HOLD` / `WIP` (input + service charge)<br>Input GST (on service charge) | Stock — `JOB_WORK:{vendor}`<br>Job Worker Payable (net of TDS 194C) | Capitalizes processing + two-way freight into part cost; abnormal loss booked to expense! |

### 6.2 Core Mathematical Invariants (Checked Nightly + On-Demand)
1. **Double-entry balance:** $\sum \text{debit} = \sum \text{credit}$ on every `journal_entry_id` (DB `CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED`).
2. **Stock ledger conservation:** `item_balances.on_hand_qty == SUM(stock_ledger.qty_delta)` per `(company_id, location_id, item_id, batch_id)`.
3. **Subledger ↔ GL control:** Sum of Customer party ledgers `==` Accounts Receivable GL; Sum of Supplier party ledgers `==` Accounts Payable GL; Sum of Stock valuation `==` Inventory GL accounts.
4. **No negative stock (unless explicitly allowed per company policy):** Enforced with `SELECT ... FOR UPDATE` row lock ordered by `(item_id, location_id, batch_id)` to prevent deadlocks and concurrent overselling!
5. **Reversal-based amendments only:** Posted `journal_entries` and `stock_ledger` rows are **immutable** (`UPDATE`/`DELETE` revoked & blocked by trigger). Amending a GRN **checks downstream dependencies**:
   - If **period is locked** → BLOCK (require adjustment in open period).
   - If **batch already consumed in production** → require explicit costing variance journal rather than silently corrupting closed WIP.
   - If **IRN already issued (>24h)** → BLOCK edit, auto-offer **Credit Note / Debit Note** workflow!

---

## 7. Core PostgreSQL Schema Blueprint

```mermaid
erDiagram
    TENANTS ||--o{ COMPANIES : owns
    TENANTS ||--o{ TENANT_USERS : has
    TENANTS ||--o| SUBSCRIPTIONS : billed_by
    COMPANIES ||--o{ PLANTS : contains
    PLANTS ||--o{ WAREHOUSES : contains
    WAREHOUSES ||--o{ LOCATIONS : contains
    TENANT_USERS ||--o{ USER_COMPANY_MEMBERSHIPS : linked_to
    COMPANIES ||--o{ USER_COMPANY_MEMBERSHIPS : grants
    COMPANIES ||--o{ FLOW_DEFINITIONS : configures
    FLOW_DEFINITIONS ||--o{ FLOW_VERSIONS : versions
    COMPANIES ||--o{ DOCUMENTS : stores
    FLOW_VERSIONS ||--o{ DOCUMENTS : governs
    DOCUMENTS ||--o{ DOCUMENT_LINES : has
    DOCUMENTS ||--o{ JOURNAL_ENTRIES : posts
    JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : balances
    DOCUMENTS ||--o{ STOCK_LEDGER : moves
    DOCUMENTS ||--o{ STAGE_MOVEMENTS : tracks
    STOCK_LABELS ||--o{ STOCK_LABELS : splits_to
    STOCK_LABELS ||--o{ QR_SCAN_PROOFS : verified_by
    DOCUMENTS ||--o{ QR_SCAN_PROOFS : gated_by
    JOB_WORK_CHALLANS ||--o{ DOCUMENTS : references
    SUBSCRIPTIONS ||--o{ PLAN_VERSIONS : snapshots
    PLAN_VERSIONS ||--o{ PLAN_ADDONS : includes
    TENANTS ||--o{ USAGE_METERS : measures
    COMPANIES ||--o{ AUDIT_EVENTS : logs
    COMPANIES ||--o{ OUTBOX_EVENTS : emits
```

### Critical Constraints & Indexes
- **`NUMERIC(18,4)`** for all money, qty, rates (NEVER `FLOAT` / `DOUBLE PRECISION`!). Use **`NUMERIC(18,6)`** for unit rates where division creates fractions (e.g., landed cost `₹105.102041/kg`).
- **`documents`:** `UNIQUE (company_id, doc_type, financial_year_id, doc_number)` (GST rule: max 16 chars for tax invoices).
- **`journal_lines`:** `CHECK ((debit >= 0 AND credit = 0) OR (credit >= 0 AND debit = 0))`, plus deferred trigger asserting `SUM(debit) = SUM(credit)`.
- **`audit_events`:** `prev_hash`, `entry_hash` (`SHA-256(prev_hash || payload || ts)`) — append-only, `REVOKE UPDATE, DELETE` from `app_user` (Companies Act Rule 3(1) Edit Log compliance!).
- **`stock_balances` (materialized snapshot updated in-txn):** Primary key `(company_id, location_id, item_id, batch_id)` for fast availability checks with `FOR UPDATE` locking.
- **`outbox_events`:** Partial index `WHERE status = 'PENDING' ORDER BY created_at` for sub-second worker pickup.

---

## 8. Stage-Wise Goods Tracker, PDFs & External Integrations

### 8.1 Stage-Wise Goods Tracker (Derived View, Never Manually Typed)
- **Canonical stages (complete list fixing Sec 4.3):**
  `ORDERED` → `IN_TRANSIT_IN` → `QC_HOLD` → `RAW_STORE` (or `REJECTED`) → `IN_PRODUCTION_WIP` → `JOB_WORK` → `FG_STORE` → `DISPATCHED_IN_TRANSIT` → `WITH_CUSTOMER` (plus `RETURNED`).
- **Mechanism:** Every document state transition appends to `stage_movements (batch_id, from_stage, to_stage, qty, location_id, doc_id, entered_at)`. Current stage balance is a projection; **dwell-time alerts** (GT-04) run via a periodic worker comparing `now() - entered_at > sla_hours`.
- **Batch Traceability (GT-03):** Recursive CTE over `stock_ledger` linked by `source_doc_id` / `production_order_id` gives instant backward (FG → raw batch → GRN → PO → supplier) and forward (raw batch → production → FG → dispatch → invoice → customer) genealogy!

### 8.2 PDF Rendering, Share Links & Third-Party Adapters
- **Single PDF Service:** React/Handlebars HTML template styled with company profile (`logo_png_url`, `letterhead`, `signature`, `gstin`, `bank_details`, **mandatory IRN + Ack No + QR SVG** for tax invoices). Rendered identically for **preview** and **Playwright PDF**.
- **Versioned Document PDFs (DOC-04):** Immutable `document_pdfs (doc_id, version, sha256, s3_key, is_amended_copy, created_at)`.
- **Public Share Links (DOC-03):** Cryptographically random 256-bit token stored hashed in `share_links (token_hash, doc_pdf_id, expires_at, revoked_at, first_opened_at, open_count)`. **No PII in URL.**
- **Adapter Interfaces:**
  - `GstProvider` (e.g., ClearTax / Masters India / Sandbox GSP) — IRN, 24h cancel, E-Way Bill Part A/B, GSTR-2B fetch.
  - `MessagingProvider` (Email SES/Postmark + **customer-connected own WhatsApp Business number** + **1-click PDF download & `wa.me` / OS native share redirect** — zero platform WhatsApp API spend!).
  - **Failure fallback:** Circuit breaker + exponential backoff + manual JSON/PDF download fallback when GSP is down.

---

## 9. Suggested Monorepo Structure

```text
manufacturing-erp/
├── apps/
│   ├── api/                 # NestJS modular monolith (tenant API)
│   ├── admin-api/           # Isolated Super Admin control plane API
│   ├── worker/              # BullMQ workers (PDF, GSP, WA, import, alerts, ClamAV)
│   ├── web/                 # Tenant React + TS + PWA (desktop + tablet/phone)
│   └── admin-web/           # Super Admin React + TS (separate build & deploy!)
├── packages/
│   ├── shared-types/        # Zod schemas, OpenAPI DTOs, error codes, currency/GST utils
│   ├── flow-engine/         # Pure TS DAG validator, JSON Logic evaluator, simulator
│   ├── saas-pricing-engine/ # Pure TS plan/quota/overage/unit-economics calculator (Super Admin)
│   ├── qr-engine/           # Signed QR payload codec, ZPL/TSPL/PDF label generator
│   ├── posting-contracts/   # Canonical PostingTrigger enums & ledger entry builders
│   ├── pdf-templates/       # Shared HTML/CSS templates (preview == print)
│   └── ui/                  # Design system tokens (DM Sans, #fafaf7, #2f6f4f)
├── db/
│   ├── migrations/          # Versioned SQL migrations + RLS policies + triggers
│   └── seed/                # Demo tenant + CA-verified Indian CoA & GST templates
└── infra/                   # Terraform (AWS ap-south-1), Docker, CI/CD, restore drills
```

### Key Non-Negotiable Test Suites
1. **RLS Isolation Suite:** Spins up 2 tenants × 2 companies; asserts every repository method returns **0 cross-tenant / cross-company rows** even if app WHERE clauses are deliberately omitted.
2. **Accounting Property Tests:** Random sequences of PO → GRN → Partial QC → Bill → Debit Note → Freight → Production (with scrap & abnormal loss) → Dispatch → Invoice → Receipt; asserts **all 4 invariants hold after every step**.
3. **Concurrency / Race Tests:** 20 parallel dispatches against 10 pcs stock → exactly 1 succeeds (or partial), **zero negative stock**, zero deadlocks.
4. **Flow Fuzz Tests:** Generates valid/invalid DAGs; asserts validator rejects unsafe graphs and runtime executes valid ones identically to sandbox dry-run.
5. **PDF Visual Regression:** Snapshot compares preview HTML vs. rendered PDF output for invoices (with IRN/QR), statements, and challans.
6. **Field Masking Tests:** Requests every endpoint & CSV export as `Store keeper`; asserts `purchase_rate`, `supplier_bank`, and `margin` keys **do not exist** in HTTP JSON payloads.
7. **QR Gate Enforcement Tests:** Attempts every stock-moving API without `scan_proof_ids`, with an already-consumed label, with a **wrong-item** label, or with a **forged HMAC signature** → asserts `422` rejection; verifies `Supervisor Override` requires photo + reason + writes immutable audit record.
8. **Job Work / ITC-04 Reconciliation Tests:** Chains `In-House → Vendor A → Vendor B → In-House` with partial returns & scrap; asserts zero ghost stock in `JOB_WORK:{vendor}`, exact cost capitalization, and accurate ITC-04 deadline alerts.
9. **SaaS Pricing & Quota Gate Tests:** Simulates flat/per-seat/usage/overage plans, coupon discounts, GST 18%, grandfathering on plan edit, and hard/soft quota blocks at 80%/100% — asserts zero coupling to tenant ERP accounting ledgers.

---

## 10. Full-Scope Pre-Launch Roadmap (Aligned to Pulkit's Choice A3)

Public launch happens **after full 1.0 scope** (including Fixed Assets, Budgets, Consolidation, Form/PDF Designers, and SaaS Pricing Calculator) is complete — **with strict internal UAT/sandbox dogfooding gates at the end of every phase** so bugs and accounting flaws are caught early rather than at Month 20+.

| Phase | Scope | Effort / Duration (6–8 FTE) | Internal Verification Gate |
| --- | --- | :---: | --- |
| **Phase 0: Decisions & Spikes** | Finalize Draft 2 costing/NFRs, CA sign-off on Indian CoA/GST/TDS/MSME/ITC-04/Schedule II, DAG Flow RFC, `STEELBOX` & Group-Owner auth RFC, Dual-RLS + PgBouncer spike, GSP/WA vendor selection, Dual-UoM spec | 4–6 weeks | Signed ADRs + CA-approved posting matrix |
| **Phase 1: Core Platform & Control Plane** | Dual-RLS foundation, `tenant_users` + Admin-created logins + MFA + `GROUP` owner + mobile-ready auth, **Isolated Super Admin Control Plane + SaaS Plan/Pricing Calculator + Metering & Quotas**, Company Profile (logo PNG/sanitized SVG), Masters (dual-UoM), Audit Edit Log | 3–3.5 mo | Isolation suite green; SaaS pricing simulator verified |
| **Phase 2: Transaction Core + Mandatory QR + Basic Flow** | **DAG Flow Runtime** (branches, conditions, custom fields), **Label Printing (ZPL/TSPL/A4 PDF) + Mandatory QR Scan Gate**, PO → GRN (`QC_HOLD`) → Partial QC → Bill (GRNI + 3-way match + TDS-at-credit) → Landed Cost → Sales/Dispatch → Invoice (IRN/QR/E-Way Bill) → Credit/Debit Notes → Ledgers/Ageing (MSME 43B(h)) → PDF & Share | 4–5 mo | Internal end-to-end GST invoice & trial-balance reconciliation |
| **Phase 3: Manufacturing & Outside Job Work** | Multi-version BOM, In-House Production Orders, WIP/Output/Scrap/Abnormal Loss, **Outsourced / Job Work (`OUTSIDE_OPERATION`, Vendor A→B, yield/scrap, ITC-04)**, Stage-Wise Goods Tracker (in-house + vendor stages) + Batch/Label Genealogy, Shop-floor responsive Web/PWA QR screens | 4–5 mo | Hybrid in-house + outsourced dry-run reconciled to stock & GL |
| **Phase 4: Full Visual Builders** | Full React Flow DAG editor (drag/reorder/branch/parallel/rework/sandbox dry-run/diff/revert), **Form Designer**, **PDF & Label Template Designers** | 3–3.5 mo | Non-tech admin edits live flow, form & PDF safely |
| **Phase 5: Accounting Depth & Reporting** | Bank statement import & reconciliation, Report Builder + scheduled exports, **Cost Centres & Budgets**, **Fixed Assets (Schedule II SLM/WDV + IT Act block WDV)**, **Multi-company inter-company GST & consolidation** | 3.5–4.5 mo | Practising CA signs off statutory statements, FA & consolidation |
| **Phase 6: Migration, Hardening & Full 1.0 Launch** | Tally XML/Excel dry-run import wizard, ASVS L2 pen-test, load tests, accessibility audit, DPDP anonymization, docs & **Public Full-Scope 1.0 Launch** (with future React Native/Expo mobile app queued on the verified OpenAPI contract) | 2.5–3 mo | Pen-test clean, DR restore drill passed, GA launch |

> **AI-Accelerated Build Mode (`Q5`):** Because **AI drives the implementation**, human FTE timelines above compress dramatically — *provided* we build in clean, small vertical phases with strict TypeScript/Zod/OpenAPI contracts, automated RLS + accounting property tests, and mandatory staging verification gates after every phase! *(Also: 2–3 friendly factories testing staging builds from Phase 2 onward stays strongly recommended.)*
