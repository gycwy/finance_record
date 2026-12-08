import * as XLSX from 'xlsx';
import { DEFAULT_OFFLINE_RATES } from '../constants/presets';
import { getDb } from '../db/sqliteAdapter';
import type {
  BillImportSource,
  TransactionRecord,
  TransactionRefundItem,
  TransactionType,
} from '../types/finance';
import { fromMinor, generateId, roundTo, toMinor } from '../utils/format';
import { listAllTransactions } from './ledgerService';

export type BillPlatform = 'WECHAT' | 'ALIPAY';

export interface ParsedBillRefund {
  refundDate: string; // YYYY-MM-DD
  refundTimestamp: string;
  amountMinor: number;
  externalOrderId: string;
  merchantOrderId: string;
  counterparty: string;
  item: string;
  note: string;
  inferredFromStatus?: boolean;
}

export interface ParsedBillItem {
  tempId: string;
  platform: BillPlatform;
  txDate: string; // YYYY-MM-DD
  txTimestamp: string;
  txType: TransactionType;
  amountMinor: number;
  categoryId: string;
  quickTag: string;
  accountId: string;
  isSettled: boolean;
  inBudget: boolean;
  note: string;
  externalOrderId: string;
  merchantOrderId: string;
  counterparty: string;
  rawItem: string;
  rawPaymentMethod: string;
  rawStatus: string;
  refunds: ParsedBillRefund[];
  refundedAmountMinor: number;
  isDuplicate: boolean;
}

export interface PendingDbRefundAttachment {
  targetTxId: string;
  targetTxDate: string;
  targetQuickTag: string;
  targetAmountMinor: number;
  refund: ParsedBillRefund;
  replacesInferredRefundId?: string;
}

export interface BillParsePreview {
  platform: BillPlatform;
  fileName: string;
  dateRange: { start: string; end: string } | null;
  items: ParsedBillItem[];
  dbRefundAttachments: PendingDbRefundAttachment[];
  summary: {
    expenseCount: number;
    expenseGrossCny: number;
    expenseNetCny: number;
    incomeCount: number;
    incomeTotalCny: number;
    linkedRefundCount: number;
    linkedRefundTotalCny: number;
    attachedToExistingCount: number;
    standaloneRefundCount: number;
    standaloneRefundTotalCny: number;
    transferCount: number;
    duplicateCount: number;
    skippedCount: number;
  };
}

export interface BillImportOptions {
  includeTransfers?: boolean;
  incomeDeductsBudget?: boolean;
}

export interface BillCommitResult {
  platform: BillPlatform;
  insertedCount: number;
  insertedExpenseCount: number;
  insertedIncomeCount: number;
  insertedStandaloneRefundCount: number;
  insertedTransferCount: number;
  linkedInFileRefundCount: number;
  attachedToExistingCount: number;
  skippedDuplicateCount: number;
  latestYearMonth: string | null;
  details: string;
}

export type BillFileLike = {
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

const BILL_KEYWORD_REGEX =
  /(交易时间|交易创建时间|交易对方|商品说明|交易类型|收\/支|金额|微信支付|支付宝)/;

/**
 * Decodes WeChat (usually UTF-8 BOM) and Alipay (officially GB18030/GBK) CSV byte buffers reliably.
 */
export function decodeBillCsvBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';

  // Explicit UTF-8 BOM
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }

  let utf8Text: string | null = null;
  try {
    utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    utf8Text = null;
  }

  if (utf8Text && BILL_KEYWORD_REGEX.test(utf8Text)) {
    return utf8Text;
  }

  for (const enc of ['gb18030', 'gbk'] as const) {
    try {
      const gbkText = new TextDecoder(enc).decode(bytes);
      if (BILL_KEYWORD_REGEX.test(gbkText)) {
        return gbkText;
      }
      if (!utf8Text) return gbkText;
    } catch {
      // Fallback to next supported decoder
    }
  }

  return utf8Text ?? new TextDecoder().decode(bytes);
}

