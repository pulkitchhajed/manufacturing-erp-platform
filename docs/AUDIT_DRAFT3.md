# Manufacturing ERP Platform — PRD (Draft 3) & 35-Screen UI Audit

> **Scope reviewed:** [Manufacturing ERP Platform PRD Update and Architecture (Draft 3).docx](https://docs.google.com/document/d/1uvz_VLwt6b1-E-G5dlNPJ6DK8GRBCbSO/edit?usp=drivesdk&ouid=111121684589845286838&rtpof=true&sd=true) and all **35 interactive wireframe screens** inside [Manufacturing ERP UI direction mockups.html](https://drive.google.com/file/d/1_bnx-Y5qhEatYcBThqnn3XLLPnForagH/view?usp=drivesdk).
> **Missing referenced doc:** *Draft 2* (explicitly referenced for costing methods in Section 9, NFRs, and Flow Guide) was **not provided**, so those specifications cannot be verified.

---

## 1. Executive Verdict

The product vision (India-first SME manufacturing ERP with a **user-configurable Flow Designer** as the differentiator over Tally, Zoho, ERPNext, and Odoo) is **strong and well-motivated**. The UI aesthetic (`DM Sans`, calm `#fafaf7` canvas, `#2f6f4f` accent, uncluttered tables, hairline borders) is genuinely refreshing compared to legacy ERPs.

**However, Draft 3 is NOT ready to build yet.** It contains:
- **Critical accounting, GST, TDS, and costing math errors** in the reference walkthrough itself (if devs implement these screens literally, the ERP will produce illegal/unreconcilable books).
- **Critical security & multi-tenancy flaws** (conflated tenant/company isolation, admin-handled plaintext passwords, Super Admin inside the tenant sidebar, password auth described per-request).
- **A fundamental data-model mismatch in the Flow Designer** (PRD promises branching conditions, reordering, versioning, and field-level coupling; the actual wireframe JS is a flat linear array).
- **Severe scope vs. timeline vs. unit-economics risk** ("all accounting + full ERP + free launch" = 230–320 person-months with paid third-party APIs and zero pilot customer before Month 19–26).

| Area | Readiness | Key Blocker Count |
| --- | :---: | :--- |
| Accounting, GST, TDS & Costing | 🔴 **Not Ready** | 8 critical errors/contradictions |
| Identity, Auth & Multi-Tenancy | 🔴 **Not Ready** | 7 critical flaws |
| Flow & Metadata Engine | 🟠 **Needs RFC** | 5 architectural contradictions |
| PRD ↔ UI Consistency | 🟠 **Gaps** | 12+ mismatches & missing flows |
| Compliance (India) | 🟠 **Incomplete** | Edit Log, MSME 43B(h), DPDP vs 8-yr retention |
| Roadmap & Unit Economics | 🔴 **High Risk** | Unrealistic Phase 1 & un-capped free launch |
| Visual UI Direction | 🟢 **Strong** | Needs error/empty/mobile/a11y states |

---

## 2. Critical Accounting, Costing, GST & Math Bugs (Caught in the Screens)

These are **verifiable numerical and statutory errors** directly inside the 35 mockup screens and PRD:

### 2.1 BOM Costing Math Is Internally Impossible (Screen 12 vs. Screens 11, 14, 17, 32)
- **Screen 12 (Bill of materials — Large storage box v2):**
  - Steel sheet 1.2 mm: `2 kg` (Screen 9 landed cost = `₹105/kg` → **`₹210`**; even un-freighted PO rate `₹100/kg` → **`₹200`**)
  - Packing carton: `1 pc` (Screen 6 rate = `₹50/pc` → **`₹50`**)
  - Paint: `0.1 litre` (rate not shown anywhere)
  - **Screen 12 claims:** *Material cost = **`₹214`**, Labour & machine = **`₹40`**, Total = **`₹254`**.*
  - **Bug:** Steel (`₹210`) + Carton (`₹50`) = **`₹260` before paint and before ₹40 labour!** Total real cost would be **`₹300+`**, not `₹254`.
- **Downstream ripple:** Screens 11 (`10 pcs = ₹2,542`), 14 (`₹254.20/box`), 17 (Margin `₹4,374` on `₹12,000` sale → COGS `₹7,626 = 30 × ₹254.20`), and 32 (P&L Gross Profit `₹4,374`) all use `₹254.20` — so the **entire reference P&L is built on an impossible BOM**.
- **Also missing in Screen 14 (Record output):** Only steel consumed (`82 kg`) is captured — **packing cartons, paint, scrap recovered** (promised on Screen 12: *"Scrap from cutting comes back to stores as a scrap item"*), and **actual labour/machine cost** are missing!

### 2.2 Purchase Bill Short-Receipt & GST ITC Violation (Screen 09)
- Screen 09 shows: **Ordered `100 kg`**, **Received `98 kg`**, **Billed `100 kg`** (`2 kg difference`).
- The screen says: *"The bill is for more than was received. **Accepting posts the bill as billed.**"*
- **Why this is WRONG:**
  1. **Stock vs. Books mismatch:** Inventory received 98 kg; booking 100 kg creates a ghost 2 kg variance with no specified accounting treatment (Goods-in-Transit? Purchase Price Variance? Supplier Debit Note claim?).
  2. **GST Law Violation (CGST Act Sec 16(2)(b)):** A buyer **cannot claim Input Tax Credit (ITC)** on goods **not received**. Posting ₹1,800 full ITC on 100 kg when only 98 kg arrived is non-compliant in India.

### 2.3 Landed Cost / Freight Allocation Math Error (Screen 09)
- Freight bill = `₹500`. Screen claims: *"Cost per kg after freight **`₹105`** — Spread by value across the items **received**."*
- Check the math:
  - Over `100 kg` billed: `(₹10,000 + ₹500) / 100 = ₹105.00/kg`.
  - Over `98 kg` received: `(₹9,800 + ₹500) / 98 = ₹105.10/kg`!
- **Also missing:**
  - Who is the **freight vendor** (transporter vs. material supplier)? How is the separate transporter bill booked?
  - **GST / RCM on GTA freight** (5% RCM or 12% forward charge in India) is completely ignored.

### 2.4 Wrong Timing for TDS Deduction (Screen 10)
- Screen 10 (**Pay supplier**) states: *"Tax deducted at source is worked out **here** when it applies."*
- **Why this is WRONG under Indian Income Tax Act (e.g., Sec 194C, 194Q, 194J):** TDS must be deducted at **credit to party account (bill booking) OR payment, whichever is earlier** — NOT only at payment time! If a bill is booked on 31 March and paid in April, deducting TDS only at payment violates tax law and causes disallowance/interest.

### 2.5 Contradictory Stock Posting Point: Material Inward vs. Quality Check (Screens 07, 08, 27)
- **Screen 07 (Material Inward):** *"Submitting adds 98 kg steel and 40 cartons to **Store A**. **Accounts update on their own.**"*
- **Screen 08 (Quality check):** *"**Accepted material goes to Store A.** Rejected material goes to the Rejected store and cannot be used."*
- **Screen 27 (Where goods are):** Shows B-2611-04 (`98 kg`) in **`Quality hold, Plant 1`**, NOT Store A.
- **Contradiction:** Three screens disagree on **where** stock sits and **when** it becomes usable or hits accounting (GRNI / Goods Received Not Invoiced clearing account is never mentioned anywhere in the PRD or UI!).

### 2.6 Quality Check Tolerance & Partial Rejection Bugs (Screen 08)
- Standard: `Weight per sheet: 9.4 kg ± 2%` (valid range: `9.212 kg` to `9.588 kg`).
- Found value is entered as **`>9.5 kg`** → marked **`Pass`**. A non-numeric string like `>9.5 kg` cannot be validated automatically (e.g., `12 kg` is `>9.5 kg` and fails!).
- Actions are binary only (**`Reject`** or **`Accept all`**). No **partial accept / partial reject / accept with deviation** (extremely common in steel/sheet manufacturing).

### 2.7 Ledger vs. Outstanding Due-Date Contradiction (Screens 05, 29, 30)
- **Screen 05:** Gupta Traders payment terms = **`30 days`**.
- **Screen 29 (Ledger on 20 Dec 2026):** Remaining balance of **`₹9,440`** comes from **Invoice 0098 dated `5 Nov 2026`** (**45 days ago**!).
- **Screen 30 (Outstanding):** Marks Gupta Traders `₹9,440` as **`Not due`**!
- **Bug:** It is **15 days overdue** (`45 - 30 = 15`), NOT "Not due".

### 2.8 Production Order & Stage Tracker Quantity Confusion (Screens 03, 06, 13, 14, 27)
- **Screen 03 (Home)** says PO 0014 is **`₹6,20,000`**; **Screen 06 (PO 0014)** totals **`₹6,19,500`** (`₹500` mismatch).
- **Screen 13 (Production order 0031):** Total qty `40 pcs`, *"Made so far: **28 of 40**"* (`57 kg` steel issued, `28` cartons issued).
- **Screen 14 (Record output for PO 0031):** Button says **`Receive 40 boxes into stock`** and steel used is **`82 kg`** (doesn't reconcile with `28` already completed — would total `68` boxes instead of `40`!).
- **Screen 27 (Where goods are):**
  - Lists `Large box BX-2612-01` as *In production `12 pcs`* AND *Dispatched `30 pcs`* AND *With customer `30 pcs`* (looks like `30 pcs` is double-counted across Dispatched & With customer, while total `40 pcs` of PO 0031 doesn't add up).
  - Raw steel shows `3,700 kg` ordered + `1,200 kg` on the way = `4,900 kg` (PO 0014 was `5,000 kg`; no explanation for the missing `100 kg`).
- **Missing stage:** `Rejected / Quarantine / Rework` and `With Job Worker (subcontracting)` are **missing** from the PRD Section 4.3 stage table even though Screen 5 has a **Job worker** (`Sharma Job Works`) and Screen 8 has a **Rejected store**!

---

## 3. Critical Security, Identity & Multi-Tenancy Flaws

| # | Flaw | Location | Why It's Dangerous |
| --- | --- | --- | --- |
| **S1** | **Super Admin shares the tenant UI sidebar** | Screens 24 & 33 | Both Platform screens show `Steel storage boxes \| Switch company · 2 plants \| Home \| ... \| Platform`. Directly violates PRD Sec 2.1 & SA-09 (*"separate identity pool"*). Creates risk of accidentally mounting admin routes inside the tenant app bundle. |
| **S2** | **Password sent/checked "at the gateway" on requests** | PRD Sec 2.3 | Says *"The gateway identifies the user from the company code, user ID and password..."* — reads as stateless credential checking per request rather than exchanging credentials **once** at `/auth/login` for a short-lived session token / HTTP-only cookie. |
| **S3** | **Weak password wording ("stored scrambled")** | PRD Sec 2.1, UM-05, Screen 26 | Ambiguous engineering requirement. Must explicitly mandate **Argon2id** (or bcrypt) salted one-way hashing, never reversible encryption. |
| **S4** | **Group Owner login paradox** | PRD Sec 2.1, UM-04, UM-08, Screen 35 | Logins are scoped to **one company** (`company_code + user_id + password`), yet a group owner can be linked to **multiple companies**. Which `company_code` do they enter? Which company admin owns/resets their password? Can Company A's admin lock them out of Company B? |
| **S5** | **Missing `company_code` creation** | Screens 01, 25 vs Screen 35 | Screen 35 requires `STEELBOX`, but neither Setup (Screen 01) nor Company Profile (Screen 25) captures, validates uniqueness of, or displays the `company_code`! |
| **S6** | **RLS only covers `tenant_id`, not `company_id`** | PRD Sec 2.2 | *"PostgreSQL row-level security enforces `tenant_id` on every query"*. If a tenant has 2+ companies and Staff A only has access to Company 1, a bug in app code can leak **Company 2's** books/salaries/customers to Staff A! |
| **S7** | **Per-company backup restore is misleading** | PRD Sec 2.2 | In a shared-schema Postgres DB, restoring *one company* is NOT a native DB restore — it requires a custom logical dependency-ordered export/import tool, handling global IDs, tenant users, inter-company links, audit hashes, and object storage files. |
| **S8** | **Admin-created password handoff & reset risks** | PRD UM-02, UM-05, UM-10, SA-10 | Admin sets password and must transmit it out-of-band (likely plaintext WhatsApp!). No temporary-password expiry, no brute-force lockout / rate limit per `(company_code, user_id)`, no identity-verification SOP for Super Admin resetting an Owner's password (major social-engineering risk!). |
| **S9** | **SVG upload XSS risk** | PRD UP-01, Screen 25 | Allows **`.svg` uploads up to 2 MB** ("appears on PDFs and screens at once"). Raw SVG can embed `<script>` tags (stored XSS) or trigger SSRF when rendered by headless Chromium into PDFs! Must sanitize SVG (DOMPurify/SVGO) or rasterize to PNG server-side and serve from an isolated CDN domain with `Content-Disposition`/strict CSP. |
| **S10** | **No CSRF, session timeout, or IP/device anomaly specs** | PRD Sec 2.5, UM-09 | Missing idle timeout, max session TTL, `SameSite`/`HttpOnly`/`Secure` cookie policy, concurrent session policy, and password complexity rules. |
| **S11** | **Unverified MFA recovery & "two-person delete" mechanics** | PRD SA-09, UM-04 | No backup/recovery codes for MFA. "Two-person approval for destructive actions" has no defined state machine or expiry (and who is the *second person* if Pulkit is initially a solo founder?). |

---

## 4. Flow Designer & Metadata Engine Contradictions

The Flow Designer is declared the **#1 core differentiator** (PRD Section 3), yet has severe spec-vs-implementation gaps:

1. **Flat Array vs. Directed Graph (DAG):**
   - Inspecting Screen 21's actual JavaScript (`DCLogic`), `this.state.steps` is a **1D flat array** (`steps.map(...)`) with `add` only appending to the end (`[...st.steps, newStep]`).
   - **No drag-to-reorder**, **no inline step editing**, **no Undo/Redo**, **no edge drawing**.
   - Yet the palette includes **`Condition`** (*"If the supplier is new, add an Approval step"*), and real manufacturing needs **branches** (QC Pass → Store vs. QC Fail → Rework/Return), **parallel approvals** (Owner AND Finance), and **thresholds**. A flat array cannot represent a branching workflow!
2. **Tension with "Fixed Posting Engines":**
   - PRD Sec 2.4: *"Posting engines: Fixed code, no tenant-specific logic."*
   - PRD Sec 3.1: *"When stock and accounts post (for example, at receipt or at bill)."*
   - **Unresolved:** How does a flow dynamically decide *when* stock/accounts post without breaking the double-entry clearing accounts (e.g., if a user skips `Material Inward` and posts at `Purchase Bill`, or puts `QC` *after* `Stock Posting`)? The PRD needs an explicit **finite state transition / Posting Trigger contract**.
3. **Rule Expressions Undefined:**
   - *"When order value is greater than 5,00,000, ask the Owner to approve"* — Evaluated on **pre-tax** (`₹5,25,000`) or **post-tax** (`₹6,19,500`)? What happens when an approver is disabled or on leave (delegation/escalation)? What expression syntax/library is used?
4. **Live Flow Edit vs. In-Flight Documents & Reports:**
   - Keeping older documents on the flow version they started with is **good**, *but*:
     - What about **retroactive amendments** (Screen 23) to a document created on v1 when the company is on v4?
     - What about **reports** (e.g., `Wastage by machine`) spanning documents from v2 (no `Machine` field) and v3 (has `Machine` field)?
     - What about **custom stages** in the Goods Tracker (GT-06) when renamed/deleted between versions?
5. **Form Designer & PDF Designer Missing:**
   - Only 1 of the 4 drag-and-drop designers listed in Sec 3.4 exists in the mockups. PRD defers Form & PDF designers to Phase 4, yet DOC-01/07 and Screen 21 imply custom fields immediately drive forms, PDFs, and reports from Phase 1/2.
6. **Custom Steps Have No Schema:**
   - What fields, SLA timers, attachments, notifications, or validations can a `Custom step` hold? How are they stored and queried in the Report Builder?

---

## 5. PRD ↔ UI Mismatches & Missing Screens / Edge Cases

### 5.1 Direct Mismatches
| Item | PRD Draft 3 | UI Mockups | Conflict |
| --- | --- | --- | --- |
| **Setup Wizard** | 4 steps implied (Sec 8) | Screen 1 = "Step 1 of 4", Screen 2 = "Step 2 of 4" | **Steps 3 and 4 are missing** (Screen 2 says "Next: add plants and create your team's logins", then jumps to Company Profile `Company.dc.html` with no step indicator!) |
| **Company vs. Tenant on Super Admin** | Tenant owns multiple companies, plans, seats (Sec 2.1) | Screen 33 shows **one company name** (`Steel storage boxes Pvt Ltd`), no `Companies` count, no company list | Ambiguous whether plans/seats/storage limits are **per tenant** or **per company** (UP-05 even says *"Per-company storage"*, contradicting Sec 2.1!) |
| **Approval Threshold Basis** | Plain-language rule `> ₹5,00,000` (Sec 3.2) | PO 0014 taxable `₹5,25,000`, total `₹6,19,500`, Home says `₹6,20,000` | Undefined whether rules evaluate taxable value or grand total |
| **Permissions Granularity** | Plant, warehouse, doc, action, field, **record** (Sec 2.3) | Screen 22 shows only `See / Create / Approve`; Screen 34 shows flat checkboxes | Missing **Edit, Cancel/Void, Amend, Export, Print, Share**, **record-level** ownership rules, and **Plant 2** in Store keeper view |
| **E-Invoice IRN & QR** | P0 (DOC-06): IRN + QR printed on tax invoices | Screen 17 says `E-invoice Generated`, Screen 28 preview **has no IRN, Ack No., Ack Date, or QR code!** | Missing statutory fields on the actual invoice preview |
| **Share Link Controls** | DOC-03: expiry, revoke, open tracking | Screen 28 has `Copy link` only | Missing expiry picker, revoke button, delivery/open status tracker |
| **Bank & Payment References** | Sec 4.7: cheque/payment tracking, reconciliation | Screens 10 & 18 have no payment mode (NEFT/RTGS/UPI/Cheque), UTR/cheque no., or TDS field | Incomplete payment capture |
| **MSME / Udyam Tracking** | LED-06: small-supplier payment-date warnings | Screen 5 (Parties) has no MSME/Udyam/Micro/Small classification or written-agreement flag (15 vs 45 days!) | Warning on Screen 30 cannot actually be computed! |
| **Unit Consistency** | — | Items (Screen 4): `kg`, `pcs`; Screen 12 adds `litre` (Paint) — Paint is **missing from Items & Stock**! | Incomplete reference dataset |
| **Sidebar Labels vs. Routes** | — | Screen 21 has `Buying / Production / Selling / Accounts / Stock`; Screen 32 links to `GST returns`, `Trial balance`, `Balance sheet`, `Cash flow`, `Day book` | None of those sub-screens exist |
| **Document Numbering** | Legal entity owns numbering (Sec 2.1) | Mixes `PO/26-27/0014`, `PO/26-27/0011`, `INV/26-27/0112`, `JV/26-27/0021`, `MST/1182`, `Production order 0031`, `Material Inward 0042` | No configurable numbering series UI (GST mandates max 16 chars, unique per FY per GSTIN!) |

### 5.2 Critical Missing Flows (Not Even Listed in PRD Sec 8 "Not Yet Drawn")
- **Error, empty, loading, 403 denied, and offline states**
- **Company Switcher dropdown** (shown in every sidebar, never designed)
- **Plant / Warehouse / Bin-location management** (PRD mentions bins/locations under warehouses; no UI)
- **Audit Log viewer** (for company admin **and** customer view of Super Admin consent sessions per SA-05)
- **MFA enroll/challenge, Forced password change at first login, Active sessions list (UM-09), Support consent approval modal (SA-05)**
- **Batch backward/forward traceability graph (GT-03)**
- **Short-receipt / Debit Note / Purchase Return / Sales Return / Credit Note**
- **Job Work Challan (ITC-04 compliance in India!)** — even though `Sharma Job Works` is a sample party
- **Period Lock / Financial Year-End Close UI**
- **GST E-Invoice / E-Way Bill failure & retry drawer** (24-hour IRN cancellation rule!)
- **Barcode/QR scanning & thermal label printing UI** (promised in 1.0 by Sec 4.8!)

---

## 6. India Regulatory & Compliance Gaps

1. **Companies Act 2013 Rule 3(1) — Mandatory Audit Trail (Edit Log):**
   - Must record *every* edit to accounting records with user, timestamp, old/new values, **cannot be disabled**, and must be retained for **8 financial years**. Needs technical immutability (DB triggers + hash-chaining + separate write-only schema), not just an application log table.
2. **GST Compliance Nuances Missing:**
   - **Rule 46 tax invoice rules:** Max 16-char invoice number, HSN/SAC (4 or 6 digits based on turnover), Place of Supply, CGST/SGST vs. IGST split, Reverse Charge flag, IRN + Ack No + QR code.
   - **E-Invoice immutability:** Once IRN is generated, invoice **cannot be edited** and can only be cancelled within **24 hours**; after that, **Credit Note / Debit Note** is legally mandatory. PRD "approved amendment produces a new version" (DOC-04) would be **illegal** for an IRN-issued invoice!
   - **E-Way Bill:** Part A & Part B (vehicle no., transporter ID, distance, validity window, auto-triggers typically above ₹50,000 consignment value depending on state rules).
   - **ITC-04 (Job Work):** Material sent to job worker must return within 1 year (inputs) / 3 years (capital goods) or is deemed supply.
3. **MSME Section 43B(h) (Income Tax Act):**
   - Needs Udyam registration number, entity classification (Micro / Small — note *Medium* is excluded from 43B(h)!), and whether a written credit agreement exists (15 days default vs. max 45 days).
4. **TDS / TCS Thresholds:**
   - Deduct at credit or payment, whichever is earlier; track cumulative annual party thresholds (e.g., Sec 194Q ₹50 lakh purchase threshold, Sec 194C ₹30k single / ₹1L aggregate).
5. **DPDP Act 2023 (India Data Protection) vs. Tax Retention:**
   - SA-06 says *"delete data with retention rules"* — must distinguish **PII erasure/anonymization** (phone numbers, emails, personal addresses) from **non-deletable statutory accounting/GST records (8 years)**.

---

## 7. Roadmap, Scope & Unit Economics Evaluation

### 7.1 Person-Months vs. Timeline Sanity Check
PRD Section 5 estimates:
- **Serial:** 19–26 months | **Parallel (2 streams after Phase 1):** 15–20 months | **Effort:** 230–320 person-months.
- **Hidden team size requirement:**
  $$\frac{230\text{ PM}}{15\text{ mo}} \approx 15.3\text{ FTE} \quad\text{to}\quad \frac{320\text{ PM}}{20\text{ mo}} = 16.0\text{ FTE}$$
  - If you have **4 developers**, 230–320 PM takes **4.8 to 6.7 years**!
  - If you have **8 developers**, it takes **2.4 to 3.3 years**!
- **Phase 1 is heavily overloaded** (3–4 months for Multi-tenant SaaS + Dual-level RBAC + Super Admin + Metering + Audit + Metadata Engine + Flow Runtime + Basic Designer). Without strict cuts, Phase 1 alone will slip to 6–8 months.
- **Fixed Assets (CoA Schedule II + IT Act Block WDV)** + **Cost Centres & Budgets** + **Multi-Company Consolidation** moved into 1.0 adds **months** of accounting/CA verification work.
- **Biggest strategic risk:** Phase 7 ("Launch") only happens after **all 6 phases**. Zero real manufacturing customer feedback for 1.5–2+ years is the #1 way ERP projects fail.

### 7.2 Free-for-All Unit Economics Risk
- Launching *"Free for all customers, all features"* (Screen 24) while offering **WhatsApp Business API messages**, **GSP e-invoice/e-way bill API calls**, **PDF rendering (headless Chrome CPU)**, **malware scanning**, and **S3 storage** creates **unbounded marginal cost per free user**.
- You need **hard free-tier quotas** (e.g., max users, max monthly invoices, WhatsApp BYO-account or capped credits, storage cap) wired into the metering engine **before** launch — not "switch on charging later".
