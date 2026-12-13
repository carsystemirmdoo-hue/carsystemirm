import assert from "node:assert/strict";
import test from "node:test";
import { compareManifests, publicSummary, tableChecksumSql } from "./manifest.mjs";
import { applyScan, emptyIndex, objectPath, planPdfRetention, planScan } from "./pdfIndex.mjs";
import { makeLogger, redact } from "./redact.mjs";
import { planRetention, retentionCutoff } from "./retention.mjs";
import { classifyBackup } from "./status.mjs";

const manifest = (over = {}) => ({
  version: 1,
  createdAt: "2026-10-07T20:00:00.000Z",
  serverVersion: "17.6",
  migrations: { count: 36, lastHash: "abc" },
  tables: [
    { schema: "public", name: "invoices", rows: 10, md5: "m1" },
    { schema: "drizzle", name: "__drizzle_migrations", rows: 36, md5: "m2" },
  ],
  sequences: [{ schema: "public", name: "audit_log_id_seq", lastValue: "5" }],
  grants: [{ grantee: "carsystem_app", schema: "public", name: "invoices", privileges: "DELETE,INSERT,SELECT,UPDATE" }],
  sales: [{ year: 2026, invoices: 3, lines: 9, net: "100.00" }],
  totals: { tables: 2, rows: 46, invoices: 3, lines: 9, net: 100 },
  ...over,
});

test("isti manifest: nema razlika; vrednost sekvence se ne poredi (nije transakciona)", () => {
  const b = manifest({ sequences: [{ schema: "public", name: "audit_log_id_seq", lastValue: "9" }], createdAt: "drugo" });
  assert.deepEqual(compareManifests(manifest(), b), []);
});

test("razlika u redovima, sadržaju, migracijama, dozvolama i zbirovima se prijavljuje", () => {
  const b = manifest({
    tables: [{ schema: "public", name: "invoices", rows: 9, md5: "m1" }, { schema: "drizzle", name: "__drizzle_migrations", rows: 36, md5: "x" }],
    migrations: { count: 35, lastHash: "abc" },
    grants: [],
    sales: [{ year: 2026, invoices: 3, lines: 9, net: "99.00" }],
    sequences: [],
  });
  const d = compareManifests(manifest(), b);
  assert.ok(d.some((x) => x.includes("public.invoices: redova 10 → 9")));
  assert.ok(d.some((x) => x.includes("drizzle.__drizzle_migrations: sadržaj")));
  assert.ok(d.some((x) => x.startsWith("migracije")));
  assert.ok(d.some((x) => x.includes("dozvole")));
  assert.ok(d.some((x) => x.includes("zbirovi prodaje")));
  assert.ok(d.some((x) => x.includes("sekvenca public.audit_log_id_seq nedostaje")));
});

test("javni sažetak ne nosi poslovne iznose", () => {
  const s = JSON.stringify(publicSummary(manifest()));
  assert.ok(!s.includes("100.00") && !s.includes("net") && !s.includes("sales"));
  assert.match(s, /"tables":2/);
});

test("ime tabele u upitu za kontrolni zbir je citirano", () => {
  assert.match(tableChecksumSql("public", 'a"b'), /"public"\."a""b"/);
});

test("politika čuvanja: 14 dnevnih, 8 nedeljnih, 12 mesečnih; najnovija uvek ostaje", () => {
  const backups = [];
  for (let i = 0; i < 400; i += 1) {
    const d = new Date(Date.UTC(2026, 9, 7) - i * 86400000);
    backups.push({ id: `k${i}`, createdAt: d.toISOString() });
  }
  const r = planRetention(backups, undefined, "2026-10-07T12:00:00Z");
  assert.ok(r.keep.includes("k0"));
  for (let i = 0; i < 14; i += 1) assert.ok(r.keep.includes(`k${i}`), `dnevna k${i}`);
  assert.ok(r.keep.length <= 14 + 8 + 12);
  assert.ok(r.keep.length >= 25);
  assert.equal(r.keep.length + r.remove.length, 400);
  assert.ok(r.remove.includes("k399"));
  // Dve kopije istog dana: zadržava se novija.
  const same = planRetention([{ id: "a", createdAt: "2026-10-07T01:00:00Z" }, { id: "b", createdAt: "2026-10-07T18:00:00Z" }], undefined, "2026-10-08T00:00:00Z");
  assert.deepEqual(same.keep, ["b"]);
  assert.deepEqual(same.remove, ["a"]);
});

