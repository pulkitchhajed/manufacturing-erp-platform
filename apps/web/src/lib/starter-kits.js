// 4 ready-made starter kits (zero demo rows in DB — pure editable flow templates)
// + step-aware Quick-Add field chips + 4-point plain-English Flow Quality Check + 1-click sample filler.

export const STARTER_KITS = [
  {
    id: 'fabrication',
    icon: '🏭',
    title: 'Steel / Fabrication Flow',
    subtitle: 'Issue → Outside coating → Return + auto wastage → QC → Pack',
    graph: () => ({
      schemaVersion: 2,
      docType: 'PRODUCTION_ROUTING',
      entryNodeId: 's1',
      nodes: [
        {
          id: 's1', type: 'DOCUMENT', label: 'Take raw material', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'ISSUE_MATERIAL_TO_WIP',
          customFields: ['item_name', 'issued_qty', 'machine_name'],
          fieldDefs: [
            { key: 'item_name', label: 'Material', type: 'dropdown', required: true, rules: { lookup: { source: 'ITEMS', copyMap: [] }, carryForward: true, printOnPdf: true } },
            { key: 'issued_qty', label: 'Issued qty', type: 'qty', required: true, rules: { validation: { min: 1, noNegative: true }, printOnPdf: true, includeInReports: true } },
            { key: 'machine_name', label: 'Machine', type: 'text', required: false, rules: { helperText: 'Optional — helps track machine wastage' } },
          ],
        },
        {
          id: 's2', type: 'OUTSIDE_OPERATION', label: 'Send for coating', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'ISSUE_TO_JOB_WORKER',
          customFields: ['vendor_name', 'sent_qty', 'return_date'],
          fieldDefs: [
            { key: 'vendor_name', label: 'Outside vendor', type: 'dropdown', required: true, rules: { lookup: { source: 'JOB_WORKERS', copyMap: [] }, printOnPdf: true } },
            { key: 'sent_qty', label: 'Sent qty', type: 'qty', required: true, rules: { validation: { maxFromField: 'step.s1.issued_qty', noNegative: true, errorMessage: 'Cannot send more than issued qty' }, printOnPdf: true } },
            { key: 'return_date', label: 'Expected back date', type: 'date', required: false, rules: { defaultValue: '__TODAY__', printOnPdf: true } },
          ],
        },
        {
          id: 's3', type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive back & wastage', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'RECEIVE_FROM_JOB_WORKER',
          customFields: ['good_qty', 'wastage_qty', 'lot_photo'],
          fieldDefs: [
            { key: 'good_qty', label: 'Good qty back', type: 'qty', required: true, rules: { validation: { maxFromField: 'step.s2.sent_qty', noNegative: true, errorMessage: 'Good qty cannot exceed sent qty' }, printOnPdf: true, includeInReports: true } },
            {
              key: 'wastage_qty', label: 'Wastage qty', type: 'number', required: false,
              rules: {
                formula: { op: '-', args: [{ var: 'step.s2.sent_qty', label: 'Step 2 · Sent qty' }, { var: 'good_qty', label: 'Good qty back' }] },
                formulaReadOnly: true,
                showCalculation: { onScreen: true, onPdf: true },
                printOnPdf: true,
                includeInReports: true,
              },
            },
            { key: 'lot_photo', label: 'Photo of returned lot', type: 'photo', required: false },
          ],
        },
        {
          id: 's4', type: 'QC_CHECK', label: 'Quality check', roleRef: 'Quality Inspector',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'POST_QC_TO_STORE',
          customFields: ['qc_result', 'reject_reason', 'inspector_sign'],
          fieldDefs: [
            { key: 'qc_result', label: 'Result (Pass / Fail)', type: 'text', required: true, rules: { defaultValue: 'Pass', printOnPdf: true } },
            { key: 'reject_reason', label: 'Why did it fail?', type: 'text', required: false, rules: { visibleWhen: { '==': [{ var: 'qc_result' }, 'Fail'] } } },
            { key: 'inspector_sign', label: 'Inspector signature', type: 'signature', required: true, rules: { printOnPdf: true } },
          ],
        },
        {
          id: 's5', type: 'DOCUMENT', label: 'Pack finished goods', roleRef: 'Store Keeper',
          qrPolicy: 'PRINT_NEW_LABELS', postingTrigger: 'RECORD_OUTPUT_FG',
          customFields: ['box_count'],
          fieldDefs: [
            { key: 'box_count', label: 'Boxes packed', type: 'number', required: true, rules: { validation: { min: 1, noNegative: true }, printOnPdf: true, includeInReports: true } },
          ],
        },
      ],
      edges: [{ from: 's1', to: 's2' }, { from: 's2', to: 's3' }, { from: 's3', to: 's4' }, { from: 's4', to: 's5' }],
    }),
  },
  {
    id: 'purchase',
    icon: '🛒',
    title: 'Purchase to Bill',
    subtitle: 'Order → Gate receive + QR → QC → Bill w/ auto total & approval',
    graph: () => ({
      schemaVersion: 2,
      docType: 'PURCHASE_CYCLE',
      entryNodeId: 'p1',
      nodes: [
        {
          id: 'p1', type: 'DOCUMENT', label: 'Order from supplier', roleRef: 'Purchase Manager',
          qrPolicy: 'NONE',
          customFields: ['supplier_name', 'qty', 'rate', 'order_total'],
          fieldDefs: [
            { key: 'supplier_name', label: 'Supplier', type: 'dropdown', required: true, rules: { lookup: { source: 'SUPPLIERS', copyMap: [] }, carryForward: true, printOnPdf: true } },
            { key: 'qty', label: 'Order qty', type: 'qty', required: true, rules: { validation: { min: 1, noNegative: true }, printOnPdf: true } },
            { key: 'rate', label: 'Rate per unit', type: 'number', required: true, rules: { format: { kind: 'currency', symbol: '₹', decimals: 2 }, validation: { noNegative: true }, roleAccess: { 'Store Keeper': 'HIDDEN' } } },
            {
              key: 'order_total', label: 'Order total', type: 'number', required: false,
              rules: {
                formula: { op: '*', args: [{ var: 'qty', label: 'Order qty' }, { var: 'rate', label: 'Rate per unit' }] },
                formulaReadOnly: true,
                format: { kind: 'currency', symbol: '₹', decimals: 2 },
                showCalculation: { onScreen: true, onPdf: true },
                triggers: [{ when: { '>': [{ var: 'order_total' }, 50000] }, action: 'REQUIRE_APPROVAL', approverRole: 'TENANT_OWNER', message: 'Order over ₹50,000 — Owner approval needed' }],
                printOnPdf: true, includeInReports: true,
              },
            },
          ],
        },
        {
          id: 'p2', type: 'DOCUMENT', label: 'Receive at gate', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'RECEIPT_TO_QC_HOLD',
          customFields: ['vehicle_no', 'recv_qty'],
          fieldDefs: [
            { key: 'vehicle_no', label: 'Vehicle number', type: 'text', required: false },
            { key: 'recv_qty', label: 'Received qty', type: 'qty', required: true, rules: { validation: { noNegative: true }, printOnPdf: true } },
          ],
        },
        {
          id: 'p3', type: 'QC_CHECK', label: 'Quality check', roleRef: 'Quality Inspector',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'POST_QC_TO_STORE',
          customFields: ['qc_notes'],
          fieldDefs: [{ key: 'qc_notes', label: 'Check notes', type: 'text', required: false }],
        },
        {
          id: 'p4', type: 'DOCUMENT', label: 'Enter supplier bill', roleRef: 'Accountant',
          qrPolicy: 'NONE', postingTrigger: 'POST_PURCHASE_BILL_AP',
          customFields: ['bill_no', 'bill_date'],
          fieldDefs: [
            { key: 'bill_no', label: 'Supplier bill number', type: 'text', required: true, rules: { printOnPdf: true } },
            { key: 'bill_date', label: 'Bill date', type: 'date', required: true, rules: { defaultValue: '__TODAY__', printOnPdf: true } },
          ],
        },
      ],
      edges: [{ from: 'p1', to: 'p2' }, { from: 'p2', to: 'p3' }, { from: 'p3', to: 'p4' }],
    }),
  },
  {
    id: 'jobwork',
    icon: '🚚',
    title: 'Simple Job Work',
    subtitle: 'Send material out → Receive back → Auto wastage → Vendor bill',
    graph: () => ({
      schemaVersion: 2,
      docType: 'JOB_WORK_FLOW',
      entryNodeId: 'j1',
      nodes: [
        {
          id: 'j1', type: 'OUTSIDE_OPERATION', label: 'Send to vendor', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'ISSUE_TO_JOB_WORKER',
          customFields: ['vendor', 'sent_qty', 'rate'],
          fieldDefs: [
            { key: 'vendor', label: 'Job worker', type: 'dropdown', required: true, rules: { lookup: { source: 'JOB_WORKERS', copyMap: [] }, printOnPdf: true } },
            { key: 'sent_qty', label: 'Sent qty', type: 'qty', required: true, rules: { validation: { min: 1, noNegative: true }, printOnPdf: true } },
            { key: 'rate', label: 'Job charge per unit', type: 'number', required: false, rules: { format: { kind: 'currency', symbol: '₹', decimals: 2 } } },
          ],
        },
        {
          id: 'j2', type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive back', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'RECEIVE_FROM_JOB_WORKER',
          customFields: ['good_qty', 'wastage'],
          fieldDefs: [
            { key: 'good_qty', label: 'Good qty received', type: 'qty', required: true, rules: { validation: { maxFromField: 'step.j1.sent_qty', noNegative: true }, printOnPdf: true } },
            {
              key: 'wastage', label: 'Process loss / wastage', type: 'number', required: false,
              rules: {
                formula: { op: '-', args: [{ var: 'step.j1.sent_qty', label: 'Step 1 · Sent qty' }, { var: 'good_qty', label: 'Good qty received' }] },
                formulaReadOnly: true,
                showCalculation: { onScreen: true, onPdf: true },
                printOnPdf: true, includeInReports: true,
              },
            },
          ],
        },
      ],
      edges: [{ from: 'j1', to: 'j2' }],
    }),
  },
  {
    id: 'trading',
    icon: '📦',
    title: 'Simple Buy & Sell',
    subtitle: 'Customer order w/ discount approval → Dispatch → Tax bill',
    graph: () => ({
      schemaVersion: 2,
      docType: 'TRADING_FLOW',
      entryNodeId: 't1',
      nodes: [
        {
          id: 't1', type: 'DOCUMENT', label: 'Customer order', roleRef: 'Sales Exec',
          qrPolicy: 'NONE',
          customFields: ['customer', 'qty', 'rate', 'discount_pct', 'line_total'],
          fieldDefs: [
            { key: 'customer', label: 'Customer', type: 'dropdown', required: true, rules: { lookup: { source: 'CUSTOMERS', copyMap: [] }, printOnPdf: true } },
            { key: 'qty', label: 'Qty', type: 'qty', required: true, rules: { validation: { min: 1, noNegative: true }, printOnPdf: true } },
            { key: 'rate', label: 'Selling rate', type: 'number', required: true, rules: { format: { kind: 'currency', symbol: '₹', decimals: 2 } } },
            {
              key: 'discount_pct', label: 'Discount %', type: 'number', required: false,
              rules: {
                defaultValue: 0,
                format: { kind: 'percent', decimals: 1 },
                validation: { min: 0, max: 100 },
                triggers: [{ when: { '>': [{ var: 'discount_pct' }, 10] }, action: 'REQUIRE_APPROVAL', approverRole: 'TENANT_OWNER', message: 'Discount above 10% — Owner approval needed' }],
              },
            },
            {
              key: 'line_total', label: 'Amount', type: 'number', required: false,
              rules: {
                formula: { op: '*', args: [{ var: 'qty', label: 'Qty' }, { var: 'rate', label: 'Selling rate' }] },
                formulaReadOnly: true,
                format: { kind: 'currency', symbol: '₹', decimals: 2 },
                showCalculation: { onScreen: true, onPdf: true },
                printOnPdf: true, includeInReports: true,
              },
            },
          ],
        },
        {
          id: 't2', type: 'DOCUMENT', label: 'Dispatch goods', roleRef: 'Store Keeper',
          qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'DISPATCH_STOCK_TO_TRANSIT',
          customFields: ['vehicle_no'],
          fieldDefs: [{ key: 'vehicle_no', label: 'Vehicle / LR number', type: 'text', required: false, rules: { printOnPdf: true } }],
        },
        {
          id: 't3', type: 'DOCUMENT', label: 'Make tax bill', roleRef: 'Accountant',
          qrPolicy: 'NONE', postingTrigger: 'POST_SALES_INVOICE_AR_COGS',
          customFields: ['bill_date'],
          fieldDefs: [{ key: 'bill_date', label: 'Invoice date', type: 'date', required: true, rules: { defaultValue: '__TODAY__', printOnPdf: true } }],
        },
      ],
      edges: [{ from: 't1', to: 't2' }, { from: 't2', to: 't3' }],
    }),
  },
];

