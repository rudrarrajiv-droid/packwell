import { supabase } from './config';
import { logActivity } from './activityLogService';
import { deleteJobCardSoft, updateJobCard } from './jobCardService';
import { calculateLayerWeight, isHdpeLayer, calculateHdpeConsumption } from '../corrugationUtils';

export interface PurchaseOrder {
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
  status: 'OPEN' | 'PARTIAL' | 'CLOSED' | 'CANCELLED' | 'DELETED';
  history?: unknown;
  createdAt?: string | null;
  updatedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  deleteRemarks?: string | null;
  isArchived: boolean;
  raw_data?: Record<string, any> | null;
  rawData?: Record<string, any> | null;
}

export const getPurchaseOrderBalance = (po: PurchaseOrder): number => {
  if (po.status === 'CLOSED' || po.status === 'CANCELLED' || po.status === 'DELETED') return 0;
  const bal = po.orderQty + (po.inQty || 0) - (po.outQty || 0);
  return bal < 0 ? 0 : bal;
};

export interface POTransaction {
  id?: string;
  poId: string;
  type: 'IN' | 'OUT';
  quantity: number;
  date: string;
  remarks?: string;
  referenceId?: string;
  invoiceNo?: string;
  dcNo?: string;
  vehicleNo?: string;
  transporterName?: string;
  place?: string;
  freight?: number;
  performedBy: string;
  createdAt?: string | null;
}

type PurchaseOrderRow = {
  firestore_document_id: string;
  po_no: string | null;
  po_date_raw: string | null;
  po_date: string | null;
  delivery_date_raw: string | null;
  customer_id_raw: string | null;
  customer_name: string | null;
  resolved_customer_id: string | null;
  consignee: string | null;
  artwork_no: string | null;
  size: string | null;
  product_id_raw: string | null;
  product_name: string | null;
  resolved_product_id: string | null;
  rate: number | string | null;
  order_qty: number | string | null;
  in_qty: number | string | null;
  out_qty: number | string | null;
  status: string | null;
  history: unknown;
  is_archived: boolean | null;
  import_run_id: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  raw_data: Record<string, any> | null;
};

type POTransactionRow = {
  firestore_document_id: string;
  po_id: string | null;
  type: string | null;
  quantity: number | string | null;
  transaction_date: string | null;
  remarks: string | null;
  reference_id: string | null;
  performed_by: string | null;
  created_at: string | null;
  raw_data?: Record<string, any> | null;
};

type CreatePurchaseOrderInput = Omit<PurchaseOrder, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'>;

const PURCHASE_ORDER_SELECT_COLUMNS = [
  'firestore_document_id',
  'po_no',
  'po_date_raw',
  'po_date',
  'delivery_date_raw',
  'customer_id_raw',
  'customer_name',
  'resolved_customer_id',
  'consignee',
  'artwork_no',
  'size',
  'product_id_raw',
  'product_name',
  'resolved_product_id',
  'rate',
  'order_qty',
  'in_qty',
  'out_qty',
  'status',
  'history',
  'is_archived',
  'import_run_id',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'raw_data',
].join(', ');

const PO_TRANSACTION_SELECT_COLUMNS = [
  'firestore_document_id',
  'po_id',
  'type',
  'quantity',
  'transaction_date',
  'remarks',
  'reference_id',
  'performed_by',
  'created_at',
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

function parsePoDateToIsoDate(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const serialDays = Math.floor(Number(trimmed));
    if (!Number.isFinite(serialDays)) {
      return null;
    }
    const excelEpochUtcMs = Date.UTC(1899, 11, 30);
    return new Date(excelEpochUtcMs + serialDays * 86400000).toISOString().slice(0, 10);
  }

  return null;
}

function mapPurchaseOrderRow(row: PurchaseOrderRow): PurchaseOrder {
  const rawData = row.raw_data ?? {};

  return {
    id: row.firestore_document_id,
    poNo: row.po_no ?? rawData.poNo ?? '',
    poDate: row.po_date_raw ?? row.po_date ?? rawData.poDate ?? '',
    deliveryDate: row.delivery_date_raw ?? rawData.deliveryDate ?? '',
    customerId: row.customer_id_raw ?? row.resolved_customer_id ?? rawData.customerId ?? '',
    customerName: row.customer_name ?? rawData.customerName ?? '',
    consignee: row.consignee ?? rawData.consignee ?? '',
    productId: row.product_id_raw ?? row.resolved_product_id ?? rawData.productId ?? '',
    productName: row.product_name ?? rawData.productName ?? '',
    artworkNo: row.artwork_no ?? rawData.artworkNo ?? '',
    size: row.size ?? rawData.size ?? '',
    rate: toNumber(row.rate),
    orderQty: toNumber(row.order_qty),
    inQty: toNumber(row.in_qty),
    outQty: toNumber(row.out_qty),
    status: (row.status as PurchaseOrder['status'] | null) ?? 'OPEN',
    history: row.history ?? rawData.history ?? [],
    isArchived: row.is_archived ?? false,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: rawData.deletedAt ?? null,
    deletedBy: rawData.deletedBy ?? null,
    deleteRemarks: rawData.deleteRemarks ?? null,
    raw_data: rawData,
    rawData: rawData,
  };
}

function mapPOTransactionRow(row: POTransactionRow): POTransaction {
  const rawData = row.raw_data ?? {};
  const referenceId = row.reference_id ?? rawData.referenceId ?? undefined;
  const invoiceNo =
    rawData.invoiceNo ||
    (row.type === 'OUT' && referenceId && !String(referenceId).startsWith('PO-ADJ') ? String(referenceId) : undefined);

  return {
    id: row.firestore_document_id,
    poId: row.po_id ?? rawData.poId ?? '',
    type: (row.type as POTransaction['type'] | null) ?? 'IN',
    quantity: toNumber(row.quantity),
    date: row.transaction_date ?? rawData.date ?? '',
    remarks: row.remarks ?? rawData.remarks ?? '',
    referenceId,
    invoiceNo,
    dcNo: rawData.dcNo ?? undefined,
    vehicleNo: rawData.vehicleNo ?? undefined,
    transporterName: rawData.transporterName ?? undefined,
    place: rawData.place ?? undefined,
    freight: rawData.freight !== undefined ? toNumber(rawData.freight) : undefined,
    performedBy: row.performed_by ?? rawData.performedBy ?? 'System',
    createdAt: row.created_at ?? null,
  };
}

