import React, { useMemo, useState } from 'react';
import {
  Coins,
  Edit3,
  Gauge,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { CURRENCY_META, MARKET_META } from '../../constants/presets';
import {
  isGoldAsset,
  refreshPortfolioLivePrices,
  updateAllGoldReferencePrice,
  updateAssetCurrentPrice,
  updatePortfolioPositionPlan,
} from '../../services/portfolioService';
import type {
  AssetValuation,
  InvestmentAsset,
  PnLColorScheme,
  PortfolioSummary,
} from '../../types/finance';
import {
  formatMoney,
  formatNumber,
  formatPercent,
  getPnlBadgeClass,
  getPnlTextClass,
} from '../../utils/format';
import { ModalSheet } from '../ui/ModalSheet';
import { AssetActionSheet } from './AssetActionSheet';

interface PortfolioTabProps {
  summary: PortfolioSummary;
  pnlColorScheme: PnLColorScheme;
  goldReferencePriceCny: number;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

type PortfolioFilter = 'ALL' | 'STOCKS' | 'GOLD';

export const PortfolioTab: React.FC<PortfolioTabProps> = ({
  summary,
  pnlColorScheme,
  goldReferencePriceCny,
  onRefresh,
  onToast,
}) => {
  const [filter, setFilter] = useState<PortfolioFilter>('ALL');
  const [sheetOpen, setSheetOpen] = useState<boolean>(false);
  const [editingAsset, setEditingAsset] = useState<InvestmentAsset | null>(null);
  const [refreshingQuotes, setRefreshingQuotes] = useState<boolean>(false);

  // Quick price update modal
  const [quickPriceTarget, setQuickPriceTarget] = useState<AssetValuation | null>(
    null
  );
  const [quickPriceInput, setQuickPriceInput] = useState<string>('');

  // Batch gold benchmark price modal
  const [goldPriceModalOpen, setGoldPriceModalOpen] = useState<boolean>(false);
  const [goldPriceInput, setGoldPriceInput] = useState<string>(
    String(goldReferencePriceCny)
  );

  // Position Budget & Percentage Control modal
  const [planModalOpen, setPlanModalOpen] = useState<boolean>(false);
  const [planBudgetInput, setPlanBudgetInput] = useState<string>(
    String(summary.totalBudgetCny)
  );
  const [planStocksPct, setPlanStocksPct] = useState<string>(
    String(summary.stocksTargetPct)
  );
  const [planGoldPct, setPlanGoldPct] = useState<string>(
    String(summary.goldTargetPct)
  );

  const visibleValuations = useMemo(() => {
    return summary.valuations.filter((v) => {
      const gold = isGoldAsset(v.asset.assetClass);
      if (filter === 'GOLD') return gold;
      if (filter === 'STOCKS') return !gold;
      return true;
    });
  }, [summary.valuations, filter]);

  const handleOpenCreate = () => {
    setEditingAsset(null);
    setSheetOpen(true);
  };

  const handleOpenAsset = (asset: InvestmentAsset) => {
    setEditingAsset(asset);
    setSheetOpen(true);
  };

  const handleOpenQuickPrice = (e: React.MouseEvent, val: AssetValuation) => {
    e.stopPropagation();
    setQuickPriceTarget(val);
    setQuickPriceInput(String(val.asset.currentPrice));
  };

  const handleOpenPlanModal = () => {
    setPlanBudgetInput(String(summary.totalBudgetCny));
    setPlanStocksPct(String(summary.stocksTargetPct));
    setPlanGoldPct(String(summary.goldTargetPct));
    setPlanModalOpen(true);
  };

  const handleRefreshLiveQuotes = async () => {
    setRefreshingQuotes(true);
    try {
      const outcome = await refreshPortfolioLivePrices();
      await onRefresh();
      const parts: string[] = [];
      if (outcome.goldSpotPriceCny) {
        parts.push(`沪金 ¥${outcome.goldSpotPriceCny.toFixed(2)}/克`);
      }
      parts.push(`已更新 ${outcome.updatedAssetsCount} 项持仓现价`);
      if (outcome.failedNames.length > 0) {
        parts.push(`未匹配: ${outcome.failedNames.slice(0, 2).join('、')}`);
      }
      onToast(
        parts.join(' · '),
        outcome.updatedAssetsCount > 0 || outcome.goldSpotPriceCny
          ? 'success'
          : 'error'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '行情刷新失败，请检查网络', 'error');
    } finally {
      setRefreshingQuotes(false);
    }
  };

  const handleSaveQuickPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPriceTarget) return;
    const nextPrice = parseFloat(quickPriceInput);
    if (!Number.isFinite(nextPrice) || nextPrice < 0) {
      onToast('请输入有效的单价', 'error');
      return;
    }
    await updateAssetCurrentPrice(quickPriceTarget.asset.id, nextPrice);
    setQuickPriceTarget(null);
    await onRefresh();
    onToast(`已更新 ${quickPriceTarget.asset.name} 最新现价`);
  };

  const handleSaveGoldBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseFloat(goldPriceInput);
    if (!Number.isFinite(p) || p <= 0) {
      onToast('请输入大于 0 的今日金价', 'error');
      return;
    }
    await updateAllGoldReferencePrice(p);
    setGoldPriceModalOpen(false);
    await onRefresh();
    onToast(`已将全部人民币黄金现价同步为 ¥${p.toFixed(2)}/克`);
  };

  const handleSavePositionPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = parseFloat(planBudgetInput);
    const sPct = parseFloat(planStocksPct);
    const gPct = parseFloat(planGoldPct);
    if (!Number.isFinite(b) || b <= 0) {
      onToast('请输入大于 0 的计划投入总金额', 'error');
      return;
    }
    if (
      !Number.isFinite(sPct) ||
      !Number.isFinite(gPct) ||
      sPct < 0 ||
      gPct < 0 ||
      sPct + gPct > 100
    ) {
      onToast('股票与黄金目标仓位百分比之和不能超过 100%', 'error');
      return;
    }
    await updatePortfolioPositionPlan({
      totalBudgetCny: b,
      stocksTargetPct: sPct,
      goldTargetPct: gPct,
    });
    setPlanModalOpen(false);
    await onRefresh();
    onToast('已更新理财总投入与仓位控制计划');
  };

  const totalPosPct = summary.totalPositionRatio * 100;
  const stocksPosPct = summary.stocksBudgetRatio * 100;
  const goldPosPct = summary.goldBudgetRatio * 100;
  const isOverTotalCap = summary.remainingBudgetCny < 0;
  const stocksTargetCny = (summary.totalBudgetCny * summary.stocksTargetPct) / 100;
  const goldTargetCny = (summary.totalBudgetCny * summary.goldTargetPct) / 100;
  const stocksRoomCny = stocksTargetCny - summary.stocksCostCny;
  const goldRoomCny = goldTargetCny - summary.goldCostCny;

  return (
    <div className="space-y-4 pb-6">
      {/* Header with 1-Tap Live Quote Refresh & Add */}
      <div className="flex items-center justify-between pt-1 gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900">理财规划</h1>
          <p className="text-xs text-slate-500">
            A股/港股/美股/基金/黄金 · 实时行情 + 仓位控管
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={refreshingQuotes}
            onClick={handleRefreshLiveQuotes}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-teal-700 ${
                refreshingQuotes ? 'animate-spin' : ''
              }`}
            />
            <span>{refreshingQuotes ? '刷新中' : '刷新行情'}</span>
          </button>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新增</span>
          </button>
        </div>
      </div>

      {/* Hero Portfolio Net Worth Card */}
      <section className="rounded-3xl bg-slate-900 text-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-slate-400">
              理财总市值 (折合人民币)
            </div>
            <div className="text-3xl font-bold tracking-tight tabular-nums mt-1">
              {formatMoney(summary.totalMarketValueCny, 'CNY')}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-400">持仓浮动盈亏</div>
            <div
              className={`text-sm font-bold tabular-nums mt-0.5 ${
                summary.totalUnrealizedPnlCny >= 0
                  ? pnlColorScheme === 'CN_RED_UP'
                    ? 'text-red-400'
                    : 'text-emerald-400'
                  : pnlColorScheme === 'CN_RED_UP'
                    ? 'text-emerald-400'
                    : 'text-red-400'
              }`}
            >
              {formatMoney(summary.totalUnrealizedPnlCny, 'CNY', {
                showSign: true,
              })}
            </div>
            <div className="text-[11px] text-slate-300 tabular-nums">
              {formatPercent(summary.totalUnrealizedPnlRate)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-800">
          <div>
            <div className="text-[11px] text-slate-400">已投入总金额</div>
            <div className="text-sm font-semibold tabular-nums mt-0.5">
              {formatMoney(summary.totalCostCny, 'CNY')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">已实现落袋</div>
            <div className="text-sm font-semibold tabular-nums mt-0.5">
              {formatMoney(summary.totalRealizedPnlCny, 'CNY', { showSign: true })}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">累计手续费</div>
            <div className="text-sm font-semibold text-amber-300 tabular-nums mt-0.5">
              {formatMoney(summary.totalFeeCny, 'CNY')}
            </div>
          </div>
        </div>
      </section>

      {/* Dedicated Position Budget & Percentage Control Card */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">
              投入总金额与仓位百分比控制
            </h2>
          </div>
          <button
            type="button"
            onClick={handleOpenPlanModal}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>调整上限</span>
          </button>
        </div>

        {/* Overall Position Bar */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-xs tabular-nums">
            <span className="text-slate-600">
              总仓位{' '}
              <strong
                className={`text-base ${
                  isOverTotalCap ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {totalPosPct.toFixed(1)}%
              </strong>
            </span>
            <span className="text-slate-500">
              已投 {formatMoney(summary.totalCostCny, 'CNY')} / 上限{' '}
              {formatMoney(summary.totalBudgetCny, 'CNY')}
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
            <div
              className="h-full bg-teal-600 transition-all duration-300"
              style={{
                width: `${Math.min(100, stocksPosPct)}%`,
              }}
            />
            <div
              className="h-full bg-amber-500 transition-all duration-300"
              style={{
                width: `${Math.min(Math.max(0, 100 - stocksPosPct), goldPosPct)}%`,
              }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] tabular-nums">
            <span
              className={
                isOverTotalCap
                  ? 'text-red-600 font-semibold'
                  : 'text-teal-700 font-medium'
              }
            >
              {isOverTotalCap
                ? `已超出计划投入上限 ${formatMoney(Math.abs(summary.remainingBudgetCny), 'CNY')}`
                : `剩余可加仓额度 ${formatMoney(summary.remainingBudgetCny, 'CNY')}`}
            </span>
            <span className="text-slate-400">
              空仓比例 {Math.max(0, 100 - totalPosPct).toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Category Target Percentage Controls (Stocks/Funds vs Gold) */}
        <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-100">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">股票/基金</span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                目标 ≤{summary.stocksTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between tabular-nums">
              <span
                className={`text-sm font-bold ${
                  stocksPosPct > summary.stocksTargetPct
                    ? 'text-red-600'
                    : 'text-teal-700'
                }`}
              >
                {stocksPosPct.toFixed(1)}%
              </span>
              <span className="text-[11px] text-slate-500">
                {formatMoney(summary.stocksCostCny, 'CNY')}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  stocksPosPct > summary.stocksTargetPct
                    ? 'bg-red-500'
                    : 'bg-teal-600'
                }`}
                style={{
                  width: `${
                    summary.stocksTargetPct > 0
                      ? Math.min(100, (stocksPosPct / summary.stocksTargetPct) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums">
              {stocksRoomCny >= 0
                ? `还可加仓 ${formatMoney(stocksRoomCny, 'CNY')}`
                : `超目标 ${formatMoney(Math.abs(stocksRoomCny), 'CNY')}`}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">黄金仓位</span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                目标 ≤{summary.goldTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between tabular-nums">
              <span
                className={`text-sm font-bold ${
                  goldPosPct > summary.goldTargetPct
                    ? 'text-red-600'
                    : 'text-amber-700'
                }`}
              >
                {goldPosPct.toFixed(1)}%
              </span>
              <span className="text-[11px] text-slate-500">
                {formatMoney(summary.goldCostCny, 'CNY')}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  goldPosPct > summary.goldTargetPct
                    ? 'bg-red-500'
                    : 'bg-amber-500'
                }`}
                style={{
                  width: `${
                    summary.goldTargetPct > 0
                      ? Math.min(100, (goldPosPct / summary.goldTargetPct) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums">
              {goldRoomCny >= 0
                ? `还可加仓 ${formatMoney(goldRoomCny, 'CNY')}`
                : `超目标 ${formatMoney(Math.abs(goldRoomCny), 'CNY')}`}
            </div>
          </div>
        </div>
      </section>

      {/* Stocks & Gold Summary Twin Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <TrendingUp className="w-3.5 h-3.5 text-teal-700" />
            <span>股票 / ETF / 基金</span>
          </div>
          <div className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(summary.stocksMarketValueCny, 'CNY')}
          </div>
          <div
            className={`text-xs font-medium tabular-nums mt-0.5 ${getPnlTextClass(
              summary.stocksPnlCny,
              pnlColorScheme
            )}`}
          >
            浮盈 {formatMoney(summary.stocksPnlCny, 'CNY', { showSign: true })}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <Coins className="w-3.5 h-3.5 text-amber-600" />
              <span>黄金持仓</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setGoldPriceInput(String(goldReferencePriceCny));
                setGoldPriceModalOpen(true);
              }}
              className="text-[11px] font-medium text-amber-700 hover:underline"
            >
              调金价
            </button>
          </div>
          <div className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {formatNumber(summary.goldTotalGrams, 2)} 克
          </div>
          <div className="text-xs text-slate-500 tabular-nums mt-0.5">
            均价 ¥{formatNumber(summary.goldWeightedAvgPriceCny, 2)} · 现价 ¥
            {formatNumber(goldReferencePriceCny, 2)}
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70">
        {(
          [
            { id: 'ALL', label: `全部 (${summary.valuations.length})` },
            {
              id: 'STOCKS',
              label: `股票/基金 (${summary.valuations.filter((v) => !isGoldAsset(v.asset.assetClass)).length})`,
            },
            {
              id: 'GOLD',
              label: `黄金 (${summary.valuations.filter((v) => isGoldAsset(v.asset.assetClass)).length})`,
            },
          ] as { id: PortfolioFilter; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              filter === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Holdings List */}
      {visibleValuations.length === 0 ? (
        <div className="rounded-3xl bg-white border border-slate-200 p-8 text-center">
          <p className="text-sm font-medium text-slate-700">当前分类暂无持仓</p>
          <p className="text-xs text-slate-500 mt-1">
            点击右上角「新增」录入 A股/ETF、港股、美股、基金或黄金持仓
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleValuations.map((val) => {
            const { asset } = val;
            const gold = isGoldAsset(asset.assetClass);
            const unit = gold ? '克' : asset.assetClass === 'FUND' ? '份' : '股';
            const classLabel =
              asset.assetClass === 'GOLD_PAPER'
                ? '积存金'
                : asset.assetClass === 'GOLD_PHYSICAL'
                  ? '实物金'
                  : asset.assetClass === 'FUND'
                    ? '基金'
                    : MARKET_META[asset.market]?.label ?? asset.market;

            return (
              <div
                key={asset.id}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenAsset(asset)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') handleOpenAsset(asset);
                }}
                className="rounded-2xl bg-white border border-slate-200 p-4 hover:bg-slate-50/70 active:bg-slate-100 cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {asset.name}
                      </span>
                      {asset.symbol && (
                        <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                          {asset.symbol}
                        </span>
                      )}
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                          gold
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {classLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 tabular-nums mt-1.5">
                      <span>
                        持有{' '}
                        <strong className="text-slate-800">
                          {formatNumber(asset.quantity, gold ? 3 : 2)} {unit}
                        </strong>
                      </span>
                      <span>
                        均价 {formatMoney(asset.avgCostPrice, asset.currency)}
                      </span>
                      <span>
                        现价 {formatMoney(asset.currentPrice, asset.currency)}
                      </span>
                      {asset.extraFeeTotal > 0 && (
                        <span className="text-amber-700">
                          含费 {formatMoney(asset.extraFeeTotal, asset.currency)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-sm font-bold text-slate-900 tabular-nums">
                      {formatMoney(val.marketValueCny, 'CNY')}
                    </div>
                    {asset.currency !== 'CNY' && (
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {formatMoney(val.marketValueNative, asset.currency)}
                      </div>
                    )}
                    <div className="mt-1 inline-flex items-center gap-1">
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${getPnlBadgeClass(
                          val.unrealizedPnlCny,
                          pnlColorScheme
                        )}`}
                      >
                        {formatMoney(val.unrealizedPnlCny, 'CNY', {
                          showSign: true,
                        })}{' '}
                        ({formatPercent(val.unrealizedPnlRate)})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Position Share & Cap Progress & Quick Price Button */}
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                    <span className="font-medium text-slate-700">
                      占总资金 {(val.budgetShareRatio * 100).toFixed(1)}%
                    </span>
                    {val.capUtilization !== null && (
                      <span>
                        单标水位 {(val.capUtilization * 100).toFixed(0)}% (上限¥
                        {asset.targetCapCny?.toLocaleString('zh-CN')})
                      </span>
                    )}
                    {asset.strategyNote && (
                      <span className="truncate text-slate-500">
                        · {asset.strategyNote}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => handleOpenQuickPrice(e, val)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200 shrink-0"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>改现价</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Asset Create / Trade (Buy & Sell Fees) / Edit Modal */}
      <AssetActionSheet
        open={sheetOpen}
        editingAsset={editingAsset}
        defaultGoldPriceCny={goldReferencePriceCny}
        onClose={() => setSheetOpen(false)}
        onSaved={async (msg) => {
          await onRefresh();
          onToast(msg);
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      {/* Position Total Budget & Target % Control Modal */}
      <ModalSheet
        open={planModalOpen}
        title="投入总金额与仓位百分比设置"
        subtitle="控制整体仓位水位与股票/黄金的配比上限"
        onClose={() => setPlanModalOpen(false)}
      >
        <form onSubmit={handleSavePositionPlan} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              计划投入总金额上限 (CNY)
            </label>
            <input
              type="number"
              step="100"
              inputMode="decimal"
              value={planBudgetInput}
              onChange={(e) => setPlanBudgetInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-lg font-bold tabular-nums outline-none focus:border-teal-600"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[15000, 50000, 100000, 200000, 300000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPlanBudgetInput(String(preset))}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200 tabular-nums"
                >
                  ¥{(preset / 10000).toFixed(preset % 10000 === 0 ? 0 : 1)}万
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                股票/基金目标上限 (%)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={planStocksPct}
                onChange={(e) => setPlanStocksPct(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                黄金目标上限 (%)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={planGoldPct}
                onChange={(e) => setPlanGoldPct(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-amber-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { s: 70, g: 30, label: '股70 / 金30' },
              { s: 60, g: 40, label: '股60 / 金40' },
              { s: 80, g: 20, label: '股80 / 金20' },
              { s: 50, g: 30, label: '股50 / 金30 (留20%现金)' },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setPlanStocksPct(String(p.s));
                  setPlanGoldPct(String(p.g));
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200"
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
          >
            保存仓位控制计划
          </button>
        </form>
      </ModalSheet>

      {/* Quick Inline Price Update Modal */}
      <ModalSheet
        open={quickPriceTarget !== null}
        title={
          quickPriceTarget
            ? `更新 ${quickPriceTarget.asset.name} 现价`
            : '更新现价'
        }
        subtitle="手动维护最新市价，实时重算持仓浮盈亏"
        onClose={() => setQuickPriceTarget(null)}
      >
        {quickPriceTarget && (
          <form onSubmit={handleSaveQuickPrice} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                最新单价 ({CURRENCY_META[quickPriceTarget.asset.currency].symbol})
              </label>
              <input
                type="number"
                step="0.0001"
                inputMode="decimal"
                autoFocus
                value={quickPriceInput}
                onChange={(e) => setQuickPriceInput(e.target.value)}
                className="w-full px-3.5 py-3 rounded-xl border border-slate-200 text-xl font-bold tabular-nums outline-none focus:border-teal-600"
              />
            </div>
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800"
            >
              保存最新现价
            </button>
          </form>
        )}
      </ModalSheet>

      {/* Batch Gold Reference Price Modal */}
      <ModalSheet
        open={goldPriceModalOpen}
        title="统一更新今日参考金价"
        subtitle="保存后同步更新所有人民币计价的积存金与实物黄金现价"
        onClose={() => setGoldPriceModalOpen(false)}
      >
        <form onSubmit={handleSaveGoldBenchmark} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              今日参考金价 (人民币 / 克)
            </label>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              autoFocus
              value={goldPriceInput}
              onChange={(e) => setGoldPriceInput(e.target.value)}
              className="w-full px-3.5 py-3 rounded-xl border border-slate-200 text-xl font-bold tabular-nums outline-none focus:border-amber-600"
            />
          </div>
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700"
          >
            同步更新黄金现价
          </button>
        </form>
      </ModalSheet>
    </div>
  );
};
