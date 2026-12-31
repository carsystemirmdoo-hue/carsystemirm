import assert from "node:assert/strict";
import test from "node:test";
import { customerMonthReport, customerMonthTable, customerPeriod, monthKeys } from "./customerMonths.mjs";

test("period: cela godina do danas, mesec, od–do; poređenje isti dani prošle godine", () => {
  const g = customerPeriod({ year: 2026, today: "2026-12-31" });
  assert.deepEqual([g.from, g.to, g.previous.from, g.previous.to, g.kind], ["2026-01-01", "2026-12-31", "2025-01-01", "2025-12-31", "godina"]);
  const t = customerPeriod({ year: 2027, today: "2027-01-15" });
  assert.deepEqual([t.from, t.to, t.previous.to], ["2027-01-01", "2027-01-15", "2026-01-15"], "tekuća godina do danas");
  const m = customerPeriod({ year: 2026, today: "2026-12-31", month: "2" });
  assert.deepEqual([m.from, m.to, m.previous.from, m.previous.to, m.month], ["2026-02-01", "2026-02-28", "2025-02-01", "2025-02-28", 2]);
  const r = customerPeriod({ year: 2026, today: "2026-12-31", od: "2026-03-10", do: "2026-04-20" });
  assert.deepEqual([r.from, r.to, r.kind, r.label], ["2026-03-10", "2026-04-20", "raspon", "10.3.2026. – 20.4.2026."]);
  assert.equal(customerPeriod({ year: 2026, today: "2026-12-31", od: "2026-05-01", do: "2026-04-01" }).kind, "godina", "obrnut raspon se ne prihvata");
  assert.equal(customerPeriod({ year: 2026, today: "2026-12-31", month: "13" }).kind, "godina");
});

test("meseci perioda, i preko granice godine", () => {
  assert.deepEqual(monthKeys("2026-11-15", "2027-02-01"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(monthKeys("2026-03-01", "2026-03-31"), ["2026-03"]);
});

test("tabela kupaca: zbir po mesecima, prošla godina, promena, ređanje i izvoz", () => {
  const keys = ["2026-01", "2026-02"];
  const table = customerMonthTable(
    [
      { customerId: "a", name: "Alfa", month: "2026-01", current: 100.4, previous: 0 },
      { customerId: "a", name: "Alfa", month: "2026-02", current: 50, previous: 0 },
      { customerId: "a", name: "Alfa", month: null, current: 0, previous: 200 },
      { customerId: "b", name: "Beta", month: "2026-02", current: 300, previous: 0 },
      { customerId: "c", name: "Cica", month: null, current: 0, previous: 80 },
      { customerId: "d", name: "Nula", month: "2026-01", current: 0, previous: 0 },
    ],
    keys,
  );
  assert.deepEqual(table.customers.map((c) => [c.name, c.total, c.previous, c.change]), [
    ["Beta", 300, 0, null],
    ["Alfa", 150.4, 200, -24.8],
    ["Cica", 0, 80, -100],
  ]);
  assert.deepEqual(table.customers[1].cells, [100.4, 50]);
  assert.deepEqual([table.totals.total, table.totals.previous, table.totals.cells], [450.4, 280, [100.4, 350]]);
  const rep = customerMonthReport(table, keys, { label: "1.1.2026. – 28.2.2026.", previousLabel: "1.1.2025. – 28.2.2025." });
  assert.deepEqual(rep.columns, ["Kupac", "Ukupno 1.1.2026. – 28.2.2026.", "Prošle godine 1.1.2025. – 28.2.2025.", "Promena %", "jan 2026", "feb 2026"]);
  assert.deepEqual(rep.rows[1], ["Alfa", 150, 200, -24.8, 100, 50]);
  assert.deepEqual(rep.rows.at(-1), ["UKUPNO", 450, 280, 60.9, 100, 350]);
  assert.equal(customerMonthReport(table, ["2026-01"], { label: "x", previousLabel: "y" }).columns.length, 4, "jedan mesec — bez kolona po mesecima");
});
