-- Security review 23 Nov 2026 (claude/security-audit-23-nov-2026.md).
--
-- Tables added since October came with Supabase's default grants: anon had
-- SELECT / INSERT / UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER on them.
-- Their RLS policies are for `authenticated` only, so anon read 0 rows and
-- every write was refused (proved, rolled back) — but one wrong policy later
-- would have opened them to anyone holding the public key. The September
-- hardening (20260929100000_security_hardening) removed these grants on the
-- older tables; this does the same for the newer ones, and stops new tables
-- in public from getting anon grants by default.
--
-- The app never calls the database as anon: every page needs a login.

REVOKE ALL ON TABLE
  public.companies,
  public.entry_machines,
  public.line_capacities,
  public.machine_runs,
  public.packed_skus,
  public.packing_machines,
  public.sku_forecasts,
  public.sku_orders,
  public.skus
FROM anon;

-- New tables created by the migration role (postgres) no longer grant anon
-- anything; a table that should be public must say so itself.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

-- public._packing_oee_backfill stays: it is the rollback record for the
-- packing-machine fault move of 19 Oct (see 20261019120000_packing_oee). RLS
-- on, no policy, no grants: locked to everyone but the owner.
