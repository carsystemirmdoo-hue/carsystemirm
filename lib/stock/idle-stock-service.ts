import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { notReversedCondition } from "@/lib/ledger/effective-invoice";
import { groupKeysFor } from "@/lib/pricing/rebateTable.mjs";
import { brandOf } from "@/lib/procurement/suggest.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { splitPhones } from "@/lib/sales-tools/customerDesk.mjs";
import { groupStockKey, isIdle, isNewStock, MIN_IDLE_MONTHS } from "./idleStock.mjs";
import { isOutOfProgrammeBrand, searchHaystack } from "./lagerSearch.mjs";
import { internalStockQuantities } from "./stock-import-service";

/**
 * Roba koja stoji (2026-12-17, zahtev vlasnika): šta leži na lageru bez prodaje, koliko vredi
 * i ko je to ranije kupovao.
 *
 * Stanje je iz važećeg snimka lagera. Prodaja su fakture koje važe za promet (bez storniranih i
 * spornih), bez zbirnih ispravki cene; povrat robe umanjuje količinu. Artikli van programa
 * (3M, sia…) se OVDE prikazuju, sa oznakom — sa ostalih ekrana su sklonjeni, a ovo je mesto na
 * kom vlasnik traži čega treba da se reši.
 */

export type IdleRow = {
  id: string;
  code: string;
  name: string;
  brand: string;
  /** Linija proizvoda iz naziva (CS F19, BASLAC 35-M…) — ista podela kao tabela rabata. */
  group: string;
  unit: string | null;
  stock: number;
  /** Osnovna VP cena bez PDV-a; null = nema je u cenovniku. */
  price: number | null;
  value: number | null;
  lastSaleOn: string | null;
  sold12: number;
  soldTotal: number;
  buyers: number;
  outOfProgramme: boolean;
  isNew: boolean;
  /** Poslednji dan kada je stanje poraslo (istorija lagera od 13.11.2026). */
  arrivedOn: string | null;
  hay: string;
};

export type IdleStock = {
  today: string;
  stockDate: string | null;
  /** Prva faktura u portalu — „nikad prodato“ znači od tog dana. */
  salesSince: string | null;
  /** Artikala na stanju ukupno i njihova VP vrednost (za udeo). */
  inStock: number;
  inStockValue: number;
  /**
   * VP vrednost CELOG lagera po grupi (`brend|grupa`), i robe koja se prodaje — za udeo
   * „koliko od lagera grupe stoji“.
   */
  stockValueByGroup: Record<string, number>;
  /** Šifre sa lagera bez veze sa šifarnikom: prodaja im se ne zna, pa nisu u spisku. */
  unlinked: number;
  rows: IdleRow[];
};

const SOLD_KINDS = sql`i.document_kind::text IN ('faktura', 'povrat_robe')`;
const COUNTS = sql`${notReversedCondition("i")} AND NOT EXISTS (
  SELECT 1 FROM source_documents sd WHERE sd.invoice_id = i.id AND NOT (sd.revision_status = 'original' AND sd.manual_review <> 'pending'))`;
const SIGNED = sql`CASE WHEN il.line_amount < 0 THEN -abs(il.quantity) ELSE abs(il.quantity) END`;
const round2 = (n: number) => Math.round(n * 100) / 100;

