// Settings › Packing › capacity (migration 20261202120000_capacity_master):
//   - Rovema tubes (size, how many, speed) — a SKU is linked to a tube size;
//   - manual crews (people, cartons a minute, most crews at once);
//   - packing machines for capacity (group, real pace %, shifts a day);
//   - references only, not used in any calculation: line components (kitchen,
//     depositing, rooms …) and the manpower plan per shift.
// Used by Plan adherence › Utilization. Admins edit; everyone reads.
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { logAudit } from "@/lib/audit";
import type { ProductionLine } from "@/lib/queries";
import { packingMachinesQuery, type PackGroup } from "@/lib/packing";
import {
  lineComponentsQuery,
  manpowerQuery,
  manualPacksQuery,
  packingTubesQuery,
} from "@/lib/pack-master";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmDialog, IconButton, type QC } from "./shared";

type Kind = "text" | "number" | "select";
interface Col {
  key: string;
  label: string;
  kind: Kind;
  options?: { value: string; label: string }[];
  required?: boolean;
  width?: string;
  hint?: string;
}
type Row = Record<string, unknown> & { id: string };

const fieldCls =
  "h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm md:h-9";

function show(col: Col, v: unknown): ReactNode {
  if (v == null || v === "") return <span className="text-muted-foreground">—</span>;
  if (col.kind === "select")
    return col.options?.find((o) => o.value === String(v))?.label ?? String(v);
  if (col.kind === "number") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 3 });
  return String(v);
}

