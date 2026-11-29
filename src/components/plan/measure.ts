// How Plan adherence writes its figures: in kg (tons) or in cartons. Every
// part reads the measure from MeasureContext, so one switch turns the whole
// page and its PDF (src/lib/plan-unit.ts says how the numbers are made).
import { createContext, useContext } from "react";
import { compact, kgFmt, tons } from "@/components/plan/format";
import type { PlanUnit } from "@/lib/plan-unit";

export interface Measure {
  unit: PlanUnit;
  /** A figure with its unit: "452.3 t" · "298,115 ctn". */
  big: (n: number) => string;
  /** The same figure without its unit, for tables headed by it. */
  num: (n: number) => string;
  /** Unit of `big` / `num`: "t" · "ctn". */
  sym: string;
  /** Exact count: "452,316" kg · "298,115" ctn. */
  exact: (n: number) => string;
  /** Unit of `exact`: "kg" · "ctn". */
  exactSym: string;
  /** A short figure for small calendar cells: "12.3" t · "12.3K" ctn. */
  cell: (n: number) => string;
  /** Charts plot n ÷ 1000; this names that axis: "t" · "thousand ctn". */
  axis: string;
  /** The word in sentences: "kg" · "cartons". */
  word: string;
  /** A figure already in thousands (charts, per-day rates): "12.3 t" · "12.3K ctn". */
  k: (thousands: number) => string;
  /** Unit of `k`: "t" · "K ctn". */
  kSym: string;
}

const ct = (n: number) => Math.round(n).toLocaleString("en-US");

export const KG: Measure = {
  unit: "kg",
  big: (n) => `${tons(n)} t`,
  num: tons,
  sym: "t",
  exact: kgFmt,
  exactSym: "kg",
  cell: tons,
  axis: "t",
  word: "kg",
  k: (v) => `${v.toFixed(1)} t`,
  kSym: "t",
};

export const CARTONS: Measure = {
  unit: "ct",
  big: (n) => `${ct(n)} ctn`,
  num: ct,
  sym: "ctn",
  exact: ct,
  exactSym: "ctn",
  cell: compact,
  axis: "thousand ctn",
  word: "cartons",
  k: (v) => `${v.toFixed(1)}K ctn`,
  kSym: "K ctn",
};

export const measureOf = (u: PlanUnit): Measure => (u === "ct" ? CARTONS : KG);

export const MeasureContext = createContext<Measure>(KG);
export const useMeasure = () => useContext(MeasureContext);