function buildPurchaseOrderInsertRow(
  purchaseOrder: CreatePurchaseOrderInput,
  user: string,
  options?: { id?: string; importRunId?: string | null }
) {
  const id = options?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const history = purchaseOrder.history ?? [];
  const normalizedStatus = purchaseOrder.status ?? 'OPEN';
  const row = {
    firestore_document_id: id,
    po_no: purchaseOrder.poNo,
    po_date_raw: purchaseOrder.poDate,
    po_date: parsePoDateToIsoDate(purchaseOrder.poDate),
    delivery_date_raw: purchaseOrder.deliveryDate,
    customer_id_raw: purchaseOrder.customerId,
    customer_name: purchaseOrder.customerName,
    resolved_customer_id: null,
    consignee: purchaseOrder.consignee,
    artwork_no: purchaseOrder.artworkNo,
    size: purchaseOrder.size,
    product_id_raw: purchaseOrder.productId,
    product_name: purchaseOrder.productName,
    resolved_product_id: null,
    rate: purchaseOrder.rate,
    order_qty: purchaseOrder.orderQty,
    in_qty: purchaseOrder.inQty,
    out_qty: purchaseOrder.outQty,
    status: normalizedStatus,
    history,
    is_archived: purchaseOrder.isArchived,
    import_run_id: options?.importRunId ?? null,
    created_by: user,
    updated_by: user,
    created_at: now,
    updated_at: now,
  };

  return {
    ...row,
    raw_data: {
      id,
      poNo: purchaseOrder.poNo,
      poDate: purchaseOrder.poDate,
      deliveryDate: purchaseOrder.deliveryDate,
      customerId: purchaseOrder.customerId,
      customerName: purchaseOrder.customerName,
      consignee: purchaseOrder.consignee,
      productId: purchaseOrder.productId,
      productName: purchaseOrder.productName,
      artworkNo: purchaseOrder.artworkNo,
      size: purchaseOrder.size,
      rate: purchaseOrder.rate,
      orderQty: purchaseOrder.orderQty,
      inQty: purchaseOrder.inQty,
      outQty: purchaseOrder.outQty,
      status: normalizedStatus,
      history,
      isArchived: purchaseOrder.isArchived,
      importRunId: options?.importRunId ?? null,
      createdBy: user,
      updatedBy: user,
      createdAt: now,
      updatedAt: now,
    },
  };
}

function purchaseOrderCompositeKey(purchaseOrder: Pick<PurchaseOrder, 'poNo' | 'productName' | 'deliveryDate' | 'orderQty'>): string {
  return (
    purchaseOrder.poNo +
    '_' +
    purchaseOrder.productName +
    '_' +
    (purchaseOrder.deliveryDate || '') +
    '_' +
    (purchaseOrder.orderQty || '')
  ).toLowerCase();
}

export const getPurchaseOrders = async (): Promise<PurchaseOrder[]> => {
  const { data, error } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('is_archived', false)
    .neq('status', 'DELETED');

  if (error) {
    console.error('Error fetching purchase orders:', error);
    throw error;
  }

  return (data || []).map((row) => mapPurchaseOrderRow(row as unknown as PurchaseOrderRow));
};

export const getDeletedPurchaseOrders = async (): Promise<PurchaseOrder[]> => {
  const { data, error } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('status', 'DELETED')
    .order('updated_at', { ascending: false, nullsFirst: false });

  if (error) {
    console.error('Error fetching deleted purchase orders:', error);
    throw error;
  }

  return (data || []).map((row) => mapPurchaseOrderRow(row as unknown as PurchaseOrderRow));
};

/**
 * Generates the next sequential PI number (PI-1, PI-2, PI-3...) across ALL purchase orders
 * (including deleted ones) so deleted PI numbers are never reused.
 */
