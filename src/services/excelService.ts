import * as XLSX from 'xlsx';
import { getDb } from '../db/sqliteAdapter';
import type { CurrencyCode, ForeignCurrencyCode, TransactionType } from '../types/finance';
import { generateId, getTodayIso, roundTo, toMinor } from '../utils/format';
import { computeExchangeRate, resolveDefaultQuoteBase } from './fxService';
import {
  commitBillImport,
  detectBillLayout,
  parseWechatOrAlipayBill,
  readBillTableRows,
} from './billImportService';

export interface ImportResultSummary {
  workbookKind: 'LEDGER' | 'FX' | 'FUND' | 'WECHAT' | 'ALIPAY' | 'UNKNOWN';
  importedTransactions: number;
  importedFxRecords: number;
  importedAssets: number;
  skippedRows: number;
  details: string;
}

function excelSerialToIso(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    if (/^\d{8}$/.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
    }
    return null;
  }
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const utcDays = Math.floor(value - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

function classifyUsage(rawUsage: string): { categoryId: string; quickTag: string } {
  const u = rawUsage.trim();
  const lower = u.toLowerCase();

  if (/(房租|水电|空调|学费)/.test(u)) {
    return { categoryId: 'fixed', quickTag: u };
  }
  if (/(超市|买菜|fp|ss|sjk|donki|赵一鸣|水果|零食|蛋白棒|食材)/.test(lower)) {
    return { categoryId: 'grocery', quickTag: u };
  }
  if (/(拼多多|淘宝|京东|shopee|抖音|小红书|闲鱼|网购|买鞋|衣服|耳机|显示器|手机|音响|sd卡|转接线|充电器|延保)/.test(lower)) {
    return { categoryId: 'shopping', quickTag: u };
  }
  if (/(地铁|公交|轻轨|打车|单车|骑车|交通|高铁|机票|车票|酒店|门票)/.test(lower)) {
    return { categoryId: 'transport', quickTag: u };
  }
  if (/(无畏契约|三角洲|永劫无间|steam|小黑盒|杀戮尖塔|游戏|ktv|唱k|唱歌|网吧|网费|电影|麻将|羽毛球|打球|加速器|梯子|gpt|ai|会员|黄钻|服务器|域名)/.test(lower)) {
    return { categoryId: 'entertainment', quickTag: u };
  }
  if (/(吃饭|外卖|汉堡|麦当劳|mcd|寿司|刺身|烧烤|火锅|炸鸡|烤肉|瑞幸|咖啡|奶茶|霸王茶姬|蜜雪|饮料|买水|买酒|喝酒|酒|聚餐|饭团|煎饼|素食|牛肉|早餐|晚饭|百米香|冰淇淋|吃喝)/.test(lower)) {
    return { categoryId: 'food', quickTag: u };
  }
  if (/(流量|话费|电话卡|singtel|查重|打印|资料|文具|理发|修手机|充电宝|药|红包|礼物|捐款)/.test(lower)) {
    return { categoryId: 'life', quickTag: u };
  }
  return { categoryId: 'life', quickTag: u || '其他' };
}

function mapChannelToAccountId(rawChannel: string): string {
  const c = rawChannel.trim().toLowerCase();
  if (!c) return 'wechat_lqt';
  if (c.includes('微信')) return 'wechat_lqt';
  if (c.includes('支付宝') || c.includes('余额宝')) return 'alipay_yeb';
  if (c.includes('中行')) return 'boc_cc';
  if (c.includes('uob')) return 'uob';
  if (c.includes('hsbc')) return 'hsbc';
  if (c.includes('花呗') || c.includes('白条')) return 'huabei';
  if (c.includes('农行')) return 'abc_cn';
  if (c.includes('本地') || c.includes('工行现金') || c.includes('工商现金')) return 'icbc_sg';
  if (c.includes('工行') || c.includes('工商')) return 'icbc_cn';
  if (c.includes('新币现金')) return 'cash_sgd';
  if (c.includes('人民币现金')) return 'cash_cny';
  return 'wechat_lqt';
}

function parseNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const n = parseFloat(val.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Parses and imports any of the user's existing Excel (.xlsx/.csv) workbooks or WeChat/Alipay bills completely offline.
 */
export async function importExcelFile(file: File): Promise<ImportResultSummary> {
  // Auto-detect WeChat Pay / Alipay CSV or XLSX bills first (handles GBK Alipay CSV & WeChat metadata headers)
  try {
    const billRows = await readBillTableRows(file);
    const detectedBill = detectBillLayout(billRows);
    if (detectedBill) {
      const preview = await parseWechatOrAlipayBill(file);
      const committed = await commitBillImport(preview);
      return {
        workbookKind: committed.platform,
        importedTransactions:
          committed.insertedCount + committed.attachedToExistingCount,
        importedFxRecords: 0,
        importedAssets: 0,
        skippedRows: committed.skippedDuplicateCount + preview.summary.skippedCount,
        details: committed.details,
      };
    }
  } catch {
    // Fall through to standard workbook parsing
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const db = await getDb();

  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const firstRows = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
    header: 1,
    defval: null,
  });
  const headerStr = (firstRows[0] ?? []).map((x) => String(x ?? '')).join('|');

  // Detect FX workbook (个人汇率计算.xlsx)
  if (
    headerStr.includes('人民币金额') &&
    (headerStr.includes('新加坡元') ||
      headerStr.includes('美元') ||
      headerStr.includes('港币'))
  ) {
    const batch: { sql: string; params: (string | number | null)[] }[] = [];
    let importedFx = 0;
    let skipped = 0;

    for (const sheetName of workbook.SheetNames) {
      const ws = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        defval: null,
      });
      if (rows.length < 2) continue;
      const headers = rows[0].map((x) => String(x ?? ''));
      let foreignCurrency: ForeignCurrencyCode = 'SGD';
      if (headers.some((h) => h.includes('美元')) || sheetName.includes('美元')) {
        foreignCurrency = 'USD';
      } else if (headers.some((h) => h.includes('港币')) || sheetName.includes('港币')) {
        foreignCurrency = 'HKD';
      }

      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const dt = excelSerialToIso(row[0]);
        const cnyVal = parseNumber(row[1]);
        const foreignVal = parseNumber(row[3]);
        if (!dt || !cnyVal || !foreignVal || cnyVal === 0 || foreignVal === 0) {
          skipped++;
          continue;
        }

        const isSellForeign = cnyVal < 0 || foreignVal < 0;
        const fromCurrency: CurrencyCode = isSellForeign ? foreignCurrency : 'CNY';
        const toCurrency: CurrencyCode = isSellForeign ? 'CNY' : foreignCurrency;
        const fromAmt = Math.abs(isSellForeign ? foreignVal : cnyVal);
        const toAmt = Math.abs(isSellForeign ? cnyVal : foreignVal);
        const quoteBase = resolveDefaultQuoteBase(fromCurrency, toCurrency);
        const rate = computeExchangeRate(
          fromCurrency,
          fromAmt,
          toCurrency,
          toAmt,
          quoteBase
        );

        batch.push({
          sql: `INSERT INTO fx_exchanges
                (id, exchange_date, from_currency, from_amount_minor, to_currency, to_amount_minor,
                 exchange_rate, quote_base_currency, cny_cost_delta_minor, channel, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          params: [
            generateId('fx'),
            dt,
            fromCurrency,
            toMinor(fromAmt),
            toCurrency,
            toMinor(toAmt),
            rate,
            quoteBase,
            'Excel导入',
            isSellForeign ? '反向换回/冲减' : '购汇',
            new Date().toISOString(),
          ],
        });
        importedFx++;
      }
    }

    if (batch.length > 0) await db.executeBatch(batch);
    return {
      workbookKind: 'FX',
      importedTransactions: 0,
      importedFxRecords: importedFx,
      importedAssets: 0,
      skippedRows: skipped,
      details: `已识别为换汇记录表，成功导入 ${importedFx} 条换汇流水。`,
    };
  }

  // Detect Fund workbook (基金计算.xlsx)
  if (headerStr.includes('名称') && headerStr.includes('编号') && headerStr.includes('初始值')) {
    const batch: { sql: string; params: (string | number | null)[] }[] = [];
    let importedAssets = 0;
    let skipped = 0;
    const today = getTodayIso();

    for (let i = 1; i < firstRows.length; i++) {
      const row = firstRows[i];
      const name = String(row[0] ?? '').trim();
      const code = String(row[1] ?? '').trim();
      const val = parseNumber(row[2]);
      const note = String(row[3] ?? '').trim();
      if ((!name && !code) || !val || val <= 0) {
        skipped++;
        continue;
      }
      const assetId = generateId('ast');
      batch.push({
        sql: `INSERT INTO investment_assets
              (id, asset_class, symbol, name, market, currency, quantity, avg_cost_price,
               extra_fee_total, current_price, target_cap_cny, strategy_note, price_updated_at, sort_order)
              VALUES (?, 'FUND', ?, ?, 'CN', 'CNY', ?, 1, 0, 1, NULL, ?, ?, 0)`,
        params: [assetId, code, name || `基金 ${code}`, roundTo(val, 2), note, today],
      });
      importedAssets++;
    }

    if (batch.length > 0) await db.executeBatch(batch);
    return {
      workbookKind: 'FUND',
      importedTransactions: 0,
      importedFxRecords: 0,
      importedAssets,
      skippedRows: skipped,
      details: `已识别为基金/投资持仓表，成功导入 ${importedAssets} 项持仓。`,
    };
  }

  // Detect Daily Expense Ledger workbook (degree留学费用.xlsx)
  const batch: { sql: string; params: (string | number | null)[] }[] = [];
  let importedTx = 0;
  let skipped = 0;

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: null,
    });
    if (rows.length < 2) continue;
    const hRow = rows[0].map((x) => String(x ?? ''));
    const hJoined = hRow.join('|');

    // Income sheet
    if (hJoined.includes('收入来源')) {
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const src = String(row[0] ?? '').trim();
        const amt = parseNumber(row[1]);
        const dt = excelSerialToIso(row[2]);
        const note = String(row[3] ?? '').trim();
        if (!src || !amt || amt <= 0 || !dt) {
          skipped++;
          continue;
        }
        const isCustodial = note.includes('代管');
        batch.push({
          sql: `INSERT INTO transactions
                (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
                 category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
                VALUES (?, ?, 'INCOME', ?, 'CNY', 1, ?, 'income_main', ?, 'icbc_cn', NULL, 1, 0, ?, ?, ?)`,
          params: [
            generateId('tx'),
            dt,
            toMinor(amt),
            toMinor(amt),
            src,
            isCustodial ? 1 : 0,
            note,
            new Date().toISOString(),
          ],
        });
        importedTx++;
      }
      continue;
    }

    if (!hJoined.includes('生活费') && !hJoined.includes('用途')) {
      continue;
    }

    // Extract sheet FX rate from header like "花费总计（按5.31汇率）"
    let sheetSgdRate = 5.36;
    const rateMatch = hJoined.match(/按\s*([0-9.]+)\s*汇率/);
    if (rateMatch) {
      const parsed = parseFloat(rateMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) sheetSgdRate = parsed;
    }

    const seenMonths = new Set<string>();
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const dt = excelSerialToIso(row[0]);
      if (!dt) continue;

      const sgdAmt = parseNumber(row[1]);
      const cnyAmt = parseNumber(row[2]);
      const fixedAmt = parseNumber(row[3]);
      const usage = String(row[4] ?? '').trim();
      const settledStr = String(row[5] ?? '是').trim();
      const channelStr = String(row[6] ?? '').trim();
      const noteStr = String(row[8] ?? '').trim();

      const ym = dt.slice(0, 7);
      if (!seenMonths.has(ym)) {
        seenMonths.add(ym);
        batch.push({
          sql: `INSERT OR IGNORE INTO monthly_configs
                (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
                VALUES (?, ?, 0.92, 7.15, 400000, 0, 'Excel导入')`,
          params: [ym, sheetSgdRate],
        });
      }

      if (usage.includes('账户互转') || usage.includes('信用卡还款') || usage.includes('还白条')) {
        const rawTransfer = Math.abs(cnyAmt ?? sgdAmt ?? 0);
        if (rawTransfer > 0) {
          const cur: CurrencyCode = sgdAmt ? 'SGD' : 'CNY';
          const fx = cur === 'SGD' ? sheetSgdRate : 1;
          batch.push({
            sql: `INSERT INTO transactions
                  (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
                   category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
                  VALUES (?, ?, 'TRANSFER', ?, ?, ?, ?, 'transfer_repay', ?, ?, NULL, ?, 0, 0, ?, ?)`,
            params: [
              generateId('tx'),
              dt,
              toMinor(rawTransfer),
              cur,
              fx,
              toMinor(rawTransfer * fx),
              usage,
              mapChannelToAccountId(channelStr),
              settledStr === '否' ? 0 : 1,
              noteStr,
              new Date().toISOString(),
            ],
          });
          importedTx++;
        }
        continue;
      }

      if (fixedAmt && fixedAmt !== 0) {
        const amtAbs = Math.abs(fixedAmt);
        batch.push({
          sql: `INSERT INTO transactions
                (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
                 category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
                VALUES (?, ?, 'FIXED_LARGE', ?, 'SGD', ?, ?, 'fixed', ?, ?, NULL, ?, 0, 0, ?, ?)`,
          params: [
            generateId('tx'),
            dt,
            toMinor(amtAbs),
            sheetSgdRate,
            toMinor(amtAbs * sheetSgdRate),
            usage || '固定大额',
            mapChannelToAccountId(channelStr),
            settledStr === '否' ? 0 : 1,
            noteStr,
            new Date().toISOString(),
          ],
        });
        importedTx++;
        continue;
      }

      const hasSgd = sgdAmt !== null && sgdAmt !== 0;
      const hasCny = cnyAmt !== null && cnyAmt !== 0;
      if (!hasSgd && !hasCny) {
        skipped++;
        continue;
      }

      const rawVal = hasSgd ? sgdAmt! : cnyAmt!;
      const cur: CurrencyCode = hasSgd ? 'SGD' : 'CNY';
      const fx = cur === 'SGD' ? sheetSgdRate : 1;
      const isRefund = rawVal < 0;
      const txType: TransactionType = isRefund ? 'REFUND' : 'EXPENSE';
      const classified = isRefund
        ? { categoryId: 'refund_offset', quickTag: usage || '冲销回款' }
        : classifyUsage(usage);

      batch.push({
        sql: `INSERT INTO transactions
              (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
               category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, 0, ?, ?)`,
        params: [
          generateId('tx'),
          dt,
          txType,
          toMinor(Math.abs(rawVal)),
          cur,
          fx,
          toMinor(Math.abs(rawVal) * fx),
          classified.categoryId,
          classified.quickTag,
          mapChannelToAccountId(channelStr),
          settledStr === '否' ? 0 : 1,
          noteStr,
          new Date().toISOString(),
        ],
      });
      importedTx++;
    }
  }

  if (batch.length > 0) {
    // Insert in chunks of 300 statements to keep transactions snappy
    const chunkSize = 300;
    for (let i = 0; i < batch.length; i += chunkSize) {
      await db.executeBatch(batch.slice(i, i + chunkSize));
    }
  }

  return {
    workbookKind: importedTx > 0 ? 'LEDGER' : 'UNKNOWN',
    importedTransactions: importedTx,
    importedFxRecords: 0,
    importedAssets: 0,
    skippedRows: skipped,
    details:
      importedTx > 0
        ? `已识别为生活开支账本，成功导入 ${importedTx} 条历史记录。`
        : '未识别到有效账单列，请确认文件为留学费用、汇率计算或基金计算表格。',
  };
}

export async function exportFullBackupJson(): Promise<string> {
  const db = await getDb();
  const [
    transactions,
    monthly_configs,
    fx_exchanges,
    offline_currency_rates,
    live_fx_rates,
    investment_assets,
    investment_trades,
    dca_plans,
    dca_executions,
    app_settings,
  ] = await Promise.all([
    db.query(`SELECT * FROM transactions`),
    db.query(`SELECT * FROM monthly_configs`),
    db.query(`SELECT * FROM fx_exchanges`),
    db.query(`SELECT * FROM offline_currency_rates`),
    db.query(`SELECT * FROM live_fx_rates`),
    db.query(`SELECT * FROM investment_assets`),
    db.query(`SELECT * FROM investment_trades`),
    db.query(`SELECT * FROM dca_plans`),
    db.query(`SELECT * FROM dca_executions`),
    db.query(`SELECT * FROM app_settings`),
  ]);

  return JSON.stringify(
    {
      version: 2,
      exportedAt: new Date().toISOString(),
      tables: {
        transactions,
        monthly_configs,
        fx_exchanges,
        offline_currency_rates,
        live_fx_rates,
        investment_assets,
        investment_trades,
        dca_plans,
        dca_executions,
        app_settings,
      },
    },
    null,
    2
  );
}

export async function restoreFullBackupJson(jsonText: string): Promise<number> {
  const parsed = JSON.parse(jsonText) as {
    tables?: Record<string, Record<string, unknown>[]>;
  };
  if (!parsed?.tables) throw new Error('备份文件格式无效');
  const db = await getDb();
  const t = parsed.tables;

  const statements: { sql: string; params?: (string | number | null)[] }[] = [
    { sql: `DELETE FROM transactions` },
    { sql: `DELETE FROM monthly_configs` },
    { sql: `DELETE FROM fx_exchanges` },
    { sql: `DELETE FROM offline_currency_rates` },
    { sql: `DELETE FROM live_fx_rates` },
    { sql: `DELETE FROM dca_executions` },
    { sql: `DELETE FROM dca_plans` },
    { sql: `DELETE FROM investment_trades` },
    { sql: `DELETE FROM investment_assets` },
  ];

  let restored = 0;

  for (const r of t.monthly_configs ?? []) {
    statements.push({
      sql: `INSERT INTO monthly_configs (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.year_month),
        Number(r.sgd_to_cny_rate),
        Number(r.hkd_to_cny_rate),
        Number(r.usd_to_cny_rate),
        Number(r.budget_cny_minor),
        Number(r.carryover_minor ?? 0),
        String(r.note ?? ''),
      ],
    });
  }

  for (const r of t.offline_currency_rates ?? []) {
    statements.push({
      sql: `INSERT INTO offline_currency_rates (currency, manual_rate_cny, use_holding_cost, updated_at)
            VALUES (?, ?, ?, ?)`,
      params: [
        String(r.currency),
        Number(r.manual_rate_cny),
        Number(r.use_holding_cost ?? 1),
        String(r.updated_at ?? getTodayIso()),
      ],
    });
  }

  for (const r of t.transactions ?? []) {
    statements.push({
      sql: `INSERT INTO transactions
            (id, tx_date, tx_type, amount_minor, currency, fx_rate_used, amount_cny_minor,
             refunded_amount_minor, refunded_cny_minor, refund_details_json,
             import_source, external_order_id, merchant_order_id, counterparty,
             category_id, quick_tag, account_id, target_account_id, is_settled, in_budget, is_custodial, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.tx_date),
        String(r.tx_type),
        Number(r.amount_minor),
        String(r.currency),
        Number(r.fx_rate_used),
        Number(r.amount_cny_minor),
        Number(r.refunded_amount_minor ?? 0),
        Number(r.refunded_cny_minor ?? 0),
        String(r.refund_details_json ?? '[]'),
        String(r.import_source ?? ''),
        String(r.external_order_id ?? ''),
        String(r.merchant_order_id ?? ''),
        String(r.counterparty ?? ''),
        String(r.category_id),
        String(r.quick_tag ?? ''),
        String(r.account_id),
        r.target_account_id !== null && r.target_account_id !== undefined
          ? String(r.target_account_id)
          : null,
        Number(r.is_settled ?? 1),
        Number(r.in_budget ?? 1),
        Number(r.is_custodial ?? 0),
        String(r.note ?? ''),
        String(r.created_at ?? new Date().toISOString()),
      ],
    });
    restored++;
  }

  for (const r of t.fx_exchanges ?? []) {
    statements.push({
      sql: `INSERT INTO fx_exchanges (id, exchange_date, from_currency, from_amount_minor, to_currency, to_amount_minor, exchange_rate, quote_base_currency, cny_cost_delta_minor, channel, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.exchange_date),
        String(r.from_currency),
        Number(r.from_amount_minor),
        String(r.to_currency),
        Number(r.to_amount_minor),
        Number(r.exchange_rate),
        String(r.quote_base_currency),
        Number(r.cny_cost_delta_minor ?? 0),
        String(r.channel ?? ''),
        String(r.note ?? ''),
        String(r.created_at ?? new Date().toISOString()),
      ],
    });
    restored++;
  }

  for (const r of t.investment_assets ?? []) {
    statements.push({
      sql: `INSERT INTO investment_assets (id, asset_class, symbol, name, market, currency, quantity, avg_cost_price, extra_fee_total, current_price, target_cap_cny, strategy_note, quote_key, quote_source, price_updated_at, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.asset_class),
        String(r.symbol ?? ''),
        String(r.name),
        String(r.market),
        String(r.currency),
        Number(r.quantity),
        Number(r.avg_cost_price),
        Number(r.extra_fee_total ?? 0),
        Number(r.current_price),
        r.target_cap_cny !== null && r.target_cap_cny !== undefined
          ? Number(r.target_cap_cny)
          : null,
        String(r.strategy_note ?? ''),
        String(r.quote_key ?? ''),
        String(r.quote_source ?? ''),
        String(r.price_updated_at ?? getTodayIso()),
        Number(r.sort_order ?? 0),
      ],
    });
    restored++;
  }

  for (const r of t.live_fx_rates ?? []) {
    statements.push({
      sql: `INSERT INTO live_fx_rates (currency, selling_rate_cny, buying_rate_cny, source_bank, published_at, fetched_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.currency),
        Number(r.selling_rate_cny),
        Number(r.buying_rate_cny ?? r.selling_rate_cny),
        String(r.source_bank ?? ''),
        String(r.published_at ?? ''),
        String(r.fetched_at ?? new Date().toISOString()),
      ],
    });
  }

  for (const r of t.dca_plans ?? []) {
    statements.push({
      sql: `INSERT INTO dca_plans (id, target_asset_id, cash_asset_id, amount_per_day, fee_per_trade, start_date, last_executed_date, enabled, total_executed_count, total_executed_amt, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.target_asset_id),
        String(r.cash_asset_id),
        Number(r.amount_per_day),
        Number(r.fee_per_trade ?? 0),
        String(r.start_date),
        r.last_executed_date !== null && r.last_executed_date !== undefined
          ? String(r.last_executed_date)
          : null,
        Number(r.enabled ?? 1),
        Number(r.total_executed_count ?? 0),
        Number(r.total_executed_amt ?? 0),
        String(r.note ?? ''),
        String(r.created_at ?? new Date().toISOString()),
      ],
    });
    restored++;
  }

  for (const r of t.dca_executions ?? []) {
    statements.push({
      sql: `INSERT INTO dca_executions (id, plan_id, trade_date, target_asset_id, cash_asset_id, deducted_cash_amount, invested_amount, fee, unit_price, purchased_quantity, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.plan_id),
        String(r.trade_date),
        String(r.target_asset_id),
        String(r.cash_asset_id),
        Number(r.deducted_cash_amount),
        Number(r.invested_amount),
        Number(r.fee ?? 0),
        Number(r.unit_price),
        Number(r.purchased_quantity),
        String(r.created_at ?? new Date().toISOString()),
      ],
    });
  }

  for (const r of t.investment_trades ?? []) {
    statements.push({
      sql: `INSERT INTO investment_trades (id, asset_id, trade_date, action, quantity, unit_price, fee, realized_pnl, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        String(r.id),
        String(r.asset_id),
        String(r.trade_date),
        String(r.action),
        Number(r.quantity),
        Number(r.unit_price),
        Number(r.fee ?? 0),
        Number(r.realized_pnl ?? 0),
        String(r.note ?? ''),
        String(r.created_at ?? new Date().toISOString()),
      ],
    });
  }

  await db.executeBatch(statements);
  return restored;
}
