import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Flame,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getReels, getReelTransactionsInRange } from '../../lib/supabase/reelService';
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
  const [watchFilter, setWatchFilter] = useState<'ALL' | 'ALERTS' | 'ORDERED' | 'SAFE'>('ALL');
  const [paperTypeFilter, setPaperTypeFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Flexible Analysis Period (60d default, 30 / 60 / 90 / 180 / Custom)
  const [analysisDays, setAnalysisDays] = useState<number>(60);
  const [customDaysInput, setCustomDaysInput] = useState<string>('60');

  // Inline ROL edit state (per specKey)
  const [rolDrafts, setRolDrafts] = useState<Record<string, string>>({});
  const [savingSpecKey, setSavingSpecKey] = useState<string | null>(null);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [expandedItemsSpec, setExpandedItemsSpec] = useState<Record<string, boolean>>({});
  const [expandedReservedSpec, setExpandedReservedSpec] = useState<Record<string, boolean>>({});
  const [expandedRelatedSpec, setExpandedRelatedSpec] = useState<Record<string, boolean>>({});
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
    queryFn: () => getReelTransactionsInRange(startIso, endIso, ['OUTWARD']),
    staleTime: 1000 * 60 * 5,
  });

  const analysis = useMemo(() => {
    if (!reorderConfig) {
      return {
        rows: [] as SpecAnalysisRow[],
        summary: {
          configuredCount: 0,
          criticalCount: 0,
          reorderDueCount: 0,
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

  // Filtered Watchlist rows
  const watchlistRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analysis.rows
      .filter((row) => row.reorderLevel > 0 || row.activeMillOrders.length > 0)
      .filter((row) => {
        if (paperTypeFilter !== 'ALL' && row.paperType !== paperTypeFilter) return false;
        if (watchFilter === 'ALERTS' && row.status !== 'CRITICAL' && row.status !== 'REORDER') return false;
        if (watchFilter === 'ORDERED' && row.status !== 'ORDERED' && row.activeMillOrders.length === 0) return false;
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
          s === 'CRITICAL' ? 0 : s === 'REORDER' ? 1 : s === 'ORDERED' ? 2 : s === 'SAFE' ? 3 : 4;
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return a.projectedBalance - b.projectedBalance;
      });
  }, [analysis.rows, paperTypeFilter, watchFilter, searchQuery]);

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
    const raw = valueStr ?? rolDrafts[row.specKey] ?? String(row.reorderLevel || '');
    const numeric = Math.max(0, Math.round(Number(raw) || 0));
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
    const dueRows = analysis.rows.filter(
      (r) => r.reorderLevel > 0 && (r.status === 'CRITICAL' || r.status === 'REORDER')
    );
    if (dueRows.length === 0) {
      alert('No paper specs are currently due for reorder!');
      return;
    }
    const lines = [
      `*PACKWELL INDIA — PAPER REORDER LIST (${new Date().toLocaleDateString('en-IN')})*`,
      '',
      ...dueRows.map((r, i) => {
        const orderQty = r.netSuggestedOrderQty || r.reorderLevel;
        return `${i + 1}. *${r.label}* → Order: *${orderQty.toLocaleString('en-IN')} ${r.unit}* (Free: ${Math.round(r.freeStock)} | PO Need: ${Math.round(r.openPoNetNeed)} | Proj Bal: ${Math.round(r.projectedBalance)} | ROL: ${r.reorderLevel})`;
      }),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopiedWhatsApp(true);
      setTimeout(() => setCopiedWhatsApp(false), 3000);
    });
  };

  const applyCustomDays = () => {
    const d = Math.max(1, Math.min(365, Math.round(Number(customDaysInput) || 60)));
    setCustomDaysInput(String(d));
    setAnalysisDays(d);
  };

  const renderStockBreakdown = (row: SpecAnalysisRow, showProjected: boolean) => {
    const isResExpanded = !!expandedReservedSpec[row.specKey];
    const shownJobs = isResExpanded ? row.reservedByJobs : row.reservedByJobs.slice(0, 2);

    return (
      <div className="space-y-1 text-right">
        <div>
          <span className="font-black text-sm text-emerald-700 dark:text-emerald-400">
            Free: {Math.round(row.freeStock).toLocaleString('en-IN')} {row.unit}
          </span>
        </div>
        <div className="text-[10px] text-muted-foreground flex items-center justify-end gap-2">
          <span>
            Phys: <b className="text-foreground">{Math.round(row.physicalStock).toLocaleString('en-IN')}</b>
          </span>
          <span>•</span>
          <span>
            Res:{' '}
            <b className={row.reservedStock > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-foreground'}>
              {Math.round(row.reservedStock).toLocaleString('en-IN')}
            </b>
          </span>
        </div>

        {(row.reservedByJobs.length > 0 || row.reservedStock > 0) && (
          <div className="mt-1 p-1.5 rounded-md bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-left space-y-1 max-w-[235px] ml-auto">
            {row.reservedByJobs.length > 0 ? (
              <>
                {shownJobs.map((jc) => (
                  <div
                    key={jc.jobCardId}
                    className="text-[10px] leading-tight flex items-start justify-between gap-1.5"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-amber-900 dark:text-amber-200">
                        🔒 JC #{jc.jobCardNo}
                      </span>
                      <div className="text-[10px] text-muted-foreground truncate max-w-[145px]" title={jc.productName}>
                        {jc.productName}
                      </div>
                    </div>
                    <span className="font-black text-amber-800 dark:text-amber-300 shrink-0">
                      {Math.round(jc.reservedQty).toLocaleString('en-IN')} {row.unit}
                    </span>
                  </div>
                ))}
                {row.reservedByJobs.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedReservedSpec((prev) => ({
                        ...prev,
                        [row.specKey]: !prev[row.specKey],
                      }))
                    }
                    className="text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    {isResExpanded
                      ? 'Show less JCs'
                      : `+${row.reservedByJobs.length - 2} more reserved JCs`}
                  </button>
                )}
              </>
            ) : (
              <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                🔒 Reserved: {Math.round(row.reservedStock).toLocaleString('en-IN')} {row.unit} (Unlinked)
              </div>
            )}
          </div>
        )}

        {showProjected && (
          <div className="text-[10px] text-muted-foreground pt-0.5">
            Proj:{' '}
            <b className={row.projectedBalance < 0 ? 'text-red-600' : 'text-foreground'}>
              {Math.round(row.projectedBalance).toLocaleString('en-IN')} {row.unit}
            </b>
          </div>
        )}

        {row.relatedSameSizeSpecs.length > 0 && (
          <div className="mt-1.5 pt-1.5 border-t border-border/60 text-left space-y-1 max-w-[235px] ml-auto">
            <div className="text-[9px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-400">
              Other BF/GSM in {row.reelSize}&quot; {row.paperType}:
            </div>
            {(expandedRelatedSpec[row.specKey]
              ? row.relatedSameSizeSpecs
              : row.relatedSameSizeSpecs.slice(0, 2)
            ).map((rel) => (
              <div
                key={rel.specKey}
                className="p-1.5 rounded bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-[10px] space-y-0.5"
              >
                <div className="flex items-center justify-between gap-1.5 font-bold text-foreground">
                  <span>
                    {rel.bf !== '-' ? `${rel.bf} BF` : ''} • {rel.gsm} GSM
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Free: {Math.round(rel.freeStock)} {rel.unit}
                  </span>
                </div>
                {rel.reservedStock > 0 && (
                  <div className="text-amber-800 dark:text-amber-300 font-semibold">
                    {rel.reservedByJobs.length > 0 ? (
                      rel.reservedByJobs.map((jc) => (
                        <div key={jc.jobCardId} className="flex items-center justify-between gap-1">
                          <span className="truncate max-w-[145px]" title={`${jc.jobCardNo} - ${jc.productName}`}>
                            🔒 JC #{jc.jobCardNo} ({jc.productName})
                          </span>
                          <span className="font-black shrink-0">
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
            {row.relatedSameSizeSpecs.length > 2 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedRelatedSpec((prev) => ({
                    ...prev,
                    [row.specKey]: !prev[row.specKey],
                  }))
                }
                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
              >
                {expandedRelatedSpec[row.specKey]
                  ? 'Show less specs'
                  : `+${row.relatedSameSizeSpecs.length - 2} more BF/GSM`}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const isLoading = loadingReels || loadingPOs || loadingProducts || loadingFG || loadingJCs || loadingConfig;

  return (
    <div className="p-4 space-y-4">
      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-background border border-border rounded-xl p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-bold text-muted-foreground uppercase">
            <span>Configured Specs (ROL)</span>
            <Layers className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-2xl font-black text-foreground mt-1">{analysis.summary.configuredCount}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">High-runner & custom sizes watched</p>
        </div>

        <div
          onClick={() => {
            setSubView('WATCHLIST');
            setWatchFilter('ALERTS');
          }}
          className={cn(
            'border rounded-xl p-3.5 shadow-2xs cursor-pointer transition-all',
            analysis.summary.totalAlertCount > 0
              ? 'bg-red-50/70 dark:bg-red-950/20 border-red-300 dark:border-red-800 hover:border-red-500'
              : 'bg-background border-border'
          )}
        >
          <div className="flex items-center justify-between text-xs font-bold uppercase text-red-700 dark:text-red-400">
            <span>Reorder / Critical Due</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <p className="text-2xl font-black text-red-600 dark:text-red-400 mt-1">
            {analysis.summary.totalAlertCount}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {analysis.summary.criticalCount} Critical • {analysis.summary.reorderDueCount} At/Below ROL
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
          <p className="text-[11px] text-muted-foreground mt-0.5">7–10 day lead-time tracked specs</p>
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
          <p className="text-[11px] text-muted-foreground mt-0.5">Projected balance above ROL</p>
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
                {(['ALL', 'ALERTS', 'ORDERED', 'SAFE'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setWatchFilter(f)}
                    className={cn(
                      'px-2.5 py-1 rounded transition-colors cursor-pointer',
                      watchFilter === f
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {f === 'ALL'
                      ? 'All'
                      : f === 'ALERTS'
                      ? `Alerts (${analysis.summary.totalAlertCount})`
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

      {/* Formula Info Banner */}
      <div className="px-3.5 py-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Formula:</strong>{' '}
          <code>Net PO Need = (Open PO Qty − Regular Free FG) × Layer Weight − Active JC Allocated</code>
          {' → '}
          <code>Projected Balance = Free Reel Stock − Net PO Need</code>.
          Warning triggers when <strong>Projected Balance ≤ Manual ROL</strong>.
          Order Suggestion = <strong>Shortage + ROL + 7d Avg Buffer − In-Transit Orders</strong>.
        </span>
      </div>

      {isLoading ? (
        <div className="py-14 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Calculating FG netting, Open PO demand & Reel inventory...
        </div>
      ) : subView === 'WATCHLIST' ? (
        !hasConfiguredRules && watchlistRows.length === 0 ? (
          <div className="py-14 px-6 text-center bg-muted/20 border border-dashed border-border rounded-xl space-y-3">
            <Bell className="w-10 h-10 mx-auto text-amber-500 opacity-80" />
            <h3 className="text-base font-bold text-foreground">No Reorder Levels Configured Yet</h3>
            <p className="text-xs text-muted-foreground max-w-lg mx-auto">
              Switch to <strong>High-Runner Analyzer ({analysisDays}d)</strong> to inspect your top consumed paper sizes & items over the last 60/90/custom days and set Reorder Levels manually, or click <strong>Add Any Size ROL</strong> above.
            </p>
            <div className="flex justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSubView('ANALYZER')}
                className="px-4 py-2 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer flex items-center gap-1.5"
              >
                <TrendingUp className="w-4 h-4" />
                Open High-Runner Analyzer ({analysisDays}d)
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
          <div className="border border-border rounded-xl overflow-x-auto bg-background">
            <table className="w-full text-left text-xs">
              <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border">
                <tr>
                  <th className="px-3 py-2.5">Paper Spec</th>
                  <th className="px-3 py-2.5 text-right">Free Reel Stock</th>
                  <th className="px-3 py-2.5">Open POs & FG Netting</th>
                  <th className="px-3 py-2.5 text-right">Open PO Need</th>
                  <th className="px-3 py-2.5 text-right">Projected Bal</th>
                  <th className="px-3 py-2.5 text-right">Set ROL</th>
                  <th className="px-3 py-2.5">Status & Mill Orders</th>
                  <th className="px-3 py-2.5 text-right">Suggested Order</th>
                  <th className="px-3 py-2.5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {watchlistRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-muted-foreground">
                      No matching configured specs found for this filter.
                    </td>
                  </tr>
                ) : (
                  watchlistRows.map((row) => {
                    const draftVal = rolDrafts[row.specKey] ?? String(row.reorderLevel || '');
                    const isDirty =
                      rolDrafts[row.specKey] !== undefined &&
                      Number(rolDrafts[row.specKey]) !== row.reorderLevel;
                    const activeItems = row.items.filter((it) => it.openPoQty > 0 || it.freeFgQty > 0);
                    const isExpanded = !!expandedItemsSpec[row.specKey];
                    const shownItems = isExpanded ? activeItems : activeItems.slice(0, 2);

                    return (
                      <tr
                        key={row.specKey}
                        className={cn(
                          'hover:bg-muted/30 transition-colors align-top',
                          row.status === 'CRITICAL' && 'bg-red-500/[0.04]',
                          row.status === 'REORDER' && 'bg-amber-500/[0.05]',
                          row.status === 'ORDERED' && 'bg-blue-500/[0.03]'
                        )}
                      >
                        <td className="px-3 py-3 font-bold text-foreground whitespace-nowrap">
                          <div>{row.label}</div>
                          <div className="text-[10px] font-normal text-muted-foreground mt-0.5">
                            {row.reelCount} reel(s) • Reserved: {Math.round(row.reservedStock)} {row.unit}
                          </div>
                          {row.alternatePlusOneStock > 0 && (
                            <div className="text-[10px] font-semibold text-orange-600 mt-0.5">
                              +1&quot; Alt Stock: {Math.round(row.alternatePlusOneStock).toLocaleString('en-IN')} {row.unit}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          {renderStockBreakdown(row, false)}
                        </td>

                        <td className="px-3 py-3 min-w-[230px]">
                          {activeItems.length === 0 ? (
                            <span className="text-muted-foreground italic">No open POs</span>
                          ) : (
                            <div className="space-y-1">
                              {shownItems.map((it, idx) => (
                                <div key={idx} className="text-[11px] leading-tight">
                                  <span className="font-bold text-foreground">{it.productName}</span>
                                  {it.customerName && (
                                    <span className="text-muted-foreground"> ({it.customerName})</span>
                                  )}
                                  <div className="text-[10px] text-muted-foreground">
                                    PO: <strong>{it.openPoQty.toLocaleString('en-IN')}</strong>
                                    {' − '}FG: <strong className="text-blue-600">{it.freeFgQty.toLocaleString('en-IN')}</strong>
                                    {' = '}Net: <strong>{it.netToMakeQty.toLocaleString('en-IN')}</strong>
                                    {it.paperNeedQty > 0 && (
                                      <span> ({Math.round(it.paperNeedQty).toLocaleString('en-IN')} {row.unit})</span>
                                    )}
                                  </div>
                                </div>
                              ))}
                              {activeItems.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedItemsSpec((prev) => ({
                                      ...prev,
                                      [row.specKey]: !prev[row.specKey],
                                    }))
                                  }
                                  className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                                >
                                  {isExpanded ? 'Show less' : `+${activeItems.length - 2} more items`}
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <span className="font-bold text-foreground">
                            {Math.round(row.openPoNetNeed).toLocaleString('en-IN')} {row.unit}
                          </span>
                          <div className="text-[10px] text-muted-foreground">
                            {row.openPoCount} PO line{row.openPoCount === 1 ? '' : 's'}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <span
                            className={cn(
                              'font-black text-sm',
                              row.projectedBalance < 0
                                ? 'text-red-600'
                                : row.projectedBalance <= row.reorderLevel
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            )}
                          >
                            {Math.round(row.projectedBalance).toLocaleString('en-IN')} {row.unit}
                          </span>
                          {row.orderedInTransitQty > 0 && (
                            <div className="text-[10px] font-semibold text-blue-600">
                              With Order: {Math.round(row.projectedBalanceWithOrders).toLocaleString('en-IN')} {row.unit}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap">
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
                              className="w-20 px-2 py-1 text-xs font-bold text-right rounded border border-input bg-background"
                            />
                            {isDirty && (
                              <button
                                type="button"
                                disabled={savingSpecKey === row.specKey}
                                onClick={() => handleSaveInlineRol(row, draftVal)}
                                className="px-2 py-1 text-[10px] font-bold rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                              >
                                {savingSpecKey === row.specKey ? '...' : 'Save'}
                              </button>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">{row.unit}</div>
                        </td>

                        <td className="px-3 py-3 min-w-[175px]">
                          <div className="space-y-1.5">
                            {row.status === 'CRITICAL' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-red-600 text-white">
                                🔴 CRITICAL SHORT
                              </span>
                            )}
                            {row.status === 'REORDER' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white">
                                🟡 REORDER DUE
                              </span>
                            )}
                            {row.status === 'ORDERED' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white">
                                🔵 PAPER ORDERED
                              </span>
                            )}
                            {row.status === 'SAFE' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                🟢 SAFE
                              </span>
                            )}

                            {row.activeMillOrders.map((ord) => (
                              <div
                                key={ord.id}
                                className="p-1.5 rounded border border-blue-200 bg-blue-50/70 dark:bg-blue-950/30 dark:border-blue-800 text-[10px] space-y-1"
                              >
                                <div className="font-bold text-blue-900 dark:text-blue-200 flex items-center justify-between gap-1">
                                  <span>
                                    {ord.orderedQty.toLocaleString('en-IN')} {ord.unit} • {ord.millName}
                                  </span>
                                  {ord.expectedDate && ord.expectedDate < formatDateYmd(new Date()) && (
                                    <span className="text-red-600 font-black">OVERDUE</span>
                                  )}
                                </div>
                                <div className="text-muted-foreground flex items-center justify-between gap-1">
                                  <span>Exp: {ord.expectedDate || '-'}</span>
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleMillOrderAction(ord, 'RECEIVED')}
                                      className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer"
                                    >
                                      Recd
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMillOrderAction(ord, 'CANCELLED')}
                                      className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold hover:bg-red-200 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          {row.netSuggestedOrderQty > 0 ? (
                            <div>
                              <span className="font-black text-sm text-indigo-700 dark:text-indigo-400">
                                {row.netSuggestedOrderQty.toLocaleString('en-IN')} {row.unit}
                              </span>
                              <div className="text-[10px] text-muted-foreground leading-tight mt-0.5">
                                {row.shortageQty > 0
                                  ? `Short ${Math.round(row.shortageQty)} + ROL ${row.reorderLevel} + Buf ${row.autoBufferQty}`
                                  : `To ROL ${Math.round(row.deficitToRolQty)} + Buf ${row.autoBufferQty}`}
                                {row.orderedInTransitQty > 0 && ` − Ord ${row.orderedInTransitQty}`}
                              </div>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <div className="flex flex-col items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenOrderModal(row)}
                              className="px-2.5 py-1 text-[11px] font-bold rounded-md bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <ShoppingCart className="w-3 h-3" />
                              Mark Ordered
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRol(row)}
                              className="text-[10px] text-red-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Remove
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
        )
      ) : (
        /* HIGH-RUNNER CONSUMPTION ANALYZER */
        <div className="border border-border rounded-xl overflow-x-auto bg-background">
          <table className="w-full text-left text-xs">
            <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border">
              <tr>
                <th className="px-3 py-2.5 text-center w-10">#</th>
                <th className="px-3 py-2.5">Paper Spec</th>
                <th className="px-3 py-2.5 text-right">Consumed ({analysisDays}d)</th>
                <th className="px-3 py-2.5">Items Using This Spec (Consumed / Open PO / FG)</th>
                <th className="px-3 py-2.5 text-right">Open PO Need</th>
                <th className="px-3 py-2.5 text-right">Free Reel Stock</th>
                <th className="px-3 py-2.5 text-right">Set Manual ROL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loadingOutward ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                    Loading {analysisDays}-day consumption data...
                  </td>
                </tr>
              ) : analyzerRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    No paper consumption or open PO demand found for the selected {analysisDays}-day filter.
                  </td>
                </tr>
              ) : (
                analyzerRows.map((row, idx) => {
                  const draftVal =
                    rolDrafts[row.specKey] ??
                    (row.reorderLevel > 0 ? String(row.reorderLevel) : '');
                  const isExpanded = !!expandedItemsSpec[row.specKey];
                  const shownItems = isExpanded ? row.items : row.items.slice(0, 3);

                  return (
                    <tr
                      key={row.specKey}
                      className={cn(
                        'hover:bg-muted/30 transition-colors align-top',
                        row.reorderLevel > 0 && 'bg-blue-500/[0.02]'
                      )}
                    >
                      <td className="px-3 py-3 text-center font-bold text-muted-foreground">
                        {idx + 1}
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-bold text-foreground flex items-center gap-1.5">
                          {idx < 5 && row.consumedLastNDays > 0 && (
                            <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-orange-100 text-orange-800 border border-orange-300">
                              HOT
                            </span>
                          )}
                          <span>{row.label}</span>
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          {row.txCountLastNDays} outward entries in {analysisDays}d
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className="font-black text-sm text-indigo-700 dark:text-indigo-400">
                          {Math.round(row.consumedLastNDays).toLocaleString('en-IN')} {row.unit}
                        </span>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          Avg: <strong>{row.dailyAvgConsumption}</strong> {row.unit}/day
                        </div>
                        {row.tenDayAvgSuggestion > 0 && (
                          <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            10d Ref: {row.tenDayAvgSuggestion.toLocaleString('en-IN')} {row.unit}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 min-w-[270px]">
                        {row.items.length === 0 ? (
                          <span className="text-muted-foreground italic">No linked items</span>
                        ) : (
                          <div className="space-y-1">
                            {shownItems.map((it, i) => (
                              <div
                                key={i}
                                className="px-2 py-1 rounded bg-secondary/40 border border-border/60 text-[11px]"
                              >
                                <div className="font-bold text-foreground flex items-center justify-between gap-2">
                                  <span className="truncate max-w-[200px]" title={it.productName}>
                                    {it.productName}
                                  </span>
                                  {it.consumedQty > 0 && (
                                    <span className="text-indigo-700 dark:text-indigo-400 font-black shrink-0">
                                      Used: {Math.round(it.consumedQty).toLocaleString('en-IN')} {row.unit}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-muted-foreground flex flex-wrap gap-x-2">
                                  {it.customerName && <span>{it.customerName}</span>}
                                  <span>PO: <strong>{it.openPoQty.toLocaleString('en-IN')}</strong></span>
                                  <span>FG: <strong className="text-blue-600">{it.freeFgQty.toLocaleString('en-IN')}</strong></span>
                                  {it.netToMakeQty > 0 && (
                                    <span>Net: <strong>{it.netToMakeQty.toLocaleString('en-IN')}</strong></span>
                                  )}
                                </div>
                              </div>
                            ))}
                            {row.items.length > 3 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedItemsSpec((prev) => ({
                                    ...prev,
                                    [row.specKey]: !prev[row.specKey],
                                  }))
                                }
                                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                              >
                                {isExpanded ? 'Show fewer items' : `+${row.items.length - 3} more items`}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className="font-bold text-foreground">
                          {Math.round(row.openPoNetNeed).toLocaleString('en-IN')} {row.unit}
                        </span>
                        <div className="text-[10px] text-muted-foreground">
                          {row.openPoCount} Open POs • FG: {row.totalItemFreeFgBoxes.toLocaleString('en-IN')}
                        </div>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        {renderStockBreakdown(row, true)}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap">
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
                            className="w-24 px-2 py-1 text-xs font-bold text-right rounded border border-input bg-background"
                          />
                          <button
                            type="button"
                            disabled={savingSpecKey === row.specKey}
                            onClick={() => handleSaveInlineRol(row, draftVal)}
                            className="px-2.5 py-1 text-[11px] font-bold rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                          >
                            {savingSpecKey === row.specKey ? '...' : row.reorderLevel > 0 ? 'Update' : 'Set ROL'}
                          </button>
                        </div>
                        {row.reorderLevel > 0 ? (
                          <div className="text-[10px] font-bold text-emerald-700 mt-1">
                            Active ROL: {row.reorderLevel.toLocaleString('en-IN')} {row.unit}
                          </div>
                        ) : (
                          row.tenDayAvgSuggestion > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setRolDrafts((prev) => ({
                                  ...prev,
                                  [row.specKey]: String(row.tenDayAvgSuggestion),
                                }))
                              }
                              className="text-[10px] text-indigo-600 hover:underline mt-1 cursor-pointer"
                            >
                              Use 10d avg ({row.tenDayAvgSuggestion})
                            </button>
                          )
                        )}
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
    </div>
  );
}
