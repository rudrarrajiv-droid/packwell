import React, { useMemo, useState } from 'react';
import {
  FileText, TrendingUp, TrendingDown, Download, Share2, Check,
  Layers, Scale, ArrowUpDown, Printer, Sparkles
} from 'lucide-react';
import type { JobCostingData } from './jobCostingTypes';
import { exportToExcel } from '../../lib/exportUtils';
import { cn } from '../../lib/utils';

interface PaperPLReportTabProps {
  periodRows: JobCostingData[];
  periodLabel: string;
  loading: boolean;
  onSelectJob: (row: JobCostingData) => void;
  onViewJobCard: (jobCardId: string) => void;
}

type PaperPLFilter = 'ALL' | 'LOSS' | 'PROFIT';
type PaperPLSort = 'LOSS_TO_PROFIT' | 'HIGHEST_PROFIT' | 'LATEST_DATE';

interface PaperPLRow {
  raw: JobCostingData;
  allocatedWtKg: number;
  allocatedVal: number;
  dprWtKg: number;
  dprVal: number;
  weightDiffKg: number; // +ve = Saved (Profit), -ve = Extra used (Loss)
  paperPL: number;      // allocatedVal - dprVal (+ve = Profit, -ve = Loss)
  variancePct: number;
}

function formatDateShort(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const s = String(dateStr).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  return s;
}

