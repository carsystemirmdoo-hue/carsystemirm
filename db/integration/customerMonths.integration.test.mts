import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { cleanupQa, closeTestDatabase, ensureTestCryptoEnv, initTestDatabase, seedAccounts, skipReason, type TestDatabase } from "./harness.mts";

/**
 * Kupci po mesecima (ekran „Prodaja i naplata po mesecu“): komercijalista vidi samo svoje kupce,
 * po mesecu izabranog perioda i zbir istog perioda prošle godine; gazda vidi sve ili kupce
 * jednog komercijaliste.
 */
const reason = skipReason();
let db: TestDatabase;
type Viewer = Parameters<typeof import("@/lib/sales/queries").loadCustomerMonths>[0];
let rep: Viewer;
let boss: Viewer;
let repId: string;
const cust: Record<string, string> = {};
const ISSUER = "QA08";

async function clean() {
  await db.sql`DELETE FROM invoice_lines WHERE article_code LIKE '810%'`;
  await db.sql`DELETE FROM invoices WHERE number LIKE 'QA-KM-%'`;
  await db.sql`DELETE FROM customer_assignments WHERE customer_id IN (SELECT id FROM customers WHERE pib LIKE 'QAKM%')`;
  await db.sql`DELETE FROM customers WHERE pib LIKE 'QAKM%'`;
}

before(async () => {
  if (reason) return;
  ensureTestCryptoEnv();
  db = await initTestDatabase();
  const a = await seedAccounts(db, [{ key: "boss", role: "gazda" }, { key: "rep", role: "komercijalista" }]);
  const viewer = (id: string, role: string) => ({ id, email: "qa@qa.invalid", name: "QA", initials: "QA", role, active: true, sessionVersion: 0, permissions: [] }) as never;
  boss = viewer(a.boss.id, "gazda");
  rep = viewer(a.rep.id, "komercijalista");
  repId = a.rep.id;
  await clean();
  for (const k of ["moj", "tudji"]) {
    const [c] = await db.sql<{ id: string }[]>`INSERT INTO customers (pib, name) VALUES (${`QAKM${randomUUID().slice(0, 5)}`}, ${`QA ${k}`}) RETURNING id`;
    cust[k] = c.id;
  }
  await db.sql`INSERT INTO customer_assignments (user_id, customer_id) VALUES (${repId}, ${cust.moj})`;
  let n = 0;
  const inv = async (customer: string, day: string, amount: string) => {
    n += 1;
    const [i] = await db.sql<{ id: string }[]>`
      INSERT INTO invoices (company_id, document_kind, number, year, issued_on, customer_id, net_amount, total_amount)
      VALUES (${ISSUER}, 'faktura', ${`QA-KM-${n}`}, ${Number(day.slice(0, 4))}, ${day}, ${customer}, ${amount}, ${amount}) RETURNING id`;
    await db.sql`INSERT INTO invoice_lines (invoice_id, line_number, article_code, quantity, unit_price, line_amount)
      VALUES (${i.id}, 1, '810001', '1.000', ${amount}, ${amount})`;
  };
  await inv(cust.moj, "2026-01-10", "100.00");
  await inv(cust.moj, "2026-03-05", "50.00");
  await inv(cust.moj, "2025-02-01", "80.00");
  await inv(cust.moj, "2025-06-01", "999.00"); // van uporednog perioda
  await inv(cust.tudji, "2026-02-01", "70.00");
});

after(async () => {
  if (!reason && db) {
    await clean();
    await cleanupQa(db);
  }
  await closeTestDatabase();
});

test("komercijalista vidi samo svoje kupce; gazda sve ili po komercijalisti", async (t) => {
  if (reason) return t.skip(reason);
  const { loadCustomerMonths } = await import("@/lib/sales/queries");
  const { customerMonthTable, customerPeriod, monthKeys } = await import("@/lib/sales/customerMonths.mjs");
  const period = customerPeriod({ year: 2026, today: "2026-12-31", od: "2026-01-01", do: "2026-03-31" });
  const keys = monthKeys(period.from, period.to);

  const mine = customerMonthTable(await loadCustomerMonths(rep, period), keys);
  assert.deepEqual(mine.customers.map((c) => [c.name, c.total, c.previous, c.cells]), [["QA moj", 150, 80, [100, 0, 50]]]);

  const allRows = customerMonthTable(await loadCustomerMonths(boss, period), keys);
  assert.deepEqual(allRows.customers.map((c) => c.name).sort(), ["QA moj", "QA tudji"]);

  const byRep = customerMonthTable(await loadCustomerMonths(boss, { ...period, assignedTo: repId }), keys);
  assert.deepEqual(byRep.customers.map((c) => c.name), ["QA moj"]);
});

test("naplaćeno po komercijalisti: ključ kupca je isti kao red „Po komercijalisti“ u Analitici", async (t) => {
  if (reason) return t.skip(reason);
  const { loadCustomerRepKeys } = await import("@/lib/sales/analytics-paid");
  const { loadSalesBreakdown } = await import("@/lib/sales/queries");
  const keys = await loadCustomerRepKeys([cust.moj, cust.tudji]);
  const rows = await loadSalesBreakdown(boss, { from: "2026-01-01", to: "2026-03-31", customerId: cust.moj }, "komercijalisti");
  assert.equal(rows.length, 1);
  assert.equal(keys.get(cust.moj), rows[0].key);
  assert.equal(keys.get(cust.tudji), "Bez dodele");
});