export function quickFieldChipsForNode(nodeType) {
  if (nodeType === 'OUTSIDE_OPERATION') {
    return [
      { key: 'vendor_name', label: 'Vendor', type: 'dropdown', required: true, rules: { lookup: { source: 'JOB_WORKERS', copyMap: [] } } },
      { key: 'sent_qty', label: 'Sent qty', type: 'qty', required: true, rules: { validation: { noNegative: true } } },
      { key: 'return_date', label: 'Return date', type: 'date', required: false, rules: { defaultValue: '__TODAY__' } },
      { key: 'rate', label: 'Rate', type: 'number', required: false, rules: { format: { kind: 'currency', symbol: '₹', decimals: 2 } } },
    ];
  }
  if (nodeType === 'OUTSIDE_OPERATION_RETURN') {
    return [
      { key: 'good_qty', label: 'Good qty', type: 'qty', required: true, rules: { validation: { noNegative: true } } },
      { key: 'scrap_qty', label: 'Scrap qty', type: 'qty', required: false, rules: { validation: { noNegative: true } } },
      { key: 'lot_photo', label: 'Photo', type: 'photo', required: false },
    ];
  }
  if (nodeType === 'QC_CHECK') {
    return [
      { key: 'qc_result', label: 'Pass / Fail', type: 'text', required: true, rules: { defaultValue: 'Pass' } },
      { key: 'checked_qty', label: 'Checked qty', type: 'qty', required: true, rules: { validation: { noNegative: true } } },
      { key: 'rejected_qty', label: 'Rejected qty', type: 'qty', required: false, rules: { validation: { noNegative: true } } },
      { key: 'inspector_sign', label: 'Signature', type: 'signature', required: true },
    ];
  }
  return [
    { key: 'item_name', label: 'Item', type: 'dropdown', required: true, rules: { lookup: { source: 'ITEMS', copyMap: [] } } },
    { key: 'qty', label: 'Qty', type: 'qty', required: true, rules: { validation: { min: 1, noNegative: true } } },
    { key: 'rate', label: 'Rate', type: 'number', required: false, rules: { format: { kind: 'currency', symbol: '₹', decimals: 2 } } },
    { key: 'photo', label: 'Photo', type: 'photo', required: false },
    { key: 'date', label: 'Date', type: 'date', required: false, rules: { defaultValue: '__TODAY__' } },
  ];
}

