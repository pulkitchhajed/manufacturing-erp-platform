import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { RbacAction } from '../../shared-types/src/index.ts';

// -----------------------------------------------------------------------------
// 1. Memory-Hard Password Hashing (scrypt native; drop-in Argon2id adapter hook)
// -----------------------------------------------------------------------------
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export function hashPassword(plain: string): string {
  if (plain.length < 8) {
    throw new Error('PASSWORD_TOO_SHORT: Password must be at least 8 characters.');
  }
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex');
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4]!;
  const expectedHex = parts[5]!;
  const derived = scryptSync(plain, salt, expectedHex.length / 2, { N: n, r, p });
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

// -----------------------------------------------------------------------------
// 2. Token Hashing & Dual-Client Sessions (Web Cookie + Future Mobile Refresh)
// -----------------------------------------------------------------------------
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  refreshTokenHash?: string;
  clientType: 'WEB' | 'MOBILE';
  deviceId?: string;
  userId: string;
  tenantId: string;
  activeCompanyId: string;
  allowedCompanyIds: string[];
  scopeType: 'TENANT_OWNER' | 'COMPANY_USER' | 'EXTERNAL_CA';
  impersonatedByAdminId?: string;
  ip?: string;
  userAgent?: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export class SessionStore {
  private readonly sessions = new Map<string, SessionRecord>();

  create(params: {
    userId: string;
    tenantId: string;
    activeCompanyId: string;
    allowedCompanyIds: string[];
    scopeType: SessionRecord['scopeType'];
    clientType: 'WEB' | 'MOBILE';
    deviceId?: string;
    impersonatedByAdminId?: string;
    ip?: string;
    userAgent?: string;
    ttlMinutes?: number;
  }): { rawToken: string; rawRefreshToken?: string; record: SessionRecord } {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const isMobile = params.clientType === 'MOBILE';
    const rawRefreshToken = isMobile ? generateOpaqueToken(32) : undefined;
    const ttlMs = (params.ttlMinutes ?? (isMobile ? 15 : 12 * 60)) * 60 * 1000;
    const now = new Date();
    const record: SessionRecord = {
      id: randomBytes(12).toString('hex'),
      tokenHash,
      refreshTokenHash: rawRefreshToken ? sha256Hex(rawRefreshToken) : undefined,
      clientType: params.clientType,
      deviceId: params.deviceId,
      userId: params.userId,
      tenantId: params.tenantId,
      activeCompanyId: params.activeCompanyId,
      allowedCompanyIds: [...params.allowedCompanyIds],
      scopeType: params.scopeType,
      impersonatedByAdminId: params.impersonatedByAdminId,
      ip: params.ip,
      userAgent: params.userAgent,
      createdAt: now.toISOString(),
      lastActiveAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    };
    this.sessions.set(record.id, record);
    return { rawToken, rawRefreshToken, record };
  }

  authenticate(rawToken: string, now: Date = new Date()): SessionRecord | null {
    const hash = sha256Hex(rawToken);
    for (const sess of this.sessions.values()) {
      if (sess.tokenHash !== hash) continue;
      if (sess.revokedAt) return null;
      if (new Date(sess.expiresAt).getTime() <= now.getTime()) return null;
      sess.lastActiveAt = now.toISOString();
      return sess;
    }
    return null;
  }

  rotateRefreshToken(rawRefresh: string): { rawToken: string; rawRefreshToken: string; record: SessionRecord } | null {
    const hash = sha256Hex(rawRefresh);
    for (const sess of this.sessions.values()) {
      if (sess.refreshTokenHash !== hash || sess.revokedAt) continue;
      const rawToken = generateOpaqueToken(32);
      const rawRefreshToken = generateOpaqueToken(32);
      sess.tokenHash = sha256Hex(rawToken);
      sess.refreshTokenHash = sha256Hex(rawRefreshToken);
      sess.lastActiveAt = new Date().toISOString();
      sess.expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      return { rawToken, rawRefreshToken, record: sess };
    }
    return null;
  }

  revokeById(sessionId: string): boolean {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    s.revokedAt = new Date().toISOString();
    return true;
  }

  /** Instant kill-switch (<1s) when a user is disabled or removed (UM-06). */
  revokeAllForUser(userId: string): number {
    let count = 0;
    const now = new Date().toISOString();
    for (const s of this.sessions.values()) {
      if (s.userId === userId && !s.revokedAt) {
        s.revokedAt = now;
        count++;
      }
    }
    return count;
  }

  listActiveForTenant(tenantId: string): SessionRecord[] {
    const now = Date.now();
    return [...this.sessions.values()].filter(
      (s) => s.tenantId === tenantId && !s.revokedAt && new Date(s.expiresAt).getTime() > now,
    );
  }
}

