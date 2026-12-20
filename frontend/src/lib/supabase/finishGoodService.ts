import { supabase } from './config';
import { logActivity } from './activityLogService';

export interface FinishGood {
  id: string;
  productId: string;
  productName: string;
  customerId: string;
  customerName: string;
  openingQty: number;
  inQty: number;
  outQty: number;
  closingBalance: number;
  nonMovingBalance: number;
  rate: number;
  createdAt?: string | null;
  updatedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  isArchived?: boolean;
}

export interface FinishGoodTransaction {
  id: string;
  finishGoodId: string;
  type: 'IN' | 'OUT';
  category: 'REGULAR' | 'REJECTED' | 'DISPATCH' | 'NON-MOVING' | 'ADJUSTMENT' | 'CORRECTION' | string;
  quantity: number;
  remainingBalance?: number;
  rate?: number;
  date: string;
  referenceId?: string | null;
  referenceNo?: string | null;
  invoiceNo?: string | null;
  customerName?: string | null;
  productName?: string | null;
  remarks?: string | null;
  place?: string | null;
  transporterName?: string | null;
  vehicleNo?: string | null;
  vehicleSize?: string | null;
  freight?: number;
  holding?: number;
  point?: string | null;
  others?: string | null;
  receivingStatus?: 'PENDING' | 'RECEIVED' | null;
  receivingConfirmedAt?: string | null;
  receivingConfirmedBy?: string | null;
  performedBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  isArchived?: boolean;
}

export interface FinishGoodInwardPayload {
  productId: string;
  productName: string;
  customerId: string;
  customerName: string;
  quantity: number;
  category: 'REGULAR' | 'REJECTED';
  date: string;
  rate: number;
  jobCardAllocations?: { jobCardId: string; quantity: number }[];
}

export interface FinishGoodOutwardPayload {
  productId: string;
  quantity: number;
  category: 'DISPATCH' | 'NON-MOVING';
  poId?: string;
}

export interface LogisticsPayload {
  date: string;
  invoiceNo: string;
  place: string;
  transporterName: string;
  vehicleNo: string;
  vehicleSize: string;
  freight: number;
  holding: number;
  point: string;
  others: string;
}

type FinishGoodRow = {
  firestore_document_id: string;
  product_id: string | null;
  product_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  opening_qty: number | string | null;
  in_qty: number | string | null;
  out_qty: number | string | null;
  closing_balance: number | string | null;
  non_moving_balance: number | string | null;
  rate: number | string | null;
  is_archived: boolean | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  raw_data: Record<string, any> | null;
};

type FinishGoodTransactionRow = {
  firestore_document_id: string;
  finish_good_id: string | null;
  type: string | null;
  category: string | null;
  quantity: number | string | null;
  remaining_balance: number | string | null;
  rate: number | string | null;
  transaction_date: string | null;
  reference_id: string | null;
  reference_no: string | null;
  invoice_no: string | null;
  place: string | null;
  transporter_name: string | null;
  vehicle_no: string | null;
  vehicle_size: string | null;
  freight: number | string | null;
  holding: number | string | null;
  point: string | null;
  others: string | null;
  receiving_status: string | null;
  receiving_confirmed_at: string | null;
  receiving_confirmed_by: string | null;
  performed_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  is_archived: boolean | null;
  raw_data: Record<string, any> | null;
};

const FINISH_GOOD_SELECT_COLUMNS = [
  'firestore_document_id',
  'product_id',
  'product_name',
  'customer_id',
  'customer_name',
  'opening_qty',
  'in_qty',
  'out_qty',
  'closing_balance',
  'non_moving_balance',
  'rate',
  'is_archived',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'raw_data',
].join(', ');

