import { supabase } from './config';
import { logActivity } from './activityLogService';
import { autoReceiveOrdersForInwardedSpecs } from './reorderLevelService';

export interface Reel {
  id?: string;
  reelNumber: string;
  supplierName: string;
  manufacturerName: string;
  weight: number;
  currentBalance: number;
  paperType: string;
  reelSize: number | string;
  bf: string;
  gsm: number | string;
  rate?: number;
  inwardDate: string;
  status?: string | null;
  reservedForJC?: string | null;
  activeReservedWeight?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  isArchived: boolean;
}

export interface ReelTransaction {
  id?: string;
  reelId: string;
  reelNumber: string;
  type: 'INWARD' | 'OUTWARD' | 'ALLOCATION';
  quantity: number;
  remainingBalance: number;
  jobCardId?: string | null;
  performedBy: string;
  notes?: string;
  date: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  isArchived: boolean;
}

export interface OutwardPayload {
  reelId: string;
  reelNumber: string;
  consumedWeight: number;
  jobCardId?: string;
  outwardDate?: string;
}

export interface AllocationPayload {
  reelId: string;
  reelNumber: string;
  allocatedWeight: number;
}

export interface BulkInwardReelInput {
  reelNo: string;
  paperType: string;
  size: number | '';
  bf: string;
  gsm: number | '';
  rate: number | '';
  weight: number | '';
}

type ReelRow = {
  firestore_document_id: string;
  reel_number: string | null;
  paper_type: string | null;
  reel_size: number | string | null;
  bf: string | null;
  gsm: number | string | null;
  weight: number | string | null;
  consumed_weight: number | string | null;
  current_balance: number | string | null;
  rate: number | string | null;
  supplier: string | null;
  supplier_name: string | null;
  manufacturer_name: string | null;
  status: string | null;
  inward_date: string | null;
  reserved_for_jc: string | null;
  active_reserved_weight: number | string | null;
  is_archived: boolean | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  raw_data: Record<string, any> | null;
};

type ReelTransactionRow = {
  firestore_document_id: string;
  reel_id: string | null;
  reel_number: string | null;
  type: string | null;
  quantity: number | string | null;
  remaining_balance: number | string | null;
  job_card_id: string | null;
  performed_by: string | null;
  notes: string | null;
  transaction_date: string | null;
  is_archived: boolean | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  raw_data: Record<string, any> | null;
};

const REEL_SELECT_COLUMNS = [
  'firestore_document_id',
  'reel_number',
  'paper_type',
  'reel_size',
  'bf',
  'gsm',
  'weight',
  'consumed_weight',
  'current_balance',
  'rate',
  'supplier',
  'supplier_name',
  'manufacturer_name',
  'status',
  'inward_date',
  'reserved_for_jc',
  'active_reserved_weight',
  'is_archived',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'raw_data',
].join(', ');

const REEL_TRANSACTION_SELECT_COLUMNS = [
  'firestore_document_id',
  'reel_id',
  'reel_number',
  'type',
  'quantity',
  'remaining_balance',
  'job_card_id',
  'performed_by',
  'notes',
  'transaction_date',
  'is_archived',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'raw_data',
].join(', ');

function toNumber(value: number | string | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function normalizeIsoDate(value?: string | null): string {
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return new Date().toISOString();
}

function mapReelRow(row: ReelRow): Reel {
  const rawData = row.raw_data ?? {};

  return {
    id: row.firestore_document_id,
    reelNumber: row.reel_number ?? rawData.reelNumber ?? '',
    supplierName: row.supplier_name ?? rawData.supplierName ?? '',
    manufacturerName: row.manufacturer_name ?? rawData.manufacturerName ?? '',
    weight: toNumber(row.weight ?? rawData.weight),
    currentBalance: toNumber(row.current_balance ?? rawData.currentBalance),
    paperType: row.paper_type ?? rawData.paperType ?? '',
    reelSize: row.reel_size ?? rawData.reelSize ?? '',
    bf: row.bf ?? rawData.bf ?? '',
    gsm: row.gsm ?? rawData.gsm ?? '',
    rate: toNumber(row.rate ?? rawData.rate),
    inwardDate: row.inward_date ?? rawData.inwardDate ?? '',
    status: row.status ?? rawData.status ?? null,
    reservedForJC: row.reserved_for_jc ?? rawData.reservedForJC ?? null,
    activeReservedWeight: toNumber(row.active_reserved_weight ?? rawData.activeReservedWeight),
    createdAt: row.created_at ?? rawData.createdAt ?? null,
    updatedAt: row.updated_at ?? rawData.updatedAt ?? null,
    createdBy: row.created_by ?? rawData.createdBy ?? null,
    updatedBy: row.updated_by ?? rawData.updatedBy ?? null,
    isArchived: row.is_archived ?? false,
  };
}

function mapReelTransactionRow(row: ReelTransactionRow): ReelTransaction {
  const rawData = row.raw_data ?? {};

  return {
    id: row.firestore_document_id,
    reelId: row.reel_id ?? rawData.reelId ?? '',
    reelNumber: row.reel_number ?? rawData.reelNumber ?? '',
    type: (row.type as ReelTransaction['type'] | null) ?? 'INWARD',
    quantity: toNumber(row.quantity ?? rawData.quantity),
    remainingBalance: toNumber(row.remaining_balance ?? rawData.remainingBalance),
    jobCardId: row.job_card_id ?? rawData.jobCardId ?? null,
    performedBy: row.performed_by ?? rawData.performedBy ?? 'System',
    notes: row.notes ?? rawData.notes ?? '',
    date: row.transaction_date ?? rawData.date ?? '',
    createdAt: row.created_at ?? rawData.createdAt ?? null,
    updatedAt: row.updated_at ?? rawData.updatedAt ?? null,
    createdBy: row.created_by ?? rawData.createdBy ?? null,
    updatedBy: row.updated_by ?? rawData.updatedBy ?? null,
    isArchived: row.is_archived ?? false,
  };
}

async function getRawReelRow(id: string): Promise<ReelRow> {
  const { data, error } = await supabase
    .from('reels')
    .select(REEL_SELECT_COLUMNS)
    .eq('firestore_document_id', id)
    .maybeSingle();

  if (error) {
    console.error('Error loading reel:', error);
    throw error;
  }

  if (!data) {
    throw new Error('Reel not found');
  }

  return data as unknown as ReelRow;
}

export const getReels = async (): Promise<Reel[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('reels')
      .select(REEL_SELECT_COLUMNS)
      .eq('is_archived', false)
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching reels:', error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  return allData.map((row) => mapReelRow(row as unknown as ReelRow));
};

// Maps whatever reel-shaped fields are present on the input object to the
// structured Postgres columns. Used by both createReel and updateReel below,
// which back the Settings "Data Backup & Export" / "Upload & Sync CSV"
// admin tool (generic raw field sync, no business-rule side effects -
// mirrors the previous generic Firestore createDocument/updateDocument
// behavior for the `reels` collection). Fields absent from `data` map to null.
const toReelColumns = (data: Record<string, any>) => ({
  reel_number: data.reelNumber ?? null,
  paper_type: data.paperType ?? null,
  reel_size: data.reelSize ?? null,
  bf: data.bf ?? null,
  gsm: data.gsm ?? null,
  weight: data.weight ?? null,
  current_balance: data.currentBalance ?? null,
  rate: data.rate ?? null,
  supplier_name: data.supplierName ?? null,
  manufacturer_name: data.manufacturerName ?? null,
  status: data.status ?? null,
  inward_date: data.inwardDate ?? null,
  reserved_for_jc: data.reservedForJC ?? null,
  active_reserved_weight: data.activeReservedWeight ?? null,
});

/**
 * Creates a new reel from raw (e.g. CSV-imported) field data. Mirrors the
 * previous generic `createDocument` behavior: audit fields are populated and
 * a 'Created' activity log entry is written. The primary key has no DB
 * default, so a UUID is generated client-side.
 */
export const createReel = async (data: Record<string, any>, user: string = 'System'): Promise<string> => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const columns = toReelColumns(data);
  const row = {
    firestore_document_id: id,
    ...columns,
    is_archived: false,
    created_by: user,
    updated_by: user,
    created_at: now,
    updated_at: now,
  };

  const rawData = { ...data, ...columns, id, isArchived: false, createdBy: user, updatedBy: user, createdAt: now, updatedAt: now };

  const { error } = await supabase.from('reels').insert({ ...row, raw_data: rawData });

  if (error) {
    console.error('Error creating reel:', error);
    throw error;
  }

  await logActivity({
    user,
    action: 'Created',
    entity: 'reels',
    referenceId: id,
  });

  return id;
};