const STOCK_TRIGGERS = new Set([
  'RECEIPT_TO_QC_HOLD', 'POST_QC_TO_STORE', 'ISSUE_MATERIAL_TO_WIP',
  'ISSUE_TO_JOB_WORKER', 'RECEIVE_FROM_JOB_WORKER', 'RECORD_OUTPUT_FG', 'DISPATCH_STOCK_TO_TRANSIT',
]);

/** Plain-English 4-point Flow Quality Check shown before going live. */
export function runPlainQualityCheck(flow) {
  const nodes = flow?.nodes || [];
  const qrBad = nodes.filter((n) => n.postingTrigger && STOCK_TRIGGERS.has(n.postingTrigger) && n.qrPolicy === 'NONE');
  const hasOut = nodes.some((n) => n.postingTrigger === 'ISSUE_TO_JOB_WORKER');
  const hasIn = nodes.some((n) => n.postingTrigger === 'RECEIVE_FROM_JOB_WORKER');

  const validKeys = new Set();
  const missingRefs = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const flds = n.fieldDefs || [];
    const localKeys = new Set(flds.map((f) => f.key));
    for (const f of flds) {
      const json = JSON.stringify(f.rules?.formula || {});
      const matches = json.matchAll(/"var"\s*:\s*"([^"]+)"/g);
      for (const m of matches) {
        const ref = m[1];
        if (!localKeys.has(ref) && !validKeys.has(ref)) missingRefs.push(`${n.label} → ${f.label}`);
      }
    }
    for (const f of flds) validKeys.add(`step.${n.id}.${f.key}`);
  }

  const approvalNodes = nodes.filter((n) => n.type === 'APPROVAL' && !n.roleRef);
  const checks = [
    { ok: qrBad.length === 0, label: qrBad.length === 0 ? 'Every stock step has QR check' : `${qrBad[0].label} needs QR scan turned on` },
    { ok: !(hasOut && !hasIn), label: !(hasOut && !hasIn) ? 'Every outside step has a receive-back step' : 'Add a "Receive back" step after sending outside' },
    { ok: missingRefs.length === 0, label: missingRefs.length === 0 ? 'All calculations & links look healthy' : `Check formula in: ${missingRefs[0]}` },
    { ok: approvalNodes.length === 0, label: approvalNodes.length === 0 ? 'Every approval goes to a person or Owner' : 'Pick who approves the approval step (defaults to Owner)' },
  ];
  return { checks, passed: checks.filter((c) => c.ok).length, total: checks.length, ready: checks.every((c) => c.ok) };
}

