import { createCleanDatabase, createSeededDatabase } from './api/src/db.ts';
import { createTenantApiServer } from './api/src/server.ts';
import { createAdminApiServer } from './admin-api/src/server.ts';

/**
 * Dual-port local launcher sharing ONE database instance so a Tenant + Owner
 * provisioned in Super Admin (:4100) can sign in immediately on Tenant ERP (:4000).
 * Defaults to a CLEAN database (ZERO demo data). Set ERP_DEMO_SEED=true for demo data.
 */
const useDemo = process.env['ERP_DEMO_SEED'] === 'true';
const db = useDemo ? createSeededDatabase() : createCleanDatabase();

const tenantPort = Number(process.env['PORT'] ?? 4000);
const adminPort = Number(process.env['ADMIN_PORT'] ?? 4100);

const { server: tenantServer } = createTenantApiServer(db);
const { server: adminServer } = createAdminApiServer(db);

tenantServer.listen(tenantPort, () => {
  console.log(JSON.stringify({ level: 'info', service: 'tenant-api', port: tenantPort, demoSeed: useDemo }));
});
adminServer.listen(adminPort, () => {
  console.log(JSON.stringify({ level: 'info', service: 'super-admin-api', port: adminPort, demoSeed: useDemo }));
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    tenantServer.close();
    adminServer.close(() => process.exit(0));
  });
}
