/**
 * Računica početnog ekrana vlasnika — čiste funkcije, bez baze.
 * Datumi su ISO dani („2026-12-30“); „danas“ uvek daje pozivalac.
 */

const DAY = 86_400_000;

/** @param {string} iso @param {number} days */
export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Poslednjih `length` dana zaključno sa danas i isto toliko dana pre toga. @param {string} today */
export function comparedPeriods(today, length = 30) {
  const from = addDays(today, 1 - length);
  return {
    current: { from, to: today },
    previous: { from: addDays(from, -length), to: addDays(from, -1) },
  };
}

/** @typedef {{ day: string, net: number, invoiceCount: number }} DayTotal */

/** @param {readonly DayTotal[]} days @param {{ from: string, to: string }} range */
export function sumRange(days, { from, to }) {
  let net = 0;
  let invoiceCount = 0;
  for (const d of days) {
    if (d.day < from || d.day > to) continue;
    net += d.net;
    invoiceCount += d.invoiceCount;
  }
  return { net: Math.round(net * 100) / 100, invoiceCount };
}

/**
 * Uzastopni periodi od po 7 dana; poslednji se završava danas, pa nijedan nije nepotpun.
 * @param {readonly DayTotal[]} days @param {string} today
 */
export function weekBuckets(days, today, count = 12) {
  return Array.from({ length: count }, (_, i) => {
    const to = addDays(today, -7 * (count - 1 - i));
    const from = addDays(to, -6);
    return { from, to, ...sumRange(days, { from, to }) };
  });
}

/** Prva „okrugla“ vrednost iznad najveće, za vrh ose. @param {number} max */
export function axisTop(max) {
  if (!(max > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((k) => k * unit >= max) ?? 10) * unit;
}

/**
 * Napredak ka mesečnom cilju. Procena kraja meseca se daje tek posle 7 dana:
 * pre toga jedna veća faktura pomera procenu više nego što vredi.
 * @param {{ sold: number, goal: number, today: string }} input
 */
export function goalProgress({ sold, goal, today }) {
  const [y, m, day] = today.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = daysInMonth - day;
  const projected = day >= 7 ? Math.round((sold / day) * daysInMonth) : null;
  return {
    percent: Math.floor((sold / goal) * 100),
    projected,
    left: Math.max(0, goal - sold),
    daysLeft,
    reached: sold >= goal,
  };
}

/**
 * Upisan cilj: ceo iznos, sa ili bez razdvajača hiljada. `null` = neispravno.
 * @param {string} text
 */
export function parseGoal(text) {
  const clean = String(text ?? "").replace(/RSD|USD|\$|\s/gi, "");
  const pattern = /^\d{1,3}(\.\d{3})+$|^\d+$/;
  if (!pattern.test(clean)) return null;
  const n = Number(clean.replace(/[.,]/g, ""));
  return n > 0 && n <= 1e12 ? n : null;
}

/** @typedef {{ customerId: string | null, label: string, net: number }} CustomerTotal */

/**
 * Kupci kod kojih je promet najviše opao u odnosu na prethodni period, po iznosu.
 * Kupac koji ovog puta nije kupio ništa ulazi sa nulom.
 * @param {readonly CustomerTotal[]} current @param {readonly CustomerTotal[]} previous
 */
export function biggestDrops(current, previous, limit = 5) {
  const now = new Map(current.map((r) => [r.customerId, r.net]));
  return previous
    .map((r) => ({ customerId: r.customerId, label: r.label, previous: r.net, current: now.get(r.customerId) ?? 0 }))
    .filter((r) => r.previous > 0 && r.current < r.previous)
    .sort((a, b) => a.current - a.previous - (b.current - b.previous) || a.label.localeCompare(b.label, "sr"))
    .slice(0, limit);
}
