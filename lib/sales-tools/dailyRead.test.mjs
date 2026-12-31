import test from "node:test";
import assert from "node:assert/strict";
import { dailyReadDue } from "./dailyRead.mjs";

const due = (now, checkedAt) => dailyReadDue({ now: new Date(now), checkedAt });

test("jednom dnevno, posle 13 h po Beogradu", () => {
  assert.equal(due("2026-12-30T12:02:00+01:00", "2026-12-29T14:00:00+01:00"), false, "pre 13 h se čeka");
  assert.equal(due("2026-12-30T13:02:00+01:00", "2026-12-29T14:00:00+01:00"), true);
  assert.equal(due("2026-12-30T13:02:00+01:00", "2026-12-30T09:10:00+01:00"), true, "jutarnje otvaranje nije dovoljno");
  assert.equal(due("2026-12-30T14:02:00+01:00", "2026-12-30T13:02:00+01:00"), false, "već pročitano");
  assert.equal(due("2026-07-15T11:30:00Z", null), true, "leti je to 13:30");
});

test("vikend i praznik se preskaču", () => {
  assert.equal(due("2027-01-09T14:00:00+01:00", null), false);
  assert.equal(due("2027-01-07T14:00:00+01:00", null), false);
});
