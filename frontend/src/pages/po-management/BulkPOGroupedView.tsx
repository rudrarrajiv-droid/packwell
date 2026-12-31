import React, { useState, useMemo } from 'react';
import {
  ChevronDown, ChevronRight, Calendar, Sparkles, Layers, Truck,
  Printer, Lock, Share2, Check, Flame, Package, Eye
} from 'lucide-react';
import {
  getScheduleAlertInfo,
  formatShortScheduleDate,
  type PODeliverySchedule,
} from '../../lib/supabase/poScheduleService';
import { cn } from '../../lib/utils';

export interface EnrichedPOItem {
  id?: string;
  poNo: string;
  poDate: string;
  deliveryDate: string;
  customerId: string;
  customerName: string;
  consignee: string;
  productId: string;
  productName: string;
  artworkNo: string;
  size: string;
  rate: number;
  orderQty: number;
  inQty: number;
  outQty: number;
  status: string;
  createdAt?: string | null;
  balance: number;
  isCompleted: boolean;
  isDeleted?: boolean;
  deleteRemarks?: string | null;
  deletedBy?: string | null;
  deletedAt?: string | null;
  alert: {
    isOverdue: boolean;
    isDueSoon: boolean;
    daysDiff: number;
    label: string;
    badgeClass: string;
  };
  progressPercent: number;
  totalValue: number;
  pendingValue: number;
  rmStatus: any;
  batchRmStatus?: any;
  batchRmQty?: number;
  product?: any;
  jobCard?: any;
  jobCards: any[];
  jcIssuedQty: number;
  balanceForJc: number;
  jcProgressPercent: number;
  schedules: PODeliverySchedule[];
  nextPendingSchedule?: PODeliverySchedule | null;
  makeNowCount: number;
}

interface BulkPOGroup {
  groupKey: string;
  poNo: string;
  customerName: string;
  poDate: string;
  items: EnrichedPOItem[];
  totalQty: number;
  totalValue: number;
  dispatchedQty: number;
  dispatchedValue: number;
  pendingQty: number;
  pendingValue: number;
  jcIssuedQty: number;
  balanceForJc: number;
  makeNowCount: number;
  overdueCount: number;
  allCompleted: boolean;
  hasSchedules: boolean;
}

interface BulkPOGroupedViewProps {
  items: EnrichedPOItem[];
  onOpenSchedule: (po: EnrichedPOItem) => void;
  onCreatePartJC: (po: EnrichedPOItem, schedule?: PODeliverySchedule | null) => void;
  onOpenRM: (po: EnrichedPOItem) => void;
  onPrintJC: (jc: any) => void;
  onOpenDetails?: (po: EnrichedPOItem) => void;
  onOpenDispatchHistory?: (po: EnrichedPOItem) => void;
  onSecretDoubleClickPo?: (po: EnrichedPOItem) => void;
}

export function formatIndianCurrencyCompact(val: number): string {
  const abs = Math.abs(val || 0);
  if (abs >= 10000000) return `₹${(val / 10000000).toFixed(2)} Cr`;
  if (abs >= 100000) return `₹${(val / 100000).toFixed(2)} L`;
  return `₹${Math.round(val || 0).toLocaleString('en-IN')}`;
}

