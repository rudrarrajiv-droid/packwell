import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  Check,
  Download,
  Edit2,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { cn } from '../../lib/utils';
import { exportToExcel } from '../../lib/exportUtils';
import { getReels } from '../../lib/supabase/reelService';
import { lookupPaperSpecRate } from '../job-costing/jobCostingService';
import {
  WIP_ACTIVE_CUTOFF_DATE,
  WIP_ACTIVE_CUTOFF_MONTH,
  WIP_PAPER_FIXED_CONVERSION_ADDON,
  calculateWipSheetWeightKg,
  getWipPayload,
  lookupActiveBoxItemRate,
  persistWipPayload,
  type WipBoxItemEntry,
  type WipInventoryPayload,
  type WipPaperSheetEntry,
} from '../../lib/supabase/wipInventoryService';

interface WipInventoryTabProps {
  mode: 'BOX' | 'PAPER';
  activeProducts: any[];
  finishGoods: any[];
}

const getDefaultWipDate = (): string => {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return iso < WIP_ACTIVE_CUTOFF_DATE ? WIP_ACTIVE_CUTOFF_DATE : iso;
};

const formatMonthLabel = (ym: string): string => {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (isNaN(d.getTime())) return ym;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
};

const formatDateShort = (iso?: string): string => {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

const preventWheel = (e: React.WheelEvent<HTMLInputElement>) => {
  e.currentTarget.blur();
};

export default function WipInventoryTab({
  mode,
  activeProducts,
  finishGoods,
}: WipInventoryTabProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: wipPayload, isLoading } = useQuery<WipInventoryPayload>({
    queryKey: ['wipInventory'],
    queryFn: getWipPayload,
    staleTime: 60000,
  });

  const { data: reels = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
    enabled: mode === 'PAPER',
    staleTime: 60000,
  });

  // Top filters: Item Name + Period (All >= Dec 2026 | Month | Date Range)
  const [itemSearchFilter, setItemSearchFilter] = useState('');
  const [dateMode, setDateMode] = useState<'ALL' | 'MONTH' | 'RANGE'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>(WIP_ACTIVE_CUTOFF_DATE);
  const [toDate, setToDate] = useState<string>(getDefaultWipDate());

  // Entry / Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryDate, setEntryDate] = useState<string>(() => getDefaultWipDate());
  const [productQuery, setProductQuery] = useState<string>('');
  const [showDropdown, setShowDropdown] = useState<boolean>(false);
  const [selectedProduct, setSelectedProduct] = useState<any | null>(null);
  const [itemNameInput, setItemNameInput] = useState<string>('');
  const [customerNameInput, setCustomerNameInput] = useState<string>('');

  // Box-mode fields
  const [boxQtyInput, setBoxQtyInput] = useState<string>('');
  const [boxRateInput, setBoxRateInput] = useState<string>('');

  // Paper-mode fields (Cols C..I)
  const [reelSizeInput, setReelSizeInput] = useState<string>('');
  const [cutSizeInput, setCutSizeInput] = useState<string>('');
  const [gsmInput, setGsmInput] = useState<string>('');
  const [bfValue, setBfValue] = useState<string>('');
  const [paperTypeValue, setPaperTypeValue] = useState<string>('');
  const [finishType, setFinishType] = useState<'Plain' | 'Printed'>('Plain');
  const [paperQtyNosInput, setPaperQtyNosInput] = useState<string>('');
  const [basePaperRate, setBasePaperRate] = useState<number>(0);
  const [paperRateInput, setPaperRateInput] = useState<string>('');
  const [isPaperRateManuallyEdited, setIsPaperRateManuallyEdited] = useState<boolean>(false);
  const [remarksInput, setRemarksInput] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const resetForm = (keepDate = true) => {
    setEditingId(null);
    if (!keepDate) setEntryDate(getDefaultWipDate());
    setProductQuery('');
    setShowDropdown(false);
    setSelectedProduct(null);
    setItemNameInput('');
    setCustomerNameInput('');
    setBoxQtyInput('');
    setBoxRateInput('');
    setReelSizeInput('');
    setCutSizeInput('');
    setGsmInput('');
    setBfValue('');
    setPaperTypeValue('');
    setFinishType('Plain');
    setPaperQtyNosInput('');
    setBasePaperRate(0);
    setPaperRateInput('');
    setIsPaperRateManuallyEdited(false);
    setRemarksInput('');
  };

  // Reset form when switching between WIP Box vs WIP Paper tabs
  useEffect(() => {
    resetForm(false);
  }, [mode]);

  // Live auto-search over Active Master Data (!isLegacy)
  const matchingProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const sorted = [...(activeProducts || [])].sort((a, b) =>
      String(a.itemName || '').localeCompare(String(b.itemName || ''))
    );
    if (!q) return sorted.slice(0, 30);
    return sorted
      .filter((p: any) => {
        const name = String(p.itemName || '').toLowerCase();
        const cust = String(p.customerName || '').toLowerCase();
        const art = String(p.artworkNo || '').toLowerCase();
        return name.includes(q) || cust.includes(q) || art.includes(q);
      })
      .slice(0, 40);
  }, [activeProducts, productQuery]);

  const handleSelectProduct = (prod: any) => {
    setSelectedProduct(prod);
    setItemNameInput(prod.itemName || '');
    setCustomerNameInput(prod.customerName || '');
    setProductQuery(prod.itemName || '');
    setShowDropdown(false);

    if (mode === 'BOX') {
      const rate = lookupActiveBoxItemRate(prod, finishGoods);
      setBoxRateInput(rate > 0 ? String(rate) : '');
    } else {
      const rSize = Number(prod.reelSize || 0);
      const cSize = Number(prod.cutSize || 0);
      const topLayer = Array.isArray(prod.layers) && prod.layers.length > 0 ? prod.layers[0] : null;
      const layerGsm = Number(topLayer?.gsm || 0);
      const layerBf = String(topLayer?.bf || '').trim();
      const layerPt = String(topLayer?.paperType || '').trim();

      setReelSizeInput(rSize > 0 ? String(rSize) : '');
      setCutSizeInput(cSize > 0 ? String(cSize) : '');
      setGsmInput(layerGsm > 0 ? String(layerGsm) : '');
      setBfValue(layerBf);
      setPaperTypeValue(layerPt);

      const baseRate = lookupPaperSpecRate(layerGsm, layerBf, layerPt, reels, rSize);
      setBasePaperRate(baseRate);
      setIsPaperRateManuallyEdited(false);
      setPaperRateInput(
        baseRate > 0 ? String(Math.round((baseRate + WIP_PAPER_FIXED_CONVERSION_ADDON) * 100) / 100) : ''
      );
    }
  };

  // Live Paper calculations (Cols H & J)
  const livePaperWeightKg = useMemo(() => {
    if (mode !== 'PAPER') return 0;
    return calculateWipSheetWeightKg(
      parseFloat(reelSizeInput) || 0,
      parseFloat(cutSizeInput) || 0,
      parseFloat(gsmInput) || 0,
      parseFloat(paperQtyNosInput) || 0
    );
  }, [mode, reelSizeInput, cutSizeInput, gsmInput, paperQtyNosInput]);

  const livePaperValue = useMemo(() => {
    if (mode !== 'PAPER') return 0;
    const rate = parseFloat(paperRateInput) || 0;
    return Math.round(livePaperWeightKg * rate);
  }, [mode, livePaperWeightKg, paperRateInput]);

  const liveBoxValue = useMemo(() => {
    if (mode !== 'BOX') return 0;
    const qty = parseFloat(boxQtyInput) || 0;
    const rate = parseFloat(boxRateInput) || 0;
    return Math.round(qty * rate);
  }, [mode, boxQtyInput, boxRateInput]);

  // If user edits GSM in PAPER mode and hasn't manually overridden rate, refresh spec rate + ₹5
  const handleGsmChange = (val: string) => {
    setGsmInput(val);
    const numGsm = parseFloat(val) || 0;
    if (!isPaperRateManuallyEdited && numGsm > 0) {
      const rSize = parseFloat(reelSizeInput) || 0;
      const newBase = lookupPaperSpecRate(numGsm, bfValue, paperTypeValue, reels, rSize);
      setBasePaperRate(newBase);
      if (newBase > 0) {
        setPaperRateInput(String(Math.round((newBase + WIP_PAPER_FIXED_CONVERSION_ADDON) * 100) / 100));
      }
    }
  };

  // Available months (strictly >= Dec 2026)
  const rawEntries = useMemo(() => {
    const list =
      mode === 'BOX' ? (wipPayload?.boxItems || []) : (wipPayload?.paperItems || []);
    return list.filter((e: any) => String(e.date || '') >= WIP_ACTIVE_CUTOFF_DATE);
  }, [wipPayload, mode]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    const curYm = getDefaultWipDate().slice(0, 7);
    if (curYm >= WIP_ACTIVE_CUTOFF_MONTH) set.add(curYm);
    set.add(WIP_ACTIVE_CUTOFF_MONTH);
    rawEntries.forEach((e: any) => {
      const ym = String(e.date || '').slice(0, 7);
      if (ym >= WIP_ACTIVE_CUTOFF_MONTH) set.add(ym);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [rawEntries]);

  const filteredRows = useMemo(() => {
    const q = itemSearchFilter.trim().toLowerCase();
    return rawEntries
      .filter((row: any) => {
        const d = String(row.date || '').slice(0, 10);
        if (dateMode === 'MONTH' && selectedMonth) {
          if (!d.startsWith(selectedMonth)) return false;
        } else if (dateMode === 'RANGE') {
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
        }
        if (q) {
          const match =
            String(row.itemName || '').toLowerCase().includes(q) ||
            String(row.customerName || '').toLowerCase().includes(q) ||
            String(row.finishType || '').toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [rawEntries, dateMode, selectedMonth, fromDate, toDate, itemSearchFilter]);

  const totals = useMemo(() => {
    if (mode === 'BOX') {
      let qty = 0;
      let val = 0;
      for (const r of filteredRows as WipBoxItemEntry[]) {
        qty += Number(r.qty) || 0;
        val += Number(r.value) || 0;
      }
      return { count: filteredRows.length, qty: Math.round(qty), weightKg: 0, value: Math.round(val) };
    }
    let qtyNos = 0;
    let weightKg = 0;
    let val = 0;
    for (const r of filteredRows as WipPaperSheetEntry[]) {
      qtyNos += Number(r.qtyNos) || 0;
      weightKg += Number(r.weightKg) || 0;
      val += Number(r.value) || 0;
    }
    return {
      count: filteredRows.length,
      qty: Math.round(qtyNos),
      weightKg: Math.round(weightKg * 100) / 100,
      value: Math.round(val),
    };
  }, [filteredRows, mode]);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryDate || entryDate < WIP_ACTIVE_CUTOFF_DATE) {
      alert('WIP entries sirf 01/12/2026 (December 2026) aur uske baad ki dates ke liye allowed hain.');
      return;
    }
    const cleanName = (itemNameInput || productQuery || '').trim();
    if (!cleanName) {
      alert('Kripya Active Master Data se Item Name select karein.');
      return;
    }

    const now = new Date().toISOString();
    const actor = user?.name || 'System';
    const current = wipPayload || { v: 1 as const, boxItems: [], paperItems: [], updatedAt: '', updatedBy: '' };

    try {
      setIsSaving(true);
      if (mode === 'BOX') {
        const qty = Math.max(0, parseFloat(boxQtyInput) || 0);
        const rate = Math.max(0, parseFloat(boxRateInput) || 0);
        if (qty <= 0) {
          alert('Kripya valid Qty darj karein.');
          return;
        }
        const entry: WipBoxItemEntry = {
          id: editingId || crypto.randomUUID(),
          date: entryDate,
          productId: selectedProduct?.id || '',
          itemName: cleanName,
          customerName: customerNameInput || selectedProduct?.customerName || '',
          qty,
          rate,
          value: Math.round(qty * rate),
          remarks: remarksInput.trim() || undefined,
          createdAt: editingId
            ? current.boxItems.find((x) => x.id === editingId)?.createdAt || now
            : now,
          updatedAt: now,
          updatedBy: actor,
        };
        const nextList = editingId
          ? current.boxItems.map((x) => (x.id === editingId ? entry : x))
          : [entry, ...current.boxItems];
        await persistWipPayload(
          { ...current, boxItems: nextList },
          editingId ? `Updated WIP Box entry: ${cleanName}` : `Added WIP Box entry: ${cleanName} (${qty})`,
          entry.id,
          actor
        );
      } else {
        const rSize = Math.max(0, parseFloat(reelSizeInput) || 0);
        const cSize = Math.max(0, parseFloat(cutSizeInput) || 0);
        const gsm = Math.max(0, parseFloat(gsmInput) || 0);
        const qtyNos = Math.max(0, parseFloat(paperQtyNosInput) || 0);
        const rate = Math.max(0, parseFloat(paperRateInput) || 0);
        if (rSize <= 0 || cSize <= 0 || gsm <= 0 || qtyNos <= 0) {
          alert('Kripya Reel Size, Cut Size, GSM aur Qty (Nos) sahi darj karein.');
          return;
        }
        const weightKg = calculateWipSheetWeightKg(rSize, cSize, gsm, qtyNos);
        const entry: WipPaperSheetEntry = {
          id: editingId || crypto.randomUUID(),
          date: entryDate,
          productId: selectedProduct?.id || '',
          itemName: cleanName,
          customerName: customerNameInput || selectedProduct?.customerName || '',
          reelSize: rSize,
          cutSize: cSize,
          gsm,
          bf: bfValue || undefined,
          paperType: paperTypeValue || undefined,
          finishType,
          qtyNos,
          weightKg,
          basePaperRate,
          rate,
          value: Math.round(weightKg * rate),
          remarks: remarksInput.trim() || undefined,
          createdAt: editingId
            ? current.paperItems.find((x) => x.id === editingId)?.createdAt || now
            : now,
          updatedAt: now,
          updatedBy: actor,
        };
        const nextList = editingId
          ? current.paperItems.map((x) => (x.id === editingId ? entry : x))
          : [entry, ...current.paperItems];
        await persistWipPayload(
          { ...current, paperItems: nextList },
          editingId ? `Updated WIP Paper entry: ${cleanName}` : `Added WIP Paper entry: ${cleanName} (${weightKg} Kg)`,
          entry.id,
          actor
        );
      }

      await queryClient.invalidateQueries({ queryKey: ['wipInventory'] });
      resetForm(true);
    } catch (err: any) {
      alert(err?.message || 'Failed to save WIP entry');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditRow = (row: any) => {
    setEditingId(row.id);
    setEntryDate(row.date || getDefaultWipDate());
    const matchedProd = (activeProducts || []).find(
      (p: any) => p.id === row.productId || String(p.itemName || '').toLowerCase() === String(row.itemName || '').toLowerCase()
    ) || null;
    setSelectedProduct(matchedProd);
    setItemNameInput(row.itemName || '');
    setCustomerNameInput(row.customerName || '');
    setProductQuery(row.itemName || '');
    setRemarksInput(row.remarks || '');

    if (mode === 'BOX') {
      setBoxQtyInput(String(row.qty ?? ''));
      setBoxRateInput(String(row.rate ?? ''));
    } else {
      setReelSizeInput(String(row.reelSize ?? ''));
      setCutSizeInput(String(row.cutSize ?? ''));
      setGsmInput(String(row.gsm ?? ''));
      setBfValue(row.bf || '');
      setPaperTypeValue(row.paperType || '');
      setFinishType(row.finishType === 'Printed' ? 'Printed' : 'Plain');
      setPaperQtyNosInput(String(row.qtyNos ?? ''));
      setBasePaperRate(Number(row.basePaperRate || 0));
      setPaperRateInput(String(row.rate ?? ''));
      setIsPaperRateManuallyEdited(true);
    }
  };

  const handleDeleteRow = async (row: any) => {
    if (!window.confirm(`Delete WIP entry for "${row.itemName}"?`)) return;
    const current = wipPayload || { v: 1 as const, boxItems: [], paperItems: [], updatedAt: '', updatedBy: '' };
    const actor = user?.name || 'System';
    try {
      setIsSaving(true);
      if (mode === 'BOX') {
        await persistWipPayload(
          { ...current, boxItems: current.boxItems.filter((x) => x.id !== row.id) },
          `Deleted WIP Box entry: ${row.itemName}`,
          row.id,
          actor
        );
      } else {
        await persistWipPayload(
          { ...current, paperItems: current.paperItems.filter((x) => x.id !== row.id) },
          `Deleted WIP Paper entry: ${row.itemName}`,
          row.id,
          actor
        );
      }
      if (editingId === row.id) resetForm(true);
      await queryClient.invalidateQueries({ queryKey: ['wipInventory'] });
    } catch (err: any) {
      alert(err?.message || 'Failed to delete WIP entry');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportWip = () => {
    if (filteredRows.length === 0) {
      alert('Export ke liye koi entry nahi hai.');
      return;
    }
    if (mode === 'BOX') {
      const rows = (filteredRows as WipBoxItemEntry[]).map((r, i) => ({
        'S. No.': i + 1,
        'Date': formatDateShort(r.date),
        'Item Name': r.itemName,
        'Customer': r.customerName,
        'Qty (Nos)': r.qty,
        'Rate (₹)': r.rate,
        'Value (₹)': r.value,
      }));
      exportToExcel(rows, `WIP_Inventory_Boxes_${getDefaultWipDate()}`);
    } else {
      const rows = (filteredRows as WipPaperSheetEntry[]).map((r, i) => ({
        'S. No.': i + 1,
        'Date': formatDateShort(r.date),
        'Item Name': r.itemName,
        'Reel Size': r.reelSize,
        'Cut Size': r.cutSize,
        'GSM': r.gsm,
        'Plain/Printed': r.finishType,
        'Qty (Nos)': r.qtyNos,
        'Weight (Kgs)': r.weightKg,
        'Rate (₹/Kg)': r.rate,
        'Value (₹)': r.value,
      }));
      exportToExcel(rows, `WIP_Paper_Sheet_${getDefaultWipDate()}`);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Top Filters + Highlighted Total Valuation Card */}
      <div className="p-3.5 bg-secondary/20 border-b border-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          {/* Item Name Filter */}
          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <input
              type="text"
              value={itemSearchFilter}
              onChange={(e) => setItemSearchFilter(e.target.value)}
              placeholder="Filter by Item Name..."
              className="w-full pl-8 pr-6 py-1.5 text-xs bg-background border border-input rounded-lg font-medium focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {itemSearchFilter && (
              <button
                type="button"
                onClick={() => setItemSearchFilter('')}
                className="absolute right-2 top-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          {/* Date Mode Pills: All (Dec 2026+) | Month Wise | Date Range */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-background border border-border text-xs">
            {(['ALL', 'MONTH', 'RANGE'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setDateMode(m);
                  if (m === 'MONTH' && !selectedMonth && availableMonths.length > 0) {
                    setSelectedMonth(availableMonths[0]);
                  }
                }}
                className={cn(
                  'px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer',
                  dateMode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {m === 'ALL' ? 'All (Dec 2026+)' : m === 'MONTH' ? 'Month Wise' : 'Date Range'}
              </button>
            ))}
          </div>

          {dateMode === 'MONTH' && (
            <div className="inline-flex items-center gap-1.5 bg-background border border-input rounded-lg px-2.5 py-1 text-xs">
              <Calendar className="w-3.5 h-3.5 text-primary" />
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent font-bold text-foreground focus:outline-none cursor-pointer"
              >
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthLabel(ym)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {dateMode === 'RANGE' && (
            <div className="inline-flex items-center gap-1.5 bg-background border border-input rounded-lg px-2 py-1 text-xs">
              <span className="text-muted-foreground font-bold">From</span>
              <input
                type="date"
                min={WIP_ACTIVE_CUTOFF_DATE}
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="bg-transparent font-semibold text-foreground focus:outline-none"
              />
              <span className="text-muted-foreground font-bold">To</span>
              <input
                type="date"
                min={WIP_ACTIVE_CUTOFF_DATE}
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="bg-transparent font-semibold text-foreground focus:outline-none"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handleExportWip}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border border-border bg-background hover:bg-muted text-foreground cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>

        {/* Highlighted Totals Pill */}
        <div className="flex flex-wrap items-center gap-2.5">
          {mode === 'PAPER' && (
            <div className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-xs font-bold">
              Weight: <span className="font-black text-sm">{totals.weightKg.toLocaleString('en-IN')} Kg</span>
            </div>
          )}
          <div className="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs font-bold">
            {mode === 'BOX' ? 'Qty' : 'Sheets'}: <span className="font-black text-sm">{totals.qty.toLocaleString('en-IN')} Nos</span>
          </div>
          <div className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white shadow-sm flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wider font-bold text-emerald-100">
              {mode === 'BOX' ? 'Total WIP Value' : 'Total Paper WIP Value'}
            </span>
            <span className="text-base font-black">₹{totals.value.toLocaleString('en-IN')}</span>
          </div>
        </div>
      </div>

      {/* Add / Edit Entry Form */}
      <form
        onSubmit={handleSaveEntry}
        className={cn(
          'p-3 border-b border-border shrink-0 space-y-2',
          editingId ? 'bg-amber-50/70 dark:bg-amber-950/20' : 'bg-card'
        )}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-black text-foreground">
            {mode === 'BOX' ? (
              <Package className="w-4 h-4 text-emerald-600" />
            ) : (
              <Layers className="w-4 h-4 text-indigo-600" />
            )}
            <span>
              {editingId
                ? `Editing Entry (${itemNameInput})`
                : mode === 'BOX'
                ? 'Add WIP Box / Semi-Finished Item (Auto-synced to P&L from Dec 2026+)'
                : 'Add WIP Paper / Sheet (Layer 1 GSM Auto • Base Rate + ₹5/Kg Fixed • Auto Weight)'}
            </span>
          </div>
          <span className="text-[11px] font-semibold text-muted-foreground">
            Source: Active Master Data ({activeProducts.length} items) • Min Date: 01/12/2026
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-2 text-xs">
          {/* Date */}
          <div>
            <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Date</label>
            <input
              type="date"
              min={WIP_ACTIVE_CUTOFF_DATE}
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="px-2 py-1.5 rounded-lg border border-input bg-background font-bold text-xs"
            />
          </div>

          {/* Auto-search Active Master Data Item Picker */}
          <div className="relative flex-1 min-w-[230px]" ref={dropdownRef}>
            <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">
              Item Name (Type digits/letters to search Active Master Data)
            </label>
            <input
              type="text"
              value={productQuery}
              onFocus={() => setShowDropdown(true)}
              onChange={(e) => {
                setProductQuery(e.target.value);
                setItemNameInput(e.target.value);
                setSelectedProduct(null);
                setShowDropdown(true);
              }}
              placeholder="Type item name or code (e.g. 01U51, TAKUMI, MARWAHA)..."
              className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background font-bold text-xs focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {showDropdown && (
              <div className="absolute left-0 right-0 top-full mt-1 max-h-64 overflow-y-auto bg-card border border-border rounded-xl shadow-2xl z-50 divide-y divide-border/60">
                {matchingProducts.length === 0 ? (
                  <div className="p-3 text-xs text-muted-foreground text-center">
                    Active Master Data me koi matching item nahi mila.
                  </div>
                ) : (
                  matchingProducts.map((p: any) => {
                    const topL = Array.isArray(p.layers) && p.layers.length > 0 ? p.layers[0] : null;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProduct(p)}
                        className="w-full text-left px-3 py-2 hover:bg-primary/10 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-foreground truncate">{p.itemName}</div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {p.customerName}
                            {p.reelSize && p.cutSize ? ` • ${p.reelSize}" × ${p.cutSize}"` : ''}
                            {topL?.gsm ? ` • L1: ${topL.gsm} GSM ${topL.bf ? `${topL.bf} BF` : ''} ${topL.paperType || ''}` : ''}
                          </div>
                        </div>
                        {mode === 'BOX' && (
                          <span className="text-[11px] font-black text-emerald-700 shrink-0">
                            ₹{lookupActiveBoxItemRate(p, finishGoods).toFixed(2)}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {mode === 'BOX' ? (
            <>
              <div className="w-28">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Qty (Nos)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={boxQtyInput}
                  onChange={(e) => setBoxQtyInput(e.target.value)}
                  onWheel={preventWheel}
                  placeholder="0"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background font-black text-right"
                />
              </div>
              <div className="w-28">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Rate (₹ Auto)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={boxRateInput}
                  onChange={(e) => setBoxRateInput(e.target.value)}
                  onWheel={preventWheel}
                  placeholder="0.00"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background font-bold text-right"
                />
              </div>
              <div className="w-32 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-right">
                <span className="block text-[9px] font-bold uppercase text-emerald-700">Value (Qty × Rate)</span>
                <span className="text-sm font-black text-emerald-900">₹{liveBoxValue.toLocaleString('en-IN')}</span>
              </div>
            </>
          ) : (
            <>
              <div className="w-20">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Reel (C)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={reelSizeInput}
                  onChange={(e) => setReelSizeInput(e.target.value)}
                  onWheel={preventWheel}
                  placeholder='"'
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background font-bold text-right"
                />
              </div>
              <div className="w-20">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Cut (D)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={cutSizeInput}
                  onChange={(e) => setCutSizeInput(e.target.value)}
                  onWheel={preventWheel}
                  placeholder='"'
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background font-bold text-right"
                />
              </div>
              <div className="w-20">
                <label
                  className="block text-[10px] font-bold text-indigo-700 uppercase mb-0.5"
                  title="Default auto from Layer 1; editable"
                >
                  GSM (E)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={gsmInput}
                  onChange={(e) => handleGsmChange(e.target.value)}
                  onWheel={preventWheel}
                  placeholder="GSM"
                  className="w-full px-2 py-1.5 rounded-lg border-2 border-indigo-300 bg-background font-black text-right text-indigo-900"
                />
              </div>
              <div className="w-24">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Plain/Printed (F)</label>
                <select
                  value={finishType}
                  onChange={(e) => setFinishType(e.target.value as 'Plain' | 'Printed')}
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background font-bold"
                >
                  <option value="Plain">Plain</option>
                  <option value="Printed">Printed</option>
                </select>
              </div>
              <div className="w-24">
                <label className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Qty Nos (G)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={paperQtyNosInput}
                  onChange={(e) => setPaperQtyNosInput(e.target.value)}
                  onWheel={preventWheel}
                  placeholder="Sheets"
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background font-black text-right"
                />
              </div>
              <div
                className="w-28 px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-right"
                title="(C × D × E) / 3100 / 500 × G"
              >
                <span className="block text-[9px] font-bold uppercase text-blue-700">Wt Kgs (H)</span>
                <span className="text-xs font-black text-blue-950">{livePaperWeightKg.toLocaleString('en-IN')} Kg</span>
              </div>
              <div className="w-28">
                <label
                  className="block text-[10px] font-bold text-muted-foreground uppercase mb-0.5"
                  title={basePaperRate > 0 ? `Paper ₹${basePaperRate} + ₹5 Fixed` : 'Base rate + ₹5/Kg'}
                >
                  Rate (I: +₹5)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={paperRateInput}
                  onChange={(e) => {
                    setPaperRateInput(e.target.value);
                    setIsPaperRateManuallyEdited(true);
                  }}
                  onWheel={preventWheel}
                  placeholder={basePaperRate === 0 ? 'Enter rate' : '₹/Kg'}
                  className="w-full px-2 py-1.5 rounded-lg border border-input bg-background font-bold text-right"
                />
              </div>
              <div className="w-28 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-right">
                <span className="block text-[9px] font-bold uppercase text-emerald-700">Value (J)</span>
                <span className="text-xs font-black text-emerald-900">₹{livePaperValue.toLocaleString('en-IN')}</span>
              </div>
            </>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={isSaving}
              className="px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : editingId ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>{editingId ? 'Update' : 'Add'}</span>
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => resetForm(true)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            )}
          </div>
        </div>
      </form>

      {/* Saved Entries Table */}
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="p-8 text-center text-muted-foreground text-sm">Loading WIP records...</div>
        ) : mode === 'BOX' ? (
          <table className="w-full text-xs text-left">
            <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] border-b border-border sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 w-14 text-center">S. No.</th>
                <th className="px-4 py-2.5 w-28">Date</th>
                <th className="px-4 py-2.5">Item Name (Active Master Data)</th>
                <th className="px-4 py-2.5 text-right w-28">Qty (Nos)</th>
                <th className="px-4 py-2.5 text-right w-28">Rate (₹)</th>
                <th className="px-4 py-2.5 text-right w-32">Value (₹)</th>
                <th className="px-4 py-2.5 text-center w-24">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    Koi WIP Inventory entry nahi mili (Dec 2026+ ke liye upar se add karein).
                  </td>
                </tr>
              ) : (
                (filteredRows as WipBoxItemEntry[]).map((row, idx) => (
                  <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-2 text-center font-bold text-muted-foreground">{idx + 1}</td>
                    <td className="px-4 py-2 font-medium whitespace-nowrap">{formatDateShort(row.date)}</td>
                    <td className="px-4 py-2">
                      <div className="font-bold text-foreground">{row.itemName}</div>
                      {row.customerName && (
                        <div className="text-[10px] text-muted-foreground">{row.customerName}</div>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-black">{Number(row.qty || 0).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-2 text-right font-semibold">₹{Number(row.rate || 0).toFixed(2)}</td>
                    <td className="px-4 py-2 text-right font-black text-emerald-700">
                      ₹{Number(row.value || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleEditRow(row)}
                          className="p-1 rounded hover:bg-muted text-blue-600 cursor-pointer"
                          title="Edit"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row)}
                          className="p-1 rounded hover:bg-muted text-red-600 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="bg-secondary/60 text-muted-foreground uppercase font-bold text-[10px] border-b border-border sticky top-0 z-10 whitespace-nowrap">
              <tr>
                <th className="px-3 py-2.5 text-center w-12">A. S.No</th>
                <th className="px-3 py-2.5 w-24">Date</th>
                <th className="px-3 py-2.5">B. Item Name</th>
                <th className="px-3 py-2.5 text-right">C. Reel</th>
                <th className="px-3 py-2.5 text-right">D. Cut</th>
                <th className="px-3 py-2.5 text-right">E. GSM (L1)</th>
                <th className="px-3 py-2.5 text-center">F. Type</th>
                <th className="px-3 py-2.5 text-right">G. Qty (Nos)</th>
                <th className="px-3 py-2.5 text-right">H. Weight (Kg)</th>
                <th className="px-3 py-2.5 text-right">I. Rate (+₹5)</th>
                <th className="px-3 py-2.5 text-right">J. Value (₹)</th>
                <th className="px-3 py-2.5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-muted-foreground">
                    Koi WIP Paper / Sheet entry nahi mili (Dec 2026+ ke liye upar se add karein).
                  </td>
                </tr>
              ) : (
                (filteredRows as WipPaperSheetEntry[]).map((row, idx) => (
                  <tr key={row.id} className="hover:bg-muted/30 transition-colors whitespace-nowrap">
                    <td className="px-3 py-2 text-center font-bold text-muted-foreground">{idx + 1}</td>
                    <td className="px-3 py-2 font-medium">{formatDateShort(row.date)}</td>
                    <td className="px-3 py-2 max-w-[230px]">
                      <div className="font-bold text-foreground truncate" title={row.itemName}>{row.itemName}</div>
                      {row.customerName && (
                        <div className="text-[10px] text-muted-foreground truncate">{row.customerName}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{row.reelSize}&quot;</td>
                    <td className="px-3 py-2 text-right font-semibold">{row.cutSize}&quot;</td>
                    <td className="px-3 py-2 text-right font-black text-indigo-700">{row.gsm}</td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                          row.finishType === 'Printed'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        )}
                      >
                        {row.finishType}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-bold">{Number(row.qtyNos || 0).toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2 text-right font-black text-blue-700">
                      {Number(row.weightKg || 0).toLocaleString('en-IN')} Kg
                    </td>
                    <td
                      className="px-3 py-2 text-right font-semibold"
                      title={row.basePaperRate > 0 ? `Base ₹${row.basePaperRate} + ₹5 Fixed` : 'Manual Rate'}
                    >
                      ₹{Number(row.rate || 0).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right font-black text-emerald-700">
                      ₹{Number(row.value || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleEditRow(row)}
                          className="p-1 rounded hover:bg-muted text-blue-600 cursor-pointer"
                          title="Edit"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row)}
                          className="p-1 rounded hover:bg-muted text-red-600 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
