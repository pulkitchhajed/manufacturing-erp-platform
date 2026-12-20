import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCleanDatabase, createSeededDatabase, type ErpDatabase } from './api/src/db.ts';
import { createTenantApiServer } from './api/src/server.ts';
import { createAdminApiServer } from './admin-api/src/server.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = process.env['ERP_LOCAL_STATE_FILE'] ?? join(__dirname, '..', '.local-dev-state.json');

const ARRAY_KEYS: Array<keyof ErpDatabase> = [
  'tenants', 'companies', 'plants', 'locations', 'users', 'parties', 'items',
  'customUoms', 'flowVersions', 'flowRuns', 'savedReports', 'labels', 'scanProofs',
  'stockBalances', 'stageMovements', 'documents', 'jobWorkChallans', 'journals',
  'boms', 'fixedAssets', 'budgets', 'supportRequests', 'deletionRequests', 'meters',
];

function hydrateFromDisk(db: ErpDatabase): boolean {
  if (!existsSync(STATE_FILE)) return false;
  try {
    const raw = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Record<string, unknown>;
    for (const k of ARRAY_KEYS) {
      const saved = raw[k as string];
      if (Array.isArray(saved)) {
        (db[k] as unknown[]).splice(0, (db[k] as unknown[]).length, ...saved);
      }
    }
    if (Array.isArray(raw['docSeq'])) {
      db.docSeq.clear();
      for (const [k, v] of raw['docSeq'] as Array<[string, number]>) db.docSeq.set(k, v);
    }
    return true;
  } catch {
    return false;
  }
}

function persistToDisk(db: ErpDatabase): void {
  const out: Record<string, unknown> = { savedAt: new Date().toISOString() };
  for (const k of ARRAY_KEYS) out[k as string] = db[k];
  out['docSeq'] = [...db.docSeq.entries()];
  writeFileSync(STATE_FILE, JSON.stringify(out, null, 2), 'utf8');
}

/**
 * Dual-port local launcher sharing ONE database instance with automatic local
 * disk persistence (.local-dev-state.json, git-ignored) so server restarts
 * NEVER wipe your login credentials, companies, flows, or test data!
 */
const useDemo = process.env['ERP_DEMO_SEED'] === 'true';
const db = useDemo ? createSeededDatabase() : createCleanDatabase();
const loaded = !useDemo && hydrateFromDisk(db);

// Save automatically every 5s when running locally so restarts keep all logins & data
const timer = !useDemo ? setInterval(() => {
  try { persistToDisk(db); } catch { /* ignore transient write error */ }
}, 5000) : null;

const tenantPort = Number(process.env['PORT'] ?? 4000);
const adminPort = Number(process.env['ADMIN_PORT'] ?? 4100);

const { server: tenantServer } = createTenantApiServer(db);
const { server: adminServer } = createAdminApiServer(db);

tenantServer.listen(tenantPort, () => {
  console.log(JSON.stringify({ level: 'info', service: 'tenant-api', port: tenantPort, demoSeed: useDemo, restoredFromDisk: loaded }));
});
adminServer.listen(adminPort, () => {
  console.log(JSON.stringify({ level: 'info', service: 'super-admin-api', port: adminPort, demoSeed: useDemo, restoredFromDisk: loaded }));
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (timer) clearInterval(timer);
    if (!useDemo) {
      try { persistToDisk(db); } catch { /* ignore */ }
    }
    tenantServer.close();
    adminServer.close(() => process.exit(0));
  });
}