/**
 * Updates a reel from raw (e.g. CSV-imported) field data. Mirrors the
 * previous generic `updateDocument` behavior: the structured columns are
 * refreshed from `data`, updatedBy/updatedAt are touched, and a 'Updated'
 * activity log entry is written.
 */
export const updateReel = async (id: string, data: Record<string, any>, user: string = 'System'): Promise<void> => {
  const now = new Date().toISOString();
  const columns = toReelColumns(data);
  const rawData = { ...data, ...columns, id, updatedBy: user, updatedAt: now };

  const { error } = await supabase
    .from('reels')
    .update({
      ...columns,
      updated_by: user,
      updated_at: now,
      raw_data: rawData,
    })
    .eq('firestore_document_id', id);

  if (error) {
    console.error('Error updating reel:', error);
    throw error;
  }

  await logActivity({
    user,
    action: 'Updated',
    entity: 'reels',
    referenceId: id,
  });
};

export const getFrozenReels = async (): Promise<Reel[]> => {
  const { data, error } = await supabase
    .from('reels')
    .select(REEL_SELECT_COLUMNS)
    .not('reserved_for_jc', 'is', null);

  if (error) {
    console.error('Error fetching frozen reels:', error);
    throw error;
  }

  return (data || []).map((row) => mapReelRow(row as unknown as ReelRow));
};

export const getReelTransactions = async (): Promise<ReelTransaction[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('reel_transactions')
      .select(REEL_TRANSACTION_SELECT_COLUMNS)
      .eq('is_archived', false)
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching reel transactions:', error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  return allData.map((row) => mapReelTransactionRow(row as unknown as ReelTransactionRow));
};

/**
 * Lightweight OUTWARD-only transaction query (omits raw_data JSON blob)
 * used by Reorder Watch & Startup Critical Alert Modal to minimize Supabase egress
 * while preserving 100% identical qty/spec/jobCardId calculations.
 */
export const getLightweightOutwardTxnsInRange = async (
  startDate: string,
  endDate: string
): Promise<ReelTransaction[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('reel_transactions')
      .select('firestore_document_id, reel_id, reel_number, type, quantity, job_card_id, notes, transaction_date, is_archived')
      .eq('is_archived', false)
      .eq('type', 'OUTWARD')
      .gte('transaction_date', startDate)
      .lt('transaction_date', endDate)
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching lightweight outward reel transactions:', error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  return allData.map((row) => mapReelTransactionRow(row as unknown as ReelTransactionRow));
};

