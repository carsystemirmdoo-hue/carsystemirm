import assert from "node:assert/strict";
import test from "node:test";
import { brandStockValue, groupStockValue, filterIdle, idleByBrand, idleGroups, selectionTotal, isIdle, isNewStock, monthsBefore, parseIdle } from "./idleStock.mjs";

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

test("po grupama: linija sa jednim artiklom ide u „ostalo“ brenda, koje je poslednje", () => {
  const r = (id, brand, group, value) => ({ id, brand, group, value });
  const rows = [r("1", "Carsystem", "CS F19", 100), r("2", "Carsystem", "CS F19", 50), r("3", "Carsystem", "CS GIT", 900),
    r("4", "Carsystem", "CS 2K", 10), r("5", "Carsystem", "CS 2K", null), r("6", "Ostalo", "XY", 5000), r("7", "R-M", "RM PASTA", 20), r("8", "R-M", "RM PASTA", 30)];
  const t = idleGroups(rows);
  assert.deepEqual(t.map((b) => b.brand), ["Carsystem", "R-M", "Ostalo"]);
  assert.deepEqual(t[0].groups.map((g) => [g.label, g.count, g.value, g.withoutPrice]), [["CS F19", 2, 150, 0], ["CS 2K", 2, 10, 1], ["ostalo", 1, 900, 0]]);
  assert.equal(t[0].value, 1060);
  assert.deepEqual(t[2].groups.map((g) => g.label), ["ostalo"]);
  assert.deepEqual(idleGroups(rows, { order: "naziv" })[0].groups.map((g) => g.label), ["CS 2K", "CS F19", "ostalo"]);
  const low = idleGroups(rows, { order: "manje" });
  assert.deepEqual(low.map((b) => b.brand), ["R-M", "Carsystem", "Ostalo"], "najmanja vrednost prva; „Ostalo“ i dalje poslednje");
  assert.deepEqual(low[1].groups.map((g) => g.label), ["CS 2K", "CS F19", "ostalo"]);
});

test("zbir označenog: samo označeni, bez cene se broji odvojeno", () => {
  const rows = [{ id: "a", value: 10.105 }, { id: "b", value: null }, { id: "c", value: 5 }];
  assert.deepEqual(selectionTotal(rows, new Set(["a", "b", "x"])), { count: 2, value: 10.11, withoutPrice: 1 });
  assert.deepEqual(selectionTotal(rows, new Set()), { count: 0, value: 0, withoutPrice: 0 });
});

test("lager grupe: „ostalo“ sabira lager svih svojih linija; brend sabira sve linije", () => {
  const byGroup = { "Carsystem|CS 2K": 1000, "Carsystem|CS GIT": 300, "Carsystem|CS X": 50, "R-M|RM PASTA": 7 };
  assert.equal(groupStockValue("Carsystem", [{ group: "CS GIT" }, { group: "CS X" }, { group: "CS GIT" }], byGroup), 350);
  assert.equal(groupStockValue("Carsystem", [{ group: "NEMA" }], byGroup), 0);
  assert.equal(brandStockValue("Carsystem", byGroup), 1350);
  assert.equal(brandStockValue("R-M", byGroup), 7);
});
