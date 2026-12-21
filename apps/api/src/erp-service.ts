import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  JobWorkPattern,
  generateCompanyCode,
  isValidGstInvoiceNumber,
  roundMoney,
  type JobWorkPattern as JobWorkPatternType,
  type RbacAction,
} from '../../../packages/shared-types/src/index.ts';
import {
  validateFlowGraph,
  simulateFlowPath,
  type FlowGraph,
} from '../../../packages/flow-engine/src/index.ts';
import {
  signQrPayload,
  verifyScanGate,
  computeRemnantSplit,
  renderZplLabel,
  renderTsplLabel,
} from '../../../packages/qr-engine/src/index.ts';
import {
  assertBalanced,
  assertInvoiceMutable,
  buildGrnReceiptJournal,
  buildJobWorkReturnJournal,
  buildPurchaseBillJournal,
  buildQcDecisionJournal,
  computeAbnormalLoss,
  computeLandedUnitCost,
  computeMsmeDueDate,
} from '../../../packages/posting-contracts/src/index.ts';
import {
  buildCompanyBackupArchive,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  validateAndSanitizeSvgUpload,
  verifyPassword,
  type SessionRecord,
} from '../../../packages/platform-core/src/index.ts';
import {
  calculateAnnualDepreciation,
  computeBudgetVariance,
  consolidateWithEliminations,
  dryRunImportCsvOrTally,
  parseBankStatementCsv,
  reconcileBankStatement,
  renderA4LabelGridHtml,
  renderConfigurableInvoiceHtml,
  type PdfTemplateConfig,
} from '../../../packages/accounting-depth/src/index.ts';
import type {
  CompanyEntity,
  DocumentEntity,
  ErpDatabase,
  JournalEntryEntity,
  StockLabelEntity,
} from './db.ts';

export class ErpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class ErpService {
  readonly db: ErpDatabase;
  constructor(db: ErpDatabase) {
    this.db = db;
  }