const FINISH_GOOD_TRANSACTION_SELECT_COLUMNS = [
  'firestore_document_id',
  'finish_good_id',
  'type',
  'category',
  'quantity',
  'remaining_balance',
  'rate',
  'transaction_date',
  'reference_id',
  'reference_no',
  'invoice_no',
  'place',
  'transporter_name',
  'vehicle_no',
  'vehicle_size',
  'freight',
  'holding',
  'point',
  'others',
  'receiving_status',
  'receiving_confirmed_at',
  'receiving_confirmed_by',
  'performed_by',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'is_archived',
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

function sanitizeForJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mapFinishGoodRow(row: FinishGoodRow): FinishGood {
  const rawData = row.raw_data ?? {};

  return {
    id: row.firestore_document_id,
    productId: row.product_id ?? rawData.productId ?? row.firestore_document_id,
    productName: row.product_name ?? rawData.productName ?? '',
    customerId: row.customer_id ?? rawData.customerId ?? '',
    customerName: row.customer_name ?? rawData.customerName ?? '',
    openingQty: toNumber(row.opening_qty ?? rawData.openingQty),
    inQty: toNumber(row.in_qty ?? rawData.inQty),
    outQty: toNumber(row.out_qty ?? rawData.outQty),
    closingBalance: toNumber(row.closing_balance ?? rawData.closingBalance),
    nonMovingBalance: toNumber(row.non_moving_balance ?? rawData.nonMovingBalance),
    rate: toNumber(row.rate ?? rawData.rate),
    createdAt: row.created_at ?? rawData.createdAt ?? null,
    updatedAt: row.updated_at ?? rawData.updatedAt ?? null,
    createdBy: row.created_by ?? rawData.createdBy ?? null,
    updatedBy: row.updated_by ?? rawData.updatedBy ?? null,
    isArchived: row.is_archived ?? rawData.isArchived ?? false,
  };
}

function mapFinishGoodTransactionRow(row: FinishGoodTransactionRow): FinishGoodTransaction {
  const rawData = row.raw_data ?? {};

  return {
    id: row.firestore_document_id,
    finishGoodId: row.finish_good_id ?? rawData.finishGoodId ?? '',
    type: (row.type as FinishGoodTransaction['type'] | null) ?? 'IN',
    category: (row.category as FinishGoodTransaction['category'] | null) ?? 'REGULAR',
    quantity: toNumber(row.quantity ?? rawData.quantity),
    remainingBalance: row.remaining_balance == null && rawData.remainingBalance == null
      ? undefined
      : toNumber(row.remaining_balance ?? rawData.remainingBalance),
    rate: row.rate == null && rawData.rate == null ? undefined : toNumber(row.rate ?? rawData.rate),
    date: row.transaction_date ?? rawData.date ?? '',
    referenceId: row.reference_id ?? rawData.referenceId ?? null,
    referenceNo: row.reference_no ?? rawData.referenceNo ?? null,
    invoiceNo: row.invoice_no ?? rawData.invoiceNo ?? null,
    place: row.place ?? rawData.place ?? null,
    transporterName: row.transporter_name ?? rawData.transporterName ?? null,
    vehicleNo: row.vehicle_no ?? rawData.vehicleNo ?? null,
    vehicleSize: row.vehicle_size ?? rawData.vehicleSize ?? null,
    freight: row.freight == null && rawData.freight == null ? undefined : toNumber(row.freight ?? rawData.freight),
    holding: row.holding == null && rawData.holding == null ? undefined : toNumber(row.holding ?? rawData.holding),
    point: row.point ?? rawData.point ?? null,
    others: row.others ?? rawData.others ?? null,
    receivingStatus: (row.receiving_status as FinishGoodTransaction['receivingStatus'] | null) ?? rawData.receivingStatus ?? null,
    receivingConfirmedAt: row.receiving_confirmed_at ?? rawData.receivingConfirmedAt ?? null,
    receivingConfirmedBy: row.receiving_confirmed_by ?? rawData.receivingConfirmedBy ?? null,
    performedBy: row.performed_by ?? rawData.performedBy ?? null,
    customerName: (row as any).customer_name ?? rawData.customerName ?? null,
    productName: (row as any).product_name ?? rawData.productName ?? null,
    remarks: (row as any).remarks ?? rawData.remarks ?? null,
    createdAt: row.created_at ?? rawData.createdAt ?? null,
    updatedAt: row.updated_at ?? rawData.updatedAt ?? null,
    createdBy: row.created_by ?? rawData.createdBy ?? null,
    updatedBy: row.updated_by ?? rawData.updatedBy ?? null,
    isArchived: row.is_archived ?? rawData.isArchived ?? false,
  };
}

export const getFinishGoods = async (): Promise<FinishGood[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('finish_goods')
      .select(FINISH_GOOD_SELECT_COLUMNS)
      .eq('is_archived', false)
      .order('customer_name', { ascending: true, nullsFirst: false })
      .order('product_name', { ascending: true, nullsFirst: false })
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching finish goods:', error);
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

  return allData.map((row) => mapFinishGoodRow(row as unknown as FinishGoodRow));
};

export const getFinishGoodTransactions = async (): Promise<FinishGoodTransaction[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('finish_good_transactions')
      .select(FINISH_GOOD_TRANSACTION_SELECT_COLUMNS)
      .eq('is_archived', false)
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching finish good transactions:', error);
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

  return allData.map((row) => mapFinishGoodTransactionRow(row as unknown as FinishGoodTransactionRow));
};

export const getOutwardFreightTransactions = async (): Promise<FinishGoodTransaction[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('finish_good_transactions')
      .select(FINISH_GOOD_TRANSACTION_SELECT_COLUMNS)
      .eq('is_archived', false)
      .eq('type', 'OUT')
      .range(from, from + step - 1);

    if (error) {
      console.error('Error fetching outward freight transactions:', error);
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

  return allData.map((row) => mapFinishGoodTransactionRow(row as unknown as FinishGoodTransactionRow));
};

export const executeFinishGoodInwardTransaction = async (
  payloads: FinishGoodInwardPayload[],
  user: string
) => {
  try {
    const rpcPayloads = sanitizeForJson(payloads.map((payload) => ({
      ...payload,
      transactionId: crypto.randomUUID(),
    })));

    const { data, error } = await supabase.rpc('execute_finish_good_inward_transaction', {
      p_payloads: rpcPayloads,
      p_user: user || 'System',
    });

    if (error) {
      console.error('Error executing Finish Goods Inward:', error);
      throw error;
    }

    if (data !== true) {
      throw new Error('Finish Goods inward RPC did not complete successfully.');
    }

    await logActivity({
      user,
      action: 'Finish Goods Bulk Inward',
      entity: 'finishGoods',
      referenceId: 'BULK',
    });

    return true;
  } catch (error) {
    console.error('Error executing Finish Goods Inward:', error);
    throw error;
  }
};

export const initializeOpeningBalances = async (
  payloads: FinishGoodInwardPayload[],
  user: string
) => {
  try {
    for (const payload of payloads) {
      // Get existing
      const { data: existing } = await supabase
        .from('finish_goods')
        .select('*')
        .eq('firestore_document_id', payload.productId)
        .maybeSingle();
      
      if (existing) {
        // Adjust opening qty and closing/non-moving balance
        const diff = payload.quantity - Number(existing.opening_qty || 0);
        
        let newClosing = Number(existing.closing_balance || 0);
        let newNonMoving = Number(existing.non_moving_balance || 0);

        if (payload.category === 'REJECTED') {
          newNonMoving += diff;
        } else {
          newClosing += diff;
        }
        
        await supabase.from('finish_goods').update({
          opening_qty: payload.quantity,
          closing_balance: newClosing,
          non_moving_balance: newNonMoving,
          updated_by: user,
          updated_at: new Date().toISOString()
        }).eq('firestore_document_id', payload.productId);
      } else {
        // Create new
        await supabase.from('finish_goods').insert({
          firestore_document_id: payload.productId,
          product_id: payload.productId,
          product_name: payload.productName,
          customer_id: payload.customerId,
          customer_name: payload.customerName,
          opening_qty: payload.quantity,
          in_qty: 0,
          out_qty: 0,
          closing_balance: payload.category === 'REJECTED' ? 0 : payload.quantity,
          non_moving_balance: payload.category === 'REJECTED' ? payload.quantity : 0,
          rate: payload.rate,
          created_by: user,
          updated_by: user,
          raw_data: {},
          is_archived: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        });
      }
    }

    await logActivity({
      user,
      action: `Set Opening Balances for ${payloads.length} items`,
      entity: 'finishGoods',
      referenceId: 'BULK_OPENING',
    });

    return true;
  } catch (error) {
    console.error('Error initializing opening balances:', error);
    throw error;
  }
};

export const executeFinishGoodOutwardTransaction = async (
  logistics: LogisticsPayload,
  payloads: FinishGoodOutwardPayload[],
  user: string
) => {
  try {
    const rpcPayloads = sanitizeForJson(payloads.map((payload) => ({
      ...payload,
      transactionId: crypto.randomUUID(),
    })));
    const rpcLogistics = sanitizeForJson(logistics);

    const { data, error } = await supabase.rpc('execute_finish_good_outward_transaction', {
      p_logistics: rpcLogistics,
      p_payloads: rpcPayloads,
      p_user: user || 'System',
    });

    if (error) {
      console.error('Error executing Finish Goods Outward:', error);
      throw error;
    }

    if (data !== true) {
      throw new Error('Finish Goods outward RPC did not complete successfully.');
    }

    for (const payload of payloads) {
      if (payload.category !== 'DISPATCH') continue;
      
      let qtyToDeduct = payload.quantity;
      if (qtyToDeduct <= 0) continue;

      let openPOs: any[] = [];

      if (payload.poId) {
        const { data: poRow } = await supabase.from('purchase_orders').select('*').eq('firestore_document_id', payload.poId).single();
        if (poRow) openPOs.push(poRow);
      }

      // Fetch other open POs for this exact item in case dispatch qty exceeds selected PO balance
      const { data: allPoRows } = await supabase
        .from('purchase_orders')
        .select('*')
        .eq('is_archived', false)
        .in('status', ['OPEN', 'PARTIAL', 'open', 'partial'])
        .order('po_date', { ascending: true, nullsFirst: false });
      
      if (allPoRows && allPoRows.length > 0) {
        const targetId = (payload.productId || '').trim().toLowerCase();
        const cleanTarget = targetId.replace(/palin/g, 'plain').replace(/[^a-z0-9]/g, '');
        const targetDimMatch = targetId.match(/\d+[\s]*[x*×][\s]*\d+([\s]*[x*×][\s]*\d+)?/);
        const targetDim = targetDimMatch ? targetDimMatch[0].replace(/[\s*×]/g, 'x') : '';

        const siblingPOs = allPoRows.filter(p => {
          if (payload.poId && p.firestore_document_id === payload.poId) return false; // already first
          const bal = (Number(p.order_qty) || 0) + (Number(p.in_qty) || 0) - (Number(p.out_qty) || 0);
          if (bal <= 0) return false;
          const pName = (p.product_name || '').trim().toLowerCase();
          const pRaw = (p.product_id_raw || '').trim().toLowerCase();
          const pRes = (p.resolved_product_id || '').trim().toLowerCase();
          const cleanPName = pName.replace(/palin/g, 'plain').replace(/[^a-z0-9]/g, '');
          const pDimMatch = pName.match(/\d+[\s]*[x*×][\s]*\d+([\s]*[x*×][\s]*\d+)?/);
          const pDim = pDimMatch ? pDimMatch[0].replace(/[\s*×]/g, 'x') : '';
          
          const isExact = p.firestore_document_id === payload.productId || pRaw === targetId || pRes === targetId || (pName && pName === targetId);
          if (isExact) return true;
          if (cleanTarget && cleanPName && cleanTarget === cleanPName) return true;
          if (targetDim && pDim && targetDim === pDim) return true;
          return false;
        });

        openPOs.push(...siblingPOs);
      }

      for (const po of openPOs) {
         if (qtyToDeduct <= 0) break;
         
         const orderQty = Number(po.order_qty) || 0;
         const inQty = Number(po.in_qty) || 0;
         const outQty = Number(po.out_qty) || 0;
         let currentBal = orderQty + inQty - outQty;
         if (currentBal < 0) currentBal = 0;
         if (currentBal === 0) continue; 
         
         const deduction = Math.min(qtyToDeduct, currentBal);
         if (deduction <= 0) continue;
         
         const newOutQty = outQty + deduction;
         const newBal = orderQty + inQty - newOutQty;
         const newStatus = (newBal <= 0 || po.status === 'CLOSED') ? 'CLOSED' : 'PARTIAL';
         
         await supabase.from('purchase_orders').update({
           out_qty: newOutQty,
           status: newStatus,
           updated_at: new Date().toISOString(),
           updated_by: user,
           raw_data: { ...(po.raw_data || {}), outQty: newOutQty, status: newStatus }
         }).eq('firestore_document_id', po.firestore_document_id);
         
         await supabase.from('po_transactions').insert({
            firestore_document_id: crypto.randomUUID(),
            po_id: po.firestore_document_id,
            type: 'OUT',
            quantity: deduction,
            transaction_date: logistics.date || new Date().toISOString(),
            remarks: `Auto-dispatch from Invoice ${logistics.invoiceNo || 'N/A'}`,
            reference_id: logistics.invoiceNo,
            performed_by: user,
            created_at: new Date().toISOString()
         });
         
         qtyToDeduct -= deduction;
      }
    }

    await logActivity({
      user,
      action: 'Finish Goods Bulk Outward',
      entity: 'finishGoods',
      referenceId: logistics.invoiceNo || 'BULK_OUT',
    });

    return true;
  } catch (error) {
    console.error('Error executing Finish Goods Outward:', error);
    throw error;
  }
};

export const deleteFinishGoodTransaction = async (
  transactionId: string,
  finishGoodId: string,
  type: 'IN' | 'OUT',
  category: string,
  quantity: number,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('delete_finish_good_transaction', {
      p_transaction_id: transactionId,
      p_finish_good_id: finishGoodId || null,
      p_type: type,
      p_category: category,
      p_quantity: quantity,
      p_user: user || 'System',
    });

    if (error) {
      console.error('Error deleting Finish Good transaction:', error);
      throw error;
    }

    if (data !== true) {
      throw new Error('Finish Good transaction delete RPC did not complete successfully.');
    }

    await logActivity({
      user,
      action: 'Delete Finish Good Transaction',
      entity: 'finishGoodTransactions',
      referenceId: transactionId,
    });

    return true;
  } catch (error) {
    console.error('Error deleting Finish Good transaction:', error);
    throw error;
  }
};

// ── Reset ALL Finish Goods data (for fresh import) ───────────────────────────
// WARNING: This permanently deletes ALL finish_good_transactions and finish_goods.
// Use only before a fresh bulk import.
export const resetAllFinishGoods = async (user: string): Promise<{ deletedTransactions: number; deletedFGs: number }> => {
  // Step 1: Delete all transactions first (FK constraint)
  const { count: txCount, error: txError } = await supabase
    .from('finish_good_transactions')
    .delete({ count: 'exact' })
    .neq('firestore_document_id', '__NEVER_MATCH__'); // delete all

  if (txError) {
    console.error('Error resetting finish_good_transactions:', txError);
    throw txError;
  }

  // Step 2: Delete all finish_goods records
  const { count: fgCount, error: fgError } = await supabase
    .from('finish_goods')
    .delete({ count: 'exact' })
    .neq('firestore_document_id', '__NEVER_MATCH__'); // delete all

  if (fgError) {
    console.error('Error resetting finish_goods:', fgError);
    throw fgError;
  }

  await logActivity({
    user,
    action: `⚠️ RESET ALL Finish Goods — ${txCount ?? 0} transactions + ${fgCount ?? 0} FG records deleted before fresh import`,
    entity: 'finishGoods',
    referenceId: 'RESET_ALL',
  });

  return { deletedTransactions: txCount ?? 0, deletedFGs: fgCount ?? 0 };
};

export const markFreightReceived = async (invoiceNo: string, user: string) => {
  try {
    const { data, error } = await supabase.rpc('mark_finish_good_freight_received', {
      p_invoice_no: invoiceNo,
      p_user: user || 'System',
    });

    if (error) {
      console.error('Error marking freight as received:', error);
      throw error;
    }

    if ((data ?? 0) === 0) {
      return true;
    }

    await logActivity({
      user,
      action: 'Mark Freight Received',
      entity: 'finishGoodTransactions',
      referenceId: invoiceNo,
    });

    return true;
  } catch (error) {
    console.error('Error marking freight as received:', error);
    throw error;
  }
};

export const executeProductionCompletionTransaction = async (
  jobId: string,
  newJobCardPayload: Record<string, any>,
  _oldJobCard: any,
  fgPayload: FinishGoodInwardPayload,
  user: string
) => {
  try {
    const rpcFgPayload = sanitizeForJson({
      ...fgPayload,
      transactionId: crypto.randomUUID(),
    });
    const rpcJobPayload = sanitizeForJson(newJobCardPayload);

    const { data, error } = await supabase.rpc('execute_production_completion_transaction', {
      p_job_id: jobId,
      p_new_job_card_payload: rpcJobPayload,
      p_fg_payload: rpcFgPayload,
      p_user: user || 'System',
    });

    if (error) {
      console.error('Error executing atomic production completion:', error);
      throw error;
    }

    if (data !== true) {
      throw new Error('Production completion RPC did not complete successfully.');
    }

    await logActivity({
      user,
      action: 'Production Completed (Atomic)',
      entity: 'jobCards',
      referenceId: jobId,
    });

    return true;
  } catch (error) {
    console.error('Error executing atomic production completion:', error);
    throw error;
  }
};

export const createTradingFinishGood = async (
  customerName: string,
  productName: string,
  user: string
): Promise<FinishGood> => {
  const id = crypto.randomUUID();
  // Using pseudo IDs for trading goods as they might not exist in the regular product/customer tables.
  const customerId = `TRADING_CUST_${crypto.randomUUID()}`;
  const productId = `TRADING_PROD_${crypto.randomUUID()}`;
  
  const payload = {
    firestore_document_id: id,
    customer_id: customerId,
    customer_name: customerName,
    product_id: productId,
    product_name: productName,
    opening_qty: 0,
    in_qty: 0,
    out_qty: 0,
    closing_balance: 0,
    non_moving_balance: 0,
    rate: 0,
    is_archived: false,
    created_at: new Date().toISOString(),
    created_by: user,
    updated_at: new Date().toISOString(),
    updated_by: user,
    raw_data: {},
  };

  const { data, error } = await supabase
    .from('finish_goods')
    .insert(payload)
    .select(FINISH_GOOD_SELECT_COLUMNS)
    .single();

  if (error) {
    console.error('Error creating trading finish good:', error);
    throw error;
  }

  await logActivity({
    user,
    action: 'Create Trading Finish Good',
    entity: 'finishGoods',
    referenceId: id,
  });

  return mapFinishGoodRow(data as any as FinishGoodRow);
};

export const updateFinishGoodTransactionDate = async (
  transactionId: string,
  newDate: string,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('update_finish_good_transaction_date', {
      p_transaction_id: transactionId,
      p_new_date: newDate,
      p_user: user || 'System'
    });

    if (error) {
      console.error('Error updating transaction date:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Updated transaction date to ${newDate}`,
      entity: 'finishGoodTransactions',
      referenceId: transactionId,
    });

    return true;
  } catch (error) {
    console.error('Error updating transaction date:', error);
    throw error;
  }
};