test("PDF: nov, promenjen i obrisan fajl; brisanje originala ne briše objekat", () => {
  const sha = (c) => c.repeat(64);
  let idx = emptyIndex();
  let p = planScan(idx, [{ path: "2026/a.pdf", size: 10, mtimeMs: 1 }, { path: "2026/b.pdf", size: 20, mtimeMs: 1 }]);
  assert.equal(p.toHash.length, 2);
  let r = applyScan(idx, p.toHash.map((f, i) => ({ ...f, sha256: sha(i ? "b" : "a") })), p.missing, "2026-10-07T10:00:00Z");
  assert.deepEqual(r.newObjects, [sha("a"), sha("b")]);
  idx = r.index;
  for (const s of r.newObjects) idx.objects[s] = { storedAt: "x" };

  // Drugi dan: a nepromenjen (ne hešira se), b promenjen, c nov.
  p = planScan(idx, [{ path: "2026/a.pdf", size: 10, mtimeMs: 1 }, { path: "2026/b.pdf", size: 21, mtimeMs: 2 }, { path: "2026/c.pdf", size: 5, mtimeMs: 2 }]);
  assert.deepEqual(p.toHash.map((f) => f.path), ["2026/b.pdf", "2026/c.pdf"]);
  r = applyScan(idx, [{ ...p.toHash[0], sha256: sha("d") }, { ...p.toHash[1], sha256: sha("e") }], p.missing, "2026-10-08T10:00:00Z");
  assert.deepEqual(r.changed, ["2026/b.pdf"]);
  assert.deepEqual(r.added, ["2026/c.pdf"]);
  assert.deepEqual(r.index.files["2026/b.pdf"].versions, [sha("b"), sha("d")]);
  idx = r.index;
  for (const s of r.newObjects) idx.objects[s] = { storedAt: "y" };

  // Treći dan: a obrisan u izvoru.
  p = planScan(idx, [{ path: "2026/b.pdf", size: 21, mtimeMs: 2 }, { path: "2026/c.pdf", size: 5, mtimeMs: 2 }]);
  assert.deepEqual(p.missing, ["2026/a.pdf"]);
  r = applyScan(idx, [], p.missing, "2026-10-09T10:00:00Z");
  assert.equal(r.index.files["2026/a.pdf"].missingSince, "2026-10-09T10:00:00Z");
  assert.ok(r.index.objects[sha("a")], "objekat obrisanog originala ostaje");
  assert.ok(r.index.objects[sha("b")], "prethodna verzija promenjenog fajla ostaje");
  // Isti sadržaj na dva mesta = jedan objekat.
  const dup = applyScan(emptyIndex(), [{ path: "x.pdf", size: 1, mtimeMs: 1, sha256: sha("f") }, { path: "y.pdf", size: 1, mtimeMs: 1, sha256: sha("f") }], [], "t");
  assert.deepEqual(dup.newObjects, [sha("f")]);
  assert.equal(objectPath(sha("a")), `objects/aa/${sha("a")}.pdf.age`);
  assert.throws(() => objectPath("../x"));
});

test("stanje kopija: tri odvojene tvrdnje i pragovi", () => {
  const now = new Date("2026-10-08T12:00:00Z");
  const at = (h) => new Date(now.getTime() - h * 3600000).toISOString();
  assert.equal(classifyBackup("db_verified", null, null, now).state, "nikad");
  assert.equal(classifyBackup("db_verified", { finishedAt: at(10), ok: true }, { finishedAt: at(10), ok: true }, now).tone, "success");
  assert.equal(classifyBackup("db_verified", { finishedAt: at(43), ok: true }, null, now).state, "kasni");
  assert.equal(classifyBackup("db_verified", { finishedAt: at(67), ok: true }, null, now).tone, "danger");
  assert.equal(classifyBackup("offsite_stored", { finishedAt: at(33), ok: true }, null, now).tone, "success");
  const f = classifyBackup("db_verified", { finishedAt: at(10), ok: true }, { finishedAt: at(2), ok: false, detail: "manifest se razlikuje" }, now);
  assert.equal(f.state, "poslednji_neuspeo");
  assert.match(f.message, /manifest se razlikuje/);
});

