import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import type { PortalUser } from "@/lib/authz/user-repository";
import { readXlsxCells, XlsxReadError } from "@/lib/import/xlsx/readXlsx.mjs";
import { resolveLedgerScope } from "@/lib/ledger/effective-sales";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { readSheets, SheetReadError, sheetConfig } from "@/lib/sales-tools/googleSheets.mjs";
import { matchCustomer, repForSheet } from "@/lib/sales-tools/customerMatch.mjs";
import { daysOverdue, nameKey, parseReceivables } from "@/lib/sales-tools/receivablesParse.mjs";
import { paymentsByCustomer } from "@/lib/sales-tools/recentPayments.mjs";
import { paymentEvents, paymentsByCustomerFromEvents } from "@/lib/sales-tools/collections.mjs";
import { notReversedCondition } from "@/lib/ledger/effective-invoice";
import { CsvReadError, readCsvGrid } from "@/lib/stock/csvGrid.mjs";

/**
 * Dugovanja kupaca iz tabele kancelarije (0061; 2026-11-10).
 *
 * Izvor je Google tabela u kojoj kancelarija vodi neplaćene i delimično plaćene fakture
 * (samo čitanje, servisni nalog), ili isti sadržaj otpremljen kao XLSX/CSV. Svako čitanje
 * se poredi sa poslednjim snimkom: isti sadržaj → samo novo vreme provere; promena → nov snimak.
 *
 * Kupac se prepoznaje redom: PIB → šifra partnera (BizniSoft kartica → PIB) → jedinstven naziv.
 * Nepovezani redovi ostaju u snimku i vide ih vlasnik i kancelarija.
 */

export class ReceivablesError extends Error {}

/** Posle koliko minuta se tabela ponovo čita kada neko otvori ekran. */
const AUTO_REFRESH_MINUTES = 20;
const MAX_FILE_BYTES = 4 * 1024 * 1024;

export function receivablesSourceConfigured() {
  return sheetConfig() !== null;
}

type Snapshot = { id: string; source: string; sourceRef: string; createdAt: string; checkedAt: string; rowCount: number; matchedCount: number; totalRemaining: number; warnings: { row: number; text: string }[] };

export async function latestSnapshot(): Promise<Snapshot | null> {
  const [r] = [
    ...(await getDb().execute<{ id: string; source: string; source_ref: string; created_at: string; checked_at: string; row_count: number; matched_count: number; total: string; warnings: { row: number; text: string }[] }>(sql`
      SELECT id, source, source_ref, created_at::text, checked_at::text, row_count, matched_count, total_remaining::text AS total, warnings
        FROM receivable_snapshots ORDER BY created_at DESC, id DESC LIMIT 1`)),
  ];
  return r
    ? { id: r.id, source: r.source, sourceRef: r.source_ref, createdAt: r.created_at, checkedAt: r.checked_at, rowCount: r.row_count, matchedCount: r.matched_count, totalRemaining: Number(r.total), warnings: r.warnings ?? [] }
    : null;
}

type Exec = Pick<ReturnType<typeof getDb>, "execute">;

/** Jedna pročitana tabela: naziv („Milan“ = tabela tog komercijaliste) i ćelije. */
export type SheetGrid = { label: string; grid: unknown[][] };

/** Broj reda u snimku: redni broj tabele × 100000 + red (tabele se ne sudaraju). */
const ROW_SPAN = 100_000;

/**
 * Povezivanje naziva sa kupcima (u transakciji upisa — prima izvršioca):
 * PIB → šifra partnera → naziv (prvo među kupcima komercijaliste čija je tabela).
 * Ručne veze (`receivable_customer_links`) se NE upisuju ovde — imaju prednost pri čitanju.
 */
async function customerMatcher(db: Exec, codes: string[]) {
  const [customers, reps, assignments] = await Promise.all([
    db.execute<{ id: string; pib: string; name: string; city: string | null }>(sql`SELECT id, pib, name, city FROM customers`),
    db.execute<{ id: string; name: string }>(sql`SELECT id, name FROM users WHERE role = 'komercijalista' AND active`),
    db.execute<{ user_id: string; customer_id: string }>(sql`SELECT user_id, customer_id FROM customer_assignments`),
  ]);
  const list = [...customers];
  const byPib = new Map(list.map((c) => [c.pib, c.id]));
  const codePib = new Map<string, string>();
  if (codes.length) {
    for (const r of await db.execute<{ code: string; pib: string | null }>(sql`
      SELECT partner_code AS code, pib FROM current_partner_records WHERE partner_code IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`)) {
      if (r.pib) codePib.set(r.code, r.pib);
    }
  }
  const byRep = new Map<string, Set<string>>();
  for (const a of assignments) {
    const set = byRep.get(a.user_id) ?? new Set<string>();
    set.add(a.customer_id);
    byRep.set(a.user_id, set);
  }
  const repList = [...reps];
  const cache = new Map<string, string | null>();
  return (sheetLabel: string, l: { customerLabel: string; pib?: string | null; partnerCode?: string | null }) => {
    if (l.pib && byPib.has(l.pib)) return byPib.get(l.pib)!;
    if (l.partnerCode && codePib.has(l.partnerCode) && byPib.has(codePib.get(l.partnerCode)!)) return byPib.get(codePib.get(l.partnerCode)!)!;
    const key = `${sheetLabel}|${l.customerLabel}`;
    if (!cache.has(key)) {
      const rep = repForSheet(sheetLabel, repList);
      cache.set(key, matchCustomer(l.customerLabel, list, rep ? byRep.get(rep.id) ?? new Set() : new Set()));
    }
    return cache.get(key) ?? null;
  };
}

/**
 * Snimak + kreditna upozorenja (0063): posle promene sadržaja tabele proveravaju se limiti.
 * `triggeredBy` je korisnik čije je otvaranje ekrana ili dugme pokrenulo čitanje — upisuje se
 * kao onaj ko je zatvorio upozorenje koje više ne važi.
 */
