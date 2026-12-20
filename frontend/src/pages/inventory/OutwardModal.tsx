import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpFromLine, X, CircleDashed, Search, FilterX, Sparkles } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { executeOutwardTransaction } from '../../lib/supabase/reelService';
import type { OutwardPayload } from '../../lib/supabase/reelService';
import { getAllJobCards, parseJobCardSerial } from '../../lib/supabase/jobCardService';
import {
  HDPE_ROLL_LENGTH_MTR,
  hdpeKgToMtr,
  hdpeMtrToKg,
  hdpeRollWeightKg,
} from '../../lib/corrugationUtils';

const isHdpeReel = (r: any) => String(r?.paperType || '').toUpperCase().trim() === 'HDPE';
const getReelUnit = (r: any): 'Mtr' | 'Kg' => (isHdpeReel(r) ? 'Mtr' : 'Kg');

interface SelectedReelEntry {
  remainingWeight: number | '';
  hdpeMode: 'KG_ROLLS' | 'DIRECT_MTR';
  fullRollsConsumed: number | '';
  openRollFinished: boolean;
  partLeftoverKg: number | '';
  jobCardId?: string;
  autoMatchedJobCardId?: string;
  selectedAt: number;
}

function computeHdpeOutward(reel: any, entry: SelectedReelEntry) {
  const bal = Math.round((Number(reel?.currentBalance) || 0) * 100) / 100;
  const reelSize = Number(reel?.reelSize) || 0;

  if (entry.hdpeMode === 'DIRECT_MTR') {
    const hasInput = entry.remainingWeight !== '';
    const newRemainingMtr = hasInput ? Math.round(Number(entry.remainingWeight) * 100) / 100 : bal;
    const consumedMtr = hasInput ? Math.round((bal - newRemainingMtr) * 100) / 100 : 0;
    let error: string | null = null;
    if (hasInput && newRemainingMtr < 0) error = 'Remaining Mtr cannot be negative.';
    else if (hasInput && newRemainingMtr > bal) error = `Remaining Mtr cannot exceed ${bal} Mtr.`;
    return {
      hasInput,
      consumedMtr,
      newRemainingMtr,
      partLeftoverMtr: 0,
      hasOpenRoll: false,
      openRollRemainder: 0,
      fullRollsCount: Math.floor((bal + 0.001) / HDPE_ROLL_LENGTH_MTR),
      activeRollStartingMtr: bal,
      error,
    };
  }

  const openRollRemainder = Math.round((bal % HDPE_ROLL_LENGTH_MTR) * 100) / 100;
  const hasOpenRoll = openRollRemainder > 0.01;
  const fullRollsCount = Math.floor((bal + 0.001) / HDPE_ROLL_LENGTH_MTR);
  const fullRollsUsed = entry.fullRollsConsumed === '' ? 0 : Number(entry.fullRollsConsumed) || 0;
  const openConsumedMtr = hasOpenRoll && entry.openRollFinished ? openRollRemainder : 0;
  const remainingAfterFullAndOpen = Math.round((bal - openConsumedMtr - fullRollsUsed * HDPE_ROLL_LENGTH_MTR) * 100) / 100;
  const activeRollStartingMtr = hasOpenRoll && !entry.openRollFinished
    ? openRollRemainder
    : Math.min(HDPE_ROLL_LENGTH_MTR, Math.max(0, remainingAfterFullAndOpen));

  const hasKgInput = entry.partLeftoverKg !== '';
  const partKg = hasKgInput ? Number(entry.partLeftoverKg) : 0;
  const partLeftoverMtr = hasKgInput && reelSize > 0 ? hdpeKgToMtr(partKg, reelSize) : 0;
  const partConsumedMtr = hasKgInput ? Math.round((activeRollStartingMtr - partLeftoverMtr) * 100) / 100 : 0;
  const consumedMtr = Math.round((openConsumedMtr + fullRollsUsed * HDPE_ROLL_LENGTH_MTR + partConsumedMtr) * 100) / 100;
  const newRemainingMtr = Math.round((bal - consumedMtr) * 100) / 100;
  const hasInput = hasKgInput || fullRollsUsed > 0 || (hasOpenRoll && entry.openRollFinished);

  let error: string | null = null;
  if (reelSize <= 0 && hasKgInput) {
    error = 'Reel size is missing; switch to Direct Mtr mode.';
  } else if (fullRollsUsed < 0 || partKg < 0) {
    error = 'Values cannot be negative.';
  } else if (hasKgInput && partLeftoverMtr > activeRollStartingMtr + 0.01) {
    error =
      hasOpenRoll && !entry.openRollFinished
        ? `${partKg} Kg (${partLeftoverMtr} Mtr) > open roll (${openRollRemainder} Mtr). Tick "Open roll finished" if a new 250 Mtr roll was opened.`
        : `${partKg} Kg (${partLeftoverMtr} Mtr) exceeds 1 roll (${activeRollStartingMtr} Mtr).`;
  } else if (consumedMtr > bal + 0.01 || newRemainingMtr < -0.01) {
    error = `Total OUT (${consumedMtr} Mtr) exceeds stock balance (${bal} Mtr).`;
  }

  return {
    hasInput,
    consumedMtr: Math.max(0, consumedMtr),
    newRemainingMtr: Math.max(0, newRemainingMtr),
    partLeftoverMtr,
    hasOpenRoll,
    openRollRemainder,
    fullRollsCount,
    activeRollStartingMtr,
    error,
  };
}

