import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';
import {
  buildAllFieldRefs,
  evaluateStepRules,
  getLookupOptions,
} from '../lib/field-rules.js';

let activeFlowId = null;
let curIdx = 0;
let entries = [];
let draftVals = {};

function getFieldDefs(node) {
  if (Array.isArray(node.fieldDefs) && node.fieldDefs.length > 0) return node.fieldDefs;
  return (node.customFields || []).map((k) => ({
    key: String(k),
    label: String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    type: 'text',
    required: false,
  }));
}

function currentRoleName() {
  return state.data.user?.scopeType === 'TENANT_OWNER' ? 'TENANT_OWNER' : (state.data.user?.roleName || '');
}

function statusBadge(s) {
  if (s === 'COMPLETED') return `<span class="tg ok">Completed</span>`;
  if (s === 'WAITING_APPROVAL') return `<span class="tg wn">Waiting approval</span>`;
  if (s === 'REJECTED') return `<span class="tg er">Rejected</span>`;
  return `<span class="tg">${esc(s)}</span>`;
}

export async function renderRunFlow(pane, navigate) {
  const params = new URLSearchParams((location.hash.split('?')[1]) || '');
  const liveFlows = state.data.flows.filter((f) => f.status === 'LIVE');
  const reqId = params.get('id');
  const flow = liveFlows.find((f) => f.id === reqId) || liveFlows[0];

  if (!flow) {
    pane.innerHTML = `
      <div class="hd"><div><h1>My flows</h1><p class="mu">Published flows appear here as real pages your team can fill out.</p></div></div>
      <div class="pn empty">No published flow yet.<br/><br/><button class="btn p" id="go-fd">Design your first flow</button></div>`;
    pane.querySelector('#go-fd').onclick = () => navigate('flow');
    return;
  }

  if (activeFlowId !== flow.id) {
    activeFlowId = flow.id;
    curIdx = 0;
    entries = [];
    draftVals = {};
  }

  const nodes = flow.graph.nodes || [];
  const node = nodes[curIdx] || nodes[0];
  const flds = getFieldDefs(node);
  const priorEntries = entries.slice(0, curIdx).filter(Boolean);
  const { labelMap } = buildAllFieldRefs(flow.graph, curIdx);
  const evalRes = evaluateStepRules(flds, draftVals, priorEntries, currentRoleName(), labelMap);
  draftVals = evalRes.values;

  const runs = await api('/api/flows/runs');
  const thisRuns = runs.filter((r) => r.flowVersionId === flow.id);

  const renderFieldInput = (fld) => {
    const r = fld.rules || {};
    const acc = evalRes.accessMap[fld.key];
    const locked = acc === 'VIEW' || Boolean(r.formula && r.formulaReadOnly !== false);
    const val = evalRes.values[fld.key] ?? '';
    const opts = r.lookup ? getLookupOptions(r.lookup.source, state.data, priorEntries, r.lookup.sourceNodeId) : [];

    if (r.lookup && opts.length) {
      return `<select data-fkey="${esc(fld.key)}" ${locked ? 'disabled' : ''}>
        <option value="">Choose…</option>
        ${opts.map((o) => `<option value="${esc(o.value)}" ${String(val) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>`;
    }
    if (fld.type === 'date') return `<input data-fkey="${esc(fld.key)}" type="date" value="${esc(val)}" ${locked ? 'readonly' : ''}/>`;
    if (fld.type === 'number' || fld.type === 'qty') return `<input data-fkey="${esc(fld.key)}" type="number" step="any" value="${esc(val)}" ${locked ? 'readonly' : ''} placeholder="0"/>`;
    if (fld.type === 'photo') return `<input data-fkey="${esc(fld.key)}" type="file" accept="image/*" capture="environment" ${locked ? 'disabled' : ''}/>`;
    if (fld.type === 'signature') return `<input data-fkey="${esc(fld.key)}" value="${esc(val)}" ${locked ? 'readonly' : ''} placeholder="Type full name to sign"/>`;
    return `<input data-fkey="${esc(fld.key)}" value="${esc(val)}" ${locked ? 'readonly' : ''} placeholder="Type ${esc(fld.label.toLowerCase())}…"/>`;
  };

  pane.innerHTML = `
    <div class="hd">
      <div>
        <h1>${esc(flow.name)}</h1>
        <p class="mu">Live published flow (v${flow.versionNumber}) · Auto-calculations, live breakdowns, checks &amp; approvals run automatically.</p>
      </div>
      <button class="btn" id="rf-edit">Edit this flow</button>
    </div>

    <div class="pn g" style="max-width:780px">
      <div class="row" style="gap:6px">
        ${nodes.map((n, i) => `<span class="tg ${i < curIdx ? 'ok' : i === curIdx ? 'wn' : ''}">${i < curIdx ? '✓ ' : ''}${i + 1}. ${esc(n.label)}</span>`).join('<span class="mu">→</span>')}
      </div>

      <hr style="border:0;border-top:1px solid var(--line)"/>

      <div class="between">
        <div>
          <div class="sm mu">Step ${curIdx + 1} of ${nodes.length}</div>
          <h2 style="font-size:22px;margin-top:2px">${esc(node.label)}</h2>
        </div>
        <span class="tg ok">Done by: ${esc(node.roleRef || 'Anyone')}</span>
      </div>

      ${node.qrPolicy && node.qrPolicy !== 'NONE' ? `
        <div class="pv-qr">
          <span><b>QR check required:</b> scan label &amp; type quantity</span>
          <input id="rf-qr" value="${esc(draftVals._qr || '')}" placeholder="Scan or paste QR code" style="max-width:220px;background:#fff"/>
        </div>` : ''}

      ${evalRes.warnings.map((w) => `<div class="warn-box">⚠ ${esc(w.message)}</div>`).join('')}
      ${evalRes.alerts.map((a) => `<div class="alert-box">🔔 ${esc(a.message)}</div>`).join('')}
      ${evalRes.approvals.map((a) => `<div class="appr-box">✋ <b>Needs approval (${esc(a.approverRole === 'TENANT_OWNER' ? 'Owner' : a.approverRole)}):</b> ${esc(a.message)}</div>`).join('')}

      <div class="g c2">
        ${flds.length ? flds.map((fld) => {
          if (!evalRes.visibleMap[fld.key]) return '';
          const r = fld.rules || {};
          const fr = evalRes.formulaResults[fld.key];
          return `
            <div class="pv-field ${evalRes.accessMap[fld.key] === 'VIEW' || (r.formula && r.formulaReadOnly !== false) ? 'readonly' : ''}">
              <label style="color:var(--ink)">${esc(fld.label)}${fld.required ? ' <span style="color:var(--err)">*</span>' : ''}</label>
              ${renderFieldInput(fld)}
              ${fr && r.showCalculation?.onScreen !== false ? `<div class="calc-line">${fr.error ? `⚠ ${esc(fr.error)}` : `Calculation: ${esc(fr.breakdownText)}`}</div>` : ''}
              ${r.helperText ? `<div class="sm mu" style="margin-top:4px">${esc(r.helperText)}</div>` : ''}
            </div>`;
        }).join('') : '<p class="sm mu">No fields on this step — click continue when done.</p>'}
      </div>

      <div class="between" style="border-top:1px solid var(--line);padding-top:14px">
        <button class="btn" id="rf-prev" ${curIdx === 0 ? 'disabled' : ''}>← Back</button>
        <button class="btn p" id="rf-next">${curIdx < nodes.length - 1 ? 'Save & next step →' : (evalRes.approvals.length ? 'Submit for approval' : 'Finish & save entry ✓')}</button>
      </div>
    </div>

    <div class="pn">
      <h3>Saved entries from this flow (${thisRuns.length})</h3>
      <div id="rf-runs"></div>
    </div>`;

  pane.querySelector('#rf-edit').onclick = () => {
    state.draftFlow = structuredClone(flow.graph);
    navigate('flow');
  };
  const qrEl = pane.querySelector('#rf-qr');
  if (qrEl) qrEl.onchange = () => { draftVals._qr = qrEl.value.trim(); };

  pane.querySelectorAll('[data-fkey]').forEach((el) => {
    const key = el.dataset.fkey;
    const onVal = () => {
      draftVals[key] = el.type === 'file' ? (el.files?.[0]?.name || '') : el.value;
      const fld = flds.find((x) => x.key === key);
      if (fld?.rules?.lookup?.copyMap?.length) {
        const opts = getLookupOptions(fld.rules.lookup.source, state.data, priorEntries, fld.rules.lookup.sourceNodeId);
        const hit = opts.find((o) => o.value === el.value);
        if (hit) fld.rules.lookup.copyMap.forEach((m) => { if (hit.attrs[m.sourceAttr] !== undefined) draftVals[m.targetFieldKey] = hit.attrs[m.sourceAttr]; });
      }
      renderRunFlow(pane, navigate);
    };
    el.onchange = onVal;
  });

  pane.querySelector('#rf-prev').onclick = () => {
    curIdx = Math.max(0, curIdx - 1);
    draftVals = structuredClone(entries[curIdx]?.values || {});
    renderRunFlow(pane, navigate);
  };
  pane.querySelector('#rf-next').onclick = async () => {
    const check = evaluateStepRules(flds, draftVals, priorEntries, currentRoleName(), labelMap);
    if (check.errors.length > 0) return toast(check.errors[0].message, true);
    if (qrEl && qrEl.value.trim()) check.values._qr = qrEl.value.trim();

    entries[curIdx] = {
      nodeId: node.id,
      label: node.label,
      values: check.values,
      completedBy: state.data.user.fullName,
      completedAt: new Date().toISOString(),
    };

    if (curIdx < nodes.length - 1) {
      curIdx++;
      draftVals = structuredClone(entries[curIdx]?.values || {});
      toast(`Saved "${node.label}" — moving to step ${curIdx + 1}.`);
      renderRunFlow(pane, navigate);
      return;
    }

    try {
      const saved = await api('/api/flows/runs', {
        method: 'POST',
        body: { flowVersionId: flow.id, status: 'COMPLETED', currentStepIdx: nodes.length - 1, entries },
      });
      await reloadBootstrap();
      toast(
        saved.status === 'WAITING_APPROVAL'
          ? `Sent for approval! Saved as ${saved.id} — approver can review it on Home.`
          : `Completed! Entry saved as ${saved.id}`,
      );
      curIdx = 0;
      entries = [];
      draftVals = {};
      renderRunFlow(pane, navigate);
    } catch (e) { toast(e.message, true); }
  };

  renderDataTable('rf-runs', {
    rows: [...thisRuns].reverse(),
    emptyText: 'No completed entries yet. Fill the steps above to save your first entry.',
    columns: [
      { key: 'id', label: 'Entry ID', render: (r) => `<code>${esc(r.id)}</code>` },
      { key: 'status', label: 'Status', render: (r) => statusBadge(r.status) },
      { key: 'entries', label: 'Steps filled', align: 'r', render: (r) => r.entries.length },
      { key: 'createdAt', label: 'Saved at', render: (r) => esc(r.createdAt.slice(0, 16).replace('T', ' ')) },
      { key: 'pdf', label: 'Print', render: (r) => `<a class="btn sm" target="_blank" href="/api/flows/runs/${encodeURIComponent(r.id)}/summary-html">Print PDF</a>` },
    ],
  });
}
