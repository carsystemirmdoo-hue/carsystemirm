/**
 * Lager na kraju meseca (0070): zbir VP vrednosti po brendu ili grupi za dva meseca.
 *
 * Vrednost stavke = količina × VP cena iz istog izveštaja (cena tog dana, ne današnja). Negativna
 * količina ulazi kakva jeste — kao zbir „Ukupno stanje zaliha“ u izveštaju. Stavka bez VP cene
 * (snimak pre 0070 ili izvoz bez veleprodajne cene) ne ulazi u vrednost, ali se broji, da se vidi
 * koliko vrednosti nedostaje.
 */

/** Poslednji dan meseca za „gggg-mm-dd“. @param {string} iso */
export function monthEndOf(iso) {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Isti mesec godinu dana ranije (kraj meseca). @param {string} month */
export const sameMonthLastYear = (month) => monthEndOf(`${Number(month.slice(0, 4)) - 1}${month.slice(4, 7)}-01`);

/** Prethodni mesec (kraj meseca). @param {string} month */
export function previousMonth(month) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

/**
 * @typedef {{ codeKey: string, name: string, quantity: number | null, vpPrice: number | null }} MonthEndLine
 * @typedef {{ key: string, label: string, value: number, previous: number | null, inStock: number, previousInStock: number | null, unpriced: number }} MonthEndGroup
 */

/**
 * @param {readonly MonthEndLine[]} now
 * @param {readonly MonthEndLine[] | null} before
 * @param {(line: MonthEndLine) => { key: string, label: string }} groupOf
 * @returns {{ groups: MonthEndGroup[], total: { value: number, previous: number | null, inStock: number, previousInStock: number | null, unpriced: number, lines: number } }}
 */
export function compareMonthEnd(now, before, groupOf) {
  /** @type {Map<string, MonthEndGroup>} */
  const groups = new Map();
  const slot = (/** @type {MonthEndLine} */ l) => {
    const g = groupOf(l);
    let s = groups.get(g.key);
    if (!s) {
      s = { key: g.key, label: g.label, value: 0, previous: before ? 0 : null, inStock: 0, previousInStock: before ? 0 : null, unpriced: 0 };
      groups.set(g.key, s);
    }
    return s;
  };
  const total = { value: 0, previous: before ? 0 : null, inStock: 0, previousInStock: before ? 0 : null, unpriced: 0, lines: now.length };
  for (const l of now) {
    const s = slot(l);
    const q = l.quantity ?? 0;
    if (q > 0) {
      s.inStock++;
      total.inStock++;
      if (l.vpPrice === null) {
        s.unpriced++;
        total.unpriced++;
      }
    }
    if (l.vpPrice !== null) {
      const v = round2(q * l.vpPrice);
      s.value = round2(s.value + v);
      total.value = round2(total.value + v);
    }
  }
  for (const l of before ?? []) {
    const s = slot(l);
    const q = l.quantity ?? 0;
    if (q > 0) {
      s.previousInStock = (s.previousInStock ?? 0) + 1;
      total.previousInStock = (total.previousInStock ?? 0) + 1;
    }
    if (l.vpPrice !== null) {
      const v = round2(q * l.vpPrice);
      s.previous = round2((s.previous ?? 0) + v);
      total.previous = round2((total.previous ?? 0) + v);
    }
  }
  const list = [...groups.values()].filter((g) => g.value !== 0 || (g.previous ?? 0) !== 0 || g.inStock > 0 || (g.previousInStock ?? 0) > 0);
  list.sort((a, b) => b.value - a.value || (b.previous ?? 0) - (a.previous ?? 0) || a.label.localeCompare(b.label, "sr"));
  return { groups: list, total };
}

const round2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
