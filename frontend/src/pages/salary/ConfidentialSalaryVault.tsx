import React, { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  ShieldCheck,
  Calendar,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { authenticate } from '../../lib/auth/users';
import { getEmployees, type Employee } from '../../lib/supabase/employeeService';
import {
  isOwnerSalaryAdmin,
  hasSalaryVaultPin,
  setSalaryVaultPin,
  verifySalaryVaultPin,
  getSalaryVaultPayload,
  upsertEmployeeSalaryRevision,
  setEmployeeSalaryVisibility,
  deleteEmployeeSalaryRevision,
  getTodayIso,
  getEffectiveSalaryForDate,
  sortRevisionsAsc,
  type SalaryVaultPayload,
  type SalaryRevision,
  type EmployeeSalaryVault,
} from '../../lib/supabase/salaryRevisionService';
import { cn } from '../../lib/utils';

interface PinGateProps {
  onUnlocked: (vault: SalaryVaultPayload) => void;
  onCancel?: () => void;
  compactTitle?: string;
}

export function SalaryVaultPinGate({ onUnlocked, onCancel, compactTitle }: PinGateProps) {
  const { user } = useAuth();
  const [checkingPin, setCheckingPin] = useState(true);
  const [pinExists, setPinExists] = useState(true);

  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [isResetMode, setIsResetMode] = useState(false);
  const [loginPassword, setLoginPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const exists = await hasSalaryVaultPin();
        if (active) setPinExists(exists);
      } catch (err: any) {
        if (active) setError(err?.message || 'Unable to verify PIN status.');
      } finally {
        if (active) setCheckingPin(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (!isOwnerSalaryAdmin(user)) return null;

  const handleSetupPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (pin.trim().length < 4) {
      setError('PIN kam se kam 4 digits/characters ka rakhein.');
      return;
    }
    if (pin !== confirmPin) {
      setError('Dono PIN match nahi ho rahe.');
      return;
    }

    setIsSubmitting(true);
    try {
      await setSalaryVaultPin(pin);
      const payload = await getSalaryVaultPayload();
      onUnlocked(payload);
    } catch (err: any) {
      setError(err?.message || 'PIN save karne me error aaya.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pin.trim()) {
      setError('Please enter your Owner PIN.');
      return;
    }

    setIsSubmitting(true);
    try {
      const ok = await verifySalaryVaultPin(pin);
      if (!ok) {
        setError('Galat PIN hai. Dubara check karein.');
        return;
      }
      const payload = await getSalaryVaultPayload();
      onUnlocked(payload);
    } catch (err: any) {
      setError(err?.message || 'Verification failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPinViaLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!loginPassword) {
      setError('Enter RAJIV PAL login password.');
      return;
    }
    if (pin.trim().length < 4) {
      setError('New PIN kam se kam 4 characters ka rakhein.');
      return;
    }
    if (pin !== confirmPin) {
      setError('Dono PIN match nahi ho rahe.');
      return;
    }

    setIsSubmitting(true);
    try {
      const verified = await authenticate('admin@packwell.com', loginPassword);
      if (!verified) {
        setError('RAJIV PAL login password galat hai.');
        return;
      }
      await setSalaryVaultPin(pin);
      const payload = await getSalaryVaultPayload();
      onUnlocked(payload);
    } catch (err: any) {
      setError(err?.message || 'PIN reset failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (checkingPin) {
    return (
      <div className="flex items-center justify-center py-6 text-sm text-muted-foreground gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Checking security lock...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">
              {compactTitle ||
                (!pinExists
                  ? 'Set Secret Owner PIN (First-Time Setup)'
                  : isResetMode
                  ? 'Reset Owner PIN'
                  : 'Enter Owner PIN to Unlock')}
            </h3>
            <p className="text-xs text-muted-foreground">
              {!pinExists
                ? 'Sirf aapke liye 4-8 digit PIN banayein (PACKWELL / SHUBHAM login par yeh hidden hai).'
                : isResetMode
                ? 'Apna RAJIV PAL account password verify karke naya PIN set karein.'
                : 'Tab/page chhodne par yeh automatically wapas lock ho jayega.'}
            </p>
          </div>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {error && (
        <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!pinExists || isResetMode ? (
        <form onSubmit={isResetMode ? handleResetPinViaLogin : handleSetupPin} className="space-y-3 max-w-sm">
          {isResetMode && (
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">
                RAJIV PAL Login Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Account password"
                className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-background"
                autoFocus
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">
              {isResetMode ? 'New Owner PIN' : 'Create Secret PIN (min 4 chars)'}
            </label>
            <input
              type="password"
              required
              minLength={4}
              maxLength={12}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="e.g. 4829"
              className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-background font-mono"
              autoFocus={!isResetMode}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Confirm PIN</label>
            <input
              type="password"
              required
              minLength={4}
              maxLength={12}
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value)}
              placeholder="Re-enter PIN"
              className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-background font-mono"
            />
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-bold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
              {isResetMode ? 'Reset PIN & Unlock' : 'Save PIN & Unlock'}
            </button>
            {isResetMode && (
              <button
                type="button"
                onClick={() => {
                  setIsResetMode(false);
                  setError(null);
                  setPin('');
                  setConfirmPin('');
                }}
                className="px-3 py-2 text-xs font-semibold rounded-lg border border-border hover:bg-muted"
              >
                Back
              </button>
            )}
          </div>
        </form>
      ) : (
        <form onSubmit={handleVerifyPin} className="space-y-3 max-w-sm">
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Owner PIN</label>
            <input
              type="password"
              required
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Enter Secret PIN"
              className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-background font-mono"
              autoFocus
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-bold rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
              Unlock
            </button>
            <button
              type="button"
              onClick={() => {
                setIsResetMode(true);
                setError(null);
                setPin('');
              }}
              className="text-xs font-medium text-muted-foreground hover:text-primary underline"
            >
              Forgot PIN?
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

interface VaultManagerProps {
  initialVault?: SalaryVaultPayload;
  onLock?: () => void;
  onVaultUpdated?: (vault: SalaryVaultPayload) => void;
}

export function ConfidentialSalaryVaultManager({
  initialVault,
  onLock,
  onVaultUpdated,
}: VaultManagerProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [vault, setVault] = useState<SalaryVaultPayload>(initialVault || { v: 1, employees: {} });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [busyEmployeeId, setBusyEmployeeId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add / Edit Revision Form State
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [editingRevId, setEditingRevId] = useState<string | null>(null);
  const [effectiveDate, setEffectiveDate] = useState(() => {
    const today = getTodayIso();
    return `${today.slice(0, 7)}-01`;
  });
  const [newBasicSalary, setNewBasicSalary] = useState('');
  const [note, setNote] = useState('');
  const [visibilityMode, setVisibilityMode] = useState<'HIDDEN' | 'VISIBLE'>('HIDDEN');

  // Filter / Search
  const [searchQuery, setSearchQuery] = useState('');
  const [visFilter, setVisFilter] = useState<'ALL' | 'HIDDEN' | 'VISIBLE'>('ALL');

  // Change PIN mini state
  const [showChangePin, setShowChangePin] = useState(false);
  const [nextPin, setNextPin] = useState('');
  const [confirmNextPin, setConfirmNextPin] = useState('');

  useEffect(() => {
    if (!isOwnerSalaryAdmin(user)) return;
    loadAll();
  }, [user?.id]);

  const loadAll = async () => {
    setIsLoading(true);
    try {
      const [emps, vaultData] = await Promise.all([
        getEmployees(false),
        initialVault ? Promise.resolve(initialVault) : getSalaryVaultPayload(),
      ]);
      setEmployees(emps);
      setVault(vaultData);
      onVaultUpdated?.(vaultData);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to load data.' });
    } finally {
      setIsLoading(false);
    }
  };

  const selectedEmployee = useMemo(
    () => employees.find((e) => e.id === selectedEmpId) || null,
    [employees, selectedEmpId]
  );

  const selectedEmpVault: EmployeeSalaryVault | undefined = selectedEmpId
    ? vault.employees[selectedEmpId]
    : undefined;

  const selectedBaseBasic = useMemo(() => {
    if (!selectedEmployee) return 0;
    if (selectedEmpVault) return selectedEmpVault.baseBasicSalary;
    return selectedEmployee.publicSalaryRevisions?.baseBasicSalary ?? Number(selectedEmployee.basicSalary || 0);
  }, [selectedEmployee, selectedEmpVault]);

  const handleSelectEmployee = (empId: string) => {
    setSelectedEmpId(empId);
    setEditingRevId(null);
    setNote('');
    const existing = vault.employees[empId];
    setVisibilityMode(existing?.visibility ?? 'HIDDEN');
    const emp = employees.find((e) => e.id === empId);
    if (emp) {
      const currentActual = existing
        ? getEffectiveSalaryForDate(existing.baseBasicSalary, existing.revisions, getTodayIso())
        : emp.basicSalary;
      setNewBasicSalary(String(currentActual || ''));
    } else {
      setNewBasicSalary('');
    }
  };

  const handleStartEditRevision = (emp: Employee, empVault: EmployeeSalaryVault, rev: SalaryRevision) => {
    setSelectedEmpId(emp.id!);
    setEditingRevId(rev.id);
    setEffectiveDate(rev.effectiveDate);
    setNewBasicSalary(String(rev.newBasicSalary));
    setNote(rev.note || '');
    setVisibilityMode(empVault.visibility);
    setStatusMsg(null);
  };

  const resetForm = () => {
    setEditingRevId(null);
    setSelectedEmpId('');
    setNewBasicSalary('');
    setNote('');
    setVisibilityMode('HIDDEN');
  };

  const handleSaveRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee) {
      setStatusMsg({ type: 'error', text: 'Please select an employee.' });
      return;
    }
    const parsedSalary = Number(newBasicSalary);
    if (isNaN(parsedSalary) || parsedSalary < 0) {
      setStatusMsg({ type: 'error', text: 'Valid Basic Salary amount daalein.' });
      return;
    }

    setIsSaving(true);
    setStatusMsg(null);
    try {
      const res = await upsertEmployeeSalaryRevision({
        employee: selectedEmployee,
        baseBasicSalary: selectedBaseBasic,
        revisionId: editingRevId || undefined,
        effectiveDate,
        newBasicSalary: parsedSalary,
        note,
        visibility: visibilityMode,
        actorName: user?.name || 'RAJIV PAL',
      });
      setVault(res.payload);
      onVaultUpdated?.(res.payload);
      queryClient.invalidateQueries({ queryKey: ['monthlyConversionStats'] });
      queryClient.invalidateQueries({ queryKey: ['conversionCostTrend'] });
      queryClient.invalidateQueries({ queryKey: ['salaryVaultPayload'] });
      queryClient.invalidateQueries({ queryKey: ['employeesAll'] });
      queryClient.invalidateQueries({ queryKey: ['employeesActive'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceDate'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceRange'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceMonth'] });
      const refreshedEmps = await getEmployees(false);
      setEmployees(refreshedEmps);

      const syncInfo =
        res.updatedDays > 0
          ? ` (${res.updatedDays} saved attendance date(s) auto-recalculated)`
          : '';
      const visText =
        visibilityMode === 'HIDDEN'
          ? 'Hidden mode ON — normal screens par Old Basic hi dikhega.'
          : 'Permanent Show ON — sabhi screens par updated Basic dikhega.';
      setStatusMsg({
        type: 'success',
        text: `${selectedEmployee.name} ke liye ₹${parsedSalary.toLocaleString('en-IN')} (${effectiveDate} se) save ho gaya! ${visText}${syncInfo}`,
      });
      resetForm();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to save revision.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleVisibility = async (emp: Employee, empVault: EmployeeSalaryVault) => {
    if (!emp.id) return;
    const nextVis: 'HIDDEN' | 'VISIBLE' = empVault.visibility === 'HIDDEN' ? 'VISIBLE' : 'HIDDEN';
    const confirmText =
      nextVis === 'VISIBLE'
        ? `"${emp.name}" ki badi hui Basic Salary ko PERMANENTLY SHOW karna hai?\n\nIske baad sabhi screens aur Reports par permanent New Salary & calculation dikhegi (jab tak aap wapas Hide na karein).`
        : `"${emp.name}" ki badi hui Basic Salary ko WAPAS HIDE karna hai?\n\nSabhi normal screens aur attendance calculations wapas Old Basic (₹${empVault.baseBasicSalary.toLocaleString('en-IN')}) par dikhengi, aur asli calculation sirf aapke PIN-locked Owner Sheet mein rahegi.`;

    if (!confirm(confirmText)) return;

    setBusyEmployeeId(emp.id);
    setStatusMsg(null);
    try {
      const res = await setEmployeeSalaryVisibility({
        employee: emp,
        visibility: nextVis,
        actorName: user?.name || 'RAJIV PAL',
      });
      setVault(res.payload);
      onVaultUpdated?.(res.payload);
      queryClient.invalidateQueries({ queryKey: ['monthlyConversionStats'] });
      queryClient.invalidateQueries({ queryKey: ['conversionCostTrend'] });
      queryClient.invalidateQueries({ queryKey: ['salaryVaultPayload'] });
      queryClient.invalidateQueries({ queryKey: ['employeesAll'] });
      queryClient.invalidateQueries({ queryKey: ['employeesActive'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceDate'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceRange'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceMonth'] });
      const refreshedEmps = await getEmployees(false);
      setEmployees(refreshedEmps);
      setStatusMsg({
        type: 'success',
        text:
          nextVis === 'VISIBLE'
            ? `"${emp.name}" ab PERMANENTLY SHOWN hai (${res.updatedDays} attendance dates synced).`
            : `"${emp.name}" wapas HIDDEN mode me set ho gaya (${res.updatedDays} attendance dates reverted to Old Basic).`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Visibility change failed.' });
    } finally {
      setBusyEmployeeId(null);
    }
  };

  const handleDeleteRevision = async (emp: Employee, rev: SalaryRevision) => {
    if (!emp.id) return;
    if (
      !confirm(
        `Delete increment ₹${rev.newBasicSalary.toLocaleString('en-IN')} (from ${rev.effectiveDate}) for "${emp.name}"?`
      )
    ) {
      return;
    }

    setBusyEmployeeId(emp.id);
    setStatusMsg(null);
    try {
      const res = await deleteEmployeeSalaryRevision({
        employee: emp,
        revisionId: rev.id,
        actorName: user?.name || 'RAJIV PAL',
      });
      setVault(res.payload);
      onVaultUpdated?.(res.payload);
      queryClient.invalidateQueries({ queryKey: ['monthlyConversionStats'] });
      queryClient.invalidateQueries({ queryKey: ['conversionCostTrend'] });
      queryClient.invalidateQueries({ queryKey: ['salaryVaultPayload'] });
      queryClient.invalidateQueries({ queryKey: ['employeesAll'] });
      queryClient.invalidateQueries({ queryKey: ['employeesActive'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceDate'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceRange'] });
      queryClient.invalidateQueries({ queryKey: ['attendanceMonth'] });
      const refreshedEmps = await getEmployees(false);
      setEmployees(refreshedEmps);
      setStatusMsg({
        type: 'success',
        text: `Revision deleted for ${emp.name}${res.updatedDays > 0 ? ` (${res.updatedDays} attendance dates synced)` : ''}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Delete failed.' });
    } finally {
      setBusyEmployeeId(null);
    }
  };

  const handleChangePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nextPin.trim().length < 4) {
      setStatusMsg({ type: 'error', text: 'PIN kam se kam 4 digits/chars ka rakhein.' });
      return;
    }
    if (nextPin !== confirmNextPin) {
      setStatusMsg({ type: 'error', text: 'Dono naye PIN match nahi hue.' });
      return;
    }
    try {
      await setSalaryVaultPin(nextPin);
      setShowChangePin(false);
      setNextPin('');
      setConfirmNextPin('');
      setStatusMsg({ type: 'success', text: 'Owner Vault PIN successfully updated!' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'PIN update failed.' });
    }
  };

  const vaultEntries = useMemo(() => {
    const list: { emp: Employee; entry: EmployeeSalaryVault; activeActual: number }[] = [];
    const today = getTodayIso();

    for (const [empId, entry] of Object.entries(vault.employees)) {
      if (!entry || entry.revisions.length === 0) continue;
      const emp = employees.find((e) => e.id === empId);
      if (!emp) continue;
      if (visFilter !== 'ALL' && entry.visibility !== visFilter) continue;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const match =
          emp.name.toLowerCase().includes(q) ||
          String(emp.employeeCode || '').includes(q) ||
          (emp.designation || '').toLowerCase().includes(q);
        if (!match) continue;
      }

      const activeActual = getEffectiveSalaryForDate(entry.baseBasicSalary, entry.revisions, today);
      list.push({ emp, entry, activeActual });
    }

    return list.sort((a, b) => (a.emp.employeeCode ?? 9999) - (b.emp.employeeCode ?? 9999));
  }, [vault, employees, visFilter, searchQuery]);

  if (!isOwnerSalaryAdmin(user)) return null;

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">
              Confidential Salary Increment &amp; Visibility Manager
            </h3>
            <p className="text-xs text-muted-foreground">
              RAJIV PAL Only • Hidden mode mein Employees Master, Daily Entry, Reports &amp; Ledger mein purani Basic aur purana calculation hi dikhta hai.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowChangePin((v) => !v)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border hover:bg-muted flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Change PIN
          </button>
          {onLock && (
            <button
              type="button"
              onClick={onLock}
              className="px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-800 text-white hover:bg-slate-900 flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" />
              Lock Vault
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          className={cn(
            'p-3 rounded-lg border text-xs font-semibold flex items-center gap-2',
            statusMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700'
              : 'bg-red-500/10 border-red-500/30 text-red-700'
          )}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {showChangePin && (
        <form
          onSubmit={handleChangePinSubmit}
          className="p-4 rounded-xl bg-muted/40 border border-border flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-[11px] font-bold mb-1">New PIN</label>
            <input
              type="password"
              required
              minLength={4}
              value={nextPin}
              onChange={(e) => setNextPin(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-input bg-background font-mono"
              placeholder="New PIN"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold mb-1">Confirm PIN</label>
            <input
              type="password"
              required
              minLength={4}
              value={confirmNextPin}
              onChange={(e) => setConfirmNextPin(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-input bg-background font-mono"
              placeholder="Confirm PIN"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-primary text-primary-foreground"
          >
            Update PIN
          </button>
          <button
            type="button"
            onClick={() => setShowChangePin(false)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-border"
          >
            Cancel
          </button>
        </form>
      )}

      {isLoading ? (
        <div className="py-10 flex items-center justify-center text-sm text-muted-foreground gap-2">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading employees...
        </div>
      ) : (
        <>
          {/* Add / Edit Form */}
          <form
            onSubmit={handleSaveRevision}
            className="p-4 rounded-xl border border-border bg-secondary/20 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-primary" />
                {editingRevId ? 'Edit Salary Increment' : 'Add Salary Increment (With Applicable Date)'}
              </h4>
              {editingRevId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-muted-foreground hover:text-foreground underline"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">Employee *</label>
                <select
                  required
                  disabled={Boolean(editingRevId)}
                  value={selectedEmpId}
                  onChange={(e) => handleSelectEmployee(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-input bg-background disabled:opacity-70"
                >
                  <option value="">-- Select Employee --</option>
                  {employees
                    .filter((e) => e.status !== 'LEFT' || e.id === selectedEmpId)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.employeeCode ? `#${emp.employeeCode} ` : ''}
                        {emp.name} ({emp.designation}) — Old/Current: ₹{emp.basicSalary?.toLocaleString('en-IN')}
                      </option>
                    ))}
                </select>
                {selectedEmployee && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Base (Old) Basic Salary: <b className="text-foreground">₹{selectedBaseBasic.toLocaleString('en-IN')}</b>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">New Basic Salary (₹) *</label>
                <input
                  type="number"
                  required
                  min="0"
                  step="1"
                  value={newBasicSalary}
                  onChange={(e) => setNewBasicSalary(e.target.value)}
                  placeholder="e.g. 18000"
                  className="w-full px-3 py-2 text-xs font-black rounded-lg border border-input bg-background"
                />
                {selectedEmployee && Number(newBasicSalary) > 0 && selectedBaseBasic > 0 && (
                  <p className="text-[11px] mt-1 font-semibold text-emerald-700">
                    {Number(newBasicSalary) >= selectedBaseBasic ? '+' : ''}
                    ₹{(Number(newBasicSalary) - selectedBaseBasic).toLocaleString('en-IN')} (
                    {(((Number(newBasicSalary) - selectedBaseBasic) / selectedBaseBasic) * 100).toFixed(1)}%)
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Applicable From Date *</label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                  <input
                    type="date"
                    required
                    value={effectiveDate}
                    onChange={(e) => setEffectiveDate(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-2 text-xs font-bold rounded-lg border border-input bg-background"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label className="block text-xs font-semibold mb-1">Private Remark (Optional)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Yearly appraisal, performance hike..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-input bg-background"
                />
              </div>

              <div className="md:col-span-5">
                <label className="block text-xs font-semibold mb-1">
                  Display Mode (Permanent Until Changed)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibilityMode('HIDDEN')}
                    className={cn(
                      'px-2.5 py-2 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all',
                      visibilityMode === 'HIDDEN'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-background text-muted-foreground border-border hover:text-foreground'
                    )}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    Hide (Show Old)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibilityMode('VISIBLE')}
                    className={cn(
                      'px-2.5 py-2 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all',
                      visibilityMode === 'VISIBLE'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-background text-muted-foreground border-border hover:text-foreground'
                    )}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Show Permanently
                  </button>
                </div>
              </div>

              <div className="md:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full px-4 py-2 text-xs font-black rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {editingRevId ? 'Update' : 'Save'}
                </button>
              </div>
            </div>
          </form>

          {/* Existing Increments Table */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['ALL', 'HIDDEN', 'VISIBLE'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setVisFilter(tab)}
                    className={cn(
                      'px-3 py-1 rounded-lg text-xs font-bold transition-colors',
                      visFilter === tab
                        ? 'bg-foreground text-background'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab === 'ALL' ? 'All Increments' : tab === 'HIDDEN' ? 'Hidden (Old Shown)' : 'Permanently Shown'}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search employee..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-input bg-background"
                />
              </div>
            </div>

            {vaultEntries.length === 0 ? (
              <div className="p-8 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
                Abhi koi confidential salary increment saved nahi hai. Upar form se employee select karke add karein.
              </div>
            ) : (
              <div className="border border-border rounded-xl overflow-x-auto bg-card">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-muted/60 text-[11px] uppercase text-muted-foreground border-b border-border">
                    <tr>
                      <th className="px-3 py-2.5">Code &amp; Employee</th>
                      <th className="px-3 py-2.5 text-right">Old / Base Basic</th>
                      <th className="px-3 py-2.5">Applicable Date &amp; New Basic</th>
                      <th className="px-3 py-2.5 text-center">Current Screen Mode</th>
                      <th className="px-3 py-2.5 text-center">Toggle Hide / Show</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {vaultEntries.map(({ emp, entry, activeActual }) => {
                      const isBusy = busyEmployeeId === emp.id;
                      const isHidden = entry.visibility === 'HIDDEN';

                      return (
                        <tr key={emp.id} className="hover:bg-muted/20">
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-foreground">
                              {emp.employeeCode ? `#${emp.employeeCode} • ` : ''}
                              {emp.name}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {emp.designation} • {emp.category}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono font-bold text-muted-foreground">
                            ₹{entry.baseBasicSalary.toLocaleString('en-IN')}
                          </td>

                          <td className="px-3 py-2.5">
                            <div className="space-y-1.5">
                              {sortRevisionsAsc(entry.revisions).map((rev) => {
                                const diff = rev.newBasicSalary - entry.baseBasicSalary;
                                return (
                                  <div
                                    key={rev.id}
                                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-secondary/40 border border-border/70"
                                  >
                                    <div>
                                      <span className="font-mono font-bold text-indigo-700">
                                        From {rev.effectiveDate}:
                                      </span>{' '}
                                      <span className="font-black text-foreground">
                                        ₹{rev.newBasicSalary.toLocaleString('en-IN')}
                                      </span>{' '}
                                      <span className="text-[10px] font-bold text-emerald-700">
                                        ({diff >= 0 ? '+' : ''}₹{diff.toLocaleString('en-IN')})
                                      </span>
                                      {rev.note && (
                                        <span className="block text-[10px] text-muted-foreground">
                                          Note: {rev.note}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => handleStartEditRevision(emp, entry, rev)}
                                        className="p-1 rounded hover:bg-blue-50 text-blue-600"
                                        title="Edit revision"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleDeleteRevision(emp, rev)}
                                        className="p-1 rounded hover:bg-red-50 text-red-600 disabled:opacity-50"
                                        title="Delete revision"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 text-center">
                            {isHidden ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 border border-amber-500/30 text-[10px] font-black inline-flex items-center gap-1">
                                  <EyeOff className="w-3 h-3" />
                                  HIDDEN (Old Shown)
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  Actual Today: ₹{activeActual.toLocaleString('en-IN')}
                                </span>
                              </div>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 border border-emerald-500/30 text-[10px] font-black inline-flex items-center gap-1">
                                <Eye className="w-3 h-3" />
                                PERMANENTLY SHOWN
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleVisibility(emp, entry)}
                              className={cn(
                                'px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50',
                                isHidden
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-amber-600 hover:bg-amber-700 text-white'
                              )}
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isHidden ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                              {isHidden ? 'Show Permanently' : 'Hide Again'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
