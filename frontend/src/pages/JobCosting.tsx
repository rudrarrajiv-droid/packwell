import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import {
  Calculator, Search, Download, Calendar,
  TrendingUp, TrendingDown, AlertTriangle, Layers,
  Eye, RefreshCw, Sparkles, FileText,
  Printer, X, ArrowUpDown, Lock, Award
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isOwnerSalaryAdmin } from '../lib/supabase/salaryRevisionService';
import { SalaryVaultPinGate } from './salary/ConfidentialSalaryVault';
import MDExecutiveSummaryTab from './job-costing/MDExecutiveSummaryTab';
import { getAllJobCards } from '../lib/supabase/jobCardService';
import { getReels } from '../lib/supabase/reelService';
import { getFinishGoods } from '../lib/supabase/finishGoodService';
import { getProducts } from '../lib/supabase/productService';
import { getPurchaseOrders } from '../lib/supabase/purchaseOrderService';
import { useConversionCost } from '../hooks/useConversionCost';
import type { JobCostingData } from './job-costing/jobCostingTypes';
import { buildJobCostingData } from './job-costing/jobCostingService';
import JobCostingDetailModal from './job-costing/JobCostingDetailModal';
import PaperPLReportTab from './job-costing/PaperPLReportTab';
import OutwardVsDprAuditTab from './job-costing/OutwardVsDprAuditTab';
import PrintableJobCard from './job-cards/PrintableJobCard';
import { downloadJobCardPDF } from '../lib/jobCardPdfService';
import { exportToExcel } from '../lib/exportUtils';
import { cn } from '../lib/utils';

// Strict Cutoff Date: Only job cards on or after 1 November 2026 (01/11/2026)
const CUTOFF_DATE = '2026-11-01';
const CUTOFF_MONTH = '2026-11';

type CostingSortOrder =
  | 'DEFAULT_SEQUENCE'
  | 'HIGHEST_PROFIT'
  | 'LOWEST_PROFIT'
  | 'HIGHEST_LOSS'
  | 'LOWEST_LOSS';

const getCurrentYearMonth = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const getLastYearMonth = (): string => {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const ym = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  return ym < CUTOFF_MONTH ? CUTOFF_MONTH : ym;
};

const getMonthRange = (yearMonth: string): { start: string; end: string } => {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return { start: CUTOFF_DATE, end: CUTOFF_DATE };
  }
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
};

const formatPeriodLabel = (selectedMonth: string, isAllPeriod: boolean, fromDate: string, toDate: string): string => {
  if (isAllPeriod) return '01/11/2026 Onwards';
  if (selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) {
    const [y, m] = selectedMonth.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  const fmt = (iso: string) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };
  if (fromDate && toDate) return `${fmt(fromDate)} - ${fmt(toDate)}`;
  return 'Custom Range';
};

/**
 * Normalizes any date string (YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, ISO) to YYYY-MM-DD
 */
const parseDateToIso = (val: any): string | null => {
  if (!val) return null;
  const str = String(val).trim();

  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }

  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }

  const dmyShortMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2})/);
  if (dmyShortMatch) {
    const day = dmyShortMatch[1].padStart(2, '0');
    const month = dmyShortMatch[2].padStart(2, '0');
    const year = `20${dmyShortMatch[3]}`;
    return `${year}-${month}-${day}`;
  }

  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }

  return null;
};

/**
 * Strict validator: Only and only job cards created on or after 01/11/2026
 */
const isJobCardFromNov1OrLater = (jc: any): boolean => {
  const createdIso = parseDateToIso(jc.createdAt || jc.created_at);
  if (createdIso) {
    if (createdIso >= CUTOFF_DATE) return true;
    if (createdIso < CUTOFF_DATE) return false;
  }

  const targetIso = parseDateToIso(jc.targetDate || jc.target_date);
  if (targetIso) {
    if (targetIso >= CUTOFF_DATE) return true;
    if (targetIso < CUTOFF_DATE) return false;
  }

  const jcNo = String(jc.jobCardNo || jc.job_card_no || '').trim();
  if (/^\d{7,}$/.test(jcNo)) {
    const ddmmyy = jcNo.slice(-6);
    const mm = parseInt(ddmmyy.slice(2, 4), 10);
    const yy = parseInt(ddmmyy.slice(4, 6), 10);
    if (yy > 26 || (yy === 26 && mm >= 11)) {
      return true;
    }
  }

  return false;
};

const isJobCardAllocated = (jc: any): boolean => {
  if (!jc || !jc.productSnapshot || !jc.productSnapshot.layers) return false;
  if (jc.reelAllocationSkipped) return true;
  const layers = jc.productSnapshot.layers || [];
  return layers.some(
    (l: any) =>
      (l.allocatedReels && Array.isArray(l.allocatedReels) && l.allocatedReels.length > 0) ||
      (l.allocatedReelNumber && l.allocatedReelWeight)
  );
};

const getPendingLabel = (row: JobCostingData): string => {
  const hasDpr = row.layers.some((l) => l.dprWeight !== null);
  if (!hasDpr) return 'Pending DPR';
  if (row.manfBoxQty === null) return 'Pending Manf Qty';
  if (!row.saleRatePerBox || row.saleRatePerBox <= 0) return 'Pending Rate';
  return 'Pending';
};

