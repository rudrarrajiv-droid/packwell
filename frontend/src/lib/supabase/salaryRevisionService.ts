import { supabase } from './config';
import { getAttendanceByDateRange, type AttendanceRecord } from './attendanceService';
import type { AppUser } from '../auth/users';
import type { Employee, PublicSalaryRevisionsConfig } from './employeeService';

export interface SalaryRevision {
  id: string;
  effectiveDate: string; // YYYY-MM-DD
  newBasicSalary: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeSalaryVault {
  employeeId: string;
  baseBasicSalary: number;
  visibility: 'HIDDEN' | 'VISIBLE';
  revisions: SalaryRevision[];
  updatedAt: string;
  updatedBy: string;
}

export interface SalaryVaultPayload {
  v: 1;
  employees: Record<string, EmployeeSalaryVault>;
}

const VAULT_PIN_KEY = 'salary-vault-pin-rajiv';
const VAULT_DATA_KEY = 'salary-vault-data-rajiv';
const PIN_SALT = 'packwell-salary-vault-v1:';
const DATA_PREFIX = 'pwv1:';

/**
 * Strictly restricts confidential salary revision & owner preview access
 * to RAJIV PAL only (excludes PACKWELL and SHUBHAM).
 */
export const isOwnerSalaryAdmin = (user: Pick<AppUser, 'id' | 'email'> | null | undefined): boolean => {
  if (!user) return false;
  return user.id === 'user-admin-rajiv' || user.email?.toLowerCase() === 'admin@packwell.com';
};

export const getTodayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const normalizeDateStr = (dateStr: string): string => {
  if (!dateStr) return '';
  return String(dateStr).split('T')[0].trim();
};

const hashPin = async (pin: string): Promise<string> => {
  const input = `${PIN_SALT}${pin.trim()}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `sha256:${hex}`;
    }
  } catch {
    // Fall back to deterministic JS hash on restricted contexts
  }

  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `v1:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)}`;
};

const encodeVaultPayload = (payload: SalaryVaultPayload): string => {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `${DATA_PREFIX}${btoa(binary)}`;
};

const decodeVaultPayload = (raw: string | null | undefined): SalaryVaultPayload => {
  if (!raw) return { v: 1, employees: {} };
  try {
    let jsonStr = raw;
    if (raw.startsWith(DATA_PREFIX)) {
      const binary = atob(raw.slice(DATA_PREFIX.length));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonStr = new TextDecoder().decode(bytes);
    }
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object' && parsed.employees && typeof parsed.employees === 'object') {
      return {
        v: 1,
        employees: parsed.employees,
      };
    }
  } catch (err) {
    console.error('Failed to decode salary vault payload:', err);
  }
  return { v: 1, employees: {} };
};

export const sortRevisionsAsc = (revisions: SalaryRevision[]): SalaryRevision[] =>
  [...revisions].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));

/**
 * Resolves the active basic salary for a given YYYY-MM-DD date from a base
 * salary and an ascending list of revisions.
 */
export const getEffectiveSalaryForDate = (
  baseSalary: number,
  revisions: SalaryRevision[] | undefined,
  dateStr: string
): number => {
  const targetDate = normalizeDateStr(dateStr);
  let active = Number(baseSalary) || 0;
  if (!revisions || revisions.length === 0 || !targetDate) return active;

  for (const rev of sortRevisionsAsc(revisions)) {
    if (rev.effectiveDate && normalizeDateStr(rev.effectiveDate) <= targetDate) {
      active = Number(rev.newBasicSalary) || 0;
    }
  }
  return active;
};

/**
 * Resolves the PUBLIC / VISIBLE basic salary on a given date for normal UI screens
 * and daily attendance saving. Hidden revisions do NOT appear in `publicSalaryRevisions`.
 */
export const getPublicBasicSalaryForDate = (emp: Employee, dateStr: string): number => {
  const pub = emp.publicSalaryRevisions;
  if (!pub || !Array.isArray(pub.revisions) || pub.revisions.length === 0) {
    return Number(emp.basicSalary) || 0;
  }
  return getEffectiveSalaryForDate(pub.baseBasicSalary, pub.revisions, dateStr);
};

/**
 * Resolves the ACTUAL basic salary on a given date (including HIDDEN revisions)
 * for Rajiv's PIN-unlocked Owner Vault & Owner Salary Sheet.
 */
export const getActualBasicSalaryForDate = (
  emp: Employee,
  vaultMap: Record<string, EmployeeSalaryVault>,
  dateStr: string
): number => {
  const entry = emp.id ? vaultMap[emp.id] : undefined;
  if (!entry || !entry.revisions || entry.revisions.length === 0) {
    return getPublicBasicSalaryForDate(emp, dateStr);
  }
  return getEffectiveSalaryForDate(entry.baseBasicSalary, entry.revisions, dateStr);
};

/**
 * Pure deterministic attendance amount calculator matching DailyEntryTab math.
 */
export const calculateDailyAmountsForSalary = (
  basicSalary: number,
  dateStr: string,
  present: number,
  otHours: number
): { perDayAmount: number; otAmount: number } => {
  const cleanDate = normalizeDateStr(dateStr);
  const parts = cleanDate.split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = parts[1] || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate() || 30;
  const perDayRate = (Number(basicSalary) || 0) / daysInMonth;
  const perDayAmount = perDayRate * (Number(present) || 0);
  const perHourRate = perDayRate / 8;
  const otAmount = perHourRate * (Number(otHours) || 0);
  return { perDayAmount, otAmount };
};

/**
 * Recomputes perDayAmount & otAmount on attendance records using each employee's
 * ACTUAL applicable basic salary for that date (including hidden revisions),
 * for plant-wide aggregates (Conversion Cost, Conversion Report, P&L).
 */
export const applyActualSalaryRevisionsToAttendance = (
  attendance: AttendanceRecord[],
  employees: Employee[],
  vault: SalaryVaultPayload | null | undefined
): AttendanceRecord[] => {
  if (!vault || !vault.employees || Object.keys(vault.employees).length === 0) {
    return attendance;
  }

  const empMap = new Map<string, Employee>();
  for (const emp of employees) {
    if (emp.id) empMap.set(emp.id, emp);
  }

  return attendance.map((r) => {
    const emp = empMap.get(r.employeeId);
    const vaultEntry = vault.employees[r.employeeId];
    if (!emp || !vaultEntry || !vaultEntry.revisions || vaultEntry.revisions.length === 0) {
      return r;
    }

    const actualBasic = getActualBasicSalaryForDate(emp, vault.employees, r.date);
    const { perDayAmount, otAmount } = calculateDailyAmountsForSalary(
      actualBasic,
      r.date,
      r.present,
      r.otHours
    );

    return {
      ...r,
      perDayAmount,
      otAmount,
    };
  });
};

// ---------------- PIN Management ----------------

export const hasSalaryVaultPin = async (): Promise<boolean> => {
  const { data, error } = await supabase
    .from('user_credentials')
    .select('password')
    .eq('user_id', VAULT_PIN_KEY)
    .maybeSingle();

  if (error) {
    console.error('Error checking vault PIN:', error);
    throw error;
  }
  return Boolean(data?.password);
};

export const setSalaryVaultPin = async (newPin: string): Promise<void> => {
  const clean = newPin.trim();
  if (clean.length < 4) {
    throw new Error('PIN must be at least 4 characters.');
  }
  const hashed = await hashPin(clean);
  const { error } = await supabase
    .from('user_credentials')
    .upsert({
      user_id: VAULT_PIN_KEY,
      password: hashed,
      updated_at: new Date().toISOString(),
    });

  if (error) {
    console.error('Error saving vault PIN:', error);
    throw error;
  }
};

export const verifySalaryVaultPin = async (pin: string): Promise<boolean> => {
  const { data, error } = await supabase
    .from('user_credentials')
    .select('password')
    .eq('user_id', VAULT_PIN_KEY)
    .maybeSingle();

  if (error) {
    console.error('Error verifying vault PIN:', error);
    throw error;
  }
  if (!data?.password) return false;
  const hashed = await hashPin(pin.trim());
  return data.password === hashed;
};

// ---------------- Vault Data CRUD ----------------

export const getSalaryVaultPayload = async (): Promise<SalaryVaultPayload> => {
  const { data, error } = await supabase
    .from('user_credentials')
    .select('password')
    .eq('user_id', VAULT_DATA_KEY)
    .maybeSingle();

  if (error) {
    console.error('Error loading salary vault:', error);
    throw error;
  }
  return decodeVaultPayload(data?.password);
};

const saveSalaryVaultPayload = async (payload: SalaryVaultPayload): Promise<void> => {
  const encoded = encodeVaultPayload(payload);
  const { error } = await supabase
    .from('user_credentials')
    .upsert({
      user_id: VAULT_DATA_KEY,
      password: encoded,
      updated_at: new Date().toISOString(),
    });

  if (error) {
    console.error('Error saving salary vault:', error);
    throw error;
  }
};

/**
 * Updates `public.employees` (`basic_salary` and `raw_data.publicSalaryRevisions`)
 * and recalculates all saved attendance rows from `syncFromDate` onward so that
 * normal screens either show+calculate the published revisions (VISIBLE) or revert
 * cleanly to base/old basic salary (HIDDEN).
 */
const syncEmployeePublicStateAndAttendance = async (
  emp: Employee,
  vaultEntry: EmployeeSalaryVault | null,
  syncFromDate: string,
  actorName: string
): Promise<{ updatedDays: number }> => {
  if (!emp.id) return { updatedDays: 0 };

  const today = getTodayIso();
  const isVisible = Boolean(
    vaultEntry && vaultEntry.visibility === 'VISIBLE' && vaultEntry.revisions.length > 0
  );

  // Fetch existing raw_data so unrelated fields (father_name, address, etc.) remain intact
  const { data: existingRow, error: fetchErr } = await supabase
    .from('employees')
    .select('raw_data, basic_salary')
    .eq('firestore_document_id', emp.id)
    .maybeSingle();

  if (fetchErr) throw fetchErr;

  const existingRaw: Record<string, any> =
    existingRow?.raw_data && typeof existingRow.raw_data === 'object'
      ? { ...existingRow.raw_data }
      : {};

  let nextBasicOnRow: number;
  if (isVisible && vaultEntry) {
    const publicConfig: PublicSalaryRevisionsConfig = {
      baseBasicSalary: vaultEntry.baseBasicSalary,
      revisions: sortRevisionsAsc(vaultEntry.revisions),
    };
    nextBasicOnRow = getEffectiveSalaryForDate(
      vaultEntry.baseBasicSalary,
      vaultEntry.revisions,
      today
    );
    existingRaw.basic_salary = nextBasicOnRow;
    existingRaw.publicSalaryRevisions = publicConfig;
  } else {
    nextBasicOnRow = vaultEntry ? vaultEntry.baseBasicSalary : Number(emp.basicSalary) || 0;
    existingRaw.basic_salary = nextBasicOnRow;
    delete existingRaw.publicSalaryRevisions;
  }

  const { error: updateErr } = await supabase
    .from('employees')
    .update({
      basic_salary: nextBasicOnRow,
      raw_data: existingRaw,
      updated_by: actorName,
      updated_at: new Date().toISOString(),
    })
    .eq('firestore_document_id', emp.id);

  if (updateErr) throw updateErr;

  if (!syncFromDate) return { updatedDays: 0 };

  // Fetch all attendance rows from syncFromDate onward so mid-month / past dates sync accurately
  const rangeRecords = await getAttendanceByDateRange(syncFromDate, '2099-12-31');
  if (rangeRecords.length === 0) return { updatedDays: 0 };

  // Group all records by date (replace_daily_attendance replaces an entire date)
  const recordsByDate = new Map<string, typeof rangeRecords>();
  for (const rec of rangeRecords) {
    const d = normalizeDateStr(rec.date);
    if (!d) continue;
    const list = recordsByDate.get(d);
    if (list) list.push(rec);
    else recordsByDate.set(d, [rec]);
  }

  const datesToUpdate: { date: string; payload: any[] }[] = [];

  for (const [dateStr, dayRecords] of recordsByDate.entries()) {
    const hasEmp = dayRecords.some((r) => r.employeeId === emp.id);
    if (!hasEmp) continue;

    const targetBasicForDate =
      isVisible && vaultEntry
        ? getEffectiveSalaryForDate(vaultEntry.baseBasicSalary, vaultEntry.revisions, dateStr)
        : vaultEntry
        ? vaultEntry.baseBasicSalary
        : Number(emp.basicSalary) || 0;

    let changed = false;
    const payload = dayRecords.map((r) => {
      if (r.employeeId !== emp.id) {
        return {
          id: r.id || crypto.randomUUID(),
          employeeId: r.employeeId,
          present: r.present,
          otHours: r.otHours,
          refreshment: r.refreshment,
          perDayAmount: r.perDayAmount,
          otAmount: r.otAmount,
        };
      }

      const { perDayAmount, otAmount } = calculateDailyAmountsForSalary(
        targetBasicForDate,
        dateStr,
        r.present,
        r.otHours
      );

      if (
        Math.abs((Number(r.perDayAmount) || 0) - perDayAmount) > 0.005 ||
        Math.abs((Number(r.otAmount) || 0) - otAmount) > 0.005
      ) {
        changed = true;
      }

      return {
        id: r.id || crypto.randomUUID(),
        employeeId: r.employeeId,
        present: r.present,
        otHours: r.otHours,
        refreshment: r.refreshment,
        perDayAmount,
        otAmount,
      };
    });

    if (changed) {
      datesToUpdate.push({ date: dateStr, payload });
    }
  }

  // Execute in small parallel batches
  const BATCH_SIZE = 5;
  for (let i = 0; i < datesToUpdate.length; i += BATCH_SIZE) {
    const chunk = datesToUpdate.slice(i, i + BATCH_SIZE);
    await Promise.all(
      chunk.map(async ({ date, payload }) => {
        const { error } = await supabase.rpc('replace_daily_attendance', {
          p_date: date,
          p_records: payload,
          p_user: actorName,
        });
        if (error) {
          console.error(`Error recalculating attendance on ${date}:`, error);
          throw error;
        }
      })
    );
  }

  return { updatedDays: datesToUpdate.length };
};

const getEarliestEffectiveDate = (revisions: SalaryRevision[]): string => {
  if (!revisions.length) return '';
  return sortRevisionsAsc(revisions)[0].effectiveDate;
};

/**
 * Adds or updates a confidential salary revision for an employee.
 * Persists both the revision and the employee's visibility preference.
 */
export const upsertEmployeeSalaryRevision = async (params: {
  employee: Employee;
  baseBasicSalary?: number;
  revisionId?: string;
  effectiveDate: string;
  newBasicSalary: number;
  note?: string;
  visibility?: 'HIDDEN' | 'VISIBLE';
  actorName: string;
}): Promise<{ payload: SalaryVaultPayload; updatedDays: number }> => {
  const { employee, actorName } = params;
  if (!employee.id) throw new Error('Employee ID is required.');

  const cleanDate = normalizeDateStr(params.effectiveDate);
  if (!cleanDate) throw new Error('Applicable date is required.');
  if (isNaN(params.newBasicSalary) || params.newBasicSalary < 0) {
    throw new Error('Valid new basic salary is required.');
  }

  const payload = await getSalaryVaultPayload();
  const existing = payload.employees[employee.id];
  const now = new Date().toISOString();

  const resolvedBase =
    params.baseBasicSalary !== undefined && !isNaN(params.baseBasicSalary)
      ? params.baseBasicSalary
      : existing
      ? existing.baseBasicSalary
      : employee.publicSalaryRevisions?.baseBasicSalary ?? (Number(employee.basicSalary) || 0);

  const visibility: 'HIDDEN' | 'VISIBLE' =
    params.visibility ?? existing?.visibility ?? 'HIDDEN';

  let revisions = existing ? [...existing.revisions] : [];
  let earliestAffected = cleanDate;
  if (revisions.length > 0) {
    const prevEarliest = getEarliestEffectiveDate(revisions);
    if (prevEarliest && prevEarliest < earliestAffected) earliestAffected = prevEarliest;
  }

  if (params.revisionId) {
    revisions = revisions.map((r) =>
      r.id === params.revisionId
        ? {
            ...r,
            effectiveDate: cleanDate,
            newBasicSalary: Number(params.newBasicSalary),
            note: params.note?.trim() || undefined,
            updatedAt: now,
          }
        : r
    );
  } else {
    revisions.push({
      id: crypto.randomUUID(),
      effectiveDate: cleanDate,
      newBasicSalary: Number(params.newBasicSalary),
      note: params.note?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  revisions = sortRevisionsAsc(revisions);

  const nextEntry: EmployeeSalaryVault = {
    employeeId: employee.id,
    baseBasicSalary: resolvedBase,
    visibility,
    revisions,
    updatedAt: now,
    updatedBy: actorName,
  };

  payload.employees[employee.id] = nextEntry;
  await saveSalaryVaultPayload(payload);

  const { updatedDays } = await syncEmployeePublicStateAndAttendance(
    employee,
    nextEntry,
    earliestAffected,
    actorName
  );

  return { payload, updatedDays };
};

/**
 * Toggles an employee's persistent visibility state between HIDDEN (Option B)
 * and VISIBLE (Show Permanently on all screens & sync attendance).
 */
export const setEmployeeSalaryVisibility = async (params: {
  employee: Employee;
  visibility: 'HIDDEN' | 'VISIBLE';
  actorName: string;
}): Promise<{ payload: SalaryVaultPayload; updatedDays: number }> => {
  const { employee, visibility, actorName } = params;
  if (!employee.id) throw new Error('Employee ID is required.');

  const payload = await getSalaryVaultPayload();
  const existing = payload.employees[employee.id];
  if (!existing) {
    throw new Error('No confidential salary revision found for this employee.');
  }

  const now = new Date().toISOString();
  const nextEntry: EmployeeSalaryVault = {
    ...existing,
    visibility,
    updatedAt: now,
    updatedBy: actorName,
  };

  payload.employees[employee.id] = nextEntry;
  await saveSalaryVaultPayload(payload);

  const syncFrom = getEarliestEffectiveDate(nextEntry.revisions);
  const { updatedDays } = await syncEmployeePublicStateAndAttendance(
    employee,
    nextEntry,
    syncFrom,
    actorName
  );

  return { payload, updatedDays };
};

/**
 * Deletes a single revision for an employee and re-syncs if needed.
 */
export const deleteEmployeeSalaryRevision = async (params: {
  employee: Employee;
  revisionId: string;
  actorName: string;
}): Promise<{ payload: SalaryVaultPayload; updatedDays: number }> => {
  const { employee, revisionId, actorName } = params;
  if (!employee.id) throw new Error('Employee ID is required.');

  const payload = await getSalaryVaultPayload();
  const existing = payload.employees[employee.id];
  if (!existing) return { payload, updatedDays: 0 };

  const targetRev = existing.revisions.find((r) => r.id === revisionId);
  const prevEarliest = getEarliestEffectiveDate(existing.revisions);
  const remaining = sortRevisionsAsc(existing.revisions.filter((r) => r.id !== revisionId));

  let nextEntry: EmployeeSalaryVault | null = null;
  if (remaining.length === 0) {
    const revertedEntry: EmployeeSalaryVault = {
      ...existing,
      revisions: [],
      visibility: 'HIDDEN',
      updatedAt: new Date().toISOString(),
      updatedBy: actorName,
    };
    delete payload.employees[employee.id];
    nextEntry = revertedEntry;
  } else {
    nextEntry = {
      ...existing,
      revisions: remaining,
      updatedAt: new Date().toISOString(),
      updatedBy: actorName,
    };
    payload.employees[employee.id] = nextEntry;
  }

  await saveSalaryVaultPayload(payload);

  const syncFrom = targetRev?.effectiveDate || prevEarliest;
  const { updatedDays } = await syncEmployeePublicStateAndAttendance(
    employee,
    nextEntry,
    syncFrom,
    actorName
  );

  return { payload, updatedDays };
};