test("logovi ne nose tajne", () => {
  const url = "postgres://vlasnik:SuperTajna123@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require";
  const out = [];
  const log = makeLogger((l) => out.push(l), () => ["DodatnaTajna99"]);
  log("greška:", url, "AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ", "ghp_abcdefghijklmnop1234", "x DodatnaTajna99 y", "password=abc123");
  const s = out.join("\n");
  for (const secret of ["SuperTajna123", "AGE-SECRET-KEY-1Q", "ghp_abcdefghijklmnop1234", "DodatnaTajna99", "abc123"]) assert.ok(!s.includes(secret), secret);
  assert.match(redact(url), /postgres:\/\/\*\*\*@ep-x/);
});

test("dok automatika nije uključena: „nije podešen“, nikad zeleno, zapisi se zanemaruju", async () => {
  const { classifyBackup: c, enabledBackupKinds } = await import("./status.mjs");
  assert.deepEqual(enabledBackupKinds({}), []);
  assert.deepEqual(enabledBackupKinds({ BACKUP_AUTOMATION: "db_verified, nepoznato ,pdf_backup" }), ["db_verified", "pdf_backup"]);
  const now = new Date("2026-10-08T12:00:00Z");
  const r = c("db_verified", { finishedAt: "2026-10-08T11:00:00Z", ok: true }, null, now, { enabled: false });
  assert.equal(r.state, "nije_podesen");
  assert.notEqual(r.tone, "success");
  assert.match(r.message, /Nije podešeno/);
});

test("aktivne vrste: BACKUP_AUTOMATION ako je zadat, inače samo zapisi dokazivog porekla", async () => {
  const { activeBackupKinds } = await import("./status.mjs");
  const ev = { db_verified: true, offsite_stored: false, pdf_backup: true };
  assert.deepEqual(activeBackupKinds({}, ev), ["db_verified", "pdf_backup"]);
  assert.deepEqual(activeBackupKinds({ BACKUP_AUTOMATION: "  " }, ev), ["db_verified", "pdf_backup"]);
  assert.deepEqual(activeBackupKinds({}, {}), []);
  // Zadat spisak važi tačno — i za isključenje.
  assert.deepEqual(activeBackupKinds({ BACKUP_AUTOMATION: "offsite_stored" }, ev), ["offsite_stored"]);
});

test("izveštaj uređaja o kopiji: bela lista polja, bez putanja i imena", async () => {
  const { checkDeviceBackupReport, parseDeviceBackupReport } = await import("./deviceReport.mjs");
  const sha = "b".repeat(64);
  const off = { vrsta: "offsite_stored", githubRunId: "37900905867", sifrovanSha256: sha, bajtova: 13961448, kopijaOd: "2026-10-09T07:46:54.083Z", cuvaSe: 1 };
  const pdf = { vrsta: "pdf_backup", pocetak: "2026-10-09T08:00:00Z", novih: 3, promenjenih: 0, nestalih: 0, ukupnoObjekata: 94 };
  assert.equal(checkDeviceBackupReport(off).ok, true);
  assert.equal(checkDeviceBackupReport(pdf).ok, true);
  const bad = (v) => checkDeviceBackupReport(v).ok;
  assert.equal(bad({ ...off, putanja: "C:/Kopije" }), false, "dodatno polje");
  assert.equal(bad({ ...off, vrsta: "db_verified" }), false, "uređaj ne potvrđuje proveru baze");
  assert.equal(bad({ ...off, sifrovanSha256: "x" }), false);
  assert.equal(bad({ ...off, githubRunId: 1 }), false);
  assert.equal(bad({ ...pdf, novih: -1 }), false);
  assert.equal(bad({ ...pdf, novih: 1.5 }), false);
  const { cuvaSe, ...nepotpun } = off;
  assert.equal(bad(nepotpun), false, `nedostaje cuvaSe (${cuvaSe})`);
  assert.deepEqual(parseDeviceBackupReport(new TextEncoder().encode("{nije json")), { ok: false, code: "report_not_json" });
  assert.equal(parseDeviceBackupReport(new TextEncoder().encode(JSON.stringify(pdf))).ok, true);
});

