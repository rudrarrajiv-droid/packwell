import { supabase } from './config';
import { logActivity } from './activityLogService';

export interface ReorderRule {
  specKey: string;         // Canonical key: e.g. "VK|30|22|180" or "HDPE|24|-|90"
  paperType: string;       // Normalized e.g. "VK", "SK", "DUPLEX", "HDPE"
  reelSize: number;        // Inches
  bf: string;              // e.g. "22", "18", "-" for HDPE
  gsm: number;             // e.g. 180, 120, 90
  unit: 'Kg' | 'Mtr';
  reorderLevel: number;    // Manual ROL set by user/MD
  notes?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface MillPaperOrder {
  id: string;
  specKey: string;
  paperType: string;
  reelSize: number;
  bf: string;
  gsm: number;
  unit: 'Kg' | 'Mtr';
  orderedQty: number;
  millName: string;
  orderDate: string;       // YYYY-MM-DD
  expectedDate: string;    // YYYY-MM-DD
  referenceNo?: string;
  remarks?: string;
  status: 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ReorderConfigPayload {
  v: 1;
  rules: Record<string, ReorderRule>;
  millOrders: MillPaperOrder[];
  updatedAt: string;
  updatedBy: string;
}

const REORDER_CONFIG_ENTITY = 'reel_reorder_config';
const LOCAL_STORAGE_KEY = 'packwell_reel_reorder_config_v1';

export const DEFAULT_REORDER_CONFIG: ReorderConfigPayload = {
  v: 1,
  rules: {},
  millOrders: [],
  updatedAt: '',
  updatedBy: '',
};

export function normalizeReorderPaperType(raw?: string | null): string {
  if (!raw) return '';
  const s = String(raw).toUpperCase().trim();
  if (s === 'SK' || s === 'SEMI' || s === 'SEMI KRAFT' || s.startsWith('SEMI')) return 'SK';
  if (s === 'VK' || s === 'VIRGIN' || s === 'VIRGIN KRAFT' || s.startsWith('VIRGIN')) return 'VK';
  if (s === 'HDPE' || s.includes('HDPE')) return 'HDPE';
  return s;
}

export function buildReelSpecKey(
  paperType?: string | null,
  reelSize?: number | string | null,
  bf?: string | number | null,
  gsm?: number | string | null
): string {
  const pt = normalizeReorderPaperType(paperType);
  const sizeNum = Math.round((Number(reelSize) || 0) * 100) / 100;
  if (pt === 'HDPE') {
    return `HDPE|${sizeNum}|-|90`;
  }
  const cleanBf = String(bf ?? '').trim().toUpperCase();
  const gsmNum = Math.round((Number(gsm) || 0) * 100) / 100;
  return `${pt}|${sizeNum}|${cleanBf}|${gsmNum}`;
}

export function formatReelSpecLabel(spec: {
  paperType: string;
  reelSize: number;
  bf?: string;
  gsm?: number;
}): string {
  const pt = normalizeReorderPaperType(spec.paperType);
  if (pt === 'HDPE') {
    return `HDPE | ${spec.reelSize}" | ${spec.gsm || 90} GSM (Mtr)`;
  }
  const bfPart = spec.bf ? `${spec.bf} BF` : 'Any BF';
  return `${pt || 'PAPER'} | ${spec.reelSize}" | ${bfPart} | ${spec.gsm || 0} GSM`;
}

function readCachedConfig(): ReorderConfigPayload | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        v: 1,
        rules: parsed.rules && typeof parsed.rules === 'object' ? parsed.rules : {},
        millOrders: Array.isArray(parsed.millOrders) ? parsed.millOrders : [],
        updatedAt: parsed.updatedAt || '',
        updatedBy: parsed.updatedBy || '',
      };
    }
  } catch {
    // ignore storage parse error
  }
  return null;
}

