import React, { useEffect, useState } from 'react';
import { ArrowDownUp, RefreshCw } from 'lucide-react';
import {
  CURRENCY_META,
  FX_CHANNEL_PRESETS,
  SUPPORTED_CURRENCIES,
} from '../../constants/presets';
import {
  computeExchangeRate,
  computeFromAmountFromRate,
  computeToAmountFromRate,
  createFxExchange,
  resolveDefaultQuoteBase,
} from '../../services/fxService';
import type { CurrencyCode } from '../../types/finance';
import { getTodayIso } from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';

interface AddExchangeSheetProps {
  open: boolean;
  defaultRatesToCny: Record<CurrencyCode, number>;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

type FieldKey = 'from' | 'rate' | 'to';

export const AddExchangeSheet: React.FC<AddExchangeSheetProps> = ({
  open,
  defaultRatesToCny,
  onClose,
  onSaved,
  onError,
}) => {
  const [exchangeDate, setExchangeDate] = useState<string>(getTodayIso());
  const [fromCurrency, setFromCurrency] = useState<CurrencyCode>('CNY');
  const [toCurrency, setToCurrency] = useState<CurrencyCode>('SGD');
  const [quoteBase, setQuoteBase] = useState<CurrencyCode>('SGD');
  const [fromAmountStr, setFromAmountStr] = useState<string>('');
  const [rateStr, setRateStr] = useState<string>('');
  const [toAmountStr, setToAmountStr] = useState<string>('');
  const [autoField, setAutoField] = useState<FieldKey>('rate');
  const [channel, setChannel] = useState<string>('工行购汇');
  const [note, setNote] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const otherQuoteCurrency =
    quoteBase === fromCurrency ? toCurrency : fromCurrency;

  const getSuggestedRate = (
    from: CurrencyCode,
    to: CurrencyCode,
    base: CurrencyCode
  ): number => {
    const rFrom = defaultRatesToCny[from] || 1;
    const rTo = defaultRatesToCny[to] || 1;
    if (base === from) {
      // 1 from = ? to -> rFrom / rTo
      return Number((rFrom / rTo).toFixed(4));
    }
    // 1 to = ? from -> rTo / rFrom
    return Number((rTo / rFrom).toFixed(4));
  };

  useEffect(() => {
    if (!open) return;
    setExchangeDate(getTodayIso());
    setFromCurrency('CNY');
    setToCurrency('SGD');
    setQuoteBase('SGD');
    setFromAmountStr('');
    setToAmountStr('');
    setRateStr(String(getSuggestedRate('CNY', 'SGD', 'SGD')));
    setAutoField('to');
    setChannel('工行购汇');
    setNote('');
  }, [open]);

  const recalculate = (
    nextFromStr: string,
    nextRateStr: string,
    nextToStr: string,
    edited: FieldKey,
    fromCur: CurrencyCode,
    toCur: CurrencyCode,
    qBase: CurrencyCode
  ) => {
    const fVal = parseFloat(nextFromStr);
    const rVal = parseFloat(nextRateStr);
    const tVal = parseFloat(nextToStr);
    const hasF = Number.isFinite(fVal) && fVal > 0;
    const hasR = Number.isFinite(rVal) && rVal > 0;
    const hasT = Number.isFinite(tVal) && tVal > 0;

    if (edited === 'from') {
      if (hasF && hasT && autoField === 'rate') {
        const calcR = computeExchangeRate(fromCur, fVal, toCur, tVal, qBase);
        setRateStr(calcR > 0 ? String(calcR) : '');
      } else if (hasF && hasR) {
        const calcT = computeToAmountFromRate(fromCur, fVal, rVal, qBase);
        setToAmountStr(calcT > 0 ? String(calcT) : '');
        setAutoField('to');
      } else if (hasF && hasT) {
        const calcR = computeExchangeRate(fromCur, fVal, toCur, tVal, qBase);
        setRateStr(calcR > 0 ? String(calcR) : '');
        setAutoField('rate');
      }
    } else if (edited === 'to') {
      if (hasF && hasT) {
        // Most common real-world case: user knows paid CNY and received SGD -> derive actual rate
        const calcR = computeExchangeRate(fromCur, fVal, toCur, tVal, qBase);
        setRateStr(calcR > 0 ? String(calcR) : '');
        setAutoField('rate');
      } else if (hasT && hasR) {
        const calcF = computeFromAmountFromRate(fromCur, tVal, rVal, qBase);
        setFromAmountStr(calcF > 0 ? String(calcF) : '');
        setAutoField('from');
      }
    } else if (edited === 'rate') {
      if (hasF && hasR) {
        const calcT = computeToAmountFromRate(fromCur, fVal, rVal, qBase);
        setToAmountStr(calcT > 0 ? String(calcT) : '');
        setAutoField('to');
      } else if (hasT && hasR) {
        const calcF = computeFromAmountFromRate(fromCur, tVal, rVal, qBase);
        setFromAmountStr(calcF > 0 ? String(calcF) : '');
        setAutoField('from');
      }
    }
  };

  const handleCurrencyChange = (side: 'from' | 'to', nextCur: CurrencyCode) => {
    let nextFrom = side === 'from' ? nextCur : fromCurrency;
    let nextTo = side === 'to' ? nextCur : toCurrency;
    if (nextFrom === nextTo) {
      // Automatically swap the other side
      if (side === 'from') nextTo = fromCurrency;
      else nextFrom = toCurrency;
    }
    const nextBase = resolveDefaultQuoteBase(nextFrom, nextTo);
    const suggested = getSuggestedRate(nextFrom, nextTo, nextBase);
    setFromCurrency(nextFrom);
    setToCurrency(nextTo);
    setQuoteBase(nextBase);
    setRateStr(String(suggested));
    const fVal = parseFloat(fromAmountStr);
    if (Number.isFinite(fVal) && fVal > 0) {
      const calcT = computeToAmountFromRate(nextFrom, fVal, suggested, nextBase);
      setToAmountStr(String(calcT));
      setAutoField('to');
    }
  };

  const handleSwapPair = () => {
    const nextFrom = toCurrency;
    const nextTo = fromCurrency;
    const nextBase = resolveDefaultQuoteBase(nextFrom, nextTo);
    const suggested = getSuggestedRate(nextFrom, nextTo, nextBase);
    setFromCurrency(nextFrom);
    setToCurrency(nextTo);
    setQuoteBase(nextBase);
    setRateStr(String(suggested));
    setFromAmountStr(toAmountStr);
    setToAmountStr(fromAmountStr);
  };

  const handleFlipQuoteDirection = () => {
    const nextBase = quoteBase === fromCurrency ? toCurrency : fromCurrency;
    const currentR = parseFloat(rateStr);
    setQuoteBase(nextBase);
    if (Number.isFinite(currentR) && currentR > 0) {
      setRateStr(String(Number((1 / currentR).toFixed(6))));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fVal = parseFloat(fromAmountStr);
    const rVal = parseFloat(rateStr);
    const tVal = parseFloat(toAmountStr);

    if (!Number.isFinite(fVal) || fVal <= 0) {
      onError('请输入有效的原币种数量');
      return;
    }
    if (!Number.isFinite(tVal) || tVal <= 0) {
      onError('请输入有效的换得币种数量');
      return;
    }
    if (!Number.isFinite(rVal) || rVal <= 0) {
      onError('请输入有效的成交汇率');
      return;
    }

    setSubmitting(true);
    try {
      await createFxExchange({
        exchangeDate,
        fromCurrency,
        fromAmount: fVal,
        toCurrency,
        toAmount: tVal,
        exchangeRate: rVal,
        quoteBaseCurrency: quoteBase,
        channel,
        note,
      });
      onSaved(
        `已记录换汇: ${fVal} ${fromCurrency} -> ${tVal} ${toCurrency}`
      );
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存换汇失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      title="记录一笔换汇"
      subtitle="纯离线三算一: 填任意两项(原数量/汇率/换得数量)自动算第三项"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Currency Pair Picker */}
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1.5">
              原币种 (卖出 / 支出)
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {SUPPORTED_CURRENCIES.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleCurrencyChange('from', code)}
                  className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    fromCurrency === code
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {code} {CURRENCY_META[code].shortName}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={handleSwapPair}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <ArrowDownUp className="w-3.5 h-3.5 text-teal-700" />
              <span>对调买卖方向</span>
            </button>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500 mb-1.5">
              换得币种 (买入 / 获得)
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {SUPPORTED_CURRENCIES.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleCurrencyChange('to', code)}
                  className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    toCurrency === code
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {code} {CURRENCY_META[code].shortName}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 3-from-2 Inputs */}
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">
                原币种数量 ({fromCurrency} {CURRENCY_META[fromCurrency].name})
              </label>
              {autoField === 'from' && fromAmountStr && (
                <span className="text-[11px] font-medium text-teal-700">
                  已自动算出
                </span>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                {CURRENCY_META[fromCurrency].symbol}
              </span>
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={fromAmountStr}
                onChange={(e) => {
                  const v = e.target.value;
                  setFromAmountStr(v);
                  recalculate(
                    v,
                    rateStr,
                    toAmountStr,
                    'from',
                    fromCurrency,
                    toCurrency,
                    quoteBase
                  );
                }}
                placeholder="例如 10002.65"
                className="w-full pl-11 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">
                成交汇率 (1 {quoteBase} = ? {otherQuoteCurrency})
              </label>
              <button
                type="button"
                onClick={handleFlipQuoteDirection}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-800"
              >
                <RefreshCw className="w-3 h-3" />
                <span>切换牌价方向</span>
              </button>
            </div>
            <input
              type="number"
              step="0.000001"
              inputMode="decimal"
              value={rateStr}
              onChange={(e) => {
                const v = e.target.value;
                setRateStr(v);
                recalculate(
                  fromAmountStr,
                  v,
                  toAmountStr,
                  'rate',
                  fromCurrency,
                  toCurrency,
                  quoteBase
                );
              }}
              placeholder="输入汇率或填完两侧数量自动反算"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">
                换得币种数量 ({toCurrency} {CURRENCY_META[toCurrency].name})
              </label>
              {autoField === 'to' && toAmountStr && (
                <span className="text-[11px] font-medium text-teal-700">
                  已自动算出
                </span>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                {CURRENCY_META[toCurrency].symbol}
              </span>
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={toAmountStr}
                onChange={(e) => {
                  const v = e.target.value;
                  setToAmountStr(v);
                  recalculate(
                    fromAmountStr,
                    rateStr,
                    v,
                    'to',
                    fromCurrency,
                    toCurrency,
                    quoteBase
                  );
                }}
                placeholder="例如 1837.00"
                className="w-full pl-11 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
          </div>
        </div>

        {/* Date & Channel */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              换汇日期
            </label>
            <input
              type="date"
              value={exchangeDate}
              onChange={(e) => setExchangeDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              备注
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="如 交房租购汇"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
            />
          </div>
        </div>

        <div>
          <div className="text-xs font-medium text-slate-500 mb-1.5">换汇渠道</div>
          <div className="flex flex-wrap gap-1.5">
            {FX_CHANNEL_PRESETS.map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannel(ch)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  channel === ch
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
        >
          {submitting ? '保存中...' : '保存换汇记录'}
        </button>
      </form>
    </ModalSheet>
  );
};