test("nešifrovan status: bela lista, bez adresa, e-pošte, putanja i PDF naziva", async () => {
  const { publicStatusProblems, publicShaLineOk } = await import("./publicStatus.mjs");
  const sha = "a".repeat(64);
  const good = {
    kind: "db_verified", createdAt: "2026-10-08T01:17:00.000Z",
    summary: { version: 1, createdAt: "2026-10-08T01:17:00.000Z", serverVersion: "17.11 (fcae950)", migrations: 37, tables: 55, rows: 233770, sequences: 19 },
    dumpSha256: sha, dumpBytes: 10, verified: true, verifyDurationMs: 2000,
    encrypted: [{ name: "carsystem-pilot-20261008T011700Z.dump.age", bytes: 11, sha256: sha }], githubRunId: "123",
  };
  assert.deepEqual(publicStatusProblems(good), []);
  const bad = (patch) => publicStatusProblems({ ...good, ...patch });
  assert.ok(bad({ kupac: "Firma DOO" }).some((p) => p.includes("nedozvoljeno polje")));
  assert.ok(bad({ encrypted: [{ name: "26-RN021001455.pdf.age", bytes: 1, sha256: sha }] }).length > 0);
  assert.ok(bad({ encrypted: [{ name: "carsystem-pilot-20261008T011700Z.dump", bytes: 1, sha256: sha }] }).length > 0, "otvorena kopija");
  assert.ok(bad({ summary: { ...good.summary, serverVersion: "postgres://u:p@host/db" } }).length > 0);
  assert.ok(bad({ summary: { ...good.summary, net: 1000 } }).length > 0, "iznosi ne smeju u status");
  assert.ok(publicShaLineOk(`${sha}  carsystem-pilot-20261008T011700Z.dump.age`));
  assert.ok(!publicShaLineOk(`${sha}  /home/runner/k/kupac.pdf`));
});

test("uloge iz šeme kopije: dozvole i podrazumevane dozvole (Neon), bez pseudo-uloga", async () => {
  const { rolesFromDdl } = await import("../../scripts/backup/db-backup.mjs");
  const ddl = [
    "ALTER DEFAULT PRIVILEGES FOR ROLE cloud_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO neon_superuser WITH GRANT OPTION;",
    "GRANT SELECT,INSERT ON TABLE public.audit_log TO carsystem_app;",
    "REVOKE ALL ON SCHEMA public FROM PUBLIC;",
    'GRANT pg_read_all_data TO "carsystem_backup_reader";',
  ].join("\n");
  assert.deepEqual(rolesFromDdl(ddl).sort(), ["carsystem_app", "carsystem_backup_reader", "cloud_admin", "neon_superuser"]);
});

test("ograničeno čuvanje: 7/4/3 zadržava najviše 14 kopija; neispravna granica se odbija", async () => {
  const { retentionPolicy } = await import("../../scripts/backup/offsite-pull.mjs");
  assert.deepEqual(retentionPolicy({}), { daily: 14, weekly: 8, monthly: 12, maxAgeMonths: 12 });
  const policy = retentionPolicy({ dnevnih: "7", nedeljnih: "4", mesecnih: "3" });
  assert.deepEqual(policy, { daily: 7, weekly: 4, monthly: 3, maxAgeMonths: 12 });
  for (const bad of ["0", "61", "x", "2.5"]) assert.throws(() => retentionPolicy({ dnevnih: bad }));
  // Mesečnih više od 12 nema smisla uz rok od 12 meseci.
  assert.throws(() => retentionPolicy({ mesecnih: "13" }));
  // Godinu dana dnevnih kopija.
  const copies = Array.from({ length: 365 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 9, 9, 1, 17) - i * 86400000).toISOString();
    return { id: d, createdAt: d };
  });
  const plan = planRetention(copies, policy, "2026-10-09T12:00:00Z");
  assert.ok(plan.keep.length <= 14, `zadržano ${plan.keep.length}`);
  assert.equal(plan.keep[0], copies[0].id, "najnovija ostaje");
});

