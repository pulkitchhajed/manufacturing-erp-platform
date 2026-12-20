# Indian Practising CA Statutory Sign-Off Checklist (PRD v4.0)

> Required before enabling public production tenants with live GST/tax books.

## 1. Accounting & Costing (Ind AS 2 / AS 2)
- [ ] Default Chart of Accounts (Asset, Liability, Equity, Income, Expense, GRNI, `INV_QC_HOLD`, `INV_REJECTED`, `INV_JOB_WORK_VENDOR`, `ABNORMAL_LOSS_EXP`, `GST_INPUT_RCM`, `GST_OUTPUT_RCM_LIABILITY`).
- [ ] All 5 costing methods: Weighted Average, FIFO, Specific Batch/Lot, Standard Costing (+ Price/Usage variances), Job/Process Costing.
- [ ] Abnormal loss excluded from inventory valuation (`Dr Abnormal Loss Expense`).
- [ ] Scrap valuation modes (`NRV_REDUCE_WIP` vs `ZERO_VALUE_MEMO`).
- [ ] Landed cost capitalization over **received qty** (configurable by Tenant Owner) + freight GTA RCM 5% vs. 12% forward charge.

## 2. GST Compliance
- [ ] Rule 46 invoice numbering (max 16 chars, unique per FY per GSTIN).
- [ ] CGST/SGST vs. IGST Place of Supply logic & HSN/SAC (4/6 digit turnover rule).
- [ ] Sec 16(2)(b): Blocking Input Tax Credit (ITC) on goods billed above received qty without Short-Receipt Claim / Debit Note.
- [ ] E-Invoice IRN: **24-hour cancellation lock**; Credit Note / Debit Note mandatory after 24h.
- [ ] E-Way Bill Part A / Part B thresholds (including state variations & job work challans).
- [ ] **Sec 143 / ITC-04 (Job Work):** 1-year input / 3-year capital good return deadlines, Vendor A → Vendor B challan trail, deemed supply tax liability on overdue returns, scrap handling modes.
- [ ] GSTR-1 / GSTR-2B reconciliation / GSTR-3B export format validation.

## 3. Income Tax, TDS & MSME
- [ ] TDS timing default = **credit or payment, whichever is earlier** (Sections 194C, 194Q, 194J) + cumulative annual party thresholds (`₹50L` for 194Q, `₹30k/₹1L` for 194C) + warning banner if tenant overrides.
- [ ] **MSME Sec 43B(h):** Applies to **Micro & Small** only (*Medium excluded!*), 15 days default vs. max 45 days with written agreement.
- [ ] **Fixed Assets:** Companies Act **Schedule II** useful-life SLM/WDV **AND** Income Tax Act **Block WDV** (`< 180 days` = **50% half-year depreciation rate**).

## 4. Audit Trail, Multi-Entity & DPDP
- [ ] **Companies Act 2013 Rule 3(1) Edit Log:** Append-only hash-chained `audit_events`, cannot be switched off, **8 financial years retention**.
- [ ] Inter-company transfers between distinct GSTINs treated as **taxable GST supply** + elimination entries on consolidated statements.
- [ ] **DPDP Act 2023:** PII anonymization preserves immutable accounting/GST vouchers for 8 financial years.

**Signed off by:** ______________________  **ICAI Mem. No.:** ____________  **Date:** ____________
