import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  createRoleLink,
  deleteRoleLink,
  syncEcosystemSnapshots,
  toggleRoleLink,
  updateConnectedAppConfig,
} from '../services/firestoreAdmin';
import type {
  ConnectedAppId,
  ConnectedAppRecord,
  DivisionScheduleRecord,
  RoleLinkRecord,
  StudentRecord,
  StudentSessionRecord,
  TeacherRecord,
  TeacherScheduleRecord,
  TimetableSlotRecord,
} from '../types/focusguard';

interface ConnectedAppsViewProps {
  connectedApps: ConnectedAppRecord[];
  roleLinks: RoleLinkRecord[];
  studentSessions: StudentSessionRecord[];
  divisionSchedules: DivisionScheduleRecord[];
  teacherSchedules: TeacherScheduleRecord[];
  students: StudentRecord[];
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  openLinkSignal: number;
}

interface AppDraft {
  enabled: boolean;
  targetUrl: string;
  minVersion: string;
  notes: string;
}

function getSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function buildIntegrationSnippet(appId: ConnectedAppId): string {
  const baseConfigJson = JSON.stringify(
    {
      projectId: firebaseConfig.projectId,
      appId: firebaseConfig.appId,
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
    },
    null,
    2
  );

  if (appId === 'teacher_website') {
    return `// FocusGuard Teacher Website — Role-Locked Auth & Live Timetable Sync
import { initializeApp } from 'firebase/app';
import { getAuth, signOut } from 'firebase/auth';
import { doc, getDoc, getFirestore, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';

const firebaseConfig = ${baseConfigJson};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, '${firebaseConfig.firestoreDatabaseId}');

export async function verifyTeacherPortalSession(uid: string) {
  const [appSnap, linkSnap] = await Promise.all([
    getDoc(doc(db, 'connectedApps', 'teacher_website')),
    getDoc(doc(db, 'roleLinks', uid)),
  ]);
  const appCfg = appSnap.data();
  const link = linkSnap.data();

  if (!appSnap.exists() || !appCfg?.enabled || appCfg?.allowedRole !== 'teacher') {
    await signOut(auth);
    throw new Error('Teacher Website is disabled or role-locked.');
  }
  if (!linkSnap.exists() || !link?.enabled || link?.role !== 'teacher') {
    await signOut(auth);
    throw new Error('Access denied: Student accounts cannot log in to Teacher Website.');
  }

  // Subscribe to this teacher's personal timetable across Divisions A-F + division state:
  const teacherId = String(link.entityId);
  const unsubTeacherSchedule = onSnapshot(doc(db, 'teacherSchedules', teacherId), (snap) => {
    const slots = snap.data()?.slots ?? [];
    console.log('Live teacher timetable updated:', slots);
  });
  return { teacherId, unsubTeacherSchedule };
}

// Also subscribe per division ('A'..'F'):
// onSnapshot(doc(db, 'divisionSchedules', division), (snap) => { /* live division timetable */ });
// onSnapshot(doc(db, 'divisions', division), (snap) => { /* live Class Mode & Break Code */ });
// Push Class Mode from Teacher Website:
// updateDoc(doc(db, 'divisions', division), {
//   classModeEnabled: true, activeTeacherId: teacherId, activeSubject, updatedAt: serverTimestamp()
// });`;
  }

  if (appId === 'teacher_apk') {
    return `// FocusGuard Teacher APK (Android Kotlin) — Role-Locked Login & Live Timetable Sync
// Package: com.focusguard.teacher
// Project: ${firebaseConfig.projectId} | Database ID: ${firebaseConfig.firestoreDatabaseId}

val auth = FirebaseAuth.getInstance()
val db = FirebaseFirestore.getInstance(
    FirebaseApp.getInstance(),
    "${firebaseConfig.firestoreDatabaseId}"
)

// 1. MANDATORY Role-Lock Check right after Firebase sign-in (prevents Student logins):
fun verifyTeacherLoginAndSubscribe(onRejected: (String) -> Unit, onTeacherSlots: (List<Map<String, Any>>) -> Unit) {
    val uid = auth.currentUser?.uid ?: return onRejected("Not signed in")
    db.collection("connectedApps").document("teacher_apk").get().addOnSuccessListener { appDoc ->
        val appEnabled = appDoc.getBoolean("enabled") == true
        val allowedRole = appDoc.getString("allowedRole") ?: "teacher"
        if (!appEnabled || allowedRole != "teacher") {
            auth.signOut()
            return@addOnSuccessListener onRejected("Teacher APK access is disabled.")
        }
        db.collection("roleLinks").document(uid).addSnapshotListener { linkSnap, err ->
            if (err != null || linkSnap == null || !linkSnap.exists()) {
                auth.signOut()
                return@addSnapshotListener onRejected("Account is not linked as a Teacher.")
            }
            val role = linkSnap.getString("role")
            val enabled = linkSnap.getBoolean("enabled") == true
            val teacherId = linkSnap.getString("entityId") ?: ""
            if (!enabled || role != "teacher" || teacherId.isEmpty()) {
                auth.signOut()
                return@addSnapshotListener onRejected("Students cannot log into Teacher APK.")
            }

            // 2. Live Teacher Weekly Schedule across all Divisions A-F (updates automatically on Admin save):
            db.collection("teacherSchedules").document(teacherId).addSnapshotListener { schedSnap, _ ->
                @Suppress("UNCHECKED_CAST")
                val slots = schedSnap?.get("slots") as? List<Map<String, Any>> ?: emptyList()
                onTeacherSlots(slots)
            }
            // 3. Also listen to divisionSchedules/{div} and divisions/{div} for A..F
        }
    }
}

// Public Firebase Config JSON:
${baseConfigJson}`;
  }

  return `// FocusGuard Student APK (Android Kotlin) — Role-Locked Login & Live Timetable Sync
// Package: com.focusguard.student
// Project: ${firebaseConfig.projectId} | Database ID: ${firebaseConfig.firestoreDatabaseId}

val auth = FirebaseAuth.getInstance()
val db = FirebaseFirestore.getInstance(
    FirebaseApp.getInstance(),
    "${firebaseConfig.firestoreDatabaseId}"
)

// 1. MANDATORY Role-Lock Check right after Firebase sign-in (prevents Teacher logins):
fun verifyStudentLoginAndSubscribe(onRejected: (String) -> Unit, onDivisionSlots: (List<Map<String, Any>>) -> Unit) {
    val uid = auth.currentUser?.uid ?: return onRejected("Not signed in")
    var scheduleReg: ListenerRegistration? = null
    var divisionReg: ListenerRegistration? = null

    db.collection("connectedApps").document("student_apk").get().addOnSuccessListener { appDoc ->
        val appEnabled = appDoc.getBoolean("enabled") == true
        val allowedRole = appDoc.getString("allowedRole") ?: "student"
        if (!appEnabled || allowedRole != "student") {
            auth.signOut()
            return@addOnSuccessListener onRejected("Student APK access is disabled.")
        }
        db.collection("roleLinks").document(uid).addSnapshotListener { linkSnap, err ->
            if (err != null || linkSnap == null || !linkSnap.exists()) {
                auth.signOut()
                return@addSnapshotListener onRejected("Account is not linked as a Student.")
            }
            val role = linkSnap.getString("role")
            val enabled = linkSnap.getBoolean("enabled") == true
            val usn = linkSnap.getString("entityId") ?: ""
            val division = linkSnap.getString("division") ?: ""
            if (!enabled || role != "student" || usn.isEmpty() || division !in listOf("A","B","C","D","E","F")) {
                auth.signOut()
                return@addSnapshotListener onRejected("Teachers cannot log into Student APK.")
            }

            // 2. Re-bind live listeners whenever division changes in Admin:
            scheduleReg?.remove()
            divisionReg?.remove()
            scheduleReg = db.collection("divisionSchedules").document(division).addSnapshotListener { schedSnap, _ ->
                @Suppress("UNCHECKED_CAST")
                val slots = schedSnap?.get("slots") as? List<Map<String, Any>> ?: emptyList()
                onDivisionSlots(slots)
            }
            divisionReg = db.collection("divisions").document(division).addSnapshotListener { divSnap, _ ->
                // Live Class Mode & All-Students Break Code
            }
            // 3. Report Login / Logout presence to Admin Monitor:
            db.collection("studentSessions").document(usn).update(
                mapOf("isLoggedIn" to true, "lastActiveAt" to FieldValue.serverTimestamp(), "updatedAt" to FieldValue.serverTimestamp())
            )
        }
    }
}

// Public Firebase Config JSON:
${baseConfigJson}`;
}

