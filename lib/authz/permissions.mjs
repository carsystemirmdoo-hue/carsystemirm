/**
 * Model uloga i dozvola.
 *
 * Dva odvojena pojma:
 *  - `role`   — osnovna uloga (4 komada, uloga „Menadžer“ ne postoji),
 *  - `package` — paket dozvola koji Gazda dodeljuje pojedinačnom korisniku.
 *
 * Kod nikada ne proverava ime korisnika. Primer Korisnik 2 ima dublji pristup
 * isključivo zato što mu je dodeljen paket „analitika“; isti paket bilo kom
 * drugom komercijalisti daje isti pristup, i oduzimanje paketa ga odmah uklanja.
 */

/** @typedef {"gazda"|"komercijalista"|"kancelarija"|"magacioner"} Role */
/** @typedef {"analitika"|"otprema"|"nabavka_predlog"|"porucivanje"|"limiti"|"korisnici"|"bezbednost_naloga"|"mapiranja"|"kupacki_nalozi"|"kupacki_nalozi_predlog"|"cene_predlog"|"cene_odobravanje"|"cene_primena"|"obavestenja_pregled"|"pragovi"|"zatvaranje"} PackageKey */

/** Paketi dozvola — isti spisak koji administracija prikazuje u /portal/dozvole. */
export const PERMISSION_PACKAGES = [
  {
    key: "analitika",
    name: "Napredna analitika i izveštaji",
    description:
      "Prodaja po danima, mesecima i godinama, poređenja, drill-down, izvoz i sačuvani filteri; priprema VP cenovnika (menadžer prodaje)",
  },
  {
    key: "otprema",
    name: "Otprema i BEX pošiljke",
    description: "Kreiranje pošiljaka, bulk obrada, adresnice i štampa",
  },
  {
    key: "nabavka_predlog",
    name: "Predlog nabavke (bez poručivanja)",
    description: "Pregled i priprema predloga, bez potvrde količina",
  },
  {
    key: "porucivanje",
    name: "Poručivanje robe",
    description: "Potvrda konačnih količina i kreiranje porudžbine",
  },
  {
    key: "limiti",
    name: "Kreditni limiti",
    description: "Potvrda i izmena limita",
  },
  {
    key: "korisnici",
    name: "Korisnici i dozvole",
    description: "Dodela uloga i individualnih dozvola",
  },
  {
    key: "bezbednost_naloga",
    name: "Bezbednost naloga",
    /*
     * Namerno odvojeno od paketa „Korisnici i dozvole".
     *
     * Otvaranje naloga i dodela paketa je svakodnevni administrativni posao.
     * Resetovanje tuđe lozinke, poništavanje tuđeg drugog faktora i
     * isključivanje naloga nisu — to su radnje kojima se preuzima tuđ pristup.
     * Da su u istom paketu, svako kome se poveri vođenje naloga dobio bi i
     * mogućnost da preuzme vlasnikov.
     */
    description:
      "Reset lozinke i drugog faktora, dozvole za vezivanje, isključivanje naloga",
  },
  {
    key: "mapiranja",
    name: "Mapiranja kupaca i artikala",
    /*
     * Razrešavanje šifre partnera i veze artikla sa katalogom menja ono što
     * kupac vidi — pogrešno razrešena šifra pokazuje tuđu istoriju, pogrešno
     * mapiran artikal pokazuje tuđu sliku i tuđi PDP. Zato je zaseban paket, a
     * ne dodatak paketu „Korisnici i dozvole".
     */
    description:
      "Razrešavanje šifri partnera, veza artikala sa katalogom i verzija izvornih dokumenata",
  },
  {
    key: "kupacki_nalozi",
    name: "Nalozi kupaca",
    /*
     * Odvojeno od paketa „Korisnici i dozvole", koji vodi INTERNE naloge.
     * Kupčev nalog je druga granica poverenja (AD-2): ko ga otvara, otvara
     * pristup cenama jedne firme spolja.
     */
    description: "Otvaranje, odobravanje i isključivanje naloga kupaca",
  },
  {
    key: "kupacki_nalozi_predlog",
    name: "Predlaganje kontakata kupaca",
    /*
     * Odvojeno od paketa „Nalozi kupaca": predlaganje kontakta je posao
     * komercijaliste nad SVOJIM kupcem, a izdavanje poziva otvara pristup
     * cenama spolja i ostaje kod kancelarije/gazde.
     */
    description:
      "Predlaganje kontakt-osobe za dodeljenog kupca, bez aktiviranja naloga",
  },
  {
    key: "cene_predlog",
    name: "Predlaganje cena i rabata",
    description:
      "Predlaganje pravila cene za dodeljene kupce, bez aktiviranja",
  },
  {
    key: "cene_odobravanje",
    name: "Odobravanje cena i rabata",
    /*
     * Odvojeno od predlaganja, i to je poenta celog toka: komercijalista koji
     * bi mogao i da predloži i da odobri sopstveni predlog ne prolazi kroz
     * nikakvu kontrolu — samo kroz dva klika.
     */
    description:
      "Odobravanje ili odbijanje pravila cene i rabata za svoje kupce; vlasnik dobija obaveštenje o svakoj odluci",
  },
  {
    key: "cene_primena",
    name: "Evidentiranje primene u BizniSoftu",
    /*
     * Treći, opet odvojen paket. Onaj ko odobrava odluku firme nije nužno onaj
     * ko sedi za BizniSoftom i vidi da je uslov stvarno upisan. Spajanje bi
     * značilo da odobrenje samo sebe proglasi potvrdom.
     */
    description: "Potvrda da je odobreno pravilo ručno upisano u BizniSoft",
  },
  {
    key: "cenovnik_priprema",
    name: "Priprema VP cenovnika",
    /*
     * Menadžer prodaje (2026-11-18): priprema nove VP cene, ali ih NE primenjuje.
     * Pripremu proverava kancelarija (stara pored nove), a primenu potvrđuje vlasnik
     * (`pricelist:manage`, drugi faktor, datum važenja).
     */
    description:
      "Nove VP cene po brendu, grupi ili artiklu (procenat ili cena), izvoz i otpremanje Excela, slanje kancelariji; primenu potvrđuje vlasnik",
  },
  {
    key: "obavestenja_pregled",
    name: "Pregled i zatvaranje obaveštenja",
    description:
      "Čitanje i zatvaranje sistemskih obaveštenja o cenama i mapiranjima",
  },
  {
    key: "pragovi",
    name: "Sistemska pravila i pragovi",
    description: "Izmena pragova upozorenja",
  },
  {
    key: "zatvaranje",
    name: "Globalno zatvaranje upozorenja",
    description: "Zatvaranje ozbiljnih upozorenja za sve korisnike",
  },
];

