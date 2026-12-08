import { getDb } from '../db/sqliteAdapter';
import type {
  AssetClass,
  AssetValuation,
  CurrencyCode,
  InvestmentAsset,
  InvestmentTrade,
  MarketCode,
  PortfolioSummary,
  TradeAction,
} from '../types/finance';
import { generateId, getTodayIso, roundTo } from '../utils/format';
import { getEffectiveCnyRatesMap } from './fxService';
import { getAppSettings, saveAppSetting } from './ledgerService';
import {
  containsGarbledChars,
  fetchLivePortfolioQuotes,
} from './quoteService';

function mapAssetRow(row: Record<string, unknown>): InvestmentAsset {
  return {
    id: String(row.id),
    assetClass: String(row.asset_class) as AssetClass,
    symbol: String(row.symbol ?? ''),
    name: String(row.name),
    market: String(row.market) as MarketCode,
    currency: String(row.currency) as CurrencyCode,
    quantity: Number(row.quantity),
    avgCostPrice: Number(row.avg_cost_price),
    extraFeeTotal: Number(row.extra_fee_total ?? 0),
    currentPrice: Number(row.current_price),
    targetCapCny:
      row.target_cap_cny !== null && row.target_cap_cny !== undefined
        ? Number(row.target_cap_cny)
        : null,
    strategyNote: String(row.strategy_note ?? ''),
    quoteKey: String(row.quote_key ?? ''),
    quoteSource: String(row.quote_source ?? ''),
    priceUpdatedAt: String(row.price_updated_at),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapTradeRow(row: Record<string, unknown>): InvestmentTrade {
  return {
    id: String(row.id),
    assetId: String(row.asset_id),
    tradeDate: String(row.trade_date),
    action: String(row.action) as TradeAction,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    fee: Number(row.fee ?? 0),
    realizedPnl: Number(row.realized_pnl ?? 0),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

export function isGoldAsset(assetClass: AssetClass): boolean {
  return assetClass === 'GOLD_PAPER' || assetClass === 'GOLD_PHYSICAL';
}

export function isCashAsset(assetClass: AssetClass): boolean {
  return assetClass === 'CASH';
}

export function isBondAsset(assetClass: AssetClass): boolean {
  return assetClass === 'BOND';
}

export function isStockOrFundAsset(assetClass: AssetClass): boolean {
  return assetClass === 'STOCK' || assetClass === 'FUND';
}

export async function listInvestmentAssets(): Promise<InvestmentAsset[]> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM investment_assets ORDER BY sort_order ASC, price_updated_at DESC`
  );
  return rows.map(mapAssetRow);
}

export async function listTradesByAsset(assetId: string): Promise<InvestmentTrade[]> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM investment_trades
     WHERE asset_id = ?
     ORDER BY trade_date DESC, created_at DESC`,
    [assetId]
  );
  return rows.map(mapTradeRow);
}

export interface CreateAssetInput {
  assetClass: AssetClass;
  symbol?: string;
  name: string;
  market: MarketCode;
  currency: CurrencyCode;
  quantity: number;
  avgCostPrice: number;
  extraFeeTotal?: number;
  currentPrice: number;
  targetCapCny?: number | null;
  strategyNote?: string;
  quoteKey?: string;
  quoteSource?: string;
}

export async function createInvestmentAsset(
  input: CreateAssetInput
): Promise<InvestmentAsset> {
  if (!input.name.trim()) {
    throw new Error('标的名称不能为空');
  }
  if (input.quantity < 0 || input.avgCostPrice < 0 || input.currentPrice < 0) {
    throw new Error('数量与价格不能为负数');
  }
  const cleanFee = Math.max(0, roundTo(input.extraFeeTotal ?? 0, 2));

  const id = generateId('ast');
  const today = getTodayIso();
  const db = await getDb();

  await db.run(
    `INSERT INTO investment_assets
     (id, asset_class, symbol, name, market, currency, quantity, avg_cost_price,
      extra_fee_total, current_price, target_cap_cny, strategy_note, quote_key, quote_source, price_updated_at, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      id,
      input.assetClass,
      input.symbol?.trim().toUpperCase() ?? '',
      input.name.trim(),
      input.market,
      input.currency,
      roundTo(input.quantity, 4),
      roundTo(input.avgCostPrice, 4),
      cleanFee,
      roundTo(input.currentPrice, 4),
      input.targetCapCny && input.targetCapCny > 0 ? roundTo(input.targetCapCny, 2) : null,
      input.strategyNote?.trim() ?? '',
      input.quoteKey?.trim() ?? '',
      input.quoteSource?.trim() ?? '',
      today,
    ]
  );

  if (input.quantity > 0) {
    await db.run(
      `INSERT INTO investment_trades
       (id, asset_id, trade_date, action, quantity, unit_price, fee, realized_pnl, note, created_at)
       VALUES (?, ?, ?, 'BUY', ?, ?, ?, 0, '建仓/初始录入', ?)`,
      [
        generateId('trd'),
        id,
        today,
        roundTo(input.quantity, 4),
        roundTo(input.avgCostPrice, 4),
        cleanFee,
        new Date().toISOString(),
      ]
    );
  }

  return {
    id,
    assetClass: input.assetClass,
    symbol: input.symbol?.trim().toUpperCase() ?? '',
    name: input.name.trim(),
    market: input.market,
    currency: input.currency,
    quantity: roundTo(input.quantity, 4),
    avgCostPrice: roundTo(input.avgCostPrice, 4),
    extraFeeTotal: cleanFee,
    currentPrice: roundTo(input.currentPrice, 4),
    targetCapCny:
      input.targetCapCny && input.targetCapCny > 0 ? roundTo(input.targetCapCny, 2) : null,
    strategyNote: input.strategyNote?.trim() ?? '',
    quoteKey: input.quoteKey?.trim() ?? '',
    quoteSource: input.quoteSource?.trim() ?? '',
    priceUpdatedAt: today,
    sortOrder: 0,
  };
}

export async function updateAssetSnapshot(
  id: string,
  patch: Partial<CreateAssetInput>
): Promise<void> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM investment_assets WHERE id = ?`,
    [id]
  );
  if (rows.length === 0) throw new Error('标的资产不存在');
  const existing = mapAssetRow(rows[0]);
  const today = getTodayIso();

  const next: InvestmentAsset = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    symbol: patch.symbol !== undefined ? patch.symbol.trim().toUpperCase() : existing.symbol,
    quantity: patch.quantity !== undefined ? roundTo(patch.quantity, 4) : existing.quantity,
    avgCostPrice:
      patch.avgCostPrice !== undefined
        ? roundTo(patch.avgCostPrice, 4)
        : existing.avgCostPrice,
    extraFeeTotal:
      patch.extraFeeTotal !== undefined
        ? Math.max(0, roundTo(patch.extraFeeTotal, 2))
        : existing.extraFeeTotal,
    currentPrice:
      patch.currentPrice !== undefined
        ? roundTo(patch.currentPrice, 4)
        : existing.currentPrice,
    targetCapCny:
      patch.targetCapCny !== undefined ? patch.targetCapCny : existing.targetCapCny,
    strategyNote:
      patch.strategyNote !== undefined
        ? patch.strategyNote.trim()
        : existing.strategyNote,
    quoteKey:
      patch.quoteKey !== undefined
        ? patch.quoteKey.trim()
        : existing.quoteKey,
    quoteSource:
      patch.quoteSource !== undefined
        ? patch.quoteSource.trim()
        : existing.quoteSource,
    priceUpdatedAt: today,
  };

  await db.run(
    `UPDATE investment_assets
     SET name = ?, symbol = ?, quantity = ?, avg_cost_price = ?, extra_fee_total = ?,
         current_price = ?, target_cap_cny = ?, strategy_note = ?, quote_key = ?, quote_source = ?, price_updated_at = ?
     WHERE id = ?`,
    [
      next.name,
      next.symbol,
      next.quantity,
      next.avgCostPrice,
      next.extraFeeTotal,
      next.currentPrice,
      next.targetCapCny,
      next.strategyNote,
      next.quoteKey,
      next.quoteSource,
      next.priceUpdatedAt,
      id,
    ]
  );
}

export async function updateAssetCurrentPrice(
  id: string,
  newPrice: number
): Promise<void> {
  if (!Number.isFinite(newPrice) || newPrice < 0) {
    throw new Error('最新单价不能为负数');
  }
  const db = await getDb();
  await db.run(
    `UPDATE investment_assets SET current_price = ?, price_updated_at = ? WHERE id = ?`,
    [roundTo(newPrice, 4), getTodayIso(), id]
  );
}

export async function updateCashAssetBalance(
  id: string,
  newBalance: number
): Promise<void> {
  if (!Number.isFinite(newBalance) || newBalance < 0) {
    throw new Error('现金金额不能为负数');
  }
  const db = await getDb();
  await db.run(
    `UPDATE investment_assets
     SET quantity = ?, avg_cost_price = 1, current_price = 1, price_updated_at = ?
     WHERE id = ?`,
    [roundTo(newBalance, 2), getTodayIso(), id]
  );
}

/**
 * 1-tap update of today's gold benchmark price (CNY/g) across all CNY gold holdings.
 */
export async function updateAllGoldReferencePrice(pricePerGramCny: number): Promise<void> {
  if (!Number.isFinite(pricePerGramCny) || pricePerGramCny <= 0) {
    throw new Error('参考金价必须大于 0');
  }
  const db = await getDb();
  const clean = roundTo(pricePerGramCny, 2);
  await saveAppSetting('goldReferencePriceCny', String(clean));
  await db.run(
    `UPDATE investment_assets
     SET current_price = ?, price_updated_at = ?
     WHERE asset_class IN ('GOLD_PAPER', 'GOLD_PHYSICAL') AND currency = 'CNY'`,
    [clean, getTodayIso()]
  );
}

export async function updatePortfolioPositionPlan(input: {
  totalBudgetCny: number;
  stocksTargetPct: number;
  bondsTargetPct?: number;
  goldTargetPct: number;
  cashTargetPct?: number;
}): Promise<void> {
  if (!Number.isFinite(input.totalBudgetCny) || input.totalBudgetCny <= 0) {
    throw new Error('计划投入总金额必须大于 0');
  }
  const bondsPct = input.bondsTargetPct !== undefined ? input.bondsTargetPct : 0;
  const cashPct =
    input.cashTargetPct !== undefined
      ? input.cashTargetPct
      : Math.max(
          0,
          roundTo(100 - input.stocksTargetPct - bondsPct - input.goldTargetPct, 1)
        );
  if (
    input.stocksTargetPct < 0 ||
    input.stocksTargetPct > 100 ||
    bondsPct < 0 ||
    bondsPct > 100 ||
    input.goldTargetPct < 0 ||
    input.goldTargetPct > 100 ||
    cashPct < 0 ||
    cashPct > 100
  ) {
    throw new Error('目标仓位百分比须在 0 到 100 之间');
  }
  if (input.stocksTargetPct + bondsPct + input.goldTargetPct + cashPct > 100.01) {
    throw new Error('股票基金、债券、黄金与现金的目标仓位百分比之和不能超过 100%');
  }
  await Promise.all([
    saveAppSetting('portfolioTotalBudgetCny', String(roundTo(input.totalBudgetCny, 2))),
    saveAppSetting('stocksTargetPct', String(roundTo(input.stocksTargetPct, 1))),
    saveAppSetting('bondsTargetPct', String(roundTo(bondsPct, 1))),
    saveAppSetting('goldTargetPct', String(roundTo(input.goldTargetPct, 1))),
    saveAppSetting('cashTargetPct', String(roundTo(cashPct, 1))),
  ]);
}

export interface RefreshQuotesOutcome {
  updatedAssetsCount: number;
  goldSpotPriceCny: number | null;
  failedNames: string[];
}

/**
 * Refreshes live prices for stocks, ETFs, China funds (Tencent Finance), and domestic gold AU9999 (Eastmoney).
 */
export async function refreshPortfolioLivePrices(): Promise<RefreshQuotesOutcome> {
  const assets = await listInvestmentAssets();
  const res = await fetchLivePortfolioQuotes(assets);
  const db = await getDb();
  const today = getTodayIso();

  const statements: { sql: string; params: (string | number | null)[] }[] = [];
  let updatedCount = 0;

  if (res.goldSpotPriceCny && res.goldSpotPriceCny > 0) {
    await saveAppSetting('goldReferencePriceCny', String(res.goldSpotPriceCny));
    const goldAssets = assets.filter(
      (a) => isGoldAsset(a.assetClass) && a.currency === 'CNY'
    );
    for (const ga of goldAssets) {
      statements.push({
        sql: `UPDATE investment_assets SET current_price = ?, quote_source = ?, price_updated_at = ? WHERE id = ?`,
        params: [res.goldSpotPriceCny, '上海金交所AU9999实时金价', today, ga.id],
      });
      updatedCount += 1;
    }
  }

  const assetById = new Map(assets.map((a) => [a.id, a]));
  for (const q of res.assetQuotes) {
    const existing = assetById.get(q.assetId);
    const shouldRepairGarbledName =
      existing &&
      containsGarbledChars(existing.name) &&
      Boolean(q.name) &&
      !containsGarbledChars(q.name);

    const nextQuoteKey = q.matchedKey || existing?.quoteKey || '';
    if (shouldRepairGarbledName) {
      statements.push({
        sql: `UPDATE investment_assets SET name = ?, current_price = ?, quote_key = ?, quote_source = ?, price_updated_at = ? WHERE id = ?`,
        params: [q.name, q.price, nextQuoteKey, q.sourceLabel, today, q.assetId],
      });
    } else {
      statements.push({
        sql: `UPDATE investment_assets SET current_price = ?, quote_key = ?, quote_source = ?, price_updated_at = ? WHERE id = ?`,
        params: [q.price, nextQuoteKey, q.sourceLabel, today, q.assetId],
      });
    }
    updatedCount += 1;
  }

  if (statements.length > 0) {
    await db.executeBatch(statements);
  }

  return {
    updatedAssetsCount: updatedCount,
    goldSpotPriceCny: res.goldSpotPriceCny,
    failedNames: res.failedNames,
  };
}

export interface RecordTradeInput {
  assetId: string;
  tradeDate: string;
  action: Exclude<TradeAction, 'SNAPSHOT_ADJUST'>;
  quantity: number;
  unitPrice: number;
  fee?: number;
  note?: string;
}

export async function recordInvestmentTrade(
  input: RecordTradeInput
): Promise<InvestmentAsset> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM investment_assets WHERE id = ?`,
    [input.assetId]
  );
  if (rows.length === 0) throw new Error('标的资产不存在');
  const asset = mapAssetRow(rows[0]);
  const fee = Math.max(0, roundTo(input.fee ?? 0, 2));

  let newQuantity = asset.quantity;
  let newAvgCost = asset.avgCostPrice;
  let newExtraFee = asset.extraFeeTotal;
  let realizedPnl = 0;
  let newCurrentPrice = asset.currentPrice;

  if (input.action === 'BUY') {
    if (input.quantity <= 0 || input.unitPrice <= 0) {
      throw new Error('买入数量与成交单价必须大于 0');
    }
    const oldPrincipal = asset.quantity * asset.avgCostPrice;
    const addedPrincipal = input.quantity * input.unitPrice;
    newQuantity = roundTo(asset.quantity + input.quantity, 4);
    newAvgCost =
      newQuantity > 0
        ? roundTo((oldPrincipal + addedPrincipal) / newQuantity, 4)
        : 0;
    newExtraFee = roundTo(asset.extraFeeTotal + fee, 2);
    newCurrentPrice = input.unitPrice;
  } else if (input.action === 'SELL') {
    if (input.quantity <= 0 || input.unitPrice <= 0) {
      throw new Error('卖出数量与成交单价必须大于 0');
    }
    if (input.quantity > asset.quantity + 0.0001) {
      throw new Error('卖出数量超过当前持有数量');
    }
    const sellRatio = asset.quantity > 0 ? Math.min(1, input.quantity / asset.quantity) : 1;
    const releasedBuyFee = roundTo(asset.extraFeeTotal * sellRatio, 2);
    // Realized P/L deducts both the manual sell fee (e.g. gold sell fee / stamp duty / redemption fee)
    // and the proportional historical buy fee so open + realized P/L always reconciles cleanly.
    realizedPnl = roundTo(
      (input.unitPrice - asset.avgCostPrice) * input.quantity - fee - releasedBuyFee,
      2
    );
    newQuantity = Math.max(0, roundTo(asset.quantity - input.quantity, 4));
    newExtraFee =
      newQuantity === 0
        ? 0
        : Math.max(0, roundTo(asset.extraFeeTotal - releasedBuyFee, 2));
    if (newQuantity === 0) {
      newAvgCost = 0;
    }
    newCurrentPrice = input.unitPrice;
  } else if (input.action === 'DIVIDEND') {
    const cashDiv = input.unitPrice * (input.quantity > 0 ? input.quantity : 1);
    realizedPnl = roundTo(cashDiv - fee, 2);
  }

  const today = getTodayIso();
  await db.executeBatch([
    {
      sql: `INSERT INTO investment_trades
            (id, asset_id, trade_date, action, quantity, unit_price, fee, realized_pnl, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        generateId('trd'),
        asset.id,
        input.tradeDate,
        input.action,
        roundTo(input.quantity, 4),
        roundTo(input.unitPrice, 4),
        fee,
        realizedPnl,
        input.note?.trim() ?? '',
        new Date().toISOString(),
      ],
    },
    {
      sql: `UPDATE investment_assets
            SET quantity = ?, avg_cost_price = ?, extra_fee_total = ?, current_price = ?, price_updated_at = ?
            WHERE id = ?`,
      params: [
        newQuantity,
        newAvgCost,
        newExtraFee,
        roundTo(newCurrentPrice, 4),
        today,
        asset.id,
      ],
    },
  ]);

  return {
    ...asset,
    quantity: newQuantity,
    avgCostPrice: newAvgCost,
    extraFeeTotal: newExtraFee,
    currentPrice: roundTo(newCurrentPrice, 4),
    priceUpdatedAt: today,
  };
}

