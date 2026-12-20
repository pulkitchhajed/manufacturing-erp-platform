import { api, reloadBootstrap } from '../api.js';
import { esc, toast } from '../components/ui.js';

let step = 1;
const wiz = { legalName: '', whatWeMake: '', gstin: '', template: 'Hybrid In-House + Job Work', negPolicy: 'BLOCK', dualUom: true };

export function renderSetup(pane, navigate) {
  const stepHtml = {
    1: `<h3>Step 1 of 4 — Company Details</h3>
        <div><label>Legal Name (auto-generates unique company_code)</label><input id="w-name" value="${esc(wiz.legalName)}" placeholder="e.g., Apex Metal Works Pvt Ltd"/></div>
        <div><label>What do you make?</label><input id="w-make" value="${esc(wiz.whatWeMake)}" placeholder="e.g., Sheet metal enclosures"/></div>
        <div><label>GSTIN (optional at setup)</label><input id="w-gst" value="${esc(wiz.gstin)}" placeholder="23ABCDE1234F1Z5"/></div>`,
    2: `<h3>Step 2 of 4 — Pick Starting Flow Template</h3>
        <div class="g c2">${['Discrete + BOM', 'Hybrid In-House + Job Work', 'Batch/Process + Expiry', 'Trading & Light Assembly', 'Job Work Service Provider'].map((t) =>
          `<button class="btn ${wiz.template === t ? 'p' : ''}" data-tpl="${esc(t)}">${esc(t)}</button>`).join('')}</div>`,
    3: `<h3>Step 3 of 4 — Policies &amp; Universal UoM</h3>
        <div><label>Negative Stock Policy</label><select id="w-neg"><option value="BLOCK" ${wiz.negPolicy==='BLOCK'?'selected':''}>Block (default)</option><option value="WARN_AND_ALLOW" ${wiz.negPolicy==='WARN_AND_ALLOW'?'selected':''}>Warn &amp; Allow (audit-logged)</option></select></div>
        <label><input type="checkbox" id="w-dual" ${wiz.dualUom ? 'checked' : ''} /> Enable Dual-UoM / Catch-Weight (e.g., kg ↔ sheets)</label>
        <p class="sm mu">Logo upload (sanitized SVG/PNG) &amp; Bin QR codes are ready right after creation in Settings.</p>`,
    4: `<h3>Step 4 of 4 — Review &amp; Launch Legal Entity</h3>
        <p class="sm"><b>Company:</b> ${esc(wiz.legalName) || '(enter in Step 1)'}<br/><b>Template:</b> ${esc(wiz.template)}<br/><b>Negative Stock:</b> ${esc(wiz.negPolicy)} · <b>Dual-UoM:</b> ${wiz.dualUom ? 'Yes' : 'No'}</p>
        <button class="btn p" id="w-finish">Create Legal Entity &amp; Open Home</button>`,
  }[step];

  pane.innerHTML = `
    <div class="hd"><div><h1>4-Step Setup Wizard</h1><p class="mu">Create a new legal entity (multi-entity supported from Day 1)</p></div></div>
    <div class="pn g" style="max-width:640px">
      ${stepHtml}
      <div class="between" style="border-top:1px solid var(--line);padding-top:14px">
        <button class="btn" id="w-prev" ${step === 1 ? 'disabled' : ''}>← Back</button>
        <span class="sm mu">Step ${step} / 4</span>
        ${step < 4 ? '<button class="btn p" id="w-next">Continue →</button>' : '<span></span>'}
      </div>
    </div>`;

  pane.querySelectorAll('[data-tpl]').forEach((b) => { b.onclick = () => { wiz.template = b.dataset.tpl; renderSetup(pane, navigate); }; });
  pane.querySelector('#w-prev').onclick = () => { step = Math.max(1, step - 1); renderSetup(pane, navigate); };
  const next = pane.querySelector('#w-next');
  if (next) next.onclick = () => {
    if (step === 1) {
      wiz.legalName = pane.querySelector('#w-name').value.trim();
      wiz.whatWeMake = pane.querySelector('#w-make').value.trim();
      wiz.gstin = pane.querySelector('#w-gst').value.trim();
    }
    if (step === 3) {
      wiz.negPolicy = pane.querySelector('#w-neg').value;
      wiz.dualUom = pane.querySelector('#w-dual').checked;
    }
    step = Math.min(4, step + 1);
    renderSetup(pane, navigate);
  };
  const fin = pane.querySelector('#w-finish');
  if (fin) fin.onclick = async () => {
    try {
      if (!wiz.legalName) return toast('Enter a legal company name in Step 1.', true);
      const created = await api('/api/companies', { method: 'POST', body: { legalName: wiz.legalName, whatWeMake: wiz.whatWeMake, gstin: wiz.gstin || undefined } });
      await api('/api/companies/switch', { method: 'POST', body: { companyId: created.id } });
      await api('/api/companies/profile', { method: 'PUT', body: { policies: { negativeStockPolicy: wiz.negPolicy, enableDualUom: wiz.dualUom } } });
      await reloadBootstrap();
      toast(`Created ${created.legalName} (Code: ${created.companyCode})`);
      step = 1;
      navigate('home');
    } catch (e) { toast(e.message, true); }
  };
}
