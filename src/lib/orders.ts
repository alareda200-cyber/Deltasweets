// B2B and export orders (FG workbook › B2B & Export) against what was packed,
// worked out the way the workbook's own formulas do it (approved mockup
// "Plan adherence upgrade v2", 28 Oct 2026; orders across months, Ala 4 Dec
// 2026: "اوردر يتطلب شهر 12 ويخلص بقيته ف شهر 1"). An order stays open until it
// is produced in full; it is not closed at the end of its month.
//   group        = same SKU, same client (blank = blank) and same kind class:
//                    Export / B2B Export → export rows · B2B → local rows ·
//                    any other type → both.
//   pool         = the SKU's packed cartons of the group's kind from the
//                  group's first order month on:
//                  with a client: that client's rows, plus the rows with no
//                  client from the order's country when no other client of
//                  that country ordered the SKU (same kind class, any month);
//                  without a client: the rows of the order's country (all, when
//                  the order has no country either).
//   earlier      = cartons of the group's orders before this one: earlier
//                  months, then the order lines above it in the same month
//                  (seq). Oldest first (FIFO).
//   produced     = pool − earlier, at least 0 and at most the quantity
//                  (to date); producedByMonthEnd the same with the pool cut at
//                  the end of the order's month; carried = qty − that.
//   ship by      = date PM was received + 14 days ('B2B Summary'!I3).
//   late         = not done and today is past the ship-by date.
// Text compares ignore case and extra spaces, as Excel's SUMIFS does.
// Forecast actual (the workbook's Forecast Summary): a SKU's local cartons in
// the month minus the cartons produced in that month for its "B2B" orders
// (local B2B work isn't the forecast's).

export const PM_LEAD_DAYS = 14;

export interface OrderLine {
  id?: string;
  month: string; // YYYY-MM-01
  seq: number;
  code: string;
  order_code: string | null;
  qty: number;
  client: string | null;
  country: string | null;
  type: string | null;
  pm_date: string | null;
  delay_reason: string | null;
  note?: string | null;
}

export interface PackedForOrders {
  day: string;
  code: string;
  qty: number;
  kind: "local" | "export";
  client: string | null;
  country: string | null;
}

export type LineStatus = "done" | "started" | "notstarted";

export interface OrderLineResult extends OrderLine {
  /** Packed cartons the order's group can draw on, to date. */
  monthPacked: number;
  /** Produced by the end of the order's own month. */
  producedByMonthEnd: number;
  /** Quantity left at the end of the order's month (went on to later months). */
  carried: number;
  /** Produced in the month asked for (allocateOrders' month), for the forecast. */
  producedInMonth: number;
  earlier: number;
  produced: number;
  remaining: number;
  status: LineStatus;
  shipBy: string | null;
  lateDays: number;
}

const key = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const isExportType = (t: string | null) => {
  const k = key(t);
  return k === "export" || k === "b2b export";
};
export const isB2bType = (t: string | null) => key(t) === "b2b";

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

const kindClass = (t: string | null): "export" | "local" | "any" =>
  isExportType(t) ? "export" : isB2bType(t) ? "local" : "any";
const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};

export function allocateOrders(
  orders: OrderLine[],
  packed: PackedForOrders[],
  today: string,
  /** YYYY-MM: the month producedInMonth is worked out for (default: none). */
  month?: string,
): OrderLineResult[] {
  const byCode = new Map<string, PackedForOrders[]>();
  for (const p of packed) {
    const list = byCode.get(p.code) ?? [];
    list.push(p);
    byCode.set(p.code, list);
  }
  const groupOf = (o: OrderLine) => `${o.code}|${key(o.client)}|${kindClass(o.type)}`;
  const groupStart = new Map<string, string>();
  for (const o of orders) {
    const g = groupOf(o);
    const m = `${o.month.slice(0, 7)}-01`;
    if (!groupStart.has(g) || m < groupStart.get(g)!) groupStart.set(g, m);
  }
  const monthStart = month ? `${month.slice(0, 7)}-01` : null;
  const monthEnd = month ? nextMonth(month) : null;
  return orders.map((o) => {
    const g = groupOf(o);
    const cls = kindClass(o.type);
    const from = groupStart.get(g)!;
    const oMonth = `${o.month.slice(0, 7)}-01`;
    const kindOk = (p: PackedForOrders) =>
      cls === "export" ? p.kind === "export" : cls === "local" ? p.kind === "local" : true;
    const client = key(o.client);
    const country = key(o.country);
    const others =
      !!client &&
      !!country &&
      orders.some(
        (x) =>
          x.code === o.code &&
          key(x.country) === country &&
          key(x.client) !== "" &&
          key(x.client) !== client &&
          kindClass(x.type) === cls,
      );
    const counts = (p: PackedForOrders) => {
      if (p.day < from || !kindOk(p)) return false;
      if (!client) return !country || key(p.country) === country;
      if (key(p.client) === client) return true;
      return !!country && !others && !key(p.client) && key(p.country) === country;
    };
    const rows = (byCode.get(o.code) ?? []).filter(counts);
    const pool = (before?: string) =>
      rows.reduce((s, p) => (before === undefined || p.day < before ? s + p.qty : s), 0);
    const earlier = orders
      .filter((x) => {
        if (groupOf(x) !== g) return false;
        const xm = `${x.month.slice(0, 7)}-01`;
        return xm < oMonth || (xm === oMonth && x.seq < o.seq);
      })
      .reduce((s, x) => s + x.qty, 0);
    const clamp = (v: number) => Math.max(0, Math.min(o.qty, v - earlier));
    const monthPacked = pool();
    const produced = clamp(monthPacked);
    const producedByMonthEnd = clamp(pool(nextMonth(oMonth)));
    const carried = Math.max(0, o.qty - producedByMonthEnd);
    const producedInMonth =
      monthStart && monthEnd ? clamp(pool(monthEnd)) - clamp(pool(monthStart)) : 0;
    const remaining = o.qty - produced;
    const status: LineStatus =
      o.qty > 0 && remaining <= 0 ? "done" : produced > 0 ? "started" : "notstarted";
    const shipBy = o.pm_date ? addDays(o.pm_date, PM_LEAD_DAYS) : null;
    const lateDays = shipBy && status !== "done" && today > shipBy ? daysBetween(shipBy, today) : 0;
    return {
      ...o,
      monthPacked,
      earlier,
      produced,
      producedByMonthEnd,
      carried,
      producedInMonth,
      remaining,
      status,
      shipBy,
      lateDays,
    };
  });
}

