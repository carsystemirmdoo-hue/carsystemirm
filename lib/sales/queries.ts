import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, lte, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  articles,
  customers,
  invoiceLines,
  invoices,
  salespeople,
} from "@/db/schema";
import { seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { loadAssignedCustomerIds } from "@/lib/authz/user-repository";
import type { PortalUser } from "@/lib/authz/session";
import { effectiveInvoiceCondition } from "@/lib/ledger/effective-invoice";
import { SALES_LINES_LIMIT } from "@/lib/sales/limits";
import { articleGroupKeys } from "@/lib/sales/article-groups";
import { groupLabel } from "@/lib/sales/articleCategory.mjs";
import { brandPrefixesForPostgres } from "@/lib/procurement/suggest.mjs";
import {
  PHYSICAL_RETURN_KINDS,
  VALUE_CORRECTION_KINDS,
} from "@/lib/sales/totals.mjs";

export interface SalesFilter {
  from?: string | null;
  to?: string | null;
  customerId?: string | null;
  salespersonId?: string | null;
  /** Dodela kupca: ID komercijaliste ili `"bez"` (kupci bez dodele). */
  assignedTo?: string | null;
  articleId?: string | null;
  productGroup?: string | null;
  /** Brend artikla (isto pravilo kao Lager lista i Nabavka: `brandOf`). */
  brand?: string | null;
  /** Analitika, izbor grupa/podgrupa/artikala: samo stavke ovih artikala (prazan spisak = ništa). */
  articleIds?: readonly string[] | null;
  /** Samo negativne stavke (povrati, korekcije, nerazvrstano) — za listu na ekranu Povrati. */
  onlyNegative?: boolean;
}

export interface SalesLine {
  invoiceId: string;
  invoiceNumber: string;
  issuedOn: string;
  documentKind: string;
  sourceDocumentType: string | null;
  customerId: string;
  customerName: string;
  salespersonId: string | null;
  salespersonName: string | null;
  articleId: string | null;
  articleCode: string;
  articleName: string | null;
  productGroup: string | null;
  quantity: number;
  lineAmount: number;
}

/**
 * Opseg kupaca koji korisnik sme da vidi.
 *
 * Vraća `null` kada nema ograničenja. Prazan niz znači „nijedan kupac“ i mora
 * da da prazan rezultat — nikada ceo promet firme.
 */
export async function customerScope(user: PortalUser): Promise<string[] | null> {
  if (seesAllCustomers(user)) return null;
  return loadAssignedCustomerIds(user.id);
}

/**
 * Stavke prometa u opsegu korisnika.
 *
 * Ograničenje se primenjuje u samom upitu, a ne posle učitavanja — tako podaci
 * izvan opsega nikada ne napuste bazu.
 */
export async function loadSalesLines(
  user: PortalUser,
  filter: SalesFilter = {},
  limit = SALES_LINES_LIMIT,
  offset = 0,
): Promise<SalesLine[]> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];

  // Samo dokumenti koji važe za promet — isto pravilo kao `effective_sales_ledger`.
  const conditions = [effectiveInvoiceCondition()];
  conditions.push(...filterConditions(scope, filter));

  const rows = await getDb()
    .select({
      invoiceId: invoices.id,
      invoiceNumber: invoices.number,
      issuedOn: invoices.issuedOn,
      documentKind: invoices.documentKind,
      sourceDocumentType: invoices.sourceDocumentType,
      customerId: invoices.customerId,
      customerName: customers.name,
      salespersonId: invoices.salespersonId,
      // Fakture sa konektora ne nose komercijalistu — tada važi dodela kupca (isto kao u Analitici).
      salespersonName: sql<string | null>`coalesce(${salespeople.name}, ${DODELA_KUPCA})`,
      articleId: invoiceLines.articleId,
      articleCode: invoiceLines.articleCode,
      articleName: articles.name,
      productGroup: articles.productGroup,
      quantity: invoiceLines.quantity,
      lineAmount: invoiceLines.lineAmount,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(salespeople, eq(salespeople.id, invoices.salespersonId))
    .leftJoin(articles, eq(articles.id, invoiceLines.articleId))
    .where(and(...conditions))
    // ID na kraju: bez njega bi stavke iste fakture mogle da se ponove ili nestanu između strana.
    .orderBy(desc(invoices.issuedOn), asc(invoices.number), asc(invoiceLines.id))
    .limit(limit)
    .offset(offset);

  return rows.map((row) => ({
    ...row,
    quantity: Number(row.quantity),
    lineAmount: Number(row.lineAmount),
  }));
}

/**
 * Uslovi filtera i opsega — ISTI za stavke i za agregate, da zbir na ekranu
 * uvek odgovara skupu iz kog su izvučeni redovi.
 */
/*
 * Brend stavke u SQL-u — isto pravilo kao `brandOf` (lib/procurement/suggest.mjs):
 * upisan brend artikla ide kroz iste prefikse („BASLAC“ = „Baslac“), inače prefiks
 * naziva (artikal iz šifarnika, a za nepovezanu stavku opis sa fakture), inače „Ostalo“.
 * Prevod regeksa: `brandPrefixesForPostgres`.
 */
const brandText = (e: SQL) => sql`upper(replace(btrim(${e}), '.', ' '))`;
function brandPrefixCase(e: SQL) {
  const whens = brandPrefixesForPostgres().map(([re, b]) => sql`WHEN ${brandText(e)} ~ ${re} THEN ${b}`);
  return sql`(CASE ${sql.join(whens, sql` `)} ELSE NULL END)`;
}
export const BRAND_SQL = sql<string>`coalesce(
  CASE WHEN nullif(btrim(${articles.brand}), '') IS NOT NULL
       THEN coalesce(${brandPrefixCase(sql`${articles.brand}`)}, btrim(${articles.brand})) END,
  ${brandPrefixCase(sql`coalesce(${articles.name}, ${invoiceLines.description}, '')`)},
  'Ostalo')`;

function filterConditions(scope: string[] | null, filter: SalesFilter): SQL[] {
  const conditions: SQL[] = [];
  if (scope !== null) conditions.push(inArray(invoices.customerId, scope));
  if (filter.from) conditions.push(gte(invoices.issuedOn, filter.from));
  if (filter.to) conditions.push(lte(invoices.issuedOn, filter.to));
  if (filter.customerId) conditions.push(eq(invoices.customerId, filter.customerId));
  if (filter.salespersonId)
    conditions.push(eq(invoices.salespersonId, filter.salespersonId));
  if (filter.assignedTo === "bez")
    conditions.push(sql`NOT EXISTS (SELECT 1 FROM customer_assignments ca WHERE ca.customer_id = ${invoices.customerId})`);
  else if (filter.assignedTo)
    conditions.push(sql`EXISTS (SELECT 1 FROM customer_assignments ca WHERE ca.customer_id = ${invoices.customerId} AND ca.user_id = ${filter.assignedTo}::uuid)`);
  if (filter.articleId) conditions.push(eq(invoiceLines.articleId, filter.articleId));
  if (filter.productGroup)
    conditions.push(eq(articles.productGroup, filter.productGroup));
  if (filter.brand) conditions.push(sql`${BRAND_SQL} = ${filter.brand}`);
  if (filter.articleIds)
    conditions.push(
      filter.articleIds.length
        ? sql`${invoiceLines.articleId} IN (${sql.join(filter.articleIds.map((id) => sql`${id}::uuid`), sql`, `)})`
        : sql`false`,
    );
  if (filter.onlyNegative) conditions.push(lt(invoiceLines.lineAmount, "0"));
  return conditions;
}

/** Zbirovi u istom obliku kao `summarize()` iz `totals.mjs`, plus brojači. */
export interface SalesSummary {
  gross: number;
  /**
   * Vrednost prodatog po VP ceni PRE rabata (količina × jedinična cena, samo pozitivne
   * stavke). Odobren rabat = listValue − gross. Na svim uvezenim stavkama važi
   * iznos = količina × cena × (1 − rabat), pa je ovo isti račun kao na fakturi.
   */
  listValue: number;
  returnValue: number;
  returnedQuantity: number;
  /** Prodata količina umanjena za fizičke povrate (korekcije vrednosti ne menjaju količinu). */
  quantity: number;
  correctionValue: number;
  unknownNegativeValue: number;
  unknownNegativeCount: number;
  net: number;
  invoiceCount: number;
  /** Broj različitih kupaca (po artiklu: koliko radionica ga uzima). */
  customerCount: number;
  lineCount: number;
  negativeLineCount: number;
  /** Stavke sa upisanim komercijalistom (PDF uvoz ga ne nosi). */
  linesWithSalesperson: number;
  firstIssuedOn: string | null;
  lastIssuedOn: string | null;
}

export interface SalesBreakdownRow extends SalesSummary {
  key: string;
  label: string;
  /** Za prikaz po kupcu: ID za drill-down. */
  customerId: string | null;
  /** Prikaz po artiklu: jedinica mere artikla (količina se sabira samo u istoj JM). */
  unit?: string | null;
}

/** `podgrupe`: grupa › brend (ključ „abrazivi|C.A.R.FIT“), za razvijenu grupu u Analitici. */
export type SalesBreakdownView = "kupci" | "komercijalisti" | "brendovi" | "artikli" | "grupe" | "podgrupe" | TimeView;

/** Prikazi kroz vreme (datum izdavanja fakture); ređaju se hronološki, ne po iznosu. */
export type TimeView = "dani" | "meseci" | "godine";
export const TIME_VIEWS: readonly TimeView[] = ["dani", "meseci", "godine"];

const listaVrsta = (vrste: readonly string[]) =>
  sql.join(vrste.map((v) => sql`${v}`), sql`, `);

/**
 * Agregati nad CELIM filtriranim skupom, u bazi — bez granice broja stavki.
 *
 * Razvrstavanje je isto kao u `summarize()`: pozitivan iznos je bruto;
 * negativan je povrat (fizički povrat), korekcija ili nerazvrstan, isključivo
 * po vrsti dokumenta. Sume su `numeric` u bazi, zaokruživanje na 2 decimale
 * tek na kraju.
 */
function agregatPolja() {
  const iznos = sql`${invoiceLines.lineAmount}`;
  const vrsta = sql`${invoices.documentKind}::text`;
  const povrat = sql`(${iznos} < 0 AND ${vrsta} IN (${listaVrsta(PHYSICAL_RETURN_KINDS)}))`;
  const korekcija = sql`(${iznos} < 0 AND ${vrsta} IN (${listaVrsta(VALUE_CORRECTION_KINDS)}))`;
  const nerazvrstano = sql`(${iznos} < 0 AND NOT ${povrat} AND NOT ${korekcija})`;
  return {
    gross: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${iznos} >= 0), 0), 2)`,
    listValue: sql<string>`round(coalesce(sum(${invoiceLines.quantity} * ${invoiceLines.unitPrice}) FILTER (WHERE ${iznos} >= 0), 0), 2)`,
    returnValue: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${povrat}), 0), 2)`,
    returnedQuantity: sql<string>`round(coalesce(sum(${invoiceLines.quantity}) FILTER (WHERE ${povrat}), 0), 3)`,
    quantity: sql<string>`round(coalesce(sum(${invoiceLines.quantity}) FILTER (WHERE ${iznos} >= 0 OR ${povrat}), 0), 3)`,
    correctionValue: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${korekcija}), 0), 2)`,
    unknownNegativeValue: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${nerazvrstano}), 0), 2)`,
    unknownNegativeCount: sql<number>`(count(*) FILTER (WHERE ${nerazvrstano}))::int`,
    net: sql<string>`round(coalesce(sum(${iznos}), 0), 2)`,
    invoiceCount: sql<number>`count(DISTINCT ${invoices.id})::int`,
    customerCount: sql<number>`count(DISTINCT ${invoices.customerId})::int`,
    lineCount: sql<number>`count(*)::int`,
    negativeLineCount: sql<number>`(count(*) FILTER (WHERE ${iznos} < 0))::int`,
    linesWithSalesperson: sql<number>`(count(*) FILTER (WHERE ${invoices.salespersonId} IS NOT NULL))::int`,
    firstIssuedOn: sql<string | null>`min(${invoices.issuedOn})::text`,
    lastIssuedOn: sql<string | null>`max(${invoices.issuedOn})::text`,
  };
}

