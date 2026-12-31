import test from "node:test";
import assert from "node:assert/strict";
import { collectionsByMonth, collectionsSummary, paymentEvents, paymentsByCustomerFromEvents } from "./collections.mjs";

const L = (key, inv, remaining, rep = "Milan") => ({ customerId: key, customerKey: key, customerName: key.toUpperCase(), sourceLabel: rep, invoiceNumber: inv, issuedOn: "2026-10-01", amount: 1000, remaining });
const S = (day, lines, labels = ["Milan", "Aleksandar"]) => ({ id: day, day, createdAt: `${day}T08:00:00Z`, lines, labels });

test("pad = uplata radnog dana pre upisa (praznik i vikend se preskaču); delimična pa cela", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 1000), L("k2", "B", 300)]),
    S("2026-11-12", [L("k1", "A", 400), L("k2", "B", 300)]),
    S("2026-11-15", [L("k2", "B", 300)]),
  ]);
  assert.deepEqual(ev.map((e) => [e.day, e.customerKey, e.amount, e.full]), [["2026-11-10", "k1", 600, false], ["2026-11-12", "k1", 400, true]]);
});

test("faktura koja nestane pa se vrati ne broji se dvaput", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 100)]),
    S("2026-11-11", []),
    S("2026-11-12", [L("k1", "A", 100)]),
    S("2026-11-13", []),
  ]);
  assert.equal(ev.reduce((s, e) => s + e.amount, 0), 100);
  assert.deepEqual(ev.filter((e) => e.amount > 0).map((e) => e.seenDay), ["2026-11-13"]);
});

test("nova faktura plaćena između snimaka perioda se broji; nova faktura nije uplata", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 100)]),
    S("2026-11-12", [L("k1", "A", 100), L("k1", "N", 250)]),
    S("2026-11-14", [L("k1", "A", 100)]),
  ]);
  assert.deepEqual(ev.map((e) => [e.invoiceNumber, e.amount]), [["N", 250]]);
});

test("nepročitana tabela komercijaliste nije uplata", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 100), L("k2", "B", 50, "Aleksandar")]),
    S("2026-11-11", [L("k2", "B", 50, "Aleksandar")], ["Aleksandar"]),
    S("2026-11-12", [L("k1", "A", 100), L("k2", "B", 50, "Aleksandar")]),
  ]);
  assert.equal(ev.length, 0);
});

test("zbir perioda: naplaćeno naspram fakturisanog, po komercijalisti", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 1000), L("k2", "B", 300, "Aleksandar")]),
    S("2026-11-20", [L("k2", "B", 100, "Aleksandar")]),
    S("2026-12-02", []),
  ]);
  const invoiced = [
    { day: "2026-11-15", rep: "Milan", amount: 2000 },
    { day: "2026-11-16", rep: "Aleksandar", amount: 400 },
    { day: "2026-12-01", rep: "Milan", amount: 999 },
  ];
  const s = collectionsSummary(ev, invoiced, { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(s.paid, 1200);
  assert.equal(s.invoiced, 2400);
  assert.equal(s.ratio, 50);
  assert.deepEqual(s.byRep.map((r) => [r.rep, r.paid, r.invoiced, r.ratio]), [["Milan", 1000, 2000, 50], ["Aleksandar", 200, 400, 50]]);
  assert.deepEqual(s.byDay, [{ day: "2026-11-19", from: "2026-11-10", amount: 1200 }]);
  assert.equal(s.topCustomers[0].name, "K1");
  const m = collectionsByMonth(ev, invoiced, "2026-11-10", "2026-12-05");
  assert.deepEqual(m.map((x) => [x.month, x.from, x.paid, x.invoiced]), [["2026-11", "2026-11-10", 1200, 2400], ["2026-12", "2026-12-01", 100, 999]]);
});

test("Plaćanja od početka: po kupcu, svaka uplata sa danom, najnovije prvo; nepovezani se preskaču", () => {
  const ev = paymentEvents([
    S("2026-11-10", [L("k1", "A", 1000), { ...L("n:x", "X", 70), customerId: null }]),
    S("2026-11-12", [L("k1", "A", 400), L("k1", "N", 250)]),
    S("2026-12-03", []),
  ]);
  const by = paymentsByCustomerFromEvents(ev);
  assert.deepEqual([...by.keys()], ["k1"]);
  const k1 = by.get("k1");
  assert.equal(k1.paidTotal, 1250);
  assert.deepEqual(
    k1.invoices.map((i) => [i.paidOn, i.paidFrom, i.invoiceNumber, i.before, i.paid, i.after, i.full]),
    [["2026-12-02", "2026-11-12", "A", 400, 400, 0, true], ["2026-12-02", "2026-11-12", "N", 250, 250, 0, true], ["2026-11-10", null, "A", 1000, 600, 400, false]],
  );
  assert.equal(k1.invoices[2].issuedOn, "2026-10-01");
});

test("prekid rada sajta: raspon dana, a provera bez promene ga skraćuje", () => {
  const snaps = (checkedDay) => [
    { ...S("2026-12-15", [L("k1", "A", 100)]), checkedDay },
    S("2026-12-31", []),
  ];
  assert.deepEqual(paymentEvents(snaps("2026-12-18")).map((e) => [e.from, e.day, e.seenDay]), [["2026-12-18", "2026-12-30", "2026-12-31"]]);
  assert.deepEqual(paymentEvents(snaps("2026-12-30")).map((e) => [e.from, e.day]), [[null, "2026-12-30"]]);
});

test("nepročitana tabela: raspon kreće od poslednje provere TE tabele", () => {
  const ev = paymentEvents([
    S("2026-12-07", [L("k1", "A", 100)]),
    S("2026-12-08", [], ["Aleksandar"]),
    S("2026-12-10", []),
  ]);
  assert.deepEqual(ev.map((e) => [e.from, e.day]), [["2026-12-07", "2026-12-09"]]);
});
