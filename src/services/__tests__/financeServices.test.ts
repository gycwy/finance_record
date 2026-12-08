import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    CapacitorHttp: {
      ...actual.CapacitorHttp,
      get: vi.fn(),
    },
  };
});
import { createInMemoryTestDb } from '../../db/sqliteAdapter';
import {
  computeExchangeRate,
  computeFromAmountFromRate,
  computeToAmountFromRate,
  convertFourCurrencies,
  createFxExchange,
  getForeignHoldingPools,
  resolveDefaultQuoteBase,
} from '../fxService';
import {
  createTransaction,
  getMonthlyBudgetSummary,
  updateMonthlyConfig,
} from '../ledgerService';
import {
  createInvestmentAsset,
  getPortfolioSummary,
  recordInvestmentTrade,
  refreshPortfolioLivePrices,
  updateAllGoldReferencePrice,
  updateCashAssetBalance,
  updatePortfolioPositionPlan,
} from '../portfolioService';
import { createDcaPlan, processDueDcaPlans } from '../dcaService';
import {
  buildTencentQueryCandidates,
  buildTencentQueryKey,
  containsGarbledChars,
  decodeCapacitorBinaryText,
  lookupSingleSymbolLiveQuote,
  parseBocWhpjSellingRates,
  parseCmbFxSellingRates,
  parseTencentQuotesDetailed,
  parseTencentQuotesText,
  resolveQuoteSourceLabel,
} from '../quoteService';
import { evaluateMathExpression, toMinor } from '../../utils/format';
import { isTradingDay, listTradingDaysBetween } from '../../utils/tradingCalendar';

