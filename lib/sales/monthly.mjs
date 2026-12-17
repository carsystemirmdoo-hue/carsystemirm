/**
 * Prodaja i naplata po mesecu (2026-12-17, zahtev vlasnika) — čista računica, bez baze.
 *
 * Prodaja = neto posle rabata, BEZ PDV-a (isti broj kao Analitika i Prodaja po godinama).
 * Fakturisano = iznos faktura SA PDV-om, jer se uplata poredi sa onim što kupac duguje.
 * Naplaćeno postoji tek od prvog snimka tabela dugovanja; meseci pre toga su `null`, nikad 0.
 */
import { deltaPercent } from "./totals.mjs";

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * @param {{ day: string, net: number, invoiced: number }[]} days zbirovi po danu za `year` i `year - 1`
 * @param {{ month: string, from: string, paid: number, invoiced: number, ratio: number | null }[]} collections iz `collectionsByMonth`
 * @param {{ year: number, today: string }} opts
 */
export function monthlyOverview(days, collections, { year, today }) {
  const current = Number(today.slice(0, 4)) === year;
  const lastMonth = current ? Number(today.slice(5, 7)) : 12;
  const todayMd = today.slice(5, 10);
  const cur = Array.from({ length: 12 }, () => ({ net: 0, invoiced: 0 }));
  const prev = Array.from({ length: 12 }, () => 0);
  let hasPrev = false;
  for (const d of days) {
    const y = Number(d.day.slice(0, 4));
    const m = Number(d.day.slice(5, 7)) - 1;
    if (y === year && d.day <= today) {
      cur[m].net += d.net;
      cur[m].invoiced += d.invoiced;
    } else if (y === year - 1) {
      hasPrev = true;
      // Tekuća godina se poredi sa istim delom prošle (tekući mesec: isti broj dana).
      if (!current || d.day.slice(5, 10) <= todayMd) prev[m] += d.net;
    }
  }
  const paidOf = new Map(collections.map((c) => [c.month, c]));
  const months = [];
  for (let i = 0; i < lastMonth; i++) {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    const c = paidOf.get(key);
    months.push({
      key,
      month: i + 1,
      partial: current && i + 1 === lastMonth,
      net: r2(cur[i].net),
      previous: hasPrev ? r2(prev[i]) : null,
      change: hasPrev ? deltaPercent(r2(cur[i].net), r2(prev[i])) : null,
      invoiced: r2(cur[i].invoiced),
      paid: c ? c.paid : null,
      // Nepun prvi mesec snimaka: procenat je prema fakturisanom od istog dana.
      paidFrom: c && c.from.slice(8, 10) !== "01" ? c.from : null,
      ratio: c ? c.ratio : null,
    });
  }
  const net = r2(months.reduce((s, m) => s + m.net, 0));
  const previous = hasPrev ? r2(months.reduce((s, m) => s + (m.previous ?? 0), 0)) : null;
  const inYear = collections.filter((c) => c.month.startsWith(`${year}-`));
  const paid = inYear.length ? r2(inYear.reduce((s, c) => s + c.paid, 0)) : null;
  const base = inYear.reduce((s, c) => s + c.invoiced, 0);
  return {
    months,
    total: {
      net,
      previous,
      change: previous === null ? null : deltaPercent(net, previous),
      invoiced: r2(months.reduce((s, m) => s + m.invoiced, 0)),
      paid,
      ratio: paid !== null && base > 0 ? Math.round((paid / base) * 1000) / 10 : null,
    },
  };
}

/**
 * Tabela „po komercijalistima“: red = komercijalista, kolona = mesec (izabrana i prethodna godina).
 * Redosled po prometu izabrane godine; „Bez komercijaliste“ je uvek poslednji.
 * @param {{ repId: string | null, rep: string, month: number, current: number, previous: number }[]} rows
 * @param {number[]} months meseci koji se prikazuju (1–12)
 */
export function repMonthTable(rows, months) {
  /** @type {Map<string, { repId: string | null, rep: string, cells: Map<number, { current: number, previous: number }> }>} */
  const m = new Map();
  for (const r of rows) {
    const key = r.repId ?? "bez";
    const e = m.get(key) ?? { repId: r.repId, rep: r.rep, cells: new Map() };
    e.cells.set(r.month, { current: r.current, previous: r.previous });
    m.set(key, e);
  }
  return [...m.values()]
    .map((e) => {
      const cells = months.map((month) => {
        const c = e.cells.get(month) ?? { current: 0, previous: 0 };
        return { month, current: r2(c.current), previous: r2(c.previous), change: deltaPercent(r2(c.current), r2(c.previous)) };
      });
      const current = r2(cells.reduce((s, c) => s + c.current, 0));
      const previous = r2(cells.reduce((s, c) => s + c.previous, 0));
      return { repId: e.repId, rep: e.rep, cells, current, previous, change: deltaPercent(current, previous) };
    })
    .filter((e) => e.current !== 0 || e.previous !== 0)
    .sort((a, b) => Number(a.repId === null) - Number(b.repId === null) || b.current - a.current || a.rep.localeCompare(b.rep, "sr"));
}
