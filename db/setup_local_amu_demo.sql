-- =============================================================================
-- AMU Local PostgreSQL Bootstrap — Step 1 of 2 (pgAdmin-safe, NO \gexec)
--
-- Connect pgAdmin Query Tool to the 'postgres' maintenance database as
-- user 'postgres', replace BOTH placeholder passwords below, then execute.
--
-- SAFETY:
--   - Does NOT touch mydb11 or any Odoo database.
--   - Creates two separate non-superuser roles:
--       1) amu_migrator : DDL / migration owner for amu_demo ONLY
--       2) amu_app      : Least-privilege runtime DML account for AMU
--   - Note: PostgreSQL does not allow CREATE DATABASE inside a DO block or
--     transaction; run statement (2) separately if pgAdmin wraps execution.
-- =============================================================================

-- (1) Create migration owner role and runtime application role (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amu_migrator') THEN
    CREATE ROLE amu_migrator
      WITH LOGIN
           NOSUPERUSER
           NOCREATEDB
           NOCREATEROLE
           NOREPLICATION
           PASSWORD 'CHANGE_ME_MIGRATOR_PASSWORD';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amu_app') THEN
    CREATE ROLE amu_app
      WITH LOGIN
           NOSUPERUSER
           NOCREATEDB
           NOCREATEROLE
           NOREPLICATION
           PASSWORD 'CHANGE_ME_APP_PASSWORD';
  END IF;
END
$$;

-- (2) Create isolated database owned by amu_migrator (run once, outside a txn).
--     If 'amu_demo' already exists, skip this line and run Step 2 SQL.
CREATE DATABASE amu_demo OWNER amu_migrator ENCODING 'UTF8';

-- (3) Lock down database-level CONNECT privileges (run after CREATE DATABASE)
REVOKE ALL ON DATABASE amu_demo FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE amu_demo TO amu_migrator;
GRANT CONNECT ON DATABASE amu_demo TO amu_app;
