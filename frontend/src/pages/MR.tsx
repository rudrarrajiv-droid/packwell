import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { getReels, getReelTransactions } from '../lib/supabase/reelService';
import { getFinishGoods, getFinishGoodTransactions } from '../lib/supabase/finishGoodService';
import { getRawMaterials, getRawMaterialTransactions } from '../lib/supabase/rmService';
import { getScrapEntries } from '../lib/supabase/scrapService';
import { getAttendanceByMonth } from '../lib/supabase/attendanceService';
import { getOrCreateMonthlyReport, saveBatchMonthlyExpenses } from '../lib/supabase/mrService';
import { getWipPayload, computeMonthlyWipTotals, WIP_ACTIVE_CUTOFF_MONTH } from '../lib/supabase/wipInventoryService';
import { hdpeMtrToKg } from '../lib/corrugationUtils';
import { useAuth } from '../contexts/AuthContext';
import { 
  Loader2, Save, Printer, Plus, Trash2, CheckCircle2,
  TrendingUp, TrendingDown, DollarSign, Wallet, Package, Layers,
  Receipt, Scale, ArrowUpRight, ArrowDownRight, Sparkles, SlidersHorizontal,
  ChevronDown, ChevronLeft, ChevronRight, Calendar, X, Building2, HelpCircle, FileDown, FileSpreadsheet, FileText, Search, Truck, RotateCcw, Users, Box, Eye, Filter, Gauge
} from 'lucide-react';
import { format } from 'date-fns';
import { exportMRToPDF, exportMRToExcel, previewMRPDF } from '../lib/mrExportUtils';
import PaperPurchaseDetailsModal from './PaperPurchaseDetailsModal';
import TotalPaperPurchaseModal from './TotalPaperPurchaseModal';
import CashLedgerModal from './CashLedgerModal';
import ConsumableBreakdownModal, { type RmBreakdownItem } from './ConsumableBreakdownModal';
import RMPurchaseDetailsModal, { isRMAuditTransaction } from './rm/RMPurchaseDetailsModal';
import { getMonthlyExpenseAggregates, getExpenseCategories, getCashClosingBalanceForMonth, getCashLedgerEntries } from '../lib/supabase/cashLedgerService';
import { clearMonthlyConversionCache } from '../lib/conversionCostService';
import { getEmployees } from '../lib/supabase/employeeService';
import {
  isOwnerSalaryAdmin,
  getSalaryVaultPayload,
  applyActualSalaryRevisionsToAttendance,
} from '../lib/supabase/salaryRevisionService';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  getSafeMonthBounds,
  isDateInTargetMonth,
  getStandardConversionCost,
  getCachedStandardConversionCost,
} from '../lib/conversionCostService';

const DEFAULT_SISTER_PARTIES = [
  "Diya Industries",
  "PP LABELS",
  "RADHE RADHE",
  "PI"
];

// Helper to format Indian Currency numbers cleanly
const formatINR = (val: number, decimals: number = 0) => {
  if (isNaN(val) || val === null || val === undefined) return '0';
  return val.toLocaleString('en-IN', {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals
  });
};

