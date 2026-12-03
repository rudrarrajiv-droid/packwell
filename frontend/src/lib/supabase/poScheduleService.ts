import { supabase } from './config';

export interface PODeliverySchedule {
  id: string;
  poId: string;
  poNo: string;
  customerName: string;
  productId: string;
  productName: string;
  scheduleSeq: number;
  dispatchDate: string; // YYYY-MM-DD
  leadDays: number; // default 3 days before dispatch
  scheduledQty: number;
  jobCardId?: string | null;
  jobCardNo?: string | null;
  dispatchedQty: number;
  status: 'UPCOMING' | 'MAKE_NOW' | 'JC_ISSUED' | 'PARTIAL_DISPATCH' | 'DISPATCHED' | 'CANCELLED';
  remarks?: string;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ScheduleSlotInput {
  id?: string;
  dispatchDate: string;
  scheduledQty: number;
  leadDays?: number;
  remarks?: string;
  jobCardId?: string | null;
  jobCardNo?: string | null;
  dispatchedQty?: number;
}

export interface ScheduleAlertInfo {
  urgency: 'DISPATCHED' | 'JC_ISSUED' | 'OVERDUE' | 'MAKE_NOW' | 'SOON' | 'UPCOMING';
  daysUntilDispatch: number;
  productionStartDate: string;
  label: string;
  shortLabel: string;
  badgeClass: string;
  needsProductionNow: boolean;
}

type ScheduleRow = {
  id: string;
  po_id: string;
  po_no: string | null;
  customer_name: string | null;
  product_id: string | null;
  product_name: string | null;
  schedule_seq: number | null;
  dispatch_date: string;
  lead_days: number | null;
  scheduled_qty: number | string | null;
  job_card_id: string | null;
  job_card_no: string | null;
  dispatched_qty: number | string | null;
  status: string | null;
  remarks: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
};

function mapScheduleRow(row: ScheduleRow): PODeliverySchedule {
  return {
    id: row.id,
    poId: row.po_id,
    poNo: row.po_no || '',
    customerName: row.customer_name || '',
    productId: row.product_id || '',
    productName: row.product_name || '',
    scheduleSeq: Number(row.schedule_seq || 1),
    dispatchDate: row.dispatch_date ? String(row.dispatch_date).slice(0, 10) : '',
    leadDays: Number(row.lead_days ?? 3) || 3,
    scheduledQty: Number(row.scheduled_qty || 0),
    jobCardId: row.job_card_id || null,
    jobCardNo: row.job_card_no || null,
    dispatchedQty: Number(row.dispatched_qty || 0),
    status: (row.status as PODeliverySchedule['status']) || 'UPCOMING',
    remarks: row.remarks || '',
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function subtractDaysIso(dateStr: string, days: number): string {
  if (!dateStr) return new Date().toISOString().split('T')[0];
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime())) return new Date().toISOString().split('T')[0];
  d.setDate(d.getDate() - Math.max(0, days));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatShortScheduleDate(dateStr: string): string {
  if (!dateStr) return '-';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function getScheduleAlertInfo(
  schedule: Pick<PODeliverySchedule, 'dispatchDate' | 'leadDays' | 'scheduledQty' | 'dispatchedQty' | 'jobCardId' | 'jobCardNo' | 'status'>
): ScheduleAlertInfo {
  const leadDays = Number(schedule.leadDays ?? 3) || 3;
  const prodStart = subtractDaysIso(schedule.dispatchDate, leadDays);
  const shortDate = formatShortScheduleDate(schedule.dispatchDate);

  const isFullyDispatched =
    schedule.status === 'DISPATCHED' ||
    (schedule.scheduledQty > 0 && (schedule.dispatchedQty || 0) >= schedule.scheduledQty);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const del = new Date(`${(schedule.dispatchDate || '').slice(0, 10)}T00:00:00`);
  const daysUntilDispatch = isNaN(del.getTime())
    ? 999
    : Math.round((del.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  if (isFullyDispatched) {
    return {
      urgency: 'DISPATCHED',
      daysUntilDispatch,
      productionStartDate: prodStart,
      label: `Dispatched (${shortDate})`,
      shortLabel: 'Sent',
      badgeClass: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40',
      needsProductionNow: false,
    };
  }

  if (schedule.jobCardId || schedule.jobCardNo || schedule.status === 'JC_ISSUED') {
    return {
      urgency: 'JC_ISSUED',
      daysUntilDispatch,
      productionStartDate: prodStart,
      label: schedule.jobCardNo ? `JC #${schedule.jobCardNo}` : 'JC Issued',
      shortLabel: schedule.jobCardNo ? `JC #${schedule.jobCardNo}` : 'JC Issued',
      badgeClass: 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-500/40',
      needsProductionNow: false,
    };
  }

  if (daysUntilDispatch < 0) {
    const overdue = Math.abs(daysUntilDispatch);
    return {
      urgency: 'OVERDUE',
      daysUntilDispatch,
      productionStartDate: prodStart,
      label: `OVERDUE ${overdue}d (${shortDate})`,
      shortLabel: `OVERDUE ${overdue}d`,
      badgeClass: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/50 font-black animate-pulse',
      needsProductionNow: true,
    };
  }

  if (daysUntilDispatch <= leadDays) {
    const whenText =
      daysUntilDispatch === 0
        ? 'TODAY'
        : daysUntilDispatch === 1
        ? 'TOMORROW'
        : `in ${daysUntilDispatch}d`;
    return {
      urgency: 'MAKE_NOW',
      daysUntilDispatch,
      productionStartDate: prodStart,
      label: `MAKE NOW • Dispatch ${whenText}`,
      shortLabel: `MAKE NOW (${whenText})`,
      badgeClass: 'bg-amber-500/20 text-amber-900 dark:text-amber-300 border-amber-500/50 font-black',
      needsProductionNow: true,
    };
  }

  if (daysUntilDispatch <= 7) {
    return {
      urgency: 'SOON',
      daysUntilDispatch,
      productionStartDate: prodStart,
      label: `Due in ${daysUntilDispatch}d (${shortDate})`,
      shortLabel: `in ${daysUntilDispatch}d`,
      badgeClass: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30 font-semibold',
      needsProductionNow: false,
    };
  }

  return {
    urgency: 'UPCOMING',
    daysUntilDispatch,
    productionStartDate: prodStart,
    label: `${shortDate} (in ${daysUntilDispatch}d)`,
    shortLabel: shortDate,
    badgeClass: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25',
    needsProductionNow: false,
  };
}

export async function getPODeliverySchedules(): Promise<PODeliverySchedule[]> {
  const { data, error } = await supabase
    .from('po_delivery_schedules')
    .select('*')
    .neq('status', 'CANCELLED')
    .order('dispatch_date', { ascending: true })
    .order('schedule_seq', { ascending: true });

  if (error) {
    // Graceful fallback if table hasn't been created yet in a fresh env
    if (error.code === '42P01' || String(error.message || '').includes('po_delivery_schedules')) {
      console.warn('po_delivery_schedules table not found yet:', error.message);
      return [];
    }
    throw error;
  }

  return ((data || []) as ScheduleRow[]).map(mapScheduleRow);
}

export async function savePODeliverySchedules(
  po: {
    id: string;
    poNo: string;
    customerName: string;
    productId: string;
    productName: string;
  },
  slots: ScheduleSlotInput[],
  user: string = 'System'
): Promise<PODeliverySchedule[]> {
  const now = new Date().toISOString();

  // Sort slots chronologically
  const cleanSlots = slots
    .filter((s) => s.dispatchDate && Number(s.scheduledQty) > 0)
    .sort((a, b) => a.dispatchDate.localeCompare(b.dispatchDate));

  // Fetch existing slots for this PO so we delete removed ones cleanly
  const { data: existingRows, error: fetchErr } = await supabase
    .from('po_delivery_schedules')
    .select('id')
    .eq('po_id', po.id);

  if (fetchErr) throw fetchErr;

  const existingIds = new Set((existingRows || []).map((r: any) => r.id));
  const keptIds = new Set(cleanSlots.map((s) => s.id).filter(Boolean) as string[]);
  const toDelete = Array.from(existingIds).filter((id) => !keptIds.has(id));

  if (toDelete.length > 0) {
    const { error: delErr } = await supabase
      .from('po_delivery_schedules')
      .delete()
      .in('id', toDelete);
    if (delErr) throw delErr;
  }

  if (cleanSlots.length === 0) {
    return [];
  }

  const upsertRows = cleanSlots.map((slot, idx) => {
    const dispatchedQty = Number(slot.dispatchedQty || 0);
    const scheduledQty = Number(slot.scheduledQty || 0);
    let status: PODeliverySchedule['status'] = 'UPCOMING';
    if (dispatchedQty >= scheduledQty && scheduledQty > 0) {
      status = 'DISPATCHED';
    } else if (dispatchedQty > 0) {
      status = 'PARTIAL_DISPATCH';
    } else if (slot.jobCardId || slot.jobCardNo) {
      status = 'JC_ISSUED';
    }

    return {
      id: slot.id || crypto.randomUUID(),
      po_id: po.id,
      po_no: po.poNo,
      customer_name: po.customerName,
      product_id: po.productId,
      product_name: po.productName,
      schedule_seq: idx + 1,
      dispatch_date: slot.dispatchDate.slice(0, 10),
      lead_days: Number(slot.leadDays ?? 3) || 3,
      scheduled_qty: scheduledQty,
      job_card_id: slot.jobCardId || null,
      job_card_no: slot.jobCardNo || null,
      dispatched_qty: dispatchedQty,
      status,
      remarks: slot.remarks || '',
      created_by: user,
      updated_by: user,
      updated_at: now,
    };
  });

  const { data: saved, error: upsertErr } = await supabase
    .from('po_delivery_schedules')
    .upsert(upsertRows, { onConflict: 'id' })
    .select('*');

  if (upsertErr) throw upsertErr;
  return ((saved || []) as ScheduleRow[]).map(mapScheduleRow);
}

export async function linkJobCardToSchedule(
  scheduleId: string,
  jobCardId: string,
  jobCardNo: string,
  user: string = 'System'
): Promise<void> {
  const { error } = await supabase
    .from('po_delivery_schedules')
    .update({
      job_card_id: jobCardId,
      job_card_no: jobCardNo,
      status: 'JC_ISSUED',
      updated_by: user,
      updated_at: new Date().toISOString(),
    })
    .eq('id', scheduleId);

  if (error) {
    console.warn('Could not link job card to schedule slot:', error.message);
  }
}

export async function unlinkJobCardFromSchedules(
  jobCardId: string,
  user: string = 'System'
): Promise<void> {
  const { data: rows } = await supabase
    .from('po_delivery_schedules')
    .select('*')
    .eq('job_card_id', jobCardId);

  if (!rows || rows.length === 0) return;

  for (const row of rows as ScheduleRow[]) {
    const dispatchedQty = Number(row.dispatched_qty || 0);
    const scheduledQty = Number(row.scheduled_qty || 0);
    const nextStatus =
      dispatchedQty >= scheduledQty && scheduledQty > 0
        ? 'DISPATCHED'
        : dispatchedQty > 0
        ? 'PARTIAL_DISPATCH'
        : 'UPCOMING';

    await supabase
      .from('po_delivery_schedules')
      .update({
        job_card_id: null,
        job_card_no: null,
        status: nextStatus,
        updated_by: user,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
  }
}

/**
 * Automatically allocates dispatched quantity FIFO across the oldest pending
 * delivery schedule slots for a PO line item so operators never double-enter dispatch.
 */
export async function applyDispatchFifoToSchedules(
  poId: string,
  dispatchQty: number,
  user: string = 'System'
): Promise<void> {
  let remaining = Number(dispatchQty) || 0;
  if (!poId || remaining <= 0) return;

  const { data: rows, error } = await supabase
    .from('po_delivery_schedules')
    .select('*')
    .eq('po_id', poId)
    .neq('status', 'CANCELLED')
    .order('dispatch_date', { ascending: true })
    .order('schedule_seq', { ascending: true });

  if (error || !rows || rows.length === 0) return;

  const now = new Date().toISOString();

  for (const row of rows as ScheduleRow[]) {
    if (remaining <= 0) break;
    const schedQty = Number(row.scheduled_qty || 0);
    const prevDispatched = Number(row.dispatched_qty || 0);
    const pendingInSlot = Math.max(0, schedQty - prevDispatched);
    if (pendingInSlot <= 0) continue;

    const add = Math.min(remaining, pendingInSlot);
    const nextDispatched = prevDispatched + add;
    remaining -= add;

    const nextStatus: PODeliverySchedule['status'] =
      nextDispatched >= schedQty ? 'DISPATCHED' : 'PARTIAL_DISPATCH';

    await supabase
      .from('po_delivery_schedules')
      .update({
        dispatched_qty: nextDispatched,
        status: nextStatus,
        updated_by: user,
        updated_at: now,
      })
      .eq('id', row.id);
  }
}
