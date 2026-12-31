import assert from "node:assert/strict";
import test from "node:test";
import {
  can,
  capabilityForPath,
  landingRouteFor,
  navGroupsFor,
  PACKAGE_KEYS,
  resolveCapabilities,
  ROUTE_CAPABILITY,
  seesAllCustomers,
} from "./permissions.mjs";

const gazda = { role: "gazda", permissions: PACKAGE_KEYS };
const komercijalista = { role: "komercijalista", permissions: [] };
const kancelarija = { role: "kancelarija", permissions: [] };
const magacioner = { role: "magacioner", permissions: ["otprema"] };
/** Primer Korisnik 2: komercijalista sa paketima, ne menadžer. */
const analiticar = {
  role: "komercijalista",
  permissions: ["analitika", "nabavka_predlog"],
};

test("uloga „Menadžer“ ne postoji u modelu", () => {
  assert.equal(resolveCapabilities("menadzer").size, 0);
  assert.equal(resolveCapabilities("manager").size, 0);
});

test("Gazda ima sve sposobnosti koje rute traže", () => {
  for (const capability of Object.values(ROUTE_CAPABILITY)) {
    assert.ok(can(gazda, capability), `Gazdi nedostaje ${capability}`);
  }
});

test("Komercijalista bez paketa vidi samo svoj osnovni obim", () => {
  assert.ok(can(komercijalista, "view:kupci"));
  assert.ok(can(komercijalista, "view:prodaja"));
  // 2026-12-31 (vlasnik): Analitika SVOJIH kupaca; promet cele firme (zalihe, povrati, izveštaji) samo uz paket.
  assert.ok(can(komercijalista, "view:analitika"));
  assert.ok(!can(komercijalista, "view:zalihe"));
  assert.ok(!can(komercijalista, "view:izvestaji"));
  // 2026-11-11 (vlasnik): kreditne limite SVOJIH kupaca vidi i menja; potvrda limita (limits:approve) ostaje vlasniku.
  assert.ok(can(komercijalista, "view:limiti"));
  assert.ok(!can(komercijalista, "limits:approve"));
  assert.ok(!can(komercijalista, "view:dozvole"));
  assert.ok(!can(komercijalista, "view:otprema"));
  // Bez „customers:view_all“ vidi isključivo dodeljene kupce.
  assert.ok(!seesAllCustomers(komercijalista));
});

test("Magacioner dobija otpremu, ali ne i finansije ni administraciju", () => {
  assert.ok(can(magacioner, "view:otprema"));
  assert.ok(can(magacioner, "view:adresnice"));
  assert.ok(can(magacioner, "shipments:create"));
  assert.ok(can(magacioner, "labels:print"));

  for (const forbidden of [
    "view:analitika",
    "view:limiti",
    "view:dugovanja",
    "view:dozvole",
    "view:prodaja",
    "limits:approve",
    "users:manage",
    "settings:manage",
  ]) {
    assert.ok(!can(magacioner, forbidden), `Magacioner ne sme ${forbidden}`);
  }
});

test("Kancelarija ne dobija automatski vlasnički pristup", () => {
  assert.ok(can(kancelarija, "view:kupci"));
  assert.ok(can(kancelarija, "view:importi"));
  assert.ok(!can(kancelarija, "users:manage"));
  assert.ok(!can(kancelarija, "limits:approve"));
  assert.ok(!can(kancelarija, "settings:manage"));
  assert.ok(!can(kancelarija, "procurement:confirm"));
});

test("paket „analitika“ otvara dublju analitiku cele firme", () => {
  assert.ok(can(analiticar, "view:analitika"));
  assert.ok(can(analiticar, "view:povrati"));
  assert.ok(can(analiticar, "view:izvestaji"));
  assert.ok(can(analiticar, "view:importi"));
  assert.ok(can(analiticar, "export:data"));
  assert.ok(seesAllCustomers(analiticar));
});

test("nosilac paketa „analitika“ nema vlasnička prava", () => {
  for (const forbidden of [
    "limits:approve",
    "procurement:confirm",
    "procurement:order_create",
    "customer_orders:create",
    "users:manage",
    "settings:manage",
    "notifications:resolve_global",
    "view:dozvole",
    "view:admin",
  ]) {
    assert.ok(!can(analiticar, forbidden), `ne sme da dobije ${forbidden}`);
  }
});

