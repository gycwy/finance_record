import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type {
  AssetClass,
  ForeignCurrencyCode,
  InvestmentAsset,
  LiveFxSellingRate,
  MarketCode,
} from '../types/finance';
import { roundTo } from '../utils/format';

export interface LiveQuoteResult {
  assetId: string;
  price: number;
  name: string;
  sourceLabel: string;
  matchedKey: string;
}

export interface SingleSymbolQuoteLookup {
  matchedKey: string;
  symbol: string;
  name: string;
  price: number;
  sourceLabel: string;
  instrumentType: string;
  marketTag: string;
  recommended: boolean;
}

export interface LiveQuotesBatchResponse {
  goldSpotPriceCny: number | null;
  assetQuotes: LiveQuoteResult[];
  failedNames: string[];
}

export interface ParsedTencentQuoteItem {
  key: string;
  name: string;
  code: string;
  price: number;
  instrumentType: string;
}

function normalizeSymbolInput(rawSymbol: string): {
  explicitPrefix: 'sh' | 'sz' | 'bj' | 'jj' | null;
  core: string;
} {
  const raw = rawSymbol.trim().toUpperCase();
  if (!raw) return { explicitPrefix: null, core: '' };

  const prefixMatch = raw.match(/^(SH|SZ|BJ|JJ)(\d{6})$/);
  if (prefixMatch) {
    return {
      explicitPrefix: prefixMatch[1].toLowerCase() as 'sh' | 'sz' | 'bj' | 'jj',
      core: prefixMatch[2],
    };
  }

  const suffixMatch = raw.match(/^(\d{6})\.(SH|SZ|BJ|OF)$/);
  if (suffixMatch) {
    const ext = suffixMatch[2];
    return {
      explicitPrefix:
        ext === 'OF' ? 'jj' : (ext.toLowerCase() as 'sh' | 'sz' | 'bj'),
      core: suffixMatch[1],
    };
  }

  return { explicitPrefix: null, core: raw };
}

export function resolveQuoteMarketTag(key: string): string {
  const lower = key.trim().toLowerCase();
  if (lower.startsWith('sh')) return '上交所 SH';
  if (lower.startsWith('sz')) return '深交所 SZ';
  if (lower.startsWith('bj')) return '北交所 BJ';
  if (lower.startsWith('jj')) return '公募净值 JJ';
  if (lower.startsWith('hk')) return '港交所 HK';
  if (lower.startsWith('us')) return '美股 US';
  return lower.toUpperCase();
}

export function isQuoteKeyConsistentWithSymbol(
  quoteKey: string | undefined | null,
  symbol: string,
  market: MarketCode
): boolean {
  const k = (quoteKey ?? '').trim();
  if (!k) return false;
  const { core } = normalizeSymbolInput(symbol);
  if (!core) return false;

  if (market === 'HK') {
    const cleaned = core.replace(/^HK/i, '').replace(/\.HK$/i, '');
    const digits = cleaned.replace(/\D/g, '');
    return Boolean(digits) && k.toLowerCase() === `hk${digits.padStart(5, '0')}`;
  }

  if (market === 'US') {
    const cleaned = core.replace(/^US/i, '').replace(/\.US$/i, '');
    return Boolean(cleaned) && k.toLowerCase() === `us${cleaned.toLowerCase()}`;
  }

  const digits = core.replace(/\D/g, '');
  if (digits.length !== 6) return false;
  return new RegExp(`^(sh|sz|bj|jj)${digits}$`, 'i').test(k);
}

/**
 * Builds candidate Tencent query keys ordered by highest priority for stocks, A-share funds (ETF/LOF/off-exchange), and bonds.
 * When a pinned quoteKey is present and consistent with the symbol, strictly prioritizes that chosen source.
 */
