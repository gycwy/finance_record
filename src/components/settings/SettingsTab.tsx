import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  Database,
  Download,
  FileSpreadsheet,
  FileUp,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { clearAllUserData, loadSampleDemoData } from '../../db/demoSeed';
import {
  type CategoryBreakdownItem,
  type ChannelBreakdownItem,
  type MonthlyTrendItem,
  getCategoryBreakdown,
  getChannelBreakdown,
  getMonthlyTrend,
} from '../../services/analyticsService';
import {
  exportFullBackupJson,
  importExcelFile,
  restoreFullBackupJson,
} from '../../services/excelService';
import { saveAppSetting } from '../../services/ledgerService';
import type { AppSettings, PnLColorScheme } from '../../types/finance';
import { formatMoney, formatMonthLabel, getTodayIso } from '../../utils/format';

interface SettingsTabProps {
  yearMonth: string;
  settings: AppSettings;
  onOpenBillImport: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  yearMonth,
  settings,
  onOpenBillImport,
  onRefresh,
  onToast,
}) => {
  const [categories, setCategories] = useState<CategoryBreakdownItem[]>([]);
  const [channels, setChannels] = useState<ChannelBreakdownItem[]>([]);
  const [trend, setTrend] = useState<MonthlyTrendItem[]>([]);
  const [busy, setBusy] = useState<boolean>(false);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);

  const excelInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      getCategoryBreakdown(yearMonth),
      getChannelBreakdown(yearMonth),
      getMonthlyTrend(6),
    ]).then(([cats, chs, tr]) => {
      if (!mounted) return;
      setCategories(cats);
      setChannels(chs);
      setTrend(tr);
    });
    return () => {
      mounted = false;
    };
  }, [yearMonth, settings]);

  const handleToggleColorScheme = async (scheme: PnLColorScheme) => {
    await saveAppSetting('pnlColorScheme', scheme);
    await onRefresh();
    onToast(
      scheme === 'CN_RED_UP'
        ? '已切换为红涨绿跌 (国内习惯)'
        : '已切换为绿涨红跌 (国际习惯)'
    );
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const res = await importExcelFile(file);
      await onRefresh();
      onToast(res.details, res.workbookKind === 'UNKNOWN' ? 'error' : 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导入 Excel 失败', 'error');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleExportJson = async () => {
    setBusy(true);
    try {
      const json = await exportFullBackupJson();
      const fileName = `wealth_ledger_backup_${getTodayIso()}.json`;

      if (Capacitor.isNativePlatform()) {
        const res = await Filesystem.writeFile({
          path: fileName,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: '导出个人财务备份',
          text: '本地 SQLite 全量备份文件',
          url: res.uri,
        });
      } else {
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
      onToast(`已导出备份文件 ${fileName}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出备份失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const count = await restoreFullBackupJson(text);
      await onRefresh();
      onToast(`已恢复备份，共还原 ${count} 条记录`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '恢复备份失败', 'error');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    try {
      await loadSampleDemoData();
      await onRefresh();
      onToast('已填充示例账单、换汇与股票黄金数据');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '填充演示数据失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setBusy(true);
    try {
      await clearAllUserData();
      setConfirmClear(false);
      await onRefresh();
      onToast('已清空所有业务流水与持仓');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      <div className="pt-1">
        <h1 className="text-lg font-bold text-slate-900">统计与数据管理</h1>
        <p className="text-xs text-slate-500">
          {formatMonthLabel(yearMonth)} 消费分析 · 本地 SQLite 离线优先 · v1.0.4
        </p>
      </div>

      {/* Monthly Spending Trend Chart */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <BarChart3 className="w-4 h-4 text-teal-700" />
            <span>近月日常开支趋势 (CNY)</span>
          </div>
          <span className="text-[11px] text-slate-400">不含房租学费</span>
        </div>

        {trend.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-8">
            记账或导入历史表格后自动展示月度趋势柱状图
          </p>
        ) : (
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: '#94A3B8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(value: number) => [formatMoney(value, 'CNY'), '日常净开支']}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="dailyCny" fill="#0F766E" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Category Breakdown */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            {formatMonthLabel(yearMonth)} 日常分类占比
          </h2>
          <span className="text-xs text-slate-400">{categories.length} 类</span>
        </div>

        {categories.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">本月暂无日常分类支出</p>
        ) : (
          <div className="space-y-2.5">
            {categories.map((item) => (
              <div key={item.categoryId} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800">
                    {item.name}{' '}
                    <span className="text-slate-400">({item.count}笔)</span>
                  </span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatMoney(item.amountCny, 'CNY')}{' '}
                    <span className="text-slate-400 font-normal">
                      {(item.ratio * 100).toFixed(1)}%
                    </span>
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-teal-700"
                    style={{ width: `${Math.max(2, item.ratio * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Payment Channel Breakdown */}
      {channels.length > 0 && (
        <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-900">本月渠道支出分布</h2>
          <div className="divide-y divide-slate-100">
            {channels.map((ch) => (
              <div
                key={ch.accountId}
                className="py-2 flex items-center justify-between text-xs"
              >
                <span className="text-slate-700 font-medium">
                  {ch.name} ({ch.count}笔)
                </span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {formatMoney(ch.amountCny, 'CNY')}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Excel Import & Offline SQLite Backup */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Database className="w-4 h-4 text-teal-700" />
          <span>离线表格导入与本地备份</span>
        </div>
        <p className="text-xs text-slate-500 leading-relaxed">
          支持一键离线导入官方「微信支付账单」「支付宝交易明细」（自动区分收入/支出并合并同笔后续退款），也支持导入《degree留学费用.xlsx》《个人汇率计算.xlsx》《基金计算.xlsx》，全部在本地完成不上传云端。
        </p>

        <input
          ref={excelInputRef}
          type="file"
          accept={
            Capacitor.isNativePlatform()
              ? '*/*'
              : '.xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          }
          onChange={handleExcelUpload}
          className="hidden"
        />
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json"
          onChange={handleRestoreJson}
          className="hidden"
        />

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onOpenBillImport}
            className="w-full py-3 px-4 rounded-2xl bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-teal-800 disabled:opacity-50"
          >
            <FileUp className="w-4 h-4 text-teal-100" />
            <span>一键导入微信 / 支付宝账单 (.csv / .xlsx)</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => excelInputRef.current?.click()}
            className="w-full py-3 px-4 rounded-2xl bg-slate-900 text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-slate-800 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-teal-400" />
            <span>一键导入 Excel 账单 / 汇率表 / 基金表 (.xlsx)</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleExportJson}
              className="py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-100"
            >
              <Download className="w-3.5 h-3.5 text-teal-700" />
              <span>导出 JSON 备份</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => jsonInputRef.current?.click()}
              className="py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-100"
            >
              <Upload className="w-3.5 h-3.5 text-teal-700" />
              <span>从备份恢复</span>
            </button>
          </div>
        </div>
      </section>

      {/* Display Preferences & Demo Tools */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">偏好设置与工具</h2>

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-700">理财盈亏配色</span>
          <div className="flex gap-1 p-1 rounded-xl bg-slate-100">
            <button
              type="button"
              onClick={() => handleToggleColorScheme('CN_RED_UP')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                settings.pnlColorScheme === 'CN_RED_UP'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              红涨绿跌
            </button>
            <button
              type="button"
              onClick={() => handleToggleColorScheme('INTL_GREEN_UP')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                settings.pnlColorScheme === 'INTL_GREEN_UP'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              绿涨红跌
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleLoadDemo}
            className="py-2.5 px-3 rounded-xl border border-teal-200 bg-teal-50 text-teal-800 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-teal-100"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>填充体验数据</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleClearAll}
            onBlur={() => setConfirmClear(false)}
            className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
              confirmClear
                ? 'bg-red-600 border-red-600 text-white'
                : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{confirmClear ? '再点一次确认清空' : '清空全部记录'}</span>
          </button>
        </div>
      </section>
    </div>
  );
};
