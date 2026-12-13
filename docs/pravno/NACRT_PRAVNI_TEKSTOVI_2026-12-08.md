# Pravni tekstovi sajta — izvor (2026-12-08)

> **Status: ODOBRENO 2026-12-08** (vlasnik prihvatio sve predloge iz tabele odluka).
> Objavljeno kao `/politika-privatnosti`, `/uslovi-koriscenja`, `/reklamacije`
> (app/…/page.tsx; veze u futeru, nalogu kupca i korpi). Odluke koje su zamenile
> `[POTVRDITI]` mesta ispod: nema posebnog lica za zaštitu podataka; bez rečenice
> o obradi slika; prenos u SAD na osnovu standardnih ugovornih klauzula; čuvanje
> nalog +1 god., fakture 10 god., bezbednosni zapisi 12 mes., rezervne kopije
> 12 mes.; potvrda zahteva narednog radnog dana; plaćanje avans/odloženo;
> Privredni sud u Sremskoj Mitrovici; reklamacija 8 dana, odgovor 8, rešenje 15,
> povrat ispravne robe uz dogovor u 8 dana o trošku kupca.
>
> **Otvoreno:** rezervne PDF kopije se još ne brišu posle 12 meseci, a politika
> to obećava — potrebno je uključiti brisanje (lib/backup).

---

## 1. Politika privatnosti

### 1.1 Rukovalac podacima

CAR SYSTEM I R-M d.o.o. Inđija, Ive Andrića 3, 22320 Inđija, Srbija
PIB 105988852 · MB 20506610 · registrovano u Agenciji za privredne registre
Kontakt za pitanja o podacima o ličnosti: carsystemirmdoo@gmail.com · 022 558 501
`[POTVRDITI: da li firma ima lice za zaštitu podataka (čl. 56 ZZPL); ako ne, ovaj kontakt]`

### 1.2 Koje podatke obrađujemo i zašto

| Podaci | Kada | Svrha | Osnov (ZZPL čl. 12) |
|---|---|---|---|
| Posetioci javnog sajta: IP adresa i tehnički podaci zahteva | svaka poseta | isporuka strane, bezbednost | legitimni interes |
| Lokacija uređaja | samo ako je posetilac sam odobri u pregledaču | prikaz najbliže prodavnice; **ne šalje se na naš server**, računa se u pregledaču | pristanak (u pregledaču) |
| Kontakt forma | kad je posetilac popuni | forma samo otvara posetiočev program za e-poštu; mi dobijamo ono što on pošalje | pristanak / predugovorni odnos |
| Nalog kupca: ime, e-pošta, firma, PIB, telefon | otvaranje naloga (samo po pozivu) | pristup ceni, porudžbinama, fakturama | ugovor |
| Zahtevi i porudžbine: stavke, napomena, adresa i telefon za isporuku | slanje zahteva | obrada porudžbine, isporuka | ugovor |
| Fakture, uplate, dugovanja | iz poslovnog programa firme | prikaz kupcu u nalogu, naplata | ugovor, zakonska obaveza (računovodstvo) |
| Bezbednost: IP adresa pri prijavi (u šifrovanom obliku, za ograničenje pokušaja), istorija prijava, dvostruka potvrda (MFA) zaposlenih | prijava | zaštita naloga | legitimni interes |
| Saglasnosti (npr. obaveštenja e-poštom) | kad ih kupac uključi/isključi u nalogu | dokaz o pristanku | zakonska obaveza / pristanak |

Ne koristimo analitiku posetilaca, reklamne piksele ni automatsko odlučivanje
(profilisanje) sa pravnim dejstvom. Na sajtu nema veštačke inteligencije koja
obrađuje podatke posetilaca. `[POTVRDITI: deo fotografija proizvoda je ručno
obrađen alatima za uklanjanje pozadine — po želji jedna rečenica o tome.]`

### 1.3 Kome se podaci prosleđuju (obrađivači)

| Primalac | Uloga | Lokacija |
|---|---|---|
| Vercel Inc. | hosting sajta | EU (Frankfurt), firma iz SAD |
| Neon Inc. | baza podataka | EU (AWS Frankfurt), firma iz SAD |
| Google LLC (Gmail, Google Sheets, Google Drive) | slanje mejlova o porudžbinama, tabela dugovanja, rezervna kopija | SAD/EU |
| GitHub Inc. | šifrovane rezervne kopije baze | SAD |
| BEX Express d.o.o. | kurirska isporuka (ime, adresa, telefon primaoca) | Srbija |
| OpenFreeMap | slike mape; vidi IP adresu posetioca koji otvori mapu | EU |

Prenos u SAD se zasniva na `[POTVRDITI: standardne ugovorne klauzule obrađivača /
čl. 65 ZZPL]`. Podatke ne prodajemo i ne delimo radi reklama.

### 1.4 Koliko dugo čuvamo

`[POTVRDITI svaki rok]` — predlog:
- nalog kupca: dok traje poslovna saradnja + 1 godina posle gašenja naloga;
- porudžbine i fakture: 10 godina (Zakon o računovodstvu);
- bezbednosni zapisi i pokušaji prijave: 12 meseci;
- rezervne kopije: `[POTVRDITI — trenutno se PDF kopije ne brišu automatski]`;
- istorija saglasnosti: dok traje nalog + rok zastarelosti.

