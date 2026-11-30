import {
  createStudentRecord,
  createTeacherRecord,
  deleteStudentRecord,
  deleteTeacherRecord,
  deleteTimetableSlot,
  regenerateDivisionStudentBreakCodes,
  resetStudentPassword,
  resetTeacherPassword,
  saveTimetableSlot,
  updateDivisionBreakCode,
  updateDivisionClassMode,
  updateStudentMonitorState,
  updateStudentProfile,
  updateTeacherProfile,
} from './firestoreAdmin';
import {
  DAYS,
  DIVISIONS,
  PERIODS,
  type AdminModule,
  type DayCode,
  type DivisionId,
  type DivisionStateRecord,
  type PeriodCode,
  type StudentRecord,
  type TeacherRecord,
  type TimetableSlotRecord,
} from '../types/focusguard';
import {
  generateFourDigitBreakCode,
  generateStrongPassword,
  normalizeIdentifier,
} from '../utils/crypto';
import { checkSlotClashes } from '../utils/timetableClash';

export interface AssistantFunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface ExecutedActionReceipt {
  id: string;
  toolName: string;
  status: 'success' | 'error' | 'pending_confirm';
  title: string;
  detail: string;
  credentialLabel?: string;
  credentialSecret?: string;
}

export interface PendingDeletionRequest {
  id: string;
  kind: 'delete_student' | 'delete_teacher';
  targetId: string;
  displayName: string;
  detail: string;
  linkedSlotIds?: string[];
  resolved?: 'confirmed' | 'cancelled';
}

