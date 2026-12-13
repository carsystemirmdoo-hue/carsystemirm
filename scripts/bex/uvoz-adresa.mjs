#!/usr/bin/env node
/**
 * Uvoz adresa za dostavu iz BEX adresara (0069). Podrazumevano SAMO PRIKAZ — ništa ne upisuje.
 *
 *   node --env-file-if-exists=.env.local scripts/bex/uvoz-adresa.mjs --csv <adresar-upareno.csv>
 *        [--ukljuci-proveriti] [--po-nazivu] [--iskljuci <fajl>] [--apply]
 *
 * CSV (;) je privatan i ne ulazi u repo: kolone naziv, ulica, mesto, telefon, izvor_adrese,
 * uparivanje (sigurno | proveriti | nema), kupac_pib.
 * Pravila:
 *  - kupac se nalazi samo po PIB-u (tačno 9 cifara, tačno jedan kupac);
 *  - podrazumevano samo „sigurno"; „proveriti" tek uz --ukljuci-proveriti;
 *  - kupac koji već ima podrazumevanu adresu se preskače (ručna adresa se ne gazi);
 *  - --po-nazivu: redovi bez PIB-a („nema") traže kupca po nazivu i mestu; upisuje se samo kad je
 *    tačno jedan kandidat (svaka reč BEX naziva je u nazivu kupca, i mesto se poklapa);
 *  - --iskljuci <fajl>: „NAZIV“ ili „NAZIV|MESTO“ (red po red) koji se ne uvoze — pogrešna uparivanja;
 *  - --veze <fajl>: „BEX NAZIV|<id kupca>“ (red po red) — veze koje je potvrdio vlasnik; imaju prednost
 *    nad PIB-om i nazivom. Kupac mora postojati i biti aktivan. Naziv primaoca ostaje onaj iz BEX-a;
 *    adresa kupca iz šifarnika se ne menja. Treće polje „zameni“ (odluka vlasnika) postavlja ovu adresu
 *    kao podrazumevanu i staru zadržava kao nepodrazumevanu, umesto da se kupac preskoči;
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
const byName = flag("--po-nazivu");
const excludeFile = args.includes("--iskljuci") ? args[args.indexOf("--iskljuci") + 1] : null;
const excluded = new Set(
  excludeFile ? fs.readFileSync(excludeFile, "utf8").split(/\r?\n/).map((l) => l.trim().toUpperCase()).filter(Boolean) : [],
);

/** @type {Map<string, string>} BEX naziv (velikim slovima) → id kupca */
const links = new Map();
/** @type {Set<string>} id-jevi kupaca kojima se podrazumevana adresa menja */
const replace = new Set();
if (args.includes("--veze")) {
  for (const line of fs.readFileSync(args[args.indexOf("--veze") + 1], "utf8").split(/\r?\n/)) {
    const [name, id, mode] = line.split("|").map((x) => x?.trim());
    if (!name || name.startsWith("#")) continue;
    if (!/^[0-9a-f-]{36}$/i.test(id ?? "")) { console.error(`Neispravan red u --veze: ${line}`); process.exit(2); }
    if (mode && mode !== "zameni") { console.error(`Nepoznato treće polje u --veze: ${line}`); process.exit(2); }
    links.set(name.toUpperCase(), id.toLowerCase());
    if (mode === "zameni") replace.add(id.toLowerCase());
  }
}

