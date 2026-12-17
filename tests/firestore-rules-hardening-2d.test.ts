import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BATCH_2D_SECURITY_RULE_CASES } from '../firestore.rules.test.ts';

const WORKSPACE_ROOT = process.cwd();
const RULES_PATH = path.join(WORKSPACE_ROOT, 'firestore.rules');

test('Batch 2D: ESLint @firebase/eslint-plugin-security-rules passes cleanly on firestore.rules', () => {
  const output = execSync('npx eslint firestore.rules', {
    cwd: WORKSPACE_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(output.trim(), '');
});

test('Batch 2D: firestore.rules enforces deny-by-default on all Odoo operational collections and removes Firestore role-authority', () => {
  const rules = fs.readFileSync(RULES_PATH, 'utf8');

  // Global catch-all default deny at top
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Operational collections must explicitly deny all browser reads & writes
  const operationalCollections = [
    'branches',
    'products',
    'inventory',
    'purchaseOrders',
    'salesOrders',
    'quotations',
    'customers',
    'replenishmentOpportunities',
    'assets',
    'serviceRecords',
    'integrations',
  ];

  for (const col of operationalCollections) {
    const pattern = new RegExp(`match \\/${col}\\/\\{docId\\}\\s*\\{\\s*allow read, write: if false;\\s*\\}`);
    assert.match(
      rules,
      pattern,
      `firestore.rules must explicitly deny all browser reads/writes on operational collection '${col}'`,
    );
  }

  // Firestore rules must never trust users/{uid}.role for authorization
  assert.equal(/\bfunction userRole\b/.test(rules), false, 'userRole() must be removed');
  assert.equal(/\bfunction hasAnyRole\b/.test(rules), false, 'hasAnyRole() must be removed');
});

test('Batch 2D: firestore.rules protects user profiles, private AI conversations/messages, auditLogs, and knowledgeDocs', () => {
  const rules = fs.readFileSync(RULES_PATH, 'utf8');

  // Unauthenticated & unverified email blocked
  assert.match(rules, /return request\.auth != null && request\.auth\.token\.email_verified == true;/);

  // Users profile lock-down: owner/admin get only, update only displayName & updatedAt, no delete
  assert.match(
    rules,
    /match \/users\/\{userId\}[\s\S]*allow update:[\s\S]*affectedKeys\(\)\.hasOnly\(\['displayName', 'updatedAt'\]\);[\s\S]*allow delete: if false;/,
  );

  // Admins marker collection cannot be written from client
  assert.match(rules, /match \/admins\/\{adminId\}[\s\S]*allow list, create, update, delete: if false;/);

  // AI conversations & nested messages require ownerUid match on both parent and child
  assert.match(
    rules,
    /match \/aiConversations\/\{convId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(convId\) && existing\(\)\.ownerUid == request\.auth\.uid;/,
  );
  assert.match(
    rules,
    /match \/messages\/\{msgId\}[\s\S]*existing\(\)\.ownerUid == request\.auth\.uid[\s\S]*get\(\/databases\/\$\(database\)\/documents\/aiConversations\/\$\(convId\)\)\.data\.ownerUid == request\.auth\.uid;/,
  );
  assert.match(rules, /match \/messages\/\{msgId\}[\s\S]*allow update, delete: if false;/);

  // Audit logs & knowledgeDocs: browser writes disabled; reads strictly admin-only
  assert.match(
    rules,
    /match \/auditLogs\/\{logId\}[\s\S]*allow get: if isAdmin\(\)[\s\S]*allow create, update, delete: if false;/,
  );
  assert.match(
    rules,
    /match \/knowledgeDocs\/\{docId\}[\s\S]*allow get: if isAdmin\(\)[\s\S]*allow create, update, delete: if false;/,
  );

  // Verify browser audit writes are also disabled in enterpriseData.ts
  const enterpriseDataSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src', 'services', 'enterpriseData.ts'),
    'utf8',
  );
  assert.equal(
    /setDoc\(\s*doc\(\s*db\s*,\s*['"]auditLogs['"]/.test(enterpriseDataSrc),
    false,
    'enterpriseData.ts must not perform direct Firestore writes to auditLogs',
  );

  // Verify all 10 Batch 2D security rule spec cases are present
  assert.equal(BATCH_2D_SECURITY_RULE_CASES.length, 10);
});
