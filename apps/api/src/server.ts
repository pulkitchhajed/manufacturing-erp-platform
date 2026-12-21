import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPermission, stripHiddenFields, type SessionRecord } from '../../../packages/platform-core/src/index.ts';
import type { RbacAction } from '../../../packages/shared-types/src/index.ts';
import { createCleanDatabase, createSeededDatabase, type ErpDatabase } from './db.ts';
import { ErpError, ErpService } from './erp-service.ts';
import { saveLocalSnapshot } from './persistence.ts';
import { evaluateExpr, evaluateStepRules } from '../../../packages/flow-engine/src/index.ts';
import { renderFlowRunSummaryHtml } from '../../../packages/accounting-depth/src/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = join(__dirname, '..', '..', 'web');
const IS_PROD = process.env['NODE_ENV'] === 'production';
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB JSON payload cap

// Sliding-window rate limiter (auth/reset endpoints)
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= maxRequests) return false;
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const ch of req) {
    const buf = ch as Buffer;
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new ErpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 1 MB limit.');
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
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

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  const allowedOrigin = process.env['APP_ALLOWED_ORIGIN'] || (IS_PROD ? '' : 'http://localhost:4000');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; object-src 'none'",
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Company-Id',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    ...extraHeaders,
  };
  if (allowedOrigin) headers['Access-Control-Allow-Origin'] = allowedOrigin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function serveStaticAsset(res: http.ServerResponse, baseDir: string, reqPath: string): boolean {
  const safeRel = reqPath.replace(/^\/+/, '');
  if (safeRel.includes('..')) return false;
  const fullPath = join(baseDir, safeRel);
  if (!fullPath.startsWith(baseDir) || !existsSync(fullPath)) return false;
  const ext = fullPath.split('.').pop()?.toLowerCase();
  const mime =
    ext === 'js' || ext === 'mjs' ? 'application/javascript; charset=utf-8'
    : ext === 'css' ? 'text/css; charset=utf-8'
    : ext === 'json' ? 'application/json; charset=utf-8'
    : ext === 'html' ? 'text/html; charset=utf-8'
    : ext === 'svg' ? 'image/svg+xml'
    : 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': ext === 'html' ? 'no-cache' : 'public, max-age=300',
  });
  res.end(readFileSync(fullPath));
  return true;
}

function buildOpenApiSpec() {
  return {
    openapi: '3.1.0',
    info: { title: 'Manufacturing ERP Tenant API', version: '4.0.0' },
    paths: {
      '/health': { get: { summary: 'Health check' } },
      '/api/auth/login': { post: { summary: 'Email + password login (Web cookie or Mobile JWT/refresh)' } },
      '/api/auth/forgot-password': { post: { summary: 'Self-service password reset request' } },
      '/api/auth/reset-password': { post: { summary: 'Reset password with single-use token' } },
      '/api/companies': { get: { summary: 'List accessible legal entities' }, post: { summary: 'Create company with auto company_code' } },
      '/api/companies/switch': { post: { summary: 'Switch active company context' } },
      '/api/companies/logo-svg': { post: { summary: 'Upload sanitized SVG logo (XSS/SSRF protected)' } },
      '/api/uoms': { get: { summary: 'List 29 pre-seeded + custom UoMs' } },
      '/api/items': { get: { summary: 'List items (field-masked per role)' } },
      '/api/parties': { get: { summary: 'List suppliers, customers, job workers, transporters' } },
      '/api/flows': { get: { summary: 'List DAG flow versions' } },
      '/api/flows/publish': { post: { summary: 'Validate & publish immutable DAG flow version' } },
      '/api/flows/simulate': { post: { summary: 'Sandbox dry-run simulator' } },
      '/api/po': { post: { summary: 'Create Purchase Order' } },
      '/api/grn': { post: { summary: 'Create Material Inward GRN (to QC_HOLD + mint QR/ZPL/TSPL)' } },
      '/api/qc/decide': { post: { summary: 'Partial QC accept/reject (mandatory QR + typed qty)' } },
      '/api/bills': { post: { summary: 'Post 3-way matched Purchase Bill (GST 16(2)(b) + TDS)' } },
      '/api/bills/freight': { post: { summary: 'Capitalize transporter freight + GTA RCM 5%' } },
      '/api/job-work/dispatch': { post: { summary: 'Dispatch Job Work Challan (all 5 patterns + ITC-04 + QR)' } },
      '/api/job-work/receive': { post: { summary: 'Receive Job Work return (scan printed challan QR)' } },
      '/api/production/output': { post: { summary: 'Record output + abnormal loss' } },
      '/api/invoices': { post: { summary: 'Post Rule 46 GST Tax Invoice + IRN/QR + wa.me share' } },
      '/api/invoices/{id}/amend': { post: { summary: 'Check 24h IRN amendment lock' } },
      '/api/invoices/{id}/pdf-preview': { get: { summary: 'HTML/PDF single-template preview' } },
      '/api/statements': { get: { summary: 'Trial Balance, P&L & invariant checks' } },
      '/api/consolidation': { get: { summary: 'Multi-entity consolidated P&L' } },
      '/api/backup/export': { post: { summary: 'Logical per-company checksummed archive export' } },
      '/api/dpdp/anonymize': { post: { summary: 'DPDP PII anonymization (keeps 8-yr vouchers)' } },
      '/api/audit': { get: { summary: 'Companies Act Rule 3(1) hash-chained Edit Log' } },
      '/api/templates/pdf': { get: { summary: 'Get PDF template' }, post: { summary: 'Save PDF template config' } },
      '/api/labels/a4-grid': { get: { summary: 'Printable A4 QR sticker grid HTML' } },
      '/api/fixed-assets': { get: { summary: 'List fixed assets' }, post: { summary: 'Register fixed asset' } },
      '/api/fixed-assets/{id}/depreciate': { post: { summary: 'Run Schedule II + IT Act 180-day depreciation' } },
      '/api/budgets': { get: { summary: 'Budget vs actual report' }, post: { summary: 'Create cost-centre budget' } },
      '/api/bank/reconcile': { post: { summary: 'Reconcile bank CSV statement' } },
      '/api/import/dry-run': { post: { summary: 'Tally XML / CSV dry-run import validation' } },
      '/api/consolidation/eliminated': { get: { summary: 'Inter-company eliminated consolidation' } },
      '/api/alerts': { get: { summary: 'ITC-04 expiry & QC dwell-time alerts' } },
      '/api/support-requests/{id}/approve': { post: { summary: 'Tenant Owner approves support access (max 2h)' } },
      '/api/deletion-requests/{id}/approve': { post: { summary: 'Tenant Owner approves deletion (+ 7-day grace)' } },
    },
  };
}

