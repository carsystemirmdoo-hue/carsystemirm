import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";
import { companyContact } from "@/lib/company-contact";
import { FREE_SHIPPING_THRESHOLD_RSD } from "@/lib/legal/links";
import { pageMetadata } from "@/lib/seo";

const PATH = "/uslovi-koriscenja";
const threshold = new Intl.NumberFormat("sr-Latn-RS").format(FREE_SHIPPING_THRESHOLD_RSD);

export const metadata: Metadata = pageMetadata({
  title: "Uslovi korišćenja i prodaje",
  description:
    "Uslovi korišćenja sajta i prodaje poslovnim kupcima: zahtev i porudžbina, cene, isporuka i poštarina, plaćanje i odgovornost za nalog.",
  path: PATH,
  imageAlt: "Uslovi korišćenja i prodaje",
});

export default function TermsPage() {
  const c = companyContact;

  return (
    <LegalPage
      path={PATH}
      title="Uslovi korišćenja i prodaje"
      lead="Pravila korišćenja sajta i kupovine preko naloga za poslovne kupce."
    >
      <h2 id="prodavac">1. Prodavac</h2>
      <p>
        {c.legalName}, {c.locationLabel}, PIB {c.pib}, MB {c.mb}. Kontakt: <a href={c.emailHref}>{c.email}</a>,{" "}
        <a href={c.phoneHref ?? undefined} style={{ whiteSpace: "nowrap" }}>{c.phone}</a>, {c.workingHours}.
      </p>

      <h2 id="kupci">2. Kome je kupovina namenjena</h2>
      <p>
        Kupovina preko naloga namenjena je isključivo pravnim licima i preduzetnicima koje je firma pozvala. Na ove odnose se ne
        primenjuju pravila Zakona o zaštiti potrošača o odustanku od ugovora zaključenog na daljinu. Fizička lica materijal kupuju
        u <Link href="/prodavnice">partnerskim prodavnicama</Link>.
      </p>

      <h2 id="zahtev">3. Zahtev i porudžbina</h2>
      <p>
        Zahtev poslat sa sajta nije porudžbina, faktura ni rezervacija robe. Kancelarija proverava raspoloživost, cene i isporuku i
        potvrđuje zahtev najkasnije narednog radnog dana. Tek potvrđen zahtev postaje obavezujuća porudžbina.
      </p>

      <h2 id="cene">4. Cene</h2>
      <p>
        Prikazane cene važe za prijavljenog kupca i iskazane su bez PDV-a i sa PDV-om. Javna cena ne postoji. Važi cena na dan
        potvrde porudžbine.
      </p>

      <h2 id="isporuka">5. Isporuka i poštarina</h2>
      <ul>
        <li>
          Kada je ukupan iznos porudžbine posle rabata, sa PDV-om, ispod {threshold} RSD, poštarinu plaća primalac.
        </li>
        <li>Od {threshold} RSD naviše poštarina se ne naplaćuje.</li>
        <li>
          Robu je moguće preuzeti i lično u magacinu u Inđiji, {c.streetAddress}, {c.workingHours}, bez troška poštarine.
        </li>
        <li>Način isporuke potvrđuje kancelarija pre slanja.</li>
      </ul>

      <h2 id="placanje">6. Plaćanje</h2>
      <p>Plaćanje se vrši prema uslovu plaćanja dogovorenom sa kupcem: avansno ili sa odloženim rokom.</p>

      <h2 id="proizvodi">7. Opis proizvoda</h2>
      <p>
        Tehnički podaci potiču iz dokumentacije proizvođača. Slike proizvoda mogu biti ilustrativne. Za primenu uvek važi važeći
        tehnički list proizvođača.
      </p>

      <h2 id="nalog">8. Odgovornost za nalog</h2>
      <p>
        Kupac čuva podatke za prijavu i odgovara za zahteve poslate sa svog naloga. Sumnju na neovlašćen pristup prijavite odmah na{" "}
        <a href={c.emailHref}>{c.email}</a>.
      </p>

      <h2 id="reklamacije">9. Reklamacije</h2>
      <p>
        Postupak je opisan na strani <Link href="/reklamacije">Reklamacije i povrat robe</Link>.
      </p>

      <h2 id="pravo">10. Merodavno pravo i nadležnost</h2>
      <p>
        Primenjuje se pravo Republike Srbije. Za sporove je nadležan Privredni sud u Sremskoj Mitrovici. Obrada podataka o ličnosti
        opisana je u <Link href="/politika-privatnosti">Politici privatnosti</Link>.
      </p>
    </LegalPage>
  );
}
