/**
 * Postojeći nazivi artikala sa šifrom zalepljenom za litražu („40-405L“ → „40-40 5L“).
 * Novi uvozi već upisuju ispravljen naziv (lib/catalog/articleName.mjs); ova skripta
 * ispravlja ono što je upisano ranije.
 *
 *   DATABASE_URL=<baza> npx tsx scripts/ops/article-names.mts            # probni prolaz, samo čita
 *   DATABASE_URL=<baza> npx tsx scripts/ops/article-names.mts --primeni  # upis + trag u audit_log
 *
 * Upis u Production samo uz izričito odobrenje vlasnika. Stavke faktura
 * (`invoice_lines.description`) se ne diraju — one su tekst dokumenta.
 */
import postgres from "postgres";
import { normalizeArticleName } from "../../lib/catalog/articleName.mjs";

const apply = process.argv.includes("--primeni");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("Nedostaje DATABASE_URL.");

const sql = postgres(url, { max: 1, prepare: false });
try {
  const rows = await sql<{ id: string; code: string; name: string }[]>`SELECT id, code, name FROM articles ORDER BY code`;
  const changes = rows
    .map((r) => ({ ...r, next: normalizeArticleName(r.name) }))
    .filter((r) => r.next && r.next !== r.name && r.next.replace(/\s+/g, " ") !== r.name.replace(/\s+/g, " ").trim());
  for (const c of changes) console.log(`${c.code}\t${c.name}\t→\t${c.next}`);
  console.log(`\nartikala: ${rows.length}, za ispravku: ${changes.length}${apply ? "" : " (probni prolaz — ništa nije upisano)"}`);

  if (apply && changes.length) {
    await sql.begin(async (tx) => {
      for (const c of changes) {
        const updated = await tx`UPDATE articles SET name = ${c.next}, updated_at = now() WHERE id = ${c.id} AND name = ${c.name}`;
        if (updated.count !== 1) throw new Error(`Naziv artikla ${c.code} se promenio u međuvremenu — ništa nije upisano.`);
        await tx`
          INSERT INTO audit_log (actor_user_id, actor_kind, actor_label, action, entity_type, entity_id, entity_label, value_before, value_after, reason)
          VALUES (NULL, 'system', 'Komandna linija (article-names)', 'Ispravljen naziv artikla', 'Artikal', ${c.id}, ${c.code},
                  ${tx.json({ name: c.name })}, ${tx.json({ name: c.next })},
                  'BizniSoft naziv sa šifrom zalepljenom za litražu (vlasnik 2026-12-08)')`;
      }
    });
    console.log(`upisano: ${changes.length}`);
  }
} finally {
  await sql.end();
}