test("odložena vrsta: samo PDF kopija; kopija baze i kopija na računaru nikad nisu „odložene“", async () => {
  const { DEFERRED_KINDS } = await import("./status.mjs");
  assert.deepEqual([...DEFERRED_KINDS], ["pdf_backup"]);
  const panel = (await import("node:fs")).readFileSync(new URL("../../features/portal/BackupStatusPanel.tsx", import.meta.url), "utf8");
  // Odloženo je neutralno: ne ulazi u žuti blok i ne prikazuje se na Početnoj (compact).
  assert.match(panel, /!compact && deferred\.length/);
  assert.match(panel, /nije greška konektora, a nije ni potvrda da je BizniSoft zaštićen/);
  assert.match(panel, /const missing = items\.filter\(\(i\) => i\.state === "nije_podesen" && !deferred\.includes\(i\)\)/);
});

test("kopija sa firminog računara: vikend se ne računa u starost (2026-11-13)", async () => {
  const { classifyBackup, weekendHoursBetween } = await import("./status.mjs");
  // Petak 13. 11. 2026. 09:15 (Beograd = UTC+1) → ponedeljak 16. 11. 08:00: kalendarski ~71 h, radno ~23 h.
  const petak = "2026-11-13T08:15:00Z";
  const ponedeljak = new Date("2026-11-16T07:00:00Z");
  assert.equal(weekendHoursBetween(Date.parse(petak), ponedeljak.getTime()), 48);
  assert.equal(classifyBackup("offsite_stored", { finishedAt: petak, ok: true }, null, ponedeljak).tone, "success");
  // Subota uveče više nije žuto.
  assert.equal(classifyBackup("offsite_stored", { finishedAt: petak, ok: true }, null, new Date("2026-11-14T20:00:00Z")).tone, "success");
  // Ponedeljak bez nove kopije do uveče (preko 36 radnih sati) i dalje upozorava.
  assert.equal(classifyBackup("offsite_stored", { finishedAt: petak, ok: true }, null, new Date("2026-11-16T22:00:00Z")).tone, "warning");
  // GitHub kopija baze od 2026-11-30 ide radnim danima: ni za nju se vikend ne računa.
  // Subota 09:00 UTC → utorak 10:00 UTC (kasno pokretanje): kalendarski 73 h, radno ~35 h.
  const subota = "2026-11-28T09:00:00Z";
  assert.equal(classifyBackup("db_verified", { finishedAt: subota, ok: true }, null, new Date("2026-12-01T10:00:00Z")).tone, "success");
  // Izostala utorkova kopija: sreda ujutru je preko 42 radna sata.
  assert.equal(classifyBackup("db_verified", { finishedAt: subota, ok: true }, null, new Date("2026-12-02T06:00:00Z")).tone, "warning");
});

test("rok čuvanja 12 meseci (politika privatnosti, odeljak 4): granica po kalendaru", () => {
  assert.equal(retentionCutoff(new Date("2026-12-08T10:00:00Z")), "2025-12-08T10:00:00.000Z");
  // Kraći mesec: 31. 3. → poslednji dan februara.
  assert.equal(retentionCutoff(new Date("2027-03-31T00:00:00Z"), 1), "2027-02-28T00:00:00.000Z");
  assert.equal(retentionCutoff(new Date("2028-02-29T00:00:00Z")), "2027-02-28T00:00:00.000Z");
  assert.throws(() => retentionCutoff(new Date(), 13), /1–12/);
  assert.throws(() => retentionCutoff(new Date(), 0));
});

