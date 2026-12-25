-- =============================================================================
-- Migration 001: AMU Core Auth, RBAC, Branches, Audit, Preferences & AI Chats
-- =============================================================================

CREATE TABLE IF NOT EXISTS branches (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  city              TEXT NOT NULL,
  warehouse_code    TEXT NOT NULL UNIQUE,
  manager_name      TEXT NOT NULL,
  source_system     TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id         TEXT,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS amu_groups (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL UNIQUE,
  description         TEXT NOT NULL DEFAULT '',
  is_system_built_in  BOOLEAN NOT NULL DEFAULT FALSE,
  base_role           TEXT NOT NULL,
  allowed_agents      TEXT[] NOT NULL DEFAULT '{}',
  permissions         JSONB NOT NULL DEFAULT '{}'::jsonb,
  allow_all_branches  BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_uid      TEXT
);

CREATE TABLE IF NOT EXISTS amu_user_assignments (
  uid                 TEXT PRIMARY KEY,
  email               TEXT NOT NULL UNIQUE,
  display_name        TEXT NOT NULL,
  role                TEXT NOT NULL,
  group_ids           TEXT[],
  invited_pending     BOOLEAN NOT NULL DEFAULT FALSE,
  branch_id           TEXT NOT NULL DEFAULT 'branch_addis_hq',
  allowed_branch_ids  TEXT[],
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  provisioned         BOOLEAN NOT NULL DEFAULT TRUE,
  version             INTEGER NOT NULL DEFAULT 1,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_uid      TEXT,
  last_change_reason  TEXT
);

CREATE INDEX IF NOT EXISTS idx_amu_user_email_lower ON amu_user_assignments (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_amu_user_branch ON amu_user_assignments (branch_id);
CREATE INDEX IF NOT EXISTS idx_amu_user_active ON amu_user_assignments (active) WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS amu_user_invitations (
  id                  TEXT PRIMARY KEY,
  email               TEXT NOT NULL,
  display_name        TEXT,
  group_ids           TEXT[] NOT NULL DEFAULT '{}',
  branch_id           TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  allowed_branch_ids  TEXT[],
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by_uid      TEXT NOT NULL,
  accepted_uid        TEXT REFERENCES amu_user_assignments(uid) ON DELETE SET NULL,
  reason              TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (email, status)
);

CREATE INDEX IF NOT EXISTS idx_amu_invitations_email_lower ON amu_user_invitations (LOWER(email));

CREATE TABLE IF NOT EXISTS amu_branch_assignments (
  user_uid            TEXT NOT NULL REFERENCES amu_user_assignments(uid) ON DELETE CASCADE,
  branch_id           TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE ON DELETE CASCADE,
  is_primary          BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_by_uid     TEXT,
  assigned_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_uid, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_amu_branch_assign_branch ON amu_branch_assignments (branch_id);

-- Singleton marker for one-time bootstrap admin lock (persists across restarts)
CREATE TABLE IF NOT EXISTS amu_auth_bootstrap_state (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  bootstrap_locked    BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at           TIMESTAMPTZ,
  locked_by_uid       TEXT
);

INSERT INTO amu_auth_bootstrap_state (id, bootstrap_locked)
VALUES (1, FALSE)
ON CONFLICT (id) DO NOTHING;

-- Append-only security audit log
CREATE TABLE IF NOT EXISTS amu_security_audit (
  id              TEXT PRIMARY KEY,
  timestamp       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_uid       TEXT NOT NULL,
  actor_email     TEXT NOT NULL,
  actor_role      TEXT NOT NULL,
  target_uid      TEXT,
  category        TEXT NOT NULL,
  action          TEXT NOT NULL,
  outcome         TEXT NOT NULL,
  path            TEXT NOT NULL,
  resource_id     TEXT,
  branch_id       TEXT,
  detail          TEXT NOT NULL,
  metadata        JSONB
);

CREATE INDEX IF NOT EXISTS idx_amu_audit_timestamp ON amu_security_audit (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_amu_audit_actor ON amu_security_audit (actor_uid, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_amu_audit_target ON amu_security_audit (target_uid, timestamp DESC) WHERE target_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_amu_audit_category ON amu_security_audit (category, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_amu_audit_branch ON amu_security_audit (branch_id, timestamp DESC) WHERE branch_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS amu_user_preferences (
  owner_uid               TEXT PRIMARY KEY,
  preferred_branch_id     TEXT,
  theme                   TEXT CHECK (theme IN ('light', 'system')),
  default_horizon_days    INTEGER CHECK (default_horizon_days IN (7, 30, 60, 90, 180)),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS amu_ai_conversations (
  id              TEXT PRIMARY KEY,
  owner_uid       TEXT NOT NULL,
  title           TEXT NOT NULL,
  module_context  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_amu_conv_owner ON amu_ai_conversations (owner_uid, updated_at DESC);

CREATE TABLE IF NOT EXISTS amu_ai_messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES amu_ai_conversations(id) ON DELETE CASCADE,
  owner_uid       TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL,
  tool_calls      TEXT[] NOT NULL DEFAULT '{}',
  citations       TEXT[] NOT NULL DEFAULT '{}',
  token_estimate  INTEGER,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_amu_msg_conv ON amu_ai_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_amu_msg_owner ON amu_ai_messages (owner_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS amu_advisory_drafts (
  id              TEXT PRIMARY KEY,
  owner_uid       TEXT NOT NULL,
  branch_id       TEXT NOT NULL,
  draft_type      TEXT NOT NULL CHECK (draft_type IN ('quotation', 'solution')),
  title           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'Draft',
  payload_json    TEXT NOT NULL,
  is_synthetic    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_amu_adv_draft_owner ON amu_advisory_drafts (owner_uid, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_amu_adv_draft_branch ON amu_advisory_drafts (branch_id);
