import { roundMoney } from '../../shared-types/src/index.ts';

export interface SaasPlanConfig {
  planCode: string;
  billingInterval: 'MONTHLY' | 'ANNUAL' | 'FREE_LAUNCH';
  baseFeeInr: number;
  annualDiscountPct: number;
  perSeatFeeInr: number;
  /** NULL = unlimited (Free Launch per PRD v4.0 Q7/Q8) */
  includedSeats: number | null;
  includedStorageGb: number | null;
  includedDocsPerMonth: number | null;
  includedGspCallsPerMonth: number | null;
  overagePerExtraSeatInr: number;
  overagePerExtraGbInr: number;
  overagePerExtra100DocsInr: number;
  overagePerExtra100GspInr: number;
}

export interface CompanyUsageSnapshot {
  activeUsers: number;
  storageGb: number;
  documentsPerMonth: number;
  gspCallsPerMonth: number;
  pdfRendersPerMonth: number;
}

export interface UnitCostAssumptions {
  infraCostPerCompanyInr: number;
  storageCostPerGbInr: number;
  gspCostPerCallInr: number;
  pdfCostPerRenderInr: number;
}

export interface SaasPriceQuote {
  monthlySubtotalInr: number;
  overageTotalInr: number;
  discountInr: number;
  taxableAmountInr: number;
  gst18Inr: number; // SAC 998314
  grandTotalInr: number;
  estimatedPlatformCostInr: number;
  grossMarginInr: number;
  grossMarginPct: number;
  breakEvenMonthlyFeeInr: number;
}

/**
 * Pure Super Admin SaaS Plan & Unit-Economics Calculator.
 * Completely isolated from tenant ERP accounting/quoting!
 */
export function calculateSaasQuote(
  plan: SaasPlanConfig,
  usage: CompanyUsageSnapshot,
  costs: UnitCostAssumptions,
  opts: { addonFeeInr?: number; couponDiscountPct?: number } = {},
): SaasPriceQuote {
  const seatOverage =
    plan.includedSeats === null ? 0 : Math.max(0, usage.activeUsers - plan.includedSeats) * plan.overagePerExtraSeatInr;
  const gbOverage =
    plan.includedStorageGb === null ? 0 : Math.max(0, usage.storageGb - plan.includedStorageGb) * plan.overagePerExtraGbInr;
  const docOverage =
    plan.includedDocsPerMonth === null
      ? 0
      : Math.ceil(Math.max(0, usage.documentsPerMonth - plan.includedDocsPerMonth) / 100) * plan.overagePerExtra100DocsInr;
  const gspOverage =
    plan.includedGspCallsPerMonth === null
      ? 0
      : Math.ceil(Math.max(0, usage.gspCallsPerMonth - plan.includedGspCallsPerMonth) / 100) * plan.overagePerExtra100GspInr;

  const overageTotalInr = roundMoney(seatOverage + gbOverage + docOverage + gspOverage);
  const baseWithAddons =
    plan.billingInterval === 'FREE_LAUNCH'
      ? 0
      : plan.baseFeeInr +
        (plan.includedSeats === null ? usage.activeUsers * plan.perSeatFeeInr : 0) +
        (opts.addonFeeInr ?? 0);

  const monthlySubtotalInr = roundMoney(baseWithAddons + overageTotalInr);
  const annualDisc = plan.billingInterval === 'ANNUAL' ? plan.annualDiscountPct : 0;
  const totalDiscPct = Math.min(100, annualDisc + (opts.couponDiscountPct ?? 0));
  const discountInr = roundMoney(monthlySubtotalInr * (totalDiscPct / 100));
  const taxableAmountInr = roundMoney(Math.max(0, monthlySubtotalInr - discountInr));
  const gst18Inr = roundMoney(taxableAmountInr * 0.18);
  const grandTotalInr = roundMoney(taxableAmountInr + gst18Inr);

  const estimatedPlatformCostInr = roundMoney(
    costs.infraCostPerCompanyInr +
      usage.storageGb * costs.storageCostPerGbInr +
      usage.gspCallsPerMonth * costs.gspCostPerCallInr +
      usage.pdfRendersPerMonth * costs.pdfCostPerRenderInr,
  );
  const grossMarginInr = roundMoney(taxableAmountInr - estimatedPlatformCostInr);
  const grossMarginPct = taxableAmountInr > 0 ? roundMoney((grossMarginInr / taxableAmountInr) * 100, 1) : 0;

  return {
    monthlySubtotalInr,
    overageTotalInr,
    discountInr,
    taxableAmountInr,
    gst18Inr,
    grandTotalInr,
    estimatedPlatformCostInr,
    grossMarginInr,
    grossMarginPct,
    breakEvenMonthlyFeeInr: estimatedPlatformCostInr,
  };
}