test("kopije baze: starije od 12 meseci se brišu i kad bi ih mesečno pravilo ili „najnovija“ zadržali", () => {
  const now = "2026-12-08T10:00:00Z";
  // Dve godine mesečnih kopija (1. u mesecu), uz rupu: nema kopija od 2026-02 do 2026-10.
  const backups = [];
  for (let m = 0; m < 24; m += 1) {
    const d = new Date(Date.UTC(2024, 11 + m, 1, 1, 17));
    if (d >= new Date("2026-02-01") && d < new Date("2026-11-01")) continue;
    backups.push({ id: d.toISOString(), createdAt: d.toISOString() });
  }
  const r = planRetention(backups, { daily: 14, weekly: 8, monthly: 12 }, now);
  assert.equal(r.cutoff, "2025-12-08T10:00:00.000Z");
  // Bez roka bi „12 mesečnih“ zbog rupe sezalo do 2024-12; sa rokom ništa pre granice ne ostaje.
  for (const id of r.keep) assert.ok(id >= r.cutoff, `zadržana kopija pre roka: ${id}`);
  assert.ok(r.remove.includes("2024-12-01T01:17:00.000Z"));
  assert.ok(r.remove.includes("2025-12-01T01:17:00.000Z"), "7 dana pre granice — briše se");
  assert.ok(r.keep.includes("2026-01-01T01:17:00.000Z"));
  assert.deepEqual([...r.expired].sort(), r.remove.filter((id) => id < r.cutoff).sort());
  assert.equal(r.keep.length + r.remove.length, backups.length);
  // I jedina (najnovija) kopija starija od roka se briše — obećanje važi bez izuzetka.
  const lone = planRetention([{ id: "stara", createdAt: "2025-11-30T00:00:00Z" }], undefined, now);
  assert.deepEqual([lone.keep, lone.remove], [[], ["stara"]]);
  // Najnovija u roku ostaje i kad nijedno drugo pravilo ne važi.
  const one = planRetention([{ id: "nova", createdAt: "2026-01-01T00:00:00Z" }], { daily: 1, weekly: 1, monthly: 1 }, now);
  assert.deepEqual(one.keep, ["nova"]);
});