function writeCachedConfig(config: ReorderConfigPayload): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export async function getReorderConfig(): Promise<ReorderConfigPayload> {
  try {
    const { data, error } = await supabase
      .from('activity_logs')
      .select('details, app_user, logged_at')
      .eq('entity', REORDER_CONFIG_ENTITY)
      .order('logged_at', { ascending: false })
      .limit(1);

    if (!error && data && data.length > 0 && data[0].details) {
      const parsed = JSON.parse(data[0].details);
      const result: ReorderConfigPayload = {
        v: 1,
        rules: parsed.rules && typeof parsed.rules === 'object' ? parsed.rules : {},
        millOrders: Array.isArray(parsed.millOrders) ? parsed.millOrders : [],
        updatedAt: data[0].logged_at || parsed.updatedAt || '',
        updatedBy: data[0].app_user || parsed.updatedBy || '',
      };
      writeCachedConfig(result);
      return result;
    }
  } catch (err) {
    console.warn('Could not load reorder config from Supabase, using local cache:', err);
  }

  return readCachedConfig() || DEFAULT_REORDER_CONFIG;
}

async function persistReorderConfig(
  nextConfig: ReorderConfigPayload,
  actionLabel: string,
  referenceId: string,
  user: string
): Promise<ReorderConfigPayload> {
  const now = new Date().toISOString();
  const payload: ReorderConfigPayload = {
    ...nextConfig,
    v: 1,
    updatedAt: now,
    updatedBy: user || 'System',
  };

  writeCachedConfig(payload);

  await logActivity({
    user: user || 'System',
    action: actionLabel,
    entity: REORDER_CONFIG_ENTITY,
    referenceId,
    details: JSON.stringify(payload),
  });

  return payload;
}

export async function saveReorderRule(
  input: Omit<ReorderRule, 'specKey' | 'updatedAt' | 'updatedBy'>,
  user: string
): Promise<ReorderConfigPayload> {
  const current = await getReorderConfig();
  const pt = normalizeReorderPaperType(input.paperType);
  const specKey = buildReelSpecKey(pt, input.reelSize, input.bf, input.gsm);
  const now = new Date().toISOString();

  const nextRules = { ...current.rules };
  const cleanRol = Math.max(0, Math.round(Number(input.reorderLevel) || 0));

  if (cleanRol <= 0) {
    delete nextRules[specKey];
    return persistReorderConfig(
      { ...current, rules: nextRules },
      `Removed Reorder Level for ${formatReelSpecLabel({ ...input, paperType: pt })}`,
      specKey,
      user
    );
  }

  nextRules[specKey] = {
    specKey,
    paperType: pt,
    reelSize: Math.round((Number(input.reelSize) || 0) * 100) / 100,
    bf: pt === 'HDPE' ? '-' : String(input.bf || '').trim().toUpperCase(),
    gsm: pt === 'HDPE' ? 90 : Math.round((Number(input.gsm) || 0) * 100) / 100,
    unit: pt === 'HDPE' ? 'Mtr' : 'Kg',
    reorderLevel: cleanRol,
    notes: input.notes?.trim() || undefined,
    updatedAt: now,
    updatedBy: user || 'System',
  };

  return persistReorderConfig(
    { ...current, rules: nextRules },
    `Set Reorder Level (${cleanRol} ${pt === 'HDPE' ? 'Mtr' : 'Kg'}) for ${formatReelSpecLabel({ ...input, paperType: pt })}`,
    specKey,
    user
  );
}

export async function deleteReorderRule(specKey: string, user: string): Promise<ReorderConfigPayload> {
  const current = await getReorderConfig();
  const nextRules = { ...current.rules };
  const existing = nextRules[specKey];
  delete nextRules[specKey];

  return persistReorderConfig(
    { ...current, rules: nextRules },
    `Removed Reorder Level${existing ? ` for ${formatReelSpecLabel(existing)}` : ''}`,
    specKey,
    user
  );
}

