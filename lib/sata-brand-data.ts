/**
 * SATA brend stranica — podaci.
 *
 * Odluka vlasnika 2026-12-15: od SATA programa na sajtu ostaje samo ono što firma ima na lageru,
 * a to je pištolj SATAjet X 5500 RP iz Carsystem serije „30 Years Ltd.“ (dizne 1,2 i 1,3).
 * Ostatak programa je uklonjen kroz `data/catalog/removed-from-customer-catalog.json`.
 *
 * Pravila: bez tvrdnji o zvaničnom statusu, ceni i količini na lageru; brojevi samo iz uputstva
 * proizvođača za porodicu X 5500 u RP izvedbi.
 */

export const SATA_BRAND_SLUG = "sata";

/** Jedini SATA proizvod u ponudi. */
export const SATA_PRODUCT_SLUG = "carsystem-satajet-x-5500-rp-30-years-ltd";

export type SataHeroReadout = {
  value: string;
  label: string;
};

/** Uputstvo za SATAjet X 5500 RP/HVLP, str. 110 — vrednosti za RP izvedbu. */
export const sataHeroReadouts: SataHeroReadout[] = [
  { value: "0,5–2,4 bar", label: "Ulazni pritisak" },
  { value: "290 Nl/min", label: "Potrošnja vazduha na 2,0 bara" },
  { value: "17–21 cm", label: "Preporučeno rastojanje" },
];

export const sataSeo = {
  title: "SATA pištolj SATAjet X 5500 RP",
  description:
    "Pištolj za lakiranje SATAjet X 5500 RP iz Carsystem serije „30 Years Ltd.“, sa diznom 1,2 ili 1,3. Dostupnost se potvrđuje kroz upit.",
  path: "/brendovi/sata",
  imageAlt: "SATA pištolj SATAjet X 5500 RP u ponudi Carsystem i R-M",
} as const;
