-- Jammy capacity / utilization (Ala, 2 Dec 2026; mockup "Jammy Utilization").
--
-- Semi-finished capacity stays what it is: line_capacities (one figure per
-- line). Packing capacity is worked out per SKU from how it is packed:
--   - machine SKU on a Rovema → the forming tube it needs (packing_tubes); the
--     tubes of a size cap how many Rovemas run it at once;
--   - Pectin wrapped on the Twists → twist = 'mix' (all three at once) or
--     'single' (one); the wrapped pieces may then be bagged on a tube too;
--   - manual SKU (jar, box) → a manual pack (manual_packs): crew and rate.
-- packing_machines gets the share of its set speed it really runs at (from the
-- machine sheets), its shifts a day, and its group (rovema / offload / twist);
-- an offload machine (Rovema 5) is never counted as a bottleneck.
-- line_components and manpower_plan are references only: kept and edited in
-- Settings, not used in any calculation (Ala: "مرجع").
--
-- Writes: admins, like the rest of Settings › Packing. Reads: active users.
-- Company scope like skus (company_id) or packing_machines (line_id).
--
-- Rollback:
--   DROP TABLE public.manpower_plan, public.line_components;
--   ALTER TABLE public.skus DROP COLUMN pack_route, DROP COLUMN tube_id, DROP COLUMN twist,
--     DROP COLUMN bag_g, DROP COLUMN bags_per_carton, DROP COLUMN manual_pack_id;
--   DROP TABLE public.manual_packs, public.packing_tubes;
--   ALTER TABLE public.packing_machines DROP COLUMN pack_group, DROP COLUMN actual_pct,
--     DROP COLUMN shifts_per_day;
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261202120000';

