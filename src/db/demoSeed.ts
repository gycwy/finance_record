import { getDb } from './sqliteAdapter';
import { createFxExchange } from '../services/fxService';
import { createTransaction } from '../services/ledgerService';
import { createInvestmentAsset } from '../services/portfolioService';
import { getCurrentYearMonth, getTodayIso } from '../utils/format';

export async function loadSampleDemoData(): Promise<void> {
  const ym = getCurrentYearMonth();
  const today = getTodayIso();

  // Sample FX records covering CNY, SGD, HKD, USD
  await createFxExchange({
    exchangeDate: `${ym}-02`,
    fromCurrency: 'CNY',
    fromAmount: 10620,
    toCurrency: 'SGD',
    toAmount: 2000,
    exchangeRate: 5.31,
    quoteBaseCurrency: 'SGD',
    channel: '工行购汇',
    note: '本月生活费及房租购汇',
  });
  await createFxExchange({
    exchangeDate: `${ym}-05`,
    fromCurrency: 'CNY',
    fromAmount: 7150,
    toCurrency: 'USD',
    toAmount: 1000,
    exchangeRate: 7.15,
    quoteBaseCurrency: 'USD',
    channel: '券商换汇',
    note: '美股账户入金',
  });
  await createFxExchange({
    exchangeDate: `${ym}-08`,
    fromCurrency: 'CNY',
    fromAmount: 9200,
    toCurrency: 'HKD',
    toAmount: 10000,
    exchangeRate: 0.92,
    quoteBaseCurrency: 'HKD',
    channel: '中行购汇',
    note: '港股储备',
  });

  // Sample Expenses (SGD daily, CNY daily, Fixed large rent, Refund offset, Unsettled credit)
  await createTransaction({
    txDate: `${ym}-03`,
    txType: 'FIXED_LARGE',
    amount: 2500,
    currency: 'SGD',
    categoryId: 'fixed',
    quickTag: '房租',
    accountId: 'icbc_sg',
    isSettled: true,
    inBudget: false,
    note: '不计入月度日常预算',
  });
  await createTransaction({
    txDate: `${ym}-03`,
    txType: 'FIXED_LARGE',
    amount: 112.5,
    currency: 'SGD',
    categoryId: 'fixed',
    quickTag: '水电',
    accountId: 'icbc_sg',
    isSettled: true,
    inBudget: false,
  });
  await createTransaction({
    txDate: today,
    txType: 'EXPENSE',
    amount: 14,
    currency: 'SGD',
    categoryId: 'food',
    quickTag: '吃饭（寿司）',
    accountId: 'icbc_sg',
    isSettled: true,
    inBudget: true,
  });
  await createTransaction({
    txDate: today,
    txType: 'EXPENSE',
    amount: 79.85,
    currency: 'CNY',
    categoryId: 'grocery',
    quickTag: '超市（FP）',
    accountId: 'wechat_lqt',
    isSettled: true,
    inBudget: true,
  });
  await createTransaction({
    txDate: today,
    txType: 'EXPENSE',
    amount: 10,
    currency: 'SGD',
    categoryId: 'transport',
    quickTag: '地铁交通',
    accountId: 'icbc_sg',
    isSettled: true,
    inBudget: true,
  });
  await createTransaction({
    txDate: today,
    txType: 'EXPENSE',
    amount: 128,
    currency: 'CNY',
    categoryId: 'entertainment',
    quickTag: '无畏契约充值',
    accountId: 'boc_cc',
    isSettled: false,
    inBudget: true,
    note: '信用卡待入账示例',
  });
  await createTransaction({
    txDate: today,
    txType: 'REFUND',
    amount: 35.5,
    currency: 'CNY',
    categoryId: 'refund_offset',
    quickTag: '拼多多退款',
    accountId: 'wechat_lqt',
    isSettled: true,
    inBudget: true,
  });

  // Sample Portfolio: A-ETF / HK Stock / US Stock + Gold (Paper & Physical) with realistic fees
  await createInvestmentAsset({
    assetClass: 'STOCK',
    symbol: '510300',
    name: '沪深300ETF',
    market: 'CN',
    currency: 'CNY',
    quantity: 3000,
    avgCostPrice: 3.98,
    extraFeeTotal: 6,
    currentPrice: 4.162,
    targetCapCny: 20000,
    strategyNote: '宽基定投底仓',
  });
  await createInvestmentAsset({
    assetClass: 'STOCK',
    symbol: '00700',
    name: '腾讯控股',
    market: 'HK',
    currency: 'HKD',
    quantity: 100,
    avgCostPrice: 342.5,
    extraFeeTotal: 45,
    currentPrice: 352.0,
    targetCapCny: 40000,
    strategyNote: '长线核心底仓',
  });
  await createInvestmentAsset({
    assetClass: 'STOCK',
    symbol: 'NVDA',
    name: '英伟达',
    market: 'US',
    currency: 'USD',
    quantity: 12,
    avgCostPrice: 138.0,
    extraFeeTotal: 2.5,
    currentPrice: 150.49,
    targetCapCny: 20000,
    strategyNote: '分批止盈',
  });
  await createInvestmentAsset({
    assetClass: 'GOLD_PAPER',
    symbol: 'AU9999',
    name: '工行积存金',
    market: 'GOLD_CN',
    currency: 'CNY',
    quantity: 20,
    avgCostPrice: 745.0,
    extraFeeTotal: 40,
    currentPrice: 782.0,
    strategyNote: '回调定投攒克数',
  });
  await createInvestmentAsset({
    assetClass: 'GOLD_PHYSICAL',
    symbol: 'BAR',
    name: '银行投资金条',
    market: 'GOLD_CN',
    currency: 'CNY',
    quantity: 10,
    avgCostPrice: 755.0,
    extraFeeTotal: 120,
    currentPrice: 782.0,
    strategyNote: '长期压箱底防风险',
  });
}

export async function clearAllUserData(): Promise<void> {
  const db = await getDb();
  await db.executeBatch([
    { sql: `DELETE FROM transactions` },
    { sql: `DELETE FROM fx_exchanges` },
    { sql: `DELETE FROM investment_trades` },
    { sql: `DELETE FROM investment_assets` },
  ]);
}
