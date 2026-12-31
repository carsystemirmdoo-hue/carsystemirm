import Link from "next/link";
import { UnavailableValue } from "@/components/portal/PhaseNotice";
import {
  averageInvoice,
  concentration,
  deltaPercent,
  UNKNOWN_NEGATIVE_LABEL,
} from "@/lib/sales/totals.mjs";
import type {
  SalesBreakdownRow,
  SalesLine,
  SalesSummary,
} from "@/lib/sales/queries";
import { dmy, percent } from "@/lib/ordering/panelFormat.mjs";
import { deltaWhole } from "@/lib/sales/compareRange.mjs";

const MONEY = new Intl.NumberFormat("sr-Latn-RS", {
  maximumFractionDigits: 0,
});
const MONEY2 = new Intl.NumberFormat("sr-Latn-RS", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const QTY = new Intl.NumberFormat("sr-Latn-RS", { maximumFractionDigits: 3 });

/** Zaokruženo na ceo dinar (tabele; valuta je u zaglavlju kolone). */
export function money(value: number | null) {
  return value === null ? "—" : MONEY.format(value);
}

/** Isto, uz oznaku valute — za pokazatelje i rečenice. */
export function moneyRsd(value: number | null) {
  return value === null ? "—" : `${MONEY.format(value)}\u00a0RSD`;
}

export type GroupView = "kupci" | "komercijalisti" | "brendovi" | "artikli" | "grupe" | "dani" | "meseci" | "godine";

/** Najviše stavki u listi na ekranu; zbirovi se računaju nad svim stavkama. */
export const SALES_LINES_DISPLAY = 500;

const GROUP_LABELS: Record<GroupView, string> = {
  kupci: "Kupac",
  komercijalisti: "Komercijalista",
  brendovi: "Brend",
  artikli: "Artikal",
  grupe: "Grupa proizvoda",
  dani: "Dan",
  meseci: "Mesec",
  godine: "Godina",
};

/**
 * Pokazatelji perioda. Svi brojevi dolaze iz agregata nad CELIM filtriranim
 * skupom u bazi (`loadSalesSummary`), ne iz liste stavki prikazane na ekranu.
 */
/** Da li u skupu postoje povrati, korekcije ili nerazvrstane minus stavke. */
export function hasAdjustments(t: SalesSummary) {
  return t.returnValue !== 0 || t.correctionValue !== 0 || t.unknownNegativeValue !== 0;
}

/** Odobren rabat: iznos i prosečan procenat (0–100) na VP vrednost. */
function rebateOf(t: Pick<SalesSummary, "listValue" | "gross">) {
  const amount = Math.max(0, t.listValue - t.gross);
  return { amount, share: t.listValue > 0 ? Math.round((amount / t.listValue) * 1000) / 10 : null };
}

export function SalesTotals({
  totals,
  previous,
  byCustomer,
  alwaysShowAdjustments = false,
  lead = false,
  debts,
  previousLabel = "prethodni period",
}: {
  totals: SalesSummary;
  previous?: SalesSummary | null;
  /** Sa čim se poredi (`compareLabel`), za tekst „u odnosu na …“. */
  previousLabel?: string;
  /** Zbirovi po kupcu (ceo skup) — za koncentraciju top 10. */
  byCustomer: readonly SalesBreakdownRow[];
  /** Povrati i korekcije i kada su nula (strana „Povrati“). */
  alwaysShowAdjustments?: boolean;
  /** Analitika: neto promet prvi i najveći; VP vrednost i koncentracija su uz tabelu. */
  lead?: boolean;
  /**
   * Trenutna dugovanja iz tabele kancelarije (2026-11-11). Nisu vezana za period —
   * to je stanje danas. `undefined` = kartica se ne prikazuje (korisnik ne vidi dugovanja).
   */
  debts?: { total: number; overdue: number; customers: number; checkedAt: string } | null;
}) {
  const invoiceCount = totals.invoiceCount;
  const change = previous ? deltaPercent(totals.net, previous.net) : null;
  const udeo = concentration(byCustomer);
  const rabat = rebateOf(totals);
  // Bez povrata i korekcija „bruto“ (pozitivne stavke) je isto što i neto — ne prikazuje se dva puta.
  const adjustments = alwaysShowAdjustments || hasAdjustments(totals);

  const every = [
    {
      label: "Promet po VP ceni",
      value: moneyRsd(totals.listValue),
      context: "pre rabata (količina × VP cena)",
      tone: "neutral",
    },
    {
      label: "Odobren rabat",
      value: moneyRsd(rabat.amount),
      context: rabat.share === null ? "—" : `prosečno ${percent(rabat.share)} na VP vrednost`,
      tone: "info",
    },
    ...(adjustments
      ? [
          {
            label: "Prodato posle rabata",
            value: moneyRsd(totals.gross),
            context: "zbir pozitivnih stavki",
            tone: "neutral",
          },
          {
            label: "Povrati robe",
            value: moneyRsd(totals.returnValue),
            context: `${MONEY2.format(totals.returnedQuantity)} jedinica vraćeno`,
            tone: "danger",
          },
          {
            label: "Korekcije",
            value: moneyRsd(totals.correctionValue),
            context: "storno, odobrenja, korekcije cene",
            tone: "warning",
          },
        ]
      : []),
    {
      label: "Neto promet",
      value: moneyRsd(totals.net),
      context:
        change === null
          ? "posle rabata, bez PDV-a"
          : `${change > 0 ? "+" : ""}${percent(change)} u odnosu na ${previousLabel}`,
      tone: "success",
    },
    {
      label: "Broj faktura",
      value: MONEY.format(invoiceCount),
      context: "dokumenata u periodu",
      tone: "neutral",
    },
    {
      label: "Prosečna faktura",
      value: moneyRsd(averageInvoice(totals.net, invoiceCount)),
      context: "neto po dokumentu",
      tone: "info",
    },
    {
      label: "Koncentracija top 10",
      value: udeo === null ? "—" : percent(udeo),
      context: "udeo najvećih kupaca",
      tone: "warning",
    },
  ];

  const cards = lead
    ? [...every.filter((c) => c.label === "Neto promet"), ...every.filter((c) => !["Neto promet", "Promet po VP ceni", "Koncentracija top 10"].includes(c.label))]
    : every;

  return (
    <>
      <div className={lead ? "portal-metrics portal-metrics--lead" : "portal-metrics"}>
        {cards.map((card) => (
          <div key={card.label} className="portal-metric" data-tone={card.tone}>
            <span className="portal-metric-label">{card.label}</span>
            <strong className="portal-metric-value">{card.value}</strong>
            <small className="portal-metric-context">{card.context}</small>
          </div>
        ))}
        {debts === undefined ? null : debts === null ? (
          <div className="portal-metric" data-tone="warning">
            <span className="portal-metric-label">Dugovanja danas</span>
            <strong className="portal-metric-value">
              <UnavailableValue note="Tabela dugovanja još nije učitana." />
            </strong>
            <small className="portal-metric-context">
              <Link href="/portal/dugovanja">Otvorite Dugovanja</Link>
            </small>
          </div>
        ) : (
          <Link href="/portal/dugovanja" className="portal-metric" data-tone={debts.overdue > 0 ? "danger" : "success"}>
            <span className="portal-metric-label">Dugovanja danas</span>
            <strong className="portal-metric-value">{moneyRsd(debts.total)}</strong>
            <small className="portal-metric-context">
              dospelo {moneyRsd(debts.overdue)} · {debts.customers} kupaca · tabela kancelarije, provereno {debts.checkedAt.slice(8, 10)}.{debts.checkedAt.slice(5, 7)}. u {debts.checkedAt.slice(11, 16)}
            </small>
          </Link>
        )}
      </div>

      {totals.unknownNegativeCount > 0 ? (
        <p className="portal-permission-ok" role="status">
          {totals.unknownNegativeCount} negativnih stavki u iznosu{" "}
          {moneyRsd(totals.unknownNegativeValue)}: {UNKNOWN_NEGATIVE_LABEL}. Ulaze u
          neto promet, ali se ne pripisuju ni povratu ni korekciji.
        </p>
      ) : null}
    </>
  );
}

const BROJ = new Intl.NumberFormat("sr-Latn-RS");

/** Razlika neta prema periodu poređenja, u dinarima; zelena rast, crvena pad. */
function DiffCell({ value }: { value: number }) {
  const v = Math.round(value);
  const trend = v > 0 ? "up" : v < 0 ? "down" : "flat";
  return (
    <td className="portal-table-number" data-sort-value={String(v)}>
      <span className="sales-delta" data-trend={trend}>{v > 0 ? "+" : v < 0 ? "−" : ""}{MONEY.format(Math.abs(v))}</span>
    </td>
  );
}

/**
 * Ispod cifre: promena (↑11 % / ↓6 %) i iznos iz perioda poređenja, sitno i svetlije.
 * Bez ranijeg iznosa ništa, a uz `showNew` — „novo“ kada je promet tek u ovom periodu.
 */
function Delta({ now, before, label, showNew = false }: { now: number; before: number | null; label: string; showNew?: boolean }) {
  const change = deltaWhole(now, before);
  if (change === null) {
    return showNew && (before === null || before === 0) && now > 0 ? (
      <small className="sales-compare-line">
        <span className="sales-delta" data-trend="new">novo</span>
        <span className="sr-only"> — bez prometa u periodu: {label}</span>
      </small>
    ) : null;
  }
  const size = Math.abs(change) > 999 ? "999+" : String(Math.abs(change));
  const trend = change > 0 ? "up" : change < 0 ? "down" : "flat";
  return (
    <small className="sales-compare-line">
      <span className="sales-delta" data-trend={trend}>
        <span aria-hidden="true">{trend === "up" ? "↑" : trend === "down" ? "↓" : "±"}</span>
        <span className="sr-only">{trend === "up" ? "više za" : trend === "down" ? "manje za" : "isto,"} </span>
        {size} %
      </span>
      <span className="sales-prev">
        <span className="sr-only">{label}: </span>
        {money(before)}
      </span>
    </small>
  );
}

export function SalesBreakdown({
  rows,
  totals,
  view,
  drillDownBase,
  rowHref,
  rowHrefLabel,
  comparison,
  select,
  nested,
  ordering,
  paid,
  labelHref,
}: {
  /** Zbirovi po grupi nad celim skupom (`loadSalesBreakdown`). */
  rows: readonly SalesBreakdownRow[];
  /**
   * Isti prikaz za period poređenja (Analitika, `?poredi=`): mala oznaka promene pored
   * VP vrednosti i neta, iznos iz tog perioda u oblačiću. Bez nje tabela je kao ranije.
   */
  comparison?: { rows: readonly SalesBreakdownRow[]; totals: SalesSummary | null; label: string } | null;
  totals: SalesSummary;
  view: GroupView;
  /** Osnova za drill-down; kada je zadata, red vodi na fakture. */
  drillDownBase?: string;
  /** Kupac → njegovi artikli, brend → artikli brenda (Analitika). */
  rowHref?: (row: SalesBreakdownRow) => string | null;
  rowHrefLabel?: string;
  /** Analitika: kvačica za izbor reda (grupa, podgrupa, artikal) — link koji menja `?izbor=`. */
  select?: { checked: (row: SalesBreakdownRow) => boolean; href: (row: SalesBreakdownRow) => string } | null;
  /** Analitika, artikli: kupci, prosečna mesečna prodaja, lager i meseci zalihe (`loadArticleOrderingFacts`). */
  ordering?: {
    facts: ReadonlyMap<string, { stock: number | null; monthly: number | null; cover: number | null }>;
    showStock: boolean;
    /** `false` za komercijalistu: prosek je samo njegovih kupaca, pa lager ÷ prosek nije pokrivenost. */
    showCover?: boolean;
  } | null;
  /**
   * Analitika, po kupcu i po komercijalisti: naplaćeno (sa PDV-om) u periodu, iz tabela dugovanja.
   * `since` = prvi dan praćenja kada je kasniji od početka perioda.
   */
  paid?: { byKey: ReadonlyMap<string, number>; total: number; since: string | null } | null;
  /** Naziv reda kao veza (komercijalista → njegovi kupci). */
  labelHref?: (row: SalesBreakdownRow) => string | null;
  /** Analitika, grupe: razvijena grupa prikazuje podgrupe (brendove) ispod sebe. */
  nested?: {
    open: (row: SalesBreakdownRow) => boolean;
    toggleHref: (row: SalesBreakdownRow) => string;
    rows: readonly SalesBreakdownRow[];
    earlier?: readonly SalesBreakdownRow[] | null;
  } | null;
}) {
  const grouped = rows;
  const earlierChild = nested?.earlier ? new Map(nested.earlier.map((row) => [row.key, row])) : null;
  const earlier = comparison ? new Map(comparison.rows.map((row) => [row.key, row])) : null;
  const adj = hasAdjustments(totals);
  const showQty = view === "artikli";
  const showOrder = showQty && Boolean(ordering);
  const showStock = showOrder && Boolean(ordering?.showStock);
  const showCover = showStock && ordering?.showCover !== false;
  const showDiff = Boolean(comparison);
  const cols = (adj ? 10 : 6) + (showQty ? 1 : 0) + (showOrder ? 2 : 0) + (showStock ? 1 : 0) + (showCover ? 1 : 0) + (showDiff ? 1 : 0) + (paid ? 1 : 0);
  // Udeo se meri prema celom pozitivnom prometu, a dužina trake prema najvećem redu.
  const positive = rows.reduce((sum, row) => sum + Math.max(0, row.net), 0);
  const largest = rows.reduce((max, row) => Math.max(max, row.net), 0);
  const rebateCell = (t: Pick<SalesSummary, "listValue" | "gross">) => {
    const r = rebateOf(t);
    return (
      <>
        {money(r.amount)}
        {r.share !== null ? <small className="portal-table-sub"> {percent(r.share)}</small> : null}
      </>
    );
  };

  const renderRow = (row: SalesBreakdownRow, child: boolean, open: boolean) => {
    const customerId = view === "kupci" && drillDownBase ? row.customerId : null;
    const before = child ? earlierChild : earlier;
    const checked = select ? select.checked(row) : false;
    return (
      <tr key={row.key} data-sort-attach={child ? "" : undefined} data-child={child ? "" : undefined} data-selected={checked ? "" : undefined}>
        <th scope="row">
          <span className="sales-row-label">
            {select ? (
              <Link
                className="sales-check"
                href={select.href(row)}
                scroll={false}
                role="checkbox"
                aria-checked={checked}
                aria-label={`${checked ? "Isključite" : "Uključite"} „${row.label}“ u izbor`}
              />
            ) : null}
            {nested && !child ? (
              <Link className="sales-toggle" href={nested.toggleHref(row)} scroll={false} aria-expanded={open} aria-label={`${open ? "Skupite" : "Razvijte"} „${row.label}“ po brendu`}>
                {open ? "▾" : "▸"}
              </Link>
            ) : null}
            <span>
              {customerId ? (
                <Link href={`${drillDownBase}?kupac=${customerId}`}>{row.label}</Link>
              ) : labelHref && labelHref(row) ? (
                <Link href={labelHref(row)!}>{row.label}</Link>
              ) : (
                row.label
              )}
              {rowHref && rowHref(row) ? (
                <>
                  {" "}
                  <Link className="portal-table-sub" href={rowHref(row)!}>
                    {rowHrefLabel ?? "artikli"}
                  </Link>
                </>
              ) : null}
            </span>
          </span>
        </th>
        {showQty ? (
          <td className="portal-table-number" data-sort-value={String(row.quantity)}>
            {QTY.format(row.quantity)}
            {row.unit ? <small className="portal-table-sub"> {row.unit.toLowerCase()}</small> : null}
            {before ? (
              <small className="sales-compare-line">
                <span className="sales-prev">{before.get(row.key) ? QTY.format(before.get(row.key)!.quantity) : "—"}</span>
              </small>
            ) : null}
          </td>
        ) : null}
        {showOrder ? (() => {
          const f = ordering!.facts.get(row.key);
          return (
            <>
              <td className="portal-table-number">{MONEY.format(row.customerCount)}</td>
              <td className="portal-table-number" data-sort-value={String(f?.monthly ?? -1)}>{f?.monthly == null ? "—" : QTY.format(f.monthly)}</td>
              {showStock ? (
                <>
                  <td className="portal-table-number" data-sort-value={String(f?.stock ?? -1)}>{f?.stock == null ? "—" : QTY.format(f.stock)}</td>
                  {showCover ? (
                    <td className="portal-table-number" data-sort-value={String(f?.cover ?? 9999)}>
                      {f?.cover == null ? "—" : <span className="sales-cover" data-low={f.cover < 1 ? "" : undefined}>{QTY.format(f.cover)}</span>}
                    </td>
                  ) : null}
                </>
              ) : null}
            </>
          );
        })() : null}
        <td className="portal-table-number">
          {money(row.listValue)}
          {before ? <Delta now={row.listValue} before={before.get(row.key)?.listValue ?? null} label={comparison!.label} /> : null}
        </td>
        <td className="portal-table-number">{rebateCell(row)}</td>
        {adj ? (
          <>
            <td className="portal-table-number">{money(row.gross)}</td>
            <td className="portal-table-number">{money(row.returnValue)}</td>
            <td className="portal-table-number">{money(row.correctionValue)}</td>
            <td className="portal-table-number">
              {row.unknownNegativeValue === 0 ? "—" : money(row.unknownNegativeValue)}
            </td>
          </>
        ) : null}
        <td className="portal-table-number">
          <strong>{money(row.net)}</strong>
          {before ? <Delta now={row.net} before={before.get(row.key)?.net ?? null} label={comparison!.label} showNew /> : null}
        </td>
        {showDiff ? <DiffCell value={before ? row.net - (before.get(row.key)?.net ?? 0) : 0} /> : null}
        {paid ? (
          <td className="portal-table-number" data-sort-value={String(paid.byKey.get(row.key) ?? 0)}>
            {paid.byKey.get(row.key) ? money(paid.byKey.get(row.key)!) : "—"}
          </td>
        ) : null}
        <td className="portal-table-share" data-sort-value={String(row.net)}>
          <span aria-hidden="true"><i style={{ transform: `scaleX(${largest > 0 ? Math.max(0, row.net) / largest : 0})` }} /></span>
          {positive > 0 ? percent(Math.round((Math.max(0, row.net) / positive) * 1000) / 10) : "—"}
        </td>
        <td className="portal-table-number">{MONEY.format(row.invoiceCount)}</td>
      </tr>
    );
  };

  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th scope="col">{GROUP_LABELS[view]}</th>
            {showQty ? <th scope="col">Količina</th> : null}
            {showOrder ? (
              <>
                <th scope="col" title="Broj različitih kupaca u periodu">Kupaca</th>
                <th scope="col" title="Prosečna mesečna količina za poslednjih 6 meseci">Prosek / mes.</th>
              </>
            ) : null}
            {showStock ? (
              <>
                <th scope="col">Lager</th>
                {showCover ? <th scope="col" title="Lager ÷ prosečna mesečna prodaja">Meseci zalihe</th> : null}
              </>
            ) : null}
            <th scope="col">VP vrednost</th>
            <th scope="col">Rabat</th>
            {adj ? (
              <>
                <th scope="col">Prodato</th>
                <th scope="col">Povrati</th>
                <th scope="col">Korekcije</th>
                <th scope="col">Nerazvrstano</th>
              </>
            ) : null}
            <th scope="col">Neto</th>
            {showDiff ? <th scope="col" title={`Neto sada minus neto za ${comparison!.label}; ređanjem se vidi najveći rast i najveći pad`}>Razlika</th> : null}
            {paid ? <th scope="col" title="Uplate iz tabela dugovanja kancelarije, sa PDV-om">Naplaćeno{paid.since ? <small className="portal-table-sub"> od {dmy(paid.since).slice(0, 5)}</small> : null}</th> : null}
            <th scope="col">Udeo</th>
            <th scope="col">Faktura</th>
          </tr>
        </thead>
        <tbody>
          {grouped.flatMap((row) => {
            const open = nested ? nested.open(row) : false;
            const children = open && nested ? nested.rows.filter((c) => c.key.startsWith(`${row.key}|`)) : [];
            return [
              renderRow(row, false, open),
              ...children.map((child) => renderRow(child, true, false)),
            ];
          })}
          {grouped.length === 0 ? (
            <tr>
              <td colSpan={cols}>Nema podataka za izabrane filtere.</td>
            </tr>
          ) : (
            <tr>
              <th scope="row">UKUPNO</th>
              {showQty ? <td className="portal-table-number">—</td> : null}
              {showOrder ? (
                <>
                  <td className="portal-table-number">{MONEY.format(totals.customerCount)}</td>
                  <td className="portal-table-number">—</td>
                </>
              ) : null}
              {showStock ? <td className="portal-table-number">—</td> : null}
              {showCover ? <td className="portal-table-number">—</td> : null}
              <td className="portal-table-number">
                {money(totals.listValue)}
                {comparison?.totals ? <Delta now={totals.listValue} before={comparison.totals.listValue} label={comparison.label} /> : null}
              </td>
              <td className="portal-table-number">{rebateCell(totals)}</td>
              {adj ? (
                <>
                  <td className="portal-table-number">{money(totals.gross)}</td>
                  <td className="portal-table-number">{money(totals.returnValue)}</td>
                  <td className="portal-table-number">{money(totals.correctionValue)}</td>
                  <td className="portal-table-number">{money(totals.unknownNegativeValue)}</td>
                </>
              ) : null}
              <td className="portal-table-number">
                <strong>{money(totals.net)}</strong>
                {comparison?.totals ? <Delta now={totals.net} before={comparison.totals.net} label={comparison.label} /> : null}
              </td>
              {showDiff ? <DiffCell value={comparison?.totals ? totals.net - comparison.totals.net : 0} /> : null}
              {paid ? <td className="portal-table-number"><strong>{money(paid.total)}</strong></td> : null}
              <td />
              <td className="portal-table-number">{MONEY.format(totals.invoiceCount)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Poslednji nivo drill-down-a: pojedinačne stavke faktura. */
export function SalesLines({
  lines,
  totalLines,
  paged = false,
}: {
  /** Lista je jedna strana (Analitika); napomena o granici tada ne važi. */
  paged?: boolean;
  lines: SalesLine[];
  /** Broj stavki u celom filtriranom skupu (iz agregata). */
  totalLines: number;
}) {
  const PRIKAZ = SALES_LINES_DISPLAY;
  return (
    <>
      {!paged && totalLines > Math.min(lines.length, PRIKAZ) ? (
        <p className="portal-data-note">
          Lista prikazuje najnovijih {BROJ.format(Math.min(lines.length, PRIKAZ))}{" "}
          od {BROJ.format(totalLines)} stavki. Zbirovi iznad obuhvataju sve
          stavke; za ostale redove suzite filtere ili preuzmite izvoz.
        </p>
      ) : null}
      <div className="portal-table-wrap">
        <table className="portal-table">
          <thead>
            <tr>
              <th scope="col">Faktura</th>
              <th scope="col">Datum</th>
              <th scope="col">Vrsta</th>
              <th scope="col">Kupac</th>
              <th scope="col">Komercijalista</th>
              <th scope="col">Artikal</th>
              <th scope="col">Količina</th>
              <th scope="col">Iznos</th>
            </tr>
          </thead>
          <tbody>
            {lines.slice(0, PRIKAZ).map((line, index) => (
              <tr key={`${line.invoiceId}-${line.articleCode}-${index}`}>
                <th scope="row">
                  <Link href={`/portal/prodaja/faktura/${line.invoiceId}`}>
                    {line.invoiceNumber}
                  </Link>
                </th>
                <td className="portal-table-nowrap">{dmy(String(line.issuedOn).slice(0, 10))}</td>
                <td>
                  {line.documentKind === "nepoznato" && line.lineAmount < 0 ? (
                    <span className="portal-unavailable">
                      {UNKNOWN_NEGATIVE_LABEL}
                    </span>
                  ) : (
                    (line.sourceDocumentType ?? line.documentKind)
                  )}
                </td>
                <td>{line.customerName}</td>
                <td>{line.salespersonName ?? "—"}</td>
                <td>
                  <strong>{line.articleCode}</strong>
                  <small>{line.articleName ?? ""}</small>
                </td>
                <td className="portal-table-number">
                  {MONEY2.format(line.quantity)}
                </td>
                <td className="portal-table-number">{money(line.lineAmount)}</td>
              </tr>
            ))}
            {lines.length === 0 ? (
              <tr>
                <td colSpan={8}>Nema stavki za izabrane filtere.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Strane spiska stavki; `null` kada sve staje na jednu. */
export function SalesPages({ page, total, size, href }: { page: number; total: number; size: number; href: (page: number) => string }) {
  const pages = Math.ceil(total / size);
  if (pages < 2) return null;
  return (
    <nav className="portal-pages" aria-label="Strane">
      {page > 1 ? <Link className="portal-button" href={href(page - 1)}>← Novije</Link> : <span />}
      <span>{`Strana ${BROJ.format(page)} od ${BROJ.format(pages)}`}</span>
      {page < pages ? <Link className="portal-button" href={href(page + 1)}>Starije →</Link> : <span />}
    </nav>
  );
}

/** Broj strane iz adrese; neispravan je prva. */
export function pageNumber(raw: string | undefined) {
  return Math.max(1, Math.min(10_000, Math.trunc(Number(raw)) || 1));
}

/** Ista adresa, druga strana spiska. Prazan period („sve vreme“) mora da ostane u adresi. */
export function pageLink(path: string, params: Record<string, string | undefined>, page: number) {
  const next = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string" && (e[1] !== "" || e[0] === "from" || e[0] === "to")));
  next.set("strana", String(page));
  return `${path}?${next.toString()}`;
}

/** Stavki po strani. */
export const SALES_LINES_PAGE = 50;

/**
 * Stubići za redove tabele ispod: tamno izabrani period, svetlo period poređenja.
 * Najviše `limit` najvećih redova po netu; dužina je u odnosu na najveći iznos oba perioda.
 */
export function SalesBars({
  rows,
  previous,
  label,
  nowLabel = "neto, izabrani period",
  limit = 10,
}: {
  rows: readonly SalesBreakdownRow[];
  previous?: readonly SalesBreakdownRow[] | null;
  /** Naziv perioda poređenja (`compareLabel`). */
  label?: string;
  /** Legenda tamnog stubića (Lager na kraju meseca: „VP vrednost, <mesec>“). */
  nowLabel?: string;
  limit?: number;
}) {
  const shown = [...rows].filter((r) => r.net > 0).sort((a, b) => b.net - a.net).slice(0, limit);
  if (shown.length < 2) return null;
  const before = previous ? new Map(previous.map((r) => [r.key, r.net])) : null;
  const max = Math.max(...shown.map((r) => Math.max(r.net, before?.get(r.key) ?? 0)));
  const width = (v: number) => `${max > 0 ? Math.max(0, (v / max) * 100) : 0}%`;
  return (
    <figure className="sales-bars">
      <figcaption>
        <span className="sales-bars-key" data-now="" aria-hidden="true" /> {nowLabel}
        {before ? (
          <>
            <span className="sales-bars-key" aria-hidden="true" /> {label ?? "period poređenja"}
          </>
        ) : null}
        {rows.filter((r) => r.net > 0).length > shown.length ? ` · prikazano ${shown.length} najvećih` : null}
      </figcaption>
      <ul>
        {shown.map((r) => {
          const prev = before?.get(r.key) ?? null;
          return (
            <li key={r.key}>
              <span className="sales-bars-label" title={r.label}>{r.label}</span>
              <span className="sales-bars-track" aria-hidden="true">
                <i data-now="" style={{ width: width(r.net) }} />
                {before ? <i style={{ width: width(prev ?? 0) }} /> : null}
              </span>
              <span className="sales-bars-value">
                {money(r.net)}
                {before ? <small>{prev === null ? "—" : money(prev)}</small> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
