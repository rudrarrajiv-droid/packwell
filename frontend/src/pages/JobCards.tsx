import React, { useState, useMemo, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, CheckCircle2, CircleDashed, FileText, X, Edit, Printer, AlertTriangle, Layers, Play, Trash2, AlertCircle, Calculator, Users, Wrench, ShieldCheck, ShieldX } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { cn } from '../lib/utils';
import { getAllJobCards, getNextJobCardNumber, updateJobCard, executeJobCardTransaction, deleteJobCardSoft, parseJobCardSerial, formatJobCardDateSuffix } from '../lib/supabase/jobCardService';
import { getProducts } from '../lib/supabase/productService';
import { getCustomers } from '../lib/supabase/customerService';
import { getPurchaseOrders } from '../lib/supabase/purchaseOrderService';
import { getReels } from '../lib/supabase/reelService';
import { computeAutoLayerAllocations } from '../lib/reelAllocationHelper';
import { useAuth } from '../contexts/AuthContext';
import { exportToExcel, exportToPDF } from '../lib/exportUtils';
import PrintableJobCard from './job-cards/PrintableJobCard';
import { downloadJobCardPDF } from '../lib/jobCardPdfService';

import IssueJobCardModal from './job-cards/IssueJobCardModal';
import ReelAllocationWizard from './job-cards/ReelAllocationWizard';
import ExportButtons from '../components/ExportButtons';
import { calculateLayerWeight, isHdpeLayer, calculateHdpeConsumption } from '../lib/corrugationUtils';
import { linkJobCardToSchedule, formatShortScheduleDate, type PODeliverySchedule } from '../lib/supabase/poScheduleService';
import { ProductModal, CustomerModal } from './MasterData';
import { useAdminControls } from '../hooks/useAdminControls';
import JobCardCorrectionModal from './job-cards/JobCardCorrectionModal';

export const isJobCardAllocationComplete = (jc: any) => {
  if (!jc || !jc.productSnapshot || !jc.productSnapshot.layers) return false;
  if (jc.reelAllocationSkipped) return true;
  const requiredLayers = jc.productSnapshot.layers.filter((l: any) => Number(l.gsm) > 0 || isHdpeLayer(l));
  if (requiredLayers.length === 0) return true;
  return requiredLayers.every((layer: any) => {
    // Legacy support
    if (layer.allocatedReelNumber && layer.allocatedReelWeight) return true;
    
    // Array support (Partial allocations)
    if (layer.allocatedReels && Array.isArray(layer.allocatedReels) && layer.allocatedReels.length > 0) {
      const totalAllocated = layer.allocatedReels.reduce((sum: number, r: any) => sum + (Number(r.allocatedWeight) || 0), 0);
      const required = Number(layer.requiredWeight) || Number(layer.calculatedWeight) || Number(layer.weight) || 0;
      return totalAllocated >= (required - 0.1);
    }
    return false;
  });
};

function ValidationDialog({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) {
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6">
      <div className="bg-card w-full max-w-md rounded-xl shadow-2xl flex flex-col border border-border overflow-hidden">
        <div className="bg-red-50 border-b border-red-100 p-4 flex items-center gap-3">
           <AlertTriangle className="w-6 h-6 text-red-600" />
           <h2 className="text-lg font-bold text-red-900">Reel Allocation Required</h2>
        </div>
        <div className="p-6 text-sm text-foreground leading-relaxed">
          This Job Card cannot be submitted because one or more required paper layers do not have allocated reels.
          <br /><br />
          Please complete reel allocation before continuing.
        </div>
        <div className="bg-muted/50 p-4 border-t border-border flex justify-end">
           <button onClick={onClose} className="px-6 py-2 bg-primary text-primary-foreground font-bold rounded-md shadow hover:bg-primary/90">
             OK
           </button>
        </div>
      </div>
    </div>
  );
}

