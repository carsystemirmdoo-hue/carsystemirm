/*
 * Otprema preko BEX-a (0069; odluke vlasnika 2026-12-08).
 *
 * Tok: Tamara izda račun-otpremnicu → magacioner spakuje, upiše težinu i broj paketa → na kraju
 * dana sve se odjednom najavi BEX-u i štampaju adresnice (A4, 4 po listu). Plaćanje po ugovoru
 * (naš trošak), bez otkupa — to su podrazumevane vrednosti; izuzetak se menja ručno.
 *
 * 1. `customer_delivery_addresses`: adresa za dostavu po kupcu (jedna podrazumevana). Izvor
 *    „bex_portal" = adresar iz BEX klijentskog portala (poslednja adresa na koju je išlo).
 * 2. `bex_shipments`: pošiljka sa snimkom adrese u trenutku slanja (kasnija izmena adrese kupca
 *    ne menja poslatu pošiljku) i stanjem najave.
 * 3. `bex_shipment_invoices`: koje otpremnice su u pošiljci. Jedna otpremnica je u najviše jednoj
 *    živoj pošiljci; otkazivanje briše vezu (trag ostaje u dnevniku).
 *
 * Zaštita od duplog slanja: najava prvo prebaci red u „slanje" pod zaključavanjem; samo red u
 * „nacrt" može da krene. Ako BEX ne odgovori (mreža/istek), red ide u „nepoznato" i NE šalje se
 * ponovo automatski — čovek proveri u BEX portalu.
 */
CREATE TABLE IF NOT EXISTS "customer_delivery_addresses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE RESTRICT,
  "recipient_name" text NOT NULL,
  "place" text NOT NULL,
  "street" text NOT NULL,
  "house_number" text NOT NULL DEFAULT '',
  "phone" text NOT NULL,
  "contact_person" text,
  "is_default" boolean NOT NULL DEFAULT true,
  "source" text NOT NULL,
  "source_note" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "customer_delivery_addresses_source_check" CHECK ("source" IN ('bex_portal', 'rucno')),
  CONSTRAINT "customer_delivery_addresses_len_check" CHECK (
    length("recipient_name") BETWEEN 1 AND 50 AND length("place") BETWEEN 1 AND 45
    AND length("street") BETWEEN 1 AND 50 AND length("house_number") <= 20
    AND length("phone") BETWEEN 6 AND 50 AND ("contact_person" IS NULL OR length("contact_person") <= 50)
  )
);
--> statement-breakpoint
-- Najviše jedna podrazumevana adresa po kupcu.
CREATE UNIQUE INDEX IF NOT EXISTS "customer_delivery_addresses_default_key"
  ON "customer_delivery_addresses" ("customer_id") WHERE "is_default";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bex_shipments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE RESTRICT,
  "ship_date" date NOT NULL,
  "status" text NOT NULL DEFAULT 'nacrt',
  "packages" integer NOT NULL,
  "weight_kg" numeric(8, 2) NOT NULL,
  "category" integer NOT NULL,
  "pay_type" integer NOT NULL DEFAULT 6,
  "contents" integer NOT NULL DEFAULT 12,
  "cod_amount" integer NOT NULL DEFAULT 0,
  "note_public" text,
  "note_private" text,
  -- Snimak adrese u trenutku pripreme (ne menja se kada se promeni adresa kupca).
  "recipient_name" text NOT NULL,
  "recipient_pib" text,
  "place" text NOT NULL,
  "street" text NOT NULL,
  "house_number" text NOT NULL DEFAULT '',
  "phone" text NOT NULL,
  "contact_person" text,
  "bex_shipment_id" bigint,
  "error" text,
  "last_status_code" integer,
  "last_status_name" text,
  "last_status_at" timestamp with time zone,
  "status_checked_at" timestamp with time zone,
  "delivered_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "announced_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "announced_at" timestamp with time zone,
  "cancelled_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "cancelled_at" timestamp with time zone,
  CONSTRAINT "bex_shipments_status_check" CHECK ("status" IN ('nacrt', 'slanje', 'najavljeno', 'greska', 'nepoznato', 'otkazano')),
  CONSTRAINT "bex_shipments_packages_check" CHECK ("packages" BETWEEN 1 AND 99),
  CONSTRAINT "bex_shipments_weight_check" CHECK ("weight_kg" > 0 AND "weight_kg" < 10000),
  CONSTRAINT "bex_shipments_cod_check" CHECK ("cod_amount" BETWEEN 0 AND 100000),
  CONSTRAINT "bex_shipments_pay_check" CHECK ("pay_type" IN (1, 2, 6)),
  CONSTRAINT "bex_shipments_announced_check" CHECK ("status" <> 'najavljeno' OR "bex_shipment_id" IS NOT NULL),
  CONSTRAINT "bex_shipments_cancelled_check" CHECK (("status" = 'otkazano') = ("cancelled_at" IS NOT NULL)),
  CONSTRAINT "bex_shipments_notes_check" CHECK (
    ("note_public" IS NULL OR length("note_public") <= 255) AND ("note_private" IS NULL OR length("note_private") <= 255)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bex_shipments_bex_id_key" ON "bex_shipments" ("bex_shipment_id") WHERE "bex_shipment_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bex_shipments_date_idx" ON "bex_shipments" ("ship_date", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bex_shipments_customer_idx" ON "bex_shipments" ("customer_id", "ship_date" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bex_shipment_invoices" (
  "shipment_id" uuid NOT NULL REFERENCES "bex_shipments"("id") ON DELETE CASCADE,
  "invoice_id" uuid NOT NULL REFERENCES "invoices"("id") ON DELETE RESTRICT,
  CONSTRAINT "bex_shipment_invoices_pkey" PRIMARY KEY ("shipment_id", "invoice_id")
);
--> statement-breakpoint
-- Otpremnica je u najviše jednoj pošiljci (otkazivanje briše vezu).
CREATE UNIQUE INDEX IF NOT EXISTS "bex_shipment_invoices_invoice_key" ON "bex_shipment_invoices" ("invoice_id");
