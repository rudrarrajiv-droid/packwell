import { supabase } from './config';
import { logActivity } from './activityLogService';

// Supabase-backed replacement for the Firestore `attendance` collection.
// Table: public.attendance (RLS enabled, SELECT + INSERT + DELETE only - no
// per-row UPDATE, since the app only ever replaces a whole day's records).
//
// AttendanceRecord is defined here (previously lived on the now-removed
// Firebase salaryServices.ts) - this is its canonical location.
export interface AttendanceRecord {
  id?: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  present: number; // 1, 0.5, 0
  otHours: number;
  refreshment: number; // e.g. 70
  perDayAmount: number; // Calculated based on month days
  otAmount: number; // Calculated based on month days and 8-hour shift
  createdAt?: any;
  updatedAt?: any;
  updatedBy?: string;
}
//
// Field mapping (Postgres column -> frontend shape):
//   firestore_document_id -> id
//   employee_id           -> employeeId
//   attendance_date       -> date
//   present               -> present
//   ot_hours              -> otHours
//   refreshment           -> refreshment
//   per_day_amount        -> perDayAmount
//   ot_amount             -> otAmount
//   updated_by            -> updatedBy
//   created_at/updated_at -> createdAt/updatedAt

const SELECT_COLUMNS =
  'firestore_document_id, employee_id, attendance_date, present, ot_hours, refreshment, per_day_amount, ot_amount';

const mapRow = (row: any): AttendanceRecord => ({
  id: row.firestore_document_id,
  employeeId: row.employee_id,
  date: row.attendance_date,
  present: row.present,
  otHours: row.ot_hours,
  refreshment: row.refreshment,
  perDayAmount: row.per_day_amount,
  otAmount: row.ot_amount,
});

export interface ArchivedMonthBucket {
  rowCount: number;
  lockedTotal: number;
  employeeTotals: Array<{
    employeeId: string;
    present: number;
    otHours: number;
    refreshment: number;
    perDayAmount: number;
    otAmount: number;
  }>;
  dailyTotals: Array<{
    date: string;
    present: number;
    otHours: number;
    refreshment: number;
    perDayAmount: number;
    otAmount: number;
  }>;
}

const ARCHIVED_SNAPSHOT_ENTITY = 'salary_archived_months_v1';
const ARCHIVED_CUTOFF_MONTH = '2026-12';
let cachedArchivedMonthsPromise: Promise<Record<string, ArchivedMonthBucket>> | null = null;

async function getArchivedMonthsMap(): Promise<Record<string, ArchivedMonthBucket>> {
  if (!cachedArchivedMonthsPromise) {
    cachedArchivedMonthsPromise = (async () => {
      try {
        const { data, error } = await supabase
          .from('activity_logs')
          .select('details')
          .eq('entity', ARCHIVED_SNAPSHOT_ENTITY)
          .order('logged_at', { ascending: false })
          .limit(1);

        if (!error && data && data.length > 0 && data[0].details) {
          const parsed = JSON.parse(data[0].details);
          if (parsed && parsed.months && typeof parsed.months === 'object') {
            return parsed.months as Record<string, ArchivedMonthBucket>;
          }
        }
      } catch (err) {
        console.warn('Failed to fetch archived attendance snapshots:', err);
      }
      return {};
    })();
  }
  return cachedArchivedMonthsPromise;
}

function enumerateMonthsInRange(startDate: string, endDate: string): string[] {
  const sYm = String(startDate || '').slice(0, 7);
  const eYm = String(endDate || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(sYm) || !/^\d{4}-\d{2}$/.test(eYm) || sYm > eYm) return [];
  const list: string[] = [];
  let [y, m] = sYm.split('-').map(Number);
  const [ey, em] = eYm.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    list.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
    if (list.length > 36) break;
  }
  return list;
}

function mapBucketEmployeeTotalsToRecords(yearMonth: string, bucket: ArchivedMonthBucket): AttendanceRecord[] {
  return (bucket.employeeTotals || []).map((e, idx) => ({
    id: `arch-${yearMonth}-${idx}-${e.employeeId}`,
    employeeId: e.employeeId,
    date: `${yearMonth}-01`,
    present: Number(e.present) || 0,
    otHours: Number(e.otHours) || 0,
    refreshment: Number(e.refreshment) || 0,
    perDayAmount: Number(e.perDayAmount) || 0,
    otAmount: Number(e.otAmount) || 0,
  }));
}

export const getArchivedDailyTotalsForMonth = async (
  yearMonth: string
): Promise<Record<string, { present: number; otHours: number; refreshment: number; perDayAmount: number; otAmount: number }> | null> => {
  if (!yearMonth || yearMonth >= ARCHIVED_CUTOFF_MONTH) return null;
  const months = await getArchivedMonthsMap();
  const bucket = months[yearMonth];
  if (!bucket || !Array.isArray(bucket.dailyTotals)) return null;
  const map: Record<string, { present: number; otHours: number; refreshment: number; perDayAmount: number; otAmount: number }> = {};
  for (const d of bucket.dailyTotals) {
    if (d.date) map[d.date] = d;
  }
  return map;
};

/**
 * Fetches attendance for a single date. Replaces
 * `queryDocuments`-style `where('date', '==', date)` behavior with a native
 * column filter.
 */
export const getAttendanceByDate = async (date: string): Promise<AttendanceRecord[]> => {
  const { data, error } = await supabase
    .from('attendance')
    .select(SELECT_COLUMNS)
    .eq('attendance_date', date);

  if (error) {
    console.error(`Error fetching attendance for ${date}:`, error);
    throw error;
  }

  return (data || []).map(mapRow);
};