export interface FreightRecordPayload {
  invoiceNo: string;
  newInvoiceNo?: string;
  date: string;
  customerName?: string;
  transporterName?: string;
  place?: string;
  vehicleNo?: string;
  vehicleSize?: string;
  freight: number;
  holding?: number;
  point?: string | number;
  others?: string | number;
  receivingStatus?: string;
}

export const updateFreightRecord = async (
  payload: FreightRecordPayload,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('update_finish_good_freight_record', {
      p_invoice_no: payload.invoiceNo,
      p_new_invoice_no: payload.newInvoiceNo || payload.invoiceNo,
      p_date: payload.date,
      p_customer_name: payload.customerName || '',
      p_transporter_name: payload.transporterName || '',
      p_place: payload.place || '',
      p_vehicle_no: payload.vehicleNo || '',
      p_vehicle_size: payload.vehicleSize || '',
      p_freight: payload.freight || 0,
      p_holding: payload.holding || 0,
      p_point: String(payload.point || '0'),
      p_others: String(payload.others || '0'),
      p_receiving_status: payload.receivingStatus || 'PENDING',
      p_user: user || 'System'
    });

    if (error) {
      console.error('Error updating freight record:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Updated Freight Charges for Invoice ${payload.invoiceNo}`,
      entity: 'finishGoodTransactions',
      referenceId: payload.invoiceNo,
    });

    return true;
  } catch (error) {
    console.error('Error updating freight record:', error);
    throw error;
  }
};

