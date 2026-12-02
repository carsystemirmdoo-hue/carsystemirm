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

/**
 * Kupci u padu i koncentracija prometa (2026-12-02, korak 5 pregleda za vlasnika).
 *
 * Isti presek kao `yearOverYear`: 1.1.–DD.MM. ove godine naspram istog perioda lani.
 *   - „U padu“ = kupio lani do preseka (neto > 0), a ove godine manje; ređa se po iznosu pada.
 *     „Prestao“ = ove godine do preseka ništa (neto ≤ 0).
 *   - Koncentracija = udeo prvih 10 / 20 kupaca u neto prometu i koliko kupaca čini 80 %
 *     prometa; računa se samo nad kupcima sa pozitivnim neto prometom.
 * @param {(DayRow & { customerName?: string })[]} rows
 * @param {{ cutoff: string, top?: number }} opts
 */
export function customerTrends(rows, { cutoff, top = 25 }) {
  const currentYear = Number(cutoff.slice(0, 4));
  const cutMd = cutoff.slice(5, 10);
  /** @type {Map<string, { name: string, rep: string, repDay: string, cur: number, prev: number, lastDay: string | null }>} */
  const map = new Map();
  for (const row of rows) {
    if (row.day > cutoff) continue;
    const y = Number(row.day.slice(0, 4));
    let c = map.get(row.customerId);
    if (!c) map.set(row.customerId, (c = { name: row.customerName || "—", rep: row.rep, repDay: "", cur: 0, prev: 0, lastDay: null }));
    if (row.customerName) c.name = row.customerName;
    // Komercijalista sa poslednje fakture (u tekućoj ili prošloj godini).
    if (row.day >= c.repDay) {
      c.rep = row.rep;
      c.repDay = row.day;
    }
    if (row.gross > 0 && (!c.lastDay || row.day > c.lastDay)) c.lastDay = row.day;
    if (row.day.slice(5, 10) > cutMd) continue;
    if (y === currentYear) c.cur += row.net;
    else if (y === currentYear - 1) c.prev += row.net;
  }

  const list = [...map.entries()].map(([customerId, c]) => ({
    customerId,
    name: c.name,
    rep: c.rep,
    current: r2(c.cur),
    previous: r2(c.prev),
    diff: r2(c.cur - c.prev),
    change: deltaPercent(r2(c.cur), r2(c.prev)),
    stopped: c.prev > 0 && c.cur <= 0,
    lastDay: c.lastDay,
  }));

  const declining = list.filter((c) => c.previous > 0 && c.diff < 0);
  declining.sort((a, b) => a.diff - b.diff || a.name.localeCompare(b.name, "sr"));
  const growing = list.filter((c) => c.diff > 0);

  /** @param {number[]} values */
  const concentration = (values) => {
    const pos = values.filter((v) => v > 0).sort((a, b) => b - a);
    const total = pos.reduce((s, v) => s + v, 0);
    if (!(total > 0)) return { total: 0, customers: 0, top10: null, top20: null, for80: null };
    const share = (/** @type {number} */ n) => Math.round((pos.slice(0, n).reduce((s, v) => s + v, 0) / total) * 1000) / 10;
    let run = 0;
    let for80 = 0;
    for (const v of pos) {
      run += v;
      for80 += 1;
      if (run >= total * 0.8) break;
    }
    return { total: r2(total), customers: pos.length, top10: share(10), top20: share(20), for80 };
  };

  const topNow = [...list].filter((c) => c.current > 0).sort((a, b) => b.current - a.current).slice(0, 10);
  const totalNow = list.reduce((s, c) => s + Math.max(0, c.current), 0);

  return {
    cutoff,
    declining: declining.slice(0, top),
    decliningCount: declining.length,
    stoppedCount: declining.filter((c) => c.stopped).length,
    decliningSum: r2(declining.reduce((s, c) => s + c.diff, 0)),
    growingCount: growing.length,
    growingSum: r2(growing.reduce((s, c) => s + c.diff, 0)),
    concentration: {
      current: concentration(list.map((c) => c.current)),
      previous: concentration(list.map((c) => c.previous)),
    },
    top10: topNow.map((c) => ({ ...c, share: totalNow > 0 ? Math.round((c.current / totalNow) * 1000) / 10 : null })),
  };
}
