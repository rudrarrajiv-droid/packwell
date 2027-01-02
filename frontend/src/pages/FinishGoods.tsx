import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Search, ArrowDownToLine, ArrowUpFromLine, FileText, History, Calendar, FileSpreadsheet, Edit, Sliders, AlertTriangle, Printer, GitMerge, ShoppingBag } from 'lucide-react';
import { cn } from '../lib/utils';
import ExportButtons from '../components/ExportButtons';
import BulkInModal from './finish-goods/BulkInModal';
import BulkOutModal from './finish-goods/BulkOutModal';
import FinishGoodHistoryModal from './finish-goods/FinishGoodHistoryModal';
import ExcelImportModal from './finish-goods/ExcelImportModal';
import ItemLedgerModal from './finish-goods/ItemLedgerModal';
import CustomerLedgerTab from './finish-goods/CustomerLedgerTab';
import WipInventoryTab from './finish-goods/WipInventoryTab';
import FinishGoodAdjustmentModal from './finish-goods/FinishGoodAdjustmentModal';
import MergeFGProductModal from './finish-goods/MergeFGProductModal';
import { AddTradingItemModal } from './finish-goods/AddTradingItemModal';
import { getFinishGoods, getFinishGoodTransactions } from '../lib/supabase/finishGoodService';
import { getProducts } from '../lib/supabase/productService';
import { getCustomers } from '../lib/supabase/customerService';
import PrintableFGAudit from './finish-goods/PrintableFGAudit';
import FgAuditModal from './inventory/FgAuditModal';
import FgAuditHistoryModal from './inventory/FgAuditHistoryModal';

const FG_ACTIVE_CUTOFF_DATE = '2026-12-01';

const getTodayIso = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const getCurrentYearMonth = (): string => getTodayIso().slice(0, 7);

const getLastYearMonth = (): string => {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
};

const getMonthRange = (yearMonth: string): { start: string; end: string } => {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    const today = getTodayIso();
    return { start: today, end: today };
  }
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
};

