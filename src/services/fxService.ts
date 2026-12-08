import { DEFAULT_OFFLINE_RATES, FOREIGN_CURRENCIES } from '../constants/presets';
import { getDb } from '../db/sqliteAdapter';
import type {
  CurrencyCode,
  ForeignCurrencyCode,
  ForeignHoldingPool,
  FxExchangeRecord,
  LiveFxSellingRate,
  OfflineCurrencyRate,
} from '../types/finance';
import {
  fromMinor,
  generateId,
  getTodayIso,
  roundTo,
  toMinor,
} from '../utils/format';
import { fetchLiveBankFxSellingRates } from './quoteService';

const CURRENCY_RANK: Record<CurrencyCode, number> = {
  USD: 4,
  SGD: 3,
  CNY: 2,
  HKD: 1,
};

/**
 * Picks the intuitive quote base currency so users see familiar numbers:
 * - Any pair with CNY quotes 1 Foreign = X CNY (e.g., 1 SGD = 5.31 CNY, 1 HKD = 0.92 CNY)
 * - Foreign-to-foreign quotes the higher-unit currency as base (e.g., 1 USD = 1.34 SGD, 1 SGD = 5.80 HKD)
 */
export function resolveDefaultQuoteBase(
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode
): CurrencyCode {
  if (fromCurrency === 'CNY' && toCurrency !== 'CNY') return toCurrency;
  if (toCurrency === 'CNY' && fromCurrency !== 'CNY') return fromCurrency;
  return CURRENCY_RANK[fromCurrency] >= CURRENCY_RANK[toCurrency]
    ? fromCurrency
    : toCurrency;
}

/**
 * Three-from-two local exchange calculator (zero network required).
 * Convention: 1 [quoteBaseCurrency] = [rate] [otherCurrency].
 */
export function computeExchangeRate(
  fromCurrency: CurrencyCode,
  fromAmount: number,
  toCurrency: CurrencyCode,
  toAmount: number,
  quoteBaseCurrency: CurrencyCode
): number {
  if (fromAmount <= 0 || toAmount <= 0 || fromCurrency === toCurrency) return 0;
  if (quoteBaseCurrency === fromCurrency) {
    // 1 from = rate * to
    return roundTo(toAmount / fromAmount, 6);
  }
  // quoteBaseCurrency === toCurrency -> 1 to = rate * from
  return roundTo(fromAmount / toAmount, 6);
}

export function computeToAmountFromRate(
  fromCurrency: CurrencyCode,
  fromAmount: number,
  rate: number,
  quoteBaseCurrency: CurrencyCode
): number {
  if (fromAmount <= 0 || rate <= 0) return 0;
  if (quoteBaseCurrency === fromCurrency) {
    return roundTo(fromAmount * rate, 2);
  }
  return roundTo(fromAmount / rate, 2);
}

export function computeFromAmountFromRate(
  fromCurrency: CurrencyCode,
  toAmount: number,
  rate: number,
  quoteBaseCurrency: CurrencyCode
): number {
  if (toAmount <= 0 || rate <= 0) return 0;
  if (quoteBaseCurrency === fromCurrency) {
    return roundTo(toAmount / rate, 2);
  }
  return roundTo(toAmount * rate, 2);
}

export async function getOfflineCurrencyRates(): Promise<
  Record<ForeignCurrencyCode, OfflineCurrencyRate>
> {
  const db = await getDb();
  const rows = await db.query<{
    currency: ForeignCurrencyCode;
    manual_rate_cny: number;
    use_holding_cost: number;
    updated_at: string;
  }>(`SELECT * FROM offline_currency_rates`);

  const now = getTodayIso();
  const result: Record<ForeignCurrencyCode, OfflineCurrencyRate> = {
    SGD: {
      currency: 'SGD',
      manualRateCny: DEFAULT_OFFLINE_RATES.SGD,
      useHoldingCost: true,
      updatedAt: now,
    },
    HKD: {
      currency: 'HKD',
      manualRateCny: DEFAULT_OFFLINE_RATES.HKD,
      useHoldingCost: true,
      updatedAt: now,
    },
    USD: {
      currency: 'USD',
      manualRateCny: DEFAULT_OFFLINE_RATES.USD,
      useHoldingCost: true,
      updatedAt: now,
    },
  };

  for (const row of rows) {
    if (row.currency in result) {
      result[row.currency] = {
        currency: row.currency,
        manualRateCny: Number(row.manual_rate_cny),
        useHoldingCost: Number(row.use_holding_cost) === 1,
        updatedAt: String(row.updated_at),
      };
    }
  }
  return result;
}

