import { randomUUID } from 'node:crypto';
import {
  PRE_SEEDED_UOMS,
  PostingTrigger,
  generateCompanyCode,
  type CostingMethod,
  type JobWorkPattern,
  type RbacAction,
  type UomDef,
} from '../../../packages/shared-types/src/index.ts';
import type { FlowGraph, SavedReportDep } from '../../../packages/flow-engine/src/index.ts';
import {
  AuditLogChain,
  SessionStore,
  hashPassword,
} from '../../../packages/platform-core/src/index.ts';
import type { SaasPlanConfig } from '../../../packages/saas-pricing-engine/src/index.ts';
import type { PdfTemplateConfig } from '../../../packages/accounting-depth/src/index.ts';

export interface StatutoryRulesConfig {
  defaultCostingMethod: CostingMethod;
  tds194cSingleThresholdInr: number;
  tds194cAggThresholdInr: number;
  tds194cCompanyPct: number;
  tds194qThresholdInr: number;
  tds194qRatePct: number;
  msmeDefaultDays: number;
  msmeWrittenDays: number;
  itc04InputDays: number;
  itc04CapitalDays: number;
  irnCancelWindowHours: number;
  auditRetentionYears: number;
}

export interface MenuItemConfig {
  key: string;
  label: string;
  visible: boolean;
}

export interface CompanyPolicies {
  negativeStockPolicy: 'BLOCK' | 'WARN_AND_ALLOW';
  enableDualUom: boolean;
  freightAllocationBasis: 'WEIGHT' | 'QTY' | 'VALUE' | 'MANUAL';
  freightAllocateOver: 'RECEIVED_QTY' | 'BILLED_QTY';
  tdsTimingPolicy: 'CREDIT_OR_PAYMENT_EARLIER' | 'PAYMENT_ONLY_OVERRIDE';
  scrapValuationMode: 'NRV_REDUCE_WIP' | 'ZERO_VALUE_MEMO';
  qrMandatoryAlways: boolean;
  allowSupervisorQrOverride: boolean;
  statutoryRules?: StatutoryRulesConfig;
  menuConfig?: MenuItemConfig[];
}

export interface TenantEntity {
  id: string;
  name: string;
  status: 'ACTIVE' | 'GRACE' | 'SUSPENDED' | 'PENDING_DELETE' | 'DELETED';
  createdAt: string;
}

export interface CompanyEntity {
  id: string;
  tenantId: string;
  companyCode: string;
  legalName: string;
  displayName: string;
  whatWeMake: string;
  gstin: string | null;
  fyStartMonth: number;
  address: string;
  bankDetails: string;
  logoSvgSanitized?: string;
  policies: CompanyPolicies;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING_DELETE' | 'ARCHIVED';
  createdAt: string;
}

export interface PlantEntity {
  id: string;
  tenantId: string;
  companyId: string;
  code: string;
  name: string;
}

export interface LocationEntity {
  id: string;
  tenantId: string;
  companyId: string;
  plantId: string;
  code: string;
  name: string;
  stageBucket:
    | 'IN_TRANSIT_IN'
    | 'QC_HOLD'
    | 'RAW_STORE'
    | 'WIP'
    | 'JOB_WORK'
    | 'FG_STORE'
    | 'REJECTED'
    | 'SCRAP'
    | 'DISPATCH_TRANSIT';
  vendorPartyId?: string;
  binQrCode: string;
}

export interface TenantUserEntity {
  id: string;
  tenantId: string;
  primaryCompanyId: string | null;
  scopeType: 'TENANT_OWNER' | 'COMPANY_USER' | 'EXTERNAL_CA';
  email: string;
  fullName: string;
  passwordHash: string;
  roleName: string;
  allowedCompanyIds: string[];
  plantIds: string[];
  warehouseIds: string[];
  actions: Partial<Record<string, RbacAction[]>>;
  hiddenFields: string[];
  status: 'ACTIVE' | 'DISABLED' | 'REMOVED';
  failedLoginCount: number;
  lockedUntil?: string;
  createdAt: string;
}

export interface PlatformAdminEntity {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
  mfaEnabled: boolean;
  mfaSecret?: string;
  isActive: boolean;
  createdAt: string;
}

export interface PartyEntity {
  id: string;
  tenantId: string;
  companyId: string;
  partyType: 'SUPPLIER' | 'CUSTOMER' | 'JOB_WORKER' | 'TRANSPORTER' | 'BOTH';
  name: string;
  gstin?: string;
  email?: string;
  phone?: string;
  paymentTermsDays: number;
  msmeCategory: 'NONE' | 'MICRO' | 'SMALL' | 'MEDIUM';
  udyamNumber?: string;
  msmeWrittenAgreement: boolean;
  isTrustedQcExempt: boolean;
  bankDetails?: string;
  anonymized?: boolean;
}

