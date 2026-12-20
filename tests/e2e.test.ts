import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { generateTotpCode } from '../packages/platform-core/src/totp.ts';
import { createCleanDatabase, createSeededDatabase } from '../apps/api/src/db.ts';
import { createTenantApiServer } from '../apps/api/src/server.ts';
import { createAdminApiServer } from '../apps/admin-api/src/server.ts';

async function startBoth() {
  const db = createSeededDatabase();
  const tenant = createTenantApiServer(db);
  const admin = createAdminApiServer(db);
  await new Promise<void>((r) => tenant.server.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => admin.server.listen(0, '127.0.0.1', () => r()));
  const tPort = (tenant.server.address() as AddressInfo).port;
  const aPort = (admin.server.address() as AddressInfo).port;
  return {
    db,
    tUrl: `http://127.0.0.1:${tPort}`,
    aUrl: `http://127.0.0.1:${aPort}`,
    close: async () => {
      await new Promise<void>((r) => tenant.server.close(() => r()));
      await new Promise<void>((r) => admin.server.close(() => r()));
    },
  };
}

async function reqJson(url: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = text;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, data: json };
}

test('Full E2E: Auth, Field Masking, PO->GRN->QR->QC->Bill->JobWork->Invoice->Audit->Admin->Backup->DPDP', async () => {
  const env = await startBoth();
  try {
    // 1. OpenAPI & Health
    const health = await reqJson(`${env.tUrl}/health`);
    assert.equal(health.status, 200);
    const spec = await reqJson(`${env.tUrl}/openapi.json`);
    assert.equal(spec.data.openapi, '3.1.0');

    // 2. Owner Login + Mobile refresh flow
    const ownerLogin = await reqJson(`${env.tUrl}/api/auth/login`, {
      method: 'POST',
      body: { email: 'owner@steelbox.in', password: 'OwnerPass@2026', clientType: 'MOBILE', deviceId: 'tab-1' },
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.data.token as string;
    assert.ok(ownerLogin.data.refreshToken);

    // 3. Self-service Forgot + Reset Password for new user
    const createdUser = await reqJson(`${env.tUrl}/api/users`, {
      method: 'POST',
      token: ownerToken,
      body: { email: 'qa@steelbox.in', fullName: 'Priya QA', password: 'TempPass@2026', roleName: 'QA Inspector' },
    });
    assert.equal(createdUser.status, 201);

    // Duplicate name inside same company MUST be rejected (Q12)
    const dupName = await reqJson(`${env.tUrl}/api/users`, {
      method: 'POST',
      token: ownerToken,
      body: { email: 'qa2@steelbox.in', fullName: 'Priya QA', password: 'TempPass@2026', roleName: 'QA Inspector' },
    });
    assert.equal(dupName.status, 409);

    const forgot = await reqJson(`${env.tUrl}/api/auth/forgot-password`, { method: 'POST', body: { email: 'qa@steelbox.in' } });
    assert.equal(forgot.status, 200);
    const reset = await reqJson(`${env.tUrl}/api/auth/reset-password`, {
      method: 'POST',
      body: { resetToken: forgot.data.devResetToken, newPassword: 'NewQaPass@2026' },
    });
    assert.equal(reset.status, 200);

    // 4. Tenant Owner is immutable (cannot be disabled)
    const disableOwner = await reqJson(`${env.tUrl}/api/users/${ownerLogin.data.user.id}/disable`, { method: 'POST', token: ownerToken });
    assert.equal(disableOwner.status, 409);
    assert.equal(disableOwner.data.error, 'TENANT_OWNER_IMMUTABLE');

    // 5. Server-side Field Masking for Store Keeper (NO purchase_rate / bankDetails / margin!)
    const skLogin = await reqJson(`${env.tUrl}/api/auth/login`, {
      method: 'POST',
      body: { email: 'store@steelbox.in', password: 'StorePass@2026' },
    });
    const skParties = await reqJson(`${env.tUrl}/api/parties`, { token: skLogin.data.token });
    assert.equal('bankDetails' in skParties.data[0], false);

    // 6. SVG Logo XSS/SSRF rejected, clean SVG accepted
    const badLogo = await reqJson(`${env.tUrl}/api/companies/logo-svg`, {
      method: 'POST', token: ownerToken, body: { svg: '<svg><script>alert(1)</script></svg>' },
    });
    assert.equal(badLogo.status, 400);
    const goodLogo = await reqJson(`${env.tUrl}/api/companies/logo-svg`, {
      method: 'POST', token: ownerToken, body: { svg: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>' },
    });
    assert.equal(goodLogo.status, 200);

    // 7. Flow publish HARD-BLOCKS removing report-required field (machine_id)
    const boot = await reqJson(`${env.tUrl}/api/bootstrap`, { token: ownerToken });
    const liveFlow = boot.data.flows[0];
    const brokenGraph = structuredClone(liveFlow.graph);
    brokenGraph.nodes[0].customFields = [];
    const badPub = await reqJson(`${env.tUrl}/api/flows/publish`, {
      method: 'POST', token: ownerToken, body: { docType: 'PRODUCTION_ROUTING', name: liveFlow.name, graph: brokenGraph },
    });
    assert.equal(badPub.status, 422);
    assert.match(badPub.data.message, /REPORT_FIELD_DEPENDENCY_BLOCK/);

    // 8. Reconciled Buying + Mandatory QR + GST 16(2)(b) + Freight Landed Cost
    const steel = boot.data.items.find((i: any) => i.sku === 'RM-ST-12');
    const box = boot.data.items.find((i: any) => i.sku === 'FG-BX-L');
    const supplier = boot.data.parties.find((p: any) => p.partyType === 'SUPPLIER');
    const customer = boot.data.parties.find((p: any) => p.partyType === 'CUSTOMER');
    const jw1 = boot.data.parties.find((p: any) => p.name.includes('Laser'));
    const jw2 = boot.data.parties.find((p: any) => p.name.includes('Powder'));

    const carton = boot.data.items.find((i: any) => i.sku === 'PK-CTN-L');
    const po = await reqJson(`${env.tUrl}/api/po`, {
      method: 'POST', token: ownerToken,
      body: {
        partyId: supplier.id,
        lines: [
          { itemId: steel.id, qty: 5000, rate: 100, gstRatePct: 18 },
          { itemId: carton.id, qty: 500, rate: 50, gstRatePct: 18 },
        ],
      },
    });
    assert.equal(po.data.taxableTotal, 525000);
    assert.equal(po.data.grandTotal, 619500);
    assert.equal(po.data.status, 'PENDING_OWNER_APPROVAL'); // > ₹5,00,000 taxable!

    const grn = await reqJson(`${env.tUrl}/api/grn`, {
      method: 'POST', token: ownerToken,
      body: { partyId: supplier.id, itemId: steel.id, receivedQty: 98, unitRate: 100, batchCode: 'B-2611-04' },
    });
    assert.equal(grn.status, 201);
    assert.match(grn.data.zpl, /\^BQN,2,6/);
    const steelQr = grn.data.label.qrPayload as string;

    // QC WITHOUT QR must fail with 422!
    const badQc = await reqJson(`${env.tUrl}/api/qc/decide`, {
      method: 'POST', token: ownerToken, body: { grnId: grn.data.grn.id, acceptedQty: 96, rejectedQty: 2 },
    });
    assert.equal(badQc.status, 422);

    // Partial QC WITH QR + typed qty passes!
    const okQc = await reqJson(`${env.tUrl}/api/qc/decide`, {
      method: 'POST', token: ownerToken,
      body: { grnId: grn.data.grn.id, acceptedQty: 96, rejectedQty: 2, scannedPayload: steelQr, typedQty: 98 },
    });
    assert.equal(okQc.status, 200);
    assert.equal(okQc.data.grn.status, 'QC_PARTIAL_REJECT');

    // Over-billing 100 kg on 98 kg GRN MUST fail!
    const overBill = await reqJson(`${env.tUrl}/api/bills`, {
      method: 'POST', token: ownerToken,
      body: { grnId: grn.data.grn.id, billedQty: 100, unitRate: 100, gstRatePct: 18 },
    });
    assert.equal(overBill.status, 422);
    assert.equal(overBill.data.error, 'OVERBILL_BLOCKED_GST_16_2_B');

    const bill = await reqJson(`${env.tUrl}/api/bills`, {
      method: 'POST', token: ownerToken,
      body: { grnId: grn.data.grn.id, billedQty: 98, unitRate: 100, gstRatePct: 18, tdsRatePct: 0.1 },
    });
    assert.equal(bill.status, 201);
    assert.equal(bill.data.msme.msmeApplicable, true);

    const freight = await reqJson(`${env.tUrl}/api/bills/freight`, {
      method: 'POST', token: ownerToken,
      body: { grnId: grn.data.grn.id, freightBill: 500, gtaRcm5Pct: true },
    });
    assert.equal(freight.data.displayUnitCost, 105.1);

    // 9. Outsourced Job Work (Standard + Direct Vendor A -> Vendor B + printed challan QR!)
    const jwOut = await reqJson(`${env.tUrl}/api/job-work/dispatch`, {
      method: 'POST', token: ownerToken,
      body: {
        pattern: 'STANDARD_OUT_RETURN', toVendorPartyId: jw1.id, itemId: steel.id, batchCode: 'B-2611-04',
        qty: 40, unitCost: 105.1, materialType: 'INPUT', scannedPayload: steelQr, typedQty: 40,
      },
    });
    assert.equal(jwOut.status, 201);
    assert.ok(jwOut.data.remnantLabel); // 98 - 40 = 58 kg remnant label auto-minted!

    // Return without printed challan QR MUST fail!
    const badRet = await reqJson(`${env.tUrl}/api/job-work/receive`, {
      method: 'POST', token: ownerToken,
      body: { challanId: jwOut.data.challan.id, returnedQty: 40, processingCharge: 1200, gstOnServicePct: 12, tds194cPct: 2 },
    });
    assert.equal(badRet.status, 422);

    const okRet = await reqJson(`${env.tUrl}/api/job-work/receive`, {
      method: 'POST', token: ownerToken,
      body: {
        challanId: jwOut.data.challan.id, returnedQty: 40, processingCharge: 1200, gstOnServicePct: 12,
        tds194cPct: 2, scrapDeductedByVendor: 200, scannedChallanQr: jwOut.data.challan.challanQrCode,
      },
    });
    assert.equal(okRet.status, 200);
    assert.equal(okRet.data.challan.status, 'CLOSED');

    // 10. Production Abnormal Loss (0.40 kg * 105.10 = ₹42.04) + Sales Invoice (₹15,000 sales, ₹10,620 COGS)
    const prod = await reqJson(`${env.tUrl}/api/production/output`, {
      method: 'POST', token: ownerToken,
      body: { stdMaterialQty: 80, allowedNormalLossPct: 2, actualUsedQty: 82, steelUnitCost: 105.1, outputBoxes: 40, costPerBox: 354 },
    });
    assert.equal(prod.data.loss.abnormalLossInr, 42.04);

    const inv = await reqJson(`${env.tUrl}/api/invoices`, {
      method: 'POST', token: ownerToken,
      body: { partyId: customer.id, itemId: box.id, qty: 30, saleRate: 500, costPerUnit: 354, gstRatePct: 18, generateIrn: true },
    });
    assert.equal(inv.status, 201);
    assert.equal(inv.data.invoice.grandTotal, 17700);
    assert.match(inv.data.shareLinks.whatsappRedirectUrl, /wa\.me\/91/);

    // Verify P&L + Trial Balance invariant exact to the paisa!
    const stmts = await reqJson(`${env.tUrl}/api/statements`, { token: ownerToken });
    assert.equal(stmts.data.checks.debitsEqualCredits, true);
    assert.equal(stmts.data.profitAndLoss.grossProfit, 4380);
    assert.equal(stmts.data.profitAndLoss.netProfitBeforeOpex, 4337.96);

    // 11. Isolated Super Admin Control Plane + Tenant-Owner Approval for Support/Delete
    const tenantBlockedOnAdmin = await reqJson(`${env.aUrl}/admin/overview`, { token: ownerToken });
    assert.equal(tenantBlockedOnAdmin.status, 401); // Separate identity pool enforced!

    const adminLogin = await reqJson(`${env.aUrl}/admin/auth/login`, {
      method: 'POST', body: { email: 'admin@erphq.in', password: 'SuperAdmin@2026' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;

    const overview = await reqJson(`${env.aUrl}/admin/overview`, { token: adminToken });
    assert.equal(overview.status, 200);
    assert.equal(overview.data.companies.length, 2);

    const calc = await reqJson(`${env.aUrl}/admin/pricing/simulate`, {
      method: 'POST', token: adminToken,
      body: {
        plan: overview.data.plans[1],
        usage: { activeUsers: 12, storageGb: 6, documentsPerMonth: 550, gspCallsPerMonth: 300, pdfRendersPerMonth: 800 },
      },
    });
    assert.equal(calc.status, 200);
    assert.ok(calc.data.grandTotalInr > 0 && calc.data.grossMarginPct > 80);

    // Deletion request requires Tenant Owner approval -> auto backup + 7-day grace window
    const delReq = await reqJson(`${env.aUrl}/admin/deletion-requests`, {
      method: 'POST', token: adminToken, body: { companyId: boot.data.activeCompanyId, reason: 'Offboarding request' },
    });
    assert.equal(delReq.data.status, 'AWAITING_OWNER_APPROVAL');
    const delApprove = await reqJson(`${env.tUrl}/api/deletion-requests/${delReq.data.id}/approve`, {
      method: 'POST', token: ownerToken,
    });
    assert.equal(delApprove.data.status, 'COOLING_OFF');
    assert.ok(delApprove.data.backupChecksum);

    // 12. DPDP anonymization preserves 8-year vouchers + hash chain stays intact
    const dpdp = await reqJson(`${env.tUrl}/api/dpdp/anonymize`, {
      method: 'POST', token: ownerToken, body: { partyId: customer.id },
    });
    assert.equal(dpdp.data.anonymized, true);
    assert.equal(dpdp.data.statutoryVouchersRetained, true);

    const audit = await reqJson(`${env.tUrl}/api/audit`, { token: ownerToken });
    assert.equal(audit.data.integrity.intact, true);
    assert.ok(audit.data.events.length >= 6);

    // 13. Phase 4-6: PDF Template, A4 QR Grid, Fixed Assets, Budgets, Bank Recon, Import Dry-Run, Consolidation Eliminations & Alerts
    const savedTpl = await reqJson(`${env.tUrl}/api/templates/pdf`, {
      method: 'POST', token: ownerToken,
      body: { layout: 'LOGO_TOP', accentColor: '#2f6f4f', showBankDetails: true, showEwayBill: true, showTerms: true, termsText: 'Net 30 days' },
    });
    assert.equal(savedTpl.status, 200);
    const pdfHtml = await reqJson(`${env.tUrl}/api/invoices/${inv.data.invoice.id}/pdf-preview`, { token: ownerToken });
    assert.match(pdfHtml.data, /Net 30 days/);

    const a4Grid = await reqJson(`${env.tUrl}/api/labels/a4-grid?cols=3`, { token: ownerToken });
    assert.equal(a4Grid.status, 200);
    assert.match(a4Grid.data, /Printable A4 QR Label Grid/);

    const fa = await reqJson(`${env.tUrl}/api/fixed-assets`, {
      method: 'POST', token: ownerToken,
      body: { code: 'FA-PRESS-1', name: 'Hydraulic Press', acquisitionDate: '2026-11-15', costInr: 100000, salvageValueInr: 10000, usefulLifeYears: 9, method: 'SLM', itBlockRatePct: 15 },
    });
    assert.equal(fa.status, 201);
    const dep = await reqJson(`${env.tUrl}/api/fixed-assets/${fa.data.id}/depreciate`, {
      method: 'POST', token: ownerToken, body: { fyEndDateIso: '2027-03-31' },
    });
    assert.equal(dep.data.calc.schedule2BookDepInr, 10000);
    assert.equal(dep.data.calc.itHalfYearRuleApplied, true);
    assert.equal(dep.data.calc.itActDepInr, 7500);

    await reqJson(`${env.tUrl}/api/budgets`, {
      method: 'POST', token: ownerToken,
      body: { costCentre: 'DEFAULT', periodYm: new Date().toISOString().slice(0, 7), account: 'DEPRECIATION_EXP', budgetAmountInr: 8000 },
    });
    const budgetRpt = await reqJson(`${env.tUrl}/api/budgets`, { token: ownerToken });
    assert.equal(budgetRpt.data[0].overBudget, true);

    const recon = await reqJson(`${env.tUrl}/api/bank/reconcile`, {
      method: 'POST', token: ownerToken,
      body: { csv: `date,ref,desc,amount\n${inv.data.invoice.docDate},${inv.data.invoice.docNumber},Gupta Paid,17700\n2026-12-20,FEE1,Charge,-120` },
    });
    assert.equal(recon.data.matched.length, 1);
    assert.equal(recon.data.unmatchedBank.length, 1);

    const dryImp = await reqJson(`${env.tUrl}/api/import/dry-run`, {
      method: 'POST', token: ownerToken,
      body: { payload: `sku,name,uom,rate\nRM-NEW,Copper,kg,850\nRM-ST-12,Dup,kg,100` },
    });
    assert.equal(dryImp.data.validRows.length, 1);
    assert.equal(dryImp.data.errorRows.length, 1);
    assert.equal(dryImp.data.canCommit, false);

    const consElim = await reqJson(`${env.tUrl}/api/consolidation/eliminated?elim=5000`, { token: ownerToken });
    assert.equal(consElim.data.eliminatedInterCompanyInr, 5000);
    assert.equal(consElim.data.consolidatedNetSales, 10000);

    const alerts = await reqJson(`${env.tUrl}/api/alerts`, { token: ownerToken });
    assert.equal(alerts.status, 200);
    assert.ok(Array.isArray(alerts.data.itc04Warnings));

    // 14. Production UI module serving, path-traversal guard, security headers & full CRUD
    const webAppJs = await fetch(`${env.tUrl}/src/app.js`);
    assert.equal(webAppJs.status, 200);
    assert.equal(webAppJs.headers.get('x-frame-options'), 'DENY');
    const traversal = await fetch(`${env.tUrl}/src/../../package.json`);
    assert.equal(traversal.status, 401); // blocked from static handler (never leaks filesystem!)

    const adminAppJs = await fetch(`${env.aUrl}/src/app.js`);
    assert.equal(adminAppJs.status, 200);
    assert.equal(adminAppJs.headers.get('x-frame-options'), 'DENY');

    const newItem = await reqJson(`${env.tUrl}/api/items`, {
      method: 'POST', token: ownerToken,
      body: { sku: 'RM-AL-01', name: 'Aluminium Sheet', itemType: 'RAW_MATERIAL', hsnSacCode: '7606', gstRatePct: 18, primaryUom: 'kg', dualUomEnabled: true, secondaryUom: 'sheet' },
    });
    assert.equal(newItem.status, 201);

    const newUom = await reqJson(`${env.tUrl}/api/uoms`, {
      method: 'POST', token: ownerToken,
      body: { code: 'reel', label: 'Reel', category: 'PACKAGING' },
    });
    assert.equal(newUom.status, 201);

    const bin = await reqJson(`${env.tUrl}/api/locations`, {
      method: 'POST', token: ownerToken,
      body: { code: 'RACK-A1', name: 'Rack A1', stageBucket: 'RAW_STORE' },
    });
    assert.equal(bin.status, 201);

    const xfer = await reqJson(`${env.tUrl}/api/stock/transfer`, {
      method: 'POST', token: ownerToken,
      body: { itemId: steel.id, batchCode: 'B-2611-04', toLocationId: bin.data.id, qty: 10, scannedPayload: steelQr, typedQty: 10 },
    });
    assert.equal(xfer.status, 200);

    const trace = await reqJson(`${env.tUrl}/api/trace/B-2611-04`, { token: ownerToken });
    assert.equal(trace.status, 200);
    assert.ok(trace.data.stageMovements.length >= 1);

    const voucher = await reqJson(`${env.tUrl}/api/vouchers`, {
      method: 'POST', token: ownerToken,
      body: { voucherType: 'JOURNAL', narration: 'Factory rent', lines: [{ account: 'RENT_EXPENSE', debit: 25000, credit: 0 }, { account: 'BANK_MAIN', debit: 0, credit: 25000 }] },
    });
    assert.equal(voucher.status, 201);

    const outAgeing = await reqJson(`${env.tUrl}/api/outstanding`, { token: ownerToken });
    assert.equal(outAgeing.status, 200);
    assert.ok(outAgeing.data.totalReceivable > 0);

    const pay = await reqJson(`${env.tUrl}/api/payments`, {
      method: 'POST', token: ownerToken,
      body: { docId: inv.data.invoice.id, amount: 17700, mode: 'NEFT', reference: 'UTR123' },
    });
    assert.equal(pay.data.remainingAfter, 0);

    const cn = await reqJson(`${env.tUrl}/api/credit-debit-notes`, {
      method: 'POST', token: ownerToken,
      body: { noteType: 'CREDIT_NOTE', sourceInvoiceId: inv.data.invoice.id, partyId: customer.id, taxableAmount: 500, gstRatePct: 18, reason: 'Post-IRN discount' },
    });
    assert.equal(cn.status, 201);

    const impCommit = await reqJson(`${env.tUrl}/api/import/commit`, {
      method: 'POST', token: ownerToken,
      body: { payload: `sku,name,uom,rate\nRM-ZN-01,Zinc Coating,kg,420` },
    });
    assert.equal(impCommit.data.committedCount, 1);

    // Super Admin creates a brand-new Customer + Tenant Owner & suspends/activates
    const newTenant = await reqJson(`${env.aUrl}/admin/tenants`, {
      method: 'POST', token: adminToken,
      body: { legalName: 'Bharat Gears Pvt Ltd', ownerName: 'Vikram Patel', ownerEmail: 'vikram@bharatgears.in', ownerPassword: 'Welcome@2026' },
    });
    assert.equal(newTenant.status, 201);
    assert.ok(newTenant.data.companyCode);
    const suspend = await reqJson(`${env.aUrl}/admin/companies/${newTenant.data.companyId}/status`, {
      method: 'POST', token: adminToken, body: { status: 'SUSPENDED' },
    });
    assert.equal(suspend.data.status, 'SUSPENDED');

    // 15. Security regression suite: RBAC 403 enforcement, Suspended Company login block,
    //     Oversized payload 413, HTML XSS escaping, CSP headers, Duplicate admin email 409!
    const skDeniedUsers = await reqJson(`${env.tUrl}/api/users`, { token: skLogin.data.token });
    assert.equal(skDeniedUsers.status, 403);
    const skDeniedBill = await reqJson(`${env.tUrl}/api/bills`, {
      method: 'POST', token: skLogin.data.token, body: { grnId: grn.data.grn.id, billedQty: 98, unitRate: 100, gstRatePct: 18 },
    });
    assert.equal(skDeniedBill.status, 403);
    const skDeniedBackup = await reqJson(`${env.tUrl}/api/backup/export`, { method: 'POST', token: skLogin.data.token });
    assert.equal(skDeniedBackup.status, 403);

    const suspendedLogin = await reqJson(`${env.tUrl}/api/auth/login`, {
      method: 'POST', body: { email: 'vikram@bharatgears.in', password: 'Welcome@2026' },
    });
    assert.equal(suspendedLogin.status, 403);
    assert.equal(suspendedLogin.data.error, 'COMPANY_SUSPENDED');

    const dupOwner = await reqJson(`${env.aUrl}/admin/tenants`, {
      method: 'POST', token: adminToken,
      body: { legalName: 'Clone Co', ownerName: 'Clone', ownerEmail: 'vikram@bharatgears.in', ownerPassword: 'Welcome@2026' },
    });
    assert.equal(dupOwner.status, 409);

    const bigBody = await fetch(`${env.tUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(1024 * 1024 + 50),
    });
    assert.equal(bigBody.status, 413);

    const xssTpl = await reqJson(`${env.tUrl}/api/templates/pdf`, {
      method: 'POST', token: ownerToken,
      body: { layout: 'PLAIN', accentColor: '#2f6f4f', showBankDetails: false, showEwayBill: false, showTerms: true, termsText: '<script>alert(1)</script>' },
    });
    assert.equal(xssTpl.status, 200);
    const xssHtml = await reqJson(`${env.tUrl}/api/invoices/${inv.data.invoice.id}/pdf-preview`, { token: ownerToken });
    assert.equal(xssHtml.data.includes('<script>alert(1)</script>'), false);
    assert.ok(xssHtml.data.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

    // 16. Blind Stock Count (QR), Report CSV Export, Party Ledger & Super Admin TOTP MFA
    const blind = await reqJson(`${env.tUrl}/api/stock/count`, {
      method: 'POST', token: ownerToken,
      body: { itemId: steel.id, batchCode: 'B-2611-04', scannedPayload: steelQr, typedQty: 95 },
    });
    assert.equal(blind.status, 200);
    assert.equal(blind.data.countedQty, 95);

    const rptRun = await reqJson(`${env.tUrl}/api/reports/run`, { token: ownerToken });
    assert.equal(rptRun.status, 200);
    assert.ok(rptRun.data.csv.startsWith('docType,docNumber'));

    const ledger = await reqJson(`${env.tUrl}/api/ledger/party/${customer.id}`, { token: ownerToken });
    assert.equal(ledger.status, 200);
    assert.ok(ledger.data.rows.length >= 2);

    const enroll = await reqJson(`${env.aUrl}/admin/mfa/enroll`, { method: 'POST', token: adminToken });
    assert.equal(enroll.status, 200);
    const totpCode = generateTotpCode(enroll.data.secret);
    const enable = await reqJson(`${env.aUrl}/admin/mfa/enable`, {
      method: 'POST', token: adminToken, body: { totpCode },
    });
    assert.equal(enable.data.mfaEnabled, true);

    const mfaMissing = await reqJson(`${env.aUrl}/admin/auth/login`, {
      method: 'POST', body: { email: 'admin@erphq.in', password: 'SuperAdmin@2026' },
    });
    assert.equal(mfaMissing.status, 401);
    const mfaOk = await reqJson(`${env.aUrl}/admin/auth/login`, {
      method: 'POST', body: { email: 'admin@erphq.in', password: 'SuperAdmin@2026', totpCode: generateTotpCode(enroll.data.secret) },
    });
    assert.equal(mfaOk.status, 200);
  } finally {
    await env.close();
  }
});

test('Clean database has ZERO demo tenants, companies, users, items, parties, or flows', () => {
  const clean = createCleanDatabase();
  assert.equal(clean.tenants.length, 0);
  assert.equal(clean.companies.length, 0);
  assert.equal(clean.users.length, 0);
  assert.equal(clean.items.length, 0);
  assert.equal(clean.parties.length, 0);
  assert.equal(clean.flowVersions.length, 0);
  assert.equal(clean.documents.length, 0);
  assert.equal(clean.platformAdmins.length, 1);
  assert.equal(clean.allUoms().length, 29);
});
