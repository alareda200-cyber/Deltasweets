// Maintenance › "Fix & verify" (monthly upgrade, December 2026).
//
// Two questions the page could not answer before:
//   1. Which faults keep coming back with nobody acting on them?
//   2. When someone did act, did the fault actually get better?
//
// Actions live in fault_actions (20261126120000_fault_actions.sql). The
// verdict is never stored: it is worked out here from the fault log, so it
// always follows maintenance_events.
//
// Counting is the Maintenance page's:
// - events come in already collapsed (collapseStoppageEvents), so a stoppage
//   counts once with its own window;
// - minutes are eventDowntimeMinutes (closed time left out; open faults and
//   faults where the line kept running count 0 min but still count as a stop);
// - preventive is not a fault and is left out;
// - a fault = line + faultKey(title), as in Top losses and Getting worse;
// - days are local calendar days of the stop's start; the window ends
//   yesterday (today is still running).
//
// Verify: minutes a day on the line's run days before the done day vs after
// it. A run day = a day the line has a daily entry or any logged event, and
// is not fully closed. The done day itself is in neither side.
import { iso } from "@/lib/date-utils";
import { eventDowntimeMinutes, faultKey, type ClosedDays } from "@/lib/maintenance-format";
import type { MaintenanceEvent } from "@/lib/queries";

export const FV_NEED_DAYS = 28;
export const FV_WEEKS = 12;
/** A repeat fault: at least this many stops on at least this many days in the 28. */
export const FV_MIN_STOPS = 4;
export const FV_MIN_DAYS = 3;
/** Run days compared on each side of the done day. */
export const FV_SIDE_DAYS = 14;
/** Run days after the done day before a verdict is given. */
export const FV_JUDGE_DAYS = 7;
/** After ÷ before (minutes a day). */
export const FV_WORKING = 0.7;
export const FV_SMALL = 0.9;
/** How far back the page reads events for an old action's "before" side. */
export const FV_MAX_LOOKBACK_DAYS = 200;

export type ActionKind = "adjust" | "repair" | "replace" | "clean" | "root_cause" | "other";
export const ACTION_KINDS: { value: ActionKind; label: string }[] = [
  { value: "adjust", label: "Adjust" },
  { value: "repair", label: "Repair" },
  { value: "replace", label: "Replace part" },
  { value: "clean", label: "Clean" },
  { value: "root_cause", label: "Find the root cause" },
  { value: "other", label: "Other" },
];
export function kindLabel(k: string): string {
  return ACTION_KINDS.find((x) => x.value === k)?.label ?? "Other";
}