export interface ItemEntity {
  id: string;
  tenantId: string;
  companyId: string;
  sku: string;
  name: string;
  itemType: 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED' | 'PACKING' | 'CONSUMABLE' | 'SCRAP' | 'SERVICE' | 'TRADING';
  hsnSacCode: string;
  gstRatePct: number;
  primaryUom: string;
  dualUomEnabled: boolean;
  secondaryUom?: string;
  nominalConvFactor?: number;
  costingMethod: CostingMethod;
  standardCostInr: number;
  reorderLevel: number;
}

export interface FlowVersionEntity {
  id: string;
  tenantId: string;
  companyId: string;
  docType: string;
  name: string;
  versionNumber: number;
  status: 'DRAFT' | 'LIVE' | 'ARCHIVED';
  graph: FlowGraph;
  publishedAt?: string;
  createdAt: string;
}

export interface SavedReportEntity extends SavedReportDep {
  id: string;
  tenantId: string;
  companyId: string;
  docType: string;
  groupBy?: string;
  createdAt: string;
}

export interface StockLabelEntity {
  id: string;
  tenantId: string;
  companyId: string;
  labelCode: string;
  qrPayload: string;
  itemId: string;
  batchCode: string;
  parentLabelId?: string;
  locationId: string;
  initialQty: number;
  remainingQty: number;
  uom: string;
  status: 'PRINTED' | 'ACTIVE' | 'PARTIALLY_CONSUMED' | 'CONSUMED' | 'VOID' | 'REPLACED';
  createdAt: string;
}

export interface QrScanProofEntity {
  id: string;
  tenantId: string;
  companyId: string;
  documentId?: string;
  labelId?: string;
  scannedPayload?: string;
  typedQty: number;
  mode: 'QR_VERIFIED' | 'SUPERVISOR_OVERRIDE';
  overrideReason?: string;
  overridePhotoRef?: string;
  approvedByUserId?: string;
  scannedByUserId: string;
  scannedAt: string;
}

export interface StockBalanceEntity {
  tenantId: string;
  companyId: string;
  locationId: string;
  itemId: string;
  batchCode: string;
  onHandQty: number;
  reservedQty: number;
  avgUnitCost: number;
}

export interface StageMovementEntity {
  id: string;
  tenantId: string;
  companyId: string;
  documentId: string;
  itemId: string;
  batchCode: string;
  fromStage: string | null;
  toStage: string;
  qty: number;
  enteredAt: string;
}

