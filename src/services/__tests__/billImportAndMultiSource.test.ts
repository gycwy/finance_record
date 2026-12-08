import * as XLSX from 'xlsx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    CapacitorHttp: {
      ...actual.CapacitorHttp,
      get: vi.fn(),
    },
  };
});

import { createInMemoryTestDb } from '../../db/sqliteAdapter';
import {
  getCategoryBreakdown,
  getChannelBreakdown,
  getMonthlyTrend,
} from '../analyticsService';
import {
  commitBillImport,
  decodeBillCsvBytes,
  parseWechatOrAlipayBill,
  type BillFileLike,
} from '../billImportService';
import {
  exportFullBackupJson,
  importExcelFile,
  restoreFullBackupJson,
} from '../excelService';
import {
  addRefundToTransaction,
  createTransaction,
  getMonthlyBudgetSummary,
  listAllTransactions,
  removeRefundFromTransaction,
  updateMonthlyConfig,
} from '../ledgerService';
import {
  createInvestmentAsset,
  getPortfolioSummary,
  listInvestmentAssets,
  refreshPortfolioLivePrices,
} from '../portfolioService';
import {
  buildTencentLookupCandidates,
  buildTencentQueryCandidates,
  isQuoteKeyConsistentWithSymbol,
  lookupSymbolLiveQuoteCandidates,
} from '../quoteService';
import { toMinor } from '../../utils/format';

function buildCsvFile(content: string, name: string, withUtf8Bom = true): BillFileLike {
  const encoder = new TextEncoder();
  const body = encoder.encode(content);
  const bytes = withUtf8Bom
    ? new Uint8Array([0xef, 0xbb, 0xbf, ...body])
    : body;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return {
    name,
    arrayBuffer: async () => buf,
  };
}

function buildXlsxBillFile(rows: unknown[][], name: string): BillFileLike {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return {
    name,
    arrayBuffer: async () => out,
  };
}