export interface FaultAction {
  id: string;
  line_id: string;
  fault_key: string;
  fault_title: string;
  action: string;
  kind: ActionKind;
  owner: string | null;
  due_on: string | null;
  done_on: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type ActionState =
  | "open" // not done, not past due
  | "late" // not done, past due
  | "checking" // done, fewer than 7 run days since
  | "working"
  | "small"
  | "not_working"
  | "no_before"; // done, but the fault had no run days before to compare with

export interface SideStats {
  /** Run days counted. */
  days: number;
  stops: number;
  minutes: number;
  stopsPerDay: number;
  minutesPerDay: number;
}

export interface ActionRow {
  action: FaultAction;
  lineName: string;
  state: ActionState;
  /** after ÷ before, minutes a day (null without both sides). */
  ratio: number | null;
  before: SideStats | null;
  after: SideStats | null;
  /** kg a day back (positive) or lost (negative) at the line's plan pace. */
  kgPerDay: number | null;
  /** Calendar days around the done day for the chart, oldest first. */
  series: { day: string; minutes: number; run: boolean }[];
  /** Index of the done day in series (-1 when not done or out of range). */
  doneIndex: number;
}

export interface NeedRow {
  key: string;
  lineId: string;
  lineName: string;
  /** Spelling of the latest stop. */
  title: string;
  stops: number;
  minutes: number;
  /** ≈ kg lost in the 28 days (Fault cost's rule), null when not priced. */
  kg: number | null;
  /** Days of the 28 with at least one stop. */
  days: number;
  /** Stops by shift: A 08–16, B 16–24, C 00–08 (local start time). */
  shifts: [number, number, number];
  /** Stops a week, oldest first (12 weeks ending yesterday). */
  weekly: number[];
  /** Most recent finished action that did not fix it, if any. */
  tried: ActionRow | null;
}

export interface FixVerifyResult {
  from: string;
  to: string;
  needs: NeedRow[];
  actions: ActionRow[];
  counts: {
    needs: number;
    needMinutes: number;
    open: number;
    late: number;
    checking: number;
    working: number;
    small: number;
    notWorking: number;
  };
}

function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 1000; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The first day the page must read events from, so every action's "before" side is covered. */
export function fixVerifyFrom(today: string, actions: Pick<FaultAction, "done_on">[]): string {
  const yesterday = addDays(today, -1);
  let from = addDays(yesterday, -(FV_WEEKS * 7 - 1));
  for (const a of actions) {
    if (!a.done_on) continue;
    // 14 run days before, with room for closed days and quiet days.
    const need = addDays(a.done_on, -(FV_SIDE_DAYS * 2 + 7));
    if (need < from) from = need;
  }
  const floor = addDays(yesterday, -FV_MAX_LOOKBACK_DAYS);
  return from < floor ? floor : from;
}

export function shiftOf(startedAt: string): 0 | 1 | 2 {
  const h = new Date(startedAt).getHours();
  if (h >= 8 && h < 16) return 0;
  if (h >= 16) return 1;
  return 2;
}

function side(days: string[], byDay: Map<string, { stops: number; minutes: number }>): SideStats {
  let stops = 0;
  let minutes = 0;
  for (const d of days) {
    const v = byDay.get(d);
    if (v) {
      stops += v.stops;
      minutes += v.minutes;
    }
  }
  const n = days.length;
  return {
    days: n,
    stops,
    minutes,
    stopsPerDay: n ? stops / n : 0,
    minutesPerDay: n ? minutes / n : 0,
  };
}

export function verdictOf(ratio: number): "working" | "small" | "not_working" {
  if (ratio <= FV_WORKING) return "working";
  if (ratio <= FV_SMALL) return "small";
  return "not_working";
}

export function fixVerify(input: {
  /** Collapsed events (collapseStoppageEvents) of the read window. */
  events: MaintenanceEvent[];
  /** Daily entries of the read window: line_id + entry_date are enough. */
  entries: { line_id: string; entry_date: string }[];
  actions: FaultAction[];
  closed: ClosedDays;
  lineNames: Map<string, string>;
  /** Plan pace, kg a minute, per line (Fault cost's rule); missing = no kg. */
  pace: Map<string, number>;
  /** kg per fault key (`line|faultKey`) over the 28 days, from faultCost. */
  kgByKey?: Map<string, number>;
  today: string;
  /** Only this line (the page's line filter), or every line. */
  lineId?: string | null;
}): FixVerifyResult {
  const to = addDays(input.today, -1);
  const needFrom = addDays(to, -(FV_NEED_DAYS - 1));
  const weeksFrom = addDays(to, -(FV_WEEKS * 7 - 1));
  const lineOk = (id: string | null) => !!id && (!input.lineId || id === input.lineId);

  // Per fault: stops and minutes a day over everything read.
  type Group = {
    lineId: string;
    byDay: Map<string, { stops: number; minutes: number }>;
    title: string;
    latest: string;
    shifts: [number, number, number];
  };
  const groups = new Map<string, Group>();
  // Run days per line.
  const runDays = new Map<string, Set<string>>();
  const markRun = (lineId: string, day: string) => {
    let s = runDays.get(lineId);
    if (!s) runDays.set(lineId, (s = new Set()));
    s.add(day);
  };
  for (const e of input.entries) if (lineOk(e.line_id)) markRun(e.line_id, e.entry_date);

  for (const e of input.events) {
    if (!lineOk(e.line_id)) continue;
    const lineId = e.line_id as string;
    const day = iso(new Date(e.started_at));
    if (day > to) continue;
    markRun(lineId, day);
    if (e.type === "preventive") continue;
    const key = `${lineId}|${faultKey(e.title)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        lineId,
        byDay: new Map(),
        title: e.title.trim(),
        latest: e.started_at,
        shifts: [0, 0, 0],
      };
      groups.set(key, g);
    }
    const minutes = eventDowntimeMinutes(e, input.closed);
    const v = g.byDay.get(day) ?? { stops: 0, minutes: 0 };
    v.stops += 1;
    v.minutes += minutes;
    g.byDay.set(day, v);
    if (e.started_at >= g.latest) {
      g.latest = e.started_at;
      g.title = e.title.trim();
    }
    if (day >= needFrom) g.shifts[shiftOf(e.started_at)] += 1;
  }

  // A day fully closed for the line is never a run day.
  const fullyClosed = (lineId: string, day: string) => {
    const s = parseDay(day);
    const e = parseDay(addDays(day, 1));
    return input.closed.closedMinutes(lineId, s, e) >= 24 * 60 - 1;
  };
  const sortedRunDays = new Map<string, string[]>();
  for (const [lineId, set] of runDays) {
    sortedRunDays.set(lineId, [...set].filter((d) => !fullyClosed(lineId, d)).sort());
  }

  // ---- actions
  const actionRows: ActionRow[] = [];
  for (const a of input.actions) {
    if (!lineOk(a.line_id)) continue;
    const key = `${a.line_id}|${a.fault_key}`;
    const g = groups.get(key);
    const byDay = g?.byDay ?? new Map();
    const lineName = input.lineNames.get(a.line_id) ?? "—";
    const pace = input.pace.get(a.line_id) ?? null;
    if (!a.done_on) {
      const late = !!a.due_on && a.due_on < input.today;
      actionRows.push({
        action: a,
        lineName,
        state: late ? "late" : "open",
        ratio: null,
        before: null,
        after: null,
        kgPerDay: null,
        series: [],
        doneIndex: -1,
      });
      continue;
    }
    const runs = sortedRunDays.get(a.line_id) ?? [];
    const beforeDays = runs.filter((d) => d < a.done_on!).slice(-FV_SIDE_DAYS);
    const afterDays = runs.filter((d) => d > a.done_on! && d <= to).slice(0, FV_SIDE_DAYS);
    const before = side(beforeDays, byDay);
    const after = side(afterDays, byDay);
    let state: ActionState;
    let ratio: number | null = null;
    if (after.days < FV_JUDGE_DAYS) state = "checking";
    else if (before.days === 0 || before.minutesPerDay <= 0) state = "no_before";
    else {
      ratio = after.minutesPerDay / before.minutesPerDay;
      state = verdictOf(ratio);
    }
    if (state === "checking" && before.minutesPerDay > 0 && after.days > 0)
      ratio = after.minutesPerDay / before.minutesPerDay;
    const kgPerDay =
      pace !== null && after.days > 0 && before.days > 0
        ? (before.minutesPerDay - after.minutesPerDay) * pace
        : null;
    const seriesFrom = beforeDays[0] ?? addDays(a.done_on, -FV_SIDE_DAYS);
    const seriesTo = afterDays.length ? afterDays[afterDays.length - 1] : a.done_on;
    const runSet = new Set(runs);
    const series = daysBetween(seriesFrom, seriesTo > to ? to : seriesTo).map((d) => ({
      day: d,
      minutes: byDay.get(d)?.minutes ?? 0,
      run: runSet.has(d),
    }));
    actionRows.push({
      action: a,
      lineName,
      state,
      ratio,
      before: beforeDays.length ? before : null,
      after: afterDays.length ? after : null,
      kgPerDay,
      series,
      doneIndex: series.findIndex((s) => s.day === a.done_on),
    });
  }
  const stateOrder: Record<ActionState, number> = {
    late: 0,
    not_working: 1,
    open: 2,
    checking: 3,
    small: 4,
    no_before: 5,
    working: 6,
  };
  actionRows.sort(
    (x, y) =>
      stateOrder[x.state] - stateOrder[y.state] ||
      (y.action.done_on ?? y.action.due_on ?? "").localeCompare(
        x.action.done_on ?? x.action.due_on ?? "",
      ) ||
      y.action.created_at.localeCompare(x.action.created_at),
  );

  // ---- faults that need an action
  const byFault = new Map<string, ActionRow[]>();
  for (const r of actionRows) {
    const k = `${r.action.line_id}|${r.action.fault_key}`;
    const list = byFault.get(k) ?? [];
    list.push(r);
    byFault.set(k, list);
  }
  const covered = new Set<ActionState>(["open", "late", "checking", "working", "no_before"]);
  const weekStarts = Array.from({ length: FV_WEEKS }, (_, i) => addDays(weeksFrom, i * 7));
  const needs: NeedRow[] = [];
  for (const [key, g] of groups) {
    let stops = 0;
    let minutes = 0;
    let days = 0;
    for (const [d, v] of g.byDay) {
      if (d < needFrom || d > to) continue;
      stops += v.stops;
      minutes += v.minutes;
      days += 1;
    }
    if (stops < FV_MIN_STOPS || days < FV_MIN_DAYS) continue;
    const acts = byFault.get(key) ?? [];
    if (acts.some((r) => covered.has(r.state))) continue;
    const tried =
      [...acts]
        .filter((r) => r.state === "not_working" || r.state === "small")
        .sort((x, y) => (y.action.done_on ?? "").localeCompare(x.action.done_on ?? ""))[0] ?? null;
    const weekly = weekStarts.map((ws) => {
      const we = addDays(ws, 6);
      let n = 0;
      for (const [d, v] of g.byDay) if (d >= ws && d <= we) n += v.stops;
      return n;
    });
    needs.push({
      key,
      lineId: g.lineId,
      lineName: input.lineNames.get(g.lineId) ?? "—",
      title: g.title,
      stops,
      minutes,
      kg: input.kgByKey?.get(key) ?? null,
      days,
      shifts: g.shifts,
      weekly,
      tried,
    });
  }
  needs.sort(
    (a, b) => b.minutes - a.minutes || b.stops - a.stops || a.title.localeCompare(b.title),
  );

  const count = (s: ActionState) => actionRows.filter((r) => r.state === s).length;
  return {
    from: needFrom,
    to,
    needs,
    actions: actionRows,
    counts: {
      needs: needs.length,
      needMinutes: needs.reduce((s, n) => s + n.minutes, 0),
      open: count("open"),
      late: count("late"),
      checking: count("checking"),
      working: count("working"),
      small: count("small"),
      notWorking: count("not_working"),
    },
  };
}

// ---------------------------------------------------------------------------
// Labels shared by the card and the PDF.

export const STATE_LABEL: Record<ActionState, string> = {
  open: "Open",
  late: "Late",
  checking: "Checking",
  working: "Working",
  small: "Small change",
  not_working: "Not working",
  no_before: "Done",
};

/** "−47% min", "+37% min" */
export function changeLabel(ratio: number | null): string {
  if (ratio === null) return "";
  const pct = Math.round((ratio - 1) * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct)}% min`;
}

export function stateLine(r: ActionRow, dayLabel: (d: string) => string): string {
  switch (r.state) {
    case "open":
      return r.action.due_on ? `Open · due ${dayLabel(r.action.due_on)}` : "Open";
    case "late":
      return `Late · due ${dayLabel(r.action.due_on!)}`;
    case "checking":
      return `Checking · ${r.after?.days ?? 0} of ${FV_JUDGE_DAYS} days`;
    case "working":
    case "small":
    case "not_working":
      return `${STATE_LABEL[r.state]} · ${changeLabel(r.ratio)}`;
    case "no_before":
      return "Done · nothing to compare";
  }
}

export const FV_RULES = [
  `Needs an action = a fault with at least ${FV_MIN_STOPS} stops on ${FV_MIN_DAYS} or more of the last ${FV_NEED_DAYS} days, with no open, checking or working action. Ranked by minutes. A stoppage counts once; preventive is left out.`,
  "≈ kg = minutes on days with a daily entry × the line's plan pace (making plan ÷ available minutes), the same rule as Fault cost.",
  `Verify = minutes a day on the ${FV_SIDE_DAYS} days the line ran before the done day vs the days after (up to ${FV_SIDE_DAYS}). Judged after ${FV_JUDGE_DAYS} days: ≤ ${FV_WORKING * 100}% of before = Working, up to ${FV_SMALL * 100}% = Small change, above = Not working.`,
];
