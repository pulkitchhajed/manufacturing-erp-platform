import { isValidGstin, roundMoney } from '../../shared-types/src/index.ts';

// -----------------------------------------------------------------------------
// 1. Fixed Assets Depreciation (Companies Act Schedule II + IT Act Block WDV)
// -----------------------------------------------------------------------------
export interface AssetCalcInput {
  costInr: number;
  salvageValueInr: number;
  usefulLifeYears: number;
  method: 'SLM' | 'WDV';
  accumulatedDepInr: number;
  acquisitionDateIso: string;
  fyEndDateIso: string;
  itBlockRatePct: number;
  itOpeningWdvInr: number;
}

export function calculateAnnualDepreciation(input: AssetCalcInput): {
  schedule2BookDepInr: number;
  itActDepInr: number;
  itHalfYearRuleApplied: boolean;
  closingBookWdvInr: number;
  closingItWdvInr: number;
} {
  const bookWdv = Math.max(0, input.costInr - input.accumulatedDepInr);
  const depBase = Math.max(0, input.costInr - input.salvageValueInr);
  let bookDep = 0;
  if (input.method === 'SLM') {
    bookDep = Math.min(roundMoney(depBase / input.usefulLifeYears), Math.max(0, bookWdv - input.salvageValueInr));
  } else {
    const rate = input.salvageValueInr > 0 && input.costInr > 0
      ? 1 - (input.salvageValueInr / input.costInr) ** (1 / input.usefulLifeYears)
      : 1 / input.usefulLifeYears;
    bookDep = Math.min(roundMoney(bookWdv * rate), Math.max(0, bookWdv - input.salvageValueInr));
  }

  // Indian Income Tax Act: put to use < 180 days in FY => 50% of normal block rate!
  const acq = new Date(`${input.acquisitionDateIso}T00:00:00Z`).getTime();
  const fyEnd = new Date(`${input.fyEndDateIso}T00:00:00Z`).getTime();
  const daysHeld = Math.max(0, Math.floor((fyEnd - acq) / (1000 * 60 * 60 * 24)) + 1);
  const itHalfYearRuleApplied = daysHeld < 180;
  const effItRate = itHalfYearRuleApplied ? input.itBlockRatePct / 2 : input.itBlockRatePct;
  const itActDepInr = roundMoney(input.itOpeningWdvInr * (effItRate / 100));

  return {
    schedule2BookDepInr: roundMoney(bookDep),
    itActDepInr,
    itHalfYearRuleApplied,
    closingBookWdvInr: roundMoney(bookWdv - bookDep),
    closingItWdvInr: roundMoney(Math.max(0, input.itOpeningWdvInr - itActDepInr)),
  };
}

// -----------------------------------------------------------------------------
// 2. Cost Centres & Budget vs. Actual
// -----------------------------------------------------------------------------
export interface BudgetLine {
  costCentre: string;
  account: string;
  periodYm: string;
  budgetInr: number;
}

export interface ActualSpendLine {
  costCentre: string;
  account: string;
  periodYm: string;
  actualInr: number;
}

export function computeBudgetVariance(budgets: readonly BudgetLine[], actuals: readonly ActualSpendLine[]) {
  const actualMap = new Map<string, number>();
  for (const a of actuals) {
    const k = `${a.costCentre}|${a.account}|${a.periodYm}`;
    actualMap.set(k, roundMoney((actualMap.get(k) ?? 0) + a.actualInr));
  }
  return budgets.map((b) => {
    const actualInr = actualMap.get(`${b.costCentre}|${b.account}|${b.periodYm}`) ?? 0;
    const varianceInr = roundMoney(b.budgetInr - actualInr);
    const utilizationPct = b.budgetInr > 0 ? roundMoney((actualInr / b.budgetInr) * 100, 1) : 0;
    return { ...b, actualInr, varianceInr, utilizationPct, overBudget: actualInr > b.budgetInr };
  });
}

// -----------------------------------------------------------------------------
// 3. Bank Statement CSV Import & Auto-Reconciliation Matcher
// -----------------------------------------------------------------------------
export interface BankTxnRow {
  lineNo: number;
  date: string;
  reference: string;
  description: string;
  amount: number; // + deposit, - withdrawal
}

export interface BookEntryRow {
  id: string;
  date: string;
  reference: string;
  amount: number;
}

