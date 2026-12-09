/**
 * Pravila za beleške razgovora i kontakt kupca (0061; 2026-11-10) — bez baze, da se testiraju.
 */

/** Ishod razgovora: kratko, kako bi ga komercijalista rekao. Redosled je redosled dugmadi. */
export const CALL_OUTCOMES = /** @type {const} */ ([
  ["porucio", "Poručio"],
  ["javice_se", "Javiće se"],
  ["nije_dostupan", "Nije se javio"],
  ["ne_treba", "Ne treba mu ništa"],
  ["poseta", "Bio kod kupca"],
  ["drugo", "Drugo"],
]);

/** Podsetnik: dugmad „za koliko dana“. */
export const FOLLOW_UP_CHOICES = /** @type {const} */ ([
  [0, "Bez podsetnika"],
  [1, "Sutra"],
  [3, "Za 3 dana"],
  [7, "Za nedelju"],
  [14, "Za 2 nedelje"],
  [30, "Za mesec"],
]);

export function outcomeLabel(/** @type {string} */ k) {
  return CALL_OUTCOMES.find(([key]) => key === k)?.[1] ?? k;
}

/** Datum + n dana (ISO, bez vremenske zone). */
export function addDays(/** @type {string} */ isoDate, /** @type {number} */ n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * @param {{ outcome: unknown, body?: unknown, followUpDays?: unknown, followUpOn?: unknown }} input
 * @param {string} today
 * @returns {{ ok: true, value: { outcome: string, body: string | null, followUpOn: string | null } } | { ok: false, error: string }}
 */
export function parseCallNote(input, today) {
  const outcome = String(input.outcome ?? "");
  if (!CALL_OUTCOMES.some(([k]) => k === outcome)) return { ok: false, error: "Izaberite kako je prošao razgovor." };
  const body = String(input.body ?? "").trim().slice(0, 1000) || null;
  if (outcome === "drugo" && (!body || body.length < 3)) return { ok: false, error: "Za „Drugo“ upišite kratku belešku." };
  let followUpOn = null;
  if (input.followUpOn !== undefined && input.followUpOn !== null && input.followUpOn !== "") {
    const s = String(input.followUpOn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) return { ok: false, error: "Neispravan datum podsetnika." };
    if (s < today) return { ok: false, error: "Podsetnik ne može biti u prošlosti." };
    if (s > addDays(today, 366)) return { ok: false, error: "Podsetnik najviše godinu dana unapred." };
    followUpOn = s;
  } else {
    const days = Number(input.followUpDays ?? 0);
    if (!Number.isInteger(days) || days < 0 || days > 366) return { ok: false, error: "Neispravan podsetnik." };
    followUpOn = days > 0 ? addDays(today, days) : null;
  }
  return { ok: true, value: { outcome, body, followUpOn } };
}

/**
 * Telefon za `tel:` vezu u međunarodnom obliku: srpski 0… postaje +381…,
 * broj sa „+“ ili „00“ zadržava svoj pozivni broj.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function telHref(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const plus = s.startsWith("+") || s.startsWith("00");
  const digits = s.replace(/\D/g, "").replace(/^00/, "");
  if (digits.length < 6 || digits.length > 15) return null;
  return `tel:+${plus ? digits : `381${digits.replace(/^0/, "")}`}`;
}

/** Iz polja „telefon“ iz BizniSoft kartice može doći više brojeva: „011/123-456; 063 123 456“. */
export function splitPhones(/** @type {unknown} */ raw) {
  return String(raw ?? "")
    .split(/[;,|]|\s{2,}|\s\/\s/)
    .map((s) => s.trim())
    .filter((s) => telHref(s) !== null);
}

/** E-adrese iz jednog polja („a@x.rs, b@y.rs“) — samo ispravne, bez ponavljanja. */
export function splitEmails(/** @type {unknown} */ raw) {
  const out = [];
  for (const e of String(raw ?? "").split(/[\s,;]+/)) {
    const v = e.trim();
    if (EMAIL.test(v) && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
export const MAX_CONTACT_ITEMS = 3;

/**
 * Kontakt kupca: do 3 telefona i do 3 e-adrese (2026-12-08, zahtev vlasnika) bez nove kolone —
 * 1. telefon u `phone`, 2. i 3. u `phone_alt` („063 1; 064 2“), e-adrese u `email` („a@x.rs, b@y.rs“).
 * Prima i stari oblik (`phone`, `phoneAlt`, `email`).
 * @param {{ contactName?: unknown, phones?: unknown, emails?: unknown, phone?: unknown, phoneAlt?: unknown, email?: unknown, note?: unknown }} input
 * @returns {{ ok: true, value: { contactName: string | null, phone: string | null, phoneAlt: string | null, email: string | null, note: string | null } } | { ok: false, error: string }}
 */
export function parseContact(input) {
  const t = (/** @type {unknown} */ v, /** @type {number} */ n) => String(v ?? "").trim().slice(0, n) || null;
  const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter(Boolean);
  const phones = Array.isArray(input.phones) ? list(input.phones) : list([input.phone, input.phoneAlt]);
  const emails = Array.isArray(input.emails) ? list(input.emails) : list([input.email]);
  if (phones.length > MAX_CONTACT_ITEMS) return { ok: false, error: `Najviše ${MAX_CONTACT_ITEMS} telefona.` };
  if (emails.length > MAX_CONTACT_ITEMS) return { ok: false, error: `Najviše ${MAX_CONTACT_ITEMS} e-adrese.` };
  for (const [i, p] of phones.entries()) {
    if (p.length > 40 || /[;,|]/.test(p) || !telHref(p)) return { ok: false, error: i === 0 ? "Telefon nije ispravan (npr. 063 123 4567)." : `${i + 1}. telefon nije ispravan.` };
  }
  for (const [i, e] of emails.entries()) {
    if (!EMAIL.test(e)) return { ok: false, error: emails.length === 1 ? "E-pošta nije ispravna." : `${i + 1}. e-adresa nije ispravna.` };
  }
  const phoneAlt = phones.slice(1).join("; ") || null;
  const email = emails.join(", ") || null;
  if (phoneAlt && phoneAlt.length > 40) return { ok: false, error: "Drugi i treći telefon su zajedno predugački (najviše 40 znakova)." };
  if (email && email.length > 160) return { ok: false, error: "E-adrese su zajedno predugačke (najviše 160 znakova)." };
  return {
    ok: true,
    value: { contactName: t(input.contactName, 120), phone: phones[0] ?? null, phoneAlt, email, note: t(input.note, 300) },
  };
}
