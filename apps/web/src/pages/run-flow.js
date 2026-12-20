import { state, api } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';

let activeFlowId = null;
let curIdx = 0;
let entries = [];

function getFieldDefs(node) {
  if (Array.isArray(node.fieldDefs) && node.fieldDefs.length > 0) return node.fieldDefs;
  return (node.customFields || []).map((k) => ({
    key: String(k),
    label: String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    type: 'text',
    required: false,
  }));
}

function renderRealInput(fld, idx) {
  const id = `rf_${idx}`;
  if (fld.type === 'date') return `<input id="${id}" data-fkey="${esc(fld.key)}" type="date"/>`;
  if (fld.type === 'number' || fld.type === 'qty') return `<input id="${id}" data-fkey="${esc(fld.key)}" type="number" step="any" placeholder="0"/>`;
  if (fld.type === 'photo') return `<input id="${id}" data-fkey="${esc(fld.key)}" type="file" accept="image/*" capture="environment"/>`;
  if (fld.type === 'signature') return `<input id="${id}" data-fkey="${esc(fld.key)}" placeholder="Type full name to sign"/>`;
  return `<input id="${id}" data-fkey="${esc(fld.key)}" placeholder="Type ${esc(fld.label.toLowerCase())}…"/>`;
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
  }

  const nodes = flow.graph.nodes || [];
  const node = nodes[curIdx] || nodes[0];
  const flds = getFieldDefs(node);
  const runs = await api('/api/flows/runs');
  const thisRuns = runs.filter((r) => r.flowVersionId === flow.id);

  pane.innerHTML = `
    <div class="hd">
      <div>
        <h1>${esc(flow.name)}</h1>
        <p class="mu">Live published flow (v${flow.versionNumber}) · Fill each step and save real entries.</p>
      </div>
      <button class="btn" id="rf-edit">Edit this flow</button>
    </div>

    <div class="pn g" style="max-width:740px">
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
          <input id="rf-qr" placeholder="Scan or paste QR code" style="max-width:220px;background:#fff"/>
        </div>` : ''}

      <div class="g c2">
        ${flds.length ? flds.map((fld, idx) => `
          <div>
            <label>${esc(fld.label)}${fld.required ? ' *' : ''}</label>
            ${renderRealInput(fld, idx)}
          </div>`).join('') : '<p class="sm mu">No fields on this step — click continue when done.</p>'}
      </div>

      <div class="between" style="border-top:1px solid var(--line);padding-top:14px">
        <button class="btn" id="rf-prev" ${curIdx === 0 ? 'disabled' : ''}>← Back</button>
        <button class="btn p" id="rf-next">${curIdx < nodes.length - 1 ? 'Save & next step →' : 'Finish & save entry ✓'}</button>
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
  pane.querySelector('#rf-prev').onclick = () => { curIdx = Math.max(0, curIdx - 1); renderRunFlow(pane, navigate); };
  pane.querySelector('#rf-next').onclick = async () => {
    const values = {};
    for (let i = 0; i < flds.length; i++) {
      const el = pane.querySelector(`#rf_${i}`);
      const val = el?.type === 'file' ? (el.files?.[0]?.name || '') : (el?.value?.trim() || '');
      if (flds[i].required && !val) return toast(`Please fill "${flds[i].label}".`, true);
      values[flds[i].key] = val;
    }
    const qrEl = pane.querySelector('#rf-qr');
    if (qrEl && qrEl.value.trim()) values._qr = qrEl.value.trim();

    entries[curIdx] = {
      nodeId: node.id,
      label: node.label,
      values,
      completedBy: state.data.user.fullName,
      completedAt: new Date().toISOString(),
    };

    if (curIdx < nodes.length - 1) {
      curIdx++;
      toast(`Saved "${node.label}" — moving to step ${curIdx + 1}.`);
      renderRunFlow(pane, navigate);
      return;
    }

    try {
      const saved = await api('/api/flows/runs', {
        method: 'POST',
        body: { flowVersionId: flow.id, status: 'COMPLETED', currentStepIdx: nodes.length - 1, entries },
      });
      toast(`Completed! Entry saved as ${saved.id}`);
      curIdx = 0;
      entries = [];
      renderRunFlow(pane, navigate);
    } catch (e) { toast(e.message, true); }
  };

  renderDataTable('rf-runs', {
    rows: [...thisRuns].reverse(),
    emptyText: 'No completed entries yet. Fill the steps above to save your first entry.',
    columns: [
      { key: 'id', label: 'Entry ID', render: (r) => `<code>${esc(r.id)}</code>` },
      { key: 'status', label: 'Status', render: (r) => `<span class="tg ok">${esc(r.status)}</span>` },
      { key: 'entries', label: 'Steps filled', align: 'r', render: (r) => r.entries.length },
      { key: 'createdAt', label: 'Saved at', render: (r) => esc(r.createdAt.slice(0, 16).replace('T', ' ')) },
    ],
  });
}
