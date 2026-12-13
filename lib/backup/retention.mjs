/**
 * Politika čuvanja šifrovanih kopija baze VAN GitHub-a.
 *
 * Dva pravila, oba moraju da važe:
 *  1. Rok (politika privatnosti, odeljak 4): kopija starija od `maxAgeMonths`
 *     kalendarskih meseci (podrazumevano 12) se BRIŠE, bez izuzetka — ni
 *     najnovija, ni mesečna ne ostaju posle roka.
 *  2. Unutar roka se zadržava: poslednjih `daily` dana (po jedna, najnovija u
 *     danu), poslednjih `weekly` ISO nedelja i poslednjih `monthly` meseci
 *     (najnovija u periodu). Kopija zadržana po bilo kom pravilu ostaje, a
 *     najnovija kopija u roku se nikad ne briše.
 *
 * GitHub artefakti su samo prolazni (7 dana u toku posla).
 * PDF objekti imaju svoje pravilo roka — vidi `planPdfRetention` u `pdfIndex.mjs`.
 */

export const MAX_AGE_MONTHS = 12;
export const DEFAULT_RETENTION = Object.freeze({ daily: 14, weekly: 8, monthly: 12, maxAgeMonths: MAX_AGE_MONTHS });

/** Granica roka: isti trenutak `months` kalendarskih meseci ranije (UTC). Starije od granice se briše. */
export function retentionCutoff(now = new Date(), months = MAX_AGE_MONTHS) {
  if (!Number.isInteger(months) || months < 1 || months > MAX_AGE_MONTHS) throw new Error(`Rok čuvanja mora biti 1–${MAX_AGE_MONTHS} meseci.`);
  const d = new Date(now);
  if (Number.isNaN(d.getTime())) throw new Error("Neispravno trenutno vreme.");
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  // Isti dan u mesecu, ili poslednji dan kraćeg meseca (31. 3. → 28/29. 2.).
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.toISOString();
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}

/**
 * @param {{ id: string, createdAt: string }[]} backups
 * @param {Partial<typeof DEFAULT_RETENTION>} policy
 * @param {Date | string} now trenutak od kog se meri rok
 * @returns {{ keep: string[], remove: string[], expired: string[], cutoff: string, reasons: Record<string, string[]> }}
 */
export function planRetention(backups, policy = DEFAULT_RETENTION, now = new Date()) {
  const p = { ...DEFAULT_RETENTION, ...policy };
  const cutoff = retentionCutoff(now, p.maxAgeMonths);
  const cutoffMs = Date.parse(cutoff);
  const sorted = [...backups].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const isExpired = (b) => {
    const t = Date.parse(b.createdAt);
    // Nečitljiv datum se ne briše automatski (ne može se dokazati da je istekao).
    return Number.isFinite(t) && t < cutoffMs;
  };
  const expired = sorted.filter(isExpired).map((b) => b.id);
  const live = sorted.filter((b) => !isExpired(b));
  const reasons = {};
  const mark = (id, why) => (reasons[id] ??= []).push(why);
  const pick = (keyOf, limit, label) => {
    const seen = new Set();
    for (const b of live) {
      const k = keyOf(new Date(b.createdAt));
      if (seen.has(k)) continue;
      if (seen.size >= limit) break;
      seen.add(k);
      mark(b.id, `${label} ${k}`);
    }
  };
  pick((d) => d.toISOString().slice(0, 10), p.daily, "dnevna");
  pick(isoWeek, p.weekly, "nedeljna");
  pick((d) => d.toISOString().slice(0, 7), p.monthly, "mesečna");
  if (live[0]) mark(live[0].id, "najnovija");
  const keep = live.filter((b) => reasons[b.id]).map((b) => b.id);
  const remove = sorted.filter((b) => !reasons[b.id]).map((b) => b.id);
  return { keep, remove, expired, cutoff, reasons };
}
