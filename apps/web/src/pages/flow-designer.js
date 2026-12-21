import { state, api, reloadBootstrap } from '../api.js';
import { esc, toast } from '../components/ui.js';
import { openFieldRulesModal } from '../components/field-rules-modal.js';
import {
  buildAllFieldRefs,
  countActiveRules,
  describeFormula,
  evaluateStepRules,
  formatNumberValue,
  getFieldAccessForRole,
  getLookupOptions,
} from '../lib/field-rules.js';
import {
  STARTER_KITS,
  buildSampleFieldValues,
  quickFieldChipsForNode,
  runPlainQualityCheck,
} from '../lib/starter-kits.js';

const DRAFT_KEY_PREFIX = 'erp_flow_draft_v2_';
function saveDraftLocal() {
  try {
    const cid = state.data?.activeCompanyId || 'default';
    if (state.draftFlow) localStorage.setItem(DRAFT_KEY_PREFIX + cid, JSON.stringify(state.draftFlow));
  } catch { /* ignore quota */ }
}
function loadDraftLocal() {
  try {
    const cid = state.data?.activeCompanyId || 'default';
    const raw = localStorage.getItem(DRAFT_KEY_PREFIX + cid);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function clearDraftLocal() {
  try {
    const cid = state.data?.activeCompanyId || 'default';
    localStorage.removeItem(DRAFT_KEY_PREFIX + cid);
  } catch { /* ignore */ }
}

function renderQualityBar(flow) {
  const q = runPlainQualityCheck(flow);
  return `
    <div class="quality-bar ${q.ready ? 'ready' : ''}">
      <div style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center">
        <b class="sm">${q.ready ? '✓ Flow quality check — Ready to go live' : 'Flow quality check — A few items to fix'}</b>
        <span class="tg ${q.ready ? 'ok' : 'wn'}">${q.passed}/${q.total} Ready</span>
      </div>
      ${q.checks.map((c) => `<div class="quality-item"><span style="color:${c.ok ? 'var(--pri)' : 'var(--err)'};font-weight:700">${c.ok ? '✓' : '!'}</span><span>${esc(c.label)}</span></div>`).join('')}
    </div>`;
}

export const DEFAULT_MENU = [
  { key: 'home', label: 'Home', visible: true, group: 'core' },
  { key: 'flow', label: 'Design your flow', visible: true, group: 'core' },
  { key: 'masters', label: 'Items & contacts', visible: true, group: 'core' },
  { key: 'buying', label: 'Buy', visible: true, group: 'core' },
  { key: 'stock', label: 'Stock', visible: true, group: 'core' },
  { key: 'jobwork', label: 'Send out', visible: true, group: 'core' },
  { key: 'selling', label: 'Make & sell', visible: true, group: 'core' },
  { key: 'money', label: 'Money', visible: true, group: 'core' },
  { key: 'team', label: 'Team', visible: true, group: 'core' },
  { key: 'settings', label: 'Settings', visible: true, group: 'core' },
  { key: 'depth', label: 'Assets & bank', visible: true, group: 'more' },
  { key: 'reports', label: 'Bills & reports', visible: true, group: 'more' },
  { key: 'setup', label: 'Add company', visible: true, group: 'more' },
];

const STEP_TYPES = [
  { type: 'IN_HOUSE_OPERATION', label: 'In-house work', hint: 'Cutting, welding, packing inside your factory' },
  { type: 'OUTSIDE_OPERATION', label: 'Send outside', hint: 'Send goods to a vendor (coating, plating, laser)' },
  { type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive back', hint: 'Get finished/processed goods back from vendor' },
  { type: 'QC_CHECK', label: 'Quality check', hint: 'Accept good pieces, set aside rejected ones' },
  { type: 'APPROVAL', label: 'Ask approval', hint: 'Pause until a manager or owner approves' },
  { type: 'CONDITION', label: 'Yes / No rule', hint: 'Branch path based on value, vendor or item' },
  { type: 'DOCUMENT', label: 'Form / paperwork', hint: 'Capture details, bill, challan or invoice' },
  { type: 'CUSTOM_STEP', label: 'Custom step', hint: 'Your own named step with custom fields' },
  { type: 'NOTIFICATION', label: 'Send alert', hint: 'Notify a team member when reached' },
];

const QR_OPTIONS = [
  { value: 'MANDATORY_SCAN_AND_QTY', label: 'Must scan QR & type quantity' },
  { value: 'SCAN_WITH_SUPERVISOR_OVERRIDE', label: 'Scan QR (manager can override)' },
  { value: 'PRINT_NEW_LABELS', label: 'Print new QR labels here' },
  { value: 'NONE', label: 'No QR scan needed' },
];

const STOCK_ACTIONS = [
  { value: '', label: 'Just save this step (no stock change)' },
  { value: 'RECEIPT_TO_QC_HOLD', label: 'Receive material into Quality Hold' },
  { value: 'POST_QC_TO_STORE', label: 'Move passed goods into Store' },
  { value: 'POST_PURCHASE_BILL_AP', label: 'Book supplier bill' },
  { value: 'ISSUE_MATERIAL_TO_WIP', label: 'Take raw material into factory' },
  { value: 'ISSUE_TO_JOB_WORKER', label: 'Send stock to outside vendor (Challan)' },
  { value: 'RECEIVE_FROM_JOB_WORKER', label: 'Bring stock back from vendor' },
  { value: 'RECORD_OUTPUT_FG', label: 'Add finished goods to stock' },
  { value: 'DISPATCH_STOCK_TO_TRANSIT', label: 'Send goods to customer' },
  { value: 'POST_SALES_INVOICE_AR_COGS', label: 'Make tax invoice' },
];

const FIELD_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'qty', label: 'Quantity & unit' },
  { value: 'date', label: 'Date' },
  { value: 'dropdown', label: 'Pick from list' },
  { value: 'photo', label: 'Photo upload' },
  { value: 'signature', label: 'Signature' },
];

function friendlyStepType(type) {
  return STEP_TYPES.find((s) => s.type === type)?.label || 'Custom step';
}

function normalizeFields(node) {
  if (!Array.isArray(node.fieldDefs)) {
    // Upgrade legacy customFields strings into rich plain-English fieldDefs
    const legacy = Array.isArray(node.customFields) ? node.customFields : [];
    node.fieldDefs = legacy.map((k) => ({
      key: String(k),
      label: String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      type: 'text',
      required: false,
    }));
  }
  return node.fieldDefs;
}

function syncLegacyCustomFields(node) {
  node.customFields = normalizeFields(node).map((f) => f.key || f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
}

function pushUndo() {
  state.flowHistory.push(structuredClone(state.draftFlow));
  if (state.flowHistory.length > 20) state.flowHistory.shift();
}

function rebuildLinearEdges(f) {
  f.edges = [];
  for (let i = 0; i < f.nodes.length - 1; i++) f.edges.push({ from: f.nodes[i].id, to: f.nodes[i + 1].id });
  if (f.nodes[0]) f.entryNodeId = f.nodes[0].id;
}

let activeSubTab = 'gallery';
let draftMenu = null;
let walkIdx = 0;
let previewRole = 'TENANT_OWNER';
let walkEntries = [];
let walkDraftVals = {};

function getCompanyMenu() {
  const active = state.data.companies.find((c) => c.id === state.data.activeCompanyId);
  const saved = active?.policies?.menuConfig;
  if (!Array.isArray(saved) || saved.length === 0) return structuredClone(DEFAULT_MENU);
  const merged = saved.map((s) => ({ ...s }));
  for (const def of DEFAULT_MENU) {
    if (!merged.some((m) => m.key === def.key)) merged.push({ ...def });
  }
  return merged;
}

function renderFieldPreviewBadges(field) {
  const r = field.rules;
  if (!r) return '';
  const badges = [];
  if (r.formula) badges.push(`<span class="tg ok">auto</span>`);
  if (r.lookup) badges.push(`<span class="tg">list</span>`);
  if (r.visibleWhen) badges.push(`<span class="tg wn">only if…</span>`);
  if ((r.triggers || []).some((t) => t.action === 'REQUIRE_APPROVAL')) badges.push(`<span class="tg er">approval</span>`);
  return badges.length ? `<div class="pv-badges">${badges.join('')}</div>` : '';
}

function renderFieldPreviewInput(field, labelMap = {}, access = 'EDIT') {
  if (access === 'HIDDEN') return `<div class="pv-inp" style="font-style:italic">Hidden for this role</div>`;
  const r = field.rules || {};
  const roTag = access === 'VIEW' || (r.formula && r.formulaReadOnly !== false) ? ' · locked' : '';
  let box = `<div class="pv-inp">Type ${esc(field.label.toLowerCase())}…${roTag}</div>`;
  if (r.lookup) box = `<div class="pv-inp">Choose from ${esc(r.lookup.source.replace(/_/g, ' ').toLowerCase())} ▾</div>`;
  else if (r.formula) {
    const fTxt = describeFormula(r.formula, labelMap);
    box = `<div class="pv-inp" style="background:var(--sb);color:var(--ink)">${esc(formatNumberValue(0, r.format))} <span class="sm mu">(auto${roTag})</span></div>`;
    if (r.showCalculation?.onScreen !== false) {
      box += `<div class="calc-line">Calculation: ${esc(fTxt)}</div>`;
    }
  } else if (field.type === 'date') box = `<div class="pv-inp">${r.defaultValue === '__TODAY__' ? 'Today (auto-filled)' : 'DD / MM / YYYY'}${roTag}</div>`;
  else if (field.type === 'number') box = `<div class="pv-inp">${esc(r.defaultValue !== undefined && r.defaultValue !== null ? r.defaultValue : '0')}${roTag}</div>`;
  else if (field.type === 'qty') box = `<div class="pv-inp">0.00 &nbsp; (kg / pcs / m / L)${roTag}</div>`;
  else if (field.type === 'dropdown') box = `<div class="pv-inp">Choose option ▾</div>`;
  else if (field.type === 'photo') box = `<div class="pv-inp" style="border-style:dashed;text-align:center">📷 Tap to take or drop photo</div>`;
  else if (field.type === 'signature') box = `<div class="pv-inp" style="border-style:dashed;height:48px;display:flex;align-items:center;justify-content:center">✍ Sign here</div>`;
  if (r.helperText) box += `<div class="sm mu" style="margin-top:4px">${esc(r.helperText)}</div>`;
  return box;
}

export function renderFlowDesigner(pane, navigate) {
  if (!state.draftFlow) {
    const saved = loadDraftLocal();
    if (saved) state.draftFlow = saved;
  } else {
    saveDraftLocal();
  }

  const tabsHtml = `
    <div class="between">
      <div class="stepper-bar">
        <button class="step-pill ${activeSubTab === 'gallery' ? 'on' : ''}" id="tab-fd-gallery"><span class="sn">1</span> Preview pages</button>
        <span class="mu">→</span>
        <button class="step-pill ${activeSubTab === 'flow' ? 'on' : ''}" id="tab-fd-flow"><span class="sn">2</span> Edit steps &amp; rules</button>
        <span class="mu">→</span>
        <button class="step-pill ${activeSubTab === 'walk' ? 'on' : ''}" id="tab-fd-walk"><span class="sn">3</span> Test it</button>
        <span class="mu">→</span>
        <button class="step-pill" id="tab-fd-golive"><span class="sn">4</span> Go live</button>
      </div>
      <button class="btn sm ${activeSubTab === 'menu' ? 'p' : ''}" id="tab-fd-menu">Customize sidebar</button>
    </div>`;

  const publishNow = async () => {
    const curFlow = state.draftFlow;
    if (!curFlow) return toast('Pick a starter flow first.', true);
    try {
      const live = state.data.flows[0];
      const res = await api('/api/flows/publish', { method: 'POST', body: { docType: live?.docType || curFlow.docType || 'PRODUCTION_ROUTING', name: live?.name || 'My Company Flow', graph: curFlow } });
      clearDraftLocal();
      toast(`Live! Open "${res.flow.name}" in the left menu under My live flows.`);
      await reloadBootstrap();
      location.hash = `#/run-flow?id=${res.flow.id}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) { toast(e.message, true); }
  };

  const bindTabs = () => {
    const g = pane.querySelector('#tab-fd-gallery');
    const fl = pane.querySelector('#tab-fd-flow');
    const w = pane.querySelector('#tab-fd-walk');
    const gl = pane.querySelector('#tab-fd-golive');
    const m = pane.querySelector('#tab-fd-menu');
    if (g) g.onclick = () => { activeSubTab = 'gallery'; renderFlowDesigner(pane, navigate); };
    if (fl) fl.onclick = () => { activeSubTab = 'flow'; renderFlowDesigner(pane, navigate); };
    if (w) w.onclick = () => { activeSubTab = 'walk'; walkIdx = 0; walkEntries = []; walkDraftVals = {}; renderFlowDesigner(pane, navigate); };
    if (gl) gl.onclick = publishNow;
    if (m) m.onclick = () => { activeSubTab = 'menu'; draftMenu = getCompanyMenu(); renderFlowDesigner(pane, navigate); };
  };

  if (activeSubTab === 'menu') {
    if (!draftMenu) draftMenu = getCompanyMenu();
    pane.innerHTML = `
      <div class="hd">
        <div><h1>Customize your menu bar</h1><p class="mu">Rename items using your team's words, hide what you don't need, and pick the order.</p></div>
        <div class="row">
          <button class="btn" id="mn-reset">Reset defaults</button>
          <button class="btn p" id="mn-save">Save menu bar</button>
        </div>
      </div>
      ${tabsHtml}
      <div class="pn g" style="max-width:720px">
        ${draftMenu.map((m, i) => `
          <div class="menu-row">
            <input type="checkbox" data-mvis="${i}" ${m.visible ? 'checked' : ''} title="Show in sidebar"/>
            <input data-mlbl="${i}" value="${esc(m.label)}" />
            <button class="btn sm" data-mup="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn sm" data-mdn="${i}" ${i === draftMenu.length - 1 ? 'disabled' : ''}>↓</button>
            <span class="tg">${m.visible ? 'Shown' : 'Hidden'}</span>
          </div>`).join('')}
        <p class="sm mu">Saved directly for this company. Every team member immediately sees your clean custom menu.</p>
      </div>`;

    bindTabs();
    pane.querySelectorAll('[data-mvis]').forEach((el) => { el.onchange = () => { draftMenu[+el.dataset.mvis].visible = el.checked; renderFlowDesigner(pane, navigate); }; });
    pane.querySelectorAll('[data-mlbl]').forEach((el) => { el.oninput = () => { draftMenu[+el.dataset.mlbl].label = el.value; }; });
    pane.querySelectorAll('[data-mup]').forEach((el) => { el.onclick = () => { const i = +el.dataset.mup; if (i > 0) { const [x] = draftMenu.splice(i, 1); draftMenu.splice(i - 1, 0, x); renderFlowDesigner(pane, navigate); } }; });
    pane.querySelectorAll('[data-mdn]').forEach((el) => { el.onclick = () => { const i = +el.dataset.mdn; if (i < draftMenu.length - 1) { const [x] = draftMenu.splice(i, 1); draftMenu.splice(i + 1, 0, x); renderFlowDesigner(pane, navigate); } }; });
    pane.querySelector('#mn-reset').onclick = () => { draftMenu = structuredClone(DEFAULT_MENU); renderFlowDesigner(pane, navigate); };
    pane.querySelector('#mn-save').onclick = async () => {
      try {
        await api('/api/companies/profile', { method: 'PUT', body: { policies: { menuConfig: draftMenu } } });
        await reloadBootstrap();
        toast('Menu bar updated! Look at your sidebar.');
        navigate('flow');
      } catch (e) { toast(e.message, true); }
    };
    return;
  }

  const f = state.draftFlow;
  if (!f) {
    pane.innerHTML = `
      <div class="hd"><div><h1>Pick a ready-made starter flow</h1><p class="mu">Each kit already includes smart calculations, QR checks, and approvals — edit anything after clicking.</p></div></div>
      ${tabsHtml}
      <div class="kit-grid" style="max-width:820px">
        ${STARTER_KITS.map((k) => `
          <button type="button" class="kit-card" data-kit="${esc(k.id)}">
            <div style="font-size:24px">${k.icon}</div>
            <b style="font-size:15.5px">${esc(k.title)}</b>
            <span class="sm mu">${esc(k.subtitle)}</span>
            <span class="tg ok" style="align-self:flex-start;margin-top:6px">Use this kit →</span>
          </button>`).join('')}
      </div>
      <div><button class="btn sm" id="fd-new-blank">Or start with 1 blank step</button></div>`;
    bindTabs();
    pane.querySelectorAll('[data-kit]').forEach((b) => {
      b.onclick = () => {
        const kit = STARTER_KITS.find((x) => x.id === b.dataset.kit);
        if (!kit) return;
        state.draftFlow = kit.graph();
        state.selNodeIdx = 0;
        activeSubTab = 'gallery';
        saveDraftLocal();
        toast(`Loaded "${kit.title}" — preview every page or click Go live!`);
        renderFlowDesigner(pane, navigate);
      };
    });
    pane.querySelector('#fd-new-blank').onclick = () => {
      state.draftFlow = { schemaVersion: 2, docType: 'CUSTOM_FLOW', entryNodeId: 's1', nodes: [{ id: 's1', type: 'CUSTOM_STEP', label: 'First step', roleRef: 'Tenant Owner', qrPolicy: 'NONE', customFields: ['notes'], fieldDefs: [{ key: 'notes', label: 'Notes', type: 'text', required: false }] }], edges: [] };
      state.selNodeIdx = 0; saveDraftLocal(); renderFlowDesigner(pane, navigate);
    };
    return;
  }

  const sel = f.nodes[state.selNodeIdx] || f.nodes[0];
  const selFields = sel ? normalizeFields(sel) : [];
  const versions = [...state.data.flows].sort((a, b) => b.versionNumber - a.versionNumber);

  // MODE A: SEE ALL PAGES AT ONCE (Visual Preview Gallery!)
  if (activeSubTab === 'gallery') {
    pane.innerHTML = `
      <div class="hd">
        <div>
          <h1>Preview every page in your flow</h1>
          <p class="mu">See what every single step looks like side by side. Click any page to edit its title, role, QR rule, or fields.</p>
        </div>
        <div class="row">
          <button class="btn" id="gal-kits">Switch kit</button>
          <button class="btn" id="gal-add">+ Add a page</button>
          <button class="btn p" id="gal-pub">Go live</button>
        </div>
      </div>
      ${tabsHtml}
      ${renderQualityBar(f)}
      <div class="helper-bar">
        <span><b>Tip:</b> Click any page card below to customize it, or click <b>Test it →</b> to try with 1-click sample numbers.</span>
        <button class="btn sm p" id="gal-walk">Test it →</button>
      </div>
      <div class="flow-gallery">
        ${f.nodes.map((n, i) => {
          const flds = normalizeFields(n);
          return `
            <div class="mini-page ${i === state.selNodeIdx ? 'sel' : ''}" data-open="${i}">
              <div class="mp-top"><span><b>Page ${i + 1}</b> · ${esc(friendlyStepType(n.type))}</span><span>${n.qrPolicy && n.qrPolicy !== 'NONE' ? 'QR' : ''}</span></div>
              <div class="mp-body">
                <b style="font-size:15px">${esc(n.label)}</b>
                <span class="sm mu">Done by: ${esc(n.roleRef || 'Anyone')}</span>
                ${n.qrPolicy && n.qrPolicy !== 'NONE' ? '<div class="mp-inp" style="background:var(--pri-soft);color:var(--pri-ink);border-color:#b7d7c3">📷 Scan QR &amp; type qty</div>' : ''}
                ${flds.slice(0, 4).map((fld) => `<div class="mp-inp">${esc(fld.label)}${fld.required ? ' *' : ''}</div>`).join('')}
                ${flds.length > 4 ? `<span class="sm mu">+ ${flds.length - 4} more field(s)</span>` : ''}
                ${flds.length === 0 ? '<div class="mp-inp" style="border-style:dashed">No fields yet — click to add</div>' : ''}
                <div style="margin-top:auto;padding-top:8px;display:flex;justify-content:space-between;align-items:center">
                  <span class="sm mu">${i < f.nodes.length - 1 ? 'Next → Page ' + (i + 2) : 'Final page ✓'}</span>
                  <span class="tg ok">Edit</span>
                </div>
              </div>
            </div>`;
        }).join('')}
      </div>
      <div id="fd-out"></div>`;
    bindTabs();
    pane.querySelector('#gal-kits').onclick = () => { clearDraftLocal(); state.draftFlow = null; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#gal-walk').onclick = () => { activeSubTab = 'walk'; walkIdx = 0; walkEntries = []; walkDraftVals = {}; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#gal-add').onclick = () => {
      pushUndo();
      f.nodes.push({ id: 'n_' + Date.now().toString(36), type: 'CUSTOM_STEP', label: 'New page', roleRef: 'Store Keeper', qrPolicy: 'NONE', customFields: [], fieldDefs: [{ key: 'notes', label: 'Notes', type: 'text', required: false }] });
      rebuildLinearEdges(f);
      state.selNodeIdx = f.nodes.length - 1;
      activeSubTab = 'flow';
      renderFlowDesigner(pane, navigate);
    };
    pane.querySelector('#gal-pub').onclick = publishNow;
    pane.querySelectorAll('[data-open]').forEach((el) => {
      el.onclick = () => { state.selNodeIdx = Number(el.dataset.open); activeSubTab = 'flow'; renderFlowDesigner(pane, navigate); };
    });
    return;
  }

  // MODE B: TRY AS STAFF (Live interactive walkthrough with formulas, breakdowns & checks!)
  if (activeSubTab === 'walk') {
    const cur = f.nodes[walkIdx] || f.nodes[0];
    const flds = normalizeFields(cur);
    const { labelMap } = buildAllFieldRefs(f, walkIdx);
    const priorEntries = walkEntries.slice(0, walkIdx).filter(Boolean);
    const evalRes = evaluateStepRules(flds, walkDraftVals, priorEntries, previewRole, labelMap);
    walkDraftVals = evalRes.values;

    pane.innerHTML = `
      <div class="hd">
        <div><h1>Try your flow as a staff member</h1><p class="mu">Type numbers to test live formulas, calculation lines, show/hide rules, warnings &amp; approvals.</p></div>
        <div class="row">
          <button class="btn sm p" id="wk-fill">Fill sample numbers</button>
          <select id="wk-role" style="width:auto">
            ${['TENANT_OWNER', 'Store Keeper', 'Quality Inspector', 'Purchase Manager', 'Accountant', 'Sales Exec'].map((r) => `<option value="${esc(r)}" ${previewRole === r ? 'selected' : ''}>Try as: ${esc(r === 'TENANT_OWNER' ? 'Owner' : r)}</option>`).join('')}
          </select>
          <button class="btn" id="wk-edit">Edit this page</button>
        </div>
      </div>
      ${tabsHtml}
      <div class="preview-frame" style="max-width:740px">
        <div class="pv-bar"><span><b>Page ${walkIdx + 1} of ${f.nodes.length}</b></span><span>Filled by: ${esc(cur.roleRef || 'Anyone')}</span></div>
        <div class="pv-body">
          <div class="sm mu">${esc(friendlyStepType(cur.type))}</div>
          <h2 style="font-size:23px">${esc(cur.label)}</h2>
          ${cur.qrPolicy && cur.qrPolicy !== 'NONE' ? `<div class="pv-qr"><span><b>QR Check:</b> ${esc(QR_OPTIONS.find((q) => q.value === cur.qrPolicy)?.label || '')}</span><span class="tg" style="background:#fff;color:var(--pri-ink)">[ Scan QR ]</span></div>` : ''}
          ${evalRes.warnings.map((w) => `<div class="warn-box">⚠ ${esc(w.message)}</div>`).join('')}
          ${evalRes.alerts.map((a) => `<div class="alert-box">🔔 ${esc(a.message)}</div>`).join('')}
          ${evalRes.approvals.map((a) => `<div class="appr-box">✋ <b>Approval required (${esc(a.approverRole === 'TENANT_OWNER' ? 'Owner' : a.approverRole)}):</b> ${esc(a.message)}</div>`).join('')}
          <div class="g c2">
            ${flds.length ? flds.map((fld) => {
              if (!evalRes.visibleMap[fld.key]) return '';
              const acc = evalRes.accessMap[fld.key];
              const r = fld.rules || {};
              const locked = acc === 'VIEW' || Boolean(r.formula && r.formulaReadOnly !== false);
              const val = evalRes.values[fld.key] ?? '';
              const fr = evalRes.formulaResults[fld.key];
              const opts = r.lookup ? getLookupOptions(r.lookup.source, state.data, priorEntries, r.lookup.sourceNodeId) : [];
              let inp = `<input data-wkf="${esc(fld.key)}" value="${esc(val)}" ${locked ? 'readonly' : ''} placeholder="Type ${esc(fld.label.toLowerCase())}…"/>`;
              if (r.lookup && opts.length) {
                inp = `<select data-wkf="${esc(fld.key)}" ${locked ? 'disabled' : ''}><option value="">Choose…</option>${opts.map((o) => `<option value="${esc(o.value)}" ${String(val) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
              } else if (fld.type === 'date') {
                inp = `<input type="date" data-wkf="${esc(fld.key)}" value="${esc(val)}" ${locked ? 'readonly' : ''}/>`;
              } else if (fld.type === 'number' || fld.type === 'qty') {
                inp = `<input type="number" step="any" data-wkf="${esc(fld.key)}" value="${esc(val)}" ${locked ? 'readonly' : ''} placeholder="0"/>`;
              }
              return `
                <div class="pv-field ${locked ? 'readonly' : ''}">
                  <div class="between"><span style="font-size:12px;font-weight:600">${esc(fld.label)}${fld.required ? ' <span style="color:var(--err)">*</span>' : ''}</span>${renderFieldPreviewBadges(fld)}</div>
                  <div style="margin-top:5px">${inp}</div>
                  ${fr && r.showCalculation?.onScreen !== false ? `<div class="calc-line">${fr.error ? `⚠ ${esc(fr.error)}` : `Calculation: ${esc(fr.breakdownText)}`}</div>` : ''}
                  ${r.helperText ? `<div class="sm mu" style="margin-top:4px">${esc(r.helperText)}</div>` : ''}
                </div>`;
            }).join('') : '<div class="empty">No fields on this page yet.</div>'}
          </div>
          <div class="between" style="border-top:1px solid var(--line);padding-top:14px">
            <button class="btn" id="wk-prev" ${walkIdx === 0 ? 'disabled' : ''}>← Previous page</button>
            ${walkIdx < f.nodes.length - 1
              ? '<button class="btn p" id="wk-next">Complete &amp; go to next page →</button>'
              : '<button class="btn p" id="wk-done">Finish walkthrough ✓</button>'}
          </div>
        </div>
      </div>`;
    bindTabs();
    pane.querySelector('#wk-fill').onclick = () => {
      walkDraftVals = { ...walkDraftVals, ...buildSampleFieldValues(flds) };
      toast('Filled sample numbers — watch calculations & rules react!');
      renderFlowDesigner(pane, navigate);
    };
    pane.querySelector('#wk-role').onchange = (e) => { previewRole = e.target.value; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#wk-edit').onclick = () => { state.selNodeIdx = walkIdx; activeSubTab = 'flow'; renderFlowDesigner(pane, navigate); };
    pane.querySelectorAll('[data-wkf]').forEach((el) => {
      el.onchange = () => {
        const key = el.dataset.wkf;
        walkDraftVals[key] = el.value;
        const fld = flds.find((x) => x.key === key);
        if (fld?.rules?.lookup?.copyMap?.length) {
          const opts = getLookupOptions(fld.rules.lookup.source, state.data, priorEntries, fld.rules.lookup.sourceNodeId);
          const hit = opts.find((o) => o.value === el.value);
          if (hit) fld.rules.lookup.copyMap.forEach((m) => { if (hit.attrs[m.sourceAttr] !== undefined) walkDraftVals[m.targetFieldKey] = hit.attrs[m.sourceAttr]; });
        }
        renderFlowDesigner(pane, navigate);
      };
    });
    pane.querySelector('#wk-prev').onclick = () => {
      walkIdx = Math.max(0, walkIdx - 1);
      walkDraftVals = structuredClone(walkEntries[walkIdx]?.values || {});
      renderFlowDesigner(pane, navigate);
    };
    const nx = pane.querySelector('#wk-next');
    if (nx) nx.onclick = () => {
      const check = evaluateStepRules(flds, walkDraftVals, priorEntries, previewRole, labelMap);
      if (check.errors.length) return toast(check.errors[0].message, true);
      walkEntries[walkIdx] = { nodeId: cur.id, label: cur.label, values: { ...check.values } };
      walkIdx++;
      walkDraftVals = structuredClone(walkEntries[walkIdx]?.values || {});
      renderFlowDesigner(pane, navigate);
    };
    const dn = pane.querySelector('#wk-done');
    if (dn) dn.onclick = () => {
      const check = evaluateStepRules(flds, walkDraftVals, priorEntries, previewRole, labelMap);
      if (check.errors.length) return toast(check.errors[0].message, true);
      walkEntries = []; walkDraftVals = {};
      toast(check.approvals.length ? 'Walkthrough complete! (In live mode this pauses for approval.)' : 'Walkthrough complete! Click "Save & publish" when ready.');
      activeSubTab = 'gallery'; renderFlowDesigner(pane, navigate);
    };
    return;
  }

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Design your flow &amp; screens</h1><p class="mu">Click any step to edit its fields — watch the real page preview update instantly on the right.</p></div>
      <div class="row">
        <button class="btn sm" id="fd-undo" ${state.flowHistory.length ? '' : 'disabled'}>Undo</button>
        <button class="btn" id="fd-sim">Test flow</button>
        <button class="btn p" id="fd-pub">Save &amp; publish</button>
      </div>
    </div>
    ${tabsHtml}
    ${renderQualityBar(f)}

    <div class="pn g">
      <div class="sm mu" style="font-weight:600">Add a step (click or drag onto the flow below):</div>
      <div class="row">${STEP_TYPES.map((s) => `<button class="btn sm" draggable="true" title="${esc(s.hint)}" data-add="${s.type}">+ ${esc(s.label)}</button>`).join('')}</div>
      <div class="flow-canvas" id="fd-canvas" style="min-height:110px;padding:14px">
        <div class="flow-nodes">
          ${f.nodes.map((n, i) => `
            <div class="node ${i === state.selNodeIdx ? 'sel' : ''} ${n.type === 'CONDITION' ? 'branch' : ''} ${n.type.includes('OUTSIDE') ? 'outside' : ''}" draggable="true" data-idx="${i}">
              <div class="sm mu" style="font-size:10.5px">Step ${i + 1} · ${esc(friendlyStepType(n.type))}</div>
              <b style="display:block;margin-top:2px">${esc(n.label)}</b>
              <small>${esc(n.roleRef || 'Anyone')} · ${normalizeFields(n).length} field(s)</small>
            </div>${i < f.nodes.length - 1 ? '<span class="mu" style="font-size:18px">→</span>' : ''}`).join('')}
        </div>
      </div>
    </div>

    ${sel ? `
    <div class="split-wb">
      <!-- LEFT: SIMPLE EDITOR -->
      <div class="pn g">
        <div class="between">
          <h3>Edit step: ${esc(sel.label)}</h3>
          <div class="row">
            <button class="btn sm" id="nd-left" title="Move earlier">← Earlier</button>
            <button class="btn sm" id="nd-right" title="Move later">Later →</button>
            <button class="btn sm d" id="nd-del">Delete</button>
          </div>
        </div>
        <div class="g c2">
          <div><label>What should you call this step?</label><input id="nd-label" value="${esc(sel.label)}"/></div>
          <div><label>Who fills this page?</label><input id="nd-role" value="${esc(sel.roleRef || '')}" placeholder="e.g., Store Keeper"/></div>
        </div>
        <div><label>QR scan rule on this step</label><select id="nd-qr">${QR_OPTIONS.map((q) => `<option value="${q.value}" ${sel.qrPolicy === q.value ? 'selected' : ''}>${esc(q.label)}</option>`).join('')}</select></div>
        <div><label>What happens to stock or accounts?</label><select id="nd-trg">${STOCK_ACTIONS.map((a) => `<option value="${a.value}" ${(sel.postingTrigger || '') === a.value ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select></div>

        <hr style="border:0;border-top:1px solid var(--line)"/>
        <div class="between">
          <h3>Fields shown on this page</h3>
          <button class="btn sm p" id="fld-add">+ Blank field</button>
        </div>
        <div class="quick-chips">
          <span class="sm mu" style="font-weight:600">Quick add:</span>
          ${quickFieldChipsForNode(sel.type).map((ch, ci) => `<button type="button" class="pill-btn" data-qchip="${ci}">+ ${esc(ch.label)}</button>`).join('')}
        </div>
        <div>
          ${selFields.length ? selFields.map((fld, fi) => {
            const rc = countActiveRules(fld.rules);
            return `
            <div class="field-row">
              <input data-flbl="${fi}" value="${esc(fld.label)}" placeholder="Field name" />
              <select data-ftype="${fi}">${FIELD_TYPES.map((ft) => `<option value="${ft.value}" ${fld.type === ft.value ? 'selected' : ''}>${esc(ft.label)}</option>`).join('')}</select>
              <label style="margin:0;white-space:nowrap;font-weight:500"><input type="checkbox" data-freq="${fi}" ${fld.required ? 'checked' : ''}/> Req</label>
              <button class="btn sm ${rc ? 'p' : ''}" data-frules="${fi}" title="Set smart rules in 1 click">⚙ Smart${rc ? ` (${rc})` : ''}</button>
              <button class="btn sm" data-fup="${fi}" ${fi === 0 ? 'disabled' : ''}>↑</button>
              <button class="btn sm d" data-fdel="${fi}">×</button>
            </div>`;
          }).join('') : '<p class="sm mu">Tap any <b>Quick add</b> chip above or click <b>+ Blank field</b>.</p>'}
        </div>
      </div>

      <!-- RIGHT: LIVE SCREEN PREVIEW -->
      <div class="preview-frame">
        <div class="pv-bar">
          <span><b>Live page preview</b> — Step ${state.selNodeIdx + 1} of ${f.nodes.length}</span>
          <select id="pv-role" style="width:auto;padding:3px 7px;font-size:11.5px">
            ${['TENANT_OWNER', 'Store Keeper', 'Quality Inspector', 'Purchase Manager', 'Accountant', 'Sales Exec'].map((r) => `<option value="${esc(r)}" ${previewRole === r ? 'selected' : ''}>Preview as: ${esc(r === 'TENANT_OWNER' ? 'Owner' : r)}</option>`).join('')}
          </select>
        </div>
        <div class="pv-body">
          <div class="between">
            <div>
              <div class="sm mu">${esc(friendlyStepType(sel.type))}</div>
              <h2 style="font-size:21px;margin-top:2px">${esc(sel.label)}</h2>
            </div>
            <span class="tg ok">Filled by: ${esc(sel.roleRef || 'Anyone')}</span>
          </div>

          ${sel.qrPolicy && sel.qrPolicy !== 'NONE' ? `
            <div class="pv-qr">
              <span><b>QR Check:</b> ${esc(QR_OPTIONS.find((q) => q.value === sel.qrPolicy)?.label || '')}</span>
              <span class="tg" style="background:#fff;color:var(--pri-ink)">[ Scan QR ]</span>
            </div>` : ''}

          <div class="g c2">
            ${selFields.length ? (() => {
              const { labelMap } = buildAllFieldRefs(f, state.selNodeIdx);
              return selFields.map((fld) => {
                const acc = getFieldAccessForRole(fld, previewRole);
                return `
                  <div class="pv-field ${acc === 'HIDDEN' ? 'hidden-role' : acc === 'VIEW' ? 'readonly' : ''}">
                    <div class="between">
                      <span style="font-size:12px;font-weight:600">${esc(fld.label)}${fld.required ? ' <span style="color:var(--err)">*</span>' : ''}</span>
                      ${renderFieldPreviewBadges(fld)}
                    </div>
                    ${renderFieldPreviewInput(fld, labelMap, acc)}
                  </div>`;
              }).join('');
            })() : '<div class="empty" style="grid-column:1/-1;border:1px dashed var(--bd);border-radius:10px">Add fields on the left to watch this page build live!</div>'}
          </div>

          <div class="between" style="border-top:1px solid var(--line);padding-top:12px;margin-top:4px">
            <span class="sm mu">${esc(STOCK_ACTIONS.find((a) => a.value === (sel.postingTrigger || ''))?.label || '')}</span>
            <div class="row"><span class="btn sm">Save draft</span><span class="btn sm p">Complete step →</span></div>
          </div>
        </div>
      </div>
    </div>` : ''}

    <div id="fd-out"></div>

    ${versions.length ? `
    <div class="pn">
      <h3>Saved versions</h3>
      <table style="margin-top:8px"><thead><tr><th>Version</th><th>Flow name</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${versions.map((v) => `<tr><td>v${v.versionNumber}</td><td>${esc(v.name)}</td><td><span class="tg ${v.status === 'LIVE' ? 'ok' : ''}">${v.status === 'LIVE' ? 'Active' : 'Older'}</span></td><td>${v.status !== 'LIVE' ? `<button class="btn sm" data-revert="${v.id}">Restore v${v.versionNumber}</button>` : '—'}</td></tr>`).join('')}</tbody></table>
    </div>` : ''}`;

  bindTabs();

  pane.querySelectorAll('[data-add]').forEach((b) => {
    const type = b.dataset.add;
    const label = friendlyStepType(type);
    b.onclick = () => {
      pushUndo();
      f.nodes.push({ id: 'n_' + Date.now().toString(36), type, label, roleRef: 'Store Keeper', qrPolicy: type.includes('OUTSIDE') || type === 'QC_CHECK' ? 'MANDATORY_SCAN_AND_QTY' : 'NONE', customFields: [], fieldDefs: [{ key: 'notes', label: 'Notes', type: 'text', required: false }] });
      rebuildLinearEdges(f);
      state.selNodeIdx = f.nodes.length - 1;
      renderFlowDesigner(pane, navigate);
    };
    b.ondragstart = (e) => e.dataTransfer.setData('text/new', type);
  });

  const canvas = pane.querySelector('#fd-canvas');
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = (e) => {
    e.preventDefault();
    const nt = e.dataTransfer.getData('text/new');
    if (nt) { pushUndo(); f.nodes.push({ id: 'n_' + Date.now().toString(36), type: nt, label: friendlyStepType(nt), roleRef: 'Store Keeper', qrPolicy: 'NONE', customFields: [], fieldDefs: [] }); rebuildLinearEdges(f); renderFlowDesigner(pane, navigate); }
  };

  pane.querySelectorAll('.node').forEach((el) => {
    const idx = Number(el.dataset.idx);
    el.onclick = () => { state.selNodeIdx = idx; renderFlowDesigner(pane, navigate); };
    el.ondragstart = (e) => e.dataTransfer.setData('text/idx', String(idx));
    el.ondragover = (e) => e.preventDefault();
    el.ondrop = (e) => {
      e.stopPropagation(); e.preventDefault();
      const from = Number(e.dataTransfer.getData('text/idx'));
      if (!Number.isNaN(from) && from !== idx) {
        pushUndo();
        const [moved] = f.nodes.splice(from, 1);
        f.nodes.splice(idx, 0, moved);
        rebuildLinearEdges(f);
        state.selNodeIdx = idx;
        renderFlowDesigner(pane, navigate);
      }
    };
  });

  pane.querySelector('#fd-undo').onclick = () => { const prev = state.flowHistory.pop(); if (prev) { state.draftFlow = prev; renderFlowDesigner(pane, navigate); } };
  if (sel) {
    pane.querySelector('#nd-label').oninput = (e) => { sel.label = e.target.value; pane.querySelector('.pv-body h2').textContent = e.target.value || 'Untitled step'; };
    pane.querySelector('#nd-label').onchange = () => renderFlowDesigner(pane, navigate);
    pane.querySelector('#nd-role').onchange = (e) => { pushUndo(); sel.roleRef = e.target.value; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#nd-qr').onchange = (e) => { pushUndo(); sel.qrPolicy = e.target.value; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#nd-trg').onchange = (e) => { pushUndo(); sel.postingTrigger = e.target.value || undefined; renderFlowDesigner(pane, navigate); };
    pane.querySelector('#nd-left').onclick = () => { if (state.selNodeIdx > 0) { pushUndo(); const [m] = f.nodes.splice(state.selNodeIdx, 1); f.nodes.splice(--state.selNodeIdx, 0, m); rebuildLinearEdges(f); renderFlowDesigner(pane, navigate); } };
    pane.querySelector('#nd-right').onclick = () => { if (state.selNodeIdx < f.nodes.length - 1) { pushUndo(); const [m] = f.nodes.splice(state.selNodeIdx, 1); f.nodes.splice(++state.selNodeIdx, 0, m); rebuildLinearEdges(f); renderFlowDesigner(pane, navigate); } };
    pane.querySelector('#nd-del').onclick = () => { if (f.nodes.length > 1) { pushUndo(); f.nodes.splice(state.selNodeIdx, 1); rebuildLinearEdges(f); state.selNodeIdx = Math.max(0, state.selNodeIdx - 1); renderFlowDesigner(pane, navigate); } };

    pane.querySelector('#fld-add').onclick = () => {
      pushUndo();
      selFields.push({ key: 'field_' + (selFields.length + 1), label: 'New field', type: 'text', required: false });
      syncLegacyCustomFields(sel);
      renderFlowDesigner(pane, navigate);
    };
    pane.querySelectorAll('[data-qchip]').forEach((el) => {
      el.onclick = () => {
        const chip = quickFieldChipsForNode(sel.type)[+el.dataset.qchip];
        if (!chip) return;
        pushUndo();
        const copy = structuredClone(chip);
        if (selFields.some((x) => x.key === copy.key)) copy.key = `${copy.key}_${selFields.length + 1}`;
        selFields.push(copy);
        syncLegacyCustomFields(sel);
        toast(`Added "${copy.label}" with smart defaults!`);
        renderFlowDesigner(pane, navigate);
      };
    });
    pane.querySelectorAll('[data-flbl]').forEach((el) => {
      el.onchange = () => { pushUndo(); selFields[+el.dataset.flbl].label = el.value; selFields[+el.dataset.flbl].key = el.value.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'field'; syncLegacyCustomFields(sel); renderFlowDesigner(pane, navigate); };
    });
    pane.querySelectorAll('[data-ftype]').forEach((el) => {
      el.onchange = () => { pushUndo(); selFields[+el.dataset.ftype].type = el.value; renderFlowDesigner(pane, navigate); };
    });
    pane.querySelectorAll('[data-freq]').forEach((el) => {
      el.onchange = () => { pushUndo(); selFields[+el.dataset.freq].required = el.checked; renderFlowDesigner(pane, navigate); };
    });
    pane.querySelectorAll('[data-frules]').forEach((el) => {
      el.onclick = () => {
        const fi = +el.dataset.frules;
        openFieldRulesModal(f, state.selNodeIdx, fi, (updatedRules) => {
          pushUndo();
          if (updatedRules === undefined) delete selFields[fi].rules;
          else selFields[fi].rules = updatedRules;
          renderFlowDesigner(pane, navigate);
        });
      };
    });
    const pvRoleEl = pane.querySelector('#pv-role');
    if (pvRoleEl) pvRoleEl.onchange = (e) => { previewRole = e.target.value; renderFlowDesigner(pane, navigate); };
    pane.querySelectorAll('[data-fup]').forEach((el) => {
      el.onclick = () => { const i = +el.dataset.fup; if (i > 0) { pushUndo(); const [x] = selFields.splice(i, 1); selFields.splice(i - 1, 0, x); syncLegacyCustomFields(sel); renderFlowDesigner(pane, navigate); } };
    });
    pane.querySelectorAll('[data-fdel]').forEach((el) => {
      el.onclick = () => {
        const idx = +el.dataset.fdel;
        const targetKey = selFields[idx].key;
        const deps = [];
        for (const n of f.nodes) {
          for (const fd of normalizeFields(n)) {
            if (fd.key === targetKey && n.id === sel.id) continue;
            const rJson = JSON.stringify(fd.rules || {});
            if (rJson.includes(`"${targetKey}"`) || rJson.includes(`"step.${sel.id}.${targetKey}"`)) {
              deps.push(`${n.label} → ${fd.label}`);
            }
          }
        }
        const rptDeps = (state.data.savedReports || []).filter((rp) => (rp.requiredFields || []).includes(targetKey)).map((rp) => `Report: ${rp.reportName}`);
        const allDeps = [...deps, ...rptDeps];
        if (allDeps.length) {
          return toast(`Cannot delete "${selFields[idx].label}" — still used by: ${allDeps.slice(0, 2).join(', ')}. Update those first.`, true);
        }
        pushUndo(); selFields.splice(idx, 1); syncLegacyCustomFields(sel); renderFlowDesigner(pane, navigate);
      };
    });
  }

  pane.querySelector('#fd-sim').onclick = async () => {
    try {
      const res = await api('/api/flows/simulate', { method: 'POST', body: { graph: f, context: { order: { outsource: true } } } });
      pane.querySelector('#fd-out').innerHTML = `<div class="pn"><b>Test run path:</b> ${res.visitedNodeIds.map((id) => esc(f.nodes.find((n) => n.id === id)?.label || id)).join(' → ')}</div>`;
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#fd-pub').onclick = publishNow;
  pane.querySelectorAll('[data-revert]').forEach((b) => {
    b.onclick = async () => {
      try {
        const res = await api(`/api/flows/${b.dataset.revert}/revert`, { method: 'POST' });
        state.draftFlow = structuredClone(res.flow.graph);
        toast(`Restored as active version ${res.flow.versionNumber}!`);
        await reloadBootstrap(); renderFlowDesigner(pane, navigate);
      } catch (e) { toast(e.message, true); }
    };
  });
}