/** A small editable table: one row in edit mode at a time, add and delete. */
function CrudCard({
  title,
  intro,
  table,
  queryKey,
  rows,
  cols,
  blank,
  canAdd = true,
  canDelete = true,
  qc,
  testId,
  extra,
}: {
  title: string;
  intro: ReactNode;
  table:
    "packing_tubes" | "manual_packs" | "line_components" | "manpower_plan" | "packing_machines";
  queryKey: string;
  rows: Row[];
  cols: Col[];
  blank?: Record<string, unknown>;
  canAdd?: boolean;
  canDelete?: boolean;
  qc: QC;
  testId: string;
  extra?: ReactNode;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [drop, setDrop] = useState<Row | null>(null);
  const start = (r: Row | null) => {
    const d: Record<string, string> = {};
    for (const c of cols)
      d[c.key] = r?.[c.key] == null ? String(blank?.[c.key] ?? "") : String(r[c.key]);
    setDraft(d);
    setEdit(r ? r.id : "new");
  };
  async function save() {
    const out: Record<string, unknown> = { ...(edit === "new" ? (blank ?? {}) : {}) };
    for (const c of cols) {
      const v = (draft[c.key] ?? "").trim();
      if (c.required && v === "") return toast.error(`${c.label}: fill it in.`);
      if (c.kind === "number") {
        if (v === "") out[c.key] = null;
        else if (!Number.isFinite(Number(v))) return toast.error(`${c.label}: a number.`);
        else out[c.key] = Number(v);
      } else if (c.kind === "select" && v === "true") out[c.key] = true;
      else if (c.kind === "select" && v === "false") out[c.key] = false;
      else out[c.key] = v === "" ? null : v;
    }
    // The table is one of five with different row types; the columns come
    // from the card's own definition, so the row is built loosely here.
    const t = supabase.from(table) as unknown as {
      insert: (v: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
      update: (v: Record<string, unknown>) => {
        eq: (c: string, v: string) => PromiseLike<{ error: { message: string } | null }>;
      };
    };
    const q = edit === "new" ? t.insert(out) : t.update(out).eq("id", edit!);
    const { error } = await q;
    if (error) return toast.error(error.message);
    void logAudit(`capacity.${edit === "new" ? "add" : "update"}_${table}`, table, edit ?? "", out);
    toast.success("Saved");
    setEdit(null);
    qc.invalidateQueries({ queryKey: [queryKey] });
  }
  async function remove(r: Row) {
    const { error } = await supabase.from(table).delete().eq("id", r.id);
    if (error) return toast.error(error.message);
    void logAudit(`capacity.delete_${table}`, table, r.id, {});
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: [queryKey] });
  }
  const editor = (
    <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2 md:grid-cols-3">
      {cols.map((c) => (
        <label key={c.key} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          {c.label}
          {c.kind === "select" ? (
            <select
              className={fieldCls}
              value={draft[c.key] ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, [c.key]: e.target.value }))}
            >
              {!c.required && <option value="">—</option>}
              {c.options!.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <Input
              className="h-11 md:h-9"
              inputMode={c.kind === "number" ? "decimal" : undefined}
              value={draft[c.key] ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, [c.key]: e.target.value }))}
            />
          )}
          {c.hint && <span className="text-[11px]">{c.hint}</span>}
        </label>
      ))}
      <div className="flex items-end gap-2">
        <Button type="button" className="h-11 md:h-9" onClick={save}>
          Save
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 md:h-9"
          onClick={() => setEdit(null)}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
  return (
    <Card data-testid={testId}>
      <CardContent className="space-y-3 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold">{title}</h3>
            <div className="text-sm text-muted-foreground">{intro}</div>
          </div>
          {canAdd && edit === null && (
            <Button
              type="button"
              variant="outline"
              className="h-11 md:h-9"
              onClick={() => start(null)}
            >
              <Plus className="mr-1 h-4 w-4" /> Add
            </Button>
          )}
        </div>
        {extra}
        {edit === "new" && editor}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                {cols.map((c) => (
                  <th key={c.key} className="px-2 py-1.5 font-semibold" style={{ width: c.width }}>
                    {c.label}
                  </th>
                ))}
                <th className="w-24" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={cols.length + 1} className="px-2 py-3 text-muted-foreground">
                    Nothing yet.
                  </td>
                </tr>
              )}
              {rows.map((r) =>
                edit === r.id ? (
                  <tr key={r.id}>
                    <td colSpan={cols.length + 1} className="py-2">
                      {editor}
                    </td>
                  </tr>
                ) : (
                  <tr key={r.id} className="border-t border-border">
                    {cols.map((c) => (
                      <td key={c.key} className="px-2 py-2 tabular-nums" dir="auto">
                        {show(c, r[c.key])}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-1 text-right">
                      <IconButton icon={Pencil} label={`Edit ${title}`} onClick={() => start(r)} />
                      {canDelete && (
                        <IconButton
                          icon={Trash2}
                          label={`Delete from ${title}`}
                          tone="destructive"
                          onClick={() => setDrop(r)}
                        />
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
        <ConfirmDialog
          open={!!drop}
          onOpenChange={(o) => !o && setDrop(null)}
          title={`Delete this row from ${title}?`}
          description={<p>SKUs linked to it lose the link and show under “Not counted”.</p>}
          confirmLabel="Delete"
          onConfirm={async () => {
            if (drop) await remove(drop);
          }}
        />
      </CardContent>
    </Card>
  );
}

export function CapacityCards({ lines, qc }: { lines: ProductionLine[]; qc: QC }) {
  const { data: tubes = [] } = useQuery(packingTubesQuery);
  const { data: packs = [] } = useQuery(manualPacksQuery);
  const { data: machines = [] } = useQuery(packingMachinesQuery);
  const { data: comps = [] } = useQuery(lineComponentsQuery);
  const { data: manpower = [] } = useQuery(manpowerQuery);
  const [compLine, setCompLine] = useState(lines[0]?.id ?? "");
  const lineOpts = lines.map((l) => ({ value: l.id, label: l.name }));
  return (
    <div className="space-y-4 md:space-y-5" data-testid="capacity-cards">
      <h2 className="pt-2 text-base font-semibold md:text-lg">
        Capacity (Plan adherence › Utilization)
      </h2>
      <CrudCard
        title="Rovema tubes"
        intro="A machine SKU is linked to a tube size, not a machine: any Rovema with that tube can run it, and the tubes of a size cap how many run it at once. Offload = Rovema 5, never counted as a bottleneck."
        table="packing_tubes"
        queryKey="packing-tubes"
        rows={tubes as unknown as Row[]}
        cols={[
          { key: "code", label: "Tube", kind: "text", required: true },
          {
            key: "pack_group",
            label: "Machines",
            kind: "select",
            required: true,
            options: [
              { value: "rovema", label: "Rovema 1–4" },
              { value: "offload", label: "Offload (Rovema 5)" },
            ],
          },
          { key: "tube_count", label: "How many", kind: "number", required: true },
          { key: "speed_per_min", label: "Bags / min", kind: "number", required: true },
          { key: "note", label: "Note", kind: "text" },
        ]}
        blank={{ pack_group: "rovema", tube_count: 1 }}
        qc={qc}
        testId="tubes-card"
      />
      <CrudCard
        title="Manual crews"
        intro="Jars and boxes are packed by hand by a crew: a fixed number of people at a fixed rate — one short and the rate breaks. Most crews at once is optional; without it the page judges against one crew on every shift."
        table="manual_packs"
        queryKey="manual-packs"
        rows={packs as unknown as Row[]}
        cols={[
          { key: "name", label: "Pack", kind: "text", required: true },
          { key: "units_per_carton", label: "Units / carton", kind: "number" },
          { key: "crew_size", label: "Crew (people)", kind: "number", required: true },
          { key: "cartons_per_min", label: "Cartons / min", kind: "number", required: true },
          { key: "max_crews", label: "Most crews at once", kind: "number" },
          { key: "note", label: "Note", kind: "text" },
        ]}
        qc={qc}
        testId="packs-card"
      />
      <CrudCard
        title="Machines for capacity"
        intro="Which group each packing machine counts in, the share of its set speed it really runs at (from the machine sheets) and its shifts a day. Add or rename machines in Packing machines above."
        table="packing_machines"
        queryKey="packing-machines"
        rows={machines as unknown as Row[]}
        canAdd={false}
        canDelete={false}
        cols={[
          { key: "name", label: "Machine", kind: "text", required: true },
          {
            key: "pack_group",
            label: "Group",
            kind: "select",
            options: [
              { value: "rovema", label: "Rovema (tube)" },
              { value: "offload", label: "Offload" },
              { value: "twist", label: "Twist" },
            ] satisfies { value: PackGroup; label: string }[],
          },
          { key: "actual_pct", label: "Real pace %", kind: "number", hint: "1–100" },
          { key: "shifts_per_day", label: "Shifts / day", kind: "number", required: true },
        ]}
        qc={qc}
        testId="machine-capacity-card"
      />
      <CrudCard
        title="Line components (reference)"
        intro="What a line is made of — kitchen, depositing, rooms … — kept here for reference only. The making capacity used everywhere stays the one in Production lines."
        table="line_components"
        queryKey="line-components"
        rows={comps.filter((c) => c.line_id === compLine) as unknown as Row[]}
        cols={[
          { key: "name", label: "Component", kind: "text", required: true },
          { key: "capacity", label: "Capacity", kind: "number" },
          { key: "unit", label: "Unit", kind: "text" },
          { key: "note", label: "Note", kind: "text" },
        ]}
        blank={{ line_id: compLine }}
        qc={qc}
        testId="components-card"
        extra={
          <label className="flex max-w-xs flex-col gap-1 text-xs text-muted-foreground">
            Line
            <select
              className={fieldCls}
              value={compLine}
              onChange={(e) => setCompLine(e.target.value)}
            >
              {lineOpts.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <CrudCard
        title="Manpower (reference)"
        intro="People per shift and area. Reference only for now: Utilization shows the people the month needs; this plan isn't used as a limit yet."
        table="manpower_plan"
        queryKey="manpower-plan"
        rows={manpower as unknown as Row[]}
        cols={[
          {
            key: "shift",
            label: "Shift",
            kind: "select",
            required: true,
            options: [
              { value: "A", label: "A (08–16)" },
              { value: "B", label: "B (16–24)" },
              { value: "C", label: "C (00–08)" },
            ],
          },
          { key: "area", label: "Area", kind: "text", required: true },
          { key: "workers", label: "People", kind: "number" },
          {
            key: "can_move",
            label: "Can move",
            kind: "select",
            options: [
              { value: "true", label: "Yes" },
              { value: "false", label: "No" },
            ],
          },
          { key: "note", label: "Note", kind: "text" },
        ]}
        blank={{ shift: "A" }}
        qc={qc}
        testId="manpower-card"
      />
    </div>
  );
}
