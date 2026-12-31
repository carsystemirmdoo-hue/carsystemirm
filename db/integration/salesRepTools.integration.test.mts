import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { cleanupQa, closeTestDatabase, ensureTestCryptoEnv, initTestDatabase, seedAccounts, skipReason, type TestDatabase } from "./harness.mts";

/**
 * Alati komercijaliste (0061, 2026-11-10):
 *  - dugovanja iz tabele: snimak samo kada se sadržaj promeni, povezivanje po PIB-u/nazivu, opseg komercijaliste;
 *  - beleška razgovora se ne menja i ne briše; podsetnik se završava jednom, a nova beleška ga zatvara;
 *  - zahtev u ime kupca: „poslat“, sa pripremio = komercijalista; tuđ kupac se odbija.
 */
const reason = skipReason();
const guard = (t: { skip: (m?: string) => void }) => (reason ? (t.skip(reason), true) : false);

const RUN = randomUUID().slice(0, 6);
const PIB_A = `9${RUN.replace(/[^0-9]/g, "7").padEnd(8, "1").slice(0, 8)}`;
const PIB_B = `8${RUN.replace(/[^0-9]/g, "3").padEnd(8, "2").slice(0, 8)}`;
const CODE = `QAL${RUN}`;
let db: TestDatabase;
const ids: Record<string, string> = {};
let custA = "";
let custB = "";

before(async () => {
  if (reason) return;
  ensureTestCryptoEnv();
  db = await initTestDatabase();
  const acc = await seedAccounts(db, [
    { key: "owner", role: "gazda" },
    { key: "milan", role: "komercijalista" },
  ]);
  for (const [k, v] of Object.entries(acc)) ids[k] = v.id;
  const [a] = await db.sql<{ id: string }[]>`INSERT INTO customers (pib, name) VALUES (${PIB_A}, ${`QA Lakirnica ${RUN} d.o.o.`}) RETURNING id`;
  const [b] = await db.sql<{ id: string }[]>`INSERT INTO customers (pib, name) VALUES (${PIB_B}, ${`QA Drugi ${RUN}`}) RETURNING id`;
  custA = a.id;
  custB = b.id;
  await db.sql`INSERT INTO customer_assignments (customer_id, user_id) VALUES (${custA}, ${ids.milan})`;
  await db.sql`INSERT INTO articles (code, name, unit) VALUES (${CODE}, 'QA KLAR 1L', 'KOM')`;
  await db.sql`UPDATE users SET name = 'Milan QA' WHERE id = ${ids.milan}`;
});

after(async () => {
  if (!reason && db) {
    await db.sql`TRUNCATE receivable_sheet_customers, receivable_customer_links, receivable_lines, receivable_snapshots, customer_call_notes, customer_sales_contacts`;
    await db.sql`TRUNCATE customer_orders CASCADE`;
    await db.sql`DELETE FROM customer_assignments WHERE customer_id IN (${custA}, ${custB})`;
    await db.sql`DELETE FROM customers WHERE id IN (${custA}, ${custB})`;
    await db.sql`DELETE FROM articles WHERE code = ${CODE}`;
    await cleanupQa(db);
  }
  await closeTestDatabase();
});

const user = async (k: string) => (await (await import("@/lib/authz/user-repository")).loadPortalUser(ids[k]))!;

function csv(rows: string[][]) {
  return new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n"));
}

