// Plan adherence › Utilization (mockup "Jammy Utilization", 2 Dec 2026): the
// month's plan against making capacity per line and packing capacity per
// resource (Rovema tubes, the Twists, manual crews), with each line's
// bottleneck. The numbers come from src/lib/utilization.ts.
import { useState } from "react";
import { cn } from "@/lib/utils";
import { bottleneckOf, UTIL_TARGET, type Resource, type Utilization } from "@/lib/utilization";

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

export function PlanUtilization({
  u,
  lineName,
}: {
  u: Utilization;
  lineName: (id: string | null) => string;
}) {
  const [actual, setActual] = useState(true);
  if (!u.configured)
    return (
      <p className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
        No SKU has a pack route yet. Set them in Settings › Packing (machine or manual, tube, crew)
        to see the month&rsquo;s utilization.
      </p>
    );
  const counted = u.resources.filter((r) => r.kind !== "offload");
  const offload = u.resources.filter((r) => r.kind === "offload");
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

      <section className="grid gap-3 md:grid-cols-3" data-testid="util-lines">
        {u.lines.map((l) => {
          const b = bottleneckOf(u, l.lineId, actual);
          return (
            <div
              key={l.lineId}
              className="min-w-0 rounded-2xl border border-border bg-card p-3 shadow-card md:p-4"
            >
              <p className="flex items-baseline justify-between gap-2">
                <span className="font-bold">{lineName(l.lineId)}</span>
                <span className="text-xs text-muted-foreground">plan {t1(l.planKg)}</span>
              </p>
              <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Bottleneck
              </p>
              <p
                className={cn("text-2xl font-extrabold tabular-nums", TEXT[tone(b?.util ?? null)])}
              >
                {b ? pct(b.util) : "—"}
              </p>
              <p className="truncate text-sm">{b?.label ?? "No capacity set"}</p>
              <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                <p className="flex justify-between gap-2">
                  <span>Making (semi-finished)</span>
                  <b className={TEXT[tone(l.util)]}>{pct(l.util)}</b>
                </p>
                {l.capacityKg != null && (
                  <p className="tabular-nums">
                    {t1(l.planKg)} of {t1(l.capacityKg)} the line can make
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section className="min-w-0 rounded-2xl border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border p-3 md:p-4">
          <h2 className="text-sm font-semibold md:text-base">Packing · what the plan needs</h2>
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
          Twist: pieces of {""}7 g ÷ the three Twists together. Manual: cartons ÷ the crew&rsquo;s
          rate, as crews needed on every shift (judged against one crew when no limit is set).
          Actual pace = the machines&rsquo; share of their speed from the machine sheets (Settings ›
          Packing).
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
