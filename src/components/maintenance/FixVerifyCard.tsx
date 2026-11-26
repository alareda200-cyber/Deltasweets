import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Wrench } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { iso } from "@/lib/date-utils";
import { faultKey } from "@/lib/maintenance-format";
import { trendDayLabel, trendNum, trendRangeLabel } from "@/lib/fault-trend";
import { tonnes } from "@/lib/fault-cost";
import {
  ACTION_KINDS,
  FV_JUDGE_DAYS,
  FV_RULES,
  kindLabel,
  stateLine,
  type ActionKind,
  type ActionRow,
  type FaultAction,
  type FixVerifyResult,
  type NeedRow,
} from "@/lib/fault-actions";
import { ScopeChip } from "@/components/maintenance/RightNowSection";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Maintenance › "Fix & verify" (monthly upgrade, December 2026).
// Repeat faults that nobody has acted on, the actions people took, and
// whether each one made the fault stop — judged from the fault log, never
// typed in. Two layouts like Getting worse: the phone opens a row in place,
// the desktop shows the list with the picked row in a side panel.

const VISIBLE_ROWS = 8;
const SHIFT_COLORS = ["var(--chart-1)", "var(--chart-4)", "var(--chart-2)"];
const SHIFT_NAMES = ["A 08–16", "B 16–24", "C 00–08"];

type Tab = "need" | "actions";

function statePill(r: ActionRow) {
  const tone =
    r.state === "working"
      ? "bg-success/15 text-success-strong"
      : r.state === "not_working" || r.state === "late"
        ? "bg-destructive/10 text-destructive-strong"
        : r.state === "small" || r.state === "open"
          ? "bg-warning/15 text-warning-strong"
          : r.state === "checking"
            ? "bg-primary/10 text-primary"
            : "bg-muted text-muted-foreground";
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold tabular-nums",
        tone,
      )}
      data-testid="fv-state"
    >
      {stateLine(r, trendDayLabel)}
    </span>
  );
}

function WeekSpark({ weekly }: { weekly: number[] }) {
  const max = Math.max(1, ...weekly);
  const W = 84;
  const H = 24;
  const pts = weekly.map(
    (v, i) =>
      [2 + (i / Math.max(1, weekly.length - 1)) * (W - 4), H - 3 - (v / max) * (H - 6)] as const,
  );
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-6 w-[84px]" aria-hidden="true">
      <path
        d={`${d} L${last[0]} ${H - 2} L2 ${H - 2} Z`}
        fill="color-mix(in oklch, var(--primary) 14%, transparent)"
      />
      <path d={d} fill="none" stroke="var(--primary)" strokeWidth={1.5} />
      <circle cx={last[0]} cy={last[1]} r={2.5} fill="var(--primary)" />
    </svg>
  );
}

