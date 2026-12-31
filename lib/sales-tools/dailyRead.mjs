/**
 * Dnevno čitanje tabela dugovanja (2026-12-31, zahtev vlasnika) — čista logika, bez baze.
 *
 * Tabela se inače čita kad neko otvori ekran. Bez dnevnog čitanja dan bez otvaranja pravi raspon
 * umesto tačnog dana uplate (`paymentDay`). Pokreće ga javljanje kancelarijskog računara (na svakih
 * sat vremena, radnim danima), pa neuspelo čitanje samo čeka sledeće javljanje.
 *
 * Čita se posle 13 h, kada su jutarnji upisi kancelarije gotovi. Dovoljna je jedna provera posle tog
 * sata, svejedno da li ju je pokrenuo računar ili nečije otvaranje ekrana.
 */

import { jeRadniDan } from "../../connector/src/calendar.mjs";
import { lokalnoVreme } from "../../connector/src/schedule.mjs";

export const DAILY_READ_HOUR = 13;

/** @param {{ now: Date, checkedAt: string | null }} input `checkedAt` = poslednja provera tabele */
export function dailyReadDue({ now, checkedAt }) {
  const local = lokalnoVreme(now);
  if (local.sat < DAILY_READ_HOUR || !jeRadniDan(local.datum)) return false;
  if (!checkedAt) return true;
  const last = lokalnoVreme(new Date(checkedAt));
  return last.datum < local.datum || (last.datum === local.datum && last.sat < DAILY_READ_HOUR);
}
