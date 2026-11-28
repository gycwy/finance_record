import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { InvestmentAsset } from '../types/finance';
import { roundTo } from '../utils/format';

export interface LiveQuoteResult {
  assetId: string;
  price: number;
  sourceLabel: string;
}

export interface LiveQuotesBatchResponse {
  goldSpotPriceCny: number | null;
  assetQuotes: LiveQuoteResult[];
  failedNames: string[];
}

/**
 * Converts user-entered symbol + market/assetClass into Tencent Finance query key:
 * - CN Fund -> jj011452
 * - CN Stock / A-ETF -> sh600519 / sh510300 / sh518880 / sz159915 / sz000858 / bj835185
 * - HK Stock / HK-ETF -> hk00700 / hk02800
 * - US Stock / US-ETF -> usNVDA / usQQQ / usAAPL
 */
export function buildTencentQueryKey(asset: InvestmentAsset): string | null {
  const raw = asset.symbol.trim().toUpperCase();
  if (!raw) return null;

  if (asset.assetClass === 'FUND') {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 6) return `jj${digits}`;
    return null;
  }

  if (asset.market === 'CN') {
    if (/^(SH|SZ|BJ)\d{6}$/.test(raw)) return raw.toLowerCase();
    const digits = raw.replace(/\D/g, '');
    if (digits.length !== 6) return null;
    // Shanghai: 6xxxx (A-shares), 5xxxx (Shanghai ETFs e.g. 510300, 518880)
    if (digits.startsWith('6') || digits.startsWith('5')) {
      return `sh${digits}`;
    }
    // Beijing Stock Exchange: 4xxxx / 8xxxx / 92xxxx
    if (digits.startsWith('4') || digits.startsWith('8') || digits.startsWith('92')) {
      return `bj${digits}`;
    }
    // Shenzhen: 0xxxx, 3xxxx, 15xxxx/16xxxx/18xxxx (Shenzhen ETFs/LOFs)
    return `sz${digits}`;
  }

  if (asset.market === 'HK') {
    const cleaned = raw.replace(/^HK/i, '').replace(/\.HK$/i, '');
    const digits = cleaned.replace(/\D/g, '');
    if (!digits) return null;
    return `hk${digits.padStart(5, '0')}`;
  }

  if (asset.market === 'US') {
    const cleaned = raw.replace(/^US/i, '').replace(/\.US$/i, '');
    if (!/^[A-Z0-9.-]+$/.test(cleaned)) return null;
    return `us${cleaned}`;
  }

  return null;
}

/**
 * Parses Tencent qt.gtimg.cn plain-text payload into a map of queryKey -> numeric price.
 */
export function parseTencentQuotesText(rawText: string): Map<string, number> {
  const map = new Map<string, number>();
  const lines = rawText.split(/\r?\n/);

  for (const line of lines) {
    const m = line.match(/v_([^=]+)="([^"]*)"/);
    if (!m) continue;
    const key = m[1].trim();
    const fields = m[2].split('~');
    if (fields.length < 4) continue;

    let priceStr = '';
    if (key.startsWith('jj')) {
      // Mutual fund format: code~name~0~0~~unitNav~accNav~dailyChangePct~date~
      priceStr = fields[5] || fields[6] || '';
    } else {
      // Stock / ETF format: market~name~code~currentPrice~prevClose~...
      priceStr = fields[3] || fields[4] || '';
    }

    const price = parseFloat(priceStr);
    if (Number.isFinite(price) && price > 0) {
      map.set(key, roundTo(price, 4));
    }
  }
  return map;
}

async function httpGetText(nativeUrl: string, webProxyPath: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url: nativeUrl,
      responseType: 'text',
    });
    if (typeof res.data === 'string') return res.data;
    return JSON.stringify(res.data);
  }
  const resp = await fetch(webProxyPath);
  if (!resp.ok) {
    throw new Error(`行情请求失败 (${resp.status})`);
  }
  return resp.text();
}

async function httpGetJson<T>(nativeUrl: string, webProxyPath: string): Promise<T> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url: nativeUrl,
      responseType: 'json',
    });
    if (typeof res.data === 'string') return JSON.parse(res.data) as T;
    return res.data as T;
  }
  const resp = await fetch(webProxyPath);
  if (!resp.ok) {
    throw new Error(`行情请求失败 (${resp.status})`);
  }
  return (await resp.json()) as T;
}

/**
 * Fetches domestic China spot gold price (SGE AU9999, CNY/gram) from Eastmoney,
 * with SHFE Gold Main (113.aum) as automatic fallback.
 */
export async function fetchChinaGoldSpotPriceCny(): Promise<number | null> {
  const candidates = ['118.AU9999', '113.aum'];
  for (const secid of candidates) {
    try {
      const qs = `/api/qt/stock/get?fields=f43,f57,f58,f59,f60&secid=${secid}`;
      const json = await httpGetJson<{
        data?: { f43?: number; f59?: number; f60?: number };
      }>(`https://push2.eastmoney.com${qs}`, `/api-quote/eastmoney${qs}`);
      const d = json?.data;
      if (!d) continue;
      const decimals = typeof d.f59 === 'number' ? d.f59 : 2;
      const rawPrice =
        typeof d.f43 === 'number' && d.f43 > 0
          ? d.f43
          : typeof d.f60 === 'number' && d.f60 > 0
            ? d.f60
            : 0;
      if (rawPrice > 0) {
        return roundTo(rawPrice / Math.pow(10, decimals), 2);
      }
    } catch {
      // Try next fallback secid
    }
  }
  return null;
}

/**
 * Fetches live quotes for all eligible stocks, ETFs, China funds, and domestic gold (CNY/g).
 */
export async function fetchLivePortfolioQuotes(
  assets: InvestmentAsset[]
): Promise<LiveQuotesBatchResponse> {
  const keyToAssets = new Map<string, InvestmentAsset[]>();
  const failedNames: string[] = [];

  for (const asset of assets) {
    if (asset.assetClass === 'GOLD_PAPER' || asset.assetClass === 'GOLD_PHYSICAL') {
      continue;
    }
    const qKey = buildTencentQueryKey(asset);
    if (!qKey) {
      if (asset.symbol.trim()) {
        failedNames.push(`${asset.name}(代码格式未识别)`);
      }
      continue;
    }
    const list = keyToAssets.get(qKey) ?? [];
    list.push(asset);
    keyToAssets.set(qKey, list);
  }

  const queryKeys = Array.from(keyToAssets.keys());
  const [goldSpotPriceCny, tencentMap] = await Promise.all([
    fetchChinaGoldSpotPriceCny(),
    queryKeys.length > 0
      ? httpGetText(
          `https://qt.gtimg.cn/q=${queryKeys.join(',')}`,
          `/api-quote/tencent/q=${queryKeys.join(',')}`
        )
          .then(parseTencentQuotesText)
          .catch(() => new Map<string, number>())
      : Promise.resolve(new Map<string, number>()),
  ]);

  const assetQuotes: LiveQuoteResult[] = [];
  for (const [key, matchingAssets] of keyToAssets.entries()) {
    const price = tencentMap.get(key);
    for (const a of matchingAssets) {
      if (price && price > 0) {
        assetQuotes.push({
          assetId: a.id,
          price,
          sourceLabel: key.startsWith('jj') ? '天天/腾讯基金净值' : '腾讯实时行情',
        });
      } else {
        failedNames.push(a.name);
      }
    }
  }

  return {
    goldSpotPriceCny,
    assetQuotes,
    failedNames,
  };
}