function uBrojeve<T extends Record<string, unknown>>(row: T): SalesSummary {
  return {
    gross: Number(row.gross),
    listValue: Number(row.listValue),
    returnValue: Number(row.returnValue),
    returnedQuantity: Number(row.returnedQuantity),
    quantity: Number(row.quantity ?? 0),
    correctionValue: Number(row.correctionValue),
    unknownNegativeValue: Number(row.unknownNegativeValue),
    unknownNegativeCount: Number(row.unknownNegativeCount),
    net: Number(row.net),
    invoiceCount: Number(row.invoiceCount),
    customerCount: Number(row.customerCount ?? 0),
    lineCount: Number(row.lineCount),
    negativeLineCount: Number(row.negativeLineCount),
    linesWithSalesperson: Number(row.linesWithSalesperson),
    firstIssuedOn: (row.firstIssuedOn as string | null) ?? null,
    lastIssuedOn: (row.lastIssuedOn as string | null) ?? null,
  };
}

const PRAZAN_ZBIR: SalesSummary = {
  gross: 0, listValue: 0, returnValue: 0, returnedQuantity: 0, quantity: 0, correctionValue: 0,
  unknownNegativeValue: 0, unknownNegativeCount: 0, net: 0, invoiceCount: 0, customerCount: 0,
  lineCount: 0, negativeLineCount: 0, linesWithSalesperson: 0,
  firstIssuedOn: null, lastIssuedOn: null,
};

