import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";
import { companyContact } from "@/lib/company-contact";
import { pageMetadata } from "@/lib/seo";

const PATH = "/reklamacije";

export const metadata: Metadata = pageMetadata({
  title: "Reklamacije i povrat robe",
  description: "Kako prijaviti nedostatak ili manjak robe, u kom roku odgovaramo i kada je moguć povrat ispravne robe.",
  path: PATH,
  imageAlt: "Reklamacije i povrat robe",
});

export default function ComplaintsPage() {
  const c = companyContact;

  return (
    <LegalPage
      path={PATH}
      title="Reklamacije i povrat robe"
      lead="Postupak za poslovne kupce: kako prijaviti nedostatak, rokovi i povrat ispravne robe."
    >
      <h2 id="prijava">1. Prijava reklamacije</h2>
      <p>
        Vidljive nedostatke i manjak robe prijavite pri prijemu, a najkasnije u roku od 8 dana od prijema, na{" "}
        <a href={c.emailHref}>{c.email}</a> ili <a href={c.phoneHref ?? undefined} style={{ whiteSpace: "nowrap" }}>{c.phone}</a>.
      </p>
      <p>Uz reklamaciju pošaljite:</p>
      <ul>
        <li>broj fakture,</li>
        <li>šifru artikla,</li>
        <li>opis nedostatka i fotografiju.</li>
      </ul>

      <h2 id="rokovi">2. Rokovi</h2>
      <ul>
        <li>Na reklamaciju odgovaramo u roku od 8 dana od prijema.</li>
        <li>Reklamaciju rešavamo zamenom robe, odobrenjem ili povraćajem novca u roku od 15 dana.</li>
      </ul>

      <h2 id="povrat">3. Povrat ispravne robe</h2>
      <ul>
        <li>Povrat ispravne robe moguć je samo uz prethodni dogovor, u roku od 8 dana od prijema.</li>
        <li>Roba se vraća u originalnom, neotvorenom pakovanju. Trošak povrata snosi kupac.</li>
        <li>Tonirane boje i artikli rađeni po porudžbini se ne vraćaju.</li>
      </ul>

      <h2 id="faktura">4. Faktura</h2>
      <p>
        Za knjiženje i reklamacije važi originalna faktura. Ostali uslovi prodaje su na strani{" "}
        <Link href="/uslovi-koriscenja">Uslovi korišćenja i prodaje</Link>.
      </p>
    </LegalPage>
  );
}
