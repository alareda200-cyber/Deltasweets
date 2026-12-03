// Plan adherence › Utilization (mockups "Utilization v3" and "Utilization ops
// audit", Ala approved 3 Dec 2026): how much the month can take, the scenario
// planner and the suggested actions — all worked out from `utilization()` with
// no new data.
//
// Every number here is at the pace the machines really run.
//   load      = hours needed ÷ pace ÷ hours available; the line's bottleneck
//               is its highest load (making or any packing step it uses).
//   per day   = what the plan needs each working day against what the step
//               can do at the 85% target (15% is kept for faults and
//               changeovers): cartons for tubes, Twists and crews, machine-
//               hours for the Rovemas together (their SKUs differ in size),
//               tonnes for making.
//   scenario  = the same hours against changed availability:
//               available ∝ units side by side × (working days + Fridays),
//               ÷ the pace set in the scenario instead of today's.
//   manual    = with no crew limit set, judged against one crew a shift and
//               shown as an assumption.

import { UTIL_TARGET, type Driver, type Resource, type Utilization } from "@/lib/utilization";

export interface Levers {
  /** Fridays worked on top of the working days. */
  fridays: number;
  /** Real pace of the Rovemas / Twists, 0–1; null = today's. */
  rovemaPace: number | null;
  twistPace: number | null;
  /** Units side by side per resource key (tubes, crews); missing = today's. */
  parallel: Record<string, number>;
}

export const NO_CHANGE: Levers = { fridays: 0, rovemaPace: null, twistPace: null, parallel: {} };

export type PerDayUnit = "ctn" | "t" | "mh";

export interface Load {
  key: string;
  label: string;
  /** "making" for a line's semi-finished capacity. */
  kind: Resource["kind"] | "making";
  lineIds: string[];
  util: number | null;
  /** What the plan needs each working day, and what the step can do at 85%. */
  need: number | null;
  can: number | null;
  unit: PerDayUnit;
  /** Manual with no crew limit: the crews a shift it is judged against. */
  assumedCrews: number | null;
}

const paceFor = (r: Resource, lv: Levers) =>
  r.paceGroup === "rovema"
    ? (lv.rovemaPace ?? r.pace)
    : r.paceGroup === "twist"
      ? (lv.twistPace ?? r.pace)
      : r.pace;

const availFor = (u: Utilization, r: Resource) =>
  // manual with no crew limit is judged against one crew on every shift
  r.available ?? (r.kind === "manual" ? 24 * u.workingDays : null);

/** Hours available to one resource in the month under the levers. */
function availUnder(u: Utilization, r: Resource, lv: Levers): number | null {
  const days = u.workingDays;
  const avail = availFor(u, r);
  if (days <= 0 || avail == null || avail <= 0) return null;
  const perUnitDay = avail / Math.max(1, r.parallel) / days;
  const units = lv.parallel[r.key] ?? r.parallel;
  return Math.max(1, units) * perUnitDay * (days + lv.fridays);
}

/** One resource's load at actual pace under the levers. */
export function loadOf(u: Utilization, r: Resource, lv: Levers): number | null {
  const a = availUnder(u, r, lv);
  return a == null ? null : r.hours / Math.max(0.05, paceFor(r, lv)) / a;
}

/** Every counted step (lines' making, packing resources) under the levers. */
export function loads(u: Utilization, lv: Levers): Load[] {
  const days = u.workingDays;
  const dd = Math.max(1, days + lv.fridays);
  const out: Load[] = u.lines.map((l) => ({
    key: `making:${l.lineId}`,
    label: "Making",
    kind: "making",
    lineIds: [l.lineId],
    util: l.util == null ? null : (l.util * days) / dd,
    need: l.planKg / 1000 / dd,
    can: l.capacityKg == null || days <= 0 ? null : (l.capacityKg / days / 1000) * UTIL_TARGET,
    unit: "t",
    assumedCrews: null,
  }));
  for (const r of u.resources) {
    if (r.kind === "offload") continue;
    const util = loadOf(u, r, lv);
    const a = availUnder(u, r, lv);
    const pace = Math.max(0.05, paceFor(r, lv));
    const rovema = r.kind === "rovema";
    out.push({
      key: r.key,
      label: r.label,
      kind: r.kind,
      lineIds: r.lineIds,
      util,
      need: rovema ? r.hours / pace / dd : r.cartons / dd,
      can: rovema
        ? a == null
          ? null
          : (a / dd) * UTIL_TARGET
        : util
          ? ((r.cartons / dd) * UTIL_TARGET) / util
          : null,
      unit: rovema ? "mh" : "ctn",
      assumedCrews:
        r.kind === "manual" && r.available == null ? (lv.parallel[r.key] ?? r.parallel) : null,
    });
  }
  return out;
}

