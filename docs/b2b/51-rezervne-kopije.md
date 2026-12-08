# 51 — Rezervne kopije: baza i izvorni PDF-ovi

**Stanje (9. 10. 2026): dnevna kopija baze radi** (privatni repo firme, GitHub Actions; prvi
potpun prolaz, preuzimanje i dešifrovanje provereni). Kopija van GitHub-a i PDF kopija rade sa
kancelarijskog računara posle konektora 0.3.12 i migracije 0037. Ovaj dokument ne sadrži adrese,
lozinke ni ključeve.

Kancelarijski računar čuva kopije baze **lokalno**, uz ograničeno čuvanje (KANC-01: 7 dnevnih, 4 nedeljne,
3 mesečne) i rok od najviše 12 meseci za sve kopije (vidi „Rok čuvanja“). `offsite_stored` znači „sačuvano na firminom računaru (van GitHub-a)“ — **ne** kopija u oblaku:
Google Drive se otprema ručno i portal ga ne prati. PDF kopija je opciona i trenutno isključena (dokumenti su
u BizniSoftu; nezavisna kopija BizniSoft baze još nije potvrđena).

## Tri odvojene tvrdnje (portal → Sinhronizacija; upozorenje na Početnoj)

| Zapis (`backup_runs.kind`) | Šta dokazuje | Upozorenje |
|---|---|---|
| `db_verified` | kopija iz jednog snimka vraćena u praznu bazu; manifest se poklopio | posle 42 radna sata (vikend se ne računa) |
| `offsite_stored` | šifrovana kopija preuzeta, otisak proveren, sačuvana VAN GitHub-a | posle 36 h |
| `pdf_backup` | dnevna inkrementalna šifrovana kopija izvornih PDF-ova | posle 36 h |

Proverena kopija nije isto što i kopija van GitHub-a — prikaz to izričito kaže.

## Rok čuvanja: 12 meseci (od 8. 12. 2026)

Politika privatnosti (`app/politika-privatnosti/page.tsx`, odeljak 4) obećava: **rezervne kopije se čuvaju
12 meseci**. Granica je isti trenutak 12 kalendarskih meseci ranije (`retentionCutoff` u
`lib/backup/retention.mjs`; 31. u mesecu → poslednji dan kraćeg meseca). Rok se ne podešava.

| Gde | Šta se briše | Ko briše |
|---|---|---|
| GitHub artefakt (privatni repo) | sve posle 7 dana | GitHub (`retention-days: 7`) |
| Kopije baze na firminom računaru | svaka kopija starija od 12 meseci — **bez izuzetka**, ni mesečna ni najnovija ne ostaju posle roka; unutar roka važe dnevna/nedeljna/mesečna pravila | `offsite-pull.mjs` posle svakog preuzimanja |
| PDF objekti | objekat koji 12 meseci **nije trenutna verzija nijednog postojećeg originala** (rok teče od zamene novom verzijom, `replacedAt`, ili od brisanja originala, `missingSince`) | `pdf-backup.mjs run` na kraju svakog prolaza |
| Šifrovani snimci PDF indeksa (`index/*.json.age`) | stariji od 12 meseci, osim najnovijeg | isto |
| Google Drive (ručno otpremanje) | fascikle kopija starije od 12 meseci | **ručno** — portal Drive ne vidi; proveriti jednom mesečno |

PDF objekat koji je trenutni sadržaj postojećeg originala je živa kopija tog originala i ostaje dok original
postoji, ma koliko star bio. Za stari indeks bez `replacedAt` vreme zamene je `storedAt` sledeće verzije; kada
ni to ne postoji, objekat se ne briše automatski (ne može se dokazati da je istekao).

Suvi prolaz (ništa ne briše, ne menja stanje, bez mreže):