export async function deleteInvestmentAsset(id: string): Promise<void> {
  const db = await getDb();
  await db.executeBatch([
    {
      sql: `DELETE FROM dca_executions WHERE target_asset_id = ? OR cash_asset_id = ?`,
      params: [id, id],
    },
    {
      sql: `DELETE FROM dca_plans WHERE target_asset_id = ? OR cash_asset_id = ?`,
      params: [id, id],
    },
    { sql: `DELETE FROM investment_trades WHERE asset_id = ?`, params: [id] },
    { sql: `DELETE FROM investment_assets WHERE id = ?`, params: [id] },
  ]);
}

export async function getPortfolioSummary(): Promise<PortfolioSummary> {
  const db = await getDb();
  const [assets, rates, settings, tradeAggRows] = await Promise.all([
    listInvestmentAssets(),
    getEffectiveCnyRatesMap(),
    getAppSettings(),
    db.query<{
      currency: CurrencyCode;
      sum_realized: number | null;
      sum_fee: number | null;
    }>(
      `SELECT a.currency AS currency, SUM(t.realized_pnl) AS sum_realized, SUM(t.fee) AS sum_fee
       FROM investment_trades t
       JOIN investment_assets a ON a.id = t.asset_id
       GROUP BY a.currency`
    ),
  ]);

  const totalBudgetCny = Math.max(1, settings.portfolioTotalBudgetCny || 100000);
  const rawValuations: Omit<AssetValuation, 'sectorShareRatio'>[] = [];
  let stocksMarketValueCny = 0;
  let stocksCostCny = 0;
  let bondsMarketValueCny = 0;
  let bondsCostCny = 0;
  let goldMarketValueCny = 0;
  let goldCostCny = 0;
  let goldTotalGrams = 0;
  let goldWeightedPriceNum = 0;
  let cashMarketValueCny = 0;
  let cashCostCny = 0;

  for (const asset of assets) {
    const fxRate = rates[asset.currency] || 1;
    const isCash = isCashAsset(asset.assetClass);
    const isBond = isBondAsset(asset.assetClass);
    const isGold = isGoldAsset(asset.assetClass);
    const isStockFund = isStockOrFundAsset(asset.assetClass);

    const costNative = isCash
      ? roundTo(asset.quantity, 2)
      : roundTo(asset.quantity * asset.avgCostPrice + asset.extraFeeTotal, 2);
    const marketValueNative = isCash
      ? roundTo(asset.quantity, 2)
      : roundTo(asset.quantity * asset.currentPrice, 2);
    const unrealizedPnlNative = isCash
      ? 0
      : roundTo(marketValueNative - costNative, 2);
    const costCny = roundTo(costNative * fxRate, 2);
    const marketValueCny = roundTo(marketValueNative * fxRate, 2);
    const unrealizedPnlCny = isCash ? 0 : roundTo(marketValueCny - costCny, 2);
    const unrealizedPnlRate =
      !isCash && costNative > 0 ? unrealizedPnlNative / costNative : 0;
    const capUtilization =
      asset.targetCapCny && asset.targetCapCny > 0
        ? costCny / asset.targetCapCny
        : null;
    const budgetShareRatio = costCny / totalBudgetCny;

    rawValuations.push({
      asset,
      fxRateToCny: fxRate,
      costNative,
      costCny,
      marketValueNative,
      marketValueCny,
      unrealizedPnlNative,
      unrealizedPnlCny,
      unrealizedPnlRate,
      capUtilization,
      budgetShareRatio,
      isStockFundSector: isStockFund,
    });

    if (isCash) {
      cashMarketValueCny += marketValueCny;
      cashCostCny += costCny;
    } else if (isGold) {
      goldMarketValueCny += marketValueCny;
      goldCostCny += costCny;
      goldTotalGrams += asset.quantity;
      goldWeightedPriceNum += asset.quantity * asset.avgCostPrice * fxRate;
    } else if (isBond) {
      bondsMarketValueCny += marketValueCny;
      bondsCostCny += costCny;
    } else {
      stocksMarketValueCny += marketValueCny;
      stocksCostCny += costCny;
    }
  }

  // Second pass: compute exact intra-sector share ratio (especially single stock/fund share within Stock/Fund sector)
  const valuations: AssetValuation[] = rawValuations.map((v) => {
    const cls = v.asset.assetClass;
    let sectorShareRatio = 0;
    if (isStockOrFundAsset(cls)) {
      sectorShareRatio =
        stocksMarketValueCny > 0
          ? v.marketValueCny / stocksMarketValueCny
          : stocksCostCny > 0
            ? v.costCny / stocksCostCny
            : 0;
    } else if (isBondAsset(cls)) {
      sectorShareRatio =
        bondsMarketValueCny > 0
          ? v.marketValueCny / bondsMarketValueCny
          : bondsCostCny > 0
            ? v.costCny / bondsCostCny
            : 0;
    } else if (isGoldAsset(cls)) {
      sectorShareRatio =
        goldMarketValueCny > 0
          ? v.marketValueCny / goldMarketValueCny
          : goldCostCny > 0
            ? v.costCny / goldCostCny
            : 0;
    } else if (isCashAsset(cls)) {
      sectorShareRatio =
        cashMarketValueCny > 0 ? v.marketValueCny / cashMarketValueCny : 0;
    }
    return {
      ...v,
      sectorShareRatio,
    };
  });

  let totalRealizedPnlCny = 0;
  let totalFeeCny = 0;
  for (const row of tradeAggRows) {
    const fx = rates[row.currency] || 1;
    totalRealizedPnlCny += Number(row.sum_realized ?? 0) * fx;
    totalFeeCny += Number(row.sum_fee ?? 0) * fx;
  }

  const totalMarketValueCny = roundTo(
    stocksMarketValueCny +
      bondsMarketValueCny +
      goldMarketValueCny +
      cashMarketValueCny,
    2
  );
  const totalCostCny = roundTo(
    stocksCostCny + bondsCostCny + goldCostCny + cashCostCny,
    2
  );
  const totalUnrealizedPnlCny = roundTo(totalMarketValueCny - totalCostCny, 2);
  const nonCashCostCny = stocksCostCny + bondsCostCny + goldCostCny;
  const totalUnrealizedPnlRate =
    nonCashCostCny > 0 ? totalUnrealizedPnlCny / nonCashCostCny : 0;

  return {
    totalMarketValueCny,
    totalCostCny,
    totalFeeCny: roundTo(totalFeeCny, 2),
    totalUnrealizedPnlCny,
    totalUnrealizedPnlRate,
    totalRealizedPnlCny: roundTo(totalRealizedPnlCny, 2),
    totalBudgetCny,
    totalPositionRatio: totalCostCny / totalBudgetCny,
    remainingBudgetCny: roundTo(totalBudgetCny - totalCostCny, 2),
    stocksTargetPct: settings.stocksTargetPct,
    bondsTargetPct: settings.bondsTargetPct,
    goldTargetPct: settings.goldTargetPct,
    cashTargetPct: settings.cashTargetPct,
    stocksBudgetRatio: stocksCostCny / totalBudgetCny,
    bondsBudgetRatio: bondsCostCny / totalBudgetCny,
    goldBudgetRatio: goldCostCny / totalBudgetCny,
    cashBudgetRatio: cashMarketValueCny / totalBudgetCny,
    stocksMarketValueCny: roundTo(stocksMarketValueCny, 2),
    stocksCostCny: roundTo(stocksCostCny, 2),
    stocksPnlCny: roundTo(stocksMarketValueCny - stocksCostCny, 2),
    bondsMarketValueCny: roundTo(bondsMarketValueCny, 2),
    bondsCostCny: roundTo(bondsCostCny, 2),
    bondsPnlCny: roundTo(bondsMarketValueCny - bondsCostCny, 2),
    goldMarketValueCny: roundTo(goldMarketValueCny, 2),
    goldCostCny: roundTo(goldCostCny, 2),
    goldPnlCny: roundTo(goldMarketValueCny - goldCostCny, 2),
    goldTotalGrams: roundTo(goldTotalGrams, 3),
    goldWeightedAvgPriceCny:
      goldTotalGrams > 0 ? roundTo(goldWeightedPriceNum / goldTotalGrams, 2) : 0,
    cashMarketValueCny: roundTo(cashMarketValueCny, 2),
    cashCostCny: roundTo(cashCostCny, 2),
    stocksShareRatio:
      totalMarketValueCny > 0 ? stocksMarketValueCny / totalMarketValueCny : 0,
    bondsShareRatio:
      totalMarketValueCny > 0 ? bondsMarketValueCny / totalMarketValueCny : 0,
    goldShareRatio:
      totalMarketValueCny > 0 ? goldMarketValueCny / totalMarketValueCny : 0,
    cashShareRatio:
      totalMarketValueCny > 0 ? cashMarketValueCny / totalMarketValueCny : 0,
    valuations,
  };
}
