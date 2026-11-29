// Plan adherence in kg or in cartons (Ala, 29 Nov 2026: "هنشتغل عل الكرتونه مش
// الكيلو بس"). Approved mockup "Plan Adherence Cartons".
//
// The page's maths (planAdherence, monthlyTons, groupOrders) works on a "kg"
// figure. For the carton view the inputs are rewritten so that figure is the
// carton count, and every calculation stays the same:
//   - a carton SKU (unit كرتونة) weighs "1": forecast kg = forecast cartons,
//     packed kg = packed cartons, order kg = ordered cartons;
//   - SKUs in any other unit (علبة, كيس, كيلو, …) can't be added to cartons, so
//     they are left out and listed apart ("Not in cartons").
// Quantities are the ones pasted on Plan adherence / uploaded from the FG
// workbook, in the SKU's own unit (Settings › Packing): nothing is converted.

import type { PackedSku, Sku, SkuForecast } from "@/lib/packing";

export type PlanUnit = "kg" | "ct";

const CARTON_WORDS = new Set(["كرتونة", "كرتونه", "كرتون", "carton", "cartons", "ctn", "ct"]);

/** Whether a SKU's unit is a carton (spelling and spaces ignored). */
export function isCartonUnit(unit: string | null | undefined): boolean {
  return CARTON_WORDS.has((unit ?? "").replace(/\s+/g, "").trim().toLowerCase());
}

export interface OtherUnitRow {
  lineId: string;
  unit: string;
  qty: number;
  kg: number;
}

export interface CartonInputs {
  skus: Sku[];
  forecasts: SkuForecast[];
  packed: PackedSku[];
  /** Month packing in SKUs that aren't counted in cartons, by line and unit. */
  other: OtherUnitRow[];
}

/** The page's inputs rewritten so every "kg" is a carton count (see above). */
export function inCartons(args: {
  skus: Sku[];
  forecasts: SkuForecast[];
  packed: PackedSku[];
  /** The month's packing, for the "Not in cartons" list. */
  packedMonth: PackedSku[];
}): CartonInputs {
  const carton = new Set(args.skus.filter((s) => isCartonUnit(s.unit)).map((s) => s.code));
  const skus = args.skus.map((s) => ({ ...s, kg_per_unit: carton.has(s.code) ? 1 : null }));
  const forecasts = args.forecasts.filter((f) => carton.has(f.code));
  const packed = args.packed.filter((p) => carton.has(p.code)).map((p) => ({ ...p, kg: p.qty }));
  const unitBy = new Map(args.skus.map((s) => [s.code, s.unit?.trim() || "no unit"]));
  const other = new Map<string, OtherUnitRow>();
  for (const p of args.packedMonth) {
    if (carton.has(p.code)) continue;
    const unit = unitBy.get(p.code) ?? "unknown SKU";
    const k = `${p.line_id}|${unit}`;
    const r = other.get(k) ?? { lineId: p.line_id, unit, qty: 0, kg: 0 };
    r.qty += p.qty;
    r.kg += p.kg ?? 0;
    other.set(k, r);
  }
  return {
    skus,
    forecasts,
    packed,
    other: [...other.values()].sort((a, b) => b.kg - a.kg),
  };
}
