import Link from "next/link";
import { Footer } from "@/components/layout/Footer";
import type { CarsystemBrand, CarsystemProduct } from "@/lib/carsystem-data";
import { sataHeroReadouts } from "@/lib/sata-brand-data";
import styles from "./SataBrandPage.styles";

type Props = {
  brand: CarsystemBrand;
  products: CarsystemProduct[];
};

/**
 * SATA brend stranica: samo ono što je u ponudi (odluka vlasnika 2026-12-15, vidi
 * `lib/sata-brand-data.ts`). Spisak se čita iz kataloga, ne prepisuje se ovde.
 */
export function SataBrandPage({ brand, products }: Props) {
  return (
    <main className={styles.page} data-brand-page="sata">
      <nav aria-label="Putanja" className={styles.breadcrumb}>
        <ol>
          <li>
            <Link href="/">Početna</Link>
          </li>
          <li aria-hidden="true" className={styles.breadcrumbSeparator}>
            /
          </li>
          <li>
            <Link href="/brendovi">Brendovi</Link>
          </li>
          <li aria-hidden="true" className={styles.breadcrumbSeparator}>
            /
          </li>
          <li aria-current="page">SATA</li>
        </ol>
      </nav>

      <section aria-labelledby="sata-hero-title" className={styles.hero}>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>Pištolj za lakiranje</p>
            <h1 className={styles.heroTitle} id="sata-hero-title">
              SATA
            </h1>
            <p className={styles.heroLead}>
              SATAjet X 5500 RP iz Carsystem serije „30 Years Ltd.“, sa diznom 1,2 ili 1,3.
            </p>

            <div className={styles.heroActions}>
              <Link className={`${styles.ctaPrimary} cs-cta`} data-cta-on="dark" href="#ponuda">
                Pogledajte pištolj
                <span aria-hidden="true">→</span>
              </Link>
              <Link className={`${styles.ctaSecondary} cs-cta`} data-cta-on="dark" href={brand.routes.contact}>
                Pošaljite upit
              </Link>
            </div>
          </div>

          <div className={styles.heroVisual}>
            <dl className={styles.readouts}>
              {sataHeroReadouts.map((readout) => (
                <div className={styles.readout} key={readout.label}>
                  <dt className={styles.readoutLabel}>{readout.label}</dt>
                  <dd className={styles.readoutValue}>{readout.value}</dd>
                </div>
              ))}
            </dl>
            <p className={styles.readoutFoot}>
              Vrednosti iz uputstva proizvođača za SATAjet X 5500 u RP izvedbi.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="sata-ponuda-title" className={styles.localSection} id="ponuda">
        <header className={styles.sectionHead}>
          <p className={styles.eyebrow}>U ponudi</p>
          <h2 className={styles.sectionTitle} id="sata-ponuda-title">
            SATA u našoj ponudi
          </h2>
        </header>

        {products.map((product) => (
          <article className={styles.localCta} key={product.slug}>
            <div>
              <h3 className={styles.localCtaTitle}>{product.name}</h3>
              <p className={styles.localCtaBody}>{product.shortDescription}</p>
              <dl className={styles.techSpecs}>
                {product.packages.map((item) => (
                  <div className={styles.techSpecRow} key={item.label}>
                    <dt>{item.label}</dt>
                    <dd>{item.detail}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className={styles.localCtaActions}>
              <Link
                className={`${styles.ctaPrimary} cs-cta`}
                data-cta-on="theme"
                href={`/proizvodi/${product.slug}`}
              >
                Otvorite proizvod
                <span aria-hidden="true">→</span>
              </Link>
              <Link className={`${styles.ctaSecondary} cs-cta`} data-cta-on="theme" href="/prodavnice">
                Pronađite najbližu prodavnicu
              </Link>
            </div>
          </article>
        ))}
      </section>

      <Footer />
    </main>
  );
}
