import type { JobCostingData, JobCostingLayer, SaleRateSource } from './jobCostingTypes';
import { updateJobCard } from '../../lib/supabase/jobCardService';
import { unreserveAllReelsForJobCard } from '../../lib/supabase/reelService';
import { DEFAULT_STANDARD_CONVERSION_COST } from '../../lib/conversionCostService';
import {
  isFluteLayer,
  getLayerFluteType,
  getFluteTakeUpFactor,
  isHdpeLayer,
  calculateHdpeConsumption,
  hdpeMtrToKg,
  HDPE_SIZE_MATCH_OFFSETS,
} from '../../lib/corrugationUtils';

const STORAGE_KEY_PREFIX = 'packwell_job_costing_';
export const DEFAULT_SCRAP_PERCENT = 5;

export const getStoredCostingData = (jobCardId: string): JobCostingData | null => {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${jobCardId}`);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Error reading costing from localStorage', e);
  }
  return null;
};

export const saveCostingData = async (
  jobCardId: string,
  costingData: JobCostingData,
  user: string = 'System'
): Promise<void> => {
  const lockedPayload: JobCostingData = {
    ...costingData,
    isConversionRateLocked: true,
    lastUpdated: new Date().toISOString(),
  };

  // 1. Save to localStorage immediately for instant local persistence
  try {
    localStorage.setItem(
      `${STORAGE_KEY_PREFIX}${jobCardId}`,
      JSON.stringify(lockedPayload)
    );
  } catch (e) {
    console.error('Error writing costing to localStorage', e);
  }

  // 2. Persist to Supabase in job_cards record
  try {
    await updateJobCard(
      jobCardId,
      { costingData: lockedPayload },
      user,
      { log: true, logAction: 'SAVE_JOB_COSTING' }
    );
  } catch (e) {
    console.warn('Could not sync costing to Supabase, local cache retained:', e);
  }

  // 3. Automatically unreserve all reels when DPR weight is filled for layers
  const hasDpr = costingData.layers.some(
    (l) => l.dprWeight !== null && Number(l.dprWeight) > 0
  );
  if (hasDpr) {
    try {
      await unreserveAllReelsForJobCard(jobCardId, costingData.jobCardNo, user);
    } catch (unresErr) {
      console.warn('Could not auto-unreserve reels on costing save:', unresErr);
    }
  }
};

export interface SaleRateLookupContext {
  finishGoods?: any[];
  products?: any[];
  purchaseOrders?: any[];
  reels?: any[];
}

/**
 * Smart lookup for paper reel rate based on paper specification (GSM + BF + PaperType).
 * Picks the most recent purchase rate from inventory matching the spec.
 */
export const lookupPaperSpecRate = (
  gsm: number,
  bf: string | number,
  paperType: string | undefined,
  reelsInventory: any[],
  reelSize?: number | string
): number => {
  const targetGsm = Number(gsm || 0);
  const targetBf = String(bf || '').trim().toUpperCase();
  const targetPt = String(paperType || '').trim().toUpperCase();
  const targetSize = Number(reelSize || 0);

  if (targetPt !== 'HDPE' && !targetGsm && !targetBf) return 0;

  const validReels = (reelsInventory || []).filter((r: any) => {
    const rate = Number(r.rate || r.purchaseRate || 0);
    return rate > 0;
  });

  if (validReels.length === 0) return 0;

  const sortByNewest = (arr: any[]) =>
    [...arr].sort((a, b) => {
      const da = new Date(a.createdAt || a.created_at || a.date || 0).getTime();
      const db = new Date(b.createdAt || b.created_at || b.date || 0).getTime();
      return db - da;
    });

  // Dedicated HDPE per-meter rate lookup: match HDPE + Reel Size (exact, -0.5", +0.5", +1.0")
  if (targetPt === 'HDPE') {
    const hdpeReels = validReels.filter((r: any) => {
      const rPt = String(r.paperType || r.paper_type || '').trim().toUpperCase();
      return rPt === 'HDPE';
    });
    if (hdpeReels.length === 0) return 0;

    if (targetSize > 0) {
      for (const offset of HDPE_SIZE_MATCH_OFFSETS) {
        const matchSize = Math.round((targetSize + offset) * 100) / 100;
        const sizeMatches = hdpeReels.filter(
          (r: any) => Math.abs((Number(r.reelSize || r.reel_size || 0)) - matchSize) < 0.01
        );
        if (sizeMatches.length > 0) {
          const newest = sortByNewest(sizeMatches)[0];
          return Number(newest.rate || newest.purchaseRate || 0);
        }
      }
    }

    const newestHdpe = sortByNewest(hdpeReels)[0];
    return Number(newestHdpe.rate || newestHdpe.purchaseRate || 0);
  }

  // 1. Exact match on GSM + BF + PaperType
  if (targetGsm > 0 && targetBf && targetPt) {
    const exact = validReels.filter((r: any) => {
      const rGsm = Number(r.gsm || 0);
      const rBf = String(r.bf || '').trim().toUpperCase();
      const rPt = String(r.paperType || r.paper_type || '').trim().toUpperCase();
      return rGsm === targetGsm && rBf === targetBf && (rPt === targetPt || rPt.includes(targetPt) || targetPt.includes(rPt));
    });
    if (exact.length > 0) {
      return Number(sortByNewest(exact)[0].rate || sortByNewest(exact)[0].purchaseRate || 0);
    }
  }

  // 2. Match on GSM + BF
  if (targetGsm > 0 && targetBf) {
    const gsmBf = validReels.filter((r: any) => {
      const rGsm = Number(r.gsm || 0);
      const rBf = String(r.bf || '').trim().toUpperCase();
      return rGsm === targetGsm && rBf === targetBf;
    });
    if (gsmBf.length > 0) {
      return Number(sortByNewest(gsmBf)[0].rate || sortByNewest(gsmBf)[0].purchaseRate || 0);
    }
  }

  // 3. Fallback on GSM only
  if (targetGsm > 0) {
    const gsmOnly = validReels.filter((r: any) => Number(r.gsm || 0) === targetGsm);
    if (gsmOnly.length > 0) {
      return Number(sortByNewest(gsmOnly)[0].rate || sortByNewest(gsmOnly)[0].purchaseRate || 0);
    }
  }

  return 0;
};

export const lookupAutoSaleRate = (
  jobCardOrIdentity: {
    productId?: string | null;
    productName?: string | null;
    customerName?: string | null;
    poId?: string | null;
    poNo?: string | null;
    productSnapshot?: any;
  },
  context: SaleRateLookupContext = {}
): { rate: number | null; source: SaleRateSource } => {
  const { finishGoods = [], products = [], purchaseOrders = [] } = context;

  const jcProductId = jobCardOrIdentity.productId || jobCardOrIdentity.productSnapshot?.id || '';
  const jcItemName = String(
    jobCardOrIdentity.productName || jobCardOrIdentity.productSnapshot?.itemName || ''
  )
    .trim()
    .toLowerCase();
  const jcCustName = String(
    jobCardOrIdentity.customerName || jobCardOrIdentity.productSnapshot?.customerName || ''
  )
    .trim()
    .toLowerCase();

  // 1. Priority 1: Finish Goods (rate > 0)
  if (finishGoods.length > 0) {
    const byProdId = jcProductId
      ? finishGoods.find((fg) => fg && fg.productId === jcProductId && Number(fg.rate) > 0)
      : undefined;
    if (byProdId) {
      return { rate: Number(byProdId.rate), source: 'FINISH_GOODS' };
    }

    const byNameAndCust =
      jcItemName && jcCustName
        ? finishGoods.find(
          (fg) =>
            fg &&
            String(fg.productName || '').trim().toLowerCase() === jcItemName &&
            String(fg.customerName || '').trim().toLowerCase() === jcCustName &&
            Number(fg.rate) > 0
        )
        : undefined;
    if (byNameAndCust) {
      return { rate: Number(byNameAndCust.rate), source: 'FINISH_GOODS' };
    }

    const byNameOnly = jcItemName
      ? finishGoods.find(
        (fg) =>
          fg &&
          String(fg.productName || '').trim().toLowerCase() === jcItemName &&
          Number(fg.rate) > 0
      )
      : undefined;
    if (byNameOnly) {
      return { rate: Number(byNameOnly.rate), source: 'FINISH_GOODS' };
    }
  }

  // 2. Priority 2: Master Data (products table)
  if (products.length > 0) {
    const prod =
      (jcProductId ? products.find((p) => p && p.id === jcProductId) : undefined) ||
      (jcItemName && jcCustName
        ? products.find(
          (p) =>
            p &&
            String(p.itemName || '').trim().toLowerCase() === jcItemName &&
            String(p.customerName || '').trim().toLowerCase() === jcCustName
        )
        : undefined) ||
      (jcItemName
        ? products.find(
          (p) => p && String(p.itemName || '').trim().toLowerCase() === jcItemName
        )
        : undefined);

    if (prod) {
      const masterRate = Number(prod.customerRate || prod.rate || prod.actualCosting || 0);
      if (masterRate > 0) {
        return { rate: masterRate, source: 'MASTER_DATA' };
      }
    }
  }

  // 3. Priority 3: Linked PO or Latest PO for same product
  if (purchaseOrders.length > 0) {
    const poById = jobCardOrIdentity.poId
      ? purchaseOrders.find((po) => po && po.id === jobCardOrIdentity.poId && Number(po.rate) > 0)
      : undefined;
    if (poById) {
      return { rate: Number(poById.rate), source: 'PO' };
    }

    const poByNo = jobCardOrIdentity.poNo
      ? purchaseOrders.find((po) => {
        if (!po || po.poNo !== jobCardOrIdentity.poNo || !(Number(po.rate) > 0)) return false;
        if (jcProductId && po.productId) return po.productId === jcProductId;
        if (jcItemName && po.productName) return po.productName.trim().toLowerCase() === jcItemName;
        return true;
      })
      : undefined;
    if (poByNo) {
      return { rate: Number(poByNo.rate), source: 'PO' };
    }

    const poByProd = jcProductId
      ? purchaseOrders.find(
        (po) => po && !po.isArchived && po.productId === jcProductId && Number(po.rate) > 0
      )
      : undefined;
    if (poByProd) {
      return { rate: Number(poByProd.rate), source: 'PO' };
    }
  }

  return { rate: null, source: 'NONE' };
};

/**
 * Shared pure recalculation engine used by both buildJobCostingData and JobCostingDetailModal.
 */
export const calculateFullJobCosting = (
  current: Pick<
    JobCostingData,
    | 'jobCardId'
    | 'jobCardNo'
    | 'jobCardDate'
    | 'dprDate'
    | 'jobName'
    | 'productId'
    | 'customerId'
    | 'customerName'
    | 'poId'
    | 'poNo'
    | 'orderBoxQty'
    | 'notes'
    | 'isConversionRateLocked'
  >,
  manfBoxQty: number | null,
  saleRatePerBox: number | null | undefined,
  saleRateSource: SaleRateSource,
  layers: JobCostingLayer[],
  conversionRateUsed: number
): JobCostingData => {
  const orderQty = current.orderBoxQty || 0;
  const lessBoxQty = manfBoxQty !== null ? Math.max(0, orderQty - manfBoxQty) : 0;

  const updatedLayers: JobCostingLayer[] = layers.map((l) => {
    const isHdpe = Boolean(l.isHdpe || isHdpeLayer(l));
    const unit: 'Kg' | 'Mtr' = isHdpe ? 'Mtr' : 'Kg';
    const layerReelSize = parseFloat(String(l.reelSize || 0)) || 0;

    const reelRate = Number(l.reelRate || 0);
    const allocatedValue = Math.round((l.allocatedWeight || 0) * reelRate);
    const allocatedWeightKg = isHdpe
      ? hdpeMtrToKg(l.allocatedWeight || 0, layerReelSize)
      : (l.allocatedWeight || 0);

    const dprWeight =
      l.dprWeight !== null && l.dprWeight !== undefined ? Number(l.dprWeight) : null;
    const dprWeightKg =
      dprWeight !== null
        ? isHdpe
          ? hdpeMtrToKg(dprWeight, layerReelSize)
          : dprWeight
        : null;
    const dprValue = dprWeight !== null ? Math.round(dprWeight * reelRate) : null;

    const paperWeightPerBox = orderQty > 0 ? l.allocatedWeight / orderQty : 0;
    const perBoxCost = Math.round(paperWeightPerBox * reelRate * 100) / 100;
    const lessBoxWeightLoss = Math.round(lessBoxQty * paperWeightPerBox * 100) / 100;
    const lessBoxValueLoss = Math.round(lessBoxWeightLoss * reelRate);

    return {
      ...l,
      isHdpe,
      unit,
      reelRate,
      allocatedWeightKg,
      allocatedValue,
      dprWeight,
      dprWeightKg,
      dprValue,
      paperWeightPerBox,
      perBoxCost,
      lessBoxQty,
      lessBoxWeightLoss,
      lessBoxValueLoss,
    };
  });

  // Totals in Kg (for HDPE layers, use converted Kg via 2" × 250 Mtr = 1 Kg so Mtr is never added directly to Kg)
  const totalAllocatedWeight = updatedLayers.reduce(
    (sum, l) => sum + (l.allocatedWeightKg ?? l.allocatedWeight ?? 0),
    0
  );
  const totalAllocatedValue = updatedLayers.reduce((sum, l) => sum + (l.allocatedValue || 0), 0);
  const hasDpr = updatedLayers.some((l) => l.dprWeight !== null);
  const totalDprWeight = updatedLayers.reduce(
    (sum, l) => sum + (l.dprWeightKg ?? l.dprWeight ?? 0),
    0
  );
  const totalDprValue = updatedLayers.reduce((sum, l) => sum + (l.dprValue || 0), 0);
  const totalLessBoxLoss = updatedLayers.reduce((sum, l) => sum + (l.lessBoxValueLoss || 0), 0);

  // Full Costing Formula:
  // 1. Actual DPR Weight (no +5% added to weight)
  // 2. Paper Cost = Actual DPR Paper Value (totalDprValue)
  // 3. Conversion Cost = Actual DPR Weight * Conversion Rate
  // 4. Base Cost = Paper Cost + Conversion Cost; Total Manufacturing Cost = Base Cost + 5%
  // 5. Total Sale Value = Manufactured Box Qty * Sale Rate
  // 6. Actual P/L = Total Sale Value - Total Manufacturing Cost
  const scrapPercent = DEFAULT_SCRAP_PERCENT;
  const roundedDprWeight = Math.round(totalDprWeight * 100) / 100;
  const roundedDprValue = Math.round(totalDprValue);
  const cleanConvRate = Number.isFinite(Number(conversionRateUsed))
    ? Number(conversionRateUsed)
    : DEFAULT_STANDARD_CONVERSION_COST;
  const conversionCost = hasDpr ? Math.round(roundedDprWeight * cleanConvRate) : 0;
  const baseManufacturingCost = hasDpr ? roundedDprValue + conversionCost : 0;
  const scrapAmount = hasDpr ? Math.round(baseManufacturingCost * (scrapPercent / 100)) : 0;
  const totalManufacturingCost = hasDpr ? baseManufacturingCost + scrapAmount : 0;

  const cleanSaleRate =
    saleRatePerBox !== null && saleRatePerBox !== undefined && Number(saleRatePerBox) > 0
      ? Number(saleRatePerBox)
      : saleRatePerBox === 0
        ? 0
        : null;

  const totalSaleValue =
    manfBoxQty !== null && cleanSaleRate !== null && cleanSaleRate > 0
      ? Math.round(manfBoxQty * cleanSaleRate)
      : null;

  const paperVariancePL = hasDpr
    ? Math.round(totalAllocatedValue - totalDprValue - totalLessBoxLoss)
    : null;

  const netProfitLoss =
    hasDpr && totalSaleValue !== null
      ? Math.round(totalSaleValue - totalManufacturingCost)
      : null;

  return {
    ...current,
    manfBoxQty,
    saleRatePerBox: cleanSaleRate,
    saleRateSource,
    layers: updatedLayers,
    totalAllocatedWeight,
    totalAllocatedValue,
    totalDprWeight: roundedDprWeight,
    totalDprValue: roundedDprValue,
    scrapPercent,
    baseManufacturingCost,
    scrapAmount,
    conversionRateUsed: cleanConvRate,
    isConversionRateLocked: current.isConversionRateLocked,
    conversionCost,
    totalManufacturingCost,
    totalSaleValue,
    totalLessBoxLoss,
    paperVariancePL,
    netProfitLoss,
    isCompleted: hasDpr && manfBoxQty !== null && cleanSaleRate !== null && cleanSaleRate > 0,
    notes: current.notes || '',
    lastUpdated: new Date().toISOString(),
  };
};

export interface BuildJobCostingOptions {
  finishGoods?: any[];
  products?: any[];
  purchaseOrders?: any[];
  currentStandardConversionRate?: number;
}

/**
 * Builds or refreshes the JobCostingData structure for a given Job Card
 */
export const buildJobCostingData = (
  jobCard: any,
  reelsInventory: any[] = [],
  options: BuildJobCostingOptions = {}
): JobCostingData => {
  const {
    finishGoods = [],
    products = [],
    purchaseOrders = [],
    currentStandardConversionRate = DEFAULT_STANDARD_CONVERSION_COST,
  } = options;

  // Check if previously saved
  const dbSaved = jobCard.costingData || null;
  const localSaved = getStoredCostingData(jobCard.id);
  const saved =
    dbSaved && localSaved
      ? String(localSaved.lastUpdated || '') > String(dbSaved.lastUpdated || '')
        ? localSaved
        : dbSaved
      : dbSaved || localSaved;
  const snapshot = jobCard.productSnapshot || {};
  const orderBoxQty = Number(jobCard.orderQty || jobCard.quantity || 0);
  const isCorrectedJobCard = Boolean(jobCard.lastCorrectedAt);

  // Map of reel rates from inventory
  const reelRateMap: Record<string, number> = {};
  reelsInventory.forEach((r: any) => {
    const rate = Number(r.rate || r.purchaseRate || 0);
    if (r.reelNumber) reelRateMap[String(r.reelNumber).trim().toUpperCase()] = rate;
    if (r.id) reelRateMap[String(r.id)] = rate;
  });

  const rawLayers = snapshot.layers || [];
  const ups = Number(snapshot.ups) > 0 ? Number(snapshot.ups) : 1;
  const noOfPaper = Math.ceil(orderBoxQty / ups);
  const snapReelSize = Number(snapshot.reelSize || 0);
  const snapCutSize = Number(snapshot.cutSize || 0);

  const layers: JobCostingLayer[] = rawLayers.map((layer: any, idx: number) => {
    const savedLayer = saved?.layers?.find((l: any) => l.layerIndex === idx);
    const layerName = layer.layerName || `Layer ${idx + 1}`;
    const gsm = Number(layer.gsm || savedLayer?.gsm || 0);
    const bf = layer.bf || savedLayer?.bf || '';
    const paperType = layer.paperType || savedLayer?.paperType || '';
    const isHdpe = isHdpeLayer({ layerName, paperType });
    const isFlute = isHdpe ? false : isFluteLayer(layer, idx);
    const fluteCode = isFlute ? getLayerFluteType(snapshot.flute, idx) : '';
    const fluteFactor = isFlute ? getFluteTakeUpFactor(layer, idx, snapshot.flute) : 1.0;

    let baseWeightWithoutFlute = 0;
    if (isHdpe && snapCutSize > 0 && orderBoxQty > 0) {
      baseWeightWithoutFlute = calculateHdpeConsumption(snapCutSize, ups, orderBoxQty, snapReelSize).totalKg;
    } else if (snapReelSize > 0 && snapCutSize > 0 && gsm > 0 && noOfPaper > 0) {
      baseWeightWithoutFlute = Math.round(((snapReelSize * snapCutSize * gsm) / 3100 / 500 * noOfPaper) * 100) / 100;
    }

    let reelNumber = '';
    let reelSize = layer.reqSize || snapshot.reelSize || '';
    let allocatedWeight = 0;

    if (isHdpe) {
      reelNumber = Array.isArray(layer.allocatedReels) && layer.allocatedReels.length > 0
        ? layer.allocatedReels.map((r: any) => r.reelNumber).filter(Boolean).join(', ')
        : String(layer.allocatedReelNumber || '');
      allocatedWeight =
        snapCutSize > 0 && orderBoxQty > 0
          ? calculateHdpeConsumption(snapCutSize, ups, orderBoxQty, snapReelSize).totalMtr
          : Number(layer.requiredWeight || layer.calculatedWeight || layer.weight || 0);
      if (snapReelSize > 0) reelSize = snapReelSize;
    } else if (layer.allocatedReels && Array.isArray(layer.allocatedReels) && layer.allocatedReels.length > 0) {
      reelNumber = layer.allocatedReels.map((r: any) => r.reelNumber).filter(Boolean).join(', ');
      if (isCorrectedJobCard && (layer.requiredWeight !== undefined || layer.calculatedWeight !== undefined)) {
        allocatedWeight = Number(layer.requiredWeight ?? layer.calculatedWeight ?? 0);
        if (snapReelSize > 0) reelSize = snapReelSize;
      } else {
        allocatedWeight = layer.allocatedReels.reduce(
          (sum: number, r: any) => sum + (Number(r.allocatedWeight) || 0),
          0
        );
        const firstAlloc = layer.allocatedReels[0];
        if (firstAlloc?.reelSize) reelSize = firstAlloc.reelSize;
      }
    } else if (layer.allocatedReelNumber) {
      reelNumber = String(layer.allocatedReelNumber);
      if (isCorrectedJobCard && (layer.requiredWeight !== undefined || layer.calculatedWeight !== undefined)) {
        allocatedWeight = Number(layer.requiredWeight ?? layer.calculatedWeight ?? 0);
        if (snapReelSize > 0) reelSize = snapReelSize;
      } else {
        allocatedWeight = Number(layer.allocatedReelWeight || layer.requiredWeight || 0);
      }
    } else {
      allocatedWeight = Number(layer.requiredWeight || layer.calculatedWeight || layer.weight || 0);
    }

    const firstAlloc = layer.allocatedReels?.[0];
    const specChanged =
      Boolean(savedLayer) &&
      (Number(savedLayer!.gsm || 0) !== gsm ||
        String(savedLayer!.bf || '').trim() !== String(bf || '').trim() ||
        String(savedLayer!.paperType || '').trim() !== String(paperType || '').trim());
    const allocSpecMismatch = Boolean(
      isCorrectedJobCard &&
      !isHdpe &&
      firstAlloc &&
      ((Number(firstAlloc.gsm || 0) > 0 && Number(firstAlloc.gsm || 0) !== gsm) ||
        (firstAlloc.bf && String(firstAlloc.bf).trim() !== String(bf || '').trim()))
    );

    const effectiveReelSize = Number(reelSize || snapReelSize || 0);
    let reelRate = specChanged ? 0 : savedLayer?.reelRate;
    if (allocSpecMismatch) {
      const correctedSpecRate = lookupPaperSpecRate(gsm, bf, paperType, reelsInventory, effectiveReelSize);
      if (correctedSpecRate > 0) {
        reelRate = correctedSpecRate;
      }
    }

    if (reelRate === undefined || reelRate === null || reelRate === 0) {
      if (isHdpe) {
        reelRate = lookupPaperSpecRate(90, '', 'HDPE', reelsInventory, effectiveReelSize);
      } else {
        if (specChanged || allocSpecMismatch) {
          reelRate = lookupPaperSpecRate(gsm, bf, paperType, reelsInventory, effectiveReelSize);
        }
        if (!reelRate || reelRate === 0) {
          if (layer.allocatedReels && layer.allocatedReels.length > 0) {
            const firstReelNo = String(layer.allocatedReels[0].reelNumber || '').trim().toUpperCase();
            const firstReelId = String(layer.allocatedReels[0].reelId || '');
            reelRate = reelRateMap[firstReelNo] || reelRateMap[firstReelId] || 0;
          } else if (reelNumber) {
            reelRate = reelRateMap[reelNumber.trim().toUpperCase()] || 0;
          } else {
            reelRate = 0;
          }
        }

        // Smart Fallback: If reel rate is still 0 (e.g. reel allocation skipped, or reel had no rate),
        // auto-fetch latest purchase rate from inventory matching paper spec (HDPE: Reel Size, Paper: GSM + BF + Type)
        if (!reelRate || reelRate === 0) {
          reelRate = lookupPaperSpecRate(gsm, bf, paperType, reelsInventory, effectiveReelSize);
        }
      }
    }

    const dprWeight = savedLayer?.dprWeight !== undefined ? savedLayer.dprWeight : null;

    return {
      layerIndex: idx,
      layerName,
      reelSize,
      reelNumber,
      gsm: isHdpe ? (gsm || 90) : gsm,
      bf: isHdpe ? '' : bf,
      paperType,
      unit: isHdpe ? 'Mtr' : 'Kg',
      isHdpe,
      isFlute,
      fluteCode,
      fluteFactor,
      baseWeightWithoutFlute,
      allocatedWeight,
      reelRate,
      allocatedValue: 0,
      dprWeight,
      dprValue: null,
      paperWeightPerBox: 0,
      perBoxCost: 0,
      lessBoxQty: 0,
      lessBoxWeightLoss: 0,
      lessBoxValueLoss: 0,
    };
  });

  // Resolve Sale Rate: Saved Manual Override -> Finish Goods -> Master Data -> Linked/Latest PO
  let resolvedSaleRate: number | null = null;
  let saleRateSource: SaleRateSource = 'NONE';

  if (saved?.saleRatePerBox !== undefined && saved?.saleRatePerBox !== null && Number(saved.saleRatePerBox) > 0) {
    resolvedSaleRate = Number(saved.saleRatePerBox);
    saleRateSource = saved.saleRateSource || 'SAVED_MANUAL';
  } else {
    const autoLookup = lookupAutoSaleRate(jobCard, {
      finishGoods,
      products,
      purchaseOrders,
    });
    resolvedSaleRate = autoLookup.rate;
    saleRateSource = autoLookup.source;
  }

  // Lock rule for Old vs New jobs:
  // 1. If saved job already recorded conversionRateUsed, keep that locked rate.
  // 2. If legacy saved job (already has DPR weights entered pre-feature), keep it at default ₹12/Kg so old jobs don't shift when global rate is modified.
  // 3. Otherwise (pending / new job), use the current active Standard Conversion Rate.
  const hasSavedDpr = Array.isArray(saved?.layers) && saved.layers.some((l: any) => l?.dprWeight !== null && l?.dprWeight !== undefined);
  let conversionRateUsed = currentStandardConversionRate;
  let isConversionRateLocked = false;

  if (saved?.conversionRateUsed !== undefined && saved?.conversionRateUsed !== null) {
    conversionRateUsed = Number(saved.conversionRateUsed);
    isConversionRateLocked = true;
  } else if (hasSavedDpr) {
    conversionRateUsed = DEFAULT_STANDARD_CONVERSION_COST;
    isConversionRateLocked = true;
  }

  const manfBoxQty =
    saved?.manfBoxQty !== undefined && saved?.manfBoxQty !== null
      ? Number(saved.manfBoxQty)
      : null;

  return calculateFullJobCosting(
    {
      jobCardId: jobCard.id,
      jobCardNo: jobCard.jobCardNo || 'N/A',
      jobCardDate:
        jobCard.targetDate || (jobCard.createdAt ? String(jobCard.createdAt).slice(0, 10) : ''),
      dprDate: saved?.dprDate ?? null,
      jobName: jobCard.productName || snapshot.itemName || 'Unnamed Job',
      productId: jobCard.productId ?? null,
      customerId: jobCard.customerId ?? null,
      customerName: jobCard.customerName ?? snapshot.customerName ?? null,
      poId: jobCard.poId ?? null,
      poNo: jobCard.poNo ?? null,
      orderBoxQty,
      notes: saved?.notes || '',
      isConversionRateLocked,
    },
    manfBoxQty,
    resolvedSaleRate,
    saleRateSource,
    layers,
    conversionRateUsed
  );
};
