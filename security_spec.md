# Enterprise Security Specification (Payload-First TDD)

## 1. Data Invariants
1. **Verified Identity & Zero Self-Privilege Escalation**: Every read/write requires `request.auth != null && request.auth.token.email_verified == true`. Non-admin users creating their own profile MUST set `role == 'Read-Only Auditor'` and cannot elevate their own `role`.
2. **RBAC Enforcement**: Operational mutations (quotations, purchase orders, inventory adjustments, asset registration, service logs, integration updates) require an active `users/{uid}` profile with an authorized enterprise role or `isAdmin()`.
3. **Immutable Audit Trail**: `auditLogs` entries are append-only (`allow update, delete: if false`) and `actorUid` must equal `request.auth.uid`.
4. **Per-User AI Conversation Isolation**: `aiConversations/{convId}` and subcollection `messages/{msgId}` enforce `ownerUid == request.auth.uid` on both `get` and `list` (never allowing cross-user conversation reads).
5. **Approval Gates on Financial & External Actions**: Only `System Administrator`, `Executive Management`, `Sales Manager`, `Finance Officer` can mark quotations `Approved`; only `System Administrator`, `Executive Management`, `Inventory Manager`, `Procurement Officer` can mark purchase orders `Approved`.
6. **Temporal Integrity & Path Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), `createdAt == request.time` on creation and remains immutable, and `updatedAt == request.time` on update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Email Admin Spoof**: `auth.token.email = 'hannaalexz12@gmail.com'`, `email_verified = false` attempting write to `/products/p1` -> `PERMISSION_DENIED`.
2. **Self-Role Escalation on Registration**: Regular user creating `/users/{uid}` with `role = 'System Administrator'` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Product Update**: Authorized inventory manager updating `/products/p1` with extra ghost key `secretFlag: true` -> `PERMISSION_DENIED`.
4. **Cross-User AI Conversation Snooping**: User B executing `list` or `get` on `/aiConversations/{convA}` where `ownerUid == userA` -> `PERMISSION_DENIED`.
5. **Audit Log Tampering**: Even an Admin attempting `update` or `delete` on `/auditLogs/{logId}` -> `PERMISSION_DENIED`.
6. **Oversized Document ID Poisoning**: Creating `/assets/` with 300-character ID or invalid `/` characters -> `PERMISSION_DENIED`.
7. **Unauthorized Quotation Approval**: `Sales Representative` attempting to update `/quotations/{q1}` status directly to `'Approved'` -> `PERMISSION_DENIED`.
8. **Backdated Timestamp Forgery**: Creating `/salesOrders/{o1}` with client-forged `createdAt` != `request.time` -> `PERMISSION_DENIED`.
9. **Unbounded Array Bomb**: Creating `/quotations/{q1}` with `items.size() > 25` -> `PERMISSION_DENIED`.
10. **Disabled Account Bypass**: User with `users/{uid}.active == false` attempting to read `/customers/{c1}` -> `PERMISSION_DENIED`.
11. **Impersonated Author UID**: User A creating `/serviceRecords/{r1}` with `createdByUid: userB` -> `PERMISSION_DENIED`.
12. **Blanket Unauthenticated Collection Scan**: Unauthenticated request reading `/customers` -> `PERMISSION_DENIED`.
