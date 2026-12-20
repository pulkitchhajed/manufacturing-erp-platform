let TOKEN = localStorage.getItem('erp_admin_tok') || '';

function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(msg, err = false) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.className = 'toast' + (err ? ' err' : '');
  clearTimeout(window.__at); window.__at = setTimeout(() => el.classList.add('hidden'), 4000);
}
async function aapi(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || data.error || 'Error');
  return data;
}

function renderLogin() {
  document.getElementById('root').innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
      <div class="card g" style="width:100%;max-width:410px">
        <h2>Super Admin Control Plane</h2>
        <p style="font-size:12.5px;color:#5a6070">Strictly isolated from Tenant ERP · Zero access to customer rows without Tenant Owner consent.</p>
        <div><label>Admin Email</label><input id="ad-email" placeholder="admin@erphq.in"/></div>
        <div><label>Password</label><input id="ad-pass" type="password" placeholder="Enter admin password"/></div>
        <div><label>TOTP Code (if MFA enabled)</label><input id="ad-totp" placeholder="6-digit authenticator code" maxlength="6"/></div>
        <button class="btn" id="ad-go">Sign in</button>
      </div>
    </div>`;
  document.getElementById('ad-go').onclick = async () => {
    try {
      const res = await aapi('/admin/auth/login', { method: 'POST', body: { email: document.getElementById('ad-email').value, password: document.getElementById('ad-pass').value, totpCode: document.getElementById('ad-totp').value.trim() } });
      TOKEN = res.token; localStorage.setItem('erp_admin_tok', TOKEN);
      await renderConsole();
    } catch (e) { toast(e.message, true); }
  };
}

async function renderConsole() {
  const ov = await aapi('/admin/overview');
  document.getElementById('root').innerHTML = `
    <div class="top">
      <div><b>Platform Control Plane</b> <span>· Isolated Origin · SaaS Pricing Calculator · Per-Company Metering</span></div>
      <button class="btn sec sm" id="ad-out">Sign out</button>
    </div>
    <div class="wrap">
      <div class="card g">
        <div class="between"><h3>Customers &amp; Per-Company Metering (${ov.companies.length})</h3><span class="tag">Unlimited Free Launch Active</span></div>
        <div style="overflow-x:auto"><table><thead><tr><th>Company</th><th>Code</th><th>Status</th><th>Plan</th><th class="r">Users</th><th class="r">Docs/mo</th><th class="r">GSP</th><th class="r">Est. Cost</th><th>Controls</th></tr></thead>
        <tbody>${ov.companies.map((c) => `
          <tr>
            <td>${esc(c.legalName)}</td><td><code>${esc(c.companyCode)}</code></td>
            <td><span class="tag ${c.status === 'ACTIVE' ? '' : 'er'}">${esc(c.status)}</span></td>
            <td><span class="tag">${esc(c.planCode)}</span></td>
            <td class="r">${c.usage.activeUsers}</td><td class="r">${c.usage.documentsPerMonth}</td><td class="r">${c.usage.gspCallsPerMonth}</td>
            <td class="r">₹${c.estimatedMonthlyCostInr.toFixed(2)}</td>
            <td class="row">
              <button class="btn sec sm" data-sup="${c.companyId}">Support</button>
              <button class="btn sec sm" data-tog="${c.companyId}" data-cur="${c.status}">${c.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</button>
              <button class="btn d sm" data-del="${c.companyId}">Delete</button>
            </td>
          </tr>`).join('')}</tbody></table></div>
      </div>

      <div class="g c2">
        <div class="card g"><h3>Create New Customer + Tenant Owner (SA-10)</h3>
          <div class="g c2"><div><label>Legal Name</label><input id="nt-name" placeholder="Bharat Gears Pvt Ltd"/></div><div><label>GSTIN</label><input id="nt-gst" placeholder="23ABCDE1234F1Z5"/></div></div>
          <div class="g c2"><div><label>Owner Name</label><input id="nt-oname" placeholder="Vikram Patel"/></div><div><label>Owner Email</label><input id="nt-oemail" placeholder="owner@bharatgears.in"/></div></div>
          <div><label>Owner Initial Password (8+ chars)</label><input id="nt-opwd" type="password" value="Welcome@2026"/></div>
          <button class="btn" id="nt-go">Provision Customer &amp; Owner</button>
        </div>
        <div class="card g"><h3>SaaS Plan &amp; Unit-Economics Calculator</h3>
          <div class="g c4">
            <div><label>Code</label><input id="p-code" value="GROWTH_PRO"/></div>
            <div><label>Base ₹/mo</label><input id="p-base" type="number" value="2500"/></div>
            <div><label>Ann. Disc %</label><input id="p-disc" type="number" value="10"/></div>
            <div><label>Incl. Seats</label><input id="p-seats" type="number" value="10"/></div>
            <div><label>Extra Seat ₹</label><input id="p-oseat" type="number" value="150"/></div>
            <div><label>Est. Users</label><input id="u-users" type="number" value="14"/></div>
            <div><label>Est. Docs/mo</label><input id="u-docs" type="number" value="650"/></div>
            <div><label>Est. GSP/mo</label><input id="u-gsp" type="number" value="300"/></div>
          </div>
          <div class="row"><button class="btn" id="sim-go">Simulate Margin</button><button class="btn sec" id="plan-save">Save Plan Live</button></div>
          <div id="sim-out" class="g c4"></div>
        </div>
      </div>

      <div class="card g"><h3>Consent-Gated Support &amp; Deletion Requests</h3>
        <div style="font-size:13px;color:#5a6070">
          ${[...ov.supportRequests.map((r) => `Support <b>${esc(r.ticketRef)}</b> · <span class="tag wn">${r.status}</span>`), ...ov.deletionRequests.map((r) => `Deletion <code>${r.companyId.slice(0, 8)}</code> · <span class="tag wn">${r.status}</span>`)].join('<br/>') || 'No requests yet. Customer data cannot be accessed or deleted without Tenant Owner approval.'}
        </div>
      </div>
    </div>`;

  document.getElementById('ad-out').onclick = () => { TOKEN = ''; localStorage.removeItem('erp_admin_tok'); renderLogin(); };
  document.getElementById('nt-go').onclick = async () => {
    try {
      const r = await aapi('/admin/tenants', { method: 'POST', body: {
        legalName: document.getElementById('nt-name').value, gstin: document.getElementById('nt-gst').value || undefined,
        ownerName: document.getElementById('nt-oname').value, ownerEmail: document.getElementById('nt-oemail').value, ownerPassword: document.getElementById('nt-opwd').value,
      }});
      toast(`Provisioned ${r.companyCode} for ${r.ownerEmail}`); await renderConsole();
    } catch (e) { toast(e.message, true); }
  };
  document.querySelectorAll('[data-sup]').forEach((b) => { b.onclick = async () => {
    await aapi('/admin/support-requests', { method: 'POST', body: { companyId: b.dataset.sup, ticketRef: 'SUP-' + Date.now().toString().slice(-4), reason: 'Troubleshooting requested by customer', requestedMinutes: 60 } });
    toast('Support request sent to Tenant Owner.'); await renderConsole();
  }; });
  document.querySelectorAll('[data-tog]').forEach((b) => { b.onclick = async () => {
    const next = b.dataset.cur === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await aapi(`/admin/companies/${b.dataset.tog}/status`, { method: 'POST', body: { status: next } });
    toast(`Company ${next}`); await renderConsole();
  }; });
  document.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    await aapi('/admin/deletion-requests', { method: 'POST', body: { companyId: b.dataset.del, reason: 'Offboarding request' } });
    toast('Deletion request queued — awaiting Tenant Owner approval.'); await renderConsole();
  }; });

  const getPlan = () => ({
    planCode: document.getElementById('p-code').value.trim() || 'CUSTOM', billingInterval: 'ANNUAL',
    baseFeeInr: +document.getElementById('p-base').value, annualDiscountPct: +document.getElementById('p-disc').value,
    perSeatFeeInr: 0, includedSeats: +document.getElementById('p-seats').value, includedStorageGb: 5,
    includedDocsPerMonth: 500, includedGspCallsPerMonth: 250, overagePerExtraSeatInr: +document.getElementById('p-oseat').value,
    overagePerExtraGbInr: 20, overagePerExtra100DocsInr: 50, overagePerExtra100GspInr: 60,
  });
  const runSim = async () => {
    const res = await aapi('/admin/pricing/simulate', { method: 'POST', body: { plan: getPlan(), usage: {
      activeUsers: +document.getElementById('u-users').value, storageGb: 8,
      documentsPerMonth: +document.getElementById('u-docs').value, gspCallsPerMonth: +document.getElementById('u-gsp').value, pdfRendersPerMonth: 800,
    }}});
    document.getElementById('sim-out').innerHTML = `
      <div class="kpi"><label>Taxable / Mo</label><b>₹${res.taxableAmountInr.toFixed(2)}</b></div>
      <div class="kpi"><label>Incl. 18% GST</label><b>₹${res.grandTotalInr.toFixed(2)}</b></div>
      <div class="kpi"><label>Est. Cost</label><b>₹${res.estimatedPlatformCostInr.toFixed(2)}</b></div>
      <div class="kpi"><label>Margin</label><b>${res.grossMarginPct}%</b></div>`;
  };
  document.getElementById('sim-go').onclick = runSim;
  document.getElementById('plan-save').onclick = async () => {
    await aapi('/admin/plans', { method: 'POST', body: getPlan() });
    toast('Plan saved live (no redeploy needed)!'); await renderConsole();
  };
  await runSim();
}

if (TOKEN) renderConsole().catch(() => { TOKEN = ''; localStorage.removeItem('erp_admin_tok'); renderLogin(); });
else renderLogin();
