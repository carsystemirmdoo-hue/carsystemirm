/**
 * Mesečni izveštaj vlasniku (2026-12-02, korak 5 pregleda za vlasnika) — čista logika, bez baze.
 *
 * Prvog u mesecu stiže mejl sa prošlim mesecom: prodaja naspram istog meseca lani, godina do
 * kraja meseca naspram lani, po komercijalistima, naplata u mesecu (od 10.11.2026. postoji),
 * dug danas po starosti, koncentracija i kupci u padu. Brojevi se ne računaju ovde — ulaz su
 * rezultati `yearOverYear`, `customerTrends`, `collectionsSummary` i `debtAging`.
 */

const MESECI = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];

const money = (/** @type {number} */ n) => Math.round(n).toLocaleString("sr-Latn-RS");
const esc = (/** @type {unknown} */ s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const dmy = (/** @type {string} */ d) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.${d.slice(0, 4)}.`;
const pct = (/** @type {number | null | undefined} */ n) => (n === null || n === undefined ? "—" : `${n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 1 })} %`);
const change = (/** @type {number | null | undefined} */ n) => (n === null || n === undefined ? "—" : `${n > 0 ? "+" : ""}${pct(n)}`);

/**
 * Mesec o kome se izveštava: prethodni kalendarski mesec u odnosu na `today` (Beograd).
 * @param {string} today YYYY-MM-DD
 */
export function reportMonth(today) {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7)) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  const mm = String(m).padStart(2, "0");
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { year: y, month: m, from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}`, label: `${MESECI[m - 1]} ${y}.` };
}

/**
 * @param {{
 *   period: ReturnType<typeof reportMonth>,
 *   sales: { monthToDate: { current: number, previous: number | null, change: number | null }, byYear: { year: number, ytd: { net: number, customers: number }, ytdChange: number | null }[], reps: { rep: string, ytd: { net: number }, prevYtd: { net: number }, change: number | null, lostCustomers: number }[], customers: { current: number, previous: number | null, lost: number | null, gained: number | null } },
 *   trends: { declining: { name: string, rep: string, previous: number, current: number, diff: number, stopped: boolean }[], decliningCount: number, decliningSum: number, stoppedCount: number, concentration: { current: { top10: number | null, for80: number | null, customers: number }, previous: { top10: number | null } } },
 *   collections: { from: string, to: string, paid: number, invoiced: number, ratio: number | null, payments: number, byRep: { rep: string, paid: number, invoiced: number, ratio: number | null }[] } | null,
 *   debt: { today: string, total: { total: number, overdue: number, overdueShare: number | null, buckets: { d61_90: number, d90: number } } } | null,
 *   baseUrl: string,
 *   invoicesThrough?: string | null,
 * }} input `invoicesThrough` = dan poslednje uvezene fakture; ako je pre kraja meseca, mejl to ističe
 */
