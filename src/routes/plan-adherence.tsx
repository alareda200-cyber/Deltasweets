// Plan adherence: the month's forecast per SKU against what was packed, per
// SKU, per line and in total, with the B2B and export orders. The data comes
// from the planning team's FG workbook (approved mockup "Plan adherence upgrade
// v2", 28 Oct 2026), uploaded here, or pasted:
//   - FG workbook (.xlsx): packed SKUs (Entry), forecast (Items) and orders
//     (B2B & Export); src/components/plan/FgUpload.tsx.
//   - packed SKUs: a day's packing sheet, every line at once (production and
//     admins). A line's Full-day entry takes its packing actual from them.
//   - forecast: code · name · quantity for the month (admins).
// Layout: header with the data's last day, the hero (headline, pace track,
// burn-up), auto insights, then tabs: Forecast (line bullets + SKU board),
// Daily (calendar + day panel, where a line-day is edited or removed),
// Monthly (month by month), Orders. Data health closes the page.
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  FileDown,
  FileSpreadsheet,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { RequireAuth } from "@/components/RequireAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { iso } from "@/lib/date-utils";
import { logAudit } from "@/lib/audit";
import { requireSession } from "@/lib/require-session";
import { linesQuery, nonProductionDaysQuery } from "@/lib/queries";
import {
  packedSkusQuery,
  skuForecastsQuery,
  skuOrdersQuery,
  skusQuery,
  type Sku,
} from "@/lib/packing";
import { parseForecastSheet, parsePackedSheet, type PackedRow } from "@/lib/sku-paste";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCompany } from "@/lib/companies";
import { SkuBoard, SkuBoardPdf } from "@/components/plan/PlanParts";
import { InsightCards, LineBullets, PlanHero } from "@/components/plan/PlanHero";
import { buildInsights } from "@/lib/plan-insights";
import { PlanDaily } from "@/components/plan/PlanDaily";
import { PlanMonthly } from "@/components/plan/PlanMonthly";
import { DataHealth, PlanOrders } from "@/components/plan/PlanOrders";
import { FgUploadPanel } from "@/components/plan/FgUpload";
import { lineColors, longDay } from "@/components/plan/format";
import { ConfirmDialog } from "@/components/settings/shared";
import { closedDays, monthlyTons, planAdherence } from "@/lib/plan-adherence";
import { groupOrders } from "@/lib/orders";
import { inCartons, type OtherUnitRow, type PlanUnit } from "@/lib/plan-unit";
import { KG, MeasureContext, measureOf } from "@/components/plan/measure";
import { PlanUtilization, UtilizationBanner } from "@/components/plan/PlanUtilization";
import { utilization, bottleneckOf } from "@/lib/utilization";
import { manualPacksQuery, packingTubesQuery } from "@/lib/pack-master";
import { packingMachinesQuery } from "@/lib/packing";
import { lineCapacitiesQuery } from "@/lib/capacity";

const UNIT_KEY = "ds-plan-unit";
function storedUnit(): PlanUnit {
  try {
    return localStorage.getItem(UNIT_KEY) === "ct" ? "ct" : "kg";
  } catch {
    return "kg";
  }
}

const VIEWS = ["forecast", "daily", "monthly", "orders", "util"] as const;
type View = (typeof VIEWS)[number];

interface Search {
  month?: string;
  view?: View;
}

export const Route = createFileRoute("/plan-adherence")({
  head: () => ({ meta: [{ title: "Plan adherence · Production Scorecard" }] }),
  validateSearch: (search: Record<string, unknown>): Search => ({
    month:
      typeof search.month === "string" && /^\d{4}-\d{2}$/.test(search.month)
        ? search.month
        : undefined,
    view:
      typeof search.view === "string" && (VIEWS as readonly string[]).includes(search.view)
        ? (search.view as View)
        : undefined,
  }),
  beforeLoad: requireSession,
  loader: ({ context }) => context.queryClient.ensureQueryData(linesQuery),
  component: () => (
    <RequireAuth requirePermission="plan.view">
      <PlanAdherencePage />
    </RequireAuth>
  ),
});

const kg = (n: number) => Math.round(n).toLocaleString("en-US");
const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

function PlanAdherencePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { role } = useAuth();
  const canPastePacked = can(role, "entry.editProduction");
  const canForecast = can(role, "settings.manage");
  const qc = useQueryClient();
  const today = iso(new Date());
  const month = search.month ?? today.slice(0, 7);
  const view: View = search.view ?? "forecast";
  const monthStart = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const monthEnd = iso(new Date(y, m, 0));
  const shiftMonth = (by: number) => iso(new Date(y, m - 1 + by, 1)).slice(0, 7);
  // the Monthly tab shows this month and the four before it
  const months = [-4, -3, -2, -1, 0].map(shiftMonth);
  const rangeStart = `${months[0]}-01`;

  const { data: lines } = useSuspenseQuery(linesQuery);
  const { data: skus = [] } = useQuery(skusQuery);
  const forecastsQ = useQuery(skuForecastsQuery(monthStart));
  const packedQ = useQuery(packedSkusQuery(rangeStart, monthEnd));
  // orders of this month and every month before it: an order stays open until
  // it is produced in full (src/lib/orders.ts), so earlier ones carry over
  const ordersQ = useQuery(skuOrdersQuery("2000-01-01", monthStart));
  const firstOrderMonth = useMemo(
    () =>
      (ordersQ.data ?? []).reduce<string | null>((m, o) => (!m || o.month < m ? o.month : m), null),
    [ordersQ.data],
  );
  const orderPackedTo = today > monthEnd ? today : monthEnd;
  const orderPackedQ = useQuery({
    ...packedSkusQuery(firstOrderMonth ?? monthStart, orderPackedTo),
    enabled: !!firstOrderMonth,
  });
  const { data: closed = [] } = useQuery(nonProductionDaysQuery());
  const [lineFilter, setLineFilter] = useState("");
  const [panel, setPanel] = useState<"fg" | "packed" | "forecast" | null>(null);
  const [dropDay, setDropDay] = useState<{ day: string; lineId: string } | null>(null);
  const { current: company } = useCompany();
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  // While exporting, every tab's content renders together off screen for the
  // capture; the page on screen, its tab and filters, never change.
  const [pdfAll, setPdfAll] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  const lineName = (id: string | null) =>
    id ? (lines.find((l) => l.id === id)?.name ?? "—") : "No line";
  const color = useMemo(() => lineColors(lines.map((l) => l.id)), [lines]);
  const packedMonth = useMemo(
    () => (packedQ.data ?? []).filter((p) => p.day >= monthStart && p.day <= monthEnd),
    [packedQ.data, monthStart, monthEnd],
  );
  // kg or cartons (src/lib/plan-unit.ts): the carton view rewrites the inputs
  // so every "kg" below is a carton count; Data health always reads the data
  // as it is (kg).
  const [unit, setUnitState] = useState<PlanUnit>(storedUnit);
  const setUnit = (u: PlanUnit) => {
    setUnitState(u);
    try {
      localStorage.setItem(UNIT_KEY, u);
    } catch {
      // private mode: the choice lasts for this visit only
    }
  };
  const measure = measureOf(unit);
  const view_ = useMemo(() => {
    const base = {
      skus,
      forecasts: forecastsQ.data ?? [],
      packed: packedQ.data ?? [],
    };
    if (unit === "kg") return { ...base, other: [] };
    return inCartons({ ...base, packedMonth });
  }, [unit, skus, forecastsQ.data, packedQ.data, packedMonth]);
  const viewPackedMonth = useMemo(
    () => view_.packed.filter((p) => p.day >= monthStart && p.day <= monthEnd),
    [view_.packed, monthStart, monthEnd],
  );
  const adKg = useMemo(
    () =>
      planAdherence({
        month,
        forecasts: forecastsQ.data ?? [],
        packed: packedMonth,
        skus,
        closed,
        today,
        orders: ordersQ.data ?? [],
        orderPacked: orderPackedQ.data ?? [],
      }),
    [month, forecastsQ.data, packedMonth, skus, closed, today, ordersQ.data, orderPackedQ.data],
  );
  const ad = useMemo(
    () =>
      unit === "kg"
        ? adKg
        : planAdherence({
            month,
            forecasts: view_.forecasts,
            packed: viewPackedMonth,
            skus: view_.skus,
            closed,
            today,
            orders: ordersQ.data ?? [],
            orderPacked: orderPackedQ.data ?? [],
          }),
    [unit, adKg, month, view_, viewPackedMonth, closed, today, ordersQ.data, orderPackedQ.data],
  );
  const groupsOf = (a: typeof ad, list: typeof skus) => {
    const w = new Map(list.map((s) => [s.code, s.kg_per_unit]));
    return groupOrders(a.orders, (c) => w.get(c) ?? null);
  };
  const groups = useMemo(() => groupsOf(ad, view_.skus), [ad, view_.skus]); // eslint-disable-line react-hooks/exhaustive-deps
  const groupsKg = useMemo(
    () => (unit === "kg" ? groups : groupsOf(adKg, skus)),
    [unit, groups, adKg, skus], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const insights = useMemo(
    () => buildInsights(ad, groups, lineName, measure),
    [ad, groups, lines, measure], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const monthly = useMemo(
    () => monthlyTons({ months, packed: view_.packed, closed, today }),
    [view_.packed, closed, today, month], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Utilization (src/lib/utilization.ts): always on the data as it is (kg),
  // whatever the kg / Cartons switch shows.
  const { data: tubes = [] } = useQuery(packingTubesQuery);
  const { data: packs = [] } = useQuery(manualPacksQuery);
  const { data: machines = [] } = useQuery(packingMachinesQuery);
  const { data: capacities = [] } = useQuery(lineCapacitiesQuery);
  const util = useMemo(
    () =>
      forecastsQ.data
        ? utilization({
            month,
            forecasts: forecastsQ.data,
            orders: ordersQ.data ?? [],
            skus,
            tubes,
            packs,
            machines,
            capacities,
            closed,
          })
        : null,
    [month, forecastsQ.data, ordersQ.data, skus, tubes, packs, machines, capacities, closed],
  );
  const utilOver = util
    ? util.lines.filter((l) => (bottleneckOf(util, l.lineId, true)?.util ?? 0) > 1).length
    : 0;
  const monthHasClosedDays = [...closedDays(closed)].some((d) => d >= monthStart && d <= monthEnd);
  const lateCount = groups.filter((g) => g.state === "late").length;

  async function removeDay(day: string, lineId: string) {
    const { error } = await supabase
      .from("packed_skus")
      .delete()
      .eq("day", day)
      .eq("line_id", lineId);
    if (error) {
      toast.error(error.message);
      return false;
    }
    void logAudit("plan.remove_packed_day", "packed_skus", `${lineId}|${day}`, { day });
    toast.success(`Removed ${lineName(lineId)} · ${dayLabel(day)}`);
    qc.invalidateQueries({ queryKey: ["packed-skus"] });
  }

  const loading =
    forecastsQ.isPending ||
    packedQ.isPending ||
    ordersQ.isPending ||
    (!!firstOrderMonth && orderPackedQ.isPending);
  const failed = forecastsQ.isError || packedQ.isError || ordersQ.isError || orderPackedQ.isError;
  const monthEmpty =
    ad.forecastKg === 0 && ad.packedKg === 0 && ad.exportKg === 0 && groups.length === 0;
  const hasLineBullets = ad.lines.some((l) => l.forecastKg > 0 || l.packedKg > 0);

  async function handleExportPdf() {
    if (exporting || loading || failed || monthEmpty) return;
    setExporting(true);
    setExportProgress("Preparing PDF…");
    setPdfAll(true);
    try {
      // Let React mount the off-screen copy and its chart measure itself.
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))),
      );
      const container = exportRef.current;
      if (!container) throw new Error("Nothing to export");
      const companyName = company?.name ?? "Plant";
      const { exportDashboardToPdf } = await import("@/lib/pdf-export");
      await exportDashboardToPdf({
        container,
        dashboardName: "Plan adherence",
        lineName: companyName,
        from: monthStart,
        to: ad.lastDay ?? monthEnd,
        onProgress: (msg) => setExportProgress(msg),
        filename: `Plan_adherence_${companyName.replace(/[^a-z0-9]+/gi, "_")}_${month}${unit === "ct" ? "_cartons" : ""}.pdf`,
        forceDesktopMedia: true,
      });
      toast.success("PDF exported successfully");
      void logAudit("plan.export_pdf", "plan", month, { month, unit });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`PDF export failed: ${msg}`);
    } finally {
      setPdfAll(false);
      setExporting(false);
      setExportProgress("");
    }
  }
  const canUpdate = canPastePacked || canForecast;
  const setView = (v: View) =>
    navigate({
      search: { month: search.month, view: v === "forecast" ? undefined : v },
      replace: true,
    });
  const tabs: { key: View; label: string; chip?: string; chipTone?: string }[] = [
    {
      key: "forecast",
      label: "Forecast",
      chip:
        ad.achieved === null ? undefined : `${(Math.round(ad.achieved * 1000) / 10).toFixed(1)}%`,
    },
    { key: "daily", label: "Daily" },
    { key: "monthly", label: "Monthly" },
    {
      key: "orders",
      label: "Orders",
      chip: lateCount > 0 ? `${lateCount} late` : groups.length ? String(groups.length) : undefined,
      chipTone: lateCount > 0 ? "late" : undefined,
    },
    ...(util?.configured
      ? [
          {
            key: "util" as View,
            label: "Utilization",
            chip: utilOver > 0 ? `${utilOver} over` : undefined,
            chipTone: utilOver > 0 ? "late" : undefined,
          },
        ]
      : []),
  ];

  return (
    <MeasureContext.Provider value={measure}>
      <AppShell>
        <div
          className="mx-auto flex w-full max-w-6xl flex-col gap-3 md:gap-4"
          data-testid="plan-page"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Plan adherence · forecast vs packed
              </p>
              <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{monthLabel(month)}</h1>
              {ad.lastDay && (
                <p
                  className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"
                  data-testid="plan-stamp"
                >
                  <i aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success-strong" />
                  Data to {longDay(ad.lastDay)} · day {ad.daysOver} of {ad.workingDays} working days
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Show figures in"
                className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 md:h-9"
                data-pdf-exclude="true"
                data-testid="plan-unit"
              >
                {(
                  [
                    ["kg", "kg"],
                    ["ct", "Cartons"],
                  ] as const
                ).map(([u, label]) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={unit === u}
                    onClick={() => setUnit(u)}
                    className={cn(
                      "h-11 rounded-md px-3 text-sm font-semibold md:h-full",
                      unit === u
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div
                className="inline-flex h-11 items-center rounded-lg border border-border bg-card md:h-9"
                data-pdf-exclude="true"
              >
                <button
                  type="button"
                  aria-label="Previous month"
                  className="flex h-full w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    navigate({
                      search: { month: shiftMonth(-1), view: search.view },
                      replace: true,
                    })
                  }
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <label className="relative">
                  <span className="block min-w-[5.5rem] text-center text-sm font-semibold">
                    {new Date(`${monthStart}T00:00:00`).toLocaleDateString("en-GB", {
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                  <input
                    type="month"
                    aria-label="Month"
                    value={month}
                    onChange={(e) =>
                      e.target.value &&
                      navigate({
                        search: { month: e.target.value, view: search.view },
                        replace: true,
                      })
                    }
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Next month"
                  className="flex h-full w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    navigate({ search: { month: shiftMonth(1), view: search.view }, replace: true })
                  }
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <Button
                variant="outline"
                className="h-11 md:h-9"
                onClick={handleExportPdf}
                disabled={exporting || loading || failed || monthEmpty}
                data-pdf-exclude="true"
                data-testid="plan-export-pdf"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileDown className="h-4 w-4" />
                )}
                {exporting ? (
                  <span className="max-w-[9rem] truncate sm:max-w-none">
                    {exportProgress || "Preparing PDF…"}
                  </span>
                ) : (
                  <>
                    <span className="hidden sm:inline">Export PDF</span>
                    <span className="sm:hidden">PDF</span>
                  </>
                )}
              </Button>
              {canUpdate && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button className="h-11 md:h-9" data-pdf-exclude="true">
                      <ClipboardPaste className="mr-1.5 h-4 w-4" />
                      <span className="hidden sm:inline">Update data</span>
                      <span className="sm:hidden">Update</span>
                      <ChevronDown className="ml-1 h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    {canPastePacked && (
                      <DropdownMenuItem
                        onSelect={() => setPanel("fg")}
                        className="flex-col items-start"
                      >
                        <span className="flex items-center gap-1.5 font-medium">
                          <FileSpreadsheet className="h-4 w-4 text-primary" />
                          Upload FG workbook
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Packed SKUs, forecast and orders from the .xlsx
                        </span>
                      </DropdownMenuItem>
                    )}
                    {canPastePacked && (
                      <DropdownMenuItem
                        onSelect={() => setPanel("packed")}
                        className="flex-col items-start"
                      >
                        <span className="font-medium">Paste packed SKUs</span>
                        <span className="text-xs text-muted-foreground">
                          A day&rsquo;s sheet, every line at once
                        </span>
                      </DropdownMenuItem>
                    )}
                    {canForecast && (
                      <DropdownMenuItem
                        onSelect={() => setPanel("forecast")}
                        className="flex-col items-start"
                      >
                        <span className="font-medium">Paste forecast</span>
                        <span className="text-xs text-muted-foreground">
                          Code · name · line · qty for {monthLabel(month)}
                        </span>
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>

          {panel === "fg" && (
            <FgUploadPanel
              skus={skus}
              lines={lines}
              canForecast={canForecast}
              onDone={() => setPanel(null)}
            />
          )}
          {panel === "packed" && (
            <PackedPastePanel
              skus={skus}
              lines={lines}
              defaultDay={today.slice(0, 7) === month ? today : monthEnd}
              onDone={() => setPanel(null)}
            />
          )}
          {panel === "forecast" && (
            <ForecastPastePanel
              skus={skus}
              month={month}
              hasForecast={(forecastsQ.data ?? []).length > 0}
              onDone={() => setPanel(null)}
            />
          )}

          {failed ? (
            <p className="rounded-xl border border-border bg-card p-6 text-sm text-destructive-strong">
              The forecast, the packed SKUs or the orders didn&rsquo;t load. Reload the page to try
              again.
            </p>
          ) : loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : ad.forecastKg === 0 &&
            ad.packedKg === 0 &&
            ad.exportKg === 0 &&
            groups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No forecast and nothing packed in {monthLabel(month)} yet.
              {canUpdate ? " Use Update data to upload the FG workbook or paste them." : ""}
            </div>
          ) : (
            <>
              <UtilizationBanner
                u={util}
                lineName={lineName}
                onOpen={view === "util" ? undefined : () => setView("util")}
              />
              <PlanHero ad={ad} groups={groups} closedNote={monthHasClosedDays} />
              <OtherUnits rows={view_.other} lineName={lineName} />
              <InsightCards items={insights} />
              <div
                role="tablist"
                aria-label="Plan views"
                className="-mx-1 flex gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-1 shadow-card md:mx-0"
                data-pdf-exclude="true"
              >
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={view === t.key}
                    onClick={() => setView(t.key)}
                    className={cn(
                      "inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold md:h-10",
                      view === t.key
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t.label}
                    {t.chip && (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
                          view === t.key
                            ? "bg-background/20"
                            : t.chipTone === "late"
                              ? "bg-destructive/10 text-destructive-strong"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {t.chip}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {view === "forecast" && (
                <>
                  {ad.noWeight > 0 && (
                    <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning-strong">
                      {ad.noWeight} forecast {ad.noWeight === 1 ? "SKU has" : "SKUs have"} no kg per
                      unit in Settings › Packing, so {ad.noWeight === 1 ? "it is" : "they are"} left
                      out of the kg totals.
                    </p>
                  )}
                  <LineBullets
                    ad={ad}
                    lineName={lineName}
                    color={color}
                    selected={lineFilter}
                    onPick={(id) => setLineFilter((cur) => (cur === id ? "" : id))}
                  />
                  <SkuBoard
                    ad={ad}
                    lineName={lineName}
                    lineFilter={lineFilter}
                    onClearLine={() => setLineFilter("")}
                  />
                </>
              )}
              {view === "daily" && (
                <PlanDaily
                  key={month}
                  ad={ad}
                  packed={viewPackedMonth}
                  today={today}
                  lineName={lineName}
                  color={color}
                  skus={skus}
                  canEdit={canPastePacked}
                  onRemoveDay={(day, lineId) => setDropDay({ day, lineId })}
                />
              )}
              {view === "monthly" && (
                <PlanMonthly months={monthly} lineName={lineName} color={color} />
              )}
              {view === "orders" && (
                <PlanOrders
                  groups={groups}
                  skus={skus}
                  monthLabel={monthLabel(month)}
                  month={month}
                />
              )}
              {view === "util" && util && <PlanUtilization u={util} lineName={lineName} />}
              <MeasureContext.Provider value={KG}>
                <DataHealth
                  ad={adKg}
                  packed={packedMonth}
                  forecastCount={(forecastsQ.data ?? []).length}
                  groups={groupsKg}
                />
              </MeasureContext.Provider>
            </>
          )}
        </div>
        {pdfAll &&
          createPortal(
            // Off screen, at the capture width: the whole month, all four tabs.
            <div
              ref={exportRef}
              aria-hidden="true"
              data-pdf-capturing="true"
              className="pointer-events-none fixed top-0 flex w-[1280px] flex-col gap-4"
              style={{ left: -20000 }}
            >
              <div data-pdf-section="hero" className="flex flex-col gap-4">
                <PlanHero ad={ad} groups={groups} closedNote={monthHasClosedDays} />
                <OtherUnits rows={view_.other} lineName={lineName} />
              </div>
              {insights.length > 0 && (
                <div data-pdf-section="insights">
                  <InsightCards items={insights} />
                </div>
              )}
              {(hasLineBullets || ad.noWeight > 0) && (
                <div data-pdf-section="lines" className="flex flex-col gap-4">
                  {ad.noWeight > 0 && (
                    <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning-strong">
                      {ad.noWeight} forecast {ad.noWeight === 1 ? "SKU has" : "SKUs have"} no kg per
                      unit in Settings › Packing, so {ad.noWeight === 1 ? "it is" : "they are"} left
                      out of the kg totals.
                    </p>
                  )}
                  <LineBullets
                    ad={ad}
                    lineName={lineName}
                    color={color}
                    selected=""
                    onPick={() => {}}
                  />
                </div>
              )}
              <SkuBoardPdf ad={ad} lineName={lineName} />
              <PlanDaily
                pdf
                ad={ad}
                packed={viewPackedMonth}
                today={today}
                lineName={lineName}
                color={color}
                skus={skus}
                canEdit={false}
                onRemoveDay={() => {}}
              />
              <div data-pdf-section="monthly">
                <PlanMonthly months={monthly} lineName={lineName} color={color} />
              </div>
              <div data-pdf-section="orders">
                <PlanOrders
                  groups={groups}
                  skus={skus}
                  monthLabel={monthLabel(month)}
                  month={month}
                />
              </div>
              <div data-pdf-section="health">
                <MeasureContext.Provider value={KG}>
                  <DataHealth
                    ad={adKg}
                    packed={packedMonth}
                    forecastCount={(forecastsQ.data ?? []).length}
                    groups={groupsKg}
                  />
                </MeasureContext.Provider>
              </div>
            </div>,
            document.body,
          )}
        <ConfirmDialog
          open={!!dropDay}
          onOpenChange={(o) => !o && setDropDay(null)}
          title={dropDay ? `Remove ${lineName(dropDay.lineId)} · ${dayLabel(dropDay.day)}?` : ""}
          description={
            <p>
              All its packed SKUs are removed. The day&rsquo;s entry keeps the packing actual it has
              now; change it there if it should change too.
            </p>
          }
          confirmLabel="Remove"
          onConfirm={() => (dropDay ? removeDay(dropDay.day, dropDay.lineId) : undefined)}
        />
      </AppShell>
    </MeasureContext.Provider>
  );
}

function PackedPastePanel({
  skus,
  lines,
  defaultDay,
  onDone,
}: {
  skus: Sku[];
  lines: { id: string; name: string }[];
  defaultDay: string;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [day, setDay] = useState(defaultDay);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const skuMap = useMemo(() => new Map(skus.map((s) => [s.code, s])), [skus]);
  const res = useMemo(
    () => parsePackedSheet(text, { skus: skuMap, lines, day }),
    [text, skuMap, lines, day],
  );
  const groups = useMemo(() => {
    const by = new Map<string, { day: string; lineId: string; rows: PackedRow[] }>();
    for (const r of res.rows) {
      const k = `${r.day}|${r.lineId}`;
      const g = by.get(k) ?? { day: r.day, lineId: r.lineId as string, rows: [] };
      g.rows.push(r);
      by.set(k, g);
    }
    return [...by.values()].sort((a, b) => a.day.localeCompare(b.day));
  }, [res.rows]);
  const unknown = [...new Set(res.rows.filter((r) => !r.sku || r.kg === null).map((r) => r.code))];
  const lineName = (id: string) => lines.find((l) => l.id === id)?.name ?? "—";

  async function save() {
    if (groups.length === 0) return;
    setBusy(true);
    try {
      for (const g of groups) {
        // The pasted rows replace what that line had for that day.
        const del = await supabase
          .from("packed_skus")
          .delete()
          .eq("day", g.day)
          .eq("line_id", g.lineId);
        if (del.error) throw del.error;
        const ins = await supabase.from("packed_skus").insert(
          g.rows.map((r) => ({
            line_id: g.lineId,
            day: g.day,
            sku_id: r.sku?.id ?? null,
            code: r.code,
            qty: r.qty,
            kg: r.kg,
          })),
        );
        if (ins.error) throw ins.error;
      }
      void logAudit("plan.paste_packed", "packed_skus", groups[0].day, {
        days: [...new Set(groups.map((g) => g.day))],
        rows: res.rows.length,
      });
      toast.success(`Saved ${res.rows.length} rows for ${groups.length} line-days`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["packed-skus"] }),
        qc.invalidateQueries({ queryKey: ["entries"] }),
        qc.invalidateQueries({ queryKey: ["all-entries"] }),
      ]);
      onDone();
    } catch (err) {
      toast.error(
        `Not saved: ${err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)}`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4"
      data-testid="packed-panel"
      data-pdf-exclude="true"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold">Paste packed SKUs</h2>
          <p className="text-sm text-muted-foreground">
            Copy the day&rsquo;s packing sheet from Excel, every line at once. Rows with a date use
            it; the others go on the day below. They replace what each line had for that day, and
            its Full-day entry takes the total as packing actual.
          </p>
        </div>
        <label className="flex shrink-0 flex-col gap-1 text-xs font-semibold">
          Day
          <Input
            type="date"
            aria-label="Day"
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value)}
            className="h-11 w-44 md:h-9"
          />
        </label>
      </div>
      <Textarea
        aria-label="Packed SKUs rows"
        dir="ltr"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Date · Item code · Description · Cartons · Line"
        className="min-h-28 font-mono text-xs"
      />
      {groups.length > 0 && (
        <table className="w-full text-sm" data-testid="packed-preview">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-semibold">Day</th>
              <th className="py-1 text-left font-semibold">Line</th>
              <th className="py-1 text-right font-semibold">SKUs</th>
              <th className="py-1 text-right font-semibold">kg</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={`${g.day}|${g.lineId}`} className="border-t border-border">
                <td className="py-1.5">{dayLabel(g.day)}</td>
                <td className="py-1.5 font-medium">{lineName(g.lineId)}</td>
                <td className="py-1.5 text-right tabular-nums">{g.rows.length}</td>
                <td className="py-1.5 text-right tabular-nums">
                  {kg(g.rows.reduce((s, r) => s + (r.kg ?? 0), 0))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {unknown.length > 0 && (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning-strong">
          Not in Settings › Packing or without a weight: {unknown.join(", ")}. They are saved but
          left out of the kg until the weight is added there and the day is pasted again.
        </p>
      )}
      {res.noLine.length > 0 && (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning-strong">
          {res.noLine.length} {res.noLine.length === 1 ? "row has" : "rows have"} no line (unknown
          code and no line column): {res.noLine.map((r) => r.code).join(", ")}. Left out.
        </p>
      )}
      <div className="flex gap-2">
        <Button className="h-11 md:h-9" disabled={busy || groups.length === 0} onClick={save}>
          {busy ? "Saving…" : `Save ${res.rows.length || ""} rows`}
        </Button>
        <Button variant="outline" className="h-11 md:h-9" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

function ForecastPastePanel({
  skus,
  month,
  hasForecast,
  onDone,
}: {
  skus: Sku[];
  month: string;
  hasForecast: boolean;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const skuMap = useMemo(() => new Map(skus.map((s) => [s.code, s])), [skus]);
  const res = useMemo(() => parseForecastSheet(text, skuMap), [text, skuMap]);
  const unknown = res.rows.filter((r) => !r.sku).map((r) => r.code);
  const noWeight = res.rows.filter((r) => r.sku && r.kg === null).map((r) => r.code);
  const totalKg = res.rows.reduce((s, r) => s + (r.kg ?? 0), 0);

  async function save() {
    if (res.rows.length === 0) return;
    setBusy(true);
    try {
      // The pasted list is the month's forecast: it replaces the old one.
      const del = await supabase.from("sku_forecasts").delete().eq("month", `${month}-01`);
      if (del.error) throw del.error;
      const ins = await supabase.from("sku_forecasts").insert(
        res.rows.map((r) => ({
          month: `${month}-01`,
          sku_id: r.sku?.id ?? null,
          code: r.code,
          qty: r.qty,
        })),
      );
      if (ins.error) throw ins.error;
      void logAudit("plan.paste_forecast", "sku_forecasts", month, {
        skus: res.rows.length,
        kg: Math.round(totalKg),
      });
      toast.success(`Forecast saved: ${res.rows.length} SKUs, ${kg(totalKg)} kg`);
      await qc.invalidateQueries({ queryKey: ["sku-forecasts"] });
      onDone();
    } catch (err) {
      toast.error(
        `Not saved: ${err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)}`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4"
      data-testid="forecast-panel"
      data-pdf-exclude="true"
    >
      <div>
        <h2 className="text-base font-semibold">Paste forecast · {monthLabel(month)}</h2>
        <p className="text-sm text-muted-foreground">
          Item code · Name · Quantity, the quantity in the SKU&rsquo;s unit from Settings › Packing.
          {hasForecast ? " It replaces this month's forecast." : ""}
        </p>
      </div>
      <Textarea
        aria-label="Forecast rows"
        dir="ltr"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Item code · Name · Quantity"
        className="min-h-28 font-mono text-xs"
      />
      {res.rows.length > 0 && (
        <p className="text-sm" data-testid="forecast-preview">
          <span className="font-semibold">{res.rows.length} SKUs</span> · {kg(totalKg)} kg
          {res.ignored > 0 ? ` · ${res.ignored} lines without a code or quantity skipped` : ""}
        </p>
      )}
      {(unknown.length > 0 || noWeight.length > 0) && (
        <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning-strong">
          {unknown.length > 0 && <>Not in Settings › Packing: {unknown.join(", ")}. </>}
          {noWeight.length > 0 && <>No kg per unit: {noWeight.join(", ")}. </>}
          They are saved, and count in kg once their weight is added.
        </p>
      )}
      <div className="flex gap-2">
        <Button className="h-11 md:h-9" disabled={busy || res.rows.length === 0} onClick={save}>
          {busy ? "Saving…" : "Save forecast"}
        </Button>
        <Button variant="outline" className="h-11 md:h-9" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

// Carton view: packing in SKUs whose unit isn't a carton (علبة, كيس, كيلو, …)
// can't be added to cartons, so it is named here instead of counted.
function OtherUnits({
  rows,
  lineName,
}: {
  rows: OtherUnitRow[];
  lineName: (id: string | null) => string;
}) {
  if (rows.length === 0) return null;
  return (
    <p
      className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-border bg-card px-3 py-2 text-xs text-muted-foreground"
      data-testid="plan-other-units"
    >
      <span className="font-semibold text-foreground">Not in cartons:</span>
      {rows.map((r) => (
        <span
          key={`${r.lineId}|${r.unit}`}
          className="rounded-full bg-muted px-2 py-0.5 tabular-nums"
        >
          {lineName(r.lineId)} · {Math.round(r.qty).toLocaleString("en-US")}{" "}
          <span dir="rtl">{r.unit}</span>
          {r.kg > 0 ? ` · ${Math.round(r.kg).toLocaleString("en-US")} kg` : ""}
        </span>
      ))}
      <span>Their unit isn&rsquo;t a carton (Settings › Packing), so they are left out here.</span>
    </p>
  );
}