export function buildTencentQueryCandidates(input: {
  assetClass: AssetClass;
  market: MarketCode;
  symbol: string;
  quoteKey?: string;
}): string[] {
  if (
    input.quoteKey &&
    isQuoteKeyConsistentWithSymbol(input.quoteKey, input.symbol, input.market)
  ) {
    const trimmedKey = input.quoteKey.trim();
    if (trimmedKey.toLowerCase().startsWith('us')) {
      return [`us${trimmedKey.slice(2).toUpperCase()}`];
    }
    return [trimmedKey.toLowerCase()];
  }

  const { explicitPrefix, core } = normalizeSymbolInput(input.symbol);
  if (!core) return [];

  // HK Market (Stocks, HK ETFs, HK Bond ETFs)
  if (input.market === 'HK') {
    const cleaned = core.replace(/^HK/i, '').replace(/\.HK$/i, '');
    const digits = cleaned.replace(/\D/g, '');
    if (!digits) return [];
    return [`hk${digits.padStart(5, '0')}`];
  }

  // US Market (Stocks, US ETFs, US Treasury/Bond ETFs e.g. TLT, SGOV)
  if (input.market === 'US') {
    const cleaned = core.replace(/^US/i, '').replace(/\.US$/i, '');
    if (!/^[A-Z0-9.-]+$/.test(cleaned)) return [];
    return [`us${cleaned}`];
  }

  // CN Market: Explicit prefix always takes priority
  if (explicitPrefix) {
    return [`${explicitPrefix}${core}`];
  }

  const digits = core.replace(/\D/g, '');
  if (digits.length !== 6) return [];

  // 1. FUND (Supports both A-share exchange ETFs/LOFs and off-exchange A-share mutual funds)
  if (input.assetClass === 'FUND') {
    // Shanghai A-share exchange funds (50xxxx LOF/closed, 51xxxx/52xxxx/53xxxx/56xxxx/58xxxx ETFs)
    if (/^(50|51|52|53|56|58)\d{4}$/.test(digits)) {
      return [`sh${digits}`, `jj${digits}`];
    }
    // Shenzhen A-share exchange funds (15xxxx ETFs, 16xxxx LOFs, 18xxxx closed funds)
    if (/^(15|16|18)\d{4}$/.test(digits)) {
      return [`sz${digits}`, `jj${digits}`];
    }
    // Off-exchange A-share / domestic public mutual funds
    return [`jj${digits}`];
  }

  // 2. BOND (Treasury bonds, Convertible bonds, Corporate bonds, Bond ETFs, Repo, and Public Bond Funds)
  if (input.assetClass === 'BOND') {
    // Shanghai Bond ETFs (e.g. 511010, 511260, 511380, 511090)
    if (/^(51|56)\d{4}$/.test(digits)) {
      return [`sh${digits}`, `jj${digits}`];
    }
    // Shenzhen Bond ETFs / LOFs (e.g. 159650, 159972, 16xxxx)
    if (/^(15|16)\d{4}$/.test(digits)) {
      return [`sz${digits}`, `jj${digits}`];
    }
    // Shanghai Treasury (010/018/019/020), Convertible Bonds (110/113/118), Repo (204), Corp Bonds (13x/18x/19x)
    if (/^(010|018|019|020|110|113|118|204)/.test(digits)) {
      return [`sh${digits}`, `sz${digits}`, `jj${digits}`];
    }
    // Shenzhen Treasury (10xxxx), Corp Bonds (111/112/14x), Convertible Bonds (123/127/128), Repo (1318xx)
    if (/^(10|111|112|123|127|128|1318|14)/.test(digits)) {
      return [`sz${digits}`, `sh${digits}`, `jj${digits}`];
    }
    // Shanghai/Shenzhen 13xxxx corporate bonds
    if (digits.startsWith('13')) {
      return [`sh${digits}`, `sz${digits}`, `jj${digits}`];
    }
    // Beijing Stock Exchange bonds (81xxxx, 40xxxx)
    if (/^(81|40)/.test(digits)) {
      return [`bj${digits}`, `sh${digits}`, `sz${digits}`];
    }
    // Off-exchange pure bond / short-term bond mutual funds (e.g. 006662, 000191)
    return [`jj${digits}`, `sh${digits}`, `sz${digits}`];
  }

  // 3. STOCK / A-Share ETF
  if (input.market === 'CN') {
    if (digits.startsWith('6') || digits.startsWith('5')) {
      return [`sh${digits}`];
    }
    if (digits.startsWith('4') || digits.startsWith('8') || digits.startsWith('92')) {
      return [`bj${digits}`];
    }
    return [`sz${digits}`];
  }

  return [];
}

/**
 * Builds an exhaustive ordered candidate list for interactive source discovery,
 * allowing users to see and choose among all matching sources when the same code exists across SH/SZ/BJ/JJ.
 */