export const PACKAGE_KEYS = PERMISSION_PACKAGES.map((item) => item.key);

export const ROLES = [
  { key: "gazda", label: "Vlasnik" },
  { key: "komercijalista", label: "Komercijalista" },
  { key: "kancelarija", label: "Kancelarija" },
  { key: "magacioner", label: "Magacioner" },
];

export const ROLE_LABELS = {
  gazda: "Vlasnik",
  komercijalista: "Komercijalista",
  kancelarija: "Kancelarija / Sekretarica",
  magacioner: "Magacioner",
};

/**
 * Sposobnosti koje kod zaista proverava. Rute i dugmad se vezuju za ove ključeve,
 * nikada direktno za ulogu — tako dodavanje paketa ne zahteva izmenu provera.
 */
export const CAPABILITIES = [
  "view:home",
  "view:analitika",
  /*
   * Prodaja i naplata po mesecu (2026-12-17): opseg je opseg kupaca — vlasnik i menadžer vide
   * firmu i sve komercijaliste, a komercijalista ISKLJUČIVO svoje dodeljene kupce.
   */
  "view:promet_mesecno",
  "view:kupci",
  "view:prodaja",
  "view:povrati",
  "view:dugovanja",
  "view:limiti",
  "view:zalihe",
  /*
   * Lager lista (2026-11-16): brz pregled artikla — stanje iz važećeg lagera, pakovanje,
   * osnovna VP cena i roba u dolasku. Samo čitanje; uvoz lagera ostaje `imports:write`.
   */
  "view:lager_lista",
  /*
   * Roba koja stoji (2026-12-17): vrednost robe bez prodaje i kupci cele firme po artiklu.
   * Samo vlasnik; nijedan paket je ne dodeljuje.
   */
  "view:roba_stoji",
  "view:nabavka",
  "view:porudzbine",
  "view:otprema",
  "view:adresnice",
  "view:bex",
  "view:obavestenja",
  "view:izvestaji",
  "view:importi",
  "view:dozvole",
  "view:admin",
  "view:aktivnosti",
  "view:mapiranja",
  "view:kupacki_nalozi",
  "view:cene",
  "view:cene_odobravanje",
  /*
   * Pregled rabata zabeleženih na fakturama — SAMO čitanje.
   *
   * Odvojeno od `view:cene`: istoriju rabata svojih kupaca čita i komercijalista
   * bez prava predlaganja, i kancelarija za sve kupce. Opseg je opseg prometa
   * (dodele, osim uz `customers:view_all`). Predlog traži `prices:propose`.
   */
  "view:rabati",
  /*
   * Spisak kupaca bez dodeljenog komercijaliste (poslednja kupovina, promet).
   * Samo čitanje; dodela ostaje `assignments:manage`.
   */
  "view:bez_dodele",
  "customers:view_all",
  "mappings:manage",
  /*
   * Trajne odluke nad izvornim dokumentima.
   *
   * Namerno ODVOJENO od `view:importi`. Pregled uvoza je svakodnevni posao i
   * ima ga svako u kancelariji; biranje koja verzija dokumenta važi i
   * zatvaranje ručnog pregleda menjaju ono što ulazi u promet i ne poništavaju
   * se. Da su na istoj sposobnosti, svako ko sme da POGLEDA uvoz smeo bi i da
   * odluči koja faktura se računa.
   */
  "documents:resolve",
  /*
   * Upis uvoza: ručno otpremanje PDF/CSV dokumenata koji ulaze u promet.
   *
   * Namerno ODVOJENO od `view:importi`. Pregled uvoza je čitanje i dobija ga i
   * paket „analitika" (pa i komercijalista sa tim paketom); otpremanje menja
   * brojke koje svi vide. Do ovoga je `view:importi` bio dovoljan i za upis.
   * Imaju ga samo Vlasnik i kancelarija, i nijedan paket ga ne dodeljuje.
   */
  "imports:write",
  /*
   * Upravljanje uredjajima za automatski prijem.
   *
   * Namerno ODVOJENO od `view:importi` i `documents:resolve`. Pregled uvoza je
   * svakodnevni posao; registracija, aktivacija i opoziv uredjaja otvaraju i
   * zatvaraju kanal kojim promet ulazi u sistem bez ijednog coveka u petlji.
   *
   * Pocetna politika je KONZERVATIVNA: samo gazda, bez automatske dodele
   * kancelariji i komercijalistima i bez ijednog paketa koji je dodeljuje. Sira
   * politika kancelarije je odluka za P4 — lakse je kasnije prosiriti nego
   * povuci pristup koji je vec dat.
   */
  "devices:manage",
  /*
   * Cenovnik: otpremanje BizniSoft cenovnika, pregled, primena osnovnih cena i
   * pojedinacna izmena osnovne cene (0038).
   *
   * SAMO gazda, bez paketa koji je dodeljuje: osnovna cena menja obracun svim
   * kupcima. Odvojeno od `prices:*` (rabati po kupcu) — to su druge odluke.
   */
  "pricelist:manage",
  /*
   * Priprema novog VP cenovnika (0066): menadžer prodaje → kancelarija → vlasnik.
   * `view:vp_cenovnik` je ekran (važeći cenovnik, izvoz, pripreme); `pricelist:prepare`
   * pravi i menja pripremu; `pricelist:office_check` je provera kancelarije (stara pored nove,
   * Excel za BizniSoft, slanje vlasniku ili vraćanje). Nijedna ne menja osnovnu cenu —
   * to ostaje `pricelist:manage`.
   */
  "view:vp_cenovnik",
  "pricelist:prepare",
  "pricelist:office_check",
  /*
   * Operativni nadzor sinhronizacije i rucna komanda.
   *
   * Namerno ODVOJENO od `view:importi`: pregled uvoza je citanje, a
   * `sync:trigger` pokrece stvaran posao na kancelarijskom racunaru. Da su na
   * istoj sposobnosti, svako ko sme da pogleda uvoz mogao bi i da naredi
   * skeniranje.
   *
   * `sync:monitor` je citanje statusa; `sync:trigger` je jedina komanda.
   * Registracija i opoziv uredjaja ostaju pod `devices:manage` (samo gazda).
   */
  "sync:monitor",
  "sync:trigger",
  /*
   * Preporuke (cadence_v1) — interni pregled i rucni recompute.
   *
   * Dve sposobnosti, ne jedna. Pregled je citanje i ima ga i komercijalista nad
   * svojim kupcima; recompute pokrece obracun nad CELIM opsegom pozivaoca i
   * menja ono sto svi vide. Da su na istoj sposobnosti, svako ko sme da pogleda
   * preporuke mogao bi i da objavi nov skup.
   *
   * Pocetna politika je KONZERVATIVNA — recompute ima samo gazda, i nijedan
   * paket ga ne dodeljuje. Sire je lakse kasnije dati nego povuci.
   */
  "view:preporuke",
  "recommendations:recompute",
  /*
   * Ponavljanje NEUSPELOG automatskog obračuna posle uvoza (0032). Uže od
   * `recommendations:recompute`: ne pokreće obračun po volji, samo ponavlja
   * onaj koji je uvoz već zatražio. Ima ga i kancelarija, koja prati uvoz.
   */
  "recommendations:retry_auto",
  "customer_accounts:manage",
  "customer_accounts:propose",
  /*
   * Dodela kupaca komercijalistima i veza BizniSoft šifre komercijaliste sa
   * korisnikom. Menja OPSEG drugih ljudi — ko čije kupce vidi — pa je
   * početno samo kod gazde i nijedan paket je ne dodeljuje.
   */
  "assignments:manage",
  "prices:propose",
  "prices:approve",
  "prices:apply",
  "prices:audit",
  /*
   * Nadzor vlasnika nad cenama i rabatima (2026-11-04).
   *
   * Odobravanje (`prices:approve`) sme da dobije i komercijalista, za SVOJE
   * kupce. Ova sposobnost ostaje samo gazdi i nijedan paket je ne dodeljuje:
   * njoj idu obaveštenja o svakoj odluci drugih i odluke koje važe za celu
   * firmu (grupe artikala, poseban status kupca).
   */
  "prices:oversee",
  "notifications:review",
  "limits:approve",
  "procurement:prepare",
  "procurement:confirm",
  // Nabavka od dobavljača i kupčeva porudžbina su različiti poslovi. Dok su
  // delili jednu dozvolu, paket „porucivanje" je tiho otvarao i portal korpu.
  "procurement:order_create",
  "customer_orders:create",
  /*
   * Zahtevi kupaca sa sajta (F7). Tri odvojena koraka: pregled liste,
   * prijem u obradu / traženje izmene / odbijanje, i POTVRDA koja dodeljuje
   * broj porudžbine. Potvrda je zasebna jer obavezuje firmu prema kupcu.
   */
  "view:zahtevi",
  "customer_orders:review",
  "customer_orders:confirm",
  /*
   * Zahtev u ime kupca (2026-11-10): komercijalista šalje zahtev kupcu sa kojim se dogovorio.
   * Ide kancelariji kao svaki zahtev; prijem i potvrda ostaju njen posao.
   */
  "customer_orders:prepare",
  /*
   * F8: zahtevi kupaca za cenu ili posebne uslove. Obrađuju ih kancelarija i
   * komercijalista (samo svoji kupci, opseg iz dodela). Odgovor je tekst —
   * ne menja cenu ni cenovnik.
   */
  "price_requests:handle",
  "shipments:create",
  "labels:print",
  "notifications:resolve_global",
  "users:manage",
  "users:manage_security",
  "settings:manage",
  "audit:view",
  "export:data",
];