export async function loadIdleStock(now = new Date()): Promise<IdleStock> {
  const today = belgradeDate(now);
  const db = getDb();
  const [stock, arts, sales, since, history] = await Promise.all([
    internalStockQuantities(),
    db.execute<{ id: string; code: string; name: string; brand: string | null; unit: string | null; price: string | null; oop: boolean }>(sql`
      SELECT a.id, a.code, a.name, a.brand, a.unit,
             (SELECT b.net_price::text FROM article_base_prices b
               WHERE b.article_id = a.id AND b.valid_from <= ${today}::date
               ORDER BY b.valid_from DESC, b.created_at DESC LIMIT 1) AS price,
             EXISTS (SELECT 1 FROM articles_out_of_programme o WHERE o.article_id = a.id) AS oop
        FROM articles a`),
    db.execute<{ id: string; last: string | null; s12: string; total: string; buyers: number }>(sql`
      SELECT il.article_id AS id,
             max(i.issued_on) FILTER (WHERE il.line_amount >= 0)::text AS last,
             coalesce(sum(${SIGNED}) FILTER (WHERE i.issued_on > ${today}::date - interval '12 months'), 0)::text AS s12,
             coalesce(sum(${SIGNED}), 0)::text AS total,
             (count(DISTINCT i.customer_id) FILTER (WHERE il.line_amount >= 0))::int AS buyers
        FROM invoice_lines il
        JOIN invoices i ON i.id = il.invoice_id
       WHERE il.article_id IS NOT NULL AND i.issued_on <= ${today}::date AND ${SOLD_KINDS} AND ${COUNTS}
       GROUP BY il.article_id`),
    db.execute<{ since: string | null }>(sql`SELECT min(issued_on)::text AS since FROM invoices`),
    db.execute<{ id: string; first: string; arrived: string | null; since: string }>(sql`
      WITH h AS (
        SELECT code_key, from_date, quantity, min(from_date) OVER () AS since,
               lag(quantity) OVER (PARTITION BY code_key ORDER BY from_date) AS prev
          FROM stock_level_history
      )
      SELECT a.id, min(h.from_date)::text AS first, min(h.since)::text AS since,
             (max(h.from_date) FILTER (WHERE h.quantity > coalesce(h.prev, 0) AND h.from_date > h.since))::text AS arrived
        FROM h JOIN articles a ON h.code_key = regexp_replace(a.code, '^0+(?=[0-9])', '')
       GROUP BY a.id`),
  ]);

  const saleOf = new Map([...sales].map((s) => [s.id, s]));
  const histOf = new Map([...history].map((h) => [h.id, h]));
  const rows: IdleRow[] = [];
  let inStock = 0;
  let inStockValue = 0;
  const stockValueByGroup: Record<string, number> = {};
  for (const a of arts) {
    const q = stock.byArticle.get(a.id);
    if (q === undefined || q === null || q <= 0) continue;
    const price = a.price === null ? null : Number(a.price);
    const value = price === null ? null : round2(price * q);
    inStock += 1;
    inStockValue += value ?? 0;
    const brand = brandOf(a.name, a.brand);
    const group = groupKeysFor({ name: a.name, brand: a.brand }).group;
    const gk = groupStockKey(brand, group);
    stockValueByGroup[gk] = round2((stockValueByGroup[gk] ?? 0) + (value ?? 0));
    const s = saleOf.get(a.id);
    const lastSaleOn = s?.last ?? null;
    if (!isIdle(lastSaleOn, String(MIN_IDLE_MONTHS), today)) continue;
    const h = histOf.get(a.id);
    rows.push({
      id: a.id,
      code: a.code,
      name: a.name,
      brand,
      group,
      unit: a.unit,
      stock: q,
      price,
      value,
      lastSaleOn,
      sold12: Number(s?.s12 ?? 0),
      soldTotal: Number(s?.total ?? 0),
      buyers: s?.buyers ?? 0,
      outOfProgramme: a.oop || isOutOfProgrammeBrand(a),
      isNew: isNewStock({ lastSaleOn, firstSeenOn: h?.first ?? null, historySince: h?.since ?? null, today }),
      arrivedOn: h?.arrived ?? null,
      hay: searchHaystack({ code: a.code, name: a.name, brand, group }),
    });
  }
  rows.sort((x, y) => (y.value ?? -1) - (x.value ?? -1) || x.name.localeCompare(y.name, "sr-Latn", { numeric: true }));
  return {
    today,
    stockDate: stock.snapshot?.stockDate ?? null,
    salesSince: [...since][0]?.since ?? null,
    inStock,
    inStockValue: round2(inStockValue),
    stockValueByGroup,
    unlinked: stock.unlinked.filter((u) => u.quantity !== null && u.quantity > 0).length,
    rows,
  };
}

/** Koliko kupaca prikazuje jedan artikal. */
export const BUYERS_SHOWN = 10;

export type IdleBuyer = {
  customerId: string;
  name: string;
  city: string | null;
  quantity: number;
  purchases: number;
  lastOn: string;
  /** Neto cena po JM sa poslednje fakture tog kupca, posle njegovog rabata, bez PDV-a. */
  lastPrice: number | null;
  /** Poslednja kupovina bilo čega — da se vidi da li je kupac još aktivan. */
  lastAnyOn: string | null;
  contactName: string | null;
  phones: string[];
  reps: string[];
};

/**
 * Kupci koji su uzimali artikal: najviše uzete količine prvo. Ko je sve vratio, nije na spisku.
 * Na ekranu se poziva tek na klik, po jednom artiklu (manje čitanja iz baze).
 */
export async function loadArticleBuyers(articleId: string): Promise<{ total: number; buyers: IdleBuyer[] }> {
  return (await loadBuyersFor([articleId])).get(articleId) ?? { total: 0, buyers: [] };
}

/**
 * Isto za više artikala odjednom (Excel): do `BUYERS_SHOWN` kupaca po artiklu, jednim upitom za
 * kupce i po jednim za poslednju fakturu, kontakte i komercijaliste.
 */
