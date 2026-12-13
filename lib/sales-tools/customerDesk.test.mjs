import assert from "node:assert/strict";
import test from "node:test";
import { addDays, outcomeLabel, parseCallNote, parseContact, splitEmails, splitPhones, telHref } from "./customerDesk.mjs";

const today = "2026-11-10";

test("beleška: ishod je obavezan, „Drugo“ traži tekst, podsetnik iz dugmeta ili datuma", () => {
  assert.equal(parseCallNote({ outcome: "" }, today).ok, false);
  assert.equal(parseCallNote({ outcome: "drugo", body: " " }, today).ok, false);
  assert.deepEqual(parseCallNote({ outcome: "javice_se", body: " zove u petak ", followUpDays: 3 }, today), {
    ok: true,
    value: { outcome: "javice_se", body: "zove u petak", followUpOn: "2026-11-13" },
  });
  assert.deepEqual(parseCallNote({ outcome: "porucio", followUpDays: 0 }, today), { ok: true, value: { outcome: "porucio", body: null, followUpOn: null } });
  assert.equal(parseCallNote({ outcome: "porucio", followUpOn: "2026-11-01" }, today).ok, false);
  assert.equal(parseCallNote({ outcome: "porucio", followUpOn: "2026-12-01" }, today).ok, true);
  assert.equal(outcomeLabel("nije_dostupan"), "Nije se javio");
});

test("datumi preko kraja meseca i godine", () => {
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2026-02-27", 2), "2026-03-01");
});

test("telefon: tel: veza samo za stvaran broj; više brojeva iz kartice", () => {
  assert.equal(telHref("063/123-4567"), "tel:+381631234567");
  assert.equal(telHref("022 558 501"), "tel:+38122558501");
  assert.equal(telHref("+381 63 123 4567"), "tel:+381631234567");
  assert.equal(telHref("00381631234567"), "tel:+381631234567");
  assert.equal(telHref("nema"), null);
  assert.deepEqual(splitPhones("011/123-456; 063 123 456"), ["011/123-456", "063 123 456"]);
});

test("kontakt: proverava telefon i e-poštu, prazno je null", () => {
  assert.deepEqual(parseContact({ contactName: " Mika ", phone: "063 111 222" }), {
    ok: true,
    value: { contactName: "Mika", phone: "063 111 222", phoneAlt: null, email: null, note: null },
  });
  assert.equal(parseContact({ phone: "abc" }).ok, false);
  assert.equal(parseContact({ email: "mika@" }).ok, false);
});

test("do 3 telefona i 3 e-adrese staju u postojeće kolone i čitaju se nazad", () => {
  const r = parseContact({ phones: ["063 111 222", " ", "022 123 456", "064 9 8 7"], emails: ["a@x.rs", "", "b@y.rs", "c@z.com"] });
  assert.deepEqual(r, {
    ok: true,
    value: { contactName: null, phone: "063 111 222", phoneAlt: "022 123 456; 064 9 8 7", email: "a@x.rs, b@y.rs, c@z.com", note: null },
  });
  if (!r.ok) return;
  assert.deepEqual(splitPhones(r.value.phoneAlt), ["022 123 456", "064 9 8 7"]);
  assert.deepEqual(splitEmails(r.value.email), ["a@x.rs", "b@y.rs", "c@z.com"]);
  assert.equal(parseContact({ phones: ["063 1111", "063 2222", "063 3333", "063 4444"] }).ok, false);
  assert.equal(parseContact({ emails: ["a@x.rs", "b@y.rs", "c@z.rs", "d@w.rs"] }).ok, false);
  assert.deepEqual(parseContact({ emails: ["a@x.rs", "loše"] }), { ok: false, error: "2. e-adresa nije ispravna." });
  assert.deepEqual(parseContact({ phones: ["063 111 222", "063 1; 064 2"] }), { ok: false, error: "2. telefon nije ispravan." });
  assert.deepEqual(splitEmails("A@x.rs; a@x.rs  b@y.rs,nije"), ["A@x.rs", "b@y.rs"]);
});
