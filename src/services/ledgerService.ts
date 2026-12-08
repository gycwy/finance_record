import {
  DEFAULT_OFFLINE_RATES,
  getAccountById,
  getCategoryById,
} from '../constants/presets';
import { getDb } from '../db/sqliteAdapter';
import type {
  AppSettings,
  BillImportSource,
  CurrencyCode,
  ForeignCurrencyCode,
  MonthlyBudgetSummary,
  MonthlyConfig,
  PnLColorScheme,
  TransactionRecord,
  TransactionRefundItem,
  TransactionType,
} from '../types/finance';
import {
  fromMinor,
  generateId,
  getRemainingDaysInMonth,
  roundTo,
  toMinor,
} from '../utils/format';
import { getEffectiveCnyRatesMap } from './fxService';

export function parseRefundDetails(raw: unknown): TransactionRefundItem[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        id: String(item.id ?? generateId('rfd')),
        refundDate: String(item.refundDate ?? ''),
        amountMinor: Number(item.amountMinor ?? 0),
        amountCnyMinor: Number(item.amountCnyMinor ?? item.amountMinor ?? 0),
        externalOrderId:
          item.externalOrderId !== undefined && item.externalOrderId !== null
            ? String(item.externalOrderId)
            : undefined,
        note: String(item.note ?? ''),
        inferredFromStatus: Boolean(item.inferredFromStatus),
        createdAt: String(item.createdAt ?? ''),
      }))
      .filter((item) => Number.isFinite(item.amountMinor) && item.amountMinor > 0);
  } catch {
    return [];
  }
}

export function getTransactionNetAmountMinor(
  tx: Pick<TransactionRecord, 'amountMinor' | 'refundedAmountMinor'>
): number {
  return Math.max(0, tx.amountMinor - (tx.refundedAmountMinor || 0));
}

export function getTransactionNetCnyMinor(
  tx: Pick<TransactionRecord, 'amountCnyMinor' | 'refundedCnyMinor'>
): number {
  return Math.max(0, tx.amountCnyMinor - (tx.refundedCnyMinor || 0));
}

