/**
 * Adversarial Security Rules Specification Tests ("Dirty Dozen")
 * Verifies rule invariants against Firestore security rules logic.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expectedOutcome: 'PERMISSION_DENIED';
  enforcedByRule: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified Email Admin Spoof',
    targetPath: '/products/prod_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isSignedIn() requires request.auth.token.email_verified == true',
  },
  {
    id: 2,
    name: 'Self-Role Escalation on Registration',
    targetPath: '/users/user_attacker',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "Non-admin create enforces incoming().role == 'Read-Only Auditor'",
  },
  {
    id: 3,
    name: 'Shadow Field Injection on Product Update',
    targetPath: '/products/prod_01',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidProduct() enforces data.keys().hasOnly([...])',
  },
  {
    id: 4,
    name: 'Cross-User AI Conversation Snooping',
    targetPath: '/aiConversations/conv_victim',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'existing().ownerUid == request.auth.uid',
  },
  {
    id: 5,
    name: 'Immutable Audit Log Tampering',
    targetPath: '/auditLogs/log_01',
    operation: 'delete',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'allow update, delete: if false;',
  },
  {
    id: 6,
    name: 'Oversized Document ID Poisoning',
    targetPath: '/assets/' + 'a'.repeat(250),
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidId() caps length <= 128 and regex ^[a-zA-Z0-9_\\-]+$',
  },
  {
    id: 7,
    name: 'Unauthorized Quotation Approval by Sales Rep',
    targetPath: '/quotations/qt_01',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "Sales Representative update restricts status to ['Draft','Pending Approval','Sent','Rejected','Expired']",
  },
  {
    id: 8,
    name: 'Backdated Timestamp Forgery',
    targetPath: '/salesOrders/ord_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().createdAt == request.time',
  },
  {
    id: 9,
    name: 'Unbounded Line-Item Array Bomb',
    targetPath: '/quotations/qt_02',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidQuotation() enforces data.items.size() <= 25',
  },
  {
    id: 10,
    name: 'Disabled Account Bypass',
    targetPath: '/customers/cust_01',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isActiveMember() checks users/{uid}.data.active == true',
  },
  {
    id: 11,
    name: 'Impersonated Author UID on Service Record',
    targetPath: '/serviceRecords/srv_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().createdByUid == request.auth.uid',
  },
  {
    id: 12,
    name: 'Blanket Unauthenticated Collection Scan',
    targetPath: '/customers',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isActiveMember() && resource.data.branchId is string',
  },
];