export function buildTencentLookupCandidates(input: {
  assetClass: AssetClass;
  market: MarketCode;
  symbol: string;
}): string[] {
  const primary = buildTencentQueryCandidates({
    assetClass: input.assetClass,
    market: input.market,
    symbol: input.symbol,
  });
  if (input.market !== 'CN') return primary;

  const { core } = normalizeSymbolInput(input.symbol);
  const digits = core.replace(/\D/g, '');
  if (digits.length !== 6) return primary;

  const result = [...primary];
  for (const prefix of ['sh', 'sz', 'bj', 'jj'] as const) {
    const key = `${prefix}${digits}`;
    if (!result.includes(key)) {
      result.push(key);
    }
  }
  return result;
}

/**
 * Returns the primary Tencent Finance query key for an asset (backward-compatible helper).
 */
export function buildTencentQueryKey(
  asset: Pick<InvestmentAsset, 'assetClass' | 'market' | 'symbol'> & {
    quoteKey?: string;
  }
): string | null {
  const candidates = buildTencentQueryCandidates(asset);
  return candidates.length > 0 ? candidates[0] : null;
}

export function resolveQuoteSourceLabel(
  key: string,
  instrumentType: string,
  assetClass: AssetClass
): string {
  if (key.startsWith('jj')) {
    return assetClass === 'BOND'
      ? '天天/腾讯公募债基净值'
      : '天天/腾讯公募基金净值';
  }
  const exch = key.startsWith('sh')
    ? '上交所'
    : key.startsWith('sz')
      ? '深交所'
      : key.startsWith('bj')
        ? '北交所'
        : '';

  if (instrumentType === 'ZS') return `${exch}指数实时行情`;
  if (instrumentType === 'ZQ-KZZ') return `${exch}可转债实时行情`;
  if (instrumentType === 'ZQ-GZ') return `${exch}国债实时行情`;
  if (instrumentType === 'ZQ-NHG') return `${exch}国债逆回购行情`;
  if (instrumentType.startsWith('ZQ')) return `${exch}债券实时行情`;

  if (instrumentType === 'ETF' || instrumentType === 'LOF') {
    if (assetClass === 'BOND') return `${exch}债券${instrumentType}实时行情`;
    if (assetClass === 'FUND') return `${exch}A股基金(${instrumentType})实时行情`;
    return `${exch}${instrumentType}实时行情`;
  }

  if (instrumentType.startsWith('GP')) {
    return `${exch}A股实时行情`;
  }

  if (key.startsWith('hk')) {
    return assetClass === 'BOND'
      ? '港交所债券ETF实时行情'
      : assetClass === 'FUND'
        ? '港交所基金实时行情'
        : '港交所实时行情';
  }
  if (key.startsWith('us')) {
    return assetClass === 'BOND'
      ? '美股债券ETF实时行情'
      : assetClass === 'FUND'
        ? '美股基金实时行情'
        : '美股实时行情';
  }
  if (assetClass === 'BOND') return `${exch || '交易所'}债券实时行情`;
  if (assetClass === 'FUND') return `${exch || 'A股'}场内基金实时行情`;
  return `${exch || '腾讯'}实时行情`;
}

/**
 * Parses Tencent qt.gtimg.cn payload into rich quote details (price, name, code, instrumentType).
 */
export function parseTencentQuotesDetailed(
  rawText: string
): Map<string, ParsedTencentQuoteItem> {
  const map = new Map<string, ParsedTencentQuoteItem>();
  const lines = rawText.split(/\r?\n/);

  for (const line of lines) {
    const m = line.match(/v_([^=]+)="([^"]*)"/);
    if (!m) continue;
    const key = m[1].trim();
    const fields = m[2].split('~');
    if (fields.length < 4) continue;

    let priceStr = '';
    let name = '';
    let code = '';
    let instrumentType = '';

    if (key.startsWith('jj')) {
      // Mutual fund format: code~name~0~0~~unitNav~accNav~dailyChangePct~date~
      code = (fields[0] || '').trim();
      name = (fields[1] || '').trim();
      priceStr = fields[5] || fields[6] || '';
      instrumentType = 'JJ';
    } else {
      // Stock / ETF / Bond format: market~name~code~currentPrice~prevClose~...~fields[61]=type
      name = (fields[1] || '').trim();
      code = (fields[2] || '').trim();
      priceStr = fields[3] || fields[4] || '';
      instrumentType = (fields[61] || '').trim();
    }

    const price = parseFloat(priceStr);
    if (Number.isFinite(price) && price > 0) {
      map.set(key, {
        key,
        name,
        code,
        price: roundTo(price, 4),
        instrumentType,
      });
    }
  }
  return map;
}

