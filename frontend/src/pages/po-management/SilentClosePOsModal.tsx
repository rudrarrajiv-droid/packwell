import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, CheckCircle2, CheckSquare, Loader2, Search, ShieldCheck, Square, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  getPurchaseOrderBalance,
  markPurchaseOrdersCompleted,
  silentArchivePurchaseOrders,
  type PurchaseOrder,
} from '../../lib/supabase/purchaseOrderService';

interface SilentClosePOsModalProps {
  purchaseOrders: PurchaseOrder[];
  onClose: () => void;
}

type DateFilterMode = 'ALL' | 'MONTH' | 'RANGE';
type SourceScopeMode = 'OPEN' | 'COMPLETED';

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (isNaN(d.getTime())) return ym;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export default function SilentClosePOsModal({
  purchaseOrders,
  onClose,
}: SilentClosePOsModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [sourceScope, setSourceScope] = useState<SourceScopeMode>('OPEN');
  const [dateMode, setDateMode] = useState<DateFilterMode>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [customerFilter, setCustomerFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [reason, setReason] = useState<string>('Dec 2026 PO Cleanup');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Filter POs by chosen scope: Pending/Open POs (default) OR Completed POs (for hiding old ones)
  const openPOs = useMemo(() => {
    return purchaseOrders
      .filter((po) => {
        const bal = getPurchaseOrderBalance(po);
        const isDone = po.status === 'CLOSED' || bal <= 0;
        return sourceScope === 'COMPLETED' ? isDone : !isDone;
      })
      .sort((a, b) => {
        const da = String(a.poDate || a.createdAt || '').slice(0, 10);
        const db = String(b.poDate || b.createdAt || '').slice(0, 10);
        return da.localeCompare(db);
      });
  }, [purchaseOrders, sourceScope]);

  const customersList = useMemo(() => {
    const names = new Set<string>();
    openPOs.forEach((p) => {
      if (p.customerName) names.add(p.customerName.trim());
    });
    return Array.from(names).sort();
  }, [openPOs]);

  const availableMonths = useMemo(() => {
    const counts = new Map<string, number>();
    openPOs.forEach((po) => {
      const ym = String(po.poDate || po.createdAt || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        counts.set(ym, (counts.get(ym) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ym, count]) => ({ ym, count, label: formatMonthLabel(ym) }));
  }, [openPOs]);

  const baseFilteredPOs = useMemo(() => {
    return openPOs.filter((po) => {
      const d = String(po.poDate || po.createdAt || '').slice(0, 10);
      if (dateMode === 'MONTH' && selectedMonth) {
        if (!d.startsWith(selectedMonth)) return false;
      } else if (dateMode === 'RANGE') {
        if (fromDate && d && d < fromDate) return false;
        if (toDate && d && d > toDate) return false;
      }
      if (customerFilter !== 'ALL' && (po.customerName || '').trim() !== customerFilter) {
        return false;
      }
      return true;
    });
  }, [openPOs, dateMode, selectedMonth, fromDate, toDate, customerFilter]);

  const visiblePOs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return baseFilteredPOs;
    return baseFilteredPOs.filter((po) => {
      return (
        (po.poNo || '').toLowerCase().includes(q) ||
        (po.customerName || '').toLowerCase().includes(q) ||
        (po.productName || '').toLowerCase().includes(q)
      );
    });
  }, [baseFilteredPOs, searchTerm]);

  // Always start completely UNCHECKED by default so hidden POs can never be closed accidentally
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set<string>());

  // Prune selections whenever Date or Customer filter changes so off-filter POs are never closed in background
  React.useEffect(() => {
    const allowed = new Set(baseFilteredPOs.map((po) => po.id).filter(Boolean) as string[]);
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (allowed.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [baseFilteredPOs]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      visiblePOs.forEach((po) => {
        if (po.id) next.add(po.id);
      });
      return next;
    });
  };

  const unselectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      visiblePOs.forEach((po) => {
        if (po.id) next.delete(po.id);
      });
      return next;
    });
  };

  const selectedSummary = useMemo(() => {
    let count = 0;
    let totalBal = 0;
    let totalVal = 0;
    const customerSet = new Set<string>();
    baseFilteredPOs.forEach((po) => {
      if (po.id && selectedIds.has(po.id)) {
        count++;
        const bal = getPurchaseOrderBalance(po);
        totalBal += bal;
        totalVal += bal * (Number(po.rate) || 0);
        if (po.customerName) customerSet.add(po.customerName.trim());
      }
    });
    return {
      count,
      totalBal: Math.round(totalBal),
      totalVal: Math.round(totalVal),
      customers: Array.from(customerSet),
    };
  }, [baseFilteredPOs, selectedIds]);

  const handleBulkAction = async (mode: 'COMPLETED' | 'ARCHIVE') => {
    const allowedIds = new Set(baseFilteredPOs.map((po) => po.id).filter(Boolean) as string[]);
    const ids = Array.from(selectedIds).filter((id) => allowedIds.has(id));
    if (ids.length === 0) {
      alert('Kripya kam se kam 1 PO select karein.');
      return;
    }
    const custPreview =
      selectedSummary.customers.length <= 3
        ? selectedSummary.customers.join(', ')
        : `${selectedSummary.customers.slice(0, 3).join(', ')} +${selectedSummary.customers.length - 3} more`;

    const isArchive = mode === 'ARCHIVE';
    const confirmMsg = isArchive
      ? `Confirm Silent Close & Hide?\n\n${ids.length} PO(s) (${selectedSummary.totalBal.toLocaleString('en-IN')} pcs, ₹${selectedSummary.totalVal.toLocaleString('en-IN')}) sab jagah se hide (archive) ho jayenge.\nCustomers: ${custPreview || '-'}\n\n• Running / Completed / Deleted tabs me kisi ko nahi dikhenge.\n• Finish Goods, P&L aur Job Costing par koi asar nahi padega.`
      : `Confirm Mark Completed?\n\n${ids.length} PO(s) (${selectedSummary.totalBal.toLocaleString('en-IN')} pcs, ₹${selectedSummary.totalVal.toLocaleString('en-IN')}) Completed mark ho jayenge.\nCustomers: ${custPreview || '-'}\n\n• Running se hatkar Completed tab me dikhenge aur clickable rahenge.\n• Finish Goods aur P&L par koi asar nahi padega.`;

    if (!window.confirm(confirmMsg)) return;

    try {
      setIsSubmitting(true);
      const count = isArchive
        ? await silentArchivePurchaseOrders(ids, user?.name || 'System', reason.trim())
        : await markPurchaseOrdersCompleted(ids, user?.name || 'System', reason.trim());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['deletedPurchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] }),
      ]);
      alert(
        isArchive
          ? `Done! ${count} PO(s) silently close & hide kar diye gaye hain.`
          : `Done! ${count} PO(s) Completed tab me move kar diye gaye hain.`
      );
      onClose();
    } catch (err: any) {
      alert(err?.message || 'Failed to update POs');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div id="silent-close-pos-modal" className="fixed inset-0 z-[150] bg-black/70 flex items-center justify-center p-3 sm:p-5 print:hidden">
      <style>{`
        #silent-close-pos-modal .scpm-header-title { color: #ffffff !important; }
        #silent-close-pos-modal .scpm-header-sub { color: #cbd5e1 !important; }
        #silent-close-pos-modal .scpm-btn-blue,
        #silent-close-pos-modal .scpm-btn-blue * { background-color: #2563eb !important; color: #ffffff !important; }
        #silent-close-pos-modal .scpm-btn-emerald,
        #silent-close-pos-modal .scpm-btn-emerald * { background-color: #059669 !important; color: #ffffff !important; }
        #silent-close-pos-modal .scpm-btn-dark,
        #silent-close-pos-modal .scpm-btn-dark * { background-color: #0f172a !important; color: #ffffff !important; }
      `}</style>
      <div className="bg-card w-full max-w-5xl max-h-[92vh] rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500 text-slate-950">
              <Archive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="scpm-header-title text-base sm:text-lg font-black flex items-center gap-2">
                Bulk PO Close &amp; Cleanup (Owner Only)
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  Completed ya Hide
                </span>
              </h2>
              <p className="scpm-header-sub text-xs text-slate-300 mt-0.5">
                &ldquo;Mark Completed&rdquo; se POs Completed tab me dikhenge • &ldquo;Silent Close &amp; Hide&rdquo; se sab jagah se chhup jayenge. FG aur P&amp;L untouched rahenge.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filters */}
        <div className="p-4 bg-secondary/30 border-b border-border flex flex-wrap items-center justify-between gap-3 shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {/* Source Scope: Open vs Completed */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
              {(['OPEN', 'COMPLETED'] as SourceScopeMode[]).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  onClick={() => setSourceScope(scope)}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                    sourceScope === scope
                      ? 'scpm-btn-blue bg-blue-600 text-white'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {scope === 'OPEN' ? 'Open POs' : 'Completed POs'}
                </button>
              ))}
            </div>

            {/* Date Mode Pills: All | Month Wise | Date Range */}
            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
              {(['ALL', 'MONTH', 'RANGE'] as DateFilterMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setDateMode(mode);
                    if (mode === 'MONTH' && !selectedMonth && availableMonths.length > 0) {
                      setSelectedMonth(availableMonths[0].ym);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                    dateMode === mode
                      ? 'scpm-btn-dark bg-slate-900 text-white'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {mode === 'ALL' ? 'All Dates' : mode === 'MONTH' ? 'Month Wise' : 'Date Range'}
                </button>
              ))}
            </div>

            {dateMode === 'MONTH' && (
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-input bg-background font-bold"
              >
                <option value="">All Months</option>
                {availableMonths.map((m) => (
                  <option key={m.ym} value={m.ym}>
                    {m.label} ({m.count})
                  </option>
                ))}
              </select>
            )}

            {dateMode === 'RANGE' && (
              <div className="flex items-center gap-1.5 bg-background px-2.5 py-1 rounded-lg border border-border">
                <span className="text-muted-foreground font-semibold">From</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="bg-transparent font-bold text-foreground focus:outline-none"
                />
                <span className="text-muted-foreground font-semibold">To</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="bg-transparent font-bold text-foreground focus:outline-none"
                />
              </div>
            )}

            <select
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-input bg-background font-semibold"
            >
              <option value="ALL">All Customers ({customersList.length})</option>
              {customersList.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search PO, Customer, Item..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-input bg-background"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={selectAllVisible}
              className="scpm-btn-blue px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold hover:bg-blue-700 cursor-pointer flex items-center gap-1"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              Select Visible ({visiblePOs.length})
            </button>
            <button
              type="button"
              onClick={unselectAllVisible}
              className="px-2.5 py-1.5 rounded-lg border border-border bg-background font-bold hover:bg-muted cursor-pointer flex items-center gap-1"
            >
              <Square className="w-3.5 h-3.5" />
              Unselect Visible
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto p-3">
          <div className="border border-border rounded-xl overflow-x-auto bg-background">
            <table className="w-full text-left text-xs">
              <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider border-b border-border sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2 w-10 text-center">Pick</th>
                  <th className="px-3 py-2">PO Date</th>
                  <th className="px-3 py-2">PO No</th>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2">Item Name</th>
                  <th className="px-3 py-2 text-right">Order Qty</th>
                  <th className="px-3 py-2 text-right">Pending Bal</th>
                  <th className="px-3 py-2 text-right">Pending Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visiblePOs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-muted-foreground">
                      No matching open POs found.
                    </td>
                  </tr>
                ) : (
                  visiblePOs.map((po) => {
                    const id = po.id || '';
                    const checked = selectedIds.has(id);
                    const bal = getPurchaseOrderBalance(po);
                    const val = Math.round(bal * (Number(po.rate) || 0));
                    const dStr = String(po.poDate || po.createdAt || '').slice(0, 10);
                    return (
                      <tr
                        key={id}
                        onClick={() => id && toggleId(id)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-amber-50/70 dark:bg-amber-950/20' : 'hover:bg-muted/40'
                        }`}
                      >
                        <td className="px-3 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => id && toggleId(id)}
                            className="h-4 w-4 rounded cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-muted-foreground">
                          {dStr || '-'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-bold text-foreground">
                          {po.poNo}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-semibold text-foreground">
                          {po.customerName}
                        </td>
                        <td className="px-3 py-2 max-w-[220px] truncate font-medium" title={po.productName}>
                          {po.productName}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {Number(po.orderQty || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap font-black text-amber-700">
                          {bal.toLocaleString('en-IN')}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap font-bold text-foreground">
                          ₹{val.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-background border-t border-border flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 flex-wrap text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
              <ShieldCheck className="w-4 h-4" />
              Selected: <b>{selectedSummary.count}</b> POs • <b>{selectedSummary.totalBal.toLocaleString('en-IN')}</b> pcs • <b>₹{selectedSummary.totalVal.toLocaleString('en-IN')}</b>
            </span>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Internal note..."
              className="px-2.5 py-1 rounded-lg border border-input bg-background text-xs w-64"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-border text-xs font-bold hover:bg-muted cursor-pointer"
            >
              Cancel
            </button>
            {sourceScope === 'OPEN' && (
              <button
                type="button"
                disabled={isSubmitting || selectedSummary.count === 0}
                onClick={() => handleBulkAction('COMPLETED')}
                className="scpm-btn-emerald px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                title="Close karke Completed tab me dikhayein (staff ko dikhega aur clickable rahega)"
              >
                {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Mark Completed ({selectedSummary.count})
              </button>
            )}
            <button
              type="button"
              disabled={isSubmitting || selectedSummary.count === 0}
              onClick={() => handleBulkAction('ARCHIVE')}
              className="scpm-btn-dark px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              title="Sab jagah se hide/archive karein (Running ya Completed me nahi dikhega)"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
              Silent Close &amp; Hide ({selectedSummary.count})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
