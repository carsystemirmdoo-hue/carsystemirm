/**
 * Roba koja stoji (2026-12-17, zahtev vlasnika) — čista pravila, bez baze.
 *
 * Artikal „stoji“ ako ga ima na stanju, a poslednja prodaja je starija od izabranog broja meseci
 * (ili ga portal nikada nije video na fakturi). Datumi su `YYYY-MM-DD`.
 */

/** Izbor „bez prodaje duže od“, u mesecima; „nikad“ = nijedna prodaja u uvezenim fakturama. */
export const IDLE_CHOICES = /** @type {const} */ (["3", "6", "9", "12", "24", "nikad"]);
export const DEFAULT_IDLE = "6";
/** Najkraći izbor — red koji ni njega ne ispunjava ne ide na ekran. */
export const MIN_IDLE_MONTHS = 3;
/** Koliko dana se roba koja se prvi put pojavila na lageru, a još nije prodata, vodi kao nova. */
export const NEW_DAYS = 90;

/** Isti dan `n` meseci ranije; 31. → poslednji dan kraćeg meseca. @param {string} iso @param {number} n */
export function monthsBefore(iso, n) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 - n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(Number(iso.slice(8, 10)), last))).toISOString().slice(0, 10);
}

/** @param {string | null | undefined} raw */
export function parseIdle(raw) {
  return IDLE_CHOICES.some((c) => c === raw) ? /** @type {string} */ (raw) : DEFAULT_IDLE;
}

/**
 * Da li artikal ispunjava izbor: poslednja prodaja PRE dana „danas − N meseci“, ili nikad.
 * @param {string | null} lastSaleOn @param {string} choice @param {string} today
 */
export function isIdle(lastSaleOn, choice, today) {
  if (choice === "nikad") return lastSaleOn === null;
  return lastSaleOn === null || lastSaleOn < monthsBefore(today, Number(choice));
}

/**
 * Nova roba: nikad prodata, a na lageru se prvi put pojavila posle početka istorije lagera,
 * u poslednjih 90 dana. Ono što je bilo u prvom snimku istorije nije novo — samo ranije nije praćeno.
 * @param {{ lastSaleOn: string | null, firstSeenOn: string | null, historySince: string | null, today: string }} x
 */
export function isNewStock({ lastSaleOn, firstSeenOn, historySince, today }) {
  if (lastSaleOn !== null || !firstSeenOn || !historySince || firstSeenOn <= historySince) return false;
  return (Date.parse(today) - Date.parse(firstSeenOn)) / 86_400_000 <= NEW_DAYS;
}

/**
 * Filter ekrana i izvoza — isti kod, pa Excel ne može da se razlikuje od tabele.
 * @template {{ brand: string, lastSaleOn: string | null, isNew: boolean, hay: string }} T
 * @param {readonly T[]} rows
 * @param {{ brand?: string | null, choice: string, includeNew?: boolean, words?: readonly string[], today: string }} f
 */
export function filterIdle(rows, { brand, choice, includeNew = false, words = [], today }) {
  return rows.filter(
    (r) =>
      (!brand || r.brand === brand) &&
      isIdle(r.lastSaleOn, choice, today) &&
      (includeNew || !r.isNew) &&
      words.every((w) => r.hay.includes(w)),
  );
}

/**
 * Zbir po brendu: najveća VP vrednost prva, „Ostalo“ na kraju. Artikal bez VP cene ulazi u broj
 * artikala, a u `withoutPrice` se vidi koliko ih u vrednosti nema.
 * @param {readonly { brand: string, value: number | null }[]} rows
 */
export function idleByBrand(rows) {
  /** @type {Map<string, { brand: string, count: number, value: number, withoutPrice: number }>} */
  const m = new Map();
  for (const r of rows) {
    const b = m.get(r.brand) ?? { brand: r.brand, count: 0, value: 0, withoutPrice: 0 };
    b.count += 1;
    if (r.value === null) b.withoutPrice += 1;
    else b.value += r.value;
    m.set(r.brand, b);
  }
  return [...m.values()]
    .map((b) => ({ ...b, value: Math.round(b.value * 100) / 100 }))
    .sort((a, b) => Number(a.brand === "Ostalo") - Number(b.brand === "Ostalo") || b.value - a.value || a.brand.localeCompare(b.brand, "sr"));
}

