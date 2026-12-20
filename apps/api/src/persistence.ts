import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildRlsSetLocalStatements } from '../../../packages/platform-core/src/index.ts';
import type { ErpDatabase } from './db.ts';

/**
 * Typed PostgreSQL Dual-RLS Repository Adapter contract.
 * Ready to bind directly to `pg` Pool once Docker / RDS Postgres 16 is live.
 */
export interface PgQueryClient {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

export async function runInTenantTransaction<T>(
  client: PgQueryClient,
  ctx: { tenantId: string; activeCompanyId: string; allowedCompanyIds: string[] },
  work: (tx: PgQueryClient) => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    for (const stmt of buildRlsSetLocalStatements(ctx)) {
      await client.query(stmt);
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/**
 * Lightweight local JSON snapshot persistence (zero-Docker mode).
 * Persists mutable ERP records across restarts when ERP_STATE_FILE is set.
 */
export function saveLocalSnapshot(db: ErpDatabase, filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = {
    savedAt: new Date().toISOString(),
    counts: {
      companies: db.companies.length,
      users: db.users.length,
      documents: db.documents.length,
      journals: db.journals.length,
      labels: db.labels.length,
      jobWorkChallans: db.jobWorkChallans.length,
      fixedAssets: db.fixedAssets.length,
      budgets: db.budgets.length,
    },
    documents: db.documents,
    journals: db.journals,
    labels: db.labels,
    jobWorkChallans: db.jobWorkChallans,
    fixedAssets: db.fixedAssets,
    budgets: db.budgets,
  };
  writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
}

export function loadLocalSnapshotSummary(filePath: string): { exists: boolean; savedAt?: string; counts?: Record<string, number> } {
  if (!existsSync(filePath)) return { exists: false };
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { savedAt?: string; counts?: Record<string, number> };
  return { exists: true, savedAt: parsed.savedAt, counts: parsed.counts };
}
