import React, { useEffect, useState } from 'react';
import { Banknote, CalendarClock, Trash2 } from 'lucide-react';
import { CURRENCY_META } from '../../constants/presets';
import {
  createDcaPlan,
  deleteDcaPlan,
  updateDcaPlan,
} from '../../services/dcaService';
import { isCashAsset } from '../../services/portfolioService';
import type {
  DcaAutoRunOutcome,
  DcaPlan,
  InvestmentAsset,
} from '../../types/finance';
import { formatMoney, getTodayIso } from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';

interface DcaPlanSheetProps {
  open: boolean;
  editingPlan: DcaPlan | null;
  presetTargetAssetId?: string | null;
  assets: InvestmentAsset[];
  onClose: () => void;
  onCreateCashFirst: () => void;
  onSaved: (message: string, autoOutcome?: DcaAutoRunOutcome | null) => void;
  onError: (message: string) => void;
}

export const DcaPlanSheet: React.FC<DcaPlanSheetProps> = ({
  open,
  editingPlan,
  presetTargetAssetId,
  assets,
  onClose,
  onCreateCashFirst,
  onSaved,
  onError,
}) => {
  const investableAssets = assets.filter((a) => !isCashAsset(a.assetClass));
  const cashAssets = assets.filter((a) => isCashAsset(a.assetClass));

  const [targetAssetId, setTargetAssetId] = useState<string>('');
  const [cashAssetId, setCashAssetId] = useState<string>('');
  const [amountPerDay, setAmountPerDay] = useState<string>('200');
  const [feePerTrade, setFeePerTrade] = useState<string>('0');
  const [startDate, setStartDate] = useState<string>(getTodayIso());
  const [note, setNote] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    if (editingPlan) {
      setTargetAssetId(editingPlan.targetAssetId);
      setCashAssetId(editingPlan.cashAssetId);
      setAmountPerDay(String(editingPlan.amountPerDay));
      setFeePerTrade(String(editingPlan.feePerTrade));
      setStartDate(editingPlan.startDate);
      setNote(editingPlan.note);
    } else {
      const initialTarget =
        (presetTargetAssetId &&
        investableAssets.some((a) => a.id === presetTargetAssetId)
          ? presetTargetAssetId
          : investableAssets[0]?.id) ?? '';
      setTargetAssetId(initialTarget);

      const targetObj = investableAssets.find((a) => a.id === initialTarget);
      const matchingCash =
        cashAssets.find((c) => c.currency === targetObj?.currency) ??
        cashAssets[0];
      setCashAssetId(matchingCash?.id ?? '');
      setAmountPerDay('200');
      setFeePerTrade('0');
      setStartDate(getTodayIso());
      setNote('');
    }
  }, [open, editingPlan, presetTargetAssetId, assets]);

  const selectedTarget = investableAssets.find((a) => a.id === targetAssetId);
  const targetCurrency = selectedTarget?.currency ?? 'CNY';

  const handleTargetChange = (nextTargetId: string) => {
    setTargetAssetId(nextTargetId);
    const t = investableAssets.find((a) => a.id === nextTargetId);
    if (t) {
      const sameCurCash = cashAssets.find((c) => c.currency === t.currency);
      if (sameCurCash) setCashAssetId(sameCurCash.id);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amountPerDay);
    const fee = Math.max(0, parseFloat(feePerTrade) || 0);
    if (!targetAssetId) {
      onError('请选择定投目标标的');
      return;
    }
    if (!cashAssetId) {
      onError('请选择自动扣款的现金来源');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      onError('请输入大于 0 的每交易日定投金额');
      return;
    }
    if (fee >= amt) {
      onError('单次手续费不能大于或等于定投金额');
      return;
    }

    setSubmitting(true);
    try {
      if (editingPlan) {
        await updateDcaPlan(editingPlan.id, {
          cashAssetId,
          amountPerDay: amt,
          feePerTrade: fee,
          startDate,
          note,
        });
        onSaved('已更新交易日定投计划');
      } else {
        const { autoOutcome } = await createDcaPlan({
          targetAssetId,
          cashAssetId,
          amountPerDay: amt,
          feePerTrade: fee,
          startDate,
          note,
          runImmediatelyIfDue: true,
        });
        onSaved(
          `已开启 ${selectedTarget?.name ?? '标的'} 交易日自动定投`,
          autoOutcome
        );
      }
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存定投计划失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingPlan) return;
    setSubmitting(true);
    try {
      await deleteDcaPlan(editingPlan.id);
      onSaved('已删除该定投计划');
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除定投计划失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      title={editingPlan ? '编辑交易日定投计划' : '新增交易日自动定投'}
      subtitle="每个交易日自动从选定现金仓位扣款买入，周末及法定节假日休市不扣款"
      onClose={onClose}
    >
      {investableAssets.length === 0 ? (
        <div className="py-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-800">
            暂无可定投的理财标的
          </p>
          <p className="text-xs text-slate-500">
            请先新增一只股票、A股基金、债券或黄金持仓后再配置定投。
          </p>
        </div>
      ) : cashAssets.length === 0 ? (
        <div className="py-5 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">
            尚未录入扣款现金来源
          </p>
          <p className="text-xs text-slate-500">
            定投需要绑定一个现金仓位（如余额宝、银行活期或券商可用资金）以便每个交易日自动扣款。
          </p>
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateCashFirst();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800"
          >
            <Banknote className="w-4 h-4" />
            <span>先去新增现金仓位</span>
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              定投目标标的
            </label>
            <select
              disabled={Boolean(editingPlan)}
              value={targetAssetId}
              onChange={(e) => handleTargetChange(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-teal-600 disabled:bg-slate-100"
            >
              {investableAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} {a.symbol ? `(${a.symbol})` : ''} · 现价{' '}
                  {formatMoney(a.currentPrice, a.currency)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              自动扣款现金来源 (每个交易日自动扣减)
            </label>
            <select
              value={cashAssetId}
              onChange={(e) => setCashAssetId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-sky-600"
            >
              {cashAssets.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.currency}) · 可用余额{' '}
                  {formatMoney(c.quantity, c.currency)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                每交易日定投金额 ({CURRENCY_META[targetCurrency].symbol})
              </label>
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={amountPerDay}
                onChange={(e) => setAmountPerDay(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                单次手续费 ({CURRENCY_META[targetCurrency].symbol}，可选)
              </label>
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={feePerTrade}
                onChange={(e) => setFeePerTrade(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-semibold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[100, 200, 500, 1000, 2000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmountPerDay(String(preset))}
                className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200 tabular-nums"
              >
                {CURRENCY_META[targetCurrency].symbol}
                {preset}/交易日
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                起始日期
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                备注 (可选)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如 宽基日定投"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="rounded-2xl bg-teal-50/80 border border-teal-200/80 p-3 flex items-start gap-2 text-[11px] text-teal-900 leading-relaxed">
            <CalendarClock className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div>
              开启后，系统将在每个市场交易日自动从所选现金来源扣减对应金额，并按标的当前最新价折算买入份额、更新移动加权成本（同一交易日绝不重复扣款）。
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting
              ? '保存中...'
              : editingPlan
                ? '保存定投修改'
                : '开启每交易日自动定投'}
          </button>

          {editingPlan && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleDelete}
              className="w-full py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4" />
              <span>删除该定投计划</span>
            </button>
          )}
        </form>
      )}
    </ModalSheet>
  );
};
