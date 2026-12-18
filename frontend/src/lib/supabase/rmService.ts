import { supabase } from './config';
import { logActivity } from './activityLogService';
import type { RawMaterial, RawMaterialTransaction } from '../types/models';

export const getRawMaterials = async (): Promise<RawMaterial[]> => {
  const { data, error } = await supabase
    .from('raw_materials')
    .select('*')
    .order('name');

  if (error) {
    console.error('Error fetching raw materials:', error);
    throw error;
  }

  return (data || []).map(mapRawMaterialRow);
};

export const getRawMaterialTransactions = async (rawMaterialId?: string): Promise<RawMaterialTransaction[]> => {
  let query = supabase.from('raw_material_transactions').select('*');
  
  if (rawMaterialId) {
    query = query.eq('raw_material_id', rawMaterialId);
  }

  const { data, error } = await query.order('date', { ascending: false }).order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching RM transactions:', error);
    throw error;
  }

  return (data || []).map(mapTransactionRow);
};

export const getOutwardRawMaterialTransactions = async (): Promise<RawMaterialTransaction[]> => {
  const { data, error } = await supabase
    .from('raw_material_transactions')
    .select('*')
    .or('type.eq.OUT,type.eq.ADJUSTMENT,reference_no.ilike.%Audit%')
    .order('date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching outward RM transactions:', error);
    throw error;
  }

  return (data || []).map(mapTransactionRow);
};

const roundQty = (val: number): number => Math.round((Number(val) || 0) * 10000) / 10000;

const isAuditReference = (ref?: string | null): boolean => {
  const lower = (ref || '').toLowerCase();
  return lower.includes('[audit adjustment]') || lower.includes('audit');
};

