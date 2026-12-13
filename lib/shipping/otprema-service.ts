import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import type { PortalUser } from "@/lib/authz/session";
import { can } from "@/lib/authz/permissions.mjs";
import { BexError, createBexClient, publicBexStatus, readBexConfig } from "@/lib/bex/client.mjs";
import {
  addressProblems,
  ANNOUNCEABLE,
  bexPib,
  bexTimestamp,
  isIsoDate,
  privateNoteFor,
  validateParcel,
} from "@/lib/shipping/otpremaRules.mjs";

/**
 * Otprema preko BEX-a (0069). Ekran „Otprema danas": otpremnice dana po kupcu → magacioner upiše
 * težinu i broj paketa (nacrt) → na kraju dana sve najavi BEX-u → adresnice (A4, 4 po listu).
 *
 * BEX se zove samo odavde, nikad iz klijentskog koda; token ostaje na serveru.
 */

type Exec = { execute: ReturnType<typeof getDb>["execute"] };
export class OtpremaError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actor = (u: PortalUser) => ({ id: u.id, name: u.name, role: u.role });

async function hasTables(exec: Exec) {
  const [r] = [...(await exec.execute<{ ok: boolean }>(sql`SELECT to_regclass('public.bex_shipments') IS NOT NULL AS ok`))];
  return Boolean(r?.ok);
}

function requireShipper(user: PortalUser) {
  if (!can(user, "shipments:create")) throw new OtpremaError("Nemate dozvolu za otpremu.");
}

export function bexStatus() {
  return publicBexStatus(readBexConfig(process.env));
}

/* ------------------------------------------------------------------------------------------ */
/* Pregled dana                                                                                */
/* ------------------------------------------------------------------------------------------ */

export type DeliveryAddress = {
  id: string;
  recipientName: string;
  place: string;
  street: string;
  houseNumber: string;
  phone: string;
  contactPerson: string | null;
  source: string;
};

export type ShipmentView = {
  id: string;
  status: string;
  shipDate: string;
  packages: number;
  weightKg: number;
  category: number;
  notePublic: string | null;
  bexShipmentId: number | null;
  error: string | null;
  lastStatusName: string | null;
  lastStatusAt: string | null;
  deliveredAt: string | null;
  announcedAt: string | null;
  address: string;
  invoiceIds: string[];
};

export type DayCustomer = {
  customerId: string;
  customerName: string;
  customerCity: string | null;
  invoices: { id: string; number: string; total: number; shipmentId: string | null }[];
  address: DeliveryAddress | null;
  addressProblems: string[];
  shipments: ShipmentView[];
  /** Pošiljke kupca (ovaj dan do +3 dana) sa kojima se otpremnica ovog dana može povezati naknadno. */
  linkable: { id: string; shipDate: string; status: string; bexShipmentId: number | null }[];
  /** Kupac je ručno dodat na dan („Dodajte pošiljku“), bez otpremnice. */
  added: boolean;
};

export type OtpremaDay = {
  date: string;
  ready: boolean;
  customers: DayCustomer[];
  totals: { drafts: number; announced: number; unknown: number; failed: number; packages: number; weightKg: number };
};

