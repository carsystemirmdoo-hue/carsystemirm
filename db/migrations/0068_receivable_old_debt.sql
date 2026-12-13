/*
 * 0068 — „stari dug“ u tabelama dugovanja kancelarije (zahtev vlasnika 2026-12-02).
 *
 * Nazivi iz tabela koji su stari dug (kupci koji više ne kupuju, fakture iz 2009–2022) ne ulaze
 * u ukupan dug, „kasni“, naplatu, stop listu ni mesečni izveštaj — prikazuju se odvojeno, sa
 * zbirom. Oznaka ide po `label_key` (isti ključ kao ručna veza 0062), pa važi i za sledeća
 * čitanja tabele. Vlasnik ili kancelarija je mogu skinuti (brisanje reda), uz trag u Aktivnostima.
 */
CREATE TABLE IF NOT EXISTS "receivable_old_debt" (
  "label_key" text PRIMARY KEY,
  "label_example" text NOT NULL,
  "note" text,
  "created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "receivable_old_debt_key_check" CHECK (length(btrim("label_key")) BETWEEN 1 AND 200),
  CONSTRAINT "receivable_old_debt_note_check" CHECK ("note" IS NULL OR length("note") <= 500)
);
