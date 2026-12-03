// Plan adherence › Utilization (mockups "Jammy Utilization", 2 Dec 2026,
// "Utilization v3" and "Utilization ops audit", 3 Dec 2026): can we make the
// month's plan, where's the squeeze, what to do, and a scenario planner that
// answers in cartons a day. Every number is at the pace the machines really
// run. Numbers: src/lib/utilization.ts and utilization-plan.ts.
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { UTIL_TARGET, type Resource, type Utilization } from "@/lib/utilization";
import {
  ceilings,
  lineVerdicts,
  loads,
  NO_CHANGE,
  scenarios,
  suggestions,
  worstOf,
  type Levers,
  type Load,
  type Scenario,
} from "@/lib/utilization-plan";

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const t1 = (kg: number) => `${(kg / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} t`;
const tone = (v: number | null) =>
  v == null ? "muted" : v > 1 ? "bad" : v > UTIL_TARGET ? "warn" : "ok";
const TEXT = {
  ok: "text-success-strong",
  warn: "text-warning-strong",
  bad: "text-destructive-strong",
  muted: "text-muted-foreground",
} as const;
const BAR = {
  ok: "bg-success-strong",
  warn: "bg-warning-strong",
  bad: "bg-destructive-strong",
  muted: "bg-muted-foreground/40",
} as const;

function Gauge({ v }: { v: number | null }) {
  const t = tone(v);
  return (
    <span
      className="relative block h-2 w-full overflow-hidden rounded-full bg-muted"
      aria-hidden="true"
    >
      <span
        className={cn("absolute inset-y-0 left-0 rounded-full", BAR[t])}
        style={{ width: `${Math.min(100, (v ?? 0) * 100)}%` }}
      />
      <span
        className="absolute inset-y-0 w-0.5 bg-foreground/50"
        style={{ left: `${UTIL_TARGET * 100}%` }}
      />
    </span>
  );
}

const MONTH_NAME = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long" });
const MONTH_AR = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("ar-EG", { month: "long" });

const assumed = (l: Load) =>
  l.assumedCrews != null
    ? ` (assumes ${l.assumedCrews} crew${l.assumedCrews === 1 ? "" : "s"} a shift)`
    : "";

/** The banner on top of Plan adherence when the month's plan is over capacity. */
export function UtilizationBanner({
  u,
  lineName,
  onOpen,
}: {
  u: Utilization | null;
  lineName: (id: string | null) => string;
  onOpen?: () => void;
}) {
  if (!u || !u.configured) return null;
  const over = lineVerdicts(u, NO_CHANGE).filter((x) => (x.worst?.util ?? 0) > 1);
  if (over.length === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
      data-testid="util-banner"
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-destructive-strong font-extrabold text-white">
        !
      </span>
      <p className="min-w-0 flex-1">
        <b className="text-destructive-strong">
          {MONTH_NAME(u.month)} plan is above capacity on {over.length} line
          {over.length === 1 ? "" : "s"}.
        </b>{" "}
        {over
          .map(
            ({ lineId, worst: w }) =>
              `${lineName(lineId)}: ${w!.kind === "making" ? "making" : w!.label} at ${pct(w!.util)}${assumed(w!)}`,
          )
          .join(" · ")}
        <span className="text-muted-foreground"> — at the pace the machines really run.</span>
      </p>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold md:min-h-9"
          data-pdf-exclude="true"
        >
          See utilization
        </button>
      )}
    </div>
  );
}

function ResourceRow({ r }: { r: Resource }) {
  const v = r.utilActual;
  const t = tone(v);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-border px-3 py-2.5 first:border-t-0 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_120px_70px] md:px-4">
      <div className="min-w-0">
        <p className="truncate font-semibold">{r.label}</p>
        <p className="text-[11.5px] text-muted-foreground">{r.detail}</p>
      </div>
      <span className={cn("text-right text-lg font-extrabold tabular-nums md:order-4", TEXT[t])}>
        {r.kind === "offload" ? "—" : pct(v)}
      </span>
      <div className="col-span-2 md:col-span-1 md:order-2">
        {r.kind !== "offload" && <Gauge v={v} />}
      </div>
      <p className="col-span-2 text-[11.5px] tabular-nums text-muted-foreground md:order-3 md:col-span-1 md:text-right">
        {r.kind === "manual"
          ? `${r.crewsPerShift!.toFixed(2)} crews a shift · ${r.workersPerShift} people`
          : `${n0(r.hours / Math.max(0.05, r.pace))} of ${r.available == null ? "—" : n0(r.available)} h`}
      </p>
    </li>
  );
}