export const getNextPINumber = async (): Promise<string> => {
  const [{ data: poRows, error: poErr }, { data: jcRows }] = await Promise.all([
    supabase.from('purchase_orders').select('po_no').ilike('po_no', 'PI-%'),
    supabase.from('job_cards').select('po_no').ilike('po_no', 'PI-%'),
  ]);

  if (poErr) {
    console.error('Error fetching PI numbers:', poErr);
  }

  let maxNum = 0;
  const extractMax = (rows: any[] | null | undefined) => {
    for (const r of rows || []) {
      const val = String(r.po_no || '').trim();
      const m = val.match(/^PI-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
  };

  extractMax(poRows);
  extractMax(jcRows);

  return `PI-${maxNum + 1}`;
};

export const getAllPOTransactions = async (): Promise<POTransaction[]> => {
  const { data, error } = await supabase
    .from('po_transactions')
    .select(PO_TRANSACTION_SELECT_COLUMNS)
    .order('created_at', { ascending: true, nullsFirst: true });

  if (error) {
    console.error('Error fetching PO transactions:', error);
    throw error;
  }

  return (data || []).map((row) => mapPOTransactionRow(row as unknown as POTransactionRow));
};

export const getPOTransactionsByPOId = async (poId: string): Promise<POTransaction[]> => {
  const { data, error } = await supabase
    .from('po_transactions')
    .select(PO_TRANSACTION_SELECT_COLUMNS)
    .eq('po_id', poId)
    .order('created_at', { ascending: true, nullsFirst: true });

  if (error) {
    console.error('Error fetching PO history:', error);
    throw error;
  }

  return (data || []).map((row) => mapPOTransactionRow(row as unknown as POTransactionRow));
};

export const getPendingPOsForCustomerAndProducts = async (customerId: string, productIds: string[]): Promise<PurchaseOrder[]> => {
  if (!customerId || productIds.length === 0) return [];

  const { data, error } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('is_archived', false)
    .eq('customer_id_raw', customerId)
    .in('product_id_raw', productIds)
    .in('status', ['OPEN', 'PARTIAL']);

  if (error) {
    console.error('Error fetching pending POs for items:', error);
    throw error;
  }

  return (data || []).map((row) => mapPurchaseOrderRow(row as unknown as PurchaseOrderRow));
};

export interface ExistingPOInfo {
  exists: boolean;
  poNo?: string;
  customerId?: string;
  customerName?: string;
  poDate?: string;
  consignee?: string;
  items: Array<{
    id?: string;
    productId: string;
    productName: string;
    orderQty: number;
    rate: number;
    deliveryDate: string;
  }>;
}

export const getExistingPOInfo = async (poNo: string): Promise<ExistingPOInfo | null> => {
  const normalizedPoNo = poNo.trim();
  if (!normalizedPoNo) return null;

  const { data, error } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('po_no', normalizedPoNo)
    .eq('is_archived', false);

  if (error) {
    console.error('Error checking existing PO info:', error);
    return null;
  }

  if (!data || data.length === 0) {
    return { exists: false, items: [] };
  }

  const mapped = data.map((row) => mapPurchaseOrderRow(row as unknown as PurchaseOrderRow));
  const first = mapped[0];

  return {
    exists: true,
    poNo: first.poNo,
    customerId: first.customerId,
    customerName: first.customerName,
    poDate: first.poDate,
    consignee: first.consignee,
    items: mapped.map(m => ({
      id: m.id,
      productId: m.productId,
      productName: m.productName,
      orderQty: m.orderQty,
      rate: m.rate,
      deliveryDate: m.deliveryDate
    }))
  };
};

export const purchaseOrderNumberExists = async (poNo: string): Promise<boolean> => {
  const normalizedPoNo = poNo.trim();

  const { data, error } = await supabase
    .from('purchase_orders')
    .select('firestore_document_id')
    .eq('po_no', normalizedPoNo)
    .eq('is_archived', false)
    .limit(1);

  if (error) {
    console.error('Error checking PO number:', error);
    throw error;
  }

  return (data || []).length > 0;
};

export const createPurchaseOrders = async (
  purchaseOrders: CreatePurchaseOrderInput[],
  user: string = 'System'
): Promise<{ successCount: number }> => {
  const rows = purchaseOrders.map((purchaseOrder) => buildPurchaseOrderInsertRow(purchaseOrder, user));

  const { error } = await supabase.from('purchase_orders').insert(rows);

  if (error) {
    console.error('Error creating purchase orders:', error);
    throw error;
  }

  // Auto-IN Transaction for each PO created
  const txRows = rows.map(r => ({
    firestore_document_id: crypto.randomUUID(),
    po_id: r.firestore_document_id,
    type: 'IN',
    quantity: r.order_qty,
    transaction_date: r.po_date_raw || r.po_date || new Date().toISOString(),
    remarks: 'Auto-IN on PO Creation',
    performed_by: user,
    created_at: new Date().toISOString(),
    raw_data: {}
  }));

  if (txRows.length > 0) {
    const { error: txError } = await supabase.from('po_transactions').insert(txRows);
    if (txError) console.error('Error creating auto-IN transactions:', txError);
  }

  if (rows.length > 0) {
    await logActivity({
      user,
      action: `Created Bulk PO ${purchaseOrders[0]?.poNo || ''} with ${rows.length} items`,
      entity: 'purchaseOrders',
      referenceId: purchaseOrders[0]?.poNo || undefined,
    });
  }

  return { successCount: rows.length };
};

export const executePOInTransaction = async (
  poId: string,
  quantity: number,
  date: string,
  remarks: string,
  user: string
): Promise<boolean> => {
  const { data, error } = await supabase.rpc('execute_po_in_transaction', {
    p_po_id: poId,
    p_transaction_id: crypto.randomUUID(),
    p_quantity: quantity,
    p_date: date,
    p_remarks: remarks || '',
    p_user: user || 'System',
  });

  if (error) {
    console.error('Error executing PO IN transaction:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('PO transaction RPC did not complete successfully.');
  }

  await logActivity({
    user,
    action: 'PO IN Transaction Recorded',
    entity: 'purchaseOrders',
    referenceId: poId,
  });

  return true;
};

export const importPurchaseOrdersBatch = async (
  purchaseOrdersToCreate: CreatePurchaseOrderInput[],
  runId: string,
  user: string = 'System'
): Promise<{ successCount: number; skippedCount: number; errors: string[] }> => {
  const existingPurchaseOrders = await getPurchaseOrders();
  const existingKeys = new Set(existingPurchaseOrders.map((purchaseOrder) => purchaseOrderCompositeKey(purchaseOrder)));
  const errors: string[] = [];
  let successCount = 0;
  let skippedCount = 0;

  const chunkSize = 500;
  for (let index = 0; index < purchaseOrdersToCreate.length; index += chunkSize) {
    const chunk = purchaseOrdersToCreate.slice(index, index + chunkSize);
    const rows = [];

    for (const purchaseOrder of chunk) {
      if (!purchaseOrder.poNo) {
        continue;
      }

      const uniqueKey = purchaseOrderCompositeKey(purchaseOrder);
      if (existingKeys.has(uniqueKey)) {
        skippedCount += 1;
        continue;
      }

      existingKeys.add(uniqueKey);
      rows.push(buildPurchaseOrderInsertRow(purchaseOrder, user, { importRunId: runId }));
    }

    if (rows.length === 0) {
      continue;
    }

    const { error } = await supabase.from('purchase_orders').insert(rows);
    if (error) {
      console.error('Error importing purchase orders batch:', error);
      errors.push(error.message);
      throw new Error('Batch import failed: ' + error.message);
    }

    // Auto-IN Transaction for each imported PO
    const txRows = rows.map(r => ({
      firestore_document_id: crypto.randomUUID(),
      po_id: r.firestore_document_id,
      type: 'IN',
      quantity: r.order_qty,
      transaction_date: r.po_date_raw || r.po_date || new Date().toISOString(),
      remarks: 'Auto-IN on PO Import',
      performed_by: user,
      created_at: new Date().toISOString(),
      raw_data: {}
    }));

    if (txRows.length > 0) {
      const { error: txError } = await supabase.from('po_transactions').insert(txRows);
      if (txError) console.error('Error creating auto-IN transactions for import:', txError);
    }

    successCount += rows.length;
  }

  if (successCount > 0) {
    await logActivity({
      user,
      action: `Bulk Imported ${successCount} POs (Run: ${runId})`,
      entity: 'purchaseOrders',
      referenceId: runId,
    });
  }

  return { successCount, skippedCount, errors };
};

export const updatePurchaseOrder = async (
  id: string,
  updates: Partial<PurchaseOrder>,
  user: string
): Promise<boolean> => {
  const { data: existingRow, error: fetchError } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('firestore_document_id', id)
    .maybeSingle();

  if (fetchError) {
    console.error('Error loading purchase order for update:', fetchError);
    throw fetchError;
  }

  if (!existingRow) {
    throw new Error('Purchase Order not found');
  }

  const existing = existingRow as unknown as PurchaseOrderRow;
  const now = new Date().toISOString();
  const currentPurchaseOrder = mapPurchaseOrderRow(existing);
  const nextPurchaseOrder: PurchaseOrder = {
    ...currentPurchaseOrder,
    ...updates,
    id,
    updatedAt: now,
    updatedBy: user,
  };

  // Auto-recalculate PO status when quantities change (unless explicitly CLOSED/CANCELLED/DELETED)
  const qtyFieldTouched =
    Object.prototype.hasOwnProperty.call(updates, 'orderQty') ||
    Object.prototype.hasOwnProperty.call(updates, 'inQty') ||
    Object.prototype.hasOwnProperty.call(updates, 'outQty');
  if (
    qtyFieldTouched &&
    !Object.prototype.hasOwnProperty.call(updates, 'status') &&
    currentPurchaseOrder.status !== 'CANCELLED' &&
    currentPurchaseOrder.status !== 'DELETED'
  ) {
    const newBal = (Number(nextPurchaseOrder.orderQty) || 0) + (Number(nextPurchaseOrder.inQty) || 0) - (Number(nextPurchaseOrder.outQty) || 0);
    const outQty = Number(nextPurchaseOrder.outQty) || 0;
    if (newBal <= 0 && (outQty > 0 || currentPurchaseOrder.status === 'CLOSED')) {
      nextPurchaseOrder.status = 'CLOSED';
    } else if (outQty > 0) {
      nextPurchaseOrder.status = 'PARTIAL';
    } else {
      nextPurchaseOrder.status = 'OPEN';
    }
    updates.status = nextPurchaseOrder.status;
  }

  const incomingRawData = (updates as any).raw_data || (updates as any).rawData || {};
  const rawData = {
    ...(existing.raw_data ?? {}),
    ...incomingRawData,
    ...(Object.prototype.hasOwnProperty.call(updates, 'poNo') ? { poNo: nextPurchaseOrder.poNo } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'poDate') ? { poDate: nextPurchaseOrder.poDate } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'deliveryDate') ? { deliveryDate: nextPurchaseOrder.deliveryDate } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'customerId') ? { customerId: nextPurchaseOrder.customerId } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'customerName') ? { customerName: nextPurchaseOrder.customerName } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'consignee') ? { consignee: nextPurchaseOrder.consignee } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'productId') ? { productId: nextPurchaseOrder.productId } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'productName') ? { productName: nextPurchaseOrder.productName } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'artworkNo') ? { artworkNo: nextPurchaseOrder.artworkNo } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'size') ? { size: nextPurchaseOrder.size } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'rate') ? { rate: nextPurchaseOrder.rate } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'orderQty') ? { orderQty: nextPurchaseOrder.orderQty } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'inQty') ? { inQty: nextPurchaseOrder.inQty } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'outQty') ? { outQty: nextPurchaseOrder.outQty } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'status') ? { status: nextPurchaseOrder.status } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'history') ? { history: nextPurchaseOrder.history ?? [] } : {}),
    ...(Object.prototype.hasOwnProperty.call(updates, 'isArchived') ? { isArchived: nextPurchaseOrder.isArchived } : {}),
    updatedAt: now,
    updatedBy: user,
  };

  // Explicit check for rmResolution deletion or assignment
  if (Object.prototype.hasOwnProperty.call(incomingRawData, 'rmResolution')) {
    if (incomingRawData.rmResolution === undefined || incomingRawData.rmResolution === null) {
      delete rawData.rmResolution;
    } else {
      rawData.rmResolution = incomingRawData.rmResolution;
    }
  }

  const updatePayload: Record<string, any> = {
    updated_by: user,
    updated_at: now,
    raw_data: rawData,
  };

  if (Object.prototype.hasOwnProperty.call(updates, 'poNo')) {
    updatePayload.po_no = nextPurchaseOrder.poNo;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'poDate')) {
    updatePayload.po_date_raw = nextPurchaseOrder.poDate;
    updatePayload.po_date = parsePoDateToIsoDate(nextPurchaseOrder.poDate);
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'deliveryDate')) {
    updatePayload.delivery_date_raw = nextPurchaseOrder.deliveryDate;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'customerId')) {
    updatePayload.customer_id_raw = nextPurchaseOrder.customerId;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'customerName')) {
    updatePayload.customer_name = nextPurchaseOrder.customerName;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'consignee')) {
    updatePayload.consignee = nextPurchaseOrder.consignee;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'productId')) {
    updatePayload.product_id_raw = nextPurchaseOrder.productId;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'productName')) {
    updatePayload.product_name = nextPurchaseOrder.productName;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'artworkNo')) {
    updatePayload.artwork_no = nextPurchaseOrder.artworkNo;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'size')) {
    updatePayload.size = nextPurchaseOrder.size;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'rate')) {
    updatePayload.rate = nextPurchaseOrder.rate;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'orderQty')) {
    updatePayload.order_qty = nextPurchaseOrder.orderQty;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'inQty')) {
    updatePayload.in_qty = nextPurchaseOrder.inQty;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'outQty')) {
    updatePayload.out_qty = nextPurchaseOrder.outQty;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'status')) {
    updatePayload.status = nextPurchaseOrder.status;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'history')) {
    updatePayload.history = nextPurchaseOrder.history ?? [];
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'isArchived')) {
    updatePayload.is_archived = nextPurchaseOrder.isArchived;
  }

  const { error } = await supabase
    .from('purchase_orders')
    .update(updatePayload)
    .eq('firestore_document_id', id);

  if (error) {
    console.error('Error updating purchase order:', error);
    throw error;
  }

  await logActivity({
    user,
    action: `Updated Purchase Order: ${updates.poNo || currentPurchaseOrder.poNo || id}`,
    entity: 'purchaseOrders',
    referenceId: id,
  });

  return true;
};

