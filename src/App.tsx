import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  PieChart,
  Plus,
  ReceiptText,
  TrendingUp,
} from 'lucide-react';
import { FxTab } from './components/fx/FxTab';
import { BillImportSheet } from './components/ledger/BillImportSheet';
import { LedgerTab } from './components/ledger/LedgerTab';
import { QuickAddSheet } from './components/ledger/QuickAddSheet';
import { PortfolioTab } from './components/portfolio/PortfolioTab';
import { SettingsTab } from './components/settings/SettingsTab';
import { Toast, type ToastState } from './components/ui/Toast';
import { getDb } from './db/sqliteAdapter';
import { listDcaPlans, processDueDcaPlans } from './services/dcaService';
import {
  getForeignHoldingPools,
  getSavedLiveFxRates,
  listFxExchanges,
} from './services/fxService';
import {
  getAppSettings,
  getMonthlyBudgetSummary,
  getOrCreateMonthlyConfig,
  listTransactionsByMonth,
} from './services/ledgerService';
import { getPortfolioSummary } from './services/portfolioService';
import type {
  AppSettings,
  DcaPlan,
  ForeignCurrencyCode,
  ForeignHoldingPool,
  FxExchangeRecord,
  LiveFxSellingRate,
  MonthlyBudgetSummary,
  MonthlyConfig,
  PortfolioSummary,
  TransactionRecord,
} from './types/finance';
import { getCurrentYearMonth } from './utils/format';

type NavTab = 'LEDGER' | 'FX' | 'PORTFOLIO' | 'SETTINGS';

