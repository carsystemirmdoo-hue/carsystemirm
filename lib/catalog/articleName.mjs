/**
 * Naziv artikla iz BizniSofta za prikaz i upis (2026-12-08, zahtev vlasnika).
 *
 * BizniSoft nazivi ponekad imaju šifru proizvođača zalepljenu za litražu:
 *   „BASLAC 2K UNIVERSAL LAK 40-405L“  = 40-40 + 5L   (ne 405 L)
 *   „BASLAC HERTER BRZI VOC 2K 50-4150,5L“ = 50-415 + 0,5L
 *   „BASLAC 35-M3511L BASECOAT“ = 35-M351 + 1L
 * Šifra je NN-NNN ili NN-NN (opciono sa slovom: 35-M351); bira se podela čiji je
 * ostatak uobičajeno pakovanje — prvo trocifrena šifra, pa dvocifrena. Kad nijedna
 * podela ne daje uobičajeno pakovanje, tekst ostaje kakav jeste.
 * Velika/mala slova i decimalni zarez se čuvaju; dupli razmaci se sabijaju.
 */

/** Uobičajena pakovanja (L/kg). */
export const COMMON_PACKS = new Set([0.1, 0.125, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 10, 20, 25, 30, 60]);

const GLUED = /(?<![\d-])(\d{2})-([A-Za-z]?)(\d{3,6}(?:[.,]\d+)?)\s*(L|LIT|LT|KG)\b/gi;

/** Samo razdvajanje šifre i zapremine; ostatak teksta netaknut. */
export function splitGluedCodeVolume(/** @type {string} */ text) {
  return String(text ?? "").replace(GLUED, (whole, a, letter, rest, unit) => {
    for (const len of [3, 2]) {
      const code = rest.slice(0, len);
      const vol = rest.slice(len);
      if (!vol || /^[.,]/.test(vol)) continue;
      // „05“ nije pakovanje; „0,5“ jeste.
      if (/^0\d/.test(vol)) continue;
      if (COMMON_PACKS.has(Number(vol.replace(",", ".")))) return `${a}-${letter}${code} ${vol}${unit}`;
    }
    return whole;
  });
}

/** Naziv za upis u `articles.name`: razdvojena šifra/zapremina, bez duplih razmaka. */
export function normalizeArticleName(/** @type {string} */ name) {
  return splitGluedCodeVolume(name).replace(/\s{2,}/g, " ").trim();
}