async function store(source: "google_sheet" | "upload", sourceRef: string, sheets: SheetGrid[], actorId: string | null, triggeredBy: string | null = actorId) {
  const result = await storeSnapshot(source, sourceRef, sheets, actorId);
  if (result.changed) {
    try {
      const { evaluateCreditWarnings } = await import("@/lib/credit/credit-service");
      await evaluateCreditWarnings(triggeredBy);
    } catch (error) {
      // Upozorenja ne smeju oboriti čitanje tabele; greška se vidi u logu.
      console.error("kreditna upozorenja:", error);
    }
  }
  return result;
}

async function storeSnapshot(source: "google_sheet" | "upload", sourceRef: string, sheets: SheetGrid[], actorId: string | null) {
  const parsed = sheets.map((sh) => ({ ...sh, result: parseReceivables(sh.grid) }));
  const bad = parsed.find((p) => !p.result.ok);
  if (bad) throw new ReceivablesError(`Tabela „${bad.label}“: ${bad.result.error ?? "nije pročitana."}`);
  const sha = createHash("sha256").update(JSON.stringify(sheets)).digest("hex");
  const lineCount = parsed.reduce((s, p) => s + p.result.lines.length, 0);
  const warnCount = parsed.reduce((s, p) => s + p.result.warnings.length, 0);
  const db = getDb();
  return db.transaction(async (tx) => {
    // Dva istovremena čitanja (dva komercijalista otvore ekran) ne prave dva snimka.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('receivable_snapshots'))`);
    const [last] = [...(await tx.execute<{ id: string; sha: string }>(sql`
      SELECT id, content_sha256 AS sha FROM receivable_snapshots ORDER BY created_at DESC, id DESC LIMIT 1`))];
    if (last && last.sha === sha) {
      await tx.execute(sql`UPDATE receivable_snapshots SET checked_at = now() WHERE id = ${last.id}::uuid`);
      return { snapshotId: last.id, changed: false, lines: lineCount, warnings: warnCount };
    }
    const codes = [...new Set(parsed.flatMap((p) => p.result.lines.map((l) => l.partnerCode)).filter((c): c is string => Boolean(c)))];
    const match = await customerMatcher(tx, codes);
    const lines = parsed.flatMap((p, i) =>
      p.result.lines.map((l) => ({ l, row: i * ROW_SPAN + l.row, label: p.label, customerId: match(p.label, l) })),
    );
    const roster = parsed.flatMap((p, i) =>
      p.result.customers.map((c) => ({ row: i * ROW_SPAN + c.row, label: p.label, customerLabel: c.label, customerId: match(p.label, { customerLabel: c.label }) })),
    );
    const total = lines.reduce((s, x) => s + x.l.remaining, 0);
    const warnings = parsed.flatMap((p) => p.result.warnings.map((w) => ({ row: w.row, text: sheets.length > 1 ? `${p.label}: ${w.text}` : w.text }))).slice(0, 200);
    const [snap] = [...(await tx.execute<{ id: string }>(sql`
      INSERT INTO receivable_snapshots (source, source_ref, content_sha256, row_count, matched_count, total_remaining, warnings, created_by)
      VALUES (${source}, ${sourceRef.slice(0, 200)}, ${sha}, ${lines.length}, ${lines.filter((x) => x.customerId).length},
              ${total.toFixed(2)}, ${JSON.stringify(warnings)}::jsonb, ${actorId}::uuid)
      RETURNING id`))];
    for (let i = 0; i < lines.length; i += 200) {
      await tx.execute(sql`
        INSERT INTO receivable_lines (snapshot_id, row_number, customer_id, customer_label, pib, partner_code, invoice_number, issued_on, due_on, amount, paid, remaining, note, source_label, label_key)
        VALUES ${sql.join(
          lines.slice(i, i + 200).map(
            ({ l, row, label, customerId }) =>
              sql`(${snap.id}::uuid, ${row}, ${customerId}::uuid, ${l.customerLabel.slice(0, 200)}, ${l.pib}, ${l.partnerCode}, ${l.invoiceNumber},
                   ${l.issuedOn}::date, ${l.dueOn}::date, ${l.amount === null ? null : l.amount.toFixed(2)}, ${l.paid === null ? null : l.paid.toFixed(2)},
                   ${l.remaining.toFixed(2)}, ${l.note}, ${label}, ${nameKey(l.customerLabel, { keepPlace: true }).slice(0, 200)})`,
          ),
          sql`, `,
        )}`);
    }
    for (let i = 0; i < roster.length; i += 300) {
      await tx.execute(sql`
        INSERT INTO receivable_sheet_customers (snapshot_id, row_number, source_label, customer_label, label_key, customer_id)
        VALUES ${sql.join(
          roster.slice(i, i + 300).map(
            (r) => sql`(${snap.id}::uuid, ${r.row}, ${r.label}, ${r.customerLabel.slice(0, 200)}, ${nameKey(r.customerLabel, { keepPlace: true }).slice(0, 200)}, ${r.customerId}::uuid)`,
          ),
          sql`, `,
        )}`);
    }
    return { snapshotId: snap.id, changed: true, lines: lineCount, warnings: warnCount };
  });
}

/** Čitanje Google tabela (dugme „Osveži“ ili automatski posle AUTO_REFRESH_MINUTES). */
export async function refreshFromGoogle(actorId: string | null, triggeredBy: string | null = actorId) {
  const cfg = sheetConfig();
  if (!cfg) throw new ReceivablesError("Google tabela još nije povezana.");
  let sheets: SheetGrid[];
  try {
    sheets = (await readSheets(cfg)).map((s) => ({ label: s.title, grid: s.values }));
  } catch (error) {
    if (error instanceof SheetReadError) throw new ReceivablesError(error.message);
    throw new ReceivablesError("Google tabela trenutno nije dostupna. Prikazano je poslednje sačuvano stanje.");
  }
  return store("google_sheet", `google: ${sheets.map((s) => s.label).join(", ")}`, sheets, actorId, triggeredBy);
}

/**
 * Pre prikaza: ako je povezana Google tabela i stanje je starije od AUTO_REFRESH_MINUTES,
 * pročita je. Nikad ne baca — vraća poruku koju ekran prikaže uz staro stanje.
 */
