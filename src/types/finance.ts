export type CurrencyCode = 'CNY' | 'SGD' | 'HKD' | 'USD';

export type ForeignCurrencyCode = 'SGD' | 'HKD' | 'USD';

export type TransactionType =
  | 'EXPENSE'
  | 'FIXED_LARGE'
  | 'REFUND'
  | 'INCOME'
  | 'TRANSFER';

export type AssetClass =
  | 'STOCK'
  | 'FUND'
  | 'BOND'
  | 'GOLD_PAPER'
  | 'GOLD_PHYSICAL'
  | 'CASH';

export type MarketCode = 'CN' | 'HK' | 'US' | 'GOLD_CN' | 'CASH';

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

export type BillImportSource = '' | 'WECHAT' | 'ALIPAY';

export interface TransactionRefundItem {
  id: string;
  refundDate: string; // YYYY-MM-DD
  amountMinor: number; // integer cents in parent tx currency
  amountCnyMinor: number; // integer cents in CNY
  externalOrderId?: string;
  note: string;
  inferredFromStatus?: boolean;
  createdAt: string;
}

export interface TransactionRecord {
  id: string;
  txDate: string; // YYYY-MM-DD
  txType: TransactionType;
  amountMinor: number; // integer cents (always >= 0, original amount)
  currency: CurrencyCode;
  fxRateUsed: number; // 1 unit currency -> CNY
  amountCnyMinor: number; // integer cents (original amount in CNY)
  refundedAmountMinor: number; // total refunded cents in tx currency
  refundedCnyMinor: number; // total refunded cents in CNY
  refunds: TransactionRefundItem[]; // subsequent refunds linked to this transaction
  importSource: BillImportSource;
  externalOrderId: string;
  merchantOrderId: string;
  counterparty: string;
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
  spentInBudgetCny: number; // Net daily expense after deducting same-transaction linked refunds
  linkedRefundCny: number; // Total refunded on this month's in-budget expenses (already deducted from spentInBudgetCny)
  refundOffsetCny: number; // Deductible income / standalone refunds that offset monthly total spend
  incomeDeductedCny: number; // Alias of refundOffsetCny for clarity
  netDailySpentCny: number; // spentInBudgetCny - incomeDeductedCny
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

export interface LiveFxSellingRate {
  currency: ForeignCurrencyCode;
  sellingRateCny: number; // 1 Foreign = X CNY (银行现汇卖出价 / 售汇价)
  buyingRateCny: number; // 1 Foreign = X CNY (银行现汇买入价 / 结汇参考)
  sourceBank: string;
  publishedAt: string;
  fetchedAt: string;
}

export interface InvestmentAsset {
  id: string;
  assetClass: AssetClass;
  symbol: string;
  name: string;
  market: MarketCode;
  currency: CurrencyCode;
  quantity: number; // shares for stock/fund, units/lots for bond, grams for gold
  avgCostPrice: number; // price per share/unit or price per gram
  extraFeeTotal: number; // cumulative commissions or gold craftsmanship fee
  currentPrice: number; // latest unit price
  targetCapCny: number | null;
  strategyNote: string;
  quoteKey: string; // pinned live quote source key e.g. sh510300 / jj161725 / sz000001
  quoteSource: string; // live quote source description e.g. 上交所可转债实时行情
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
  sectorShareRatio: number; // marketValueCny / sectorMarketValueCny (fallback costCny / sectorCostCny)
  isStockFundSector: boolean; // true for STOCK | FUND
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
  bondsTargetPct: number;
  goldTargetPct: number;
  cashTargetPct: number;
  stocksBudgetRatio: number; // stocksCostCny / totalBudgetCny
  bondsBudgetRatio: number; // bondsCostCny / totalBudgetCny
  goldBudgetRatio: number; // goldCostCny / totalBudgetCny
  cashBudgetRatio: number; // cashMarketValueCny / totalBudgetCny
  stocksMarketValueCny: number;
  stocksCostCny: number;
  stocksPnlCny: number;
  bondsMarketValueCny: number;
  bondsCostCny: number;
  bondsPnlCny: number;
  goldMarketValueCny: number;
  goldCostCny: number;
  goldPnlCny: number;
  goldTotalGrams: number;
  goldWeightedAvgPriceCny: number;
  cashMarketValueCny: number;
  cashCostCny: number;
  stocksShareRatio: number;
  bondsShareRatio: number;
  goldShareRatio: number;
  cashShareRatio: number;
  valuations: AssetValuation[];
}

export interface DcaPlan {
  id: string;
  targetAssetId: string;
  cashAssetId: string;
  amountPerDay: number; // Deduction amount per trading day in targetAsset currency
  feePerTrade: number; // Per-trade manual fee in targetAsset currency
  startDate: string; // YYYY-MM-DD
  lastExecutedDate: string | null; // YYYY-MM-DD
  enabled: boolean;
  totalExecutedCount: number;
  totalExecutedAmount: number;
  note: string;
  createdAt: string;
}

export interface DcaExecutionRecord {
  id: string;
  planId: string;
  tradeDate: string; // YYYY-MM-DD
  targetAssetId: string;
  cashAssetId: string;
  deductedCashAmount: number;
  investedAmount: number;
  fee: number;
  unitPrice: number;
  purchasedQuantity: number;
  createdAt: string;
}

export interface DcaAutoRunOutcome {
  executedCount: number;
  totalInvestedCny: number;
  executedDetails: string[];
  insufficientWarnings: string[];
}

export interface AppSettings {
  pnlColorScheme: PnLColorScheme;
  defaultMonthlyBudgetCny: number;
  goldReferencePriceCny: number;
  portfolioTotalBudgetCny: number;
  stocksTargetPct: number;
  bondsTargetPct: number;
  goldTargetPct: number;
  cashTargetPct: number;
}