export interface POSyncOptions {
  oldOrderQty?: number;
  oldProductId?: string;
  syncJobCardIds?: string[];
  syncScheduleId?: string | null;
  selectedProduct?: any | null;
}

export const updatePurchaseOrderWithSync = async (
  id: string,
  updates: Partial<PurchaseOrder>,
  user: string,
  syncOptions: POSyncOptions = {}
): Promise<{ syncedSchedules: number; syncedJobCards: number; syncedJobCardQtys: number }> => {
  const poUpdates: Partial<PurchaseOrder> = { ...updates };
  const qtyOrProductChanged =
    (syncOptions.oldOrderQty !== undefined && Number(updates.orderQty) !== Number(syncOptions.oldOrderQty)) ||
    (syncOptions.oldProductId !== undefined && (updates.productId || '') !== (syncOptions.oldProductId || ''));

  if (qtyOrProductChanged) {
    poUpdates.rawData = {
      ...(updates.rawData || {}),
      rmResolution: null,
    };
  }

  await updatePurchaseOrder(id, poUpdates, user);

  let syncedSchedules = 0;
  let syncedJobCards = 0;
  let syncedJobCardQtys = 0;
  const now = new Date().toISOString();

  // 1. Sync Delivery Schedules linked to this PO
  try {
    const { data: schedules, error: schedErr } = await supabase
      .from('po_delivery_schedules')
      .select('id, status, scheduled_qty, dispatched_qty')
      .eq('po_id', id);

    if (!schedErr && schedules && schedules.length > 0) {
      for (const s of schedules) {
        if (s.status === 'CANCELLED') continue;
        const schedPatch: Record<string, any> = {
          updated_by: user,
          updated_at: now,
        };
        if (updates.poNo !== undefined) schedPatch.po_no = updates.poNo;
        if (updates.customerName !== undefined) schedPatch.customer_name = updates.customerName;
        if (updates.productId !== undefined) schedPatch.product_id = updates.productId;
        if (updates.productName !== undefined) schedPatch.product_name = updates.productName;

        if (
          syncOptions.syncScheduleId &&
          s.id === syncOptions.syncScheduleId &&
          s.status !== 'DISPATCHED' &&
          updates.orderQty !== undefined
        ) {
          schedPatch.scheduled_qty = Number(updates.orderQty) || 0;
        }

        const { error: updSchedErr } = await supabase
          .from('po_delivery_schedules')
          .update(schedPatch)
          .eq('id', s.id);
        if (!updSchedErr) syncedSchedules++;
      }
    }
  } catch (err) {
    console.warn('Could not sync PO delivery schedules (non-blocking):', err);
  }

  // 2. Sync linked Job Cards (metadata always; qty & paper specs for selected non-completed JCs)
  const { data: linkedJcs, error: jcErr } = await supabase
    .from('job_cards')
    .select('firestore_document_id, job_card_no, status, is_archived, deleted_at, order_qty, product_snapshot, raw_data')
    .eq('po_id_raw', id);

  if (!jcErr && linkedJcs && linkedJcs.length > 0) {
    const syncIdSet = new Set(syncOptions.syncJobCardIds || []);
    const newQty = Number(updates.orderQty) || 0;

    for (const row of linkedJcs) {
      if (row.status === 'DELETED' || row.is_archived || row.deleted_at) continue;

      const jcId = row.firestore_document_id;
      const isCompleted = String(row.status || '').toUpperCase() === 'COMPLETED';
      const jcUpdates: Record<string, any> = {};

      if (updates.poNo !== undefined) jcUpdates.poNo = updates.poNo;
      if (updates.customerId !== undefined && updates.customerId) jcUpdates.customerId = updates.customerId;
      if (updates.customerName !== undefined) jcUpdates.customerName = updates.customerName;
      if (updates.productId !== undefined && updates.productId) jcUpdates.productId = updates.productId;
      if (updates.productName !== undefined) jcUpdates.productName = updates.productName;

      if (!isCompleted && syncIdSet.has(jcId) && newQty > 0) {
        const prevSnap = (row.product_snapshot || row.raw_data?.productSnapshot || {}) as Record<string, any>;
        const prod = syncOptions.selectedProduct;
        const baseLayers = Array.isArray(prod?.layers) && prod.layers.length > 0
          ? prod.layers
          : (Array.isArray(prevSnap.layers) ? prevSnap.layers : []);

        const ups = Number(prod?.ups ?? prevSnap.ups) > 0 ? Number(prod?.ups ?? prevSnap.ups) : 1;
        const reelSize = Number(prod?.reelSize ?? prevSnap.reelSize) || 0;
        const cutSize = Number(prod?.cutSize ?? prevSnap.cutSize) || 0;
        const ply = Number(prod?.ply ?? prevSnap.ply ?? baseLayers.length) || 3;
        const flute = String(prod?.flute ?? prevSnap.flute ?? '');
        const noOfPaper = Math.ceil(newQty / ups);

        let totalWeight = 0;
        const recalculatedLayers = baseLayers.map((layer: any, idx: number) => {
          const prevLayer = Array.isArray(prevSnap.layers) ? prevSnap.layers[idx] : null;
          const preservedAlloc = (!prod || String(updates.productId || '') === String(syncOptions.oldProductId || ''))
            ? {
                ...(prevLayer?.allocatedReels ? { allocatedReels: prevLayer.allocatedReels } : {}),
                ...(prevLayer?.allocatedReelNumber ? { allocatedReelNumber: prevLayer.allocatedReelNumber } : {}),
                ...(prevLayer?.allocatedReelWeight !== undefined ? { allocatedReelWeight: prevLayer.allocatedReelWeight } : {}),
                ...(prevLayer?.allocatedWeight !== undefined ? { allocatedWeight: prevLayer.allocatedWeight } : {}),
              }
            : {};

          if (isHdpeLayer(layer)) {
            const hdpeCalc = calculateHdpeConsumption(cutSize, ups, newQty, reelSize);
            return {
              ...layer,
              ...preservedAlloc,
              layerName: layer.layerName || layer.name || `Layer ${idx + 1}`,
              gsm: 90,
              bf: '',
              unit: 'Mtr',
              perBoxConsumption: hdpeCalc.perBoxMtr,
              calculatedWeight: hdpeCalc.totalMtr,
              requiredWeight: hdpeCalc.totalMtr,
            };
          }

          const gsmVal = Number(layer.gsm) || 0;
          const w =
            reelSize > 0 && cutSize > 0 && gsmVal > 0 && noOfPaper > 0
              ? calculateLayerWeight(reelSize, cutSize, gsmVal, noOfPaper, layer, idx, flute)
              : 0;
          totalWeight += w;

          return {
            ...layer,
            ...preservedAlloc,
            layerName: layer.layerName || layer.name || `Layer ${idx + 1}`,
            gsm: gsmVal,
            unit: 'Kg',
            calculatedWeight: w,
            requiredWeight: w,
          };
        });

        totalWeight = Math.round(totalWeight * 100) / 100;
        const oneBoxWeight = newQty > 0 ? Math.round((totalWeight / newQty) * 100) / 100 : 0;

        jcUpdates.orderQty = newQty;
        jcUpdates.quantity = newQty;
        jcUpdates.totalWeight = totalWeight;
        jcUpdates.oneBoxWeight = oneBoxWeight;
        jcUpdates.paperQuantity = noOfPaper;
        jcUpdates.plyQuantity = noOfPaper;
        jcUpdates.productSnapshot = {
          ...prevSnap,
          ups,
          reelSize,
          cutSize,
          ply,
          flute,
          ...(prod ? {
            dimensions: {
              length: Number(prod.length ?? prevSnap.dimensions?.length ?? 0),
              width: Number(prod.width ?? prevSnap.dimensions?.width ?? 0),
              height: Number(prod.height ?? prevSnap.dimensions?.height ?? 0),
            },
          } : {}),
          layers: recalculatedLayers,
        };
        jcUpdates.costingData = null;
        // Mark as corrected so Job Costing uses recalculated requiredWeight instead of stale pre-sync allocatedReels
        jcUpdates.lastCorrectedBy = user || 'System';
        jcUpdates.lastCorrectedAt = new Date().toISOString();

        try {
          localStorage.removeItem(`packwell_job_costing_${jcId}`);
        } catch {
          // ignore storage errors
        }

        syncedJobCardQtys++;
      }

      if (Object.keys(jcUpdates).length > 0) {
        await updateJobCard(jcId, jcUpdates, user, {
          skipReelTransaction: true,
          log: true,
          logAction: 'PO_EDIT_SYNC',
        });
        syncedJobCards++;
      }
    }
  }

  return { syncedSchedules, syncedJobCards, syncedJobCardQtys };
};

