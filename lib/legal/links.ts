/** Pravne stranice sajta (2026-12-08). Jedno mesto za futer, nalog kupca, korpu i sitemap. */
export const LEGAL_LINKS = [
  { href: "/politika-privatnosti", label: "Politika privatnosti" },
  { href: "/uslovi-koriscenja", label: "Uslovi korišćenja i prodaje" },
  { href: "/reklamacije", label: "Reklamacije i povrat robe" },
] as const;

/** Datum poslednje izmene teksta — menja se zajedno sa sadržajem stranica. */
export const LEGAL_UPDATED = "8. 12. 2026.";

/** Prag poštarine (odluka vlasnika 2026-12-08): iznos posle rabata, sa PDV-om. */
export const FREE_SHIPPING_THRESHOLD_RSD = 10_000;
