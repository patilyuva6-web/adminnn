# FocusGuard Admin — Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only Access**: Every collection (`admins`, `students`, `teachers`, `divisions`, `timetableSlots`, `auditLogs`) is strictly restricted to verified FocusGuard Administrators (`email_verified == true` and either the bootstrapped institutional admin email or a registered document in `/admins/{uid}`).
2. **No Plaintext Passwords**: Student and Teacher documents MUST store `passwordHash` and `passwordSalt` only; plaintext `password` fields are explicitly rejected by strict `hasOnly()` key allowlists. Audit logs MUST NEVER record passwords, hashes, or salts.
3. **Immutable Identity Keys & Append-Only Audit Logs**: `createdAt` is immutable after creation (`incoming().createdAt == existing().createdAt`). `/auditLogs/{logId}` documents are strictly append-only (`allow update: if false; allow delete: if false;`), and `actorUid`/`actorEmail` must match the authenticated admin token (`request.auth.uid` / `request.auth.token.email`). Document IDs must match `^[a-zA-Z0-9_-]+$` and normalized domain invariants (e.g., `/divisions/{divisionId}` only allows `A`–`F`, `/timetableSlots/{slotId}` enforces `${day}_${period}_${division}`).
4. **Strict Break Code & Division Bounds**: `division` is strictly enumerated in `['A', 'B', 'C', 'D', 'E', 'F']`. Both `breakCode` (per-student) and `allStudentsBreakCode` (per-division) must match `^[0-9]{4}$`.
5. **Relational Integrity on Timetable Slots**: Creating or updating a `/timetableSlots/{slotId}` document MUST reference an existing `/teachers/{teacherId}` document via `exists()`.
6. **Temporal Integrity**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Student Read**: `GET /students/1BM23CS001` with `auth: null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `GET /students/1BM23CS001` with `auth: { email: 'patilyuva6@gmail.com', email_verified: false }` -> `PERMISSION_DENIED`.
3. **Non-Admin Authenticated Write**: `CREATE /students/1BM23CS002` with `auth: { uid: 'rogue', email: 'student@college.edu', email_verified: true }` -> `PERMISSION_DENIED`.
4. **Self-Assigned Admin Escalation**: `CREATE /admins/rogue` with `auth: { uid: 'rogue', email: 'rogue@gmail.com', email_verified: true }` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection (Plaintext Password)**: `CREATE /students/1BM23CS003` including extra field `password: "secret123"` -> `PERMISSION_DENIED` (blocked by `hasOnly()`).
6. **Invalid Division Enumeration**: `CREATE /students/1BM23CS004` with `division: "G"` -> `PERMISSION_DENIED`.
7. **Invalid Break Code Format**: `UPDATE /students/1BM23CS001` with `breakCode: "12AB"` or `"12345"` -> `PERMISSION_DENIED`.
8. **Division Document ID Poisoning**: `CREATE /divisions/Z` with `division: "A"` -> `PERMISSION_DENIED`.
9. **Timetable Orphan Teacher Reference**: `CREATE /timetableSlots/MON_P1_A` referencing non-existent `teacherId: "GHOST_99"` -> `PERMISSION_DENIED` (`exists()` check fails).
10. **Timetable Slot ID Mismatch**: `CREATE /timetableSlots/MON_P1_B` with payload `division: "A"` -> `PERMISSION_DENIED`.
11. **Immortal Timestamp Tampering**: `UPDATE /teachers/FAC01` modifying `createdAt` or setting `updatedAt` to a client-forged timestamp (`!= request.time`) -> `PERMISSION_DENIED`.
12. **Resource Exhaustion / Oversized String**: `CREATE /teachers/FAC02` with a 5,000-character `name` or 500-character document ID -> `PERMISSION_DENIED`.
13. **Audit Log Tampering (Update / Delete)**: `UPDATE` or `DELETE` on `/auditLogs/{logId}` by any user (including admin) -> `PERMISSION_DENIED`.
14. **Audit Log Actor Spoofing**: `CREATE /auditLogs/log1` with `actorUid != request.auth.uid` or invalid `action` enum -> `PERMISSION_DENIED`.