export const deletePurchaseOrder = async (
  id: string,
  user: string,
  remarks: string = ''
): Promise<boolean> => {
  // 1. Fetch PO details so we can safely locate all linked Job Cards & preserve raw_data
  const { data: poRow, error: poFetchErr } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('firestore_document_id', id)
    .maybeSingle();

  if (poFetchErr) {
    console.error('Error loading PO before delete:', poFetchErr);
    throw poFetchErr;
  }

  // 2. Find any non-deleted Job Cards linked to this PO (by po_id_raw, or safe po_no+customer_name fallback if po_id_raw is null)
  const linkedJobCardIds = new Map<string, string>();

  const { data: byIdJCs, error: jcByIdErr } = await supabase
    .from('job_cards')
    .select('firestore_document_id, job_card_no, status, is_archived, deleted_at')
    .eq('po_id_raw', id);

  if (jcByIdErr) {
    console.error('Error finding linked job cards by po_id_raw:', jcByIdErr);
    throw jcByIdErr;
  }

  for (const jc of byIdJCs || []) {
    if (jc.status !== 'DELETED' && !jc.is_archived && !jc.deleted_at) {
      linkedJobCardIds.set(jc.firestore_document_id, jc.job_card_no || jc.firestore_document_id);
    }
  }

  const typedPoRow = poRow as any;
  const poNoTrimmed = (typedPoRow?.po_no || '').trim();
  const customerTrimmed = (typedPoRow?.customer_name || '').trim();
  const poProductId = (typedPoRow?.product_id_raw || typedPoRow?.resolved_product_id || typedPoRow?.raw_data?.productId || '').trim();
  const poProductName = (typedPoRow?.product_name || typedPoRow?.raw_data?.productName || '').trim().toLowerCase();
  if (poNoTrimmed) {
    const { data: byPoNoJCs } = await supabase
      .from('job_cards')
      .select('firestore_document_id, job_card_no, po_id_raw, po_no, customer_name, product_id_raw, product_name, status, is_archived, deleted_at')
      .is('po_id_raw', null)
      .eq('po_no', poNoTrimmed);

    for (const jc of byPoNoJCs || []) {
      const sameCust = !customerTrimmed || (jc.customer_name || '').trim().toLowerCase() === customerTrimmed.toLowerCase();
      const jcProdId = (jc.product_id_raw || '').trim();
      const jcProdName = (jc.product_name || '').trim().toLowerCase();
      const sameProduct =
        (poProductId && jcProdId && poProductId === jcProdId) ||
        (poProductName && jcProdName && poProductName === jcProdName) ||
        (!poProductId && !poProductName);
      if (sameCust && sameProduct && jc.status !== 'DELETED' && !jc.is_archived && !jc.deleted_at) {
        linkedJobCardIds.set(jc.firestore_document_id, jc.job_card_no || jc.firestore_document_id);
      }
    }
  }

  // 3. Soft-delete all linked Job Cards first (retires number, hides from Job Cards & Job Costing P/L, and unreserves reels)
  const deletedJcNos: string[] = [];
  for (const [jcId, jcNo] of linkedJobCardIds.entries()) {
    await deleteJobCardSoft(jcId, user || 'System');
    deletedJcNos.push(jcNo);
  }

  // 4. Soft-delete Purchase Order (preserves PO/PI number so deleted PI numbers are never reused, and stores remarks)
  const now = new Date().toISOString();
  const cleanRemarks = remarks.trim() || 'Deleted by Admin';
  const prevRawData = ((poRow as any)?.raw_data || {}) as Record<string, any>;
  const existingHistory = Array.isArray((poRow as any)?.history) ? (poRow as any).history : [];
  const nextHistory = [
    ...existingHistory,
    {
      action: 'DELETED',
      by: user || 'System',
      at: now,
      remarks: cleanRemarks,
      deletedJobCards: deletedJcNos,
    },
  ];

  const nextRawData = {
    ...prevRawData,
    status: 'DELETED',
    isArchived: true,
    deletedAt: now,
    deletedBy: user || 'System',
    deleteRemarks: cleanRemarks,
    deletedJobCards: deletedJcNos,
    updatedAt: now,
    updatedBy: user || 'System',
    history: nextHistory,
  };

  const { error } = await supabase
    .from('purchase_orders')
    .update({
      status: 'DELETED',
      is_archived: true,
      history: nextHistory,
      updated_at: now,
      updated_by: user || 'System',
      raw_data: nextRawData,
    })
    .eq('firestore_document_id', id);

  if (error) {
    console.error('Error soft-deleting purchase order:', error);
    throw error;
  }

  await logActivity({
    user,
    action: `Deleted Purchase Order (${poNoTrimmed || id})`,
    entity: 'purchaseOrders',
    referenceId: id,
    details: deletedJcNos.length > 0
      ? `Deleted PO/PI ${poNoTrimmed || id} (Remarks: ${cleanRemarks}) along with linked Job Card(s): ${deletedJcNos.join(', ')}`
      : `Deleted PO/PI ${poNoTrimmed || id} (Remarks: ${cleanRemarks})`,
  });

  return true;
};