test("„nabavka_predlog“ priprema predlog, ali ne potvrđuje količine", () => {
  assert.ok(can(analiticar, "view:nabavka"));
  assert.ok(can(analiticar, "procurement:prepare"));
  assert.ok(!can(analiticar, "procurement:confirm"));
  assert.ok(!can(analiticar, "view:porudzbine"));
});

test("dozvola je vezana za paket, a ne za osobu", () => {
  // Bilo koji drugi komercijalista sa istim paketom dobija isti pristup…
  const drugi = { role: "komercijalista", permissions: ["analitika"] };
  assert.ok(can(drugi, "view:zalihe"));
  assert.ok(seesAllCustomers(drugi));
  // …a oduzimanje paketa ga odmah uklanja, bez ponovne prijave.
  const bezPaketa = { role: "komercijalista", permissions: [] };
  assert.ok(!can(bezPaketa, "view:zalihe"));
  assert.ok(!seesAllCustomers(bezPaketa));
});

test("navigacija prikazuje samo ono što je dozvoljeno", () => {
  const hrefs = navGroupsFor(magacioner).flatMap((group) =>
    group.items.map((item) => item.href),
  );
  assert.deepEqual(hrefs, [
    "/portal/otprema",
    "/portal/adresnice",
    "/portal/bex",
    // Sopstvena lozinka i drugi faktor — svakom internom korisniku (A14).
    "/portal/bezbednost/lozinka",
    "/portal/bezbednost/mfa",
  ]);
  // Prazne grupe se ne prikazuju.
  assert.ok(
    navGroupsFor(magacioner).every((group) => group.items.length > 0),
  );
});

/** Strane sopstvenog naloga: ograda je sama prijava (requireFullPortalUser / requireEnrollmentUser). */
const OWN_ACCOUNT = new Set(["/portal/bezbednost/lozinka", "/portal/bezbednost/mfa"]);

