import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Truck,
  Plus,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Search,
  Building2,
  PackageCheck,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import {
  executePOBulkDispatch,
  getPurchaseOrderBalance,
  type PurchaseOrder,
} from '../../lib/supabase/purchaseOrderService';
import { applyDispatchFifoToSchedules } from '../../lib/supabase/poScheduleService';
import { getFinishGoods, getFinishGoodTransactions } from '../../lib/supabase/finishGoodService';
import {
  lookupVehicle,
  saveVehicleMapping,
  seedVehicleDirectoryFromHistory,
  getLocalVehicleDirectory,
} from '../../lib/vehicleMemoryService';
import SmartInput from '../../components/SmartInput';
import { cn } from '../../lib/utils';

interface BulkPODispatchModalProps {
  purchaseOrders: PurchaseOrder[];
  onClose: () => void;
  onSuccess: () => void;
  initialCustomerName?: string;
}

interface DispatchRow {
  rowKey: string;
  poId: string;
  quantity: string;
}

interface PendingPOOption {
  po: PurchaseOrder;
  poId: string;
  poNo: string;
  customerName: string;
  productName: string;
  artworkNo: string;
  size: string;
  rate: number;
  balance: number;
  deliveryDate: string;
  fgAvailable: number;
  searchBlob: string;
}

