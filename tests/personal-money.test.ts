import { describe, expect, it } from 'vitest';
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../src/lib/admin-types';
import { parseCsv, toCsv } from '../src/lib/csv';
import {
  analyzeUtilityReadingsDecimal,
  buildLadderGapView,
  buildUpiPaymentLink,
  calculateHraExemptionDecimal,
  calculateIndiaTaxFull,
  calculateSipXirrFromNavs,
  calculateXirrDecimal,
  computeGroupSettlementsDecimal,
  estimateUtilitySlabBillDecimal,
  evaluatePortfolioDecimal,
  parseAmfiNavText,
  parseBillOrSmsText,
  projectLadderInstrument,
  rankCardsForSpendDecimal,
  sanitizeLast4Digits,
  type CreditCardRecord,
  type FullTaxProfileInput,
  type LadderInstrument,
  type PortfolioHoldingItem,
  type SplitExpenseItem,
  type UtilitySeriesEntry,
} from '../src/lib/engines/moneyCalculators';

describe('Personal Money — 1. Tax & TDS Helper (Decimal + Admin Reference Tables)', () => {
  const baseProfile: FullTaxProfileInput = {
    fy: '2026-27',
    salary: {
      basic: 80_000,
      hra: 40_000,
      specialAllowance: 30_000,
      ltaAnnual: 0,
      bonusAnnual: 100_000,
      employerPfMonthly: 9_600,
      otherAllowancesMonthly: 0,
    },
    monthlyTds: [12_000, 12_000, 12_000, 12_000, 12_000, 12_000, 0, 0, 0, 0, 0, 0],
    otherIncome: {
      interestIncome: 25_000,
      rentalIncomeAnnual: 0,
      stcgEquity: 0,
      ltcgEquity: 0,
    },
    deductions: {
      rentPaidMonthly: 30_000,
      isMetroCity: true,
      section80C: 200_000, // Should cap at ₹1,50,000
      section80D: 50_000,
      section80CCD1B: 75_000, // Should cap at ₹50,000
      employerNps80CCD2: 0,
      homeLoanInterest24b: 250_000, // Should cap at ₹2,00,000
      otherDeductions: 0,
    },
    checklist: [],
  };

  it('caps 80C, 80CCD(1B), 24(b) and computes metro HRA exemption accurately in Decimal', () => {
    // Annual basic = 9,60,000; Annual HRA = 4,80,000; Annual rent = 3,60,000
    // Rent - 10% basic = 3,60,000 - 96,000 = 2,64,000; Metro 50% basic = 4,80,000 -> min = 2,64,000
    const hra = calculateHraExemptionDecimal(960_000, 480_000, 360_000, true);
    expect(hra.toNumber()).toBe(264_000);

    const res = calculateIndiaTaxFull(baseProfile, DEFAULT_REFERENCE_DATA);
    expect(res.oldRegime.hraExemption).toBe(264_000);
    // Chapter VI-A capped: 150k (80C) + 50k (80D) + 50k (80CCD1B) + 200k (24b) = 450,000
    expect(res.oldRegime.chapterVIADeductions).toBe(450_000);
    expect(res.totalTdsDeducted).toBe(72_000);
    expect(res.monthlySchedule).toHaveLength(12);
    expect(res.advanceTaxSchedule.map((a) => a.cumulativePct)).toEqual([15, 45, 75, 100]);
    expect(res.verificationNotice).toContain('Income Tax Department');
  });

  it('dynamically reflects edited Admin Reference Data tax slabs instead of hardcoding rates', () => {
    const customRef: ReferenceDataConfig = {
      ...DEFAULT_REFERENCE_DATA,
      taxSlabs: [
        { fy: '2026-27', regime: 'new', minIncome: 0, maxIncome: 1_000_000, ratePct: 0 },
        { fy: '2026-27', regime: 'new', minIncome: 1_000_000, maxIncome: null, ratePct: 10 },
        ...DEFAULT_REFERENCE_DATA.taxSlabs.filter((s) => !(s.fy === '2026-27' && s.regime === 'new')),
      ],
      cessAndRebate: {
        ...DEFAULT_REFERENCE_DATA.cessAndRebate,
        healthEducationCessPct: 4,
        newRegime87ALimit: 1_000_000,
        newRegimeMaxRebate: 0,
      },
    };
    const defaultRes = calculateIndiaTaxFull(baseProfile, DEFAULT_REFERENCE_DATA);
    const customRes = calculateIndiaTaxFull(baseProfile, customRef);
    expect(customRes.newRegime.totalTax).not.toBe(defaultRes.newRegime.totalTax);
    // Taxable under new = 19,25,000 - 75,000 = 18,50,000 -> 10% above 10L = 85,000 + 4% cess = 88,400
    expect(customRes.newRegime.taxableIncome).toBe(1_850_000);
    expect(customRes.newRegime.slabTax).toBe(85_000);
    expect(customRes.newRegime.totalTax).toBe(88_400);
  });

  it('applies full Section 87A rebate under New Regime at or below ₹12L taxable income', () => {
    const profile12L: FullTaxProfileInput = {
      ...baseProfile,
      salary: {
        basic: 50_000,
        hra: 25_000,
        specialAllowance: 31_250,
        ltaAnnual: 0,
        bonusAnnual: 0,
        employerPfMonthly: 0,
        otherAllowancesMonthly: 0,
      },
      otherIncome: { interestIncome: 0, rentalIncomeAnnual: 0, stcgEquity: 0, ltcgEquity: 0 },
    };
    // Gross = 12,75,000 -> std ded 75,000 -> taxable = 12,00,000 -> 87A rebate zeroes tax
    const res = calculateIndiaTaxFull(profile12L, DEFAULT_REFERENCE_DATA);
    expect(res.newRegime.taxableIncome).toBe(1_200_000);
    expect(res.newRegime.totalTax).toBe(0);
  });
});