// -----------------------------------------------------------------------------
// 3. 8-Step Deny-by-Default RBAC + Server-Side Field Masking
// -----------------------------------------------------------------------------
export interface AuthzSubject {
  userId: string;
  tenantStatus: 'ACTIVE' | 'GRACE' | 'SUSPENDED' | 'PENDING_DELETE' | 'DELETED';
  userStatus: 'ACTIVE' | 'DISABLED' | 'REMOVED';
  scopeType: 'TENANT_OWNER' | 'COMPANY_USER' | 'EXTERNAL_CA';
  allowedCompanyIds: string[];
  plantIds: string[];
  warehouseIds: string[];
  actions: Partial<Record<string, RbacAction[]>>; // docType -> allowed actions
  hiddenFields: string[];
}

export function checkPermission(
  subject: AuthzSubject,
  req: {
    companyId: string;
    docType: string;
    action: RbacAction;
    plantId?: string;
    warehouseId?: string;
  },
): { allowed: true } | { allowed: false; reason: string } {
  if (subject.tenantStatus !== 'ACTIVE' && subject.tenantStatus !== 'GRACE') {
    return { allowed: false, reason: `TENANT_${subject.tenantStatus}` };
  }
  if (subject.userStatus !== 'ACTIVE') {
    return { allowed: false, reason: `USER_${subject.userStatus}` };
  }
  if (!subject.allowedCompanyIds.includes(req.companyId)) {
    return { allowed: false, reason: 'COMPANY_ACCESS_DENIED' };
  }
  // Immutable Tenant Owner always has full rights within their own tenant companies (Q20)
  if (subject.scopeType === 'TENANT_OWNER') {
    return { allowed: true };
  }
  if (req.plantId && subject.plantIds.length > 0 && !subject.plantIds.includes(req.plantId)) {
    return { allowed: false, reason: 'PLANT_SCOPE_DENIED' };
  }
  if (req.warehouseId && subject.warehouseIds.length > 0 && !subject.warehouseIds.includes(req.warehouseId)) {
    return { allowed: false, reason: 'WAREHOUSE_SCOPE_DENIED' };
  }
  const allowedActions = subject.actions[req.docType] ?? subject.actions['*'] ?? [];
  if (!allowedActions.includes(req.action)) {
    return { allowed: false, reason: `ACTION_DENIED:${req.docType}:${req.action}` };
  }
  return { allowed: true };
}

/** Strips hidden fields recursively server-side so sensitive data never leaves the API! */
export function stripHiddenFields<T>(payload: T, hiddenFields: readonly string[]): T {
  if (hiddenFields.length === 0 || payload === null || payload === undefined) return payload;
  const hiddenSet = new Set(hiddenFields);
  const walk = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object' && !(val instanceof Date)) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (hiddenSet.has(k)) continue;
        out[k] = walk(v);
      }
      return out;
    }
    return val;
  };
  return walk(payload) as T;
}

// -----------------------------------------------------------------------------
// 4. Dual-Level RLS SQL Context Generator (PgBouncer Transaction-Safe SET LOCAL)
// -----------------------------------------------------------------------------
export function buildRlsSetLocalStatements(ctx: {
  tenantId: string;
  activeCompanyId: string;
  allowedCompanyIds: string[];
}): string[] {
  const uuidRe = /^[0-9a-f-]{36}$/i;
  if (!uuidRe.test(ctx.tenantId) || !uuidRe.test(ctx.activeCompanyId)) {
    throw new Error('INVALID_RLS_UUID');
  }
  for (const id of ctx.allowedCompanyIds) {
    if (!uuidRe.test(id)) throw new Error('INVALID_RLS_UUID');
  }
  return [
    `SET LOCAL app.tenant_id = '${ctx.tenantId}'`,
    `SET LOCAL app.active_company_id = '${ctx.activeCompanyId}'`,
    `SET LOCAL app.allowed_company_ids = '${ctx.allowedCompanyIds.join(',')}'`,
  ];
}

// -----------------------------------------------------------------------------
// 5. Companies Act Rule 3(1) Hash-Chained Append-Only Audit Edit Log
// -----------------------------------------------------------------------------
export interface AuditEventRecord {
  id: number;
  tenantId: string;
  companyId: string | null;
  actorType: 'TENANT_USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
  actorId: string | null;
  impersonatedByAdminId?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: unknown;
  newValues?: unknown;
  prevHash: string;
  entryHash: string;
  occurredAt: string;
}

const GENESIS_HASH = '0'.repeat(64);

export class AuditLogChain {
  private readonly events: AuditEventRecord[] = [];

