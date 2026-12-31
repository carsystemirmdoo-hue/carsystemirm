/**
 * Period podeljen na dane, nedelje ili mesece, za grafikon prometa. Čiste funkcije.
 * Datumi su ISO dani; obe granice su uključene.
 */
import { addDays, sumRange } from "./ownerOverview.mjs";

/** @typedef {import("./ownerOverview.mjs").DayTotal} DayTotal */
/** @typedef {"dan"|"nedelja"|"mesec"} TrendUnit */
/** @typedef {{ from: string, to: string, net: number, invoiceCount: number }} TrendBucket */

/** @param {string} from @param {string} to broj dana, obe granice uključene */
export function dayCount(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Do mesec dana po danima, do pola godine po nedeljama, duže po mesecima. @param {string} from @param {string} to @returns {TrendUnit} */
export function trendUnit(from, to) {
  const n = dayCount(from, to);
  return n <= 31 ? "dan" : n <= 190 ? "nedelja" : "mesec";
}

/**
 * Granice delova perioda. Nedelje se broje unazad od kraja, pa je poslednja uvek puna;
 * meseci su kalendarski, a prvi i poslednji se seku na granice perioda.
 * @param {string} from @param {string} to @param {TrendUnit} unit
 * @returns {{ from: string, to: string }[]}
 */
export function trendRanges(from, to, unit) {
  const out = [];
  if (from > to) return out;
  if (unit === "mesec") {
    let start = from;
    while (start <= to) {
      const [y, m] = start.split("-").map(Number);
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      out.push({ from: start, to: end < to ? end : to });
      start = addDays(end, 1);
    }
    return out;
  }
  const step = unit === "nedelja" ? 7 : 1;
  for (let end = to; end >= from; end = addDays(end, -step)) {
    const start = addDays(end, 1 - step);
    out.unshift({ from: start < from ? from : start, to: end });
  }
  return out;
}

/** @param {readonly DayTotal[]} days @param {{ from: string, to: string }[]} ranges @returns {TrendBucket[]} */
export function fillRanges(days, ranges) {
  return ranges.map((r) => ({ ...r, ...sumRange(days, r) }));
}

/**
 * Isti delovi pomereni unazad za `shift` dana. `null` ako ranijih podataka nema
 * od samog početka: polovično poređenje bi lagalo.
 * `tolerance`: koliko dana posle početka sme da bude prva faktura (praznici, vikend).
 * @param {readonly DayTotal[]} days @param {{ from: string, to: string }[]} ranges @param {number} shift @param {number} [tolerance]
 */
export function earlierRanges(days, ranges, shift, tolerance = 3) {
  if (!ranges.length || !days.length) return null;
  const moved = ranges.map((r) => ({ from: addDays(r.from, -shift), to: addDays(r.to, -shift) }));
  const first = days.reduce((min, d) => (d.day < min ? d.day : min), days[0].day);
  // Nekoliko dana tolerancije: prvi dan perioda ne mora imati fakturu.
  if (first > addDays(moved[0].from, tolerance)) return null;
  return fillRanges(days, moved);
}
