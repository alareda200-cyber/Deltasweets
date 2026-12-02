// Capacity master data (migration 20261202120000_capacity_master): Rovema
// forming tubes, manual packing crews, and two references kept in Settings
// only (line components, manpower). The database keeps the company scope.
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface PackingTube {
  id: string;
  code: string;
  /** rovema = counts against Rovema 1–4; offload = Rovema 5, never a bottleneck. */
  pack_group: "rovema" | "offload";
  tube_count: number;
  /** Bags a minute this size runs at (nameplate for the size). */
  speed_per_min: number;
  note: string | null;
  sort_order: number;
}

export interface ManualPack {
  id: string;
  name: string;
  units_per_carton: number | null;
  crew_size: number;
  cartons_per_min: number;
  /** Most crews that can work at once (null = not set). */
  max_crews: number | null;
  note: string | null;
  sort_order: number;
}

export interface LineComponent {
  id: string;
  line_id: string;
  name: string;
  capacity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
}

export interface ManpowerRow {
  id: string;
  shift: "A" | "B" | "C";
  area: string;
  workers: number | null;
  can_move: boolean | null;
  note: string | null;
  sort_order: number;
}

const num = (v: unknown) => (v == null ? null : Number(v));
/** Before the migration the tables aren't there: read as empty, not an error. */
const missing = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";

export const packingTubesQuery = queryOptions({
  queryKey: ["packing-tubes"],
  queryFn: async (): Promise<PackingTube[]> => {
    const { data, error } = await supabase
      .from("packing_tubes")
      .select("*")
      .order("sort_order")
      .order("code");
    if (missing(error)) return [];
    if (error) throw error;
    return (data ?? []).map((t) => ({
      ...t,
      pack_group: t.pack_group === "offload" ? "offload" : "rovema",
      tube_count: Number(t.tube_count),
      speed_per_min: Number(t.speed_per_min),
    }));
  },
});

export const manualPacksQuery = queryOptions({
  queryKey: ["manual-packs"],
  queryFn: async (): Promise<ManualPack[]> => {
    const { data, error } = await supabase
      .from("manual_packs")
      .select("*")
      .order("sort_order")
      .order("name");
    if (missing(error)) return [];
    if (error) throw error;
    return (data ?? []).map((p) => ({
      ...p,
      units_per_carton: num(p.units_per_carton),
      crew_size: Number(p.crew_size),
      cartons_per_min: Number(p.cartons_per_min),
      max_crews: num(p.max_crews),
    }));
  },
});

export const lineComponentsQuery = queryOptions({
  queryKey: ["line-components"],
  queryFn: async (): Promise<LineComponent[]> => {
    const { data, error } = await supabase
      .from("line_components")
      .select("*")
      .order("sort_order")
      .order("created_at");
    if (missing(error)) return [];
    if (error) throw error;
    return (data ?? []).map((c) => ({ ...c, capacity: num(c.capacity) }));
  },
});

export const manpowerQuery = queryOptions({
  queryKey: ["manpower-plan"],
  queryFn: async (): Promise<ManpowerRow[]> => {
    const { data, error } = await supabase
      .from("manpower_plan")
      .select("*")
      .order("shift")
      .order("sort_order")
      .order("created_at");
    if (missing(error)) return [];
    if (error) throw error;
    return (data ?? []).map((r) => ({
      ...r,
      shift: (r.shift as ManpowerRow["shift"]) ?? "A",
      workers: num(r.workers),
    }));
  },
});
