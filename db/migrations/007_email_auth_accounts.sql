-- Durable PostgreSQL storage for email/password sign-up accounts and
-- verification codes so registrations persist across restarts and deploys
-- on hosts with ephemeral filesystems (such as Render Free).

CREATE TABLE IF NOT EXISTS amu_email_accounts (
  uid                           TEXT PRIMARY KEY,
  email                         TEXT NOT NULL UNIQUE,
  display_name                  TEXT NOT NULL,
  department_id                 TEXT NOT NULL,
  password_salt                 TEXT NOT NULL,
  password_hash                 TEXT NOT NULL,
  email_verified                BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at                   TIMESTAMPTZ,
  verification_code_salt        TEXT,
  verification_code_hash        TEXT,
  verification_code_expires_at  TIMESTAMPTZ,
  verification_attempts         INTEGER NOT NULL DEFAULT 0,
  last_code_sent_at             TIMESTAMPTZ,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_amu_email_accounts_email_lower
  ON amu_email_accounts (LOWER(email));