export interface DocumentEntity {
  id: string;
  tenantId: string;
  companyId: string;
  docType: string;
  docNumber: string;
  docDate: string;
  partyId?: string;
  sourceDocId?: string;
  flowVersionId?: string;
  status: string;
  taxableTotal: number;
  taxTotal: number;
  grandTotal: number;
  paidAmount: number;
  lines: Array<{
    itemId: string;
    qty: number;
    receivedQty?: number;
    rate: number;
    gstRatePct: number;
    batchCode?: string;
    secondaryQty?: number;
  }>;
  irnNumber?: string;
  irnAckNo?: string;
  irnGeneratedAt?: string;
  irnQrPayload?: string;
  ewayBillNo?: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface JobWorkChallanEntity {
  id: string;
  tenantId: string;
  companyId: string;
  documentId: string;
  pattern: JobWorkPattern;
  fromVendorPartyId?: string;
  toVendorPartyId: string;
  materialType: 'INPUT' | 'CAPITAL_GOOD';
  challanDate: string;
  itc04DueDate: string;
  allowedLossPct: number;
  scrapMode: 'RETURN_TO_FACTORY' | 'KEEP_FREE' | 'DEDUCT_OR_SELL';
  challanQrCode: string;
  itemId: string;
  batchCode: string;
  sentQty: number;
  returnedQty: number;
  unitCost: number;
  status: 'OPEN' | 'PARTIALLY_RETURNED' | 'CLOSED' | 'OVERDUE_DEEMED_SUPPLY';
}

export interface JournalEntryEntity {
  id: string;
  tenantId: string;
  companyId: string;
  documentId?: string;
  entryNumber: string;
  entryDate: string;
  voucherType: 'AUTO_POST' | 'PAYMENT' | 'RECEIPT' | 'JOURNAL' | 'CONTRA' | 'REVERSAL' | 'OPENING';
  narration: string;
  reversalOfId?: string;
  lines: Array<{ account: string; partyId?: string; costCentre?: string; debit: number; credit: number }>;
  postedAt: string;
}

export interface BomEntity {
  id: string;
  tenantId: string;
  companyId: string;
  finishedItemId: string;
  version: number;
  materials: Array<{ itemId: string; qtyPerUnit: number; allowedLossPct: number }>;
  labourAndMachinePerUnit: number;
  outsideJobWorkPerUnit: number;
  expectedScrapQtyPerUnit: number;
  expectedScrapRate: number;
  estimatedTotalCostPerUnit: number;
}

export interface FixedAssetEntity {
  id: string;
  tenantId: string;
  companyId: string;
  code: string;
  name: string;
  acquisitionDate: string;
  costInr: number;
  salvageValueInr: number;
  usefulLifeYears: number;
  method: 'SLM' | 'WDV';
  itBlockRatePct: number;
  accumulatedDepInr: number;
  itWdValueInr: number;
}

export interface BudgetEntity {
  id: string;
  tenantId: string;
  companyId: string;
  costCentre: string;
  periodYm: string;
  account: string;
  budgetAmountInr: number;
}

export interface SupportAccessRequestEntity {
  id: string;
  tenantId: string;
  companyId: string;
  adminId: string;
  ticketRef: string;
  reason: string;
  requestedMinutes: number;
  approvedByOwnerId?: string;
  status: 'PENDING' | 'ACTIVE' | 'DENIED' | 'EXPIRED' | 'REVOKED';
  expiresAt?: string;
  createdAt: string;
}

export interface DeletionRequestEntity {
  id: string;
  tenantId: string;
  companyId?: string;
  requestedByAdminId?: string;
  requestedByOwnerId?: string;
  approvedByOwnerId?: string;
  backupChecksum?: string;
  reason: string;
  status: 'AWAITING_OWNER_APPROVAL' | 'COOLING_OFF' | 'CANCELLED' | 'EXECUTED';
  graceExpiresAt?: string;
  createdAt: string;
}

export interface CompanyMeterEntity {
  companyId: string;
  tenantId: string;
  periodYm: string;
  activeUsers: number;
  documentsCount: number;
  gspApiCalls: number;
  pdfRendersCount: number;
  storageGb: number;
  planCode: string;
}

export class ErpDatabase {
  readonly qrSecret: string = (() => {
    const envSecret = process.env['QR_HMAC_SECRET'];
    if (process.env['NODE_ENV'] === 'production') {
      if (!envSecret || envSecret.length < 24 || envSecret.includes('CHANGE_ME')) {
        throw new Error('FATAL: QR_HMAC_SECRET must be set to >= 24 random characters in production.');
      }
      return envSecret;
    }
    return envSecret ?? 'dev-erp-qr-hmac-secret-change-in-prod';
  })();
  readonly sessions = new SessionStore();
  readonly adminSessions = new SessionStore();
  readonly audit = new AuditLogChain();

  readonly tenants: TenantEntity[] = [];
  readonly companies: CompanyEntity[] = [];
  readonly plants: PlantEntity[] = [];
  readonly locations: LocationEntity[] = [];
  readonly users: TenantUserEntity[] = [];
  readonly platformAdmins: PlatformAdminEntity[] = [];
  readonly parties: PartyEntity[] = [];
  readonly items: ItemEntity[] = [];
  readonly customUoms: UomDef[] = [];
  readonly flowVersions: FlowVersionEntity[] = [];
  readonly flowRuns: Array<{
    id: string;
    tenantId: string;
    companyId: string;
    flowVersionId: string;
    flowName: string;
    status: 'IN_PROGRESS' | 'WAITING_APPROVAL' | 'COMPLETED' | 'REJECTED';
    currentStepIdx: number;
    entries: Array<{
      nodeId: string;
      label: string;
      values: Record<string, unknown>;
      breakdowns?: Record<string, string>;
      completedBy: string;
      completedAt: string;
    }>;
    pendingApprovals?: Array<{ fieldKey: string; approverRole: string; message: string }>;
    warnings?: Array<{ fieldKey: string; message: string }>;
    alerts?: Array<{ fieldKey: string; message: string }>;
    approvedByUserId?: string;
    approvedAt?: string;
    createdAt: string;
    completedAt?: string;
  }> = [];
  readonly savedReports: SavedReportEntity[] = [];
  readonly labels: StockLabelEntity[] = [];
  readonly scanProofs: QrScanProofEntity[] = [];
  readonly stockBalances: StockBalanceEntity[] = [];
  readonly stageMovements: StageMovementEntity[] = [];
  readonly documents: DocumentEntity[] = [];
  readonly jobWorkChallans: JobWorkChallanEntity[] = [];
  readonly journals: JournalEntryEntity[] = [];
  readonly boms: BomEntity[] = [];
  readonly fixedAssets: FixedAssetEntity[] = [];
  readonly budgets: BudgetEntity[] = [];
  readonly supportRequests: SupportAccessRequestEntity[] = [];
  readonly deletionRequests: DeletionRequestEntity[] = [];
  readonly meters: CompanyMeterEntity[] = [];
  readonly passwordResetTokens = new Map<string, { userId: string; expiresAt: number; used: boolean }>();
  readonly saasPlans: SaasPlanConfig[] = [];
  readonly docSeq = new Map<string, number>();
  readonly pdfTemplates = new Map<string, PdfTemplateConfig>();

