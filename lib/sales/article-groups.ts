import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { getCarsystemProductBySlug } from "@/lib/carsystem-data";
import { getProductCategorySlug } from "@/lib/product-taxonomy";
import { classifyArticles, subKey } from "@/lib/sales/articleCategory.mjs";

/**
 * Grupa (kategorija sajta) i podgrupa (brend) za svaki artikal — `articleCategory.mjs`.
 * Analitika ga traži više puta po zahtevu (tekući period, poređenje, izbor), pa se čuva
 * kratko u memoriji; nov artikal iz uvoza dobija grupu najkasnije za minut.
 */
const TTL_MS = 60_000;
let memo: { at: number; value: Promise<Map<string, { group: string; sub: string }>> } | null = null;

export function loadArticleGroups(): Promise<Map<string, { group: string; sub: string }>> {
  if (memo && Date.now() - memo.at < TTL_MS) return memo.value;
  const value = classify().catch((error) => {
    memo = null;
    throw error;
  });
  memo = { at: Date.now(), value };
  return value;
}

async function classify(): Promise<Map<string, { group: string; sub: string }>> {
  const rows = await getDb().execute<{ id: string; name: string; brand: string | null; slug: string | null }>(sql`
    SELECT a.id::text AS id, a.name, a.brand,
           (SELECT m.catalog_product_slug FROM article_catalog_mappings m
             WHERE m.article_id = a.id AND m.status = 'mapped' AND m.catalog_product_slug IS NOT NULL
             LIMIT 1) AS slug
      FROM articles a`);
  return classifyArticles(
    [...rows].map((r) => {
      const product = r.slug ? getCarsystemProductBySlug(r.slug) : undefined;
      return { id: r.id, name: r.name, brand: r.brand, catalogCategory: product ? (getProductCategorySlug(product) ?? null) : null };
    }),
  );
}

/** Mapa ID artikla → ključ grupe ili podgrupe, za upit (`jsonb ->> article_id`). */
export async function articleGroupKeys(level: "grupe" | "podgrupe"): Promise<Record<string, string>> {
  const groups = await loadArticleGroups();
  const out: Record<string, string> = {};
  for (const [id, g] of groups) out[id] = level === "grupe" ? g.group : subKey(g.group, g.sub);
  return out;
}