- kopije baze: `node scripts/backup/offsite-pull.mjs --samo-ciscenje --suvi-prolaz --dest <fascikla>`;
- PDF: `node scripts/backup/pdf-backup.mjs ciscenje --suvi-prolaz --dest <skladište> --state <stanje.json>`;
- na KANC-01 oba odjednom: `.\windows\kopije.ps1 -Akcija SuviProlaz`.

Izveštaj suvog prolaza PDF-a nosi samo brojeve (putanje mogu sadržati nazive kupaca). Brisanje počinje tek kada
se na računar instalira paket kopija sa ovom izmenom.

## Kopija baze (`scripts/backup/db-backup.mjs`)

1. `dump` — transakcija REPEATABLE READ, `pg_export_snapshot()`, manifest u istom
   snimku, `pg_dump --snapshot` (custom format, sa dozvolama, bez vlasnika).
   Manifest: svaka tabela obe šeme (`public`, `drizzle`) sa brojem redova i md5
   sadržaja, migracije (broj + poslednji heš), sekvence, dozvole uloga iz kataloga
   (`relacl`, nezavisno od uloge koja čita), zbirovi prodaje po godini.
2. `verify` — nova prazna baza, uloge iz dozvola (NOLOGIN), `pg_restore`, isti
   manifest nad vraćenom bazom, poređenje; sekvenca >= max kolone. Neuspeh = izlaz 1.
3. `encrypt` — `age` javnim ključem; otvoren fajl se briše; `.sha256` uz šifrovan.
4. `status` / `record` — javni sažetak bez poslovnih iznosa u `backup_runs`.

Uloge (`db/provisioning/backup-roles.sql`): čitalac (`pg_read_all_data`, bez upisa) i
status (samo INSERT nad `backup_runs`). Aplikacija `backup_runs` samo čita (0036).

## Mesečna ručna proba (`scripts/backup/restore-drill.sh`)

Dešifrovanje privatnim ključem → provera otiska → vraćanje + manifest → aplikacija
kao `carsystem_app` nad vraćenom bazom: prijava sa MFA i „Neto promet“ jednak
manifestu (`scripts/backup/app-check.mjs`) → brisanje vraćene baze.

## PDF-ovi (`scripts/backup/pdf-backup.mjs`)

Skladište adresirano sadržajem (`objects/ab/<sha256>.pdf.age`): nov i promenjen
fajl → nov objekat, stara verzija ostaje; obrisan original → `missingSince` u
indeksu, objekat ostaje — do isteka roka od 12 meseci (vidi „Rok čuvanja“). Objekti
se brišu pre upisa novog stanja, pa prekinut prolaz sledeći put završi isto brisanje.
Indeks u skladištu je šifrovan; stanje sa putanjama ostaje na računaru gde su PDF-ovi.

## Van GitHub-a (`scripts/backup/offsite-pull.mjs`)

Poslednji artefakt → provera SHA-256 → `<dest>/<vreme>/` → politika čuvanja
(rok 12 meseci; unutar roka 14 dnevnih, 8 nedeljnih, 12 mesečnih — KANC-01 7/4/3;
`--mesecnih` najviše 12; `lib/backup/retention.mjs`) → izveštaj (`--izvestaj`).
Privatni ključ nije potreban na tom računaru, a ni lozinka baze.

## Potpisana potvrda sa računara (0037, konektor 0.3.12)

Računar ne upisuje u bazu. Izveštaj kopije (samo brojevi, otisci i vreme; bela lista u
`lib/backup/deviceReport.mjs`) potpisuje konektor ključem uređaja (`prijavi-kopiju`) i šalje na
`/api/sync/backup` (isti Ed25519 kanal kao fakture). Aplikacija nema INSERT nad `backup_runs`;
upis ide samo kroz `record_device_backup` (SECURITY DEFINER, EXECUTE samo za `carsystem_app`):

- `offsite_stored` samo ako postoji USPEŠAN `db_verified` istog GitHub prolaza sa ISTIM otiskom
  šifrovane kopije (inače 409 `backup_unknown`); ponovljena potvrda istog prolaza ne pravi nov red;