### 1.5 Vaša prava

Pravo na pristup, ispravku, brisanje, ograničenje obrade, prenosivost i prigovor,
kao i povlačenje pristanka u svakom trenutku (u nalogu: **Saglasnosti**).
Zahtev se šalje na carsystemirmdoo@gmail.com; odgovaramo u roku od 30 dana.
Brisanje ne obuhvata podatke koje smo zakonom dužni da čuvamo (npr. fakture).
Pritužba se može podneti Povereniku za informacije od javnog značaja i zaštitu
podataka o ličnosti (www.poverenik.rs).

### 1.6 Kolačići i lokalno skladište

Koristimo samo neophodne i funkcionalne kolačiće, pa nije potreban pristanak:

| Naziv | Svrha | Trajanje |
|---|---|---|
| sesija prijave (Auth.js) | prijava kupca/zaposlenog | do 30 dana |
| „Zapamti me“ + `cs_kupac` | trajna prijava na ovom uređaju (samo ako je kupac uključi) | 30 dana od poslednjeg korišćenja |
| `cs_portal_sidebar` | da li je bočni meni portala skupljen | 1 godina |
| `cs_portal_period` | izabrani period (od–do) u portalu zaposlenih | 30 dana |
| `carsystem_site_access` | pristup sajtu dok je u pripremi | 7 dana |
| lokalno skladište: tema, sadržaj liste za upit | podešavanja u pregledaču | dok ih korisnik ne obriše |

---

## 2. Uslovi korišćenja i prodaje (B2B)

1. **Kome je namenjeno.** Kupovina preko naloga je namenjena isključivo pravnim
   licima i preduzetnicima koje je firma pozvala. Na ove odnose se ne primenjuju
   pravila Zakona o zaštiti potrošača o odustanku od ugovora zaključenog na daljinu.
2. **Zahtev nije porudžbina.** Zahtev poslat sa sajta postaje obavezujuća
   porudžbina tek kad ga kancelarija potvrdi. `[POTVRDITI: rok potvrde]`
3. **Cene.** Prikazane su cene za prijavljenog kupca, bez PDV-a i sa PDV-om.
   Javna cena ne postoji. Cena važi na dan potvrde porudžbine.
4. **Isporuka.** Prag je ukupan iznos porudžbine posle rabata i sa PDV-om
   (odluka vlasnika 2026-12-08): ispod 10.000 RSD poštarinu plaća primalac, a od
   10.000 RSD i više poštarina se ne naplaćuje. Način isporuke potvrđuje
   kancelarija pre slanja. Robu je moguće preuzeti i lično u magacinu u Inđiji,
   Ive Andrića 3, radnim danima 08:00–16:00, bez troška poštarine.
5. **Plaćanje.** Prema dogovorenom uslovu plaćanja kupca (avans / odloženo).
   `[POTVRDITI]`
6. **Opis proizvoda.** Tehnički podaci potiču iz dokumentacije proizvođača.
   Slike mogu biti ilustrativne.
7. **Odgovornost za nalog.** Kupac čuva podatke za prijavu i odgovara za zahteve
   poslate sa svog naloga.
8. **Merodavno pravo i sud.** Pravo Republike Srbije; nadležan sud u
   `[POTVRDITI: Sremska Mitrovica / Novi Sad]`.

---

## 3. Reklamacije i povrat robe

1. Vidljive nedostatke i manjak robe treba prijaviti pri prijemu, a najkasnije u
   roku od `[POTVRDITI: 8]` dana, na carsystemirmdoo@gmail.com ili 022 558 501.
2. Uz reklamaciju: broj fakture, šifra artikla, opis i fotografija nedostatka.
3. Odgovor na reklamaciju u roku od `[POTVRDITI: 8]` dana; rešenje (zamena,
   odobrenje ili povrat novca) u roku od `[POTVRDITI: 15]` dana.
4. Povrat ispravne robe moguć je samo uz prethodni dogovor, u originalnom
   neotvorenom pakovanju. `[POTVRDITI: rok i da li se naplaćuje troškovi]`
   Tonirane boje i artikli rađeni po porudžbini se ne vraćaju.
5. Za knjiženje i reklamacije važi originalna faktura.

---

## 4. Otvorena pitanja pre objave

- [ ] Rokovi čuvanja (1.4), posebno automatsko brisanje rezervnih PDF kopija.
- [ ] Postupak za zahtev za brisanje/pristup: ko u kancelariji obrađuje, kako se
      beleži (predlog: obrada ručno + deaktivacija naloga u portalu).
- [x] Region baze: Neon, AWS Frankfurt (docs/b2b/40). Otvoreno samo: osnov prenosa u SAD.
- [ ] Rečenica „brendove koje zastupamo“ (`app/katalozi/page.tsx`,
      `components/documents/DocumentLibrary*.tsx`) — potvrditi pravo zastupanja
      ili zameniti sa „brendovi u ponudi“.
- [ ] Odluka MapLibre/OpenFreeMap umesto Leaflet-a (CLAUDE.md) — samo zabeležiti.
- [ ] Pre prvog marketinškog mejla: veza za odjavu vezana za saglasnost
      `email_marketing`.
