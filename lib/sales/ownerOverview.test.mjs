import assert from "node:assert/strict";
import test from "node:test";
import { addDays, axisTop, biggestDrops, comparedPeriods, goalProgress, parseGoal, sumRange, weekBuckets } from "./ownerOverview.mjs";

test("periodi se ne preklapaju i imaju po 30 dana", () => {
  const p = comparedPeriods("2026-12-30");
  assert.deepEqual(p.current, { from: "2026-12-01", to: "2026-12-30" });
  assert.deepEqual(p.previous, { from: "2026-11-01", to: "2026-11-30" });
});

test("nedelje pokrivaju 84 dana bez rupa, poslednja se završava danas", () => {
  const today = "2027-01-02";
  const days = Array.from({ length: 84 }, (_, i) => ({ day: addDays(today, -i), net: 10, invoiceCount: 1 }));
  const w = weekBuckets(days, today);
  assert.equal(w.length, 12);
  assert.equal(w[11].to, today);
  assert.ok(w.every((b) => b.net === 70 && b.invoiceCount === 7));
  for (let i = 1; i < 12; i++) assert.equal(w[i].from, addDays(w[i - 1].to, 1));
  assert.equal(sumRange(days, { from: w[0].from, to: today }).net, 840);
});

test("cilj: procena, ostatak i ispunjenje", () => {
  assert.deepEqual(goalProgress({ sold: 500, goal: 1000, today: "2026-12-10" }), { percent: 50, projected: 1550, left: 500, daysLeft: 21, reached: false });
  assert.equal(goalProgress({ sold: 100, goal: 1000, today: "2026-12-03" }).projected, null);
  assert.equal(goalProgress({ sold: 999, goal: 1000, today: "2026-12-31" }).percent, 99);
  const done = goalProgress({ sold: 1200, goal: 1000, today: "2027-02-28" });
  assert.equal(done.reached, true);
  assert.equal(done.left, 0);
  assert.equal(done.daysLeft, 0);
});

test("unos cilja", () => {
  assert.equal(parseGoal("4.500.000"), 4500000);
  assert.equal(parseGoal(" 4500000 RSD "), 4500000);
  for (const bad of ["", "0", "-5", "abc", "4,5", "4.50", "1e9"]) assert.equal(parseGoal(bad), null, bad);
});

test("pad po iznosu, i kupac koji nije kupio ništa", () => {
  const r = biggestDrops(
    [{ customerId: "a", label: "A", net: 90 }, { customerId: "b", label: "B", net: 500 }],
    [{ customerId: "a", label: "A", net: 100 }, { customerId: "b", label: "B", net: 400 }, { customerId: "c", label: "C", net: 50 }],
  );
  assert.deepEqual(r.map((x) => [x.label, x.current]), [["C", 0], ["A", 90]]);
});

test("vrh ose je iznad najveće vrednosti", () => {
  for (const v of [1, 99, 1015819, 1341422, 8.5e6]) assert.ok(axisTop(v) >= v);
  assert.equal(axisTop(0), 1);
});
