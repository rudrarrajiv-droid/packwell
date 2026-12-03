import React, { useMemo, useState } from 'react';
import {
  Flame, Calendar, Sparkles, Layers, AlertTriangle, CheckCircle2,
  Clock, ChevronDown, ChevronUp, PackageCheck
} from 'lucide-react';
import {
  getScheduleAlertInfo,
  formatShortScheduleDate,
  type PODeliverySchedule,
} from '../../lib/supabase/poScheduleService';
import { computePORMStatus } from '../../lib/rmStatusHelper';
import {
  calculateLayerWeight,
  isHdpeLayer,
  calculateHdpeConsumption,
  isHdpeSizeCompatible,
} from '../../lib/corrugationUtils';
import type { EnrichedPOItem } from './BulkPOGroupedView';
import { cn } from '../../lib/utils';

interface ProductionRadarTabProps {
  enrichedOrders: EnrichedPOItem[];
  reels: any[];
  onCreatePartJC: (po: EnrichedPOItem, schedule?: PODeliverySchedule | null) => void;
  onOpenRM: (po: EnrichedPOItem) => void;
  onOpenSchedule: (po: EnrichedPOItem) => void;
}

interface RadarEntry {
  po: EnrichedPOItem;
  schedule: PODeliverySchedule;
  alert: ReturnType<typeof getScheduleAlertInfo>;
  batchRmStatus: ReturnType<typeof computePORMStatus>;
  batchValue: number;
}

interface PaperForecastRow {
  key: string;
  paperType: string;
  reelSize: number;
  bf: string;
  gsm: number;
  unit: 'Kg' | 'Mtr';
  requiredQty: number;
  availableQty: number;
  shortQty: number;
  batchCount: number;
}

