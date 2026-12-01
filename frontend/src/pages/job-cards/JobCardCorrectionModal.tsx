import React, { useMemo, useState } from 'react';
import { X, Save, Wrench, AlertTriangle, Calculator } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { calculateLayerWeight, isHdpeLayer, calculateHdpeConsumption } from '../../lib/corrugationUtils';
import { updateJobCard } from '../../lib/supabase/jobCardService';
import { getReels } from '../../lib/supabase/reelService';
import { getProducts } from '../../lib/supabase/productService';
import { getFinishGoods } from '../../lib/supabase/finishGoodService';
import { getPurchaseOrders } from '../../lib/supabase/purchaseOrderService';
import { buildJobCostingData } from '../job-costing/jobCostingService';

interface JobCardCorrectionModalProps {
  jobCard: any;
  onClose: () => void;
  onSuccess: () => void;
}

const PAPER_TYPES = ['Kraft', 'Virgin Kraft', 'Duplex', 'Golden Kraft', 'Testliner', 'Fluting Medium', 'HDPE', 'Other'];

export default function JobCardCorrectionModal({
  jobCard,
  onClose,
  onSuccess,
}: JobCardCorrectionModalProps) {
  const { user } = useAuth();
  const snap = jobCard.productSnapshot || {};
  const dims = snap.dimensions || {};

  const [orderQty, setOrderQty] = useState<number>(Number(jobCard.orderQty || jobCard.quantity || 0));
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
          ? calculateLayerWeight(safeReel, safeCut, gsmVal, noOfPaper, layer, idx)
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
  }, [orderQty, ups, reelSize, cutSize, layers]);

  const handleLayerChange = (index: number, field: 'paperType' | 'bf' | 'gsm', value: string | number) => {
    setLayers((prev) =>
      prev.map((l, idx) => (idx === index ? { ...l, [field]: field === 'gsm' ? Number(value) || 0 : value } : l))
    );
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
        layers: liveCalc.recalculatedLayers,
      };

      const updates: Record<string, any> = {
        orderQty,
        quantity: orderQty,
        totalWeight: liveCalc.totalWeight,
        oneBoxWeight: liveCalc.oneBoxWeight,
        paperQuantity: liveCalc.noOfPaper,
        plyQuantity: liveCalc.noOfPaper,
        productSnapshot: updatedSnapshot,
        lastCorrectedBy: user?.name || 'Admin',
        lastCorrectedAt: new Date().toISOString(),
      };

      // Clear local costing cache for this job card so Job Costing (P/L) uses the corrected numbers
      const cacheKey = `packwell_job_costing_${jobCard.id}`;
      let hadStoredCosting = false;
      try {
        hadStoredCosting = Boolean(localStorage.getItem(cacheKey));
        localStorage.removeItem(cacheKey);
      } catch {
        // ignore storage errors
      }

      if (jobCard.costingData || hadStoredCosting) {
        const [reelsInv, prods, fgs, pos] = await Promise.all([
          getReels() as Promise<any[]>,
          getProducts() as unknown as Promise<any[]>,
          getFinishGoods() as unknown as Promise<any[]>,
          getPurchaseOrders() as Promise<any[]>,
        ]);
        const tempUpdatedJob = {
          ...jobCard,
          ...updates,
        };
        const recomputedCosting = buildJobCostingData(tempUpdatedJob, reelsInv, {
          finishGoods: fgs,
          products: prods,
          purchaseOrders: pos,
        });
        updates.costingData = recomputedCosting;
        try {
          localStorage.setItem(cacheKey, JSON.stringify(recomputedCosting));
        } catch {
          // ignore
        }
      }

      await updateJobCard(jobCard.id, updates, user?.name || 'Admin');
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
            <b>Isolated Mode:</b> Changes saved here update <b>ONLY this Job Card</b> (and its Job Costing P/L). Master Data, Purchase Orders, Finish Goods, and other Job Cards remain untouched.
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