export function parseBankStatementCsv(csvText: string): BankTxnRow[] {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows: BankTxnRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i]!.split(',').map((c) => c.trim());
    if (i === 0 && /date/i.test(cols[0] ?? '')) continue; // skip header
    if (cols.length < 4) continue;
    const amt = Number(cols[3]);
    if (!Number.isFinite(amt)) continue;
    rows.push({
      lineNo: i + 1,
      date: cols[0] ?? '',
      reference: cols[1] ?? '',
      description: cols[2] ?? '',
      amount: roundMoney(amt),
    });
  }
  return rows;
}

export function reconcileBankStatement(bankRows: readonly BankTxnRow[], bookEntries: readonly BookEntryRow[]) {
  const usedBooks = new Set<string>();
  const matched: Array<{ bank: BankTxnRow; book: BookEntryRow; matchType: 'REF_AND_AMOUNT' | 'EXACT_AMOUNT_DATE' }> = [];
  const unmatchedBank: BankTxnRow[] = [];

  for (const b of bankRows) {
    const refHit = bookEntries.find(
      (k) => !usedBooks.has(k.id) && k.amount === b.amount && b.reference && k.reference && k.reference === b.reference,
    );
    if (refHit) {
      usedBooks.add(refHit.id);
      matched.push({ bank: b, book: refHit, matchType: 'REF_AND_AMOUNT' });
      continue;
    }
    const amtHit = bookEntries.find((k) => !usedBooks.has(k.id) && k.amount === b.amount && k.date === b.date);
    if (amtHit) {
      usedBooks.add(amtHit.id);
      matched.push({ bank: b, book: amtHit, matchType: 'EXACT_AMOUNT_DATE' });
      continue;
    }
    unmatchedBank.push(b);
  }
  const unmatchedBooks = bookEntries.filter((k) => !usedBooks.has(k.id));
  return { matched, unmatchedBank, unmatchedBooks };
}

// -----------------------------------------------------------------------------
// 4. Tally XML / CSV Dry-Run Import Wizard (validates BEFORE saving anything!)
// -----------------------------------------------------------------------------
export interface ImportDryRunResult {
  validRows: Array<{ rowNo: number; kind: string; name: string; gstin?: string; uom?: string; rate?: number }>;
  errorRows: Array<{ rowNo: number; reason: string; raw: string }>;
  canCommit: boolean;
}

export function dryRunImportCsvOrTally(payload: string, validUoms: ReadonlySet<string>, existingSkus: ReadonlySet<string>): ImportDryRunResult {
  const validRows: ImportDryRunResult['validRows'] = [];
  const errorRows: ImportDryRunResult['errorRows'] = [];
  const trimmed = payload.trim();

  if (trimmed.startsWith('<')) {
    // Tally XML parser (extracts <LEDGER NAME="..."> + <PARTYGSTIN>)
    const blocks = trimmed.match(/<LEDGER\b[^>]*NAME="[^"]*"[^>]*>[\s\S]*?<\/LEDGER>/gi) ?? [];
    if (blocks.length === 0) {
      errorRows.push({ rowNo: 1, reason: 'No <LEDGER> entries found in Tally XML envelope.', raw: trimmed.slice(0, 80) });
    }
    blocks.forEach((blk, idx) => {
      const name = (blk.match(/NAME="([^"]*)"/i)?.[1] ?? '').trim();
      const gstin = (blk.match(/<PARTYGSTIN>([^<]*)<\/PARTYGSTIN>/i)?.[1] ?? '').trim();
      if (!name) {
        errorRows.push({ rowNo: idx + 1, reason: 'Missing ledger NAME', raw: blk.slice(0, 60) });
      } else if (gstin && !isValidGstin(gstin)) {
        errorRows.push({ rowNo: idx + 1, reason: `Invalid GSTIN '${gstin}'`, raw: name });
      } else {
        validRows.push({ rowNo: idx + 1, kind: 'TALLY_LEDGER', name, gstin: gstin || undefined });
      }
    });
    return { validRows, errorRows, canCommit: validRows.length > 0 && errorRows.length === 0 };
  }

  // CSV format: sku,name,uom,rate
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i === 0 && /^sku,/i.test(line)) continue;
    const [sku = '', name = '', uom = '', rateStr = ''] = line.split(',').map((c) => c.trim());
    const rate = Number(rateStr);
    if (!sku || !name) errorRows.push({ rowNo: i + 1, reason: 'Missing SKU or Name', raw: line });
    else if (existingSkus.has(sku)) errorRows.push({ rowNo: i + 1, reason: `Duplicate SKU '${sku}'`, raw: line });
    else if (!validUoms.has(uom)) errorRows.push({ rowNo: i + 1, reason: `Unknown UoM '${uom}'`, raw: line });
    else if (!Number.isFinite(rate) || rate < 0) errorRows.push({ rowNo: i + 1, reason: `Invalid rate '${rateStr}'`, raw: line });
    else validRows.push({ rowNo: i + 1, kind: 'ITEM_CSV', name: `${sku}: ${name}`, uom, rate });
  }
  return { validRows, errorRows, canCommit: validRows.length > 0 && errorRows.length === 0 };
}