export default function JobCosting() {
  const { user } = useAuth();
  const isOwnerUser = isOwnerSalaryAdmin(user);
  const queryClient = useQueryClient();
  const outletContext = useOutletContext<{ headerSlotEl?: HTMLDivElement | null } | null>();
  const currentYearMonth = useMemo(() => getCurrentYearMonth(), []);
  const initialRange = useMemo(() => getMonthRange(currentYearMonth), [currentYearMonth]);

  const [selectedMonth, setSelectedMonth] = useState<string>(currentYearMonth);
  const [fromDate, setFromDate] = useState<string>(initialRange.start);
  const [toDate, setToDate] = useState<string>(initialRange.end);
  const [isAllPeriod, setIsAllPeriod] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<'FULL_COSTING' | 'PAPER_PL' | 'OUTWARD_DPR_AUDIT' | 'MD_SUMMARY'>('FULL_COSTING');
  const [isMdUnlocked, setIsMdUnlocked] = useState<boolean>(false);
  const [showMdPinModal, setShowMdPinModal] = useState<boolean>(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'PROFIT' | 'LOSS' | 'PENDING'>('ALL');
  const [sortOrder, setSortOrder] = useState<CostingSortOrder>('DEFAULT_SEQUENCE');
  const [selectedCosting, setSelectedCosting] = useState<JobCostingData | null>(null);
  const [viewingJobCard, setViewingJobCard] = useState<any | null>(null);

  const handleSelectMonth = (ym: string) => {
    if (!ym) return;
    const clamped = ym < CUTOFF_MONTH ? CUTOFF_MONTH : ym;
    const range = getMonthRange(clamped);
    setSelectedMonth(clamped);
    setFromDate(range.start);
    setToDate(range.end);
    setIsAllPeriod(false);
  };

  const handleSetThisMonth = () => {
    const ym = getCurrentYearMonth();
    const range = getMonthRange(ym);
    setSelectedMonth(ym);
    setFromDate(range.start);
    setToDate(range.end);
    setIsAllPeriod(false);
  };

  const handleSetLastMonth = () => {
    const ym = getLastYearMonth();
    const range = getMonthRange(ym);
    setSelectedMonth(ym);
    setFromDate(range.start);
    setToDate(range.end);
    setIsAllPeriod(false);
  };

  const handleSetAllPeriod = () => {
    const range = getMonthRange(getCurrentYearMonth());
    setSelectedMonth('');
    setFromDate(CUTOFF_DATE);
    setToDate(range.end);
    setIsAllPeriod(true);
  };

  const handleFromDateChange = (val: string) => {
    const clamped = val && val < CUTOFF_DATE ? CUTOFF_DATE : val;
    setFromDate(clamped);
    setSelectedMonth('');
    setIsAllPeriod(false);
  };

  const handleToDateChange = (val: string) => {
    setToDate(val);
    setSelectedMonth('');
    setIsAllPeriod(false);
  };

  const handleFilterButtonClick = (nextFilter: 'ALL' | 'PROFIT' | 'LOSS' | 'PENDING') => {
    setFilterType(nextFilter);
    if (nextFilter === 'ALL' || nextFilter === 'PENDING') {
      setSortOrder('DEFAULT_SEQUENCE');
    } else if (nextFilter === 'PROFIT' && (sortOrder === 'HIGHEST_LOSS' || sortOrder === 'LOWEST_LOSS')) {
      setSortOrder('DEFAULT_SEQUENCE');
    } else if (nextFilter === 'LOSS' && (sortOrder === 'HIGHEST_PROFIT' || sortOrder === 'LOWEST_PROFIT')) {
      setSortOrder('DEFAULT_SEQUENCE');
    }
  };

  const handleSortOrderChange = (nextOrder: CostingSortOrder) => {
    setSortOrder(nextOrder);
    if (nextOrder === 'HIGHEST_PROFIT' || nextOrder === 'LOWEST_PROFIT') {
      setFilterType('PROFIT');
    } else if (nextOrder === 'HIGHEST_LOSS' || nextOrder === 'LOWEST_LOSS') {
      setFilterType('LOSS');
    }
  };

  const periodLabel = useMemo(
    () => formatPeriodLabel(selectedMonth, isAllPeriod, fromDate, toDate),
    [selectedMonth, isAllPeriod, fromDate, toDate]
  );

  const { standardRate } = useConversionCost(undefined, {
    includeHistory: false,
    includeMonthlyMetrics: false,
  });

  // 1. Fetch Job Cards
  const { data: jobCards = [], isLoading: loadingJobCards, refetch: refetchJobCards } = useQuery({
    queryKey: ['jobcards'],
    queryFn: getAllJobCards,
  });

  // 2. Fetch Reels Inventory for paper rates
  const { data: reels = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
  });

  // 3. Fetch Finish Goods, Master Data Products & POs for Auto Sale Rate lookup
  const { data: finishGoods = [] } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: getFinishGoods,
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products'],
    queryFn: getProducts,
    staleTime: 1000 * 60 * 30,
  });

  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['purchaseOrders'],
    queryFn: getPurchaseOrders,
  });

  const rateLookupContext = useMemo(
    () => ({ finishGoods, products, purchaseOrders, reels }),
    [finishGoods, products, purchaseOrders, reels]
  );

  // 4. Process Costing Rows (Strictly 01/11/2026 onwards + Reel Allocated only + Not Deleted/Archived)
  const costingRows = useMemo(() => {
    return jobCards
      .filter((jc: any) =>
        jc.status !== 'DELETED' &&
        !jc.isArchived &&
        !jc.deletedAt &&
        isJobCardFromNov1OrLater(jc) &&
        isJobCardAllocated(jc)
      )
      .map((jc: any) =>
        buildJobCostingData(jc, reels, {
          finishGoods,
          products,
          purchaseOrders,
          currentStandardConversionRate: standardRate,
        })
      );
  }, [jobCards, reels, finishGoods, products, purchaseOrders, standardRate]);

  // 5. Filter by Month / Date Range + Carry Forward (Pending DPR only) + Search
  const periodRows = useMemo(() => {
    return costingRows.filter((item) => {
      const hasDpr = item.layers.some((l) => l.dprWeight !== null);

      if (!isAllPeriod) {
        if (hasDpr) {
          // Once DPR is filled (Profit, Loss, Pending Manf Qty): belongs strictly to its DPR Date's month/range (no carry forward)
          const effectiveDate = parseDateToIso(item.dprDate || item.jobCardDate);
          if (fromDate && (!effectiveDate || effectiveDate < fromDate)) return false;
          if (toDate && (!effectiveDate || effectiveDate > toDate)) return false;
        } else {
          // Pending DPR ONLY: Carry forward from earlier months into current/later month (<= toDate)
          const jcDate = parseDateToIso(item.jobCardDate);
          if (toDate && (!jcDate || jcDate > toDate)) return false;
        }
      }

      if (search.trim()) {
        const q = search.toLowerCase();
        const matchNo = item.jobCardNo.toLowerCase().includes(q);
        const matchName = item.jobName.toLowerCase().includes(q);
        const matchCust = (item.customerName || '').toLowerCase().includes(q);
        if (!matchNo && !matchName && !matchCust) return false;
      }

      return true;
    });
  }, [costingRows, isAllPeriod, fromDate, toDate, search]);

  const periodDprCount = useMemo(
    () => periodRows.filter((r) => r.layers.some((l) => l.dprWeight !== null)).length,
    [periodRows]
  );

  const periodCounts = useMemo(() => {
    let profit = 0;
    let loss = 0;
    let pending = 0;
    periodRows.forEach((r) => {
      if (r.netProfitLoss === null) pending++;
      else if (r.netProfitLoss >= 0) profit++;
      else loss++;
    });
    return { total: periodRows.length, profit, loss, pending };
  }, [periodRows]);

  // 6. Status Filter Rows
  const filteredRows = useMemo(() => {
    return periodRows.filter((item) => {
      if (filterType === 'PROFIT' && (item.netProfitLoss === null || item.netProfitLoss < 0)) return false;
      if (filterType === 'LOSS' && (item.netProfitLoss === null || item.netProfitLoss >= 0)) return false;
      if (filterType === 'PENDING' && item.netProfitLoss !== null) return false;
      return true;
    });
  }, [periodRows, filterType]);

  // 7. Automatic 3-Tier Sequence OR Profit/Loss Ranking Sort
  // Default Sequence:
  // Tier 1 (Top): Pending DPR jobs -> Date-wise oldest date at the top, descending to newer
  // Tier 2 (Middle): Loss jobs -> Largest loss at the top, sequence decreasing downwards
  // Tier 3 (Bottom/Depth): Profit jobs -> Lowest profit at the top, sequence increasing downwards
  const sortedRows = useMemo(() => {
    const getTier = (row: JobCostingData): number => {
      if (row.netProfitLoss === null) return 1; // Tier 1: Pending DPR
      if (row.netProfitLoss < 0) return 2;      // Tier 2: Loss
      return 3;                                // Tier 3: Profit
    };

    return [...filteredRows].sort((a, b) => {
      if (sortOrder === 'HIGHEST_PROFIT') {
        const plA = a.netProfitLoss ?? -Infinity;
        const plB = b.netProfitLoss ?? -Infinity;
        if (plB !== plA) return plB - plA;
        return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
      }

      if (sortOrder === 'LOWEST_PROFIT') {
        const plA = a.netProfitLoss ?? Infinity;
        const plB = b.netProfitLoss ?? Infinity;
        if (plA !== plB) return plA - plB;
        return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
      }

      if (sortOrder === 'HIGHEST_LOSS') {
        const plA = a.netProfitLoss ?? Infinity;
        const plB = b.netProfitLoss ?? Infinity;
        if (plA !== plB) return plA - plB; // Most negative first
        return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
      }

      if (sortOrder === 'LOWEST_LOSS') {
        const plA = a.netProfitLoss ?? -Infinity;
        const plB = b.netProfitLoss ?? -Infinity;
        if (plB !== plA) return plB - plA; // Least negative first
        return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
      }

      const tierA = getTier(a);
      const tierB = getTier(b);

      if (tierA !== tierB) {
        return tierA - tierB;
      }

      // Tier 1: Pending DPR -> Oldest date first (Ascending order)
      if (tierA === 1) {
        const dateA = parseDateToIso(a.jobCardDate) || '9999-99-99';
        const dateB = parseDateToIso(b.jobCardDate) || '9999-99-99';
        const dateComp = dateA.localeCompare(dateB);
        if (dateComp !== 0) return dateComp;
        return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
      }

      // Tier 2 (Loss) & Tier 3 (Profit):
      // For Loss: Largest loss first (e.g. -50000 before -500) -> a.netProfitLoss - b.netProfitLoss
      // For Profit: Lowest profit first, increasing down to depth (e.g. +100 before +50000) -> a.netProfitLoss - b.netProfitLoss
      const plA = a.netProfitLoss ?? 0;
      const plB = b.netProfitLoss ?? 0;
      if (plA !== plB) {
        return plA - plB;
      }

      return (a.jobCardNo || '').localeCompare(b.jobCardNo || '');
    });
  }, [filteredRows, sortOrder]);

  // Executive Top Aggregates
  const summary = useMemo(() => {
    let totalProfit = 0;
    let totalLoss = 0;
    let totalSale = 0;
    let totalMfgCost = 0;
    let profitCount = 0;
    let lossCount = 0;
    let pendingCount = 0;

    sortedRows.forEach((r) => {
      if (r.netProfitLoss === null) {
        pendingCount++;
      } else {
        totalSale += r.totalSaleValue || 0;
        totalMfgCost += r.totalManufacturingCost || 0;
        if (r.netProfitLoss >= 0) {
          profitCount++;
          totalProfit += r.netProfitLoss;
        } else {
          lossCount++;
          totalLoss += Math.abs(r.netProfitLoss);
        }
      }
    });

    const netOverall = totalProfit - totalLoss;

    return {
      totalCards: sortedRows.length,
      profitCount,
      lossCount,
      pendingCount,
      totalProfit,
      totalLoss,
      totalSale,
      totalMfgCost,
      netOverall,
    };
  }, [sortedRows]);

  const handleModalSaved = (updated: JobCostingData) => {
    setSelectedCosting(updated);
    queryClient.invalidateQueries({ queryKey: ['jobcards'] });
    queryClient.invalidateQueries({ queryKey: ['reels'] });
    queryClient.invalidateQueries({ queryKey: ['finishGoods'] });
    queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
  };

  const handleExportExcel = () => {
    const exportData = sortedRows.map((r) => {
      const hasDpr = r.layers.some((l) => l.dprWeight !== null);
      return {
        'Job Card No': r.jobCardNo,
        'Job Card Date': r.jobCardDate,
        'DPR Date': r.dprDate || (hasDpr ? r.jobCardDate : 'Pending DPR'),
        Customer: r.customerName || '',
        'Job Name': r.jobName,
        'Order Box Qty': r.orderBoxQty,
        'Manufactured Box Qty': r.manfBoxQty ?? 'Pending',
        'Sale Rate (₹/Box)': r.saleRatePerBox ?? 'Pending',
        'Total Sale Value (₹)': r.totalSaleValue ?? 'Pending',
        'Actual DPR Weight (Kg)': r.totalDprWeight,
        'Paper Cost (DPR Value) (₹)': r.totalDprValue,
        'Conv. Rate Used (₹/Kg)': r.conversionRateUsed,
        'Conversion Cost (₹)': r.conversionCost,
        'Base Cost (Paper + Conv.) (₹)': r.baseManufacturingCost,
        '5% Margin (₹)': r.scrapAmount,
        'Total Mfg Cost (₹)': r.totalManufacturingCost,
        'Actual Net P/L (₹)': r.netProfitLoss !== null ? r.netProfitLoss : getPendingLabel(r),
        Status:
          r.netProfitLoss === null
            ? getPendingLabel(r)
            : r.netProfitLoss >= 0
              ? 'PROFIT'
              : 'LOSS',
        'Loss / Profit Reason (Remarks)': r.notes || '',
      };
    });

    const safeLabel = periodLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    exportToExcel(exportData, `Job_Full_Costing_Report_${safeLabel}`);
  };

  const topBarKpiBoxes = (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
      {/* 1. Total Applicable Jobs */}
      <div className="bg-background/80 px-2.5 py-1.5 rounded-xl border border-border shadow-2xs flex flex-col justify-center min-w-0">
        <div className="flex items-center justify-between gap-1 text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
          <span className="truncate">Total Applicable Jobs</span>
          <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5 min-w-0">
          <span className="text-lg font-black text-foreground leading-none">{summary.totalCards}</span>
          <span className="text-[10px] text-muted-foreground font-semibold truncate">({periodLabel})</span>
        </div>
        <div className="mt-0.5 text-[10px] text-muted-foreground font-medium flex items-center gap-1.5 truncate">
          <span className="text-emerald-600 font-bold">{summary.profitCount} P</span>
          <span>•</span>
          <span className="text-red-600 font-bold">{summary.lossCount} L</span>
          <span>•</span>
          <span className="text-amber-600 font-bold">{summary.pendingCount} Pend</span>
        </div>
      </div>

      {/* 2. Total Sale vs Mfg Cost */}
      <div className="bg-background/80 px-2.5 py-1.5 rounded-xl border border-border shadow-2xs flex flex-col justify-center min-w-0">
        <div className="flex items-center justify-between gap-1 text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
          <span className="truncate">Total Sale vs Mfg Cost</span>
          <TrendingUp className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
        </div>
        <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
          <span className="text-lg font-black text-indigo-700 leading-none truncate">
            ₹{summary.totalSale.toLocaleString()}
          </span>
        </div>
        <div className="mt-0.5 text-[10px] text-slate-600 font-semibold truncate">
          Mfg Cost: <strong>₹{summary.totalMfgCost.toLocaleString()}</strong>
        </div>
      </div>

      {/* 3. Profit vs Loss Breakup */}
      <div className="bg-background/80 px-2.5 py-1.5 rounded-xl border border-border shadow-2xs flex flex-col justify-center min-w-0">
        <div className="flex items-center justify-between gap-1 text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
          <span className="truncate">Profit vs Loss Breakup</span>
          <TrendingDown className="w-3.5 h-3.5 text-rose-600 shrink-0" />
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5 min-w-0 truncate">
          <span className="text-sm font-black text-emerald-600 leading-none">
            +₹{summary.totalProfit.toLocaleString()}
          </span>
          <span className="text-slate-300 text-xs">/</span>
          <span className="text-sm font-black text-red-600 leading-none">
            -₹{summary.totalLoss.toLocaleString()}
          </span>
        </div>
        <div className="mt-0.5 text-[10px] text-muted-foreground font-semibold truncate">
          {summary.profitCount} Profitable • {summary.lossCount} Loss
        </div>
      </div>

      {/* 4. Net Plant Actual P/L */}
      <div
        className={cn(
          'px-2.5 py-1.5 rounded-xl border shadow-2xs flex flex-col justify-center min-w-0',
          summary.netOverall >= 0
            ? 'bg-gradient-to-br from-emerald-50 to-teal-50/60 border-emerald-200'
            : 'bg-gradient-to-br from-red-50 to-rose-50/60 border-red-200'
        )}
      >
        <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider">
          <span className={cn('truncate', summary.netOverall >= 0 ? 'text-emerald-900' : 'text-red-900')}>
            Net Plant Actual P/L
          </span>
          <Sparkles
            className={cn('w-3.5 h-3.5 shrink-0', summary.netOverall >= 0 ? 'text-emerald-600' : 'text-red-600')}
          />
        </div>
        <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
          <span
            className={cn(
              'text-lg font-black leading-none truncate',
              summary.netOverall >= 0 ? 'text-emerald-700' : 'text-red-700'
            )}
          >
            {summary.netOverall >= 0 ? '+' : '-'}₹{Math.abs(summary.netOverall).toLocaleString()}
          </span>
        </div>
        <div
          className={cn(
            'mt-0.5 text-[10px] font-bold truncate',
            summary.netOverall >= 0 ? 'text-emerald-800' : 'text-red-800'
          )}
        >
          {summary.netOverall >= 0
            ? '🟢 Net Profitable Jobs'
            : '🔴 Net Loss Across Jobs'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-full flex flex-col space-y-2.5 overflow-hidden">
      {/* Portal 4 Executive KPI Boxes into Top Header Bar on Full Costing tab */}
      {activeTab === 'FULL_COSTING' &&
        (outletContext?.headerSlotEl
          ? createPortal(topBarKpiBoxes, outletContext.headerSlotEl)
          : topBarKpiBoxes)}

      {/* Compact Control Strip: Mode Tabs + Date Range + Actions + Search & Filters */}
      <div className="bg-card p-2.5 rounded-xl border border-border shadow-2xs space-y-2 shrink-0">
        {/* Row 1: Report Mode Switcher + Month/Date Range + Refresh/Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/70">
          {/* Full Job Costing P/L & Paper P/L Report Buttons */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/70 border border-border gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('FULL_COSTING')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-black transition-all cursor-pointer inline-flex items-center gap-1.5',
                activeTab === 'FULL_COSTING'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Full Job Costing (P/L)</span>
              <span
                className={cn(
                  'px-1.5 py-0.2 rounded-full text-[10px] font-black',
                  activeTab === 'FULL_COSTING' ? 'bg-white/20 text-white' : 'bg-background text-foreground'
                )}
              >
                {periodCounts.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('PAPER_PL')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-black transition-all cursor-pointer inline-flex items-center gap-1.5',
                activeTab === 'PAPER_PL'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-emerald-800 hover:bg-emerald-500/10'
              )}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Paper P/L Report</span>
              <span
                className={cn(
                  'px-1.5 py-0.2 rounded-full text-[10px] font-black',
                  activeTab === 'PAPER_PL' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                )}
              >
                {periodDprCount} DPR
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('OUTWARD_DPR_AUDIT')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-black transition-all cursor-pointer inline-flex items-center gap-1.5',
                activeTab === 'OUTWARD_DPR_AUDIT'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-indigo-800 hover:bg-indigo-500/10'
              )}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Outward vs DPR Audit</span>
            </button>

            {isOwnerUser && (
              isMdUnlocked ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('MD_SUMMARY')}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-black transition-all cursor-pointer inline-flex items-center gap-1.5',
                    activeTab === 'MD_SUMMARY'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  )}
                >
                  <Award className="w-3.5 h-3.5 text-amber-400" />
                  <span>MD Summary</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowMdPinModal(true)}
                  title="Owner Executive View"
                  className="px-1.5 py-1 rounded-md text-muted-foreground/60 hover:text-foreground hover:bg-background/80 transition-colors cursor-pointer inline-flex items-center"
                >
                  <Lock className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </div>

          {/* Month Selector, Quick Presets & Custom Date Range */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 bg-secondary/50 border border-border rounded-lg px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <input
                type="month"
                min={CUTOFF_MONTH}
                value={selectedMonth}
                onChange={(e) => handleSelectMonth(e.target.value)}
                className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer"
                title="Select specific month (01/11/2026 onwards)"
              />
            </div>

            <button
              type="button"
              onClick={handleSetThisMonth}
              className={cn(
                'px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border',
                !isAllPeriod && selectedMonth === currentYearMonth
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-secondary/70 text-muted-foreground border-border hover:text-foreground'
              )}
            >
              This Month
            </button>
            <button
              type="button"
              onClick={handleSetLastMonth}
              className={cn(
                'px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border',
                !isAllPeriod && selectedMonth === getLastYearMonth() && selectedMonth !== currentYearMonth
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-secondary/70 text-muted-foreground border-border hover:text-foreground'
              )}
            >
              Last Month
            </button>
            <button
              type="button"
              onClick={handleSetAllPeriod}
              className={cn(
                'px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border',
                isAllPeriod
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-secondary/70 text-muted-foreground border-border hover:text-foreground'
              )}
            >
              All (Nov 2026+)
            </button>

            <div className="flex items-center gap-1 bg-secondary/50 border border-border rounded-lg px-2 py-1">
              <span className="text-[10px] font-bold text-muted-foreground">From:</span>
              <input
                type="date"
                min={CUTOFF_DATE}
                value={fromDate}
                onChange={(e) => handleFromDateChange(e.target.value)}
                className="bg-transparent text-[11px] font-bold text-foreground focus:outline-none cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-1 bg-secondary/50 border border-border rounded-lg px-2 py-1">
              <span className="text-[10px] font-bold text-muted-foreground">To:</span>
              <input
                type="date"
                min={fromDate || CUTOFF_DATE}
                value={toDate}
                onChange={(e) => handleToDateChange(e.target.value)}
                className="bg-transparent text-[11px] font-bold text-foreground focus:outline-none cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => refetchJobCards()}
              className="flex items-center gap-1 px-2.5 py-1 bg-secondary text-secondary-foreground hover:bg-secondary/80 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
              title="Refresh Data"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            {activeTab !== 'MD_SUMMARY' && activeTab !== 'OUTWARD_DPR_AUDIT' && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
              title="Export Full Costing Excel"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
            )}
          </div>
        </div>

        {/* Row 2: Search + Status Filter Pills + Profit/Loss Ranking Filter */}
        {activeTab !== 'MD_SUMMARY' && activeTab !== 'OUTWARD_DPR_AUDIT' && (
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2">
          <div className="relative w-full lg:w-72">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Job No, Customer, Job Name..."
              className="w-full pl-8 pr-3 py-1 bg-secondary/50 border border-border rounded-lg text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {activeTab === 'FULL_COSTING' ? (
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => handleFilterButtonClick('ALL')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  filterType === 'ALL'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                )}
              >
                All ({periodCounts.total})
              </button>

              <button
                type="button"
                onClick={() => handleFilterButtonClick('PROFIT')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  filterType === 'PROFIT'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                )}
              >
                Only Profit ({periodCounts.profit})
              </button>

              <button
                type="button"
                onClick={() => handleFilterButtonClick('LOSS')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  filterType === 'LOSS'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                )}
              >
                Only Loss ({periodCounts.loss})
              </button>

              <button
                type="button"
                onClick={() => handleFilterButtonClick('PENDING')}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer',
                  filterType === 'PENDING'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                )}
              >
                Only Pending ({periodCounts.pending})
              </button>
            </div>

            <div className="flex items-center gap-1.5 bg-secondary/60 border border-border rounded-lg px-2 py-1">
              <ArrowUpDown className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <select
                value={sortOrder}
                onChange={(e) => handleSortOrderChange(e.target.value as CostingSortOrder)}
                className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer"
                title="Sort / Filter Ranking Order"
              >
                <option value="DEFAULT_SEQUENCE">Sequence Wise (Pending → Loss → Profit)</option>
                <option value="HIGHEST_PROFIT">Highest Profit Job (High → Low)</option>
                <option value="LOWEST_PROFIT">Lowest Profit Job (Low → High)</option>
                <option value="HIGHEST_LOSS">Highest Loss Job (High → Low)</option>
                <option value="LOWEST_LOSS">Lowest Loss Job (Low → High)</option>
              </select>
            </div>
          </div>
          ) : (
            <span className="text-[11px] font-semibold text-muted-foreground">
              Pure Paper Variance: Allocated Value vs Actual DPR Value (DPR-filled jobs only, Highest Loss → Highest Profit)
            </span>
          )}
        </div>
        )}
      </div>

      {/* MD Executive Summary OR Paper P/L Report Tab OR Main Full Costing Table */}
      {activeTab === 'MD_SUMMARY' && isOwnerUser && isMdUnlocked ? (
        <MDExecutiveSummaryTab
          periodRows={periodRows}
          periodLabel={periodLabel}
          searchActive={Boolean(search.trim())}
          onSelectJob={(row) => setSelectedCosting(row)}
          onLock={() => {
            setIsMdUnlocked(false);
            setActiveTab('FULL_COSTING');
          }}
        />
      ) : activeTab === 'OUTWARD_DPR_AUDIT' ? (
        <OutwardVsDprAuditTab
          periodRows={periodRows}
          reels={reels}
          fromDate={fromDate}
          toDate={toDate}
          isAllPeriod={isAllPeriod}
          periodLabel={periodLabel}
          onSelectJob={(row) => setSelectedCosting(row)}
        />
      ) : activeTab === 'PAPER_PL' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <PaperPLReportTab
            periodRows={periodRows}
            periodLabel={periodLabel}
            loading={loadingJobCards}
            headerSlotEl={outletContext?.headerSlotEl}
            onSelectJob={(row) => setSelectedCosting(row)}
            onViewJobCard={(jobCardId) => {
              const rawJc = jobCards.find((jc: any) => jc.id === jobCardId);
              if (rawJc) setViewingJobCard(rawJc);
            }}
          />
        </div>
      ) : (
      <div className="flex-1 bg-card rounded-xl border border-border shadow-sm overflow-hidden flex flex-col min-h-0">
        <div className="flex-1 overflow-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-secondary/95 backdrop-blur-sm">
              <tr className="border-b border-border text-muted-foreground font-black uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4 w-40">1. Job Card No</th>
                <th className="py-3 px-4 w-28">2. Date</th>
                <th className="py-3 px-4 min-w-[240px]">3. Job Name (Click for Details)</th>
                <th className="py-3 px-4 text-right w-32">4. Box Qty</th>
                <th className="py-3 px-4 text-right w-36">5. Sale Value</th>
                <th className="py-3 px-4 text-right w-40">6. Mfg Cost</th>
                <th className="py-3 px-4 text-center w-48">7. Actual P/L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loadingJobCards ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                      <span className="font-semibold text-xs">Loading Job Costing Sheet...</span>
                    </div>
                  </td>
                </tr>
              ) : sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Calculator className="w-10 h-10 text-muted-foreground/40" />
                      <p className="font-bold text-foreground">No Job Cards found for {periodLabel}</p>
                      <p className="text-xs">
                        Try switching the Month or Date Range above, or clearing the search/status filters.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                sortedRows.map((row) => {
                  const isProfit = row.netProfitLoss !== null && row.netProfitLoss >= 0;
                  const isPending = row.netProfitLoss === null;
                  const hasDpr = row.layers.some((l) => l.dprWeight !== null);

                  return (
                    <tr key={row.jobCardId} className="hover:bg-muted/30 transition-colors group">
                      {/* 1. Job Card No (Clickable Link to Costing & Production Job Card) */}
                      <td className="py-3.5 px-4 font-mono font-bold text-foreground">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedCosting(row)}
                            className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:border-blue-300 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs group/btn"
                            title="Click to open Job Card Costing & P/L breakdown"
                          >
                            <span>{row.jobCardNo}</span>
                            <Eye className="w-3 h-3 text-blue-500 opacity-60 group-hover/btn:opacity-100 shrink-0" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rawJc = jobCards.find((jc: any) => jc.id === row.jobCardId || jc.jobCardNo === row.jobCardNo);
                              if (rawJc) setViewingJobCard(rawJc);
                            }}
                            className="p-1 text-muted-foreground hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md border border-transparent hover:border-blue-200 transition-colors cursor-pointer"
                            title="Printable / Original Production Job Card Dekhein"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>

                      {/* 2. Date */}
                      <td className="py-3.5 px-4 font-medium text-muted-foreground">
                        {(() => {
                          const jcIso = parseDateToIso(row.jobCardDate);
                          const isCarryFwd = !hasDpr && !isAllPeriod && Boolean(fromDate && jcIso && jcIso < fromDate);
                          const displayDate = hasDpr ? (row.dprDate || row.jobCardDate) : row.jobCardDate;
                          return (
                            <div>
                              <span className="font-semibold text-foreground">{displayDate || '—'}</span>
                              {isCarryFwd && (
                                <span className="block mt-0.5 w-fit px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-black uppercase tracking-wide">
                                  Carry Fwd
                                </span>
                              )}
                              {hasDpr && row.dprDate && row.dprDate !== row.jobCardDate && (
                                <span className="block text-[10px] text-muted-foreground font-medium mt-0.5">
                                  JC: {row.jobCardDate}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* 3. Job Name */}
                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedCosting(row)}
                          className="text-left font-bold text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-2 group-hover:translate-x-0.5 transition-all cursor-pointer"
                        >
                          <span>{row.jobName}</span>
                          <Eye className="w-3.5 h-3.5 text-blue-500 opacity-60 group-hover:opacity-100 shrink-0" />
                        </button>
                        {row.customerName && (
                          <span className="block text-[10px] text-muted-foreground font-medium mt-0.5">
                            {row.customerName}
                          </span>
                        )}
                        {row.notes && (
                          <span
                            className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-semibold max-w-[220px] truncate"
                            title={row.notes}
                          >
                            <FileText className="w-3 h-3 text-amber-600 shrink-0" />
                            <span className="truncate">{row.notes}</span>
                          </span>
                        )}
                      </td>

                      {/* 4. Box Qty */}
                      <td className="py-3.5 px-4 text-right font-black text-foreground">
                        {row.orderBoxQty.toLocaleString()}
                        <span className="block text-[10px] font-semibold text-muted-foreground">
                          {row.manfBoxQty !== null
                            ? `Manf: ${row.manfBoxQty.toLocaleString()}`
                            : 'Manf: Pending'}
                        </span>
                      </td>

                      {/* 5. Sale Value */}
                      <td className="py-3.5 px-4 text-right">
                        {row.totalSaleValue !== null ? (
                          <>
                            <span className="font-black text-indigo-800">
                              ₹{row.totalSaleValue.toLocaleString()}
                            </span>
                            <span className="block text-[10px] font-semibold text-muted-foreground">
                              @ ₹{row.saleRatePerBox}/Box
                            </span>
                          </>
                        ) : (
                          <span className="text-[11px] font-semibold text-muted-foreground">
                            {row.saleRatePerBox ? `@ ₹${row.saleRatePerBox}/Box` : 'Rate Missing'}
                          </span>
                        )}
                      </td>

                      {/* 6. Total Mfg Cost */}
                      <td className="py-3.5 px-4 text-right">
                        {hasDpr ? (
                          <>
                            <span className="font-black text-slate-900">
                              ₹{row.totalManufacturingCost.toLocaleString()}
                            </span>
                            <span className="block text-[10px] font-semibold text-muted-foreground">
                              {Math.round(row.totalDprWeight).toLocaleString()} Kg @ ₹{row.conversionRateUsed}/Kg + 5%
                            </span>
                          </>
                        ) : (
                          <span className="text-[11px] font-semibold text-muted-foreground">
                            Std ₹{row.conversionRateUsed}/Kg
                          </span>
                        )}
                      </td>

                      {/* 7. Actual P/L */}
                      <td className="py-3.5 px-4 text-center">
                        {isPending ? (
                          <button
                            type="button"
                            onClick={() => setSelectedCosting(row)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            {getPendingLabel(row)}
                          </button>
                        ) : isProfit ? (
                          <button
                            type="button"
                            onClick={() => setSelectedCosting(row)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-xs hover:bg-emerald-200 transition-colors cursor-pointer"
                          >
                            <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                            +₹{row.netProfitLoss?.toLocaleString()} (Profit)
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedCosting(row)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-black bg-red-100 text-red-800 border border-red-300 shadow-xs hover:bg-red-200 transition-colors cursor-pointer"
                          >
                            <TrendingDown className="w-3.5 h-3.5 text-red-600" />
                            -₹{Math.abs(row.netProfitLoss || 0).toLocaleString()} (Loss)
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Detailed Costing & P/L Modal Window */}
      {selectedCosting && (
        <JobCostingDetailModal
          initialData={selectedCosting}
          isOpen={!!selectedCosting}
          onClose={() => setSelectedCosting(null)}
          onSaved={handleModalSaved}
          currentStandardRate={standardRate}
          rateLookupContext={rateLookupContext}
          onViewJobCard={() => {
            const rawJc = jobCards.find(
              (jc: any) =>
                jc.id === selectedCosting.jobCardId ||
                jc.jobCardNo === selectedCosting.jobCardNo
            );
            if (rawJc) setViewingJobCard(rawJc);
          }}
        />
      )}

      {/* Production Job Card View & Print Modal */}
      {viewingJobCard && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto print:static print:bg-white print:p-0 print:m-0 print:overflow-visible print:block">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 print:shadow-none print:max-w-full print:max-h-none print:overflow-visible print:rounded-none print:block">
            <div className="flex items-center justify-between p-4 border-b border-gray-200 bg-gray-50 no-print">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-600" />
                <h2 className="text-lg font-bold text-gray-900">
                  Production Job Card: {viewingJobCard.jobCardNo}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await downloadJobCardPDF({
                      elementId: 'job-card-print-area',
                      jobCardNo: viewingJobCard.jobCardNo,
                      customerName: viewingJobCard.customerName,
                    });
                  }}
                  className="flex items-center px-3.5 py-1.5 text-xs font-bold text-white bg-primary rounded-lg hover:bg-primary/90 transition-colors shadow-sm cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors shadow-sm cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 mr-1.5" />
                  Print Job Card
                </button>
                <button
                  type="button"
                  onClick={() => setViewingJobCard(null)}
                  className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-6 bg-gray-100 flex justify-center print:p-0 print:m-0 print:bg-white print:overflow-visible print:block" id="print-job-card-modal">
              <div className="max-w-[210mm] w-full bg-white p-4 rounded-lg shadow-sm print:shadow-none print:p-0 print:m-0 print:max-w-full print:rounded-none">
                <PrintableJobCard jobCard={viewingJobCard} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Owner PIN Modal for MD Executive Summary */}
      {isOwnerUser && showMdPinModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="bg-card w-full max-w-md rounded-xl border border-border shadow-2xl p-5">
            <SalaryVaultPinGate
              compactTitle="Unlock MD Executive Summary"
              onUnlocked={() => {
                setIsMdUnlocked(true);
                setActiveTab('MD_SUMMARY');
                setShowMdPinModal(false);
              }}
              onCancel={() => setShowMdPinModal(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