export const getReelTransactionsInRange = async (
  startDate: string,
  endDate: string,
  types?: ReelTransaction['type'][]
): Promise<ReelTransaction[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    let query = supabase
      .from('reel_transactions')
      .select(REEL_TRANSACTION_SELECT_COLUMNS)
      .eq('is_archived', false)
      .gte('transaction_date', startDate)
      .lt('transaction_date', endDate);

    if (types && types.length > 0) {
      query = query.in('type', types);
    }

    const { data, error } = await query.range(from, from + step - 1);

    if (error) {
      console.error('Error fetching ranged reel transactions:', error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  return allData.map((row) => mapReelTransactionRow(row as unknown as ReelTransactionRow));
};

export const getReelTransactionsByReelId = async (reelId: string): Promise<ReelTransaction[]> => {
  const { data, error } = await supabase
    .from('reel_transactions')
    .select(REEL_TRANSACTION_SELECT_COLUMNS)
    .eq('reel_id', reelId)
    .eq('is_archived', false)
    .order('created_at', { ascending: true, nullsFirst: true });

  if (error) {
    console.error('Error fetching reel history:', error);
    throw error;
  }

  return (data || []).map((row) => mapReelTransactionRow(row as unknown as ReelTransactionRow));
};

export const getOutwardReelTransactionsByMonth = async (monthPrefix: string): Promise<ReelTransaction[]> => {
  const [yearPart, monthPart] = monthPrefix.split('-');
  const year = Number(yearPart);
  const month = Number(monthPart);
  const nextMonthDate = new Date(Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1));
  const startDate = `${monthPrefix}-01`;
  const nextMonthPrefix = nextMonthDate.toISOString().slice(0, 10);

  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('reel_transactions')
      .select(REEL_TRANSACTION_SELECT_COLUMNS)
      .eq('type', 'OUTWARD')
      .eq('is_archived', false)
      .gte('transaction_date', startDate)
      .lt('transaction_date', nextMonthPrefix)
      .order('transaction_date', { ascending: true })
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching outward reel transactions:', error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  return allData.map((row) => mapReelTransactionRow(row as unknown as ReelTransactionRow));
};

export const getReelsByIds = async (reelIds: string[]): Promise<Record<string, Reel>> => {
  if (!reelIds || reelIds.length === 0) {
    const allReels = await getReels();
    return allReels.reduce<Record<string, Reel>>((accumulator, reel) => {
      if (reel.id) {
        accumulator[reel.id] = reel;
      }
      return accumulator;
    }, {});
  }

  let allData: any[] = [];
  const chunkSize = 500;
  for (let i = 0; i < reelIds.length; i += chunkSize) {
    const chunk = reelIds.slice(i, i + chunkSize);
    const { data, error } = await supabase
      .from('reels')
      .select(REEL_SELECT_COLUMNS)
      .in('firestore_document_id', chunk);

    if (error) {
      console.error('Error fetching reels by ID:', error);
      throw error;
    }

    if (data) {
      allData = allData.concat(data);
    }
  }

  return allData.reduce<Record<string, Reel>>((accumulator, row) => {
    const reel = mapReelRow(row as unknown as ReelRow);
    if (reel.id) {
      accumulator[reel.id] = reel;
    }
    return accumulator;
  }, {});
};

export const createBulkInwardReels = async (
  rows: BulkInwardReelInput[],
  inwardDate: string,
  supplierName: string,
  manufacturerName: string,
  user: string = 'System'
): Promise<{ successCount: number }> => {
  const normalizedDate = normalizeIsoDate(inwardDate);
  const normalizedRows = rows
    .filter((row) => toNumber(row.weight) > 0)
    .map((row) => ({
      reelId: crypto.randomUUID(),
      transactionId: crypto.randomUUID(),
      reelNumber: row.reelNo.toUpperCase(),
      paperType: row.paperType,
      reelSize: Number(row.size),
      bf: row.bf,
      gsm: Number(row.gsm),
      rate: Number(row.rate) || 0,
      weight: Math.round(Number(row.weight)),
    }));

  if (normalizedRows.length === 0) {
    return { successCount: 0 };
  }

  const { data, error } = await supabase.rpc('execute_bulk_reel_inward', {
    p_rows: normalizedRows,
    p_inward_date: normalizedDate,
    p_supplier_name: supplierName || '',
    p_manufacturer_name: manufacturerName || '',
    p_user: user || 'System',
  });

  if (error) {
    console.error('Error executing bulk reel inward:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('Bulk reel inward RPC did not complete successfully.');
  }

  try {
    await autoReceiveOrdersForInwardedSpecs(
      rows
        .filter((row) => toNumber(row.weight) > 0)
        .map((row) => ({
          paperType: row.paperType,
          reelSize: row.size,
          bf: row.bf,
          gsm: row.gsm,
        })),
      user
    );
  } catch (err) {
    console.warn('Auto-receive mill orders after inward skipped:', err);
  }

  return { successCount: normalizedRows.length };
};

export const executeOutwardTransaction = async (
  payloads: OutwardPayload[],
  user: string = 'System'
): Promise<boolean> => {
  const normalizedPayloads = payloads.map((payload) => ({
    transactionId: crypto.randomUUID(),
    reelId: payload.reelId,
    reelNumber: payload.reelNumber,
    consumedWeight: Number(payload.consumedWeight),
    jobCardId: payload.jobCardId ?? null,
    outwardDate: normalizeIsoDate(payload.outwardDate),
  }));

  const { data, error } = await supabase.rpc('execute_reel_outward_transaction', {
    p_payloads: normalizedPayloads,
    p_user: user || 'System',
  });

  if (error) {
    console.error('Error executing outward transaction:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('Reel outward RPC did not complete successfully.');
  }

  await logActivity({
    user,
    action: 'Batch Outward Issue',
    entity: 'reels',
    count: payloads.length,
  });

  return true;
};

export const executeReelAllocation = async (
  jobCardId: string,
  allocations: AllocationPayload[],
  user: string = 'System'
): Promise<boolean> => {
  const normalizedAllocations = allocations.map((allocation) => ({
    transactionId: crypto.randomUUID(),
    reelId: allocation.reelId,
    reelNumber: allocation.reelNumber,
    allocatedWeight: Number(allocation.allocatedWeight),
  }));

  const { data, error } = await supabase.rpc('execute_reel_allocation', {
    p_job_card_id: jobCardId,
    p_allocations: normalizedAllocations,
    p_user: user || 'System',
  });

  if (error) {
    console.error('Error executing reel allocation:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('Reel allocation RPC did not complete successfully.');
  }

  await logActivity({
    user,
    action: 'Reel Allocation',
    entity: 'jobCards',
    referenceId: jobCardId,
  });

  return true;
};

const roundReelQty = (v: number): number => Math.round((Number(v) || 0) * 100) / 100;

export const recomputeReelLedgerAndBalance = async (
  reelId: string,
  user: string = 'System',
  overrideTx?: { txId: string; quantity?: number; date?: string }
): Promise<{ weight: number; consumedWeight: number; currentBalance: number }> => {
  const existingRow = await getRawReelRow(reelId);
  const { data: txRowsRaw, error: txErr } = await supabase
    .from('reel_transactions')
    .select('*')
    .eq('reel_id', reelId)
    .eq('is_archived', false);

  if (txErr) throw txErr;

  const workingRows = (txRowsRaw || []).map((row: any) => {
    const isTarget = Boolean(overrideTx && row.firestore_document_id === overrideTx.txId);
    const nextQty = isTarget && overrideTx?.quantity !== undefined ? roundReelQty(overrideTx.quantity) : roundReelQty(Number(row.quantity) || 0);
    const nextDate = isTarget && overrideTx?.date !== undefined ? normalizeIsoDate(overrideTx.date) : String(row.transaction_date || row.raw_data?.date || '');
    return {
      dbRow: row,
      type: row.type,
      quantity: nextQty,
      transaction_date: nextDate,
      created_at: row.created_at,
      firestore_document_id: row.firestore_document_id,
      remaining_balance: row.remaining_balance,
      forceSave: isTarget,
    };
  });

  workingRows.sort((a: any, b: any) => {
    const dA = String(a.transaction_date || '').slice(0, 10);
    const dB = String(b.transaction_date || '').slice(0, 10);
    if (dA !== dB) return dA.localeCompare(dB);
    const rankType = (t: string) => (t === 'INWARD' ? 0 : t === 'OUTWARD' ? 1 : 2);
    const rA = rankType(a.type);
    const rB = rankType(b.type);
    if (rA !== rB) return rA - rB;
    const cA = String(a.created_at || '');
    const cB = String(b.created_at || '');
    if (cA !== cB) return cA.localeCompare(cB);
    return String(a.firestore_document_id || '').localeCompare(String(b.firestore_document_id || ''));
  });

  let bal = 0;
  let totalIn = 0;
  let totalOut = 0;
  let hasInwardTx = false;
  let earliestInwardDate: string | null = null;
  const computedUpdates: Array<{ original: any; nextQty: number; nextDate: string; nextBal: number }> = [];

  for (const item of workingRows) {
    const qty = item.quantity;
    const dateIso = item.transaction_date;
    if (item.type === 'INWARD') {
      hasInwardTx = true;
      totalIn = roundReelQty(totalIn + qty);
      bal = roundReelQty(bal + qty);
      if (!earliestInwardDate && dateIso) earliestInwardDate = dateIso;
    } else if (item.type === 'OUTWARD') {
      totalOut = roundReelQty(totalOut + qty);
      bal = roundReelQty(bal - qty);
    }

    if (bal < -0.01) {
      throw new Error(
        `Cannot save: running balance goes negative (${bal}) on ${dateIso.slice(0, 10) || 'transaction'}. Check IN/OUT weights.`
      );
    }

    const prevRem = roundReelQty(Number(item.remaining_balance) || 0);
    const changed = item.forceSave || Math.abs(prevRem - bal) > 0.005;
    if (changed) {
      computedUpdates.push({
        original: item.dbRow,
        nextQty: qty,
        nextDate: dateIso,
        nextBal: Math.max(0, bal),
      });
    }
  }

  const now = new Date().toISOString();
  for (const item of computedUpdates) {
    const orig = item.original;
    const origRaw = orig.raw_data || {};
    await updateOrReplaceReelTransaction(orig, {
      quantity: item.nextQty,
      remaining_balance: item.nextBal,
      transaction_date: item.nextDate,
      updated_at: now,
      updated_by: user,
      raw_data: {
        ...origRaw,
        quantity: item.nextQty,
        remainingBalance: item.nextBal,
        date: item.nextDate,
        updatedAt: now,
        updatedBy: user,
      },
    });
  }

  const finalWeight = hasInwardTx ? totalIn : roundReelQty(Number(existingRow.weight) || 0);
  const finalBalance = roundReelQty(Math.max(0, hasInwardTx ? bal : finalWeight - totalOut));
  const finalInwardDate = earliestInwardDate || existingRow.inward_date;

  const { error: updReelErr } = await supabase
    .from('reels')
    .update({
      weight: finalWeight,
      consumed_weight: totalOut,
      current_balance: finalBalance,
      inward_date: finalInwardDate,
      updated_at: now,
      updated_by: user,
      raw_data: {
        ...(existingRow.raw_data ?? {}),
        weight: finalWeight,
        consumedWeight: totalOut,
        currentBalance: finalBalance,
        inwardDate: finalInwardDate,
        updatedAt: now,
        updatedBy: user,
      },
    })
    .eq('firestore_document_id', reelId);

  if (updReelErr) throw updReelErr;

  return { weight: finalWeight, consumedWeight: totalOut, currentBalance: finalBalance };
};

export const updateReelTransactionEntry = async (
  input: { transactionId: string; reelId: string; quantity: number; date: string },
  user: string = 'System'
): Promise<{ weight: number; consumedWeight: number; currentBalance: number }> => {
  const qty = roundReelQty(Number(input.quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Weight / Quantity must be greater than 0.');
  }

  const result = await recomputeReelLedgerAndBalance(input.reelId, user, {
    txId: input.transactionId,
    quantity: qty,
    date: input.date,
  });

  await logActivity({
    user,
    action: 'Updated Reel Transaction Weight & Date',
    entity: 'reelTransactions',
    referenceId: input.transactionId,
    details: `Qty: ${qty}, Date: ${input.date}, Balance: ${result.currentBalance}`,
  });

  return result;
};

export const deleteReelTransaction = async (
  transactionId: string,
  reelId: string,
  type: 'INWARD' | 'OUTWARD' | 'ALLOCATION',
  quantity: number,
  user: string = 'System'
): Promise<boolean> => {
  const { data, error } = await supabase.rpc('delete_reel_transaction', {
    p_transaction_id: transactionId,
    p_reel_id: reelId,
    p_type: type,
    p_quantity: Number(quantity),
    p_user: user || 'System',
  });

  if (error) {
    console.error('Error deleting reel transaction:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('Delete reel transaction RPC did not complete successfully.');
  }

  try {
    await recomputeReelLedgerAndBalance(reelId, user);
  } catch (e) {
    console.warn('Ledger recompute after delete:', e);
  }

  await logActivity({
    user,
    action: 'Delete Reel Transaction',
    entity: 'reelTransactions',
    referenceId: transactionId,
  });

  return true;
};

async function updateOrReplaceReelTransaction(
  existingTxRow: Record<string, any>,
  patch: Record<string, any>
): Promise<void> {
  const txId = existingTxRow?.firestore_document_id;
  if (!txId) return;

  const { data: updatedRows, error: updateErr } = await supabase
    .from('reel_transactions')
    .update(patch)
    .eq('firestore_document_id', txId)
    .select('firestore_document_id');

  if (!updateErr && updatedRows && updatedRows.length > 0) {
    return;
  }

  // Fallback when RLS blocks UPDATE on reel_transactions (only SELECT + INSERT + DELETE granted)
  const cleanOriginal = Object.fromEntries(
    Object.entries(existingTxRow).filter(([k]) => !k.startsWith('_'))
  );
  const { error: delErr } = await supabase
    .from('reel_transactions')
    .delete()
    .eq('firestore_document_id', txId);

  if (delErr) {
    throw delErr;
  }

  const nextRow = {
    ...cleanOriginal,
    ...patch,
    firestore_document_id: txId,
    synced_at: new Date().toISOString(),
  };

  const { error: insErr } = await supabase
    .from('reel_transactions')
    .insert(nextRow);

  if (insErr) {
    await supabase.from('reel_transactions').insert(cleanOriginal);
    throw insErr;
  }
}

export const updateReelTransactionDate = async (
  transactionId: string,
  newDate: string,
  user: string = 'System'
): Promise<void> => {
  const normalizedDate = normalizeIsoDate(newDate);

  const { error } = await supabase.rpc('update_reel_transaction_date', {
    p_transaction_id: transactionId,
    p_new_date: normalizedDate,
    p_user: user,
  });

  if (error) {
    // Fallback via direct update or replace if RPC is missing
    const { data: txRow, error: fetchErr } = await supabase
      .from('reel_transactions')
      .select('*')
      .eq('firestore_document_id', transactionId)
      .maybeSingle();

    if (fetchErr || !txRow) {
      console.error('Error updating reel transaction date:', error);
      throw error;
    }

    const now = new Date().toISOString();
    await updateOrReplaceReelTransaction(txRow, {
      transaction_date: normalizedDate,
      updated_at: now,
      updated_by: user,
      raw_data: {
        ...(txRow.raw_data ?? {}),
        date: normalizedDate,
        updatedAt: now,
        updatedBy: user,
      },
    });
  }

  await logActivity({
    user,
    action: 'Updated Transaction Date',
    entity: 'reelTransactions',
    referenceId: transactionId,
  });
};

export const updateReelInwardDate = async (
  reelId: string,
  newDate: string,
  user: string = 'System'
): Promise<void> => {
  const normalizedDate = normalizeIsoDate(newDate);
  const now = new Date().toISOString();

  const existingRow = await getRawReelRow(reelId);
  const rawData = {
    ...(existingRow.raw_data ?? {}),
    inwardDate: normalizedDate,
    updatedAt: now,
    updatedBy: user,
  };

  const { error } = await supabase
    .from('reels')
    .update({
      inward_date: normalizedDate,
      updated_at: now,
      updated_by: user,
      raw_data: rawData,
    })
    .eq('firestore_document_id', reelId);

  if (error) {
    console.error('Error updating reel inward date:', error);
    throw error;
  }
};

export const unfreezeReel = async (reelId: string, user: string = 'System'): Promise<boolean> => {
  const existing = await getRawReelRow(reelId);
  const now = new Date().toISOString();
  const rawData = {
    ...(existing.raw_data ?? {}),
    reservedForJC: null,
    updatedAt: now,
  };

  const { error } = await supabase
    .from('reels')
    .update({
      reserved_for_jc: null,
      updated_at: now,
      raw_data: rawData,
    })
    .eq('firestore_document_id', reelId);

  if (error) {
    console.error('Error unfreezing reel:', error);
    throw error;
  }

  return true;
};

export const deleteReel = async (reelId: string, user: string = 'System'): Promise<boolean> => {
  const existing = await getRawReelRow(reelId);
  const weight = Number(existing.weight ?? existing.raw_data?.weight) || 0;
  const currentBalance = Number(existing.current_balance ?? existing.raw_data?.currentBalance) || 0;
  const consumed = Math.max(0, weight - currentBalance);
  const activeReserved = Number(existing.active_reserved_weight ?? existing.raw_data?.activeReservedWeight) || 0;
  const reservedForJc = existing.reserved_for_jc || existing.raw_data?.reservedForJC;

  if (consumed > 0.1) {
    throw new Error(`Cannot delete reel ${existing.reel_number}: It has already been consumed (${consumed.toFixed(1)} Kg) in production.`);
  }

  if (activeReserved > 0.1 || reservedForJc) {
    throw new Error(`Cannot delete reel ${existing.reel_number}: It is currently reserved for a Job Card.`);
  }

  const now = new Date().toISOString();

  // 1. Soft delete the reel
  const { error: reelError } = await supabase
    .from('reels')
    .update({
      is_archived: true,
      updated_at: now,
      updated_by: user,
      raw_data: {
        ...(existing.raw_data || {}),
        isArchived: true,
        deletedAt: now,
        deletedBy: user,
      }
    })
    .eq('firestore_document_id', reelId);

  if (reelError) {
    console.error('Error archiving reel:', reelError);
    throw reelError;
  }

  // 2. Soft delete transactions for this reel
  const { error: txError } = await supabase
    .from('reel_transactions')
    .update({
      is_archived: true,
      updated_at: now,
      updated_by: user,
    })
    .eq('reel_id', reelId);

  if (txError) {
    console.error('Error archiving reel transactions:', txError);
  }

  await logActivity({
    user,
    action: 'Deleted Reel',
    entity: 'reels',
    referenceId: reelId,
  });

  return true;
};

export const deleteMultipleReels = async (
  reelIds: string[],
  user: string = 'System'
): Promise<{ successCount: number; errors: string[] }> => {
  let successCount = 0;
  const errors: string[] = [];

  for (const id of reelIds) {
    try {
      await deleteReel(id, user);
      successCount++;
    } catch (err: any) {
      errors.push(err.message || `Failed to delete reel ${id}`);
    }
  }

  return { successCount, errors };
};

export interface UpdatePurchasedReelInput {
  reelId: string;
  reelNumber: string;
  paperType: string;
  reelSize: number | string;
  bf: string;
  gsm: number | string;
  rate: number;
  weight: number;
  inwardDate: string;
  supplierName?: string;
  manufacturerName?: string;
  consumedWeight?: number;
}

export const updatePurchasedReel = async (
  input: UpdatePurchasedReelInput,
  user: string = 'System'
): Promise<boolean> => {
  const normalizedDate = normalizeIsoDate(input.inwardDate);
  const cleanReelNo = (input.reelNumber || '').trim().toUpperCase();
  const weight = Math.round(Number(input.weight));
  const rate = Number(input.rate) || 0;
  const gsm = Number(input.gsm) || 0;
  const reelSize = Number(input.reelSize) || 0;
  const bf = String(input.bf || '').trim();
  const paperType = (input.paperType || '').trim();
  const supplierName = (input.supplierName || '').trim();
  const manufacturerName = (input.manufacturerName || '').trim();

  // Try RPC first
  const { data: rpcSuccess, error: rpcError } = await supabase.rpc('update_purchased_reel', {
    p_reel_id: input.reelId,
    p_reel_number: cleanReelNo,
    p_paper_type: paperType,
    p_reel_size: reelSize,
    p_bf: bf,
    p_gsm: gsm,
    p_rate: rate,
    p_weight: weight,
    p_inward_date: normalizedDate,
    p_supplier_name: supplierName,
    p_manufacturer_name: manufacturerName,
    p_user: user,
    p_consumed_weight: input.consumedWeight !== undefined ? Number(input.consumedWeight) : null,
  });

  if (!rpcError && rpcSuccess === true) {
    await logActivity({
      user,
      action: 'Updated Purchased Reel',
      entity: 'reels',
      referenceId: input.reelId,
      details: `Reel #${cleanReelNo}, Weight: ${weight} Kg, Date: ${normalizedDate}`,
    });
    return true;
  }

  // Fallback: Direct database updates if RPC is not present or failed
  console.warn('RPC update_purchased_reel failed or not found, falling back to direct update:', rpcError?.message);

  const existingRow = await getRawReelRow(input.reelId);
  const existingReel = mapReelRow(existingRow);
  const existingConsumed = Math.max(0, (Number(existingReel.weight) || 0) - (Number(existingReel.currentBalance) || 0));

  let newConsumed = existingConsumed;
  if (input.consumedWeight !== undefined) {
    newConsumed = Math.max(0, Math.min(weight, Number(input.consumedWeight)));
  } else if ((Number(existingReel.currentBalance) || 0) <= 0) {
    // Reel was previously completely consumed, so whole new weight goes to consumption
    newConsumed = weight;
  } else {
    newConsumed = Math.max(0, Math.min(weight, existingConsumed));
  }

  const newBalance = Math.max(0, weight - newConsumed);
  const now = new Date().toISOString();

  const columns = {
    reel_number: cleanReelNo,
    paper_type: paperType,
    reel_size: reelSize,
    bf: bf,
    gsm: gsm,
    rate: rate,
    weight: weight,
    consumed_weight: newConsumed,
    current_balance: newBalance,
    supplier_name: supplierName || null,
    supplier: supplierName || null,
    manufacturer_name: manufacturerName || null,
    inward_date: normalizedDate,
    updated_at: now,
    updated_by: user,
  };

  const rawData = {
    ...(existingRow.raw_data ?? {}),
    reelNumber: cleanReelNo,
    paperType,
    reelSize,
    bf,
    gsm,
    rate,
    weight,
    currentBalance: newBalance,
    supplierName: supplierName || null,
    manufacturerName: manufacturerName || null,
    inwardDate: normalizedDate,
    updatedAt: now,
    updatedBy: user,
  };

  const { error: reelUpdateError } = await supabase
    .from('reels')
    .update({ ...columns, raw_data: rawData })
    .eq('firestore_document_id', input.reelId);

  if (reelUpdateError) {
    console.error('Error updating reel:', reelUpdateError);
    throw reelUpdateError;
  }

  // Update INWARD transaction (uses updateOrReplace fallback when RLS blocks UPDATE)
  const { data: txList } = await supabase
    .from('reel_transactions')
    .select('*')
    .eq('reel_id', input.reelId)
    .eq('type', 'INWARD')
    .eq('is_archived', false)
    .limit(1);

  if (txList && txList.length > 0) {
    const inwardRow = txList[0];
    const txRaw = inwardRow.raw_data || {};
    await updateOrReplaceReelTransaction(inwardRow, {
      reel_number: cleanReelNo,
      quantity: weight,
      remaining_balance: weight,
      transaction_date: normalizedDate,
      updated_at: now,
      updated_by: user,
      raw_data: {
        ...txRaw,
        reelNumber: cleanReelNo,
        quantity: weight,
        remainingBalance: weight,
        date: normalizedDate,
        updatedAt: now,
        updatedBy: user,
      },
    });
  }

  // Update OUTWARD transaction(s) automatically (uses updateOrReplace fallback when RLS blocks UPDATE)
  const { data: outwardTxs } = await supabase
    .from('reel_transactions')
    .select('*')
    .eq('reel_id', input.reelId)
    .eq('type', 'OUTWARD')
    .eq('is_archived', false)
    .order('transaction_date', { ascending: false });

  if (outwardTxs && outwardTxs.length > 0) {
    const oldOutwardSum = outwardTxs.reduce((sum, t) => sum + (Number(t.quantity) || 0), 0);
    const outwardDiff = newConsumed - oldOutwardSum;

    if (outwardDiff !== 0) {
      const latestTx = outwardTxs[0];
      const currentTxQty = Number(latestTx.quantity) || 0;
      const updatedLatestQty = Math.max(0, currentTxQty + outwardDiff);
      const txRaw = latestTx.raw_data || {};

      await updateOrReplaceReelTransaction(latestTx, {
        quantity: updatedLatestQty,
        remaining_balance: newBalance,
        reel_number: cleanReelNo,
        updated_at: now,
        updated_by: user,
        raw_data: {
          ...txRaw,
          quantity: updatedLatestQty,
          remainingBalance: newBalance,
          reelNumber: cleanReelNo,
          updatedAt: now,
          updatedBy: user,
        },
      });
    }

    // Sync reel_number across any remaining outward transactions if reel number changed
    for (const txRow of outwardTxs) {
      if (txRow.reel_number !== cleanReelNo) {
        await updateOrReplaceReelTransaction(txRow, {
          reel_number: cleanReelNo,
          updated_at: now,
          updated_by: user,
          raw_data: {
            ...(txRow.raw_data ?? {}),
            reelNumber: cleanReelNo,
            updatedAt: now,
            updatedBy: user,
          },
        });
      }
    }
  }

  await logActivity({
    user,
    action: 'Updated Purchased Reel',
    entity: 'reels',
    referenceId: input.reelId,
    details: `Reel #${cleanReelNo}, Weight: ${weight} Kg, Date: ${normalizedDate}`,
  });

  return true;
};

export const updateMultipleReelsRate = async (
  updates: { id: string; rate: number }[],
  user: string = 'System'
): Promise<{ success: boolean; updatedCount: number }> => {
  if (updates.length === 0) return { success: true, updatedCount: 0 };
  const now = new Date().toISOString();

  const batchSize = 20;
  for (let i = 0; i < updates.length; i += batchSize) {
    const chunk = updates.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async ({ id, rate }) => {
        const { data: existing } = await supabase
          .from('reels')
          .select('raw_data')
          .eq('firestore_document_id', id)
          .maybeSingle();

        const existingRaw = existing?.raw_data || {};
        const updatedRaw = {
          ...existingRaw,
          rate,
          updatedBy: user,
          updatedAt: now,
        };

        const { error } = await supabase
          .from('reels')
          .update({
            rate,
            updated_by: user,
            updated_at: now,
            raw_data: updatedRaw,
          })
          .eq('firestore_document_id', id);

        if (error) {
          console.error(`Error updating rate for reel ${id}:`, error);
          throw error;
        }
      })
    );
  }

  await logActivity({
    user,
    action: 'Bulk Rate Update',
    entity: 'reels',
    count: updates.length,
    details: `Updated rate for ${updates.length} reel(s)`,
  });

  return { success: true, updatedCount: updates.length };
};

/**
 * Reconciles active_reserved_weight on all reels against all active job cards
 * ('PENDING', 'PENDING APPROVAL', 'IN_PROCESS').
 */
export const reconcileActiveReelReservations = async (): Promise<number> => {
  const { data, error } = await supabase.rpc('reconcile_active_reel_reservations');
  if (error) {
    console.error('Error reconciling reel reservations:', error);
    throw error;
  }
  return Number(data) || 0;
};

/**
 * Admin action: Releases the reservation of a specific reel from a Job Card.
 * Removes the reel from the Job Card's layer allocation and recomputes active reservations.
 */
export const unreserveReelFromJobCard = async (
  reelId: string,
  reelNumber: string,
  jobCardId: string,
  user: string = 'System'
): Promise<void> => {
  // 1. Fetch current job card
  const { data: jcRow, error: jcErr } = await supabase
    .from('job_cards')
    .select('firestore_document_id, job_card_no, status, is_archived, product_snapshot, raw_data')
    .eq('firestore_document_id', jobCardId)
    .single();

  if (jcErr || !jcRow) {
    throw new Error('Target Job Card not found: ' + (jcErr?.message || ''));
  }

  const rawData = (jcRow.raw_data || {}) as Record<string, any>;
  const currentSnapshot = (jcRow.product_snapshot || rawData.productSnapshot || {}) as Record<string, any>;
  const layers = Array.isArray(currentSnapshot.layers) ? currentSnapshot.layers : [];

  let releasedWeight = 0;
  const updatedLayers = layers.map((layer: any) => {
    const layerAllocReels = Array.isArray(layer.allocatedReels) ? layer.allocatedReels : [];

    // Filter out matching allocated reel
    const remainingReels = layerAllocReels.filter((r: any) => {
      const matchId = reelId && r.reelId === reelId;
      const matchNum = reelNumber && String(r.reelNumber).trim().toUpperCase() === String(reelNumber).trim().toUpperCase();
      if (matchId || matchNum) {
        releasedWeight += Number(r.allocatedWeight) || 0;
        return false;
      }
      return true;
    });

    const newLayer = { ...layer, allocatedReels: remainingReels };

    // Also check and clear legacy fields
    const legMatchId = reelId && layer.allocatedReelId === reelId;
    const legMatchNum = reelNumber && String(layer.allocatedReelNumber).trim().toUpperCase() === String(reelNumber).trim().toUpperCase();
    if (legMatchId || legMatchNum) {
      releasedWeight += Number(layer.allocatedReelWeight) || 0;
      delete newLayer.allocatedReelId;
      delete newLayer.allocatedReelNumber;
      delete newLayer.allocatedReelWeight;
    }

    return newLayer;
  });

  const updatedSnapshot = {
    ...currentSnapshot,
    layers: updatedLayers,
  };

  // 2. Call execute_job_card_transaction RPC to atomically update job card and adjust reel active_reserved_weight
  const { error: rpcError } = await supabase.rpc('execute_job_card_transaction', {
    p_job_id: jobCardId,
    p_new_payload: { productSnapshot: updatedSnapshot },
    p_user: user || 'System',
    p_is_create: false,
  });

  if (rpcError) {
    console.error('Error executing job card unreserve transaction:', rpcError);
    throw rpcError;
  }

  // 3. Reconcile to ensure 100% database consistency
  try {
    await reconcileActiveReelReservations();
  } catch (recErr) {
    console.warn('Reconcile RPC warning after unreserve:', recErr);
  }

  // 4. Log activity
  await logActivity({
    user: user || 'System',
    action: 'Unreserved Reel',
    entity: 'reels',
    referenceId: reelId || reelNumber,
    details: `Admin released reservation of reel #${reelNumber} (${Math.round(releasedWeight)} Kg) from Job Card #${jcRow.job_card_no}`,
  });
};

/**
 * Admin action: Clears orphaned reservation on a reel where active_reserved_weight > 0
 * but no active Job Card references it.
 */
export const clearOrphanedReelReservation = async (
  reelId: string,
  reelNumber: string,
  user: string = 'System'
): Promise<void> => {
  // First run reconcile
  try {
    await reconcileActiveReelReservations();
  } catch (err) {
    console.warn('Reconcile RPC failed, proceeding to direct update:', err);
  }

  // Fetch current state
  const { data: reelRow } = await supabase
    .from('reels')
    .select('firestore_document_id, reel_number, active_reserved_weight, raw_data')
    .eq('firestore_document_id', reelId)
    .single();

  if (reelRow && Number(reelRow.active_reserved_weight) > 0) {
    const now = new Date().toISOString();
    const updatedRaw = {
      ...((reelRow.raw_data || {}) as Record<string, any>),
      activeReservedWeight: 0,
      updatedBy: user,
      updatedAt: now,
    };

    await supabase
      .from('reels')
      .update({
        active_reserved_weight: 0,
        updated_by: user,
        updated_at: now,
        raw_data: updatedRaw,
      })
      .eq('firestore_document_id', reelId);
  }

  await logActivity({
    user: user || 'System',
    action: 'Cleared Orphaned Reel Lock',
    entity: 'reels',
    referenceId: reelId,
    details: `Admin cleared orphaned lock on reel #${reelNumber}`,
  });
};

/**
 * Automatically releases all reel reservations for a Job Card when DPR weights are filled and saved.
 * Sets the Job Card status to COMPLETED and recomputes all active reel reservations across the system.
 */
export const unreserveAllReelsForJobCard = async (
  jobCardId: string,
  jobCardNo?: string,
  user: string = 'System'
): Promise<void> => {
  const { data: jcRow, error: jcErr } = await supabase
    .from('job_cards')
    .select('firestore_document_id, job_card_no, status, is_archived, deleted_at, raw_data')
    .eq('firestore_document_id', jobCardId)
    .single();

  if (jcErr || !jcRow) {
    console.warn('Target Job Card not found for unreserving reels:', jcErr);
    return;
  }

  // Never restore or mark a deleted/archived job card as COMPLETED
  if (jcRow.status === 'DELETED' || jcRow.is_archived || jcRow.deleted_at) {
    return;
  }

  const rawData = (jcRow.raw_data || {}) as Record<string, any>;
  const now = new Date().toISOString();

  // 1. Mark Job Card as COMPLETED if active
  if (jcRow.status !== 'COMPLETED') {
    await supabase
      .from('job_cards')
      .update({
        status: 'COMPLETED',
        completed_at: now,
        completed_by: user,
        completion_status: 'COMPLETED',
        updated_at: now,
        updated_by: user,
        raw_data: {
          ...rawData,
          status: 'COMPLETED',
          completedAt: now,
          completedBy: user,
          completionStatus: 'COMPLETED',
          updatedAt: now,
          updatedBy: user,
        },
      })
      .eq('firestore_document_id', jobCardId);
  }

  // 2. Reconcile active reel reservations (COMPLETED job cards are automatically excluded)
  try {
    await reconcileActiveReelReservations();
  } catch (recErr) {
    console.warn('Reconcile RPC warning during auto-unreserve:', recErr);
  }

  // 3. Clear any direct reserved_for_jc matching this job card
  const jcNumber = jobCardNo || jcRow.job_card_no;
  if (jcNumber) {
    try {
      const { data: matchedReels } = await supabase
        .from('reels')
        .select('firestore_document_id, reel_number, raw_data')
        .or(`reserved_for_jc.eq.${jcNumber},reserved_for_jc.eq.${jobCardId}`);

      if (matchedReels && matchedReels.length > 0) {
        for (const r of matchedReels) {
          const rRaw = r.raw_data || {};
          await supabase
            .from('reels')
            .update({
              reserved_for_jc: null,
              active_reserved_weight: 0,
              updated_at: now,
              updated_by: user,
              raw_data: {
                ...rRaw,
                reservedForJC: null,
                activeReservedWeight: 0,
                updatedAt: now,
                updatedBy: user,
              },
            })
            .eq('firestore_document_id', r.firestore_document_id);
        }
      }
    } catch (e) {
      console.warn('Error clearing reel reserved_for_jc:', e);
    }
  }

  await logActivity({
    user,
    action: 'Auto-Unreserved Job Card Reels',
    entity: 'reels',
    referenceId: jobCardId,
    details: `Reels unreserved for Job Card #${jcNumber} upon DPR weight entry in Job Costing.`,
  });
};