export function createTenantApiServer(db: ErpDatabase = process.env['ERP_DEMO_SEED'] === 'true' ? createSeededDatabase() : createCleanDatabase()) {
  const svc = new ErpService(db);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, null);
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    try {
      // Serve modular Tenant Web UI & static JS/CSS/manifest assets
      if (req.method === 'GET' && (path === '/' || path === '/app')) {
        if (serveStaticAsset(res, WEB_DIR, 'index.html')) return;
      }
      if (req.method === 'GET' && (path.startsWith('/src/') || path === '/manifest.json')) {
        if (serveStaticAsset(res, WEB_DIR, path)) return;
      }
      if (req.method === 'GET' && path === '/health') {
        sendJson(res, 200, { status: 'ok', service: 'tenant-api', auditIntegrity: db.audit.verifyIntegrity() });
        return;
      }
      if (req.method === 'GET' && path === '/openapi.json') {
        sendJson(res, 200, buildOpenApiSpec());
        return;
      }

      // Public Auth Endpoints (rate-limited!)
      if (req.method === 'POST' && path === '/api/auth/login') {
        const ip = req.socket.remoteAddress ?? 'unknown';
        if (!checkRateLimit(`login:${ip}`, 30, 60_000)) {
          throw new ErpError(429, 'RATE_LIMITED', 'Too many login attempts. Please wait a minute.');
        }
        const body = await readJson(req);
        const result = svc.login({
          email: String(body['email'] ?? ''),
          password: String(body['password'] ?? ''),
          companyCode: body['companyCode'] ? String(body['companyCode']) : undefined,
          clientType: body['clientType'] === 'MOBILE' ? 'MOBILE' : 'WEB',
          deviceId: body['deviceId'] ? String(body['deviceId']) : undefined,
          ip,
        });
        const cookieFlags = `HttpOnly; SameSite=Lax; Path=/${IS_PROD ? '; Secure' : ''}`;
        sendJson(
          res,
          200,
          { token: result.rawToken, refreshToken: result.rawRefreshToken, activeCompanyId: result.session.activeCompanyId, user: result.user },
          { 'Set-Cookie': `erp_sess=${encodeURIComponent(result.rawToken)}; ${cookieFlags}` },
        );
        return;
      }
      if (req.method === 'POST' && path === '/api/auth/forgot-password') {
        const ip = req.socket.remoteAddress ?? 'unknown';
        if (!checkRateLimit(`forgot:${ip}`, 10, 60_000)) {
          throw new ErpError(429, 'RATE_LIMITED', 'Too many reset requests. Please wait.');
        }
        const body = await readJson(req);
        const token = svc.requestPasswordReset(String(body['email'] ?? ''));
        sendJson(res, 200, {
          ok: true,
          message: 'If that email exists, a reset link was sent.',
          ...(!IS_PROD && token ? { devResetToken: token.resetToken } : {}),
        });
        return;
      }
      if (req.method === 'POST' && path === '/api/auth/reset-password') {
        const body = await readJson(req);
        svc.resetPasswordWithToken(String(body['resetToken'] ?? ''), String(body['newPassword'] ?? ''));
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === 'POST' && path === '/api/auth/refresh') {
        const body = await readJson(req);
        const rotated = db.sessions.rotateRefreshToken(String(body['refreshToken'] ?? ''));
        if (!rotated) throw new ErpError(401, 'INVALID_REFRESH', 'Invalid or revoked refresh token.');
        sendJson(res, 200, { token: rotated.rawToken, refreshToken: rotated.rawRefreshToken });
        return;
      }

      // Authenticate all remaining /api/* endpoints
      const authHeader = req.headers['authorization'];
      const cookies = parseCookies(req.headers['cookie']);
      const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookies['erp_sess'];
      const session: SessionRecord | null = rawToken ? db.sessions.authenticate(rawToken) : null;
      if (!session) throw new ErpError(401, 'UNAUTHORIZED', 'Authentication required.');

      const reqCompanyId = req.headers['x-company-id'];
      if (typeof reqCompanyId === 'string' && session.allowedCompanyIds.includes(reqCompanyId)) {
        session.activeCompanyId = reqCompanyId;
      }
      const user = db.users.find((u) => u.id === session.userId);
      const tenant = db.tenants.find((t) => t.id === session.tenantId);
      const activeCompany = db.companies.find((c) => c.id === session.activeCompanyId);
      if (!user || user.status !== 'ACTIVE') throw new ErpError(403, 'USER_DISABLED', 'Account is disabled.');
      if (!tenant || tenant.status === 'SUSPENDED' || tenant.status === 'DELETED') {
        throw new ErpError(403, 'TENANT_SUSPENDED', 'Organization is suspended.');
      }
      if (!activeCompany || activeCompany.status === 'SUSPENDED' || activeCompany.status === 'ARCHIVED') {
        throw new ErpError(403, 'COMPANY_SUSPENDED', 'Active company is suspended.');
      }
      const hidden = user.hiddenFields;
      const reply = (status: number, data: unknown) => sendJson(res, status, stripHiddenFields(data, hidden));
      const requirePerm = (docType: string, action: RbacAction) => {
        const resAuth = checkPermission(
          {
            userId: user.id,
            tenantStatus: tenant.status,
            userStatus: user.status,
            scopeType: user.scopeType,
            allowedCompanyIds: user.allowedCompanyIds,
            plantIds: user.plantIds,
            warehouseIds: user.warehouseIds,
            actions: user.actions,
            hiddenFields: user.hiddenFields,
          },
          { companyId: session.activeCompanyId, docType, action },
        );
        if (!resAuth.allowed) throw new ErpError(403, 'FORBIDDEN', resAuth.reason);
      };

      // Workspace & Auth Management
      if (req.method === 'GET' && path === '/api/bootstrap') {
        const companies = db.companies.filter((c) => session.allowedCompanyIds.includes(c.id));
        reply(200, {
          user: user ? { ...user, passwordHash: undefined } : null,
          activeCompanyId: session.activeCompanyId,
          companies,
          uoms: db.allUoms(),
          items: db.items.filter((i) => i.companyId === session.activeCompanyId),
          parties: db.parties.filter((p) => p.companyId === session.activeCompanyId),
          flows: db.flowVersions.filter((f) => f.companyId === session.activeCompanyId),
          flowRuns: db.flowRuns.filter((r) => r.companyId === session.activeCompanyId),
          savedReports: db.savedReports.filter((r) => r.companyId === session.activeCompanyId),
          labels: db.labels.filter((l) => l.companyId === session.activeCompanyId),
          documents: db.documents.filter((d) => d.companyId === session.activeCompanyId),
          jobWorkChallans: db.jobWorkChallans.filter((j) => j.companyId === session.activeCompanyId),
          stockBalances: db.stockBalances.filter((s) => s.companyId === session.activeCompanyId),
          stageMovements: db.stageMovements.filter((s) => s.companyId === session.activeCompanyId),
          boms: db.boms.filter((b) => b.companyId === session.activeCompanyId),
          locations: db.locations.filter((l) => l.companyId === session.activeCompanyId),
          plants: db.plants.filter((p) => p.companyId === session.activeCompanyId),
          statements: svc.getFinancialStatements(session),
          supportRequests: db.supportRequests.filter((r) => r.tenantId === session.tenantId),
          deletionRequests: db.deletionRequests.filter((r) => r.tenantId === session.tenantId),
        });
        return;
      }

      if (req.method === 'POST' && path === '/api/auth/logout') {
        db.sessions.revokeById(session.id);
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'erp_sess=; HttpOnly; Max-Age=0; Path=/' });
        return;
      }
      if (req.method === 'POST' && path === '/api/auth/change-password') {
        const body = await readJson(req);
        reply(200, svc.changeOwnPassword(session, String(body['oldPassword'] ?? ''), String(body['newPassword'] ?? '')));
        return;
      }
      if (req.method === 'GET' && path === '/api/auth/sessions') {
        reply(200, db.sessions.listActiveForTenant(session.tenantId).map((s) => ({
          id: s.id, userId: s.userId, clientType: s.clientType, ip: s.ip, lastActiveAt: s.lastActiveAt, expiresAt: s.expiresAt,
        })));
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/auth/sessions/') && path.endsWith('/revoke')) {
        const sid = path.split('/')[4]!;
        reply(200, { ok: db.sessions.revokeById(sid) });
        return;
      }
      if (req.method === 'POST' && path === '/api/locations') {
        requirePerm('COMPANY', 'EDIT');
        reply(201, svc.createLocationBin(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/uoms') {
        requirePerm('MASTERS', 'CREATE');
        reply(201, svc.createCustomUom((await readJson(req)) as any));
        return;
      }
      if (req.method === 'PUT' && path.startsWith('/api/users/') && !path.endsWith('/disable')) {
        const id = path.split('/')[3]!;
        reply(200, svc.updateUserAccess(session, id, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/flows/') && path.endsWith('/revert')) {
        const id = path.split('/')[3]!;
        reply(201, svc.revertFlowToVersion(session, id));
        return;
      }
      if (req.method === 'POST' && path === '/api/sales-orders') {
        reply(201, svc.createSalesOrder(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/vouchers') {
        requirePerm('ACCOUNTS', 'CREATE');
        reply(201, svc.postManualVoucher(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/payments') {
        requirePerm('ACCOUNTS', 'CREATE');
        reply(201, svc.recordPartyPayment(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/credit-debit-notes') {
        requirePerm('ACCOUNTS', 'CREATE');
        reply(201, svc.createCreditOrDebitNote(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/items') {
        requirePerm('MASTERS', 'CREATE');
        reply(201, svc.createItem(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/parties') {
        requirePerm('MASTERS', 'CREATE');
        reply(201, svc.createParty(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'PUT' && path === '/api/companies/profile') {
        requirePerm('COMPANY', 'EDIT');
        reply(200, svc.updateCompanyProfileAndPolicies(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/import/commit') {
        requirePerm('MASTERS', 'CREATE');
        const body = await readJson(req);
        reply(201, svc.commitCsvImport(session, String(body['payload'] ?? '')));
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/ledger/party/')) {
        const pid = path.split('/')[4]!;
        reply(200, svc.getPartyLedger(session, pid));
        return;
      }
      if (req.method === 'GET' && path === '/api/outstanding') {
        reply(200, svc.getOutstandingAndAgeing(session));
        return;
      }
      if (req.method === 'POST' && path === '/api/stock/transfer') {
        requirePerm('STOCK', 'CREATE');
        reply(200, svc.transferStockWithQr(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/stock/count') {
        requirePerm('STOCK', 'CREATE');
        reply(200, svc.submitBlindStockCount(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'GET' && path === '/api/reports/run') {
        requirePerm('REPORTS', 'VIEW');
        reply(200, svc.runSavedReport(session, url.searchParams.get('reportId') ?? undefined));
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/trace/')) {
        const batch = decodeURIComponent(path.slice('/api/trace/'.length));
        reply(200, svc.getBatchGenealogy(session, batch));
        return;
      }
      if (req.method === 'POST' && path === '/api/reports') {
        requirePerm('REPORTS', 'CREATE');
        reply(201, svc.createSavedReport(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'GET' && path === '/api/companies') {
        reply(200, db.companies.filter((c) => session.allowedCompanyIds.includes(c.id)));
        return;
      }
      if (req.method === 'POST' && path === '/api/companies') {
        requirePerm('COMPANY', 'CREATE');
        const body = await readJson(req);
        reply(201, svc.createCompanyEntity(session, body as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/companies/switch') {
        const body = await readJson(req);
        const cid = String(body['companyId'] ?? '');
        if (!session.allowedCompanyIds.includes(cid)) throw new ErpError(403, 'COMPANY_ACCESS_DENIED', 'No access to that company.');
        session.activeCompanyId = cid;
        reply(200, { activeCompanyId: cid });
        return;
      }
      if (req.method === 'POST' && path === '/api/companies/logo-svg') {
        requirePerm('COMPANY', 'EDIT');
        const body = await readJson(req);
        reply(200, svc.uploadCompanyLogoSvg(session, String(body['svg'] ?? '')));
        return;
      }
      if (req.method === 'GET' && path === '/api/users') {
        requirePerm('USERS', 'VIEW');
        reply(200, db.users.filter((u) => u.tenantId === session.tenantId).map((u) => ({ ...u, passwordHash: undefined })));
        return;
      }
      if (req.method === 'POST' && path === '/api/users') {
        requirePerm('USERS', 'CREATE');
        const body = await readJson(req);
        reply(201, svc.createCompanyUser(session, body as any));
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/users/') && path.endsWith('/disable')) {
        requirePerm('USERS', 'EDIT');
        const id = path.split('/')[3]!;
        reply(200, svc.disableUser(session, id));
        return;
      }

      // Masters
      if (req.method === 'GET' && path === '/api/uoms') {
        reply(200, db.allUoms());
        return;
      }
      if (req.method === 'GET' && path === '/api/items') {
        reply(200, db.items.filter((i) => i.companyId === session.activeCompanyId));
        return;
      }
      if (req.method === 'GET' && path === '/api/parties') {
        reply(200, db.parties.filter((p) => p.companyId === session.activeCompanyId));
        return;
      }

      // Flows
      if (req.method === 'GET' && path === '/api/flows') {
        reply(200, db.flowVersions.filter((f) => f.companyId === session.activeCompanyId));
        return;
      }
      if (req.method === 'POST' && path === '/api/flows/publish') {
        requirePerm('FLOW', 'APPROVE');
        const body = await readJson(req);
        reply(201, svc.publishFlow(session, body as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/flows/simulate') {
        requirePerm('FLOW', 'VIEW');
        const body = await readJson(req);
        reply(200, svc.simulateFlow(body['graph'] as any, (body['context'] as Record<string, unknown>) ?? {}));
        return;
      }
      if (req.method === 'GET' && path === '/api/flows/runs') {
        reply(200, db.flowRuns.filter((r) => r.companyId === session.activeCompanyId));
        return;
      }
      if (req.method === 'POST' && path === '/api/flows/runs') {
        const body = await readJson(req);
        const fv = db.flowVersions.find((f) => f.id === String(body['flowVersionId'] ?? '') && f.companyId === session.activeCompanyId);
        if (!fv) throw new ErpError(404, 'FLOW_NOT_FOUND', 'Published flow not found.');
        const nodes = fv.graph.nodes ?? [];
        const rawEntries = Array.isArray(body['entries']) ? body['entries'] : [];
        const verifiedEntries: Array<{
          nodeId: string;
          label: string;
          values: Record<string, unknown>;
          breakdowns?: Record<string, string>;
          completedBy: string;
          completedAt: string;
        }> = [];
        const allApprovals: Array<{ fieldKey: string; approverRole: string; message: string }> = [];
        const allWarnings: Array<{ fieldKey: string; message: string }> = [];
        const allAlerts: Array<{ fieldKey: string; message: string }> = [];
        const roleName = user?.scopeType === 'TENANT_OWNER' ? 'TENANT_OWNER' : (user?.roleName || '');
        const labelMap: Record<string, string> = {};
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i]!;
          for (const fd of n.fieldDefs ?? []) labelMap[`step.${n.id}.${fd.key}`] = `Step ${i + 1} · ${fd.label}`;
        }

        // Re-evaluate every step's field rules server-side so formulas, checks, masks & approvals cannot be bypassed
        for (const raw of rawEntries) {
          const node = nodes.find((n) => n.id === raw?.nodeId);
          if (!node) continue;
          const flds = node.fieldDefs ?? [];
          const resEval = evaluateStepRules(
            flds,
            (raw.values && typeof raw.values === 'object' ? raw.values : {}) as Record<string, unknown>,
            verifiedEntries,
            evaluateExpr,
            roleName,
            labelMap,
          );
          if (resEval.errors.length > 0) {
            throw new ErpError(422, 'FIELD_RULE_FAILED', resEval.errors[0]!.message);
          }
          const breakdowns: Record<string, string> = {};
          for (const [fk, fr] of Object.entries(resEval.formulaResults)) {
            if (fr.breakdownText) breakdowns[fk] = fr.breakdownText;
          }
          allApprovals.push(...resEval.approvals);
          allWarnings.push(...resEval.warnings);
          allAlerts.push(...resEval.alerts);
          verifiedEntries.push({
            nodeId: node.id,
            label: node.label,
            values: resEval.values,
            breakdowns: Object.keys(breakdowns).length ? breakdowns : undefined,
            completedBy: user?.fullName || String(raw.completedBy ?? 'Staff'),
            completedAt: String(raw.completedAt ?? new Date().toISOString()),
          });
        }

        const hasApproval = allApprovals.length > 0;
        const requestedDone = body['status'] === 'COMPLETED';
        const finalStatus: 'IN_PROGRESS' | 'WAITING_APPROVAL' | 'COMPLETED' =
          hasApproval ? 'WAITING_APPROVAL' : (requestedDone ? 'COMPLETED' : 'IN_PROGRESS');

        const run = {
          id: `RUN-${Date.now().toString(36).toUpperCase()}`,
          tenantId: session.tenantId,
          companyId: session.activeCompanyId,
          flowVersionId: fv.id,
          flowName: fv.name,
          status: finalStatus,
          currentStepIdx: Number(body['currentStepIdx'] ?? 0),
          entries: verifiedEntries,
          pendingApprovals: allApprovals.length ? allApprovals : undefined,
          warnings: allWarnings.length ? allWarnings : undefined,
          alerts: allAlerts.length ? allAlerts : undefined,
          createdAt: new Date().toISOString(),
          completedAt: finalStatus === 'COMPLETED' ? new Date().toISOString() : undefined,
        };
        db.flowRuns.push(run);
        db.bumpMeter(session.activeCompanyId, session.tenantId, 'documentsCount');
        db.audit.append({
          tenantId: session.tenantId, companyId: session.activeCompanyId, actorType: 'TENANT_USER', actorId: session.userId,
          action: hasApproval ? 'FLOW_RUN_WAITING_APPROVAL' : 'FLOW_RUN_SAVED', entityType: 'FLOW_RUN', entityId: run.id,
          newValues: { flowName: run.flowName, status: run.status, stepsDone: run.entries.length, approvals: allApprovals.length },
        });
        reply(201, run);
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/flows/runs/') && path.endsWith('/decide')) {
        const runId = path.split('/')[4]!;
        const body = await readJson(req);
        const run = db.flowRuns.find((r) => r.id === runId && r.companyId === session.activeCompanyId);
        if (!run) throw new ErpError(404, 'RUN_NOT_FOUND', 'Flow entry not found.');
        if (run.status !== 'WAITING_APPROVAL') throw new ErpError(422, 'NOT_WAITING', 'This entry is not waiting for approval.');
        const isOwner = user?.scopeType === 'TENANT_OWNER';
        const allowedRoles = new Set((run.pendingApprovals ?? []).map((a) => a.approverRole));
        if (!isOwner && (!user?.roleName || !allowedRoles.has(user.roleName))) {
          throw new ErpError(403, 'FORBIDDEN', 'Only the assigned approver or Owner can decide this entry.');
        }
        const approve = body['decision'] === 'APPROVE';
        run.status = approve ? 'COMPLETED' : 'REJECTED';
        run.approvedByUserId = session.userId;
        run.approvedAt = new Date().toISOString();
        if (approve) run.completedAt = run.approvedAt;
        db.audit.append({
          tenantId: session.tenantId, companyId: session.activeCompanyId, actorType: 'TENANT_USER', actorId: session.userId,
          action: approve ? 'FLOW_RUN_APPROVED' : 'FLOW_RUN_REJECTED', entityType: 'FLOW_RUN', entityId: run.id,
          newValues: { status: run.status, note: String(body['note'] ?? '') },
        });
        reply(200, run);
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/flows/runs/') && path.endsWith('/summary-html')) {
        const runId = path.split('/')[4]!;
        const run = db.flowRuns.find((r) => r.id === runId && r.companyId === session.activeCompanyId);
        if (!run) throw new ErpError(404, 'RUN_NOT_FOUND', 'Flow entry not found.');
        const fv = db.flowVersions.find((f) => f.id === run.flowVersionId);
        const co = db.companies.find((c) => c.id === session.activeCompanyId);
        const tpl = svc.getPdfTemplate(session);
        const html = renderFlowRunSummaryHtml(tpl, {
          companyName: co?.displayName || co?.legalName || 'Company',
          flowName: run.flowName,
          runId: run.id,
          status: run.status,
          createdAt: run.createdAt,
          steps: run.entries.map((e) => {
            const node = fv?.graph.nodes.find((n) => n.id === e.nodeId);
            const flds = node?.fieldDefs ?? [];
            const anyFlagged = flds.some((x) => x.rules?.printOnPdf === true);
            const fields = flds
              .filter((fd) => (anyFlagged ? Boolean(fd.rules?.printOnPdf) : fd.rules?.printOnPdf !== false))
              .map((fd) => ({
                label: fd.label,
                value: String(e.values[fd.key] ?? '—'),
                calculation: fd.rules?.showCalculation?.onPdf ? e.breakdowns?.[fd.key] : undefined,
              }));
            return { label: e.label, completedBy: e.completedBy, fields };
          }),
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      // Buying, QC, Landed Cost
      if (req.method === 'POST' && path === '/api/po') {
        requirePerm('PO', 'CREATE');
        reply(201, svc.createPurchaseOrder(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/grn') {
        requirePerm('GRN', 'CREATE');
        reply(201, svc.createMaterialInwardGrn(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/qc/decide') {
        requirePerm('QC', 'APPROVE');
        reply(200, svc.recordQcDecision(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/bills') {
        requirePerm('BILL', 'CREATE');
        reply(201, svc.postPurchaseBill(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/bills/freight') {
        requirePerm('BILL', 'CREATE');
        reply(200, svc.applyFreightLandedCost(session, (await readJson(req)) as any));
        return;
      }

      // Job Work & Production
      if (req.method === 'POST' && path === '/api/job-work/dispatch') {
        requirePerm('JOB_WORK', 'CREATE');
        reply(201, svc.dispatchJobWork(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/job-work/receive') {
        requirePerm('JOB_WORK', 'CREATE');
        reply(200, svc.receiveJobWorkReturn(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/production/output') {
        requirePerm('PRODUCTION', 'CREATE');
        reply(201, svc.recordProductionOutput(session, (await readJson(req)) as any));
        return;
      }

      // Sales Invoices & PDF Preview
      if (req.method === 'POST' && path === '/api/invoices') {
        requirePerm('INVOICE', 'CREATE');
        reply(201, svc.createTaxInvoice(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/invoices/') && path.endsWith('/amend')) {
        requirePerm('INVOICE', 'AMEND');
        const id = path.split('/')[3]!;
        reply(200, svc.attemptInvoiceAmendment(session, id));
        return;
      }
      if (req.method === 'GET' && path.startsWith('/api/invoices/') && path.endsWith('/pdf-preview')) {
        const id = path.split('/')[3]!;
        const html = svc.renderInvoiceHtmlPreview(session, id);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      // Accounting, Consolidation, Backup, DPDP, Audit
      if (req.method === 'GET' && path === '/api/statements') {
        requirePerm('ACCOUNTS', 'VIEW');
        reply(200, svc.getFinancialStatements(session));
        return;
      }
      if (req.method === 'GET' && path === '/api/consolidation') {
        requirePerm('ACCOUNTS', 'VIEW');
        reply(200, svc.getConsolidatedTenantSummary(session.tenantId));
        return;
      }
      if (req.method === 'POST' && path === '/api/backup/export') {
        requirePerm('COMPANY', 'EXPORT');
        reply(200, svc.exportCompanyBackup(session));
        return;
      }
      if (req.method === 'POST' && path === '/api/dpdp/anonymize') {
        requirePerm('COMPANY', 'AMEND');
        const body = await readJson(req);
        reply(200, svc.anonymizePartyPii(session, String(body['partyId'] ?? '')));
        return;
      }
      if (req.method === 'GET' && path === '/api/audit') {
        requirePerm('AUDIT', 'VIEW');
        reply(200, { integrity: db.audit.verifyIntegrity(), events: db.audit.queryByCompany(session.tenantId, session.activeCompanyId) });
        return;
      }

      // Phase 4-6: Templates, A4 QR Grid, Fixed Assets, Budgets, Bank Recon, Import Dry-Run, Alerts
      if (req.method === 'GET' && path === '/api/templates/pdf') {
        reply(200, svc.getPdfTemplate(session));
        return;
      }
      if (req.method === 'POST' && path === '/api/templates/pdf') {
        reply(200, svc.savePdfTemplate(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'GET' && path === '/api/labels/a4-grid') {
        const colsParam = Number(url.searchParams.get('cols') ?? 3);
        const cols = colsParam === 2 || colsParam === 4 ? colsParam : 3;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(svc.renderA4QrLabelSheet(session, cols));
        return;
      }
      if (req.method === 'GET' && path === '/api/fixed-assets') {
        reply(200, db.fixedAssets.filter((a) => a.companyId === session.activeCompanyId));
        return;
      }
      if (req.method === 'POST' && path === '/api/fixed-assets') {
        reply(201, svc.registerFixedAsset(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/fixed-assets/') && path.endsWith('/depreciate')) {
        const id = path.split('/')[3]!;
        const body = await readJson(req);
        reply(200, svc.runSchedule2AndItDepreciation(session, id, body['fyEndDateIso'] ? String(body['fyEndDateIso']) : undefined));
        return;
      }
      if (req.method === 'GET' && path === '/api/budgets') {
        reply(200, svc.getBudgetVarianceReport(session));
        return;
      }
      if (req.method === 'POST' && path === '/api/budgets') {
        reply(201, svc.createBudget(session, (await readJson(req)) as any));
        return;
      }
      if (req.method === 'POST' && path === '/api/bank/reconcile') {
        const body = await readJson(req);
        reply(200, svc.reconcileBankCsv(session, String(body['csv'] ?? '')));
        return;
      }
      if (req.method === 'POST' && path === '/api/import/dry-run') {
        const body = await readJson(req);
        reply(200, svc.dryRunImport(session, String(body['payload'] ?? '')));
        return;
      }
      if (req.method === 'GET' && path === '/api/consolidation/eliminated') {
        const elim = Number(url.searchParams.get('elim') ?? 0);
        reply(200, svc.getEliminatedConsolidation(session.tenantId, elim));
        return;
      }
      if (req.method === 'GET' && path === '/api/alerts') {
        reply(200, svc.runComplianceAlerts(session));
        return;
      }

      // Tenant Owner Approval Endpoints for Super Admin Support & Deletion (Q36 / SA-05)
      if (req.method === 'POST' && path.startsWith('/api/support-requests/') && path.endsWith('/approve')) {
        if (session.scopeType !== 'TENANT_OWNER') throw new ErpError(403, 'OWNER_REQUIRED', 'Only Tenant Owner can approve support access.');
        const id = path.split('/')[3]!;
        const reqRec = db.supportRequests.find((r) => r.id === id && r.tenantId === session.tenantId);
        if (!reqRec) throw new ErpError(404, 'NOT_FOUND', 'Support request not found.');
        reqRec.status = 'ACTIVE';
        reqRec.approvedByOwnerId = session.userId;
        reqRec.expiresAt = new Date(Date.now() + reqRec.requestedMinutes * 60 * 1000).toISOString();
        db.audit.append({
          tenantId: session.tenantId, companyId: reqRec.companyId, actorType: 'TENANT_USER', actorId: session.userId,
          action: 'SUPPORT_ACCESS_APPROVED', entityType: 'SUPPORT_REQUEST', entityId: reqRec.id,
          newValues: { adminId: reqRec.adminId, ticketRef: reqRec.ticketRef, expiresAt: reqRec.expiresAt },
        });
        reply(200, reqRec);
        return;
      }
      if (req.method === 'POST' && path.startsWith('/api/deletion-requests/') && path.endsWith('/approve')) {
        if (session.scopeType !== 'TENANT_OWNER') throw new ErpError(403, 'OWNER_REQUIRED', 'Only Tenant Owner can approve account deletion.');
        const id = path.split('/')[3]!;
        const delRec = db.deletionRequests.find((r) => r.id === id && r.tenantId === session.tenantId);
        if (!delRec) throw new ErpError(404, 'NOT_FOUND', 'Deletion request not found.');
        const backup = svc.exportCompanyBackup(session);
        delRec.status = 'COOLING_OFF';
        delRec.approvedByOwnerId = session.userId;
        delRec.backupChecksum = backup.sha256Checksum;
        delRec.graceExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
        db.audit.append({
          tenantId: session.tenantId, companyId: session.activeCompanyId, actorType: 'TENANT_USER', actorId: session.userId,
          action: 'DELETION_APPROVED_COOLING_OFF_7D', entityType: 'DELETION_REQUEST', entityId: delRec.id,
          newValues: { backupChecksum: backup.sha256Checksum, graceExpiresAt: delRec.graceExpiresAt },
        });
        reply(200, delRec);
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND', path });
    } catch (err) {
      if (err instanceof ErpError) {
        sendJson(res, err.status, { error: err.code, message: err.message });
      } else {
        console.error(JSON.stringify({ level: 'error', service: 'tenant-api', path, msg: (err as Error).message }));
        sendJson(res, 500, { error: 'INTERNAL_ERROR', message: IS_PROD ? 'An unexpected error occurred.' : (err as Error).message });
      }
    }
  });

  return { server, db, svc };
}

// Run standalone if invoked directly
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env['PORT'] ?? 4000);
  const { server, db } = createTenantApiServer();
  server.listen(port, () => {
    console.log(JSON.stringify({ level: 'info', service: 'tenant-api', port, env: process.env['NODE_ENV'] ?? 'development' }));
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      const stateFile = process.env['ERP_STATE_FILE'];
      if (stateFile) {
        try { saveLocalSnapshot(db, stateFile); } catch { /* ignore on exit */ }
      }
      server.close(() => process.exit(0));
    });
  }
}