export const addFreightRecord = async (
  payload: FreightRecordPayload,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('add_finish_good_freight_record', {
      p_invoice_no: payload.invoiceNo,
      p_date: payload.date,
      p_customer_name: payload.customerName || '',
      p_transporter_name: payload.transporterName || '',
      p_place: payload.place || '',
      p_vehicle_no: payload.vehicleNo || '',
      p_vehicle_size: payload.vehicleSize || '',
      p_freight: payload.freight || 0,
      p_holding: payload.holding || 0,
      p_point: String(payload.point || '0'),
      p_others: String(payload.others || '0'),
      p_receiving_status: payload.receivingStatus || 'PENDING',
      p_user: user || 'System'
    });

    if (error) {
      console.error('Error adding freight record:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Added Freight Record for Invoice ${payload.invoiceNo}`,
      entity: 'finishGoodTransactions',
      referenceId: payload.invoiceNo,
    });

    return data;
  } catch (error) {
    console.error('Error adding freight record:', error);
    throw error;
  }
};

export const deleteFreightRecord = async (
  invoiceNo: string,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('delete_finish_good_freight_record', {
      p_invoice_no: invoiceNo,
      p_user: user || 'System'
    });

    if (error) {
      console.error('Error deleting freight record:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Deleted Freight Record for Invoice ${invoiceNo}`,
      entity: 'finishGoodTransactions',
      referenceId: invoiceNo,
    });

    return true;
  } catch (error) {
    console.error('Error deleting freight record:', error);
    throw error;
  }
};

