import { state, api, reloadBootstrap } from '../api.js';
import { esc, toast } from '../components/ui.js';

const PALETTE = [
  'DOCUMENT', 'IN_HOUSE_OPERATION', 'OUTSIDE_OPERATION', 'OUTSIDE_OPERATION_RETURN',
  'QC_CHECK', 'APPROVAL', 'CONDITION', 'SPLIT_PARTIAL', 'REWORK_LOOP', 'CUSTOM_STEP', 'NOTIFICATION',
];
const TRIGGERS = [
  '', 'RECEIPT_TO_QC_HOLD', 'RECEIPT_DIRECT_TO_STORE', 'POST_QC_TO_STORE', 'POST_QC_TO_REJECTED',
  'POST_PURCHASE_BILL_AP', 'ISSUE_MATERIAL_TO_WIP', 'RECORD_OUTPUT_FG', 'RECORD_SCRAP_RECOVERY',
  'BOOK_ABNORMAL_LOSS', 'ISSUE_TO_JOB_WORKER', 'TRANSFER_JOB_WORKER_TO_JOB_WORKER',
  'RECEIVE_FROM_JOB_WORKER', 'POST_JOB_WORK_SERVICE_BILL', 'RESERVE_STOCK', 'DISPATCH_STOCK_TO_TRANSIT', 'POST_SALES_INVOICE_AR_COGS',
];

function pushUndo() {
  state.flowHistory.push(structuredClone(state.draftFlow));
  if (state.flowHistory.length > 20) state.flowHistory.shift();
}

function rebuildLinearEdges(f) {
  f.edges = [];
  for (let i = 0; i < f.nodes.length - 1; i++) f.edges.push({ from: f.nodes[i].id, to: f.nodes[i + 1].id });
  if (f.nodes[0]) f.entryNodeId = f.nodes[0].id;
}