/**
 * Backward-compatible simple price map parser.
 */
export function parseTencentQuotesText(rawText: string): Map<string, number> {
  const detailed = parseTencentQuotesDetailed(rawText);
  const simple = new Map<string, number>();
  for (const [k, v] of detailed.entries()) {
    simple.set(k, v.price);
  }
  return simple;
}

function isCandidateAcceptableForClass(
  item: ParsedTencentQuoteItem,
  assetClass: AssetClass,
  hasExplicitPrefix: boolean
): boolean {
  if (hasExplicitPrefix) return true;
  if (assetClass === 'BOND' && !item.key.startsWith('jj')) {
    // Prevent 6-digit off-exchange bond fund codes (e.g. 000191 / 000662) from matching A-share indices (ZS) or equities (GP)
    if (
      item.instrumentType === 'ZS' ||
      item.instrumentType.startsWith('GP')
    ) {
      return false;
    }
  }
  if (assetClass === 'FUND' && !item.key.startsWith('jj')) {
    if (item.instrumentType === 'ZS' || item.instrumentType.startsWith('GP')) {
      return false;
    }
  }
  return true;
}

export function containsGarbledChars(text: string): boolean {
  return text.includes('\uFFFD');
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64
    .replace(/^data:[^;]*;base64,/i, '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (!cleaned) return new Uint8Array(0);
  const padLen = cleaned.length % 4;
  const padded = padLen === 0 ? cleaned : cleaned + '='.repeat(4 - padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extractCharsetFromContentType(
  contentType?: string | null
): string | null {
  if (!contentType) return null;
  const m = contentType.match(/charset\s*=\s*["']?([^"';\s]+)/i);
  return m ? m[1].trim().toLowerCase() : null;
}

function extractCharsetFromHeaders(
  headers?: Record<string, string>
): string | null {
  if (!headers) return null;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'content-type' && typeof v === 'string') {
      return extractCharsetFromContentType(v);
    }
  }
  return null;
}

export function decodeResponseBytes(
  bytes: Uint8Array,
  preferredEncoding: 'utf-8' | 'gbk' = 'utf-8',
  contentTypeCharset?: string | null
): string {
  const normalizedHeader = contentTypeCharset?.trim().toLowerCase() ?? '';
  const candidates: string[] = [];

  if (
    normalizedHeader === 'gbk' ||
    normalizedHeader === 'gb2312' ||
    normalizedHeader === 'gb18030' ||
    normalizedHeader === 'x-gbk'
  ) {
    candidates.push('gb18030', 'gbk', 'utf-8');
  } else if (normalizedHeader === 'utf-8' || normalizedHeader === 'utf8') {
    candidates.push('utf-8', 'gb18030', 'gbk');
  } else if (preferredEncoding === 'gbk') {
    candidates.push('gb18030', 'gbk', 'utf-8');
  } else {
    candidates.push('utf-8', 'gb18030', 'gbk');
  }

  for (const enc of candidates) {
    try {
      return new TextDecoder(enc).decode(bytes);
    } catch {
      // Try next supported TextDecoder encoding
    }
  }
  return new TextDecoder().decode(bytes);
}

export function decodeCapacitorBinaryText(
  data: unknown,
  encoding: 'utf-8' | 'gbk' = 'utf-8',
  headers?: Record<string, string>
): string {
  const headerCharset = extractCharsetFromHeaders(headers);
  if (data instanceof Uint8Array) {
    return decodeResponseBytes(data, encoding, headerCharset);
  }
  if (data instanceof ArrayBuffer) {
    return decodeResponseBytes(new Uint8Array(data), encoding, headerCharset);
  }
  if (typeof data === 'string') {
    // CapacitorHttp on Android/iOS encodes responseType: 'arraybuffer' as Base64 raw bytes,
    // bypassing Android InputStreamReader's hardcoded UTF-8 decoding for GBK responses.
    try {
      const bytes = base64ToUint8Array(data);
      return decodeResponseBytes(bytes, encoding, headerCharset);
    } catch {
      return data;
    }
  }
  return JSON.stringify(data ?? '');
}

async function httpGetText(
  nativeUrl: string,
  webProxyPath: string,
  encoding: 'utf-8' | 'gbk' = 'utf-8'
): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url: nativeUrl,
      responseType: 'arraybuffer',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`网络请求失败 (${res.status})`);
    }
    return decodeCapacitorBinaryText(res.data, encoding, res.headers);
  }
  const resp = await fetch(webProxyPath);
  if (!resp.ok) {
    throw new Error(`网络请求失败 (${resp.status})`);
  }
  const buf = await resp.arrayBuffer();
  const headerCharset = extractCharsetFromContentType(
    resp.headers.get('content-type')
  );
  return decodeResponseBytes(new Uint8Array(buf), encoding, headerCharset);
}