/**
 * RFC 4180 CSV parser preserving commas inside quoted cells and handling CRLF/LF cleanly.
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function isBinarySpreadsheetBytes(bytes: Uint8Array, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return true;
  // ZIP / XLSX header: PK\x03\x04
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return true;
  }
  // Legacy XLS OLE2 header: D0 CF 11 E0
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return true;
  }
  return false;
}

export async function readBillTableRows(file: BillFileLike): Promise<unknown[][]> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (isBinarySpreadsheetBytes(bytes, file.name)) {
    const wb = XLSX.read(buffer, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    if (!firstSheet) return [];
    return XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
      header: 1,
      defval: '',
      raw: true,
    });
  }
  const text = decodeBillCsvBytes(bytes);
  return parseCsvRows(text);
}

interface DetectedBillLayout {
  platform: BillPlatform;
  variant: 'WECHAT' | 'ALIPAY_APP' | 'ALIPAY_CLASSIC';
  headerRowIndex: number;
  cols: {
    time: number;
    payTime: number;
    category: number;
    counterparty: number;
    item: number;
    direction: number;
    amount: number;
    paymentMethod: number;
    status: number;
    orderId: number;
    merchantOrderId: number;
    refundColumn: number;
    note: number;
    fundStatus: number;
  };
}

function cleanHeaderCell(val: unknown): string {
  return String(val ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\s+/g, '')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .trim();
}

export function detectBillLayout(rows: unknown[][]): DetectedBillLayout | null {
  const maxScan = Math.min(rows.length, 60);
  let preambleHint: BillPlatform | null = null;

  for (let i = 0; i < maxScan; i++) {
    const row = rows[i] ?? [];
    const cleaned = row.map(cleanHeaderCell);
    const joined = cleaned.join('|');

    if (!preambleHint) {
      if (joined.includes('微信支付')) preambleHint = 'WECHAT';
      else if (joined.includes('支付宝')) preambleHint = 'ALIPAY';
    }

    const findCol = (predicates: ((h: string) => boolean)[]): number => {
      for (const pred of predicates) {
        const idx = cleaned.findIndex(pred);
        if (idx >= 0) return idx;
      }
      return -1;
    };

    // 1. Classic Alipay Web CSV
    const hasClassicTradeNo = cleaned.some((h) => h === '交易号');
    const hasClassicCreated = cleaned.some(
      (h) => h === '交易创建时间' || h === '付款时间'
    );
    if (hasClassicTradeNo && hasClassicCreated) {
      return {
        platform: 'ALIPAY',
        variant: 'ALIPAY_CLASSIC',
        headerRowIndex: i,
        cols: {
          time: findCol([(h) => h === '付款时间', (h) => h === '交易创建时间']),
          payTime: findCol([(h) => h === '交易创建时间']),
          category: findCol([(h) => h === '类型', (h) => h === '交易分类']),
          counterparty: findCol([(h) => h === '交易对方']),
          item: findCol([(h) => h === '商品名称', (h) => h === '商品说明']),
          direction: findCol([(h) => h === '收/支']),
          amount: findCol([(h) => h.startsWith('金额')]),
          paymentMethod: findCol([(h) => h.includes('付款方式'), (h) => h === '支付方式']),
          status: findCol([(h) => h === '交易状态']),
          orderId: findCol([(h) => h === '交易号']),
          merchantOrderId: findCol([(h) => h === '商家订单号', (h) => h === '商户单号']),
          refundColumn: findCol([(h) => h.startsWith('成功退款')]),
          note: findCol([(h) => h === '备注']),
          fundStatus: findCol([(h) => h === '资金状态']),
        },
      };
    }

    // 2. Modern WeChat Pay / Alipay App CSV or XLSX
    const timeCol = findCol([(h) => h === '交易时间']);
    const amountCol = findCol([(h) => h === '金额(元)', (h) => h === '金额']);
    const dirCol = findCol([(h) => h === '收/支']);
    if (timeCol >= 0 && amountCol >= 0 && dirCol >= 0) {
      const hasAlipayMarkers =
        cleaned.some(
          (h) =>
            h === '交易分类' ||
            h === '收/付款方式' ||
            h === '交易订单号' ||
            h === '商品说明' ||
            h === '对方账号'
        ) || preambleHint === 'ALIPAY';

      const hasWechatMarkers =
        cleaned.some(
          (h) =>
            h === '交易类型' ||
            h === '支付方式' ||
            h === '交易单号' ||
            h === '商户单号' ||
            h === '当前状态'
        ) || preambleHint === 'WECHAT';

      if (hasAlipayMarkers && !cleaned.includes('交易单号') && !cleaned.includes('支付方式')) {
        return {
          platform: 'ALIPAY',
          variant: 'ALIPAY_APP',
          headerRowIndex: i,
          cols: {
            time: timeCol,
            payTime: -1,
            category: findCol([(h) => h === '交易分类', (h) => h === '交易类型']),
            counterparty: findCol([(h) => h === '交易对方']),
            item: findCol([(h) => h === '商品说明', (h) => h === '商品', (h) => h === '商品名称']),
            direction: dirCol,
            amount: amountCol,
            paymentMethod: findCol([(h) => h === '收/付款方式', (h) => h === '支付方式']),
            status: findCol([(h) => h === '交易状态', (h) => h === '当前状态']),
            orderId: findCol([(h) => h === '交易订单号', (h) => h === '交易单号']),
            merchantOrderId: findCol([(h) => h === '商家订单号', (h) => h === '商户单号']),
            refundColumn: findCol([(h) => h.startsWith('成功退款')]),
            note: findCol([(h) => h === '备注']),
            fundStatus: findCol([(h) => h === '资金状态']),
          },
        };
      }

      if (hasWechatMarkers) {
        return {
          platform: 'WECHAT',
          variant: 'WECHAT',
          headerRowIndex: i,
          cols: {
            time: timeCol,
            payTime: -1,
            category: findCol([(h) => h === '交易类型', (h) => h === '交易分类']),
            counterparty: findCol([(h) => h === '交易对方']),
            item: findCol([(h) => h === '商品', (h) => h === '商品说明']),
            direction: dirCol,
            amount: amountCol,
            paymentMethod: findCol([(h) => h === '支付方式', (h) => h === '收/付款方式']),
            status: findCol([(h) => h === '当前状态', (h) => h === '交易状态']),
            orderId: findCol([(h) => h === '交易单号', (h) => h === '交易订单号']),
            merchantOrderId: findCol([(h) => h === '商户单号', (h) => h === '商家订单号']),
            refundColumn: -1,
            note: findCol([(h) => h === '备注']),
            fundStatus: -1,
          },
        };
      }
    }
  }

  return null;
}

function cleanCell(val: unknown): string {
  const s = String(val ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\t+/g, '')
    .trim();
  if (s === '/' || s === '--') return '';
  return s;
}

function normalizeOrderId(val: unknown): string {
  const s = cleanCell(val).replace(/\s+/g, '');
  if (!s || s === '/' || s === '-' || s.toLowerCase() === 'null') return '';
  return s;
}

function parseBillTimestamp(
  raw: unknown
): { dateIso: string; timestamp: string } | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    // Excel serial date (days since 1899-12-30)
    const totalSeconds = Math.round((raw - 25569) * 86400);
    const dt = new Date(totalSeconds * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    const hh = String(dt.getUTCHours()).padStart(2, '0');
    const mm = String(dt.getUTCMinutes()).padStart(2, '0');
    const ss = String(dt.getUTCSeconds()).padStart(2, '0');
    const dateIso = `${y}-${m}-${d}`;
    return { dateIso, timestamp: `${dateIso} ${hh}:${mm}:${ss}` };
  }

  const s = cleanCell(raw);
  if (!s) return null;
  const m = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (!m) return null;
  const y = m[1];
  const mo = m[2].padStart(2, '0');
  const d = m[3].padStart(2, '0');
  const hh = (m[4] ?? '00').padStart(2, '0');
  const mm = (m[5] ?? '00').padStart(2, '0');
  const ss = (m[6] ?? '00').padStart(2, '0');
  const dateIso = `${y}-${mo}-${d}`;
  return { dateIso, timestamp: `${dateIso} ${hh}:${mm}:${ss}` };
}

function parseBillAmountMinor(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return toMinor(Math.abs(raw));
  }
  const s = String(raw ?? '')
    .replace(/[¥￥元,\s]/g, '')
    .trim();
  if (!s) return 0;
  const n = parseFloat(s);
  if (!Number.isFinite(n) || n === 0) return 0;
  return toMinor(Math.abs(n));
}

function mapBillPaymentMethodToAccountId(
  method: string,
  platform: BillPlatform
): string {
  const m = method.trim().toLowerCase();
  if (m.includes('花呗') || m.includes('信用购') || m.includes('白条')) {
    return 'huabei';
  }
  if (m.includes('中行') || m.includes('中国银行')) {
    return 'boc_cc';
  }
  if (m.includes('uob')) return 'uob';
  if (m.includes('hsbc')) return 'hsbc';
  if (m.includes('农行') || m.includes('农业银行')) return 'abc_cn';
  if (m.includes('工行') || m.includes('工商银行')) return 'icbc_cn';
  if (m.includes('零钱')) return 'wechat_lqt';
  if (m.includes('余额宝') || m.includes('账户余额') || m.includes('支付宝')) {
    return 'alipay_yeb';
  }
  return platform === 'WECHAT' ? 'wechat_lqt' : 'alipay_yeb';
}

function classifyBillExpenseCategory(input: {
  rawCategory: string;
  counterparty: string;
  item: string;
}): { categoryId: string; txType: 'EXPENSE' | 'FIXED_LARGE'; inBudget: boolean } {
  const combined = `${input.rawCategory} ${input.counterparty} ${input.item}`;
  const lower = combined.toLowerCase();

  if (/(房租|租金|学费|住宿费)/.test(combined)) {
    return { categoryId: 'fixed', txType: 'FIXED_LARGE', inBudget: false };
  }
  if (
    /(餐饮|美食|美团外卖|饿了么|瑞幸|luckin|星巴克|starbucks|麦当劳|肯德基|汉堡|霸王茶姬|蜜雪|茶百道|喜茶|奈雪|咖啡|奶茶|饮料|餐厅|饭店|面馆|米粉|拉面|烧烤|火锅|烤肉|寿司|日料|食堂|早餐|午餐|晚餐|外卖|小吃|蛋糕|面包|烘焙)/.test(
      lower
    )
  ) {
    return { categoryId: 'food', txType: 'EXPENSE', inBudget: true };
  }
  if (
    /(超市|生鲜|盒马|山姆|sam|叮咚|朴朴|永辉|沃尔玛|大润发|物美|华润万家|便利店|罗森|全家|7-?11|美宜佳|买菜|蔬菜|水果|零食|赵一鸣|好想来|胖东来|donki)/.test(
      lower
    )
  ) {
    return { categoryId: 'grocery', txType: 'EXPENSE', inBudget: true };
  }
  if (
    /(服饰|装扮|日用百货|数码|电器|家居|家装|美容|美发|母婴|淘宝|天猫|拼多多|京东|唯品会|得物|抖音|小红书|闲鱼|shopee|amazon|苹果|apple|华为|小米|买鞋|衣服|耳机|充电器|键盘|鼠标|网购)/.test(
      lower
    )
  ) {
    return { categoryId: 'shopping', txType: 'EXPENSE', inBudget: true };
  }
  if (
    /(交通|出行|酒店|旅游|爱车|养车|滴滴|高德|打车|网约车|出租车|哈啰|青桔|美团单车|共享单车|地铁|公交|通卡|羊城通|一卡通|12306|铁路|高铁|火车|机票|航空|携程|飞猪|去哪儿|加油|中石化|中石油|停车|高速|etc)/.test(
      lower
    )
  ) {
    return { categoryId: 'transport', txType: 'EXPENSE', inBudget: true };
  }
  if (
    /(文化休闲|运动户外|游戏|steam|腾讯游戏|网易游戏|米哈游|无畏契约|三角洲|永劫无间|小黑盒|电影|猫眼|淘票票|ktv|网吧|健身|羽毛球|球馆|会员|爱奇艺|腾讯视频|优酷|bilibili|b站|网易云|qq音乐|spotify|chatgpt|openai|加速器)/.test(
      lower
    )
  ) {
    return { categoryId: 'entertainment', txType: 'EXPENSE', inBudget: true };
  }
  return { categoryId: 'life', txType: 'EXPENSE', inBudget: true };
}

function buildQuickTag(
  counterparty: string,
  item: string,
  rawCategory: string,
  fallback: string
): string {
  const cleanCp = counterparty
    .replace(/平台商户$/, '')
    .replace(/商户$/, '')
    .trim();
  const cleanItem = item
    .replace(/^退款[-—:：\s]*/, '')
    .replace(/订单编号[:：]?\s*[A-Za-z0-9-]+/g, '')
    .trim();

  const genericMerchant = /^(拼多多|淘宝|天猫|京东|美团|饿了么|抖音|微信红包|转账|支付宝)$/.test(
    cleanCp
  );

  if (genericMerchant && cleanItem && cleanItem !== cleanCp) {
    const shortItem =
      cleanItem.length > 16 ? `${cleanItem.slice(0, 16)}…` : cleanItem;
    return `${cleanCp} · ${shortItem}`;
  }
  if (cleanCp) {
    return cleanCp.length > 22 ? `${cleanCp.slice(0, 22)}…` : cleanCp;
  }
  if (cleanItem) {
    return cleanItem.length > 22 ? `${cleanItem.slice(0, 22)}…` : cleanItem;
  }
  if (rawCategory) return rawCategory;
  return fallback;
}