const LEGAL = new Set(["DOO", "D", "O", "STR", "SZR", "SZTR", "STZR", "PR", "TR", "OD", "ZTR", "SPTZR", "AD", "DOOEL", "SR", "TZR", "T", "R"]);
/** Reči naziva bez pravne forme i dijakritika: „AUTO ŠVABA d.o.o." → AUTO, SVABA. */
function words(/** @type {string | null | undefined} */ s) {
  const plain = String(s ?? "")
    .toUpperCase()
    .replace(/Đ/g, "DJ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]+/g, " ");
  return plain.split(" ").filter((w) => w && !LEGAL.has(w));
}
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
  const customers = await sql`SELECT id, pib, name, city FROM customers WHERE active`;
  const customerWords = customers.map((c) => ({ id: c.id, name: c.name, words: new Set(words(c.name)), city: new Set(words(c.city)) }));
  /** Jedinstven kupac po nazivu i mestu, ili razlog zašto nije. */
  const matchByName = (/** @type {Record<string, string>} */ r) => {
    const w = words(r.naziv).filter((x) => x.length >= 2);
    if (!w.length || !w.some((x) => x.length >= 3)) return { hit: null, why: "naziv bez reči za poređenje" };
    const place = words(r.mesto);
    const cands = customerWords.filter(
      (c) => w.every((x) => c.words.has(x)) && place.some((p) => p.length >= 3 && (c.city.has(p) || c.words.has(p))),
    );
    if (cands.length === 1) return { hit: { id: cands[0].id, name: cands[0].name }, why: "" };
    return { hit: null, why: cands.length ? `više kandidata po nazivu (${cands.map((c) => c.name).join(" / ")})` : "nema kupca po nazivu i mestu" };
  };
  /** @type {Map<string, {id: string, name: string}[]>} */
  const byPib = new Map();
  for (const c of customers) {
    const k = String(c.pib ?? "").trim();
    if (!/^\d{9}$/.test(k)) continue;
    byPib.set(k, [...(byPib.get(k) ?? []), { id: c.id, name: c.name }]);
  }
  const defaults = await sql`SELECT customer_id, street, house_number, place FROM customer_delivery_addresses WHERE is_default`;
  const withAddress = new Set(defaults.map((r) => r.customer_id));
  /** @type {Map<string, string>} kupac → „ulica broj, mesto“ podrazumevane adrese */
  const currentAddress = new Map(defaults.map((r) => [r.customer_id, `${r.street} ${r.house_number}|${r.place}`.toUpperCase()]));

  /** @type {Record<string, number>} */
  const skipped = {};
  const skip = (/** @type {string} */ why) => (skipped[why] = (skipped[why] ?? 0) + 1);
  /** @type {{how: string, customerId: string, customerName: string, recipientName: string, place: string, street: string, houseNumber: string, phone: string, note: string}[]} */
  const plan = [];
  const seen = new Set();
  /** @type {string[]} */
  const unmatched = [];
  for (const r of rows) {
    const key = r.naziv.trim().toUpperCase();
    if (excluded.has(key) || excluded.has(`${key}|${r.mesto.trim().toUpperCase()}`)) { skip("isključeno (pogrešno uparivanje)"); continue; }
    /** @type {{ id: string, name: string } | null} */
    let c = null;
    let how = "PIB";
    if (links.size && !links.has(key)) { skip("nije u spisku veza"); continue; }
    if (links.has(key)) {
      const id = links.get(key);
      const hit = customers.find((x) => x.id === id);
      if (!hit) { skip("kupac iz veze ne postoji ili nije aktivan"); unmatched.push(`${r.naziv} — kupac ${id} ne postoji ili nije aktivan`); continue; }
      c = { id: hit.id, name: hit.name };
      how = "veza";
    } else if (allowed.has(r.uparivanje)) {
      const hits = byPib.get(r.kupac_pib) ?? [];
      if (hits.length !== 1) { skip(hits.length ? "PIB ima više kupaca" : "PIB nije u bazi"); continue; }
      c = hits[0];
    } else if (byName && r.uparivanje === "nema") {
      const m = matchByName(r);
      if (!m.hit) { skip(m.why.startsWith("više") ? "više kandidata po nazivu" : m.why); unmatched.push(`${r.naziv} (${r.mesto}) — ${m.why}`); continue; }
      c = m.hit;
      how = "naziv";
    } else {
      skip(`uparivanje „${r.uparivanje || "—"}"`);
      continue;
    }
    if (withAddress.has(c.id) && !(how === "veza" && replace.has(c.id))) {
      skip("kupac već ima adresu");
      if (how === "veza") unmatched.push(`${r.naziv} (${r.ulica}, ${r.mesto}) — ${c.name} već ima adresu za dostavu; ništa nije promenjeno`);
      continue;
    }
    if (seen.has(c.id)) { skip("isti kupac dva puta u CSV-u"); continue; }
    const { street, houseNumber } = splitStreet(r.ulica);
    const item = {
      how,
      replaces: withAddress.has(c.id),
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
    if (item.replaces && currentAddress.get(c.id) === `${item.street} ${item.houseNumber}|${item.place}`.toUpperCase()) {
      skip("kupac već ima ovu adresu");
      continue;
    }
    seen.add(c.id);
    plan.push(item);
  }

  console.log(`Redova u CSV-u: ${rows.length}; za upis: ${plan.length}${apply ? "" : " (samo prikaz)"}`);
  for (const [why, n] of Object.entries(skipped)) console.log(`  preskočeno — ${why}: ${n}`);
  for (const p of plan) {
    console.log(`  ${p.how === "naziv" ? "[po nazivu] " : p.how === "veza" ? `[veza] ${p.recipientName} = ` : ""}${p.customerName} → ${p.street}${p.houseNumber ? ` ${p.houseNumber}` : ""}, ${p.place}${p.replaces ? " (zamenjuje dosadašnju podrazumevanu; stara ostaje sačuvana)" : ""}`);
  }

  if (unmatched.length) {
    console.log(links.size ? "Nije upisano:" : "Bez kupca (adresa se upisuje ručno na ekranu Otprema):");
    for (const u of unmatched) console.log(`  ${u}`);
  }

  if (apply && plan.length) {
    await sql.begin(async (tx) => {
      for (const p of plan) {
        if (p.replaces) {
          await tx`UPDATE customer_delivery_addresses SET is_default = false, updated_at = now()
                   WHERE customer_id = ${p.customerId} AND is_default`;
        }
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
