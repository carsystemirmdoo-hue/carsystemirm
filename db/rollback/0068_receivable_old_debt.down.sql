/*
 * Povratni postupak za 0068_receivable_old_debt. Ručno, vlasnikom baze, posle povratka koda.
 * Oznake „stari dug“ su odluka vlasnika: ako postoje, postupak staje.
 */
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM receivable_old_debt) THEN
    RAISE EXCEPTION 'oznake „stari dug“ postoje — povratak 0068 bi ih brisao; prekinuto';
  END IF;
END $$;
DROP TABLE IF EXISTS "receivable_old_debt";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1794405600000;
COMMIT;
