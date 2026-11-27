/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  CalendarClock,
  Download,
  GraduationCap,
  History,
  LayoutDashboard,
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
import { DashboardHomeView } from './components/DashboardHomeView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MonitorView } from './components/MonitorView';
import { StudentManagerView } from './components/StudentManagerView';
import { SystemLogsView } from './components/SystemLogsView';
import { TeacherManagerView } from './components/TeacherManagerView';
import { TimetableView } from './components/TimetableView';
import { auth, db, FIREBASE_PROJECT_ID, handleFirestoreError, OperationType } from './lib/firebase';
import { ensureDivisionsInitialized } from './services/firestoreAdmin';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DIVISIONS,
  type AdminModule,
  type AuditLogRecord,
  type DivisionStateRecord,
  type StudentRecord,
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
  const [dataLoading, setDataLoading] = useState(true);

  const [studentAddSignal, setStudentAddSignal] = useState(0);
  const [teacherAddSignal, setTeacherAddSignal] = useState(0);
  const [timetableAssignSignal, setTimetableAssignSignal] = useState(0);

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
      return;
    }

    setDataLoading(true);
    let initializedDivs = false;
    let pendingLoads = 5;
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

    return () => {
      unsubDivisions();
      unsubStudents();
      unsubTeachers();
      unsubTimetable();
      unsubAuditLogs();
    };
  }, [user, isAuthorizedAdmin]);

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
      ...students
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Teacher
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={teachers.length === 0}
        onClick={handlePrimaryHeaderAction}
        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
        Assign Slot
      </button>
    );
  };

  const renderSidebarProfileSection = () => (
    <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
      <div className="px-1">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
          {user?.displayName || 'Administrator'}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{user?.email}</div>
        <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1">
          Project: {FIREBASE_PROJECT_ID}
        </div>
      </div>

      {/* Theme Mode Toggle */}
      <div
        role="group"
        aria-label="Theme appearance"
        className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
      >
        <button
          type="button"
          onClick={() => setTheme('light')}
          aria-pressed={theme === 'light'}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            theme === 'light'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
              ? 'bg-slate-900 text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Moon className="w-3.5 h-3.5" />
          Dark
        </button>
      </div>

      <button
        type="button"
        onClick={handleSignOut}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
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
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shrink-0">
          <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
            <div className="w-7 h-7 rounded-md bg-blue-700 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight whitespace-nowrap">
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
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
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
          <div className="fixed inset-0 z-50 lg:hidden flex bg-slate-900/40 dark:bg-black/60">
            <aside className="w-64 bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col">
              <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
                <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                  FocusGuard
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md cursor-pointer"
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
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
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
          <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 flex items-center justify-between gap-8 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm truncate">
                <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                  FocusGuard Admin
                </span>
                <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
                <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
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
                students={students}
                teachers={teachers}
                timetableSlots={timetableSlots}
                loading={dataLoading}
                onNavigate={setActiveModule}
              />
            )}

            {activeModule === 'monitor' && (
              <MonitorView
                divisions={divisions}
                students={students}
                teachers={teachers}
                loading={dataLoading}
                onNotify={notify}
              />
            )}

            {activeModule === 'students' && (
              <StudentManagerView
                students={students}
                loading={dataLoading}
                onNotify={notify}
                openAddSignal={studentAddSignal}
              />
            )}

            {activeModule === 'teachers' && (
              <TeacherManagerView
                teachers={teachers}
                timetableSlots={timetableSlots}
                loading={dataLoading}
                onNotify={notify}
                openAddSignal={teacherAddSignal}
              />
            )}

            {activeModule === 'timetable' && (
              <TimetableView
                slots={timetableSlots}
                teachers={teachers}
                loading={dataLoading}
                onNotify={notify}
                openAssignSignal={timetableAssignSignal}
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
            className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
              toast.type === 'success'
                ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'bg-red-50 dark:bg-red-950/90 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200 shadow-sm'
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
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