export const worstOf = (ls: Load[]) =>
  ls.reduce<Load | null>((w, l) => (l.util != null && (!w || l.util > w.util!) ? l : w), null);

/** Each line's bottleneck under the levers. */
export function lineVerdicts(u: Utilization, lv: Levers, ls = loads(u, lv)) {
  return u.lines.map((l) => ({
    lineId: l.lineId,
    worst: worstOf(ls.filter((s) => s.lineIds.includes(l.lineId))),
  }));
}

export interface Ceiling {
  key: string;
  label: string;
  /** ctn: cartons; kg: making; mh: Rovema machine-hours (their SKUs differ in size). */
  unit: "ctn" | "kg" | "mh";
  plan: number;
  /** Most it can take at 85% and today's pace. */
  max: number;
  util: number;
  drivers: Driver[];
  assumedCrews: number | null;
}

/** What the month can take on each step over the 85% target, worst first. */
export function ceilings(u: Utilization): Ceiling[] {
  const out: Ceiling[] = [];
  for (const r of u.resources) {
    const v = r.utilActual;
    if (r.kind === "offload" || v == null || v <= UTIL_TARGET || r.cartons <= 0) continue;
    const rovema = r.kind === "rovema";
    out.push({
      key: r.key,
      label: r.label,
      unit: rovema ? "mh" : "ctn",
      plan: rovema ? r.hours / Math.max(0.05, r.pace) : r.cartons,
      max: rovema ? (r.available ?? 0) * UTIL_TARGET : (r.cartons * UTIL_TARGET) / v,
      util: v,
      drivers: r.drivers.slice(0, 3),
      assumedCrews: r.kind === "manual" && r.available == null ? r.parallel : null,
    });
  }
  for (const l of u.lines)
    if (l.util != null && l.capacityKg != null && l.util > UTIL_TARGET)
      out.push({
        key: `making:${l.lineId}`,
        label: "Making",
        unit: "kg",
        plan: l.planKg,
        max: l.capacityKg * UTIL_TARGET,
        util: l.util,
        drivers: [],
        assumedCrews: null,
      });
  return out.sort((a, b) => b.util - a.util);
}

export interface Scenario {
  key: "maint" | "tube" | "crews" | "fridays" | "full" | "all";
  title: string;
  body: string;
  lv: Levers;
}

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
/** Isolates an Arabic SKU name inside English text so it reads in order. */
const iso = (t: string) => `\u2068${t}\u2069`;
const pc = (v: number) => `${Math.round(v * 100)}%`;
const tons = (kg: number) =>
  `${(kg / 1000).toLocaleString("en-US", { maximumFractionDigits: 0 })} t`;

const overOf = (u: Utilization) =>
  u.resources.filter((r) => r.kind !== "offload" && (r.utilActual ?? 0) > UTIL_TARGET);
const bestPace = (u: Utilization, g: "rovema" | "twist") => {
  const ps = u.machinePaces.filter((m) => m.group === g).map((m) => m.pace);
  return ps.length ? Math.max(...ps) : null;
};
const worst = <T>(xs: T[], v: (x: T) => number) =>
  xs.reduce<T | null>((a, b) => (a == null || v(b) > v(a) ? b : a), null);

