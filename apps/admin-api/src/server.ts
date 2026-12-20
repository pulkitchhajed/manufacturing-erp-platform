import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, verifyPassword } from '../../../packages/platform-core/src/index.ts';
import { buildTotpUri, generateTotpSecret, verifyTotpCode } from '../../../packages/platform-core/src/totp.ts';
import { generateCompanyCode } from '../../../packages/shared-types/src/index.ts';
import {
  calculateSaasQuote,
  type CompanyUsageSnapshot,
  type SaasPlanConfig,
  type UnitCostAssumptions,
} from '../../../packages/saas-pricing-engine/src/index.ts';
import { createCleanDatabase, createSeededDatabase, type ErpDatabase } from '../../api/src/db.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADMIN_WEB_DIR = join(__dirname, '..', '..', 'admin-web');
const IS_PROD = process.env['NODE_ENV'] === 'production';
const MAX_BODY_BYTES = 1024 * 1024;
const adminRateBuckets = new Map<string, number[]>();

function checkAdminRate(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (adminRateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) return false;
  hits.push(now);
  adminRateBuckets.set(key, hits);
  return true;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const ch of req) {
    const buf = ch as Buffer;
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const allowedOrigin = process.env['ADMIN_ALLOWED_ORIGIN'] || (IS_PROD ? '' : 'http://localhost:4100');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; object-src 'none'",
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    ...extra,
  };
  if (allowedOrigin) headers['Access-Control-Allow-Origin'] = allowedOrigin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function serveAdminAsset(res: http.ServerResponse, reqPath: string): boolean {
  const safeRel = reqPath.replace(/^\/+/, '');
  if (safeRel.includes('..')) return false;
  const fullPath = join(ADMIN_WEB_DIR, safeRel);
  if (!fullPath.startsWith(ADMIN_WEB_DIR) || !existsSync(fullPath)) return false;
  const ext = fullPath.split('.').pop()?.toLowerCase();
  const mime = ext === 'js' ? 'application/javascript; charset=utf-8' : ext === 'css' ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8';
  res.writeHead(200, { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  res.end(readFileSync(fullPath));
  return true;
}

/**
 * STRICTLY ISOLATED Super Admin Control Plane API (port 4100).
 * - Separate identity pool (platform_admins)
 * - Separate cookie/session store (adminSessions)
 * - Zero access to tenant ERP data without Tenant Owner consent!
 * - Houses the SaaS Plan & Unit-Economics Pricing Calculator!
 */
export function createAdminApiServer(db: ErpDatabase = process.env['ERP_DEMO_SEED'] === 'true' ? createSeededDatabase() : createCleanDatabase()) {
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
        if (serveAdminAsset(res, 'index.html')) return;
      }
      if (req.method === 'GET' && path.startsWith('/src/')) {
        if (serveAdminAsset(res, path)) return;
      }
      if (req.method === 'GET' && path === '/health') {
        sendJson(res, 200, { status: 'ok', service: 'super-admin-control-plane' });
        return;
      }

      if (req.method === 'POST' && path === '/admin/auth/login') {
        const ip = req.socket.remoteAddress ?? 'unknown';
        if (!checkAdminRate(`admin-login:${ip}`, 15, 60_000)) {
          sendJson(res, 429, { error: 'RATE_LIMITED' });
          return;
        }
        const allowlist = (process.env['ADMIN_IP_ALLOWLIST'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        if (allowlist.length > 0 && !allowlist.includes(ip)) {
          sendJson(res, 403, { error: 'IP_NOT_ALLOWED' });
          return;
        }
        const body = await readJson(req);
        const email = String(body['email'] ?? '').trim().toLowerCase();
        const admin = db.platformAdmins.find((a) => a.email === email && a.isActive);
        if (!admin || !verifyPassword(String(body['password'] ?? ''), admin.passwordHash)) {
          sendJson(res, 401, { error: 'INVALID_ADMIN_CREDENTIALS' });
          return;
        }
        if (admin.mfaEnabled && admin.mfaSecret) {
          const totp = String(body['totpCode'] ?? '');
          if (!verifyTotpCode(admin.mfaSecret, totp)) {
            sendJson(res, 401, { error: 'MFA_CODE_REQUIRED_OR_INVALID' });
            return;
          }
        }
        const sess = db.adminSessions.create({
          userId: admin.id,
          tenantId: 'PLATFORM',
          activeCompanyId: 'PLATFORM',
          allowedCompanyIds: [],
          scopeType: 'TENANT_OWNER',
          clientType: 'WEB',
          ip,
          ttlMinutes: 30,
        });
        const cookieFlags = `HttpOnly; SameSite=Strict; Path=/${IS_PROD ? '; Secure' : ''}`;
        sendJson(
          res,
          200,
          { token: sess.rawToken, admin: { id: admin.id, email: admin.email, fullName: admin.fullName } },
          { 'Set-Cookie': `erp_admin_sess=${encodeURIComponent(sess.rawToken)}; ${cookieFlags}` },
        );
        return;
      }

      // Authenticate Super Admin token (Bearer OR HttpOnly erp_admin_sess cookie)
      const authHeader = req.headers['authorization'];
      const cookies = parseCookies(req.headers['cookie']);
      const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookies['erp_admin_sess'];
      const adminSess = rawToken ? db.adminSessions.authenticate(rawToken) : null;
      if (!adminSess) {
        sendJson(res, 401, { error: 'ADMIN_UNAUTHORIZED' });
        return;
      }

      // Real RFC 6238 TOTP MFA Enrollment & Enable for Super Admin
      if (req.method === 'POST' && path === '/admin/mfa/enroll') {
        const admin = db.platformAdmins.find((a) => a.id === adminSess.userId);
        if (!admin) { sendJson(res, 404, { error: 'ADMIN_NOT_FOUND' }); return; }
        const secret = generateTotpSecret();
        admin.mfaSecret = secret;
        admin.mfaEnabled = false;
        sendJson(res, 200, { secret, otpauthUri: buildTotpUri(secret, admin.email) });
        return;
      }
      if (req.method === 'POST' && path === '/admin/mfa/enable') {
        const admin = db.platformAdmins.find((a) => a.id === adminSess.userId);
        const body = await readJson(req);
        if (!admin || !admin.mfaSecret || !verifyTotpCode(admin.mfaSecret, String(body['totpCode'] ?? ''))) {
          sendJson(res, 400, { error: 'INVALID_TOTP_CODE' });
          return;
        }
        admin.mfaEnabled = true;
        sendJson(res, 200, { mfaEnabled: true });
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
        const idx = db.saasPlans.findIndex((p) => p.planCode === plan.planCode);
        if (idx >= 0) db.saasPlans[idx] = plan;
        else db.saasPlans.push(plan);
        sendJson(res, 201, plan);
        return;
      }

      // Create new Tenant + First Company + Tenant Owner credentials (SA-10!)
      if (req.method === 'POST' && path === '/admin/tenants') {
        const body = await readJson(req);
        const legalName = String(body['legalName'] ?? '').trim();
        const ownerEmail = String(body['ownerEmail'] ?? '').trim().toLowerCase();
        const ownerName = String(body['ownerName'] ?? '').trim();
        const ownerPassword = String(body['ownerPassword'] ?? '');
        if (!legalName || !ownerEmail || !ownerName || ownerPassword.length < 8) {
          sendJson(res, 400, { error: 'INVALID_TENANT_INPUT', message: 'legalName, ownerEmail, ownerName, and 8+ char ownerPassword required.' });
          return;
        }
        if (db.users.some((u) => u.email === ownerEmail && u.status !== 'REMOVED')) {
          sendJson(res, 409, { error: 'DUPLICATE_OWNER_EMAIL', message: 'Owner email is already registered.' });
          return;
        }
        const tenantId = randomUUID();
        const companyId = randomUUID();
        const companyCode = generateCompanyCode(legalName, new Set(db.companies.map((c) => c.companyCode)));
        db.tenants.push({ id: tenantId, name: legalName, status: 'ACTIVE', createdAt: new Date().toISOString() });
        db.companies.push({
          id: companyId, tenantId, companyCode, legalName, displayName: legalName, whatWeMake: String(body['whatWeMake'] ?? ''),
          gstin: body['gstin'] ? String(body['gstin']) : null, fyStartMonth: 4, address: '', bankDetails: '',
          policies: {
            negativeStockPolicy: 'BLOCK', enableDualUom: false, freightAllocationBasis: 'VALUE',
            freightAllocateOver: 'RECEIVED_QTY', tdsTimingPolicy: 'CREDIT_OR_PAYMENT_EARLIER',
            scrapValuationMode: 'NRV_REDUCE_WIP', qrMandatoryAlways: true, allowSupervisorQrOverride: true,
          },
          status: 'ACTIVE', createdAt: new Date().toISOString(),
        });
        const plantId = randomUUID();
        db.plants.push({ id: plantId, tenantId, companyId, code: 'P1', name: 'Main Plant' });
        db.ensureVirtualLocations(tenantId, companyId, plantId);
        const ownerId = randomUUID();
        db.users.push({
          id: ownerId, tenantId, primaryCompanyId: companyId, scopeType: 'TENANT_OWNER',
          email: ownerEmail, fullName: ownerName, passwordHash: hashPassword(ownerPassword),
          roleName: 'Tenant Owner', allowedCompanyIds: [companyId], plantIds: [], warehouseIds: [],
          actions: { '*': ['VIEW', 'CREATE', 'EDIT', 'SUBMIT', 'APPROVE', 'CANCEL', 'AMEND', 'EXPORT', 'PRINT', 'SHARE', 'QR_OVERRIDE'] },
          hiddenFields: [], status: 'ACTIVE', failedLoginCount: 0, createdAt: new Date().toISOString(),
        });
        db.bumpMeter(companyId, tenantId, 'documentsCount', 0);
        sendJson(res, 201, { tenantId, companyId, companyCode, ownerId, ownerEmail });
        return;
      }

      // Suspend / Activate company (SA-06)
      if (req.method === 'POST' && path.startsWith('/admin/companies/') && path.endsWith('/status')) {
        const cid = path.split('/')[3]!;
        const body = await readJson(req);
        const company = db.companies.find((c) => c.id === cid);
        if (!company) {
          sendJson(res, 404, { error: 'COMPANY_NOT_FOUND' });
          return;
        }
        const st = body['status'] === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
        company.status = st;
        sendJson(res, 200, { companyId: cid, status: st });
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
      const msg = (err as Error).message;
      if (msg === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      console.error(JSON.stringify({ level: 'error', service: 'super-admin-api', path, msg }));
      sendJson(res, 500, { error: 'INTERNAL_ERROR', message: IS_PROD ? 'An unexpected error occurred.' : msg });
    }
  });

  return { server, db };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env['ADMIN_PORT'] ?? 4100);
  const { server } = createAdminApiServer();
  server.listen(port, () => {
    console.log(JSON.stringify({ level: 'info', service: 'super-admin-api', port, env: process.env['NODE_ENV'] ?? 'development' }));
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
}
