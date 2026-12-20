import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPassword } from '../../../packages/platform-core/src/index.ts';
import {
  calculateSaasQuote,
  type CompanyUsageSnapshot,
  type SaasPlanConfig,
  type UnitCostAssumptions,
} from '../../../packages/saas-pricing-engine/src/index.ts';
import { createSeededDatabase, type ErpDatabase } from '../../api/src/db.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADMIN_WEB_DIR = join(__dirname, '..', '..', 'admin-web');

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    ...extra,
  });
  res.end(JSON.stringify(body));
}

/**
 * STRICTLY ISOLATED Super Admin Control Plane API (port 4100).
 * - Separate identity pool (platform_admins)
 * - Separate cookie/session store (adminSessions)
 * - Zero access to tenant ERP data without Tenant Owner consent!
 * - Houses the SaaS Plan & Unit-Economics Pricing Calculator!
 */
export function createAdminApiServer(db: ErpDatabase = createSeededDatabase()) {
  const defaultCosts: UnitCostAssumptions = {
    infraCostPerCompanyInr: 120,
    storageCostPerGbInr: 2.5,
    gspCostPerCallInr: 0.4,
    pdfCostPerRenderInr: 0.05,
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, null);
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    try {
      if (req.method === 'GET' && (path === '/' || path === '/admin')) {
        const htmlPath = join(ADMIN_WEB_DIR, 'index.html');
        if (existsSync(htmlPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(readFileSync(htmlPath, 'utf8'));
          return;
        }
      }
      if (req.method === 'GET' && path === '/health') {
        sendJson(res, 200, { status: 'ok', service: 'super-admin-control-plane' });
        return;
      }

      if (req.method === 'POST' && path === '/admin/auth/login') {
        const body = await readJson(req);
        const email = String(body['email'] ?? '').trim().toLowerCase();
        const admin = db.platformAdmins.find((a) => a.email === email && a.isActive);
        if (!admin || !verifyPassword(String(body['password'] ?? ''), admin.passwordHash)) {
          sendJson(res, 401, { error: 'INVALID_ADMIN_CREDENTIALS' });
          return;
        }
        const sess = db.adminSessions.create({
          userId: admin.id,
          tenantId: 'PLATFORM',
          activeCompanyId: 'PLATFORM',
          allowedCompanyIds: [],
          scopeType: 'TENANT_OWNER',
          clientType: 'WEB',
          ttlMinutes: 30,
        });
        sendJson(
          res,
          200,
          { token: sess.rawToken, admin: { id: admin.id, email: admin.email, fullName: admin.fullName } },
          { 'Set-Cookie': `erp_admin_sess=${encodeURIComponent(sess.rawToken)}; HttpOnly; SameSite=Strict; Path=/` },
        );
        return;
      }

      // Authenticate Super Admin token
      const authHeader = req.headers['authorization'];
      const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
      const adminSess = rawToken ? db.adminSessions.authenticate(rawToken) : null;
      if (!adminSess) {
        sendJson(res, 401, { error: 'ADMIN_UNAUTHORIZED' });
        return;
      }

      // Customer & per-company usage metering overview (NO business rows exposed!)
      if (req.method === 'GET' && path === '/admin/overview') {
        const companies = db.companies.map((c) => {
          const meter = db.meters.find((m) => m.companyId === c.id);
          const usage: CompanyUsageSnapshot = {
            activeUsers: meter?.activeUsers ?? 0,
            storageGb: meter?.storageGb ?? 0,
            documentsPerMonth: meter?.documentsCount ?? 0,
            gspCallsPerMonth: meter?.gspApiCalls ?? 0,
            pdfRendersPerMonth: meter?.pdfRendersCount ?? 0,
          };
          const plan = db.saasPlans.find((p) => p.planCode === (meter?.planCode ?? 'FREE_LAUNCH')) ?? db.saasPlans[0]!;
          const economics = calculateSaasQuote(plan, usage, defaultCosts);
          return {
            companyId: c.id,
            companyCode: c.companyCode,
            legalName: c.legalName,
            status: c.status,
            planCode: plan.planCode,
            usage,
            estimatedMonthlyCostInr: economics.estimatedPlatformCostInr,
          };
        });
        sendJson(res, 200, {
          tenantsCount: db.tenants.length,
          companies,
          plans: db.saasPlans,
          supportRequests: db.supportRequests,
          deletionRequests: db.deletionRequests,
        });
        return;
      }

      // Standalone SaaS Pricing & Unit-Economics Calculator!
      if (req.method === 'POST' && path === '/admin/pricing/simulate') {
        const body = await readJson(req);
        const plan = body['plan'] as SaasPlanConfig;
        const usage = body['usage'] as CompanyUsageSnapshot;
        const costs = (body['costs'] as UnitCostAssumptions) ?? defaultCosts;
        const quote = calculateSaasQuote(plan, usage, costs, {
          addonFeeInr: Number(body['addonFeeInr'] ?? 0),
          couponDiscountPct: Number(body['couponDiscountPct'] ?? 0),
        });
        sendJson(res, 200, quote);
        return;
      }

      // Save new SaaS Plan config (no redeploy needed!)
      if (req.method === 'POST' && path === '/admin/plans') {
        const body = await readJson(req);
        const plan = body as unknown as SaasPlanConfig;
        db.saasPlans.push(plan);
        sendJson(res, 201, plan);
        return;
      }

      // Consent-gated Support Access Request (cannot access data until Tenant Owner approves!)
      if (req.method === 'POST' && path === '/admin/support-requests') {
        const body = await readJson(req);
        const companyId = String(body['companyId'] ?? '');
        const company = db.companies.find((c) => c.id === companyId);
        if (!company) {
          sendJson(res, 404, { error: 'COMPANY_NOT_FOUND' });
          return;
        }
        const rec = {
          id: randomUUID(),
          tenantId: company.tenantId,
          companyId,
          adminId: adminSess.userId,
          ticketRef: String(body['ticketRef'] ?? 'TICKET-001'),
          reason: String(body['reason'] ?? 'Customer support troubleshooting'),
          requestedMinutes: Math.min(120, Math.max(15, Number(body['requestedMinutes'] ?? 60))),
          status: 'PENDING' as const,
          createdAt: new Date().toISOString(),
        };
        db.supportRequests.push(rec);
        sendJson(res, 201, rec);
        return;
      }

      // Request Deletion — ALWAYS awaits Tenant Owner approval (Q36!)
      if (req.method === 'POST' && path === '/admin/deletion-requests') {
        const body = await readJson(req);
        const companyId = String(body['companyId'] ?? '');
        const company = db.companies.find((c) => c.id === companyId);
        if (!company) {
          sendJson(res, 404, { error: 'COMPANY_NOT_FOUND' });
          return;
        }
        const rec = {
          id: randomUUID(),
          tenantId: company.tenantId,
          companyId,
          requestedByAdminId: adminSess.userId,
          reason: String(body['reason'] ?? 'Requested deletion'),
          status: 'AWAITING_OWNER_APPROVAL' as const,
          createdAt: new Date().toISOString(),
        };
        db.deletionRequests.push(rec);
        sendJson(res, 201, rec);
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND', path });
    } catch (err) {
      sendJson(res, 500, { error: 'INTERNAL_ERROR', message: (err as Error).message });
    }
  });

  return { server, db };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env['ADMIN_PORT'] ?? 4100);
  const { server } = createAdminApiServer();
  server.listen(port, () => {
    console.log(`Isolated Super Admin API running at http://localhost:${port}`);
  });
}
