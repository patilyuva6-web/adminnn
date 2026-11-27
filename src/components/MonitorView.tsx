import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LockOpen,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  regenerateDivisionStudentBreakCodes,
  updateDivisionBreakCode,
  updateDivisionClassMode,
  updateStudentMonitorState,
} from '../services/firestoreAdmin';
import {
  DIVISIONS,
  type DivisionId,
  type DivisionStateRecord,
  type StudentRecord,
  type TeacherRecord,
} from '../types/focusguard';
import { generateFourDigitBreakCode } from '../utils/crypto';
import { LoginLogoutCircle } from './LoginLogoutCircle';

interface MonitorViewProps {
  divisions: DivisionStateRecord[];
  students: StudentRecord[];
  teachers: TeacherRecord[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function MonitorView({
  divisions,
  students,
  teachers,
  loading,
  onNotify,
}: MonitorViewProps) {
  const [selectedDivision, setSelectedDivision] = useState<DivisionId | null>(null);
  const [drawerFilter, setDrawerFilter] = useState<'all' | 'logged_in' | 'logged_out'>('all');
  const [drawerSearch, setDrawerSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const divisionMap = useMemo(() => {
    const map = new Map<DivisionId, DivisionStateRecord>();
    for (const d of divisions) {
      map.set(d.division, d);
    }
    return map;
  }, [divisions]);

  const studentsByDivision = useMemo(() => {
    const map = new Map<DivisionId, StudentRecord[]>();
    for (const div of DIVISIONS) {
      map.set(div, []);
    }
    for (const s of students) {
      const list = map.get(s.division);
      if (list) list.push(s);
    }
    for (const div of DIVISIONS) {
      map.get(div)?.sort((a, b) => a.usn.localeCompare(b.usn));
    }
    return map;
  }, [students]);

  const teacherNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teachers) {
      map.set(t.teacherId, t.name);
    }
    return map;
  }, [teachers]);

  const totals = useMemo(() => {
    const totalStudents = students.length;
    const loggedIn = students.filter((s) => s.isLoggedIn).length;
    const notLoggedIn = totalStudents - loggedIn;
    const activeClassModeCount = DIVISIONS.filter(
      (div) => divisionMap.get(div)?.classModeEnabled
    ).length;
    return { totalStudents, loggedIn, notLoggedIn, activeClassModeCount };
  }, [students, divisionMap]);

