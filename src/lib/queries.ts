import { queryOptions } from "@tanstack/react-query";
import type { PostgrestError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { iso } from "@/lib/date-utils";
import type { FaultAction } from "@/lib/fault-actions";

// PostgREST caps every un-ranged request at the project's db-max-rows and
// returns the truncated page with no error. Any query over a table that
// grows without bound must page explicitly, or it silently starts lying
// once the table crosses the cap — which is how four open faults became
// "no open faults" on the Dashboard.
const PAGE = 1000;
export async function selectAllRows<T>(
  build: () => {
    range: (
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>;
  },
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    const page = data ?? [];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

export interface ProductionLine {
  id: string;
  name: string;
  code: string | null;
  color: string;
  sort_order: number;
  is_active: boolean;
  /** The unit making is also counted in (e.g. "pallets"); null = kg only. */
  making_count_unit: string | null;
  /** The line's making OEE in kg or in making_count_unit (Settings › Lines).
   * Missing before 20261019120000_packing_oee. */
  oee_basis?: "kg" | "count";
  /** Jammy, Delta… The database only returns the lines of the company in view. */
  company_id: string;
}

export interface LineFieldDef {
  id: string;
  line_id: string;
  field_key: string;
  label: string;
  section: "making" | "packing" | "downtime" | "rework" | "extra";
  unit: string;
  default_value: number | null;
  sort_order: number;
}

export interface DowntimeReason {
  id: string;
  line_id: string | null;
  name: string;
  code: string | null;
  area: string;
  production_area_id: string | null;
  department_id: string | null;
  downtime_type_id: string | null;
  severity_id: string | null;
  is_active: boolean;
}

// Classification fields (department_id/downtime_type_id/severity_id/production_area_id)
// are resolved through the reason's own record via the embedded select in
// entryDowntimesQuery below — they are never duplicated onto entry_downtimes
// itself, so a reason's classification can be corrected in Settings without
// having to touch historical entries.
export interface EntryDowntime {
  id: string;
  entry_id: string;
  reason_id: string | null;
  reason_name: string;
  area: string;
  minutes: number;
  department_id: string | null;
  downtime_type_id: string | null;
  severity_id: string | null;
  production_area_id: string | null;
  // Distinguishes rows synthesized from maintenance_events (see
  // maintenanceEventsAsDowntimes) from real entry_downtimes rows — "entry"
  // rows omit this in older callers, so treat undefined as "entry".
  source?: "entry" | "maintenance";
  // Display-only override for the "Severity" slot on maintenance-derived
  // rows, sourced from maintenance_events.severity_label — a free-text
  // field (no master-data list, unlike severity_id) — so it's carried here
  // rather than resolved via severity_id like a real entry_downtimes row.
  severity_label?: string;
  // Whether the linked downtime_reasons row is still active in Settings.
  // A reason retired from Settings (e.g. a defunct "Preventive
  // Maintenance" bucket) stays on old entry_downtimes rows for historical
  // integrity, but shouldn't count in live downtime analysis (Pareto
  // chart, Top Reasons, KPI totals) — consumers should treat
  // `is_active === false` as "hide this row". null means there's no linked
  // reason to check (or, for source: "maintenance" rows, doesn't apply —
  // those are always set true, never hidden by this rule).
  is_active: boolean | null;
  // Local calendar date (YYYY-MM-DD, see date-utils.iso) the underlying
  // event occurred on. Only set for source: "maintenance" rows — real
  // entry_downtimes rows don't carry their own date here (callers instead
  // match entry_id against the already-fetched daily_entries), and
  // entry_id on a maintenance-derived row is the maintenance_events row's
  // own id, not a daily_entries id, so it can't be used the same way.
  event_date?: string;
  // Aggregated label ("Mechanical Maintenance" / "Electrical Maintenance")
  // for the overall Pareto chart (DowntimeSection), which groups by this
  // instead of reason_name for source: "maintenance" rows so every
  // mechanical (or electrical) event rolls into one bar there. reason_name
  // itself stays the per-event title — MaintenanceDowntimeCard's own
  // chart/Top Reasons list groups by reason_name, not this, so the
  // per-servo detail (Servo 1004, Servo 1002, ...) is unaffected. Undefined
  // for real entry_downtimes rows, which have no type to aggregate by.
  pareto_reason_name?: string;
}

export interface ProductionArea {
  id: string;
  name: string;
  code: string | null;
  display_order: number;
  is_active: boolean;
}

export interface AreaOwner {
  id: string;
  name: string;
  code: string | null;
  employee_id: string | null;
  department: string | null;
  department_id: string | null;
  is_active: boolean;
}

export interface EntryAreaOwner {
  id: string;
  entry_id: string;
  production_area_id: string;
  owner_id: string | null;
  performance_score: number | null;
}

export interface DepartmentCategory {
  id: string;
  code: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  department_category_id: string | null;
  display_order: number;
  is_active: boolean;
}

// The WHY behind a fault — distinct from a maintenance_events.title, which
// only names the component touched ("Servo 1003"). A catalogue like
// Department/DowntimeType above, not a free-text field, so it can be
// corrected in Settings without touching every event that used it. See
// 20260909120000_root_causes.sql for why this exists and why it is never
// back-filled onto historical events.
export interface RootCause {
  id: string;
  name: string;
  // Nullable — unlike Department/DowntimeType/SeverityLevel above, a code
  // isn't required to save a cause (root_causes.code has no NOT NULL
  // constraint; only name is required and case-insensitively unique).
  code: string | null;
  description: string | null;
  is_active: boolean;
  sort_order: number;
}

export interface DowntimeType {
  id: string;
  code: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface SeverityLevel {
  id: string;
  code: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

// Standalone master-data list of maintenance staff, assignable to
// maintenance_events via technician_ids — deliberately not filtered to
// is_active here (unlike ProductionArea/AreaOwner/etc. above) because the
// Settings page needs to see and re-activate inactive technicians too;
// callers that only want assignable staff (the Maintenance page's
// multi-select) filter client-side instead.
export interface Technician {
  id: string;
  name: string;
  role: "Technician" | "Engineer" | "Supervisor" | "Operator" | null;
  department: "Mechanical" | "Electrical" | "Production" | null;
  is_active: boolean;
  created_at: string;
}

export interface DailyEntry {
  id: string;
  line_id: string;
  entry_date: string;
  shift: string;
  supervisor: string | null;
  operator: string | null;
  comments: string | null;
  making_plan: number;
  making_actual: number;
  /** Making in the line's count unit (pallets, pcs…); null = not counted. */
  making_plan_count: number | null;
  making_actual_count: number | null;
  packing_plan: number;
  packing_actual: number;
  available_min: number;
  downtime_min: number;
  rework_cooking: number;
  rework_making: number;
  rework_packing: number;
  /** Made but not packed yet, kg (20261019120000_packing_oee). */
  wip_kg?: number;
  custom_fields: Record<string, number | string>;
  created_at: string;
  updated_at: string;
}

export const linesQuery = queryOptions({
  queryKey: ["lines"],
  queryFn: async (): Promise<ProductionLine[]> => {
    const { data, error } = await supabase.from("production_lines").select("*").order("sort_order");
    if (error) throw error;
    return data as ProductionLine[];
  },
});

export const reasonsQuery = queryOptions({
  queryKey: ["reasons"],
  queryFn: async (): Promise<DowntimeReason[]> => {
    const { data, error } = await supabase
      .from("downtime_reasons")
      .select("*")
      .eq("is_active", true)
      .order("name");
    if (error) throw error;
    return data as DowntimeReason[];
  },
});

export const productionAreasQuery = queryOptions({
  queryKey: ["production-areas"],
  queryFn: async (): Promise<ProductionArea[]> => {
    const { data, error } = await supabase
      .from("production_areas")
      .select("*")
      .eq("is_active", true)
      .order("display_order");
    if (error) throw error;
    return data as ProductionArea[];
  },
});

export const areaOwnersQuery = queryOptions({
  queryKey: ["area-owners"],
  queryFn: async (): Promise<AreaOwner[]> => {
    const { data, error } = await supabase
      .from("area_owners")
      .select("*")
      .eq("is_active", true)
      .order("name");
    if (error) throw error;
    return data as AreaOwner[];
  },
});

export const departmentCategoriesQuery = queryOptions({
  queryKey: ["department-categories"],
  queryFn: async (): Promise<DepartmentCategory[]> => {
    const { data, error } = await supabase
      .from("department_categories")
      .select("*")
      .eq("is_active", true)
      .order("display_order");
    if (error) throw error;
    return data as DepartmentCategory[];
  },
});

export const departmentsQuery = queryOptions({
  queryKey: ["departments"],
  queryFn: async (): Promise<Department[]> => {
    const { data, error } = await supabase
      .from("departments")
      .select("*")
      .eq("is_active", true)
      .order("display_order");
    if (error) throw error;
    return data as Department[];
  },
});

// Not filtered to is_active — same reasoning as techniciansQuery above: the
// Settings card needs to see every cause (including a deactivated one) to
// manage it, and the event dialogs need to know which are still active vs.
// only kept selectable because they're already assigned to the event being
// edited. Callers that just want assignable causes filter client-side.
export const rootCausesQuery = () =>
  queryOptions({
    queryKey: ["root-causes"],
    queryFn: async (): Promise<RootCause[]> => {
      const { data, error } = await supabase
        .from("root_causes")
        .select("*")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return data as RootCause[];
    },
  });

export const downtimeTypesQuery = queryOptions({
  queryKey: ["downtime-types"],
  queryFn: async (): Promise<DowntimeType[]> => {
    const { data, error } = await supabase
      .from("downtime_types")
      .select("*")
      .eq("is_active", true)
      .order("display_order");
    if (error) throw error;
    return data as DowntimeType[];
  },
});

export const severityLevelsQuery = queryOptions({
  queryKey: ["severity-levels"],
  queryFn: async (): Promise<SeverityLevel[]> => {
    const { data, error } = await supabase
      .from("severity_levels")
      .select("*")
      .eq("is_active", true)
      .order("display_order");
    if (error) throw error;
    return data as SeverityLevel[];
  },
});

export const techniciansQuery = queryOptions({
  queryKey: ["technicians"],
  queryFn: async (): Promise<Technician[]> => {
    const { data, error } = await supabase.from("technicians").select("*").order("name");
    if (error) throw error;
    return data as Technician[];
  },
});

export const fieldsQuery = (lineId: string | null) =>
  queryOptions({
    queryKey: ["fields", lineId],
    enabled: !!lineId,
    queryFn: async (): Promise<LineFieldDef[]> => {
      if (!lineId) return [];
      const { data, error } = await supabase
        .from("line_field_definitions")
        .select("*")
        .eq("line_id", lineId)
        .order("sort_order");
      if (error) throw error;
      return data as LineFieldDef[];
    },
  });

export interface EntryHistoryRow extends DailyEntry {
  production_lines: { name: string } | null;
}

// Entry History needs entries across ALL lines (unlike entriesQuery, which
// is scoped to one line for the Dashboard) — reuses the same embedded-select
// join pattern already used in entryDowntimesQuery.
export const allEntriesQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ["all-entries", from, to],
    queryFn: async (): Promise<EntryHistoryRow[]> => {
      const { data, error } = await supabase
        .from("daily_entries")
        .select("*, production_lines(name)")
        .gte("entry_date", from)
        .lte("entry_date", to)
        .order("entry_date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as EntryHistoryRow[];
    },
  });

// Same two-step "fetch children for a known set of entry ids" shape already
// used by entryDowntimesQuery/entryAreaOwnersQuery — reused here to compute
// each row's Average Performance Score in the history table.
export const entryAreaOwnersForEntriesQuery = (entryIds: string[]) =>
  queryOptions({
    queryKey: ["entry-area-owners-for-entries", entryIds.slice().sort().join(",")],
    enabled: entryIds.length > 0,
    queryFn: async (): Promise<EntryAreaOwner[]> => {
      if (entryIds.length === 0) return [];
      const { data, error } = await supabase
        .from("entry_area_owners")
        .select("*")
        .in("entry_id", entryIds);
      if (error) throw error;
      return (data ?? []) as EntryAreaOwner[];
    },
  });

export const entriesQuery = (lineId: string | null, from: string, to: string) =>
  queryOptions({
    queryKey: ["entries", lineId, from, to],
    enabled: !!lineId,
    queryFn: async (): Promise<DailyEntry[]> => {
      if (!lineId) return [];
      const { data, error } = await supabase
        .from("daily_entries")
        .select("*")
        .eq("line_id", lineId)
        .gte("entry_date", from)
        .lte("entry_date", to)
        .order("entry_date");
      if (error) throw error;
      return (data ?? []) as DailyEntry[];
    },
  });

// Every line's entries over a date range — the Dashboard's "vs usual" cards
// compare each line with its own usual, whichever line is being viewed.
export const allLinesEntriesQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ["entries-all-lines", from, to],
    queryFn: async (): Promise<DailyEntry[]> => {
      const data = await selectAllRows(() =>
        supabase
          .from("daily_entries")
          .select("*")
          .gte("entry_date", from)
          .lte("entry_date", to)
          .order("entry_date")
          .order("id"),
      );
      return data as DailyEntry[];
    },
  });

// Takes entry IDs already fetched by entriesQuery instead of re-querying
// daily_entries for the same line_id/date range — avoids a duplicate round trip.
export const entryDowntimesForEntriesQuery = (entryIds: string[]) =>
  queryOptions({
    queryKey: ["entry-downtimes-for-entries", entryIds.slice().sort().join(",")],
    enabled: entryIds.length > 0,
    queryFn: async (): Promise<EntryDowntime[]> => {
      if (entryIds.length === 0) return [];
      // Resolve each downtime's classification (department/type/severity/production area)
      // through its reason via an embedded select — same single round trip,
      // no separate lookup query, no N+1.
      const data = await selectAllRows(() =>
        supabase
          .from("entry_downtimes")
          .select(
            "*, downtime_reasons(department_id, downtime_type_id, severity_id, production_area_id, is_active)",
          )
          .in("entry_id", entryIds),
      );
      return data.map((row: any) => ({
        id: row.id,
        entry_id: row.entry_id,
        reason_id: row.reason_id,
        reason_name: row.reason_name,
        area: row.area,
        minutes: row.minutes,
        department_id: row.downtime_reasons?.department_id ?? null,
        downtime_type_id: row.downtime_reasons?.downtime_type_id ?? null,
        severity_id: row.downtime_reasons?.severity_id ?? null,
        production_area_id: row.downtime_reasons?.production_area_id ?? null,
        is_active: row.downtime_reasons?.is_active ?? null,
        source: "entry" as const,
      }));
    },
  });

export type MaintenanceType = "mechanical" | "electrical" | "preventive" | "refrigeration";
export type MaintenanceStatus = "open" | "in_progress" | "resolved";

export interface MaintenanceEvent {
  id: string;
  line_id: string | null;
  type: MaintenanceType;
  title: string;
  description: string | null;
  status: MaintenanceStatus;
  started_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  created_by: string | null;
  created_at: string;
  // False = the fault happened but the line kept producing (work done in
  // parallel, or a jam cleared by hand without stopping the run). Excluded
  // from downtime totals; still counted in event counts, MTBF and
  // repeat-failure rate — see 20260901100000_maintenance_events_stops_line.sql.
  stops_line: boolean;
  // Free text, no master-data list — see
  // 20260804220000_maintenance_events_severity.sql.
  severity_label: string | null;
  // Deprecated free-text technician name — superseded by technician_ids
  // below (see 20260809120000_technicians.sql). Left populated on
  // historical rows but no longer written to by the create/edit forms.
  technician: string | null;
  // Who actually did the work, which may differ from created_by (whoever
  // was logged in when the event was entered). References technicians.id.
  technician_ids: string[];
  // Resolved from technician_ids against the technicians table by
  // maintenanceEventsQuery below — PostgREST can't embed a relation over a
  // uuid[] column, so this is joined client-side in the query itself
  // (once, here) rather than duplicated in every caller that displays
  // names. Omits any id whose technician has since been deleted.
  technician_names: string[];
  production_lines: { name: string } | null;
  // Embedded (not a separate batch query) so the events table can show a
  // notes preview per row without an N+1 fetch — ordered oldest-first so
  // callers wanting "the first note" can just read index 0.
  maintenance_notes: { note: string; created_at: string }[];
  // Null whenever the viewer's role can't read another user's profiles row
  // (see "Users can read own profile" / "Admins can read all profiles" in
  // 20260707145601_auth_and_roles.sql) — not an error, just degrades the
  // "Closed by" display to "—" for non-admin viewers of someone else's
  // resolution.
  resolved_by_profile: { display_name: string | null; email: string } | null;
  // References maintenance_stoppages.id — set when this event was logged as
  // (or later added to) part of a multi-event stoppage rather than a
  // standalone failure. See MaintenanceStoppage and
  // 20260810120000_maintenance_stoppages.sql.
  stoppage_id: string | null;
  // References root_causes.id — WHY the fault happened, as distinct from
  // `title` (WHICH component). Optional and almost always null on existing
  // rows: see 20260909120000_root_causes.sql for why classification is
  // forward-only from app_settings.root_cause_tracking_start_date, never
  // back-filled.
  root_cause_id: string | null;
  // References packing_machines.id — a fault that stopped ONE packing machine
  // (Rovema 2, Twist 3…), not the line: stops_line is false and it is never
  // part of a stoppage. It lowers that machine's availability in the packing
  // OEE only. See 20261019120000_packing_oee.sql.
  machine_id: string | null;
}

export interface MaintenanceStoppage {
  id: string;
  line_id: string | null;
  started_at: string;
  // Auto-derived from member events by syncStoppageAggregate — never set
  // directly by the UI (there's no "resolve this stoppage" control; it
  // resolves itself once every member event does). Null while open/in
  // progress, or while the stoppage has no member events yet.
  resolved_at: string | null;
  status: MaintenanceStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  production_lines: { name: string } | null;
}

export interface MaintenanceNote {
  id: string;
  event_id: string;
  note: string;
  created_by: string | null;
  created_at: string;
}

// started_at is timestamptz, not date — a bare "YYYY-MM-DD" string is read by
// Postgres as midnight UTC (03:00 Cairo), which both shifts the start bound
// and silently excludes the whole of the "to" day. Build explicit local-day
// boundaries instead and use an exclusive upper bound.
function localDayStartISO(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}
function localDayEndExclusiveISO(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d + 1, 0, 0, 0, 0).toISOString();
}

// The reliability window's start as epoch ms, built the same local-day way
// maintenanceMetricsQuery bounds its fetch. Null when no window is declared.
// Exported so page-side MTBF/MTTR math (which runs on already-fetched,
// filter-scoped events) excludes exactly the same events the query does —
// otherwise the page shows two MTBFs from two different observation windows.
export function reliabilityWindowStartMs(
  reliabilityStartDate: string | null | undefined,
): number | null {
  if (!reliabilityStartDate) return null;
  return new Date(localDayStartISO(reliabilityStartDate)).getTime();
}

// Shared base select for both maintenanceEventsQuery and
// openMaintenanceEventsQuery below, so MaintenanceEvent stays one shape
// (same columns, same technicians join) instead of the two queries
// silently drifting apart. The "*" already returns root_cause_id with every
// row — no separate embed needed; callers resolve it against rootCausesQuery
// client-side the same way EventDetailDialog resolves technician_ids.
function maintenanceEventsSelect() {
  return supabase
    .from("maintenance_events")
    .select(
      "*, production_lines(name), maintenance_notes(note, created_at), resolved_by_profile:profiles!resolved_by(display_name, email)",
    )
    .order("started_at", { ascending: false })
    .order("created_at", { foreignTable: "maintenance_notes", ascending: true });
}

// Resolves technician_ids against the technicians table client-side —
// PostgREST can't embed a relation over a uuid[] column. Shared so the join
// logic exists once regardless of which query fetched the rows.
function withTechnicianNames(
  rows: (MaintenanceEvent & { technician_ids: string[] })[],
  techs: { id: string; name: string }[] | null,
): MaintenanceEvent[] {
  const technicianNameById = new Map((techs ?? []).map((t) => [t.id, t.name]));
  return rows.map((row) => ({
    ...row,
    technician_names: row.technician_ids
      .map((id) => technicianNameById.get(id))
      .filter((name): name is string => Boolean(name)),
  }));
}

export const maintenanceEventsQuery = (
  lineId?: string | null,
  type?: MaintenanceType | null,
  status?: MaintenanceStatus | null,
  from?: string | null,
  to?: string | null,
) =>
  queryOptions({
    queryKey: ["maintenance-events", lineId, type, status, from, to],
    queryFn: async (): Promise<MaintenanceEvent[]> => {
      const buildQuery = () => {
        let query = maintenanceEventsSelect();
        if (lineId) query = query.eq("line_id", lineId);
        if (type) query = query.eq("type", type);
        if (status) query = query.eq("status", status);
        if (from) query = query.gte("started_at", localDayStartISO(from));
        if (to) query = query.lt("started_at", localDayEndExclusiveISO(to));
        return query;
      };
      // Run alongside the events query, not after it — the technicians
      // table is tiny and this keeps the roundtrip parallel instead of
      // serial.
      const [data, { data: techs, error: techsError }] = await Promise.all([
        selectAllRows(buildQuery),
        supabase.from("technicians").select("id, name"),
      ]);
      if (techsError) throw techsError;
      const rows = data as unknown as (MaintenanceEvent & { technician_ids: string[] })[];
      return withTechnicianNames(rows, techs);
    },
  });

// Open faults are what the Dashboard and the KPI cards are FOR, and there
// are only ever a handful. Asking the server for them directly means they
// can never be lost to a row cap, whatever happens to the table's size.
export const openMaintenanceEventsQuery = (lineId?: string | null) =>
  queryOptions({
    queryKey: ["maintenance-events-open", lineId],
    queryFn: async (): Promise<MaintenanceEvent[]> => {
      const buildQuery = () => {
        let query = maintenanceEventsSelect().in("status", ["open", "in_progress"]);
        if (lineId) query = query.eq("line_id", lineId);
        return query;
      };
      const [data, { data: techs, error: techsError }] = await Promise.all([
        selectAllRows(buildQuery),
        supabase.from("technicians").select("id, name"),
      ]);
      if (techsError) throw techsError;
      const rows = data as unknown as (MaintenanceEvent & { technician_ids: string[] })[];
      return withTechnicianNames(rows, techs);
    },
  });

// Full stoppage list, optionally scoped to a line — no date filter (mirrors
// maintenanceMetricsQuery's "lifetime" reasoning: callers that need a
// specific stoppage's window read it off the row itself via started_at/
// resolved_at, not off this query's own filters).
export const maintenanceStoppagesQuery = (lineId?: string | null) =>
  queryOptions({
    queryKey: ["maintenance-stoppages", lineId],
    queryFn: async (): Promise<MaintenanceStoppage[]> => {
      const data = await selectAllRows(() => {
        let query = supabase
          .from("maintenance_stoppages")
          .select("*, production_lines(name)")
          .order("started_at", { ascending: false });
        if (lineId) query = query.eq("line_id", lineId);
        return query;
      });
      return data as unknown as MaintenanceStoppage[];
    },
  });

// Single stoppage row, live-refetchable by id — backs StoppageDialog's
// "detail" view once a stoppage has been created, so its status/resolved_at
// (kept current by syncStoppageAggregate below) stay visible as member
// events are added/resolved without the dialog holding a stale local copy.
export const maintenanceStoppageQuery = (stoppageId: string | null) =>
  queryOptions({
    queryKey: ["maintenance-stoppage", stoppageId],
    enabled: !!stoppageId,
    queryFn: async (): Promise<MaintenanceStoppage | null> => {
      if (!stoppageId) return null;
      const { data, error } = await supabase
        .from("maintenance_stoppages")
        .select("*, production_lines(name)")
        .eq("id", stoppageId)
        .single();
      if (error) throw error;
      return data as unknown as MaintenanceStoppage;
    },
  });

// Lightweight member-event list for StoppageDialog's "Events in this
// stoppage" section — deliberately not the full MaintenanceEvent shape (no
// notes/technicians/resolved_by embed) since this list only needs to show
// what's already there and its status, not support full editing (editing a
// member event happens through the normal EventDetailDialog, opened from the
// main events table like any other event).
export interface StoppageMemberEvent {
  id: string;
  type: MaintenanceType;
  title: string;
  status: MaintenanceStatus;
  started_at: string;
  resolved_at: string | null;
}

export const stoppageEventsQuery = (stoppageId: string | null) =>
  queryOptions({
    queryKey: ["maintenance-stoppage-events", stoppageId],
    enabled: !!stoppageId,
    queryFn: async (): Promise<StoppageMemberEvent[]> => {
      if (!stoppageId) return [];
      const { data, error } = await supabase
        .from("maintenance_events")
        .select("id, type, title, status, started_at, resolved_at")
        .eq("stoppage_id", stoppageId)
        .order("started_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as StoppageMemberEvent[];
    },
  });

// Recomputes and persists a stoppage's status/resolved_at from its current
// member events — there's no DB trigger for this (this table follows the
// rest of the app in keeping derived state in application code, not
// Postgres), so every mutation that can change a member event's
// status/resolved_at, or add/remove a member, must call this afterward.
// Callers: MaintenancePage's insertEvent (new member added),
// EventDetailDialog's save/delete (member status changed or member removed).
//
// Resolved (with resolved_at = the latest member's resolved_at) only when
// EVERY member is resolved; in_progress if at least one member has started
// work; open otherwise — including when the stoppage has no members left,
// which resets resolved_at to null rather than leaving it stale.
export async function syncStoppageAggregate(stoppageId: string): Promise<void> {
  const { data, error } = await supabase
    .from("maintenance_events")
    .select("status, resolved_at")
    .eq("stoppage_id", stoppageId);
  if (error) throw error;
  const members = (data ?? []) as { status: MaintenanceStatus; resolved_at: string | null }[];

  let status: MaintenanceStatus = "open";
  let resolvedAt: string | null = null;
  if (members.length > 0) {
    if (members.every((m) => m.status === "resolved")) {
      status = "resolved";
      resolvedAt =
        members
          .map((m) => m.resolved_at)
          .filter((v): v is string => !!v)
          .sort()
          .at(-1) ?? null;
    } else if (members.some((m) => m.status === "in_progress" || m.status === "resolved")) {
      status = "in_progress";
    }
  }

  const { error: updateError } = await supabase
    .from("maintenance_stoppages")
    .update({ status, resolved_at: resolvedAt })
    .eq("id", stoppageId);
  if (updateError) throw updateError;
}

// Which type "wins" a multi-event stoppage for classification/display
// purposes (the Dashboard Pareto chart, the /maintenance PDF report's
// Stoppages summary) — most-represented type among its member events. Ties
// default to mechanical (checked first below), including the
// all-equal-counts case.
export function majorityMaintenanceType(events: { type: MaintenanceType }[]): MaintenanceType {
  const counts: Record<MaintenanceType, number> = {
    mechanical: 0,
    electrical: 0,
    preventive: 0,
    refrigeration: 0,
  };
  for (const e of events) counts[e.type]++;
  let winner: MaintenanceType = "mechanical";
  for (const t of ["electrical", "preventive", "refrigeration"] as const) {
    if (counts[t] > counts[winner]) winner = t;
  }
  return winner;
}

// A stoppage's own window (started_at → resolved_at, or now while still
// open/in-progress) — independent of any single member event's own
// started_at/resolved_at. See maintenanceEventsAsDowntimes below for why
// this matters (double-counting avoidance).
export function stoppageDurationMinutes(stoppage: MaintenanceStoppage): number {
  const startedMs = new Date(stoppage.started_at).getTime();
  const endMs =
    stoppage.status === "resolved" && stoppage.resolved_at
      ? new Date(stoppage.resolved_at).getTime()
      : Date.now();
  return Math.max(0, (endMs - startedMs) / 60_000);
}

// Per-event duration in minutes — resolved events run until resolved_at,
// still-open/in-progress events run the clock to now. Private to this
// module; callers elsewhere (src/routes/maintenance.tsx,
// MaintenanceDowntimeCard.tsx) keep their own copy for their own display
// needs — this one only backs the stoppage-grouping helpers below.
function eventDurationMinutes(e: MaintenanceEvent): number {
  const startedMs = new Date(e.started_at).getTime();
  const endMs =
    e.status === "resolved" && e.resolved_at ? new Date(e.resolved_at).getTime() : Date.now();
  return Math.max(0, (endMs - startedMs) / 60_000);
}

export interface StoppageGroup {
  stoppageId: string;
  stoppage: MaintenanceStoppage;
  members: MaintenanceEvent[];
  majorityType: MaintenanceType;
  longestMember: MaintenanceEvent;
}

// Groups events sharing a stoppage_id against their parent stoppage row,
// with the majority type and longest-duration member already resolved for
// each group — the shared prep step for anywhere that needs "one answer per
// real-world outage" instead of "one answer per member event" (this file's
// own maintenanceEventsAsDowntimes, and /maintenance's Total Downtime / Top
// Losses / PDF report aggregates via collapseStoppageEvents below). Members
// whose stoppage_id has no matching row in `stoppages` (stale cache) come
// back separately in `ungroupedMembers` instead of being silently dropped —
// callers should treat those as standalone events.
export function groupEventsByStoppage(
  events: MaintenanceEvent[],
  stoppages: MaintenanceStoppage[],
): { groups: StoppageGroup[]; ungroupedMembers: MaintenanceEvent[] } {
  const stoppageGroups = new Map<string, MaintenanceEvent[]>();
  for (const e of events) {
    if (!e.stoppage_id) continue;
    const arr = stoppageGroups.get(e.stoppage_id);
    if (arr) arr.push(e);
    else stoppageGroups.set(e.stoppage_id, [e]);
  }
  const stoppageById = new Map(stoppages.map((s) => [s.id, s]));

  const groups: StoppageGroup[] = [];
  const ungroupedMembers: MaintenanceEvent[] = [];
  for (const [stoppageId, members] of stoppageGroups) {
    const stoppage = stoppageById.get(stoppageId);
    if (!stoppage) {
      ungroupedMembers.push(...members);
      continue;
    }
    // Longest-duration member "represents" the group for display purposes
    // (e.g. "Conveyor belt jam" beats a generic type label) — ties keep the
    // first member encountered.
    const longestMember = members.reduce(
      (longest, e) => (eventDurationMinutes(e) > eventDurationMinutes(longest) ? e : longest),
      members[0],
    );
    groups.push({
      stoppageId,
      stoppage,
      members,
      majorityType: majorityMaintenanceType(members),
      longestMember,
    });
  }
  return { groups, ungroupedMembers };
}

// Collapses maintenance_events sharing a stoppage_id into one representative
// event per stoppage, using the stoppage's own window (started_at/
// resolved_at/status — see stoppageDurationMinutes) instead of each member's
// own — so a multi-event stoppage counts once, not once per member, in any
// sum/count built from the result. Standalone (non-stoppage) events pass
// through unchanged. Used by /maintenance's Total Downtime, Top Losses, and
// PDF report aggregates (src/routes/maintenance.tsx) — those previously
// summed every member event's own duration, double- (or triple-, ...)
// counting the same physical outage. Not used by maintenanceEventsAsDowntimes
// below, which needs different per-field rules for its EntryDowntime shape
// (e.g. no single severity_label for a multi-event stoppage) — it calls
// groupEventsByStoppage directly instead and builds its own row shape
// around the group.
export function collapseStoppageEvents(
  events: MaintenanceEvent[],
  stoppages: MaintenanceStoppage[],
): MaintenanceEvent[] {
  const standalone = events.filter((e) => !e.stoppage_id);
  const { groups, ungroupedMembers } = groupEventsByStoppage(events, stoppages);
  const collapsed = groups.map(({ stoppage, majorityType, longestMember }) => ({
    ...longestMember,
    type: majorityType,
    started_at: stoppage.started_at,
    resolved_at: stoppage.resolved_at,
    status: stoppage.status,
  }));
  return [...standalone, ...collapsed, ...ungroupedMembers];
}

// Converts maintenance_events rows already fetched via maintenanceEventsQuery
// into EntryDowntime-shaped rows, so the Dashboard's downtime Pareto chart
// and the Maintenance card's Top Reasons list can merge them in with real
// entry_downtimes rows without either chart knowing about a second data
// source. Pure/sync — callers own the actual maintenanceEventsQuery fetch
// (line_id/date-range filtered to match entriesQuery's own window) so there's
// one query for maintenance_events, not a second bespoke one.
//
// department_id/downtime_type_id are resolved against real Settings master
// data (by name) rather than left null, so every maintenance-derived row
// classifies the same way a real entry_downtimes row would — MaintenanceDowntimeCard's
// `nameOf()` falls back to "Unclassified" on a null/unmatched id, which is
// what these rows showed before this existed. Severity has no equivalent
// master-data id here — maintenance_events.severity_label (added in
// 20260804220000_maintenance_events_severity.sql) is free text, passed
// through as severity_label rather than a severity_id, honestly showing
// "Unclassified" only when nobody filled it in.
//
// Stoppages (see MaintenanceStoppage): events sharing a stoppage_id are one
// physical downtime window, not several — grouped into a single row here
// using the stoppage's own started_at/resolved_at (stoppageDurationMinutes),
// classified by majorityMaintenanceType, so the Pareto chart/downtime totals
// don't double-count the same outage once per member event. /maintenance's
// own Total Downtime / Top Losses aggregates get the same treatment via
// collapseStoppageEvents above; only its per-event MTBF/MTTR and
// repeat-failure-rate stay deliberately unaffected (see
// localMtbfHours/localMttrHours/repeatFailureRateOf in
// src/routes/maintenance.tsx) — those are about event start/resolve timing,
// not a sum, so member-level granularity there is correct as-is.
export function maintenanceEventsAsDowntimes(
  events: MaintenanceEvent[],
  stoppages: MaintenanceStoppage[],
  departments: Department[],
  downtimeTypes: DowntimeType[],
): EntryDowntime[] {
  const mechanicalDeptId =
    departments.find((d) => d.name.trim().toLowerCase() === "mechanical maintenance")?.id ?? null;
  const electricalDeptId =
    departments.find((d) => d.name.trim().toLowerCase() === "electrical maintenance")?.id ?? null;
  // Resolves to null (→ "Unclassified" in MaintenanceDowntimeCard's nameOf())
  // until a "Preventive Maintenance" department row exists in Settings —
  // same fallback behavior mechanical/electrical had before their
  // departments were seeded.
  const preventiveDeptId =
    departments.find((d) => d.name.trim().toLowerCase() === "preventive maintenance")?.id ?? null;
  // Refrigeration faults are handled by an external contractor and are
  // unplanned failures (not scheduled maintenance), so they're classified
  // like mechanical/electrical below — same "Unclassified if the
  // master-data row is missing" fallback as the other department lookups.
  const refrigerationDeptId =
    departments.find((d) => d.name.trim().toLowerCase() === "refrigeration maintenance")?.id ??
    null;
  // Mechanical/electrical events are unplanned equipment failures/repairs;
  // preventive events are scheduled maintenance by definition, so they're
  // classified as Planned downtime instead — same "Unclassified if the
  // master-data row is missing" fallback as the department lookups above.
  const unplannedTypeId =
    downtimeTypes.find((t) => t.name.trim().toLowerCase() === "unplanned")?.id ?? null;
  const plannedTypeId =
    downtimeTypes.find((t) => t.name.trim().toLowerCase() === "planned")?.id ?? null;

  function typeMeta(type: MaintenanceType): {
    paretoReasonName: string;
    departmentId: string | null;
    downtimeTypeId: string | null;
  } {
    if (type === "mechanical")
      return {
        paretoReasonName: "Mechanical Maintenance",
        departmentId: mechanicalDeptId,
        downtimeTypeId: unplannedTypeId,
      };
    if (type === "electrical")
      return {
        paretoReasonName: "Electrical Maintenance",
        departmentId: electricalDeptId,
        downtimeTypeId: unplannedTypeId,
      };
    if (type === "preventive")
      return {
        paretoReasonName: "Preventive Maintenance",
        departmentId: preventiveDeptId,
        downtimeTypeId: plannedTypeId,
      };
    if (type === "refrigeration")
      return {
        paretoReasonName: "Refrigeration Maintenance",
        departmentId: refrigerationDeptId,
        downtimeTypeId: unplannedTypeId,
      };
    return {
      paretoReasonName: "Preventive Maintenance",
      departmentId: preventiveDeptId,
      downtimeTypeId: plannedTypeId,
    };
  }

  // Builds one EntryDowntime row from a single standalone event — shared by
  // the no-stoppage path below and the defensive fallback for a stoppage_id
  // whose parent row wasn't found in `stoppages` (stale cache; the FK
  // guarantees it exists in the DB).
  function rowFromEvent(e: MaintenanceEvent): EntryDowntime {
    const startedMs = new Date(e.started_at).getTime();
    const endMs =
      e.status === "resolved" && e.resolved_at ? new Date(e.resolved_at).getTime() : Date.now();
    const meta = typeMeta(e.type);
    return {
      id: `maintenance-${e.id}`,
      entry_id: e.id,
      reason_id: null,
      // Each event keeps its own title as the reason name, so
      // MaintenanceDowntimeCard's Top Reasons list/chart (which groups by
      // reason_name) still shows one row per event instead of every
      // mechanical/electrical/preventive event collapsing together. The
      // overall Pareto chart (DowntimeSection) groups by pareto_reason_name
      // instead, below, to get the aggregated per-type bar.
      reason_name: e.title,
      pareto_reason_name: meta.paretoReasonName,
      area: e.production_lines?.name ?? "—",
      minutes: Math.max(0, (endMs - startedMs) / 60_000),
      department_id: meta.departmentId,
      downtime_type_id: meta.downtimeTypeId,
      severity_id: null,
      severity_label: e.severity_label ?? undefined,
      production_area_id: null,
      // Not reason-based, so the is_active-deactivation rule (see
      // EntryDowntime.is_active) never hides these rows.
      is_active: true,
      source: "maintenance" as const,
      // Local calendar date the event started on — see EntryDowntime.event_date.
      event_date: iso(new Date(e.started_at)),
    };
  }

  const standaloneRows = events.filter((e) => !e.stoppage_id).map(rowFromEvent);

  // Grouping-by-stoppage (majority type, longest member) is shared with
  // collapseStoppageEvents above via groupEventsByStoppage — this still
  // builds its own EntryDowntime fields around each group instead of
  // reusing collapseStoppageEvents's generic collapsed-event shape, because
  // this row shape has its own rules that don't generalize (no single
  // severity_label for a multi-event stoppage; a "stoppage-" id prefix
  // distinct from a standalone event's "maintenance-" prefix).
  const { groups, ungroupedMembers } = groupEventsByStoppage(events, stoppages);
  const stoppageRows: EntryDowntime[] = ungroupedMembers.map(rowFromEvent);
  for (const { stoppageId, stoppage, members, majorityType, longestMember } of groups) {
    const meta = typeMeta(majorityType);
    stoppageRows.push({
      id: `stoppage-${stoppageId}`,
      entry_id: stoppageId,
      reason_id: null,
      reason_name: longestMember.title,
      pareto_reason_name: meta.paretoReasonName,
      area: stoppage.production_lines?.name ?? members[0].production_lines?.name ?? "—",
      minutes: stoppageDurationMinutes(stoppage),
      department_id: meta.departmentId,
      downtime_type_id: meta.downtimeTypeId,
      severity_id: null,
      // No single severity applies to a multi-event stoppage — left
      // unclassified rather than guessing from one arbitrary member.
      severity_label: undefined,
      production_area_id: null,
      is_active: true,
      source: "maintenance" as const,
      event_date: iso(new Date(stoppage.started_at)),
    });
  }

  return [...standaloneRows, ...stoppageRows];
}

export const maintenanceNotesQuery = (eventId: string | null) =>
  queryOptions({
    queryKey: ["maintenance-notes", eventId],
    enabled: !!eventId,
    queryFn: async (): Promise<MaintenanceNote[]> => {
      if (!eventId) return [];
      const { data, error } = await supabase
        .from("maintenance_notes")
        .select("*")
        .eq("event_id", eventId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as MaintenanceNote[];
    },
  });

export interface MaintenanceMetric {
  line_id: string;
  line_name: string;
  type: MaintenanceType;
  // Average gap (hours) between started_at of consecutive events of this
  // line+type, sorted chronologically — null when fewer than 2 events exist
  // (no gap can be computed).
  mtbf_hours: number | null;
  // Number of gaps behind mtbf_hours (event_count - 1) — exposed so callers
  // needing a plant-wide MTBF (e.g. the Dashboard summary card) can compute a
  // correct weighted average across lines instead of averaging this
  // per-line average again.
  mtbf_gap_count: number;
  // Average resolved_at - started_at (hours) across resolved events of this
  // line+type — null when none are resolved yet.
  mttr_hours: number | null;
  mttr_sample_count: number;
  event_count: number;
  resolved_count: number;
}

// Computes MTBF/MTTR per line x type from every maintenance_events row (no
// date-range filter tied to a reporting period — the optional
// reliabilityStartDate window below is a declared observation-window start,
// not a period filter; see maintenanceMetricsQuery further down). Grouping
// by line is required before computing gaps: pooling two lines'
// started_at values together would produce a meaningless gap between an
// event on one line and an unrelated event on another.
//
// Preventive events are excluded entirely — MTBF/MTTR measure unplanned
// failure behavior (time between failures, time to repair a failure), and a
// scheduled preventive visit is neither. Preventive still counts toward
// Downtime/Availability elsewhere (see totalDowntimeMinutesOf in
// src/routes/maintenance.tsx), just not this reliability-by-failure-type
// table.
export interface NonProductionDay {
  id: string;
  /** null = every line. */
  line_id: string | null;
  /** Local calendar date, "YYYY-MM-DD". */
  day: string;
  /** Local "HH:MM:SS". null = from the start of the day. */
  closed_from: string | null;
  /** Local "HH:MM:SS". null = until the end of the day. */
  closed_to: string | null;
  reason: string | null;
  created_at: string;
  production_lines: { name: string } | null;
}

// Days a line was not scheduled to run. Explicitly recorded, never inferred —
// see the note on eventDowntimeMinutes in maintenance-format.ts for why a day
// with no record must count in full rather than be assumed closed.
//
// No date filter: the list is small (a handful of rows a year) and every
// downtime figure on the page needs the whole set anyway, since an event can
// span a closure that started before the current filter window.
export const nonProductionDaysQuery = () =>
  queryOptions({
    queryKey: ["non-production-days"],
    queryFn: async (): Promise<NonProductionDay[]> => {
      const { data, error } = await supabase
        .from("non_production_days")
        .select("*, production_lines(name)")
        .order("day", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as NonProductionDay[];
    },
  });

export interface AppSettings {
  reliability_start_date: string | null;
  // Date from which root-cause classification is actually being recorded —
  // see 20260909120000_root_causes.sql. Null = not yet declared, meaning no
  // event should be read as "confirmed no cause"; it's simply unclassified.
  root_cause_tracking_start_date: string | null;
}

// The app's single settings row (id is a boolean PK that only accepts `true`
// — see 20260909100000_app_settings_reliability_start.sql). .maybeSingle()
// rather than .single(), and errors degrade to "no window declared" rather
// than throwing: this value only refines a statistic (see
// maintenanceMetricsQuery below), and a fetch hiccup here must never be the
// reason /maintenance or /settings fails to load.
export const appSettingsQuery = () =>
  queryOptions({
    queryKey: ["app-settings"],
    queryFn: async (): Promise<AppSettings> => {
      const { data, error } = await supabase
        .from("app_settings")
        .select("reliability_start_date, root_cause_tracking_start_date")
        .eq("id", true)
        .maybeSingle();
      if (error || !data)
        return { reliability_start_date: null, root_cause_tracking_start_date: null };
      return {
        reliability_start_date: data.reliability_start_date,
        root_cause_tracking_start_date: data.root_cause_tracking_start_date,
      };
    },
  });

export type MetricInputRow = {
  line_id: string | null;
  type: MaintenanceType;
  started_at: string;
  resolved_at: string | null;
  production_lines: { name: string } | null;
};

// The one MTBF/MTTR formula. maintenanceMetricsQuery runs it on the windowed
// plant-wide fetch; /maintenance runs it on its own filter-scoped, windowed
// events — same grouping (line + type), same exclusions (no line, preventive),
// same averaging, so a number means the same thing wherever it appears.
export function computeMaintenanceMetrics(rows: MetricInputRow[]): MaintenanceMetric[] {
  const groups = new Map<
    string,
    {
      line_id: string;
      line_name: string;
      type: MaintenanceType;
      starts: number[];
      durationsHours: number[];
    }
  >();
  for (const row of rows) {
    if (!row.line_id || row.type === "preventive") continue;
    const key = `${row.line_id}::${row.type}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        line_id: row.line_id,
        line_name: row.production_lines?.name ?? "—",
        type: row.type,
        starts: [],
        durationsHours: [],
      };
      groups.set(key, g);
    }
    g.starts.push(new Date(row.started_at).getTime());
    if (row.resolved_at) {
      g.durationsHours.push(
        (new Date(row.resolved_at).getTime() - new Date(row.started_at).getTime()) / 3_600_000,
      );
    }
  }

  const metrics: MaintenanceMetric[] = [];
  for (const g of groups.values()) {
    const starts = [...g.starts].sort((a, b) => a - b);
    let mtbfHours: number | null = null;
    const gapCount = Math.max(0, starts.length - 1);
    if (gapCount > 0) {
      let totalGapHours = 0;
      for (let i = 1; i < starts.length; i++)
        totalGapHours += (starts[i] - starts[i - 1]) / 3_600_000;
      mtbfHours = totalGapHours / gapCount;
    }
    const mttrHours =
      g.durationsHours.length > 0
        ? g.durationsHours.reduce((s, v) => s + v, 0) / g.durationsHours.length
        : null;
    metrics.push({
      line_id: g.line_id,
      line_name: g.line_name,
      type: g.type,
      mtbf_hours: mtbfHours,
      mtbf_gap_count: gapCount,
      mttr_hours: mttrHours,
      mttr_sample_count: g.durationsHours.length,
      event_count: g.starts.length,
      resolved_count: g.durationsHours.length,
    });
  }
  return metrics.sort(
    (a, b) => a.line_name.localeCompare(b.line_name) || a.type.localeCompare(b.type),
  );
}

// reliabilityStartDate is app_settings.reliability_start_date (see
// appSettingsQuery above) — a declared observation-window start, not a data
// filter on what exists. Null/undefined keeps the original lifetime
// behavior: every event counts. When set, events before that local calendar
// day are excluded from the MTBF/MTTR math ONLY — this must never be used to
// filter maintenanceEventsQuery, openMaintenanceEventsQuery,
// maintenanceStoppagesQuery, or entry_downtimes; those keep showing every
// real event regardless of this window. See
// 20260909100000_app_settings_reliability_start.sql for why: a 594-day
// recording gap was otherwise read as reliability instead of silence.
export const maintenanceMetricsQuery = (reliabilityStartDate?: string | null) =>
  queryOptions({
    queryKey: ["maintenance-metrics", reliabilityStartDate ?? null],
    queryFn: async (): Promise<MaintenanceMetric[]> => {
      const data = await selectAllRows(() => {
        let query = supabase
          .from("maintenance_events")
          .select("line_id, type, started_at, resolved_at, production_lines(name)")
          .order("started_at");
        if (reliabilityStartDate) {
          query = query.gte("started_at", localDayStartISO(reliabilityStartDate));
        }
        return query;
      });

      return computeMaintenanceMetrics((data ?? []) as unknown as MetricInputRow[]);
    },
  });

// ---------------------------------------------------------------------------
// Production dashboard (src/routes/index.tsx)
// ---------------------------------------------------------------------------

export interface EntryDayRow {
  line_id: string;
  entry_date: string;
}

// Just enough of every line's entries in the period to put a count on each
// line tab — two narrow columns, one paged request for all lines together
// instead of one request per line.
export const entryDaysByLineQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ["entry-days-by-line", from, to],
    queryFn: async (): Promise<EntryDayRow[]> => {
      const data = await selectAllRows(() =>
        supabase
          .from("daily_entries")
          .select("line_id, entry_date")
          .gte("entry_date", from)
          .lte("entry_date", to)
          .order("entry_date")
          .order("id"),
      );
      return data as EntryDayRow[];
    },
  });

// Number of unplanned maintenance events (everything except preventive) that
// started on one line inside [from, to]. A count only — the server answers
// with a header, so no rows cross the wire and no row cap can shorten it.
// Counts events, not stoppage windows: a stoppage with three faulty parts is
// three faults, the same way /maintenance counts them.
export const unplannedFaultCountQuery = (lineId: string | null, from: string, to: string) =>
  queryOptions({
    queryKey: ["unplanned-fault-count", lineId, from, to],
    enabled: !!lineId,
    queryFn: async (): Promise<number> => {
      if (!lineId) return 0;
      const { count, error } = await supabase
        .from("maintenance_events")
        .select("id", { count: "exact", head: true })
        .eq("line_id", lineId)
        .neq("type", "preventive")
        .gte("started_at", localDayStartISO(from))
        .lt("started_at", localDayEndExclusiveISO(to));
      if (error) throw error;
      return count ?? 0;
    },
  });

// ---------------------------------------------------------------------------
// Settings page
// ---------------------------------------------------------------------------

// Every downtime reason, switched-off ones included — reasonsQuery above is
// active-only because it feeds the pickers. Keyed under ["reasons"] so every
// existing invalidateQueries({ queryKey: ["reasons"] }) refreshes this too.
export const allReasonsQuery = queryOptions({
  queryKey: ["reasons", "all"],
  queryFn: async (): Promise<DowntimeReason[]> => {
    const { data, error } = await supabase.from("downtime_reasons").select("*").order("name");
    if (error) throw error;
    return data as DowntimeReason[];
  },
});

// How many entry_downtimes rows point at each reason (reason_id → count).
// One paged select of a single column, counted client-side; a reason with
// no key here has never been used.
export const reasonUsageQuery = queryOptions({
  queryKey: ["reason-usage"],
  queryFn: async (): Promise<Record<string, number>> => {
    const rows = await selectAllRows<{ reason_id: string | null }>(() =>
      supabase.from("entry_downtimes").select("reason_id").order("id"),
    );
    const counts: Record<string, number> = {};
    for (const r of rows) {
      if (r.reason_id) counts[r.reason_id] = (counts[r.reason_id] ?? 0) + 1;
    }
    return counts;
  },
});

// Custom-field count per line (line_id → count), for the Settings sidebar.
export const lineFieldCountsQuery = queryOptions({
  queryKey: ["line-field-counts"],
  queryFn: async (): Promise<Record<string, number>> => {
    const { data, error } = await supabase.from("line_field_definitions").select("line_id");
    if (error) throw error;
    const counts: Record<string, number> = {};
    for (const r of data ?? []) counts[r.line_id] = (counts[r.line_id] ?? 0) + 1;
    return counts;
  },
});

// How many daily entries a production line has — deleting the line
// cascades to all of them, so the confirm dialog states the number.
export const lineEntryCountQuery = (lineId: string | null) =>
  queryOptions({
    queryKey: ["line-entry-count", lineId],
    enabled: !!lineId,
    staleTime: 0,
    queryFn: async (): Promise<number> => {
      if (!lineId) return 0;
      const { count, error } = await supabase
        .from("daily_entries")
        .select("id", { count: "exact", head: true })
        .eq("line_id", lineId);
      if (error) throw error;
      return count ?? 0;
    },
  });

// ---------------------------------------------------------------------------
// Production targets (Settings › Targets)
// ---------------------------------------------------------------------------

// Columns on the single app_settings row (20260925120000_production_targets.sql),
// so they share its RLS: everyone reads, only admins update. Not in the
// generated Supabase types yet, hence the untyped read below.
export interface ProductionTargets {
  /** Making adherence target, % of plan. */
  makingPct: number;
  /** Packing adherence target, % of plan. */
  packingPct: number;
  /** Time lost alert level, % of available minutes. */
  lossPct: number;
  /** Rework ceiling, % of making output. null = no target set. */
  reworkPct: number | null;
  /** Making count (pallets, pcs…) adherence target, % of plan. null = none. */
  makingCountPct: number | null;
}

// What the app used before targets were editable — also the fallback when the
// row can't be read, so a fetch hiccup never paints every card red.
export const DEFAULT_TARGETS: ProductionTargets = {
  makingPct: 90,
  packingPct: 90,
  lossPct: 10,
  reworkPct: null,
  makingCountPct: null,
};

function targetNumber(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

export function targetsFromRow(row: Record<string, unknown> | null | undefined): ProductionTargets {
  if (!row) return DEFAULT_TARGETS;
  return {
    makingPct: targetNumber(row.target_making_pct) ?? DEFAULT_TARGETS.makingPct,
    packingPct: targetNumber(row.target_packing_pct) ?? DEFAULT_TARGETS.packingPct,
    lossPct: targetNumber(row.target_loss_pct) ?? DEFAULT_TARGETS.lossPct,
    reworkPct: targetNumber(row.target_rework_pct),
    makingCountPct: targetNumber(row.target_making_count_pct),
  };
}

export const productionTargetsQuery = () =>
  queryOptions({
    queryKey: ["app-settings", "targets"],
    queryFn: async (): Promise<ProductionTargets> => {
      const { data, error } = await supabase
        .from("app_settings")
        .select("*")
        .eq("id", true)
        .maybeSingle();
      if (error || !data) return DEFAULT_TARGETS;
      return targetsFromRow(data as unknown as Record<string, unknown>);
    },
  });

// Maintenance › Fix & verify: every action of the company in view (RLS scopes
// it by line). Small table — one row per action someone took.
export const faultActionsQuery = queryOptions({
  queryKey: ["fault-actions"],
  queryFn: async (): Promise<FaultAction[]> => {
    const data = await selectAllRows(() =>
      supabase
        .from("fault_actions")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id"),
    );
    return data as unknown as FaultAction[];
  },
});
