/**
 * Naplaćeno u Analitici (2026-12-31, zahtev vlasnika): druga linija na grafikonu prometa i
 * kolona „Naplaćeno“ po kupcu i po komercijalisti. Čiste funkcije nad uplatama iz
 * `paymentEvents` (tabele dugovanja kancelarije) — portal naplatu zna tek od prvog snimka.
 */

/** @typedef {{ day: string, amount: number, customerId: string | null }} PaidEvent */

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Naplata se ne vezuje za artikal ni brend, a komercijalista sa fakture nije dodela kupca —
 * uz te filtere linija i kolona bi lagale, pa ih nema.
 * @param {{ brand?: string | null, productGroup?: string | null, articleId?: string | null, articleIds?: readonly string[] | null, salespersonId?: string | null, assignedTo?: string | null, onlyNegative?: boolean }} filter
 */
export function paidApplies(filter) {
  return !filter.brand && !filter.productGroup && !filter.articleId && !filter.articleIds && !filter.salespersonId && filter.assignedTo !== "bez" && !filter.onlyNegative;
}

/**
 * Zbir po delu perioda; `null` za deo koji se ceo završio pre početka praćenja.
 * @param {readonly PaidEvent[]} events @param {readonly { from: string, to: string }[]} ranges @param {string} firstDay
 * @returns {(number | null)[]}
 */
export function paidInRanges(events, ranges, firstDay) {
  return ranges.map((r) => {
    if (r.to < firstDay) return null;
    const from = r.from < firstDay ? firstDay : r.from;
    return r2(events.reduce((t, e) => (e.day >= from && e.day <= r.to ? t + e.amount : t), 0));
  });
}

/**
 * Naplaćeno u periodu po ključu reda. `keyOf` vraća ključ reda za kupca (ID kupca, ime
 * komercijaliste); uplata bez povezanog kupca ide pod `fallback`.
 * @param {readonly PaidEvent[]} events @param {{ from: string, to: string }} period
 * @param {(customerId: string) => string | undefined} keyOf @param {string | null} fallback
 */
export function paidByKey(events, { from, to }, keyOf, fallback) {
  /** @type {Map<string, number>} */
  const out = new Map();
  let total = 0;
  for (const e of events) {
    if (e.day < from || e.day > to) continue;
    total += e.amount;
    const key = e.customerId ? (keyOf(e.customerId) ?? fallback) : fallback;
    if (key === null) continue;
    out.set(key, (out.get(key) ?? 0) + e.amount);
  }
  for (const [k, v] of out) out.set(k, r2(v));
  return { byKey: out, total: r2(total) };
}