describe('Finance Core Domain Services (Offline SQLite)', () => {
  beforeEach(async () => {
    await createInMemoryTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('evaluates quick-add arithmetic expressions safely', () => {
    expect(evaluateMathExpression('1085.11/3')).toBe(361.7);
    expect(evaluateMathExpression('25.5+12.8')).toBe(38.3);
    expect(evaluateMathExpression('6×2-1.5')).toBe(10.5);
    expect(evaluateMathExpression('100÷0')).toBeNull();
    expect(evaluateMathExpression('alert(1)')).toBeNull();
  });

  it('computes 4-currency FX 3-from-2 and weighted holding cost pools accurately', async () => {
    // CNY -> SGD quote & 3-from-2 calculation (e.g. 10002.65 CNY -> 1837 SGD => 5.4451)
    const base = resolveDefaultQuoteBase('CNY', 'SGD');
    expect(base).toBe('SGD');
    const rate1 = computeExchangeRate('CNY', 10002.65, 'SGD', 1837, base);
    expect(rate1).toBeCloseTo(5.4451, 4);
    expect(computeToAmountFromRate('CNY', 5300.5, 5.3005, 'SGD')).toBe(1000);
    expect(computeFromAmountFromRate('CNY', 1000, 5.3005, 'SGD')).toBe(5300.5);

    // Record buy SGD, buy SGD again, and sell-back SGD -> CNY
    await createFxExchange({
      exchangeDate: '2026-11-01',
      fromCurrency: 'CNY',
      fromAmount: 10600,
      toCurrency: 'SGD',
      toAmount: 2000,
      exchangeRate: 5.3,
    });
    await createFxExchange({
      exchangeDate: '2026-11-05',
      fromCurrency: 'SGD',
      fromAmount: 500,
      toCurrency: 'CNY',
      toAmount: 2635,
      exchangeRate: 5.27,
    });
    // Cross-foreign swap: SGD -> USD (500 SGD -> 370 USD)
    await createFxExchange({
      exchangeDate: '2026-11-10',
      fromCurrency: 'SGD',
      fromAmount: 500,
      toCurrency: 'USD',
      toAmount: 370,
      exchangeRate: 1.3514,
    });
    // Buy HKD with CNY
    await createFxExchange({
      exchangeDate: '2026-11-12',
      fromCurrency: 'CNY',
      fromAmount: 9200,
      toCurrency: 'HKD',
      toAmount: 10000,
      exchangeRate: 0.92,
    });

    const pools = await getForeignHoldingPools();
    // SGD remaining: 2000 - 500 - 500 = 1000 SGD
    expect(pools.SGD.netForeignAmount).toBe(1000);
    // Cost before cross-swap: (10600 - 2635) / 1500 = 5.31 CNY/SGD
    expect(pools.SGD.avgCostRateCny).toBeCloseTo(5.31, 2);
    // USD pool inherited 500 * 5.31 = 2655 CNY for 370 USD -> avg 7.1757
    expect(pools.USD.netForeignAmount).toBe(370);
    expect(pools.USD.avgCostRateCny).toBeCloseTo(2655 / 370, 3);
    expect(pools.HKD.avgCostRateCny).toBe(0.92);

    // Offline 4-currency simultaneous converter
    const conv = convertFourCurrencies('SGD', 100, {
      CNY: 1,
      SGD: 5.31,
      HKD: 0.92,
      USD: 7.15,
    });
    expect(conv.CNY).toBe(531);
    expect(conv.HKD).toBeCloseTo(531 / 0.92, 1);
    expect(conv.USD).toBeCloseTo(531 / 7.15, 1);
  });

  it('isolates fixed large rent/tuition from daily budget and computes daily allowance', async () => {
    await updateMonthlyConfig({
      yearMonth: '2026-11',
      sgdToCnyRate: 5.31,
      hkdToCnyRate: 0.92,
      usdToCnyRate: 7.15,
      budgetCnyMinor: toMinor(5000),
      carryoverMinor: 0,
      note: '',
    });

    // Fixed large rent: 2500 SGD (should NOT count toward daily budget)
    await createTransaction({
      txDate: '2026-11-03',
      txType: 'FIXED_LARGE',
      amount: 2500,
      currency: 'SGD',
      categoryId: 'fixed',
      quickTag: '房租',
      accountId: 'icbc_sg',
      isSettled: false,
      inBudget: false,
    });

    // Daily SGD expense: 100 SGD = 531 CNY
    await createTransaction({
      txDate: '2026-11-05',
      txType: 'EXPENSE',
      amount: 100,
      currency: 'SGD',
      categoryId: 'food',
      quickTag: '吃饭',
      accountId: 'icbc_sg',
    });

    // Daily CNY expense: 469 CNY -> gross daily = 1000 CNY
    await createTransaction({
      txDate: '2026-11-06',
      txType: 'EXPENSE',
      amount: 469,
      currency: 'CNY',
      categoryId: 'shopping',
      quickTag: '拼多多购物',
      accountId: 'wechat_lqt',
    });

    // Refund offset: 100 CNY -> net daily = 900 CNY
    await createTransaction({
      txDate: '2026-11-07',
      txType: 'REFUND',
      amount: 100,
      currency: 'CNY',
      categoryId: 'refund_offset',
      quickTag: '拼多多退款',
      accountId: 'wechat_lqt',
    });

    // Ref date 2026-11-21 -> 10 remaining days inclusive (21..30)
    const summary = await getMonthlyBudgetSummary('2026-11', '2026-11-21');
    expect(summary.netDailySpentCny).toBe(900);
    expect(summary.fixedLargeForeign.SGD).toBe(2500);
    expect(summary.fixedLargeCny).toBeCloseTo(2500 * 5.31, 1);
    expect(summary.remainingCny).toBe(4100);
    expect(summary.remainingDays).toBe(10);
    expect(summary.dailyAllowanceCny).toBe(410);
    expect(summary.unsettledCount).toBe(1);
  });

  it('tracks stocks and gold weighted average cost, realized P/L, and batch gold price', async () => {
    const stock = await createInvestmentAsset({
      assetClass: 'STOCK',
      symbol: 'AAPL',
      name: '苹果',
      market: 'US',
      currency: 'USD',
      quantity: 10,
      avgCostPrice: 200,
      currentPrice: 220,
      targetCapCny: 30000,
    });

    // Buy 10 more shares at 240 -> new avg = (2000 + 2400) / 20 = 220
    const afterBuy = await recordInvestmentTrade({
      assetId: stock.id,
      tradeDate: '2026-11-10',
      action: 'BUY',
      quantity: 10,
      unitPrice: 240,
    });
    expect(afterBuy.quantity).toBe(20);
    expect(afterBuy.avgCostPrice).toBe(220);

    // Sell 5 shares at 250 -> realized P/L = (250 - 220) * 5 = +150 USD, qty = 15
    const afterSell = await recordInvestmentTrade({
      assetId: stock.id,
      tradeDate: '2026-11-15',
      action: 'SELL',
      quantity: 5,
      unitPrice: 250,
    });
    expect(afterSell.quantity).toBe(15);
    expect(afterSell.avgCostPrice).toBe(220);

    // Reject oversell
    await expect(
      recordInvestmentTrade({
        assetId: stock.id,
        tradeDate: '2026-11-16',
        action: 'SELL',
        quantity: 20,
        unitPrice: 250,
      })
    ).rejects.toThrow('卖出数量超过当前持有数量');

    // Add paper gold & physical gold
    await createInvestmentAsset({
      assetClass: 'GOLD_PAPER',
      symbol: 'AU9999',
      name: '工行积存金',
      market: 'GOLD_CN',
      currency: 'CNY',
      quantity: 10,
      avgCostPrice: 580,
      currentPrice: 600,
    });
    await createInvestmentAsset({
      assetClass: 'GOLD_PHYSICAL',
      symbol: 'BAR',
      name: '金条',
      market: 'GOLD_CN',
      currency: 'CNY',
      quantity: 20,
      avgCostPrice: 595,
      extraFeeTotal: 100,
      currentPrice: 600,
    });

    await updateAllGoldReferencePrice(630);
    const portfolio = await getPortfolioSummary();

    expect(portfolio.goldTotalGrams).toBe(30);
    expect(portfolio.goldWeightedAvgPriceCny).toBe(590); // (10*580 + 20*595)/30
    expect(portfolio.goldMarketValueCny).toBe(30 * 630); // 18900
    expect(portfolio.goldCostCny).toBe(10 * 580 + 20 * 595 + 100); // 17800
    expect(portfolio.goldPnlCny).toBe(1100);
    // 150 USD realized P/L * 7.15 default USD/CNY rate = 1072.5 CNY
    expect(portfolio.totalRealizedPnlCny).toBeCloseTo(150 * 7.15, 1);
  });

  it('deducts manual buy/sell fees on gold & stocks and tracks position budget percentages', async () => {
    await updatePortfolioPositionPlan({
      totalBudgetCny: 50000,
      stocksTargetPct: 60,
      goldTargetPct: 40,
    });

    // Gold with manual buy fee 40, then partial sell with manual sell fee 35
    const gold = await createInvestmentAsset({
      assetClass: 'GOLD_PAPER',
      symbol: 'AU9999',
      name: '工行积存金',
      market: 'GOLD_CN',
      currency: 'CNY',
      quantity: 20,
      avgCostPrice: 700,
      extraFeeTotal: 40,
      currentPrice: 780,
    });

    // Sell 10g at 780 with 35 CNY sell fee
    // Released buy fee = 40 * (10/20) = 20 -> remaining buy fee = 20
    // Net realized P/L = (780 - 700) * 10 - 35 - 20 = 800 - 55 = 745
    const afterSell = await recordInvestmentTrade({
      assetId: gold.id,
      tradeDate: '2026-11-28',
      action: 'SELL',
      quantity: 10,
      unitPrice: 780,
      fee: 35,
      note: '部分止盈含卖出手续费',
    });
    expect(afterSell.quantity).toBe(10);
    expect(afterSell.extraFeeTotal).toBe(20);

    // A-share ETF with manual buy fee 10
    await createInvestmentAsset({
      assetClass: 'STOCK',
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 5000,
      avgCostPrice: 4.0,
      extraFeeTotal: 10,
      currentPrice: 4.2,
    });

    const summary = await getPortfolioSummary();
    // Remaining gold cost = 10*700 + 20 = 7020; ETF cost = 20000 + 10 = 20010 -> Total = 27030
    expect(summary.totalCostCny).toBe(27030);
    expect(summary.totalBudgetCny).toBe(50000);
    expect(summary.remainingBudgetCny).toBe(22970);
    expect(summary.totalPositionRatio).toBeCloseTo(27030 / 50000, 4);
    expect(summary.stocksBudgetRatio).toBeCloseTo(20010 / 50000, 4);
    expect(summary.goldBudgetRatio).toBeCloseTo(7020 / 50000, 4);
    expect(summary.totalRealizedPnlCny).toBe(745);
    // Total fees paid across buy+sell = 40 (gold buy) + 35 (gold sell) + 10 (ETF buy) = 85
    expect(summary.totalFeeCny).toBe(85);
  });

  it('builds Tencent query keys for CN/HK/US stocks, ETFs, and funds and parses quotes', () => {
    const baseAsset = {
      id: 'a',
      name: 'test',
      currency: 'CNY' as const,
      quantity: 1,
      avgCostPrice: 1,
      extraFeeTotal: 0,
      currentPrice: 1,
      targetCapCny: null,
      strategyNote: '',
      quoteSource: '',
      priceUpdatedAt: '2026-11-28',
      sortOrder: 0,
    };

    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'STOCK', market: 'CN', symbol: '600519' })
    ).toBe('sh600519');
    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'STOCK', market: 'CN', symbol: '510300' })
    ).toBe('sh510300');
    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'STOCK', market: 'CN', symbol: '159915' })
    ).toBe('sz159915');
    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'FUND', market: 'CN', symbol: '011452' })
    ).toBe('jj011452');
    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'STOCK', market: 'HK', symbol: '700' })
    ).toBe('hk00700');
    expect(
      buildTencentQueryKey({ ...baseAsset, assetClass: 'STOCK', market: 'US', symbol: 'NVDA' })
    ).toBe('usNVDA');

    const samplePayload = [
      'v_sh510300="1~沪深300ETF~510300~4.162~3.959";',
      'v_hk00700="100~腾讯控股~00700~352.000~341.000";',
      'v_usNVDA="200~英伟达~NVDA.OQ~150.49~149.30";',
      'v_jj011452="011452~华泰柏瑞~0~0~~1.6658~1.6658~14.79~2026-11-27~";',
    ].join('\n');

    const parsed = parseTencentQuotesText(samplePayload);
    expect(parsed.get('sh510300')).toBe(4.162);
    expect(parsed.get('hk00700')).toBe(352);
    expect(parsed.get('usNVDA')).toBe(150.49);
    expect(parsed.get('jj011452')).toBe(1.6658);
  });

  it('deducts personal income from monthly total spend (e.g. 5000 expense - 200 income = 4800)', async () => {
    await updateMonthlyConfig({
      yearMonth: '2026-12',
      sgdToCnyRate: 5.31,
      hkdToCnyRate: 0.92,
      usdToCnyRate: 7.15,
      budgetCnyMinor: toMinor(5000),
      carryoverMinor: 0,
      note: '',
    });

    await createTransaction({
      txDate: '2026-12-02',
      txType: 'EXPENSE',
      amount: 5000,
      currency: 'CNY',
      categoryId: 'shopping',
      quickTag: '购物',
      accountId: 'wechat_lqt',
    });

    // Personal income defaults to deducting from monthly total spend
    await createTransaction({
      txDate: '2026-12-03',
      txType: 'INCOME',
      amount: 200,
      currency: 'CNY',
      categoryId: 'income_main',
      quickTag: 'AA收款',
      accountId: 'wechat_lqt',
    });

    // Custodial income must NOT deduct from monthly total spend
    await createTransaction({
      txDate: '2026-12-04',
      txType: 'INCOME',
      amount: 10000,
      currency: 'CNY',
      categoryId: 'income_main',
      quickTag: '代管资金',
      accountId: 'icbc_cn',
      isCustodial: true,
    });

    const summary = await getMonthlyBudgetSummary('2026-12', '2026-12-07');
    expect(summary.spentInBudgetCny).toBe(5000);
    expect(summary.incomeDeductedCny).toBe(200);
    expect(summary.netDailySpentCny).toBe(4800);
    expect(summary.remainingCny).toBe(200);
    expect(summary.incomeCustodialCny).toBe(10000);
  });

  it('tracks multi-currency cash positions and 3-pillar position percentages', async () => {
    await updatePortfolioPositionPlan({
      totalBudgetCny: 100000,
      stocksTargetPct: 60,
      goldTargetPct: 20,
      cashTargetPct: 20,
    });

    await createInvestmentAsset({
      assetClass: 'STOCK',
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 10000,
      avgCostPrice: 4.0,
      currentPrice: 4.2,
    });

    const cnyCash = await createInvestmentAsset({
      assetClass: 'CASH',
      symbol: 'CASH',
      name: '货币基金',
      market: 'CASH',
      currency: 'CNY',
      quantity: 15000,
      avgCostPrice: 1,
      currentPrice: 1,
    });

    // Deposit 5000 CNY into cash position -> 20000 CNY
    await recordInvestmentTrade({
      assetId: cnyCash.id,
      tradeDate: '2026-12-05',
      action: 'BUY',
      quantity: 5000,
      unitPrice: 1,
    });

    // Interest 88 CNY -> realized P/L
    await recordInvestmentTrade({
      assetId: cnyCash.id,
      tradeDate: '2026-12-06',
      action: 'DIVIDEND',
      quantity: 1,
      unitPrice: 88,
    });

    // USD cash 1000 * 7.15 = 7150 CNY
    const usdCash = await createInvestmentAsset({
      assetClass: 'CASH',
      symbol: 'CASH',
      name: '美元现金',
      market: 'CASH',
      currency: 'USD',
      quantity: 1000,
      avgCostPrice: 1,
      currentPrice: 1,
    });
    await updateCashAssetBalance(usdCash.id, 1000);

    const summary = await getPortfolioSummary();
    expect(summary.cashMarketValueCny).toBeCloseTo(27150, 1);
    expect(summary.cashBudgetRatio).toBeCloseTo(0.2715, 4);
    expect(summary.cashTargetPct).toBe(20);
    expect(summary.totalCostCny).toBeCloseTo(40000 + 27150, 1);
    expect(summary.totalMarketValueCny).toBeCloseTo(42000 + 27150, 1);
    expect(summary.totalUnrealizedPnlCny).toBeCloseTo(2000, 1);
    expect(summary.totalRealizedPnlCny).toBeCloseTo(88, 1);
  });

  it('resolves Bond and A-share Fund live quote keys and identifies real-time sources', () => {
    // A-share exchange ETF & LOF under FUND assetClass should prioritize sh/sz real-time quotes over stale jj NAV
    expect(
      buildTencentQueryCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '510300',
      })
    ).toEqual(['sh510300', 'jj510300']);
    expect(
      buildTencentQueryCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '159915',
      })
    ).toEqual(['sz159915', 'jj159915']);
    expect(
      buildTencentQueryCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '161725',
      })
    ).toEqual(['sz161725', 'jj161725']);
    expect(
      buildTencentQueryCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '011452',
      })
    ).toEqual(['jj011452']);

    // Bond codes: Treasury (019547), Convertible Bond (113682 / 127045), Bond ETF (511260), Bond Fund (006662), US Bond ETF (TLT)
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'CN', symbol: '019547' })
    ).toBe('sh019547');
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'CN', symbol: '113682' })
    ).toBe('sh113682');
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'CN', symbol: '127045' })
    ).toBe('sz127045');
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'CN', symbol: '511260' })
    ).toBe('sh511260');
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'CN', symbol: '006662' })
    ).toBe('jj006662');
    expect(
      buildTencentQueryKey({ assetClass: 'BOND', market: 'US', symbol: 'TLT' })
    ).toBe('usTLT');

    // Construct a realistic 62+ field Tencent bond quote line with f[61] = ZQ-KZZ
    const fields = new Array(65).fill('');
    fields[0] = '1';
    fields[1] = '益丰转债';
    fields[2] = '113682';
    fields[3] = '124.918';
    fields[4] = '123.850';
    fields[61] = 'ZQ-KZZ';
    const rawBondText = [
      `v_sh113682="${fields.join('~')}";`,
      `v_jj006662="006662~易方达安悦超短债A~0.0000~0.0000~~1.0156~1.1968~0.0098~2026-12-04~";`,
    ].join('\n');

    const detailed = parseTencentQuotesDetailed(rawBondText);
    const cb = detailed.get('sh113682')!;
    expect(cb.name).toBe('益丰转债');
    expect(cb.price).toBe(124.918);
    expect(resolveQuoteSourceLabel(cb.key, cb.instrumentType, 'BOND')).toBe(
      '上交所可转债实时行情'
    );

    const bf = detailed.get('jj006662')!;
    expect(bf.name).toBe('易方达安悦超短债A');
    expect(bf.price).toBe(1.0156);
    expect(resolveQuoteSourceLabel(bf.key, bf.instrumentType, 'BOND')).toBe(
      '天天/腾讯公募债基净值'
    );
  });

  it('computes single stock/fund share within the Stock/Fund sector isolated from Bonds, Gold, and Cash', async () => {
    await updatePortfolioPositionPlan({
      totalBudgetCny: 100000,
      stocksTargetPct: 50,
      bondsTargetPct: 20,
      goldTargetPct: 15,
      cashTargetPct: 15,
    });

    const s1 = await createInvestmentAsset({
      assetClass: 'STOCK',
      symbol: '600519',
      name: '贵州茅台',
      market: 'CN',
      currency: 'CNY',
      quantity: 10,
      avgCostPrice: 1400,
      currentPrice: 1500, // Market value = 15,000
    });
    const f1 = await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 1250,
      avgCostPrice: 3.8,
      currentPrice: 4.0, // Market value = 5,000
    });
    const b1 = await createInvestmentAsset({
      assetClass: 'BOND',
      symbol: '511260',
      name: '十年国债ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 100,
      avgCostPrice: 135,
      currentPrice: 136, // Market value = 13,600 (Bond sector, must NOT dilute Stock/Fund sector)
    });
    await createInvestmentAsset({
      assetClass: 'CASH',
      symbol: 'CASH',
      name: '余额宝',
      market: 'CASH',
      currency: 'CNY',
      quantity: 10000,
      avgCostPrice: 1,
      currentPrice: 1,
    });

    const summary = await getPortfolioSummary();
    expect(summary.stocksMarketValueCny).toBe(20000);
    expect(summary.bondsMarketValueCny).toBe(13600);
    expect(summary.bondsTargetPct).toBe(20);

    const vStock = summary.valuations.find((v) => v.asset.id === s1.id)!;
    const vFund = summary.valuations.find((v) => v.asset.id === f1.id)!;
    const vBond = summary.valuations.find((v) => v.asset.id === b1.id)!;

    expect(vStock.isStockFundSector).toBe(true);
    expect(vFund.isStockFundSector).toBe(true);
    expect(vBond.isStockFundSector).toBe(false);
    // 15,000 / 20,000 = 75% and 5,000 / 20,000 = 25%
    expect(vStock.sectorShareRatio).toBeCloseTo(0.75, 4);
    expect(vFund.sectorShareRatio).toBeCloseTo(0.25, 4);
    expect(vBond.sectorShareRatio).toBeCloseTo(1.0, 4);
  });

  it('executes DCA automatically on trading days from selected cash source and skips weekends/holidays idempotently', async () => {
    // Trading day calendar checks: 2026-12-04 (Fri) & 2026-12-07 (Mon) are trading days; 12-05/12-06 weekend; 10-01 National Day holiday
    expect(isTradingDay('2026-12-04', 'CN')).toBe(true);
    expect(isTradingDay('2026-12-05', 'CN')).toBe(false);
    expect(isTradingDay('2026-12-06', 'CN')).toBe(false);
    expect(isTradingDay('2026-12-07', 'CN')).toBe(true);
    expect(isTradingDay('2026-10-01', 'CN')).toBe(false);
    expect(listTradingDaysBetween('2026-12-04', '2026-12-07', 'CN')).toEqual([
      '2026-12-04',
      '2026-12-07',
    ]);

    const cash = await createInvestmentAsset({
      assetClass: 'CASH',
      symbol: 'CASH',
      name: '余额宝现金池',
      market: 'CASH',
      currency: 'CNY',
      quantity: 700,
      avgCostPrice: 1,
      currentPrice: 1,
    });

    const fund = await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 100,
      avgCostPrice: 4.0,
      currentPrice: 4.0,
    });

    // Create DCA of 300 CNY/trading day starting 2026-12-04 without immediate run so we can test deterministic reference date
    await createDcaPlan({
      targetAssetId: fund.id,
      cashAssetId: cash.id,
      amountPerDay: 300,
      feePerTrade: 0,
      startDate: '2026-12-04',
      runImmediatelyIfDue: false,
    });

    // Run as of Monday 2026-12-07 -> should execute Fri 12-04 and Mon 12-07 (2 trading days = 600 CNY deducted, 150 shares added)
    const run1 = await processDueDcaPlans('2026-12-07');
    expect(run1.executedCount).toBe(2);
    expect(run1.totalInvestedCny).toBe(600);
    expect(run1.insufficientWarnings).toHaveLength(0);

    // Re-run on same day 2026-12-07 -> must be idempotent (0 executions)
    const run2 = await processDueDcaPlans('2026-12-07');
    expect(run2.executedCount).toBe(0);

    const summaryAfter2 = await getPortfolioSummary();
    const cashAfter2 = summaryAfter2.valuations.find(
      (v) => v.asset.id === cash.id
    )!;
    const fundAfter2 = summaryAfter2.valuations.find(
      (v) => v.asset.id === fund.id
    )!;
    expect(cashAfter2.asset.quantity).toBe(100); // 700 - 600
    expect(fundAfter2.asset.quantity).toBe(250); // 100 + 75 + 75

    // Next trading day Tue 2026-12-08 requires 300 CNY but cash only has 100 CNY -> safely warns without negative cash
    const run3 = await processDueDcaPlans('2026-12-08');
    expect(run3.executedCount).toBe(0);
    expect(run3.insufficientWarnings.length).toBe(1);
    const summaryAfter3 = await getPortfolioSummary();
    expect(
      summaryAfter3.valuations.find((v) => v.asset.id === cash.id)!.asset
        .quantity
    ).toBe(100);
  });

  it('parses real-time bank FX selling rates (售汇价 / 现汇卖出价) from BOC HTML and CMB JSON', () => {
    const sampleBocHtml = `
      <table>
        <tr><th>货币名称</th><th>现汇买入价</th><th>现钞买入价</th><th>现汇卖出价</th><th>现钞卖出价</th><th>中行折算价</th><th>发布时间</th></tr>
        <tr><td>港币</td><td>84.93</td><td>84.93</td><td>85.27</td><td>85.27</td><td>85.62</td><td>2026/12/07 14:19:39</td></tr>
        <tr><td>新加坡元</td><td>512.87</td><td>512.87</td><td>516.73</td><td>516.73</td><td>515.99</td><td>2026/12/07 14:19:39</td></tr>
        <tr><td>美元</td><td>665.47</td><td>665.47</td><td>668.27</td><td>668.27</td><td>670.73</td><td>2026/12/07 14:19:39</td></tr>
      </table>
    `;
    const boc = parseBocWhpjSellingRates(sampleBocHtml);
    expect(boc.SGD?.sellingRateCny).toBe(5.1673);
    expect(boc.SGD?.buyingRateCny).toBe(5.1287);
    expect(boc.HKD?.sellingRateCny).toBe(0.8527);
    expect(boc.USD?.sellingRateCny).toBe(6.6827);

    const sampleCmbJson = {
      returnCode: 'SUC0000',
      body: [
        { ccyNbr: '新加坡元', rthOfr: '516.83', rthBid: '512.71', ratDat: '2026年12月07日', ratTim: '14:23:56' },
        { ccyNbr: '港币', rthOfr: '85.27', rthBid: '84.93', ratDat: '2026年12月07日', ratTim: '14:23:56' },
        { ccyNbr: '美元', rthOfr: '668.40', rthBid: '665.50', ratDat: '2026年12月07日', ratTim: '14:23:56' },
      ],
    };
    const cmb = parseCmbFxSellingRates(sampleCmbJson);
    expect(cmb.SGD?.sellingRateCny).toBe(5.1683);
    expect(cmb.HKD?.sellingRateCny).toBe(0.8527);
    expect(cmb.USD?.sellingRateCny).toBe(6.684);
  });

  it('decodes GBK Base64 binary responses on native Android without garbled Chinese fund names', async () => {
    // Authentic GBK bytes of Tencent mutual fund lines Base64-encoded with 76-char line breaks (Android Base64.DEFAULT)
    const gbkFundsBase64WithNewlines = [
      'dl9qajAwMDAwMT0iMDAwMDAxfruqz8SzybOku+y6z34wLjAwMDB+MC4wMDAwfn4xLjAyMzB+My41',
      'OTYwfi0wLjY3OTZ+MjAyNi0xMi0wN34iOwp2X2pqMDExNDUyPSIwMTE0NTJ+u6rMqbDYyPDWysG/',
      's8mzpLvsus9DfjAuMDAwMH4wLjAwMDB+fjEuNTI0NX4xLjUyNDV+LTUuMzUxN34yMDI2LTEyLTA3',
      'fiI7',
    ].join('\n');

    const decoded = decodeCapacitorBinaryText(
      gbkFundsBase64WithNewlines,
      'gbk',
      { 'Content-Type': 'text/html; charset=GBK' }
    );
    expect(containsGarbledChars(decoded)).toBe(false);

    const parsed = parseTencentQuotesDetailed(decoded);
    expect(parsed.get('jj000001')?.name).toBe('华夏成长混合');
    expect(parsed.get('jj000001')?.price).toBe(1.023);
    expect(parsed.get('jj011452')?.name).toBe('华泰柏瑞质量成长混合C');
    expect(parsed.get('jj011452')?.price).toBe(1.5245);

    // End-to-end native lookup test verifying CapacitorHttp uses responseType: 'arraybuffer'
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const httpGetSpy = vi.mocked(CapacitorHttp.get);
    httpGetSpy.mockResolvedValue({
      status: 200,
      url: 'https://qt.gtimg.cn/q=jj011452',
      headers: { 'Content-Type': 'text/html; charset=GBK' },
      data: gbkFundsBase64WithNewlines,
    });

    const lookup = await lookupSingleSymbolLiveQuote({
      assetClass: 'FUND',
      market: 'CN',
      symbol: '011452',
    });
    expect(httpGetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://qt.gtimg.cn/q=jj011452',
        responseType: 'arraybuffer',
      })
    );
    expect(lookup?.name).toBe('华泰柏瑞质量成长混合C');
    expect(lookup?.price).toBe(1.5245);
    expect(containsGarbledChars(lookup?.name ?? '')).toBe(false);

    // Verify refreshPortfolioLivePrices repairs previously saved garbled names while preserving clean custom names
    const garbledFund = await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '011452',
      name: '\uFFFD\uFFFD质量成长混合C',
      market: 'CN',
      currency: 'CNY',
      quantity: 100,
      avgCostPrice: 1.5,
      currentPrice: 1.5,
    });
    const customNamedEtf = await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '510300',
      name: '我的沪深300定投',
      market: 'CN',
      currency: 'CNY',
      quantity: 100,
      avgCostPrice: 4.0,
      currentPrice: 4.0,
    });

    const gbkEtfBase64 =
      'dl9zaDUxMDMwMD0iMX67psnuMzAwRVRGu6rMqbDYyPB+NTEwMzAwfjQuMDg4fjQuMDYzIjs=';
    httpGetSpy.mockImplementation(async (opts) => {
      if (opts.url.includes('eastmoney')) {
        return {
          status: 200,
          url: opts.url,
          headers: { 'Content-Type': 'application/json' },
          data: { data: { f43: 75000, f59: 2 } },
        };
      }
      // Combine both GBK responses for batch query
      const combined = Buffer.concat([
        Buffer.from(gbkFundsBase64WithNewlines.replace(/\s+/g, ''), 'base64'),
        Buffer.from('\n', 'ascii'),
        Buffer.from(gbkEtfBase64, 'base64'),
      ]).toString('base64');
      return {
        status: 200,
        url: opts.url,
        headers: { 'Content-Type': 'text/html; charset=GBK' },
        data: combined,
      };
    });

    await refreshPortfolioLivePrices();
    const afterRefresh = await getPortfolioSummary();
    const repaired = afterRefresh.valuations.find(
      (v) => v.asset.id === garbledFund.id
    )!;
    const preserved = afterRefresh.valuations.find(
      (v) => v.asset.id === customNamedEtf.id
    )!;
    expect(repaired.asset.name).toBe('华泰柏瑞质量成长混合C');
    expect(repaired.asset.currentPrice).toBe(1.5245);
    expect(preserved.asset.name).toBe('我的沪深300定投');
    expect(preserved.asset.currentPrice).toBe(4.088);
  });
});
