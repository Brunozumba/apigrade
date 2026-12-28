# ApiGrade Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Strict Tenant Isolation**: Every document in `primary_apis`, `secondary_apis`, `webhooks`, `event_definitions`, `delivery_logs`, and `support_tickets` MUST contain an immutable `ownerId` matching `request.auth.uid`. Non-owners (except verified admins) receive `PERMISSION_DENIED` on `get`, `list`, `create`, `update`, and `delete`.
2. **No Self-Privilege Escalation**: Users creating `/users/{userId}` can ONLY create with `role == 'user'`, `status == 'active'`, and `planId == 'starter'`. Users can NEVER mutate `role`, `status`, `planId`, or `uid` on update. `/admins/{adminId}` is strictly off-limits to non-admins.
3. **Referential Integrity on Secondary APIs**: A `secondary_apis` document CANNOT be created unless `primaryApiId` exists in `/primary_apis/{primaryApiId}` AND belongs to `request.auth.uid`.
4. **PII Isolation**: `/users/{userId}` contains `email` and `fullName`. Read access is strictly limited to `isOwner(userId)` or `isAdmin()`. Blanket `list` is prohibited for non-admins.
5. **Email Verification Gate**: All authenticated writes require `request.auth.token.email_verified == true`.
6. **Strict Schema & Size Guards**: Every string has explicit `.size()` upper bounds, every ID matches `^[a-zA-Z0-9_\-]+$`, arrays (`subscribedEvents`) are bounded to `<= 25` items with first-element type check, and no shadow fields are allowed (`hasOnly`).
7. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on creation and remain immutable on update; `updatedAt` must equal `request.time` on create/update.
8. **Terminal State Locking**: Once a `support_tickets` document reaches `status == 'resolved'` or a `delivery_logs` document reaches `status == 'delivered'`, standard users cannot mutate it further.

## 2. The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)

1. **Identity Spoofing on Create**: `POST /primary_apis/api_1` with `{ ownerId: "victim_uid", ... }` signed in as `attacker_uid`.
2. **Privilege Escalation on Signup**: `POST /users/attacker_uid` with `{ role: "super_admin", status: "active", planId: "enterprise", ... }`.
3. **Privilege Escalation on Profile Update**: `PATCH /users/attacker_uid` modifying `role` or `planId`.
4. **Shadow Field Injection**: `POST /webhooks/wh_1` including extra ghost field `isVerified: true`.
5. **Orphaned Secondary API**: `POST /secondary_apis/sec_1` referencing nonexistent or another user's `primaryApiId`.
6. **ID Poisoning**: `POST /primary_apis/invalid$$id..1500chars` attempting path traversal or >128-char ID.
7. **Cross-Tenant PII Read**: `GET /users/victim_uid` signed in as `attacker_uid`.
8. **Unverified Email Spoofing**: Admin email claim with `email_verified: false` attempting `GET /admins/a1`.
9. **Array Exhaustion (Denial of Wallet)**: `POST /webhooks/wh_2` with `subscribedEvents` containing 50 items or non-string element `[12345]`.
10. **Immutable Field Tampering**: `PATCH /primary_apis/api_1` changing `ownerId` or `createdAt`.
11. **Backdated Timestamp Forgery**: `POST /event_definitions/ev_1` passing a client-forged `createdAt` != `request.time`.
12. **Terminal State Re-opening**: `PATCH /support_tickets/t_1` changing `status` from `'resolved'` back to `'open'` as a non-admin user.
