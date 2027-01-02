import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Truck, Search, CircleDollarSign, FileText, Plus, Edit2, CheckCircle2, ListPlus } from 'lucide-react';
import type { FinishGoodTransaction } from '../lib/types/models';
import ExportButtons from '../components/ExportButtons';
import { format } from 'date-fns';
import { useAuth } from '../contexts/AuthContext';
import { useQueryClient } from '@tanstack/react-query';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getFinishGoods, getFinishGoodTransactions, markFreightReceived } from '../lib/supabase/finishGoodService';
import { getCustomers } from '../lib/supabase/customerService';
import FreightModal from './freight/FreightModal';
import BulkFreightModal from './freight/BulkFreightModal';

export default function FreightCharge() {
  const [search, setSearch] = useState('');
  const [transporterFilter, setTransporterFilter] = useState('ALL');
  const [sizeFilter, setSizeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFilterMode, setDateFilterMode] = useState<'ALL' | 'MONTH' | 'RANGE'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [selectedFreightItem, setSelectedFreightItem] = useState<any | null>(null);
  
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const outletContext = useOutletContext<{ headerSlotEl?: HTMLDivElement | null } | null>();

  const { data: transactions = [], isLoading: txLoading } = useQuery({
    queryKey: ['finishGoodTransactions'],
    queryFn: () => getFinishGoodTransactions() as Promise<FinishGoodTransaction[]>
  });

  const { data: finishGoods = [], isLoading: fgLoading } = useQuery({
    queryKey: ['finishGoods'],
    queryFn: () => getFinishGoods() as Promise<any[]>
  });

  const { data: registeredCustomers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => getCustomers()
  });

  const isLoading = txLoading || fgLoading;

  // Process data to unique invoices
  const { uniqueInvoices, transporterOptions, sizeOptions, customerOptions, placeOptions } = useMemo(() => {
    const outwards = transactions.filter(t => t.type === 'OUT' && t.invoiceNo);
    
    const invoiceMap = new Map<string, any>();
    const transporters = new Set<string>();
    const sizes = new Set<string>();
    const customers = new Set<string>();
    const places = new Set<string>();

    // Seed customers from Master Data
    registeredCustomers.forEach(c => {
      if (c.name) customers.add(c.name);
    });

    // Also seed customers from finish goods
    finishGoods.forEach(fg => {
      if (fg.customerName) customers.add(fg.customerName);
    });

    outwards.forEach(tx => {
      const normalizedTransporter = tx.transporterName ? tx.transporterName.trim().toUpperCase() : '';
      if (normalizedTransporter) transporters.add(normalizedTransporter);
      if (tx.vehicleSize) sizes.add(tx.vehicleSize);
      
      const normalizedPlace = tx.place ? tx.place.trim().toUpperCase() : '';
      if (normalizedPlace) places.add(normalizedPlace);

      if (!invoiceMap.has(tx.invoiceNo!)) {
        // Find customer name: transaction specific customer takes top priority, then finishGoods
        const fg = finishGoods.find(item => item.productId === tx.finishGoodId || item.id === tx.finishGoodId);
        const resolvedCustomer = tx.customerName || (tx as any).raw_data?.customerName || fg?.customerName || 'Trading / Other Party';
        
        if (resolvedCustomer && resolvedCustomer !== 'Unknown') {
          customers.add(resolvedCustomer);
        }

        invoiceMap.set(tx.invoiceNo!, {
          id: tx.id, // Just using the first transaction's id as a key
          date: tx.date || tx.createdAt,
          invoiceNo: tx.invoiceNo,
          transporterName: normalizedTransporter,
          customerName: resolvedCustomer,
          place: tx.place || '',
          vehicleNo: tx.vehicleNo || '',
          vehicleSize: tx.vehicleSize || '',
          freight: Number(tx.freight) || 0,
          holding: Number(tx.holding) || 0,
          point: Number(tx.point) || 0,
          others: Number(tx.others) || 0,
          totalFreight: (Number(tx.freight) || 0) + (Number(tx.holding) || 0) + (Number(tx.point) || 0) + (Number(tx.others) || 0),
          receivingStatus: tx.receivingStatus || 'PENDING',
          receivingConfirmedAt: tx.receivingConfirmedAt || null,
          receivingConfirmedBy: tx.receivingConfirmedBy || null
        });
      }
    });

    // Natural sort helper: extract the numeric invoice number so current/latest number stays on top
    const parseInvoiceNumber = (invStr: string) => {
      if (!invStr) return 0;
      const match = invStr.match(/(\d+)(?!.*\d)/);
      return match ? parseInt(match[1], 10) : 0;
    };

    const sortedInvoices = Array.from(invoiceMap.values()).sort((a, b) => {
      const numA = parseInvoiceNumber(a.invoiceNo || '');
      const numB = parseInvoiceNumber(b.invoiceNo || '');

      if (numA !== numB) {
        return numB - numA; // Higher/Current invoice number on top
      }

      const strCompare = (b.invoiceNo || '').localeCompare(a.invoiceNo || '', undefined, { numeric: true, sensitivity: 'base' });
      if (strCompare !== 0) return strCompare;

      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });

    return {
      uniqueInvoices: sortedInvoices,
      transporterOptions: Array.from(transporters).sort(),
      sizeOptions: Array.from(sizes).sort(),
      customerOptions: Array.from(customers).sort(),
      placeOptions: Array.from(places).sort()
    };
  }, [transactions, finishGoods]);

  const availableMonths = useMemo(() => {
    const counts = new Map<string, number>();
    uniqueInvoices.forEach((item) => {
      const ym = String(item.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        counts.set(ym, (counts.get(ym) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ym, count]) => {
        const [y, m] = ym.split('-');
        const d = new Date(Number(y), Number(m) - 1, 1);
        const label = isNaN(d.getTime()) ? ym : d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
        return { ym, count, label };
      });
  }, [uniqueInvoices]);

  // Apply filters
  const filteredData = useMemo(() => {
    return uniqueInvoices.filter(item => {
      let itemDate = '';
      if (item.date) {
        try {
          if (typeof item.date === 'string') {
            itemDate = item.date.substring(0, 10);
          } else {
            itemDate = new Date(item.date).toISOString().substring(0, 10);
          }
        } catch (e) {
          itemDate = '';
        }
      }
      
      if (dateFilterMode === 'MONTH' && selectedMonth) {
        if (!itemDate.startsWith(selectedMonth)) return false;
      } else if (dateFilterMode === 'RANGE') {
        if (startDate && (!itemDate || itemDate < startDate)) return false;
        if (endDate && (!itemDate || itemDate > endDate)) return false;
      }
      
      const searchStr = `${item.invoiceNo} ${item.transporterName} ${item.customerName} ${item.vehicleNo} ${item.place}`.toLowerCase();
      if (!searchStr.includes(search.toLowerCase())) return false;
      if (transporterFilter !== 'ALL' && item.transporterName !== transporterFilter) return false;
      if (sizeFilter !== 'ALL' && item.vehicleSize !== sizeFilter) return false;
      if (statusFilter !== 'ALL' && item.receivingStatus !== statusFilter) return false;
      return true;
    });
  }, [uniqueInvoices, search, transporterFilter, sizeFilter, statusFilter, dateFilterMode, selectedMonth, startDate, endDate]);

  // Calculate overall total
  const overallTotalFreight = useMemo(() => {
    return filteredData.reduce((acc, curr) => acc + curr.totalFreight, 0);
  }, [filteredData]);

  const handleMarkReceived = async (invoiceNo: string) => {
    if (!window.confirm(`Mark Freight for Invoice ${invoiceNo} as RECEIVED?`)) return;
    try {
      await markFreightReceived(invoiceNo, user?.name || 'System');
      queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
    } catch (error) {
      alert("Failed to mark as received.");
    }
  };

  const handleOpenAdd = () => {
    setSelectedFreightItem(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (item: any) => {
    setSelectedFreightItem(item);
    setIsModalOpen(true);
  };

  const handleModalSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['finishGoodTransactions'] });
    queryClient.invalidateQueries({ queryKey: ['finishGoods'] });
    queryClient.invalidateQueries({ queryKey: ['customers'] });
  };

  const generateTransporterLedgerPDF = () => {
    if (transporterFilter === 'ALL' || filteredData.length === 0) {
      alert("Please select a specific Transporter to generate the ledger.");
      return;
    }

    const doc = new jsPDF({ orientation: 'landscape' });

    // HEADER
    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.text("PACKWELL INDIA", 14, 20);

    doc.setFontSize(14);
    doc.setFont('helvetica', 'normal');
    doc.text(`TRANSPORTER NAME: ${transporterFilter}`, 14, 28);
    
    // TIMESTAMP
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(`Generated on: ${format(new Date(), 'dd/MM/yyyy hh:mm a')}`, 14, 34);

    // TABLE HEADERS
    const tableHeaders = [
      "Date", "Invoice No", "Customer Name", "Place", 
      "Vehicle No", "Size", "Freight", "Holding", "Point", "Others", "Status", "Total"
    ];

    // TABLE DATA
    const tableData = filteredData.map(item => {
      let fDate = '-';
      if (item.date) {
        try {
          fDate = format(new Date(item.date), 'dd/MM/yy');
        } catch (e) {
          fDate = '-';
        }
      }
      return [
        fDate,
        item.invoiceNo,
        item.customerName,
        item.place,
        item.vehicleNo,
        item.vehicleSize,
        item.freight ? item.freight.toString() : '0',
        item.holding ? item.holding.toString() : '0',
        item.point ? item.point.toString() : '0',
        item.others ? item.others.toString() : '0',
        item.receivingStatus,
        item.totalFreight ? item.totalFreight.toString() : '0'
      ];
    });

    // Calculate totals
    const tFreight = filteredData.reduce((acc, curr) => acc + (curr.freight || 0), 0);
    const tHolding = filteredData.reduce((acc, curr) => acc + (curr.holding || 0), 0);
    const tPoint = filteredData.reduce((acc, curr) => acc + (curr.point || 0), 0);
    const tOthers = filteredData.reduce((acc, curr) => acc + (curr.others || 0), 0);
    const tTotal = filteredData.reduce((acc, curr) => acc + (curr.totalFreight || 0), 0);

    // Add totals row
    tableData.push([
      '', '', '', '', '', 'TOTALS:',
      tFreight.toString(),
      tHolding.toString(),
      tPoint.toString(),
      tOthers.toString(),
      '',
      tTotal.toString()
    ]);

    autoTable(doc, {
      startY: 40,
      head: [tableHeaders],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [41, 128, 185], textColor: 255 },
      styles: { fontSize: 8, cellPadding: 2 },
      willDrawCell: (data) => {
        if (data.row.index === tableData.length - 1) {
          doc.setFont('helvetica', 'bold');
        }
      },
      didDrawPage: (data) => {
        const str = `Page ${(doc as any).internal.getNumberOfPages()}`;
        doc.setFontSize(8);
        const pageSize = doc.internal.pageSize;
        const pageHeight = pageSize.height ? pageSize.height : pageSize.getHeight();
        doc.text(str, data.settings.margin.left, pageHeight - 10);
      }
    });

    const safeName = transporterFilter.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const dateStr = format(new Date(), 'dd-MM-yyyy');
    doc.save(`ledger_${safeName}_${dateStr}.pdf`);
  };

  const compactSelectCls = "text-xs font-semibold rounded-lg border border-input px-2 py-1.5 bg-background focus:outline-none focus:ring-1 focus:ring-ring";

  const vehicleCount = useMemo(
    () => new Set(filteredData.map(d => d.vehicleNo).filter(Boolean)).size,
    [filteredData]
  );
  const billCount = useMemo(
    () => new Set(filteredData.map(d => d.invoiceNo).filter(Boolean)).size,
    [filteredData]
  );

  const headerBarSummary = (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
      <div className="flex items-center gap-2 min-w-0">
        <Truck className="w-6 h-6 text-primary shrink-0" />
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-black tracking-tight text-foreground leading-tight truncate">
            Freight Charges &amp; Logistics
          </h1>
          <p className="text-[11px] text-muted-foreground hidden sm:block leading-tight">
            Manage, update &amp; track vehicle freight &amp; transporter bills
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 px-2.5 py-1 rounded-lg flex items-center gap-1.5 shadow-2xs">
          <Truck className="w-3.5 h-3.5 text-blue-700 dark:text-blue-300" />
          <span className="text-[10px] font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider">Vehicles:</span>
          <span className="text-sm font-black text-blue-950 dark:text-blue-100">{vehicleCount}</span>
        </div>

        <div className="bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 px-2.5 py-1 rounded-lg flex items-center gap-1.5 shadow-2xs">
          <FileText className="w-3.5 h-3.5 text-purple-700 dark:text-purple-300" />
          <span className="text-[10px] font-bold text-purple-800 dark:text-purple-300 uppercase tracking-wider">Bills:</span>
          <span className="text-sm font-black text-purple-950 dark:text-purple-100">{billCount}</span>
        </div>

        <div className="bg-primary/10 border border-primary/25 px-3 py-1 rounded-lg flex items-center gap-1.5 shadow-2xs">
          <CircleDollarSign className="w-3.5 h-3.5 text-primary" />
          <span className="text-[10px] font-bold text-primary uppercase tracking-wider">Total Freight:</span>
          <span className="text-sm sm:text-base font-black text-primary">
            ₹{overallTotalFreight.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <>
    {outletContext?.headerSlotEl && createPortal(headerBarSummary, outletContext.headerSlotEl)}
    <div className="h-[calc(100vh-3.75rem)] flex flex-col gap-2.5 p-2.5 sm:p-3.5 mx-auto w-full overflow-hidden">
      {/* Fallback header if no AppLayout header slot exists */}
      {!outletContext?.headerSlotEl && headerBarSummary}

      {/* Compact 2-Row Filter & Action Bar */}
      <div className="bg-card border border-border shadow-sm rounded-xl px-3 py-2 flex flex-col gap-2 shrink-0">
        {/* Row 1: Search + Compact Dropdowns + All/Month/Range Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[170px] max-w-[260px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <input 
              type="text" 
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search Invoice, Transporter..." 
              className="w-full text-xs rounded-lg border border-input pl-8 pr-2.5 py-1.5 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          
          <select 
            value={transporterFilter}
            onChange={(e) => setTransporterFilter(e.target.value)}
            className={`${compactSelectCls} w-[165px]`}
          >
            <option value="ALL">All Transporters ({transporterOptions.length})</option>
            {transporterOptions.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          
          <select 
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`${compactSelectCls} w-[105px]`}
          >
            <option value="ALL">All Status</option>
            <option value="PENDING">PENDING</option>
            <option value="RECEIVED">RECEIVED</option>
          </select>

          <select 
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            className={`${compactSelectCls} w-[118px]`}
          >
            <option value="ALL">All Sizes ({sizeOptions.length})</option>
            {sizeOptions.map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          {/* All / Month / Date Range */}
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/70 border border-border text-[11px]">
              {(['ALL', 'MONTH', 'RANGE'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setDateFilterMode(m);
                    if (m === 'MONTH' && !selectedMonth && availableMonths.length > 0) {
                      setSelectedMonth(availableMonths[0].ym);
                    }
                  }}
                  className={`px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    dateFilterMode === m
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {m === 'ALL' ? 'All Dates' : m === 'MONTH' ? 'Month' : 'Range'}
                </button>
              ))}
            </div>

            {dateFilterMode === 'MONTH' && (
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className={compactSelectCls}
              >
                <option value="">All Months</option>
                {availableMonths.map((m) => (
                  <option key={m.ym} value={m.ym}>
                    {m.label} ({m.count})
                  </option>
                ))}
              </select>
            )}

            {dateFilterMode === 'RANGE' && (
              <div className="inline-flex items-center gap-1 bg-muted/30 px-2 py-1 rounded-lg border border-border text-xs">
                <input 
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none w-[108px]"
                  title="From Date"
                />
                <span className="text-muted-foreground text-[10px] font-bold uppercase">TO</span>
                <input 
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-foreground focus:outline-none w-[108px]"
                  title="To Date"
                />
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Summary Hint + Action Buttons (Single Line) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-border/60">
          <div className="text-[11px] font-semibold text-muted-foreground">
            Showing <b className="text-foreground">{filteredData.length}</b> of <b>{uniqueInvoices.length}</b> bills
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              onClick={() => setIsBulkModalOpen(true)}
              className="inline-flex items-center justify-center px-3 py-1 text-xs font-bold text-primary-foreground bg-primary/90 rounded-lg shadow-sm hover:bg-primary transition-all whitespace-nowrap cursor-pointer"
            >
              <ListPlus className="w-3.5 h-3.5 mr-1" />
              Bulk Entry
            </button>

            <button
              onClick={handleOpenAdd}
              className="inline-flex items-center justify-center px-3 py-1 text-xs font-bold text-primary-foreground bg-primary rounded-lg shadow-sm hover:bg-primary/90 transition-all whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Add Bill
            </button>

            {transporterFilter !== 'ALL' && (
              <button
                onClick={generateTransporterLedgerPDF}
                className="inline-flex items-center justify-center px-2.5 py-1 text-xs font-semibold text-foreground bg-muted border border-border rounded-lg shadow-sm hover:bg-muted/80 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Truck className="w-3.5 h-3.5 mr-1 text-primary" />
                Transporter Ledger
              </button>
            )}

            <ExportButtons 
              data={filteredData} 
              filenamePrefix="FreightCharges"
              title="Freight Charges Report"
              columnMap={{
                'date': 'Date',
                'invoiceNo': 'Invoice No',
                'transporterName': 'Transporter',
                'customerName': 'Customer',
                'place': 'Place',
                'vehicleNo': 'Vehicle No',
                'vehicleSize': 'Vehicle Size',
                'freight': 'Freight (₹)',
                'holding': 'Holding (₹)',
                'point': 'Point (₹)',
                'others': 'Others (₹)',
                'totalFreight': 'Total Freight (₹)',
                'receivingStatus': 'Status'
              }}
            />
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="flex-1 bg-card border border-border shadow-sm rounded-xl overflow-hidden flex flex-col">
        <div className="flex-1 overflow-auto">
          {isLoading ? (
            <div className="p-8 text-center text-muted-foreground">Loading freight records...</div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="text-[10px] text-muted-foreground uppercase bg-secondary/60 border-b border-border sticky top-0 z-10 shadow-sm whitespace-nowrap">
                <tr>
                  <th className="px-2 py-2 font-bold">Date</th>
                  <th className="px-2 py-2 font-bold">Invoice No</th>
                  <th className="px-2 py-2 font-bold">Customer</th>
                  <th className="px-2 py-2 font-bold">Transporter</th>
                  <th className="px-2 py-2 font-bold">Place</th>
                  <th className="px-2 py-2 font-bold">Vehicle</th>
                  <th className="px-2 py-2 font-bold text-right">Freight</th>
                  <th className="px-2 py-2 font-bold text-right">Holding</th>
                  <th className="px-2 py-2 font-bold text-right">Point</th>
                  <th className="px-2 py-2 font-bold text-right">Others</th>
                  <th className="px-2 py-2 font-bold text-right text-primary">Total</th>
                  <th className="px-2 py-2 font-bold text-center">Status</th>
                  <th className="px-2 py-2 font-bold text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredData.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/50 transition-colors bg-card whitespace-nowrap">
                    <td
                      className="px-2 py-1.5 font-medium text-[11px] text-muted-foreground"
                      title={item.date || ''}
                    >
                      {(() => {
                        if (!item.date) return '-';
                        try {
                          return format(new Date(item.date), 'dd/MM/yy');
                        } catch (e) {
                          return '-';
                        }
                      })()}
                    </td>
                    <td className="px-2 py-1.5 font-bold text-foreground max-w-[100px] truncate" title={item.invoiceNo}>
                      {item.invoiceNo}
                    </td>
                    <td className="px-2 py-1.5 font-semibold text-foreground max-w-[130px] truncate" title={item.customerName}>
                      {item.customerName}
                    </td>
                    <td className="px-2 py-1.5 font-medium max-w-[120px] truncate" title={item.transporterName || ''}>
                      {item.transporterName || '-'}
                    </td>
                    <td className="px-2 py-1.5 max-w-[90px] truncate" title={item.place || ''}>
                      {item.place || '-'}
                    </td>
                    <td className="px-2 py-1.5" title={`${item.vehicleNo || '-'} (${item.vehicleSize || '-'})`}>
                      <span className="font-bold text-[11px]">{item.vehicleNo || '-'}</span>
                      {item.vehicleSize && (
                        <span className="text-[10px] text-muted-foreground ml-1">({item.vehicleSize})</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right font-medium">
                      {item.freight ? `₹${item.freight.toLocaleString('en-IN')}` : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-amber-700 dark:text-amber-400">
                      {item.holding ? `₹${item.holding.toLocaleString('en-IN')}` : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right text-purple-700 dark:text-purple-400">
                      {item.point ? `₹${item.point.toLocaleString('en-IN')}` : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {item.others ? `₹${item.others.toLocaleString('en-IN')}` : '-'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-black text-primary text-xs sm:text-sm">
                      ₹{item.totalFreight.toLocaleString('en-IN')}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <span className={`px-1.5 py-0.5 text-[9px] uppercase font-black rounded-full border ${item.receivingStatus === 'RECEIVED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'}`}>
                        {item.receivingStatus}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <div className="inline-flex items-center justify-center gap-1">
                        {/* Edit Button */}
                        <button
                          onClick={() => handleOpenEdit(item)}
                          title="Edit Freight & Vehicle Details"
                          className="p-1 text-muted-foreground hover:text-primary hover:bg-primary/10 rounded transition-colors cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>

                        {/* Mark OK Button */}
                        {item.receivingStatus === 'PENDING' ? (
                          <button
                            onClick={() => handleMarkReceived(item.invoiceNo)}
                            className="px-1.5 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold rounded transition-colors inline-flex items-center gap-0.5 shadow-xs cursor-pointer"
                            title="Mark as Received / OK"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            OK
                          </button>
                        ) : (
                          <span className="text-[10px] font-bold text-emerald-700" title={`Confirmed by ${item.receivingConfirmedBy}`}>
                            ✓
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}

                {filteredData.length > 0 && (
                  <tr className="bg-muted/50 font-black text-foreground border-t-2 border-border/80 whitespace-nowrap">
                    <td colSpan={6} className="px-2 py-2 text-right uppercase tracking-wider text-[10px]">Total (Filtered):</td>
                    <td className="px-2 py-2 text-right">₹{filteredData.reduce((acc, curr) => acc + (curr.freight || 0), 0).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-2 text-right text-amber-700 dark:text-amber-400">₹{filteredData.reduce((acc, curr) => acc + (curr.holding || 0), 0).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-2 text-right text-purple-700 dark:text-purple-400">₹{filteredData.reduce((acc, curr) => acc + (curr.point || 0), 0).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-2 text-right">₹{filteredData.reduce((acc, curr) => acc + (curr.others || 0), 0).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-2 text-right text-primary text-sm">₹{filteredData.reduce((acc, curr) => acc + (curr.totalFreight || 0), 0).toLocaleString('en-IN')}</td>
                    <td colSpan={2}></td>
                  </tr>
                )}

                {filteredData.length === 0 && (
                  <tr>
                    <td colSpan={13} className="px-6 py-12 text-center text-muted-foreground">
                      No freight records found for the current search/filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Edit / Add Freight Modal */}
      <FreightModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={handleModalSuccess}
        initialData={selectedFreightItem}
        transporterOptions={transporterOptions}
        sizeOptions={sizeOptions}
        customerOptions={customerOptions}
        placeOptions={placeOptions}
      />

      {isBulkModalOpen && (
        <BulkFreightModal
          onClose={() => setIsBulkModalOpen(false)}
          onSuccess={handleModalSuccess}
          customerOptions={customerOptions}
          transporterOptions={transporterOptions}
          placeOptions={placeOptions}
        />
      )}

    </div>
    </>
  );
}
