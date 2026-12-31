import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { homeSeasonBootScript } from "./homeSeasonBoot.mjs";
import { seasonalCampaigns } from "./seasonalCampaigns.config.mjs";

/** Pokreće skriptu sa lažnim datumom i adresom; vraća vrednost atributa ili null. */
function run({ now, search = "", siteMode, previewAllowed = false }) {
  const attrs = {};
  const RealDate = Date;
  const sandbox = {
    location: { search },
    URLSearchParams,
    Intl,
    Date: class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
  };
  vm.runInNewContext(homeSeasonBootScript({ campaigns: seasonalCampaigns, siteMode, previewAllowed }), sandbox);
  return attrs["data-home-season"] ?? null;
}

test("prozor slike početne 15.12–31.1 po beogradskom vremenu, preko granice godine", () => {
  assert.equal(run({ now: "2026-12-31T10:00:00Z" }), "nova-godina");
  assert.equal(run({ now: "2027-01-08T10:00:00Z" }), "nova-godina", "slika početne ostaje i posle 7. januara");
  assert.equal(run({ now: "2027-01-31T22:00:00Z" }), "nova-godina", "31. januar uveče je još sezona");
  assert.equal(run({ now: "2027-01-31T23:30:00Z" }), null, "u Beogradu je već 1. februar");
  assert.equal(run({ now: "2026-12-14T23:30:00Z" }), "nova-godina", "u Beogradu je već 15. decembar");
  assert.equal(run({ now: "2026-06-10T10:00:00Z" }), null);
});

test("ručni prekidač i preview", () => {
  assert.equal(run({ now: "2026-12-31T10:00:00Z", siteMode: "off" }), null);
  assert.equal(run({ now: "2026-06-10T10:00:00Z", siteMode: "nova-godina" }), "nova-godina");
  assert.equal(run({ now: "2026-12-31T10:00:00Z", siteMode: "vaskrs" }), null, "druga kampanja nema sliku na početnoj");
  assert.equal(run({ now: "2026-12-31T10:00:00Z", search: "?sezona=off" }), "nova-godina", "preview nije dozvoljen");
  assert.equal(run({ now: "2026-12-31T10:00:00Z", search: "?sezona=off", previewAllowed: true }), null);
  assert.equal(run({ now: "2026-06-10T10:00:00Z", search: "?sezona-datum=2027-01-02", previewAllowed: true }), "nova-godina");
});