export const bulkCloseCustomerPOs = async (
  poIds: string[], 
  user: string,
  options?: { date?: string; remarks?: string }
): Promise<boolean> => {
  if (!poIds.length) return true;

  const now = new Date().toISOString();
  const txDate = options?.date || now.split('T')[0];
  const remarks = options?.remarks || 'NIL PO / Bulk Close Adjustment';

  // 1. Fetch current PO details to know pending balances
  const { data: pos, error: fetchErr } = await supabase
    .from('purchase_orders')
    .select('firestore_document_id, po_no, order_qty, in_qty, out_qty, status, raw_data')
    .in('firestore_document_id', poIds);

  if (fetchErr) {
    console.error('Error fetching POs for bulk closing:', fetchErr);
    throw fetchErr;
  }

  const txRows: any[] = [];

  for (const row of (pos || [])) {
    const orderQty = toNumber(row.order_qty);
    const inQty = toNumber(row.in_qty);
    const outQty = toNumber(row.out_qty);
    const pendingBal = orderQty + inQty - outQty;

    // If there is pending balance remaining, generate an OUT adjustment transaction to bring balance to 0!
    if (pendingBal > 0) {
      txRows.push({
        firestore_document_id: crypto.randomUUID(),
        po_id: row.firestore_document_id,
        type: 'OUT',
        quantity: pendingBal,
        transaction_date: txDate,
        remarks: remarks,
        performed_by: user,
        created_at: now,
        raw_data: {}
      });

      const newOut = outQty + pendingBal;
      const rawData = { 
        ...(row.raw_data || {}), 
        outQty: newOut, 
        status: 'CLOSED', 
        updatedAt: now, 
        updatedBy: user 
      };

      await supabase
        .from('purchase_orders')
        .update({
          out_qty: newOut,
          status: 'CLOSED',
          updated_at: now,
          updated_by: user,
          raw_data: rawData
        })
        .eq('firestore_document_id', row.firestore_document_id);
    } else {
      const rawData = { 
        ...(row.raw_data || {}), 
        status: 'CLOSED', 
        updatedAt: now, 
        updatedBy: user 
      };

      await supabase
        .from('purchase_orders')
        .update({
          status: 'CLOSED',
          updated_at: now,
          updated_by: user,
          raw_data: rawData
        })
        .eq('firestore_document_id', row.firestore_document_id);
    }
  }

  // Insert all OUT adjustment transaction records
  if (txRows.length > 0) {
    const { error: txError } = await supabase.from('po_transactions').insert(txRows);
    if (txError) {
      console.error('Error inserting NIL PO transactions:', txError);
    }
  }

  await logActivity({
    user,
    action: `Bulk Closed (NIL) ${poIds.length} POs with OUT adjustment transactions`,
    entity: 'purchaseOrders',
  });

  return true;
};

