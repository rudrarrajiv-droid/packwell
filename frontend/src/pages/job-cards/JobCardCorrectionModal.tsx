import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Save, Wrench, AlertTriangle, Calculator, TrendingUp, TrendingDown } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  calculateLayerWeight,
  isHdpeLayer,
  calculateHdpeConsumption,
  isFluteLayer,
  getLayerFluteType,
  getFluteTakeUpFactor,
} from '../../lib/corrugationUtils';
import { updateJobCard } from '../../lib/supabase/jobCardService';
import { getReels } from '../../lib/supabase/reelService';
import { getProducts } from '../../lib/supabase/productService';
import { getFinishGoods } from '../../lib/supabase/finishGoodService';
import { getPurchaseOrders } from '../../lib/supabase/purchaseOrderService';
import {
  buildJobCostingData,
  calculateFullJobCosting,
  getStoredCostingData,
  lookupPaperSpecRate,
} from '../job-costing/jobCostingService';
import { DEFAULT_STANDARD_CONVERSION_COST } from '../../lib/conversionCostService';
import type { JobCostingData, JobCostingLayer } from '../job-costing/jobCostingTypes';

interface JobCardCorrectionModalProps {
  jobCard: any;
  onClose: () => void;
  onSuccess: () => void;
}

type DprSyncMode = 'AUTO_SCALE' | 'MATCH_CALC' | 'KEEP_OLD';

const PAPER_TYPES = ['Kraft', 'Virgin Kraft', 'Duplex', 'Golden Kraft', 'Testliner', 'Fluting Medium', 'HDPE', 'Other'];