export async function loadOtpremaDay(date: string, addCustomerId?: string | null): Promise<OtpremaDay> {
  if (!isIsoDate(date)) throw new OtpremaError("Neispravan datum.");
  const db = getDb();
  const empty = { drafts: 0, announced: 0, unknown: 0, failed: 0, packages: 0, weightKg: 0 };
  if (!(await hasTables(db))) return { date, ready: false, customers: [], totals: empty };

  const invoices = [...(await db.execute<{
    id: string; number: string; total: string; customer_id: string; customer_name: string; city: string | null; shipment_id: string | null;
  }>(sql`
    SELECT i.id, i.number, i.total_amount::text AS total, i.customer_id, c.name AS customer_name, c.city, l.shipment_id
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      LEFT JOIN bex_shipment_invoices l ON l.invoice_id = i.id
     WHERE i.document_kind = 'faktura' AND i.issued_on = ${date}::date AND i.total_amount > 0
     ORDER BY c.name, i.number`))];

  const shipments = [...(await db.execute<{
    id: string; customer_id: string; customer_name: string; city: string | null; status: string; ship_date: string; packages: number;
    weight_kg: string; category: number; note_public: string | null; bex_shipment_id: string | null; error: string | null;
    last_status_name: string | null; last_status_at: string | null; delivered_at: string | null; announced_at: string | null;
    recipient_name: string; place: string; street: string; house_number: string; invoice_ids: string[] | null;
  }>(sql`
    SELECT s.id, s.customer_id, c.name AS customer_name, c.city, s.status, s.ship_date::text, s.packages, s.weight_kg::text, s.category,
           s.note_public, s.bex_shipment_id::text, s.error, s.last_status_name, s.last_status_at::text, s.delivered_at::text,
           s.announced_at::text, s.recipient_name, s.place, s.street, s.house_number,
           (SELECT array_agg(l.invoice_id::text) FROM bex_shipment_invoices l WHERE l.shipment_id = s.id) AS invoice_ids
      FROM bex_shipments s
      JOIN customers c ON c.id = s.customer_id
     WHERE (s.ship_date = ${date}::date AND s.status <> 'otkazano')
        OR s.id IN (SELECT l.shipment_id FROM bex_shipment_invoices l JOIN invoices i ON i.id = l.invoice_id WHERE i.issued_on = ${date}::date)
     ORDER BY s.created_at`))];

  const extra =
    addCustomerId && UUID.test(addCustomerId)
      ? [...(await db.execute<{ id: string; name: string; city: string | null }>(sql`
          SELECT id, name, city FROM customers WHERE id = ${addCustomerId}::uuid`))][0] ?? null
      : null;
  const customerIds = [
    ...new Set([...invoices.map((i) => i.customer_id), ...shipments.map((s) => s.customer_id), ...(extra ? [extra.id] : [])]),
  ];
  const addresses = customerIds.length
    ? [...(await db.execute<{
        id: string; customer_id: string; recipient_name: string; place: string; street: string; house_number: string;
        phone: string; contact_person: string | null; source: string;
      }>(sql`
        SELECT id, customer_id, recipient_name, place, street, house_number, phone, contact_person, source
          FROM customer_delivery_addresses
         WHERE is_default AND customer_id IN (${sql.join(customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`))]
    : [];
  const addrBy = new Map(addresses.map((a) => [a.customer_id, a]));

  const byCustomer = new Map<string, DayCustomer>();
  const ensure = (id: string, name: string, city: string | null) => {
    let c = byCustomer.get(id);
    if (!c) {
      const a = addrBy.get(id);
      const address: DeliveryAddress | null = a
        ? { id: a.id, recipientName: a.recipient_name, place: a.place, street: a.street, houseNumber: a.house_number, phone: a.phone, contactPerson: a.contact_person, source: a.source }
        : null;
      c = {
        customerId: id, customerName: name, customerCity: city, invoices: [], address, addressProblems: addressProblems(address),
        shipments: [], linkable: [], added: false,
      };
      byCustomer.set(id, c);
    }
    return c;
  };
  for (const i of invoices) {
    ensure(i.customer_id, i.customer_name, i.city).invoices.push({ id: i.id, number: i.number, total: Number(i.total), shipmentId: i.shipment_id });
  }
  if (extra) ensure(extra.id, extra.name, extra.city).added = true;

  // Otpremnica često stigne posle najave (konektor šalje kasnije): ponudi pošiljke tog kupca od ovog dana do +3 dana.
  const freeCustomers = [...new Set(invoices.filter((i) => !i.shipment_id).map((i) => i.customer_id))];
  if (freeCustomers.length) {
    const rows = [...(await db.execute<{ id: string; customer_id: string; ship_date: string; status: string; bex_shipment_id: string | null }>(sql`
      SELECT id, customer_id, ship_date::text, status, bex_shipment_id::text FROM bex_shipments
       WHERE status IN ('nacrt', 'greska', 'najavljeno')
         AND ship_date BETWEEN ${date}::date AND ${date}::date + 3
         AND customer_id IN (${sql.join(freeCustomers.map((id) => sql`${id}::uuid`), sql`, `)})
       ORDER BY ship_date, created_at`))];
    for (const r of rows) {
      byCustomer.get(r.customer_id)?.linkable.push({
        id: r.id, shipDate: r.ship_date, status: r.status, bexShipmentId: r.bex_shipment_id === null ? null : Number(r.bex_shipment_id),
      });
    }
  }

  const totals = { ...empty };
  for (const s of shipments) {
    const view: ShipmentView = {
      id: s.id,
      status: s.status,
      shipDate: s.ship_date,
      packages: s.packages,
      weightKg: Number(s.weight_kg),
      category: s.category,
      notePublic: s.note_public,
      bexShipmentId: s.bex_shipment_id === null ? null : Number(s.bex_shipment_id),
      error: s.error,
      lastStatusName: s.last_status_name,
      lastStatusAt: s.last_status_at,
      deliveredAt: s.delivered_at,
      announcedAt: s.announced_at,
      address: `${s.recipient_name}, ${s.street}${s.house_number ? ` ${s.house_number}` : ""}, ${s.place}`,
      invoiceIds: s.invoice_ids ?? [],
    };
    ensure(s.customer_id, s.customer_name, s.city).shipments.push(view);
    if (s.status === "otkazano") continue;
    if (s.status === "nacrt") totals.drafts += 1;
    if (s.status === "najavljeno") totals.announced += 1;
    if (s.status === "nepoznato" || s.status === "slanje") totals.unknown += 1;
    if (s.status === "greska") totals.failed += 1;
    totals.packages += s.packages;
    totals.weightKg += view.weightKg;
  }
  const customers = [...byCustomer.values()].sort((a, b) => a.customerName.localeCompare(b.customerName, "sr-Latn"));
  return { date, ready: true, customers, totals };
}

