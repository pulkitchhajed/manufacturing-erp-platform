# Manufacturing ERP Platform (PRD v4.0)

India-first, multi-entity, configurable Manufacturing ERP built from [docs/PRD_v4.md](docs/PRD_v4.md) and [docs/ARCHITECTURE_v1_3.md](docs/ARCHITECTURE_v1_3.md).

## Completed Modules
1. **Docs (`docs/`):** Locked `PRD_v4.md`, `ARCHITECTURE_v1_3.md`, `AUDIT_DRAFT3.md`.
2. **PostgreSQL 16 Schema & Dual-Level RLS (`db/`):** `001_core_platform_and_rls.sql`, `002_flow_qr_ledgers_and_audit.sql`, `001_uom_seed.sql` (29 standard units + `FREE_LAUNCH` unlimited plan).
3. **Pure TypeScript Core Packages (`packages/*`):**
   - `@erp/shared-types` — Canonical enums, 29 UoMs, auto `company_code`, GSTIN / Rule 46 validators, error codes.
   - `@erp/platform-core` — scrypt password hashing, dual Web/Mobile rotating sessions, 8-step deny-by-default RBAC, server-side field masking, `SET LOCAL` RLS helper, hash-chained Companies Act Rule 3(1) Audit Edit Log, SVG XSS/SSRF sanitizer, checksummed logical per-company backup archives.
   - `@erp/flow-engine` — Branching DAG validator, safe JSON Logic evaluator (zero `eval()`), hard-block on deleting report-dependent fields, orphaned-approver → `TENANT_OWNER` fallback, sandbox dry-run simulator.
   - `@erp/qr-engine` — Compact signed QR codec (`ERP1:<code>:<hmac8>`, ≤32 chars), mandatory `QR + typed qty` gate verifier, Supervisor Override rules, remnant split helper, ZPL & TSPL thermal label renderers.
   - `@erp/posting-contracts` — Double-entry builders (GRN→`QC_HOLD`/GRNI, Partial QC, 3-way match blocking GST 16(2)(b) over-billing, Landed Cost + GTA RCM 5%, Abnormal Loss, Job Work capitalization + scrap deduction + TDS 194C, 24h IRN lock, MSME Sec 43B(h)).
   - `@erp/saas-pricing-engine` — Isolated Super Admin SaaS plan, overage, coupon, GST SAC `998314`, and unit-economics margin/break-even simulator.
   - `@erp/accounting-depth` — Fixed Assets (Companies Act Schedule II SLM/WDV + IT Act `<180 day` 50% rule), Cost Centres & Budgets, Bank CSV Auto-Reconciliation, Tally XML / CSV Dry-Run Import Wizard, Inter-Company Consolidation Eliminations, Configurable PDF Template Designer, and Printable A4 QR Label Grid.
4. **Tenant ERP API & Web App (`apps/api` + `apps/web`):** Port **`4000`** (`GET /openapi.json`, calm `#fafaf7` / `#2f6f4f` `DM Sans` UI with drag-and-drop Flow Designer, PDF Template Designer, Fixed Assets, Budgets, Bank Recon, Tally Import Wizard, A4 QR Label Grid, and ITC-04 Alerts, plus `apps/api/src/persistence.ts` Postgres Dual-RLS transaction adapter & local snapshot helper).
5. **Isolated Super Admin Control Plane (`apps/admin-api` + `apps/admin-web`):** Port **`4100`** (separate identity pool, zero tenant sidebar, SaaS Pricing Calculator, per-company metering, consent-gated support & Tenant-Owner-approved deletion).
6. **Integration Suite (`tests/e2e.test.ts`):** Exercises full live HTTP lifecycle across both servers (**32/32 tests passing**).

## Run Locally (Node >= 22.12, zero external npm install required)
```bash
npm run test:all          # Runs all 26 unit + full E2E integration tests
npm run start:api         # Tenant ERP App + API -> http://localhost:4000
npm run start:admin       # Isolated Super Admin Console -> http://localhost:4100
```

### Demo Credentials
- **Tenant Owner:** `owner@steelbox.in` / `OwnerPass@2026`
- **Store Keeper (masked rates/bank/margin):** `store@steelbox.in` / `StorePass@2026`
- **External CA:** `ca@auditfirm.in` / `CaPass@2026`
- **Super Admin (port 4100 only):** `admin@erphq.in` / `SuperAdmin@2026`

## Local Database Infrastructure (when Docker is installed)
```bash
docker compose up -d
```
