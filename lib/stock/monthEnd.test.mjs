import assert from "node:assert/strict";
import test from "node:test";
import { compareMonthEnd, monthEndOf, previousMonth, sameMonthLastYear } from "./monthEnd.mjs";

test("kraj meseca, isti mesec prošle godine i prethodni mesec", () => {
  assert.equal(monthEndOf("2026-02-10"), "2026-02-28");
  assert.equal(monthEndOf("2024-02-01"), "2024-02-29");
  assert.equal(sameMonthLastYear("2025-02-28"), "2024-02-29");
  assert.equal(sameMonthLastYear("2026-12-31"), "2025-12-31");
  assert.equal(previousMonth("2026-01-31"), "2025-12-31");
  assert.equal(previousMonth("2026-03-31"), "2026-02-28");
});

test("vrednost po grupi: količina × VP cena tog meseca; bez cene se broji, ne sabira", () => {
  const brand = (l) => ({ key: l.name.split(" ")[0], label: l.name.split(" ")[0] });
  const now = [
    { codeKey: "1", name: "CS GIT", quantity: 10, vpPrice: 100 },
    { codeKey: "2", name: "CS TRAKA", quantity: -2, vpPrice: 50 },
    { codeKey: "3", name: "CF DISK", quantity: 5, vpPrice: null },
    { codeKey: "4", name: "CF ROLNA", quantity: 0, vpPrice: 300 },
  ];
  const before = [
    { codeKey: "1", name: "CS GIT", quantity: 20, vpPrice: 90 },
    { codeKey: "5", name: "RM LAK", quantity: 1, vpPrice: 1000 },
  ];
  const { groups, total } = compareMonthEnd(now, before, brand);
  assert.deepEqual(
    groups.map((g) => [g.key, g.value, g.previous, g.inStock, g.previousInStock, g.unpriced]),
    [["CS", 900, 1800, 1, 1, 0], ["RM", 0, 1000, 0, 1, 0], ["CF", 0, 0, 1, 0, 1]],
  );
  assert.deepEqual(total, { value: 900, previous: 2800, inStock: 2, previousInStock: 2, unpriced: 1, lines: 4 });
});

test("bez meseca za poređenje: nema prošlih iznosa", () => {
  const { groups, total } = compareMonthEnd([{ codeKey: "1", name: "A", quantity: 1, vpPrice: 10 }], null, () => ({ key: "a", label: "A" }));
  assert.equal(groups[0].previous, null);
  assert.equal(total.previous, null);
});
