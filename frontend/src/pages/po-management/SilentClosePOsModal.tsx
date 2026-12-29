import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, CheckSquare, Loader2, Search, ShieldCheck, Square, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  getPurchaseOrderBalance,
  silentArchivePurchaseOrders,
  type PurchaseOrder,
} from '../../lib/supabase/purchaseOrderService';

interface SilentClosePOsModalProps {
  purchaseOrders: PurchaseOrder[];
  onClose: () => void;
}

export default function SilentClosePOsModal({
  purchaseOrders,
  onClose,
}: SilentClosePOsModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [cutoffDate, setCutoffDate] = useState<string>('2026-12-25');
  const [useDateFilter, setUseDateFilter] = useState<boolean>(true);
  const [customerFilter, setCustomerFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [reason, setReason] = useState<string>('Dec 2026 Silent Cleanup (Pre-Jan 2027 FG Reset)');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Only non-closed / pending POs by default (or all non-archived POs)
  const openPOs = useMemo(() => {
    return purchaseOrders
      .filter((po) => {
        const bal = getPurchaseOrderBalance(po);
        return po.status !== 'CLOSED' && bal > 0;
      })
      .sort((a, b) => {
        const da = String(a.poDate || a.createdAt || '').slice(0, 10);
        const db = String(b.poDate || b.createdAt || '').slice(0, 10);
        return da.localeCompare(db);
      });
  }, [purchaseOrders]);

  const customersList = useMemo(() => {
    const names = new Set<string>();
    openPOs.forEach((p) => {
      if (p.customerName) names.add(p.customerName.trim());
    });
    return Array.from(names).sort();
  }, [openPOs]);

  const visiblePOs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return openPOs.filter((po) => {
      if (useDateFilter && cutoffDate) {
        const d = String(po.poDate || po.createdAt || '').slice(0, 10);
        if (d && d > cutoffDate) return false;
      }
      if (customerFilter !== 'ALL' && (po.customerName || '').trim() !== customerFilter) {
        return false;
      }
      if (q) {
        const match =
          (po.poNo || '').toLowerCase().includes(q) ||
          (po.customerName || '').toLowerCase().includes(q) ||
          (po.productName || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [openPOs, useDateFilter, cutoffDate, customerFilter, searchTerm]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    const init = new Set<string>();
    openPOs.forEach((po) => {
      const d = String(po.poDate || po.createdAt || '').slice(0, 10);
      if (po.id && (!cutoffDate || !d || d <= cutoffDate)) {
        init.add(po.id);
      }
    });
    return init;
  });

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
    openPOs.forEach((po) => {
      if (po.id && selectedIds.has(po.id)) {
        count++;
        const bal = getPurchaseOrderBalance(po);
        totalBal += bal;
        totalVal += bal * (Number(po.rate) || 0);
      }
    });
    return { count, totalBal: Math.round(totalBal), totalVal: Math.round(totalVal) };
  }, [openPOs, selectedIds]);

  const handleSilentClose = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      alert('Kripya kam se kam 1 PO select karein.');
      return;
    }
    const ok = window.confirm(
      `Confirm Silent Close?\n\n${ids.length} PO(s) (${selectedSummary.totalBal.toLocaleString('en-IN')} pcs, ₹${selectedSummary.totalVal.toLocaleString('en-IN')}) silently close & archive ho jayenge.\n\n• Running / Completed / Deleted tabs me kisi ko nahi dikhenge.\n• Finish Goods, P&L aur Job Costing par koi asar nahi padega.`
    );
    if (!ok) return;

    try {
      setIsSubmitting(true);
      const count = await silentArchivePurchaseOrders(ids, user?.name || 'System', reason.trim());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['deletedPurchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] }),
      ]);
      alert(`Done! ${count} PO(s) silently close kar diye gaye hain.`);
      onClose();
    } catch (err: any) {
      alert(err?.message || 'Failed to silent-close POs');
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
                Silent Close Old POs (Owner Only)
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  Hidden Everywhere
                </span>
              </h2>
              <p className="scpm-header-sub text-xs text-slate-300 mt-0.5">
                Selected POs na Running me dikhenge, na Completed me, na Deleted me — FG aur P&amp;L bilkul untouched rahenge.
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
            <label className="flex items-center gap-1.5 font-bold cursor-pointer bg-background px-2.5 py-1.5 rounded-lg border border-border">
              <input
                type="checkbox"
                checked={useDateFilter}
                onChange={(e) => setUseDateFilter(e.target.checked)}
                className="rounded"
              />
              <span>PO Date ≤</span>
              <input
                type="date"
                value={cutoffDate}
                disabled={!useDateFilter}
                onChange={(e) => setCutoffDate(e.target.value)}
                className="bg-transparent font-bold text-foreground focus:outline-none disabled:opacity-40"
              />
            </label>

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

            <div className="relative w-56">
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

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-border text-xs font-bold hover:bg-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSubmitting || selectedSummary.count === 0}
              onClick={handleSilentClose}
              className="scpm-btn-dark px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
              Silent Close Selected ({selectedSummary.count})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
