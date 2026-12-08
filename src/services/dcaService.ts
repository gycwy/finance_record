import { getDb } from '../db/sqliteAdapter';
import type {
  DcaAutoRunOutcome,
  DcaExecutionRecord,
  DcaPlan,
  InvestmentAsset,
} from '../types/finance';
import { generateId, getTodayIso, roundTo } from '../utils/format';
import { listTradingDaysBetween, shiftIsoDays } from '../utils/tradingCalendar';
import { getEffectiveCnyRatesMap } from './fxService';
import { isCashAsset, listInvestmentAssets } from './portfolioService';

function mapDcaPlanRow(row: Record<string, unknown>): DcaPlan {
  return {
    id: String(row.id),
    targetAssetId: String(row.target_asset_id),
    cashAssetId: String(row.cash_asset_id),
    amountPerDay: Number(row.amount_per_day),
    feePerTrade: Number(row.fee_per_trade ?? 0),
    startDate: String(row.start_date),
    lastExecutedDate:
      row.last_executed_date !== null && row.last_executed_date !== undefined
        ? String(row.last_executed_date)
        : null,
    enabled: Number(row.enabled) === 1,
    totalExecutedCount: Number(row.total_executed_count ?? 0),
    totalExecutedAmount: Number(row.total_executed_amt ?? 0),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

function mapDcaExecutionRow(row: Record<string, unknown>): DcaExecutionRecord {
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    tradeDate: String(row.trade_date),
    targetAssetId: String(row.target_asset_id),
    cashAssetId: String(row.cash_asset_id),
    deductedCashAmount: Number(row.deducted_cash_amount),
    investedAmount: Number(row.invested_amount),
    fee: Number(row.fee ?? 0),
    unitPrice: Number(row.unit_price),
    purchasedQuantity: Number(row.purchased_quantity),
    createdAt: String(row.created_at),
  };
}

export async function listDcaPlans(): Promise<DcaPlan[]> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM dca_plans ORDER BY enabled DESC, created_at DESC`
  );
  return rows.map(mapDcaPlanRow);
}

export async function listDcaExecutions(
  planId?: string
): Promise<DcaExecutionRecord[]> {
  const db = await getDb();
  const rows = planId
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM dca_executions WHERE plan_id = ? ORDER BY trade_date DESC, created_at DESC`,
        [planId]
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM dca_executions ORDER BY trade_date DESC, created_at DESC LIMIT 50`
      );
  return rows.map(mapDcaExecutionRow);
}

export interface CreateDcaPlanInput {
  targetAssetId: string;
  cashAssetId: string;
  amountPerDay: number;
  feePerTrade?: number;
  startDate?: string;
  note?: string;
  runImmediatelyIfDue?: boolean;
}

export async function createDcaPlan(
  input: CreateDcaPlanInput
): Promise<{ plan: DcaPlan; autoOutcome: DcaAutoRunOutcome | null }> {
  if (!Number.isFinite(input.amountPerDay) || input.amountPerDay <= 0) {
    throw new Error('每交易日定投金额必须大于 0');
  }
  const fee = Math.max(0, roundTo(input.feePerTrade ?? 0, 2));
  if (fee >= input.amountPerDay) {
    throw new Error('单次手续费不能大于或等于定投金额');
  }

  const assets = await listInvestmentAssets();
  const target = assets.find((a) => a.id === input.targetAssetId);
  const cash = assets.find((a) => a.id === input.cashAssetId);
  if (!target || isCashAsset(target.assetClass)) {
    throw new Error('请选择有效的定投目标标的');
  }
  if (!cash || !isCashAsset(cash.assetClass)) {
    throw new Error('请选择有效的扣款现金来源');
  }

  const id = generateId('dca');
  const startDate = input.startDate || getTodayIso();
  const createdAt = new Date().toISOString();
  const db = await getDb();

  await db.run(
    `INSERT INTO dca_plans
     (id, target_asset_id, cash_asset_id, amount_per_day, fee_per_trade, start_date,
      last_executed_date, enabled, total_executed_count, total_executed_amt, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0, 0, ?, ?)`,
    [
      id,
      target.id,
      cash.id,
      roundTo(input.amountPerDay, 2),
      fee,
      startDate,
      input.note?.trim() ?? '',
      createdAt,
    ]
  );

  let autoOutcome: DcaAutoRunOutcome | null = null;
  if (input.runImmediatelyIfDue !== false) {
    autoOutcome = await processDueDcaPlans();
  }

  const latestPlans = await listDcaPlans();
  const saved = latestPlans.find((p) => p.id === id) ?? {
    id,
    targetAssetId: target.id,
    cashAssetId: cash.id,
    amountPerDay: roundTo(input.amountPerDay, 2),
    feePerTrade: fee,
    startDate,
    lastExecutedDate: null,
    enabled: true,
    totalExecutedCount: 0,
    totalExecutedAmount: 0,
    note: input.note?.trim() ?? '',
    createdAt,
  };

  return { plan: saved, autoOutcome };
}

export async function updateDcaPlan(
  id: string,
  patch: {
    cashAssetId?: string;
    amountPerDay?: number;
    feePerTrade?: number;
    startDate?: string;
    enabled?: boolean;
    note?: string;
  }
): Promise<void> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM dca_plans WHERE id = ?`,
    [id]
  );
  if (rows.length === 0) throw new Error('定投计划不存在');
  const cur = mapDcaPlanRow(rows[0]);

  const nextAmount =
    patch.amountPerDay !== undefined
      ? roundTo(patch.amountPerDay, 2)
      : cur.amountPerDay;
  const nextFee =
    patch.feePerTrade !== undefined
      ? Math.max(0, roundTo(patch.feePerTrade, 2))
      : cur.feePerTrade;
  if (nextAmount <= 0 || nextFee >= nextAmount) {
    throw new Error('定投金额与手续费设置无效');
  }

  await db.run(
    `UPDATE dca_plans
     SET cash_asset_id = ?, amount_per_day = ?, fee_per_trade = ?, start_date = ?, enabled = ?, note = ?
     WHERE id = ?`,
    [
      patch.cashAssetId ?? cur.cashAssetId,
      nextAmount,
      nextFee,
      patch.startDate ?? cur.startDate,
      patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : cur.enabled ? 1 : 0,
      patch.note !== undefined ? patch.note.trim() : cur.note,
      id,
    ]
  );
}

