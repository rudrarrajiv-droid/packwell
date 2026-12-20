import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitMerge,
  Loader2,
  Package,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getProducts } from '../../lib/supabase/productService';
import { mergeFinishGoodToActiveProduct, type FinishGood } from '../../lib/supabase/finishGoodService';
import { AddTradingItemModal } from './AddTradingItemModal';
import { ProductModal } from '../MasterData';
import { cn } from '../../lib/utils';

interface MergeFGProductModalProps {
  legacyFg: FinishGood;
  activeProducts: any[];
  activeCustomers: any[];
  allFinishGoods: FinishGood[];
  onClose: () => void;
  onSuccess: () => void;
}

function normalizeToken(val?: string | null): string {
  return String(val || '')
    .toLowerCase()
    .replace(/palin/g, 'plain')
    .replace(/[^a-z0-9]/g, '');
}

function extractCodes(val?: string | null): string[] {
  const matches = String(val || '').toUpperCase().match(/[A-Z0-9]{5,}/g);
  return matches || [];
}

function scoreMatch(fg: FinishGood, prod: any): number {
  const fgName = normalizeToken(fg.productName);
  const pName = normalizeToken(prod.itemName);
  const pArt = normalizeToken(prod.artworkNo);
  if (!fgName) return 0;

  let score = 0;
  if (fgName === pName || (pArt && fgName === pArt)) score += 100;
  else if (pName.includes(fgName) || fgName.includes(pName)) score += 65;

  const fgCodes = extractCodes(fg.productName);
  const pCodes = new Set([...extractCodes(prod.itemName), ...extractCodes(prod.artworkNo)]);
  for (const c of fgCodes) {
    if (pCodes.has(c)) score += 50;
  }

  // Word overlap
  const fgWords = new Set(String(fg.productName || '').toLowerCase().split(/\s+/).filter((w) => w.length >= 2));
  const pWords = new Set(String(prod.itemName || '').toLowerCase().split(/\s+/).filter((w) => w.length >= 2));
  let overlap = 0;
  fgWords.forEach((w) => {
    if (pWords.has(w)) overlap += 1;
  });
  score += overlap * 12;

  if (
    fg.customerName &&
    prod.customerName &&
    fg.customerName.trim().toLowerCase() === prod.customerName.trim().toLowerCase()
  ) {
    score += 15;
  }
  return score;
}