  nextDocNumber(companyId: string, prefix: string, docType: string): string {
    const key = `${companyId}:${docType}`;
    const n = (this.docSeq.get(key) ?? 0) + 1;
    this.docSeq.set(key, n);
    const num = String(n).padStart(4, '0');
    // Rule 46: <= 16 chars for TAX_INVOICE (e.g., INV/26-27/0001 = 14 chars!)
    return `${prefix}/26-27/${num}`;
  }

  allUoms(): UomDef[] {
    return [...PRE_SEEDED_UOMS, ...this.customUoms];
  }

  bumpMeter(companyId: string, tenantId: string, field: 'documentsCount' | 'gspApiCalls' | 'pdfRendersCount', delta = 1): void {
    const ym = new Date().toISOString().slice(0, 7);
    let m = this.meters.find((x) => x.companyId === companyId && x.periodYm === ym);
    if (!m) {
      m = {
        companyId,
        tenantId,
        periodYm: ym,
        activeUsers: this.users.filter((u) => u.allowedCompanyIds.includes(companyId) && u.status === 'ACTIVE').length,
        documentsCount: 0,
        gspApiCalls: 0,
        pdfRendersCount: 0,
        storageGb: 0.05,
        planCode: 'FREE_LAUNCH',
      };
      this.meters.push(m);
    }
    m[field] += delta;
    m.activeUsers = this.users.filter((u) => u.allowedCompanyIds.includes(companyId) && u.status === 'ACTIVE').length;
  }

  addStockBalance(tenantId: string, companyId: string, locationId: string, itemId: string, batchCode: string, qtyDelta: number, unitCost: number): StockBalanceEntity {
    let bal = this.stockBalances.find(
      (b) => b.companyId === companyId && b.locationId === locationId && b.itemId === itemId && b.batchCode === batchCode,
    );
    if (!bal) {
      bal = { tenantId, companyId, locationId, itemId, batchCode, onHandQty: 0, reservedQty: 0, avgUnitCost: unitCost };
      this.stockBalances.push(bal);
    }
    const prevQty = bal.onHandQty;
    bal.onHandQty = Math.round((bal.onHandQty + qtyDelta) * 10000) / 10000;
    if (qtyDelta > 0 && bal.onHandQty > 0) {
      bal.avgUnitCost = ((prevQty * bal.avgUnitCost) + (qtyDelta * unitCost)) / bal.onHandQty;
    }
    return bal;
  }

  ensureVirtualLocations(tenantId: string, companyId: string, plantId: string): void {
    const defs: Array<{ code: string; name: string; bucket: LocationEntity['stageBucket'] }> = [
      { code: 'QC_HOLD', name: 'Quality Hold', bucket: 'QC_HOLD' },
      { code: 'RAW_STORE', name: 'Raw Material Store A', bucket: 'RAW_STORE' },
      { code: 'WIP', name: 'Shop Floor WIP', bucket: 'WIP' },
      { code: 'FG_STORE', name: 'Finished Goods Store', bucket: 'FG_STORE' },
      { code: 'REJECTED', name: 'Rejected / Quarantine', bucket: 'REJECTED' },
      { code: 'SCRAP', name: 'Scrap Yard', bucket: 'SCRAP' },
      { code: 'DISPATCH', name: 'Dispatch Bay', bucket: 'DISPATCH_TRANSIT' },
    ];
    for (const d of defs) {
      if (!this.locations.some((l) => l.companyId === companyId && l.plantId === plantId && l.code === d.code)) {
        this.locations.push({
          id: randomUUID(),
          tenantId,
          companyId,
          plantId,
          code: d.code,
          name: d.name,
          stageBucket: d.bucket,
          binQrCode: `BIN:${companyId.slice(0, 6)}:${d.code}`,
        });
      }
    }
  }

