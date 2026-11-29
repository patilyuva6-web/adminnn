import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DIVISIONS,
  PERIODS,
  type AuditAction,
  type AuditCategory,
  type AuditTargetType,
  type ConnectedAppId,
  type ConnectedAppRecord,
  type DayCode,
  type DivisionId,
  type DivisionScheduleRecord,
  type DivisionScheduleSlotSummary,
  type DivisionStateRecord,
  type PeriodCode,
  type PeriodConfig,
  type PeriodScheduleRecord,
  type RoleLinkRecord,
  type StudentRecord,
  type StudentSessionRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import {
  generateFourDigitBreakCode,
  hashCredentialPassword,
  normalizeIdentifier,
} from '../utils/crypto';
import { formatTimeRange12h, isValidTime24, time24ToMinutes } from '../utils/timeFormat';
import {
  loadLocalPeriodSchedules,
  loadLocalSlotCustomTimes,
  saveLocalPeriodSchedules,
  saveLocalSlotCustomTimes,
} from './periodTimeStore';

export const CLASS_TIMES_UPDATED_EVENT = 'focusguard:class-times-updated';

function emitClassTimesUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CLASS_TIMES_UPDATED_EVENT));
  }
}

const DEFAULT_CONNECTED_APPS: readonly {
  appId: ConnectedAppId;
  label: string;
  platform: 'android' | 'web';
  enabled: boolean;
  targetUrl: string;
  minVersion: string;
  notes: string;
}[] = [
  {
    appId: 'teacher_apk',
    label: 'Teacher APK',
    platform: 'android',
    enabled: true,
    targetUrl: 'com.focusguard.teacher',
    minVersion: '1.0.0',
    notes: 'Android faculty app for live Class Mode control, break codes, and assigned timetable.',
  },
  {
    appId: 'student_apk',
    label: 'Student APK',
    platform: 'android',
    enabled: true,
    targetUrl: 'com.focusguard.student',
    minVersion: '1.0.0',
    notes: 'Android student app syncing Login/Logout presence, break codes, and Class Mode lock.',
  },
  {
    appId: 'teacher_website',
    label: 'Teacher Website',
    platform: 'web',
    enabled: true,
    targetUrl: '',
    minVersion: '1.0.0',
    notes: 'Browser faculty console connected to FocusGuard divisions A–F and master timetable.',
  },
];

function queueAuditLog(
  batch: WriteBatch,
  entry: {
    action: AuditAction;
    category: AuditCategory;
    targetType: AuditTargetType;
    targetId: string;
    summary: string;
  }
): void {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Verified administrator session is required to record audit entries.');
  }

  const targetId = entry.targetId.trim().slice(0, 64) || 'SYSTEM';
  const rawSummary = entry.summary.trim().slice(0, 240);
  const summary = rawSummary.length >= 4 ? rawSummary : `${rawSummary} log`;

  const logRef = doc(collection(db, 'auditLogs'));
  batch.set(logRef, {
    action: entry.action,
    category: entry.category,
    targetType: entry.targetType,
    targetId,
    summary,
    actorUid: currentUser.uid,
    actorEmail: currentUser.email,
    createdAt: serverTimestamp(),
  });
}

async function getPeriodTimeMap(): Promise<Map<PeriodCode, string>> {
  const local = loadLocalPeriodSchedules();
  const map = new Map<PeriodCode, string>(local.map((p) => [p.code, p.time]));
  try {
    const snap = await getDocs(collection(db, 'periodSchedules'));
    for (const d of snap.docs) {
      const data = d.data() as Partial<PeriodConfig>;
      if (data.code && data.time) {
        map.set(data.code, data.time);
      }
    }
  } catch {
    // Fallback to local/default PERIODS if periodSchedules rules are not deployed
  }
  return map;
}

