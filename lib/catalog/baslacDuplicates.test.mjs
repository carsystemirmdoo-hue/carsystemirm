/**
 * Sanacija Baslac duplikata (korak 2B-1).
 *
 * Testovi izvršavaju stvarni runtime katalog i stvarni enrichment sloj — ne
 * proveravaju tekst izvornog koda, osim tamo gde je predmet provere doslovno
 * konfiguracija (`next.config.ts` redirect), koja se ne može izvršiti bez
 * pokretanja Next-a.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { loadCatalogRuntime } from "../../scripts/lib/catalog-runtime.mjs";
import { auditProductIdentity } from "./product-identity.mjs";

const { products, families, productVariantKey, requireModule } = loadCatalogRuntime();

const bySlug = (slug) => products.filter((product) => product.slug === slug);
const one = (slug) => {
  const hits = bySlug(slug);
  assert.equal(hits.length, 1, `Očekivan tačno jedan zapis za "${slug}", pronađeno ${hits.length}.`);
  return hits[0];
};

/* -------------------------------------------------------------------------- */
/* Jedan artikal — jedan zapis                                                */
/* -------------------------------------------------------------------------- */

test("baslac-35-m214 postoji tačno jednom i to je generisani zapis", () => {
  const product = one("baslac-35-m214");
  assert.equal(product.sku, "35-M214");
  assert.equal(product.externalSku, "53224337");
  assert.equal(product.variantId, "35-M214");
});

test("baslac-35-m331 postoji tačno jednom i to je generisani zapis", () => {
  const product = one("baslac-35-m331");
  assert.equal(product.sku, "35-M331");
  assert.equal(product.variantId, "35-M331");
});

test("uklonjeni ručni zapisi više ne postoje", () => {
  assert.equal(bySlug("baslac-35-m331-pasta").length, 0);
  assert.equal(
    products.filter((product) => product.sku === "BASLAC-35-M214").length,
    0,
    "Ručni `BASLAC-35-M214` je i dalje u katalogu.",
  );
  assert.equal(products.filter((product) => product.sku === "BASLAC-35-M331").length, 0);
});

/* -------------------------------------------------------------------------- */
/* Canonical zapis zadržava ono zbog čega je izabran                          */
/* -------------------------------------------------------------------------- */

test("canonical zapisi zadržavaju potvrđeno pakovanje", () => {
  assert.equal(one("baslac-35-m214").catalogMetadata?.volume, "3,5 L");
  assert.deepEqual(one("baslac-35-m214").packages, [{ label: "3,5 L" }]);
  assert.equal(one("baslac-35-m331").catalogMetadata?.volume, "0,5 L");
  assert.deepEqual(one("baslac-35-m331").packages, [{ label: "0,5 L" }]);
});

test("canonical M214 zadržava stvarnu sliku, ne placeholder", () => {
  const image = one("baslac-35-m214").productImage;
  assert.ok(image, "Zapis nema sliku.");
  assert.ok(
    !image.src.includes("placeholder-product"),
    `Slika je degradirana na placeholder: ${image.src}`,
  );
  assert.match(image.src, /baslac--line-35-3\.5l-family-packshot\.webp$/);
});

test("canonical zapisi zadržavaju tehnički sadržaj generatora", () => {
  for (const slug of ["baslac-35-m214", "baslac-35-m331"]) {
    const product = one(slug);
    const labels = product.specifications.map((spec) => spec.label);
    assert.deepEqual(labels, ["Sistem", "Šifra", "Završnica", "Pakovanje", "Primena"]);
    assert.equal(product.catalogMetadata?.line, "Line 35");
    assert.ok(product.seoTitle, `${slug} je izgubio seoTitle.`);
    // Ranija ručna specifikacija je tvrdila fazu „Lak / završni sloj"; oznaka
    // 35-M je basecoat. Generator to nosi ispravno.
    assert.equal(product.phaseSlug, "boja");
  }
});