/** Ukupni zbirovi filtriranog skupa — nezavisni od granice prikaza stavki. */
export async function loadSalesSummary(
  user: PortalUser,
  filter: SalesFilter = {},
): Promise<SalesSummary> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return { ...PRAZAN_ZBIR };

  // Samo dokumenti koji važe za promet — isto pravilo kao `effective_sales_ledger`.
  const conditions = [effectiveInvoiceCondition()];
  conditions.push(...filterConditions(scope, filter));

  const [row] = await getDb()
    .select(agregatPolja())
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(salespeople, eq(salespeople.id, invoices.salespersonId))
    .leftJoin(articles, eq(articles.id, invoiceLines.articleId))
    .where(and(...conditions));
  return row ? uBrojeve(row) : { ...PRAZAN_ZBIR };
}

/**
 * Zbirovi po kupcu, komercijalisti, artiklu ili grupi — nad celim skupom.
 * Redosled: neto opadajuće (kao `summarizeBy`), pa naziv.
 */
/** Imena komercijalista kojima je kupac fakture dodeljen, abecedno. */
const DODELA_KUPCA = sql`(SELECT string_agg(u.name, ', ' ORDER BY u.name)
   FROM customer_assignments ca JOIN users u ON u.id = ca.user_id
  WHERE ca.customer_id = customers.id)`;