export default function MR() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [currentMonth, setCurrentMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  
  // Smart dynamic visibility: 'active_only' by default as requested by user
  const [activeOnlyMode, setActiveOnlyMode] = useState(true);
  
  // Custom parties added dynamically
  const [customParties, setCustomParties] = useState<string[]>([]);
  const [userAddedParties, setUserAddedParties] = useState<string[]>([]);
  const [newPartyInput, setNewPartyInput] = useState('');
  const [showSalesPartyDropdown, setShowSalesPartyDropdown] = useState(false);
  const [showReconPartyDropdown, setShowReconPartyDropdown] = useState(false);

  // Custom expenses and explicitly selected expenses
  const [customExpenses, setCustomExpenses] = useState<string[]>([]);
  const [userAddedExpenses, setUserAddedExpenses] = useState<string[]>([]);
  const [sessionAddedExpenses, setSessionAddedExpenses] = useState<string[]>([]);
  const [expenseSearchQuery, setExpenseSearchQuery] = useState('');
  const [showExpenseDropdown, setShowExpenseDropdown] = useState(false);

  // Refs for click-outside detection
  const expenseDropdownRef = useRef<HTMLDivElement>(null);
  const salesPartyDropdownRef = useRef<HTMLDivElement>(null);
  const reconPartyDropdownRef = useRef<HTMLDivElement>(null);

  // Manual values state
  const [manualData, setManualData] = useState<Record<string, number>>({});
  
  // Paper Purchase Modal State
  const [selectedPaperTypeForModal, setSelectedPaperTypeForModal] = useState<string | null>(null);
  const [showTotalPurchaseModal, setShowTotalPurchaseModal] = useState(false);
  const [showRMPurchaseModal, setShowRMPurchaseModal] = useState(false);
  const [showCashLedgerModal, setShowCashLedgerModal] = useState(false);
  const [selectedExpenseForLedger, setSelectedExpenseForLedger] = useState<string | undefined>(undefined);
  const [rmBreakdownModalType, setRmBreakdownModalType] = useState<'CONSUMABLE' | 'LPG' | null>(null);

  // Queries
  const { data: reels = [] } = useQuery({ queryKey: ['reels'], queryFn: getReels });
  const { data: reelTxns = [] } = useQuery({ queryKey: ['reelTransactions'], queryFn: getReelTransactions });
  const { data: fgList = [] } = useQuery({ queryKey: ['finishGoods'], queryFn: getFinishGoods });
  const { data: fgTransactions = [] } = useQuery({ queryKey: ['finishGoodTransactions'], queryFn: getFinishGoodTransactions });
  const { data: rmList = [] } = useQuery({ queryKey: ['rawMaterials'], queryFn: getRawMaterials });
  const { data: rmTransactions = [] } = useQuery({ queryKey: ['rawMaterialTransactions'], queryFn: () => getRawMaterialTransactions() });
  const { data: scrapList = [] } = useQuery({ queryKey: ['scrapEntries'], queryFn: getScrapEntries });
  const isValidMonth = useMemo(() => /^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonth), [currentMonth]);
  const isDec2026OrLaterWip = useMemo(
    () => Boolean(isValidMonth && currentMonth >= WIP_ACTIVE_CUTOFF_MONTH),
    [isValidMonth, currentMonth]
  );

  const { data: wipPayload } = useQuery({
    queryKey: ['wipInventory'],
    queryFn: getWipPayload,
    enabled: isDec2026OrLaterWip,
    staleTime: 60000,
  });

  const { data: monthAttendance = [] } = useQuery({
    queryKey: ['attendanceMonth', currentMonth],
    queryFn: () => getAttendanceByMonth(currentMonth),
    enabled: isValidMonth
  });
  const { data: report, refetch: refetchReport } = useQuery({
    queryKey: ['mrReport', currentMonth],
    queryFn: () => getOrCreateMonthlyReport(currentMonth, user?.name || 'System'),
    enabled: isValidMonth
  });

  // Query Cash Ledger Expense Aggregates for the active month
  const { data: cashLedgerExpenseTotals = {}, refetch: refetchCashLedgerTotals } = useQuery({
    queryKey: ['cashLedgerMonthlyAggregates', currentMonth],
    queryFn: () => getMonthlyExpenseAggregates(currentMonth),
    enabled: isValidMonth
  });

  // Query actual CASH-only Closing Balance up to end of active month
  const { data: cashClosingBalance = 0, refetch: refetchCashClosingBalance } = useQuery({
    queryKey: ['cashLedgerClosingBalance', currentMonth, 'CASH'],
    queryFn: () => getCashClosingBalanceForMonth(currentMonth, 'CASH'),
    enabled: isValidMonth
  });

  // Query all employees for Salary & Wages Annexure mapping
  const { data: employees = [] } = useQuery({
    queryKey: ['employeesAll'],
    queryFn: () => getEmployees(false),
  });

  const { data: salaryVault } = useQuery({
    queryKey: ['salaryVaultPayload'],
    queryFn: () => getSalaryVaultPayload().catch(() => ({ v: 1 as const, employees: {} })),
  });

  const actualMonthAttendance = useMemo(
    () => applyActualSalaryRevisionsToAttendance(monthAttendance, employees, salaryVault),
    [monthAttendance, employees, salaryVault]
  );

  // Query Cash Ledger detailed entries for active month Annexure
  const { data: rawCashLedgerEntries = [] } = useQuery({
    queryKey: ['cashLedgerMonthlyEntries', currentMonth],
    queryFn: () => getCashLedgerEntries({ month: currentMonth }),
    enabled: isValidMonth
  });

  // Query Master Expense Categories from DB
  const { data: dbCategories = [], refetch: refetchDbCategories } = useQuery({
    queryKey: ['expenseCategories'],
    queryFn: getExpenseCategories,
  });

  const { data: standardConvCostInfo } = useQuery({
    queryKey: ['standardConversionCost'],
    queryFn: getStandardConversionCost,
    initialData: () => ({ rate: getCachedStandardConversionCost(), updatedBy: null, updatedAt: null }),
  });

  const totalCashLedgerMonth = useMemo(() => {
    return Object.values(cashLedgerExpenseTotals).reduce((a, b) => a + (Number(b) || 0), 0);
  }, [cashLedgerExpenseTotals]);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (expenseDropdownRef.current && !expenseDropdownRef.current.contains(event.target as Node)) {
        setShowExpenseDropdown(false);
      }
      if (salesPartyDropdownRef.current && !salesPartyDropdownRef.current.contains(event.target as Node)) {
        setShowSalesPartyDropdown(false);
      }
      if (reconPartyDropdownRef.current && !reconPartyDropdownRef.current.contains(event.target as Node)) {
        setShowReconPartyDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 1. AUTO-CALCULATE FREIGHT OUTWARD DIRECTLY FROM FREIGHT SHEET / DISPATCH INVOICES
  const autoFreightOutward = useMemo(() => {
    const outwards = fgTransactions.filter(t => t.type === 'OUT' && (t.invoiceNo || t.freight || t.holding));
    const invoiceMap = new Map<string, number>();

    outwards.forEach(tx => {
      const rawDate = tx.date || tx.createdAt || '';
      if (isDateInTargetMonth(rawDate, currentMonth)) {
        const key = tx.invoiceNo ? `INV:${tx.invoiceNo}` : `TX:${tx.id}`;
        if (!invoiceMap.has(key)) {
          const fr = Number(tx.freight) || 0;
          const hl = Number(tx.holding) || 0;
          const pt = Number(tx.point) || 0;
          const ot = Number(tx.others) || 0;
          invoiceMap.set(key, fr + hl + pt + ot);
        }
      }
    });

    return Array.from(invoiceMap.values()).reduce((sum, val) => sum + val, 0);
  }, [fgTransactions, currentMonth]);

  // 2. AUTO-CALCULATE SALARY & WAGES DIRECTLY FROM SALARY ATTENDANCE RECORDS (WITH APPLICABLE SALARY REVISIONS)
  const autoSalaryWages = useMemo(() => {
    return Math.round(
      (actualMonthAttendance || []).reduce((sum, r) => {
        const daysAmt = Number(r.perDayAmount) || 0;
        const otAmt = Number(r.otAmount) || 0;
        const refAmt = Number(r.refreshment) || 0;
        return sum + daysAmt + otAmt + refAmt;
      }, 0)
    );
  }, [actualMonthAttendance]);

  // 3. AUTO-CALCULATE CONSUMABLE GOODS & LPG DIRECTLY FROM RAW MATERIAL OUTWARD & NET AUDIT VALUES
  const { autoConsumableGoods, autoLpgCylinder, consumableBreakdownItems, lpgBreakdownItems } = useMemo(() => {
    const rmMap = new Map<string, { rate: number; name: string; unit: string }>();
    rmList.forEach(rm => {
      if (rm.id) {
        rmMap.set(rm.id, { rate: Number(rm.rate) || 0, name: rm.name || '', unit: rm.unit || '' });
      }
    });

    const isAuditTx = (t: (typeof rmTransactions)[number]) =>
      t.type === 'ADJUSTMENT' || (t.referenceNo || '').toLowerCase().includes('audit');

    let consumableSum = 0;
    let lpgSum = 0;
    const consumableItems: RmBreakdownItem[] = [];
    const lpgItems: RmBreakdownItem[] = [];

    const pushRow = (row: RmBreakdownItem, isLpg: boolean) => {
      if (isLpg) {
        lpgSum += row.amount;
        lpgItems.push(row);
      } else {
        consumableSum += row.amount;
        consumableItems.push(row);
      }
    };

    // Preserve historical closed months (Oct 2026 and earlier) exact previous calculation so submitted P&L reports never shift
    if (currentMonth && currentMonth < '2026-11') {
      const legacyOutTxns = rmTransactions.filter(t => {
        const txDate = t.date || t.createdAt;
        if (!isDateInTargetMonth(txDate, currentMonth)) return false;
        if (t.type === 'OUT') return true;
        if (t.type === 'ADJUSTMENT') {
          const ref = t.referenceNo || '';
          if (ref.includes('Diff: -') || ref.includes('(-') || ref.includes('Audit')) {
            return true;
          }
        }
        return false;
      });

      legacyOutTxns.forEach(t => {
        const rmInfo = t.rawMaterialId ? rmMap.get(t.rawMaterialId) : null;
        const itemRate = t.rate || (rmInfo ? rmInfo.rate : 0) || 0;
        const amt = (t.amount !== undefined && t.amount > 0) ? t.amount : (t.quantity * itemRate);
        const rawName = rmInfo ? rmInfo.name : 'Unknown Material';
        const itemName = rawName.toLowerCase();
        const isLpg = itemName.includes('lpg gas 33kg') || itemName.includes('lpg cylinder');

        pushRow({
          id: t.id || '',
          date: t.date || (t.createdAt ? t.createdAt.slice(0, 10) : ''),
          materialName: rawName,
          unit: rmInfo?.unit || '',
          type: t.type,
          quantity: Number(t.quantity) || 0,
          rate: Number(itemRate) || 0,
          amount: Number(amt) || 0,
          referenceNo: t.referenceNo,
          remarks: t.remarks,
          performedBy: t.performedBy,
        }, isLpg);
      });

      return {
        autoConsumableGoods: Math.round(consumableSum),
        autoLpgCylinder: Math.round(lpgSum),
        consumableBreakdownItems: consumableItems,
        lpgBreakdownItems: lpgItems,
      };
    }

    const monthTxs = rmTransactions.filter(t => {
      const txDate = t.date || t.createdAt;
      return isDateInTargetMonth(txDate, currentMonth);
    });

    // 3a. Regular non-audit OUTWARD consumption (Nov 2026 onwards)
    monthTxs.forEach(t => {
      if (isAuditTx(t) || t.type !== 'OUT') return;
      const rmInfo = t.rawMaterialId ? rmMap.get(t.rawMaterialId) : null;
      const itemRate = t.rate || (rmInfo ? rmInfo.rate : 0) || 0;
      const amt = (t.amount !== undefined && t.amount > 0) ? t.amount : (t.quantity * itemRate);
      const rawName = rmInfo ? rmInfo.name : 'Unknown Material';
      const itemName = rawName.toLowerCase();
      const isLpg = itemName.includes('lpg gas 33kg') || itemName.includes('lpg cylinder');

      pushRow({
        id: t.id || '',
        date: t.date || (t.createdAt ? t.createdAt.slice(0, 10) : ''),
        materialName: rawName,
        unit: rmInfo?.unit || '',
        type: t.type,
        quantity: Number(t.quantity) || 0,
        rate: Number(itemRate) || 0,
        amount: Number(amt) || 0,
        referenceNo: t.referenceNo,
        remarks: t.remarks,
        performedBy: t.performedBy,
      }, isLpg);
    });

    // 3b. Net Audit Adjustment per material in currentMonth (surplus '+' cancels out deficit '-'; net < 0 is consumed)
    const auditByRm = new Map<string, { netSignedQty: number; latestTx: (typeof rmTransactions)[number] }>();
    monthTxs.forEach(t => {
      if (!isAuditTx(t) || !t.rawMaterialId) return;
      const ref = t.referenceNo || '';
      const lower = ref.toLowerCase();
      const isSurplus = ref.includes('Diff: +') || (!ref.includes('Diff: -') && !lower.includes('deficit') && !lower.includes('damage') && !lower.includes('shortage') && t.type === 'IN');
      const qty = Number(t.quantity) || 0;
      const signedQty = isSurplus ? qty : -qty;
      const prev = auditByRm.get(t.rawMaterialId);
      auditByRm.set(t.rawMaterialId, {
        netSignedQty: (prev ? prev.netSignedQty : 0) + signedQty,
        latestTx: t,
      });
    });

    auditByRm.forEach(({ netSignedQty, latestTx }, rmId) => {
      if (netSignedQty >= -0.0001) return; // Surplus or zero net adjustment is not consumption
      const consumedQty = Math.round(Math.abs(netSignedQty) * 10000) / 10000;
      const rmInfo = rmMap.get(rmId);
      const itemRate = latestTx.rate || (rmInfo ? rmInfo.rate : 0) || 0;
      const amt = consumedQty * itemRate;
      const rawName = rmInfo ? rmInfo.name : 'Unknown Material';
      const itemName = rawName.toLowerCase();
      const isLpg = itemName.includes('lpg gas 33kg') || itemName.includes('lpg cylinder');

      pushRow({
        id: latestTx.id || rmId,
        date: latestTx.date || (latestTx.createdAt ? latestTx.createdAt.slice(0, 10) : ''),
        materialName: rawName,
        unit: rmInfo?.unit || '',
        type: 'ADJUSTMENT',
        quantity: consumedQty,
        rate: Number(itemRate) || 0,
        amount: Number(amt) || 0,
        referenceNo: latestTx.referenceNo,
        remarks: latestTx.remarks,
        performedBy: latestTx.performedBy,
      }, isLpg);
    });

    return {
      autoConsumableGoods: Math.round(consumableSum),
      autoLpgCylinder: Math.round(lpgSum),
      consumableBreakdownItems: consumableItems,
      lpgBreakdownItems: lpgItems,
    };
  }, [rmList, rmTransactions, currentMonth]);

  // 3B. AUTO-CALCULATE RAW MATERIAL (CONSUMABLE GOODS) INWARD / PURCHASES FOR CURRENT MONTH
  const autoRawMaterialPurchase = useMemo(() => {
    const rmMap = new Map<string, { rate: number; name: string }>();
    rmList.forEach(rm => {
      if (rm.id) {
        rmMap.set(rm.id, { rate: Number(rm.rate) || 0, name: rm.name || '' });
      }
    });

    const monthlyInTxns = rmTransactions.filter(t => {
      const txDate = t.date || t.createdAt;
      // Filter strictly for IN (inward purchases) for active month & EXCLUDE RM Audit adjustments
      return isDateInTargetMonth(txDate, currentMonth) && t.type === 'IN' && !isRMAuditTransaction(t);
    });

    let totalPurchase = 0;
    monthlyInTxns.forEach(t => {
      const rmInfo = t.rawMaterialId ? rmMap.get(t.rawMaterialId) : null;
      const itemRate = t.rate || (rmInfo ? rmInfo.rate : 0) || 0;
      const amt = (t.amount !== undefined && t.amount > 0) ? t.amount : (Number(t.quantity) * Number(itemRate));
      totalPurchase += Number(amt) || 0;
    });

    return Math.round(totalPurchase);
  }, [rmList, rmTransactions, currentMonth]);

  // Load saved values from database
  useEffect(() => {
    if (report?.expenses) {
      const map: Record<string, number> = {};
      const loadedCustomParties: string[] = [];
      const loadedCustomExpenses: string[] = [];
      const activeExpNames: string[] = [];

      report.expenses.forEach(e => {
        map[e.name] = e.amount;
        if (e.name.startsWith('CUSTOM_PARTY:')) {
          const pName = e.name.replace('CUSTOM_PARTY:', '');
          if (pName && !loadedCustomParties.includes(pName) && !DEFAULT_SISTER_PARTIES.includes(pName)) {
            loadedCustomParties.push(pName);
          }
        }
        if (e.name.startsWith('CUSTOM_EXP:')) {
          const expName = e.name.replace('CUSTOM_EXP:', '');
          if (expName && !loadedCustomExpenses.includes(expName) && !DEFAULT_EXPENSE_CATEGORIES.includes(expName)) {
            loadedCustomExpenses.push(expName);
          }
        } else if (e.name.startsWith('EXP:')) {
          const expName = e.name.replace('EXP:', '');
          if (e.amount > 0) {
            activeExpNames.push(expName);
          }
          if (expName && !loadedCustomExpenses.includes(expName) && !DEFAULT_EXPENSE_CATEGORIES.includes(expName)) {
            loadedCustomExpenses.push(expName);
          }
        }
      });

      setManualData(map);
      if (loadedCustomParties.length > 0) {
        setCustomParties(prev => Array.from(new Set([...prev, ...loadedCustomParties])));
      }
      if (loadedCustomExpenses.length > 0) {
        setCustomExpenses(prev => Array.from(new Set([...prev, ...loadedCustomExpenses])));
      }
      if (activeExpNames.length > 0) {
        setUserAddedExpenses(prev => Array.from(new Set([...prev, ...activeExpNames])));
      }
    }
  }, [report]);

  const handleManualChange = (name: string, value: string) => {
    setManualData(prev => ({ ...prev, [name]: value === '' ? 0 : Number(value) }));
    setSaveSuccess(false);
  };

  const handleAddCustomParty = (nameToAdd?: string) => {
    const trimmed = (nameToAdd || newPartyInput).trim();
    if (!trimmed) return;
    if (!DEFAULT_SISTER_PARTIES.includes(trimmed) && !customParties.includes(trimmed)) {
      setCustomParties(prev => [...prev, trimmed]);
      setManualData(prev => ({ ...prev, [`CUSTOM_PARTY:${trimmed}`]: 1 }));
    }
    setUserAddedParties(prev => Array.from(new Set([...prev, trimmed])));
    setNewPartyInput('');
    setShowSalesPartyDropdown(false);
    setShowReconPartyDropdown(false);
  };

  const handleRemoveParty = (party: string) => {
    setUserAddedParties(prev => prev.filter(p => p !== party));
    if (customParties.includes(party)) {
      setCustomParties(prev => prev.filter(p => p !== party));
    }
    setManualData(prev => {
      const next = { ...prev };
      delete next[`CUSTOM_PARTY:${party}`];
      delete next[`SALE:${party}:WOGST`];
      delete next[`SALE:${party}:WGST`];
      delete next[`PURCHASE:${party}:WOGST`];
      delete next[`PURCHASE:${party}:WGST`];
      return next;
    });
  };

  // Add standard or custom expense category directly to active list
  const handleAddExpenseCategory = (exp: string) => {
    const trimmed = exp.trim();
    if (!trimmed) return;
    
    if (!DEFAULT_EXPENSE_CATEGORIES.includes(trimmed) && !customExpenses.includes(trimmed)) {
      setCustomExpenses(prev => [...prev, trimmed]);
      setManualData(prev => ({
        ...prev,
        [`CUSTOM_EXP:${trimmed}`]: 1,
        [`EXP:${trimmed}`]: prev[`EXP:${trimmed}`] || 0
      }));
    } else {
      setManualData(prev => ({ ...prev, [`EXP:${trimmed}`]: prev[`EXP:${trimmed}`] || 0 }));
    }

    setUserAddedExpenses(prev => Array.from(new Set([...prev, trimmed])));
    setSessionAddedExpenses(prev => Array.from(new Set([...prev, trimmed])));
    setExpenseSearchQuery('');
    setShowExpenseDropdown(false);
  };

  const handleRemoveExpense = (exp: string) => {
    setUserAddedExpenses(prev => prev.filter(e => e !== exp));
    setSessionAddedExpenses(prev => prev.filter(e => e !== exp));
    if (customExpenses.includes(exp)) {
      setCustomExpenses(prev => prev.filter(e => e !== exp));
    }
    setManualData(prev => {
      const next = { ...prev };
      delete next[`EXP:${exp}`];
      delete next[`EXP_MANUAL:${exp}`];
      delete next[`CUSTOM_EXP:${exp}`];
      return next;
    });
  };

  const handleToggleManualExpense = (exp: string, enableManual: boolean, currentEffectiveVal: number) => {
    setManualData(prev => {
      const next = { ...prev };
      if (enableManual) {
        next[`EXP_MANUAL:${exp}`] = 1;
        if (next[`EXP:${exp}`] === undefined) {
          next[`EXP:${exp}`] = currentEffectiveVal;
        }
      } else {
        next[`EXP_MANUAL:${exp}`] = 0;
        delete next[`EXP:${exp}`];
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (!report?.id) return;
    setIsSaving(true);
    try {
      // Save only manual entries/overrides.
      // Auto-calculated categories (Freight Outward, Salary & Wages, Consumable Goods, LPG Cylinder)
      // stay live so new entries added later in the month reflect automatically in P&L.
      const dataToSave = { ...manualData };

      await saveBatchMonthlyExpenses(report.id, dataToSave, user?.name || 'System');
      refetchReport();
      clearMonthlyConversionCache();
      queryClient.invalidateQueries({ queryKey: ['monthlyConversionStats'] });
      queryClient.invalidateQueries({ queryKey: ['conversionCostTrend'] });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (e) {
      console.error('Failed to save MR data', e);
      alert('Failed to save report data. Please try again.');
    }
    setIsSaving(false);
  };

  // --- AUTOMATIC CALCULATIONS & MAPPINGS ---

  // 1. PAPER INVENTORY (Opening, Purchase, Audit Adjustment, Consumption, Closing)
  // HDPE is tracked in a separate row: Qty in Mtr (with Kg in bracket via hdpeMtrToKg), Amount strictly from Mtr * Rate.
  const paperStats = useMemo(() => {
    type PaperBucket = {
      opnQty: number; opnAmt: number; opnMtr: number;
      purQty: number; purAmt: number; purMtr: number;
      adjQty: number; adjAmt: number; adjMtr: number;
      conQty: number; conAmt: number; conMtr: number;
      cloQty: number; cloAmt: number; cloMtr: number;
      isMtrCategory?: boolean;
    };
    const makeBucket = (isMtrCategory = false): PaperBucket => ({
      opnQty: 0, opnAmt: 0, opnMtr: 0,
      purQty: 0, purAmt: 0, purMtr: 0,
      adjQty: 0, adjAmt: 0, adjMtr: 0,
      conQty: 0, conAmt: 0, conMtr: 0,
      cloQty: 0, cloAmt: 0, cloMtr: 0,
      isMtrCategory,
    });
    const stats: Record<string, PaperBucket> = {
      "Semi Kraft": makeBucket(false),
      "Virgin Kraft": makeBucket(false),
      "Chennai": makeBucket(false),
      "Others": makeBucket(false),
      "HDPE": makeBucket(true),
    };

    const reelMap = new Map<string, { type: string; rate: number; isHdpe: boolean; reelSize: number }>();
    reels.forEach(r => {
      let type = "Semi Kraft";
      const pt = (r.paperType || '').toLowerCase();
      const isHdpe = pt.trim() === 'hdpe';
      if (isHdpe) type = "HDPE";
      else if (pt.includes('virgin') || pt.includes('vk')) type = "Virgin Kraft";
      else if (pt.includes('chennai') || pt.includes('duplex')) type = "Chennai";
      else if (pt.includes('other')) type = "Others";
      else if (pt.includes('sk') || pt.includes('semi')) type = "Semi Kraft";
      else if (pt.trim() !== '') type = "Others";
      reelMap.set(r.id!, { type, rate: r.rate || 0, isHdpe, reelSize: Number(r.reelSize) || 0 });
    });

    const { monthStart, monthEnd } = getSafeMonthBounds(currentMonth);

    reelTxns.forEach(txn => {
      const reelInfo = reelMap.get(txn.reelId);
      if (!reelInfo) return; // Skip transactions belonging to deleted or archived reels

      const type = (reelInfo.type && stats[reelInfo.type]) ? reelInfo.type : "Semi Kraft";
      const rate = reelInfo.rate || 0;
      const date = txn.date;
      const rawQty = Number(txn.quantity) || 0;
      const qty = reelInfo.isHdpe && reelInfo.reelSize > 0 ? hdpeMtrToKg(rawQty, reelInfo.reelSize) : rawQty;
      const mtr = reelInfo.isHdpe ? rawQty : 0;
      const amt = rawQty * rate;

      const isAuditTxn = (txn.notes || '').toLowerCase().includes('audit');

      if (date < monthStart) {
        if (txn.type === 'INWARD') {
          stats[type].opnQty += qty;
          stats[type].opnMtr += mtr;
          stats[type].opnAmt += amt;
        } else if (txn.type === 'OUTWARD' || txn.type === 'ALLOCATION') {
          stats[type].opnQty -= qty;
          stats[type].opnMtr -= mtr;
          stats[type].opnAmt -= amt;
        }
      } else if (date >= monthStart && date < monthEnd) {
        if (isAuditTxn) {
          // Physical Stock Audit adjustments are tracked separately and excluded from supplier purchases
          if (txn.type === 'INWARD') {
            stats[type].adjQty += qty;
            stats[type].adjMtr += mtr;
            stats[type].adjAmt += amt;
          } else if (txn.type === 'OUTWARD') {
            stats[type].adjQty -= qty;
            stats[type].adjMtr -= mtr;
            stats[type].adjAmt -= amt;
          }
        } else {
          // Genuine supplier purchase
          if (txn.type === 'INWARD') {
            stats[type].purQty += qty;
            stats[type].purMtr += mtr;
            stats[type].purAmt += amt;
          } else if (txn.type === 'OUTWARD' || txn.type === 'ALLOCATION') {
            stats[type].conQty += qty;
            stats[type].conMtr += mtr;
            stats[type].conAmt += amt;
          }
        }
      }
    });

    Object.keys(stats).forEach(type => {
      const manualOpnQty = manualData[`PAPER:${type}:OPN_QTY`];
      const manualOpnAmt = manualData[`PAPER:${type}:OPN_AMT`];
      const manualPurQty = manualData[`PAPER:${type}:PUR_QTY`];
      const manualPurAmt = manualData[`PAPER:${type}:PUR_AMT`];
      const manualAdjQty = manualData[`PAPER:${type}:ADJ_QTY`];
      const manualAdjAmt = manualData[`PAPER:${type}:ADJ_AMT`];
      const manualConQty = manualData[`PAPER:${type}:CON_QTY`];
      const manualConAmt = manualData[`PAPER:${type}:CON_AMT`];

      if (manualOpnQty !== undefined) stats[type].opnQty = manualOpnQty;
      if (manualOpnAmt !== undefined) stats[type].opnAmt = manualOpnAmt;
      if (manualPurQty !== undefined) stats[type].purQty = manualPurQty;
      if (manualPurAmt !== undefined) stats[type].purAmt = manualPurAmt;
      if (manualAdjQty !== undefined) stats[type].adjQty = manualAdjQty;
      if (manualAdjAmt !== undefined) stats[type].adjAmt = manualAdjAmt;
      if (manualConQty !== undefined) stats[type].conQty = manualConQty;
      if (manualConAmt !== undefined) stats[type].conAmt = manualConAmt;

      stats[type].cloQty = stats[type].opnQty + stats[type].purQty + stats[type].adjQty - stats[type].conQty;
      stats[type].cloMtr = stats[type].opnMtr + stats[type].purMtr + stats[type].adjMtr - stats[type].conMtr;
      stats[type].cloAmt = stats[type].opnAmt + stats[type].purAmt + stats[type].adjAmt - stats[type].conAmt;
    });

    return stats;
  }, [reels, reelTxns, currentMonth, manualData]);

  const paperTotals = useMemo(() => {
    const hdpe = paperStats['HDPE'];
    const totals = Object.values(paperStats).reduce((acc, curr) => ({
      opnQty: acc.opnQty + curr.opnQty,
      opnAmt: acc.opnAmt + curr.opnAmt,
      purQty: acc.purQty + curr.purQty,
      purAmt: acc.purAmt + curr.purAmt,
      adjQty: acc.adjQty + curr.adjQty,
      adjAmt: acc.adjAmt + curr.adjAmt,
      conQty: acc.conQty + curr.conQty,
      conAmt: acc.conAmt + curr.conAmt,
      cloQty: acc.cloQty + curr.cloQty,
      cloAmt: acc.cloAmt + curr.cloAmt,
    }), { opnQty: 0, opnAmt: 0, purQty: 0, purAmt: 0, adjQty: 0, adjAmt: 0, conQty: 0, conAmt: 0, cloQty: 0, cloAmt: 0 });
    return {
      ...totals,
      opnPaperKg: totals.opnQty - (hdpe?.opnQty || 0),
      opnHdpeMtr: hdpe?.opnMtr || 0,
      opnHdpeKg: hdpe?.opnQty || 0,
      purPaperKg: totals.purQty - (hdpe?.purQty || 0),
      purHdpeMtr: hdpe?.purMtr || 0,
      purHdpeKg: hdpe?.purQty || 0,
      conPaperKg: totals.conQty - (hdpe?.conQty || 0),
      conHdpeMtr: hdpe?.conMtr || 0,
      conHdpeKg: hdpe?.conQty || 0,
      cloPaperKg: totals.cloQty - (hdpe?.cloQty || 0),
      cloHdpeMtr: hdpe?.cloMtr || 0,
      cloHdpeKg: hdpe?.cloQty || 0,
    };
  }, [paperStats]);

  const allParties = useMemo(() => {
    return Array.from(new Set([...DEFAULT_SISTER_PARTIES, ...customParties]));
  }, [customParties]);

  const allExpensesList = useMemo(() => {
    return Array.from(new Set([
      ...DEFAULT_EXPENSE_CATEGORIES,
      ...customExpenses,
      ...dbCategories,
      ...Object.keys(cashLedgerExpenseTotals),
    ])).filter(Boolean);
  }, [customExpenses, dbCategories, cashLedgerExpenseTotals]);

  // SCRAP (CASH) REVENUE (Displayed for visibility, not added to Nett Sale)
  const cashScrapRevenue = useMemo(() => {
    if (manualData['SALE:SCRAP(CASH):OVERRIDE'] !== undefined) {
      return manualData['SALE:SCRAP(CASH):OVERRIDE'];
    }
    return scrapList
      .filter(s => s.paymentType === 'CASH' && isDateInTargetMonth(s.date, currentMonth))
      .reduce((acc, curr) => acc + (Number(curr.totalValue) || 0), 0);
  }, [scrapList, currentMonth, manualData]);

  // SMART VISIBILITY FOR PARTIES:
  const visibleSaleParties = useMemo(() => {
    if (!activeOnlyMode) return allParties;
    return allParties.filter(party => {
      if (userAddedParties.includes(party)) return true;
      const wogst = manualData[`SALE:${party}:WOGST`] || 0;
      const wgst = manualData[`SALE:${party}:WGST`] || 0;
      const purWogst = manualData[`PURCHASE:${party}:WOGST`] || 0;
      const purWgst = manualData[`PURCHASE:${party}:WGST`] || 0;
      return wogst !== 0 || wgst !== 0 || purWogst !== 0 || purWgst !== 0;
    });
  }, [allParties, activeOnlyMode, userAddedParties, manualData]);

  const inactiveParties = useMemo(() => {
    return allParties.filter(p => !visibleSaleParties.includes(p));
  }, [allParties, visibleSaleParties]);

  // Sales totals: NETT SALE uses strictly Tally Data (Main Sale) minus Credit Note.
  // Party / Sister-concern rows and Scrap (Cash) displayed above are for reference/reconciliation only.
  const tallyDataWOGST = manualData['SALE:TALLY DATA:WOGST'] || 0;
  const tallyDataWGST = manualData['SALE:TALLY DATA:WGST'] || 0;
  const creditNoteWOGST = manualData['SALE:CREDIT NOTE:WOGST'] || 0;
  const creditNoteWGST = manualData['SALE:CREDIT NOTE:WGST'] || 0;

  const netSaleWithoutGST = tallyDataWOGST - creditNoteWOGST;
  const netSaleWithGST = tallyDataWGST - creditNoteWGST;

  // 1. Kraft Paper Purchase:
  // Auto Without GST comes from Paper Inventory & Consumption Reconciliation (paperTotals.purAmt)
  // Auto With GST = Without GST + 18% GST
  const autoKraftPurchaseWOGST = Math.round(paperTotals.purAmt);
  const autoKraftPurchaseWGST = Math.round(autoKraftPurchaseWOGST * 1.18);

  const kraftPurchaseWOGST = manualData['PURCHASE:KRAFT_PAPER:WOGST'] !== undefined
    ? Math.round(Number(manualData['PURCHASE:KRAFT_PAPER:WOGST']) || 0)
    : autoKraftPurchaseWOGST;

  const kraftPurchaseWGST = manualData['PURCHASE:KRAFT_PAPER:WGST'] !== undefined
    ? Math.round(Number(manualData['PURCHASE:KRAFT_PAPER:WGST']) || 0)
    : (manualData['PURCHASE:KRAFT_PAPER:WOGST'] !== undefined
        ? Math.round((Number(manualData['PURCHASE:KRAFT_PAPER:WOGST']) || 0) * 1.18)
        : autoKraftPurchaseWGST);
  
  // 2. Other Consumable Goods Purchase:
  // Auto Without GST comes from Raw Material inward transactions
  // Auto With GST = Without GST + 18% GST
  const autoConsumablePurchaseWOGST = Math.round(autoRawMaterialPurchase);
  const autoConsumablePurchaseWGST = Math.round(autoConsumablePurchaseWOGST * 1.18);

  const consumablePurchaseWOGST = manualData['PURCHASE:CONSUMABLES:WOGST'] !== undefined
    ? Math.round(Number(manualData['PURCHASE:CONSUMABLES:WOGST']) || 0)
    : autoConsumablePurchaseWOGST;

  const consumablePurchaseWGST = manualData['PURCHASE:CONSUMABLES:WGST'] !== undefined
    ? Math.round(Number(manualData['PURCHASE:CONSUMABLES:WGST']) || 0)
    : (manualData['PURCHASE:CONSUMABLES:WOGST'] !== undefined
        ? Math.round((Number(manualData['PURCHASE:CONSUMABLES:WOGST']) || 0) * 1.18)
        : autoConsumablePurchaseWGST);

  const legacyCurrentMonthPurchaseWOGST = Math.round(Number(manualData['PURCHASE:CURRENT_MONTH:WOGST']) || 0);
  const legacyCurrentMonthPurchaseWGST = Math.round(Number(manualData['PURCHASE:CURRENT_MONTH:WGST']) || 0);

  const currentMonthPurchaseWOGST = (kraftPurchaseWOGST + consumablePurchaseWOGST) > 0 
    ? Math.round(kraftPurchaseWOGST + consumablePurchaseWOGST)
    : legacyCurrentMonthPurchaseWOGST;

  const currentMonthPurchaseWGST = (kraftPurchaseWGST + consumablePurchaseWGST) > 0
    ? Math.round(kraftPurchaseWGST + consumablePurchaseWGST)
    : legacyCurrentMonthPurchaseWGST;

  // Paper Used:
  const paperUsedWOGST = manualData['PAPER_USED:WOGST'] !== undefined ? manualData['PAPER_USED:WOGST'] : paperTotals.conAmt;
  const paperUsedWGST = manualData['PAPER_USED:WGST'] !== undefined ? manualData['PAPER_USED:WGST'] : Math.round(paperUsedWOGST * 1.18);

  // Reconciliation Party rows:
  const partyPurchases = useMemo(() => {
    return visibleSaleParties.map(party => {
      const purWOGST = manualData[`PURCHASE:${party}:WOGST`] || 0;
      const purWGST = manualData[`PURCHASE:${party}:WGST`] || 0;
      const saleWOGST = manualData[`SALE:${party}:WOGST`] || 0;
      const saleWGST = manualData[`SALE:${party}:WGST`] || 0;

      const diffWOGST = saleWOGST - purWOGST;
      const diffWGST = saleWGST - purWGST;

      return { party, purWOGST, purWGST, saleWOGST, saleWGST, diffWOGST, diffWGST };
    });
  }, [visibleSaleParties, manualData]);

  const scrapCashPurWOGST = manualData['PURCHASE:SCRAP(CASH):WOGST'] || 0;
  const scrapCashPurWGST = manualData['PURCHASE:SCRAP(CASH):WGST'] || 0;
  const scrapCashDiffWOGST = cashScrapRevenue - scrapCashPurWOGST;
  const scrapCashDiffWGST = cashScrapRevenue - scrapCashPurWGST;

  // Grand Total Purchases:
  const gTotalPurchaseWOGST = paperUsedWOGST + partyPurchases.reduce((acc, p) => acc + p.purWOGST, 0);
  const gTotalPurchaseWGST = paperUsedWGST + partyPurchases.reduce((acc, p) => acc + p.purWGST, 0);

  // Differences:
  const grandDiffWOGST = netSaleWithoutGST - gTotalPurchaseWOGST;
  const grandDiffWGST = netSaleWithGST - gTotalPurchaseWGST;

  // Helper to resolve live auto-calculated expense value
  const getAutoExpenseValue = (cat: string): number => {
    if (cat === "Freight Outward Charges") {
      if (currentMonth >= '2026-10' && cashLedgerExpenseTotals[cat] !== undefined && cashLedgerExpenseTotals[cat] > 0) {
        return cashLedgerExpenseTotals[cat];
      }
      return autoFreightOutward;
    }
    if (cat === "Salary with Director Remuneration") {
      return autoSalaryWages;
    }
    if (cat === "Consumable Goods (Excl. Gas)" || cat === "Consumable Goods") {
      return autoConsumableGoods;
    }
    if (cat === "LPG Cylinder") {
      return autoLpgCylinder;
    }
    // Auto-map from Cash Ledger if present for this category (Only for October 2026 onwards to keep prior months as-is)
    if (currentMonth >= '2026-10' && cashLedgerExpenseTotals[cat] !== undefined && cashLedgerExpenseTotals[cat] > 0) {
      return cashLedgerExpenseTotals[cat];
    }
    return 0;
  };

  // Helper to resolve effective expense amount (uses saved manual figure if Manual is ticked, otherwise live Auto)
  const getEffectiveExpenseValue = (cat: string): number => {
    const isManualLocked = manualData[`EXP_MANUAL:${cat}`] === 1;
    const manualVal = manualData[`EXP:${cat}`];
    if (isManualLocked) {
      return manualVal || 0;
    }
    const autoVal = getAutoExpenseValue(cat);
    if (autoVal > 0) {
      return autoVal;
    }
    return manualVal || 0;
  };

  // SMART VISIBILITY FOR EXPENSES:
  // Strictly show ONLY expenses that have an actual expense amount > 0 in this month
  // If an expense is 0, its name MUST BE HIDDEN completely!
  const visibleExpenses = useMemo(() => {
    return allExpensesList.filter(exp => {
      const amt = getEffectiveExpenseValue(exp);
      // 1. Strictly show if amount > 0 (from Cash Ledger, Freight, Salary, RM, or manual)
      if (amt !== undefined && amt > 0) return true;
      // 2. Or if user explicitly clicked 'Add Expense' in this session or locked Manual mode
      if (sessionAddedExpenses.includes(exp) || manualData[`EXP_MANUAL:${exp}`] === 1) return true;
      // 3. Otherwise HIDE completely! (Expenses with 0 remain hidden)
      return false;
    });
  }, [allExpensesList, sessionAddedExpenses, manualData, autoFreightOutward, autoSalaryWages, autoConsumableGoods, autoLpgCylinder, cashLedgerExpenseTotals, currentMonth]);

  const unselectedExpenses = useMemo(() => {
    return allExpensesList.filter(e => !visibleExpenses.includes(e));
  }, [allExpensesList, visibleExpenses]);

  // Filtered dropdown list based on search query
  const filteredAvailableExpenses = useMemo(() => {
    const query = expenseSearchQuery.toLowerCase().trim();
    if (!query) return unselectedExpenses;
    return unselectedExpenses.filter(e => e.toLowerCase().includes(query));
  }, [unselectedExpenses, expenseSearchQuery]);

  // Operational Expenses calculation: Strictly sums active visible expenses (> 0)
  const totalExpenses = useMemo(() => {
    return visibleExpenses.reduce((acc, cat) => acc + getEffectiveExpenseValue(cat), 0);
  }, [visibleExpenses, manualData, autoFreightOutward, autoSalaryWages, autoConsumableGoods, autoLpgCylinder, cashLedgerExpenseTotals]);

  // NET PROFIT
  const netProfit = grandDiffWOGST - totalExpenses;
  const profitMarginPercent = netSaleWithoutGST > 0 ? ((netProfit / netSaleWithoutGST) * 100).toFixed(1) : '0';

  // Stock Valuations
  const fgStockValue = useMemo(() => fgList.reduce((acc, curr) => acc + ((curr.closingBalance || 0) * (curr.rate || 0)), 0), [fgList]);
  const nonMovingStockValue = useMemo(() => fgList.reduce((acc, curr) => acc + ((curr.nonMovingBalance || 0) * (curr.rate || 0)), 0), [fgList]);
  const rmStockValue = useMemo(() => rmList.reduce((acc, curr) => acc + ((curr.closingBalance || 0) * (curr.rate || 0)), 0), [rmList]);
  const monthlyWipTotals = useMemo(
    () => computeMonthlyWipTotals(wipPayload, currentMonth),
    [wipPayload, currentMonth]
  );
  const wipBoxStockValue = isDec2026OrLaterWip ? monthlyWipTotals.boxValue : 0;
  const wipPaperStockValue = isDec2026OrLaterWip ? monthlyWipTotals.paperValue : 0;
  const wipStockValue = isDec2026OrLaterWip
    ? (wipBoxStockValue + wipPaperStockValue)
    : (manualData['STOCK:WIP'] || 0);
  const paperStockValue = paperTotals.cloAmt;
  const grandTotalStock = fgStockValue + nonMovingStockValue + wipStockValue + paperStockValue + rmStockValue;

  // Month Title
  const monthFormattedTitle = useMemo(() => {
    if (!currentMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonth)) {
      return 'Select Month';
    }
    try {
      const [y, m] = currentMonth.split('-');
      const d = new Date(Number(y), Number(m) - 1, 1);
      return format(d, 'MMMM yyyy');
    } catch {
      return currentMonth;
    }
  }, [currentMonth]);

  // Effective expense breakdown with live mapped values for export
  const expenseBreakup = useMemo(() => {
    return visibleExpenses.map(exp => ({
      name: exp,
      amount: getEffectiveExpenseValue(exp)
    }));
  }, [visibleExpenses, manualData, autoFreightOutward, autoSalaryWages, autoConsumableGoods, autoLpgCylinder]);

  // --- ANNEXURE BREAKDOWN LISTS FOR EXCEL EXPORT ---
  const salaryBreakdown = useMemo(() => {
    const empMap = new Map<string, any>();
    (employees || []).forEach(emp => {
      if (emp.id) empMap.set(emp.id, emp);
    });

    const sourceAttendance = isOwnerSalaryAdmin(user) ? actualMonthAttendance : monthAttendance;
    const breakdown = (sourceAttendance || []).map(r => {
      const emp = empMap.get(r.employeeId);
      const daysAmt = Number(r.perDayAmount) || 0;
      const otAmt = Number(r.otAmount) || 0;
      const refAmt = Number(r.refreshment) || 0;
      const presentDays = Number(r.present) || 0;
      const [ymYear, ymMonth] = String(r.date || currentMonth).split('-').map(Number);
      const monthDays = ymYear && ymMonth ? new Date(ymYear, ymMonth, 0).getDate() : 30;
      const perDayRate = presentDays > 0 ? Math.round(daysAmt / presentDays) : (emp?.basicSalary ? Math.round(emp.basicSalary / monthDays) : 0);
      const total = Math.round(daysAmt + otAmt + refAmt);

      return {
        employeeCode: emp?.employeeCode || '',
        employeeName: emp?.name || `Employee #${(r.employeeId || '').slice(0, 6)}`,
        category: emp?.category || '',
        contractorName: emp?.contractorName || '',
        designation: emp?.designation || '',
        presentDays,
        perDayAmount: perDayRate,
        dayAmount: Math.round(daysAmt),
        otHours: Number(r.otHours) || 0,
        otAmount: Math.round(otAmt),
        refreshment: Math.round(refAmt),
        total,
      };
    });

    return breakdown.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }, [monthAttendance, actualMonthAttendance, employees, user]);

  const freightBreakdown = useMemo(() => {
    const outwards = fgTransactions.filter(t => t.type === 'OUT' && (t.invoiceNo || t.freight || t.holding));
    const invoiceMap = new Map<string, any>();

    outwards.forEach(tx => {
      const rawDate = tx.date || tx.createdAt || '';
      if (isDateInTargetMonth(rawDate, currentMonth)) {
        const key = tx.invoiceNo ? `INV:${tx.invoiceNo}` : `TX:${tx.id}`;
        if (!invoiceMap.has(key)) {
          const fr = Number(tx.freight) || 0;
          const hl = Number(tx.holding) || 0;
          const pt = Number(tx.point) || 0;
          const ot = Number(tx.others) || 0;
          const tot = fr + hl + pt + ot;
          invoiceMap.set(key, {
            date: rawDate.slice(0, 10),
            invoiceNo: tx.invoiceNo || '-',
            vehicleNo: tx.vehicleNo || '-',
            customerName: tx.customerName || '-',
            transporterName: tx.transporterName || '-',
            freight: Math.round(fr),
            holding: Math.round(hl),
            point: Math.round(pt),
            others: Math.round(ot),
            total: Math.round(tot),
          });
        }
      }
    });

    return Array.from(invoiceMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [fgTransactions, currentMonth]);

  const consumableBreakdown = useMemo(() => {
    return (consumableBreakdownItems || []).map(item => ({
      date: item.date,
      materialName: item.materialName,
      unit: item.unit,
      type: item.type,
      quantity: item.quantity,
      rate: item.rate,
      amount: item.amount,
      referenceNo: item.referenceNo || '',
      remarks: item.remarks || '',
    }));
  }, [consumableBreakdownItems]);

  const lpgBreakdown = useMemo(() => {
    return (lpgBreakdownItems || []).map(item => ({
      date: item.date,
      materialName: item.materialName,
      unit: item.unit,
      type: item.type,
      quantity: item.quantity,
      rate: item.rate,
      amount: item.amount,
      referenceNo: item.referenceNo || '',
      remarks: item.remarks || '',
    }));
  }, [lpgBreakdownItems]);

  const cashLedgerBreakdown = useMemo(() => {
    return (rawCashLedgerEntries || []).map(e => ({
      date: e.date,
      expenseHead: e.expenseHead,
      narration: e.narration || '',
      voucherNo: e.voucherNo || '',
      paymentMode: e.paymentMode,
      amount: Number(e.dr) > 0 ? Number(e.dr) : Number(e.cr) || 0,
      partyName: '',
    })).sort((a, b) => a.date.localeCompare(b.date));
  }, [rawCashLedgerEntries]);

  // Dedicated Sheet Configuration for EVERY Visible Operational Expense
  const expenseSheets = useMemo(() => {
    const usedNames = new Set<string>(['profit_loss_statement']);
    const sheets: any[] = [];
    const rawEntries = rawCashLedgerEntries || [];

    visibleExpenses.forEach(exp => {
      const isConsumable = exp === "Consumable Goods (Excl. Gas)" || exp === "Consumable Goods";
      const isLpg = exp === "LPG Cylinder";
      const effectiveAmt = getEffectiveExpenseValue(exp);

      // Match cash ledger entries for this expense head (case-insensitive)
      const expLower = exp.trim().toLowerCase();
      const matchingCash = rawEntries.filter(
        e => (e.expenseHead || '').trim().toLowerCase() === expLower
      );

      // Sanitize sheet name for Excel (max 26 chars, no forbidden chars)
      let cleanName = exp.replace(/[\\/?*\[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleanName.length > 25) cleanName = cleanName.slice(0, 25).trim();
      if (!cleanName) cleanName = 'Expense';
      let finalName = cleanName;
      let counter = 1;
      while (usedNames.has(finalName.toLowerCase())) {
        finalName = `${cleanName.slice(0, 22)}_${counter}`;
        counter++;
      }
      usedNames.add(finalName.toLowerCase());

      const items: any[] = [];

      if (isConsumable && autoConsumableGoods > 0) {
        (consumableBreakdownItems || []).forEach(rm => {
          items.push({
            date: rm.date,
            materialName: rm.materialName,
            unit: rm.unit,
            quantity: rm.quantity,
            rate: rm.rate,
            amount: rm.amount,
            referenceNo: rm.referenceNo || '',
            remarks: rm.remarks || '',
          });
        });
        matchingCash.forEach(ce => {
          items.push({
            date: ce.date,
            voucherNo: ce.voucherNo || '',
            narration: ce.narration || '',
            paymentMode: ce.paymentMode,
            amount: Number(ce.dr) > 0 ? Number(ce.dr) : Number(ce.cr) || 0,
          });
        });
        sheets.push({
          expenseName: exp,
          sheetName: finalName,
          totalAmount: effectiveAmt,
          items,
          type: 'RM_BREAKDOWN',
        });
      } else if (isLpg && autoLpgCylinder > 0) {
        (lpgBreakdownItems || []).forEach(rm => {
          items.push({
            date: rm.date,
            materialName: rm.materialName,
            unit: rm.unit,
            quantity: rm.quantity,
            rate: rm.rate,
            amount: rm.amount,
            referenceNo: rm.referenceNo || '',
            remarks: rm.remarks || '',
          });
        });
        matchingCash.forEach(ce => {
          items.push({
            date: ce.date,
            voucherNo: ce.voucherNo || '',
            narration: ce.narration || '',
            paymentMode: ce.paymentMode,
            amount: Number(ce.dr) > 0 ? Number(ce.dr) : Number(ce.cr) || 0,
          });
        });
        sheets.push({
          expenseName: exp,
          sheetName: finalName,
          totalAmount: effectiveAmt,
          items,
          type: 'RM_BREAKDOWN',
        });
      } else {
        // Cash Ledger entries (e.g. Salary with Director Remuneration, Freight Outward, Tea, Electricity, etc.)
        matchingCash.forEach(ce => {
          items.push({
            date: ce.date,
            voucherNo: ce.voucherNo || '',
            narration: ce.narration || '',
            paymentMode: ce.paymentMode,
            amount: Number(ce.dr) > 0 ? Number(ce.dr) : Number(ce.cr) || 0,
          });
        });

        // Fallback: If Freight Outward has 0 cash ledger entries, check freight invoice outwards
        if (exp === "Freight Outward Charges" && items.length === 0 && freightBreakdown.length > 0) {
          freightBreakdown.forEach(fb => {
            items.push({
              date: fb.date,
              voucherNo: fb.invoiceNo,
              narration: `${fb.customerName} (Vehicle: ${fb.vehicleNo}${fb.transporterName ? ', Transporter: ' + fb.transporterName : ''})`,
              paymentMode: 'BANK/DISPATCH',
              amount: fb.total,
            });
          });
        }

        sheets.push({
          expenseName: exp,
          sheetName: finalName,
          totalAmount: effectiveAmt,
          items,
          type: 'CASH_LEDGER',
        });
      }
    });

    return sheets;
  }, [visibleExpenses, rawCashLedgerEntries, consumableBreakdownItems, lpgBreakdownItems, autoConsumableGoods, autoLpgCylinder, freightBreakdown, manualData]);

  // Parameters pack for PDF and Excel export
  const exportParams = useMemo(() => ({
    monthFormattedTitle,
    paperStats,
    paperTotals,
    visibleSaleParties,
    manualData,
    cashScrapRevenue,
    tallyDataWOGST,
    tallyDataWGST,
    creditNoteWOGST,
    creditNoteWGST,
    netSaleWithoutGST,
    netSaleWithGST,
    paperUsedWOGST,
    paperUsedWGST,
    partyPurchases,
    scrapCashPurWOGST,
    scrapCashPurWGST,
    scrapCashDiffWOGST,
    scrapCashDiffWGST,
    gTotalPurchaseWOGST,
    gTotalPurchaseWGST,
    grandDiffWOGST,
    grandDiffWGST,
    visibleExpenses,
    expenseBreakup,
    kraftPurchaseWOGST,
    kraftPurchaseWGST,
    consumablePurchaseWOGST,
    consumablePurchaseWGST,
    currentMonthPurchaseWOGST,
    currentMonthPurchaseWGST,
    totalExpenses,
    netProfit,
    profitMarginPercent,
    fgStockValue,
    nonMovingStockValue,
    wipStockValue,
    isDualWipMode: isDec2026OrLaterWip,
    wipBoxStockValue,
    wipPaperStockValue,
    paperStockValue,
    rmStockValue,
    grandTotalStock,
    salaryBreakdown,
    freightBreakdown,
    consumableBreakdown,
    lpgBreakdown,
    cashLedgerEntries: cashLedgerBreakdown,
    expenseSheets,
  }), [
    monthFormattedTitle, paperStats, paperTotals, visibleSaleParties, manualData,
    cashScrapRevenue, tallyDataWOGST, tallyDataWGST, creditNoteWOGST, creditNoteWGST,
    netSaleWithoutGST, netSaleWithGST, paperUsedWOGST, paperUsedWGST, partyPurchases,
    scrapCashPurWOGST, scrapCashPurWGST, scrapCashDiffWOGST, scrapCashDiffWGST,
    gTotalPurchaseWOGST, gTotalPurchaseWGST, grandDiffWOGST, grandDiffWGST,
    visibleExpenses, expenseBreakup,
    kraftPurchaseWOGST, kraftPurchaseWGST, consumablePurchaseWOGST, consumablePurchaseWGST,
    currentMonthPurchaseWOGST, currentMonthPurchaseWGST,
    totalExpenses, netProfit, profitMarginPercent,
    fgStockValue, nonMovingStockValue, wipStockValue, isDec2026OrLaterWip, wipBoxStockValue, wipPaperStockValue, paperStockValue, rmStockValue, grandTotalStock,
    salaryBreakdown, freightBreakdown, consumableBreakdown, lpgBreakdown, cashLedgerBreakdown, expenseSheets,
  ]);

  const handleDownloadPDF = () => {
    try {
      exportMRToPDF(exportParams);
    } catch (e) {
      console.error('PDF Export error', e);
      alert('Error generating PDF. Please try browser print (Ctrl+P).');
    }
  };

  const handlePreviewPDF = () => {
    try {
      previewMRPDF(exportParams);
    } catch (e) {
      console.error('PDF Preview error', e);
      handleDownloadPDF();
    }
  };

  const handleDownloadExcel = () => {
    try {
      exportMRToExcel(exportParams);
    } catch (e) {
      console.error('Excel Export error', e);
      alert('Error generating Excel.');
    }
  };

  const handlePrevMonth = () => {
    try {
      const safe = /^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonth) ? currentMonth : format(new Date(), 'yyyy-MM');
      const [yStr, mStr] = safe.split('-');
      let y = parseInt(yStr, 10);
      let m = parseInt(mStr, 10);
      if (m === 1) {
        m = 12;
        y -= 1;
      } else {
        m -= 1;
      }
      setCurrentMonth(`${y}-${String(m).padStart(2, '0')}`);
    } catch {}
  };

  const handleNextMonth = () => {
    try {
      const safe = /^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonth) ? currentMonth : format(new Date(), 'yyyy-MM');
      const [yStr, mStr] = safe.split('-');
      let y = parseInt(yStr, 10);
      let m = parseInt(mStr, 10);
      if (m === 12) {
        m = 1;
        y += 1;
      } else {
        m += 1;
      }
      setCurrentMonth(`${y}-${String(m).padStart(2, '0')}`);
    } catch {}
  };

  const handleCurrentMonthClick = () => {
    setCurrentMonth(format(new Date(), 'yyyy-MM'));
  };

  const handleMonthInputChange = (val: string) => {
    if (!val) return;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(val)) {
      setCurrentMonth(val);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 font-sans text-slate-800 print:bg-white print:p-0 print-fit-a4 print-view-multipage print-profit-loss">
      <style>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 6mm;
          }
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          html, body {
            background: #ffffff !important;
            color: #0f172a !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
          }
          .print-profit-loss {
            position: static !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .print-profit-loss > div {
            max-width: 100% !important;
            padding: 0 !important;
          }
          .print-table {
            border-collapse: collapse !important;
            width: 100% !important;
          }
          .print-table th, .print-table td {
            border: 1px solid #cbd5e1 !important;
          }
        }
      `}</style>
      
      {/* 1. TOP HEADER & CONTROLS (Print Hidden) */}
      <div className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center text-white shadow-md shadow-indigo-200">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold bg-gradient-to-r from-slate-900 to-slate-700 bg-clip-text text-transparent">
                Profit &amp; Loss Report
              </h1>
              <span className="bg-indigo-50 text-indigo-700 text-xs font-semibold px-2.5 py-0.5 rounded-full border border-indigo-100">
                Profit & Loss
              </span>
            </div>
            <p className="text-xs text-slate-500">Period: <span className="font-semibold text-slate-700">{monthFormattedTitle}</span></p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          
          {/* Smart Month Navigator */}
          <div className="flex items-center bg-white border border-slate-200 rounded-xl shadow-sm p-1 gap-1">
            <button
              onClick={handlePrevMonth}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600 hover:text-indigo-600 transition"
              title="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center px-2 py-0.5 bg-slate-50 border border-slate-200 rounded-lg">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 mr-1.5 shrink-0" />
              <input 
                type="month" 
                value={currentMonth}
                onChange={(e) => handleMonthInputChange(e.target.value)}
                className="bg-transparent border-0 text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
              />
            </div>

            <button
              onClick={handleNextMonth}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-600 hover:text-indigo-600 transition"
              title="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              onClick={handleCurrentMonthClick}
              className="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded-lg transition border border-transparent hover:border-indigo-100 ml-0.5"
              title="Go to Current Month"
            >
              This Month
            </button>
          </div>

          {/* Smart Active-Only Toggle */}
          <button
            onClick={() => setActiveOnlyMode(!activeOnlyMode)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
              activeOnlyMode 
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 shadow-sm' 
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
            title="Toggle between showing only active rows or all empty rows"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
            {activeOnlyMode ? 'Smart View (Active Only)' : 'Show All (Full Grid)'}
          </button>

          {/* Dedicated Excel Download */}
          <button 
            onClick={handleDownloadExcel}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100/80 rounded-xl text-xs font-bold shadow-sm transition active:scale-95"
            title="Download formatted Excel (.xlsx)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Excel
          </button>

          {/* Dedicated PDF Download */}
          <button 
            onClick={handleDownloadPDF}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100/80 rounded-xl text-xs font-bold shadow-sm transition active:scale-95"
            title="Download formatted PDF (.pdf)"
          >
            <FileText className="w-3.5 h-3.5 text-rose-600" />
            PDF
          </button>

          {/* PDF Preview in Tab */}
          <button 
            onClick={handlePreviewPDF}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100/80 rounded-xl text-xs font-bold shadow-sm transition active:scale-95"
            title="Open and view PDF directly in browser"
          >
            <Eye className="w-3.5 h-3.5 text-indigo-600" />
            View PDF
          </button>

          {/* Browser Direct Print */}
          <button 
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold shadow-sm transition active:scale-95"
            title="Print or Save as PDF"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            Print
          </button>

          {/* Cloud Save Button */}
          <button 
            onClick={handleSave}
            disabled={isSaving}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold text-white shadow-md transition-all active:scale-95 ${
              saveSuccess 
                ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200' 
                : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200'
            }`}
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : saveSuccess ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            {saveSuccess ? 'Saved to Cloud' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* PRINT HEADER BANNER (Visible on Print) */}
      <div className="hidden print:block text-center py-2 border-b-2 border-slate-800 mb-2 bg-cyan-100">
        <h1 className="text-lg font-black uppercase text-slate-900 tracking-wider">
          PROFIT &amp; LOSS REPORT FOR THE M/O {monthFormattedTitle.toUpperCase()}
        </h1>
      </div>

      <div className="p-4 sm:p-6 max-w-[1700px] mx-auto w-full space-y-6 print:p-1 print:space-y-2 print:text-[9px]">

        {/* 2. EXECUTIVE KPI HERO CARDS (Print Friendly) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 print:grid-cols-5 print:gap-1.5">
          
          {/* Card 1: Nett Sales */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-sm relative overflow-hidden group hover:shadow-md transition print:p-1.5 print:rounded print:border-slate-300">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider print:text-[8px]">Nett Revenue (Sale)</span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center print:hidden">
                <Receipt className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 print:text-sm">
              ₹ {formatINR(netSaleWithoutGST)}
            </div>
            <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium text-slate-500 print:text-[9px]">
              <span className="text-slate-700 font-bold">₹ {formatINR(netSaleWithGST)}</span> (With GST)
            </div>
          </div>

          {/* Card 2: Total Purchases */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-sm relative overflow-hidden group hover:shadow-md transition print:p-1.5 print:rounded print:border-slate-300">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider print:text-[8px]">G. Total Purchase</span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center print:hidden">
                <Package className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 print:text-sm">
              ₹ {formatINR(gTotalPurchaseWOGST)}
            </div>
            <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium text-slate-500 print:text-[8px]">
              <span className="text-slate-700 font-bold">₹ {formatINR(gTotalPurchaseWGST)}</span> (With GST)
            </div>
          </div>

          {/* Card 3: Gross Difference */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-sm relative overflow-hidden group hover:shadow-md transition print:p-1.5 print:rounded print:border-slate-300">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider print:text-[8px]">Gross Difference</span>
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center print:hidden ${grandDiffWOGST >= 0 ? 'bg-indigo-50 text-indigo-600' : 'bg-rose-50 text-rose-600'}`}>
                {grandDiffWOGST >= 0 ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
              </div>
            </div>
            <div className={`text-2xl font-black print:text-sm ${grandDiffWOGST >= 0 ? 'text-indigo-900' : 'text-rose-600'}`}>
              ₹ {formatINR(grandDiffWOGST)}
            </div>
            <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium text-slate-500 print:text-[8px]">
              Sale minus Purchase
            </div>
          </div>

          {/* Card 4: Overheads / Expenses */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-sm relative overflow-hidden group hover:shadow-md transition print:p-1.5 print:rounded print:border-slate-300">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider print:text-[8px]">Total Expenses</span>
              <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center print:hidden">
                <Wallet className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 print:text-sm">
              ₹ {formatINR(totalExpenses)}
            </div>
            <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium text-slate-500 print:text-[8px]">
              <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold">{visibleExpenses.length}</span> Active Overheads
            </div>
          </div>

          {/* Card 5: HERO NET PROFIT */}
          <div className={`rounded-2xl p-4 sm:p-5 shadow-lg relative overflow-hidden transition print:p-1.5 print:rounded ${
            netProfit >= 0 
              ? 'bg-gradient-to-br from-emerald-600 via-teal-700 to-slate-900 text-white shadow-emerald-200 print:bg-emerald-700' 
              : 'bg-gradient-to-br from-rose-600 via-red-700 to-slate-900 text-white shadow-rose-200 print:bg-rose-700'
          }`}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold uppercase tracking-wider opacity-90 print:text-[8px]">NET PROFIT</span>
              <span className="bg-white/20 text-white text-[11px] font-black px-2 py-0.5 rounded-full backdrop-blur-sm print:text-[7px]">
                {profitMarginPercent}%
              </span>
            </div>
            <div className="text-2xl sm:text-3xl font-black tracking-tight mt-1 print:text-sm">
              ₹ {formatINR(netProfit)}
            </div>
            <div className="text-[11px] opacity-80 mt-2 font-medium print:text-[7px]">
              Gross Diff - Expenses
            </div>
          </div>

        </div>

        {/* 2B. MONTHLY ACTUAL CONVERSION COST HIGHLIGHT BAR */}
        {(() => {
          const actualConvPerKg = paperTotals.conQty > 0 ? totalExpenses / paperTotals.conQty : 0;
          const stdConvRate = standardConvCostInfo?.rate ?? getCachedStandardConversionCost();
          const isOver = actualConvPerKg > stdConvRate && actualConvPerKg > 0;
          return (
            <div className={`rounded-2xl p-4 sm:p-5 border-2 shadow-sm flex flex-wrap items-center justify-between gap-4 print:p-2 print:rounded ${
              actualConvPerKg === 0
                ? 'bg-slate-100 border-slate-200 text-slate-700'
                : isOver
                ? 'bg-gradient-to-r from-rose-50 via-amber-50 to-orange-50 border-rose-300 text-slate-900'
                : 'bg-gradient-to-r from-emerald-50 via-teal-50 to-cyan-50 border-emerald-300 text-slate-900'
            }`}>
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-xl flex items-center justify-center text-white shadow-sm print:hidden ${
                  isOver ? 'bg-gradient-to-br from-rose-600 to-orange-600' : 'bg-gradient-to-br from-emerald-600 to-teal-600'
                }`}>
                  <Gauge className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-slate-600">
                    Actual Conversion Cost — {monthFormattedTitle}
                  </div>
                  <div className="text-xs text-slate-600 font-semibold mt-0.5">
                    Operational Expenses (₹ {formatINR(totalExpenses)}) ÷ Paper Consumption ({formatINR(paperTotals.conQty)} Kg)
                    {paperTotals.conHdpeMtr > 0 && (
                      <span className="ml-1.5 text-[11px] text-indigo-700 font-bold">
                        [Paper: {formatINR(paperTotals.conPaperKg)} Kg + HDPE: {formatINR(paperTotals.conHdpeMtr)} Mtr ({formatINR(paperTotals.conHdpeKg)} Kg)]
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="text-right">
                  <div className={`text-2xl sm:text-3xl font-black ${isOver ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {actualConvPerKg > 0 ? `₹ ${actualConvPerKg.toFixed(2)} / Kg` : '—'}
                  </div>
                  <div className="text-[11px] font-bold text-slate-500">
                    Standard Rate: <span className="text-amber-700 font-black">₹ {stdConvRate.toFixed(2)} / Kg</span>
                  </div>
                </div>
                <Link
                  to="/conversion-cost"
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black shadow-sm transition print:hidden"
                >
                  Manage Conv. Cost →
                </Link>
              </div>
            </div>
          );
        })()}

        {/* 3. PAPER INVENTORY RECONCILIATION TABLE */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden print:border-slate-800 print:rounded-none">
          <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between print:bg-slate-800 print:py-1 print:px-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-400 print:hidden" />
              <h3 className="font-bold text-sm print:text-[9px]">Paper Inventory &amp; Consumption Reconciliation</h3>
            </div>
            <span className="text-xs font-semibold text-slate-300 print:text-[7px]">Auto-calculated from Reel Master &amp; Transactions</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm print:text-[10px]">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase text-[11px] font-bold tracking-wider print:text-[9px]">
                  <th className="px-4 py-3 text-left w-36 print:py-1">Paper Type</th>
                  <th colSpan={2} className="px-3 py-2 text-center bg-slate-100/50 border-x border-slate-200 print:py-1">Opening Stock</th>
                  <th colSpan={2} className="px-3 py-2 text-center border-r border-slate-200 print:py-1">Current Month Purchase</th>
                  <th colSpan={2} className="px-3 py-2 text-center bg-amber-50/50 text-amber-900 border-r border-slate-200 print:py-1">Audit Adjustment</th>
                  <th colSpan={2} className="px-3 py-2 text-center bg-indigo-50/40 text-indigo-900 border-r border-slate-200 print:py-1">Consumption (Used)</th>
                  <th colSpan={2} className="px-3 py-2 text-center bg-slate-100/50">Closing Balance</th>
                </tr>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold text-xs text-right print:text-[9px]">
                  <th className="px-4 py-2 text-left print:py-1">Category</th>
                  <th className="px-3 py-1.5 border-l border-slate-200">Qty (kg)</th>
                  <th className="px-3 py-1.5 border-r border-slate-200">Amount (₹)</th>
                  <th className="px-3 py-1.5">Qty (kg)</th>
                  <th className="px-3 py-1.5 border-r border-slate-200">Amount (₹)</th>
                  <th className="px-3 py-1.5 bg-amber-50/30 text-amber-800">Qty (kg)</th>
                  <th className="px-3 py-1.5 bg-amber-50/30 text-amber-800 border-r border-slate-200 font-bold">Amount (₹)</th>
                  <th className="px-3 py-1.5 bg-indigo-50/30 text-indigo-800">Qty (kg)</th>
                  <th className="px-3 py-1.5 bg-indigo-50/30 text-indigo-800 border-r border-slate-200 font-bold">Amount (₹)</th>
                  <th className="px-3 py-1.5">Qty (kg)</th>
                  <th className="px-3 py-1.5 font-bold">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 print:divide-slate-300">
                {Object.entries(paperStats).map(([type, stats]) => {
                  const renderQty = (kgVal: number, mtrVal: number, signed = false) => {
                    if (stats.isMtrCategory) {
                      const prefix = signed && mtrVal > 0 ? '+' : '';
                      return (
                        <>
                          <div>{prefix}{formatINR(mtrVal)} Mtr</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            (≈ {signed && kgVal > 0 ? '+' : ''}{formatINR(kgVal)} Kg)
                          </div>
                        </>
                      );
                    }
                    const prefix = signed && kgVal > 0 ? '+' : '';
                    return `${prefix}${formatINR(kgVal)}`;
                  };
                  const hasAdj = stats.isMtrCategory ? (stats.adjMtr !== 0 || stats.adjQty !== 0) : stats.adjQty !== 0;

                  return (
                  <tr key={type} className={`hover:bg-slate-50/80 transition-colors group ${stats.isMtrCategory ? "bg-cyan-50/30" : ""}`}>
                    <td className="px-4 py-3 font-bold text-slate-800 flex items-center gap-2 print:py-1">
                      <span className={`w-2 h-2 rounded-full print:hidden ${stats.isMtrCategory ? "bg-cyan-600" : "bg-indigo-500"}`}></span>
                      <span>{type}</span>
                      {stats.isMtrCategory && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-100 text-cyan-800 font-bold">Mtr (Kg)</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600 border-l border-slate-100 print:py-1">{renderQty(stats.opnQty, stats.opnMtr)}</td>
                    <td className="px-3 py-3 text-right text-slate-700 border-r border-slate-100 font-medium print:py-1">₹ {formatINR(stats.opnAmt)}</td>
                    <td 
                      className="px-3 py-3 text-right text-indigo-600 font-bold print:py-1 cursor-pointer hover:text-indigo-800 hover:underline hover:bg-indigo-50/50 transition-colors"
                      onClick={() => setSelectedPaperTypeForModal(type)}
                      title={`Click to view ${type} purchase details`}
                    >
                      {renderQty(stats.purQty, stats.purMtr)}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700 border-r border-slate-100 font-medium print:py-1">₹ {formatINR(stats.purAmt)}</td>
                    <td className="px-3 py-3 text-right bg-amber-50/20 text-amber-700 font-semibold print:py-1">
                      {!hasAdj ? '-' : renderQty(stats.adjQty, stats.adjMtr, true)}
                    </td>
                    <td className="px-3 py-3 text-right bg-amber-50/20 text-amber-900 border-r border-slate-100 font-bold print:py-1">
                      {stats.adjAmt === 0 ? '-' : `${stats.adjAmt > 0 ? '+₹ ' : '-₹ '}${formatINR(Math.abs(stats.adjAmt))}`}
                    </td>
                    <td className="px-3 py-3 text-right text-indigo-700 font-semibold bg-indigo-50/20 print:py-1">{renderQty(stats.conQty, stats.conMtr)}</td>
                    <td className="px-3 py-3 text-right text-indigo-900 font-bold bg-indigo-50/20 border-r border-slate-100 print:py-1">₹ {formatINR(stats.conAmt)}</td>
                    <td className="px-3 py-3 text-right text-slate-700 font-semibold print:py-1">{renderQty(stats.cloQty, stats.cloMtr)}</td>
                    <td className="px-3 py-3 text-right text-slate-900 font-bold print:py-1">₹ {formatINR(stats.cloAmt)}</td>
                  </tr>
                  );
                })}
                
                {/* SUMMARY TOTAL ROW */}
                <tr className="bg-slate-900 text-white font-bold border-t-2 border-slate-800 print:bg-slate-200 print:text-slate-900">
                  <td className="px-4 py-3 uppercase tracking-wider text-xs font-black text-indigo-300 print:text-slate-900 print:py-1">Total Paper Inventory</td>
                  <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800 print:text-slate-900 print:py-1">
                    <div>{formatINR(paperTotals.opnQty)} Kg</div>
                    {paperTotals.opnHdpeMtr > 0 && (
                      <div className="text-[10px] font-normal text-slate-400 print:text-slate-600">
                        {formatINR(paperTotals.opnPaperKg)} Kg + {formatINR(paperTotals.opnHdpeMtr)} Mtr ({formatINR(paperTotals.opnHdpeKg)} Kg)
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right text-white border-r border-slate-800 print:text-slate-900 print:py-1">₹ {formatINR(paperTotals.opnAmt)}</td>
                  <td 
                    className="px-3 py-3 text-right text-indigo-300 font-bold print:text-slate-900 print:py-1 cursor-pointer hover:text-indigo-100 hover:underline transition-colors"
                    onClick={() => setShowTotalPurchaseModal(true)}
                    title="Click to view supplier-wise purchase breakdown"
                  >
                    <div>{formatINR(paperTotals.purQty)} Kg</div>
                    {paperTotals.purHdpeMtr > 0 && (
                      <div className="text-[10px] font-normal text-indigo-200/80 print:text-slate-600">
                        {formatINR(paperTotals.purPaperKg)} Kg + {formatINR(paperTotals.purHdpeMtr)} Mtr ({formatINR(paperTotals.purHdpeKg)} Kg)
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right text-white border-r border-slate-800 print:text-slate-900 print:py-1">₹ {formatINR(paperTotals.purAmt)}</td>
                  <td className="px-3 py-3 text-right text-amber-300 font-bold print:text-slate-900 print:py-1">
                    {paperTotals.adjQty === 0 ? '-' : `${paperTotals.adjQty > 0 ? '+' : ''}${formatINR(paperTotals.adjQty)}`}
                  </td>
                  <td className="px-3 py-3 text-right text-amber-200 border-r border-slate-800 font-bold print:text-slate-900 print:py-1">
                    {paperTotals.adjAmt === 0 ? '-' : `${paperTotals.adjAmt > 0 ? '+₹ ' : '-₹ '}${formatINR(Math.abs(paperTotals.adjAmt))}`}
                  </td>
                  <td className="px-3 py-3 text-right text-indigo-300 print:text-slate-900 print:py-1">
                    <div>{formatINR(paperTotals.conQty)} Kg</div>
                    {paperTotals.conHdpeMtr > 0 && (
                      <div className="text-[10px] font-normal text-indigo-200/80 print:text-slate-600">
                        {formatINR(paperTotals.conPaperKg)} Kg + {formatINR(paperTotals.conHdpeMtr)} Mtr ({formatINR(paperTotals.conHdpeKg)} Kg)
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right text-indigo-200 border-r border-slate-800 font-black print:text-slate-900 print:py-1">₹ {formatINR(paperTotals.conAmt)}</td>
                  <td className="px-3 py-3 text-right text-slate-300 print:text-slate-900 print:py-1">
                    <div>{formatINR(paperTotals.cloQty)} Kg</div>
                    {paperTotals.cloHdpeMtr > 0 && (
                      <div className="text-[10px] font-normal text-slate-400 print:text-slate-600">
                        {formatINR(paperTotals.cloPaperKg)} Kg + {formatINR(paperTotals.cloHdpeMtr)} Mtr ({formatINR(paperTotals.cloHdpeKg)} Kg)
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right text-emerald-400 font-black print:text-slate-900 print:py-1">₹ {formatINR(paperTotals.cloAmt)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* 4. MAIN SPLIT: LEFT (Sales & Stocks) & RIGHT (Reconciliation & Overheads) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start print:grid-cols-12 print:gap-3">
          
          {/* ================= LEFT SECTION (5 Cols) ================= */}
          <div className="lg:col-span-5 space-y-6 print:col-span-5 print:space-y-3">
            
            {/* SALES & REVENUE CARD */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-visible relative print:border-slate-800 print:rounded-none">
              <div className="px-5 py-3.5 bg-gradient-to-r from-blue-700 to-indigo-600 text-white flex items-center justify-between rounded-t-2xl print:bg-blue-800 print:py-2">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 print:hidden" />
                  <h3 className="font-bold text-sm print:text-xs">Revenue &amp; Customer Sales</h3>
                </div>
                
                {/* Sales Dropdown Button */}
                <div className="relative print:hidden" ref={salesPartyDropdownRef}>
                  <button
                    onClick={() => {
                      setShowSalesPartyDropdown(!showSalesPartyDropdown);
                      setShowReconPartyDropdown(false);
                      setShowExpenseDropdown(false);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1 bg-white/20 hover:bg-white/30 text-white rounded-lg text-xs font-semibold backdrop-blur-sm transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Party
                    <ChevronDown className="w-3 h-3" />
                  </button>

                  {showSalesPartyDropdown && (
                    <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2 z-[100] text-slate-800 space-y-2">
                      <div className="px-2 py-1 text-[11px] font-bold text-slate-400 uppercase tracking-wider">Available Sister Concerns</div>
                      <div className="max-h-48 overflow-y-auto space-y-0.5">
                        {inactiveParties.map(p => (
                          <button
                            key={p}
                            onClick={() => handleAddCustomParty(p)}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-semibold rounded-lg flex items-center justify-between transition"
                          >
                            <span>{p}</span>
                            <Plus className="w-3.5 h-3.5 text-slate-400" />
                          </button>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-slate-100">
                        <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Add Custom Party:</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            placeholder="Type Party Name..."
                            value={newPartyInput}
                            onChange={(e) => setNewPartyInput(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleAddCustomParty(); }}
                            className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-lg focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                          />
                          <button
                            onClick={() => handleAddCustomParty()}
                            disabled={!newPartyInput.trim()}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="p-0 overflow-x-auto">
                <table className="w-full text-xs print:text-[9px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px] font-bold print:text-[8px]">
                      <th className="px-4 py-2.5 text-left print:py-1">Particulars / Party</th>
                      <th className="px-3 py-2.5 text-right w-28 print:py-1">Without GST (₹)</th>
                      <th className="px-3 py-2.5 text-right w-28 print:py-1">With GST (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 print:divide-slate-300">
                    
                    {/* Active / Configured Parties */}
                    {visibleSaleParties.map(party => {
                      const wogst = manualData[`SALE:${party}:WOGST`] || 0;
                      const wgst = manualData[`SALE:${party}:WGST`] || 0;
                      return (
                        <tr key={party} className="hover:bg-slate-50/80 transition-colors group">
                          <td className="px-4 py-2 font-semibold text-slate-700 flex items-center justify-between print:py-1">
                            <span className="truncate">{party}</span>
                            <button 
                              onClick={() => handleRemoveParty(party)}
                              className="text-slate-300 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition ml-2 print:hidden"
                              title="Remove party from view"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </td>
                          <td className="px-2 py-1 text-right">
                            <span className="hidden print:inline font-bold">₹ {formatINR(wogst)}</span>
                            <input
                              type="number"
                              placeholder="0"
                              value={manualData[`SALE:${party}:WOGST`] !== undefined ? (manualData[`SALE:${party}:WOGST`] || '') : ''}
                              onChange={(e) => handleManualChange(`SALE:${party}:WOGST`, e.target.value)}
                              className="w-full text-right px-2.5 py-1 bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-transparent focus:border-indigo-400 rounded-lg text-slate-900 font-bold focus:outline-none focus:ring-1 focus:ring-indigo-400 transition print:hidden"
                            />
                          </td>
                          <td className="px-2 py-1 text-right">
                            <span className="hidden print:inline font-bold">₹ {formatINR(wgst)}</span>
                            <input
                              type="number"
                              placeholder="0"
                              value={manualData[`SALE:${party}:WGST`] !== undefined ? (manualData[`SALE:${party}:WGST`] || '') : ''}
                              onChange={(e) => handleManualChange(`SALE:${party}:WGST`, e.target.value)}
                              className="w-full text-right px-2.5 py-1 bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-transparent focus:border-indigo-400 rounded-lg text-slate-900 font-bold focus:outline-none focus:ring-1 focus:ring-indigo-400 transition print:hidden"
                            />
                          </td>
                        </tr>
                      );
                    })}

                    {/* MANDATORY 1: SCRAP (CASH) (Displayed, not summed in Nett Sale) */}
                    <tr className="bg-emerald-50/40 print:bg-emerald-50">
                      <td className="px-4 py-2.5 font-bold text-emerald-800 flex items-center gap-1.5 print:py-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 print:hidden"></span>
                        SCRAP (CASH)
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-emerald-800 print:py-1">
                        ₹ {formatINR(cashScrapRevenue)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-emerald-800 print:py-1">
                        ₹ {formatINR(cashScrapRevenue)}
                      </td>
                    </tr>

                    {/* MANDATORY 2: TALLY DATA */}
                    <tr className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-bold text-slate-800 print:py-1">
                        TALLY DATA (Main Sale)
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold">₹ {formatINR(tallyDataWOGST)}</span>
                        <input
                          type="number"
                          placeholder="0"
                          value={manualData['SALE:TALLY DATA:WOGST'] !== undefined ? (manualData['SALE:TALLY DATA:WOGST'] || '') : ''}
                          onChange={(e) => handleManualChange('SALE:TALLY DATA:WOGST', e.target.value)}
                          className="w-full text-right px-2.5 py-1 bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-lg text-slate-900 font-black focus:outline-none focus:ring-1 focus:ring-indigo-500 print:hidden"
                        />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold">₹ {formatINR(tallyDataWGST)}</span>
                        <input
                          type="number"
                          placeholder="0"
                          value={manualData['SALE:TALLY DATA:WGST'] !== undefined ? (manualData['SALE:TALLY DATA:WGST'] || '') : ''}
                          onChange={(e) => handleManualChange('SALE:TALLY DATA:WGST', e.target.value)}
                          className="w-full text-right px-2.5 py-1 bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-lg text-slate-900 font-black focus:outline-none focus:ring-1 focus:ring-indigo-500 print:hidden"
                        />
                      </td>
                    </tr>

                    {/* MANDATORY 3: CREDIT NOTE */}
                    <tr className="bg-rose-50/40 print:bg-rose-50">
                      <td className="px-4 py-2 font-bold text-rose-700 flex items-center gap-1.5 print:py-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 print:hidden"></span>
                        CREDIT NOTE (Deduction)
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold text-rose-700">₹ {formatINR(creditNoteWOGST)}</span>
                        <input
                          type="number"
                          placeholder="0"
                          value={manualData['SALE:CREDIT NOTE:WOGST'] !== undefined ? (manualData['SALE:CREDIT NOTE:WOGST'] || '') : ''}
                          onChange={(e) => handleManualChange('SALE:CREDIT NOTE:WOGST', e.target.value)}
                          className="w-full text-right px-2.5 py-1 bg-white border border-rose-200 focus:border-rose-500 rounded-lg text-rose-700 font-black focus:outline-none focus:ring-1 focus:ring-rose-500 print:hidden"
                        />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold text-rose-700">₹ {formatINR(creditNoteWGST)}</span>
                        <input
                          type="number"
                          placeholder="0"
                          value={manualData['SALE:CREDIT NOTE:WGST'] !== undefined ? (manualData['SALE:CREDIT NOTE:WGST'] || '') : ''}
                          onChange={(e) => handleManualChange('SALE:CREDIT NOTE:WGST', e.target.value)}
                          className="w-full text-right px-2.5 py-1 bg-white border border-rose-200 focus:border-rose-500 rounded-lg text-rose-700 font-black focus:outline-none focus:ring-1 focus:ring-rose-500 print:hidden"
                        />
                      </td>
                    </tr>

                    {/* NETT SALE FINAL ROW */}
                    <tr className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white font-black text-sm print:bg-slate-200 print:text-slate-900 print:text-xs">
                      <td className="px-4 py-3 uppercase tracking-wider text-xs text-blue-200 print:text-slate-900 print:py-1">
                        <div>NETT SALE</div>
                        <div className="text-[9px] font-medium normal-case tracking-normal text-blue-300/80 print:hidden">
                          Tally Data - Credit Note
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right print:py-1">₹ {formatINR(netSaleWithoutGST)}</td>
                      <td className="px-4 py-3 text-right text-emerald-400 print:text-slate-900 print:py-1">₹ {formatINR(netSaleWithGST)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* TOTAL MONTHLY PURCHASES */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden print:border-slate-800 print:rounded-none">
              <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between print:bg-slate-800 print:py-1">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-amber-400 print:hidden" />
                  <h3 className="font-bold text-xs uppercase tracking-wider print:text-[9px]">Current Month Purchase</h3>
                </div>
              </div>

              {/* PRINT VIEW TABLE FOR CURRENT MONTH PURCHASE */}
              <div className="hidden print:block p-1">
                <table className="w-full text-[9px] border-collapse print-table">
                  <thead>
                    <tr className="bg-slate-100 text-slate-900 font-bold">
                      <th className="px-2 py-1 text-left">Particulars</th>
                      <th className="px-2 py-1 text-right w-24">Without GST (₹)</th>
                      <th className="px-2 py-1 text-right w-24">With GST (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="px-2 py-1 font-semibold text-slate-800">Kraft Paper Purchase</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(kraftPurchaseWOGST)}</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(kraftPurchaseWGST)}</td>
                    </tr>
                    <tr>
                      <td className="px-2 py-1 font-semibold text-slate-800">Other Consumable Goods Purchase</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(consumablePurchaseWOGST)}</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(consumablePurchaseWGST)}</td>
                    </tr>
                    <tr className="bg-amber-100 font-black text-slate-950 border-t-2 border-slate-400">
                      <td className="px-2 py-1 uppercase text-[8.5px]">Total Current Month Purchase</td>
                      <td className="px-2 py-1 text-right">₹ {formatINR(currentMonthPurchaseWOGST)}</td>
                      <td className="px-2 py-1 text-right">₹ {formatINR(currentMonthPurchaseWGST)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* SCREEN INTERACTIVE VIEW */}
              <div className="p-4 space-y-3 text-xs print:hidden">
                
                {/* Kraft Paper */}
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/60">
                  <div className="flex items-center justify-between mb-2">
                    <span className="block font-bold text-slate-700 uppercase tracking-wide text-[10px]">Kraft Paper Purchase</span>
                    {autoKraftPurchaseWOGST > 0 && (
                      <span className="text-[10px] text-indigo-600 font-semibold bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                        Auto (Paper Recon): ₹ {formatINR(autoKraftPurchaseWOGST)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">W/O GST</label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-medium">₹</span>
                        <input
                          type="number"
                          placeholder={String(autoKraftPurchaseWOGST)}
                          value={manualData['PURCHASE:KRAFT_PAPER:WOGST'] !== undefined ? Math.round(Number(manualData['PURCHASE:KRAFT_PAPER:WOGST']) || 0) : (kraftPurchaseWOGST || '')}
                          onChange={(e) => {
                            const val = e.target.value;
                            handleManualChange('PURCHASE:KRAFT_PAPER:WOGST', val);
                            if (val !== '' && !isNaN(Number(val))) {
                              handleManualChange('PURCHASE:KRAFT_PAPER:WGST', String(Math.round(Number(val) * 1.18)));
                            }
                          }}
                          className="w-full pl-6 pr-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-colors"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">With GST (+18%)</label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-medium">₹</span>
                        <input
                          type="number"
                          placeholder={String(autoKraftPurchaseWGST)}
                          value={manualData['PURCHASE:KRAFT_PAPER:WGST'] !== undefined ? manualData['PURCHASE:KRAFT_PAPER:WGST'] : (kraftPurchaseWGST || '')}
                          onChange={(e) => handleManualChange('PURCHASE:KRAFT_PAPER:WGST', e.target.value)}
                          className="w-full pl-6 pr-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-colors"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Consumables */}
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/60 mt-2">
                  <div className="flex items-center justify-between mb-2">
                    <button
                      type="button"
                      onClick={() => setShowRMPurchaseModal(true)}
                      className="font-bold text-slate-700 hover:text-indigo-700 uppercase tracking-wide text-[10px] flex items-center gap-1.5 cursor-pointer transition-colors"
                      title="Click to view Supplier-wise & Invoice-wise Raw Material Purchase Details"
                    >
                      <span>Other Consumable Goods Purchase</span>
                      <Eye className="w-3 h-3 text-indigo-500" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRMPurchaseModal(true)}
                      className="text-[10px] text-amber-800 hover:text-amber-950 font-semibold bg-amber-50 hover:bg-amber-100 px-2.5 py-0.5 rounded-full border border-amber-200 cursor-pointer transition-colors underline decoration-dotted"
                      title="Click to inspect Raw Material purchase bills (Audit entries excluded)"
                    >
                      Auto (RM Inward): ₹ {formatINR(autoConsumablePurchaseWOGST)}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">W/O GST</label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-medium">₹</span>
                        <input
                          type="number"
                          placeholder={String(autoConsumablePurchaseWOGST)}
                          value={manualData['PURCHASE:CONSUMABLES:WOGST'] !== undefined ? Math.round(Number(manualData['PURCHASE:CONSUMABLES:WOGST']) || 0) : (consumablePurchaseWOGST || '')}
                          onChange={(e) => {
                            const val = e.target.value;
                            handleManualChange('PURCHASE:CONSUMABLES:WOGST', val);
                            if (val !== '' && !isNaN(Number(val))) {
                              handleManualChange('PURCHASE:CONSUMABLES:WGST', String(Math.round(Number(val) * 1.18)));
                            }
                          }}
                          className="w-full pl-6 pr-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-colors"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">With GST (+18%)</label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-medium">₹</span>
                        <input
                          type="number"
                          placeholder={String(autoConsumablePurchaseWGST)}
                          value={manualData['PURCHASE:CONSUMABLES:WGST'] !== undefined ? manualData['PURCHASE:CONSUMABLES:WGST'] : (consumablePurchaseWGST || '')}
                          onChange={(e) => handleManualChange('PURCHASE:CONSUMABLES:WGST', e.target.value)}
                          className="w-full pl-6 pr-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-colors"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Totals */}
                <div className="pt-3 border-t border-slate-200/80">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-amber-50/50 p-2.5 rounded-xl border border-amber-100 flex flex-col justify-center">
                      <span className="text-[10px] font-bold text-amber-900/60 uppercase tracking-wider">Total W/O GST</span>
                      <span className="font-black text-amber-700 text-sm mt-0.5">₹ {formatINR(currentMonthPurchaseWOGST)}</span>
                    </div>
                    <div className="bg-amber-50/50 p-2.5 rounded-xl border border-amber-100 flex flex-col justify-center">
                      <span className="text-[10px] font-bold text-amber-900/60 uppercase tracking-wider">Total With GST</span>
                      <span className="font-black text-amber-700 text-sm mt-0.5">₹ {formatINR(currentMonthPurchaseWGST)}</span>
                    </div>
                  </div>
                </div>

              </div>
            </div>

            {/* INVENTORY VALUATION PORTFOLIO */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden print:border-slate-800 print:rounded-none">
              <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between print:bg-slate-800 print:py-1">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-emerald-400 print:hidden" />
                  <h3 className="font-bold text-xs uppercase tracking-wider print:text-[9px]">Inventory Asset Valuation</h3>
                </div>
                <span className="text-xs font-black text-emerald-400 print:text-[9px]">₹ {formatINR(grandTotalStock)}</span>
              </div>

              {/* PRINT VIEW TABLE FOR INVENTORY ASSET VALUATION */}
              <div className="hidden print:block p-1">
                <table className="w-full text-[9px] border-collapse print-table">
                  <thead>
                    <tr className="bg-slate-100 text-slate-900 font-bold">
                      <th className="px-2 py-1 text-left">Category / Asset</th>
                      <th className="px-2 py-1 text-right w-28">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="px-2 py-1 text-slate-700">Finished Goods Inventory (Closing)</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(fgStockValue)}</td>
                    </tr>
                    <tr>
                      <td className="px-2 py-1 text-slate-700">Slow-Moving / Obsolete Inventory</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(nonMovingStockValue)}</td>
                    </tr>
                    {isDec2026OrLaterWip ? (
                      <>
                        <tr>
                          <td className="px-2 py-1 text-slate-700">Work in Progress Inventory: Boxes / Semi-Finished</td>
                          <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(wipBoxStockValue)}</td>
                        </tr>
                        <tr>
                          <td className="px-2 py-1 text-slate-700">Work in Progress Inventory: Paper / Sheets</td>
                          <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(wipPaperStockValue)}</td>
                        </tr>
                      </>
                    ) : (
                      <tr>
                        <td className="px-2 py-1 text-slate-700">Work in Progress Inventory (Closing)</td>
                        <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(wipStockValue)}</td>
                      </tr>
                    )}
                    <tr className="bg-indigo-50/70 font-semibold">
                      <td className="px-2 py-1 text-indigo-950">Raw Material Inventory: Semi Kraft Paper</td>
                      <td className="px-2 py-1 text-right font-black text-indigo-950">₹ {formatINR(paperStats['Semi Kraft']?.cloAmt || 0)}</td>
                    </tr>
                    <tr className="bg-indigo-50/70 font-semibold">
                      <td className="px-2 py-1 text-indigo-950">Raw Material Inventory: Virgin Kraft Paper</td>
                      <td className="px-2 py-1 text-right font-black text-indigo-950">₹ {formatINR(paperStats['Virgin Kraft']?.cloAmt || 0)}</td>
                    </tr>
                    <tr className="bg-indigo-50/70 font-semibold">
                      <td className="px-2 py-1 text-indigo-950">Raw Material Inventory: Duplex Paper</td>
                      <td className="px-2 py-1 text-right font-black text-indigo-950">₹ {formatINR(paperStats['Chennai']?.cloAmt || 0)}</td>
                    </tr>
                    <tr className="bg-indigo-50/70 font-semibold">
                      <td className="px-2 py-1 text-indigo-950">Raw Material Inventory: Others Paper</td>
                      <td className="px-2 py-1 text-right font-black text-indigo-950">₹ {formatINR(paperStats['Others']?.cloAmt || 0)}</td>
                    </tr>
                    <tr className="bg-indigo-50/70 font-semibold">
                      <td className="px-2 py-1 text-indigo-950">Raw Material Inventory: HDPE Film Rolls</td>
                      <td className="px-2 py-1 text-right font-black text-indigo-950">₹ {formatINR(paperStats['HDPE']?.cloAmt || 0)}</td>
                    </tr>
                    <tr>
                      <td className="px-2 py-1 text-slate-700">Other Raw Materials & Consumables</td>
                      <td className="px-2 py-1 text-right font-bold text-slate-900">₹ {formatINR(rmStockValue)}</td>
                    </tr>
                    <tr className="bg-emerald-100 font-black text-emerald-950 border-t-2 border-slate-400">
                      <td className="px-2 py-1 uppercase text-[8.5px]">Grand Total Stock Valuation</td>
                      <td className="px-2 py-1 text-right">₹ {formatINR(grandTotalStock)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* SCREEN INTERACTIVE VIEW */}
              <div className="p-4 space-y-1.5 text-xs print:hidden">
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 px-3">
                  <span className="text-slate-600 font-medium">Finished Goods Inventory (Closing)</span>
                  <span className="font-bold text-slate-900">₹ {formatINR(fgStockValue)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 px-3">
                  <span className="text-slate-600 font-medium">Slow-Moving / Obsolete Inventory</span>
                  <span className="font-bold text-slate-900">₹ {formatINR(nonMovingStockValue)}</span>
                </div>
                {isDec2026OrLaterWip ? (
                  <>
                    <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-emerald-50/40 px-3">
                      <span className="text-emerald-950 font-semibold flex items-center gap-1.5">
                        <span>Work in Progress Inventory: Boxes / Semi-Finished</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                          Auto • FG WIP
                        </span>
                      </span>
                      <span className="font-black text-emerald-950">₹ {formatINR(wipBoxStockValue)}</span>
                    </div>
                    <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3">
                      <span className="text-indigo-950 font-semibold flex items-center gap-1.5">
                        <span>Work in Progress Inventory: Paper / Sheets</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">
                          Auto • FG Paper WIP
                        </span>
                      </span>
                      <span className="font-black text-indigo-950">₹ {formatINR(wipPaperStockValue)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between items-center py-1.5 border-b border-slate-100 px-3">
                    <span className="text-slate-600 font-medium">Work in Progress Inventory (Closing)</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900">₹</span>
                      <input
                        type="number"
                        placeholder="0"
                        value={manualData['STOCK:WIP'] !== undefined ? (manualData['STOCK:WIP'] || '') : ''}
                        onChange={(e) => handleManualChange('STOCK:WIP', e.target.value)}
                        onBlur={handleSave}
                        className="w-28 text-right bg-slate-50 border border-slate-200 rounded px-2 py-1 font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                )}
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3 mt-1 rounded-t">
                  <span className="text-indigo-900 font-semibold">Raw Material Inventory: Semi Kraft Paper</span>
                  <span className="font-black text-indigo-900">₹ {formatINR(paperStats['Semi Kraft']?.cloAmt || 0)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3">
                  <span className="text-indigo-900 font-semibold">Raw Material Inventory: Virgin Kraft Paper</span>
                  <span className="font-black text-indigo-900">₹ {formatINR(paperStats['Virgin Kraft']?.cloAmt || 0)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3">
                  <span className="text-indigo-900 font-semibold">Raw Material Inventory: Duplex Paper</span>
                  <span className="font-black text-indigo-900">₹ {formatINR(paperStats['Chennai']?.cloAmt || 0)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3">
                  <span className="text-indigo-900 font-semibold">Raw Material Inventory: Others Paper</span>
                  <span className="font-black text-indigo-900">₹ {formatINR(paperStats['Others']?.cloAmt || 0)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-slate-100 bg-indigo-50/40 px-3 mb-1 rounded-b">
                  <span className="text-indigo-900 font-semibold">Raw Material Inventory: HDPE Film Rolls</span>
                  <span className="font-black text-indigo-900">₹ {formatINR(paperStats['HDPE']?.cloAmt || 0)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 px-3">
                  <span className="text-slate-600 font-medium">Other Raw Materials & Consumables</span>
                  <span className="font-bold text-slate-900">₹ {formatINR(rmStockValue)}</span>
                </div>
              </div>
            </div>

          </div>

          {/* ================= RIGHT SECTION (7 Cols) ================= */}
          <div className="lg:col-span-7 space-y-6 print:col-span-7 print:space-y-3">
            
            {/* RECONCILIATION & SISTER PURCHASE MATRIX */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-visible relative print:border-slate-800 print:rounded-none">
              <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between rounded-t-2xl print:bg-slate-800 print:py-2">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-cyan-400 print:hidden" />
                  <h3 className="font-bold text-sm print:text-xs">Purchase &amp; Sister Reconciliation Matrix</h3>
                </div>

                {/* Recon Matrix Dropdown Button */}
                <div className="relative print:hidden" ref={reconPartyDropdownRef}>
                  <button
                    onClick={() => {
                      setShowReconPartyDropdown(!showReconPartyDropdown);
                      setShowSalesPartyDropdown(false);
                      setShowExpenseDropdown(false);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1 bg-white/20 hover:bg-white/30 text-white rounded-lg text-xs font-semibold backdrop-blur-sm transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Party
                    <ChevronDown className="w-3 h-3" />
                  </button>

                  {showReconPartyDropdown && (
                    <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2 z-[100] text-slate-800 space-y-2">
                      <div className="px-2 py-1 text-[11px] font-bold text-slate-400 uppercase tracking-wider">Available Sister Concerns</div>
                      <div className="max-h-48 overflow-y-auto space-y-0.5">
                        {inactiveParties.map(p => (
                          <button
                            key={p}
                            onClick={() => handleAddCustomParty(p)}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-semibold rounded-lg flex items-center justify-between transition"
                          >
                            <span>{p}</span>
                            <Plus className="w-3.5 h-3.5 text-slate-400" />
                          </button>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-slate-100">
                        <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Add Custom Party:</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            placeholder="Type Party Name..."
                            value={newPartyInput}
                            onChange={(e) => setNewPartyInput(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleAddCustomParty(); }}
                            className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-lg focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                          />
                          <button
                            onClick={() => handleAddCustomParty()}
                            disabled={!newPartyInput.trim()}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs print:text-[9px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px] font-bold print:text-[8px]">
                      <th className="px-4 py-2.5 text-left print:py-1">Item / Concern</th>
                      <th className="px-3 py-2.5 text-right w-24 print:py-1">Purchase (W/o)</th>
                      <th className="px-3 py-2.5 text-right w-24 print:py-1">Purchase (With)</th>
                      <th className="px-3 py-2.5 text-right w-28 bg-indigo-50/60 text-indigo-900 print:py-1">Diff (W/o GST)</th>
                      <th className="px-3 py-2.5 text-right w-28 bg-indigo-50/60 text-indigo-900 print:py-1">Diff (With GST)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 print:divide-slate-300">
                    
                    {/* Paper Used */}
                    <tr className="bg-slate-50/60 font-semibold">
                      <td className="px-4 py-2.5 text-slate-900 print:py-1">
                        Paper Used <span className="text-[10px] text-slate-400 font-normal print:hidden">(Top Consumption)</span>
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold">₹ {formatINR(paperUsedWOGST)}</span>
                        <input
                          type="number"
                          placeholder={String(paperTotals.conAmt)}
                          value={manualData['PAPER_USED:WOGST'] !== undefined ? (manualData['PAPER_USED:WOGST'] || '') : ''}
                          onChange={(e) => handleManualChange('PAPER_USED:WOGST', e.target.value)}
                          className="w-full text-right px-2 py-1 bg-white border border-slate-200 rounded-lg font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 print:hidden"
                        />
                      </td>
                      <td className="px-2 py-1 text-right">
                        <span className="hidden print:inline font-bold">₹ {formatINR(paperUsedWGST)}</span>
                        <input
                          type="number"
                          placeholder={String(Math.round(paperUsedWOGST * 1.18))}
                          value={manualData['PAPER_USED:WGST'] !== undefined ? (manualData['PAPER_USED:WGST'] || '') : ''}
                          onChange={(e) => handleManualChange('PAPER_USED:WGST', e.target.value)}
                          className="w-full text-right px-2 py-1 bg-white border border-slate-200 rounded-lg font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 print:hidden"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-300 font-mono print:py-1">--</td>
                      <td className="px-3 py-2.5 text-right text-slate-300 font-mono print:py-1">--</td>
                    </tr>

                    {/* Active Parties */}
                    {partyPurchases.map(p => (
                      <tr key={p.party} className="hover:bg-slate-50/80 transition-colors group">
                        <td className="px-4 py-2 font-semibold text-slate-700 print:py-1 flex items-center justify-between">
                          <span>{p.party}</span>
                          <button 
                            onClick={() => handleRemoveParty(p.party)}
                            className="text-slate-300 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition ml-2 print:hidden"
                            title="Remove party from view"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                        <td className="px-2 py-1 text-right">
                          <span className="hidden print:inline font-bold">₹ {formatINR(p.purWOGST)}</span>
                          <input
                            type="number"
                            placeholder="0"
                            value={manualData[`PURCHASE:${p.party}:WOGST`] !== undefined ? (manualData[`PURCHASE:${p.party}:WOGST`] || '') : ''}
                            onChange={(e) => handleManualChange(`PURCHASE:${p.party}:WOGST`, e.target.value)}
                            className="w-full text-right px-2 py-1 bg-slate-50 hover:bg-slate-100 focus:bg-white border border-transparent focus:border-indigo-400 rounded-lg font-bold text-slate-900 focus:outline-none print:hidden"
                          />
                        </td>
                        <td className="px-2 py-1 text-right">
                          <span className="hidden print:inline font-bold">₹ {formatINR(p.purWGST)}</span>
                          <input
                            type="number"
                            placeholder="0"
                            value={manualData[`PURCHASE:${p.party}:WGST`] !== undefined ? (manualData[`PURCHASE:${p.party}:WGST`] || '') : ''}
                            onChange={(e) => handleManualChange(`PURCHASE:${p.party}:WGST`, e.target.value)}
                            className="w-full text-right px-2.5 py-1 bg-slate-50 hover:bg-slate-100 focus:bg-white border border-transparent focus:border-indigo-400 rounded-lg font-bold text-slate-900 focus:outline-none print:hidden"
                          />
                        </td>
                        <td className={`px-3 py-2 text-right font-black print:py-1 ${p.diffWOGST < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                          {p.diffWOGST < 0 ? `(₹ ${formatINR(Math.abs(p.diffWOGST))})` : `₹ ${formatINR(p.diffWOGST)}`}
                        </td>
                        <td className={`px-3 py-2 text-right font-black print:py-1 ${p.diffWGST < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                          {p.diffWGST < 0 ? `(₹ ${formatINR(Math.abs(p.diffWGST))})` : `₹ ${formatINR(p.diffWGST)}`}
                        </td>
                      </tr>
                    ))}

                    {/* Scrap(Cash) */}
                    <tr className="bg-emerald-50/20 font-medium">
                      <td className="px-4 py-2 text-emerald-800 font-bold print:py-1">SCRAP(CASH)</td>
                      <td className="px-3 py-2 text-right text-slate-400 print:py-1">₹ 0</td>
                      <td className="px-3 py-2 text-right text-slate-400 print:py-1">₹ 0</td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-700 print:py-1">₹ {formatINR(scrapCashDiffWOGST)}</td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-700 print:py-1">₹ {formatINR(scrapCashDiffWGST)}</td>
                    </tr>

                    {/* G. TOTAL PURCHASE ROW */}
                    <tr className="bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-black text-sm border-t-2 border-slate-800 print:bg-amber-200 print:text-xs">
                      <td className="px-4 py-3 uppercase tracking-wider text-xs print:py-1">G. Total Purchase</td>
                      <td className="px-3 py-3 text-right print:py-1">₹ {formatINR(gTotalPurchaseWOGST)}</td>
                      <td className="px-3 py-3 text-right print:py-1">₹ {formatINR(gTotalPurchaseWGST)}</td>
                      <td className="px-3 py-3 text-right bg-amber-600 text-white print:bg-transparent print:text-slate-900 print:py-1">₹ {formatINR(grandDiffWOGST)}</td>
                      <td className="px-3 py-3 text-right bg-amber-600 text-white print:bg-transparent print:text-slate-900 print:py-1">₹ {formatINR(grandDiffWGST)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* OPERATING OVERHEADS & EXPENSES (With Freight, Salary & RM Consumable Live Mapping) */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-visible relative print:border-slate-800 print:rounded-none">
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between rounded-t-2xl print:bg-slate-800 print:py-2">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-rose-400 print:hidden" />
                  <h3 className="font-bold text-sm print:text-xs">Operational Expenses</h3>
                  <span className="bg-rose-500/20 text-rose-300 text-xs px-2 py-0.5 rounded-full border border-rose-500/30 print:text-white print:text-[9px]">
                    Total: ₹ {formatINR(totalExpenses)}
                  </span>
                </div>

                {/* Buttons: Cash Ledger & Add Expense */}
                <div className="flex items-center gap-2 print:hidden">
                  <button
                    onClick={() => {
                      setSelectedExpenseForLedger(undefined);
                       setShowCashLedgerModal(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-md transition active:scale-95"
                    title="Open Cash Ledger"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    Cash Ledger
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full border font-black ${
                      cashClosingBalance < 0
                        ? 'bg-rose-900/80 text-rose-100 border-rose-300/60'
                        : 'bg-emerald-900/60 text-emerald-200 border-emerald-400/40'
                    }`}>
                      {cashClosingBalance < 0
                        ? `(-) ₹ ${formatINR(Math.abs(cashClosingBalance))}`
                        : `₹ ${formatINR(cashClosingBalance)}`}
                    </span>
                  </button>

                  <div className="relative" ref={expenseDropdownRef}>
                    <button
                      onClick={() => {
                        setShowExpenseDropdown(!showExpenseDropdown);
                        setShowSalesPartyDropdown(false);
                        setShowReconPartyDropdown(false);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold shadow-md transition active:scale-95"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Expense
                      <ChevronDown className="w-3 h-3" />
                    </button>

                  {showExpenseDropdown && (
                    <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 p-2.5 z-[100] text-slate-800 space-y-2">
                      
                      {/* Search Bar */}
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search or type new category..."
                          value={expenseSearchQuery}
                          onChange={(e) => setExpenseSearchQuery(e.target.value)}
                          className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 focus:outline-none"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && expenseSearchQuery.trim()) {
                              handleAddExpenseCategory(expenseSearchQuery);
                            }
                          }}
                        />
                      </div>

                      {/* Custom Category Add Button if not matched */}
                      {expenseSearchQuery.trim() && !allExpensesList.some(e => e.toLowerCase() === expenseSearchQuery.trim().toLowerCase()) && (
                        <button
                          onClick={() => handleAddExpenseCategory(expenseSearchQuery)}
                          className="w-full text-left px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded-xl text-xs font-bold flex items-center justify-between transition"
                        >
                          <span>+ Add "{expenseSearchQuery.trim()}"</span>
                          <span className="text-[10px] bg-rose-200 text-rose-900 px-1.5 py-0.5 rounded">Custom</span>
                        </button>
                      )}

                      {/* Category List Items */}
                      <div className="max-h-60 overflow-y-auto space-y-0.5 divide-y divide-slate-100 pr-1">
                        <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Available Standard Categories</div>
                        {filteredAvailableExpenses.map(exp => (
                          <button
                            key={exp}
                            onClick={() => handleAddExpenseCategory(exp)}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-rose-50 text-slate-800 hover:text-rose-700 font-semibold rounded-lg flex items-center justify-between transition"
                          >
                            <span className="pr-2">{exp}</span>
                            <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          </button>
                        ))}
                        {filteredAvailableExpenses.length === 0 && !expenseSearchQuery.trim() && (
                          <div className="px-3 py-4 text-xs text-slate-400 text-center font-medium">
                            All standard categories are active in your view.
                          </div>
                        )}
                      </div>

                    </div>
                  )}
                </div>
              </div>
            </div>

              <div className="p-4 print:p-2">
                
                {/* Active Expenses Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 print:grid-cols-2 print:gap-1.5">
                  {visibleExpenses.length === 0 ? (
                    <div className="col-span-full py-8 text-center text-slate-400 font-medium bg-slate-50/60 rounded-xl border border-dashed border-slate-200">
                      <Wallet className="w-7 h-7 mx-auto text-slate-300 mb-1" />
                      इस महीने के लिए कोई आपरेशनल खर्च (Expense &gt; 0) दर्ज नहीं है।
                      <div className="mt-1 text-xs text-rose-600 font-bold">
                        कैश लेजर में खर्च दर्ज करें या ऊपर &quot;Add Expense&quot; से खर्चा जोड़ें।
                      </div>
                    </div>
                  ) : (
                    visibleExpenses.map(exp => {
                      const isFreightOutward = exp === "Freight Outward Charges";
                      const isSalaryWages = exp === "Salary with Director Remuneration";
                      const isConsumableGoods = exp === "Consumable Goods (Excl. Gas)" || exp === "Consumable Goods";
                      const isLpg = exp === "LPG Cylinder";
                      const effectiveVal = getEffectiveExpenseValue(exp);
                      const autoVal = getAutoExpenseValue(exp);
                      const cashLedgerVal = currentMonth >= '2026-10' ? (cashLedgerExpenseTotals[exp] || 0) : 0;
                      const isManualLocked = manualData[`EXP_MANUAL:${exp}`] === 1;
                      const hasAutoSource = autoVal > 0;
                      const isAutoMapped = !isManualLocked && hasAutoSource;

                      const isFreightFromCashLedger = isFreightOutward && cashLedgerVal > 0;
                      const autoSourceLabel = isFreightFromCashLedger
                        ? `Cash Ledger (₹ ${formatINR(autoVal)})`
                        : isFreightOutward
                        ? `Freight Sheet (₹ ${formatINR(autoVal)})`
                        : isSalaryWages
                        ? `Salary & Wages (₹ ${formatINR(autoVal)})`
                        : isConsumableGoods
                        ? `Raw Material (₹ ${formatINR(autoVal)})`
                        : isLpg
                        ? `Raw Material LPG (₹ ${formatINR(autoVal)})`
                        : `Cash Ledger (₹ ${formatINR(autoVal)})`;

                      // Compute input display value
                      const displayInputValue = isManualLocked
                        ? (manualData[`EXP:${exp}`] !== undefined ? manualData[`EXP:${exp}`] : '')
                        : (effectiveVal > 0 ? effectiveVal : (manualData[`EXP:${exp}`] !== undefined && manualData[`EXP:${exp}`] !== 0 ? manualData[`EXP:${exp}`] : ''));

                      return (
                        <div key={exp} className={`flex items-center justify-between p-2.5 rounded-xl border transition group print:p-1 print:bg-white print:border-slate-200 ${
                          isAutoMapped 
                            ? 'bg-emerald-50/50 border-emerald-200/80 hover:bg-emerald-50' 
                            : isManualLocked
                            ? 'bg-amber-50/50 border-amber-300/80 hover:bg-amber-50/70'
                            : 'bg-slate-50/80 hover:bg-slate-100 border border-slate-200/70'
                        }`}>
                          <div className="flex items-center gap-1.5 pr-2 min-w-0">
                            {!isFreightOutward && !isSalaryWages && !isConsumableGoods && (
                              <button
                                onClick={() => handleRemoveExpense(exp)}
                                className="text-slate-300 hover:text-rose-600 transition opacity-0 group-hover:opacity-100 print:hidden"
                                title="Remove expense from view"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isConsumableGoods && autoConsumableGoods > 0) {
                                      setRmBreakdownModalType('CONSUMABLE');
                                    } else if (isLpg && autoLpgCylinder > 0) {
                                      setRmBreakdownModalType('LPG');
                                    } else {
                                      setSelectedExpenseForLedger(exp);
                                      setShowCashLedgerModal(true);
                                    }
                                  }}
                                  className="text-left text-xs font-bold text-slate-800 hover:text-rose-600 transition truncate block print:text-[9px] hover:underline cursor-pointer group-hover:text-rose-600"
                                  title={`Click to view details for "${exp}"`}
                                >
                                  {exp}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isConsumableGoods && autoConsumableGoods > 0) {
                                      setRmBreakdownModalType('CONSUMABLE');
                                    } else if (isLpg && autoLpgCylinder > 0) {
                                      setRmBreakdownModalType('LPG');
                                    } else {
                                      setSelectedExpenseForLedger(exp);
                                      setShowCashLedgerModal(true);
                                    }
                                  }}
                                  className="text-slate-400 hover:text-rose-600 transition p-1 rounded hover:bg-rose-50 print:hidden shrink-0 cursor-pointer"
                                  title={`"${exp}" का विवरण देखें`}
                                >
                                  <ArrowUpRight className="w-3.5 h-3.5 text-rose-500" />
                                </button>
                              </div>

                              {/* Auto / Manual Toggle & Status Badge */}
                              <div className="flex flex-wrap items-center gap-2 mt-0.5 print:hidden">
                                {hasAutoSource && (
                                  <label
                                    className="inline-flex items-center gap-1 cursor-pointer select-none text-[10px] font-bold px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 shadow-2xs"
                                    title="Tick karein agar aap is expense me manual figure dalna chahte hain"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={isManualLocked}
                                      onChange={(e) => handleToggleManualExpense(exp, e.target.checked, effectiveVal)}
                                      className="w-3 h-3 accent-rose-600 rounded cursor-pointer"
                                    />
                                    <span>Manual</span>
                                  </label>
                                )}

                                {isAutoMapped && (
                                  <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-1 bg-emerald-100/80 px-1.5 py-0.2 rounded">
                                    {isFreightOutward && !isFreightFromCashLedger ? (
                                      <Truck className="w-2.5 h-2.5" />
                                    ) : isSalaryWages ? (
                                      <Users className="w-2.5 h-2.5" />
                                    ) : isConsumableGoods || isLpg ? (
                                      <Box className="w-2.5 h-2.5" />
                                    ) : (
                                      <Wallet className="w-2.5 h-2.5" />
                                    )}
                                    Auto: {autoSourceLabel}
                                  </span>
                                )}

                                {isManualLocked && (
                                  <span className="text-[10px] text-amber-800 font-bold flex items-center gap-1 bg-amber-100 px-1.5 py-0.2 rounded border border-amber-300">
                                    Manual Saved {hasAutoSource ? `(Auto: ₹ ${formatINR(autoVal)})` : ''}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="w-28 shrink-0 flex items-center justify-end">
                            <span className="hidden print:inline font-bold text-slate-900 print:text-[9px]">₹ {formatINR(effectiveVal)}</span>
                            <div className="flex items-center print:hidden">
                              <span className="text-xs font-bold text-slate-400 mr-1">₹</span>
                              <input
                                type="number"
                                readOnly={hasAutoSource && !isManualLocked}
                                placeholder={hasAutoSource ? String(autoVal) : "0"}
                                value={displayInputValue}
                                onChange={(e) => handleManualChange(`EXP:${exp}`, e.target.value)}
                                title={hasAutoSource && !isManualLocked ? 'Manual figure dalne ke liye "Manual" checkbox par tick karein' : 'Enter manual amount'}
                                className={`w-full text-right rounded-lg px-2.5 py-1 text-xs font-black focus:outline-none ${
                                  isAutoMapped 
                                    ? 'bg-emerald-50 border border-emerald-300 text-emerald-900 cursor-not-allowed' 
                                    : isManualLocked
                                    ? 'bg-white border-2 border-amber-400 text-slate-900 focus:border-rose-500'
                                    : 'bg-white border border-slate-300 text-slate-900 focus:border-rose-500'
                                }`}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })
                )}
                </div>
              </div>
            </div>

            {/* FINAL NET PROFIT BANNER */}
            <div className={`rounded-2xl p-6 border shadow-md flex flex-col sm:flex-row items-center justify-between gap-4 print:p-3 print:rounded-none ${
              netProfit >= 0 
                ? 'bg-gradient-to-r from-emerald-600 to-teal-700 text-white border-emerald-500/30 print:bg-emerald-700' 
                : 'bg-gradient-to-r from-rose-600 to-red-700 text-white border-rose-500/30 print:bg-rose-700'
            }`}>
              <div className="text-center sm:text-left space-y-1">
                <span className="text-xs uppercase font-black tracking-widest text-emerald-100 print:text-[9px]">FINAL PROFIT &amp; LOSS</span>
                <h2 className="text-xl sm:text-2xl font-black print:text-base">NET PROFIT FOR {monthFormattedTitle.toUpperCase()}</h2>
                <p className="text-xs text-white/80 font-medium print:text-[8px]">
                  Gross Difference (₹ {formatINR(grandDiffWOGST)}) - Total Expenses (₹ {formatINR(totalExpenses)})
                </p>
              </div>
              <div className="text-center sm:text-right">
                <div className="text-3xl sm:text-4xl font-black tracking-tight print:text-xl">
                  ₹ {formatINR(netProfit)}
                </div>
                <span className="inline-block mt-1 bg-white/20 backdrop-blur-sm px-3 py-0.5 rounded-full text-xs font-bold print:hidden">
                  {profitMarginPercent}% Net Margin
                </span>
              </div>
            </div>

          </div>

        </div>

      </div>

      <PaperPurchaseDetailsModal
        isOpen={!!selectedPaperTypeForModal}
        onClose={() => setSelectedPaperTypeForModal(null)}
        paperType={selectedPaperTypeForModal || ''}
        reels={reels}
        reelTxns={reelTxns}
        currentMonth={currentMonth}
      />

      <TotalPaperPurchaseModal
        isOpen={showTotalPurchaseModal}
        onClose={() => setShowTotalPurchaseModal(false)}
        reels={reels}
        reelTxns={reelTxns}
        currentMonth={currentMonth}
      />

      <CashLedgerModal
        isOpen={showCashLedgerModal}
        onClose={() => {
          setShowCashLedgerModal(false);
          setSelectedExpenseForLedger(undefined);
        }}
        defaultMonth={currentMonth}
        initialExpenseFilter={selectedExpenseForLedger}
        standardExpenses={DEFAULT_EXPENSE_CATEGORIES}
        onEntriesSaved={() => {
          refetchCashLedgerTotals();
          refetchCashClosingBalance();
          refetchReport();
          refetchDbCategories();
        }}
      />

      <ConsumableBreakdownModal
        isOpen={rmBreakdownModalType !== null}
        onClose={() => setRmBreakdownModalType(null)}
        title={rmBreakdownModalType === 'LPG' ? 'LPG Cylinder' : 'Consumable Goods (Excl. Gas)'}
        month={currentMonth}
        items={rmBreakdownModalType === 'LPG' ? lpgBreakdownItems : consumableBreakdownItems}
        totalAmount={rmBreakdownModalType === 'LPG' ? autoLpgCylinder : autoConsumableGoods}
        cashLedgerAmount={
          rmBreakdownModalType === 'LPG'
            ? (cashLedgerExpenseTotals['LPG Cylinder'] || 0)
            : (cashLedgerExpenseTotals['Consumable Goods (Excl. Gas)'] || cashLedgerExpenseTotals['Consumable Goods'] || 0)
        }
        onOpenCashLedger={() => {
          const targetExp = rmBreakdownModalType === 'LPG' ? 'LPG Cylinder' : 'Consumable Goods (Excl. Gas)';
          setRmBreakdownModalType(null);
          setSelectedExpenseForLedger(targetExp);
          setShowCashLedgerModal(true);
        }}
      />

      <RMPurchaseDetailsModal
        isOpen={showRMPurchaseModal}
        onClose={() => setShowRMPurchaseModal(false)}
        allRMs={rmList}
        transactions={rmTransactions}
        selectedMonth={currentMonth}
      />
    </div>
  );
}