export default function FinishGoods() {
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'EMPTY' | 'UNMATCHED' | 'REPORT' | 'CUSTOMER_LEDGER' | 'WIP_BOX' | 'WIP_PAPER'>('ACTIVE');
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'REGULAR' | 'NON-MOVING'>('ALL');
  const [includeEmptyUnmatched, setIncludeEmptyUnmatched] = useState(false);

  const initialMonth = useMemo(() => getCurrentYearMonth(), []);
  const initialRange = useMemo(() => getMonthRange(initialMonth), [initialMonth]);
  const [isAllPeriod, setIsAllPeriod] = useState<boolean>(true);
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>(initialRange.start);
  const [toDate, setToDate] = useState<string>(initialRange.end);

  const handleSetAllTime = () => {
    setIsAllPeriod(true);
    setSelectedMonth('');
  };

  const handleSelectMonth = (ym: string) => {
    if (!ym) return;
    const range = getMonthRange(ym);
    setSelectedMonth(ym);
    setFromDate(range.start);
    setToDate(range.end);
    setIsAllPeriod(false);
  };

  const handleSetThisMonth = () => handleSelectMonth(getCurrentYearMonth());
  const handleSetLastMonth = () => handleSelectMonth(getLastYearMonth());

  const handleFromDateChange = (val: string) => {
    setFromDate(val);
    if (val && toDate && val > toDate) {
      setToDate(val);
    }
    setSelectedMonth('');
    setIsAllPeriod(false);
  };

  const handleToDateChange = (val: string) => {
    setToDate(val);
    if (val && fromDate && val < fromDate) {
      setFromDate(`${val.slice(0, 7)}-01`);
    }
    setSelectedMonth('');
    setIsAllPeriod(false);
  };

  const [isBulkInOpen, setIsBulkInOpen] = useState(false);
  const [isBulkOutOpen, setIsBulkOutOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isExcelImportOpen, setIsExcelImportOpen] = useState(false);
  const [isAdjustmentOpen, setIsAdjustmentOpen] = useState(false);
  const [isAuditOpen, setIsAuditOpen] = useState(false);
  const [isAuditHistoryOpen, setIsAuditHistoryOpen] = useState(false);
  const [isTradingModalOpen, setIsTradingModalOpen] = useState(false);
  const [mergingFgItem, setMergingFgItem] = useState<any>(null);
  const [adjustmentItem, setAdjustmentItem] = useState<any>(null);
  const [selectedFinishGood, setSelectedFinishGood] = useState<any>(null);
  const [itemToFix, setItemToFix] = useState<any>(null);

  const queryClient = useQueryClient();
  const outletContext = useOutletContext<{ headerSlotEl?: HTMLDivElement | null } | null>();

  const { data: fgList = [], isLoading, refetch } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>
  });

  const { data: transactions = [], isLoading: loadingTx } = useQuery({
    queryKey: ['finishGoodTransactions'],
    queryFn: () => getFinishGoodTransactions() as Promise<any[]>,
    enabled: true
  });

  const { data: allProducts = [] } = useQuery({
    queryKey: ['products'],
    queryFn: () => getProducts() as Promise<any[]>,
    staleTime: 60000,
  });

  const { data: allCustomers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => getCustomers() as Promise<any[]>,
    staleTime: 60000,
  });

  // Active Master Data catalogs (new active items, excluding legacy)
  const activeProducts = useMemo(
    () => (allProducts || []).filter((p: any) => !p.isLegacy),
    [allProducts]
  );

  const activeCustomers = useMemo(
    () => (allCustomers || []).filter((c: any) => !c.isLegacy),
    [allCustomers]
  );

  const activeProductById = useMemo(() => {
    const map = new Map<string, any>();
    activeProducts.forEach((p: any) => {
      if (p.id) map.set(p.id, p);
    });
    return map;
  }, [activeProducts]);

  // Set of FG IDs that had any transaction on/after 01/12/2026
  const decOnwardsFgIds = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach((tx: any) => {
      const d = String(tx.date || tx.createdAt || '').slice(0, 10);
      if (d >= FG_ACTIVE_CUTOFF_DATE && tx.finishGoodId) {
        set.add(tx.finishGoodId);
      }
    });
    return set;
  }, [transactions]);

  // Resolve canonical Active Master Data names onto FG list
  const resolvedFgList = useMemo(() => {
    return (fgList || []).map((item: any) => {
      const activeProd =
        activeProductById.get(item.productId) ||
        activeProductById.get(item.id);
      if (activeProd) {
        const isTrading = Boolean(
          activeProd.isTrading ||
          (!Array.isArray(activeProd.layers) || activeProd.layers.length === 0) && !activeProd.ply
        );
        return {
          ...item,
          productName: activeProd.itemName || item.productName,
          customerName: activeProd.customerName || item.customerName,
          customerId: activeProd.customerId || item.customerId,
          isMatchedActive: true,
          isTrading,
          hasDecActivity: decOnwardsFgIds.has(item.id) || decOnwardsFgIds.has(item.productId),
        };
      }
      return {
        ...item,
        isMatchedActive: false,
        isTrading: false,
        hasDecActivity: decOnwardsFgIds.has(item.id) || decOnwardsFgIds.has(item.productId),
      };
    });
  }, [fgList, activeProductById, decOnwardsFgIds]);

  const periodResolvedFgList = useMemo(() => {
    if (isAllPeriod) return resolvedFgList;

    const txByFg = new Map<string, any[]>();
    transactions.forEach((tx: any) => {
      if (tx.isArchived) return;
      const fgId = tx.finishGoodId;
      if (!fgId) return;
      if (!txByFg.has(fgId)) txByFg.set(fgId, []);
      txByFg.get(fgId)!.push(tx);
    });

    return resolvedFgList.map((item: any) => {
      const seenTxIds = new Set<string>();
      const itemTxs: any[] = [];
      const addList = (key?: string) => {
        if (!key) return;
        (txByFg.get(key) || []).forEach((tx) => {
          if (tx.id && seenTxIds.has(tx.id)) return;
          if (tx.id) seenTxIds.add(tx.id);
          itemTxs.push(tx);
        });
      };
      addList(item.id);
      if (item.productId && item.productId !== item.id) addList(item.productId);

      let afterRegNet = 0;
      let afterNonNet = 0;
      let periodIn = 0;
      let periodOut = 0;
      let periodRegNet = 0;

      itemTxs.forEach((tx) => {
        const txDate = String(tx.date || tx.createdAt || '').slice(0, 10);
        if (!txDate) return;
        const qty = Number(tx.quantity) || 0;
        const cat = String(tx.category || '').toUpperCase();
        const isNonMoving = cat === 'REJECTED' || cat === 'NON-MOVING';
        const signed = tx.type === 'IN' ? qty : tx.type === 'OUT' ? -qty : 0;

        if (toDate && txDate > toDate) {
          if (isNonMoving) afterNonNet += signed;
          else afterRegNet += signed;
        } else if ((!fromDate || txDate >= fromDate) && (!toDate || txDate <= toDate)) {
          if (tx.type === 'IN') periodIn += qty;
          else if (tx.type === 'OUT') periodOut += qty;
          if (!isNonMoving) periodRegNet += signed;
        }
      });

      const periodClosingReg = (Number(item.closingBalance) || 0) - afterRegNet;
      const periodClosingNon = (Number(item.nonMovingBalance) || 0) - afterNonNet;
      const periodOpening = periodClosingReg - periodRegNet;

      return {
        ...item,
        openingQty: periodOpening,
        inQty: periodIn,
        outQty: periodOut,
        closingBalance: periodClosingReg,
        nonMovingBalance: periodClosingNon,
        hasPeriodActivity: periodIn > 0 || periodOut > 0,
      };
    });
  }, [resolvedFgList, transactions, isAllPeriod, fromDate, toDate]);

  const unmatchedNonZeroCount = useMemo(() => {
    return resolvedFgList.filter((item: any) => {
      if (item.isMatchedActive) return false;
      const totalBal = (Number(item.closingBalance) || 0) + (Number(item.nonMovingBalance) || 0);
      return totalBal !== 0 || item.hasDecActivity;
    }).length;
  }, [resolvedFgList]);

  const filteredFG = useMemo(() => {
    return periodResolvedFgList.filter((item: any) => {
      const searchString = `${item.productName} ${item.customerName}`.toLowerCase();
      if (!searchString.includes(search.toLowerCase())) return false;
      
      const aReg = Number(item.closingBalance) || 0;
      const aNon = Number(item.nonMovingBalance) || 0;
      const totalBal = aReg + aNon;

      // Filter by Tab
      if (activeTab === 'ACTIVE') {
        if (isAllPeriod ? totalBal <= 0 : (totalBal <= 0 && !item.hasPeriodActivity)) return false;
      }
      if (activeTab === 'EMPTY') {
        if (isAllPeriod ? totalBal > 0 : (totalBal > 0 || item.hasPeriodActivity)) return false;
      }
      if (activeTab === 'UNMATCHED') {
        if (item.isMatchedActive) return false;
        if (!includeEmptyUnmatched && totalBal === 0 && !item.hasDecActivity && !item.hasPeriodActivity) return false;
      }

      // Filter by Stock Category
      if (stockFilter === 'REGULAR' && aReg === 0) return false;
      if (stockFilter === 'NON-MOVING' && aNon === 0) return false;

      return true;
    }).sort((a: any, b: any) => {
      if (activeTab === 'UNMATCHED') {
        const aBal = Math.abs(Number(a.closingBalance) || 0) + Math.abs(Number(a.nonMovingBalance) || 0);
        const bBal = Math.abs(Number(b.closingBalance) || 0) + Math.abs(Number(b.nonMovingBalance) || 0);
        if ((aBal > 0) !== (bBal > 0)) return aBal > 0 ? -1 : 1;
      }
      const aReg = Number(a.closingBalance) || 0;
      const bReg = Number(b.closingBalance) || 0;
      const aNon = Number(a.nonMovingBalance) || 0;
      const bNon = Number(b.nonMovingBalance) || 0;

      const aHasReg = aReg > 0;
      const bHasReg = bReg > 0;

      if (aHasReg && !bHasReg) return -1;
      if (!aHasReg && bHasReg) return 1;

      if (!aHasReg && !bHasReg) {
        const aHasNon = aNon > 0;
        const bHasNon = bNon > 0;
        if (aHasNon && !bHasNon) return -1;
        if (!aHasNon && bHasNon) return 1;
      }

      // Default sort by product name then customer name
      const prodCompare = (a.productName || '').localeCompare(b.productName || '');
      if (prodCompare !== 0) return prodCompare;
      return (a.customerName || '').localeCompare(b.customerName || '');
    });
  }, [periodResolvedFgList, search, stockFilter, activeTab, includeEmptyUnmatched, isAllPeriod]);

  const { totalPeriodIn, totalPeriodOut } = useMemo(() => {
    return filteredFG.reduce(
      (acc: { totalPeriodIn: number; totalPeriodOut: number }, curr: any) => ({
        totalPeriodIn: acc.totalPeriodIn + (Number(curr.inQty) || 0),
        totalPeriodOut: acc.totalPeriodOut + (Number(curr.outQty) || 0),
      }),
      { totalPeriodIn: 0, totalPeriodOut: 0 }
    );
  }, [filteredFG]);

  const { totalRegValue, totalNonValue } = useMemo(() => {
    return filteredFG.reduce((acc: any, curr: any) => {
      const rate = Number(curr.rate) || 0;
      const regBal = Number(curr.closingBalance) || 0;
      const nonBal = Number(curr.nonMovingBalance) || 0;
      
      return {
        totalRegValue: acc.totalRegValue + (regBal * rate),
        totalNonValue: acc.totalNonValue + (nonBal * rate)
      };
    }, { totalRegValue: 0, totalNonValue: 0 });
  }, [filteredFG]);

  const exportData = useMemo(() => {
    return filteredFG.map((item: any) => {
      const closingBal = Number(item.closingBalance) || 0;
      const nonMovingBal = Number(item.nonMovingBalance) || 0;
      const rate = Number(item.rate) || 0;
      return {
        ...item,
        rate: Number(rate.toFixed(3)),
        totalValue: Math.round((closingBal + nonMovingBal) * rate),
      };
    });
  }, [filteredFG]);

  // Generate Month / Date Range In-Out Report
  const reportData = useMemo(() => {
    if (activeTab !== 'REPORT') return [];

    const txForPeriod = transactions.filter((tx) => {
      if (tx.isArchived) return false;
      const d = (tx.date || tx.createdAt || '').split('T')[0];
      if (!d) return false;
      if (isAllPeriod) return true;
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    });

    // Group by finishGoodId
    const map = new Map<string, { inQty: number; outQty: number; productName: string; customerName: string }>();

    txForPeriod.forEach((tx) => {
      const fgId = tx.finishGoodId;
      if (!fgId) return;

      const d = (tx.date || tx.createdAt || '').split('T')[0];
      const fg = resolvedFgList.find((f) => f.id === fgId || f.productId === fgId);
      const activeProd = activeProductById.get(fgId) || (fg?.productId ? activeProductById.get(fg.productId) : undefined);
      const useActiveName = d >= FG_ACTIVE_CUTOFF_DATE || Boolean(activeProd);
      const prodName = (useActiveName && activeProd?.itemName) || fg?.productName || tx.productName || 'Unknown Product';
      const custName = (useActiveName && activeProd?.customerName) || fg?.customerName || tx.customerName || 'Unknown Customer';

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!`${prodName} ${custName}`.toLowerCase().includes(q)) return;
      }

      if (!map.has(fgId)) {
        map.set(fgId, { inQty: 0, outQty: 0, productName: prodName, customerName: custName });
      }

      const entry = map.get(fgId)!;
      const q = Number(tx.quantity) || 0;
      if (tx.type === 'IN') {
        entry.inQty += q;
      } else if (tx.type === 'OUT') {
        entry.outQty += q;
      }
    });

    return Array.from(map.values()).sort((a, b) => a.customerName.localeCompare(b.customerName));
  }, [transactions, isAllPeriod, fromDate, toDate, activeTab, resolvedFgList, activeProductById, search]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([getCurrentYearMonth(), getLastYearMonth()]);
    transactions.forEach((tx: any) => {
      const ym = String(tx.date || tx.createdAt || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const formatMonthOption = (ym: string) => {
    const [y, m] = ym.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return ym;
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  };

  const periodLabel = useMemo(() => {
    if (isAllPeriod) return 'All Time';
    if (selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      const [y, m] = selectedMonth.split('-').map(Number);
      return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    if (fromDate && toDate) return `${fromDate} to ${toDate}`;
    if (fromDate) return `From ${fromDate}`;
    if (toDate) return `Up to ${toDate}`;
    return 'Custom Range';
  }, [isAllPeriod, selectedMonth, fromDate, toDate]);

  const headerBarSummary = (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
      <div className="flex items-center gap-2 min-w-0">
        <PackageCheck className="w-6 h-6 text-primary shrink-0" />
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-black tracking-tight text-foreground leading-tight truncate">
            Finish Goods Inventory
          </h1>
          <p className="text-[11px] text-muted-foreground hidden sm:block leading-tight">
            Track &amp; manage manufactured products &amp; WIP stock
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="bg-primary/10 border border-primary/25 px-3 py-1 rounded-lg flex items-center gap-2 shadow-2xs">
          <span className="text-[10px] font-bold text-primary uppercase tracking-wider whitespace-nowrap">
            Regular Stock:
          </span>
          <span className="text-sm sm:text-base font-black text-primary whitespace-nowrap">
            ₹{Math.round(totalRegValue).toLocaleString('en-IN')}
          </span>
        </div>
        {totalNonValue > 0 && (
          <div className="bg-orange-500/10 border border-orange-500/25 px-3 py-1 rounded-lg flex items-center gap-2 shadow-2xs">
            <span className="text-[10px] font-bold text-orange-600 dark:text-orange-400 uppercase tracking-wider whitespace-nowrap">
              Non-Moving:
            </span>
            <span className="text-sm sm:text-base font-black text-orange-600 dark:text-orange-400 whitespace-nowrap">
              ₹{Math.round(totalNonValue).toLocaleString('en-IN')}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
    {outletContext?.headerSlotEl && createPortal(headerBarSummary, outletContext.headerSlotEl)}
    <div className="h-[calc(100vh-3.75rem)] flex flex-col gap-2.5 p-2.5 sm:p-3.5 mx-auto w-full print:hidden overflow-hidden">
      {/* Fallback header if no AppLayout header slot exists */}
      {!outletContext?.headerSlotEl && headerBarSummary}

      {/* Compact Single-Row Action Bar (Print through Bulk IN in 1 row) */}
      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
        <button 
          onClick={() => window.print()}
          className="bg-secondary text-secondary-foreground border border-border px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-secondary/80 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Printer className="w-3.5 h-3.5 mr-1 text-primary" />
          Print
        </button>
        
        <button 
          onClick={() => setIsAuditOpen(true)}
          className="bg-purple-600 text-white px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-purple-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          <FileText className="w-3.5 h-3.5 mr-1" />
          FG Audit
        </button>
        
        <button 
          onClick={() => setIsAuditHistoryOpen(true)}
          className="bg-purple-100 text-purple-700 border border-purple-200 px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-purple-200 transition-colors cursor-pointer whitespace-nowrap"
        >
          <History className="w-3.5 h-3.5 mr-1" />
          Audit History
        </button>

        {activeTab !== 'REPORT' && (
          <ExportButtons 
            data={exportData} 
            filenamePrefix="FinishGoodsInventory"
            title="Finish Goods"
            columnMap={{
              'customerName': 'Customer',
              'productName': 'Product',
              'openingQty': 'Opening Qty',
              'inQty': 'IN',
              'outQty': 'OUT',
              'closingBalance': 'Closing Balance',
              'nonMovingBalance': 'Non-Moving Balance',
              'rate': 'Rate',
              'totalValue': 'Total Value',
            }}
          />
        )}
        
        <button 
          onClick={() => setIsHistoryOpen(true)}
          className="bg-secondary text-secondary-foreground border border-border px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-secondary/80 transition-colors cursor-pointer whitespace-nowrap"
        >
          <History className="w-3.5 h-3.5 mr-1" />
          Product History
        </button>
        
        <button 
          onClick={() => setIsExcelImportOpen(true)}
          className="bg-violet-600 text-white px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-violet-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
          Import
        </button>

        <button 
          onClick={() => setIsTradingModalOpen(true)}
          className="bg-indigo-600 text-white px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-indigo-700 transition-colors cursor-pointer whitespace-nowrap"
          title="Create a purchased & directly sold trading item (name only, no box config)"
        >
          <ShoppingBag className="w-3.5 h-3.5 mr-1" />
          + Trading Item
        </button>

        <button 
          onClick={() => setIsBulkOutOpen(true)}
          className="bg-red-600 text-white px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowUpFromLine className="w-3.5 h-3.5 mr-1" />
          Bulk OUT
        </button>
        
        <button 
          onClick={() => setIsBulkInOpen(true)}
          className="bg-green-600 text-white px-2.5 py-1.5 flex items-center text-xs font-medium rounded-md shadow-xs hover:bg-green-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowDownToLine className="w-3.5 h-3.5 mr-1" />
          Bulk IN
        </button>
      </div>

      <div className="flex flex-wrap gap-3.5 border-b border-border shrink-0">
        <button
          onClick={() => setActiveTab('ACTIVE')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2",
            activeTab === 'ACTIVE' ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          Active Stock
        </button>
        <button
          onClick={() => setActiveTab('EMPTY')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2",
            activeTab === 'EMPTY' ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          Empty / Nil Stock
        </button>
        <button
          onClick={() => setActiveTab('UNMATCHED')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2 flex items-center gap-1.5",
            activeTab === 'UNMATCHED' ? "border-amber-600 text-amber-700 font-bold" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          <GitMerge className="w-3.5 h-3.5" />
          <span>Unmatched / Merge</span>
          {unmatchedNonZeroCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-500 text-white">
              {unmatchedNonZeroCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('REPORT')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2",
            activeTab === 'REPORT' ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          In/Out Date Report
        </button>
        <button
          onClick={() => setActiveTab('CUSTOMER_LEDGER')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2",
            activeTab === 'CUSTOMER_LEDGER' ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          Customer Ledger
        </button>
        <button
          onClick={() => setActiveTab('WIP_BOX')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2 flex items-center gap-1.5",
            activeTab === 'WIP_BOX' ? "border-emerald-600 text-emerald-700 font-bold" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          WIP Inventory
        </button>
        <button
          onClick={() => setActiveTab('WIP_PAPER')}
          className={cn(
            "pb-2 px-1 font-medium text-sm transition-colors border-b-2 flex items-center gap-1.5",
            activeTab === 'WIP_PAPER' ? "border-indigo-600 text-indigo-700 font-bold" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          WIP Paper Sheet
        </button>
      </div>

      {/* Actions & Month / Date-Range Bar (hidden on WIP tabs which have dedicated Month/Range & Item filters) */}
      {activeTab !== 'WIP_BOX' && activeTab !== 'WIP_PAPER' && (
      <div className="flex flex-col gap-3 bg-card p-3.5 rounded-lg border border-border shadow-sm shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Month & Date Range Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-secondary/60 p-0.5 rounded-lg border border-border text-xs font-bold">
              <button
                type="button"
                onClick={handleSetAllTime}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors cursor-pointer',
                  isAllPeriod ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                All Time
              </button>
              <button
                type="button"
                onClick={handleSetThisMonth}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors cursor-pointer',
                  !isAllPeriod && selectedMonth === getCurrentYearMonth()
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={handleSetLastMonth}
                className={cn(
                  'px-2.5 py-1 rounded-md transition-colors cursor-pointer',
                  !isAllPeriod && selectedMonth === getLastYearMonth()
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Last Month
              </button>
            </div>

            <div className="flex items-center gap-1.5 bg-background border border-input rounded-md px-2.5 py-1 text-xs">
              <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="font-bold text-muted-foreground">Month:</span>
              <select
                value={isAllPeriod ? '' : selectedMonth}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) handleSetAllTime();
                  else handleSelectMonth(val);
                }}
                className="bg-transparent font-bold text-foreground focus:outline-none cursor-pointer pr-1"
              >
                <option value="">All Months</option>
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthOption(ym)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 bg-background border border-input rounded-md px-2.5 py-1 text-xs">
              <span className="font-bold text-muted-foreground">From:</span>
              <input
                type="date"
                value={isAllPeriod ? '' : fromDate}
                onChange={(e) => handleFromDateChange(e.target.value)}
                className="bg-transparent font-semibold text-foreground focus:outline-none cursor-pointer"
              />
              <span className="font-bold text-muted-foreground">To:</span>
              <input
                type="date"
                value={isAllPeriod ? '' : toDate}
                onChange={(e) => handleToDateChange(e.target.value)}
                className="bg-transparent font-semibold text-foreground focus:outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Period IN / OUT Summary Pills */}
          {activeTab !== 'CUSTOMER_LEDGER' && (
            <div className="flex items-center gap-2 text-xs font-bold">
              <span className="px-2.5 py-1 rounded-md bg-secondary text-foreground border border-border">
                Period: {periodLabel}
              </span>
              <span className="px-2.5 py-1 rounded-md bg-green-50 text-green-700 border border-green-200">
                IN: +{(activeTab === 'REPORT'
                  ? reportData.reduce((s: number, r: any) => s + (r.inQty || 0), 0)
                  : totalPeriodIn
                ).toLocaleString('en-IN')}
              </span>
              <span className="px-2.5 py-1 rounded-md bg-red-50 text-red-700 border border-red-200">
                OUT: -{(activeTab === 'REPORT'
                  ? reportData.reduce((s: number, r: any) => s + (r.outQty || 0), 0)
                  : totalPeriodOut
                ).toLocaleString('en-IN')}
              </span>
            </div>
          )}
        </div>

        {activeTab !== 'CUSTOMER_LEDGER' && (
          <div className="flex flex-wrap items-center gap-3 w-full">
            <div className="relative flex-1 min-w-[220px] max-w-lg">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search by customer or product..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 border border-input rounded-md focus:outline-none focus:ring-2 focus:ring-primary text-sm shadow-sm"
              />
            </div>

            {activeTab !== 'REPORT' && (
              <select
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value as any)}
                className="border border-input rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-background shadow-sm min-w-[190px]"
              >
                <option value="ALL">All Items</option>
                <option value="REGULAR">Regular Stock Only</option>
                <option value="NON-MOVING">Non-Moving Only</option>
              </select>
            )}

            {activeTab === 'UNMATCHED' && (
              <label className="flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-md border border-border bg-secondary/40 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={includeEmptyUnmatched}
                  onChange={(e) => setIncludeEmptyUnmatched(e.target.checked)}
                  className="rounded border-input text-primary h-4 w-4 cursor-pointer"
                />
                <span>Include 0-Stock Legacy</span>
              </label>
            )}
          </div>
        )}
      </div>
      )}

      <div className="flex-1 bg-card border border-border shadow-sm rounded-lg overflow-hidden flex flex-col">
        {activeTab === 'WIP_BOX' ? (
          <WipInventoryTab
            mode="BOX"
            activeProducts={activeProducts}
            finishGoods={resolvedFgList}
          />
        ) : activeTab === 'WIP_PAPER' ? (
          <WipInventoryTab
            mode="PAPER"
            activeProducts={activeProducts}
            finishGoods={resolvedFgList}
          />
        ) : activeTab === 'CUSTOMER_LEDGER' ? (
          <CustomerLedgerTab
            finishGoods={resolvedFgList}
            transactions={transactions}
            fromDate={isAllPeriod ? undefined : fromDate}
            toDate={isAllPeriod ? undefined : toDate}
            isAllPeriod={isAllPeriod}
          />
        ) : (
          <div className="flex-1 overflow-auto">
            {isLoading || (activeTab === 'REPORT' && loadingTx) ? (
              <div className="p-8 text-center text-muted-foreground">Loading records...</div>
            ) : activeTab === 'REPORT' ? (
              <table className="w-full text-sm text-left">
              <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0 z-10">
                <tr>
                  <th className="px-6 py-4 font-medium">Customer Name</th>
                  <th className="px-6 py-4 font-medium">Product Name</th>
                  <th className="px-6 py-4 font-medium text-right text-green-600">Total IN (Pcs)</th>
                  <th className="px-6 py-4 font-medium text-right text-red-600">Total OUT (Pcs)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reportData.map((row: any, i: number) => (
                  <tr key={i} className="hover:bg-muted/50 transition-colors">
                    <td className="px-6 py-4 font-bold text-foreground">{row.customerName}</td>
                    <td className="px-6 py-4 font-medium text-muted-foreground">{row.productName}</td>
                    <td className="px-6 py-4 text-right font-bold text-green-600">{row.inQty > 0 ? row.inQty : '-'}</td>
                    <td className="px-6 py-4 text-right font-bold text-red-600">{row.outQty > 0 ? row.outQty : '-'}</td>
                  </tr>
                ))}
                {reportData.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-6 py-12 text-center text-muted-foreground">
                      <FileText className="w-12 h-12 mx-auto text-muted mb-3 opacity-20" />
                      <p>No inward or outward transactions found for {periodLabel}.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0 z-10">
                <tr>
                  <th className="px-6 py-4 font-medium">Customer Name</th>
                  <th className="px-6 py-4 font-medium">Product / Artwork Name</th>
                  <th className="px-6 py-4 font-medium text-right">Opening Qty</th>
                  <th className="px-6 py-4 font-medium text-right text-green-600">IN</th>
                  <th className="px-6 py-4 font-medium text-right text-red-600">OUT</th>
                  <th className="px-6 py-4 font-medium text-right text-blue-600">Regular Balance</th>
                  <th className="px-6 py-4 font-medium text-right text-orange-600">Non-Moving</th>
                  <th className="px-6 py-4 font-medium text-right">Rate</th>
                  <th className="px-6 py-4 font-medium text-right">Total Value</th>
                  <th className="px-6 py-4 font-medium text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredFG.map((item: any) => {
                  const closingBal = Number(item.closingBalance) || 0;
                  const nonMovingBal = Number(item.nonMovingBalance) || 0;
                  const rate = Number(item.rate) || 0;
                  const totalVal = (closingBal + nonMovingBal) * rate;
                  const isNegative = closingBal < 0;
                  
                  return (
                    <tr 
                      key={item.id} 
                      className={`transition-colors cursor-pointer ${isNegative ? 'bg-red-50 hover:bg-red-100 dark:bg-red-950/20' : 'hover:bg-muted/50'}`}
                      onClick={() => setSelectedFinishGood(item)}
                    >
                      <td className={`px-6 py-4 font-bold ${isNegative ? 'text-red-700' : 'text-foreground'}`}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{item.customerName}</span>
                          {!item.isMatchedActive && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                              LEGACY
                            </span>
                          )}
                          {item.isTrading && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300">
                              TRADING
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`px-6 py-4 font-medium ${isNegative ? 'text-red-600' : 'text-muted-foreground'}`}>{item.productName}</td>
                      <td className="px-6 py-4 text-right font-medium">{item.openingQty || 0}</td>
                      <td className="px-6 py-4 text-right font-bold text-green-600">{item.inQty || 0}</td>
                      <td className="px-6 py-4 text-right font-bold text-red-600">{item.outQty || 0}</td>
                      <td className={`px-6 py-4 text-right font-black text-base ${isNegative ? 'text-red-700' : 'text-blue-700'}`}>
                        {isNegative && <AlertTriangle className="inline-block w-4 h-4 mr-1 text-red-500 mb-1" />}
                        {closingBal.toLocaleString()}
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-orange-600">{nonMovingBal.toLocaleString()}</td>
                      <td className="px-6 py-4 text-right font-medium text-muted-foreground">₹{rate.toFixed(3)}</td>
                      <td className={`px-6 py-4 text-right font-bold ${isNegative ? 'text-red-700' : 'text-foreground'}`}>₹{Math.round(totalVal).toLocaleString('en-IN')}</td>
                      <td className="px-6 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          {!item.isMatchedActive && (
                            <button
                              type="button"
                              onClick={() => setMergingFgItem(item)}
                              title="Match / Merge to Active Master Data or Create Trading/Mfg Item"
                              className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                            >
                              <GitMerge className="w-3.5 h-3.5" />
                              <span>Merge</span>
                            </button>
                          )}

                          {/* Rate & Qty Adjustment Button */}
                          <button
                            onClick={() => {
                              setAdjustmentItem(item);
                              setIsAdjustmentOpen(true);
                            }}
                            title="Update Rate & Qty Adjustment"
                            className="p-1.5 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded-lg transition-colors flex items-center gap-1 text-xs font-semibold"
                          >
                            <Sliders className="w-4 h-4" />
                            <span className="hidden xl:inline">Adjust</span>
                          </button>

                          {isNegative && (
                            <button 
                              onClick={() => {
                                setItemToFix(item);
                                setIsBulkInOpen(true);
                              }}
                              className="bg-red-600 hover:bg-red-700 text-white p-1.5 rounded-lg shadow-sm transition-colors text-xs font-semibold"
                              title="Fix Negative Stock (Use Bulk IN)"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredFG.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-6 py-12 text-center text-muted-foreground">
                      <FileText className="w-12 h-12 mx-auto text-muted mb-3 opacity-20" />
                      <p>No {activeTab === 'EMPTY' ? 'empty' : 'active'} finished goods found.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        )}
        
        <div className="p-3 border-t border-border bg-secondary/20 text-xs text-muted-foreground flex justify-between">
          <span>Showing {activeTab === 'REPORT' ? reportData.length : filteredFG.length} records</span>
          <span>{activeTab === 'REPORT' ? `Showing IN/OUT quantities for ${periodLabel}.` : `Only Finished Goods are shown here (${periodLabel}). Total Value calculates only Regular stock.`}</span>
        </div>
      </div>
      
      {isBulkInOpen && (
        <BulkInModal 
          initialItem={itemToFix}
          onClose={() => {
            setIsBulkInOpen(false);
            setItemToFix(null);
          }}
          onSuccess={() => {
            setIsBulkInOpen(false);
            setItemToFix(null);
            refetch();
          }}
        />
      )}
      {isBulkOutOpen && (
        <BulkOutModal 
          onClose={() => setIsBulkOutOpen(false)}
          onSuccess={() => {
            setIsBulkOutOpen(false);
            refetch();
          }}
        />
      )}

      {isHistoryOpen && (
        <FinishGoodHistoryModal 
          onClose={() => setIsHistoryOpen(false)}
        />
      )}

      {selectedFinishGood && (
        <ItemLedgerModal
          finishGood={selectedFinishGood}
          transactions={transactions}
          onClose={() => setSelectedFinishGood(null)}
        />
      )}

      {isExcelImportOpen && (
        <ExcelImportModal
          onClose={() => setIsExcelImportOpen(false)}
          onSuccess={() => {
            setIsExcelImportOpen(false);
            refetch();
          }}
        />
      )}

      {/* Rate & Qty Adjustment Modal */}
      <FinishGoodAdjustmentModal
        isOpen={isAdjustmentOpen}
        onClose={() => {
          setIsAdjustmentOpen(false);
          setAdjustmentItem(null);
        }}
        onSuccess={() => {
          setIsAdjustmentOpen(false);
          setAdjustmentItem(null);
          refetch();
          queryClient.invalidateQueries({ queryKey: ['finishGoods'] });
          queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
        }}
        item={adjustmentItem}
      />
      
    </div>
    <PrintableFGAudit finishGoods={resolvedFgList} />

    {isTradingModalOpen && (
      <AddTradingItemModal
        customers={activeCustomers}
        onClose={() => setIsTradingModalOpen(false)}
        onSuccess={() => {
          setIsTradingModalOpen(false);
          queryClient.invalidateQueries({ queryKey: ['products'] });
          queryClient.invalidateQueries({ queryKey: ['customers'] });
        }}
      />
    )}

    {mergingFgItem && (
      <MergeFGProductModal
        legacyFg={mergingFgItem}
        activeProducts={activeProducts}
        activeCustomers={activeCustomers}
        allFinishGoods={fgList}
        onClose={() => setMergingFgItem(null)}
        onSuccess={() => {
          setMergingFgItem(null);
          refetch();
          queryClient.invalidateQueries({ queryKey: ['finishGoods'] });
          queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
          queryClient.invalidateQueries({ queryKey: ['products'] });
        }}
      />
    )}

    <FgAuditModal 
      isOpen={isAuditOpen} 
      onClose={() => setIsAuditOpen(false)} 
      onSuccess={() => {
        refetch();
        queryClient.invalidateQueries({ queryKey: ['finishGoods'] });
        queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
      }} 
    />
    
    <FgAuditHistoryModal 
      isOpen={isAuditHistoryOpen} 
      onClose={() => setIsAuditHistoryOpen(false)} 
    />
    </>
  );
}
