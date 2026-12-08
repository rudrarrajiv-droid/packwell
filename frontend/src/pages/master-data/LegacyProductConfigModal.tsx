import React from 'react';
import {
  X,
  Lock,
  Package,
  Ruler,
  Scissors,
  Layers,
  IndianRupee,
  FileText,
  History,
  ShieldCheck,
} from 'lucide-react';
import {
  isHdpeLayer,
  isFluteLayer,
  getFluteTakeUpFactor,
  getLayerFluteType,
  calculateLayerWeight,
  calculateHdpeConsumption,
} from '../../lib/corrugationUtils';
import { cn } from '../../lib/utils';

interface LegacyProductConfigModalProps {
  product: any;
  onClose: () => void;
}

const formatDateTime = (val: any): string => {
  if (!val) return '-';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function LegacyProductConfigModal({
  product,
  onClose,
}: LegacyProductConfigModalProps) {
  if (!product) return null;

  const layers = Array.isArray(product.layers) ? product.layers : [];
  const reelSize = Number(product.reelSize) || 0;
  const cutSize = Number(product.cutSize) || 0;
  const ups = Number(product.ups) || 1;
  const actualCosting = Number(product.actualCosting || 0);
  const customerRate = Number(product.customerRate || product.rate || 0);
  const difference =
    actualCosting > 0 || customerRate > 0 ? actualCosting - customerRate : 0;

  // Theoretical paper consumption per 100 boxes cleanly displayed for reference
  const layerBreakdown = layers.map((l: any, idx: number) => {
    const hdpe = isHdpeLayer(l);
    const flute = isFluteLayer(l, idx);
    const takeUp = getFluteTakeUpFactor(l, idx, product.flute);
    const fluteCode = flute ? getLayerFluteType(product.flute, idx) : '';

    let wt1000 = 0;
    let hdpeMtr1000 = 0;
    if (hdpe && cutSize > 0) {
      const res = calculateHdpeConsumption(cutSize, ups, 1000, reelSize, 0);
      hdpeMtr1000 = res.totalMtr;
      wt1000 = res.totalKg;
    } else if (!hdpe && reelSize > 0 && cutSize > 0 && Number(l?.gsm) > 0) {
      // ups boxes per sheet -> 1000 / ups sheets needed (keep exact formula matching costing)
      const sheets = ups > 0 ? 1000 / ups : 1000;
      wt1000 = calculateLayerWeight(
        reelSize,
        cutSize,
        Number(l.gsm),
        sheets,
        l,
        idx,
        product.flute
      );
    }

    return {
      ...l,
      idx,
      hdpe,
      flute,
      fluteCode,
      takeUp,
      wt1000: Math.round(wt1000 * 100) / 100,
      hdpeMtr1000: Math.round(hdpeMtr1000 * 100) / 100,
    };
  });

  const totalBoardWt1000 =
    Math.round(layerBreakdown.reduce((sum: number, l: any) => sum + (l.wt1000 || 0), 0) * 100) / 100;
  const perBoxWtGrams = Math.round(totalBoardWt1000); // 1000 boxes in Kg == 1 box in grams!

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5 overflow-auto">
      <div className="bg-card w-full max-w-4xl rounded-2xl shadow-2xl border border-border flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-border bg-gradient-to-r from-amber-500/10 via-secondary/40 to-transparent flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-600 text-white shadow-sm shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-black text-foreground truncate">
                  {product.itemName || 'Legacy Item'}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  Legacy Full Config (View Only)
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  Customer: <b className="text-foreground">{product.customerName || '-'}</b>
                </span>
                <span>•</span>
                <span>
                  Artwork No: <b className="text-primary font-mono">{product.artworkNo || '-'}</b>
                </span>
                <span>•</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" /> Read-Only Protected
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* 1. Commercial & Costing Card (PIN-Protected Info) */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mb-3">
              <IndianRupee className="w-4 h-4" />
              Costing &amp; Commercial Rates (Admin View Only)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-card p-3 rounded-lg border border-border">
                <span className="text-[10px] font-bold uppercase text-muted-foreground block">
                  Actual Costing
                </span>
                <span className="text-base font-black text-foreground">
                  ₹{actualCosting.toFixed(3)}
                </span>
              </div>
              <div className="bg-card p-3 rounded-lg border border-border">
                <span className="text-[10px] font-bold uppercase text-muted-foreground block">
                  Customer Rate
                </span>
                <span className="text-base font-black text-indigo-700">
                  ₹{customerRate.toFixed(3)}
                </span>
              </div>
              <div className="bg-card p-3 rounded-lg border border-border">
                <span className="text-[10px] font-bold uppercase text-muted-foreground block">
                  Difference (Cost - Rate)
                </span>
                <span
                  className={cn(
                    'text-base font-black',
                    difference < 0
                      ? 'text-red-600'
                      : difference > 0
                      ? 'text-emerald-600'
                      : 'text-foreground'
                  )}
                >
                  {difference > 0 ? '+' : ''}₹{difference.toFixed(3)}
                </span>
              </div>
              <div className="bg-card p-3 rounded-lg border border-border">
                <span className="text-[10px] font-bold uppercase text-muted-foreground block">
                  Est. Box Weight
                </span>
                <span className="text-base font-black text-foreground">
                  {perBoxWtGrams > 0 ? `${perBoxWtGrams.toLocaleString('en-IN')} g` : '-'}
                </span>
              </div>
            </div>
          </div>

          {/* 2. Dimensions, Cutting & Machine Specs */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-secondary/15 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-primary">
                <Ruler className="w-4 h-4" />
                Dimensions &amp; Structure
              </div>
              <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                <div>
                  <span className="text-muted-foreground block text-[11px]">Length × Width × Height (mm)</span>
                  <span className="font-bold text-foreground">
                    {product.length || '-'} × {product.width || '-'} × {product.height || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Box Type</span>
                  <span className="font-bold text-foreground">{product.boxType || '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Ply</span>
                  <span className="font-bold text-foreground">{product.ply ? `${product.ply} Ply` : '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Flute</span>
                  <span className="font-bold text-foreground">{product.flute ? `${product.flute} Flute` : '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Color</span>
                  <span className="font-bold text-foreground">{product.color || '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Packing</span>
                  <span className="font-bold text-foreground">{product.packing || '-'}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-secondary/15 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-primary">
                <Scissors className="w-4 h-4" />
                Machine, Cutting &amp; Finishing
              </div>
              <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                <div>
                  <span className="text-muted-foreground block text-[11px]">Reel Size (inch)</span>
                  <span className="font-bold text-foreground">{product.reelSize ? `${product.reelSize}"` : '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Cut Size (inch)</span>
                  <span className="font-bold text-foreground">{product.cutSize ? `${product.cutSize}"` : '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">UPS</span>
                  <span className="font-bold text-foreground">{product.ups ?? '-'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Creasing &amp; Die No.</span>
                  <span className="font-bold text-foreground">
                    {product.creasing || '-'}
                    {product.dieNumber ? ` (${product.dieNumber})` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Pin / Pasting (Joint)</span>
                  <span className="font-bold text-foreground">
                    {product.pinType || product.pinPasting || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">Pin Qty</span>
                  <span className="font-bold text-foreground">{product.pinQty ?? '-'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Special Requirements */}
          {product.specialRequirement && (
            <div className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs flex items-start gap-2">
              <FileText className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-muted-foreground uppercase text-[10px] block">
                  Special Requirement
                </span>
                <span className="font-semibold text-foreground">{product.specialRequirement}</span>
              </div>
            </div>
          )}

          {/* 3. Complete Layer-by-Layer Paper / HDPE Specs */}
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-2.5 bg-secondary/40 border-b border-border flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-foreground inline-flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" />
                Paper / Layer Configuration ({layers.length} Layers)
              </span>
              {totalBoardWt1000 > 0 && (
                <span className="text-[11px] font-bold text-muted-foreground">
                  Total Board Wt / 1,000 Boxes: <b className="text-foreground">{totalBoardWt1000} Kg</b>
                </span>
              )}
            </div>
            {layerBreakdown.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                No layer configuration stored on this legacy item.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground border-b border-border">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Layer Name</th>
                      <th className="px-3 py-2">Paper Type</th>
                      <th className="px-3 py-2 text-center">BF</th>
                      <th className="px-3 py-2 text-center">GSM</th>
                      <th className="px-3 py-2 text-center">Take-Up</th>
                      <th className="px-3 py-2 text-right">Est. Per 1,000 Boxes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {layerBreakdown.map((l: any) => (
                      <tr key={l.idx} className="hover:bg-muted/20">
                        <td className="px-3 py-2 font-mono text-muted-foreground">{l.idx + 1}</td>
                        <td className="px-3 py-2 font-bold text-foreground">
                          {l.layerName || `Layer ${l.idx + 1}`}
                        </td>
                        <td className="px-3 py-2">
                          <span className="px-2 py-0.5 rounded bg-secondary font-semibold text-foreground">
                            {l.paperType || '-'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center font-semibold">
                          {l.hdpe ? '—' : l.bf || '-'}
                        </td>
                        <td className="px-3 py-2 text-center font-semibold">
                          {l.gsm ? `${l.gsm}` : '-'}
                        </td>
                        <td className="px-3 py-2 text-center text-muted-foreground">
                          {l.hdpe
                            ? 'Flat (1.0×)'
                            : l.flute
                            ? `${l.fluteCode} Flute (${l.takeUp}×)`
                            : 'Liner (1.0×)'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-foreground">
                          {l.hdpe && l.hdpeMtr1000 > 0
                            ? `${l.hdpeMtr1000} Mtr (${l.wt1000} Kg)`
                            : l.wt1000 > 0
                            ? `${l.wt1000} Kg`
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 4. Rate History (if recorded) */}
          {Array.isArray(product.rateHistory) && product.rateHistory.length > 0 && (
            <div className="rounded-xl border border-border overflow-hidden">
              <div className="px-4 py-2 bg-secondary/30 border-b border-border flex items-center gap-2 text-xs font-black uppercase tracking-wider text-foreground">
                <History className="w-4 h-4 text-primary" />
                Rate History ({product.rateHistory.length})
              </div>
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-muted/40 text-[10px] uppercase text-muted-foreground border-b border-border">
                  <tr>
                    <th className="px-3 py-2">Effective Date</th>
                    <th className="px-3 py-2 text-right">Rate (₹)</th>
                    <th className="px-3 py-2">Updated By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {product.rateHistory.map((h: any, i: number) => (
                    <tr key={i}>
                      <td className="px-3 py-1.5 font-mono">{h.effectiveDate || '-'}</td>
                      <td className="px-3 py-1.5 text-right font-bold">₹{Number(h.rate || 0).toFixed(3)}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{h.changedBy || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 5. Record Metadata */}
          <div className="rounded-xl border border-border/70 bg-muted/20 px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
            <div>
              <span className="text-muted-foreground block">Created By</span>
              <span className="font-semibold text-foreground">{product.createdBy || '-'}</span>
            </div>
            <div>
              <span className="text-muted-foreground block">Created At</span>
              <span className="font-semibold text-foreground">{formatDateTime(product.createdAt)}</span>
            </div>
            <div>
              <span className="text-muted-foreground block">Last Updated By</span>
              <span className="font-semibold text-foreground">{product.updatedBy || '-'}</span>
            </div>
            <div>
              <span className="text-muted-foreground block">Last Updated At</span>
              <span className="font-semibold text-foreground">{formatDateTime(product.updatedAt)}</span>
            </div>
          </div>
        </div>

        {/* Footer (Strict View Only) */}
        <div className="px-5 py-3 border-t border-border bg-secondary/20 flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold text-muted-foreground inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-amber-600" />
            Strict View Only — Historical legacy record cannot be modified or deleted.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
