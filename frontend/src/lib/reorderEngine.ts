import {
  calculateLayerWeight,
  calculateHdpeConsumption,
  isHdpeLayer,
} from './corrugationUtils';
import { getPurchaseOrderBalance } from './supabase/purchaseOrderService';
import {
  buildReelSpecKey,
  formatReelSpecLabel,
  normalizeReorderPaperType,
  type MillPaperOrder,
  type ReorderConfigPayload,
  type ReorderRule,
} from './supabase/reorderLevelService';

export type ReorderStatus = 'CRITICAL' | 'REORDER' | 'ORDERED' | 'SAFE' | 'UNCONFIGURED';

export interface SpecItemUsage {
  productId?: string;
  productName: string;
  customerName: string;
  consumedQty: number;       // In last N days
  openPoQty: number;         // Total pending boxes across open POs
  freeFgQty: number;         // Current regular FG closing balance
  netToMakeQty: number;      // Pending PO boxes minus FG
  paperNeedQty: number;      // Kg or Mtr needed for netToMakeQty (after JC alloc)
  poNumbers: string[];
}

export interface SpecReservedReelEntry {
  reelId?: string;
  reelNumber: string;
  layerName?: string;
  reservedQty: number;
  reelBalance?: number;
}

export interface SpecReservedJobDetail {
  jobCardId: string;
  jobCardNo: string;
  productName: string;
  customerName: string;
  status: string;
  targetDate?: string | null;
  reservedQty: number;
  reels: SpecReservedReelEntry[];
}

export interface SpecReservedReelStockItem {
  reelId?: string;
  reelNumber: string;
  currentBalance: number;
  activeReservedWeight: number;
  freeWeight: number;
  reservedForJC?: string | null;
  supplierName?: string | null;
}

export interface RelatedSizeStockDetail {
  specKey: string;
  label: string;
  bf: string;
  gsm: number;
  unit: 'Kg' | 'Mtr';
  physicalStock: number;
  reservedStock: number;
  freeStock: number;
  reservedByJobs: SpecReservedJobDetail[];
}

export interface SpecAnalysisRow {
  specKey: string;
  label: string;
  paperType: string;
  reelSize: number;
  bf: string;
  gsm: number;
  unit: 'Kg' | 'Mtr';

  // Live Stock
  physicalStock: number;
  reservedStock: number;
  freeStock: number;
  reelCount: number;
  alternatePlusOneStock: number;
  reservedByJobs: SpecReservedJobDetail[];
  reservedReels: SpecReservedReelStockItem[];
  relatedSameSizeSpecs: RelatedSizeStockDetail[];

  // Open PO & FG Netting
  openPoNetNeed: number;
  openPoCount: number;
  totalItemOpenPoBoxes: number;
  totalItemFreeFgBoxes: number;
  totalItemNetToMakeBoxes: number;

  // N-day Historical Consumption
  analysisDays: number;
  consumedLastNDays: number;
  jobConsumedLastNDays: number;
  directOutwardLastNDays: number;
  directOutwardCountLastNDays: number;
  dailyAvgConsumption: number;
  tenDayAvgSuggestion: number;
  txCountLastNDays: number;

  // Reorder & Mill Orders
  rule: ReorderRule | null;
  reorderLevel: number;
  projectedBalance: number;               // freeStock - openPoNetNeed
  orderedInTransitQty: number;
  projectedBalanceWithOrders: number;     // freeStock + orderedInTransitQty - openPoNetNeed
  activeMillOrders: MillPaperOrder[];
  hasOverdueOrder: boolean;

  // Suggested Order Formula: (Shortage if <0) + (To reach ROL) + (Auto 7d Buffer) - (In-Transit Ordered)
  shortageQty: number;
  deficitToRolQty: number;
  autoBufferQty: number;
  grossSuggestedOrderQty: number;
  netSuggestedOrderQty: number;

  status: ReorderStatus;
  items: SpecItemUsage[];
}

export interface ReorderSummary {
  configuredCount: number;
  criticalCount: number;
  reorderDueCount: number;
  orderedCount: number;
  safeCount: number;
  totalAlertCount: number; // critical + reorderDue
}

function roundNiceQty(val: number, unit: 'Kg' | 'Mtr'): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const step = unit === 'Mtr' ? 250 : 50;
  return Math.ceil(val / step) * step;
}

