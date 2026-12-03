// Plan adherence › Utilization (mockups "Jammy Utilization", 2 Dec 2026, and
// "Utilization v3", 3 Dec 2026): the month's plan against making capacity per
// line and packing capacity per resource (Rovema tubes, the Twists, manual
// crews) — the plan check, the plant as a pipeline with each line's
// bottleneck, what the month can take, a what-if on the levers and the
// suggested actions. Numbers: src/lib/utilization.ts and utilization-plan.ts.
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { bottleneckOf, UTIL_TARGET, type Resource, type Utilization } from "@/lib/utilization";
import {
  ceilings,
  loads,
  NO_CHANGE,
  suggestions,
  worstOf,
  type Levers,
  type Load,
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
  const over = u.lines
    .map((l) => ({ l, b: bottleneckOf(u, l.lineId, true) }))
    .filter((x) => x.b && x.b.util > 1);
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
          .map(({ l, b }) => `${lineName(l.lineId)}: ${b!.label} at ${pct(b!.util)}`)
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

function ResourceRow({ r, actual }: { r: Resource; actual: boolean }) {
  const v = actual ? r.utilActual : r.utilNameplate;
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
          : `${n0(actual ? r.hours / Math.max(0.05, r.pace) : r.hours)} of ${r.available == null ? "—" : n0(r.available)} h`}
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
  const perLine = u.lines.map((l) => ({
    l,
    b: worstOf(steps.filter((s) => s.lineIds.includes(l.lineId))),
  }));
  const over = perLine.filter((x) => (x.b?.util ?? 0) > 1);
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
            ? `الخطة أكبر من طاقة ${over.map((x) => lineName(x.l.lineId)).join(" و ")}، فالفرق هنا مش تقصير إنتاج.`
            : w != null && w > UTIL_TARGET
              ? "الخطة داخلة في الطاقة، بس فوق الـ 85%، فمفيش مساحة لأي عطل."
              : "الخطة جوه الطاقة وفيه مساحة."}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {perLine.map(({ l, b }) => (
            <span
              key={l.lineId}
              className={cn(
                "rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-semibold",
                TEXT[tone(b?.util ?? null)],
              )}
            >
              {lineName(l.lineId)} · {b ? <bdi>{stepLabel(b, lineName)}</bdi> : "—"}{" "}
              {b && pct(b.util)}
            </span>
          ))}
        </div>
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
      title="The plant as a pipeline"
      sub="Making (line capacity) → packing (tubes, Twists, crews). The tightest step of each line is marked."
      testId="util-pipeline"
    >
      <div className="flex flex-col gap-3">
        {u.lines.map((l) => {
          const st = steps
            .filter((s) => s.lineIds.includes(l.lineId))
            .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
          const b = worstOf(st);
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
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Ceilings({ u, lineName }: { u: Utilization; lineName: (id: string | null) => string }) {
  const cs = ceilings(u);
  if (!cs.length) return null;
  return (
    <Card
      title="What this month can take"
      sub="The most each step can take at the 85% target and the pace the machines really run, against the plan — check it before the forecast is uploaded."
      testId="util-ceilings"
    >
      <div className="grid gap-2 md:grid-cols-3 md:gap-3">
        {cs.map((c) => {
          const top = Math.max(c.plan, c.max) * 1.08;
          const fmt = (v: number) => (c.unit === "kg" ? t1(v) : n0(v));
          const name = c.unit === "kg" ? `${lineName(c.key.slice(7))} making` : c.label;
          return (
            <div key={c.key} className="min-w-0 rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {name}
              </p>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <b className="text-xl font-extrabold tabular-nums">{fmt(c.max)}</b>
                <span className="text-xs text-muted-foreground">
                  {c.unit === "kg" ? "a month" : "ctn a month"}
                </span>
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
                  {fmt(Math.max(0, c.plan - c.max))} {c.unit === "kg" ? "" : "ctn "}over
                </b>
              </p>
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

function Lever({
  id,
  label,
  value,
  shown,
  min,
  max,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  hint: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-border py-2.5 first:border-t-0">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <span className="text-right font-extrabold tabular-nums">{shown}</span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="col-span-2 h-11 w-full accent-primary md:h-7"
      />
      <p className="col-span-2 text-[11.5px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function WhatIf({
  u,
  base,
  lineName,
}: {
  u: Utilization;
  base: Load[];
  lineName: (id: string | null) => string;
}) {
  const [lv, setLv] = useState<Levers>(NO_CHANGE);
  const steps = useMemo(() => loads(u, lv), [u, lv]);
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
  const rows = steps
    .filter((s) => s.util != null)
    .sort(
      (a, b) =>
        (base.find((x) => x.key === b.key)?.util ?? 0) -
        (base.find((x) => x.key === a.key)?.util ?? 0),
    )
    .slice(0, 8);
  const set = (p: Partial<Levers>) => setLv((x) => ({ ...x, ...p }));
  return (
    <Card
      title="What-if"
      sub="Move a lever and the loads follow, at actual pace. Nothing is saved."
      testId="util-whatif"
      pdfExclude
      right={
        <button
          type="button"
          onClick={() => setLv(NO_CHANGE)}
          className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold md:min-h-9"
        >
          Reset
        </button>
      }
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          {u.fridays > 0 && (
            <Lever
              id="lv-fri"
              label="Fridays worked"
              value={lv.fridays}
              shown={String(lv.fridays)}
              min={0}
              max={u.fridays}
              hint="Each Friday adds a day to every machine, crew and line."
              onChange={(v) => set({ fridays: v })}
            />
          )}
          {rov && (
            <Lever
              id="lv-rov"
              label="Rovema real pace"
              value={p100(lv.rovemaPace ?? rov.pace)}
              shown={`${p100(lv.rovemaPace ?? rov.pace)}%`}
              min={30}
              max={90}
              hint={`Today ${p100(rov.pace)}% of set speed${
                u.machinePaces.filter((m) => m.group === "rovema").length
                  ? ` (${u.machinePaces
                      .filter((m) => m.group === "rovema")
                      .map((m) => `${m.name} ${p100(m.pace)}`)
                      .join(" · ")})`
                  : ""
              }.`}
              onChange={(v) => set({ rovemaPace: v / 100 })}
            />
          )}
          {tw && (
            <Lever
              id="lv-tw"
              label="Twist real pace"
              value={p100(lv.twistPace ?? tw.pace)}
              shown={`${p100(lv.twistPace ?? tw.pace)}%`}
              min={20}
              max={90}
              hint={`Today ${p100(tw.pace)}% of their speed${
                u.machinePaces.filter((m) => m.group === "twist").length
                  ? ` (${u.machinePaces
                      .filter((m) => m.group === "twist")
                      .map((m) => `${m.name} ${p100(m.pace)}`)
                      .join(" · ")})`
                  : ""
              }.`}
              onChange={(v) => set({ twistPace: v / 100 })}
            />
          )}
          {tube && (
            <Lever
              id="lv-tube"
              label={`${tube.label} — tubes`}
              value={lv.parallel[tube.key] ?? tube.parallel}
              shown={String(lv.parallel[tube.key] ?? tube.parallel)}
              min={tube.parallel}
              max={tube.maxParallel!}
              hint="Another tube lets one more Rovema run this size."
              onChange={(v) => set({ parallel: { ...lv.parallel, [tube.key]: v } })}
            />
          )}
          {crew && (
            <Lever
              id="lv-crew"
              label={`${crew.label} — crews a shift`}
              value={lv.parallel[crew.key] ?? crew.parallel}
              shown={String(lv.parallel[crew.key] ?? crew.parallel)}
              min={1}
              max={Math.max(4, Math.ceil(crew.crewsPerShift ?? 1))}
              hint={crew.detail}
              onChange={(v) => set({ parallel: { ...lv.parallel, [crew.key]: v } })}
            />
          )}
        </div>
        <ul className="flex flex-col gap-2" data-testid="util-whatif-rows">
          <li className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Load after the levers
          </li>
          {rows.map((s) => {
            const b = base.find((x) => x.key === s.key)?.util ?? null;
            const d = s.util != null && b != null ? s.util - b : 0;
            return (
              <li
                key={s.key}
                className="grid grid-cols-[minmax(0,1fr)_52px_64px] items-center gap-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold">{stepLabel(s, lineName)}</p>
                  <Gauge v={s.util} />
                </div>
                <b className={cn("text-right tabular-nums", TEXT[tone(s.util)])}>{pct(s.util)}</b>
                <span
                  className={cn(
                    "text-right text-xs font-bold tabular-nums",
                    d < -0.005 ? TEXT.ok : d > 0.005 ? TEXT.bad : TEXT.muted,
                  )}
                >
                  {Math.abs(d) < 0.005
                    ? "—"
                    : `${d < 0 ? "▼" : "▲"} ${Math.abs(Math.round(d * 100))} pts`}
                </span>
              </li>
            );
          })}
        </ul>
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

function Actions({ u, lineName }: { u: Utilization; lineName: (id: string | null) => string }) {
  const acts = useMemo(() => suggestions(u, (id) => lineName(id)), [u, lineName]);
  return (
    <Card
      title="Suggested actions"
      sub="Written from this month's numbers, biggest effect first · load before → after"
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
            </li>
          ))}
        </ul>
      )}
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
  const [actual, setActual] = useState(true);
  const base = useMemo(() => loads(u, NO_CHANGE), [u]);
  if (!u.configured)
    return (
      <p className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
        No SKU has a pack route yet. Set them in Settings › Packing (machine or manual, tube, crew)
        to see the month&rsquo;s utilization.
      </p>
    );
  const counted = u.resources.filter((r) => r.kind !== "offload");
  const offload = u.resources.filter((r) => r.kind === "offload");
  // the plan check and pipeline follow the Actual / Nameplate switch
  const steps: Load[] = actual
    ? base
    : base.map((s) => {
        const r = u.resources.find((x) => x.key === s.key);
        return r ? { ...s, util: r.utilNameplate } : s;
      });
  return (
    <div className="flex flex-col gap-3 md:gap-4" data-testid="plan-util">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {u.workingDays} working days × {Math.round(u.shifts)} shifts · plan = forecast + orders
          that aren&rsquo;t B2B
        </p>
        <div
          role="group"
          aria-label="Speed"
          className="inline-flex rounded-lg border border-border bg-card p-0.5"
          data-pdf-exclude="true"
        >
          {(
            [
              [true, "Actual pace"],
              [false, "Nameplate"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={actual === v}
              onClick={() => setActual(v)}
              className={cn(
                "h-11 rounded-md px-3 text-sm font-semibold md:h-8",
                actual === v
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <PlanCheck u={u} steps={steps} lineName={lineName} />
      <Pipeline u={u} steps={steps} lineName={lineName} />
      <Ceilings u={u} lineName={lineName} />
      <WhatIf u={u} base={base} lineName={lineName} />
      <Actions u={u} lineName={lineName} />

      <section className="min-w-0 rounded-2xl border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border p-3 md:p-4">
          <h2 className="text-sm font-semibold md:text-base">All packing resources</h2>
          <span className="text-[11px] text-muted-foreground">
            mark = {Math.round(UTIL_TARGET * 100)}% target ·{" "}
            {actual ? "hours at the pace the machines really run" : "hours at full speed"}
          </span>
        </div>
        <ul data-testid="util-resources">
          {counted.map((r) => (
            <ResourceRow key={r.key} r={r} actual={actual} />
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
          Ceilings and actions: at 85% and actual pace.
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