export async function toggleDcaPlanEnabled(
  id: string,
  enabled: boolean
): Promise<void> {
  const db = await getDb();
  await db.run(`UPDATE dca_plans SET enabled = ? WHERE id = ?`, [
    enabled ? 1 : 0,
    id,
  ]);
}

export async function deleteDcaPlan(id: string): Promise<void> {
  const db = await getDb();
  await db.executeBatch([
    { sql: `DELETE FROM dca_executions WHERE plan_id = ?`, params: [id] },
    { sql: `DELETE FROM dca_plans WHERE id = ?`, params: [id] },
  ]);
}

let activeDcaRunPromise: Promise<DcaAutoRunOutcome> | null = null;

/**
 * Automatically processes all enabled DCA plans across every due trading day up to `referenceDateIso` (default today).
 * - Runs strictly on market trading days (excludes weekends & statutory exchange holidays).
 * - Guarantees idempotency: at most 1 execution per (planId, tradeDate).
 * - Automatically deducts from the selected CASH asset and increases the target asset's holding & weighted cost.
 */
export async function processDueDcaPlans(
  referenceDateIso?: string
): Promise<DcaAutoRunOutcome> {
  if (activeDcaRunPromise) return activeDcaRunPromise;

  activeDcaRunPromise = (async () => {
    const upToDate = referenceDateIso ?? getTodayIso();
    const db = await getDb();

    const [plans, assets, rates, execRows] = await Promise.all([
      listDcaPlans(),
      listInvestmentAssets(),
      getEffectiveCnyRatesMap(),
      db.query<{ plan_id: string; trade_date: string }>(
        `SELECT plan_id, trade_date FROM dca_executions`
      ),
    ]);

    const enabledPlans = plans.filter((p) => p.enabled);
    if (enabledPlans.length === 0) {
      return {
        executedCount: 0,
        totalInvestedCny: 0,
        executedDetails: [],
        insufficientWarnings: [],
      };
    }

    const executedSet = new Set<string>(
      execRows.map((r) => `${r.plan_id}::${r.trade_date}`)
    );
    const assetMap = new Map<string, InvestmentAsset>(
      assets.map((a) => [a.id, { ...a }])
    );

    const statements: { sql: string; params: (string | number | null)[] }[] = [];
    const touchedAssetIds = new Set<string>();
    let executedCount = 0;
    let totalInvestedCny = 0;
    const executedDetails: string[] = [];
    const insufficientWarnings: string[] = [];

    for (const plan of enabledPlans) {
      const target = assetMap.get(plan.targetAssetId);
      const cash = assetMap.get(plan.cashAssetId);
      if (
        !target ||
        !cash ||
        isCashAsset(target.assetClass) ||
        !isCashAsset(cash.assetClass)
      ) {
        continue;
      }

      const scanStart =
        plan.lastExecutedDate && plan.lastExecutedDate >= plan.startDate
          ? shiftIsoDays(plan.lastExecutedDate, 1)
          : plan.startDate;

      if (scanStart > upToDate) continue;

      const dueTradingDays = listTradingDaysBetween(
        scanStart,
        upToDate,
        target.market
      ).filter((d) => !executedSet.has(`${plan.id}::${d}`));

      if (dueTradingDays.length === 0) continue;

      const unitPrice =
        target.currentPrice > 0
          ? target.currentPrice
          : target.avgCostPrice > 0
            ? target.avgCostPrice
            : 1;

      const targetFx = rates[target.currency] || 1;
      const cashFx = rates[cash.currency] || 1;
      const deductCashPerDay =
        cash.currency === target.currency
          ? roundTo(plan.amountPerDay, 2)
          : roundTo((plan.amountPerDay * targetFx) / cashFx, 2);

      let planExecutedDays = 0;
      let latestExecDate = plan.lastExecutedDate;
      let nextCount = plan.totalExecutedCount;
      let nextTotalAmt = plan.totalExecutedAmount;

      for (const tradeDate of dueTradingDays) {
        if (cash.quantity + 0.0001 < deductCashPerDay) {
          insufficientWarnings.push(
            `${target.name}(${tradeDate}): 现金来源「${cash.name}」余额不足`
          );
          break;
        }

        const netInvest = Math.max(0, plan.amountPerDay - plan.feePerTrade);
        const purchasedQty = roundTo(netInvest / unitPrice, 4);
        if (purchasedQty <= 0) break;

        // 1. Deduct from selected cash source
        cash.quantity = Math.max(0, roundTo(cash.quantity - deductCashPerDay, 2));
        touchedAssetIds.add(cash.id);

        // 2. Add shares & recompute weighted average cost on target asset
        const oldPrincipal = target.quantity * target.avgCostPrice;
        const addedPrincipal = purchasedQty * unitPrice;
        const newQty = roundTo(target.quantity + purchasedQty, 4);
        target.avgCostPrice =
          newQty > 0 ? roundTo((oldPrincipal + addedPrincipal) / newQty, 4) : 0;
        target.quantity = newQty;
        target.extraFeeTotal = roundTo(
          target.extraFeeTotal + plan.feePerTrade,
          2
        );
        touchedAssetIds.add(target.id);

        const nowIso = new Date().toISOString();
        executedSet.add(`${plan.id}::${tradeDate}`);

        statements.push({
          sql: `INSERT INTO dca_executions
                (id, plan_id, trade_date, target_asset_id, cash_asset_id, deducted_cash_amount,
                 invested_amount, fee, unit_price, purchased_quantity, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            generateId('dce'),
            plan.id,
            tradeDate,
            target.id,
            cash.id,
            deductCashPerDay,
            plan.amountPerDay,
            plan.feePerTrade,
            roundTo(unitPrice, 4),
            purchasedQty,
            nowIso,
          ],
        });

        // Cash withdrawal ledger record
        statements.push({
          sql: `INSERT INTO investment_trades
                (id, asset_id, trade_date, action, quantity, unit_price, fee, realized_pnl, note, created_at)
                VALUES (?, ?, ?, 'SELL', ?, 1, 0, 0, ?, ?)`,
          params: [
            generateId('trd'),
            cash.id,
            tradeDate,
            deductCashPerDay,
            `定投自动扣款 → ${target.name}`,
            nowIso,
          ],
        });

        // Target asset buy ledger record
        statements.push({
          sql: `INSERT INTO investment_trades
                (id, asset_id, trade_date, action, quantity, unit_price, fee, realized_pnl, note, created_at)
                VALUES (?, ?, ?, 'BUY', ?, ?, ?, 0, ?, ?)`,
          params: [
            generateId('trd'),
            target.id,
            tradeDate,
            purchasedQty,
            roundTo(unitPrice, 4),
            plan.feePerTrade,
            `定投自动买入 (扣款: ${cash.name})`,
            nowIso,
          ],
        });

        latestExecDate = tradeDate;
        nextCount += 1;
        nextTotalAmt = roundTo(nextTotalAmt + plan.amountPerDay, 2);
        planExecutedDays += 1;
        executedCount += 1;
        totalInvestedCny = roundTo(
          totalInvestedCny + plan.amountPerDay * targetFx,
          2
        );
      }

      if (planExecutedDays > 0) {
        executedDetails.push(`${target.name} ×${planExecutedDays}期`);
        statements.push({
          sql: `UPDATE dca_plans
                SET last_executed_date = ?, total_executed_count = ?, total_executed_amt = ?
                WHERE id = ?`,
          params: [latestExecDate, nextCount, nextTotalAmt, plan.id],
        });
      }
    }

    for (const assetId of touchedAssetIds) {
      const a = assetMap.get(assetId);
      if (!a) continue;
      statements.push({
        sql: `UPDATE investment_assets
              SET quantity = ?, avg_cost_price = ?, extra_fee_total = ?, price_updated_at = ?
              WHERE id = ?`,
        params: [
          a.quantity,
          a.avgCostPrice,
          a.extraFeeTotal,
          upToDate,
          a.id,
        ],
      });
    }

    if (statements.length > 0) {
      await db.executeBatch(statements);
    }

    return {
      executedCount,
      totalInvestedCny,
      executedDetails,
      insufficientWarnings,
    };
  })().finally(() => {
    activeDcaRunPromise = null;
  });

  return activeDcaRunPromise;
}