export async function updateOfflineCurrencyRate(
  currency: ForeignCurrencyCode,
  manualRateCny: number,
  useHoldingCost: boolean
): Promise<void> {
  if (!Number.isFinite(manualRateCny) || manualRateCny <= 0) {
    throw new Error('汇率必须大于 0');
  }
  const db = await getDb();
  await db.run(
    `INSERT INTO offline_currency_rates (currency, manual_rate_cny, use_holding_cost, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(currency) DO UPDATE SET
       manual_rate_cny = excluded.manual_rate_cny,
       use_holding_cost = excluded.use_holding_cost,
       updated_at = excluded.updated_at`,
    [currency, roundTo(manualRateCny, 6), useHoldingCost ? 1 : 0, getTodayIso()]
  );
}

function mapFxRow(row: Record<string, unknown>): FxExchangeRecord {
  return {
    id: String(row.id),
    exchangeDate: String(row.exchange_date),
    fromCurrency: String(row.from_currency) as CurrencyCode,
    fromAmountMinor: Number(row.from_amount_minor),
    toCurrency: String(row.to_currency) as CurrencyCode,
    toAmountMinor: Number(row.to_amount_minor),
    exchangeRate: Number(row.exchange_rate),
    quoteBaseCurrency: String(row.quote_base_currency) as CurrencyCode,
    cnyCostDeltaMinor: Number(row.cny_cost_delta_minor ?? 0),
    channel: String(row.channel ?? ''),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

export async function listFxExchanges(
  filterCurrency?: CurrencyCode | 'ALL'
): Promise<FxExchangeRecord[]> {
  const db = await getDb();
  let rows: Record<string, unknown>[];
  if (filterCurrency && filterCurrency !== 'ALL') {
    rows = await db.query(
      `SELECT * FROM fx_exchanges
       WHERE from_currency = ? OR to_currency = ?
       ORDER BY exchange_date DESC, created_at DESC`,
      [filterCurrency, filterCurrency]
    );
  } else {
    rows = await db.query(
      `SELECT * FROM fx_exchanges ORDER BY exchange_date DESC, created_at DESC`
    );
  }
  return rows.map(mapFxRow);
}

export interface CreateFxExchangeInput {
  exchangeDate: string;
  fromCurrency: CurrencyCode;
  fromAmount: number;
  toCurrency: CurrencyCode;
  toAmount: number;
  exchangeRate: number;
  quoteBaseCurrency?: CurrencyCode;
  channel?: string;
  note?: string;
}

export async function createFxExchange(
  input: CreateFxExchangeInput
): Promise<FxExchangeRecord> {
  if (input.fromCurrency === input.toCurrency) {
    throw new Error('原币种与换得币种不能相同');
  }
  if (input.fromAmount <= 0 || input.toAmount <= 0 || input.exchangeRate <= 0) {
    throw new Error('数量与汇率必须大于 0');
  }

  const quoteBase =
    input.quoteBaseCurrency ??
    resolveDefaultQuoteBase(input.fromCurrency, input.toCurrency);
  const id = generateId('fx');
  const createdAt = new Date().toISOString();
  const fromMinorVal = toMinor(input.fromAmount);
  const toMinorVal = toMinor(input.toAmount);

  const db = await getDb();
  await db.run(
    `INSERT INTO fx_exchanges
     (id, exchange_date, from_currency, from_amount_minor, to_currency, to_amount_minor,
      exchange_rate, quote_base_currency, cny_cost_delta_minor, channel, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.exchangeDate,
      input.fromCurrency,
      fromMinorVal,
      input.toCurrency,
      toMinorVal,
      roundTo(input.exchangeRate, 6),
      quoteBase,
      0,
      input.channel?.trim() ?? '',
      input.note?.trim() ?? '',
      createdAt,
    ]
  );

  return {
    id,
    exchangeDate: input.exchangeDate,
    fromCurrency: input.fromCurrency,
    fromAmountMinor: fromMinorVal,
    toCurrency: input.toCurrency,
    toAmountMinor: toMinorVal,
    exchangeRate: roundTo(input.exchangeRate, 6),
    quoteBaseCurrency: quoteBase,
    cnyCostDeltaMinor: 0,
    channel: input.channel?.trim() ?? '',
    note: input.note?.trim() ?? '',
    createdAt,
  };
}

export async function deleteFxExchange(id: string): Promise<void> {
  const db = await getDb();
  await db.run(`DELETE FROM fx_exchanges WHERE id = ?`, [id]);
}

/**
 * Computes holding cost pools for SGD, HKD, and USD chronologically:
 * - CNY -> Foreign: adds to foreign amount & CNY cost
 * - Foreign -> CNY: deducts foreign amount & CNY cost (matches Excel SUM(CNY)/SUM(Foreign) convention)
 * - Foreign A -> Foreign B: transfers Foreign A's current CNY cost basis smoothly to Foreign B
 */
export async function getForeignHoldingPools(): Promise<
  Record<ForeignCurrencyCode, ForeignHoldingPool>
> {
  const db = await getDb();
  const [rows, offlineRates] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT * FROM fx_exchanges ORDER BY exchange_date ASC, created_at ASC`
    ),
    getOfflineCurrencyRates(),
  ]);

  const acc: Record<
    ForeignCurrencyCode,
    { netForeign: number; netCnyCost: number; count: number }
  > = {
    SGD: { netForeign: 0, netCnyCost: 0, count: 0 },
    HKD: { netForeign: 0, netCnyCost: 0, count: 0 },
    USD: { netForeign: 0, netCnyCost: 0, count: 0 },
  };

  for (const raw of rows) {
    const rec = mapFxRow(raw);
    const fromAmt = fromMinor(rec.fromAmountMinor);
    const toAmt = fromMinor(rec.toAmountMinor);

    if (rec.fromCurrency === 'CNY' && rec.toCurrency !== 'CNY') {
      const target = rec.toCurrency as ForeignCurrencyCode;
      acc[target].netForeign += toAmt;
      acc[target].netCnyCost += fromAmt;
      acc[target].count += 1;
    } else if (rec.fromCurrency !== 'CNY' && rec.toCurrency === 'CNY') {
      const source = rec.fromCurrency as ForeignCurrencyCode;
      acc[source].netForeign -= fromAmt;
      acc[source].netCnyCost -= toAmt;
      acc[source].count += 1;
    } else if (rec.fromCurrency !== 'CNY' && rec.toCurrency !== 'CNY') {
      const src = rec.fromCurrency as ForeignCurrencyCode;
      const dst = rec.toCurrency as ForeignCurrencyCode;
      const srcAvg =
        acc[src].netForeign > 0.0001 && acc[src].netCnyCost > 0
          ? acc[src].netCnyCost / acc[src].netForeign
          : offlineRates[src].manualRateCny;
      const transferredCnyCost = fromAmt * srcAvg;
      acc[src].netForeign -= fromAmt;
      acc[src].netCnyCost -= transferredCnyCost;
      acc[src].count += 1;
      acc[dst].netForeign += toAmt;
      acc[dst].netCnyCost += transferredCnyCost;
      acc[dst].count += 1;
    }
  }

  const pools = {} as Record<ForeignCurrencyCode, ForeignHoldingPool>;
  for (const code of FOREIGN_CURRENCIES) {
    const a = acc[code];
    const cfg = offlineRates[code];
    const avgCost =
      a.netForeign > 0.0001 && a.netCnyCost > 0
        ? roundTo(a.netCnyCost / a.netForeign, 4)
        : 0;
    const effective =
      cfg.useHoldingCost && avgCost > 0 ? avgCost : cfg.manualRateCny;
    pools[code] = {
      currency: code,
      netForeignAmount: roundTo(a.netForeign, 2),
      netCnyCost: roundTo(a.netCnyCost, 2),
      avgCostRateCny: avgCost,
      effectiveRateCny: roundTo(effective, 4),
      manualRateCny: cfg.manualRateCny,
      useHoldingCost: cfg.useHoldingCost,
      recordCount: a.count,
    };
  }
  return pools;
}

