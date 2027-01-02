import { supabase } from './config';
import { logActivity } from './activityLogService';

export const WIP_ACTIVE_CUTOFF_MONTH = '2026-12';
export const WIP_ACTIVE_CUTOFF_DATE = '2026-12-01';
export const WIP_PAPER_FIXED_CONVERSION_ADDON = 5; // Fixed ₹5/Kg labour conversion add-on

const WIP_ENTITY = 'fg_wip_inventory_v1';
const LOCAL_STORAGE_KEY = 'packwell_fg_wip_inventory_v1';

export interface WipBoxItemEntry {
  id: string;
  date: string; // YYYY-MM-DD (>= 2026-12-01)
  productId: string;
  itemName: string;
  customerName: string;
  qty: number;
  rate: number;
  value: number; // qty * rate
  remarks?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WipPaperSheetEntry {
  id: string;
  date: string; // YYYY-MM-DD (>= 2026-12-01)
  productId: string;
  itemName: string;
  customerName: string;
  reelSize: number; // Col C (inches)
  cutSize: number; // Col D (inches)
  gsm: number; // Col E (default from Layer 1 / top layer, editable)
  bf?: string;
  paperType?: string;
  finishType: 'Plain' | 'Printed'; // Col F
  qtyNos: number; // Col G (sheets in Nos)
  weightKg: number; // Col H = ((C * D * E) / 3100 / 500) * G
  basePaperRate: number; // Raw paper rate from Reel Inventory
  rate: number; // Col I = basePaperRate + ₹5/Kg fixed (editable)
  value: number; // Col J = weightKg * rate
  remarks?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WipInventoryPayload {
  v: 1;
  boxItems: WipBoxItemEntry[];
  paperItems: WipPaperSheetEntry[];
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_WIP_PAYLOAD: WipInventoryPayload = {
  v: 1,
  boxItems: [],
  paperItems: [],
  updatedAt: '',
  updatedBy: '',
};

/**
 * Exact paper sheet weight formula in Kgs:
 *   Weight (Kg) = ((Reel Size × Cut Size × GSM) / 3100 / 500) × Qty (Nos)
 */
export function calculateWipSheetWeightKg(
  reelSize: number,
  cutSize: number,
  gsm: number,
  qtyNos: number
): number {
  const c = Number(reelSize) || 0;
  const d = Number(cutSize) || 0;
  const e = Number(gsm) || 0;
  const g = Number(qtyNos) || 0;
  if (c <= 0 || d <= 0 || e <= 0 || g <= 0) return 0;
  return Math.round((((c * d * e) / 3100 / 500) * g) * 100) / 100;
}

/**
 * Resolves latest updated Box Rate for an Active Master Data product:
 *   Active Finish Goods rate -> Product customerRate -> Product rate -> Product actualCosting
 */
export function lookupActiveBoxItemRate(product: any, finishGoods: any[]): number {
  if (!product) return 0;
  const pid = String(product.id || '').trim();
  const pname = String(product.itemName || '').trim().toLowerCase();

  const matchedFg = (finishGoods || []).find((fg: any) => {
    if (!fg || fg.isArchived) return false;
    if (pid && (fg.productId === pid || fg.id === pid)) return true;
    const fgName = String(fg.productName || '').trim().toLowerCase();
    return Boolean(pname && fgName && fgName === pname);
  });

  const fgRate = matchedFg ? Number(matchedFg.rate || 0) : 0;
  if (fgRate > 0) return fgRate;

  return (
    Number(product.customerRate || 0) ||
    Number(product.rate || 0) ||
    Number(product.actualCosting || 0) ||
    0
  );
}

function readCachedWip(): WipInventoryPayload | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      v: 1,
      boxItems: Array.isArray(parsed.boxItems) ? parsed.boxItems : [],
      paperItems: Array.isArray(parsed.paperItems) ? parsed.paperItems : [],
      updatedAt: parsed.updatedAt || '',
      updatedBy: parsed.updatedBy || '',
    };
  } catch {
    return null;
  }
}

function writeCachedWip(payload: WipInventoryPayload): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export async function getWipPayload(): Promise<WipInventoryPayload> {
  try {
    const { data, error } = await supabase
      .from('activity_logs')
      .select('details, app_user, logged_at')
      .eq('entity', WIP_ENTITY)
      .order('logged_at', { ascending: false })
      .limit(1);

    if (!error && data && data.length > 0 && data[0].details) {
      const parsed = JSON.parse(data[0].details);
      const result: WipInventoryPayload = {
        v: 1,
        boxItems: Array.isArray(parsed.boxItems) ? parsed.boxItems : [],
        paperItems: Array.isArray(parsed.paperItems) ? parsed.paperItems : [],
        updatedAt: data[0].logged_at || parsed.updatedAt || '',
        updatedBy: data[0].app_user || parsed.updatedBy || '',
      };
      writeCachedWip(result);
      return result;
    }
  } catch (err) {
    console.warn('Could not load WIP inventory from Supabase, using cache:', err);
  }
  return readCachedWip() || DEFAULT_WIP_PAYLOAD;
}

export async function persistWipPayload(
  nextPayload: WipInventoryPayload,
  actionLabel: string,
  referenceId: string,
  user: string
): Promise<WipInventoryPayload> {
  const now = new Date().toISOString();
  const payload: WipInventoryPayload = {
    v: 1,
    boxItems: nextPayload.boxItems || [],
    paperItems: nextPayload.paperItems || [],
    updatedAt: now,
    updatedBy: user || 'System',
  };

  writeCachedWip(payload);

  await logActivity({
    user: user || 'System',
    action: actionLabel,
    entity: WIP_ENTITY,
    referenceId,
    details: JSON.stringify(payload),
  });

  return payload;
}

export interface MonthlyWipTotals {
  boxValue: number;
  boxQty: number;
  boxCount: number;
  paperValue: number;
  paperWeightKg: number;
  paperQtyNos: number;
  paperCount: number;
}

export function computeMonthlyWipTotals(
  payload: WipInventoryPayload | null | undefined,
  yearMonth: string
): MonthlyWipTotals {
  if (!payload || !yearMonth || yearMonth < WIP_ACTIVE_CUTOFF_MONTH) {
    return {
      boxValue: 0,
      boxQty: 0,
      boxCount: 0,
      paperValue: 0,
      paperWeightKg: 0,
      paperQtyNos: 0,
      paperCount: 0,
    };
  }

  let boxValue = 0;
  let boxQty = 0;
  let boxCount = 0;
  for (const item of payload.boxItems || []) {
    const d = String(item.date || '').slice(0, 7);
    if (d === yearMonth && d >= WIP_ACTIVE_CUTOFF_MONTH) {
      boxCount++;
      boxQty += Number(item.qty) || 0;
      boxValue += Number(item.value) || 0;
    }
  }

  let paperValue = 0;
  let paperWeightKg = 0;
  let paperQtyNos = 0;
  let paperCount = 0;
  for (const item of payload.paperItems || []) {
    const d = String(item.date || '').slice(0, 7);
    if (d === yearMonth && d >= WIP_ACTIVE_CUTOFF_MONTH) {
      paperCount++;
      paperQtyNos += Number(item.qtyNos) || 0;
      paperWeightKg += Number(item.weightKg) || 0;
      paperValue += Number(item.value) || 0;
    }
  }

  return {
    boxValue: Math.round(boxValue),
    boxQty: Math.round(boxQty),
    boxCount,
    paperValue: Math.round(paperValue),
    paperWeightKg: Math.round(paperWeightKg * 100) / 100,
    paperQtyNos: Math.round(paperQtyNos),
    paperCount,
  };
}
