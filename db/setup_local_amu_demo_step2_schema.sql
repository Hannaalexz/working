-- =============================================================================
-- AMU Local PostgreSQL Bootstrap — Step 2 of 2 (pgAdmin-safe, NO \connect)
--
-- Connect pgAdmin Query Tool to the 'amu_demo' database (as 'postgres' or
-- 'amu_migrator') and execute once BEFORE running `npm run db:migrate`.
--
-- Sets schema ownership and default least-privilege grants so tables created
-- by 'amu_migrator' are accessible to 'amu_app' for normal DML only.
-- =============================================================================

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO amu_migrator;
GRANT ALL ON SCHEMA public TO amu_migrator;
GRANT USAGE ON SCHEMA public TO amu_app;

-- Default privileges for all future objects created by amu_migrator
ALTER DEFAULT PRIVILEGES FOR ROLE amu_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO amu_app;

ALTER DEFAULT PRIVILEGES FOR ROLE amu_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO amu_app;