export default function PaperPLReportTab({
  periodRows,
  periodLabel,
  loading,
  onSelectJob,
  onViewJobCard,
}: PaperPLReportTabProps) {
  const [filterType, setFilterType] = useState<PaperPLFilter>('ALL');
  const [sortOrder, setSortOrder] = useState<PaperPLSort>('LOSS_TO_PROFIT');
  const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);

  // Strictly DPR-filled jobs ONLY (Pending DPR jobs excluded; once DPR is entered in a month, they appear automatically)
  const dprRows: PaperPLRow[] = useMemo(() => {
    return periodRows
      .filter((r) => r.layers.some((l) => l.dprWeight !== null))
      .map((r) => {
        const allocatedWtKg = Math.round((r.totalAllocatedWeight || 0) * 100) / 100;
        const allocatedVal = Math.round(r.totalAllocatedValue || 0);
        const dprWtKg = Math.round((r.totalDprWeight || 0) * 100) / 100;
        const dprVal = Math.round(r.totalDprValue || 0);
        const weightDiffKg = Math.round((allocatedWtKg - dprWtKg) * 100) / 100;
        const paperPL = allocatedVal - dprVal;
        const variancePct = allocatedVal > 0 ? (paperPL / allocatedVal) * 100 : 0;

        return {
          raw: r,
          allocatedWtKg,
          allocatedVal,
          dprWtKg,
          dprVal,
          weightDiffKg,
          paperPL,
          variancePct,
        };
      });
  }, [periodRows]);

  // Running Monthly Totals across ALL DPR-filled jobs in this period
  const monthlySummary = useMemo(() => {
    let totalBoxQty = 0;
    let totalAllocatedWtKg = 0;
    let totalAllocatedVal = 0;
    let totalDprWtKg = 0;
    let totalDprVal = 0;
    let lossCount = 0;
    let profitCount = 0;
    let totalLossVal = 0;
    let totalProfitVal = 0;

    for (const row of dprRows) {
      totalBoxQty += Number(row.raw.orderBoxQty || 0);
      totalAllocatedWtKg += row.allocatedWtKg;
      totalAllocatedVal += row.allocatedVal;
      totalDprWtKg += row.dprWtKg;
      totalDprVal += row.dprVal;
      if (row.paperPL < 0) {
        lossCount++;
        totalLossVal += Math.abs(row.paperPL);
      } else {
        profitCount++;
        totalProfitVal += row.paperPL;
      }
    }

    totalAllocatedWtKg = Math.round(totalAllocatedWtKg * 100) / 100;
    totalDprWtKg = Math.round(totalDprWtKg * 100) / 100;
    const netWeightDiffKg = Math.round((totalAllocatedWtKg - totalDprWtKg) * 100) / 100;
    const netPaperPL = totalAllocatedVal - totalDprVal;
    const netVariancePct = totalAllocatedVal > 0 ? (netPaperPL / totalAllocatedVal) * 100 : 0;

    return {
      jobCount: dprRows.length,
      totalBoxQty,
      totalAllocatedWtKg,
      totalAllocatedVal,
      totalDprWtKg,
      totalDprVal,
      netWeightDiffKg,
      netPaperPL,
      netVariancePct,
      lossCount,
      profitCount,
      totalLossVal,
      totalProfitVal,
    };
  }, [dprRows]);

  // Filtered + Sorted Rows
  // Default: Highest Paper Loss at top -> Decreasing Loss -> Smallest Profit -> Largest Profit at bottom
  const visibleRows = useMemo(() => {
    const filtered = dprRows.filter((row) => {
      if (filterType === 'LOSS' && row.paperPL >= 0) return false;
      if (filterType === 'PROFIT' && row.paperPL < 0) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortOrder === 'HIGHEST_PROFIT') {
        if (b.paperPL !== a.paperPL) return b.paperPL - a.paperPL;
        return (a.raw.jobCardNo || '').localeCompare(b.raw.jobCardNo || '');
      }
      if (sortOrder === 'LATEST_DATE') {
        const dA = a.raw.dprDate || a.raw.jobCardDate || '';
        const dB = b.raw.dprDate || b.raw.jobCardDate || '';
        if (dB !== dA) return dB.localeCompare(dA);
        return (a.raw.jobCardNo || '').localeCompare(b.raw.jobCardNo || '');
      }
      // Default: LOSS_TO_PROFIT (most negative first -> 0 -> smallest positive -> largest positive)
      if (a.paperPL !== b.paperPL) return a.paperPL - b.paperPL;
      return (a.raw.jobCardNo || '').localeCompare(b.raw.jobCardNo || '');
    });
  }, [dprRows, filterType, sortOrder]);

  // Visible Table Footer Totals (respects Profit/Loss filter pill)
  const visibleTotals = useMemo(() => {
    let boxQty = 0;
    let allocWt = 0;
    let allocVal = 0;
    let dprWt = 0;
    let dprVal = 0;
    for (const r of visibleRows) {
      boxQty += Number(r.raw.orderBoxQty || 0);
      allocWt += r.allocatedWtKg;
      allocVal += r.allocatedVal;
      dprWt += r.dprWtKg;
      dprVal += r.dprVal;
    }
    allocWt = Math.round(allocWt * 100) / 100;
    dprWt = Math.round(dprWt * 100) / 100;
    return {
      boxQty,
      allocWt,
      allocVal,
      dprWt,
      dprVal,
      weightDiff: Math.round((allocWt - dprWt) * 100) / 100,
      paperPL: allocVal - dprVal,
    };
  }, [visibleRows]);

  const handleExportPaperExcel = () => {
    const rows = visibleRows.map((row, idx) => ({
      'S.No': idx + 1,
      'Job Card No': row.raw.jobCardNo,
      'Job Date': formatDateShort(row.raw.jobCardDate),
      'DPR Date': formatDateShort(row.raw.dprDate || row.raw.jobCardDate),
      'Item Name': row.raw.jobName,
      'Customer Name': row.raw.customerName || '',
      'Box Qty (Order)': row.raw.orderBoxQty,
      'Manf Box Qty': row.raw.manfBoxQty ?? '',
      'Total Allocated Weight (Kg)': row.allocatedWtKg,
      'Value of Allocated Weight (₹)': row.allocatedVal,
      'DPR Weight (Kg)': row.dprWtKg,
      'Value of DPR Weight (₹)': row.dprVal,
      'Paper Weight Diff (Kg)': row.weightDiffKg,
      'Paper P/L (₹)': row.paperPL,
      'Paper P/L Status': row.paperPL >= 0 ? 'PROFIT (SAVED)' : 'LOSS (EXTRA USED)',
    }));

    const safeLabel = periodLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    exportToExcel(rows, `Paper_PL_Report_${safeLabel}`);
  };

  const handleCopyWhatsApp = () => {
    const s = monthlySummary;
    const isNetProfit = s.netPaperPL >= 0;
    let text = `*PACKWELL INDIA — PAPER P/L REPORT (${periodLabel})*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `*DPR Completed Jobs:* ${s.jobCount} (${s.lossCount} Loss | ${s.profitCount} Profit)\n`;
    text += `*Paper Lagna Tha (Alloc):* ${s.totalAllocatedWtKg.toLocaleString('en-IN')} Kg | ₹${s.totalAllocatedVal.toLocaleString('en-IN')}\n`;
    text += `*Paper Lag Gaya (DPR):* ${s.totalDprWtKg.toLocaleString('en-IN')} Kg | ₹${s.totalDprVal.toLocaleString('en-IN')}\n`;
    text += `*Weight Diff:* ${s.netWeightDiffKg >= 0 ? '+' : ''}${s.netWeightDiffKg.toLocaleString('en-IN')} Kg\n`;
    text += `*NET PAPER P/L:* ${isNetProfit ? '🟢 PROFIT +' : '🔴 LOSS -'}₹${Math.abs(s.netPaperPL).toLocaleString('en-IN')} (${s.netVariancePct >= 0 ? '+' : ''}${s.netVariancePct.toFixed(1)}%)\n`;

    const topLosses = dprRows
      .filter((r) => r.paperPL < 0)
      .sort((a, b) => a.paperPL - b.paperPL)
      .slice(0, 5);
    if (topLosses.length > 0) {
      text += `━━━━━━━━━━━━━━━━━━━━━\n`;
      text += `*Top Paper Loss Jobs:*\n`;
      topLosses.forEach((r, idx) => {
        text += `${idx + 1}. JC #${r.raw.jobCardNo} (${r.raw.jobName}): -₹${Math.abs(r.paperPL).toLocaleString('en-IN')} (${r.weightDiffKg} Kg)\n`;
      });
    }

    navigator.clipboard.writeText(text);
    setCopiedWhatsapp(true);
    setTimeout(() => setCopiedWhatsapp(false), 2200);
  };

  const isNetProfit = monthlySummary.netPaperPL >= 0;

  return (
    <div className="space-y-4">
      {/* ── Running Monthly Paper P/L Executive Summary Banner (Crisp Light Theme) ── */}
      <div
        className={cn(
          'relative overflow-hidden rounded-2xl border border-l-4 shadow-sm px-5 py-4',
          isNetProfit
            ? 'bg-gradient-to-r from-emerald-50/95 via-white to-blue-50/80 border-emerald-200 border-l-emerald-600'
            : 'bg-gradient-to-r from-rose-50/95 via-white to-amber-50/80 border-rose-200 border-l-rose-600'
        )}
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {/* Primary Net Monthly Paper P/L Highlight */}
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border',
                  isNetProfit
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-rose-100 text-rose-900 border-rose-300'
                )}
              >
                <span
                  className={cn(
                    'w-2 h-2 rounded-full animate-pulse',
                    isNetProfit ? 'bg-emerald-600' : 'bg-rose-600'
                  )}
                />
                Running Monthly Paper P/L • {periodLabel} (DPR Filled Only)
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-black">
                {monthlySummary.jobCount} DPR Jobs • {monthlySummary.lossCount} Loss • {monthlySummary.profitCount} Profit
              </span>
            </div>

            <div className="mt-2 flex items-baseline gap-3 flex-wrap">
              <span
                className={cn(
                  'text-3xl sm:text-4xl font-black tracking-tight',
                  isNetProfit ? 'text-emerald-700' : 'text-rose-700'
                )}
              >
                {isNetProfit ? '+' : '-'}₹{Math.abs(monthlySummary.netPaperPL).toLocaleString('en-IN')}
              </span>
              <span
                className={cn(
                  'px-2.5 py-0.5 rounded-lg text-xs font-black text-white shadow-2xs inline-flex items-center gap-1',
                  isNetProfit ? 'bg-emerald-600' : 'bg-rose-600'
                )}
              >
                {isNetProfit ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                {isNetProfit ? 'PAPER PROFIT' : 'PAPER LOSS'} ({monthlySummary.netVariancePct >= 0 ? '+' : ''}
                {monthlySummary.netVariancePct.toFixed(1)}%)
              </span>
              <span
                className={cn(
                  'px-2.5 py-0.5 rounded-lg text-xs font-black border',
                  monthlySummary.netWeightDiffKg >= 0
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-rose-100 text-rose-800 border-rose-300'
                )}
              >
                {monthlySummary.netWeightDiffKg >= 0 ? '+' : ''}
                {monthlySummary.netWeightDiffKg.toLocaleString('en-IN')} Kg{' '}
                {monthlySummary.netWeightDiffKg >= 0 ? 'Saved' : 'Extra Used'}
              </span>
            </div>

            <div className="mt-1.5 text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Total Loss Jobs: <b className="text-rose-700">-₹{monthlySummary.totalLossVal.toLocaleString('en-IN')}</b> ({monthlySummary.lossCount})
              </span>
              <span className="text-slate-300">•</span>
              <span>
                Total Profit Jobs: <b className="text-emerald-700">+₹{monthlySummary.totalProfitVal.toLocaleString('en-IN')}</b> ({monthlySummary.profitCount})
              </span>
            </div>
          </div>

          {/* Right Running Weight & Value Comparison Cards */}
          <div className="grid grid-cols-2 gap-3 shrink-0">
            {/* Total Paper Lagna Tha (Allocated) */}
            <div className="px-4 py-3 rounded-xl bg-white border border-indigo-200 shadow-2xs min-w-[180px]">
              <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider text-indigo-700">
                <span>Paper Lagna Tha (Alloc)</span>
                <Layers className="w-3.5 h-3.5 text-indigo-500" />
              </div>
              <div className="text-xl font-black text-slate-900 mt-1">
                {monthlySummary.totalAllocatedWtKg.toLocaleString('en-IN')} <span className="text-xs font-bold text-slate-500">Kg</span>
              </div>
              <div className="text-xs font-black text-indigo-700 mt-0.5">
                ₹{monthlySummary.totalAllocatedVal.toLocaleString('en-IN')}
              </div>
            </div>

            {/* Total Paper Lag Gaya (Actual DPR) */}
            <div className="px-4 py-3 rounded-xl bg-white border border-blue-200 shadow-2xs min-w-[180px]">
              <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider text-blue-700">
                <span>Paper Lag Gaya (DPR)</span>
                <Scale className="w-3.5 h-3.5 text-blue-500" />
              </div>
              <div className="text-xl font-black text-slate-900 mt-1">
                {monthlySummary.totalDprWtKg.toLocaleString('en-IN')} <span className="text-xs font-bold text-slate-500">Kg</span>
              </div>
              <div className="text-xs font-black text-blue-700 mt-0.5">
                ₹{monthlySummary.totalDprVal.toLocaleString('en-IN')}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Filter, Sort & Export Bar ── */}
      <div className="bg-card px-4 py-3 rounded-xl border border-border shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterType('ALL')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
              filterType === 'ALL'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-secondary text-muted-foreground hover:text-foreground'
            )}
          >
            All DPR Jobs ({monthlySummary.jobCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('LOSS')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
              filterType === 'LOSS'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20'
            )}
          >
            Only Paper Loss ({monthlySummary.lossCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('PROFIT')}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
              filterType === 'PROFIT'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20'
            )}
          >
            Only Paper Profit ({monthlySummary.profitCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-secondary/60 border border-border rounded-xl px-2.5 py-1.5">
            <ArrowUpDown className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as PaperPLSort)}
              className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer"
            >
              <option value="LOSS_TO_PROFIT">Default: Highest Loss → Highest Profit</option>
              <option value="HIGHEST_PROFIT">Highest Profit First</option>
              <option value="LATEST_DATE">Latest DPR Date First</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleCopyWhatsApp}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer',
              copiedWhatsapp
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-background hover:bg-muted text-foreground border-border'
            )}
          >
            {copiedWhatsapp ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedWhatsapp ? 'Copied!' : 'WhatsApp Summary'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPaperExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Paper P/L</span>
          </button>
        </div>
      </div>

      {/* ── Main Paper P/L Table (Exact 9 Columns + Grand Total Footer) ── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-secondary/70 border-b border-border text-muted-foreground font-black uppercase tracking-wider text-[10.5px]">
                <th className="py-3 px-3.5 w-32">1. Job Card No</th>
                <th className="py-3 px-3 w-28">2. Job Date</th>
                <th className="py-3 px-3.5 min-w-[230px]">3. Item &amp; Customer Name</th>
                <th className="py-3 px-3 text-right w-24">4. Box Qty</th>
                <th className="py-3 px-3 text-right w-32 bg-indigo-50/40">5. Allocated Wt</th>
                <th className="py-3 px-3 text-right w-32 bg-indigo-50/40">6. Alloc. Value</th>
                <th className="py-3 px-3 text-right w-32 bg-blue-50/40">7. DPR Weight</th>
                <th className="py-3 px-3 text-right w-32 bg-blue-50/40">8. DPR Value</th>
                <th className="py-3 px-3.5 text-right w-44">9. Paper P/L (Diff)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-muted-foreground">
                    Loading Paper P/L Report...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-muted-foreground space-y-1.5">
                    <Sparkles className="w-9 h-9 mx-auto text-muted-foreground/40" />
                    <p className="font-bold text-foreground text-sm">
                      No DPR-filled jobs found for {periodLabel}
                    </p>
                    <p className="text-xs">
                      Jaise hi Full Job Costing me kisi job ki DPR weight fill hogi, woh automatically yahan Paper P/L me aa jayegi.
                    </p>
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  const isProfit = row.paperPL >= 0;
                  return (
                    <tr
                      key={row.raw.jobCardId}
                      onClick={() => onSelectJob(row.raw)}
                      className={cn(
                        'cursor-pointer transition-colors hover:bg-muted/40',
                        !isProfit ? 'bg-rose-500/[0.025]' : 'bg-emerald-500/[0.02]'
                      )}
                    >
                      {/* 1. Job Card No */}
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-primary text-xs">
                            #{row.raw.jobCardNo}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onViewJobCard(row.raw.jobCardId);
                            }}
                            className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
                            title="View / Print Job Card"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>

                      {/* 2. Job Date (+ DPR Date) */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-bold text-foreground">
                          {formatDateShort(row.raw.jobCardDate)}
                        </div>
                        {row.raw.dprDate && row.raw.dprDate !== row.raw.jobCardDate && (
                          <div className="text-[10px] font-semibold text-blue-700">
                            DPR: {formatDateShort(row.raw.dprDate)}
                          </div>
                        )}
                      </td>

                      {/* 3. Item Name & Customer Name */}
                      <td className="py-3 px-3.5">
                        <div className="font-black text-foreground leading-snug">
                          {row.raw.jobName}
                        </div>
                        <div className="text-[11px] font-semibold text-muted-foreground mt-0.5">
                          {row.raw.customerName || '—'}
                        </div>
                      </td>

                      {/* 4. Box Qty */}
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="font-black text-foreground">
                          {Number(row.raw.orderBoxQty || 0).toLocaleString('en-IN')}
                        </div>
                        {row.raw.manfBoxQty !== null && (
                          <div className="text-[10px] text-muted-foreground font-semibold">
                            Manf: {row.raw.manfBoxQty.toLocaleString('en-IN')}
                          </div>
                        )}
                      </td>

                      {/* 5. Total Allocated Weight */}
                      <td className="py-3 px-3 text-right font-bold text-slate-900 bg-indigo-50/25 whitespace-nowrap">
                        {row.allocatedWtKg.toLocaleString('en-IN')} Kg
                      </td>

                      {/* 6. Value of Allocated Weight */}
                      <td className="py-3 px-3 text-right font-black text-indigo-900 bg-indigo-50/25 whitespace-nowrap">
                        ₹{row.allocatedVal.toLocaleString('en-IN')}
                      </td>

                      {/* 7. DPR Weight */}
                      <td className="py-3 px-3 text-right font-bold text-slate-900 bg-blue-50/25 whitespace-nowrap">
                        {row.dprWtKg.toLocaleString('en-IN')} Kg
                      </td>

                      {/* 8. Value of DPR Weight */}
                      <td className="py-3 px-3 text-right font-black text-blue-900 bg-blue-50/25 whitespace-nowrap">
                        ₹{row.dprVal.toLocaleString('en-IN')}
                      </td>

                      {/* 9. Paper P/L (Profit / Loss) */}
                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-black text-xs border',
                            isProfit
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-rose-100 text-rose-800 border-rose-300'
                          )}
                        >
                          {isProfit ? (
                            <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
                          )}
                          {isProfit ? '+' : '-'}₹{Math.abs(row.paperPL).toLocaleString('en-IN')}
                        </span>
                        <div
                          className={cn(
                            'text-[10px] font-bold mt-0.5',
                            isProfit ? 'text-emerald-700' : 'text-rose-700'
                          )}
                        >
                          {row.weightDiffKg >= 0 ? '+' : ''}
                          {row.weightDiffKg.toLocaleString('en-IN')} Kg ({row.variancePct >= 0 ? '+' : ''}
                          {row.variancePct.toFixed(1)}%)
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Grand Total Row */}
            {visibleRows.length > 0 && (
              <tfoot>
                <tr className="bg-secondary/80 border-t-2 border-border font-black text-foreground text-xs">
                  <td colSpan={3} className="py-3.5 px-3.5 uppercase tracking-wider">
                    MONTHLY TOTAL ({visibleRows.length} DPR JOBS)
                  </td>
                  <td className="py-3.5 px-3 text-right">
                    {visibleTotals.boxQty.toLocaleString('en-IN')}
                  </td>
                  <td className="py-3.5 px-3 text-right text-indigo-950 bg-indigo-100/40">
                    {visibleTotals.allocWt.toLocaleString('en-IN')} Kg
                  </td>
                  <td className="py-3.5 px-3 text-right text-indigo-950 bg-indigo-100/40">
                    ₹{visibleTotals.allocVal.toLocaleString('en-IN')}
                  </td>
                  <td className="py-3.5 px-3 text-right text-blue-950 bg-blue-100/40">
                    {visibleTotals.dprWt.toLocaleString('en-IN')} Kg
                  </td>
                  <td className="py-3.5 px-3 text-right text-blue-950 bg-blue-100/40">
                    ₹{visibleTotals.dprVal.toLocaleString('en-IN')}
                  </td>
                  <td className="py-3.5 px-3.5 text-right">
                    <span
                      className={cn(
                        'inline-block px-2.5 py-1 rounded-lg font-black text-xs border',
                        visibleTotals.paperPL >= 0
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-rose-600 text-white border-rose-600'
                      )}
                    >
                      {visibleTotals.paperPL >= 0 ? '+' : '-'}₹{Math.abs(visibleTotals.paperPL).toLocaleString('en-IN')}
                    </span>
                    <div
                      className={cn(
                        'text-[10px] font-bold mt-0.5',
                        visibleTotals.weightDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      )}
                    >
                      {visibleTotals.weightDiff >= 0 ? '+' : ''}
                      {visibleTotals.weightDiff.toLocaleString('en-IN')} Kg
                    </div>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
