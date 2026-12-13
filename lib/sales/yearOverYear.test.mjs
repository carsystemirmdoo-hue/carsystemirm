import test from "node:test";
import assert from "node:assert/strict";
import { customerTrends, rebateShare, yearOverYear } from "./yearOverYear.mjs";

const row = (day, rep, customerId, net, listValue = net) => ({ day, rep, customerId, net, gross: Math.max(0, net), listValue });

const rows = [
  row("2025-01-10", "Milan", "k1", 1000, 1250),
  row("2025-03-31", "Milan", "k2", 500, 500),
  row("2025-11-15", "Aleksandar", "k3", 200),
  row("2025-12-20", "Aleksandar", "k3", 300), // posle preseka — samo u celoj godini
  row("2026-01-05", "Milan", "k1", 1500, 2000),
  row("2026-11-10", "Aleksandar", "k4", 100),
  row("2026-11-20", "Aleksandar", "k4", 50), // posle preseka 15.11.
];

test("do danas = isti kalendarski presek u svakoj godini", () => {
  const r = yearOverYear(rows, { cutoff: "2026-11-15" });
  const y25 = r.byYear.find((y) => y.year === 2025);
  const y26 = r.byYear.find((y) => y.year === 2026);
  assert.equal(y25.ytd.net, 1700);
  assert.equal(y25.full.net, 2000);
  assert.equal(y26.ytd.net, 1600);
  assert.equal(y26.full.net, 1600, "posle preseka se ne broji ni u tekućoj godini");
  assert.equal(y26.ytdChange, -5.9);
  assert.equal(y26.fullChange, null, "nezavršena godina se ne poredi sa celom prošlom");
  assert.equal(y25.ytdChange, null, "nema 2024 — nema osnove");
});

test("tekući mesec se poredi sa istim brojem dana lani", () => {
  const r = yearOverYear(rows, { cutoff: "2026-11-15" });
  assert.deepEqual(r.monthToDate, { month: 11, current: 100, previous: 200, change: -50 });
  const nov = r.months[10];
  assert.equal(nov.partial, true);
  assert.equal(nov.change, -50);
  assert.equal(r.months[11].future, true);
  assert.equal(r.months[11].change, null);
  assert.deepEqual(r.months[0].values, [1000, 1500]);
  assert.equal(r.months[0].change, 50);
});

test("komercijalisti: rast, rabat i izgubljeni kupci", () => {
  const r = yearOverYear(rows, { cutoff: "2026-11-15" });
  const milan = r.reps.find((x) => x.rep === "Milan");
  assert.equal(milan.ytd.net, 1500);
  assert.equal(milan.prevYtd.net, 1500);
  assert.equal(milan.change, 0);
  assert.equal(milan.lostCustomers, 1, "k2 je kupio lani, ove godine nije");
  assert.equal(milan.ytd.rebate, 25);
  assert.equal(r.reps[0].rep, "Milan", "ređanje po prodaji ove godine");
  assert.deepEqual(r.customers, { current: 2, previous: 3, lost: 2, gained: 1 });
});

test("godine bez prometa između postoje kao nula, prazan ulaz ne puca", () => {
  const r = yearOverYear([row("2023-02-01", "X", "a", 10)], { cutoff: "2025-06-01" });
  assert.deepEqual(r.years, [2023, 2024, 2025]);
  assert.equal(r.byYear[1].ytd.net, 0);
  assert.equal(r.byYear[1].ytdChange, -100);
  assert.equal(r.byYear[2].ytdChange, null);
  const e = yearOverYear([], { cutoff: "2026-12-01" });
  assert.deepEqual(e.years, [2026]);
  assert.equal(e.byYear[0].ytd.net, 0);
});

test("rebateShare bez VP vrednosti je null", () => {
  assert.equal(rebateShare({ gross: 0, listValue: 0 }), null);
  assert.equal(rebateShare({ gross: 75, listValue: 100 }), 25);
});

test("kupci u padu: isti presek, ređanje po iznosu pada, prestali", () => {
  const rows = [
    { ...row("2025-02-01", "Milan", "a", 1000), customerName: "A" },
    { ...row("2026-02-01", "Milan", "a", 400), customerName: "A" },
    { ...row("2025-03-01", "Milan", "b", 300), customerName: "B" },
    { ...row("2025-04-01", "Milan", "c", 200), customerName: "C" },
    { ...row("2026-04-01", "Aleksandar", "c", 250), customerName: "C" }, // raste; poslednji komercijalista
    { ...row("2025-12-01", "Milan", "d", 900), customerName: "D" }, // posle preseka — ne broji se lani
    { ...row("2026-06-01", "Milan", "e", 50), customerName: "E" }, // nov kupac
  ];
  const t = customerTrends(rows, { cutoff: "2026-11-15" });
  assert.deepEqual(t.declining.map((c) => [c.name, c.diff, c.stopped]), [["A", -600, false], ["B", -300, true]]);
  assert.equal(t.decliningCount, 2);
  assert.equal(t.stoppedCount, 1);
  assert.equal(t.decliningSum, -900);
  assert.equal(t.growingCount, 2);
  assert.equal(t.declining[0].change, -60);
  const all = customerTrends(rows, { cutoff: "2026-11-15", top: 99 });
  assert.equal(all.declining.find((c) => c.name === "D"), undefined, "lani posle preseka nije osnova");
  const c = customerTrends(rows, { cutoff: "2026-11-15" }).top10.find((x) => x.name === "C");
  assert.equal(c.rep, "Aleksandar", "komercijalista sa poslednje fakture");
});

test("koncentracija: udeo prvih 10 i broj kupaca za 80 %", () => {
  const rows = [];
  for (let i = 1; i <= 12; i++) rows.push({ ...row("2026-03-01", "M", `k${i}`, i === 1 ? 1000 : 10), customerName: `K${i}` });
  rows.push({ ...row("2026-03-02", "M", "neg", -50), customerName: "Minus" });
  const t = customerTrends(rows, { cutoff: "2026-11-15" });
  const c = t.concentration.current;
  assert.equal(c.customers, 12, "kupci sa minusom se ne broje");
  assert.equal(c.total, 1110);
  assert.equal(c.top10, 98.2); // (1000 + 9×10) / 1110
  assert.equal(c.for80, 1);
  assert.equal(t.top10.length, 10);
  assert.equal(t.top10[0].share, 90.1);
  assert.equal(t.concentration.previous.top10, null, "lani nema prometa — nema udela");
});