function PendingPOAutocomplete({
  valuePoId,
  options,
  selectedOtherPoIds,
  onSelect,
  disabledCustomerHint,
}: {
  valuePoId: string;
  options: PendingPOOption[];
  selectedOtherPoIds: Set<string>;
  onSelect: (opt: PendingPOOption) => void;
  disabledCustomerHint?: string;
}) {
  const selected = options.find((o) => o.poId === valuePoId) || null;
  const [query, setQuery] = useState(
    selected ? `${selected.productName} (${selected.poNo})` : ''
  );
  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected) {
      setQuery(`${selected.productName} (${selected.poNo})`);
    } else if (!valuePoId) {
      setQuery('');
    }
  }, [valuePoId, selected]);

  useEffect(() => {
    if (!isOpen) return;

    const updatePosition = () => {
      const el = wrapperRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(160, Math.min(300, openUpward ? spaceAbove : spaceBelow));
      const top = openUpward ? Math.max(12, rect.top - maxHeight - 4) : rect.bottom + 4;
      setMenuPos({
        top,
        left: rect.left,
        width: Math.max(rect.width, 360),
        maxHeight,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideWrapper = wrapperRef.current?.contains(target);
      const insideDropdown = dropdownRef.current?.contains(target);
      if (!insideWrapper && !insideDropdown) {
        setIsOpen(false);
        if (selected) {
          setQuery(`${selected.productName} (${selected.poNo})`);
        } else {
          setQuery('');
        }
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [selected]);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list =
      selected && query === `${selected.productName} (${selected.poNo})`
        ? options
        : words.length === 0
        ? options
        : options.filter((o) => words.every((w) => o.searchBlob.includes(w)));
    return list.slice(0, 80);
  }, [options, query, selected]);

  return (
    <div ref={wrapperRef} className="relative w-full">
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => {
            setIsOpen(true);
            if (selected && query === `${selected.productName} (${selected.poNo})`) {
              setQuery('');
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          placeholder={
            disabledCustomerHint
              ? `Click or type to search ${disabledCustomerHint} pending items...`
              : 'Click or type customer, item, artwork, or PO no...'
          }
          className="w-full pl-8 pr-3 py-1.5 text-xs font-semibold rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          autoComplete="off"
        />
      </div>

      {isOpen && menuPos && createPortal(
        <div
          ref={dropdownRef}
          style={{
            position: 'fixed',
            top: menuPos.top,
            left: menuPos.left,
            width: Math.min(menuPos.width, window.innerWidth - 24),
            maxHeight: menuPos.maxHeight,
          }}
          className="z-[220] bg-card border border-border rounded-xl shadow-2xl overflow-y-auto divide-y divide-border/60"
        >
          {filtered.length === 0 ? (
            <div className="p-3 text-xs text-muted-foreground italic text-center">
              No pending PO items match &quot;{query}&quot;
            </div>
          ) : (
            filtered.map((opt) => {
              const alreadyPicked = selectedOtherPoIds.has(opt.poId);
              return (
                <button
                  key={opt.poId}
                  type="button"
                  disabled={alreadyPicked}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSelect(opt);
                    setQuery(`${opt.productName} (${opt.poNo})`);
                    setIsOpen(false);
                  }}
                  className={cn(
                    'w-full px-3 py-2 text-left text-xs transition-colors flex items-center justify-between gap-2',
                    alreadyPicked
                      ? 'opacity-45 cursor-not-allowed bg-muted/40'
                      : opt.poId === valuePoId
                      ? 'bg-emerald-50 dark:bg-emerald-950/40'
                      : 'hover:bg-emerald-50/60 dark:hover:bg-emerald-950/20 cursor-pointer'
                  )}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-foreground truncate">
                      {opt.productName}
                      {alreadyPicked && (
                        <span className="ml-1.5 text-[10px] text-emerald-700 font-black">
                          (Added)
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground flex flex-wrap items-center gap-x-2">
                      <span className="font-bold text-indigo-700 dark:text-indigo-300">
                        {opt.customerName}
                      </span>
                      <span>• PO #{opt.poNo}</span>
                      {opt.artworkNo && <span>• Art: {opt.artworkNo}</span>}
                      {opt.deliveryDate && <span>• Due: {opt.deliveryDate}</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-black text-amber-700 dark:text-amber-400">
                      Bal: {opt.balance.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      FG: <b className={opt.fgAvailable > 0 ? 'text-emerald-700' : 'text-red-600'}>{opt.fgAvailable.toLocaleString('en-IN')}</b> • ₹{opt.rate.toFixed(2)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

export default function BulkPODispatchModal({
  purchaseOrders,
  onClose,
  onSuccess,
  initialCustomerName = '',
}: BulkPODispatchModalProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: finishGoods = [] } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>,
    staleTime: 30000,
  });

  const { data: historyDocs = [] } = useQuery({
    queryKey: ['finishGoodTransactions'],
    queryFn: () => getFinishGoodTransactions() as Promise<any[]>,
    staleTime: 60000,
  });

  // Logistics State (1 Invoice + 1 Vehicle + 1 Freight for all items)
  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [invoiceNo, setInvoiceNo] = useState<string>('');
  const [place, setPlace] = useState<string>('');
  const [transporterName, setTransporterName] = useState<string>('');
  const [vehicleNo, setVehicleNo] = useState<string>('');
  const [vehicleSize, setVehicleSize] = useState<string>('');
  const [freight, setFreight] = useState<string>('');
  const [holding, setHolding] = useState<string>('');
  const [point, setPoint] = useState<string>('');
  const [others, setOthers] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [autoFilledNotice, setAutoFilledNotice] = useState<string | null>(null);

  // Customer filter / quick-search helper
  const [customerFilter, setCustomerFilter] = useState<string>(initialCustomerName);
  const [allowNegativeFg, setAllowNegativeFg] = useState<boolean>(false);

  const [rows, setRows] = useState<DispatchRow[]>([
    { rowKey: crypto.randomUUID(), poId: '', quantity: '' },
  ]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Seed Vehicle Memory
  const [knownVehicles, setKnownVehicles] = useState<Record<string, any>>({});
  useEffect(() => {
    setKnownVehicles(getLocalVehicleDirectory());
    seedVehicleDirectoryFromHistory().then((seeded) => setKnownVehicles(seeded));
  }, []);

  const uniquePlaces = useMemo(
    () => Array.from(new Set(historyDocs.map((d: any) => d.place).filter(Boolean))),
    [historyDocs]
  );
  const uniqueTransporters = useMemo(
    () => Array.from(new Set(historyDocs.map((d: any) => d.transporterName).filter(Boolean))),
    [historyDocs]
  );
  const uniqueVehicleSizes = useMemo(
    () => Array.from(new Set(historyDocs.map((d: any) => d.vehicleSize).filter(Boolean))),
    [historyDocs]
  );
  const vehicleOptions = useMemo(() => {
    const set = new Set<string>();
    Object.values(knownVehicles).forEach((v: any) => {
      if (v?.vehicleNo) set.add(String(v.vehicleNo).toUpperCase());
    });
    historyDocs.forEach((d: any) => {
      if (d?.vehicleNo) set.add(String(d.vehicleNo).trim().toUpperCase());
    });
    return Array.from(set).sort();
  }, [knownVehicles, historyDocs]);

  // Lookup FG stock map by productId and fallback productName::customerName
  const fgStockLookup = useMemo(() => {
    const byProdId = new Map<string, number>();
    const byName = new Map<string, number>();
    (finishGoods || []).forEach((fg: any) => {
      if (fg.isArchived) return;
      const bal = Number(fg.closingBalance) || 0;
      if (fg.productId) byProdId.set(fg.productId, bal);
      if (fg.id) byProdId.set(fg.id, bal);
      const nk = `${String(fg.customerName || '').trim().toLowerCase()}::${String(fg.productName || '').trim().toLowerCase()}`;
      if (!byName.has(nk)) byName.set(nk, bal);
    });
    return { byProdId, byName };
  }, [finishGoods]);

  // All Pending PO Options
  const allPendingOptions: PendingPOOption[] = useMemo(() => {
    return (purchaseOrders || [])
      .filter((po) => {
        if (!po.id || po.isArchived) return false;
        const st = String(po.status || '').toUpperCase();
        const bal = getPurchaseOrderBalance(po);
        return st !== 'CLOSED' && st !== 'CANCELLED' && st !== 'DELETED' && bal > 0;
      })
      .map((po) => {
        const balance = getPurchaseOrderBalance(po);
        const nk = `${String(po.customerName || '').trim().toLowerCase()}::${String(po.productName || '').trim().toLowerCase()}`;
        const fgAvailable =
          (po.productId ? fgStockLookup.byProdId.get(po.productId) : undefined) ??
          fgStockLookup.byName.get(nk) ??
          0;
        const searchBlob = [
          po.customerName,
          po.productName,
          po.poNo,
          po.artworkNo,
          po.size,
          po.consignee,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        return {
          po,
          poId: po.id!,
          poNo: po.poNo || '',
          customerName: po.customerName || '',
          productName: po.productName || '',
          artworkNo: po.artworkNo || '',
          size: po.size || '',
          rate: Number(po.rate) || 0,
          balance,
          deliveryDate: po.deliveryDate || '',
          fgAvailable,
          searchBlob,
        };
      })
      .sort((a, b) => {
        const c = a.customerName.localeCompare(b.customerName);
        if (c !== 0) return c;
        return (a.deliveryDate || '9999').localeCompare(b.deliveryDate || '9999');
      });
  }, [purchaseOrders, fgStockLookup]);

  // Pending Customers list (only customers that currently have pending POs)
  const pendingCustomers = useMemo(() => {
    const map = new Map<string, number>();
    allPendingOptions.forEach((o) => {
      if (!o.customerName) return;
      map.set(o.customerName, (map.get(o.customerName) || 0) + 1);
    });
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allPendingOptions]);

  const filteredOptions = useMemo(() => {
    if (!customerFilter.trim()) return allPendingOptions;
    const cf = customerFilter.trim().toLowerCase();
    return allPendingOptions.filter((o) => o.customerName.toLowerCase().includes(cf));
  }, [allPendingOptions, customerFilter]);

  const handleVehicleChange = (val: string) => {
    setVehicleNo(val);
    if (!val.trim()) {
      setAutoFilledNotice(null);
      return;
    }
    const match = lookupVehicle(val);
    if (match) {
      if (match.transporterName) setTransporterName(match.transporterName);
      if (match.freight !== undefined && match.freight !== null) setFreight(String(match.freight));
      setAutoFilledNotice(
        `Matched vehicle history: ${match.transporterName || 'Transporter'} (₹${match.freight || 0})`
      );
    } else {
      const lastTx = [...historyDocs]
        .reverse()
        .find((d: any) => String(d.vehicleNo || '').toUpperCase() === val.trim().toUpperCase());
      if (lastTx) {
        if (lastTx.transporterName) setTransporterName(lastTx.transporterName);
        if (lastTx.freight) setFreight(String(lastTx.freight));
        if (lastTx.vehicleSize) setVehicleSize(lastTx.vehicleSize);
        if (lastTx.place && !place) setPlace(lastTx.place);
        setAutoFilledNotice(`Matched past dispatch: ${lastTx.transporterName || ''} (₹${lastTx.freight || 0})`);
      } else {
        setAutoFilledNotice(null);
      }
    }
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, { rowKey: crypto.randomUUID(), poId: '', quantity: '' }]);
  };

  const handleLoadAllCustomerItems = () => {
    if (!customerFilter.trim()) return;
    const existingIds = new Set(rows.map((r) => r.poId).filter(Boolean));
    const toAdd = filteredOptions.filter((o) => !existingIds.has(o.poId));
    if (toAdd.length === 0) return;

    setRows((prev) => {
      const nonEmpty = prev.filter((r) => r.poId !== '');
      return [
        ...nonEmpty,
        ...toAdd.map((o) => ({
          rowKey: crypto.randomUUID(),
          poId: o.poId,
          quantity: o.fgAvailable > 0 ? String(Math.min(o.balance, o.fgAvailable)) : String(o.balance),
        })),
      ];
    });
  };

  const validRowsSummary = useMemo(() => {
    let itemCount = 0;
    let totalQty = 0;
    let totalSaleValue = 0;
    let hasShortFg = false;

    rows.forEach((r) => {
      const opt = allPendingOptions.find((o) => o.poId === r.poId);
      const q = Number(r.quantity) || 0;
      if (opt && q > 0) {
        itemCount++;
        totalQty += q;
        totalSaleValue += q * opt.rate;
        if (q > opt.fgAvailable) hasShortFg = true;
      }
    });

    return {
      itemCount,
      totalQty,
      totalSaleValue: Math.round(totalSaleValue),
      hasShortFg,
    };
  }, [rows, allPendingOptions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!invoiceNo.trim()) {
      setError('Invoice No. is required so Freight & Finish Goods track this vehicle dispatch properly.');
      return;
    }

    const validItems = rows
      .map((r) => ({
        poId: r.poId,
        quantity: Number(r.quantity) || 0,
      }))
      .filter((r) => r.poId && r.quantity > 0);

    if (validItems.length === 0) {
      setError('Please select at least one pending PO item and enter Dispatch Qty > 0.');
      return;
    }

    if (validRowsSummary.hasShortFg && !allowNegativeFg) {
      setError(
        'Kuch items me FG Stock Dispatch Qty se kam hai (⚠ FG Short). Ya to FG Bulk IN karein ya niche "Allow Short FG Stock" checkbox tick karein.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const numFreight = Number(freight) || 0;
      const numHolding = Number(holding) || 0;

      if (vehicleNo.trim()) {
        saveVehicleMapping(vehicleNo.trim(), transporterName.trim(), numFreight);
      }

      await executePOBulkDispatch({
        logistics: {
          date: date || new Date().toISOString().split('T')[0],
          invoiceNo: invoiceNo.trim(),
          place: place.trim(),
          transporterName: transporterName.trim(),
          vehicleNo: vehicleNo.trim().toUpperCase(),
          vehicleSize: vehicleSize.trim(),
          freight: numFreight,
          holding: numHolding,
          point: point.trim() || '0',
          others: others.trim() || '0',
          remarks: remarks.trim() || undefined,
        },
        items: validItems,
        allowNegativeFg,
        user: user?.name || 'System',
      });

      // Update delivery schedules FIFO for each dispatched PO
      for (const item of validItems) {
        try {
          await applyDispatchFifoToSchedules(item.poId, item.quantity, user?.name || 'System');
        } catch (schedErr) {
          console.warn('Schedule FIFO sync warning:', schedErr);
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] }),
        queryClient.invalidateQueries({ queryKey: ['poDeliverySchedules'] }),
        queryClient.invalidateQueries({ queryKey: ['finishGoods'] }),
        queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] }),
        queryClient.invalidateQueries({ queryKey: ['jobcards'] }),
      ]);

      onSuccess();
    } catch (err: any) {
      console.error('Bulk PO Dispatch error:', err);
      setError(err?.message || 'Failed to complete Bulk PO Dispatch.');
      setIsSubmitting(false);
    }
  };

  const inputCls =
    'w-full text-xs sm:text-sm rounded-lg border border-input px-2.5 py-1.5 bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/30';

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-card w-full max-w-6xl max-h-[92vh] rounded-2xl shadow-2xl border border-border flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border bg-emerald-500/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-sm">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-foreground">
                Bulk PO Dispatch (Single Invoice • Vehicle • Freight • FG Auto-OUT)
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Ek hi entry se multiple PO items complete/update karein, Finish Goods stock out karein, aur Freight sheet me ek entry bhejein.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
          {/* Section 1: Single Invoice, Vehicle & Freight */}
          <div className="p-4 border-b border-border bg-card shrink-0 space-y-3">
            {error && (
              <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold mb-1">Dispatch Date *</label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">
                  Invoice No. <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                  placeholder="e.g. INV-2026-101"
                  className={inputCls + ' font-bold'}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Place / City</label>
                <SmartInput
                  value={place}
                  onChange={setPlace}
                  options={uniquePlaces}
                  placeholder="City / Consignee"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Transporter Name</label>
                <SmartInput
                  value={transporterName}
                  onChange={setTransporterName}
                  options={uniqueTransporters}
                  placeholder="Transporter..."
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Vehicle No.</label>
                <input
                  type="text"
                  list="bulk-po-vehicles"
                  value={vehicleNo}
                  onChange={(e) => handleVehicleChange(e.target.value)}
                  placeholder="UP14 XX 0000"
                  className={inputCls + ' uppercase font-semibold'}
                />
                <datalist id="bulk-po-vehicles">
                  {vehicleOptions.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Vehicle Size</label>
                <input
                  type="text"
                  list="bulk-po-vehicle-sizes"
                  value={vehicleSize}
                  onChange={(e) => setVehicleSize(e.target.value)}
                  placeholder="e.g. 17ft"
                  className={inputCls}
                />
                <datalist id="bulk-po-vehicle-sizes">
                  {uniqueVehicleSizes.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1 text-blue-700">Freight (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={freight}
                  onChange={(e) => setFreight(e.target.value)}
                  placeholder="0"
                  className={inputCls + ' font-black text-blue-700 border-blue-300'}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Holding (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={holding}
                  onChange={(e) => setHolding(e.target.value)}
                  placeholder="0"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Point (₹)</label>
                <input
                  type="text"
                  value={point}
                  onChange={(e) => setPoint(e.target.value)}
                  placeholder="0"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Others (₹)</label>
                <input
                  type="text"
                  value={others}
                  onChange={(e) => setOthers(e.target.value)}
                  placeholder="0"
                  className={inputCls}
                />
              </div>
            </div>

            {autoFilledNotice && (
              <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                {autoFilledNotice}
              </p>
            )}
          </div>

          {/* Section 2: Smart Customer Filter + Pending PO Items Table */}
          <div className="px-4 py-2.5 border-b border-border bg-secondary/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-xs font-bold text-foreground">Filter Customer Pending POs:</span>
              <select
                value={customerFilter}
                onChange={(e) => setCustomerFilter(e.target.value)}
                className="px-2.5 py-1 text-xs font-bold rounded-lg border border-input bg-background cursor-pointer min-w-[200px]"
              >
                <option value="">All Pending Customers ({allPendingOptions.length} items)</option>
                {pendingCustomers.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count} pending)
                  </option>
                ))}
              </select>

              {customerFilter && filteredOptions.length > 0 && (
                <button
                  type="button"
                  onClick={handleLoadAllCustomerItems}
                  className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Sparkles className="w-3 h-3" />
                  Load All {customerFilter} Pending Items ({filteredOptions.length})
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleAddRow}
              className="px-3 py-1 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Item Row
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 bg-muted/20 space-y-2">
            {rows.map((row, idx) => {
              const selectedOpt = allPendingOptions.find((o) => o.poId === row.poId) || null;
              const selectedOtherIds = new Set(
                rows.filter((r, i) => i !== idx && r.poId).map((r) => r.poId)
              );
              const q = Number(row.quantity) || 0;
              const afterBal = selectedOpt ? Math.max(0, selectedOpt.balance - q) : 0;
              const isFgShort = Boolean(selectedOpt && q > selectedOpt.fgAvailable);
              const rowVal = selectedOpt ? Math.round(q * selectedOpt.rate) : 0;

              return (
                <div
                  key={row.rowKey}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center bg-card p-2.5 rounded-xl border border-border shadow-2xs"
                >
                  <div className="lg:col-span-5">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground mb-1">
                      #{idx + 1} Pending PO Item {customerFilter ? `(${customerFilter})` : ''}
                    </div>
                    <PendingPOAutocomplete
                      valuePoId={row.poId}
                      options={filteredOptions}
                      selectedOtherPoIds={selectedOtherIds}
                      disabledCustomerHint={customerFilter}
                      onSelect={(opt) => {
                        setRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? {
                                  ...r,
                                  poId: opt.poId,
                                  quantity:
                                    r.quantity ||
                                    String(
                                      opt.fgAvailable > 0
                                        ? Math.min(opt.balance, opt.fgAvailable)
                                        : opt.balance
                                    ),
                                }
                              : r
                          )
                        );
                        if (!customerFilter && opt.customerName) {
                          setCustomerFilter(opt.customerName);
                        }
                      }}
                    />
                  </div>

                  <div className="lg:col-span-2 text-xs">
                    {selectedOpt ? (
                      <>
                        <div className="font-bold text-foreground">
                          PO Bal: {selectedOpt.balance.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          Rate: ₹{selectedOpt.rate.toFixed(2)} • After: <b>{afterBal.toLocaleString('en-IN')}</b>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground italic">Select item...</span>
                    )}
                  </div>

                  <div className="lg:col-span-2 text-xs">
                    {selectedOpt ? (
                      <div
                        className={cn(
                          'px-2 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1',
                          isFgShort
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        )}
                      >
                        <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          FG: {selectedOpt.fgAvailable.toLocaleString('en-IN')}
                          {isFgShort ? ' (Short)' : ''}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground text-xs">—</span>
                    )}
                  </div>

                  <div className="lg:col-span-2">
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={row.quantity}
                        onChange={(e) => {
                          const val = e.target.value;
                          setRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, quantity: val } : r))
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && idx === rows.length - 1 && row.poId && q > 0) {
                            e.preventDefault();
                            handleAddRow();
                          }
                        }}
                        placeholder="Qty"
                        className="w-full px-2.5 py-1.5 text-sm font-black text-right rounded-lg border border-input bg-background text-emerald-700"
                      />
                      {selectedOpt && (
                        <button
                          type="button"
                          onClick={() =>
                            setRows((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, quantity: String(selectedOpt.balance) } : r
                              )
                            )
                          }
                          className="px-2 py-1.5 text-[10px] font-bold rounded-lg bg-secondary hover:bg-secondary/80 text-foreground shrink-0 cursor-pointer"
                          title="Fill full PO balance"
                        >
                          Full
                        </button>
                      )}
                    </div>
                    {selectedOpt && q > 0 && (
                      <div className="text-[10px] text-right text-muted-foreground mt-0.5">
                        Value: <b className="text-foreground">₹{rowVal.toLocaleString('en-IN')}</b>
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer Summary & Submit */}
          <div className="px-5 py-3.5 border-t border-border bg-card flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span>
                Items: <b>{validRowsSummary.itemCount}</b>
              </span>
              <span>•</span>
              <span>
                Total Dispatch Qty: <b className="text-emerald-700">{validRowsSummary.totalQty.toLocaleString('en-IN')} pcs</b>
              </span>
              <span>•</span>
              <span>
                Dispatch Value: <b className="text-indigo-700">₹{validRowsSummary.totalSaleValue.toLocaleString('en-IN')}</b>
              </span>
              {validRowsSummary.hasShortFg && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowNegativeFg}
                    onChange={(e) => setAllowNegativeFg(e.target.checked)}
                    className="rounded border-amber-400 text-amber-600 h-3.5 w-3.5 cursor-pointer"
                  />
                  <span>Allow Short FG Stock (Deduct FG anyway)</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional dispatch remarks..."
                className="hidden sm:block px-3 py-1.5 text-xs rounded-lg border border-input bg-background w-52"
              />
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2 text-xs font-bold rounded-xl border border-border hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2 text-xs font-black rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {isSubmitting ? 'Processing Dispatch...' : 'Confirm Bulk Dispatch'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
