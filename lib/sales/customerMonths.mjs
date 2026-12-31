/**
 * Promet kupaca po mesecima za komercijalistu (2026-12-31, zahtev vlasnika): svaki komercijalista
 * vidi SVOJE kupce — koliko su kupili u izabranom periodu (cela godina, mesec ili od–do), po
 * mesecima i naspram istog perioda prethodne godine — i to preuzima u Excel.
 * Opseg kupaca je u upitu (`loadCustomerMonths`); ovde je samo računica.
 */
import { compareRange } from "./compareRange.mjs";
import { deltaPercent } from "./totals.mjs";

export const MESECI_KRATKO = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const lastDay = (/** @type {number} */ y, /** @type {number} */ m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const dmy = (/** @type {string} */ iso) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.${iso.slice(0, 4)}.`;

/**
 * Period iz adrese: `od`+`do` (datumi) imaju prednost, pa `mesec` (1–12) izabrane godine, pa cela godina.
 * Tekuća godina i tekući mesec idu do danas, da poređenje sa prošlom godinom bude za isti broj dana.
 * @param {{ year: number, today: string, month?: string | null, od?: string | null, do?: string | null }} input
 * @returns {{ from: string, to: string, previous: { from: string, to: string }, label: string, previousLabel: string, kind: "godina" | "mesec" | "raspon", month: number | null }}
 */
export function customerPeriod({ year, today, month, od, do: doDate }) {
  const cap = (/** @type {string} */ d) => (d > today ? today : d);
  let from;
  let to;
  /** @type {"godina" | "mesec" | "raspon"} */
  let kind = "godina";
  let m = null;
  if (od && doDate && DAY.test(od) && DAY.test(doDate) && od <= doDate) {
    [from, to, kind] = [od, cap(doDate), "raspon"];
    if (to < from) to = from;
  } else if (month && /^(?:[1-9]|1[0-2])$/.test(month)) {
    m = Number(month);
    [from, to, kind] = [`${year}-${String(m).padStart(2, "0")}-01`, cap(lastDay(year, m)), "mesec"];
    if (to < from) to = from;
  } else {
    [from, to] = [`${year}-01-01`, cap(`${year}-12-31`)];
  }
  const previous = compareRange(from, to, "godina") ?? { from, to };
  const label = `${dmy(from)} – ${dmy(to)}`;
  const previousLabel = `${dmy(previous.from)} – ${dmy(previous.to)}`;
  return { from, to, previous, label, previousLabel, kind, month: m };
}

/** Ključevi meseci („2026-03“) od `from` do `to`, uključivo. */
export function monthKeys(/** @type {string} */ from, /** @type {string} */ to) {
  const keys = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endKey = to.slice(0, 7);
  for (let guard = 0; guard < 240; guard += 1) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    keys.push(key);
    if (key >= endKey) break;
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return keys;
}

export const monthLabel = (/** @type {string} */ key) => `${MESECI_KRATKO[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/**
 * @typedef {{ customerId: string, name: string, month: string | null, current: number, previous: number }} CustomerMonthRow
 *   `month` je mesec tekućeg perioda; red sa `month: null` nosi samo prethodni period.
 * @param {readonly CustomerMonthRow[]} rows
 * @param {readonly string[]} keys
 */
export function customerMonthTable(rows, keys) {
  /** @type {Map<string, { customerId: string, name: string, months: Map<string, number>, total: number, previous: number }>} */
  const byCustomer = new Map();
  for (const r of rows) {
    const c = byCustomer.get(r.customerId) ?? { customerId: r.customerId, name: r.name, months: new Map(), total: 0, previous: 0 };
    if (r.month) {
      c.months.set(r.month, (c.months.get(r.month) ?? 0) + r.current);
      c.total += r.current;
    }
    c.previous += r.previous;
    byCustomer.set(r.customerId, c);
  }
  const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
  const customers = [...byCustomer.values()]
    .map((c) => ({
      customerId: c.customerId,
      name: c.name,
      cells: keys.map((k) => r2(c.months.get(k) ?? 0)),
      total: r2(c.total),
      previous: r2(c.previous),
      change: c.previous > 0 ? deltaPercent(r2(c.total), r2(c.previous)) : null,
    }))
    .filter((c) => c.total !== 0 || c.previous !== 0)
    .sort((a, b) => b.total - a.total || b.previous - a.previous || a.name.localeCompare(b.name, "sr"));
  const total = r2(customers.reduce((s, c) => s + c.total, 0));
  const previous = r2(customers.reduce((s, c) => s + c.previous, 0));
  return {
    customers,
    totals: {
      cells: keys.map((_, i) => r2(customers.reduce((s, c) => s + c.cells[i], 0))),
      total,
      previous,
      change: previous > 0 ? deltaPercent(total, previous) : null,
    },
  };
}

/**
 * Kolone i redovi za izvoz (isti `toXlsx`/`toCsv` kao ostali izveštaji): iznosi su celi dinari.
 * @param {ReturnType<typeof customerMonthTable>} table @param {readonly string[]} keys
 * @param {{ label: string, previousLabel: string }} period
 */
export function customerMonthReport(table, keys, period) {
  const months = keys.length > 1;
  const whole = (/** @type {number} */ n) => Math.round(n);
  const pct = (/** @type {number | null} */ n) => (n === null ? "—" : n);
  return {
    columns: [
      "Kupac",
      // Nazivi bez „prodaja“: toXlsx tada prikazuje cele dinare (1.234), kao kolone meseci.
      `Ukupno ${period.label}`,
      `Prošle godine ${period.previousLabel}`,
      "Promena %",
      ...(months ? keys.map(monthLabel) : []),
    ],
    rows: [
      ...table.customers.map((c) => [c.name, whole(c.total), whole(c.previous), pct(c.change), ...(months ? c.cells.map(whole) : [])]),
      ["UKUPNO", whole(table.totals.total), whole(table.totals.previous), pct(table.totals.change), ...(months ? table.totals.cells.map(whole) : [])],
    ],
  };
}