export function ConnectedAppsView({
  connectedApps,
  roleLinks,
  studentSessions,
  divisionSchedules,
  teacherSchedules,
  students,
  teachers,
  timetableSlots,
  loading,
  onNotify,
  openLinkSignal,
}: ConnectedAppsViewProps) {
  const [drafts, setDrafts] = useState<Record<string, AppDraft>>({});
  const [savingAppId, setSavingAppId] = useState<ConnectedAppId | null>(null);
  const [guideApp, setGuideApp] = useState<ConnectedAppRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  const [search, setSearch] = useState('');
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUid, setLinkUid] = useState('');
  const [linkRole, setLinkRole] = useState<'teacher' | 'student'>('teacher');
  const [linkEntityId, setLinkEntityId] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [submittingLink, setSubmittingLink] = useState(false);
  const [busyLinkUid, setBusyLinkUid] = useState<string | null>(null);

  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, AppDraft> = { ...prev };
      for (const app of connectedApps) {
        next[app.appId] = {
          enabled: app.enabled,
          targetUrl: app.targetUrl,
          minVersion: app.minVersion,
          notes: app.notes,
        };
      }
      return next;
    });
  }, [connectedApps]);

  useEffect(() => {
    if (openLinkSignal > 0) {
      setLinkUid('');
      setLinkRole(teachers.length > 0 ? 'teacher' : 'student');
      setLinkEntityId(teachers[0]?.teacherId ?? students[0]?.usn ?? '');
      setLinkLabel('');
      setLinkModalOpen(true);
    }
  }, [openLinkSignal, teachers, students]);

  const orderedApps = useMemo(() => {
    const order: Record<ConnectedAppId, number> = {
      teacher_apk: 0,
      student_apk: 1,
      teacher_website: 2,
    };
    return connectedApps.slice().sort((a, b) => (order[a.appId] ?? 9) - (order[b.appId] ?? 9));
  }, [connectedApps]);

  const filteredLinks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleLinks
      .slice()
      .sort((a, b) => a.role.localeCompare(b.role) || a.entityId.localeCompare(b.entityId))
      .filter((link) => {
        if (!q) return true;
        return (
          link.uid.toLowerCase().includes(q) ||
          link.entityId.toLowerCase().includes(q) ||
          link.label.toLowerCase().includes(q) ||
          link.role.toLowerCase().includes(q) ||
          link.division.toLowerCase().includes(q)
        );
      });
  }, [roleLinks, search]);

  const activeAppsCount = connectedApps.filter((a) => a.enabled).length;
  const activeLinksCount = roleLinks.filter((l) => l.enabled).length;

  const handleCopyText = async (text: string, key: string, notice: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
      onNotify('success', notice);
    } catch {
      onNotify('error', 'Clipboard access was blocked by the browser.');
    }
  };

  const handleSaveApp = async (app: ConnectedAppRecord) => {
    const draft = drafts[app.appId];
    if (!draft) return;

    if (app.platform === 'web' && draft.targetUrl.trim()) {
      const safe = getSafeHttpUrl(draft.targetUrl);
      if (!safe) {
        onNotify('error', 'Teacher Website URL must start with http:// or https://.');
        return;
      }
    }

    setSavingAppId(app.appId);
    try {
      await updateConnectedAppConfig(app.appId, {
        label: app.label,
        enabled: draft.enabled,
        targetUrl: draft.targetUrl,
        minVersion: draft.minVersion,
        notes: draft.notes,
      });
      onNotify('success', `${app.label} connection settings saved.`);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to save app config.');
    } finally {
      setSavingAppId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await syncEcosystemSnapshots(students, teachers, timetableSlots, roleLinks);
      onNotify(
        'success',
        `Synced ${res.syncedStudents} student sessions, ${res.syncedDivisions} division schedules, and ${res.syncedTeachers} teacher schedules.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to sync ecosystem data.');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingLink(true);
    try {
      let division: RoleLinkRecord['division'] = 'ALL';
      let defaultLabel = linkLabel.trim();
      if (linkRole === 'student') {
        const student = students.find((s) => s.usn === linkEntityId);
        if (!student) {
          throw new Error('Select a valid student USN to link.');
        }
        division = student.division;
        if (!defaultLabel) defaultLabel = `${student.name} (Student APK)`;
      } else {
        const teacher = teachers.find((t) => t.teacherId === linkEntityId);
        if (!teacher) {
          throw new Error('Select a valid Teacher ID to link.');
        }
        if (!defaultLabel) defaultLabel = `${teacher.name} (Teacher App)`;
      }

      await createRoleLink({
        uid: linkUid,
        role: linkRole,
        entityId: linkEntityId,
        division,
        label: defaultLabel,
      });
      setLinkModalOpen(false);
      onNotify('success', `Linked ${linkRole} account ${linkEntityId} for connected app sync.`);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to link client account.');
    } finally {
      setSubmittingLink(false);
    }
  };

  const handleToggleLink = async (link: RoleLinkRecord) => {
    setBusyLinkUid(link.uid);
    try {
      await toggleRoleLink(link, !link.enabled);
      onNotify(
        'success',
        `${link.entityId} client access ${!link.enabled ? 'enabled' : 'paused'}.`
      );
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to update client link.');
    } finally {
      setBusyLinkUid(null);
    }
  };

  const handleDeleteLink = async (link: RoleLinkRecord) => {
    setBusyLinkUid(link.uid);
    try {
      await deleteRoleLink(link);
      onNotify('success', `Removed client link for ${link.entityId}.`);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Failed to remove client link.');
    } finally {
      setBusyLinkUid(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Ecosystem Status Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800">
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Connected Apps Active
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : `${activeAppsCount} / 3`}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Synced Student Sessions
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : `${studentSessions.length} / ${students.length}`}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Timetable Schedules Synced
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading
              ? '—'
              : `${divisionSchedules.length}/6 Div · ${teacherSchedules.length}/${teachers.length} Fac`}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
            Linked Client Accounts
          </div>
          <div className="text-2xl font-bold text-black dark:text-white font-mono tabular-nums">
            {loading ? '—' : `${activeLinksCount} / ${roleLinks.length}`}
          </div>
        </div>
      </div>

      {/* Connected Endpoints: Teacher APK, Student APK, Teacher Website */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {loading
          ? Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 h-72 animate-pulse"
              />
            ))
          : orderedApps.map((app) => {
              const draft = drafts[app.appId] ?? {
                enabled: app.enabled,
                targetUrl: app.targetUrl,
                minVersion: app.minVersion,
                notes: app.notes,
              };
              const safeWebUrl = app.platform === 'web' ? getSafeHttpUrl(draft.targetUrl) : null;
              const expectedRole =
                app.allowedRole ?? (app.appId === 'student_apk' ? 'student' : 'teacher');
              const isDirty =
                draft.enabled !== app.enabled ||
                draft.targetUrl !== app.targetUrl ||
                draft.minVersion !== app.minVersion ||
                draft.notes !== app.notes;

              return (
                <section
                  key={app.appId}
                  className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-black dark:text-white flex items-center justify-center shrink-0">
                          {app.platform === 'android' ? (
                            <Smartphone className="w-4 h-4" />
                          ) : (
                            <Globe className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-black dark:text-white truncate">
                            {app.label}
                          </h3>
                          <p className="text-xs text-neutral-600 dark:text-neutral-400">
                            {expectedRole === 'teacher' ? 'Teachers Only' : 'Students Only'} ·{' '}
                            <span className="font-mono">{app.appId}</span>
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) => ({
                            ...prev,
                            [app.appId]: { ...draft, enabled: !draft.enabled },
                          }))
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          draft.enabled
                            ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                            : 'bg-white dark:bg-black text-black dark:text-white border-neutral-300 dark:border-neutral-700'
                        }`}
                      >
                        {draft.enabled ? 'Connected' : 'Disabled'}
                      </button>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                          {app.platform === 'android'
                            ? 'Android Package ID / APK Reference'
                            : 'Teacher Website URL'}
                        </label>
                        <input
                          type="text"
                          value={draft.targetUrl}
                          maxLength={240}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [app.appId]: { ...draft, targetUrl: e.target.value },
                            }))
                          }
                          placeholder={
                            app.platform === 'android'
                              ? 'com.focusguard.app'
                              : 'https://teacher.focusguard.edu'
                          }
                          className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-1">
                          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                            Version
                          </label>
                          <input
                            type="text"
                            value={draft.minVersion}
                            maxLength={32}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [app.appId]: { ...draft, minVersion: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-neutral-50 dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                            Sync Scope
                          </label>
                          <input
                            type="text"
                            value={draft.notes}
                            maxLength={240}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [app.appId]: { ...draft, notes: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-neutral-50 dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setGuideApp(app)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        SDK Setup
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            buildIntegrationSnippet(app.appId),
                            `copy_${app.appId}`,
                            `Copied ${app.label} Firebase connection snippet.`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap"
                      >
                        {copiedId === `copy_${app.appId}` ? (
                          <Check className="w-3.5 h-3.5 text-black dark:text-white" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        Copy
                      </button>
                      {safeWebUrl && (
                        <a
                          href={safeWebUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white hover:underline whitespace-nowrap"
                        >
                          Open
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={savingAppId === app.appId || !isDirty}
                      onClick={() => handleSaveApp(app)}
                      className="px-3 py-1.5 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {savingAppId === app.appId ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </section>
              );
            })}
      </div>

      {/* Shared Firestore Connection Parameters + Sync Controls */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 dark:text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search linked client accounts by Teacher ID, Student USN, or Auth UID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Teacher ID, USN, or UID..."
              className="pl-9 pr-8 py-2 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg w-68 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="text-xs text-neutral-600 dark:text-neutral-400">
            <span className="font-mono">DB: {firebaseConfig.firestoreDatabaseId}</span>
            <span className="mx-2 text-neutral-300 dark:text-neutral-700">·</span>
            <span>Auto-syncs every edit to connected phones in real time</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingAll}
            onClick={handleSyncAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
            {syncingAll ? 'Syncing...' : 'Sync Sessions & Schedules'}
          </button>

          <button
            type="button"
            disabled={teachers.length === 0 && students.length === 0}
            onClick={() => {
              setLinkUid('');
              setLinkRole(teachers.length > 0 ? 'teacher' : 'student');
              setLinkEntityId(teachers[0]?.teacherId ?? students[0]?.usn ?? '');
              setLinkLabel('');
              setLinkModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Link Client Account
          </button>
        </div>
      </div>

      {/* Linked Client Accounts Table */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-black dark:text-white">
              Authorized APK & Teacher Web Account Bindings
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
              Changes to Class Mode, break codes, student divisions, and timetables push live to every linked phone
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
            {filteredLinks.length} linked
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 bg-neutral-100 dark:bg-neutral-900 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredLinks.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <Link2 className="w-8 h-8 text-neutral-400 dark:text-neutral-600 mx-auto mb-2.5" />
            <h3 className="text-base font-semibold text-black dark:text-white mb-1">
              {roleLinks.length === 0 ? 'No Client Accounts Linked Yet' : 'No Matching Bindings'}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-md mx-auto">
              {roleLinks.length === 0
                ? 'Link a verified Firebase Auth UID to a Teacher ID or Student USN so the Teacher APK, Student APK, and Teacher Website can sync live Class Mode, break codes, and Login/Logout sessions.'
                : 'Clear or adjust your search query to inspect other linked client accounts.'}
            </p>
            {roleLinks.length === 0 && (teachers.length > 0 || students.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setLinkUid('');
                  setLinkRole(teachers.length > 0 ? 'teacher' : 'student');
                  setLinkEntityId(teachers[0]?.teacherId ?? students[0]?.usn ?? '');
                  setLinkLabel('');
                  setLinkModalOpen(true);
                }}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Link First Client Account
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Teacher ID / USN</th>
                  <th className="py-3 px-4">Division</th>
                  <th className="py-3 px-4">Firebase Auth UID</th>
                  <th className="py-3 px-4">Label</th>
                  <th className="py-3 px-4">Access</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                {filteredLinks.map((link) => (
                  <tr key={link.uid} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/70">
                    <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                      <span className="text-black dark:text-white">
                        {link.role === 'teacher' ? 'Teacher APK / Web' : 'Student APK'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-black dark:text-white whitespace-nowrap">
                      {link.entityId}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-black dark:text-white whitespace-nowrap">
                      {link.division === 'ALL' ? 'All (A–F)' : `Div ${link.division}`}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {link.uid}
                    </td>
                    <td className="py-3 px-4 text-xs text-black dark:text-white">
                      {link.label || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyLinkUid === link.uid}
                        onClick={() => handleToggleLink(link)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                          link.enabled
                            ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                            : 'bg-white dark:bg-black text-black dark:text-white border-neutral-300 dark:border-neutral-700'
                        }`}
                      >
                        {link.enabled ? 'Active' : 'Paused'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyLinkUid === link.uid}
                        onClick={() => handleDeleteLink(link)}
                        title="Remove client link"
                        className="p-1.5 text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SDK Integration Guide Modal */}
      {guideApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/80 p-4">
          <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl w-full max-w-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-black dark:text-white">
                  {guideApp.label} — Shared Firebase Connection Contract
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                  Project: <span className="font-mono">{firebaseConfig.projectId}</span> · Database:{' '}
                  <span className="font-mono">{firebaseConfig.firestoreDatabaseId}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideApp(null)}
                className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-4 bg-black text-white border border-neutral-800 rounded-lg text-xs font-mono overflow-x-auto max-h-96 leading-relaxed">
              {buildIntegrationSnippet(guideApp.appId)}
            </pre>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGuideApp(null)}
                className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() =>
                  handleCopyText(
                    buildIntegrationSnippet(guideApp.appId),
                    `modal_${guideApp.appId}`,
                    `Copied ${guideApp.label} integration snippet.`
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Configuration
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Link Client Account Modal */}
      {linkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/80 p-4">
          <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-black dark:text-white">
                Link Client App Account
              </h3>
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateLink} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-black dark:text-white mb-1">
                  Client Role
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setLinkRole('teacher');
                      setLinkEntityId(teachers[0]?.teacherId ?? '');
                    }}
                    className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      linkRole === 'teacher'
                        ? 'bg-black dark:bg-white text-white dark:text-black'
                        : 'text-black dark:text-white'
                    }`}
                  >
                    Teacher APK / Web
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkRole('student');
                      setLinkEntityId(students[0]?.usn ?? '');
                    }}
                    className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      linkRole === 'student'
                        ? 'bg-black dark:bg-white text-white dark:text-black'
                        : 'text-black dark:text-white'
                    }`}
                  >
                    Student APK
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-black dark:text-white mb-1">
                  {linkRole === 'teacher' ? 'Assigned Teacher ID' : 'Assigned Student USN'}
                </label>
                <select
                  required
                  value={linkEntityId}
                  onChange={(e) => setLinkEntityId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                >
                  {linkRole === 'teacher' ? (
                    teachers.length === 0 ? (
                      <option value="">No teachers registered</option>
                    ) : (
                      teachers.map((t) => (
                        <option key={t.teacherId} value={t.teacherId}>
                          {t.teacherId} — {t.name} ({t.department})
                        </option>
                      ))
                    )
                  ) : students.length === 0 ? (
                    <option value="">No students registered</option>
                  ) : (
                    students.map((s) => (
                      <option key={s.usn} value={s.usn}>
                        {s.usn} — {s.name} (Div {s.division})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-black dark:text-white mb-1">
                  Firebase Auth UID
                </label>
                <input
                  type="text"
                  required
                  value={linkUid}
                  onChange={(e) => setLinkUid(e.target.value)}
                  placeholder="e.g. Xk9mP2aLq8..."
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-black dark:text-white mb-1">
                  Device / Portal Label (Optional)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="e.g. Pixel 7 Student APK or Dept Web Console"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLinkModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingLink || !linkEntityId}
                  className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-50 cursor-pointer"
                >
                  {submittingLink ? 'Linking...' : 'Save Binding'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