  // ---------------------------------------------------------------------------
  // Helper: post balanced journal + audit inside single logical operation
  // ---------------------------------------------------------------------------
  private postJournal(
    ctx: SessionRecord,
    params: {
      documentId?: string;
      voucherType: JournalEntryEntity['voucherType'];
      prefix: string;
      date?: string;
      narration: string;
      lines: Array<{ account: string; partyId?: string; costCentre?: string; debit: number; credit: number }>;
      reversalOfId?: string;
    },
  ): JournalEntryEntity {
    assertBalanced(params.lines);
    const entry: JournalEntryEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      documentId: params.documentId,
      entryNumber: this.db.nextDocNumber(ctx.activeCompanyId, params.prefix, 'JE'),
      entryDate: params.date ?? new Date().toISOString().slice(0, 10),
      voucherType: params.voucherType,
      narration: params.narration,
      reversalOfId: params.reversalOfId,
      lines: params.lines.map((l) => ({
        ...l,
        debit: roundMoney(l.debit),
        credit: roundMoney(l.credit),
      })),
      postedAt: new Date().toISOString(),
    };
    this.db.journals.push(entry);
    return entry;
  }

  private mintLabel(
    ctx: SessionRecord,
    itemId: string,
    batchCode: string,
    locationId: string,
    qty: number,
    parentLabelId?: string,
  ): StockLabelEntity {
    const item = this.db.items.find((i) => i.id === itemId && i.companyId === ctx.activeCompanyId);
    if (!item) throw new ErpError(404, 'ITEM_NOT_FOUND', 'Item not found in company.');
    const seq = String(this.db.labels.length + 101).padStart(5, '0');
    const labelCode = `LB-2612-${seq}`;
    const qrPayload = signQrPayload(labelCode, this.db.qrSecret);
    const label: StockLabelEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      labelCode,
      qrPayload,
      itemId,
      batchCode,
      parentLabelId,
      locationId,
      initialQty: qty,
      remainingQty: qty,
      uom: item.primaryUom,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    this.db.labels.push(label);
    return label;
  }

  private requireQrGate(
    ctx: SessionRecord,
    input: {
      documentId?: string;
      expectedItemId: string;
      scannedPayload?: string;
      typedQty?: number;
      isOverride?: boolean;
      overrideReason?: string;
      overridePhotoRef?: string;
      approvedByUserId?: string;
      consumeQty?: boolean;
    },
  ) {
    const user = this.db.users.find((u) => u.id === ctx.userId);
    const label = input.scannedPayload
      ? this.db.labels.find((l) => l.qrPayload === input.scannedPayload && l.companyId === ctx.activeCompanyId)
      : undefined;

    const approver = input.approvedByUserId
      ? this.db.users.find((u) => u.id === input.approvedByUserId && u.tenantId === ctx.tenantId)
      : user;
    const mappedRole =
      approver?.scopeType === 'TENANT_OWNER'
        ? 'TENANT_OWNER'
        : approver?.roleName.toUpperCase().replace(/\s+/g, '_');

    const check = verifyScanGate(
      {
        scannedPayload: input.scannedPayload,
        typedQty: input.typedQty,
        expectedItemId: input.expectedItemId,
        labelItemId: label?.itemId,
        labelRemainingQty: input.consumeQty ? label?.remainingQty : undefined,
        isOverride: input.isOverride,
        overrideReason: input.overrideReason,
        overridePhotoS3: input.overridePhotoRef,
        approvedByRole: mappedRole,
      },
      this.db.qrSecret,
    );

    if (!check.ok) {
      throw new ErpError(422, check.code, check.message);
    }

    let remnantLabel: StockLabelEntity | undefined;
    if (check.mode === 'QR_VERIFIED' && label && input.consumeQty) {
      const split = computeRemnantSplit(label.remainingQty, check.qty);
      label.remainingQty = split.remnant;
      label.status = split.newParentStatus;
      if (split.needsRemnantLabel) {
        remnantLabel = this.mintLabel(ctx, label.itemId, label.batchCode, label.locationId, split.remnant, label.id);
      }
    }

    const proof = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      documentId: input.documentId,
      labelId: label?.id,
      scannedPayload: input.scannedPayload,
      typedQty: check.qty,
      mode: check.mode,
      overrideReason: input.overrideReason,
      overridePhotoRef: input.overridePhotoRef,
      approvedByUserId: input.isOverride ? approver?.id : undefined,
      scannedByUserId: ctx.userId,
      scannedAt: new Date().toISOString(),
    };
    this.db.scanProofs.push(proof);
    this.db.audit.append({
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      actorType: 'TENANT_USER',
      actorId: ctx.userId,
      impersonatedByAdminId: ctx.impersonatedByAdminId,
      action: check.mode === 'SUPERVISOR_OVERRIDE' ? 'QR_OVERRIDE' : 'QR_SCAN_VERIFY',
      entityType: 'STOCK_LABEL',
      entityId: label?.id ?? 'OVERRIDE',
      newValues: { typedQty: check.qty, mode: check.mode, overrideReason: input.overrideReason },
    });
    return { proof, label, remnantLabel, qty: check.qty };
  }

  private getCompany(ctx: SessionRecord): CompanyEntity {
    const c = this.db.companies.find((x) => x.id === ctx.activeCompanyId && x.tenantId === ctx.tenantId);
    if (!c) throw new ErpError(404, 'COMPANY_NOT_FOUND', 'Company not found.');
    return c;
  }

  // ---------------------------------------------------------------------------
  // 1. Auth Lifecycle (Email+Password, Self-Service Forgot/Reset, Mobile Refresh)
  // ---------------------------------------------------------------------------
  login(params: {
    email: string;
    password: string;
    companyCode?: string;
    clientType?: 'WEB' | 'MOBILE';
    deviceId?: string;
    ip?: string;
  }) {
    const email = params.email.trim().toLowerCase();
    const candidates = this.db.users.filter((u) => u.email === email && u.status !== 'REMOVED');
    let user = candidates[0];
    if (params.companyCode) {
      const targetCompany = this.db.companies.find((c) => c.companyCode === params.companyCode!.toUpperCase());
      if (targetCompany) {
        user = candidates.find((u) => u.allowedCompanyIds.includes(targetCompany.id));
      } else {
        user = undefined;
      }
    }
    if (!user) throw new ErpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');

    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      throw new ErpError(429, 'ACCOUNT_LOCKED', 'Account temporarily locked after repeated failures.');
    }
    if (user.status !== 'ACTIVE') {
      throw new ErpError(403, 'USER_DISABLED', 'Account is disabled.');
    }
    const tenant = this.db.tenants.find((t) => t.id === user.tenantId);
    if (!tenant || tenant.status === 'SUSPENDED' || tenant.status === 'DELETED') {
      throw new ErpError(403, 'TENANT_SUSPENDED', 'Organization account is suspended.');
    }

    if (!verifyPassword(params.password, user.passwordHash)) {
      user.failedLoginCount++;
      if (user.failedLoginCount >= 5) {
        user.lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }
      throw new ErpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    user.failedLoginCount = 0;
    user.lockedUntil = undefined;

    const activeCompanyId = user.primaryCompanyId ?? user.allowedCompanyIds[0]!;
    const activeCompany = this.db.companies.find((c) => c.id === activeCompanyId);
    if (!activeCompany || activeCompany.status === 'SUSPENDED' || activeCompany.status === 'ARCHIVED') {
      throw new ErpError(403, 'COMPANY_SUSPENDED', 'Company is suspended.');
    }
    const created = this.db.sessions.create({
      userId: user.id,
      tenantId: user.tenantId,
      activeCompanyId,
      allowedCompanyIds: user.allowedCompanyIds,
      scopeType: user.scopeType,
      clientType: params.clientType ?? 'WEB',
      deviceId: params.deviceId,
      ip: params.ip,
    });
    return {
      rawToken: created.rawToken,
      rawRefreshToken: created.rawRefreshToken,
      session: created.record,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        roleName: user.roleName,
        scopeType: user.scopeType,
        allowedCompanyIds: user.allowedCompanyIds,
        hiddenFields: user.hiddenFields,
      },
    };
  }

  requestPasswordReset(email: string): { resetToken: string; expiresInSeconds: number } | null {
    const user = this.db.users.find((u) => u.email === email.trim().toLowerCase() && u.status === 'ACTIVE');
    if (!user) return null; // Never reveal user existence in HTTP response!
    const raw = generateOpaqueToken(24);
    this.db.passwordResetTokens.set(sha256Hex(raw), {
      userId: user.id,
      expiresAt: Date.now() + 15 * 60 * 1000,
      used: false,
    });
    return { resetToken: raw, expiresInSeconds: 900 };
  }

  resetPasswordWithToken(rawToken: string, newPassword: string): void {
    const entry = this.db.passwordResetTokens.get(sha256Hex(rawToken));
    if (!entry || entry.used || entry.expiresAt < Date.now()) {
      throw new ErpError(400, 'INVALID_RESET_TOKEN', 'Reset link is invalid or expired.');
    }
    const user = this.db.users.find((u) => u.id === entry.userId);
    if (!user) throw new ErpError(404, 'USER_NOT_FOUND', 'User not found.');
    user.passwordHash = hashPassword(newPassword);
    entry.used = true;
    this.db.sessions.revokeAllForUser(user.id);
    this.db.audit.append({
      tenantId: user.tenantId,
      companyId: user.primaryCompanyId,
      actorType: 'TENANT_USER',
      actorId: user.id,
      action: 'PASSWORD_RESET_SELF_SERVICE',
      entityType: 'USER',
      entityId: user.id,
    });
  }

  createCompanyUser(
    ctx: SessionRecord,
    input: {
      email: string;
      fullName: string;
      password: string;
      roleName: string;
      scopeType?: 'COMPANY_USER' | 'EXTERNAL_CA';
      allowedCompanyIds?: string[];
      actions?: Partial<Record<string, RbacAction[]>>;
      hiddenFields?: string[];
    },
  ) {
    const email = input.email.trim().toLowerCase();
    const normName = input.fullName.trim().toLowerCase();
    // Q12: once a name or email is taken under a company, no one else can have it
    if (this.db.users.some((u) => u.primaryCompanyId === ctx.activeCompanyId && u.status !== 'REMOVED' && u.email === email)) {
      throw new ErpError(409, 'DUPLICATE_EMAIL', 'Email already exists in this company.');
    }
    if (this.db.users.some((u) => u.primaryCompanyId === ctx.activeCompanyId && u.status !== 'REMOVED' && u.fullName.toLowerCase() === normName)) {
      throw new ErpError(409, 'DUPLICATE_NAME', 'Name is already taken in this company.');
    }
    const newUser = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      primaryCompanyId: ctx.activeCompanyId,
      scopeType: input.scopeType ?? 'COMPANY_USER',
      email,
      fullName: input.fullName.trim(),
      passwordHash: hashPassword(input.password),
      roleName: input.roleName,
      allowedCompanyIds: input.allowedCompanyIds ?? [ctx.activeCompanyId],
      plantIds: [],
      warehouseIds: [],
      actions: input.actions ?? { '*': ['VIEW'] },
      hiddenFields: input.hiddenFields ?? [],
      status: 'ACTIVE' as const,
      failedLoginCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.db.users.push(newUser);
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'documentsCount', 0);
    this.db.audit.append({
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      actorType: 'TENANT_USER',
      actorId: ctx.userId,
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: newUser.id,
      newValues: { email, fullName: newUser.fullName, roleName: newUser.roleName, scopeType: newUser.scopeType },
    });
    return { ...newUser, passwordHash: undefined };
  }

  disableUser(ctx: SessionRecord, targetUserId: string) {
    const user = this.db.users.find((u) => u.id === targetUserId && u.tenantId === ctx.tenantId);
    if (!user) throw new ErpError(404, 'USER_NOT_FOUND', 'User not found.');
    if (user.scopeType === 'TENANT_OWNER') {
      throw new ErpError(409, ErrorCode.TENANT_OWNER_IMMUTABLE, 'Cannot disable Tenant Owner without transferring ownership.');
    }
    user.status = 'DISABLED';
    const revokedSessions = this.db.sessions.revokeAllForUser(user.id);
    this.db.audit.append({
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      actorType: 'TENANT_USER',
      actorId: ctx.userId,
      action: 'USER_DISABLED',
      entityType: 'USER',
      entityId: user.id,
      newValues: { revokedSessions },
    });
    return { userId: user.id, status: user.status, revokedSessions };
  }

  // ---------------------------------------------------------------------------
  // 2. Company Setup (Auto company_code, Policies, Safe SVG Logo)
  // ---------------------------------------------------------------------------
  createCompanyEntity(ctx: SessionRecord, input: { legalName: string; whatWeMake?: string; gstin?: string; fyStartMonth?: number }) {
    const existing = new Set(this.db.companies.map((c) => c.companyCode));
    const companyCode = generateCompanyCode(input.legalName, existing);
    const company: CompanyEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyCode,
      legalName: input.legalName,
      displayName: input.legalName,
      whatWeMake: input.whatWeMake ?? '',
      gstin: input.gstin ?? null,
      fyStartMonth: input.fyStartMonth ?? 4,
      address: '',
      bankDetails: '',
      policies: {
        negativeStockPolicy: 'BLOCK',
        enableDualUom: false,
        freightAllocationBasis: 'VALUE',
        freightAllocateOver: 'RECEIVED_QTY',
        tdsTimingPolicy: 'CREDIT_OR_PAYMENT_EARLIER',
        scrapValuationMode: 'NRV_REDUCE_WIP',
        qrMandatoryAlways: true,
        allowSupervisorQrOverride: true,
      },
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    this.db.companies.push(company);
    const plant = { id: randomUUID(), tenantId: ctx.tenantId, companyId: company.id, code: 'P1', name: 'Main Plant' };
    this.db.plants.push(plant);
    this.db.ensureVirtualLocations(ctx.tenantId, company.id, plant.id);
    const owner = this.db.users.find((u) => u.id === ctx.userId);
    if (owner && !owner.allowedCompanyIds.includes(company.id)) {
      owner.allowedCompanyIds.push(company.id);
      ctx.allowedCompanyIds.push(company.id);
    }
    this.db.bumpMeter(company.id, ctx.tenantId, 'documentsCount', 0);
    return company;
  }

  uploadCompanyLogoSvg(ctx: SessionRecord, svgText: string) {
    const check = validateAndSanitizeSvgUpload(svgText);
    if (!check.safe) throw new ErpError(400, 'UNSAFE_LOGO', check.reason);
    const company = this.getCompany(ctx);
    company.logoSvgSanitized = check.sanitizedSvg;
    return { ok: true, companyCode: company.companyCode, rasterizeNote: 'Sanitized SVG stored (300-DPI PNG rendered at PDF build).' };
  }

  // ---------------------------------------------------------------------------
  // 3. Flow Designer (DAG Validate, Simulate, Publish w/ Hard Report Block, Revert)
  // ---------------------------------------------------------------------------
  publishFlow(ctx: SessionRecord, input: { docType: string; name: string; graph: FlowGraph }) {
    const currentLive = this.db.flowVersions.find(
      (f) => f.companyId === ctx.activeCompanyId && f.docType === input.docType && f.name === input.name && f.status === 'LIVE',
    );
    const previousFields = currentLive ? currentLive.graph.nodes.flatMap((n) => n.customFields ?? []) : [];
    const activeRoles = new Set(
      this.db.users.filter((u) => u.allowedCompanyIds.includes(ctx.activeCompanyId) && u.status === 'ACTIVE').map((u) => u.roleName),
    );
    const savedReports = this.db.savedReports.filter((r) => r.companyId === ctx.activeCompanyId && r.docType === input.docType);
    const validation = validateFlowGraph(input.graph, { activeRoles, savedReports, previousFields });
    if (!validation.valid) {
      throw new ErpError(422, 'FLOW_VALIDATION_FAILED', JSON.stringify(validation.issues));
    }
    const nextVersion = currentLive ? currentLive.versionNumber + 1 : 1;
    if (currentLive) currentLive.status = 'ARCHIVED';
    const created = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: input.docType,
      name: input.name,
      versionNumber: nextVersion,
      status: 'LIVE' as const,
      graph: input.graph,
      publishedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.db.flowVersions.push(created);
    this.db.audit.append({
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      actorType: 'TENANT_USER',
      actorId: ctx.userId,
      action: 'FLOW_PUBLISHED',
      entityType: 'FLOW',
      entityId: created.id,
      newValues: { version: nextVersion, name: input.name, resolvedApprovers: validation.resolvedApprovers },
    });
    return { flow: created, validation };
  }

  simulateFlow(graph: FlowGraph, sampleContext: Record<string, unknown>) {
    return simulateFlowPath(graph, sampleContext);
  }

  // ---------------------------------------------------------------------------
  // 4. Buying Cycle: PO -> GRN (QC_HOLD + QR Labels) -> Partial QC -> 3-Way Bill -> Freight -> Pay
  // ---------------------------------------------------------------------------
  createPurchaseOrder(ctx: SessionRecord, input: { partyId: string; lines: Array<{ itemId: string; qty: number; rate: number; gstRatePct: number }> }) {
    const taxableTotal = roundMoney(input.lines.reduce((s, l) => s + l.qty * l.rate, 0));
    const taxTotal = roundMoney(input.lines.reduce((s, l) => s + (l.qty * l.rate * l.gstRatePct) / 100, 0));
    const grandTotal = roundMoney(taxableTotal + taxTotal);
    const needsOwnerApproval = taxableTotal > 500000;
    const doc: DocumentEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: 'PURCHASE_ORDER',
      docNumber: this.db.nextDocNumber(ctx.activeCompanyId, 'PO', 'PURCHASE_ORDER'),
      docDate: new Date().toISOString().slice(0, 10),
      partyId: input.partyId,
      status: needsOwnerApproval ? 'PENDING_OWNER_APPROVAL' : 'APPROVED',
      taxableTotal,
      taxTotal,
      grandTotal,
      paidAmount: 0,
      lines: input.lines,
      meta: { approvalBasis: 'TAXABLE_TOTAL', needsOwnerApproval },
      createdAt: new Date().toISOString(),
    };
    this.db.documents.push(doc);
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'documentsCount');
    for (const l of input.lines) {
      this.db.stageMovements.push({
        id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: doc.id,
        itemId: l.itemId, batchCode: doc.docNumber, fromStage: null, toStage: 'ORDERED', qty: l.qty, enteredAt: new Date().toISOString(),
      });
    }
    return doc;
  }

  createMaterialInwardGrn(ctx: SessionRecord, input: { poId?: string; partyId: string; itemId: string; receivedQty: number; unitRate: number; batchCode: string }) {
    const qcLoc = this.db.findLocation(ctx.activeCompanyId, 'QC_HOLD')!;
    const taxableTotal = roundMoney(input.receivedQty * input.unitRate);
    const doc: DocumentEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: 'GRN',
      docNumber: this.db.nextDocNumber(ctx.activeCompanyId, 'GRN', 'GRN'),
      docDate: new Date().toISOString().slice(0, 10),
      partyId: input.partyId,
      sourceDocId: input.poId,
      status: 'IN_QC_HOLD',
      taxableTotal,
      taxTotal: 0,
      grandTotal: taxableTotal,
      paidAmount: 0,
      lines: [{ itemId: input.itemId, qty: input.receivedQty, receivedQty: input.receivedQty, rate: input.unitRate, gstRatePct: 18, batchCode: input.batchCode }],
      meta: {},
      createdAt: new Date().toISOString(),
    };
    this.db.documents.push(doc);
    this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, qcLoc.id, input.itemId, input.batchCode, input.receivedQty, input.unitRate);
    const label = this.mintLabel(ctx, input.itemId, input.batchCode, qcLoc.id, input.receivedQty);
    const journal = this.postJournal(ctx, {
      documentId: doc.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `GRN ${doc.docNumber} to QC_HOLD (GRNI clearing)`,
      lines: buildGrnReceiptJournal(input.receivedQty, input.unitRate),
    });
    this.db.stageMovements.push({
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: doc.id,
      itemId: input.itemId, batchCode: input.batchCode, fromStage: 'ORDERED', toStage: 'QC_HOLD', qty: input.receivedQty, enteredAt: new Date().toISOString(),
    });
    const item = this.db.items.find((i) => i.id === input.itemId)!;
    const company = this.getCompany(ctx);
    const labelData = {
      companyName: company.legalName,
      itemName: item.name,
      batchCode: input.batchCode,
      qtyText: `${input.receivedQty} ${item.primaryUom}`,
      labelCode: label.labelCode,
      qrPayload: label.qrPayload,
    };
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'documentsCount');
    return {
      grn: doc,
      journal,
      label,
      zpl: renderZplLabel(labelData),
      tspl: renderTsplLabel(labelData),
    };
  }

  recordQcDecision(ctx: SessionRecord, input: {
    grnId: string;
    acceptedQty: number;
    rejectedQty: number;
    scannedPayload?: string;
    typedQty?: number;
    isOverride?: boolean;
    overrideReason?: string;
    overridePhotoRef?: string;
  }) {
    const grn = this.db.documents.find((d) => d.id === input.grnId && d.companyId === ctx.activeCompanyId);
    if (!grn) throw new ErpError(404, 'GRN_NOT_FOUND', 'GRN not found.');
    const line = grn.lines[0]!;
    const total = roundMoney(input.acceptedQty + input.rejectedQty);
    const gate = this.requireQrGate(ctx, {
      documentId: grn.id,
      expectedItemId: line.itemId,
      scannedPayload: input.scannedPayload,
      typedQty: input.typedQty,
      isOverride: input.isOverride,
      overrideReason: input.overrideReason,
      overridePhotoRef: input.overridePhotoRef,
    });
    if (gate.qty !== total) {
      throw new ErpError(422, 'QTY_MISMATCH', `Scanned/typed qty (${gate.qty}) must equal accepted+rejected (${total}).`);
    }

    const qcLoc = this.db.findLocation(ctx.activeCompanyId, 'QC_HOLD')!;
    const rawLoc = this.db.findLocation(ctx.activeCompanyId, 'RAW_STORE')!;
    const rejLoc = this.db.findLocation(ctx.activeCompanyId, 'REJECTED')!;
    this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, qcLoc.id, line.itemId, line.batchCode!, -total, line.rate);
    if (input.acceptedQty > 0) {
      this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, rawLoc.id, line.itemId, line.batchCode!, input.acceptedQty, line.rate);
      this.db.stageMovements.push({
        id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: grn.id,
        itemId: line.itemId, batchCode: line.batchCode!, fromStage: 'QC_HOLD', toStage: 'RAW_STORE', qty: input.acceptedQty, enteredAt: new Date().toISOString(),
      });
    }
    if (input.rejectedQty > 0) {
      this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, rejLoc.id, line.itemId, line.batchCode!, input.rejectedQty, line.rate);
      this.db.stageMovements.push({
        id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: grn.id,
        itemId: line.itemId, batchCode: line.batchCode!, fromStage: 'QC_HOLD', toStage: 'REJECTED', qty: input.rejectedQty, enteredAt: new Date().toISOString(),
      });
    }
    grn.status = input.rejectedQty > 0 ? 'QC_PARTIAL_REJECT' : 'QC_ACCEPTED';
    const journal = this.postJournal(ctx, {
      documentId: grn.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `QC decision for ${grn.docNumber}: ${input.acceptedQty} accepted, ${input.rejectedQty} rejected`,
      lines: buildQcDecisionJournal(input.acceptedQty, input.rejectedQty, line.rate),
    });
    return { grn, journal, scanProof: gate.proof };
  }

  postPurchaseBill(ctx: SessionRecord, input: {
    grnId: string;
    billedQty: number;
    unitRate: number;
    gstRatePct: number;
    tdsRatePct?: number;
    debitNoteForShortage?: boolean;
    billDate?: string;
  }) {
    const grn = this.db.documents.find((d) => d.id === input.grnId && d.companyId === ctx.activeCompanyId);
    if (!grn) throw new ErpError(404, 'GRN_NOT_FOUND', 'GRN not found.');
    const receivedQty = grn.lines[0]!.receivedQty ?? grn.lines[0]!.qty;
    let built;
    try {
      built = buildPurchaseBillJournal({
        receivedQty,
        billedQty: input.billedQty,
        unitRate: input.unitRate,
        gstRatePct: input.gstRatePct,
        tdsRatePct: input.tdsRatePct,
        debitNoteForShortage: input.debitNoteForShortage,
      });
    } catch (e) {
      throw new ErpError(422, ErrorCode.OVERBILL_BLOCKED_GST_16_2_B, (e as Error).message);
    }

    const company = this.getCompany(ctx);
    const tdsWarning =
      company.policies.tdsTimingPolicy === 'PAYMENT_ONLY_OVERRIDE'
        ? 'WARNING: Indian Income Tax law requires TDS at credit or payment, whichever is earlier.'
        : undefined;
    const party = this.db.parties.find((p) => p.id === grn.partyId);
    const billDate = input.billDate ?? new Date().toISOString().slice(0, 10);
    const msme = party
      ? computeMsmeDueDate(billDate, party.msmeCategory, party.msmeWrittenAgreement, party.paymentTermsDays)
      : null;

    const bill: DocumentEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: 'PURCHASE_BILL',
      docNumber: this.db.nextDocNumber(ctx.activeCompanyId, 'PB', 'PURCHASE_BILL'),
      docDate: billDate,
      partyId: grn.partyId,
      sourceDocId: grn.id,
      status: 'POSTED',
      taxableTotal: roundMoney(receivedQty * input.unitRate),
      taxTotal: roundMoney((receivedQty * input.unitRate * input.gstRatePct) / 100),
      grandTotal: built.netPayable,
      paidAmount: 0,
      lines: [{ itemId: grn.lines[0]!.itemId, qty: receivedQty, rate: input.unitRate, gstRatePct: input.gstRatePct }],
      meta: { tdsAmount: built.tdsAmount, msme, tdsWarning },
      createdAt: new Date().toISOString(),
    };
    this.db.documents.push(bill);
    const journal = this.postJournal(ctx, {
      documentId: bill.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      date: billDate,
      narration: `Purchase Bill ${bill.docNumber} (3-way matched against ${grn.docNumber})`,
      lines: built.lines.map((l) => ({ ...l, partyId: l.account === 'AP_SUPPLIER' ? grn.partyId : undefined })),
    });
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'documentsCount');
    return { bill, journal, msme, tdsWarning };
  }

  applyFreightLandedCost(ctx: SessionRecord, input: { grnId: string; freightBill: number; gtaRcm5Pct?: boolean }) {
    const grn = this.db.documents.find((d) => d.id === input.grnId && d.companyId === ctx.activeCompanyId);
    if (!grn) throw new ErpError(404, 'GRN_NOT_FOUND', 'GRN not found.');
    const line = grn.lines[0]!;
    const receivedQty = line.receivedQty ?? line.qty;
    const landed = computeLandedUnitCost({
      receivedQty,
      goodsRate: line.rate,
      freightBill: input.freightBill,
      gtaRcm5Pct: input.gtaRcm5Pct,
    });
    const rawLoc = this.db.findLocation(ctx.activeCompanyId, 'RAW_STORE')!;
    const bal = this.db.stockBalances.find(
      (b) => b.companyId === ctx.activeCompanyId && b.locationId === rawLoc.id && b.itemId === line.itemId && b.batchCode === line.batchCode,
    );
    if (bal) bal.avgUnitCost = landed.unitCost;
    const journal = this.postJournal(ctx, {
      documentId: grn.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `Landed freight ₹${input.freightBill} capitalized onto ${grn.docNumber}`,
      lines: landed.lines,
    });
    return { ...landed, journal };
  }

  // ---------------------------------------------------------------------------
  // 5. Outsourced / Job Work (All 5 Patterns + Vendor A->B + ITC-04 + Printed Challan QR)
  // ---------------------------------------------------------------------------
  dispatchJobWork(ctx: SessionRecord, input: {
    pattern: JobWorkPatternType;
    toVendorPartyId: string;
    fromVendorPartyId?: string;
    itemId: string;
    batchCode: string;
    qty: number;
    unitCost: number;
    materialType: 'INPUT' | 'CAPITAL_GOOD';
    allowedLossPct?: number;
    scrapMode?: 'RETURN_TO_FACTORY' | 'KEEP_FREE' | 'DEDUCT_OR_SELL';
    scannedPayload?: string;
    typedQty?: number;
  }) {
    const gate = this.requireQrGate(ctx, {
      expectedItemId: input.itemId,
      scannedPayload: input.scannedPayload,
      typedQty: input.typedQty,
      consumeQty: !input.fromVendorPartyId,
    });
    const challanDate = new Date().toISOString().slice(0, 10);
    const due = new Date(`${challanDate}T00:00:00Z`);
    due.setUTCFullYear(due.getUTCFullYear() + (input.materialType === 'CAPITAL_GOOD' ? 3 : 1));
    const itc04DueDate = due.toISOString().slice(0, 10);

    const doc: DocumentEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: 'JOB_WORK_CHALLAN',
      docNumber: this.db.nextDocNumber(ctx.activeCompanyId, 'JWC', 'JOB_WORK_CHALLAN'),
      docDate: challanDate,
      partyId: input.toVendorPartyId,
      status: 'OPEN',
      taxableTotal: roundMoney(gate.qty * input.unitCost),
      taxTotal: 0,
      grandTotal: roundMoney(gate.qty * input.unitCost),
      paidAmount: 0,
      lines: [{ itemId: input.itemId, qty: gate.qty, rate: input.unitCost, gstRatePct: 0, batchCode: input.batchCode }],
      meta: { pattern: input.pattern, fromVendorPartyId: input.fromVendorPartyId },
      createdAt: new Date().toISOString(),
    };
    this.db.documents.push(doc);

    const challanQrCode = signQrPayload(`JWC-${String(this.db.jobWorkChallans.length + 101).padStart(5, '0')}`, this.db.qrSecret);
    const challan = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      documentId: doc.id,
      pattern: input.pattern,
      fromVendorPartyId: input.fromVendorPartyId,
      toVendorPartyId: input.toVendorPartyId,
      materialType: input.materialType,
      challanDate,
      itc04DueDate,
      allowedLossPct: input.allowedLossPct ?? 1.5,
      scrapMode: input.scrapMode ?? 'RETURN_TO_FACTORY',
      challanQrCode,
      itemId: input.itemId,
      batchCode: input.batchCode,
      sentQty: gate.qty,
      returnedQty: 0,
      unitCost: input.unitCost,
      status: 'OPEN' as const,
    };
    this.db.jobWorkChallans.push(challan);

    const journal = this.postJournal(ctx, {
      documentId: doc.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `Job Work Challan ${doc.docNumber} (${input.pattern}) -> Vendor (ownership retained, NOT a sale)`,
      lines: [
        { account: 'INV_JOB_WORK_VENDOR', debit: doc.taxableTotal, credit: 0, partyId: input.toVendorPartyId },
        { account: input.fromVendorPartyId ? 'INV_JOB_WORK_VENDOR' : 'INV_RAW_STORE', debit: 0, credit: doc.taxableTotal, partyId: input.fromVendorPartyId },
      ],
    });
    this.db.stageMovements.push({
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: doc.id,
      itemId: input.itemId, batchCode: input.batchCode,
      fromStage: input.fromVendorPartyId ? 'JOB_WORK' : 'RAW_STORE',
      toStage: 'JOB_WORK',
      qty: gate.qty,
      enteredAt: new Date().toISOString(),
    });
    return { challan, document: doc, journal, remnantLabel: gate.remnantLabel };
  }

  receiveJobWorkReturn(ctx: SessionRecord, input: {
    challanId: string;
    returnedQty: number;
    processingCharge: number;
    gstOnServicePct: number;
    tds194cPct?: number;
    scrapDeductedByVendor?: number;
    scannedChallanQr?: string;
  }) {
    const ch = this.db.jobWorkChallans.find((c) => c.id === input.challanId && c.companyId === ctx.activeCompanyId);
    if (!ch) throw new ErpError(404, 'CHALLAN_NOT_FOUND', 'Job Work challan not found.');
    // Q46: Verify printed outward challan QR on return!
    if (!input.scannedChallanQr || input.scannedChallanQr !== ch.challanQrCode) {
      throw new ErpError(422, ErrorCode.QR_VERIFICATION_REQUIRED, 'Must scan printed outward Job Work Challan QR on return.');
    }
    const materialValue = roundMoney(input.returnedQty * ch.unitCost);
    const lines = buildJobWorkReturnJournal({
      materialValue,
      processingCharge: input.processingCharge,
      gstOnServicePct: input.gstOnServicePct,
      tds194cPct: input.tds194cPct,
      scrapDeductedByVendor: input.scrapDeductedByVendor,
    });
    ch.returnedQty = roundMoney(ch.returnedQty + input.returnedQty, 4);
    ch.status = ch.returnedQty >= ch.sentQty ? 'CLOSED' : 'PARTIALLY_RETURNED';

    const journal = this.postJournal(ctx, {
      documentId: ch.documentId,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `Job Work return (${input.returnedQty}) & service bill capitalization`,
      lines: lines.map((l) => ({ ...l, partyId: l.account === 'AP_JOB_WORKER' || l.account === 'INV_JOB_WORK_VENDOR' ? ch.toVendorPartyId : undefined })),
    });
    this.db.stageMovements.push({
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, documentId: ch.documentId,
      itemId: ch.itemId, batchCode: ch.batchCode, fromStage: 'JOB_WORK', toStage: 'QC_HOLD', qty: input.returnedQty, enteredAt: new Date().toISOString(),
    });
    return { challan: ch, journal };
  }

  // ---------------------------------------------------------------------------
  // 6. Sales Invoice (Rule 46 <= 16 chars, IRN 24h Lock, PDF Preview & wa.me Share)
  // ---------------------------------------------------------------------------
  createTaxInvoice(ctx: SessionRecord, input: {
    partyId: string;
    itemId: string;
    qty: number;
    saleRate: number;
    costPerUnit: number;
    gstRatePct: number;
    generateIrn?: boolean;
  }) {
    if (!this.db.parties.some((p) => p.id === input.partyId && p.companyId === ctx.activeCompanyId)) {
      throw new ErpError(404, 'PARTY_NOT_FOUND', 'Customer not found in active company.');
    }
    if (!this.db.items.some((i) => i.id === input.itemId && i.companyId === ctx.activeCompanyId)) {
      throw new ErpError(404, 'ITEM_NOT_FOUND', 'Item not found in active company.');
    }
    const docNumber = this.db.nextDocNumber(ctx.activeCompanyId, 'INV', 'TAX_INVOICE');
    if (!isValidGstInvoiceNumber(docNumber)) {
      throw new ErpError(400, 'INVALID_INVOICE_NO', 'Invoice number violates GST Rule 46 (max 16 chars).');
    }
    const taxable = roundMoney(input.qty * input.saleRate);
    const gst = roundMoney(taxable * (input.gstRatePct / 100));
    const total = roundMoney(taxable + gst);
    const cogs = roundMoney(input.qty * input.costPerUnit);
    const margin = roundMoney(taxable - cogs);

    const irnNumber = input.generateIrn ? sha256Hex(`${ctx.activeCompanyId}:${docNumber}:${Date.now()}`).toUpperCase() : undefined;
    const inv: DocumentEntity = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      docType: 'TAX_INVOICE',
      docNumber,
      docDate: new Date().toISOString().slice(0, 10),
      partyId: input.partyId,
      status: 'POSTED',
      taxableTotal: taxable,
      taxTotal: gst,
      grandTotal: total,
      paidAmount: 0,
      lines: [{ itemId: input.itemId, qty: input.qty, rate: input.saleRate, gstRatePct: input.gstRatePct }],
      irnNumber,
      irnAckNo: irnNumber ? `ACK-${Date.now().toString().slice(-8)}` : undefined,
      irnGeneratedAt: irnNumber ? new Date().toISOString() : undefined,
      irnQrPayload: irnNumber ? `GSTIRN:${docNumber}:${irnNumber.slice(0, 12)}` : undefined,
      meta: { cogs, margin, marginPct: taxable > 0 ? roundMoney((margin / taxable) * 100, 1) : 0 },
      createdAt: new Date().toISOString(),
    };
    this.db.documents.push(inv);
    if (input.generateIrn) this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'gspApiCalls');
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'documentsCount');

    const journal = this.postJournal(ctx, {
      documentId: inv.id,
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `Tax Invoice ${docNumber} (+ COGS ₹${cogs})`,
      lines: [
        { account: 'AR_CUSTOMER', debit: total, credit: 0, partyId: input.partyId },
        { account: 'SALES_REVENUE', debit: 0, credit: taxable },
        { account: 'GST_OUTPUT', debit: 0, credit: gst },
        { account: 'COGS', debit: cogs, credit: 0 },
        { account: 'INV_FG_STORE', debit: 0, credit: cogs },
      ],
    });
    const party = this.db.parties.find((p) => p.id === input.partyId);
    const waText = encodeURIComponent(`Tax Invoice ${docNumber} for INR ${total.toFixed(2)} — thank you for your business.`);
    return {
      invoice: inv,
      journal,
      shareLinks: {
        pdfDownloadUrl: `/api/invoices/${inv.id}/pdf-preview`,
        whatsappRedirectUrl: `https://wa.me/${party?.phone ? '91' + party.phone : ''}?text=${waText}`,
      },
    };
  }

  attemptInvoiceAmendment(ctx: SessionRecord, invoiceId: string) {
    const inv = this.db.documents.find((d) => d.id === invoiceId && d.companyId === ctx.activeCompanyId);
    if (!inv) throw new ErpError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
    try {
      assertInvoiceMutable(inv.irnGeneratedAt ? new Date(inv.irnGeneratedAt) : null);
    } catch (e) {
      throw new ErpError(422, ErrorCode.IRN_LOCKED_24H, (e as Error).message);
    }
    return { allowed: true, docNumber: inv.docNumber };
  }

  // ---------------------------------------------------------------------------
  // 7. Production Abnormal Loss, Fixed Assets, Budgets, Consolidation, Backup, DPDP
  // ---------------------------------------------------------------------------
  recordProductionOutput(ctx: SessionRecord, input: {
    stdMaterialQty: number;
    allowedNormalLossPct: number;
    actualUsedQty: number;
    steelUnitCost: number;
    outputBoxes: number;
    costPerBox: number;
  }) {
    const loss = computeAbnormalLoss({
      stdMaterialQty: input.stdMaterialQty,
      allowedNormalLossPct: input.allowedNormalLossPct,
      actualUsedQty: input.actualUsedQty,
      unitCost: input.steelUnitCost,
    });
    const fgValue = roundMoney(input.outputBoxes * input.costPerBox);
    const lines: Array<{ account: string; debit: number; credit: number }> = [
      { account: 'INV_FG_STORE', debit: fgValue, credit: 0 },
      { account: 'WIP_CONTROL', debit: 0, credit: fgValue },
    ];
    if (loss.abnormalLossInr > 0) {
      lines.push({ account: 'ABNORMAL_LOSS_EXP', debit: loss.abnormalLossInr, credit: 0 });
      lines.push({ account: 'WIP_CONTROL', debit: 0, credit: loss.abnormalLossInr });
    }
    const journal = this.postJournal(ctx, {
      voucherType: 'AUTO_POST',
      prefix: 'JV',
      narration: `Production output ${input.outputBoxes} pcs (abnormal loss ₹${loss.abnormalLossInr})`,
      lines,
    });
    return { loss, fgValue, journal };
  }

  runFixedAssetDepreciation(ctx: SessionRecord, assetId: string) {
    const asset = this.db.fixedAssets.find((a) => a.id === assetId && a.companyId === ctx.activeCompanyId);
    if (!asset) throw new ErpError(404, 'ASSET_NOT_FOUND', 'Fixed asset not found.');
    const depBase = asset.costInr - asset.salvageValueInr;
    const bookDep =
      asset.method === 'SLM'
        ? roundMoney(depBase / asset.usefulLifeYears)
        : roundMoney((asset.costInr - asset.accumulatedDepInr) * (1 - (asset.salvageValueInr / asset.costInr) ** (1 / asset.usefulLifeYears)));
    const itDep = roundMoney(asset.itWdValueInr * (asset.itBlockRatePct / 100));
    asset.accumulatedDepInr = roundMoney(asset.accumulatedDepInr + bookDep);
    asset.itWdValueInr = roundMoney(asset.itWdValueInr - itDep);
    const journal = this.postJournal(ctx, {
      voucherType: 'JOURNAL',
      prefix: 'JV',
      narration: `Depreciation ${asset.code} (Schedule II ${asset.method} ₹${bookDep}, IT Act WDV ₹${itDep})`,
      lines: [
        { account: 'DEPRECIATION_EXP', debit: bookDep, credit: 0 },
        { account: 'ACCUMULATED_DEP', debit: 0, credit: bookDep },
      ],
    });
    return { asset, bookDep, itDep, journal };
  }

  getFinancialStatements(ctx: SessionRecord) {
    const balances = new Map<string, number>();
    for (const je of this.db.journals.filter((j) => j.companyId === ctx.activeCompanyId)) {
      for (const l of je.lines) {
        balances.set(l.account, roundMoney((balances.get(l.account) ?? 0) + l.debit - l.credit));
      }
    }
    const trialBalance = [...balances.entries()].map(([account, net]) => ({
      account,
      debit: net > 0 ? net : 0,
      credit: net < 0 ? Math.abs(net) : 0,
    }));
    const totalDr = roundMoney(trialBalance.reduce((s, r) => s + r.debit, 0));
    const totalCr = roundMoney(trialBalance.reduce((s, r) => s + r.credit, 0));
    const sales = Math.abs(balances.get('SALES_REVENUE') ?? 0);
    const cogs = balances.get('COGS') ?? 0;
    const abnormalLoss = balances.get('ABNORMAL_LOSS_EXP') ?? 0;
    return {
      trialBalance,
      checks: { debitsEqualCredits: totalDr === totalCr, totalDr, totalCr },
      profitAndLoss: { sales, cogs, grossProfit: roundMoney(sales - cogs), abnormalLoss, netProfitBeforeOpex: roundMoney(sales - cogs - abnormalLoss) },
    };
  }

  getConsolidatedTenantSummary(tenantId: string) {
    const companies = this.db.companies.filter((c) => c.tenantId === tenantId);
    let totalSales = 0;
    let totalCogs = 0;
    let totalAbnormalLoss = 0;
    const perCompany = companies.map((c) => {
      const balances = new Map<string, number>();
      for (const je of this.db.journals.filter((j) => j.companyId === c.id)) {
        for (const l of je.lines) {
          balances.set(l.account, roundMoney((balances.get(l.account) ?? 0) + l.debit - l.credit));
        }
      }
      const sales = Math.abs(balances.get('SALES_REVENUE') ?? 0);
      const cogs = balances.get('COGS') ?? 0;
      const loss = balances.get('ABNORMAL_LOSS_EXP') ?? 0;
      totalSales += sales;
      totalCogs += cogs;
      totalAbnormalLoss += loss;
      return { companyCode: c.companyCode, legalName: c.legalName, sales, cogs, abnormalLoss: loss };
    });
    return { perCompany, consolidated: { sales: roundMoney(totalSales), cogs: roundMoney(totalCogs), grossProfit: roundMoney(totalSales - totalCogs), abnormalLoss: roundMoney(totalAbnormalLoss) } };
  }

  /** DPDP Act 2023 PII anonymization while preserving 8-year immutable vouchers (Q38). */
  anonymizePartyPii(ctx: SessionRecord, partyId: string) {
    const party = this.db.parties.find((p) => p.id === partyId && p.companyId === ctx.activeCompanyId);
    if (!party) throw new ErpError(404, 'PARTY_NOT_FOUND', 'Party not found.');
    const oldSnap = { name: party.name, email: party.email, phone: party.phone };
    party.name = `ANONYMIZED-${party.id.slice(0, 8)}`;
    party.email = undefined;
    party.phone = undefined;
    party.bankDetails = undefined;
    party.anonymized = true;
    this.db.audit.append({
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      actorType: 'TENANT_USER',
      actorId: ctx.userId,
      action: 'DPDP_PII_ANONYMIZED',
      entityType: 'PARTY',
      entityId: party.id,
      oldValues: oldSnap,
      newValues: { anonymized: true, vouchersRetainedYears: 8 },
    });
    return { partyId: party.id, anonymized: true, statutoryVouchersRetained: true };
  }

  exportCompanyBackup(ctx: SessionRecord) {
    const cid = ctx.activeCompanyId;
    return buildCompanyBackupArchive(ctx.tenantId, cid, {
      company: this.db.companies.filter((c) => c.id === cid),
      items: this.db.items.filter((i) => i.companyId === cid),
      parties: this.db.parties.filter((p) => p.companyId === cid),
      documents: this.db.documents.filter((d) => d.companyId === cid),
      journals: this.db.journals.filter((j) => j.companyId === cid),
      labels: this.db.labels.filter((l) => l.companyId === cid),
      jobWorkChallans: this.db.jobWorkChallans.filter((j) => j.companyId === cid),
    });
  }

  renderInvoiceHtmlPreview(ctx: SessionRecord, invoiceId: string): string {
    const inv = this.db.documents.find((d) => d.id === invoiceId && d.companyId === ctx.activeCompanyId);
    if (!inv) throw new ErpError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
    const company = this.getCompany(ctx);
    const party = this.db.parties.find((p) => p.id === inv.partyId);
    this.db.bumpMeter(ctx.activeCompanyId, ctx.tenantId, 'pdfRendersCount');
    const tpl = this.getPdfTemplate(ctx);
    return renderConfigurableInvoiceHtml(tpl, {
      companyName: company.legalName,
      gstin: company.gstin ?? 'N/A',
      address: company.address,
      bankDetails: company.bankDetails,
      logoSvg: company.logoSvgSanitized,
      docNumber: inv.docNumber,
      docDate: inv.docDate,
      partyName: party?.name ?? 'Customer',
      taxable: inv.taxableTotal,
      gst: inv.taxTotal,
      total: inv.grandTotal,
      irn: inv.irnNumber,
      ewayBillNo: inv.ewayBillNo,
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Phase 4-6: PDF Designer, A4 QR Grid, Fixed Assets, Budgets, Bank Recon,
  //    Tally/CSV Import Dry-Run, Consolidation Eliminations & Alert Jobs
  // ---------------------------------------------------------------------------
  getPdfTemplate(ctx: SessionRecord): PdfTemplateConfig {
    return (
      this.db.pdfTemplates.get(ctx.activeCompanyId) ?? {
        layout: 'LOGO_TOP',
        accentColor: '#2f6f4f',
        showBankDetails: true,
        showEwayBill: true,
        showTerms: true,
        termsText: 'Payment due per agreed terms. Subject to Indore jurisdiction.',
      }
    );
  }

  savePdfTemplate(ctx: SessionRecord, tpl: PdfTemplateConfig): PdfTemplateConfig {
    this.db.pdfTemplates.set(ctx.activeCompanyId, tpl);
    this.db.audit.append({
      tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, actorType: 'TENANT_USER', actorId: ctx.userId,
      action: 'PDF_TEMPLATE_UPDATED', entityType: 'TEMPLATE', entityId: ctx.activeCompanyId, newValues: tpl,
    });
    return tpl;
  }

  renderA4QrLabelSheet(ctx: SessionRecord, cols: 2 | 3 | 4 = 3): string {
    const labels = this.db.labels
      .filter((l) => l.companyId === ctx.activeCompanyId)
      .map((l) => {
        const item = this.db.items.find((i) => i.id === l.itemId);
        return {
          labelCode: l.labelCode,
          itemName: item?.name ?? l.itemId,
          batchCode: l.batchCode,
          qtyText: `${l.remainingQty} ${l.uom}`,
          qrPayload: l.qrPayload,
        };
      });
    return renderA4LabelGridHtml(labels, cols);
  }

  registerFixedAsset(ctx: SessionRecord, input: {
    code: string;
    name: string;
    acquisitionDate: string;
    costInr: number;
    salvageValueInr: number;
    usefulLifeYears: number;
    method: 'SLM' | 'WDV';
    itBlockRatePct: number;
  }) {
    const asset = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      companyId: ctx.activeCompanyId,
      ...input,
      accumulatedDepInr: 0,
      itWdValueInr: input.costInr,
    };
    this.db.fixedAssets.push(asset);
    return asset;
  }

  runSchedule2AndItDepreciation(ctx: SessionRecord, assetId: string, fyEndDateIso = '2027-03-31') {
    const asset = this.db.fixedAssets.find((a) => a.id === assetId && a.companyId === ctx.activeCompanyId);
    if (!asset) throw new ErpError(404, 'ASSET_NOT_FOUND', 'Fixed asset not found.');
    const calc = calculateAnnualDepreciation({
      costInr: asset.costInr,
      salvageValueInr: asset.salvageValueInr,
      usefulLifeYears: asset.usefulLifeYears,
      method: asset.method,
      accumulatedDepInr: asset.accumulatedDepInr,
      acquisitionDateIso: asset.acquisitionDate,
      fyEndDateIso,
      itBlockRatePct: asset.itBlockRatePct,
      itOpeningWdvInr: asset.itWdValueInr,
    });
    asset.accumulatedDepInr = roundMoney(asset.accumulatedDepInr + calc.schedule2BookDepInr);
    asset.itWdValueInr = calc.closingItWdvInr;
    const journal = calc.schedule2BookDepInr > 0
      ? this.postJournal(ctx, {
          voucherType: 'JOURNAL',
          prefix: 'JV',
          narration: `Depreciation ${asset.code} (Sched II ${asset.method} ₹${calc.schedule2BookDepInr} | IT Act ₹${calc.itActDepInr}${calc.itHalfYearRuleApplied ? ' [50% half-year]' : ''})`,
          lines: [
            { account: 'DEPRECIATION_EXP', debit: calc.schedule2BookDepInr, credit: 0 },
            { account: 'ACCUMULATED_DEP', debit: 0, credit: calc.schedule2BookDepInr },
          ],
        })
      : null;
    return { asset, calc, journal };
  }

  createBudget(ctx: SessionRecord, input: { costCentre: string; periodYm: string; account: string; budgetAmountInr: number }) {
    const b = { id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, ...input };
    this.db.budgets.push(b);
    return b;
  }

  getBudgetVarianceReport(ctx: SessionRecord) {
    const budgets = this.db.budgets
      .filter((b) => b.companyId === ctx.activeCompanyId)
      .map((b) => ({ costCentre: b.costCentre, account: b.account, periodYm: b.periodYm, budgetInr: b.budgetAmountInr }));
    const actuals = this.db.journals
      .filter((j) => j.companyId === ctx.activeCompanyId)
      .flatMap((j) =>
        j.lines
          .filter((l) => l.debit > 0)
          .map((l) => ({ costCentre: l.costCentre ?? 'DEFAULT', account: l.account, periodYm: j.entryDate.slice(0, 7), actualInr: l.debit })),
      );
    return computeBudgetVariance(budgets, actuals);
  }

  reconcileBankCsv(ctx: SessionRecord, csvText: string) {
    const bankRows = parseBankStatementCsv(csvText);
    const bookEntries = this.db.documents
      .filter((d) => d.companyId === ctx.activeCompanyId && (d.docType === 'TAX_INVOICE' || d.docType === 'PURCHASE_BILL'))
      .map((d) => ({
        id: d.id,
        date: d.docDate,
        reference: d.docNumber,
        amount: d.docType === 'TAX_INVOICE' ? d.grandTotal : -d.grandTotal,
      }));
    return reconcileBankStatement(bankRows, bookEntries);
  }

  dryRunImport(ctx: SessionRecord, payload: string) {
    const validUoms = new Set(this.db.allUoms().map((u) => u.code));
    const existingSkus = new Set(this.db.items.filter((i) => i.companyId === ctx.activeCompanyId).map((i) => i.sku));
    return dryRunImportCsvOrTally(payload, validUoms, existingSkus);
  }

  getEliminatedConsolidation(tenantId: string, interCompanyTransfersInr = 0) {
    const raw = this.getConsolidatedTenantSummary(tenantId);
    const entities = raw.perCompany.map((c) => ({ companyCode: c.companyCode, sales: c.sales, purchases: 0, cogs: c.cogs }));
    return { perCompany: raw.perCompany, ...consolidateWithEliminations(entities, interCompanyTransfersInr) };
  }

  runComplianceAlerts(ctx: SessionRecord) {
    const now = Date.now();
    const itc04Warnings = this.db.jobWorkChallans
      .filter((c) => c.companyId === ctx.activeCompanyId && (c.status === 'OPEN' || c.status === 'PARTIALLY_RETURNED'))
      .map((c) => {
        const daysLeft = Math.floor((new Date(`${c.itc04DueDate}T00:00:00Z`).getTime() - now) / (1000 * 60 * 60 * 24));
        return { challanId: c.id, challanQrCode: c.challanQrCode, itc04DueDate: c.itc04DueDate, daysLeft, urgent: daysLeft <= 90 };
      });
    const staleQc = this.db.stageMovements
      .filter((m) => m.companyId === ctx.activeCompanyId && m.toStage === 'QC_HOLD')
      .map((m) => ({
        batchCode: m.batchCode,
        qty: m.qty,
        hoursInStage: roundMoney((now - new Date(m.enteredAt).getTime()) / (1000 * 60 * 60), 1),
      }));
    return { itc04Warnings, qcQueue: staleQc };
  }

  // ---------------------------------------------------------------------------
  // 9. Production-Complete CRUD, Vouchers, Ledgers, Ageing, Stock, Trace & Reports
  // ---------------------------------------------------------------------------
  createItem(ctx: SessionRecord, input: {
    sku: string; name: string; itemType: 'RAW_MATERIAL'|'SEMI_FINISHED'|'FINISHED'|'PACKING'|'CONSUMABLE'|'SCRAP'|'SERVICE'|'TRADING';
    hsnSacCode: string; gstRatePct: number; primaryUom: string; dualUomEnabled?: boolean; secondaryUom?: string;
    nominalConvFactor?: number; costingMethod?: 'WEIGHTED_AVG'|'FIFO'|'SPECIFIC_BATCH'|'STANDARD'|'JOB_PROCESS';
    standardCostInr?: number; reorderLevel?: number;
  }) {
    if (this.db.items.some((i) => i.companyId === ctx.activeCompanyId && i.sku.toLowerCase() === input.sku.trim().toLowerCase())) {
      throw new ErpError(409, 'DUPLICATE_SKU', `SKU '${input.sku}' already exists.`);
    }
    const item = {
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId,
      sku: input.sku.trim().toUpperCase(), name: input.name.trim(), itemType: input.itemType,
      hsnSacCode: input.hsnSacCode || '', gstRatePct: input.gstRatePct ?? 18,
      primaryUom: input.primaryUom || 'pcs', dualUomEnabled: Boolean(input.dualUomEnabled),
      secondaryUom: input.secondaryUom, nominalConvFactor: input.nominalConvFactor,
      costingMethod: input.costingMethod ?? 'WEIGHTED_AVG', standardCostInr: input.standardCostInr ?? 0,
      reorderLevel: input.reorderLevel ?? 0,
    };
    this.db.items.push(item);
    return item;
  }

  createParty(ctx: SessionRecord, input: {
    partyType: 'SUPPLIER'|'CUSTOMER'|'JOB_WORKER'|'TRANSPORTER'|'BOTH';
    name: string; gstin?: string; email?: string; phone?: string; paymentTermsDays?: number;
    msmeCategory?: 'NONE'|'MICRO'|'SMALL'|'MEDIUM'; udyamNumber?: string; msmeWrittenAgreement?: boolean;
    isTrustedQcExempt?: boolean; bankDetails?: string;
  }) {
    const party = {
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId,
      partyType: input.partyType, name: input.name.trim(), gstin: input.gstin || undefined,
      email: input.email || undefined, phone: input.phone || undefined,
      paymentTermsDays: input.paymentTermsDays ?? 30, msmeCategory: input.msmeCategory ?? 'NONE',
      udyamNumber: input.udyamNumber || undefined, msmeWrittenAgreement: Boolean(input.msmeWrittenAgreement),
      isTrustedQcExempt: Boolean(input.isTrustedQcExempt), bankDetails: input.bankDetails || undefined,
    };
    this.db.parties.push(party);
    return party;
  }

  createCustomUom(input: { code: string; label: string; category: 'WEIGHT'|'LENGTH'|'AREA'|'VOLUME'|'COUNT'|'PACKAGING'|'TIME'; baseFactor?: number; decimalPrec?: number }) {
    if (this.db.allUoms().some((u) => u.code.toLowerCase() === input.code.trim().toLowerCase())) {
      throw new ErpError(409, 'DUPLICATE_UOM', `UoM '${input.code}' already exists.`);
    }
    const uom = { code: input.code.trim(), label: input.label.trim(), category: input.category, baseFactor: input.baseFactor ?? 1, decimalPrec: input.decimalPrec ?? 2 };
    this.db.customUoms.push(uom);
    return uom;
  }

  updateCompanyProfileAndPolicies(ctx: SessionRecord, input: {
    displayName?: string; gstin?: string; address?: string; bankDetails?: string; whatWeMake?: string;
    policies?: Partial<CompanyEntity['policies']>;
  }) {
    const c = this.getCompany(ctx);
    if (input.displayName !== undefined) c.displayName = input.displayName;
    if (input.gstin !== undefined) c.gstin = input.gstin || null;
    if (input.address !== undefined) c.address = input.address;
    if (input.bankDetails !== undefined) c.bankDetails = input.bankDetails;
    if (input.whatWeMake !== undefined) c.whatWeMake = input.whatWeMake;
    if (input.policies) c.policies = { ...c.policies, ...input.policies };
    this.db.audit.append({
      tenantId: ctx.tenantId, companyId: c.id, actorType: 'TENANT_USER', actorId: ctx.userId,
      action: 'COMPANY_POLICY_UPDATED', entityType: 'COMPANY', entityId: c.id, newValues: input,
    });
    return c;
  }

  createLocationBin(ctx: SessionRecord, input: { plantId?: string; code: string; name: string; stageBucket: 'RAW_STORE'|'WIP'|'FG_STORE'|'QC_HOLD'|'REJECTED'|'SCRAP'|'JOB_WORK' }) {
    const plantId = input.plantId ?? this.db.plants.find((p) => p.companyId === ctx.activeCompanyId)?.id;
    if (!plantId) throw new ErpError(404, 'PLANT_NOT_FOUND', 'Plant not found.');
    const loc = {
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, plantId,
      code: input.code.trim().toUpperCase(), name: input.name.trim(), stageBucket: input.stageBucket,
      binQrCode: `BIN:${ctx.activeCompanyId.slice(0, 6)}:${input.code.trim().toUpperCase()}`,
    };
    this.db.locations.push(loc);
    return loc;
  }

  changeOwnPassword(ctx: SessionRecord, oldPassword: string, newPassword: string) {
    const user = this.db.users.find((u) => u.id === ctx.userId);
    if (!user || !verifyPassword(oldPassword, user.passwordHash)) {
      throw new ErpError(401, 'INVALID_OLD_PASSWORD', 'Current password is incorrect.');
    }
    user.passwordHash = hashPassword(newPassword);
    this.db.audit.append({
      tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, actorType: 'TENANT_USER', actorId: user.id,
      action: 'PASSWORD_CHANGED', entityType: 'USER', entityId: user.id,
    });
    return { ok: true };
  }

  updateUserAccess(ctx: SessionRecord, targetUserId: string, input: {
    roleName?: string; actions?: Partial<Record<string, RbacAction[]>>; hiddenFields?: string[];
    allowedCompanyIds?: string[]; status?: 'ACTIVE'|'DISABLED';
  }) {
    const target = this.db.users.find((u) => u.id === targetUserId && u.tenantId === ctx.tenantId);
    if (!target) throw new ErpError(404, 'USER_NOT_FOUND', 'User not found.');
    if (target.scopeType === 'TENANT_OWNER' && input.status === 'DISABLED') {
      throw new ErpError(409, ErrorCode.TENANT_OWNER_IMMUTABLE, 'Tenant Owner cannot be disabled.');
    }
    if (input.roleName) target.roleName = input.roleName;
    if (input.actions) target.actions = input.actions;
    if (input.hiddenFields) target.hiddenFields = input.hiddenFields;
    if (input.allowedCompanyIds) target.allowedCompanyIds = input.allowedCompanyIds;
    if (input.status && target.scopeType !== 'TENANT_OWNER') target.status = input.status;
    this.db.audit.append({
      tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, actorType: 'TENANT_USER', actorId: ctx.userId,
      action: 'USER_ACCESS_UPDATED', entityType: 'USER', entityId: target.id, newValues: input,
    });
    return { ...target, passwordHash: undefined };
  }

  revertFlowToVersion(ctx: SessionRecord, versionId: string) {
    const old = this.db.flowVersions.find((f) => f.id === versionId && f.companyId === ctx.activeCompanyId);
    if (!old) throw new ErpError(404, 'FLOW_NOT_FOUND', 'Flow version not found.');
    return this.publishFlow(ctx, { docType: old.docType, name: old.name, graph: structuredClone(old.graph) });
  }

  createSalesOrder(ctx: SessionRecord, input: { partyId: string; itemId: string; qty: number; rate: number; gstRatePct?: number }) {
    const gstRate = input.gstRatePct ?? 18;
    const taxable = roundMoney(input.qty * input.rate);
    const tax = roundMoney((taxable * gstRate) / 100);
    const so: DocumentEntity = {
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId,
      docType: 'SALES_ORDER', docNumber: this.db.nextDocNumber(ctx.activeCompanyId, 'SO', 'SALES_ORDER'),
      docDate: new Date().toISOString().slice(0, 10), partyId: input.partyId, status: 'CONFIRMED',
      taxableTotal: taxable, taxTotal: tax, grandTotal: roundMoney(taxable + tax), paidAmount: 0,
      lines: [{ itemId: input.itemId, qty: input.qty, rate: input.rate, gstRatePct: gstRate }], meta: {}, createdAt: new Date().toISOString(),
    };
    this.db.documents.push(so);
    return so;
  }

  postManualVoucher(ctx: SessionRecord, input: {
    voucherType: 'PAYMENT'|'RECEIPT'|'JOURNAL'|'CONTRA';
    date?: string; narration: string;
    lines: Array<{ account: string; partyId?: string; costCentre?: string; debit: number; credit: number }>;
  }) {
    const prefix = input.voucherType === 'PAYMENT' ? 'PV' : input.voucherType === 'RECEIPT' ? 'RV' : input.voucherType === 'CONTRA' ? 'CV' : 'JV';
    return this.postJournal(ctx, { voucherType: input.voucherType, prefix, date: input.date, narration: input.narration, lines: input.lines });
  }

  recordPartyPayment(ctx: SessionRecord, input: { docId: string; amount: number; mode: string; reference?: string; date?: string }) {
    const doc = this.db.documents.find((d) => d.id === input.docId && d.companyId === ctx.activeCompanyId);
    if (!doc) throw new ErpError(404, 'DOC_NOT_FOUND', 'Document not found.');
    const remaining = roundMoney(doc.grandTotal - doc.paidAmount);
    if (input.amount <= 0 || input.amount > remaining) {
      throw new ErpError(422, 'INVALID_PAYMENT_AMOUNT', `Payment must be between 0.01 and ₹${remaining}.`);
    }
    doc.paidAmount = roundMoney(doc.paidAmount + input.amount);
    if (doc.paidAmount >= doc.grandTotal) doc.status = 'PAID';
    const isReceipt = doc.docType === 'TAX_INVOICE';
    const journal = this.postJournal(ctx, {
      documentId: doc.id,
      voucherType: isReceipt ? 'RECEIPT' : 'PAYMENT',
      prefix: isReceipt ? 'RV' : 'PV',
      date: input.date,
      narration: `${isReceipt ? 'Receipt' : 'Payment'} ${input.mode} ${input.reference ?? ''} against ${doc.docNumber}`,
      lines: isReceipt
        ? [{ account: 'BANK_MAIN', debit: input.amount, credit: 0 }, { account: 'AR_CUSTOMER', debit: 0, credit: input.amount, partyId: doc.partyId }]
        : [{ account: 'AP_SUPPLIER', debit: input.amount, credit: 0, partyId: doc.partyId }, { account: 'BANK_MAIN', debit: 0, credit: input.amount }],
    });
    return { doc, remainingAfter: roundMoney(doc.grandTotal - doc.paidAmount), journal };
  }

  createCreditOrDebitNote(ctx: SessionRecord, input: {
    noteType: 'CREDIT_NOTE'|'DEBIT_NOTE'; sourceInvoiceId?: string; partyId: string;
    taxableAmount: number; gstRatePct: number; reason: string;
  }) {
    const tax = roundMoney((input.taxableAmount * input.gstRatePct) / 100);
    const total = roundMoney(input.taxableAmount + tax);
    const note: DocumentEntity = {
      id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId,
      docType: input.noteType, docNumber: this.db.nextDocNumber(ctx.activeCompanyId, input.noteType === 'CREDIT_NOTE' ? 'CN' : 'DN', input.noteType),
      docDate: new Date().toISOString().slice(0, 10), partyId: input.partyId, sourceDocId: input.sourceInvoiceId, status: 'POSTED',
      taxableTotal: input.taxableAmount, taxTotal: tax, grandTotal: total, paidAmount: 0, lines: [], meta: { reason: input.reason }, createdAt: new Date().toISOString(),
    };
    this.db.documents.push(note);
    const journal = this.postJournal(ctx, {
      documentId: note.id, voucherType: 'JOURNAL', prefix: input.noteType === 'CREDIT_NOTE' ? 'CN' : 'DN',
      narration: `${input.noteType} ${note.docNumber}: ${input.reason}`,
      lines: input.noteType === 'CREDIT_NOTE'
        ? [{ account: 'SALES_RETURN', debit: input.taxableAmount, credit: 0 }, { account: 'GST_OUTPUT', debit: tax, credit: 0 }, { account: 'AR_CUSTOMER', debit: 0, credit: total, partyId: input.partyId }]
        : [{ account: 'AP_SUPPLIER', debit: total, credit: 0, partyId: input.partyId }, { account: 'PURCHASE_RETURN', debit: 0, credit: input.taxableAmount }, { account: 'GST_INPUT', debit: 0, credit: tax }],
    });
    return { note, journal };
  }

  getPartyLedger(ctx: SessionRecord, partyId: string) {
    let running = 0;
    const rows: Array<{ date: string; entryNumber: string; narration: string; debit: number; credit: number; balance: number }> = [];
    for (const je of this.db.journals.filter((j) => j.companyId === ctx.activeCompanyId)) {
      for (const l of je.lines) {
        if (l.partyId !== partyId) continue;
        running = roundMoney(running + l.debit - l.credit);
        rows.push({ date: je.entryDate, entryNumber: je.entryNumber, narration: je.narration, debit: l.debit, credit: l.credit, balance: running });
      }
    }
    return { partyId, party: this.db.parties.find((p) => p.id === partyId), closingBalance: running, rows };
  }

  getOutstandingAndAgeing(ctx: SessionRecord) {
    const today = Date.now();
    const build = (docType: 'TAX_INVOICE'|'PURCHASE_BILL') =>
      this.db.documents
        .filter((d) => d.companyId === ctx.activeCompanyId && d.docType === docType && d.grandTotal - d.paidAmount > 0.01)
        .map((d) => {
          const party = this.db.parties.find((p) => p.id === d.partyId);
          const msme = party ? computeMsmeDueDate(d.docDate, party.msmeCategory, party.msmeWrittenAgreement, party.paymentTermsDays) : null;
          const dueMs = new Date(`${msme?.dueDateIso ?? d.docDate}T00:00:00Z`).getTime();
          const daysOverdue = Math.max(0, Math.floor((today - dueMs) / (1000 * 60 * 60 * 24)));
          return {
            docId: d.id, docNumber: d.docNumber, partyId: d.partyId, partyName: party?.name ?? 'Unknown',
            docDate: d.docDate, dueDate: msme?.dueDateIso ?? d.docDate, daysOverdue,
            outstanding: roundMoney(d.grandTotal - d.paidAmount),
            msmeCategory: party?.msmeCategory ?? 'NONE', msmeWarning: Boolean(msme?.msmeApplicable),
          };
        });
    const receivables = build('TAX_INVOICE');
    const payables = build('PURCHASE_BILL');
    return {
      receivables, payables,
      totalReceivable: roundMoney(receivables.reduce((s, r) => s + r.outstanding, 0)),
      totalPayable: roundMoney(payables.reduce((s, p) => s + p.outstanding, 0)),
    };
  }

  transferStockWithQr(ctx: SessionRecord, input: {
    itemId: string; batchCode: string; toLocationId: string; qty: number;
    scannedPayload?: string; typedQty?: number; isOverride?: boolean; overrideReason?: string; overridePhotoRef?: string;
  }) {
    const gate = this.requireQrGate(ctx, {
      expectedItemId: input.itemId, scannedPayload: input.scannedPayload, typedQty: input.typedQty,
      isOverride: input.isOverride, overrideReason: input.overrideReason, overridePhotoRef: input.overridePhotoRef,
      consumeQty: false,
    });
    const fromLocId = gate.label?.locationId ?? this.db.findLocation(ctx.activeCompanyId, 'RAW_STORE')!.id;
    const toLoc = this.db.locations.find((l) => l.id === input.toLocationId && l.companyId === ctx.activeCompanyId);
    if (!toLoc) throw new ErpError(404, 'LOCATION_NOT_FOUND', 'Destination bin not found.');
    this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, fromLocId, input.itemId, input.batchCode, -gate.qty, 0);
    this.db.addStockBalance(ctx.tenantId, ctx.activeCompanyId, toLoc.id, input.itemId, input.batchCode, gate.qty, 0);
    if (gate.label) gate.label.locationId = toLoc.id;
    return { ok: true, fromLocationId: fromLocId, toLocationId: toLoc.id, qty: gate.qty, scanProof: gate.proof };
  }

  getBatchGenealogy(ctx: SessionRecord, batchCode: string) {
    return {
      batchCode,
      labels: this.db.labels.filter((l) => l.companyId === ctx.activeCompanyId && l.batchCode === batchCode),
      stageMovements: this.db.stageMovements.filter((m) => m.companyId === ctx.activeCompanyId && m.batchCode === batchCode),
      jobWorkChallans: this.db.jobWorkChallans.filter((j) => j.companyId === ctx.activeCompanyId && j.batchCode === batchCode),
    };
  }

  createSavedReport(ctx: SessionRecord, input: { reportName: string; docType: string; requiredFields: string[]; groupBy?: string }) {
    const r = { id: randomUUID(), tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, ...input, createdAt: new Date().toISOString() };
    this.db.savedReports.push(r);
    return r;
  }

  commitCsvImport(ctx: SessionRecord, payload: string) {
    const dry = this.dryRunImport(ctx, payload);
    if (!dry.canCommit) {
      throw new ErpError(422, 'IMPORT_HAS_ERRORS', `${dry.errorRows.length} error row(s) must be fixed before committing.`);
    }
    const created: string[] = [];
    for (const row of dry.validRows) {
      if (row.kind === 'ITEM_CSV') {
        const [sku = '', ...rest] = row.name.split(':');
        const item = this.createItem(ctx, {
          sku: sku.trim(), name: rest.join(':').trim(), itemType: 'RAW_MATERIAL', hsnSacCode: '', gstRatePct: 18,
          primaryUom: row.uom ?? 'pcs', standardCostInr: row.rate ?? 0,
        });
        created.push(item.sku);
      } else if (row.kind === 'TALLY_LEDGER') {
        const p = this.createParty(ctx, { partyType: 'BOTH', name: row.name, gstin: row.gstin });
        created.push(p.name);
      }
    }
    return { committedCount: created.length, created };
  }

  /** Blind physical stock count (QR + typed qty variance reconciliation). */
  submitBlindStockCount(ctx: SessionRecord, input: {
    itemId: string;
    batchCode: string;
    scannedPayload?: string;
    typedQty?: number;
    isOverride?: boolean;
    overrideReason?: string;
    overridePhotoRef?: string;
  }) {
    const gate = this.requireQrGate(ctx, {
      expectedItemId: input.itemId,
      scannedPayload: input.scannedPayload,
      typedQty: input.typedQty,
      isOverride: input.isOverride,
      overrideReason: input.overrideReason,
      overridePhotoRef: input.overridePhotoRef,
    });
    const locId = gate.label?.locationId ?? this.db.findLocation(ctx.activeCompanyId, 'RAW_STORE')!.id;
    const bal = this.db.stockBalances.find(
      (b) => b.companyId === ctx.activeCompanyId && b.locationId === locId && b.itemId === input.itemId && b.batchCode === input.batchCode,
    );
    const systemQty = bal?.onHandQty ?? 0;
    const varianceQty = roundMoney(gate.qty - systemQty, 4);
    this.db.audit.append({
      tenantId: ctx.tenantId, companyId: ctx.activeCompanyId, actorType: 'TENANT_USER', actorId: ctx.userId,
      action: 'BLIND_STOCK_COUNT', entityType: 'STOCK_BALANCE', entityId: `${input.itemId}:${input.batchCode}`,
      oldValues: { systemQty }, newValues: { countedQty: gate.qty, varianceQty },
    });
    return { itemId: input.itemId, batchCode: input.batchCode, systemQty, countedQty: gate.qty, varianceQty, scanProof: gate.proof };
  }

  /** Dynamic Report Builder runner + CSV exporter (also respects includeInReports on flow fields). */
  runSavedReport(ctx: SessionRecord, reportId?: string) {
    const rpt = reportId ? this.db.savedReports.find((r) => r.id === reportId && r.companyId === ctx.activeCompanyId) : undefined;
    const docs = this.db.documents.filter((d) => d.companyId === ctx.activeCompanyId);
    const runs = this.db.flowRuns.filter((r) => r.companyId === ctx.activeCompanyId);
    const reportableKeys: string[] = [];
    for (const fv of this.db.flowVersions.filter((f) => f.companyId === ctx.activeCompanyId)) {
      for (const n of fv.graph.nodes ?? []) {
        for (const fd of n.fieldDefs ?? []) {
          if (fd.rules?.includeInReports && !reportableKeys.includes(fd.key)) reportableKeys.push(fd.key);
        }
      }
    }
    const rows: Array<Record<string, unknown>> = docs.map((d) => ({
      docType: d.docType,
      docNumber: d.docNumber,
      docDate: d.docDate,
      status: d.status,
      taxableTotal: d.taxableTotal,
      grandTotal: d.grandTotal,
    }));
    const csvSafe = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    if (reportableKeys.length > 0 && runs.length > 0) {
      const flowRows = runs.map((r) => {
        const merged: Record<string, unknown> = {};
        for (const e of r.entries) Object.assign(merged, e.values);
        const rec: Record<string, unknown> = {
          docType: 'FLOW_RUN',
          docNumber: r.id,
          docDate: r.createdAt.slice(0, 10),
          status: r.status,
          taxableTotal: '',
          grandTotal: '',
        };
        for (const k of reportableKeys) rec[k] = merged[k] ?? '';
        return rec;
      });
      rows.push(...flowRows);
    }
    const cols = ['docType', 'docNumber', 'docDate', 'status', 'taxableTotal', 'grandTotal', ...reportableKeys];
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvSafe(r[c])).join(','))].join('\n');
    return { reportName: rpt?.reportName ?? 'All Documents & Flow Fields Summary', rowCount: rows.length, rows, csv, reportableFlowFields: reportableKeys };
  }
}