/**
 * Šta uloga dobija bez ijednog dodatnog paketa.
 * Magacioner namerno nema pristup finansijskoj analitici, limitima ni korisnicima.
 */
const ROLE_BASE = {
  gazda: [
    "view:home",
    "view:analitika",
    "view:promet_mesecno",
    "view:kupci",
    "view:prodaja",
    "view:povrati",
    "view:dugovanja",
    "view:limiti",
    "view:zalihe",
    "view:lager_lista",
    "view:roba_stoji",
    "view:nabavka",
    "view:porudzbine",
    "view:otprema",
    "view:adresnice",
    "view:bex",
    "view:obavestenja",
    "view:izvestaji",
    "view:importi",
    "view:dozvole",
    "view:admin",
    "view:aktivnosti",
    "view:mapiranja",
    "view:kupacki_nalozi",
    "view:cene",
    "view:cene_odobravanje",
    "view:rabati",
    "view:bez_dodele",
    "customers:view_all",
    "mappings:manage",
    "documents:resolve",
    "imports:write",
    "devices:manage",
    "pricelist:manage",
    "view:vp_cenovnik",
    "pricelist:prepare",
    "pricelist:office_check",
    "sync:monitor",
    "sync:trigger",
    "view:preporuke",
    "recommendations:recompute",
    "recommendations:retry_auto",
    "customer_accounts:manage",
    "customer_accounts:propose",
    "assignments:manage",
    "prices:propose",
    "prices:approve",
    "prices:apply",
    "prices:audit",
    "prices:oversee",
    "notifications:review",
    "limits:approve",
    "procurement:prepare",
    "procurement:confirm",
    "procurement:order_create",
    "customer_orders:create",
    "view:zahtevi",
    "customer_orders:review",
    "customer_orders:confirm",
    "customer_orders:prepare",
    "price_requests:handle",
    "shipments:create",
    "labels:print",
    "notifications:resolve_global",
    "users:manage",
    "users:manage_security",
    "settings:manage",
    "audit:view",
    "export:data",
  ],
  komercijalista: [
    "view:home",
    "view:kupci",
    "view:prodaja",
    /*
     * Analitika SVOJIH kupaca (odluka vlasnika 2026-12-31): grupe, artikli, lager, poređenje i
     * izvoz, ali bez `customers:view_all` — svi upiti idu kroz opseg dodela (`customerScope`).
     * Promet cele firme i dalje daje samo paket „analitika“ (menadžer prodaje).
     */
    "view:analitika",
    // Promet SVOJIH kupaca po mesecu, naspram prošle godine (zahtev vlasnika 2026-12-17).
    "view:promet_mesecno",
    "view:dugovanja",
    // Kreditni limiti SVOJIH kupaca: vidi i menja (odluka vlasnika 2026-11-11); opseg iz dodela.
    "view:limiti",
    "view:obavestenja",
    // Lager lista: brz pregled stanja, pakovanja i VP cene artikla (2026-11-16).
    "view:lager_lista",
    /*
     * Preporuke su posao komercijaliste nad NJEGOVIM kupcima.
     *
     * Bez `customers:view_all`, opseg ostaje na dodelama — ekran mu pokazuje
     * samo dodeljene kupce, a prazna dodela daje nula redova. Recompute NE
     * dobija: on objavljuje skup koji vide i drugi.
     */
    "view:preporuke",
    // Zahtevi SVOJIH kupaca: čitanje i slanje zahteva u ime kupca; prijem i potvrda su posao kancelarije.
    "view:zahtevi",
    "customer_orders:prepare",
    // Cena i posebni uslovi za SVOJE kupce: komercijalista odgovara.
    "price_requests:handle",
    // Istorija rabata SVOJIH kupaca (opseg iz dodela).
    "view:rabati",
    /*
     * Rabati SVOJIH kupaca: svaki komercijalista ih menja sam, bez paketa
     * (odluka vlasnika 2026-11-09). Isto što daju paketi „cene_predlog" i
     * „cene_odobravanje"; `prices:audit` dozvoljava da odobri i sopstveni
     * predlog. Opseg ostaje na dodelama (`assertDecisionScope`), a vlasnik
     * svaku promenu vidi u dnevnom zbiru i na /portal/cene/promene.
     */
    "view:cene",
    "view:cene_odobravanje",
    "prices:propose",
    "prices:approve",
    "prices:audit",
    "export:data",
  ],
  kancelarija: [
    "view:home",
    "view:kupci",
    "view:lager_lista",
    "view:mapiranja",
    "view:prodaja",
    "view:dugovanja",
    "view:obavestenja",
    "view:importi",
    // Kancelarija otprema dokumente iz knjigovodstva; to je njen svakodnevni posao.
    "imports:write",
    /*
     * Kancelarija nadgleda i pokrece sinhronizaciju, ali NE registruje uredjaje.
     * Komanda je ograniceni `scan_and_sync` nad vec registrovanim uredjajem;
     * otvaranje kanala ostaje kod gazde.
     */
    "sync:monitor",
    "sync:trigger",
    "recommendations:retry_auto",
    "customers:view_all",
    /*
     * Kancelarija prima zahteve kupaca, proverava ih i potvrđuje (F7, pilot):
     * potvrđenu porudžbinu ručno unosi u BizniSoft i upisuje broj dokumenta.
     */
    "view:zahtevi",
    "customer_orders:review",
    "customer_orders:confirm",
    "price_requests:handle",
    // Čitanje rabata svih kupaca i spisak kupaca bez komercijaliste; bez predlaganja.
    "view:rabati",
    "view:bez_dodele",
    // VP cenovnik (0066): provera pripreme (stara pored nove), Excel za BizniSoft, slanje vlasniku.
    "view:vp_cenovnik",
    "pricelist:office_check",
    "export:data",
  ],
  magacioner: ["view:otprema", "view:adresnice", "view:bex"],
};

