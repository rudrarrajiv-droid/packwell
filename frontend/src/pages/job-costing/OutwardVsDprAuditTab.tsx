import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Scale,
  Search,
} from 'lucide-react';
import { getLightweightOutwardTxnsInRange } from '../../lib/supabase/reelService';
import {
  buildReelSpecKey,
  formatReelSpecLabel,
  normalizeReorderPaperType,
} from '../../lib/supabase/reorderLevelService';
import { hdpeMtrToKg } from '../../lib/corrugationUtils';
import { exportToExcel } from '../../lib/exportUtils';
import type { JobCostingData } from './jobCostingTypes';
import { cn } from '../../lib/utils';

interface OutwardVsDprAuditTabProps {
  periodRows: JobCostingData[];
  reels: any[];
  fromDate: string;
  toDate: string;
  isAllPeriod: boolean;
  periodLabel: string;
  onSelectJob: (row: JobCostingData) => void;
}

function addOneDayIso(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  if (isNaN(d.getTime())) return ymd;
  d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface SpecReconRow {
  specKey: string;
  label: string;
  paperType: string;
  unit: 'Kg' | 'Mtr';
  outwardQty: number;
  outwardKg: number;
  dprQty: number;
  dprKg: number;
  pendingAllocQty: number;
  pendingAllocKg: number;
  diffQty: number;      // outward - dpr
  diffKg: number;       // outwardKg - dprKg
  netUnexplainedKg: number; // diffKg - pendingAllocKg
}

export default function OutwardVsDprAuditTab({
  periodRows,
  reels,
  fromDate,
  toDate,
  isAllPeriod,
  periodLabel,
  onSelectJob,
}: OutwardVsDprAuditTabProps) {
  const [subTab, setSubTab] = useState<'SPEC_RECON' | 'SUSPICIOUS_JOBS'>('SPEC_RECON');
  const [paperFilter, setPaperFilter] = useState<string>('ALL');
  const [mismatchOnly, setMismatchOnly] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');

  const queryStartIso = isAllPeriod ? '2026-11-01' : (fromDate || '2026-11-01');
  const queryEndExclusiveIso = useMemo(() => {
    const base = toDate || new Date().toISOString().slice(0, 10);
    return addOneDayIso(base);
  }, [toDate]);

  const { data: outwardTxns = [], isLoading: loadingOutward } = useQuery({
    queryKey: ['outwardAuditLight', queryStartIso, queryEndExclusiveIso],
    queryFn: () => getLightweightOutwardTxnsInRange(queryStartIso, queryEndExclusiveIso),
    staleTime: 1000 * 60 * 10,
  });

  const auditData = useMemo(() => {
    const reelsById = new Map<string, any>();
    const reelsByNo = new Map<string, any>();
    (reels || []).forEach((r: any) => {
      if (r.id) reelsById.set(r.id, r);
      if (r.reelNumber) reelsByNo.set(String(r.reelNumber).trim().toUpperCase(), r);
    });

    const specMap = new Map<string, SpecReconRow>();
    const ensureSpec = (
      paperTypeRaw: string,
      reelSizeRaw: number | string,
      bfRaw: string | number,
      gsmRaw: number | string
    ): SpecReconRow => {
      const pt = normalizeReorderPaperType(paperTypeRaw) || 'SK';
      const size = Math.round((Number(reelSizeRaw) || 0) * 100) / 100;
      const bf = pt === 'HDPE' ? '-' : String(bfRaw || '').trim().toUpperCase();
      const gsm = pt === 'HDPE' ? 90 : Math.round((Number(gsmRaw) || 0) * 100) / 100;
      const unit: 'Kg' | 'Mtr' = pt === 'HDPE' ? 'Mtr' : 'Kg';
      const specKey = buildReelSpecKey(pt, size, bf, gsm);
      if (!specMap.has(specKey)) {
        specMap.set(specKey, {
          specKey,
          label: formatReelSpecLabel({ paperType: pt, reelSize: size, bf, gsm }),
          paperType: pt,
          unit,
          outwardQty: 0,
          outwardKg: 0,
          dprQty: 0,
          dprKg: 0,
          pendingAllocQty: 0,
          pendingAllocKg: 0,
          diffQty: 0,
          diffKg: 0,
          netUnexplainedKg: 0,
        });
      }
      return specMap.get(specKey)!;
    };

    // 1. Actual Reel Outward (excluding audit entries & archived reels, matching P&L / Conversion)
    let outPaperKg = 0;
    let outHdpeMtr = 0;
    let outHdpeKg = 0;
    let outTxCount = 0;

    outwardTxns.forEach((tx) => {
      if (tx.isArchived || tx.type !== 'OUTWARD') return;
      if ((tx.notes || '').toLowerCase().includes('audit')) return;
      const reel =
        (tx.reelId ? reelsById.get(tx.reelId) : undefined) ||
        (tx.reelNumber ? reelsByNo.get(String(tx.reelNumber).trim().toUpperCase()) : undefined);
      if (!reel) return;

      const qty = Number(tx.quantity) || 0;
      if (qty <= 0) return;
      outTxCount++;

      const row = ensureSpec(reel.paperType, reel.reelSize, reel.bf, reel.gsm);
      const isHdpe = row.unit === 'Mtr';
      const kgVal = isHdpe && Number(reel.reelSize) > 0 ? hdpeMtrToKg(qty, Number(reel.reelSize)) : qty;

      row.outwardQty += qty;
      row.outwardKg += kgVal;

      if (isHdpe) {
        outHdpeMtr += qty;
        outHdpeKg += kgVal;
      } else {
        outPaperKg += qty;
      }
    });

    // 2. Job Costing DPR Weight vs Pending DPR Allocated Weight
    let dprPaperKg = 0;
    let dprHdpeMtr = 0;
    let dprHdpeKg = 0;
    let dprJobCount = 0;

    let pendingPaperKg = 0;
    let pendingHdpeMtr = 0;
    let pendingHdpeKg = 0;
    let pendingJobCount = 0;

    interface SuspiciousJobItem {
      row: JobCostingData;
      allocKg: number;
      dprKg: number;
      diffKg: number;
      variancePct: number;
      reason: string;
    }
    const suspiciousJobs: SuspiciousJobItem[] = [];

    periodRows.forEach((jc) => {
      const hasDpr = jc.layers.some((l) => l.dprWeight !== null);

      if (hasDpr) {
        dprJobCount++;
        let jobAllocKg = 0;
        let jobDprKg = 0;
        let hasZeroDprLayer = false;

        jc.layers.forEach((l) => {
          const isHdpe = Boolean(l.isHdpe || String(l.paperType || '').toUpperCase().trim() === 'HDPE');
          const rSize = Number(l.reelSize || 0);
          const allocRaw = Number(l.allocatedWeight || 0);
          const allocKg = l.allocatedWeightKg ?? (isHdpe && rSize > 0 ? hdpeMtrToKg(allocRaw, rSize) : allocRaw);
          jobAllocKg += allocKg;

          if (l.dprWeight !== null && l.dprWeight !== undefined) {
            const dprRaw = Number(l.dprWeight) || 0;
            if (dprRaw === 0 && allocRaw > 0) hasZeroDprLayer = true;
            const dprKg = l.dprWeightKg ?? (isHdpe && rSize > 0 ? hdpeMtrToKg(dprRaw, rSize) : dprRaw);
            jobDprKg += dprKg;

            const specRow = ensureSpec(l.paperType || 'SK', rSize, l.bf || '', l.gsm || 0);
            specRow.dprQty += dprRaw;
            specRow.dprKg += dprKg;

            if (isHdpe) {
              dprHdpeMtr += dprRaw;
              dprHdpeKg += dprKg;
            } else {
              dprPaperKg += dprRaw;
            }
          } else if (allocRaw > 0) {
            hasZeroDprLayer = true;
          }
        });

        const ratio = jobAllocKg > 0 ? jobDprKg / jobAllocKg : 1;
        const diffKg = Math.round((jobDprKg - jobAllocKg) * 100) / 100;
        const variancePct = jobAllocKg > 0 ? ((jobDprKg - jobAllocKg) / jobAllocKg) * 100 : 0;
        const manfFullOrMissing =
          jc.manfBoxQty === null || jc.orderBoxQty <= 0 || jc.manfBoxQty >= jc.orderBoxQty * 0.85;

        if (hasZeroDprLayer) {
          suspiciousJobs.push({
            row: jc,
            allocKg: Math.round(jobAllocKg * 10) / 10,
            dprKg: Math.round(jobDprKg * 10) / 10,
            diffKg,
            variancePct,
            reason: 'Layer DPR 0 / Missing',
          });
        } else if (manfFullOrMissing && ratio < 0.85) {
          suspiciousJobs.push({
            row: jc,
            allocKg: Math.round(jobAllocKg * 10) / 10,
            dprKg: Math.round(jobDprKg * 10) / 10,
            diffKg,
            variancePct,
            reason: `DPR ${Math.abs(variancePct).toFixed(0)}% less than Alloc`,
          });
        } else if (ratio > 1.25) {
          suspiciousJobs.push({
            row: jc,
            allocKg: Math.round(jobAllocKg * 10) / 10,
            dprKg: Math.round(jobDprKg * 10) / 10,
            diffKg,
            variancePct,
            reason: `DPR +${variancePct.toFixed(0)}% above Alloc`,
          });
        }
      } else {
        pendingJobCount++;
        jc.layers.forEach((l) => {
          const isHdpe = Boolean(l.isHdpe || String(l.paperType || '').toUpperCase().trim() === 'HDPE');
          const rSize = Number(l.reelSize || 0);
          const allocRaw = Number(l.allocatedWeight || 0);
          if (allocRaw <= 0) return;
          const allocKg = l.allocatedWeightKg ?? (isHdpe && rSize > 0 ? hdpeMtrToKg(allocRaw, rSize) : allocRaw);

          const specRow = ensureSpec(l.paperType || 'SK', rSize, l.bf || '', l.gsm || 0);
          specRow.pendingAllocQty += allocRaw;
          specRow.pendingAllocKg += allocKg;

          if (isHdpe) {
            pendingHdpeMtr += allocRaw;
            pendingHdpeKg += allocKg;
          } else {
            pendingPaperKg += allocRaw;
          }
        });
      }
    });

    const specRows = Array.from(specMap.values())
      .map((r) => {
        const outwardQty = Math.round(r.outwardQty * 10) / 10;
        const outwardKg = Math.round(r.outwardKg * 10) / 10;
        const dprQty = Math.round(r.dprQty * 10) / 10;
        const dprKg = Math.round(r.dprKg * 10) / 10;
        const pendingAllocQty = Math.round(r.pendingAllocQty * 10) / 10;
        const pendingAllocKg = Math.round(r.pendingAllocKg * 10) / 10;
        const diffQty = Math.round((outwardQty - dprQty) * 10) / 10;
        const diffKg = Math.round((outwardKg - dprKg) * 10) / 10;
        const netUnexplainedKg = Math.round((diffKg - pendingAllocKg) * 10) / 10;
        return {
          ...r,
          outwardQty,
          outwardKg,
          dprQty,
          dprKg,
          pendingAllocQty,
          pendingAllocKg,
          diffQty,
          diffKg,
          netUnexplainedKg,
        };
      })
      .sort((a, b) => Math.abs(b.diffKg) - Math.abs(a.diffKg));

    suspiciousJobs.sort((a, b) => Math.abs(b.diffKg) - Math.abs(a.diffKg));

    const outTotalKg = Math.round(outPaperKg + outHdpeKg);
    const dprTotalKg = Math.round(dprPaperKg + dprHdpeKg);
    const pendingTotalKg = Math.round(pendingPaperKg + pendingHdpeKg);
    const totalDiffKg = outTotalKg - dprTotalKg;
    const netUnexplainedKg = totalDiffKg - pendingTotalKg;
    const variancePct = outTotalKg > 0 ? (totalDiffKg / outTotalKg) * 100 : 0;

    return {
      outPaperKg: Math.round(outPaperKg),
      outHdpeMtr: Math.round(outHdpeMtr),
      outHdpeKg: Math.round(outHdpeKg),
      outTotalKg,
      outTxCount,

      dprPaperKg: Math.round(dprPaperKg),
      dprHdpeMtr: Math.round(dprHdpeMtr),
      dprHdpeKg: Math.round(dprHdpeKg),
      dprTotalKg,
      dprJobCount,

      pendingPaperKg: Math.round(pendingPaperKg),
      pendingHdpeMtr: Math.round(pendingHdpeMtr),
      pendingHdpeKg: Math.round(pendingHdpeKg),
      pendingTotalKg,
      pendingJobCount,

      totalDiffKg,
      netUnexplainedKg,
      variancePct,
      specRows,
      suspiciousJobs,
    };
  }, [outwardTxns, reels, periodRows]);

  const filteredSpecRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditData.specRows.filter((r) => {
      if (paperFilter !== 'ALL' && r.paperType !== paperFilter) return false;
      if (mismatchOnly && Math.abs(r.diffKg) < 5) return false;
      if (q && !r.label.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [auditData.specRows, paperFilter, mismatchOnly, search]);

  const handleExportAuditExcel = () => {
    const rows = filteredSpecRows.map((r, idx) => ({
      'S.No': idx + 1,
      'Paper Spec': r.label,
      'Unit': r.unit,
      'Actual Outward Qty': r.outwardQty,
      'Actual Outward (Kg)': r.outwardKg,
      'DPR Weight Qty': r.dprQty,
      'DPR Weight (Kg)': r.dprKg,
      'Diff (Out - DPR) Qty': r.diffQty,
      'Diff (Out - DPR) Kg': r.diffKg,
      'Pending DPR Alloc (Kg)': r.pendingAllocKg,
      'Net Unexplained Gap (Kg)': r.netUnexplainedKg,
    }));
    const safeLabel = periodLabel.replace(/[^a-zA-Z0-9]+/g, '_');
    exportToExcel(rows, `Outward_vs_DPR_Audit_${safeLabel}`);
  };

  if (loadingOutward) {
    return (
      <div className="flex-1 flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
        <span>Loading Reel Outward &amp; DPR Reconciliation for {periodLabel}...</span>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      {/* Top 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
        <div className="bg-card border border-border rounded-xl p-3 shadow-2xs">
          <div className="text-[10px] font-black uppercase text-blue-700 tracking-wider">
            1. Actual Reel Outward ({auditData.outTxCount} entries)
          </div>
          <div className="text-xl font-black text-foreground mt-1">
            {auditData.outTotalKg.toLocaleString('en-IN')} Kg
          </div>
          <div className="text-[11px] text-muted-foreground font-semibold mt-0.5">
            Paper: {auditData.outPaperKg.toLocaleString('en-IN')} Kg
            {auditData.outHdpeMtr > 0 && ` + HDPE: ${auditData.outHdpeMtr.toLocaleString('en-IN')} Mtr (${auditData.outHdpeKg} Kg)`}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-3 shadow-2xs">
          <div className="text-[10px] font-black uppercase text-indigo-700 tracking-wider">
            2. Job Costing DPR Weight ({auditData.dprJobCount} jobs)
          </div>
          <div className="text-xl font-black text-foreground mt-1">
            {auditData.dprTotalKg.toLocaleString('en-IN')} Kg
          </div>
          <div className="text-[11px] text-muted-foreground font-semibold mt-0.5">
            Paper: {auditData.dprPaperKg.toLocaleString('en-IN')} Kg
            {auditData.dprHdpeMtr > 0 && ` + HDPE: ${auditData.dprHdpeMtr.toLocaleString('en-IN')} Mtr (${auditData.dprHdpeKg} Kg)`}
          </div>
        </div>

        <div
          className={cn(
            'border rounded-xl p-3 shadow-2xs',
            Math.abs(auditData.totalDiffKg) > 500
              ? 'bg-amber-50/70 border-amber-300 dark:bg-amber-950/20'
              : 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-950/20'
          )}
        >
          <div className="text-[10px] font-black uppercase text-amber-900 dark:text-amber-300 tracking-wider">
            3. Raw Diff (Outward − DPR)
          </div>
          <div
            className={cn(
              'text-xl font-black mt-1',
              auditData.totalDiffKg >= 0 ? 'text-amber-800 dark:text-amber-300' : 'text-red-700'
            )}
          >
            {auditData.totalDiffKg >= 0 ? '+' : ''}
            {auditData.totalDiffKg.toLocaleString('en-IN')} Kg
            <span className="ml-1.5 text-xs font-bold">
              ({auditData.variancePct >= 0 ? '+' : ''}{auditData.variancePct.toFixed(1)}%)
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground font-semibold mt-0.5">
            {auditData.totalDiffKg > 0
              ? 'Outward zyada hai (Pending DPR ya kam DPR entry)'
              : auditData.totalDiffKg < 0
              ? 'DPR weight Outward se zyada bhara gaya!'
              : '100% Matched!'}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-3 shadow-2xs">
          <div className="text-[10px] font-black uppercase text-slate-600 tracking-wider">
            4. Pending DPR ({auditData.pendingJobCount} jobs) &amp; Net Gap
          </div>
          <div className="text-xl font-black text-foreground mt-1">
            {auditData.pendingTotalKg.toLocaleString('en-IN')} Kg
            <span className="text-xs font-bold text-muted-foreground ml-1.5">Pending Alloc</span>
          </div>
          <div className="text-[11px] font-bold mt-0.5">
            Net Unexplained Gap:{' '}
            <span className={Math.abs(auditData.netUnexplainedKg) > 500 ? 'text-red-600' : 'text-emerald-700'}>
              {auditData.netUnexplainedKg >= 0 ? '+' : ''}
              {auditData.netUnexplainedKg.toLocaleString('en-IN')} Kg
            </span>
          </div>
        </div>
      </div>

      {/* Sub-tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-card p-2.5 rounded-xl border border-border shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex bg-secondary/70 p-0.5 rounded-lg border border-border">
            <button
              type="button"
              onClick={() => setSubTab('SPEC_RECON')}
              className={cn(
                'px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer',
                subTab === 'SPEC_RECON'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Scale className="w-3.5 h-3.5" />
              Spec-Wise Match ({auditData.specRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('SUSPICIOUS_JOBS')}
              className={cn(
                'px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer',
                subTab === 'SUSPICIOUS_JOBS'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-red-700 hover:bg-red-50'
              )}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Suspicious DPR Jobs ({auditData.suspiciousJobs.length})
            </button>
          </div>

          {subTab === 'SPEC_RECON' && (
            <>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search spec..."
                  className="w-full pl-8 pr-2.5 py-1 rounded-lg border border-input bg-background text-xs"
                />
              </div>

              <select
                value={paperFilter}
                onChange={(e) => setPaperFilter(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-input bg-background text-xs font-semibold"
              >
                <option value="ALL">All Types</option>
                <option value="VK">VK</option>
                <option value="SK">SK</option>
                <option value="DUPLEX">DUPLEX</option>
                <option value="HDPE">HDPE</option>
              </select>

              <label className="flex items-center gap-1.5 text-xs font-bold cursor-pointer px-2 py-1 rounded-lg border border-border bg-background">
                <input
                  type="checkbox"
                  checked={mismatchOnly}
                  onChange={(e) => setMismatchOnly(e.target.checked)}
                  className="rounded"
                />
                <span>Mismatch Only (≥5 Kg)</span>
              </label>
            </>
          )}
        </div>

        {subTab === 'SPEC_RECON' && (
          <button
            type="button"
            onClick={handleExportAuditExcel}
            className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Audit Excel
          </button>
        )}
      </div>

      {/* Table */}
      <div className="flex-1 bg-card border border-border rounded-xl overflow-hidden flex flex-col min-h-0">
        <div className="flex-1 overflow-auto">
          {subTab === 'SPEC_RECON' ? (
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-secondary/95 border-b border-border text-[10px] uppercase font-black text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5">Paper Spec</th>
                  <th className="px-3 py-2.5 text-right">Actual Outward</th>
                  <th className="px-3 py-2.5 text-right">DPR Weight Filled</th>
                  <th className="px-3 py-2.5 text-right">Diff (Out − DPR)</th>
                  <th className="px-3 py-2.5 text-right">Pending DPR Alloc</th>
                  <th className="px-3 py-2.5 text-right">Net Unexplained</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredSpecRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-muted-foreground">
                      No matching paper specs found for {periodLabel}.
                    </td>
                  </tr>
                ) : (
                  filteredSpecRows.map((r, idx) => {
                    const isHdpe = r.unit === 'Mtr';
                    const bigGap = Math.abs(r.netUnexplainedKg) >= 200;
                    return (
                      <tr
                        key={r.specKey}
                        className={cn(
                          'hover:bg-muted/40',
                          bigGap && r.netUnexplainedKg < 0 && 'bg-red-50/50 dark:bg-red-950/15'
                        )}
                      >
                        <td className="px-3 py-2 text-center text-muted-foreground font-bold">{idx + 1}</td>
                        <td className="px-3 py-2 font-bold text-foreground whitespace-nowrap">{r.label}</td>
                        <td className="px-3 py-2 text-right font-bold text-blue-700 whitespace-nowrap">
                          {r.outwardQty.toLocaleString('en-IN')} {r.unit}
                          {isHdpe && <span className="text-[10px] text-muted-foreground ml-1">({r.outwardKg} Kg)</span>}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-indigo-700 whitespace-nowrap">
                          {r.dprQty.toLocaleString('en-IN')} {r.unit}
                          {isHdpe && <span className="text-[10px] text-muted-foreground ml-1">({r.dprKg} Kg)</span>}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-right font-black whitespace-nowrap',
                            r.diffKg < -5
                              ? 'text-red-600'
                              : r.diffKg > 5
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          )}
                        >
                          {r.diffQty >= 0 ? '+' : ''}{r.diffQty.toLocaleString('en-IN')} {r.unit}
                          {isHdpe && <span className="text-[10px] ml-1">({r.diffKg >= 0 ? '+' : ''}{r.diffKg} Kg)</span>}
                        </td>
                        <td className="px-3 py-2 text-right text-muted-foreground font-semibold whitespace-nowrap">
                          {r.pendingAllocQty > 0 ? `${r.pendingAllocQty.toLocaleString('en-IN')} ${r.unit}` : '—'}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-right font-black whitespace-nowrap',
                            Math.abs(r.netUnexplainedKg) < 5
                              ? 'text-emerald-700'
                              : r.netUnexplainedKg < 0
                              ? 'text-red-600'
                              : 'text-amber-700'
                          )}
                        >
                          {Math.abs(r.netUnexplainedKg) < 5 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Match
                            </span>
                          ) : (
                            `${r.netUnexplainedKg >= 0 ? '+' : ''}${r.netUnexplainedKg.toLocaleString('en-IN')} Kg`
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-secondary/95 border-b border-border text-[10px] uppercase font-black text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Job Card No</th>
                  <th className="px-3 py-2.5">DPR Date</th>
                  <th className="px-3 py-2.5">Job Name / Customer</th>
                  <th className="px-3 py-2.5 text-right">Order / Manf Box</th>
                  <th className="px-3 py-2.5 text-right">Allocated (Kg)</th>
                  <th className="px-3 py-2.5 text-right">DPR Filled (Kg)</th>
                  <th className="px-3 py-2.5">Flag Reason</th>
                  <th className="px-3 py-2.5 text-center">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {auditData.suspiciousJobs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-emerald-700 font-bold">
                      ✅ No suspicious DPR weight entries detected for {periodLabel}!
                    </td>
                  </tr>
                ) : (
                  auditData.suspiciousJobs.map((item) => (
                    <tr
                      key={item.row.jobCardId}
                      onClick={() => onSelectJob(item.row)}
                      className="hover:bg-red-50/40 cursor-pointer"
                    >
                      <td className="px-3 py-2 font-black text-blue-700 whitespace-nowrap">
                        {item.row.jobCardNo}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {item.row.dprDate || item.row.jobCardDate || '-'}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-foreground">{item.row.jobName}</div>
                        <div className="text-[10px] text-muted-foreground">{item.row.customerName || '-'}</div>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {item.row.orderBoxQty.toLocaleString('en-IN')} /{' '}
                        <b>{item.row.manfBoxQty !== null ? item.row.manfBoxQty.toLocaleString('en-IN') : 'Pending'}</b>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                        {item.allocKg.toLocaleString('en-IN')} Kg
                      </td>
                      <td className="px-3 py-2 text-right font-black text-red-700 whitespace-nowrap">
                        {item.dprKg.toLocaleString('en-IN')} Kg
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-red-100 text-red-800 border border-red-300">
                          {item.reason}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span className="inline-flex items-center gap-1 text-indigo-600 font-bold">
                          <ExternalLink className="w-3.5 h-3.5" /> Check
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
