import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useOutletContext, useNavigate } from 'react-router-dom';
import {
  Plus, Search, Download, Trash2, CheckCircle2, Clock, AlertTriangle,
  Layers, Truck, Sparkles, Filter, X, ChevronRight, FileText, Check, AlertCircle, Eye,
  Lock, Printer, Calendar, Flame, LayoutGrid, List, IndianRupee, Bell
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import {
  getPurchaseOrders,
  getDeletedPurchaseOrders,
  deletePurchaseOrder,
  updatePurchaseOrder,
  type PurchaseOrder,
  getPurchaseOrderBalance
} from '../lib/supabase/purchaseOrderService';
import { getCustomers } from '../lib/supabase/customerService';
import { getProducts } from '../lib/supabase/productService';
import { getReels } from '../lib/supabase/reelService';
import { getFinishGoods } from '../lib/supabase/finishGoodService';
import { getReorderConfig } from '../lib/supabase/reorderLevelService';
import { computeReorderAnalysis } from '../lib/reorderEngine';
import { executeJobCardTransaction, updateJobCard, getAllJobCards } from '../lib/supabase/jobCardService';
import { exportToExcel } from '../lib/exportUtils';
import { cn } from '../lib/utils';
import { computePORMStatus } from '../lib/rmStatusHelper';
import {
  getPODeliverySchedules,
  getScheduleAlertInfo,
  subtractDaysIso,
  type PODeliverySchedule,
} from '../lib/supabase/poScheduleService';

// Modals & Views
import AddPOModal from './po-management/AddPOModal';
import EditPOModal from './po-management/EditPOModal';
import BulkPODispatchModal from './po-management/BulkPODispatchModal';
import RMStatusModal from './po-management/RMStatusModal';
import ManageScheduleModal from './po-management/ManageScheduleModal';
import BulkPOGroupedView, { formatIndianCurrencyCompact, type EnrichedPOItem } from './po-management/BulkPOGroupedView';
import ProductionRadarTab from './po-management/ProductionRadarTab';
import SilentClosePOsModal from './po-management/SilentClosePOsModal';
import POHistoryModal from './po-management/POHistoryModal';
import { SalaryVaultPinGate } from './salary/ConfidentialSalaryVault';
import { isOwnerSalaryAdmin } from '../lib/supabase/salaryRevisionService';
import { JobCardModal } from './JobCards';
import ReelAllocationWizard from './job-cards/ReelAllocationWizard';
import PrintableJobCard from './job-cards/PrintableJobCard';
import { downloadJobCardPDF } from '../lib/jobCardPdfService';

// Delivery Alert calculation helper
export interface DeliveryAlertInfo {
  isOverdue: boolean;
  isDueSoon: boolean; // within 2 days
  daysDiff: number;
  label: string;
  badgeClass: string;
}

export function getDeliveryAlert(deliveryDateStr?: string | null, isCompleted?: boolean): DeliveryAlertInfo {
  if (isCompleted) {
    return {
      isOverdue: false,
      isDueSoon: false,
      daysDiff: 0,
      label: 'COMPLETED',
      badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300'
    };
  }

  if (!deliveryDateStr) {
    return {
      isOverdue: false,
      isDueSoon: false,
      daysDiff: 999,
      label: 'NO DATE',
      badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300'
    };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const delDate = new Date(deliveryDateStr);
  if (isNaN(delDate.getTime())) {
    return {
      isOverdue: false,
      isDueSoon: false,
      daysDiff: 999,
      label: 'INVALID DATE',
      badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300'
    };
  }
  delDate.setHours(0, 0, 0, 0);

  const diffTime = delDate.getTime() - today.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      isOverdue: true,
      isDueSoon: false,
      daysDiff: diffDays,
      label: `🔴 OVERDUE (${overdueDays}d)`,
      badgeClass: 'bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/40 font-black animate-pulse'
    };
  }

  if (diffDays === 0) {
    return {
      isOverdue: false,
      isDueSoon: true,
      daysDiff: 0,
      label: '🟡 DUE TODAY',
      badgeClass: 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/50 font-black'
    };
  }

  if (diffDays === 1) {
    return {
      isOverdue: false,
      isDueSoon: true,
      daysDiff: 1,
      label: '🟡 DUE TOMORROW',
      badgeClass: 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/50 font-black'
    };
  }

  if (diffDays === 2) {
    return {
      isOverdue: false,
      isDueSoon: true,
      daysDiff: 2,
      label: '🟡 DUE IN 2 DAYS',
      badgeClass: 'bg-yellow-500/20 text-yellow-800 dark:text-yellow-300 border-yellow-500/40 font-bold'
    };
  }

  return {
    isOverdue: false,
    isDueSoon: false,
    daysDiff: diffDays,
    label: `📅 in ${diffDays} days`,
    badgeClass: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20 font-medium'
  };
}

function formatShortDDMM(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const s = String(dateStr).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}`;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}`;
  return s.slice(0, 5);
}