  findLocation(companyId: string, bucket: LocationEntity['stageBucket'], vendorPartyId?: string): LocationEntity | undefined {
    if (vendorPartyId) {
      return this.locations.find((l) => l.companyId === companyId && l.stageBucket === bucket && l.vendorPartyId === vendorPartyId);
    }
    return this.locations.find((l) => l.companyId === companyId && l.stageBucket === bucket);
  }
}

/**
 * Clean production-like empty database (ZERO demo tenants/companies/users/items/parties/flows).
 * Seeds ONLY:
 *  - 1 platform Super Admin (from ADMIN_EMAIL / ADMIN_PASSWORD env, or admin@erphq.in / SuperAdmin@2026)
 *  - Default SaaS plan definitions (FREE_LAUNCH + GROWTH_PRO)
 *  - 29 standard UoMs live automatically via `db.allUoms()`
 */
export function createCleanDatabase(): ErpDatabase {
  const db = new ErpDatabase();
  const adminEmail = (process.env['ADMIN_EMAIL'] ?? 'admin@erphq.in').trim().toLowerCase();
  const adminPassword = process.env['ADMIN_PASSWORD'] ?? 'SuperAdmin@2026';

  db.platformAdmins.push({
    id: randomUUID(),
    email: adminEmail,
    fullName: process.env['ADMIN_NAME'] ?? 'Platform Owner',
    passwordHash: hashPassword(adminPassword),
    mfaEnabled: false,
    isActive: true,
    createdAt: new Date().toISOString(),
  });

  db.saasPlans.push(
    {
      planCode: 'FREE_LAUNCH',
      billingInterval: 'FREE_LAUNCH',
      baseFeeInr: 0,
      annualDiscountPct: 0,
      perSeatFeeInr: 0,
      includedSeats: null,
      includedStorageGb: null,
      includedDocsPerMonth: null,
      includedGspCallsPerMonth: null,
      overagePerExtraSeatInr: 0,
      overagePerExtraGbInr: 0,
      overagePerExtra100DocsInr: 0,
      overagePerExtra100GspInr: 0,
    },
    {
      planCode: 'GROWTH_PRO',
      billingInterval: 'ANNUAL',
      baseFeeInr: 2500,
      annualDiscountPct: 10,
      perSeatFeeInr: 0,
      includedSeats: 10,
      includedStorageGb: 5,
      includedDocsPerMonth: 500,
      includedGspCallsPerMonth: 250,
      overagePerExtraSeatInr: 150,
      overagePerExtraGbInr: 20,
      overagePerExtra100DocsInr: 50,
      overagePerExtra100GspInr: 60,
    },
  );

  return db;
}

/** Seed realistic multi-entity demo data matching PRD v4.0 exact math (for automated tests / ERP_DEMO_SEED=true). */
export function createSeededDatabase(): ErpDatabase {
  const db = new ErpDatabase();

  // Super Admin (separate identity pool!)
  db.platformAdmins.push({
    id: randomUUID(),
    email: 'admin@erphq.in',
    fullName: 'Pulkit (Platform Owner)',
    passwordHash: hashPassword('SuperAdmin@2026'),
    mfaEnabled: false,
    isActive: true,
    createdAt: new Date().toISOString(),
  });

  // SaaS Plan Configs
  db.saasPlans.push(
    {
      planCode: 'FREE_LAUNCH',
      billingInterval: 'FREE_LAUNCH',
      baseFeeInr: 0,
      annualDiscountPct: 0,
      perSeatFeeInr: 0,
      includedSeats: null,
      includedStorageGb: null,
      includedDocsPerMonth: null,
      includedGspCallsPerMonth: null,
      overagePerExtraSeatInr: 0,
      overagePerExtraGbInr: 0,
      overagePerExtra100DocsInr: 0,
      overagePerExtra100GspInr: 0,
    },
    {
      planCode: 'GROWTH_PRO',
      billingInterval: 'ANNUAL',
      baseFeeInr: 2500,
      annualDiscountPct: 10,
      perSeatFeeInr: 0,
      includedSeats: 10,
      includedStorageGb: 5,
      includedDocsPerMonth: 500,
      includedGspCallsPerMonth: 250,
      overagePerExtraSeatInr: 150,
      overagePerExtraGbInr: 20,
      overagePerExtra100DocsInr: 50,
      overagePerExtra100GspInr: 60,
    },
  );

  // Tenant with 2 Legal Entities (Multi-entity from Day 1!)
  const tenantId = randomUUID();
  db.tenants.push({ id: tenantId, name: 'Steelbox Group', status: 'ACTIVE', createdAt: new Date().toISOString() });

  const c1Id = randomUUID();
  const c2Id = randomUUID();
  const existingCodes = new Set<string>();
  const c1Code = 'STEELBOX';
  existingCodes.add(c1Code);
  const c2Code = generateCompanyCode('Sharma Fabrication LLP', existingCodes);

  const defaultPolicies: CompanyPolicies = {
    negativeStockPolicy: 'BLOCK',
    enableDualUom: true,
    freightAllocationBasis: 'VALUE',
    freightAllocateOver: 'RECEIVED_QTY',
    tdsTimingPolicy: 'CREDIT_OR_PAYMENT_EARLIER',
    scrapValuationMode: 'NRV_REDUCE_WIP',
    qrMandatoryAlways: true,
    allowSupervisorQrOverride: true,
    statutoryRules: {
      defaultCostingMethod: 'WEIGHTED_AVG',
      tds194cSingleThresholdInr: 30000,
      tds194cAggThresholdInr: 100000,
      tds194cCompanyPct: 2,
      tds194qThresholdInr: 5000000,
      tds194qRatePct: 0.1,
      msmeDefaultDays: 15,
      msmeWrittenDays: 45,
      itc04InputDays: 365,
      itc04CapitalDays: 1095,
      irnCancelWindowHours: 24,
      auditRetentionYears: 8,
    },
  };

  db.companies.push(
    {
      id: c1Id,
      tenantId,
      companyCode: c1Code,
      legalName: 'Steel Storage Boxes Pvt Ltd',
      displayName: 'Steel Storage Boxes',
      whatWeMake: 'Steel storage boxes and lids',
      gstin: '23ABCDE1234F1Z5',
      fyStartMonth: 4,
      address: 'Plant 1, Industrial Area, Indore, MP',
      bankDetails: 'HDFC Bank · A/c 50200012345678 · IFSC HDFC0000123',
      policies: { ...defaultPolicies },
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    },
    {
      id: c2Id,
      tenantId,
      companyCode: c2Code,
      legalName: 'Sharma Fabrication LLP',
      displayName: 'Sharma Fabrication',
      whatWeMake: 'Sheet metal fabrication & coating',
      gstin: '23LMNOP9012K1Z8',
      fyStartMonth: 4,
      address: 'Sector B, Pithampur, MP',
      bankDetails: 'ICICI Bank · A/c 001205009988 · IFSC ICIC0000012',
      policies: { ...defaultPolicies },
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    },
  );

  const p1Id = randomUUID();
  const p2Id = randomUUID();
  db.plants.push(
    { id: p1Id, tenantId, companyId: c1Id, code: 'P1', name: 'Plant 1 (Indore)' },
    { id: p2Id, tenantId, companyId: c2Id, code: 'P1', name: 'Plant 1 (Pithampur)' },
  );
  db.ensureVirtualLocations(tenantId, c1Id, p1Id);
  db.ensureVirtualLocations(tenantId, c2Id, p2Id);

  // Immutable Tenant Owner + Store Keeper + External CA
  const ownerId = randomUUID();
  const skId = randomUUID();
  const caId = randomUUID();
  db.users.push(
    {
      id: ownerId,
      tenantId,
      primaryCompanyId: c1Id,
      scopeType: 'TENANT_OWNER',
      email: 'owner@steelbox.in',
      fullName: 'Rohan Sharma (Owner)',
      passwordHash: hashPassword('OwnerPass@2026'),
      roleName: 'Tenant Owner',
      allowedCompanyIds: [c1Id, c2Id],
      plantIds: [],
      warehouseIds: [],
      actions: { '*': ['VIEW', 'CREATE', 'EDIT', 'SUBMIT', 'APPROVE', 'CANCEL', 'AMEND', 'EXPORT', 'PRINT', 'SHARE', 'QR_OVERRIDE'] },
      hiddenFields: [],
      status: 'ACTIVE',
      failedLoginCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: skId,
      tenantId,
      primaryCompanyId: c1Id,
      scopeType: 'COMPANY_USER',
      email: 'store@steelbox.in',
      fullName: 'Ramesh Kumar',
      passwordHash: hashPassword('StorePass@2026'),
      roleName: 'Store Keeper',
      allowedCompanyIds: [c1Id],
      plantIds: [p1Id],
      warehouseIds: [],
      actions: {
        GRN: ['VIEW', 'CREATE', 'SUBMIT'],
        QC: ['VIEW'],
        STOCK: ['VIEW', 'CREATE'],
        PRODUCTION: ['VIEW', 'CREATE'],
        DISPATCH: ['VIEW', 'CREATE'],
      },
      hiddenFields: ['purchase_rate', 'rate', 'supplier_bank', 'bankDetails', 'margin', 'costPerUnit'],
      status: 'ACTIVE',
      failedLoginCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: caId,
      tenantId,
      primaryCompanyId: c1Id,
      scopeType: 'EXTERNAL_CA',
      email: 'ca@auditfirm.in',
      fullName: 'CA Meera Joshi',
      passwordHash: hashPassword('CaPass@2026'),
      roleName: 'External CA',
      allowedCompanyIds: [c1Id, c2Id],
      plantIds: [],
      warehouseIds: [],
      actions: {
        ACCOUNTS: ['VIEW', 'EXPORT'],
        REPORTS: ['VIEW', 'EXPORT'],
        LEDGER: ['VIEW', 'EXPORT'],
      },
      hiddenFields: [],
      status: 'ACTIVE',
      failedLoginCount: 0,
      createdAt: new Date().toISOString(),
    },
  );

  // Parties (Supplier, Customer, Job Workers A & B, Transporter)
  const supId = randomUUID();
  const custId = randomUUID();
  const jw1Id = randomUUID();
  const jw2Id = randomUUID();
  const transId = randomUUID();
  db.parties.push(
    {
      id: supId, tenantId, companyId: c1Id, partyType: 'SUPPLIER', name: 'Metro Steel Traders',
      gstin: '23AABCM1234F1Z2', email: 'sales@metrosteel.in', phone: '9826011111',
      paymentTermsDays: 30, msmeCategory: 'SMALL', udyamNumber: 'UDYAM-MP-23-0001234',
      msmeWrittenAgreement: false, isTrustedQcExempt: false, bankDetails: 'SBI · A/c 11223344',
    },
    {
      id: custId, tenantId, companyId: c1Id, partyType: 'CUSTOMER', name: 'Gupta Traders',
      gstin: '23PQRSX5678L1Z2', email: 'gupta@example.com', phone: '9826022222',
      paymentTermsDays: 30, msmeCategory: 'NONE', msmeWrittenAgreement: false, isTrustedQcExempt: false,
    },
    {
      id: jw1Id, tenantId, companyId: c1Id, partyType: 'JOB_WORKER', name: 'Indore Laser Cutters',
      gstin: '23AAACI1111K1Z1', email: 'laser@example.com', phone: '9826033333',
      paymentTermsDays: 15, msmeCategory: 'MICRO', udyamNumber: 'UDYAM-MP-23-0005678',
      msmeWrittenAgreement: true, isTrustedQcExempt: false,
    },
    {
      id: jw2Id, tenantId, companyId: c1Id, partyType: 'JOB_WORKER', name: 'Apex Powder Coaters',
      gstin: '23AAACA2222K1Z4', email: 'coat@example.com', phone: '9826044444',
      paymentTermsDays: 15, msmeCategory: 'NONE', msmeWrittenAgreement: false, isTrustedQcExempt: false,
    },
    {
      id: transId, tenantId, companyId: c1Id, partyType: 'TRANSPORTER', name: 'Mahakal Transport',
      gstin: '23AAACM9999K1Z7', paymentTermsDays: 15, msmeCategory: 'NONE', msmeWrittenAgreement: false, isTrustedQcExempt: false,
    },
  );

  // Items (Dual-UoM steel sheet, carton, paint, scrap, finished box)
  const steelId = randomUUID();
  const cartonId = randomUUID();
  const paintId = randomUUID();
  const scrapId = randomUUID();
  const boxId = randomUUID();
  db.items.push(
    {
      id: steelId, tenantId, companyId: c1Id, sku: 'RM-ST-12', name: 'Steel sheet 1.2 mm',
      itemType: 'RAW_MATERIAL', hsnSacCode: '7209', gstRatePct: 18,
      primaryUom: 'kg', dualUomEnabled: true, secondaryUom: 'sheet', nominalConvFactor: 9.4,
      costingMethod: 'WEIGHTED_AVG', standardCostInr: 105.1, reorderLevel: 100,
    },
    {
      id: cartonId, tenantId, companyId: c1Id, sku: 'PK-CTN-L', name: 'Packing carton (Large)',
      itemType: 'PACKING', hsnSacCode: '4819', gstRatePct: 18,
      primaryUom: 'pcs', dualUomEnabled: false, costingMethod: 'WEIGHTED_AVG', standardCostInr: 50, reorderLevel: 200,
    },
    {
      id: paintId, tenantId, companyId: c1Id, sku: 'CM-PNT-GR', name: 'Industrial Paint (Grey)',
      itemType: 'CONSUMABLE', hsnSacCode: '3208', gstRatePct: 18,
      primaryUom: 'L', dualUomEnabled: false, costingMethod: 'WEIGHTED_AVG', standardCostInr: 300, reorderLevel: 20,
    },
    {
      id: scrapId, tenantId, companyId: c1Id, sku: 'SC-ST-01', name: 'Steel cutting scrap',
      itemType: 'SCRAP', hsnSacCode: '7204', gstRatePct: 18,
      primaryUom: 'kg', dualUomEnabled: false, costingMethod: 'WEIGHTED_AVG', standardCostInr: 30, reorderLevel: 0,
    },
    {
      id: boxId, tenantId, companyId: c1Id, sku: 'FG-BX-L', name: 'Large storage box',
      itemType: 'FINISHED', hsnSacCode: '7326', gstRatePct: 18,
      primaryUom: 'pcs', dualUomEnabled: false, costingMethod: 'JOB_PROCESS', standardCostInr: 354, reorderLevel: 20,
    },
  );

  // Reconciled BOM (PRD v4.0 Sec 6.3: ₹290.20 + ₹35.00 + ₹30.00 - ₹1.20 = ₹354.00 EXACT!)
  db.boms.push({
    id: randomUUID(),
    tenantId,
    companyId: c1Id,
    finishedItemId: boxId,
    version: 2,
    materials: [
      { itemId: steelId, qtyPerUnit: 2.0, allowedLossPct: 2 },
      { itemId: cartonId, qtyPerUnit: 1.0, allowedLossPct: 0 },
      { itemId: paintId, qtyPerUnit: 0.1, allowedLossPct: 5 },
    ],
    labourAndMachinePerUnit: 35,
    outsideJobWorkPerUnit: 30,
    expectedScrapQtyPerUnit: 0.04,
    expectedScrapRate: 30,
    estimatedTotalCostPerUnit: 354,
  });

  // Live Default Hybrid DAG Flow (with custom field machine_id linked to saved report!)
  const liveFlow: FlowVersionEntity = {
    id: randomUUID(),
    tenantId,
    companyId: c1Id,
    docType: 'PRODUCTION_ROUTING',
    name: 'Hybrid Steel Box Routing',
    versionNumber: 3,
    status: 'LIVE',
    publishedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    graph: {
      schemaVersion: 2,
      docType: 'PRODUCTION_ROUTING',
      entryNodeId: 'issue_steel',
      nodes: [
        { id: 'issue_steel', type: 'DOCUMENT', label: 'Issue Steel Sheet', roleRef: 'Store Keeper', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.ISSUE_MATERIAL_TO_WIP, customFields: ['machine_id'], stageKey: 'IN_PRODUCTION_WIP' },
        { id: 'cut_weld', type: 'IN_HOUSE_OPERATION', label: 'Cut & Weld (In-House)', roleRef: 'Tenant Owner', customFields: ['operator_id', 'scrap_kg'], stageKey: 'IN_PRODUCTION_WIP' },
        { id: 'chk_out', type: 'CONDITION', label: 'Outsource Coating?', expr: { '==': [{ var: 'order.outsource' }, true] } },
        { id: 'jw_out', type: 'OUTSIDE_OPERATION', label: 'Powder Coating (Vendor)', roleRef: 'Store Keeper', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.ISSUE_TO_JOB_WORKER, stageKey: 'JOB_WORK' },
        { id: 'jw_in', type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive Coated Parts', roleRef: 'Store Keeper', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.RECEIVE_FROM_JOB_WORKER, allowPartial: true, stageKey: 'QC_HOLD' },
        { id: 'qc_final', type: 'QC_CHECK', label: 'Final QC', roleRef: 'Tenant Owner', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.POST_QC_TO_STORE, allowPartial: true, stageKey: 'QC_HOLD' },
        { id: 'fg_pack', type: 'DOCUMENT', label: 'Pack & Print FG QR', roleRef: 'Store Keeper', qrPolicy: 'PRINT_NEW_LABELS', postingTrigger: PostingTrigger.RECORD_OUTPUT_FG, stageKey: 'FG_STORE' },
      ],
      edges: [
        { from: 'issue_steel', to: 'cut_weld' },
        { from: 'cut_weld', to: 'chk_out' },
        { from: 'chk_out', to: 'jw_out', branch: 'TRUE' },
        { from: 'chk_out', to: 'qc_final', branch: 'FALSE' },
        { from: 'jw_out', to: 'jw_in' },
        { from: 'jw_in', to: 'qc_final' },
        { from: 'qc_final', to: 'fg_pack' },
      ],
    },
  };
  db.flowVersions.push(liveFlow);

  db.savedReports.push({
    id: randomUUID(),
    tenantId,
    companyId: c1Id,
    docType: 'PRODUCTION_ROUTING',
    reportName: 'Wastage by machine',
    requiredFields: ['machine_id'],
    groupBy: 'machine_id',
    createdAt: new Date().toISOString(),
  });

  db.audit.append({
    tenantId,
    companyId: c1Id,
    actorType: 'SYSTEM',
    actorId: null,
    action: 'SEED_COMPANY',
    entityType: 'COMPANY',
    entityId: c1Id,
    newValues: { companyCode: c1Code, legalName: 'Steel Storage Boxes Pvt Ltd' },
  });

  db.bumpMeter(c1Id, tenantId, 'documentsCount', 0);
  db.bumpMeter(c2Id, tenantId, 'documentsCount', 0);

  return db;
}
