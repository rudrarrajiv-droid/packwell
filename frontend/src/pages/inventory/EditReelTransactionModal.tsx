import React, { useState } from 'react';
import { X, Save, Trash2, AlertTriangle, Calendar, Scale, Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  updateReelTransactionEntry,
  deleteReelTransaction,
  type Reel,
  type ReelTransaction,
} from '../../lib/supabase/reelService';

interface EditReelTransactionModalProps {
  reel: Reel;
  tx: ReelTransaction;
  onClose: () => void;
  onSuccess: () => void;
}

export default function EditReelTransactionModal({
  reel,
  tx,
  onClose,
  onSuccess,
}: EditReelTransactionModalProps) {
  const { user } = useAuth();
  const isHdpe = String(reel.paperType || '').toUpperCase().trim() === 'HDPE';
  const unit = isHdpe ? 'Mtr' : 'Kg';

  const [quantity, setQuantity] = useState<string>(String(tx.quantity ?? ''));
  const [txDate, setTxDate] = useState<string>(() => {
    const raw = String(tx.date || '');
    return raw ? raw.slice(0, 10) : new Date().toISOString().split('T')[0];
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numericQty = Number(quantity) || 0;
  const oldQty = Number(tx.quantity) || 0;
  const signedDelta = tx.type === 'INWARD' ? numericQty - oldQty : oldQty - numericQty;
  const projectedBalance = Math.round(((Number(reel.currentBalance) || 0) + signedDelta) * 100) / 100;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!tx.id) {
      setError('Missing transaction ID.');
      return;
    }
    if (!numericQty || numericQty <= 0) {
      setError(`Please enter a valid ${unit} greater than 0.`);
      return;
    }
    if (!txDate) {
      setError('Please select a valid date.');
      return;
    }

    setIsSaving(true);
    try {
      await updateReelTransactionEntry(
        {
          transactionId: tx.id,
          reelId: tx.reelId || reel.id!,
          quantity: numericQty,
          date: txDate,
        },
        user?.name || 'System'
      );
      onSuccess();
    } catch (err: any) {
      setError(err?.message || 'Failed to update transaction weight/date.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!tx.id) {
      setError('Missing transaction ID.');
      return;
    }
    if (
      !window.confirm(
        `Delete this ${tx.type} entry (${tx.quantity} ${unit} on ${String(tx.date || '').slice(0, 10)})? This will recompute the reel balance.`
      )
    ) {
      return;
    }
    setError(null);
    setIsDeleting(true);
    try {
      await deleteReelTransaction(
        tx.id,
        tx.reelId || reel.id!,
        tx.type as 'INWARD' | 'OUTWARD' | 'ALLOCATION',
        Number(tx.quantity) || 0,
        user?.name || 'System'
      );
      onSuccess();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete transaction.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-border bg-secondary/40 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-lg ${tx.type === 'INWARD' ? 'bg-green-500/15 text-green-700' : 'bg-red-500/15 text-red-700'}`}>
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-foreground">
                Edit {tx.type} Entry — #{reel.reelNumber}
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {reel.paperType} • {reel.reelSize}" • {reel.bf} BF • {reel.gsm} GSM
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isDeleting}
            className="p-1.5 rounded-full hover:bg-muted text-muted-foreground"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs font-semibold text-red-600 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {tx.jobCardId && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300 font-semibold flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Linked Job Card: <b>{tx.jobCardId}</b>. Reel inventory &amp; ledger dates recalculate automatically; check Job Card if needed.
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">
                {isHdpe ? `Length (${unit})` : `Weight (${unit})`} *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-sm font-black text-right bg-background border-2 border-primary/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/25"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1 flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Entry Date *
              </label>
              <input
                type="date"
                required
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-semibold bg-background border border-input rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/25"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-secondary/40 border border-border text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Old Entry Weight:</span>
              <span className="font-bold">{oldQty} {unit} ({String(tx.date || '').slice(0, 10)})</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Projected Reel Balance:</span>
              <span className={`font-black ${projectedBalance < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                {projectedBalance} {unit}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={handleDelete}
              disabled={isSaving || isDeleting}
              className="px-3 py-2 rounded-lg text-xs font-bold text-red-700 bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Delete Entry
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving || isDeleting}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-border hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || isDeleting}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Weight &amp; Date
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