export function buildOwnerMonthlyEmail({ period, sales, trends, collections, debt, baseUrl, invoicesThrough = null }) {
  const base = baseUrl.replace(/\/$/, "");
  const cur = sales.byYear[sales.byYear.length - 1];
  const prev = sales.byYear.length > 1 ? sales.byYear[sales.byYear.length - 2] : null;
  const mtd = sales.monthToDate;
  const presek = `1.1.–${dmy(period.to)}`;
  const incomplete = !invoicesThrough || invoicesThrough < period.to;
  const warning = incomplete
    ? `PAŽNJA: fakture su uvezene ${invoicesThrough ? `samo do ${dmy(invoicesThrough)}` : "— nema uvezenih faktura"}, pa prodaja za ${period.label} nije potpuna.`
    : null;
  const subject = `Mesečni pregled — ${period.label} prodaja ${money(mtd.current)} RSD (${change(mtd.change)} u odnosu na lani)${incomplete ? " — nepotpuno" : ""}`;
  const declining = trends.declining.slice(0, 10);

  const text = [
    `MESEČNI PREGLED — ${period.label}`,
    ...(warning ? [warning] : []),
    "",
    "PRODAJA (neto, posle rabata, bez PDV-a)",
    `- ${period.label}: ${money(mtd.current)} RSD; lani isti mesec ${mtd.previous === null ? "—" : `${money(mtd.previous)} RSD`} (${change(mtd.change)})`,
    `- ${cur.year}, ${presek}: ${money(cur.ytd.net)} RSD; lani ${prev ? `${money(prev.ytd.net)} RSD` : "—"} (${change(cur.ytdChange)})`,
    `- Kupaca koji su kupili: ${sales.customers.current}${sales.customers.previous === null ? "" : `, lani ${sales.customers.previous}; ${sales.customers.gained} novih, ${sales.customers.lost} nije kupilo ove godine`}`,
    "",
    `PO KOMERCIJALISTIMA (${presek})`,
    ...sales.reps.map((r) => `- ${r.rep}: ${money(r.ytd.net)} RSD; lani ${money(r.prevYtd.net)} (${change(r.change)}); nije kupilo ${r.lostCustomers}`),
    "",
    ...(collections
      ? [
          `NAPLATA ${dmy(collections.from)}–${dmy(collections.to)} (iz tabela dugovanja kancelarije)`,
          `- Naplaćeno ${money(collections.paid)} RSD (${collections.payments} uplata); fakturisano sa PDV-om ${money(collections.invoiced)} RSD; odnos ${pct(collections.ratio)}`,
          ...collections.byRep.map((r) => `- ${r.rep}: naplaćeno ${money(r.paid)}, fakturisano ${money(r.invoiced)} (${pct(r.ratio)})`),
          "",
        ]
      : []),
    ...(debt
      ? [
          `DUG NA DAN ${dmy(debt.today)}`,
          `- Ukupno ${money(debt.total.total)} RSD; kasni ${money(debt.total.overdue)} RSD (${pct(debt.total.overdueShare)}); preko 60 dana ${money(debt.total.buckets.d61_90 + debt.total.buckets.d90)} RSD, od toga preko 90 dana ${money(debt.total.buckets.d90)} RSD`,
          "",
        ]
      : []),
    "ZAVISNOST OD NAJVEĆIH KUPACA",
    `- Prvih 10 kupaca nosi ${pct(trends.concentration.current.top10)} prometa (lani ${pct(trends.concentration.previous.top10)}); 80 % prometa nosi ${trends.concentration.current.for80 ?? "—"} od ${trends.concentration.current.customers} kupaca`,
    "",
    `KUPCI U PADU (${presek} naspram lani): ${trends.decliningCount} kupaca, ukupno ${money(Math.abs(trends.decliningSum))} RSD manje; ${trends.stoppedCount} ove godine ništa`,
    ...declining.map((c) => `- ${c.name} (${c.rep}): lani ${money(c.previous)}, sada ${money(c.current)} — ${money(c.diff)} RSD${c.stopped ? ", ove godine ništa" : ""}`),
    "",
    `Prodaja po godinama: ${base}/portal/analitika/godine`,
    `Naplata: ${base}/portal/placanja/naplata`,
    `Dug po starosti: ${base}/portal/dugovanja/starost`,
  ].join("\n");

  const th = (/** @type {string} */ s, right = false) => `<th style="text-align:${right ? "right" : "left"};padding:6px 8px;border-bottom:2px solid #333">${esc(s)}</th>`;
  const td = (/** @type {string} */ s, right = false) => `<td style="padding:6px 8px;border-bottom:1px solid #ddd${right ? ";text-align:right" : ""}">${s}</td>`;
  const table = (/** @type {string[]} */ head, /** @type {string[][]} */ rows, /** @type {number[]} */ rightCols) =>
    `<table style="border-collapse:collapse;width:100%;font-size:14px"><thead><tr>${head.map((h, i) => th(h, rightCols.includes(i))).join("")}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${r.map((c, i) => td(c, rightCols.includes(i))).join("")}</tr>`).join("") +
    `</tbody></table>`;
  const h2 = (/** @type {string} */ s) => `<h2 style="font-size:16px;margin:22px 0 6px">${esc(s)}</h2>`;
  const p = (/** @type {string} */ s) => `<p style="margin:4px 0">${s}</p>`;
  const link = (/** @type {string} */ path, /** @type {string} */ label) => `<a href="${esc(base + path)}">${esc(label)}</a>`;

  const html =
    `<div style="font-family:Arial,sans-serif;color:#111;max-width:760px">` +
    `<h1 style="font-size:20px;margin:0 0 8px">Mesečni pregled — ${esc(period.label)}</h1>` +
    (warning ? `<p style="margin:8px 0;padding:8px 10px;background:#fff4e5;border:1px solid #e0a800;color:#7a4b00"><b>${esc(warning)}</b></p>` : "") +
    h2("Prodaja (neto, posle rabata, bez PDV-a)") +
    table(
      ["", String(cur.year), String(cur.year - 1), "Promena"],
      [
        [esc(period.label), money(mtd.current), mtd.previous === null ? "—" : money(mtd.previous), esc(change(mtd.change))],
        [esc(presek), money(cur.ytd.net), prev ? money(prev.ytd.net) : "—", esc(change(cur.ytdChange))],
        ["Kupaca koji su kupili", String(sales.customers.current), sales.customers.previous === null ? "—" : String(sales.customers.previous), sales.customers.lost === null ? "—" : esc(`${sales.customers.gained} novih, ${sales.customers.lost} nije kupilo`)],
      ],
      [1, 2],
    ) +
    h2(`Po komercijalistima (${presek})`) +
    table(
      ["Komercijalista", String(cur.year), String(cur.year - 1), "Promena", "Nije kupilo"],
      sales.reps.map((r) => [`<b>${esc(r.rep)}</b>`, money(r.ytd.net), money(r.prevYtd.net), esc(change(r.change)), String(r.lostCustomers)]),
      [1, 2, 3, 4],
    ) +
    (collections
      ? h2(`Naplata ${dmy(collections.from)}–${dmy(collections.to)}`) +
        table(
          ["Komercijalista", "Naplaćeno", "Fakturisano (sa PDV-om)", "Odnos"],
          [
            ...collections.byRep.map((r) => [esc(r.rep), money(r.paid), money(r.invoiced), esc(pct(r.ratio))]),
            [`<b>Ukupno</b>`, `<b>${money(collections.paid)}</b>`, `<b>${money(collections.invoiced)}</b>`, `<b>${esc(pct(collections.ratio))}</b>`],
          ],
          [1, 2, 3],
        ) +
        p(`<small style="color:#666">Uplate prepoznate iz tabela dugovanja kancelarije (od 10.11.2026.); dan uplate je radni dan pre upisa u tabelu, pa uplate poslednjeg radnog dana meseca stižu tek sledećim upisom.</small>`)
      : "") +
    (debt
      ? h2(`Dug na dan ${dmy(debt.today)}`) +
        p(
          `Ukupno <b>${money(debt.total.total)} RSD</b>; kasni <b>${money(debt.total.overdue)} RSD</b> (${esc(pct(debt.total.overdueShare))}); ` +
            `preko 60 dana ${money(debt.total.buckets.d61_90 + debt.total.buckets.d90)} RSD, od toga preko 90 dana <b style="color:#b00020">${money(debt.total.buckets.d90)} RSD</b>.`,
        )
      : "") +
    h2("Zavisnost od najvećih kupaca") +
    p(
      `Prvih 10 kupaca nosi <b>${esc(pct(trends.concentration.current.top10))}</b> prometa (lani ${esc(pct(trends.concentration.previous.top10))}); ` +
        `80 % prometa nosi ${trends.concentration.current.for80 ?? "—"} od ${trends.concentration.current.customers} kupaca.`,
    ) +
    h2(`Kupci u padu (${trends.decliningCount}, ukupno ${money(Math.abs(trends.decliningSum))} RSD manje)`) +
    (declining.length
      ? table(
          ["Kupac", "Komercijalista", String(cur.year - 1), String(cur.year), "Razlika"],
          declining.map((c) => [`${esc(c.name)}${c.stopped ? ` <small style="color:#b00020">ove godine ništa</small>` : ""}`, esc(c.rep), money(c.previous), money(c.current), `<b>${money(c.diff)}</b>`]),
          [2, 3, 4],
        )
      : p("Nema kupaca u padu.")) +
    `<p style="margin-top:18px">${link("/portal/analitika/godine", "Prodaja po godinama")} · ${link("/portal/placanja/naplata", "Naplata")} · ${link("/portal/dugovanja/starost", "Dug po starosti")}</p>` +
    `</div>`;

  return { subject, text, html };
}
