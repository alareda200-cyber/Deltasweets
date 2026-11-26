-- Maintenance › Fix & verify (monthly upgrade, December 2026).
--
-- One row = one action taken against a repeat fault on a line: what will be
-- done, by whom, by when, and the day it was done. Whether it worked is NOT
-- stored: the page works it out from maintenance_events (minutes a day before
-- vs after done_on), so the verdict always follows the fault log.
--
-- A fault is matched the way the Maintenance page groups faults: line_id +
-- fault_key = lower(trim(title)) (src/lib/maintenance-format.ts faultKey).
--
-- Who writes: admin, production and maintenance (Ala, 26 Nov 2026: "هنضيف
-- الصيانه"). Maintenance stays read-only everywhere else. Everyone active
-- reads. Company: the line's company (same RESTRICTIVE scope as
-- maintenance_events). anon gets nothing (security review 23 Nov 2026).
--
-- Rollback:
--   DROP TABLE public.fault_actions;
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261126120000';

CREATE TABLE public.fault_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.production_lines(id) ON DELETE CASCADE,
  fault_key text NOT NULL CHECK (fault_key = lower(btrim(fault_key)) AND length(fault_key) BETWEEN 1 AND 200),
  fault_title text NOT NULL CHECK (length(btrim(fault_title)) BETWEEN 1 AND 200),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 500),
  kind text NOT NULL DEFAULT 'repair'
    CHECK (kind IN ('adjust', 'repair', 'replace', 'clean', 'root_cause', 'other')),
  owner text CHECK (owner IS NULL OR length(owner) <= 120),
  due_on date,
  done_on date,
  note text CHECK (note IS NULL OR length(note) <= 1000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fault_actions_line_key_idx ON public.fault_actions(line_id, fault_key);
CREATE INDEX fault_actions_created_by_idx ON public.fault_actions(created_by);

CREATE TRIGGER fault_actions_updated_at
BEFORE UPDATE ON public.fault_actions
FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

REVOKE ALL ON public.fault_actions FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fault_actions TO authenticated;
GRANT ALL ON public.fault_actions TO service_role;
ALTER TABLE public.fault_actions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read fault actions" ON public.fault_actions
  FOR SELECT TO authenticated USING ((SELECT public.i_am_active()));
CREATE POLICY "insert fault actions" ON public.fault_actions
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.i_am_active()) AND (public.is_admin((SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.profiles
               WHERE profiles.id = (SELECT auth.uid())
                 AND profiles.role IN ('production', 'maintenance'))));
CREATE POLICY "update fault actions" ON public.fault_actions
  FOR UPDATE TO authenticated
  USING ((SELECT public.i_am_active()) AND (public.is_admin((SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.profiles
               WHERE profiles.id = (SELECT auth.uid())
                 AND profiles.role IN ('production', 'maintenance'))))
  WITH CHECK ((SELECT public.i_am_active()) AND (public.is_admin((SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.profiles
               WHERE profiles.id = (SELECT auth.uid())
                 AND profiles.role IN ('production', 'maintenance'))));
CREATE POLICY "delete fault actions" ON public.fault_actions
  FOR DELETE TO authenticated
  USING ((SELECT public.i_am_active()) AND (public.is_admin((SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.profiles
               WHERE profiles.id = (SELECT auth.uid())
                 AND profiles.role IN ('production', 'maintenance'))));
CREATE POLICY company_scope ON public.fault_actions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (line_id = ANY ((SELECT public.my_scope_line_ids())::uuid[]))
  WITH CHECK (line_id = ANY ((SELECT public.my_scope_line_ids())::uuid[]));

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261126120000', 'fault_actions') ON CONFLICT (version) DO NOTHING;
