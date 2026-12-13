import { bigint, boolean, date, integer, numeric, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";

/*
 * Otprema preko BEX-a (migracija 0069). Pravila i ograničenja su u SQL-u migracije;
 * ovde je samo oblik tabela za upite.
 */

export const customerDeliveryAddresses = pgTable("customer_delivery_addresses", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id").notNull(),
  recipientName: text("recipient_name").notNull(),
  place: text("place").notNull(),
  street: text("street").notNull(),
  houseNumber: text("house_number").notNull().default(""),
  phone: text("phone").notNull(),
  contactPerson: text("contact_person"),
  isDefault: boolean("is_default").notNull().default(true),
  source: text("source").notNull(),
  sourceNote: text("source_note"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bexShipments = pgTable("bex_shipments", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id").notNull(),
  shipDate: date("ship_date").notNull(),
  status: text("status").notNull().default("nacrt"),
  packages: integer("packages").notNull(),
  weightKg: numeric("weight_kg", { precision: 8, scale: 2 }).notNull(),
  category: integer("category").notNull(),
  payType: integer("pay_type").notNull().default(6),
  contents: integer("contents").notNull().default(12),
  codAmount: integer("cod_amount").notNull().default(0),
  notePublic: text("note_public"),
  notePrivate: text("note_private"),
  recipientName: text("recipient_name").notNull(),
  recipientPib: text("recipient_pib"),
  place: text("place").notNull(),
  street: text("street").notNull(),
  houseNumber: text("house_number").notNull().default(""),
  phone: text("phone").notNull(),
  contactPerson: text("contact_person"),
  bexShipmentId: bigint("bex_shipment_id", { mode: "number" }),
  error: text("error"),
  lastStatusCode: integer("last_status_code"),
  lastStatusName: text("last_status_name"),
  lastStatusAt: timestamp("last_status_at", { withTimezone: true }),
  statusCheckedAt: timestamp("status_checked_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  announcedBy: uuid("announced_by").references(() => users.id, { onDelete: "restrict" }),
  announcedAt: timestamp("announced_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id, { onDelete: "restrict" }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
});

export const bexShipmentInvoices = pgTable(
  "bex_shipment_invoices",
  {
    shipmentId: uuid("shipment_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.shipmentId, t.invoiceId], name: "bex_shipment_invoices_pkey" })],
);
