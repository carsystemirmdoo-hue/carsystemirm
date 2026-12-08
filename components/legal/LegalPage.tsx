import type { ReactNode } from "react";
import Link from "next/link";
import { Footer } from "@/components/layout/Footer";
import { SeoBreadcrumbs } from "@/components/seo/SeoBreadcrumbs";
import styles from "@/components/sistemi/Sistemi.styles";
import legal from "./Legal.module.css";
import { breadcrumbJsonLd, jsonLd } from "@/lib/seo";
import { LEGAL_LINKS, LEGAL_UPDATED } from "@/lib/legal/links";

/**
 * Zajednički okvir pravnih stranica (2026-12-08): politika privatnosti, uslovi
 * korišćenja i prodaje, reklamacije. Tekst odobrio vlasnik 2026-12-08
 * (docs/pravno/NACRT_PRAVNI_TEKSTOVI_2026-12-08.md). Vizuelno prati stranice
 * „Sistemi i programi“ — isti tokeni, bez sopstvenih boja.
 */
export function LegalPage({
  path,
  title,
  lead,
  children,
}: {
  path: string;
  title: string;
  lead: ReactNode;
  children: ReactNode;
}) {
  const crumbs = [
    { name: "Početna", path: "/" },
    { name: title, path },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbJsonLd(crumbs))} />
      <div className={styles.pageShell}>
        <main className={styles.main}>
          <SeoBreadcrumbs items={crumbs} />

          <header className={styles.hero}>
            <p className={styles.kicker}>Pravne informacije</p>
            <h1 className={styles.title}>{title}</h1>
            <p className={styles.lead}>{lead}</p>
            <p className={legal.updated}>Poslednja izmena: {LEGAL_UPDATED}</p>
          </header>

          <nav aria-label="Pravne informacije" className={legal.siblings}>
            <ul>
              {LEGAL_LINKS.map((link) => (
                <li key={link.href}>
                  {link.href === path ? (
                    <span aria-current="page">{link.label}</span>
                  ) : (
                    <Link href={link.href}>{link.label}</Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <article className={legal.prose}>{children}</article>
        </main>
        <Footer />
      </div>
    </>
  );
}