export default function JobCards() {
  const { user, hasRole } = useAuth();
  const { allowDirectJobCardCreate, allowJobCardSpecCorrection } = useAdminControls();
  const queryClient = useQueryClient();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [correctingJobCard, setCorrectingJobCard] = useState<any>(null);
  const [editingJobCard, setEditingJobCard] = useState<any>(null);
  const [printingJobCard, setPrintingJobCard] = useState<any>(null);
  const [allocatingJobCard, setAllocatingJobCard] = useState<any>(null);
  const [issuingJobCard, setIssuingJobCard] = useState<any>(null);
  const [showValidationDialog, setShowValidationDialog] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  // Admin-only: Show deleted job cards toggle
  const [showDeleted, setShowDeleted] = useState(false);

  const handleOversizeApproval = async (jcId: string, action: 'APPROVED' | 'REJECTED') => {
    try {
      setApprovingId(jcId + action);
      const newStatus = action === 'APPROVED' ? 'PENDING' : 'CANCELLED';
      await updateJobCard(jcId, {
        status: newStatus,
        approvalStatus: action,
        approvalReviewedAt: new Date().toISOString(),
      }, user?.name || 'System', { log: false, touchUpdatedBy: false });
      queryClient.invalidateQueries({ queryKey: ['jobcards'] });
    } catch (err: any) {
      alert('Failed to process approval: ' + err.message);
    } finally {
      setApprovingId(null);
    }
  };

  // 3-way smart search state (Inputs)
  const [searchCustomer, setSearchCustomer] = useState('');
  const [searchProduct, setSearchProduct] = useState('');
  const [searchJC, setSearchJC] = useState('');

  // Applied search state (Triggered by Search button)
  const [appliedSearchCustomer, setAppliedSearchCustomer] = useState('');
  const [appliedSearchProduct, setAppliedSearchProduct] = useState('');
  const [appliedSearchJC, setAppliedSearchJC] = useState('');

  const { data: jobCards = [], isLoading: loadingCards, refetch: refetchCards } = useQuery({
    queryKey: ['jobcards'],
    queryFn: () => getAllJobCards() as Promise<any[]>,
  });

  // Smart Relational Filtering + Status Ordering
  const filteredCards = useMemo(() => {
    let list = jobCards.filter(jc => {
      // Only show DELETED / archived records if admin has toggled it on
      const isDeleted = jc.status === 'DELETED' || jc.isArchived || Boolean(jc.deletedAt);
      if (isDeleted) return showDeleted && hasRole('ADMIN');
      const matchC = (jc.customerName || '').toLowerCase().includes(appliedSearchCustomer.toLowerCase());
      const matchP = (jc.productName || '').toLowerCase().includes(appliedSearchProduct.toLowerCase());
      const matchJ = (jc.jobCardNo || '').toLowerCase().includes(appliedSearchJC.toLowerCase());
      return matchC && matchP && matchJ;
    });

    const getStatusRank = (status: string | null | undefined): number => {
      const s = (status || '').toUpperCase().trim();
      if (s === 'PENDING' || s === 'PENDING APPROVAL' || s.startsWith('PENDING')) return 1;
      if (s === 'IN_PROCESS' || s === 'IN-PROCESS' || s === 'IN PROCESS' || s === 'ISSUED' || s === 'DELAYED') return 2;
      if (s === 'COMPLETED') return 3;
      if (s === 'DELETED') return 4;
      return 5;
    };

    const parseTargetDate = (dateStr: string | null | undefined): number => {
      if (!dateStr) return Infinity;
      const isoMatch = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (isoMatch) {
        const [, yyyy, mm, dd] = isoMatch;
        return new Date(Number(yyyy), Number(mm) - 1, Number(dd)).getTime();
      }
      const t = new Date(dateStr).getTime();
      return isNaN(t) ? Infinity : t;
    };

    const parseJcNum = (jcNo: string | null | undefined): number => {
      return parseJobCardSerial(jcNo);
    };

    list.sort((a, b) => {
      const rankA = getStatusRank(a.status);
      const rankB = getStatusRank(b.status);
      if (rankA !== rankB) {
        return rankA - rankB;
      }

      // Group 2: IN PROCESS - sort by nearest target date first, then newer target dates
      if (rankA === 2) {
        const dateA = parseTargetDate(a.targetDate);
        const dateB = parseTargetDate(b.targetDate);
        if (dateA !== dateB) {
          return dateA - dateB;
        }
      }

      // Group 1: PENDING - if target dates differ, nearest target date first
      if (rankA === 1) {
        const dateA = parseTargetDate(a.targetDate);
        const dateB = parseTargetDate(b.targetDate);
        if (dateA !== dateB && dateA !== Infinity && dateB !== Infinity) {
          return dateA - dateB;
        }
      }

      // Default / Tie-breaker: latest Job Card Number first
      const numA = parseJcNum(a.jobCardNo);
      const numB = parseJcNum(b.jobCardNo);
      return numB - numA;
    });

    return list;
  }, [jobCards, appliedSearchCustomer, appliedSearchProduct, appliedSearchJC, showDeleted, hasRole]);

  // Dynamic Datalists (Narrowed based on other filters)
  const uniqueCustomers = useMemo(() => {
    const list = jobCards.filter(jc => 
      (jc.productName || '').toLowerCase().includes(searchProduct.toLowerCase()) &&
      (jc.jobCardNo || '').toLowerCase().includes(searchJC.toLowerCase())
    );
    return Array.from(new Set(list.map(j => j.customerName))).filter(Boolean) as string[];
  }, [jobCards, searchProduct, searchJC]);

  const uniqueProducts = useMemo(() => {
    const list = jobCards.filter(jc => 
      (jc.customerName || '').toLowerCase().includes(searchCustomer.toLowerCase()) &&
      (jc.jobCardNo || '').toLowerCase().includes(searchJC.toLowerCase())
    );
    return Array.from(new Set(list.map(j => j.productName))).filter(Boolean) as string[];
  }, [jobCards, searchCustomer, searchJC]);

  const uniqueJCs = useMemo(() => {
    const list = jobCards.filter(jc => 
      (jc.customerName || '').toLowerCase().includes(searchCustomer.toLowerCase()) &&
      (jc.productName || '').toLowerCase().includes(searchProduct.toLowerCase())
    );
    return Array.from(new Set(list.map(j => j.jobCardNo))).filter(Boolean) as string[];
  }, [jobCards, searchCustomer, searchProduct]);

  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const handleDownloadPDF = async () => {
    if (!isJobCardAllocationComplete(printingJobCard)) {
      setShowValidationDialog(true);
      return;
    }
    try {
      setIsGeneratingPdf(true);
      await downloadJobCardPDF({
        elementId: 'job-card-print-area',
        jobCardNo: printingJobCard?.jobCardNo,
        customerName: printingJobCard?.customerName,
      });
    } catch (err) {
      console.error('PDF generation failed', err);
      window.print();
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div className="h-full flex flex-col relative">
      {/* --- PRINT PREVIEW OVERLAY --- */}
      {printingJobCard && (
        <div className="fixed inset-0 z-[100] bg-gray-900 overflow-auto flex flex-col print:static print:bg-white print:overflow-visible print:h-auto print:block print:p-0 print:m-0">
          <div className="p-4 bg-gray-800 text-white flex justify-between items-center shadow-lg sticky top-0 z-10 shrink-0 no-print">
            <div>
              <h2 className="text-xl font-bold text-white">Print Preview</h2>
              <p className="text-sm text-gray-400">Review layout before printing.</p>
            </div>
            <div className="flex gap-3">
              <button 
                onClick={handleDownloadPDF} 
                disabled={isGeneratingPdf}
                className="px-4 py-2 bg-primary hover:bg-primary/90 rounded-md text-sm font-bold flex items-center shadow transition-colors text-primary-foreground disabled:opacity-50"
              >
                {isGeneratingPdf ? 'Generating PDF...' : 'Download as PDF'}
              </button>
              <button 
                onClick={() => {
                  if (!isJobCardAllocationComplete(printingJobCard)) {
                    setShowValidationDialog(true);
                    return;
                  }
                  window.print();
                }} 
                className="px-4 py-2 bg-green-600 hover:bg-green-700 rounded-md text-sm font-bold flex items-center shadow transition-colors text-white"
              >
                Print Document
              </button>
              <button 
                onClick={() => setPrintingJobCard(null)} 
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 border border-gray-600 rounded-md text-sm font-medium transition-colors text-white"
              >
                Close Preview
              </button>
            </div>
          </div>
          
          <div className="flex-1 p-8 overflow-y-auto flex justify-center pb-20 no-print-bg print:p-0 print:m-0 print:overflow-visible print:block print:h-auto">
            <div className="bg-white shadow-2xl overflow-hidden max-w-[210mm] w-full p-4 print:shadow-none print:m-0 print:p-0 print:max-w-full print:overflow-visible">
              <PrintableJobCard jobCard={printingJobCard} />
            </div>
          </div>
        </div>
      )}

      {/* --- MAIN UI (Hidden during print) --- */}
      <div className={printingJobCard ? 'hidden' : 'h-full flex flex-col'}>
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Job Cards</h1>
            <p className="text-muted-foreground text-sm mt-1">Manage and track production job cards</p>
          </div>
          <div className="flex gap-3">
            <Link
              to="/job-costing"
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 flex items-center text-sm font-bold rounded-md shadow transition-colors"
              title="Open Job Card Costing & P/L Sheet (01/11/2026 onwards)"
            >
              <Calculator className="w-4 h-4 mr-2" />
              Job Costing (P/L)
            </Link>
            <ExportButtons 
              data={filteredCards} 
              filenamePrefix="JobCards"
              title="Job Cards Report"
              columnMap={{
                'jobCardNo': 'Job Card #',
                'targetDate': 'Job Card Date',
                'customerName': 'Customer',
                'productName': 'Product',
                'orderQty': 'Order Qty',
                'status': 'Status',
                'expectedDeliveryAt': 'Delivery Deadline'
              }}
            />
            {hasRole('ADMIN') && (
              <button
                onClick={() => setShowDeleted(v => !v)}
                className={cn(
                  "px-4 py-2 flex items-center text-sm font-medium rounded-md border transition-colors",
                  showDeleted
                    ? "bg-red-600 text-white border-red-600 hover:bg-red-700"
                    : "bg-background text-red-600 border-red-200 hover:bg-red-50"
                )}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                {showDeleted ? 'Hide Deleted' : 'Show Deleted'}
              </button>
            )}
            {allowDirectJobCardCreate && (
              <button 
                onClick={() => { setEditingJobCard(null); setIsFormOpen(true); }}
                className="bg-primary text-primary-foreground px-4 py-2 flex items-center text-sm font-medium rounded-md shadow hover:bg-primary/90 transition-colors"
              >
                <Plus className="w-4 h-4 mr-2" />
                Create Job Card
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 bg-card border border-border shadow-sm rounded-lg overflow-hidden flex flex-col">
          {/* Smart Relational Search Bar */}
          <div className="p-4 border-b border-border bg-secondary/20 flex flex-col md:flex-row gap-4 items-end">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 flex-1 w-full">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <input 
                  type="text" 
                  value={searchCustomer} onChange={e => setSearchCustomer(e.target.value)}
                  placeholder="Search Customer..." 
                  list="customers-list"
                  className="pl-9 pr-4 py-2 w-full text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring shadow-sm"
                />
                <datalist id="customers-list">
                  {uniqueCustomers.map(c => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <input 
                  type="text" 
                  value={searchProduct} onChange={e => setSearchProduct(e.target.value)}
                  placeholder="Search Product Name..." 
                  list="products-list"
                  className="pl-9 pr-4 py-2 w-full text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring shadow-sm"
                />
                <datalist id="products-list">
                  {uniqueProducts.map(p => <option key={p} value={p} />)}
                </datalist>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <input 
                  type="text" 
                  value={searchJC} onChange={e => setSearchJC(e.target.value)}
                  placeholder="Search Job Card No..." 
                  list="jcs-list"
                  className="pl-9 pr-4 py-2 w-full text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring shadow-sm"
                />
                <datalist id="jcs-list">
                  {uniqueJCs.map(j => <option key={j} value={j} />)}
                </datalist>
              </div>
            </div>
            <div className="flex gap-2">
              <button 
                onClick={() => {
                  setAppliedSearchCustomer(searchCustomer);
                  setAppliedSearchProduct(searchProduct);
                  setAppliedSearchJC(searchJC);
                }}
                className="px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-md shadow hover:bg-primary/90 transition-colors whitespace-nowrap"
              >
                Search
              </button>
              <button 
                onClick={() => {
                  setSearchCustomer('');
                  setSearchProduct('');
                  setSearchJC('');
                  setAppliedSearchCustomer('');
                  setAppliedSearchProduct('');
                  setAppliedSearchJC('');
                }}
                className="px-4 py-2 bg-secondary text-secondary-foreground border border-border text-sm font-medium rounded-md shadow hover:bg-secondary/80 transition-colors whitespace-nowrap"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            {loadingCards ? (
              <div className="p-8 text-center text-muted-foreground">Loading...</div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0">
                  <tr>
                    <th className="px-6 py-3 font-medium">Job Card No</th>
                    <th className="px-6 py-3 font-medium">Customer</th>
                    <th className="px-6 py-3 font-medium">Product</th>
                    <th className="px-6 py-3 font-medium text-right">Qty</th>
                    <th className="px-6 py-3 font-medium text-right">Weight</th>
                    <th className="px-6 py-3 font-medium">Target Date</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredCards.map((jc: any) => (
                    <tr key={jc.id} className={cn(
                      "hover:bg-muted/50 transition-colors",
                      jc.status === 'DELETED' && "bg-red-50/40 opacity-70"
                    )}>
                      <td className="px-6 py-4 font-bold text-foreground">
                        {jc.jobCardNo}
                        {jc.poNo && (
                          <div className="text-[10px] text-purple-700 font-bold bg-purple-100 border border-purple-200 px-1.5 py-0.5 rounded-sm inline-block ml-2 align-middle">
                            PO: {jc.poNo}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">{jc.customerName}</td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-foreground">{jc.productName}</div>
                        {jc.productSnapshot && (
                           <div className="text-xs text-muted-foreground mt-0.5">
                             {jc.productSnapshot.length}"x{jc.productSnapshot.width}"x{jc.productSnapshot.height}"
                           </div>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right font-semibold">{jc.orderQty}</td>
                      <td className="px-6 py-4 text-right">{jc.totalWeight} Kg</td>
                      <td className="px-6 py-4 text-muted-foreground">
                        {jc.targetDate ? new Date(jc.targetDate).toLocaleDateString('en-IN') : '-'}
                      </td>
                      <td className="px-6 py-4">
                        <span className={cn("px-2.5 py-1 text-xs font-bold rounded-full border", 
                          jc.status === 'COMPLETED' ? "bg-green-100 text-green-800 border-green-200" :
                          jc.status === 'IN_PROCESS' ? "bg-blue-100 text-blue-800 border-blue-200" :
                          jc.status === 'DELAYED' ? "bg-red-100 text-red-800 border-red-200" :
                          jc.status === 'DELETED' ? "bg-gray-200 text-gray-600 border-gray-300" :
                          jc.status === 'PENDING APPROVAL' ? "bg-orange-100 text-orange-700 border-orange-200" :
                          "bg-yellow-100 text-yellow-800 border-yellow-200"
                        )}>
                          {jc.status === 'DELETED' ? '🗑 DELETED' : jc.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        {jc.status === 'DELETED' ? (
                          <span className="text-xs text-gray-400 italic">Number Retired</span>
                        ) : (
                        <div className="flex justify-end gap-2">
                          {hasRole('ADMIN') && jc.status === 'PENDING APPROVAL' && (
                            <>
                              <button
                                onClick={() => handleOversizeApproval(jc.id, 'APPROVED')}
                                disabled={approvingId === jc.id + 'APPROVED'}
                                className="px-2 py-1 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors inline-flex items-center gap-1"
                                title="Approve Oversize Reel Request"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                onClick={() => handleOversizeApproval(jc.id, 'REJECTED')}
                                disabled={approvingId === jc.id + 'REJECTED'}
                                className="px-2 py-1 text-xs font-bold text-red-700 bg-red-50 hover:bg-red-600 hover:text-white border border-red-200 rounded-md transition-colors inline-flex items-center gap-1"
                                title="Reject Oversize Reel Request"
                              >
                                <ShieldX className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                          {jc.status === 'PENDING' && (
                            <button 
                              onClick={() => {
                                if (!isJobCardAllocationComplete(jc)) {
                                  setShowValidationDialog(true);
                                  return;
                                }
                                setIssuingJobCard(jc);
                              }}
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md border border-transparent hover:border-blue-200 transition-colors"
                              title="Issue to Production"
                            >
                              <Play className="w-4 h-4 fill-current" />
                            </button>
                          )}
                          <button 
                            onClick={() => setAllocatingJobCard(jc)}
                            className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-md border border-transparent hover:border-orange-200 transition-colors"
                            title="Allocate Reels"
                          >
                            <Layers className="w-4 h-4" />
                          </button>
                          <button 
                            onClick={() => { setEditingJobCard(jc); setIsFormOpen(true); }}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md border border-transparent hover:border-blue-200 transition-colors"
                            title="Edit / View"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          {hasRole('ADMIN') && allowJobCardSpecCorrection && jc.status !== 'DELETED' && (
                            <button
                              onClick={() => setCorrectingJobCard(jc)}
                              className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-md border border-transparent hover:border-amber-200 transition-colors"
                              title="Admin Correction (Qty / Specs / UPS)"
                            >
                              <Wrench className="w-4 h-4" />
                            </button>
                          )}
                          {(jc.status !== 'PENDING' || hasRole('ADMIN')) && (
                          <button 
                            onClick={() => {
                              if (!isJobCardAllocationComplete(jc) && !hasRole('ADMIN')) {
                                alert("PDF BLOCKED. Reel allocation is incomplete.");
                                return;
                              }
                              setPrintingJobCard(jc);
                            }}
                            className="p-1.5 text-primary hover:bg-primary/10 rounded-md border border-transparent hover:border-primary/20 transition-colors"
                            title="Print / PDF"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          )}
                          {hasRole('ADMIN') && (
                            <button 
                              onClick={async () => {
                                if (window.confirm(`Are you sure you want to delete Job Card ${jc.jobCardNo}?\n\nThis will permanently mark it as DELETED across Job Cards and Job Costing (P/L), and unreserve its allocated reels. The job card number will NOT be reused. This action cannot be undone.`)) {
                                  try {
                                    await deleteJobCardSoft(jc.id, user?.name);
                                    await Promise.all([
                                      refetchCards(),
                                      queryClient.invalidateQueries({ queryKey: ['jobcards'] }),
                                      queryClient.invalidateQueries({ queryKey: ['reels'] }),
                                      queryClient.invalidateQueries({ queryKey: ['dashboard-jobcards'] }),
                                      queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] }),
                                    ]);
                                  } catch (err: any) {
                                    alert('Failed to delete Job Card: ' + err.message);
                                  }
                                }
                              }}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded-md border border-transparent hover:border-red-200 transition-colors"
                              title="Delete Job Card (Permanent)"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredCards.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-6 py-12 text-center text-muted-foreground">
                        <FileText className="w-12 h-12 mx-auto text-muted mb-3" />
                        <p>No job cards found matching your filters.</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {isFormOpen && (editingJobCard || allowDirectJobCardCreate) && (
        <JobCardModal 
          initialData={editingJobCard}
          onValidationFailed={() => setShowValidationDialog(true)}
          onClose={() => { setIsFormOpen(false); setEditingJobCard(null); }} 
          onSuccess={(createdJobCard?: any) => {
            setIsFormOpen(false);
            setEditingJobCard(null);
            refetchCards();
            
            // Phase 2: If we successfully allocated reels during creation, prompt to issue right away
            if (createdJobCard && isJobCardAllocationComplete(createdJobCard) && createdJobCard.status === 'PENDING') {
               setIssuingJobCard(createdJobCard);
            }
          }} 
        />
      )}

      {correctingJobCard && (
        <JobCardCorrectionModal
          jobCard={correctingJobCard}
          onClose={() => setCorrectingJobCard(null)}
          onSuccess={() => {
            setCorrectingJobCard(null);
            refetchCards();
            queryClient.invalidateQueries({ queryKey: ['jobcards'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-jobcards'] });
          }}
        />
      )}

      {allocatingJobCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6 overflow-auto">
          <ReelAllocationWizard 
            jobCard={allocatingJobCard}
            isAdmin={hasRole('ADMIN')}
            onBack={() => setAllocatingJobCard(null)}
            onConfirm={async (layers, isPendingApproval, approvalReason) => {
              try {
                const payload: any = {
                  productSnapshot: {
                    ...allocatingJobCard.productSnapshot,
                    layers
                  },
                  reelAllocationSkipped: false,
                  lastCorrectedAt: null,
                  lastCorrectedBy: null,
                };

                // Phase 3: Inject approval metadata if needed
                if (isPendingApproval) {
                  payload.status = 'PENDING APPROVAL';
                  payload.approvalStatus = 'PENDING';
                  payload.approvalReason = approvalReason;
                  payload.approvalRequestedBy = user?.name;
                  payload.approvalRequestedAt = new Date().toISOString();
                  payload.approvalExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
                }

                await executeJobCardTransaction(allocatingJobCard.id, payload, allocatingJobCard, user?.name);
                setAllocatingJobCard(null);
                refetchCards();
              } catch (err: any) {
                alert('Failed to save allocation: ' + err.message);
              }
            }}
            onSkip={async () => {
              try {
                await updateJobCard(allocatingJobCard.id, {
                  reelAllocationSkipped: true
                }, user?.name || 'System');
                setAllocatingJobCard(null);
                refetchCards();
              } catch (err: any) {
                alert('Failed to skip allocation: ' + err.message);
              }
            }}
          />
        </div>
      )}

      {issuingJobCard && (
        <IssueJobCardModal 
          jobCard={issuingJobCard}
          onClose={() => setIssuingJobCard(null)}
          onSuccess={() => {
            setIssuingJobCard(null);
            refetchCards();
          }}
        />
      )}
      
      <ValidationDialog isOpen={showValidationDialog} onClose={() => setShowValidationDialog(false)} />
    </div>
  );
}

export function JobCardModal({
  initialData,
  initialPo,
  initialQtyOverride,
  initialTargetDate,
  initialRemarks,
  poBalanceForJc,
  poAlreadyJcQty,
  scheduleSlot,
  onClose,
  onSuccess,
  onValidationFailed,
}: {
  initialData?: any;
  initialPo?: any;
  initialQtyOverride?: number;
  initialTargetDate?: string;
  initialRemarks?: string;
  poBalanceForJc?: number;
  poAlreadyJcQty?: number;
  scheduleSlot?: PODeliverySchedule | null;
  onClose: () => void;
  onSuccess: (createdJobCard?: any) => void;
  onValidationFailed?: () => void;
}) {
  const { user, hasRole } = useAuth();
  const isEditMode = !!initialData;
  const fallbackPoBal = initialPo
    ? (initialPo.orderQty - (initialPo.outQty || 0)) > 0
      ? initialPo.orderQty - (initialPo.outQty || 0)
      : initialPo.orderQty
    : undefined;
  const initialQty =
    initialData?.orderQty ||
    (initialQtyOverride && initialQtyOverride > 0 ? initialQtyOverride : undefined) ||
    (poBalanceForJc !== undefined && poBalanceForJc > 0 ? poBalanceForJc : fallbackPoBal);

  const defaultRemark = initialRemarks
    ? initialRemarks
    : scheduleSlot && initialPo
    ? `Against PO: ${initialPo.poNo} — Batch #${scheduleSlot.scheduleSeq} (Dispatch: ${formatShortScheduleDate(scheduleSlot.dispatchDate)})`
    : initialPo
    ? `Created against PO: ${initialPo.poNo}`
    : '';

  const { register, handleSubmit, watch, setValue, formState: { isSubmitting } } = useForm({
    defaultValues: isEditMode ? {
      jobCardNo: initialData.jobCardNo,
      targetDate: initialData.targetDate,
      customerId: initialData.customerId,
      productId: initialData.productId,
      orderQty: initialData.orderQty,
      priority: initialData.priority || 'Normal',
      remarks: initialData.remarks || ''
    } : {
      customerId: initialPo?.customerId || '',
      productId: initialPo?.productId || '',
      orderQty: initialQty || '',
      priority: 'Normal',
      remarks: defaultRemark
    }
  });
  
  const qc = useQueryClient();
  const { data: products = [], isLoading: loadingProducts } = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const data = await getProducts() as any[];
      return data;
    },
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: async () => {
      const data = await getCustomers() as any[];
      return data;
    },
  });

  const activeCustomers = useMemo(() => customers.filter((c: any) => c.catalogVersion === '2026_NEW' || (!c.isLegacy && c.createdAt && new Date(c.createdAt).getTime() >= new Date('2026-11-26T00:00:00').getTime())), [customers]);
  const activeProducts = useMemo(() => products.filter((p: any) => p.catalogVersion === '2026_NEW' || (!p.isLegacy && p.createdAt && new Date(p.createdAt).getTime() >= new Date('2026-11-26T00:00:00').getTime())), [products]);

  const [showCreateProductModal, setShowCreateProductModal] = useState(false);

  const { data: purchaseOrders = [], isLoading: loadingPos } = useQuery({
    queryKey: ['purchaseOrders'],
    queryFn: async () => {
      const data = await getPurchaseOrders() as any[];
      return data;
    },
  });

  const { data: reelsData = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels() as Promise<any[]>,
  });

  // For new job cards, ONLY allow POs linked to active (26/11/2026+) products
  const availablePurchaseOrders = useMemo(() => {
    if (isEditMode) return purchaseOrders;
    return purchaseOrders.filter((po: any) => {
      return activeProducts.some((p: any) => p.id === po.productId || (p.itemName && po.productName && p.itemName.toLowerCase() === po.productName.toLowerCase()));
    });
  }, [isEditMode, purchaseOrders, activeProducts]);

  const [loadingNextNo, setLoadingNextNo] = useState(!isEditMode);
  const [productSearchText, setProductSearchText] = useState(() => {
    if (isEditMode && initialData) {
      return initialData.productName || '';
    }
    if (initialPo) {
      return initialPo.productName || '';
    }
    return '';
  });
  const [showProductDropdown, setShowProductDropdown] = useState(false);

  // Customer State
  const [customerSearchText, setCustomerSearchText] = useState(() => {
    if (isEditMode && initialData?.customerName) return initialData.customerName;
    if (initialPo) return initialPo.customerName || '';
    return '';
  });
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [showCreateCustomerModal, setShowCreateCustomerModal] = useState(false);

  // PO State
  const [poSearchText, setPoSearchText] = useState(() => {
    if (isEditMode && initialData?.poNo) return initialData.poNo;
    if (initialPo) return initialPo.poNo || '';
    return '';
  });
  const [showPoDropdown, setShowPoDropdown] = useState(false);
  const [selectedPo, setSelectedPo] = useState<any>(() => {
    if (isEditMode && initialData?.poId) {
       return { id: initialData.poId, poNo: initialData.poNo };
    }
    if (initialPo) {
      return { id: initialPo.id, poNo: initialPo.poNo, ...initialPo };
    }
    return null;
  });

  useEffect(() => {
    if (isEditMode) return;

    // Set default date (targetDate from schedule or today)
    const today = new Date().toISOString().split('T')[0];
    setValue('targetDate', initialTargetDate || today);
    if (initialPo) {
      if (initialPo.customerId) setValue('customerId', initialPo.customerId);
      if (initialPo.productId) setValue('productId', initialPo.productId);
      if (initialQty) setValue('orderQty', initialQty);
    }
    
    // Fetch next job card number natively from Firestore
    const fetchNextNo = async () => {
      try {
        setValue('jobCardNo', await getNextJobCardNumber());
      } catch (err) {
        console.error(err);
        setValue('jobCardNo', `1-${formatJobCardDateSuffix()}`);
      } finally {
        setLoadingNextNo(false);
      }
    };
    fetchNextNo();
  }, [setValue, isEditMode]);

  const selectedCustomerId = watch('customerId');
  const selectedProductId = watch('productId');
  const currentOrderQty = watch('orderQty');

  // Progressive Filtering: When Customer is selected, show strictly that customer's products
  // When creating a new Job Card, strictly show active (26/11/2026+) products only
  const baseProductList = isEditMode ? products : activeProducts;

  const availableProducts = useMemo(() => {
    if (isEditMode) {
      if (selectedCustomerId) {
        const cust = customers.find(c => c.id === selectedCustomerId);
        return baseProductList.filter((p: any) => 
          p.customerId === selectedCustomerId || 
          (cust?.name && p.customerName && p.customerName.trim().toLowerCase() === cust.name.trim().toLowerCase())
        );
      }
      return baseProductList;
    }
    if (!selectedCustomerId && !customerSearchText.trim()) return [];
    
    const cust = selectedCustomerId ? customers.find(c => c.id === selectedCustomerId) : null;
    const targetName = (cust?.name || customerSearchText).trim().toLowerCase();

    return baseProductList.filter((p: any) => 
      (selectedCustomerId && p.customerId === selectedCustomerId) ||
      (targetName && p.customerName && p.customerName.trim().toLowerCase() === targetName)
    );
  }, [baseProductList, selectedCustomerId, customerSearchText, customers, isEditMode]);

  const isProductChanged = isEditMode && selectedProductId !== initialData?.productId;
  const activeProductData = (!isEditMode || isProductChanged) 
    ? products.find((p: any) => p.id === selectedProductId) 
    : initialData?.productSnapshot;

  const poMismatchWarning = useMemo(() => {
    if (!selectedPo || !activeProductData || selectedPo.dummy) return null;
    const fullPo = purchaseOrders.find(p => p.id === selectedPo.id);
    if (!fullPo) return null;

    if (fullPo.customerId !== activeProductData.customerId) {
       return `Selected PO belongs to Customer: ${fullPo.customerName}, but this Job Card is for Customer: ${activeProductData.customerName}.`;
    }
    const poProductId = fullPo.productId || '';
    const jcProductId = activeProductData.id || activeProductData.productId || '';
    if (poProductId && jcProductId && poProductId !== jcProductId) {
       return `Selected PO is for product: ${fullPo.productName}, but this Job Card is for product: ${activeProductData.itemName || activeProductData.productName}.`;
    }
    return null;
  }, [selectedPo, activeProductData, purchaseOrders]);

  const orderQtyVal = Number(watch('orderQty')) || 0;

  const liveCalculations = useMemo(() => {
    if (!activeProductData) return null;
    const ups = activeProductData.ups > 0 ? activeProductData.ups : 1;
    const noOfPaper = Math.ceil(orderQtyVal / ups);
    let totalWeight = 0;
    
    const layers = (activeProductData.layers || []).map((layer: any, idx: number) => {
      let gsm = Number(layer.gsm) || 0;
      let layerWeight = 0;
      const isHdpe = isHdpeLayer(layer);

      if (isHdpe) {
        const hdpeCalc = calculateHdpeConsumption(activeProductData.cutSize, ups, orderQtyVal);
        layerWeight = hdpeCalc.totalMtr;
        const cleanLayer = { ...layer };
        if (!isEditMode || isProductChanged) {
          delete cleanLayer.allocatedReelNumber;
          delete cleanLayer.allocatedReelWeight;
          delete cleanLayer.allocatedReels;
        }
        return {
          ...cleanLayer,
          gsm: 90,
          bf: '',
          unit: 'Mtr',
          perBoxConsumption: hdpeCalc.perBoxMtr,
          calculatedWeight: layerWeight,
          requiredWeight: layerWeight,
        };
      }

      if (gsm > 0 && activeProductData.reelSize > 0 && activeProductData.cutSize > 0) {
        layerWeight = calculateLayerWeight(
          activeProductData.reelSize,
          activeProductData.cutSize,
          gsm,
          noOfPaper,
          layer,
          idx,
          activeProductData.flute
        );
        totalWeight += layerWeight;
      }
      const cleanLayer = { ...layer };
      if (!isEditMode || isProductChanged) {
        delete cleanLayer.allocatedReelNumber;
        delete cleanLayer.allocatedReelWeight;
        delete cleanLayer.allocatedReels;
      }
      return { ...cleanLayer, unit: 'Kg', calculatedWeight: layerWeight, requiredWeight: layerWeight };
    });
    
    totalWeight = Math.round(totalWeight * 100) / 100;
    const oneBoxWeight = orderQtyVal > 0 ? Math.round((totalWeight / orderQtyVal) * 100) / 100 : 0;
    
    return {
      noOfPaper,
      layers,
      totalWeight,
      oneBoxWeight
    };
  }, [activeProductData, orderQtyVal, isEditMode, isProductChanged]);

  const [step, setStep] = useState<1 | 2>(1);
  const [draftPayload, setDraftPayload] = useState<any>(null);

  const activePoResolution = useMemo(() => {
    return (
      selectedPo?.raw_data?.rmResolution ||
      selectedPo?.rawData?.rmResolution ||
      initialPo?.raw_data?.rmResolution ||
      initialPo?.rawData?.rmResolution ||
      null
    );
  }, [selectedPo, initialPo]);

  const persistJobCard = async (
    basePayload: any,
    allocatedLayers: any[] | null,
    requiresApproval?: boolean,
    approvalReason?: string,
    forceSkipped?: boolean
  ) => {
    const status = requiresApproval ? 'PENDING APPROVAL' : 'PENDING';
    const approvalExpiresAt = requiresApproval
      ? new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString()
      : null;

    const finalPayload = {
      ...basePayload,
      productSnapshot: {
        ...basePayload.productSnapshot,
        layers: allocatedLayers || basePayload.productSnapshot.layers,
      },
      status,
      reelAllocationSkipped: forceSkipped !== undefined ? forceSkipped : allocatedLayers === null,
      ...(requiresApproval && {
        approvalReason,
        approvalRequestedBy: user?.name,
        approvalRequestedAt: new Date().toISOString(),
        approvalExpiresAt,
        approvalStatus: 'PENDING',
      }),
      ...(!requiresApproval && {
        approvalReason: null,
        approvalRequestedBy: null,
        approvalRequestedAt: null,
        approvalExpiresAt: null,
        approvalStatus: null,
      }),
    };

    const jobId = await executeJobCardTransaction(
      isEditMode ? initialData?.id : null,
      finalPayload,
      isEditMode ? initialData : null,
      user?.name
    );

    if (!isEditMode && scheduleSlot?.id && jobId) {
      await linkJobCardToSchedule(scheduleSlot.id, jobId, finalPayload.jobCardNo, user?.name || 'System');
    }

    onSuccess({ id: jobId, ...finalPayload });
  };

  const effectivePoBalanceForJc = !isEditMode && poBalanceForJc !== undefined ? poBalanceForJc : undefined;
  const maxAllowedWithBuffer =
    effectivePoBalanceForJc !== undefined && effectivePoBalanceForJc > 0
      ? Math.ceil(effectivePoBalanceForJc * 1.05)
      : undefined;
  const isOverBufferLimit =
    maxAllowedWithBuffer !== undefined && orderQtyVal > maxAllowedWithBuffer;
  const isInsideBufferWarning =
    effectivePoBalanceForJc !== undefined &&
    orderQtyVal > effectivePoBalanceForJc &&
    !isOverBufferLimit;

  const onSubmit = async (data: any) => {
    if (!activeProductData) return;

    const orderQty = Number(data.orderQty);
    if (maxAllowedWithBuffer !== undefined && orderQty > maxAllowedWithBuffer) {
      alert(
        `Job Card Qty (${orderQty.toLocaleString('en-IN')}) PO Balance + 5% buffer limit (${maxAllowedWithBuffer.toLocaleString('en-IN')}) se zyada hai. Kripya ${maxAllowedWithBuffer.toLocaleString('en-IN')} ya usse kam qty dalein.`
      );
      return;
    }
    const poResolution = activePoResolution;

    const jobCardPayload = {
      jobCardNo: data.jobCardNo,
      targetDate: data.targetDate,

      poId: selectedPo ? selectedPo.id : null,
      poNo: selectedPo ? selectedPo.poNo : null,
      scheduleId: scheduleSlot?.id || null,
      scheduleSeq: scheduleSlot?.scheduleSeq || null,
      scheduleDispatchDate: scheduleSlot?.dispatchDate || null,

      customerId: activeProductData.customerId,
      customerName: activeProductData.customerName,
      productId: activeProductData.id || activeProductData.productId,
      productName: activeProductData.itemName,

      orderQty,
      oneBoxWeight: liveCalculations?.oneBoxWeight || 0,
      totalWeight: liveCalculations?.totalWeight || 0,
      paperQuantity: liveCalculations?.noOfPaper || 0,
      plyQuantity: liveCalculations?.noOfPaper || 0,

      priority: data.priority || 'Normal',
      remarks: data.remarks || '',
      rmResolution: poResolution,

      productSnapshot: {
        ...activeProductData,
        layers: liveCalculations?.layers || activeProductData.layers || [],
      },
    };

    // If PO Management ALREADY resolved paper shortage (Mill Order OR Alternate Reel), do NOT prompt again unnecessarily
    if (!isEditMode && poResolution) {
      const resType = poResolution.type;
      const isResolvedInPo =
        resType === 'RM_ORDERED' ||
        resType === 'ALTERNATE_DECKLE' ||
        resType === 'COMBINED_RESOLUTION';

      if (isResolvedInPo) {
        try {
          const latestReels = (reelsData && reelsData.length > 0 ? reelsData : await getReels()) as any[];
          const autoResult = computeAutoLayerAllocations(jobCardPayload, latestReels);

          // Case 1: Pure Mill Order -> skip reel allocation completely (paper not yet arrived)
          if (resType === 'RM_ORDERED' || (autoResult.hasMillOrderLayers && autoResult.allNonMillComplete)) {
            await persistJobCard(jobCardPayload, autoResult.updatedLayers, false, undefined, true);
            return;
          }

          // Case 2: Alternate Deckle (or Combined) fully satisfied -> reserve once automatically, go straight to Print/PDF
          const noUnapprovedOverride =
            hasRole('ADMIN') ||
            (!autoResult.hasOversizeReel && !autoResult.hasUnauthorizedGSM) ||
            autoResult.allOverridesFromPoResolution;

          if (autoResult.allNonMillComplete && noUnapprovedOverride) {
            await persistJobCard(
              jobCardPayload,
              autoResult.updatedLayers,
              false,
              undefined,
              autoResult.hasMillOrderLayers
            );
            return;
          }
        } catch (err: any) {
          alert(err?.message || 'Failed to save job card');
          return;
        }
      }
    }

    setDraftPayload(jobCardPayload);
    setStep(2);
  };

  const handleFinalSave = async (allocatedLayers: any[] | null, requiresApproval?: boolean, approvalReason?: string) => {
    try {
      if (!draftPayload) return;
      await persistJobCard(draftPayload, allocatedLayers, requiresApproval, approvalReason);
    } catch (error: any) {
      alert(error.message || 'Failed to save job card');
    }
  };

  const inputCls = "w-full text-sm rounded-md border border-input px-3 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-ring";

  if (step === 2 && draftPayload) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6 overflow-auto">
        <ReelAllocationWizard 
          jobCard={draftPayload} 
          onBack={() => setStep(1)} 
          onConfirm={(layers, requiresApproval, approvalReason) => handleFinalSave(layers, requiresApproval, approvalReason)} 
          isAdmin={hasRole('ADMIN')}
          onSkip={() => handleFinalSave(null)}
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 sm:p-6 overflow-auto">
      <div className="bg-card w-full max-w-4xl rounded-xl shadow-2xl flex flex-col max-h-full">
        <div className="flex items-center justify-between p-6 border-b border-border shrink-0">
          <h2 className="text-xl font-bold text-foreground flex items-center">
            {isEditMode ? <Edit className="w-5 h-5 mr-2 text-blue-500" /> : <Plus className="w-5 h-5 mr-2 text-primary" />}
            {isEditMode ? 'Edit Job Card' : 'Create New Job Card'}
          </h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          <form id="jc-form" onSubmit={handleSubmit(onSubmit)} className="space-y-8 pb-32">
            <input type="hidden" {...register('jobCardNo')} />
            <input type="hidden" {...register('targetDate')} />
            
            {/* Row 1: Auto-generated Info */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-secondary/10 p-5 rounded-lg border border-border relative">
              {isEditMode && !isProductChanged && (
                 <div className="absolute top-2 right-2 bg-blue-100 text-blue-800 text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider">
                   Using Locked Snapshot
                 </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-muted-foreground uppercase">Job Card No.</label>
                <div className="flex items-center">
                  <span className="text-lg font-bold text-primary">{watch('jobCardNo')}</span>
                  {!isEditMode && loadingNextNo && <CircleDashed className="w-4 h-4 ml-2 animate-spin text-muted-foreground" />}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-muted-foreground uppercase">Date</label>
                <div className="text-lg font-bold text-foreground">
                  {watch('targetDate') ? new Date(watch('targetDate')).toLocaleDateString() : '...'}
                </div>
              </div>
            </div>

            {/* Row 1.5: PO Selection (Optional) */}
            <div className="bg-purple-50/50 p-5 rounded-lg border border-purple-100/50 space-y-4">
              <label className="text-sm font-semibold text-purple-900 flex items-center">
                <FileText className="w-4 h-4 mr-2" />
                Select PO (Optional)
              </label>
              
              <div className="relative">
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="Search by PO No, Customer, Artwork, Item..."
                  className={inputCls + " font-medium text-base h-11 w-full border-purple-200 focus:ring-purple-200 bg-white"}
                  disabled={loadingPos}
                  value={poSearchText}
                  onChange={(e) => {
                    setPoSearchText(e.target.value);
                    setShowPoDropdown(true);
                    if (e.target.value === '') setSelectedPo(null);
                  }}
                  onFocus={() => setShowPoDropdown(true)}
                  onBlur={() => setTimeout(() => setShowPoDropdown(false), 200)}
                />
                
                {showPoDropdown && poSearchText.length > 0 && (
                  <div className="absolute z-10 w-full mt-1 bg-card border border-border rounded-md shadow-xl max-h-60 overflow-y-auto">
                    {availablePurchaseOrders
                      .filter((p: any) => 
                        (p.poNo || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.customerName || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.artworkNo || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.productName || '').toLowerCase().includes(poSearchText.toLowerCase())
                      )
                      .map((p: any) => (
                        <div 
                          key={p.id}
                          className="px-4 py-3 hover:bg-muted cursor-pointer border-b border-border last:border-0"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSelectedPo(p);
                            setPoSearchText(p.poNo);
                            setShowPoDropdown(false);
                            if (p.customerId) {
                              setValue('customerId', p.customerId);
                              const cust = customers.find(c => c.id === p.customerId);
                              setCustomerSearchText(p.customerName || cust?.name || '');
                            }
                            if (p.productId) {
                              const prod = activeProducts.find(pr => pr.id === p.productId);
                              if (prod) {
                                setValue('productId', prod.id);
                                setProductSearchText(`${prod.itemName} / ${prod.artworkNo}`);
                              }
                            }
                          }}
                        >
                          <div className="font-bold text-foreground">{p.poNo} <span className="font-normal text-muted-foreground text-xs ml-2">({p.customerName})</span></div>
                          <div className="text-xs text-muted-foreground mt-0.5">{p.productName} | OPN: {p.orderQty} | BAL: {p.orderQty + (p.inQty || 0) - (p.outQty || 0)}</div>
                        </div>
                      ))}
                    {availablePurchaseOrders.filter((p: any) => 
                        (p.poNo || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.customerName || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.artworkNo || '').toLowerCase().includes(poSearchText.toLowerCase()) ||
                        (p.productName || '').toLowerCase().includes(poSearchText.toLowerCase())
                    ).length === 0 && (
                      <div className="px-4 py-4 text-sm text-gray-500 italic text-center">
                        {isEditMode ? 'No matching POs found.' : 'No active POs found for new job cards.'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {selectedPo && (() => {
                const fullPo = purchaseOrders.find(p => p.id === selectedPo.id);
                if (!fullPo) return null;
                const closingBal = fullPo.orderQty + (fullPo.inQty || 0) - (fullPo.outQty || 0);
                return (
                  <div className="bg-white border border-purple-100 rounded-md p-4 mt-4 shadow-sm text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">Customer</span>
                        <span className="font-semibold">{fullPo.customerName}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">Item Name</span>
                        <span className="font-semibold truncate block" title={fullPo.productName}>{fullPo.productName}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">Delivery Date</span>
                        <span className="font-semibold">{new Date(fullPo.deliveryDate).toLocaleDateString()}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-muted-foreground block">PO Balance</span>
                        <span className="font-bold text-foreground">{closingBal}</span>
                      </div>
                    </div>
                    {poMismatchWarning && (
                      <div className="mt-4 p-3 bg-red-50 text-red-700 border border-red-200 rounded-md flex items-start text-xs font-semibold">
                        <AlertCircle className="w-4 h-4 mr-2 shrink-0 mt-0.5" />
                        <div>{poMismatchWarning}</div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Row 2: Customer Selection First */}
            <div className="bg-secondary/20 p-5 rounded-lg border border-border space-y-3 relative z-30">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-foreground flex items-center">
                  <Users className="w-4 h-4 mr-2 text-primary" />
                  1. Select Customer <span className="text-destructive">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowCreateCustomerModal(true)}
                  className="text-xs text-primary hover:underline font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> + New Customer
                </button>
              </div>

              <div className="relative">
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="Search Customer Name..."
                  className={inputCls + " font-medium text-base h-11 w-full bg-background"}
                  value={customerSearchText}
                  onChange={(e) => {
                    const text = e.target.value;
                    setCustomerSearchText(text);
                    setShowCustomerDropdown(true);
                    const matchedCustomer = activeCustomers.find(
                      c => (c.name || '').trim().toLowerCase() === text.trim().toLowerCase()
                    );
                    if (matchedCustomer) {
                      setValue('customerId', matchedCustomer.id);
                    } else {
                      setValue('customerId', '');
                    }
                    setValue('productId', '');
                    setProductSearchText('');
                  }}
                  onFocus={() => setShowCustomerDropdown(true)}
                  onClick={() => setShowCustomerDropdown(true)}
                  onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 250)}
                />
                <input type="hidden" {...register('customerId', { required: true })} />

                {showCustomerDropdown && (
                  <div className="absolute z-50 mt-1 w-full bg-white dark:bg-card border border-border rounded-md shadow-2xl max-h-60 overflow-y-auto">
                    {activeCustomers
                      .filter(c => !customerSearchText.trim() || (c.name || '').toLowerCase().includes(customerSearchText.trim().toLowerCase()))
                      .map(c => (
                        <div
                          key={c.id}
                          className="px-4 py-3 hover:bg-muted cursor-pointer border-b border-border last:border-0"
                          onMouseDown={() => {
                            setValue('customerId', c.id);
                            setCustomerSearchText(c.name);
                            setShowCustomerDropdown(false);
                            setValue('productId', '');
                            setProductSearchText('');
                          }}
                        >
                          <div className="font-bold text-sm text-foreground">{c.name}</div>
                        </div>
                      ))}

                    {activeCustomers.filter(c => !customerSearchText.trim() || (c.name || '').toLowerCase().includes(customerSearchText.trim().toLowerCase())).length === 0 && (
                      <div className="p-4 text-center space-y-2.5 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800 rounded-md m-2">
                        <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                          {customerSearchText ? `"${customerSearchText}" naam se koi customer nahi mila.` : 'Active Master Data me koi customer nahi mila.'}
                        </p>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setShowCreateCustomerModal(true);
                            setShowCustomerDropdown(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground text-xs font-bold rounded-md hover:bg-primary/90 shadow transition-colors"
                        >
                          <Plus className="w-4 h-4" /> + Create New Customer
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Row 3: Product Selection (Filtered by Customer) & Quantity */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-20">
              <div className="space-y-2 relative">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-foreground">
                    2. Select Product <span className="text-destructive">*</span>
                  </label>
                  {(selectedCustomerId || customerSearchText) && (
                    <span className="text-xs px-2 py-0.5 rounded bg-primary/10 text-primary font-bold truncate max-w-[200px]" title={customerSearchText}>
                      For: {customerSearchText || 'Selected Customer'}
                    </span>
                  )}
                </div>

                <div className="relative">
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder={selectedCustomerId || customerSearchText.trim() ? `Search items for ${customerSearchText}...` : "Pehle upar Customer select karein..."}
                    className={cn(inputCls + " font-medium text-base h-11 w-full", !selectedCustomerId && !customerSearchText.trim() && "opacity-60 bg-muted cursor-not-allowed")}
                    disabled={loadingProducts || (!selectedCustomerId && !customerSearchText.trim())}
                    value={productSearchText}
                    onChange={(e) => {
                      setProductSearchText(e.target.value);
                      setShowProductDropdown(true);
                      setValue('productId', ''); // Clear underlying form value
                    }}
                    onFocus={() => {
                      if (selectedCustomerId || customerSearchText.trim()) setShowProductDropdown(true);
                    }}
                    onClick={() => {
                      if (selectedCustomerId || customerSearchText.trim()) setShowProductDropdown(true);
                    }}
                    onBlur={() => setTimeout(() => setShowProductDropdown(false), 250)}
                  />
                  {/* Hidden input for react-hook-form */}
                  <input type="hidden" {...register('productId', { required: true })} />
                  
                  {showProductDropdown && (selectedCustomerId || customerSearchText.trim()) && (
                    <div className="absolute top-full mt-1.5 z-50 w-full bg-white dark:bg-card border border-border rounded-md shadow-2xl max-h-64 overflow-y-auto">
                      {isEditMode && !baseProductList.find((p:any) => p.id === initialData.productId) && (
                        <div 
                          className="px-4 py-3 cursor-pointer hover:bg-muted border-b border-border"
                          onMouseDown={() => {
                            setValue('productId', initialData.productId);
                            setProductSearchText(`${initialData.productName} (Historical)`);
                            setShowProductDropdown(false);
                          }}
                        >
                          <div className="font-bold text-sm text-foreground">{initialData.productName}</div>
                          <div className="text-xs text-muted-foreground">Historical Record</div>
                        </div>
                      )}
                      
                      {(() => {
                        const searchLower = productSearchText.toLowerCase();
                        const matching = availableProducts.filter((p: any) => {
                          return !productSearchText || 
                                 (p.itemName && p.itemName.toLowerCase().includes(searchLower)) || 
                                 (p.artworkNo && p.artworkNo.toLowerCase().includes(searchLower));
                        });

                        return (
                          <>
                            {matching.map((p: any) => (
                              <div 
                                key={p.id}
                                className="px-4 py-3 cursor-pointer hover:bg-muted border-b border-border last:border-0"
                                onMouseDown={() => {
                                  setValue('productId', p.id);
                                  if (p.customerId && !selectedCustomerId) {
                                    setValue('customerId', p.customerId);
                                    if (p.customerName) setCustomerSearchText(p.customerName);
                                  }
                                  setProductSearchText(`${p.itemName} / ${p.artworkNo}`);
                                  setShowProductDropdown(false);
                                }}
                              >
                                <div className="font-bold text-sm text-foreground">{p.itemName}</div>
                                <div className="text-xs text-muted-foreground">Artwork: {p.artworkNo} {p.customerName ? `| ${p.customerName}` : ''}</div>
                              </div>
                            ))}

                            {matching.length === 0 && (
                              <div className="p-4 text-center space-y-2.5 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800 rounded-md m-2">
                                <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                                  {productSearchText 
                                    ? `"${customerSearchText}" ke liye "${productSearchText}" naam se koi item nahi mila.` 
                                    : `"${customerSearchText}" ke liye koi active item nahi hai.`}
                                </p>
                                <p className="text-xs text-amber-700 dark:text-amber-300">
                                  Aap is customer ke liye naya item abhi create kar sakte hain:
                                </p>
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setShowCreateProductModal(true);
                                    setShowProductDropdown(false);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground text-xs font-bold rounded-md hover:bg-primary/90 shadow transition-colors"
                                >
                                  <Plus className="w-4 h-4" />
                                  + Create New Item for {customerSearchText}
                                </button>
                              </div>
                            )}

                            {matching.length > 0 && (
                              <div 
                                className="p-2.5 bg-muted/50 hover:bg-muted cursor-pointer border-t border-border flex items-center justify-between text-xs font-bold text-primary"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setShowCreateProductModal(true);
                                  setShowProductDropdown(false);
                                }}
                              >
                                <span>+ Create New Item for {customerSearchText}</span>
                                <Plus className="w-3.5 h-3.5" />
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-semibold text-foreground flex items-center justify-between gap-2">
                  <span>Quantity <span className="text-destructive">*</span></span>
                  {effectivePoBalanceForJc !== undefined && (
                    <span className="text-[11px] font-bold text-indigo-700">
                      Bal. for JC: {effectivePoBalanceForJc.toLocaleString('en-IN')} (Max +5%: {maxAllowedWithBuffer?.toLocaleString('en-IN')})
                    </span>
                  )}
                </label>
                <input 
                  type="number"
                  {...register('orderQty', { required: true, min: 1 })} 
                  placeholder="e.g. 5000"
                  className={cn(
                    inputCls,
                    "text-lg font-bold h-11",
                    isOverBufferLimit && "border-red-500 ring-2 ring-red-500/30",
                    isInsideBufferWarning && "border-amber-500 ring-2 ring-amber-500/30"
                  )}
                />
                {effectivePoBalanceForJc !== undefined && initialPo && (
                  <div className="p-2.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-[11px] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-indigo-950 dark:text-indigo-200">
                      <span>PO Qty: <b>{Number(initialPo.orderQty || 0).toLocaleString('en-IN')}</b></span>
                      <span>Already JC&apos;d: <b>{Number(poAlreadyJcQty || 0).toLocaleString('en-IN')}</b></span>
                      <span className="text-amber-700 dark:text-amber-300">Bal. for JC: <b>{effectivePoBalanceForJc.toLocaleString('en-IN')}</b></span>
                    </div>
                    {scheduleSlot && (
                      <div className="text-[11px] font-bold text-teal-800 dark:text-teal-300">
                        📅 Linked Batch #{scheduleSlot.scheduleSeq}: {scheduleSlot.scheduledQty.toLocaleString('en-IN')} pcs (Dispatch: {formatShortScheduleDate(scheduleSlot.dispatchDate)})
                      </div>
                    )}
                    {isInsideBufferWarning && (
                      <div className="text-amber-800 font-bold">
                        ⚠️ Within +5% rejection buffer (+{(orderQtyVal - effectivePoBalanceForJc).toLocaleString('en-IN')} pcs extra). Allowed.
                      </div>
                    )}
                    {isOverBufferLimit && (
                      <div className="text-red-700 font-bold">
                        🚫 Exceeds PO Balance + 5% buffer limit (Max allowed: {maxAllowedWithBuffer?.toLocaleString('en-IN')} pcs).
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Smart Auto-fill Preview section */}
            {activeProductData && (
              <div className="bg-secondary/20 rounded-lg p-5 border border-border shadow-inner">
                <h3 className="text-sm font-bold text-foreground mb-4 flex items-center">
                  <CheckCircle2 className="w-4 h-4 mr-2 text-green-500" /> 
                  Master Data Snapshot Ready
                </h3>
                
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Customer</span>
                    <span className="font-semibold text-foreground">{activeProductData.customerName}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Dimensions (L x W x H)</span>
                    <span className="font-semibold text-foreground">{activeProductData.length}" x {activeProductData.width}" x {activeProductData.height}"</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Ply & Flute</span>
                    <span className="font-semibold text-foreground">{activeProductData.ply} Ply, '{activeProductData.flute}' Flute</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Reel x Cut Size</span>
                    <span className="font-semibold text-foreground">{activeProductData.reelSize}" x {activeProductData.cutSize}"</span>
                  </div>
                </div>

                <div className="mt-5 pt-5 border-t border-border">
                  <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-3">Paper Layers Configuration (Live Calculation)</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {(liveCalculations?.layers || []).map((layer: any, idx: number) => {
                      const isHdpe = isHdpeLayer(layer);
                      return (
                        <div key={idx} className="bg-background border border-border rounded-md p-3 flex justify-between items-center shadow-sm">
                          <span className="text-xs font-bold text-muted-foreground uppercase">{layer.layerName}</span>
                          <div className="text-right">
                            <span className="block text-sm text-foreground font-bold leading-none mb-1">{layer.paperType}</span>
                            <span className="text-[10px] text-muted-foreground font-medium block">
                              {isHdpe ? 'HDPE Film | 90 GSM' : `${layer.bf || '-'} BF | ${layer.gsm || '-'} GSM`}
                            </span>
                            <span className="text-xs font-bold text-primary block mt-1">
                              {layer.calculatedWeight || 0} {isHdpe ? 'Mtr' : 'Kg'}
                            </span>
                            {isHdpe && layer.perBoxConsumption && (
                              <span className="text-[10px] text-muted-foreground block">
                                ({layer.perBoxConsumption} Mtr/box)
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  
                  <div className="grid grid-cols-2 gap-4 mt-4 bg-primary/5 p-4 rounded-md border border-primary/10">
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Total Paper Weight</span>
                      <span className="font-bold text-lg text-foreground">{liveCalculations?.totalWeight || 0} Kg</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Required Cut Sheets</span>
                      <span className="font-bold text-lg text-foreground">{liveCalculations?.noOfPaper || 0}</span>
                    </div>
                  </div>
                </div>
                
                <div className="mt-5 pt-5 border-t border-border">
                  <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-3">Product Specifications</span>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Color</span>
                      <span className="font-semibold text-foreground">{activeProductData.color || 'Plain'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Joint</span>
                      <span className="font-semibold text-foreground">
                        {activeProductData.jointType === 'PIN' ? `PIN (${activeProductData.pinType || 'N/A'}, Qty: ${activeProductData.pinQty || '-'})` : (activeProductData.jointType === 'PASTING' ? 'PASTING' : 'N/A')}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">Creasing</span>
                      <span className="font-semibold text-foreground">
                        {activeProductData.creasing === 'DIE' ? `DIE (No: ${activeProductData.dieNo || 'N/A'})` : (activeProductData.creasing || 'N/A')}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] uppercase tracking-wider font-bold mb-1">UPS</span>
                      <span className="font-semibold text-foreground">{activeProductData.ups || 1}</span>
                    </div>
                  </div>
                </div>
                
                <div className="mt-5 p-3 bg-green-500/10 border border-green-500/20 rounded-md">
                  <p className="text-xs font-medium text-green-700 dark:text-green-400">
                    The weight calculation engine will execute on save based on this locked snapshot. Future edits to Master Data will not affect this Job Card.
                  </p>
                </div>
              </div>
            )}
            
          </form>
        </div>

        <div className="p-6 border-t border-border flex justify-between gap-3 bg-card shrink-0 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] rounded-b-xl z-10">
          <div>
            {isEditMode && (
              <button type="button" className="px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/10 rounded-md transition-colors border border-transparent hover:border-destructive/20">
                Archive Job Card
              </button>
            )}
          </div>
          <div className="flex gap-3">
            <button 
              type="button" 
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium rounded-md border border-input bg-background hover:bg-secondary transition-colors"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              form="jc-form"
              disabled={isSubmitting || !activeProductData || !!poMismatchWarning}
              className={cn("px-8 py-2 text-sm font-medium rounded-md text-white transition-colors shadow-lg flex items-center disabled:opacity-50",
                isEditMode ? "bg-blue-600 hover:bg-blue-700 shadow-blue-600/20" : "bg-primary hover:bg-primary/90 shadow-primary/20"
              )}
            >
              {isSubmitting && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              {!isEditMode && activePoResolution?.type === 'RM_ORDERED'
                ? 'Create Job Card (Mill Order)'
                : !isEditMode && (activePoResolution?.type === 'ALTERNATE_DECKLE' || activePoResolution?.type === 'COMBINED_RESOLUTION')
                ? 'Create Job Card & Allocate PO Reels'
                : 'Next: Proceed to Allocation'}
            </button>
          </div>
        </div>
      </div>

      {showCreateProductModal && (
        <ProductModal
          product={selectedCustomerId ? ({ customerId: selectedCustomerId, customerName: customerSearchText } as any) : null}
          customers={activeCustomers}
          activeProducts={activeProducts}
          onClose={() => setShowCreateProductModal(false)}
          onSuccess={async (newId) => {
            setShowCreateProductModal(false);
            await qc.invalidateQueries({ queryKey: ['products'] });
            await qc.invalidateQueries({ queryKey: ['customers'] });
            if (newId) {
              setValue('productId', newId);
              const all = await getProducts();
              const created = all.find(p => p.id === newId);
              if (created) {
                setProductSearchText(`${created.itemName} / ${created.artworkNo}`);
                if (created.customerId && !selectedCustomerId) {
                  setValue('customerId', created.customerId);
                  setCustomerSearchText(created.customerName || '');
                }
              }
            }
          }}
        />
      )}

      {showCreateCustomerModal && (
        <CustomerModal
          customer={null}
          customers={activeCustomers}
          onClose={() => setShowCreateCustomerModal(false)}
          onSuccess={async (newId) => {
            setShowCreateCustomerModal(false);
            await qc.invalidateQueries({ queryKey: ['customers'] });
            if (newId) {
              setValue('customerId', newId);
              const fresh = await getCustomers();
              const created = fresh.find(c => c.id === newId);
              if (created) {
                setCustomerSearchText(created.name);
              }
            }
          }}
        />
      )}
    </div>
  );
}
