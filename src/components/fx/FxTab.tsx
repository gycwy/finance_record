import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Check,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  CURRENCY_META,
  FOREIGN_CURRENCIES,
  SUPPORTED_CURRENCIES,
} from '../../constants/presets';
import {
  convertFourCurrencies,
  deleteFxExchange,
  updateOfflineCurrencyRate,
} from '../../services/fxService';
import { syncCurrencyRateToMonth } from '../../services/ledgerService';
import type {
  CurrencyCode,
  ForeignCurrencyCode,
  ForeignHoldingPool,
  FxExchangeRecord,
} from '../../types/finance';
import { formatMoney, formatRate, fromMinor } from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';
import { AddExchangeSheet } from './AddExchangeSheet';

interface FxTabProps {
  yearMonth: string;
  pools: Record<ForeignCurrencyCode, ForeignHoldingPool>;
  exchanges: FxExchangeRecord[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

export const FxTab: React.FC<FxTabProps> = ({
  yearMonth,
  pools,
  exchanges,
  onRefresh,
  onToast,
}) => {
  const [activeBase, setActiveBase] = useState<CurrencyCode>('SGD');
  const [calcInput, setCalcInput] = useState<string>('100');
  const [filterCur, setFilterCur] = useState<CurrencyCode | 'ALL'>('ALL');
  const [addOpen, setAddOpen] = useState<boolean>(false);
  const [rateModalOpen, setRateModalOpen] = useState<boolean>(false);

  // Manual offline rate modal states
  const [sgdManual, setSgdManual] = useState<string>(String(pools.SGD.manualRateCny));
  const [hkdManual, setHkdManual] = useState<string>(String(pools.HKD.manualRateCny));
  const [usdManual, setUsdManual] = useState<string>(String(pools.USD.manualRateCny));
  const [sgdUsePool, setSgdUsePool] = useState<boolean>(pools.SGD.useHoldingCost);
  const [hkdUsePool, setHkdUsePool] = useState<boolean>(pools.HKD.useHoldingCost);
  const [usdUsePool, setUsdUsePool] = useState<boolean>(pools.USD.useHoldingCost);

  const ratesMap = useMemo<Record<CurrencyCode, number>>(
    () => ({
      CNY: 1,
      SGD: pools.SGD.effectiveRateCny,
      HKD: pools.HKD.effectiveRateCny,
      USD: pools.USD.effectiveRateCny,
    }),
    [pools]
  );

  const converted = useMemo(() => {
    const val = parseFloat(calcInput);
    return convertFourCurrencies(
      activeBase,
      Number.isFinite(val) && val >= 0 ? val : 0,
      ratesMap
    );
  }, [activeBase, calcInput, ratesMap]);

  const filteredExchanges = useMemo(() => {
    if (filterCur === 'ALL') return exchanges;
    return exchanges.filter(
      (x) => x.fromCurrency === filterCur || x.toCurrency === filterCur
    );
  }, [exchanges, filterCur]);

  const openRateModal = () => {
    setSgdManual(String(pools.SGD.manualRateCny));
    setHkdManual(String(pools.HKD.manualRateCny));
    setUsdManual(String(pools.USD.manualRateCny));
    setSgdUsePool(pools.SGD.useHoldingCost);
    setHkdUsePool(pools.HKD.useHoldingCost);
    setUsdUsePool(pools.USD.useHoldingCost);
    setRateModalOpen(true);
  };

  const handleSaveRates = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = parseFloat(sgdManual);
    const h = parseFloat(hkdManual);
    const u = parseFloat(usdManual);
    if (!(s > 0 && h > 0 && u > 0)) {
      onToast('所有汇率均必须大于 0', 'error');
      return;
    }
    await Promise.all([
      updateOfflineCurrencyRate('SGD', s, sgdUsePool),
      updateOfflineCurrencyRate('HKD', h, hkdUsePool),
      updateOfflineCurrencyRate('USD', u, usdUsePool),
    ]);
    setRateModalOpen(false);
    await onRefresh();
    onToast('已保存离线参考汇率');
  };

  const handleSyncToLedgerMonth = async (code: ForeignCurrencyCode) => {
    const rate = pools[code].effectiveRateCny;
    await syncCurrencyRateToMonth(yearMonth, code, rate);
    await onRefresh();
    onToast(`已将 ${code} 汇率 ${formatRate(rate)} 同步至 ${yearMonth} 生活开支`);
  };

  const handleDeleteRecord = async (id: string) => {
    await deleteFxExchange(id);
    await onRefresh();
    onToast('已删除该条换汇记录');
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex items-center justify-between pt-1">
        <div>
          <h1 className="text-lg font-bold text-slate-900">汇率换算</h1>
          <p className="text-xs text-slate-500">
            人民币 / 新币 / 港币 / 美元 纯离线核算
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openRateModal}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
            <span>离线汇率</span>
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>记换汇</span>
          </button>
        </div>
      </div>

      {/* Hero: Offline 4-Currency Simultaneous Converter */}
      <section className="rounded-3xl bg-slate-900 text-white p-5 shadow-sm space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Calculator className="w-4 h-4 text-teal-400" />
            <span>四币种离线速算器</span>
          </div>
          <span className="text-[11px] text-slate-400">
            点任意币种输入金额实时互算
          </span>
        </div>

        <div className="space-y-2">
          {SUPPORTED_CURRENCIES.map((code) => {
            const meta = CURRENCY_META[code];
            const isSelected = activeBase === code;
            const rateNote =
              code === 'CNY'
                ? '基准本位币'
                : pools[code].useHoldingCost && pools[code].avgCostRateCny > 0
                  ? `持仓均价 ${formatRate(ratesMap[code])}`
                  : `手填汇率 ${formatRate(ratesMap[code])}`;

            return (
              <div
                key={code}
                onClick={() => {
                  if (!isSelected) {
                    setActiveBase(code);
                    setCalcInput(String(converted[code]));
                  }
                }}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-800 border-teal-500'
                    : 'bg-slate-800/45 border-slate-800 hover:bg-slate-800/75'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold tracking-wide text-white">
                      {code}
                    </span>
                    <span className="text-xs text-slate-300">{meta.name}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                    {rateNote}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-xs font-medium text-slate-400">
                    {meta.symbol}
                  </span>
                  {isSelected ? (
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      value={calcInput}
                      onChange={(e) => setCalcInput(e.target.value)}
                      aria-label={`输入${meta.name}金额`}
                      className="w-28 text-right bg-slate-900 text-white text-lg font-bold tabular-nums px-2 py-1 rounded-lg border border-slate-700 outline-none focus:border-teal-400"
                    />
                  ) : (
                    <span className="text-lg font-bold tabular-nums text-slate-100 pr-2">
                      {converted[code].toLocaleString('zh-CN', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Foreign Holding Cost Pools (SGD / HKD / USD) */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-bold text-slate-900">外币换汇持仓成本池</h2>
          <span className="text-[11px] text-slate-500">
            加权成本 = 净人民币支出 ÷ 净外币
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          {FOREIGN_CURRENCIES.map((code) => {
            const pool = pools[code];
            const meta = CURRENCY_META[code];
            return (
              <div
                key={code}
                className="rounded-2xl bg-white border border-slate-200 p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-bold">
                      {code}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {meta.name}
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums">
                      ({pool.recordCount} 笔)
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span>
                      净换得{' '}
                      <strong className="text-slate-900">
                        {formatMoney(pool.netForeignAmount, code)}
                      </strong>
                    </span>
                    <span>
                      净成本{' '}
                      <strong className="text-slate-900">
                        {formatMoney(pool.netCnyCost, 'CNY')}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[11px] text-slate-500">
                    {pool.avgCostRateCny > 0 ? '持仓成本汇率' : '参考汇率'}
                  </div>
                  <div className="text-lg font-bold text-teal-700 tabular-nums">
                    {formatRate(
                      pool.avgCostRateCny > 0
                        ? pool.avgCostRateCny
                        : pool.manualRateCny
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSyncToLedgerMonth(code)}
                    className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-[11px] font-medium text-slate-700 hover:bg-teal-50 hover:text-teal-800"
                  >
                    <Check className="w-3 h-3" />
                    <span>同步到开支</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Exchange History Ledger */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            换汇记录 ({filteredExchanges.length})
          </h2>
          <div className="flex gap-1">
            {(['ALL', ...SUPPORTED_CURRENCIES] as (CurrencyCode | 'ALL')[]).map(
              (c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFilterCur(c)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    filterCur === c
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  {c === 'ALL' ? '全部' : c}
                </button>
              )
            )}
          </div>
        </div>

        {filteredExchanges.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-7 text-center">
            <p className="text-sm font-medium text-slate-700">暂无换汇记录</p>
            <p className="text-xs text-slate-500 mt-1">
              点击右上角「记换汇」手动录入，或在「我的」中一键导入《个人汇率计算.xlsx》
            </p>
          </div>
        ) : (
          <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {filteredExchanges.map((rec) => {
              const fromAmt = fromMinor(rec.fromAmountMinor);
              const toAmt = fromMinor(rec.toAmountMinor);
              const quoteOther =
                rec.quoteBaseCurrency === rec.fromCurrency
                  ? rec.toCurrency
                  : rec.fromCurrency;

              return (
                <div
                  key={rec.id}
                  className="p-3.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900 tabular-nums">
                      <span>{formatMoney(fromAmt, rec.fromCurrency)}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-teal-700">
                        {formatMoney(toAmt, rec.toCurrency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1 tabular-nums">
                      <span>{rec.exchangeDate}</span>
                      <span>·</span>
                      <span>
                        1 {rec.quoteBaseCurrency} = {formatRate(rec.exchangeRate)}{' '}
                        {quoteOther}
                      </span>
                      {rec.channel && (
                        <>
                          <span>·</span>
                          <span>{rec.channel}</span>
                        </>
                      )}
                      {rec.note && (
                        <>
                          <span>·</span>
                          <span className="text-slate-600">{rec.note}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteRecord(rec.id)}
                    aria-label="删除换汇记录"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-red-50 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Exchange Modal */}
      <AddExchangeSheet
        open={addOpen}
        defaultRatesToCny={ratesMap}
        onClose={() => setAddOpen(false)}
        onSaved={async (msg) => {
          await onRefresh();
          onToast(msg);
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      {/* Offline Reference Rate Config Modal */}
      <ModalSheet
        open={rateModalOpen}
        title="离线基准汇率设置"
        subtitle="纯离线模式：可选择优先使用换汇持仓平均成本，或固定使用手填汇率"
        onClose={() => setRateModalOpen(false)}
      >
        <form onSubmit={handleSaveRates} className="space-y-4">
          {[
            {
              code: 'SGD' as ForeignCurrencyCode,
              label: '新加坡元 (1 SGD = ? CNY)',
              val: sgdManual,
              setVal: setSgdManual,
              usePool: sgdUsePool,
              setUsePool: setSgdUsePool,
            },
            {
              code: 'HKD' as ForeignCurrencyCode,
              label: '港币 (1 HKD = ? CNY)',
              val: hkdManual,
              setVal: setHkdManual,
              usePool: hkdUsePool,
              setUsePool: setHkdUsePool,
            },
            {
              code: 'USD' as ForeignCurrencyCode,
              label: '美元 (1 USD = ? CNY)',
              val: usdManual,
              setVal: setUsdManual,
              usePool: usdUsePool,
              setUsePool: setUsdUsePool,
            },
          ].map((item) => (
            <div
              key={item.code}
              className="rounded-2xl border border-slate-200 p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-800">
                  {item.label}
                </label>
                <button
                  type="button"
                  onClick={() => item.setUsePool(!item.usePool)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                    item.usePool
                      ? 'bg-teal-50 border-teal-300 text-teal-800'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  {item.usePool ? '优先用持仓均价' : '固定用手填汇率'}
                </button>
              </div>
              <input
                type="number"
                step="0.0001"
                value={item.val}
                onChange={(e) => item.setVal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
          ))}

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
          >
            保存离线汇率配置
          </button>
        </form>
      </ModalSheet>
    </div>
  );
};