test("dugovanja: snimak po promeni sadržaja, povezivanje po PIB-u i nazivu, opseg komercijaliste", async (t) => {
  if (guard(t)) return;
  const svc = await import("@/lib/sales-tools/receivables-service");
  const owner = await user("owner");
  const file = csv([
    ["Kupac", "PIB", "Broj fakture", "Datum", "Valuta", "Iznos", "Uplaćeno"],
    [`QA Lakirnica ${RUN} d.o.o.`, PIB_A, "F-1", "01.09.2026", "01.10.2026", "100.000,00", "40.000,00"],
    ["", "", "F-2", "15.10.2026", "14.12.2026", "20.000,00", ""],
    [`QA DRUGI ${RUN}`, "", "F-3", "01.10.2026", "31.10.2026", "5.000,00", ""],
    ["Nepoznat kupac", "", "F-4", "01.10.2026", "31.10.2026", "1.000,00", ""],
    ["Plaćen kupac", "", "F-5", "01.10.2026", "31.10.2026", "1.000,00", "1.000,00"],
  ]);
  const first = await svc.importReceivablesFile(owner, "proba.csv", file);
  assert.equal(first.changed, true);
  assert.equal(first.lines, 4);
  const again = await svc.importReceivablesFile(owner, "proba.csv", file);
  assert.equal(again.changed, false, "isti sadržaj ne pravi nov snimak");
  const [{ n }] = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM receivable_snapshots`;
  assert.equal(n, 1);

  const all = await svc.debtsByCustomer(owner, "2026-11-10");
  const a = all.find((d) => d.customerId === custA)!;
  assert.equal(a.total, 80000);
  assert.equal(a.overdueTotal, 60000);
  assert.equal(a.maxDaysOverdue, 40);
  assert.ok(all.some((d) => d.customerId === custB), "naziv bez „d.o.o.“ i velika slova se povezuju");
  const unmatched = await svc.unmatchedDebtLines();
  assert.deepEqual(unmatched.map((u) => u.label), ["Nepoznat kupac", "Plaćen kupac"], "prvo sa dugom, pa i kupci bez duga iz spiska");

  // Ručna veza: „Nepoznat kupac“ → kupac B; važi odmah, bez novog čitanja.
  await svc.linkSheetLabel(owner, { key: unmatched[0].key, customerId: custB });
  const b = (await svc.debtsByCustomer(owner, "2026-11-10")).find((d) => d.customerId === custB)!;
  assert.equal(b.total, 6000);
  assert.deepEqual((await svc.unmatchedDebtLines()).map((u) => u.label), ["Plaćen kupac"]);

  const mine = await svc.debtsByCustomer(await user("milan"), "2026-11-10");
  assert.deepEqual(mine.map((d) => d.customerId), [custA], "komercijalista vidi samo svoje kupce");

  await assert.rejects(db.sql`DELETE FROM receivable_lines`, /samo dodaju/);
  await assert.rejects(db.sql`DELETE FROM receivable_sheet_customers`, /samo dodaje/);
  await assert.rejects(db.sql`UPDATE receivable_snapshots SET row_count = 0`, /vreme provere/);
});

test("beleška razgovora: podsetnik, zatvaranje novom beleškom, zaštita od izmene", async (t) => {
  if (guard(t)) return;
  const desk = await import("@/lib/sales-tools/customer-desk-service");
  const milan = await user("milan");
  await desk.saveCustomerContact(milan, custA, { contactName: "Mika", phone: "063 111 2222" });
  await desk.addCallNote(milan, custA, { outcome: "javice_se", body: "zove u petak", followUpDays: 0 });
  await desk.addCallNote(milan, custA, { outcome: "javice_se", followUpOn: new Date().toISOString().slice(0, 10) });
  let d = await desk.loadCustomerDesk(milan, custA);
  assert.equal(d.phones[0]?.number, "063 111 2222");
  assert.equal(d.notes.length, 2);
  assert.ok(d.openFollowUp, "podsetnik za danas je otvoren");
  const due = await desk.dueFollowUps(milan);
  assert.equal(due.length, 1);
  await desk.addCallNote(milan, custA, { outcome: "porucio" });
  d = await desk.loadCustomerDesk(milan, custA);
  assert.equal(d.openFollowUp, null, "nova beleška zatvara otvoren podsetnik");
  await assert.rejects(desk.addCallNote(milan, custB, { outcome: "porucio" }), /opsegu/);
  await assert.rejects(desk.addCallNote(milan, custA, { outcome: "drugo" }), /Drugo/);
  await assert.rejects(db.sql`UPDATE customer_call_notes SET body = 'x'`, /ne menja/);
  await assert.rejects(db.sql`DELETE FROM customer_call_notes`, /ne briše/);
});

test("kontakt: do 3 telefona i 3 e-adrese u postojećim kolonama; nalog za kupca uzima prvu adresu", async (t) => {
  if (guard(t)) return;
  const desk = await import("@/lib/sales-tools/customer-desk-service");
  const milan = await user("milan");
  await desk.saveCustomerContact(milan, custA, {
    contactName: "Mika",
    phones: ["063 111 2222", "022 123 456", "064 555 6666"],
    emails: ["prva@firma.rs", "druga@firma.rs", "treca@firma.rs"],
  });
  const d = await desk.loadCustomerDesk(milan, custA);
  assert.deepEqual(d.contact?.phones, ["063 111 2222", "022 123 456", "064 555 6666"]);
  assert.deepEqual(d.contact?.emails, ["prva@firma.rs", "druga@firma.rs", "treca@firma.rs"]);
  assert.deepEqual(d.phones.slice(0, 3).map((p) => p.number), ["063 111 2222", "022 123 456", "064 555 6666"]);
  assert.deepEqual(d.emails.slice(0, 3), ["prva@firma.rs", "druga@firma.rs", "treca@firma.rs"]);
  const [row] = await db.sql<{ first: string }[]>`SELECT lower(btrim(split_part(email, ',', 1))) AS first FROM customer_sales_contacts WHERE customer_id = ${custA}::uuid`;
  assert.equal(row.first, "prva@firma.rs");
  await assert.rejects(desk.saveCustomerContact(milan, custA, { phones: ["063 1111", "063 2222", "063 3333", "063 4444"] }), /Najviše 3/);
  // Uklanjanje: prazna lista briše telefone, kontakt osoba ostaje.
  await desk.saveCustomerContact(milan, custA, { contactName: "Mika", phones: ["063 111 2222"], emails: [] });
  const after = await desk.loadCustomerDesk(milan, custA);
  assert.deepEqual(after.contact?.phones, ["063 111 2222"]);
  assert.deepEqual(after.contact?.emails, []);
});

test("zahtev u ime kupca: poslat, pripremio komercijalista, isti ključ ne pravi drugi; tuđ kupac odbijen", async (t) => {
  if (guard(t)) return;
  const svc = await import("@/lib/ordering/request-service");
  const milan = await user("milan");
  const [art] = await db.sql<{ id: string }[]>`SELECT id FROM articles WHERE code = ${CODE}`;
  const key = randomUUID();
  const r = await svc.submitRepOrder(milan, custA, { idempotencyKey: key, lines: [{ articleId: art.id, quantity: 3 }], paymentOption: null, note: "preuzima u četvrtak" });
  assert.equal(r.existing, false);
  const [o] = await db.sql<{ status: string; prepared_by: string; submitted_by: string | null; customer_note: string }[]>`
    SELECT status::text, prepared_by, submitted_by, customer_note FROM customer_orders WHERE id = ${r.orderId}`;
  assert.deepEqual(o, { status: "submitted", prepared_by: ids.milan, submitted_by: null, customer_note: "preuzima u četvrtak" });
  const [ev] = await db.sql<{ reason: string }[]>`SELECT reason FROM customer_order_events WHERE order_id = ${r.orderId}`;
  assert.match(ev.reason, /po dogovoru sa kupcem/);
  const same = await svc.submitRepOrder(milan, custA, { idempotencyKey: key, lines: [{ articleId: art.id, quantity: 3 }], paymentOption: null });
  assert.equal(same.orderId, r.orderId);
  await assert.rejects(svc.submitRepOrder(milan, custB, { idempotencyKey: randomUUID(), lines: [{ articleId: art.id, quantity: 1 }], paymentOption: null }), /opsegu/);
  await assert.rejects(svc.submitRepOrder(milan, custA, { idempotencyKey: randomUUID(), lines: [{ articleId: art.id, quantity: 1.5 }], paymentOption: null }), svc.RepOrderError);
});

test("tabela komercijaliste: predlog dodele kada kupac nije dodeljen tom komercijalisti", async (t) => {
  if (guard(t)) return;
  const svc = await import("@/lib/sales-tools/receivables-service");
  const owner = await user("owner");
  // Tabela „Milan“ (naziv fajla) sadrži kupca B, koji u portalu nije Milanov.
  await svc.importReceivablesFile(owner, "Milan.csv", csv([
    ["naziv kupca", "faktura", "datum", "valuta", "iznos"],
    [`QA Drugi ${RUN}, BEOGRAD`, "Fak.9/2026", "01.10.2026", "31.10.2026", "1.000,00 din"],
    [`QA Lakirnica ${RUN} d.o.o., NOVI SAD`],
  ]));
  const s = await svc.sheetAssignmentSuggestions();
  assert.deepEqual(s.map((x) => [x.customerId, x.repId]), [[custB, ids.milan]], "A je već Milanov, B se predlaže");
});

test("plaćanja: dan uplate je radni dan pre upisa; posle prekida rada raspon; period po danu uplate", async (t) => {
  if (guard(t)) return;
  const svc = await import("@/lib/sales-tools/receivables-service");
  await db.sql`TRUNCATE receivable_sheet_customers, receivable_customer_links, receivable_lines, receivable_snapshots`;
  const snap = async (created: string, checked: string, lines: [customer: string, invoice: string, remaining: number][]) => {
    const [s] = await db.sql<{ id: string }[]>`
      INSERT INTO receivable_snapshots (source, source_ref, content_sha256, row_count, matched_count, total_remaining, warnings, created_at, checked_at)
      VALUES ('upload', 'proba', ${created.replace(/\D/g, "").padEnd(64, "0")}, ${lines.length}, ${lines.length}, ${lines.reduce((x, l) => x + l[2], 0)}, '[]'::jsonb, ${created}, ${checked}) RETURNING id`;
    for (const [i, [customer, invoice, remaining]] of lines.entries()) {
      await db.sql`INSERT INTO receivable_lines (snapshot_id, row_number, customer_id, customer_label, invoice_number, issued_on, amount, remaining, source_label, label_key)
        VALUES (${s.id}, ${i + 1}, ${customer}, 'proba', ${invoice}, '2026-10-01', 1000, ${remaining}, 'Milan', ${`proba ${invoice}`})`;
    }
  };
  await snap("2026-12-01T09:00:00+01:00", "2026-12-07T09:00:00+01:00", [[custA, "P-1", 1000], [custA, "P-2", 500], [custB, "P-3", 300]]);
  await snap("2026-12-08T09:00:00+01:00", "2026-12-18T09:00:00+01:00", [[custA, "P-2", 500], [custB, "P-3", 300]]);
  await snap("2026-12-31T09:00:00+01:00", "2026-12-31T09:00:00+01:00", [[custB, "P-3", 100]]);
  const now = new Date("2026-12-31T10:00:00+01:00");
  const last = (await svc.latestSnapshot())!;
  assert.equal(last.checkedAt, "2026-12-31T09:00:00+01:00", "vreme provere je po Beogradu, ne UTC");
  assert.equal(Date.parse(last.checkedAt), Date.parse("2026-12-31T08:00:00Z"));
  const owner = await user("owner");
  const short = (r: Awaited<ReturnType<typeof svc.customerPayments>>) =>
    r.payments.flatMap((p) => p.paid.map((i) => [i.invoiceNumber, i.paidFrom, i.paidOn, i.paid])).sort((x, y) => String(x[0]).localeCompare(String(y[0])));

  const all = await svc.customerPayments(owner, null, now);
  assert.equal(all.since, "2026-12-01");
  assert.deepEqual(short(all), [
    ["P-1", null, "2026-12-07", 1000],
    ["P-2", "2026-12-18", "2026-12-30", 500],
    ["P-3", "2026-12-18", "2026-12-30", 200],
  ]);
  const five = await svc.customerPayments(owner, 5, now);
  assert.equal(five.since, "2026-12-26");
  assert.deepEqual(short(five).map((x) => x[0]), ["P-2", "P-3"]);
  assert.equal(five.payments.find((p) => p.customerId === custB)!.remainingTotal, 100);
  assert.deepEqual((await svc.customerPayments(await user("milan"), 5, now)).payments.map((p) => p.customerId), [custA], "komercijalista vidi samo svoje kupce");
  const quiet = await svc.customerPayments(owner, 5, new Date("2027-01-20T10:00:00+01:00"));
  assert.deepEqual(quiet.payments, [], "nov period bez novih snimaka je prazan");

  const c = await svc.collectionsData(owner);
  assert.equal(c.firstDay, "2026-12-01");
  assert.equal(c.events.reduce((s, e) => s + e.amount, 0), 1700);
});

test("dnevno čitanje tabela: posle 13 h radnim danom, bez otvaranja ekrana; neuspeh ne obara javljanje", async (t) => {
  if (guard(t)) return;
  const svc = await import("@/lib/sales-tools/receivables-service");
  await db.sql`TRUNCATE receivable_sheet_customers, receivable_customer_links, receivable_lines, receivable_snapshots`;
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const env = { RECEIVABLES_SHEET_ID: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", GOOGLE_SERVICE_ACCOUNT_EMAIL: "proba@example.test", GOOGLE_SERVICE_ACCOUNT_KEY: String(privateKey.export({ type: "pkcs8", format: "pem" })) };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  let calls = 0;
  let status = 200;
  globalThis.fetch = (async (url: string | URL) => {
    calls++;
    if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "t" }));
    if (status !== 200) return new Response("{}", { status });
    if (String(url).includes("fields=properties.title")) return new Response(JSON.stringify({ properties: { title: "Milan" } }));
    return new Response(JSON.stringify({ values: [["Kupac", "PIB", "Broj fakture", "Ostatak"], ["QA", PIB_A, "D-1", 750]] }));
  }) as typeof fetch;
  const count = async () => (await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM receivable_snapshots`)[0].n;
  try {
    Object.assign(process.env, env);
    // Daleko u budućnosti, da vreme provere iz baze (now()) uvek bude pre toga. 15. 1. 2030. je utorak.
    assert.equal(await svc.dailyReceivablesRead(new Date("2030-01-15T12:00:00+01:00")), "nije vreme");
    assert.equal(await svc.dailyReceivablesRead(new Date("2030-01-19T14:00:00+01:00")), "nije vreme", "subota");
    assert.equal(calls, 0);
    status = 500;
    assert.equal(await svc.dailyReceivablesRead(new Date("2030-01-15T13:02:00+01:00")), "neuspeh");
    assert.equal(await count(), 0);
    status = 200;
    assert.equal(await svc.dailyReceivablesRead(new Date("2030-01-15T14:02:00+01:00")), "pročitano", "sledeće javljanje pokušava ponovo");
    assert.equal(await count(), 1);
    assert.equal((await svc.debtsForAllCustomers("2030-01-15")).find((d) => d.customerId === custA)?.total, 750);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