export interface FinishGoodAdjustmentPayload {
  finishGoodId: string;
  rate?: number;
  closingBalance?: number;
  nonMovingBalance?: number;
  openingQty?: number;
  remarks?: string;
}

export const adjustFinishGoodStockAndRate = async (
  payload: FinishGoodAdjustmentPayload,
  user: string
) => {
  try {
    const { data, error } = await supabase.rpc('adjust_finish_good_stock_and_rate', {
      p_finish_good_id: payload.finishGoodId,
      p_new_rate: payload.rate !== undefined ? payload.rate : null,
      p_new_closing_balance: payload.closingBalance !== undefined ? payload.closingBalance : null,
      p_new_non_moving_balance: payload.nonMovingBalance !== undefined ? payload.nonMovingBalance : null,
      p_new_opening_qty: payload.openingQty !== undefined ? payload.openingQty : null,
      p_remarks: payload.remarks || 'Stock/Rate Adjustment',
      p_user: user || 'System'
    });

    if (error) {
      console.error('Error adjusting finish good stock and rate:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Adjusted Stock/Rate for Finish Good ${payload.finishGoodId}`,
      entity: 'finishGoods',
      referenceId: payload.finishGoodId,
    });

    return data;
  } catch (error) {
    console.error('Error adjusting finish good stock and rate:', error);
    throw error;
  }
};