function normStr(val?: string | null): string {
  return String(val || '').trim().toLowerCase();
}

function makeFallbackItemKey(customerName?: string | null, productName?: string | null): string {
  return `${normStr(customerName)}::${normStr(productName)}`;
}

function getJobCardLayerAllocatedQty(jcLayers: any[], idx: number, layerName: string): number {
  if (!Array.isArray(jcLayers) || jcLayers.length === 0) return 0;
  const jcLayer =
    jcLayers[idx] ||
    jcLayers.find((l: any) => normStr(l?.layerName) === normStr(layerName));
  if (!jcLayer) return 0;

  if (Array.isArray(jcLayer.allocatedReels) && jcLayer.allocatedReels.length > 0) {
    return jcLayer.allocatedReels.reduce(
      (sum: number, r: any) => sum + (Number(r?.allocatedWeight) || 0),
      0
    );
  }
  return Number(jcLayer.allocatedReelWeight) || 0;
}

export interface ComputeReorderParams {
  reels: any[];
  purchaseOrders: any[];
  products: any[];
  finishGoods: any[];
  jobCards: any[];
  reorderConfig: ReorderConfigPayload;
  outwardTransactions?: any[];
  analysisDays?: number;
  extraDraftPOs?: any[];
}

export function computeReorderAnalysis({
  reels = [],
  purchaseOrders = [],
  products = [],
  finishGoods = [],
  jobCards = [],
  reorderConfig,
  outwardTransactions = [],
  analysisDays = 30,
  extraDraftPOs = [],
}: ComputeReorderParams): {
  rows: SpecAnalysisRow[];
  summary: ReorderSummary;
  alertsBySpecKey: Record<string, SpecAnalysisRow>;
} {
  const safeDays = Math.max(1, Math.round(Number(analysisDays) || 30));
  const todayIso = new Date().toISOString().slice(0, 10);

  // 1. Metadata registry for all specs seen anywhere
  const specMeta: Record<
    string,
    { paperType: string; reelSize: number; bf: string; gsm: number; unit: 'Kg' | 'Mtr' }
  > = {};

  const ensureSpecMeta = (
    paperType: string,
    reelSize: number,
    bf: string,
    gsm: number
  ): string => {
    const pt = normalizeReorderPaperType(paperType);
    const key = buildReelSpecKey(pt, reelSize, bf, gsm);
    if (!specMeta[key]) {
      specMeta[key] = {
        paperType: pt,
        reelSize: Math.round((Number(reelSize) || 0) * 100) / 100,
        bf: pt === 'HDPE' ? '-' : String(bf || '').trim().toUpperCase(),
        gsm: pt === 'HDPE' ? 90 : Math.round((Number(gsm) || 0) * 100) / 100,
        unit: pt === 'HDPE' ? 'Mtr' : 'Kg',
      };
    }
    return key;
  };

  // Seed specMeta from configured rules & mill orders
  Object.values(reorderConfig?.rules || {}).forEach((rule) => {
    ensureSpecMeta(rule.paperType, rule.reelSize, rule.bf, rule.gsm);
  });
  (reorderConfig?.millOrders || []).forEach((ord) => {
    ensureSpecMeta(ord.paperType, ord.reelSize, ord.bf, ord.gsm);
  });

  // 2. Aggregate Reel Inventory by canonical spec
  const stockBySpec: Record<
    string,
    { physical: number; reserved: number; free: number; count: number }
  > = {};
  const reservedReelsBySpec: Record<string, SpecReservedReelStockItem[]> = {};
  const reelsById: Record<string, any> = {};
  const reelsByNo: Record<string, any> = {};

  for (const r of reels) {
    if (r.id) reelsById[r.id] = r;
    if (r.reelNumber) reelsByNo[String(r.reelNumber).trim().toUpperCase()] = r;
    if (r.isArchived) continue;

    const pt = normalizeReorderPaperType(r.paperType);
    const size = Number(r.reelSize) || 0;
    const bf = String(r.bf || '').trim();
    const gsm = Number(r.gsm) || 0;
    if (!pt || size <= 0) continue;

    const key = ensureSpecMeta(pt, size, bf, gsm);
    const physical = Math.max(0, Number(r.currentBalance) || 0);
    const reserved = Math.max(0, Number(r.activeReservedWeight) || 0);
    const free = Math.max(0, physical - reserved);

    if (!stockBySpec[key]) {
      stockBySpec[key] = { physical: 0, reserved: 0, free: 0, count: 0 };
    }
    stockBySpec[key].physical += physical;
    stockBySpec[key].reserved += reserved;
    stockBySpec[key].free += free;
    if (physical > 0) stockBySpec[key].count += 1;

    if (reserved > 0 || (r.reservedForJC && physical > 0)) {
      if (!reservedReelsBySpec[key]) reservedReelsBySpec[key] = [];
      reservedReelsBySpec[key].push({
        reelId: r.id,
        reelNumber: String(r.reelNumber || r.id || '-'),
        currentBalance: Math.round(physical * 100) / 100,
        activeReservedWeight: Math.round(reserved * 100) / 100,
        freeWeight: Math.round(free * 100) / 100,
        reservedForJC: r.reservedForJC ?? null,
        supplierName: r.supplierName ?? r.millName ?? null,
      });
    }
  }

  // 3. Build Free Regular FG Pool (never double-counted across POs!)
  const fgByProductId: Record<string, number> = {};
  const fgByNameKey: Record<string, number> = {};
  const initialFgByProductId: Record<string, number> = {};
  const initialFgByNameKey: Record<string, number> = {};

  for (const fg of finishGoods) {
    if (fg.isArchived) continue;
    const qty = Math.max(0, Number(fg.closingBalance) || 0);
    if (qty <= 0) continue;
    if (fg.productId) {
      fgByProductId[fg.productId] = (fgByProductId[fg.productId] || 0) + qty;
      initialFgByProductId[fg.productId] = (initialFgByProductId[fg.productId] || 0) + qty;
    }
    const nk = makeFallbackItemKey(fg.customerName, fg.productName);
    fgByNameKey[nk] = (fgByNameKey[nk] || 0) + qty;
    initialFgByNameKey[nk] = (initialFgByNameKey[nk] || 0) + qty;
  }

  const getInitialItemFg = (productId?: string, customerName?: string, productName?: string): number => {
    if (productId && initialFgByProductId[productId] !== undefined) {
      return initialFgByProductId[productId];
    }
    return initialFgByNameKey[makeFallbackItemKey(customerName, productName)] || 0;
  };

  const consumeFgPool = (
    maxNeeded: number,
    productId?: string,
    customerName?: string,
    productName?: string
  ): number => {
    if (maxNeeded <= 0) return 0;
    if (productId && fgByProductId[productId] !== undefined) {
      const avail = fgByProductId[productId];
      const used = Math.min(maxNeeded, avail);
      fgByProductId[productId] = avail - used;
      const nk = makeFallbackItemKey(customerName, productName);
      if (fgByNameKey[nk] !== undefined) {
        fgByNameKey[nk] = Math.max(0, fgByNameKey[nk] - used);
      }
      return used;
    }
    const nk = makeFallbackItemKey(customerName, productName);
    const avail = fgByNameKey[nk] || 0;
    const used = Math.min(maxNeeded, avail);
    fgByNameKey[nk] = avail - used;
    return used;
  };

  // 4. Product & Job Card lookup maps
  const productsById: Record<string, any> = {};
  const productsByNameKey: Record<string, any> = {};
  const itemSpecRegistry: Record<string, Record<string, SpecItemUsage>> = {};

  const getOrCreateItemUsage = (
    specKey: string,
    itemKey: string,
    seed: { productId?: string; productName: string; customerName: string }
  ): SpecItemUsage => {
    if (!itemSpecRegistry[specKey]) itemSpecRegistry[specKey] = {};
    if (!itemSpecRegistry[specKey][itemKey]) {
      itemSpecRegistry[specKey][itemKey] = {
        productId: seed.productId,
        productName: seed.productName || 'Unnamed Item',
        customerName: seed.customerName || '',
        consumedQty: 0,
        openPoQty: 0,
        freeFgQty: getInitialItemFg(seed.productId, seed.customerName, seed.productName),
        netToMakeQty: 0,
        paperNeedQty: 0,
        poNumbers: [],
      };
    }
    return itemSpecRegistry[specKey][itemKey];
  };

  for (const prod of products) {
    if (prod.isArchived) continue;
    if (prod.id) productsById[prod.id] = prod;
    const pName = prod.itemName || prod.name || '';
    productsByNameKey[makeFallbackItemKey(prod.customerName, pName)] = prod;

    const rSize = Number(prod.reelSize) || 0;
    if (rSize > 0 && Array.isArray(prod.layers)) {
      const itemKey = prod.id || makeFallbackItemKey(prod.customerName, pName);
      for (const layer of prod.layers) {
        const pt = normalizeReorderPaperType(layer.paperType);
        const gsm = Number(layer.gsm) || 0;
        const bf = String(layer.bf || '').trim();
        if (!pt || (pt !== 'HDPE' && gsm <= 0)) continue;
        const sKey = ensureSpecMeta(pt, rSize, bf, gsm);
        getOrCreateItemUsage(sKey, itemKey, {
          productId: prod.id,
          productName: pName,
          customerName: prod.customerName || '',
        });
      }
    }
  }

  const jobCardsById: Record<string, any> = {};
  const jobCardsByNo: Record<string, any> = {};
  for (const jc of jobCards) {
    if (jc.id) jobCardsById[jc.id] = jc;
    if (jc.jobCardNo) jobCardsByNo[String(jc.jobCardNo).trim().toUpperCase()] = jc;
  }

  // 5. Open PO Net Paper Need (including optional extraDraftPOs for AddPOModal preview)
  const combinedPOs = [...purchaseOrders, ...extraDraftPOs];
  const openPoNeedBySpec: Record<string, { need: number; poSet: Set<string>; openBoxes: number; freeFg: number; netBoxes: number }> = {};

  for (const po of combinedPOs) {
    if (po.isArchived || po.status === 'CLOSED' || po.status === 'CANCELLED' || po.status === 'DELETED') {
      continue;
    }
    const poBalance = getPurchaseOrderBalance(po);
    if (poBalance <= 0) continue;

    const product =
      (po.productId ? productsById[po.productId] : undefined) ||
      productsByNameKey[makeFallbackItemKey(po.customerName, po.productName)];

    if (!product || !Array.isArray(product.layers) || product.layers.length === 0) continue;

    const ups = Number(product.ups) > 0 ? Number(product.ups) : 1;
    const reelSize = Number(product.reelSize) || 0;
    const cutSize = Number(product.cutSize) || 0;
    if (reelSize <= 0 || cutSize <= 0) continue;

    const fgUsed = consumeFgPool(poBalance, product.id, po.customerName, po.productName || product.itemName);
    const netBoxes = Math.max(0, poBalance - fgUsed);

    // Find active uncompleted Job Cards linked to this PO so already-allocated reels aren't double-counted
    const matchingActiveJcs = jobCards.filter((jc: any) => {
      if (jc.isArchived || jc.deletedAt) return false;
      const st = String(jc.status || '').toUpperCase();
      if (st === 'COMPLETED' || st === 'CANCELLED' || st === 'DELETED') return false;
      if (jc.poId && po.id) return jc.poId === po.id;
      const samePoNo =
        jc.poNo && po.poNo && normStr(jc.poNo) === normStr(po.poNo);
      if (!samePoNo) return false;
      const sameProd =
        (jc.productId && product.id && jc.productId === product.id) ||
        normStr(jc.productName) === normStr(po.productName || product.itemName);
      return sameProd;
    });

    const itemKey = product.id || makeFallbackItemKey(po.customerName, po.productName || product.itemName);
    const poTag = po.poNo || po.id || 'NEW-PO';
    const countedSpecForThisPo = new Set<string>();

    product.layers.forEach((layer: any, idx: number) => {
      const pt = normalizeReorderPaperType(layer.paperType);
      const gsm = Number(layer.gsm) || 0;
      const bf = String(layer.bf || '').trim();
      if (!pt || (pt !== 'HDPE' && gsm <= 0)) return;

      const sKey = ensureSpecMeta(pt, reelSize, bf, gsm);
      const layerName = layer.layerName || `Layer ${idx + 1}`;

      let grossLayerNeed = 0;
      if (isHdpeLayer(layer)) {
        grossLayerNeed = calculateHdpeConsumption(cutSize, ups, netBoxes, reelSize).totalMtr;
      } else if (netBoxes > 0) {
        const noOfPaper = Math.ceil(netBoxes / ups);
        grossLayerNeed = calculateLayerWeight(
          reelSize,
          cutSize,
          gsm,
          noOfPaper,
          { layerName },
          idx,
          product.flute
        );
      }

      // Subtract already-allocated weight/mtr on active JCs (already removed from freeReelStock via activeReservedWeight)
      let activeJcAllocated = 0;
      for (const jc of matchingActiveJcs) {
        const jcLayers = jc.productSnapshot?.layers;
        activeJcAllocated += getJobCardLayerAllocatedQty(jcLayers, idx, layerName);
      }

      const netLayerNeed = Math.max(0, grossLayerNeed - activeJcAllocated);

      if (!openPoNeedBySpec[sKey]) {
        openPoNeedBySpec[sKey] = {
          need: 0,
          poSet: new Set<string>(),
          openBoxes: 0,
          freeFg: 0,
          netBoxes: 0,
        };
      }
      openPoNeedBySpec[sKey].need += netLayerNeed;
      openPoNeedBySpec[sKey].poSet.add(poTag);

      const itemUsage = getOrCreateItemUsage(sKey, itemKey, {
        productId: product.id,
        productName: po.productName || product.itemName || '',
        customerName: po.customerName || product.customerName || '',
      });

      if (!countedSpecForThisPo.has(sKey)) {
        countedSpecForThisPo.add(sKey);
        itemUsage.openPoQty += poBalance;
        itemUsage.netToMakeQty += netBoxes;
        if (poTag && !itemUsage.poNumbers.includes(poTag)) {
          itemUsage.poNumbers.push(poTag);
        }
        openPoNeedBySpec[sKey].openBoxes += poBalance;
        openPoNeedBySpec[sKey].netBoxes += netBoxes;
      }
      itemUsage.paperNeedQty += netLayerNeed;
    });
  }

  // 6. N-Day Outward Consumption Breakdown (with Item names!)
  const consumptionBySpec: Record<
    string,
    { total: number; count: number; directTotal: number; directCount: number }
  > = {};

  for (const tx of outwardTransactions) {
    if (tx.isArchived || tx.type !== 'OUTWARD') continue;
    const qty = Math.max(0, Number(tx.quantity) || 0);
    if (qty <= 0) continue;

    const reel =
      (tx.reelId ? reelsById[tx.reelId] : undefined) ||
      (tx.reelNumber ? reelsByNo[String(tx.reelNumber).trim().toUpperCase()] : undefined);
    if (!reel) continue;

    const pt = normalizeReorderPaperType(reel.paperType);
    const size = Number(reel.reelSize) || 0;
    const bf = String(reel.bf || '').trim();
    const gsm = Number(reel.gsm) || 0;
    if (!pt || size <= 0) continue;

    const sKey = ensureSpecMeta(pt, size, bf, gsm);
    if (!consumptionBySpec[sKey]) {
      consumptionBySpec[sKey] = { total: 0, count: 0, directTotal: 0, directCount: 0 };
    }
    consumptionBySpec[sKey].total += qty;
    consumptionBySpec[sKey].count += 1;

    // Resolve Job Card -> Product / Item
    const jc =
      (tx.jobCardId ? jobCardsById[tx.jobCardId] : undefined) ||
      (tx.jobCardId ? jobCardsByNo[String(tx.jobCardId).trim().toUpperCase()] : undefined);

    if (jc) {
      const itemKey =
        jc.productId || makeFallbackItemKey(jc.customerName, jc.productName);
      const usage = getOrCreateItemUsage(sKey, itemKey, {
        productId: jc.productId || undefined,
        productName: jc.productName || `JC #${jc.jobCardNo || ''}`,
        customerName: jc.customerName || '',
      });
      usage.consumedQty += qty;
    } else {
      consumptionBySpec[sKey].directTotal += qty;
      consumptionBySpec[sKey].directCount += 1;
      const usage = getOrCreateItemUsage(sKey, '__MANUAL_OUTWARD__', {
        productName: 'Direct / Manual Outward',
        customerName: '',
      });
      usage.consumedQty += qty;
    }
  }

  // 7. Active Mill Paper Orders grouped by specKey
  const activeOrdersBySpec: Record<string, MillPaperOrder[]> = {};
  for (const ord of reorderConfig?.millOrders || []) {
    if (ord.status !== 'ORDERED') continue;
    const sKey = buildReelSpecKey(ord.paperType, ord.reelSize, ord.bf, ord.gsm);
    if (!activeOrdersBySpec[sKey]) activeOrdersBySpec[sKey] = [];
    activeOrdersBySpec[sKey].push(ord);
  }

  // 7b. Active Job Card Reserved Reel Breakdown grouped by specKey + jobCardId
  const reservedJobsBySpec: Record<string, Record<string, SpecReservedJobDetail>> = {};
  for (const jc of jobCards) {
    if (jc.isArchived || jc.deletedAt) continue;
    const st = String(jc.status || '').toUpperCase();
    if (st !== 'PENDING' && st !== 'PENDING APPROVAL' && st !== 'IN_PROCESS') continue;

    const layers = jc.productSnapshot?.layers;
    if (!Array.isArray(layers)) continue;

    const seenAllocKeys = new Set<string>();
    layers.forEach((layer: any, lIdx: number) => {
      const layerName = layer?.layerName || layer?.name || `Layer ${lIdx + 1}`;
      const allocList: Array<{ reelId?: string; reelNumber?: string; weight: number }> = [];
      if (Array.isArray(layer?.allocatedReels)) {
        layer.allocatedReels.forEach((a: any) => {
          const w = Number(a?.allocatedWeight) || 0;
          if (w > 0) {
            allocList.push({ reelId: a.reelId, reelNumber: a.reelNumber, weight: w });
          }
        });
      } else {
        const legW = Number(layer?.allocatedReelWeight) || 0;
        if (legW > 0) {
          allocList.push({
            reelId: layer.allocatedReelId,
            reelNumber: layer.allocatedReelNumber,
            weight: legW,
          });
        }
      }

      for (const alloc of allocList) {
        const reel =
          (alloc.reelId ? reelsById[alloc.reelId] : undefined) ||
          (alloc.reelNumber ? reelsByNo[String(alloc.reelNumber).trim().toUpperCase()] : undefined);
        if (!reel || reel.isArchived || (Number(reel.currentBalance) || 0) <= 0) continue;

        const dedupKey = `${jc.id || jc.jobCardNo}_${lIdx}_${reel.id || reel.reelNumber}`;
        if (seenAllocKeys.has(dedupKey)) continue;
        seenAllocKeys.add(dedupKey);

        const pt = normalizeReorderPaperType(reel.paperType);
        const size = Number(reel.reelSize) || 0;
        const bf = String(reel.bf || '').trim();
        const gsm = Number(reel.gsm) || 0;
        if (!pt || size <= 0) continue;

        const sKey = ensureSpecMeta(pt, size, bf, gsm);
        if (!reservedJobsBySpec[sKey]) reservedJobsBySpec[sKey] = {};
        const jcKey = String(jc.id || jc.jobCardNo || 'UNKNOWN');

        if (!reservedJobsBySpec[sKey][jcKey]) {
          reservedJobsBySpec[sKey][jcKey] = {
            jobCardId: jc.id || jcKey,
            jobCardNo: jc.jobCardNo || '-',
            productName: jc.productName || 'N/A',
            customerName: jc.customerName || '',
            status: st,
            targetDate: jc.targetDate ?? null,
            reservedQty: 0,
            reels: [],
          };
        }
        reservedJobsBySpec[sKey][jcKey].reservedQty += alloc.weight;
        reservedJobsBySpec[sKey][jcKey].reels.push({
          reelId: reel.id,
          reelNumber: String(reel.reelNumber || alloc.reelNumber || '-'),
          layerName,
          reservedQty: Math.round(alloc.weight * 100) / 100,
          reelBalance: Math.round((Number(reel.currentBalance) || 0) * 100) / 100,
        });
      }
    });
  }

  // 8. Build final unified SpecAnalysisRow array
  const rows: SpecAnalysisRow[] = [];
  const alertsBySpecKey: Record<string, SpecAnalysisRow> = {};

  for (const [specKey, meta] of Object.entries(specMeta)) {
    const stock = stockBySpec[specKey] || { physical: 0, reserved: 0, free: 0, count: 0 };
    const poInfo = openPoNeedBySpec[specKey] || {
      need: 0,
      poSet: new Set<string>(),
      openBoxes: 0,
      freeFg: 0,
      netBoxes: 0,
    };
    const cons = consumptionBySpec[specKey] || { total: 0, count: 0, directTotal: 0, directCount: 0 };
    const rule = reorderConfig?.rules?.[specKey] || null;
    const rol = rule ? Math.max(0, Number(rule.reorderLevel) || 0) : 0;
    const activeOrders = activeOrdersBySpec[specKey] || [];

    // Informational +1" alternate size stock (strictly not counted against ROL trigger)
    let alternatePlusOneStock = 0;
    for (const [otherKey, otherMeta] of Object.entries(specMeta)) {
      if (otherKey === specKey) continue;
      if (
        otherMeta.paperType === meta.paperType &&
        otherMeta.bf === meta.bf &&
        otherMeta.gsm === meta.gsm &&
        otherMeta.reelSize > meta.reelSize &&
        otherMeta.reelSize <= meta.reelSize + 1
      ) {
        alternatePlusOneStock += stockBySpec[otherKey]?.free || 0;
      }
    }

    const freeStock = Math.round(stock.free * 100) / 100;
    const openPoNetNeed = Math.round(poInfo.need * 100) / 100;
    const projectedBalance = Math.round((freeStock - openPoNetNeed) * 100) / 100;

    const orderedInTransitQty = activeOrders.reduce(
      (sum, o) => sum + (Number(o.orderedQty) || 0),
      0
    );
    const projectedBalanceWithOrders =
      Math.round((freeStock + orderedInTransitQty - openPoNetNeed) * 100) / 100;
    const hasOverdueOrder = activeOrders.some(
      (o) => Boolean(o.expectedDate && o.expectedDate < todayIso)
    );

    const consumedLastNDays = Math.round(cons.total * 100) / 100;
    const directOutwardLastNDays = Math.round(cons.directTotal * 100) / 100;
    const jobConsumedLastNDays = Math.round(Math.max(0, consumedLastNDays - directOutwardLastNDays) * 100) / 100;
    const dailyAvgConsumption = Math.round((consumedLastNDays / safeDays) * 10) / 10;
    const tenDayAvgSuggestion = roundNiceQty(dailyAvgConsumption * 10, meta.unit);

    const autoBufferQty =
      dailyAvgConsumption > 0
        ? Math.max(meta.unit === 'Mtr' ? 250 : 200, roundNiceQty(dailyAvgConsumption * 7, meta.unit))
        : rol > 0
        ? Math.max(meta.unit === 'Mtr' ? 250 : 200, roundNiceQty(rol * 0.5, meta.unit))
        : 0;

    const shortageQty = Math.round(Math.max(0, -projectedBalance) * 100) / 100;
    const deficitToRolQty = rol > 0 ? Math.round(Math.max(0, rol - projectedBalance) * 100) / 100 : 0;

    let status: ReorderStatus = 'UNCONFIGURED';
    if (rol > 0) {
      if (projectedBalance > rol) {
        status = 'SAFE';
      } else if (orderedInTransitQty > 0 && projectedBalanceWithOrders > rol) {
        status = 'ORDERED';
      } else if (projectedBalance < 0) {
        status = 'CRITICAL';
      } else {
        status = 'REORDER';
      }
    }

    const isTriggered = status === 'CRITICAL' || status === 'REORDER' || status === 'ORDERED';
    const grossSuggestedOrderQty = isTriggered
      ? roundNiceQty(deficitToRolQty + autoBufferQty, meta.unit)
      : 0;
    const netSuggestedOrderQty = isTriggered
      ? Math.max(0, roundNiceQty(grossSuggestedOrderQty - orderedInTransitQty, meta.unit))
      : 0;

    const itemsList = Object.values(itemSpecRegistry[specKey] || {}).sort(
      (a, b) =>
        b.paperNeedQty - a.paperNeedQty ||
        b.consumedQty - a.consumedQty ||
        b.openPoQty - a.openPoQty
    );

    const totalItemFreeFgBoxes = itemsList.reduce((sum, it) => sum + (it.freeFgQty || 0), 0);

    const reservedByJobs = Object.values(reservedJobsBySpec[specKey] || {})
      .map((j) => ({ ...j, reservedQty: Math.round(j.reservedQty * 100) / 100 }))
      .sort((a, b) => b.reservedQty - a.reservedQty);

    const reservedReels = (reservedReelsBySpec[specKey] || [])
      .slice()
      .sort((a, b) => b.activeReservedWeight - a.activeReservedWeight);

    const relatedSameSizeSpecs: RelatedSizeStockDetail[] = [];
    for (const [otherKey, otherMeta] of Object.entries(specMeta)) {
      if (otherKey === specKey) continue;
      if (otherMeta.paperType !== meta.paperType || otherMeta.reelSize !== meta.reelSize) continue;
      const oStock = stockBySpec[otherKey];
      if (!oStock || (oStock.physical <= 0 && oStock.reserved <= 0)) continue;

      const oReservedJobs = Object.values(reservedJobsBySpec[otherKey] || {})
        .map((j) => ({ ...j, reservedQty: Math.round(j.reservedQty * 100) / 100 }))
        .sort((a, b) => b.reservedQty - a.reservedQty);

      relatedSameSizeSpecs.push({
        specKey: otherKey,
        label: formatReelSpecLabel(otherMeta),
        bf: otherMeta.bf,
        gsm: otherMeta.gsm,
        unit: otherMeta.unit,
        physicalStock: Math.round(oStock.physical * 100) / 100,
        reservedStock: Math.round(oStock.reserved * 100) / 100,
        freeStock: Math.round(oStock.free * 100) / 100,
        reservedByJobs: oReservedJobs,
      });
    }
    relatedSameSizeSpecs.sort((a, b) => {
      const aCompat = Math.abs(a.gsm - meta.gsm) <= 20 ? 0 : 1;
      const bCompat = Math.abs(b.gsm - meta.gsm) <= 20 ? 0 : 1;
      if (aCompat !== bCompat) return aCompat - bCompat;
      if (b.reservedStock !== a.reservedStock) return b.reservedStock - a.reservedStock;
      return b.physicalStock - a.physicalStock;
    });

    const row: SpecAnalysisRow = {
      specKey,
      label: formatReelSpecLabel(meta),
      paperType: meta.paperType,
      reelSize: meta.reelSize,
      bf: meta.bf,
      gsm: meta.gsm,
      unit: meta.unit,

      physicalStock: Math.round(stock.physical * 100) / 100,
      reservedStock: Math.round(stock.reserved * 100) / 100,
      freeStock,
      reelCount: stock.count,
      alternatePlusOneStock: Math.round(alternatePlusOneStock * 100) / 100,
      reservedByJobs,
      reservedReels,
      relatedSameSizeSpecs,

      openPoNetNeed,
      openPoCount: poInfo.poSet.size,
      totalItemOpenPoBoxes: poInfo.openBoxes,
      totalItemFreeFgBoxes,
      totalItemNetToMakeBoxes: poInfo.netBoxes,

      analysisDays: safeDays,
      consumedLastNDays,
      jobConsumedLastNDays,
      directOutwardLastNDays,
      directOutwardCountLastNDays: cons.directCount,
      dailyAvgConsumption,
      tenDayAvgSuggestion,
      txCountLastNDays: cons.count,

      rule,
      reorderLevel: rol,
      projectedBalance,
      orderedInTransitQty,
      projectedBalanceWithOrders,
      activeMillOrders: activeOrders,
      hasOverdueOrder,

      shortageQty,
      deficitToRolQty,
      autoBufferQty,
      grossSuggestedOrderQty,
      netSuggestedOrderQty,

      status,
      items: itemsList,
    };

    rows.push(row);
    alertsBySpecKey[specKey] = row;
  }

  // Summary across configured specs
  const configured = rows.filter((r) => r.reorderLevel > 0);
  const criticalCount = configured.filter((r) => r.status === 'CRITICAL').length;
  const reorderDueCount = configured.filter((r) => r.status === 'REORDER').length;
  const orderedCount = configured.filter((r) => r.status === 'ORDERED').length;
  const safeCount = configured.filter((r) => r.status === 'SAFE').length;

  return {
    rows,
    summary: {
      configuredCount: configured.length,
      criticalCount,
      reorderDueCount,
      orderedCount,
      safeCount,
      totalAlertCount: criticalCount + reorderDueCount,
    },
    alertsBySpecKey,
  };
}
