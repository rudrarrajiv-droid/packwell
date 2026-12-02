import { getConcurrentPartnerIndices } from './corrugatorPairing';
import {
  calculateLayerWeight,
  isHdpeLayer,
  calculateHdpeConsumption,
  HDPE_SIZE_MATCH_OFFSETS,
} from './corrugationUtils';

export const parseReelDate = (reelNo: string | number) => {
  const str = String(reelNo);
  if (str.length < 5) return Infinity;
  const yy = parseInt(str.slice(-4, -2), 10);
  const mm = parseInt(str.slice(0, -4), 10);
  return yy * 12 + mm;
};

export interface LayerRequirementItem {
  originalIndex: number;
  unit: string;
  requiredWeight: number;
  calculatedWeight: number;
  reqSize: number;
  isMillOrder?: boolean;
  [key: string]: any;
}

export interface ComputedLayerAllocation {
  layerIndex: number;
  reels: any[];
  isComplete: boolean;
  isMillOrder: boolean;
}

export function buildLayerRequirements(jobCard: any): LayerRequirementItem[] {
  if (!jobCard?.productSnapshot) return [];

  const snapshot = jobCard.productSnapshot;
  const orderQty = Number(jobCard.orderQty || 0);
  const ups = Number(snapshot.ups) > 0 ? Number(snapshot.ups) : 1;
  const noOfPaper = Math.ceil(orderQty / ups);
  const resLayers: any[] = Array.isArray(jobCard?.rmResolution?.layers) ? jobCard.rmResolution.layers : [];
  const overallType = jobCard?.rmResolution?.type;

  return (snapshot.layers || [])
    .map((layer: any, idx: number) => {
      const gsm = Number(layer.gsm) || 0;
      let reqWeight = 0;
      const isHdpe = isHdpeLayer(layer);
      const resLayer =
        resLayers.find((l: any) => l.layerIndex === idx) || resLayers[idx] || null;
      const isMillOrder = Boolean(
        resLayer?.resolutionType === 'MILL_ORDER' ||
          (overallType === 'RM_ORDERED' &&
            resLayer?.resolutionType !== 'IN_STOCK' &&
            resLayer?.resolutionType !== 'ALT_DECKLE')
      );

      if (isHdpe) {
        reqWeight = calculateHdpeConsumption(snapshot.cutSize, ups, orderQty).totalMtr;
        return {
          ...layer,
          originalIndex: idx,
          unit: 'Mtr',
          requiredWeight: reqWeight,
          calculatedWeight: reqWeight,
          reqSize: snapshot.reelSize,
          isMillOrder,
        };
      }

      if (gsm > 0 && snapshot.reelSize > 0 && snapshot.cutSize > 0) {
        reqWeight = calculateLayerWeight(
          snapshot.reelSize,
          snapshot.cutSize,
          gsm,
          noOfPaper,
          layer,
          idx,
          snapshot.flute
        );
      }
      return {
        ...layer,
        originalIndex: idx,
        unit: 'Kg',
        requiredWeight: reqWeight,
        calculatedWeight: reqWeight,
        reqSize: snapshot.reelSize,
        isMillOrder,
      };
    })
    .filter((l: any) => l.requiredWeight > 0);
}

const isGsmCompatible = (targetGsm: number, reelGsm: number): boolean => {
  if (targetGsm === reelGsm) return true;
  if ((targetGsm === 220 && reelGsm === 230) || (targetGsm === 230 && reelGsm === 220)) return true;
  if ((targetGsm === 100 && reelGsm === 120) || (targetGsm === 120 && reelGsm === 100)) return true;
  return false;
};

