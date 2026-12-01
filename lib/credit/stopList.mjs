/**
 * Jutarnja „stop lista“ (2026-12-01, analiza naplate za vlasnika).
 *
 * Ko danas NE dobija robu bez dogovora sa vlasnikom ili komercijalistom:
 *   - najstarija neplaćena faktura kasni više od STOP_DAYS dana posle valute, ili
 *   - dug je preko kreditnog limita I kupac ima dospelu neplaćenu fakturu.
 * „Pažnja“ = kupci koji će uskoro na listu: kasne više od LATE_DAYS (30) dana, blizu su limita ili su
 * preko limita a ništa im nije dospelo (plaćaju u roku, samo mnogo kupuju — njih ne zaustavljamo).
 *
 * Zašto 60 dana: kupci sa dugom starijim od 60 dana su u poslednjih 12 meseci izgubili više prometa
 * nego cela firma neto (analiza 1. 12. 2026). Lista je podsetnik kancelariji pre izdavanja robe —
 * ništa sama ne blokira u BizniSoft-u.
 */

import { LATE_DAYS } from "./creditLimit.mjs";

export const STOP_DAYS = 60;

/**
 * @typedef {{ customerId: string, customerName: string, reps: string[], debt: number, overdue: number,
 *   maxDaysOverdue: number | null, limit: number | null, usage: number | null,
 *   status: "over" | "near" | "ok" | "no_limit", blockOrders?: boolean }} CreditLike
 * @typedef {CreditLike & { reasons: string[], level: "stop" | "watch" }} StopEntry
 */

const pct = (/** @type {number | null} */ u) => (u === null ? "" : Number.isFinite(u) ? `${Math.round(u * 100)} %` : "∞");

/**
 * @param {CreditLike[]} rows
 * @returns {{ stop: StopEntry[], watch: StopEntry[], stopDebt: number, stopOverdue: number }}
 */
export function buildStopList(rows) {
  /** @type {StopEntry[]} */
  const stop = [];
  /** @type {StopEntry[]} */
  const watch = [];
  for (const r of rows) {
    if (!(r.debt > 0)) continue;
    const days = r.maxDaysOverdue ?? 0;
    const reasons = [];
    if (days > STOP_DAYS) reasons.push(`kasni ${days} dana`);
    if (r.status === "over" && r.overdue > 0) reasons.push(`preko limita (${pct(r.usage)})`);
    if (reasons.length) {
      stop.push({ ...r, reasons, level: "stop" });
      continue;
    }
    if (days > LATE_DAYS) reasons.push(`kasni ${days} dana`);
    if (r.status === "near") reasons.push(`blizu limita (${pct(r.usage)})`);
    if (r.status === "over") reasons.push(`preko limita (${pct(r.usage)}), ništa nije dospelo`);
    if (reasons.length) watch.push({ ...r, reasons, level: "watch" });
  }
  const order = (/** @type {StopEntry} */ a, /** @type {StopEntry} */ b) => b.overdue - a.overdue || (b.maxDaysOverdue ?? 0) - (a.maxDaysOverdue ?? 0) || b.debt - a.debt;
  stop.sort(order);
  watch.sort(order);
  return {
    stop,
    watch,
    stopDebt: stop.reduce((s, r) => s + r.debt, 0),
    stopOverdue: stop.reduce((s, r) => s + r.overdue, 0),
  };
}

const money = (/** @type {number} */ n) => Math.round(n).toLocaleString("sr-Latn-RS");
const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const dmy = (/** @type {string} */ d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.`;

/**
 * Mejl kancelariji (HTML + tekst). Bez cena artikala; samo zbirovi duga po kupcu.
 * @param {{ list: ReturnType<typeof buildStopList>, today: string, baseUrl: string, checkedAt: string | null }} p
 */
export function buildStopListEmail({ list, today, baseUrl, checkedAt }) {
  const url = `${baseUrl.replace(/\/$/, "")}/portal/dugovanja/stop-lista`;
  const subject = list.stop.length
    ? `Stop lista ${dmy(today)} — ${list.stop.length} ${list.stop.length === 1 ? "kupac" : "kupaca"} bez isporuke`
    : `Stop lista ${dmy(today)} — nema kupaca za zaustavljanje`;
  const src = checkedAt ? `Stanje dugovanja iz tabele: ${dmy(checkedAt.slice(0, 10))} u ${checkedAt.slice(11, 16)}.` : "Tabela dugovanja još nije učitana.";
  const line = (/** @type {StopEntry} */ r) =>
    `${r.customerName}${r.reps.length ? ` (${r.reps.join(", ")})` : ""} — duguje ${money(r.debt)}, dospelo ${money(r.overdue)} RSD; ${r.reasons.join(", ")}`;
  const text = [
    `STOP — bez isporuke dok se ne dogovori plaćanje (kasni preko ${STOP_DAYS} dana ili preko limita uz dospeli dug):`,
    ...(list.stop.length ? list.stop.map((r) => `- ${line(r)}`) : ["- nema"]),
    "",
    `PAŽNJA — kasni preko ${LATE_DAYS} dana, blizu limita ili preko limita a plaća u roku:`,
    ...(list.watch.length ? list.watch.map((r) => `- ${line(r)}`) : ["- nema"]),
    "",
    src,
    `Ceo pregled: ${url}`,
  ].join("\n");
  const rowsHtml = (/** @type {StopEntry[]} */ rows) =>
    rows.length
      ? rows
          .map(
            (r) =>
              `<tr><td style="padding:6px 8px;border-bottom:1px solid #ddd"><b>${esc(r.customerName)}</b>${r.reps.length ? `<br><small style="color:#666">${esc(r.reps.join(", "))}</small>` : ""}</td>` +
              `<td style="padding:6px 8px;border-bottom:1px solid #ddd;text-align:right">${money(r.debt)}</td>` +
              `<td style="padding:6px 8px;border-bottom:1px solid #ddd;text-align:right">${money(r.overdue)}</td>` +
              `<td style="padding:6px 8px;border-bottom:1px solid #ddd">${esc(r.reasons.join(", "))}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="4" style="padding:6px 8px;color:#666">Nema.</td></tr>`;
  const table = (/** @type {string} */ title, /** @type {StopEntry[]} */ rows, /** @type {string} */ color) =>
    `<h2 style="font-size:16px;margin:20px 0 6px;color:${color}">${esc(title)}</h2>` +
    `<table style="border-collapse:collapse;width:100%;font-size:14px"><thead><tr>` +
    `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #333">Kupac</th><th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Duguje (RSD)</th>` +
    `<th style="text-align:right;padding:6px 8px;border-bottom:2px solid #333">Dospelo</th><th style="text-align:left;padding:6px 8px;border-bottom:2px solid #333">Razlog</th></tr></thead><tbody>${rowsHtml(rows)}</tbody></table>`;
  const html =
    `<div style="font-family:Arial,sans-serif;color:#111;max-width:760px">` +
    `<p>Jutarnja provera pre izdavanja robe, ${esc(dmy(today))}</p>` +
    table(`STOP — bez isporuke dok se ne dogovori plaćanje (${list.stop.length})`, list.stop, "#b00020") +
    table(`Pažnja — uskoro na listi (${list.watch.length})`, list.watch, "#9a5b00") +
    `<p style="color:#666;font-size:13px;margin-top:16px">${esc(src)} Pravilo: najstarija faktura kasni više od ${STOP_DAYS} dana posle valute, ili je dug preko kreditnog limita uz dospelu neplaćenu fakturu.</p>` +
    `<p><a href="${esc(url)}">Otvori stop listu u portalu</a></p></div>`;
  return { subject, text, html };
}
