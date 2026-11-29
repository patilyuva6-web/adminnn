import type { Timestamp } from 'firebase/firestore';

export type DivisionId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export const DIVISIONS: readonly DivisionId[] = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export type DayCode = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';
export const DAYS: readonly { code: DayCode; label: string }[] = [
  { code: 'MON', label: 'Monday' },
  { code: 'TUE', label: 'Tuesday' },
  { code: 'WED', label: 'Wednesday' },
  { code: 'THU', label: 'Thursday' },
  { code: 'FRI', label: 'Friday' },
  { code: 'SAT', label: 'Saturday' },
] as const;

export type PeriodCode = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6';
export const PERIODS: readonly { code: PeriodCode; label: string; time: string }[] = [
  { code: 'P1', label: 'Period 1', time: '09:00 – 10:00' },
  { code: 'P2', label: 'Period 2', time: '10:00 – 11:00' },
  { code: 'P3', label: 'Period 3', time: '11:15 – 12:15' },
  { code: 'P4', label: 'Period 4', time: '12:15 – 13:15' },
  { code: 'P5', label: 'Period 5', time: '14:00 – 15:00' },
  { code: 'P6', label: 'Period 6', time: '15:00 – 16:00' },
] as const;

export interface StudentRecord {
  id: string;
  usn: string;
  name: string;
  division: DivisionId;
  passwordHash: string;
  passwordSalt: string;
  passwordUpdatedAt: Timestamp | null;
  isLoggedIn: boolean;
  deviceLabel: string;
  breakCode: string;
  breakCodeActive: boolean;
  lastActiveAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TeacherRecord {
  id: string;
  teacherId: string;
  name: string;
  department: string;
  passwordHash: string;
  passwordSalt: string;
  passwordUpdatedAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DivisionStateRecord {
  id: DivisionId;
  division: DivisionId;
  classModeEnabled: boolean;
  allStudentsBreakCode: string;
  allStudentsBreakActive: boolean;
  activeTeacherId: string;
  activeSubject: string;
  updatedAt: Timestamp | null;
}

export interface TimetableSlotRecord {
  id: string;
  day: DayCode;
  period: PeriodCode;
  division: DivisionId;
  teacherId: string;
  teacherName: string;
  subject: string;
  room: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type AuditAction =
  | 'STUDENT_CREATED'
  | 'STUDENT_UPDATED'
  | 'STUDENT_PASSWORD_RESET'
  | 'STUDENT_DELETED'
  | 'STUDENT_MONITOR_UPDATED'
  | 'DIVISION_BREAK_CODES_ROTATED'
  | 'TEACHER_CREATED'
  | 'TEACHER_UPDATED'
  | 'TEACHER_PASSWORD_RESET'
  | 'TEACHER_DELETED'
  | 'TIMETABLE_SLOT_CREATED'
  | 'TIMETABLE_SLOT_UPDATED'
  | 'TIMETABLE_SLOT_DELETED'
  | 'DIVISION_CLASS_MODE_CHANGED'
  | 'DIVISION_BREAK_CODE_UPDATED'
  | 'CONNECTED_APP_UPDATED'
  | 'ROLE_LINK_CREATED'
  | 'ROLE_LINK_UPDATED'
  | 'ROLE_LINK_DELETED'
  | 'ECOSYSTEM_SYNCED';

export type AuditCategory = 'student' | 'teacher' | 'timetable' | 'division' | 'monitor' | 'apps';
export type AuditTargetType =
  | 'student'
  | 'teacher'
  | 'timetableSlot'
  | 'division'
  | 'connectedApp'
  | 'roleLink';

export interface AuditLogRecord {
  id: string;
  action: AuditAction;
  category: AuditCategory;
  targetType: AuditTargetType;
  targetId: string;
  summary: string;
  actorUid: string;
  actorEmail: string;
  createdAt: Timestamp | null;
}

export type ConnectedAppId = 'teacher_apk' | 'student_apk' | 'teacher_website';

export interface ConnectedAppRecord {
  id: ConnectedAppId;
  appId: ConnectedAppId;
  label: string;
  platform: 'android' | 'web';
  enabled: boolean;
  targetUrl: string;
  minVersion: string;
  notes: string;
  updatedAt: Timestamp | null;
}

export interface RoleLinkRecord {
  id: string;
  uid: string;
  role: 'teacher' | 'student';
  entityId: string;
  division: DivisionId | 'ALL';
  label: string;
  enabled: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StudentSessionRecord {
  id: string;
  usn: string;
  name: string;
  division: DivisionId;
  ownerUid: string;
  isLoggedIn: boolean;
  deviceLabel: string;
  breakCode: string;
  breakCodeActive: boolean;
  lastActiveAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DivisionScheduleSlotSummary {
  slotId: string;
  day: DayCode;
  period: PeriodCode;
  teacherId: string;
  teacherName: string;
  subject: string;
  room: string;
}

export interface DivisionScheduleRecord {
  id: DivisionId;
  division: DivisionId;
  slots: DivisionScheduleSlotSummary[];
  slotCount: number;
  updatedAt: Timestamp | null;
}

export type AdminModule =
  | 'dashboard'
  | 'monitor'
  | 'students'
  | 'teachers'
  | 'timetable'
  | 'apps'
  | 'logs';

export const BOOTSTRAP_ADMIN_EMAIL = 'patilyuva6@gmail.com';
