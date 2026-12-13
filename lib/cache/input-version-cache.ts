import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

/**
 * Keš teških čitanja koja zavise samo od potvrđenog ulaza prodaje.
 *
 * Zašto: Neon Free plan ima 5 GB mesečnog prenosa iz baze. Ekrani rabata i
 * „Za razgovor“ su pri SVAKOM otvaranju vukli sve potvrđene stavke faktura
 * (~82.000 redova, 10–19 MB po otvaranju), iako se taj ulaz menja samo kad
 * stigne nov uvoz (jednom dnevno) — 30. 11. 2026. kvota je potrošena i portal
 * je pao za prijavljene.
 *
 * Rezultat se čuva u memoriji instance funkcije i važi dok se ne promeni
 * OTISAK ulaza (jedan red iz baze) i najduže `MAX_AGE_MS`. Otisak pokriva sve
 * što menja `recommendation_input_lines` i profile kupaca: nove i izmenjene
 * dokumente i fakture, storna, aktivan obračun preporuka, „Ne uzima više“ i
 * odluke „van programa“.
 * Pravila rabata i cenovnici se NE keširaju — pozivaoci ih čitaju sveže.
 */

const MAX_AGE_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 200;
/** Otisak se ne čita češće od ovoga ni pri nizu zahteva. */
const VERSION_TTL_MS = 15 * 1000;

type Entry = { version: string; at: number; value: Promise<unknown> };
const entries = new Map<string, Entry>();
let versionMemo: { at: number; value: Promise<string> } | null = null;

async function readInputVersion(): Promise<string> {
  const [r] = [
    ...(await getDb().execute<{ v: string }>(sql`
      SELECT concat_ws('|',
        (SELECT count(*) FROM recommendation_input_lines),
        (SELECT max(greatest(created_at, updated_at))::text FROM source_documents),
        (SELECT max(updated_at)::text FROM invoices),
        (SELECT count(*) FROM invoice_reversals),
        (SELECT id::text FROM recommendation_runs WHERE is_active ORDER BY finished_at DESC NULLS LAST LIMIT 1),
        (SELECT count(*)::text || ':' || coalesce(max(greatest(created_at, coalesce(revoked_at, created_at)))::text, '')
           FROM customer_article_dismissals),
        (SELECT count(*) FROM articles_out_of_programme),
        (SELECT count(*) FROM article_programme_decisions)
      ) AS v`)),
  ];
  return r?.v ?? "";
}

/** Otisak ulaza; deli se među zahtevima u kratkom prozoru da se ne čita pri svakom pozivu. */
export function inputVersion(now = Date.now()): Promise<string> {
  if (versionMemo && now - versionMemo.at < VERSION_TTL_MS) return versionMemo.value;
  const value = readInputVersion();
  versionMemo = { at: now, value };
  value.catch(() => {
    if (versionMemo?.value === value) versionMemo = null;
  });
  return value;
}

/**
 * Vraća keširan rezultat `load()` za `key` dok je otisak ulaza isti.
 * `key` mora sadržati SVE od čega rezultat zavisi (opseg kupaca, datum, filtere).
 */
export async function cachedByInputVersion<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const version = await inputVersion(now);
  const hit = entries.get(key);
  if (hit && hit.version === version && now - hit.at < MAX_AGE_MS) return hit.value as Promise<T>;

  const value = load();
  entries.delete(key);
  entries.set(key, { version, at: now, value });
  value.catch(() => {
    if (entries.get(key)?.value === value) entries.delete(key);
  });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return value;
}

/** Ključ opsega kupaca: `null` = svi, inače sortiran spisak. */
export function scopeKey(customerIds: readonly string[] | null): string {
  return customerIds === null ? "*" : [...customerIds].sort().join(",");
}

/** Samo za testove. */
export function clearInputVersionCache() {
  entries.clear();
  versionMemo = null;
}
