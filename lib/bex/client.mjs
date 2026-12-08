/**
 * BEX Express API klijent (2026-12-08).
 *
 * Izvor: javna dokumentacija https://bexexpress.rs/DevDocumentation (pročitana 2026-12-08).
 * Dve adrese servisa:
 *   - pošiljke (najava, brisanje):  https://api.bex.rs:62503/ship/api/Ship/
 *   - adresnice, praćenje, adresar: https://integrations.bexexpress.rs/api/
 * Prijava: zaglavlje X-AUTH-TOKEN. Token i KlijentId dodeljuje BEX mejlom (api@bex.rs).
 *
 * Bez nove zavisnosti (COST_CONTROL): globalni fetch. Token se nikad ne ispisuje, ne vraća i ne
 * ulazi u poruku greške — greška nosi samo stabilan kod i HTTP status.
 *
 * Ovaj modul NE upisuje ništa u bazu i ne zna za porudžbine; povezivanje sa otpremom ide posle
 * odluke o radu magacina (P10).
 */

export const DEFAULT_SHIP_URL = "https://api.bex.rs:62503/ship/api/Ship/";
export const DEFAULT_INTEGRATIONS_URL = "https://integrations.bexexpress.rs/api/";

/** Kategorije standardnih pošiljaka (shipmentType = 1) iz dokumentacije. */
export const STANDARD_CATEGORIES = Object.freeze({
  1: "do 0,5 kg",
  2: "do 1 kg",
  3: "do 2 kg",
  4: "do 5 kg",
  5: "do 10 kg",
  6: "do 15 kg",
  7: "do 20 kg",
  8: "do 30 kg",
  9: "do 50 kg",
  31: "preko 50 kg",
  219: "Euro paleta – cela",
});

/** Gornja granica težine (kg) po standardnoj kategoriji; 31 = preko 50 kg (težina obavezna). */
const CATEGORY_LIMITS = [
  [0.5, 1],
  [1, 2],
  [2, 3],
  [5, 4],
  [10, 5],
  [15, 6],
  [20, 7],
  [30, 8],
  [50, 9],
];

/** Sadržaj „Auto delovi i oprema" (shipmentContents) — podrazumevano za Carsystem. */
export const CONTENTS_AUTO_PARTS = 12;

/** Načini plaćanja (payType). */
export const PAY_TYPE = Object.freeze({ SENDER_CASH: 1, RECIPIENT_CASH: 2, CONTRACT_INVOICE: 6 });

/** Najveći otkup koji BEX prima (RSD). */
export const MAX_COD_RSD = 100_000;

