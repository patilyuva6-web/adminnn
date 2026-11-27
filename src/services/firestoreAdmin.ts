import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DIVISIONS,
  type AuditAction,
  type AuditCategory,
  type AuditTargetType,
  type DayCode,
  type DivisionId,
  type DivisionStateRecord,
  type PeriodCode,
  type StudentRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import {
  generateFourDigitBreakCode,
  hashCredentialPassword,
  normalizeIdentifier,
} from '../utils/crypto';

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
      breakCode: generateFourDigitBreakCode(),
      breakCodeActive: false,
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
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
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', usn), {
      name,
      division: input.division,
      deviceLabel,
      updatedAt: serverTimestamp(),
    });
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
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', usn), payload);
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
    const batch = writeBatch(db);
    for (const student of studentsInDivision) {
      batch.update(doc(db, 'students', student.usn), {
        breakCode: generateFourDigitBreakCode(),
        updatedAt: serverTimestamp(),
      });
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
    const batch = writeBatch(db);
    batch.delete(doc(db, 'students', usn));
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
    const batch = writeBatch(db);
    for (const slotId of linkedSlotIds) {
      batch.delete(doc(db, 'timetableSlots', slotId));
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

export async function saveTimetableSlot(
  input: {
    day: DayCode;
    period: PeriodCode;
    division: DivisionId;
    teacherId: string;
    teacherName: string;
    subject: string;
    room: string;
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
        summary: `Updated timetable ${slotId}: ${teacherName} (${input.teacherId}) — ${subject}.`,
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
        summary: `Reassigned timetable from ${previousSlotId} to ${slotId}: ${teacherName} — ${subject}.`,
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
        summary: `Assigned ${teacherName} (${input.teacherId}) to Division ${input.division} (${input.day} ${input.period}) — ${subject}.`,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `timetableSlots/${slotId}`);
  }
}

export async function deleteTimetableSlot(slotId: string): Promise<void> {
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
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `timetableSlots/${slotId}`);
  }
}

export function getDivisionsCollectionRef() {
  return collection(db, 'divisions');
}