- `pdf_backup` samo nenegativni brojevi;
- `db_verified` nikad.

## Tokovi (privatni repo, ne ovaj)

`Kopija baze` (utorak–subota 01:17 UTC, tj. za rad od ponedeljka do petka; od
2026-11-30, jer je dnevni izvoz trošio mesečnu kvotu prenosa Neon Free plana) i
`Nadzor kopije` (pada ako je poslednja uspešna starija od 30 h, a od 80 h kada je
poslednja bila subotnja). Fiksirane verzije: akcije po punom SHA, `postgres:17.11-bookworm`
po digestu, `age` v1.3.2 po SHA-256. Dozvole: globalno nijedna; posao kopije
`contents: read`; nadzor `actions: read`. Artefakt 7 dana, samo `.age`, status, otisci.

## Šta portal prikazuje

Vrsta kopije se prikazuje kao stvarna samo uz zapis **dokazivog porekla**: `db_verified` iz GitHub
prolaza (`github_run_id`, nije uređaj), `offsite_stored`/`pdf_backup` iz potpisane potvrde uređaja
(`recorded_by = uredjaj:<oznaka>`). Ručni ili probni upis nema to poreklo i ne računa se.

- nijedna vrsta nema takav zapis → **„Backup nije podešen“**;
- proverena kopija baze postoji, a druga lokacija ili PDF kopija ne → zelena „Kopija baze proverena“ i
  odvojeno **„Zaštita i čuvanje kopija nisu potpuno podešeni“** sa spiskom onoga što fali (portal NE
  kaže da kopija nema);
- `BACKUP_AUTOMATION` (npr. `db_verified,offsite_stored,pdf_backup`), ako je zadat, važi tačno — i za
  izričito isključenje; `BACKUP_SOURCE_LABEL` (oznaka `produkcija`) sužava kopiju baze na tu oznaku.

## Šta sme nešifrovano u GitHub artefaktu

Samo `.age` fajlovi, otisci (`.sha256`) i javni status koji prolazi belu listu
(`lib/backup/publicStatus.mjs`): vreme, broj tabela/redova/sekvenci/migracija, veličine, otisci i ime
šifrovanog fajla oblika `carsystem-<oznaka>-<vreme>.(dump|manifest.json).age`. Pun manifest (tabele,
zbirovi prodaje) je samo u `.manifest.json.age`. `db-backup.mjs check-artifact` zaustavlja posao pre
otpremanja ako fascikla sadrži bilo šta drugo.

## Prekid usred posla

SIGINT/SIGTERM/SIGHUP (`lib/backup/abort.mjs`): zaustavljaju se `pg_dump`/`pg_restore`/`age`, briše se
nepotpuna kopija (`.dump.part`), probna baza (`DROP … WITH (FORCE)`), dešifrovan privremeni fajl,
otvoren PDF indeks i nepotpuni objekti; ostaci prethodnog prekida se brišu pri sledećem pokretanju.
Proveru izvodi `scripts/backup/interrupt.test.mjs` (lokalne baze: `BACKUP_TEST_SOURCE_URL`,
`BACKUP_TEST_ADMIN_URL`).

## Windows paket (`scripts/backup/windows/`)

`napravi-paket.mjs` pravi ZIP sa skriptama za preuzimanje i PDF kopiju i omotačima `podesi-kopije.ps1` /
`kopije.ps1` / `zakazi-kopije.ps1` (DPAPI samo za GitHub token, `age.exe` po SHA-256 zvaničnog izdanja,
potvrda kroz konektor). Paket ne sadrži ključeve, tajne ni drajver baze; zakazani zadatak pravi samo
`zakazi-kopije.ps1` (schtasks, tekući nalog, bez povišenih prava). Uputstvo `UPUTSTVO-KOPIJE.md`.
