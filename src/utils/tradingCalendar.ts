import type { MarketCode } from '../types/finance';

/**
 * China Mainland A-Share / Bond / Mutual Fund statutory market holidays (weekdays only; weekends are always excluded).
 * Covers 2025–2027 official exchange closures so offline DCA runs strictly on real trading days.
 */
const CN_MARKET_HOLIDAYS = new Set<string>([
  // 2025
  '2025-01-01',
  '2025-01-28',
  '2025-01-29',
  '2025-01-30',
  '2025-01-31',
  '2025-02-03',
  '2025-02-04',
  '2025-04-04',
  '2025-05-01',
  '2025-05-02',
  '2025-05-05',
  '2025-06-02',
  '2025-10-01',
  '2025-10-02',
  '2025-10-03',
  '2025-10-06',
  '2025-10-07',
  '2025-10-08',
  // 2026
  '2026-01-01',
  '2026-01-02',
  '2026-02-16',
  '2026-02-17',
  '2026-02-18',
  '2026-02-19',
  '2026-02-20',
  '2026-02-23',
  '2026-04-06',
  '2026-05-01',
  '2026-05-04',
  '2026-05-05',
  '2026-06-19',
  '2026-09-25',
  '2026-10-01',
  '2026-10-02',
  '2026-10-05',
  '2026-10-06',
  '2026-10-07',
  // 2027
  '2027-01-01',
  '2027-02-05',
  '2027-02-08',
  '2027-02-09',
  '2027-02-10',
  '2027-02-11',
  '2027-02-12',
  '2027-04-05',
  '2027-05-03',
  '2027-05-04',
  '2027-05-05',
  '2027-06-09',
  '2027-09-15',
  '2027-10-01',
  '2027-10-04',
  '2027-10-05',
  '2027-10-06',
  '2027-10-07',
]);

const HK_FIXED_MMDD_HOLIDAYS = new Set<string>([
  '01-01',
  '05-01',
  '07-01',
  '10-01',
  '12-25',
  '12-26',
]);

const US_FIXED_MMDD_HOLIDAYS = new Set<string>(['01-01', '07-04', '12-25']);

export function parseLocalIsoDate(dateIso: string): Date | null {
  const m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(year, month - 1, day);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

export function formatLocalIsoDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDays(dateIso: string, deltaDays: number): string {
  const dt = parseLocalIsoDate(dateIso);
  if (!dt) return dateIso;
  const shifted = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + deltaDays);
  return formatLocalIsoDate(shifted);
}

/**
 * Determines whether a given YYYY-MM-DD is a valid securities/fund trading day.
 * Weekends (Saturday & Sunday) are always closed across all markets (including Chinese makeup workdays).
 */
export function isTradingDay(
  dateIso: string,
  market: MarketCode = 'CN'
): boolean {
  const dt = parseLocalIsoDate(dateIso);
  if (!dt) return false;
  const dow = dt.getDay();
  if (dow === 0 || dow === 6) return false;

  const mmdd = dateIso.slice(5, 10);
  if (market === 'US') {
    return !US_FIXED_MMDD_HOLIDAYS.has(mmdd);
  }
  if (market === 'HK') {
    if (HK_FIXED_MMDD_HOLIDAYS.has(mmdd)) return false;
    // Lunar New Year overlap days in 2025-2027
    if (
      dateIso === '2025-01-29' ||
      dateIso === '2025-01-30' ||
      dateIso === '2025-01-31' ||
      dateIso === '2026-02-17' ||
      dateIso === '2026-02-18' ||
      dateIso === '2026-02-19' ||
      dateIso === '2027-02-08' ||
      dateIso === '2027-02-09'
    ) {
      return false;
    }
    return true;
  }

  return !CN_MARKET_HOLIDAYS.has(dateIso);
}

/**
 * Lists all trading days in [startIso, endIso] inclusive, capped at 366 days safety bound.
 */
export function listTradingDaysBetween(
  startIso: string,
  endIso: string,
  market: MarketCode = 'CN'
): string[] {
  if (!parseLocalIsoDate(startIso) || !parseLocalIsoDate(endIso)) return [];
  if (startIso > endIso) return [];

  const result: string[] = [];
  let cursor = startIso;
  let guard = 0;
  while (cursor <= endIso && guard < 366) {
    if (isTradingDay(cursor, market)) {
      result.push(cursor);
    }
    cursor = shiftIsoDays(cursor, 1);
    guard += 1;
  }
  return result;
}
