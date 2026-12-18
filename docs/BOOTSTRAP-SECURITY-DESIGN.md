# AMU — Administrator Bootstrap Security Design

**Branch**: fix/odoo-phase2-stabilization  
**Status**: Design document — no live permissions changed

---

## 1. Current Bootstrap Mechanism

### How it works today

The platform provides three complementary bootstrap paths, all server-authoritative:

| Path | Trigger | Guard |
|---|---|---|
| `AMU_BOOTSTRAP_ADMIN_EMAILS` / `AMU_BOOTSTRAP_ADMIN_UIDS` | Env var CSV list | Checked on every `resolveServerAuthContextAsync` call; matching verified Firebase identity is auto-elevated to `System Administrator` |
| `POST /api/admin/bootstrap` + `X-Admin-Bootstrap-Secret` header | Explicit HTTP call by an authenticated user | `AMU_ADMIN_BOOTSTRAP_SECRET` env var; timing-safe comparison; rate-limited 5 req/15 min; `bootstrapFirstAdmin` locks after first success |
| Test fixture `resetServerAuthStateForTests` | Test code only | `BOOTSTRAP_ADMIN_EMAIL = 'bootstrap-admin@amu.test'` constant; never active in production runtime |

All three paths write to the server-side `AuthDirectoryRepository` (file-store or Firestore Admin). The browser never controls roles; Firestore rules block all client role writes.

### What was previously hardcoded

`firebase-applet-config.json` previously contained `gwegayhu@gmail.com` as a hardcoded bootstrap admin email. This has been **removed from source** — the email now lives only in `.env` under `AMU_BOOTSTRAP_ADMIN_EMAILS`, which is gitignored.

`firestore.rules` previously referenced a personal email in the `isAdmin()` function. The current rules use only `/admins/{uid}` document existence, which is server-managed. No personal email appears in the rules file.

---

## 2. Security Findings

### Finding 1 — `AMU_BOOTSTRAP_ADMIN_EMAILS` persists admin on every request (Medium)

**Location**: `src/server/authMiddleware.ts` → `resolveServerAuthContextAsync`

**Issue**: If `AMU_BOOTSTRAP_ADMIN_EMAILS` is set in `.env` and the matching user signs in, the server re-elevates them to `System Administrator` on every token verification, even if an administrator has since downgraded that account. This makes the env-var bootstrap path permanent and non-revocable without restarting the server with the variable removed.

**Recommendation**: After the first successful bootstrap, remove `AMU_BOOTSTRAP_ADMIN_EMAILS` from `.env` and rely on the persistent `auth-directory.json` / Firestore record. The `POST /api/admin/bootstrap` secret path is the preferred one-time mechanism.

### Finding 2 — Bootstrap secret minimum entropy not enforced (Low)

**Location**: `src/server/authMiddleware.ts` → `bootstrapSystemAdminWithSecret`

**Issue**: `AMU_ADMIN_BOOTSTRAP_SECRET` is accepted at any length. A short or guessable secret combined with the 5-request rate limit still provides weak protection.

**Recommendation**: Enforce a minimum of 32 characters at server startup. Log a warning and refuse to start if the secret is shorter.

### Finding 3 — Bootstrap endpoint remains open after first use (Low)

**Location**: `server.ts` → `POST /api/admin/bootstrap`

**Issue**: After `bootstrapFirstAdmin` locks the repository, subsequent calls return `409 Conflict`. However, the endpoint remains reachable and the rate limiter window resets. An attacker who obtains the secret after bootstrap can still probe the endpoint.

**Recommendation**: After a successful bootstrap, set an in-memory flag that causes the endpoint to return `410 Gone` immediately without touching the persistence layer, eliminating the probe surface.

### Finding 4 — `firebase-applet-config.json` is public (Informational)

**Location**: `firebase-applet-config.json`

**Issue**: Firebase Web SDK configuration (API key, project ID, app ID) is intentionally public per Firebase design. However, the file is committed to source and visible to anyone with repository access.

**Recommendation**: This is expected Firebase behavior. Ensure Firestore rules and server-side token verification remain the security boundary. Do not treat the Web SDK config as a secret.

---

## 3. Recommended Secure Bootstrap Procedure

### For a new deployment

1. Generate a strong bootstrap secret (minimum 32 characters):
   ```
   # Linux/macOS
   openssl rand -base64 32
   # Windows PowerShell
   [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
   ```

2. Set in `.env` (never commit):
   ```
   AMU_ADMIN_BOOTSTRAP_SECRET=<generated-secret>
   ```

3. Start the server. Sign in with the intended administrator's Firebase account.

4. Call the bootstrap endpoint once:
   ```
   POST /api/admin/bootstrap
   Authorization: Bearer <firebase-id-token>
   X-Admin-Bootstrap-Secret: <generated-secret>
   ```

5. Verify the response returns `{ assignment: { role: "System Administrator", ... } }`.

6. **Immediately** remove `AMU_ADMIN_BOOTSTRAP_SECRET` from `.env` and restart the server. The administrator record is now persisted in `auth-directory.json` (or Firestore Admin) and survives restarts without the secret.

7. Use `POST /api/admin/users` (authenticated as System Administrator) to provision all other users.

### For the current demo deployment

The current `.env` has `AMU_BOOTSTRAP_ADMIN_EMAILS` set. This is acceptable for the demonstration phase. Before any production handover:

- Remove `AMU_BOOTSTRAP_ADMIN_EMAILS` from `.env`.
- Ensure `auth-directory.json` contains the correct System Administrator record.
- Set `AMU_REQUIRE_EXPLICIT_PROVISIONING=true` to block auto-provisioning of unknown users.

---

## 4. What Was Not Changed

- No existing user records in `auth-directory.json` were modified.
- No live Firebase permissions were changed.
- No Firestore rules were modified.
- The `AMU_BOOTSTRAP_ADMIN_EMAILS` value in `.env` was not removed (demo deployment remains operational).
- The `POST /api/admin/bootstrap` endpoint behavior was not changed in code (findings are documented for a future hardening commit).

---

## 5. Server-Authoritative Guarantee

All role assignments flow through `authMiddleware.ts` → `resolveServerAuthContextAsync`. The browser never supplies role claims. Firestore rules block all client writes to operational collections. The `admins/{uid}` collection is write-protected from the client. This architecture means a compromised Firebase client token cannot escalate privileges beyond what the server-side `auth-directory.json` or Firestore Admin record grants.
