// Plan adherence › Utilization v3 (mockup "Utilization v3", Ala approved 3 Dec
// 2026): how much the month can take, a what-if on the levers, and the
// suggested actions — all worked out from `utilization()` with no new data.
//
// Every number here is at the pace the machines really run ("Actual pace").
//   ceiling   = what a resource could pack at the 85% target:
//               cartons × 85% ÷ today's load (the plan's own mix).
//   what-if   = the same hours against changed availability:
//               available ∝ units side by side × (working days + Fridays),
//               and ÷ the pace set on the lever instead of today's.
//   actions   = per resource over 85%: cap it, raise the pace, add a tube,
//               crews, Fridays, and the spare tubes to move the mix to.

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

export interface Load {
  key: string;
  label: string;
  /** "making" for a line's semi-finished capacity. */
  kind: Resource["kind"] | "making";
  lineIds: string[];
  util: number | null;
}

const paceFor = (r: Resource, lv: Levers) =>
  r.paceGroup === "rovema"
    ? (lv.rovemaPace ?? r.pace)
    : r.paceGroup === "twist"
      ? (lv.twistPace ?? r.pace)
      : r.pace;

/** One resource's load at actual pace under the levers. */
export function loadOf(u: Utilization, r: Resource, lv: Levers): number | null {
  const days = u.workingDays;
  if (days <= 0) return null;
  // manual with no crew limit is judged against one crew on every shift
  const avail = r.available ?? (r.kind === "manual" ? 24 * days : null);
  if (avail == null || avail <= 0) return null;
  const perUnitDay = avail / Math.max(1, r.parallel) / days;
  const units = lv.parallel[r.key] ?? r.parallel;
  const a = Math.max(1, units) * perUnitDay * (days + lv.fridays);
  return r.hours / Math.max(0.05, paceFor(r, lv)) / a;
}

/** Every counted step (lines' making, packing resources) under the levers. */
export function loads(u: Utilization, lv: Levers): Load[] {
  const k = u.workingDays / Math.max(1, u.workingDays + lv.fridays);
  const out: Load[] = u.lines.map((l) => ({
    key: `making:${l.lineId}`,
    label: "Making",
    kind: "making",
    lineIds: [l.lineId],
    util: l.util == null ? null : l.util * k,
  }));
  for (const r of u.resources)
    if (r.kind !== "offload")
      out.push({
        key: r.key,
        label: r.label,
        kind: r.kind,
        lineIds: r.lineIds,
        util: loadOf(u, r, lv),
      });
  return out;
}

export const worstOf = (ls: Load[]) =>
  ls.reduce<Load | null>((w, l) => (l.util != null && (!w || l.util > w.util!) ? l : w), null);

export interface Ceiling {
  key: string;
  label: string;
  unit: "ctn" | "kg";
  plan: number;
  /** Most it can take at 85% and today's pace. */
  max: number;
  util: number;
  drivers: Driver[];
}