/** 1-click realistic sample values for Try as staff so users verify formulas in 3 seconds. */
export function buildSampleFieldValues(fields) {
  const vals = {};
  for (const f of fields || []) {
    if (f.rules?.formula && f.rules?.formulaReadOnly !== false) continue;
    const low = `${f.key} ${f.label}`.toLowerCase();
    if (f.type === 'date') vals[f.key] = new Date().toISOString().slice(0, 10);
    else if (/issued|sent|ordered|planned|checked/.test(low)) vals[f.key] = '100';
    else if (/good|passed|received|accepted/.test(low)) vals[f.key] = '96';
    else if (/reject|scrap|waste/.test(low)) vals[f.key] = '4';
    else if (/rate|price|cost/.test(low)) vals[f.key] = '500';
    else if (/discount|pct|percent/.test(low)) vals[f.key] = '12';
    else if (f.type === 'qty' || f.type === 'number') vals[f.key] = '10';
    else if (/result|pass/.test(low)) vals[f.key] = 'Pass';
    else if (/sign/.test(low)) vals[f.key] = 'Verified Inspector';
    else if (/vehicle/.test(low)) vals[f.key] = 'MH12AB1234';
    else if (/bill/.test(low)) vals[f.key] = 'BILL-2026-01';
    else if (!f.rules?.lookup) vals[f.key] = 'Sample ' + f.label;
  }
  return vals;
}
