import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownRight,
  FileUp,
  Home,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { getAccountById, getCategoryById } from '../../constants/presets';
import {
  getTransactionNetAmountMinor,
  getTransactionNetCnyMinor,
  toggleTransactionSettled,
  updateMonthlyConfig,
} from '../../services/ledgerService';
import type {
  MonthlyBudgetSummary,
  MonthlyConfig,
  TransactionRecord,
} from '../../types/finance';
import {
  formatDateHeading,
  formatMoney,
  formatMonthLabel,
  fromMinor,
  getDaysInMonth,
  shiftYearMonth,
  toMinor,
} from '../../utils/format';
import { CategoryIcon } from '../ui/CategoryIcon';
import { ModalSheet } from '../ui/ModalSheet';

interface LedgerTabProps {
  yearMonth: string;
  monthConfig: MonthlyConfig;
  summary: MonthlyBudgetSummary;
  transactions: TransactionRecord[];
  onChangeMonth: (ym: string) => void;
  onEditTransaction: (tx: TransactionRecord) => void;
  onOpenBillImport: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

type FilterMode = 'ALL' | 'DAILY' | 'INCOME' | 'REFUNDED' | 'FIXED' | 'UNSETTLED';

export const LedgerTab: React.FC<LedgerTabProps> = ({
  yearMonth,
  monthConfig,
  summary,
  transactions,
  onChangeMonth,
  onEditTransaction,
  onOpenBillImport,
  onRefresh,
  onToast,
}) => {
  const [filterMode, setFilterMode] = useState<FilterMode>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [budgetModalOpen, setBudgetModalOpen] = useState<boolean>(false);

  // Budget & Month Rate modal form state
  const [budgetInput, setBudgetInput] = useState<string>(
    String(fromMinor(monthConfig.budgetCnyMinor))
  );
  const [carryoverInput, setCarryoverInput] = useState<string>(
    String(fromMinor(monthConfig.carryoverMinor))
  );
  const [sgdRateInput, setSgdRateInput] = useState<string>(
    String(monthConfig.sgdToCnyRate)
  );
  const [hkdRateInput, setHkdRateInput] = useState<string>(
    String(monthConfig.hkdToCnyRate)
  );
  const [usdRateInput, setUsdRateInput] = useState<string>(
    String(monthConfig.usdToCnyRate)
  );

  const openBudgetModal = () => {
    setBudgetInput(String(fromMinor(monthConfig.budgetCnyMinor)));
    setCarryoverInput(String(fromMinor(monthConfig.carryoverMinor)));
    setSgdRateInput(String(monthConfig.sgdToCnyRate));
    setHkdRateInput(String(monthConfig.hkdToCnyRate));
    setUsdRateInput(String(monthConfig.usdToCnyRate));
    setBudgetModalOpen(true);
  };

  const handleSaveMonthConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const budgetVal = parseFloat(budgetInput);
    const carryVal = parseFloat(carryoverInput) || 0;
    const sgdRate = parseFloat(sgdRateInput);
    const hkdRate = parseFloat(hkdRateInput);
    const usdRate = parseFloat(usdRateInput);
    if (!Number.isFinite(budgetVal) || budgetVal < 0) {
      onToast('请输入有效的月预算金额', 'error');
      return;
    }
    if (sgdRate <= 0 || hkdRate <= 0 || usdRate <= 0) {
      onToast('汇率必须大于 0', 'error');
      return;
    }
    await updateMonthlyConfig({
      ...monthConfig,
      budgetCnyMinor: toMinor(budgetVal),
      carryoverMinor: toMinor(carryVal),
      sgdToCnyRate: sgdRate,
      hkdToCnyRate: hkdRate,
      usdToCnyRate: usdRate,
    });
    setBudgetModalOpen(false);
    await onRefresh();
    onToast('已更新当月预算与汇率');
  };

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (filterMode === 'DAILY') {
        if (!(tx.txType === 'EXPENSE' && tx.inBudget)) {
          return false;
        }
      } else if (filterMode === 'FIXED') {
        if (!(tx.txType === 'FIXED_LARGE' || (tx.txType === 'EXPENSE' && !tx.inBudget))) {
          return false;
        }
      } else if (filterMode === 'UNSETTLED') {
        if (tx.isSettled || getTransactionNetCnyMinor(tx) === 0) return false;
      } else if (filterMode === 'INCOME') {
        if (tx.txType !== 'INCOME' && tx.txType !== 'REFUND') return false;
      } else if (filterMode === 'REFUNDED') {
        if (tx.refundedAmountMinor <= 0 && tx.txType !== 'REFUND') return false;
      }