function ShiftBar({ shifts }: { shifts: [number, number, number] }) {
  const total = shifts[0] + shifts[1] + shifts[2];
  if (total === 0) return null;
  const top = shifts.indexOf(Math.max(...shifts));
  const share = Math.round((100 * shifts[top]) / total);
  return (
    <div data-testid="fv-shifts">
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">
        When it stops, by shift (stops in the 28 days)
      </p>
      <div className="flex h-2 w-full max-w-[260px] overflow-hidden rounded">
        {shifts.map((n, i) => (
          <i
            key={i}
            className="block h-full"
            style={{ width: `${(100 * n) / total}%`, background: SHIFT_COLORS[i] }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] tabular-nums text-muted-foreground">
        {shifts.map((n, i) => (
          <span key={i} className="flex items-center gap-1">
            <i
              className="inline-block h-2 w-2 rounded-sm"
              style={{ background: SHIFT_COLORS[i] }}
            />
            {SHIFT_NAMES[i]} · {n}
          </span>
        ))}
      </div>
      {share >= 45 && total >= 10 && (
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="fv-shift-note">
          Shift {"ABC"[top]} has {share}% of the stops. Worth asking what is different on that
          shift.
        </p>
      )}
    </div>
  );
}

function Fact({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted px-2.5 py-2">
      <div className="text-[11px] text-muted-foreground">{k}</div>
      <div className={cn("text-sm font-semibold tabular-nums", tone)}>{v}</div>
      {sub && <div className="text-[11px] tabular-nums text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** Minutes a day around the done day: before muted, after in colour, averages dashed. */
function BeforeAfterChart({ row, wide }: { row: ActionRow; wide?: boolean }) {
  const s = row.series;
  if (s.length === 0 || row.doneIndex < 0) return null;
  const W = wide ? 460 : 340;
  const H = wide ? 180 : 160;
  const L = 30;
  const R = 8;
  const T = 16;
  const B = 22;
  const n = s.length;
  const cw = (W - L - R) / n;
  const max = Math.max(
    1,
    ...s.map((d) => d.minutes),
    row.before?.minutesPerDay ?? 0,
    row.after?.minutesPerDay ?? 0,
  );
  const raw = max / 3;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = Math.max(1, (raw / p <= 1 ? 1 : raw / p <= 2 ? 2 : raw / p <= 5 ? 5 : 10) * p);
  const top = Math.ceil(max / step) * step;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  const xDone = L + row.doneIndex * cw + cw / 2;
  const afterColor = row.state === "not_working" ? "var(--destructive)" : "var(--chart-2)";
  const label = trendDayLabel(row.action.done_on!);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-auto w-full"
      role="img"
      aria-label={`${row.action.fault_title}: minutes a day before and after ${label}`}
      data-testid="fv-chart"
    >
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--border)" />
          <text
            x={L - 5}
            y={y(t) + 3.5}
            fontSize={10}
            textAnchor="end"
            fill="var(--muted-foreground)"
            className="font-mono"
          >
            {t}
          </text>
        </g>
      ))}
      {s.map((d, i) => {
        const h = d.minutes ? Math.max(1.5, ((H - T - B) * d.minutes) / top) : 0;
        const after = i > row.doneIndex;
        return (
          <rect
            key={d.day}
            x={L + i * cw + cw * 0.15}
            y={y(0) - h}
            width={cw * 0.7}
            height={h}
            rx={1.5}
            fill={
              i === row.doneIndex
                ? "var(--muted-foreground)"
                : after
                  ? afterColor
                  : "color-mix(in oklch, var(--muted-foreground) 45%, transparent)"
            }
            opacity={d.run ? 1 : 0.35}
          >
            <title>{`${trendDayLabel(d.day)}: ${trendNum(d.minutes)} min${d.run ? "" : " (line not running)"}`}</title>
          </rect>
        );
      })}
      {row.before && row.doneIndex > 0 && (
        <line
          x1={L}
          x2={xDone}
          y1={y(row.before.minutesPerDay)}
          y2={y(row.before.minutesPerDay)}
          stroke="var(--foreground)"
          strokeDasharray="4 3"
          strokeWidth={1.3}
        />
      )}
      {row.after && (
        <line
          x1={xDone}
          x2={W - R}
          y1={y(row.after.minutesPerDay)}
          y2={y(row.after.minutesPerDay)}
          stroke="var(--foreground)"
          strokeDasharray="4 3"
          strokeWidth={1.3}
        />
      )}
      <line
        x1={xDone}
        x2={xDone}
        y1={T - 6}
        y2={H - B}
        stroke="var(--foreground)"
        strokeWidth={1.3}
      />
      <text
        x={xDone + (xDone > W - 90 ? -4 : 4)}
        y={T - 2}
        fontSize={10}
        fontWeight={600}
        textAnchor={xDone > W - 90 ? "end" : "start"}
        fill="var(--foreground)"
      >
        done {label}
      </text>
      {[0, n - 1].map((i) => (
        <text
          key={i}
          x={L + i * cw + cw / 2}
          y={H - 7}
          fontSize={10}
          textAnchor={i === 0 ? "start" : "end"}
          fill="var(--muted-foreground)"
        >
          {trendDayLabel(s[i].day)}
        </text>
      ))}
    </svg>
  );
}

function verdictText(r: ActionRow, fault: string): ReactNode {
  const b = r.before;
  const a = r.after;
  const kg =
    r.kgPerDay !== null && Math.abs(r.kgPerDay) >= 1
      ? ` That is ≈ ${trendNum(Math.abs(r.kgPerDay))} kg a day ${r.kgPerDay > 0 ? "back" : "more lost"} at the line's plan pace.`
      : "";
  switch (r.state) {
    case "working":
      return (
        <>
          <b className="text-success-strong">Working.</b> {fault} lost {trendNum(b!.minutesPerDay)}{" "}
          min a day before and {trendNum(a!.minutesPerDay)} after ({a!.days} days).{kg}
        </>
      );
    case "small":
      return (
        <>
          <b className="text-warning-strong">Small change.</b> {trendNum(b!.minutesPerDay)} →{" "}
          {trendNum(a!.minutesPerDay)} min a day. Better, but not enough to call it fixed; the fault
          is back in “Needs an action”.{kg}
        </>
      );
    case "not_working":
      return (
        <>
          <b className="text-destructive-strong">Not working.</b> Minutes a day went from{" "}
          {trendNum(b!.minutesPerDay)} to {trendNum(a!.minutesPerDay)}. The fault is back in “Needs
          an action”.
        </>
      );
    case "checking":
      return (
        <>
          <b className="text-primary">Checking.</b> {a?.days ?? 0} of {FV_JUDGE_DAYS} days the line
          ran since the work.
          {b && a && a.days > 0
            ? ` Early sign: ${trendNum(b.minutesPerDay)} → ${trendNum(a.minutesPerDay)} min a day.`
            : " The verdict comes after 7 days the line ran."}
        </>
      );
    case "no_before":
      return (
        <>
          <b>Done.</b> The fault had no stops in the days before, so there is nothing to compare
          with.
        </>
      );
    case "late":
      return (
        <>
          <b className="text-destructive-strong">Late.</b> It was due{" "}
          {trendDayLabel(r.action.due_on!)}. Mark it done on the day the work is finished.
        </>
      );
    case "open":
      return (
        <>
          <b className="text-warning-strong">Open.</b>
          {r.action.due_on ? ` Due ${trendDayLabel(r.action.due_on)}.` : ""} Mark it done on the day
          the work is finished; checking starts the next day.
        </>
      );
  }
}

// ---------------------------------------------------------------- the form

interface FormTarget {
  lineId: string;
  title: string;
  /** Set when editing. */
  action?: FaultAction;
  /** "A day" figures shown as the starting point. */
  hint?: string;
}

function ActionDialog({
  target,
  onClose,
  technicianNames,
}: {
  target: FormTarget | null;
  onClose: () => void;
  technicianNames: string[];
}) {
  const qc = useQueryClient();
  const editing = target?.action;
  const [what, setWhat] = useState("");
  const [kind, setKind] = useState<ActionKind>("repair");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [done, setDone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    const a = target.action;
    setWhat(a?.action ?? "");
    setKind(a?.kind ?? "repair");
    setOwner(a?.owner ?? "");
    const d = new Date();
    d.setDate(d.getDate() + 7);
    setDue(a ? (a.due_on ?? "") : iso(d));
    setDone(a?.done_on ?? "");
    setNote(a?.note ?? "");
  }, [target]);

  const today = iso(new Date());
  async function save() {
    if (!target) return;
    const action = what.trim();
    if (!action) {
      toast.error("Write what will be done.");
      return;
    }
    if (done && done > today) {
      toast.error("The done day can't be in the future.");
      return;
    }
    setBusy(true);
    const row = {
      action: action.slice(0, 500),
      kind,
      owner: owner.trim() ? owner.trim().slice(0, 120) : null,
      due_on: due || null,
      done_on: done || null,
      note: note.trim() ? note.trim().slice(0, 1000) : null,
    };
    const { error } = editing
      ? await supabase.from("fault_actions").update(row).eq("id", editing.id)
      : await supabase.from("fault_actions").insert({
          ...row,
          line_id: target.lineId,
          fault_key: faultKey(target.title),
          fault_title: target.title.trim().slice(0, 200),
        });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(editing ? "Action saved" : "Action added");
    await qc.invalidateQueries({ queryKey: ["fault-actions"] });
    onClose();
  }

  const field =
    "w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm min-h-11 md:min-h-9";
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg" data-testid="fv-dialog">
        <DialogHeader>
          <DialogTitle>
            {editing ? "Edit action" : "New action"} · {target?.title}
          </DialogTitle>
          {target?.hint && <DialogDescription>{target.hint}</DialogDescription>}
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor="fv-what" className="flex flex-col gap-1 text-xs text-muted-foreground">
            What will be done
            <textarea
              id="fv-what"
              rows={2}
              maxLength={500}
              value={what}
              onChange={(e) => setWhat(e.target.value)}
              placeholder="e.g. Replace the encoder cable on the servo"
              className={cn(field, "text-foreground")}
            />
          </label>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Kind</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kind">
              {ACTION_KINDS.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  aria-pressed={kind === k.value}
                  onClick={() => setKind(k.value)}
                  className={cn(
                    "min-h-10 rounded-full border px-3 text-[13px] md:min-h-8 md:text-xs",
                    kind === k.value
                      ? "border-primary bg-primary/10 font-semibold text-primary"
                      : "border-border bg-muted",
                  )}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>
          <label htmlFor="fv-owner" className="flex flex-col gap-1 text-xs text-muted-foreground">
            Owner
            <input
              id="fv-owner"
              list="fv-owners"
              maxLength={120}
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Who does it"
              className={cn(field, "text-foreground")}
            />
            <datalist id="fv-owners">
              {technicianNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <label htmlFor="fv-due" className="flex flex-col gap-1 text-xs text-muted-foreground">
              Due
              <input
                id="fv-due"
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
                className={cn(field, "text-foreground")}
              />
            </label>
            <label htmlFor="fv-done" className="flex flex-col gap-1 text-xs text-muted-foreground">
              Done on (if done)
              <input
                id="fv-done"
                type="date"
                max={today}
                value={done}
                onChange={(e) => setDone(e.target.value)}
                className={cn(field, "text-foreground")}
              />
            </label>
          </div>
          <label htmlFor="fv-note" className="flex flex-col gap-1 text-xs text-muted-foreground">
            Note (optional)
            <input
              id="fv-note"
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={cn(field, "text-foreground")}
            />
          </label>
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-md border border-border px-4 text-sm md:min-h-9"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 md:min-h-9"
            >
              {busy ? "Saving…" : editing ? "Save" : "Add action"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- details

function NeedDetail({
  row,
  wide,
  canWrite,
  onAdd,
}: {
  row: NeedRow;
  wide?: boolean;
  canWrite: boolean;
  onAdd: () => void;
}) {
  const perDay = (v: number) => trendNum(v / 28);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="fv-need-detail">
      <div className="flex flex-wrap items-center gap-2">
        {wide && (
          <p className="text-[15px] font-semibold">
            {row.title}{" "}
            <span className="text-xs font-medium text-muted-foreground">{row.lineName}</span>
          </p>
        )}
        {canWrite && (
          <button
            type="button"
            onClick={onAdd}
            className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-semibold text-primary-foreground md:min-h-9"
            data-testid="fv-add"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Action
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Fact
          k="A day (28 days)"
          v={`${perDay(row.stops)} stops`}
          sub={`${perDay(row.minutes)} min${row.kg !== null ? ` · ≈ ${trendNum(row.kg / 28)} kg` : ""}`}
        />
        <div className="min-w-0 rounded-lg bg-muted px-2.5 py-2">
          <div className="text-[11px] text-muted-foreground">Stops a week, 12 weeks</div>
          <div className="mt-1">
            <WeekSpark weekly={row.weekly} />
          </div>
          <div className="text-[11px] tabular-nums text-muted-foreground">
            {row.weekly[0]} → {row.weekly[row.weekly.length - 1]} a week
          </div>
        </div>
      </div>
      <ShiftBar shifts={row.shifts} />
      {row.tried && (
        <p className="rounded-lg bg-destructive/10 px-2.5 py-2 text-xs" data-testid="fv-tried">
          <b>Tried:</b> {row.tried.action.action} ({trendDayLabel(row.tried.action.done_on!)}).{" "}
          Minutes a day {trendNum(row.tried.before?.minutesPerDay ?? 0)} →{" "}
          {trendNum(row.tried.after?.minutesPerDay ?? 0)}.
        </p>
      )}
    </div>
  );
}

function ActionDetail({
  row,
  wide,
  canWrite,
  onEdit,
  onAgain,
}: {
  row: ActionRow;
  wide?: boolean;
  canWrite: boolean;
  onEdit: () => void;
  onAgain: () => void;
}) {
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = row.action;
  useEffect(() => setConfirmDelete(false), [a.id]);

  async function markDone() {
    setBusy(true);
    const { error } = await supabase
      .from("fault_actions")
      .update({ done_on: iso(new Date()) })
      .eq("id", a.id);
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Marked done. Checking starts tomorrow.");
    await qc.invalidateQueries({ queryKey: ["fault-actions"] });
  }
  async function remove() {
    setBusy(true);
    const { error } = await supabase.from("fault_actions").delete().eq("id", a.id);
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Action deleted");
    await qc.invalidateQueries({ queryKey: ["fault-actions"] });
  }

  const btn = "min-h-11 rounded-md border border-border bg-muted px-3.5 text-sm md:min-h-9";
  const tone =
    row.state === "working"
      ? "bg-success/10"
      : row.state === "not_working" || row.state === "late"
        ? "bg-destructive/10"
        : row.state === "checking"
          ? "bg-primary/10"
          : "bg-warning/15";
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="fv-action-detail">
      {wide && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[15px] font-semibold">
            {a.fault_title}{" "}
            <span className="text-xs font-medium text-muted-foreground">{row.lineName}</span>
          </p>
          {statePill(row)}
        </div>
      )}
      <div>
        <p className="text-sm">{a.action}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {kindLabel(a.kind)}
          {a.owner ? ` · ${a.owner}` : ""}
          {a.done_on
            ? ` · done ${trendDayLabel(a.done_on)}`
            : a.due_on
              ? ` · due ${trendDayLabel(a.due_on)}`
              : ""}
        </p>
        {a.note && <p className="mt-1 text-xs text-muted-foreground">{a.note}</p>}
      </div>
      {row.before && (
        <div className="grid grid-cols-2 gap-2">
          <Fact
            k={`Before · ${row.before.days} days`}
            v={`${trendNum(row.before.minutesPerDay)} min a day`}
            sub={`${trendNum(row.before.stopsPerDay)} stops a day`}
          />
          <Fact
            k={`After · ${row.after?.days ?? 0} days`}
            v={row.after ? `${trendNum(row.after.minutesPerDay)} min a day` : "—"}
            sub={row.after ? `${trendNum(row.after.stopsPerDay)} stops a day` : "from tomorrow"}
            tone={
              row.state === "working"
                ? "text-success-strong"
                : row.state === "not_working"
                  ? "text-destructive-strong"
                  : undefined
            }
          />
        </div>
      )}
      <BeforeAfterChart row={row} wide={wide} />
      <p className={cn("rounded-lg px-2.5 py-2 text-[13px]", tone)} data-testid="fv-verdict">
        {verdictText(row, a.fault_title)}
      </p>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {!a.done_on && (
            <button
              type="button"
              disabled={busy}
              onClick={markDone}
              className="min-h-11 rounded-md bg-primary px-3.5 text-sm font-semibold text-primary-foreground disabled:opacity-60 md:min-h-9"
              data-testid="fv-done"
            >
              Mark done today
            </button>
          )}
          <button type="button" onClick={onEdit} className={btn} data-testid="fv-edit">
            Edit
          </button>
          {(row.state === "not_working" || row.state === "small") && (
            <button type="button" onClick={onAgain} className={btn}>
              + New action
            </button>
          )}
          {confirmDelete ? (
            <span className="flex flex-wrap items-center gap-2 text-sm">
              Delete this action?
              <button
                type="button"
                disabled={busy}
                onClick={remove}
                className="min-h-11 rounded-md bg-destructive px-3.5 text-sm font-semibold text-white md:min-h-9"
                data-testid="fv-delete-yes"
              >
                Delete
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className={btn}>
                Keep
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className={cn(btn, "text-destructive-strong")}
              data-testid="fv-delete"
            >
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the card

export function FixVerifyCard({
  result,
  isLoading,
  error,
  lineLabel,
  layout,
  canWrite,
  technicianNames,
  emptyNote,
  actionsError,
}: {
  result: FixVerifyResult | null;
  isLoading: boolean;
  error: boolean;
  lineLabel: string;
  layout: "phone" | "desktop";
  canWrite: boolean;
  technicianNames: string[];
  /** Shown when the company has no faults logged at all (Delta today). */
  emptyNote?: string | null;
  /** The actions couldn't be read: faults still show, adding is off. */
  actionsError?: boolean;
}) {
  const phone = layout === "phone";
  const titleId = `fix-verify-${layout}`;
  const [tab, setTab] = useState<Tab>("need");
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);
  const [showAll, setShowAll] = useState(false);
  const [form, setForm] = useState<FormTarget | null>(null);

  const needs = result?.needs ?? [];
  const acts = result?.actions ?? [];
  const keys = tab === "need" ? needs.map((r) => r.key) : acts.map((r) => r.action.id);
  const current = openKey === undefined ? (keys[0] ?? null) : openKey;
  const pickedKey = keys.includes(current ?? "") ? current : phone ? null : (keys[0] ?? null);
  const list = tab === "need" ? needs : acts;
  const visible = showAll ? list : list.slice(0, VISIBLE_ROWS);
  const c = result?.counts;

  const switchTab = (t: Tab) => {
    setTab(t);
    setOpenKey(undefined);
    setShowAll(false);
  };
  const addFor = (row: { lineId: string; title: string; stops: number; minutes: number }) =>
    setForm({
      lineId: row.lineId,
      title: row.title,
      hint: `Now: ${trendNum(row.stops / 28)} stops and ${trendNum(row.minutes / 28)} min a day (last 28 days). The check compares the 14 days the line ran before the done day with the days after.`,
    });

  const needKg = needs.reduce((s, r) => s + (r.kg ?? 0), 0);
  const tile = (k: string, v: string, sub: string, tone?: string) => (
    <div className="min-w-0 rounded-lg bg-muted px-3 py-2.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {k}
      </div>
      <div className={cn("text-xl font-bold tabular-nums", tone)}>{v}</div>
      <div className="text-xs tabular-nums text-muted-foreground">{sub}</div>
    </div>
  );

  const head = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-3.5 pt-3.5 pb-1">
        <h2 id={titleId} className="flex items-center gap-2 text-[15px] font-semibold">
          <Wrench className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
          Fix &amp; verify
        </h2>
        <ScopeChip>Last 28 days · {lineLabel}</ScopeChip>
      </div>
      <p className="px-3.5 text-xs text-muted-foreground">
        {result ? `${trendRangeLabel(result.from, result.to)} · ` : ""}repeat faults that need an
        action, and whether each action made them stop
      </p>
      {actionsError && (
        <p
          className="mx-3.5 mt-2.5 rounded-lg bg-warning/15 px-3 py-2 text-xs"
          data-testid="fv-actions-error"
        >
          Actions can’t be loaded right now, so they can’t be added. The repeat faults below are
          still up to date.
        </p>
      )}
      {c && (
        <div
          className={cn("grid gap-2 px-3.5 pt-3", phone ? "grid-cols-2" : "grid-cols-4")}
          data-testid="fv-summary"
        >
          {tile(
            "Repeat faults, no action",
            String(c.needs),
            c.needs
              ? `${trendNum(c.needMinutes)} min${needKg > 0 ? ` · ≈ ${tonnes(needKg)}` : ""}`
              : "none",
            c.needs ? "text-destructive-strong" : undefined,
          )}
          {tile(
            "Open or checking",
            String(c.open + c.late + c.checking),
            [
              c.late ? `${c.late} late` : "",
              c.open ? `${c.open} open` : "",
              c.checking ? `${c.checking} checking` : "",
            ]
              .filter(Boolean)
              .join(" · ") || "none",
            c.late ? "text-destructive-strong" : undefined,
          )}
          {tile(
            "Working",
            String(c.working),
            (() => {
              const kg = acts
                .filter((r) => r.state === "working" && r.kgPerDay !== null)
                .reduce((s, r) => s + (r.kgPerDay ?? 0), 0);
              return kg > 0 ? `≈ ${trendNum(kg)} kg a day back` : c.working ? "—" : "nothing yet";
            })(),
            c.working ? "text-success-strong" : undefined,
          )}
          {tile(
            "Not working",
            String(c.notWorking),
            c.small ? `+ ${c.small} small change` : c.notWorking ? "try something else" : "—",
            c.notWorking ? "text-destructive-strong" : undefined,
          )}
        </div>
      )}
      <div className="mt-3 flex gap-1 border-b border-border px-3.5" role="tablist">
        {(
          [
            ["need", "Needs an action", c?.needs ?? 0],
            ["actions", "Actions", acts.length],
          ] as const
        ).map(([k, label, n]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => switchTab(k)}
            className={cn(
              "-mb-px min-h-11 border-b-2 px-2.5 text-sm font-medium md:min-h-9",
              tab === k
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground",
            )}
            data-testid={`fv-tab-${k}`}
          >
            {label}{" "}
            <span className="ml-0.5 rounded-full bg-muted px-1.5 text-[11px] tabular-nums">
              {n}
            </span>
          </button>
        ))}
      </div>
    </>
  );

  let body: ReactNode;
  if (error) {
    body = (
      <p className="px-3.5 py-6 text-center text-sm text-destructive-strong">
        Couldn’t load the actions. Reload the page to try again.
      </p>
    );
  } else if (isLoading && !result) {
    body = <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">Loading…</p>;
  } else if (list.length === 0) {
    body = (
      <p className="px-3.5 py-6 text-center text-sm text-muted-foreground" data-testid="fv-empty">
        {tab === "need"
          ? (emptyNote ?? "No repeat fault without an action. Nice.")
          : "No actions yet. Open a fault in “Needs an action” and add one."}
      </p>
    );
  } else {
    body = (
      <ol
        className="flex flex-col px-1.5 py-1.5"
        aria-label={tab === "need" ? "Faults that need an action" : "Actions"}
      >
        {visible.map((item) => {
          const isNeed = tab === "need";
          const n = item as NeedRow;
          const r = item as ActionRow;
          const key = isNeed ? n.key : r.action.id;
          const on = key === pickedKey;
          return (
            <li key={key} data-fv-row={isNeed ? n.title : r.action.fault_title}>
              <button
                type="button"
                {...(phone ? { "aria-expanded": on } : { "aria-pressed": on })}
                onClick={() => setOpenKey(phone && on ? null : key)}
                className={cn(
                  "grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-lg border border-transparent px-2.5 py-2.5 text-left transition-colors hover:bg-muted",
                  on && "border-border bg-muted",
                )}
              >
                {isNeed ? (
                  <>
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 font-semibold">
                      <span className="min-w-0 break-words">{n.title}</span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {n.lineName}
                      </span>
                      {n.tried && (
                        <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-bold text-destructive-strong">
                          last action {n.tried.state === "small" ? "small change" : "didn’t work"}
                        </span>
                      )}
                    </span>
                    <span className="row-span-2 justify-self-end">
                      <WeekSpark weekly={n.weekly} />
                    </span>
                    <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                      <span>
                        <b className="font-semibold text-foreground">{n.stops}</b> stops
                      </span>
                      <span>
                        <b className="font-semibold text-foreground">{trendNum(n.minutes)}</b> min
                      </span>
                      {n.kg !== null && n.kg > 0 && (
                        <span>
                          ≈ <b className="font-semibold text-foreground">{tonnes(n.kg)}</b>
                        </span>
                      )}
                      <span>
                        <b className="font-semibold text-foreground">{n.days}</b> of 28 days
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-semibold">
                      <span className="min-w-0 break-words">{r.action.fault_title}</span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {r.lineName}
                      </span>
                    </span>
                    <span className="justify-self-end">{statePill(r)}</span>
                    <span className="col-span-2 min-w-0 break-words text-xs text-muted-foreground">
                      {r.action.action}
                      {r.action.owner ? ` · ${r.action.owner}` : ""}
                    </span>
                  </>
                )}
              </button>
              {phone && on && (
                <div className="mx-2 mb-3 mt-1">
                  {isNeed ? (
                    <NeedDetail row={n} canWrite={canWrite} onAdd={() => addFor(n)} />
                  ) : (
                    <ActionDetail
                      row={r}
                      canWrite={canWrite}
                      onEdit={() =>
                        setForm({
                          lineId: r.action.line_id,
                          title: r.action.fault_title,
                          action: r.action,
                        })
                      }
                      onAgain={() =>
                        setForm({ lineId: r.action.line_id, title: r.action.fault_title })
                      }
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    );
  }

  const more = list.length > VISIBLE_ROWS && (
    <button
      type="button"
      onClick={() => setShowAll((s) => !s)}
      className="mx-3.5 mb-1 min-h-11 text-sm font-semibold text-primary md:min-h-8"
    >
      {showAll ? "Show fewer" : `Show ${list.length - VISIBLE_ROWS} more`}
    </button>
  );
  const rules = (
    <div className="mt-1 flex flex-col gap-1 border-t border-border px-3.5 pt-2 pb-3.5 text-[11px] text-muted-foreground">
      {FV_RULES.map((t) => (
        <p key={t}>{t}</p>
      ))}
    </div>
  );

  const pickedNeed = tab === "need" ? needs.find((r) => r.key === pickedKey) : undefined;
  const pickedAct = tab === "actions" ? acts.find((r) => r.action.id === pickedKey) : undefined;
  const side =
    !phone && (pickedNeed || pickedAct) ? (
      <div className="min-w-0 border-l border-border px-4 py-4">
        {pickedNeed && (
          <NeedDetail row={pickedNeed} wide canWrite={canWrite} onAdd={() => addFor(pickedNeed)} />
        )}
        {pickedAct && (
          <ActionDetail
            row={pickedAct}
            wide
            canWrite={canWrite}
            onEdit={() =>
              setForm({
                lineId: pickedAct.action.line_id,
                title: pickedAct.action.fault_title,
                action: pickedAct.action,
              })
            }
            onAgain={() =>
              setForm({ lineId: pickedAct.action.line_id, title: pickedAct.action.fault_title })
            }
          />
        )}
      </div>
    ) : null;

  return (
    <section
      aria-labelledby={titleId}
      data-testid={`fix-verify-${layout}`}
      className="rounded-xl border border-border bg-card shadow-card"
    >
      {head}
      {side ? (
        <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            {body}
            {more}
          </div>
          {side}
        </div>
      ) : (
        <>
          {body}
          {more}
        </>
      )}
      {rules}
      <ActionDialog target={form} onClose={() => setForm(null)} technicianNames={technicianNames} />
    </section>
  );
}