describe('Multi-Source Same-Code Quote Resolution & Pinned Refresh', () => {
  beforeEach(async () => {
    await createInMemoryTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('discovers all matching sources for duplicate 6-digit CN codes and orders recommended ones first', async () => {
    expect(
      buildTencentLookupCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '000001',
      })
    ).toEqual(['jj000001', 'sh000001', 'sz000001', 'bj000001']);

    expect(
      buildTencentLookupCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '161725',
      })
    ).toEqual(['sz161725', 'jj161725', 'sh161725', 'bj161725']);

    // Build mock Tencent response containing ALL 3 real-world collisions for 000001:
    // jj000001 (华夏成长混合), sz000001 (平安银行 GP-A), sh000001 (上证指数 ZS)
    const szFields = new Array(65).fill('');
    szFields[0] = '51';
    szFields[1] = '平安银行';
    szFields[2] = '000001';
    szFields[3] = '11.45';
    szFields[4] = '11.30';
    szFields[61] = 'GP-A';

    const shFields = new Array(65).fill('');
    shFields[0] = '1';
    shFields[1] = '上证指数';
    shFields[2] = '000001';
    shFields[3] = '3412.50';
    shFields[4] = '3400.00';
    shFields[61] = 'ZS';

    const payloadText = [
      'v_jj000001="000001~华夏成长混合~0~0~~1.0230~3.5960~-0.67~2026-12-07~";',
      `v_sz000001="${szFields.join('~')}";`,
      `v_sh000001="${shFields.join('~')}";`,
      'v_bj000001="";',
    ].join('\n');

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.mocked(CapacitorHttp.get).mockResolvedValue({
      status: 200,
      url: 'https://qt.gtimg.cn/q=jj000001,sh000001,sz000001,bj000001',
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
      data: Buffer.from(payloadText, 'utf-8').toString('base64'),
    });

    const fundCandidates = await lookupSymbolLiveQuoteCandidates({
      assetClass: 'FUND',
      market: 'CN',
      symbol: '000001',
    });

    expect(fundCandidates.length).toBe(3);
    // Recommended mutual fund appears first, followed by same-code exchange matches
    expect(fundCandidates[0].matchedKey).toBe('jj000001');
    expect(fundCandidates[0].name).toBe('华夏成长混合');
    expect(fundCandidates[0].recommended).toBe(true);
    expect(fundCandidates[0].marketTag).toBe('公募净值 JJ');

    const keys = fundCandidates.map((c) => c.matchedKey);
    expect(keys).toContain('sz000001');
    expect(keys).toContain('sh000001');
    expect(fundCandidates.find((c) => c.matchedKey === 'sz000001')?.sourceLabel).toBe(
      '深交所A股实时行情'
    );
    expect(fundCandidates.find((c) => c.matchedKey === 'sh000001')?.sourceLabel).toBe(
      '上交所指数实时行情'
    );
  });

  it('persists pinned quoteKey and strictly refreshes from the user-chosen source on batch refresh', async () => {
    expect(isQuoteKeyConsistentWithSymbol('jj161725', '161725', 'CN')).toBe(true);
    expect(isQuoteKeyConsistentWithSymbol('jj161725', '510300', 'CN')).toBe(false);

    // Default for FUND 161725 prioritizes exchange sz161725,
    // but when user chooses off-exchange jj161725 it MUST pin strictly to jj161725.
    expect(
      buildTencentQueryCandidates({
        assetClass: 'FUND',
        market: 'CN',
        symbol: '161725',
        quoteKey: 'jj161725',
      })
    ).toEqual(['jj161725']);

    const lofOffExchange = await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '161725',
      name: '招商中证白酒指数(LOF)A',
      market: 'CN',
      currency: 'CNY',
      quantity: 1000,
      avgCostPrice: 0.8,
      currentPrice: 0.8,
      quoteKey: 'jj161725',
      quoteSource: '天天/腾讯公募基金净值',
    });

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const httpGetSpy = vi.mocked(CapacitorHttp.get);
    httpGetSpy.mockImplementation(async (opts) => {
      if (opts.url.includes('eastmoney')) {
        return {
          status: 200,
          url: opts.url,
          headers: { 'Content-Type': 'application/json' },
          data: { data: { f43: 76000, f59: 2 } },
        };
      }
      // Return BOTH sz161725 (0.850) and jj161725 (0.8125) to prove refresh uses pinned jj161725
      const text = [
        'v_sz161725="51~白酒基金LOF~161725~0.850~0.840";',
        'v_jj161725="161725~招商中证白酒指数(LOF)A~0~0~~0.8125~0.8125~0.50~2026-12-08~";',
      ].join('\n');
      return {
        status: 200,
        url: opts.url,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        data: Buffer.from(text, 'utf-8').toString('base64'),
      };
    });

    await refreshPortfolioLivePrices();
    expect(httpGetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://qt.gtimg.cn/q=jj161725',
      })
    );

    const summary = await getPortfolioSummary();
    const updated = summary.valuations.find(
      (v) => v.asset.id === lofOffExchange.id
    )!;
    expect(updated.asset.currentPrice).toBe(0.8125);
    expect(updated.asset.quoteKey).toBe('jj161725');
    expect(updated.asset.quoteSource).toBe('天天/腾讯公募基金净值');
  });
});

