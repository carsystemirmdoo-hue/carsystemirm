import assert from "node:assert/strict";
import { test } from "node:test";
import { sortRows, withVanished } from "./rowOrder.mjs";
import { paidByKey, paidInRanges, paidApplies } from "./analyticsPaid.mjs";

const row = (key, net) => ({ key, label: key, net, quantity: 2, invoiceCount: 1 });

test("artikal koji je stao ulazi sa nulom i prvi je u najvećem padu", () => {
  const now = [row("a", 500), row("b", 100)];
  const before = [row("a", 200), row("b", 300), row("c", 400)];
  const all = withVanished(now, before);
  assert.equal(all.length, 3);
  assert.deepEqual({ net: all[2].net, quantity: all[2].quantity, invoiceCount: all[2].invoiceCount }, { net: 0, quantity: 0, invoiceCount: 0 });
  assert.deepEqual(sortRows(all, before, "pad").map((r) => r.key), ["c", "b", "a"]);
  assert.deepEqual(sortRows(all, before, "rast").map((r) => r.key), ["a", "b", "c"]);
  assert.deepEqual(sortRows(all, before, "promet").map((r) => r.key), ["a", "b", "c"]);
});

test("naplata po delovima: pre početka praćenja nema podatka, deo preko granice broji od prvog dana", () => {
  const events = [
    { day: "2026-11-10", amount: 100, customerId: "k1" },
    { day: "2026-11-20", amount: 50, customerId: null },
    { day: "2026-12-05", amount: 30, customerId: "k2" },
  ];
  const ranges = [
    { from: "2026-10-01", to: "2026-10-31" },
    { from: "2026-11-01", to: "2026-11-30" },
    { from: "2026-12-01", to: "2026-12-31" },
  ];
  assert.deepEqual(paidInRanges(events, ranges, "2026-11-10"), [null, 150, 30]);
  const reps = new Map([["k1", "Ana"], ["k2", "Ana, Bora"]]);
  const r = paidByKey(events, { from: "2026-11-01", to: "2026-12-31" }, (id) => reps.get(id), "Bez dodele");
  assert.equal(r.total, 180);
  assert.deepEqual([...r.byKey], [["Ana", 100], ["Bez dodele", 50], ["Ana, Bora", 30]]);
  const byCustomer = paidByKey(events, { from: "2026-12-01", to: "2026-12-31" }, (id) => id, null);
  assert.deepEqual([...byCustomer.byKey], [["k2", 30]]);
});

test("naplata se ne prikazuje uz filter artikla, brenda ili komercijaliste sa fakture", () => {
  assert.equal(paidApplies({}), true);
  assert.equal(paidApplies({ assignedTo: "x" }), true);
  assert.equal(paidApplies({ brand: "R-M" }), false);
  assert.equal(paidApplies({ articleIds: [] }), false);
  assert.equal(paidApplies({ salespersonId: "s" }), false);
  assert.equal(paidApplies({ assignedTo: "bez" }), false);
});
