import assert from "node:assert/strict";
import test from "node:test";
import { filterIdle, idleByBrand, isIdle, isNewStock, monthsBefore, parseIdle } from "./idleStock.mjs";

test("mesec unazad poštuje kraće mesece i prelaz godine", () => {
  assert.equal(monthsBefore("2026-12-17", 6), "2026-06-17");
  assert.equal(monthsBefore("2026-03-31", 1), "2026-02-28");
  assert.equal(monthsBefore("2026-01-15", 3), "2025-10-15");
  assert.equal(monthsBefore("2026-12-17", 24), "2024-12-17");
});

test("bez prodaje N meseci: na sam dan granice još nije, dan ranije jeste; nikad prodato ulazi svuda", () => {
  assert.equal(isIdle("2026-06-17", "6", "2026-12-17"), false);
  assert.equal(isIdle("2026-06-16", "6", "2026-12-17"), true);
  assert.equal(isIdle(null, "12", "2026-12-17"), true);
  assert.equal(isIdle(null, "nikad", "2026-12-17"), true);
  assert.equal(isIdle("2021-01-01", "nikad", "2026-12-17"), false);
  assert.equal(parseIdle("12"), "12");
  assert.equal(parseIdle("7; DROP"), "6");
});

test("nova roba: samo nikad prodata i prvi put viđena posle početka istorije", () => {
  const base = { lastSaleOn: null, firstSeenOn: "2026-12-01", historySince: "2026-11-13", today: "2026-12-17" };
  assert.equal(isNewStock(base), true);
  assert.equal(isNewStock({ ...base, firstSeenOn: "2026-11-13" }), false);
  assert.equal(isNewStock({ ...base, lastSaleOn: "2026-12-05" }), false);
  assert.equal(isNewStock({ ...base, today: "2027-04-01" }), false);
  assert.equal(isNewStock({ ...base, firstSeenOn: null }), false);
});

test("filter i zbir po brendu", () => {
  const row = (brand, lastSaleOn, value, extra = {}) => ({ brand, lastSaleOn, value, isNew: false, hay: brand.toLowerCase(), ...extra });
  const rows = [row("Befar", "2025-01-01", 100), row("Befar", "2026-12-01", 900), row("R-M", null, 500), row("Ostalo", null, 9999), row("R-M", null, null), row("R-M", null, 50, { isNew: true })];
  const today = "2026-12-17";
  assert.equal(filterIdle(rows, { choice: "6", today }).length, 4);
  assert.equal(filterIdle(rows, { choice: "6", today, includeNew: true }).length, 5);
  assert.equal(filterIdle(rows, { choice: "6", today, brand: "Befar" }).length, 1);
  assert.equal(filterIdle(rows, { choice: "6", today, words: ["bef"] }).length, 1);
  assert.deepEqual(idleByBrand(filterIdle(rows, { choice: "6", today })), [
    { brand: "R-M", count: 2, value: 500, withoutPrice: 1 },
    { brand: "Befar", count: 1, value: 100, withoutPrice: 0 },
    { brand: "Ostalo", count: 1, value: 9999, withoutPrice: 0 },
  ]);
});