/**
 * Shared helper to close selected POs in bulk — either visibly (`archive = false`,
 * shown in Completed tab) or silently (`archive = true`, hidden everywhere)
 * without modifying Finish Goods, Job Cards, or P&L records.
 */
const bulkClosePurchaseOrdersMode = async (
  poIds: string[],
  user: string,
  reason: string,
  archive: boolean
): Promise<number> => {
  if (!poIds || poIds.length === 0) return 0;

  const now = new Date().toISOString();
  const { data: rows, error: fetchErr } = await supabase
    .from('purchase_orders')
    .select('firestore_document_id, po_no, status, raw_data')
    .in('firestore_document_id', poIds);

  if (fetchErr) {
    console.error('Error fetching POs for bulk close:', fetchErr);
    throw fetchErr;
  }

  let closedCount = 0;
  for (const row of rows || []) {
    const rawData = {
      ...((row.raw_data as Record<string, any>) || {}),
      status: 'CLOSED',
      isArchived: archive,
      ...(archive
        ? {
            silentlyClosedAt: now,
            silentlyClosedBy: user || 'System',
            silentlyClosedReason: reason,
          }
        : {
            manuallyCompletedAt: now,
            manuallyCompletedBy: user || 'System',
            manuallyCompletedReason: reason,
          }),
      updatedAt: now,
      updatedBy: user || 'System',
    };

    const { error: updErr } = await supabase
      .from('purchase_orders')
      .update({
        status: 'CLOSED',
        is_archived: archive,
        updated_at: now,
        updated_by: user || 'System',
        raw_data: rawData,
      })
      .eq('firestore_document_id', row.firestore_document_id);

    if (updErr) {
      console.error(`Failed to close PO ${row.po_no}:`, updErr);
      throw updErr;
    }
    closedCount++;
  }

  await logActivity({
    user: user || 'System',
    action: archive
      ? `Silently closed & archived ${closedCount} PO(s): ${reason}`
      : `Manually marked ${closedCount} PO(s) as Completed: ${reason}`,
    entity: 'purchaseOrders',
    referenceId: archive ? 'SILENT_ARCHIVE_BULK' : 'MARK_COMPLETED_BULK',
  });

  return closedCount;
};

/**
 * Silently closes & archives selected POs so they do not appear in Running,
 * Completed, Overdue Alerts, or Deleted tabs, without modifying Finish Goods,
 * Job Cards, or P&L records.
 */
export const silentArchivePurchaseOrders = async (
  poIds: string[],
  user: string,
  reason: string = 'Silent Close / Old PO Cleanup'
): Promise<number> => {
  return bulkClosePurchaseOrdersMode(poIds, user, reason, true);
};

/**
 * Marks selected POs as CLOSED (`is_archived = false`) so they move out of
 * Running/Open/Production and remain visible & clickable in the Completed tab.
 */
export const markPurchaseOrdersCompleted = async (
  poIds: string[],
  user: string,
  reason: string = 'Manually Marked Completed'
): Promise<number> => {
  return bulkClosePurchaseOrdersMode(poIds, user, reason, false);
};

export const adjustPurchaseOrderStock = async ({
  poId,
  targetBalance,
  date,
  remarks,
  user
}: {
  poId: string;
  targetBalance: number;
  date: string;
  remarks?: string;
  user: string;
}): Promise<boolean> => {
  const { data: row, error: fetchErr } = await supabase
    .from('purchase_orders')
    .select(PURCHASE_ORDER_SELECT_COLUMNS)
    .eq('firestore_document_id', poId)
    .single();

  if (fetchErr) throw fetchErr;
  if (!row) throw new Error('Purchase Order not found');

  const po = mapPurchaseOrderRow(row as unknown as PurchaseOrderRow);
  const currentBal = po.orderQty + (po.inQty || 0) - (po.outQty || 0);
  const difference = targetBalance - currentBal;

  const now = new Date().toISOString();
  const txDate = date || now.split('T')[0];
  const auditRemarks = remarks || (targetBalance === 0 ? 'NIL PO Balance Adjustment' : `PO Balance Adjustment (Target: ${targetBalance})`);

  let newIn = po.inQty || 0;
  let newOut = po.outQty || 0;

  if (difference < 0) {
    // Need to reduce balance -> add to OUT
    const outDiff = Math.abs(difference);
    newOut += outDiff;

    const { error: txError } = await supabase.from('po_transactions').insert({
      firestore_document_id: crypto.randomUUID(),
      po_id: poId,
      type: 'OUT',
      quantity: outDiff,
      transaction_date: txDate,
      remarks: auditRemarks,
      performed_by: user,
      created_at: now,
      raw_data: {}
    });
    if (txError) throw txError;
  } else if (difference > 0) {
    // Need to increase balance -> add to IN
    newIn += difference;

    const { error: txError } = await supabase.from('po_transactions').insert({
      firestore_document_id: crypto.randomUUID(),
      po_id: poId,
      type: 'IN',
      quantity: difference,
      transaction_date: txDate,
      remarks: auditRemarks,
      performed_by: user,
      created_at: now,
      raw_data: {}
    });
    if (txError) throw txError;
  }

  const newStatus = targetBalance === 0 ? 'CLOSED' : (newOut > 0 ? 'PARTIAL' : 'OPEN');
  const rawData = {
    ...((row as any)?.raw_data || {}),
    inQty: newIn,
    outQty: newOut,
    status: newStatus,
    updatedAt: now,
    updatedBy: user
  };

  const { error: updateErr } = await supabase
    .from('purchase_orders')
    .update({
      in_qty: newIn,
      out_qty: newOut,
      status: newStatus,
      updated_at: now,
      updated_by: user,
      raw_data: rawData
    })
    .eq('firestore_document_id', poId);

  if (updateErr) throw updateErr;

  await logActivity({
    user,
    action: `Adjusted PO ${po.poNo} balance from ${currentBal} to ${targetBalance} (Diff: ${difference})`,
    entity: 'purchaseOrders',
    referenceId: poId
  });

  return true;
};