/** Orders a month shows: its own, plus earlier months' orders still open or
 *  finished in it (carried over). */
export function ordersForMonth(lines: OrderLineResult[], month: string): OrderLineResult[] {
  const m = `${month.slice(0, 7)}-01`;
  return lines.filter((l) => {
    const lm = `${l.month.slice(0, 7)}-01`;
    if (lm === m) return true;
    return lm < m && (l.remaining > 0 || l.producedInMonth > 0);
  });
}

/** Cartons produced in `month` for "B2B" orders (of any month), by month|code:
 *  taken off the forecast actual. */
export function b2bProducedByCode(lines: OrderLineResult[], month: string): Map<string, number> {
  const out = new Map<string, number>();
  const mon = month.slice(0, 7);
  for (const l of lines)
    if (isB2bType(l.type) && l.producedInMonth > 0) {
      const k = `${mon}|${l.code}`;
      out.set(k, (out.get(k) ?? 0) + l.producedInMonth);
    }
  return out;
}

export interface OrderGroup {
  key: string;
  client: string | null;
  orderCode: string | null;
  country: string | null;
  type: string | null;
  /** The order's month (YYYY-MM-01). */
  month: string;
  /** Cartons left at the end of the order's month. */
  carried: number;
  lines: OrderLineResult[];
  doneLines: number;
  qtyKg: number;
  producedKg: number;
  /** produced ÷ ordered, in kg. */
  pct: number;
  shipBy: string | null;
  lateDays: number;
  state: "late" | "open" | "done";
}

/** Order lines grouped by client · order code · type, with kg from the SKU weights. */
export function groupOrders(
  lines: OrderLineResult[],
  kgPerUnit: (code: string) => number | null,
): OrderGroup[] {
  const by = new Map<string, OrderGroup>();
  for (const l of lines) {
    const k = `${key(l.client)}|${key(l.order_code)}|${key(l.type)}|${l.month}`;
    let g = by.get(k);
    if (!g) {
      g = {
        key: k,
        client: l.client,
        orderCode: l.order_code,
        country: l.country,
        type: l.type,
        month: `${l.month.slice(0, 7)}-01`,
        carried: 0,
        lines: [],
        doneLines: 0,
        qtyKg: 0,
        producedKg: 0,
        pct: 0,
        shipBy: null,
        lateDays: 0,
        state: "open",
      };
      by.set(k, g);
    }
    const w = kgPerUnit(l.code) ?? 0;
    g.lines.push(l);
    g.carried += l.carried;
    g.qtyKg += l.qty * w;
    g.producedKg += l.produced * w;
    if (l.status === "done") g.doneLines++;
    if (l.shipBy && (!g.shipBy || l.shipBy < g.shipBy)) g.shipBy = l.shipBy;
    g.lateDays = Math.max(g.lateDays, l.lateDays);
    if (!g.country && l.country) g.country = l.country;
  }
  for (const g of by.values()) {
    g.pct = g.qtyKg > 0 ? g.producedKg / g.qtyKg : g.doneLines === g.lines.length ? 1 : 0;
    g.state = g.doneLines === g.lines.length ? "done" : g.lateDays > 0 ? "late" : "open";
  }
  return [...by.values()];
}
