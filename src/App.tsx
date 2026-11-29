/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  CalendarClock,
  Download,
  GraduationCap,
  History,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MonitorCheck,
  Moon,
  Plus,
  ShieldCheck,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { AdminAuthGate } from './components/AdminAuthGate';
import { ConnectedAppsView } from './components/ConnectedAppsView';
import { DashboardHomeView } from './components/DashboardHomeView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MonitorView } from './components/MonitorView';
import { StudentManagerView } from './components/StudentManagerView';
import { SystemLogsView } from './components/SystemLogsView';
import { TeacherManagerView } from './components/TeacherManagerView';
import { TimetableView } from './components/TimetableView';
import { auth, db, FIREBASE_PROJECT_ID, handleFirestoreError, OperationType } from './lib/firebase';
import {
  CLASS_TIMES_UPDATED_EVENT,
  ensureConnectedAppsInitialized,
  ensureDivisionsInitialized,
  ensureMissingEcosystemDocs,
  ensurePeriodSchedulesInitialized,
} from './services/firestoreAdmin';
import {
  loadLocalPeriodScheduleOverrides,
  loadLocalSlotCustomTimes,
  type CustomSlotTimeEntry,
} from './services/periodTimeStore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DIVISIONS,
  PERIODS,
  type AdminModule,
  type AuditLogRecord,
  type ConnectedAppRecord,
  type DivisionScheduleRecord,
  type DivisionStateRecord,
  type PeriodConfig,
  type PeriodScheduleRecord,
  type RoleLinkRecord,
  type StudentRecord,
  type StudentSessionRecord,
  type TeacherRecord,
  type TimetableSlotRecord,
} from './types/focusguard';

interface ToastState {
  id: number;
  type: 'success' | 'error';
  message: string;
}

type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'focusguard_admin_theme';

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // Ignore storage access restrictions
  }
  return 'light';
}

const NAV_ITEMS: {
  id: AdminModule;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    title: 'Admin Overview Dashboard',
    icon: LayoutDashboard,
  },
  {
    id: 'monitor',
    label: 'Division Monitor',
    title: 'Division-by-Division Student Monitor',
    icon: MonitorCheck,
  },
  {
    id: 'students',
    label: 'Student Logins',
    title: 'Student Login Manager',
    icon: GraduationCap,
  },
  {
    id: 'teachers',
    label: 'Teacher Logins',
    title: 'Teacher Login Manager',
    icon: UserCheck,
  },
  {
    id: 'timetable',
    label: 'Master Timetable',
    title: 'Master Timetable Editor',
    icon: CalendarClock,
  },
  {
    id: 'apps',
    label: 'Connected Apps',
    title: 'Connected Apps & Sync',
    icon: Link2,
  },
  {
    id: 'logs',
    label: 'System Logs',
    title: 'System Audit Logs',
    icon: History,
  },
];