/** What the month can take on each step over the 85% target, worst first. */
export function ceilings(u: Utilization): Ceiling[] {
  const out: Ceiling[] = [];
  for (const r of u.resources) {
    const v = r.utilActual;
    if (r.kind === "offload" || v == null || v <= UTIL_TARGET || r.cartons <= 0) continue;
    out.push({
      key: r.key,
      label: r.label,
      unit: "ctn",
      plan: r.cartons,
      max: (r.cartons * UTIL_TARGET) / v,
      util: v,
      drivers: r.drivers.slice(0, 3),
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
      });
  return out.sort((a, b) => b.util - a.util);
}

export type Owner = "Planning" | "Production" | "Maintenance" | "HR";

export interface Action {
  key: string;
  owner: Owner;
  /** Arabic, as Ala writes to the team. */
  title: string;
  body: string;
  /** The step it moves, before → after (after null: no number to show). */
  target: string;
  before: number;
  after: number | null;
}

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
/** Isolates a Latin label or a % inside Arabic text so it reads in order. */
const iso = (t: string) => `\u2068${t}\u2069`;
const pc = (v: number) => iso(`${Math.round(v * 100)}%`);
const tons = (kg: number) =>
  `${(kg / 1000).toLocaleString("en-US", { maximumFractionDigits: 0 })} طن`;

/** The suggested actions for the month, biggest effect first. */
export function suggestions(u: Utilization, lineName: (id: string) => string): Action[] {
  const acts: Action[] = [];
  const over = u.resources.filter((r) => r.kind !== "offload" && (r.utilActual ?? 0) > UTIL_TARGET);

  for (const r of over) {
    const v = r.utilActual!;
    const max = (r.cartons * UTIL_TARGET) / v;
    const top = r.drivers
      .slice(0, 2)
      .map((d) => `${d.name} (${n0(d.cartons)} كرتونة)`)
      .join(" و ");
    acts.push({
      key: `cap:${r.key}`,
      owner: "Planning",
      title: `حدّ ${iso(r.label)} في الـ forecast`,
      body:
        `الشهر يستحمل حوالي ${n0(max)} كرتونة على الـ 85% بالسرعة الفعلية، والخطة ${n0(r.cartons)}` +
        (r.cartons > max ? ` (زيادة ${n0(r.cartons - max)}). ` : ". ") +
        (top ? `أكبر الأصناف: ${top}. ` : "") +
        "الزيادة تتأجل للشهر اللي بعده أو تتحول لصنف على مورد فاضي.",
      target: r.label,
      before: v,
      after: UTIL_TARGET,
    });
    if (r.kind === "tube" && r.maxParallel != null && r.parallel < r.maxParallel) {
      const lv = { ...NO_CHANGE, parallel: { [r.key]: r.parallel + 1 } };
      acts.push({
        key: `tube:${r.key}`,
        owner: "Production",
        title: `${iso(r.label)}: تيوب زيادة (${r.parallel + 1} بدل ${r.parallel})`,
        body: `أي Rovema تقدر تشغّل المقاس ده، بس عندنا ${r.parallel} تيوب بس. تيوب زيادة بيخلّي ماكينة كمان تشتغل عليه. خلي بالك إن الـ Rovema كلها مع بعض بتفضل زي ما هي.`,
        target: r.label,
        before: v,
        after: loadOf(u, r, lv),
      });
    }
    if (r.kind === "manual") {
      const need = Math.ceil((r.crewsPerShift ?? v) - 1e-9);
      if (need > r.parallel) {
        const lv = { ...NO_CHANGE, parallel: { [r.key]: need } };
        const crew = r.workersPerShift && need ? r.workersPerShift / need : null;
        acts.push({
          key: `crew:${r.key}`,
          owner: "HR",
          title: `${need} أطقم ${iso(r.label)} في كل وردية`,
          body:
            `الخطة محتاجة ${(r.crewsPerShift ?? v).toFixed(1)} طقم شغالين مع بعض` +
            (crew ? `، يعني ${need * crew} فرد في الوردية بدل ${r.parallel * crew}` : "") +
            ". ولو مش متاح، عبّي من آخر الشهر اللي قبله.",
          target: r.label,
          before: v,
          after: loadOf(u, r, lv),
        });
      }
    }
  }

  // pace — one action per machine group, judged on its worst resource
  for (const g of ["rovema", "twist"] as const) {
    const rs = over.filter((r) => r.paceGroup === g);
    if (!rs.length) continue;
    const ms = u.machinePaces.filter((m) => m.group === g);
    if (!ms.length) continue;
    const best = Math.max(...ms.map((m) => m.pace));
    const cur = rs[0].pace;
    if (best <= cur + 0.01) continue;
    const worst = rs.reduce((a, b) => ((a.utilActual ?? 0) >= (b.utilActual ?? 0) ? a : b));
    const lv = { ...NO_CHANGE, [g === "rovema" ? "rovemaPace" : "twistPace"]: best };
    const slow = ms
      .filter((m) => m.pace < best - 0.05)
      .map((m) => iso(`${m.name} ${Math.round(m.pace * 100)}%`))
      .join("، ");
    acts.push({
      key: `pace:${g}`,
      owner: "Maintenance",
      title: `رفّع سرعة الـ ${iso(g === "rovema" ? "Rovema" : "Twist")} لمستوى أحسن ماكينة (${pc(best)})`,
      body: `المتوسط النهارده ${pc(cur)} من السرعة المضبوطة. ${slow ? `الأبطأ: ${slow}. ` : ""}لو كلهم وصلوا ${pc(best)} الضغط بيقل من غير ماكينة جديدة. ابدأ بأعلى أعطالها في Fix & verify.`,
      target: worst.label,
      before: worst.utilActual!,
      after: loadOf(u, worst, lv),
    });
  }

  // making over target
  for (const l of u.lines) {
    if (l.util == null || l.capacityKg == null || l.util <= UTIL_TARGET) continue;
    acts.push({
      key: `making:${l.lineId}`,
      owner: "Planning",
      title: `حدّ تصنيع ${lineName(l.lineId)}`,
      body: `الخط يقدر يعمل حوالي ${tons(l.capacityKg * UTIL_TARGET)} على الـ 85% في الشهر، والخطة ${tons(l.planKg)}. لو التغليف لحق، التصنيع هيفضل عنق الزجاجة.`,
      target: `${lineName(l.lineId)} making`,
      before: l.util,
      after: UTIL_TARGET,
    });
  }

  // Fridays — one action on the worst step overall
  const now = worstOf(loads(u, NO_CHANGE));
  if (u.fridays > 0 && now?.util != null && now.util > UTIL_TARGET) {
    const lv = { ...NO_CHANGE, fridays: u.fridays };
    const after = loads(u, lv).find((x) => x.key === now.key)?.util ?? null;
    acts.push({
      key: "fridays",
      owner: "Production",
      title: `شغّل الجمع (${u.fridays} في الشهر)`,
      body: `كل جمعة بتزوّد يوم على التصنيع والتغليف مع بعض. بتساعد على كل الخطوط، بس بتكلّف أوفر تايم.`,
      target: now.kind === "making" ? `${lineName(now.lineIds[0])} making` : now.label,
      before: now.util,
      after,
    });
  }

  // offload — spare tubes and Rovema 5, to move part of the mix to
  if (over.some((r) => r.kind === "tube" || r.kind === "rovema")) {
    const spare = u.resources.filter(
      (r) =>
        (r.kind === "tube" && (r.utilActual ?? 1) < 0.5) || (r.kind === "offload" && r.hours > 0),
    );
    if (spare.length) {
      const worst = over.find((r) => r.kind === "tube") ?? over[0];
      acts.push({
        key: "offload",
        owner: "Planning",
        title: "حوّل جزء من الخلطة للمقاسات الفاضية",
        body: `${spare
          .map((r) =>
            r.kind === "offload"
              ? `${iso(`${r.label} (offload)`)} عليها ${n0(r.hours)} ساعة بس`
              : `${iso(r.label)} عليه ${pc(r.utilActual ?? 0)}`,
          )
          .join(
            "، ",
          )}. الضغط كله على ${iso(worst.label)}، فاعرض على المبيعات تحويل جزء منه لمقاس فاضي.`,
        target: worst.label,
        before: worst.utilActual!,
        after: null,
      });
    }
  }

  return acts.sort(
    (a, b) =>
      (b.after == null ? 0 : b.before - b.after) - (a.after == null ? 0 : a.before - a.after),
  );
}
