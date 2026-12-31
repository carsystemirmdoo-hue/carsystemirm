import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { cleanupQa, closeTestDatabase, ensureTestCryptoEnv, initTestDatabase, seedAccounts, skipReason, type TestDatabase } from "./harness.mts";

/**
 * Analitika „Po grupama proizvoda“: grupa je kategorija sajta izvedena iz naziva (BizniSoft
 * grupe su prazne), podgrupa je brend, a izbor artikala sužava zbirove. Broj faktura po grupi
 * se računa u bazi (count distinct), ne sabira po artiklima.
 */
const reason = skipReason();
let db: TestDatabase;
let viewer: Parameters<typeof import("@/lib/sales/queries").loadSalesBreakdown>[0];
let customerId: string;
const ids: Record<string, string> = {};
const ISSUER = "QA07";

async function clean() {
  await db.sql`DELETE FROM invoice_lines WHERE article_code LIKE '800%'`;
  await db.sql`DELETE FROM invoices WHERE number LIKE 'QA-GR-%'`;
  await db.sql`DELETE FROM articles WHERE code LIKE '800%'`;
  await db.sql`DELETE FROM customers WHERE pib LIKE 'QAGR%'`;
}

before(async () => {
  if (reason) return;
  ensureTestCryptoEnv();
  db = await initTestDatabase();
  const a = await seedAccounts(db, [{ key: "boss", role: "gazda" }]);
  viewer = { id: a.boss.id, email: "boss@qa.invalid", name: a.boss.name, initials: "QA", role: "gazda", active: true, sessionVersion: 0, permissions: [] } as never;
  await clean();
  const [c] = await db.sql<{ id: string }[]>`INSERT INTO customers (pib, name) VALUES (${`QAGR${randomUUID().slice(0, 5)}`}, 'QA Grupe') RETURNING id`;
  customerId = c.id;
  for (const [code, name] of [["800001", "CF ŠMIRGLA P120 150MM"], ["800002", "CS GIT SOFT 1,8KG"], ["800003", "CS ŠMIRGLA P240 150MM"]]) {
    const [r] = await db.sql<{ id: string }[]>`INSERT INTO articles (code, name) VALUES (${code}, ${name}) RETURNING id`;
    ids[code] = r.id;
  }
  // Dve fakture: prva ima obe šmirgle (ista faktura), druga git.
  const inv = async (number: string, lines: [string, string][]) => {
    const [i] = await db.sql<{ id: string }[]>`
      INSERT INTO invoices (company_id, document_kind, number, year, issued_on, customer_id, net_amount, total_amount)
      VALUES (${ISSUER}, 'faktura', ${number}, 2026, '2026-11-10', ${customerId}, '0', '0') RETURNING id`;
    let n = 1;
    for (const [code, amount] of lines)
      await db.sql`INSERT INTO invoice_lines (invoice_id, line_number, article_id, article_code, quantity, unit_price, line_amount)
        VALUES (${i.id}, ${n++}, ${ids[code]}, ${code}, '1.000', ${amount}, ${amount})`;
  };
  await inv("QA-GR-1", [["800001", "100.00"], ["800003", "50.00"]]);
  await inv("QA-GR-2", [["800002", "70.00"]]);
});

after(async () => {
  if (!reason && db) {
    await clean();
    await cleanupQa(db);
  }
  await closeTestDatabase();
});

test("grupe, podgrupe i izbor artikala", async (t) => {
  if (reason) return t.skip(reason);
  const { loadSalesBreakdown, loadSalesSummary } = await import("@/lib/sales/queries");
  const filter = { customerId, from: "2026-11-01", to: "2026-11-30" };

  const groups = await loadSalesBreakdown(viewer, filter, "grupe");
  assert.deepEqual(
    groups.map((r) => [r.key, r.label, r.net, r.invoiceCount]),
    [["abrazivi", "Abrazivi", 150, 1], ["kitovi", "Kitovi", 70, 1]],
    "dve šmirgle na istoj fakturi su jedna faktura u grupi",
  );

  const subs = await loadSalesBreakdown(viewer, filter, "podgrupe");
  assert.deepEqual(
    subs.map((r) => [r.key, r.label, r.net]),
    [["abrazivi|C.A.R.FIT", "C.A.R.FIT", 100], ["kitovi|Carsystem", "Carsystem", 70], ["abrazivi|Carsystem", "Carsystem", 50]],
  );

  const articles = await loadSalesBreakdown(viewer, filter, "artikli");
  assert.equal(articles[0].key, ids["800001"], "ključ artikla je ID");
  assert.equal(articles[0].quantity, 1, "prodata količina po artiklu");
  assert.equal(articles[0].customerCount, 1, "broj kupaca po artiklu");

  const picked = await loadSalesSummary(viewer, { ...filter, articleIds: [ids["800002"], ids["800003"]] });
  assert.equal(picked.net, 120);
  const none = await loadSalesSummary(viewer, { ...filter, articleIds: [] });
  assert.equal(none.net, 0, "prazan izbor ne daje ceo promet");
});
