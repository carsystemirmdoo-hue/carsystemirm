import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import {
  SalesBars,
  SalesBreakdown,
  SalesLines,
  SalesPages,
  SALES_LINES_PAGE,
  pageLink,
  pageNumber,
  SalesTotals,
  type GroupView,
} from "@/features/portal/SalesAnalytics";
import { NoInvoicesYet, SalesFilters } from "@/features/portal/SalesFilters";
import { requireCapability } from "@/lib/authz/session";
import { listSalesReps } from "@/lib/partners/assignment-service";
import { seesAllCustomers } from "@/lib/authz/permissions.mjs";
import {
  hasImportedInvoices,
  loadProductGroups,
  loadSalesBreakdown,
  loadSalesLines,
  loadSalesSummary,
  loadSalespeople,
  loadScopedCustomers,
} from "@/lib/sales/queries";
import { TrendChart } from "@/components/charts/TrendChart";
import { trendMode } from "@/features/portal/trend-modes";
import { danasBeograd, precica } from "@/lib/dates/dmy.mjs";
import { dmy, percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { concentration } from "@/lib/sales/totals.mjs";
import { dayCount, earlierRanges, fillRanges, trendRanges, trendUnit } from "@/lib/sales/trend.mjs";
import type { PortalUser } from "@/lib/authz/session";
import type { SalesFilter } from "@/lib/sales/queries";
import { normalizeSalesFilter } from "@/lib/sales/filterInput.mjs";
import { readPortalPeriod } from "@/lib/portal/period";
import { BRAND_PREFIXES } from "@/lib/procurement/suggest.mjs";
import { type CompareMode, compareLabel, compareRange, parseCompareMode } from "@/lib/sales/compareRange.mjs";
import { groupLabel, parseSelection, selectedArticleIds, serializeSelection, toggleSelection } from "@/lib/sales/articleCategory.mjs";
import { loadArticleGroups } from "@/lib/sales/article-groups";
import { loadArticleOrderingFacts } from "@/lib/sales/article-ordering";
import type { SalesBreakdownRow } from "@/lib/sales/queries";
import { loadAnalyticsPaid, loadCustomerRepKeys } from "@/lib/sales/analytics-paid";
import { paidByKey, paidInRanges } from "@/lib/sales/analyticsPaid.mjs";
import { withVanished, sortRows, type RowOrder } from "@/lib/sales/rowOrder.mjs";

/** Redosled redova uz poređenje: najveći promet, najveći rast ili najveći pad (razlika neta). */
const ORDERS: { key: RowOrder; label: string }[] = [
  { key: "promet", label: "Najveći promet" },
  { key: "rast", label: "Najveći rast" },
  { key: "pad", label: "Najveći pad" },
];

/** Brendovi za filter: isti spisak kao Lager lista i Nabavka, „Ostalo“ na kraju. */
const BRANDS = [...new Set(BRAND_PREFIXES.map(([, b]) => b))]
  .sort((a, b) => a.localeCompare(b, "sr"))
  .concat("Ostalo");

export const metadata = { title: "Analitika" };

export const dynamic = "force-dynamic";

/** Kartice iznad filtera: najčešći pogledi menadžera prodaje. Stavke faktura su van kartica (odluka 2026-12-31), adresa `?prikaz=stavke` i dalje radi. */
const TABS: { key: GroupView | "stavke"; label: string }[] = [
  { key: "brendovi", label: "Izlaznost po brendovima" },
  { key: "kupci", label: "Izlaznost po kupcima" },
  { key: "artikli", label: "Po artiklima" },
  { key: "komercijalisti", label: "Po komercijalistima" },
  { key: "grupe", label: "Po grupama proizvoda" },
];


const VIEWS: { key: GroupView; label: string }[] = [
  { key: "kupci", label: "Po kupcu" },
  { key: "komercijalisti", label: "Po komercijalisti" },
  { key: "brendovi", label: "Po brendu" },
  { key: "artikli", label: "Po artiklu" },
  { key: "grupe", label: "Po grupi proizvoda" },
  { key: "meseci", label: "Po mesecu" },
  { key: "godine", label: "Po godini" },
  { key: "dani", label: "Po danu" },
];

/** Najduži period za prikaz po danu; duži bi dao tabelu od ~1.500 redova. */
const DANI_MAX = 92;

function periodDays(from?: string | null, to?: string | null): number | null {
  if (!from || !to) return null;
  const span = (Date.parse(to) - Date.parse(from)) / 86400000;
  return Number.isFinite(span) && span >= 0 ? span + 1 : null;
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireCapability("view:analitika", "/portal/analitika");
  const params = await searchParams;

  if (!(await hasImportedInvoices())) {
    return (
      <>
        <PageHeader
          eyebrow="Pregled"
          title="Analitika"
          description="Dubinska analiza prometa cele firme: poređenja perioda, kupaca, komercijalista i grupa, sa drill-down do stavki fakture."
        />
        <NoInvoicesYet screen="Analitika" />
      </>
    );
  }

  // Neispravan datum ili ID iz adrese ne sme da obori stranu (B7).
  // Period iz adrese ili zapamćen sa drugog ekrana portala (Kupci, kartica kupca, Prodaja, Analitika).
  const period = await readPortalPeriod(params);
  // Bez izabranog perioda: poslednjih 30 dana, da se odmah vidi i poređenje. „Sve vreme“ ostaje na izbor.
  const last30 = precica("30_dana", danasBeograd());
  const fresh = period.source === "podrazumevano";
  const applied = { ...params, from: fresh ? last30.od : (period.from ?? ""), to: fresh ? last30.do : (period.to ?? "") };
  const filter = normalizeSalesFilter(applied);
  const view = (VIEWS.find((item) => item.key === params.prikaz)?.key ??
    "kupci") as GroupView;
  const showLines = params.prikaz === "stavke";
  const page = pageNumber(params.strana);

  // Sa čim se poredi: isti period prošle godine (podrazumevano) ili neposredno prethodni period.
  const compareMode = parseCompareMode(params.poredi);
  const previousWindow = compareRange(filter.from, filter.to, compareMode);
  const previousLabel = compareLabel(compareMode);
  const timeView = view === "dani" || view === "meseci" || view === "godine";

  // Izbor grupa, podgrupa i artikala (kvačice u tabeli): kartice, grafikon i ostale kartice
  // prikazuju samo izabrano; tabela grupa/artikala ostaje cela, da se izbor vidi i menja.
  const selection = parseSelection(params.izbor);
  const hasSelection = selection.groups.length + selection.subs.length + selection.articles.length > 0;
  const groups = hasSelection || view === "grupe" ? await loadArticleGroups() : null;
  const picked: SalesFilter = hasSelection && groups ? { ...filter, articleIds: selectedArticleIds(selection, groups) } : filter;
  const pickTable = view === "grupe" || view === "artikli";
  const tableFilter = pickTable ? filter : picked;
  const opened = (params.otvori ?? "").split(",").filter(Boolean);
  const showSubs = view === "grupe" && opened.length > 0;
  const span = periodDays(filter.from, filter.to);
  const daysBlocked = view === "dani" && (span === null || span > DANI_MAX);

  // Naplaćeno (tabele dugovanja): linija na grafikonu i kolona po kupcu / komercijalisti.
  const paidPromise = loadAnalyticsPaid(user, picked);
  // Zbirovi nad CELIM filtriranim skupom u bazi; lista stavki je samo prikaz.
  const [
    summary,
    rawRows,
    byCustomer,
    lines,
    trend,
    previous,
    previousRows,
    subRows,
    previousSubRows,
    customers,
    salespeople,
    productGroups,
    ordering,
  ] = await Promise.all([
    loadSalesSummary(user, picked),
    showLines || daysBlocked ? [] : loadSalesBreakdown(user, tableFilter, view),
    view === "kupci" || showLines ? null : loadSalesBreakdown(user, picked, "kupci"),
    showLines ? loadSalesLines(user, picked, SALES_LINES_PAGE, (page - 1) * SALES_LINES_PAGE) : [],
    loadTrend(user, picked, previousWindow, paidPromise),
    previousWindow
      ? loadSalesSummary(user, { ...picked, ...previousWindow })
      : null,
    // Isti prikaz za period poređenja; po danu/mesecu/godini redovi su sami datumi, pa nema para.
    previousWindow && !showLines && !daysBlocked && !timeView
      ? loadSalesBreakdown(user, { ...tableFilter, ...previousWindow }, view)
      : null,
    showSubs ? loadSalesBreakdown(user, filter, "podgrupe") : null,
    showSubs && previousWindow ? loadSalesBreakdown(user, { ...filter, ...previousWindow }, "podgrupe") : null,
    loadScopedCustomers(user),
    seesAllCustomers(user) ? loadSalespeople() : Promise.resolve([]),
    loadProductGroups(),
    view === "artikli" ? loadArticleOrderingFacts(user, filter, todayKey()) : null,
  ]);
  // Filter po dodeli ima smisla samo ko vidi sve kupce.
  const reps = seesAllCustomers(user) ? await listSalesReps() : [];
  const paidData = await paidPromise;

  // Uz poređenje: redovi kojih ove godine nema (pali na nulu) ulaze sa nulom, da se vidi i ceo pad.
  const order: RowOrder = ORDERS.find((o) => o.key === params.redosled)?.key ?? "promet";
  const comparable = Boolean(previousRows) && !timeView && view !== "grupe";
  const rows = comparable ? sortRows(withVanished(rawRows, previousRows ?? []), previousRows ?? [], order) : rawRows;

  // Naplaćeno u periodu po redu tabele: po kupcu (ID) ili po komercijalisti (današnja dodela kupca).
  const paidView = view === "kupci" || view === "komercijalisti";
  const paidPeriod = paidData ? { from: filter.from && filter.from > paidData.firstDay ? filter.from : paidData.firstDay, to: filter.to ?? todayKey() } : null;
  const repKeys = paidData && view === "komercijalisti" ? await loadCustomerRepKeys([...new Set(paidData.events.map((e) => e.customerId).filter((id): id is string => Boolean(id)))]) : null;
  const paid =
    paidData && paidPeriod && paidView && paidPeriod.from <= paidPeriod.to
      ? {
          ...paidByKey(paidData.events, paidPeriod, (id) => (repKeys ? repKeys.get(id) : id), view === "komercijalisti" ? "Bez dodele" : null),
          since: !filter.from || filter.from < paidData.firstDay ? paidData.firstDay : null,
        }
      : null;
  const repByName = new Map(reps.map((r) => [r.name, r.id]));
  const focusedRep = params.zaduzen ? reps.find((r) => r.id === params.zaduzen) ?? null : null;

  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(
      Object.entries(params).filter(
        (e): e is [string, string] => typeof e[1] === "string" && (e[1] !== "" || e[0] === "from" || e[0] === "to"),
      ),
    );
    next.delete("strana");
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
    return `/portal/analitika?${next.toString()}`;
  };
  const selectionHref = (kind: "groups" | "subs" | "articles", value: string) =>
    hrefWith({ izbor: serializeSelection(toggleSelection(selection, kind, value)) || null });
  const rowSelect =
    view === "grupe"
      ? {
          checked: (row: SalesBreakdownRow) => (row.key.includes("|") ? selection.subs.includes(row.key) : selection.groups.includes(row.key)),
          href: (row: SalesBreakdownRow) => selectionHref(row.key.includes("|") ? "subs" : "groups", row.key),
        }
      : view === "artikli"
        ? {
            checked: (row: SalesBreakdownRow) => selection.articles.includes(row.key),
            href: (row: SalesBreakdownRow) => (/^[0-9a-f-]{36}$/i.test(row.key) ? selectionHref("articles", row.key) : hrefWith({})),
          }
        : null;
  const selectionChips = [
    ...selection.groups.map((g) => ({ label: groupLabel(g), href: selectionHref("groups", g) })),
    ...selection.subs.map((k) => ({ label: `${groupLabel(k.split("|")[0])} › ${k.split("|").slice(1).join("|")}`, href: selectionHref("subs", k) })),
    ...selection.articles.map((id) => ({ label: rows.find((r) => r.key === id)?.label ?? "artikal", href: selectionHref("articles", id) })),
  ];

  const share = view === "kupci" && rows.length > 10 ? concentration(rows) : null;
  const topTen = share === null ? "" : ` Deset najvećih čini ${percent(share)} prometa.`;

  return (
    <>
      <PageHeader
        eyebrow="Pregled"
        title="Analitika"
        description="Promet, rabat i fakture za izabrani period."
        actions={<Link href="/portal/analitika/godine" className="portal-button">Prodaja po godinama</Link>}
      />

      <nav className="portal-tabs sales-view-tabs" aria-label="Izlaznost">
        {TABS.map((tab) => {
          const next = new URLSearchParams(
            Object.entries(params).filter(
              (e): e is [string, string] =>
                typeof e[1] === "string" && (e[1] !== "" || e[0] === "from" || e[0] === "to") && e[0] !== "kupac" && e[0] !== "brend" && e[0] !== "strana",
            ),
          );
          next.set("prikaz", tab.key);
          return (
            <Link
              key={tab.key}
              href={`/portal/analitika?${next.toString()}`}
              scroll={false}
              data-active={tab.key === (showLines ? "stavke" : view) ? "true" : undefined}
              aria-current={tab.key === (showLines ? "stavke" : view) ? "page" : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <SalesFilters
        action="/portal/analitika"
        options={{
          customers,
          salespeople,
          reps,
          productGroups,
          brands: BRANDS,
        }}
        applied={{ ...applied, izbor: params.izbor, otvori: params.otvori }}
        view={showLines ? "stavke" : view}
        exportView={showLines ? "stavke" : view}
        salespersonOnInvoices={
          summary.lineCount === 0 || summary.linesWithSalesperson > 0
        }
      />

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Ukupno u periodu</h2>
            <p>
              {previousWindow
                ? `Poređenje sa periodom ${dmy(previousWindow.from)} – ${dmy(previousWindow.to)} (${previousLabel}).`
                : "Zadajte period da bi se prikazalo poređenje."}
            </p>
            <CompareSwitch params={params} mode={compareMode} />
            {selectionChips.length ? (
              <div className="sales-selection" role="group" aria-label="Izabrano">
                <span>Samo izabrano:</span>
                {selectionChips.map((chip) => (
                  <Link key={chip.href} href={chip.href} scroll={false} aria-label={`Uklonite „${chip.label}“ iz izbora`}>
                    {chip.label} <span aria-hidden="true">×</span>
                  </Link>
                ))}
                <Link href={hrefWith({ izbor: null })} scroll={false} className="sales-selection-clear">Poništite izbor</Link>
              </div>
            ) : null}
          </div>
        </div>
        <SalesTotals
          totals={summary}
          previous={previous}
          byCustomer={byCustomer ?? rows}
          lead
          previousLabel={previousLabel}
        />
        {trend ? <TrendChart modes={[trend]} label="Kretanje prometa" legend={{ now: "neto promet", before: previousLabel, paid: "naplaćeno (sa PDV-om)" }} /> : null}
      </section>

      {showLines ? null : <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>
              {VIEWS.find((item) => item.key === view)?.label}
              {focusedRep && view !== "komercijalisti" ? ` — ${focusedRep.name}` : ""}
            </h2>
            {focusedRep && view !== "komercijalisti" ? (
              <p>
                <Link href={hrefWith({ prikaz: "komercijalisti", zaduzen: null })} scroll={false}>← Svi komercijalisti</Link>
                {" · "}
                {view === "kupci" ? (
                  <Link href={hrefWith({ prikaz: "artikli" })} scroll={false}>Artikli kupaca komercijaliste →</Link>
                ) : (
                  <Link href={hrefWith({ prikaz: "kupci" })} scroll={false}>Kupci komercijaliste →</Link>
                )}
              </p>
            ) : null}
            <p>
              {view === "kupci"
                ? "Naziv kupca otvara njegove fakture, a „artikli →“ šta je kupovao." + topTen
                : view === "brendovi"
                  ? "„artikli →“ otvara artikle tog brenda. Rabat je prosečan, na VP vrednost prodatog."
                  : view === "komercijalisti"
                    ? "Klik na ime otvara kupce tog komercijaliste, a „artikli →“ šta su kupovali. Po komercijalisti sa fakture, a kada ga faktura nema — po današnjoj dodeli kupca. Kupac sa dva komercijaliste je u zajedničkoj grupi." +
                      (paid ? " Naplaćeno je sa PDV-om, po današnjoj dodeli kupca." : "")
                    : view === "grupe"
                      ? "Grupe su kategorije sa sajta; ▸ razvija grupu po brendu. Kvačicom izaberite grupe ili brendove — kartice, grafikon i ostale kartice tada pokazuju samo izabrano."
                      : view === "artikli"
                        ? `Kvačicom izaberite artikle — kartice, grafikon i ostale kartice tada pokazuju samo izabrano. Prosek / mes. je za poslednjih 6 meseci${seesAllCustomers(user) ? "" : " i samo za Vaše kupce"}${ordering?.showStock ? `; lager${ordering.showCover ? " i meseci zalihe" : " cele firme"} po lageru od ${ordering.stockDate ? dmy(ordering.stockDate) : "poslednjeg uvoza"}` : ""}.`
                        : daysBlocked
                      ? `Prikaz po danu traži period od najviše ${DANI_MAX} dana — zadajte Od i Do iznad (npr. „Ovaj mesec"). Izvoz radi i za duži period.`
                      : view === "dani" || view === "meseci" || view === "godine"
                        ? "Po datumu izdavanja fakture, od najnovijeg. Dani i meseci bez prometa se ne prikazuju."
                        : "Zbirovi nad celim izabranim periodom."}
              {previousRows && previousWindow
                ? ` Ispod cifre: promena i iznos za ${previousLabel} (${dmy(previousWindow.from)} – ${dmy(previousWindow.to)})`
                : null}
            </p>
            {comparable ? (
              <nav className="sales-compare" aria-label="Redosled">
                <span>Redosled:</span>
                {ORDERS.map((o) => (
                  <Link key={o.key} href={hrefWith({ redosled: o.key === "promet" ? null : o.key })} scroll={false} aria-current={o.key === order ? "true" : undefined}>
                    {o.label}
                  </Link>
                ))}
              </nav>
            ) : null}
          </div>
        </div>
        {daysBlocked || timeView ? null : <SalesBars rows={rows} previous={previousRows} label={previousLabel} />}
        {daysBlocked ? null : (
          <SalesBreakdown
            ordering={ordering}
            paid={paid}
            labelHref={
              view === "komercijalisti"
                ? (row) => (repByName.get(row.key) ? hrefWith({ prikaz: "kupci", zaduzen: repByName.get(row.key)!, komercijalista: null, kupac: null }) : null)
                : undefined
            }
            rows={rows}
            totals={summary}
            view={view}
            drillDownBase="/portal/prodaja"
            rowHref={(row) => {
              // Isti filteri, samo prikaz po artiklu za izabranog kupca ili brend.
              const next = new URLSearchParams(
                Object.entries(params).filter(
                  (e): e is [string, string] =>
                    typeof e[1] === "string" && (e[1] !== "" || e[0] === "from" || e[0] === "to"),
                ),
              );
              next.delete("strana");
              next.set("prikaz", "artikli");
              if (view === "kupci" && row.customerId)
                next.set("kupac", row.customerId);
              else if (view === "brendovi") next.set("brend", row.key);
              else if (view === "komercijalisti" && repByName.get(row.key)) {
                next.set("zaduzen", repByName.get(row.key)!);
                next.delete("komercijalista");
              } else return null;
              return `/portal/analitika?${next.toString()}`;
            }}
            rowHrefLabel="artikli →"
            comparison={previousRows ? { rows: previousRows, totals: previous, label: previousLabel } : null}
            select={rowSelect}
            nested={
              view === "grupe"
                ? {
                    open: (row) => opened.includes(row.key),
                    toggleHref: (row) =>
                      hrefWith({ otvori: (opened.includes(row.key) ? opened.filter((o) => o !== row.key) : [...opened, row.key]).join(",") || null }),
                    rows: subRows ?? [],
                    earlier: previousSubRows,
                  }
                : null
            }
          />
        )}
      </section>}

      {showLines ? (
        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Stavke faktura</h2>
              <p>Najnovije su prve. Broj fakture vodi na ceo dokument.</p>
            </div>
          </div>
          <SalesLines lines={lines} totalLines={summary.lineCount} paged />
          <SalesPages page={page} total={summary.lineCount} size={SALES_LINES_PAGE} href={(n) => pageLink("/portal/analitika", params, n)} />
        </section>
      ) : null}
    </>
  );
}

/** Kretanje neto prometa sa istim filterima kao brojke iznad; `null` kada period ima samo jedan deo. */
async function loadTrend(
  user: PortalUser,
  filter: SalesFilter,
  compared: { from: string; to: string } | null,
  paidPromise: Promise<{ firstDay: string; events: { day: string; amount: number; customerId: string | null }[] } | null>,
) {
  const today = belgradeDate(new Date());
  // Isprekidana linija: isti delovi pomereni na period poređenja (godinu ili period ranije).
  const shift = compared && filter.from ? dayCount(compared.from, filter.from) - 1 : 0;
  const earliest = compared && shift > 0 ? compared.from : filter.from;
  const rows = await loadSalesBreakdown(user, { ...filter, from: earliest }, "dani");
  const days = rows.map((r) => ({ day: r.key, net: r.net, invoiceCount: r.invoiceCount }));
  // Bez prometa u zadatom periodu ostaje ravna linija, da strana ne poskoči pri promeni filtera.
  if (!days.length && !filter.from) return null;
  const first = days.reduce((min, d) => (d.day < min ? d.day : min), today);
  const from = filter.from ?? first;
  // „Ovaj mesec“ i „Ova godina“ traju i posle danas; dani koji nisu došli nisu nula.
  const to = !filter.to || filter.to > today ? today : filter.to;
  if (from > to) return null;
  const unit = trendUnit(from, to);
  const ranges = trendRanges(from, to, unit);
  if (ranges.length < 2) return null;
  const paidData = await paidPromise;
  const paid = paidData && to >= paidData.firstDay ? paidInRanges(paidData.events, ranges, paidData.firstDay) : null;
  const keep = new URLSearchParams();
  for (const [name, value] of [["kupac", filter.customerId], ["komercijalista", filter.salespersonId], ["zaduzen", filter.assignedTo], ["grupa", filter.productGroup], ["brend", filter.brand]] as const)
    if (value) keep.set(name, value);
  return trendMode({
    key: "period",
    name: "Period",
    unit,
    buckets: fillRanges(days, ranges),
    // Po mesecima prva faktura u januaru može biti tek posle praznika; po danima i nedeljama 3 dana.
    before: shift > 0 ? earlierRanges(days, ranges, shift, unit === "mesec" ? 10 : 3) : null,
    paid,
    href: unit === "dan" ? undefined : (b) => `/portal/analitika?from=${b.from}&to=${b.to}${keep.size ? `&${keep.toString()}` : ""}`,
  });
}

/** Izbor „Poredi sa“; čuva sve ostale filtere iz adrese. */
function CompareSwitch({ params, mode }: { params: Record<string, string | undefined>; mode: CompareMode }) {
  const options: { key: CompareMode; label: string }[] = [
    { key: "godina", label: "Isti period prošle godine" },
    { key: "period", label: "Prethodni period" },
  ];
  return (
    <nav className="sales-compare" aria-label="Poredi sa">
      <span>Poredi sa:</span>
      {options.map((option) => {
        const next = new URLSearchParams(
          Object.entries(params).filter(
            (e): e is [string, string] => typeof e[1] === "string" && (e[1] !== "" || e[0] === "from" || e[0] === "to"),
          ),
        );
        next.delete("strana");
        if (option.key === "godina") next.delete("poredi");
        else next.set("poredi", option.key);
        return (
          <Link key={option.key} href={`/portal/analitika?${next.toString()}`} scroll={false} aria-current={option.key === mode ? "true" : undefined}>
            {option.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Današnji datum u Beogradu („YYYY-MM-DD“), za prosek poslednjih 6 meseci. */
function todayKey() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date());
}
