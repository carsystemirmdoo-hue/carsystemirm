/**
 * Redovi Analitike uz poređenje sa ranijim periodom (2026-12-31, zahtev vlasnika): šta je
 * najbolje išlo, šta najviše raste, a šta najviše pada. Čiste funkcije.
 */

/** @typedef {"promet" | "rast" | "pad"} RowOrder */

const NUMERIC = [
  "gross", "listValue", "returnValue", "returnedQuantity", "quantity", "correctionValue",
  "unknownNegativeValue", "unknownNegativeCount", "net", "invoiceCount", "customerCount",
  "lineCount", "negativeLineCount", "linesWithSalesperson",
];

/**
 * Redovi kojih u ovom periodu nema, a bilo ih je u ranijem, ulaze sa nulom — inače se
 * najveći pad (kupac ili artikal koji je potpuno stao) ne bi ni video.
 * @template {{ key: string, net: number }} T
 * @param {readonly T[]} rows @param {readonly T[]} previous @returns {T[]}
 */
export function withVanished(rows, previous) {
  const seen = new Set(rows.map((r) => r.key));
  const gone = previous
    .filter((p) => !seen.has(p.key) && p.net !== 0)
    .map((p) => {
      /** @type {Record<string, unknown>} */
      const zero = { ...p, firstIssuedOn: null, lastIssuedOn: null };
      for (const k of NUMERIC) if (k in zero) zero[k] = 0;
      return /** @type {T} */ (zero);
    });
  return [...rows, ...gone];
}

/**
 * „promet“: neto opadajuće; „rast“: razlika neta (sada − ranije) opadajuće; „pad“: rastuće.
 * Isti iznos: naziv, da redosled bude stalan.
 * @template {{ key: string, label: string, net: number }} T
 * @param {readonly T[]} rows @param {readonly { key: string, net: number }[]} previous @param {RowOrder} order @returns {T[]}
 */
export function sortRows(rows, previous, order) {
  const before = new Map(previous.map((p) => [p.key, p.net]));
  const diff = (r) => r.net - (before.get(r.key) ?? 0);
  const value = order === "promet" ? (r) => -r.net : order === "rast" ? (r) => -diff(r) : diff;
  return [...rows].sort((a, b) => value(a) - value(b) || a.label.localeCompare(b.label, "sr"));
}
