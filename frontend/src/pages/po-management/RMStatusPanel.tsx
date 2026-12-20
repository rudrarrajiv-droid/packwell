import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getProducts } from '../../lib/supabase/productService';
import { getReels } from '../../lib/supabase/reelService';
import { getPurchaseOrders } from '../../lib/supabase/purchaseOrderService';
import { getFinishGoods } from '../../lib/supabase/finishGoodService';
import { getAllJobCards } from '../../lib/supabase/jobCardService';
import { getReorderConfig, buildReelSpecKey } from '../../lib/supabase/reorderLevelService';
import { computeReorderAnalysis } from '../../lib/reorderEngine';
import { calculateLayerWeight, isHdpeLayer, calculateHdpeConsumption } from '../../lib/corrugationUtils';
import { getConcurrentPartnerIndices, getLayerStandDescription } from '../../lib/corrugatorPairing';
import { PackageSearch, CheckCircle2, AlertTriangle, ShoppingCart, Package2, Bell } from 'lucide-react';

interface Props {
  productId: string;
  orderQty: number;
  hdpeTolerance?: { minus: number; plus: number };
}

// Normalize paper type: SK, SEMI, SEMI KRAFT → 'SK'; VK, VIRGIN, VIRGIN KRAFT → 'VK'
function normalizePaperType(raw: string): string {
  if (!raw) return '';
  const s = raw.toUpperCase().trim();
  if (s === 'SK' || s === 'SEMI' || s === 'SEMI KRAFT' || s.startsWith('SEMI')) return 'SK';
  if (s === 'VK' || s === 'VIRGIN' || s === 'VIRGIN KRAFT' || s.startsWith('VIRGIN')) return 'VK';
  return s;
}

// Calculate required paper weight for a layer
function calcLayerWeight(
  reelSize: number,
  cutSize: number,
  gsm: number,
  layerName: string,
  qty: number,
  ups: number,
  layerIndex?: number,
  fluteType?: string
): number {
  const noOfPaper = Math.ceil(qty / (ups > 0 ? ups : 1));
  return calculateLayerWeight(reelSize, cutSize, gsm, noOfPaper, { layerName }, layerIndex, fluteType);
}

type LayerStatus = {
  layerName: string;
  standDescription?: string;
  note?: string;
  paperType: string;
  bf: string;
  gsm: number;
  reelSize: number;
  unit?: string;
  requiredKg: number;
  availableKg: number;
  matchedExact: boolean;
  matchedFallback: boolean; // matched +1 inch
  shortKg: number;
  isOrdered: boolean;
  status: 'OK' | 'SHORT' | 'ORDERED' | 'NO_SPEC';
};

