import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Radio, Search, Trash2 } from 'lucide-react';
import {
  CURRENCY_META,
  MARKET_META,
  SUPPORTED_CURRENCIES,
} from '../../constants/presets';
import {
  createInvestmentAsset,
  deleteInvestmentAsset,
  isBondAsset,
  isCashAsset,
  isGoldAsset,
  listTradesByAsset,
  recordInvestmentTrade,
  updateAssetSnapshot,
} from '../../services/portfolioService';
import {
  containsGarbledChars,
  isQuoteKeyConsistentWithSymbol,
  lookupSymbolLiveQuoteCandidates,
  type SingleSymbolQuoteLookup,
} from '../../services/quoteService';
import type {
  AssetClass,
  CurrencyCode,
  InvestmentAsset,
  InvestmentTrade,
  MarketCode,
} from '../../types/finance';
import { formatMoney, formatNumber, getTodayIso } from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';

interface AssetActionSheetProps {
  open: boolean;
  editingAsset: InvestmentAsset | null;
  defaultAssetClass?: AssetClass;
  defaultGoldPriceCny: number;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

type AssetTabMode = 'TRADE' | 'EDIT' | 'HISTORY';

export const AssetActionSheet: React.FC<AssetActionSheetProps> = ({
  open,
  editingAsset,
  defaultAssetClass = 'STOCK',
  defaultGoldPriceCny,
  onClose,
  onSaved,
  onError,
}) => {
  const [detailTab, setDetailTab] = useState<AssetTabMode>('TRADE');
  const [assetClass, setAssetClass] = useState<AssetClass>('STOCK');
  const [market, setMarket] = useState<MarketCode>('CN');
  const [currency, setCurrency] = useState<CurrencyCode>('CNY');
  const [name, setName] = useState<string>('');
  const [symbol, setSymbol] = useState<string>('');
  const [quantity, setQuantity] = useState<string>('');
  const [avgCostPrice, setAvgCostPrice] = useState<string>('');
  const [currentPrice, setCurrentPrice] = useState<string>('');
  const [extraFee, setExtraFee] = useState<string>('0');
  const [targetCap, setTargetCap] = useState<string>('');
  const [strategyNote, setStrategyNote] = useState<string>('');
  const [quoteKey, setQuoteKey] = useState<string>('');
  const [quoteSource, setQuoteSource] = useState<string>('');
  const [detectedQuoteName, setDetectedQuoteName] = useState<string>('');
  const [detectedQuotePrice, setDetectedQuotePrice] = useState<string>('');
  const [lookupCandidates, setLookupCandidates] = useState<
    SingleSymbolQuoteLookup[]
  >([]);
  const [lookingUpCode, setLookingUpCode] = useState<boolean>(false);
  const [lookupHint, setLookupHint] = useState<string>('');

  // Trade recording state
  const [tradeAction, setTradeAction] = useState<'BUY' | 'SELL' | 'DIVIDEND'>('BUY');
  const [tradeDate, setTradeDate] = useState<string>(getTodayIso());
  const [tradeQty, setTradeQty] = useState<string>('');
  const [tradePrice, setTradePrice] = useState<string>('');
  const [tradeFee, setTradeFee] = useState<string>('0');
  const [tradeNote, setTradeNote] = useState<string>('');
  const [trades, setTrades] = useState<InvestmentTrade[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const applyClassDefaults = (next: AssetClass, preserveExisting = false) => {
    setAssetClass(next);
    setLookupHint('');
    setDetectedQuoteName('');
    setDetectedQuotePrice('');
    setLookupCandidates([]);
    if (isCashAsset(next)) {
      setMarket('CASH');
      if (!preserveExisting) {
        setCurrency('CNY');
        setSymbol('CASH');
        setAvgCostPrice('1');
        setCurrentPrice('1');
        setExtraFee('0');
        setQuoteKey('');
        setQuoteSource('');
        setName('现金储备 / 货币基金');
      }
    } else if (isGoldAsset(next)) {
      setMarket('GOLD_CN');
      setCurrency('CNY');
      if (!preserveExisting) {
        setSymbol(next === 'GOLD_PAPER' ? 'AU9999' : 'BAR');
        setCurrentPrice(String(defaultGoldPriceCny));
        setAvgCostPrice('');
        setQuoteKey('');
        setQuoteSource(
          next === 'GOLD_PAPER' ? '上海金交所AU9999实时金价' : ''
        );
        setName(next === 'GOLD_PAPER' ? '银行积存金' : '投资金条/金豆');
      }
    } else {
      setMarket('CN');
      setCurrency('CNY');
      if (!preserveExisting) {
        setSymbol('');
        setAvgCostPrice('');
        setCurrentPrice('');
        setQuoteKey('');
        setQuoteSource('');
        setName('');
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    setLookupHint('');
    setDetectedQuoteName('');
    setDetectedQuotePrice('');
    setLookupCandidates([]);
    if (editingAsset) {
      setDetailTab('TRADE');
      setAssetClass(editingAsset.assetClass);
      setMarket(editingAsset.market);
      setCurrency(editingAsset.currency);
      setName(editingAsset.name);
      setSymbol(editingAsset.symbol);
      setQuantity(String(editingAsset.quantity));
      setAvgCostPrice(
        isCashAsset(editingAsset.assetClass) ? '1' : String(editingAsset.avgCostPrice)
      );
      setCurrentPrice(
        isCashAsset(editingAsset.assetClass) ? '1' : String(editingAsset.currentPrice)
      );
      setExtraFee(String(editingAsset.extraFeeTotal));
      setTargetCap(
        editingAsset.targetCapCny ? String(editingAsset.targetCapCny) : ''
      );
      setStrategyNote(editingAsset.strategyNote);
      setQuoteKey(editingAsset.quoteKey ?? '');
      setQuoteSource(editingAsset.quoteSource ?? '');

      setTradeAction('BUY');
      setTradeDate(getTodayIso());
      setTradeQty('');
      setTradePrice(
        isCashAsset(editingAsset.assetClass) ? '1' : String(editingAsset.currentPrice)
      );
      setTradeFee('0');
      setTradeNote('');
      listTradesByAsset(editingAsset.id).then(setTrades);
    } else {
      setQuantity('');
      setExtraFee('0');
      setTargetCap('');
      setStrategyNote('');
      setQuoteKey('');
      setQuoteSource('');
      setTrades([]);
      applyClassDefaults(defaultAssetClass, false);
    }
  }, [open, editingAsset, defaultAssetClass, defaultGoldPriceCny]);

  const handleSelectAssetClass = (next: AssetClass) => {
    applyClassDefaults(next, false);
  };

  const handleSelectMarket = (m: MarketCode) => {
    setMarket(m);
    setCurrency(MARKET_META[m].defaultCurrency);
    setLookupHint('');
    setLookupCandidates([]);
    setQuoteKey('');
    setQuoteSource('');
  };

  const isGold = isGoldAsset(assetClass);
  const isCash = isCashAsset(assetClass);
  const isBond = isBondAsset(assetClass);

  const unitLabel = isCash
    ? CURRENCY_META[currency].shortName
    : isGold
      ? '克 (g)'
      : isBond
        ? '张/份'
        : assetClass === 'FUND'
          ? '份'
          : '股';

  const buyFeeLabel = isGold
    ? '买入手续费 / 工费 (手填)'
    : assetClass === 'FUND'
      ? '申购/买入佣金 (手填)'
      : isBond
        ? '债券买入佣金/费率 (手填)'
        : '买入佣金/手续费 (手填)';

  const sellFeeLabel = isGold
    ? '黄金卖出/回购手续费 (手填)'
    : assetClass === 'FUND'
      ? '赎回费/卖出佣金 (手填)'
      : isBond
        ? '债券卖出/赎回手续费 (手填)'
        : '卖出佣金+印花税 (手填)';

  const codePlaceholder = isGold
    ? 'AU9999'
    : isBond
      ? market === 'CN'
        ? '511260 / 113682 / 019547 / 006662'
        : market === 'HK'
          ? '02808'
          : 'TLT / SGOV'
      : assetClass === 'FUND'
        ? market === 'CN'
          ? '510300 / 159915 / 161725 / 011452'
          : market === 'HK'
            ? '02800'
            : 'QQQ / VOO'
        : market === 'CN'
          ? '600519 / 510300'
          : market === 'HK'
            ? '00700'
            : 'NVDA / AAPL';

  const applyQuoteCandidate = (
    res: SingleSymbolQuoteLookup,
    forceReplaceName = false
  ) => {
    const previousDetected = detectedQuoteName;
    const previousPrice = detectedQuotePrice;
    const priceStr = String(res.price);

    setQuoteKey(res.matchedKey);
    setQuoteSource(res.sourceLabel);
    setDetectedQuoteName(res.name);
    setDetectedQuotePrice(priceStr);
    setCurrentPrice(priceStr);
    if (
      !editingAsset &&
      (!avgCostPrice.trim() ||
        (previousPrice && avgCostPrice.trim() === previousPrice))
    ) {
      setAvgCostPrice(priceStr);
    }
    if (
      res.name &&
      (forceReplaceName ||
        !name.trim() ||
        containsGarbledChars(name) ||
        (previousDetected && name.trim() === previousDetected))
    ) {
      setName(res.name);
    }
    setLookupHint(
      `已选来源：${res.marketTag} · ${res.sourceLabel}${res.name ? ` · ${res.name}` : ''} · 最新价 ${formatMoney(res.price, currency, { decimals: 4 })}`
    );
  };

  const handleLookupLiveCode = async (silentIfInvalid = false) => {
    const trimmed = symbol.trim();
    if (!trimmed || isCash || isGold) return;
    setLookingUpCode(true);
    setLookupHint('');
    try {
      const results = await lookupSymbolLiveQuoteCandidates({
        assetClass,
        market,
        symbol: trimmed,
      });
      setLookupCandidates(results);
      if (results.length === 0) {
        if (!silentIfInvalid) {
          setLookupHint('未匹配到该代码的实时行情，可手动填写价格或检查市场/代码');
        }
        return;
      }
      const preferred =
        (quoteKey
          ? results.find(
              (r) => r.matchedKey.toLowerCase() === quoteKey.toLowerCase()
            )
          : undefined) ?? results[0];
      applyQuoteCandidate(preferred, false);
    } catch {
      setLookupCandidates([]);
      if (!silentIfInvalid) {
        setLookupHint('网络暂不可用，可先手动录入价格，联网后一键刷新');
      }
    } finally {
      setLookingUpCode(false);
    }
  };

  // Live preview of sell settlement after manual sell fee (non-cash)
  const sellPreview = useMemo(() => {
    if (!editingAsset || isCash || tradeAction !== 'SELL') return null;
    const q = parseFloat(tradeQty);
    const p = parseFloat(tradePrice);
    const f = Math.max(0, parseFloat(tradeFee) || 0);
    if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) {
      return null;
    }
    const gross = q * p;
    const netReceived = gross - f;
    const sellRatio =
      editingAsset.quantity > 0 ? Math.min(1, q / editingAsset.quantity) : 1;
    const releasedBuyFee = editingAsset.extraFeeTotal * sellRatio;
    const netPnl = (p - editingAsset.avgCostPrice) * q - f - releasedBuyFee;
    return { gross, fee: f, netReceived, netPnl };
  }, [editingAsset, isCash, tradeAction, tradeQty, tradePrice, tradeFee]);

  const handleCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyVal = parseFloat(quantity);
    const costVal = isCash ? 1 : parseFloat(avgCostPrice);
    const curVal = isCash ? 1 : parseFloat(currentPrice || avgCostPrice);
    const feeVal = isCash ? 0 : Math.max(0, parseFloat(extraFee) || 0);
    const capVal = parseFloat(targetCap);

    if (!name.trim()) {
      onError(isCash ? '请输入现金账户名称' : '请输入标的名称（或输入代码点识别）');
      return;
    }
    if (!Number.isFinite(qtyVal) || qtyVal < 0) {
      onError(isCash ? '请输入有效的现金金额' : `请输入有效的持有${unitLabel}数量`);
      return;
    }
    if (!isCash && (!Number.isFinite(costVal) || costVal < 0)) {
      onError('请输入有效的成本单价');
      return;
    }

    setSubmitting(true);
    try {
      if (editingAsset) {
        await updateAssetSnapshot(editingAsset.id, {
          name,
          symbol: isCash ? 'CASH' : symbol,
          quantity: qtyVal,
          avgCostPrice: costVal,
          currentPrice: Number.isFinite(curVal) ? curVal : costVal,
          extraFeeTotal: feeVal,
          targetCapCny: Number.isFinite(capVal) && capVal > 0 ? capVal : null,
          strategyNote,
          quoteKey: isCash ? '' : quoteKey,
          quoteSource: isCash ? '' : quoteSource,
        });
        onSaved(isCash ? '已更新现金仓位' : '已更新持仓快照');
      } else {
        await createInvestmentAsset({
          assetClass,
          symbol: isCash ? 'CASH' : symbol,
          name,
          market: isCash ? 'CASH' : market,
          currency,
          quantity: qtyVal,
          avgCostPrice: costVal,
          currentPrice: Number.isFinite(curVal) ? curVal : costVal,
          extraFeeTotal: feeVal,
          targetCapCny: Number.isFinite(capVal) && capVal > 0 ? capVal : null,
          strategyNote,
          quoteKey: isCash ? '' : quoteKey,
          quoteSource: isCash ? '' : quoteSource,
        });
        onSaved(isCash ? `已添加现金仓位: ${name}` : `已添加持仓: ${name}`);
      }
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordTrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAsset) return;
    const isCashEditing = isCashAsset(editingAsset.assetClass);
    const q = tradeAction === 'DIVIDEND' ? 1 : parseFloat(tradeQty);
    const p =
      isCashEditing && tradeAction !== 'DIVIDEND' ? 1 : parseFloat(tradePrice);
    const f = Math.max(0, parseFloat(tradeFee) || 0);

    if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) {
      onError('请输入大于 0 的数量或金额');
      return;
    }
    setSubmitting(true);
    try {
      await recordInvestmentTrade({
        assetId: editingAsset.id,
        tradeDate,
        action: tradeAction,
        quantity: q,
        unitPrice: p,
        fee: f,
        note: tradeNote,
      });
      const actionLabel = isCashEditing
        ? tradeAction === 'BUY'
          ? '资金存入'
          : tradeAction === 'SELL'
            ? '资金取出'
            : '利息收益'
        : tradeAction === 'BUY'
          ? '加仓买入'
          : tradeAction === 'SELL'
            ? '减仓卖出'
            : '分红/派息入账';
      onSaved(`${editingAsset.name} ${actionLabel}已记录`);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '记录交易失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingAsset) return;
    setSubmitting(true);
    try {
      await deleteInvestmentAsset(editingAsset.id);
      onSaved(`已删除: ${editingAsset.name}`);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      title={editingAsset ? editingAsset.name : '新增理财持仓 / 债券 / 现金'}
      subtitle={
        editingAsset
          ? isCash
            ? `现金仓位 · 当前余额 ${formatMoney(editingAsset.quantity, editingAsset.currency)}`
            : `${MARKET_META[editingAsset.market]?.label ?? editingAsset.market} · 持有 ${formatNumber(editingAsset.quantity, isGold ? 3 : 2)} ${unitLabel}${editingAsset.quoteSource ? ` · ${editingAsset.quoteSource}` : ''}`
          : '支持 股票、A股场内/场外基金、债券/可转债/债基、黄金及现金仓位'
      }
      onClose={onClose}
    >
      {editingAsset && (
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 mb-4">
          {(
            [
              { id: 'TRADE', label: isCash ? '存入 / 取出' : '加减仓 / 卖出' },
              { id: 'EDIT', label: isCash ? '校准余额' : '校准仓位与来源' },
              { id: 'HISTORY', label: `记录 (${trades.length})` },
            ] as { id: AssetTabMode; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDetailTab(t.id)}
              className={`py-2 rounded-lg text-xs font-medium transition-colors ${
                detailTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* TRADE MODE */}
      {editingAsset && detailTab === 'TRADE' && (
        <form onSubmit={handleRecordTrade} className="space-y-4">
          <div className="grid grid-cols-3 gap-1.5">
            {(
              isCash
                ? ([
                    { id: 'BUY', label: '存入资金' },
                    { id: 'SELL', label: '取出资金' },
                    { id: 'DIVIDEND', label: '利息收益' },
                  ] as const)
                : ([
                    { id: 'BUY', label: '加仓买入' },
                    { id: 'SELL', label: '减仓卖出' },
                    { id: 'DIVIDEND', label: isBond ? '票息/派息' : '分红/派息' },
                  ] as const)
            ).map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => setTradeAction(act.id)}
                className={`py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                  tradeAction === act.id
                    ? act.id === 'SELL'
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-teal-700 border-teal-700 text-white'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                {act.label}
              </button>
            ))}
          </div>

          {isCash ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {tradeAction === 'BUY'
                    ? `存入金额 (${CURRENCY_META[editingAsset.currency].symbol})`
                    : tradeAction === 'SELL'
                      ? `取出金额 (${CURRENCY_META[editingAsset.currency].symbol})`
                      : `收到利息/货基收益 (${CURRENCY_META[editingAsset.currency].symbol})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={tradeAction === 'DIVIDEND' ? tradePrice : tradeQty}
                  onChange={(e) => {
                    if (tradeAction === 'DIVIDEND') setTradePrice(e.target.value);
                    else setTradeQty(e.target.value);
                  }}
                  placeholder="例如 5000.00"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-lg font-bold tabular-nums outline-none focus:border-sky-600"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  日期
                </label>
                <input
                  type="date"
                  value={tradeDate}
                  onChange={(e) => setTradeDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
                />
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                {tradeAction !== 'DIVIDEND' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {tradeAction === 'BUY' ? '买入' : '卖出'}数量 ({unitLabel})
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      inputMode="decimal"
                      value={tradeQty}
                      onChange={(e) => setTradeQty(e.target.value)}
                      placeholder={isGold ? '如 5.00' : '如 100'}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
                    />
                  </div>
                )}

                <div className={tradeAction === 'DIVIDEND' ? 'col-span-2' : ''}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {tradeAction === 'DIVIDEND'
                      ? `到手分红/票息总额 (${editingAsset.currency})`
                      : `成交单价 (${CURRENCY_META[editingAsset.currency].symbol}/${isGold ? '克' : isBond ? '张(份)' : assetClass === 'FUND' ? '份' : '股'})`}
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    inputMode="decimal"
                    value={tradePrice}
                    onChange={(e) => setTradePrice(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {tradeAction === 'SELL'
                      ? sellFeeLabel
                      : tradeAction === 'BUY'
                        ? buyFeeLabel
                        : '扣税/手续费 (手填)'}{' '}
                    ({editingAsset.currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={tradeFee}
                    onChange={(e) => setTradeFee(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    交易日期
                  </label>
                  <input
                    type="date"
                    value={tradeDate}
                    onChange={(e) => setTradeDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
                  />
                </div>
              </div>
            </>
          )}

          {/* Real-time Sell Fee & Net Proceeds Preview */}
          {sellPreview && (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span>卖出成交总额</span>
                <span>{formatMoney(sellPreview.gross, editingAsset.currency)}</span>
              </div>
              <div className="flex justify-between text-amber-700">
                <span>本次卖出手续费</span>
                <span>-{formatMoney(sellPreview.fee, editingAsset.currency)}</span>
              </div>
              <div className="flex justify-between font-semibold text-slate-900 pt-1 border-t border-slate-200">
                <span>预计实际到手</span>
                <span>
                  {formatMoney(sellPreview.netReceived, editingAsset.currency)}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-teal-700">
                <span>扣除手续费后预计净盈亏</span>
                <span>
                  {formatMoney(sellPreview.netPnl, editingAsset.currency, {
                    showSign: true,
                  })}
                </span>
              </div>
            </div>
          )}

          <input
            type="text"
            value={tradeNote}
            onChange={(e) => setTradeNote(e.target.value)}
            placeholder={
              isCash ? '备注 (如 卖股回笼 / 补充定投现金池)' : '交易备注 (可选，如 回调补仓 / 止盈卖出)'
            }
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
          />

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting
              ? '保存中...'
              : isCash
                ? '确认提交资金变动'
                : tradeAction === 'SELL'
                  ? '确认卖出并扣除手续费结转盈亏'
                  : '确认提交并重算持仓成本'}
          </button>
        </form>
      )}

      {/* HISTORY MODE */}
      {editingAsset && detailTab === 'HISTORY' && (
        <div className="space-y-2.5">
          {trades.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-6">暂无交易记录</p>
          ) : (
            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
              {trades.map((tr) => {
                const label = isCash
                  ? tr.action === 'BUY'
                    ? '存入'
                    : tr.action === 'SELL'
                      ? '扣款/取出'
                      : tr.action === 'DIVIDEND'
                        ? '利息'
                        : '校准'
                  : tr.action === 'BUY'
                    ? '买入'
                    : tr.action === 'SELL'
                      ? '卖出'
                      : tr.action === 'DIVIDEND'
                        ? isBond
                          ? '票息'
                          : '分红'
                        : '校准';
                return (
                  <div
                    key={tr.id}
                    className="p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
                          {label}
                        </span>
                        <span className="text-slate-600 tabular-nums">
                          {tr.tradeDate}
                        </span>
                        {tr.note && (
                          <span className="text-slate-500">· {tr.note}</span>
                        )}
                      </div>
                      <div className="text-slate-500 tabular-nums mt-1">
                        {isCash ? (
                          <span>
                            金额{' '}
                            {formatMoney(
                              tr.action === 'DIVIDEND' ? tr.unitPrice : tr.quantity,
                              editingAsset.currency
                            )}
                          </span>
                        ) : (
                          <>
                            数量 {formatNumber(tr.quantity, isGold ? 3 : 2)} · 单价{' '}
                            {formatMoney(tr.unitPrice, editingAsset.currency)}
                            {tr.fee > 0 && (
                              <span className="text-amber-700 font-medium">
                                {' '}
                                · 手续费 {formatMoney(tr.fee, editingAsset.currency)}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    {tr.realizedPnl !== 0 && (
                      <div className="text-right font-semibold tabular-nums text-teal-700">
                        {isCash ? '收益 ' : '净盈亏 '}
                        {formatMoney(tr.realizedPnl, editingAsset.currency, {
                          showSign: true,
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CREATE OR DIRECT EDIT MODE */}
      {(!editingAsset || detailTab === 'EDIT') && (
        <form onSubmit={handleCreateOrUpdate} className="space-y-4">
          {!editingAsset && (
            <>
              <div>
                <div className="text-xs font-medium text-slate-500 mb-1.5">
                  资产类型
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'STOCK', label: '股票 / 场内ETF' },
                      { id: 'FUND', label: '基金 (A股/场外)' },
                      { id: 'BOND', label: '债券 / 可转债 / 债基' },
                      { id: 'GOLD_PAPER', label: '账户金 / 积存金' },
                      { id: 'GOLD_PHYSICAL', label: '实物黄金 (金条/金豆)' },
                      { id: 'CASH', label: '现金仓位 / 货币基金' },
                    ] as { id: AssetClass; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectAssetClass(item.id)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                        assetClass === item.id
                          ? isGoldAsset(item.id)
                            ? 'bg-amber-600 border-amber-600 text-white'
                            : isCashAsset(item.id)
                              ? 'bg-sky-700 border-sky-700 text-white'
                              : isBondAsset(item.id)
                                ? 'bg-indigo-700 border-indigo-700 text-white'
                                : 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {isCash ? (
                <div>
                  <div className="text-xs font-medium text-slate-500 mb-1.5">
                    现金币种 (自动按有效汇率折合人民币，可作为定投扣款来源)
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {SUPPORTED_CURRENCIES.map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setCurrency(code)}
                        className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${
                          currency === code
                            ? 'bg-sky-700 border-sky-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        {code} {CURRENCY_META[code].shortName}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                !isGold && (
                  <div>
                    <div className="text-xs font-medium text-slate-500 mb-1.5">
                      交易市场与计价币种
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(['CN', 'HK', 'US'] as MarketCode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleSelectMarket(m)}
                          className={`py-2 rounded-xl text-xs font-semibold border transition-colors ${
                            market === m
                              ? 'bg-teal-700 border-teal-700 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          {m === 'CN'
                            ? '国内A股 / CNY'
                            : m === 'HK'
                              ? '港股市场 / HKD'
                              : '美股市场 / USD'}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}
            </>
          )}

          {isCash ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  现金仓位名称
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如 余额宝货基 / 券商可用现金 / 美元现金池"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-medium outline-none focus:border-sky-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  当前现金金额 ({CURRENCY_META[currency].symbol} {currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="例如 20000.00"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-lg font-bold tabular-nums outline-none focus:border-sky-600"
                />
              </div>
            </>
          ) : (
            <>
              {/* Symbol Code Input + Real-Time Source Resolver */}
              <div className="space-y-2">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {isBond
                        ? '债券代码 (输入代码识别实时来源)'
                        : assetClass === 'FUND'
                          ? '基金代码 (支持A股场内ETF/LOF及场外基金)'
                          : '行情代码'}
                    </label>
                    <input
                      type="text"
                      value={symbol}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setSymbol(nextVal);
                        setLookupCandidates([]);
                        if (
                          quoteKey &&
                          !isQuoteKeyConsistentWithSymbol(quoteKey, nextVal, market)
                        ) {
                          setQuoteKey('');
                          setQuoteSource('');
                          setLookupHint('');
                        }
                      }}
                      onBlur={() => {
                        if (!isGold && symbol.trim().length >= 2) {
                          handleLookupLiveCode(true);
                        }
                      }}
                      placeholder={codePlaceholder}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold uppercase outline-none focus:border-teal-600"
                    />
                  </div>
                  {!isGold && (
                    <button
                      type="button"
                      disabled={lookingUpCode || !symbol.trim()}
                      onClick={() => handleLookupLiveCode(false)}
                      className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-45 shrink-0"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{lookingUpCode ? '识别中...' : '识别实时源'}</span>
                    </button>
                  )}
                </div>

                {/* Multi-Source Picker when the same code matches multiple sources (e.g. SH/SZ/BJ/JJ) */}
                {lookupCandidates.length > 1 && (
                  <div className="rounded-2xl bg-amber-50/80 border border-amber-200 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="text-[11px] font-bold text-amber-900">
                        同代码识别到 {lookupCandidates.length} 个行情来源，请点选：
                      </span>
                      <span className="text-[10px] text-amber-700">
                        保存后将锁定所选来源
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {lookupCandidates.map((cand) => {
                        const selected =
                          quoteKey.toLowerCase() === cand.matchedKey.toLowerCase();
                        return (
                          <button
                            key={cand.matchedKey}
                            type="button"
                            onClick={() => applyQuoteCandidate(cand, true)}
                            className={`w-full text-left px-2.5 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                              selected
                                ? 'bg-teal-700 border-teal-700 text-white shadow-xs'
                                : 'bg-white border-amber-200/80 text-slate-900 hover:bg-amber-50'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                    selected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {cand.marketTag}
                                </span>
                                <span className="text-xs font-bold truncate">
                                  {cand.name || cand.symbol}
                                </span>
                                {cand.recommended && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                      selected
                                        ? 'bg-teal-500 text-white'
                                        : 'bg-teal-50 text-teal-700'
                                    }`}
                                  >
                                    推荐
                                  </span>
                                )}
                              </div>
                              <div
                                className={`text-[10px] mt-0.5 truncate ${
                                  selected ? 'text-teal-100' : 'text-slate-500'
                                }`}
                              >
                                {cand.sourceLabel} · {cand.matchedKey.toUpperCase()}
                              </div>
                            </div>
                            <div className="text-right shrink-0 flex items-center gap-1.5">
                              <span
                                className={`text-xs font-bold tabular-nums ${
                                  selected ? 'text-white' : 'text-slate-900'
                                }`}
                              >
                                {formatMoney(cand.price, currency, { decimals: 4 })}
                              </span>
                              {selected && (
                                <CheckCircle2 className="w-4 h-4 text-teal-200 shrink-0" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {lookupCandidates.length <= 1 && (lookupHint || quoteSource) && (
                  <div className="rounded-xl bg-teal-50/90 border border-teal-200/80 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-teal-900">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Radio className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span className="truncate font-medium">
                        {lookupHint ||
                          `实时行情来源：${quoteSource}${quoteKey ? ` (${quoteKey.toUpperCase()})` : ''}`}
                      </span>
                    </div>
                    {detectedQuoteName &&
                      name.trim() &&
                      name.trim() !== detectedQuoteName && (
                        <button
                          type="button"
                          onClick={() => setName(detectedQuoteName)}
                          className="inline-flex items-center gap-0.5 text-teal-700 font-semibold hover:underline shrink-0"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>用简称</span>
                        </button>
                      )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    标的名称
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      isGold
                        ? '如 工行积存金 / 周大福金豆'
                        : isBond
                          ? '输入上方债券代码可自动识别名称，如 十年国债ETF / 益丰转债'
                          : assetClass === 'FUND'
                            ? '如 沪深300ETF / 创业板ETF / 招商中证白酒'
                            : '如 贵州茅台 / 腾讯控股 / NVDA'
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-medium outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    持有数量 ({unitLabel})
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    placeholder={isGold ? '如 35.50' : isBond ? '如 100' : '如 1000'}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    持仓成本均价 ({CURRENCY_META[currency].symbol})
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    inputMode="decimal"
                    value={avgCostPrice}
                    onChange={(e) => setAvgCostPrice(e.target.value)}
                    placeholder={
                      isGold ? '如 740.00' : isBond ? '如 120.50' : '如 4.05'
                    }
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    当前最新价 ({CURRENCY_META[currency].symbol})
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    inputMode="decimal"
                    value={currentPrice}
                    onChange={(e) => setCurrentPrice(e.target.value)}
                    placeholder="识别代码或一键刷新"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {editingAsset ? '累计买入手续费/工费' : buyFeeLabel} (
                    {CURRENCY_META[currency].symbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={extraFee}
                    onChange={(e) => setExtraFee(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold tabular-nums outline-none focus:border-teal-600"
                  />
                </div>
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {isCash ? '计划额度上限 (CNY，可选)' : '单标的仓位上限 (CNY，可选)'}
              </label>
              <input
                type="number"
                step="100"
                value={targetCap}
                onChange={(e) => setTargetCap(e.target.value)}
                placeholder={isCash ? '如 20000' : '如 15000'}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm tabular-nums outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {isCash ? '用途 / 存放备注' : '策略 / 止盈备注'}
              </label>
              <input
                type="text"
                value={strategyNote}
                onChange={(e) => setStrategyNote(e.target.value)}
                placeholder={isCash ? '如 定投扣款池' : '如 长期底仓 / 涨10%止盈'}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting
              ? '保存中...'
              : editingAsset
                ? isCash
                  ? '保存现金余额'
                  : '保存仓位校准'
                : isCash
                  ? '确认添加现金仓位'
                  : '确认添加持仓'}
          </button>

          {editingAsset && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleDelete}
              className="w-full py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4" />
              <span>删除该项及记录</span>
            </button>
          )}
        </form>
      )}
    </ModalSheet>
  );
};