/** Šta svaki paket dodaje povrh osnovne uloge. */
const PACKAGE_GRANTS = {
  analitika: [
    "view:analitika",
    "view:promet_mesecno",
    "view:povrati",
    "view:zalihe",
    "view:bex",
    "view:izvestaji",
    "view:importi",
    "customers:view_all",
    "export:data",
    /*
     * 2026-11-19 (odluka vlasnika): menadžer prodaje sa analitikom priprema i VP cenovnik,
     * bez posebne dodele u bazi. Primena ostaje samo kod vlasnika (`pricelist:manage`).
     */
    "view:vp_cenovnik",
    "pricelist:prepare",
  ],
  nabavka_predlog: ["view:nabavka", "view:zalihe", "procurement:prepare"],
  /*
   * „Poručivanje robe" je nabavka OD DOBAVLJAČA — potvrda količina i kreiranje
   * porudžbine ka dobavljaču. Namerno NE daje `customer_orders:create`:
   * kupčeva porudžbina je drugi posao, sa drugim odobravanjem i drugim
   * pogledom na cenu. Vidi docs/b2b/02-auth-roles-tenancy.md.
   */
  porucivanje: [
    "view:nabavka",
    "view:porudzbine",
    "procurement:prepare",
    "procurement:confirm",
    "procurement:order_create",
  ],
  otprema: [
    "view:otprema",
    "view:adresnice",
    "view:bex",
    "shipments:create",
    "labels:print",
  ],
  limiti: ["view:limiti", "limits:approve"],
  korisnici: ["view:dozvole", "view:aktivnosti", "users:manage", "audit:view"],
  bezbednost_naloga: ["users:manage_security"],
  mapiranja: ["view:mapiranja", "mappings:manage", "documents:resolve"],
  kupacki_nalozi: [
    "view:kupacki_nalozi",
    "customer_accounts:manage",
    "customer_accounts:propose",
  ],
  kupacki_nalozi_predlog: [
    "view:kupacki_nalozi",
    "customer_accounts:propose",
  ],
  cene_predlog: ["view:cene", "view:rabati", "prices:propose"],
  cene_odobravanje: [
    "view:cene",
    "view:cene_odobravanje",
    "prices:approve",
    "prices:audit",
  ],
  cene_primena: ["view:cene", "view:cene_odobravanje", "prices:apply"],
  cenovnik_priprema: ["view:vp_cenovnik", "pricelist:prepare", "export:data"],
  obavestenja_pregled: ["view:obavestenja", "notifications:review"],
  pragovi: ["view:admin", "settings:manage"],
  zatvaranje: ["notifications:resolve_global"],
};