export async function autoRefreshReceivables(triggeredBy: string | null = null): Promise<string | null> {
  if (!receivablesSourceConfigured()) return null;
  const last = await latestSnapshot();
  if (last && last.source === "google_sheet" && Date.now() - Date.parse(last.checkedAt) < AUTO_REFRESH_MINUTES * 60_000) return null;
  try {
    await refreshFromGoogle(null, triggeredBy);
    return null;
  } catch (error) {
    return error instanceof ReceivablesError ? error.message : "Google tabela trenutno nije dostupna. Prikazano je poslednje sačuvano stanje.";
  }
}

/** Otpremljen XLSX/CSV (rezerva ako Google tabela nije povezana). Prvi list sa zaglavljem dugovanja. */
export async function importReceivablesFile(actor: Pick<PortalUser, "id">, fileName: string, bytes: Uint8Array) {
  const buf = Buffer.from(bytes);
  if (!buf.length) throw new ReceivablesError("Fajl je prazan.");
  if (buf.length > MAX_FILE_BYTES) throw new ReceivablesError("Fajl je veći od 4 MB.");
  let grid: unknown[][];
  try {
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      const sheets = readXlsxCells(buf);
      const pick = sheets.find((s) => parseReceivables(s.rows).ok);
      if (!pick) throw new ReceivablesError("Ni na jednom listu nije pronađeno zaglavlje dugovanja (kupac i iznos/ostatak).");
      grid = pick.rows;
    } else {
      grid = readCsvGrid(buf).rows;
    }
  } catch (error) {
    if (error instanceof XlsxReadError || error instanceof CsvReadError) throw new ReceivablesError("Fajl nije čitljiv (očekuje se XLSX ili CSV).");
    throw error;
  }
  // Naziv fajla („Milan.xlsx“) je naziv tabele = komercijalista.
  const label = fileName.replace(/\.[a-z0-9]+$/i, "").trim().slice(0, 80) || "fajl";
  return store("upload", fileName.slice(0, 120) || "fajl", [{ label, grid }], actor.id);
}

export type CustomerDebt = {
  customerId: string;
  customerName: string;
  invoices: number;
  total: number;
  overdueTotal: number;
  overdueInvoices: number;
  maxDaysOverdue: number | null;
  oldestIssuedOn: string | null;
};

/** Kupac reda: ručna veza (0062) ima prednost nad automatskim poklapanjem. */
const EFFECTIVE = sql`coalesce(k.customer_id, l.customer_id)`;
const LINKS = sql`LEFT JOIN receivable_customer_links k ON k.label_key = l.label_key`;

/*
 * „Stari dug“ (0068): nazivi koje je vlasnik/kancelarija izdvojila ne ulaze u zbirove dugovanja,
 * „kasni“, naplatu, stop listu ni mesečni izveštaj. Dok migracija nije primenjena, filter je `true`.
 * Postojanje tabele se pamti tek kad je potvrđeno, pa kod objavljen pre migracije radi i posle nje.
 */
let oldDebtTable = false;
async function oldDebtReady() {
  if (oldDebtTable) return true;
  const [r] = [...(await getDb().execute<{ ok: boolean }>(sql`SELECT to_regclass('public.receivable_old_debt') IS NOT NULL AS ok`))];
  oldDebtTable = Boolean(r?.ok);
  return oldDebtTable;
}
/** Uslov „red nije stari dug“ za alias `l` (receivable_lines ili receivable_sheet_customers). */
async function notOldDebt(alias = "l") {
  if (!(await oldDebtReady())) return sql`true`;
  return sql`NOT EXISTS (SELECT 1 FROM receivable_old_debt o WHERE o.label_key = ${sql.raw(alias)}.label_key)`;
}

/** Zbir po kupcu u opsegu korisnika (poslednji snimak). */
export async function debtsByCustomer(viewer: PortalUser, today = belgradeDate(new Date())): Promise<CustomerDebt[]> {
  const scope = await resolveLedgerScope(viewer);
  return debtsInScope(scope.customerIds, today);
}

/** Svi kupci, bez opsega korisnika — samo za sistemske provere (kreditna upozorenja, 0063). */
export async function debtsForAllCustomers(today = belgradeDate(new Date())): Promise<CustomerDebt[]> {
  return debtsInScope(null, today);
}