function extractStatusRefundMinor(
  status: string,
  originalAmountMinor: number,
  explicitRefundColMinor: number
): { refundMinor: number; note: string } | null {
  if (explicitRefundColMinor > 0) {
    return {
      refundMinor: Math.min(originalAmountMinor, explicitRefundColMinor),
      note:
        explicitRefundColMinor >= originalAmountMinor
          ? '账单状态: 已全额退款'
          : '账单状态: 已部分退款',
    };
  }
  const s = status.trim();
  if (!s) return null;

  // e.g. WeChat "已退款(￥20.00)" or "已退款（¥35.5）"
  const partialMatch = s.match(
    /(?:已退款|部分退款)\s*[（(]\s*[¥￥]?\s*([0-9]+(?:\.[0-9]+)?)\s*[)）]/
  );
  if (partialMatch) {
    const val = parseFloat(partialMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return {
        refundMinor: Math.min(originalAmountMinor, toMinor(val)),
        note: `账单状态: ${s}`,
      };
    }
  }

  if (/(已全额退款|对方已退还|已全额退还)/.test(s)) {
    return {
      refundMinor: originalAmountMinor,
      note: `账单状态: ${s}`,
    };
  }

  return null;
}

function isNeutralTransferRow(
  rawCategory: string,
  item: string,
  counterparty: string
): boolean {
  const combined = `${rawCategory} ${counterparty} ${item}`;
  return /(零钱通转入|零钱通转出|余额宝转入|余额宝转出|零钱充值|零钱提现|账户余额充值|余额提现|信用卡还款|花呗还款|白条还款|亲情卡还款|亲属卡还款|基金买入|基金申购|基金赎回|买入理财|理财转入|理财转出|蚂蚁财富|理财通|账户互转|内部转账)/.test(
    combined
  );
}