/**
 * Razrešava konačan skup sposobnosti. Poziva se na serveru pri svakom zahtevu,
 * sa paketima pročitanim iz baze — nikada iz tokena, da bi oduzimanje dozvole
 * delovalo odmah, bez ponovne prijave.
 *
 * @param {Role} role
 * @param {readonly string[]} [grantedPackages]
 * @returns {Set<string>}
 */
export function resolveCapabilities(role, grantedPackages = []) {
  const base = ROLE_BASE[role];
  if (!base) return new Set();

  const capabilities = new Set(base);
  for (const key of grantedPackages) {
    const grants = PACKAGE_GRANTS[key];
    if (!grants) continue;
    for (const capability of grants) capabilities.add(capability);
  }
  return capabilities;
}

/**
 * Sposobnosti koje paket dodaje (kopija; prazan niz za nepoznat paket).
 * @param {string} key
 * @returns {string[]}
 */
export function packageCapabilities(key) {
  return [...(PACKAGE_GRANTS[key] ?? [])];
}

/**
 * @param {{ role: Role, permissions?: readonly string[] }} user
 * @param {string} capability
 * @returns {boolean}
 */
export function can(user, capability) {
  if (!user || !user.role) return false;
  return resolveCapabilities(user.role, user.permissions ?? []).has(capability);
}

/**
 * Da li uloga sme da vidi sve kupce, ili je ograničena na dodeljene.
 * @param {{ role: Role, permissions?: readonly string[] }} user
 */
export function seesAllCustomers(user) {
  return can(user, "customers:view_all");
}

/**
 * Rute portala i sposobnost koju svaka zahteva. Isti izvor koristi i navigacija
 * i serverska provera, pa se prikaz i ovlašćenje ne mogu razići.
 */
