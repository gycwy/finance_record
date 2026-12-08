import React, { useEffect, useMemo, useState } from 'react';
import { Delete, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  ACCOUNT_PRESETS,
  CURRENCY_META,
  EXPENSE_CATEGORIES,
  SUPPORTED_CURRENCIES,
  getAccountById,
  getCategoryById,
} from '../../constants/presets';
import {
  addRefundToTransaction,
  createTransaction,
  deleteTransaction,
  getRateForCurrencyFromMonth,
  getSmartCategoryDefaults,
  removeRefundFromTransaction,
  updateTransaction,
} from '../../services/ledgerService';
import type {
  CurrencyCode,
  MonthlyConfig,
  TransactionRecord,
  TransactionRefundItem,
  TransactionType,
} from '../../types/finance';
import {
  evaluateMathExpression,
  formatMoney,
  fromMinor,
  getTodayIso,
} from '../../utils/format';
import { CategoryIcon } from '../ui/CategoryIcon';
import { ModalSheet } from '../ui/ModalSheet';

interface QuickAddSheetProps {
  open: boolean;
  monthConfig: MonthlyConfig;
  editingTx: TransactionRecord | null;
  onClose: () => void;
  onSaved: (message: string) => void;
  onRefundUpdated?: (message: string) => Promise<void>;
  onError: (message: string) => void;
}

const TX_TABS: { type: TransactionType; label: string }[] = [
  { type: 'EXPENSE', label: '日常开支' },
  { type: 'FIXED_LARGE', label: '房租学费' },
  { type: 'INCOME', label: '收入' },
  { type: 'TRANSFER', label: '互转还款' },
];

