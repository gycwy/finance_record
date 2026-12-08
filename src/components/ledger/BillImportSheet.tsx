import React, { useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  CornerDownRight,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { getAccountById, getCategoryById } from '../../constants/presets';
import {
  type BillCommitResult,
  type BillParsePreview,
  commitBillImport,
  parseWechatOrAlipayBill,
} from '../../services/billImportService';
import { formatMoney, fromMinor } from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';

interface BillImportSheetProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: BillCommitResult) => Promise<void>;
  onError: (message: string) => void;
}

type PreviewFilter = 'ALL' | 'EXPENSE' | 'INCOME' | 'REFUNDED';

export const BillImportSheet: React.FC<BillImportSheetProps> = ({
  open,
  onClose,
  onImported,
  onError,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<BillParsePreview | null>(null);
  const [parsing, setParsing] = useState<boolean>(false);
  const [committing, setCommitting] = useState<boolean>(false);
  const [filter, setFilter] = useState<PreviewFilter>('ALL');
  const [incomeDeductsBudget, setIncomeDeductsBudget] = useState<boolean>(true);
  const [includeTransfers, setIncludeTransfers] = useState<boolean>(false);

  const resetAndClose = () => {
    setPreview(null);
    setFilter('ALL');
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    try {
      const parsed = await parseWechatOrAlipayBill(file);
      setPreview(parsed);
      setFilter('ALL');
    } catch (err) {
      onError(err instanceof Error ? err.message : '解析账单文件失败');
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const visibleItems = useMemo(() => {
    if (!preview) return [];
    return preview.items.filter((item) => {
      if (item.isDuplicate) return false;
      if (item.txType === 'TRANSFER' && !includeTransfers) return false;
      if (filter === 'EXPENSE') {
        return item.txType === 'EXPENSE' || item.txType === 'FIXED_LARGE';
      }
      if (filter === 'INCOME') {
        return item.txType === 'INCOME' || item.txType === 'REFUND';
      }
      if (filter === 'REFUNDED') {
        return item.refunds.length > 0 || item.txType === 'REFUND';
      }
      return true;
    });
  }, [preview, filter, includeTransfers]);

  const totalActionableCount = useMemo(() => {
    if (!preview) return 0;
    const newTxCount = preview.items.filter(
      (i) => !i.isDuplicate && (includeTransfers || i.txType !== 'TRANSFER')
    ).length;
    return newTxCount + preview.dbRefundAttachments.length;
  }, [preview, includeTransfers]);

  const handleConfirmImport = async () => {
    if (!preview) return;
    setCommitting(true);
    try {
      const result = await commitBillImport(preview, {
        includeTransfers,
        incomeDeductsBudget,
      });
      await onImported(result);
      resetAndClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '导入账单失败');
    } finally {
      setCommitting(false);
    }
  };

  // Android WebView sometimes greys out .csv files when MIME filters are narrow; allow all files natively and validate in parser.
  const fileAccept = Capacitor.isNativePlatform()
    ? '*/*'
    : '.csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  return (
    <ModalSheet
      open={open}
      title="微信 / 支付宝账单一键导入"
      subtitle="纯本地离线解析，自动区分收入/支出，同笔后续退款合并记录"
      onClose={resetAndClose}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={fileAccept}
        onChange={handleFileChange}
        className="hidden"
      />

      {!preview ? (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs text-slate-600 leading-relaxed">
            <div className="font-semibold text-slate-900">
              如何导出官方账单文件？
            </div>
            <div className="space-y-1.5">
              <div className="flex items-start gap-2">
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0 mt-0.5">
                  微信
                </span>
                <span>
                  我 → 服务 → 钱包 → 账单 → 常见问题 → 下载账单 → 用于个人对账（支持
                  <code className="mx-0.5 text-slate-800">.csv</code>与
                  <code className="mx-0.5 text-slate-800">.xlsx</code>）
                </span>
              </div>
              <div className="flex items-start gap-2">
                <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold shrink-0 mt-0.5">
                  支付宝
                </span>
                <span>
                  我的 → 账单 → 右上角「…」→ 开具交易流水证明 → 用于个人对账（自动识别
                  GBK / UTF-8 编码）
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-teal-50/80 border border-teal-200/80 p-3.5 space-y-1.5 text-xs text-teal-900">
            <div className="font-semibold flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-teal-700" />
              <span>智能退款合并与去重特性</span>
            </div>
            <ul className="space-y-1 text-[11px] text-teal-800 list-disc pl-4">
              <li>自动区分「支出」与「收入」，默认忽略零钱通/余额宝互转与未支付订单</li>
              <li>同一笔消费后续产生的全额/部分/多次退款，将自动关联记录在同一笔账单内</li>
              <li>支持跨月账单自动关联此前已导入的历史原账单，且按订单号防重复导入</li>
            </ul>
          </div>

          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-3.5 px-4 rounded-2xl bg-slate-900 text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-slate-800 disabled:opacity-50"
          >
            {parsing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin text-teal-400" />
                <span>正在离线解析账单...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4 text-teal-400" />
                <span>选择微信 / 支付宝账单文件 (.csv / .xlsx)</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Detected Platform & File Banner */}
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-900 text-white p-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                    preview.platform === 'WECHAT'
                      ? 'bg-emerald-500 text-white'
                      : 'bg-sky-500 text-white'
                  }`}
                >
                  {preview.platform === 'WECHAT' ? '微信支付账单' : '支付宝账单'}
                </span>
                {preview.dateRange && (
                  <span className="text-[11px] text-slate-300 tabular-nums">
                    {preview.dateRange.start} ~ {preview.dateRange.end}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-400 truncate mt-1">
                {preview.fileName}
              </div>
            </div>
            <button
              type="button"
              disabled={parsing || committing}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 text-slate-200 text-[11px] font-medium hover:bg-slate-700 shrink-0"
            >
              换文件
            </button>
          </div>

          {/* Summary 3-Card Strip: Expense / Income / Linked Refunds */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-2.5">
              <div className="flex items-center gap-1 text-[11px] text-slate-500">
                <ArrowUpRight className="w-3 h-3 text-slate-700" />
                <span>支出 ({preview.summary.expenseCount}笔)</span>
              </div>
              <div className="text-sm font-bold text-slate-900 tabular-nums mt-1">
                {formatMoney(preview.summary.expenseNetCny, 'CNY')}
              </div>
              {preview.summary.expenseGrossCny !== preview.summary.expenseNetCny && (
                <div className="text-[10px] text-slate-400 tabular-nums line-through">
                  原 {formatMoney(preview.summary.expenseGrossCny, 'CNY')}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-teal-50/70 border border-teal-200/80 p-2.5">
              <div className="flex items-center gap-1 text-[11px] text-teal-800">
                <ArrowDownLeft className="w-3 h-3 text-teal-700" />
                <span>收入 ({preview.summary.incomeCount}笔)</span>
              </div>
              <div className="text-sm font-bold text-teal-800 tabular-nums mt-1">
                +{formatMoney(preview.summary.incomeTotalCny, 'CNY')}
              </div>
              {preview.summary.standaloneRefundCount > 0 && (
                <div className="text-[10px] text-teal-700 tabular-nums">
                  另含独立退 {preview.summary.standaloneRefundCount} 笔
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-amber-50/80 border border-amber-200/80 p-2.5">
              <div className="flex items-center gap-1 text-[11px] text-amber-900">
                <Link2 className="w-3 h-3 text-amber-700" />
                <span>同笔退款</span>
              </div>
              <div className="text-sm font-bold text-amber-900 tabular-nums mt-1">
                {preview.summary.linkedRefundCount} 笔
              </div>
              <div className="text-[10px] text-amber-800 tabular-nums">
                退回 {formatMoney(preview.summary.linkedRefundTotalCny, 'CNY')}
              </div>
            </div>
          </div>

          {/* Deduplication / Cross-File Refund Match Notices */}
          {(preview.summary.duplicateCount > 0 ||
            preview.summary.attachedToExistingCount > 0) && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 space-y-1">
              {preview.summary.attachedToExistingCount > 0 && (
                <div className="text-teal-800 font-medium">
                  · 检测到 {preview.summary.attachedToExistingCount}{' '}
                  笔跨账单后续退款，将自动合并到已有历史原账单中
                </div>
              )}
              {preview.summary.duplicateCount > 0 && (
                <div>
                  · 已自动跳过 {preview.summary.duplicateCount} 笔重复导入记录
                </div>
              )}
            </div>
          )}

          {/* Import Options */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setIncomeDeductsBudget((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                incomeDeductsBudget
                  ? 'bg-teal-50 border-teal-300 text-teal-800'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              {incomeDeductsBudget
                ? '收入: 抵扣月计总支出'
                : '收入: 仅记收入 (不抵扣支出)'}
            </button>
            {preview.summary.transferCount > 0 && (
              <button
                type="button"
                onClick={() => setIncludeTransfers((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                  includeTransfers
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                {includeTransfers
                  ? `含互转/中性交易 (${preview.summary.transferCount}笔)`
                  : `已忽略互转/中性 (${preview.summary.transferCount}笔)`}
              </button>
            )}
          </div>

          {/* Filter Pills for Preview List */}
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'ALL', label: `全部待导入 (${totalActionableCount})` },
                { id: 'EXPENSE', label: `支出 (${preview.summary.expenseCount})` },
                {
                  id: 'INCOME',
                  label: `收入 (${preview.summary.incomeCount + preview.summary.standaloneRefundCount})`,
                },
                {
                  id: 'REFUNDED',
                  label: `含退款 (${preview.summary.linkedRefundCount + preview.summary.standaloneRefundCount})`,
                },
              ] as { id: PreviewFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Preview Scrollable List */}
          <div className="max-h-64 overflow-y-auto rounded-2xl border border-slate-200 divide-y divide-slate-100 bg-white">
            {/* Existing DB Cross-File Refund Attachments */}
            {(filter === 'ALL' || filter === 'REFUNDED') &&
              preview.dbRefundAttachments.map((att, idx) => (
                <div
                  key={`dbatt-${att.targetTxId}-${idx}`}
                  className="p-3 bg-teal-50/40 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-bold shrink-0">
                        关联历史原单
                      </span>
                      <span className="font-semibold text-slate-900 truncate">
                        {att.targetQuickTag}
                      </span>
                    </div>
                    <span className="font-bold text-teal-700 tabular-nums shrink-0">
                      退 {formatMoney(fromMinor(att.refund.amountMinor), 'CNY')}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-1">
                    <CornerDownRight className="w-3 h-3 text-teal-600 shrink-0" />
                    <span className="truncate">
                      原单 {att.targetTxDate} ({formatMoney(fromMinor(att.targetAmountMinor), 'CNY')})
                      {' → '}
                      {att.refund.refundDate} 退款
                    </span>
                  </div>
                </div>
              ))}

            {visibleItems.length === 0 && preview.dbRefundAttachments.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                当前筛选下暂无待导入记录
              </div>
            ) : (
              visibleItems.slice(0, 80).map((item) => {
                const cat = getCategoryById(item.categoryId);
                const acc = getAccountById(item.accountId);
                const isIncome =
                  item.txType === 'INCOME' || item.txType === 'REFUND';
                const hasRefund = item.refundedAmountMinor > 0;
                const netMinor = Math.max(
                  0,
                  item.amountMinor - item.refundedAmountMinor
                );

                return (
                  <div key={item.tempId} className="p-3 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                              isIncome
                                ? 'bg-teal-50 text-teal-700'
                                : item.txType === 'TRANSFER'
                                  ? 'bg-slate-100 text-slate-600'
                                  : 'bg-slate-900 text-white'
                            }`}
                          >
                            {item.txType === 'INCOME'
                              ? '收入'
                              : item.txType === 'REFUND'
                                ? '独立退款'
                                : item.txType === 'TRANSFER'
                                  ? '互转'
                                  : '支出'}
                          </span>
                          <span className="font-semibold text-slate-900 truncate">
                            {item.quickTag}
                          </span>
                          {hasRefund && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold shrink-0">
                              {netMinor === 0
                                ? '已全额退款'
                                : `已退 ${formatMoney(fromMinor(item.refundedAmountMinor), 'CNY')}`}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {item.txDate} · {cat.name} · {acc.name}
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div
                          className={`font-bold ${
                            isIncome
                              ? 'text-teal-700'
                              : hasRefund && netMinor === 0
                                ? 'text-slate-400'
                                : 'text-slate-900'
                          }`}
                        >
                          {isIncome ? '+' : item.txType === 'TRANSFER' ? '' : '-'}
                          {formatMoney(fromMinor(netMinor), 'CNY')}
                        </div>
                        {hasRefund && (
                          <div className="text-[10px] text-slate-400 line-through">
                            原 {formatMoney(fromMinor(item.amountMinor), 'CNY')}
                          </div>
                        )}
                      </div>
                    </div>

                    {item.refunds.length > 0 && (
                      <div className="pl-2 space-y-0.5 border-l-2 border-amber-300">
                        {item.refunds.map((rf, i) => (
                          <div
                            key={`${item.tempId}-rf-${i}`}
                            className="flex items-center justify-between gap-2 text-[11px] text-amber-900"
                          >
                            <span className="truncate">
                              {rf.refundDate} 退款 · {rf.note}
                            </span>
                            <span className="font-semibold tabular-nums shrink-0">
                              +{formatMoney(fromMinor(rf.amountMinor), 'CNY')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {visibleItems.length > 80 && (
              <div className="p-2.5 text-center text-[11px] text-slate-400 bg-slate-50">
                仅预览前 80 条，确认导入时将写入全部 {totalActionableCount} 项
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={committing || totalActionableCount === 0}
            onClick={handleConfirmImport}
            className="w-full py-3.5 rounded-2xl bg-teal-700 text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-teal-800 disabled:opacity-45"
          >
            {committing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>正在写入本地账本...</span>
              </>
            ) : totalActionableCount === 0 ? (
              <>
                <FileSpreadsheet className="w-4 h-4" />
                <span>所有记录均已导入（无需重复写入）</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>一键导入 ({totalActionableCount} 项)</span>
              </>
            )}
          </button>
        </div>
      )}
    </ModalSheet>
  );
};