export async function loadSalesBreakdown(
  user: PortalUser,
  filter: SalesFilter,
  view: SalesBreakdownView,
): Promise<SalesBreakdownRow[]> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];

  // Samo dokumenti koji važe za promet — isto pravilo kao `effective_sales_ledger`.
  const conditions = [effectiveInvoiceCondition()];
  conditions.push(...filterConditions(scope, filter));

  const groupKeys =
    view === "grupe" || view === "podgrupe" ? JSON.stringify(await articleGroupKeys(view)) : "{}";
  const kljuc: Record<SalesBreakdownView, { key: SQL<string>; label: SQL<string>; customerId: SQL<string | null> }> = {
    kupci: {
      key: sql<string>`${customers.id}::text`,
      label: sql<string>`${customers.name}`,
      customerId: sql<string | null>`${customers.id}::text`,
    },
    /*
     * Komercijalista sa fakture, a kada ga faktura nema (uvoz iz BizniSofta ga
     * danas ne nosi) — komercijalisti kojima je kupac DODELJEN. Kupac sa dva
     * komercijaliste ide u jednu grupu („A, B"), pa se promet ne broji dvaput i
     * zbir ostaje promet firme. Bez ovoga je sve stajalo pod „Bez komercijaliste".
     * Pune kolone (`customers.id`): u podupitu bi kratko ime vezalo `ca`.
     */
    komercijalisti: {
      key: sql<string>`coalesce(${salespeople.name}, ${DODELA_KUPCA}, 'Bez dodele')`,
      label: sql<string>`coalesce(${salespeople.name}, ${DODELA_KUPCA}, 'Bez dodele')`,
      customerId: sql<string | null>`NULL::text`,
    },
    brendovi: {
      key: BRAND_SQL,
      label: BRAND_SQL,
      customerId: sql<string | null>`NULL::text`,
    },
    // Ključ je ID artikla (izbor u Analitici); stavka bez veze sa artiklom ostaje po šifri.
    artikli: {
      key: sql<string>`coalesce(${invoiceLines.articleId}::text, 'sifra:' || ${invoiceLines.articleCode})`,
      label: sql<string>`trim(${invoiceLines.articleCode} || ' · ' || coalesce(${articles.name}, ''))`,
      customerId: sql<string | null>`NULL::text`,
    },
    // Grupa = kategorija sajta (BizniSoft grupe su prazne) — `article-groups.ts`; oznaka posle upita.
    grupe: {
      key: sql<string>`coalesce(${groupKeys}::jsonb ->> ${invoiceLines.articleId}::text, 'nerazvrstano')`,
      label: sql<string>`''`,
      customerId: sql<string | null>`NULL::text`,
    },
    podgrupe: {
      key: sql<string>`coalesce(${groupKeys}::jsonb ->> ${invoiceLines.articleId}::text, 'nerazvrstano|Ostalo')`,
      label: sql<string>`''`,
      customerId: sql<string | null>`NULL::text`,
    },
    // Ključ je ISO (sortira se hronološki), oznaka u obliku ostatka portala.
    dani: {
      key: sql<string>`to_char(${invoices.issuedOn}, 'YYYY-MM-DD')`,
      label: sql<string>`to_char(${invoices.issuedOn}, 'DD/MM/YYYY')`,
      customerId: sql<string | null>`NULL::text`,
    },
    meseci: {
      key: sql<string>`to_char(${invoices.issuedOn}, 'YYYY-MM')`,
      label: sql<string>`to_char(${invoices.issuedOn}, 'MM/YYYY')`,
      customerId: sql<string | null>`NULL::text`,
    },
    godine: {
      key: sql<string>`to_char(${invoices.issuedOn}, 'YYYY')`,
      label: sql<string>`to_char(${invoices.issuedOn}, 'YYYY')`,
      customerId: sql<string | null>`NULL::text`,
    },
  };
  const k = kljuc[view];

  const rows = await getDb()
    .select({ key: k.key, label: k.label, customerId: k.customerId, unit: sql<string | null>`max(${articles.unit})`, ...agregatPolja() })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(salespeople, eq(salespeople.id, invoices.salespersonId))
    .leftJoin(articles, eq(articles.id, invoiceLines.articleId))
    .where(and(...conditions))
    .groupBy(sql`1, 2, 3`)
    .orderBy(
      ...((TIME_VIEWS as readonly string[]).includes(view)
        ? [sql`1 DESC`]
        : [sql`round(coalesce(sum(${invoiceLines.lineAmount}), 0), 2) DESC`, sql`2`]),
    );

  return rows.map((row) => ({
    key: String(row.key),
    label:
      view === "grupe"
        ? groupLabel(String(row.key))
        : view === "podgrupe"
          ? String(row.key).split("|").slice(1).join("|")
          : String(row.label),
    customerId: (row.customerId as string | null) ?? null,
    unit: view === "artikli" ? ((row.unit as string | null) ?? null) : null,
    ...uBrojeve(row),
  }));
}

