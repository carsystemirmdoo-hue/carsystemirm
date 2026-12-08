/**
 * Pravila otpreme (0069) bez baze i bez mreže — da bi se testirala odvojeno.
 */
import { categoryForWeight, STANDARD_CATEGORIES } from "../bex/client.mjs";

/** Stanja pošiljke i šta znače magacioneru. */
export const SHIPMENT_STATUS = Object.freeze({
  nacrt: { label: "Spremno za slanje", tone: "neutral" },
  slanje: { label: "Šalje se…", tone: "info" },
  najavljeno: { label: "Najavljeno BEX-u", tone: "success" },
  greska: { label: "BEX odbio", tone: "danger" },
  nepoznato: { label: "Proveriti u BEX portalu", tone: "warning" },
  otkazano: { label: "Otkazano", tone: "neutral" },
});

/** Iz stanja „nacrt" i „greska" pošiljka sme (ponovo) da se najavi; ostala stanja ne. */
export const ANNOUNCEABLE = new Set(["nacrt", "greska"]);
/** Izmena težine/paketa/adrese je dozvoljena samo pre najave. */
export const EDITABLE = new Set(["nacrt", "greska"]);

/** „2,5" / "2.5" / " 12 " → broj kg; prazno → null; besmisleno → NaN. */
export function parseKg(/** @type {unknown} */ raw) {
  const s = String(raw ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : Number.NaN;
}

/** Ceo broj paketa 1–99; prazno → null; inače NaN. */
export function parsePackages(/** @type {unknown} */ raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : Number.NaN;
}

/**
 * Proverava unos magacionera i vraća kategoriju. Greške su rečenice za ekran.
 * @param {{ weightKg: number | null, packages: number | null }} v
 */
export function validateParcel(v) {
  /** @type {string[]} */
  const errors = [];
  if (v.weightKg === null) errors.push("Upišite težinu.");
  else if (Number.isNaN(v.weightKg) || v.weightKg <= 0 || v.weightKg >= 10000) errors.push("Težina mora biti broj kilograma veći od nule.");
  if (v.packages === null) errors.push("Upišite broj paketa.");
  else if (Number.isNaN(v.packages)) errors.push("Broj paketa mora biti ceo broj od 1 do 99.");
  if (errors.length) return { ok: false, errors, category: null };
  const category = categoryForWeight(/** @type {number} */ (v.weightKg));
  return { ok: true, errors, category };
}

export function categoryLabel(/** @type {number} */ category) {
  return /** @type {Record<number, string>} */ (STANDARD_CATEGORIES)[category] ?? `kategorija ${category}`;
}

/**
 * Adresa za dostavu: šta nedostaje da bi BEX primio pošiljku.
 * @param {{ recipientName?: string | null, place?: string | null, street?: string | null, phone?: string | null } | null} a
 */
export function addressProblems(a) {
  if (!a) return ["Nema adrese za dostavu."];
  /** @type {string[]} */
  const p = [];
  if (!a.recipientName?.trim()) p.push("naziv primaoca");
  if (!a.place?.trim()) p.push("mesto");
  if (!a.street?.trim()) p.push("ulica");
  if ((a.phone ?? "").replace(/\D/g, "").length < 6) p.push("telefon");
  return p.length ? [`Nedostaje: ${p.join(", ")}.`] : [];
}

/** PIB za BEX: samo ispravnih 9 cifara, inače prazno (firma ide bez PIB-a). */
export function bexPib(/** @type {string | null | undefined} */ pib) {
  const s = String(pib ?? "").trim();
  return /^\d{9}$/.test(s) ? s : "";
}

/**
 * Interna napomena pošiljke (vidi je samo naš nalog u BEX portalu): brojevi otpremnica.
 * @param {string[]} invoiceNumbers
 */
export function privateNoteFor(invoiceNumbers) {
  const list = [...new Set(invoiceNumbers.filter(Boolean))];
  if (!list.length) return "";
  const text = `Otpremnice: ${list.join(", ")}`;
  return text.length <= 255 ? text : `${text.slice(0, 252)}…`;
}

/** Datum u Beogradu kao YYYY-MM-DD (dan otpreme). */
export function belgradeToday(/** @type {Date} */ now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isIsoDate(/** @type {string} */ s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * BEX vreme statusa („2025-08-07T11:54:50" + „GMT+2") → ISO sa zonom, ili null.
 * Bez oznake zone uzima se Beograd zimi (+01:00) — BEX šalje oznaku uz svako vreme.
 */
export function bexTimestamp(/** @type {string | null | undefined} */ at, /** @type {string | null | undefined} */ tz) {
  if (!at || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(at)) return null;
  const m = /^(?:GMT|UTC)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(String(tz ?? "").trim());
  const offset = m ? `${m[1]}${m[2].padStart(2, "0")}:${m[3] ?? "00"}` : "+01:00";
  return `${at}${offset}`;
}
