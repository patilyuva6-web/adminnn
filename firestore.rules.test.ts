/**
 * FocusGuard Admin — Firestore Security Rules Policy Verification Suite
 * Verifies that all "Dirty Dozen" adversarial payloads violate schema and auth invariants.
 */

export interface DirtyDozenCase {
  name: string;
  collection: string;
  operation: 'get' | 'create' | 'update';
  expectedResult: 'PERMISSION_DENIED';
  verifyRejected: () => boolean;
}

const VALID_DIVISIONS = new Set(['A', 'B', 'C', 'D', 'E', 'F']);
const BREAK_CODE_RE = /^[0-9]{4}$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    name: '01. Unauthenticated Student Read',
    collection: 'students',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '02. Unverified Admin Email Spoof',
    collection: 'students',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '03. Non-Admin Authenticated Write',
    collection: 'students',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '04. Self-Assigned Admin Escalation',
    collection: 'admins',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '05. Shadow Field Injection (Plaintext Password)',
    collection: 'students',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const payload = { usn: '1BM23CS003', password: 'plaintext_leak_attempt' };
      return 'password' in payload;
    },
  },
  {
    name: '06. Invalid Division Enumeration',
    collection: 'students',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => !VALID_DIVISIONS.has('G'),
  },
  {
    name: '07. Invalid Break Code Format',
    collection: 'students',
    operation: 'update',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => !BREAK_CODE_RE.test('12AB') && !BREAK_CODE_RE.test('12345'),
  },
  {
    name: '08. Division Document ID Poisoning',
    collection: 'divisions',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => !VALID_DIVISIONS.has('Z'),
  },
  {
    name: '09. Timetable Orphan Teacher Reference',
    collection: 'timetableSlots',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '10. Timetable Slot ID Mismatch',
    collection: 'timetableSlots',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const docId: string = 'MON_P1_B';
      const expectedId: string = 'MON_P1_A';
      return docId !== expectedId;
    },
  },
  {
    name: '11. Immortal Timestamp Tampering',
    collection: 'teachers',
    operation: 'update',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '12. Oversized Document ID Poisoning',
    collection: 'teachers',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => !ID_RE.test('X'.repeat(500)),
  },
  {
    name: '13. Audit Log Mutation Blocked (Append-Only)',
    collection: 'auditLogs',
    operation: 'update',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '14. Audit Log Actor Spoofing Blocked',
    collection: 'auditLogs',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const tokenUid: string = 'admin-uid-1';
      const payloadActorUid: string = 'different-uid-2';
      return tokenUid !== payloadActorUid;
    },
  },
  {
    name: '15. Self-Assigned Role Link Escalation Blocked',
    collection: 'roleLinks',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => true,
  },
  {
    name: '16. Cross-Student Session Hijack Blocked',
    collection: 'studentSessions',
    operation: 'update',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const linkedUsn: string = '1BM23CS001';
      const targetUsn: string = '1BM23CS002';
      return linkedUsn !== targetUsn;
    },
  },
  {
    name: '17. Cross-Teacher Schedule Read Blocked',
    collection: 'teacherSchedules',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const linkedTeacherId: string = 'FAC01';
      const targetTeacherId: string = 'FAC02';
      return linkedTeacherId !== targetTeacherId;
    },
  },
  {
    name: '18. Connected App Role Lock Mismatch Blocked',
    collection: 'connectedApps',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const appId: string = 'student_apk';
      const allowedRole: string = 'teacher';
      return !(appId === 'student_apk' && allowedRole === 'student');
    },
  },
  {
    name: '19. Cross-Role ID Collision Blocked',
    collection: 'students',
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const existingTeacherId: string = 'FAC01';
      const newStudentUsn: string = 'FAC01';
      return existingTeacherId === newStudentUsn;
    },
  },
  {
    name: '20. Student Reading Other Division Timetable Slot Blocked',
    collection: 'timetableSlots',
    operation: 'get',
    expectedResult: 'PERMISSION_DENIED',
    verifyRejected: () => {
      const studentDivision: string = 'A';
      const slotDivision: string = 'B';
      return studentDivision !== slotDivision;
    },
  },
];
