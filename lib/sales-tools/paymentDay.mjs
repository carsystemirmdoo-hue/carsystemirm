/**
 * Dan uplate iz tabele dugovanja (2026-12-31, zahtev vlasnika) — čista logika, bez baze.
 *
 * Kancelarija svakog radnog dana upisuje uplate PRETHODNOG radnog dana. Zato promena viđena danas
 * znači uplatu prethodnog radnog dana (ponedeljkom petak; praznici se preskaču), a ne današnju.
 *
 * Portal tabelu čita samo kad radi i kad ga neko otvori. Ako je između dve provere prošlo više
 * upisa kancelarije (npr. sajt nije radio), tačan dan se ne zna: `paidFrom` je najraniji mogući
 * dan, a `paidOn` poslednji. Kada je dan jasan, `paidFrom` je null.
 */

import { dodajDana, jeRadniDan } from "../../connector/src/calendar.mjs";

/** Isti dan ako je radni, inače poslednji radni dan pre njega. @param {string} iso */
export function workdayOnOrBefore(iso) {
  let d = iso;
  while (!jeRadniDan(d)) d = dodajDana(d, -1);
  return d;
}

/** Radni dan pre datog dana. @param {string} iso */
export const previousWorkday = (iso) => workdayOnOrBefore(dodajDana(iso, -1));

/**
 * @param {{ seenDay: string, checkedDay: string, issuedOn?: string | null }} input
 *   `seenDay` = dan snimka u kome je promena viđena; `checkedDay` = dan poslednje provere pre toga
 *   (kada promene još nije bilo); uplata se ne stavlja pre datuma fakture.
 * @returns {{ paidOn: string, paidFrom: string | null }}
 */
export function paymentDay({ seenDay, checkedDay, issuedOn = null }) {
  const notBeforeInvoice = (/** @type {string} */ d) => (issuedOn && issuedOn > d && issuedOn <= seenDay ? issuedOn : d);
  const paidOn = notBeforeInvoice(previousWorkday(workdayOnOrBefore(seenDay)));
  // Upis na dan poslednje provere je već viđen; prvi neviđeni upis nosi uplate tog dana.
  const earliest = notBeforeInvoice(workdayOnOrBefore(checkedDay));
  return { paidOn, paidFrom: earliest < paidOn ? earliest : null };
}
