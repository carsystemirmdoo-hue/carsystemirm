import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { brandOf } from "@/lib/procurement/suggest.mjs";
import { loadArticleGroups } from "@/lib/sales/article-groups";
import { categoryFromName, groupLabel, UNSORTED } from "@/lib/sales/articleCategory.mjs";
import { compareMonthEnd, type MonthEndLine } from "@/lib/stock/monthEnd.mjs";

/**
 * Lager na kraju meseca (0070): spisak sačuvanih meseci i poređenje VP vrednosti dva meseca
 * po brendu ili grupi proizvoda. Samo čitanje; pre migracije 0070 vraća `null`.
 */

export type MonthEndMonth = { month: string; snapshotDate: string; source: "potvrda" | "istorija"; lines: number; priced: number; value: number };

async function ready(): Promise<boolean> {
  const [row] = [...(await getDb().execute<{ ok: boolean }>(sql`SELECT to_regclass('public.stock_month_end') IS NOT NULL AS ok`))];
  return Boolean(row?.ok);
}

export async function listMonthEnds(): Promise<MonthEndMonth[] | null> {
  if (!(await ready())) return null;
  const rows = await getDb().execute<{ month: string; snapshot_date: string; source: string; lines: number; priced: number; value: string | null }>(sql`
    SELECT month::text AS month, max(snapshot_date)::text AS snapshot_date, min(source) AS source, count(*)::int AS lines,
           count(vp_price)::int AS priced, sum(coalesce(quantity, 0) * vp_price)::text AS value
      FROM stock_month_end GROUP BY month ORDER BY month DESC`);
  return [...rows].map((r) => ({
    month: r.month,
    snapshotDate: r.snapshot_date,
    source: r.source === "istorija" ? "istorija" : "potvrda",
    lines: r.lines,
    priced: r.priced,
    value: Math.round(Number(r.value ?? 0) * 100) / 100,
  }));
}

type Line = MonthEndLine & { articleId: string | null };

async function monthLines(month: string): Promise<Line[]> {
  const rows = await getDb().execute<{ code_key: string; name: string; quantity: string | null; vp_price: string | null; article_id: string | null }>(sql`
    SELECT e.code_key, e.name, e.quantity::text AS quantity, e.vp_price::text AS vp_price,
           (SELECT a.id::text FROM articles a WHERE regexp_replace(a.code, '^0+(?=[0-9])', '') = e.code_key ORDER BY a.code LIMIT 1) AS article_id
      FROM stock_month_end e WHERE e.month = ${month}::date`);
  return [...rows].map((r) => ({
    codeKey: r.code_key,
    name: r.name,
    quantity: r.quantity === null ? null : Number(r.quantity),
    vpPrice: r.vp_price === null ? null : Number(r.vp_price),
    articleId: r.article_id,
  }));
}

export type MonthEndView = "brend" | "grupa";

export async function monthEndComparison(month: string, compare: string | null, view: MonthEndView) {
  const [now, before] = await Promise.all([monthLines(month), compare ? monthLines(compare) : Promise.resolve(null)]);
  const groups = view === "grupa" ? await loadArticleGroups() : null;
  const groupOf = (l: MonthEndLine) => {
    if (view === "brend") {
      const b = brandOf(l.name, null);
      return { key: b, label: b };
    }
    const id = (l as Line).articleId;
    const slug = (id ? groups?.get(id)?.group : null) ?? categoryFromName(l.name) ?? UNSORTED.slug;
    return { key: slug, label: groupLabel(slug) };
  };
  return compareMonthEnd(now, before && before.length ? before : null, groupOf);
}