/**
 * Automatically synchronizes a rate change from Dispatch Planning across
 * both Master Data (products table) and Finish Goods (finish_goods table).
 * Uses Postgres RPC adjust_finish_good_stock_and_rate to bypass RLS restrictions on finish_goods.
 * Preserves rate history so past dates retain their historical rates!
 */
export const syncProductRateAcrossSystem = async (
  itemName: string,
  newRate: number,
  customerName?: string,
  effectiveDate?: string,
  user: string = 'System'
): Promise<{ success: boolean; updatedProducts: number; updatedFinishGoods: number }> => {
  const normalizedName = (itemName || '').trim();
  const rateNum = Number(newRate);
  if (!normalizedName || isNaN(rateNum) || rateNum < 0) {
    return { success: false, updatedProducts: 0, updatedFinishGoods: 0 };
  }

  const now = new Date().toISOString();
  const effDate = effectiveDate || now.split('T')[0];
  let updatedProducts = 0;
  let updatedFinishGoods = 0;

  try {
    // 1. Find matching product(s) in products table
    let { data: matchedProds } = await supabase
      .from('products')
      .select('firestore_document_id, item_name, customer_name, raw_data, actual_costing, created_at')
      .ilike('item_name', normalizedName);

    // If no exact match, try wildcard search
    if (!matchedProds || matchedProds.length === 0) {
      const { data: wildcardProds } = await supabase
        .from('products')
        .select('firestore_document_id, item_name, customer_name, raw_data, actual_costing, created_at')
        .ilike('item_name', `%${normalizedName}%`);
      matchedProds = wildcardProds;
    }

    const productIds: string[] = [];

    if (matchedProds && matchedProds.length > 0) {
      for (const prod of matchedProds) {
        productIds.push(prod.firestore_document_id);
        const raw = prod.raw_data || {};

        // Manage rateHistory chronologically
        const history: Array<{ rate: number; effectiveDate: string; changedAt?: string; changedBy?: string }> = 
          Array.isArray(raw.rateHistory) ? [...raw.rateHistory] : [];

        // If history is empty and previous rate existed, preserve baseline historical rate
        const prevRate = Number(prod.actual_costing || raw.rate || raw.customerRate || 0);
        if (history.length === 0 && prevRate > 0 && prevRate !== rateNum) {
          const baseDate = (prod.created_at || '2026-08-01').split('T')[0];
          history.push({
            rate: prevRate,
            effectiveDate: baseDate,
            changedAt: prod.created_at || now,
            changedBy: 'System'
          });
        }

        // Check if an entry for this exact effectiveDate already exists
        const existingIdx = history.findIndex(h => h.effectiveDate === effDate);
        if (existingIdx >= 0) {
          history[existingIdx].rate = rateNum;
          history[existingIdx].changedAt = now;
          history[existingIdx].changedBy = user;
        } else {
          history.push({
            rate: rateNum,
            effectiveDate: effDate,
            changedAt: now,
            changedBy: user
          });
        }

        // Sort ascending by effectiveDate
        history.sort((a, b) => (a.effectiveDate || '').localeCompare(b.effectiveDate || ''));

        // Check if the new rate is for today/future or latest effective date
        const isLatest = history[history.length - 1].effectiveDate <= effDate;

        raw.rateHistory = history;
        raw.effectiveDate = effDate;
        raw.updatedAt = now;
        raw.updatedBy = user;

        if (isLatest) {
          raw.customerRate = rateNum;
          raw.rate = rateNum;
          raw.actualCosting = rateNum;
        }

        const updatePayload: any = {
          raw_data: raw,
          updated_at: now,
          updated_by: user,
        };

        if (isLatest) {
          updatePayload.actual_costing = rateNum;
        }

        const { error: prodErr } = await supabase
          .from('products')
          .update(updatePayload)
          .eq('firestore_document_id', prod.firestore_document_id);

        if (!prodErr) updatedProducts++;
      }
    }

    // 2. Find matching finish_goods using multiple safe queries (avoiding PostgREST .or() syntax pitfalls)
    const fgMap = new Map<string, any>();

    // A. By matched product IDs
    if (productIds.length > 0) {
      const { data: byProdId } = await supabase
        .from('finish_goods')
        .select('firestore_document_id, product_id, product_name, customer_name, rate')
        .in('product_id', productIds);
      (byProdId || []).forEach(fg => fgMap.set(fg.firestore_document_id, fg));

      const { data: byDocId } = await supabase
        .from('finish_goods')
        .select('firestore_document_id, product_id, product_name, customer_name, rate')
        .in('firestore_document_id', productIds);
      (byDocId || []).forEach(fg => fgMap.set(fg.firestore_document_id, fg));
    }

    // B. By exact product_name
    const { data: byExactName } = await supabase
      .from('finish_goods')
      .select('firestore_document_id, product_id, product_name, customer_name, rate')
      .ilike('product_name', normalizedName);
    (byExactName || []).forEach(fg => fgMap.set(fg.firestore_document_id, fg));

    // C. By wildcard product_name
    const { data: byWildcardName } = await supabase
      .from('finish_goods')
      .select('firestore_document_id, product_id, product_name, customer_name, rate')
      .ilike('product_name', `%${normalizedName}%`);
    (byWildcardName || []).forEach(fg => fgMap.set(fg.firestore_document_id, fg));

    // 3. Update each matched finish_good using adjust_finish_good_stock_and_rate RPC
    for (const [fgId, fg] of fgMap.entries()) {
      try {
        const { error: rpcErr } = await supabase.rpc('adjust_finish_good_stock_and_rate', {
          p_finish_good_id: fgId,
          p_new_rate: rateNum,
          p_new_closing_balance: null,
          p_new_non_moving_balance: null,
          p_new_opening_qty: null,
          p_remarks: `Rate sync from Dispatch Planning (Eff: ${effDate})`,
          p_user: user || 'Dispatch Planning'
        });

        if (!rpcErr) {
          updatedFinishGoods++;
        } else {
          console.error(`RPC error updating FG ${fgId}:`, rpcErr);
        }
      } catch (e) {
        console.error(`Exception calling RPC for FG ${fgId}:`, e);
      }
    }

    if (updatedProducts > 0 || updatedFinishGoods > 0) {
      await logActivity({
        user,
        action: `Auto-synced rate to ₹${rateNum} (Effective: ${effDate}) for "${normalizedName}" across Master Data (${updatedProducts}) & Finish Goods (${updatedFinishGoods})`,
        entity: 'products',
        referenceId: normalizedName,
      });
    }

    return { success: true, updatedProducts, updatedFinishGoods };
  } catch (err) {
    console.error('Error auto-syncing rate across system:', err);
    return { success: false, updatedProducts, updatedFinishGoods };
  }
};