/* ------------------------------------------------------------------------------------------ */
/* Adresa za dostavu                                                                           */
/* ------------------------------------------------------------------------------------------ */

export type AddressInput = {
  recipientName: string;
  place: string;
  street: string;
  houseNumber: string;
  phone: string;
  contactPerson?: string | null;
};

function cleanAddress(a: AddressInput) {
  const t = (s: string | null | undefined, n: number) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
  const out = {
    recipientName: t(a.recipientName, 50),
    place: t(a.place, 45),
    street: t(a.street, 50),
    houseNumber: t(a.houseNumber, 20),
    phone: t(a.phone, 50),
    contactPerson: t(a.contactPerson, 50) || null,
  };
  const problems = addressProblems(out);
  if (problems.length) throw new OtpremaError(problems.join(" "));
  return out;
}

/** Postavlja podrazumevanu adresu kupca (stara prestaje da bude podrazumevana, ne briše se). */
export async function saveDeliveryAddress(user: PortalUser, customerId: string, input: AddressInput) {
  requireShipper(user);
  if (!UUID.test(customerId)) throw new OtpremaError("Neispravan kupac.");
  const a = cleanAddress(input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [c] = [...(await tx.execute<{ name: string }>(sql`SELECT name FROM customers WHERE id = ${customerId}::uuid`))];
    if (!c) throw new OtpremaError("Kupac ne postoji.");
    await tx.execute(sql`UPDATE customer_delivery_addresses SET is_default = false, updated_at = now() WHERE customer_id = ${customerId}::uuid AND is_default`);
    const [row] = [...(await tx.execute<{ id: string }>(sql`
      INSERT INTO customer_delivery_addresses (customer_id, recipient_name, place, street, house_number, phone, contact_person, is_default, source, created_by)
      VALUES (${customerId}::uuid, ${a.recipientName}, ${a.place}, ${a.street}, ${a.houseNumber}, ${a.phone}, ${a.contactPerson}, true, 'rucno', ${user.id}::uuid)
      RETURNING id`))];
    // Nacrti istog kupca dobijaju novu adresu (najavljene pošiljke se ne menjaju).
    await tx.execute(sql`
      UPDATE bex_shipments SET recipient_name = ${a.recipientName}, place = ${a.place}, street = ${a.street}, house_number = ${a.houseNumber},
             phone = ${a.phone}, contact_person = ${a.contactPerson}, updated_at = now()
       WHERE customer_id = ${customerId}::uuid AND status IN ('nacrt', 'greska')`);
    await recordAudit(
      { actor: actor(user), action: AUDIT_ACTIONS.deliveryAddressSaved, entityType: "Kupac", entityId: customerId, entityLabel: c.name, after: a },
      tx as never,
    );
    return { id: row.id };
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Nacrt pošiljke                                                                              */
/* ------------------------------------------------------------------------------------------ */

/**
 * Čuva (ili menja) nacrt pošiljke kupca za dan: izabrane otpremnice, težina, broj paketa, napomena
 * za adresnicu. Jedan nacrt po kupcu i danu; otpremnica u drugoj živoj pošiljci se ne preuzima.
 */
export async function saveShipmentDraft(
  user: PortalUser,
  input: { customerId: string; date: string; invoiceIds: string[]; weightKg: number | null; packages: number | null; notePublic?: string | null },
) {
  requireShipper(user);
  if (!UUID.test(input.customerId)) throw new OtpremaError("Neispravan kupac.");
  if (!isIsoDate(input.date)) throw new OtpremaError("Neispravan datum.");
  const v = validateParcel({ weightKg: input.weightKg, packages: input.packages });
  if (!v.ok) throw new OtpremaError(v.errors.join(" "));
  const invoiceIds = [...new Set(input.invoiceIds.filter((id) => UUID.test(id)))].slice(0, 50);
  const notePublic = input.notePublic?.trim().slice(0, 255) || null;
  const db = getDb();
  return db.transaction(async (tx) => {
    const [c] = [...(await tx.execute<{ name: string; pib: string | null }>(sql`SELECT name, pib FROM customers WHERE id = ${input.customerId}::uuid FOR SHARE`))];
    if (!c) throw new OtpremaError("Kupac ne postoji.");
    const [addr] = [...(await tx.execute<{ recipient_name: string; place: string; street: string; house_number: string; phone: string; contact_person: string | null }>(sql`
      SELECT recipient_name, place, street, house_number, phone, contact_person FROM customer_delivery_addresses
       WHERE customer_id = ${input.customerId}::uuid AND is_default`))];
    if (!addr) throw new OtpremaError("Kupac nema adresu za dostavu. Prvo upišite adresu.");

    if (invoiceIds.length) {
      const own = [...(await tx.execute<{ id: string; number: string }>(sql`
        SELECT id, number FROM invoices WHERE customer_id = ${input.customerId}::uuid AND document_kind = 'faktura'
           AND id IN (${sql.join(invoiceIds.map((id) => sql`${id}::uuid`), sql`, `)})`))];
      if (own.length !== invoiceIds.length) throw new OtpremaError("Izabrana otpremnica ne pripada ovom kupcu.");
    }

    const [draft] = [...(await tx.execute<{ id: string; status: string }>(sql`
      SELECT id, status FROM bex_shipments
       WHERE customer_id = ${input.customerId}::uuid AND ship_date = ${input.date}::date AND status IN ('nacrt', 'greska')
       ORDER BY created_at LIMIT 1 FOR UPDATE`))];

    const pib = bexPib(c.pib);
    let id: string;
    if (draft) {
      id = draft.id;
      await tx.execute(sql`
        UPDATE bex_shipments SET packages = ${input.packages}, weight_kg = ${input.weightKg}, category = ${v.category},
               note_public = ${notePublic}, recipient_name = ${addr.recipient_name}, recipient_pib = ${pib || null},
               place = ${addr.place}, street = ${addr.street}, house_number = ${addr.house_number}, phone = ${addr.phone},
               contact_person = ${addr.contact_person}, status = 'nacrt', error = NULL, updated_at = now()
         WHERE id = ${id}::uuid`);
      await tx.execute(sql`DELETE FROM bex_shipment_invoices WHERE shipment_id = ${id}::uuid`);
    } else {
      const [row] = [...(await tx.execute<{ id: string }>(sql`
        INSERT INTO bex_shipments (customer_id, ship_date, packages, weight_kg, category, note_public, recipient_name, recipient_pib,
                                   place, street, house_number, phone, contact_person, created_by)
        VALUES (${input.customerId}::uuid, ${input.date}::date, ${input.packages}, ${input.weightKg}, ${v.category}, ${notePublic},
                ${addr.recipient_name}, ${pib || null}, ${addr.place}, ${addr.street}, ${addr.house_number}, ${addr.phone},
                ${addr.contact_person}, ${user.id}::uuid)
        RETURNING id`))];
      id = row.id;
    }
    for (const invoiceId of invoiceIds) {
      const taken = [...(await tx.execute<{ shipment_id: string }>(sql`
        INSERT INTO bex_shipment_invoices (shipment_id, invoice_id) VALUES (${id}::uuid, ${invoiceId}::uuid)
        ON CONFLICT (invoice_id) DO NOTHING RETURNING shipment_id`))];
      if (!taken.length) throw new OtpremaError("Jedna od otpremnica je već u drugoj pošiljci.");
    }
    await recordAudit(
      {
        actor: actor(user),
        action: AUDIT_ACTIONS.shipmentDraftSaved,
        entityType: "Pošiljka",
        entityId: id,
        entityLabel: `${c.name} · ${input.date}`,
        after: { paketa: input.packages, kg: input.weightKg, kategorija: v.category, otpremnica: invoiceIds.length },
      },
      tx as never,
    );
    return { id };
  });
}

/** Kupci za „Dodajte pošiljku“: pretraga po nazivu, gradu ili PIB-u. */
export async function searchShipmentCustomers(user: PortalUser, query: string) {
  requireShipper(user);
  const q = query.trim().replace(/\s+/g, " ").slice(0, 60);
  if (q.length < 2) return [];
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const db = getDb();
  const ready = await hasTables(db);
  const rows = [...(await db.execute<{ id: string; name: string; city: string | null; pib: string | null; has_address: boolean }>(sql`
    SELECT c.id, c.name, c.city, c.pib,
           ${ready ? sql`EXISTS (SELECT 1 FROM customer_delivery_addresses a WHERE a.customer_id = c.id AND a.is_default)` : sql`false`} AS has_address
      FROM customers c
     WHERE c.active AND (c.name ILIKE ${like} OR c.city ILIKE ${like} OR c.pib = ${q})
     ORDER BY (c.name ILIKE ${`${q}%`}) DESC, c.name
     LIMIT 15`))];
  return rows.map((r) => ({ id: r.id, name: r.name, city: r.city, pib: r.pib, hasAddress: Boolean(r.has_address) }));
}

/**
 * Naknadno povezivanje otpremnica sa već postojećom pošiljkom (i najavljenom): menja se samo veza
 * u našoj bazi, BEX se ne zove. Otpremnica može biti u najviše jednoj pošiljci.
 */
export async function linkInvoicesToShipment(user: PortalUser, input: { shipmentId: string; invoiceIds: string[] }) {
  requireShipper(user);
  if (!UUID.test(input.shipmentId)) throw new OtpremaError("Neispravna pošiljka.");
  const invoiceIds = [...new Set(input.invoiceIds.filter((id) => UUID.test(id)))].slice(0, 50);
  if (!invoiceIds.length) throw new OtpremaError("Izaberite otpremnicu.");
  return getDb().transaction(async (tx) => {
    const [s] = [...(await tx.execute<{ customer_id: string; status: string; name: string; ship_date: string }>(sql`
      SELECT s.customer_id, s.status, c.name, s.ship_date::text FROM bex_shipments s JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ${input.shipmentId}::uuid FOR UPDATE OF s`))];
    if (!s) throw new OtpremaError("Pošiljka ne postoji.");
    if (s.status === "otkazano") throw new OtpremaError("Pošiljka je otkazana.");
    const own = [...(await tx.execute<{ id: string; number: string }>(sql`
      SELECT id, number FROM invoices WHERE customer_id = ${s.customer_id}::uuid AND document_kind = 'faktura'
         AND id IN (${sql.join(invoiceIds.map((id) => sql`${id}::uuid`), sql`, `)})`))];
    if (own.length !== invoiceIds.length) throw new OtpremaError("Izabrana otpremnica ne pripada kupcu ove pošiljke.");
    for (const invoiceId of invoiceIds) {
      const taken = [...(await tx.execute<{ shipment_id: string }>(sql`
        INSERT INTO bex_shipment_invoices (shipment_id, invoice_id) VALUES (${input.shipmentId}::uuid, ${invoiceId}::uuid)
        ON CONFLICT (invoice_id) DO NOTHING RETURNING shipment_id`))];
      if (!taken.length) throw new OtpremaError("Jedna od otpremnica je već u drugoj pošiljci.");
    }
    await recordAudit(
      {
        actor: actor(user),
        action: AUDIT_ACTIONS.shipmentInvoicesLinked,
        entityType: "Pošiljka",
        entityId: input.shipmentId,
        entityLabel: `${s.name} · ${s.ship_date}`,
        after: { otpremnice: own.map((i) => i.number) },
      },
      tx as never,
    );
    return { linked: own.length };
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Najava BEX-u                                                                                */
/* ------------------------------------------------------------------------------------------ */

type Claimed = {
  id: string; customer_id: string; packages: number; weight_kg: string; category: number; pay_type: number; contents: number;
  note_public: string | null; recipient_name: string; recipient_pib: string | null; place: string; street: string;
  house_number: string; phone: string; contact_person: string | null; invoice_numbers: string[] | null;
};

export type AnnounceResult = { announced: number; failed: { id: string; name: string; error: string }[]; unknown: number };

/**
 * Najavljuje izabrane nacrte (ili sve nacrte dana) jednim zahtevom.
 *  1. pod zaključavanjem prebaci „nacrt/greska" → „slanje" (drugi klik ili drugi prozor ne dobija ništa);
 *  2. pošalji BEX-u;
 *  3. upiši broj pošiljke ili grešku. Ako BEX ne odgovori, red ostaje „nepoznato" — ne šalje se ponovo
 *     automatski, jer je BEX možda primio pošiljku.
 */
export async function announceShipments(user: PortalUser, input: { date: string; ids?: string[] }): Promise<AnnounceResult> {
  requireShipper(user);
  if (!isIsoDate(input.date)) throw new OtpremaError("Neispravan datum.");
  const config = readBexConfig(process.env);
  if (config.state !== "ready") {
    throw new OtpremaError(
      config.state === "off" ? "BEX slanje nije uključeno (FEATURE_BEX)." : `BEX nije podešen: ${config.missing.join(", ")}.`,
    );
  }
  const bex = createBexClient({ config });
  const ids = (input.ids ?? []).filter((id) => UUID.test(id));
  const db = getDb();
  const announceable = [...ANNOUNCEABLE];

  const claimed = await db.transaction(async (tx) => {
    const rows = [...(await tx.execute<Claimed>(sql`
      WITH picked AS (
        SELECT id FROM bex_shipments
         WHERE ship_date = ${input.date}::date
           AND status IN (${sql.join(announceable.map((s) => sql`${s}`), sql`, `)})
           ${ids.length ? sql`AND id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
         ORDER BY created_at
         LIMIT 100
         FOR UPDATE SKIP LOCKED
      )
      UPDATE bex_shipments s SET status = 'slanje', error = NULL, updated_at = now()
        FROM picked WHERE s.id = picked.id
      RETURNING s.id, s.customer_id, s.packages, s.weight_kg::text, s.category, s.pay_type, s.contents, s.note_public,
                s.recipient_name, s.recipient_pib, s.place, s.street, s.house_number, s.phone, s.contact_person,
                (SELECT array_agg(i.number ORDER BY i.number) FROM bex_shipment_invoices l JOIN invoices i ON i.id = l.invoice_id
                  WHERE l.shipment_id = s.id) AS invoice_numbers`))];
    return rows;
  });
  if (!claimed.length) return { announced: 0, failed: [], unknown: 0 };

  const audit = (tx: unknown, action: string, row: Claimed, after: unknown, reason?: string) =>
    recordAudit(
      { actor: actor(user), action, entityType: "Pošiljka", entityId: row.id, entityLabel: `${row.recipient_name} · ${input.date}`, after, reason: reason ?? null },
      tx as never,
    );

  let results: { ok: boolean; shipmentId: number | null; error: string | null }[];
  try {
    results = await bex.postShipments(
      claimed.map((r) => ({
        recipient: {
          kind: "company" as const,
          name: r.recipient_name,
          taxId: r.recipient_pib ?? "",
          place: r.place,
          street: r.street,
          houseNumber: r.house_number,
          contactPerson: r.contact_person ?? "",
          phone: r.phone,
        },
        packages: r.packages,
        category: r.category,
        weightKg: Number(r.weight_kg),
        contents: r.contents,
        payType: r.pay_type as 1 | 2 | 6,
        publicNote: r.note_public ?? "",
        privateNote: privateNoteFor(r.invoice_numbers ?? []),
      })),
    );
  } catch (e) {
    // Podaci pošiljke ne valjaju (pre slanja) ili BEX odbio ceo zahtev → bezbedno vratiti u „greska".
    // Mreža / istek / neočekivan odgovor → „nepoznato": BEX je možda upisao pošiljke.
    const err = e instanceof BexError ? e : null;
    const safeToRetry = err !== null && (err.code === "invalid_shipment" || err.code === "rejected" || err.code === "unauthorized");
    const status = safeToRetry ? "greska" : "nepoznato";
    const message = err ? err.message : "Neočekivana greška pri slanju.";
    await db.transaction(async (tx) => {
      for (const r of claimed) {
        await tx.execute(sql`UPDATE bex_shipments SET status = ${status}, error = ${message.slice(0, 500)}, updated_at = now() WHERE id = ${r.id}::uuid`);
        await audit(tx, AUDIT_ACTIONS.shipmentAnnounceFailed, r, { stanje: status, kod: err?.code ?? "nepoznato" }, message);
      }
    });
    if (!err) throw e;
    return safeToRetry
      ? { announced: 0, failed: claimed.map((r) => ({ id: r.id, name: r.recipient_name, error: message })), unknown: 0 }
      : { announced: 0, failed: [], unknown: claimed.length };
  }

  const out: AnnounceResult = { announced: 0, failed: [], unknown: 0 };
  await db.transaction(async (tx) => {
    for (let i = 0; i < claimed.length; i += 1) {
      const row = claimed[i];
      const r = results[i];
      if (r?.ok && r.shipmentId) {
        await tx.execute(sql`
          UPDATE bex_shipments SET status = 'najavljeno', bex_shipment_id = ${r.shipmentId}, error = NULL,
                 announced_at = now(), announced_by = ${user.id}::uuid, updated_at = now()
           WHERE id = ${row.id}::uuid`);
        await audit(tx, AUDIT_ACTIONS.shipmentAnnounced, row, { bex: r.shipmentId, paketa: row.packages });
        out.announced += 1;
      } else if (r) {
        const error = (r.error ?? "BEX nije primio pošiljku.").slice(0, 500);
        await tx.execute(sql`UPDATE bex_shipments SET status = 'greska', error = ${error}, updated_at = now() WHERE id = ${row.id}::uuid`);
        await audit(tx, AUDIT_ACTIONS.shipmentAnnounceFailed, row, { stanje: "greska" }, error);
        out.failed.push({ id: row.id, name: row.recipient_name, error });
      } else {
        // BEX je vratio kraću listu nego što je poslato — ne znamo za ovu.
        await tx.execute(sql`UPDATE bex_shipments SET status = 'nepoznato', error = 'BEX nije vratio rezultat za ovu pošiljku.', updated_at = now() WHERE id = ${row.id}::uuid`);
        out.unknown += 1;
      }
    }
  });
  return out;
}

/**
 * „Proveriti u BEX portalu": čovek je pogledao BEX portal. Ili upiše broj pošiljke koju je BEX primio,
 * ili potvrdi da je nema (vraća se u nacrt i može ponovo).
 */
export async function resolveUnknownShipment(user: PortalUser, input: { id: string; bexShipmentId: number | null }) {
  requireShipper(user);
  if (!UUID.test(input.id)) throw new OtpremaError("Neispravna pošiljka.");
  if (input.bexShipmentId !== null && !(Number.isInteger(input.bexShipmentId) && input.bexShipmentId > 0)) {
    throw new OtpremaError("Broj BEX pošiljke mora biti ceo broj.");
  }
  const db = getDb();
  return db.transaction(async (tx) => {
    const [s] = [...(await tx.execute<{ status: string; recipient_name: string; ship_date: string }>(sql`
      SELECT status, recipient_name, ship_date::text FROM bex_shipments WHERE id = ${input.id}::uuid FOR UPDATE`))];
    if (!s) throw new OtpremaError("Pošiljka ne postoji.");
    if (s.status !== "nepoznato" && s.status !== "slanje") throw new OtpremaError("Pošiljka nije u stanju za proveru.");
    if (input.bexShipmentId) {
      await tx.execute(sql`
        UPDATE bex_shipments SET status = 'najavljeno', bex_shipment_id = ${input.bexShipmentId}, error = NULL,
               announced_at = now(), announced_by = ${user.id}::uuid, updated_at = now() WHERE id = ${input.id}::uuid`);
    } else {
      await tx.execute(sql`UPDATE bex_shipments SET status = 'nacrt', error = NULL, updated_at = now() WHERE id = ${input.id}::uuid`);
    }
    await recordAudit(
      {
        actor: actor(user),
        action: input.bexShipmentId ? AUDIT_ACTIONS.shipmentAnnounced : AUDIT_ACTIONS.shipmentDraftSaved,
        entityType: "Pošiljka",
        entityId: input.id,
        entityLabel: `${s.recipient_name} · ${s.ship_date}`,
        after: { provereno_u_bex_portalu: true, bex: input.bexShipmentId },
      },
      tx as never,
    );
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Otkazivanje                                                                                 */
/* ------------------------------------------------------------------------------------------ */

export async function cancelShipment(user: PortalUser, id: string, reason: string) {
  requireShipper(user);
  if (!UUID.test(id)) throw new OtpremaError("Neispravna pošiljka.");
  const why = reason.trim().slice(0, 200);
  const db = getDb();
  const [s] = [...(await db.execute<{ status: string; bex_shipment_id: string | null; recipient_name: string; ship_date: string }>(sql`
    SELECT status, bex_shipment_id::text, recipient_name, ship_date::text FROM bex_shipments WHERE id = ${id}::uuid`))];
  if (!s) throw new OtpremaError("Pošiljka ne postoji.");
  if (s.status === "otkazano") return;
  if (s.status === "slanje" || s.status === "nepoznato") {
    throw new OtpremaError("Pošiljka je u proveri — prvo pogledajte BEX portal i upišite ishod.");
  }
  if (s.status === "najavljeno") {
    const config = readBexConfig(process.env);
    if (config.state !== "ready") throw new OtpremaError("BEX nije podešen, otkazivanje nije moguće odavde.");
    try {
      await createBexClient({ config }).deleteShipment(Number(s.bex_shipment_id));
    } catch (e) {
      if (e instanceof BexError) throw new OtpremaError(`BEX nije otkazao pošiljku: ${e.message}`);
      throw e;
    }
  }
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE bex_shipments SET status = 'otkazano', cancelled_at = now(), cancelled_by = ${user.id}::uuid, updated_at = now()
       WHERE id = ${id}::uuid AND status <> 'otkazano'`);
    await tx.execute(sql`DELETE FROM bex_shipment_invoices WHERE shipment_id = ${id}::uuid`);
    await recordAudit(
      {
        actor: actor(user),
        action: AUDIT_ACTIONS.shipmentCancelled,
        entityType: "Pošiljka",
        entityId: id,
        entityLabel: `${s.recipient_name} · ${s.ship_date}`,
        before: { stanje: s.status, bex: s.bex_shipment_id },
        reason: why || null,
      },
      tx as never,
    );
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Adresnica i statusi                                                                         */
/* ------------------------------------------------------------------------------------------ */

/** Adresnica najavljene pošiljke: A4 sa 4 polja (pageSize 4), od zadatog polja (0–3). */
export async function shipmentLabel(user: PortalUser, id: string, position = 0) {
  if (!can(user, "labels:print")) throw new OtpremaError("Nemate dozvolu za štampu adresnica.");
  if (!UUID.test(id)) throw new OtpremaError("Neispravna pošiljka.");
  const [s] = [...(await getDb().execute<{ status: string; bex_shipment_id: string | null }>(sql`
    SELECT status, bex_shipment_id::text FROM bex_shipments WHERE id = ${id}::uuid`))];
  if (!s?.bex_shipment_id || s.status !== "najavljeno") throw new OtpremaError("Pošiljka nije najavljena.");
  const config = readBexConfig(process.env);
  if (config.state !== "ready") throw new OtpremaError("BEX nije podešen.");
  const pagePosition = Number.isInteger(position) && position >= 0 && position <= 3 ? position : 0;
  return {
    bexShipmentId: Number(s.bex_shipment_id),
    pdf: await createBexClient({ config }).label({ shipmentId: Number(s.bex_shipment_id), pageSize: 4, pagePosition }),
  };
}

/** Osvežava status najavljenih, a još neisporučenih pošiljaka iz poslednjih 21 dana. */
export async function refreshShipmentStatuses(user: PortalUser, limit = 60) {
  if (!can(user, "view:otprema")) throw new OtpremaError("Nemate dozvolu.");
  const config = readBexConfig(process.env);
  if (config.state !== "ready") throw new OtpremaError("BEX nije podešen.");
  const bex = createBexClient({ config });
  const db = getDb();
  const rows = [...(await db.execute<{ id: string; bex_shipment_id: string }>(sql`
    SELECT id, bex_shipment_id::text FROM bex_shipments
     WHERE status = 'najavljeno' AND delivered_at IS NULL AND ship_date > current_date - 21
       AND (last_status_code IS NULL OR last_status_code NOT IN (21, 30))
     ORDER BY status_checked_at NULLS FIRST LIMIT ${limit}`))];
  let updated = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      const h = await bex.shipmentHistory(Number(r.bex_shipment_id));
      const cur = h.current;
      const deliveredEvent = h.events.find((e: { phase: string }) => e.phase === "delivered") as { at?: string; timeZone?: string } | undefined;
      await db.execute(sql`
        UPDATE bex_shipments SET status_checked_at = now(),
               last_status_code = ${cur ? cur.statusCode : null}, last_status_name = ${cur ? cur.label : null},
               last_status_at = ${bexTimestamp(cur?.at, cur?.timeZone)}::timestamptz,
               delivered_at = coalesce(delivered_at, ${bexTimestamp(deliveredEvent?.at, deliveredEvent?.timeZone)}::timestamptz)
         WHERE id = ${r.id}::uuid`);
      updated += 1;
    } catch {
      failed += 1;
    }
  }
  return { checked: rows.length, updated, failed };
}