export interface ChatbotExecutionContext {
  students: StudentRecord[];
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  divisions: DivisionStateRecord[];
  onNavigate: (module: AdminModule) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export interface ExecutionBatchResult {
  functionResponses: Array<{
    id?: string;
    name: string;
    response: Record<string, unknown>;
  }>;
  receipts: ExecutedActionReceipt[];
  pendingDeletions: PendingDeletionRequest[];
  updatedStudents: StudentRecord[];
  updatedTeachers: TeacherRecord[];
  updatedSlots: TimetableSlotRecord[];
  updatedDivisions: DivisionStateRecord[];
}

function isValidDivision(val: unknown): val is DivisionId {
  return typeof val === 'string' && DIVISIONS.includes(val.trim().toUpperCase() as DivisionId);
}

function normalizeDivision(val: unknown): DivisionId | null {
  if (typeof val !== 'string') return null;
  const cleaned = val.trim().toUpperCase().replace(/^DIV(ISION)?\s*/i, '');
  return DIVISIONS.includes(cleaned as DivisionId) ? (cleaned as DivisionId) : null;
}

function normalizeDay(val: unknown): DayCode | null {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase().slice(0, 3);
  return DAYS.some((d) => d.code === upper) ? (upper as DayCode) : null;
}

function normalizePeriod(val: unknown): PeriodCode | null {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase();
  return PERIODS.some((p) => p.code === upper) ? (upper as PeriodCode) : null;
}

function findStudent(students: StudentRecord[], query: string): {
  student?: StudentRecord;
  error?: string;
} {
  const normalized = normalizeIdentifier(query);
  const byUsn = students.find((s) => s.usn === normalized);
  if (byUsn) return { student: byUsn };

  const qLower = query.trim().toLowerCase();
  const byName = students.filter((s) => s.name.toLowerCase() === qLower);
  if (byName.length === 1) return { student: byName[0] };
  if (byName.length > 1) {
    return {
      error: `Multiple students match "${query}": ${byName.map((s) => `${s.usn} (${s.division})`).join(', ')}. Specify the exact USN.`,
    };
  }

  const partial = students.filter((s) => s.name.toLowerCase().includes(qLower));
  if (partial.length === 1) return { student: partial[0] };
  if (partial.length > 1) {
    return {
      error: `Multiple students match "${query}": ${partial.map((s) => `${s.name} [${s.usn}]`).join(', ')}. Specify the exact USN.`,
    };
  }

  return { error: `No student found matching "${query}".` };
}

function findTeacher(teachers: TeacherRecord[], query: string): {
  teacher?: TeacherRecord;
  error?: string;
} {
  const normalized = normalizeIdentifier(query);
  const byId = teachers.find((t) => t.teacherId === normalized);
  if (byId) return { teacher: byId };

  const qLower = query.trim().toLowerCase();
  const byName = teachers.filter((t) => t.name.toLowerCase() === qLower);
  if (byName.length === 1) return { teacher: byName[0] };
  if (byName.length > 1) {
    return {
      error: `Multiple teachers match "${query}": ${byName.map((t) => `${t.teacherId} (${t.name})`).join(', ')}. Specify the Teacher ID.`,
    };
  }

  const partial = teachers.filter((t) => t.name.toLowerCase().includes(qLower));
  if (partial.length === 1) return { teacher: partial[0] };
  if (partial.length > 1) {
    return {
      error: `Multiple teachers match "${query}": ${partial.map((t) => `${t.name} [${t.teacherId}]`).join(', ')}. Specify the Teacher ID.`,
    };
  }

  return { error: `No teacher found matching "${query}".` };
}

function getExecutionPriority(name: string): number {
  switch (name) {
    case 'create_teacher':
      return 1;
    case 'create_student':
      return 2;
    case 'edit_teacher':
    case 'edit_student':
      return 3;
    case 'remove_class_slot':
      return 4;
    case 'schedule_class':
      return 5;
    case 'update_division_monitor':
      return 6;
    case 'delete_student':
    case 'delete_teacher':
      return 7;
    case 'navigate_view':
      return 8;
    default:
      return 9;
  }
}

export async function executeAssistantCalls(
  calls: AssistantFunctionCall[],
  ctx: ChatbotExecutionContext
): Promise<ExecutionBatchResult> {
  // Mutable working state so sequential calls in the same batch see newly created/edited records
  let workingStudents = [...ctx.students];
  let workingTeachers = [...ctx.teachers];
  let workingSlots = [...ctx.timetableSlots];
  let workingDivisions = [...ctx.divisions];

  const indexed = calls.map((call, idx) => ({ call, idx }));
  indexed.sort((a, b) => getExecutionPriority(a.call.name) - getExecutionPriority(b.call.name));

  const responsesByIndex: Array<{
    id?: string;
    name: string;
    response: Record<string, unknown>;
  }> = new Array(calls.length);
  const receipts: ExecutedActionReceipt[] = [];
  const pendingDeletions: PendingDeletionRequest[] = [];

  for (const { call, idx } of indexed) {
    const args = call.args ?? {};
    const receiptId = `${call.name}_${Date.now()}_${idx}`;

    try {
      if (call.name === 'create_student') {
        const rawUsn = String(args.usn ?? '');
        const usn = normalizeIdentifier(rawUsn);
        const name = String(args.name ?? '').trim();
        const division = normalizeDivision(args.division);
        if (!usn || usn.length < 3) {
          throw new Error('Student USN must be at least 3 alphanumeric characters.');
        }
        if (name.length < 2) {
          throw new Error('Student full name must be at least 2 characters.');
        }
        if (!division) {
          throw new Error('Division must be A, B, C, D, E, or F.');
        }
        if (workingStudents.some((s) => s.usn === usn)) {
          throw new Error(`Student ${usn} already exists.`);
        }
        if (workingTeachers.some((t) => t.teacherId === usn)) {
          throw new Error(
            `Identifier ${usn} is already registered as a Teacher ID. Student USNs and Teacher IDs must be distinct.`
          );
        }

        const deviceLabel =
          typeof args.deviceLabel === 'string' && args.deviceLabel.trim()
            ? args.deviceLabel.trim().slice(0, 80)
            : 'Campus Workstation';
        const rawPassword = typeof args.password === 'string' ? args.password.trim() : '';
        if (rawPassword && rawPassword.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }
        const password = rawPassword || generateStrongPassword(10);

        await createStudentRecord({
          usn,
          name,
          division,
          password,
          deviceLabel,
        });

        workingStudents.push({
          id: usn,
          usn,
          name,
          division,
          passwordHash: '',
          passwordSalt: '',
          passwordUpdatedAt: null,
          isLoggedIn: false,
          deviceLabel,
          breakCode: '0000',
          breakCodeActive: false,
          lastActiveAt: null,
          createdAt: null,
          updatedAt: null,
        });

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Created Student ${usn}`,
          detail: `${name} · Division ${division} · ${deviceLabel}`,
          credentialLabel: `${usn} Password`,
          credentialSecret: password,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'STUDENT_CREATED',
            usn,
            name,
            division,
            deviceLabel,
            initialPassword: password,
          },
        };
      } else if (call.name === 'edit_student') {
        const lookup = findStudent(workingStudents, String(args.usn ?? ''));
        if (!lookup.student) {
          throw new Error(lookup.error ?? 'Student not found.');
        }
        const target = lookup.student;
        const updates: string[] = [];

        const nextName =
          typeof args.name === 'string' && args.name.trim() ? args.name.trim() : target.name;
        const nextDivision =
          args.division !== undefined ? normalizeDivision(args.division) : target.division;
        if (!nextDivision) {
          throw new Error('Division must be A, B, C, D, E, or F.');
        }
        const nextDevice =
          typeof args.deviceLabel === 'string'
            ? args.deviceLabel.trim().slice(0, 80)
            : target.deviceLabel;

        const profileChanged =
          nextName !== target.name ||
          nextDivision !== target.division ||
          nextDevice !== target.deviceLabel;

        if (profileChanged) {
          await updateStudentProfile(target.usn, {
            name: nextName,
            division: nextDivision,
            deviceLabel: nextDevice,
          });
          updates.push(`profile (${nextName}, Div ${nextDivision})`);
        }

        const monitorPatch: Partial<
          Pick<StudentRecord, 'isLoggedIn' | 'breakCode' | 'breakCodeActive'>
        > = {};
        if (typeof args.isLoggedIn === 'boolean' && args.isLoggedIn !== target.isLoggedIn) {
          monitorPatch.isLoggedIn = args.isLoggedIn;
          updates.push(args.isLoggedIn ? 'marked Logged In' : 'marked Logged Out');
        }
        if (
          typeof args.breakCodeActive === 'boolean' &&
          args.breakCodeActive !== target.breakCodeActive
        ) {
          monitorPatch.breakCodeActive = args.breakCodeActive;
          updates.push(args.breakCodeActive ? 'break code enabled' : 'break code disabled');
        }
        if (args.regenerateBreakCode === true) {
          const nextCode = generateFourDigitBreakCode();
          monitorPatch.breakCode = nextCode;
          updates.push(`break code rotated (${nextCode})`);
        } else if (typeof args.breakCode === 'string' && /^[0-9]{4}$/.test(args.breakCode.trim())) {
          monitorPatch.breakCode = args.breakCode.trim();
          updates.push(`break code set (${monitorPatch.breakCode})`);
        }

        if (Object.keys(monitorPatch).length > 0) {
          await updateStudentMonitorState(target.usn, monitorPatch);
        }

        let resetPw: string | undefined;
        if (typeof args.newPassword === 'string' && args.newPassword.trim()) {
          resetPw = args.newPassword.trim();
          await resetStudentPassword(target.usn, resetPw);
          updates.push('password reset');
        }

        if (updates.length === 0) {
          updates.push('no fields changed (already up to date)');
        }

        workingStudents = workingStudents.map((s) =>
          s.usn === target.usn
            ? {
                ...s,
                name: nextName,
                division: nextDivision,
                deviceLabel: nextDevice,
                isLoggedIn: monitorPatch.isLoggedIn ?? s.isLoggedIn,
                breakCode: monitorPatch.breakCode ?? s.breakCode,
                breakCodeActive: monitorPatch.breakCodeActive ?? s.breakCodeActive,
              }
            : s
        );

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Updated Student ${target.usn}`,
          detail: updates.join(' · '),
          credentialLabel: resetPw ? `${target.usn} New Password` : undefined,
          credentialSecret: resetPw,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'STUDENT_UPDATED',
            usn: target.usn,
            name: nextName,
            division: nextDivision,
            updates,
            ...(resetPw ? { newPassword: resetPw } : {}),
          },
        };
      } else if (call.name === 'delete_student') {
        const lookup = findStudent(workingStudents, String(args.usn ?? ''));
        if (!lookup.student) {
          throw new Error(lookup.error ?? 'Student not found.');
        }
        const target = lookup.student;
        const pending: PendingDeletionRequest = {
          id: receiptId,
          kind: 'delete_student',
          targetId: target.usn,
          displayName: `${target.name} (${target.usn})`,
          detail: `Division ${target.division} · Permanently revokes student credentials & session.`,
        };
        pendingDeletions.push(pending);
        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'pending_confirm',
          title: `Confirm Student Deletion — ${target.usn}`,
          detail: `${target.name} (Division ${target.division})`,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: false,
            status: 'awaiting_admin_confirmation',
            usn: target.usn,
            message:
              'Confirmation button displayed to administrator. Student will be deleted once confirmed.',
          },
        };
      } else if (call.name === 'create_teacher') {
        const teacherId = normalizeIdentifier(String(args.teacherId ?? ''));
        const name = String(args.name ?? '').trim();
        const department = String(args.department ?? '').trim();
        if (!teacherId || teacherId.length < 2) {
          throw new Error('Teacher ID must be at least 2 alphanumeric characters.');
        }
        if (name.length < 2 || department.length < 2) {
          throw new Error('Teacher name and department must be at least 2 characters.');
        }
        if (workingTeachers.some((t) => t.teacherId === teacherId)) {
          throw new Error(`Teacher ${teacherId} already exists.`);
        }
        if (workingStudents.some((s) => s.usn === teacherId)) {
          throw new Error(
            `Identifier ${teacherId} is already registered as a Student USN. Teacher IDs and Student USNs must be distinct.`
          );
        }

        const rawPassword = typeof args.password === 'string' ? args.password.trim() : '';
        if (rawPassword && rawPassword.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }
        const password = rawPassword || generateStrongPassword(10);

        await createTeacherRecord({
          teacherId,
          name,
          department,
          password,
        });

        workingTeachers.push({
          id: teacherId,
          teacherId,
          name,
          department,
          passwordHash: '',
          passwordSalt: '',
          passwordUpdatedAt: null,
          createdAt: null,
          updatedAt: null,
        });

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Created Teacher ${teacherId}`,
          detail: `${name} · ${department}`,
          credentialLabel: `${teacherId} Password`,
          credentialSecret: password,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'TEACHER_CREATED',
            teacherId,
            name,
            department,
            initialPassword: password,
          },
        };
      } else if (call.name === 'edit_teacher') {
        const lookup = findTeacher(workingTeachers, String(args.teacherId ?? ''));
        if (!lookup.teacher) {
          throw new Error(lookup.error ?? 'Teacher not found.');
        }
        const target = lookup.teacher;
        const nextName =
          typeof args.name === 'string' && args.name.trim() ? args.name.trim() : target.name;
        const nextDept =
          typeof args.department === 'string' && args.department.trim()
            ? args.department.trim()
            : target.department;

        const updates: string[] = [];
        const linkedSlots = workingSlots.filter((s) => s.teacherId === target.teacherId);
        if (nextName !== target.name || nextDept !== target.department) {
          await updateTeacherProfile(
            target.teacherId,
            { name: nextName, department: nextDept },
            linkedSlots
          );
          updates.push(`${nextName} · ${nextDept}`);
          if (linkedSlots.length > 0) {
            updates.push(`synced ${linkedSlots.length} slot(s)`);
          }
          workingTeachers = workingTeachers.map((t) =>
            t.teacherId === target.teacherId ? { ...t, name: nextName, department: nextDept } : t
          );
          workingSlots = workingSlots.map((s) =>
            s.teacherId === target.teacherId ? { ...s, teacherName: nextName } : s
          );
        }

        let resetPw: string | undefined;
        if (typeof args.newPassword === 'string' && args.newPassword.trim()) {
          resetPw = args.newPassword.trim();
          await resetTeacherPassword(target.teacherId, resetPw);
          updates.push('password reset');
        }

        if (updates.length === 0) {
          updates.push('no fields changed');
        }

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Updated Teacher ${target.teacherId}`,
          detail: updates.join(' · '),
          credentialLabel: resetPw ? `${target.teacherId} New Password` : undefined,
          credentialSecret: resetPw,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'TEACHER_UPDATED',
            teacherId: target.teacherId,
            name: nextName,
            department: nextDept,
            updates,
            ...(resetPw ? { newPassword: resetPw } : {}),
          },
        };
      } else if (call.name === 'delete_teacher') {
        const lookup = findTeacher(workingTeachers, String(args.teacherId ?? ''));
        if (!lookup.teacher) {
          throw new Error(lookup.error ?? 'Teacher not found.');
        }
        const target = lookup.teacher;
        const linkedSlotIds = workingSlots
          .filter((s) => s.teacherId === target.teacherId)
          .map((s) => s.id);
        const pending: PendingDeletionRequest = {
          id: receiptId,
          kind: 'delete_teacher',
          targetId: target.teacherId,
          displayName: `${target.name} (${target.teacherId})`,
          detail:
            linkedSlotIds.length > 0
              ? `${target.department} · Clears ${linkedSlotIds.length} assigned timetable slot(s).`
              : `${target.department} · Permanently removes faculty login.`,
          linkedSlotIds,
        };
        pendingDeletions.push(pending);
        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'pending_confirm',
          title: `Confirm Teacher Deletion — ${target.teacherId}`,
          detail: `${target.name} (${target.department})`,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: false,
            status: 'awaiting_admin_confirmation',
            teacherId: target.teacherId,
            linkedSlotCount: linkedSlotIds.length,
            message:
              'Confirmation button displayed to administrator. Teacher will be deleted once confirmed.',
          },
        };
      } else if (call.name === 'schedule_class') {
        const day = normalizeDay(args.day);
        const period = normalizePeriod(args.period);
        const division = normalizeDivision(args.division);
        const subject = String(args.subject ?? '').trim();
        const room = typeof args.room === 'string' ? args.room.trim() : '';

        if (!day || !period || !division) {
          throw new Error('Valid day (MON-SAT), period (P1-P6), and division (A-F) are required.');
        }
        if (subject.length < 2) {
          throw new Error('Subject name must be at least 2 characters.');
        }

        const teacherLookup = findTeacher(workingTeachers, String(args.teacherId ?? ''));
        if (!teacherLookup.teacher) {
          throw new Error(teacherLookup.error ?? 'Registered teacher not found.');
        }
        const teacher = teacherLookup.teacher;

        const targetSlotId = `${day}_${period}_${division}`;
        const existingAtTarget = workingSlots.find((s) => s.id === targetSlotId);
        const explicitPrev =
          typeof args.previousSlotId === 'string' && args.previousSlotId.trim()
            ? args.previousSlotId.trim().toUpperCase()
            : null;
        const replaceExisting = args.replaceExisting === true;

        let effectiveEditingId: string | null = explicitPrev;
        if (!effectiveEditingId && existingAtTarget && replaceExisting) {
          effectiveEditingId = targetSlotId;
        }

        const clash = checkSlotClashes(
          workingSlots,
          { day, period, division, teacherId: teacher.teacherId },
          effectiveEditingId
        );

        if (clash.teacherClash) {
          throw new Error(
            `Teacher clash: ${teacher.name} (${teacher.teacherId}) is already teaching ${clash.teacherClash.subject} in Division ${clash.teacherClash.division} on ${day} ${period}.`
          );
        }

        if (clash.divisionClash) {
          if (existingAtTarget && !replaceExisting) {
            throw new Error(
              `Division ${division} already has ${existingAtTarget.subject} (${existingAtTarget.teacherName}) scheduled on ${day} ${period}. Confirm if you want to replace it.`
            );
          }
          if (explicitPrev && explicitPrev !== targetSlotId) {
            throw new Error(
              `Cannot move ${explicitPrev} to ${targetSlotId} because Division ${division} already has ${clash.divisionClash.subject} (${clash.divisionClash.teacherName}) scheduled on ${day} ${period}. Remove or replace that slot directly.`
            );
          }
        }

        await saveTimetableSlot(
          {
            day,
            period,
            division,
            teacherId: teacher.teacherId,
            teacherName: teacher.name,
            subject,
            room,
          },
          effectiveEditingId
        );

        if (effectiveEditingId && effectiveEditingId !== targetSlotId) {
          workingSlots = workingSlots.filter((s) => s.id !== effectiveEditingId);
        }
        workingSlots = workingSlots.filter((s) => s.id !== targetSlotId);
        workingSlots.push({
          id: targetSlotId,
          day,
          period,
          division,
          teacherId: teacher.teacherId,
          teacherName: teacher.name,
          subject,
          room,
          createdAt: null,
          updatedAt: null,
        });

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `${effectiveEditingId ? 'Updated' : 'Scheduled'} ${day} ${period} · Div ${division}`,
          detail: `${subject} · ${teacher.name} (${teacher.teacherId})${room ? ` · ${room}` : ''}`,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: effectiveEditingId ? 'TIMETABLE_SLOT_UPDATED' : 'TIMETABLE_SLOT_CREATED',
            slotId: targetSlotId,
            day,
            period,
            division,
            teacherId: teacher.teacherId,
            teacherName: teacher.name,
            subject,
            room,
          },
        };
      } else if (call.name === 'remove_class_slot') {
        const day = normalizeDay(args.day);
        const period = normalizePeriod(args.period);
        const division = normalizeDivision(args.division);
        if (!day || !period || !division) {
          throw new Error('Valid day, period, and division are required.');
        }
        const slotId = `${day}_${period}_${division}`;
        const existing = workingSlots.find((s) => s.id === slotId);
        if (!existing) {
          throw new Error(`No class is currently scheduled at ${day} ${period} for Division ${division}.`);
        }

        await deleteTimetableSlot(slotId);
        workingSlots = workingSlots.filter((s) => s.id !== slotId);

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Removed Slot ${day} ${period} · Div ${division}`,
          detail: `Cleared ${existing.subject} (${existing.teacherName})`,
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'TIMETABLE_SLOT_DELETED',
            slotId,
          },
        };
      } else if (call.name === 'update_division_monitor') {
        const division = normalizeDivision(args.division);
        if (!division) {
          throw new Error('Division must be A, B, C, D, E, or F.');
        }
        const currentDiv = workingDivisions.find((d) => d.division === division);
        if (!currentDiv) {
          throw new Error(`Division ${division} state is still initializing.`);
        }

        const changes: string[] = [];
        let nextClassMode = currentDiv.classModeEnabled;
        let nextTeacherId = currentDiv.activeTeacherId;
        let nextSubject = currentDiv.activeSubject;
        let nextBreakCode = currentDiv.allStudentsBreakCode;
        let nextBreakActive = currentDiv.allStudentsBreakActive;

        const hasClassModeChange =
          typeof args.classModeEnabled === 'boolean' ||
          typeof args.activeTeacherId === 'string' ||
          typeof args.activeSubject === 'string';

        if (hasClassModeChange) {
          if (typeof args.classModeEnabled === 'boolean') nextClassMode = args.classModeEnabled;
          if (typeof args.activeTeacherId === 'string') nextTeacherId = args.activeTeacherId.trim();
          if (typeof args.activeSubject === 'string') nextSubject = args.activeSubject.trim();
          await updateDivisionClassMode(division, nextClassMode, nextTeacherId, nextSubject);
          changes.push(`Class Mode ${nextClassMode ? 'Active' : 'Standby'}`);
          if (nextSubject) changes.push(nextSubject);
        }

        const hasBreakChange =
          typeof args.allStudentsBreakActive === 'boolean' ||
          args.regenerateDivisionBreakCode === true ||
          typeof args.allStudentsBreakCode === 'string';

        if (hasBreakChange) {
          if (args.regenerateDivisionBreakCode === true) {
            nextBreakCode = generateFourDigitBreakCode();
            changes.push(`break code rotated (${nextBreakCode})`);
          } else if (
            typeof args.allStudentsBreakCode === 'string' &&
            /^[0-9]{4}$/.test(args.allStudentsBreakCode.trim())
          ) {
            nextBreakCode = args.allStudentsBreakCode.trim();
            changes.push(`break code set (${nextBreakCode})`);
          }
          if (typeof args.allStudentsBreakActive === 'boolean') {
            nextBreakActive = args.allStudentsBreakActive;
            changes.push(nextBreakActive ? 'All-Students break Active' : 'All-Students break Standby');
          }
          await updateDivisionBreakCode(division, nextBreakCode, nextBreakActive);
        }

        if (args.regenerateAllStudentBreakCodes === true) {
          const divStudents = workingStudents.filter((s) => s.division === division);
          if (divStudents.length > 0) {
            await regenerateDivisionStudentBreakCodes(divStudents);
            changes.push(`rotated break codes for ${divStudents.length} student(s)`);
          }
        }

        workingDivisions = workingDivisions.map((d) =>
          d.division === division
            ? {
                ...d,
                classModeEnabled: nextClassMode,
                activeTeacherId: nextTeacherId,
                activeSubject: nextSubject,
                allStudentsBreakCode: nextBreakCode,
                allStudentsBreakActive: nextBreakActive,
              }
            : d
        );

        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Updated Division ${division}`,
          detail: changes.join(' · ') || 'Synced division controls',
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: {
            ok: true,
            action: 'DIVISION_UPDATED',
            division,
            classModeEnabled: nextClassMode,
            allStudentsBreakCode: nextBreakCode,
            allStudentsBreakActive: nextBreakActive,
            changes,
          },
        };
      } else if (call.name === 'navigate_view') {
        const mod = String(args.module ?? '') as AdminModule;
        const allowed: AdminModule[] = [
          'dashboard',
          'monitor',
          'students',
          'teachers',
          'timetable',
          'apps',
          'logs',
        ];
        if (!allowed.includes(mod)) {
          throw new Error(`Unknown admin module "${mod}".`);
        }
        ctx.onNavigate(mod);
        receipts.push({
          id: receiptId,
          toolName: call.name,
          status: 'success',
          title: `Opened ${mod}`,
          detail: 'Switched workspace view',
        });
        responsesByIndex[idx] = {
          id: call.id,
          name: call.name,
          response: { ok: true, navigatedTo: mod },
        };
      } else {
        throw new Error(`Unsupported tool "${call.name}".`);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Operation failed.';
      receipts.push({
        id: receiptId,
        toolName: call.name,
        status: 'error',
        title: `Failed: ${call.name}`,
        detail: msg,
      });
      responsesByIndex[idx] = {
        id: call.id,
        name: call.name,
        response: { ok: false, error: msg },
      };
    }
  }

  const succeededCount = receipts.filter((r) => r.status === 'success').length;
  if (succeededCount > 0) {
    ctx.onNotify(
      'success',
      succeededCount === 1
        ? receipts.find((r) => r.status === 'success')?.title ?? 'Action completed.'
        : `Assistant applied ${succeededCount} changes to FocusGuard.`
    );
  }

  return {
    functionResponses: responsesByIndex,
    receipts,
    pendingDeletions,
    updatedStudents: workingStudents,
    updatedTeachers: workingTeachers,
    updatedSlots: workingSlots,
    updatedDivisions: workingDivisions,
  };
}