export default function ProductionRadarTab({
  enrichedOrders,
  reels,
  onCreatePartJC,
  onOpenRM,
  onOpenSchedule,
}: ProductionRadarTabProps) {
  const [horizonFilter, setHorizonFilter] = useState<'MAKE_NOW' | 'NEXT_7D' | 'ALL_PENDING'>('MAKE_NOW');
  const [showForecast, setShowForecast] = useState(true);

  // Flatten all un-job-carded, un-dispatched schedule slots across all running POs
  const allPendingEntries: RadarEntry[] = useMemo(() => {
    const list: RadarEntry[] = [];

    for (const po of enrichedOrders) {
      if (po.isCompleted || po.isDeleted) continue;

      for (const slot of po.schedules) {
        const alert = getScheduleAlertInfo(slot);
        if (alert.urgency === 'DISPATCHED' || alert.urgency === 'JC_ISSUED') continue;

        // Compute live RM Paper Status strictly for THIS batch's qty (not full 1,00,000!)
        const batchRmStatus = computePORMStatus(
          { ...po, orderQty: slot.scheduledQty },
          po.product,
          reels
        );

        list.push({
          po,
          schedule: slot,
          alert,
          batchRmStatus,
          batchValue: Math.round((slot.scheduledQty || 0) * (po.rate || 0)),
        });
      }
    }

    return list.sort((a, b) => a.alert.daysUntilDispatch - b.alert.daysUntilDispatch);
  }, [enrichedOrders, reels]);

  const counts = useMemo(() => {
    const makeNow = allPendingEntries.filter((e) => e.alert.needsProductionNow).length;
    const next7d = allPendingEntries.filter((e) => e.alert.daysUntilDispatch <= 7).length;
    return { makeNow, next7d, all: allPendingEntries.length };
  }, [allPendingEntries]);

  const visibleEntries = useMemo(() => {
    if (horizonFilter === 'MAKE_NOW') {
      return allPendingEntries.filter((e) => e.alert.needsProductionNow);
    }
    if (horizonFilter === 'NEXT_7D') {
      return allPendingEntries.filter((e) => e.alert.daysUntilDispatch <= 7);
    }
    return allPendingEntries;
  }, [allPendingEntries, horizonFilter]);

  // Sujhao #1: Next 7-Day Aggregate Paper Forecast across all scheduled batches due in <= 7 days
  const next7DayPaperForecast: PaperForecastRow[] = useMemo(() => {
    const upcoming7d = allPendingEntries.filter((e) => e.alert.daysUntilDispatch <= 7);
    const map = new Map<string, PaperForecastRow>();

    for (const entry of upcoming7d) {
      const prod = entry.po.product;
      if (!prod || !Array.isArray(prod.layers)) continue;
      const reelSize = Number(prod.reelSize || 0);
      const cutSize = Number(prod.cutSize || 0);
      const ups = Number(prod.ups || 1) || 1;
      const qty = Number(entry.schedule.scheduledQty || 0);
      if (qty <= 0 || cutSize <= 0) continue;

      const noOfPaper = Math.ceil(qty / ups);

      prod.layers.forEach((layer: any, idx: number) => {
        const isHdpe = isHdpeLayer(layer);
        const paperType = isHdpe ? 'HDPE' : String(layer.paperType || 'SK').toUpperCase().trim();
        const bf = isHdpe ? '-' : String(layer.bf || '').trim();
        const gsm = isHdpe ? 90 : Number(layer.gsm || 0);
        const unit: 'Kg' | 'Mtr' = isHdpe ? 'Mtr' : 'Kg';

        const req = isHdpe
          ? calculateHdpeConsumption(cutSize, ups, qty, reelSize).totalMtr
          : calculateLayerWeight(reelSize, cutSize, gsm, noOfPaper, layer, idx, prod.flute);

        if (req <= 0) return;

        const key = `${paperType}|${reelSize}|${bf}|${gsm}`;
        const existing = map.get(key);
        if (existing) {
          existing.requiredQty = Math.round((existing.requiredQty + req) * 100) / 100;
          existing.batchCount += 1;
        } else {
          map.set(key, {
            key,
            paperType,
            reelSize,
            bf,
            gsm,
            unit,
            requiredQty: Math.round(req * 100) / 100,
            availableQty: 0,
            shortQty: 0,
            batchCount: 1,
          });
        }
      });
    }

    // Compare each spec bucket against live available inventory
    const rows = Array.from(map.values()).map((row) => {
      const avail = (reels || [])
        .filter((r: any) => {
          const bal = Math.max(0, (Number(r.currentBalance) || 0) - (Number(r.activeReservedWeight) || 0));
          if (bal <= 0) return false;
          const rPt = String(r.paperType || '').toUpperCase().trim();
          const rSize = Number(r.reelSize || 0);
          if (row.paperType === 'HDPE') {
            return rPt === 'HDPE' && (row.reelSize <= 0 || isHdpeSizeCompatible(row.reelSize, rSize));
          }
          if (rPt !== row.paperType) return false;
          if (row.reelSize > 0 && (rSize < row.reelSize || rSize > row.reelSize + 1.0)) return false;
          if (row.bf && String(r.bf || '').trim() !== row.bf) return false;
          if (row.gsm > 0 && Number(r.gsm || 0) !== row.gsm) return false;
          return true;
        })
        .reduce(
          (sum: number, r: any) =>
            sum + Math.max(0, (Number(r.currentBalance) || 0) - (Number(r.activeReservedWeight) || 0)),
          0
        );

      const availableQty = Math.round(avail * 100) / 100;
      const shortQty = Math.max(0, Math.round((row.requiredQty - availableQty) * 100) / 100);
      return { ...row, availableQty, shortQty };
    });

    return rows.sort((a, b) => b.shortQty - a.shortQty || b.requiredQty - a.requiredQty);
  }, [allPendingEntries, reels]);

  const shortPaperCount = next7DayPaperForecast.filter((r) => r.shortQty > 0.1).length;

  return (
    <div className="p-3 sm:p-4 space-y-4 overflow-y-auto flex-1">
      {/* ── Next 7-Day Paper Forecast Banner (Sujhao #1: Advance Mill Planning) ── */}
      {next7DayPaperForecast.length > 0 && (
        <div
          className={cn(
            'rounded-2xl border overflow-hidden shadow-xs',
            shortPaperCount > 0
              ? 'border-red-400/60 bg-red-500/5'
              : 'border-emerald-400/50 bg-emerald-500/5'
          )}
        >
          <button
            type="button"
            onClick={() => setShowForecast((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-black/5 transition-colors"
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              <Layers className={cn('w-4 h-4', shortPaperCount > 0 ? 'text-red-600' : 'text-emerald-600')} />
              <span className="font-black text-xs sm:text-sm text-foreground uppercase tracking-wide">
                Next 7-Day Scheduled Paper Forecast
              </span>
              {shortPaperCount > 0 ? (
                <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black">
                  ⚠️ {shortPaperCount} Paper Spec{shortPaperCount > 1 ? 's' : ''} Short — Advance Mill PO Needed
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black">
                  ✓ All 7-Day Scheduled Paper In Stock
                </span>
              )}
            </div>
            {showForecast ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
          </button>

          {showForecast && (
            <div className="px-4 pb-3 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-border text-muted-foreground text-[11px] uppercase">
                    <th className="py-1.5 text-left font-bold">Paper Spec</th>
                    <th className="py-1.5 text-center font-bold">Size</th>
                    <th className="py-1.5 text-right font-bold">7-Day Need</th>
                    <th className="py-1.5 text-right font-bold">Live Stock</th>
                    <th className="py-1.5 text-right font-bold">Status / Mill Order</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {next7DayPaperForecast.map((row) => (
                    <tr key={row.key}>
                      <td className="py-1.5 font-bold text-foreground">
                        {row.paperType} {row.bf !== '-' ? `• ${row.bf} BF` : ''} • {row.gsm} GSM
                      </td>
                      <td className="py-1.5 text-center font-semibold">{row.reelSize}&quot;</td>
                      <td className="py-1.5 text-right font-black text-foreground">
                        {row.requiredQty.toLocaleString('en-IN')} {row.unit}
                      </td>
                      <td className="py-1.5 text-right font-semibold text-blue-700">
                        {row.availableQty.toLocaleString('en-IN')} {row.unit}
                      </td>
                      <td className="py-1.5 text-right">
                        {row.shortQty > 0.1 ? (
                          <span className="px-2 py-0.5 rounded bg-red-600 text-white font-black text-[10px]">
                            SHORT {row.shortQty.toLocaleString('en-IN')} {row.unit}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-600/15 text-emerald-700 border border-emerald-500/30 font-bold text-[10px]">
                            ✓ OK
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Horizon Filter Pills ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setHorizonFilter('MAKE_NOW')}
            className={cn(
              'px-3.5 py-1.5 rounded-xl text-xs font-black border transition-all inline-flex items-center gap-1.5',
              horizonFilter === 'MAKE_NOW'
                ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                : 'bg-amber-500/10 text-amber-800 border-amber-500/30 hover:bg-amber-500/20'
            )}
          >
            <Flame className="w-3.5 h-3.5" />
            MAKE NOW (≤ 3 Days &amp; Overdue): {counts.makeNow}
          </button>

          <button
            type="button"
            onClick={() => setHorizonFilter('NEXT_7D')}
            className={cn(
              'px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5',
              horizonFilter === 'NEXT_7D'
                ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                : 'bg-sky-500/10 text-sky-800 border-sky-500/30 hover:bg-sky-500/20'
            )}
          >
            <Clock className="w-3.5 h-3.5" />
            Next 7 Days: {counts.next7d}
          </button>

          <button
            type="button"
            onClick={() => setHorizonFilter('ALL_PENDING')}
            className={cn(
              'px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5',
              horizonFilter === 'ALL_PENDING'
                ? 'bg-foreground text-background border-foreground shadow-sm'
                : 'bg-secondary text-foreground border-border hover:bg-muted'
            )}
          >
            <Calendar className="w-3.5 h-3.5" />
            All Pending Schedules: {counts.all}
          </button>
        </div>

        <span className="text-[11px] text-muted-foreground font-medium">
          Har batch ka paper stock sirf us <b>Batch Qty</b> ke liye check hota hai (poori Bulk PO qty par nahi).
        </span>
      </div>

      {/* ── Radar Action List ── */}
      {visibleEntries.length === 0 ? (
        <div className="p-10 rounded-2xl border border-dashed border-border text-center space-y-2 bg-secondary/20">
          <PackageCheck className="w-8 h-8 text-emerald-600 mx-auto" />
          <div className="font-bold text-foreground text-sm">
            {counts.all === 0
              ? 'Abhi kisi Bulk PO par pending delivery schedule set nahi hai.'
              : 'Is timeframe me koi pending batch nahi hai — sab clear hai! ✓'}
          </div>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Bulk PO View me kisi bhi item par <b>📅 Schedule</b> click karke dispatch dates daalein — dispatch se 3 din pehle woh batch automatically yahan <b>MAKE NOW</b> alert ke saath aa jayega.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-border overflow-hidden bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-secondary/60 border-b border-border text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-bold">Dispatch &amp; Trigger</th>
                  <th className="px-4 py-2.5 font-bold">Customer &amp; PO</th>
                  <th className="px-4 py-2.5 font-bold">Item &amp; Batch</th>
                  <th className="px-4 py-2.5 font-bold text-right">Batch Qty &amp; Value</th>
                  <th className="px-4 py-2.5 font-bold text-center">Batch Paper RM</th>
                  <th className="px-4 py-2.5 font-bold text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleEntries.map(({ po, schedule, alert, batchRmStatus, batchValue }) => (
                  <tr key={schedule.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={cn('inline-block px-2 py-0.5 rounded-md border text-[11px]', alert.badgeClass)}>
                        {alert.label}
                      </span>
                      <span className="block text-[10px] text-muted-foreground mt-1">
                        Dispatch: <b className="text-foreground">{formatShortScheduleDate(schedule.dispatchDate)}</b> • Start: {formatShortScheduleDate(alert.productionStartDate)}
                      </span>
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-black text-foreground block">{po.customerName}</span>
                      <span className="font-mono text-[11px] font-bold text-primary">PO #{po.poNo}</span>
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-bold text-foreground block">{po.productName}</span>
                      <span className="text-[11px] text-muted-foreground">
                        Batch #{schedule.scheduleSeq} of {po.schedules.length} • PO Bal. for JC: <b>{po.balanceForJc.toLocaleString('en-IN')}</b>
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <span className="font-black text-sm text-foreground block">
                        {schedule.scheduledQty.toLocaleString('en-IN')} pcs
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        ₹{batchValue.toLocaleString('en-IN')}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => onOpenRM(po)}
                        className={cn(
                          'px-2.5 py-1 text-[11px] rounded-lg border inline-flex items-center gap-1 hover:scale-105 transition-all',
                          batchRmStatus.badgeClass
                        )}
                        title="Paper availability checked strictly for this batch qty"
                      >
                        {batchRmStatus.isGreen ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        <span>{batchRmStatus.label}</span>
                      </button>
                    </td>

                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onCreatePartJC(po, schedule)}
                          className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs shadow-2xs inline-flex items-center gap-1 transition-all hover:scale-105"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          + Make JC ({schedule.scheduledQty.toLocaleString('en-IN')})
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenSchedule(po)}
                          className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                          title="Edit Schedule"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
