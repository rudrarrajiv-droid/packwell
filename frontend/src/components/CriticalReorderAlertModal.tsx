import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, ShoppingCart, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getReels, getLightweightOutwardTxnsInRange } from '../lib/supabase/reelService';
import { getReorderConfig, placeMillPaperOrder } from '../lib/supabase/reorderLevelService';
import { computeReorderAnalysis, type SpecAnalysisRow } from '../lib/reorderEngine';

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

/**
 * Global startup popup shown on every app open/refresh whenever any configured
 * reel spec is CRITICAL (Free Stock < Set ROL and no active mill order).
 * Only closes when the user explicitly clicks a Close button, or when all
 * critical specs are ordered/safe.
 */
export default function CriticalReorderAlertModal() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [manuallyClosed, setManuallyClosed] = useState(false);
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

  const { data: reorderConfig } = useQuery({
    queryKey: ['reelReorderConfig'],
    queryFn: getReorderConfig,
    enabled: Boolean(user),
    staleTime: 30000,
  });

  const hasConfiguredRules = Boolean(
    reorderConfig && Object.keys(reorderConfig.rules || {}).length > 0
  );

  const { data: reels = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
    enabled: Boolean(user) && hasConfiguredRules,
    staleTime: 30000,
  });

  const { startIso, endIso } = useMemo(() => {
    const end = new Date();
    end.setDate(end.getDate() + 1);
    const start = new Date();
    start.setDate(start.getDate() - 30);
    return {
      startIso: formatDateYmd(start),
      endIso: formatDateYmd(end),
    };
  }, []);

  // Step 1: Check CRITICAL status from reels + ROL config first (0 outward egress when nothing is critical)
  const hasAnyCritical = useMemo(() => {
    if (!user || !hasConfiguredRules || !reorderConfig || reels.length === 0) return false;
    return (
      computeReorderAnalysis({
        reels,
        purchaseOrders: [],
        products: [],
        finishGoods: [],
        jobCards: [],
        reorderConfig,
        outwardTransactions: [],
        analysisDays: 30,
      }).summary.criticalCount > 0
    );
  }, [user, hasConfiguredRules, reorderConfig, reels]);

  // Step 2: Fetch lightweight 30d outward (no raw_data) ONLY when >= 1 critical size exists
  const { data: outwardTxs = [] } = useQuery({
    queryKey: ['reelOutwardWindow', 30, startIso, endIso],
    queryFn: () => getLightweightOutwardTxnsInRange(startIso, endIso),
    enabled: Boolean(user) && hasConfiguredRules && hasAnyCritical,
    staleTime: 1000 * 60 * 5,
  });

  const criticalRows = useMemo(() => {
    if (!user || !hasConfiguredRules || !reorderConfig || reels.length === 0) {
      return [] as SpecAnalysisRow[];
    }
    const analysis = computeReorderAnalysis({
      reels,
      purchaseOrders: [],
      products: [],
      finishGoods: [],
      jobCards: [],
      reorderConfig,
      outwardTransactions: outwardTxs,
      analysisDays: 30,
    });
    return analysis.rows
      .filter((r) => r.reorderLevel > 0 && r.status === 'CRITICAL')
      .sort((a, b) => b.shortageQty - a.shortageQty);
  }, [user, hasConfiguredRules, reorderConfig, reels, outwardTxs]);

  if (!user || manuallyClosed || criticalRows.length === 0) {
    return null;
  }

  const handleOpenOrder = (row: SpecAnalysisRow) => {
    const today = formatDateYmd(new Date());
    const suggested =
      row.netSuggestedOrderQty > 0
        ? row.netSuggestedOrderQty
        : row.tenDayAvgSuggestion > 0
        ? row.tenDayAvgSuggestion
        : row.reorderLevel;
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

  const handleSubmitOrder = async (e: React.FormEvent) => {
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
      alert(err?.message || 'Failed to place mill order');
    } finally {
      setIsPlacingOrder(false);
    }
  };

  const handleOpenReorderSheet = () => {
    setManuallyClosed(true);
    navigate('/inventory?tab=REORDER_WATCH');
  };

  return (
    <div
      id="critical-reorder-modal"
      className="fixed inset-0 z-[200] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 print:hidden"
    >
      <style>{`
        #critical-reorder-modal .cram-header-title { color: #ffffff !important; }
        #critical-reorder-modal .cram-header-sub { color: #fee2e2 !important; }
        #critical-reorder-modal .cram-white-pill,
        #critical-reorder-modal .cram-white-pill * { color: #b91c1c !important; }
        #critical-reorder-modal .cram-btn-white-red,
        #critical-reorder-modal .cram-btn-white-red * { background-color: #ffffff !important; color: #b91c1c !important; }
        #critical-reorder-modal .cram-btn-red,
        #critical-reorder-modal .cram-btn-red * { background-color: #dc2626 !important; color: #ffffff !important; }
        #critical-reorder-modal .cram-btn-red:hover { background-color: #b91c1c !important; }
        #critical-reorder-modal .cram-btn-indigo,
        #critical-reorder-modal .cram-btn-indigo * { background-color: #4f46e5 !important; color: #ffffff !important; }
        #critical-reorder-modal .cram-btn-indigo:hover { background-color: #4338ca !important; }
        #critical-reorder-modal .cram-btn-dark,
        #critical-reorder-modal .cram-btn-dark * { background-color: #0f172a !important; color: #ffffff !important; }
        #critical-reorder-modal .cram-btn-dark:hover { background-color: #1e293b !important; }
        #critical-reorder-modal .cram-btn-outline,
        #critical-reorder-modal .cram-btn-outline * { background-color: #f8fafc !important; color: #0f172a !important; }
      `}</style>
      <div className="bg-white dark:bg-card w-full max-w-5xl max-h-[90vh] rounded-2xl border-4 border-red-600 shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Urgent Red + White Header */}
        <div className="bg-red-600 text-white px-5 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="cram-white-pill p-2.5 rounded-xl bg-white text-red-600 shrink-0 shadow-sm">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="cram-header-title text-lg sm:text-xl font-black tracking-tight uppercase">
                  Critical Reel Stock Alert — Please Reorder Most Urgent
                </h2>
                <span className="cram-white-pill px-2.5 py-0.5 rounded-full text-xs font-black bg-white text-red-700 shadow-xs">
                  {criticalRows.length} Size{criticalRows.length === 1 ? '' : 's'} Critical
                </span>
              </div>
              <p className="cram-header-sub text-xs sm:text-sm text-red-100 font-semibold mt-1">
                In reel size(s) ka Free Stock aapke set Reorder Level (ROL) se kam ho chuka hai. Kripya turant Mill Order lagayein (order lagte hi ye list se automatic hat jayega).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setManuallyClosed(true)}
            className="cram-btn-white-red px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 text-xs font-black flex items-center gap-1 shrink-0 shadow cursor-pointer"
            title="Close popup manually"
          >
            <X className="w-4 h-4" />
            Close
          </button>
        </div>

        {/* Critical Sizes List (1 to 20+ scrollable) */}
        <div className="flex-1 overflow-auto p-4 bg-red-50/40 dark:bg-red-950/10">
          <div className="border-2 border-red-300 rounded-xl overflow-x-auto bg-white dark:bg-card shadow-xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-red-600 text-white uppercase font-black text-[10px] tracking-wider sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2.5 text-center w-10">#</th>
                  <th className="px-3 py-2.5">Paper Spec (Size / BF / GSM)</th>
                  <th className="px-3 py-2.5 text-right">Free Stock</th>
                  <th className="px-3 py-2.5 text-right">Set ROL</th>
                  <th className="px-3 py-2.5 text-right">Shortage</th>
                  <th className="px-3 py-2.5 text-right">Suggested Order</th>
                  <th className="px-3 py-2.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-200 dark:divide-red-900/40">
                {criticalRows.map((row, idx) => (
                  <tr key={row.specKey} className="bg-white dark:bg-card hover:bg-red-50/80 dark:hover:bg-red-950/20">
                    <td className="px-3 py-2.5 text-center font-black text-red-700">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-black text-sm text-red-800 dark:text-red-300 flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-black">
                          CRITICAL
                        </span>
                        <span>{row.label}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {row.reelCount} reel(s) • 30d used: {Math.round(row.consumedLastNDays).toLocaleString('en-IN')} {row.unit}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-black text-sm text-red-700">
                        {Math.round(row.freeStock).toLocaleString('en-IN')} {row.unit}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Phys: {Math.round(row.physicalStock).toLocaleString('en-IN')} • Res: {Math.round(row.reservedStock).toLocaleString('en-IN')}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-black text-foreground whitespace-nowrap">
                      {row.reorderLevel.toLocaleString('en-IN')} {row.unit}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-red-600 text-white font-black">
                        -{Math.round(row.shortageQty).toLocaleString('en-IN')} {row.unit}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="font-black text-indigo-700 dark:text-indigo-400">
                        {row.netSuggestedOrderQty.toLocaleString('en-IN')} {row.unit}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Short {Math.round(row.shortageQty)} + 7d Buf {row.autoBufferQty}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleOpenOrder(row)}
                        className="cram-btn-red px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-black text-xs inline-flex items-center gap-1.5 shadow cursor-pointer"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        Order Now
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white dark:bg-card border-t border-red-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-xs font-semibold text-muted-foreground">
            Ye popup tab tak screen par rahega jab tak aap manual <strong className="text-foreground">Close</strong> button na dabayein.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenReorderSheet}
              className="cram-btn-indigo px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 shadow cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Reorder &amp; High-Runner Sheet
            </button>
            <button
              type="button"
              onClick={() => setManuallyClosed(true)}
              className="cram-btn-dark px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 shadow cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Close
            </button>
          </div>
        </div>
      </div>

      {/* Inline Quick Mill Order Modal inside Alert Popup */}
      {orderingRow && (
        <div className="fixed inset-0 z-[210] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card w-full max-w-md rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-border bg-red-600 text-white flex items-center justify-between">
              <div>
                <h3 className="cram-header-title text-base font-black flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4" />
                  Place Urgent Mill Order
                </h3>
                <p className="cram-header-sub text-xs font-bold text-red-100 mt-0.5">{orderingRow.label}</p>
              </div>
              <button
                type="button"
                onClick={() => setOrderingRow(null)}
                className="cram-btn-white-red p-1.5 rounded-full bg-white hover:bg-red-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitOrder} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-foreground block mb-1">Order Qty ({orderingRow.unit}) *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={orderForm.orderedQty}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderedQty: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-foreground block mb-1">Mill / Supplier Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Supersonic / Kraft"
                    value={orderForm.millName}
                    onChange={(e) => setOrderForm((f) => ({ ...f, millName: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-foreground block mb-1">Order Date</label>
                  <input
                    type="date"
                    value={orderForm.orderDate}
                    onChange={(e) => setOrderForm((f) => ({ ...f, orderDate: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background"
                  />
                </div>
                <div>
                  <label className="font-bold text-foreground block mb-1">Expected Delivery Date</label>
                  <input
                    type="date"
                    value={orderForm.expectedDate}
                    onChange={(e) => setOrderForm((f) => ({ ...f, expectedDate: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-foreground block mb-1">Reference / Mill PO No</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={orderForm.referenceNo}
                    onChange={(e) => setOrderForm((f) => ({ ...f, referenceNo: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background"
                  />
                </div>
                <div>
                  <label className="font-bold text-foreground block mb-1">Remarks</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={orderForm.remarks}
                    onChange={(e) => setOrderForm((f) => ({ ...f, remarks: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-input bg-background"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOrderingRow(null)}
                  className="cram-btn-outline px-4 py-2 rounded-lg border border-border font-bold hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPlacingOrder}
                  className="cram-btn-red px-4 py-2 rounded-lg bg-red-600 text-white font-black hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {isPlacingOrder ? 'Saving...' : 'Confirm Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