export async function loadBuyersFor(articleIds: readonly string[]): Promise<Map<string, { total: number; buyers: IdleBuyer[] }>> {
  const out = new Map<string, { total: number; buyers: IdleBuyer[] }>();
  if (!articleIds.length) return out;
  const db = getDb();
  const arts = sql.join(articleIds.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = [
    ...(await db.execute<{ article: string; id: string; name: string; city: string | null; qty: string; n: number; last: string; price: string | null; total: number }>(sql`
      SELECT x.article, c.id, c.name, c.city, x.qty::text, x.n, x.last::text, x.price::text, x.total
        FROM (
          SELECT b.*, row_number() OVER (PARTITION BY b.article ORDER BY b.qty DESC, b.last DESC, b.customer_id) AS rn,
                 (count(*) OVER (PARTITION BY b.article))::int AS total
            FROM (
              SELECT il.article_id AS article, i.customer_id, sum(${SIGNED}) AS qty,
                     (count(DISTINCT i.id) FILTER (WHERE il.line_amount >= 0))::int AS n,
                     max(i.issued_on) FILTER (WHERE il.line_amount >= 0) AS last,
                     (array_agg(il.line_amount / il.quantity ORDER BY i.issued_on DESC, il.line_amount DESC)
                       FILTER (WHERE il.line_amount > 0 AND il.quantity > 0))[1] AS price
                FROM invoice_lines il
                JOIN invoices i ON i.id = il.invoice_id
               WHERE il.article_id IN (${arts}) AND ${SOLD_KINDS} AND ${COUNTS}
               GROUP BY il.article_id, i.customer_id
            ) b
           WHERE b.qty > 0 AND b.last IS NOT NULL
        ) x JOIN customers c ON c.id = x.customer_id
       WHERE x.rn <= ${BUYERS_SHOWN}
       ORDER BY x.article, x.rn`)),
  ];
  if (!rows.length) return out;
  const ids = sql.join([...new Set(rows.map((r) => r.id))].map((id) => sql`${id}::uuid`), sql`, `);
  const [any, contacts, cards, reps] = await Promise.all([
    db.execute<{ id: string; last: string }>(sql`
      SELECT i.customer_id AS id, max(i.issued_on)::text AS last FROM invoices i
       WHERE i.customer_id IN (${ids}) AND i.document_kind::text = 'faktura' AND ${COUNTS} GROUP BY 1`),
    db.execute<{ id: string; contact: string | null; phone: string | null; alt: string | null }>(sql`
      SELECT customer_id AS id, contact_name AS contact, phone, phone_alt AS alt FROM customer_sales_contacts WHERE customer_id IN (${ids})`),
    db.execute<{ id: string; phone: string }>(sql`
      SELECT c.id, r.phone_raw AS phone FROM customers c JOIN current_partner_records r ON r.pib = c.pib
       WHERE c.id IN (${ids}) AND r.phone_raw IS NOT NULL`),
    db.execute<{ id: string; name: string }>(sql`
      SELECT a.customer_id AS id, u.name FROM customer_assignments a JOIN users u ON u.id = a.user_id
       WHERE a.customer_id IN (${ids}) AND u.active ORDER BY u.name`),
  ]);
  const anyOf = new Map([...any].map((r) => [r.id, r.last]));
  const contactOf = new Map([...contacts].map((r) => [r.id, r]));
  const cardPhones = new Map<string, string[]>();
  for (const c of cards) cardPhones.set(c.id, [...(cardPhones.get(c.id) ?? []), c.phone]);
  const repsOf = new Map<string, string[]>();
  for (const r of reps) repsOf.set(r.id, [...(repsOf.get(r.id) ?? []), r.name]);
  for (const r of rows) {
    const c = contactOf.get(r.id);
    const phones: string[] = [];
    for (const p of [c?.phone, c?.alt, ...(cardPhones.get(r.id) ?? [])].flatMap((x) => splitPhones(x))) {
      if (!phones.some((y) => y.replace(/\D/g, "") === p.replace(/\D/g, ""))) phones.push(p);
    }
    const entry = out.get(r.article) ?? { total: r.total, buyers: [] };
    entry.buyers.push({
      customerId: r.id,
      name: r.name,
      city: r.city,
      quantity: Number(r.qty),
      purchases: r.n,
      lastOn: r.last,
      lastPrice: r.price === null ? null : round2(Number(r.price)),
      lastAnyOn: anyOf.get(r.id) ?? null,
      contactName: c?.contact ?? null,
      phones: phones.slice(0, 3),
      reps: repsOf.get(r.id) ?? [],
    });
    out.set(r.article, entry);
  }
  return out;
}