function FocusGuardWorkspace() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(false);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);

  const [activeModule, setActiveModule] = useState<AdminModule>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [divisions, setDivisions] = useState<DivisionStateRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [timetableSlots, setTimetableSlots] = useState<TimetableSlotRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [connectedApps, setConnectedApps] = useState<ConnectedAppRecord[]>([]);
  const [roleLinks, setRoleLinks] = useState<RoleLinkRecord[]>([]);
  const [studentSessions, setStudentSessions] = useState<StudentSessionRecord[]>([]);
  const [divisionSchedules, setDivisionSchedules] = useState<DivisionScheduleRecord[]>([]);
  const [periodSchedules, setPeriodSchedules] = useState<PeriodScheduleRecord[]>([]);
  const [localPeriodOverrides, setLocalPeriodOverrides] = useState<
    Partial<Record<PeriodConfig['code'], PeriodConfig>>
  >(loadLocalPeriodScheduleOverrides);
  const [slotCustomTimes, setSlotCustomTimes] = useState<Record<string, CustomSlotTimeEntry>>(
    loadLocalSlotCustomTimes
  );
  const [dataLoading, setDataLoading] = useState(true);

  const [studentAddSignal, setStudentAddSignal] = useState(0);
  const [teacherAddSignal, setTeacherAddSignal] = useState(0);
  const [timetableAssignSignal, setTimetableAssignSignal] = useState(0);
  const [appLinkSignal, setAppLinkSignal] = useState(0);
  const autoBackfillInFlight = useRef(false);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access restrictions
    }
  }, [theme]);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    const id = Date.now();
    setToast({ id, type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 4000);
  }, []);

  const evaluateAdminRole = useCallback(async (nextUser: User | null) => {
    if (!nextUser) {
      setIsAuthorizedAdmin(false);
      setCheckingRole(false);
      return;
    }

    if (nextUser.emailVerified && nextUser.email === BOOTSTRAP_ADMIN_EMAIL) {
      setIsAuthorizedAdmin(true);
      setCheckingRole(false);
      return;
    }

    if (!nextUser.emailVerified) {
      setIsAuthorizedAdmin(false);
      setCheckingRole(false);
      return;
    }

    setCheckingRole(true);
    try {
      const adminDoc = await getDoc(doc(db, 'admins', nextUser.uid));
      setIsAuthorizedAdmin(Boolean(nextUser.emailVerified && adminDoc.exists()));
    } catch {
      setIsAuthorizedAdmin(false);
    } finally {
      setCheckingRole(false);
    }
  }, []);

  useEffect(() => {
    const syncLocalTimes = () => {
      setLocalPeriodOverrides(loadLocalPeriodScheduleOverrides());
      setSlotCustomTimes(loadLocalSlotCustomTimes());
    };
    window.addEventListener(CLASS_TIMES_UPDATED_EVENT, syncLocalTimes);
    return () => window.removeEventListener(CLASS_TIMES_UPDATED_EVENT, syncLocalTimes);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
      await evaluateAdminRole(nextUser);
    });

    return () => unsub();
  }, [evaluateAdminRole]);

  const handleRefreshAuth = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    await evaluateAdminRole(auth.currentUser);
  }, [evaluateAdminRole]);

  useEffect(() => {
    if (!user || !isAuthorizedAdmin) {
      setDivisions([]);
      setStudents([]);
      setTeachers([]);
      setTimetableSlots([]);
      setAuditLogs([]);
      setConnectedApps([]);
      setRoleLinks([]);
      setStudentSessions([]);
      setDivisionSchedules([]);
      setPeriodSchedules([]);
      return;
    }

    setDataLoading(true);
    let initializedDivs = false;
    let initializedApps = false;
    let initializedPeriods = false;
    let pendingLoads = 10;
    const markLoaded = () => {
      pendingLoads = Math.max(0, pendingLoads - 1);
      if (pendingLoads === 0) setDataLoading(false);
    };

    const unsubDivisions = onSnapshot(
      collection(db, 'divisions'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DivisionStateRecord, 'id'>),
        })) as DivisionStateRecord[];
        setDivisions(rows);
        if (!initializedDivs && rows.length < DIVISIONS.length) {
          initializedDivs = true;
          void ensureDivisionsInitialized(rows);
        }
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'divisions')
    );

    const unsubStudents = onSnapshot(
      collection(db, 'students'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<StudentRecord, 'id'>),
        })) as StudentRecord[];
        setStudents(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'students')
    );

    const unsubTeachers = onSnapshot(
      collection(db, 'teachers'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TeacherRecord, 'id'>),
        })) as TeacherRecord[];
        setTeachers(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'teachers')
    );

    const unsubTimetable = onSnapshot(
      collection(db, 'timetableSlots'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TimetableSlotRecord, 'id'>),
        })) as TimetableSlotRecord[];
        setTimetableSlots(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'timetableSlots')
    );

    const unsubAuditLogs = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(250)),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AuditLogRecord, 'id'>),
        })) as AuditLogRecord[];
        setAuditLogs(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'auditLogs')
    );

    const unsubConnectedApps = onSnapshot(
      collection(db, 'connectedApps'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConnectedAppRecord, 'id'>),
        })) as ConnectedAppRecord[];
        setConnectedApps(rows);
        if (!initializedApps && rows.length < 3) {
          initializedApps = true;
          void ensureConnectedAppsInitialized(rows);
        }
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'connectedApps')
    );

    const unsubRoleLinks = onSnapshot(
      collection(db, 'roleLinks'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RoleLinkRecord, 'id'>),
        })) as RoleLinkRecord[];
        setRoleLinks(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'roleLinks')
    );

    const unsubStudentSessions = onSnapshot(
      collection(db, 'studentSessions'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<StudentSessionRecord, 'id'>),
        })) as StudentSessionRecord[];
        setStudentSessions(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'studentSessions')
    );

    const unsubDivisionSchedules = onSnapshot(
      collection(db, 'divisionSchedules'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DivisionScheduleRecord, 'id'>),
        })) as DivisionScheduleRecord[];
        setDivisionSchedules(rows);
        markLoaded();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'divisionSchedules')
    );

    const unsubPeriodSchedules = onSnapshot(
      collection(db, 'periodSchedules'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PeriodScheduleRecord, 'id'>),
        })) as PeriodScheduleRecord[];
        setPeriodSchedules(rows);
        if (!initializedPeriods && rows.length < PERIODS.length) {
          initializedPeriods = true;
          void ensurePeriodSchedulesInitialized(rows);
        }
        markLoaded();
      },
      () => {
        // Fallback to local period schedules if periodSchedules rules are not yet deployed
        markLoaded();
      }
    );

    return () => {
      unsubDivisions();
      unsubStudents();
      unsubTeachers();
      unsubTimetable();
      unsubAuditLogs();
      unsubConnectedApps();
      unsubRoleLinks();
      unsubStudentSessions();
      unsubDivisionSchedules();
      unsubPeriodSchedules();
    };
  }, [user, isAuthorizedAdmin]);

  useEffect(() => {
    if (!user || !isAuthorizedAdmin || dataLoading || autoBackfillInFlight.current) {
      return;
    }
    const sessionSet = new Set(studentSessions.map((s) => s.usn));
    const scheduleSet = new Set(divisionSchedules.map((d) => d.division));
    const hasMissingSessions = students.some((s) => !sessionSet.has(s.usn));
    const hasMissingSchedules = DIVISIONS.some((div) => !scheduleSet.has(div));

    if (!hasMissingSessions && !hasMissingSchedules) {
      return;
    }

    autoBackfillInFlight.current = true;
    void ensureMissingEcosystemDocs(
      students,
      timetableSlots,
      studentSessions,
      divisionSchedules,
      roleLinks
    ).finally(() => {
      autoBackfillInFlight.current = false;
    });
  }, [
    user,
    isAuthorizedAdmin,
    dataLoading,
    students,
    timetableSlots,
    studentSessions,
    divisionSchedules,
    roleLinks,
  ]);

  const liveMergedStudents = useMemo(() => {
    if (studentSessions.length === 0) return students;
    const sessionByUsn = new Map<string, StudentSessionRecord>();
    for (const session of studentSessions) {
      sessionByUsn.set(session.usn, session);
    }
    return students.map((student) => {
      const live = sessionByUsn.get(student.usn);
      if (!live) return student;
      return {
        ...student,
        isLoggedIn: live.isLoggedIn,
        deviceLabel: live.deviceLabel,
        breakCode: live.breakCode,
        breakCodeActive: live.breakCodeActive,
        lastActiveAt: live.lastActiveAt ?? student.lastActiveAt,
      };
    });
  }, [students, studentSessions]);

  const resolvedPeriods = useMemo<PeriodConfig[]>(() => {
    const firestoreByCode = new Map(periodSchedules.map((p) => [p.code, p]));
    return PERIODS.map((def) => {
      const local = localPeriodOverrides[def.code];
      const remote = firestoreByCode.get(def.code);
      const chosen = local ?? remote ?? def;
      return {
        code: def.code,
        label: chosen.label || def.label,
        startTime: chosen.startTime || def.startTime,
        endTime: chosen.endTime || def.endTime,
        time: chosen.time || def.time,
      };
    });
  }, [periodSchedules, localPeriodOverrides]);

  const mergedTimetableSlots = useMemo<TimetableSlotRecord[]>(() => {
    if (Object.keys(slotCustomTimes).length === 0) return timetableSlots;
    return timetableSlots.map((slot) => {
      const custom = slotCustomTimes[slot.id];
      if (!custom) return slot;
      return {
        ...slot,
        customStartTime: custom.startTime,
        customEndTime: custom.endTime,
        customTime: custom.time,
      };
    });
  }, [timetableSlots, slotCustomTimes]);

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleExportMonitorCsv = () => {
    const lines = [
      'Type,Division,USN,Name,SessionStatus,BreakCode,BreakActive',
      ...DIVISIONS.map((div) => {
        const d = divisions.find((item) => item.division === div);
        return `ALL_STUDENTS,${div},-,Division ${div} All-Students,${
          d?.classModeEnabled ? 'Class Mode Active' : 'Standby'
        },${d?.allStudentsBreakCode ?? '0000'},${d?.allStudentsBreakActive ? 'Active' : 'Off'}`;
      }),
      ...liveMergedStudents
        .slice()
        .sort((a, b) => a.division.localeCompare(b.division) || a.usn.localeCompare(b.usn))
        .map(
          (s) =>
            `STUDENT,${s.division},${s.usn},"${s.name.replace(/"/g, '""')}",${
              s.isLoggedIn ? 'Logged In' : 'Not Logged In'
            },${s.breakCode},${s.breakCodeActive ? 'Active' : 'Off'}`
        ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `focusguard-division-break-codes-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', 'Exported Division A–F session & break code report.');
  };

  const handleExportAuditCsv = () => {
    const csvCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const lines = [
      'Timestamp,Action,Category,TargetType,TargetID,Summary,AdminEmail',
      ...auditLogs.map((log) => {
        const ts = log.createdAt ? log.createdAt.toDate().toISOString() : '';
        return [
          csvCell(ts),
          csvCell(log.action),
          csvCell(log.category),
          csvCell(log.targetType),
          csvCell(log.targetId),
          csvCell(log.summary),
          csvCell(log.actorEmail),
        ].join(',');
      }),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `focusguard-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', `Exported ${auditLogs.length} audit log records.`);
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === activeModule) ?? NAV_ITEMS[0];

  const handlePrimaryHeaderAction = () => {
    if (activeModule === 'dashboard') {
      setActiveModule('monitor');
    } else if (activeModule === 'monitor') {
      handleExportMonitorCsv();
    } else if (activeModule === 'students') {
      setStudentAddSignal((n) => n + 1);
    } else if (activeModule === 'teachers') {
      setTeacherAddSignal((n) => n + 1);
    } else if (activeModule === 'timetable') {
      setTimetableAssignSignal((n) => n + 1);
    } else if (activeModule === 'apps') {
      setAppLinkSignal((n) => n + 1);
    } else if (activeModule === 'logs') {
      handleExportAuditCsv();
    }
  };

  const renderPrimaryHeaderButton = () => {
    if (activeModule === 'dashboard') {
      return (
        <button
          type="button"
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <MonitorCheck className="w-3.5 h-3.5" />
          Open Live Monitor
        </button>
      );
    }
    if (activeModule === 'monitor') {
      return (
        <button
          type="button"
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export Break Codes CSV
        </button>
      );
    }
    if (activeModule === 'logs') {
      return (
        <button
          type="button"
          disabled={auditLogs.length === 0}
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export Audit CSV
        </button>
      );
    }
    if (activeModule === 'students') {
      return (
        <button
          type="button"
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Student
        </button>
      );
    }
    if (activeModule === 'teachers') {
      return (
        <button
          type="button"
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Teacher
        </button>
      );
    }
    if (activeModule === 'apps') {
      return (
        <button
          type="button"
          disabled={teachers.length === 0 && students.length === 0}
          onClick={handlePrimaryHeaderAction}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Link Client Account
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={teachers.length === 0}
        onClick={handlePrimaryHeaderAction}
        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
        Assign Slot
      </button>
    );
  };

  const renderSidebarProfileSection = () => (
    <div className="p-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
      <div className="px-1">
        <div className="text-xs font-semibold text-black dark:text-white truncate">
          {user?.displayName || 'Administrator'}
        </div>
        <div className="text-xs text-neutral-600 dark:text-neutral-400 truncate">{user?.email}</div>
        <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-500 mt-1">
          Project: {FIREBASE_PROJECT_ID}
        </div>
      </div>

      {/* Two-Option Theme Mode Toggle (Light / Dark) */}
      <div
        role="group"
        aria-label="Theme appearance"
        className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 rounded-lg border border-neutral-200 dark:border-neutral-800"
      >
        <button
          type="button"
          onClick={() => setTheme('light')}
          aria-pressed={theme === 'light'}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            theme === 'light'
              ? 'bg-black text-white shadow-xs'
              : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <Sun className="w-3.5 h-3.5" />
          Light
        </button>
        <button
          type="button"
          onClick={() => setTheme('dark')}
          aria-pressed={theme === 'dark'}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            theme === 'dark'
              ? 'bg-white text-black shadow-xs'
              : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <Moon className="w-3.5 h-3.5" />
          Dark
        </button>
      </div>

      <button
        type="button"
        onClick={handleSignOut}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        Sign Out
      </button>
    </div>
  );

  return (
    <AdminAuthGate
      user={user}
      authLoading={authLoading}
      isAuthorizedAdmin={isAuthorizedAdmin}
      checkingRole={checkingRole}
      onRefreshAuth={handleRefreshAuth}
    >
      <div className="min-h-screen bg-neutral-50 dark:bg-black text-black dark:text-white flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-64 bg-white dark:bg-neutral-950 border-r border-neutral-200 dark:border-neutral-800 shrink-0">
          <div className="h-16 px-6 flex items-center gap-2.5 border-b border-neutral-200 dark:border-neutral-800">
            <div className="w-7 h-7 rounded-md bg-black dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-base font-bold text-black dark:text-white tracking-tight whitespace-nowrap">
              FocusGuard
            </span>
          </div>

          <nav className="flex-1 p-4 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {renderSidebarProfileSection()}
        </aside>

        {/* Mobile Nav Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex bg-black/50 dark:bg-black/75">
            <aside className="w-64 bg-white dark:bg-neutral-950 h-full border-r border-neutral-200 dark:border-neutral-800 flex flex-col">
              <div className="h-16 px-5 flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800">
                <span className="text-base font-bold text-black dark:text-white">
                  FocusGuard
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 rounded-md cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-4 space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveModule(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-black dark:bg-white text-white dark:text-black'
                          : 'text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              {renderSidebarProfileSection()}
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Top Header */}
          <header className="h-16 bg-white dark:bg-neutral-950 border-b border-neutral-200 dark:border-neutral-800 px-6 flex items-center justify-between gap-8 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 text-black dark:text-white rounded-lg cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm truncate">
                <span className="text-neutral-500 dark:text-neutral-400 hidden sm:inline">
                  FocusGuard Admin
                </span>
                <span className="text-neutral-300 dark:text-neutral-700 hidden sm:inline">/</span>
                <h1 className="font-semibold text-black dark:text-white truncate">
                  {activeNav.title}
                </h1>
              </div>
            </div>

            <div className="shrink-0">{renderPrimaryHeaderButton()}</div>
          </header>

          {/* Content Viewport */}
          <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
            {activeModule === 'dashboard' && (
              <DashboardHomeView
                divisions={divisions}
                students={liveMergedStudents}
                teachers={teachers}
                timetableSlots={mergedTimetableSlots}
                periods={resolvedPeriods}
                loading={dataLoading}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'monitor' && (
              <MonitorView
                divisions={divisions}
                students={liveMergedStudents}
                teachers={teachers}
                loading={dataLoading}
                onNotify={notify}
              />
            )}

            {activeModule === 'students' && (
              <StudentManagerView
                students={liveMergedStudents}
                loading={dataLoading}
                onNotify={notify}
                openAddSignal={studentAddSignal}
              />
            )}

            {activeModule === 'teachers' && (
              <TeacherManagerView
                teachers={teachers}
                timetableSlots={mergedTimetableSlots}
                loading={dataLoading}
                onNotify={notify}
                openAddSignal={teacherAddSignal}
              />
            )}

            {activeModule === 'timetable' && (
              <TimetableView
                slots={mergedTimetableSlots}
                teachers={teachers}
                periods={resolvedPeriods}
                loading={dataLoading}
                onNotify={notify}
                openAssignSignal={timetableAssignSignal}
              />
            )}

            {activeModule === 'apps' && (
              <ConnectedAppsView
                connectedApps={connectedApps}
                roleLinks={roleLinks}
                studentSessions={studentSessions}
                divisionSchedules={divisionSchedules}
                students={liveMergedStudents}
                teachers={teachers}
                timetableSlots={mergedTimetableSlots}
                loading={dataLoading}
                onNotify={notify}
                openLinkSignal={appLinkSignal}
              />
            )}

            {activeModule === 'logs' && (
              <SystemLogsView logs={auditLogs} loading={dataLoading} />
            )}
          </main>
        </div>

        {/* Toast Notification */}
        {toast && (
          <div
            role="status"
            className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 shadow-sm ${
              toast.type === 'success'
                ? 'bg-white dark:bg-neutral-950 border-neutral-300 dark:border-neutral-700 text-black dark:text-white'
                : 'bg-black dark:bg-white border-black dark:border-white text-white dark:text-black'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </AdminAuthGate>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FocusGuardWorkspace />
    </ErrorBoundary>
  );
}