interface OutwardModalProps {
  reels: any[];
  jobCards?: any[];
  onClose: () => void;
  onSuccess: () => void;
}

function findMatchingActiveJCsForReel(reel: any, jobCards: any[]): any[] {
  if (!reel || !Array.isArray(jobCards)) return [];
  const rId = reel.id || reel.firestore_document_id;
  const rNo = String(reel.reelNumber || '').trim().toUpperCase();

  return jobCards.filter((jc: any) => {
    if (jc.isArchived || jc.deletedAt) return false;
    const st = String(jc.status || '').toUpperCase();
    if (st !== 'PENDING' && st !== 'PENDING APPROVAL' && st !== 'IN_PROCESS') return false;

    const layers = jc.productSnapshot?.layers;
    if (!Array.isArray(layers)) return false;

    return layers.some((layer: any) => {
      if (Array.isArray(layer?.allocatedReels)) {
        return layer.allocatedReels.some((a: any) => {
          const matchId = rId && a?.reelId === rId;
          const matchNo = rNo && String(a?.reelNumber || '').trim().toUpperCase() === rNo;
          return (matchId || matchNo) && (Number(a?.allocatedWeight) || 0) > 0;
        });
      }
      const legW = Number(layer?.allocatedReelWeight) || 0;
      if (legW <= 0) return false;
      return (
        (rId && layer?.allocatedReelId === rId) ||
        (rNo && String(layer?.allocatedReelNumber || '').trim().toUpperCase() === rNo)
      );
    });
  });
}