export const ROUTE_CAPABILITY = {
  "/portal": "view:home",
  "/portal/analitika": "view:analitika",
  "/portal/analitika/godine": "view:analitika",
  "/portal/analitika/po-mesecima": "view:promet_mesecno",
  "/portal/analitika/mesecni-izvestaj": "view:analitika",
  "/portal/kupci": "view:kupci",
  "/portal/kupci/mapiranja": "view:mapiranja",
  "/portal/kupci/partneri": "view:mapiranja",
  "/portal/za-razgovor": "view:preporuke",
  "/portal/proizvodi/mapiranja": "view:mapiranja",
  "/portal/kupci/nalozi": "view:kupacki_nalozi",
  "/portal/kupci/bez-dodele": "view:bez_dodele",
  "/portal/kupci/trazeno": "view:kupci",
  "/portal/cene": "view:cene",
  "/portal/cene/pravila": "view:cene",
  "/portal/cene/odobravanje": "view:cene_odobravanje",
  "/portal/cene/istorija": "view:cene",
  // Zbir promena rabata koje su doneli drugi — samo vlasnik (2026-11-09).
  "/portal/cene/promene": "prices:oversee",
  "/portal/cene/rabati-iz-faktura": "view:rabati",
  "/portal/cene/cenovnik": "pricelist:manage",
  "/portal/vp-cenovnik": "view:vp_cenovnik",
  "/portal/prodaja": "view:prodaja",
  /*
   * Interni ekran preporuka.
   *
   * Nova sposobnost, ne `view:prodaja`: prodaja je ono sto se dogodilo, a ovo
   * je procena onoga sto tek treba da se dogodi. Da dele sposobnost, svako ko
   * sme da vidi promet automatski bi video i procenu — a procena se cita kao
   * obecanje i trazi svoju odluku o tome ko je vidi.
   */
  "/portal/preporuke": "view:preporuke",
  "/portal/povrati": "view:povrati",
  "/portal/dugovanja": "view:dugovanja",
  "/portal/placanja": "view:dugovanja",
  "/portal/dugovanja/stop-lista": "view:dugovanja",
  "/portal/dugovanja/starost": "view:dugovanja",
  "/portal/placanja/naplata": "view:dugovanja",
  "/portal/limiti": "view:limiti",
  "/portal/zalihe": "view:zalihe",
  "/portal/lager-lista": "view:lager_lista",
  "/portal/roba-koja-stoji": "view:roba_stoji",
  /*
   * Ručni uvoz lagera (dok. 65): otpremanje menja stanje koje vide drugi, pa ide pod
   * `imports:write` (Vlasnik i kancelarija), ne pod čitanje `view:zalihe`.
   */
  "/portal/zalihe/uvoz": "imports:write",
  "/portal/nabavka": "view:nabavka",
  "/portal/zahtevi": "view:zahtevi",
  "/portal/zahtevi/uslovi": "view:zahtevi",
  "/portal/porudzbine": "view:porudzbine",
  "/portal/otprema": "view:otprema",
  "/portal/adresnice": "view:adresnice",
  "/portal/bex": "view:bex",
  "/portal/obavestenja": "view:obavestenja",
  "/portal/izvestaji": "view:izvestaji",
  "/portal/importi": "view:importi",
  /*
   * Pregled spremnosti je CITANJE u postojecem prostoru za importe, pa deli
   * njegovu sposobnost. Nova sposobnost se namerno ne uvodi: `documents:resolve`
   * postoji za odluke koje menjaju promet, a ovaj ekran ne menja nista.
   *
   * Upis je i dalje odvojen — `view:importi` se ovim NE siri ni na jedan novi
   * upis, jer stranica nema nijednu server akciju.
   */
  "/portal/importi/spremnost": "view:importi",
  /*
   * Popravka prijavljenog nav nedostatka.
   *
   * Ruta je od pocetka postojala u `NAV_GROUPS`, ali je nedostajala OVDE — a
   * `navGroupsFor` radi TACAN lookup, pa je `capabilities.has(undefined)` uvek
   * bilo `false` i stavka se nikome nije prikazivala.
   *
   * Serverska autorizacija se ovim NE siri: stranica vec zove
   * `requireCapability("view:importi")`, a `capabilityForPath` je istu
   * sposobnost razresavao prefiksom. Ovo je iskljucivo prikaz.
   */
  "/portal/importi/dokumenti": "view:importi",
  /*
   * Operativni sync ekran. `view:importi` sam po sebi ga NE otvara — trazi se
   * `sync:monitor`, koji komercijalista i magacioner nemaju ni uz jedan paket.
   */
  "/portal/importi/sinhronizacija": "sync:monitor",
  "/portal/dozvole": "view:dozvole",
  "/portal/admin": "view:admin",
  "/portal/aktivnosti": "view:aktivnosti",
  /*
   * Bezbednost sopstvenog naloga je dostupna svakome ko uopšte vidi portal —
   * lozinka i drugi faktor nisu privilegija nego obaveza.
   */
  "/portal/bezbednost/lozinka": "view:home",
  "/portal/bezbednost/mfa": "view:home",
  // Radnje nad tuđim nalozima traže UŽU sposobnost od obične administracije.
  "/portal/bezbednost/nalozi": "users:manage_security",
};

/**
 * Najspecifičnija ruta koja odgovara putanji, da bi /portal/kupci/<id>
 * nasledio ovlašćenje sa /portal/kupci.
 *
 * @param {string} pathname
 * @returns {string | null}
 */
export function capabilityForPath(pathname) {
  const clean = pathname.replace(/\/+$/, "") || "/portal";

  let match = null;
  for (const route of Object.keys(ROUTE_CAPABILITY)) {
    if (clean === route) return ROUTE_CAPABILITY[route];
    // Koren „/portal“ se poredi samo tačno. Da se poredio i kao prefiks,
    // svaka nepoznata podruta bi nasledila najslabije ovlašćenje početne
    // strane umesto da bude odbijena.
    if (route !== "/portal" && clean.startsWith(`${route}/`)) {
      if (!match || route.length > match.length) match = route;
    }
  }
  return match ? ROUTE_CAPABILITY[match] : null;
}

/**
 * Grupe navigacije tačno kako ih definiše dizajn „Poslovni sistem v2“.
 *
 * `icon` je sužen na imena koja postoji u components/portal/PortalIcon.tsx —
 * bez toga bi TypeScript video običan `string` i propustio grešku u imenu ikone.
 *
 * @typedef {"home"|"chart"|"customers"|"sales"|"activity"|"orders"|"prices"|"package"|"products"|"approval"|"truck"|"print"|"bell"|"sync"|"lock"|"settings"} NavIcon
 * @typedef {{ href: string, label: string, icon: NavIcon }} NavItem
 * @type {ReadonlyArray<{ label: string, items: NavItem[] }>}
 */
