/**
 * Grupa i podgrupa artikla za Analitiku („Po grupama proizvoda“).
 *
 * BizniSoft grupe nisu popunjene (sve „00“), pa se grupa izvodi ovim redom:
 * 1. kategorija kataloškog proizvoda sa sajta, kada je artikal povezan sa katalogom;
 * 2. ključne reči u nazivu artikla (ŠMIRGLA, DISK, GIT, TRAKA, PASTA…);
 * 3. najčešća grupa već razvrstanih artikala iste serije (npr. „CF P120“), pa istog brenda;
 * 4. „Nerazvrstano“.
 * Podgrupa je brend, isto pravilo kao kartica „Izlaznost po brendovima“ (`brandOf`).
 */
import { productCategories } from "../productTaxonomy.mjs";
import { familyCandidates } from "../pricing/rebateCoverage.mjs";
import { brandOf } from "../procurement/suggest.mjs";

export const UNSORTED = { slug: "nerazvrstano", label: "Nerazvrstano" };

const LABELS = new Map([...productCategories.map((c) => [c.slug, c.label]), [UNSORTED.slug, UNSORTED.label]]);
/** Redosled grupa u prikazu kada su iznosi jednaki: kao na sajtu, „Nerazvrstano“ na kraju. */
export const GROUP_ORDER = [...productCategories.map((c) => c.slug), UNSORTED.slug];

export const groupLabel = (/** @type {string} */ slug) => LABELS.get(slug) ?? UNSORTED.label;

/*
 * Reči se traže kao cele reči u nazivu (velika slova, tačke kao razmak). Redosled je bitan:
 * specifičnije pre opštijeg (npr. „POLIR PASTA“ je poliranje, „TRAKA“ maskiranje, „SPREJ“ sprej
 * pre boje).
 */
/** @type {[RegExp, string][]} */
const NAME_RULES = [
  [/\b(RUKAVIC\w*|NITRIL\w*|ODELO|KOMBINEZON|JAKNA|JACKET|MAJIC\w*|MASKA|ZA[SŠ]TITN\w* (ODELO|NAO[CČ]AR\w*))\b/, "zastita"],
  // Ton-karte i dopune ton-karata pripadaju sistemu boja.
  [/^ (CMM\d?|CMS|CNM|CM) |\b(COLOR CHART|COLOR KARTICE|KARTICE|DOPUN\w*|UPDATE|UPD)\b/, "boje"],
  [/\b(FILTER\w*)\b/, "radionica"],
  [/\b(POLIR\w*|PASTA|PASTE|MIKROFIBER)\b/, "poliranje"],
  [/\b(SPREJ\w*|AEROSOL|400ML)\b/, "sprejevi"],
  [/\b([SŠ]MIRGL\w*|DISK|DISC|ROT DISK|RA[SŠ]PA|VODOBRUSNI|BRUSN\w*|ABRAZIV\w*|FLEECE|SKO[CČ]|SUN[DĐ]J?ER|BLOK|P ?\d{2,4})\b/, "abrazivi"],
  [/\b(GIT|GITOVI|KIT|KITOVI|[SŠ]PAKL\w*|PUNILO)\b/, "kitovi"],
  [/\b(TRAKA|TRAKE|KREP|FOLIJ\w*|MASKIR\w*|PAPIR|NASTROFLEX)\b/, "maskiranje"],
  [/\b(LEPAK|LEPKOVI|ZAPTIV\w*|OBOSTRAN\w*|DVOSTRAN\w*|PVC)\b/, "lepkovi"],
  [/\b(KRPA|KRPE|[CČ]ISTA[CČ]\w*|ODMA[SŠ][CĆ]\w*|ANTISILIKON\w*|SILIKON REMOVER)\b/, "ciscenje"],
  [/\b(PI[SŠ]TOLJ\w*|MA[SŠ]INA|VAGA|LAMPA|MONITOR|E-FINDER|KOMPRESOR)\b/, "oprema"],
  [/\b(POSUD\w*|POKLOP\w*|POKL|ME[SŠ]A[CČ]\w*|MJE[SŠ]A[CČ]\w*|SITO|SITA|CICAK|[CČ]I[CČ]AK|PODLO[SŠ]K\w*|ADAPTER|STALAK)\b/, "pribor"],
  [/\b(BASECOAT|BC|LAK|KLAR|CLEAR|TOPCOAT|PRAJMER|PRIMER|FILLER|FILER|RAZRE[DĐ]IVA[CČ]\w*|HERTER|U[CČ]VR[SŠ][CĆ]IVA[CČ]|BOJA|BOJE|AKRIL\w*|NITRO|2K|1K)\b/, "boje"],
];