// -----------------------------------------------------------------------------
// 5. Inter-Company Elimination & Consolidation Engine
// -----------------------------------------------------------------------------
export function consolidateWithEliminations(
  entityFigures: readonly Array<{ companyCode: string; sales: number; purchases: number; cogs: number }>,
  interCompanyTransfersInr: number,
) {
  const grossSales = roundMoney(entityFigures.reduce((s, e) => s + e.sales, 0));
  const grossCogs = roundMoney(entityFigures.reduce((s, e) => s + e.cogs, 0));
  const elim = roundMoney(interCompanyTransfersInr);
  const netSales = roundMoney(Math.max(0, grossSales - elim));
  const netCogs = roundMoney(Math.max(0, grossCogs - elim));
  return {
    grossSales,
    grossCogs,
    eliminatedInterCompanyInr: elim,
    consolidatedNetSales: netSales,
    consolidatedNetCogs: netCogs,
    consolidatedGrossProfit: roundMoney(netSales - netCogs),
  };
}

// -----------------------------------------------------------------------------
// 6. PDF Template Designer + Printable A4 QR Sticker Grid Renderer
// -----------------------------------------------------------------------------
export interface PdfTemplateConfig {
  layout: 'PLAIN' | 'LOGO_TOP' | 'COMPACT';
  accentColor: string;
  showBankDetails: boolean;
  showEwayBill: boolean;
  showTerms: boolean;
  termsText: string;
}

