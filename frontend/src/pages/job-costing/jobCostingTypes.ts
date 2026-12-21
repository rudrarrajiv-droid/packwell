export type SaleRateSource = 'SAVED_MANUAL' | 'FINISH_GOODS' | 'MASTER_DATA' | 'PO' | 'NONE';

export interface JobCostingLayer {
  layerIndex: number;
  layerName: string;
  reelSize: number | string;
  reelNumber: string;
  gsm?: number;
  bf?: number | string;
  paperType?: string;
  unit?: 'Kg' | 'Mtr';
  isHdpe?: boolean;
  isFlute?: boolean;
  fluteCode?: string; // e.g. 'A', 'B', 'C', 'E'
  fluteFactor?: number; // 1.5 for A Flute (+50%), 1.4 for B Flute (+40%), 1.0 for Liners
  baseWeightWithoutFlute?: number; // Raw weight before flute take-up (+40% B / +50% A)
  baseRequiredWeight?: number; // Required weight at original orderBoxQty (Kg for paper, Mtr for HDPE)
  allocatedWeight: number; // Kg for paper, Mtr for HDPE
  allocatedWeightKg?: number; // Always Kg (for HDPE: Mtr * reelSize / 500)
  reelRate: number; // ₹/Kg for paper, ₹/Mtr for HDPE
  allocatedValue: number; // allocatedWeight * reelRate
  dprWeight: number | null; // Manual entry (Kg for paper, Mtr for HDPE)
  dprWeightKg?: number | null; // Always Kg (for HDPE: dprMtr * reelSize / 500)
  dprValue: number | null; // dprWeight * reelRate
  paperWeightPerBox: number; // allocatedWeight / orderQty (Kg/box or Mtr/box for HDPE)
  perBoxCost?: number; // paperWeightPerBox * reelRate (₹/box)
  lessBoxQty: number; // max(0, orderQty - manfBoxQty)
  lessBoxWeightLoss: number; // lessBoxQty * paperWeightPerBox
  lessBoxValueLoss: number; // lessBoxWeightLoss * reelRate
}

export interface JobCostingData {
  jobCardId: string;
  jobCardNo: string;
  jobCardDate: string;
  dprDate?: string | null; // Effective DPR / machine run date (determines month in P/L)
  manfDate?: string | null; // Manufactured Box Qty / FG Inward date (Dec 2026+ workflow)
  isDecRuleActive?: boolean; // True when Job Card created on/after 2026-12-01
  ups?: number;
  cutSize?: number;
  flute?: string;
  jobCardStatus?: string | null;
  jobCardProducedQty?: number | null;
  fgSyncedQty?: number | null;
  fgSyncedDate?: string | null;
  fgSyncedProductId?: string | null;
  fgSyncedTxId?: string | null;
  jobName: string;
  productId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  poId?: string | null;
  poNo?: string | null;
  orderBoxQty: number;
  manfBoxQty: number | null;
  saleRatePerBox?: number | null; // Auto from Finish Goods / Master Data / PO, or manual
  saleRateSource?: SaleRateSource;
  layers: JobCostingLayer[];
  totalAllocatedWeight: number;
  totalAllocatedValue: number;
  totalDprWeight: number;
  totalDprValue: number;
  scrapPercent: number; // 5% added on (Paper Value + Conversion Cost)
  baseManufacturingCost: number; // totalDprValue + conversionCost
  scrapAmount: number; // 5% of baseManufacturingCost
  conversionRateUsed: number; // Locked rate on saved jobs, or active standard rate on pending jobs
  isConversionRateLocked: boolean;
  conversionCost: number; // totalDprWeight * conversionRateUsed
  totalManufacturingCost: number; // baseManufacturingCost + scrapAmount
  totalSaleValue: number | null; // manfBoxQty * saleRatePerBox
  totalLessBoxLoss: number;
  paperVariancePL: number | null; // Diagnostic: Total Alloc Value - Total DPR Value - Total Less Box Loss
  netProfitLoss: number | null; // Actual P/L: Total Sale Value - Total Manufacturing Cost
  isCompleted: boolean;
  notes?: string;
  lastUpdated?: string;
}
