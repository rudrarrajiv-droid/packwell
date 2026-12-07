import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  Layers,
  Printer,
  Download,
  FileSpreadsheet,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Award,
  Clock,
  Image as ImageIcon,
  Check,
  Loader2,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import type { JobCostingData } from './jobCostingTypes';
import { cn } from '../../lib/utils';

interface MDExecutiveSummaryTabProps {
  periodRows: JobCostingData[];
  periodLabel: string;
  searchActive?: boolean;
  onSelectJob: (row: JobCostingData) => void;
  onLock: () => void;
}

const fmtINR = (val: number): string =>
  Math.round(val || 0).toLocaleString('en-IN');

const fmtSignedINR = (val: number): string => {
  const rounded = Math.round(val || 0);
  return `${rounded >= 0 ? '+' : '-'}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
};

const fmtRsPdf = (val: number, signed: boolean = false): string => {
  const rounded = Math.round(val || 0);
  const abs = Math.abs(rounded).toLocaleString('en-IN');
  if (!signed) return `Rs. ${abs}`;
  return `${rounded >= 0 ? '+' : '-'}Rs. ${abs}`;
};

const fmtKg = (val: number): string =>
  (Math.round((val || 0) * 100) / 100).toLocaleString('en-IN', {
    maximumFractionDigits: 2,
  });

export default function MDExecutiveSummaryTab({
  periodRows,
  periodLabel,
  searchActive = false,
  onSelectJob,
  onLock,
}: MDExecutiveSummaryTabProps) {
  const [showTopDrivers, setShowTopDrivers] = useState(true);
  const [isCopyingImage, setIsCopyingImage] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'IDLE' | 'COPIED' | 'DOWNLOADED'>('IDLE');

  const metrics = useMemo(() => {
    // 1. Full Job Costing (P/L) Aggregates across periodRows
    const totalJobs = periodRows.length;
    let completedCount = 0;
    let pendingCount = 0;
    let profitCount = 0;
    let lossCount = 0;
    let totalSale = 0;
    let totalMfgCost = 0;
    let totalPaperCostInMfg = 0;
    let totalConvCostInMfg = 0;
    let totalMargin5PctInMfg = 0;
    let totalProfitVal = 0;
    let totalLossVal = 0;

    const costedJobs: JobCostingData[] = [];

    for (const r of periodRows) {
      if (r.netProfitLoss === null) {
        pendingCount++;
        continue;
      }
      completedCount++;
      costedJobs.push(r);

      totalSale += Number(r.totalSaleValue || 0);
      totalMfgCost += Number(r.totalManufacturingCost || 0);
      totalPaperCostInMfg += Number(r.totalDprValue || 0);
      totalConvCostInMfg += Number(r.conversionCost || 0);
      totalMargin5PctInMfg += Number(r.scrapAmount || 0);

      if (r.netProfitLoss >= 0) {
        profitCount++;
        totalProfitVal += r.netProfitLoss;
      } else {
        lossCount++;
        totalLossVal += Math.abs(r.netProfitLoss);
      }
    }

    const netOverallPL = totalSale - totalMfgCost;
    const netMarginPct = totalSale > 0 ? (netOverallPL / totalSale) * 100 : 0;
    const profitJobPct = completedCount > 0 ? (profitCount / completedCount) * 100 : 0;
    const lossJobPct = completedCount > 0 ? (lossCount / completedCount) * 100 : 0;

    // 2. Paper P/L Monthly Aggregates (DPR-completed jobs, matching PaperPLReportTab)
    const dprJobs = periodRows.filter((r) => r.layers.some((l) => l.dprWeight !== null));
    const paperJobCount = dprJobs.length;
    let paperProfitCount = 0;
    let paperLossCount = 0;
    let paperAllocWtKg = 0;
    let paperAllocVal = 0;
    let paperDprWtKg = 0;
    let paperDprVal = 0;
    let paperProfitVal = 0;
    let paperLossVal = 0;

    for (const r of dprJobs) {
      const allocWt = Number(r.totalAllocatedWeight || 0);
      const allocVal = Math.round(r.totalAllocatedValue || 0);
      const dprWt = Number(r.totalDprWeight || 0);
      const dprVal = Math.round(r.totalDprValue || 0);
      const paperPL = allocVal - dprVal;

      paperAllocWtKg += allocWt;
      paperAllocVal += allocVal;
      paperDprWtKg += dprWt;
      paperDprVal += dprVal;

      if (paperPL >= 0) {
        paperProfitCount++;
        paperProfitVal += paperPL;
      } else {
        paperLossCount++;
        paperLossVal += Math.abs(paperPL);
      }
    }

    paperAllocWtKg = Math.round(paperAllocWtKg * 100) / 100;
    paperDprWtKg = Math.round(paperDprWtKg * 100) / 100;
    const paperWeightDiffKg = Math.round((paperAllocWtKg - paperDprWtKg) * 100) / 100;
    const paperNetPL = paperAllocVal - paperDprVal;
    const paperWeightDiffPct = paperAllocWtKg > 0 ? (paperWeightDiffKg / paperAllocWtKg) * 100 : 0;
    const paperValueDiffPct = paperAllocVal > 0 ? (paperNetPL / paperAllocVal) * 100 : 0;
    const paperProfitJobPct = paperJobCount > 0 ? (paperProfitCount / paperJobCount) * 100 : 0;
    const paperLossJobPct = paperJobCount > 0 ? (paperLossCount / paperJobCount) * 100 : 0;

    // 3. Top 5 Profitable & Top 5 Loss Jobs
    const topProfitJobs = [...costedJobs]
      .filter((r) => (r.netProfitLoss ?? 0) >= 0)
      .sort((a, b) => (b.netProfitLoss ?? 0) - (a.netProfitLoss ?? 0))
      .slice(0, 5);

    const topLossJobs = [...costedJobs]
      .filter((r) => (r.netProfitLoss ?? 0) < 0)
      .sort((a, b) => (a.netProfitLoss ?? 0) - (b.netProfitLoss ?? 0))
      .slice(0, 5);

    return {
      totalJobs,
      completedCount,
      pendingCount,
      profitCount,
      lossCount,
      profitJobPct,
      lossJobPct,
      totalSale,
      totalMfgCost,
      totalPaperCostInMfg,
      totalConvCostInMfg,
      totalMargin5PctInMfg,
      totalProfitVal,
      totalLossVal,
      netOverallPL,
      netMarginPct,
      paperJobCount,
      paperProfitCount,
      paperLossCount,
      paperProfitJobPct,
      paperLossJobPct,
      paperAllocWtKg,
      paperAllocVal,
      paperDprWtKg,
      paperDprVal,
      paperWeightDiffKg,
      paperWeightDiffPct,
      paperNetPL,
      paperValueDiffPct,
      paperProfitVal,
      paperLossVal,
      topProfitJobs,
      topLossJobs,
    };
  }, [periodRows]);

  const isOverallProfit = metrics.netOverallPL >= 0;
  const isPaperProfit = metrics.paperNetPL >= 0;
  const safeFileSuffix = periodLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');

  const handleCopyWhatsAppImage = async () => {
    const element = document.getElementById('md-executive-summary-printable');
    if (!element) return;

    setIsCopyingImage(true);
    setCopyStatus('IDLE');

    const prevWidth = element.style.width;
    const prevMaxWidth = element.style.maxWidth;

    try {
      // Lock clean desktop card width so both Executive Cards render side-by-side in the image
      element.style.width = '1120px';
      element.style.maxWidth = '1120px';

      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));

      const canvas = await html2canvas(element, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        allowTaint: true,
        logging: false,
        scrollX: 0,
        scrollY: 0,
        ignoreElements: (el) =>
          el instanceof HTMLElement && el.classList.contains('no-whatsapp-capture'),
      });

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
      );

      if (!blob) throw new Error('Unable to generate PNG image.');

      let copiedToClipboard = false;
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function' &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          copiedToClipboard = true;
        } catch (clipErr) {
          console.warn('Clipboard image write blocked, falling back to PNG download:', clipErr);
        }
      }

      if (copiedToClipboard) {
        setCopyStatus('COPIED');
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `MD_Executive_Summary_${safeFileSuffix}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        setCopyStatus('DOWNLOADED');
      }

      setTimeout(() => setCopyStatus('IDLE'), 3500);
    } catch (err: any) {
      console.error('WhatsApp image capture error:', err);
      alert('Failed to capture image: ' + (err?.message || 'Unknown error'));
    } finally {
      element.style.width = prevWidth;
      element.style.maxWidth = prevMaxWidth;
      setIsCopyingImage(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPDF = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const todayStr = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    // Clean Light Executive Header Banner
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, pageW, 25, 'F');
    doc.setFillColor(29, 78, 216);
    doc.rect(0, 0, pageW, 2.2, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(0, 25, pageW, 25);

    doc.setTextColor(29, 78, 216);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('PACKWELL INDIA  •  EXECUTIVE MANAGEMENT SUMMARY', 12, 8);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`Monthly Business & Paper Performance — ${periodLabel}`, 12, 15.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Evaluated Jobs: ${metrics.completedCount} Completed (${metrics.pendingCount} Pending)   |   Report Date: ${todayStr}`,
      12,
      21
    );

    // Overall Verdict Pill on right of banner
    const verdictLabel = `${isOverallProfit ? 'NET PROFIT' : 'NET LOSS'}: ${fmtRsPdf(
      metrics.netOverallPL,
      true
    )} (${metrics.netMarginPct >= 0 ? '+' : ''}${metrics.netMarginPct.toFixed(1)}%)`;
    doc.setFillColor(isOverallProfit ? 22 : 220, isOverallProfit ? 163 : 38, isOverallProfit ? 74 : 38);
    doc.roundedRect(pageW - 94, 6, 82, 13, 2, 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(verdictLabel, pageW - 53, 14, { align: 'center' });

    const halfW = (pageW - 30) / 2;

    // Section 1: Full Job Costing Summary Table (Left Column)
    autoTable(doc, {
      startY: 31,
      margin: { left: 12, right: pageW - (12 + halfW) },
      tableWidth: halfW,
      head: [['1. FULL JOB COSTING (P/L) SUMMARY', 'VALUE']],
      body: [
        [
          'Total Period Jobs / Completed',
          `${metrics.totalJobs} Jobs (${metrics.completedCount} Costed, ${metrics.pendingCount} Pending)`,
        ],
        [
          'Profitable Jobs (Count & %)',
          `${metrics.profitCount} Jobs (${metrics.profitJobPct.toFixed(1)}%)  |  ${fmtRsPdf(metrics.totalProfitVal, true)}`,
        ],
        [
          'Loss-Making Jobs (Count & %)',
          `${metrics.lossCount} Jobs (${metrics.lossJobPct.toFixed(1)}%)  |  -${fmtRsPdf(metrics.totalLossVal)}`,
        ],
        ['Total Sale Value (Completed Jobs)', fmtRsPdf(metrics.totalSale)],
        ['Total Actual Mfg Cost (Paper + Conv + 5%)', fmtRsPdf(metrics.totalMfgCost)],
        [
          'NET OPERATING P/L (Sale - Mfg Cost)',
          `${fmtRsPdf(metrics.netOverallPL, true)}  (${metrics.netMarginPct >= 0 ? '+' : ''}${metrics.netMarginPct.toFixed(1)}% Margin)`,
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [29, 78, 216], textColor: 255, fontSize: 9.5, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8.8, cellPadding: 2.6, textColor: [30, 41, 59] },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: halfW * 0.52 },
        1: { halign: 'right', fontStyle: 'bold', cellWidth: halfW * 0.48 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === 5) {
          data.cell.styles.fillColor = isOverallProfit ? [220, 252, 231] : [254, 226, 226];
          data.cell.styles.textColor = isOverallProfit ? [21, 128, 61] : [185, 28, 28];
          data.cell.styles.fontSize = 9.5;
        }
      },
    });

    // Section 2: Paper P/L Summary Table (Right Column)
    autoTable(doc, {
      startY: 31,
      margin: { left: 18 + halfW, right: 12 },
      tableWidth: halfW,
      head: [['2. PAPER P/L REPORT (ACTUAL vs. STANDARD)', 'WEIGHT / VALUE']],
      body: [
        ['DPR Verified Jobs Evaluated', `${metrics.paperJobCount} Jobs`],
        [
          'Estimated Paper Requirement (Allocated)',
          `${fmtKg(metrics.paperAllocWtKg)} Kg  |  ${fmtRsPdf(metrics.paperAllocVal)}`,
        ],
        [
          'Actual Paper Consumed (DPR)',
          `${fmtKg(metrics.paperDprWtKg)} Kg  |  ${fmtRsPdf(metrics.paperDprVal)}`,
        ],
        [
          'Net Paper Weight Variance',
          `${metrics.paperWeightDiffKg >= 0 ? '+' : ''}${fmtKg(metrics.paperWeightDiffKg)} Kg (${
            metrics.paperWeightDiffPct >= 0 ? '+' : ''
          }${metrics.paperWeightDiffPct.toFixed(1)}%)`,
        ],
        [
          'Paper Profit Jobs / Loss Jobs (%)',
          `${metrics.paperProfitCount} Saved (${metrics.paperProfitJobPct.toFixed(1)}%)  |  ${
            metrics.paperLossCount
          } Excess (${metrics.paperLossJobPct.toFixed(1)}%)`,
        ],
        [
          'NET PAPER P/L VALUE & %',
          `${fmtRsPdf(metrics.paperNetPL, true)}  (${metrics.paperValueDiffPct >= 0 ? '+' : ''}${metrics.paperValueDiffPct.toFixed(1)}%)`,
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [4, 120, 87], textColor: 255, fontSize: 9.5, fontStyle: 'bold' },
      bodyStyles: { fontSize: 8.8, cellPadding: 2.6, textColor: [30, 41, 59] },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: halfW * 0.52 },
        1: { halign: 'right', fontStyle: 'bold', cellWidth: halfW * 0.48 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === 5) {
          data.cell.styles.fillColor = isPaperProfit ? [220, 252, 231] : [254, 226, 226];
          data.cell.styles.textColor = isPaperProfit ? [21, 128, 61] : [185, 28, 28];
          data.cell.styles.fontSize = 9.5;
        }
      },
    });

    const afterTopY = Math.max((doc as any).lastAutoTable.finalY || 99, 97) + 7;

    if (showTopDrivers && (metrics.topProfitJobs.length > 0 || metrics.topLossJobs.length > 0)) {
      autoTable(doc, {
        startY: afterTopY,
        margin: { left: 12, right: pageW - (12 + halfW) },
        tableWidth: halfW,
        head: [['TOP 5 PROFITABLE JOBS', 'Sale', 'Mfg Cost', 'Profit']],
        body:
          metrics.topProfitJobs.length > 0
            ? metrics.topProfitJobs.map((r) => [
                `#${r.jobCardNo} - ${(r.jobName || '').slice(0, 26)}`,
                fmtRsPdf(r.totalSaleValue || 0),
                fmtRsPdf(r.totalManufacturingCost || 0),
                fmtRsPdf(r.netProfitLoss || 0, true),
              ])
            : [['No profitable jobs recorded in this period.', '-', '-', '-']],
        theme: 'striped',
        headStyles: { fillColor: [21, 128, 61], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
        bodyStyles: { fontSize: 8, cellPadding: 2 },
        columnStyles: {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right', fontStyle: 'bold', textColor: [21, 128, 61] },
        },
      });

      autoTable(doc, {
        startY: afterTopY,
        margin: { left: 18 + halfW, right: 12 },
        tableWidth: halfW,
        head: [['TOP 5 LOSS / ATTENTION JOBS', 'Sale', 'Mfg Cost', 'Loss']],
        body:
          metrics.topLossJobs.length > 0
            ? metrics.topLossJobs.map((r) => [
                `#${r.jobCardNo} - ${(r.jobName || '').slice(0, 26)}`,
                fmtRsPdf(r.totalSaleValue || 0),
                fmtRsPdf(r.totalManufacturingCost || 0),
                fmtRsPdf(r.netProfitLoss || 0, true),
              ])
            : [['No loss-making jobs recorded in this period.', '-', '-', '-']],
        theme: 'striped',
        headStyles: { fillColor: [185, 28, 28], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
        bodyStyles: { fontSize: 8, cellPadding: 2 },
        columnStyles: {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right', fontStyle: 'bold', textColor: [185, 28, 28] },
        },
      });
    }

    // Footer Signature Strip
    doc.setDrawColor(203, 213, 225);
    doc.line(12, pageH - 18, pageW - 12, pageH - 18);
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Prepared By: Plant Costing & Management', 12, pageH - 10);
    doc.text('Reviewed By (MD / Director): ________________________', pageW - 12, pageH - 10, {
      align: 'right',
    });

    doc.save(`MD_Executive_Summary_${safeFileSuffix}.pdf`);
  };

  const handleExportExcel = () => {
    const summaryRows: any[][] = [
      ['PACKWELL INDIA — MD MONTHLY EXECUTIVE SUMMARY'],
      [`Period: ${periodLabel}`, `Generated: ${new Date().toLocaleDateString('en-GB')}`],
      [],
      ['1. FULL JOB COSTING (P/L) SUMMARY', 'VALUE', 'NOTES / BREAKDOWN'],
      ['Total Period Jobs', metrics.totalJobs, `${metrics.completedCount} Completed (Costed), ${metrics.pendingCount} Pending`],
      ['Profitable Jobs', metrics.profitCount, `${metrics.profitJobPct.toFixed(1)}% of Completed Jobs | +₹${fmtINR(metrics.totalProfitVal)}`],
      ['Loss-Making Jobs', metrics.lossCount, `${metrics.lossJobPct.toFixed(1)}% of Completed Jobs | -₹${fmtINR(metrics.totalLossVal)}`],
      ['Total Sale Value (₹)', Math.round(metrics.totalSale), 'Completed Jobs Sale Value'],
      [
        'Total Actual Manufacturing Cost (₹)',
        Math.round(metrics.totalMfgCost),
        `Paper ₹${fmtINR(metrics.totalPaperCostInMfg)} + Conv ₹${fmtINR(metrics.totalConvCostInMfg)} + 5% ₹${fmtINR(metrics.totalMargin5PctInMfg)}`,
      ],
      [
        'Net Operating P/L Difference (₹)',
        Math.round(metrics.netOverallPL),
        `${isOverallProfit ? 'NET PROFIT' : 'NET LOSS'} (${metrics.netMarginPct >= 0 ? '+' : ''}${metrics.netMarginPct.toFixed(1)}% of Sale)`,
      ],
      [],
      ['2. PAPER P/L SUMMARY (ACTUAL vs. STANDARD)', 'WEIGHT / VALUE', 'VARIANCE / %'],
      ['DPR Verified Jobs Evaluated', metrics.paperJobCount, 'Jobs with DPR weight recorded'],
      ['Estimated Paper Requirement — Weight (Kg)', metrics.paperAllocWtKg, `Standard Value: ₹${fmtINR(metrics.paperAllocVal)}`],
      ['Actual Paper Consumed (DPR) — Weight (Kg)', metrics.paperDprWtKg, `Actual Value: ₹${fmtINR(metrics.paperDprVal)}`],
      [
        'Net Paper Weight Variance (Kg)',
        metrics.paperWeightDiffKg,
        `${metrics.paperWeightDiffKg >= 0 ? 'Saved Within Norm' : 'Excess Consumption'} (${metrics.paperWeightDiffPct >= 0 ? '+' : ''}${metrics.paperWeightDiffPct.toFixed(1)}%)`,
      ],
      [
        'Net Paper Value P/L (₹)',
        metrics.paperNetPL,
        `${isPaperProfit ? 'FAVORABLE (Saved)' : 'ADVERSE (Excess)'} (${metrics.paperValueDiffPct >= 0 ? '+' : ''}${metrics.paperValueDiffPct.toFixed(1)}%)`,
      ],
      [
        'Paper Profit Jobs (Within Estimate)',
        metrics.paperProfitCount,
        `${metrics.paperProfitJobPct.toFixed(1)}% of DPR Jobs | +₹${fmtINR(metrics.paperProfitVal)}`,
      ],
      [
        'Paper Loss Jobs (Excess Consumed)',
        metrics.paperLossCount,
        `${metrics.paperLossJobPct.toFixed(1)}% of DPR Jobs | -₹${fmtINR(metrics.paperLossVal)}`,
      ],
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 42 }, { wch: 20 }, { wch: 54 }];

    const detailRows = periodRows.map((r, idx) => {
      const allocVal = Math.round(r.totalAllocatedValue || 0);
      const dprVal = Math.round(r.totalDprValue || 0);
      const hasDpr = r.layers.some((l) => l.dprWeight !== null);
      return {
        'S.No': idx + 1,
        'Job Card No': r.jobCardNo,
        Date: r.dprDate || r.jobCardDate,
        Customer: r.customerName || '',
        'Item Name': r.jobName,
        'Box Qty': r.manfBoxQty ?? r.orderBoxQty,
        'Sale Value (₹)': r.totalSaleValue ?? 'Pending',
        'Actual Mfg Cost (₹)': hasDpr ? Math.round(r.totalManufacturingCost) : 'Pending',
        'Net Job P/L (₹)': r.netProfitLoss ?? 'Pending',
        'Estimated Paper Wt (Kg)': Math.round((r.totalAllocatedWeight || 0) * 100) / 100,
        'Estimated Paper Val (₹)': allocVal,
        'Actual DPR Wt (Kg)': hasDpr ? Math.round((r.totalDprWeight || 0) * 100) / 100 : 'Pending',
        'Actual DPR Val (₹)': hasDpr ? dprVal : 'Pending',
        'Paper Variance P/L (₹)': hasDpr ? allocVal - dprVal : 'Pending',
      };
    });

    const wsDetails = XLSX.utils.json_to_sheet(detailRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, 'MD Executive Summary');
    XLSX.utils.book_append_sheet(wb, wsDetails, 'Job-Wise Details');
    XLSX.writeFile(wb, `MD_Executive_Summary_${safeFileSuffix}.xlsx`);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden print:block print:h-auto print:overflow-visible">
      {/* Compact Executive Toolbar */}
      <div className="bg-card px-3 py-2 rounded-xl border border-border shadow-2xs flex flex-wrap items-center justify-between gap-2 shrink-0 no-print">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-900 border border-blue-200 text-xs font-black tracking-wide inline-flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-blue-700" />
            MD Monthly Executive Summary
          </span>
          <span className="text-xs font-bold text-muted-foreground">• {periodLabel}</span>
          {searchActive && (
            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
              Search Filter Active
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-secondary/40 text-[11px] font-semibold cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showTopDrivers}
              onChange={(e) => setShowTopDrivers(e.target.checked)}
              className="rounded border-input"
            />
            Show Top 5 Profit / Loss
          </label>

          <button
            type="button"
            onClick={handleCopyWhatsAppImage}
            disabled={isCopyingImage}
            className={cn(
              'px-3 py-1.5 rounded-lg text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors disabled:opacity-60',
              copyStatus === 'COPIED' || copyStatus === 'DOWNLOADED'
                ? 'bg-emerald-700'
                : 'bg-[#16a34a] hover:bg-[#15803d]'
            )}
            title="Capture exact visual card as PNG image for WhatsApp"
          >
            {isCopyingImage ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : copyStatus !== 'IDLE' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <ImageIcon className="w-3.5 h-3.5" />
            )}
            <span>
              {isCopyingImage
                ? 'Capturing...'
                : copyStatus === 'COPIED'
                ? 'Image Copied! Paste in WhatsApp (Ctrl+V)'
                : copyStatus === 'DOWNLOADED'
                ? 'PNG Saved — Attach in WhatsApp'
                : 'Copy WhatsApp Image'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPDF}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>

          <button
            type="button"
            onClick={onLock}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            title="Lock & Hide MD Summary"
          >
            <Lock className="w-3.5 h-3.5" />
            Lock
          </button>
        </div>
      </div>

      {/* Scrollable Screen View / Crisp 1-Page Executive Sheet (Also captured for WhatsApp Image & Print) */}
      <div className="flex-1 overflow-y-auto pr-0.5 print:overflow-visible print:p-0">
        <div
          id="md-executive-summary-printable"
          className="bg-white text-slate-900 rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4 print:p-0 print:border-none print:shadow-none print:space-y-3"
        >
          {/* Clean Light Executive Corporate Banner */}
          <div className="rounded-xl border border-slate-200 border-t-4 border-t-blue-700 bg-gradient-to-r from-slate-50 via-white to-blue-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 print:rounded-md print:px-3 print:py-2.5">
            <div>
              <div className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-700">
                Packwell India • Executive Management Summary
              </div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight text-slate-900 leading-tight mt-0.5">
                Monthly Business &amp; Paper Performance — {periodLabel}
              </h2>
              <p className="text-[11px] text-slate-600 mt-0.5 font-medium">
                Evaluated Jobs: <b className="text-slate-900">{metrics.completedCount}</b> Completed (Costed)
                {metrics.pendingCount > 0 ? ` • ${metrics.pendingCount} Pending` : ''} • Report Date:{' '}
                {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </p>
            </div>

            <div
              className={cn(
                'px-4 py-2 rounded-lg text-right border shadow-2xs',
                isOverallProfit
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              )}
            >
              <div
                className={cn(
                  'text-[10px] font-black uppercase tracking-wider',
                  isOverallProfit ? 'text-emerald-700' : 'text-rose-700'
                )}
              >
                Overall Net Operating P/L
              </div>
              <div
                className={cn(
                  'text-xl sm:text-2xl font-black leading-none mt-0.5',
                  isOverallProfit ? 'text-emerald-700' : 'text-rose-700'
                )}
              >
                {fmtSignedINR(metrics.netOverallPL)}
              </div>
              <div className="text-[11px] font-bold mt-0.5">
                {isOverallProfit ? 'Net Profit Margin' : 'Net Loss Margin'}:{' '}
                {metrics.netMarginPct >= 0 ? '+' : ''}
                {metrics.netMarginPct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* TWO SIDE-BY-SIDE SCORECARD CARDS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print:grid-cols-2 print:gap-3">
            {/* LEFT CARD: 1. FULL JOB COSTING (P/L) */}
            <div className="rounded-xl border border-blue-200 overflow-hidden bg-white flex flex-col shadow-2xs">
              <div className="bg-blue-700 text-white px-4 py-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4" />
                  <h3 className="text-sm font-black uppercase tracking-wide">
                    1. Full Job Costing (P/L)
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded bg-white/20 text-[11px] font-bold">
                  {metrics.totalJobs} Total Jobs
                </span>
              </div>

              <div className="p-4 space-y-3.5 flex-1 print:p-3 print:space-y-2.5">
                {/* 3 Big Pill Boxes */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Costed Jobs</div>
                    <div className="text-xl font-black text-slate-900 mt-0.5">{metrics.completedCount}</div>
                    {metrics.pendingCount > 0 ? (
                      <div className="text-[10px] font-semibold text-amber-700 inline-flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5" /> {metrics.pendingCount} Pending
                      </div>
                    ) : (
                      <div className="text-[10px] font-semibold text-slate-500">100% Costed</div>
                    )}
                  </div>

                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-emerald-700">Profitable Jobs</div>
                    <div className="text-xl font-black text-emerald-700 mt-0.5">
                      {metrics.profitCount}{' '}
                      <span className="text-xs font-bold">({metrics.profitJobPct.toFixed(0)}%)</span>
                    </div>
                    <div className="text-[10px] font-bold text-emerald-800">
                      +₹{fmtINR(metrics.totalProfitVal)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-rose-700">Loss-Making Jobs</div>
                    <div className="text-xl font-black text-rose-700 mt-0.5">
                      {metrics.lossCount}{' '}
                      <span className="text-xs font-bold">({metrics.lossJobPct.toFixed(0)}%)</span>
                    </div>
                    <div className="text-[10px] font-bold text-rose-800">
                      -₹{fmtINR(metrics.totalLossVal)}
                    </div>
                  </div>
                </div>

                {/* Profit vs Loss Ratio Bar */}
                <div>
                  <div className="flex justify-between text-[10px] font-bold mb-1">
                    <span className="text-emerald-700">
                      Profitable Jobs: {metrics.profitJobPct.toFixed(1)}%
                    </span>
                    <span className="text-rose-700">
                      Loss-Making Jobs: {metrics.lossJobPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-rose-200 overflow-hidden flex">
                    <div
                      className="bg-emerald-600 h-full"
                      style={{ width: `${Math.min(100, Math.max(0, metrics.profitJobPct))}%` }}
                    />
                  </div>
                </div>

                {/* Sale vs Cost Comparison Table */}
                <table className="w-full text-xs border-collapse">
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="py-2 font-semibold text-slate-600">
                        Total Sale Value (Completed Jobs)
                      </td>
                      <td className="py-2 text-right font-black text-indigo-700 text-sm">
                        ₹{fmtINR(metrics.totalSale)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 text-slate-600">
                        <span className="font-semibold block">Total Actual Manufacturing Cost</span>
                        <span className="text-[10px] text-slate-500">
                          Paper ₹{fmtINR(metrics.totalPaperCostInMfg)} + Conv ₹
                          {fmtINR(metrics.totalConvCostInMfg)} + 5% ₹{fmtINR(metrics.totalMargin5PctInMfg)}
                        </span>
                      </td>
                      <td className="py-2 text-right font-black text-slate-800 text-sm align-top">
                        ₹{fmtINR(metrics.totalMfgCost)}
                      </td>
                    </tr>
                    <tr
                      className={cn(
                        isOverallProfit ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'
                      )}
                    >
                      <td className="py-2.5 px-2.5 font-black uppercase text-xs rounded-l-lg">
                        Net Operating Difference ({isOverallProfit ? 'Profit' : 'Loss'})
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-black text-base rounded-r-lg">
                        {fmtSignedINR(metrics.netOverallPL)}{' '}
                        <span className="text-xs font-bold">
                          ({metrics.netMarginPct >= 0 ? '+' : ''}
                          {metrics.netMarginPct.toFixed(1)}%)
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* RIGHT CARD: 2. PAPER P/L SUMMARY */}
            <div className="rounded-xl border border-emerald-200 overflow-hidden bg-white flex flex-col shadow-2xs">
              <div className="bg-emerald-700 text-white px-4 py-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4" />
                  <h3 className="text-sm font-black uppercase tracking-wide">
                    2. Paper P/L Summary (Actual vs. Standard)
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded bg-white/20 text-[11px] font-bold">
                  {metrics.paperJobCount} DPR Jobs
                </span>
              </div>

              <div className="p-4 space-y-3.5 flex-1 print:p-3 print:space-y-2.5">
                {/* 3 Big Pill Boxes */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-slate-500">DPR Verified</div>
                    <div className="text-xl font-black text-slate-900 mt-0.5">{metrics.paperJobCount}</div>
                    <div className="text-[10px] font-semibold text-slate-500">Weight Audited</div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-emerald-700">
                      Paper Profit Jobs
                    </div>
                    <div className="text-xl font-black text-emerald-700 mt-0.5">
                      {metrics.paperProfitCount}{' '}
                      <span className="text-xs font-bold">({metrics.paperProfitJobPct.toFixed(0)}%)</span>
                    </div>
                    <div className="text-[10px] font-bold text-emerald-800">
                      +₹{fmtINR(metrics.paperProfitVal)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-center">
                    <div className="text-[10px] font-bold uppercase text-rose-700">
                      Paper Loss Jobs
                    </div>
                    <div className="text-xl font-black text-rose-700 mt-0.5">
                      {metrics.paperLossCount}{' '}
                      <span className="text-xs font-bold">({metrics.paperLossJobPct.toFixed(0)}%)</span>
                    </div>
                    <div className="text-[10px] font-bold text-rose-800">
                      -₹{fmtINR(metrics.paperLossVal)}
                    </div>
                  </div>
                </div>

                {/* Paper Profit vs Loss Ratio Bar */}
                <div>
                  <div className="flex justify-between text-[10px] font-bold mb-1">
                    <span className="text-emerald-700">
                      Within Standard (Saved): {metrics.paperProfitJobPct.toFixed(1)}%
                    </span>
                    <span className="text-rose-700">
                      Excess Consumption: {metrics.paperLossJobPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-rose-200 overflow-hidden flex">
                    <div
                      className="bg-emerald-600 h-full"
                      style={{ width: `${Math.min(100, Math.max(0, metrics.paperProfitJobPct))}%` }}
                    />
                  </div>
                </div>

                {/* Weight & Value Comparison Table */}
                <table className="w-full text-xs border-collapse">
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="py-2 font-semibold text-slate-600">
                        Estimated Paper Requirement (Allocated)
                      </td>
                      <td className="py-2 text-right font-black text-slate-900">
                        {fmtKg(metrics.paperAllocWtKg)} Kg{' '}
                        <span className="text-indigo-700 font-bold">
                          • ₹{fmtINR(metrics.paperAllocVal)}
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-semibold text-slate-600">
                        Actual Paper Consumed (DPR)
                      </td>
                      <td className="py-2 text-right font-black text-slate-900">
                        {fmtKg(metrics.paperDprWtKg)} Kg{' '}
                        <span className="text-blue-700 font-bold">
                          • ₹{fmtINR(metrics.paperDprVal)}
                        </span>
                      </td>
                    </tr>
                    <tr
                      className={cn(
                        isPaperProfit ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'
                      )}
                    >
                      <td className="py-2.5 px-2.5 font-black uppercase text-xs rounded-l-lg">
                        <span className="block">
                          Net Paper Variance ({isPaperProfit ? 'Favorable / Saved' : 'Adverse / Excess'})
                        </span>
                        <span className="text-[10px] font-bold normal-case">
                          Weight Variance: {metrics.paperWeightDiffKg >= 0 ? '+' : ''}
                          {fmtKg(metrics.paperWeightDiffKg)} Kg (
                          {metrics.paperWeightDiffPct >= 0 ? '+' : ''}
                          {metrics.paperWeightDiffPct.toFixed(1)}%)
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-black text-base rounded-r-lg">
                        {fmtSignedINR(metrics.paperNetPL)}{' '}
                        <span className="text-xs font-bold">
                          ({metrics.paperValueDiffPct >= 0 ? '+' : ''}
                          {metrics.paperValueDiffPct.toFixed(1)}%)
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* BOTTOM SECTION: TOP 5 PROFIT & TOP 5 LOSS JOBS */}
          {showTopDrivers && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print:grid-cols-2 print:gap-3">
              {/* Top 5 Profitable Jobs */}
              <div className="rounded-xl border border-emerald-200 overflow-hidden">
                <div className="bg-emerald-50 px-3 py-1.5 border-b border-emerald-200 flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-900 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Top 5 Profitable Jobs
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 no-whatsapp-capture print:hidden">
                    Click row for breakdown
                  </span>
                </div>
                <table className="w-full text-[11px] text-left border-collapse">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-1.5">Job No &amp; Item</th>
                      <th className="px-2 py-1.5 text-right">Sale</th>
                      <th className="px-2 py-1.5 text-right">Mfg Cost</th>
                      <th className="px-2.5 py-1.5 text-right">Net Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {metrics.topProfitJobs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-3 text-center text-slate-400">
                          No profitable costed jobs recorded in this period.
                        </td>
                      </tr>
                    ) : (
                      metrics.topProfitJobs.map((r) => (
                        <tr
                          key={r.jobCardId}
                          onClick={() => onSelectJob(r)}
                          className="hover:bg-emerald-50/40 cursor-pointer"
                        >
                          <td className="px-2.5 py-1.5">
                            <span className="font-mono font-bold text-slate-800">#{r.jobCardNo}</span>{' '}
                            <span className="font-semibold text-slate-700">{r.jobName}</span>
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-700">
                            ₹{fmtINR(r.totalSaleValue || 0)}
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-600">
                            ₹{fmtINR(r.totalManufacturingCost || 0)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-black text-emerald-700">
                            {fmtSignedINR(r.netProfitLoss || 0)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Top 5 Loss / Attention Jobs */}
              <div className="rounded-xl border border-rose-200 overflow-hidden">
                <div className="bg-rose-50 px-3 py-1.5 border-b border-rose-200 flex items-center justify-between">
                  <span className="text-xs font-black text-rose-900 inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    Top 5 Loss / Attention Jobs
                  </span>
                  <span className="text-[10px] font-bold text-rose-700 no-whatsapp-capture print:hidden">
                    Click row for breakdown
                  </span>
                </div>
                <table className="w-full text-[11px] text-left border-collapse">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-1.5">Job No &amp; Item</th>
                      <th className="px-2 py-1.5 text-right">Sale</th>
                      <th className="px-2 py-1.5 text-right">Mfg Cost</th>
                      <th className="px-2.5 py-1.5 text-right">Net Loss</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {metrics.topLossJobs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-3 text-center text-emerald-600 font-semibold">
                          No loss-making jobs recorded in this period.
                        </td>
                      </tr>
                    ) : (
                      metrics.topLossJobs.map((r) => (
                        <tr
                          key={r.jobCardId}
                          onClick={() => onSelectJob(r)}
                          className="hover:bg-rose-50/40 cursor-pointer"
                        >
                          <td className="px-2.5 py-1.5">
                            <span className="font-mono font-bold text-slate-800">#{r.jobCardNo}</span>{' '}
                            <span className="font-semibold text-slate-700">{r.jobName}</span>
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-700">
                            ₹{fmtINR(r.totalSaleValue || 0)}
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-600">
                            ₹{fmtINR(r.totalManufacturingCost || 0)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-black text-rose-700">
                            {fmtSignedINR(r.netProfitLoss || 0)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Print Sign-Off Footer */}
          <div className="hidden print:flex items-end justify-between pt-4 mt-2 border-t border-slate-300 text-xs text-slate-600">
            <div>
              <div className="font-bold text-slate-800">Prepared By: Costing &amp; Operations</div>
              <div className="text-[10px]">Packwell India ERP • Automated Monthly Summary</div>
            </div>
            <div className="text-right">
              <div className="w-48 border-b border-slate-500 mb-1"></div>
              <div className="font-bold text-slate-800">Approved By (MD / Director)</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