export default function JobCardCorrectionModal({
  jobCard,
  onClose,
  onSuccess,
}: JobCardCorrectionModalProps) {
  const { user } = useAuth();
  const snap = jobCard.productSnapshot || {};
  const dims = snap.dimensions || {};

  // Read-only reels query for live paper rate & P/L preview (never modifies reels inventory)
  const { data: reelsInventory = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
    staleTime: 60000,
  });

  const existingCosting: JobCostingData | null = useMemo(() => {
    const dbSaved = (jobCard.costingData as JobCostingData | undefined) || null;
    const localSaved = jobCard.id ? getStoredCostingData(jobCard.id) : null;
    if (dbSaved && localSaved) {
      return String(localSaved.lastUpdated || '') > String(dbSaved.lastUpdated || '')
        ? localSaved
        : dbSaved;
    }
    return dbSaved || localSaved;
  }, [jobCard]);

  const hasExistingCosting = Boolean(existingCosting);
  const hasExistingDpr = Boolean(
    existingCosting?.layers?.some((l) => l.dprWeight !== null && l.dprWeight !== undefined)
  );

  const origOrderQty = Number(jobCard.orderQty || jobCard.quantity || 0);
  const [orderQty, setOrderQty] = useState<number>(origOrderQty);
  const [ups, setUps] = useState<number>(Number(snap.ups) > 0 ? Number(snap.ups) : 1);
  const [reelSize, setReelSize] = useState<number>(Number(snap.reelSize || 0));
  const [cutSize, setCutSize] = useState<number>(Number(snap.cutSize || 0));
  const [ply, setPly] = useState<number>(Number(snap.ply || (snap.layers?.length || 3)));
  const [flute, setFlute] = useState<string>(String(snap.flute || ''));
  const [length, setLength] = useState<number>(Number(dims.length || 0));
  const [width, setWidth] = useState<number>(Number(dims.width || 0));
  const [height, setHeight] = useState<number>(Number(dims.height || 0));

  const [layers, setLayers] = useState<any[]>(() =>
    (snap.layers || []).map((l: any, idx: number) => ({
      ...l,
      layerName: l.layerName || l.name || `Layer ${idx + 1}`,
      paperType: l.paperType || 'Kraft',
      bf: l.bf || '',
      gsm: Number(l.gsm || 0),
    }))
  );

  // Isolated P/L Costing Sync state (only affects this Job Card's P/L record)
  const [dprSyncMode, setDprSyncMode] = useState<DprSyncMode>('AUTO_SCALE');
  const [manualDprByIdx, setManualDprByIdx] = useState<Record<number, number | null>>({});
  const [manfBoxQtyInput, setManfBoxQtyInput] = useState<string>(
    existingCosting?.manfBoxQty !== null && existingCosting?.manfBoxQty !== undefined
      ? String(existingCosting.manfBoxQty)
      : ''
  );
  const [saleRateInput, setSaleRateInput] = useState<string>(
    existingCosting?.saleRatePerBox !== null && existingCosting?.saleRatePerBox !== undefined
      ? String(existingCosting.saleRatePerBox)
      : ''
  );

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveCalc = useMemo(() => {
    const safeQty = Number(orderQty) > 0 ? Number(orderQty) : 0;
    const safeUps = Number(ups) > 0 ? Number(ups) : 1;
    const safeReel = Number(reelSize) > 0 ? Number(reelSize) : 0;
    const safeCut = Number(cutSize) > 0 ? Number(cutSize) : 0;
    const noOfPaper = safeQty > 0 ? Math.ceil(safeQty / safeUps) : 0;

    let totalWeight = 0;
    const recalculatedLayers = layers.map((layer, idx) => {
      if (isHdpeLayer(layer)) {
        const hdpeCalc = calculateHdpeConsumption(safeCut, safeUps, safeQty);
        return {
          ...layer,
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
        safeReel > 0 && safeCut > 0 && gsmVal > 0 && noOfPaper > 0
          ? calculateLayerWeight(safeReel, safeCut, gsmVal, noOfPaper, layer, idx, flute)
          : 0;
      totalWeight += w;

      return {
        ...layer,
        gsm: gsmVal,
        unit: 'Kg',
        calculatedWeight: w,
        requiredWeight: w,
      };
    });

    totalWeight = Math.round(totalWeight * 100) / 100;
    const oneBoxWeight = safeQty > 0 ? Math.round((totalWeight / safeQty) * 100) / 100 : 0;

    return {
      noOfPaper,
      totalWeight,
      oneBoxWeight,
      recalculatedLayers,
    };
  }, [orderQty, ups, reelSize, cutSize, layers, flute]);

  // Map of reel rates from inventory (read-only)
  const reelRateMap = useMemo(() => {
    const map: Record<string, number> = {};
    (reelsInventory || []).forEach((r: any) => {
      const rate = Number(r.rate || r.purchaseRate || 0);
      if (r.reelNumber) map[String(r.reelNumber).trim().toUpperCase()] = rate;
      if (r.id) map[String(r.id)] = rate;
    });
    return map;
  }, [reelsInventory]);

  // Compute live costing P/L preview when Job Card already has costing data
  const costingPreview = useMemo<JobCostingData | null>(() => {
    if (!existingCosting) return null;

    const computedLayers: JobCostingLayer[] = liveCalc.recalculatedLayers.map((layer, idx) => {
      const savedLayer = existingCosting.layers?.find((l) => l.layerIndex === idx);
      const newReqWt = Number(layer.requiredWeight ?? layer.calculatedWeight ?? 0);
      const gsm = Number(layer.gsm || 0);
      const bf = layer.bf || '';
      const paperType = layer.paperType || '';

      // Baseline pre-correction allocated weight (needed so re-saving already-edited cards like #32121126 scales cleanly)
      const allocFromReels = Array.isArray(layer.allocatedReels)
        ? layer.allocatedReels.reduce((sum: number, r: any) => sum + (Number(r.allocatedWeight) || 0), 0)
        : 0;
      const prevAllocBaseline = Number(
        savedLayer?.allocatedWeight || allocFromReels || layer.allocatedReelWeight || newReqWt || 0
      );

      // Rate lookup when paper spec changed or differs from original allocated reel
      const firstAlloc = layer.allocatedReels?.[0];
      const specChanged =
        Boolean(savedLayer) &&
        (Number(savedLayer!.gsm || 0) !== gsm ||
          String(savedLayer!.bf || '').trim() !== String(bf).trim() ||
          String(savedLayer!.paperType || '').trim() !== String(paperType).trim());
      const allocSpecMismatch = Boolean(
        firstAlloc &&
          ((Number(firstAlloc.gsm || 0) > 0 && Number(firstAlloc.gsm || 0) !== gsm) ||
            (firstAlloc.bf && String(firstAlloc.bf).trim() !== String(bf).trim()))
      );

      let reelRate = savedLayer?.reelRate || 0;
      if (specChanged || allocSpecMismatch || !reelRate) {
        const specRate = lookupPaperSpecRate(gsm, bf, paperType, reelsInventory);
        if (specRate > 0) {
          reelRate = specRate;
        } else if (!reelRate && firstAlloc) {
          const rNo = String(firstAlloc.reelNumber || '').trim().toUpperCase();
          reelRate = reelRateMap[rNo] || reelRateMap[String(firstAlloc.reelId || '')] || 0;
        }
      }

      // Compute updated DPR weight for this layer
      const oldDpr =
        savedLayer?.dprWeight !== undefined && savedLayer?.dprWeight !== null
          ? Number(savedLayer.dprWeight)
          : null;

      let nextDprWeight: number | null = oldDpr;
      if (Object.prototype.hasOwnProperty.call(manualDprByIdx, idx)) {
        nextDprWeight = manualDprByIdx[idx];
      } else if (oldDpr !== null) {
        if (dprSyncMode === 'AUTO_SCALE') {
          if (prevAllocBaseline > 0 && newReqWt > 0) {
            nextDprWeight = Math.round(oldDpr * (newReqWt / prevAllocBaseline) * 100) / 100;
          } else {
            nextDprWeight = newReqWt;
          }
        } else if (dprSyncMode === 'MATCH_CALC') {
          nextDprWeight = Math.round(newReqWt * 100) / 100;
        }
      }

      const reelNumber =
        savedLayer?.reelNumber ||
        (Array.isArray(layer.allocatedReels)
          ? layer.allocatedReels.map((r: any) => r.reelNumber).filter(Boolean).join(', ')
          : String(layer.allocatedReelNumber || ''));

      const isHdpe = isHdpeLayer(layer);
      const isFlute = isHdpe ? false : isFluteLayer(layer, idx);
      const fluteCode = isFlute ? getLayerFluteType(flute, idx) : '';
      const fluteFactor = isFlute ? getFluteTakeUpFactor(layer, idx, flute) : 1.0;

      return {
        layerIndex: idx,
        layerName: layer.layerName || `Layer ${idx + 1}`,
        reelSize: reelSize || savedLayer?.reelSize || '',
        reelNumber,
        gsm,
        bf,
        paperType,
        unit: isHdpe ? 'Mtr' : 'Kg',
        isHdpe,
        isFlute,
        fluteCode,
        fluteFactor,
        baseWeightWithoutFlute: isFlute && fluteFactor > 0 ? Math.round((newReqWt / fluteFactor) * 100) / 100 : newReqWt,
        allocatedWeight: newReqWt,
        reelRate,
        allocatedValue: 0,
        dprWeight: nextDprWeight,
        dprValue: null,
        paperWeightPerBox: 0,
        lessBoxQty: 0,
        lessBoxWeightLoss: 0,
        lessBoxValueLoss: 0,
      };
    });

    const parsedManfQty =
      manfBoxQtyInput.trim() === '' ? null : Math.max(0, parseInt(manfBoxQtyInput, 10) || 0);
    const parsedSaleRate =
      saleRateInput.trim() === '' ? null : Math.max(0, parseFloat(saleRateInput) || 0);
    const saleRateSource =
      parsedSaleRate !== existingCosting.saleRatePerBox && parsedSaleRate !== null && parsedSaleRate > 0
        ? 'SAVED_MANUAL'
        : existingCosting.saleRateSource || (parsedSaleRate ? 'SAVED_MANUAL' : 'NONE');

    return calculateFullJobCosting(
      {
        jobCardId: existingCosting.jobCardId || jobCard.id,
        jobCardNo: existingCosting.jobCardNo || jobCard.jobCardNo || 'N/A',
        jobCardDate: existingCosting.jobCardDate || '',
        dprDate: existingCosting.dprDate ?? null,
        manfDate: existingCosting.manfDate ?? null,
        isDecRuleActive: existingCosting.isDecRuleActive,
        ups,
        cutSize,
        flute,
        jobCardStatus: jobCard.status ?? existingCosting.jobCardStatus ?? null,
        jobCardProducedQty: jobCard.producedQty ?? existingCosting.jobCardProducedQty ?? null,
        fgSyncedQty: existingCosting.fgSyncedQty ?? null,
        fgSyncedDate: existingCosting.fgSyncedDate ?? null,
        fgSyncedProductId: existingCosting.fgSyncedProductId ?? null,
        fgSyncedTxId: existingCosting.fgSyncedTxId ?? null,
        jobName: existingCosting.jobName || jobCard.productName || 'Unnamed Job',
        productId: existingCosting.productId ?? jobCard.productId ?? null,
        customerId: existingCosting.customerId ?? jobCard.customerId ?? null,
        customerName: existingCosting.customerName ?? jobCard.customerName ?? null,
        poId: existingCosting.poId ?? jobCard.poId ?? null,
        poNo: existingCosting.poNo ?? jobCard.poNo ?? null,
        orderBoxQty: orderQty,
        notes: existingCosting.notes || '',
        isConversionRateLocked: existingCosting.isConversionRateLocked ?? true,
      },
      parsedManfQty,
      parsedSaleRate,
      saleRateSource,
      computedLayers,
      existingCosting.conversionRateUsed ?? DEFAULT_STANDARD_CONVERSION_COST
    );
  }, [
    existingCosting,
    liveCalc,
    reelSize,
    reelsInventory,
    reelRateMap,
    dprSyncMode,
    manualDprByIdx,
    manfBoxQtyInput,
    saleRateInput,
    orderQty,
    jobCard,
  ]);

  const handleLayerChange = (index: number, field: 'paperType' | 'bf' | 'gsm', value: string | number) => {
    setLayers((prev) =>
      prev.map((l, idx) => (idx === index ? { ...l, [field]: field === 'gsm' ? Number(value) || 0 : value } : l))
    );
  };

  const handleDprModeChange = (mode: DprSyncMode) => {
    setDprSyncMode(mode);
    setManualDprByIdx({});
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobCard.id) return;
    if (orderQty <= 0) {
      setError('Order Qty must be greater than 0.');
      return;
    }
    if (ups <= 0) {
      setError('UPS must be at least 1.');
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const updatedSnapshot = {
        ...snap,
        ups,
        reelSize,
        cutSize,
        ply,
        flute,
        dimensions: {
          ...dims,
          length,
          width,
          height,
        },
        // Keep existing allocatedReels metadata intact as historical ref; skipReelTransaction guarantees reels table is never touched
        layers: liveCalc.recalculatedLayers,
      };

      const correctedAt = new Date().toISOString();
      const updates: Record<string, any> = {
        orderQty,
        quantity: orderQty,
        totalWeight: liveCalc.totalWeight,
        oneBoxWeight: liveCalc.oneBoxWeight,
        paperQuantity: liveCalc.noOfPaper,
        plyQuantity: liveCalc.noOfPaper,
        productSnapshot: updatedSnapshot,
        lastCorrectedBy: user?.name || 'Admin',
        lastCorrectedAt: correctedAt,
      };

      // Clear old localStorage cache for this job card so Job Costing never reads stale numbers
      const cacheKey = `packwell_job_costing_${jobCard.id}`;
      try {
        localStorage.removeItem(cacheKey);
      } catch {
        // ignore storage errors
      }

      if (hasExistingCosting && costingPreview) {
        // Re-verify through buildJobCostingData with read-only context so all derived P/L fields match Job Costing engine 100%
        const [reelsInv, prods, fgs, pos] = await Promise.all([
          getReels() as Promise<any[]>,
          getProducts() as unknown as Promise<any[]>,
          getFinishGoods() as unknown as Promise<any[]>,
          getPurchaseOrders() as Promise<any[]>,
        ]);
        const tempUpdatedJob = {
          ...jobCard,
          ...updates,
          costingData: costingPreview,
        };
        const recomputedCosting = buildJobCostingData(tempUpdatedJob, reelsInv, {
          finishGoods: fgs,
          products: prods,
          purchaseOrders: pos,
          currentStandardConversionRate: costingPreview.conversionRateUsed,
        });
        updates.costingData = recomputedCosting;
        try {
          localStorage.setItem(cacheKey, JSON.stringify(recomputedCosting));
        } catch {
          // ignore
        }
      }

      // skipReelTransaction: true ensures public.reels (inventory / reserved weights) is NEVER modified or re-reserved
      await updateJobCard(jobCard.id, updates, user?.name || 'Admin', {
        log: true,
        logAction: 'ADMIN_JOB_CARD_CORRECTION',
        skipReelTransaction: true,
      });
      onSuccess();
    } catch (err: any) {
      setError(err?.message || 'Failed to save Job Card correction.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border bg-amber-500/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-foreground">
                Admin Job Card Correction — JC #{jobCard.jobCardNo}
              </h2>
              <p className="text-xs text-muted-foreground">
                {jobCard.customerName} • {jobCard.productName} • PO: {jobCard.poNo || 'N/A'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Isolation Notice */}
        <div className="px-6 py-2.5 bg-blue-500/10 border-b border-blue-500/20 flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300 shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            <b>Isolated Mode:</b> Changes saved here update <b>ONLY this Job Card &amp; its Job Costing (P/L)</b>. Reels Inventory / Reserved Reels, Master Data, POs, Finish Goods, and other Job Cards remain 100% untouched.
          </span>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-xs font-semibold text-red-600">
              {error}
            </div>
          )}

          {/* Core Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Order Qty (Boxes)</label>
              <input
                type="number"
                min={1}
                value={orderQty}
                onChange={(e) => setOrderQty(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm font-bold bg-background border border-input rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">UPS</label>
              <input
                type="number"
                min={1}
                step="1"
                value={ups}
                onChange={(e) => setUps(Number(e.target.value) || 1)}
                className="w-full px-3 py-2 text-sm font-bold bg-background border border-input rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Reel Size (Inch)</label>
              <input
                type="number"
                step="0.01"
                value={reelSize}
                onChange={(e) => setReelSize(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm font-bold bg-background border border-input rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Cut Size (Inch)</label>
              <input
                type="number"
                step="0.01"
                value={cutSize}
                onChange={(e) => setCutSize(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm font-bold bg-background border border-input rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Ply</label>
              <input
                type="number"
                min={1}
                value={ply}
                onChange={(e) => setPly(Number(e.target.value) || 3)}
                className="w-full px-3 py-2 text-sm bg-background border border-input rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Flute</label>
              <input
                type="text"
                value={flute}
                onChange={(e) => setFlute(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-background border border-input rounded-lg"
              />
            </div>
            <div className="col-span-2 grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Length</label>
                <input
                  type="number"
                  step="0.1"
                  value={length}
                  onChange={(e) => setLength(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-2 text-sm bg-background border border-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Width</label>
                <input
                  type="number"
                  step="0.1"
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-2 text-sm bg-background border border-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Height</label>
                <input
                  type="number"
                  step="0.1"
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-2 text-sm bg-background border border-input rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Live Calculation Strip */}
          <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl bg-muted/40 border border-border">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-primary" />
              <div>
                <span className="text-[11px] text-muted-foreground block">Sheets (No. of Paper)</span>
                <span className="text-sm font-black text-foreground">{liveCalc.noOfPaper.toLocaleString('en-IN')}</span>
              </div>
            </div>
            <div>
              <span className="text-[11px] text-muted-foreground block">Total Paper Weight</span>
              <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">{liveCalc.totalWeight.toFixed(2)} Kg</span>
            </div>
            <div>
              <span className="text-[11px] text-muted-foreground block">One Box Weight</span>
              <span className="text-sm font-black text-foreground">{liveCalc.oneBoxWeight.toFixed(2)} Kg</span>
            </div>
          </div>

          {/* Paper Layers Specs */}
          <div>
            <h3 className="text-sm font-bold text-foreground mb-2">Paper Layer Specifications</h3>
            <div className="border border-border rounded-xl overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 text-muted-foreground uppercase text-[11px]">
                  <tr>
                    <th className="px-3 py-2">Layer</th>
                    <th className="px-3 py-2">Paper Type</th>
                    <th className="px-3 py-2">BF</th>
                    <th className="px-3 py-2">GSM</th>
                    <th className="px-3 py-2 text-right">Recalculated Wt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {liveCalc.recalculatedLayers.map((layer, idx) => (
                    <tr key={idx} className="bg-card">
                      <td className="px-3 py-2 font-semibold text-foreground">{layer.layerName}</td>
                      <td className="px-3 py-2">
                        <select
                          value={layer.paperType || 'Kraft'}
                          onChange={(e) => handleLayerChange(idx, 'paperType', e.target.value)}
                          className="w-full px-2 py-1.5 bg-background border border-input rounded text-xs"
                        >
                          {!PAPER_TYPES.includes(layer.paperType) && layer.paperType && (
                            <option value={layer.paperType}>{layer.paperType}</option>
                          )}
                          {PAPER_TYPES.map((pt) => (
                            <option key={pt} value={pt}>
                              {pt}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={layer.bf ?? ''}
                          onChange={(e) => handleLayerChange(idx, 'bf', e.target.value)}
                          disabled={isHdpeLayer(layer)}
                          className="w-24 px-2 py-1.5 bg-background border border-input rounded text-xs disabled:opacity-50"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          value={layer.gsm ?? 0}
                          onChange={(e) => handleLayerChange(idx, 'gsm', Number(e.target.value) || 0)}
                          disabled={isHdpeLayer(layer)}
                          className="w-24 px-2 py-1.5 bg-background border border-input rounded text-xs disabled:opacity-50"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-bold text-foreground">
                        {(Number(layer.calculatedWeight) || 0).toFixed(2)} {layer.unit || 'Kg'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Isolated Job Costing (P/L) Sync Section */}
          {hasExistingCosting && existingCosting && costingPreview && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                    {costingPreview.netProfitLoss !== null && costingPreview.netProfitLoss >= 0 ? (
                      <TrendingUp className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <TrendingDown className="w-4 h-4 text-red-600" />
                    )}
                    Job Costing (P/L) Sync Preview
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Updates Job Costing P/L for this Job Card without changing Reels Inventory or Reservations.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-lg bg-muted text-muted-foreground">
                    Old P/L:{' '}
                    {existingCosting.netProfitLoss !== null
                      ? `${existingCosting.netProfitLoss >= 0 ? '+' : '-'}₹${Math.abs(existingCosting.netProfitLoss).toLocaleString('en-IN')}`
                      : 'Pending'}
                  </span>
                  <span>→</span>
                  <span
                    className={`px-2.5 py-1 rounded-lg ${
                      costingPreview.netProfitLoss === null
                        ? 'bg-amber-500/15 text-amber-700'
                        : costingPreview.netProfitLoss >= 0
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-500/15 text-red-700 dark:text-red-300'
                    }`}
                  >
                    New P/L:{' '}
                    {costingPreview.netProfitLoss !== null
                      ? `${costingPreview.netProfitLoss >= 0 ? '+' : '-'}₹${Math.abs(costingPreview.netProfitLoss).toLocaleString('en-IN')}`
                      : 'Pending'}
                  </span>
                </div>
              </div>

              {/* Manf Qty + Sale Rate + DPR Sync Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-muted-foreground">Manf Box Qty</label>
                    {orderQty > 0 && String(orderQty) !== manfBoxQtyInput && (
                      <button
                        type="button"
                        onClick={() => setManfBoxQtyInput(String(orderQty))}
                        className="text-[10px] font-bold text-indigo-600 hover:underline"
                      >
                        Match Order ({orderQty})
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={manfBoxQtyInput}
                    onChange={(e) => setManfBoxQtyInput(e.target.value)}
                    placeholder="Pending"
                    className="w-full px-3 py-1.5 text-xs font-bold bg-background border border-input rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">Sale Rate (₹/Box)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={saleRateInput}
                    onChange={(e) => setSaleRateInput(e.target.value)}
                    placeholder="Auto"
                    className="w-full px-3 py-1.5 text-xs font-bold bg-background border border-input rounded-lg"
                  />
                </div>
                <div className="flex flex-col justify-center text-xs bg-background/70 border border-border rounded-lg px-3 py-1.5">
                  <span className="text-[10px] text-muted-foreground">New Sale vs Mfg Cost</span>
                  <span className="font-bold text-foreground">
                    Sale: ₹{(costingPreview.totalSaleValue ?? 0).toLocaleString('en-IN')} | Mfg: ₹
                    {(costingPreview.totalManufacturingCost ?? 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              {hasExistingDpr && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-foreground">DPR Weight Sync:</span>
                    <button
                      type="button"
                      onClick={() => handleDprModeChange('AUTO_SCALE')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                        dprSyncMode === 'AUTO_SCALE'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-background text-muted-foreground border-border'
                      }`}
                    >
                      Auto-Scale Proportionally
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDprModeChange('MATCH_CALC')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                        dprSyncMode === 'MATCH_CALC'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-background text-muted-foreground border-border'
                      }`}
                    >
                      Set Equal to Calc Wt (1:1)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDprModeChange('KEEP_OLD')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                        dprSyncMode === 'KEEP_OLD'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-background text-muted-foreground border-border'
                      }`}
                    >
                      Keep Old DPR Wt
                    </button>
                  </div>

                  <div className="border border-border rounded-lg overflow-hidden bg-background">
                    <table className="w-full text-[11px] text-left">
                      <thead className="bg-muted/50 text-muted-foreground uppercase">
                        <tr>
                          <th className="px-2.5 py-1.5">Layer</th>
                          <th className="px-2.5 py-1.5 text-right">New Alloc Wt</th>
                          <th className="px-2.5 py-1.5 text-right">Rate (₹/Kg)</th>
                          <th className="px-2.5 py-1.5 text-right">Old DPR Wt</th>
                          <th className="px-2.5 py-1.5 text-right">New DPR Wt (Editable)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {costingPreview.layers.map((cl, idx) => {
                          const oldDpr = existingCosting.layers?.find((l) => l.layerIndex === idx)?.dprWeight;
                          return (
                            <tr key={idx}>
                              <td className="px-2.5 py-1.5 font-medium text-foreground">
                                {cl.layerName} ({cl.gsm} GSM)
                              </td>
                              <td className="px-2.5 py-1.5 text-right">{cl.allocatedWeight.toFixed(2)} Kg</td>
                              <td className="px-2.5 py-1.5 text-right">₹{cl.reelRate.toFixed(2)}</td>
                              <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                                {oldDpr !== null && oldDpr !== undefined ? `${oldDpr} Kg` : '—'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  value={cl.dprWeight ?? ''}
                                  onChange={(e) => {
                                    const val =
                                      e.target.value === '' ? null : Math.max(0, parseFloat(e.target.value) || 0);
                                    setManualDprByIdx((prev) => ({ ...prev, [idx]: val }));
                                  }}
                                  className="w-24 px-2 py-1 text-right font-bold bg-card border border-input rounded"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-muted/40 font-bold">
                        <tr>
                          <td className="px-2.5 py-1.5">Total</td>
                          <td className="px-2.5 py-1.5 text-right">
                            {costingPreview.totalAllocatedWeight.toFixed(2)} Kg
                          </td>
                          <td className="px-2.5 py-1.5"></td>
                          <td className="px-2.5 py-1.5 text-right text-muted-foreground">
                            {existingCosting.totalDprWeight.toFixed(2)} Kg
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-indigo-700 dark:text-indigo-300">
                            {costingPreview.totalDprWeight.toFixed(2)} Kg
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-semibold border border-border rounded-lg hover:bg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg shadow inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {isSaving ? 'Saving Correction...' : 'Save Job Card Correction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