/** Grupa sa ovoliko ili manje artikala ulazi u „ostalo“ svog brenda. */
export const LONE_GROUP = 1;

/**
 * Lista po grupama: brend → linija proizvoda → artikli. Linija sa jednim artiklom (u trenutnom
 * izboru) ide u „<brend> · ostalo“, da lista ne bude stotine grupa od po jednog reda.
 * Brendovi i grupe po VP vrednosti (`vise` — najveća prva, `manje` — najmanja prva) ili po nazivu; „ostalo“ je uvek poslednje u brendu, „Ostalo“
 * poslednji brend. Redosled artikala u grupi ostaje kakav je stigao (sortiranje ekrana).
 * @template {{ brand: string, group: string, value: number | null }} T
 * @param {readonly T[]} rows @param {{ order?: "vise" | "manje" | "naziv" }} [o]
 */
export function idleGroups(rows, { order: by = "vise" } = {}) {
  /** @type {Map<string, Map<string, T[]>>} */
  const brands = new Map();
  for (const r of rows) {
    const g = brands.get(r.brand) ?? new Map();
    g.set(r.group, [...(g.get(r.group) ?? []), r]);
    brands.set(r.brand, g);
  }
  const sum = (/** @type {readonly T[]} */ list) => {
    let value = 0, withoutPrice = 0;
    for (const r of list) if (r.value === null) withoutPrice += 1; else value += r.value;
    return { count: list.length, value: Math.round(value * 100) / 100, withoutPrice };
  };
  const order = (/** @type {{ label: string, value: number, rest?: boolean }} */ a, /** @type {{ label: string, value: number, rest?: boolean }} */ b) =>
    Number(Boolean(a.rest)) - Number(Boolean(b.rest)) || (by === "vise" ? b.value - a.value : by === "manje" ? a.value - b.value : 0) || a.label.localeCompare(b.label, "sr", { numeric: true });
  return [...brands]
    .map(([brand, groupsOf]) => {
      /** @type {T[]} */
      const lone = [];
      const groups = [];
      for (const [label, list] of groupsOf) {
        if (list.length <= LONE_GROUP) lone.push(...list);
        else groups.push({ key: `${brand}|${label}`, label, rest: false, rows: list, ...sum(list) });
      }
      if (lone.length) groups.push({ key: `${brand}|`, label: "ostalo", rest: true, rows: lone, ...sum(lone) });
      groups.sort(order);
      const all = groups.flatMap((g) => g.rows);
      return { brand, label: brand, rest: brand === "Ostalo", groups, ...sum(all) };
    })
    .sort(order);
}

/**
 * Zbir označenih artikala (štikliranje na ekranu).
 * @param {readonly { id: string, value: number | null }[]} rows @param {ReadonlySet<string>} selected
 */
export function selectionTotal(rows, selected) {
  let count = 0, value = 0, withoutPrice = 0;
  for (const r of rows) {
    if (!selected.has(r.id)) continue;
    count += 1;
    if (r.value === null) withoutPrice += 1; else value += r.value;
  }
  return { count, value: Math.round(value * 100) / 100, withoutPrice };
}

/** Ključ vrednosti lagera po grupi. @param {string} brand @param {string} group */
export const groupStockKey = (brand, group) => `${brand}|${group}`;

/**
 * VP vrednost celog lagera (i robe koja se prodaje) za grupu sa ekrana. „ostalo“ spaja više
 * linija, pa se sabira lager svake linije čiji je artikal u toj grupi.
 * @param {string} brand @param {readonly { group: string }[]} rows @param {Readonly<Record<string, number>>} byGroup
 */
export function groupStockValue(brand, rows, byGroup) {
  let v = 0;
  for (const g of new Set(rows.map((r) => r.group))) v += byGroup[groupStockKey(brand, g)] ?? 0;
  return Math.round(v * 100) / 100;
}

/** VP vrednost celog lagera brenda. @param {string} brand @param {Readonly<Record<string, number>>} byGroup */
export function brandStockValue(brand, byGroup) {
  let v = 0;
  const prefix = `${brand}|`;
  for (const [k, x] of Object.entries(byGroup)) if (k.startsWith(prefix)) v += x;
  return Math.round(v * 100) / 100;
}