describe('Personal Money — 2. FD, RD & SIP Ladder + Gap View + XIRR', () => {
  it('computes quarterly FD maturity, bank TDS above ₹40k/yr, RD, and stepped-up SIP', () => {
    const fd: LadderInstrument = {
      id: 'fd1',
      kind: 'FD',
      institution: 'HDFC Bank',
      amount: 1_000_000,
      ratePercent: 7.2,
      compounding: 'quarterly',
      startDate: '2026-01-01',
      tenureMonths: 12,
      tdsApplicable: true,
    };
    const fdProj = projectLadderInstrument(fd);
    // 10,00,000 * (1 + 0.072/4)^4 = 10,73,967
    expect(fdProj.maturityValue).toBe(1_073_967);
    expect(fdProj.interestOrGain).toBe(73_967);
    expect(fdProj.estimatedTds).toBe(7_397); // 10% TDS because > ₹40,000/yr
    expect(fdProj.postTdsMaturity).toBe(1_066_570);

    const rd: LadderInstrument = {
      id: 'rd1',
      kind: 'RD',
      institution: 'SBI',
      amount: 10_000,
      ratePercent: 7.0,
      compounding: 'quarterly',
      startDate: '2026-01-01',
      tenureMonths: 12,
      tdsApplicable: false,
    };
    const rdProj = projectLadderInstrument(rd);
    expect(rdProj.invested).toBe(120_000);
    expect(rdProj.maturityValue).toBeGreaterThan(124_000);

    const sip: LadderInstrument = {
      id: 'sip1',
      kind: 'SIP',
      institution: 'Nifty 50 Direct',
      amount: 10_000,
      ratePercent: 12.0,
      compounding: 'monthly',
      startDate: '2026-01-01',
      tenureMonths: 24,
      stepUpPercent: 10,
    };
    const sipProj = projectLadderInstrument(sip);
    // Yr 1: 12 * 10k = 120k; Yr 2: 12 * 11k = 132k -> total invested = 252k
    expect(sipProj.invested).toBe(252_000);
    expect(sipProj.maturityValue).toBeGreaterThan(280_000);
  });

  it('builds a 12-month ladder-gap view flagging months with zero FD/RD maturities', () => {
    const items: LadderInstrument[] = [
      {
        id: 'f1',
        kind: 'FD',
        institution: 'HDFC',
        amount: 200_000,
        ratePercent: 7,
        compounding: 'quarterly',
        startDate: '2026-01-10',
        tenureMonths: 12, // Matures 2027-01
      },
    ];
    const view = buildLadderGapView(items, '2027-01', 12);
    expect(view).toHaveLength(12);
    expect(view[0].isGap).toBe(false);
    expect(view[0].count).toBe(1);
    expect(view[1].isGap).toBe(true);
    expect(view.filter((b) => b.isGap)).toHaveLength(11);
  });

  it('computes accurate Decimal XIRR from cashflows and manual SIP NAV points', () => {
    // Invest ₹1,00,000 on 2025-01-01, redeem ₹1,12,000 on 2026-01-01 -> exactly 12.00% XIRR
    const exactXirr = calculateXirrDecimal([
      { date: '2025-01-01', amount: -100_000 },
      { date: '2026-01-01', amount: 112_000 },
    ]);
    expect(exactXirr).toBeCloseTo(12.0, 1);

    const sipXirr = calculateSipXirrFromNavs(10_000, [
      { date: '2025-01-01', nav: 100, investedAmount: 10_000 },
      { date: '2025-07-01', nav: 105, investedAmount: 10_000 },
      { date: '2026-01-01', nav: 115, investedAmount: 0 },
    ]);
    expect(sipXirr).not.toBeNull();
    expect(sipXirr!).toBeGreaterThan(14);
  });
});