function mapTxRow(row: Record<string, unknown>): TransactionRecord {
  const refunds = parseRefundDetails(row.refund_details_json);
  const refundedAmountMinor = Number(row.refunded_amount_minor ?? 0);
  const refundedCnyMinor = Number(row.refunded_cny_minor ?? 0);
  return {
    id: String(row.id),
    txDate: String(row.tx_date),
    txType: String(row.tx_type) as TransactionType,
    amountMinor: Number(row.amount_minor),
    currency: String(row.currency) as CurrencyCode,
    fxRateUsed: Number(row.fx_rate_used),
    amountCnyMinor: Number(row.amount_cny_minor),
    refundedAmountMinor: Number.isFinite(refundedAmountMinor) ? refundedAmountMinor : 0,
    refundedCnyMinor: Number.isFinite(refundedCnyMinor) ? refundedCnyMinor : 0,
    refunds,
    importSource: String(row.import_source ?? '') as BillImportSource,
    externalOrderId: String(row.external_order_id ?? ''),
    merchantOrderId: String(row.merchant_order_id ?? ''),
    counterparty: String(row.counterparty ?? ''),
    categoryId: String(row.category_id),
    quickTag: String(row.quick_tag ?? ''),
    accountId: String(row.account_id),
    targetAccountId:
      row.target_account_id !== null && row.target_account_id !== undefined
        ? String(row.target_account_id)
        : null,
    isSettled: Number(row.is_settled) === 1,
    inBudget: Number(row.in_budget) === 1,
    isCustodial: Number(row.is_custodial) === 1,
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

export async function getAppSettings(): Promise<AppSettings> {
  const db = await getDb();
  const rows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM app_settings`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const stocksTargetPct = Number(map.get('stocksTargetPct') ?? 60);
  const bondsTargetPct = Number(map.get('bondsTargetPct') ?? 0);
  const goldTargetPct = Number(map.get('goldTargetPct') ?? 20);
  const fallbackCashPct = Math.max(
    0,
    roundTo(100 - stocksTargetPct - bondsTargetPct - goldTargetPct, 1)
  );
  const cashTargetPct = map.has('cashTargetPct')
    ? Number(map.get('cashTargetPct'))
    : fallbackCashPct;

  return {
    pnlColorScheme:
      (map.get('pnlColorScheme') as PnLColorScheme) ?? 'CN_RED_UP',
    defaultMonthlyBudgetCny: Number(map.get('defaultMonthlyBudgetCny') ?? 4000),
    goldReferencePriceCny: Number(map.get('goldReferencePriceCny') ?? 782),
    portfolioTotalBudgetCny: Number(map.get('portfolioTotalBudgetCny') ?? 100000),
    stocksTargetPct,
    bondsTargetPct,
    goldTargetPct,
    cashTargetPct,
  };
}

export async function saveAppSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}

export async function getOrCreateMonthlyConfig(
  yearMonth: string
): Promise<MonthlyConfig> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM monthly_configs WHERE year_month = ?`,
    [yearMonth]
  );

  if (rows.length > 0) {
    const r = rows[0];
    return {
      yearMonth: String(r.year_month),
      sgdToCnyRate: Number(r.sgd_to_cny_rate),
      hkdToCnyRate: Number(r.hkd_to_cny_rate),
      usdToCnyRate: Number(r.usd_to_cny_rate),
      budgetCnyMinor: Number(r.budget_cny_minor),
      carryoverMinor: Number(r.carryover_minor ?? 0),
      note: String(r.note ?? ''),
    };
  }

  const [rates, settings] = await Promise.all([
    getEffectiveCnyRatesMap(),
    getAppSettings(),
  ]);

  const budgetMinor = toMinor(settings.defaultMonthlyBudgetCny || 4000);
  const config: MonthlyConfig = {
    yearMonth,
    sgdToCnyRate: rates.SGD || DEFAULT_OFFLINE_RATES.SGD,
    hkdToCnyRate: rates.HKD || DEFAULT_OFFLINE_RATES.HKD,
    usdToCnyRate: rates.USD || DEFAULT_OFFLINE_RATES.USD,
    budgetCnyMinor: budgetMinor,
    carryoverMinor: 0,
    note: '',
  };

  await db.run(
    `INSERT OR IGNORE INTO monthly_configs
     (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      config.yearMonth,
      config.sgdToCnyRate,
      config.hkdToCnyRate,
      config.usdToCnyRate,
      config.budgetCnyMinor,
      config.carryoverMinor,
      config.note,
    ]
  );

  return config;
}

export async function updateMonthlyConfig(config: MonthlyConfig): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO monthly_configs
     (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(year_month) DO UPDATE SET
       sgd_to_cny_rate = excluded.sgd_to_cny_rate,
       hkd_to_cny_rate = excluded.hkd_to_cny_rate,
       usd_to_cny_rate = excluded.usd_to_cny_rate,
       budget_cny_minor = excluded.budget_cny_minor,
       carryover_minor = excluded.carryover_minor,
       note = excluded.note`,
    [
      config.yearMonth,
      roundTo(config.sgdToCnyRate, 4),
      roundTo(config.hkdToCnyRate, 4),
      roundTo(config.usdToCnyRate, 4),
      config.budgetCnyMinor,
      config.carryoverMinor,
      config.note,
    ]
  );
}

export async function syncCurrencyRateToMonth(
  yearMonth: string,
  currency: ForeignCurrencyCode,
  rate: number
): Promise<MonthlyConfig> {
  const cfg = await getOrCreateMonthlyConfig(yearMonth);
  const updated: MonthlyConfig = {
    ...cfg,
    sgdToCnyRate: currency === 'SGD' ? rate : cfg.sgdToCnyRate,
    hkdToCnyRate: currency === 'HKD' ? rate : cfg.hkdToCnyRate,
    usdToCnyRate: currency === 'USD' ? rate : cfg.usdToCnyRate,
  };
  await updateMonthlyConfig(updated);
  return updated;
}

export async function syncAllSellingRatesToMonth(
  yearMonth: string,
  rates: Record<ForeignCurrencyCode, number>
): Promise<MonthlyConfig> {
  const cfg = await getOrCreateMonthlyConfig(yearMonth);
  const updated: MonthlyConfig = {
    ...cfg,
    sgdToCnyRate: rates.SGD > 0 ? roundTo(rates.SGD, 4) : cfg.sgdToCnyRate,
    hkdToCnyRate: rates.HKD > 0 ? roundTo(rates.HKD, 4) : cfg.hkdToCnyRate,
    usdToCnyRate: rates.USD > 0 ? roundTo(rates.USD, 4) : cfg.usdToCnyRate,
  };
  await updateMonthlyConfig(updated);
  return updated;
}

export function getRateForCurrencyFromMonth(
  config: MonthlyConfig,
  currency: CurrencyCode
): number {
  switch (currency) {
    case 'CNY':
      return 1;
    case 'SGD':
      return config.sgdToCnyRate;
    case 'HKD':
      return config.hkdToCnyRate;
    case 'USD':
      return config.usdToCnyRate;
  }
}

export interface CreateTransactionInput {
  txDate: string;
  txType: TransactionType;
  amount: number;
  currency: CurrencyCode;
  fxRateOverride?: number;
  categoryId: string;
  quickTag?: string;
  accountId: string;
  targetAccountId?: string | null;
  isSettled?: boolean;
  inBudget?: boolean;
  isCustodial?: boolean;
  note?: string;
  refunds?: TransactionRefundItem[];
  importSource?: BillImportSource;
  externalOrderId?: string;
  merchantOrderId?: string;
  counterparty?: string;
}

export async function createTransaction(
  input: CreateTransactionInput
): Promise<TransactionRecord> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('金额必须大于 0');
  }
  const ym = input.txDate.slice(0, 7);
  const monthCfg = await getOrCreateMonthlyConfig(ym);
  const rate =
    input.currency === 'CNY'
      ? 1
      : input.fxRateOverride && input.fxRateOverride > 0
        ? input.fxRateOverride
        : getRateForCurrencyFromMonth(monthCfg, input.currency);

  const amountMinor = toMinor(input.amount);
  const amountCnyMinor = toMinor(input.amount * rate);
  const refunds = input.refunds ?? [];
  const refundedAmountMinor = refunds.reduce((s, r) => s + r.amountMinor, 0);
  const refundedCnyMinor = refunds.reduce((s, r) => s + r.amountCnyMinor, 0);
  const importSource: BillImportSource = input.importSource ?? '';
  const externalOrderId = input.externalOrderId?.trim() ?? '';
  const merchantOrderId = input.merchantOrderId?.trim() ?? '';
  const counterparty = input.counterparty?.trim() ?? '';

  const account = getAccountById(input.accountId);
  const isSettled =
    input.isSettled !== undefined ? input.isSettled : !account.isCredit;
  const inBudget =
    input.inBudget !== undefined
      ? input.inBudget
      : input.txType === 'EXPENSE' ||
        input.txType === 'REFUND' ||
        (input.txType === 'INCOME' && !input.isCustodial);

  const id = generateId('tx');
  const createdAt = new Date().toISOString();
  const db = await getDb();

  await db.run(
    `INSERT INTO transactions
     (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
      refunded_amount_minor, refunded_cny_minor, refund_details_json,
      import_source, external_order_id, merchant_order_id, counterparty,
      category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.txDate,
      input.txType,
      amountMinor,
      input.currency,
      roundTo(rate, 4),
      amountCnyMinor,
      refundedAmountMinor,
      refundedCnyMinor,
      JSON.stringify(refunds),
      importSource,
      externalOrderId,
      merchantOrderId,
      counterparty,
      input.categoryId,
      input.quickTag?.trim() ?? '',
      input.accountId,
      input.targetAccountId ?? null,
      isSettled ? 1 : 0,
      inBudget ? 1 : 0,
      input.isCustodial ? 1 : 0,
      input.note?.trim() ?? '',
      createdAt,
    ]
  );

  return {
    id,
    txDate: input.txDate,
    txType: input.txType,
    amountMinor,
    currency: input.currency,
    fxRateUsed: roundTo(rate, 4),
    amountCnyMinor,
    refundedAmountMinor,
    refundedCnyMinor,
    refunds,
    importSource,
    externalOrderId,
    merchantOrderId,
    counterparty,
    categoryId: input.categoryId,
    quickTag: input.quickTag?.trim() ?? '',
    accountId: input.accountId,
    targetAccountId: input.targetAccountId ?? null,
    isSettled,
    inBudget,
    isCustodial: Boolean(input.isCustodial),
    note: input.note?.trim() ?? '',
    createdAt,
  };
}

export async function updateTransaction(
  id: string,
  input: CreateTransactionInput
): Promise<void> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('金额必须大于 0');
  }
  const ym = input.txDate.slice(0, 7);
  const monthCfg = await getOrCreateMonthlyConfig(ym);
  const rate =
    input.currency === 'CNY'
      ? 1
      : input.fxRateOverride && input.fxRateOverride > 0
        ? input.fxRateOverride
        : getRateForCurrencyFromMonth(monthCfg, input.currency);

  const amountMinor = toMinor(input.amount);
  const amountCnyMinor = toMinor(input.amount * rate);
  const db = await getDb();

  // Keep existing linked refunds in sync with currency/rate if any exist
  const existingRows = await db.query<Record<string, unknown>>(
    `SELECT refund_details_json FROM transactions WHERE id = ?`,
    [id]
  );
  const existingRefunds =
    input.refunds !== undefined
      ? input.refunds
      : existingRows.length > 0
        ? parseRefundDetails(existingRows[0].refund_details_json)
        : [];

  const syncedRefunds: TransactionRefundItem[] = existingRefunds.map((r) => ({
    ...r,
    amountCnyMinor: toMinor(fromMinor(r.amountMinor) * rate),
  }));
  const refundedAmountMinor = syncedRefunds.reduce((s, r) => s + r.amountMinor, 0);
  const refundedCnyMinor = syncedRefunds.reduce((s, r) => s + r.amountCnyMinor, 0);

  await db.run(
    `UPDATE transactions
     SET tx_date = ?, tx_type = ?, amount_minor = ?, currency = ?, fx_rate_used = ?,
         amount_cny_minor = ?, refunded_amount_minor = ?, refunded_cny_minor = ?,
         refund_details_json = ?, category_id = ?, quick_tag = ?, account_id = ?,
         target_account_id = ?, is_settled = ?, in_budget = ?, is_custodial = ?, note = ?
     WHERE id = ?`,
    [
      input.txDate,
      input.txType,
      amountMinor,
      input.currency,
      roundTo(rate, 4),
      amountCnyMinor,
      refundedAmountMinor,
      refundedCnyMinor,
      JSON.stringify(syncedRefunds),
      input.categoryId,
      input.quickTag?.trim() ?? '',
      input.accountId,
      input.targetAccountId ?? null,
      input.isSettled ? 1 : 0,
      input.inBudget ? 1 : 0,
      input.isCustodial ? 1 : 0,
      input.note?.trim() ?? '',
      id,
    ]
  );
}

export async function addRefundToTransaction(
  txId: string,
  input: {
    refundDate: string;
    amount: number;
    note?: string;
    externalOrderId?: string;
  }
): Promise<TransactionRecord> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('退款金额必须大于 0');
  }
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM transactions WHERE id = ?`,
    [txId]
  );
  if (rows.length === 0) {
    throw new Error('原账单记录不存在');
  }
  const tx = mapTxRow(rows[0]);
  const refundMinor = toMinor(input.amount);
  const refundCnyMinor = toMinor(input.amount * (tx.fxRateUsed || 1));

  const newItem: TransactionRefundItem = {
    id: generateId('rfd'),
    refundDate: input.refundDate,
    amountMinor: refundMinor,
    amountCnyMinor: refundCnyMinor,
    externalOrderId: input.externalOrderId?.trim() || undefined,
    note: input.note?.trim() ?? '',
    createdAt: new Date().toISOString(),
  };

  const nextRefunds = [...tx.refunds, newItem].sort((a, b) =>
    a.refundDate.localeCompare(b.refundDate)
  );
  const refundedAmountMinor = nextRefunds.reduce((s, r) => s + r.amountMinor, 0);
  const refundedCnyMinor = nextRefunds.reduce((s, r) => s + r.amountCnyMinor, 0);

  await db.run(
    `UPDATE transactions
     SET refunded_amount_minor = ?, refunded_cny_minor = ?, refund_details_json = ?
     WHERE id = ?`,
    [refundedAmountMinor, refundedCnyMinor, JSON.stringify(nextRefunds), txId]
  );

  return {
    ...tx,
    refundedAmountMinor,
    refundedCnyMinor,
    refunds: nextRefunds,
  };
}