export async function executeConfirmedDeletion(
  pending: PendingDeletionRequest,
  latestTimetableSlots: TimetableSlotRecord[]
): Promise<string> {
  if (pending.kind === 'delete_student') {
    await deleteStudentRecord(pending.targetId);
    return `Deleted student ${pending.targetId} and revoked login credentials.`;
  }
  const latestLinkedIds = latestTimetableSlots
    .filter((s) => s.teacherId === pending.targetId)
    .map((s) => s.id);
  const slotIds = latestLinkedIds.length > 0 ? latestLinkedIds : pending.linkedSlotIds ?? [];
  await deleteTeacherRecord(pending.targetId, slotIds);
  return slotIds.length > 0
    ? `Deleted teacher ${pending.targetId} and cleared ${slotIds.length} timetable slot(s).`
    : `Deleted teacher ${pending.targetId}.`;
}

export function serializeSnapshotForAssistant(params: {
  activeModule: AdminModule;
  students: StudentRecord[];
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  divisions: DivisionStateRecord[];
}) {
  return {
    activeModule: params.activeModule,
    students: params.students.map((s) => ({
      usn: s.usn,
      name: s.name,
      division: s.division,
      isLoggedIn: s.isLoggedIn,
      deviceLabel: s.deviceLabel,
      breakCode: s.breakCode,
      breakCodeActive: s.breakCodeActive,
    })),
    teachers: params.teachers.map((t) => ({
      teacherId: t.teacherId,
      name: t.name,
      department: t.department,
    })),
    timetableSlots: params.timetableSlots.map((slot) => ({
      id: slot.id,
      day: slot.day,
      period: slot.period,
      division: slot.division,
      teacherId: slot.teacherId,
      teacherName: slot.teacherName,
      subject: slot.subject,
      room: slot.room,
    })),
    divisions: params.divisions.map((d) => ({
      division: d.division,
      classModeEnabled: d.classModeEnabled,
      allStudentsBreakCode: d.allStudentsBreakCode,
      allStudentsBreakActive: d.allStudentsBreakActive,
      activeTeacherId: d.activeTeacherId,
      activeSubject: d.activeSubject,
    })),
  };
}

// Keep unused import check satisfied if DIVISIONS helper is exported cleanly
export { isValidDivision };