async function httpGetJson<T>(
  nativeUrl: string,
  webProxyPath: string
): Promise<T> {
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
    throw new Error(`网络请求失败 (${resp.status})`);
  }
  return (await resp.json()) as T;
}

/**
 * Interactive multi-source lookup: queries all plausible sources for a symbol (e.g., SH/SZ/BJ/JJ for 6-digit CN codes)
 * and returns every valid match ordered by relevance so the user can choose the exact source on duplicate codes.
 */
export async function lookupSymbolLiveQuoteCandidates(input: {
  assetClass: AssetClass;
  market: MarketCode;
  symbol: string;
}): Promise<SingleSymbolQuoteLookup[]> {
  const candidates = buildTencentLookupCandidates(input);
  if (candidates.length === 0) return [];

  const { explicitPrefix } = normalizeSymbolInput(input.symbol);
  const rawText = await httpGetText(
    `https://qt.gtimg.cn/q=${candidates.join(',')}`,
    `/api-quote/tencent/q=${candidates.join(',')}`,
    'gbk'
  );
  const parsedMap = parseTencentQuotesDetailed(rawText);

  const recommendedList: SingleSymbolQuoteLookup[] = [];
  const otherList: SingleSymbolQuoteLookup[] = [];

  for (const cand of candidates) {
    const item = parsedMap.get(cand);
    if (!item || item.price <= 0) continue;
    const isRecommended = explicitPrefix
      ? cand.startsWith(explicitPrefix)
      : isCandidateAcceptableForClass(item, input.assetClass, false);
    const entry: SingleSymbolQuoteLookup = {
      matchedKey: cand,
      symbol: item.code || input.symbol.trim().toUpperCase(),
      name: item.name,
      price: item.price,
      sourceLabel: resolveQuoteSourceLabel(
        cand,
        item.instrumentType,
        input.assetClass
      ),
      instrumentType: item.instrumentType,
      marketTag: resolveQuoteMarketTag(cand),
      recommended: isRecommended,
    };
    if (isRecommended) {
      recommendedList.push(entry);
    } else {
      otherList.push(entry);
    }
  }

  return [...recommendedList, ...otherList];
}

/**
 * Interactive real-time lookup when user enters a Bond, A-share Fund, or Stock code in the form.
 */
