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
export const PERIOD_CODES: readonly PeriodCode[] = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'] as const;

export interface PeriodConfig {
  code: PeriodCode;
  label: string;
  startTime: string;
  endTime: string;
  time: string;
}

export interface PeriodScheduleRecord extends PeriodConfig {
  id: PeriodCode;
  updatedAt: Timestamp | null;
}

export const PERIODS: readonly PeriodConfig[] = [
  { code: 'P1', label: 'Period 1', startTime: '09:00', endTime: '10:00', time: '9:00 AM – 10:00 AM' },
  { code: 'P2', label: 'Period 2', startTime: '10:00', endTime: '11:00', time: '10:00 AM – 11:00 AM' },
  { code: 'P3', label: 'Period 3', startTime: '11:15', endTime: '12:15', time: '11:15 AM – 12:15 PM' },
  { code: 'P4', label: 'Period 4', startTime: '12:15', endTime: '13:15', time: '12:15 PM – 1:15 PM' },
  { code: 'P5', label: 'Period 5', startTime: '14:00', endTime: '15:00', time: '2:00 PM – 3:00 PM' },
  { code: 'P6', label: 'Period 6', startTime: '15:00', endTime: '16:00', time: '3:00 PM – 4:00 PM' },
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
  customStartTime?: string;
  customEndTime?: string;
  customTime?: string;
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
  | 'TIMETABLE_TIMES_UPDATED'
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
  | 'periodSchedule'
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
  allowedRole: 'teacher' | 'student';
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
  division: DivisionId;
  teacherId: string;
  teacherName: string;
  subject: string;
  room: string;
  classTime?: string;
}

export interface DivisionScheduleRecord {
  id: DivisionId;
  division: DivisionId;
  slots: DivisionScheduleSlotSummary[];
  slotCount: number;
  updatedAt: Timestamp | null;
}

export interface TeacherScheduleRecord {
  id: string;
  teacherId: string;
  teacherName: string;
  department: string;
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