async function syncDivisionScheduleDoc(
  division: DivisionId,
  periodTimeMap?: Map<PeriodCode, string>
): Promise<void> {
  const resolvedPeriodMap = periodTimeMap ?? (await getPeriodTimeMap());
  const localCustomTimes = loadLocalSlotCustomTimes();
  const slotsSnap = await getDocs(
    query(collection(db, 'timetableSlots'), where('division', '==', division))
  );
  const slots: DivisionScheduleSlotSummary[] = slotsSnap.docs
    .map((d) => {
      const data = d.data() as Omit<TimetableSlotRecord, 'id'>;
      const customTime = localCustomTimes[d.id]?.time || data.customTime;
      return {
        slotId: d.id,
        day: data.day,
        period: data.period,
        teacherId: data.teacherId,
        teacherName: data.teacherName,
        subject: data.subject,
        room: data.room ?? '',
        classTime: customTime || resolvedPeriodMap.get(data.period) || '',
      };
    })
    .slice(0, 36);

  const scheduleRef = doc(db, 'divisionSchedules', division);
  const existingSchedule = await getDoc(scheduleRef);
  const batch = writeBatch(db);
  if (existingSchedule.exists()) {
    batch.update(scheduleRef, {
      slots,
      slotCount: slots.length,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(scheduleRef, {
      division,
      slots,
      slotCount: slots.length,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function ensureDivisionsInitialized(
  existingDivisions: DivisionStateRecord[]
): Promise<void> {
  const existingSet = new Set(existingDivisions.map((d) => d.division));
  const missing = DIVISIONS.filter((div) => !existingSet.has(div));
  if (missing.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const div of missing) {
      const ref = doc(db, 'divisions', div);
      batch.set(ref, {
        division: div,
        classModeEnabled: false,
        allStudentsBreakCode: generateFourDigitBreakCode(),
        allStudentsBreakActive: false,
        activeTeacherId: '',
        activeSubject: '',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'divisions');
  }
}

export async function ensureConnectedAppsInitialized(
  existingApps: ConnectedAppRecord[]
): Promise<void> {
  const existingSet = new Set(existingApps.map((a) => a.appId));
  const missing = DEFAULT_CONNECTED_APPS.filter((item) => !existingSet.has(item.appId));
  if (missing.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const item of missing) {
      batch.set(doc(db, 'connectedApps', item.appId), {
        appId: item.appId,
        label: item.label,
        platform: item.platform,
        enabled: item.enabled,
        targetUrl: item.targetUrl,
        minVersion: item.minVersion,
        notes: item.notes,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'connectedApps');
  }
}

export async function updateConnectedAppConfig(
  appId: ConnectedAppId,
  input: {
    label: string;
    enabled: boolean;
    targetUrl: string;
    minVersion: string;
    notes: string;
  }
): Promise<void> {
  const label = input.label.trim().slice(0, 80);
  const targetUrl = input.targetUrl.trim().slice(0, 240);
  const minVersion = input.minVersion.trim().slice(0, 32) || '1.0.0';
  const notes = input.notes.trim().slice(0, 240);
  if (label.length < 2) {
    throw new Error('Application display name must be at least 2 characters.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'connectedApps', appId), {
      label,
      enabled: input.enabled,
      targetUrl,
      minVersion,
      notes,
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'CONNECTED_APP_UPDATED',
      category: 'apps',
      targetType: 'connectedApp',
      targetId: appId,
      summary: `Updated ${label} (${appId}) connection: ${
        input.enabled ? 'Enabled' : 'Disabled'
      }${targetUrl ? ` · ${targetUrl}` : ''}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `connectedApps/${appId}`);
  }
}

export async function createRoleLink(input: {
  uid: string;
  role: 'teacher' | 'student';
  entityId: string;
  division: DivisionId | 'ALL';
  label: string;
}): Promise<void> {
  const uid = input.uid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error(
      'Firebase Auth UID must be 1–128 alphanumeric, underscore, or hyphen characters.'
    );
  }
  const entityId = normalizeIdentifier(input.entityId);
  if (entityId.length < 2 || entityId.length > 32) {
    throw new Error('Target Teacher ID or Student USN is required.');
  }
  const division = input.role === 'teacher' ? 'ALL' : input.division;
  if (input.role === 'student' && !DIVISIONS.includes(division as DivisionId)) {
    throw new Error('Select a valid student division (A–F).');
  }
  const label = input.label.trim().slice(0, 120);

  const linkRef = doc(db, 'roleLinks', uid);
  const existingLink = await getDoc(linkRef);
  if (existingLink.exists()) {
    throw new Error(`Firebase Auth UID ${uid} is already linked.`);
  }

  let sessionExists = false;
  if (input.role === 'student') {
    const sessionSnap = await getDoc(doc(db, 'studentSessions', entityId));
    sessionExists = sessionSnap.exists();
  }

  try {
    const batch = writeBatch(db);
    batch.set(linkRef, {
      uid,
      role: input.role,
      entityId,
      division,
      label,
      enabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (input.role === 'student' && sessionExists) {
      batch.update(doc(db, 'studentSessions', entityId), {
        ownerUid: uid,
        updatedAt: serverTimestamp(),
      });
    }
    queueAuditLog(batch, {
      action: 'ROLE_LINK_CREATED',
      category: 'apps',
      targetType: 'roleLink',
      targetId: entityId,
      summary: `Linked ${input.role} account ${entityId} to client UID ${uid.slice(0, 12)}….`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `roleLinks/${uid}`);
  }
}

export async function toggleRoleLink(link: RoleLinkRecord, enabled: boolean): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'roleLinks', link.uid), {
      enabled,
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'ROLE_LINK_UPDATED',
      category: 'apps',
      targetType: 'roleLink',
      targetId: link.entityId,
      summary: `${enabled ? 'Enabled' : 'Paused'} client access for ${link.role} ${link.entityId}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `roleLinks/${link.uid}`);
  }
}

export async function deleteRoleLink(link: RoleLinkRecord): Promise<void> {
  try {
    let clearSessionOwner = false;
    if (link.role === 'student') {
      const sessionSnap = await getDoc(doc(db, 'studentSessions', link.entityId));
      clearSessionOwner =
        sessionSnap.exists() && (sessionSnap.data() as { ownerUid?: string }).ownerUid === link.uid;
    }

    const batch = writeBatch(db);
    batch.delete(doc(db, 'roleLinks', link.uid));
    if (clearSessionOwner) {
      batch.update(doc(db, 'studentSessions', link.entityId), {
        ownerUid: '',
        updatedAt: serverTimestamp(),
      });
    }
    queueAuditLog(batch, {
      action: 'ROLE_LINK_DELETED',
      category: 'apps',
      targetType: 'roleLink',
      targetId: link.entityId,
      summary: `Removed connected app binding for ${link.role} ${link.entityId}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `roleLinks/${link.uid}`);
  }
}

export async function syncEcosystemSnapshots(
  students: StudentRecord[],
  timetableSlots: TimetableSlotRecord[],
  roleLinks: RoleLinkRecord[]
): Promise<{ syncedStudents: number; syncedDivisions: number }> {
  const ownerUidByUsn = new Map<string, string>();
  for (const link of roleLinks) {
    if (link.role === 'student' && link.enabled) {
      ownerUidByUsn.set(link.entityId, link.uid);
    }
  }

  const existingSessionIds = new Set<string>();
  const sessionsSnap = await getDocs(collection(db, 'studentSessions'));
  for (const d of sessionsSnap.docs) {
    existingSessionIds.add(d.id);
  }

  const existingScheduleIds = new Set<string>();
  const schedulesSnap = await getDocs(collection(db, 'divisionSchedules'));
  for (const d of schedulesSnap.docs) {
    existingScheduleIds.add(d.id);
  }

  try {
    const batch = writeBatch(db);

    for (const s of students) {
      const sessionRef = doc(db, 'studentSessions', s.usn);
      const ownerUid = ownerUidByUsn.get(s.usn) ?? '';
      if (existingSessionIds.has(s.usn)) {
        batch.update(sessionRef, {
          name: s.name,
          division: s.division,
          ownerUid,
          isLoggedIn: s.isLoggedIn,
          deviceLabel: s.deviceLabel,
          breakCode: s.breakCode,
          breakCodeActive: s.breakCodeActive,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(sessionRef, {
          usn: s.usn,
          name: s.name,
          division: s.division,
          ownerUid,
          isLoggedIn: s.isLoggedIn,
          deviceLabel: s.deviceLabel,
          breakCode: s.breakCode,
          breakCodeActive: s.breakCodeActive,
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const periodTimeMap = await getPeriodTimeMap();

    for (const div of DIVISIONS) {
      const divSlots: DivisionScheduleSlotSummary[] = timetableSlots
        .filter((slot) => slot.division === div)
        .slice(0, 36)
        .map((slot) => ({
          slotId: slot.id,
          day: slot.day,
          period: slot.period,
          teacherId: slot.teacherId,
          teacherName: slot.teacherName,
          subject: slot.subject,
          room: slot.room ?? '',
          classTime: slot.customTime || periodTimeMap.get(slot.period) || '',
        }));

      const schedRef = doc(db, 'divisionSchedules', div);
      if (existingScheduleIds.has(div)) {
        batch.update(schedRef, {
          slots: divSlots,
          slotCount: divSlots.length,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(schedRef, {
          division: div,
          slots: divSlots,
          slotCount: divSlots.length,
          updatedAt: serverTimestamp(),
        });
      }
    }

    queueAuditLog(batch, {
      action: 'ECOSYSTEM_SYNCED',
      category: 'apps',
      targetType: 'connectedApp',
      targetId: 'ALL_CLIENTS',
      summary: `Synced ${students.length} student sessions and 6 division schedules for connected apps.`,
    });

    await batch.commit();
    return { syncedStudents: students.length, syncedDivisions: DIVISIONS.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'studentSessions');
  }
}

export async function ensureMissingEcosystemDocs(
  students: StudentRecord[],
  timetableSlots: TimetableSlotRecord[],
  studentSessions: StudentSessionRecord[],
  divisionSchedules: DivisionScheduleRecord[],
  roleLinks: RoleLinkRecord[]
): Promise<void> {
  const existingSessionIds = new Set(studentSessions.map((s) => s.usn));
  const existingScheduleIds = new Set(divisionSchedules.map((d) => d.division));

  const missingStudents = students.filter((s) => !existingSessionIds.has(s.usn));
  const missingDivisions = DIVISIONS.filter((div) => !existingScheduleIds.has(div));

  if (missingStudents.length === 0 && missingDivisions.length === 0) {
    return;
  }

  const ownerUidByUsn = new Map<string, string>();
  for (const link of roleLinks) {
    if (link.role === 'student' && link.enabled) {
      ownerUidByUsn.set(link.entityId, link.uid);
    }
  }

  try {
    let batch = writeBatch(db);
    let opCount = 0;

    const commitIfFull = async () => {
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    };

    for (const s of missingStudents) {
      batch.set(doc(db, 'studentSessions', s.usn), {
        usn: s.usn,
        name: s.name,
        division: s.division,
        ownerUid: ownerUidByUsn.get(s.usn) ?? '',
        isLoggedIn: s.isLoggedIn,
        deviceLabel: s.deviceLabel,
        breakCode: s.breakCode,
        breakCodeActive: s.breakCodeActive,
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      opCount += 1;
      await commitIfFull();
    }

    const periodTimeMap = await getPeriodTimeMap();

    for (const div of missingDivisions) {
      const divSlots: DivisionScheduleSlotSummary[] = timetableSlots
        .filter((slot) => slot.division === div)
        .slice(0, 36)
        .map((slot) => ({
          slotId: slot.id,
          day: slot.day,
          period: slot.period,
          teacherId: slot.teacherId,
          teacherName: slot.teacherName,
          subject: slot.subject,
          room: slot.room ?? '',
          classTime: slot.customTime || periodTimeMap.get(slot.period) || '',
        }));

      batch.set(doc(db, 'divisionSchedules', div), {
        division: div,
        slots: divSlots,
        slotCount: divSlots.length,
        updatedAt: serverTimestamp(),
      });
      opCount += 1;
      await commitIfFull();
    }

    if (opCount > 0) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'studentSessions');
  }
}

export async function createStudentRecord(input: {
  usn: string;
  name: string;
  division: DivisionId;
  password: string;
  deviceLabel?: string;
}): Promise<void> {
  const usn = normalizeIdentifier(input.usn);
  if (usn.length < 3 || usn.length > 32) {
    throw new Error('USN must be between 3 and 32 alphanumeric characters.');
  }
  const name = input.name.trim().slice(0, 120);
  if (name.length < 2) {
    throw new Error('Student name must be at least 2 characters.');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const ref = doc(db, 'students', usn);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      throw new Error(`Student with USN ${usn} already exists.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `students/${usn}`);
  }

  const { passwordHash, passwordSalt } = await hashCredentialPassword(input.password);
  const deviceLabel = (input.deviceLabel ?? 'Unassigned Terminal').trim().slice(0, 80);
  const breakCode = generateFourDigitBreakCode();

  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      usn,
      name,
      division: input.division,
      passwordHash,
      passwordSalt,
      passwordUpdatedAt: serverTimestamp(),
      isLoggedIn: false,
      deviceLabel,
      breakCode,
      breakCodeActive: false,
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'studentSessions', usn), {
      usn,
      name,
      division: input.division,
      ownerUid: '',
      isLoggedIn: false,
      deviceLabel,
      breakCode,
      breakCodeActive: false,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'STUDENT_CREATED',
      category: 'student',
      targetType: 'student',
      targetId: usn,
      summary: `Created student login ${usn} (${name}) in Division ${input.division}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `students/${usn}`);
  }
}

export async function updateStudentProfile(
  usn: string,
  input: { name: string; division: DivisionId; deviceLabel: string }
): Promise<void> {
  const name = input.name.trim().slice(0, 120);
  if (name.length < 2) {
    throw new Error('Student name must be at least 2 characters.');
  }
  const deviceLabel = input.deviceLabel.trim().slice(0, 80);

  try {
    const [sessionSnap, roleLinksSnap] = await Promise.all([
      getDoc(doc(db, 'studentSessions', usn)),
      getDocs(query(collection(db, 'roleLinks'), where('entityId', '==', usn))),
    ]);
    const studentLinks = roleLinksSnap.docs.filter(
      (d) => (d.data() as RoleLinkRecord).role === 'student'
    );
    const studentSnap = sessionSnap.exists() ? null : await getDoc(doc(db, 'students', usn));

    const batch = writeBatch(db);
    batch.update(doc(db, 'students', usn), {
      name,
      division: input.division,
      deviceLabel,
      updatedAt: serverTimestamp(),
    });
    if (sessionSnap.exists()) {
      batch.update(doc(db, 'studentSessions', usn), {
        name,
        division: input.division,
        deviceLabel,
        updatedAt: serverTimestamp(),
      });
    } else if (studentSnap?.exists()) {
      const sData = studentSnap.data() as StudentRecord;
      const activeLink = studentLinks.find((d) => (d.data() as RoleLinkRecord).enabled);
      batch.set(doc(db, 'studentSessions', usn), {
        usn,
        name,
        division: input.division,
        ownerUid: activeLink?.id ?? '',
        isLoggedIn: Boolean(sData.isLoggedIn),
        deviceLabel,
        breakCode: sData.breakCode || generateFourDigitBreakCode(),
        breakCodeActive: Boolean(sData.breakCodeActive),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const linkDoc of studentLinks) {
      const linkData = linkDoc.data() as RoleLinkRecord;
      if (linkData.division !== input.division) {
        batch.update(doc(db, 'roleLinks', linkDoc.id), {
          division: input.division,
          updatedAt: serverTimestamp(),
        });
      }
    }

    queueAuditLog(batch, {
      action: 'STUDENT_UPDATED',
      category: 'student',
      targetType: 'student',
      targetId: usn,
      summary: `Updated student ${usn} profile (${name}, Division ${input.division}).`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${usn}`);
  }
}

export async function resetStudentPassword(usn: string, newPassword: string): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  const { passwordHash, passwordSalt } = await hashCredentialPassword(newPassword);
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', usn), {
      passwordHash,
      passwordSalt,
      passwordUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'STUDENT_PASSWORD_RESET',
      category: 'student',
      targetType: 'student',
      targetId: usn,
      summary: `Reset login password for student account ${usn}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${usn}`);
  }
}

export async function updateStudentMonitorState(
  usn: string,
  patch: Partial<Pick<StudentRecord, 'isLoggedIn' | 'breakCode' | 'breakCodeActive' | 'deviceLabel'>>
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const changes: string[] = [];
  if (typeof patch.isLoggedIn === 'boolean') {
    payload.isLoggedIn = patch.isLoggedIn;
    payload.lastActiveAt = serverTimestamp();
    changes.push(patch.isLoggedIn ? 'session marked Logged In' : 'session marked Not Logged In');
  }
  if (typeof patch.breakCode === 'string') {
    payload.breakCode = patch.breakCode;
    changes.push('4-digit break code rotated');
  }
  if (typeof patch.breakCodeActive === 'boolean') {
    payload.breakCodeActive = patch.breakCodeActive;
    changes.push(patch.breakCodeActive ? 'individual break enabled' : 'individual break disabled');
  }
  if (typeof patch.deviceLabel === 'string') {
    payload.deviceLabel = patch.deviceLabel.slice(0, 80);
    changes.push('device label updated');
  }

  try {
    const sessionSnap = await getDoc(doc(db, 'studentSessions', usn));
    const studentSnap = sessionSnap.exists() ? null : await getDoc(doc(db, 'students', usn));
    const roleLinksSnap = sessionSnap.exists()
      ? null
      : await getDocs(query(collection(db, 'roleLinks'), where('entityId', '==', usn)));

    const batch = writeBatch(db);
    batch.update(doc(db, 'students', usn), payload);
    if (sessionSnap.exists()) {
      batch.update(doc(db, 'studentSessions', usn), payload);
    } else if (studentSnap?.exists()) {
      const sData = studentSnap.data() as StudentRecord;
      const activeLink = roleLinksSnap?.docs.find((d) => {
        const l = d.data() as RoleLinkRecord;
        return l.role === 'student' && l.enabled;
      });
      batch.set(doc(db, 'studentSessions', usn), {
        usn,
        name: sData.name,
        division: sData.division,
        ownerUid: activeLink?.id ?? '',
        isLoggedIn:
          typeof patch.isLoggedIn === 'boolean' ? patch.isLoggedIn : Boolean(sData.isLoggedIn),
        deviceLabel:
          typeof patch.deviceLabel === 'string'
            ? patch.deviceLabel.slice(0, 80)
            : sData.deviceLabel,
        breakCode:
          typeof patch.breakCode === 'string'
            ? patch.breakCode
            : sData.breakCode || generateFourDigitBreakCode(),
        breakCodeActive:
          typeof patch.breakCodeActive === 'boolean'
            ? patch.breakCodeActive
            : Boolean(sData.breakCodeActive),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    queueAuditLog(batch, {
      action: 'STUDENT_MONITOR_UPDATED',
      category: 'monitor',
      targetType: 'student',
      targetId: usn,
      summary: `Monitor update for ${usn}: ${changes.join(', ') || 'state synced'}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${usn}`);
  }
}

export async function regenerateDivisionStudentBreakCodes(
  studentsInDivision: StudentRecord[]
): Promise<void> {
  if (studentsInDivision.length === 0) return;
  const divisionLabel = studentsInDivision[0]?.division ?? 'DIV';
  try {
    const [sessionsSnap, roleLinksSnap] = await Promise.all([
      getDocs(collection(db, 'studentSessions')),
      getDocs(query(collection(db, 'roleLinks'), where('role', '==', 'student'))),
    ]);
    const existingSessionSet = new Set(sessionsSnap.docs.map((d) => d.id));
    const ownerUidByUsn = new Map<string, string>();
    for (const d of roleLinksSnap.docs) {
      const link = d.data() as RoleLinkRecord;
      if (link.enabled) {
        ownerUidByUsn.set(link.entityId, link.uid);
      }
    }

    const batch = writeBatch(db);
    for (const student of studentsInDivision) {
      const nextCode = generateFourDigitBreakCode();
      batch.update(doc(db, 'students', student.usn), {
        breakCode: nextCode,
        updatedAt: serverTimestamp(),
      });
      if (existingSessionSet.has(student.usn)) {
        batch.update(doc(db, 'studentSessions', student.usn), {
          breakCode: nextCode,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'studentSessions', student.usn), {
          usn: student.usn,
          name: student.name,
          division: student.division,
          ownerUid: ownerUidByUsn.get(student.usn) ?? '',
          isLoggedIn: student.isLoggedIn,
          deviceLabel: student.deviceLabel,
          breakCode: nextCode,
          breakCodeActive: student.breakCodeActive,
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    queueAuditLog(batch, {
      action: 'DIVISION_BREAK_CODES_ROTATED',
      category: 'monitor',
      targetType: 'division',
      targetId: divisionLabel,
      summary: `Rotated per-student 4-digit break codes for ${studentsInDivision.length} student(s) in Division ${divisionLabel}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
}

export async function deleteStudentRecord(usn: string): Promise<void> {
  try {
    const roleLinksSnap = await getDocs(
      query(collection(db, 'roleLinks'), where('entityId', '==', usn))
    );
    const batch = writeBatch(db);
    batch.delete(doc(db, 'students', usn));
    batch.delete(doc(db, 'studentSessions', usn));
    for (const linkDoc of roleLinksSnap.docs) {
      if ((linkDoc.data() as RoleLinkRecord).role === 'student') {
        batch.delete(doc(db, 'roleLinks', linkDoc.id));
      }
    }
    queueAuditLog(batch, {
      action: 'STUDENT_DELETED',
      category: 'student',
      targetType: 'student',
      targetId: usn,
      summary: `Deleted student account ${usn} and revoked login credentials.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `students/${usn}`);
  }
}

export async function createTeacherRecord(input: {
  teacherId: string;
  name: string;
  department: string;
  password: string;
}): Promise<void> {
  const teacherId = normalizeIdentifier(input.teacherId);
  if (teacherId.length < 2 || teacherId.length > 32) {
    throw new Error('Teacher ID must be between 2 and 32 alphanumeric characters.');
  }
  const name = input.name.trim().slice(0, 120);
  const department = input.department.trim().slice(0, 80);
  if (name.length < 2 || department.length < 2) {
    throw new Error('Teacher name and department must be at least 2 characters.');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const ref = doc(db, 'teachers', teacherId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      throw new Error(`Teacher with ID ${teacherId} already exists.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `teachers/${teacherId}`);
  }

  const { passwordHash, passwordSalt } = await hashCredentialPassword(input.password);
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      teacherId,
      name,
      department,
      passwordHash,
      passwordSalt,
      passwordUpdatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'TEACHER_CREATED',
      category: 'teacher',
      targetType: 'teacher',
      targetId: teacherId,
      summary: `Created teacher login ${teacherId} (${name}, ${department}).`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `teachers/${teacherId}`);
  }
}

export async function updateTeacherProfile(
  teacherId: string,
  input: { name: string; department: string },
  linkedSlots: TimetableSlotRecord[]
): Promise<void> {
  const name = input.name.trim().slice(0, 120);
  const department = input.department.trim().slice(0, 80);
  if (name.length < 2 || department.length < 2) {
    throw new Error('Teacher name and department must be at least 2 characters.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teachers', teacherId), {
      name,
      department,
      updatedAt: serverTimestamp(),
    });
    for (const slot of linkedSlots) {
      batch.update(doc(db, 'timetableSlots', slot.id), {
        teacherName: name,
        updatedAt: serverTimestamp(),
      });
    }
    queueAuditLog(batch, {
      action: 'TEACHER_UPDATED',
      category: 'teacher',
      targetType: 'teacher',
      targetId: teacherId,
      summary: `Updated teacher ${teacherId} (${name}, ${department})${
        linkedSlots.length > 0 ? ` and synced ${linkedSlots.length} timetable slot(s)` : ''
      }.`,
    });
    await batch.commit();

    const affectedDivisions = Array.from(new Set(linkedSlots.map((s) => s.division)));
    await Promise.all(affectedDivisions.map((div) => syncDivisionScheduleDoc(div)));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `teachers/${teacherId}`);
  }
}

export async function resetTeacherPassword(teacherId: string, newPassword: string): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  const { passwordHash, passwordSalt } = await hashCredentialPassword(newPassword);
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teachers', teacherId), {
      passwordHash,
      passwordSalt,
      passwordUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'TEACHER_PASSWORD_RESET',
      category: 'teacher',
      targetType: 'teacher',
      targetId: teacherId,
      summary: `Reset login password for teacher account ${teacherId}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `teachers/${teacherId}`);
  }
}

export async function deleteTeacherRecord(
  teacherId: string,
  linkedSlotIds: string[]
): Promise<void> {
  try {
    const roleLinksSnap = await getDocs(
      query(collection(db, 'roleLinks'), where('entityId', '==', teacherId))
    );
    const affectedDivisions = Array.from(
      new Set(
        linkedSlotIds
          .map((id) => id.split('_')[2])
          .filter((d): d is DivisionId => DIVISIONS.includes(d as DivisionId))
      )
    );

    const batch = writeBatch(db);
    for (const slotId of linkedSlotIds) {
      batch.delete(doc(db, 'timetableSlots', slotId));
    }
    for (const linkDoc of roleLinksSnap.docs) {
      if ((linkDoc.data() as RoleLinkRecord).role === 'teacher') {
        batch.delete(doc(db, 'roleLinks', linkDoc.id));
      }
    }
    batch.delete(doc(db, 'teachers', teacherId));
    queueAuditLog(batch, {
      action: 'TEACHER_DELETED',
      category: 'teacher',
      targetType: 'teacher',
      targetId: teacherId,
      summary: `Deleted teacher ${teacherId}${
        linkedSlotIds.length > 0
          ? ` and cleared ${linkedSlotIds.length} assigned timetable slot(s)`
          : ''
      }.`,
    });
    await batch.commit();

    await Promise.all(affectedDivisions.map((div) => syncDivisionScheduleDoc(div)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `teachers/${teacherId}`);
  }
}

export async function updateDivisionClassMode(
  division: DivisionId,
  classModeEnabled: boolean,
  activeTeacherId: string,
  activeSubject: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'divisions', division), {
      classModeEnabled,
      activeTeacherId: activeTeacherId.trim().slice(0, 32),
      activeSubject: activeSubject.trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'DIVISION_CLASS_MODE_CHANGED',
      category: 'division',
      targetType: 'division',
      targetId: division,
      summary: `Set Division ${division} Class Mode to ${classModeEnabled ? 'Active' : 'Standby'}.`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `divisions/${division}`);
  }
}

export async function updateDivisionBreakCode(
  division: DivisionId,
  allStudentsBreakCode: string,
  allStudentsBreakActive: boolean
): Promise<void> {
  if (!/^[0-9]{4}$/.test(allStudentsBreakCode)) {
    throw new Error('Break code must be exactly 4 digits.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'divisions', division), {
      allStudentsBreakCode,
      allStudentsBreakActive,
      updatedAt: serverTimestamp(),
    });
    queueAuditLog(batch, {
      action: 'DIVISION_BREAK_CODE_UPDATED',
      category: 'division',
      targetType: 'division',
      targetId: division,
      summary: `Updated Division ${division} All-Students break code (${
        allStudentsBreakActive ? 'Break Active' : 'Standby'
      }).`,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `divisions/${division}`);
  }
}

export async function ensurePeriodSchedulesInitialized(
  existingPeriods: PeriodScheduleRecord[]
): Promise<void> {
  const existingSet = new Set(existingPeriods.map((p) => p.code));
  const missing = PERIODS.filter((p) => !existingSet.has(p.code));
  if (missing.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const p of missing) {
      batch.set(doc(db, 'periodSchedules', p.code), {
        code: p.code,
        label: p.label,
        startTime: p.startTime,
        endTime: p.endTime,
        time: p.time,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Ignore if periodSchedules rules are not yet deployed on this Firebase project
  }
}

export async function savePeriodSchedules(
  periods: { code: PeriodCode; label: string; startTime: string; endTime: string }[]
): Promise<void> {
  const normalized: PeriodConfig[] = periods.map((p) => {
    const startTime = p.startTime.trim();
    const endTime = p.endTime.trim();
    if (!isValidTime24(startTime) || !isValidTime24(endTime)) {
      throw new Error(`${p.code} must have valid start and end times.`);
    }
    if (time24ToMinutes(startTime) >= time24ToMinutes(endTime)) {
      throw new Error(`${p.code} start time must be earlier than end time.`);
    }
    return {
      code: p.code,
      label: p.label.trim().slice(0, 40) || p.code,
      startTime,
      endTime,
      time: formatTimeRange12h(startTime, endTime),
    };
  });

  saveLocalPeriodSchedules(normalized);
  emitClassTimesUpdated();

  const periodTimeMap = new Map<PeriodCode, string>(normalized.map((p) => [p.code, p.time]));

  try {
    const existingSnap = await getDocs(collection(db, 'periodSchedules'));
    const existingSet = new Set(existingSnap.docs.map((d) => d.id));
    const batch = writeBatch(db);

    for (const p of normalized) {
      const ref = doc(db, 'periodSchedules', p.code);
      if (existingSet.has(p.code)) {
        batch.update(ref, {
          label: p.label,
          startTime: p.startTime,
          endTime: p.endTime,
          time: p.time,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          code: p.code,
          label: p.label,
          startTime: p.startTime,
          endTime: p.endTime,
          time: p.time,
          updatedAt: serverTimestamp(),
        });
      }
    }

    queueAuditLog(batch, {
      action: 'TIMETABLE_TIMES_UPDATED',
      category: 'timetable',
      targetType: 'periodSchedule',
      targetId: 'P1_P6',
      summary: `Updated class schedule timings (${normalized.map((p) => `${p.code}: ${p.time}`).join('; ')}).`,
    });
    await batch.commit();
  } catch {
    // Saved locally even if periodSchedules collection rules have not been deployed yet
  }

  try {
    await Promise.all(DIVISIONS.map((div) => syncDivisionScheduleDoc(div, periodTimeMap)));
  } catch {
    // Non-fatal if divisionSchedules sync fails
  }
}

export async function saveTimetableSlot(
  input: {
    day: DayCode;
    period: PeriodCode;
    division: DivisionId;
    teacherId: string;
    teacherName: string;
    subject: string;
    room: string;
    customStartTime?: string;
    customEndTime?: string;
  },
  previousSlotId?: string | null
): Promise<void> {
  const slotId = `${input.day}_${input.period}_${input.division}`;
  const subject = input.subject.trim().slice(0, 120);
  const room = input.room.trim().slice(0, 40);
  const teacherName = input.teacherName.trim().slice(0, 120);
  if (subject.length < 2) {
    throw new Error('Subject name must be at least 2 characters.');
  }

  const hasCustomTime = Boolean(input.customStartTime && input.customEndTime);
  let customStartTime: string | undefined;
  let customEndTime: string | undefined;
  let customTime: string | undefined;

  if (hasCustomTime) {
    const sTime = input.customStartTime!.trim();
    const eTime = input.customEndTime!.trim();
    if (!isValidTime24(sTime) || !isValidTime24(eTime)) {
      throw new Error('Custom class time must have valid start and end times.');
    }
    if (time24ToMinutes(sTime) >= time24ToMinutes(eTime)) {
      throw new Error('Class start time must be earlier than end time.');
    }
    customStartTime = sTime;
    customEndTime = eTime;
    customTime = formatTimeRange12h(sTime, eTime);
  }

  const customTimesMap = loadLocalSlotCustomTimes();
  if (previousSlotId && previousSlotId !== slotId) {
    delete customTimesMap[previousSlotId];
  }
  if (customStartTime && customEndTime && customTime) {
    customTimesMap[slotId] = {
      startTime: customStartTime,
      endTime: customEndTime,
      time: customTime,
    };
  } else {
    delete customTimesMap[slotId];
  }
  saveLocalSlotCustomTimes(customTimesMap);
  emitClassTimesUpdated();

  try {
    const batch = writeBatch(db);
    if (previousSlotId && previousSlotId === slotId) {
      batch.update(doc(db, 'timetableSlots', slotId), {
        teacherId: input.teacherId,
        teacherName,
        subject,
        room,
        updatedAt: serverTimestamp(),
      });
      queueAuditLog(batch, {
        action: 'TIMETABLE_SLOT_UPDATED',
        category: 'timetable',
        targetType: 'timetableSlot',
        targetId: slotId,
        summary: `Updated timetable ${slotId}: ${teacherName} (${input.teacherId}) — ${subject}${
          customTime ? ` (${customTime})` : ''
        }.`,
      });
    } else if (previousSlotId && previousSlotId !== slotId) {
      batch.delete(doc(db, 'timetableSlots', previousSlotId));
      batch.set(doc(db, 'timetableSlots', slotId), {
        day: input.day,
        period: input.period,
        division: input.division,
        teacherId: input.teacherId,
        teacherName,
        subject,
        room,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      queueAuditLog(batch, {
        action: 'TIMETABLE_SLOT_UPDATED',
        category: 'timetable',
        targetType: 'timetableSlot',
        targetId: slotId,
        summary: `Reassigned timetable from ${previousSlotId} to ${slotId}: ${teacherName} — ${subject}${
          customTime ? ` (${customTime})` : ''
        }.`,
      });
    } else {
      batch.set(doc(db, 'timetableSlots', slotId), {
        day: input.day,
        period: input.period,
        division: input.division,
        teacherId: input.teacherId,
        teacherName,
        subject,
        room,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      queueAuditLog(batch, {
        action: 'TIMETABLE_SLOT_CREATED',
        category: 'timetable',
        targetType: 'timetableSlot',
        targetId: slotId,
        summary: `Assigned ${teacherName} (${input.teacherId}) to Division ${input.division} (${input.day} ${input.period}) — ${subject}${
          customTime ? ` (${customTime})` : ''
        }.`,
      });
    }
    await batch.commit();

    const prevDiv = previousSlotId?.split('_')[2];
    const divisionsToSync = new Set<DivisionId>([input.division]);
    if (prevDiv && DIVISIONS.includes(prevDiv as DivisionId)) {
      divisionsToSync.add(prevDiv as DivisionId);
    }
    await Promise.all(Array.from(divisionsToSync).map((div) => syncDivisionScheduleDoc(div)));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `timetableSlots/${slotId}`);
  }
}

export async function deleteTimetableSlot(slotId: string): Promise<void> {
  const customTimesMap = loadLocalSlotCustomTimes();
  if (customTimesMap[slotId]) {
    delete customTimesMap[slotId];
    saveLocalSlotCustomTimes(customTimesMap);
    emitClassTimesUpdated();
  }

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'timetableSlots', slotId));
    queueAuditLog(batch, {
      action: 'TIMETABLE_SLOT_DELETED',
      category: 'timetable',
      targetType: 'timetableSlot',
      targetId: slotId,
      summary: `Removed master timetable assignment ${slotId}.`,
    });
    await batch.commit();

    const div = slotId.split('_')[2];
    if (div && DIVISIONS.includes(div as DivisionId)) {
      await syncDivisionScheduleDoc(div as DivisionId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `timetableSlots/${slotId}`);
  }
}

export function getDivisionsCollectionRef() {
  return collection(db, 'divisions');
}
