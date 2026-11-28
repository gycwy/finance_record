import React, { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { CURRENCY_META, MARKET_META } from '../../constants/presets';
import {
  createInvestmentAsset,
  deleteInvestmentAsset,
  isGoldAsset,
  listTradesByAsset,
  recordInvestmentTrade,
  updateAssetSnapshot,
} from '../../services/portfolioService';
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
  defaultGoldPriceCny: number;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

type AssetTabMode = 'TRADE' | 'EDIT' | 'HISTORY';

export const AssetActionSheet: React.FC<AssetActionSheetProps> = ({
  open,
  editingAsset,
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

  // Trade recording state
  const [tradeAction, setTradeAction] = useState<'BUY' | 'SELL' | 'DIVIDEND'>('BUY');
  const [tradeDate, setTradeDate] = useState<string>(getTodayIso());
  const [tradeQty, setTradeQty] = useState<string>('');
  const [tradePrice, setTradePrice] = useState<string>('');
  const [tradeFee, setTradeFee] = useState<string>('0');
  const [tradeNote, setTradeNote] = useState<string>('');
  const [trades, setTrades] = useState<InvestmentTrade[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    if (editingAsset) {
      setDetailTab('TRADE');
      setAssetClass(editingAsset.assetClass);
      setMarket(editingAsset.market);
      setCurrency(editingAsset.currency);
      setName(editingAsset.name);
      setSymbol(editingAsset.symbol);
      setQuantity(String(editingAsset.quantity));
      setAvgCostPrice(String(editingAsset.avgCostPrice));
      setCurrentPrice(String(editingAsset.currentPrice));
      setExtraFee(String(editingAsset.extraFeeTotal));
      setTargetCap(
        editingAsset.targetCapCny ? String(editingAsset.targetCapCny) : ''
      );
      setStrategyNote(editingAsset.strategyNote);

      setTradeAction('BUY');
      setTradeDate(getTodayIso());
      setTradeQty('');
      setTradePrice(String(editingAsset.currentPrice));
      setTradeFee('0');
      setTradeNote('');
      listTradesByAsset(editingAsset.id).then(setTrades);
    } else {
      setAssetClass('STOCK');
      setMarket('CN');
      setCurrency('CNY');
      setName('');
      setSymbol('');
      setQuantity('');
      setAvgCostPrice('');
      setCurrentPrice('');
      setExtraFee('0');
      setTargetCap('');
      setStrategyNote('');
      setTrades([]);
    }
  }, [open, editingAsset, defaultGoldPriceCny]);

  const handleSelectAssetClass = (next: AssetClass) => {
    setAssetClass(next);
    if (isGoldAsset(next)) {
      setMarket('GOLD_CN');
      setCurrency('CNY');
      setSymbol(next === 'GOLD_PAPER' ? 'AU9999' : 'BAR');
      if (!currentPrice) setCurrentPrice(String(defaultGoldPriceCny));
      if (!name) {
        setName(next === 'GOLD_PAPER' ? '银行积存金' : '投资金条/金豆');
      }
    } else {
      setMarket('CN');
      setCurrency('CNY');
      if (symbol === 'AU9999' || symbol === 'BAR') setSymbol('');
      if (name === '银行积存金' || name === '投资金条/金豆') setName('');
    }
  };

  const handleSelectMarket = (m: MarketCode) => {
    setMarket(m);
    setCurrency(MARKET_META[m].defaultCurrency);
  };

  const isGold = isGoldAsset(assetClass);
  const unitLabel = isGold ? '克 (g)' : assetClass === 'FUND' ? '份' : '股';

  const buyFeeLabel = isGold
    ? '买入手续费 / 工费 (手填)'
    : assetClass === 'FUND'
      ? '申购手续费 (手填)'
      : '买入佣金/手续费 (手填)';

  const sellFeeLabel = isGold
    ? '黄金卖出/回购手续费 (手填)'
    : assetClass === 'FUND'
      ? '基金赎回手续费 (手填)'
      : '卖出佣金+印花税 (手填)';

  const codePlaceholder = isGold
    ? 'AU9999'
    : assetClass === 'FUND'
      ? '011452'
      : market === 'CN'
        ? '600519 / 510300'
        : market === 'HK'
          ? '00700'
          : 'NVDA / QQQ';

  // Live preview of sell settlement after manual sell fee
  const sellPreview = useMemo(() => {
    if (!editingAsset || tradeAction !== 'SELL') return null;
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
  }, [editingAsset, tradeAction, tradeQty, tradePrice, tradeFee]);

  const handleCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyVal = parseFloat(quantity);
    const costVal = parseFloat(avgCostPrice);
    const curVal = parseFloat(currentPrice || avgCostPrice);
    const feeVal = Math.max(0, parseFloat(extraFee) || 0);
    const capVal = parseFloat(targetCap);

    if (!name.trim()) {
      onError('请输入标的名称');
      return;
    }
    if (!Number.isFinite(qtyVal) || qtyVal < 0) {
      onError(`请输入有效的持有${unitLabel}数量`);
      return;
    }
    if (!Number.isFinite(costVal) || costVal < 0) {
      onError('请输入有效的成本单价');
      return;
    }

    setSubmitting(true);
    try {
      if (editingAsset) {
        await updateAssetSnapshot(editingAsset.id, {
          name,
          symbol,
          quantity: qtyVal,
          avgCostPrice: costVal,
          currentPrice: Number.isFinite(curVal) ? curVal : costVal,
          extraFeeTotal: feeVal,
          targetCapCny: Number.isFinite(capVal) && capVal > 0 ? capVal : null,
          strategyNote,
        });
        onSaved('已更新持仓快照');
      } else {
        await createInvestmentAsset({
          assetClass,
          symbol,
          name,
          market,
          currency,
          quantity: qtyVal,
          avgCostPrice: costVal,
          currentPrice: Number.isFinite(curVal) ? curVal : costVal,
          extraFeeTotal: feeVal,
          targetCapCny: Number.isFinite(capVal) && capVal > 0 ? capVal : null,
          strategyNote,
        });
        onSaved(`已添加持仓: ${name}`);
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
    const q = tradeAction === 'DIVIDEND' ? 1 : parseFloat(tradeQty);
    const p = parseFloat(tradePrice);
    const f = Math.max(0, parseFloat(tradeFee) || 0);

    if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) {
      onError('请输入大于 0 的数量和价格/金额');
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
      const actionLabel =
        tradeAction === 'BUY'
          ? '加仓买入'
          : tradeAction === 'SELL'
            ? '减仓卖出'
            : '分红入账';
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
      onSaved(`已删除持仓: ${editingAsset.name}`);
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
      title={editingAsset ? editingAsset.name : '新增理财持仓'}
      subtitle={
        editingAsset
          ? `${MARKET_META[editingAsset.market]?.label ?? editingAsset.market} · 持有 ${formatNumber(editingAsset.quantity, isGold ? 3 : 2)} ${unitLabel}`
          : '支持 A股/ETF、港股、美股、场外基金与黄金，均可手填买卖手续费'
      }
      onClose={onClose}
    >
      {editingAsset && (
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 mb-4">
          {(
            [
              { id: 'TRADE', label: '加减仓 / 卖出' },
              { id: 'EDIT', label: '校准仓位与费用' },
              { id: 'HISTORY', label: `交易记录 (${trades.length})` },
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

      {/* TRADE MODE (BUY / SELL with explicit manual fee / DIVIDEND) */}
      {editingAsset && detailTab === 'TRADE' && (
        <form onSubmit={handleRecordTrade} className="space-y-4">
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'BUY', label: '加仓买入' },
                { id: 'SELL', label: '减仓卖出' },
                { id: 'DIVIDEND', label: '分红/派息' },
              ] as const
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
                  ? `到手分红总额 (${editingAsset.currency})`
                  : `成交单价 (${CURRENCY_META[editingAsset.currency].symbol}/${isGold ? '克' : '股'})`}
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
            placeholder="交易备注 (可选，如 回调补仓 / 止盈卖出)"
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
          />

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting
              ? '计算并保存中...'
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
                const label =
                  tr.action === 'BUY'
                    ? '买入'
                    : tr.action === 'SELL'
                      ? '卖出'
                      : tr.action === 'DIVIDEND'
                        ? '分红'
                        : '校准';
                return (
                  <div
                    key={tr.id}
                    className="p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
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
                        数量 {formatNumber(tr.quantity, isGold ? 3 : 2)} · 单价{' '}
                        {formatMoney(tr.unitPrice, editingAsset.currency)}
                        {tr.fee > 0 && (
                          <span className="text-amber-700 font-medium">
                            {' '}
                            · 手续费 {formatMoney(tr.fee, editingAsset.currency)}
                          </span>
                        )}
                      </div>
                    </div>
                    {tr.realizedPnl !== 0 && (
                      <div className="text-right font-semibold tabular-nums text-teal-700">
                        净盈亏{' '}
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
                      { id: 'STOCK', label: '股票 / ETF' },
                      { id: 'FUND', label: '场外基金' },
                      { id: 'GOLD_PAPER', label: '账户金 / 积存金' },
                      { id: 'GOLD_PHYSICAL', label: '实物黄金 (金条/金豆)' },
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
                            : 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {!isGold && (
                <div>
                  <div className="text-xs font-medium text-slate-500 mb-1.5">
                    交易市场 (仅 A股 / 港股 / 美股)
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
                          ? 'A股 / CNY'
                          : m === 'HK'
                            ? '港股 / HKD'
                            : '美股 / USD'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                标的名称
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  isGold ? '如 工行积存金 / 周大福金豆' : '如 沪深300ETF / 腾讯控股 / NVDA'
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-medium outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                行情代码
              </label>
              <input
                type="text"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder={codePlaceholder}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm uppercase outline-none focus:border-teal-600"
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
                placeholder={isGold ? '如 35.50' : '如 200'}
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
                placeholder={isGold ? '如 740.00' : '如 4.10'}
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
                placeholder="可手填或一键刷新"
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

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                单标的仓位上限 (CNY，可选)
              </label>
              <input
                type="number"
                step="100"
                value={targetCap}
                onChange={(e) => setTargetCap(e.target.value)}
                placeholder="如 15000"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm tabular-nums outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                策略 / 止盈备注
              </label>
              <input
                type="text"
                value={strategyNote}
                onChange={(e) => setStrategyNote(e.target.value)}
                placeholder="如 涨10个点清仓"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting ? '保存中...' : editingAsset ? '保存仓位校准' : '确认添加持仓'}
          </button>

          {editingAsset && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleDelete}
              className="w-full py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4" />
              <span>删除该标的及记录</span>
            </button>
          )}
        </form>
      )}
    </ModalSheet>
  );
};