async function debtsInScope(customerIds: string[] | null, today: string): Promise<CustomerDebt[]> {
  const last = await latestSnapshot();
  if (!last) return [];
  const scope = { customerIds };
  if (scope.customerIds !== null && scope.customerIds.length === 0) return [];
  const inScope = scope.customerIds === null ? sql`true` : sql`${EFFECTIVE} IN (${sql.join(scope.customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const notOld = await notOldDebt();
  const rows = await getDb().execute<{ id: string; name: string; n: number; total: string; od_total: string; od_n: number; max_od: number | null; oldest: string | null }>(sql`
    SELECT c.id, c.name, count(*)::int AS n, sum(l.remaining)::text AS total,
           coalesce(sum(l.remaining) FILTER (WHERE l.due_on < ${today}::date), 0)::text AS od_total,
           count(*) FILTER (WHERE l.due_on < ${today}::date)::int AS od_n,
           max(${today}::date - l.due_on) FILTER (WHERE l.due_on < ${today}::date) AS max_od,
           min(l.issued_on)::text AS oldest
      FROM receivable_lines l ${LINKS} JOIN customers c ON c.id = ${EFFECTIVE}
     WHERE l.snapshot_id = ${last.id}::uuid AND ${inScope} AND ${notOld}
     GROUP BY c.id, c.name`);
  return [...rows].map((r) => ({
    customerId: r.id,
    customerName: r.name,
    invoices: r.n,
    total: Number(r.total),
    overdueTotal: Number(r.od_total),
    overdueInvoices: r.od_n,
    maxDaysOverdue: r.max_od,
    oldestIssuedOn: r.oldest,
  }));
}

export type DebtLine = { invoiceNumber: string | null; issuedOn: string | null; dueOn: string | null; amount: number | null; paid: number | null; remaining: number; daysOverdue: number | null; note: string | null };

const toLine = (r: { inv: string | null; issued: string | null; due: string | null; amount: string | null; paid: string | null; rem: string; note: string | null }, today: string): DebtLine => ({
  invoiceNumber: r.inv,
  issuedOn: r.issued,
  dueOn: r.due,
  amount: r.amount === null ? null : Number(r.amount),
  paid: r.paid === null ? null : Number(r.paid),
  remaining: Number(r.rem),
  daysOverdue: daysOverdue(r.due, today),
  note: r.note,
});

/** Fakture jednog kupca (opseg proverava pozivalac). */
export async function customerDebtLines(customerId: string, today = belgradeDate(new Date())) {
  const last = await latestSnapshot();
  if (!last) return { snapshot: null, lines: [] as DebtLine[] };
  const notOld = await notOldDebt();
  const rows = await getDb().execute<{ inv: string | null; issued: string | null; due: string | null; amount: string | null; paid: string | null; rem: string; note: string | null }>(sql`
    SELECT l.invoice_number AS inv, l.issued_on::text AS issued, l.due_on::text AS due, l.amount::text, l.paid::text, l.remaining::text AS rem, l.note
      FROM receivable_lines l ${LINKS}
     WHERE l.snapshot_id = ${last.id}::uuid AND ${EFFECTIVE} = ${customerId}::uuid AND ${notOld}
     ORDER BY l.due_on NULLS LAST, l.issued_on NULLS LAST, l.row_number`);
  return { snapshot: last, lines: [...rows].map((r) => toLine(r, today)) };
}

/**
 * Nazivi iz tabela koje portal nije povezao sa kupcem (vlasnik i kancelarija): i kupci bez duga
 * (iz spiska), da se povežu jednom. Prvo oni sa dugom.
 */
export async function unmatchedDebtLines() {
  const last = await latestSnapshot();
  if (!last) return [];
  const [notOldL, notOldR] = [await notOldDebt("l"), await notOldDebt("r")];
  const rows = await getDb().execute<{ key: string; label: string; sheet: string | null; n: number; total: string | null }>(sql`
    WITH names AS (
      SELECT l.label_key AS key, min(l.customer_label) AS label, min(l.source_label) AS sheet, count(*)::int AS n, sum(l.remaining) AS total
        FROM receivable_lines l ${LINKS}
       WHERE l.snapshot_id = ${last.id}::uuid AND ${EFFECTIVE} IS NULL AND l.label_key IS NOT NULL AND ${notOldL}
       GROUP BY l.label_key
      UNION ALL
      SELECT r.label_key, min(r.customer_label), min(r.source_label), 0, NULL
        FROM receivable_sheet_customers r LEFT JOIN receivable_customer_links k ON k.label_key = r.label_key
       WHERE r.snapshot_id = ${last.id}::uuid AND coalesce(k.customer_id, r.customer_id) IS NULL AND ${notOldR}
       GROUP BY r.label_key
    )
    SELECT key, min(label) AS label, min(sheet) AS sheet, max(n)::int AS n, max(total)::text AS total
      FROM names GROUP BY key ORDER BY max(coalesce(total, 0)) DESC, min(label)`);
  return [...rows].map((r) => ({ key: r.key, label: r.label, sheet: r.sheet, invoices: r.n, total: Number(r.total ?? 0) }));
}

/** Kupci za ručno povezivanje (padajući spisak). */
export async function customersForLinking() {
  const rows = await getDb().execute<{ id: string; name: string; city: string | null }>(sql`SELECT id, name, city FROM customers WHERE active ORDER BY name`);
  return [...rows];
}

/** Ručna veza „naziv iz tabele → kupac“ (vlasnik i kancelarija). Ponovna veza istog naziva menja kupca. */
export async function linkSheetLabel(actor: Pick<PortalUser, "id">, input: { key: string; customerId: string }) {
  const key = String(input.key ?? "").trim().slice(0, 200);
  if (!key) throw new ReceivablesError("Nedostaje naziv iz tabele.");
  const db = getDb();
  const [c] = [...(await db.execute<{ id: string }>(sql`SELECT id FROM customers WHERE id = ${input.customerId}::uuid`))];
  if (!c) throw new ReceivablesError("Kupac ne postoji.");
  const last = await latestSnapshot();
  const [example] = last
    ? [...(await db.execute<{ label: string }>(sql`
        SELECT customer_label AS label FROM receivable_sheet_customers WHERE snapshot_id = ${last.id}::uuid AND label_key = ${key}
        UNION ALL SELECT customer_label FROM receivable_lines WHERE snapshot_id = ${last.id}::uuid AND label_key = ${key} LIMIT 1`))]
    : [];
  await db.execute(sql`
    INSERT INTO receivable_customer_links (label_key, customer_id, label_example, created_by)
    VALUES (${key}, ${c.id}::uuid, ${example?.label ?? key}, ${actor.id}::uuid)
    ON CONFLICT (label_key) DO UPDATE SET customer_id = EXCLUDED.customer_id, created_by = EXCLUDED.created_by, created_at = now()`);
}

export type OldDebtEntry = {
  key: string;
  label: string;
  sheet: string | null;
  invoices: number;
  total: number;
  firstIssued: string | null;
  lastIssued: string | null;
  note: string | null;
  markedAt: string;
  markedBy: string;
};

/** Nazivi označeni kao „stari dug“ sa stanjem iz poslednjeg snimka (0 = više nisu u tabeli). */
export async function oldDebtList(): Promise<OldDebtEntry[]> {
  if (!(await oldDebtReady())) return [];
  const last = await latestSnapshot();
  const rows = await getDb().execute<{ key: string; label: string; sheet: string | null; n: number; total: string; first: string | null; lastd: string | null; note: string | null; at: string; by: string }>(sql`
    SELECT o.label_key AS key, coalesce(min(l.customer_label), o.label_example) AS label, min(l.source_label) AS sheet,
           count(l.row_number)::int AS n, coalesce(sum(l.remaining), 0)::text AS total,
           min(l.issued_on)::text AS first, max(l.issued_on)::text AS lastd, o.note, o.created_at::text AS at, u.name AS by
      FROM receivable_old_debt o JOIN users u ON u.id = o.created_by
      LEFT JOIN receivable_lines l ON l.label_key = o.label_key AND l.snapshot_id = ${last?.id ?? null}::uuid
     GROUP BY o.label_key, o.label_example, o.note, o.created_at, u.name
     ORDER BY coalesce(sum(l.remaining), 0) DESC, o.label_example`);
  return [...rows].map((r) => ({ key: r.key, label: r.label, sheet: r.sheet, invoices: r.n, total: Number(r.total), firstIssued: r.first, lastIssued: r.lastd, note: r.note, markedAt: r.at, markedBy: r.by }));
}

const auditActorOf = (a: Pick<PortalUser, "id" | "name" | "role">) => ({ id: a.id, name: a.name, role: a.role });

/** Označi naziv iz tabele kao „stari dug“ (vlasnik i kancelarija; proverava pozivalac). */
export async function markOldDebt(actor: Pick<PortalUser, "id" | "name" | "role">, input: { key: string; note?: string | null }) {
  const key = String(input.key ?? "").trim().slice(0, 200);
  if (!key) throw new ReceivablesError("Nedostaje naziv iz tabele.");
  if (!(await oldDebtReady())) throw new ReceivablesError("„Stari dug“ još nije uključen u bazi (migracija 0068).");
  const note = input.note ? String(input.note).trim().slice(0, 500) || null : null;
  const last = await latestSnapshot();
  const db = getDb();
  const [ex] = last
    ? [...(await db.execute<{ label: string; total: string; n: number }>(sql`
        SELECT min(customer_label) AS label, coalesce(sum(remaining), 0)::text AS total, count(*)::int AS n
          FROM receivable_lines WHERE snapshot_id = ${last.id}::uuid AND label_key = ${key}`))]
    : [];
  const label = ex?.label ?? key;
  await db.transaction(async (tx) => {
    const inserted = await tx.execute<{ key: string }>(sql`
      INSERT INTO receivable_old_debt (label_key, label_example, note, created_by)
      VALUES (${key}, ${label}, ${note}, ${actor.id}::uuid)
      ON CONFLICT (label_key) DO NOTHING RETURNING label_key AS key`);
    if (![...inserted].length) return;
    await recordAudit({ actor: auditActorOf(actor), action: AUDIT_ACTIONS.oldDebtMarked, entityType: "Dugovanja", entityLabel: label, after: { iznos: Number(ex?.total ?? 0), faktura: ex?.n ?? 0 }, reason: note }, tx);
  });
}

/** Vrati naziv u dug (skida oznaku „stari dug“). */
export async function unmarkOldDebt(actor: Pick<PortalUser, "id" | "name" | "role">, input: { key: string }) {
  const key = String(input.key ?? "").trim().slice(0, 200);
  if (!key || !(await oldDebtReady())) return;
  await getDb().transaction(async (tx) => {
    const removed = await tx.execute<{ label: string }>(sql`DELETE FROM receivable_old_debt WHERE label_key = ${key} RETURNING label_example AS label`);
    const [r] = [...removed];
    if (!r) return;
    await recordAudit({ actor: auditActorOf(actor), action: AUDIT_ACTIONS.oldDebtUnmarked, entityType: "Dugovanja", entityLabel: r.label, reason: null }, tx);
  });
}

export type SheetAssignment = {
  customerId: string;
  customerName: string;
  sheet: string;
  repId: string;
  repName: string;
  current: { id: string; name: string }[];
};

/**
 * „Čiji je kupac“: kupac je u tabeli komercijaliste X, a u portalu nije dodeljen X-u.
 * Samo predlog — dodelu potvrđuje vlasnik (`assignments:manage`).
 */
export async function sheetAssignmentSuggestions(): Promise<SheetAssignment[]> {
  const last = await latestSnapshot();
  if (!last) return [];
  const db = getDb();
  const [roster, reps, assigned] = await Promise.all([
    db.execute<{ cid: string; name: string; sheet: string }>(sql`
      SELECT DISTINCT coalesce(k.customer_id, r.customer_id) AS cid, c.name, r.source_label AS sheet
        FROM receivable_sheet_customers r
        LEFT JOIN receivable_customer_links k ON k.label_key = r.label_key
        JOIN customers c ON c.id = coalesce(k.customer_id, r.customer_id)
       WHERE r.snapshot_id = ${last.id}::uuid`),
    db.execute<{ id: string; name: string }>(sql`SELECT id, name FROM users WHERE role = 'komercijalista' AND active`),
    db.execute<{ cid: string; uid: string; name: string }>(sql`
      SELECT a.customer_id AS cid, u.id AS uid, u.name FROM customer_assignments a JOIN users u ON u.id = a.user_id`),
  ]);
  const repList = [...reps];
  const byCustomer = new Map<string, { id: string; name: string }[]>();
  for (const a of assigned) byCustomer.set(a.cid, [...(byCustomer.get(a.cid) ?? []), { id: a.uid, name: a.name }]);
  const out: SheetAssignment[] = [];
  const seen = new Set<string>();
  for (const r of roster) {
    const rep = repForSheet(r.sheet, repList);
    if (!rep) continue;
    const current = byCustomer.get(r.cid) ?? [];
    if (current.some((c) => c.id === rep.id) || seen.has(`${r.cid}|${rep.id}`)) continue;
    seen.add(`${r.cid}|${rep.id}`);
    out.push({ customerId: r.cid, customerName: r.name, sheet: r.sheet, repId: rep.id, repName: rep.name, current });
  }
  return out.sort((a, b) => a.repName.localeCompare(b.repName, "sr-Latn") || a.customerName.localeCompare(b.customerName, "sr-Latn"));
}

export type RecentPayment = {
  customerId: string;
  customerName: string;
  paidTotal: number;
  paid: { invoiceNumber: string | null; issuedOn: string | null; before: number; after: number; paid: number; full: boolean; seenOn: string | null }[];
  remainingTotal: number;
  overdueTotal: number;
  open: DebtLine[];
};

/**
 * Uplaćeno u poslednjih `days` dana (2026-11-24): poređenje snimka tabele dugovanja sa početka
 * perioda i poslednjeg (`paymentsByCustomer`). Za svakog kupca koji je platio ide i šta mu je
 * ostalo da plati (otvorene fakture iz poslednjeg snimka). Komercijalista vidi samo svoje kupce.
 */
export async function recentPayments(viewer: PortalUser, days = 5, now = new Date()): Promise<{ since: string | null; payments: RecentPayment[] }> {
  const last = await latestSnapshot();
  if (!last) return { since: null, payments: [] };
  const scope = await resolveLedgerScope(viewer);
  if (scope.customerIds !== null && scope.customerIds.length === 0) return { since: null, payments: [] };
  const db = getDb();
  const cutoff = new Date(now.getTime() - days * 86400000).toISOString();
  const snaps = [
    ...(await db.execute<{ id: string; created_at: string }>(sql`
      SELECT id, created_at::text FROM receivable_snapshots
       WHERE created_at > (SELECT coalesce(max(created_at), '-infinity') FROM receivable_snapshots WHERE created_at <= ${cutoff}::timestamptz)
          OR created_at = (SELECT max(created_at) FROM receivable_snapshots WHERE created_at <= ${cutoff}::timestamptz)
       ORDER BY created_at, id`)),
  ];
  // Bez snimka pre početka perioda polazi se od prvog snimka (prvih dana posle povezivanja tabele).
  if (snaps.length < 2) return { since: snaps[0]?.created_at ?? null, payments: [] };
  const inScope = scope.customerIds === null ? sql`true` : sql`${EFFECTIVE} IN (${sql.join(scope.customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const rows = await db.execute<{ snapshot_id: string; customer_id: string; source_label: string | null; inv: string | null; issued: string | null; due: string | null; amount: string | null; rem: string }>(sql`
    SELECT l.snapshot_id, ${EFFECTIVE} AS customer_id, l.source_label, l.invoice_number AS inv, l.issued_on::text AS issued, l.due_on::text AS due, l.amount::text, l.remaining::text AS rem
      FROM receivable_lines l ${LINKS}
     WHERE l.snapshot_id IN (${sql.join(snaps.map((s) => sql`${s.id}::uuid`), sql`, `)}) AND ${EFFECTIVE} IS NOT NULL AND ${inScope} AND ${await notOldDebt()}`);
  const bySnap = new Map<string, Parameters<typeof paymentsByCustomer>[0]["before"]>();
  for (const r of rows) {
    const list = bySnap.get(r.snapshot_id) ?? [];
    list.push({ customerId: r.customer_id, sourceLabel: r.source_label, invoiceNumber: r.inv, issuedOn: r.issued, dueOn: r.due, amount: r.amount === null ? null : Number(r.amount), remaining: Number(r.rem) });
    bySnap.set(r.snapshot_id, list);
  }
  // Oznake tabela iz POSLEDNJEG snimka za ceo snimak (ne samo opseg), da „tabela nedostaje“ ne bi bila lažna.
  const labels = [...(await db.execute<{ source_label: string | null }>(sql`SELECT DISTINCT source_label FROM receivable_lines WHERE snapshot_id = ${last.id}::uuid`))]
    .map((r) => r.source_label)
    .filter((x): x is string => Boolean(x));
  const after = [...(bySnap.get(last.id) ?? []), ...labels.map((sourceLabel) => ({ customerId: "", sourceLabel, invoiceNumber: null, issuedOn: null, amount: null, remaining: 0 }))];
  const found = paymentsByCustomer({
    before: bySnap.get(snaps[0].id) ?? [],
    after,
    between: snaps.slice(1).map((s) => ({ createdAt: s.created_at, lines: bySnap.get(s.id) ?? [] })),
  });
  if (!found.size) return { since: snaps[0].created_at, payments: [] };
  const ids = [...found.keys()];
  const names = new Map(
    [...(await db.execute<{ id: string; name: string }>(sql`SELECT id, name FROM customers WHERE id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`))].map((r) => [r.id, r.name]),
  );
  const today = belgradeDate(now);
  const payments: RecentPayment[] = ids.map((id) => {
    const f = found.get(id)!;
    const open = (bySnap.get(last.id) ?? [])
      .filter((l) => l.customerId === id)
      .map((l) => ({ invoiceNumber: l.invoiceNumber, issuedOn: l.issuedOn, dueOn: l.dueOn ?? null, amount: l.amount, paid: null, remaining: l.remaining, daysOverdue: daysOverdue(l.dueOn ?? null, today), note: null }))
      .sort((a, b) => String(a.dueOn ?? "9").localeCompare(String(b.dueOn ?? "9")));
    return {
      customerId: id,
      customerName: names.get(id) ?? "—",
      paidTotal: f.paidTotal,
      paid: f.invoices,
      remainingTotal: open.reduce((s, l) => s + l.remaining, 0),
      overdueTotal: open.filter((l) => (l.daysOverdue ?? 0) > 0).reduce((s, l) => s + l.remaining, 0),
      open,
    };
  });
  payments.sort((a, b) => String(b.paid[0]?.seenOn ?? "").localeCompare(String(a.paid[0]?.seenOn ?? "")) || b.paidTotal - a.paidTotal);
  return { since: snaps[0].created_at, payments };
}

/**
 * Stavke poslednjeg snimka za starost duga (2026-12-01): komercijalista = tabela iz koje je
 * stavka. Ko ne vidi sve kupce dobija samo stavke svojih (povezanih) kupaca; vlasnik i
 * kancelarija i nepovezane redove, pod nazivom iz tabele.
 */
export async function agingLines(viewer: PortalUser) {
  const last = await latestSnapshot();
  if (!last) return { snapshot: null, lines: [] as AgingLine[] };
  const rows = await snapshotAgingRows(viewer, sql`l.snapshot_id = ${last.id}::uuid`);
  return { snapshot: last, lines: rows.map((r) => ({ rep: r.rep, customerKey: r.customerKey, customerName: r.customerName, customerId: r.customerId, dueOn: r.dueOn, remaining: r.remaining })) };
}

export type AgingLine = { rep: string; customerKey: string; customerName: string; customerId: string | null; dueOn: string | null; remaining: number };

async function snapshotAgingRows(viewer: PortalUser, where: ReturnType<typeof sql>) {
  const scope = await resolveLedgerScope(viewer);
  if (scope.customerIds !== null && scope.customerIds.length === 0) return [];
  const inScope = scope.customerIds === null ? sql`true` : sql`${EFFECTIVE} IN (${sql.join(scope.customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const rows = await getDb().execute<{ sid: string; created: string; day: string; rep: string | null; cid: string | null; cname: string | null; label: string; lkey: string | null; due: string | null; rem: string }>(sql`
    SELECT s.id AS sid, s.created_at::text AS created, (s.created_at AT TIME ZONE 'Europe/Belgrade')::date::text AS day, l.source_label AS rep, c.id AS cid, c.name AS cname,
           l.customer_label AS label, l.label_key AS lkey, l.due_on::text AS due, l.remaining::text AS rem
      FROM receivable_lines l ${LINKS} LEFT JOIN customers c ON c.id = ${EFFECTIVE}
      JOIN receivable_snapshots s ON s.id = l.snapshot_id
     WHERE ${where} AND ${inScope} AND ${await notOldDebt()}`);
  return [...rows].map((r) => ({
    snapshotId: r.sid,
    createdAt: r.created,
    day: r.day,
    rep: r.rep ?? "Tabela",
    customerKey: r.cid ?? `n:${r.lkey ?? r.label}`,
    customerName: r.cname ?? r.label,
    customerId: r.cid,
    dueOn: r.due,
    remaining: Number(r.rem),
  }));
}

/**
 * Svi snimci u opsegu korisnika, po danu (Beograd): za svaki dan poslednji snimak tog dana.
 * Za kretanje duga (`debtTrend`).
 */
export async function agingSnapshots(viewer: PortalUser) {
  const rows = await snapshotAgingRows(viewer, sql`true`);
  const snaps = new Map<string, { day: string; createdAt: string; lines: { dueOn: string | null; remaining: number }[] }>();
  for (const r of rows) {
    let e = snaps.get(r.snapshotId);
    if (!e) snaps.set(r.snapshotId, (e = { day: r.day, createdAt: r.createdAt, lines: [] }));
    e.lines.push({ dueOn: r.dueOn, remaining: r.remaining });
  }
  const byDay = new Map<string, { createdAt: string; lines: { dueOn: string | null; remaining: number }[] }>();
  for (const s of snaps.values()) {
    const cur = byDay.get(s.day);
    if (!cur || cur.createdAt < s.createdAt) byDay.set(s.day, s);
  }
  return [...byDay.entries()].map(([day, s]) => ({ day, lines: s.lines }));
}

/**
 * Snimci tabele dugovanja u opsegu korisnika i uplate viđene snimak po snimak (`paymentEvents`).
 * Zajedničko za Naplatu i Plaćanja „Od početka“.
 */
async function scopedPaymentEvents(scope: { customerIds: string[] | null }) {
  const db = getDb();
  const snapRows = [
    ...(await db.execute<{ id: string; created: string; day: string }>(sql`
      SELECT id, created_at::text AS created, (created_at AT TIME ZONE 'Europe/Belgrade')::date::text AS day
        FROM receivable_snapshots ORDER BY created_at, id`)),
  ];
  if (!snapRows.length) return null;
  const inScope = scope.customerIds === null ? sql`true` : sql`${EFFECTIVE} IN (${sql.join(scope.customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const [lines, labels] = await Promise.all([
    db.execute<{ sid: string; cid: string | null; cname: string | null; label: string; lkey: string | null; rep: string | null; inv: string | null; issued: string | null; amount: string | null; rem: string }>(sql`
      SELECT l.snapshot_id AS sid, c.id AS cid, c.name AS cname, l.customer_label AS label, l.label_key AS lkey, l.source_label AS rep,
             l.invoice_number AS inv, l.issued_on::text AS issued, l.amount::text, l.remaining::text AS rem
        FROM receivable_lines l ${LINKS} LEFT JOIN customers c ON c.id = ${EFFECTIVE}
       WHERE ${inScope} AND ${await notOldDebt()}`),
    // Tabele pročitane u svakom snimku — za CEO snimak, ne samo opseg (inače bi „tabela nedostaje“ bila lažna).
    db.execute<{ sid: string; rep: string }>(sql`SELECT DISTINCT snapshot_id AS sid, source_label AS rep FROM receivable_lines WHERE source_label IS NOT NULL`),
  ]);
  const snaps = new Map(snapRows.map((s) => [s.id, { id: s.id, day: s.day, createdAt: s.created, lines: [] as Parameters<typeof paymentEvents>[0][number]["lines"], labels: [] as string[] }]));
  for (const r of labels) snaps.get(r.sid)?.labels.push(r.rep);
  for (const r of lines) {
    snaps.get(r.sid)?.lines.push({
      customerId: r.cid,
      customerKey: r.cid ?? `n:${r.lkey ?? r.label}`,
      customerName: r.cname ?? r.label,
      sourceLabel: r.rep,
      invoiceNumber: r.inv,
      issuedOn: r.issued,
      amount: r.amount === null ? null : Number(r.amount),
      remaining: Number(r.rem),
    });
  }
  const events = paymentEvents([...snaps.values()]);
  return { snapRows, snaps, events };
}

/**
 * Plaćanja „Od početka“ (2026-12-21, zahtev vlasnika): svi kupci koji su platili od prvog snimka
 * tabele dugovanja do danas, sa danom svake uplate i onim što im je ostalo. Snimak po snimak, kao
 * Naplata — pa se broje i fakture izdate posle prvog snimka. Komercijalista vidi samo svoje kupce.
 */
export async function paymentsSinceStart(viewer: PortalUser, now = new Date()): Promise<{ since: string | null; payments: RecentPayment[] }> {
  const last = await latestSnapshot();
  if (!last) return { since: null, payments: [] };
  const scope = await resolveLedgerScope(viewer);
  if (scope.customerIds !== null && scope.customerIds.length === 0) return { since: null, payments: [] };
  const tracked = await scopedPaymentEvents(scope);
  if (!tracked) return { since: null, payments: [] };
  const since = tracked.snapRows[0].created;
  const found = paymentsByCustomerFromEvents(tracked.events);
  if (!found.size) return { since, payments: [] };
  const ids = [...found.keys()];
  const db = getDb();
  const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const [names, openRows] = await Promise.all([
    db.execute<{ id: string; name: string }>(sql`SELECT id, name FROM customers WHERE id IN (${idList})`),
    db.execute<{ customer_id: string; inv: string | null; issued: string | null; due: string | null; amount: string | null; rem: string }>(sql`
      SELECT ${EFFECTIVE} AS customer_id, l.invoice_number AS inv, l.issued_on::text AS issued, l.due_on::text AS due, l.amount::text, l.remaining::text AS rem
        FROM receivable_lines l ${LINKS}
       WHERE l.snapshot_id = ${last.id}::uuid AND ${EFFECTIVE} IN (${idList}) AND ${await notOldDebt()}`),
  ]);
  const nameOf = new Map([...names].map((r) => [r.id, r.name]));
  const today = belgradeDate(now);
  const openBy = new Map<string, DebtLine[]>();
  for (const r of openRows) {
    const list = openBy.get(r.customer_id) ?? [];
    list.push({ invoiceNumber: r.inv, issuedOn: r.issued, dueOn: r.due, amount: r.amount === null ? null : Number(r.amount), paid: null, remaining: Number(r.rem), daysOverdue: daysOverdue(r.due, today), note: null });
    openBy.set(r.customer_id, list);
  }
  const payments: RecentPayment[] = ids.map((id) => {
    const f = found.get(id)!;
    const open = (openBy.get(id) ?? []).sort((a, b) => String(a.dueOn ?? "9").localeCompare(String(b.dueOn ?? "9")));
    return {
      customerId: id,
      customerName: nameOf.get(id) ?? "—",
      paidTotal: f.paidTotal,
      paid: f.invoices,
      remainingTotal: open.reduce((s, l) => s + l.remaining, 0),
      overdueTotal: open.filter((l) => (l.daysOverdue ?? 0) > 0).reduce((s, l) => s + l.remaining, 0),
      open,
    };
  });
  payments.sort((a, b) => String(b.paid[0]?.seenOn ?? "").localeCompare(String(a.paid[0]?.seenOn ?? "")) || b.paidTotal - a.paidTotal);
  return { since, payments };
}

/**
 * Naplata (2026-12-01): sve uplate viđene kroz snimke tabela (`paymentEvents`) i fakturisano
 * (sa PDV-om, kao u tabelama) po danu i komercijalisti. Komercijalista fakture = tabela u kojoj
 * je kupac u poslednjem snimku; kupac kog nema ni u jednoj tabeli ide pod „Van tabela“.
 * Komercijalista vidi samo svoje (povezane) kupce.
 */
export async function collectionsData(viewer: PortalUser, opts: { onlyCustomers?: string[] } = {}) {
  const full = await resolveLedgerScope(viewer);
  // `onlyCustomers` sme samo da SUZI opseg korisnika (izabran komercijalista), nikad da ga proširi.
  const only = opts.onlyCustomers;
  const scope = only ? { customerIds: full.customerIds === null ? only : full.customerIds.filter((id) => only.includes(id)) } : full;
  const empty = { firstDay: null, events: [], invoiced: [], debtByDay: [] as { day: string; total: number }[] };
  if (scope.customerIds !== null && scope.customerIds.length === 0) return empty;
  const db = getDb();
  const tracked = await scopedPaymentEvents(scope);
  if (!tracked) return empty;
  const { snapRows, snaps, events } = tracked;
  const firstDay = snapRows[0].day;
  // Stanje duga (u opsegu) po danu: poslednji snimak tog dana.
  const debtByDay = new Map<string, number>();
  for (const sn of snaps.values()) debtByDay.set(sn.day, Math.round(sn.lines.reduce((t, l) => t + l.remaining, 0) * 100) / 100);
  const last = snapRows[snapRows.length - 1].id;

  const invScope = scope.customerIds === null ? sql`true` : sql`i.customer_id IN (${sql.join(scope.customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`;
  const invoiced = [
    ...(await db.execute<{ day: string; rep: string; amount: string }>(sql`
      WITH sheet AS (
        SELECT DISTINCT ON (customer_id) customer_id, source_label FROM (
          SELECT ${EFFECTIVE} AS customer_id, l.source_label FROM receivable_lines l ${LINKS} WHERE l.snapshot_id = ${last}::uuid
          UNION ALL
          SELECT coalesce(k.customer_id, l.customer_id), l.source_label FROM receivable_sheet_customers l ${LINKS} WHERE l.snapshot_id = ${last}::uuid
        ) x WHERE customer_id IS NOT NULL ORDER BY customer_id, source_label
      )
      SELECT i.issued_on::text AS day, coalesce(sh.source_label, 'Van tabela') AS rep, sum(i.total_amount)::text AS amount
        FROM invoices i LEFT JOIN sheet sh ON sh.customer_id = i.customer_id
       WHERE i.issued_on >= ${firstDay}::date AND ${invScope} AND ${notReversedCondition("i")}
         AND NOT EXISTS (SELECT 1 FROM source_documents sd WHERE sd.invoice_id = i.id AND NOT (sd.revision_status = 'original' AND sd.manual_review <> 'pending'))
       GROUP BY 1, 2`)),
  ].map((r) => ({ day: r.day, rep: r.rep, amount: Number(r.amount) }));
  return { firstDay, events, invoiced, debtByDay: [...debtByDay.entries()].map(([day, total]) => ({ day, total })) };
}
