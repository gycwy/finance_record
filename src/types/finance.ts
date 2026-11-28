export type CurrencyCode = 'CNY' | 'SGD' | 'HKD' | 'USD';

export type ForeignCurrencyCode = 'SGD' | 'HKD' | 'USD';

export type TransactionType =
  | 'EXPENSE'
  | 'FIXED_LARGE'
  | 'REFUND'
  | 'INCOME'
  | 'TRANSFER';

export type AssetClass = 'STOCK' | 'FUND' | 'GOLD_PAPER' | 'GOLD_PHYSICAL';

export type MarketCode = 'CN' | 'HK' | 'US' | 'GOLD_CN';

export type TradeAction = 'BUY' | 'SELL' | 'DIVIDEND' | 'SNAPSHOT_ADJUST';

export type PnLColorScheme = 'CN_RED_UP' | 'INTL_GREEN_UP';

export interface CurrencyMeta {
  code: CurrencyCode;
  name: string;
  shortName: string;
  symbol: string;
  badge: string;
}

export interface CategoryPreset {
  id: string;
  name: string;
  txType: TransactionType;
  iconName: string;
  defaultCurrency: CurrencyCode;
  defaultAccountId: string;
  defaultInBudget: boolean;
  quickTags: string[];
}

export interface AccountPreset {
  id: string;
  name: string;
  defaultCurrency: CurrencyCode;
  isCredit: boolean;
  isPrepaid?: boolean;
}

export interface TransactionRecord {
  id: string;
  txDate: string; // YYYY-MM-DD
  txType: TransactionType;
  amountMinor: number; // integer cents (always >= 0)
  currency: CurrencyCode;
  fxRateUsed: number; // 1 unit currency -> CNY
  amountCnyMinor: number; // integer cents
  categoryId: string;
  quickTag: string;
  accountId: string;
  targetAccountId: string | null;
  isSettled: boolean;
  inBudget: boolean;
  isCustodial: boolean;
  note: string;
  createdAt: string;
}

export interface MonthlyConfig {
  yearMonth: string; // YYYY-MM
  sgdToCnyRate: number;
  hkdToCnyRate: number;
  usdToCnyRate: number;
  budgetCnyMinor: number;
  carryoverMinor: number;
  note: string;
}

export interface MonthlyBudgetSummary {
  yearMonth: string;
  budgetTotalCny: number;
  spentInBudgetCny: number;
  refundOffsetCny: number;
  netDailySpentCny: number;
  fixedLargeCny: number;
  fixedLargeForeign: Record<ForeignCurrencyCode, number>;
  incomePersonalCny: number;
  incomeCustodialCny: number;
  unsettledCny: number;
  unsettledCount: number;
  remainingCny: number;
  remainingDays: number;
  dailyAllowanceCny: number;
}

export interface FxExchangeRecord {
  id: string;
  exchangeDate: string; // YYYY-MM-DD
  fromCurrency: CurrencyCode;
  fromAmountMinor: number;
  toCurrency: CurrencyCode;
  toAmountMinor: number;
  exchangeRate: number; // Display rate according to quoteBaseCurrency (1 base = rate quote)
  quoteBaseCurrency: CurrencyCode; // e.g. 'SGD' means rate is 1 SGD = X CNY
  cnyCostDeltaMinor: number; // Internal CNY cost basis transfer
  channel: string;
  note: string;
  createdAt: string;
}

export interface OfflineCurrencyRate {
  currency: ForeignCurrencyCode;
  manualRateCny: number;
  useHoldingCost: boolean;
  updatedAt: string;
}

export interface ForeignHoldingPool {
  currency: ForeignCurrencyCode;
  netForeignAmount: number;
  netCnyCost: number;
  avgCostRateCny: number; // 0 if no net positive balance
  effectiveRateCny: number; // avgCostRateCny (if enabled & > 0) else manualRateCny
  manualRateCny: number;
  useHoldingCost: boolean;
  recordCount: number;
}

export interface InvestmentAsset {
  id: string;
  assetClass: AssetClass;
  symbol: string;
  name: string;
  market: MarketCode;
  currency: CurrencyCode;
  quantity: number; // shares for stock/fund, grams for gold
  avgCostPrice: number; // price per share or price per gram
  extraFeeTotal: number; // cumulative commissions or gold craftsmanship fee
  currentPrice: number; // latest manual unit price
  targetCapCny: number | null;
  strategyNote: string;
  priceUpdatedAt: string;
  sortOrder: number;
}

export interface InvestmentTrade {
  id: string;
  assetId: string;
  tradeDate: string;
  action: TradeAction;
  quantity: number;
  unitPrice: number;
  fee: number;
  realizedPnl: number;
  note: string;
  createdAt: string;
}

export interface AssetValuation {
  asset: InvestmentAsset;
  fxRateToCny: number;
  costNative: number;
  costCny: number;
  marketValueNative: number;
  marketValueCny: number;
  unrealizedPnlNative: number;
  unrealizedPnlCny: number;
  unrealizedPnlRate: number; // decimal e.g. 0.085 = +8.5%
  capUtilization: number | null; // costCny / targetCapCny
  budgetShareRatio: number; // costCny / portfolioTotalBudgetCny
}

export interface PortfolioSummary {
  totalMarketValueCny: number;
  totalCostCny: number;
  totalFeeCny: number;
  totalUnrealizedPnlCny: number;
  totalUnrealizedPnlRate: number;
  totalRealizedPnlCny: number;
  totalBudgetCny: number;
  totalPositionRatio: number; // totalCostCny / totalBudgetCny
  remainingBudgetCny: number;
  stocksTargetPct: number;
  goldTargetPct: number;
  stocksBudgetRatio: number; // stocksCostCny / totalBudgetCny
  goldBudgetRatio: number; // goldCostCny / totalBudgetCny
  stocksMarketValueCny: number;
  stocksCostCny: number;
  stocksPnlCny: number;
  goldMarketValueCny: number;
  goldCostCny: number;
  goldPnlCny: number;
  goldTotalGrams: number;
  goldWeightedAvgPriceCny: number;
  stocksShareRatio: number;
  goldShareRatio: number;
  valuations: AssetValuation[];
}

export interface AppSettings {
  pnlColorScheme: PnLColorScheme;
  defaultMonthlyBudgetCny: number;
  goldReferencePriceCny: number;
  portfolioTotalBudgetCny: number;
  stocksTargetPct: number;
  goldTargetPct: number;
}
