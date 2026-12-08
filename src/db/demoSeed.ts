import { getDb } from './sqliteAdapter';
import { createDcaPlan } from '../services/dcaService';
import { createFxExchange } from '../services/fxService';
import { createTransaction } from '../services/ledgerService';
import {
  createInvestmentAsset,
  updatePortfolioPositionPlan,
} from '../services/portfolioService';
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
    txType: 'INCOME',
    amount: 200,
    currency: 'CNY',
    categoryId: 'income_main',
    quickTag: '拼多多退款',
    accountId: 'wechat_lqt',
    isSettled: true,
    inBudget: true,
    note: '抵扣月计总支出示例',
  });

  // Sample Portfolio: A-Share Fund / Stock / Bond / Gold / Cash + Trading-Day Auto-DCA Plan
  await updatePortfolioPositionPlan({
    totalBudgetCny: 120000,
    stocksTargetPct: 55,
    bondsTargetPct: 15,
    goldTargetPct: 15,
    cashTargetPct: 15,
  });

  const csi300Fund = await createInvestmentAsset({
    assetClass: 'FUND',
    symbol: '510300',
    name: '沪深300ETF',
    market: 'CN',
    currency: 'CNY',
    quantity: 3000,
    avgCostPrice: 3.98,
    extraFeeTotal: 6,
    currentPrice: 4.064,
    targetCapCny: 25000,
    strategyNote: 'A股宽基基金定投底仓',
    quoteSource: '上交所A股基金(ETF)实时行情',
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
    quoteSource: '港交所实时行情',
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
    quoteSource: '美股实时行情',
  });
  await createInvestmentAsset({
    assetClass: 'BOND',
    symbol: '511260',
    name: '十年国债ETF',
    market: 'CN',
    currency: 'CNY',
    quantity: 100,
    avgCostPrice: 134.8,
    extraFeeTotal: 0,
    currentPrice: 136.408,
    targetCapCny: 20000,
    strategyNote: '稳健固收底仓',
    quoteSource: '上交所债券ETF实时行情',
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
    quoteSource: '上海金交所AU9999实时金价',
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
  const cnyCash = await createInvestmentAsset({
    assetClass: 'CASH',
    symbol: 'CASH',
    name: '余额宝 / 货币基金',
    market: 'CASH',
    currency: 'CNY',
    quantity: 15000,
    avgCostPrice: 1,
    currentPrice: 1,
    targetCapCny: 20000,
    strategyNote: '定投扣款与大跌加仓备用子弹',
  });
  await createInvestmentAsset({
    assetClass: 'CASH',
    symbol: 'CASH',
    name: '美股账户美元现金',
    market: 'CASH',
    currency: 'USD',
    quantity: 800,
    avgCostPrice: 1,
    currentPrice: 1,
    strategyNote: '待低吸美股储备',
  });

  await createDcaPlan({
    targetAssetId: csi300Fund.id,
    cashAssetId: cnyCash.id,
    amountPerDay: 200,
    feePerTrade: 0,
    startDate: today,
    note: '每个交易日自动从余额宝扣款定投',
    runImmediatelyIfDue: true,
  });
}

export async function clearAllUserData(): Promise<void> {
  const db = await getDb();
  await db.executeBatch([
    { sql: `DELETE FROM transactions` },
    { sql: `DELETE FROM fx_exchanges` },
    { sql: `DELETE FROM dca_executions` },
    { sql: `DELETE FROM dca_plans` },
    { sql: `DELETE FROM investment_trades` },
    { sql: `DELETE FROM investment_assets` },
  ]);
}
