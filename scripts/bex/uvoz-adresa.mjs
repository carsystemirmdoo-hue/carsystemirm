#!/usr/bin/env node
/**
 * Uvoz adresa za dostavu iz BEX adresara (0069). Podrazumevano SAMO PRIKAZ — ništa ne upisuje.
 *
 *   node --env-file-if-exists=.env.local scripts/bex/uvoz-adresa.mjs --csv <adresar-upareno.csv>
 *        [--ukljuci-proveriti] [--apply]
 *
 * CSV (;) je privatan i ne ulazi u repo: kolone naziv, ulica, mesto, telefon, izvor_adrese,
 * uparivanje (sigurno | proveriti | nema), kupac_pib.
 * Pravila:
 *  - kupac se nalazi samo po PIB-u (tačno 9 cifara, tačno jedan kupac);
 *  - podrazumevano samo „sigurno"; „proveriti" tek uz --ukljuci-proveriti;
 *  - kupac koji već ima podrazumevanu adresu se preskače (ručna adresa se ne gazi);
 *  - --apply upisuje sve u jednoj transakciji, izvor 'bex_portal'.
 */
import fs from "node:fs";
import postgres from "postgres";
import { splitStreet } from "../../lib/bex/client.mjs";

const args = process.argv.slice(2);
const flag = (/** @type {string} */ n) => args.includes(n);
const csvPath = args[args.indexOf("--csv") + 1];
if (!args.includes("--csv") || !csvPath) {
  console.error("Upotreba: uvoz-adresa.mjs --csv <putanja> [--ukljuci-proveriti] [--apply]");
  process.exit(2);
}
const apply = flag("--apply");
const allowed = new Set(flag("--ukljuci-proveriti") ? ["sigurno", "proveriti"] : ["sigurno"]);
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nije postavljen.");
  process.exit(2);
}

/** @param {string} text */
function parseCsv(text) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0].split(";");
  return lines.slice(1).map((l) => {
    const cells = l.split(";");
    return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? "").trim()]));
  });
}

const clip = (/** @type {string} */ s, /** @type {number} */ n) => s.slice(0, n);
const rows = parseCsv(fs.readFileSync(csvPath, "utf8"));
const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  const [{ ok }] = await sql`SELECT to_regclass('customer_delivery_addresses') IS NOT NULL AS ok`;
  if (!ok) throw new Error("Tabela customer_delivery_addresses ne postoji — prvo migracija 0069.");
  const customers = await sql`SELECT id, pib, name FROM customers`;
  /** @type {Map<string, {id: string, name: string}[]>} */
  const byPib = new Map();
  for (const c of customers) {
    const k = String(c.pib ?? "").trim();
    if (!/^\d{9}$/.test(k)) continue;
    byPib.set(k, [...(byPib.get(k) ?? []), { id: c.id, name: c.name }]);
  }
  const withAddress = new Set(
    (await sql`SELECT customer_id FROM customer_delivery_addresses WHERE is_default`).map((r) => r.customer_id),
  );

  /** @type {Record<string, number>} */
  const skipped = {};
  const skip = (/** @type {string} */ why) => (skipped[why] = (skipped[why] ?? 0) + 1);
  /** @type {{customerId: string, customerName: string, recipientName: string, place: string, street: string, houseNumber: string, phone: string, note: string}[]} */
  const plan = [];
  const seen = new Set();
  for (const r of rows) {
    if (!allowed.has(r.uparivanje)) { skip(`uparivanje „${r.uparivanje || "—"}"`); continue; }
    const hits = byPib.get(r.kupac_pib) ?? [];
    if (hits.length !== 1) { skip(hits.length ? "PIB ima više kupaca" : "PIB nije u bazi"); continue; }
    const c = hits[0];
    if (withAddress.has(c.id)) { skip("kupac već ima adresu"); continue; }
    if (seen.has(c.id)) { skip("isti kupac dva puta u CSV-u"); continue; }
    const { street, houseNumber } = splitStreet(r.ulica);
    const item = {
      customerId: c.id,
      customerName: c.name,
      recipientName: clip(r.naziv, 50),
      place: clip(r.mesto, 45),
      street: clip(street, 50),
      houseNumber: clip(houseNumber, 20),
      phone: clip(r.telefon, 50),
      note: clip(`BEX adresar: ${r.izvor_adrese || "bez izvora"}`, 200),
    };
    if (!item.recipientName || !item.place || !item.street || item.phone.replace(/\D/g, "").length < 6) {
      skip("nepotpuna adresa");
      continue;
    }
    seen.add(c.id);
    plan.push(item);
  }

  console.log(`Redova u CSV-u: ${rows.length}; za upis: ${plan.length}${apply ? "" : " (samo prikaz)"}`);
  for (const [why, n] of Object.entries(skipped)) console.log(`  preskočeno — ${why}: ${n}`);
  for (const p of plan) {
    console.log(`  ${p.customerName} → ${p.street}${p.houseNumber ? ` ${p.houseNumber}` : ""}, ${p.place}`);
  }

  if (apply && plan.length) {
    await sql.begin(async (tx) => {
      for (const p of plan) {
        await tx`
          INSERT INTO customer_delivery_addresses
            (customer_id, recipient_name, place, street, house_number, phone, is_default, source, source_note)
          VALUES (${p.customerId}, ${p.recipientName}, ${p.place}, ${p.street}, ${p.houseNumber}, ${p.phone}, true, 'bex_portal', ${p.note})`;
      }
    });
    console.log(`Upisano: ${plan.length}.`);
  }
} finally {
  await sql.end();
}