export default function RMStatusPanel({ productId, orderQty, hdpeTolerance }: Props) {
  const { data: products = [] } = useQuery({
    queryKey: ['products'],
    queryFn: () => getProducts() as unknown as Promise<any[]>,
    staleTime: 60000,
  });

  const { data: reels = [], isLoading: reelsLoading } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
    staleTime: 30000,
  });

  const { data: reorderConfig } = useQuery({
    queryKey: ['reelReorderConfig'],
    queryFn: getReorderConfig,
    staleTime: 60000,
  });

  const hasConfiguredRol = Boolean(
    reorderConfig && Object.keys(reorderConfig.rules || {}).length > 0
  );

  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['purchaseOrders'],
    queryFn: () => getPurchaseOrders(),
    enabled: hasConfiguredRol,
    staleTime: 60000,
  });

  const { data: finishGoods = [] } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>,
    enabled: hasConfiguredRol,
    staleTime: 60000,
  });

  const { data: jobCards = [] } = useQuery({
    queryKey: ['jobcards'],
    queryFn: () => getAllJobCards(),
    enabled: hasConfiguredRol,
    staleTime: 60000,
  });

  const product = useMemo(() => products.find((p: any) => p.id === productId), [products, productId]);

  const reorderImpact = useMemo(() => {
    if (!hasConfiguredRol || !reorderConfig || !product || orderQty <= 0) return null;
    const draftPo = {
      id: '__DRAFT_PO__',
      poNo: 'NEW PO (Draft)',
      customerId: product.customerId || '',
      customerName: product.customerName || '',
      productId: product.id,
      productName: product.itemName || product.name || '',
      orderQty,
      inQty: 0,
      outQty: 0,
      status: 'OPEN',
      isArchived: false,
    };
    const res = computeReorderAnalysis({
      reels,
      purchaseOrders,
      products,
      finishGoods,
      jobCards,
      reorderConfig,
      extraDraftPOs: [draftPo],
    });
    const productSpecKeys = new Set<string>();
    const rSize = Number(product.reelSize) || 0;
    (product.layers || []).forEach((l: any) => {
      productSpecKeys.add(buildReelSpecKey(l.paperType, rSize, l.bf, l.gsm));
    });
    const triggeredRows = res.rows.filter(
      (r) =>
        productSpecKeys.has(r.specKey) &&
        r.reorderLevel > 0 &&
        (r.status === 'CRITICAL' || r.status === 'REORDER' || r.status === 'ORDERED')
    );
    const matchingFg = finishGoods.find((fg: any) => fg.productId === product.id);
    const freeFgQty = Math.max(0, Number(matchingFg?.closingBalance) || 0);
    return { triggeredRows, freeFgQty };
  }, [hasConfiguredRol, reorderConfig, product, orderQty, reels, purchaseOrders, products, finishGoods, jobCards]);

  const layerStatuses: LayerStatus[] = useMemo(() => {
    if (!product || orderQty <= 0 || !product.layers?.length) return [];

    const ups = Number(product.ups) > 0 ? Number(product.ups) : 1;
    const reelSize = Number(product.reelSize) || 0;
    const cutSize = Number(product.cutSize) || 0;
    const totalLayers = product.layers.length;

    // Track virtual available balance sequentially across layers
    const virtualReels = reels.map((r: any) => ({
      ...r,
      virtualBalance: Math.max(0, (Number(r.currentBalance) || 0) - (Number(r.activeReservedWeight) || 0))
    }));

    const allocatedReelIdsByLayer: Record<number, Set<string>> = {};

    return product.layers.map((layer: any, idx: number) => {
      const gsm = Number(layer.gsm) || 0;
      const bf = String(layer.bf || '').trim();
      const paperType = normalizePaperType(layer.paperType || '');
      const layerName = layer.layerName || '';
      const standDescription = getLayerStandDescription(idx, totalLayers);

      // Concurrent corrugator stand rule: cannot share reel with paired stand
      const partnerIndices = getConcurrentPartnerIndices(idx, totalLayers);
      const restrictedReelIds = new Set<string>();
      partnerIndices.forEach(pIdx => {
        const partnerSet = allocatedReelIdsByLayer[pIdx];
        if (partnerSet) {
          partnerSet.forEach(id => restrictedReelIds.add(id));
        }
      });

      if (isHdpeLayer(layer)) {
        if (!reelSize || !cutSize) {
          return {
            layerName, standDescription, paperType: 'HDPE', bf: '-', gsm: 90, reelSize,
            unit: 'Mtr', requiredKg: 0, availableKg: 0,
            matchedExact: false, matchedFallback: false,
            shortKg: 0, isOrdered: false, status: 'NO_SPEC' as const,
          };
        }
        const requiredMtr = calculateHdpeConsumption(cutSize, ups, orderQty, reelSize).totalMtr;
        const candidateReels = virtualReels
          .filter((r: any) => {
            if (r.virtualBalance <= 0) return false;
            const rId = r.id || r.firestore_document_id;
            if (restrictedReelIds.has(rId)) return false;
            const rPaperType = (r.paperType || '').toUpperCase().trim();
            if (rPaperType !== 'HDPE') return false;
            if (hdpeTolerance) {
              const rSize = Number(r.reelSize) || 0;
              if (rSize <= 0) return false;
              const diff = rSize - reelSize;
              return diff >= -hdpeTolerance.minus - 0.001 && diff <= hdpeTolerance.plus + 0.001;
            }
            return true;
          })
          .sort((a: any, b: any) => Math.abs((Number(a.reelSize) || 0) - reelSize) - Math.abs((Number(b.reelSize) || 0) - reelSize));
        const totalAvailMtr = Math.round(candidateReels.reduce((sum: number, r: any) => sum + r.virtualBalance, 0) * 100) / 100;
        const shortMtr = Math.round(Math.max(0, requiredMtr - totalAvailMtr) * 100) / 100;

        let remainingMtr = requiredMtr;
        allocatedReelIdsByLayer[idx] = new Set<string>();
        for (const cand of candidateReels) {
          if (remainingMtr <= 0) break;
          const take = Math.min(remainingMtr, cand.virtualBalance);
          cand.virtualBalance -= take;
          remainingMtr -= take;
          const rId = cand.id || cand.firestore_document_id;
          if (rId) allocatedReelIdsByLayer[idx].add(rId);
        }

        return {
          layerName,
          standDescription,
          paperType: 'HDPE',
          bf: '-',
          gsm: 90,
          reelSize,
          unit: 'Mtr',
          requiredKg: requiredMtr,
          availableKg: totalAvailMtr,
          matchedExact: candidateReels.length > 0,
          matchedFallback: false,
          shortKg: shortMtr,
          isOrdered: false,
          status: shortMtr <= 0 ? 'OK' : 'SHORT',
        };
      }

      // No spec → cannot check
      if (!reelSize || !cutSize || !gsm) {
        return {
          layerName, standDescription, paperType, bf, gsm, reelSize,
          requiredKg: 0, availableKg: 0,
          matchedExact: false, matchedFallback: false,
          shortKg: 0, isOrdered: false, status: 'NO_SPEC' as const,
        };
      }

      const requiredKg = calcLayerWeight(reelSize, cutSize, gsm, layerName, orderQty, ups, idx, product?.flute);

      // Find candidate reels (Exact size first)
      let candidateReels = virtualReels.filter((r: any) => {
        if (r.virtualBalance <= 0) return false;
        const rId = r.id || r.firestore_document_id;
        if (restrictedReelIds.has(rId)) return false;

        const rSize = Number(r.reelSize) || 0;
        const rGsm = String(r.gsm || '').trim();
        const rBf = String(r.bf || '').trim();
        const rPaperType = normalizePaperType(r.paperType || '');

        const gsmMatch = rGsm === String(gsm) ||
          (gsm === 220 && rGsm === '230') || (gsm === 230 && rGsm === '220') ||
          (gsm === 100 && rGsm === '120') || (gsm === 120 && rGsm === '100');
        const bfMatch = !bf || rBf === bf;
        const ptMatch = !paperType || rPaperType === paperType;
        const sizeMatch = rSize === reelSize;

        return gsmMatch && bfMatch && ptMatch && sizeMatch;
      });

      let matchedExact = candidateReels.length > 0;
      let matchedFallback = false;

      // Fallback: +1 inch on reel size if not enough exact weight
      const exactAvail = candidateReels.reduce((sum: number, r: any) => sum + r.virtualBalance, 0);
      if (exactAvail < requiredKg) {
        const fallbackCandidates = virtualReels.filter((r: any) => {
          if (r.virtualBalance <= 0) return false;
          const rId = r.id || r.firestore_document_id;
          if (restrictedReelIds.has(rId)) return false;

          const rSize = Number(r.reelSize) || 0;
          const rGsm = String(r.gsm || '').trim();
          const rBf = String(r.bf || '').trim();
          const rPaperType = normalizePaperType(r.paperType || '');

          const gsmMatch = rGsm === String(gsm) ||
            (gsm === 220 && rGsm === '230') || (gsm === 230 && rGsm === '220') ||
            (gsm === 100 && rGsm === '120') || (gsm === 120 && rGsm === '100');
          const bfMatch = !bf || rBf === bf;
          const ptMatch = !paperType || rPaperType === paperType;
          const sizeMatch = rSize > reelSize && rSize <= reelSize + 1;

          return gsmMatch && bfMatch && ptMatch && sizeMatch;
        });

        if (fallbackCandidates.length > 0) {
          candidateReels = [...candidateReels, ...fallbackCandidates];
          matchedFallback = true;
        }
      }

      const availableKg = candidateReels.reduce((sum: number, r: any) => sum + r.virtualBalance, 0);
      const shortKg = Math.max(0, requiredKg - availableKg);

      // Simulate sequential consumption so subsequent layers and paired stands reflect real availability
      let remainingToConsume = requiredKg;
      allocatedReelIdsByLayer[idx] = new Set<string>();

      for (const cand of candidateReels) {
        if (remainingToConsume <= 0) break;
        const take = Math.min(remainingToConsume, cand.virtualBalance);
        cand.virtualBalance -= take;
        remainingToConsume -= take;
        const rId = cand.id || cand.firestore_document_id;
        if (rId) allocatedReelIdsByLayer[idx].add(rId);
      }

      // Check if material is "ordered"
      const isOrdered = candidateReels.some((r: any) => r.isOrdered || r.status === 'ORDERED');

      let status: LayerStatus['status'];
      if (shortKg <= 0.1) status = 'OK';
      else if (isOrdered) status = 'ORDERED';
      else status = 'SHORT';

      return {
        layerName, standDescription, paperType, bf, gsm, reelSize,
        requiredKg, availableKg: Math.round(availableKg * 100) / 100,
        matchedExact, matchedFallback,
        shortKg: Math.round(shortKg * 100) / 100,
        isOrdered, status,
      };
    });
  }, [product, orderQty, reels, hdpeTolerance]);

  if (!productId || orderQty <= 0) return null;

  if (!product) return null;

  if (reelsLoading) {
    return (
      <div className="mt-2 px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-700 flex items-center gap-2">
        <PackageSearch className="w-3.5 h-3.5 animate-pulse" />
        Checking reel inventory...
      </div>
    );
  }

  const hasShortage = layerStatuses.some(l => l.status === 'SHORT');
  const allOk = layerStatuses.length > 0 && layerStatuses.every(l => l.status === 'OK');

  return (
    <div className={`mt-2 rounded-lg border text-xs overflow-hidden transition-all ${allOk ? 'border-green-300 bg-green-50' :
      hasShortage ? 'border-red-300 bg-red-50' :
        'border-blue-200 bg-blue-50'
      }`}>
      {/* Header */}
      <div className={`flex items-center gap-2 px-3 py-1.5 font-bold ${allOk ? 'bg-green-100 text-green-800' :
        hasShortage ? 'bg-red-100 text-red-800' :
          'bg-blue-100 text-blue-800'
        }`}>
        {allOk ? <CheckCircle2 className="w-3.5 h-3.5" /> :
          hasShortage ? <AlertTriangle className="w-3.5 h-3.5" /> :
            <ShoppingCart className="w-3.5 h-3.5" />}
        RM Status — {allOk ? '✅ All Material Available' : hasShortage ? '⚠️ Material Shortage' : '🔵 Material Ordered'}
      </div>

      {/* Layers */}
      <div className="divide-y divide-border/40">
        {layerStatuses.map((layer, i) => (
          <div key={i} className={`px-3 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-0.5 ${layer.status === 'OK' ? 'bg-green-50/60' :
            layer.status === 'SHORT' ? 'bg-red-50/70' :
              layer.status === 'ORDERED' ? 'bg-blue-50/70' :
                'bg-gray-50/60'
            }`}>
            <div className="flex items-center gap-1.5 min-w-[170px]">
              <span className="font-bold text-foreground">{layer.layerName}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-amber-100 text-amber-800 border border-amber-200">
                {layer.standDescription}
              </span>
            </div>
            <span className="text-muted-foreground">
              {layer.paperType && <span className="font-semibold text-foreground">{layer.paperType} </span>}
              {layer.reelSize}"/{layer.gsm}GSM
              {layer.bf && <span>/{layer.bf}BF</span>}
            </span>
            <span>
              <span className="text-muted-foreground">Required: </span>
              <span className="font-bold">{layer.requiredKg} {layer.unit || 'Kg'}</span>
            </span>
            <span>
              <span className="text-muted-foreground">Available: </span>
              <span className={`font-bold ${layer.availableKg >= layer.requiredKg ? 'text-green-700' : 'text-red-700'}`}>
                {layer.availableKg} {layer.unit || 'Kg'}
              </span>
            </span>
            {layer.matchedFallback && !layer.matchedExact && (
              <span className="text-orange-600 text-[10px] font-bold">(+1" fallback)</span>
            )}
            {layer.status === 'OK' && (
              <span className="ml-auto flex items-center gap-1 text-green-700 font-bold"><CheckCircle2 className="w-3 h-3" /> OK</span>
            )}
            {layer.status === 'SHORT' && (
              <span className="ml-auto flex items-center gap-1 text-red-700 font-bold">
                <AlertTriangle className="w-3 h-3" /> Short {layer.shortKg} {layer.unit || 'Kg'}
              </span>
            )}
            {layer.status === 'ORDERED' && (
              <span className="ml-auto flex items-center gap-1 text-blue-700 font-bold">
                <ShoppingCart className="w-3 h-3" /> Ordered
              </span>
            )}
            {layer.status === 'NO_SPEC' && (
              <span className="ml-auto text-gray-500 italic">No spec in master data</span>
            )}
          </div>
        ))}
      </div>

      {layerStatuses.length === 0 && (
        <div className="px-3 py-2 text-muted-foreground flex items-center gap-2">
          <Package2 className="w-3.5 h-3.5" />
          No layers found in Master Data for this product.
        </div>
      )}

      {reorderImpact && reorderImpact.triggeredRows.length > 0 && (
        <div className="px-3 py-2 bg-amber-50 border-t border-amber-300 text-amber-950 space-y-1">
          <div className="flex items-center justify-between gap-2 font-black text-[11px] text-amber-900">
            <span className="flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-red-600" />
              Reorder Level Alert (After Regular FG: {reorderImpact.freeFgQty.toLocaleString('en-IN')} boxes &amp; All Open POs)
            </span>
          </div>
          {reorderImpact.triggeredRows.map((row) => (
            <div key={row.specKey} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
              <span className="font-bold">{row.label}</span>
              <span>Free: <b>{Math.round(row.freeStock)} {row.unit}</b></span>
              <span>Net PO Need: <b>{Math.round(row.openPoNetNeed)} {row.unit}</b></span>
              <span className={row.projectedBalance < 0 ? 'text-red-700 font-black' : 'text-amber-800 font-black'}>
                Proj Bal: {Math.round(row.projectedBalance)} {row.unit} (ROL: {row.reorderLevel})
              </span>
              {row.status === 'ORDERED' ? (
                <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold">
                  🔵 Ordered ({row.orderedInTransitQty} {row.unit})
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-black">
                  Suggested Order: {row.netSuggestedOrderQty} {row.unit}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
