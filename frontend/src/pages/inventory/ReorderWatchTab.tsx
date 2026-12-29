import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Edit3,
  Flame,
  Layers,
  Loader2,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getReels, getLightweightOutwardTxnsInRange } from '../../lib/supabase/reelService';
import { getProducts } from '../../lib/supabase/productService';
import { getPurchaseOrders } from '../../lib/supabase/purchaseOrderService';
import { getFinishGoods } from '../../lib/supabase/finishGoodService';
import { getAllJobCards } from '../../lib/supabase/jobCardService';
import {
  deleteReorderRule,
  formatReelSpecLabel,
  getReorderConfig,
  placeMillPaperOrder,
  saveReorderRule,
  updateMillPaperOrderStatus,
  type MillPaperOrder,
} from '../../lib/supabase/reorderLevelService';
import { computeReorderAnalysis, type SpecAnalysisRow } from '../../lib/reorderEngine';
import { cn } from '../../lib/utils';

function formatDateYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysYmd(baseYmd: string, days: number): string {
  const d = new Date(`${baseYmd}T00:00:00`);
  if (isNaN(d.getTime())) return baseYmd;
  d.setDate(d.getDate() + days);
  return formatDateYmd(d);
}

export default function ReorderWatchTab() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [subView, setSubView] = useState<'WATCHLIST' | 'ANALYZER'>('WATCHLIST');
  const [watchFilter, setWatchFilter] = useState<'ALL' | 'CRITICAL' | 'ORDERED' | 'SAFE'>('ALL');
  const [paperTypeFilter, setPaperTypeFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Flexible Analysis Period (30d default, 30 / 60 / 90 / 180 / Custom)
  const [analysisDays, setAnalysisDays] = useState<number>(30);
  const [customDaysInput, setCustomDaysInput] = useState<string>('30');

  // Inline ROL edit state (per specKey)
  const [rolDrafts, setRolDrafts] = useState<Record<string, string>>({});
  const [savingSpecKey, setSavingSpecKey] = useState<string | null>(null);
  const [savedFlashSpecKey, setSavedFlashSpecKey] = useState<string | null>(null);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [selectedDetailSpecKey, setSelectedDetailSpecKey] = useState<string | null>(null);
  const [selectedReserveSpecKey, setSelectedReserveSpecKey] = useState<string | null>(null);
  const [showStockOnlySpecs, setShowStockOnlySpecs] = useState(false);

  // Modal: Add Custom / Any Spec ROL
  const [showCustomRolModal, setShowCustomRolModal] = useState(false);
  const [customRuleForm, setCustomRuleForm] = useState({
    paperType: 'VK',
    reelSize: '',
    bf: '22',
    gsm: '180',
    reorderLevel: '',
    notes: '',
  });
  const [isSavingCustomRule, setIsSavingCustomRule] = useState(false);

  // Modal: Mark Paper Ordered
  const [orderingRow, setOrderingRow] = useState<SpecAnalysisRow | null>(null);
  const [orderForm, setOrderForm] = useState({
    orderedQty: '',
    millName: '',
    orderDate: formatDateYmd(new Date()),
    expectedDate: addDaysYmd(formatDateYmd(new Date()), 8),
    referenceNo: '',
    remarks: '',
  });
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);

  // Fetch core datasets (mostly cached already across app!)
  const { data: reels = [], isLoading: loadingReels } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
    staleTime: 30000,
  });

  const { data: purchaseOrders = [], isLoading: loadingPOs } = useQuery({
    queryKey: ['purchaseOrders'],
    queryFn: () => getPurchaseOrders(),
    staleTime: 60000,
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery({
    queryKey: ['products'],
    queryFn: () => getProducts() as Promise<any[]>,
    staleTime: 60000,
  });

  const { data: finishGoods = [], isLoading: loadingFG } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>,
    staleTime: 60000,
  });

  const { data: jobCards = [], isLoading: loadingJCs } = useQuery({
    queryKey: ['jobcards'],
    queryFn: () => getAllJobCards(),
    staleTime: 60000,
  });

  const { data: reorderConfig, isLoading: loadingConfig } = useQuery({
    queryKey: ['reelReorderConfig'],
    queryFn: getReorderConfig,
    staleTime: 60000,
  });

  // Outward transactions for the selected N-day window (fetched only inside this tab!)
  const { startIso, endIso } = useMemo(() => {
    const end = new Date();
    end.setDate(end.getDate() + 1);
    const start = new Date();
    start.setDate(start.getDate() - Math.max(1, analysisDays));
    return {
      startIso: formatDateYmd(start),
      endIso: formatDateYmd(end),
    };
  }, [analysisDays]);

  const { data: outwardTxs = [], isLoading: loadingOutward, isFetching: fetchingOutward } = useQuery({
    queryKey: ['reelOutwardWindow', analysisDays, startIso, endIso],
    queryFn: () => getLightweightOutwardTxnsInRange(startIso, endIso),
    staleTime: 1000 * 60 * 5,
  });

  const analysis = useMemo(() => {
    if (!reorderConfig) {
      return {
        rows: [] as SpecAnalysisRow[],
        summary: {
          configuredCount: 0,
          criticalCount: 0,
          orderedCount: 0,
          safeCount: 0,
          totalAlertCount: 0,
        },
        alertsBySpecKey: {},
      };
    }

    return computeReorderAnalysis({
      reels,
      purchaseOrders,
      products,
      finishGoods,
      jobCards,
      reorderConfig,
      outwardTransactions: outwardTxs,
      analysisDays,
    });
  }, [reels, purchaseOrders, products, finishGoods, jobCards, reorderConfig, outwardTxs, analysisDays]);

  // If no ROL rules are configured yet on initial load, hint user cleanly
  const hasConfiguredRules = analysis.summary.configuredCount > 0;

  const selectedDetailRow = useMemo(
    () =>
      selectedDetailSpecKey
        ? analysis.rows.find((r) => r.specKey === selectedDetailSpecKey) || null
        : null,
    [analysis.rows, selectedDetailSpecKey]
  );

  const selectedReserveRow = useMemo(
    () =>
      selectedReserveSpecKey
        ? analysis.rows.find((r) => r.specKey === selectedReserveSpecKey) || null
        : null,
    [analysis.rows, selectedReserveSpecKey]
  );

  // Filtered Watchlist rows — ONLY configured ROL specs, sorted strictly: CRITICAL -> ORDERED -> SAFE
  const watchlistRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analysis.rows
      .filter((row) => row.reorderLevel > 0)
      .filter((row) => {
        if (paperTypeFilter !== 'ALL' && row.paperType !== paperTypeFilter) return false;
        if (watchFilter === 'CRITICAL' && row.status !== 'CRITICAL') return false;
        if (watchFilter === 'ORDERED' && row.status !== 'ORDERED') return false;
        if (watchFilter === 'SAFE' && row.status !== 'SAFE') return false;
        if (q) {
          const matchSpec = row.label.toLowerCase().includes(q) || String(row.reelSize).includes(q);
          const matchItem = row.items.some(
            (it) =>
              it.productName.toLowerCase().includes(q) ||
              it.customerName.toLowerCase().includes(q) ||
              it.poNumbers.some((p) => p.toLowerCase().includes(q))
          );
          if (!matchSpec && !matchItem) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = (s: SpecAnalysisRow['status']) =>
          s === 'CRITICAL' ? 0 : s === 'ORDERED' ? 1 : s === 'SAFE' ? 2 : 3;
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        if (a.status === 'CRITICAL' || a.status === 'ORDERED') {
          return b.shortageQty - a.shortageQty;
        }
        return (a.freeStock - a.reorderLevel) - (b.freeStock - b.reorderLevel);
      });
  }, [analysis.rows, paperTypeFilter, watchFilter, searchQuery]);

  // Top High-Runners without ROL yet (auto-shown at top/quick-set so user can easily set ROL)
  const unconfiguredHighRunners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analysis.rows
      .filter((row) => row.reorderLevel === 0 && row.consumedLastNDays > 0)
      .filter((row) => {
        if (paperTypeFilter !== 'ALL' && row.paperType !== paperTypeFilter) return false;
        if (q && !row.label.toLowerCase().includes(q) && !String(row.reelSize).includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.consumedLastNDays - a.consumedLastNDays)
      .slice(0, 12);
  }, [analysis.rows, paperTypeFilter, searchQuery]);

  // Filtered High-Runner Analyzer rows (sorted by highest consumption in last N days)
  const analyzerRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const includeZeroConsStock = showStockOnlySpecs || q.length > 0;
    return analysis.rows
      .filter(
        (row) =>
          row.consumedLastNDays > 0 ||
          row.openPoNetNeed > 0 ||
          row.reorderLevel > 0 ||
          (includeZeroConsStock && (row.physicalStock > 0 || row.reservedStock > 0))
      )
      .filter((row) => {
        if (paperTypeFilter !== 'ALL' && row.paperType !== paperTypeFilter) return false;
        if (q) {
          const matchSpec = row.label.toLowerCase().includes(q) || String(row.reelSize).includes(q);
          const matchItem = row.items.some(
            (it) =>
              it.productName.toLowerCase().includes(q) ||
              it.customerName.toLowerCase().includes(q)
          );
          const matchJob = row.reservedByJobs.some(
            (j) =>
              j.jobCardNo.toLowerCase().includes(q) ||
              j.productName.toLowerCase().includes(q)
          );
          if (!matchSpec && !matchItem && !matchJob) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.consumedLastNDays - a.consumedLastNDays ||
          b.openPoNetNeed - a.openPoNetNeed ||
          b.freeStock - a.freeStock ||
          b.physicalStock - a.physicalStock
      );
  }, [analysis.rows, paperTypeFilter, searchQuery, showStockOnlySpecs]);

  const handleSaveInlineRol = async (row: SpecAnalysisRow, valueStr?: string) => {
    const raw = (valueStr ?? rolDrafts[row.specKey] ?? String(row.reorderLevel || '')).trim();
    const fallbackVal = raw === '' && row.reorderLevel === 0 && row.tenDayAvgSuggestion > 0
      ? row.tenDayAvgSuggestion
      : Number(raw);
    const numeric = Math.max(0, Math.round(fallbackVal || 0));
    if (numeric <= 0 && row.reorderLevel === 0) {
      alert('Kripya Reorder Level (ROL) quantity darj karein.');
      return;
    }
    try {
      setSavingSpecKey(row.specKey);
      const updated = await saveReorderRule(
        {
          paperType: row.paperType,
          reelSize: row.reelSize,
          bf: row.bf,
          gsm: row.gsm,
          unit: row.unit,
          reorderLevel: numeric,
        },
        user?.name || 'System'
      );
      queryClient.setQueryData(['reelReorderConfig'], updated);
      await queryClient.invalidateQueries({ queryKey: ['reelReorderConfig'] });
      setRolDrafts((prev) => {
        const next = { ...prev };
        delete next[row.specKey];
        return next;
      });
      setSavedFlashSpecKey(row.specKey);
      setTimeout(() => {
        setSavedFlashSpecKey((cur) => (cur === row.specKey ? null : cur));
      }, 2200);
    } catch (err: any) {
      alert(err?.message || 'Failed to save Reorder Level');
    } finally {
      setSavingSpecKey(null);
    }
  };

  const handleDeleteRol = async (row: SpecAnalysisRow) => {
    if (!window.confirm(`Remove Reorder Level for ${row.label}?`)) return;
    try {
      setSavingSpecKey(row.specKey);
      const updated = await deleteReorderRule(row.specKey, user?.name || 'System');
      queryClient.setQueryData(['reelReorderConfig'], updated);
      await queryClient.invalidateQueries({ queryKey: ['reelReorderConfig'] });
    } catch (err: any) {
      alert(err?.message || 'Failed to remove Reorder Level');
    } finally {
      setSavingSpecKey(null);
    }
  };

  const handleOpenOrderModal = (row: SpecAnalysisRow) => {
    const today = formatDateYmd(new Date());
    const suggested =
      row.netSuggestedOrderQty > 0
        ? row.netSuggestedOrderQty
        : row.tenDayAvgSuggestion > 0
        ? row.tenDayAvgSuggestion
        : row.unit === 'Mtr'
        ? 1000
        : 1000;
    setOrderingRow(row);
    setOrderForm({
      orderedQty: String(suggested),
      millName: '',
      orderDate: today,
      expectedDate: addDaysYmd(today, 8),
      referenceNo: '',
      remarks: '',
    });
  };

  const handleSubmitMillOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderingRow) return;
    const qty = Math.round(Number(orderForm.orderedQty) || 0);
    if (qty <= 0) {
      alert('Please enter a valid Order Qty.');
      return;
    }
    try {
      setIsPlacingOrder(true);
      const updated = await placeMillPaperOrder(
        {
          paperType: orderingRow.paperType,
          reelSize: orderingRow.reelSize,
          bf: orderingRow.bf,
          gsm: orderingRow.gsm,
          unit: orderingRow.unit,
          orderedQty: qty,
          millName: orderForm.millName.trim() || 'Mill Order',
          orderDate: orderForm.orderDate,
          expectedDate: orderForm.expectedDate,
          referenceNo: orderForm.referenceNo.trim() || undefined,
          remarks: orderForm.remarks.trim() || undefined,
        },
        user?.name || 'System'
      );
      queryClient.setQueryData(['reelReorderConfig'], updated);
      await queryClient.invalidateQueries({ queryKey: ['reelReorderConfig'] });
      setOrderingRow(null);
    } catch (err: any) {
      alert(err?.message || 'Failed to record mill paper order');
    } finally {
      setIsPlacingOrder(false);
    }
  };

  const handleMillOrderAction = async (order: MillPaperOrder, nextStatus: 'RECEIVED' | 'CANCELLED') => {
    const label =
      nextStatus === 'RECEIVED'
        ? `Mark ${order.orderedQty} ${order.unit} (${formatReelSpecLabel(order)}) as RECEIVED?`
        : `Cancel Mill Order of ${order.orderedQty} ${order.unit} (${formatReelSpecLabel(order)})?`;
    if (!window.confirm(label)) return;
    try {
      const updated = await updateMillPaperOrderStatus(order.id, nextStatus, user?.name || 'System');
      queryClient.setQueryData(['reelReorderConfig'], updated);
      await queryClient.invalidateQueries({ queryKey: ['reelReorderConfig'] });
    } catch (err: any) {
      alert(err?.message || 'Failed to update mill order status');
    }
  };

  const handleSaveCustomRol = async (e: React.FormEvent) => {
    e.preventDefault();
    const size = Number(customRuleForm.reelSize);
    const gsm = customRuleForm.paperType === 'HDPE' ? 90 : Number(customRuleForm.gsm);
    const rol = Math.round(Number(customRuleForm.reorderLevel) || 0);
    if (!size || size <= 0) {
      alert('Please enter a valid Reel Size (inch).');
      return;
    }
    if (customRuleForm.paperType !== 'HDPE' && (!gsm || gsm <= 0)) {
      alert('Please enter a valid GSM.');
      return;
    }
    if (rol <= 0) {
      alert('Please enter Reorder Level greater than 0.');
      return;
    }

    try {
      setIsSavingCustomRule(true);
      const updated = await saveReorderRule(
        {
          paperType: customRuleForm.paperType,
          reelSize: size,
          bf: customRuleForm.paperType === 'HDPE' ? '-' : customRuleForm.bf,
          gsm,
          unit: customRuleForm.paperType === 'HDPE' ? 'Mtr' : 'Kg',
          reorderLevel: rol,
          notes: customRuleForm.notes,
        },
        user?.name || 'System'
      );
      queryClient.setQueryData(['reelReorderConfig'], updated);
      await queryClient.invalidateQueries({ queryKey: ['reelReorderConfig'] });
      setShowCustomRolModal(false);
      setSubView('WATCHLIST');
    } catch (err: any) {
      alert(err?.message || 'Failed to save custom ROL rule');
    } finally {
      setIsSavingCustomRule(false);
    }
  };

  const handleCopyMillOrderList = () => {
    const dueRows = analysis.rows
      .filter((r) => r.reorderLevel > 0 && r.status === 'CRITICAL')
      .sort((a, b) => b.shortageQty - a.shortageQty);
    if (dueRows.length === 0) {
      alert('No paper specs are currently CRITICAL for reorder!');
      return;
    }
    const lines = [
      `*PACKWELL INDIA — CRITICAL PAPER REORDER LIST (${new Date().toLocaleDateString('en-IN')})*`,
      '',
      ...dueRows.map((r, i) => {
        const orderQty = r.netSuggestedOrderQty || r.reorderLevel;
        return `${i + 1}. *${r.label}* → Order: *${orderQty.toLocaleString('en-IN')} ${r.unit}* (Free Stock: ${Math.round(r.freeStock)} | ROL: ${r.reorderLevel} | Short: ${Math.round(r.shortageQty)} ${r.unit})`;
      }),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopiedWhatsApp(true);
      setTimeout(() => setCopiedWhatsApp(false), 3000);
    });
  };

  const applyCustomDays = () => {
    const d = Math.max(1, Math.min(365, Math.round(Number(customDaysInput) || 30)));
    setCustomDaysInput(String(d));
    setAnalysisDays(d);
  };

  const renderReservePill = (row: SpecAnalysisRow, showJcCount: boolean) => {
    if (row.reservedStock <= 0 && row.reservedByJobs.length === 0 && row.reservedReels.length === 0) {
      return <span>Res: 0</span>;
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setSelectedReserveSpecKey(row.specKey);
        }}
        title="Click to see which Reels & Job Cards hold this reserve"
        className="inline-flex items-center gap-0.5 px-1 py-0 rounded bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 text-amber-800 dark:text-amber-300 font-bold border border-amber-300/80 dark:border-amber-700 cursor-pointer underline decoration-dotted"
      >
        🔒 Res: {Math.round(row.reservedStock).toLocaleString('en-IN')}
        {showJcCount && row.reservedByJobs.length > 0 && ` (${row.reservedByJobs.length} JC)`}
      </button>
    );
  };

  const isLoading = loadingReels || loadingPOs || loadingProducts || loadingFG || loadingJCs || loadingConfig;

  return (
    <div className="p-3 space-y-3">
      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-background border border-border rounded-xl p-2.5 shadow-2xs">
          <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground uppercase">
            <span>Configured Specs (ROL)</span>
            <Layers className="w-3.5 h-3.5 text-blue-600" />
          </div>
          <p className="text-xl font-black text-foreground mt-0.5">{analysis.summary.configuredCount}</p>
          <p className="text-[10px] text-muted-foreground">High-runner & custom sizes watched</p>
        </div>

        <div
          onClick={() => {
            setSubView('WATCHLIST');
            setWatchFilter('CRITICAL');
          }}
          className={cn(
            'border rounded-xl p-2.5 shadow-2xs cursor-pointer transition-all',
            analysis.summary.criticalCount > 0
              ? 'bg-red-600 text-white border-red-700 hover:bg-red-700'
              : 'bg-background border-border'
          )}
        >
          <div className={cn(
            'flex items-center justify-between text-xs font-bold uppercase',
            analysis.summary.criticalCount > 0 ? 'text-white' : 'text-red-700 dark:text-red-400'
          )}>
            <span>🚨 Critical Stock (&lt; ROL)</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <p className={cn(
            'text-2xl font-black mt-1',
            analysis.summary.criticalCount > 0 ? 'text-white' : 'text-red-600 dark:text-red-400'
          )}>
            {analysis.summary.criticalCount}
          </p>
          <p className={cn(
            'text-[11px] mt-0.5',
            analysis.summary.criticalCount > 0 ? 'text-red-100 font-semibold' : 'text-muted-foreground'
          )}>
            {analysis.summary.criticalCount > 0 ? 'Urgent reorder required!' : 'All configured sizes ordered or safe'}
          </p>
        </div>

        <div
          onClick={() => {
            setSubView('WATCHLIST');
            setWatchFilter('ORDERED');
          }}
          className="bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-xl p-3.5 shadow-2xs cursor-pointer hover:border-blue-400 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase text-blue-700 dark:text-blue-300">
            <span>Mill Orders In-Transit</span>
            <ShoppingCart className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-blue-700 dark:text-blue-300 mt-1">
            {analysis.summary.orderedCount}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Auto-clears to SAFE on Reel Inward (IN)</p>
        </div>

        <div
          onClick={() => {
            setSubView('WATCHLIST');
            setWatchFilter('SAFE');
          }}
          className="bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 shadow-2xs cursor-pointer hover:border-emerald-400 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase text-emerald-700 dark:text-emerald-300">
            <span>Safe Stock Specs</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
            {analysis.summary.safeCount}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Free Stock ≥ Set ROL</p>
        </div>
      </div>

      {/* Sub-view Switcher & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-secondary/30 p-3 rounded-xl border border-border">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex bg-background p-1 rounded-lg border border-border shadow-2xs">
            <button
              type="button"
              onClick={() => setSubView('WATCHLIST')}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer',
                subView === 'WATCHLIST'
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Bell className="w-3.5 h-3.5" />
              Active Reorder Watch ({analysis.summary.configuredCount})
            </button>
            <button
              type="button"
              onClick={() => setSubView('ANALYZER')}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer',
                subView === 'ANALYZER'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Flame className="w-3.5 h-3.5" />
              High-Runner Analyzer ({analysisDays}d)
            </button>
          </div>

          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search size, BF, GSM or Item..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <select
            value={paperTypeFilter}
            onChange={(e) => setPaperTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-input bg-background font-semibold"
          >
            <option value="ALL">All Paper Types</option>
            <option value="VK">VK</option>
            <option value="SK">SK</option>
            <option value="DUPLEX">DUPLEX</option>
            <option value="HDPE">HDPE (Mtr)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {subView === 'WATCHLIST' && (
            <>
              <div className="inline-flex bg-background rounded-md border border-border p-0.5 text-[11px] font-bold">
                {(['ALL', 'CRITICAL', 'ORDERED', 'SAFE'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setWatchFilter(f)}
                    className={cn(
                      'px-2.5 py-1 rounded transition-colors cursor-pointer',
                      watchFilter === f
                        ? f === 'CRITICAL'
                          ? 'bg-red-600 text-white'
                          : f === 'ORDERED'
                          ? 'bg-blue-600 text-white'
                          : f === 'SAFE'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {f === 'ALL'
                      ? 'All'
                      : f === 'CRITICAL'
                      ? `Critical (${analysis.summary.criticalCount})`
                      : f === 'ORDERED'
                      ? `Ordered (${analysis.summary.orderedCount})`
                      : `Safe (${analysis.summary.safeCount})`}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleCopyMillOrderList}
                className="px-3 py-1.5 text-xs font-bold rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 flex items-center gap-1.5 transition-colors"
                title="Copy WhatsApp-ready list of all specs due for order"
              >
                {copiedWhatsApp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedWhatsApp ? 'Copied!' : 'Copy Mill Order List'}
              </button>
            </>
          )}

          {subView === 'ANALYZER' && (
            <div className="flex items-center gap-1.5 flex-wrap bg-background px-2.5 py-1 rounded-lg border border-border">
              <Calendar className="w-3.5 h-3.5 text-indigo-600" />
              <span className="text-[11px] font-bold text-muted-foreground">Window:</span>
              {[30, 60, 90, 180].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setAnalysisDays(d);
                    setCustomDaysInput(String(d));
                  }}
                  className={cn(
                    'px-2 py-0.5 text-[11px] font-bold rounded cursor-pointer transition-colors',
                    analysisDays === d
                      ? 'bg-indigo-600 text-white'
                      : 'bg-secondary text-foreground hover:bg-secondary/80'
                  )}
                >
                  {d}d
                </button>
              ))}
              <div className="flex items-center gap-1 ml-1">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyCustomDays();
                  }}
                  className="w-14 px-1.5 py-0.5 text-[11px] font-bold rounded border border-input bg-background text-center"
                  title="Custom number of days"
                />
                <button
                  type="button"
                  onClick={applyCustomDays}
                  className="px-2 py-0.5 text-[11px] font-bold rounded bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
                >
                  Go
                </button>
              </div>
              {fetchingOutward && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 ml-1" />}
            </div>
          )}

          {subView === 'ANALYZER' && (
            <label className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold rounded-md border border-border bg-background cursor-pointer hover:bg-muted/40">
              <input
                type="checkbox"
                checked={showStockOnlySpecs}
                onChange={(e) => setShowStockOnlySpecs(e.target.checked)}
                className="rounded border-input text-primary h-3.5 w-3.5 cursor-pointer"
              />
              <span>Show All Stock Specs</span>
            </label>
          )}

          <button
            type="button"
            onClick={() => setShowCustomRolModal(true)}
            className="px-3 py-1.5 text-xs font-bold rounded-md bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Any Size ROL
          </button>
        </div>
      </div>

      {/* Simple 3-Mode Rule Banner */}
      <div className="px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/40 border border-border text-[11px] text-foreground flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <strong>3-Mode Rule:</strong>
          <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-black text-[10px]">🚨 CRITICAL</span>
          <span>Free Stock &lt; Set ROL (even 1 Kg short)</span>
          <span>•</span>
          <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white font-black text-[10px]">🔵 ORDERED</span>
          <span>Order placed (hides from popup)</span>
          <span>•</span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-black text-[10px]">🟢 SAFE</span>
          <span>Free Stock ≥ ROL (IN entry auto-clears Ordered → Safe/Critical)</span>
        </span>
        <span className="text-[10px] text-muted-foreground">
          Suggested Order = (ROL − Free Stock) + 7d Avg Consumption Buffer
        </span>
      </div>

      {isLoading ? (
        <div className="py-14 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Calculating FG netting, Open PO demand & Reel inventory...
        </div>
      ) : subView === 'WATCHLIST' ? (
        <div className="space-y-4">
          {!hasConfiguredRules && watchlistRows.length === 0 ? (
            <div className="py-10 px-6 text-center bg-muted/20 border border-dashed border-border rounded-xl space-y-3">
              <Bell className="w-10 h-10 mx-auto text-amber-500 opacity-80" />
              <h3 className="text-base font-bold text-foreground">No Reorder Levels Configured Yet</h3>
              <p className="text-xs text-muted-foreground max-w-lg mx-auto">
                Neeche <strong>Top High-Runner Sizes</strong> par seedha Reorder Level (ROL) set karein, ya <strong>Add Any Size ROL</strong> par click karein.
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSubView('ANALYZER')}
                  className="px-4 py-2 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer flex items-center gap-1.5"
                >
                  <TrendingUp className="w-4 h-4" />
                  Open Full High-Runner Analyzer ({analysisDays}d)
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomRolModal(true)}
                  className="px-4 py-2 text-xs font-bold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Add Custom Size ROL
                </button>
              </div>
            </div>
          ) : (
            <div className="border border-border rounded-xl overflow-x-auto bg-background shadow-2xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border">
                  <tr>
                    <th className="px-2.5 py-2.5">Paper Spec (Click row for details)</th>
                    <th className="px-2.5 py-2.5 text-right">Free Stock</th>
                    <th className="px-2.5 py-2.5 text-right">Set ROL</th>
                    <th className="px-2.5 py-2.5 text-right">Short / Balance vs ROL</th>
                    <th className="px-2.5 py-2.5">Status &amp; Mill Order</th>
                    <th className="px-2.5 py-2.5 text-right">Suggested Order</th>
                    <th className="px-2.5 py-2.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {watchlistRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-muted-foreground">
                        No matching configured specs found for this filter.
                      </td>
                    </tr>
                  ) : (
                    watchlistRows.map((row) => {
                      const draftVal = rolDrafts[row.specKey] ?? String(row.reorderLevel || '');
                      const isDirty =
                        rolDrafts[row.specKey] !== undefined &&
                        Number(rolDrafts[row.specKey]) !== row.reorderLevel;
                      const isCritical = row.status === 'CRITICAL';
                      const isOrdered = row.status === 'ORDERED';
                      const surplusQty = Math.max(0, Math.round(row.freeStock - row.reorderLevel));

                      return (
                        <tr
                          key={row.specKey}
                          onClick={() => setSelectedDetailSpecKey(row.specKey)}
                          className={cn(
                            'transition-colors cursor-pointer group',
                            isCritical
                              ? 'bg-red-600 text-white hover:bg-red-700 border-b border-red-400/50'
                              : isOrdered
                              ? 'bg-blue-50/70 dark:bg-blue-950/25 hover:bg-blue-100/60 border-l-4 border-l-blue-600'
                              : 'hover:bg-emerald-50/40 dark:hover:bg-emerald-950/15 border-l-4 border-l-emerald-500'
                          )}
                        >
                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <div className={cn('font-black flex items-center gap-1', isCritical ? 'text-white' : 'text-foreground')}>
                              <span>{row.label}</span>
                              <ChevronRight className={cn('w-3.5 h-3.5 transition-colors', isCritical ? 'text-white/80' : 'text-muted-foreground/60 group-hover:text-indigo-600')} />
                            </div>
                            <div className={cn('text-[10px] leading-tight', isCritical ? 'text-red-100' : 'text-muted-foreground')}>
                              {row.reelCount} reel(s) • {analysisDays}d used: {Math.round(row.consumedLastNDays).toLocaleString('en-IN')} {row.unit}
                              {row.alternatePlusOneStock > 0 && (
                                <span className={cn('font-semibold', isCritical ? 'text-amber-200' : 'text-orange-600')}>
                                  {' '}• +1&quot;: {Math.round(row.alternatePlusOneStock).toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            <div className={cn('font-black text-sm', isCritical ? 'text-white' : 'text-emerald-700 dark:text-emerald-400')}>
                              {Math.round(row.freeStock).toLocaleString('en-IN')} {row.unit}
                            </div>
                            <div className={cn('text-[10px] leading-tight flex items-center justify-end gap-1', isCritical ? 'text-red-100' : 'text-muted-foreground')}>
                              <span>Phys: {Math.round(row.physicalStock).toLocaleString('en-IN')} •</span>
                              {renderReservePill(row, true)}
                            </div>
                          </td>

                          <td
                            className="px-2.5 py-2 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                value={draftVal}
                                onChange={(e) =>
                                  setRolDrafts((prev) => ({ ...prev, [row.specKey]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveInlineRol(row, draftVal);
                                }}
                                className={cn(
                                  'w-20 px-2 py-0.5 text-xs font-bold text-right rounded border',
                                  isCritical
                                    ? 'bg-white text-slate-900 border-white'
                                    : 'border-input bg-background text-foreground'
                                )}
                              />
                              {isDirty && (
                                <button
                                  type="button"
                                  disabled={savingSpecKey === row.specKey}
                                  onClick={() => handleSaveInlineRol(row, draftVal)}
                                  className={cn(
                                    'px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer',
                                    isCritical
                                      ? 'bg-white text-red-700 hover:bg-red-50'
                                      : 'bg-blue-600 text-white hover:bg-blue-700'
                                  )}
                                >
                                  {savingSpecKey === row.specKey ? '...' : 'Save'}
                                </button>
                              )}
                            </div>
                            <div className={cn('text-[10px] leading-tight', isCritical ? 'text-red-100' : 'text-muted-foreground')}>{row.unit}</div>
                          </td>

                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            {row.shortageQty > 0 ? (
                              <>
                                <div className={cn('font-black', isCritical ? 'text-white' : 'text-blue-700 dark:text-blue-300')}>
                                  -{Math.round(row.shortageQty).toLocaleString('en-IN')} {row.unit}
                                </div>
                                <div className={cn('text-[10px] leading-tight', isCritical ? 'text-red-100 font-semibold' : 'text-muted-foreground')}>
                                  Below ROL ({row.reorderLevel.toLocaleString('en-IN')})
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="font-black text-emerald-700 dark:text-emerald-400">
                                  +{surplusQty.toLocaleString('en-IN')} {row.unit}
                                </div>
                                <div className="text-[10px] leading-tight text-muted-foreground">
                                  Above ROL ({row.reorderLevel.toLocaleString('en-IN')})
                                </div>
                              </>
                            )}
                          </td>

                          <td
                            className="px-2.5 py-2 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center gap-1.5">
                              {row.status === 'CRITICAL' && (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black bg-white text-red-700 shadow-xs">
                                  🚨 CRITICAL
                                </span>
                              )}
                              {row.status === 'ORDERED' && (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white">
                                  🔵 ORDERED
                                </span>
                              )}
                              {row.status === 'SAFE' && (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  🟢 SAFE
                                </span>
                              )}
                              {row.activeMillOrders.length > 0 && (
                                <span className={cn('text-[10px] font-bold', isCritical ? 'text-white' : 'text-blue-700 dark:text-blue-300')}>
                                  {row.orderedInTransitQty.toLocaleString('en-IN')} {row.unit} ({row.activeMillOrders.length})
                                </span>
                              )}
                            </div>
                            {row.activeMillOrders[0] ? (
                              <div className={cn('text-[10px] leading-tight flex items-center gap-1.5 mt-0.5', isCritical ? 'text-red-100' : 'text-muted-foreground')}>
                                <span>
                                  {row.activeMillOrders[0].millName} • Exp {row.activeMillOrders[0].expectedDate || '-'}
                                </span>
                                <button
                                  type="button"
                                  title="Cancel wrong mill order entry"
                                  onClick={() => handleMillOrderAction(row.activeMillOrders[0], 'CANCELLED')}
                                  className="px-1.5 rounded bg-red-100 text-red-700 font-bold hover:bg-red-200 cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            ) : (
                              <div className={cn('text-[10px] leading-tight', isCritical ? 'text-red-100 font-semibold' : 'text-muted-foreground')}>
                                {isCritical ? 'Most Urgent — Reorder Now!' : 'No pending mill order'}
                              </div>
                            )}
                          </td>

                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            {row.netSuggestedOrderQty > 0 ? (
                              <>
                                <div className={cn('font-black', isCritical ? 'text-white' : 'text-indigo-700 dark:text-indigo-400')}>
                                  {row.netSuggestedOrderQty.toLocaleString('en-IN')} {row.unit}
                                </div>
                                <div className={cn('text-[10px] leading-tight', isCritical ? 'text-red-100' : 'text-muted-foreground')}>
                                  Short {Math.round(row.shortageQty)} + 7d Buf {row.autoBufferQty}
                                </div>
                              </>
                            ) : (
                              <span className={isCritical ? 'text-red-100' : 'text-muted-foreground'}>—</span>
                            )}
                          </td>

                          <td
                            className="px-2.5 py-2 text-center whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOpenOrderModal(row)}
                                className={cn(
                                  'px-2.5 py-1 text-[10px] font-black rounded flex items-center gap-1 cursor-pointer shadow-2xs',
                                  isCritical
                                    ? 'bg-white text-red-700 hover:bg-red-50'
                                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                                )}
                              >
                                <ShoppingCart className="w-3 h-3" />
                                Order
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRol(row)}
                                title="Remove ROL"
                                className={cn(
                                  'p-1 rounded cursor-pointer',
                                  isCritical ? 'text-white hover:bg-red-800/70' : 'text-red-600 hover:bg-red-50'
                                )}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Top High-Runner Items Auto-Shown for Instant ROL Setup */}
          {unconfiguredHighRunners.length > 0 && (
            <div className="border border-indigo-200 dark:border-indigo-800/60 rounded-xl overflow-hidden bg-background">
              <div className="px-3.5 py-2.5 bg-indigo-50/80 dark:bg-indigo-950/30 border-b border-indigo-200 dark:border-indigo-800/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-orange-600" />
                  <span className="text-xs font-black text-foreground">
                    Top High-Runner Sizes ({analysisDays}d) — ROL Not Set Yet
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    (Sabse zyada chalne wale sizes upar dikh rahe hain — seedha ROL set karein)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSubView('ANALYZER')}
                  className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                >
                  View All High-Runners →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-secondary/40 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border">
                    <tr>
                      <th className="px-2.5 py-2 text-center w-9">#</th>
                      <th className="px-2.5 py-2">Paper Spec</th>
                      <th className="px-2.5 py-2 text-right">Consumed ({analysisDays}d)</th>
                      <th className="px-2.5 py-2 text-right">Free Stock</th>
                      <th className="px-2.5 py-2 text-right">Set Reorder Level (ROL)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {unconfiguredHighRunners.map((row, idx) => {
                      const draftVal = rolDrafts[row.specKey] ?? '';
                      return (
                        <tr
                          key={row.specKey}
                          onClick={() => setSelectedDetailSpecKey(row.specKey)}
                          className="hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 cursor-pointer"
                        >
                          <td className="px-2.5 py-1.5 text-center font-bold text-muted-foreground">{idx + 1}</td>
                          <td className="px-2.5 py-1.5 font-bold text-foreground whitespace-nowrap">
                            <span className="px-1.5 py-0 mr-1.5 text-[9px] font-black rounded bg-orange-100 text-orange-800 border border-orange-300">
                              HOT
                            </span>
                            {row.label}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-black text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                            {Math.round(row.consumedLastNDays).toLocaleString('en-IN')} {row.unit}
                            <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                              ({row.dailyAvgConsumption}/d)
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {Math.round(row.freeStock).toLocaleString('en-IN')} {row.unit}
                          </td>
                          <td
                            className="px-2.5 py-1.5 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                placeholder={row.tenDayAvgSuggestion > 0 ? String(row.tenDayAvgSuggestion) : 'ROL'}
                                value={draftVal}
                                onChange={(e) =>
                                  setRolDrafts((prev) => ({ ...prev, [row.specKey]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveInlineRol(row, draftVal);
                                }}
                                className="w-20 px-2 py-0.5 text-xs font-bold text-right rounded border border-input bg-background"
                              />
                              <button
                                type="button"
                                disabled={savingSpecKey === row.specKey}
                                onClick={() => handleSaveInlineRol(row, draftVal)}
                                className="px-2.5 py-0.5 text-[11px] font-bold rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                              >
                                {savingSpecKey === row.specKey ? '...' : 'Set ROL'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* HIGH-RUNNER CONSUMPTION ANALYZER (Compact Single-Row + Clickable Detail Modal) */
        <div className="border border-border rounded-xl overflow-x-auto bg-background">
          <table className="w-full text-left text-xs">
            <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border">
              <tr>
                <th className="px-2.5 py-2 text-center w-9">#</th>
                <th className="px-2.5 py-2">Paper Specs (Click row for details)</th>
                <th className="px-2.5 py-2 text-right">Consumed Weight ({analysisDays}d)</th>
                <th className="px-2.5 py-2 text-right">Direct / Manual Outward ({analysisDays}d)</th>
                <th className="px-2.5 py-2 text-right">Free Weight</th>
                <th className="px-2.5 py-2 text-right">Set Manual ROL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loadingOutward ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                    Loading {analysisDays}-day consumption data...
                  </td>
                </tr>
              ) : analyzerRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    No paper consumption or open PO demand found for the selected {analysisDays}-day filter.
                  </td>
                </tr>
              ) : (
                analyzerRows.map((row, idx) => {
                  const draftVal =
                    rolDrafts[row.specKey] ??
                    (row.reorderLevel > 0 ? String(row.reorderLevel) : '');
                  const isDirty =
                    rolDrafts[row.specKey] !== undefined &&
                    Number(rolDrafts[row.specKey]) !== row.reorderLevel;
                  const linkedItemCount = row.items.filter(
                    (it) => it.productName !== 'Direct / Manual Outward'
                  ).length;

                  return (
                    <tr
                      key={row.specKey}
                      onClick={() => setSelectedDetailSpecKey(row.specKey)}
                      className={cn(
                        'transition-colors cursor-pointer group',
                        row.status === 'CRITICAL'
                          ? 'bg-red-600 text-white hover:bg-red-700'
                          : row.status === 'ORDERED'
                          ? 'bg-blue-500/[0.04] hover:bg-blue-50/60'
                          : row.status === 'SAFE'
                          ? 'bg-emerald-500/[0.02] hover:bg-emerald-50/40'
                          : 'hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20'
                      )}
                    >
                      <td className={cn('px-2.5 py-1.5 text-center font-bold', row.status === 'CRITICAL' ? 'text-white' : 'text-muted-foreground')}>
                        {idx + 1}
                      </td>

                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <div className={cn('font-bold flex items-center gap-1.5', row.status === 'CRITICAL' ? 'text-white' : 'text-foreground')}>
                          {idx < 5 && row.consumedLastNDays > 0 && (
                            <span className="px-1.5 py-0 text-[9px] font-black rounded bg-orange-100 text-orange-800 border border-orange-300">
                              HOT
                            </span>
                          )}
                          <span>{row.label}</span>
                          {row.status === 'CRITICAL' && (
                            <span className="px-1.5 py-0 rounded-full text-[9px] font-black bg-white text-red-700">
                              CRITICAL
                            </span>
                          )}
                          {row.status === 'ORDERED' && (
                            <span className="px-1.5 py-0 rounded-full text-[9px] font-black bg-blue-600 text-white">
                              ORDERED
                            </span>
                          )}
                          {row.status === 'SAFE' && (
                            <span className="px-1.5 py-0 rounded-full text-[9px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                              SAFE
                            </span>
                          )}
                          <ChevronRight className={cn('w-3.5 h-3.5 transition-colors', row.status === 'CRITICAL' ? 'text-white/80' : 'text-muted-foreground/60 group-hover:text-indigo-600')} />
                        </div>
                        <div className={cn('text-[10px] leading-tight', row.status === 'CRITICAL' ? 'text-red-100' : 'text-muted-foreground')}>
                          {row.txCountLastNDays} outward • {linkedItemCount} items • PO Need:{' '}
                          <b className={row.status === 'CRITICAL' ? 'text-white' : 'text-foreground'}>{Math.round(row.openPoNetNeed).toLocaleString('en-IN')} {row.unit}</b>
                        </div>
                      </td>

                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className={cn('font-black', row.status === 'CRITICAL' ? 'text-white' : 'text-indigo-700 dark:text-indigo-400')}>
                          {Math.round(row.consumedLastNDays).toLocaleString('en-IN')} {row.unit}
                        </div>
                        <div className={cn('text-[10px] leading-tight', row.status === 'CRITICAL' ? 'text-red-100' : 'text-muted-foreground')}>
                          JC: {Math.round(row.jobConsumedLastNDays).toLocaleString('en-IN')} • Avg: {row.dailyAvgConsumption}/d
                          {row.tenDayAvgSuggestion > 0 && ` • 10d: ${row.tenDayAvgSuggestion.toLocaleString('en-IN')}`}
                        </div>
                      </td>

                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div
                          className={cn(
                            'font-bold',
                            row.status === 'CRITICAL'
                              ? 'text-white'
                              : row.directOutwardLastNDays > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-muted-foreground'
                          )}
                        >
                          {row.directOutwardLastNDays > 0
                            ? `${Math.round(row.directOutwardLastNDays).toLocaleString('en-IN')} ${row.unit}`
                            : '—'}
                        </div>
                        <div className={cn('text-[10px] leading-tight', row.status === 'CRITICAL' ? 'text-red-100' : 'text-muted-foreground')}>
                          {row.directOutwardCountLastNDays > 0
                            ? `${row.directOutwardCountLastNDays} manual entr${row.directOutwardCountLastNDays === 1 ? 'y' : 'ies'}`
                            : 'No manual outward'}
                        </div>
                      </td>

                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className={cn('font-black', row.status === 'CRITICAL' ? 'text-white' : 'text-emerald-700 dark:text-emerald-400')}>
                          {Math.round(row.freeStock).toLocaleString('en-IN')} {row.unit}
                        </div>
                        <div className={cn('text-[10px] leading-tight flex items-center justify-end gap-1', row.status === 'CRITICAL' ? 'text-red-100' : 'text-muted-foreground')}>
                          <span>Phys: {Math.round(row.physicalStock).toLocaleString('en-IN')} •</span>
                          {renderReservePill(row, true)}
                        </div>
                      </td>

                      <td
                        className="px-2.5 py-1.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1.5">
                          <input
                            type="number"
                            min={0}
                            placeholder={row.tenDayAvgSuggestion > 0 ? String(row.tenDayAvgSuggestion) : 'ROL'}
                            value={draftVal}
                            onChange={(e) =>
                              setRolDrafts((prev) => ({ ...prev, [row.specKey]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveInlineRol(row, draftVal);
                            }}
                            className={cn(
                              'w-20 px-2 py-0.5 text-xs font-bold text-right rounded border',
                              row.status === 'CRITICAL'
                                ? 'bg-white text-slate-900 border-white'
                                : 'border-input bg-background'
                            )}
                          />
                          {row.reorderLevel === 0 || isDirty ? (
                            <button
                              type="button"
                              disabled={savingSpecKey === row.specKey}
                              onClick={() => handleSaveInlineRol(row, draftVal)}
                              className={cn(
                                'px-2 py-0.5 text-[11px] font-bold rounded cursor-pointer',
                                row.status === 'CRITICAL'
                                  ? 'bg-white text-red-700 hover:bg-red-50'
                                  : 'bg-blue-600 text-white hover:bg-blue-700'
                              )}
                            >
                              {savingSpecKey === row.specKey ? '...' : row.reorderLevel > 0 ? 'Update' : 'Set ROL'}
                            </button>
                          ) : (
                            <span className={cn(
                              'px-2 py-0.5 text-[10px] font-bold rounded border',
                              row.status === 'CRITICAL'
                                ? 'bg-white text-red-700 border-white'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            )}>
                              {savedFlashSpecKey === row.specKey ? '✓ Updated!' : '✓ Saved'}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] leading-tight mt-0.5">
                          {row.reorderLevel > 0 ? (
                            <span className={cn('font-bold', row.status === 'CRITICAL' ? 'text-white' : 'text-emerald-700')}>
                              Active: {row.reorderLevel.toLocaleString('en-IN')} {row.unit}
                            </span>
                          ) : row.tenDayAvgSuggestion > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setRolDrafts((prev) => ({
                                  ...prev,
                                  [row.specKey]: String(row.tenDayAvgSuggestion),
                                }))
                              }
                              className="text-indigo-600 hover:underline cursor-pointer"
                            >
                              Use 10d avg ({row.tenDayAvgSuggestion})
                            </button>
                          ) : (
                            <span className="text-muted-foreground">Not set</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal: Mark Paper Ordered */}
      {orderingRow && (
        <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card w-full max-w-md rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-border bg-indigo-50/70 dark:bg-indigo-950/30 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-foreground flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-indigo-600" />
                  Mark Paper Ordered (Mill)
                </h3>
                <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 mt-0.5">
                  {orderingRow.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrderingRow(null)}
                className="p-1.5 rounded-full hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitMillOrder} className="p-4 space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-secondary/50 border border-border text-[11px] space-y-0.5">
                <div>
                  Free Stock: <strong>{Math.round(orderingRow.freeStock)} {orderingRow.unit}</strong> • Open PO Need:{' '}
                  <strong>{Math.round(orderingRow.openPoNetNeed)} {orderingRow.unit}</strong>
                </div>
                <div>
                  Projected Bal: <strong>{Math.round(orderingRow.projectedBalance)} {orderingRow.unit}</strong> • ROL:{' '}
                  <strong>{orderingRow.reorderLevel} {orderingRow.unit}</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Order Qty ({orderingRow.unit}) *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={orderForm.orderedQty}
                    onChange={(e) => setOrderForm({ ...orderForm, orderedQty: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Mill / Supplier Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Khatema / Sidharth"
                    value={orderForm.millName}
                    onChange={(e) => setOrderForm({ ...orderForm, millName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Order Date *</label>
                  <input
                    type="date"
                    required
                    value={orderForm.orderDate}
                    onChange={(e) => setOrderForm({ ...orderForm, orderDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Expected Delivery *</label>
                  <input
                    type="date"
                    required
                    value={orderForm.expectedDate}
                    onChange={(e) => setOrderForm({ ...orderForm, expectedDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1">PO / Ref / Remarks (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Mill PO #105 — urgent 7-day delivery"
                  value={orderForm.remarks}
                  onChange={(e) => setOrderForm({ ...orderForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-input bg-background"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOrderingRow(null)}
                  className="px-4 py-2 rounded-lg border border-border font-bold hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPlacingOrder}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 cursor-pointer flex items-center gap-1.5"
                >
                  {isPlacingOrder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm Mill Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Custom / Any Size ROL */}
      {showCustomRolModal && (
        <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card w-full max-w-md rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-border bg-blue-50/70 dark:bg-blue-950/30 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-foreground flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-blue-600" />
                  Add Reorder Level for Any Paper Spec
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Set manual ROL on any size — even if not in top 60-day list
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomRolModal(false)}
                className="p-1.5 rounded-full hover:bg-muted text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomRol} className="p-4 space-y-3 text-xs">
              {analysis.rows.length > 0 && (
                <div>
                  <label className="block font-bold mb-1">Quick Pick from Existing Specs (Optional)</label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const picked = analysis.rows.find((r) => r.specKey === e.target.value);
                      if (!picked) return;
                      setCustomRuleForm((prev) => ({
                        ...prev,
                        paperType: picked.paperType,
                        reelSize: String(picked.reelSize),
                        bf: picked.bf === '-' ? '' : picked.bf,
                        gsm: String(picked.gsm),
                        reorderLevel:
                          picked.reorderLevel > 0
                            ? String(picked.reorderLevel)
                            : picked.tenDayAvgSuggestion > 0
                            ? String(picked.tenDayAvgSuggestion)
                            : prev.reorderLevel,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background font-semibold"
                  >
                    <option value="">-- Select existing spec or type manually below --</option>
                    {analysis.rows
                      .slice()
                      .sort((a, b) => a.label.localeCompare(b.label))
                      .map((r) => (
                        <option key={r.specKey} value={r.specKey}>
                          {r.label} (Free: {Math.round(r.freeStock)} {r.unit})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Paper Type *</label>
                  <select
                    value={customRuleForm.paperType}
                    onChange={(e) =>
                      setCustomRuleForm({ ...customRuleForm, paperType: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background font-bold"
                  >
                    <option value="VK">VK (Virgin Kraft)</option>
                    <option value="SK">SK (Semi Kraft)</option>
                    <option value="DUPLEX">DUPLEX</option>
                    <option value="HWC">HWC</option>
                    <option value="HDPE">HDPE (Mtr)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold mb-1">Reel Size (Inch) *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    required
                    placeholder="e.g. 30"
                    value={customRuleForm.reelSize}
                    onChange={(e) =>
                      setCustomRuleForm({ ...customRuleForm, reelSize: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-input bg-background font-bold"
                  />
                </div>
              </div>

              {customRuleForm.paperType !== 'HDPE' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">BF *</label>
                    <input
                      type="text"
                      placeholder="e.g. 22"
                      value={customRuleForm.bf}
                      onChange={(e) =>
                        setCustomRuleForm({ ...customRuleForm, bf: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-input bg-background font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">GSM *</label>
                    <input
                      type="number"
                      min="40"
                      required
                      placeholder="e.g. 180"
                      value={customRuleForm.gsm}
                      onChange={(e) =>
                        setCustomRuleForm({ ...customRuleForm, gsm: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-input bg-background font-bold"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold mb-1">
                  Reorder Level ({customRuleForm.paperType === 'HDPE' ? 'Mtr' : 'Kg'}) *
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  placeholder={customRuleForm.paperType === 'HDPE' ? 'e.g. 2500' : 'e.g. 2000'}
                  value={customRuleForm.reorderLevel}
                  onChange={(e) =>
                    setCustomRuleForm({ ...customRuleForm, reorderLevel: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-input bg-background font-black text-blue-700"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomRolModal(false)}
                  className="px-4 py-2 rounded-lg border border-border font-bold hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCustomRule}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 cursor-pointer flex items-center gap-1.5"
                >
                  {isSavingCustomRule && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Reorder Level
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Paper Spec Full Details (Opened on Row Click) */}
      {selectedDetailRow && (
        <div
          className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={() => setSelectedDetailSpecKey(null)}
        >
          <div
            className="bg-card w-full max-w-4xl max-h-[90vh] rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-border bg-indigo-50/70 dark:bg-indigo-950/30 flex items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-foreground">{selectedDetailRow.label}</h3>
                  {selectedDetailRow.status === 'CRITICAL' && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-red-600 text-white">
                      🚨 CRITICAL
                    </span>
                  )}
                  {selectedDetailRow.status === 'ORDERED' && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white">
                      🔵 ORDERED
                    </span>
                  )}
                  {selectedDetailRow.status === 'SAFE' && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                      🟢 SAFE
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {selectedDetailRow.reelCount} reel(s) in stock • {selectedDetailRow.txCountLastNDays} outward entries in last {analysisDays} days
                  {selectedDetailRow.alternatePlusOneStock > 0 && (
                    <span className="text-orange-600 font-semibold">
                      {' '}• +1&quot; Alt Stock: {Math.round(selectedDetailRow.alternatePlusOneStock).toLocaleString('en-IN')} {selectedDetailRow.unit}
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetailSpecKey(null)}
                className="p-1.5 rounded-full hover:bg-muted text-muted-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
              {/* Top Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
                  <div className="text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">Free Weight</div>
                  <div className="text-base font-black text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {Math.round(selectedDetailRow.freeStock).toLocaleString('en-IN')} {selectedDetailRow.unit}
                  </div>
                  <div className="text-[10px] text-muted-foreground flex items-center gap-1 flex-wrap mt-0.5">
                    <span>Phys: {Math.round(selectedDetailRow.physicalStock).toLocaleString('en-IN')} •</span>
                    {renderReservePill(selectedDetailRow, false)}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-800">
                  <div className="text-[10px] font-bold uppercase text-indigo-800 dark:text-indigo-300">
                    Consumed ({analysisDays}d)
                  </div>
                  <div className="text-base font-black text-indigo-700 dark:text-indigo-400 mt-0.5">
                    {Math.round(selectedDetailRow.consumedLastNDays).toLocaleString('en-IN')} {selectedDetailRow.unit}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    JC: {Math.round(selectedDetailRow.jobConsumedLastNDays).toLocaleString('en-IN')} • Avg: {selectedDetailRow.dailyAvgConsumption}/d
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
                  <div className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                    Direct / Manual ({analysisDays}d)
                  </div>
                  <div className="text-base font-black text-amber-700 dark:text-amber-400 mt-0.5">
                    {Math.round(selectedDetailRow.directOutwardLastNDays).toLocaleString('en-IN')} {selectedDetailRow.unit}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {selectedDetailRow.directOutwardCountLastNDays} manual entr{selectedDetailRow.directOutwardCountLastNDays === 1 ? 'y' : 'ies'}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-secondary/40 border border-border">
                  <div className="text-[10px] font-bold uppercase text-muted-foreground">Open PO Net Need</div>
                  <div className="text-base font-black text-foreground mt-0.5">
                    {Math.round(selectedDetailRow.openPoNetNeed).toLocaleString('en-IN')} {selectedDetailRow.unit}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {selectedDetailRow.openPoCount} Open POs • FG: {selectedDetailRow.totalItemFreeFgBoxes.toLocaleString('en-IN')}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-secondary/40 border border-border">
                  <div className="text-[10px] font-bold uppercase text-muted-foreground">Projected Bal</div>
                  <div
                    className={cn(
                      'text-base font-black mt-0.5',
                      selectedDetailRow.projectedBalance < 0
                        ? 'text-red-600'
                        : selectedDetailRow.reorderLevel > 0 && selectedDetailRow.projectedBalance <= selectedDetailRow.reorderLevel
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    )}
                  >
                    {Math.round(selectedDetailRow.projectedBalance).toLocaleString('en-IN')} {selectedDetailRow.unit}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {selectedDetailRow.orderedInTransitQty > 0
                      ? `With Order: ${Math.round(selectedDetailRow.projectedBalanceWithOrders).toLocaleString('en-IN')}`
                      : `10d Ref: ${selectedDetailRow.tenDayAvgSuggestion.toLocaleString('en-IN')} ${selectedDetailRow.unit}`}
                  </div>
                </div>
              </div>

              {/* Inline ROL + Mill Order Quick Action */}
              <div className="p-3 rounded-xl bg-secondary/30 border border-border flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-foreground">Manual ROL ({selectedDetailRow.unit}):</span>
                  <input
                    type="number"
                    min={0}
                    placeholder={
                      selectedDetailRow.tenDayAvgSuggestion > 0
                        ? String(selectedDetailRow.tenDayAvgSuggestion)
                        : 'ROL'
                    }
                    value={
                      rolDrafts[selectedDetailRow.specKey] ??
                      (selectedDetailRow.reorderLevel > 0 ? String(selectedDetailRow.reorderLevel) : '')
                    }
                    onChange={(e) =>
                      setRolDrafts((prev) => ({
                        ...prev,
                        [selectedDetailRow.specKey]: e.target.value,
                      }))
                    }
                    className="w-24 px-2.5 py-1 text-xs font-bold text-right rounded border border-input bg-background"
                  />
                  <button
                    type="button"
                    disabled={savingSpecKey === selectedDetailRow.specKey}
                    onClick={() => handleSaveInlineRol(selectedDetailRow)}
                    className="px-3 py-1 text-xs font-bold rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                  >
                    {savingSpecKey === selectedDetailRow.specKey
                      ? 'Saving...'
                      : selectedDetailRow.reorderLevel > 0
                      ? 'Update ROL'
                      : 'Set ROL'}
                  </button>
                  {selectedDetailRow.reorderLevel > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700">
                      Active: {selectedDetailRow.reorderLevel.toLocaleString('en-IN')} {selectedDetailRow.unit}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenOrderModal(selectedDetailRow)}
                  className="px-3 py-1.5 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  Mark Paper Ordered
                  {selectedDetailRow.netSuggestedOrderQty > 0 &&
                    ` (${selectedDetailRow.netSuggestedOrderQty.toLocaleString('en-IN')} ${selectedDetailRow.unit})`}
                </button>
              </div>

              {/* Active Mill Orders */}
              {selectedDetailRow.activeMillOrders.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-black uppercase text-blue-700 dark:text-blue-300">
                    Active Mill Orders In-Transit ({selectedDetailRow.activeMillOrders.length})
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectedDetailRow.activeMillOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/70 dark:bg-blue-950/30 dark:border-blue-800 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-blue-900 dark:text-blue-200">
                            {ord.orderedQty.toLocaleString('en-IN')} {ord.unit} • {ord.millName}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Order: {ord.orderDate} • Exp: {ord.expectedDate || '-'}
                            {ord.remarks ? ` • ${ord.remarks}` : ''}
                          </div>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMillOrderAction(ord, 'CANCELLED')}
                            className="px-2 py-1 rounded bg-red-100 text-red-700 font-bold text-[10px] hover:bg-red-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Items Using This Spec */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-black uppercase text-foreground">
                  Items Using This Spec ({selectedDetailRow.items.length})
                </h4>
                {selectedDetailRow.items.length === 0 ? (
                  <div className="p-3 rounded-lg bg-secondary/30 text-muted-foreground italic">
                    No linked items or outward entries in this window.
                  </div>
                ) : (
                  <div className="border border-border rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-secondary/60 text-[10px] uppercase font-bold text-muted-foreground border-b border-border">
                        <tr>
                          <th className="px-3 py-2">Item / Source</th>
                          <th className="px-3 py-2 text-right">Consumed ({analysisDays}d)</th>
                          <th className="px-3 py-2 text-right">Open PO (Boxes)</th>
                          <th className="px-3 py-2 text-right">Free FG</th>
                          <th className="px-3 py-2 text-right">Net To Make</th>
                          <th className="px-3 py-2 text-right">Paper Need</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {selectedDetailRow.items.map((it, idx) => (
                          <tr
                            key={idx}
                            className={cn(
                              it.productName === 'Direct / Manual Outward' &&
                                'bg-amber-50/70 dark:bg-amber-950/20'
                            )}
                          >
                            <td className="px-3 py-2">
                              <div className="font-bold text-foreground">{it.productName}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {it.customerName || (it.productName === 'Direct / Manual Outward' ? 'Outward without Job Card' : '')}
                                {it.poNumbers.length > 0 && ` • PO: ${it.poNumbers.join(', ')}`}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-indigo-700 dark:text-indigo-400">
                              {it.consumedQty > 0
                                ? `${Math.round(it.consumedQty).toLocaleString('en-IN')} ${selectedDetailRow.unit}`
                                : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold">
                              {it.openPoQty > 0 ? it.openPoQty.toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-blue-600">
                              {it.freeFgQty > 0 ? it.freeFgQty.toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold">
                              {it.netToMakeQty > 0 ? it.netToMakeQty.toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-bold">
                              {it.paperNeedQty > 0
                                ? `${Math.round(it.paperNeedQty).toLocaleString('en-IN')} ${selectedDetailRow.unit}`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Reserved by Active Job Cards + Other BF/GSM in Same Size */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-black uppercase text-amber-800 dark:text-amber-300">
                      Reserved by Active Job Cards ({selectedDetailRow.reservedByJobs.length})
                    </h4>
                    {(selectedDetailRow.reservedStock > 0 || selectedDetailRow.reservedReels.length > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedReserveSpecKey(selectedDetailRow.specKey);
                          setSelectedDetailSpecKey(null);
                        }}
                        className="text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                      >
                        View Reel-by-Reel Reserve →
                      </button>
                    )}
                  </div>
                  {selectedDetailRow.reservedByJobs.length > 0 ? (
                    <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 space-y-1.5">
                      {selectedDetailRow.reservedByJobs.map((jc) => (
                        <div
                          key={jc.jobCardId}
                          className="flex items-start justify-between gap-2 text-[11px] border-b border-amber-200/60 last:border-0 pb-1.5 last:pb-0"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-amber-900 dark:text-amber-200">
                              🔒 JC #{jc.jobCardNo}
                            </span>
                            <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0 rounded bg-amber-200/70 text-amber-900">
                              {jc.status}
                            </span>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {jc.productName} {jc.customerName ? `(${jc.customerName})` : ''}
                            </div>
                            {jc.reels.length > 0 && (
                              <div className="text-[10px] text-amber-900/80 dark:text-amber-200/80 mt-0.5 flex flex-wrap gap-1">
                                {jc.reels.map((r, ri) => (
                                  <span
                                    key={ri}
                                    className="px-1.5 py-0 rounded bg-white/80 dark:bg-amber-950/50 border border-amber-300/70 font-mono text-[9px]"
                                  >
                                    Reel #{r.reelNumber}: {r.reservedQty} {selectedDetailRow.unit}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <span className="font-black text-amber-800 dark:text-amber-300 shrink-0">
                            {Math.round(jc.reservedQty).toLocaleString('en-IN')} {selectedDetailRow.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : selectedDetailRow.reservedStock > 0 ? (
                    <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      🔒 Reserved: {Math.round(selectedDetailRow.reservedStock).toLocaleString('en-IN')} {selectedDetailRow.unit} (Unlinked)
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-secondary/30 border border-border text-[11px] text-muted-foreground italic">
                      No active job card reservations on this spec.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300">
                    Other BF/GSM in {selectedDetailRow.reelSize}&quot; {selectedDetailRow.paperType} ({selectedDetailRow.relatedSameSizeSpecs.length})
                  </h4>
                  {selectedDetailRow.relatedSameSizeSpecs.length > 0 ? (
                    <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                      {selectedDetailRow.relatedSameSizeSpecs.map((rel) => (
                        <div
                          key={rel.specKey}
                          className="p-2 rounded-lg bg-background border border-border/70 text-[11px] space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2 font-bold">
                            <span>
                              {rel.bf !== '-' ? `${rel.bf} BF` : ''} • {rel.gsm} GSM
                            </span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Free: {Math.round(rel.freeStock).toLocaleString('en-IN')} {rel.unit}
                            </span>
                          </div>
                          {rel.reservedStock > 0 && (
                            <div className="text-[10px] text-amber-800 dark:text-amber-300 font-semibold">
                              {rel.reservedByJobs.length > 0 ? (
                                rel.reservedByJobs.map((jc) => (
                                  <div key={jc.jobCardId} className="flex items-center justify-between gap-1">
                                    <span>🔒 JC #{jc.jobCardNo} ({jc.productName})</span>
                                    <span className="font-black">
                                      {Math.round(jc.reservedQty)} {rel.unit}
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <span>🔒 Res: {Math.round(rel.reservedStock)} {rel.unit}</span>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-secondary/30 border border-border text-[11px] text-muted-foreground italic">
                      No other BF/GSM stock available in {selectedDetailRow.reelSize}&quot; {selectedDetailRow.paperType}.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reserved Reels & Job Cards Breakdown (Opened on Clicking Res:) */}
      {selectedReserveRow && (
        <div
          className="fixed inset-0 z-[125] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={() => setSelectedReserveSpecKey(null)}
        >
          <div
            className="bg-card w-full max-w-3xl max-h-[88vh] rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-border bg-amber-50/80 dark:bg-amber-950/30 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-black text-foreground flex items-center gap-2">
                  <span>🔒 Reserved Stock Breakdown — {selectedReserveRow.label}</span>
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Physical: <b>{Math.round(selectedReserveRow.physicalStock).toLocaleString('en-IN')} {selectedReserveRow.unit}</b>
                  {' • '}Reserved:{' '}
                  <b className="text-amber-700 dark:text-amber-300">
                    {Math.round(selectedReserveRow.reservedStock).toLocaleString('en-IN')} {selectedReserveRow.unit}
                  </b>
                  {' • '}Free:{' '}
                  <b className="text-emerald-700 dark:text-emerald-400">
                    {Math.round(selectedReserveRow.freeStock).toLocaleString('en-IN')} {selectedReserveRow.unit}
                  </b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReserveSpecKey(null)}
                className="p-1.5 rounded-full hover:bg-muted text-muted-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
              {/* 1. Job Card-wise Reserve Breakdown */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-black uppercase text-amber-800 dark:text-amber-300">
                  Job Cards Holding Reserve ({selectedReserveRow.reservedByJobs.length})
                </h4>
                {selectedReserveRow.reservedByJobs.length === 0 ? (
                  <div className="p-3 rounded-xl bg-secondary/30 border border-border text-muted-foreground italic">
                    No active Job Card (PENDING / IN_PROCESS) allocation found for this spec.
                    {selectedReserveRow.reservedStock > 0 && ' Check the Reel-by-Reel table below for direct/unlinked reel flags.'}
                  </div>
                ) : (
                  <div className="border border-amber-200 dark:border-amber-800 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-amber-50/90 dark:bg-amber-950/40 text-[10px] uppercase font-bold text-amber-900 dark:text-amber-200 border-b border-amber-200 dark:border-amber-800">
                        <tr>
                          <th className="px-3 py-2">Job Card No.</th>
                          <th className="px-3 py-2">Job / Item &amp; Customer</th>
                          <th className="px-3 py-2">Allocated Reels &amp; Layer</th>
                          <th className="px-3 py-2 text-right">Reserved Wt.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {selectedReserveRow.reservedByJobs.map((jc) => (
                          <tr key={jc.jobCardId} className="hover:bg-amber-50/30">
                            <td className="px-3 py-2 whitespace-nowrap align-top">
                              <div className="font-mono font-black text-amber-900 dark:text-amber-200">
                                🔒 JC #{jc.jobCardNo}
                              </div>
                              <div className="text-[10px] text-muted-foreground mt-0.5">
                                <span className="px-1.5 py-0 rounded bg-amber-100 text-amber-900 font-bold text-[9px]">
                                  {jc.status}
                                </span>
                                {jc.targetDate && <span className="ml-1">{jc.targetDate}</span>}
                              </div>
                            </td>
                            <td className="px-3 py-2 align-top">
                              <div className="font-bold text-foreground">{jc.productName}</div>
                              {jc.customerName && (
                                <div className="text-[10px] text-muted-foreground">{jc.customerName}</div>
                              )}
                            </td>
                            <td className="px-3 py-2 align-top">
                              <div className="flex flex-wrap gap-1">
                                {jc.reels.map((r, idx) => (
                                  <span
                                    key={idx}
                                    className="px-1.5 py-0.5 rounded bg-secondary/70 border border-border text-[10px] font-mono"
                                  >
                                    <b>Reel #{r.reelNumber}</b>
                                    {r.layerName ? ` (${r.layerName})` : ''}:{' '}
                                    <b>{r.reservedQty.toLocaleString('en-IN')} {selectedReserveRow.unit}</b>
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-black text-amber-800 dark:text-amber-300 whitespace-nowrap align-top">
                              {Math.round(jc.reservedQty).toLocaleString('en-IN')} {selectedReserveRow.unit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 2. Reel-by-Reel Reserve Breakdown */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-black uppercase text-foreground">
                  Reserved Reels in Inventory ({selectedReserveRow.reservedReels.length})
                </h4>
                {selectedReserveRow.reservedReels.length === 0 ? (
                  <div className="p-3 rounded-xl bg-secondary/30 border border-border text-muted-foreground italic">
                    No physical reels currently marked with active reserved weight on this spec.
                  </div>
                ) : (
                  <div className="border border-border rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-secondary/60 text-[10px] uppercase font-bold text-muted-foreground border-b border-border">
                        <tr>
                          <th className="px-3 py-2">Reel No.</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                          <th className="px-3 py-2 text-right">Reserved</th>
                          <th className="px-3 py-2 text-right">Free</th>
                          <th className="px-3 py-2">Reserved For (Job &amp; JC No.)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {selectedReserveRow.reservedReels.map((reel, idx) => {
                          const linkedJcs = selectedReserveRow.reservedByJobs.filter((jc) =>
                            jc.reels.some(
                              (jr) =>
                                (reel.reelId && jr.reelId === reel.reelId) ||
                                jr.reelNumber === reel.reelNumber
                            )
                          );
                          return (
                            <tr key={reel.reelId || `${reel.reelNumber}-${idx}`} className="hover:bg-muted/30">
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="font-mono font-bold text-foreground">#{reel.reelNumber}</div>
                                {reel.supplierName && (
                                  <div className="text-[10px] text-muted-foreground">{reel.supplierName}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                                {Math.round(reel.currentBalance).toLocaleString('en-IN')} {selectedReserveRow.unit}
                              </td>
                              <td className="px-3 py-2 text-right font-black text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                {Math.round(reel.activeReservedWeight).toLocaleString('en-IN')} {selectedReserveRow.unit}
                              </td>
                              <td className="px-3 py-2 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                {Math.round(reel.freeWeight).toLocaleString('en-IN')} {selectedReserveRow.unit}
                              </td>
                              <td className="px-3 py-2">
                                {linkedJcs.length > 0 ? (
                                  <div className="space-y-0.5">
                                    {linkedJcs.map((jc) => {
                                      const reelWt = jc.reels
                                        .filter(
                                          (jr) =>
                                            (reel.reelId && jr.reelId === reel.reelId) ||
                                            jr.reelNumber === reel.reelNumber
                                        )
                                        .reduce((s, jr) => s + jr.reservedQty, 0);
                                      return (
                                        <div key={jc.jobCardId} className="text-[11px] leading-tight">
                                          <span className="font-mono font-bold text-amber-900 dark:text-amber-200">
                                            JC #{jc.jobCardNo}
                                          </span>
                                          {' — '}
                                          <span className="font-semibold text-foreground">{jc.productName}</span>
                                          {jc.customerName && (
                                            <span className="text-muted-foreground"> ({jc.customerName})</span>
                                          )}
                                          <span className="text-amber-700 font-bold ml-1">
                                            [{Math.round(reelWt)} {selectedReserveRow.unit}]
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : reel.reservedForJC ? (
                                  <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                                    JC Ref: {reel.reservedForJC}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground italic">Direct / Unlinked reservation</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 3. Other BF/GSM in Same Size having Reserve */}
              {selectedReserveRow.relatedSameSizeSpecs.some(
                (rel) => rel.reservedStock > 0 || rel.reservedByJobs.length > 0
              ) && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-black uppercase text-slate-700 dark:text-slate-300">
                    Reserved in Other BF/GSM of {selectedReserveRow.reelSize}&quot; {selectedReserveRow.paperType}
                  </h4>
                  <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                    {selectedReserveRow.relatedSameSizeSpecs
                      .filter((rel) => rel.reservedStock > 0 || rel.reservedByJobs.length > 0)
                      .map((rel) => (
                        <div
                          key={rel.specKey}
                          onClick={() => setSelectedReserveSpecKey(rel.specKey)}
                          className="p-2 rounded-lg bg-background border border-border/70 hover:border-amber-400 cursor-pointer flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold text-foreground">
                              {rel.bf !== '-' ? `${rel.bf} BF` : ''} • {rel.gsm} GSM
                            </div>
                            <div className="text-[10px] text-amber-800 dark:text-amber-300">
                              {rel.reservedByJobs.length > 0
                                ? rel.reservedByJobs
                                    .map((jc) => `JC #${jc.jobCardNo} (${jc.productName}: ${Math.round(jc.reservedQty)} ${rel.unit})`)
                                    .join(' • ')
                                : `Reserved: ${Math.round(rel.reservedStock)} ${rel.unit}`}
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-indigo-600 shrink-0">
                            Inspect →
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-border bg-secondary/20 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedDetailSpecKey(selectedReserveRow.specKey);
                  setSelectedReserveSpecKey(null);
                }}
                className="px-3 py-1.5 text-xs font-bold rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-50 cursor-pointer"
              >
                Open Full Spec Details
              </button>
              <button
                type="button"
                onClick={() => setSelectedReserveSpecKey(null)}
                className="px-4 py-1.5 text-xs font-bold rounded-lg bg-slate-800 text-white hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
