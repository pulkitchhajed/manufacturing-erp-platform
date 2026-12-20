const RETRY_QUEUE_KEY = 'erp_retry_queue_v1';

export const state = {
  token: localStorage.getItem('erp_tok') || '',
  data: null,
  draftFlow: null,
  flowHistory: [],
  selNodeIdx: 0,
  lastGrn: null,
  lastChallan: null,
  lastInvoice: null,
};

export function setToken(tok) {
  state.token = tok;
  if (tok) localStorage.setItem('erp_tok', tok);
  else localStorage.removeItem('erp_tok');
}

export async function api(path, opts = {}) {
  try {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch {}
    document.getElementById('net-banner')?.classList.add('hidden');
    if (!res.ok) {
      throw new Error((data && (data.message || data.error)) || `HTTP ${res.status}`);
    }
    return data;
  } catch (err) {
    if (!navigator.onLine) {
      document.getElementById('net-banner')?.classList.remove('hidden');
      if (opts.method && opts.method !== 'GET') enqueueRetry(path, opts);
    }
    throw err;
  }
}

function enqueueRetry(path, opts) {
  const q = JSON.parse(localStorage.getItem(RETRY_QUEUE_KEY) || '[]');
  q.push({ path, method: opts.method, body: opts.body, queuedAt: new Date().toISOString() });
  localStorage.setItem(RETRY_QUEUE_KEY, JSON.stringify(q.slice(-25)));
}

export async function flushRetryQueue() {
  const q = JSON.parse(localStorage.getItem(RETRY_QUEUE_KEY) || '[]');
  if (q.length === 0 || !navigator.onLine) return 0;
  let flushed = 0;
  const remaining = [];
  for (const item of q) {
    try {
      await api(item.path, { method: item.method, body: item.body });
      flushed++;
    } catch {
      remaining.push(item);
    }
  }
  localStorage.setItem(RETRY_QUEUE_KEY, JSON.stringify(remaining));
  return flushed;
}

export async function reloadBootstrap() {
  state.data = await api('/api/bootstrap');
  if (!state.draftFlow && state.data.flows?.[0]) {
    state.draftFlow = structuredClone(state.data.flows[0].graph);
  }
  return state.data;
}
