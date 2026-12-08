import { getAccountById, getCategoryById } from '../constants/presets';
import { getDb } from '../db/sqliteAdapter';
import { fromMinor, roundTo } from '../utils/format';

export interface CategoryBreakdownItem {
  categoryId: string;
  name: string;
  amountCny: number;
  ratio: number;
  count: number;
}

export interface MonthlyTrendItem {
  yearMonth: string;
  label: string;
  dailyCny: number;
  fixedCny: number;
}

export interface ChannelBreakdownItem {
  accountId: string;
  name: string;
  amountCny: number;
  count: number;
}

export async function getCategoryBreakdown(
  yearMonth: string
): Promise<CategoryBreakdownItem[]> {
  const db = await getDb();
  const rows = await db.query<{
    category_id: string;
    total_minor: number;
    cnt: number;
  }>(
    `SELECT category_id,
            SUM(CASE WHEN amount_cny_minor > refunded_cny_minor THEN amount_cny_minor - refunded_cny_minor ELSE 0 END) AS total_minor,
            COUNT(*) AS cnt
     FROM transactions
     WHERE substr(tx_date, 1, 7) = ? AND tx_type = 'EXPENSE' AND in_budget = 1
     GROUP BY category_id
     HAVING total_minor > 0
     ORDER BY total_minor DESC`,
    [yearMonth]
  );

  const grandTotal = rows.reduce((s, r) => s + Number(r.total_minor), 0);
  return rows.map((r) => {
    const cat = getCategoryById(r.category_id);
    const amountCny = fromMinor(Number(r.total_minor));
    return {
      categoryId: r.category_id,
      name: cat.name,
      amountCny,
      ratio: grandTotal > 0 ? Number(r.total_minor) / grandTotal : 0,
      count: Number(r.cnt),
    };
  });
}

export async function getMonthlyTrend(limit = 8): Promise<MonthlyTrendItem[]> {
  const db = await getDb();
  const rows = await db.query<{
    ym: string;
    daily_minor: number;
    refund_minor: number;
    fixed_minor: number;
  }>(
    `SELECT
       substr(tx_date, 1, 7) AS ym,
       SUM(CASE WHEN tx_type = 'EXPENSE' AND in_budget = 1 THEN (CASE WHEN amount_cny_minor > refunded_cny_minor THEN amount_cny_minor - refunded_cny_minor ELSE 0 END) ELSE 0 END) AS daily_minor,
       SUM(CASE WHEN (tx_type = 'REFUND' AND in_budget = 1) OR (tx_type = 'INCOME' AND is_custodial = 0 AND in_budget = 1) THEN amount_cny_minor ELSE 0 END) AS refund_minor,
       SUM(CASE WHEN tx_type = 'FIXED_LARGE' OR (tx_type = 'EXPENSE' AND in_budget = 0) THEN (CASE WHEN amount_cny_minor > refunded_cny_minor THEN amount_cny_minor - refunded_cny_minor ELSE 0 END) ELSE 0 END) AS fixed_minor
     FROM transactions
     GROUP BY ym
     ORDER BY ym DESC
     LIMIT ?`,
    [limit]
  );

  return rows
    .reverse()
    .map((r) => ({
      yearMonth: r.ym,
      label: r.ym.slice(2),
      dailyCny: roundTo(fromMinor(Number(r.daily_minor) - Number(r.refund_minor)), 2),
      fixedCny: roundTo(fromMinor(Number(r.fixed_minor)), 2),
    }));
}

export async function getChannelBreakdown(
  yearMonth: string
): Promise<ChannelBreakdownItem[]> {
  const db = await getDb();
  const rows = await db.query<{
    account_id: string;
    total_minor: number;
    cnt: number;
  }>(
    `SELECT account_id,
            SUM(CASE WHEN amount_cny_minor > refunded_cny_minor THEN amount_cny_minor - refunded_cny_minor ELSE 0 END) AS total_minor,
            COUNT(*) AS cnt
     FROM transactions
     WHERE substr(tx_date, 1, 7) = ? AND tx_type IN ('EXPENSE', 'FIXED_LARGE')
     GROUP BY account_id
     HAVING total_minor > 0
     ORDER BY total_minor DESC`,
    [yearMonth]
  );

  return rows.map((r) => ({
    accountId: r.account_id,
    name: getAccountById(r.account_id).name,
    amountCny: fromMinor(Number(r.total_minor)),
    count: Number(r.cnt),
  }));
}
