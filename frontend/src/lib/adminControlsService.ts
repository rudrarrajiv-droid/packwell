import { supabase } from './supabase/config';
import { logActivity } from './supabase/activityLogService';

export interface AdminSystemControls {
  allowDirectJobCardCreate: boolean;
  allowJobCardSpecCorrection: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

const ADMIN_CONTROLS_ENTITY = 'adminSystemControls';
const LOCAL_STORAGE_KEY = 'packwell_admin_system_controls';

export const DEFAULT_ADMIN_CONTROLS: AdminSystemControls = {
  allowDirectJobCardCreate: false,
  allowJobCardSpecCorrection: false,
  updatedAt: null,
  updatedBy: null,
};

const readCachedControls = (): AdminSystemControls | null => {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      allowDirectJobCardCreate: Boolean(parsed.allowDirectJobCardCreate),
      allowJobCardSpecCorrection: Boolean(parsed.allowJobCardSpecCorrection),
      updatedAt: parsed.updatedAt ?? null,
      updatedBy: parsed.updatedBy ?? null,
    };
  } catch {
    return null;
  }
};

const writeCachedControls = (controls: AdminSystemControls) => {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(controls));
  } catch {
    // ignore storage quota errors
  }
};

export const getAdminSystemControls = async (): Promise<AdminSystemControls> => {
  try {
    const { data, error } = await supabase
      .from('activity_logs')
      .select('details, app_user, logged_at')
      .eq('entity', ADMIN_CONTROLS_ENTITY)
      .order('logged_at', { ascending: false })
      .limit(1);

    if (!error && data && data.length > 0 && data[0].details) {
      const parsed = JSON.parse(data[0].details);
      const result: AdminSystemControls = {
        allowDirectJobCardCreate: Boolean(parsed.allowDirectJobCardCreate),
        allowJobCardSpecCorrection: Boolean(parsed.allowJobCardSpecCorrection),
        updatedAt: data[0].logged_at ?? parsed.updatedAt ?? null,
        updatedBy: data[0].app_user ?? parsed.updatedBy ?? null,
      };
      writeCachedControls(result);
      return result;
    }
  } catch (err) {
    console.warn('Could not fetch admin system controls from Supabase:', err);
  }

  return readCachedControls() || DEFAULT_ADMIN_CONTROLS;
};

export const saveAdminSystemControls = async (
  controls: Pick<AdminSystemControls, 'allowDirectJobCardCreate' | 'allowJobCardSpecCorrection'>,
  user: string = 'Admin'
): Promise<AdminSystemControls> => {
  const now = new Date().toISOString();
  const payload: AdminSystemControls = {
    allowDirectJobCardCreate: Boolean(controls.allowDirectJobCardCreate),
    allowJobCardSpecCorrection: Boolean(controls.allowJobCardSpecCorrection),
    updatedAt: now,
    updatedBy: user,
  };

  writeCachedControls(payload);

  await logActivity({
    user,
    action: 'Updated Admin System Controls',
    entity: ADMIN_CONTROLS_ENTITY,
    details: JSON.stringify(payload),
  });

  return payload;
};