function escapeHtml(val: unknown): string {
  return String(val ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export function renderConfigurableInvoiceHtml(
  tpl: PdfTemplateConfig,
  data: {
    companyName: string;
    gstin: string;
    address: string;
    bankDetails: string;
    logoSvg?: string;
    docNumber: string;
    docDate: string;
    partyName: string;
    taxable: number;
    gst: number;
    total: number;
    irn?: string;
    ewayBillNo?: string;
  },
): string {
  const pad = tpl.layout === 'COMPACT' ? '16px' : '28px';
  const color = /^#[0-9a-fA-F]{3,6}$/.test(tpl.accentColor) ? tpl.accentColor : '#2f6f4f';
  const logoHtml = tpl.layout === 'LOGO_TOP' && data.logoSvg ? `<div style="margin-bottom:10px;max-width:64px">${data.logoSvg}</div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(data.docNumber)}</title>
<style>body{font-family:"DM Sans",Arial,sans-serif;background:#fafaf7;color:#1c1c1a;padding:24px;margin:0}
.doc{max-width:740px;margin:auto;background:#fff;border-top:4px solid ${color};border-radius:10px;padding:${pad};box-shadow:0 0 0 1px #e4e2dc}
.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #eeece6}
.badge{display:inline-block;background:#e6f0e9;color:${color};font-size:11px;font-weight:600;padding:2px 8px;border-radius:6px}</style></head>
<body><div class="doc">${logoHtml}<h2 style="margin:0;color:${color}">${escapeHtml(data.companyName)}</h2>
<p style="margin:4px 0 14px;color:#6b6b66;font-size:12.5px">GSTIN: ${escapeHtml(data.gstin)} · ${escapeHtml(data.address)}</p>
<div class="row"><span><b>Tax Invoice:</b> ${escapeHtml(data.docNumber)}</span><span><b>Date:</b> ${escapeHtml(data.docDate)}</span></div>
<div class="row"><span><b>Bill To:</b> ${escapeHtml(data.partyName)}</span><span>${data.irn ? `<span class="badge">IRN: ${escapeHtml(data.irn.slice(0, 14))}…</span>` : ''}</span></div>
${tpl.showEwayBill && data.ewayBillNo ? `<div class="row"><span>E-Way Bill</span><span>${escapeHtml(data.ewayBillNo)}</span></div>` : ''}
<div class="row"><span>Taxable Value</span><span>₹${data.taxable.toFixed(2)}</span></div>
<div class="row"><span>GST</span><span>₹${data.gst.toFixed(2)}</span></div>
<div class="row"><b>Grand Total</b><b style="color:${color}">₹${data.total.toFixed(2)}</b></div>
${tpl.showBankDetails ? `<p style="font-size:12px;color:#6b6b66;margin-top:14px"><b>Bank:</b> ${escapeHtml(data.bankDetails)}</p>` : ''}
${tpl.showTerms ? `<p style="font-size:11.5px;color:#6b6b66;margin-top:8px"><b>Terms:</b> ${escapeHtml(tpl.termsText)}</p>` : ''}
</div></body></html>`;
}

export function renderFlowRunSummaryHtml(
  tpl: PdfTemplateConfig,
  data: {
    companyName: string;
    flowName: string;
    runId: string;
    status: string;
    createdAt: string;
    steps: ReadonlyArray<{
      label: string;
      completedBy: string;
      fields: ReadonlyArray<{ label: string; value: string; calculation?: string }>;
    }>;
  },
): string {
  const color = /^#[0-9a-fA-F]{3,6}$/.test(tpl.accentColor) ? tpl.accentColor : '#2f6f4f';
  const stepBlocks = data.steps
    .map(
      (s, i) => `<div style="margin-top:16px;border:1px solid #e4e2dc;border-radius:9px;padding:12px 14px">
        <div style="display:flex;justify-content:space-between;font-size:13px;border-bottom:1px solid #eeece6;padding-bottom:6px;margin-bottom:6px">
          <b>Step ${i + 1}: ${escapeHtml(s.label)}</b><span style="color:#6b6b66">By ${escapeHtml(s.completedBy)}</span>
        </div>
        ${s.fields.length
          ? s.fields.map((f) => `<div style="padding:5px 0;border-bottom:1px solid #f3f2ee">
              <div style="display:flex;justify-content:space-between;font-size:12.5px"><span style="color:#6b6b66">${escapeHtml(f.label)}</span><b>${escapeHtml(f.value)}</b></div>
              ${f.calculation ? `<div style="font-size:11px;color:${color};background:#f3f7f4;border-radius:5px;padding:3px 7px;margin-top:3px">Calculation: ${escapeHtml(f.calculation)}</div>` : ''}
            </div>`).join('')
          : '<div style="font-size:12px;color:#6b6b66">No printable fields on this step.</div>'}
      </div>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(data.runId)}</title>
<style>body{font-family:"DM Sans",Arial,sans-serif;background:#fafaf7;color:#1c1c1a;padding:24px;margin:0}
.doc{max-width:740px;margin:auto;background:#fff;border-top:4px solid ${color};border-radius:10px;padding:26px;box-shadow:0 0 0 1px #e4e2dc}
.badge{display:inline-block;background:#e6f0e9;color:${color};font-size:11px;font-weight:600;padding:2px 8px;border-radius:6px}</style></head>
<body><div class="doc">
<div style="display:flex;justify-content:space-between;align-items:flex-start">
  <div><h2 style="margin:0;color:${color}">${escapeHtml(data.companyName)}</h2><p style="margin:4px 0 0;color:#6b6b66;font-size:12.5px">${escapeHtml(data.flowName)} · Entry ${escapeHtml(data.runId)}</p></div>
  <span class="badge">${escapeHtml(data.status)}</span>
</div>
<p style="font-size:11.5px;color:#6b6b66;margin:6px 0 0">Saved: ${escapeHtml(data.createdAt.slice(0, 16).replace('T', ' '))}</p>
${stepBlocks}
</div></body></html>`;
}

export function renderA4LabelGridHtml(
  labels: ReadonlyArray<{ labelCode: string; itemName: string; batchCode: string; qtyText: string; qrPayload: string }>,
  cols: 2 | 3 | 4 = 3,
): string {
  const cells = labels
    .map(
      (l) => `<div style="border:1px dashed #bdbab0;border-radius:6px;padding:10px;page-break-inside:avoid">
        <div style="font-size:11px;font-weight:700">${escapeHtml(l.itemName)}</div>
        <div style="font-size:10px;color:#6b6b66">Batch: ${escapeHtml(l.batchCode)} · ${escapeHtml(l.qtyText)}</div>
        <div style="margin-top:6px;padding:6px;background:#f3f2ee;border-radius:4px;font-family:monospace;font-size:9.5px">[QR] ${escapeHtml(l.qrPayload)}</div>
        <div style="font-size:9px;color:#6b6b66;margin-top:4px">${escapeHtml(l.labelCode)}</div>
      </div>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>A4 Label Sheet</title>
<style>body{font-family:"DM Sans",Arial,sans-serif;padding:16px}.grid{display:grid;grid-template-columns:repeat(${cols},1fr);gap:10px}</style></head>
<body><h3 style="margin:0 0 12px">Printable A4 QR Label Grid (${cols} cols)</h3><div class="grid">${cells}</div></body></html>`;
}
