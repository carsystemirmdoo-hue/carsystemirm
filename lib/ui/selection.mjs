/**
 * Štikliranje uz filtere (2026-12-18, prijava vlasnika): označeno je uvek podskup onoga što je
 * prikazano. Kada filter ili pretraga sakriju označen red, on se skida sa izbora — inače bi zbir,
 * izvoz ili grupna radnja obuhvatili redove koje korisnik ne vidi.
 */

/**
 * Izbor sveden na prikazane ključeve. Vraća ISTI skup kada nema promene (bez novog renderovanja).
 * @template T @param {ReadonlySet<T>} selected @param {Iterable<T>} visible @returns {ReadonlySet<T>}
 */
export function onlyVisible(selected, visible) {
  if (selected.size === 0) return selected;
  const shown = visible instanceof Set ? visible : new Set(visible);
  for (const k of selected) {
    if (!shown.has(k)) return new Set([...selected].filter((x) => shown.has(x)));
  }
  return selected;
}