test("oba canonical zapisa ostaju članovi porodice baslac-line-35", () => {
  const line35 = families.find((family) => family.slug === "baslac-line-35");
  assert.ok(line35, "Porodica baslac-line-35 ne postoji.");
  const variantSlugs = new Set(line35.variants.map((variant) => variant.slug));
  assert.ok(variantSlugs.has("baslac-35-m214"));
  assert.ok(variantSlugs.has("baslac-35-m331"));
});

/* -------------------------------------------------------------------------- */
/* Preneti podaci                                                             */
/* -------------------------------------------------------------------------- */

test("validne preporuke sa uklonjenog zapisa su sačuvane i sve postoje", () => {
  const product = one("baslac-35-m214");
  assert.deepEqual(product.relatedProductSlugs, [
    "baslac-30-s510-s-serija",
    "baslac-60-20-razredjivac",
    "carsystem-satajet-x-5500-rp-30-years-ltd",
  ]);
  const known = new Set(products.map((item) => item.slug));
  for (const slug of product.relatedProductSlugs) {
    assert.ok(known.has(slug), `Preporuka "${slug}" ne postoji u katalogu.`);
  }
});

test("izvorni listing proizvođača je prenet na oba canonical zapisa", () => {
  assert.match(
    one("baslac-35-m214").visualIdentity?.imageSourceUrl ?? "",
    /baslac\.de\/basislack\/35-m214-/,
  );
  assert.match(
    one("baslac-35-m331").visualIdentity?.imageSourceUrl ?? "",
    /baslac\.de\/basislack\/35-m331-/,
  );
});

test("preporuke sa M331 nisu prenete jer su izvedene iz pogrešne klasifikacije", () => {
  // Ručni zapis je proizvod vodio kao pastu za poliranje i preporučivao sunđer
  // i paste. Canonical je mixing toner; te preporuke bi bile netačne.
  const related = one("baslac-35-m331").relatedProductSlugs;
  for (const slug of ["befar-sundjer-beli-50x150", "rm-pasta-190-1l", "carsystem-finish-serija"]) {
    assert.ok(!related.includes(slug), `Netačna preporuka "${slug}" je preneta.`);
  }
});

/* -------------------------------------------------------------------------- */
/* Enrichment sloj ne sme da dodirne identitet                                */
/* -------------------------------------------------------------------------- */

test("enrichment odbija nepoznat slug", () => {
  const { assertBaslacEnrichmentKeys } = requireModule("lib/baslac-enrichment.ts");
  assert.doesNotThrow(() =>
    assertBaslacEnrichmentKeys(["baslac-35-m214", "baslac-35-m331", "baslac-45-w00"]),
  );
  assert.throws(
    () => assertBaslacEnrichmentKeys(["baslac-45-w00"]),
    /nepostojeće Baslac zapise/,
  );
});

test("enrichment ne prepisuje identitet, pakovanje ni postojeće preporuke", () => {
  const { applyBaslacEnrichment } = requireModule("lib/baslac-enrichment.ts");
  const base = {
    slug: "baslac-35-m214",
    name: "Original",
    sku: "35-M214",
    externalSku: "53224337",
    variantId: "35-M214",
    packages: [{ label: "3,5 L" }],
    catalogMetadata: { volume: "3,5 L" },
    productImage: { src: "/real.webp", alt: "x" },
    relatedProductSlugs: ["vec-postoji"],
    visualIdentity: { packshotKind: "family", imageSourceUrl: "https://postojeci" },
  };
  const out = applyBaslacEnrichment(base, () => true);

  assert.equal(out.slug, base.slug);
  assert.equal(out.name, base.name);
  assert.equal(out.sku, base.sku);
  assert.equal(out.externalSku, base.externalSku);
  assert.equal(out.variantId, base.variantId);
  assert.deepEqual(out.packages, base.packages);
  assert.deepEqual(out.catalogMetadata, base.catalogMetadata);
  assert.deepEqual(out.productImage, base.productImage);
  // Postojeće vrednosti se ne prepisuju — enrichment samo popunjava prazninu.
  assert.deepEqual(out.relatedProductSlugs, ["vec-postoji"]);
  assert.equal(out.visualIdentity.imageSourceUrl, "https://postojeci");
});