describe('Personal Money — 3. Portfolio Rebalancer & AMFI NAV Parser', () => {
  it('parses official AMFI NAVAll.txt format and skips malformed/header rows', () => {
    const sampleFeed = [
      'Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date',
      'Open Ended Schemes(Equity Scheme - Large Cap Fund)',
      '120716;INF789F01XA0;-;UTI Nifty 50 Index Fund - Direct Plan - Growth;168.4521;09-Dec-2026',
      '122639;INF879O01027;-;Parag Parikh Flexi Cap Fund - Direct Plan - Growth;96.1200;09-Dec-2026',
      'BADROW;invalid;line',
    ].join('\n');

    const map = parseAmfiNavText(sampleFeed);
    expect(map.size).toBe(2);
    expect(map.get('120716')?.nav).toBe(168.4521);
    expect(map.get('122639')?.schemeName).toContain('Parag Parikh');
  });

  it('computes portfolio allocation drift alerts and buy/trim rebalancing amounts', () => {
    const holdings: PortfolioHoldingItem[] = [
      { id: '1', name: 'Nifty 50', assetClass: 'Equity', invested: 600_000, currentValue: 800_000, yearsHeld: 2 },
      { id: '2', name: 'EPF', assetClass: 'Debt', invested: 200_000, currentValue: 200_000, yearsHeld: 2 },
    ];
    const evalRes = evaluatePortfolioDecimal(
      holdings,
      { Equity: 60, Debt: 40, Gold: 0, International: 0 },
      5,
    );
    expect(evalRes.totalCurrent).toBe(1_000_000);
    const equityRow = evalRes.allocation.find((r) => r.assetClass === 'Equity')!;
    expect(equityRow.actualPct).toBe(80);
    expect(equityRow.driftPct).toBe(20);
    expect(equityRow.needsRebalance).toBe(true);
    expect(equityRow.actionAmount).toBe(-200_000); // Trim ₹2L
  });
});

