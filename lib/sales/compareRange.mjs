/**
 * Period sa kojim Analitika poredi izabrani period (`?poredi=`).
 *
 * - `godina` (podrazumevano): isti datumi godinu dana ranije — novembar 2026 ↔ novembar 2025.
 *   29. februar prelazi na 28. februar.
 * - `period`: neposredno prethodni period. Ceo kalendarski mesec (ili više celih meseci)
 *   poredi se sa prethodnim celim mesecom (novembar ↔ oktobar, i kada oktobar ima 31 dan);
 *   bilo koji drugi raspon — sa istim brojem dana neposredno pre njega.
 */

/** @typedef {"godina" | "period"} CompareMode */

export const COMPARE_MODES = /** @type {const} */ (["godina", "period"]);

/** @param {unknown} value @returns {CompareMode} */
export function parseCompareMode(value) {
  return value === "period" ? "period" : "godina";
}

const DAY_MS = 86_400_000;
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 10);
const ms = (/** @type {string} */ day) => Date.parse(`${day}T00:00:00Z`);
const isDay = (/** @type {unknown} */ v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(ms(v));

/** Poslednji dan meseca (1–12). */
function lastDay(/** @type {number} */ year, /** @type {number} */ month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Isti dan u mesecu `months` meseci ranije/kasnije; dan se skraćuje na kraj kraćeg meseca. */
function shiftMonths(/** @type {string} */ day, /** @type {number} */ months) {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, lastDay(year, month))).padStart(2, "0")}`;
}

/** Da li `from`–`to` pokriva tačno cele kalendarske mesece; vraća njihov broj ili 0. */
function wholeMonths(/** @type {string} */ from, /** @type {string} */ to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (fd !== 1 || td !== lastDay(ty, tm)) return 0;
  const count = (ty * 12 + tm) - (fy * 12 + fm) + 1;
  return count > 0 ? count : 0;
}

/**
 * @param {string | null | undefined} from @param {string | null | undefined} to @param {CompareMode} mode
 * @returns {{ from: string, to: string } | null}
 */
export function compareRange(from, to, mode) {
  if (!isDay(from) || !isDay(to)) return null;
  const start = /** @type {string} */ (from);
  const end = /** @type {string} */ (to);
  if (ms(end) < ms(start)) return null;
  if (mode === "godina") return { from: shiftMonths(start, -12), to: shiftMonths(end, -12) };
  const months = wholeMonths(start, end);
  if (months) {
    const first = shiftMonths(start, -months);
    const [y, m] = shiftMonths(end, -months).split("-").map(Number);
    return { from: first, to: `${y}-${String(m).padStart(2, "0")}-${lastDay(y, m)}` };
  }
  const span = ms(end) - ms(start);
  const previousEnd = ms(start) - DAY_MS;
  return { from: iso(previousEnd - span), to: iso(previousEnd) };
}

/** Kratak naziv za tekst („u odnosu na …“). @param {CompareMode} mode */
export function compareLabel(mode) {
  return mode === "godina" ? "isti period prošle godine" : "prethodni period";
}

/**
 * Promena u celim procentima za oznaku pored cifre; `null` kada poređenje nema smisla
 * (nema ranijeg iznosa, ili je bio nula ili negativan).
 * @param {number} current @param {number | null | undefined} previous
 */
export function deltaWhole(current, previous) {
  if (previous === null || previous === undefined || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}