export async function getEffectiveCnyRatesMap(): Promise<
  Record<CurrencyCode, number>
> {
  const pools = await getForeignHoldingPools();
  return {
    CNY: 1,
    SGD: pools.SGD.effectiveRateCny,
    HKD: pools.HKD.effectiveRateCny,
    USD: pools.USD.effectiveRateCny,
  };
}

/**
 * Pure offline 4-currency simultaneous converter.
 */
export function convertFourCurrencies(
  baseCurrency: CurrencyCode,
  amount: number,
  ratesToCny: Record<CurrencyCode, number>
): Record<CurrencyCode, number> {
  if (!Number.isFinite(amount) || amount < 0) {
    return { CNY: 0, SGD: 0, HKD: 0, USD: 0 };
  }
  const cnyAmount = amount * (ratesToCny[baseCurrency] || 1);
  return {
    CNY: roundTo(cnyAmount, 2),
    SGD: roundTo(cnyAmount / (ratesToCny.SGD || DEFAULT_OFFLINE_RATES.SGD), 2),
    HKD: roundTo(cnyAmount / (ratesToCny.HKD || DEFAULT_OFFLINE_RATES.HKD), 2),
    USD: roundTo(cnyAmount / (ratesToCny.USD || DEFAULT_OFFLINE_RATES.USD), 2),
  };
}

