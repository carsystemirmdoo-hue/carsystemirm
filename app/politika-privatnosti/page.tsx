import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";
import { LegalTable } from "@/components/legal/LegalTable";
import { companyContact } from "@/lib/company-contact";
import { pageMetadata } from "@/lib/seo";

const PATH = "/politika-privatnosti";

export const metadata: Metadata = pageMetadata({
  title: "Politika privatnosti",
  description:
    "Koje podatke o ličnosti obrađuje Carsystem i R-M, zašto, kome ih prosleđujemo, koliko ih čuvamo i kako ostvarujete svoja prava.",
  path: PATH,
  imageAlt: "Politika privatnosti",
});

export default function PrivacyPolicyPage() {
  const c = companyContact;
  const email = (
    <a href={c.emailHref}>
      {c.email}
    </a>
  );

  return (
    <LegalPage
      path={PATH}
      title="Politika privatnosti"
      lead="Šta prikupljamo, zašto i koliko dugo, kome podatke prosleđujemo i kako možete da tražite uvid, ispravku ili brisanje. Tekst je usklađen sa Zakonom o zaštiti podataka o ličnosti."
    >
      <h2 id="rukovalac">1. Rukovalac podacima</h2>
      <address>
        {c.legalName}
        <br />
        {c.locationLabel}
        <br />
        PIB {c.pib} · MB {c.mb} · registrovano u Agenciji za privredne registre
      </address>
      <p>
        Firma nema posebno lice za zaštitu podataka o ličnosti. Za sva pitanja o podacima pišite na {email} ili pozovite{" "}
        <a href={c.phoneHref ?? undefined} style={{ whiteSpace: "nowrap" }}>{c.phone}</a>.
      </p>

      <h2 id="podaci">2. Koje podatke obrađujemo i zašto</h2>
      <LegalTable
        caption="Podaci, svrha i pravni osnov obrade"
        head={["Podaci", "Kada", "Svrha", "Pravni osnov"]}
        rows={[
          ["IP adresa i tehnički podaci zahteva", "Pri svakoj poseti sajtu", "Isporuka stranice i bezbednost", "Legitimni interes"],
          [
            "Lokacija uređaja",
            "Samo ako je sami odobrite u pregledaču",
            "Prikaz najbliže prodavnice. Računa se u Vašem pregledaču i ne šalje se na naš server.",
            "Pristanak",
          ],
          [
            "Podaci iz kontakt forme",
            "Kada popunite formu",
            "Forma samo otvara Vaš program za e-poštu; mi dobijamo poruku koju sami pošaljete.",
            "Pristanak, predugovorni odnos",
          ],
          [
            "Nalog kupca: ime, e-pošta, firma, PIB, telefon",
            "Otvaranje naloga (samo po pozivu firme)",
            "Pristup cenama, porudžbinama i fakturama",
            "Ugovor",
          ],
          [
            "Zahtevi i porudžbine: stavke, napomena, adresa i telefon za isporuku",
            "Slanje zahteva",
            "Obrada porudžbine i isporuka",
            "Ugovor",
          ],
          ["Fakture, uplate i dugovanja", "Iz poslovnog programa firme", "Prikaz u nalogu kupca i naplata", "Ugovor, zakonska obaveza"],
          [
            "Bezbednosni zapisi: IP adresa pri prijavi (u zaštićenom obliku), istorija prijava, dvostruka potvrda zaposlenih",
            "Pri prijavi",
            "Zaštita naloga od neovlašćenog pristupa",
            "Legitimni interes",
          ],
          ["Saglasnosti (npr. obaveštenja e-poštom)", "Kada ih uključite ili isključite u nalogu", "Dokaz o pristanku", "Zakonska obaveza, pristanak"],
        ]}
      />
      <p>
        Ne koristimo analitiku posetilaca, reklamne piksele ni automatsko odlučivanje (profilisanje). Na sajtu nema veštačke
        inteligencije koja obrađuje podatke posetilaca.
      </p>

      <h2 id="primaoci">3. Kome se podaci prosleđuju</h2>
      <p>Podatke ne prodajemo i ne delimo radi reklama. Pristup imaju samo pružaoci usluga koji za nas obrađuju podatke:</p>
      <LegalTable
        caption="Obrađivači podataka"
        head={["Primalac", "Uloga", "Lokacija"]}
        rows={[
          ["Vercel Inc.", "Hosting sajta", "EU (Frankfurt), firma iz SAD"],
          ["Neon Inc.", "Baza podataka", "EU (Frankfurt), firma iz SAD"],
          ["Google LLC (Gmail, Google Sheets, Google Drive)", "Mejlovi o porudžbinama, tabela dugovanja, rezervna kopija", "SAD i EU"],
          ["GitHub Inc.", "Šifrovane rezervne kopije baze", "SAD"],
          ["BEX Express d.o.o.", "Kurirska isporuka (ime, adresa i telefon primaoca)", "Srbija"],
          ["OpenFreeMap", "Slike mape; vidi IP adresu posetioca koji otvori mapu", "EU"],
        ]}
      />
      <p>
        Prenos podataka u SAD zasniva se na standardnim ugovornim klauzulama koje ovi pružaoci usluga primenjuju (član 65
        Zakona o zaštiti podataka o ličnosti).
      </p>

      <h2 id="cuvanje">4. Koliko dugo čuvamo podatke</h2>
      <ul>
        <li>Nalog kupca: dok traje poslovna saradnja i još godinu dana posle gašenja naloga.</li>
        <li>Porudžbine i fakture: 10 godina, kako propisuje Zakon o računovodstvu.</li>
        <li>Bezbednosni zapisi i pokušaji prijave: 12 meseci.</li>
        <li>Rezervne kopije: 12 meseci.</li>
        <li>Istorija saglasnosti: dok traje nalog i još onoliko koliko traje rok zastarelosti.</li>
      </ul>

      <h2 id="prava">5. Vaša prava</h2>
      <p>
        Imate pravo na uvid, ispravku, brisanje, ograničenje obrade, prenosivost podataka i prigovor, kao i da pristanak povučete u
        svakom trenutku. Kupci saglasnosti menjaju u nalogu, na strani <Link href="/kupac/saglasnosti">Saglasnosti</Link>.
      </p>
      <p>
        Zahtev pošaljite na {email}. Odgovaramo u roku od 30 dana. Brisanje ne obuhvata podatke koje smo zakonom dužni da čuvamo,
        na primer fakture.
      </p>
      <p>
        Pritužbu možete podneti Povereniku za informacije od javnog značaja i zaštitu podataka o ličnosti,{" "}
        <a href="https://www.poverenik.rs" rel="noreferrer" target="_blank">
          www.poverenik.rs
        </a>
        .
      </p>

      <h2 id="kolacici">6. Kolačići i lokalno skladište</h2>
      <p>
        Koristimo samo neophodne i funkcionalne kolačiće. Analitičkih i reklamnih kolačića nema, pa za njih ne tražimo pristanak.
      </p>
      <LegalTable
        caption="Kolačići i lokalno skladište"
        head={["Naziv", "Svrha", "Trajanje"]}
        rows={[
          ["Sesija prijave", "Prijava kupca ili zaposlenog", "Do 30 dana"],
          ["„Zapamti me“ i cs_kupac", "Trajna prijava na ovom uređaju, samo ako je uključite", "30 dana od poslednjeg korišćenja"],
          ["cs_portal_sidebar", "Da li je bočni meni portala skupljen", "1 godina"],
          ["cs_portal_period", "Izabrani period u portalu zaposlenih", "30 dana"],
          ["cs_zaposleni", "Oznaka da je zaposleni prijavljen, bez ličnih podataka", "8 sati"],
          ["carsystem_site_access", "Pristup sajtu dok je u pripremi", "7 dana"],
          ["Lokalno skladište pregledača", "Izabrana tema i lista za upit", "Dok ih sami ne obrišete"],
          ["Lokalno skladište pregledača", "Poslednje izabrano mesto u pretrazi prodavnica", "Dok ga sami ne obrišete"],
          ["Skladište sesije pregledača", "Nacrt zahteva za porudžbinu (napomena, adresa, telefon) dok ga ne pošaljete", "Dok ne zatvorite karticu"],
        ]}
      />
    </LegalPage>
  );
}
