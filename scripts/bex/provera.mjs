#!/usr/bin/env node
/**
 * Provera BEX pristupa — SAMO ČITANJE. Ne pravi, ne menja i ne briše pošiljke.
 *
 *   npm run bex:provera
 *
 * Čita .env.local (BEX_API_KEY, BEX_CLIENT_ID, FEATURE_BEX=1), pa traži spisak opština iz BEX
 * adresara. Ispisuje samo stanje i broj zapisa — nikad token.
 */
import { BexError, createBexClient, publicBexStatus, readBexConfig } from "../../lib/bex/client.mjs";

// Za proveru je dovoljno da ključ postoji; FEATURE_BEX ne mora biti uključen u .env.local.
const config = readBexConfig({ ...process.env, FEATURE_BEX: "1" });
const status = publicBexStatus(config);
if (config.state !== "ready") {
  console.error(`BEX nije podešen. Nedostaje: ${status.missing.join(", ")}`);
  process.exit(2);
}

try {
  const bex = createBexClient({ config });
  const municipalities = await bex.municipalities();
  console.log(`BEX pristup radi: adresar vraća ${municipalities.length} opština.`);
  console.log(`KlijentId je podešen: ${status.hasClientId ? "da" : "ne"}.`);
  if (process.env.FEATURE_BEX !== "1") {
    console.log("Napomena: FEATURE_BEX nije 1 — portal i dalje ne koristi BEX.");
  }
} catch (err) {
  if (err instanceof BexError) {
    console.error(`BEX provera nije prošla: ${err.code}${err.status ? ` (HTTP ${err.status})` : ""} — ${err.message}`);
    process.exit(1);
  }
  throw err;
}