export const NAV_GROUPS = [
  {
    label: "Pregled",
    items: [
      { href: "/portal", label: "Početna", icon: "home" },
      { href: "/portal/analitika", label: "Analitika", icon: "chart" },
      { href: "/portal/analitika/godine", label: "Prodaja po godinama", icon: "chart" },
      { href: "/portal/analitika/po-mesecima", label: "Prodaja i naplata", icon: "chart" },
    ],
  },
  {
    label: "Prodaja",
    items: [
      { href: "/portal/kupci", label: "Kupci", icon: "customers" },
      {
        href: "/portal/kupci/mapiranja",
        label: "Šifre partnera",
        icon: "sync",
      },
      {
        href: "/portal/kupci/partneri",
        label: "Registar partnera",
        icon: "customers",
      },
      { href: "/portal/kupci/nalozi", label: "Nalozi kupaca", icon: "lock" },
      {
        href: "/portal/kupci/bez-dodele",
        label: "Bez komercijaliste",
        icon: "customers",
      },
      { href: "/portal/prodaja", label: "Prodaja", icon: "sales" },
      {
        href: "/portal/povrati",
        label: "Povrati i minus fakture",
        icon: "activity",
      },
      { href: "/portal/zahtevi", label: "Zahtevi kupaca", icon: "orders" },
      { href: "/portal/za-razgovor", label: "Za razgovor", icon: "customers" },
      { href: "/portal/preporuke", label: "Preporuke", icon: "chart" },
      { href: "/portal/kupci/trazeno", label: "Traženo po kupcima", icon: "package" },
    ],
  },
  {
    label: "Finansije",
    items: [
      {
        href: "/portal/cene/odobravanje",
        label: "Odobravanje cena",
        icon: "approval",
      },
      {
        href: "/portal/cene/promene",
        label: "Promene komercijalista",
        icon: "activity",
      },
      {
        href: "/portal/cene/rabati-iz-faktura/kupci",
        label: "Rabati kupaca",
        icon: "prices",
      },
      { href: "/portal/cene/cenovnik", label: "Cenovnik", icon: "prices" },
      { href: "/portal/vp-cenovnik", label: "VP cenovnik — priprema", icon: "prices" },
      { href: "/portal/dugovanja", label: "Dugovanja", icon: "orders" },
      { href: "/portal/dugovanja/stop-lista", label: "Stop lista", icon: "orders" },
      { href: "/portal/dugovanja/starost", label: "Dug po starosti", icon: "chart" },
      { href: "/portal/placanja", label: "Plaćanja", icon: "orders" },
      { href: "/portal/placanja/naplata", label: "Naplata", icon: "chart" },
      { href: "/portal/limiti", label: "Kreditni limiti", icon: "prices" },
    ],
  },
  {
    label: "Logistika",
    items: [
      { href: "/portal/lager-lista", label: "Lager lista", icon: "package" },
      { href: "/portal/zalihe", label: "Zalihe", icon: "package" },
      { href: "/portal/zalihe/uvoz", label: "Uvoz lagera", icon: "package" },
      { href: "/portal/nabavka", label: "Nabavka", icon: "products" },
      { href: "/portal/roba-koja-stoji", label: "Roba koja stoji", icon: "package" },
      {
        href: "/portal/proizvodi/mapiranja",
        label: "Povezivanje artikala",
        icon: "products",
      },
      { href: "/portal/porudzbine", label: "Roba u dolasku", icon: "truck" },
      { href: "/portal/otprema", label: "Otprema", icon: "truck" },
      { href: "/portal/adresnice", label: "Adresnice", icon: "print" },
      { href: "/portal/bex", label: "BEX", icon: "truck" },
    ],
  },
  {
    label: "Sistem",
    items: [
      { href: "/portal/obavestenja", label: "Obaveštenja", icon: "bell" },
      { href: "/portal/izvestaji", label: "Izveštaji", icon: "chart" },
      { href: "/portal/importi", label: "Importi", icon: "sync" },
      {
        href: "/portal/importi/dokumenti",
        label: "Izvorni dokumenti",
        icon: "sync",
      },
      {
        href: "/portal/importi/spremnost",
        label: "Spremnost podataka",
        icon: "chart",
      },
      {
        href: "/portal/importi/sinhronizacija",
        label: "Sinhronizacija",
        icon: "sync",
      },
      { href: "/portal/dozvole", label: "Korisnici i dozvole", icon: "lock" },
      { href: "/portal/admin", label: "Administracija", icon: "settings" },
      { href: "/portal/aktivnosti", label: "Aktivnosti", icon: "activity" },
    ],
  },
  {
    label: "Bezbednost",
    items: [
      { href: "/portal/bezbednost/lozinka", label: "Lozinka", icon: "lock" },
      { href: "/portal/bezbednost/mfa", label: "Drugi faktor", icon: "lock" },
      {
        href: "/portal/bezbednost/nalozi",
        label: "Nalozi zaposlenih",
        icon: "lock",
      },
    ],
  },
];

/**
 * Navigacija filtrirana po sposobnostima korisnika. Prazne grupe otpadaju.
 * Ovo je isključivo kozmetika — svaka ruta se nezavisno proverava na serveru.
 *
 * @param {{ role: Role, permissions?: readonly string[] }} user
 */
export function navGroupsFor(user) {
  const capabilities = resolveCapabilities(user.role, user.permissions ?? []);
  if (user.role === "komercijalista") return salesNavGroups(capabilities);
  return NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.filter(
      (item) =>
        !(WAITING_FOR_BEX.has(item.href) && user.role !== "magacioner") &&
        (OWN_ACCOUNT_ROUTES.has(item.href) || capabilities.has(ROUTE_CAPABILITY[item.href] ?? capabilityForPath(item.href) ?? "")),
    ),
  })).filter((group) => group.items.length > 0);
}