/** Ready-made scenarios for the month: only the ones that change something. */
export function scenarios(u: Utilization): Scenario[] {
  const out: Scenario[] = [];
  const rov = u.resources.find((r) => r.paceGroup === "rovema");
  const tw = u.resources.find((r) => r.paceGroup === "twist");
  const rb = bestPace(u, "rovema");
  const tb = bestPace(u, "twist");
  const maint: Levers = {
    ...NO_CHANGE,
    rovemaPace: rov && rb != null && rb > rov.pace + 0.01 ? rb : null,
    twistPace: tw && tb != null && tb > tw.pace + 0.01 ? tb : null,
  };
  if (maint.rovemaPace != null || maint.twistPace != null)
    out.push({
      key: "maint",
      title: `Maintenance: ${[
        maint.rovemaPace != null ? `Rovemas at ${pc(maint.rovemaPace)}` : "",
        maint.twistPace != null ? `Twists at ${pc(maint.twistPace)}` : "",
      ]
        .filter(Boolean)
        .join(", ")}`,
      body: "The slow machines brought up to the pace of the best machine of their kind.",
      lv: maint,
    });
  const over = overOf(u);
  const tube = worst(
    over.filter((r) => r.kind === "tube" && r.maxParallel != null && r.parallel < r.maxParallel),
    (r) => r.utilActual ?? 0,
  );
  if (tube)
    out.push({
      key: "tube",
      title: `${tube.label}: one more tube`,
      body: `${tube.parallel + 1} tubes instead of ${tube.parallel}, so one more Rovema can run this size. A tube doesn't add machines.`,
      lv: { ...NO_CHANGE, parallel: { [tube.key]: tube.parallel + 1 } },
    });
  const crew = worst(
    over.filter(
      (r) => r.kind === "manual" && Math.ceil((r.crewsPerShift ?? 0) - 1e-9) > r.parallel,
    ),
    (r) => r.utilActual ?? 0,
  );
  const need = crew ? Math.ceil((crew.crewsPerShift ?? 1) - 1e-9) : 0;
  if (crew) {
    const size = crew.workersPerShift && need ? crew.workersPerShift / need : null;
    out.push({
      key: "crews",
      title: `${need} crews a shift on ${iso(crew.label)}`,
      body: size ? `${need * size} people a shift instead of ${crew.parallel * size}.` : "",
      lv: { ...NO_CHANGE, parallel: { [crew.key]: need } },
    });
  }
  if (u.fridays > 0)
    out.push({
      key: "fridays",
      title: `Work all ${u.fridays} Fridays`,
      body: `${u.fridays} more days on every machine and line (overtime).`,
      lv: { ...NO_CHANGE, fridays: u.fridays },
    });
  if (rov || tw)
    out.push({
      key: "full",
      title: "Machines at full speed",
      body: "Every machine at its set speed all the time — a theoretical ceiling, not a target.",
      lv: { ...NO_CHANGE, rovemaPace: rov ? 1 : null, twistPace: tw ? 1 : null },
    });
  const parts = out.filter((s) => s.key !== "full");
  if (parts.length > 1)
    out.push({
      key: "all",
      title: "All of it together",
      body: "Maintenance, the tube, the crews and the Fridays together.",
      lv: parts.reduce<Levers>(
        (a, s) => ({
          fridays: Math.max(a.fridays, s.lv.fridays),
          rovemaPace: s.lv.rovemaPace ?? a.rovemaPace,
          twistPace: s.lv.twistPace ?? a.twistPace,
          parallel: { ...a.parallel, ...s.lv.parallel },
        }),
        NO_CHANGE,
      ),
    });
  return out;
}

export type Owner = "Planning" | "Production" | "Maintenance" | "HR";

export interface LineEffect {
  lineId: string;
  before: number;
  after: number;
  /** The line's bottleneck after the change. */
  label: string;
}

export interface Action {
  key: string;
  owner: Owner;
  title: string;
  body: string;
  /** The step it moves, before → after (after null: no number to show). */
  target: string;
  before: number;
  after: number | null;
  /** What it does to each line the step serves: the line's bottleneck after. */
  lines: LineEffect[];
  /** The scenario that tries it in the planner. */
  scenario: Scenario["key"] | null;
}

