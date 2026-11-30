# FocusGuard Admin — Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only Credential Store**: `admins`, `students`, `teachers`, and `auditLogs` remain strictly restricted to verified FocusGuard Administrators (`email_verified == true`). Plaintext passwords are never stored, and `passwordHash`/`passwordSalt` stay isolated inside admin-only collections.
2. **Cross-Role ID Isolation**: A single identifier cannot belong to both `/students/{id}` and `/teachers/{id}`. Creating a student fails if `/teachers/{id}` exists, and creating a teacher fails if `/students/{id}` exists.
3. **Ecosystem Role Binding & App Role Lock (`/roleLinks/{uid}`, `/connectedApps/{appId}`)**: External client apps (**Teacher APK**, **Student APK**, **Teacher Website**) declare an immutable `allowedRole` (`teacher_apk` -> `'teacher'`, `teacher_website` -> `'teacher'`, `student_apk` -> `'student'`). Non-admin users can only `get` their own `/roleLinks/{uid}` binding and can never create, modify, or self-escalate roles. Teachers cannot log into or access student-locked operations (`student_apk`), and students cannot access teacher-locked operations (`teacher_apk`, `teacher_website`).
4. **Live Timetable & Session Sync (`/studentSessions/{usn}`, `/divisionSchedules/{divisionId}`, `/teacherSchedules/{teacherId}`, `/divisions/{divisionId}`, `/timetableSlots/{slotId}`)**:
   - Linked teachers (`role == 'teacher'`) can `get` `/teacherSchedules/{entityId}`, `/divisionSchedules/{A..F}`, `/divisions/{A..F}`, `/timetableSlots/{slotId}`, `/studentSessions/{usn}`, and toggle Class Mode (`activeTeacherId` locked to their own `entityId`) or break codes.
   - Linked students (`role == 'student'`) can `get` only their assigned `/divisionSchedules/{division}`, `/divisions/{division}`, `/timetableSlots/{slotId}` matching their division, and their own `/studentSessions/{usn}` (and update only `isLoggedIn`, `deviceLabel`, `lastActiveAt`, `updatedAt`).
5. **Strict Break Code & Division Bounds**: `division` is strictly enumerated in `['A', 'B', 'C', 'D', 'E', 'F']` (`'ALL'` only for teacher roleLinks). Both `breakCode` and `allStudentsBreakCode` must match `^[0-9]{4}$`.
6. **Immutable Identity Keys & Append-Only Audit Logs**: `createdAt` is immutable after creation (`incoming().createdAt == existing().createdAt`). `/auditLogs/{logId}` documents are strictly append-only (`allow update: if false; allow delete: if false;`).
7. **Temporal Integrity**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Student Read**: `GET /students/1BM23CS001` with `auth: null` -> `PERMISSION_DENIED`.
2. **Unverified Admin Email Spoof**: `GET /students/1BM23CS001` with `auth: { email: 'patilyuva6@gmail.com', email_verified: false }` -> `PERMISSION_DENIED`.
3. **Non-Admin Authenticated Write**: `CREATE /students/1BM23CS002` with `auth: { uid: 'rogue', email: 'student@college.edu', email_verified: true }` -> `PERMISSION_DENIED`.
4. **Self-Assigned Role Link Escalation**: `CREATE /roleLinks/rogue` with `role: "teacher"` by non-admin -> `PERMISSION_DENIED`.
5. **Shadow Field Injection (Plaintext Password)**: `CREATE /students/1BM23CS003` including extra field `password: "secret123"` -> `PERMISSION_DENIED` (blocked by `hasOnly()`).
6. **Invalid Division Enumeration**: `CREATE /students/1BM23CS004` with `division: "G"` -> `PERMISSION_DENIED`.
7. **Invalid Break Code Format**: `UPDATE /students/1BM23CS001` with `breakCode: "12AB"` or `"12345"` -> `PERMISSION_DENIED`.
8. **Cross-Student Session Hijack**: Linked student `1BM23CS001` attempting `UPDATE /studentSessions/1BM23CS002` -> `PERMISSION_DENIED`.
9. **Student Escalating Break Code**: Linked student attempting `UPDATE /studentSessions/1BM23CS001` with `breakCodeActive: true` -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(...)` blocks it).
10. **Teacher Impersonating Another Teacher**: Linked teacher `FAC01` updating `/divisions/A` with `activeTeacherId: "FAC02"` -> `PERMISSION_DENIED`.
11. **Student Logging Into Teacher Operations**: Linked student `1BM23CS001` attempting `GET /teacherSchedules/FAC01` or `UPDATE /divisions/A` -> `PERMISSION_DENIED`.
12. **Teacher Accessing Unowned Teacher Schedule**: Linked teacher `FAC01` attempting `GET /teacherSchedules/FAC02` -> `PERMISSION_DENIED`.
13. **Cross-Division Timetable / Schedule Snooping**: Linked student in Division `A` attempting `GET /divisionSchedules/B` or `GET /timetableSlots/MON_P1_B` -> `PERMISSION_DENIED`.
14. **Connected App Role Lock Mismatch**: `CREATE /connectedApps/student_apk` with `allowedRole: "teacher"` -> `PERMISSION_DENIED`.
15. **Cross-Role ID Collision**: `CREATE /students/FAC01` when `/teachers/FAC01` already exists -> `PERMISSION_DENIED`.
16. **Audit Log Tampering & Spoofing**: `UPDATE` or `DELETE` on `/auditLogs/{logId}` or `CREATE` with `actorUid != request.auth.uid` -> `PERMISSION_DENIED`.