export async function removeRefundFromTransaction(
  txId: string,
  refundId: string
): Promise<TransactionRecord> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM transactions WHERE id = ?`,
    [txId]
  );
  if (rows.length === 0) {
    throw new Error('原账单记录不存在');
  }
  const tx = mapTxRow(rows[0]);
  const nextRefunds = tx.refunds.filter((r) => r.id !== refundId);
  const refundedAmountMinor = nextRefunds.reduce((s, r) => s + r.amountMinor, 0);
  const refundedCnyMinor = nextRefunds.reduce((s, r) => s + r.amountCnyMinor, 0);

  await db.run(
    `UPDATE transactions
     SET refunded_amount_minor = ?, refunded_cny_minor = ?, refund_details_json = ?
     WHERE id = ?`,
    [refundedAmountMinor, refundedCnyMinor, JSON.stringify(nextRefunds), txId]
  );

  return {
    ...tx,
    refundedAmountMinor,
    refundedCnyMinor,
    refunds: nextRefunds,
  };
}

export async function toggleTransactionSettled(
  id: string,
  isSettled: boolean
): Promise<void> {
  const db = await getDb();
  await db.run(`UPDATE transactions SET is_settled = ? WHERE id = ?`, [
    isSettled ? 1 : 0,
    id,
  ]);
}

export async function deleteTransaction(id: string): Promise<void> {
  const db = await getDb();
  await db.run(`DELETE FROM transactions WHERE id = ?`, [id]);
}

export async function listTransactionsByMonth(
  yearMonth: string
): Promise<TransactionRecord[]> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM transactions
     WHERE substr(tx_date, 1, 7) = ?
     ORDER BY tx_date DESC, created_at DESC`,
    [yearMonth]
  );
  return rows.map(mapTxRow);
}