test("PDF objekti: rok od 12 meseci teče od zamene/brisanja originala; živa kopija ostaje", () => {
  const sha = (c) => c.repeat(64);
  const T0 = "2025-01-10T10:00:00Z";
  let idx = emptyIndex();
  // a: nepromenjen od 2025 (živa kopija); b: zamenjen 2025-03 (b→d); c: obrisan 2025-06;
  // e: obrisan 2026-06 (u roku); f: isti sadržaj kao a na drugom mestu, obrisan 2025-02.
  let r = applyScan(idx, [
    { path: "a.pdf", size: 1, mtimeMs: 1, sha256: sha("a") },
    { path: "b.pdf", size: 1, mtimeMs: 1, sha256: sha("b") },
    { path: "c.pdf", size: 1, mtimeMs: 1, sha256: sha("c") },
    { path: "e.pdf", size: 1, mtimeMs: 1, sha256: sha("e") },
    { path: "kopija-a.pdf", size: 1, mtimeMs: 1, sha256: sha("a") },
  ], [], T0);
  idx = r.index;
  for (const s of r.newObjects) idx.objects[s] = { storedAt: T0 };
  r = applyScan(idx, [], ["kopija-a.pdf"], "2025-02-01T10:00:00Z");
  idx = r.index;
  r = applyScan(idx, [{ path: "b.pdf", size: 2, mtimeMs: 2, sha256: sha("d") }], [], "2025-03-01T10:00:00Z");
  idx = r.index;
  assert.deepEqual(idx.files["b.pdf"].replacedAt, { [sha("b")]: "2025-03-01T10:00:00Z" });
  idx.objects[sha("d")] = { storedAt: "2025-03-01T10:00:00Z" };
  idx = applyScan(idx, [], ["c.pdf"], "2025-06-01T10:00:00Z").index;
  idx = applyScan(idx, [], ["e.pdf"], "2026-06-01T10:00:00Z").index;
  // Siroče (nijedan fajl ga ne pominje), sačuvano davno.
  idx.objects[sha("9")] = { storedAt: T0 };

  const snaps = ["20250110T100000Z.json.age", "20251207T000000Z.json.age", "20260601T100000Z.json.age", "nije-snimak.txt"];
  const before = structuredClone(idx);
  const p = planPdfRetention(idx, retentionCutoff(new Date("2026-12-08T10:00:00Z")), snaps);
  assert.deepEqual(idx, before, "ulaz se ne menja");
  assert.deepEqual(p.removeObjects.sort(), [sha("9"), sha("b"), sha("c")].sort());
  assert.ok(p.index.objects[sha("a")], "živa kopija ostaje iako je stara i iako je drugi fajl sa istim sadržajem obrisan");
  assert.ok(p.index.objects[sha("d")], "trenutna verzija promenjenog fajla ostaje");
  assert.ok(p.index.objects[sha("e")], "obrisan original u roku ostaje");
  assert.deepEqual(p.index.files["b.pdf"].versions, [sha("d")]);
  assert.equal(p.index.files["b.pdf"].replacedAt, undefined);
  assert.equal(p.index.files["c.pdf"], undefined, "zapis obrisanog originala posle roka nestaje");
  assert.ok(p.index.files["kopija-a.pdf"], "zapis ostaje dok mu objekat živi");
  assert.deepEqual(p.removedFiles, ["c.pdf"]);
  assert.deepEqual(p.removeSnapshots, ["20250110T100000Z.json.age", "20251207T000000Z.json.age"]);
  // Najnoviji snimak indeksa ostaje i kad je stariji od roka.
  assert.deepEqual(planPdfRetention(emptyIndex(), "2026-01-01T00:00:00Z", ["20250101T000000Z.json.age"]).removeSnapshots, []);

  // Stari indeks bez replacedAt: vreme zamene = storedAt sledeće verzije; bez toga se ne briše.
  const legacy = { version: 1, objects: { [sha("1")]: { storedAt: T0 }, [sha("2")]: { storedAt: "2025-02-01T00:00:00Z" }, [sha("3")]: { storedAt: T0 } },
    files: { "x.pdf": { sha256: sha("2"), versions: [sha("1"), sha("2")] }, "y.pdf": { sha256: sha("4"), versions: [sha("3"), sha("4")] } } };
  const lp = planPdfRetention(legacy, "2026-01-01T00:00:00Z");
  assert.deepEqual(lp.removeObjects, [sha("1")]);

  // Vraćena ranija verzija (A → B → A) ponovo je živa.
  let back = applyScan(emptyIndex(), [{ path: "z.pdf", size: 1, mtimeMs: 1, sha256: sha("5") }], [], T0).index;
  back = applyScan(back, [{ path: "z.pdf", size: 2, mtimeMs: 2, sha256: sha("6") }], [], "2025-01-11T00:00:00Z").index;
  back = applyScan(back, [{ path: "z.pdf", size: 1, mtimeMs: 3, sha256: sha("5") }], [], "2025-01-12T00:00:00Z").index;
  back.objects = { [sha("5")]: { storedAt: T0 }, [sha("6")]: { storedAt: T0 } };
  assert.deepEqual(back.files["z.pdf"].replacedAt, { [sha("6")]: "2025-01-12T00:00:00Z" });
  assert.deepEqual(planPdfRetention(back, "2026-01-01T00:00:00Z").removeObjects, [sha("6")]);
  assert.throws(() => planPdfRetention(back, "nije-datum"));
});

test("kopije baze van GitHub-a: suvi prolaz ništa ne briše, pravi prolaz briše samo istekle", async () => {
  const { mkdtempSync, mkdirSync, readdirSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { applyRetention, retentionPolicy } = await import("../../scripts/backup/offsite-pull.mjs");
  const dest = mkdtempSync(join(tmpdir(), "kopije-rok-"));
  try {
    for (const d of ["20241201T011700Z", "20251201T011700Z", "20260110T011700Z", "20261207T011700Z", "20261208T011700Z", "nije-kopija"]) mkdirSync(join(dest, d));
    const policy = retentionPolicy({});
    const now = new Date("2026-12-08T10:00:00Z");
    const dry = applyRetention(dest, policy, { now, dryRun: true });
    assert.deepEqual(dry.remove.sort(), ["20241201T011700Z", "20251201T011700Z"]);
    assert.equal(readdirSync(dest).length, 6, "suvi prolaz ništa ne briše");
    applyRetention(dest, policy, { now });
    assert.deepEqual(readdirSync(dest).sort(), ["20260110T011700Z", "20261207T011700Z", "20261208T011700Z", "nije-kopija"]);
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
});