describe('Personal Money — 4. Credit Card Optimizer (Last 4 Only + Caps/Exclusions)', () => {
  it('enforces last-4-digits-only sanitization and flags full PAN attempts', () => {
    expect(sanitizeLast4Digits('4821')).toEqual({ last4: '4821', rejectedFullPan: false });
    expect(sanitizeLast4Digits('4532 1111 2222 9876')).toEqual({
      last4: '9876',
      rejectedFullPan: true,
    });
  });

  it('ranks cards considering monthly reward caps and excluded categories', () => {
    const cards: CreditCardRecord[] = [
      {
        id: 'c1',
        name: 'Capped Card',
        issuer: 'Bank A',
        last4: '1111',
        dueDay: 10,
        currentBill: 0,
        pointsBalance: 0,
        pointValueInr: 1,
        rates: { Travel: 10 },
        rules: { Travel: { ratePct: 10, monthlyCapInr: 500 } },
      },
      {
        id: 'c2',
        name: 'Uncapped 5% Card',
        issuer: 'Bank B',
        last4: '2222',
        dueDay: 15,
        currentBill: 0,
        pointsBalance: 0,
        pointValueInr: 1,
        rates: { Travel: 5 },
      },
      {
        id: 'c3',
        name: 'Excluded Card',
        issuer: 'Bank C',
        last4: '3333',
        dueDay: 20,
        currentBill: 0,
        pointsBalance: 0,
        pointValueInr: 1,
        rates: { Travel: 15 },
        rules: { Travel: { ratePct: 15, excluded: true } },
      },
    ];
    const ranked = rankCardsForSpendDecimal(cards, 'Travel', 20_000);
    // Uncapped 5% on 20k = ₹1,000 beats Capped 10% (capped at ₹500) and Excluded (₹0)
    expect(ranked[0].card.id).toBe('c2');
    expect(ranked[0].estimatedRewardInr).toBe(1_000);
    expect(ranked[1].card.id).toBe('c1');
    expect(ranked[1].capHit).toBe(true);
    expect(ranked[2].card.id).toBe('c3');
    expect(ranked[2].excluded).toBe(true);
    expect(ranked[2].estimatedRewardInr).toBe(0);
  });
});

describe('Personal Money — 5. Utility Slabs, 6-Month Spike Alerts & SMS Parser', () => {
  it('computes telescopic Indian electricity slab bills in Decimal', () => {
    // 250 units: 100*4.5 (450) + 100*6.5 (650) + 50*8.0 (400) = 1500 + 150 fixed = 1650
    const est = estimateUtilitySlabBillDecimal(250, undefined, 150);
    expect(est.energyCharge).toBe(1_500);
    expect(est.totalBill).toBe(1_650);
  });

  it('triggers >=25% usage spike alert against trailing 6-month average', () => {
    const readings: UtilitySeriesEntry[] = [
      { id: '1', utility: 'Electricity', date: '2026-06-01', reading: 1000, billAmount: 2000 },
      { id: '2', utility: 'Electricity', date: '2026-07-01', reading: 1300, billAmount: 2100 }, // 300
      { id: '3', utility: 'Electricity', date: '2026-08-01', reading: 1600, billAmount: 2100 }, // 300
      { id: '4', utility: 'Electricity', date: '2026-09-01', reading: 1900, billAmount: 2100 }, // 300
      { id: '5', utility: 'Electricity', date: '2026-10-01', reading: 2300, billAmount: 3100 }, // 400 -> +33.3% spike!
    ];
    const analyzed = analyzeUtilityReadingsDecimal(readings, 'Electricity');
    expect(analyzed[4].usage).toBe(400);
    expect(analyzed[4].trailing6MonthAvg).toBe(300);
    expect(analyzed[4].isSpike).toBe(true);
  });

  it('parses Indian UPI AutoPay and BESCOM electricity SMS texts into review candidates', () => {
    const sub = parseBillOrSmsText(
      'Rs. 649.00 debited via UPI AutoPay mandate towards Netflix India on 2026-12-09. Monthly plan.',
    );
    expect(sub?.kind).toBe('subscription');
    expect(sub?.amount).toBe(649);
    expect(sub?.merchant).toContain('Netflix');

    const util = parseBillOrSmsText(
      'BESCOM Electricity Bill of Rs. 3,420.50 for 385 kWh due on 2026-12-20.',
    );
    expect(util?.kind).toBe('utility');
    expect(util?.utilityType).toBe('Electricity');
    expect(util?.amount).toBe(3420.5);
    expect(util?.unitsDetected).toBe(385);
  });
});