/**
 * Loads cached real-time bank FX selling rates (售汇价) from local SQLite.
 */
export async function getSavedLiveFxRates(): Promise<
  Record<ForeignCurrencyCode, LiveFxSellingRate | null>
> {
  const db = await getDb();
  const rows = await db.query<{
    currency: ForeignCurrencyCode;
    selling_rate_cny: number;
    buying_rate_cny: number;
    source_bank: string;
    published_at: string;
    fetched_at: string;
  }>(`SELECT * FROM live_fx_rates`);

  const map: Record<ForeignCurrencyCode, LiveFxSellingRate | null> = {
    SGD: null,
    HKD: null,
    USD: null,
  };
  for (const r of rows) {
    if (r.currency in map) {
      map[r.currency] = {
        currency: r.currency,
        sellingRateCny: Number(r.selling_rate_cny),
        buyingRateCny: Number(r.buying_rate_cny ?? r.selling_rate_cny),
        sourceBank: String(r.source_bank ?? ''),
        publishedAt: String(r.published_at ?? ''),
        fetchedAt: String(r.fetched_at ?? ''),
      };
    }
  }
  return map;
}

/**
 * Fetches live bank FX selling rates (售汇价 / 现汇卖出价), persists them in SQLite,
 * and syncs them into offline_currency_rates.manual_rate_cny so offline fallback stays fresh.
 */
export async function refreshLiveFxSellingRates(): Promise<
  Record<ForeignCurrencyCode, LiveFxSellingRate>
> {
  const live = await fetchLiveBankFxSellingRates();
  const db = await getDb();
  const today = getTodayIso();

  const statements: { sql: string; params: (string | number | null)[] }[] = [];
  for (const code of FOREIGN_CURRENCIES) {
    const item = live[code];
    statements.push({
      sql: `INSERT INTO live_fx_rates
            (currency, selling_rate_cny, buying_rate_cny, source_bank, published_at, fetched_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(currency) DO UPDATE SET
              selling_rate_cny = excluded.selling_rate_cny,
              buying_rate_cny = excluded.buying_rate_cny,
              source_bank = excluded.source_bank,
              published_at = excluded.published_at,
              fetched_at = excluded.fetched_at`,
      params: [
        code,
        item.sellingRateCny,
        item.buyingRateCny,
        item.sourceBank,
        item.publishedAt,
        item.fetchedAt,
      ],
    });
    statements.push({
      sql: `UPDATE offline_currency_rates
            SET manual_rate_cny = ?, updated_at = ?
            WHERE currency = ?`,
      params: [item.sellingRateCny, today, code],
    });
  }

  await db.executeBatch(statements);
  return live;
}