export const QuickAddSheet: React.FC<QuickAddSheetProps> = ({
  open,
  monthConfig,
  editingTx,
  onClose,
  onSaved,
  onRefundUpdated,
  onError,
}) => {
  const [txType, setTxType] = useState<TransactionType>('EXPENSE');
  const [categoryId, setCategoryId] = useState<string>('food');
  const [quickTag, setQuickTag] = useState<string>('吃饭');
  const [currency, setCurrency] = useState<CurrencyCode>('SGD');
  const [accountId, setAccountId] = useState<string>('icbc_sg');
  const [txDate, setTxDate] = useState<string>(getTodayIso());
  const [expr, setExpr] = useState<string>('');
  const [isSettled, setIsSettled] = useState<boolean>(true);
  const [inBudget, setInBudget] = useState<boolean>(true);
  const [isCustodial, setIsCustodial] = useState<boolean>(false);
  const [note, setNote] = useState<string>('');
  const [linkedRefunds, setLinkedRefunds] = useState<TransactionRefundItem[]>([]);
  const [refundFormOpen, setRefundFormOpen] = useState<boolean>(false);
  const [refundDate, setRefundDate] = useState<string>(getTodayIso());
  const [refundAmountInput, setRefundAmountInput] = useState<string>('');
  const [refundNoteInput, setRefundNoteInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const visibleCategories = useMemo(
    () => EXPENSE_CATEGORIES.filter((c) => c.txType === txType),
    [txType]
  );

  const activeCategory = useMemo(
    () => getCategoryById(categoryId),
    [categoryId]
  );

  useEffect(() => {
    if (!open) return;
    setRefundFormOpen(false);
    setRefundDate(getTodayIso());
    setRefundAmountInput('');
    setRefundNoteInput('');
    if (editingTx) {
      // Legacy REFUND records open smoothly under the unified INCOME tab
      const normalizedType: TransactionType =
        editingTx.txType === 'REFUND' ? 'INCOME' : editingTx.txType;
      const normalizedCatId =
        editingTx.txType === 'REFUND' ? 'income_main' : editingTx.categoryId;
      setTxType(normalizedType);
      setCategoryId(normalizedCatId);
      setQuickTag(editingTx.quickTag);
      setCurrency(editingTx.currency);
      setAccountId(editingTx.accountId);
      setTxDate(editingTx.txDate);
      setExpr(String(fromMinor(editingTx.amountMinor)));
      setIsSettled(editingTx.isSettled);
      setInBudget(editingTx.inBudget);
      setIsCustodial(editingTx.isCustodial);
      setNote(editingTx.note);
      setLinkedRefunds(editingTx.refunds ?? []);
    } else {
      setTxType('EXPENSE');
      setCategoryId('food');
      setQuickTag('吃饭');
      setTxDate(getTodayIso());
      setExpr('');
      setIsSettled(true);
      setInBudget(true);
      setIsCustodial(false);
      setNote('');
      setLinkedRefunds([]);
      getSmartCategoryDefaults('food').then((d) => {
        setCurrency(d.currency);
        setAccountId(d.accountId);
        setIsSettled(!getAccountById(d.accountId).isCredit);
      });
    }
  }, [open, editingTx]);

  const handleSelectTxType = (nextType: TransactionType) => {
    setTxType(nextType);
    const firstCat =
      EXPENSE_CATEGORIES.find((c) => c.txType === nextType) ??
      EXPENSE_CATEGORIES[0];
    setCategoryId(firstCat.id);
    setQuickTag(firstCat.quickTags[0] ?? '');
    setInBudget(firstCat.defaultInBudget);
    setIsCustodial(false);
    if (!editingTx) {
      getSmartCategoryDefaults(firstCat.id).then((d) => {
        setCurrency(d.currency);
        setAccountId(d.accountId);
        setIsSettled(!getAccountById(d.accountId).isCredit);
      });
    }
  };

  const handleSelectCategory = (nextCatId: string) => {
    const preset = getCategoryById(nextCatId);
    setCategoryId(nextCatId);
    setQuickTag(preset.quickTags[0] ?? '');
    setInBudget(preset.defaultInBudget);
    if (!editingTx) {
      getSmartCategoryDefaults(nextCatId).then((d) => {
        setCurrency(d.currency);
        setAccountId(d.accountId);
        setIsSettled(!getAccountById(d.accountId).isCredit);
      });
    }
  };

  const handleSelectAccount = (nextAccId: string) => {
    setAccountId(nextAccId);
    const acc = getAccountById(nextAccId);
    if (!editingTx) {
      setIsSettled(!acc.isCredit);
    }
  };

  const evaluatedAmount = useMemo(() => {
    const val = evaluateMathExpression(expr);
    return val !== null && val > 0 ? val : 0;
  }, [expr]);

  const activeRate = getRateForCurrencyFromMonth(monthConfig, currency);
  const cnyPreview = evaluatedAmount * activeRate;

  const appendKey = (key: string) => {
    if (key === 'C') {
      setExpr('');
      return;
    }
    if (key === 'BACK') {
      setExpr((prev) => prev.slice(0, -1));
      return;
    }
    if (key === '=') {
      const val = evaluateMathExpression(expr);
      if (val !== null && val >= 0) setExpr(String(val));
      return;
    }
    setExpr((prev) => {
      if (prev.length >= 24) return prev;
      return prev + key;
    });
  };

  const handleSubmit = async () => {
    const amount = evaluateMathExpression(expr);
    if (!amount || amount <= 0) {
      onError('请输入大于 0 的金额');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        txDate,
        txType,
        amount,
        currency,
        categoryId,
        quickTag: quickTag || activeCategory.name,
        accountId,
        isSettled,
        inBudget:
          txType === 'FIXED_LARGE' || txType === 'TRANSFER'
            ? false
            : txType === 'INCOME'
              ? isCustodial
                ? false
                : inBudget
              : inBudget,
        isCustodial: txType === 'INCOME' ? isCustodial : false,
        note,
      };
      if (editingTx) {
        await updateTransaction(editingTx.id, payload);
        onSaved('已更新账单记录');
      } else {
        await createTransaction(payload);
        onSaved('记账成功');
      }
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingTx) return;
    setSubmitting(true);
    try {
      await deleteTransaction(editingTx.id);
      onSaved('已删除该条账单');
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSubmitting(false);
    }
  };

  const totalRefundedMinor = useMemo(
    () => linkedRefunds.reduce((s, r) => s + r.amountMinor, 0),
    [linkedRefunds]
  );

  const remainingRefundable = useMemo(() => {
    const orig = evaluatedAmount;
    const refunded = fromMinor(totalRefundedMinor);
    return Math.max(0, Math.round((orig - refunded) * 100) / 100);
  }, [evaluatedAmount, totalRefundedMinor]);

  const handleAddLinkedRefund = async () => {
    if (!editingTx) return;
    const val = parseFloat(refundAmountInput);
    if (!Number.isFinite(val) || val <= 0) {
      onError('请输入大于 0 的退款金额');
      return;
    }
    setSubmitting(true);
    try {
      const updated = await addRefundToTransaction(editingTx.id, {
        refundDate,
        amount: val,
        note: refundNoteInput || '后续退款',
      });
      setLinkedRefunds(updated.refunds);
      setRefundAmountInput('');
      setRefundNoteInput('');
      setRefundFormOpen(false);
      if (onRefundUpdated) {
        await onRefundUpdated('已将该笔后续退款关联记录至当前账单');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : '记录退款失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveLinkedRefund = async (refundId: string) => {
    if (!editingTx) return;
    setSubmitting(true);
    try {
      const updated = await removeRefundFromTransaction(editingTx.id, refundId);
      setLinkedRefunds(updated.refunds);
      if (onRefundUpdated) {
        await onRefundUpdated('已移除该条关联退款');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : '移除退款失败');
    } finally {
      setSubmitting(false);
    }
  };

  const keys = [
    ['7', '8', '9', '÷'],
    ['4', '5', '6', '×'],
    ['1', '2', '3', '-'],
    ['.', '0', 'C', '+'],
  ];

  return (
    <ModalSheet
      open={open}
      title={editingTx ? '编辑账单' : '记一笔'}
      subtitle="支持直接输入算式计算 AA 分摊，例如 1085.11÷3"
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Transaction Type Segmented Control */}
        <div
          className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100"
          role="tablist"
          aria-label="记账类型"
        >
          {TX_TABS.map((t) => {
            const active = txType === t.type;
            return (
              <button
                key={t.type}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectTxType(t.type)}
                className={`py-2 px-1 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Amount Display + Currency Picker */}
        <div className="rounded-2xl bg-slate-900 text-white p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              {SUPPORTED_CURRENCIES.map((code) => {
                const selected = currency === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCurrency(code)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {code}
                  </button>
                );
              })}
            </div>
            <input
              type="date"
              value={txDate}
              onChange={(e) => setTxDate(e.target.value)}
              aria-label="交易日期"
              className="bg-slate-800 text-slate-200 text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 outline-none focus:border-teal-500"
            />
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="text-lg font-medium text-slate-400">
                {CURRENCY_META[currency].symbol}
              </span>
              <span className="text-3xl font-bold tracking-tight tabular-nums truncate">
                {expr || '0.00'}
              </span>
            </div>
            {currency !== 'CNY' && (
              <div className="text-right shrink-0">
                <div className="text-xs text-slate-400 tabular-nums">
                  汇率 {activeRate.toFixed(4)}
                </div>
                <div className="text-sm font-semibold text-teal-300 tabular-nums">
                  约 {formatMoney(cnyPreview, 'CNY')}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Category Picker */}
        {visibleCategories.length > 1 && (
          <div>
            <div className="text-xs font-medium text-slate-500 mb-2">类目</div>
            <div className="grid grid-cols-3 gap-2">
              {visibleCategories.map((cat) => {
                const selected = categoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleSelectCategory(cat.id)}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-teal-50 border-teal-600 text-teal-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CategoryIcon
                      iconName={cat.iconName}
                      className={`w-4 h-4 shrink-0 ${
                        selected ? 'text-teal-700' : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate">{cat.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Quick Tags (derived from real spreadsheet habits) */}
        <div>
          <div className="text-xs font-medium text-slate-500 mb-2">
            高频用途标签
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeCategory.quickTags.map((tag) => {
              const selected = quickTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setQuickTag(tag)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    selected
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        {/* Account Channel Selector */}
        <div>
          <div className="text-xs font-medium text-slate-500 mb-2">支付渠道</div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {ACCOUNT_PRESETS.map((acc) => {
              const selected = accountId === acc.id;
              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => handleSelectAccount(acc.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                    selected
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {acc.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status Toggles & Note */}
        <div className="flex flex-wrap items-center gap-2">
          {(txType === 'EXPENSE' || txType === 'FIXED_LARGE') && (
            <button
              type="button"
              onClick={() => setIsSettled((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                isSettled
                  ? 'bg-slate-50 border-slate-200 text-slate-700'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
            >
              {isSettled ? '状态: 已入账' : '状态: 未入账 (待还/待结算)'}
            </button>
          )}
          {txType === 'EXPENSE' && (
            <button
              type="button"
              onClick={() => setInBudget((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                inBudget
                  ? 'bg-slate-50 border-slate-200 text-slate-700'
                  : 'bg-slate-900 border-slate-900 text-white'
              }`}
            >
              {inBudget ? '预算: 计入月生活费' : '预算: 单独列支 (不占预算)'}
            </button>
          )}
          {txType === 'INCOME' && (
            <>
              <button
                type="button"
                disabled={isCustodial}
                onClick={() => setInBudget((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border disabled:opacity-50 ${
                  !isCustodial && inBudget
                    ? 'bg-teal-50 border-teal-300 text-teal-800'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                {!isCustodial && inBudget
                  ? '抵扣: 抵扣月计总支出'
                  : '抵扣: 仅记收入 (不抵扣支出)'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setIsCustodial((prev) => {
                    const next = !prev;
                    if (next) setInBudget(false);
                    else setInBudget(true);
                    return next;
                  })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                  isCustodial
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {isCustodial ? '性质: 代管资金 (不抵扣支出)' : '性质: 个人收入'}
              </button>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={quickTag}
            onChange={(e) => setQuickTag(e.target.value)}
            placeholder="自定义用途名称"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-teal-600"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="备注 (如 南京旅游 / 三人AA)"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-teal-600"
          />
        </div>

        {/* Built-in Calculator Keypad */}
        <div className="grid grid-cols-4 gap-2 pt-1">
          {keys.flat().map((k) => {
            const isOp = ['+', '-', '×', '÷', 'C'].includes(k);
            return (
              <button
                key={k}
                type="button"
                onClick={() => appendKey(k)}
                className={`h-11 rounded-xl font-semibold text-base tabular-nums transition-colors active:scale-[0.98] ${
                  isOp
                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'bg-slate-50 border border-slate-200 text-slate-900 hover:bg-slate-100'
                }`}
              >
                {k}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => appendKey('BACK')}
            aria-label="退格"
            className="h-12 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 flex items-center justify-center"
          >
            <Delete className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => appendKey('=')}
            className="h-12 rounded-xl bg-slate-100 text-slate-800 font-semibold text-base hover:bg-slate-200"
          >
            =
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="col-span-2 h-12 rounded-xl bg-teal-700 text-white font-semibold text-sm hover:bg-teal-800 active:bg-teal-900 disabled:opacity-50"
          >
            {submitting
              ? '保存中...'
              : editingTx
                ? '保存修改'
                : `确认记账 (${formatMoney(cnyPreview, 'CNY')})`}
          </button>
        </div>

        {/* Linked Subsequent Refunds Panel (Edit mode for Expenses & Fixed Large) */}
        {editingTx && (txType === 'EXPENSE' || txType === 'FIXED_LARGE') && (
          <div className="rounded-2xl bg-amber-50/75 border border-amber-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                <span>同笔后续退款记录</span>
                {linkedRefunds.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-200/70 text-amber-900 text-[10px] font-bold tabular-nums">
                    已退 {formatMoney(fromMinor(totalRefundedMinor), currency)} · 实付{' '}
                    {formatMoney(remainingRefundable, currency)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRefundFormOpen((v) => !v);
                  if (!refundAmountInput && remainingRefundable > 0) {
                    setRefundAmountInput(String(remainingRefundable));
                  }
                }}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-amber-700 text-white text-[11px] font-semibold hover:bg-amber-800 shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>追加退款</span>
              </button>
            </div>

            {linkedRefunds.length > 0 && (
              <div className="space-y-1.5">
                {linkedRefunds.map((rf) => (
                  <div
                    key={rf.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white border border-amber-200/70 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800 tabular-nums">
                        {rf.refundDate}
                      </span>
                      {rf.note && (
                        <span className="text-slate-500 ml-1.5 truncate">
                          · {rf.note}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-teal-700 tabular-nums">
                        +{formatMoney(fromMinor(rf.amountMinor), currency)}
                      </span>
                      <button
                        type="button"
                        disabled={submitting}
                        aria-label="删除该条退款"
                        onClick={() => handleRemoveLinkedRefund(rf.id)}
                        className="p-0.5 rounded text-slate-400 hover:text-red-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {refundFormOpen && (
              <div className="rounded-xl bg-white border border-amber-200 p-2.5 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">
                      退款金额 ({CURRENCY_META[currency].symbol})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      value={refundAmountInput}
                      onChange={(e) => setRefundAmountInput(e.target.value)}
                      placeholder={String(remainingRefundable)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold tabular-nums outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">
                      退款日期
                    </label>
                    <input
                      type="date"
                      value={refundDate}
                      onChange={(e) => setRefundDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-teal-600"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={refundNoteInput}
                    onChange={(e) => setRefundNoteInput(e.target.value)}
                    placeholder="退款说明 (如 退货部分退款 / 退差价)"
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-teal-600"
                  />
                  {remainingRefundable > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setRefundAmountInput(String(remainingRefundable))
                      }
                      className="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium hover:bg-slate-200 shrink-0"
                    >
                      全退
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleAddLinkedRefund}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 shrink-0 disabled:opacity-50"
                  >
                    保存
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {editingTx && (
          <button
            type="button"
            disabled={submitting}
            onClick={handleDelete}
            className="w-full py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-red-100"
          >
            <Trash2 className="w-4 h-4" />
            <span>删除这条账单</span>
          </button>
        )}
      </div>
    </ModalSheet>
  );
};
