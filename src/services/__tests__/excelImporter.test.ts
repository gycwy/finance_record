import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryTestDb } from '../../db/sqliteAdapter';
import { importExcelFile } from '../excelService';
import { getForeignHoldingPools, listFxExchanges } from '../fxService';
import { listAllTransactions } from '../ledgerService';
import { listInvestmentAssets } from '../portfolioService';

function buildMemoryXlsxFile(
  sheets: Record<string, unknown[][]>,
  fileName: string
): File {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return {
    name: fileName,
    arrayBuffer: async () => out,
  } as unknown as File;
}

describe('Offline Excel Importer (Synthetic Workbooks)', () => {
  beforeEach(async () => {
    await createInMemoryTestDb();
  });

  it('imports FX workbook and calculates SGD & USD weighted holding cost pools', async () => {
    const fxFile = buildMemoryXlsxFile(
      {
        Sheet1: [
          ['日期', '人民币金额', '汇率', '新加坡元金额'],
          ['2026-01-10', 10800, 5.4, 2000],
          ['2026-02-10', -1060, 5.3, -200],
          ['2026-03-10', 5300, 5.3, 1000],
        ],
        美元: [
          ['日期', '人民币金额', '汇率', '美元金额'],
          ['2026-04-01', 7150, 7.15, 1000],
        ],
      },
      'fx_sample.xlsx'
    );

    const result = await importExcelFile(fxFile);
    expect(result.workbookKind).toBe('FX');
    expect(result.importedFxRecords).toBe(4);

    const exchanges = await listFxExchanges();
    expect(exchanges.length).toBe(4);

    const pools = await getForeignHoldingPools();
    // SGD net = 2000 - 200 + 1000 = 2800, net CNY = 10800 - 1060 + 5300 = 15040
    expect(pools.SGD.netForeignAmount).toBeCloseTo(2800, 1);
    expect(pools.SGD.netCnyCost).toBeCloseTo(15040, 1);
    expect(pools.SGD.avgCostRateCny).toBeCloseTo(15040 / 2800, 3);
    expect(pools.USD.netForeignAmount).toBe(1000);
    expect(pools.USD.avgCostRateCny).toBe(7.15);
  });

  it('imports multi-currency expense ledger and income sheets cleanly', async () => {
    const ledgerFile = buildMemoryXlsxFile(
      {
        '2026年10月': [
          ['日期', '生活费（新币）', '生活费（人民币）', '学费，房租', '用途', '是否入账', '渠道', '花费总计（按5.34汇率）', '备注'],
          ['2026-10-01', 12, null, null, '吃饭', '是', '工行本地卡', 64.08, ''],
          ['2026-10-02', null, 45.5, null, '拼多多购物', '是', '微信零钱通', 45.5, ''],
          ['2026-10-03', null, null, 2000, '房租', '否', '工行本地卡', 0, ''],
          ['2026-10-04', null, -20, null, '拼多多退款', '是', '微信零钱通', -20, ''],
        ],
        '2026年度收入': [
          ['2026收入来源', '金额', '时间', '备注'],
          ['生活费转账', 10000, '20260115', ''],
          ['家庭款项', 50000, '20260201', '代管'],
        ],
      },
      'ledger_sample.xlsx'
    );

    const result = await importExcelFile(ledgerFile);
    expect(result.workbookKind).toBe('LEDGER');
    expect(result.importedTransactions).toBe(6);

    const allTx = await listAllTransactions();
    expect(allTx.length).toBe(6);
    expect(allTx.some((t) => t.txType === 'FIXED_LARGE' && !t.inBudget)).toBe(true);
    expect(allTx.some((t) => t.txType === 'REFUND')).toBe(true);
    expect(allTx.some((t) => t.txType === 'INCOME' && t.isCustodial)).toBe(true);
  });

  it('imports fund holdings workbook cleanly', async () => {
    const fundFile = buildMemoryXlsxFile(
      {
        Sheet1: [
          ['名称', '编号', '初始值', '备注'],
          ['示例成长混合C', '011452', 3200, '10个点清仓'],
          ['示例指数联接C', '025833', 1500, '定投'],
        ],
      },
      'fund_sample.xlsx'
    );

    const result = await importExcelFile(fundFile);
    expect(result.workbookKind).toBe('FUND');
    expect(result.importedAssets).toBe(2);

    const assets = await listInvestmentAssets();
    expect(assets.length).toBe(2);
  });
});