export default function MergeFGProductModal({
  legacyFg,
  activeProducts,
  activeCustomers,
  allFinishGoods,
  onClose,
  onSuccess,
}: MergeFGProductModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [isMerging, setIsMerging] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [showTradingCreator, setShowTradingCreator] = useState(false);
  const [showMfgCreator, setShowMfgCreator] = useState(false);

  const suggestions = useMemo(() => {
    return activeProducts
      .map((p) => ({ prod: p, score: scoreMatch(legacyFg, p) }))
      .filter((x) => x.score > 15)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((x) => x.prod);
  }, [activeProducts, legacyFg]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = activeProducts.filter((p) => {
      if (!q) return true;
      return (
        (p.itemName || '').toLowerCase().includes(q) ||
        (p.customerName || '').toLowerCase().includes(q) ||
        (p.artworkNo || '').toLowerCase().includes(q)
      );
    });
    return list.slice().sort((a, b) => (a.itemName || '').localeCompare(b.itemName || ''));
  }, [activeProducts, searchTerm]);

  const selectedProduct = useMemo(
    () => activeProducts.find((p) => p.id === selectedProductId) || null,
    [activeProducts, selectedProductId]
  );

  const existingTargetFg = useMemo(() => {
    if (!selectedProduct) return null;
    return (
      allFinishGoods.find(
        (fg) =>
          fg.id !== legacyFg.id &&
          (fg.productId === selectedProduct.id || fg.id === selectedProduct.id)
      ) || null
    );
  }, [allFinishGoods, legacyFg.id, selectedProduct]);

  const handleConfirmMerge = async () => {
    if (!selectedProduct) return;
    try {
      setIsMerging(true);
      setErrorMsg('');
      await mergeFinishGoodToActiveProduct(legacyFg, selectedProduct, user?.name || 'System');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['finishGoods'] }),
        queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
      onSuccess();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to merge Finish Good item.');
    } finally {
      setIsMerging(false);
    }
  };

  // Pre-matched customer ID for ProductModal if customer name matches an active customer
  const matchedActiveCustomer = useMemo(() => {
    const normLegacyCust = (legacyFg.customerName || '').trim().toLowerCase();
    if (!normLegacyCust) return null;
    return (
      activeCustomers.find((c) => (c.name || '').trim().toLowerCase() === normLegacyCust) || null
    );
  }, [activeCustomers, legacyFg.customerName]);

  return (
    <>
      <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-card w-full max-w-3xl rounded-2xl border border-border shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
          {/* Header */}
          <div className="p-5 border-b border-border bg-amber-50/70 dark:bg-amber-950/30 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500 text-white shrink-0">
                <GitMerge className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-black text-foreground">
                  Match / Merge Finish Good to Active Master Data
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Select an Active Master Data item to merge into, or create a new Mfg / Trading item directly.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-muted text-muted-foreground"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto flex-1 space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {errorMsg}
              </div>
            )}

            {/* Legacy FG Source Info */}
            <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50/50 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-black uppercase text-amber-800 dark:text-amber-300">
                  Unmatched / Legacy FG Record
                </div>
                <div className="text-sm font-black text-foreground mt-0.5">
                  {legacyFg.productName}
                </div>
                <div className="text-xs text-muted-foreground">
                  Customer: <b className="text-foreground">{legacyFg.customerName || '-'}</b>
                </div>
              </div>
              <div className="flex items-center gap-4 text-right text-xs">
                <div>
                  <div className="text-[10px] text-muted-foreground">Regular Bal</div>
                  <div className="font-black text-sm text-blue-700">
                    {Number(legacyFg.closingBalance || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">Non-Moving</div>
                  <div className="font-black text-sm text-orange-600">
                    {Number(legacyFg.nonMovingBalance || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">Rate</div>
                  <div className="font-bold text-foreground">
                    ₹{Number(legacyFg.rate || 0).toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Create Options if item is missing from Active Master Data */}
            <div className="p-3.5 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/40 dark:bg-indigo-950/20 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs">
                <span className="font-bold text-foreground">Item Active Master Data mein nahi hai?</span>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Yahin se naya Active Product (Full Specs ya Trading Name-Only) banakar auto-merge karein:
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowTradingCreator(true)}
                  disabled={isMerging}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  + Create Trading Item (Name Only)
                </button>
                <button
                  type="button"
                  onClick={() => setShowMfgCreator(true)}
                  disabled={isMerging}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  + Create Mfg Product (Full Config)
                </button>
              </div>
            </div>

            {/* Auto-Suggestions */}
            {suggestions.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Suggested Active Master Data Matches
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {suggestions.map((p) => {
                    const isPicked = selectedProductId === p.id;
                    const isTrading = Boolean(p.isTrading || !p.layers?.length);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedProductId(p.id)}
                        className={cn(
                          'p-2.5 rounded-xl border text-left transition-all cursor-pointer',
                          isPicked
                            ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 ring-2 ring-emerald-500/30'
                            : 'border-border bg-background hover:border-emerald-400'
                        )}
                      >
                        <div className="font-bold text-xs text-foreground flex items-center justify-between gap-2">
                          <span className="truncate">{p.itemName}</span>
                          {isTrading && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-indigo-100 text-indigo-800 shrink-0">
                              TRADING
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          {p.customerName} {p.artworkNo ? `• Art: ${p.artworkNo}` : ''}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Full Searchable Active Master Data List */}
            <div className="space-y-2">
              <label className="block text-xs font-bold uppercase text-muted-foreground">
                Or Search All Active Master Data Items ({activeProducts.length})
              </label>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by active Item Name, Customer, or Artwork No..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-input bg-background focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="border border-border rounded-xl max-h-56 overflow-y-auto divide-y divide-border bg-background">
                {filteredProducts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No matching Active Master Data products found. Use the Create buttons above!
                  </div>
                ) : (
                  filteredProducts.map((p) => {
                    const isPicked = selectedProductId === p.id;
                    const isTrading = Boolean(p.isTrading || !p.layers?.length);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedProductId(p.id)}
                        className={cn(
                          'w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer',
                          isPicked
                            ? 'bg-primary/10 text-foreground font-semibold'
                            : 'hover:bg-muted/50'
                        )}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-foreground flex items-center gap-2">
                            <span className="truncate">{p.itemName}</span>
                            {isTrading && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-indigo-100 text-indigo-800">
                                TRADING
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {p.customerName || '-'}
                            {p.artworkNo && p.artworkNo !== p.itemName ? ` • Art: ${p.artworkNo}` : ''}
                            {p.length && p.width && p.height ? ` • ${p.length}×${p.width}×${p.height}` : ''}
                          </div>
                        </div>
                        {isPicked && <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Merge Preview */}
            {selectedProduct && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 text-xs space-y-1.5">
                <div className="font-black text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <Package className="w-4 h-4" />
                  Merge Preview
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-bold">{legacyFg.productName} ({legacyFg.customerName || '-'})</span>
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-700" />
                  <span className="font-black text-emerald-800 dark:text-emerald-300">
                    {selectedProduct.itemName} ({selectedProduct.customerName || '-'})
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {existingTargetFg ? (
                    <span>
                      Target already has FG stock (<b>{Number(existingTargetFg.closingBalance || 0)}</b>). Combined Regular Stock will become{' '}
                      <b className="text-emerald-800 dark:text-emerald-300">
                        {(Number(existingTargetFg.closingBalance || 0) + Number(legacyFg.closingBalance || 0)).toLocaleString('en-IN')}
                      </b>{' '}
                      and all transactions will move safely.
                    </span>
                  ) : (
                    <span>
                      Stock (<b>{Number(legacyFg.closingBalance || 0).toLocaleString('en-IN')}</b> Regular,{' '}
                      <b>{Number(legacyFg.nonMovingBalance || 0).toLocaleString('en-IN')}</b> Non-Moving) &amp; all history will transfer to this Active Master Data item.
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-border bg-muted/20 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isMerging}
              className="px-4 py-2 rounded-xl border border-border text-xs font-bold hover:bg-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedProduct || isMerging}
              onClick={handleConfirmMerge}
              className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              {isMerging ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitMerge className="w-4 h-4" />}
              {isMerging ? 'Merging...' : 'Confirm Merge to Active Item'}
            </button>
          </div>
        </div>
      </div>

      {/* Create Trading Item & Auto-Merge */}
      {showTradingCreator && (
        <AddTradingItemModal
          title="Create Trading Item & Merge FG Stock"
          submitLabel="Create & Auto-Merge"
          initialCustomerName={legacyFg.customerName || ''}
          initialProductName={legacyFg.productName || ''}
          initialRate={Number(legacyFg.rate) || 0}
          customers={activeCustomers}
          onClose={() => setShowTradingCreator(false)}
          onSuccess={async (created) => {
            setShowTradingCreator(false);
            if (!created) return;
            try {
              setIsMerging(true);
              await mergeFinishGoodToActiveProduct(
                legacyFg,
                {
                  id: created.id,
                  itemName: created.itemName,
                  customerId: created.customerId,
                  customerName: created.customerName,
                  actualCosting: created.rate,
                },
                user?.name || 'System'
              );
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['finishGoods'] }),
                queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] }),
                queryClient.invalidateQueries({ queryKey: ['products'] }),
                queryClient.invalidateQueries({ queryKey: ['customers'] }),
              ]);
              onSuccess();
            } catch (err: any) {
              setErrorMsg(err?.message || 'Trading item created, but auto-merge failed.');
            } finally {
              setIsMerging(false);
            }
          }}
        />
      )}

      {/* Create Full Mfg Product & Auto-Merge */}
      {showMfgCreator && (
        <ProductModal
          product={
            {
              itemName: legacyFg.productName || '',
              customerId: matchedActiveCustomer?.id || undefined,
              customerName: matchedActiveCustomer?.name || legacyFg.customerName || undefined,
              actualCosting: Number(legacyFg.rate) || 0,
              ply: 3,
              ups: 1,
              pinQty: 0,
              layers: [],
            } as any
          }
          customers={activeCustomers}
          activeProducts={activeProducts}
          onClose={() => setShowMfgCreator(false)}
          onSuccess={async (newProductId?: string) => {
            setShowMfgCreator(false);
            if (!newProductId) return;
            try {
              setIsMerging(true);
              const allProds = await getProducts();
              const created = allProds.find((p) => p.id === newProductId);
              if (created) {
                await mergeFinishGoodToActiveProduct(legacyFg, created, user?.name || 'System');
              }
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['finishGoods'] }),
                queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] }),
                queryClient.invalidateQueries({ queryKey: ['products'] }),
                queryClient.invalidateQueries({ queryKey: ['customers'] }),
              ]);
              onSuccess();
            } catch (err: any) {
              setErrorMsg(err?.message || 'Product created, but auto-merge failed.');
            } finally {
              setIsMerging(false);
            }
          }}
        />
      )}
    </>
  );
}