/** Grupa iz naziva po ključnim rečima; `null` kada nijedna reč ne odgovara. @param {string | null | undefined} name */
export function categoryFromName(name) {
  const text = ` ${String(name ?? "").toUpperCase().replace(/[.,/]+/g, " ").replace(/\s+/g, " ")} `;
  for (const [re, slug] of NAME_RULES) if (re.test(text)) return slug;
  return null;
}

function vote(/** @type {Map<string, Map<string, number>>} */ tally, /** @type {string} */ key, /** @type {string} */ slug) {
  const m = tally.get(key) ?? new Map();
  m.set(slug, (m.get(slug) ?? 0) + 1);
  tally.set(key, m);
}
function winner(/** @type {Map<string, number> | undefined} */ m) {
  if (!m) return null;
  let best = null;
  let n = 0;
  for (const [slug, count] of m) if (count > n) [best, n] = [slug, count];
  return best;
}

/**
 * @param {readonly { id: string, name: string, brand?: string | null, catalogCategory?: string | null }[]} articles
 * @returns {Map<string, { group: string, sub: string }>} grupa (slug) i podgrupa (brend) po ID-u artikla
 */
export function classifyArticles(articles) {
  /** @type {Map<string, { group: string | null, sub: string, series: string | null }>} */
  const out = new Map();
  const bySeries = new Map();
  const byBrand = new Map();
  for (const a of articles) {
    const sub = brandOf(a.name, a.brand ?? null);
    const series = familyCandidates(a.name)[1] ?? null;
    const known = a.catalogCategory && LABELS.has(a.catalogCategory) ? a.catalogCategory : null;
    const group = known ?? categoryFromName(a.name);
    out.set(a.id, { group, sub, series });
    if (group) {
      if (series) vote(bySeries, series, group);
      vote(byBrand, sub, group);
    }
  }
  /** @type {Map<string, { group: string, sub: string }>} */
  const result = new Map();
  for (const [id, a] of out) {
    const group =
      a.group ?? (a.series ? winner(bySeries.get(a.series)) : null) ?? (a.sub !== "Ostalo" ? winner(byBrand.get(a.sub)) : null) ?? UNSORTED.slug;
    result.set(id, { group, sub: a.sub });
  }
  return result;
}

/** Ključ podgrupe u adresi i u upitu: „abrazivi|C.A.R.FIT“. */
export const subKey = (/** @type {string} */ group, /** @type {string} */ sub) => `${group}|${sub}`;

/**
 * Izbor iz adrese (`?izbor=g:abrazivi,s:abrazivi|C.A.R.FIT,a:<id>`) u spisak ID-eva artikala.
 * @param {string | null | undefined} raw
 * @returns {{ groups: string[], subs: string[], articles: string[] }}
 */
export function parseSelection(raw) {
  const sel = { groups: /** @type {string[]} */ ([]), subs: /** @type {string[]} */ ([]), articles: /** @type {string[]} */ ([]) };
  for (const part of String(raw ?? "").split(",")) {
    const [kind, ...rest] = part.split(":");
    const value = rest.join(":").trim();
    if (!value) continue;
    if (kind === "g" && LABELS.has(value)) sel.groups.push(value);
    else if (kind === "s" && value.includes("|") && LABELS.has(value.split("|")[0])) sel.subs.push(value);
    else if (kind === "a" && /^[0-9a-f-]{36}$/i.test(value)) sel.articles.push(value.toLowerCase());
  }
  return sel;
}

/** @param {{ groups: string[], subs: string[], articles: string[] }} sel */
export function serializeSelection(sel) {
  return [...sel.groups.map((g) => `g:${g}`), ...sel.subs.map((s) => `s:${s}`), ...sel.articles.map((a) => `a:${a}`)].join(",");
}

/** Uključi/isključi jednu stavku izbora. @param {{ groups: string[], subs: string[], articles: string[] }} sel @param {"groups" | "subs" | "articles"} kind @param {string} value */
export function toggleSelection(sel, kind, value) {
  const list = sel[kind].includes(value) ? sel[kind].filter((v) => v !== value) : [...sel[kind], value];
  return { ...sel, [kind]: list };
}

/**
 * ID-evi artikala koje izbor pokriva.
 * @param {{ groups: string[], subs: string[], articles: string[] }} sel @param {Map<string, { group: string, sub: string }>} classes
 */
export function selectedArticleIds(sel, classes) {
  const groups = new Set(sel.groups);
  const subs = new Set(sel.subs);
  const ids = new Set(sel.articles);
  for (const [id, c] of classes) if (groups.has(c.group) || subs.has(subKey(c.group, c.sub))) ids.add(id);
  return [...ids];
}