describe('WeChat & Alipay Bill One-Click Import & Linked Refunds', () => {
  beforeEach(async () => {
    await createInMemoryTestDb();
  });

  it('imports WeChat Pay CSV, separates income vs expense, and merges full & multiple partial refunds into original bills', async () => {
    const wechatCsv = [
      '微信支付账单明细,,,,,,,,','',
      '微信昵称：[测试用户],,,,,,,,',
      '起始时间：[2026-10-01 00:00:00] 终止时间：[2026-10-31 23:59:59],,,,,,,,',
      '----------------------微信支付账单明细列表--------------------,,,,,,,,',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注',
      '2026-10-02 12:10:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥18.50,零钱通,支付成功,420001\t,M1001\t,/',
      '2026-10-05 18:20:00,商户消费,拼多多平台商户,冬季羽绒服与卫衣合单,支出,¥120.00,零钱,已退款(￥70.00),420002\t,PDD-20261005-888\t,/',
      '2026-10-07 10:00:00,退款,拼多多平台商户,冬季羽绒服与卫衣合单,收入,¥40.00,零钱,已存入零钱,420003\t,PDD-20261005-888\t,部分退卫衣',
      '2026-10-09 11:30:00,退款,拼多多平台商户,冬季羽绒服与卫衣合单,收入,¥30.00,零钱,已存入零钱,420004\t,PDD-20261005-888\t,补退差价',
      '2026-10-10 09:00:00,商户消费,美团点评,美团买药订单,支出,¥55.00,中国工商银行储蓄卡(1234),已全额退款,420005\t,MT-999\t,/',
      '2026-10-10 14:00:00,美团-退款,美团点评,美团买药订单,/,¥55.00,中国工商银行储蓄卡(1234),已全额退款,420006\t,MT-999\t,/',
      '2026-10-12 20:00:00,微信红包,张三,聚餐AA红包,收入,¥80.00,零钱,已存入零钱,420007\t,/\t,/',
      '2026-10-15 08:00:00,零钱通转入,零钱通,转入零钱通,/,¥500.00,零钱,支付成功,420008\t,/\t,/',
    ].join('\n');

    const file = buildCsvFile(wechatCsv, '微信支付账单(20261001-20261031).csv', true);
    const preview = await parseWechatOrAlipayBill(file);

    expect(preview.platform).toBe('WECHAT');
    expect(preview.summary.expenseCount).toBe(3); // 18.5 + 120 + 55
    expect(preview.summary.expenseGrossCny).toBe(193.5);
    // Net expense = 18.5 + (120 - 40 - 30) + (55 - 55) = 18.5 + 50 + 0 = 68.5
    expect(preview.summary.expenseNetCny).toBe(68.5);
    expect(preview.summary.incomeCount).toBe(1); // 80 (refund rows were linked, NOT counted as income!)
    expect(preview.summary.incomeTotalCny).toBe(80);
    expect(preview.summary.linkedRefundCount).toBe(3); // 40 + 30 + 55
    expect(preview.summary.linkedRefundTotalCny).toBe(125);
    expect(preview.summary.transferCount).toBe(1);

    const committed = await commitBillImport(preview, {
      includeTransfers: false,
      incomeDeductsBudget: true,
    });
    expect(committed.insertedExpenseCount).toBe(3);
    expect(committed.insertedIncomeCount).toBe(1);
    expect(committed.linkedInFileRefundCount).toBe(3);
    expect(committed.insertedTransferCount).toBe(0);

    const txs = await listAllTransactions();
    expect(txs.length).toBe(4); // 3 expenses (with refunds embedded!) + 1 income

    const pddTx = txs.find((t) => t.externalOrderId === '420002')!;
    expect(pddTx.amountMinor).toBe(12000);
    expect(pddTx.refundedAmountMinor).toBe(7000);
    expect(pddTx.refunds.length).toBe(2);
    expect(pddTx.refunds[0].refundDate).toBe('2026-10-07');
    expect(pddTx.refunds[1].refundDate).toBe('2026-10-09');
    expect(pddTx.importSource).toBe('WECHAT');

    const mtTx = txs.find((t) => t.externalOrderId === '420005')!;
    expect(mtTx.amountMinor).toBe(5500);
    expect(mtTx.refundedAmountMinor).toBe(5500);
    expect(mtTx.refunds.length).toBe(1);

    // Budget & analytics reflect NET spend after linked refunds cleanly without double-counting
    await updateMonthlyConfig({
      yearMonth: '2026-10',
      sgdToCnyRate: 5.31,
      hkdToCnyRate: 0.92,
      usdToCnyRate: 7.15,
      budgetCnyMinor: toMinor(3000),
      carryoverMinor: 0,
      note: '',
    });
    const budget = await getMonthlyBudgetSummary('2026-10', '2026-10-20');
    expect(budget.spentInBudgetCny).toBe(68.5);
    expect(budget.linkedRefundCny).toBe(125);
    expect(budget.incomeDeductedCny).toBe(80);
    expect(budget.netDailySpentCny).toBe(-11.5); // 68.5 - 80

    const cats = await getCategoryBreakdown('2026-10');
    const shoppingCat = cats.find((c) => c.categoryId === 'shopping')!;
    expect(shoppingCat.amountCny).toBe(50); // 120 - 70
    // Fully refunded Meituan expense (¥0 net) should not inflate totals
    expect(cats.reduce((s, c) => s + c.amountCny, 0)).toBeCloseTo(68.5, 2);

    const channels = await getChannelBreakdown('2026-10');
    expect(channels.reduce((s, c) => s + c.amountCny, 0)).toBeCloseTo(68.5, 2);

    const trend = await getMonthlyTrend(6);
    expect(trend[0].dailyCny).toBeCloseTo(-11.5, 2);

    // Re-importing the exact same file skips 100% of records (idempotent dedup!)
    const preview2 = await parseWechatOrAlipayBill(file);
    expect(preview2.summary.expenseCount).toBe(0);
    expect(preview2.summary.incomeCount).toBe(0);
    expect(preview2.summary.duplicateCount).toBe(4);
  });

  it('decodes GBK Alipay CSV bytes, links 不计收支 refund rows, skips unpaid closed orders, and supports cross-month refunds', async () => {
    // 1. Test GBK decoding directly with real GBK bytes for "交易时间,收/支,金额"
    const gbkHeaderBytes = new Uint8Array([
      0xbd, 0xbb, 0xd2, 0xd7, 0xca, 0xb1, 0xbc, 0xe4, 0x2c, // 交易时间,
      0xca, 0xd5, 0x2f, 0xd6, 0xa7, 0x2c, // 收/支,
      0xbd, 0xf0, 0xb6, 0xee, // 金额
    ]);
    expect(decodeBillCsvBytes(gbkHeaderBytes)).toBe('交易时间,收/支,金额');

    // 2. Import October Alipay App CSV (with Alipay's real-world quirk: refunds have 收/支 = 不计收支)
    const octAlipayCsv = [
      '支付宝交易记录明细查询,,,,,,,,,,,',
      '------------------------------------------------------------------------,,,,,,,,,,,',
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注',
      '2026-10-04 13:05:10,数码电器,淘宝平台商户,tb@alipay.com,无线蓝牙耳机,支出,299.00,花呗,交易成功,202610042200140001,T200P001,',
      '2026-10-06 09:30:00,退款,淘宝平台商户,tb@alipay.com,退款-无线蓝牙耳机,不计收支,299.00,花呗,退款成功,202610042200140001_20261006,T200P001,',
      '2026-10-15 10:00:00,服饰装扮,优衣库官方旗舰店,uq@alipay.com,未付款外套,不计收支,199.00,,交易关闭,202610152200140002,T200P002,',
      '2026-10-20 06:00:00,投资理财,余额宝,yeb@alipay.com,余额宝-2026.10.20-收益发放,收入,12.34,余额宝,交易成功,202610202200140003,,',
      '2026-10-30 21:00:00,日用百货,天猫超市,tm@alipay.com,居家收纳箱套装,支出,150.00,余额宝,交易成功,202610302200140004,T200P004,',
    ].join('\n');

    const octPreview = await parseWechatOrAlipayBill(
      buildCsvFile(octAlipayCsv, 'alipay_record_202610.csv', false)
    );
    expect(octPreview.platform).toBe('ALIPAY');
    expect(octPreview.summary.expenseCount).toBe(2); // 299 + 150 (unpaid 199 skipped!)
    expect(octPreview.summary.expenseNetCny).toBe(150); // 299 fully refunded!
    expect(octPreview.summary.incomeCount).toBe(1); // 12.34
    expect(octPreview.summary.linkedRefundCount).toBe(1);

    await commitBillImport(octPreview, { incomeDeductsBudget: false });

    // 3. Import November Alipay CSV containing a SUBSEQUENT partial refund for Oct 30 purchase!
    const novAlipayCsv = [
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注',
      '2026-11-02 15:10:00,退款,天猫超市,tm@alipay.com,退款-居家收纳箱套装,不计收支,50.00,余额宝,退款成功,202610302200140004_20261102,T200P004,破损补退',
    ].join('\n');

    const novPreview = await parseWechatOrAlipayBill(
      buildCsvFile(novAlipayCsv, 'alipay_record_202611.csv', false)
    );
    expect(novPreview.dbRefundAttachments.length).toBe(1);
    expect(novPreview.dbRefundAttachments[0].targetQuickTag).toContain('天猫超市');
    expect(novPreview.summary.attachedToExistingCount).toBe(1);
    expect(novPreview.summary.standaloneRefundCount).toBe(0);

    const novResult = await commitBillImport(novPreview);
    expect(novResult.attachedToExistingCount).toBe(1);

    const allTxs = await listAllTransactions();
    const tmTx = allTxs.find((t) => t.externalOrderId === '202610302200140004')!;
    expect(tmTx.amountMinor).toBe(15000);
    expect(tmTx.refundedAmountMinor).toBe(5000);
    expect(tmTx.refunds.length).toBe(1);
    expect(tmTx.refunds[0].refundDate).toBe('2026-11-02');
    expect(tmTx.refunds[0].note).toContain('破损补退');

    // Re-importing November CSV skips already-attached refund (idempotent!)
    const novPreviewAgain = await parseWechatOrAlipayBill(
      buildCsvFile(novAlipayCsv, 'alipay_record_202611.csv', false)
    );
    expect(novPreviewAgain.dbRefundAttachments.length).toBe(0);
    expect(novPreviewAgain.summary.standaloneRefundCount).toBe(0);
  });

  it('upgrades status-inferred WeChat refund when actual refund row arrives later, and supports XLSX & manual refunds + JSON backup round-trip', async () => {
    // 1. WeChat XLSX bill where Oct 30 purchase shows "已退款(￥25.00)" but refund row is in Nov
    const octWechatXlsx = buildXlsxBillFile(
      [
        ['微信支付账单明细'],
        ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
        [46325.5, '商户消费', '盒马鲜生', '水果生鲜', '支出', '¥80.00', '零钱通', '已退款(￥25.00)', 'WX-OCT-1', 'HM-1030', '/'],
      ],
      'wechat_202610.xlsx'
    );
    const octRes = await importExcelFile(octWechatXlsx as unknown as File);
    expect(octRes.workbookKind).toBe('WECHAT');

    let all = await listAllTransactions();
    expect(all.length).toBe(1);
    expect(all[0].refundedAmountMinor).toBe(2500);
    expect(all[0].refunds[0].inferredFromStatus).toBe(true);

    // 2. Later bill brings the real refund row -> upgrades inferred placeholder WITHOUT double-counting!
    const novWechatCsv = buildCsvFile(
      [
        '交易时间,交易类型,交易对方,商品,收/支,金额(元)', '支付方式,当前状态,交易单号,商户单号,备注',
      ].join(',') +
        '\n' +
        '2026-11-01 09:00:00,退款,盒马鲜生,水果生鲜,收入,¥25.00,零钱通,已存入零钱,WX-NOV-R1,HM-1030,缺货退款',
      'wechat_202611.csv'
    );
    const novPreview = await parseWechatOrAlipayBill(novWechatCsv);
    expect(novPreview.dbRefundAttachments.length).toBe(1);
    expect(novPreview.dbRefundAttachments[0].replacesInferredRefundId).toBeTruthy();
    await commitBillImport(novPreview);

    all = await listAllTransactions();
    expect(all[0].refundedAmountMinor).toBe(2500); // Still 25.00, NOT 50.00!
    expect(all[0].refunds.length).toBe(1);
    expect(all[0].refunds[0].refundDate).toBe('2026-11-01');
    expect(all[0].refunds[0].externalOrderId).toBe('WX-NOV-R1');

    // 3. Manual subsequent refund add & remove on a manually logged transaction
    const manualTx = await createTransaction({
      txDate: '2026-11-05',
      txType: 'EXPENSE',
      amount: 200,
      currency: 'CNY',
      categoryId: 'shopping',
      quickTag: '淘宝买鞋',
      accountId: 'alipay_yeb',
    });
    const afterAdd = await addRefundToTransaction(manualTx.id, {
      refundDate: '2026-11-08',
      amount: 60,
      note: '价保退差价',
    });
    expect(afterAdd.refundedAmountMinor).toBe(6000);
    expect(afterAdd.refunds.length).toBe(1);

    // 4. Full JSON backup & restore preserves both linked refunds and pinned quoteKey
    await createInvestmentAsset({
      assetClass: 'FUND',
      symbol: '510300',
      name: '沪深300ETF',
      market: 'CN',
      currency: 'CNY',
      quantity: 100,
      avgCostPrice: 4,
      currentPrice: 4.1,
      quoteKey: 'jj510300',
      quoteSource: '天天/腾讯公募基金净值',
    });
    const backup = await exportFullBackupJson();
    await createInMemoryTestDb();
    await restoreFullBackupJson(backup);

    const restoredTxs = await listAllTransactions();
    const restoredManual = restoredTxs.find((t) => t.id === manualTx.id)!;
    expect(restoredManual.refundedAmountMinor).toBe(6000);
    expect(restoredManual.refunds[0].note).toBe('价保退差价');

    const restoredAssets = await listInvestmentAssets();
    expect(restoredAssets[0].quoteKey).toBe('jj510300');

    // Remove manual refund and verify zeroed cleanly
    const afterRemove = await removeRefundFromTransaction(
      manualTx.id,
      restoredManual.refunds[0].id
    );
    expect(afterRemove.refundedAmountMinor).toBe(0);
    expect(afterRemove.refunds.length).toBe(0);
  });
});
