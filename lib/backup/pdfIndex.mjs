/**
 * Inkrementalna kopija izvornih PDF-ova — čista pravila.
 *
 * Skladište je adresirano sadržajem: svaki jedinstven sadržaj je jedan objekat
 * `objects/<sha256[0..2]>/<sha256>.pdf.age`. Zato:
 *  - nov fajl → nov objekat;
 *  - PROMENJEN fajl (isti put, drugi sadržaj) → nov objekat, a stari ostaje kao
 *    prethodna verzija;
 *  - obrisan original → u indeksu se beleži `missingSince`; objekat ostaje.
 *
 * Rok čuvanja (politika privatnosti, odeljak 4: rezervne kopije 12 meseci) —
 * `planPdfRetention`: objekat koji je TRENUTNI sadržaj postojećeg originala je
 * živa kopija i ostaje. Objekat koji to više nije (zamenjen novom verzijom ili
 * original obrisan) briše se kada od tog trenutka prođe 12 meseci. Kada se
 * vreme zamene ne zna, objekat se ne briše (ne može se dokazati da je istekao).
 *
 * Heš se računa samo za fajlove kojima su se promenili veličina ili vreme
 * izmene, da dnevni prolaz preko hiljada PDF-ova ostane brz.
 */

export const INDEX_VERSION = 1;

/** Prazno stanje. */
export function emptyIndex() {
  return { version: INDEX_VERSION, files: {}, objects: {} };
}

/**
 * Šta treba heširati u ovom prolazu.
 * @param {ReturnType<typeof emptyIndex>} index
 * @param {{ path: string, size: number, mtimeMs: number }[]} scan
 */
export function planScan(index, scan) {
  const seen = new Set();
  const toHash = [];
  for (const f of scan) {
    seen.add(f.path);
    const prev = index.files[f.path];
    if (!prev || prev.size !== f.size || prev.mtimeMs !== f.mtimeMs || prev.missingSince) toHash.push(f);
  }
  const missing = Object.keys(index.files).filter((p) => !seen.has(p) && !index.files[p].missingSince);
  return { toHash, missing };
}

/**
 * Primena rezultata prolaza na indeks (vraća NOV indeks; ulaz se ne menja).
 * @param {ReturnType<typeof emptyIndex>} index
 * @param {{ path: string, size: number, mtimeMs: number, sha256: string }[]} hashed
 * @param {string[]} missing
 * @param {string} now ISO vreme prolaza
 */
export function applyScan(index, hashed, missing, now) {
  const next = structuredClone(index);
  const newObjects = [];
  const changed = [];
  const added = [];
  for (const f of hashed) {
    const prev = next.files[f.path];
    if (!next.objects[f.sha256] && !newObjects.includes(f.sha256)) newObjects.push(f.sha256);
    if (!prev) {
      added.push(f.path);
      next.files[f.path] = { size: f.size, mtimeMs: f.mtimeMs, sha256: f.sha256, firstSeen: now, lastSeen: now, versions: [f.sha256] };
      continue;
    }
    const versions = prev.versions ?? [prev.sha256];
    // Kada je koja verzija prestala da bude trenutna (od tada teče rok čuvanja).
    const replacedAt = { ...(prev.replacedAt ?? {}) };
    if (prev.sha256 !== f.sha256) {
      changed.push(f.path);
      replacedAt[prev.sha256] = now;
    }
    delete replacedAt[f.sha256];
    next.files[f.path] = {
      ...prev,
      size: f.size,
      mtimeMs: f.mtimeMs,
      sha256: f.sha256,
      lastSeen: now,
      versions: versions.includes(f.sha256) ? versions : [...versions, f.sha256],
      replacedAt,
    };
    if (!Object.keys(replacedAt).length) delete next.files[f.path].replacedAt;
    delete next.files[f.path].missingSince;
  }
  for (const p of Object.keys(next.files)) {
    if (!next.files[p].missingSince && !missing.includes(p) && !hashed.some((h) => h.path === p)) next.files[p].lastSeen = now;
  }
  for (const p of missing) next.files[p] = { ...next.files[p], missingSince: now };
  return { index: next, newObjects, added, changed, missing };
}