export interface POQuickDispatchPayload {
  poId: string;
  quantity: number;
  dcNo?: string;
  invoiceNo?: string;
  date?: string;
  dispatchDate?: string;
  remarks?: string;
  vehicleNo?: string;
  transporterName?: string;
  freight?: number;
  user?: string;
}

export const executePOQuickDispatch = async (
  payload: POQuickDispatchPayload,
  user: string = 'System'
): Promise<boolean> => {
  const { poId, quantity, dcNo, invoiceNo, remarks, vehicleNo, transporterName, freight } = payload;
  const dispatchDate = payload.dispatchDate || payload.date || new Date().toISOString().split('T')[0];
  const activeUser = payload.user || user || 'System';
  const ref = invoiceNo || dcNo || 'QUICK_DISPATCH';

  // 1. Fetch the PO
  const { data: poRows, error: poErr } = await supabase
    .from('purchase_orders')
    .select('*')
    .eq('firestore_document_id', poId);

  if (poErr || !poRows || poRows.length === 0) {
    throw new Error('Purchase Order not found.');
  }

  const po = poRows[0];
  const orderQty = Number(po.order_qty) || 0;
  const inQty = Number(po.in_qty) || 0;
  const outQty = Number(po.out_qty) || 0;
  const newOutQty = outQty + quantity;
  const newBal = orderQty + inQty - newOutQty;
  const newStatus = (newBal <= 0 || po.status === 'CLOSED') ? 'CLOSED' : 'PARTIAL';

  // 2. Update PO record
  const { error: updateErr } = await supabase.from('purchase_orders').update({
    out_qty: newOutQty,
    status: newStatus,
    updated_at: new Date().toISOString(),
    updated_by: user,
    raw_data: { ...(po.raw_data || {}), outQty: newOutQty, status: newStatus }
  }).eq('firestore_document_id', poId);

  if (updateErr) throw updateErr;

  // 3. Log PO transaction
  const logRemarks = remarks || `Quick Dispatch (Inv: ${invoiceNo || '-'}, Vehicle: ${vehicleNo || '-'}, Transporter: ${transporterName || '-'})`;
  await supabase.from('po_transactions').insert({
    firestore_document_id: crypto.randomUUID(),
    po_id: poId,
    type: 'OUT',
    quantity: quantity,
    transaction_date: dispatchDate,
    remarks: logRemarks,
    reference_id: ref,
    performed_by: user,
    created_at: new Date().toISOString(),
    raw_data: {
      invoiceNo,
      dcNo,
      vehicleNo,
      transporterName,
      freight
    }
  });

  // 4. Automatically synchronize to Finish Goods (zero double entry!)
  try {
    const prodId = po.resolved_product_id || po.product_id_raw;
    const prodName = po.product_name;

    let fgQuery = supabase.from('finish_goods').select('*').eq('is_archived', false);
    if (prodId) {
      fgQuery = fgQuery.eq('product_id', prodId);
    } else if (prodName) {
      fgQuery = fgQuery.eq('product_name', prodName);
    }

    const { data: fgRows } = await fgQuery;
    if (fgRows && fgRows.length > 0) {
      const fg = fgRows[0];
      const curOut = Number(fg.out_qty) || 0;
      const curIn = Number(fg.in_qty) || 0;
      const curOp = Number(fg.opening_qty) || 0;
      const updatedOut = curOut + quantity;
      const updatedClose = curOp + curIn - updatedOut;

      await supabase.from('finish_goods').update({
        out_qty: updatedOut,
        closing_balance: updatedClose,
        updated_at: new Date().toISOString(),
        updated_by: user,
        raw_data: { ...(fg.raw_data || {}), outQty: updatedOut, closingBalance: updatedClose }
      }).eq('firestore_document_id', fg.firestore_document_id);

      await supabase.from('finish_good_transactions').insert({
        firestore_document_id: crypto.randomUUID(),
        finish_good_id: fg.firestore_document_id,
        type: 'OUT',
        category: 'DISPATCH',
        quantity: quantity,
        transaction_date: dispatchDate,
        invoice_no: invoiceNo || null,
        reference_no: dcNo || null,
        vehicle_no: vehicleNo || null,
        transporter_name: transporterName || null,
        freight: freight || 0,
        performed_by: user,
        created_at: new Date().toISOString(),
        raw_data: {
          poId,
          poNo: po.po_no,
          customerName: po.customer_name,
          productName: po.product_name,
          dcNo,
          invoiceNo,
          transporterName,
          freight
        }
      });
    }
  } catch (fgErr) {
    console.error('Note: Auto-sync to FG notice:', fgErr);
  }

  await logActivity({
    user,
    action: `Quick Dispatch of ${quantity} boxes for PO ${po.po_no}`,
    entity: 'purchaseOrders',
    referenceId: poId
  });

  return true;
};

export interface POBulkDispatchLogistics {
  date: string;
  invoiceNo: string;
  place?: string;
  transporterName?: string;
  vehicleNo?: string;
  vehicleSize?: string;
  freight?: number;
  holding?: number;
  point?: string;
  others?: string;
  remarks?: string;
}

export interface POBulkDispatchItem {
  poId: string;
  quantity: number;
}

export interface POBulkDispatchPayload {
  logistics: POBulkDispatchLogistics;
  items: POBulkDispatchItem[];
  allowNegativeFg?: boolean;
  user?: string;
}

export const executePOBulkDispatch = async (
  payload: POBulkDispatchPayload
): Promise<boolean> => {
  const activeUser = payload.user || 'System';
  const { data, error } = await supabase.rpc('execute_po_bulk_dispatch', {
    p_logistics: payload.logistics,
    p_items: payload.items,
    p_allow_negative_fg: Boolean(payload.allowNegativeFg),
    p_user: activeUser,
  });

  if (error) {
    console.error('Error in execute_po_bulk_dispatch RPC:', error);
    throw error;
  }

  if (data !== true) {
    throw new Error('Bulk PO dispatch RPC did not complete successfully.');
  }

  await logActivity({
    user: activeUser,
    action: `Bulk PO Dispatch (Inv: ${payload.logistics.invoiceNo}, ${payload.items.length} item${payload.items.length === 1 ? '' : 's'})`,
    entity: 'purchaseOrders',
    referenceId: payload.logistics.invoiceNo,
  });

  return true;
};