/**
 * Ekrani koji čekaju BEX nalog (odluka vlasnika 2026-11-24): van menija dok se BEX ne poveže.
 * Magacioner ih zadržava (to su mu jedini ekrani); rute i dalje rade.
 * 2026-12-08: BEX povezan — „Otprema" je u meniju; adresnice i praćenje su na njoj,
 * pa stari prazni ekrani „Adresnice" i „BEX" ostaju van menija.
 */
const WAITING_FOR_BEX = new Set(["/portal/adresnice", "/portal/bex"]);

/**
 * Meni komercijaliste (2026-11-10): kratak, oko kupca. Rabati, preporuke i
 * tabela rabata se nalaze preko kupca; pregledi koje komercijalista ne
 * koristi u svakodnevnom radu (opšta strana cena, istorija pravila, rabati po
 * grupama, obaveštenja — zvonce je u zaglavlju) nisu u meniju, ali rute i
 * dalje rade i proveravaju se na serveru kao i pre.
 *
 * Rute iz dodatnih paketa (npr. analitika) idu u grupu „Više“.
 *
 * @type {ReadonlyArray<{ label: string, items: NavItem[] }>}
 */
const SALES_NAV = [
  { label: "Pregled", items: [{ href: "/portal", label: "Početna", icon: "home" }] },
  {
    label: "Moji kupci",
    items: [
      { href: "/portal/kupci", label: "Kupci", icon: "customers" },
      { href: "/portal/kupci/trazeno", label: "Traženo po kupcima", icon: "package" },
      { href: "/portal/cene/rabati-iz-faktura/kupci", label: "Rabati", icon: "prices" },
      { href: "/portal/preporuke", label: "Preporuke", icon: "chart" },
      { href: "/portal/cene/odobravanje", label: "Predlozi rabata", icon: "approval" },
    ],
  },
  {
    label: "Prodaja",
    items: [
      { href: "/portal/lager-lista", label: "Lager lista", icon: "package" },
      // Samo uz paket „analitika“ ili „cenovnik_priprema“ (menadžer prodaje); ostali komercijalisti ga ne vide.
      { href: "/portal/vp-cenovnik", label: "VP cenovnik", icon: "prices" },
      { href: "/portal/zahtevi", label: "Zahtevi kupaca", icon: "orders" },
      { href: "/portal/prodaja", label: "Prodaja", icon: "sales" },
      { href: "/portal/analitika", label: "Analitika", icon: "chart" },
      { href: "/portal/analitika/po-mesecima", label: "Promet po mesecima", icon: "chart" },
      { href: "/portal/analitika/godine", label: "Prodaja po godinama", icon: "chart" },
      { href: "/portal/dugovanja", label: "Dugovanja", icon: "orders" },
      { href: "/portal/dugovanja/stop-lista", label: "Stop lista", icon: "orders" },
      { href: "/portal/placanja", label: "Plaćanja", icon: "orders" },
      { href: "/portal/limiti", label: "Kreditni limiti", icon: "prices" },
    ],
  },
  {
    label: "Nalog",
    items: [
      { href: "/portal/bezbednost/lozinka", label: "Lozinka", icon: "lock" },
      { href: "/portal/bezbednost/mfa", label: "Drugi faktor", icon: "lock" },
    ],
  },
];
const SALES_NAV_HIDDEN = new Set([
  // „Za razgovor“ radi isti posao kao Preporuke (lista kupaca → preporuke kupca); ruta i dalje radi.
  "/portal/za-razgovor",
  "/portal/cene",
  "/portal/cene/istorija",
  "/portal/cene/rabati-iz-faktura",
  "/portal/obavestenja",
]);

/**
 * @param {Set<string>} capabilities
 * @returns {{ label: string, items: NavItem[] }[]}
 */
function salesNavGroups(capabilities) {
  const allowed = (/** @type {NavItem} */ item) => OWN_ACCOUNT_ROUTES.has(item.href) || capabilities.has(capabilityForPath(item.href) ?? "");
  const listed = new Set(SALES_NAV.flatMap((g) => g.items.map((i) => i.href)));
  const groups = SALES_NAV.map((g) => ({ label: g.label, items: g.items.filter(allowed) }));
  const more = NAV_GROUPS.flatMap((g) => g.items).filter((i) => !listed.has(i.href) && !SALES_NAV_HIDDEN.has(i.href) && allowed(i));
  if (more.length) groups.splice(groups.length - 1, 0, { label: "Više", items: more });
  return groups.filter((g) => g.items.length > 0);
}

/**
 * Bezbednost sopstvenog naloga vidi SVAKI interni korisnik u meniju.
 *
 * Bile su vezane za `view:home`, koji magacioner nema — strane su radile
 * (traže samo prijavu), ali se u meniju nisu videle (revizija 2026-10-11, A14).
 */
const OWN_ACCOUNT_ROUTES = new Set(["/portal/bezbednost/lozinka", "/portal/bezbednost/mfa"]);

/**
 * Prva ruta koju korisnik sme da otvori — odredište posle prijave i
 * rezerva kada mu je tekuća ruta zabranjena.
 *
 * @param {{ role: Role, permissions?: readonly string[] }} user
 * @returns {string}
 */
export function landingRouteFor(user) {
  const groups = navGroupsFor(user);
  return groups[0]?.items[0]?.href ?? "/portal/nemate-pristup";
}
