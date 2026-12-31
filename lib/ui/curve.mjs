/** Broj tačaka na iscrtanoj krivoj; isti za svaki prikaz, pa jedna kriva može meko da pređe u drugu. */
export const CURVE_POINTS = 361;

/**
 * Meka kriva kroz vrednosti (monotona kubna, Fritsch–Carlson): ne prelazi iznad
 * najveće ni ispod najmanje susedne vrednosti, pa grafikon ne pokazuje promet kog nije bilo.
 * @param {readonly number[]} values @param {number} count @returns {number[]}
 */
export function sampleCurve(values, count = CURVE_POINTS) {
  const n = values.length;
  if (n === 0) return Array.from({ length: count }, () => 0);
  if (n === 1) return Array.from({ length: count }, () => values[0]);
  const d = Array.from({ length: n - 1 }, (_, i) => values[i + 1] - values[i]);
  const m = values.map((_, i) => {
    if (i === 0) return d[0];
    if (i === n - 1) return d[n - 2];
    return d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  });
  return Array.from({ length: count }, (_, k) => {
    const x = (k / (count - 1)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(x));
    const t = x - i;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * values[i] + (t3 - 2 * t2 + t) * m[i] + (3 * t2 - 2 * t3) * values[i + 1] + (t3 - t2) * m[i + 1];
  });
}

/** SVG putanja u okviru 1000×1000; `y` su udeli visine (0 dole, 1 gore). @param {readonly number[]} ys */
export function linePath(ys) {
  let out = "";
  for (let i = 0; i < ys.length; i += 1) out += `${i ? "L" : "M"}${((i / (ys.length - 1)) * 1000).toFixed(1)} ${((1 - ys[i]) * 1000).toFixed(1)}`;
  return out;
}

/** @param {readonly number[]} ys @param {number} zero udeo visine na kome je nula */
export function areaPath(ys, zero = 0) {
  const base = ((1 - zero) * 1000).toFixed(1);
  return `${linePath(ys)}L1000 ${base}L0 ${base}Z`;
}
