import { beforeEach, describe, expect, it } from 'vitest';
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
  updateAllGoldReferencePrice,
  updatePortfolioPositionPlan,
} from '../portfolioService';
import {
  buildTencentQueryKey,
  parseTencentQuotesText,
} from '../quoteService';
import { evaluateMathExpression, toMinor } from '../../utils/format';

describe('Finance Core Domain Services (Offline SQLite)', () => {
  beforeEach(async () => {
    await createInMemoryTestDb();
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
});