export async function lookupSingleSymbolLiveQuote(input: {
  assetClass: AssetClass;
  market: MarketCode;
  symbol: string;
}): Promise<SingleSymbolQuoteLookup | null> {
  const candidates = buildTencentQueryCandidates(input);
  if (candidates.length === 0) return null;

  const { explicitPrefix } = normalizeSymbolInput(input.symbol);
  const rawText = await httpGetText(
    `https://qt.gtimg.cn/q=${candidates.join(',')}`,
    `/api-quote/tencent/q=${candidates.join(',')}`,
    'gbk'
  );
  const parsedMap = parseTencentQuotesDetailed(rawText);

  for (const cand of candidates) {
    const item = parsedMap.get(cand);
    if (!item) continue;
    if (!isCandidateAcceptableForClass(item, input.assetClass, Boolean(explicitPrefix))) {
      continue;
    }
    return {
      matchedKey: cand,
      symbol: item.code || input.symbol.trim().toUpperCase(),
      name: item.name,
      price: item.price,
      sourceLabel: resolveQuoteSourceLabel(
        cand,
        item.instrumentType,
        input.assetClass
      ),
      instrumentType: item.instrumentType,
      marketTag: resolveQuoteMarketTag(cand),
      recommended: true,
    };
  }
  return null;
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
 * Fetches live quotes for all eligible stocks, ETFs, A-share & off-exchange funds, bonds, and domestic gold (CNY/g).
 */
export async function fetchLivePortfolioQuotes(
  assets: InvestmentAsset[]
): Promise<LiveQuotesBatchResponse> {
  const assetCandidates = new Map<
    string,
    { asset: InvestmentAsset; candidates: string[]; hasExplicit: boolean }
  >();
  const allKeysSet = new Set<string>();
  const failedNames: string[] = [];

  for (const asset of assets) {
    if (
      asset.assetClass === 'GOLD_PAPER' ||
      asset.assetClass === 'GOLD_PHYSICAL' ||
      asset.assetClass === 'CASH'
    ) {
      continue;
    }
    const candidates = buildTencentQueryCandidates(asset);
    if (candidates.length === 0) {
      if (asset.symbol.trim()) {
        failedNames.push(`${asset.name}(代码格式未识别)`);
      }
      continue;
    }
    const { explicitPrefix } = normalizeSymbolInput(asset.symbol);
    const hasPinnedKey = isQuoteKeyConsistentWithSymbol(
      asset.quoteKey,
      asset.symbol,
      asset.market
    );
    assetCandidates.set(asset.id, {
      asset,
      candidates,
      hasExplicit: Boolean(explicitPrefix) || hasPinnedKey,
    });
    for (const k of candidates) allKeysSet.add(k);
  }

  const queryKeys = Array.from(allKeysSet);
  const [goldSpotPriceCny, detailedMap] = await Promise.all([
    fetchChinaGoldSpotPriceCny(),
    queryKeys.length > 0
      ? httpGetText(
          `https://qt.gtimg.cn/q=${queryKeys.join(',')}`,
          `/api-quote/tencent/q=${queryKeys.join(',')}`,
          'gbk'
        )
          .then(parseTencentQuotesDetailed)
          .catch(() => new Map<string, ParsedTencentQuoteItem>())
      : Promise.resolve(new Map<string, ParsedTencentQuoteItem>()),
  ]);

  const assetQuotes: LiveQuoteResult[] = [];
  for (const { asset, candidates, hasExplicit } of assetCandidates.values()) {
    let matched: ParsedTencentQuoteItem | null = null;
    for (const cand of candidates) {
      const item = detailedMap.get(cand);
      if (
        item &&
        isCandidateAcceptableForClass(item, asset.assetClass, hasExplicit)
      ) {
        matched = item;
        break;
      }
    }
    if (matched && matched.price > 0) {
      assetQuotes.push({
        assetId: asset.id,
        price: matched.price,
        name: matched.name,
        matchedKey: matched.key,
        sourceLabel: resolveQuoteSourceLabel(
          matched.key,
          matched.instrumentType,
          asset.assetClass
        ),
      });
    } else {
      failedNames.push(asset.name);
    }
  }

  return {
    goldSpotPriceCny,
    assetQuotes,
    failedNames,
  };
}

/**
 * Parses Bank of China (中国银行外汇牌价) HTML table into SGD / HKD / USD selling rates (现汇卖出价 / 售汇价).
 * BOC quotes per 100 units of foreign currency -> divided by 100 for 1 Foreign = X CNY.
 */
export function parseBocWhpjSellingRates(
  html: string,
  fetchedAt = new Date().toISOString()
): Partial<Record<ForeignCurrencyCode, LiveFxSellingRate>> {
  const result: Partial<Record<ForeignCurrencyCode, LiveFxSellingRate>> = {};
  const nameToCode: Record<string, ForeignCurrencyCode> = {
    新加坡元: 'SGD',
    港币: 'HKD',
    美元: 'USD',
  };

  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  for (const row of rows) {
    const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) ?? []).map(
      (c) =>
        c
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/gi, ' ')
          .trim()
    );
    if (cells.length < 6) continue;
    const code = nameToCode[cells[0]];
    if (!code || result[code]) continue;

    // BOC columns: [0:货币名称, 1:现汇买入价, 2:现钞买入价, 3:现汇卖出价(售汇价), 4:现钞卖出价, 5:中行折算价, 6:发布时间]
    const rawSelling = parseFloat(cells[3]) || parseFloat(cells[4]);
    const rawBuying = parseFloat(cells[1]) || parseFloat(cells[2]);
    if (!Number.isFinite(rawSelling) || rawSelling <= 0) continue;

    result[code] = {
      currency: code,
      sellingRateCny: roundTo(rawSelling / 100, 4),
      buyingRateCny:
        Number.isFinite(rawBuying) && rawBuying > 0
          ? roundTo(rawBuying / 100, 4)
          : roundTo(rawSelling / 100, 4),
      sourceBank: '中国银行售汇牌价(现汇卖出)',
      publishedAt: cells[6] || '',
      fetchedAt,
    };
  }

  return result;
}

