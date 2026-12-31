/*
 * Lager na kraju meseca (0070; odluka vlasnika 2026-12-31).
 *
 * 1. `stock_import_lines.vp_price`: VP cena iz izveštaja lagera, samo kada izveštaj izričito kaže da je
 *    veleprodajna (kolona „VP Cena“ ili „Vrsta cene: Veleprodajna“). Nabavna cena, vrednosti i %RuC
 *    se i dalje ne čuvaju. Stavke uvoza i dalje čisti pravilo čuvanja (4 poslednja snimka).
 * 2. `stock_month_end`: stanje svakog meseca, trajno (ne briše se). Mesec = poslednji dan meseca.
 *    - potvrda uvoza upisuje svoj mesec: noviji (ili isti) datum stanja zamenjuje stariji, pa je
 *      snimak meseca poslednji potvrđen lager u tom mesecu (`snapshot_date` kaže od kog je dana);
 *    - istorijski izvoz „Stanje zaliha“ na poslednji dan ranijeg meseca upisuje samo taj mesec.
 *    Zamena meseca ide samo kroz ograničen postupak `stock_month_end_replace` (aplikacija nema DELETE).
 * 3. Popuna: meseci čiji je poslednji potvrđeni uvoz još sa stavkama dobijaju snimak (bez VP cene,
 *    jer je ranije nije bilo).
 */
ALTER TABLE "stock_import_lines" ADD COLUMN IF NOT EXISTS "vp_price" numeric(14, 2);
--> statement-breakpoint
ALTER TABLE "stock_import_lines" DROP CONSTRAINT IF EXISTS "stock_import_lines_vp_price_check";
--> statement-breakpoint
ALTER TABLE "stock_import_lines" ADD CONSTRAINT "stock_import_lines_vp_price_check" CHECK ("vp_price" IS NULL OR "vp_price" >= 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_month_end" (
  "month" date NOT NULL,
  "code_key" text NOT NULL,
  "snapshot_date" date NOT NULL,
  "source_code" text NOT NULL,
  "name" text NOT NULL DEFAULT '',
  "quantity" numeric(14, 3),
  "vp_price" numeric(14, 2),
  "import_id" uuid NOT NULL REFERENCES "stock_imports"("id") ON DELETE RESTRICT,
  "source" text NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "stock_month_end_pk" PRIMARY KEY ("month", "code_key"),
  CONSTRAINT "stock_month_end_month_check" CHECK ("month" = (date_trunc('month', "month") + interval '1 month - 1 day')::date),
  CONSTRAINT "stock_month_end_date_check" CHECK ("snapshot_date" <= "month" AND date_trunc('month', "snapshot_date") = date_trunc('month', "month")),
  CONSTRAINT "stock_month_end_source_check" CHECK ("source" IN ('potvrda', 'istorija')),
  CONSTRAINT "stock_month_end_price_check" CHECK ("vp_price" IS NULL OR "vp_price" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_month_end_import_idx" ON "stock_month_end" ("import_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "stock_month_end_replace"(p_import uuid, p_source text)
RETURNS TABLE ("month" date, "written" integer, "replaced" boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_date date;
  v_status text;
  v_month date;
  v_existing date;
  v_count integer := 0;
BEGIN
  IF p_source NOT IN ('potvrda', 'istorija') THEN
    RAISE EXCEPTION 'nepoznat izvor snimka: %', p_source;
  END IF;
  SELECT i.stock_date, i.status::text INTO v_date, v_status FROM stock_imports i WHERE i.id = p_import;
  IF v_date IS NULL THEN
    RAISE EXCEPTION 'uvoz ne postoji ili nema datum stanja';
  END IF;
  v_month := (date_trunc('month', v_date) + interval '1 month - 1 day')::date;
  IF p_source = 'potvrda' AND v_status <> 'potvrdjeno' THEN
    RAISE EXCEPTION 'snimak potvrde samo iz potvrđenog uvoza';
  END IF;
  IF p_source = 'istorija' AND (v_status <> 'pregled' OR v_date <> v_month) THEN
    RAISE EXCEPTION 'istorijski snimak samo iz nepotvrđenog izvoza na poslednji dan meseca';
  END IF;
  -- Mesec se menja jedan po jedan (potvrde i istorijski izvozi istog meseca idu redom).
  PERFORM pg_advisory_xact_lock(hashtext('stock_month_end'), (v_month - date '2000-01-01'));
  SELECT max(e.snapshot_date) INTO v_existing FROM stock_month_end e WHERE e.month = v_month;
  -- Stariji datum stanja ne zamenjuje noviji snimak istog meseca.
  IF v_existing IS NOT NULL AND v_date < v_existing THEN
    RETURN QUERY SELECT v_month, 0, false;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stock_import_lines l WHERE l.import_id = p_import) THEN
    RAISE EXCEPTION 'stavke uvoza su uklonjene po pravilu čuvanja';
  END IF;
  DELETE FROM stock_month_end e WHERE e.month = v_month;
  INSERT INTO stock_month_end ("month", code_key, snapshot_date, source_code, name, quantity, vp_price, import_id, source)
  SELECT DISTINCT ON (l.code_key) v_month, l.code_key, v_date, l.source_code, l.name, l.quantity, l.vp_price, p_import, p_source
    FROM stock_import_lines l
   WHERE l.import_id = p_import AND l.code_key IS NOT NULL
   ORDER BY l.code_key, l.line_no;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN QUERY SELECT v_month, v_count, v_existing IS NOT NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "stock_month_end_replace"(uuid, text) FROM PUBLIC;
--> statement-breakpoint
-- Popuna: poslednji potvrđen uvoz svakog meseca čije stavke još postoje.
SELECT stock_month_end_replace(x.id, 'potvrda')
  FROM (
    SELECT DISTINCT ON (date_trunc('month', i.stock_date)) i.id
      FROM stock_imports i
     WHERE i.status = 'potvrdjeno' AND i.stock_date IS NOT NULL AND i.lines_purged_at IS NULL
       AND EXISTS (SELECT 1 FROM stock_import_lines l WHERE l.import_id = i.id)
     ORDER BY date_trunc('month', i.stock_date), i.stock_date DESC, i.decided_at DESC
  ) x;