const Card = ({
  title,
  sub,
  right,
  children,
  testId,
  pdfExclude,
}: {
  title: string;
  sub?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
  pdfExclude?: boolean;
}) => (
  <section
    className="min-w-0 rounded-2xl border border-border bg-card p-3 shadow-card md:p-4"
    data-testid={testId}
    data-pdf-exclude={pdfExclude ? "true" : undefined}
  >
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold md:text-base">{title}</h2>
        {sub && <p className="text-[11.5px] text-muted-foreground">{sub}</p>}
      </div>
      {right}
    </div>
    {children}
  </section>
);

/** Ring gauge of the worst step: full ring = 150%, dot = the 85% target. */
function Dial({ v }: { v: number | null }) {
  const R = 52;
  const C = 2 * Math.PI * R;
  const a = Math.min(1.5, v ?? 0) / 1.5;
  const t = tone(v);
  const ang = ((UTIL_TARGET / 1.5) * 360 - 90) * (Math.PI / 180);
  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg viewBox="0 0 128 128" className="h-full w-full" aria-hidden="true">
        <circle cx="64" cy="64" r={R} fill="none" strokeWidth="11" className="stroke-muted" />
        <circle
          cx="64"
          cy="64"
          r={R}
          fill="none"
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={`${a * C} ${C}`}
          transform="rotate(-90 64 64)"
          className={cn("stroke-current", TEXT[t])}
        />
        <circle
          cx={64 + R * Math.cos(ang)}
          cy={64 + R * Math.sin(ang)}
          r="3.5"
          className="fill-foreground"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <b className={cn("text-2xl font-extrabold tabular-nums leading-none", TEXT[t])}>{pct(v)}</b>
        <span className="text-[11px] text-muted-foreground">worst step</span>
      </div>
    </div>
  );
}

const stepLabel = (l: Load, lineName: (id: string | null) => string) =>
  l.kind === "making" ? `${lineName(l.lineIds[0])} making` : l.label;

/** The floor's name for a step, in Arabic. */
const arName = (l: Load, lineName: (id: string | null) => string) => {
  switch (l.kind) {
    case "making":
      return `تصنيع ${lineName(l.lineIds[0])}`;
    case "tube":
      return `أكياس ${l.label.replace("Tube", "تيوب")}`;
    case "rovema":
      return "ماكينات Rovema مع بعض";
    case "twist":
      return "Twist (بكتين ميكس)";
    case "manual":
      return `تعبئة يدوي: ${l.label}`;
    default:
      return l.label;
  }
};
const UNIT_AR = { ctn: "كرتونة", t: "طن", mh: "ساعة ماكينة" } as const;
const perDay = (l: Load, v: number) =>
  l.unit === "t"
    ? v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : n0(v);