test("enrichment odbacuje preporuku na slug koji ne postoji", () => {
  const { applyBaslacEnrichment } = requireModule("lib/baslac-enrichment.ts");
  const out = applyBaslacEnrichment(
    { slug: "baslac-35-m214", relatedProductSlugs: [], visualIdentity: { packshotKind: "family" } },
    (slug) => slug === "baslac-60-20-razredjivac",
  );
  assert.deepEqual(out.relatedProductSlugs, ["baslac-60-20-razredjivac"]);
});

/* -------------------------------------------------------------------------- */
/* Legacy slug                                                                */
/* -------------------------------------------------------------------------- */

test("legacy mapa se izvodi iz catalogSlug i nosi samo stvarne preimenovane slugove", () => {
  const { BASLAC_LEGACY_SLUGS } = requireModule("lib/baslac-catalog-products.ts");
  assert.deepEqual(BASLAC_LEGACY_SLUGS, { "baslac-35-m331-pasta": "baslac-35-m331" });
  // `35-M214` ima isti `catalogSlug` i generisani slug — nema šta da se preusmeri.
  assert.ok(!("baslac-35-m214" in BASLAC_LEGACY_SLUGS));
  // `30-S510` je UNVERIFIED, ne proizvodi zapis, pa njegov `catalogSlug` ne sme
  // da ugasi živ ručno pisan proizvod.
  assert.ok(!("baslac-30-s510-s-serija" in BASLAC_LEGACY_SLUGS));
});

test("next.config redirect se poklapa sa legacy mapom", () => {
  const { BASLAC_LEGACY_SLUGS } = requireModule("lib/baslac-catalog-products.ts");
  const config = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  for (const [legacy, canonical] of Object.entries(BASLAC_LEGACY_SLUGS)) {
    assert.ok(
      config.includes(`source: "/proizvodi/${legacy}"`),
      `next.config.ts nema redirect za legacy slug "${legacy}".`,
    );
    assert.ok(
      config.includes(`destination: "/proizvodi/${canonical}"`),
      `next.config.ts ne vodi "${legacy}" na "${canonical}".`,
    );
  }
});

test("canonical cilj legacy sluga zaista postoji i vodi na svoju porodicu", () => {
  const { BASLAC_LEGACY_SLUGS } = requireModule("lib/baslac-catalog-products.ts");
  const { variantRedirectTarget } = requireModule("lib/product-families.ts");
  for (const canonical of Object.values(BASLAC_LEGACY_SLUGS)) {
    const product = one(canonical);
    const target = variantRedirectTarget(product);
    assert.ok(target, `Canonical "${canonical}" ne razrešava family rutu.`);
    assert.match(target, /^\/proizvodi\/grupa\/baslac-line-35\?varijanta=/);
  }
});

/* -------------------------------------------------------------------------- */
/* Determinizam i regresije                                                   */
/* -------------------------------------------------------------------------- */

test("generator dva puta daje identičan skup Baslac zapisa", () => {
  const { baslacCatalogProducts } = requireModule("lib/baslac-catalog-products.ts");
  const first = baslacCatalogProducts.map((product) => `${product.slug}|${product.sku}`);
  const second = requireModule("lib/baslac-catalog-products.ts").baslacCatalogProducts.map(
    (product) => `${product.slug}|${product.sku}`,
  );
  assert.deepEqual(first, second);
  assert.equal(new Set(first).size, first.length, "Generator proizvodi duplirane zapise.");
});

test("identity audit više ne prijavljuje duplicate-slug za Baslac", () => {
  const report = auditProductIdentity({
    products,
    families,
    variantKeyOf: productVariantKey,
  });
  const duplicates = report.conflicts.filter((conflict) => conflict.kind === "duplicate-slug");
  assert.deepEqual(
    duplicates,
    [],
    `I dalje postoji duplirani slug: ${duplicates.map((d) => d.detail.slug).join(", ")}`,
  );
});