/**
 * Merges a legacy / unmatched Finish Good row (and all of its transactions)
 * into an Active Master Data product (`targetProduct`).
 * - If the target Active product already has a finish_goods row, balances are combined.
 * - Otherwise a new finish_goods row keyed by targetProduct.id is created first.
 * - All finish_good_transactions are re-pointed to the target finish_good_id.
 * - The old legacy finish_goods row is soft-archived with zeroed balances.
 */
export const mergeFinishGoodToActiveProduct = async (
  legacyFg: FinishGood,
  targetProduct: {
    id: string;
    itemName: string;
    customerId?: string;
    customerName?: string;
    actualCosting?: number;
    rate?: number;
  },
  user: string = 'System'
): Promise<void> => {
  const oldId = legacyFg.id;
  const targetId = targetProduct.id;
  const now = new Date().toISOString();

  if (!oldId || !targetId) {
    throw new Error('Both source Finish Good and target Active Product IDs are required.');
  }

  // Case 1: Same ID — just refresh canonical Active Master Data names
  if (oldId === targetId) {
    const { data: existingRow, error: fetchErr } = await supabase
      .from('finish_goods')
      .select('*')
      .eq('firestore_document_id', oldId)
      .single();

    if (fetchErr) throw fetchErr;

    const { error: updErr } = await supabase
      .from('finish_goods')
      .update({
        product_id: targetId,
        product_name: targetProduct.itemName,
        customer_id: targetProduct.customerId || existingRow.customer_id || '',
        customer_name: targetProduct.customerName || existingRow.customer_name || '',
        updated_by: user,
        updated_at: now,
        raw_data: {
          ...(existingRow.raw_data || {}),
          productId: targetId,
          productName: targetProduct.itemName,
          customerId: targetProduct.customerId || existingRow.customer_id || '',
          customerName: targetProduct.customerName || existingRow.customer_name || '',
          updatedBy: user,
          updatedAt: now,
        },
      })
      .eq('firestore_document_id', oldId);

    if (updErr) throw updErr;
    return;
  }

  // 1. Load exact old row + check if target Active FG row already exists
  const [{ data: oldRow, error: oldErr }, { data: existingTargetByDoc }, { data: existingTargetByProd }] =
    await Promise.all([
      supabase.from('finish_goods').select('*').eq('firestore_document_id', oldId).single(),
      supabase
        .from('finish_goods')
        .select('*')
        .eq('firestore_document_id', targetId)
        .eq('is_archived', false)
        .maybeSingle(),
      supabase
        .from('finish_goods')
        .select('*')
        .eq('product_id', targetId)
        .eq('is_archived', false)
        .maybeSingle(),
    ]);

  if (oldErr || !oldRow) {
    throw oldErr || new Error('Source Finish Good row not found.');
  }

  const existingTarget = existingTargetByDoc || existingTargetByProd;
  const targetFgDocId = existingTarget ? existingTarget.firestore_document_id : targetId;

  const oldOpening = toNumber(oldRow.opening_qty);
  const oldIn = toNumber(oldRow.in_qty);
  const oldOut = toNumber(oldRow.out_qty);
  const oldClosing = toNumber(oldRow.closing_balance);
  const oldNonMoving = toNumber(oldRow.non_moving_balance);
  const oldRate = toNumber(oldRow.rate);

  if (existingTarget) {
    const newOpening = toNumber(existingTarget.opening_qty) + oldOpening;
    const newIn = toNumber(existingTarget.in_qty) + oldIn;
    const newOut = toNumber(existingTarget.out_qty) + oldOut;
    const newClosing = toNumber(existingTarget.closing_balance) + oldClosing;
    const newNonMoving = toNumber(existingTarget.non_moving_balance) + oldNonMoving;
    const existingRate = toNumber(existingTarget.rate);
    const resolvedRate = existingRate > 0 ? existingRate : oldRate;

    const { error: updTargetErr } = await supabase
      .from('finish_goods')
      .update({
        product_id: targetId,
        product_name: targetProduct.itemName,
        customer_id: targetProduct.customerId || existingTarget.customer_id || oldRow.customer_id || '',
        customer_name: targetProduct.customerName || existingTarget.customer_name || oldRow.customer_name || '',
        opening_qty: newOpening,
        in_qty: newIn,
        out_qty: newOut,
        closing_balance: newClosing,
        non_moving_balance: newNonMoving,
        rate: resolvedRate,
        updated_by: user,
        updated_at: now,
        raw_data: {
          ...(existingTarget.raw_data || {}),
          productId: targetId,
          productName: targetProduct.itemName,
          customerId: targetProduct.customerId || existingTarget.customer_id || '',
          customerName: targetProduct.customerName || existingTarget.customer_name || '',
          openingQty: newOpening,
          inQty: newIn,
          outQty: newOut,
          closingBalance: newClosing,
          nonMovingBalance: newNonMoving,
          rate: resolvedRate,
          updatedBy: user,
          updatedAt: now,
        },
      })
      .eq('firestore_document_id', targetFgDocId);

    if (updTargetErr) throw updTargetErr;
  } else {
    // Check if an archived row exists with targetId so we unarchive/overwrite vs insert cleanly
    const { data: archivedTarget } = await supabase
      .from('finish_goods')
      .select('firestore_document_id')
      .eq('firestore_document_id', targetId)
      .maybeSingle();

    const resolvedRate =
      oldRate > 0 ? oldRate : Number(targetProduct.actualCosting || targetProduct.rate || 0);

    const newRowPayload = {
      product_id: targetId,
      product_name: targetProduct.itemName,
      customer_id: targetProduct.customerId || oldRow.customer_id || '',
      customer_name: targetProduct.customerName || oldRow.customer_name || '',
      opening_qty: oldOpening,
      in_qty: oldIn,
      out_qty: oldOut,
      closing_balance: oldClosing,
      non_moving_balance: oldNonMoving,
      rate: resolvedRate,
      is_archived: false,
      updated_by: user,
      updated_at: now,
      raw_data: {
        ...(oldRow.raw_data || {}),
        productId: targetId,
        productName: targetProduct.itemName,
        customerId: targetProduct.customerId || oldRow.customer_id || '',
        customerName: targetProduct.customerName || oldRow.customer_name || '',
        openingQty: oldOpening,
        inQty: oldIn,
        outQty: oldOut,
        closingBalance: oldClosing,
        nonMovingBalance: oldNonMoving,
        rate: resolvedRate,
        isArchived: false,
        updatedBy: user,
        updatedAt: now,
      },
    };

    if (archivedTarget) {
      const { error: unarchiveErr } = await supabase
        .from('finish_goods')
        .update(newRowPayload)
        .eq('firestore_document_id', targetId);
      if (unarchiveErr) throw unarchiveErr;
    } else {
      const { error: insErr } = await supabase.from('finish_goods').insert({
        firestore_document_id: targetId,
        ...newRowPayload,
        created_by: oldRow.created_by || user,
        created_at: oldRow.created_at || now,
      });
      if (insErr) throw insErr;
    }
  }

  // 2. Re-point all finish_good_transactions from oldId -> targetFgDocId
  const { data: txRows } = await supabase
    .from('finish_good_transactions')
    .select('*')
    .eq('finish_good_id', oldId);

  for (const txRow of txRows || []) {
    const nextRaw = {
      ...(txRow.raw_data || {}),
      finishGoodId: targetFgDocId,
      productId: targetId,
      productName: targetProduct.itemName,
      customerName: targetProduct.customerName || '',
      updatedAt: now,
      updatedBy: user,
    };

    const { data: updatedTx, error: updTxErr } = await supabase
      .from('finish_good_transactions')
      .update({
        finish_good_id: targetFgDocId,
        updated_at: now,
        updated_by: user,
        raw_data: nextRaw,
      })
      .eq('firestore_document_id', txRow.firestore_document_id)
      .select('firestore_document_id');

    if (updTxErr || !updatedTx || updatedTx.length === 0) {
      const cleanOrig = Object.fromEntries(
        Object.entries(txRow).filter(([k]) => !k.startsWith('_'))
      );
      const replacement = {
        ...cleanOrig,
        finish_good_id: targetFgDocId,
        updated_at: now,
        updated_by: user,
        raw_data: nextRaw,
      };
      const { error: delErr } = await supabase
        .from('finish_good_transactions')
        .delete()
        .eq('firestore_document_id', txRow.firestore_document_id);
      if (!delErr) {
        const { error: reInsErr } = await supabase
          .from('finish_good_transactions')
          .insert(replacement);
        if (reInsErr) {
          await supabase.from('finish_good_transactions').insert(cleanOrig);
          throw reInsErr;
        }
      } else {
        throw updTxErr || delErr;
      }
    }
  }

  // 3. Soft-archive old legacy finish_goods row with zeroed balances so it never shows or double-counts
  const { error: archErr } = await supabase
    .from('finish_goods')
    .update({
      opening_qty: 0,
      in_qty: 0,
      out_qty: 0,
      closing_balance: 0,
      non_moving_balance: 0,
      is_archived: true,
      updated_by: user,
      updated_at: now,
      raw_data: {
        ...(oldRow.raw_data || {}),
        mergedIntoProductId: targetId,
        mergedIntoFinishGoodId: targetFgDocId,
        mergedAt: now,
        mergedBy: user,
        isArchived: true,
      },
    })
    .eq('firestore_document_id', oldId);

  if (archErr) throw archErr;

  await logActivity({
    user,
    action: `Merged FG "${legacyFg.productName}" (${legacyFg.customerName || '-'}) → "${targetProduct.itemName}" (${targetProduct.customerName || '-'})`,
    entity: 'finishGoods',
    referenceId: targetFgDocId,
  });
};