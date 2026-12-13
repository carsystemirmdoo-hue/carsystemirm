import test from "node:test";
import assert from "node:assert/strict";
import { buildOwnerMonthlyEmail, reportMonth } from "./ownerMonthlyReport.mjs";

test("izveštava se prethodni kalendarski mesec, i preko granice godine", () => {
  assert.deepEqual(reportMonth("2026-12-01"), { year: 2026, month: 11, from: "2026-11-01", to: "2026-11-30", label: "novembar 2026." });
  assert.equal(reportMonth("2027-01-01").to, "2026-12-31");
  assert.equal(reportMonth("2028-03-01").to, "2028-02-29", "prestupna godina");
});

const input = {
  period: reportMonth("2026-12-01"),
  sales: {
    monthToDate: { current: 6000000, previous: 5000000, change: 20 },
    byYear: [
      { year: 2025, ytd: { net: 60000000, customers: 200 }, ytdChange: null },
      { year: 2026, ytd: { net: 63000000, customers: 210 }, ytdChange: 5 },
    ],
    reps: [{ rep: "Milan", ytd: { net: 30000000 }, prevYtd: { net: 28000000 }, change: 7.1, lostCustomers: 4 }],
    customers: { current: 210, previous: 200, lost: 12, gained: 22 },
  },
  trends: {
    declining: [{ name: "Auto <Servis> & Co", rep: "Milan", previous: 900000, current: 0, diff: -900000, stopped: true }],
    decliningCount: 1,
    decliningSum: -900000,
    stoppedCount: 1,
    concentration: { current: { top10: 41.2, for80: 55, customers: 210 }, previous: { top10: 39.9 } },
  },
  collections: null,
  debt: null,
  baseUrl: "https://primer.test/",
  invoicesThrough: "2026-11-30",
};

test("mejl: naslov sa promenom, imena kupaca se izbegavaju u HTML-u, bez naplate kad je nema", () => {
  const m = buildOwnerMonthlyEmail(input);
  assert.match(m.subject, /novembar 2026\. prodaja 6\.000\.000 RSD \(\+20 %/);
  assert.ok(m.html.includes("Auto &lt;Servis&gt; &amp; Co"));
  assert.ok(!m.html.includes("<Servis>"));
  assert.ok(!m.text.includes("NAPLATA"), "bez snimaka tabele nema odeljka naplate");
  assert.ok(m.text.includes("https://primer.test/portal/analitika/godine"));
  assert.ok(m.text.includes("1.1.–30.11.2026."));
});

test("mejl: naplata i dug kad postoje", () => {
  const m = buildOwnerMonthlyEmail({
    ...input,
    collections: { from: "2026-11-10", to: "2026-11-30", paid: 5000000, invoiced: 2500000, ratio: 200, payments: 150, byRep: [{ rep: "Milan", paid: 2000000, invoiced: 1000000, ratio: 200 }] },
    debt: { today: "2026-12-01", total: { total: 9800000, overdue: 5400000, overdueShare: 55.1, buckets: { d61_90: 1000000, d90: 3100000 } } },
  });
  assert.ok(m.text.includes("NAPLATA 10.11.2026.–30.11.2026."));
  assert.ok(m.text.includes("preko 60 dana 4.100.000 RSD"));
  assert.ok(m.html.includes("3.100.000 RSD"));
});

test("mejl ističe kad fakture za mesec nisu uvezene do kraja", () => {
  const ok = buildOwnerMonthlyEmail(input);
  assert.ok(!ok.subject.includes("nepotpuno"));
  assert.ok(!ok.text.includes("PAŽNJA"));
  const m = buildOwnerMonthlyEmail({ ...input, invoicesThrough: "2026-11-27" });
  assert.match(m.subject, /— nepotpuno$/);
  assert.ok(m.text.includes("PAŽNJA: fakture su uvezene samo do 27.11.2026."));
  assert.ok(m.html.includes("samo do 27.11.2026."));
});
