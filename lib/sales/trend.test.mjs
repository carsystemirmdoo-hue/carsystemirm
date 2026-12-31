import assert from "node:assert/strict";
import test from "node:test";
import { earlierRanges, fillRanges, trendRanges, trendUnit } from "./trend.mjs";

const day = (d, net) => ({ day: d, net, invoiceCount: 1 });

test("jedinica prati dužinu perioda", () => {
  assert.equal(trendUnit("2026-12-02", "2026-12-31"), "dan");
  assert.equal(trendUnit("2026-10-03", "2026-12-31"), "nedelja");
  assert.equal(trendUnit("2026-01-01", "2026-12-31"), "mesec");
});

test("delovi pokrivaju ceo period bez rupa i preklapanja", () => {
  for (const [from, to] of [["2026-12-02", "2026-12-31"], ["2026-10-03", "2026-12-31"], ["2025-11-15", "2026-12-31"], ["2026-12-31", "2026-12-31"]]) {
    const r = trendRanges(from, to, trendUnit(from, to));
    assert.equal(r[0].from, from);
    assert.equal(r.at(-1).to, to);
    for (let i = 1; i < r.length; i += 1) assert.equal(Date.parse(r[i].from) - Date.parse(r[i - 1].to), 86_400_000);
  }
  assert.deepEqual(trendRanges("2026-12-31", "2026-12-01", "dan"), []);
});

test("poslednja nedelja je puna, prva može biti kraća", () => {
  const r = trendRanges("2026-12-01", "2026-12-16", "nedelja");
  assert.deepEqual(r, [{ from: "2026-12-01", to: "2026-12-02" }, { from: "2026-12-03", to: "2026-12-09" }, { from: "2026-12-10", to: "2026-12-16" }]);
});

test("zbir delova je zbir perioda", () => {
  const days = [day("2026-10-05", 10), day("2026-11-20", 20.5), day("2026-12-31", 3)];
  const sum = fillRanges(days, trendRanges("2026-10-03", "2026-12-31", "nedelja")).reduce((s, b) => s + b.net, 0);
  assert.equal(sum, 33.5);
});

test("raniji period: pomeren za isti broj dana, ili ništa ako podaci počinju kasnije", () => {
  const ranges = trendRanges("2026-12-02", "2026-12-31", "dan");
  const before = earlierRanges([day("2026-11-02", 7), day("2026-12-02", 9)], ranges, 30);
  assert.equal(before[0].from, "2026-11-02");
  assert.equal(before[0].net, 7);
  assert.equal(earlierRanges([day("2026-11-20", 7)], ranges, 30), null);
});
