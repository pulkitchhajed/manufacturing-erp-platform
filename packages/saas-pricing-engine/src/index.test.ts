import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSaasQuote } from './index.ts';

const COSTS = {
  infraCostPerCompanyInr: 120,
  storageCostPerGbInr: 2.5,
  gspCostPerCallInr: 0.4,
  pdfCostPerRenderInr: 0.05,
};

test('FREE_LAUNCH bills zero while still estimating real platform unit cost', () => {
  const quote = calculateSaasQuote(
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
    { activeUsers: 12, storageGb: 4, documentsPerMonth: 500, gspCallsPerMonth: 250, pdfRendersPerMonth: 600 },
    COSTS,
  );
  assert.equal(quote.grandTotalInr, 0);
  // 120 + 4*2.5 (10) + 250*0.4 (100) + 600*0.05 (30) = 260
  assert.equal(quote.estimatedPlatformCostInr, 260);
  assert.equal(quote.breakEvenMonthlyFeeInr, 260);
});

test('Paid annual plan computes overages, discount, SAC 998314 GST 18%, and margin', () => {
  const quote = calculateSaasQuote(
    {
      planCode: 'GROWTH',
      billingInterval: 'ANNUAL',
      baseFeeInr: 2500,
      annualDiscountPct: 10,
      perSeatFeeInr: 0,
      includedSeats: 10,
      includedStorageGb: 5,
      includedDocsPerMonth: 500,
      includedGspCallsPerMonth: 200,
      overagePerExtraSeatInr: 150,
      overagePerExtraGbInr: 20,
      overagePerExtra100DocsInr: 50,
      overagePerExtra100GspInr: 60,
    },
    { activeUsers: 12, storageGb: 7, documentsPerMonth: 650, gspCallsPerMonth: 250, pdfRendersPerMonth: 700 },
    COSTS,
  );
  // Overages: 2 seats (300) + 2 GB (40) + ceil(1.5)=2*50 (100) + ceil(0.5)=1*60 (60) = 500
  assert.equal(quote.overageTotalInr, 500);
  assert.equal(quote.monthlySubtotalInr, 3000);
  assert.equal(quote.discountInr, 300);
  assert.equal(quote.taxableAmountInr, 2700);
  assert.equal(quote.gst18Inr, 486);
  assert.equal(quote.grandTotalInr, 3186);
  assert.ok(quote.grossMarginPct > 85);
});
