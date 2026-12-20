import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Users, Package, X, CircleDashed, ChevronDown, ChevronUp, Trash2, Edit, FilterX, GitMerge, Lock, Unlock, Eye, Sparkles, Copy } from 'lucide-react';
import { useForm, useFieldArray } from 'react-hook-form';
import { cn, getCustomerDisplayLabel } from '../lib/utils';
import { getCustomers, createCustomer, updateCustomer, deleteCustomer, checkCustomerUsage, migrateCustomer } from '../lib/supabase/customerService';
import { getProducts, createProduct, updateProduct, deleteProduct, checkProductUsage, migrateProduct, bulkUpdateProductCustomers } from '../lib/supabase/productService';
import { getFinishGoods } from '../lib/supabase/finishGoodService';
import { getReels } from '../lib/supabase/reelService';
import { calculateHdpeConsumption } from '../lib/corrugationUtils';
import { lookupPaperSpecRate } from './job-costing/jobCostingService';
import type { Customer, Product, ProductLayer } from '../lib/types/models';
import { useAuth } from '../contexts/AuthContext';
import { isOwnerSalaryAdmin } from '../lib/supabase/salaryRevisionService';
import { SalaryVaultPinGate } from './salary/ConfidentialSalaryVault';
import LegacyProductConfigModal from './master-data/LegacyProductConfigModal';
import RoleGuard from '../components/RoleGuard';
import ExportButtons from '../components/ExportButtons';
import { AddTradingItemModal } from './finish-goods/AddTradingItemModal';

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function MasterData() {
  const [catalogView, setCatalogView] = useState<'active' | 'legacy'>('active');
  const [tab, setTab] = useState<'customers' | 'products'>('customers');
  const [search, setSearch] = useState('');
  
  // Smart Filters State
  const [filterReelSize, setFilterReelSize] = useState('');
  const [filterBF, setFilterBF] = useState('');
  const [filterGSM, setFilterGSM] = useState('');
  const [filterFlute, setFilterFlute] = useState('');
  const [filterCutSize, setFilterCutSize] = useState('');

  // Modal States
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showProductModal,  setShowProductModal]  = useState(false);
  const [showTradingModal,  setShowTradingModal]  = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [mergeData, setMergeData] = useState<{ entity: Customer | Product; type: 'customer' | 'product' } | null>(null);

  // Dependency/Migration State
  const [isCheckingUsage, setIsCheckingUsage] = useState(false);
  const [dependencyData, setDependencyData] = useState<{
    entity: Customer | Product;
    type: 'customer' | 'product';
    usage: any;
  } | null>(null);

  // Bulk Selection State
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
  const [bulkActionCustomer, setBulkActionCustomer] = useState<string>('');
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);

  // RAJIV PAL PIN-protected Legacy Full Config Viewer State (strictly View Only)
  const [isLegacyUnlocked, setIsLegacyUnlocked] = useState(false);
  const [showLegacyPinModal, setShowLegacyPinModal] = useState(false);
  const [viewingLegacyProduct, setViewingLegacyProduct] = useState<any | null>(null);

  const qc = useQueryClient();
  const { data: customers = [], isLoading: loadingC } = useQuery({ 
    queryKey: ['customers'], 
    queryFn: () => getCustomers() as unknown as Promise<Customer[]> 
  });
  const { data: products  = [], isLoading: loadingP } = useQuery({ 
    queryKey: ['products'],  
    queryFn: () => getProducts() as unknown as Promise<Product[]>  
  });
  const { data: finishGoods = [] } = useQuery({ 
    queryKey: ['finishGoods'], 
    queryFn: () => getFinishGoods() as unknown as Promise<any[]> 
  });
  
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole('ADMIN') || user?.email === 'admin@packwell.com' || user?.email === 'packwell@packwell.com';
  const isOwnerUser = isOwnerSalaryAdmin(user);
  const canDelete = isAdmin;
  const showCosting = isAdmin;

  const handleDeleteCustomer = async (customer: Customer) => {
    setIsCheckingUsage(true);
    try {
      const usage = await checkCustomerUsage(customer.id!);
      setIsCheckingUsage(false);
      
      if (usage.total > 0) {
        setDependencyData({ entity: customer, type: 'customer', usage });
        return;
      }
      
      if (!confirm(`Are you sure you want to delete the customer "${customer.name}"?`)) return;
      await deleteCustomer(customer.id!, user?.name);
      qc.invalidateQueries({ queryKey: ['customers'] });
    } catch (err: any) {
      setIsCheckingUsage(false);
      alert(err.message || 'Failed to check or delete customer');
    }
  };

  const handleDeleteProduct = async (product: Product) => {
    setIsCheckingUsage(true);
    try {
      const usage = await checkProductUsage(product.id!);
      setIsCheckingUsage(false);
      
      if (usage.total > 0) {
        setDependencyData({ entity: product, type: 'product', usage });
        return;
      }
      
      if (!confirm(`Are you sure you want to delete the product "${product.itemName}"?`)) return;
      await deleteProduct(product.id!, user?.name);
      qc.invalidateQueries({ queryKey: ['products'] });
    } catch (err: any) {
      setIsCheckingUsage(false);
      alert(err.message || 'Failed to check or delete product');
    }
  };

  // Partition into Active (26/11/2026+) and Legacy catalogs
  const activeCustomers = useMemo(() => customers.filter(c => !c.isLegacy), [customers]);
  const legacyCustomers = useMemo(() => customers.filter(c => c.isLegacy), [customers]);
  const activeProducts = useMemo(() => products.filter(p => !p.isLegacy), [products]);
  const legacyProducts = useMemo(() => products.filter(p => p.isLegacy), [products]);

  const displayedCustomers = catalogView === 'active' ? activeCustomers : legacyCustomers;
  const displayedProducts = catalogView === 'active' ? activeProducts : legacyProducts;

  // Derived Filtering
  const filteredCustomers = useMemo(() => {
    const searchLower = (search || '').toLowerCase().trim();
    let res = displayedCustomers.filter(c => (c?.name || '').toLowerCase().includes(searchLower));
    res.sort((a, b) => {
       const custA = (a.name || '').trim();
       const custB = (b.name || '').trim();
       return custA.localeCompare(custB, undefined, { numeric: true, sensitivity: 'base' });
    });
    return res;
  }, [displayedCustomers, search]);

  const filteredProducts = useMemo(() => {
    const searchLower = (search || '').toLowerCase().trim();
    let filtered = displayedProducts.filter(p => {
      if (!p) return false;
      // General Search
      const itemName = (p.itemName || '').toLowerCase();
      const artworkNo = (p.artworkNo || '').toLowerCase();
      const customerName = (p.customerName || '').toLowerCase();
      
      const searchMatch = !searchLower ||
                          itemName.includes(searchLower) ||
                          artworkNo.includes(searchLower) ||
                          customerName.includes(searchLower);
      
      // Smart Filters
      const matchReelSize = filterReelSize ? Number(p.reelSize) === Number(filterReelSize) : true;
      const matchCutSize = filterCutSize ? Number(p.cutSize) === Number(filterCutSize) : true;
      const matchFlute = filterFlute ? (p.flute || '') === filterFlute : true;
      
      // BF and GSM can be on ANY layer
      const layers = Array.isArray(p.layers) ? p.layers : [];
      const matchBF = filterBF ? layers.some(l => l && String(l.bf || '') === filterBF) : true;
      const matchGSM = filterGSM ? layers.some(l => l && String(l.gsm || '') === filterGSM) : true;

      return searchMatch && matchReelSize && matchCutSize && matchFlute && matchBF && matchGSM;
    });

    const enriched = filtered.map(p => {
      // Find the corresponding finish good to get the latest rate
      const fg = Array.isArray(finishGoods) ? finishGoods.find(fg => fg && fg.productId === p.id) : undefined;
      const customerRate = fg?.rate ? Number(fg.rate) : 0;
      const actualCosting = p.actualCosting ? Number(p.actualCosting) : 0;
      const difference = actualCosting - customerRate;
      return { ...p, customerRate, difference };
    });

    enriched.sort((a, b) => {
      // 1. Negative differences first
      const aNeg = a.difference < 0;
      const bNeg = b.difference < 0;
      if (aNeg && !bNeg) return -1;
      if (!aNeg && bNeg) return 1;

      // 2. Customer Name
      const custA = (a.customerName || '').trim();
      const custB = (b.customerName || '').trim();
      const custDiff = custA.localeCompare(custB, undefined, { numeric: true, sensitivity: 'base' });
      if (custDiff !== 0) return custDiff;

      // 3. Item Name
      const itemA = (a.itemName || '').trim();
      const itemB = (b.itemName || '').trim();
      return itemA.localeCompare(itemB, undefined, { numeric: true, sensitivity: 'base' });
    });

    return enriched;
  }, [displayedProducts, finishGoods, search, filterReelSize, filterBF, filterGSM, filterFlute, filterCutSize]);

  // Unique values for filter dropdowns
  const uniqueReelSizes = Array.from(new Set(displayedProducts.map(p => p?.reelSize).filter((v): v is number => v !== undefined && v !== null && !isNaN(Number(v))))).sort((a,b)=>Number(a)-Number(b));
  const uniqueCutSizes = Array.from(new Set(displayedProducts.map(p => p?.cutSize).filter((v): v is number => v !== undefined && v !== null && !isNaN(Number(v))))).sort((a,b)=>Number(a)-Number(b));
  const uniqueFlutes = Array.from(new Set(displayedProducts.map(p => p?.flute).filter(Boolean)));
  const uniqueBFs = Array.from(new Set(displayedProducts.flatMap(p => (Array.isArray(p?.layers) ? p.layers : []).map(l => l?.bf)).filter(Boolean)));
  const uniqueGSMs = Array.from(new Set(displayedProducts.flatMap(p => (Array.isArray(p?.layers) ? p.layers : []).map(l => l?.gsm)).filter(Boolean))).sort((a,b)=>Number(a)-Number(b));

  const handleEditCustomer = (customer: Customer) => {
    setEditingCustomer(customer);
    setShowCustomerModal(true);
  };

  const handleEditProduct = (product: Product) => {
    setEditingProduct(product);
    setShowProductModal(true);
  };

  const handleCopyProduct = (product: Product) => {
    // Clone all technical specs, reset id and customer so user can assign to another customer
    setEditingProduct({
      ...product,
      id: undefined,
      customerId: '',
      customerName: '',
      artworkNo: product.artworkNo ? `${product.artworkNo}` : '',
    });
    setShowProductModal(true);
  };

  const toggleProductSelection = (id: string) => {
    setSelectedProducts(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedProducts.size === filteredProducts.length) {
      setSelectedProducts(new Set());
    } else {
      setSelectedProducts(new Set(filteredProducts.map(p => p.id!)));
    }
  };

  const handleBulkUpdate = async () => {
    if (!bulkActionCustomer) return;
    if (selectedProducts.size === 0) return;
    if (!confirm(`Are you sure you want to reassign ${selectedProducts.size} product(s) to the new customer? This will also update any connected history.`)) return;

    const targetCustomer = customers.find(c => c.id === bulkActionCustomer);
    if (!targetCustomer) return;

    setIsBulkUpdating(true);
    try {
      await bulkUpdateProductCustomers(Array.from(selectedProducts), { id: targetCustomer.id!, name: targetCustomer.name }, user?.name);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['job_cards'] });
      qc.invalidateQueries({ queryKey: ['purchase_orders'] });
      setSelectedProducts(new Set());
      setBulkActionCustomer('');
      alert(`Successfully updated ${selectedProducts.size} product(s)!`);
    } catch (err: any) {
      alert(err.message || 'Failed to bulk update products');
    } finally {
      setIsBulkUpdating(false);
    }
  };

  return (
    <div className="h-full flex flex-col">
      {/* Catalog Mode Selector: Active (26/11/2026+) vs Legacy (Locked Historical) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-5 p-2 bg-secondary/30 rounded-xl border border-border">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setCatalogView('active');
              setSearch('');
              setSelectedProducts(new Set());
              setIsLegacyUnlocked(false);
              setViewingLegacyProduct(null);
            }}
            className={cn(
              "px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2.5 transition-all shadow-sm",
              catalogView === 'active'
                ? "bg-emerald-600 text-white shadow-emerald-600/30 ring-2 ring-emerald-500/30"
                : "bg-background text-muted-foreground hover:text-foreground hover:bg-secondary/70"
            )}
          >
            <Sparkles className="w-4 h-4 text-emerald-200" />
            <span>Active Master Data (26/11/2026+)</span>
            <span className={cn(
              "text-xs px-2 py-0.5 rounded-full font-extrabold ml-1",
              catalogView === 'active' ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground"
            )}>
              {activeProducts.length} items
            </span>
          </button>

          <button
            onClick={() => { setCatalogView('legacy'); setSearch(''); setSelectedProducts(new Set()); }}
            className={cn(
              "px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2.5 transition-all shadow-sm",
              catalogView === 'legacy'
                ? "bg-amber-700 text-white shadow-amber-700/30 ring-2 ring-amber-600/30"
                : "bg-background text-muted-foreground hover:text-foreground hover:bg-secondary/70"
            )}
          >
            <Lock className="w-4 h-4 text-amber-200" />
            <span>Legacy Master Data (View Only)</span>
            <span className={cn(
              "text-xs px-2 py-0.5 rounded-full font-extrabold ml-1",
              catalogView === 'legacy' ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground"
            )}>
              {legacyProducts.length} items
            </span>
          </button>
        </div>

        <div className="text-xs font-medium text-muted-foreground px-3">
          {catalogView === 'active' ? (
            <span className="text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Naye Job Cards aur transactions sirf is sheet se link honge
            </span>
          ) : (
            <span className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Locked Historical Catalog — View Only (Purana data safe hai)
            </span>
          )}
        </div>
      </div>

      {/* Header & Summary Cards */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {catalogView === 'active' ? 'Active Master Data (2026+)' : 'Legacy Master Data (Pre-2026)'}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {catalogView === 'active' 
              ? 'New verified customers and items starting from 26/11/2026' 
              : 'Historical products and customers preserved for previous records'}
          </p>
        </div>
        <div className="flex gap-4">
          <div 
            onClick={() => { setTab('customers'); setSearch(''); setSelectedProducts(new Set()); }}
            className={cn(
              "px-4 py-3 rounded-lg flex flex-col items-center min-w-[140px] shadow-sm cursor-pointer transition-all hover:scale-105",
              tab === 'customers' 
                ? "bg-primary/20 border-2 border-primary ring-2 ring-primary/20" 
                : "bg-primary/5 border border-primary/20 opacity-70 hover:opacity-100"
            )}
          >
            <span className="text-xs font-bold text-primary uppercase tracking-wider mb-1">
              {catalogView === 'active' ? 'Active Customers' : 'Legacy Customers'}
            </span>
            <span className="text-2xl font-extrabold text-primary leading-none">{displayedCustomers.length}</span>
          </div>
          <div 
            onClick={() => { setTab('products'); setSearch(''); setSelectedProducts(new Set()); }}
            className={cn(
              "px-4 py-3 rounded-lg flex flex-col items-center min-w-[140px] shadow-sm cursor-pointer transition-all hover:scale-105",
              tab === 'products' 
                ? "bg-primary/20 border-2 border-primary ring-2 ring-primary/20" 
                : "bg-primary/5 border border-primary/20 opacity-70 hover:opacity-100"
            )}
          >
            <span className="text-xs font-bold text-primary uppercase tracking-wider mb-1">
              {catalogView === 'active' ? 'Active Products' : 'Legacy Products'}
            </span>
            <span className="text-2xl font-extrabold text-primary leading-none">{displayedProducts.length}</span>
          </div>
        </div>
      </div>

      {/* Table Card */}
      <div className="flex-1 bg-card border border-border shadow-sm rounded-lg overflow-hidden flex flex-col">
        {catalogView === 'legacy' && (
          <div className="mx-4 mt-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Yeh purana historical master data hai (Pre-26/11/2026). Naye Job Cards me yeh data nahi aayega. Kisi bhi record ko edit ya delete nahi kiya ja sakta.</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <span className="bg-amber-200/80 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100 px-2.5 py-1 rounded text-[11px] font-bold">
                LOCKED / VIEW ONLY
              </span>
              {isOwnerUser && (
                isLegacyUnlocked ? (
                  <>
                    <span className="bg-emerald-600 text-white px-2.5 py-1 rounded text-[11px] font-bold inline-flex items-center gap-1">
                      <Unlock className="w-3 h-3" />
                      Full Config Unlocked
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsLegacyUnlocked(false);
                        setViewingLegacyProduct(null);
                      }}
                      className="bg-slate-800 hover:bg-slate-900 text-white px-2.5 py-1 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      title="Lock Legacy Full Config"
                    >
                      <Lock className="w-3 h-3" />
                      Lock
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowLegacyPinModal(true)}
                    className="p-1.5 rounded bg-amber-200/70 hover:bg-amber-300/80 text-amber-950 transition-colors cursor-pointer"
                    title="Unlock Legacy Full Configuration (PIN)"
                  >
                    <Lock className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
          </div>
        )}
        
        {/* Top Controls */}
        <div className="p-4 border-b border-border space-y-4">
          <div className="flex flex-col md:flex-row justify-between gap-4 items-start md:items-center">
            
            <div className="flex gap-4 items-center w-full max-w-2xl">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <input
                  type="text"
                  placeholder={tab === 'customers' ? 'Search customers...' : 'Search products by name or artwork...'}
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-9 pr-4 py-2 w-full text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
              
              {/* Customer Filter (Phase 19.2) for Products */}
              {tab === 'products' && (
                <div className="flex-1 flex gap-4 items-center">
                  <select 
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="px-3 py-2 w-full text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="">-- All Customers --</option>
                    {displayedCustomers.map(c => <option key={c.id} value={c.name}>{getCustomerDisplayLabel(c, displayedCustomers)}</option>)}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <ExportButtons 
                data={tab === 'customers' ? filteredCustomers : filteredProducts.map(p => ({
                  ...p,
                  paper: (p as any).paper || (Array.isArray(p?.layers) ? p.layers.length : '')
                }))} 
                filenamePrefix={tab === 'customers' ? `${catalogView === 'active' ? 'Active' : 'Legacy'}_Customers` : `${catalogView === 'active' ? 'Active' : 'Legacy'}_Products`}
                title={tab === 'customers' ? `${catalogView === 'active' ? 'Active' : 'Legacy'} Customer Directory` : `${catalogView === 'active' ? 'Active' : 'Legacy'} Product Master`}
                columnMap={tab === 'customers' ? {
                  'name': 'Customer Name',
                  'createdAt': 'Added On'
                } : {
                  'customerName': 'Customer Name',
                  'itemName': 'Item Name',
                  'artworkNo': 'Artwork No',
                  'reelSize': 'Reel Size',
                  'cutSize': 'Cut Size',
                  'paper': 'Paper',
                  'ply': 'Ply',
                  'flute': 'Flute'
                }}
              />
              {catalogView === 'active' && (
                <>
                  {tab === 'customers' ? (
                    <button
                      onClick={() => {
                        setEditingCustomer(null);
                        setShowCustomerModal(true);
                      }}
                      className="bg-primary text-primary-foreground px-4 py-2 flex items-center text-sm font-medium rounded-md shadow hover:bg-primary/90 transition-colors"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      Add Customer
                    </button>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setShowTradingModal(true);
                        }}
                        className="bg-secondary text-secondary-foreground border border-border px-4 py-2 flex items-center text-sm font-medium rounded-md shadow-sm hover:bg-secondary/80 transition-colors"
                      >
                        <Plus className="w-4 h-4 mr-2" />
                        Trading Item
                      </button>
                      <button
                        onClick={() => {
                          setEditingProduct(null);
                          setShowProductModal(true);
                        }}
                        className="bg-primary text-primary-foreground px-4 py-2 flex items-center text-sm font-medium rounded-md shadow hover:bg-primary/90 transition-colors"
                      >
                        <Plus className="w-4 h-4 mr-2" />
                        Add Product
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          
          {/* Customer Specific Product Count (Phase 19.2) */}
          {tab === 'products' && search && customers.some(c => (c?.name || '').toLowerCase() === search.toLowerCase()) && (
            <div className="bg-secondary/30 px-4 py-3 rounded-md border border-border flex gap-8 items-center max-w-fit shadow-sm">
               <div>
                 <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider block mb-0.5">Selected Customer</span>
                 <span className="font-extrabold text-foreground text-sm">{search}</span>
               </div>
               <div className="bg-primary/10 border border-primary/20 px-3 py-1.5 rounded-md flex flex-col items-center justify-center">
                 <span className="text-[10px] font-bold text-primary uppercase tracking-wider mb-0.5">Found</span>
                 <span className="font-extrabold text-primary text-lg leading-none">{filteredProducts.length}</span>
               </div>
            </div>
          )}

          {/* Smart Filters (Products Only) */}
          {tab === 'products' && (
            <div className="flex flex-wrap gap-3 items-center bg-secondary/30 p-3 rounded-lg border border-border/50">
              <span className="text-xs font-semibold uppercase text-muted-foreground mr-1">Smart Filters:</span>
              
              <select className="text-sm rounded border border-input bg-background px-2 py-1.5 focus:ring-1 focus:ring-ring" 
                      value={filterReelSize} onChange={e => setFilterReelSize(e.target.value)}>
                <option value="">All Reel Sizes</option>
                {uniqueReelSizes.map(v => <option key={v} value={v}>{v}"</option>)}
              </select>

              <select className="text-sm rounded border border-input bg-background px-2 py-1.5 focus:ring-1 focus:ring-ring" 
                      value={filterCutSize} onChange={e => setFilterCutSize(e.target.value)}>
                <option value="">All Cut Sizes</option>
                {uniqueCutSizes.map(v => <option key={v} value={v}>{v}"</option>)}
              </select>

              <select className="text-sm rounded border border-input bg-background px-2 py-1.5 focus:ring-1 focus:ring-ring" 
                      value={filterBF} onChange={e => setFilterBF(e.target.value)}>
                <option value="">All BF</option>
                {uniqueBFs.map(v => <option key={v} value={v}>{v} BF</option>)}
              </select>

              <select className="text-sm rounded border border-input bg-background px-2 py-1.5 focus:ring-1 focus:ring-ring" 
                      value={filterGSM} onChange={e => setFilterGSM(e.target.value)}>
                <option value="">All GSM</option>
                {uniqueGSMs.map(v => <option key={v} value={v}>{v} GSM</option>)}
              </select>

              <select className="text-sm rounded border border-input bg-background px-2 py-1.5 focus:ring-1 focus:ring-ring" 
                      value={filterFlute} onChange={e => setFilterFlute(e.target.value)}>
                <option value="">All Flutes</option>
                {uniqueFlutes.map(v => <option key={v} value={v}>{v}</option>)}
              </select>

              {(filterReelSize || filterBF || filterGSM || filterFlute || filterCutSize) && (
                <button 
                  onClick={() => { setFilterReelSize(''); setFilterBF(''); setFilterGSM(''); setFilterFlute(''); setFilterCutSize(''); }}
                  className="ml-auto flex items-center text-xs text-destructive hover:bg-destructive/10 px-2 py-1.5 rounded transition-colors"
                >
                  <FilterX className="w-3.5 h-3.5 mr-1" /> Clear Filters
                </button>
              )}
            </div>
          )}

          {/* Bulk Actions Bar */}
          {tab === 'products' && selectedProducts.size > 0 && (
            <div className="bg-primary/10 p-3 rounded-lg border border-primary/20 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold text-primary">
                {selectedProducts.size} Product(s) Selected
              </div>
              <div className="flex gap-2 items-center">
                <select
                  value={bulkActionCustomer}
                  onChange={e => setBulkActionCustomer(e.target.value)}
                  className="text-sm rounded-md border border-input px-3 py-1.5 bg-background focus:outline-none focus:ring-1 focus:ring-ring min-w-[200px]"
                >
                  <option value="">-- Select New Customer --</option>
                  {displayedCustomers.map(c => (
                    <option key={c.id} value={c.id!}>{getCustomerDisplayLabel(c, displayedCustomers)}</option>
                  ))}
                </select>
                <button
                  onClick={handleBulkUpdate}
                  disabled={!bulkActionCustomer || isBulkUpdating}
                  className="bg-primary text-primary-foreground px-4 py-1.5 text-sm font-medium rounded-md shadow hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {isBulkUpdating ? 'Updating...' : 'Apply to Selected'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto">
          {tab === 'customers' ? (
            <CustomersTable 
              data={filteredCustomers} 
              products={displayedProducts} 
              isLoading={loadingC} 
              onEdit={isAdmin && catalogView === 'active' ? handleEditCustomer : undefined} 
              onDelete={canDelete && catalogView === 'active' ? handleDeleteCustomer : undefined} 
              onMerge={canDelete && catalogView === 'active' ? (c) => setMergeData({ entity: c, type: 'customer' }) : undefined} 
            />
          ) : (
            <ProductsTable 
              data={filteredProducts} 
              isLoading={loadingP} 
              onEdit={isAdmin && catalogView === 'active' ? handleEditProduct : undefined} 
              onCopy={catalogView === 'active' ? handleCopyProduct : undefined}
              onDelete={canDelete && catalogView === 'active' ? handleDeleteProduct : undefined}
              onMerge={canDelete && catalogView === 'active' ? (p) => setMergeData({ entity: p, type: 'product' }) : undefined}
              onViewFullConfig={catalogView === 'legacy' && isOwnerUser && isLegacyUnlocked ? (p) => setViewingLegacyProduct(p) : undefined}
              selectedProducts={catalogView === 'active' ? selectedProducts : undefined}
              onToggleSelect={toggleProductSelection}
              onToggleSelectAll={toggleSelectAll}
              showCosting={catalogView === 'active' ? showCosting : false}
            />
          )}
        </div>
      </div>

      {/* Modals */}
      {showCustomerModal && (
        <CustomerModal
          customer={editingCustomer}
          customers={displayedCustomers}
          onClose={() => { setShowCustomerModal(false); setEditingCustomer(null); }}
          onSuccess={() => { setShowCustomerModal(false); setEditingCustomer(null); qc.invalidateQueries({ queryKey: ['customers'] }); }}
        />
      )}
      {showProductModal && (
        <ProductModal
          product={editingProduct}
          customers={activeCustomers}
          activeProducts={activeProducts}
          onClose={() => { setShowProductModal(false); setEditingProduct(null); }}
          onSuccess={() => { setShowProductModal(false); setEditingProduct(null); qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['customers'] }); }}
        />
      )}
      {showTradingModal && (
        <AddTradingItemModal
          onClose={() => setShowTradingModal(false)}
          onSuccess={() => { setShowTradingModal(false); qc.invalidateQueries({ queryKey: ['products'] }); }}
        />
      )}
      {mergeData && (
        <MergeModal
          data={mergeData}
          customers={displayedCustomers}
          products={displayedProducts}
          onClose={() => setMergeData(null)}
          onSuccess={() => {
            setMergeData(null);
            qc.invalidateQueries({ queryKey: ['customers'] });
            qc.invalidateQueries({ queryKey: ['products'] });
          }}
        />
      )}
      {dependencyData && (
        <DependencyModal
          data={dependencyData}
          customers={displayedCustomers}
          products={displayedProducts}
          onClose={() => setDependencyData(null)}
          onSuccess={() => {
            setDependencyData(null);
            qc.invalidateQueries({ queryKey: ['customers'] });
            qc.invalidateQueries({ queryKey: ['products'] });
          }}
        />
      )}
      {isCheckingUsage && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/20 backdrop-blur-sm">
           <div className="bg-card p-6 rounded-lg shadow-xl flex items-center gap-3">
             <CircleDashed className="w-6 h-6 animate-spin text-primary" />
             <span className="font-medium">Checking usages...</span>
           </div>
        </div>
      )}

      {/* Owner PIN Unlock Modal for Legacy Full Config */}
      {isOwnerUser && showLegacyPinModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card w-full max-w-md rounded-xl border border-border shadow-2xl p-5">
            <SalaryVaultPinGate
              compactTitle="Unlock Legacy Full Configuration"
              onUnlocked={() => {
                setIsLegacyUnlocked(true);
                setShowLegacyPinModal(false);
              }}
              onCancel={() => setShowLegacyPinModal(false)}
            />
          </div>
        </div>
      )}

      {/* Read-Only Full Configuration Modal for Legacy Products */}
      {isOwnerUser && isLegacyUnlocked && viewingLegacyProduct && (
        <LegacyProductConfigModal
          product={viewingLegacyProduct}
          onClose={() => setViewingLegacyProduct(null)}
        />
      )}
    </div>
  );
}

// ─── Customer Products Modal ──────────────────────────────────────────────────
function CustomerProductsModal({ customer, products, onClose }: { customer: Customer; products: Product[]; onClose: () => void }) {
  const custProducts = products.filter(p => p.customerId === customer.id || p.customerName === customer.name);
  
  const sorted = [...custProducts].sort((a, b) => {
    return (a.itemName || '').trim().localeCompare((b.itemName || '').trim(), undefined, { numeric: true, sensitivity: 'base' });
  });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-4xl rounded-xl shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-xl font-bold text-foreground">
            Products for {customer.name} ({sorted.length})
          </h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-auto p-4">
          <table className="w-full text-sm text-left border border-border">
            <thead className="bg-secondary text-xs uppercase font-medium text-muted-foreground sticky top-0">
              <tr>
                <th className="px-4 py-2 border-b">#</th>
                <th className="px-4 py-2 border-b">Item Name</th>
                <th className="px-4 py-2 border-b">Ply / Flute</th>
                <th className="px-4 py-2 border-b">Size (L×W×H)</th>
                <th className="px-4 py-2 border-b">Reel Size</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr><td colSpan={5} className="text-center p-4">No products found</td></tr>
              ) : (
                sorted.map((p, i) => (
                  <tr key={p.id} className="border-b border-border/50 hover:bg-muted/50">
                    <td className="px-4 py-2">{i + 1}</td>
                    <td className="px-4 py-2 font-semibold">{p.itemName || '-'}</td>
                    <td className="px-4 py-2">{p.ply ? `${p.ply} Ply ${p.flute ? `/ ${p.flute}` : ''}` : '-'}</td>
                    <td className="px-4 py-2">{p.length && p.width && p.height ? `${p.length}×${p.width}×${p.height}` : '-'}</td>
                    <td className="px-4 py-2">{p.reelSize ? `${p.reelSize}"` : '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Customers Table ──────────────────────────────────────────────────────────
function CustomersTable({ data, products, isLoading, onEdit, onDelete, onMerge }: { data: Customer[]; products: Product[]; isLoading: boolean, onEdit?: (c: Customer) => void, onDelete?: (c: Customer) => void, onMerge?: (c: Customer) => void }) {
  const [selectedCustomerForProducts, setSelectedCustomerForProducts] = useState<Customer | null>(null);

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>;
  return (
    <>
    <table className="w-full text-sm text-left">
      <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0 z-10">
        <tr>
          <th className="px-6 py-3 font-medium">#</th>
          <th className="px-6 py-3 font-medium">Customer Name</th>
          <th className="px-6 py-3 font-medium">Items Created</th>
          <th className="px-6 py-3 font-medium">Created At</th>
          <th className="px-6 py-3 font-medium text-right">Actions</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {data.map((c, i) => (
          <tr key={c.id} className="hover:bg-muted/50 transition-colors group">
            <td className="px-6 py-4 text-muted-foreground">{i + 1}</td>
            <td className="px-6 py-4 font-semibold text-foreground">{c.name}</td>
            <td className="px-6 py-4">
              {(() => {
                const count = products.filter(p => p.customerId === c.id || p.customerName === c.name).length;
                return (
                  <button 
                     onClick={() => setSelectedCustomerForProducts(c)}
                     className="text-primary font-bold hover:underline"
                  >
                    {count}
                  </button>
                );
              })()}
            </td>
            <td className="px-6 py-4 text-muted-foreground">
              {c.createdAt ? new Date(c.createdAt?.toDate ? c.createdAt.toDate() : c.createdAt).toLocaleDateString('en-IN') : 'N/A'}
            </td>
            <td className="px-6 py-4 text-right flex justify-end gap-2">
              <RoleGuard requireRole="ADMIN">
                {onMerge && (
                  <button onClick={() => onMerge(c)} className="text-orange-500 hover:bg-orange-500/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100" title="Merge">
                    <GitMerge className="w-4 h-4" />
                  </button>
                )}
                {onEdit && (
                  <button onClick={() => onEdit(c)} className='text-primary hover:bg-primary/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100' title='Edit'>
                    <Edit className='w-4 h-4' />
                  </button>
                )}
              </RoleGuard>
              {onDelete && (
                <button onClick={() => onDelete(c)} className="text-destructive hover:bg-destructive/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100" title="Delete">
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </td>
          </tr>
        ))}
        {data.length === 0 && (
          <tr>
            <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground">
              <Users className="w-12 h-12 mx-auto text-muted mb-3" />
              <p>No customers found.</p>
            </td>
          </tr>
        )}
      </tbody>
    </table>
    {selectedCustomerForProducts && (
      <CustomerProductsModal
        customer={selectedCustomerForProducts}
        products={products}
        onClose={() => setSelectedCustomerForProducts(null)}
      />
    )}
    </>
  );
}

// ─── Products Table ───────────────────────────────────────────────────────────
function ProductsTable({
  data, isLoading, onEdit, onCopy, onDelete, onMerge, onViewFullConfig,
  selectedProducts, onToggleSelect, onToggleSelectAll, showCosting
}: {
  data: any[]; isLoading: boolean, onEdit?: (p: Product) => void, onCopy?: (p: Product) => void, onDelete?: (p: Product) => void, onMerge?: (p: Product) => void, onViewFullConfig?: (p: any) => void,
  selectedProducts?: Set<string>, onToggleSelect?: (id: string) => void, onToggleSelectAll?: () => void, showCosting?: boolean
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  
  if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>;
  return (
    <table className="w-full text-sm text-left">
      <thead className="text-xs text-muted-foreground uppercase bg-secondary/50 border-b border-border sticky top-0 z-10">
        <tr>
          {selectedProducts && (
            <th className="px-4 py-3 font-medium w-10">
              <input 
                type="checkbox" 
                className="rounded border-input text-primary focus:ring-primary w-4 h-4"
                checked={data.length > 0 && selectedProducts.size === data.length}
                onChange={onToggleSelectAll}
              />
            </th>
          )}
          <th className="px-6 py-3 font-medium">Artwork No</th>
          <th className="px-6 py-3 font-medium">Item Name</th>
          <th className="px-6 py-3 font-medium">Customer</th>
          <th className="px-6 py-3 font-medium">Size (L×W×H)</th>
          <th className="px-6 py-3 font-medium">Ply / Flute</th>
          <th className="px-6 py-3 font-medium">Reel / Cut</th>
          {showCosting && (
            <>
              <th className="px-6 py-3 font-medium">Actual Costing</th>
              <th className="px-6 py-3 font-medium">Customer Rate</th>
              <th className="px-6 py-3 font-medium">Difference</th>
            </>
          )}
          <th className="px-6 py-3 font-medium">Details</th>
          <th className="px-6 py-3 font-medium text-right">Actions</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {data.map((p: any) => (
          <React.Fragment key={p.id}>
            <tr className={cn("transition-colors group", selectedProducts?.has(p.id!) ? "bg-primary/5" : "hover:bg-muted/50")}>
              {selectedProducts && (
                <td className="px-4 py-4">
                  <input 
                    type="checkbox" 
                    className="rounded border-input text-primary focus:ring-primary w-4 h-4 cursor-pointer"
                    checked={selectedProducts.has(p.id!)}
                    onChange={() => onToggleSelect && onToggleSelect(p.id!)}
                  />
                </td>
              )}
              <td className="px-6 py-4 font-bold text-primary">{p.artworkNo || '-'}</td>
              <td className="px-6 py-4">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {onEdit ? (
                    <button onClick={() => onEdit(p)} className='font-semibold text-primary hover:underline text-left'>
                      {p.itemName || '-'}
                    </button>
                  ) : onViewFullConfig ? (
                    <button onClick={() => onViewFullConfig(p)} className='font-semibold text-primary hover:underline text-left' title='View Full Configuration'>
                      {p.itemName || '-'}
                    </button>
                  ) : (
                    <span className='font-semibold text-foreground'>{p.itemName || '-'}</span>
                  )}
                  {(p.isTrading || (!p.layers?.length && !p.ply)) && (
                    <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300">
                      TRADING
                    </span>
                  )}
                </div>
              </td>
              <td className="px-6 py-4 text-muted-foreground">{p.customerName || '-'}</td>
              <td className="px-6 py-4">{p.length && p.width && p.height ? `${p.length}×${p.width}×${p.height}` : '-'}</td>
              <td className="px-6 py-4">{p.ply ? `${p.ply} Ply ${p.flute ? `/ ${p.flute}` : ''}` : '-'}</td>
              <td className="px-6 py-4">{p.reelSize || p.cutSize ? `${p.reelSize || '-'}" / ${p.cutSize || '-'}"` : '-'}</td>
              {showCosting && (
                <>
                  <td className="px-6 py-4 font-medium">₹{Number(p.actualCosting || 0).toFixed(3)}</td>
                  <td className="px-6 py-4 font-medium">₹{Number(p.customerRate || 0).toFixed(3)}</td>
                  <td className={cn("px-6 py-4 font-bold", p.difference < 0 ? "text-destructive" : p.difference > 0 ? "text-green-600 dark:text-green-400" : "")}>
                    {p.difference > 0 ? '+' : ''}₹{Number(p.difference || 0).toFixed(3)}
                  </td>
                </>
              )}
              <td className="px-6 py-4">
                <button
                  onClick={() => setExpanded(expanded === p.id ? null : p.id!)}
                  className="flex items-center text-xs text-primary hover:underline"
                >
                  {expanded === p.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span className="ml-1">Layers ({Array.isArray(p.layers) ? p.layers.length : 0})</span>
                </button>
              </td>
              <td className="px-6 py-4 text-right flex justify-end gap-2">
                {onViewFullConfig && (
                  <button
                    type="button"
                    onClick={() => onViewFullConfig(p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 transition-colors cursor-pointer"
                    title="View Full Item Configuration (Read-Only)"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Full Config</span>
                  </button>
                )}
                {onCopy && (
                  <button 
                    onClick={() => onCopy(p)} 
                    className="text-blue-500 hover:bg-blue-500/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100" 
                    title="Copy specs to another customer"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                )}
                <RoleGuard requireRole="ADMIN">
                  {onMerge && (
                    <button onClick={() => onMerge(p)} className="text-orange-500 hover:bg-orange-500/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100" title="Merge">
                      <GitMerge className="w-4 h-4" />
                    </button>
                  )}
                  {onEdit && (
                    <button onClick={() => onEdit(p)} className='text-primary hover:bg-primary/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100' title='Edit'>
                      <Edit className='w-4 h-4' />
                    </button>
                  )}
                </RoleGuard>
                {onDelete && (
                  <button onClick={() => onDelete(p)} className="text-destructive hover:bg-destructive/10 p-2 rounded-md transition-colors opacity-0 group-hover:opacity-100" title="Delete">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </td>
            </tr>
            {expanded === p.id && Array.isArray(p.layers) && p.layers.length > 0 && (
              <tr>
                <td colSpan={selectedProducts ? (showCosting ? 12 : 9) : (showCosting ? 11 : 8)} className="px-6 py-3 bg-secondary/30 border-b border-border/50 shadow-inner">
                  <div className="flex gap-4">
                    <div className="flex-1">
                      <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Paper Layers</div>
                      <div className="flex gap-3 flex-wrap">
                        {p.layers.map((l: any, i: number) => (
                          <div key={i} className="bg-card border border-border rounded-md px-3 py-2 text-xs shadow-sm">
                            <span className="font-semibold text-foreground">{l?.layerName || `Layer ${i+1}`}</span>
                            {l?.paperType && <span className="ml-2 text-muted-foreground">{l.paperType}</span>}
                            {l?.bf && <span className="ml-2 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 px-1.5 py-0.5 rounded">BF: {l.bf}</span>}
                            {l?.gsm && <span className="ml-2 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 px-1.5 py-0.5 rounded">GSM: {l.gsm}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                    {(p.specialRequirement || p.packing) && (
                      <div className="w-64 border-l border-border/50 pl-4">
                        {p.packing && <div className="text-xs mb-1"><span className="font-semibold text-muted-foreground">Packing:</span> {p.packing}</div>}
                        {p.specialRequirement && <div className="text-xs"><span className="font-semibold text-muted-foreground">Special:</span> {p.specialRequirement}</div>}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </React.Fragment>
        ))}
        {data.length === 0 && (
          <tr>
            <td colSpan={selectedProducts ? (showCosting ? 12 : 9) : (showCosting ? 11 : 8)} className="px-6 py-12 text-center text-muted-foreground">
              <Package className="w-12 h-12 mx-auto text-muted mb-3" />
              <p>No products found matching filters.</p>
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

// ─── Customer Modal ───────────────────────────────────────────────────────────
export function CustomerModal({ customer, customers, onClose, onSuccess }: { customer: Customer | null; customers: Customer[]; onClose: () => void; onSuccess: (newId?: string) => void }) {
  const { user } = useAuth();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<{ name: string }>({
    defaultValues: customer ? { name: customer.name } : {}
  });

  const onSubmit = async (data: { name: string }) => {
    try {
      // Adding a new customer: warn (but don't block) if the same name already exists,
      // so we never silently create another accidental duplicate.
      if (!customer?.id) {
        const normalized = data.name.trim().toLowerCase();
        const existing = customers.filter(c => (c.name || '').trim().toLowerCase() === normalized);
        if (existing.length > 0) {
          const proceed = confirm(
            `A customer named "${data.name.trim()}" already exists (${existing.length} record${existing.length > 1 ? 's' : ''} found).\n\n` +
            `Create another customer with this same name anyway?`
          );
          if (!proceed) return;
        }
      }

      let savedId = customer?.id;
      if (customer?.id) {
        await updateCustomer(customer.id, data.name, user?.name);
      } else {
        savedId = await createCustomer(data.name, user?.name);
      }
      onSuccess(savedId);
    } catch (err: any) {
      alert(err.message || 'Failed to save customer');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-md rounded-xl shadow-2xl">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-xl font-bold text-foreground flex items-center">
            <Users className="w-5 h-5 mr-2 text-primary" /> {customer ? 'Edit Customer' : 'Add Customer'}
          </h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="p-6 space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Customer Name <span className="text-destructive">*</span></label>
            <input
              {...register('name', { required: 'Name is required' })}
              className="w-full text-sm rounded-md border border-input px-3 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              placeholder="e.g. Shakti Foods Ltd."
            />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-md border border-input bg-background hover:bg-secondary transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={isSubmitting} className="px-6 py-2 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors flex items-center">
              {isSubmitting && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              {customer ? 'Update' : 'Save'} Customer
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Product Modal ─────────────────────────────────────────────────────────────
type ProductForm = Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy' | 'isArchived'>;

export function ProductModal({
  product,
  customers,
  activeProducts = [],
  onClose,
  onSuccess
}: {
  product: Product | null;
  customers: Customer[];
  activeProducts?: Product[];
  onClose: () => void;
  onSuccess: (newId?: string) => void;
}) {
  const { user } = useAuth();
  const [showInlineCustomerModal, setShowInlineCustomerModal] = useState(false);
  const [modalCustomers, setModalCustomers] = useState<Customer[]>(customers);

  React.useEffect(() => {
    setModalCustomers(customers.filter(c => !c.isLegacy));
  }, [customers]);

  // Extract strictly Active Master Data (26/11/2026+) suggestions for headers
  const activeArtworkNos = useMemo(() => {
    return Array.from(new Set((activeProducts || []).map(p => (p.artworkNo || '').trim()).filter(Boolean))).sort();
  }, [activeProducts]);

  const activeItemNames = useMemo(() => {
    return Array.from(new Set((activeProducts || []).map(p => (p.itemName || '').trim()).filter(Boolean))).sort();
  }, [activeProducts]);

  const activeColors = useMemo(() => {
    const list = (activeProducts || []).map(p => (p.color || '').trim()).filter(Boolean);
    const set = new Set(list);
    if (set.size === 0) {
      ['BLACK', 'BROWN', 'NATURAL', 'WHITE', 'YELLOW', 'PLAIN'].forEach(c => set.add(c));
    }
    return Array.from(set).sort();
  }, [activeProducts]);

  const activePackings = useMemo(() => {
    const list = (activeProducts || []).map(p => (p.packing || '').trim()).filter(Boolean);
    const set = new Set(list);
    if (set.size === 0) {
      ['Bundle of 25', 'Bundle of 50', 'Bundle of 100', 'Pallet', 'Strapping'].forEach(p => set.add(p));
    }
    return Array.from(set).sort();
  }, [activeProducts]);

  const activePinQtys = useMemo(() => {
    const set = new Set<string>();
    ['0', '2', '4', '6', '8', '10', '12'].forEach(v => set.add(v));
    (activeProducts || []).forEach(p => {
      if (p.pinQty !== undefined && p.pinQty !== null && String(p.pinQty).trim() !== '') {
        set.add(String(p.pinQty));
      }
    });
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [activeProducts]);

  const activeBoxTypes = useMemo(() => {
    const list = (activeProducts || []).map(p => (p.boxType || '').trim()).filter(Boolean);
    const set = new Set(list);
    if (set.size === 0) {
      ['Universal', 'RSC', 'Die Cut', 'Lock Bottom', 'Telescopic', 'Tray'].forEach(b => set.add(b));
    }
    return Array.from(set).sort();
  }, [activeProducts]);

  const { register, handleSubmit, control, watch, setValue, formState: { errors, isSubmitting } } = useForm<ProductForm>({
    defaultValues: product ? { ...product } : { ply: 3, ups: 1, pinQty: 0, layers: [] }
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'layers' });

  const plyValue = Number(watch('ply') || 0);
  const watchedReelSize = Number(watch('reelSize') || 0);
  const watchedCutSize = Number(watch('cutSize') || 0);
  const watchedUps = Number(watch('ups') || 1) || 1;
  const watchedLayers = watch('layers') || [];
  const hasAnyHdpeLayer = watchedLayers.some((l) => l?.paperType === 'HDPE');

  const { data: hdpeInventoryReels = [] } = useQuery({
    queryKey: ['reels'],
    queryFn: () => getReels(),
    enabled: hasAnyHdpeLayer,
  });

  const liveHdpeRatePerMtr = useMemo(() => {
    if (!hasAnyHdpeLayer || !hdpeInventoryReels.length) return 0;
    return lookupPaperSpecRate(90, '', 'HDPE', hdpeInventoryReels, watchedReelSize);
  }, [hasAnyHdpeLayer, hdpeInventoryReels, watchedReelSize]);

  const liveHdpePreview = useMemo(() => {
    if (!hasAnyHdpeLayer || watchedCutSize <= 0) return null;
    return calculateHdpeConsumption(watchedCutSize, watchedUps, 1, watchedReelSize, liveHdpeRatePerMtr);
  }, [hasAnyHdpeLayer, watchedCutSize, watchedUps, watchedReelSize, liveHdpeRatePerMtr]);

  React.useEffect(() => {
    if (plyValue) {
      const currentLayers = fields.length;
      if (plyValue > currentLayers) {
        const layersToAdd = [];
        for (let i = currentLayers; i < plyValue; i++) {
          let type = 'Liner';
          if (i % 2 !== 0) type = 'Fluting Medium';
          else if (i === 0) type = 'Top Liner';
          else if (i === plyValue - 1) type = 'Bottom Liner';
          else if (plyValue === 5 && i === 2) type = 'Centre Liner';
          
          const defaultPaper = i % 2 === 0 ? 'VK' : 'SK'; // Liners (Even index) get VK, Flutes (Odd index) get SK
          layersToAdd.push({ layerName: type, paperType: defaultPaper, bf: '', gsm: 0 });
        }
        append(layersToAdd);
      } else if (plyValue < currentLayers) {
        const indexesToRemove = [];
        for (let i = currentLayers - 1; i >= plyValue; i--) {
          indexesToRemove.push(i);
        }
        remove(indexesToRemove);
      }
    }
  }, [plyValue]); // intentionally omitting fields.length to avoid infinite loop on mount

  const onSubmit = async (data: ProductForm) => {
    try {
      // Find customer name to denormalize
      const customer = modalCustomers.find(c => c.id === data.customerId);
      if (!customer) throw new Error("Customer not found. Please select or create a customer.");

      const enrichedData = {
        ...data,
        customerName: customer.name,
        length: Number(data.length), width: Number(data.width), height: Number(data.height),
        ply: Number(data.ply), reelSize: Number(data.reelSize), cutSize: Number(data.cutSize),
        pinQty: Number(data.pinQty || 0), ups: Number(data.ups || 1),
        creasing: data.creasing || '',
        pinType: data.pinType || '',
        pinPasting: data.pinType || data.pinPasting || '',
        actualCosting: data.actualCosting ? Number(data.actualCosting) : undefined,
        layers: data.layers.map(l => {
          const isHdpe = l.paperType === 'HDPE';
          return {
            ...l,
            bf: isHdpe ? '' : l.bf,
            gsm: isHdpe ? 90 : (l.gsm ? Number(l.gsm) : undefined),
            unit: isHdpe ? 'Mtr' : 'Kg'
          };
        })
      };

      let savedId = product?.id;
      if (product?.id) {
        await updateProduct(product.id, enrichedData, user?.name);
      } else {
        savedId = await createProduct(enrichedData, user?.name);
      }
      onSuccess(savedId);
    } catch (err: any) {
      alert(err.message || 'Failed to save product');
    }
  };

  const inputCls = "w-full text-sm rounded-md border border-input px-3 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-ring";
  const labelCls = "text-sm font-medium text-foreground";

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 overflow-auto">
        <div className="bg-card w-full max-w-4xl rounded-xl shadow-2xl my-4 flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="flex items-center justify-between p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground flex items-center">
              <Package className="w-5 h-5 mr-2 text-primary" /> {product?.id ? 'Edit Product' : 'Add New Product'}
            </h2>
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>

          <form id="product-form" onSubmit={handleSubmit(onSubmit)} className="flex-1 overflow-y-auto" autoComplete="off">
            <div className="p-6 space-y-8">

              {/* Basic Info */}
              <div className="bg-secondary/20 p-5 rounded-xl border border-border/50">
                <h3 className="text-sm font-semibold text-primary uppercase tracking-wider mb-4 flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Basic Information</h3>
                <div className="grid grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label className={labelCls}>Artwork No <span className="text-destructive">*</span></label>
                    <input 
                      {...register('artworkNo', { required: true })} 
                      list="active-artworks-list"
                      autoComplete="off"
                      className={inputCls} 
                      placeholder="e.g. ART-001" 
                    />
                    <datalist id="active-artworks-list">
                      {activeArtworkNos.map(art => <option key={art} value={art} />)}
                    </datalist>
                  </div>
                  <div className="space-y-1.5">
                    <label className={labelCls}>Item Name <span className="text-destructive">*</span></label>
                    <input 
                      {...register('itemName', { required: true })} 
                      list="active-itemnames-list"
                      autoComplete="off"
                      className={inputCls} 
                      placeholder="e.g. 5 Ply Printed Box" 
                    />
                    <datalist id="active-itemnames-list">
                      {activeItemNames.map(name => <option key={name} value={name} />)}
                    </datalist>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className={labelCls}>Customer <span className="text-destructive">*</span></label>
                      <button
                        type="button"
                        onClick={() => setShowInlineCustomerModal(true)}
                        className="text-xs text-primary hover:underline font-bold flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> + New Customer
                      </button>
                    </div>
                    <select {...register('customerId', { required: true })} className={inputCls}>
                      <option value="">-- Select Customer --</option>
                      {modalCustomers.map(c => <option key={c.id} value={c.id!}>{getCustomerDisplayLabel(c, modalCustomers)}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className={labelCls}>Actual Costing (₹)</label>
                    <input type="number" step="0.01" {...register('actualCosting')} autoComplete="off" className={inputCls} placeholder="e.g. 15.50" />
                  </div>
                </div>
              </div>

              {/* Dimensions & Specs */}
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold text-primary uppercase tracking-wider flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Dimensions (mm)</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1.5"><label className={labelCls}>Length *</label><input type="number" step="0.01" {...register('length', { required: true })} autoComplete="off" className={inputCls} placeholder="0" /></div>
                    <div className="space-y-1.5"><label className={labelCls}>Width *</label><input type="number" step="0.01" {...register('width', { required: true })} autoComplete="off" className={inputCls} placeholder="0" /></div>
                    <div className="space-y-1.5"><label className={labelCls}>Height *</label><input type="number" step="0.01" {...register('height', { required: true })} autoComplete="off" className={inputCls} placeholder="0" /></div>
                  </div>
                </div>
                <div className="space-y-4">
                   <h3 className="text-sm font-semibold text-primary uppercase tracking-wider flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Reel / Cut</h3>
                   <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5"><label className={labelCls}>Reel Size (in) *</label><input type="number" step="0.1" {...register('reelSize', { required: true })} autoComplete="off" className={inputCls} placeholder="0" /></div>
                    <div className="space-y-1.5"><label className={labelCls}>Cut Size (in) *</label><input type="number" step="0.1" {...register('cutSize', { required: true })} autoComplete="off" className={inputCls} placeholder="0" /></div>
                   </div>
                </div>
              </div>

              {/* Structure & Finishing */}
              <div className="grid grid-cols-2 gap-6">
                 <div className="space-y-4">
                    <h3 className="text-sm font-semibold text-primary uppercase tracking-wider flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Structure</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className={labelCls}>Ply *</label>
                        <select {...register('ply', { required: true })} className={inputCls}>
                          {[2, 3, 5, 7, 9].map(n => <option key={n} value={n}>{n} Ply</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label className={labelCls}>Flute</label>
                        <select {...register('flute')} className={inputCls}>
                          <option value="">-- Select --</option>
                          {['A', 'B', 'C', 'E', 'F', 'BC', 'AB'].map(f => <option key={f} value={f}>{f} Flute</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5"><label className={labelCls}>UPS</label><input type="number" step="0.1" {...register('ups')} autoComplete="off" className={inputCls} placeholder="1" /></div>
                      <div className="space-y-1.5">
                        <label className={labelCls}>Creasing *</label>
                        <select {...register('creasing')} className={inputCls}>
                          <option value="">-- Select Creasing --</option>
                          <option value="ROTARY">ROTARY</option>
                          <option value="DIE">DIE</option>
                        </select>
                      </div>
                      <div className="space-y-1.5 col-span-2">
                        <label className={labelCls}>Die Number {watch('creasing') === 'DIE' && <span className="text-destructive">*</span>}</label>
                        <input 
                          {...register('dieNumber')} 
                          autoComplete="off" 
                          className={cn(inputCls, watch('creasing') !== 'DIE' && 'opacity-60 bg-muted/40')} 
                          placeholder={watch('creasing') === 'DIE' ? "e.g. DIE-102" : "Only required for DIE creasing"} 
                        />
                      </div>
                    </div>
                 </div>
                 <div className="space-y-4">
                   <h3 className="text-sm font-semibold text-primary uppercase tracking-wider flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Finishing</h3>
                   <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className={labelCls}>Color</label>
                      <input 
                        {...register('color')} 
                        list="active-colors-list"
                        autoComplete="off"
                        className={inputCls} 
                        placeholder="e.g. Brown" 
                      />
                      <datalist id="active-colors-list">
                        {activeColors.map(c => <option key={c} value={c} />)}
                      </datalist>
                    </div>
                    <div className="space-y-1.5">
                      <label className={labelCls}>Packing</label>
                      <input 
                        {...register('packing')} 
                        list="active-packings-list"
                        autoComplete="off" 
                        className={inputCls} 
                        placeholder="e.g. Bundle of 25" 
                      />
                      <datalist id="active-packings-list">
                        {activePackings.map(pk => <option key={pk} value={pk} />)}
                      </datalist>
                    </div>
                    <div className="space-y-1.5">
                      <label className={labelCls}>Pin Type (Joint) *</label>
                      <select 
                        {...register('pinType')} 
                        onChange={(e) => {
                          const val = e.target.value;
                          setValue('pinType', val);
                          setValue('pinPasting', val);
                          if (val === 'PASTING') {
                            setValue('pinQty', 0);
                          }
                        }}
                        className={inputCls}
                      >
                        <option value="">-- Select --</option>
                        <option value="PIN">PIN</option>
                        <option value="PASTING">PASTING</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className={labelCls}>Pin Qty</label>
                      <input 
                        type="number" 
                        {...register('pinQty')} 
                        list="active-pinqtys-list"
                        autoComplete="off" 
                        className={inputCls} 
                        placeholder="0" 
                      />
                      <datalist id="active-pinqtys-list">
                        {activePinQtys.map(qty => <option key={qty} value={qty} />)}
                      </datalist>
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <label className={labelCls}>Box Type</label>
                      <input 
                        {...register('boxType')} 
                        list="active-boxtypes-list"
                        autoComplete="off" 
                        className={inputCls} 
                        placeholder="e.g. Universal" 
                      />
                      <datalist id="active-boxtypes-list">
                        {activeBoxTypes.map(bt => <option key={bt} value={bt} />)}
                      </datalist>
                    </div>
                   </div>
                 </div>
              </div>

              <div className="space-y-1.5">
                <label className={labelCls}>Special Requirements</label>
                <input {...register('specialRequirement')} autoComplete="off" className={inputCls} placeholder="Any special instructions for production..." />
              </div>

              {/* Layers */}
              <div>
                <div className="flex items-center justify-between mb-3 border-b border-border/50 pb-2">
                  <h3 className="text-sm font-semibold text-primary uppercase tracking-wider flex items-center"><div className="w-2 h-2 rounded-full bg-primary mr-2"/> Paper Layers</h3>
                  <button type="button" onClick={() => append({ layerName: (fields.length % 2 !== 0 ? 'Fluting Medium' : 'Liner'), paperType: (fields.length % 2 === 0 ? 'VK' : 'SK'), bf: '', gsm: 0 })} className="text-xs flex items-center text-primary hover:underline bg-primary/10 px-3 py-1.5 rounded-full">
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Layer
                  </button>
                </div>
                {fields.length === 0 && (
                  <div className="text-xs text-muted-foreground bg-secondary/30 rounded-md p-6 border border-dashed border-border text-center">
                    No paper layers added. Click "Add Layer" to define the box's paper specifications.
                  </div>
                )}
                <div className="space-y-3">
                  {fields.map((field, idx) => {
                    const currentPaperType = watch(`layers.${idx}.paperType` as const);
                    const isHdpe = currentPaperType === 'HDPE';
                    return (
                      <div key={field.id} className="grid grid-cols-[2fr_2fr_1fr_1fr_auto] gap-3 items-end bg-secondary/20 p-4 rounded-xl border border-border/50 hover:border-border transition-colors">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-muted-foreground">Layer Name</label>
                          <input {...register(`layers.${idx}.layerName` as const, { required: true })} className={inputCls} placeholder="Layer Name" />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-muted-foreground">Paper Type</label>
                          <select 
                            {...register(`layers.${idx}.paperType` as const)} 
                            onChange={(e) => {
                              const val = e.target.value;
                              setValue(`layers.${idx}.paperType`, val);
                              if (val === 'HDPE') {
                                setValue(`layers.${idx}.bf`, '');
                                setValue(`layers.${idx}.gsm`, 90);
                              }
                            }}
                            className={inputCls}
                          >
                            <option value="SK">SK</option>
                            <option value="VK">VK</option>
                            <option value="DUPLEX">DUPLEX</option>
                            <option value="HDPE">HDPE (Mtr)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-muted-foreground">
                            {isHdpe ? 'BF (N/A for HDPE)' : 'BF'}
                          </label>
                          <input 
                            {...register(`layers.${idx}.bf` as const)} 
                            disabled={isHdpe}
                            placeholder={isHdpe ? 'N/A' : '16'}
                            className={cn(inputCls, isHdpe && 'bg-muted cursor-not-allowed opacity-60')} 
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-muted-foreground">
                            {isHdpe ? 'GSM (90 Fixed)' : 'GSM'}
                          </label>
                          <input 
                            type="number" 
                            {...register(`layers.${idx}.gsm` as const)} 
                            className={inputCls} 
                            placeholder="100" 
                          />
                        </div>
                        <button type="button" onClick={() => remove(idx)} className="p-2 mb-0.5 text-destructive bg-destructive/10 hover:bg-destructive/20 rounded-md transition-colors self-end border border-destructive/20">
                          <Trash2 className="w-4 h-4" />
                        </button>
                        {isHdpe && liveHdpePreview && (
                          <div className="col-span-full mt-1 px-3 py-2 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-950 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                              <span className="font-bold text-teal-800 uppercase text-[11px]">HDPE 1-Box Calc:</span>
                              <span>
                                <strong>{liveHdpePreview.perBoxMtr.toFixed(4)} Mtr</strong> / box
                              </span>
                              {watchedReelSize > 0 && (
                                <span>
                                  Weight: <strong>{(liveHdpePreview.perBoxKg * 1000).toFixed(2)} gm</strong> ({liveHdpePreview.perBoxKg.toFixed(4)} Kg)
                                  <span className="text-[11px] text-teal-700 ml-1">[250 Mtr Roll = {liveHdpePreview.rollWeightKg} Kg]</span>
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-emerald-800">
                              {liveHdpeRatePerMtr > 0 ? (
                                <>
                                  Est. Cost: ₹{liveHdpePreview.perBoxCost.toFixed(2)} / box{' '}
                                  <span className="text-[11px] font-semibold text-teal-700">
                                    (@ ₹{liveHdpeRatePerMtr.toFixed(3)}/Mtr)
                                  </span>
                                </>
                              ) : (
                                <span className="text-[11px] font-semibold text-amber-700">
                                  Inventory me HDPE ₹/Mtr rate milne par cost auto-calculate hogi
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </form>

          {/* Footer */}
          <div className="p-6 border-t border-border flex justify-end gap-3 bg-card rounded-b-xl shrink-0 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium rounded-md border border-input bg-background hover:bg-secondary transition-colors">
              Cancel
            </button>
            <button type="submit" form="product-form" disabled={isSubmitting} className="px-6 py-2 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors flex items-center">
              {isSubmitting && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              {product?.id ? 'Update' : 'Save'} Product
            </button>
          </div>
        </div>
      </div>

      {showInlineCustomerModal && (
        <CustomerModal
          customer={null}
          customers={modalCustomers}
          onClose={() => setShowInlineCustomerModal(false)}
          onSuccess={async (newId) => {
            setShowInlineCustomerModal(false);
            if (newId) {
              const freshCustomers = await getCustomers() as unknown as Customer[];
              const activeOnly = freshCustomers.filter(c => !c.isLegacy);
              setModalCustomers(activeOnly);
              setValue('customerId', newId);
            }
          }}
        />
      )}
    </>
  );
}

// ─── Searchable Dropdown for Modal ─────────────────────────────────────
function SearchableDropdown({
  options,
  value,
  onChange,
  placeholder = "Search..."
}: {
  options: { id: string; label: string; group?: string }[];
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}) {
  const [search, setSearch] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  const selectedOption = options.find(o => o.id === value);

  const openMenu = () => {
    setSearch('');
    setIsOpen(true);
  };

  const filtered = options.filter(o => 
    o.label.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="relative w-full">
      {!isOpen ? (
        <button 
          type="button"
          onClick={openMenu}
          className="w-full text-left text-sm rounded-md border border-input px-3 py-2 bg-background hover:bg-muted focus:outline-none focus:ring-1 focus:ring-primary font-medium truncate shadow-sm"
        >
          {selectedOption ? (
            <span className="text-foreground">{selectedOption.label}</span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
        </button>
      ) : (
        <div className="relative z-50">
          <input
            autoFocus
            type="text"
            className="w-full text-sm rounded-md border border-primary px-3 py-2 bg-background focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
            placeholder="Type to search..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            onBlur={() => setTimeout(() => setIsOpen(false), 200)}
          />
          <div className="absolute top-full left-0 w-full mt-1 bg-card border border-border rounded-md shadow-xl max-h-64 overflow-y-auto z-50">
            {filtered.length > 0 ? (
              filtered.map((opt, i) => {
                const showGroup = i === 0 || filtered[i - 1].group !== opt.group;
                return (
                  <div key={`${opt.group || ''}-${opt.id}`}>
                    {showGroup && opt.group && (
                      <div className="bg-muted px-3 py-1 text-[10px] font-bold text-muted-foreground uppercase sticky top-0">
                        {opt.group}
                      </div>
                    )}
                    <div
                      onMouseDown={() => {
                        onChange(opt.id);
                        setIsOpen(false);
                      }}
                      className="px-3 py-2 text-sm hover:bg-muted cursor-pointer border-b border-border/50 last:border-0"
                    >
                      <span className={opt.id === value ? "font-bold text-primary" : ""}>{opt.label}</span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="px-3 py-2 text-sm text-muted-foreground">No matches found</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DependencyModal({
  data,
  customers,
  products,
  onClose,
  onSuccess
}: {
  data: { entity: any; type: 'customer' | 'product'; usage: any };
  customers: Customer[];
  products: Product[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { user } = useAuth();
  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [isMigrating, setIsMigrating] = useState(false);

  const handleMigrate = async () => {
    if (!selectedTargetId) return;
    if (!confirm(`Are you sure you want to transfer all records to the new selection and delete this ${data.type}? This action will permanently update historical data.`)) return;
    
    setIsMigrating(true);
    try {
      if (data.type === 'customer') {
        const target = customers.find(c => c.id === selectedTargetId);
        if (target) {
          await migrateCustomer(data.entity.id, target as any, user?.name);
          await deleteCustomer(data.entity.id, user?.name);
        }
      } else {
        const target = products.find(p => p.id === selectedTargetId);
        if (target) {
          await migrateProduct(data.entity.id, target as any, user?.name);
          await deleteProduct(data.entity.id, user?.name);
        }
      }
      onSuccess();
    } catch (err: any) {
      alert(err.message || 'Migration failed');
    } finally {
      setIsMigrating(false);
    }
  };

  const dropdownOptions = useMemo(() => {
    if (data.type === 'customer') {
      return customers
        .filter(c => c.id !== data.entity.id)
        .map(c => ({ id: c.id!, label: getCustomerDisplayLabel(c, customers) }));
    } else {
      return products
        .filter(p => p.id !== data.entity.id)
        .map(p => ({ id: p.id!, label: `${p.itemName} (${p.artworkNo})` }));
    }
  }, [data, customers, products]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-lg rounded-xl shadow-2xl">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-xl font-bold text-foreground flex items-center text-destructive">
            <Trash2 className="w-5 h-5 mr-2" /> Cannot Delete {data.type === 'customer' ? 'Customer' : 'Product'}
          </h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <p className="text-sm">
            The {data.type} <strong>{data.type === 'customer' ? data.entity.name : data.entity.itemName}</strong> cannot be deleted directly because it is being used in other records.
          </p>
          <div className="bg-secondary/30 p-4 rounded-md text-sm space-y-2 border border-border">
            <div className="font-semibold text-primary mb-2">Current Usages:</div>
            {data.type === 'customer' && data.usage.products > 0 && <div>• Products: {data.usage.products}</div>}
            {data.usage.purchaseOrders > 0 && <div>• Purchase Orders: {data.usage.purchaseOrders}</div>}
            {data.usage.jobCards > 0 && <div>• Job Cards: {data.usage.jobCards}</div>}
            {data.usage.finishGoods > 0 && <div>• Finish Goods: {data.usage.finishGoods}</div>}
            {data.usage.transactions > 0 && <div>• Finish Good Transactions: {data.usage.transactions}</div>}
          </div>
          
          <div className="pt-4 border-t border-border">
            <label className="block text-sm font-medium mb-2">
              Select another {data.type} to transfer these records to:
            </label>
            <SearchableDropdown
              options={dropdownOptions}
              value={selectedTargetId}
              onChange={(val) => setSelectedTargetId(val)}
              placeholder="-- Select Replacement --"
            />
            <p className="text-xs text-muted-foreground mt-2">
              * By migrating, all historical records will be updated to point to the new selection, and the current {data.type} will be deleted.
            </p>
          </div>
          
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-md border border-input bg-background hover:bg-secondary transition-colors">
              Cancel
            </button>
            <button
              onClick={handleMigrate}
              disabled={!selectedTargetId || isMigrating}
              className="px-6 py-2 text-sm font-medium rounded-md bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors flex items-center disabled:opacity-50"
            >
              {isMigrating && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              Migrate & Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function MergeModal({
  data,
  customers,
  products,
  onClose,
  onSuccess
}: {
  data: { entity: any; type: 'customer' | 'product' };
  customers: Customer[];
  products: Product[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { user } = useAuth();
  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [isMigrating, setIsMigrating] = useState(false);

  const handleMerge = async () => {
    if (!selectedTargetId) return;
    if (!confirm(`Are you sure you want to merge this into the selected ${data.type}? This will transfer all records and DELETE the current one.`)) return;
    
    setIsMigrating(true);
    try {
      if (data.type === 'customer') {
        const target = customers.find(c => c.id === selectedTargetId);
        if (target) {
          await migrateCustomer(data.entity.id, target as any, user?.name);
          await deleteCustomer(data.entity.id, user?.name);
        }
      } else {
        const target = products.find(p => p.id === selectedTargetId);
        if (target) {
          await migrateProduct(data.entity.id, target as any, user?.name);
          await deleteProduct(data.entity.id, user?.name);
        }
      }
      onSuccess();
    } catch (err: any) {
      alert(err.message || 'Merge failed');
    } finally {
      setIsMigrating(false);
    }
  };

  const dropdownOptions = useMemo(() => {
    if (data.type === 'customer') {
      return customers
        .filter(c => c.id !== data.entity.id)
        .map(c => ({ id: c.id!, label: getCustomerDisplayLabel(c, customers) }));
    } else {
      return products
        .filter(p => p.id !== data.entity.id)
        .map(p => ({ id: p.id!, label: `${p.itemName} (${p.artworkNo})` }));
    }
  }, [data, customers, products]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-card w-full max-w-lg rounded-xl shadow-2xl">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-xl font-bold text-foreground flex items-center text-orange-500">
            <GitMerge className="w-5 h-5 mr-2" /> Merge {data.type === 'customer' ? 'Customer' : 'Product'}
          </h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <p className="text-sm">
            Merge <strong>{data.type === 'customer' ? data.entity.name : data.entity.itemName}</strong> into another {data.type}.
          </p>
          
          <div className="pt-2">
            <label className="block text-sm font-medium mb-2">
              Select destination {data.type}:
            </label>
            <SearchableDropdown
              options={dropdownOptions}
              value={selectedTargetId}
              onChange={(val) => setSelectedTargetId(val)}
              placeholder="-- Select Destination --"
            />
            <p className="text-xs text-muted-foreground mt-2">
              * By merging, all historical records will be updated to point to the new selection, and the current {data.type} will be deleted permanently.
            </p>
          </div>
          
          <div className="flex justify-end gap-3 pt-4">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-md border border-input bg-background hover:bg-secondary transition-colors">
               Cancel
            </button>
            <button
              onClick={handleMerge}
              disabled={!selectedTargetId || isMigrating}
              className="px-6 py-2 text-sm font-medium rounded-md bg-orange-500 text-white hover:bg-orange-600 transition-colors flex items-center disabled:opacity-50"
            >
              {isMigrating && <CircleDashed className="w-4 h-4 mr-2 animate-spin" />}
              Merge & Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
