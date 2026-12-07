/**
 * Corrugation & Paper Weight Calculation Utilities
 * 
 * Standard Packaging Rule:
 * In a corrugated box/board, Fluting Medium layers occur at alternating positions:
 * Layer 2, Layer 4, Layer 6 (1-based: 2, 4, 6; 0-based: 1, 3, 5).
 * Due to the wave fluting structure (corrugations), fluting medium consumes
 * extra paper length compared to flat liners:
 * - B Flute (and C/E/F default): +40% Take-up Factor (1.40) -> e.g. 100 GSM => 140 Eff. GSM
 * - A Flute:                     +50% Take-up Factor (1.50) -> e.g. 100 GSM => 150 Eff. GSM
 * - Mixed Double-Wall (e.g. AB / A+B): Layer 2 uses first flute (A = +50%), Layer 4 uses second flute (B = +40%)
 * - Liners & HDPE layers: 1.00 (no take-up)
 */

export function isFluteLayer(layer?: any, index?: number): boolean {
  if (isHdpeLayer(layer)) return false;

  // 1. By 1-based Layer Position: 2, 4, 6 (0-based index 1, 3, 5)
  if (typeof index === 'number' && [1, 3, 5].includes(index)) {
    return true;
  }

  // 2. By Layer Name or Paper Type
  const lName = (layer?.layerName || layer?.name || layer?.standDescription || '').toLowerCase().trim();
  if (
    lName.includes('flut') ||              // matches flute, fluting, fluted
    lName.includes('medium') ||            // matches medium, fluting medium, corrugating medium
    ['p2', 'p4', 'p6', 'l2', 'l4', 'l6', 'f1', 'f2', 'f3'].includes(lName) ||
    lName.startsWith('layer 2') ||
    lName.startsWith('layer 4') ||
    lName.startsWith('layer 6') ||
    lName === '2' ||
    lName === '4' ||
    lName === '6'
  ) {
    return true;
  }

  return false;
}

/**
 * Resolves the specific flute code ('A', 'B', 'C', 'E', 'F') for a given flute layer index.
 * Supports single flutes ('A', 'B', 'A Flute', 'B Flute') and double/triple-wall combinations
 * ('AB', 'A+B', 'BA', 'B+A', 'BC', 'B+C', 'AA', 'BB').
 */
export function getLayerFluteType(fluteType?: string, index?: number): string {
  const raw = String(fluteType || '')
    .toUpperCase()
    .replace(/FLUTE/g, '')
    .replace(/[^A-Z+/]/g, '')
    .trim();

  if (!raw) return 'B';

  let tokens: string[] = [];
  if (raw.includes('+') || raw.includes('/')) {
    tokens = raw.split(/[+/]+/).filter(Boolean);
  } else if (raw.length >= 2 && /^[A-Z]+$/.test(raw)) {
    tokens = raw.split('');
  } else {
    tokens = [raw];
  }

  if (tokens.length === 0) return 'B';

  // Map 0-based odd layer indices (1 -> slot 0, 3 -> slot 1, 5 -> slot 2)
  const fluteSlot = typeof index === 'number' && index >= 1 ? Math.floor(index / 2) : 0;
  return tokens[fluteSlot] || tokens[0] || 'B';
}

/**
 * Returns the flute take-up multiplier for a layer:
 * - Non-flute (liners / HDPE): 1.00
 * - A Flute: 1.50 (+50%)
 * - B Flute & others (default): 1.40 (+40%)
 */
export function getFluteTakeUpFactor(layer?: any, index?: number, fluteType?: string): number {
  if (!isFluteLayer(layer, index)) return 1.0;
  const resolvedFlute = getLayerFluteType(fluteType ?? layer?.fluteType ?? layer?.flute, index);
  return resolvedFlute === 'A' ? 1.5 : 1.4;
}

export function getEffectiveGsm(
  gsm: number,
  layer?: any,
  index?: number,
  fluteType?: string
): number {
  const baseGsm = Number(gsm) || 0;
  if (baseGsm <= 0) return 0;
  return baseGsm * getFluteTakeUpFactor(layer, index, fluteType);
}

export function calculateLayerWeight(
  reelSize: number,
  cutSize: number,
  gsm: number,
  noOfPaper: number,
  layer?: any,
  index?: number,
  fluteType?: string
): number {
  if (reelSize <= 0 || cutSize <= 0 || gsm <= 0 || noOfPaper <= 0) return 0;
  const effGsm = getEffectiveGsm(gsm, layer, index, fluteType);
  const weight = (reelSize * cutSize * effGsm) / 3100 / 500 * noOfPaper;
  return Math.round(weight * 100) / 100;
}

export function isHdpeLayer(layer?: any): boolean {
  const paperType = (layer?.paperType || '').toUpperCase().trim();
  const layerName = (layer?.layerName || layer?.name || layer?.standDescription || '').toUpperCase().trim();
  return paperType === 'HDPE' || layerName.includes('HDPE');
}

/**
 * Standard HDPE Packaging & Inventory Rules:
 * - Stock & Purchase Rate are strictly in Meters (Mtr) & ₹/Mtr.
 * - Standard Roll Length = 250 Mtr (90 GSM spec).
 * - Weight Rule: 2 inch reel width × 250 Mtr = 1 Kg
 *   => 1 Full Roll (250 Mtr) Weight (Kg) = Reel Size (inch) / 2
 *   => Weight per 1 Meter (Kg/Mtr)      = Reel Size (inch) / 500
 * - Allowed Reel Size Matching Offsets: exact (0"), -0.5", +0.5", +1.0"
 */