export const App: React.FC = () => {
  const [ready, setReady] = useState<boolean>(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('LEDGER');
  const [yearMonth, setYearMonth] = useState<string>(getCurrentYearMonth());

  const [settings, setSettings] = useState<AppSettings>({
    pnlColorScheme: 'CN_RED_UP',
    defaultMonthlyBudgetCny: 4000,
    goldReferencePriceCny: 782,
    portfolioTotalBudgetCny: 100000,
    stocksTargetPct: 60,
    bondsTargetPct: 0,
    goldTargetPct: 20,
    cashTargetPct: 20,
  });
  const [monthConfig, setMonthConfig] = useState<MonthlyConfig | null>(null);
  const [budgetSummary, setBudgetSummary] =
    useState<MonthlyBudgetSummary | null>(null);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [fxPools, setFxPools] = useState<Record<
    ForeignCurrencyCode,
    ForeignHoldingPool
  > | null>(null);
  const [liveFxRates, setLiveFxRates] = useState<
    Record<ForeignCurrencyCode, LiveFxSellingRate | null>
  >({
    SGD: null,
    HKD: null,
    USD: null,
  });
  const [fxExchanges, setFxExchanges] = useState<FxExchangeRecord[]>([]);
  const [portfolioSummary, setPortfolioSummary] =
    useState<PortfolioSummary | null>(null);
  const [dcaPlans, setDcaPlans] = useState<DcaPlan[]>([]);

  const [quickAddOpen, setQuickAddOpen] = useState<boolean>(false);
  const [billImportOpen, setBillImportOpen] = useState<boolean>(false);
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' = 'success') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshAll = useCallback(async () => {
    const [appCfg, mCfg, mSum, txs, pools, liveFx, exs, pSum, plans] =
      await Promise.all([
        getAppSettings(),
        getOrCreateMonthlyConfig(yearMonth),
        getMonthlyBudgetSummary(yearMonth),
        listTransactionsByMonth(yearMonth),
        getForeignHoldingPools(),
        getSavedLiveFxRates(),
        listFxExchanges(),
        getPortfolioSummary(),
        listDcaPlans(),
      ]);
    setSettings(appCfg);
    setMonthConfig(mCfg);
    setBudgetSummary(mSum);
    setTransactions(txs);
    setFxPools(pools);
    setLiveFxRates(liveFx);
    setFxExchanges(exs);
    setPortfolioSummary(pSum);
    setDcaPlans(plans);
  }, [yearMonth]);

  useEffect(() => {
    let mounted = true;
    getDb()
      .then(async () => {
        const dcaOutcome = await processDueDcaPlans();
        await refreshAll();
        if (!mounted) return;
        setReady(true);
        if (dcaOutcome.executedCount > 0) {
          showToast(
            `交易日定投已自动扣款 ${dcaOutcome.executedCount} 笔 (${dcaOutcome.executedDetails.join('、')})`
          );
        } else if (dcaOutcome.insufficientWarnings.length > 0) {
          showToast(`定投提示: ${dcaOutcome.insufficientWarnings[0]}`, 'error');
        }
      })
      .catch((err) => {
        if (mounted) {
          setInitError(
            err instanceof Error ? err.message : '初始化本地数据库失败'
          );
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        processDueDcaPlans()
          .then((outcome) => {
            if (outcome.executedCount > 0) {
              refreshAll().then(() => {
                showToast(
                  `交易日定投已自动扣款 ${outcome.executedCount} 笔 (${outcome.executedDetails.join('、')})`
                );
              });
            }
          })
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshAll, showToast]);

  const handleOpenNewTx = () => {
    setEditingTx(null);
    setQuickAddOpen(true);
  };

  const handleEditTx = (tx: TransactionRecord) => {
    setEditingTx(tx);
    setQuickAddOpen(true);
  };

  if (initError) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-sm w-full rounded-3xl bg-white border border-red-200 p-6 text-center space-y-2">
          <h1 className="text-base font-bold text-red-700">数据库初始化异常</h1>
          <p className="text-xs text-slate-600">{initError}</p>
        </div>
      </div>
    );
  }

  if (!ready || !monthConfig || !budgetSummary || !fxPools || !portfolioSummary) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-[#F5F6F8]">
        <div className="w-9 h-9 rounded-full border-3 border-slate-200 border-t-teal-700 animate-spin" />
        <p className="text-xs font-medium text-slate-500">
          正在加载本地离线账本...
        </p>
      </div>
    );
  }

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'LEDGER', label: '开支', icon: <ReceiptText className="w-5 h-5" /> },
    { id: 'FX', label: '换汇', icon: <ArrowLeftRight className="w-5 h-5" /> },
    {
      id: 'PORTFOLIO',
      label: '理财',
      icon: <TrendingUp className="w-5 h-5" />,
    },
    { id: 'SETTINGS', label: '统计', icon: <PieChart className="w-5 h-5" /> },
  ];

  return (
    <div className="min-h-dvh bg-[#F5F6F8] text-slate-900">
      <Toast toast={toast} />

      <div className="max-w-[440px] mx-auto min-h-dvh flex flex-col relative">
        <main className="flex-1 px-4 pt-3 pb-24 safe-top">
          {activeTab === 'LEDGER' && (
            <LedgerTab
              yearMonth={yearMonth}
              monthConfig={monthConfig}
              summary={budgetSummary}
              transactions={transactions}
              onChangeMonth={setYearMonth}
              onEditTransaction={handleEditTx}
              onOpenBillImport={() => setBillImportOpen(true)}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {activeTab === 'FX' && (
            <FxTab
              yearMonth={yearMonth}
              pools={fxPools}
              liveFxRates={liveFxRates}
              exchanges={fxExchanges}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {activeTab === 'PORTFOLIO' && (
            <PortfolioTab
              summary={portfolioSummary}
              dcaPlans={dcaPlans}
              pnlColorScheme={settings.pnlColorScheme}
              goldReferencePriceCny={settings.goldReferencePriceCny}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}

          {activeTab === 'SETTINGS' && (
            <SettingsTab
              yearMonth={yearMonth}
              settings={settings}
              onOpenBillImport={() => setBillImportOpen(true)}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}
        </main>

        {/* Floating Quick-Add Button on Ledger Tab */}
        {activeTab === 'LEDGER' && (
          <button
            type="button"
            onClick={handleOpenNewTx}
            aria-label="记一笔开支"
            className="fixed bottom-20 right-4 sm:right-[calc(50%-204px)] z-30 w-14 h-14 rounded-2xl bg-teal-700 text-white shadow-lg shadow-teal-900/20 flex items-center justify-center hover:bg-teal-800 active:scale-95 transition-transform"
          >
            <Plus className="w-7 h-7" />
          </button>
        )}

        {/* Fixed Bottom 4-Tab Navigation */}
        <nav
          aria-label="主导航"
          className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[440px] z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 safe-bottom"
        >
          <div className="grid grid-cols-4 h-16 px-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl transition-colors ${
                    active
                      ? 'text-teal-700 font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {item.icon}
                  <span className="text-[11px] leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <QuickAddSheet
          open={quickAddOpen}
          monthConfig={monthConfig}
          editingTx={editingTx}
          onClose={() => setQuickAddOpen(false)}
          onSaved={async (msg) => {
            await refreshAll();
            showToast(msg);
          }}
          onRefundUpdated={async (msg) => {
            await refreshAll();
            showToast(msg);
          }}
          onError={(msg) => showToast(msg, 'error')}
        />

        <BillImportSheet
          open={billImportOpen}
          onClose={() => setBillImportOpen(false)}
          onImported={async (result) => {
            if (result.latestYearMonth && result.latestYearMonth !== yearMonth) {
              setYearMonth(result.latestYearMonth);
            } else {
              await refreshAll();
            }
            showToast(result.details);
          }}
          onError={(msg) => showToast(msg, 'error')}
        />
      </div>
    </div>
  );
};

export default App;
