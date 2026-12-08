import React, { useMemo, useState } from 'react';
import {
  Banknote,
  CalendarClock,
  Coins,
  Edit3,
  Gauge,
  Landmark,
  Pause,
  PieChart,
  Play,
  Plus,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { CURRENCY_META, MARKET_META } from '../../constants/presets';
import {
  processDueDcaPlans,
  toggleDcaPlanEnabled,
} from '../../services/dcaService';
import {
  isBondAsset,
  isCashAsset,
  isGoldAsset,
  isStockOrFundAsset,
  refreshPortfolioLivePrices,
  updateAllGoldReferencePrice,
  updateAssetCurrentPrice,
  updateCashAssetBalance,
  updatePortfolioPositionPlan,
} from '../../services/portfolioService';
import type {
  AssetClass,
  AssetValuation,
  DcaPlan,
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
  getTodayIso,
} from '../../utils/format';
import { isTradingDay } from '../../utils/tradingCalendar';
import { ModalSheet } from '../ui/ModalSheet';
import { AssetActionSheet } from './AssetActionSheet';
import { DcaPlanSheet } from './DcaPlanSheet';

interface PortfolioTabProps {
  summary: PortfolioSummary;
  dcaPlans: DcaPlan[];
  pnlColorScheme: PnLColorScheme;
  goldReferencePriceCny: number;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

type PortfolioFilter = 'ALL' | 'STOCKS' | 'BONDS' | 'GOLD' | 'CASH';

export const PortfolioTab: React.FC<PortfolioTabProps> = ({
  summary,
  dcaPlans,
  pnlColorScheme,
  goldReferencePriceCny,
  onRefresh,
  onToast,
}) => {
  const [filter, setFilter] = useState<PortfolioFilter>('ALL');
  const [sheetOpen, setSheetOpen] = useState<boolean>(false);
  const [editingAsset, setEditingAsset] = useState<InvestmentAsset | null>(null);
  const [defaultCreateClass, setDefaultCreateClass] =
    useState<AssetClass>('STOCK');
  const [refreshingQuotes, setRefreshingQuotes] = useState<boolean>(false);
  const [runningDca, setRunningDca] = useState<boolean>(false);

  // DCA modal state
  const [dcaSheetOpen, setDcaSheetOpen] = useState<boolean>(false);
  const [editingDcaPlan, setEditingDcaPlan] = useState<DcaPlan | null>(null);
  const [presetDcaTargetId, setPresetDcaTargetId] = useState<string | null>(
    null
  );

  // Quick price / cash balance update modal
  const [quickPriceTarget, setQuickPriceTarget] =
    useState<AssetValuation | null>(null);
  const [quickPriceInput, setQuickPriceInput] = useState<string>('');

  // Batch gold benchmark price modal
  const [goldPriceModalOpen, setGoldPriceModalOpen] = useState<boolean>(false);
  const [goldPriceInput, setGoldPriceInput] = useState<string>(
    String(goldReferencePriceCny)
  );

  // Position Budget & 4-Pillar Percentage Control modal (Stocks/Funds + Bonds + Gold + Cash)
  const [planModalOpen, setPlanModalOpen] = useState<boolean>(false);
  const [planBudgetInput, setPlanBudgetInput] = useState<string>(
    String(summary.totalBudgetCny)
  );
  const [planStocksPct, setPlanStocksPct] = useState<string>(
    String(summary.stocksTargetPct)
  );
  const [planBondsPct, setPlanBondsPct] = useState<string>(
    String(summary.bondsTargetPct)
  );
  const [planGoldPct, setPlanGoldPct] = useState<string>(
    String(summary.goldTargetPct)
  );
  const [planCashPct, setPlanCashPct] = useState<string>(
    String(summary.cashTargetPct)
  );

  const allAssets = useMemo(
    () => summary.valuations.map((v) => v.asset),
    [summary.valuations]
  );

  const assetMap = useMemo(
    () => new Map(allAssets.map((a) => [a.id, a])),
    [allAssets]
  );

  const stockFundValuations = useMemo(
    () =>
      summary.valuations
        .filter((v) => isStockOrFundAsset(v.asset.assetClass))
        .sort((a, b) => b.sectorShareRatio - a.sectorShareRatio),
    [summary.valuations]
  );

  const visibleValuations = useMemo(() => {
    return summary.valuations.filter((v) => {
      const cls = v.asset.assetClass;
      if (filter === 'GOLD') return isGoldAsset(cls);
      if (filter === 'CASH') return isCashAsset(cls);
      if (filter === 'BONDS') return isBondAsset(cls);
      if (filter === 'STOCKS') return isStockOrFundAsset(cls);
      return true;
    });
  }, [summary.valuations, filter]);

  const handleOpenCreate = (presetClass: AssetClass = 'STOCK') => {
    setEditingAsset(null);
    setDefaultCreateClass(presetClass);
    setSheetOpen(true);
  };

  const handleOpenAsset = (asset: InvestmentAsset) => {
    setEditingAsset(asset);
    setSheetOpen(true);
  };

  const handleOpenQuickPrice = (e: React.MouseEvent, val: AssetValuation) => {
    e.stopPropagation();
    setQuickPriceTarget(val);
    setQuickPriceInput(
      isCashAsset(val.asset.assetClass)
        ? String(val.asset.quantity)
        : String(val.asset.currentPrice)
    );
  };

  const handleOpenCreateDca = (
    e?: React.MouseEvent,
    targetAssetId?: string
  ) => {
    if (e) e.stopPropagation();
    setEditingDcaPlan(null);
    setPresetDcaTargetId(targetAssetId ?? null);
    setDcaSheetOpen(true);
  };

  const handleOpenEditDca = (plan: DcaPlan) => {
    setEditingDcaPlan(plan);
    setPresetDcaTargetId(null);
    setDcaSheetOpen(true);
  };

  const handleToggleDca = async (e: React.MouseEvent, plan: DcaPlan) => {
    e.stopPropagation();
    await toggleDcaPlanEnabled(plan.id, !plan.enabled);
    if (!plan.enabled) {
      await processDueDcaPlans();
    }
    await onRefresh();
    onToast(plan.enabled ? '已暂停该定投计划' : '已恢复该定投计划');
  };

  const handleManualCheckDca = async () => {
    setRunningDca(true);
    try {
      const outcome = await processDueDcaPlans();
      await onRefresh();
      if (outcome.executedCount > 0) {
        onToast(
          `已自动执行 ${outcome.executedCount} 笔交易日定投 (${outcome.executedDetails.join('、')})`
        );
      } else if (outcome.insufficientWarnings.length > 0) {
        onToast(outcome.insufficientWarnings[0], 'error');
      } else {
        const todayIsTrade = isTradingDay(getTodayIso(), 'CN');
        onToast(
          todayIsTrade
            ? '今日交易日定投均已执行完毕，无需重复扣款'
            : '今日为休市日（周末/法定节假日），不执行扣款'
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '定投检查失败', 'error');
    } finally {
      setRunningDca(false);
    }
  };

  const handleOpenPlanModal = () => {
    setPlanBudgetInput(String(summary.totalBudgetCny));
    setPlanStocksPct(String(summary.stocksTargetPct));
    setPlanBondsPct(String(summary.bondsTargetPct));
    setPlanGoldPct(String(summary.goldTargetPct));
    setPlanCashPct(String(summary.cashTargetPct));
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
      parts.push(`已更新 ${outcome.updatedAssetsCount} 项股票/基金/债券现价`);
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
      onToast(
        err instanceof Error ? err.message : '行情刷新失败，请检查网络',
        'error'
      );
    } finally {
      setRefreshingQuotes(false);
    }
  };

  const handleSaveQuickPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPriceTarget) return;
    const nextVal = parseFloat(quickPriceInput);
    if (!Number.isFinite(nextVal) || nextVal < 0) {
      onToast(
        isCashAsset(quickPriceTarget.asset.assetClass)
          ? '请输入有效的现金余额'
          : '请输入有效的单价',
        'error'
      );
      return;
    }
    if (isCashAsset(quickPriceTarget.asset.assetClass)) {
      await updateCashAssetBalance(quickPriceTarget.asset.id, nextVal);
      onToast(`已更新 ${quickPriceTarget.asset.name} 余额`);
    } else {
      await updateAssetCurrentPrice(quickPriceTarget.asset.id, nextVal);
      onToast(`已更新 ${quickPriceTarget.asset.name} 最新现价`);
    }
    setQuickPriceTarget(null);
    await onRefresh();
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
    const bondPct = parseFloat(planBondsPct) || 0;
    const gPct = parseFloat(planGoldPct);
    const cPct = parseFloat(planCashPct);
    if (!Number.isFinite(b) || b <= 0) {
      onToast('请输入大于 0 的计划投入总金额', 'error');
      return;
    }
    if (
      !Number.isFinite(sPct) ||
      !Number.isFinite(gPct) ||
      !Number.isFinite(cPct) ||
      sPct < 0 ||
      bondPct < 0 ||
      gPct < 0 ||
      cPct < 0 ||
      sPct + bondPct + gPct + cPct > 100.01
    ) {
      onToast(
        '股票基金、债券、黄金与现金目标仓位百分比之和不能超过 100%',
        'error'
      );
      return;
    }
    await updatePortfolioPositionPlan({
      totalBudgetCny: b,
      stocksTargetPct: sPct,
      bondsTargetPct: bondPct,
      goldTargetPct: gPct,
      cashTargetPct: cPct,
    });
    setPlanModalOpen(false);
    await onRefresh();
    onToast('已更新理财总投入与四类仓位控制计划');
  };

  const totalPosPct = summary.totalPositionRatio * 100;
  const stocksPosPct = summary.stocksBudgetRatio * 100;
  const bondsPosPct = summary.bondsBudgetRatio * 100;
  const goldPosPct = summary.goldBudgetRatio * 100;
  const cashPosPct = summary.cashBudgetRatio * 100;
  const isOverTotalCap = summary.remainingBudgetCny < 0;

  const stocksTargetCny =
    (summary.totalBudgetCny * summary.stocksTargetPct) / 100;
  const bondsTargetCny =
    (summary.totalBudgetCny * summary.bondsTargetPct) / 100;
  const goldTargetCny = (summary.totalBudgetCny * summary.goldTargetPct) / 100;
  const cashTargetCny = (summary.totalBudgetCny * summary.cashTargetPct) / 100;
  const stocksRoomCny = stocksTargetCny - summary.stocksCostCny;
  const bondsRoomCny = bondsTargetCny - summary.bondsCostCny;
  const goldRoomCny = goldTargetCny - summary.goldCostCny;
  const cashDiffCny = summary.cashMarketValueCny - cashTargetCny;

  const stocksCount = stockFundValuations.length;
  const bondsCount = summary.valuations.filter((v) =>
    isBondAsset(v.asset.assetClass)
  ).length;
  const goldCount = summary.valuations.filter((v) =>
    isGoldAsset(v.asset.assetClass)
  ).length;
  const cashCount = summary.valuations.filter((v) =>
    isCashAsset(v.asset.assetClass)
  ).length;

  const barStocksWidth = Math.min(100, stocksPosPct);
  const barBondsWidth = Math.min(
    Math.max(0, 100 - barStocksWidth),
    bondsPosPct
  );
  const barGoldWidth = Math.min(
    Math.max(0, 100 - barStocksWidth - barBondsWidth),
    goldPosPct
  );
  const barCashWidth = Math.min(
    Math.max(0, 100 - barStocksWidth - barBondsWidth - barGoldWidth),
    cashPosPct
  );

  const todayIso = getTodayIso();
  const isCnTradingToday = isTradingDay(todayIso, 'CN');

  const SECTOR_BAR_COLORS = [
    'bg-teal-600',
    'bg-cyan-600',
    'bg-emerald-500',
    'bg-sky-500',
    'bg-indigo-500',
    'bg-amber-500',
  ];

  return (
    <div className="space-y-4 pb-6">
      {/* Header with 1-Tap Live Quote Refresh & Add */}
      <div className="flex items-center justify-between pt-1 gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900">理财规划</h1>
          <p className="text-xs text-slate-500">
            股票/A股基金 · 债券 · 黄金 · 现金与定投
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
            onClick={() => handleOpenCreate('STOCK')}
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
              理财总资产 (含现金仓位，折合CNY)
            </div>
            <div className="text-3xl font-bold tracking-tight tabular-nums mt-1">
              {formatMoney(summary.totalMarketValueCny, 'CNY')}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-400">投资浮动盈亏</div>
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
            <div className="text-[11px] text-slate-400">已配置总金额</div>
            <div className="text-sm font-semibold tabular-nums mt-0.5">
              {formatMoney(summary.totalCostCny, 'CNY')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">已实现落袋</div>
            <div className="text-sm font-semibold tabular-nums mt-0.5">
              {formatMoney(summary.totalRealizedPnlCny, 'CNY', {
                showSign: true,
              })}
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

      {/* Dedicated Position Budget & 4-Pillar Percentage Control Card */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">
              投入总金额与四类仓位控制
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

        {/* Overall Position Stacked Bar: Teal(Stocks/Funds) + Indigo(Bonds) + Amber(Gold) + Sky(Cash) */}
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
              已配 {formatMoney(summary.totalCostCny, 'CNY')} / 上限{' '}
              {formatMoney(summary.totalBudgetCny, 'CNY')}
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
            <div
              className="h-full bg-teal-600 transition-all duration-300"
              style={{ width: `${barStocksWidth}%` }}
            />
            <div
              className="h-full bg-indigo-600 transition-all duration-300"
              style={{ width: `${barBondsWidth}%` }}
            />
            <div
              className="h-full bg-amber-500 transition-all duration-300"
              style={{ width: `${barGoldWidth}%` }}
            />
            <div
              className="h-full bg-sky-500 transition-all duration-300"
              style={{ width: `${barCashWidth}%` }}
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
                ? `已超出计划总金额 ${formatMoney(Math.abs(summary.remainingBudgetCny), 'CNY')}`
                : `未分配计划额度 ${formatMoney(summary.remainingBudgetCny, 'CNY')}`}
            </span>
            <span className="text-slate-400">
              未配 {Math.max(0, 100 - totalPosPct).toFixed(1)}%
            </span>
          </div>
        </div>

        {/* 4-Pillar Target Controls: Stocks/Funds, Bonds, Gold, Cash */}
        <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-slate-100">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800">股票 / A股基金</span>
              <span className="text-slate-400 tabular-nums">
                ≤{summary.stocksTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span
                className={`text-sm font-bold tabular-nums ${
                  stocksPosPct > summary.stocksTargetPct
                    ? 'text-red-600'
                    : 'text-teal-700'
                }`}
              >
                {stocksPosPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {stocksRoomCny >= 0
                  ? `余 ${formatMoney(stocksRoomCny, 'CNY', { decimals: 0 })}`
                  : `超 ${formatMoney(Math.abs(stocksRoomCny), 'CNY', { decimals: 0 })}`}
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
                      ? Math.min(
                          100,
                          (stocksPosPct / summary.stocksTargetPct) * 100
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800">债券 / 可转债</span>
              <span className="text-slate-400 tabular-nums">
                ≤{summary.bondsTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span
                className={`text-sm font-bold tabular-nums ${
                  summary.bondsTargetPct > 0 &&
                  bondsPosPct > summary.bondsTargetPct
                    ? 'text-red-600'
                    : 'text-indigo-700'
                }`}
              >
                {bondsPosPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {bondsRoomCny >= 0
                  ? `余 ${formatMoney(bondsRoomCny, 'CNY', { decimals: 0 })}`
                  : `超 ${formatMoney(Math.abs(bondsRoomCny), 'CNY', { decimals: 0 })}`}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  summary.bondsTargetPct > 0 &&
                  bondsPosPct > summary.bondsTargetPct
                    ? 'bg-red-500'
                    : 'bg-indigo-600'
                }`}
                style={{
                  width: `${
                    summary.bondsTargetPct > 0
                      ? Math.min(
                          100,
                          (bondsPosPct / summary.bondsTargetPct) * 100
                        )
                      : bondsPosPct > 0
                        ? 100
                        : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800">黄金</span>
              <span className="text-slate-400 tabular-nums">
                ≤{summary.goldTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span
                className={`text-sm font-bold tabular-nums ${
                  goldPosPct > summary.goldTargetPct
                    ? 'text-red-600'
                    : 'text-amber-700'
                }`}
              >
                {goldPosPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {goldRoomCny >= 0
                  ? `余 ${formatMoney(goldRoomCny, 'CNY', { decimals: 0 })}`
                  : `超 ${formatMoney(Math.abs(goldRoomCny), 'CNY', { decimals: 0 })}`}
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
                      ? Math.min(
                          100,
                          (goldPosPct / summary.goldTargetPct) * 100
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800">现金仓位</span>
              <span className="text-slate-400 tabular-nums">
                目标{summary.cashTargetPct}%
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-bold text-sky-700 tabular-nums">
                {cashPosPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {cashDiffCny >= 0
                  ? `足 +${formatMoney(cashDiffCny, 'CNY', { decimals: 0 })}`
                  : `缺 ${formatMoney(Math.abs(cashDiffCny), 'CNY', { decimals: 0 })}`}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500"
                style={{
                  width: `${
                    summary.cashTargetPct > 0
                      ? Math.min(
                          100,
                          (cashPosPct / summary.cashTargetPct) * 100
                        )
                      : cashPosPct > 0
                        ? 100
                        : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 4-Sector Summary Cards: Stocks/Funds, Bonds, Gold, Cash */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <TrendingUp className="w-3.5 h-3.5 text-teal-700" />
            <span>股票 / A股基金</span>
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
              <Landmark className="w-3.5 h-3.5 text-indigo-700" />
              <span>债券 / 可转债</span>
            </div>
            <button
              type="button"
              onClick={() => handleOpenCreate('BOND')}
              className="text-[11px] font-medium text-indigo-700 hover:underline"
            >
              +记债券
            </button>
          </div>
          <div className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(summary.bondsMarketValueCny, 'CNY')}
          </div>
          <div
            className={`text-xs font-medium tabular-nums mt-0.5 ${getPnlTextClass(
              summary.bondsPnlCny,
              pnlColorScheme
            )}`}
          >
            浮盈 {formatMoney(summary.bondsPnlCny, 'CNY', { showSign: true })}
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

        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <Banknote className="w-3.5 h-3.5 text-sky-600" />
              <span>现金仓位</span>
            </div>
            <button
              type="button"
              onClick={() => handleOpenCreate('CASH')}
              className="text-[11px] font-medium text-sky-700 hover:underline"
            >
              +记现金
            </button>
          </div>
          <div className="text-base font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(summary.cashMarketValueCny, 'CNY')}
          </div>
          <div className="text-xs text-sky-700 font-medium tabular-nums mt-0.5">
            占总资产 {(summary.cashShareRatio * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Trading-Day Auto-DCA Module (每个交易日自动从选定的现金来源扣款) */}
      <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold text-slate-900">
                  交易日自动定投
                </h2>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    isCnTradingToday
                      ? 'bg-teal-50 text-teal-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isCnTradingToday ? '今日交易日' : '今日休市'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {dcaPlans.length > 0 && (
              <button
                type="button"
                disabled={runningDca}
                onClick={handleManualCheckDca}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3 h-3 ${runningDca ? 'animate-spin' : ''}`}
                />
                <span>检查扣款</span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => handleOpenCreateDca(e)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新增定投</span>
            </button>
          </div>
        </div>

        {dcaPlans.length === 0 ? (
          <p className="text-xs text-slate-500 leading-relaxed">
            尚未配置定投计划。点击「新增定投」绑定目标标的与现金仓位后，每个交易日将自动从选定现金来源扣款买入。
          </p>
        ) : (
          <div className="space-y-2">
            {dcaPlans.map((plan) => {
              const target = assetMap.get(plan.targetAssetId);
              const cash = assetMap.get(plan.cashAssetId);
              const cur = target?.currency ?? 'CNY';
              return (
                <div
                  key={plan.id}
                  onClick={() => handleOpenEditDca(plan)}
                  className={`rounded-2xl border p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    plan.enabled
                      ? 'bg-slate-50/80 border-slate-200 hover:bg-slate-100/80'
                      : 'bg-slate-50/40 border-slate-200/60 opacity-65'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">
                        {target?.name ?? '未知标的'}
                      </span>
                      <span className="text-xs font-bold text-teal-700 tabular-nums">
                        {formatMoney(plan.amountPerDay, cur)}/交易日
                      </span>
                      {!plan.enabled && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-[10px] font-medium text-slate-600">
                          已暂停
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums truncate">
                      扣款自：{cash?.name ?? '未绑定现金'}
                      {cash
                        ? ` (余 ${formatMoney(cash.quantity, cash.currency)})`
                        : ''}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      累计已投 {plan.totalExecutedCount} 期 (
                      {formatMoney(plan.totalExecutedAmount, cur)})
                      {plan.lastExecutedDate
                        ? ` · 最近扣款 ${plan.lastExecutedDate}`
                        : ` · 起投 ${plan.startDate}`}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => handleToggleDca(e, plan)}
                    aria-label={plan.enabled ? '暂停定投' : '启用定投'}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 ${
                      plan.enabled
                        ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        : 'bg-teal-700 text-white hover:bg-teal-800'
                    }`}
                  >
                    {plan.enabled ? (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>暂停</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3" />
                        <span>启用</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Stock/Fund Intra-Sector Share Concentration Overview Card */}
      {stockFundValuations.length > 0 && (
        <section className="rounded-3xl bg-white border border-slate-200 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <PieChart className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">
                股票/基金板块内单只占比
              </h2>
            </div>
            <span className="text-[11px] text-slate-500 tabular-nums">
              板块总市值 {formatMoney(summary.stocksMarketValueCny, 'CNY')}
            </span>
          </div>

          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
            {stockFundValuations.map((v, idx) => (
              <div
                key={v.asset.id}
                className={`h-full ${
                  SECTOR_BAR_COLORS[idx % SECTOR_BAR_COLORS.length]
                } transition-all duration-300`}
                style={{ width: `${Math.max(1, v.sectorShareRatio * 100)}%` }}
                title={`${v.asset.name}: ${(v.sectorShareRatio * 100).toFixed(1)}%`}
              />
            ))}
          </div>

          <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-0.5">
            {stockFundValuations.map((v, idx) => (
              <div
                key={v.asset.id}
                className="inline-flex items-center gap-1.5 text-xs tabular-nums"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    SECTOR_BAR_COLORS[idx % SECTOR_BAR_COLORS.length]
                  }`}
                />
                <span className="text-slate-700 font-medium">
                  {v.asset.name}
                </span>
                <strong className="text-slate-900">
                  {(v.sectorShareRatio * 100).toFixed(1)}%
                </strong>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 5-Tab Filter Bar (All / Stocks & Funds / Bonds / Gold / Cash) */}
      <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-slate-200/70">
        {(
          [
            { id: 'ALL', label: `全部(${summary.valuations.length})` },
            { id: 'STOCKS', label: `股基(${stocksCount})` },
            { id: 'BONDS', label: `债券(${bondsCount})` },
            { id: 'GOLD', label: `黄金(${goldCount})` },
            { id: 'CASH', label: `现金(${cashCount})` },
          ] as { id: PortfolioFilter; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`py-2 rounded-lg text-[11px] font-semibold transition-colors ${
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
            {filter === 'CASH'
              ? '点击上方「+记现金」录入活期存款、货币基金或券商可用现金'
              : filter === 'BONDS'
                ? '点击上方「+记债券」输入国债、可转债、债券ETF或纯债基金代码获取实时行情'
                : '点击右上角「新增」录入 A股/基金、债券、港美股、黄金或现金仓位'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleValuations.map((val) => {
            const { asset } = val;
            const gold = isGoldAsset(asset.assetClass);
            const cash = isCashAsset(asset.assetClass);
            const bond = isBondAsset(asset.assetClass);
            const isStockFund = val.isStockFundSector;
            const unit = gold
              ? '克'
              : bond
                ? '张/份'
                : asset.assetClass === 'FUND'
                  ? '份'
                  : '股';

            const classLabel = cash
              ? `现金·${asset.currency}`
              : asset.assetClass === 'GOLD_PAPER'
                ? '积存金'
                : asset.assetClass === 'GOLD_PHYSICAL'
                  ? '实物金'
                  : bond
                    ? '债券'
                    : asset.assetClass === 'FUND'
                      ? asset.market === 'CN'
                        ? 'A股/国内基金'
                        : '基金'
                      : MARKET_META[asset.market]?.label.split('/')[0].trim() ??
                        asset.market;

            const activeDcaForAsset = dcaPlans.find(
              (p) => p.targetAssetId === asset.id && p.enabled
            );

            return (
              <div
                key={asset.id}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenAsset(asset)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ')
                    handleOpenAsset(asset);
                }}
                className="rounded-2xl bg-white border border-slate-200 p-4 hover:bg-slate-50/70 active:bg-slate-100 cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {asset.name}
                      </span>
                      {!cash && asset.symbol && (
                        <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                          {asset.symbol}
                        </span>
                      )}
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                          cash
                            ? 'bg-sky-50 text-sky-800'
                            : gold
                              ? 'bg-amber-50 text-amber-800'
                              : bond
                                ? 'bg-indigo-50 text-indigo-800'
                                : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {classLabel}
                      </span>
                      {activeDcaForAsset && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-teal-50 text-teal-800 tabular-nums">
                          定投中
                        </span>
                      )}
                    </div>

                    {!cash && asset.quoteSource && (
                      <div className="inline-flex items-center gap-1 text-[10px] text-teal-700 font-medium mt-1">
                        <Radio className="w-2.5 h-2.5" />
                        <span>
                          {asset.quoteSource}
                          {asset.quoteKey
                            ? ` · ${asset.quoteKey.toUpperCase()}`
                            : ''}
                        </span>
                      </div>
                    )}

                    {cash ? (
                      <div className="text-xs text-slate-500 tabular-nums mt-1.5">
                        {asset.currency !== 'CNY'
                          ? `原币余额 ${formatMoney(asset.quantity, asset.currency)} · 折算汇率 ${val.fxRateToCny.toFixed(4)}`
                          : '人民币现金 / 货币基金储备'}
                      </div>
                    ) : (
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
                            含费{' '}
                            {formatMoney(asset.extraFeeTotal, asset.currency)}
                          </span>
                        )}
                      </div>
                    )}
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
                    {cash ? (
                      <div className="mt-1">
                        <span className="px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-sky-50 text-sky-700 tabular-nums">
                          现金仓位
                        </span>
                      </div>
                    ) : (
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
                    )}
                  </div>
                </div>

                {/* Position Share, Intra-Sector Share & Quick Actions */}
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                    {isStockFund && (
                      <span className="px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-800 font-semibold">
                        股基板块占比 {(val.sectorShareRatio * 100).toFixed(1)}%
                      </span>
                    )}
                    {bond && (
                      <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-800 font-semibold">
                        债券板块占比 {(val.sectorShareRatio * 100).toFixed(1)}%
                      </span>
                    )}
                    <span className="font-medium text-slate-700">
                      占总资金 {(val.budgetShareRatio * 100).toFixed(1)}%
                    </span>
                    {val.capUtilization !== null && (
                      <span>
                        水位 {(val.capUtilization * 100).toFixed(0)}% (上限¥
                        {asset.targetCapCny?.toLocaleString('zh-CN')})
                      </span>
                    )}
                    {asset.strategyNote && (
                      <span className="truncate text-slate-500">
                        · {asset.strategyNote}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {!cash && (
                      <button
                        type="button"
                        onClick={(e) => {
                          if (activeDcaForAsset) {
                            e.stopPropagation();
                            handleOpenEditDca(activeDcaForAsset);
                          } else {
                            handleOpenCreateDca(e, asset.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-50 text-xs font-medium text-teal-800 hover:bg-teal-100"
                      >
                        <CalendarClock className="w-3 h-3" />
                        <span>定投</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => handleOpenQuickPrice(e, val)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{cash ? '改余额' : '改现价'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Asset Create / Trade / Edit Modal */}
      <AssetActionSheet
        open={sheetOpen}
        editingAsset={editingAsset}
        defaultAssetClass={defaultCreateClass}
        defaultGoldPriceCny={goldReferencePriceCny}
        onClose={() => setSheetOpen(false)}
        onSaved={async (msg) => {
          await onRefresh();
          onToast(msg);
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      {/* DCA Plan Create / Edit Modal */}
      <DcaPlanSheet
        open={dcaSheetOpen}
        editingPlan={editingDcaPlan}
        presetTargetAssetId={presetDcaTargetId}
        assets={allAssets}
        onClose={() => setDcaSheetOpen(false)}
        onCreateCashFirst={() => handleOpenCreate('CASH')}
        onSaved={async (msg, autoOutcome) => {
          await onRefresh();
          if (autoOutcome && autoOutcome.executedCount > 0) {
            onToast(
              `${msg} · 今日已自动扣款 ${autoOutcome.executedCount} 笔`
            );
          } else if (
            autoOutcome &&
            autoOutcome.insufficientWarnings.length > 0
          ) {
            onToast(autoOutcome.insufficientWarnings[0], 'error');
          } else {
            onToast(msg);
          }
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      {/* Position Total Budget & 4-Way Target % Control Modal */}
      <ModalSheet
        open={planModalOpen}
        title="投入总金额与四类仓位百分比设置"
        subtitle="统筹控制股票/A股基金、债券、黄金与现金仓位的配比目标"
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
              {[20000, 50000, 100000, 200000, 300000].map((preset) => (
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

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                股票 / A股基金 (%)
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
                债券 / 可转债 (%)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={planBondsPct}
                onChange={(e) => setPlanBondsPct(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-indigo-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                黄金 (%)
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
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                现金仓位 (%)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={planCashPct}
                onChange={(e) => setPlanCashPct(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-base font-bold tabular-nums outline-none focus:border-sky-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { s: 50, b: 20, g: 15, c: 15, label: '股50/债20/金15/现15' },
              { s: 40, b: 30, g: 15, c: 15, label: '股40/债30/金15/现15' },
              { s: 60, b: 0, g: 20, c: 20, label: '股60/债0/金20/现20' },
              { s: 60, b: 15, g: 15, c: 10, label: '股60/债15/金15/现10' },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setPlanStocksPct(String(p.s));
                  setPlanBondsPct(String(p.b));
                  setPlanGoldPct(String(p.g));
                  setPlanCashPct(String(p.c));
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

      {/* Quick Inline Price / Cash Balance Update Modal */}
      <ModalSheet
        open={quickPriceTarget !== null}
        title={
          quickPriceTarget
            ? isCashAsset(quickPriceTarget.asset.assetClass)
              ? `更新 ${quickPriceTarget.asset.name} 余额`
              : `更新 ${quickPriceTarget.asset.name} 现价`
            : '更新数值'
        }
        subtitle={
          quickPriceTarget && isCashAsset(quickPriceTarget.asset.assetClass)
            ? '手动更新最新现金余额，自动重算现金仓位比例'
            : '手动维护最新市价，实时重算持仓浮盈亏'
        }
        onClose={() => setQuickPriceTarget(null)}
      >
        {quickPriceTarget && (
          <form onSubmit={handleSaveQuickPrice} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                {isCashAsset(quickPriceTarget.asset.assetClass)
                  ? `最新余额 (${CURRENCY_META[quickPriceTarget.asset.currency].symbol})`
                  : `最新单价 (${CURRENCY_META[quickPriceTarget.asset.currency].symbol})`}
              </label>
              <input
                type="number"
                step={
                  isCashAsset(quickPriceTarget.asset.assetClass)
                    ? '0.01'
                    : '0.0001'
                }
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
              {isCashAsset(quickPriceTarget.asset.assetClass)
                ? '保存最新余额'
                : '保存最新现价'}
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