function normalizePoDateIso(dateStr?: string | null, fallbackIso?: string | null): string {
  const raw = String(dateStr || fallbackIso || '').trim();
  if (!raw) return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (isNaN(d.getTime())) return ym;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export default function PurchaseOrders() {
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const outletContext = useOutletContext<{ headerSlotEl?: HTMLDivElement | null } | null>();

  // Search, View & Filter state (Default: 'RUNNING' = Open + Production only)
  const [viewMode, setViewMode] = useState<'GROUPED' | 'RADAR' | 'TABLE'>('TABLE');
  const [tableDensity, setTableDensity] = useState<'COMPACT' | 'DETAILED'>('COMPACT');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'RUNNING' | 'OPEN' | 'PRODUCTION' | 'ALERTS' | 'COMPLETED' | 'DELETED'>('RUNNING');
  const [customerFilter, setCustomerFilter] = useState<string>('ALL');
  const [dateFilterMode, setDateFilterMode] = useState<'ALL' | 'MONTH' | 'RANGE'>('ALL');
  const [selectedPoMonth, setSelectedPoMonth] = useState<string>('');
  const [poDateFrom, setPoDateFrom] = useState<string>('');
  const [poDateTo, setPoDateTo] = useState<string>('');

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isBulkDispatchOpen, setIsBulkDispatchOpen] = useState(false);
  const [editingPo, setEditingPo] = useState<EnrichedPOItem | null>(null);
  const [isPoAdminUnlocked, setIsPoAdminUnlocked] = useState(false);
  const [pendingAdminPo, setPendingAdminPo] = useState<EnrichedPOItem | null>(null);
  const [showSilentClosePinModal, setShowSilentClosePinModal] = useState(false);
  const [showSilentCloseModal, setShowSilentCloseModal] = useState(false);
  const [historyModalState, setHistoryModalState] = useState<{
    po: EnrichedPOItem;
    initialFilterType: 'ALL' | 'IN' | 'OUT';
  } | null>(null);
  const [jcListPo, setJcListPo] = useState<EnrichedPOItem | null>(null);
  const [selectedPoForSchedule, setSelectedPoForSchedule] = useState<EnrichedPOItem | null>(null);
  const [jobCardLaunchContext, setJobCardLaunchContext] = useState<{
    po: EnrichedPOItem;
    schedule?: PODeliverySchedule | null;
  } | null>(null);
  const [selectedPoForRM, setSelectedPoForRM] = useState<PurchaseOrder | null>(null);
  const [allocatingJobCard, setAllocatingJobCard] = useState<any>(null);
  const [printingJobCard, setPrintingJobCard] = useState<any>(null);
  const [deletingPoId, setDeletingPoId] = useState<string | null>(null);
  const [closingPoId, setClosingPoId] = useState<string | null>(null);
  const [poToDeleteModal, setPoToDeleteModal] = useState<any>(null);
  const [deleteRemarksInput, setDeleteRemarksInput] = useState('');

  // Queries
  const { data: purchaseOrders = [], isLoading } = useQuery({
    queryKey: ['purchaseOrders'],
    queryFn: () => getPurchaseOrders(),
  });

  const { data: deletedPurchaseOrders = [] } = useQuery({
    queryKey: ['deletedPurchaseOrders'],
    queryFn: () => getDeletedPurchaseOrders(),
    enabled: statusFilter === 'DELETED',
    staleTime: 1000 * 60 * 5,
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => getCustomers() as unknown as Promise<any[]>,
    staleTime: 1000 * 60 * 30,
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products'],
    queryFn: () => getProducts() as unknown as Promise<any[]>,
    staleTime: 1000 * 60 * 30,
  });

  const { data: reels = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
  });

  const { data: allJobCards = [] } = useQuery({
    queryKey: ['jobcards'],
    queryFn: () => getAllJobCards(),
  });

  const { data: allSchedules = [] } = useQuery({
    queryKey: ['poDeliverySchedules'],
    queryFn: () => getPODeliverySchedules(),
  });

  const { data: reorderConfig } = useQuery({
    queryKey: ['reelReorderConfig'],
    queryFn: getReorderConfig,
    staleTime: 60000,
  });

  const hasConfiguredRol = Boolean(
    reorderConfig && Object.keys(reorderConfig.rules || {}).length > 0
  );

  const { data: finishGoods = [] } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>,
    enabled: hasConfiguredRol,
    staleTime: 60000,
  });

  const reorderAlertCount = useMemo(() => {
    if (!hasConfiguredRol || !reorderConfig) return 0;
    return computeReorderAnalysis({
      reels,
      purchaseOrders,
      products,
      finishGoods,
      jobCards: allJobCards,
      reorderConfig,
    }).summary.totalAlertCount;
  }, [hasConfiguredRol, reorderConfig, reels, purchaseOrders, products, finishGoods, allJobCards]);

  const activeCustomers = useMemo(() => {
    return customers.filter((c: any) =>
      c.catalogVersion === '2026_NEW' ||
      (!c.isLegacy && c.createdAt && new Date(c.createdAt).getTime() >= new Date('2026-11-26T00:00:00').getTime())
    );
  }, [customers]);

  // Derived metrics & enriched list with Multi-JC + Schedule + Batch-Aware RM computation
  const enrichedOrders: EnrichedPOItem[] = useMemo(() => {
    const schedulesByPoId = new Map<string, PODeliverySchedule[]>();
    for (const s of allSchedules) {
      if (!s.poId) continue;
      const list = schedulesByPoId.get(s.poId) || [];
      list.push(s);
      schedulesByPoId.set(s.poId, list);
    }

    return purchaseOrders.map(po => {
      const balance = getPurchaseOrderBalance(po);
      const isCompleted = po.status === 'CLOSED' || (balance <= 0 && (po.outQty || 0) > 0);
      const alert = getDeliveryAlert(po.deliveryDate, isCompleted);
      const progressPercent = po.orderQty > 0 ? Math.min(100, Math.round(((po.outQty || 0) / po.orderQty) * 100)) : 0;
      const totalValue = (po.rate || 0) * (po.orderQty || 0);
      const pendingValue = Math.round(balance * (po.rate || 0));

      // Match product
      const product = products.find((p: any) => p.id === po.productId);

      // Match ALL non-deleted Part Job Cards linked to this specific PO line item
      const matchingJobCards = allJobCards.filter((jc: any) => {
        if (jc.status === 'DELETED' || jc.isArchived || jc.deletedAt) return false;
        if (jc.poId) {
          return jc.poId === po.id;
        }
        const samePoNo = Boolean(
          jc.poNo && po.poNo && jc.poNo.trim().toLowerCase() === po.poNo.trim().toLowerCase()
        );
        if (!samePoNo) return false;
        const sameProductId = Boolean(jc.productId && po.productId && jc.productId === po.productId);
        const sameProductName = Boolean(
          jc.productName &&
            po.productName &&
            jc.productName.trim().toLowerCase() === po.productName.trim().toLowerCase()
        );
        return sameProductId || sameProductName;
      });

      const matchingJobCard = matchingJobCards[0];
      const jcIssuedQty = matchingJobCards.reduce((sum: number, jc: any) => sum + (Number(jc.orderQty) || 0), 0);
      const balanceForJc = isCompleted ? 0 : Math.max(0, (Number(po.orderQty) || 0) - jcIssuedQty);
      const jcProgressPercent = po.orderQty > 0 ? Math.min(100, Math.round((jcIssuedQty / po.orderQty) * 100)) : 0;

      // Delivery schedules linked to this PO item
      const schedules = (po.id ? schedulesByPoId.get(po.id) : undefined) || [];
      const pendingSchedules = schedules.filter((s) => {
        const info = getScheduleAlertInfo(s);
        return info.urgency !== 'DISPATCHED' && info.urgency !== 'JC_ISSUED';
      });
      const nextPendingSchedule = pendingSchedules[0] || null;
      const makeNowCount = isCompleted
        ? 0
        : pendingSchedules.filter((s) => getScheduleAlertInfo(s).needsProductionNow).length;

      // Full PO RM Status
      const rmStatus = computePORMStatus(po, product, reels, matchingJobCard);

      // Batch-Aware RM Status: check next pending schedule batch (or remaining balanceForJc)
      // so a 1,00,000 Bulk PO unlocks cleanly when the next 12,000 batch has paper in stock!
      const batchRmQty =
        nextPendingSchedule && nextPendingSchedule.scheduledQty > 0
          ? nextPendingSchedule.scheduledQty
          : balanceForJc > 0 && balanceForJc < (po.orderQty || 0)
          ? balanceForJc
          : undefined;
      const batchRmStatus =
        batchRmQty && batchRmQty > 0
          ? computePORMStatus({ ...po, orderQty: batchRmQty }, product, reels)
          : undefined;

      return {
        ...po,
        balance,
        isCompleted,
        alert,
        progressPercent,
        totalValue,
        pendingValue,
        rmStatus,
        batchRmStatus,
        batchRmQty,
        product,
        jobCard: matchingJobCard,
        jobCards: matchingJobCards,
        jcIssuedQty,
        balanceForJc,
        jcProgressPercent,
        schedules,
        nextPendingSchedule,
        makeNowCount,
      };
    });
  }, [purchaseOrders, products, reels, allJobCards, allSchedules]);

  const computePOStats = (orders: any[]) => {
    const total = orders.length;
    let running = 0;
    let openNoJc = 0;
    let inProduction = 0;
    let overdue = 0;
    let dueSoon = 0;
    let completed = 0;
    let paperShortage = 0;
    let activeOrderBookValue = 0;
    let pendingDispatchValue = 0;
    let totalPendingQty = 0;
    let totalBalanceForJc = 0;
    let makeNowBatches = 0;

    for (const po of orders) {
      if (po.isCompleted) {
        completed++;
      } else {
        running++;
        if ((po.jobCards?.length || 0) > 0) {
          inProduction++;
        } else {
          openNoJc++;
        }
        activeOrderBookValue += Number(po.totalValue || 0);
        pendingDispatchValue += Number(po.pendingValue || 0);
        totalPendingQty += Number(po.balance || 0);
        totalBalanceForJc += Number(po.balanceForJc || 0);
        makeNowBatches += Number(po.makeNowCount || 0);
        if (po.alert?.isOverdue) overdue++;
        else if (po.alert?.isDueSoon) dueSoon++;
        const effectiveRm = po.batchRmStatus || po.rmStatus;
        if (effectiveRm && !effectiveRm.isGreen) paperShortage++;
      }
    }

    return {
      total,
      running,
      openNoJc,
      inProduction,
      overdue,
      dueSoon,
      completed,
      paperShortage,
      activeOrderBookValue,
      pendingDispatchValue,
      totalPendingQty,
      totalBalanceForJc,
      makeNowBatches,
    };
  };

  // Global KPIs (for filter pill counts)
  const kpis = useMemo(() => computePOStats(enrichedOrders), [enrichedOrders]);

  const enrichedDeletedOrders = useMemo(() => {
    return deletedPurchaseOrders.map(po => {
      const balance = 0;
      const progressPercent = po.orderQty > 0 ? Math.min(100, Math.round(((po.outQty || 0) / po.orderQty) * 100)) : 0;
      const totalValue = (po.rate || 0) * (po.orderQty || 0);
      return {
        ...po,
        balance,
        isCompleted: true,
        isDeleted: true,
        alert: {
          isOverdue: false,
          isDueSoon: false,
          daysDiff: 0,
          label: '🗑 DELETED',
          badgeClass: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30 font-bold'
        },
        progressPercent,
        totalValue,
        pendingValue: 0,
        rmStatus: {
          isGreen: false,
          label: po.deleteRemarks || 'Deleted',
          badgeClass: 'bg-muted text-muted-foreground border-border'
        },
        product: undefined,
        jobCard: undefined,
        jobCards: [],
        jcIssuedQty: 0,
        balanceForJc: 0,
        jcProgressPercent: 0,
        schedules: [],
        nextPendingSchedule: null,
        makeNowCount: 0,
      };
    });
  }, [deletedPurchaseOrders]);

  const availablePoMonths = useMemo(() => {
    const counts = new Map<string, number>();
    enrichedOrders.forEach((po) => {
      if (statusFilter === 'RUNNING' && po.isCompleted) return;
      if (statusFilter === 'OPEN' && (po.isCompleted || (po.jobCards?.length || 0) > 0)) return;
      if (statusFilter === 'PRODUCTION' && (po.isCompleted || (po.jobCards?.length || 0) === 0)) return;
      if (statusFilter === 'COMPLETED' && !po.isCompleted) return;
      const iso = normalizePoDateIso(po.poDate, po.createdAt);
      const ym = iso.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        counts.set(ym, (counts.get(ym) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ym, count]) => ({ ym, count, label: formatMonthShort(ym) }));
  }, [enrichedOrders, statusFilter]);

  const matchesPoDateFilter = (po: any): boolean => {
    if (dateFilterMode === 'ALL') return true;
    const iso = normalizePoDateIso(po.poDate, po.createdAt);
    if (dateFilterMode === 'MONTH') {
      if (!selectedPoMonth) return true;
      return iso.startsWith(selectedPoMonth);
    }
    if (dateFilterMode === 'RANGE') {
      if (poDateFrom && (!iso || iso < poDateFrom)) return false;
      if (poDateTo && (!iso || iso > poDateTo)) return false;
    }
    return true;
  };

  // Filtered List
  const filteredOrders = useMemo(() => {
    const sourceList: any[] = statusFilter === 'DELETED' ? enrichedDeletedOrders : enrichedOrders;
    return sourceList.filter(po => {
      // 1. Customer Filter
      if (customerFilter !== 'ALL') {
        const matchesCustomer = po.customerId === customerFilter ||
          (po.customerName || '').toLowerCase() === customerFilter.toLowerCase();
        if (!matchesCustomer) return false;
      }

      // 2. Date Filter (All / Month Wise / Date Range)
      if (!matchesPoDateFilter(po)) return false;

      // 3. Status Filter
      if (statusFilter === 'RUNNING' && po.isCompleted) return false;
      if (statusFilter === 'OPEN' && (po.isCompleted || (po.jobCards?.length || 0) > 0)) return false;
      if (statusFilter === 'PRODUCTION' && (po.isCompleted || (po.jobCards?.length || 0) === 0)) return false;
      if (statusFilter === 'COMPLETED' && !po.isCompleted) return false;
      if (statusFilter === 'ALERTS' && (po.isCompleted || (!po.alert.isOverdue && !po.alert.isDueSoon))) return false;

      // 4. Search Filter
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const poNoMatch = (po.poNo || '').toLowerCase().includes(q);
        const custMatch = (po.customerName || '').toLowerCase().includes(q);
        const prodMatch = (po.productName || '').toLowerCase().includes(q);
        const artMatch = (po.artworkNo || '').toLowerCase().includes(q);
        const consigneeMatch = (po.consignee || '').toLowerCase().includes(q);
        const remarksMatch = (po.deleteRemarks || '').toLowerCase().includes(q);
        if (!poNoMatch && !custMatch && !prodMatch && !artMatch && !consigneeMatch && !remarksMatch) {
          return false;
        }
      }

      return true;
    }).sort((a, b) => {
      if (statusFilter === 'DELETED') {
        const tA = a.deletedAt ? new Date(a.deletedAt).getTime() : 0;
        const tB = b.deletedAt ? new Date(b.deletedAt).getTime() : 0;
        return tB - tA;
      }
      // Sort logic: Overdue first -> Due soon -> Running -> Completed
      if (a.isCompleted && !b.isCompleted) return 1;
      if (!a.isCompleted && b.isCompleted) return -1;
      if (a.alert.isOverdue && !b.alert.isOverdue) return -1;
      if (!a.alert.isOverdue && b.alert.isOverdue) return 1;
      if (a.alert.isDueSoon && !b.alert.isDueSoon) return -1;
      if (!a.alert.isDueSoon && b.alert.isDueSoon) return 1;
      return (a.alert.daysDiff || 0) - (b.alert.daysDiff || 0);
    });
  }, [enrichedOrders, enrichedDeletedOrders, customerFilter, statusFilter, searchTerm, dateFilterMode, selectedPoMonth, poDateFrom, poDateTo]);

  // Actions
  const handleClosePo = async (po: any) => {
    if (!po.id) return;
    if (!window.confirm(`Are you sure you want to NIL / Close PO #${po.poNo}?`)) return;

    setClosingPoId(po.id);
    try {
      await updatePurchaseOrder(po.id, {
        status: 'CLOSED'
      }, user?.name || 'System');
      await queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
    } catch (err: any) {
      alert('Failed to close PO: ' + err.message);
    } finally {
      setClosingPoId(null);
    }
  };

  const handleDeletePo = (po: any) => {
    if (!po.id) return;
    setPoToDeleteModal(po);
    setDeleteRemarksInput('');
  };

  const confirmDeletePoWithRemarks = async () => {
    if (!poToDeleteModal?.id) return;
    const remarks = deleteRemarksInput.trim();
    if (!remarks) {
      alert('Please enter delete remarks so the team knows why this PO/PI was deleted.');
      return;
    }

    setDeletingPoId(poToDeleteModal.id);
    try {
      await deletePurchaseOrder(poToDeleteModal.id, user?.name || 'System', remarks);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] }),
        queryClient.invalidateQueries({ queryKey: ['deletedPurchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['jobcards'] }),
        queryClient.invalidateQueries({ queryKey: ['reels'] }),
      ]);
      setPoToDeleteModal(null);
      setDeleteRemarksInput('');
    } catch (err: any) {
      alert('Failed to delete PO: ' + err.message);
    } finally {
      setDeletingPoId(null);
    }
  };

  const handleExportExcel = () => {
    const exportRows = filteredOrders.map((po, idx) => ({
      'S.No': idx + 1,
      'PO Number': po.poNo,
      'PO Date': po.poDate || '',
      'Delivery Deadline': po.deliveryDate || '',
      'Delivery Status': po.alert.label,
      'Paper RM Status': po.rmStatus.label,
      'Customer': po.customerName,
      'Product Name': po.productName,
      'Artwork No': po.artworkNo || '',
      'Box Size': po.size || '',
      'Rate (₹)': po.rate || 0,
      'Order Qty': po.orderQty || 0,
      'JC Made Qty': po.jcIssuedQty || 0,
      'Bal. for JC': po.balanceForJc ?? 0,
      'Dispatched Qty': po.outQty || 0,
      'Balance Dispatch Qty': po.balance || 0,
      'Total Value (₹)': Math.round(po.totalValue || 0),
      'Pending Value (₹)': Math.round(po.pendingValue || 0),
      'Schedule Slots': Array.isArray(po.schedules) ? po.schedules.length : 0,
      'Status': po.isCompleted ? 'COMPLETED' : 'RUNNING'
    }));

    exportToExcel(exportRows, `Purchase_Orders_${new Date().toISOString().split('T')[0]}`);
  };

  // PDF Download Helper for Job Card
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const handleDownloadPDF = async () => {
    if (!printingJobCard) return;
    try {
      setIsGeneratingPdf(true);
      await downloadJobCardPDF({
        elementId: 'job-card-print-area',
        jobCardNo: printingJobCard.jobCardNo,
        customerName: printingJobCard.customerName,
      });
    } catch (err) {
      console.error('Error generating PDF:', err);
      window.print();
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Filtered KPIs for Top Summary Bar (reacts to Customer, Search & Status filters)
  const displayKpis = useMemo(() => computePOStats(filteredOrders), [filteredOrders]);
  const isPoListFiltered =
    customerFilter !== 'ALL' ||
    searchTerm.trim().length > 0 ||
    dateFilterMode !== 'ALL' ||
    statusFilter === 'OPEN' ||
    statusFilter === 'PRODUCTION' ||
    statusFilter === 'ALERTS' ||
    statusFilter === 'COMPLETED' ||
    statusFilter === 'DELETED';

  const topBarSummary = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-emerald-50/95 via-white to-indigo-50/90 border border-emerald-200/90 border-l-4 border-l-emerald-600 px-3 py-1.5 shadow-2xs">
      {/* Primary Highlight: Total Pending PO Value */}
      <div
        onClick={() => { setStatusFilter('RUNNING'); if (viewMode === 'RADAR') setViewMode('TABLE'); }}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 cursor-pointer min-w-0"
      >
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-black uppercase tracking-wider whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
            Total Pending PO Value{isPoListFiltered ? ' (Filtered)' : ''}
          </span>
          <span className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 leading-none">
            ₹{Math.round(displayKpis.pendingDispatchValue).toLocaleString('en-IN')}
          </span>
          {displayKpis.pendingDispatchValue >= 100000 && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-black shadow-2xs whitespace-nowrap">
              {formatIndianCurrencyCompact(displayKpis.pendingDispatchValue)}
            </span>
          )}
        </div>

        <div className="hidden md:flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
          <span><b className="text-slate-900">{displayKpis.running}</b> Running</span>
          <span className="text-slate-300">•</span>
          <span><b className="text-emerald-700">{displayKpis.totalPendingQty.toLocaleString('en-IN')}</b> Pending Boxes</span>
          <span className="text-slate-300 hidden xl:inline">•</span>
          <span className="hidden xl:inline">Book: <b className="text-slate-900">₹{Math.round(displayKpis.activeOrderBookValue).toLocaleString('en-IN')}</b></span>
        </div>

        {displayKpis.overdue > 0 && (
          <span
            onClick={(e) => { e.stopPropagation(); setStatusFilter('ALERTS'); if (viewMode === 'RADAR') setViewMode('TABLE'); }}
            className="px-2 py-0.5 rounded-full bg-red-100 border border-red-300 text-red-700 text-[10px] font-black hover:bg-red-200 transition-colors whitespace-nowrap"
          >
            🔴 {displayKpis.overdue} Overdue{displayKpis.dueSoon > 0 ? ` + ${displayKpis.dueSoon} Due` : ''}
          </span>
        )}
      </div>

      {/* Compact Executive KPI Chips */}
      <div className="hidden lg:flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => { setStatusFilter('RUNNING'); if (viewMode === 'RADAR') setViewMode('TABLE'); }}
          className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-200/80 text-left transition-colors flex items-center gap-1.5"
          title="Pcs pending to make Job Card"
        >
          <Sparkles className="w-3 h-3 text-indigo-500 shrink-0" />
          <span className="text-[10px] font-bold uppercase text-indigo-600">Bal. JC:</span>
          <span className="text-xs font-black text-indigo-900">{displayKpis.totalBalanceForJc.toLocaleString('en-IN')}</span>
        </button>

        <button
          type="button"
          onClick={() => setViewMode('RADAR')}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-left transition-colors flex items-center gap-1.5",
            displayKpis.makeNowBatches > 0
              ? "bg-amber-50 hover:bg-amber-100 border-amber-300"
              : "bg-white hover:bg-amber-50 border-amber-200/80"
          )}
          title="Open Production Radar (≤3d)"
        >
          <Flame className="w-3 h-3 text-amber-600 shrink-0" />
          <span className="text-[10px] font-bold uppercase text-amber-700">Make Now:</span>
          <span className="text-xs font-black text-amber-800">{displayKpis.makeNowBatches}</span>
        </button>

        <button
          type="button"
          onClick={() => { setStatusFilter('COMPLETED'); if (viewMode === 'RADAR') setViewMode('TABLE'); }}
          className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-emerald-200/80 text-left transition-colors flex items-center gap-1.5"
          title="View Completed POs"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
          <span className="text-[10px] font-bold uppercase text-emerald-700">Done:</span>
          <span className="text-xs font-black text-emerald-700">{kpis.completed}/{kpis.total}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className={cn("h-full flex flex-col overflow-hidden", viewMode === 'TABLE' && tableDensity === 'COMPACT' ? "space-y-1.5" : "space-y-2.5")}>
      {/* Portal Total Pending PO Value into Top Header Bar (fallback inline if no portal slot) */}
      {outletContext?.headerSlotEl
        ? createPortal(topBarSummary, outletContext.headerSlotEl)
        : topBarSummary}

      {/* ── Compact Toolbar: Title + View Switcher + Actions + Filters & Search ── */}
      <div className={cn("bg-card border border-border rounded-xl flex flex-col shrink-0 shadow-2xs", viewMode === 'TABLE' && tableDensity === 'COMPACT' ? "p-2 gap-1.5" : "p-2.5 gap-2")}>
        <div className={cn("flex flex-wrap items-center justify-between gap-2 border-b border-border/70", viewMode === 'TABLE' && tableDensity === 'COMPACT' ? "pb-1.5" : "pb-2")}>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-black tracking-tight text-foreground flex items-center gap-1.5">
              Purchase Orders
              <span className="text-[10px] px-2 py-0.5 font-bold rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                Active Master Data
              </span>
            </h1>

            {/* 3-Mode View Switcher */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/70 border border-border gap-0.5">
              <button
                type="button"
                onClick={() => setViewMode('GROUPED')}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-black transition-all inline-flex items-center gap-1.5',
                  viewMode === 'GROUPED'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Bulk PO Cards
              </button>

              <button
                type="button"
                onClick={() => setViewMode('RADAR')}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-black transition-all inline-flex items-center gap-1.5',
                  viewMode === 'RADAR'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-amber-800 dark:text-amber-300 hover:bg-amber-500/10'
                )}
              >
                <Flame className="w-3.5 h-3.5" />
                Production Radar
                {kpis.makeNowBatches > 0 && (
                  <span className={cn(
                    'px-1.5 py-0.2 rounded-full text-[10px] font-black',
                    viewMode === 'RADAR' ? 'bg-white text-amber-700' : 'bg-amber-600 text-white'
                  )}>
                    {kpis.makeNowBatches}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setViewMode('TABLE')}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-bold transition-all inline-flex items-center gap-1.5',
                  viewMode === 'TABLE'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <List className="w-3.5 h-3.5" />
                Flat Table
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {reorderAlertCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('/inventory?tab=REORDER_WATCH')}
                className="px-2.5 py-1.5 text-xs font-black rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-300 transition-colors flex items-center gap-1.5 shadow-2xs animate-pulse"
                title="View Paper Specs at or below Reorder Level"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{reorderAlertCount} Reorder {reorderAlertCount === 1 ? 'Alert' : 'Alerts'}</span>
              </button>
            )}

            <button
              onClick={handleExportExcel}
              className="px-3 py-1.5 text-xs font-bold rounded-lg border border-border bg-card hover:bg-muted text-foreground transition-colors flex items-center gap-1.5 shadow-2xs"
            >
              <Download className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Export Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setIsBulkDispatchOpen(true)}
              className="px-3 py-1.5 text-xs font-black rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-all shadow-sm hover:shadow-md flex items-center gap-1.5 cursor-pointer"
              title="Dispatch multiple pending PO items on one Invoice / Vehicle with single Freight & automatic FG OUT"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>Bulk Dispatch</span>
            </button>

            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-3 py-1.5 text-xs font-bold rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground transition-all shadow-sm hover:shadow-md flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ New Purchase Order</span>
            </button>

            {isOwnerSalaryAdmin(user) && (
              <button
                type="button"
                onClick={() => {
                  if (isPoAdminUnlocked) {
                    setShowSilentCloseModal(true);
                  } else {
                    setShowSilentClosePinModal(true);
                  }
                }}
                title="Owner Only: Silent Close Old POs"
                className="p-1.5 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Status Pills + Search + Customer Filter in one tight row */}
        <div className="flex flex-wrap items-center gap-2">
          {viewMode !== 'RADAR' && (
            <div className="flex items-center gap-1 overflow-x-auto">
              <button
                onClick={() => setStatusFilter('ALL')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'ALL' ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"
                )}
              >
                All ({kpis.total})
              </button>
              <button
                onClick={() => setStatusFilter('RUNNING')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'RUNNING' ? "bg-blue-600 text-white" : "bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20"
                )}
                title="Default: Sirf Open aur Production POs (Completed excluded)"
              >
                Open + Prod ({kpis.running})
              </button>
              <button
                onClick={() => setStatusFilter('OPEN')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'OPEN' ? "bg-sky-600 text-white" : "bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20"
                )}
                title="Running POs jinka abhi koi Job Card nahi bana hai"
              >
                Open ({kpis.openNoJc})
              </button>
              <button
                onClick={() => setStatusFilter('PRODUCTION')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'PRODUCTION' ? "bg-indigo-600 text-white" : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20"
                )}
                title="Running POs jinka Job Card ban gaya hai, par complete nahi huye"
              >
                Production ({kpis.inProduction})
              </button>
              <button
                onClick={() => setStatusFilter('ALERTS')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'ALERTS' ? "bg-red-600 text-white" : "bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-500/20"
                )}
              >
                Alerts ({kpis.overdue + kpis.dueSoon})
              </button>
              <button
                onClick={() => setStatusFilter('COMPLETED')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'COMPLETED' ? "bg-emerald-600 text-white" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                )}
              >
                Completed ({kpis.completed})
              </button>
              <button
                onClick={() => setStatusFilter('DELETED')}
                className={cn(
                  "px-2.5 py-1 text-xs font-bold rounded-lg transition-colors whitespace-nowrap",
                  statusFilter === 'DELETED' ? "bg-red-600 text-white" : "bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-500/20"
                )}
              >
                {statusFilter === 'DELETED' ? `Deleted (${deletedPurchaseOrders.length})` : 'Deleted'}
              </button>
            </div>
          )}

          <div className="relative flex-1 min-w-[140px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search PO, Customer, Item..."
              className="w-full pl-8 pr-7 py-1 text-xs bg-background border border-input rounded-lg text-foreground focus:ring-1 focus:ring-primary shadow-2xs"
            />
            {searchTerm && (
              <button onClick={() => setSearchTerm('')} className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground text-xs">
                ✕
              </button>
            )}
          </div>

          <select
            value={customerFilter}
            onChange={e => setCustomerFilter(e.target.value)}
            className="px-2 py-1 text-xs bg-background border border-input rounded-lg text-foreground focus:ring-1 focus:ring-primary max-w-[160px] font-medium"
          >
            <option value="ALL">All Customers</option>
            {activeCustomers.map((c: any) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          {/* Inline Date Filter: All | Month | Range (zero extra vertical space) */}
          <div className="inline-flex items-center gap-1 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/70 border border-border text-[11px]">
              {(['ALL', 'MONTH', 'RANGE'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setDateFilterMode(m);
                    if (m === 'MONTH' && !selectedPoMonth && availablePoMonths.length > 0) {
                      setSelectedPoMonth(availablePoMonths[0].ym);
                    }
                  }}
                  className={cn(
                    'px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer whitespace-nowrap',
                    dateFilterMode === m
                      ? 'bg-foreground text-background shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {m === 'ALL' ? 'All Dates' : m === 'MONTH' ? 'Month' : 'Range'}
                </button>
              ))}
            </div>

            {dateFilterMode === 'MONTH' && (
              <select
                value={selectedPoMonth}
                onChange={(e) => setSelectedPoMonth(e.target.value)}
                className="px-2 py-1 text-xs bg-background border border-input rounded-lg font-bold text-foreground"
              >
                <option value="">All Months</option>
                {availablePoMonths.map((m) => (
                  <option key={m.ym} value={m.ym}>
                    {m.label} ({m.count})
                  </option>
                ))}
              </select>
            )}

            {dateFilterMode === 'RANGE' && (
              <div className="inline-flex items-center gap-1 bg-background px-1.5 py-0.5 rounded-lg border border-input text-[11px]">
                <input
                  type="date"
                  value={poDateFrom}
                  onChange={(e) => setPoDateFrom(e.target.value)}
                  className="bg-transparent font-semibold text-foreground focus:outline-none w-[108px]"
                  title="From PO Date"
                />
                <span className="text-muted-foreground">–</span>
                <input
                  type="date"
                  value={poDateTo}
                  onChange={(e) => setPoDateTo(e.target.value)}
                  className="bg-transparent font-semibold text-foreground focus:outline-none w-[108px]"
                  title="To PO Date"
                />
              </div>
            )}
          </div>

          {viewMode === 'TABLE' && (
            <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/70 border border-border text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => setTableDensity('COMPACT')}
                className={cn(
                  'px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer whitespace-nowrap',
                  tableDensity === 'COMPACT'
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                title="Single-line Excel view (20+ POs on one screen)"
              >
                Compact (20+)
              </button>
              <button
                type="button"
                onClick={() => setTableDensity('DETAILED')}
                className={cn(
                  'px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer whitespace-nowrap',
                  tableDensity === 'DETAILED'
                    ? 'bg-foreground text-background shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                title="Multi-line detailed table view"
              >
                Detailed
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Main Content Area: Bulk PO Cards / Production Radar / Flat Table ── */}
      <div className="flex-1 bg-card border border-border rounded-xl shadow-2xs overflow-hidden flex flex-col min-h-0">
        {viewMode === 'RADAR' ? (
          <ProductionRadarTab
            enrichedOrders={enrichedOrders.filter((po) => {
              if (!matchesPoDateFilter(po)) return false;
              if (customerFilter !== 'ALL') {
                const match =
                  po.customerId === customerFilter ||
                  (po.customerName || '').toLowerCase() === customerFilter.toLowerCase();
                if (!match) return false;
              }
              if (searchTerm.trim()) {
                const q = searchTerm.trim().toLowerCase();
                return (
                  (po.poNo || '').toLowerCase().includes(q) ||
                  (po.customerName || '').toLowerCase().includes(q) ||
                  (po.productName || '').toLowerCase().includes(q)
                );
              }
              return true;
            })}
            reels={reels}
            onCreatePartJC={(po, schedule) => setJobCardLaunchContext({ po, schedule: schedule || null })}
            onOpenRM={(po) => setSelectedPoForRM(po as any)}
            onOpenSchedule={(po) => setSelectedPoForSchedule(po)}
          />
        ) : viewMode === 'GROUPED' && statusFilter !== 'DELETED' ? (
          isLoading ? (
            <div className="py-12 text-center text-muted-foreground text-sm">Loading Purchase Orders...</div>
          ) : (
            <BulkPOGroupedView
              items={filteredOrders as EnrichedPOItem[]}
              onOpenSchedule={(po) => setSelectedPoForSchedule(po)}
              onCreatePartJC={(po, schedule) => setJobCardLaunchContext({ po, schedule: schedule || null })}
              onOpenRM={(po) => setSelectedPoForRM(po as any)}
              onPrintJC={(jc) => setPrintingJobCard(jc)}
              onOpenDetails={(po) => setHistoryModalState({ po, initialFilterType: 'ALL' })}
              onOpenDispatchHistory={(po) => setHistoryModalState({ po, initialFilterType: 'OUT' })}
              onSecretDoubleClickPo={(po) => {
                if (!isOwnerSalaryAdmin(user) || po.isDeleted) return;
                if (isPoAdminUnlocked) {
                  setEditingPo(po);
                } else {
                  setPendingAdminPo(po);
                }
              }}
            />
          )
        ) : tableDensity === 'COMPACT' ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-secondary/70 text-muted-foreground uppercase font-bold text-[10px] tracking-wider sticky top-0 z-10 border-b border-border backdrop-blur-sm whitespace-nowrap">
              <tr>
                <th className="px-2 py-1.5 text-center w-8">#</th>
                <th className="px-2 py-1.5 w-[108px]">PO / PI No</th>
                <th className="px-2 py-1.5 w-[96px]">Stage</th>
                <th className="px-2 py-1.5 w-[125px]">Customer</th>
                <th className="px-2 py-1.5 min-w-[180px]">Item Name (Click Details)</th>
                <th className="px-2 py-1.5 text-center w-[68px]">RM</th>
                <th className="px-2 py-1.5 text-right w-[74px]">Order</th>
                <th className="px-2 py-1.5 text-right w-[82px]">PO Bal</th>
                <th className="px-2 py-1.5 text-right w-[90px]">Bal JC</th>
                <th className="px-2 py-1.5 text-center w-[56px]">Del.</th>
                <th className="px-2 py-1.5 text-right w-[170px]">JCs &amp; Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {isLoading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-muted-foreground text-sm">
                    Loading Purchase Orders...
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-16 text-center text-muted-foreground">
                    <FileText className="w-10 h-10 mx-auto text-muted mb-2 opacity-50" />
                    <p className="font-semibold text-sm">No Purchase Orders found.</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Click &quot;+ New Purchase Order&quot; to enter a PO.</p>
                  </td>
                </tr>
              ) : (
                filteredOrders.map((po, index) => {
                  const activeRm = po.batchRmStatus || po.rmStatus;
                  const jcList = Array.isArray(po.jobCards) ? po.jobCards : [];
                  const isOverdue = Boolean(po.alert?.isOverdue && !po.isCompleted);
                  const isDueSoon = Boolean(po.alert?.isDueSoon && !po.isCompleted);

                  return (
                    <tr
                      key={po.id || index}
                      className={cn(
                        "hover:bg-muted/40 transition-colors whitespace-nowrap h-[31px]",
                        isOverdue && "bg-red-500/[0.04]",
                        isDueSoon && "bg-amber-500/[0.04]"
                      )}
                    >
                      {/* # */}
                      <td className="px-2 py-1 text-center text-[10px] font-bold text-muted-foreground">
                        {index + 1}
                      </td>

                      {/* PO / PI No (double-click Owner PIN) */}
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          <span
                            onDoubleClick={() => {
                              if (!isOwnerSalaryAdmin(user) || po.isDeleted) return;
                              if (isPoAdminUnlocked) setEditingPo(po);
                              else setPendingAdminPo(po);
                            }}
                            className="font-bold text-foreground truncate max-w-[82px] select-none"
                            title={`PO: ${po.poNo} • Date: ${po.poDate || '-'}${isOwnerSalaryAdmin(user) ? ' (Double-click for Admin Edit)' : ''}`}
                          >
                            {po.poNo}
                          </span>
                          {(po.orderRefType === 'PI' || (po.poNo || '').toUpperCase().startsWith('PI-')) && (
                            <span className="px-1 py-0 text-[9px] font-black rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                              PI
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Stage + Alert compact */}
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          {po.isDeleted ? (
                            <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-red-500/15 text-red-700 dark:text-red-300">
                              DELETED
                            </span>
                          ) : po.isCompleted ? (
                            <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              DONE
                            </span>
                          ) : jcList.length > 0 ? (
                            <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                              PROD
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-sky-500/15 text-sky-700 dark:text-sky-300">
                              OPEN
                            </span>
                          )}
                          {!po.isDeleted && !po.isCompleted && isOverdue && (
                            <span
                              className="text-[10px] font-black text-red-600"
                              title={po.alert.label}
                            >
                              🔴{Math.abs(po.alert.daysDiff)}d
                            </span>
                          )}
                          {!po.isDeleted && !po.isCompleted && isDueSoon && (
                            <span
                              className="text-[10px] font-black text-amber-600"
                              title={po.alert.label}
                            >
                              🟡{po.alert.daysDiff === 0 ? '0d' : `${po.alert.daysDiff}d`}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Customer */}
                      <td className="px-2 py-1">
                        <span
                          className="font-semibold text-foreground truncate max-w-[120px] block uppercase text-[11px]"
                          title={`${po.customerName}${po.consignee ? ` (${po.consignee})` : ''}`}
                        >
                          {po.customerName}
                        </span>
                      </td>

                      {/* Item Name (Clickable -> Full Details) */}
                      <td className="px-2 py-1 max-w-[240px]">
                        <button
                          type="button"
                          onClick={() => !po.isDeleted && setHistoryModalState({ po, initialFilterType: 'ALL' })}
                          disabled={Boolean(po.isDeleted)}
                          className={cn(
                            "text-left font-bold text-foreground truncate max-w-[235px] block text-[11px]",
                            !po.isDeleted && "hover:text-primary hover:underline cursor-pointer"
                          )}
                          title={`${po.productName}${po.size ? ` • ${po.size}` : ''}${po.artworkNo ? ` • Art: ${po.artworkNo}` : ''} — Click for full PO details`}
                        >
                          {po.productName}
                        </button>
                      </td>

                      {/* RM Stock (Clickable pill) */}
                      <td className="px-2 py-1 text-center">
                        {po.isDeleted ? (
                          <span className="text-[10px] text-muted-foreground">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedPoForRM(po)}
                            className={cn(
                              "px-1.5 py-0.5 text-[10px] font-bold rounded border cursor-pointer hover:opacity-80 transition-opacity",
                              activeRm?.isGreen
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                : "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30"
                            )}
                            title={`${activeRm?.label || 'RM Status'} — Click to view paper stock`}
                          >
                            {activeRm?.isGreen ? '🟢 OK' : '🔴 Short'}
                          </button>
                        )}
                      </td>

                      {/* Order Qty */}
                      <td
                        className="px-2 py-1 text-right font-bold text-foreground"
                        title={`Order: ${(po.orderQty || 0).toLocaleString('en-IN')} pcs • Rate: ₹${(po.rate || 0).toFixed(2)} • Total: ₹${Math.round(po.totalValue).toLocaleString('en-IN')}`}
                      >
                        {(po.orderQty || 0).toLocaleString('en-IN')}
                      </td>

                      {/* PO Balance (Order - Dispatch) — Clickable for Invoice-wise Dispatch History */}
                      <td className="px-2 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => !po.isDeleted && setHistoryModalState({ po, initialFilterType: 'OUT' })}
                          disabled={Boolean(po.isDeleted)}
                          className={cn(
                            "font-black text-right ml-auto block",
                            po.balance > 0 ? "text-amber-600" : "text-emerald-600",
                            !po.isDeleted && "hover:underline cursor-pointer"
                          )}
                          title={
                            po.isDeleted
                              ? 'Deleted PO'
                              : `PO Bal: ${(po.balance || 0).toLocaleString('en-IN')} | Dispatched: ${(po.outQty || 0).toLocaleString('en-IN')} | Pending Val: ₹${Math.round(po.pendingValue || 0).toLocaleString('en-IN')} — Click for Invoice-wise Dispatch History`
                          }
                        >
                          {(po.balance || 0).toLocaleString('en-IN')}
                        </button>
                      </td>

                      {/* Bal JC (PO Qty - Issued JC Qty) */}
                      <td
                        className="px-2 py-1 text-right"
                        title={
                          po.isDeleted
                            ? ''
                            : `Balance for JC: ${(po.balanceForJc ?? 0).toLocaleString('en-IN')} | Already JC Made: ${(po.jcIssuedQty || 0).toLocaleString('en-IN')}`
                        }
                      >
                        {po.isDeleted ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <span
                            className={cn(
                              "font-black",
                              (po.balanceForJc ?? 0) > 0 ? "text-indigo-700 dark:text-indigo-300" : "text-emerald-600"
                            )}
                          >
                            {(po.balanceForJc ?? 0) === 0 && (po.jcIssuedQty || 0) > 0
                              ? '0 ✓'
                              : (po.balanceForJc ?? 0).toLocaleString('en-IN')}
                          </span>
                        )}
                      </td>

                      {/* Del Date */}
                      <td
                        className="px-2 py-1 text-center text-[11px] font-semibold text-muted-foreground"
                        title={`PO Date: ${po.poDate || '-'} | Delivery: ${po.deliveryDate || '-'}`}
                      >
                        {formatShortDDMM(po.deliveryDate)}
                      </td>

                      {/* JCs & Actions (Strictly 1 single line even for 10 JCs!) */}
                      <td className="px-2 py-1 text-right">
                        {po.isDeleted ? (
                          <span className="text-[10px] font-bold text-red-600">Deleted</span>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1 flex-nowrap">
                            {jcList.length === 1 && (
                              <button
                                type="button"
                                onClick={() => setPrintingJobCard(jcList[0])}
                                className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-0.5 cursor-pointer"
                                title={`JC #${jcList[0].jobCardNo} (${Number(jcList[0].orderQty || 0).toLocaleString('en-IN')} pcs) — Click to View/Print`}
                              >
                                <Printer className="w-2.5 h-2.5" />
                                <span>#{jcList[0].jobCardNo}</span>
                              </button>
                            )}
                            {jcList.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setJcListPo(po)}
                                className="px-1.5 py-0.5 text-[10px] font-black rounded bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1 cursor-pointer"
                                title={`${jcList.length} Job Cards (${(po.jcIssuedQty || 0).toLocaleString('en-IN')} pcs) — Click to view & print all`}
                              >
                                <Printer className="w-2.5 h-2.5" />
                                <span>{jcList.length} JCs ▾</span>
                              </button>
                            )}
                            {!po.isCompleted && (po.balanceForJc ?? po.balance) > 0 && (
                              <button
                                type="button"
                                onClick={() => setJobCardLaunchContext({ po, schedule: po.nextPendingSchedule || null })}
                                className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-primary hover:bg-primary/90 text-primary-foreground inline-flex items-center gap-0.5 cursor-pointer"
                                title={`Create Job Card (Bal: ${(po.balanceForJc ?? po.balance).toLocaleString('en-IN')} pcs)`}
                              >
                                <Sparkles className="w-2.5 h-2.5" />
                                <span>+JC</span>
                              </button>
                            )}
                            {!po.isCompleted && (
                              <button
                                type="button"
                                onClick={() => setSelectedPoForSchedule(po)}
                                className="px-1 py-0.5 text-[10px] font-bold rounded border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 inline-flex items-center gap-0.5 cursor-pointer"
                                title="Delivery Schedule"
                              >
                                <Calendar className="w-2.5 h-2.5" />
                                {po.schedules?.length > 0 && <span>{po.schedules.length}</span>}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setHistoryModalState({ po, initialFilterType: 'ALL' })}
                              className="p-1 rounded border border-border bg-background hover:bg-muted text-foreground cursor-pointer"
                              title="Full PO Details & History"
                            >
                              <Eye className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] tracking-wider sticky top-0 z-10 border-b border-border backdrop-blur-sm">
              <tr>
                <th className="px-3 py-2.5 w-[12%]">1. PI / PO No</th>
                <th className="px-3 py-2.5 w-[27%]">2. Customer &amp; Item (RM Status)</th>
                <th className="px-3 py-2.5 text-right w-[15%]">3. Order Qty &amp; Value</th>
                <th className="px-3 py-2.5 text-right w-[12%]">4. PO Balance</th>
                <th className="px-3 py-2.5 text-right w-[12%]">5. Balance JC</th>
                <th className="px-3 py-2.5 w-[9%]">6. Delivery Date</th>
                <th className="px-3 py-2.5 text-center w-[13%]">7. Quick Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground text-sm">
                    Loading Purchase Orders...
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-muted-foreground">
                    <FileText className="w-10 h-10 mx-auto text-muted mb-2 opacity-50" />
                    <p className="font-semibold text-sm">No Purchase Orders found.</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Click &quot;+ New Purchase Order&quot; to enter a PO.</p>
                  </td>
                </tr>
              ) : (
                filteredOrders.map((po, index) => {
                  const activeRm = po.batchRmStatus || po.rmStatus;

                  return (
                    <tr
                      key={po.id || index}
                      className={cn(
                        "hover:bg-muted/30 transition-colors align-top",
                        po.alert.isOverdue && !po.isCompleted && "bg-red-500/[0.03]",
                        po.alert.isDueSoon && !po.isCompleted && "bg-amber-500/[0.03]"
                      )}
                    >
                      {/* 1. PI / PO No + Alert */}
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold text-muted-foreground">#{index + 1}</span>
                          <span
                            onDoubleClick={() => {
                              if (!isOwnerSalaryAdmin(user) || po.isDeleted) return;
                              if (isPoAdminUnlocked) {
                                setEditingPo(po);
                              } else {
                                setPendingAdminPo(po);
                              }
                            }}
                            className="font-bold text-foreground text-sm select-none"
                          >
                            {po.poNo}
                          </span>
                          {(po.orderRefType === 'PI' || (po.poNo || '').toUpperCase().startsWith('PI-')) && (
                            <span className="px-1.5 py-0 text-[10px] font-black rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20">
                              PI
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground block mt-0.5">{po.poDate || '-'}</span>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span
                            className={cn(
                              "px-2 py-0.5 text-[10px] rounded-full border inline-flex items-center gap-1 w-fit",
                              po.alert.badgeClass
                            )}
                          >
                            {po.alert.label}
                          </span>
                          {!po.isDeleted && !po.isCompleted && (
                            (po.jobCards?.length || 0) > 0 ? (
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                                PRODUCTION
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                                OPEN
                              </span>
                            )
                          )}
                        </div>
                      </td>

                      {/* 2. Customer Name + Item Name underneath + Paper RM Status */}
                      <td className="px-3 py-2.5">
                        <div className="font-black text-foreground text-xs uppercase tracking-wide flex items-center gap-2 flex-wrap">
                          <span>{po.customerName}</span>
                          {po.consignee && (
                            <span className="text-[10px] font-normal normal-case text-muted-foreground">
                              ({po.consignee})
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => !po.isDeleted && setHistoryModalState({ po, initialFilterType: 'ALL' })}
                          disabled={Boolean(po.isDeleted)}
                          className={cn(
                            "text-left font-bold text-foreground text-sm mt-0.5 leading-snug block",
                            !po.isDeleted && "hover:text-primary hover:underline cursor-pointer"
                          )}
                          title={po.isDeleted ? po.productName : `${po.productName} — Click to view PO details & history`}
                        >
                          {po.productName}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          {po.artworkNo && <span className="font-mono bg-muted/60 px-1 rounded">Art: {po.artworkNo}</span>}
                          {po.size && <span>{po.size}</span>}
                          {po.isDeleted ? (
                            <span className="px-2 py-0.5 rounded bg-red-500/10 text-red-700 border border-red-500/20 font-semibold">
                              {po.deleteRemarks || 'Deleted'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelectedPoForRM(po)}
                              className={cn(
                                "px-2 py-0.5 text-[10px] rounded-md border transition-all inline-flex items-center gap-1 hover:scale-105 cursor-pointer",
                                activeRm.badgeClass
                              )}
                              title="Click to view live paper stock, choose alternate deckle, or record RM purchase order"
                            >
                              <Layers className="w-3 h-3 shrink-0" />
                              <span>{activeRm.label}</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 3. Order Qty & Value + Dispatch Progress */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span className="font-black text-foreground text-sm block">
                          {(po.orderQty || 0).toLocaleString('en-IN')}
                        </span>
                        <span className="text-[11px] text-muted-foreground block">
                          ₹{(po.rate || 0).toFixed(2)} • <b className="text-foreground">₹{Math.round(po.totalValue).toLocaleString('en-IN')}</b>
                        </span>
                        <div className="w-28 ml-auto mt-1 space-y-0.5">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span className="text-emerald-600">Sent: {(po.outQty || 0).toLocaleString('en-IN')}</span>
                            <span className="text-muted-foreground">{po.progressPercent}%</span>
                          </div>
                          <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full transition-all",
                                po.progressPercent === 100 ? "bg-emerald-500" : "bg-primary"
                              )}
                              style={{ width: `${po.progressPercent}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* 4. PO Balance Qty (Order - Dispatch) — Clickable for Invoice-wise Dispatch Details */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => !po.isDeleted && setHistoryModalState({ po, initialFilterType: 'OUT' })}
                          disabled={Boolean(po.isDeleted)}
                          className={cn(
                            "ml-auto text-right block group",
                            !po.isDeleted && "cursor-pointer"
                          )}
                          title={po.isDeleted ? 'Deleted PO' : 'Click to view kab-kab aur kis Invoice No se kitna material dispatch hua'}
                        >
                          <span className={cn(
                            "font-black text-sm block",
                            po.balance > 0 ? "text-amber-600" : "text-emerald-600",
                            !po.isDeleted && "group-hover:underline"
                          )}>
                            {(po.balance || 0).toLocaleString('en-IN')}
                          </span>
                          <span className="text-[11px] text-muted-foreground font-semibold block mt-0.5">
                            {po.balance > 0
                              ? `₹${Math.round(po.pendingValue || 0).toLocaleString('en-IN')}`
                              : 'Dispatched ✓'}
                          </span>
                          {!po.isDeleted && (
                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 group-hover:underline inline-flex items-center gap-0.5 mt-0.5">
                              <Eye className="w-2.5 h-2.5" />
                              {(po.outQty || 0) > 0 ? 'Dispatch History' : 'View Dispatch'}
                            </span>
                          )}
                        </button>
                      </td>

                      {/* 5. Balance JC Qty (PO Qty - Issued Job Card Qty) */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {po.isDeleted ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <>
                            <span className={cn(
                              "font-black text-sm block",
                              (po.balanceForJc ?? 0) > 0 ? "text-indigo-700 dark:text-indigo-300" : "text-emerald-600"
                            )}>
                              {(po.balanceForJc ?? 0).toLocaleString('en-IN')}
                            </span>
                            <span className="text-[11px] text-muted-foreground font-semibold block mt-0.5">
                              JC Made: {(po.jcIssuedQty || 0).toLocaleString('en-IN')}
                            </span>
                            {po.isCompleted ? (
                              <span className="text-[10px] font-bold text-emerald-600 block">Closed ✓</span>
                            ) : (po.balanceForJc ?? 0) === 0 ? (
                              <span className="text-[10px] font-bold text-emerald-600 block">100% JC ✓</span>
                            ) : (
                              <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 block">
                                {po.jcProgressPercent}% JC
                              </span>
                            )}
                          </>
                        )}
                      </td>

                      {/* 6. Delivery Date */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-semibold text-foreground block text-xs">
                          {po.deliveryDate || '-'}
                        </span>
                      </td>

                      {/* 6. Quick Actions (Job Card & Schedule — Dispatch is now via top Bulk Dispatch!) */}
                      <td className="px-3 py-2.5 text-center">
                        {po.isDeleted ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/20 text-[11px] font-bold">
                            <Lock className="w-3 h-3" />
                            Deleted
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-center">
                            {Array.isArray(po.jobCards) && po.jobCards.map((jc: any) => (
                              <button
                                key={jc.id}
                                onClick={() => setPrintingJobCard(jc)}
                                className="px-2 py-1 text-[11px] font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs transition-all inline-flex items-center gap-1 hover:scale-105 cursor-pointer"
                                title={`Job Card #${jc.jobCardNo} (${Number(jc.orderQty || 0).toLocaleString('en-IN')} pcs). Click to View / Print / PDF.`}
                              >
                                <Printer className="w-3 h-3" />
                                <span>#{jc.jobCardNo}</span>
                              </button>
                            ))}

                            {!po.isCompleted && (po.balanceForJc ?? po.balance) > 0 && (
                              <button
                                onClick={() => setJobCardLaunchContext({ po, schedule: po.nextPendingSchedule || null })}
                                className="px-2.5 py-1 text-xs font-bold rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground shadow-2xs transition-all inline-flex items-center gap-1 hover:scale-105 cursor-pointer"
                                title={`Generate Part Job Card (Bal. for JC: ${(po.balanceForJc ?? po.balance).toLocaleString('en-IN')} pcs)`}
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>{po.jobCards?.length > 0 ? '+ Part JC' : '+ Job Card'}</span>
                              </button>
                            )}

                            {!po.isCompleted && (
                              <button
                                onClick={() => setSelectedPoForSchedule(po)}
                                className="px-2 py-1 text-xs font-bold rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 transition-colors inline-flex items-center gap-1 cursor-pointer"
                                title="Manage Part-by-Part Delivery Schedule"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                                <span>{po.schedules?.length > 0 ? `${po.schedules.length}` : ''}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setHistoryModalState({ po, initialFilterType: 'ALL' })}
                              className="px-2 py-1 text-xs font-bold rounded-lg border border-border bg-background hover:bg-muted text-foreground transition-colors inline-flex items-center gap-1 cursor-pointer"
                              title="View PO details, rates & transaction history"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Details</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Footer info bar */}
        <div className="px-4 py-2 border-t border-border bg-secondary/30 flex items-center justify-between text-xs text-muted-foreground shrink-0">
          <div>
            Showing <b className="text-foreground">{filteredOrders.length}</b> of <b className="text-foreground">{enrichedOrders.length}</b> orders
          </div>
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span> Paper Ready (Job Card Unlocked)
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-500"></span> Paper Short (Job Card Locked)
            </span>
          </div>
        </div>
      </div>

      {/* ── Modals ── */}

      {/* Add New PO Modal */}
      {isAddModalOpen && (
        <AddPOModal
          onClose={() => setIsAddModalOpen(false)}
          onSuccess={() => {
            setIsAddModalOpen(false);
            queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
          }}
        />
      )}

      {/* Hidden Owner PIN Gate for Secret PO Edit / Close / Delete (RAJIV PAL only) */}
      {isOwnerSalaryAdmin(user) && pendingAdminPo && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md">
            <SalaryVaultPinGate
              compactTitle={`Unlock PO #${pendingAdminPo.poNo} Admin Controls`}
              onUnlocked={() => {
                setIsPoAdminUnlocked(true);
                setEditingPo(pendingAdminPo);
                setPendingAdminPo(null);
              }}
              onCancel={() => setPendingAdminPo(null)}
            />
          </div>
        </div>
      )}

      {/* Owner PIN Gate for Silent Close Old POs */}
      {isOwnerSalaryAdmin(user) && showSilentClosePinModal && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md">
            <SalaryVaultPinGate
              compactTitle="Unlock Silent Close Old POs"
              onUnlocked={() => {
                setIsPoAdminUnlocked(true);
                setShowSilentClosePinModal(false);
                setShowSilentCloseModal(true);
              }}
              onCancel={() => setShowSilentClosePinModal(false)}
            />
          </div>
        </div>
      )}

      {/* Silent Close Old POs Modal (Owner Only) */}
      {isOwnerSalaryAdmin(user) && isPoAdminUnlocked && showSilentCloseModal && (
        <SilentClosePOsModal
          purchaseOrders={purchaseOrders}
          onClose={() => setShowSilentCloseModal(false)}
        />
      )}

      {/* Edit PO Modal (Owner PIN-Protected) */}
      {isOwnerSalaryAdmin(user) && isPoAdminUnlocked && editingPo && (
        <EditPOModal
          po={editingPo}
          onClose={() => setEditingPo(null)}
          onClosePo={() => {
            const target = editingPo;
            setEditingPo(null);
            handleClosePo(target as any);
          }}
          onDeletePo={() => {
            const target = editingPo;
            setEditingPo(null);
            handleDeletePo(target);
          }}
          onSuccess={() => {
            setEditingPo(null);
            queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
            queryClient.invalidateQueries({ queryKey: ['deletedPurchaseOrders'] });
            queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] });
            queryClient.invalidateQueries({ queryKey: ['jobcards'] });
            queryClient.invalidateQueries({ queryKey: ['job-costing'] });
            queryClient.invalidateQueries({ queryKey: ['reels'] });
          }}
        />
      )}

      {/* Bulk PO Dispatch Modal (Single Invoice + Vehicle + Freight + FG Auto-OUT) */}
      {isBulkDispatchOpen && (
        <BulkPODispatchModal
          purchaseOrders={purchaseOrders}
          initialCustomerName={
            customerFilter !== 'ALL'
              ? (activeCustomers.find((c: any) => c.id === customerFilter)?.name || '')
              : ''
          }
          onClose={() => setIsBulkDispatchOpen(false)}
          onSuccess={() => {
            setIsBulkDispatchOpen(false);
          }}
        />
      )}

      {/* Paper RM Status & Resolution Modal (Option A, B, C) */}
      {selectedPoForRM && (
        <RMStatusModal
          po={selectedPoForRM}
          onClose={() => setSelectedPoForRM(null)}
          onSuccess={() => {
            setSelectedPoForRM(null);
            queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
          }}
        />
      )}

      {/* Delete PO/PI Remarks Modal */}
      {poToDeleteModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/10 text-red-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-foreground">
                  Delete {poToDeleteModal.orderRefType === 'PI' || (poToDeleteModal.poNo || '').toUpperCase().startsWith('PI-') ? 'PI' : 'PO'} #{poToDeleteModal.poNo}?
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  This record will move to the <b>Deleted</b> tab with your remarks, and its number will never be reused.
                  {poToDeleteModal.jobCard && (
                    <span className="block text-red-600 dark:text-red-400 font-semibold mt-1">
                      Linked Job Card #{poToDeleteModal.jobCard.jobCardNo} will also be deleted from Job Cards &amp; Job Costing (P/L) and its reserved reels will be unreserved.
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-foreground mb-1.5">
                Delete Remarks <span className="text-red-500">*</span>
              </label>
              <textarea
                rows={3}
                value={deleteRemarksInput}
                onChange={(e) => setDeleteRemarksInput(e.target.value)}
                placeholder="Reason for deleting (e.g., Customer cancelled order, wrong rate entered)..."
                className="w-full px-3 py-2 text-sm bg-background border border-input rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/40"
                autoFocus
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => { setPoToDeleteModal(null); setDeleteRemarksInput(''); }}
                disabled={deletingPoId === poToDeleteModal.id}
                className="px-4 py-2 text-xs font-semibold border border-border rounded-lg hover:bg-muted transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeletePoWithRemarks}
                disabled={deletingPoId === poToDeleteModal.id}
                className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-lg shadow transition-colors disabled:opacity-50"
              >
                {deletingPoId === poToDeleteModal.id ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Part-by-Part Delivery Schedule Manager Modal */}
      {selectedPoForSchedule && (
        <ManageScheduleModal
          po={selectedPoForSchedule as any}
          existingSchedules={selectedPoForSchedule.schedules || []}
          onClose={() => setSelectedPoForSchedule(null)}
          onSuccess={() => {
            setSelectedPoForSchedule(null);
            queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] });
          }}
        />
      )}

      {/* 1-Click Part / Full Job Card Modal */}
      {jobCardLaunchContext && (
        <JobCardModal
          initialPo={jobCardLaunchContext.po}
          initialQtyOverride={
            jobCardLaunchContext.schedule
              ? jobCardLaunchContext.schedule.scheduledQty
              : jobCardLaunchContext.po.balanceForJc > 0
              ? jobCardLaunchContext.po.balanceForJc
              : jobCardLaunchContext.po.orderQty
          }
          initialTargetDate={
            jobCardLaunchContext.schedule
              ? subtractDaysIso(jobCardLaunchContext.schedule.dispatchDate, 2)
              : undefined
          }
          poBalanceForJc={jobCardLaunchContext.po.balanceForJc}
          poAlreadyJcQty={jobCardLaunchContext.po.jcIssuedQty}
          scheduleSlot={jobCardLaunchContext.schedule || null}
          onClose={() => setJobCardLaunchContext(null)}
          onSuccess={(createdJobCard?: any) => {
            setJobCardLaunchContext(null);
            queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
            queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] });
            queryClient.invalidateQueries({ queryKey: ['jobcards'] });
            queryClient.invalidateQueries({ queryKey: ['reels'] });

            // Single-Pass Flow: Reel allocation already completed inside JobCardModal Step 2 -> go straight to Print / PDF preview
            if (createdJobCard) {
              setPrintingJobCard(createdJobCard);
            }
          }}
        />
      )}

      {/* Step 4: Direct Paper Reel Allocation Wizard */}
      {allocatingJobCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6 overflow-auto animate-fade-in">
          <ReelAllocationWizard
            jobCard={allocatingJobCard}
            isAdmin={hasRole('ADMIN')}
            onBack={() => {
              setPrintingJobCard(allocatingJobCard);
              setAllocatingJobCard(null);
            }}
            onConfirm={async (layers, isPendingApproval, approvalReason) => {
              try {
                const payload: any = {
                  productSnapshot: {
                    ...allocatingJobCard.productSnapshot,
                    layers
                  },
                  reelAllocationSkipped: false
                };

                if (isPendingApproval) {
                  payload.status = 'PENDING APPROVAL';
                  payload.approvalStatus = 'PENDING';
                  payload.approvalReason = approvalReason;
                  payload.approvalRequestedBy = user?.name;
                  payload.approvalRequestedAt = new Date().toISOString();
                }

                await executeJobCardTransaction(allocatingJobCard.id, payload, allocatingJobCard, user?.name);
                const updatedJC = { ...allocatingJobCard, ...payload };
                setAllocatingJobCard(null);
                setPrintingJobCard(updatedJC);
                queryClient.invalidateQueries({ queryKey: ['jobcards'] });
                queryClient.invalidateQueries({ queryKey: ['reels'] });
              } catch (err: any) {
                alert('Failed to save allocation: ' + err.message);
              }
            }}
            onSkip={async () => {
              try {
                await updateJobCard(allocatingJobCard.id, {
                  reelAllocationSkipped: true
                }, user?.name || 'System');
                const updatedJC = { ...allocatingJobCard, reelAllocationSkipped: true };
                setAllocatingJobCard(null);
                setPrintingJobCard(updatedJC);
                queryClient.invalidateQueries({ queryKey: ['jobcards'] });
              } catch (err: any) {
                alert('Failed to skip allocation: ' + err.message);
              }
            }}
          />
        </div>
      )}

      {/* Step 4: Printable / PDF Job Card Overlay */}
      {printingJobCard && (
        <div className="fixed inset-0 z-[200] bg-slate-900/90 backdrop-blur-md flex flex-col p-4 sm:p-6 overflow-hidden animate-fade-in print:static print:bg-white print:p-0 print:m-0 print:overflow-visible print:block print:h-auto">
          <div className="flex items-center justify-between pb-4 border-b border-white/10 shrink-0 no-print">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Printer className="w-5 h-5 text-primary" />
                Job Card #{printingJobCard.jobCardNo || ''} Preview
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Customer: {printingJobCard.customerName} • Product: {printingJobCard.productName} ({printingJobCard.orderQty} Boxes)
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={handleDownloadPDF}
                disabled={isGeneratingPdf}
                className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-all disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                {isGeneratingPdf ? 'Generating PDF...' : 'Download PDF'}
              </button>
              <button
                onClick={() => window.print()}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-all"
              >
                <Printer className="w-4 h-4" />
                Print Job Card
              </button>
              <button
                onClick={() => setPrintingJobCard(null)}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-xl text-xs font-bold transition-all"
              >
                Close Preview
              </button>
            </div>
          </div>

          <div className="flex-1 p-6 overflow-y-auto flex justify-center pb-16 no-print-bg print:p-0 print:m-0 print:overflow-visible print:block print:h-auto">
            <div className="bg-white text-black shadow-2xl rounded-lg overflow-hidden max-w-[210mm] w-full p-4 print:shadow-none print:m-0 print:p-0 print:max-w-full print:overflow-visible print:rounded-none">
              <PrintableJobCard jobCard={printingJobCard} />
            </div>
          </div>
        </div>
      )}

      {/* Linked Job Cards Multi-JC Modal (keeps Compact table rows strictly 1 line) */}
      {jcListPo && (
        <div className="fixed inset-0 z-[150] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card w-full max-w-2xl rounded-2xl border border-border shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-3.5 border-b border-border bg-secondary/40 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-foreground flex items-center gap-2">
                  <Printer className="w-4 h-4 text-indigo-600" />
                  Job Cards for PO #{jcListPo.poNo}
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/15 text-indigo-700">
                    {jcListPo.jobCards.length} JCs
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {jcListPo.customerName} • {jcListPo.productName} • PO Qty: <b>{(jcListPo.orderQty || 0).toLocaleString('en-IN')}</b> • JC Made: <b>{(jcListPo.jcIssuedQty || 0).toLocaleString('en-IN')}</b> • Bal JC: <b>{(jcListPo.balanceForJc || 0).toLocaleString('en-IN')}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJcListPo(null)}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1">
              <div className="border border-border rounded-xl overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] border-b border-border">
                    <tr>
                      <th className="px-3 py-2">JC No</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {jcListPo.jobCards.map((jc: any) => (
                      <tr key={jc.id} className="hover:bg-muted/30">
                        <td className="px-3 py-2 font-black text-indigo-700">#{jc.jobCardNo}</td>
                        <td className="px-3 py-2 text-muted-foreground">{jc.jobCardDate || jc.createdAt?.slice(0, 10) || '-'}</td>
                        <td className="px-3 py-2 text-right font-bold">{Number(jc.orderQty || 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-secondary text-foreground">
                            {jc.status || 'OPEN'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setJcListPo(null);
                              setPrintingJobCard(jc);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            View / Print
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-border bg-secondary/20 flex items-center justify-between">
              <div>
                {!jcListPo.isCompleted && (jcListPo.balanceForJc ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = jcListPo;
                      setJcListPo(null);
                      setJobCardLaunchContext({ po: target, schedule: target.nextPendingSchedule || null });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    + Part JC ({(jcListPo.balanceForJc || 0).toLocaleString('en-IN')} left)
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setJcListPo(null)}
                className="px-4 py-1.5 rounded-lg border border-border text-xs font-bold hover:bg-muted cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PO Details & Dispatch / Transaction History Modal (Clickable from Table & Grouped views) */}
      {historyModalState && (
        <POHistoryModal
          key={`${historyModalState.po.id}-${historyModalState.initialFilterType}`}
          po={historyModalState.po as any}
          initialFilterType={historyModalState.initialFilterType}
          onClose={() => setHistoryModalState(null)}
          onRefreshParent={() => {
            queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
            queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] });
          }}
        />
      )}
    </div>
  );
}