test("strane sopstvenog naloga traže prijavu, ne sposobnost", async () => {
  const { readFile } = await import("node:fs/promises");
  const root = new URL("../../", import.meta.url);
  assert.match(await readFile(new URL("app/portal/bezbednost/lozinka/page.tsx", root), "utf8"), /await requireFullPortalUser\(/);
  assert.match(await readFile(new URL("app/portal/bezbednost/mfa/page.tsx", root), "utf8"), /await requireEnrollmentUser\(\)/);
});

test("svaka vidljiva stavka navigacije ima ovlašćenje na serveru", () => {
  for (const user of [gazda, komercijalista, kancelarija, magacioner, analiticar]) {
    for (const group of navGroupsFor(user)) {
      for (const item of group.items) {
        if (OWN_ACCOUNT.has(item.href)) continue;
        assert.ok(
          can(user, capabilityForPath(item.href)),
          `${item.href} je prikazan bez ovlašćenja`,
        );
      }
    }
  }
});

test("podruta nasleđuje ovlašćenje nadređene rute", () => {
  assert.equal(capabilityForPath("/portal/kupci/abc-123"), "view:kupci");
  assert.equal(capabilityForPath("/portal/kupci"), "view:kupci");
  assert.equal(capabilityForPath("/portal"), "view:home");
  assert.equal(capabilityForPath("/portal/"), "view:home");
  assert.equal(capabilityForPath("/portal/nepoznato"), null);
});

test("odredište posle prijave je prva dozvoljena ruta", () => {
  assert.equal(landingRouteFor(gazda), "/portal");
  assert.equal(landingRouteFor(komercijalista), "/portal");
  assert.equal(landingRouteFor(magacioner), "/portal/otprema");
});

test("nepoznat paket se ignoriše umesto da širi pristup", () => {
  const podmetnut = {
    role: "komercijalista",
    permissions: ["korisnici_", "*", "gazda", "users:manage"],
  };
  assert.ok(!can(podmetnut, "users:manage"));
  assert.ok(!can(podmetnut, "view:dozvole"));
});

/* =========================================================================
 * Sinhronizacija (P4)
 * ====================================================================== */

test("`sync:monitor` i `sync:trigger` ima kancelarija, ali ne i teren", () => {
  /*
   * Kancelarija je ta koja gleda kada uvoz zapne i pokreće ga ponovo. Da ovo
   * traži gazdu, jedina osoba koja radi sa fakturama ne bi mogla ništa.
   */
  for (const sposobnost of ["sync:monitor", "sync:trigger"]) {
    assert.ok(can(gazda, sposobnost), `Gazdi nedostaje ${sposobnost}`);
    assert.ok(can(kancelarija, sposobnost), `Kancelariji nedostaje ${sposobnost}`);
    assert.ok(!can(komercijalista, sposobnost), `Komercijalista ima ${sposobnost}`);
    assert.ok(!can(magacioner, sposobnost), `Magacioner ima ${sposobnost}`);
    assert.ok(!can(analiticar, sposobnost), `Paket je dodelio ${sposobnost}`);
  }
});

test("uređaje i dalje vodi samo gazda, ni jedan paket to ne menja", () => {
  assert.ok(can(gazda, "devices:manage"));
  /*
   * Gledanje i pokretanje NIJE isto što i registracija ključa. Kancelarija sme
   * da pokrene sinhronizaciju, ali ne i da uvede nov uređaj u sistem.
   */
  assert.ok(!can(kancelarija, "devices:manage"));

  // Nijedan paket ne otvara `devices:manage` — ni svi zajedno.
  const sviPaketi = { role: "kancelarija", permissions: PACKAGE_KEYS };
  assert.ok(!can(sviPaketi, "devices:manage"));
  // Cenovnik (osnovne cene): isto — samo gazda, nijedan paket.
  assert.ok(can(gazda, "pricelist:manage"));
  assert.ok(!can(kancelarija, "pricelist:manage"));
  assert.ok(!can(sviPaketi, "pricelist:manage"));
  assert.ok(can(sviPaketi, "sync:monitor"));
});

test("stranica sinhronizacije traži `sync:monitor`, ne `view:importi`", () => {
  assert.equal(capabilityForPath("/portal/importi/sinhronizacija"), "sync:monitor");
  /*
   * Da je vezana za `view:importi`, svako ko sme da vidi uvoze mogao bi i da
   * gleda stanje kancelarijskog računara.
   */
  assert.notEqual(capabilityForPath("/portal/importi/sinhronizacija"), "view:importi");
});

test("`/portal/importi/dokumenti` više ne ispada iz mape ovlašćenja", () => {
  /*
   * Prijavljeni nedostatak: ruta nije imala unos, pa je `navGroupsFor` tražio
   * `capabilities.has(undefined)` — uvek `false`, i stavka se NIKOME nije
   * prikazivala. Serverska provera se ovim ne širi: traži se isto `view:importi`
   * koje ruta ionako zahteva.
   */
  assert.equal(capabilityForPath("/portal/importi/dokumenti"), "view:importi");
  const hrefs = navGroupsFor(kancelarija).flatMap((g) => g.items.map((i) => i.href));
  assert.ok(hrefs.includes("/portal/importi/dokumenti"));
  assert.ok(hrefs.includes("/portal/importi/sinhronizacija"));
});

test("sinhronizacija se ne pojavljuje u navigaciji terena", () => {
  for (const user of [komercijalista, magacioner, analiticar]) {
    const hrefs = navGroupsFor(user).flatMap((g) => g.items.map((i) => i.href));
    assert.ok(
      !hrefs.includes("/portal/importi/sinhronizacija"),
      `${user.role} vidi sinhronizaciju u navigaciji`,
    );
  }
});

/* =========================================================================
 * Otvaranje naloga sa ulogom „gazda“ (P0-AUTH-01)
 *
 * `createUserAction` (app/portal/dozvole/actions.ts) traži `users:manage` za
 * SVAKU ulogu, i dodatno `users:manage_security` + svež TOTP kada je nova
 * uloga „gazda“ — ista sposobnost koja već štiti `changeRoleAction`. Ono što
 * OVDE treba dokazati je da su te dve sposobnosti STVARNO odvojene: da paket
 * „Korisnici i dozvole“ (koji se deli svakom ko vodi zaposlene) sam po sebi ne
 * otvara i „Bezbednost naloga“. Puna provera akcije (uklj. TOTP) traži pravu
 * sesiju — vidi app/portal/dozvole/actions.test.mjs i
 * db/integration/ownerAccountCreation.integration.test.mts.
 * ====================================================================== */

test("`users:manage` sam po sebi NE otvara `users:manage_security`", () => {
  // Tačno onaj nalog koji je AUTH-01 pretio da eskalira: administrator naloga
  // bez pristupa bezbednosnim radnjama nad tuđim nalogom.
  const administratorNaloga = { role: "komercijalista", permissions: ["korisnici"] };
  assert.ok(can(administratorNaloga, "users:manage"));
  assert.ok(!can(administratorNaloga, "users:manage_security"));
});

test("paket „Bezbednost naloga“ nosi tačno `users:manage_security`, odvojeno od „Korisnici i dozvole“", () => {
  const samoBezbednost = { role: "kancelarija", permissions: ["bezbednost_naloga"] };
  assert.ok(can(samoBezbednost, "users:manage_security"));
  // Namerna asimetrija: obrnut smer (bezbednost → users:manage) NE važi.
  assert.ok(!can(samoBezbednost, "users:manage"));

  const oba = { role: "kancelarija", permissions: ["korisnici", "bezbednost_naloga"] };
  assert.ok(can(oba, "users:manage"));
  assert.ok(can(oba, "users:manage_security"));
});

test("Gazda ima `users:manage_security` iz osnovne uloge, bez ijednog paketa", () => {
  assert.ok(can(gazda, "users:manage_security"));
  assert.ok(can({ role: "gazda", permissions: [] }, "users:manage_security"));
});

test("bez paketa „Bezbednost naloga“, nijedna uloga osim gazde nema `users:manage_security`", () => {
  for (const role of ["komercijalista", "kancelarija", "magacioner"]) {
    assert.ok(
      !can({ role, permissions: [] }, "users:manage_security"),
      `${role} bez paketa ima users:manage_security`,
    );
  }
});

test("paket „Bezbednost naloga“ je namerno delegabilan svakoj ulozi — isti model koji već koristi changeRoleAction", () => {
  /*
   * Ovo NIJE propust: `bezbednost_naloga` postoji baš zato da gazda može da
   * poveri bezbednosnu administraciju (npr. kancelariji) bez prebacivanja
   * cele osobe u ulogu „gazda“. `createUserAction` se zato oslanja na istu
   * sposobnost koju već koristi `changeRoleAction`, ne na `role === "gazda"`
   * pozivaoca — drugačija provera bi bila STROŽA od postojećeg modela i
   * razišla bi se s njim.
   */
  for (const role of ["komercijalista", "kancelarija", "magacioner"]) {
    assert.ok(
      can({ role, permissions: ["bezbednost_naloga"] }, "users:manage_security"),
      `${role} sa paketom „bezbednost_naloga“ nema users:manage_security`,
    );
  }
});

test("nadzor cena (prices:oversee) ima samo gazda; nijedan paket ga ne daje", () => {
  const packages = PACKAGE_KEYS;
  for (const role of ["komercijalista", "kancelarija", "magacioner"]) {
    assert.equal(resolveCapabilities(role, packages).has("prices:oversee"), false, `${role} sa svim paketima`);
  }
  assert.equal(resolveCapabilities("gazda").has("prices:oversee"), true);
  // Komercijalista sa paketom odobravanja sme da odobrava (za svoje kupce).
  assert.equal(resolveCapabilities("komercijalista", ["cene_odobravanje"]).has("prices:approve"), true);
});

test("2026-11-19: analitika (menadžer prodaje) priprema VP cenovnik, ali ga ne primenjuje", () => {
  assert.ok(can(analiticar, "view:vp_cenovnik"));
  assert.ok(can(analiticar, "pricelist:prepare"));
  assert.ok(!can(analiticar, "pricelist:office_check"));
  assert.ok(!can(analiticar, "pricelist:manage"));
  assert.ok(!can(komercijalista, "view:vp_cenovnik"));
  assert.ok(!can(komercijalista, "pricelist:prepare"));
  assert.ok(navGroupsFor(analiticar).some((g) => g.items.some((i) => i.href === "/portal/vp-cenovnik")));
  assert.ok(!navGroupsFor(komercijalista).some((g) => g.items.some((i) => i.href === "/portal/vp-cenovnik")));
});

test("Otprema je u meniju vlasnika posle povezivanja BEX-a; prazni ekrani Adresnice/BEX nisu", () => {
  const hrefs = navGroupsFor({ role: "gazda", permissions: [] }).flatMap((g) => g.items.map((i) => i.href));
  assert.ok(hrefs.includes("/portal/otprema"));
  assert.ok(!hrefs.includes("/portal/adresnice"));
  assert.ok(!hrefs.includes("/portal/bex"));
});