      if (!q) return true;
      const cat = getCategoryById(tx.categoryId);
      const acc = getAccountById(tx.accountId);
      const sourceText =
        tx.importSource === 'WECHAT'
          ? '微信账单'
          : tx.importSource === 'ALIPAY'
            ? '支付宝账单'
            : '';
      return (
        tx.quickTag.toLowerCase().includes(q) ||
        tx.note.toLowerCase().includes(q) ||
        tx.counterparty.toLowerCase().includes(q) ||
        sourceText.includes(q) ||
        cat.name.toLowerCase().includes(q) ||
        acc.name.toLowerCase().includes(q)
      );
    });
  }, [transactions, filterMode, searchQuery]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, { items: TransactionRecord[]; dailyCny: number }>();
    for (const tx of filteredTransactions) {
      const existing = groups.get(tx.txDate) ?? { items: [], dailyCny: 0 };
      existing.items.push(tx);
      if (tx.txType === 'EXPENSE' && tx.inBudget) {
        existing.dailyCny += fromMinor(getTransactionNetCnyMinor(tx));
      } else if (
        (tx.txType === 'REFUND' && tx.inBudget) ||
        (tx.txType === 'INCOME' && !tx.isCustodial && tx.inBudget)
      ) {
        existing.dailyCny -= fromMinor(tx.amountCnyMinor);
      }
      groups.set(tx.txDate, existing);
    }
    return Array.from(groups.entries());
  }, [filteredTransactions]);

  const budgetRatio =
    summary.budgetTotalCny > 0
      ? Math.min(100, Math.max(0, (summary.netDailySpentCny / summary.budgetTotalCny) * 100))
      : 0;
  const isOverBudget = summary.remainingCny < 0;

  const handleQuickToggleSettled = async (
    e: React.MouseEvent,
    tx: TransactionRecord
  ) => {
    e.stopPropagation();
    await toggleTransactionSettled(tx.id, !tx.isSettled);
    await onRefresh();
    onToast(tx.isSettled ? '已标记为未入账' : '已标记为入账');
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Month Switcher Header */}
      <div className="flex items-center justify-between pt-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeMonth(shiftYearMonth(yearMonth, -1))}
            aria-label="上个月"
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 active:bg-slate-100"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-3 text-base font-bold text-slate-900 tabular-nums">
            {formatMonthLabel(yearMonth)}
          </span>
          <button
            type="button"
            onClick={() => onChangeMonth(shiftYearMonth(yearMonth, 1))}
            aria-label="下个月"
            className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 active:bg-slate-100"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenBillImport}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 active:bg-teal-900"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>导入账单</span>
          </button>
          <button
            type="button"
            onClick={openBudgetModal}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
            <span>预算</span>
          </button>
        </div>
      </div>

      {/* Hero Card: Daily Living Spend & Dynamic Daily Allowance */}
      <section className="rounded-3xl bg-slate-900 text-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-slate-400">
              月计总支出 (已抵扣收入，不含房租学费)
            </div>
            <div className="text-3xl font-bold tracking-tight tabular-nums mt-1">
              {formatMoney(summary.netDailySpentCny, 'CNY')}
            </div>
            {(summary.incomeDeductedCny > 0 || summary.linkedRefundCny > 0) && (
              <div className="text-[11px] text-slate-400 tabular-nums mt-1">
                {summary.incomeDeductedCny > 0 && (
                  <span>
                    支出 {formatMoney(summary.spentInBudgetCny, 'CNY')} - 收入抵扣{' '}
                    {formatMoney(summary.incomeDeductedCny, 'CNY')}
                  </span>
                )}
                {summary.incomeDeductedCny > 0 && summary.linkedRefundCny > 0 && (
                  <span> · </span>
                )}
                {summary.linkedRefundCny > 0 && (
                  <span className="text-amber-300">
                    同笔退款已扣减 {formatMoney(summary.linkedRefundCny, 'CNY')}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-400">当月结算汇率</div>
            <div className="text-xs font-medium text-slate-200 tabular-nums mt-0.5">
              SGD {monthConfig.sgdToCnyRate.toFixed(2)}
            </div>
          </div>
        </div>

        {/* Budget Progress Bar */}
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-slate-400 tabular-nums">
              预算 {formatMoney(summary.budgetTotalCny, 'CNY')}
            </span>
            <span
              className={`font-semibold tabular-nums ${
                isOverBudget ? 'text-red-400' : 'text-teal-300'
              }`}
            >
              {isOverBudget
                ? `已超支 ${formatMoney(Math.abs(summary.remainingCny), 'CNY')}`
                : `剩余 ${formatMoney(summary.remainingCny, 'CNY')}`}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isOverBudget ? 'bg-red-500' : 'bg-teal-400'
              }`}
              style={{ width: `${budgetRatio}%` }}
            />
          </div>
        </div>

        {/* Key Secondary Metrics Row */}
        <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-800">
          <div>
            <div className="text-[11px] text-slate-400">
              日均可用 ({summary.remainingDays}天)
            </div>
            <div
              className={`text-sm font-semibold tabular-nums mt-0.5 ${
                summary.dailyAllowanceCny < 0 ? 'text-red-400' : 'text-white'
              }`}
            >
              {formatMoney(summary.dailyAllowanceCny, 'CNY')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">收入 (抵扣支出)</div>
            <div className="text-sm font-semibold text-teal-300 tabular-nums mt-0.5">
              -{formatMoney(summary.incomeDeductedCny, 'CNY')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">本月总支出 (抵扣前)</div>
            <div className="text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
              {formatMoney(summary.spentInBudgetCny, 'CNY')}
            </div>
          </div>
        </div>
      </section>

      {/* Compact Secondary Strip: Fixed Large & Unsettled Credit */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() =>
            setFilterMode((prev) => (prev === 'FIXED' ? 'ALL' : 'FIXED'))
          }
          className={`text-left rounded-2xl p-3.5 border transition-colors ${
            filterMode === 'FIXED'
              ? 'bg-slate-900 border-slate-900 text-white'
              : 'bg-white border-slate-200 text-slate-900 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs opacity-75">
            <Home className="w-3.5 h-3.5" />
            <span>房租/水电/学费</span>
          </div>
          <div className="text-base font-bold tabular-nums mt-1">
            {summary.fixedLargeForeign.SGD > 0
              ? `S$${summary.fixedLargeForeign.SGD.toLocaleString('zh-CN', {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 2,
                })}`
              : formatMoney(summary.fixedLargeCny, 'CNY')}
          </div>
          <div className="text-[11px] opacity-65 tabular-nums mt-0.5">
            折合 {formatMoney(summary.fixedLargeCny, 'CNY')}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setFilterMode((prev) => (prev === 'UNSETTLED' ? 'ALL' : 'UNSETTLED'))
          }
          className={`text-left rounded-2xl p-3.5 border transition-colors ${
            filterMode === 'UNSETTLED'
              ? 'bg-amber-600 border-amber-600 text-white'
              : 'bg-white border-slate-200 text-slate-900 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs opacity-75">
            <Clock className="w-3.5 h-3.5" />
            <span>待入账 / 未还款</span>
          </div>
          <div className="text-base font-bold tabular-nums mt-1">
            {formatMoney(summary.unsettledCny, 'CNY')}
          </div>
          <div className="text-[11px] opacity-65 tabular-nums mt-0.5">
            共 {summary.unsettledCount} 笔未结算
          </div>
        </button>
      </div>

      {/* Search & Filter Pills */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索用途、渠道或备注 (如 拼多多 / FP / 工行)"
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-teal-600"
          />
        </div>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'ALL', label: '全部流水' },
              { id: 'DAILY', label: '日常支出' },
              { id: 'INCOME', label: '收入' },
              { id: 'REFUNDED', label: '含退款' },
              { id: 'FIXED', label: '固定大额' },
              { id: 'UNSETTLED', label: '未入账' },
            ] as { id: FilterMode; label: string }[]
          ).map((f) => {
            const active = filterMode === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Daily Grouped Transaction List */}
      {groupedByDate.length === 0 ? (
        <div className="rounded-3xl bg-white border border-slate-200 p-8 text-center">
          <p className="text-sm font-medium text-slate-700">本月暂无匹配账单</p>
          <p className="text-xs text-slate-500 mt-1">
            点击底部「+」号快速记一笔，或在「我的」中一键导入历史 Excel 表格
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {groupedByDate.map(([dateIso, group]) => (
            <div
              key={dateIso}
              className="rounded-2xl bg-white border border-slate-200 overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50/80 border-b border-slate-100">
                <span className="text-xs font-semibold text-slate-600">
                  {formatDateHeading(dateIso)}
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  日常 {formatMoney(group.dailyCny, 'CNY')}
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {group.items.map((tx) => {
                  const cat = getCategoryById(tx.categoryId);
                  const acc = getAccountById(tx.accountId);
                  const origAmt = fromMinor(tx.amountMinor);
                  const hasRefund = tx.refundedAmountMinor > 0;
                  const netOrigAmt = fromMinor(getTransactionNetAmountMinor(tx));
                  const netCnyAmt = fromMinor(getTransactionNetCnyMinor(tx));
                  const isOffset = tx.txType === 'REFUND' || tx.txType === 'INCOME';
                  const signPrefix =
                    tx.txType === 'TRANSFER'
                      ? ''
                      : isOffset
                        ? '+'
                        : hasRefund && netOrigAmt === 0
                          ? ''
                          : '-';

                  return (
                    <div
                      key={tx.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onEditTransaction(tx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          onEditTransaction(tx);
                        }
                      }}
                      className="px-4 py-3 hover:bg-slate-50 active:bg-slate-100 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              tx.txType === 'FIXED_LARGE'
                                ? 'bg-slate-900 text-white'
                                : isOffset
                                  ? 'bg-teal-50 text-teal-700'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            <CategoryIcon iconName={cat.iconName} className="w-4 h-4" />
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-semibold text-slate-900 truncate">
                                {tx.quickTag || cat.name}
                              </span>
                              {tx.importSource === 'WECHAT' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-semibold shrink-0">
                                  微信
                                </span>
                              )}
                              {tx.importSource === 'ALIPAY' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700 text-[10px] font-semibold shrink-0">
                                  支付宝
                                </span>
                              )}
                              {tx.txType === 'FIXED_LARGE' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-medium shrink-0">
                                  固定大额
                                </span>
                              )}
                              {hasRefund && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 text-[10px] font-semibold shrink-0 tabular-nums">
                                  {netOrigAmt === 0
                                    ? '已全额退款'
                                    : `已退 ${formatMoney(fromMinor(tx.refundedAmountMinor), tx.currency)}`}
                                </span>
                              )}
                              {tx.isCustodial && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 text-[10px] font-medium shrink-0">
                                  代管
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 truncate">
                              <span>{acc.name}</span>
                              {tx.note && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{tx.note}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0 flex flex-col items-end">
                          <div
                            className={`text-sm font-bold tabular-nums ${
                              isOffset
                                ? 'text-teal-700'
                                : tx.txType === 'TRANSFER' || (hasRefund && netOrigAmt === 0)
                                  ? 'text-slate-400'
                                  : 'text-slate-900'
                            }`}
                          >
                            {signPrefix}
                            {formatMoney(hasRefund ? netOrigAmt : origAmt, tx.currency)}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {hasRefund && (
                              <span className="text-[10px] text-slate-400 line-through tabular-nums">
                                原 {formatMoney(origAmt, tx.currency)}
                              </span>
                            )}
                            {tx.currency !== 'CNY' && (
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                ≈{formatMoney(netCnyAmt, 'CNY')}
                              </span>
                            )}
                            {!tx.isSettled && netOrigAmt > 0 && (
                              <button
                                type="button"
                                onClick={(e) => handleQuickToggleSettled(e, tx)}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-medium hover:bg-amber-100"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>待入账</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Linked Subsequent Refunds Recorded Together with Original Transaction */}
                      {tx.refunds.length > 0 && (
                        <div className="mt-2 ml-[52px] pl-2.5 border-l-2 border-amber-300/90 space-y-1">
                          {tx.refunds.map((rf) => (
                            <div
                              key={rf.id}
                              className="flex items-center justify-between gap-2 text-[11px] text-amber-900"
                            >
                              <div className="flex items-center gap-1 min-w-0">
                                <CornerDownRight className="w-3 h-3 text-amber-600 shrink-0" />
                                <span className="truncate">
                                  {rf.refundDate.slice(5)} 退款
                                  {rf.note ? ` · ${rf.note}` : ''}
                                </span>
                              </div>
                              <span className="font-semibold tabular-nums text-teal-700 shrink-0">
                                +{formatMoney(fromMinor(rf.amountMinor), tx.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Budget & Month Exchange Rate Settings Sheet */}
      <ModalSheet
        open={budgetModalOpen}
        title={`${formatMonthLabel(yearMonth)} 预算与折算汇率`}
        subtitle="离线手工维护，支持按日均标准快速填充月预算"
        onClose={() => setBudgetModalOpen(false)}
      >
        <form onSubmit={handleSaveMonthConfig} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              本月日常预算总额 (CNY)
            </label>
            <input
              type="number"
              step="0.01"
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-base font-semibold tabular-nums outline-none focus:border-teal-600"
            />
            <div className="flex gap-1.5 mt-2">
              {[90, 100, 120, 150].map((perDay) => {
                const days = getDaysInMonth(yearMonth);
                const total = days * perDay;
                return (
                  <button
                    key={perDay}
                    type="button"
                    onClick={() => setBudgetInput(String(total))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200 tabular-nums"
                  >
                    日均{perDay} ({total})
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              预借 / 结转额度调整 (CNY，可填正负数)
            </label>
            <input
              type="number"
              step="0.01"
              value={carryoverInput}
              onChange={(e) => setCarryoverInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm tabular-nums outline-none focus:border-teal-600"
            />
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-medium text-slate-600 mb-2">
              当月外币折算人民币汇率 (1 外币 = ? CNY)
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  新币 SGD
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={sgdRateInput}
                  onChange={(e) => setSgdRateInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  港币 HKD
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={hkdRateInput}
                  onChange={(e) => setHkdRateInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  美元 USD
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={usdRateInput}
                  onChange={(e) => setUsdRateInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums outline-none focus:border-teal-600"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
          >
            保存本月配置
          </button>
        </form>
      </ModalSheet>
    </div>
  );
};