/** Da li uopšte postoji ijedna uvezena faktura — razlikuje „prazno“ od „nije povezano“. */
export async function hasImportedInvoices(): Promise<boolean> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(invoices)
    .limit(1);
  return (row?.count ?? 0) > 0;
}

/** Kupci u opsegu korisnika, za filtere i liste. */
export async function loadScopedCustomers(user: PortalUser) {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];
  return getDb()
    .select({
      id: customers.id,
      pib: customers.pib,
      name: customers.name,
      city: customers.city,
      active: customers.active,
    })
    .from(customers)
    .where(scope !== null ? inArray(customers.id, scope) : undefined)
    .orderBy(asc(customers.name));
}

export async function loadSalespeople() {
  return getDb()
    .select({ id: salespeople.id, name: salespeople.name })
    .from(salespeople)
    .orderBy(asc(salespeople.name));
}

export async function loadProductGroups() {
  const rows = await getDb()
    .selectDistinct({ productGroup: articles.productGroup })
    .from(articles);
  return rows
    .map((row) => row.productGroup)
    .filter((group): group is string => Boolean(group))
    .sort((a, b) => a.localeCompare(b, "sr-Latn"));
}

/** Stavke jedne fakture — poslednji nivo drill-down-a. */
export async function loadInvoiceDetail(user: PortalUser, invoiceId: string) {
  const scope = await customerScope(user);

  const [invoice] = await getDb()
    .select({
      id: invoices.id,
      number: invoices.number,
      year: invoices.year,
      issuedOn: invoices.issuedOn,
      documentKind: invoices.documentKind,
      sourceDocumentType: invoices.sourceDocumentType,
      customerId: invoices.customerId,
      customerName: customers.name,
      customerPib: customers.pib,
      // Fakture sa konektora ne nose komercijalistu — tada važi dodela kupca (isto kao u Analitici).
      salespersonName: sql<string | null>`coalesce(${salespeople.name}, ${DODELA_KUPCA})`,
      netAmount: invoices.netAmount,
      totalAmount: invoices.totalAmount,
    })
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(salespeople, eq(salespeople.id, invoices.salespersonId))
    .where(eq(invoices.id, invoiceId))
    .limit(1);

  if (!invoice) return null;
  // Ista provera opsega kao i svuda: tuđa faktura se ne otvara ni direktnim ID-om.
  if (scope !== null && !scope.includes(invoice.customerId)) return null;

  const lines = await getDb()
    .select({
      lineNumber: invoiceLines.lineNumber,
      articleCode: invoiceLines.articleCode,
      description: invoiceLines.description,
      quantity: invoiceLines.quantity,
      unitPrice: invoiceLines.unitPrice,
      discountPercent: invoiceLines.discountPercent,
      lineAmount: invoiceLines.lineAmount,
    })
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(asc(invoiceLines.lineNumber));

  return { invoice, lines };
}