export const HDPE_ROLL_LENGTH_MTR = 250;
export const HDPE_INCHES_PER_KG_PER_ROLL = 2;
export const HDPE_SIZE_MATCH_OFFSETS = [0, -0.5, 0.5, 1.0] as const;

export function getHdpeSizeMatchPriority(reqSize: number, reelSize: number): number {
  const req = Number(reqSize) || 0;
  const actual = Number(reelSize) || 0;
  if (req <= 0 || actual <= 0) return -1;
  const diff = Math.round((actual - req) * 100) / 100;
  return HDPE_SIZE_MATCH_OFFSETS.findIndex((offset) => Math.abs(diff - offset) < 0.01);
}

export function isHdpeSizeCompatible(reqSize: number, reelSize: number): boolean {
  return getHdpeSizeMatchPriority(reqSize, reelSize) !== -1;
}

export function hdpeRollWeightKg(reelSize: number): number {
  const safeSize = Number(reelSize) || 0;
  if (safeSize <= 0) return 0;
  return Math.round((safeSize / HDPE_INCHES_PER_KG_PER_ROLL) * 100) / 100;
}

export function hdpeKgPerMtr(reelSize: number): number {
  const safeSize = Number(reelSize) || 0;
  if (safeSize <= 0) return 0;
  return safeSize / (HDPE_ROLL_LENGTH_MTR * HDPE_INCHES_PER_KG_PER_ROLL);
}

export function hdpeMtrToKg(mtr: number, reelSize: number): number {
  const safeMtr = Number(mtr) || 0;
  const safeSize = Number(reelSize) || 0;
  if (safeMtr <= 0 || safeSize <= 0) return 0;
  return Math.round(safeMtr * hdpeKgPerMtr(safeSize) * 100) / 100;
}

export function hdpeKgToMtr(kg: number, reelSize: number): number {
  const safeKg = Number(kg) || 0;
  const safeSize = Number(reelSize) || 0;
  if (safeKg <= 0 || safeSize <= 0) return 0;
  const perMtr = hdpeKgPerMtr(safeSize);
  if (perMtr <= 0) return 0;
  return Math.round((safeKg / perMtr) * 100) / 100;
}

/**
 * Calculates HDPE consumption in Meters, equivalent Weight in Kg (2" × 250 Mtr = 1 Kg),
 * and Cost in ₹ (strictly using per-meter rate).
 *
 * Formulas:
 * - 1 sheet length (mtr)       = cutSize * 0.0254
 * - 1 box consumption (mtr)    = (cutSize * 0.0254) / ups
 * - total consumption (mtr)    = boxQty * (1 box mtr)
 * - kg per meter               = reelSize / 500
 * - 1 box weight (kg)          = (1 box mtr) * (reelSize / 500)
 * - total weight (kg)          = totalMtr * (reelSize / 500)
 * - 1 box cost (₹)             = (1 box mtr) * ratePerMtr
 * - total cost (₹)             = totalMtr * ratePerMtr
 */
export function calculateHdpeConsumption(
  cutSize: number,
  ups: number = 1,
  boxQty: number = 1,
  reelSize: number = 0,
  ratePerMtr: number = 0
): {
  sheetMtr: number;
  perBoxMtr: number;
  totalMtr: number;
  kgPerMtr: number;
  rollWeightKg: number;
  perBoxKg: number;
  totalKg: number;
  perBoxCost: number;
  totalCost: number;
} {
  const safeUps = Number(ups) > 0 ? Number(ups) : 1;
  const safeCut = Number(cutSize) > 0 ? Number(cutSize) : 0;
  const safeQty = Number(boxQty) > 0 ? Number(boxQty) : 0;
  const safeReelSize = Number(reelSize) > 0 ? Number(reelSize) : 0;
  const safeRate = Number(ratePerMtr) > 0 ? Number(ratePerMtr) : 0;

  const rawSheetMtr = safeCut * 0.0254;
  const rawPerBoxMtr = rawSheetMtr / safeUps;
  const rawTotalMtr = safeQty * rawPerBoxMtr;

  const rawKgPerMtr = hdpeKgPerMtr(safeReelSize);
  const rawPerBoxKg = rawPerBoxMtr * rawKgPerMtr;
  const rawTotalKg = rawTotalMtr * rawKgPerMtr;

  const rawPerBoxCost = rawPerBoxMtr * safeRate;
  const rawTotalCost = rawTotalMtr * safeRate;

  return {
    sheetMtr: Math.round(rawSheetMtr * 100000) / 100000,
    perBoxMtr: Math.round(rawPerBoxMtr * 100000) / 100000,
    totalMtr: Math.round(rawTotalMtr * 100) / 100,
    kgPerMtr: Math.round(rawKgPerMtr * 10000) / 10000,
    rollWeightKg: hdpeRollWeightKg(safeReelSize),
    perBoxKg: Math.round(rawPerBoxKg * 100000) / 100000,
    totalKg: Math.round(rawTotalKg * 100) / 100,
    perBoxCost: Math.round(rawPerBoxCost * 10000) / 10000,
    totalCost: Math.round(rawTotalCost * 100) / 100,
  };
}

