import { state, api, setToken, reloadBootstrap, flushRetryQueue } from './api.js';
import { esc, toast } from './components/ui.js';
import { renderLogin } from './pages/auth.js';
import { renderSetup } from './pages/setup.js';
import { renderHome } from './pages/home.js';
import { renderFlowDesigner } from './pages/flow-designer.js';
import { renderMasters } from './pages/masters.js';
import { renderBuying } from './pages/buying.js';
import { renderStock } from './pages/stock.js';
import { renderJobWork } from './pages/job-work.js';
import { renderSelling } from './pages/selling.js';
import { renderMoney } from './pages/money.js';
import { renderDepth } from './pages/depth.js';
import { renderReports } from './pages/reports.js';
import { renderTeam } from './pages/team.js';
import { renderSettings } from './pages/settings.js';

const ROUTES = {
  home: renderHome, setup: renderSetup, flow: renderFlowDesigner, masters: renderMasters,
  buying: renderBuying, stock: renderStock, jobwork: renderJobWork, selling: renderSelling,
  money: renderMoney, depth: renderDepth, reports: renderReports, team: renderTeam, settings: renderSettings,
};

function currentTab() {
  const h = (location.hash || '#/home').replace(/^#\/?/, '').split('?')[0];
  return ROUTES[h] ? h : 'home';
}

function navigate(tab) {
  location.hash = `#/${tab}`;
  renderApp();
}

function renderApp() {
  const root = document.getElementById('root');
  if (!state.data) {
    renderLogin(root, () => navigate('home'));
    return;
  }
  const active = state.data.companies.find((c) => c.id === state.data.activeCompanyId) || state.data.companies[0];
  const tab = currentTab();
  root.innerHTML = `
    <div class="app">
      <aside class="sb">
        <div class="sb-brand">
          <b>${esc(active.displayName)}</b>
          <div class="sm mu">Code: ${esc(active.companyCode)}</div>
          <select id="co-sw">${state.data.companies.map((c) => `<option value="${c.id}" ${c.id === state.data.activeCompanyId ? 'selected' : ''}>${esc(c.legalName)}</option>`).join('')}</select>
        </div>
        <a data-nav="home" class="${tab==='home'?'on':''}">Home</a>
        <a data-nav="flow" class="fd ${tab==='flow'?'on':''}">Flow Designer (DAG)</a>
        <div class="sb-group">Operations</div>
        <a data-nav="masters" class="${tab==='masters'?'on':''}">Masters &amp; UoM</a>
        <a data-nav="buying" class="${tab==='buying'?'on':''}">Buying &amp; QR Gate</a>
        <a data-nav="stock" class="${tab==='stock'?'on':''}">Stock &amp; Traceability</a>
        <a data-nav="jobwork" class="${tab==='jobwork'?'on':''}">Outside / Job Work</a>
        <a data-nav="selling" class="${tab==='selling'?'on':''}">Production &amp; Sales</a>
        <div class="sb-group">Finance &amp; Builders</div>
        <a data-nav="money" class="${tab==='money'?'on':''}">Money &amp; Statements</a>
        <a data-nav="depth" class="${tab==='depth'?'on':''}">Assets, Budgets &amp; Bank</a>
        <a data-nav="reports" class="${tab==='reports'?'on':''}">PDF &amp; Tally Import</a>
        <div class="sb-group">Admin</div>
        <a data-nav="setup" class="${tab==='setup'?'on':''}">+ Setup Wizard</a>
        <a data-nav="team" class="${tab==='team'?'on':''}">Team &amp; Sessions</a>
        <a data-nav="settings" class="${tab==='settings'?'on':''}">Policies, Backup &amp; Audit</a>
        <div class="sp"></div>
        <div class="sm mu" style="padding:8px 10px">${esc(state.data.user.fullName)}<br/>${esc(state.data.user.roleName)}</div>
        <a id="logout-btn">Sign out</a>
      </aside>
      <main class="mn" id="pane"></main>
    </div>`;

  root.querySelector('#co-sw').onchange = async (e) => {
    await api('/api/companies/switch', { method: 'POST', body: { companyId: e.target.value } });
    await reloadBootstrap();
    state.draftFlow = state.data.flows?.[0] ? structuredClone(state.data.flows[0].graph) : null;
    toast('Switched legal entity.');
    renderApp();
  };
  root.querySelectorAll('[data-nav]').forEach((a) => { a.onclick = () => navigate(a.dataset.nav); });
  root.querySelector('#logout-btn').onclick = async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken(''); state.data = null; renderApp();
  };

  ROUTES[tab](root.querySelector('#pane'), navigate);
}

window.addEventListener('hashchange', () => { if (state.data) renderApp(); });
window.addEventListener('online', async () => {
  const n = await flushRetryQueue();
  if (n > 0) toast(`Reconnected! Flushed ${n} queued action(s).`);
});

(async () => {
  if (state.token) {
    try { await reloadBootstrap(); } catch { setToken(''); }
  }
  renderApp();
})();