const getMonthEndDate = (yearMonth: string): string => {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (!y || !m) return `${yearMonth}-28`;
  const lastDay = new Date(y, m, 0).getDate();
  return `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
};

const sortTransactionsChronologically = (txs: any[]) => {
  return [...txs].sort((a, b) => {
    const dateA = String(a.date || '').split('T')[0];
    const dateB = String(b.date || '').split('T')[0];
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    const auditA = isAuditReference(a.reference_no) ? 1 : 0;
    const auditB = isAuditReference(b.reference_no) ? 1 : 0;
    if (auditA !== auditB) return auditA - auditB;
    const crA = String(a.created_at || '');
    const crB = String(b.created_at || '');
    if (crA !== crB) return crA.localeCompare(crB);
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
};

/**
 * Recomputes remaining_balance chronologically for every transaction of a raw material,
 * optionally reconciling an audited month to preserve (or set) its audited physical closing stock.
 */
export const recomputeRawMaterialLedger = async (
  rawMaterialId: string,
  user: string,
  options?: {
    preserveAuditMonth?: string; // If a non-audit tx changed in an already-audited YYYY-MM, keep its audited closing
    explicitAudit?: {
      month: string;
      auditedStock: number;
      date: string;
      reason?: string;
    };
  }
): Promise<{ difference: number }> => {
  const { data: rmData, error: rmError } = await supabase
    .from('raw_materials')
    .select('opening_qty, closing_balance, in_qty, out_qty')
    .eq('id', rawMaterialId)
    .single();
  if (rmError) throw rmError;

  const { data: allTxsRaw, error: txFetchErr } = await supabase
    .from('raw_material_transactions')
    .select('*')
    .eq('raw_material_id', rawMaterialId);
  if (txFetchErr) throw txFetchErr;

  let txs = sortTransactionsChronologically(allTxsRaw || []);
  const openingQty = Number(rmData.opening_qty) || 0;
  let computedDiff = 0;

  // Determine which month's audit should be reconciled (explicit audit OR preserving existing month audit)
  const targetAuditMonth = options?.explicitAudit?.month || options?.preserveAuditMonth;
  if (targetAuditMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(targetAuditMonth)) {
    const monthAudits = txs.filter(
      (t) => String(t.date || '').startsWith(targetAuditMonth) && isAuditReference(t.reference_no)
    );

    let targetAuditedClosing: number | null = null;
    let targetAuditDate = options?.explicitAudit?.date || getMonthEndDate(targetAuditMonth);
    let reasonText = options?.explicitAudit?.reason || 'Physical Stock Audit Count';

    if (options?.explicitAudit) {
      targetAuditedClosing = options.explicitAudit.auditedStock;
    } else if (monthAudits.length > 0) {
      const latestAudit = monthAudits[monthAudits.length - 1];
      targetAuditedClosing = Number(latestAudit.remaining_balance);
      targetAuditDate = String(latestAudit.date || targetAuditDate).split('T')[0];
      const existingRef = String(latestAudit.reference_no || '');
      if (existingRef.includes('Bulk Physical Audit')) {
        reasonText = 'Bulk Physical Audit';
      }
    }

    if (targetAuditedClosing !== null && !isNaN(targetAuditedClosing)) {
      // Book balance at end of targetAuditMonth = opening + all prior months net + targetAuditMonth non-audit net
      let bookAtMonthEnd = openingQty;
      for (const t of txs) {
        const d = String(t.date || '').split('T')[0];
        const m = d.slice(0, 7);
        const qty = Number(t.quantity) || 0;
        const signed = t.type === 'OUT' ? -qty : qty;

        if (m < targetAuditMonth) {
          bookAtMonthEnd = roundQty(bookAtMonthEnd + signed);
        } else if (m === targetAuditMonth && !isAuditReference(t.reference_no)) {
          bookAtMonthEnd = roundQty(bookAtMonthEnd + signed);
        }
      }

      computedDiff = roundQty(targetAuditedClosing - bookAtMonthEnd);
      const dbType = computedDiff >= 0 ? 'IN' : 'OUT';
      const absDiff = roundQty(Math.abs(computedDiff));
      const refNote = `[AUDIT ADJUSTMENT] ${reasonText} (Diff: ${computedDiff >= 0 ? '+' : ''}${computedDiff.toFixed(2)})`;

      if (monthAudits.length > 0) {
        const primaryAudit = monthAudits[monthAudits.length - 1];
        const duplicateIds = monthAudits.slice(0, -1).map((a) => a.id);
        if (duplicateIds.length > 0) {
          const { error: delDupErr } = await supabase
            .from('raw_material_transactions')
            .delete()
            .in('id', duplicateIds);
          if (delDupErr) throw delDupErr;
        }

        const { error: updAuditErr } = await supabase
          .from('raw_material_transactions')
          .update({
            type: dbType,
            quantity: absDiff,
            remaining_balance: roundQty(targetAuditedClosing),
            date: targetAuditDate,
            reference_no: refNote,
            updated_by: user,
          })
          .eq('id', primaryAudit.id);
        if (updAuditErr) throw updAuditErr;
      } else {
        const { error: insAuditErr } = await supabase
          .from('raw_material_transactions')
          .insert({
            raw_material_id: rawMaterialId,
            type: dbType,
            quantity: absDiff,
            remaining_balance: roundQty(targetAuditedClosing),
            date: targetAuditDate,
            reference_no: refNote,
            performed_by: user,
            created_by: user,
            updated_by: user,
          });
        if (insAuditErr) throw insAuditErr;
      }

      // Reload after modifying audit rows
      const { data: refreshed, error: refErr } = await supabase
        .from('raw_material_transactions')
        .select('*')
        .eq('raw_material_id', rawMaterialId);
      if (refErr) throw refErr;
      txs = sortTransactionsChronologically(refreshed || []);
    }
  }

  // Recompute chronological running balances and totals forward from opening_qty
  let runningBal = roundQty(openingQty);
  let totalIn = 0;
  let totalOut = 0;

  for (const t of txs) {
    const qty = Number(t.quantity) || 0;
    if (t.type === 'OUT') {
      totalOut = roundQty(totalOut + qty);
      runningBal = roundQty(runningBal - qty);
    } else {
      totalIn = roundQty(totalIn + qty);
      runningBal = roundQty(runningBal + qty);
    }

    if (Math.abs((Number(t.remaining_balance) || 0) - runningBal) > 0.0001) {
      await supabase
        .from('raw_material_transactions')
        .update({ remaining_balance: runningBal })
        .eq('id', t.id);
    }
  }

  const { error: updRmErr } = await supabase
    .from('raw_materials')
    .update({
      in_qty: totalIn,
      out_qty: totalOut,
      closing_balance: runningBal,
      updated_by: user,
    })
    .eq('id', rawMaterialId);
  if (updRmErr) throw updRmErr;

  return { difference: computedDiff };
};

export const addRawMaterialTransaction = async (
  transaction: Omit<RawMaterialTransaction, 'id' | 'createdAt' | 'updatedAt' | 'remainingBalance'>,
  user: string
): Promise<void> => {
  // Format reference with supplier & rate if provided
  let refText = transaction.referenceNo || '';
  if (transaction.supplierName) {
    refText = refText ? `${refText} | Supplier: ${transaction.supplierName}` : `Supplier: ${transaction.supplierName}`;
  }
  if (transaction.rate && transaction.rate > 0) {
    refText = refText ? `${refText} (Rate: ₹${transaction.rate})` : `Rate: ₹${transaction.rate}`;
  }
  if (transaction.remarks) {
    refText = refText ? `${refText} - ${transaction.remarks}` : transaction.remarks;
  }

  // Insert Transaction (Use IN/OUT for safe DB check constraints)
  const dbType = transaction.type === 'OUT' ? 'OUT' : 'IN';

  const { error: txError } = await supabase.from('raw_material_transactions').insert({
    raw_material_id: transaction.rawMaterialId,
    type: dbType,
    quantity: transaction.quantity,
    remaining_balance: 0,
    date: transaction.date,
    reference_no: refText || undefined,
    performed_by: user,
    created_by: user,
    updated_by: user
  });

  if (txError) throw txError;

  // Update rate if new rate is provided in IN transaction
  if (transaction.type === 'IN' && transaction.rate && transaction.rate > 0) {
    const { error: rateErr } = await supabase
      .from('raw_materials')
      .update({ rate: transaction.rate, updated_by: user })
      .eq('id', transaction.rawMaterialId);
    if (rateErr) throw rateErr;
  }

  const txMonth = String(transaction.date || '').slice(0, 7);
  await recomputeRawMaterialLedger(transaction.rawMaterialId, user, {
    preserveAuditMonth: /^\d{4}-(0[1-9]|1[0-2])$/.test(txMonth) ? txMonth : undefined,
  });

  await logActivity({
    user,
    action: `Added ${transaction.type} transaction for RM (${transaction.quantity})`,
    entity: 'raw_materials',
    referenceId: transaction.rawMaterialId,
  });
};

export const adjustRawMaterialStock = async ({
  rawMaterialId,
  auditedStock,
  reason,
  date,
  user
}: {
  rawMaterialId: string;
  auditedStock: number;
  reason?: string;
  date: string;
  user: string;
}): Promise<{ difference: number }> => {
  const { data: rmData, error: rmError } = await supabase
    .from('raw_materials')
    .select('name')
    .eq('id', rawMaterialId)
    .single();
  if (rmError) throw rmError;

  const targetMonth = String(date || '').slice(0, 7);
  const { difference } = await recomputeRawMaterialLedger(rawMaterialId, user, {
    explicitAudit: {
      month: targetMonth,
      auditedStock: roundQty(auditedStock),
      date,
      reason: reason || 'Physical Stock Audit Count',
    },
  });

  await logActivity({
    user,
    action: `Audited stock adjustment for RM ${rmData.name} (${targetMonth}): Diff ${difference >= 0 ? '+' : ''}${difference} -> Month Closing: ${auditedStock}`,
    entity: 'raw_materials',
    referenceId: rawMaterialId,
  });

  return { difference };
};

export const createRawMaterial = async (
  record: {
    name: string;
    openingQty?: number;
    rate?: number;
    unit?: string;
  },
  user: string
): Promise<string> => {
  const opening = Number(record.openingQty) || 0;
  const rate = Number(record.rate) || 0;

  const { data, error } = await supabase.from('raw_materials').insert({
    name: record.name.trim(),
    opening_qty: opening,
    closing_balance: opening,
    rate: rate,
    created_by: user,
    updated_by: user,
  }).select('id').single();

  if (error) {
    console.error('Error creating RM:', error);
    throw error;
  }

  await logActivity({
    user,
    action: `Created Raw Material: ${record.name} (Opening: ${opening}, Rate: ₹${rate})`,
    entity: 'raw_materials',
    referenceId: data.id,
  });

  return data.id;
};

export const bulkImportRawMaterials = async (
  items: Array<{
    name: string;
    openingQty?: number;
    rate?: number;
  }>,
  user: string
): Promise<{ createdCount: number; updatedCount: number }> => {
  // Fetch existing raw materials
  const { data: existing = [], error: fetchErr } = await supabase
    .from('raw_materials')
    .select('id, name, opening_qty, closing_balance, rate, in_qty, out_qty');

  if (fetchErr) throw fetchErr;

  const existingMap = new Map<string, any>();
  existing?.forEach((rm: any) => {
    existingMap.set(rm.name.trim().toLowerCase(), rm);
  });

  let createdCount = 0;
  let updatedCount = 0;

  for (const item of items) {
    const trimmedName = item.name.trim();
    if (!trimmedName) continue;

    const key = trimmedName.toLowerCase();
    const opnQty = Number(item.openingQty) || 0;
    const rate = Number(item.rate) || 0;

    if (existingMap.has(key)) {
      // Update existing item opening/rate/balance
      const current = existingMap.get(key);
      const diff = opnQty - Number(current.opening_qty || 0);
      const newBal = Number(current.closing_balance || 0) + diff;

      await supabase
        .from('raw_materials')
        .update({
          opening_qty: opnQty,
          closing_balance: newBal >= 0 ? newBal : opnQty,
          rate: rate > 0 ? rate : current.rate,
          updated_by: user
        })
        .eq('id', current.id);

      updatedCount++;
    } else {
      // Create new
      const { data: newRow, error: insErr } = await supabase
        .from('raw_materials')
        .insert({
          name: trimmedName,
          opening_qty: opnQty,
          closing_balance: opnQty,
          in_qty: 0,
          out_qty: 0,
          rate: rate,
          created_by: user,
          updated_by: user
        })
        .select('id')
        .single();

      if (!insErr && newRow) {
        existingMap.set(key, { id: newRow.id, name: trimmedName });
        createdCount++;
      }
    }
  }

  await logActivity({
    user,
    action: `Bulk Imported Raw Materials: ${createdCount} created, ${updatedCount} updated`,
    entity: 'raw_materials',
    referenceId: 'bulk_import',
  });

  return { createdCount, updatedCount };
};

export const updateRawMaterialTransaction = async (
  transactionId: string,
  updatedData: Partial<RawMaterialTransaction>,
  user: string
): Promise<void> => {
  // Fetch existing transaction
  const { data: existingTx, error: fetchErr } = await supabase
    .from('raw_material_transactions')
    .select('*')
    .eq('id', transactionId)
    .single();

  if (fetchErr) throw fetchErr;

  let refText = updatedData.referenceNo || '';
  if (updatedData.supplierName) {
    refText = refText ? `${refText} | Supplier: ${updatedData.supplierName}` : `Supplier: ${updatedData.supplierName}`;
  }
  if (updatedData.rate && updatedData.rate > 0) {
    refText = refText ? `${refText} (Rate: ₹${updatedData.rate})` : `Rate: ₹${updatedData.rate}`;
  }
  if (updatedData.remarks) {
    refText = refText ? `${refText} - ${updatedData.remarks}` : updatedData.remarks;
  }

  // Handle quantity change
  const oldQty = Number(existingTx.quantity) || 0;
  const newQty = updatedData.quantity !== undefined ? updatedData.quantity : oldQty;

  const updatePayload: any = {
    date: updatedData.date || existingTx.date,
    quantity: newQty,
    reference_no: refText || existingTx.reference_no,
    updated_by: user,
  };

  const { error: updateErr } = await supabase
    .from('raw_material_transactions')
    .update(updatePayload)
    .eq('id', transactionId);

  if (updateErr) throw updateErr;

  const oldMonth = String(existingTx.date || '').slice(0, 7);
  const newMonth = String(updatePayload.date || '').slice(0, 7);
  const monthToReconcile = !isAuditReference(existingTx.reference_no) && /^\d{4}-(0[1-9]|1[0-2])$/.test(newMonth)
    ? newMonth
    : undefined;

  if (!isAuditReference(existingTx.reference_no) && oldMonth !== newMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(oldMonth)) {
    await recomputeRawMaterialLedger(existingTx.raw_material_id, user, {
      preserveAuditMonth: oldMonth,
    });
  }

  await recomputeRawMaterialLedger(existingTx.raw_material_id, user, {
    preserveAuditMonth: monthToReconcile,
  });

  await logActivity({
    user,
    action: `Updated RM transaction ${transactionId} (Old Qty: ${oldQty}, New Qty: ${newQty})`,
    entity: 'raw_material_transactions',
    referenceId: transactionId,
  });
};

export const deleteRawMaterialTransaction = async (
  transactionId: string,
  user: string
): Promise<void> => {
  // Fetch existing transaction
  const { data: existingTx, error: fetchErr } = await supabase
    .from('raw_material_transactions')
    .select('*')
    .eq('id', transactionId)
    .single();

  if (fetchErr) throw fetchErr;

  // Delete transaction
  const { error: deleteErr } = await supabase
    .from('raw_material_transactions')
    .delete()
    .eq('id', transactionId);

  if (deleteErr) throw deleteErr;

  const qty = Number(existingTx.quantity) || 0;
  const txMonth = String(existingTx.date || '').slice(0, 7);

  await recomputeRawMaterialLedger(existingTx.raw_material_id, user, {
    preserveAuditMonth: !isAuditReference(existingTx.reference_no) && /^\d{4}-(0[1-9]|1[0-2])$/.test(txMonth)
      ? txMonth
      : undefined,
  });

  await logActivity({
    user,
    action: `Deleted RM transaction ${transactionId} (Qty: ${qty})`,
    entity: 'raw_material_transactions',
    referenceId: transactionId,
  });
};

const mapRawMaterialRow = (row: any): RawMaterial => ({
  id: row.id,
  name: row.name,
  openingQty: Number(row.opening_qty) || 0,
  inQty: Number(row.in_qty) || 0,
  outQty: Number(row.out_qty) || 0,
  closingBalance: Number(row.closing_balance) || 0,
  rate: Number(row.rate) || 0,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by,
  updatedBy: row.updated_by,
  isArchived: row.is_archived || false,
});

const mapTransactionRow = (row: any): RawMaterialTransaction => {
  const ref = row.reference_no || '';
  const isAudit = ref.includes('[AUDIT ADJUSTMENT]');
  
  // Extract rate if present in reference (e.g., Rate: ₹45.5)
  let extractedRate: number | undefined;
  const rateMatch = ref.match(/Rate:\s*₹?([\d.]+)/i);
  if (rateMatch && rateMatch[1]) {
    extractedRate = parseFloat(rateMatch[1]);
  }

  // Extract supplier if present
  let extractedSupplier: string | undefined;
  const supplierMatch = ref.match(/Supplier:\s*([^|(-]+)/i);
  if (supplierMatch && supplierMatch[1]) {
    extractedSupplier = supplierMatch[1].trim();
  }

  return {
    id: row.id,
    rawMaterialId: row.raw_material_id,
    type: isAudit ? 'ADJUSTMENT' : (row.type as 'IN' | 'OUT'),
    quantity: Number(row.quantity) || 0,
    rate: extractedRate,
    amount: extractedRate ? extractedRate * Number(row.quantity) : undefined,
    remainingBalance: Number(row.remaining_balance) || 0,
    date: row.date,
    referenceNo: row.reference_no,
    supplierName: extractedSupplier,
    performedBy: row.performed_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    isArchived: row.is_archived || false,
  };
};
