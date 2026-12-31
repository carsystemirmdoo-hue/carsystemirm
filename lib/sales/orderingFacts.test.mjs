import assert from "node:assert/strict";
import test from "node:test";
import { averageWindow, orderingFact } from "./orderingFacts.mjs";

test("prozor proseka je poslednjih 6 meseci", () => {
  assert.deepEqual(averageWindow("2026-12-31"), { from: "2026-07-01", to: "2026-12-31" });
  assert.deepEqual(averageWindow("2026-03-15"), { from: "2025-09-16", to: "2026-03-15" });
});

test("prosek, meseci zalihe i nepoznato", () => {
  assert.deepEqual(orderingFact(30, 60), { stock: 30, monthly: 10, cover: 3 });
  assert.deepEqual(orderingFact(null, 60), { stock: null, monthly: 10, cover: null }, "lager nepoznat");
  assert.deepEqual(orderingFact(5, 0), { stock: 5, monthly: null, cover: null }, "bez prodaje nema pokrivenosti");
  assert.deepEqual(orderingFact(-2, 12), { stock: -2, monthly: 2, cover: 0 });
});
