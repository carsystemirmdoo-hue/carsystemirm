import test from "node:test";
import assert from "node:assert/strict";
import { bucketOf, debtAging, debtTrend } from "./debtAging.mjs";

test("bucketOf: valuta danas nije dospela, granice 30/60/90, bez valute posebno", () => {
  const t = "2026-12-01";
  assert.equal(bucketOf("2026-12-01", t), "nedospelo");
  assert.equal(bucketOf("2026-12-20", t), "nedospelo");
  assert.equal(bucketOf("2026-11-30", t), "d1_30");
  assert.equal(bucketOf("2026-11-01", t), "d1_30");
  assert.equal(bucketOf("2026-10-31", t), "d31_60");
  assert.equal(bucketOf("2026-10-02", t), "d31_60");
  assert.equal(bucketOf("2026-10-01", t), "d61_90");
  assert.equal(bucketOf("2026-09-02", t), "d61_90");
  assert.equal(bucketOf("2026-09-01", t), "d90");
  assert.equal(bucketOf(null, t), "bez_valute");
});

const L = (rep, key, dueOn, remaining, customerId = key) => ({ rep, customerKey: key, customerName: key.toUpperCase(), customerId, dueOn, remaining });

test("debtAging: zbir po komercijalisti = ukupno, udeo koji kasni, najveći dužnici", () => {
  const r = debtAging(
    [
      L("Milan", "a", "2026-12-10", 100),
      L("Milan", "a", "2026-08-01", 300),
      L("Milan", "b", "2026-11-20", 50),
      L("Aleksandar", "c", null, 40, null),
      L("Aleksandar", "d", "2026-10-15", 200),
      L("Aleksandar", "d", "2026-10-15", 0), // plaćeno — ne broji se
    ],
    "2026-12-01",
  );
  assert.equal(r.total.total, 690);
  assert.equal(r.total.overdue, 550);
  assert.equal(r.total.overdueShare, 79.7);
  assert.equal(r.total.invoices, 5);
  assert.equal(r.total.customers, 4);
  assert.deepEqual(r.byRep.map((x) => [x.rep, x.total, x.overdue]), [["Milan", 450, 350], ["Aleksandar", 240, 200]]);
  assert.equal(r.byRep.reduce((s, x) => s + x.total, 0), r.total.total);
  assert.deepEqual(r.topOverdue.map((c) => [c.name, c.overdue, c.maxDays]), [["A", 300, 122], ["D", 200, 47], ["B", 50, 11]]);
  assert.equal(r.byRep[1].buckets.bez_valute, 40);
});

test("debtTrend: poslednji snimak do dana, dospelo na taj dan", () => {
  const snaps = [
    { day: "2026-11-10", lines: [{ dueOn: "2026-11-15", remaining: 100 }, { dueOn: "2026-11-01", remaining: 50 }] },
    { day: "2026-11-20", lines: [{ dueOn: "2026-11-15", remaining: 100 }] },
  ];
  assert.deepEqual(debtTrend(snaps, ["2026-11-05", "2026-11-12", "2026-11-17", "2026-11-25"]), [
    { day: "2026-11-12", total: 150, overdue: 50 },
    { day: "2026-11-17", total: 150, overdue: 150 },
    { day: "2026-11-25", total: 100, overdue: 100 },
  ]);
});
