import assert from "node:assert/strict";
import test from "node:test";
import { monthlyOverview, repMonthTable } from "./monthly.mjs";

const day = (d, net) => ({ day: d, net, invoiced: net * 1.2 });

test("tekuća godina: tekući mesec se poredi sa istim brojem dana lani, budući meseci se ne prikazuju", () => {
  const days = [day("2025-01-10", 100), day("2025-03-05", 50), day("2025-03-25", 500), day("2025-12-01", 999), day("2026-01-11", 150), day("2026-03-02", 60)];
  const r = monthlyOverview(days, [], { year: 2026, today: "2026-03-10" });
  assert.deepEqual(r.months.map((m) => m.key), ["2026-01", "2026-02", "2026-03"]);
  assert.equal(r.months[0].change, 50);
  assert.equal(r.months[2].previous, 50);
  assert.equal(r.months[2].partial, true);
  assert.equal(r.total.net, 210);
  assert.equal(r.total.previous, 150);
  assert.equal(r.total.paid, null);
});

test("naplata: meseci pre prvog snimka su prazni, nepun prvi mesec je obeležen", () => {
  const collections = [
    { month: "2026-11", from: "2026-11-10", paid: 300, invoiced: 200, ratio: 150 },
    { month: "2026-12", from: "2026-12-01", paid: 100, invoiced: 200, ratio: 50 },
  ];
  const r = monthlyOverview([day("2026-11-02", 400)], collections, { year: 2026, today: "2026-12-17" });
  assert.equal(r.months[9].paid, null);
  assert.equal(r.months[10].paidFrom, "2026-11-10");
  assert.equal(r.months[10].ratio, 150);
  assert.equal(r.months[11].paidFrom, null);
  assert.equal(r.total.paid, 400);
  assert.equal(r.total.ratio, 100);
  assert.equal(r.months[0].previous, null);
});

test("završena godina ima svih 12 meseci i poredi se sa celom prethodnom", () => {
  const r = monthlyOverview([day("2024-12-31", 10), day("2025-12-31", 20)], [], { year: 2025, today: "2026-03-10" });
  assert.equal(r.months.length, 12);
  assert.equal(r.months[11].change, 100);
  assert.equal(r.months[11].partial, false);
});

test("po komercijalistima: po prometu, „Bez komercijaliste“ poslednji, prazni meseci su nula", () => {
  const rows = [
    { repId: null, rep: "Bez komercijaliste", month: 1, current: 9000, previous: 10 },
    { repId: "a", rep: "Alfa", month: 1, current: 100, previous: 200 },
    { repId: "b", rep: "Beta", month: 2, current: 300, previous: 100 },
    { repId: "c", rep: "Gama", month: 1, current: 0, previous: 0 },
  ];
  const t = repMonthTable(rows, [1, 2]);
  assert.deepEqual(t.map((r) => r.rep), ["Beta", "Alfa", "Bez komercijaliste"]);
  assert.equal(t[1].change, -50);
  assert.deepEqual(t[0].cells.map((c) => c.current), [0, 300]);
  assert.equal(t[0].cells[0].change, null);
});