  const handleCopy = async (code: string, label: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(label);
      setTimeout(() => setCopiedCode(null), 1500);
    } catch {
      onNotify('error', 'Clipboard access was blocked by the browser.');
    }
  };

  const handleToggleClassMode = async (div: DivisionId) => {
    const state = divisionMap.get(div);
    if (!state) return;
    setBusyKey(`class_${div}`);
    try {
      await updateDivisionClassMode(
        div,
        !state.classModeEnabled,
        state.activeTeacherId,
        state.activeSubject
      );
      onNotify(
        'success',
        `Division ${div} Class Mode ${!state.classModeEnabled ? 'activated' : 'set to standby'}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update Class Mode.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegenerateDivisionCode = async (div: DivisionId) => {
    const state = divisionMap.get(div);
    if (!state) return;
    setBusyKey(`div_code_${div}`);
    try {
      const nextCode = generateFourDigitBreakCode();
      await updateDivisionBreakCode(div, nextCode, state.allStudentsBreakActive);
      onNotify('success', `Division ${div} All-Students break code rotated to ${nextCode}.`);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update break code.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleDivisionBreak = async (div: DivisionId) => {
    const state = divisionMap.get(div);
    if (!state) return;
    setBusyKey(`div_break_${div}`);
    try {
      await updateDivisionBreakCode(div, state.allStudentsBreakCode, !state.allStudentsBreakActive);
      onNotify(
        'success',
        `Division ${div} All-Students break ${!state.allStudentsBreakActive ? 'activated' : 'closed'}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to toggle break.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStudentLogin = async (student: StudentRecord) => {
    setBusyKey(`stu_login_${student.usn}`);
    try {
      await updateStudentMonitorState(student.usn, { isLoggedIn: !student.isLoggedIn });
      onNotify(
        'success',
        `${student.usn} marked as ${!student.isLoggedIn ? 'Logged In' : 'Not Logged In'}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update session state.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegenerateStudentCode = async (student: StudentRecord) => {
    setBusyKey(`stu_code_${student.usn}`);
    try {
      const nextCode = generateFourDigitBreakCode();
      await updateStudentMonitorState(student.usn, { breakCode: nextCode });
      onNotify('success', `Break code for ${student.usn} updated to ${nextCode}.`);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update break code.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStudentBreak = async (student: StudentRecord) => {
    setBusyKey(`stu_break_${student.usn}`);
    try {
      await updateStudentMonitorState(student.usn, { breakCodeActive: !student.breakCodeActive });
      onNotify(
        'success',
        `Individual break code for ${student.usn} ${!student.breakCodeActive ? 'enabled' : 'disabled'}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to toggle student break.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegenerateAllDivisionStudentCodes = async (div: DivisionId) => {
    const list = studentsByDivision.get(div) ?? [];
    if (list.length === 0) return;
    setBusyKey(`batch_codes_${div}`);
    try {
      await regenerateDivisionStudentBreakCodes(list);
      onNotify(
        'success',
        `Regenerated 4-digit break codes for all ${list.length} students in Division ${div}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Batch regeneration failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const activeDrawerStudents = useMemo(() => {
    if (!selectedDivision) return [];
    const list = studentsByDivision.get(selectedDivision) ?? [];
    const q = drawerSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (drawerFilter === 'logged_in' && !s.isLoggedIn) return false;
      if (drawerFilter === 'logged_out' && s.isLoggedIn) return false;
      if (q && !s.usn.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [selectedDivision, studentsByDivision, drawerFilter, drawerSearch]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="p-5">
              <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded animate-pulse mb-3" />
              <div className="h-7 w-16 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {DIVISIONS.map((div) => (
            <div key={div} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 h-72 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Total Enrolled Students
            </div>
            <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
              {totals.totalStudents}
            </div>
          </div>
          <LoginLogoutCircle
            loginCount={totals.loggedIn}
            logoutCount={totals.notLoggedIn}
            size={52}
            strokeWidth={6}
            showSublabel={false}
          />
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Login (Active Sessions)
          </div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
            {totals.loggedIn}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Logout (Not Logged In)
          </div>
          <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
            {totals.notLoggedIn}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            Class Mode Active
          </div>
          <div className="text-2xl font-bold text-blue-700 dark:text-blue-400 font-mono tabular-nums">
            {totals.activeClassModeCount} / 6
          </div>
        </div>
      </div>

      {/* Divisions A-F Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {DIVISIONS.map((div) => {
          const divState = divisionMap.get(div);
          const divStudents = studentsByDivision.get(div) ?? [];
          const loggedInCount = divStudents.filter((s) => s.isLoggedIn).length;
          const notLoggedInCount = divStudents.length - loggedInCount;

          const classModeEnabled = divState?.classModeEnabled ?? false;
          const allBreakCode = divState?.allStudentsBreakCode ?? '0000';
          const allBreakActive = divState?.allStudentsBreakActive ?? false;
          const activeTeacherLabel = divState?.activeTeacherId
            ? teacherNameMap.get(divState.activeTeacherId) ?? divState.activeTeacherId
            : '';

          return (
            <section
              key={div}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between"
            >
              <div>
                {/* Header: Division + Class Mode Status */}
                <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Division {div}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {divState?.activeSubject
                        ? `${divState.activeSubject}${activeTeacherLabel ? ` · ${activeTeacherLabel}` : ''}`
                        : `${divStudents.length} registered students`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `class_${div}` || !divState}
                    onClick={() => handleToggleClassMode(div)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      classModeEnabled
                        ? 'bg-blue-700 dark:bg-blue-600 text-white border-blue-700 dark:border-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {classModeEnabled ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        Class Mode: Active
                      </>
                    ) : (
                      <>
                        <LockOpen className="w-3.5 h-3.5" />
                        Class Mode: Standby
                      </>
                    )}
                  </button>
                </div>

                {/* Login vs Logout Circle Breakdown */}
                <div className="py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-5">
                  <LoginLogoutCircle
                    loginCount={loggedInCount}
                    logoutCount={notLoggedInCount}
                    size={84}
                    strokeWidth={8}
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        Login
                      </span>
                      <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                        {loggedInCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-amber-700 dark:text-amber-400">
                        Logout
                      </span>
                      <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                        {notLoggedInCount}
                      </span>
                    </div>
                    <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Enrolled</span>
                      <span className="font-mono tabular-nums">{divStudents.length} total</span>
                    </div>
                  </div>
                </div>

                {/* All-Students 4-Digit Break Code */}
                <div className="py-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      All-Students Break Code
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        allBreakActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {allBreakActive ? 'Break Active' : 'Standby'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-2xl font-bold font-mono tabular-nums tracking-widest text-slate-900 dark:text-slate-100">
                        {allBreakCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(allBreakCode, `div_${div}`)}
                        title="Copy division break code"
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                      >
                        {copiedCode === `div_${div}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyKey === `div_code_${div}` || !divState}
                        onClick={() => handleRegenerateDivisionCode(div)}
                        title="Regenerate 4-digit break code"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Rotate
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `div_break_${div}` || !divState}
                        onClick={() => handleToggleDivisionBreak(div)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          allBreakActive
                            ? 'bg-emerald-700 dark:bg-emerald-600 text-white border-emerald-700 dark:border-emerald-600 hover:bg-emerald-800 dark:hover:bg-emerald-500'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {allBreakActive ? 'End Break' : 'Activate'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Per-Student 4-Digit Break Code Preview */}
                <div className="pt-4">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      Per-Student Break Codes
                    </span>
                    <span className="font-mono tabular-nums">{divStudents.length} total</span>
                  </div>

                  {divStudents.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500 py-3">
                      No students assigned to Division {div} yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {divStudents.slice(0, 3).map((stu) => (
                        <div
                          key={stu.usn}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-slate-700 dark:text-slate-200 font-medium">
                              {stu.usn}
                            </span>
                            <span className="text-slate-400 dark:text-slate-600 mx-1.5">·</span>
                            <span className="text-slate-600 dark:text-slate-300 truncate">{stu.name}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={
                                stu.isLoggedIn ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
                              }
                            >
                              {stu.isLoggedIn ? 'In' : 'Out'}
                            </span>
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {stu.breakCode}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedDivision(div);
                  setDrawerFilter('all');
                  setDrawerSearch('');
                }}
                className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5" />
                Inspect Division {div} Students & Break Codes ({divStudents.length})
              </button>
            </section>
          );
        })}
      </div>

      {/* Slide-Over Division Roster & Per-Student Break Code Inspector */}
      {selectedDivision && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-slate-950/75">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Division {selectedDivision} — Student Session & Break Monitor
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  All-Students Code:{' '}
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {divisionMap.get(selectedDivision)?.allStudentsBreakCode ?? '0000'}
                  </span>{' '}
                  ·{' '}
                  {divisionMap.get(selectedDivision)?.classModeEnabled
                    ? 'Class Mode Active'
                    : 'Class Mode Standby'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDivision(null)}
                aria-label="Close division monitor"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                {(
                  [
                    ['all', 'All'],
                    ['logged_in', 'Logged In'],
                    ['logged_out', 'Not Logged In'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDrawerFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      drawerFilter === key
                        ? 'bg-blue-700 dark:bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={drawerSearch}
                    onChange={(e) => setDrawerSearch(e.target.value)}
                    placeholder="Filter USN or name..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg w-44 focus:border-blue-700 dark:focus:border-blue-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    busyKey === `batch_codes_${selectedDivision}` ||
                    (studentsByDivision.get(selectedDivision)?.length ?? 0) === 0
                  }
                  onClick={() => handleRegenerateAllDivisionStudentCodes(selectedDivision)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Rotate All Codes
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4">
              {activeDrawerStudents.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
                  No students match the current filter in Division {selectedDivision}.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-3">USN / Student</th>
                      <th className="py-2.5 px-3">Session</th>
                      <th className="py-2.5 px-3">4-Digit Break Code</th>
                      <th className="py-2.5 pl-3 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {activeDrawerStudents.map((stu) => (
                      <tr key={stu.usn} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="py-3 pr-3">
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {stu.usn}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-400">{stu.name}</div>
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            disabled={busyKey === `stu_login_${stu.usn}`}
                            onClick={() => handleToggleStudentLogin(stu)}
                            className={`text-xs font-medium px-2.5 py-1 rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                              stu.isLoggedIn
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100 dark:hover:bg-emerald-950'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                          >
                            {stu.isLoggedIn ? 'Logged In' : 'Not Logged In'}
                          </button>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100">
                              {stu.breakCode}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(stu.breakCode, `stu_${stu.usn}`)}
                              title="Copy student break code"
                              className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded cursor-pointer"
                            >
                              {copiedCode === `stu_${stu.usn}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <span
                              className={`text-xs ${
                                stu.breakCodeActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {stu.breakCodeActive ? 'Active' : 'Off'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyKey === `stu_break_${stu.usn}`}
                              onClick={() => handleToggleStudentBreak(stu)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              {stu.breakCodeActive ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `stu_code_${stu.usn}`}
                              onClick={() => handleRegenerateStudentCode(stu)}
                              title="Regenerate 4-digit break code"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Rotate
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
