import { state, api, setToken, reloadBootstrap, flushRetryQueue } from './api.js';
import { esc, toast } from './components/ui.js';
import { renderLogin } from './pages/auth.js';
import { renderSetup } from './pages/setup.js';
import { renderHome } from './pages/home.js';
import { renderFlowDesigner, DEFAULT_MENU } from './pages/flow-designer.js';
import { renderRunFlow } from './pages/run-flow.js';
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
  home: renderHome, setup: renderSetup, flow: renderFlowDesigner, 'run-flow': renderRunFlow, masters: renderMasters,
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

let showMoreMenu = false;

function renderApp() {
  const root = document.getElementById('root');
  if (!state.data) {
    renderLogin(root, () => navigate('home'));
    return;
  }
  const active = state.data.companies.find((c) => c.id === state.data.activeCompanyId) || state.data.companies[0];
  const tab = currentTab();
  const savedMenu = active?.policies?.menuConfig;
  const hasCustom = Array.isArray(savedMenu) && savedMenu.length > 0;
  const menuList = hasCustom
    ? [...savedMenu, ...DEFAULT_MENU.filter((d) => !savedMenu.some((s) => s.key === d.key))]
    : DEFAULT_MENU;
  const coreKeys = new Set(DEFAULT_MENU.filter((m) => m.group === 'core').map((m) => m.key));
  const coreLinks = menuList
    .filter((m) => m.visible && ROUTES[m.key] && (hasCustom || coreKeys.has(m.key)))
    .map((m) => `<a data-nav="${m.key}" class="${m.key === 'flow' ? 'fd ' : ''}${tab === m.key ? 'on' : ''}">${esc(m.label)}</a>`)
    .join('');
  const moreLinks = hasCustom ? '' : menuList
    .filter((m) => m.visible && ROUTES[m.key] && !coreKeys.has(m.key))
    .map((m) => `<a data-nav="${m.key}" class="${tab === m.key ? 'on' : ''}">${esc(m.label)}</a>`)
    .join('');

  const liveFlows = (state.data.flows || []).filter((fl) => fl.status === 'LIVE');
  const myFlowLinks = liveFlows.length
    ? `<div class="sb-group">My live flows</div>` + liveFlows.map((fl) => {
        const activeRun = tab === 'run-flow' && location.hash.includes(fl.id);
        return `<a data-runflow="${fl.id}" class="${activeRun ? 'on' : ''}">▶ ${esc(fl.name)}</a>`;
      }).join('')
    : '';

  root.innerHTML = `
    <div class="app">
      <aside class="sb">
        <div class="sb-brand">
          <b>${esc(active.displayName)}</b>
          <div class="sm mu">Code: ${esc(active.companyCode)}</div>
          <select id="co-sw">${state.data.companies.map((c) => `<option value="${c.id}" ${c.id === state.data.activeCompanyId ? 'selected' : ''}>${esc(c.legalName)}</option>`).join('')}</select>
        </div>
        ${coreLinks}
        ${myFlowLinks}
        ${moreLinks ? `<button class="sb-more" id="more-tog">${showMoreMenu ? 'Less tools ▴' : 'More tools ▾'}</button>${showMoreMenu ? moreLinks : ''}` : ''}
        <div class="sp"></div>
        <div class="sm mu" style="padding:8px 10px">${esc(state.data.user.fullName)}<br/>${esc(state.data.user.roleName)}</div>
        <a id="logout-btn">Sign out</a>
      </aside>
      <main class="mn" id="pane"></main>
    </div>`;

  root.querySelectorAll('[data-runflow]').forEach((a) => {
    a.onclick = () => { location.hash = `#/run-flow?id=${a.dataset.runflow}`; renderApp(); };
  });

  const moreBtn = root.querySelector('#more-tog');
  if (moreBtn) moreBtn.onclick = () => { showMoreMenu = !showMoreMenu; renderApp(); };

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