function PlanCheck({
  u,
  steps,
  lineName,
}: {
  u: Utilization;
  steps: Load[];
  lineName: (id: string | null) => string;
}) {
  const worst = worstOf(steps);
  const perLine = lineVerdicts(u, NO_CHANGE, steps);
  const over = perLine.filter((x) => (x.worst?.util ?? 0) > 1);
  const w = worst?.util ?? null;
  return (
    <section
      className="flex min-w-0 flex-col items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-card sm:flex-row sm:items-center md:gap-5 md:p-4"
      data-testid="util-check"
    >
      <Dial v={w} />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Plan check
        </p>
        <p className={cn("text-base font-bold md:text-lg", TEXT[tone(w)])}>
          {over.length
            ? `The plan doesn't fit on ${over.length} of ${u.lines.length} line${u.lines.length === 1 ? "" : "s"}`
            : w != null && w > UTIL_TARGET
              ? "It fits, but tight"
              : "The plan fits"}
        </p>
        <p dir="rtl" className="text-right text-sm text-muted-foreground">
          {over.length
            ? `الخطة أكبر من طاقة ${over.map((x) => lineName(x.lineId)).join(" و ")}، فالفرق هنا مش تقصير إنتاج.`
            : w != null && w > UTIL_TARGET
              ? "الخطة داخلة في الطاقة، بس فوق الـ 85%، فمفيش مساحة لأي عطل."
              : "الخطة جوه الطاقة وفيه مساحة."}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {perLine.map(({ lineId, worst: b }) => (
            <span
              key={lineId}
              className={cn(
                "rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-semibold",
                TEXT[tone(b?.util ?? null)],
              )}
            >
              {lineName(lineId)} · {b ? <bdi>{stepLabel(b, lineName)}</bdi> : "—"}{" "}
              {b && pct(b.util)}
              {b?.assumedCrews != null && (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · assumes {b.assumedCrews} crew
                </span>
              )}
            </span>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          The line is the 85% mark: 15% is kept for faults and changeovers.
        </p>
      </div>
    </section>
  );
}

const ORDER: Record<Load["kind"], number> = {
  making: 0,
  tube: 1,
  twist: 2,
  rovema: 3,
  manual: 4,
  offload: 5,
};
const GROUP: Record<Load["kind"], string> = {
  making: "Making",
  tube: "Packing",
  twist: "Packing",
  rovema: "Packing",
  manual: "Manual",
  offload: "Offload",
};
/** Steps under this load fold into one "also" line in the pipeline. */
const SMALL = 0.1;

function Pipeline({
  u,
  steps,
  lineName,
}: {
  u: Utilization;
  steps: Load[];
  lineName: (id: string | null) => string;
}) {
  return (
    <Card
      title="Where's the squeeze"
      sub="Each line from making to packing. The tightest step is marked."
      testId="util-pipeline"
    >
      <div className="flex flex-col gap-3">
        {u.lines.map((l) => {
          const all = steps
            .filter((s) => s.lineIds.includes(l.lineId))
            .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
          const b = worstOf(all);
          const st = all.filter((s) => s === b || (s.util ?? 0) >= SMALL);
          const small = all.filter((s) => !st.includes(s));
          return (
            <div
              key={l.lineId}
              className="grid min-w-0 gap-2 md:grid-cols-[130px_minmax(0,1fr)] md:items-center"
            >
              <p className="flex items-baseline justify-between gap-2 md:flex-col md:items-start md:gap-0">
                <span className="font-bold">{lineName(l.lineId)}</span>
                <span className="text-xs text-muted-foreground">
                  bottleneck <b className={TEXT[tone(b?.util ?? null)]}>{pct(b?.util ?? null)}</b>
                </span>
              </p>
              <div className="min-w-0">
                <ol className="grid min-w-0 grid-cols-2 gap-2 pt-2 md:flex md:overflow-x-auto md:pb-1">
                  {st.map((s) => {
                    const bn = s === b;
                    return (
                      <li
                        key={s.key}
                        className={cn(
                          "relative min-w-0 rounded-xl border bg-muted/30 px-3 py-2 md:min-w-[132px] md:flex-1",
                          bn
                            ? "border-destructive-strong ring-2 ring-destructive/25"
                            : "border-border",
                        )}
                      >
                        {bn && (
                          <span className="absolute -top-2 left-2 rounded-full bg-destructive-strong px-2 text-[10px] font-extrabold tracking-wide text-white">
                            BOTTLENECK
                          </span>
                        )}
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          {GROUP[s.kind]}
                        </p>
                        <p className="truncate text-[13px] font-semibold" title={s.label}>
                          {s.label}
                        </p>
                        <p
                          className={cn(
                            "mb-1.5 text-xl font-extrabold tabular-nums",
                            TEXT[tone(s.util)],
                          )}
                        >
                          {pct(s.util)}
                        </p>
                        <Gauge v={s.util} />
                        {s.assumedCrews != null && (
                          <p className="mt-1 text-[10.5px] text-muted-foreground">
                            assumes {s.assumedCrews} crew a shift
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {small.length > 0 && (
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    Also:{" "}
                    {small.map((s, i) => (
                      <span key={s.key}>
                        {i > 0 && " · "}
                        <bdi>{s.label}</bdi> {pct(s.util)}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

const OWNER_TEXT = {
  Planning: "text-primary",
  Production: "text-success-strong",
  Maintenance: "text-warning-strong",
  HR: "text-violet-600 dark:text-violet-400",
} as const;

function Pill({ v }: { v: number }) {
  const t = tone(v);
  return (
    <span
      className={cn(
        "rounded-full px-2 text-xs font-bold tabular-nums",
        TEXT[t],
        t === "ok" ? "bg-success/15" : t === "warn" ? "bg-warning/15" : "bg-destructive/15",
      )}
    >
      {pct(v)}
    </span>
  );
}

function Actions({
  u,
  lineName,
  onTry,
}: {
  u: Utilization;
  lineName: (id: string | null) => string;
  onTry: (k: Scenario["key"]) => void;
}) {
  const acts = useMemo(() => suggestions(u, (id) => lineName(id)), [u, lineName]);
  return (
    <Card
      title="What to do"
      sub="Written from this month's numbers. Each shows the step before → after, and the line's bottleneck after it."
      testId="util-actions"
    >
      {acts.length === 0 ? (
        <p dir="rtl" className="text-right text-sm text-muted-foreground">
          مفيش أي مورد فوق الـ 85% في الشهر ده.
        </p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2 md:gap-3">
          {acts.map((a) => (
            <li
              key={a.key}
              className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-muted/30 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={cn(
                    "text-[11px] font-bold uppercase tracking-wide",
                    OWNER_TEXT[a.owner],
                  )}
                >
                  {a.owner}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="max-w-[160px] truncate">{a.target}</span>
                  <Pill v={a.before} />
                  {a.after != null && (
                    <>
                      <span aria-hidden="true">→</span>
                      <Pill v={a.after} />
                    </>
                  )}
                </span>
              </div>
              <p dir="rtl" className="text-right text-[15px] font-bold">
                {a.title}
              </p>
              <p dir="rtl" className="text-right text-[13.5px] text-muted-foreground">
                {a.body}
              </p>
              {a.lines.length > 0 && (
                <ul className="space-y-0.5 text-xs" data-testid="util-action-lines">
                  {a.lines.map((e) => (
                    <li key={e.lineId} className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{lineName(e.lineId)} after:</span>
                      <Pill v={e.after} />
                      <span className={TEXT[tone(e.after)]}>
                        {e.after > 1
                          ? "still doesn't fit"
                          : e.after > UTIL_TARGET
                            ? "tight"
                            : "fits"}
                      </span>
                      <span className="text-muted-foreground">
                        · <bdi>{e.label === "Making" ? "making" : e.label}</bdi>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {a.scenario && (
                <button
                  type="button"
                  onClick={() => onTry(a.scenario!)}
                  className="mt-1 min-h-11 self-start rounded-lg border border-border bg-card px-3 text-sm font-semibold md:min-h-8"
                  data-pdf-exclude="true"
                >
                  Try it in the planner ↓
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Stepper({
  id,
  label,
  value,
  min,
  max,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  hint: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-border py-2.5 first:border-t-0">
      <div className="flex items-center justify-between gap-3" dir="rtl">
        <span id={`${id}-l`} className="text-sm font-bold">
          {label}
        </span>
        <div className="flex items-center gap-1" dir="ltr" role="group" aria-labelledby={`${id}-l`}>
          <button
            type="button"
            aria-label="Less"
            disabled={value <= min}
            onClick={() => onChange(value - 1)}
            className="h-11 w-11 rounded-lg border border-border bg-muted/40 text-lg font-bold disabled:opacity-40 md:h-9 md:w-9"
          >
            −
          </button>
          <output id={id} className="min-w-12 text-center text-lg font-extrabold tabular-nums">
            {value}
          </output>
          <button
            type="button"
            aria-label="More"
            disabled={value >= max}
            onClick={() => onChange(value + 1)}
            className="h-11 w-11 rounded-lg border border-border bg-muted/40 text-lg font-bold disabled:opacity-40 md:h-9 md:w-9"
          >
            +
          </button>
        </div>
      </div>
      <p dir="rtl" className="text-right text-[11.5px] text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

function Slider({
  id,
  label,
  value,
  min,
  max,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  hint: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-border py-2.5 first:border-t-0">
      <div className="flex items-baseline justify-between gap-3" dir="rtl">
        <label htmlFor={id} className="text-sm font-bold">
          {label}
        </label>
        <span className="font-extrabold tabular-nums" dir="ltr">
          {value}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 w-full accent-primary md:h-7"
      />
      <p dir="rtl" className="text-right text-[11.5px] text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

const VERDICT = {
  ok: "هتلحق",
  warn: "هتلحق بالعافية",
  bad: "مش هتلحق",
  muted: "—",
} as const;
const STATUS = { ok: "✓ داخلة", warn: "● على الحافة", bad: "✗ مش هتلحق", muted: "—" } as const;

function ScenarioPlanner({
  u,
  lineName,
  pick,
  lv,
  setPick,
  setLv,
}: {
  u: Utilization;
  lineName: (id: string | null) => string;
  pick: Scenario["key"] | "today" | "custom";
  lv: Levers;
  setPick: (k: Scenario["key"] | "today" | "custom") => void;
  setLv: (lv: Levers) => void;
}) {
  const sc = useMemo(() => scenarios(u), [u]);
  const today = useMemo(() => loads(u, NO_CHANGE), [u]);
  const steps = useMemo(() => loads(u, lv), [u, lv]);
  const now = lineVerdicts(u, lv, steps);
  const before = lineVerdicts(u, NO_CHANGE, today);
  const fit = now.filter((x) => (x.worst?.util ?? 0) <= 1).length;
  const cur = sc.find((s) => s.key === pick);
  const rov = u.resources.find((r) => r.paceGroup === "rovema");
  const tw = u.resources.find((r) => r.paceGroup === "twist");
  const counted = u.resources.filter((r) => r.kind !== "offload");
  const tube = counted
    .filter((r) => r.kind === "tube" && r.maxParallel != null && r.maxParallel > r.parallel)
    .sort((a, b) => (b.utilActual ?? 0) - (a.utilActual ?? 0))[0];
  const crew = counted
    .filter((r) => r.kind === "manual")
    .sort((a, b) => (b.utilActual ?? 0) - (a.utilActual ?? 0))[0];
  const p100 = (v: number) => Math.round(v * 100);
  const set = (p: Partial<Levers>) => {
    setPick("custom");
    setLv({ ...lv, ...p });
  };
  const paces = (g: "rovema" | "twist") =>
    u.machinePaces
      .filter((m) => m.group === g)
      .map((m) => `${m.name} ${p100(m.pace)}%`)
      .join(" · ");
  const rows = steps
    .filter((s) => (s.util ?? 0) >= 0.05 && s.need != null && s.can != null)
    .sort((a, b) => (b.util ?? 0) - (a.util ?? 0));
  return (
    <section
      className="min-w-0 rounded-2xl border border-border bg-card p-3 shadow-card md:p-4"
      data-testid="util-whatif"
      data-pdf-exclude="true"
      id="util-planner"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold md:text-base">Scenario planner</h2>
          <p dir="rtl" className="text-right text-lg font-extrabold md:text-xl">
            نقدر نعمل خطة {MONTH_AR(u.month)}؟
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setPick("today");
            setLv(NO_CHANGE);
          }}
          className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold md:min-h-9"
        >
          Reset
        </button>
      </div>

      <div className="grid gap-2 md:grid-cols-3" data-testid="util-planner-lines">
        {now.map(({ lineId, worst: w }) => {
          const t = tone(w?.util ?? null);
          const b = before.find((x) => x.lineId === lineId)?.worst;
          const was = b && tone(b.util) !== t ? tone(b.util) : null;
          return (
            <div
              key={lineId}
              className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3"
            >
              <p className="flex items-center justify-between gap-2">
                <b>{lineName(lineId)}</b>
                <span className={cn("text-sm font-bold tabular-nums", TEXT[t])}>
                  {pct(w?.util ?? null)}
                </span>
              </p>
              <p dir="rtl" className={cn("text-right text-lg font-extrabold", TEXT[t])}>
                {VERDICT[t]}
                {was && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {" "}
                    (كانت {VERDICT[was]})
                  </span>
                )}
              </p>
              {w && w.need != null && w.can != null && (
                <p dir="rtl" className="text-right text-[12.5px] text-muted-foreground">
                  {t === "ok"
                    ? `أضيق خطوة: ${arName(w, lineName)}، فاضل ${perDay(w, w.can - w.need)} ${UNIT_AR[w.unit]} في اليوم.`
                    : `الخنقة في ${arName(w, lineName)}: محتاجين ${perDay(w, w.need)} ونقدر ${perDay(w, w.can)} ${UNIT_AR[w.unit]} في اليوم.`}
                  {w.assumedCrews != null && ` (على افتراض ${w.assumedCrews} طقم في الوردية)`}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          1 · Pick a scenario — or change the numbers below
        </p>
        <div className="flex flex-wrap gap-2" dir="rtl" data-testid="util-scenarios">
          {[{ key: "today" as const, title: "الوضع النهارده", lv: NO_CHANGE }, ...sc].map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={pick === s.key}
              data-scenario={s.key}
              onClick={() => {
                setPick(s.key);
                setLv(s.lv);
              }}
              className={cn(
                "min-h-11 rounded-full border px-3.5 text-sm font-semibold md:min-h-9",
                pick === s.key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-muted/40",
              )}
            >
              {s.title}
            </button>
          ))}
        </div>
        <p
          dir="rtl"
          className="mt-3 rounded-xl bg-primary/10 px-3 py-2 text-right text-sm"
          data-testid="util-scenario-result"
        >
          <b>
            {pick === "today" ? "الوضع النهارده" : pick === "custom" ? "سيناريو خاص" : cur?.title}:
          </b>{" "}
          {pick === "today"
            ? "الخطة زي ما هي، بالسرعة اللي المكن شغال بيها فعلاً."
            : pick === "custom"
              ? "غيّرت الأرقام بنفسك."
              : cur?.body}{" "}
          النتيجة:{" "}
          <b className={fit === u.lines.length ? TEXT.ok : TEXT.bad}>
            {fit} من {u.lines.length} خطوط تلحق الخطة
          </b>
          .
        </p>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div>
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            2 · What we change
          </p>
          {u.fridays > 0 && (
            <Stepper
              id="lv-fri"
              label="هنشتغل كام جمعة؟"
              value={lv.fridays}
              min={0}
              max={u.fridays}
              hint={`الشهر فيه ${u.workingDays} يوم شغل و${u.fridays} جمع. كل جمعة = 3 ورديات زيادة على كل المكن (أوفر تايم).`}
              onChange={(v) => set({ fridays: v })}
            />
          )}
          {rov && (
            <Slider
              id="lv-rov"
              label="سرعة الـ Rovema الفعلية (من السرعة المضبوطة)"
              value={p100(lv.rovemaPace ?? rov.pace)}
              min={30}
              max={100}
              hint={`النهارده ${p100(rov.pace)}% في المتوسط (${paces("rovema")}). يعني ماكينة مضبوطة على 150 كيس/دقيقة بتطلع فعلياً حوالي ${Math.round(150 * (lv.rovemaPace ?? rov.pace))} كيس.`}
              onChange={(v) => set({ rovemaPace: v / 100 })}
            />
          )}
          {tw && (
            <Slider
              id="lv-tw"
              label="سرعة الـ Twist الفعلية"
              value={p100(lv.twistPace ?? tw.pace)}
              min={20}
              max={100}
              hint={`النهارده ${p100(tw.pace)}% (${paces("twist")}). التلاتة بيشتغلوا مع بعض على الميكس.`}
              onChange={(v) => set({ twistPace: v / 100 })}
            />
          )}
          {tube && (
            <Stepper
              id="lv-tube"
              label={`عدد تيوبات ${tube.label.replace("Tube ", "")}`}
              value={lv.parallel[tube.key] ?? tube.parallel}
              min={tube.parallel}
              max={tube.maxParallel!}
              hint={`كل تيوب = Rovema واحدة تقدر تشتغل المقاس ده. الأقصى ${tube.maxParallel} (عدد الـ Rovema). التيوب مش بيزوّد ماكينات.`}
              onChange={(v) => set({ parallel: { ...lv.parallel, [tube.key]: v } })}
            />
          )}
          {crew && (
            <Stepper
              id="lv-crew"
              label={`أطقم ${crew.label} في الوردية`}
              value={lv.parallel[crew.key] ?? crew.parallel}
              min={1}
              max={Math.max(4, Math.ceil(crew.crewsPerShift ?? 1))}
              hint={`${crew.detail}. ${crew.available == null ? "مفيش أقصى أطقم متسجل في Settings، فالنهارده محسوب طقم واحد." : ""}`}
              onChange={(v) => set({ parallel: { ...lv.parallel, [crew.key]: v } })}
            />
          )}
        </div>
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            3 · Need per day vs what we can do per day
          </p>
          <p dir="rtl" className="mb-2 text-right text-[11.5px] text-muted-foreground">
            «نقدر» = على 85% من الوقت، والباقي (15%) سايبينه للأعطال وتغيير الأصناف.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums" data-testid="util-whatif-rows">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-1.5 text-left font-semibold">Step</th>
                  <th className="px-2 py-1.5 text-right font-semibold">محتاجين/يوم</th>
                  <th className="px-2 py-1.5 text-right font-semibold">نقدر/يوم</th>
                  <th className="px-2 py-1.5 text-right font-semibold">الفرق</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const g = s.can! - s.need!;
                  const t0 = today.find((x) => x.key === s.key);
                  const t = tone(s.util);
                  return (
                    <tr key={s.key} className="border-b border-border">
                      <td className="px-2 py-2">
                        <b dir="rtl" className="block whitespace-nowrap">
                          {arName(s, lineName)}
                        </b>
                        <span className="block whitespace-nowrap text-[11px] text-muted-foreground">
                          {s.lineIds.map((id) => lineName(id)).join(" + ")}
                          {s.assumedCrews != null && ` · ${s.assumedCrews} crew a shift`}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        {perDay(s, s.need!)}
                        <span className="block text-[11px] text-muted-foreground">
                          {UNIT_AR[s.unit]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        {perDay(s, s.can!)}
                        <span className="block text-[11px] text-muted-foreground">
                          {pick !== "today" && t0?.can != null && Math.abs(t0.can - s.can!) > 0.05
                            ? `كان ${perDay(s, t0.can)}`
                            : " "}
                        </span>
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap px-2 py-2 text-right font-bold",
                          g < 0 ? TEXT.bad : TEXT.ok,
                        )}
                      >
                        {g < 0 ? "−" : "+"}
                        {perDay(s, Math.abs(g))}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-bold",
                            TEXT[t],
                            t === "ok"
                              ? "bg-success/15"
                              : t === "warn"
                                ? "bg-warning/15"
                                : "bg-destructive/15",
                          )}
                        >
                          {STATUS[t]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function Ceilings({ u, lineName }: { u: Utilization; lineName: (id: string | null) => string }) {
  const cs = ceilings(u);
  if (!cs.length) return null;
  return (
    <Card
      title="What this month can take"
      sub="The most each step over 85% can take this month at 85% and the pace the machines really run, against the plan — check it before the forecast is uploaded."
      testId="util-ceilings"
    >
      <div className="grid gap-2 md:grid-cols-3 md:gap-3">
        {cs.map((c) => {
          const top = Math.max(c.plan, c.max) * 1.08;
          const fmt = (v: number) => (c.unit === "kg" ? t1(v) : n0(v));
          const unit = c.unit === "kg" ? "" : c.unit === "mh" ? "machine-h " : "ctn ";
          const name = c.unit === "kg" ? `${lineName(c.key.slice(7))} making` : c.label;
          return (
            <div key={c.key} className="min-w-0 rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {name}
              </p>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <b className="text-xl font-extrabold tabular-nums">{fmt(c.max)}</b>
                <span className="text-xs text-muted-foreground">{unit}a month</span>
              </p>
              <div className="relative my-2 h-2.5 rounded-full bg-muted" aria-hidden="true">
                <span
                  className={cn("absolute inset-y-0 left-0 rounded-full", BAR[tone(c.util)])}
                  style={{ width: `${(c.plan / top) * 100}%` }}
                />
                <span
                  className="absolute -inset-y-1 w-0.5 rounded bg-foreground"
                  style={{ left: `${(c.max / top) * 100}%` }}
                />
              </div>
              <p className="text-xs tabular-nums text-muted-foreground">
                Plan {fmt(c.plan)} ·{" "}
                <b className="text-destructive-strong">
                  {fmt(Math.max(0, c.plan - c.max))} {unit}over
                </b>
              </p>
              {c.assumedCrews != null && (
                <p className="text-[11px] text-muted-foreground">
                  assumes {c.assumedCrews} crew a shift — no limit set in Settings
                </p>
              )}
              {c.drivers.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-[11.5px] text-muted-foreground">
                  {c.drivers.map((d) => (
                    <li key={d.code} className="flex justify-between gap-2">
                      <span dir="rtl" className="min-w-0 truncate">
                        {d.name}
                      </span>
                      <b className="shrink-0 tabular-nums">{n0(d.cartons)} ctn</b>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function PlanUtilization({
  u,
  lineName,
}: {
  u: Utilization;
  lineName: (id: string | null) => string;
}) {
  const base = useMemo(() => loads(u, NO_CHANGE), [u]);
  const [pick, setPick] = useState<Scenario["key"] | "today" | "custom">("today");
  const [lv, setLv] = useState<Levers>(NO_CHANGE);
  if (!u.configured)
    return (
      <p className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
        No SKU has a pack route yet. Set them in Settings › Packing (machine or manual, tube, crew)
        to see the month&rsquo;s utilization.
      </p>
    );
  const counted = u.resources.filter((r) => r.kind !== "offload");
  const offload = u.resources.filter((r) => r.kind === "offload");
  const tryIt = (k: Scenario["key"]) => {
    const s = scenarios(u).find((x) => x.key === k);
    if (!s) return;
    setPick(k);
    setLv(s.lv);
    document.getElementById("util-planner")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div className="flex flex-col gap-3 md:gap-4" data-testid="plan-util">
      <p className="text-xs text-muted-foreground">
        {u.workingDays} working days × {Math.round(u.shifts)} shifts · plan = forecast + orders that
        aren&rsquo;t B2B · at the pace the machines really run (Settings › Packing)
      </p>

      <PlanCheck u={u} steps={base} lineName={lineName} />
      <Pipeline u={u} steps={base} lineName={lineName} />
      <Actions u={u} lineName={lineName} onTry={tryIt} />
      <ScenarioPlanner
        u={u}
        lineName={lineName}
        pick={pick}
        lv={lv}
        setPick={setPick}
        setLv={setLv}
      />
      <Ceilings u={u} lineName={lineName} />

      <section className="min-w-0 rounded-2xl border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border p-3 md:p-4">
          <h2 className="text-sm font-semibold md:text-base">All packing resources</h2>
          <span className="text-[11px] text-muted-foreground">
            mark = {Math.round(UTIL_TARGET * 100)}% target · hours at the pace the machines really
            run
          </span>
        </div>
        <ul data-testid="util-resources">
          {counted.map((r) => (
            <ResourceRow key={r.key} r={r} />
          ))}
        </ul>
        {offload.length > 0 && (
          <p className="border-t border-border px-3 py-2 text-[11.5px] text-muted-foreground md:px-4">
            Offload (not a bottleneck):{" "}
            {offload.map((r) => `${r.label} ${n0(r.hours)} h`).join(" · ")}
          </p>
        )}
        <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground md:px-4">
          Rovema tubes: bags ÷ the tube&rsquo;s speed, against min(tubes, Rovemas) × shifts × 8 h.
          Twist: pieces of 7 g ÷ the three Twists together. Manual: cartons ÷ the crew&rsquo;s rate,
          as crews needed on every shift (judged against one crew when no limit is set). Actual pace
          = the machines&rsquo; share of their speed from the machine sheets (Settings › Packing).
          85% target: 15% is kept for faults and changeovers.
        </p>
      </section>

      {u.issues.length > 0 && (
        <section
          className="min-w-0 rounded-2xl border border-border bg-card p-3 shadow-card md:p-4"
          data-testid="util-issues"
        >
          <h2 className="text-sm font-semibold">Not counted ({u.issues.length})</h2>
          <p className="text-[11.5px] text-muted-foreground">
            Planned SKUs the page can&rsquo;t place on a machine or crew. Fix them in Settings ›
            Packing.
          </p>
          <ul className="mt-2 space-y-1 text-xs">
            {u.issues.slice(0, 12).map((i) => (
              <li key={`${i.code}|${i.reason}`} className="flex flex-wrap gap-x-2">
                <span className="font-mono text-muted-foreground">{i.code}</span>
                <span dir="rtl" className="min-w-0 truncate">
                  {i.name}
                </span>
                <span className="text-muted-foreground">
                  · {n0(i.cartons)} ctn · {i.reason}
                </span>
              </li>
            ))}
          </ul>
          {u.issues.length > 12 && (
            <p className="mt-1 text-[11px] text-muted-foreground">+ {u.issues.length - 12} more</p>
          )}
        </section>
      )}
    </div>
  );
}
