-- =============================================================================
-- AMU Post-Migration Least-Privilege Hardening (run as amu_migrator or superuser)
-- Executed automatically by `npm run db:migrate` when running as migration owner
-- and safe to run repeatedly in pgAdmin connected to 'amu_demo'.
--
-- Ensures the runtime 'amu_app' role:
--   - Has DML (SELECT, INSERT, UPDATE, DELETE) on operational tables only.
--   - Cannot run DDL (CREATE/DROP/ALTER) or TRUNCATE.
--   - Can only SELECT + INSERT on amu_security_audit (append-only).
--   - Can only SELECT on schema_migrations (read-only).
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amu_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO amu_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO amu_app';
    EXECUTE 'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO amu_app';

    IF to_regclass('public.amu_security_audit') IS NOT NULL THEN
      EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.amu_security_audit FROM amu_app';
      EXECUTE 'GRANT SELECT, INSERT ON TABLE public.amu_security_audit TO amu_app';
    END IF;

    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
      EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.schema_migrations FROM amu_app';
      EXECUTE 'GRANT SELECT ON TABLE public.schema_migrations TO amu_app';
    END IF;
  END IF;
END
$$;
