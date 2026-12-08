import test from "node:test";
import assert from "node:assert/strict";
import {
  addressProblems,
  ANNOUNCEABLE,
  belgradeToday,
  bexPib,
  bexTimestamp,
  categoryLabel,
  isIsoDate,
  parseKg,
  parsePackages,
  privateNoteFor,
  validateParcel,
} from "./otpremaRules.mjs";

test("parseKg: zarez i tačka, prazno, besmisleno", () => {
  assert.equal(parseKg("2,5"), 2.5);
  assert.equal(parseKg(" 12 "), 12);
  assert.equal(parseKg("1.234"), 1.23);
  assert.equal(parseKg(""), null);
  assert.ok(Number.isNaN(parseKg("dva")));
});

test("parsePackages: ceo broj 1–99", () => {
  assert.equal(parsePackages("3"), 3);
  assert.equal(parsePackages(""), null);
  for (const bad of ["0", "100", "1,5", "x"]) assert.ok(Number.isNaN(parsePackages(bad)), bad);
});

test("validateParcel: kategorija po težini, poruke za prazno i loše", () => {
  const ok = validateParcel({ weightKg: 4, packages: 2 });
  assert.equal(ok.ok, true);
  assert.equal(typeof ok.category, "number");
  const heavy = validateParcel({ weightKg: 80, packages: 1 });
  assert.equal(heavy.category, 31);
  const empty = validateParcel({ weightKg: null, packages: null });
  assert.equal(empty.ok, false);
  assert.equal(empty.errors.length, 2);
  assert.equal(validateParcel({ weightKg: 0, packages: 1 }).ok, false);
  assert.equal(validateParcel({ weightKg: Number.NaN, packages: 1 }).ok, false);
});

test("categoryLabel ne puca na nepoznatu kategoriju", () => {
  assert.equal(categoryLabel(999), "kategorija 999");
});

test("addressProblems: šta nedostaje", () => {
  assert.deepEqual(addressProblems(null), ["Nema adrese za dostavu."]);
  assert.deepEqual(addressProblems({ recipientName: "A", place: "Inđija", street: "Ulica", phone: "060 123 456" }), []);
  const p = addressProblems({ recipientName: " ", place: "", street: "Ulica", phone: "12" });
  assert.match(p[0], /naziv primaoca, mesto, telefon/);
});

test("bexPib: samo 9 cifara", () => {
  assert.equal(bexPib("123456789"), "123456789");
  assert.equal(bexPib("12345678"), "");
  assert.equal(bexPib(null), "");
});

test("privateNoteFor: bez duplikata, najviše 255 znakova", () => {
  assert.equal(privateNoteFor(["1/26", "1/26", "", "2/26"]), "Otpremnice: 1/26, 2/26");
  assert.equal(privateNoteFor([]), "");
  const long = privateNoteFor(Array.from({ length: 80 }, (_, i) => `${1000 + i}/2026`));
  assert.equal(long.length, 253);
  assert.ok(long.endsWith("…"));
});

test("belgradeToday: dan po beogradskom vremenu", () => {
  assert.equal(belgradeToday(new Date("2026-12-08T23:30:00Z")), "2026-12-09");
  assert.equal(belgradeToday(new Date("2026-07-01T21:59:00Z")), "2026-07-01");
  assert.equal(belgradeToday(new Date("2026-07-01T22:01:00Z")), "2026-07-02");
});

test("isIsoDate odbija nepostojeće datume", () => {
  assert.ok(isIsoDate("2026-12-08"));
  assert.ok(!isIsoDate("2026-02-30"));
  assert.ok(!isIsoDate("08.12.2026"));
});

test("bexTimestamp: zona iz BEX oznake, inače +01:00", () => {
  assert.equal(bexTimestamp("2025-08-07T11:54:50", "GMT+2"), "2025-08-07T11:54:50+02:00");
  assert.equal(bexTimestamp("2025-12-07T11:54", ""), "2025-12-07T11:54+01:00");
  assert.equal(bexTimestamp("loše", "GMT+2"), null);
});

test("najavljuju se samo nacrt i greška", () => {
  assert.deepEqual([...ANNOUNCEABLE].sort(), ["greska", "nacrt"]);
});