/** The suggested actions for the month, biggest effect on the lines first. */
export function suggestions(u: Utilization, lineName: (id: string) => string): Action[] {
  const acts: Action[] = [];
  const over = overOf(u);
  const sc = new Map(scenarios(u).map((s) => [s.key, s]));
  const base = lineVerdicts(u, NO_CHANGE);
  const effect = (lv: Levers, lineIds: string[]): LineEffect[] => {
    const after = lineVerdicts(u, lv);
    return lineIds.flatMap((id) => {
      const b = base.find((x) => x.lineId === id)?.worst;
      const a = after.find((x) => x.lineId === id)?.worst;
      return b?.util != null && a?.util != null
        ? [{ lineId: id, before: b.util, after: a.util, label: a.label }]
        : [];
    });
  };

  for (const r of over) {
    const v = r.utilActual!;
    const top = r.drivers
      .slice(0, 2)
      .map((d) => `${iso(d.name)} (${n0(d.cartons)} ctn)`)
      .join(" and ");
    if (r.kind === "rovema") {
      const need = r.hours / Math.max(0.05, r.pace) / Math.max(1, u.workingDays);
      const can = ((r.available ?? 0) / Math.max(1, u.workingDays)) * UTIL_TARGET;
      acts.push({
        key: `cap:${r.key}`,
        owner: "Planning",
        title: "Cut Rovema SKUs in the forecast",
        body:
          `The Rovemas together need ${n0(need)} machine-hours a day and can do ${n0(can)} at 85%. ` +
          (top ? `Biggest SKUs: ${top}.` : ""),
        target: r.label,
        before: v,
        after: UTIL_TARGET,
        lines: [],
        scenario: null,
      });
    } else {
      const max = (r.cartons * UTIL_TARGET) / v;
      const assumed = r.kind === "manual" && r.available == null;
      acts.push({
        key: `cap:${r.key}`,
        owner: "Planning",
        title: `Cap ${iso(r.label)} in the forecast`,
        body:
          `The month can take about ${n0(max)} cartons at 85% and actual pace` +
          (assumed ? ` (assuming ${r.parallel} crew a shift)` : "") +
          `; the plan is ${n0(r.cartons)}` +
          (r.cartons > max ? ` (${n0(r.cartons - max)} over). ` : ". ") +
          (top ? `Biggest SKUs: ${top}. ` : "") +
          "Move the excess to next month or to a SKU on a free resource.",
        target: r.label,
        before: v,
        after: UTIL_TARGET,
        lines: [],
        scenario: null,
      });
    }
  }

  const tube = sc.get("tube");
  if (tube) {
    const r = u.resources.find((x) => x.key === Object.keys(tube.lv.parallel)[0])!;
    acts.push({
      key: `tube:${r.key}`,
      owner: "Production",
      title: `${r.label}: one more tube (${r.parallel + 1} instead of ${r.parallel})`,
      body: `Any Rovema can run this size, but there are only ${r.parallel} tubes. One more tube fixes this size, but it doesn't add machines — check the line after it below.`,
      target: r.label,
      before: r.utilActual!,
      after: loadOf(u, r, tube.lv),
      lines: effect(tube.lv, r.lineIds),
      scenario: "tube",
    });
  }

  const crews = sc.get("crews");
  if (crews) {
    const r = u.resources.find((x) => x.key === Object.keys(crews.lv.parallel)[0])!;
    const need = crews.lv.parallel[r.key];
    const size = r.workersPerShift && need ? r.workersPerShift / need : null;
    acts.push({
      key: `crew:${r.key}`,
      owner: "HR",
      title: `${need} crews a shift on ${iso(r.label)}`,
      body:
        `The plan needs ${(r.crewsPerShift ?? 0).toFixed(1)} crews working at once` +
        (size ? ` — ${need * size} people a shift instead of ${r.parallel * size}` : "") +
        ". If that isn't possible, pack ahead at the end of the month before.",
      target: r.label,
      before: r.utilActual!,
      after: loadOf(u, r, crews.lv),
      lines: effect(crews.lv, r.lineIds),
      scenario: "crews",
    });
  }

  // pace — one action per machine group, judged on its worst resource
  for (const g of ["rovema", "twist"] as const) {
    const rs = over.filter((r) => r.paceGroup === g);
    const best = bestPace(u, g);
    if (!rs.length || best == null || best <= rs[0].pace + 0.01) continue;
    const w = worst(rs, (r) => r.utilActual ?? 0)!;
    const lv = { ...NO_CHANGE, [g === "rovema" ? "rovemaPace" : "twistPace"]: best };
    const slow = u.machinePaces
      .filter((m) => m.group === g && m.pace < best - 0.05)
      .map((m) => iso(`${m.name} ${Math.round(m.pace * 100)}%`))
      .join(", ");
    acts.push({
      key: `pace:${g}`,
      owner: "Maintenance",
      title: `Bring every ${g === "rovema" ? "Rovema" : "Twist"} up to the best machine (${pc(best)})`,
      body: `Today they average ${pc(rs[0].pace)} of set speed. ${slow ? `Slowest: ${slow}. ` : ""}At ${pc(best)} the load drops with no new machine. Start with their top faults in Fix & verify.`,
      target: w.label,
      before: w.utilActual!,
      after: loadOf(u, w, lv),
      lines: effect(lv, [...new Set(rs.flatMap((r) => r.lineIds))]),
      scenario: "maint",
    });
  }

  // making over target
  for (const l of u.lines) {
    if (l.util == null || l.capacityKg == null || l.util <= UTIL_TARGET) continue;
    acts.push({
      key: `making:${l.lineId}`,
      owner: "Planning",
      title: `Cap ${lineName(l.lineId)} making`,
      body: `The line can make about ${tons(l.capacityKg * UTIL_TARGET)} a month at 85%; the plan is ${tons(l.planKg)}. Even if packing keeps up, making stays the bottleneck.`,
      target: `${lineName(l.lineId)} making`,
      before: l.util,
      after: UTIL_TARGET,
      lines: [],
      scenario: null,
    });
  }

  // Fridays — judged on every line
  const fri = sc.get("fridays");
  const now = worstOf(loads(u, NO_CHANGE));
  if (fri && now?.util != null && now.util > UTIL_TARGET)
    acts.push({
      key: "fridays",
      owner: "Production",
      title: `Work the Fridays (${u.fridays} this month)`,
      body: "Each Friday adds a day to making and packing together. It helps every line, but costs overtime.",
      target: now.kind === "making" ? `${lineName(now.lineIds[0])} making` : now.label,
      before: now.util,
      after: loads(u, fri.lv).find((x) => x.key === now.key)?.util ?? null,
      lines: effect(
        fri.lv,
        u.lines.map((l) => l.lineId),
      ),
      scenario: "fridays",
    });

  // offload — spare tubes and Rovema 5, to move part of the mix to
  if (over.some((r) => r.kind === "tube" || r.kind === "rovema")) {
    const spare = u.resources.filter(
      (r) =>
        (r.kind === "tube" && (r.utilActual ?? 1) < 0.5) || (r.kind === "offload" && r.hours > 0),
    );
    if (spare.length) {
      const w = over.find((r) => r.kind === "tube") ?? over[0];
      acts.push({
        key: "offload",
        owner: "Planning",
        title: "Move part of the mix to the free sizes",
        body: `${spare
          .map((r) =>
            r.kind === "offload"
              ? `${r.label} (offload) has only ${n0(r.hours)} h`
              : `${r.label} is at ${pc(r.utilActual ?? 0)}`,
          )
          .join(
            ", ",
          )}. The squeeze is all on ${w.label} — ask Sales to move part of it to a free size.`,
        target: w.label,
        before: w.utilActual!,
        after: null,
        lines: [],
        scenario: null,
      });
    }
  }

  // biggest drop on the worst line it touches first; caps after the rest
  const gain = (a: Action) =>
    a.lines.length
      ? Math.max(...a.lines.map((l) => l.before - l.after))
      : a.after == null
        ? -1
        : (a.before - a.after) * 0.5;
  return acts.sort((a, b) => gain(b) - gain(a));
}
