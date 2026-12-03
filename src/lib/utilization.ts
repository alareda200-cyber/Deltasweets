// Plan adherence › Utilization (Ala, 2 Dec 2026; mockup "Jammy Utilization").
//
// Is the month's plan inside what the plant can make and pack?
//   plan       = the month's forecast + its orders that aren't B2B (B2B local
//                orders are already inside the forecast), in cartons per SKU.
//   semi-finished, per line: plan kg (cartons × kg per unit) against the
//                line's making capacity in Settings × working days (a shift
//                capacity counts 3 shifts a day). Not split per SKU (Ala).
//   packing, per resource, from each SKU's pack route (Settings › Packing):
//     - Rovema tube: bags = cartons × bags per carton; hours = bags ÷ the
//       tube's speed. Available = min(tubes of that size, Rovema machines) ×
//       shifts × 8 h × working days. All Rovema tubes together are also held
//       against the Rovema machines.
//     - offload tube (Rovema 5): hours shown, never a bottleneck.
//     - Twist: pieces = cartons × kg ÷ 7 g; the three Twists run together
//       (a mix needs all of them), so hours = pieces ÷ the sum of their
//       speeds. A Twist SKU can then be bagged on a tube as well.
//     - manual: crew-hours = cartons ÷ the crew's cartons a minute; crews on
//       every shift = crew-hours ÷ (working days × 3 shifts × 8 h).
//   "Actual pace": the machines' share of their speed they really run at
//   (Settings › Packing, from the machine sheets) — hours ÷ that share.
// Working days: Saturday to Thursday, less days closed for the whole company.

import type { NonProductionDay } from "@/lib/queries";
import type { PackingMachine, Sku, SkuForecast } from "@/lib/packing";
import type { ManualPack, PackingTube } from "@/lib/pack-master";
import { capacityFor, type LineCapacity } from "@/lib/capacity";
import { closedDays, isFriday, monthDays } from "@/lib/plan-adherence";
import { isB2bType, type OrderLine } from "@/lib/orders";

/** Weight of one wrapped Pectin piece, g (the Twist sheets: 7 g). */
export const TWIST_PIECE_G = 7;
export const UTIL_TARGET = 0.85;

export type ResourceKind = "tube" | "rovema" | "offload" | "twist" | "manual";

export interface Resource {
  key: string;
  kind: ResourceKind;
  label: string;
  /** Hours (crew-hours for manual) the plan needs at nameplate speed. */
  hours: number;
  /** Hours available in the month (null for offload). */
  available: number | null;
  /** Share of its speed the resource really runs at, 0–1 (1 when not known). */
  pace: number;
  utilNameplate: number | null;
  utilActual: number | null;
  lineIds: string[];
  cartons: number;
  /** Units it handles: bags, pieces or cartons. */
  units: number;
  unitWord: string;
  detail: string;
  /** manual only */
  crewsPerShift?: number;
  workersPerShift?: number;
  /** Units running side by side in `available` (tubes in use, machines, crews). */
  parallel: number;
  /** The most that could run side by side (a tube size: the Rovemas); null = no limit known. */
  maxParallel: number | null;
  /** The pace lever that moves it in the what-if. */
  paceGroup: "rovema" | "twist" | null;
  /** The planned SKUs behind its hours, biggest first. */
  drivers: Driver[];
}

export interface Driver {
  code: string;
  name: string;
  cartons: number;
  hours: number;
}

export interface MachinePace {
  group: "rovema" | "twist";
  name: string;
  /** Share of its speed it really runs at, 0–1. */
  pace: number;
}

export interface LineLoad {
  lineId: string;
  planKg: number;
  /** Making capacity × working days; null when the line has none. */
  capacityKg: number | null;
  util: number | null;
}

export type IssueReason =
  | "not in Settings › Packing"
  | "no pack route"
  | "machine SKU without a tube or Twist"
  | "no bags per carton"
  | "no kg per unit"
  | "manual SKU without a crew"
  | "no speed for its machines";