function isRefundRow(input: {
  platform: BillPlatform;
  direction: string;
  rawCategory: string;
  item: string;
  status: string;
  fundStatus: string;
}): boolean {
  // Original expense rows can have status "已全额退款" / "已退款(¥20)" while direction === '支出'.
  // Never treat a '支出' row as a refund row.
  if (input.direction === '支出') return false;

  const cat = input.rawCategory;
  const item = input.item;
  const status = input.status;

  if (cat.includes('退款') || cat.includes('退还')) return true;
  if (status.includes('退款成功') || status === '已退款') return true;
  if (
    item.startsWith('退款-') ||
    item.startsWith('退款—') ||
    item.startsWith('退款:') ||
    item.startsWith('退款：')
  ) {
    return true;
  }
  if (
    input.platform === 'WECHAT' &&
    (status.includes('退款') || status.includes('已退还'))
  ) {
    return true;
  }
  if (input.fundStatus.includes('资金转移') && item.includes('退款')) {
    return true;
  }
  return false;
}

function normalizeMatchText(s: string): string {
  return s
    .replace(/^退款[-—:：\s]*/i, '')
    .replace(/[-—:：\s]*退款$/i, '')
    .replace(/[\s\-—:：()（）【】[\]·.,，。/]+/g, '')
    .toLowerCase();
}

