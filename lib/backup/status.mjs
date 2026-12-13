/**
 * Stanje rezervnih kopija za portal — čista pravila.
 *
 * Tri ODVOJENE tvrdnje, jer svaka dokazuje nešto drugo:
 *   db_verified     — kopija baze je napravljena iz jednog snimka i vraćena u
 *                     praznu bazu; manifest se poklopio. NE znači da je kopija
 *                     sačuvana van GitHub-a.
 *   offsite_stored  — šifrovana kopija je preuzeta, otisak proveren i sačuvana
 *                     na firminom računaru (van GitHub-a). NE potvrđuje kopiju u
 *                     oblaku: Google Drive se otprema ručno i portal ga ne prati.
 *   pdf_backup      — dnevna inkrementalna kopija izvornih PDF-ova je završena.
 */

export const BACKUP_KINDS = ["db_verified", "offsite_stored", "pdf_backup"];

/**
 * Vrste koje je firma izričito ODLOŽILA (9. 10. 2026: PDF kopija — dokumenti su u
 * BizniSoftu, nezavisna kopija BizniSoft baze još nije potvrđena). Dok nemaju
 * zapis, portal ih prikazuje neutralno kao „odloženo“: ni kao grešku, ni kao
 * nepotpunu zaštitu koju treba hitno rešiti, ni kao proverenu zaštitu.
 * Čim stigne zapis dokazivog porekla, prikazuju se kao i ostale vrste.
 */
export const DEFERRED_KINDS = Object.freeze(["pdf_backup"]);

/** Granice u satima: posle `warn` žuto, posle `critical` crveno. */
export const BACKUP_THRESHOLDS = Object.freeze({
  /* Kopija baze ide radnim danima (utorak–subota u 01:17 UTC, za rad od ponedeljka do petka);
   * GitHub kasni i 7–8 h, pa je granica 42 radna sata: jedno izostalo pokretanje = žuto. */
  db_verified: { warn: 42, critical: 66 },
  offsite_stored: { warn: 36, critical: 60 },
  pdf_backup: { warn: 36, critical: 60 },
});

/**
 * Kopije koje se prave samo radnim danima. Za ove vrste se subota i nedelja (po beogradskom
 * vremenu) NE računaju u starost kopije — inače se upozorenje pali svakog vikenda bez razloga.
 * Firmin računar (KANC-01) je vikendom ugašen (odluka vlasnika 2026-11-13); GitHub kopija baze
 * od 2026-11-30 ide samo radnim danima jer je dnevni izvoz trošio mesečnu kvotu prenosa Neon-a.
 */
export const WORKDAY_KINDS = Object.freeze(["db_verified", "offsite_stored", "pdf_backup"]);

const beogradDan = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Belgrade", weekday: "short" });

/**
 * Sati subote i nedelje (Beograd) između dva trenutka. Korak je sat; duži raspon od 60 dana se
 * ne umanjuje (kopija je ionako kritično stara).
 * @param {number} fromMs @param {number} toMs
 */
export function weekendHoursBetween(fromMs, toMs) {
  if (!(toMs > fromMs) || toMs - fromMs > 60 * 24 * 3600000) return 0;
  let hours = 0;
  for (let t = fromMs; t < toMs; t += 3600000) {
    const day = beogradDan.format(new Date(t));
    if (day === "Sat" || day === "Sun") hours += Math.min(3600000, toMs - t) / 3600000;
  }
  return hours;
}

export const BACKUP_LABELS = {
  db_verified: "Kopija baze proverena",
  offsite_stored: "Šifrovana kopija na firminom računaru",
  pdf_backup: "Kopija izvornih PDF-ova",
};

/**
 * Koje vrste kopija su UKLJUČENE na ovom okruženju (`BACKUP_AUTOMATION`,
 * zarezima odvojen spisak). Prazan spisak = promenljiva nije zadata.
 * @param {Record<string, string | undefined>} env
 */
export function enabledBackupKinds(env = {}) {
  return String(env.BACKUP_AUTOMATION ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter((k) => BACKUP_KINDS.includes(k));
}

/**
 * Koje vrste se prikazuju kao stvarne kopije.
 *
 * Ako je `BACKUP_AUTOMATION` zadat, važi tačno on (ručno isključenje ostaje
 * moguće). Ako nije, vrsta je aktivna čim u bazi postoji zapis DOKAZIVOG
 * porekla (`hasEvidence`, vidi `TRUSTED_ORIGIN_SQL` u status-service):
 *   db_verified    — zapis GitHub prolaza (ima github_run_id, nije uređaj);
 *   offsite_stored — potpisana potvrda uređaja, prihvaćena samo za otisak
 *                    koji je GitHub prolaz proverio (0037);
 *   pdf_backup     — potpisana potvrda uređaja.
 * Ručni ili probni upis sa Mac-a nema to poreklo i ne aktivira ništa.
 * @param {Record<string, string | undefined>} env
 * @param {Partial<Record<string, boolean>>} hasEvidence
 */
export function activeBackupKinds(env = {}, hasEvidence = {}) {
  const explicit = enabledBackupKinds(env);
  if (String(env.BACKUP_AUTOMATION ?? "").trim() !== "") return explicit;
  return BACKUP_KINDS.filter((k) => hasEvidence[k] === true);
}

/**
 * @param {string} kind
 * @param {{ finishedAt: string, ok: boolean } | null} lastOk poslednji USPEŠAN zapis
 * @param {{ finishedAt: string, ok: boolean, detail?: string | null } | null} lastAny poslednji zapis uopšte
 * @param {Date} now
 */
export function classifyBackup(kind, lastOk, lastAny, now = new Date(), { enabled = true } = {}) {
  const t = BACKUP_THRESHOLDS[kind];
  if (!enabled) {
    return { kind, tone: "warning", state: "nije_podesen", ageHours: null, message: "Nije podešeno — ova vrsta kopije još ne radi." };
  }
  if (!lastOk) {
    return { kind, tone: "danger", state: "nikad", ageHours: null, message: "Još nema nijedne uspešne kopije." };
  }
  const okMs = Date.parse(lastOk.finishedAt);
  const calendarHours = Math.max(0, (now.getTime() - okMs) / 3600000);
  // Uređaj vikendom ne radi: vikend se ne broji u starost njegove kopije.
  const ageHours = WORKDAY_KINDS.includes(kind) ? Math.max(0, calendarHours - weekendHoursBetween(okMs, now.getTime())) : calendarHours;
  const failedSince = lastAny && !lastAny.ok && Date.parse(lastAny.finishedAt) > Date.parse(lastOk.finishedAt);
  let tone = "success";
  let state = "u_redu";
  if (ageHours > t.critical) { tone = "danger"; state = "kasni_kriticno"; }
  else if (ageHours > t.warn) { tone = "warning"; state = "kasni"; }
  if (failedSince && tone === "success") { tone = "warning"; state = "poslednji_neuspeo"; }
  const message =
    state === "u_redu" ? "U redu."
    : state === "poslednji_neuspeo" ? `Poslednji pokušaj nije uspeo${lastAny?.detail ? `: ${lastAny.detail}` : ""}. Poslednja uspešna je još u roku.`
    : `Poslednja uspešna je starija od ${state === "kasni" ? t.warn : t.critical} h${WORKDAY_KINDS.includes(kind) ? " (vikend se ne računa)" : ""}.`;
  return { kind, tone, state, ageHours: Math.round(ageHours * 10) / 10, message };
}
