import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Save, ShoppingBag } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { createProduct } from '../../lib/supabase/productService';
import { createCustomer, getCustomers } from '../../lib/supabase/customerService';

export interface CreatedTradingProduct {
  id: string;
  customerId: string;
  customerName: string;
  itemName: string;
  rate: number;
}

interface AddTradingItemModalProps {
  onClose: () => void;
  onSuccess: (created?: CreatedTradingProduct) => void | Promise<void>;
  initialCustomerName?: string;
  initialProductName?: string;
  initialRate?: number;
  customers?: any[];
  title?: string;
  submitLabel?: string;
}

export function AddTradingItemModal({
  onClose,
  onSuccess,
  initialCustomerName = '',
  initialProductName = '',
  initialRate,
  customers: propCustomers,
  title = 'Add Trading Item (Name Only)',
  submitLabel = 'Save Trading Item',
}: AddTradingItemModalProps) {
  const { user } = useAuth();
  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [productName, setProductName] = useState(initialProductName);
  const [rateInput, setRateInput] = useState(
    initialRate !== undefined && initialRate > 0 ? String(initialRate) : ''
  );
  const [showCustDropdown, setShowCustDropdown] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: fetchedCustomers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => getCustomers() as Promise<any[]>,
    enabled: !propCustomers,
    staleTime: 60000,
  });

  const activeCustomers = useMemo(() => {
    const src = propCustomers ?? fetchedCustomers ?? [];
    return src.filter((c: any) => !c.isLegacy);
  }, [propCustomers, fetchedCustomers]);

  const filteredCustomers = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    if (!q) return activeCustomers.slice(0, 30);
    return activeCustomers
      .filter((c: any) => (c.name || '').toLowerCase().includes(q))
      .slice(0, 30);
  }, [activeCustomers, customerName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCust = customerName.trim();
    const cleanProd = productName.trim();
    if (!cleanCust || !cleanProd) {
      setError('Please enter both customer name and product name.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const userName = user?.name || 'System';
      let matchedCust = activeCustomers.find(
        (c: any) => (c.name || '').trim().toLowerCase() === cleanCust.toLowerCase()
      );

      let resolvedCustId = matchedCust?.id || '';
      let resolvedCustName = matchedCust?.name || cleanCust;

      if (!matchedCust) {
        resolvedCustId = await createCustomer(cleanCust, userName);
        resolvedCustName = cleanCust;
      }

      const numericRate = rateInput !== '' ? Number(rateInput) || 0 : 0;

      const newProductId = await createProduct(
        {
          customerId: resolvedCustId,
          customerName: resolvedCustName,
          itemName: cleanProd,
          artworkNo: cleanProd,
          actualCosting: numericRate,
          rate: numericRate,
          layers: [],
          isTrading: true,
        },
        userName
      );

      await onSuccess({
        id: newProductId,
        customerId: resolvedCustId,
        customerName: resolvedCustName,
        itemName: cleanProd,
        rate: numericRate,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to add trading item.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-background w-full max-w-md rounded-xl shadow-2xl flex flex-col overflow-hidden border border-border">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/30">
          <div>
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-indigo-600" />
              {title}
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Purchased &amp; sold directly — no ply, GSM, size, or box specs needed
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-muted text-muted-foreground hover:text-foreground rounded-full transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4">
          {error && (
            <div className="p-3 bg-red-500/10 border border-red-500/20 text-red-600 rounded-md text-xs font-semibold">
              {error}
            </div>
          )}

          <div className="relative">
            <label className="block text-xs font-bold uppercase tracking-wider mb-1.5">
              Customer Name (Active Master Data) <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={customerName}
              onFocus={() => setShowCustDropdown(true)}
              onBlur={() => setTimeout(() => setShowCustDropdown(false), 180)}
              onChange={(e) => {
                setCustomerName(e.target.value);
                setShowCustDropdown(true);
              }}
              className="w-full px-3 py-2 text-sm border border-input rounded-md focus:outline-none focus:ring-2 focus:ring-primary bg-background font-medium"
              placeholder="Select existing customer or type new..."
            />
            {showCustDropdown && filteredCustomers.length > 0 && (
              <div className="absolute z-50 left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-card border border-border rounded-md shadow-xl">
                {filteredCustomers.map((c: any) => (
                  <button
                    key={c.id}
                    type="button"
                    onMouseDown={() => {
                      setCustomerName(c.name);
                      setShowCustDropdown(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-muted font-semibold text-foreground border-b border-border/40 last:border-0"
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider mb-1.5">
              Trading Item / Product Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-input rounded-md focus:outline-none focus:ring-2 focus:ring-primary bg-background font-bold"
              placeholder="e.g. Homefoil 660ml Smooth Wall Container"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider mb-1.5">
              Default Sale / Stock Rate (₹) <span className="text-muted-foreground font-normal">(Optional)</span>
            </label>
            <input
              type="number"
              step="0.001"
              min="0"
              value={rateInput}
              onChange={(e) => setRateInput(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-input rounded-md focus:outline-none focus:ring-2 focus:ring-primary bg-background"
              placeholder="0.000"
            />
          </div>

          {/* Footer */}
          <div className="flex justify-end gap-3 mt-2 pt-4 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-foreground bg-secondary border border-border rounded-md hover:bg-secondary/80 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 flex items-center text-sm font-bold text-white bg-indigo-600 rounded-md shadow-sm hover:bg-indigo-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <span className="w-4 h-4 mr-2 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  {submitLabel}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