describe('Personal Money — 6. Expense Splitter (4 Modes + Settlements + UPI + CSV)', () => {
  it('computes equal, exact, percent, shares splits, minimal transfers, UPI deep link, and settle-up', () => {
    const members = ['A', 'B', 'C'];
    const expenses: SplitExpenseItem[] = [
      {
        id: 'e1',
        description: 'Hotel',
        paidBy: 'A',
        amount: 3_000,
        currency: 'INR',
        fxToInr: 1,
        splitMode: 'equal',
        participants: ['A', 'B', 'C'],
        date: '2026-12-01',
      },
      {
        id: 'e2',
        description: 'Dinner',
        paidBy: 'B',
        amount: 1_000,
        currency: 'INR',
        fxToInr: 1,
        splitMode: 'percent',
        participants: ['A', 'B'],
        allocations: { A: 40, B: 60 },
        date: '2026-12-02',
      },
      {
        id: 'e3',
        description: 'Cab',
        paidBy: 'A',
        amount: 10,
        currency: 'USD',
        fxToInr: 85, // ₹850
        splitMode: 'shares',
        participants: ['A', 'C'],
        allocations: { A: 1, C: 4 }, // A: 170, C: 680
        date: '2026-12-03',
      },
    ];

    const result = computeGroupSettlementsDecimal(
      members,
      expenses,
      { A: 'a@okhdfcbank' },
      'Goa Trip',
    );
    // A paid 3000 + 850 = 3850; owed 1000 + 400 + 170 = 1570 -> net +2280
    // B paid 1000; owed 1000 + 600 = 1600 -> net -600
    // C paid 0; owed 1000 + 680 = 1680 -> net -1680
    expect(result.balances.A).toBe(2280);
    expect(result.balances.B).toBe(-600);
    expect(result.balances.C).toBe(-1680);
    expect(result.transfers).toHaveLength(2);
    expect(result.transfers[0].upiLink).toContain('upi://pay?');
    expect(result.transfers[0].upiLink).toContain('pa=a%40okhdfcbank');

    // Verify settle-up zeros out C's debt
    const settled = computeGroupSettlementsDecimal(
      members,
      [
        ...expenses,
        {
          id: 's1',
          description: 'Settlement C -> A',
          paidBy: 'C',
          amount: 1680,
          currency: 'INR',
          fxToInr: 1,
          splitMode: 'settlement',
          participants: ['A'],
          date: '2026-12-04',
        },
      ],
      { A: 'a@okhdfcbank' },
      'Goa Trip',
    );
    expect(settled.balances.C).toBe(0);
    expect(settled.transfers).toHaveLength(1);
    expect(settled.transfers[0].from).toBe('B');
    expect(settled.transfers[0].amountInr).toBe(600);
  });

  it('builds valid UPI links and supports CSV round-trip serialization', () => {
    expect(
      buildUpiPaymentLink({ payeeVpa: 'test@upi', payeeName: 'Test', amountInr: 500, note: 'Rent' }),
    ).toContain('am=500.00');
    expect(
      buildUpiPaymentLink({ payeeVpa: 'invalid', payeeName: 'Test', amountInr: 500, note: 'Rent' }),
    ).toBeNull();

    const csv = toCsv([
      { Name: 'Hotel, "Deluxe"', Amount: 4500 },
      { Name: 'Cab', Amount: 850 },
    ]);
    const parsed = parseCsv(csv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].Name).toBe('Hotel, "Deluxe"');
    expect(parsed[1].Amount).toBe('850');
  });
});