export function computeAutoLayerAllocations(
  jobCard: any,
  rawReels: any[],
  selfReservedWeights: Record<string, number> = {}
): {
  layerRequirements: LayerRequirementItem[];
  allocations: ComputedLayerAllocation[];
  updatedLayers: any[];
  allNonMillComplete: boolean;
  hasMillOrderLayers: boolean;
  hasOversizeReel: boolean;
  hasUnauthorizedGSM: boolean;
  allOverridesFromPoResolution: boolean;
} {
  const layerRequirements = buildLayerRequirements(jobCard);
  const resLayers: any[] = Array.isArray(jobCard?.rmResolution?.layers) ? jobCard.rmResolution.layers : [];
  const totalLayers = jobCard?.productSnapshot?.layers?.length || layerRequirements.length || 0;

  const virtualReels = (rawReels || [])
    .filter((r) => (Number(r.currentBalance) || 0) > 0 && r.status !== 'INACTIVE')
    .map((r) => {
      const availableAllocationWeight = Math.max(
        0,
        (Number(r.currentBalance) || 0) -
          (Number(r.activeReservedWeight) || 0) +
          (selfReservedWeights[r.id] || 0)
      );
      return { ...r, availableAllocationWeight, virtualBalance: availableAllocationWeight };
    })
    .filter((r) => r.availableAllocationWeight > 0);

  const allocations: ComputedLayerAllocation[] = [];
  const offsets = [0, 0.5, 1.0];

  layerRequirements.forEach((layer) => {
    const resLayer =
      resLayers.find((l: any) => l.layerIndex === layer.originalIndex) || resLayers[layer.originalIndex] || null;

    if (layer.isMillOrder) {
      allocations.push({
        layerIndex: layer.originalIndex,
        reels: [],
        isComplete: true,
        isMillOrder: true,
      });
      return;
    }

    let remainingWeight = layer.requiredWeight;
    const layerReels: any[] = [];
    const reqSize = Number(layer.reqSize);
    const reqBF = Number(layer.bf);
    const reqGSM = Number(layer.gsm);
    const reqType = (layer.paperType || '').toLowerCase();

    // Machine concurrency rule: paired corrugator stands cannot share a physical reel
    const partnerIndices = getConcurrentPartnerIndices(layer.originalIndex, totalLayers);
    const restrictedReelIds = new Set<string>();
    partnerIndices.forEach((pIdx) => {
      const partnerAlloc = allocations.find((a) => a.layerIndex === pIdx);
      if (partnerAlloc) {
        partnerAlloc.reels.forEach((r: any) => restrictedReelIds.add(r.reelId));
      }
    });

    const pushReel = (candidate: any, fromPoResolution: boolean) => {
      if (remainingWeight <= 0.1 || candidate.virtualBalance <= 0) return;
      const allocWeight = Math.min(remainingWeight, candidate.virtualBalance);
      const sizeExcess = Math.max(0, Math.round(((Number(candidate.reelSize) || 0) - reqSize) * 10) / 10);
      layerReels.push({
        reelId: candidate.id,
        reelNumber: candidate.reelNumber,
        allocatedWeight: allocWeight,
        matchScore: 100,
        isAuto: true,
        fromPoResolution,
        reelSize: candidate.reelSize,
        sizeExcess,
        bf: candidate.bf,
        gsm: candidate.gsm,
        actualReelWeight: candidate.currentBalance,
      });
      remainingWeight -= allocWeight;
      candidate.virtualBalance -= allocWeight;
    };

    // Priority 0: Honor explicit PO Management Alternate Deckle resolution first
    if (resLayer?.resolutionType === 'ALT_DECKLE') {
      if (resLayer.reelNumber) {
        const picked = virtualReels.find(
          (r) =>
            r.virtualBalance > 0 &&
            !restrictedReelIds.has(r.id) &&
            (String(r.reelNumber || '') === String(resLayer.reelNumber) || String(r.id) === String(resLayer.reelNumber))
        );
        if (picked) {
          pushReel(picked, true);
        }
      }

      if (remainingWeight > 0.1 && Number(resLayer.selectedReelSize) > 0) {
        const altSize = Number(resLayer.selectedReelSize);
        const altGsm = Number(resLayer.selectedGsm) || reqGSM;
        const altBf = Number(resLayer.selectedBf) || reqBF;

        const altCandidates = virtualReels
          .filter((r) => {
            if (r.virtualBalance <= 0) return false;
            if (restrictedReelIds.has(r.id)) return false;
            if (Number(r.reelSize) !== altSize) return false;
            if ((r.paperType || '').toLowerCase() !== reqType) return false;
            if (Number(r.bf) !== altBf) return false;
            return isGsmCompatible(altGsm, Number(r.gsm));
          })
          .sort((a, b) => {
            const ageA = parseReelDate(a.reelNumber);
            const ageB = parseReelDate(b.reelNumber);
            if (ageA !== ageB) return ageA - ageB;
            return a.virtualBalance - b.virtualBalance;
          });

        for (const candidate of altCandidates) {
          if (remainingWeight <= 0.1) break;
          pushReel(candidate, true);
        }
      }
    }

    // Dedicated HDPE match pass: paperType = HDPE, size offsets [0, -0.5, +0.5, +1.0], no BF filter
    if (isHdpeLayer(layer)) {
      for (const offset of HDPE_SIZE_MATCH_OFFSETS) {
        if (remainingWeight <= 0.1) break;
        const targetSize = Math.round((reqSize + offset) * 100) / 100;

        const candidates = virtualReels
          .filter((r) => {
            if (r.virtualBalance <= 0) return false;
            if ((r.paperType || '').toUpperCase().trim() !== 'HDPE') return false;
            if (reqSize > 0 && Math.abs((Number(r.reelSize) || 0) - targetSize) >= 0.01) return false;
            if (restrictedReelIds.has(r.id)) return false;
            return true;
          })
          .sort((a, b) => {
            const ageA = parseReelDate(a.reelNumber);
            const ageB = parseReelDate(b.reelNumber);
            if (ageA !== ageB) return ageA - ageB;
            return a.virtualBalance - b.virtualBalance;
          });

        for (const candidate of candidates) {
          if (remainingWeight <= 0.1) break;
          pushReel(candidate, false);
        }
      }

      allocations.push({
        layerIndex: layer.originalIndex,
        reels: layerReels,
        isComplete: remainingWeight <= 0.1,
        isMillOrder: false,
      });
      return;
    }

    // Standard match passes + offsets [0, 0.5, 1.0]
    const matchPasses = [{ bf: reqBF, gsm: reqGSM }];
    if (reqBF === 16 && reqGSM === 100) matchPasses.push({ bf: 18, gsm: 120 });
    else if (reqBF === 18 && reqGSM === 120) matchPasses.push({ bf: 16, gsm: 100 });
    else if (reqBF === 25 && reqGSM === 230) matchPasses.push({ bf: 28, gsm: 220 });
    else if (reqBF === 28 && reqGSM === 220) matchPasses.push({ bf: 25, gsm: 230 });
    else if (reqBF === 20) {
      matchPasses.push({ bf: 18, gsm: reqGSM });
      matchPasses.push({ bf: 22, gsm: reqGSM });
    } else if (reqBF === 22) {
      matchPasses.push({ bf: 20, gsm: reqGSM });
      matchPasses.push({ bf: 25, gsm: reqGSM });
    }

    for (const pass of matchPasses) {
      if (remainingWeight <= 0.1) break;

      for (const offset of offsets) {
        if (remainingWeight <= 0.1) break;
        const targetSize = reqSize + offset;

        const candidates = virtualReels
          .filter((r) => {
            if (r.virtualBalance <= 0) return false;
            if ((r.paperType || '').toLowerCase() !== reqType) return false;
            if (Number(r.bf) !== pass.bf) return false;
            const rGSM = Number(r.gsm);
            if (rGSM !== pass.gsm) {
              if (!((pass.gsm === 220 && rGSM === 230) || (pass.gsm === 230 && rGSM === 220))) {
                return false;
              }
            }
            if (Number(r.reelSize) !== targetSize) return false;
            if (restrictedReelIds.has(r.id)) return false;
            return true;
          })
          .sort((a, b) => {
            const ageA = parseReelDate(a.reelNumber);
            const ageB = parseReelDate(b.reelNumber);
            if (ageA !== ageB) return ageA - ageB;
            return a.virtualBalance - b.virtualBalance;
          });

        for (const candidate of candidates) {
          if (remainingWeight <= 0.1) break;
          pushReel(candidate, false);
        }
      }
    }

    allocations.push({
      layerIndex: layer.originalIndex,
      reels: layerReels,
      isComplete: remainingWeight <= 0.1,
      isMillOrder: false,
    });
  });

  const updatedLayers = (jobCard?.productSnapshot?.layers || []).map((layer: any, idx: number) => {
    const alloc = allocations.find((a) => a.layerIndex === idx);
    const req = layerRequirements.find((r) => r.originalIndex === idx);
    return {
      ...layer,
      requiredWeight: req ? req.requiredWeight : layer.requiredWeight,
      allocatedReels: alloc ? alloc.reels : [],
    };
  });

  const hasMillOrderLayers = allocations.some((a) => a.isMillOrder);
  const allNonMillComplete =
    allocations.length > 0 &&
    layerRequirements.every((req) => {
      if (req.isMillOrder) return true;
      const alloc = allocations.find((a) => a.layerIndex === req.originalIndex);
      if (!alloc) return false;
      const totalAlloc = alloc.reels.reduce((sum: number, r: any) => sum + (Number(r.allocatedWeight) || 0), 0);
      return totalAlloc >= req.requiredWeight - 0.1;
    });

  const hasOversizeReel = allocations.some((alloc) =>
    alloc.reels.some((r: any) => (r.sizeExcess ?? 0) > 1.0)
  );

  const hasUnauthorizedGSM = allocations.some((alloc) => {
    const reqLayer = layerRequirements.find((l) => l.originalIndex === alloc.layerIndex);
    if (!reqLayer || isHdpeLayer(reqLayer)) return false;
    const reqGSM = Number(reqLayer.gsm);
    return alloc.reels.some((r: any) => {
      const reelGSM = Number(r.gsm);
      if (reqGSM === reelGSM) return false;
      if (reqGSM === 100 && reelGSM === 120) return false;
      if (reqGSM === 120 && reelGSM === 100) return false;
      if (reqGSM === 220 && reelGSM === 230) return false;
      if (reqGSM === 230 && reelGSM === 220) return false;
      return true;
    });
  });

  const allOverridesFromPoResolution = allocations.every((alloc) => {
    const reqLayer = layerRequirements.find((l) => l.originalIndex === alloc.layerIndex);
    const isHdpe = Boolean(reqLayer && isHdpeLayer(reqLayer));
    const reqGSM = Number(reqLayer?.gsm || 0);
    return alloc.reels.every((r: any) => {
      const needsOverride =
        (r.sizeExcess ?? 0) > 1.0 || (!isHdpe && reqGSM > 0 && !isGsmCompatible(reqGSM, Number(r.gsm)));
      return !needsOverride || Boolean(r.fromPoResolution);
    });
  });

  return {
    layerRequirements,
    allocations,
    updatedLayers,
    allNonMillComplete,
    hasMillOrderLayers,
    hasOversizeReel,
    hasUnauthorizedGSM,
    allOverridesFromPoResolution,
  };
}
