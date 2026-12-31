import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, before } from "node:test";
import { cleanupQa, closeTestDatabase, ensureTestCryptoEnv, initTestDatabase, seedAccounts, skipReason, type TestDatabase } from "./harness.mts";

/**
 * Lager na kraju meseca (0070):
 *  - potvrda upisuje stanje svog meseca; noviji dan istog meseca ga zamenjuje, stariji ne;
 *  - istorijski izvoz na poslednji dan ranijeg meseca upisuje samo taj mesec, ne dira važeći lager;
 *  - izvoz koji nije na kraj meseca se ne čuva kao istorija;
 *  - vrednost = količina × VP cena iz istog izveštaja.
 */
const reason = skipReason();
const CSV = readFileSync(new URL("../../fixtures/dev/biznisoft/lager/stanje-zaliha-sinteticki.csv", import.meta.url));
/** Sintetički izveštaj: zbir VP vrednosti iz reda „Ukupno“. */
const VP_TOTAL = 108620;
const csvWithDate = (d: string) => {
  if (d === "05.09.2026") return new Uint8Array(CSV);
  const text = new TextDecoder("windows-1250").decode(CSV);
  const out = text.replace(/(Na dan:;+)05\.09\.2026/, `$1${d}`);
  assert.notEqual(out, text);
  return new TextEncoder().encode(out);
};

let db: TestDatabase;
let office: { id: string; name: string; role: string };
const asUser = (a: typeof office) => ({ id: a.id, email: `${a.id}@qa-kraj.invalid`, name: a.name, initials: "QA", role: a.role as "kancelarija", active: true, sessionVersion: 0, permissions: [] as string[] });

async function resetStock() {
  await db.sql`ALTER TABLE stock_import_lines DISABLE TRIGGER USER`;
  await db.sql`ALTER TABLE stock_imports DISABLE TRIGGER USER`;
  await db.sql`TRUNCATE stock_month_end, stock_level_history, stock_import_lines, stock_imports, article_sellout`;
  await db.sql`ALTER TABLE stock_import_lines ENABLE TRIGGER USER`;
  await db.sql`ALTER TABLE stock_imports ENABLE TRIGGER USER`;
}

before(async () => {
  if (reason) return;
  ensureTestCryptoEnv();
  db = await initTestDatabase();
  office = (await seedAccounts(db, [{ key: "office", role: "kancelarija" }])).office;
  await resetStock();
});

after(async () => {
  if (!reason && db) {
    await resetStock();
    await cleanupQa(db);
  }
  await closeTestDatabase();
});

const monthRows = (month: string) =>
  db.sql<{ n: number; d: string | null; src: string | null; priced: number; value: string | null }[]>`
    SELECT count(*)::int AS n, max(snapshot_date)::text AS d, min(source) AS src, count(vp_price)::int AS priced,
           sum(coalesce(quantity, 0) * vp_price)::text AS value
      FROM stock_month_end WHERE month = ${month}::date`;

test("potvrda, zamena novijim danom, istorijski mesec i poređenje", async (t) => {
  if (reason) return t.skip(reason);
  const svc = await import("@/lib/stock/stock-import-service");
  const me = await import("@/lib/stock/month-end-service");
  const user = asUser(office);
  const upload = async (d: string) => (await svc.uploadStockReport(user, { fileName: `l-${d}.csv`, bytes: csvWithDate(d) })).importId;

  // 1) Potvrda 05.09. → septembar.
  const sep5 = await upload("05.09.2026");
  await svc.confirmStockImport(user, { importId: sep5 });
  let [m] = await monthRows("2026-09-30");
  assert.deepEqual([m.n, m.d, m.src, m.priced], [10, "2026-09-05", "potvrda", 10]);
  assert.equal(Number(m.value), VP_TOTAL, "vrednost = zbir VP vrednosti iz izveštaja");

  // 2) Noviji dan istog meseca zamenjuje snimak.
  const sep20 = await upload("20.09.2026");
  await svc.confirmStockImport(user, { importId: sep20 });
  [m] = await monthRows("2026-09-30");
  assert.deepEqual([m.n, m.d], [10, "2026-09-20"]);

  // 3) Istorijski izvoz 31.08. → samo avgust; važeći lager i istorija ostaju.
  const historyBefore = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM stock_level_history`;
  const aug = await upload("31.08.2026");
  const saved = await svc.saveHistoricalMonthEnd(user, { importId: aug, note: "kancelarija" });
  assert.deepEqual([saved.month, saved.written], ["2026-08-31", 10]);
  [m] = await monthRows("2026-08-31");
  assert.deepEqual([m.n, m.d, m.src], [10, "2026-08-31", "istorija"]);
  assert.equal((await svc.currentStockSnapshot())?.stockDate, "2026-09-20", "važeći lager nije menjan");
  const historyAfter = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM stock_level_history`;
  assert.equal(historyAfter[0].n, historyBefore[0].n);
  const [st] = await db.sql<{ status: string; note: string }[]>`SELECT status::text AS status, decision_note AS note FROM stock_imports WHERE id = ${aug}`;
  assert.equal(st.status, "odbaceno");
  assert.match(st.note, /^Sačuvano kao stanje na kraju meseca 08\.2026/);
  assert.equal((await svc.monthEndForImport(aug))?.month, "2026-08-31");
  await assert.rejects(svc.saveHistoricalMonthEnd(user, { importId: aug }), (e: { code?: string }) => e.code === "odluceno");

  // 4) Izvoz koji nije na kraj meseca, i izvoz noviji od važećeg, ne postaju istorija.
  const mid = await upload("15.08.2026");
  await assert.rejects(svc.saveHistoricalMonthEnd(user, { importId: mid }), (e: { code?: string }) => e.code === "nije_kraj_meseca");
  const sepEnd = await upload("30.09.2026");
  await assert.rejects(svc.saveHistoricalMonthEnd(user, { importId: sepEnd }), (e: { code?: string }) => e.code === "noviji");

  // 5) Poređenje i spisak meseci.
  const months = await me.listMonthEnds();
  assert.deepEqual(months?.map((x) => [x.month, x.source, x.lines]), [["2026-09-30", "potvrda", 10], ["2026-08-31", "istorija", 10]]);
  const cmp = await me.monthEndComparison("2026-09-30", "2026-08-31", "grupa");
  assert.deepEqual([cmp.total.value, cmp.total.previous], [VP_TOTAL, VP_TOTAL]);
  assert.ok(cmp.groups.some((g) => g.key === "abrazivi"), "SINT BRUSNI DISK → abrazivi");
});

test("ograničen postupak: stariji dan ne zamenjuje noviji snimak; aplikacija nema DELETE", async (t) => {
  if (reason) return t.skip(reason);
  const [{ id }] = await db.sql<{ id: string }[]>`SELECT id FROM stock_imports WHERE stock_date = '2026-09-05'`;
  const [r] = await db.sql<{ written: number }[]>`SELECT written FROM stock_month_end_replace(${id}::uuid, 'potvrda')`;
  assert.equal(r.written, 0);
  const [m] = await monthRows("2026-09-30");
  assert.equal(m.d, "2026-09-20");
  await assert.rejects(db.sql`SELECT * FROM stock_month_end_replace(${id}::uuid, 'drugo')`, /nepoznat izvor/);
});
