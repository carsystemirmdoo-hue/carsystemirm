/**
 * Poređenje prodaje po godinama (2026-12-01, zahtev vlasnika) — čista logika, bez baze.
 *
 * Ulaz su zbirovi po danu × komercijalista × kupac (neto, prodato posle rabata, VP vrednost).
 * „Do danas“ znači isti kalendarski presek u svakoj godini: 1.1.–DD.MM. Tako se tekuća,
 * nezavršena godina poredi sa istim brojem dana prošle godine, a ne sa celom prošlom godinom.
 *
 * Promena u % je `null` kada osnova ne postoji (0 ili nema podataka) — nikada 0 % ni ∞.
 */
import { deltaPercent } from "./totals.mjs";

/**
 * @typedef {{ day: string, rep: string, customerId: string, net: number, gross: number, listValue: number }} DayRow
 * @typedef {{ net: number, gross: number, listValue: number, customers: Set<string> }} Acc
 */

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/** @returns {Acc} */
const acc = () => ({ net: 0, gross: 0, listValue: 0, customers: new Set() });

/** @param {Acc} a @param {DayRow} row */
function add(a, row) {
  a.net += row.net;
  a.gross += row.gross;
  a.listValue += row.listValue;
  if (row.gross > 0) a.customers.add(row.customerId);
}

/** Prosečan rabat (0–100) na VP vrednost prodatog; bez VP vrednosti `null`. */
export function rebateShare(/** @type {{ gross: number, listValue: number }} */ a) {
  if (!(a.listValue > 0)) return null;
  return Math.round((Math.max(0, a.listValue - a.gross) / a.listValue) * 1000) / 10;
}

/** @param {Acc} a */
function out(a) {
  return { net: r2(a.net), gross: r2(a.gross), listValue: r2(a.listValue), customers: a.customers.size, rebate: rebateShare(a) };
}

/**
 * @param {DayRow[]} rows
 * @param {{ cutoff: string }} opts `cutoff` = poslednji dan preseka „do danas“, YYYY-MM-DD
 */
export function yearOverYear(rows, { cutoff }) {
  const currentYear = Number(cutoff.slice(0, 4));
  const cutMd = cutoff.slice(5, 10);
  const cutMonth = Number(cutoff.slice(5, 7));

  /** @type {Map<number, { ytd: Acc, full: Acc, months: Acc[], mtd: Acc }>} */
  const years = new Map();
  /** @type {Map<string, Map<number, { ytd: Acc, full: Acc }>>} */
  const reps = new Map();

  const yearOf = (/** @type {number} */ y) => {
    let e = years.get(y);
    if (!e) {
      e = { ytd: acc(), full: acc(), months: Array.from({ length: 12 }, acc), mtd: acc() };
      years.set(y, e);
    }
    return e;
  };

  for (const row of rows) {
    const y = Number(row.day.slice(0, 4));
    if (!Number.isFinite(y) || y > currentYear || row.day > cutoff) continue;
    const md = row.day.slice(5, 10);
    const m = Number(row.day.slice(5, 7));
    const inYtd = md <= cutMd;
    const e = yearOf(y);
    add(e.full, row);
    add(e.months[m - 1], row);
    if (inYtd) add(e.ytd, row);
    if (inYtd && m === cutMonth) add(e.mtd, row);

    let byYear = reps.get(row.rep);
    if (!byYear) reps.set(row.rep, (byYear = new Map()));
    let re = byYear.get(y);
    if (!re) byYear.set(y, (re = { ytd: acc(), full: acc() }));
    add(re.full, row);
    if (inYtd) add(re.ytd, row);
  }

  const list = [...years.keys()].sort((a, b) => a - b);
  if (!list.includes(currentYear)) list.push(currentYear);
  const firstYear = list[0];
  const allYears = [];
  for (let y = firstYear; y <= currentYear; y++) allYears.push(y);
  for (const y of allYears) yearOf(y);

  const byYear = allYears.map((y) => {
    const e = /** @type {NonNullable<ReturnType<typeof years.get>>} */ (years.get(y));
    const p = years.get(y - 1);
    const ytd = out(e.ytd);
    const full = out(e.full);
    return {
      year: y,
      complete: y < currentYear,
      ytd,
      full,
      ytdChange: p ? deltaPercent(ytd.net, r2(p.ytd.net)) : null,
      fullChange: p && y < currentYear ? deltaPercent(full.net, r2(p.full.net)) : null,
    };
  });

  const prev = years.get(currentYear - 1);
  const cur = /** @type {NonNullable<ReturnType<typeof years.get>>} */ (years.get(currentYear));

  // Kupci: kupili lani do danas, a ove godine do danas nisu (i obrnuto).
  const lost = prev ? [...prev.ytd.customers].filter((c) => !cur.ytd.customers.has(c)).length : null;
  const gained = prev ? [...cur.ytd.customers].filter((c) => !prev.ytd.customers.has(c)).length : null;

  const months = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const values = allYears.map((y) => r2(/** @type {any} */ (years.get(y)).months[i].net));
    const curNet = cur.months[i].net;
    const prevNet = prev ? prev.months[i].net : 0;
    const future = m > cutMonth;
    const partial = m === cutMonth;
    return {
      month: m,
      values,
      future,
      partial,
      // Tekući mesec se poredi sa istim brojem dana lani; budući meseci se ne porede.
      change: future || !prev
        ? null
        : partial
          ? deltaPercent(r2(cur.mtd.net), r2(prev.mtd.net))
          : deltaPercent(r2(curNet), r2(prevNet)),
    };
  });

  const repRows = [...reps.entries()].map(([rep, ys]) => {
    const c = ys.get(currentYear);
    const p = ys.get(currentYear - 1);
    const ytd = c ? out(c.ytd) : out(acc());
    const prevYtd = p ? out(p.ytd) : out(acc());
    const lostRep = p ? [...p.ytd.customers].filter((id) => !(c?.ytd.customers.has(id))).length : 0;
    return {
      rep,
      ytd,
      prevYtd,
      change: deltaPercent(ytd.net, prevYtd.net),
      lostCustomers: lostRep,
      years: allYears.map((y) => {
        const e = ys.get(y);
        return { year: y, ytd: e ? r2(e.ytd.net) : 0, full: e ? r2(e.full.net) : 0 };
      }),
    };
  });
  repRows.sort((a, b) => b.ytd.net - a.ytd.net || b.prevYtd.net - a.prevYtd.net || a.rep.localeCompare(b.rep, "sr"));

  return {
    cutoff,
    currentYear,
    years: allYears,
    byYear,
    monthToDate: {
      month: cutMonth,
      current: r2(cur.mtd.net),
      previous: prev ? r2(prev.mtd.net) : null,
      change: prev ? deltaPercent(r2(cur.mtd.net), r2(prev.mtd.net)) : null,
    },
    customers: { current: cur.ytd.customers.size, previous: prev ? prev.ytd.customers.size : null, lost, gained },
    months,
    reps: repRows,
  };
}