export interface Issue {
  code: string;
  name: string;
  lineId: string | null;
  cartons: number;
  reason: IssueReason;
}

export interface Utilization {
  month: string;
  workingDays: number;
  /** Fridays in the month not closed — what the what-if can add. */
  fridays: number;
  shifts: number;
  /** Each machine's real pace (from Settings › Packing), for the suggestions. */
  machinePaces: MachinePace[];
  lines: LineLoad[];
  resources: Resource[];
  issues: Issue[];
  /** Whether any SKU has a pack route at all (the page hides the tab without). */
  configured: boolean;
}

const avg = (xs: number[], d: number) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : d;

export function utilization(args: {
  month: string; // YYYY-MM
  forecasts: SkuForecast[];
  orders: OrderLine[];
  skus: Sku[];
  tubes: PackingTube[];
  packs: ManualPack[];
  machines: PackingMachine[];
  capacities: LineCapacity[];
  closed: NonProductionDay[];
}): Utilization {
  const off = closedDays(args.closed);
  const all = monthDays(args.month);
  const days = all.filter((d) => !off.has(d) && !isFriday(d)).length;
  const fridays = all.filter((d) => !off.has(d) && isFriday(d)).length;
  const monthEnd = all[all.length - 1];
  const skuBy = new Map(args.skus.map((s) => [s.code, s]));
  const tubeBy = new Map(args.tubes.map((t) => [t.id, t]));
  const packBy = new Map(args.packs.map((p) => [p.id, p]));
  const active = args.machines.filter((m) => m.is_active !== false);
  const rovemas = active.filter((m) => m.pack_group === "rovema");
  const twists = active.filter((m) => m.pack_group === "twist");
  const shiftsOf = (ms: PackingMachine[]) =>
    avg(
      ms.map((m) => m.shifts_per_day ?? 3),
      3,
    );
  const paceOf = (ms: PackingMachine[]) => {
    const w = ms.filter((m) => m.actual_pct != null && m.speed_per_min > 0);
    if (!w.length) return 1;
    const sp = w.reduce((s, m) => s + m.speed_per_min, 0);
    return w.reduce((s, m) => s + m.speed_per_min * (m.actual_pct! / 100), 0) / sp;
  };
  const shifts = rovemas.length ? shiftsOf(rovemas) : 3;

  // plan per SKU, in cartons
  const plan = new Map<string, number>();
  const add = (code: string, q: number) => plan.set(code, (plan.get(code) ?? 0) + q);
  for (const f of args.forecasts) if (f.qty > 0) add(f.code, f.qty);
  const mon = args.month.slice(0, 7);
  for (const o of args.orders)
    if (o.month.slice(0, 7) === mon && !isB2bType(o.type) && o.qty > 0) add(o.code, o.qty);

  const lineKg = new Map<string, number>();
  const res = new Map<string, Resource>();
  const issues: Issue[] = [];
  const get = (key: string, init: () => Resource) => {
    let r = res.get(key);
    if (!r) res.set(key, (r = init()));
    return r;
  };
  const touch = (r: Resource, s: Sku, cartons: number, units: number, hours: number) => {
    r.hours += hours;
    r.cartons += cartons;
    r.units += units;
    if (s.line_id && !r.lineIds.includes(s.line_id)) r.lineIds.push(s.line_id);
    const d = r.drivers.find((x) => x.code === s.code);
    if (d) {
      d.cartons += cartons;
      d.hours += hours;
    } else r.drivers.push({ code: s.code, name: s.name, cartons, hours });
  };
  const blank = (
    key: string,
    kind: ResourceKind,
    label: string,
    unitWord: string,
    detail: string,
  ): Resource => ({
    key,
    kind,
    label,
    hours: 0,
    available: null,
    pace: 1,
    utilNameplate: null,
    utilActual: null,
    lineIds: [],
    cartons: 0,
    units: 0,
    unitWord,
    detail,
    parallel: 1,
    maxParallel: null,
    paceGroup: null,
    drivers: [],
  });
  const tubeBags = (s: Sku, q: number, issue: (r: IssueReason) => void) => {
    const t = s.tube_id ? tubeBy.get(s.tube_id) : undefined;
    if (!t) return false;
    if (!s.bags_per_carton) {
      issue("no bags per carton");
      return true;
    }
    const bags = q * s.bags_per_carton;
    const key = `tube:${t.id}`;
    const r = get(key, () =>
      blank(
        key,
        t.pack_group === "offload" ? "offload" : "tube",
        `Tube ${t.code}`,
        "bags",
        t.pack_group === "offload"
          ? `${t.speed_per_min}/min · offload, not counted`
          : `${t.tube_count} tube${t.tube_count === 1 ? "" : "s"} · ${t.speed_per_min}/min`,
      ),
    );
    touch(r, s, q, bags, bags / t.speed_per_min / 60);
    return true;
  };

  for (const [code, q] of plan) {
    const s = skuBy.get(code);
    const issue = (reason: IssueReason) =>
      issues.push({ code, name: s?.name ?? "", lineId: s?.line_id ?? null, cartons: q, reason });
    if (!s) {
      issue("not in Settings › Packing");
      continue;
    }
    if (s.line_id && s.kg_per_unit != null)
      lineKg.set(s.line_id, (lineKg.get(s.line_id) ?? 0) + q * s.kg_per_unit);
    if (s.pack_route === "manual") {
      const p = s.manual_pack_id ? packBy.get(s.manual_pack_id) : undefined;
      if (!p) {
        issue("manual SKU without a crew");
        continue;
      }
      const key = `manual:${p.id}`;
      const r = get(key, () =>
        blank(
          key,
          "manual",
          p.name,
          "cartons",
          `crew ${p.crew_size} · ${p.cartons_per_min} ctn/min`,
        ),
      );
      touch(r, s, q, q, q / p.cartons_per_min / 60);
      continue;
    }
    if (s.pack_route !== "machine") {
      issue("no pack route");
      continue;
    }
    if (s.twist) {
      if (s.kg_per_unit == null) issue("no kg per unit");
      else {
        const speed = twists.reduce((a, m) => a + m.speed_per_min, 0);
        if (speed <= 0) issue("no speed for its machines");
        else {
          const pcs = (q * s.kg_per_unit * 1000) / TWIST_PIECE_G;
          const r = get("twist", () =>
            blank(
              "twist",
              "twist",
              `Twist ×${twists.length || 3}`,
              "pieces",
              `${twists.length} machines together · ${speed}/min · ${TWIST_PIECE_G} g a piece`,
            ),
          );
          touch(r, s, q, pcs, pcs / speed / 60);
        }
      }
      tubeBags(s, q, issue); // bagged after the Twist, if it has a tube
      continue;
    }
    if (!tubeBags(s, q, issue)) issue("machine SKU without a tube or Twist");
  }

  // availability and the Rovema total
  const H = (sh: number) => sh * 8 * days;
  const rovemaPace = paceOf(rovemas);
  let rovemaHours = 0;
  const rovemaLines = new Set<string>();
  for (const r of res.values()) {
    if (r.kind === "tube") {
      const t = tubeBy.get(r.key.slice(5))!;
      r.parallel = Math.min(t.tube_count, rovemas.length || t.tube_count);
      r.maxParallel = rovemas.length || null;
      r.available = r.parallel * H(shifts);
      r.pace = rovemaPace;
      r.paceGroup = "rovema";
      rovemaHours += r.hours;
      r.lineIds.forEach((l) => rovemaLines.add(l));
    } else if (r.kind === "twist") {
      r.available = H(twists.length ? shiftsOf(twists) : 3);
      r.pace = paceOf(twists);
      r.paceGroup = "twist";
    } else if (r.kind === "manual") {
      const p = packBy.get(r.key.slice(7))!;
      r.available = p.max_crews != null ? p.max_crews * H(3) : null;
      r.parallel = p.max_crews ?? 1;
      r.maxParallel = p.max_crews;
      r.crewsPerShift = days > 0 ? r.hours / H(3) : 0;
      r.workersPerShift = Math.ceil(r.crewsPerShift - 1e-9) * p.crew_size;
    }
  }
  if (rovemaHours > 0 && rovemas.length) {
    res.set("rovema", {
      ...blank(
        "rovema",
        "rovema",
        `Rovema ${rovemas.map((m) => m.name.replace(/\D+/g, "")).join("–")} together`,
        "hours",
        `${rovemas.length} machines`,
      ),
      hours: rovemaHours,
      available: rovemas.length * H(shifts),
      pace: rovemaPace,
      lineIds: [...rovemaLines],
      cartons: [...res.values()]
        .filter((r) => r.kind === "tube")
        .reduce((n, r) => n + r.cartons, 0),
      parallel: rovemas.length,
      maxParallel: rovemas.length,
      paceGroup: "rovema",
      drivers: [...res.values()].filter((r) => r.kind === "tube").flatMap((r) => r.drivers),
    });
  }
  for (const r of res.values()) {
    if (r.kind === "manual" && r.available == null) {
      // no crew limit set: judged as one crew on every shift
      r.utilNameplate = r.crewsPerShift ?? null;
      r.utilActual = r.utilNameplate;
      continue;
    }
    if (r.available && r.available > 0) {
      r.utilNameplate = r.hours / r.available;
      r.utilActual = r.hours / Math.max(0.05, r.pace) / r.available;
    }
  }

  const lines: LineLoad[] = [...lineKg.entries()].map(([lineId, kg]) => {
    const c = capacityFor(args.capacities, lineId, monthEnd);
    const capKg = c ? c.making_kg * (c.basis === "shift" ? 3 : 1) * days : null;
    return { lineId, planKg: kg, capacityKg: capKg, util: capKg ? kg / capKg : null };
  });

  for (const r of res.values()) r.drivers.sort((a, b) => b.hours - a.hours);
  const machinePaces: MachinePace[] = [
    ...rovemas.map((m) => ({ m, group: "rovema" as const })),
    ...twists.map((m) => ({ m, group: "twist" as const })),
  ]
    .filter(({ m }) => m.actual_pct != null)
    .map(({ m, group }) => ({ group, name: m.name, pace: m.actual_pct! / 100 }));

  return {
    month: args.month,
    workingDays: days,
    fridays,
    machinePaces,
    shifts,
    lines: lines.sort((a, b) => b.planKg - a.planKg),
    resources: [...res.values()].sort(
      (a, b) => (b.utilActual ?? -1) - (a.utilActual ?? -1) || b.hours - a.hours,
    ),
    issues: issues.sort((a, b) => b.cartons - a.cartons),
    configured: args.skus.some((s) => s.pack_route != null),
  };
}

/** The tightest step of a line: its making, or a packing resource its SKUs use. */
export function bottleneckOf(
  u: Utilization,
  lineId: string,
  actual: boolean,
): { label: string; util: number } | null {
  const steps: { label: string; util: number }[] = [];
  const l = u.lines.find((x) => x.lineId === lineId);
  if (l?.util != null) steps.push({ label: "Making", util: l.util });
  for (const r of u.resources) {
    if (r.kind === "offload" || !r.lineIds.includes(lineId)) continue;
    const v = actual ? r.utilActual : r.utilNameplate;
    if (v != null) steps.push({ label: r.label, util: v });
  }
  return steps.sort((a, b) => b.util - a.util)[0] ?? null;
}
