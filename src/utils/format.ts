import { CURRENCY_META } from '../constants/presets';
import type { CurrencyCode, PnLColorScheme } from '../types/finance';

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

export function toMinor(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromMinor(minor: number): number {
  if (!Number.isFinite(minor)) return 0;
  return minor / 100;
}

export function roundTo(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function formatMoney(
  amount: number,
  currency: CurrencyCode = 'CNY',
  options?: { showSign?: boolean; decimals?: number }
): string {
  const decimals = options?.decimals ?? 2;
  const meta = CURRENCY_META[currency];
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign =
    options?.showSign && safe > 0 ? '+' : safe < 0 ? '-' : '';
  const absFormatted = Math.abs(safe).toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sign}${meta.symbol}${absFormatted}`;
}

export function formatNumber(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatRate(rate: number, decimals = 4): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0.0000';
  return rate.toFixed(decimals);
}

export function formatPercent(ratio: number, showSign = true): string {
  const safe = Number.isFinite(ratio) ? ratio * 100 : 0;
  const sign = showSign && safe > 0 ? '+' : '';
  return `${sign}${safe.toFixed(2)}%`;
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentYearMonth(): string {
  return getTodayIso().slice(0, 7);
}

export function getDaysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(y, m, 0).getDate();
}

export function getRemainingDaysInMonth(yearMonth: string, refDateIso?: string): number {
  const ref = refDateIso ?? getTodayIso();
  const refYm = ref.slice(0, 7);
  const totalDays = getDaysInMonth(yearMonth);
  if (yearMonth > refYm) return totalDays;
  if (yearMonth < refYm) return 0;
  const dayOfMonth = Number(ref.slice(8, 10));
  // Remaining days including today so daily allowance never divides by 0 on month end
  return Math.max(1, totalDays - dayOfMonth + 1);
}

export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(y, m - 1 + deltaMonths, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-');
  return `${y}年${Number(m)}月`;
}

export function formatDateHeading(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${m}月${d}日 ${weekdays[dt.getDay()]}`;
}

/**
 * Safely evaluates simple arithmetic expressions typed in the quick-add keypad
 * (e.g., "1085.11/3", "25.5+12.8", "6*2") without using eval().
 */
export function evaluateMathExpression(expr: string): number | null {
  const cleaned = expr.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!cleaned || !/^[0-9.+\-*/()]+$/.test(cleaned)) {
    return null;
  }
  try {
    const tokens = cleaned.match(/(\d+\.?\d*|\.\d+|[+\-*/()])/g);
    if (!tokens) return null;
    let idx = 0;

    const parseExpr = (): number => {
      let left = parseTerm();
      while (idx < tokens.length && (tokens[idx] === '+' || tokens[idx] === '-')) {
        const op = tokens[idx++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const parseTerm = (): number => {
      let left = parseFactor();
      while (idx < tokens.length && (tokens[idx] === '*' || tokens[idx] === '/')) {
        const op = tokens[idx++];
        const right = parseFactor();
        if (op === '/' && right === 0) return NaN;
        left = op === '*' ? left * right : left / right;
      }
      return left;
    };

    const parseFactor = (): number => {
      if (tokens[idx] === '+') {
        idx++;
        return parseFactor();
      }
      if (tokens[idx] === '-') {
        idx++;
        return -parseFactor();
      }
      if (tokens[idx] === '(') {
        idx++;
        const val = parseExpr();
        if (tokens[idx] === ')') idx++;
        return val;
      }
      const num = parseFloat(tokens[idx++]);
      return num;
    };

    const result = parseExpr();
    if (idx !== tokens.length || !Number.isFinite(result)) return null;
    return roundTo(result, 2);
  } catch {
    return null;
  }
}

export function getPnlTextClass(value: number, scheme: PnLColorScheme): string {
  if (Math.abs(value) < 0.005) return 'text-slate-500';
  const isPositive = value > 0;
  if (scheme === 'CN_RED_UP') {
    return isPositive ? 'text-red-600' : 'text-emerald-600';
  }
  return isPositive ? 'text-emerald-600' : 'text-red-600';
}

export function getPnlBadgeClass(value: number, scheme: PnLColorScheme): string {
  if (Math.abs(value) < 0.005) return 'bg-slate-100 text-slate-600';
  const isPositive = value > 0;
  if (scheme === 'CN_RED_UP') {
    return isPositive ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700';
  }
  return isPositive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700';
}
