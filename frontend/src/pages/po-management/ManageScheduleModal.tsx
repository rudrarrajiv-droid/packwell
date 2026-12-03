import React, { useState, useMemo } from 'react';
import {
  X, Calendar, Plus, Trash2, CheckCircle2, AlertTriangle,
  Sparkles, Loader2, Layers, Clock
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  savePODeliverySchedules,
  getScheduleAlertInfo,
  subtractDaysIso,
  formatShortScheduleDate,
  type PODeliverySchedule,
  type ScheduleSlotInput,
} from '../../lib/supabase/poScheduleService';
import type { PurchaseOrder } from '../../lib/supabase/purchaseOrderService';
import { cn } from '../../lib/utils';

interface ManageScheduleModalProps {
  po: PurchaseOrder & {
    jcIssuedQty?: number;
    balanceForJc?: number;
  };
  existingSchedules: PODeliverySchedule[];
  onClose: () => void;
  onSuccess: () => void;
}

interface EditableSlot {
  localKey: string;
  id?: string;
  dispatchDate: string;
  scheduledQty: string;
  leadDays: number;
  remarks: string;
  jobCardId?: string | null;
  jobCardNo?: string | null;
  dispatchedQty: number;
}

export default function ManageScheduleModal({
  po,
  existingSchedules,
  onClose,
  onSuccess,
}: ManageScheduleModalProps) {
  const { user } = useAuth();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultDate = po.deliveryDate || new Date().toISOString().split('T')[0];

  const [slots, setSlots] = useState<EditableSlot[]>(() => {
    if (existingSchedules.length > 0) {
      return existingSchedules.map((s) => ({
        localKey: s.id,
        id: s.id,
        dispatchDate: s.dispatchDate,
        scheduledQty: String(s.scheduledQty),
        leadDays: s.leadDays || 3,
        remarks: s.remarks || '',
        jobCardId: s.jobCardId || null,
        jobCardNo: s.jobCardNo || null,
        dispatchedQty: s.dispatchedQty || 0,
      }));
    }
    return [
      {
        localKey: crypto.randomUUID(),
        dispatchDate: defaultDate,
        scheduledQty: '',
        leadDays: 3,
        remarks: '',
        dispatchedQty: 0,
      },
    ];
  });

  const totalOrderQty = Number(po.orderQty || 0);
  const rate = Number(po.rate || 0);

  const totalScheduled = useMemo(
    () => slots.reduce((sum, s) => sum + (Number(s.scheduledQty) || 0), 0),
    [slots]
  );
  const remainingUnscheduled = totalOrderQty - totalScheduled;
  const maxWithBuffer = Math.ceil(totalOrderQty * 1.05);

  const addSlot = (prefillQty?: number) => {
    const lastDate = slots[slots.length - 1]?.dispatchDate || defaultDate;
    let nextDate = lastDate;
    if (lastDate) {
      const d = new Date(`${lastDate}T00:00:00`);
      if (!isNaN(d.getTime())) {
        d.setDate(d.getDate() + 5);
        nextDate = d.toISOString().split('T')[0];
      }
    }
    setSlots((prev) => [
      ...prev,
      {
        localKey: crypto.randomUUID(),
        dispatchDate: nextDate,
        scheduledQty: prefillQty && prefillQty > 0 ? String(prefillQty) : '',
        leadDays: 3,
        remarks: '',
        dispatchedQty: 0,
      },
    ]);
  };

  const handleFillRemaining = () => {
    if (remainingUnscheduled <= 0) return;
    // If last row is empty qty, fill it; else add new row with remaining
    const lastIdx = slots.length - 1;
    if (lastIdx >= 0 && (!slots[lastIdx].scheduledQty || Number(slots[lastIdx].scheduledQty) === 0)) {
      setSlots((prev) =>
        prev.map((s, idx) =>
          idx === lastIdx ? { ...s, scheduledQty: String(remainingUnscheduled) } : s
        )
      );
    } else {
      addSlot(remainingUnscheduled);
    }
  };

  const handleUpdateSlot = (localKey: string, patch: Partial<EditableSlot>) => {
    setSlots((prev) => prev.map((s) => (s.localKey === localKey ? { ...s, ...patch } : s)));
  };

  const handleRemoveSlot = (localKey: string) => {
    setSlots((prev) => prev.filter((s) => s.localKey !== localKey));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!po.id) {
      setError('PO ID missing.');
      return;
    }

    const filled = slots.filter((s) => Number(s.scheduledQty) > 0 || s.jobCardId || s.dispatchedQty > 0);
    for (const s of filled) {
      if (!s.dispatchDate) {
        setError('Har schedule batch me Dispatch Date dalna zaroori hai.');
        return;
      }
      if (!Number(s.scheduledQty) || Number(s.scheduledQty) <= 0) {
        setError('Har batch me valid Qty (> 0) dalein.');
        return;
      }
    }

    if (totalScheduled > maxWithBuffer) {
      setError(
        `Total scheduled qty (${totalScheduled.toLocaleString('en-IN')}) PO Qty + 5% buffer limit (${maxWithBuffer.toLocaleString('en-IN')}) se zyada hai.`
      );
      return;
    }

    setIsSaving(true);
    try {
      const payload: ScheduleSlotInput[] = filled.map((s) => ({
        id: s.id,
        dispatchDate: s.dispatchDate,
        scheduledQty: Number(s.scheduledQty),
        leadDays: Number(s.leadDays) || 3,
        remarks: s.remarks.trim(),
        jobCardId: s.jobCardId || null,
        jobCardNo: s.jobCardNo || null,
        dispatchedQty: s.dispatchedQty || 0,
      }));

      await savePODeliverySchedules(
        {
          id: po.id,
          poNo: po.poNo,
          customerName: po.customerName,
          productId: po.productId,
          productName: po.productName,
        },
        payload,
        user?.name || 'System'
      );

      onSuccess();
    } catch (err: any) {
      console.error('Failed to save delivery schedules:', err);
      setError(err?.message || 'Failed to save delivery schedule.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-card w-full max-w-3xl rounded-2xl shadow-2xl border border-border flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-border bg-gradient-to-r from-indigo-500/10 via-primary/5 to-transparent flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-primary text-primary-foreground shadow-sm shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-foreground">
                  Part-by-Part Delivery Schedule
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-primary/15 text-primary text-xs font-mono font-bold">
                  PO #{po.poNo}
                </span>
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {po.customerName} • <b className="text-foreground">{po.productName}</b>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Summary Strip */}
        <div className="px-5 py-3 bg-secondary/40 border-b border-border grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
          <div className="bg-card px-3 py-2 rounded-lg border border-border">
            <span className="text-[10px] uppercase font-bold text-muted-foreground block">Total PO Qty</span>
            <span className="text-sm font-black text-foreground">
              {totalOrderQty.toLocaleString('en-IN')}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              ₹{Math.round(totalOrderQty * rate).toLocaleString('en-IN')}
            </span>
          </div>
          <div className="bg-card px-3 py-2 rounded-lg border border-border">
            <span className="text-[10px] uppercase font-bold text-muted-foreground block">Scheduled Qty</span>
            <span
              className={cn(
                'text-sm font-black',
                totalScheduled === totalOrderQty
                  ? 'text-emerald-600'
                  : totalScheduled > totalOrderQty
                  ? 'text-amber-600'
                  : 'text-indigo-600'
              )}
            >
              {totalScheduled.toLocaleString('en-IN')}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              {slots.filter((s) => Number(s.scheduledQty) > 0).length} batch(es)
            </span>
          </div>
          <div className="bg-card px-3 py-2 rounded-lg border border-border">
            <span className="text-[10px] uppercase font-bold text-muted-foreground block">Unscheduled Bal.</span>
            <span
              className={cn(
                'text-sm font-black',
                remainingUnscheduled === 0
                  ? 'text-emerald-600'
                  : remainingUnscheduled > 0
                  ? 'text-amber-600'
                  : 'text-red-600'
              )}
            >
              {remainingUnscheduled >= 0
                ? remainingUnscheduled.toLocaleString('en-IN')
                : `+${Math.abs(remainingUnscheduled).toLocaleString('en-IN')} Extra`}
            </span>
            <span className="block text-[10px] text-muted-foreground">
              {remainingUnscheduled === 0 ? '100% Planned ✓' : remainingUnscheduled > 0 ? 'Pending to slot' : 'Within +5% buffer'}
            </span>
          </div>
          <div className="bg-card px-3 py-2 rounded-lg border border-border">
            <span className="text-[10px] uppercase font-bold text-muted-foreground block">Production Trigger</span>
            <span className="text-sm font-black text-amber-700 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> 3 Days Before
            </span>
            <span className="block text-[10px] text-muted-foreground">Auto MAKE NOW alert</span>
          </div>
        </div>

        {/* Form Body */}
        <form id="schedule-form" onSubmit={handleSave} className="p-5 overflow-y-auto flex-1 space-y-3">
          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {totalScheduled > totalOrderQty && totalScheduled <= maxWithBuffer && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Scheduled qty PO Qty se {(totalScheduled - totalOrderQty).toLocaleString('en-IN')} pcs zyada hai (+5% rejection buffer ke andar allowed hai).
              </span>
            </div>
          )}

          <div className="space-y-2.5">
            {slots.map((slot, idx) => {
              const isLocked = Boolean(slot.jobCardId || slot.jobCardNo || slot.dispatchedQty > 0);
              const qtyNum = Number(slot.scheduledQty) || 0;
              const prodStart = slot.dispatchDate ? subtractDaysIso(slot.dispatchDate, slot.leadDays) : '';
              const alertInfo = slot.dispatchDate
                ? getScheduleAlertInfo({
                    dispatchDate: slot.dispatchDate,
                    leadDays: slot.leadDays,
                    scheduledQty: qtyNum,
                    dispatchedQty: slot.dispatchedQty,
                    jobCardId: slot.jobCardId,
                    jobCardNo: slot.jobCardNo,
                    status: slot.dispatchedQty >= qtyNum && qtyNum > 0 ? 'DISPATCHED' : slot.jobCardId ? 'JC_ISSUED' : 'UPCOMING',
                  })
                : null;

              return (
                <div
                  key={slot.localKey}
                  className={cn(
                    'p-3 rounded-xl border transition-all grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end',
                    isLocked
                      ? 'bg-indigo-50/40 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-800/60'
                      : 'bg-secondary/20 border-border hover:border-primary/40'
                  )}
                >
                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-[11px] font-bold text-muted-foreground flex items-center justify-between">
                      <span>Batch #{idx + 1} Dispatch Date *</span>
                    </label>
                    <input
                      type="date"
                      value={slot.dispatchDate}
                      disabled={slot.dispatchedQty > 0}
                      onChange={(e) => handleUpdateSlot(slot.localKey, { dispatchDate: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-input bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
                    />
                    {prodStart && (
                      <span className="text-[10px] font-semibold text-amber-700 block">
                        Start Make: {formatShortScheduleDate(prodStart)}
                      </span>
                    )}
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-[11px] font-bold text-muted-foreground">
                      Batch Qty (Pcs) *
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={slot.scheduledQty}
                      disabled={isLocked}
                      placeholder="e.g. 12000"
                      onChange={(e) => handleUpdateSlot(slot.localKey, { scheduledQty: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-black rounded-lg border border-input bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
                    />
                    <span className="text-[10px] text-muted-foreground block">
                      {qtyNum > 0 && rate > 0
                        ? `Value: ₹${Math.round(qtyNum * rate).toLocaleString('en-IN')}`
                        : 'Enter batch quantity'}
                    </span>
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[11px] font-bold text-muted-foreground">Lead (Days)</label>
                    <select
                      value={slot.leadDays}
                      onChange={(e) => handleUpdateSlot(slot.localKey, { leadDays: Number(e.target.value) })}
                      className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-input bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                    >
                      {[1, 2, 3, 4, 5, 7].map((d) => (
                        <option key={d} value={d}>
                          {d}d before
                        </option>
                      ))}
                    </select>
                    <span className="text-[10px] text-muted-foreground block">Alert trigger</span>
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-[11px] font-bold text-muted-foreground">Status / Note</label>
                    {isLocked && alertInfo ? (
                      <div className="py-1">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border',
                            alertInfo.badgeClass
                          )}
                        >
                          {alertInfo.label}
                        </span>
                        {slot.dispatchedQty > 0 && (
                          <span className="block text-[10px] text-emerald-700 font-semibold mt-0.5">
                            Sent: {slot.dispatchedQty.toLocaleString('en-IN')} pcs
                          </span>
                        )}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={slot.remarks}
                        placeholder="Optional note (e.g. Lot 1)"
                        onChange={(e) => handleUpdateSlot(slot.localKey, { remarks: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-input bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                    )}
                  </div>

                  <div className="sm:col-span-1 flex justify-end pb-1">
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSlot(slot.localKey)}
                        className="p-1.5 rounded-lg text-destructive hover:bg-destructive/10 transition-colors"
                        title="Remove batch"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => addSlot()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/25 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Dispatch Slot
            </button>

            {remainingUnscheduled > 0 && (
              <button
                type="button"
                onClick={handleFillRemaining}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 border border-emerald-500/30 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Fill Remaining Balance ({remainingUnscheduled.toLocaleString('en-IN')})
              </button>
            )}
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-border bg-secondary/20 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-primary" />
            <span>Har slot ka part Job Card dispatch se 3 din pehle Radar me alert dikhayega.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-border bg-background hover:bg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="schedule-form"
              disabled={isSaving}
              className="px-5 py-2 text-xs font-black rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground shadow flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              {isSaving ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
