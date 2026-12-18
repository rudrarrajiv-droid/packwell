import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  X, Loader2, FileEdit, AlertCircle, Search, ChevronDown, Check,
  Sparkles, Calendar, AlertTriangle, CheckCircle2, Trash2
} from 'lucide-react';
import {
  updatePurchaseOrderWithSync,
  type PurchaseOrder
} from '../../lib/supabase/purchaseOrderService';
import { getProducts } from '../../lib/supabase/productService';
import type { PODeliverySchedule } from '../../lib/supabase/poScheduleService';
import { useAuth } from '../../contexts/AuthContext';
import { cn } from '../../lib/utils';

interface EditPOModalProps {
  po: Omit<PurchaseOrder, 'isArchived' | 'status'> & {
    status: string;
    isArchived?: boolean;
    jobCards?: any[];
    schedules?: PODeliverySchedule[];
    isCompleted?: boolean;
    isDeleted?: boolean;
  };
  onClose: () => void;
  onSuccess: () => void;
  onClosePo?: () => void;
  onDeletePo?: () => void;
}

export default function EditPOModal({ po, onClose, onSuccess, onClosePo, onDeletePo }: EditPOModalProps) {
  const { user } = useAuth();
  const [formData, setFormData] = useState({
    poNo: po.poNo || '',
    poDate: po.poDate || '',
    deliveryDate: po.deliveryDate || '',
    customerId: po.customerId || '',
    customerName: po.customerName || '',
    consignee: po.consignee || '',
    productId: po.productId || '',
    productName: po.productName || '',
    artworkNo: po.artworkNo || '',
    size: po.size || '',
    rate: po.rate?.toString() || '0',
    orderQty: po.orderQty?.toString() || '0',
  });

  const [itemSearch, setItemSearch] = useState('');
  const [isItemDropdownOpen, setIsItemDropdownOpen] = useState(false);
  const itemDropdownRef = useRef<HTMLDivElement>(null);

  const { data: products = [] } = useQuery({
    queryKey: ['products'],
    queryFn: () => getProducts() as unknown as Promise<any[]>,
    staleTime: 1000 * 60 * 30,
  });

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (itemDropdownRef.current && !itemDropdownRef.current.contains(event.target as Node)) {
        setIsItemDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activeProducts = useMemo(() => {
    const nonLegacy = products.filter((p: any) => !p.isLegacy);
    const source = nonLegacy.length > 0 ? nonLegacy : products;
    if (!itemSearch.trim()) return source;
    const q = itemSearch.toLowerCase();
    return source.filter((p: any) => {
      const nameStr = (p.name || p.itemName || '').toLowerCase();
      const artStr = (p.artworkNo || '').toLowerCase();
      return nameStr.includes(q) || artStr.includes(q);
    });
  }, [products, itemSearch]);

  const selectedProduct = useMemo(() => {
    if (!formData.productId) return null;
    return products.find((p: any) => p.id === formData.productId) || null;
  }, [products, formData.productId]);

  const linkedJobCards = useMemo(() => {
    return (po.jobCards || []).filter(
      (jc: any) => jc && jc.status !== 'DELETED' && !jc.isArchived && !jc.deletedAt
    );
  }, [po.jobCards]);

  const activeJobCards = useMemo(() => {
    return linkedJobCards.filter((jc: any) => String(jc.status || '').toUpperCase() !== 'COMPLETED');
  }, [linkedJobCards]);

  const completedJobCards = useMemo(() => {
    return linkedJobCards.filter((jc: any) => String(jc.status || '').toUpperCase() === 'COMPLETED');
  }, [linkedJobCards]);

  const linkedSchedules = useMemo(() => {
    return (po.schedules || []).filter((s) => s && s.status !== 'CANCELLED');
  }, [po.schedules]);

  const singleMatchingSchedule = useMemo(() => {
    const nonDispatched = linkedSchedules.filter((s) => s.status !== 'DISPATCHED');
    if (nonDispatched.length === 1 && linkedSchedules.length === 1) {
      return nonDispatched[0];
    }
    return null;
  }, [linkedSchedules]);

  // Default checked if there is a single active Job Card matching old PO qty
  const [syncJobCardIds, setSyncJobCardIds] = useState<string[]>(() => {
    if (activeJobCards.length === 1) {
      return [activeJobCards[0].id];
    }
    return [];
  });

  const [syncSingleSchedule, setSyncSingleSchedule] = useState<boolean>(() => {
    if (!singleMatchingSchedule) return false;
    return Math.abs(Number(singleMatchingSchedule.scheduledQty || 0) - Number(po.orderQty || 0)) < 1;
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setError('');
  };

  const handleSelectProduct = (prod: any) => {
    const nameStr = prod.name?.trim() || prod.itemName?.trim() || '';
    const sizeStr =
      prod.length && prod.width && prod.height
        ? `${prod.length}x${prod.width}x${prod.height}`
        : prod.size || formData.size;
    setFormData((prev) => ({
      ...prev,
      productId: prod.id || '',
      productName: nameStr,
      artworkNo: prod.artworkNo?.trim() || '',
      size: sizeStr,
      rate: prod.rate !== undefined && Number(prod.rate) > 0 ? String(prod.rate) : prev.rate,
    }));
    setItemSearch('');
    setIsItemDropdownOpen(false);
    setError('');
  };

  const toggleJobCardSync = (jcId: string) => {
    setSyncJobCardIds((prev) =>
      prev.includes(jcId) ? prev.filter((id) => id !== jcId) : [...prev, jcId]
    );
  };

  const qtyNum = Number(formData.orderQty) || 0;
  const rateNum = Number(formData.rate) || 0;
  const inQty = Number(po.inQty) || 0;
  const outQty = Number(po.outQty) || 0;
  const newBalance = qtyNum + inQty - outQty;
  const newStatus =
    newBalance <= 0 && (outQty > 0 || po.status === 'CLOSED')
      ? 'CLOSED'
      : outQty > 0
      ? 'PARTIAL'
      : 'OPEN';

  const hasOverDispatchedWarning = qtyNum > 0 && qtyNum + inQty < outQty;
  const hasAnyAllocatedReelsOnSyncedJC = activeJobCards.some((jc: any) => {
    if (!syncJobCardIds.includes(jc.id)) return false;
    const layers = jc.productSnapshot?.layers || [];
    return layers.some(
      (l: any) => (Array.isArray(l.allocatedReels) && l.allocatedReels.length > 0) || Number(l.allocatedReelWeight) > 0
    );
  });

  const handleSubmit = async () => {
    try {
      if (!formData.poNo.trim()) {
        setError('PO No. is required.');
        return;
      }
      if (!formData.poDate) {
        setError('PO Date is required.');
        return;
      }
      if (!formData.customerName.trim()) {
        setError('Customer Name is required.');
        return;
      }
      if (!formData.productName.trim()) {
        setError('Item Name is required.');
        return;
      }

      if (isNaN(rateNum) || rateNum < 0) {
        setError('Invalid rate value.');
        return;
      }

      if (isNaN(qtyNum) || qtyNum <= 0) {
        setError('Opening / Order Qty must be greater than 0.');
        return;
      }

      setIsSubmitting(true);
      await updatePurchaseOrderWithSync(
        po.id!,
        {
          poNo: formData.poNo.trim(),
          poDate: formData.poDate,
          deliveryDate: formData.deliveryDate,
          customerId: formData.customerId,
          customerName: formData.customerName.trim(),
          consignee: formData.consignee.trim(),
          productId: formData.productId,
          productName: formData.productName.trim(),
          artworkNo: formData.artworkNo.trim(),
          size: formData.size.trim(),
          rate: rateNum,
          orderQty: qtyNum,
        },
        user?.name || 'Unknown',
        {
          oldOrderQty: po.orderQty,
          oldProductId: po.productId,
          syncJobCardIds,
          syncScheduleId: syncSingleSchedule && singleMatchingSchedule ? singleMatchingSchedule.id : null,
          selectedProduct,
        }
      );

      onSuccess();
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to update PO. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-input bg-background text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all';

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-card border border-border w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex justify-between items-center bg-gradient-to-r from-primary/5 to-transparent rounded-t-2xl">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-primary/10 rounded-lg">
              <FileEdit className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h2 className="text-lg font-black uppercase tracking-wider text-foreground">
                Edit Purchase Order &amp; Sync Effects
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                PO No: <span className="font-bold text-primary">{po.poNo}</span> • {po.customerName}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 hover:bg-muted rounded-full transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="flex items-center gap-2 p-3 bg-red-50 text-red-700 rounded-lg text-sm font-semibold border border-red-200">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Section: PO Details */}
          <div className="space-y-3">
            <h3 className="text-[11px] font-black text-muted-foreground uppercase tracking-wider border-b border-border pb-2">
              PO Details
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">PO No. *</label>
                <input
                  type="text"
                  value={formData.poNo}
                  onChange={(e) => handleChange('poNo', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Customer Name *</label>
                <input
                  type="text"
                  value={formData.customerName}
                  onChange={(e) => handleChange('customerName', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">PO Date *</label>
                <input
                  type="date"
                  value={formData.poDate}
                  onChange={(e) => handleChange('poDate', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Delivery Date</label>
                <input
                  type="date"
                  value={formData.deliveryDate}
                  onChange={(e) => handleChange('deliveryDate', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Consignee</label>
                <input
                  type="text"
                  value={formData.consignee}
                  onChange={(e) => handleChange('consignee', e.target.value)}
                  placeholder="Enter consignee (optional)"
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {/* Section: Item Details with Master Data Picker */}
          <div className="space-y-3">
            <h3 className="text-[11px] font-black text-muted-foreground uppercase tracking-wider border-b border-border pb-2">
              Item Details (Master Data Linked)
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 relative" ref={itemDropdownRef}>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">
                  Item Name *
                </label>
                <div
                  onClick={() => setIsItemDropdownOpen((o) => !o)}
                  className="w-full flex items-center justify-between px-3 py-2 text-sm rounded-lg border border-input bg-background font-semibold cursor-pointer hover:border-primary/50"
                >
                  <span className="truncate">
                    {formData.productName || '-- Select Product from Master Data --'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 ml-2" />
                </div>

                {isItemDropdownOpen && (
                  <div className="absolute z-50 w-full mt-1 bg-card border border-border rounded-xl shadow-2xl overflow-hidden">
                    <div className="p-2 border-b border-border bg-muted/30">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                        <input
                          type="text"
                          autoFocus
                          value={itemSearch}
                          onChange={(e) => setItemSearch(e.target.value)}
                          placeholder="Search product by name or artwork no..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-background border border-input rounded-md focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                      </div>
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-border/50">
                      {activeProducts.length === 0 ? (
                        <div className="p-3 text-center text-xs text-muted-foreground italic">
                          No matching items found
                        </div>
                      ) : (
                        activeProducts.map((prod: any) => {
                          const pName = prod.name?.trim() || prod.itemName?.trim() || '';
                          const isSelected = prod.id === formData.productId;
                          return (
                            <div
                              key={prod.id}
                              onClick={() => handleSelectProduct(prod)}
                              className={cn(
                                'px-3 py-2 text-xs cursor-pointer hover:bg-primary/5 flex items-center justify-between',
                                isSelected && 'bg-primary/10 font-bold text-primary'
                              )}
                            >
                              <div>
                                <div>
                                  {pName}{' '}
                                  {prod.artworkNo && (
                                    <span className="text-muted-foreground font-normal">({prod.artworkNo})</span>
                                  )}
                                </div>
                                {prod.customerName && (
                                  <div className="text-[10px] text-muted-foreground">{prod.customerName}</div>
                                )}
                              </div>
                              {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Artwork No.</label>
                <input
                  type="text"
                  value={formData.artworkNo}
                  onChange={(e) => handleChange('artworkNo', e.target.value)}
                  placeholder="e.g. AW-1234"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Size</label>
                <input
                  type="text"
                  value={formData.size}
                  onChange={(e) => handleChange('size', e.target.value)}
                  placeholder="e.g. 10x20x5 cm"
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {/* Section: Quantity & Rate */}
          <div className="space-y-3">
            <h3 className="text-[11px] font-black text-muted-foreground uppercase tracking-wider border-b border-border pb-2">
              Quantity &amp; Rate
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Rate (₹) *</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-bold text-sm">
                    ₹
                  </span>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={formData.rate}
                    onChange={(e) => handleChange('rate', e.target.value)}
                    className={`${inputClass} pl-7 text-right font-bold`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">
                  Order / Opening Qty *
                </label>
                <input
                  type="number"
                  min="1"
                  value={formData.orderQty}
                  onChange={(e) => handleChange('orderQty', e.target.value)}
                  className={`${inputClass} text-right font-black border-primary/40`}
                />
              </div>
            </div>

            {/* Live Impact Preview */}
            <div className="p-3.5 bg-primary/5 rounded-xl border border-primary/20 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-muted-foreground uppercase">PO Qty Change</span>
                <span className="font-black text-foreground">
                  {Number(po.orderQty || 0).toLocaleString('en-IN')} →{' '}
                  <span className="text-primary">{qtyNum.toLocaleString('en-IN')}</span> pcs
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-bold text-muted-foreground uppercase">Calculated PO Value</span>
                <span className="font-black text-primary">
                  ₹{Math.round(rateNum * qtyNum).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-bold text-muted-foreground uppercase">
                  New Balance (Dispatched: {outQty.toLocaleString('en-IN')})
                </span>
                <span className="font-black">
                  <span className={newBalance > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                    {Math.max(0, newBalance).toLocaleString('en-IN')} pcs
                  </span>
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-muted text-[10px] font-bold">
                    {newStatus}
                  </span>
                </span>
              </div>
            </div>

            {hasOverDispatchedWarning && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Note: Dispatched qty ({outQty.toLocaleString('en-IN')}) new Order Qty ({qtyNum.toLocaleString('en-IN')}) se zyada hai — PO status automatic <b>CLOSED</b> ho jayega aur balance 0 rahega.
                </span>
              </div>
            )}
          </div>

          {/* Section: Automatic Downstream Sync */}
          {(linkedSchedules.length > 0 || linkedJobCards.length > 0) && (
            <div className="space-y-3 p-4 rounded-xl bg-indigo-500/5 border border-indigo-500/20">
              <div className="flex items-center gap-2 text-xs font-black text-indigo-800 dark:text-indigo-300 uppercase tracking-wider">
                <Sparkles className="w-4 h-4" />
                Downstream Auto-Sync (Schedules &amp; Job Cards)
              </div>

              {linkedSchedules.length > 0 && (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span>
                      Linked Delivery Schedules ({linkedSchedules.length}): PO No/Item hamesha sync hoga.
                    </span>
                  </div>
                  {singleMatchingSchedule && (
                    <label className="flex items-center gap-2 pl-5 cursor-pointer text-foreground">
                      <input
                        type="checkbox"
                        checked={syncSingleSchedule}
                        onChange={(e) => setSyncSingleSchedule(e.target.checked)}
                        className="rounded border-input accent-primary"
                      />
                      <span>
                        Single schedule ({singleMatchingSchedule.dispatchDate}:{' '}
                        <b>{singleMatchingSchedule.scheduledQty.toLocaleString('en-IN')} pcs</b>) ki qty bhi{' '}
                        <b>{qtyNum.toLocaleString('en-IN')} pcs</b> par update karein
                      </span>
                    </label>
                  )}
                </div>
              )}

              {activeJobCards.length > 0 && (
                <div className="space-y-1.5 text-xs pt-1">
                  <div className="font-semibold text-foreground">
                    Linked Active Job Cards (Tick karein jinki Qty &amp; Paper Requirement sync karni hai):
                  </div>
                  {activeJobCards.map((jc: any) => {
                    const checked = syncJobCardIds.includes(jc.id);
                    return (
                      <label
                        key={jc.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-background border border-border cursor-pointer hover:border-primary/40"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleJobCardSync(jc.id)}
                            className="rounded border-input accent-primary"
                          />
                          <span className="font-bold text-foreground">JC #{jc.jobCardNo}</span>
                          <span className="text-muted-foreground">
                            (Old Qty: {Number(jc.orderQty || 0).toLocaleString('en-IN')} pcs • {jc.status || 'PENDING'})
                          </span>
                        </div>
                        {checked && (
                          <span className="text-[11px] font-bold text-primary">
                            → {qtyNum.toLocaleString('en-IN')} pcs + Paper Specs
                          </span>
                        )}
                      </label>
                    );
                  })}
                  {hasAnyAllocatedReelsOnSyncedJC && (
                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Selected Job Card par pehle se Reels allocated hain — Reels inventory auto-modify nahi hogi; save ke baad Job Cards me reel match re-check kar lein.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {completedJobCards.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    {completedJobCards.length} Completed Job Card ({completedJobCards.map((j: any) => `#${j.jobCardNo}`).join(', ')}) — historical production locked rahega (sirf PO info sync hogi).
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl">
          <div className="flex items-center gap-2">
            {!po.isDeleted && !(po.isCompleted || po.status === 'CLOSED') && onClosePo && (
              <button
                type="button"
                onClick={onClosePo}
                disabled={isSubmitting}
                className="px-3 py-2 rounded-lg font-bold text-xs text-amber-700 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                title="Mark PO as Closed / NIL"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Close / Mark NIL
              </button>
            )}
            {!po.isDeleted && onDeletePo && (
              <button
                type="button"
                onClick={onDeletePo}
                disabled={isSubmitting}
                className="px-3 py-2 rounded-lg font-bold text-xs text-red-700 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                title="Delete PO"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete PO
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 ml-auto">
            <button
              onClick={onClose}
              disabled={isSubmitting}
              className="px-5 py-2 rounded-lg font-bold text-sm text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={isSubmitting}
              className="px-6 py-2 bg-primary text-primary-foreground font-black text-sm uppercase tracking-wider rounded-lg shadow-md shadow-primary/20 hover:-translate-y-0.5 transition-all flex items-center gap-2 disabled:opacity-50 disabled:translate-y-0"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Saving...
                </>
              ) : (
                'Save & Sync Changes'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