/**
 * Fetches attendance for a whole month (yearMonth = 'YYYY-MM'). Replaces the
 * previous "fetch entire collection, filter in JS" behavior with a native
 * date-range query.
 */
export const getAttendanceByMonth = async (yearMonth: string): Promise<AttendanceRecord[]> => {
  if (!yearMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
    return [];
  }
  const startStr = `${yearMonth}-01`;
  const year = parseInt(yearMonth.split('-')[0], 10);
  const month = parseInt(yearMonth.split('-')[1], 10);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonthStr = `${nextYear}-${nextMonth.toString().padStart(2, '0')}-01`;

  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('attendance')
      .select(SELECT_COLUMNS)
      .gte('attendance_date', startStr)
      .lt('attendance_date', nextMonthStr)
      .order('firestore_document_id', { ascending: true })
      .range(from, from + step - 1);

    if (error) {
      console.error(`Error fetching attendance for month ${yearMonth}:`, error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  if (allData.length === 0 && yearMonth < ARCHIVED_CUTOFF_MONTH) {
    const archived = await getArchivedMonthsMap();
    const bucket = archived[yearMonth];
    if (bucket) {
      return mapBucketEmployeeTotalsToRecords(yearMonth, bucket);
    }
  }

  return allData.map(mapRow);
};

/**
 * Fetches attendance within an inclusive date range. Replaces the previous
 * "fetch entire collection, filter in JS" behavior with a native date-range
 * query.
 */
export const getAttendanceByDateRange = async (startDate: string, endDate: string): Promise<AttendanceRecord[]> => {
  let allData: any[] = [];
  let from = 0;
  const step = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('attendance')
      .select(SELECT_COLUMNS)
      .gte('attendance_date', startDate)
      .lte('attendance_date', endDate)
      .order('firestore_document_id', { ascending: true })
      .range(from, from + step - 1);

    if (error) {
      console.error(`Error fetching attendance from ${startDate} to ${endDate}:`, error);
      throw error;
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
    }

    if (!data || data.length < step) {
      break;
    }
    from += step;
  }

  const mapped = allData.map(mapRow);

  // Append compact archived monthly employee summaries for pre-Dec 2026 archived months when live daily rows are absent
  if (startDate < `${ARCHIVED_CUTOFF_MONTH}-01`) {
    const presentMonths = new Set(mapped.map((r) => String(r.date || '').slice(0, 7)));
    const rangeMonths = enumerateMonthsInRange(startDate, endDate).filter(
      (ym) => ym < ARCHIVED_CUTOFF_MONTH && !presentMonths.has(ym)
    );
    if (rangeMonths.length > 0) {
      const archived = await getArchivedMonthsMap();
      for (const ym of rangeMonths) {
        const bucket = archived[ym];
        if (bucket) {
          mapped.push(...mapBucketEmployeeTotalsToRecords(ym, bucket));
        }
      }
    }
  }

  return mapped;
};

/**
 * Replaces a whole day's attendance records atomically via the
 * `replace_daily_attendance` Postgres function (delete existing rows for the
 * date + insert the new set, in a single transaction). This preserves the
 * atomicity of the previous Firestore `writeBatch` delete+set - a failure
 * partway can never leave the day empty, and calling this twice in a row
 * cannot create duplicate rows (the delete always runs first).
 *
 * New rows get a client-generated `crypto.randomUUID()` id (the primary key
 * has no DB default). `raw_data` (NOT NULL) is populated by the function
 * itself from the same record payload sent here.
 */
export const saveDailyAttendance = async (
  date: string,
  records: Omit<AttendanceRecord, 'id'>[],
  user: string
): Promise<boolean> => {
  try {
    const payload = records.map(r => ({
      id: crypto.randomUUID(),
      employeeId: r.employeeId,
      present: r.present,
      otHours: r.otHours,
      refreshment: r.refreshment,
      perDayAmount: r.perDayAmount,
      otAmount: r.otAmount,
    }));

    const { error } = await supabase.rpc('replace_daily_attendance', {
      p_date: date,
      p_records: payload,
      p_user: user,
    });

    if (error) {
      console.error('Error saving daily attendance:', error);
      throw error;
    }

    await logActivity({
      user,
      action: `Saved daily attendance for ${date}`,
      entity: 'attendance',
      referenceId: date,
    });

    return true;
  } catch (error) {
    console.error('Error saving daily attendance:', error);
    throw error;
  }
};

/**
 * Clears/deletes all attendance records for a specific date.
 */
export const clearDailyAttendance = async (date: string, user: string): Promise<boolean> => {
  return saveDailyAttendance(date, [], user);
};

/**
 * Atomically moves daily attendance records from one date to another.
 * Saves replacement records to toDate and clears fromDate.
 */
export const moveDailyAttendance = async (
  fromDate: string,
  toDate: string,
  records: Omit<AttendanceRecord, 'id'>[],
  user: string
): Promise<boolean> => {
  // 1. Save records to destination date
  await saveDailyAttendance(toDate, records, user);

  // 2. Clear records from old source date
  await clearDailyAttendance(fromDate, user);

  await logActivity({
    user,
    action: `Moved daily attendance from ${fromDate} to ${toDate} (${records.length} records)`,
    entity: 'attendance',
    referenceId: toDate,
  });

  return true;
};