export async function placeMillPaperOrder(
  input: Omit<MillPaperOrder, 'id' | 'specKey' | 'status' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'>,
  user: string
): Promise<ReorderConfigPayload> {
  const current = await getReorderConfig();
  const pt = normalizeReorderPaperType(input.paperType);
  const specKey = buildReelSpecKey(pt, input.reelSize, input.bf, input.gsm);
  const now = new Date().toISOString();

  const newOrder: MillPaperOrder = {
    id: crypto.randomUUID(),
    specKey,
    paperType: pt,
    reelSize: Math.round((Number(input.reelSize) || 0) * 100) / 100,
    bf: pt === 'HDPE' ? '-' : String(input.bf || '').trim().toUpperCase(),
    gsm: pt === 'HDPE' ? 90 : Math.round((Number(input.gsm) || 0) * 100) / 100,
    unit: pt === 'HDPE' ? 'Mtr' : 'Kg',
    orderedQty: Math.max(1, Math.round(Number(input.orderedQty) || 0)),
    millName: (input.millName || '').trim() || 'Mill Order',
    orderDate: input.orderDate,
    expectedDate: input.expectedDate,
    referenceNo: input.referenceNo?.trim() || undefined,
    remarks: input.remarks?.trim() || undefined,
    status: 'ORDERED',
    createdAt: now,
    createdBy: user || 'System',
    updatedAt: now,
    updatedBy: user || 'System',
  };

  // Prune old completed/cancelled orders beyond latest 50 so config payload stays tiny
  const historicalClosed = current.millOrders
    .filter((o) => o.status !== 'ORDERED')
    .slice(0, 40);
  const activeOrders = current.millOrders.filter((o) => o.status === 'ORDERED');

  return persistReorderConfig(
    {
      ...current,
      millOrders: [newOrder, ...activeOrders, ...historicalClosed],
    },
    `Marked Paper Ordered (${newOrder.orderedQty} ${newOrder.unit}) for ${formatReelSpecLabel(newOrder)}`,
    newOrder.id,
    user
  );
}

export async function updateMillPaperOrderStatus(
  orderId: string,
  status: 'RECEIVED' | 'CANCELLED',
  user: string
): Promise<ReorderConfigPayload> {
  const current = await getReorderConfig();
  const now = new Date().toISOString();
  let targetLabel = orderId;

  const nextOrders = current.millOrders.map((o) => {
    if (o.id !== orderId) return o;
    targetLabel = `${o.orderedQty} ${o.unit} (${formatReelSpecLabel(o)})`;
    return {
      ...o,
      status,
      updatedAt: now,
      updatedBy: user || 'System',
    };
  });

  return persistReorderConfig(
    { ...current, millOrders: nextOrders },
    `Marked Mill Order ${status}: ${targetLabel}`,
    orderId,
    user
  );
}

/**
 * Automatically marks pending ORDERED mill orders for inwarded specs as RECEIVED
 * when reels are purchased/inwarded in Reel Inventory (no manual Recd click needed).
 */
export async function autoReceiveOrdersForInwardedSpecs(
  inwardSpecs: Array<{
    paperType?: string | null;
    reelSize?: number | string | null;
    bf?: string | number | null;
    gsm?: number | string | null;
  }>,
  user: string = 'System'
): Promise<number> {
  if (!inwardSpecs || inwardSpecs.length === 0) return 0;

  const inwardKeys = new Set<string>();
  inwardSpecs.forEach((s) => {
    const key = buildReelSpecKey(s.paperType, s.reelSize, s.bf, s.gsm);
    if (key) inwardKeys.add(key);
  });
  if (inwardKeys.size === 0) return 0;

  const current = await getReorderConfig();
  const hasMatchingActive = current.millOrders.some(
    (o) => o.status === 'ORDERED' && inwardKeys.has(o.specKey)
  );
  if (!hasMatchingActive) return 0;

  const now = new Date().toISOString();
  let receivedCount = 0;
  const labels: string[] = [];

  const nextOrders = current.millOrders.map((o) => {
    if (o.status === 'ORDERED' && inwardKeys.has(o.specKey)) {
      receivedCount++;
      labels.push(formatReelSpecLabel(o));
      return {
        ...o,
        status: 'RECEIVED' as const,
        remarks: o.remarks ? `${o.remarks} | Auto-received on IN` : 'Auto-received on Reel Inward',
        updatedAt: now,
        updatedBy: user || 'System',
      };
    }
    return o;
  });

  if (receivedCount > 0) {
    await persistReorderConfig(
      { ...current, millOrders: nextOrders },
      `Auto-cleared ${receivedCount} Mill Order(s) on Reel Inward: ${Array.from(new Set(labels)).join(', ')}`,
      'AUTO_INWARD_RECEIVE',
      user
    );
  }

  return receivedCount;
}