/**
 * Parses China Merchants Bank (招商银行外汇牌价 JSON) into SGD / HKD / USD selling rates (rthOfr 现汇卖出价 / 售汇价).
 */
export function parseCmbFxSellingRates(
  payload: unknown,
  fetchedAt = new Date().toISOString()
): Partial<Record<ForeignCurrencyCode, LiveFxSellingRate>> {
  const result: Partial<Record<ForeignCurrencyCode, LiveFxSellingRate>> = {};
  const body = (payload as { body?: Record<string, unknown>[] })?.body;
  if (!Array.isArray(body)) return result;

  const nameToCode: Record<string, ForeignCurrencyCode> = {
    新加坡元: 'SGD',
    港币: 'HKD',
    美元: 'USD',
  };

  for (const item of body) {
    const name = String(item.ccyNbr ?? '').trim();
    const code = nameToCode[name];
    if (!code || result[code]) continue;

    const rawSelling =
      parseFloat(String(item.rthOfr ?? '')) ||
      parseFloat(String(item.rtcOfr ?? ''));
    const rawBuying =
      parseFloat(String(item.rthBid ?? '')) ||
      parseFloat(String(item.rtcBid ?? ''));
    if (!Number.isFinite(rawSelling) || rawSelling <= 0) continue;

    const ratDat = String(item.ratDat ?? '').trim();
    const ratTim = String(item.ratTim ?? '').trim();
    result[code] = {
      currency: code,
      sellingRateCny: roundTo(rawSelling / 100, 4),
      buyingRateCny:
        Number.isFinite(rawBuying) && rawBuying > 0
          ? roundTo(rawBuying / 100, 4)
          : roundTo(rawSelling / 100, 4),
      sourceBank: '招商银行售汇牌价(现汇卖出)',
      publishedAt: `${ratDat} ${ratTim}`.trim(),
      fetchedAt,
    };
  }

  return result;
}

/**
 * Fetches live bank FX selling rates (售汇价 / 现汇卖出价) for SGD, HKD, and USD.
 * Uses Bank of China (中国银行) as primary benchmark and China Merchants Bank (招商银行) JSON API as automatic fallback.
 */
export async function fetchLiveBankFxSellingRates(): Promise<
  Record<ForeignCurrencyCode, LiveFxSellingRate>
> {
  const nowIso = new Date().toISOString();
  let merged: Partial<Record<ForeignCurrencyCode, LiveFxSellingRate>> = {};

  try {
    const bocHtml = await httpGetText(
      'https://www.boc.cn/sourcedb/whpj/index.html',
      '/api-fx/boc/sourcedb/whpj/index.html',
      'utf-8'
    );
    merged = { ...parseBocWhpjSellingRates(bocHtml, nowIso) };
  } catch {
    // Fallback to CMB JSON API below
  }

  if (!merged.SGD || !merged.HKD || !merged.USD) {
    try {
      const cmbJson = await httpGetJson<unknown>(
        'https://fx.cmbchina.com/api/v1/fx/rate',
        '/api-fx/cmb/api/v1/fx/rate'
      );
      const cmbParsed = parseCmbFxSellingRates(cmbJson, nowIso);
      merged = {
        SGD: merged.SGD ?? cmbParsed.SGD,
        HKD: merged.HKD ?? cmbParsed.HKD,
        USD: merged.USD ?? cmbParsed.USD,
      };
    } catch {
      // Handled by completeness check below
    }
  }

  if (!merged.SGD || !merged.HKD || !merged.USD) {
    throw new Error('实时售汇牌价获取失败，请检查网络连接后重试');
  }

  return {
    SGD: merged.SGD,
    HKD: merged.HKD,
    USD: merged.USD,
  };
}