export class BexError extends Error {
  /** @param {string} code @param {string} message @param {{ status?: number }} [extra] */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "BexError";
    this.code = code;
    if (extra.status !== undefined) this.status = extra.status;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Podešavanje                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/**
 * Čita podešavanje iz okruženja. Vraća stanje bez vrednosti tajni, pa je bezbedno za prikaz.
 *   FEATURE_BEX=1           — integracija uključena (samo tačno „1")
 *   BEX_API_KEY             — X-AUTH-TOKEN
 *   BEX_CLIENT_ID           — KlijentId (pošiljalac na najavi)
 *   BEX_BASE_URL            — opciono, adresa servisa pošiljaka
 *   BEX_INTEGRATIONS_URL    — opciono, adresa adresnica/praćenja/adresara
 *
 * @param {Record<string, string | undefined>} env
 */
export function readBexConfig(env) {
  const token = (env.BEX_API_KEY ?? "").trim();
  const clientId = (env.BEX_CLIENT_ID ?? "").trim();
  const shipUrl = withSlash((env.BEX_BASE_URL ?? "").trim() || DEFAULT_SHIP_URL);
  const integrationsUrl = withSlash((env.BEX_INTEGRATIONS_URL ?? "").trim() || DEFAULT_INTEGRATIONS_URL);
  const enabled = env.FEATURE_BEX === "1";
  /** @type {string[]} */
  const missing = [];
  if (!token) missing.push("BEX_API_KEY");
  if (!clientId) missing.push("BEX_CLIENT_ID");
  for (const [name, url] of [
    ["BEX_BASE_URL", shipUrl],
    ["BEX_INTEGRATIONS_URL", integrationsUrl],
  ]) {
    if (!/^https:\/\//.test(url)) missing.push(`${name} (mora https)`);
  }
  const state = !enabled ? "off" : missing.length ? "incomplete" : "ready";
  return { state, enabled, missing, shipUrl, integrationsUrl, clientId, token };
}

/** Stanje za prikaz u portalu: bez tokena. */
export function publicBexStatus(/** @type {ReturnType<typeof readBexConfig>} */ config) {
  return { state: config.state, missing: config.missing, hasClientId: Boolean(config.clientId) };
}

function withSlash(/** @type {string} */ url) {
  return url.endsWith("/") ? url : `${url}/`;
}

/* ------------------------------------------------------------------------------------------ */
/* Najava pošiljke                                                                             */
/* ------------------------------------------------------------------------------------------ */

/** Kategorija standardne pošiljke po ukupnoj težini (kg). */
export function categoryForWeight(/** @type {number} */ kg) {
  if (!Number.isFinite(kg) || kg <= 0) throw new BexError("invalid_weight", "Težina mora biti veća od nule.");
  for (const [limit, id] of CATEGORY_LIMITS) if (kg <= limit) return id;
  return 31;
}

/**
 * Kućni broj „3a" / „12/4" → { houseNumber: 3, apartment: "a" }. BEX prima samo ceo broj u
 * houseNumber; ostatak ide u apartment (najviše 8 znakova). „bb" i prazno → 0.
 */
export function splitHouseNumber(/** @type {string | number | null | undefined} */ raw) {
  const s = String(raw ?? "").trim();
  const m = /^(\d+)\s*[-/]?\s*(.*)$/.exec(s);
  if (!m) return { houseNumber: 0, apartment: "" };
  return { houseNumber: Number(m[1]), apartment: m[2].trim().slice(0, 8) };
}

/**
 * „KRALJA PETRA PRVOG (1.) 87A" → { street: "KRALJA PETRA PRVOG (1.)", houseNumber: "87A" }.
 * BEX adresar čuva ulicu i broj zajedno; API ih traži odvojeno. Broj je poslednja reč ako liči na
 * kućni broj (cifre sa slovom ili kosom crtom, ili „bb"). Inače ceo tekst ostaje ulica.
 */
export function splitStreet(/** @type {string} */ full) {
  const s = String(full ?? "").trim().replace(/\s+/g, " ");
  const m = /^(.*\S)\s+(\d+[A-Za-zА-я]?(?:\/\d+[A-Za-z]?)?|bb|BB|Bb)$/.exec(s);
  if (!m) return { street: s, houseNumber: "" };
  return { street: m[1], houseNumber: m[2].toUpperCase() === "BB" ? "bb" : m[2] };
}

/**
 * @typedef {{
 *   kind: "company" | "person",
 *   name: string,             // naziv firme, ili prezime za fizičko lice
 *   firstName?: string,       // ime fizičkog lica
 *   taxId?: string,           // PIB, obavezan za firmu
 *   place: string,            // naziv mesta (adressType 1) ili BEX id mesta (placeId)
 *   placeId?: number,         // BEX id mesta iz Settlements — ako postoji, šalje se umesto naziva
 *   street: string,
 *   streetId?: number,        // BEX id ulice iz Streets — samo zajedno sa placeId
 *   houseNumber?: string | number,
 *   apartment?: string,
 *   contactPerson?: string,
 *   phone: string,
 *   comment?: string,
 *   preNotification?: 0 | 1 | 5 | 15 | 30 | 45 | 60,
 *   parcelShop?: number,
 * }} BexRecipient
 *
 * @typedef {{
 *   recipient: BexRecipient,
 *   packages: number,          // 1–99
 *   weightKg?: number,         // za izbor kategorije; obavezno ako nema category
 *   category?: number,         // izričita kategorija (standardna)
 *   contents?: number,         // shipmentContents, podrazumevano 12 (auto delovi)
 *   payType?: 1 | 2 | 6,       // podrazumevano 6 (po ugovoru)
 *   codAmount?: number,        // otkup u RSD (ceo broj), 0 = bez otkupa
 *   codAccount?: string,       // tekući račun za otkup
 *   codReference?: string,     // poziv na broj (samo cifre, ≤ 20)
 *   insuranceAmount?: number,
 *   publicNote?: string,       // štampa se na adresnici
 *   privateNote?: string,      // interno, npr. broj porudžbine
 *   returnSignedInvoices?: boolean,
 *   returnSignedConfirmation?: boolean,
 *   personalDelivery?: boolean,
 *   pickupDate?: string,       // YYYY-MM-DD, prazno = danas / sledeći radni dan
 *   pickupFrom?: string,       // HH:MM
 *   pickupTo?: string,         // HH:MM
 *   reports?: { mode: 1 | 2, type: 1 | 2 | 3, address: string }[],
 * }} BexShipmentInput
 */

/**
 * Sastavlja jedan element `shipmentslist` po dokumentaciji. BEX traži SVA polja; neiskorišćena
 * idu kao "" / 0 / false. Pošiljalac je uvek naš nalog (NameType 3 = KlijentId).
 *
 * @param {BexShipmentInput} input
 * @param {{ clientId: string }} sender
 */
export function buildShipment(input, sender) {
  const problems = [];
  const r = input.recipient;
  if (!sender.clientId) problems.push("nedostaje KlijentId pošiljaoca");

  const packages = input.packages;
  if (!Number.isInteger(packages) || packages < 1 || packages > 99) problems.push("broj paketa mora biti 1–99");

  let category = input.category;
  if (category === undefined) {
    if (input.weightKg === undefined) problems.push("potrebna je težina ili kategorija");
    else category = categoryForWeight(input.weightKg);
  } else if (!(category in STANDARD_CATEGORIES)) problems.push(`nepoznata kategorija ${category}`);
  const weight = category === 31 ? Math.ceil(input.weightKg ?? 0) : 0;
  if (category === 31 && weight <= 50) problems.push("za kategoriju preko 50 kg potrebna je težina veća od 50 kg");

  const cod = input.codAmount ?? 0;
  if (!Number.isInteger(cod) || cod < 0) problems.push("otkup mora biti ceo broj dinara");
  if (cod > MAX_COD_RSD) problems.push(`otkup je najviše ${MAX_COD_RSD} RSD`);
  const codAccount = (input.codAccount ?? "").trim();
  if (cod > 0 && !codAccount) problems.push("za otkup je potreban tekući račun");
  const codReference = (input.codReference ?? "").trim();
  if (codReference && !/^\d{1,20}$/.test(codReference)) problems.push("poziv na broj: samo cifre, najviše 20");

  if (!r || (r.kind !== "company" && r.kind !== "person")) problems.push("primalac mora biti firma ili fizičko lice");
  else {
    if (!r.name?.trim()) problems.push("nedostaje naziv / prezime primaoca");
    if (r.kind === "person" && !r.firstName?.trim()) problems.push("nedostaje ime primaoca");
    if (r.kind === "company" && r.taxId?.trim() && !/^\d{9}$/.test(r.taxId.trim())) problems.push("PIB primaoca mora imati 9 cifara");
    if (!r.phone?.trim()) problems.push("telefon primaoca je obavezan");
    if (!r.place?.trim() && r.placeId === undefined) problems.push("nedostaje mesto primaoca");
    if (!r.street?.trim() && r.streetId === undefined) problems.push("nedostaje ulica primaoca");
    if (r.streetId !== undefined && r.placeId === undefined) problems.push("id ulice bez id mesta");
  }
  for (const rep of input.reports ?? []) {
    if (![1, 2].includes(rep.mode) || ![1, 2, 3].includes(rep.type) || !rep.address?.trim()) {
      problems.push("neispravno obaveštenje (reports)");
    }
  }
  if (problems.length) throw new BexError("invalid_shipment", problems.join("; "));

  const house = r.apartment !== undefined
    ? { houseNumber: splitHouseNumber(r.houseNumber).houseNumber, apartment: r.apartment }
    : splitHouseNumber(r.houseNumber);
  const adressType = r.placeId !== undefined ? (r.streetId !== undefined ? 3 : 2) : 1;

  const senderTask = {
    type: 1,
    nameType: 3,
    name1: cut(sender.clientId, 50),
    name2: "",
    taxId: "",
    adressType: 1,
    municipalities: 0,
    place: "",
    street: "",
    houseNumber: 0,
    apartment: "",
    contactPerson: "",
    phone: "",
    date: input.pickupDate ?? "",
    timeFrom: input.pickupFrom ?? "",
    timeTo: input.pickupTo ?? "",
    preNotification: 0,
    comment: "",
    parcelShop: 0,
  };
  const recipientTask = {
    type: 2,
    nameType: r.kind === "company" ? 2 : 1,
    name1: cut(r.name, 50),
    name2: r.kind === "person" ? cut(r.firstName ?? "", 50) : "",
    taxId: r.kind === "company" ? (r.taxId ?? "").trim() : "",
    adressType,
    municipalities: 0,
    place: cut(r.placeId !== undefined ? String(r.placeId) : r.place, 45),
    street: cut(r.streetId !== undefined ? String(r.streetId) : r.street, 50),
    houseNumber: house.houseNumber,
    apartment: cut(house.apartment, 8),
    contactPerson: cut(r.contactPerson ?? "", 50),
    phone: cut(r.phone, 50),
    date: "",
    timeFrom: "",
    timeTo: "",
    preNotification: r.preNotification ?? 0,
    comment: cut(r.comment ?? "", 255),
    parcelShop: r.parcelShop ?? 0,
  };

  return {
    shipmentId: 0,
    serviceSpeed: 1,
    shipmentType: 1,
    shipmentCategory: category,
    shipmentWeight: weight,
    totalPackages: packages,
    invoiceAmount: 0,
    shipmentContents: input.contents ?? CONTENTS_AUTO_PARTS,
    commentPublic: cut(input.publicNote ?? "", 255),
    commentPrivate: cut(input.privateNote ?? "", 255),
    personalDelivery: input.personalDelivery ?? false,
    returnSignedInvoices: input.returnSignedInvoices ?? false,
    returnSignedConfirmation: input.returnSignedConfirmation ?? false,
    returnPackage: false,
    payType: input.payType ?? PAY_TYPE.CONTRACT_INVOICE,
    insuranceAmount: input.insuranceAmount ?? 0,
    payToSender: cod,
    payToSenderViaAccount: cod > 0,
    sendersAccountNumber: cod > 0 ? cut(codAccount, 50) : "",
    bankTransferComment: codReference,
    tasks: [senderTask, recipientTask],
    reports: (input.reports ?? []).map((rep) => ({ mode: rep.mode, type: rep.type, adress: cut(rep.address, 50) })),
  };
}

function cut(/** @type {string} */ s, /** @type {number} */ n) {
  return String(s ?? "").trim().slice(0, n);
}

/**
 * Odgovor postShipments → jednoobrazan rezultat. Greška celog zahteva (reqstate=false) baca
 * BexError; greška pojedinačne pošiljke ostaje u listi (ok=false), da pozivalac zna koja je prošla.
 *
 * @param {unknown} body
 */
export function parsePostShipmentsResponse(body) {
  const b = /** @type {any} */ (body);
  if (!b || typeof b !== "object") throw new BexError("bad_response", "BEX je vratio neočekivan odgovor.");
  if (b.reqstate === false) throw new BexError("rejected", `BEX je odbio zahtev: ${text(b.reqerr)}`);
  const list = Array.isArray(b.shipmentsResultList) ? b.shipmentsResultList : null;
  if (!list) throw new BexError("bad_response", "BEX odgovor nema listu pošiljaka.");
  return list.map((/** @type {any} */ s) => ({
    ok: s?.state === true && Number.isInteger(s?.shipmentId) && s.shipmentId > 0,
    shipmentId: Number.isInteger(s?.shipmentId) && s.shipmentId > 0 ? s.shipmentId : null,
    error: s?.state === true ? null : text(s?.err) || "nepoznata greška",
  }));
}

function text(/** @type {unknown} */ v) {
  return typeof v === "string" ? v.trim() : "";
}

/* ------------------------------------------------------------------------------------------ */
/* Statusi                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Statusi iz dokumentacije (ShipmentHistory). Nepoznat kod ostaje vidljiv kao „ostalo". */
const STATUS = new Map([
  [-51, { phase: "customs", label: "Na carini" }],
  [-21, { phase: "address_check", label: "Provera adrese" }],
  [1, { phase: "registered", label: "Evidentirano" }],
  [11, { phase: "picked_up", label: "Preuzeto od nas" }],
  [21, { phase: "delivered", label: "Dostavljeno" }],
  [25, { phase: "returning", label: "Vraća se pošiljaocu" }],
  [30, { phase: "returned", label: "Vraćeno pošiljaocu" }],
]);

export function statusView(/** @type {number} */ code, /** @type {string} */ bexName = "") {
  return STATUS.get(code) ?? { phase: "other", label: bexName || `Status ${code}` };
}

/** @param {unknown} body */
export function parseShipmentHistory(body) {
  const b = /** @type {any} */ (body);
  if (!b || typeof b !== "object" || !Array.isArray(b.listShipmentHistory)) {
    throw new BexError("bad_response", "BEX odgovor nema istoriju pošiljke.");
  }
  const events = b.listShipmentHistory
    .map((/** @type {any} */ e) => ({
      statusCode: Number(e?.statusCode),
      ...statusView(Number(e?.statusCode), text(e?.statusName)),
      bexName: text(e?.statusName),
      location: text(e?.statusLocation),
      at: text(e?.timeStamp),
      timeZone: text(e?.timeZone),
    }))
    .sort((/** @type {{at:string}} */ a, /** @type {{at:string}} */ b2) => a.at.localeCompare(b2.at));
  return { prediction: text(b.eventPrediction), events, current: events.at(-1) ?? null };
}

/* ------------------------------------------------------------------------------------------ */
/* HTTP klijent                                                                                */
/* ------------------------------------------------------------------------------------------ */

/**
 * @param {{ config: ReturnType<typeof readBexConfig>, fetchImpl?: typeof fetch, timeoutMs?: number }} opts
 */
export function createBexClient({ config, fetchImpl = globalThis.fetch, timeoutMs = 20_000 }) {
  if (config.state !== "ready") {
    throw new BexError(config.state === "off" ? "disabled" : "not_configured", "BEX integracija nije podešena.");
  }

  /** @param {string} url @param {{ method?: string, body?: unknown }} [o] */
  async function call(url, o = {}) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: o.method ?? "GET",
        headers: {
          "X-AUTH-TOKEN": config.token,
          Accept: "application/json",
          ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (err) {
      const name = /** @type {any} */ (err)?.name;
      throw name === "TimeoutError" || name === "AbortError"
        ? new BexError("timeout", "BEX nije odgovorio na vreme.")
        : new BexError("network", "BEX servis nije dostupan.");
    }
    if (res.status === 401 || res.status === 403) {
      throw new BexError("unauthorized", "BEX je odbio pristupni ključ.", { status: res.status });
    }
    if (!res.ok) throw new BexError("http", `BEX greška ${res.status}.`, { status: res.status });
    try {
      return await res.json();
    } catch {
      throw new BexError("bad_response", "BEX odgovor nije ispravan JSON.", { status: res.status });
    }
  }

  const ship = (/** @type {string} */ path) => new URL(path, config.shipUrl).toString();
  const integ = (/** @type {string} */ path, /** @type {Record<string, string | number>} */ q = {}) => {
    const u = new URL(path, config.integrationsUrl);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, String(v));
    return u.toString();
  };

  return {
    /** Najava jedne ili više pošiljaka. Vraća rezultat po pošiljci, istim redom. */
    async postShipments(/** @type {BexShipmentInput[]} */ inputs) {
      const list = inputs.map((i) => buildShipment(i, { clientId: config.clientId }));
      return parsePostShipmentsResponse(await call(ship("postShipments"), { method: "POST", body: { shipmentslist: list } }));
    },

    /** Otkazivanje najave (pre preuzimanja). */
    async deleteShipment(/** @type {number} */ shipmentId) {
      positiveId(shipmentId);
      const b = /** @type {any} */ (
        await call(ship("deleteShipments"), { method: "POST", body: { shipmentid: shipmentId, mtype: 1, lang: 1 } })
      );
      if (b?.state !== true) throw new BexError("rejected", `BEX nije otkazao pošiljku: ${text(b?.err) || "bez opisa"}`);
      return { shipmentId };
    },

    async shipmentHistory(/** @type {number} */ shipmentId) {
      positiveId(shipmentId);
      return parseShipmentHistory(await call(integ("Shipments/shipmentHistory", { trackingValue: shipmentId })));
    },

    /**
     * Adresnica kao PDF. pageSize 6 = A6 (nalepnica), 4 = A4 sa 4 adresnice.
     * @param {{ shipmentId: number, pageSize?: 4 | 6, pagePosition?: number, parcelNo?: number }} o
     */
    async label({ shipmentId, pageSize = 6, pagePosition = 0, parcelNo = 0 }) {
      positiveId(shipmentId);
      const b = /** @type {any} */ (
        await call(integ("Shipments/getLabelWithProperties", { pageSize, pagePosition, shipmentId, parcelNo }))
      );
      if (b?.state !== true || typeof b?.parcelLabel !== "string") {
        throw new BexError("rejected", `BEX nije vratio adresnicu: ${text(b?.err) || "bez opisa"}`);
      }
      const pdf = Buffer.from(b.parcelLabel, "base64");
      if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
        throw new BexError("bad_response", "Adresnica nije PDF.");
      }
      return pdf;
    },

    async municipalities() {
      return list(await call(integ("Addresses/Municipalities")));
    },
    async settlements(/** @type {number} */ municipalityId = 0) {
      return list(await call(integ("Addresses/Settlements", { municipalityId })));
    },
    async streets(/** @type {number} */ settlementId) {
      positiveId(settlementId);
      return list(await call(integ("Addresses/Streets", { settlementId })));
    },
  };
}

function positiveId(/** @type {number} */ id) {
  if (!Number.isInteger(id) || id <= 0) throw new BexError("invalid_id", "Neispravan broj pošiljke ili id.");
}

function list(/** @type {unknown} */ body) {
  if (!Array.isArray(body)) throw new BexError("bad_response", "BEX odgovor nije lista.");
  return body;
}