export async function listAllTransactions(): Promise<TransactionRecord[]> {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM transactions ORDER BY tx_date DESC, created_at DESC`
  );
  return rows.map(mapTxRow);
}

/**
 * Remembers the user's most recent currency & account choice for a given category,
 * falling back to the preset default.
 */
export async function getSmartCategoryDefaults(categoryId: string): Promise<{
  currency: CurrencyCode;
  accountId: string;
}> {
  const db = await getDb();
  const rows = await db.query<{ currency: string; account_id: string }>(
    `SELECT currency, account_id FROM transactions
     WHERE category_id = ?
     ORDER BY created_at DESC LIMIT 1`,
    [categoryId]
  );
  if (rows.length > 0) {
    return {
      currency: rows[0].currency as CurrencyCode,
      accountId: rows[0].account_id,
    };
  }
  const preset = getCategoryById(categoryId);
  return {
    currency: preset.defaultCurrency,
    accountId: preset.defaultAccountId,
  };
}

export async function getMonthlyBudgetSummary(
  yearMonth: string,
  refDateIso?: string
): Promise<MonthlyBudgetSummary> {
  const [config, txs] = await Promise.all([
    getOrCreateMonthlyConfig(yearMonth),
    listTransactionsByMonth(yearMonth),
  ]);

  let spentInBudgetMinor = 0;
  let linkedRefundMinor = 0;
  let refundOffsetMinor = 0;
  let fixedLargeCnyMinor = 0;
  let incomePersonalMinor = 0;
  let incomeCustodialMinor = 0;
  let unsettledMinor = 0;
  let unsettledCount = 0;
  const fixedLargeForeign: Record<ForeignCurrencyCode, number> = {
    SGD: 0,
    HKD: 0,
    USD: 0,
  };

  for (const tx of txs) {
    if (tx.txType === 'EXPENSE') {
      const netCnyMinor = getTransactionNetCnyMinor(tx);
      const effectiveRefundCny = Math.min(tx.amountCnyMinor, tx.refundedCnyMinor || 0);
      if (tx.inBudget) {
        spentInBudgetMinor += netCnyMinor;
        linkedRefundMinor += effectiveRefundCny;
      } else {
        fixedLargeCnyMinor += netCnyMinor;
      }
      if (!tx.isSettled && netCnyMinor > 0) {
        unsettledMinor += netCnyMinor;
        unsettledCount += 1;
      }
    } else if (tx.txType === 'FIXED_LARGE') {
      const netCnyMinor = getTransactionNetCnyMinor(tx);
      const netOrigMinor = getTransactionNetAmountMinor(tx);
      fixedLargeCnyMinor += netCnyMinor;
      if (tx.currency !== 'CNY') {
        fixedLargeForeign[tx.currency as ForeignCurrencyCode] += fromMinor(
          netOrigMinor
        );
      }
      if (!tx.isSettled && netCnyMinor > 0) {
        unsettledMinor += netCnyMinor;
        unsettledCount += 1;
      }
    } else if (tx.txType === 'REFUND') {
      incomePersonalMinor += tx.amountCnyMinor;
      if (tx.inBudget) {
        refundOffsetMinor += tx.amountCnyMinor;
      }
    } else if (tx.txType === 'INCOME') {
      if (tx.isCustodial) {
        incomeCustodialMinor += tx.amountCnyMinor;
      } else {
        incomePersonalMinor += tx.amountCnyMinor;
        if (tx.inBudget) {
          refundOffsetMinor += tx.amountCnyMinor;
        }
      }
    }
  }

  const budgetTotalCny = fromMinor(config.budgetCnyMinor + config.carryoverMinor);
  const spentInBudgetCny = fromMinor(spentInBudgetMinor);
  const linkedRefundCny = fromMinor(linkedRefundMinor);
  const refundOffsetCny = fromMinor(refundOffsetMinor);
  const netDailySpentCny = roundTo(spentInBudgetCny - refundOffsetCny, 2);
  const remainingCny = roundTo(budgetTotalCny - netDailySpentCny, 2);
  const remainingDays = getRemainingDaysInMonth(yearMonth, refDateIso);
  const dailyAllowanceCny =
    remainingDays > 0 ? roundTo(remainingCny / remainingDays, 2) : remainingCny;

  return {
    yearMonth,
    budgetTotalCny,
    spentInBudgetCny,
    linkedRefundCny,
    refundOffsetCny,
    incomeDeductedCny: refundOffsetCny,
    netDailySpentCny,
    fixedLargeCny: fromMinor(fixedLargeCnyMinor),
    fixedLargeForeign: {
      SGD: roundTo(fixedLargeForeign.SGD, 2),
      HKD: roundTo(fixedLargeForeign.HKD, 2),
      USD: roundTo(fixedLargeForeign.USD, 2),
    },
    incomePersonalCny: fromMinor(incomePersonalMinor),
    incomeCustodialCny: fromMinor(incomeCustodialMinor),
    unsettledCny: fromMinor(unsettledMinor),
    unsettledCount,
    remainingCny,
    remainingDays,
    dailyAllowanceCny,
  };
}
