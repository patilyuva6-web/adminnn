# FocusGuard Admin — Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only Credential Store**: `admins`, `students`, `teachers`, `timetableSlots`, and `auditLogs` remain strictly restricted to verified FocusGuard Administrators (`email_verified == true`). Plaintext passwords are never stored, and `passwordHash`/`passwordSalt` stay isolated inside admin-only collections.
2. **Ecosystem Role Binding (`/roleLinks/{uid}`)**: External client apps (**Teacher APK**, **Student APK**, **Teacher Website**) authenticate via verified Firebase Auth accounts bound by an Admin in `/roleLinks/{uid}`. Non-admin users can only `get` their own binding and can never create, modify, or self-escalate roles.
3. **Credential-Free Live Sync (`/studentSessions/{usn}`, `/divisionSchedules/{divisionId}`, `/divisions/{divisionId}`)**: Linked students can only `get` their assigned division state/schedule and update their own `isLoggedIn` / `deviceLabel` / `lastActiveAt` fields in `/studentSessions/{usn}`. Linked teachers can read division states/schedules and toggle Class Mode (`activeTeacherId` locked to their own `entityId`) or break codes.
4. **Strict Break Code & Division Bounds**: `division` is strictly enumerated in `['A', 'B', 'C', 'D', 'E', 'F']` (`'ALL'` only for teacher roleLinks). Both `breakCode` and `allStudentsBreakCode` must match `^[0-9]{4}$`.
5. **Immutable Identity Keys & Append-Only Audit Logs**: `createdAt` is immutable after creation (`incoming().createdAt == existing().createdAt`). `/auditLogs/{logId}` documents are strictly append-only (`allow update: if false; allow delete: if false;`).
6. **Temporal Integrity**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Student Read**: `GET /students/1BM23CS001` with `auth: null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `GET /students/1BM23CS001` with `auth: { email: 'patilyuva6@gmail.com', email_verified: false }` -> `PERMISSION_DENIED`.
3. **Non-Admin Authenticated Write**: `CREATE /students/1BM23CS002` with `auth: { uid: 'rogue', email: 'student@college.edu', email_verified: true }` -> `PERMISSION_DENIED`.
4. **Self-Assigned Role Link Escalation**: `CREATE /roleLinks/rogue` with `role: "teacher"` by non-admin -> `PERMISSION_DENIED`.
5. **Shadow Field Injection (Plaintext Password)**: `CREATE /students/1BM23CS003` including extra field `password: "secret123"` -> `PERMISSION_DENIED` (blocked by `hasOnly()`).
6. **Invalid Division Enumeration**: `CREATE /students/1BM23CS004` with `division: "G"` -> `PERMISSION_DENIED`.
7. **Invalid Break Code Format**: `UPDATE /students/1BM23CS001` with `breakCode: "12AB"` or `"12345"` -> `PERMISSION_DENIED`.
8. **Cross-Student Session Hijack**: Linked student `1BM23CS001` attempting `UPDATE /studentSessions/1BM23CS002` -> `PERMISSION_DENIED`.
9. **Student Escalating Break Code**: Linked student attempting `UPDATE /studentSessions/1BM23CS001` with `breakCodeActive: true` -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(...)` blocks it).
10. **Teacher Impersonating Another Teacher**: Linked teacher `FAC01` updating `/divisions/A` with `activeTeacherId: "FAC02"` -> `PERMISSION_DENIED`.
11. **Immortal Timestamp Tampering**: `UPDATE /teachers/FAC01` modifying `createdAt` or setting `updatedAt != request.time` -> `PERMISSION_DENIED`.
12. **Resource Exhaustion / Oversized String**: `CREATE /teachers/FAC02` with a 5,000-character `name` or 500-character document ID -> `PERMISSION_DENIED`.
13. **Audit Log Tampering (Update / Delete)**: `UPDATE` or `DELETE` on `/auditLogs/{logId}` by any user (including admin) -> `PERMISSION_DENIED`.
14. **Audit Log Actor Spoofing**: `CREATE /auditLogs/log1` with `actorUid != request.auth.uid` or invalid `action` enum -> `PERMISSION_DENIED`.
15. **Unknown Connected App Registration**: `CREATE /connectedApps/unknown_client` -> `PERMISSION_DENIED`.
