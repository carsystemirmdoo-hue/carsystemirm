/**
 * SATA — izvrsni testovi.
 *
 * Pokrecu se kroz `tsx --test`, pa uvoze STVARNE TypeScript izvoze i pozivaju
 * ih. Nijedna tvrdnja o SEO ponasanju ne cita izvorni tekst: `productJsonLd`
 * se stvarno izvrsava nad stvarnim kataloskim zapisima.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  getCarsystemBrandBySlug,
  getCarsystemProductBySlug,
  getAllCarsystemProducts,
  getCarsystemProductsByBrandSlug,
} from "@/lib/carsystem-data";
import { absoluteUrl, productJsonLd } from "@/lib/seo";
import { SATA_BRAND_SLUG, SATA_PRODUCT_SLUG, sataSeo } from "@/lib/sata-brand-data";

/* ==========================================================================
 * 1. JSON-LD: placeholder se ne objavljuje kao Product.image
 * ========================================================================== */

// Fotografiju serije „30 Years Ltd.“ još nemamo, pa pištolj nosi sistemski placeholder.
const SATA_PLACEHOLDER = SATA_PRODUCT_SLUG;

test("SATA proizvod sa placeholder vizuelom nema Product.image", () => {
  const product = getCarsystemProductBySlug(SATA_PLACEHOLDER);
  assert.ok(product, `${SATA_PLACEHOLDER} ne postoji u katalogu`);

  /*
   * Predus1ov: zapis STVARNO nosi sistemski placeholder. Bez ovoga bi test
   * mogao da prodje samo zato sto proizvod nema sliku iz nekog drugog razloga.
   */
  assert.match(
    product.productImage?.src ?? "",
    /placeholder-product/,
    "preduslov: artikl vise ne koristi sistemski placeholder",
  );

  const ld = productJsonLd(product, "SATA", "Oprema");

  assert.equal(ld.image, undefined, "placeholder je zavrsio u Product.image");
  assert.ok(!("image" in ld) || ld.image === undefined);

  // Ni u jednom uglu serijalizovanog rezultata.
  const serialized = JSON.stringify(ld);
  assert.ok(
    !serialized.includes("placeholder-product"),
    "placeholder-product se pojavljuje u serijalizovanom JSON-LD-u",
  );

  // Ostalo mora ostati — filter ne sme da oduzme nista drugo.
  assert.equal(ld["@type"], "Product");
  assert.equal(ld.name, product.name);
  assert.equal(ld.url, absoluteUrl(`/proizvodi/${SATA_PLACEHOLDER}`));
  assert.equal(ld.brand?.name, "SATA");
});

test("proizvod sa pravom slikom zadrzava Product.image", () => {
  const product = getAllCarsystemProducts().find(
    (item) =>
      item.productImage &&
      !item.productImage.src.includes("placeholder-product") &&
      item.galleryImages.length === 0,
  );
  assert.ok(product, "nijedan proizvod sa pravom slikom nije pronadjen");

  const ld = productJsonLd(product, "Test brend", "Test kategorija");

  assert.ok(Array.isArray(ld.image), "Product.image nedostaje");
  assert.deepEqual(ld.image, [absoluteUrl(product.productImage!.src)]);
  // Javna adresa, ne lokalna putanja.
  assert.match(ld.image[0], /^https?:\/\//);
  assert.ok(ld.image[0].endsWith(product.productImage!.src));

  // Osnovni Product podaci nisu uklonjeni filterom.
  assert.equal(ld["@type"], "Product");
  assert.equal(ld.name, product.name);
  assert.equal(ld.url, absoluteUrl(`/proizvodi/${product.slug}`));
  assert.equal(ld.brand?.name, "Test brend");
  assert.equal(ld.category, "Test kategorija");
  assert.ok(ld.description && ld.description.length > 0);
});

test("filter je selektivan: prava slika ostaje, placeholder iz iste galerije ne", () => {
  /*
   * U katalogu danas ne postoji zapis koji MESA pravu sliku i placeholder
   * (provereno: 7 proizvoda sa galerijom, nijedan mesovit). Da bi se dokazalo
   * da filter uklanja bas placeholder a ne celu galeriju, ulaz se sastavlja —
   * ali se poziva STVARNI `productJsonLd`, ne njegova kopija.
   */
  const osnova = getAllCarsystemProducts().find(
    (item) => item.productImage && !item.productImage.src.includes("placeholder-product"),
  );
  assert.ok(osnova, "nijedan proizvod sa pravom slikom");

  const mesovit = {
    ...osnova,
    galleryImages: [
      { src: "/images/products/placeholder-product.svg", alt: "vizuel u pripremi" },
      ...osnova.galleryImages,
    ],
  };

  const ld = productJsonLd(mesovit, "Test brend");
  assert.ok(Array.isArray(ld.image));
  assert.ok(
    ld.image.every((url: string) => !url.includes("placeholder-product")),
    "placeholder je prosao filter",
  );
  assert.equal(ld.image[0], absoluteUrl(osnova.productImage!.src));
  assert.equal(
    ld.image.length,
    1 + osnova.galleryImages.length,
    "filter je uklonio i prave slike",
  );
});

test("proizvod ciji su SVI vizueli placeholder nema Product.image", () => {
  // Stvaran slucaj u katalogu, ne izmisljen.
  const product = getAllCarsystemProducts().find((item) => {
    const images = [item.productImage, ...item.galleryImages].filter(Boolean);
    return images.length > 0 && images.every((i) => i!.src.includes("placeholder-product"));
  });
  assert.ok(product, "nijedan proizvod nema iskljucivo placeholder vizuele");

  const ld = productJsonLd(product, "Test brend");
  assert.equal(ld.image, undefined, `${product.slug}: placeholder je objavljen`);
  assert.ok(!JSON.stringify(ld).includes("placeholder-product"));
});

/* ==========================================================================
 * 2. SATA podaci i njihove reference u stvarnom katalogu
 * ========================================================================== */

test("SATA brend i njegov proizvod postoje u stvarnim podacima", () => {
  const brand = getCarsystemBrandBySlug(SATA_BRAND_SLUG);
  assert.ok(brand, `brend "${SATA_BRAND_SLUG}" ne postoji`);
  assert.equal(brand.slug, SATA_BRAND_SLUG);
  assert.equal(sataSeo.path, `/brendovi/${SATA_BRAND_SLUG}`);

  const products = getCarsystemProductsByBrandSlug(SATA_BRAND_SLUG);
  // Odluka vlasnika 2026-12-15: od SATA programa ostaje samo pištolj koji je na lageru.
  assert.deepEqual(products.map((product) => product.slug), [SATA_PRODUCT_SLUG]);
});

test("SATA reference ne pokazuju na nepostojece proizvode", () => {
  const svi = new Set(getAllCarsystemProducts().map((item) => item.slug));
  for (const product of getCarsystemProductsByBrandSlug(SATA_BRAND_SLUG)) {
    for (const related of product.relatedProductSlugs ?? []) {
      assert.ok(svi.has(related), `${product.slug} → nepostojeci "${related}"`);
    }
  }
});