export default function BulkPOGroupedView({
  items,
  onOpenSchedule,
  onCreatePartJC,
  onOpenRM,
  onPrintJC,
  onOpenDetails,
  onOpenDispatchHistory,
  onSecretDoubleClickPo,
}: BulkPOGroupedViewProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [copiedGroupKey, setCopiedGroupKey] = useState<string | null>(null);

  const groups: BulkPOGroup[] = useMemo(() => {
    const map = new Map<string, BulkPOGroup>();

    for (const po of items) {
      const key = `${(po.poNo || 'NO-PO').trim().toUpperCase()}__${(po.customerName || '').trim().toUpperCase()}`;
      let g = map.get(key);
      if (!g) {
        g = {
          groupKey: key,
          poNo: po.poNo || 'N/A',
          customerName: po.customerName || 'Unknown Customer',
          poDate: po.poDate || '',
          items: [],
          totalQty: 0,
          totalValue: 0,
          dispatchedQty: 0,
          dispatchedValue: 0,
          pendingQty: 0,
          pendingValue: 0,
          jcIssuedQty: 0,
          balanceForJc: 0,
          makeNowCount: 0,
          overdueCount: 0,
          allCompleted: true,
          hasSchedules: false,
        };
        map.set(key, g);
      }

      g.items.push(po);
      g.totalQty += Number(po.orderQty || 0);
      g.totalValue += Number(po.totalValue || 0);
      g.dispatchedQty += Number(po.outQty || 0);
      g.dispatchedValue += Number(po.outQty || 0) * Number(po.rate || 0);
      g.pendingQty += Number(po.balance || 0);
      g.pendingValue += Number(po.pendingValue || 0);
      g.jcIssuedQty += Number(po.jcIssuedQty || 0);
      g.balanceForJc += Number(po.balanceForJc || 0);
      g.makeNowCount += Number(po.makeNowCount || 0);
      if (po.alert.isOverdue && !po.isCompleted) g.overdueCount++;
      if (!po.isCompleted) g.allCompleted = false;
      if (po.schedules.length > 0) g.hasSchedules = true;
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.allCompleted !== b.allCompleted) return a.allCompleted ? 1 : -1;
      if (a.makeNowCount !== b.makeNowCount) return b.makeNowCount - a.makeNowCount;
      if (a.overdueCount !== b.overdueCount) return b.overdueCount - a.overdueCount;
      return b.pendingValue - a.pendingValue;
    });
  }, [items]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCopyGroupSummary = (g: BulkPOGroup, e: React.MouseEvent) => {
    e.stopPropagation();
    let msg = `*PACKWELL INDIA — BULK PO STATUS*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `*Customer:* ${g.customerName}\n`;
    msg += `*PO No:* ${g.poNo} (${g.items.length} Item${g.items.length > 1 ? 's' : ''})\n`;
    msg += `*Total PO Value:* ₹${Math.round(g.totalValue).toLocaleString('en-IN')} (${g.totalQty.toLocaleString('en-IN')} pcs)\n`;
    msg += `*Dispatched:* ${g.dispatchedQty.toLocaleString('en-IN')} pcs (₹${Math.round(g.dispatchedValue).toLocaleString('en-IN')})\n`;
    msg += `*Pending Value:* ₹${Math.round(g.pendingValue).toLocaleString('en-IN')} (${g.pendingQty.toLocaleString('en-IN')} pcs)\n`;
    msg += `*JC Issued:* ${g.jcIssuedQty.toLocaleString('en-IN')} | *Bal. for JC:* ${g.balanceForJc.toLocaleString('en-IN')}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━\n`;

    g.items.forEach((it, idx) => {
      msg += `${idx + 1}. *${it.productName}*\n`;
      msg += `   PO: ${it.orderQty.toLocaleString('en-IN')} | JC Made: ${it.jcIssuedQty.toLocaleString('en-IN')} | Bal JC: ${it.balanceForJc.toLocaleString('en-IN')} | Sent: ${(it.outQty || 0).toLocaleString('en-IN')}\n`;
      if (it.schedules.length > 0) {
        const schedStr = it.schedules
          .map((s) => `${formatShortScheduleDate(s.dispatchDate)}: ${s.scheduledQty.toLocaleString('en-IN')}${s.jobCardNo ? ` (JC#${s.jobCardNo})` : ''}`)
          .join(', ');
        msg += `   Schedule: ${schedStr}\n`;
      }
    });

    navigator.clipboard.writeText(msg);
    setCopiedGroupKey(g.groupKey);
    setTimeout(() => setCopiedGroupKey(null), 2200);
  };

  if (groups.length === 0) {
    return (
      <div className="p-12 text-center text-muted-foreground text-sm">
        No purchase orders found matching current filters.
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4 space-y-3.5 overflow-y-auto flex-1">
      {groups.map((group) => {
        const isCollapsed = Boolean(collapsedGroups[group.groupKey]);
        const jcPct = group.totalQty > 0 ? Math.min(100, Math.round((group.jcIssuedQty / group.totalQty) * 100)) : 0;
        const dispPct = group.totalQty > 0 ? Math.min(100, Math.round((group.dispatchedQty / group.totalQty) * 100)) : 0;
        const isBulk = group.items.length > 1 || group.hasSchedules || group.totalQty >= 10000;

        return (
          <div
            key={group.groupKey}
            className={cn(
              'rounded-2xl border bg-card shadow-xs overflow-hidden transition-all',
              group.makeNowCount > 0
                ? 'border-amber-400/80 ring-1 ring-amber-400/30'
                : group.overdueCount > 0
                ? 'border-red-400/70'
                : 'border-border'
            )}
          >
            {/* PO Group Executive Header */}
            <div
              onClick={() => toggleGroup(group.groupKey)}
              className={cn(
                'px-4 py-3 cursor-pointer flex flex-wrap items-center justify-between gap-3 transition-colors',
                group.makeNowCount > 0
                  ? 'bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent hover:from-amber-500/15'
                  : 'bg-gradient-to-r from-secondary/70 via-secondary/30 to-transparent hover:from-secondary'
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  className="p-1 rounded-lg bg-background/80 border border-border text-muted-foreground shrink-0"
                >
                  {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        const targetPo = group.items.find((it) => !it.isDeleted);
                        if (targetPo) onSecretDoubleClickPo?.(targetPo);
                      }}
                      className="px-2.5 py-0.5 rounded-lg bg-primary text-primary-foreground font-mono font-black text-xs shadow-2xs select-none"
                    >
                      PO #{group.poNo}
                    </span>
                    <span className="font-black text-foreground text-sm sm:text-base truncate">
                      {group.customerName}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-secondary border border-border text-[11px] font-bold text-foreground inline-flex items-center gap-1">
                      <Package className="w-3 h-3 text-primary" />
                      {group.items.length} {group.items.length === 1 ? 'Item' : 'Items'}
                    </span>
                    {isBulk && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[10px] font-black uppercase">
                        Bulk PO
                      </span>
                    )}
                    {group.makeNowCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-900 dark:text-amber-300 border border-amber-500/50 text-[10px] font-black inline-flex items-center gap-1 animate-pulse">
                        <Flame className="w-3 h-3 text-amber-600" />
                        {group.makeNowCount} Batch{group.makeNowCount > 1 ? 'es' : ''} MAKE NOW
                      </span>
                    )}
                  </div>
                  {group.poDate && (
                    <span className="text-[11px] text-muted-foreground mt-0.5 block">
                      PO Date: {group.poDate} • Total Qty: <b className="text-foreground">{group.totalQty.toLocaleString('en-IN')} pcs</b>
                    </span>
                  )}
                </div>
              </div>

              {/* Owner Value & Progress Rollup */}
              <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs">
                <div className="text-right">
                  <span className="block text-[10px] uppercase font-bold text-muted-foreground">PO Value</span>
                  <span className="font-black text-foreground text-sm" title={`₹${Math.round(group.totalValue).toLocaleString('en-IN')}`}>
                    {formatIndianCurrencyCompact(group.totalValue)}
                  </span>
                </div>

                <div className="text-right pl-3 border-l border-border">
                  <span className="block text-[10px] uppercase font-bold text-amber-700">Pending Value</span>
                  <span className="font-black text-amber-700 dark:text-amber-400 text-sm" title={`₹${Math.round(group.pendingValue).toLocaleString('en-IN')}`}>
                    {formatIndianCurrencyCompact(group.pendingValue)}
                  </span>
                </div>

                <div className="text-right pl-3 border-l border-border">
                  <span className="block text-[10px] uppercase font-bold text-indigo-700">Bal. for JC</span>
                  <span className={cn('font-black text-sm', group.balanceForJc > 0 ? 'text-indigo-700 dark:text-indigo-300' : 'text-emerald-600')}>
                    {group.balanceForJc.toLocaleString('en-IN')}
                  </span>
                  <span className="block text-[10px] text-muted-foreground">JC: {jcPct}% • Sent: {dispPct}%</span>
                </div>

                <button
                  type="button"
                  onClick={(e) => handleCopyGroupSummary(group, e)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all inline-flex items-center gap-1',
                    copiedGroupKey === group.groupKey
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-background hover:bg-muted text-foreground border-border'
                  )}
                  title="Copy Malik / Customer WhatsApp Bulk PO Summary"
                >
                  {copiedGroupKey === group.groupKey ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
                  <span>{copiedGroupKey === group.groupKey ? 'Copied!' : 'Summary'}</span>
                </button>
              </div>
            </div>

            {/* Expanded Line Items */}
            {!isCollapsed && (
              <div className="divide-y divide-border/80">
                {group.items.map((po) => {
                  const activeRm = po.batchRmStatus || po.rmStatus;
                  const canCreatePartJc = !po.isDeleted && !po.isCompleted && po.balanceForJc > 0;
                  const nextSlot = po.nextPendingSchedule || null;

                  return (
                    <div key={po.id} className="px-4 py-3 hover:bg-muted/20 transition-colors space-y-2.5">
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                        {/* Item Info & Schedule Trigger */}
                        <div className="lg:col-span-3 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              onDoubleClick={() => {
                                if (!po.isDeleted) onSecretDoubleClickPo?.(po);
                              }}
                              className="font-black text-foreground text-sm leading-snug select-none"
                            >
                              {po.productName}
                            </span>
                            {!po.isDeleted && !po.isCompleted && (
                              (po.jobCards?.length || 0) > 0 ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 whitespace-nowrap">
                                  PRODUCTION
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 whitespace-nowrap">
                                  OPEN
                                </span>
                              )
                            )}
                            {!po.isDeleted && po.schedules.length === 0 && (
                              <span
                                className={cn(
                                  'px-1.5 py-0.5 text-[10px] rounded border whitespace-nowrap',
                                  po.alert.badgeClass
                                )}
                              >
                                {po.alert.label}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {po.artworkNo && <span>Art: {po.artworkNo}</span>}
                            {po.size && <span>• {po.size}</span>}
                            {po.deliveryDate && <span>• Due: {po.deliveryDate}</span>}
                          </div>
                        </div>

                        {/* Paper RM Status (Batch-Aware!) */}
                        <div className="lg:col-span-2 flex flex-col items-start lg:items-center">
                          {po.isDeleted ? (
                            <span className="text-xs text-red-600 font-semibold">
                              {po.deleteRemarks || 'Deleted'}
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onOpenRM(po)}
                                className={cn(
                                  'px-2.5 py-1 text-[11px] rounded-lg border transition-all inline-flex items-center gap-1.5 hover:scale-105',
                                  activeRm.badgeClass
                                )}
                                title="Click to inspect live paper stock or resolve shortage"
                              >
                                <Layers className="w-3.5 h-3.5 shrink-0" />
                                <span>{activeRm.label}</span>
                              </button>
                              {po.batchRmQty && po.batchRmQty < po.orderQty && (
                                <span className="text-[10px] font-semibold text-indigo-700 mt-0.5">
                                  Checked for next batch ({po.batchRmQty.toLocaleString('en-IN')} pcs)
                                </span>
                              )}
                            </>
                          )}
                        </div>

                        {/* 1. PO Qty & Value */}
                        <div className="lg:col-span-2 text-left lg:text-right text-xs">
                          <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                            PO Qty &amp; Value
                          </span>
                          <span className="font-black text-foreground text-sm">
                            {(po.orderQty || 0).toLocaleString('en-IN')}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            ₹{(po.rate || 0).toFixed(2)} • <b className="text-foreground">₹{Math.round(po.totalValue).toLocaleString('en-IN')}</b>
                          </span>
                        </div>

                        {/* 2. Job Card Progress (Production) */}
                        <div className="lg:col-span-2 text-left lg:text-right text-xs">
                          <span className="text-[10px] uppercase font-bold text-indigo-700 block">
                            JC Made / Bal. for JC
                          </span>
                          <div className="flex lg:justify-end items-baseline gap-1.5">
                            <span className="font-bold text-indigo-700">
                              {po.jcIssuedQty.toLocaleString('en-IN')}
                            </span>
                            <span className="text-muted-foreground">/</span>
                            <span
                              className={cn(
                                'font-black text-sm',
                                po.balanceForJc > 0 ? 'text-amber-600' : 'text-emerald-600'
                              )}
                            >
                              {po.balanceForJc > 0 ? `${po.balanceForJc.toLocaleString('en-IN')} left` : '100% JC ✓'}
                            </span>
                          </div>
                          {po.jobCards.length > 0 && (
                            <div className="flex flex-wrap lg:justify-end gap-1 mt-1">
                              {po.jobCards.map((jc: any) => (
                                <button
                                  key={jc.id}
                                  type="button"
                                  onClick={() => onPrintJC(jc)}
                                  className="px-1.5 py-0.5 rounded bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-800 dark:text-indigo-200 border border-indigo-500/30 text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
                                  title={`View / Print Job Card #${jc.jobCardNo} (${Number(jc.orderQty || 0).toLocaleString('en-IN')} pcs)`}
                                >
                                  <Printer className="w-2.5 h-2.5" />
                                  #{jc.jobCardNo} ({Number(jc.orderQty || 0).toLocaleString('en-IN')})
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 3. Dispatch & Balance PO */}
                        <div className="lg:col-span-1 text-left lg:text-right text-xs">
                          <span className="text-[10px] uppercase font-bold text-emerald-700 block">
                            Bal. Dispatch
                          </span>
                          <button
                            type="button"
                            onClick={() => !po.isDeleted && (onOpenDispatchHistory ? onOpenDispatchHistory(po) : onOpenDetails?.(po))}
                            disabled={Boolean(po.isDeleted)}
                            className={cn(
                              'font-black text-sm block lg:ml-auto',
                              po.balance > 0 ? 'text-amber-600' : 'text-emerald-600',
                              !po.isDeleted && 'hover:underline cursor-pointer'
                            )}
                            title="Click to view dispatch dates, qty & invoice numbers"
                          >
                            {po.balance.toLocaleString('en-IN')}
                          </button>
                          <span className="text-[10px] text-muted-foreground block">
                            Sent: {(po.outQty || 0).toLocaleString('en-IN')} ({po.progressPercent}%)
                          </span>
                        </div>

                        {/* Actions */}
                        <div className="lg:col-span-2 flex flex-wrap items-center lg:justify-end gap-1.5">
                          {po.isDeleted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-500/10 text-red-700 border border-red-500/20 text-[11px] font-bold">
                              <Lock className="w-3 h-3" /> Deleted
                            </span>
                          ) : (
                            <>
                              {canCreatePartJc && (
                                <button
                                  type="button"
                                  onClick={() => onCreatePartJC(po, nextSlot)}
                                  className="px-2.5 py-1.5 text-xs font-black rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground shadow-2xs transition-all inline-flex items-center gap-1 hover:scale-105"
                                  title={
                                    nextSlot
                                      ? `Create Part Job Card for Batch #${nextSlot.scheduleSeq} (${nextSlot.scheduledQty.toLocaleString('en-IN')} pcs)`
                                      : `Create Part Job Card (Bal. for JC: ${po.balanceForJc.toLocaleString('en-IN')} pcs)`
                                  }
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>{po.jobCards.length > 0 ? '+ Part JC' : '+ Job Card'}</span>
                                </button>
                              )}

                              {onOpenDetails && (
                                <button
                                  type="button"
                                  onClick={() => onOpenDetails(po)}
                                  className="px-2 py-1.5 text-xs font-bold rounded-lg border border-border bg-background hover:bg-muted text-foreground transition-colors inline-flex items-center gap-1 cursor-pointer"
                                  title="View PO details & transaction history"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Details</span>
                                </button>
                              )}

                              {!po.isCompleted && (
                                <button
                                  type="button"
                                  onClick={() => onOpenSchedule(po)}
                                  className={cn(
                                    'px-2 py-1.5 text-xs font-bold rounded-lg border transition-colors inline-flex items-center gap-1',
                                    po.schedules.length > 0
                                      ? 'bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 border-indigo-500/30'
                                      : 'bg-background hover:bg-muted text-foreground border-border'
                                  )}
                                  title="Add or edit Part-by-Part Delivery Schedule dates"
                                >
                                  <Calendar className="w-3.5 h-3.5" />
                                  <span>{po.schedules.length > 0 ? `Schedule (${po.schedules.length})` : 'Schedule'}</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {/* Sleek Schedule Timeline Chips (only when schedule slots exist!) */}
                      {!po.isDeleted && po.schedules.length > 0 && (
                        <div className="pt-2 border-t border-dashed border-border/70 flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-indigo-500" />
                            Dispatch Schedule:
                          </span>
                          {po.schedules.map((slot) => {
                            const info = getScheduleAlertInfo(slot);
                            const linkedJc = slot.jobCardId
                              ? po.jobCards.find((jc: any) => jc.id === slot.jobCardId)
                              : null;

                            return (
                              <div
                                key={slot.id}
                                className={cn(
                                  'px-2.5 py-1 rounded-lg border text-[11px] inline-flex items-center gap-2 transition-all',
                                  info.badgeClass
                                )}
                              >
                                <span className="font-black">
                                  {formatShortScheduleDate(slot.dispatchDate)}
                                </span>
                                <span className="font-bold">
                                  {slot.scheduledQty.toLocaleString('en-IN')} pcs
                                </span>

                                {info.urgency === 'DISPATCHED' ? (
                                  <span className="text-[10px] font-black">✓ Sent</span>
                                ) : linkedJc ? (
                                  <button
                                    type="button"
                                    onClick={() => onPrintJC(linkedJc)}
                                    className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold hover:bg-indigo-700 inline-flex items-center gap-1"
                                    title="Print linked Job Card"
                                  >
                                    <Printer className="w-2.5 h-2.5" />
                                    JC #{linkedJc.jobCardNo}
                                  </button>
                                ) : slot.jobCardNo ? (
                                  <span className="text-[10px] font-bold">JC #{slot.jobCardNo}</span>
                                ) : (
                                  <>
                                    {info.needsProductionNow && (
                                      <span className="text-[10px] font-black uppercase">
                                        {info.urgency === 'OVERDUE' ? 'OVERDUE' : 'MAKE NOW'}
                                      </span>
                                    )}
                                    {onOpenDetails && (
                                <button
                                  type="button"
                                  onClick={() => onOpenDetails(po)}
                                  className="px-2 py-1.5 text-xs font-bold rounded-lg border border-border bg-background hover:bg-muted text-foreground transition-colors inline-flex items-center gap-1 cursor-pointer"
                                  title="View PO details & transaction history"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Details</span>
                                </button>
                              )}

                              {!po.isCompleted && (
                                      <button
                                        type="button"
                                        onClick={() => onCreatePartJC(po, slot)}
                                        className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground hover:bg-primary/90 text-[10px] font-black inline-flex items-center gap-0.5 shadow-2xs"
                                        title={`Create Part JC for ${slot.scheduledQty.toLocaleString('en-IN')} pcs (Dispatch: ${formatShortScheduleDate(slot.dispatchDate)})`}
                                      >
                                        <Sparkles className="w-2.5 h-2.5" />
                                        + JC
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