function extractOrderTokens(text: string): string[] {
  const matches = text.match(/[A-Za-z0-9]{10,}/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

function dateDiffDays(earlierIso: string, laterIso: string): number {
  const d1 = Date.parse(`${earlierIso}T00:00:00Z`);
  const d2 = Date.parse(`${laterIso}T00:00:00Z`);
  if (!Number.isFinite(d1) || !Number.isFinite(d2)) return 9999;
  return Math.round((d2 - d1) / 86400000);
}

interface MatchableExpense {
  id: string;
  platform: BillImportSource;
  txDate: string;
  amountMinor: number;
  refundedAmountMinor: number;
  externalOrderId: string;
  merchantOrderId: string;
  counterparty: string;
  itemText: string;
  rawStatus: string;
  hasRefundStatusHint: boolean;
  inferredRefundMinor: number;
}

function scoreRefundMatch(
  refund: ParsedBillRefund,
  refundPlatform: BillPlatform,
  exp: MatchableExpense
): number {
  if (exp.platform && exp.platform !== refundPlatform) return -1;

  // Allow -1 day tolerance for midnight / timezone rounding, up to 120 days later
  const diffDays = dateDiffDays(exp.txDate, refund.refundDate);
  if (diffDays < -1 || diffDays > 120) return -1;

  const remaining = exp.amountMinor - exp.refundedAmountMinor;
  // Allow upgrading an existing inferred refund on the same expense
  const effectiveRemaining = remaining + exp.inferredRefundMinor;
  if (effectiveRemaining + 1 < refund.amountMinor) return -1;

  const rExt = refund.externalOrderId.toLowerCase();
  const rMer = refund.merchantOrderId.toLowerCase();
  const eExt = exp.externalOrderId.toLowerCase();
  const eMer = exp.merchantOrderId.toLowerCase();

  // Tier 1: Direct Order ID / Merchant Order ID link (Alipay `{orderNo}_refund` or shared merchantOrderId)
  if (rExt && eExt && (rExt.startsWith(`${eExt}_`) || rExt.startsWith(`${eExt}-`))) {
    return 1000 - Math.max(0, diffDays);
  }
  if (
    rMer.length >= 6 &&
    eMer.length >= 6 &&
    (rMer === eMer || rMer.includes(eMer) || eMer.includes(rMer))
  ) {
    return 950 - Math.max(0, diffDays);
  }

  // Tier 2: Shared 10+ char order token inside product description / note
  const rTokens = extractOrderTokens(`${refund.item} ${refund.note}`);
  if (rTokens.length > 0) {
    const eTokens = new Set(
      extractOrderTokens(`${exp.itemText} ${exp.merchantOrderId} ${exp.externalOrderId}`)
    );
    if (rTokens.some((tok) => eTokens.has(tok))) {
      return 850 - Math.max(0, diffDays);
    }
  }

  const rCp = normalizeMatchText(refund.counterparty);
  const eCp = normalizeMatchText(exp.counterparty);
  const sameCounterparty =
    Boolean(rCp && eCp) &&
    (rCp === eCp ||
      (rCp.length >= 2 && eCp.length >= 2 && (rCp.includes(eCp) || eCp.includes(rCp))));

  const rItemNorm = normalizeMatchText(refund.item);
  const eItemNorm = normalizeMatchText(exp.itemText);
  const itemMatches =
    Boolean(rItemNorm && eItemNorm && rItemNorm.length >= 2 && eItemNorm.length >= 2) &&
    (rItemNorm === eItemNorm ||
      rItemNorm.includes(eItemNorm) ||
      eItemNorm.includes(rItemNorm));

  // Tier 3: Same counterparty + normalized item title match (classic Alipay "退款-商品名" & WeChat merchant refund)
  if (sameCounterparty && itemMatches && diffDays <= 90) {
    const exactAmtBonus = refund.amountMinor === exp.amountMinor ? 40 : 0;
    const statusBonus = exp.hasRefundStatusHint ? 30 : 0;
    return 700 + exactAmtBonus + statusBonus - Math.max(0, diffDays);
  }

  // Tier 4a: Same counterparty + expense explicitly flagged with refund status (e.g. "已全额退款" / "已退款(￥20)")
  if (sameCounterparty && exp.hasRefundStatusHint && diffDays <= 60) {
    const exactAmtBonus =
      refund.amountMinor === exp.amountMinor ||
      refund.amountMinor === exp.inferredRefundMinor
        ? 50
        : 0;
    return 550 + exactAmtBonus - Math.max(0, diffDays);
  }

  // Tier 4b: Same counterparty + exact full refund amount within 14 days
  if (sameCounterparty && refund.amountMinor === exp.amountMinor && diffDays <= 14) {
    return 450 - Math.max(0, diffDays);
  }

  // Tier 4c: Unique long item description match (even when merchant suffix changed, e.g. 淘宝商户 vs 店铺名)
  if (itemMatches && rItemNorm.length >= 6 && diffDays <= 30) {
    const exactAmtBonus = refund.amountMinor === exp.amountMinor ? 40 : 0;
    return 400 + exactAmtBonus - Math.max(0, diffDays);
  }

  return -1;
}

/**
 * Parses a WeChat Pay or Alipay bill (.csv or .xlsx), distinguishes income vs expense,
 * links subsequent refunds onto the original transaction (both in-file and against existing SQLite records),
 * and checks for duplicates without writing to the database yet.
 */
export async function parseWechatOrAlipayBill(
  file: BillFileLike
): Promise<BillParsePreview> {
  const rows = await readBillTableRows(file);
  const layout = detectBillLayout(rows);
  if (!layout) {
    throw new Error(
      '未能识别为微信或支付宝账单文件，请确认导出的是官方「微信支付账单明细」或「支付宝交易明细」(.csv / .xlsx)'
    );
  }

  const existingTxs = await listAllTransactions();
  const existingOrderIds = new Set<string>();
  for (const tx of existingTxs) {
    if (tx.externalOrderId) {
      existingOrderIds.add(`${tx.importSource}:${tx.externalOrderId}`);
    }
    for (const r of tx.refunds) {
      if (r.externalOrderId) {
        existingOrderIds.add(`${tx.importSource}:${r.externalOrderId}`);
      }
    }
  }

  const inFileSeenOrderIds = new Set<string>();
  const items: ParsedBillItem[] = [];
  const statusRefundMeta = new Map<
    string,
    { explicitRefundColMinor: number; inferred: { refundMinor: number; note: string } | null }
  >();
  const refundCandidates: ParsedBillRefund[] = [];
  let skippedCount = 0;

  const { cols, platform } = layout;

  for (let i = layout.headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (row.every((cell) => !cleanCell(cell))) continue;

    const rawTime =
      (cols.time >= 0 ? row[cols.time] : null) ||
      (cols.payTime >= 0 ? row[cols.payTime] : null);
    const ts = parseBillTimestamp(rawTime);
    const amountMinor = cols.amount >= 0 ? parseBillAmountMinor(row[cols.amount]) : 0;
    if (!ts || amountMinor <= 0) {
      skippedCount++;
      continue;
    }

    const direction = cols.direction >= 0 ? cleanCell(row[cols.direction]) : '';
    const rawCategory = cols.category >= 0 ? cleanCell(row[cols.category]) : '';
    const counterparty =
      cols.counterparty >= 0 ? cleanCell(row[cols.counterparty]) : '';
    const rawItem = cols.item >= 0 ? cleanCell(row[cols.item]) : '';
    const rawPaymentMethod =
      cols.paymentMethod >= 0 ? cleanCell(row[cols.paymentMethod]) : '';
    const rawStatus = cols.status >= 0 ? cleanCell(row[cols.status]) : '';
    const externalOrderId =
      cols.orderId >= 0 ? normalizeOrderId(row[cols.orderId]) : '';
    const merchantOrderId =
      cols.merchantOrderId >= 0
        ? normalizeOrderId(row[cols.merchantOrderId])
        : '';
    const rawNote = cols.note >= 0 ? cleanCell(row[cols.note]) : '';
    const fundStatus =
      cols.fundStatus >= 0 ? cleanCell(row[cols.fundStatus]) : '';
    const explicitRefundColMinor =
      cols.refundColumn >= 0 ? parseBillAmountMinor(row[cols.refundColumn]) : 0;

    // Skip unpaid / cancelled orders that never moved money
    if (
      /^(交易关闭|已关闭|未支付|支付失败|已取消)$/.test(rawStatus) &&
      direction !== '支出' &&
      direction !== '收入' &&
      explicitRefundColMinor === 0
    ) {
      skippedCount++;
      continue;
    }

    const orderDedupKey = externalOrderId ? `${platform}:${externalOrderId}` : '';
    if (orderDedupKey && inFileSeenOrderIds.has(orderDedupKey)) {
      skippedCount++;
      continue;
    }
    if (orderDedupKey) inFileSeenOrderIds.add(orderDedupKey);

    const isDuplicate = Boolean(
      orderDedupKey && existingOrderIds.has(orderDedupKey)
    );

    // 1. Check if this row is a Refund row
    if (
      isRefundRow({
        platform,
        direction,
        rawCategory,
        item: rawItem,
        status: rawStatus,
        fundStatus,
      })
    ) {
      if (isDuplicate) {
        // Already imported refund order
        skippedCount++;
        continue;
      }
      const noteParts = [
        rawItem && rawItem !== counterparty ? rawItem : '',
        rawNote,
        rawStatus && rawStatus !== '退款成功' ? rawStatus : '',
      ].filter(Boolean);
      refundCandidates.push({
        refundDate: ts.dateIso,
        refundTimestamp: ts.timestamp,
        amountMinor,
        externalOrderId,
        merchantOrderId,
        counterparty,
        item: rawItem,
        note: noteParts.join(' · ') || '原路退款',
      });
      continue;
    }

    const accountId = mapBillPaymentMethodToAccountId(rawPaymentMethod, platform);
    const platformLabel = platform === 'WECHAT' ? '微信账单' : '支付宝账单';

    // 2. Neutral / Internal Transfers
    if (
      direction !== '支出' &&
      direction !== '收入' &&
      !isNeutralTransferRow(rawCategory, rawItem, counterparty)
    ) {
      // Unclassified neutral row (e.g. fund transfer / Alipay non-budget flow) -> mark as TRANSFER
      const quickTag = buildQuickTag(counterparty, rawItem, rawCategory, '中性交易');
      items.push({
        tempId: generateId('bill'),
        platform,
        txDate: ts.dateIso,
        txTimestamp: ts.timestamp,
        txType: 'TRANSFER',
        amountMinor,
        categoryId: 'transfer_repay',
        quickTag,
        accountId,
        isSettled: true,
        inBudget: false,
        note: [platformLabel, rawCategory, rawItem, rawNote]
          .filter(Boolean)
          .join(' · '),
        externalOrderId,
        merchantOrderId,
        counterparty,
        rawItem,
        rawPaymentMethod,
        rawStatus,
        refunds: [],
        refundedAmountMinor: 0,
        isDuplicate,
      });
      continue;
    }

    if (isNeutralTransferRow(rawCategory, rawItem, counterparty)) {
      const quickTag = buildQuickTag(counterparty, rawItem, rawCategory, '内部互转');
      items.push({
        tempId: generateId('bill'),
        platform,
        txDate: ts.dateIso,
        txTimestamp: ts.timestamp,
        txType: 'TRANSFER',
        amountMinor,
        categoryId: 'transfer_repay',
        quickTag,
        accountId,
        isSettled: true,
        inBudget: false,
        note: [platformLabel, rawCategory, rawItem, rawNote]
          .filter(Boolean)
          .join(' · '),
        externalOrderId,
        merchantOrderId,
        counterparty,
        rawItem,
        rawPaymentMethod,
        rawStatus,
        refunds: [],
        refundedAmountMinor: 0,
        isDuplicate,
      });
      continue;
    }

    // 3. Income row (收/支 === '收入')
    if (direction === '收入') {
      const quickTag = buildQuickTag(counterparty, rawItem, rawCategory, '账单收入');
      const noteParts = [
        platformLabel,
        rawCategory && rawCategory !== quickTag ? rawCategory : '',
        rawItem && !quickTag.includes(rawItem) ? rawItem : '',
        rawNote,
      ].filter(Boolean);
      items.push({
        tempId: generateId('bill'),
        platform,
        txDate: ts.dateIso,
        txTimestamp: ts.timestamp,
        txType: 'INCOME',
        amountMinor,
        categoryId: 'income_main',
        quickTag,
        accountId,
        isSettled: true,
        inBudget: true,
        note: noteParts.join(' · '),
        externalOrderId,
        merchantOrderId,
        counterparty,
        rawItem,
        rawPaymentMethod,
        rawStatus,
        refunds: [],
        refundedAmountMinor: 0,
        isDuplicate,
      });
      continue;
    }

    // 4. Expense row (收/支 === '支出')
    const classified = classifyBillExpenseCategory({
      rawCategory,
      counterparty,
      item: rawItem,
    });
    const quickTag = buildQuickTag(counterparty, rawItem, rawCategory, '账单消费');
    const noteParts = [
      platformLabel,
      rawItem && !quickTag.includes(rawItem) ? rawItem : '',
      rawPaymentMethod ? `支付:${rawPaymentMethod}` : '',
      rawNote,
    ].filter(Boolean);

    const tempId = generateId('bill');
    const inferred = extractStatusRefundMinor(
      rawStatus,
      amountMinor,
      explicitRefundColMinor
    );
    statusRefundMeta.set(tempId, { explicitRefundColMinor, inferred });

    items.push({
      tempId,
      platform,
      txDate: ts.dateIso,
      txTimestamp: ts.timestamp,
      txType: classified.txType,
      amountMinor,
      categoryId: classified.categoryId,
      quickTag,
      accountId,
      isSettled: true,
      inBudget: classified.inBudget,
      note: noteParts.join(' · '),
      externalOrderId,
      merchantOrderId,
      counterparty,
      rawItem,
      rawPaymentMethod,
      rawStatus,
      refunds: [],
      refundedAmountMinor: 0,
      isDuplicate,
    });
  }

  // Sort refund candidates chronologically so multiple partial refunds allocate cleanly
  refundCandidates.sort((a, b) => a.refundTimestamp.localeCompare(b.refundTimestamp));

  // Build mutable remaining-capacity trackers for existing DB expenses
  const existingExpenseState = new Map<
    string,
    {
      tx: TransactionRecord;
      refundedMinor: number;
      inferredRefund?: TransactionRefundItem;
    }
  >();
  for (const tx of existingTxs) {
    if (tx.txType === 'EXPENSE' || tx.txType === 'FIXED_LARGE') {
      const inferredRefund = tx.refunds.find((r) => r.inferredFromStatus);
      existingExpenseState.set(tx.id, {
        tx,
        refundedMinor: tx.refundedAmountMinor,
        inferredRefund,
      });
    }
  }

  const dbRefundAttachments: PendingDbRefundAttachment[] = [];
  const standaloneRefundItems: ParsedBillItem[] = [];

  for (const refund of refundCandidates) {
    // Pass 1: Match against non-duplicate expenses in this same bill file
    let bestInFile: ParsedBillItem | null = null;
    let bestInFileScore = -1;
    for (const item of items) {
      if (
        item.isDuplicate ||
        (item.txType !== 'EXPENSE' && item.txType !== 'FIXED_LARGE')
      ) {
        continue;
      }
      const meta = statusRefundMeta.get(item.tempId);
      const score = scoreRefundMatch(refund, platform, {
        id: item.tempId,
        platform: item.platform,
        txDate: item.txDate,
        amountMinor: item.amountMinor,
        refundedAmountMinor: item.refundedAmountMinor,
        externalOrderId: item.externalOrderId,
        merchantOrderId: item.merchantOrderId,
        counterparty: item.counterparty,
        itemText: `${item.rawItem} ${item.quickTag} ${item.note}`,
        rawStatus: item.rawStatus,
        hasRefundStatusHint: Boolean(
          meta?.inferred || /(退款|退还|交易关闭)/.test(item.rawStatus)
        ),
        inferredRefundMinor: meta?.inferred?.refundMinor ?? 0,
      });
      if (score > bestInFileScore) {
        bestInFileScore = score;
        bestInFile = item;
      }
    }

    if (bestInFile && bestInFileScore >= 0) {
      bestInFile.refunds.push(refund);
      bestInFile.refundedAmountMinor += refund.amountMinor;
      continue;
    }

    // Pass 2: Match against existing expenses already in SQLite (e.g. last month's bill -> this month's refund!)
    let bestDb: {
      tx: TransactionRecord;
      refundedMinor: number;
      inferredRefund?: TransactionRefundItem;
    } | null = null;
    let bestDbScore = -1;
    for (const entry of existingExpenseState.values()) {
      const tx = entry.tx;
      const score = scoreRefundMatch(refund, platform, {
        id: tx.id,
        platform: tx.importSource,
        txDate: tx.txDate,
        amountMinor: tx.amountMinor,
        refundedAmountMinor: entry.refundedMinor,
        externalOrderId: tx.externalOrderId,
        merchantOrderId: tx.merchantOrderId,
        counterparty: tx.counterparty,
        itemText: `${tx.quickTag} ${tx.note}`,
        rawStatus: '',
        hasRefundStatusHint: Boolean(entry.inferredRefund),
        inferredRefundMinor: entry.inferredRefund?.amountMinor ?? 0,
      });
      if (score > bestDbScore) {
        bestDbScore = score;
        bestDb = entry;
      }
    }

    if (bestDb && bestDbScore >= 0) {
      let replacesId: string | undefined;
      if (bestDb.inferredRefund) {
        replacesId = bestDb.inferredRefund.id;
        bestDb.refundedMinor = Math.max(
          0,
          bestDb.refundedMinor - bestDb.inferredRefund.amountMinor
        );
        bestDb.inferredRefund = undefined;
      }
      bestDb.refundedMinor += refund.amountMinor;
      dbRefundAttachments.push({
        targetTxId: bestDb.tx.id,
        targetTxDate: bestDb.tx.txDate,
        targetQuickTag: bestDb.tx.quickTag,
        targetAmountMinor: bestDb.tx.amountMinor,
        refund,
        replacesInferredRefundId: replacesId,
      });
      continue;
    }

    // Pass 3: Unmatched standalone refund (original purchase wasn't in this file or DB)
    const platformLabel = platform === 'WECHAT' ? '微信账单' : '支付宝账单';
    const baseTag = buildQuickTag(refund.counterparty, refund.item, '退款', '退款');
    standaloneRefundItems.push({
      tempId: generateId('bill'),
      platform,
      txDate: refund.refundDate,
      txTimestamp: refund.refundTimestamp,
      txType: 'REFUND',
      amountMinor: refund.amountMinor,
      categoryId: 'refund_offset',
      quickTag: baseTag.includes('退款') ? baseTag : `退款 · ${baseTag}`,
      accountId: platform === 'WECHAT' ? 'wechat_lqt' : 'alipay_yeb',
      isSettled: true,
      inBudget: true,
      note: `${platformLabel} · 未匹配原单独立退款${refund.note ? ` · ${refund.note}` : ''}`,
      externalOrderId: refund.externalOrderId,
      merchantOrderId: refund.merchantOrderId,
      counterparty: refund.counterparty,
      rawItem: refund.item,
      rawPaymentMethod: '',
      rawStatus: '退款成功',
      refunds: [],
      refundedAmountMinor: 0,
      isDuplicate: false,
    });
  }

  // Pass 4: For in-file expenses with explicit status refund (e.g. WeChat "已全额退款" / "已退款(￥20)" or Alipay Classic "成功退款")
  // whose actual refund row wasn't inside this file's date window, record the inferred refund automatically.
  for (const item of items) {
    if (item.isDuplicate || item.refunds.length > 0) continue;
    const meta = statusRefundMeta.get(item.tempId);
    if (meta?.inferred && meta.inferred.refundMinor > 0) {
      item.refunds.push({
        refundDate: item.txDate,
        refundTimestamp: item.txTimestamp,
        amountMinor: meta.inferred.refundMinor,
        externalOrderId: '',
        merchantOrderId: item.merchantOrderId,
        counterparty: item.counterparty,
        item: item.rawItem,
        note: meta.inferred.note,
        inferredFromStatus: true,
      });
      item.refundedAmountMinor = meta.inferred.refundMinor;
    }
  }

  const allItems = [...items, ...standaloneRefundItems].sort((a, b) =>
    b.txTimestamp.localeCompare(a.txTimestamp)
  );

  // Compute summary metrics & date range
  let minDate = '';
  let maxDate = '';
  let expenseCount = 0;
  let expenseGrossMinor = 0;
  let expenseNetMinor = 0;
  let incomeCount = 0;
  let incomeTotalMinor = 0;
  let linkedInFileRefundCount = 0;
  let linkedInFileRefundMinor = 0;
  let standaloneRefundCount = 0;
  let standaloneRefundMinor = 0;
  let transferCount = 0;
  let duplicateCount = 0;

  for (const item of allItems) {
    if (!minDate || item.txDate < minDate) minDate = item.txDate;
    if (!maxDate || item.txDate > maxDate) maxDate = item.txDate;

    if (item.isDuplicate) {
      duplicateCount++;
      continue;
    }
    if (item.txType === 'EXPENSE' || item.txType === 'FIXED_LARGE') {
      expenseCount++;
      expenseGrossMinor += item.amountMinor;
      expenseNetMinor += Math.max(0, item.amountMinor - item.refundedAmountMinor);
      linkedInFileRefundCount += item.refunds.length;
      linkedInFileRefundMinor += item.refundedAmountMinor;
    } else if (item.txType === 'INCOME') {
      incomeCount++;
      incomeTotalMinor += item.amountMinor;
    } else if (item.txType === 'REFUND') {
      standaloneRefundCount++;
      standaloneRefundMinor += item.amountMinor;
    } else if (item.txType === 'TRANSFER') {
      transferCount++;
    }
  }

  let attachedRefundMinor = 0;
  for (const att of dbRefundAttachments) {
    if (!minDate || att.refund.refundDate < minDate) minDate = att.refund.refundDate;
    if (!maxDate || att.refund.refundDate > maxDate) maxDate = att.refund.refundDate;
    attachedRefundMinor += att.refund.amountMinor;
  }

  return {
    platform,
    fileName: file.name,
    dateRange: minDate && maxDate ? { start: minDate, end: maxDate } : null,
    items: allItems,
    dbRefundAttachments,
    summary: {
      expenseCount,
      expenseGrossCny: roundTo(fromMinor(expenseGrossMinor), 2),
      expenseNetCny: roundTo(fromMinor(expenseNetMinor), 2),
      incomeCount,
      incomeTotalCny: roundTo(fromMinor(incomeTotalMinor), 2),
      linkedRefundCount: linkedInFileRefundCount + dbRefundAttachments.length,
      linkedRefundTotalCny: roundTo(
        fromMinor(linkedInFileRefundMinor + attachedRefundMinor),
        2
      ),
      attachedToExistingCount: dbRefundAttachments.length,
      standaloneRefundCount,
      standaloneRefundTotalCny: roundTo(fromMinor(standaloneRefundMinor), 2),
      transferCount,
      duplicateCount,
      skippedCount,
    },
  };
}

/**
 * Commits a parsed WeChat/Alipay bill preview into local SQLite cleanly in batches.
 */
export async function commitBillImport(
  preview: BillParsePreview,
  options: BillImportOptions = {}
): Promise<BillCommitResult> {
  const includeTransfers = options.includeTransfers ?? false;
  const incomeDeductsBudget = options.incomeDeductsBudget ?? true;

  const db = await getDb();
  const statements: { sql: string; params: (string | number | null)[] }[] = [];
  const seenMonths = new Set<string>();
  const nowIso = new Date().toISOString();

  let insertedExpenseCount = 0;
  let insertedIncomeCount = 0;
  let insertedStandaloneRefundCount = 0;
  let insertedTransferCount = 0;
  let linkedInFileRefundCount = 0;
  let skippedDuplicateCount = 0;
  let latestYearMonth: string | null = null;

  for (const item of preview.items) {
    if (item.isDuplicate) {
      skippedDuplicateCount++;
      continue;
    }
    if (item.txType === 'TRANSFER' && !includeTransfers) {
      continue;
    }

    const ym = item.txDate.slice(0, 7);
    if (!latestYearMonth || ym > latestYearMonth) latestYearMonth = ym;
    if (!seenMonths.has(ym)) {
      seenMonths.add(ym);
      statements.push({
        sql: `INSERT OR IGNORE INTO monthly_configs
              (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
              VALUES (?, ?, ?, ?, 400000, 0, ?)`,
        params: [
          ym,
          DEFAULT_OFFLINE_RATES.SGD,
          DEFAULT_OFFLINE_RATES.HKD,
          DEFAULT_OFFLINE_RATES.USD,
          `${preview.platform === 'WECHAT' ? '微信' : '支付宝'}账单导入`,
        ],
      });
    }

    const refundRecords: TransactionRefundItem[] = item.refunds.map((r) => ({
      id: generateId('rfd'),
      refundDate: r.refundDate,
      amountMinor: r.amountMinor,
      amountCnyMinor: r.amountMinor,
      externalOrderId: r.externalOrderId || undefined,
      note: r.note,
      inferredFromStatus: r.inferredFromStatus,
      createdAt: nowIso,
    }));
    const refundedMinor = refundRecords.reduce((s, r) => s + r.amountMinor, 0);

    const inBudget =
      item.txType === 'INCOME'
        ? incomeDeductsBudget
        : item.txType === 'TRANSFER' || item.txType === 'FIXED_LARGE'
          ? false
          : item.inBudget;

    statements.push({
      sql: `INSERT INTO transactions
            (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
             refunded_amount_minor, refunded_cny_minor, refund_details_json,
             import_source, external_order_id, merchant_order_id, counterparty,
             category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
            VALUES (?, ?, ?, ?, 'CNY', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?)`,
      params: [
        generateId('tx'),
        item.txDate,
        item.txType,
        item.amountMinor,
        item.amountMinor,
        refundedMinor,
        refundedMinor,
        JSON.stringify(refundRecords),
        item.platform,
        item.externalOrderId,
        item.merchantOrderId,
        item.counterparty,
        item.categoryId,
        item.quickTag,
        item.accountId,
        item.isSettled ? 1 : 0,
        inBudget ? 1 : 0,
        item.note,
        nowIso,
      ],
    });

    if (item.txType === 'EXPENSE' || item.txType === 'FIXED_LARGE') {
      insertedExpenseCount++;
      linkedInFileRefundCount += refundRecords.length;
    } else if (item.txType === 'INCOME') {
      insertedIncomeCount++;
    } else if (item.txType === 'REFUND') {
      insertedStandaloneRefundCount++;
    } else if (item.txType === 'TRANSFER') {
      insertedTransferCount++;
    }
  }

  // Group cross-file refund attachments by existing targetTxId so multiple refunds to the same DB row merge atomically
  let attachedToExistingCount = 0;
  if (preview.dbRefundAttachments.length > 0) {
    const grouped = new Map<string, PendingDbRefundAttachment[]>();
    for (const att of preview.dbRefundAttachments) {
      const list = grouped.get(att.targetTxId) ?? [];
      list.push(att);
      grouped.set(att.targetTxId, list);
    }

    const existingTxs = await listAllTransactions();
    const byId = new Map(existingTxs.map((t) => [t.id, t]));

    for (const [txId, atts] of grouped.entries()) {
      const tx = byId.get(txId);
      if (!tx) continue;
      const replaceIds = new Set(
        atts
          .map((a) => a.replacesInferredRefundId)
          .filter((id): id is string => Boolean(id))
      );
      const retained = tx.refunds.filter((r) => !replaceIds.has(r.id));
      const added: TransactionRefundItem[] = atts.map((a) => ({
        id: generateId('rfd'),
        refundDate: a.refund.refundDate,
        amountMinor: a.refund.amountMinor,
        amountCnyMinor: toMinor(fromMinor(a.refund.amountMinor) * (tx.fxRateUsed || 1)),
        externalOrderId: a.refund.externalOrderId || undefined,
        note: a.refund.note,
        createdAt: nowIso,
      }));
      const merged = [...retained, ...added].sort((a, b) =>
        a.refundDate.localeCompare(b.refundDate)
      );
      const refundedAmountMinor = merged.reduce((s, r) => s + r.amountMinor, 0);
      const refundedCnyMinor = merged.reduce((s, r) => s + r.amountCnyMinor, 0);

      statements.push({
        sql: `UPDATE transactions
              SET refunded_amount_minor = ?, refunded_cny_minor = ?, refund_details_json = ?
              WHERE id = ?`,
        params: [refundedAmountMinor, refundedCnyMinor, JSON.stringify(merged), txId],
      });
      attachedToExistingCount += added.length;
      const ym = tx.txDate.slice(0, 7);
      if (!latestYearMonth || ym > latestYearMonth) latestYearMonth = ym;
    }
  }

  if (statements.length > 0) {
    const chunkSize = 300;
    for (let i = 0; i < statements.length; i += chunkSize) {
      await db.executeBatch(statements.slice(i, i + chunkSize));
    }
  }

  const insertedCount =
    insertedExpenseCount +
    insertedIncomeCount +
    insertedStandaloneRefundCount +
    insertedTransferCount;

  const platformName = preview.platform === 'WECHAT' ? '微信支付' : '支付宝';
  const summaryParts: string[] = [];
  if (insertedExpenseCount > 0) summaryParts.push(`支出 ${insertedExpenseCount} 笔`);
  if (insertedIncomeCount > 0) summaryParts.push(`收入 ${insertedIncomeCount} 笔`);
  const totalLinkedRefunds = linkedInFileRefundCount + attachedToExistingCount;
  if (totalLinkedRefunds > 0) {
    summaryParts.push(`同笔关联退款 ${totalLinkedRefunds} 笔`);
  }
  if (insertedStandaloneRefundCount > 0) {
    summaryParts.push(`独立退款 ${insertedStandaloneRefundCount} 笔`);
  }
  if (insertedTransferCount > 0) {
    summaryParts.push(`互转 ${insertedTransferCount} 笔`);
  }
  if (skippedDuplicateCount > 0) {
    summaryParts.push(`跳过重复 ${skippedDuplicateCount} 笔`);
  }

  const details =
    summaryParts.length > 0
      ? `已导入${platformName}账单：${summaryParts.join('，')}。`
      : `该${platformName}账单无可新增记录（已跳过重复 ${skippedDuplicateCount} 笔）。`;

  return {
    platform: preview.platform,
    insertedCount,
    insertedExpenseCount,
    insertedIncomeCount,
    insertedStandaloneRefundCount,
    insertedTransferCount,
    linkedInFileRefundCount,
    attachedToExistingCount,
    skippedDuplicateCount,
    latestYearMonth,
    details,
  };
}

/**
 * Convenience 1-step import for direct callers (e.g. generic Excel/CSV upload button).
 */
export async function importWechatOrAlipayBillFile(
  file: BillFileLike,
  options: BillImportOptions = {}
): Promise<BillCommitResult> {
  const preview = await parseWechatOrAlipayBill(file);
  return commitBillImport(preview, options);
}