export function renderFlowDesigner(pane) {
  const f = state.draftFlow;
  if (!f) {
    pane.innerHTML = `
      <div class="hd"><div><h1>Flow Designer (DAG)</h1><p class="mu">Build your own operational flow from scratch.</p></div></div>
      <div class="pn g" style="max-width:560px">
        <h3>No flows created yet</h3>
        <p class="mu sm">Start a blank custom flow or load a starter template for your company.</p>
        <div class="row">
          <button class="btn p" id="fd-new-hyb">+ Start Hybrid (In-House + Job Work)</button>
          <button class="btn" id="fd-new-blank">+ Start Blank Flow</button>
        </div>
      </div>`;
    pane.querySelector('#fd-new-hyb').onclick = () => {
      state.draftFlow = {
        schemaVersion: 2, docType: 'PRODUCTION_ROUTING', entryNodeId: 'step_1',
        nodes: [
          { id: 'step_1', type: 'DOCUMENT', label: 'Issue Material', roleRef: 'Tenant Owner', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'ISSUE_MATERIAL_TO_WIP' },
          { id: 'step_2', type: 'OUTSIDE_OPERATION', label: 'Outside Job Work', roleRef: 'Tenant Owner', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'ISSUE_TO_JOB_WORKER' },
          { id: 'step_3', type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive From Vendor', roleRef: 'Tenant Owner', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: 'RECEIVE_FROM_JOB_WORKER' },
          { id: 'step_4', type: 'DOCUMENT', label: 'Pack & Label FG', roleRef: 'Tenant Owner', qrPolicy: 'PRINT_NEW_LABELS', postingTrigger: 'RECORD_OUTPUT_FG' },
        ],
        edges: [{ from: 'step_1', to: 'step_2' }, { from: 'step_2', to: 'step_3' }, { from: 'step_3', to: 'step_4' }],
      };
      state.selNodeIdx = 0; renderFlowDesigner(pane);
    };
    pane.querySelector('#fd-new-blank').onclick = () => {
      state.draftFlow = { schemaVersion: 2, docType: 'CUSTOM_FLOW', entryNodeId: 'step_1', nodes: [{ id: 'step_1', type: 'CUSTOM_STEP', label: 'Step 1', roleRef: 'Tenant Owner', qrPolicy: 'NONE' }], edges: [] };
      state.selNodeIdx = 0; renderFlowDesigner(pane);
    };
    return;
  }
  const sel = f.nodes[state.selNodeIdx] || f.nodes[0];
  const versions = [...state.data.flows].sort((a, b) => b.versionNumber - a.versionNumber);

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Flow Designer (DAG)</h1><p class="mu">Drag blocks, reorder steps, branch conditions, add outside job work &amp; guard report fields.</p></div>
      <div class="row">
        <button class="btn sm" id="fd-undo" ${state.flowHistory.length ? '' : 'disabled'}>Undo</button>
        <button class="btn" id="fd-sim">Test Dry-Run</button>
        <button class="btn p" id="fd-pub">Publish Version</button>
      </div>
    </div>
    <div class="pn g">
      <div class="row">${PALETTE.map((t) => `<button class="btn sm" draggable="true" data-add="${t}">+ ${t}</button>`).join('')}</div>
      <div class="flow-canvas" id="fd-canvas">
        <div class="flow-nodes">
          ${f.nodes.map((n, i) => `
            <div class="node ${i === state.selNodeIdx ? 'sel' : ''} ${n.type === 'CONDITION' ? 'branch' : ''} ${n.type.includes('OUTSIDE') ? 'outside' : ''}" draggable="true" data-idx="${i}">
              <b>${esc(n.label)}</b>
              <small>${esc(n.type)}</small>
              <small>${esc(n.qrPolicy || 'NONE')} · ${esc(n.postingTrigger || '—')}</small>
            </div>${i < f.nodes.length - 1 ? '<span class="mu" style="font-size:18px">→</span>' : ''}`).join('')}
        </div>
      </div>
      ${sel ? `
        <div class="pn g c3" style="background:var(--bg)">
          <div><label>Step Label</label><input id="nd-label" value="${esc(sel.label)}"/></div>
          <div><label>Assigned Role</label><input id="nd-role" value="${esc(sel.roleRef || '')}"/></div>
          <div><label>Custom Fields (comma sep)</label><input id="nd-fields" value="${esc((sel.customFields || []).join(', '))}"/></div>
          <div><label>QR Verification Policy</label><select id="nd-qr">${['MANDATORY_SCAN_AND_QTY', 'SCAN_WITH_SUPERVISOR_OVERRIDE', 'PRINT_NEW_LABELS', 'NONE'].map((q) => `<option ${sel.qrPolicy === q ? 'selected' : ''}>${q}</option>`).join('')}</select></div>
          <div><label>Posting Trigger (Safe Enum)</label><select id="nd-trg">${TRIGGERS.map((t) => `<option value="${t}" ${sel.postingTrigger === t ? 'selected' : ''}>${t || '— None —'}</option>`).join('')}</select></div>
          <div><label>Keyboard Reorder / Remove</label><div class="row"><button class="btn sm" id="nd-left">←</button><button class="btn sm" id="nd-right">→</button><button class="btn sm d" id="nd-del">Remove</button></div></div>
        </div>` : ''}
      <p class="sm mu">Active saved report guards: ${state.data.savedReports.map((r) => `<b>${esc(r.reportName)}</b> (requires ${r.requiredFields.map((x) => `<code>${esc(x)}</code>`).join(', ')})`).join(' · ') || 'None'}</p>
      <div id="fd-out"></div>
    </div>
    <div class="pn">
      <h3>Version History &amp; 1-Click Revert</h3>
      <table style="margin-top:8px"><thead><tr><th>Version</th><th>Name</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${versions.map((v) => `<tr><td>v${v.versionNumber}</td><td>${esc(v.name)}</td><td><span class="tg ${v.status === 'LIVE' ? 'ok' : ''}">${v.status}</span></td><td>${v.status !== 'LIVE' ? `<button class="btn sm" data-revert="${v.id}">Revert to v${v.versionNumber}</button>` : '—'}</td></tr>`).join('')}</tbody></table>
    </div>`;

  pane.querySelectorAll('[data-add]').forEach((b) => {
    const type = b.dataset.add;
    b.onclick = () => {
      pushUndo();
      f.nodes.push({ id: 'n_' + Date.now().toString(36), type, label: type.replace(/_/g, ' '), roleRef: 'Tenant Owner', qrPolicy: type.includes('OUTSIDE') ? 'MANDATORY_SCAN_AND_QTY' : 'NONE' });
      rebuildLinearEdges(f);
      state.selNodeIdx = f.nodes.length - 1;
      renderFlowDesigner(pane);
    };
    b.ondragstart = (e) => e.dataTransfer.setData('text/new', type);
  });

  const canvas = pane.querySelector('#fd-canvas');
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = (e) => {
    e.preventDefault();
    const nt = e.dataTransfer.getData('text/new');
    if (nt) { pushUndo(); f.nodes.push({ id: 'n_' + Date.now().toString(36), type: nt, label: nt.replace(/_/g, ' '), roleRef: 'Tenant Owner', qrPolicy: 'NONE' }); rebuildLinearEdges(f); renderFlowDesigner(pane); }
  };

  pane.querySelectorAll('.node').forEach((el) => {
    const idx = Number(el.dataset.idx);
    el.onclick = () => { state.selNodeIdx = idx; renderFlowDesigner(pane); };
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
        renderFlowDesigner(pane);
      }
    };
  });

  pane.querySelector('#fd-undo').onclick = () => { const prev = state.flowHistory.pop(); if (prev) { state.draftFlow = prev; renderFlowDesigner(pane); } };
  if (sel) {
    pane.querySelector('#nd-label').onchange = (e) => { pushUndo(); sel.label = e.target.value; renderFlowDesigner(pane); };
    pane.querySelector('#nd-role').onchange = (e) => { pushUndo(); sel.roleRef = e.target.value; };
    pane.querySelector('#nd-fields').onchange = (e) => { pushUndo(); sel.customFields = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); };
    pane.querySelector('#nd-qr').onchange = (e) => { pushUndo(); sel.qrPolicy = e.target.value; renderFlowDesigner(pane); };
    pane.querySelector('#nd-trg').onchange = (e) => { pushUndo(); sel.postingTrigger = e.target.value || undefined; renderFlowDesigner(pane); };
    pane.querySelector('#nd-left').onclick = () => { if (state.selNodeIdx > 0) { pushUndo(); const [m] = f.nodes.splice(state.selNodeIdx, 1); f.nodes.splice(--state.selNodeIdx, 0, m); rebuildLinearEdges(f); renderFlowDesigner(pane); } };
    pane.querySelector('#nd-right').onclick = () => { if (state.selNodeIdx < f.nodes.length - 1) { pushUndo(); const [m] = f.nodes.splice(state.selNodeIdx, 1); f.nodes.splice(++state.selNodeIdx, 0, m); rebuildLinearEdges(f); renderFlowDesigner(pane); } };
    pane.querySelector('#nd-del').onclick = () => { if (f.nodes.length > 1) { pushUndo(); f.nodes.splice(state.selNodeIdx, 1); rebuildLinearEdges(f); state.selNodeIdx = Math.max(0, state.selNodeIdx - 1); renderFlowDesigner(pane); } };
  }

  pane.querySelector('#fd-sim').onclick = async () => {
    try {
      const res = await api('/api/flows/simulate', { method: 'POST', body: { graph: f, context: { order: { outsource: true } } } });
      pane.querySelector('#fd-out').innerHTML = `<pre class="code">${esc(JSON.stringify(res, null, 2))}</pre>`;
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#fd-pub').onclick = async () => {
    try {
      const live = state.data.flows[0];
      const docType = live?.docType || f.docType || 'PRODUCTION_ROUTING';
      const name = live?.name || 'Custom Company Flow';
      const res = await api('/api/flows/publish', { method: 'POST', body: { docType, name, graph: f } });
      toast(`Published Flow v${res.flow.versionNumber}`);
      await reloadBootstrap();
      renderFlowDesigner(pane);
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelectorAll('[data-revert]').forEach((b) => {
    b.onclick = async () => {
      try {
        const res = await api(`/api/flows/${b.dataset.revert}/revert`, { method: 'POST' });
        state.draftFlow = structuredClone(res.flow.graph);
        toast(`Reverted as new LIVE v${res.flow.versionNumber}`);
        await reloadBootstrap();
        renderFlowDesigner(pane);
      } catch (e) { toast(e.message, true); }
    };
  });
}
