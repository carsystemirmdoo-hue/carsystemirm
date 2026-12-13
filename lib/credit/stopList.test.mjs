import assert from "node:assert/strict";
import { test } from "node:test";
import { buildStopList, buildStopListEmail, STOP_DAYS } from "./stopList.mjs";

const R = (id, extra = {}) => ({ customerId: id, customerName: `Kupac ${id}`, reps: [], debt: 100_000, overdue: 0, maxDaysOverdue: null, limit: 200_000, usage: 0.5, status: "ok", ...extra });

test("kasni više od 60 dana → stop; tačno 60 → pažnja", () => {
  const l = buildStopList([R("a", { maxDaysOverdue: STOP_DAYS + 1, overdue: 50_000 }), R("b", { maxDaysOverdue: STOP_DAYS, overdue: 40_000 })]);
  assert.deepEqual(l.stop.map((r) => r.customerId), ["a"]);
  assert.deepEqual(l.stop[0].reasons, ["kasni 61 dana"]);
  assert.deepEqual(l.watch.map((r) => r.customerId), ["b"]);
});

test("preko limita sam po sebi nije stop (odluka vlasnika) — ide u pažnju; uz kašnjenje > 60 je stop sa oba razloga", () => {
  const l = buildStopList([R("a", { status: "over", usage: 1.42, maxDaysOverdue: 5, overdue: 1_000 }), R("b", { status: "over", usage: 1.1, maxDaysOverdue: 90, overdue: 10 })]);
  assert.deepEqual(l.stop.map((r) => r.customerId), ["b"]);
  assert.deepEqual(l.stop[0].reasons, ["kasni 90 dana", "preko limita (110 %)"]);
  assert.deepEqual(l.watch.map((r) => r.customerId), ["a"]);
  assert.deepEqual(l.watch[0].reasons, ["preko limita (142 %)"]);
});

test("preko limita bez ijedne dospele fakture → pažnja, ne stop (plaća u roku)", () => {
  const l = buildStopList([R("a", { status: "over", usage: 2, overdue: 0, maxDaysOverdue: null })]);
  assert.deepEqual(l.stop, []);
  assert.deepEqual(l.watch[0].reasons, ["preko limita (200 %), ništa nije dospelo"]);
});

test("pažnja: kasni 31–60 ili blizu limita; uredni i bez duga se ne prikazuju", () => {
  const l = buildStopList([
    R("late", { maxDaysOverdue: 31, overdue: 1 }),
    R("near", { status: "near", usage: 0.85 }),
    R("ok30", { maxDaysOverdue: 30, overdue: 1 }),
    R("ok"),
    R("nodebt", { debt: 0, status: "over", maxDaysOverdue: 200 }),
  ]);
  assert.deepEqual(l.stop, []);
  assert.deepEqual(l.watch.map((r) => r.customerId).sort(), ["late", "near"]);
});

test("redosled po dospelom iznosu i zbirovi stop dela", () => {
  const l = buildStopList([R("mali", { maxDaysOverdue: 400, overdue: 10_000, debt: 10_000 }), R("veliki", { maxDaysOverdue: 70, overdue: 600_000, debt: 900_000 })]);
  assert.deepEqual(l.stop.map((r) => r.customerId), ["veliki", "mali"]);
  assert.equal(l.stopDebt, 910_000);
  assert.equal(l.stopOverdue, 610_000);
});

test("mejl: naslov sa brojem, link na portal, HTML bez ubacivanja", () => {
  const l = buildStopList([R("x", { customerName: "A <b>&</b> B", reps: ["Milan"], maxDaysOverdue: 75, overdue: 1234.4 })]);
  const m = buildStopListEmail({ list: l, today: "2026-12-02", baseUrl: "https://carsystemirm.com/", checkedAt: "2026-12-02T06:01:00.000Z" });
  assert.equal(m.subject, "Stop lista 02.12.2026. — 1 kupac bez isporuke");
  assert.match(m.text, /A <b>&<\/b> B \(Milan\) — duguje 100\.000, dospelo 1\.234 RSD; kasni 75 dana/);
  assert.match(m.html, /A &lt;b&gt;&amp;&lt;\/b&gt; B/);
  assert.ok(!m.html.includes("<b>&</b>"));
  assert.match(m.html, /https:\/\/carsystemirm\.com\/portal\/dugovanja\/stop-lista/);
  const empty = buildStopListEmail({ list: buildStopList([]), today: "2026-12-02", baseUrl: "https://x.rs", checkedAt: null });
  assert.equal(empty.subject, "Stop lista 02.12.2026. — nema kupaca za zaustavljanje");
  assert.match(empty.text, /Tabela dugovanja još nije učitana/);
});