export default function OutwardModal({ reels, jobCards: propJobCards, onClose, onSuccess }: OutwardModalProps) {
  const { user } = useAuth();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { data: fetchedJobCards = [] } = useQuery({
    queryKey: ['jobcards'],
    queryFn: () => getAllJobCards(),
    enabled: !propJobCards,
    staleTime: 60000,
  });

  const allJobCards = propJobCards ?? fetchedJobCards;
  const [bulkJobCardId, setBulkJobCardId] = useState<string>('');
  
  // Filtering States
  const [search, setSearch] = useState('');
  const [filterReelSize, setFilterReelSize] = useState('');
  const [filterPaperType, setFilterPaperType] = useState('');
  const [filterBF, setFilterBF] = useState('');
  const [filterGSM, setFilterGSM] = useState('');
  
  // Date State
  const [outwardDate, setOutwardDate] = useState('');

  // Selection & Input State
  const [selected, setSelected] = useState<Record<string, SelectedReelEntry>>({});

  // Filter out empty balances
  const availableReels = useMemo(() => reels.filter(r => (Number(r.currentBalance) || 0) > 0), [reels]);

  // Derived filtered available reels
  const filteredReels = useMemo(() => {
    return availableReels.filter(r => {
      // General Search
      const searchMatch = (r.reelNumber?.toLowerCase() || '').includes(search.toLowerCase());
      
      // Smart Filters
      const matchReelSize = filterReelSize ? String(r.reelSize) === filterReelSize : true;
      const matchPaperType = filterPaperType ? r.paperType === filterPaperType : true;
      const matchBF = filterBF ? String(r.bf) === filterBF : true;
      const matchGSM = filterGSM ? String(r.gsm) === filterGSM : true;

      return searchMatch && matchReelSize && matchPaperType && matchBF && matchGSM;
    }).sort((a, b) => Number(a.currentBalance) - Number(b.currentBalance));
  }, [availableReels, search, filterReelSize, filterPaperType, filterBF, filterGSM]);

  // Unique values for filter dropdowns (based on available reels)
  const uniqueReelSizes = Array.from(new Set(availableReels.map(p => p.reelSize))).filter(Boolean).sort((a,b)=>Number(a)-Number(b));
  const uniquePaperTypes = Array.from(new Set(availableReels.map(p => p.paperType))).filter(Boolean);
  const uniqueBFs = Array.from(new Set(availableReels.map(p => p.bf))).filter(Boolean);
  const uniqueGSMs = Array.from(new Set(availableReels.map(p => p.gsm))).filter(Boolean).sort((a,b)=>Number(a)-Number(b));

  // Optional selectable Job Cards (active first, then recent completed within 30 days)
  const selectableJobCards = useMemo(() => {
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    return (allJobCards || [])
      .filter((jc: any) => {
        if (jc.isArchived || jc.deletedAt) return false;
        const st = String(jc.status || '').toUpperCase();
        if (st === 'CANCELLED' || st === 'DELETED') return false;
        if (st === 'COMPLETED') {
          const ts = new Date(jc.completedAt || jc.updatedAt || jc.createdAt || 0).getTime();
          return !Number.isNaN(ts) && ts >= cutoffMs;
        }
        return true;
      })
      .sort((a: any, b: any) => {
        const aActive = String(a.status || '').toUpperCase() === 'COMPLETED' ? 1 : 0;
        const bActive = String(b.status || '').toUpperCase() === 'COMPLETED' ? 1 : 0;
        if (aActive !== bActive) return aActive - bActive;
        return parseJobCardSerial(b.jobCardNo) - parseJobCardSerial(a.jobCardNo);
      });
  }, [allJobCards]);

  const handleToggleSelect = (reelId: string) => {
    const reelObj = availableReels.find(r => r.id === reelId);
    setSelected(prev => {
      const next = { ...prev };
      if (next[reelId]) {
        delete next[reelId]; // deselect
      } else {
        let initialJcId = bulkJobCardId || '';
        let autoMatchedId: string | undefined = undefined;
        if (!initialJcId && reelObj) {
          const matchedJcs = findMatchingActiveJCsForReel(reelObj, selectableJobCards);
          if (matchedJcs.length === 1 && matchedJcs[0].id) {
            initialJcId = matchedJcs[0].id;
            autoMatchedId = matchedJcs[0].id;
          }
        }
        next[reelId] = {
          remainingWeight: '',
          hdpeMode: 'KG_ROLLS',
          fullRollsConsumed: '',
          openRollFinished: false,
          partLeftoverKg: '',
          jobCardId: initialJcId,
          autoMatchedJobCardId: autoMatchedId,
          selectedAt: Date.now(),
        };
      }
      return next;
    });
  };

  const handleApplyBulkJobCard = (jcId: string) => {
    setBulkJobCardId(jcId);
    setSelected(prev => {
      const next: Record<string, SelectedReelEntry> = {};
      for (const [rId, entry] of Object.entries(prev)) {
        next[rId] = {
          ...entry,
          jobCardId: jcId,
          autoMatchedJobCardId: jcId ? undefined : entry.autoMatchedJobCardId,
        };
      }
      return next;
    });
  };

  const updateSelectedEntry = (reelId: string, patch: Partial<SelectedReelEntry>) => {
    setSelected(prev => {
      const existing = prev[reelId] || {
        remainingWeight: '',
        hdpeMode: 'KG_ROLLS' as const,
        fullRollsConsumed: '',
        openRollFinished: false,
        partLeftoverKg: '',
        selectedAt: Date.now(),
      };
      return {
        ...prev,
        [reelId]: { ...existing, ...patch },
      };
    });
  };

  const handleRemainingChange = (reelId: string, val: string) => {
    updateSelectedEntry(reelId, { remainingWeight: val === '' ? '' : Number(val) });
  };

  const selectedReelsList = availableReels
    .filter(r => selected[r.id])
    .sort((a, b) => selected[b.id].selectedAt - selected[a.id].selectedAt);

  const onSubmit = async () => {
    if (selectedReelsList.length === 0) return;

    if (!outwardDate) {
      alert("Please select an Outward Date");
      return;
    }

    // Validate
    const payloads: OutwardPayload[] = [];
    for (const reel of selectedReelsList) {
      const isHdpe = isHdpeReel(reel);
      const entry = selected[reel.id];

      if (isHdpe) {
        const calc = computeHdpeOutward(reel, entry);
        if (!calc.hasInput) {
          alert(`Please enter leftover Kg / full rolls (or Direct Mtr) for HDPE reel ${reel.reelNumber}`);
          return;
        }
        if (calc.error) {
          alert(`${reel.reelNumber}: ${calc.error}`);
          return;
        }
        if (calc.consumedMtr <= 0) {
          alert(`Reel ${reel.reelNumber} has no consumed Mtr to issue.`);
          return;
        }
        payloads.push({
          reelId: reel.id,
          reelNumber: reel.reelNumber,
          consumedWeight: calc.consumedMtr,
          jobCardId: entry.jobCardId || undefined,
          outwardDate,
        });
        continue;
      }

      const input = entry.remainingWeight;
      if (input === '' || input < 0) {
        alert(`Please enter a valid remaining weight for reel ${reel.reelNumber}`);
        return;
      }
      if (input > reel.currentBalance) {
        alert(`Remaining weight for ${reel.reelNumber} cannot exceed its current balance (${reel.currentBalance} Kg)`);
        return;
      }

      const consumed = Math.round((Number(reel.currentBalance) - Number(input)) * 100) / 100;
      if (consumed <= 0) {
        alert(`Reel ${reel.reelNumber} has no consumed amount (Remaining = Current Balance).`);
        return;
      }

      payloads.push({
        reelId: reel.id,
        reelNumber: reel.reelNumber,
        consumedWeight: consumed,
        jobCardId: entry.jobCardId || undefined,
        outwardDate
      });
    }

    setIsSubmitting(true);
    try {
      await executeOutwardTransaction(payloads, user?.name);
      onSuccess();
    } catch (err: any) {
      alert(err.message || 'Failed to execute outward transaction');
    } finally {
      setIsSubmitting(false);
    }
  };

  const inputCls = "w-full text-sm rounded-md border border-input px-3 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-ring";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-6xl rounded-xl shadow-2xl flex flex-col max-h-[95vh] min-h-[500px]">
        
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border shrink-0">
          <div>
            <h2 className="text-xl font-bold text-foreground flex items-center">
              <ArrowUpFromLine className="w-5 h-5 mr-2 text-red-500" />
              Reel Outward (Issue to Production)
            </h2>
            <p className="text-xs text-muted-foreground mt-1">Search and select reels to issue. Support for partial consumption.</p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors p-2">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          
          {/* Left Column: Filter & Select */}
          <div className="w-3/5 border-r border-border flex flex-col bg-secondary/10">
            {/* Filters */}
            <div className="p-4 border-b border-border space-y-3 shrink-0">
              <div className="flex gap-4">
                <div className="w-1/3 space-y-1">
                  <label className="text-xs font-semibold text-muted-foreground">Outward Date</label>
                  <input 
                    type="date" 
                    value={outwardDate} 
                    onChange={e => setOutwardDate(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div className="flex-1 space-y-1 relative">
                  <label className="text-xs font-semibold text-muted-foreground opacity-0">Search</label>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <input 
                      type="text" 
                      value={search} onChange={e => setSearch(e.target.value)}
                      placeholder="Search by Reel No..." 
                      className={inputCls + " pl-9"}
                    />
                  </div>
                </div>
              </div>
              <div className="flex gap-2 flex-wrap">
                <select className={inputCls + " w-32 py-1.5"} value={filterReelSize} onChange={e => setFilterReelSize(e.target.value)}>
                  <option value="">Reel Size</option>
                  {uniqueReelSizes.map(v => <option key={v} value={v}>{v}"</option>)}
                </select>
                <select className={inputCls + " w-32 py-1.5"} value={filterPaperType} onChange={e => setFilterPaperType(e.target.value)}>
                  <option value="">Paper Type</option>
                  {uniquePaperTypes.map(v => <option key={v as string} value={v as string}>{v}</option>)}
                </select>
                <select className={inputCls + " w-24 py-1.5"} value={filterBF} onChange={e => setFilterBF(e.target.value)}>
                  <option value="">BF</option>
                  {uniqueBFs.map(v => <option key={v as string} value={v as string}>{v}</option>)}
                </select>
                <select className={inputCls + " w-24 py-1.5"} value={filterGSM} onChange={e => setFilterGSM(e.target.value)}>
                  <option value="">GSM</option>
                  {uniqueGSMs.map(v => <option key={v as string} value={v as string}>{v}</option>)}
                </select>
                {(filterReelSize || filterPaperType || filterBF || filterGSM) && (
                  <button onClick={() => { setFilterReelSize(''); setFilterPaperType(''); setFilterBF(''); setFilterGSM(''); }}
                    className="flex items-center text-xs text-destructive hover:bg-destructive/10 px-2 rounded">
                    <FilterX className="w-3.5 h-3.5 mr-1" /> Clear
                  </button>
                )}
              </div>
            </div>

            {/* Reel Table */}
            <div className="flex-1 overflow-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 font-medium w-12 text-center">Sel</th>
                    <th className="px-4 py-3 font-medium">Reel No</th>
                    <th className="px-4 py-3 font-medium">Specs</th>
                    <th className="px-4 py-3 font-medium text-right text-green-600">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredReels.map(r => {
                    const isSelected = !!selected[r.id];
                    const isHdpe = isHdpeReel(r);
                    const unit = getReelUnit(r);
                    return (
                      <tr key={r.id} className={`hover:bg-muted/50 transition-colors cursor-pointer ${isSelected ? 'bg-primary/5' : ''}`} onClick={() => handleToggleSelect(r.id)}>
                        <td className="px-4 py-3 text-center">
                          <input type="checkbox" checked={isSelected} readOnly className="w-4 h-4 rounded border-border text-primary focus:ring-primary" />
                        </td>
                        <td className="px-4 py-3 font-bold text-foreground">{r.reelNumber}</td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {isHdpe
                            ? `${r.paperType} | ${r.reelSize}" | ${r.gsm || 90} GSM (Mtr)`
                            : `${r.paperType} | ${r.reelSize}" | ${r.bf} BF | ${r.gsm} GSM`}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-green-600">
                          {Math.round(Number(r.currentBalance) * 10) / 10} {unit}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredReels.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-muted-foreground">No reels found matching filters.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right Column: Selected & Consumption */}
          <div className="w-2/5 flex flex-col bg-card relative">
            <div className="p-4 border-b border-border bg-secondary/30 shrink-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-foreground">Selected for Issue ({selectedReelsList.length})</h3>
                <span className="text-[10px] text-muted-foreground font-medium">
                  Job Card tag optional (skip allowed)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={bulkJobCardId}
                  onChange={(e) => handleApplyBulkJobCard(e.target.value)}
                  className="w-full text-xs rounded-md border border-input px-2.5 py-1.5 bg-background font-medium focus:outline-none focus:ring-1 focus:ring-ring"
                  title="Optional: apply one Job Card to all selected reels (or skip)"
                >
                  <option value="">— Skip / Optional: Tag Job Card for All —</option>
                  {selectableJobCards.map((jc: any) => (
                    <option key={jc.id} value={jc.id}>
                      JC #{jc.jobCardNo} • {jc.productName} ({jc.customerName}) [{jc.status}]
                    </option>
                  ))}
                </select>
                {bulkJobCardId && (
                  <button
                    type="button"
                    onClick={() => handleApplyBulkJobCard('')}
                    className="px-2 py-1.5 text-[11px] font-bold rounded border border-border hover:bg-muted shrink-0"
                  >
                    Skip
                  </button>
                )}
              </div>
            </div>
            
            <div className="flex-1 overflow-auto p-4 space-y-4">
              {selectedReelsList.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-muted-foreground text-sm">
                  <ArrowUpFromLine className="w-8 h-8 mb-3 opacity-20" />
                  Select reels from the left list to issue them.
                </div>
              ) : (
                selectedReelsList.map(r => {
                  const isHdpe = isHdpeReel(r);
                  const entry = selected[r.id];

                  if (isHdpe) {
                    const calc = computeHdpeOutward(r, entry);
                    const bal = Math.round((Number(r.currentBalance) || 0) * 100) / 100;
                    const fullRollKg = hdpeRollWeightKg(Number(r.reelSize) || 0);

                    return (
                      <div key={r.id} className="bg-background border border-blue-200 dark:border-blue-900/60 rounded-lg p-3.5 shadow-sm relative group space-y-2.5">
                        <button onClick={() => handleToggleSelect(r.id)} className="absolute top-2 right-2 p-1 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity">
                          <X className="w-4 h-4" />
                        </button>

                        <div className="flex items-start justify-between gap-2 pr-6">
                          <div>
                            <div className="font-bold text-foreground flex items-center gap-2">
                              <span>{r.reelNumber}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold">HDPE (Mtr)</span>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {r.reelSize}" | {r.gsm || 90} GSM
                              {fullRollKg > 0 && ` • 1 Roll (250 Mtr) = ${fullRollKg} Kg`}
                            </div>
                          </div>
                        </div>

                        {/* Stock Breakdown + Mode Switcher */}
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/70 rounded-md px-2.5 py-1.5 text-[11px]">
                          <span className="font-semibold text-blue-900 dark:text-blue-200">
                            Stock: <b>{bal} Mtr</b>
                            {bal > HDPE_ROLL_LENGTH_MTR && (
                              <span className="text-blue-700 dark:text-blue-300 font-normal ml-1">
                                ({calc.fullRollsCount} Full{calc.hasOpenRoll ? ` + ${calc.openRollRemainder} Mtr Open` : ''})
                              </span>
                            )}
                          </span>

                          <div className="inline-flex rounded-md bg-white dark:bg-slate-900 border border-blue-200 p-0.5 text-[10px] font-bold">
                            <button
                              type="button"
                              onClick={() => updateSelectedEntry(r.id, { hdpeMode: 'KG_ROLLS' })}
                              className={`px-2 py-0.5 rounded transition-colors ${
                                entry.hdpeMode === 'KG_ROLLS' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              Part Weight (Kg)
                            </button>
                            <button
                              type="button"
                              onClick={() => updateSelectedEntry(r.id, { hdpeMode: 'DIRECT_MTR' })}
                              className={`px-2 py-0.5 rounded transition-colors ${
                                entry.hdpeMode === 'DIRECT_MTR' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              Direct Mtr
                            </button>
                          </div>
                        </div>

                        {entry.hdpeMode === 'KG_ROLLS' ? (
                          <div className="space-y-2.5">
                            {calc.hasOpenRoll && (
                              <label className="flex items-center gap-2 text-xs font-medium bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 rounded-md cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={entry.openRollFinished}
                                  onChange={(e) => updateSelectedEntry(r.id, { openRollFinished: e.target.checked })}
                                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500 w-3.5 h-3.5"
                                />
                                <span>Open Roll ({calc.openRollRemainder} Mtr) poori khatam ho gayi</span>
                              </label>
                            )}

                            <div className={`grid gap-3 items-end ${bal > HDPE_ROLL_LENGTH_MTR ? 'grid-cols-2' : 'grid-cols-1'}`}>
                              {bal > HDPE_ROLL_LENGTH_MTR && (
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-muted-foreground">
                                    Full Rolls Used (250 Mtr)
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    max={calc.fullRollsCount}
                                    className={inputCls + " font-bold h-9"}
                                    value={entry.fullRollsConsumed}
                                    onChange={(e) =>
                                      updateSelectedEntry(r.id, {
                                        fullRollsConsumed: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0),
                                      })
                                    }
                                    placeholder="0"
                                  />
                                </div>
                              )}

                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold text-primary flex items-center justify-between">
                                  <span>Bachi 1 Reel Weight (Kg)</span>
                                  {entry.partLeftoverKg !== '' && calc.partLeftoverMtr > 0 && (
                                    <span className="text-[10px] font-bold text-emerald-700">= {calc.partLeftoverMtr} Mtr</span>
                                  )}
                                </label>
                                <input
                                  id={`outward-weight-${r.id}`}
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  className={inputCls + " border-primary/50 focus:border-primary font-bold text-base h-9 outward-weight-input"}
                                  value={entry.partLeftoverKg}
                                  onChange={(e) =>
                                    updateSelectedEntry(r.id, {
                                      partLeftoverKg: e.target.value === '' ? '' : Number(e.target.value),
                                    })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      const inputs = Array.from(document.querySelectorAll('.outward-weight-input')) as HTMLInputElement[];
                                      const currentIndex = inputs.indexOf(e.currentTarget);
                                      if (currentIndex > -1 && currentIndex < inputs.length - 1) {
                                        inputs[currentIndex + 1].focus();
                                      }
                                    }
                                  }}
                                  placeholder={`e.g. 10 (of ${calc.activeRollStartingMtr} Mtr roll)`}
                                />
                              </div>
                            </div>

                            {calc.error && (
                              <div className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                                {calc.error}
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="bg-red-500/10 border border-red-500/20 rounded-md p-2 flex flex-col justify-center">
                                <div className="text-[10px] uppercase text-red-600 font-bold leading-none mb-1">OUT (Consumed)</div>
                                <div className="text-red-700 font-black text-sm leading-none">
                                  {calc.hasInput && !calc.error ? `${calc.consumedMtr} Mtr` : '0 Mtr'}
                                </div>
                                {calc.hasInput && !calc.error && calc.consumedMtr > 0 && Number(r.reelSize) > 0 && (
                                  <div className="text-[10px] text-muted-foreground mt-0.5">
                                    ≈ {hdpeMtrToKg(calc.consumedMtr, Number(r.reelSize))} Kg
                                  </div>
                                )}
                              </div>

                              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-md p-2 flex flex-col justify-center">
                                <div className="text-[10px] uppercase text-emerald-700 font-bold leading-none mb-1">New Balance</div>
                                <div className="text-emerald-800 font-black text-sm leading-none">
                                  {calc.hasInput && !calc.error ? `${calc.newRemainingMtr} Mtr` : `${bal} Mtr`}
                                </div>
                                {calc.hasInput && !calc.error && Number(r.reelSize) > 0 && (
                                  <div className="text-[10px] text-muted-foreground mt-0.5">
                                    ≈ {hdpeMtrToKg(calc.newRemainingMtr, Number(r.reelSize))} Kg
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-4 items-end">
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-primary">
                                Physical Remaining (Mtr)
                              </label>
                              <input
                                id={`outward-weight-${r.id}`}
                                type="number"
                                min="0"
                                step="0.1"
                                className={inputCls + " border-primary/50 focus:border-primary font-bold text-lg h-10 outward-weight-input"}
                                value={entry.remainingWeight}
                                onChange={(e) => handleRemainingChange(r.id, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const inputs = Array.from(document.querySelectorAll('.outward-weight-input')) as HTMLInputElement[];
                                    const currentIndex = inputs.indexOf(e.currentTarget);
                                    if (currentIndex > -1 && currentIndex < inputs.length - 1) {
                                      inputs[currentIndex + 1].focus();
                                    }
                                  }
                                }}
                                placeholder="0"
                              />
                            </div>
                            <div className="bg-red-500/10 border border-red-500/20 rounded-md p-2 h-10 flex flex-col justify-center">
                              <div className="text-[10px] uppercase text-red-600 font-bold leading-none mb-1">Consumed</div>
                              <div className="text-red-700 font-bold leading-none">
                                {calc.consumedMtr > 0 ? calc.consumedMtr : '0'} Mtr
                                {calc.consumedMtr > 0 && Number(r.reelSize) > 0 && (
                                  <span className="text-[10px] font-normal text-muted-foreground ml-1">
                                    (≈ {hdpeMtrToKg(calc.consumedMtr, Number(r.reelSize))} Kg)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="text-[10px] text-muted-foreground text-right">
                          Original Balance: {bal} Mtr
                        </div>

                        <div className="pt-1.5 border-t border-border/50 flex items-center gap-2">
                          <select
                            value={entry.jobCardId || ''}
                            onChange={(e) =>
                              updateSelectedEntry(r.id, {
                                jobCardId: e.target.value,
                                autoMatchedJobCardId: undefined,
                              })
                            }
                            className="flex-1 text-[11px] rounded border border-input px-2 py-1 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                          >
                            <option value="">— Skip / No Job Card (Optional) —</option>
                            {selectableJobCards.map((jc: any) => (
                              <option key={jc.id} value={jc.id}>
                                JC #{jc.jobCardNo} • {jc.productName} ({jc.customerName})
                              </option>
                            ))}
                          </select>
                          {entry.autoMatchedJobCardId && entry.jobCardId === entry.autoMatchedJobCardId && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold shrink-0">
                              <Sparkles className="w-2.5 h-2.5" /> Auto
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }

                  const remaining = entry.remainingWeight;
                  const consumed = remaining !== '' ? Number(r.currentBalance) - Number(remaining) : 0;
                  const roundedConsumed = Math.round(consumed * 10) / 10;

                  return (
                    <div key={r.id} className="bg-background border border-border rounded-lg p-4 shadow-sm relative group">
                      <button onClick={() => handleToggleSelect(r.id)} className="absolute top-2 right-2 p-1 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity">
                        <X className="w-4 h-4" />
                      </button>
                      <div className="font-bold text-foreground mb-1">{r.reelNumber}</div>
                      <div className="text-xs text-muted-foreground mb-3">
                        {r.paperType} | {r.reelSize}" | {r.bf} BF | {r.gsm} GSM
                      </div>
                      
                      <div className="grid grid-cols-2 gap-4 items-end">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-primary">
                            Physical Remaining (Kg)
                          </label>
                          <input 
                            id={`outward-weight-${r.id}`}
                            type="number" step="0.1" 
                            className={inputCls + " border-primary/50 focus:border-primary font-bold text-lg h-10 outward-weight-input"} 
                            value={remaining}
                            onChange={(e) => handleRemainingChange(r.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const inputs = Array.from(document.querySelectorAll('.outward-weight-input')) as HTMLInputElement[];
                                const currentIndex = inputs.indexOf(e.currentTarget);
                                if (currentIndex > -1 && currentIndex < inputs.length - 1) {
                                  inputs[currentIndex + 1].focus();
                                }
                              }
                            }}
                            placeholder="0"
                          />
                        </div>
                        <div className="bg-red-500/10 border border-red-500/20 rounded-md p-2 h-10 flex flex-col justify-center">
                          <div className="text-[10px] uppercase text-red-600 font-bold leading-none mb-1">Consumed</div>
                          <div className="text-red-700 font-bold leading-none">
                            {consumed > 0 ? roundedConsumed : '0'} Kg
                          </div>
                        </div>
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-2 text-right">
                        Original Balance: {Math.round(Number(r.currentBalance) * 10) / 10} Kg
                      </div>

                      <div className="mt-2 pt-2 border-t border-border/50 flex items-center gap-2">
                        <select
                          value={entry.jobCardId || ''}
                          onChange={(e) =>
                            updateSelectedEntry(r.id, {
                              jobCardId: e.target.value,
                              autoMatchedJobCardId: undefined,
                            })
                          }
                          className="flex-1 text-[11px] rounded border border-input px-2 py-1 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          <option value="">— Skip / No Job Card (Optional) —</option>
                          {selectableJobCards.map((jc: any) => (
                            <option key={jc.id} value={jc.id}>
                              JC #{jc.jobCardNo} • {jc.productName} ({jc.customerName})
                            </option>
                          ))}
                        </select>
                        {entry.autoMatchedJobCardId && entry.jobCardId === entry.autoMatchedJobCardId && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold shrink-0">
                            <Sparkles className="w-2.5 h-2.5" /> Auto
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-border flex items-center justify-between bg-card shrink-0 rounded-b-xl shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-20 relative">
          <div className="text-sm text-muted-foreground">
            Total Consumed: <span className="font-bold text-red-600 ml-1">
              {(() => {
                let kgTotal = 0;
                let mtrTotal = 0;
                selectedReelsList.forEach(r => {
                  const entry = selected[r.id];
                  if (isHdpeReel(r)) {
                    const calc = computeHdpeOutward(r, entry);
                    if (calc.hasInput && !calc.error) mtrTotal += calc.consumedMtr;
                  } else {
                    const rem = entry.remainingWeight;
                    const diff = rem !== '' ? Math.max(0, Number(r.currentBalance) - Number(rem)) : 0;
                    kgTotal += diff;
                  }
                });
                kgTotal = Math.round(kgTotal * 10) / 10;
                mtrTotal = Math.round(mtrTotal * 10) / 10;
                if (mtrTotal > 0 && kgTotal > 0) return `${mtrTotal} Mtr + ${kgTotal} Kg`;
                if (mtrTotal > 0) return `${mtrTotal} Mtr`;
                return `${kgTotal} Kg`;
              })()}
            </span>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium rounded-md border border-input bg-background hover:bg-secondary transition-colors">
              Cancel
            </button>
            <button 
              type="button" onClick={onSubmit} 
              disabled={isSubmitting || selectedReelsList.length === 0} 
              className="px-8 py-2 text-sm font-medium rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors flex items-center disabled:opacity-50 shadow-lg shadow-red-600/20"
            >
              {isSubmitting && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              Issue {selectedReelsList.length} Reels
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