/**
 * Zbirovi po danu × komercijalista × kupac za poređenje po godinama (2026-12-01).
 *
 * Komercijalista je isto pravilo kao „Po komercijalisti“ u Analitici: sa fakture, a bez
 * njega po DANAŠNJOJ dodeli kupca — pa se i stare godine pripisuju današnjem komercijalisti.
 * Oko 2.100 faktura godišnje daje nekoliko hiljada redova; sve ostalo računa `yearOverYear`.
 */
export async function loadSalesDays(
  user: PortalUser,
  filter: Pick<SalesFilter, "from" | "to"> = {},
): Promise<{ day: string; rep: string; customerId: string; customerName: string; net: number; gross: number; listValue: number }[]> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];
  const conditions = [effectiveInvoiceCondition(), ...filterConditions(scope, filter)];
  const iznos = sql`${invoiceLines.lineAmount}`;
  const rows = await getDb()
    .select({
      day: sql<string>`${invoices.issuedOn}::text`,
      rep: sql<string>`coalesce(${salespeople.name}, ${DODELA_KUPCA}, 'Bez dodele')`,
      customerId: sql<string>`${customers.id}::text`,
      customerName: customers.name,
      net: sql<string>`round(coalesce(sum(${iznos}), 0), 2)`,
      gross: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${iznos} >= 0), 0), 2)`,
      listValue: sql<string>`round(coalesce(sum(${invoiceLines.quantity} * ${invoiceLines.unitPrice}) FILTER (WHERE ${iznos} >= 0), 0), 2)`,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(salespeople, eq(salespeople.id, invoices.salespersonId))
    .where(and(...conditions))
    .groupBy(sql`1, 2, 3, 4`);
  return rows.map((r) => ({
    day: String(r.day),
    rep: String(r.rep),
    customerId: String(r.customerId),
    customerName: String(r.customerName ?? ""),
    net: Number(r.net),
    gross: Number(r.gross),
    listValue: Number(r.listValue),
  }));
}

/**
 * Prodaja (neto, bez PDV-a) i fakturisano (sa PDV-om) po danu, u opsegu korisnika, za ekran
 * „Prodaja i naplata po mesecu“. Zbir je u bazi: najviše jedan red po danu.
 */
export async function loadSalesAndInvoicedDays(
  user: PortalUser,
  { from, to, assignedTo = null }: { from: string; to: string; assignedTo?: string | null },
): Promise<{ day: string; net: number; invoiced: number }[]> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];
  const uslovi = and(effectiveInvoiceCondition(), ...filterConditions(scope, { from, to, assignedTo }));
  const db = getDb();
  const [net, invoiced] = await Promise.all([
    db
      .select({ day: sql<string>`${invoices.issuedOn}::text`, amount: sql<string>`round(coalesce(sum(${invoiceLines.lineAmount}), 0), 2)` })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(uslovi)
      .groupBy(sql`1`),
    db
      .select({ day: sql<string>`${invoices.issuedOn}::text`, amount: sql<string>`round(coalesce(sum(${invoices.totalAmount}), 0), 2)` })
      .from(invoices)
      .where(uslovi)
      .groupBy(sql`1`),
  ]);
  const days = new Map<string, { day: string; net: number; invoiced: number }>();
  const row = (day: string) => days.get(day) ?? days.set(day, { day, net: 0, invoiced: 0 }).get(day)!;
  for (const r of net) row(String(r.day)).net = Number(r.amount);
  for (const r of invoiced) row(String(r.day)).invoiced = Number(r.amount);
  return [...days.values()];
}

/**
 * Promet kupaca po mesecu izabranog perioda i zbir istog perioda prethodne godine
 * (`customerMonths.mjs`). Komercijalista dobija samo svoje kupce (`customerScope`); ko vidi sve
 * može da suzi na kupce jednog komercijaliste (`assignedTo`).
 */
export async function loadCustomerMonths(
  user: PortalUser,
  { from, to, previous, assignedTo = null }: { from: string; to: string; previous: { from: string; to: string }; assignedTo?: string | null },
): Promise<{ customerId: string; name: string; month: string | null; current: number; previous: number }[]> {
  const scope = await customerScope(user);
  if (scope !== null && scope.length === 0) return [];
  const db = getDb();
  const query = (range: { from: string; to: string }, byMonth: boolean) =>
    db
      .select({
        customerId: sql<string>`${invoices.customerId}::text`,
        name: sql<string>`coalesce(${customers.name}, '')`,
        month: byMonth ? sql<string>`to_char(${invoices.issuedOn}, 'YYYY-MM')` : sql<string | null>`NULL::text`,
        amount: sql<string>`round(coalesce(sum(${invoiceLines.lineAmount}), 0), 2)`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .innerJoin(customers, eq(customers.id, invoices.customerId))
      .where(and(effectiveInvoiceCondition(), ...filterConditions(scope, { from: range.from, to: range.to, assignedTo })))
      .groupBy(sql`1, 2, 3`);
  const [now, before] = await Promise.all([query({ from, to }, true), query(previous, false)]);
  return [
    ...now.map((r) => ({ customerId: r.customerId, name: String(r.name), month: r.month, current: Number(r.amount), previous: 0 })),
    ...before.map((r) => ({ customerId: r.customerId, name: String(r.name), month: null, current: 0, previous: Number(r.amount) })),
  ];
}

/** Godine za koje portal ima fakture, najnovija prva. */
export async function loadInvoiceYears(): Promise<number[]> {
  const [r] = await getDb()
    .select({ first: sql<string | null>`min(${invoices.issuedOn})::text`, last: sql<string | null>`max(${invoices.issuedOn})::text` })
    .from(invoices);
  if (!r?.first || !r.last) return [];
  const out: number[] = [];
  for (let y = Number(r.last.slice(0, 4)); y >= Number(r.first.slice(0, 4)); y--) out.push(y);
  return out;
}

/**
 * Neto prodaja po komercijalisti i mesecu, izabrana i prethodna godina. Komercijalista je
 * današnja DODELA kupca — isti skup koji on sam vidi, pa su vlasnikov i njegov broj jednaki.
 * Kupac sa dva komercijaliste ulazi kod oba. Tekuća godina: prethodna se seče na isti dan.
 * Samo za korisnike koji vide sve kupce.
 */
export async function loadRepMonths(
  user: PortalUser,
  { year, today }: { year: number; today: string },
): Promise<{ repId: string | null; rep: string; month: number; current: number; previous: number }[]> {
  if (!seesAllCustomers(user)) return [];
  const tekuca = Number(today.slice(0, 4)) === year;
  const dan = sql`${invoices.issuedOn}`;
  const ovaGodina = sql`${dan} >= ${`${year}-01-01`}::date AND ${dan} <= ${tekuca ? today : `${year}-12-31`}::date`;
  const proslaGodina = sql`${dan} < ${`${year}-01-01`}::date AND to_char(${dan}, 'MM-DD') <= ${tekuca ? today.slice(5, 10) : "12-31"}`;
  const iznos = sql`${invoiceLines.lineAmount}`;
  const rows = await getDb()
    .select({
      repId: sql<string | null>`ca.user_id::text`,
      rep: sql<string>`coalesce(u.name, 'Bez komercijaliste')`,
      month: sql<number>`extract(month FROM ${dan})::int`,
      current: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${ovaGodina}), 0), 2)`,
      previous: sql<string>`round(coalesce(sum(${iznos}) FILTER (WHERE ${proslaGodina}), 0), 2)`,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .leftJoin(sql`customer_assignments ca`, sql`ca.customer_id = ${invoices.customerId}`)
    .leftJoin(sql`users u`, sql`u.id = ca.user_id`)
    .where(and(effectiveInvoiceCondition(), ...filterConditions(null, { from: `${year - 1}-01-01`, to: `${year}-12-31` })))
    .groupBy(sql`1, 2, 3`);
  return rows.map((r) => ({ repId: r.repId, rep: String(r.rep), month: Number(r.month), current: Number(r.current), previous: Number(r.previous) }));
}