-- ---------------------------------------------------------------- tubes
CREATE TABLE public.packing_tubes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_scope_company() REFERENCES public.companies(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  pack_group text NOT NULL DEFAULT 'rovema' CHECK (pack_group IN ('rovema', 'offload')),
  tube_count integer NOT NULL DEFAULT 1 CHECK (tube_count BETWEEN 0 AND 50),
  speed_per_min numeric NOT NULL CHECK (speed_per_min > 0 AND speed_per_min <= 5000),
  note text CHECK (note IS NULL OR length(note) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);

-- ---------------------------------------------------------------- manual packs
CREATE TABLE public.manual_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_scope_company() REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  units_per_carton numeric CHECK (units_per_carton IS NULL OR units_per_carton > 0),
  crew_size integer NOT NULL CHECK (crew_size BETWEEN 1 AND 100),
  cartons_per_min numeric NOT NULL CHECK (cartons_per_min > 0 AND cartons_per_min <= 100),
  max_crews integer CHECK (max_crews IS NULL OR max_crews BETWEEN 1 AND 50),
  note text CHECK (note IS NULL OR length(note) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

-- ---------------------------------------------------------------- SKU master
ALTER TABLE public.skus
  ADD COLUMN pack_route text CHECK (pack_route IN ('machine', 'manual')),
  ADD COLUMN tube_id uuid REFERENCES public.packing_tubes(id) ON DELETE SET NULL,
  ADD COLUMN twist text CHECK (twist IN ('mix', 'single')),
  ADD COLUMN bag_g numeric CHECK (bag_g IS NULL OR bag_g > 0),
  ADD COLUMN bags_per_carton numeric CHECK (bags_per_carton IS NULL OR bags_per_carton > 0),
  ADD COLUMN manual_pack_id uuid REFERENCES public.manual_packs(id) ON DELETE SET NULL;
CREATE INDEX skus_tube_id_idx ON public.skus(tube_id);
CREATE INDEX skus_manual_pack_id_idx ON public.skus(manual_pack_id);

-- ---------------------------------------------------------------- machines
ALTER TABLE public.packing_machines
  ADD COLUMN pack_group text CHECK (pack_group IN ('rovema', 'offload', 'twist')),
  ADD COLUMN actual_pct numeric CHECK (actual_pct IS NULL OR (actual_pct > 0 AND actual_pct <= 100)),
  ADD COLUMN shifts_per_day integer NOT NULL DEFAULT 3 CHECK (shifts_per_day BETWEEN 0 AND 3);

-- ---------------------------------------------------------------- references
CREATE TABLE public.line_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.production_lines(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  capacity numeric CHECK (capacity IS NULL OR capacity >= 0),
  unit text CHECK (unit IS NULL OR length(unit) <= 60),
  note text CHECK (note IS NULL OR length(note) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX line_components_line_idx ON public.line_components(line_id);

CREATE TABLE public.manpower_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_scope_company() REFERENCES public.companies(id) ON DELETE CASCADE,
  shift text NOT NULL CHECK (shift IN ('A', 'B', 'C')),
  area text NOT NULL CHECK (length(btrim(area)) BETWEEN 1 AND 120),
  workers integer CHECK (workers IS NULL OR workers BETWEEN 0 AND 1000),
  can_move boolean,
  note text CHECK (note IS NULL OR length(note) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- grants + RLS
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['packing_tubes', 'manual_packs', 'line_components', 'manpower_plan'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "read %1$s" ON public.%1$I FOR SELECT TO authenticated USING ((SELECT public.i_am_active()))', t);
    EXECUTE format('CREATE POLICY "admin insert %1$s" ON public.%1$I FOR INSERT TO authenticated WITH CHECK ((SELECT public.i_am_active()) AND public.is_admin((SELECT auth.uid())))', t);
    EXECUTE format('CREATE POLICY "admin update %1$s" ON public.%1$I FOR UPDATE TO authenticated USING ((SELECT public.i_am_active()) AND public.is_admin((SELECT auth.uid()))) WITH CHECK ((SELECT public.i_am_active()) AND public.is_admin((SELECT auth.uid())))', t);
    EXECUTE format('CREATE POLICY "admin delete %1$s" ON public.%1$I FOR DELETE TO authenticated USING ((SELECT public.i_am_active()) AND public.is_admin((SELECT auth.uid())))', t);
  END LOOP;
END $$;

CREATE POLICY company_scope ON public.packing_tubes AS RESTRICTIVE FOR ALL TO authenticated
  USING (company_id = (SELECT public.my_scope_company()))
  WITH CHECK (company_id = (SELECT public.my_scope_company()));
CREATE POLICY company_scope ON public.manual_packs AS RESTRICTIVE FOR ALL TO authenticated
  USING (company_id = (SELECT public.my_scope_company()))
  WITH CHECK (company_id = (SELECT public.my_scope_company()));
CREATE POLICY company_scope ON public.manpower_plan AS RESTRICTIVE FOR ALL TO authenticated
  USING (company_id = (SELECT public.my_scope_company()))
  WITH CHECK (company_id = (SELECT public.my_scope_company()));
CREATE POLICY company_scope ON public.line_components AS RESTRICTIVE FOR ALL TO authenticated
  USING (line_id = ANY ((SELECT public.my_scope_line_ids())::uuid[]))
  WITH CHECK (line_id = ANY ((SELECT public.my_scope_line_ids())::uuid[]));

-- A SKU's tube / manual pack must belong to the SKU's company.
CREATE OR REPLACE FUNCTION public.tg_skus_pack_company()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.tube_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.packing_tubes t WHERE t.id = NEW.tube_id AND t.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'tube belongs to another company';
  END IF;
  IF NEW.manual_pack_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.manual_packs m WHERE m.id = NEW.manual_pack_id AND m.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'manual pack belongs to another company';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skus_pack_company BEFORE INSERT OR UPDATE OF tube_id, manual_pack_id, company_id
  ON public.skus FOR EACH ROW EXECUTE FUNCTION public.tg_skus_pack_company();

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('20261202120000', 'capacity_master') ON CONFLICT (version) DO NOTHING;