  append(input: Omit<AuditEventRecord, 'id' | 'prevHash' | 'entryHash' | 'occurredAt'>): AuditEventRecord {
    const prevHash = this.events.length > 0 ? this.events[this.events.length - 1]!.entryHash : GENESIS_HASH;
    const occurredAt = new Date().toISOString();
    const id = this.events.length + 1;
    const canonical = JSON.stringify({
      id,
      prevHash,
      tenantId: input.tenantId,
      companyId: input.companyId,
      actorType: input.actorType,
      actorId: input.actorId,
      impersonatedByAdminId: input.impersonatedByAdminId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      oldValues: input.oldValues ?? null,
      newValues: input.newValues ?? null,
      occurredAt,
    });
    const entryHash = sha256Hex(`${prevHash}|${canonical}`);
    const rec: AuditEventRecord = { ...input, id, prevHash, entryHash, occurredAt };
    this.events.push(Object.freeze(rec));
    return rec;
  }

  /** Verifies zero tampering across the entire hash chain! */
  verifyIntegrity(): { intact: true; count: number } | { intact: false; brokenAtId: number } {
    let expectedPrev = GENESIS_HASH;
    for (const ev of this.events) {
      if (ev.prevHash !== expectedPrev) return { intact: false, brokenAtId: ev.id };
      const canonical = JSON.stringify({
        id: ev.id,
        prevHash: ev.prevHash,
        tenantId: ev.tenantId,
        companyId: ev.companyId,
        actorType: ev.actorType,
        actorId: ev.actorId,
        impersonatedByAdminId: ev.impersonatedByAdminId ?? null,
        action: ev.action,
        entityType: ev.entityType,
        entityId: ev.entityId,
        oldValues: ev.oldValues ?? null,
        newValues: ev.newValues ?? null,
        occurredAt: ev.occurredAt,
      });
      const computed = sha256Hex(`${ev.prevHash}|${canonical}`);
      if (computed !== ev.entryHash) return { intact: false, brokenAtId: ev.id };
      expectedPrev = ev.entryHash;
    }
    return { intact: true, count: this.events.length };
  }

  queryByCompany(tenantId: string, companyId: string): AuditEventRecord[] {
    return this.events.filter((e) => e.tenantId === tenantId && (e.companyId === companyId || e.companyId === null));
  }

  all(): readonly AuditEventRecord[] {
    return this.events;
  }
}

// -----------------------------------------------------------------------------
// 6. SVG Upload Sanitizer (blocks XSS & SSRF — UP-01 / Q34)
// -----------------------------------------------------------------------------
export function validateAndSanitizeSvgUpload(svgText: string, maxBytes = 2 * 1024 * 1024): {
  safe: true;
  sanitizedSvg: string;
} | { safe: false; reason: string } {
  const bytes = Buffer.byteLength(svgText, 'utf8');
  if (bytes > maxBytes) return { safe: false, reason: 'FILE_TOO_LARGE_MAX_2MB' };
  const dangerousPatterns = [
    /<script\b/i,
    /\bon[a-z]+\s*=/i,
    /<foreignObject\b/i,
    /javascript:/i,
    /data:text\/html/i,
    /(?:xlink:)?href\s*=\s*["']https?:\/\//i,
    /<!ENTITY\b/i,
  ];
  for (const re of dangerousPatterns) {
    if (re.test(svgText)) {
      return { safe: false, reason: `UNSAFE_SVG_CONTENT:${re.source}` };
    }
  }
  if (!/<svg\b/i.test(svgText)) return { safe: false, reason: 'INVALID_SVG_HEADER' };
  return { safe: true, sanitizedSvg: svgText.trim() };
}

// -----------------------------------------------------------------------------
// 7. Hybrid Logical Per-Company Backup Archive Builder (Q10)
// -----------------------------------------------------------------------------
export interface CompanyBackupManifest {
  schemaVersion: string;
  tenantId: string;
  companyId: string;
  exportedAt: string;
  tableCounts: Record<string, number>;
  sha256Checksum: string;
  payloadJsonl: string;
}

export function buildCompanyBackupArchive(
  tenantId: string,
  companyId: string,
  tables: Record<string, unknown[]>,
): CompanyBackupManifest {
  const lines: string[] = [];
  const tableCounts: Record<string, number> = {};
  for (const [table, rows] of Object.entries(tables)) {
    tableCounts[table] = rows.length;
    for (const row of rows) {
      lines.push(JSON.stringify({ table, row }));
    }
  }
  const payloadJsonl = lines.join('\n');
  return {
    schemaVersion: 'erp-backup-v1',
    tenantId,
    companyId,
    exportedAt: new Date().toISOString(),
    tableCounts,
    sha256Checksum: sha256Hex(payloadJsonl),
    payloadJsonl,
  };
}

export function verifyBackupArchive(manifest: CompanyBackupManifest): boolean {
  return sha256Hex(manifest.payloadJsonl) === manifest.sha256Checksum;
}
