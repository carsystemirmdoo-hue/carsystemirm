import assert from "node:assert/strict";
import test from "node:test";
import { compareRange, deltaWhole, parseCompareMode } from "./compareRange.mjs";

test("prošla godina: isti datumi godinu ranije, 29. februar → 28. februar", () => {
  assert.deepEqual(compareRange("2026-11-01", "2026-11-30", "godina"), { from: "2025-11-01", to: "2025-11-30" });
  assert.deepEqual(compareRange("2028-02-01", "2028-02-29", "godina"), { from: "2027-02-01", to: "2027-02-28" });
  assert.deepEqual(compareRange("2026-12-02", "2026-12-31", "godina"), { from: "2025-12-02", to: "2025-12-31" });
});

test("prethodni period: ceo mesec ↔ prethodni ceo mesec, i kada su različite dužine", () => {
  assert.deepEqual(compareRange("2026-11-01", "2026-11-30", "period"), { from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(compareRange("2026-03-01", "2026-03-31", "period"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(compareRange("2026-01-01", "2026-01-31", "period"), { from: "2025-12-01", to: "2025-12-31" });
  // Ceo kvartal ↔ prethodni kvartal; cela godina ↔ prethodna godina.
  assert.deepEqual(compareRange("2026-04-01", "2026-06-30", "period"), { from: "2026-01-01", to: "2026-03-31" });
  assert.deepEqual(compareRange("2026-01-01", "2026-12-31", "period"), { from: "2025-01-01", to: "2025-12-31" });
});

test("prethodni period: ostali rasponi — isti broj dana neposredno pre", () => {
  assert.deepEqual(compareRange("2026-12-02", "2026-12-31", "period"), { from: "2026-11-02", to: "2026-12-01" });
  assert.deepEqual(compareRange("2026-12-31", "2026-12-31", "period"), { from: "2026-12-30", to: "2026-12-30" });
});

test("neispravan period nema poređenje", () => {
  assert.equal(compareRange(null, "2026-11-30", "godina"), null);
  assert.equal(compareRange("2026-11-30", "2026-11-01", "period"), null);
  assert.equal(compareRange("2026-13-01", "2026-13-02", "godina"), null);
});

test("način poređenja iz adrese i promena u procentima", () => {
  assert.equal(parseCompareMode("period"), "period");
  assert.equal(parseCompareMode(undefined), "godina");
  assert.equal(parseCompareMode("bilo-šta"), "godina");
  assert.equal(deltaWhole(1538318, 1402110), 10);
  assert.equal(deltaWhole(1499428, 1583900), -5);
  assert.equal(deltaWhole(100, 0), null);
  assert.equal(deltaWhole(100, -50), null);
  assert.equal(deltaWhole(100, undefined), null);
});
