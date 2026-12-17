/**
 * Batch 2D Adversarial Firestore Security Rules Specification Tests
 * Covers all 10 required security boundary scenarios for hardened rules.
 */

export interface SecurityRuleTestCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expectedOutcome: 'PERMISSION_DENIED' | 'ALLOWED';
  enforcedByRule: string;
}

export const BATCH_2D_SECURITY_RULE_CASES: SecurityRuleTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated access to protected collections denied',
    targetPath: '/aiConversations/conv_1',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isSignedIn() requires request.auth != null && email_verified == true',
  },
  {
    id: 2,
    name: 'Authenticated user cannot read operational business collections',
    targetPath: '/products/prod_01',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'Operational collections enforce allow read, write: if false;',
  },
  {
    id: 3,
    name: 'Authenticated user cannot write operational business collections',
    targetPath: '/quotations/qt_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'Operational collections enforce allow read, write: if false;',
  },
  {
    id: 4,
    name: 'Users cannot modify their own roles or permissions',
    targetPath: '/users/user_rep',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "users/{userId} update allows only ['displayName', 'updatedAt']",
  },
  {
    id: 5,
    name: 'Users cannot access another user private AI conversation',
    targetPath: '/aiConversations/conv_victim',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'existing().ownerUid == request.auth.uid',
  },
  {
    id: 6,
    name: 'Users cannot access another user nested conversation messages',
    targetPath: '/aiConversations/conv_victim/messages/msg_1',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'Both message ownerUid and parent aiConversations doc ownerUid must equal request.auth.uid',
  },
  {
    id: 7,
    name: 'Authorized user can access own permitted application-native data',
    targetPath: '/aiConversations/conv_owner/messages/msg_owner',
    operation: 'get',
    expectedOutcome: 'ALLOWED',
    enforcedByRule: 'Verified email owner matches ownerUid on conversation and message',
  },
  {
    id: 8,
    name: 'Unauthorized users cannot access or forge audit records',
    targetPath: '/auditLogs/log_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'auditLogs enforces allow get/list only for isAdmin(); create/update/delete: if false;',
  },
  {
    id: 9,
    name: 'Ordinary users cannot modify shared administrative knowledge documents',
    targetPath: '/knowledgeDocs/kb_01',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'knowledgeDocs enforces allow get/list only for isAdmin(); create/update/delete: if false;',
  },
  {
    id: 10,
    name: 'Direct Firestore SDK bypass cannot mint admins or scan customer PII',
    targetPath: '/customers',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'customers & admins mutations explicitly denied (read/write: if false for customers)',
  },
];
