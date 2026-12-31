import test from "node:test";
import assert from "node:assert/strict";
import { paymentDay, previousWorkday } from "./paymentDay.mjs";

test("upis danas = uplata prethodnog radnog dana", () => {
  assert.deepEqual(paymentDay({ seenDay: "2026-12-10", checkedDay: "2026-12-09" }), { paidOn: "2026-12-09", paidFrom: null });
  assert.deepEqual(paymentDay({ seenDay: "2026-12-10", checkedDay: "2026-12-10" }), { paidOn: "2026-12-09", paidFrom: null });
});

test("ponedeljkom petak; vikend i praznici se preskaču", () => {
  assert.deepEqual(paymentDay({ seenDay: "2026-12-14", checkedDay: "2026-12-11" }), { paidOn: "2026-12-11", paidFrom: null });
  assert.equal(previousWorkday("2026-11-12"), "2026-11-10"); // 11. 11. je praznik
  assert.equal(previousWorkday("2027-01-04"), "2026-12-31"); // 1. i 2. januar
});

test("promena viđena vikendom je upisana u petak, pa je uplata od četvrtka", () => {
  assert.equal(paymentDay({ seenDay: "2026-12-12", checkedDay: "2026-12-11" }).paidOn, "2026-12-10");
});

test("sajt nije radio: dan je u rasponu, ne izmišlja se", () => {
  assert.deepEqual(paymentDay({ seenDay: "2026-12-31", checkedDay: "2026-12-18" }), { paidOn: "2026-12-30", paidFrom: "2026-12-18" });
});

test("uplata nije pre datuma fakture", () => {
  assert.deepEqual(paymentDay({ seenDay: "2026-12-31", checkedDay: "2026-12-18", issuedOn: "2026-12-28" }), { paidOn: "2026-12-30", paidFrom: "2026-12-28" });
  assert.deepEqual(paymentDay({ seenDay: "2026-12-31", checkedDay: "2026-12-30", issuedOn: "2026-12-31" }), { paidOn: "2026-12-31", paidFrom: null });
});