/** Objekat je sačuvan tek kada je zapisan i proveren; tada se upisuje u indeks. */
export function markStored(index, sha256, info) {
  return { ...index, objects: { ...index.objects, [sha256]: info } };
}

export function objectPath(sha256) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("Neispravan SHA-256.");
  return `objects/${sha256.slice(0, 2)}/${sha256}.pdf.age`;
}

/**
 * Rok čuvanja PDF objekata (vraća plan; ulaz se ne menja).
 *
 * Za svaki objekat se gleda svaki fajl koji ga pominje:
 *  - trenutna verzija postojećeg originala → objekat ostaje (živa kopija);
 *  - trenutna verzija obrisanog originala → rok teče od `missingSince`;
 *  - ranija verzija → rok teče od `replacedAt[sha]`; za stari indeks bez tog
 *    podatka koristi se `storedAt` sledeće verzije, a bez i toga objekat ostaje;
 *  - objekat koji nijedan fajl ne pominje → rok teče od `storedAt`.
 * Objekat se briše kada su SVA ta vremena starija od `cutoff`.
 *
 * Šifrovani snimci indeksa (`index/<vreme>.json.age`) nose putanje, pa i oni
 * imaju rok: briše se svaki stariji od `cutoff`, osim najnovijeg.
 *
 * @param {ReturnType<typeof emptyIndex>} index
 * @param {string} cutoff ISO granica (vidi `retentionCutoff`)
 * @param {string[]} indexSnapshots imena fajlova u `index/`
 */
export function planPdfRetention(index, cutoff, indexSnapshots = []) {
  const cutoffMs = Date.parse(cutoff);
  if (!Number.isFinite(cutoffMs)) throw new Error("Neispravna granica roka.");
  const old = (iso) => {
    const t = Date.parse(iso ?? "");
    return Number.isFinite(t) && t < cutoffMs;
  };
  const refs = {};
  for (const [path, f] of Object.entries(index.files)) {
    const versions = f.versions ?? [f.sha256];
    versions.forEach((sha, i) => {
      let retired;
      if (sha === f.sha256) retired = f.missingSince ? f.missingSince : "aktivna";
      else retired = f.replacedAt?.[sha] ?? index.objects[versions[i + 1]]?.storedAt ?? null;
      (refs[sha] ??= []).push({ path, retired });
    });
  }
  const removeObjects = [];
  for (const [sha, info] of Object.entries(index.objects)) {
    const r = refs[sha];
    const expired = r ? r.every((x) => x.retired !== "aktivna" && old(x.retired)) : old(info?.storedAt);
    if (expired) removeObjects.push(sha);
  }
  const gone = new Set(removeObjects);
  const next = structuredClone(index);
  for (const sha of removeObjects) delete next.objects[sha];
  const removedFiles = [];
  for (const [path, f] of Object.entries(next.files)) {
    if (gone.has(f.sha256)) {
      // Moguće samo za obrisan original čiji je rok istekao.
      delete next.files[path];
      removedFiles.push(path);
      continue;
    }
    if (f.versions?.some((s) => gone.has(s))) f.versions = f.versions.filter((s) => !gone.has(s));
    if (f.replacedAt) {
      for (const s of Object.keys(f.replacedAt)) if (gone.has(s)) delete f.replacedAt[s];
      if (!Object.keys(f.replacedAt).length) delete f.replacedAt;
    }
  }
  const snapTime = (name) => {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.json\.age$/.exec(name);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
  };
  const snaps = indexSnapshots.filter((n) => snapTime(n)).sort();
  const newest = snaps.at(-1);
  const removeSnapshots = snaps.filter((n) => n !== newest && old(snapTime(n)));
  return { index: next, removeObjects, removedFiles, removeSnapshots };
}