test("nijedan drugi Baslac proizvod nije nestao", () => {
  const baslac = products.filter((product) => product.brandSlug === "baslac");
  /*
   * 163 pre sanacije, minus dva uklonjena ručna zapisa = 161 zapis sanacije.
   * `npm run baslac:sync` posle toga LEGITIMNO dodaje zvanične zapise (proizvode i sisteme),
   * pa se meri da sanacija nije izgubila nijedan zapis — ne ukupna veličina asortimana.
   */
  const baslacSync = JSON.parse(readFileSync(new URL("../../data/baslac-catalog-products.generated.json", import.meta.url), "utf8")).products.length;
  // 2026-10-13: shade kartica 35-M1521 uklonjena (artikal van programa) → 160.
  // 2026-10-21: +10 baza iz našeg šifarnika sa zvanično potvrđenom šifrom (35-M00, 35-M05,
  // 35-M351, sedam 49-W koncentrata) → 170.
  // 2026-11-13: + Baslac E-Finder Star USB-C (lampa za određivanje boje, odluka vlasnika) → 171.
  assert.equal(baslac.length - baslacSync, 171);
  // 989 je ukupan broj u trenutku sanacije. Sync uvozi (`carsystem`, `carfit`, `befar`,
  // `rm`, `baslac`, `norbin`, `sata`, `cosmos-lac`) legitimno dodaju proizvode, pa se ovde meri sve OSIM njih —
  // ova provera čuva Baslac sanaciju, ne veličinu uvezenih asortimana.
  const syncImported = ["carsystem", "carfit", "befar", "rm", "baslac", "norbin", "sata", "cosmos-lac"]
    .map(
      (brand) =>
        // SATA faza 2 (pribor) živi pod zasebnim ključem istog dataseta.
        [JSON.parse(readFileSync(new URL(`../../data/${brand}-catalog-products.generated.json`, import.meta.url), "utf8"))].reduce(
          (sum, dataset) => sum + dataset.products.length + (dataset.phase2?.products.length ?? 0),
          0,
        ),
    )
    .reduce((sum, count) => sum + count, 0);
  // Zapisi uklonjeni iz kataloga za kupce (Molotow, 2026-09-21) nisu nestali greškom: ostaju u Brand Kit
  // datasetu sa statusom REMOVED_FROM_CUSTOMER_CATALOG, pa se vraćaju u zbir.
  const removedFromCustomerCatalog = Object.values(
    JSON.parse(readFileSync(new URL("../../data/cosmos-lac-catalog-products.generated.json", import.meta.url), "utf8")).enrichments,
  ).filter((entry) => entry.status === "REMOVED_FROM_CUSTOMER_CATALOG").length;
  /*
   * Revizija kataloga 2026-09-22 (`data/catalog/removed-from-customer-catalog.json`):
   *   - 17 SATA zapisa je filtrirano iz runtime-a, ali OSTAJE u sync datasetu (provenance),
   *     pa ulaze u `syncImported` i moraju se vratiti u zbir — isti tretman kao Molotow;
   *   - 4 ručna zapisa (P19, P23, Soft Plus git, C.A.R.FIT folija 4 x 150 m) su obrisana iz
   *     izvora i više ne postoje nigde, pa zbir legitimno pada za toliko: 989 → 985.
   */
  const revision = JSON.parse(readFileSync(new URL("../../data/catalog/removed-from-customer-catalog.json", import.meta.url), "utf8")).records;
  // Zapis iz sync dataseta se samo filtrira iz runtime-a (ostaje u `syncImported`), pa se vraća u
  // zbir. Ručni zapis je obrisan iz izvora i više ne postoji nigde — za toliko zbir legitimno pada.
  const deletedManualRecords = revision.filter((record) => record.source.startsWith("MANUAL_RECORD")).length;
  const removedButStillInSyncDataset = revision.length - deletedManualRecords;
  assert.equal(deletedManualRecords, 6, "obrisani ručni zapisi: P19, P23, Soft Plus git, C.A.R.FIT folija 4 x 150 m, R-M Pasta 190 1 L i 5 L (2026-10-13)");
  // Novi ručni zapisi posle sanacije, svaki po izričitoj odluci (ne smeju nastati tiho):
  //   - R-M DIAMONT CRYSTAL BASE (2026-10-12, mešne baze vidljive u katalogu — lib/rm-mixing-bases.ts);
  //   - R-M SC 850, H 9000, STARTOP HS (C 1450), SM 09, BASIC C 1150 / H 1150 (2026-10-13, zasebne kartice
  //     iz zvaničnih tehničkih listova) i C.A.R.FIT Premium Soft Plus (2026-10-13, porodica samo u katalogu 2026);
  //   - R-M paste za mešanje (potvrda etiketa 2026-10-13) i C.A.R.FIT nitril 6 MIL (katalog 2026).
  const addedManualRecords = [
    "rm-diamont-crystal-base",
    "rm-sc-850-thinner-medium",
    "rm-h-9000-hardener-medium",
    "rm-c-1450-startop-hs",
    "rm-sm-09-special-mat-09",
    "rm-c-1150-basic-clear",
    "rm-h-1150-basic-hardener",
    "carfit-premium-soft-plus-putty",
    "rm-paste-za-mesanje",
    "carfit-nitrile-gloves-6-mil",
    "yachtcare-epoxy-steelbond-125g",
    // 2026-11-13: Befar sunđer M14 (katalog str. 4, šifre 02401–02405) — odluka vlasnika.
    "befar-compounding-foam-m14",
    // 2026-11-13: Carsystem artikli bez kataloga 2026/27 (Fill & Finish 4,8 kg, navlake u rolni) — odluka vlasnika.
    "carsystem-git-multi-fill-finish",
    "carsystem-navlake-za-sedista-rolna",
    // 2026-11-13 (drugi krug): Befar čičak sunđer 150 × 50 (str. 5), Leo magični sunđer (str. 41),
    // Carsystem vuneni disk 133 mm i Cosmos Prefilled 032 sa konverterom — odluke vlasnika.
    "befar-velcro-compounding-foam-150x50",
    "befar-leo-magic-sponge",
    "carsystem-vuneni-disk-za-poliranje-133",
    "cosmos-lac-automotive-032-400-ml-prefilled-032-konverter",
    // 2026-11-13 (treći krug): Befar zaštita podloške (str. 24) i Carsystem papirno odelo L/XL/XXL — odluke vlasnika.
    "befar-pad-protector",
    "carsystem-zastitno-odelo-papirno",
    // 2026-11-13: brend Auto Fit (brend firme) — git, razređivač, papir, ubrus, blanko posude.
    "autofit-git-forster-fill-1-8-kg",
    "autofit-akrilni-razredjivac",
    "autofit-zastitni-papir-premium-60-cm-150-m",
    "autofit-industrijski-ubrus",
    "autofit-blanko-posude-sa-poklopcima",
    // 2026-11-13 (četvrti krug): podloška za Neptun list, staro vodeno silikonsko čistilo, R-M SC paste, Cosmos ručica.
    "carsystem-podloska-za-neptun-list",
    "carsystem-silikonsko-cistilo-vodeno-5-l",
    "rm-sc-paste",
    "cosmos-lac-ergonomska-rucica-za-sprej",
    // 2026-11-13 (peti krug): Carsystem polir paste bez kataloga — svaka svoja kartica.
    "carsystem-polir-pasta-energetic-strong",
    "carsystem-polir-pasta-superior-shine-finish",
    "carsystem-polish-finish-all-in-one-1-l",
    // 2026-11-13 (šesti krug): podloške M14, traka za felne, SATAjet X 5500 RP 30 Years Ltd.
    "carsystem-podloske-m14-za-polir-sundjere",
    "carsystem-traka-za-felne",
    "carsystem-satajet-x-5500-rp-30-years-ltd",
    // 2026-11-13 (sedmi krug): artikli koje firma i dalje poručuje — nove kartice i Befar ručni sunđer (str. 29).
    "carsystem-patosnice-jednokratne",
    "carsystem-brusni-blok-meki-125x70",
    "carsystem-podloska-crna-75-mm",
    "carsystem-pneumatska-slajferica",
    "carsystem-mixing-stick-alu",
    "carsystem-nosac-za-raspe",
    "carsystem-tecni-metal-125-g",
    "carsystem-traka-g95-vodootporna",
    "carsystem-asap-nitril-rukavice",
    "carsystem-raspa-za-smirglu-198",
    "carfit-scr-adapteri",
    "carfit-skoc-brajt-sivi-152x230",
    "befar-leo-mikrofiber-sunder-cicak-160",
    "befar-hand-pad",
    "baslac-e-finder-star-usb-c",
    "carsystem-gerson-farbarska-maska",
    "carsystem-plafonski-filter-fa-560g",
    "rm-stop-multi-1-5-kg",
    // 2026-11-13 (osmi krug): SC 820 i stari R-M artikli sa robom na lageru.
    "rm-sc-820-thinner-fast",
    "rm-fr-500-razredjivac",
    "rm-d-80-herter",
    "rm-h-420-herter",
    "rm-d-701-0-5-l",
    "rm-profiller-sivi",
    "rm-directfiller-grey",
    "rm-stop-quick-1-5-kg",
    "rm-basic-stop-1-5-kg",
    "rm-stop-herter-40-g",
    "rm-basic-stop-herter-50-g",
    "rm-pk-1000-odmascivac",
  ];
  for (const slug of addedManualRecords) assert.ok(products.some((product) => product.slug === slug), `${slug} nedostaje`);
  // 2026-10-21: deset Baslac baza iz `lib/baslac-systems.ts` (artikli našeg šifarnika sa zvanično
  // potvrđenom šifrom) nisu iz sync dataseta, pa se broje ovde.
  const baslacBasesAdded20261021 = 10;
  assert.equal(products.length - syncImported + removedFromCustomerCatalog + removedButStillInSyncDataset, 989 - deletedManualRecords + addedManualRecords.length + baslacBasesAdded20261021);
  // Ručno pisani Baslac zapisi koji NISU predmet sanacije moraju ostati.
  for (const slug of ["baslac-30-s510-s-serija", "baslac-60-20-razredjivac"]) {
    one(slug);
  }
  // Poznati konflikti pakovanja se u ovom koraku ne diraju.
  for (const slug of ["baslac-35-m1370", "baslac-35-m1420", "baslac-35-m391"]) {
    one(slug);
  }
});

/* -------------------------------------------------------------------------- */
/* Loader ne sme da izgubi generisane zapise                                  */
/* -------------------------------------------------------------------------- */

test("loader vidi Baslac proizvode iz runtime kataloga", () => {
  const baslac = products.filter((item) => item.brandSlug === "baslac");

  // Baslac zapisi ne postoje kao literali u izvoru — generiše ih
  // `lib/baslac-catalog-products.ts`. Ranija regex rekonstrukcija ih je zato
  // gubila u celini; ovaj test pada ako se to ponovi.
  //
  // Tvrdnja je namerno labava (`> 100`, a ne tačan broj): tačan broj brani test
  // „nijedan drugi Baslac proizvod nije nestao" iznad. Ovde je predmet provere
  // loader, ne katalog, pa prag ne sme da pada pri svakoj izmeni sadržaja.
  assert.ok(
    baslac.length > 100,
    `Očekivano preko 100 Baslac zapisa, pronađeno ${baslac.length}.`,
  );
  assert.ok(baslac.some((item) => item.slug.startsWith("baslac-35-m")));
  assert.ok(baslac.some((item) => item.slug.startsWith("baslac-20-")));
});
