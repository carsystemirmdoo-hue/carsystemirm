import Link from "next/link";
import { Delta, PageHeader } from "@/components/portal/PortalPrimitives";
import { NoInvoicesYet } from "@/features/portal/SalesFilters";
import { can, seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { loadAssignedCustomerIds } from "@/lib/authz/user-repository";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { monthlyOverview, repMonthTable } from "@/lib/sales/monthly.mjs";
import { customerMonthTable, customerPeriod, monthKeys, monthLabel } from "@/lib/sales/customerMonths.mjs";
import { loadCustomerMonths, loadInvoiceYears, loadRepMonths, loadSalesAndInvoicedDays } from "@/lib/sales/queries";
import { collectionsByMonth } from "@/lib/sales-tools/collections.mjs";
import { autoRefreshReceivables, collectionsData } from "@/lib/sales-tools/receivables-service";
import { MonthChart } from "../godine/MonthChart";

export const metadata = { title: "Prodaja i naplata po mesecu" };
export const dynamic = "force-dynamic";

const MESECI = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
const MESECI_KRATKO = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];
const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
const monthEnd = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * Prodaja i naplata po mesecu (2026-12-17, zahtev vlasnika): oba broja u istom redu. Prodaja je
 * ista kao u Analitici; naplata je ista kao na ekranu „Naplata“ (snimci tabela dugovanja).
 *
 * Ko vidi sve kupce dobija i tabelu po komercijalistima i izbor jednog od njih. Komercijalista
 * dobija isti ekran samo za svoje kupce — opseg je u upitima, a `komercijalista` iz adrese mu se
 * ne čita.
 */
type Params = { godina?: string; komercijalista?: string; mesec?: string; od?: string; do?: string };

export default async function MonthlyPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireCapability("view:promet_mesecno", "/portal/analitika/po-mesecima");
  const params = await searchParams;
  const { godina, komercijalista } = params;
  const all = seesAllCustomers(user);
  const today = belgradeDate(new Date());
  const years = await loadInvoiceYears();
  const title = "Prodaja i naplata po mesecu";
  if (!years.length) {
    return (
      <>
        <PageHeader eyebrow="Pregled" title={title} />
        <NoInvoicesYet screen={title} />
      </>
    );
  }
  const year = years.find((y) => String(y) === godina) ?? years[0];
  const showPaid = can(user, "view:dugovanja");
  const refreshProblem = showPaid ? await autoRefreshReceivables(user.id) : null;
  const repRows = all ? await loadRepMonths(user, { year, today }) : [];
  const lastMonth = Number(today.slice(0, 4)) === year ? Number(today.slice(5, 7)) : 12;
  const reps = repMonthTable(repRows, Array.from({ length: lastMonth }, (_, i) => i + 1));
  const rep = reps.find((r) => r.repId !== null && r.repId === komercijalista) ?? null;
  const onlyCustomers = rep?.repId ? await loadAssignedCustomerIds(rep.repId) : undefined;
  // Kupci po mesecima: cela godina, jedan mesec ili od–do, naspram istog perioda prošle godine.
  const period = customerPeriod({ year, today, month: params.mesec, od: params.od, do: params.do });
  const keys = monthKeys(period.from, period.to);
  const [days, data, customerRows] = await Promise.all([
    loadSalesAndInvoicedDays(user, { from: `${year - 1}-01-01`, to: `${year}-12-31`, assignedTo: rep?.repId ?? null }),
    showPaid ? collectionsData(user, { onlyCustomers }) : null,
    loadCustomerMonths(user, { ...period, assignedTo: rep?.repId ?? null }),
  ]);
  const customerTable = customerMonthTable(customerRows, keys);
  const firstDay = data?.firstDay ?? null;
  const collections = data && firstDay ? collectionsByMonth(data.events, data.invoiced, firstDay, today) : [];
  const { months, total } = monthlyOverview(days, collections, { year, today });
  const href = (y: number, r: string | null | undefined) => `/portal/analitika/po-mesecima?godina=${y}${r ? `&komercijalista=${r}` : ""}`;
  // Komercijalista nema Analitiku; njegov detalj meseca je Prodaja (isti opseg kupaca).
  const monthHref = (key: string) =>
    `${can(user, "view:analitika") ? "/portal/analitika?prikaz=kupci&" : "/portal/prodaja?"}from=${key}-01&to=${monthEnd(key)}${rep?.repId ? `&zaduzen=${rep.repId}` : ""}`;

  return (
    <>
      <PageHeader
        eyebrow="Pregled"
        title={title}
        description={`Koliko je prodato i koliko je naplaćeno u svakom mesecu. Prodaja je bez PDV-a, posle rabata; fakturisano i naplaćeno su sa PDV-om.${all ? "" : " Samo Vaši kupci."}`}
        actions={
          <nav className="portal-tabs" aria-label="Godina">
            {years.map((y) => (
              <Link key={y} href={href(y, rep?.repId)} data-active={y === year} aria-current={y === year ? "page" : undefined}>
                {y}
              </Link>
            ))}
          </nav>
        }
      />
      {refreshProblem ? <p className="portal-permission-ok" role="status">{refreshProblem}</p> : null}

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>{year}.{rep ? ` — ${rep.rep}` : all ? " — cela firma" : ""}</h2>
            <p>
              Tekući mesec se poredi sa istim brojem dana prošle godine. Klik na mesec otvara prodaju za taj mesec.
              {showPaid
                ? firstDay
                  ? ` Naplata se prati od ${dm(firstDay)}${firstDay.slice(0, 4)}. — ranije uplate portal nema, pa je tu crtica. Preko 100 % znači da se naplaćuje i stari dug.`
                  : " Tabela dugovanja još nije učitana, pa naplate nema."
                : ""}
            </p>
          </div>
        </div>
        {reps.length > 1 || rep ? (
          <nav className="portal-tabs" aria-label="Komercijalista" style={{ margin: "12px 16px", flexWrap: "wrap" }}>
            <Link href={href(year, null)} data-active={!rep} aria-current={!rep ? "page" : undefined}>Cela firma</Link>
            {reps.filter((r) => r.repId !== null).map((r) => (
              <Link key={r.repId} href={href(year, r.repId)} data-active={r.repId === rep?.repId} aria-current={r.repId === rep?.repId ? "page" : undefined}>
                {r.rep}
              </Link>
            ))}
          </nav>
        ) : null}
        <MonthChart
          labels={MESECI_KRATKO}
          current={{ year, values: MESECI.map((_, i) => months[i]?.net ?? null) }}
          previous={total.previous === null ? null : { year: year - 1, values: MESECI.map((_, i) => months[i]?.previous ?? null) }}
        />
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Mesec</th>
                <th scope="col">Prodaja {year}</th>
                <th scope="col">Prodaja {year - 1}</th>
                <th scope="col">Promena</th>
                <th scope="col">Fakturisano sa PDV-om</th>
                {showPaid ? (
                  <>
                    <th scope="col">Naplaćeno</th>
                    <th scope="col">Naplaćeno / fakturisano</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.key}>
                  <th scope="row" data-sort-value={m.month}>
                    <Link href={monthHref(m.key)}>{MESECI[m.month - 1]}</Link>
                    {m.partial ? <small className="portal-table-sub"> do {dm(today)}</small> : null}
                  </th>
                  <td><strong>{whole(m.net)}</strong></td>
                  <td>{m.previous === null ? "—" : whole(m.previous)}</td>
                  <td>{m.change === null ? "—" : <Delta value={m.change} />}</td>
                  <td>{whole(m.invoiced)}</td>
                  {showPaid ? (
                    <>
                      <td>
                        {m.paid === null ? "—" : <strong>{whole(m.paid)}</strong>}
                        {m.paidFrom ? <small className="portal-table-sub"> od {dm(m.paidFrom)}</small> : null}
                      </td>
                      <td>{m.ratio === null ? "—" : percent(m.ratio)}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Ukupno</th>
                <td><strong>{whole(total.net)}</strong></td>
                <td>{total.previous === null ? "—" : whole(total.previous)}</td>
                <td>{total.change === null ? "—" : <Delta value={total.change} />}</td>
                <td>{whole(total.invoiced)}</td>
                {showPaid ? (
                  <>
                    <td>
                      {total.paid === null ? "—" : <strong>{whole(total.paid)}</strong>}
                      {total.paid !== null && firstDay?.startsWith(String(year)) ? <small className="portal-table-sub"> od {dm(firstDay)}</small> : null}
                    </td>
                    <td>{total.ratio === null ? "—" : percent(total.ratio)}</td>
                  </>
                ) : null}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <CustomersByMonth
        year={year}
        lastMonth={lastMonth}
        repId={rep?.repId ?? null}
        title={rep ? `Kupci — ${rep.rep}` : all ? "Kupci" : "Vaši kupci"}
        period={period}
        keys={keys}
        table={customerTable}
        canExport={can(user, "export:data")}
      />

      {all && reps.length ? (
        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Po komercijalistima</h2>
              <p>
                Gore je {year}, ispod ista prodaja {year - 1}. i promena. Kupci se vode po današnjoj dodeli, i za ranije godine; kupac sa dva
                komercijaliste ulazi kod oba, pa zbir redova može biti veći od ukupnog. Klik na ime prikazuje samo njega.
              </p>
            </div>
          </div>
          <div className="portal-table-wrap">
            <table className="portal-table" data-sort="off">
              <thead>
                <tr>
                  <th scope="col">Komercijalista</th>
                  <th scope="col">Ukupno</th>
                  {[...months].reverse().map((m) => (
                    <th scope="col" key={m.key}>{MESECI_KRATKO[m.month - 1]}{m.partial ? ` do ${dm(today)}` : ""}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {reps.map((r) => (
                  <tr key={r.repId ?? "bez"}>
                    <th scope="row">{r.repId ? <Link href={href(year, r.repId)}>{r.rep}</Link> : r.rep}</th>
                    <RepCell current={r.current} previous={r.previous} change={r.change} />
                    {[...r.cells].reverse().map((c) => (
                      <RepCell key={c.month} current={c.current} previous={c.previous} change={c.change} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <p className="portal-footnote">
        Detaljnije:{" "}
        {can(user, "view:analitika") ? (
          <Link href="/portal/analitika/godine">Prodaja po godinama i komercijalistima</Link>
        ) : (
          <Link href="/portal/prodaja">Prodaja po fakturama</Link>
        )}
        {showPaid ? <> · <Link href="/portal/placanja/naplata">Naplata po danima i komercijalistima</Link></> : null}
      </p>
    </>
  );
}

/** Iznos izabrane godine, ispod prethodna godina i promena. */
function RepCell({ current, previous, change }: { current: number; previous: number; change: number | null }) {
  return (
    <td style={{ whiteSpace: "nowrap" }}>
      <strong>{whole(current)}</strong>
      <small className="portal-table-sub" style={{ display: "block" }}>
        {whole(previous)}
        {change === null ? null : <> <Delta value={change} /></>}
      </small>
    </td>
  );
}

/** Kupci po mesecima izabranog perioda, naspram istog perioda prošle godine, uz izvoz u Excel. */
function CustomersByMonth({
  year,
  lastMonth,
  repId,
  title,
  period,
  keys,
  table,
  canExport,
}: {
  year: number;
  lastMonth: number;
  repId: string | null;
  title: string;
  period: ReturnType<typeof customerPeriod>;
  keys: string[];
  table: ReturnType<typeof customerMonthTable>;
  canExport: boolean;
}) {
  const base = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ godina: String(year), ...(repId ? { komercijalista: repId } : {}), ...extra });
    return q.toString();
  };
  const pageHref = (extra: Record<string, string>) => `/portal/analitika/po-mesecima?${base(extra)}#kupci`;
  const periodParams: Record<string, string> =
    period.kind === "raspon" ? { od: period.from, do: period.to } : period.kind === "mesec" ? { mesec: String(period.month) } : {};
  const months = keys.length > 1;
  return (
    <section className="portal-panel" id="kupci">
      <div className="portal-section-header">
        <div>
          <h2>{title}: {period.label}</h2>
          <p>
            Koliko je svaki kupac kupio u izabranom periodu{months ? " i po mesecima" : ""}, a ispod je isti period prošle godine
            ({period.previousLabel}) i promena. Prodaja je bez PDV-a, posle rabata. Klik na naslov kolone ređa tabelu.
          </p>
        </div>
        {canExport ? (
          <a className="portal-button" href={`/api/portal/izvoz/kupci-po-mesecima?${base(periodParams)}`} download>
            Preuzmite Excel
          </a>
        ) : null}
      </div>
      <nav className="portal-tabs" aria-label="Period" style={{ margin: "12px 16px", flexWrap: "wrap" }}>
        <Link href={pageHref({})} data-active={period.kind === "godina"} aria-current={period.kind === "godina" ? "page" : undefined}>
          Cela {year}.
        </Link>
        {Array.from({ length: lastMonth }, (_, i) => i + 1).map((m) => (
          <Link key={m} href={pageHref({ mesec: String(m) })} data-active={period.month === m} aria-current={period.month === m ? "page" : undefined}>
            {MESECI_KRATKO[m - 1]}
          </Link>
        ))}
      </nav>
      <form method="get" action="/portal/analitika/po-mesecima#kupci" className="portal-inline-form" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end", margin: "0 16px 12px" }}>
        <input type="hidden" name="godina" value={year} />
        {repId ? <input type="hidden" name="komercijalista" value={repId} /> : null}
        <label>
          Od <input type="date" name="od" defaultValue={period.kind === "raspon" ? period.from : ""} required />
        </label>
        <label>
          Do <input type="date" name="do" defaultValue={period.kind === "raspon" ? period.to : ""} required />
        </label>
        <button type="submit" className="portal-button">Prikažite period</button>
      </form>
      <div className="portal-table-wrap">
        <table className="portal-table">
          <thead>
            <tr>
              <th scope="col">Kupac</th>
              <th scope="col">Prodaja</th>
              <th scope="col">Prošle godine</th>
              <th scope="col">Promena</th>
              {months ? keys.map((k) => <th scope="col" key={k}>{monthLabel(k)}</th>) : null}
            </tr>
          </thead>
          <tbody>
            {table.customers.map((c) => (
              <tr key={c.customerId}>
                <th scope="row"><Link href={`/portal/kupci/${c.customerId}`}>{c.name}</Link></th>
                <td data-sort-value={c.total}><strong>{whole(c.total)}</strong></td>
                <td data-sort-value={c.previous}>{whole(c.previous)}</td>
                <td data-sort-value={c.change ?? ""}>{c.change === null ? (c.total > 0 ? "novo" : "—") : <Delta value={c.change} />}</td>
                {months ? c.cells.map((v, i) => <td key={keys[i]} data-sort-value={v}>{v === 0 ? "—" : whole(v)}</td>) : null}
              </tr>
            ))}
            {table.customers.length === 0 ? (
              <tr>
                <td colSpan={4 + (months ? keys.length : 0)}>Nema prodaje u ovom periodu ni u istom periodu prošle godine.</td>
              </tr>
            ) : null}
          </tbody>
          {table.customers.length ? (
            <tfoot>
              <tr>
                <th scope="row">Ukupno ({table.customers.length})</th>
                <td><strong>{whole(table.totals.total)}</strong></td>
                <td>{whole(table.totals.previous)}</td>
                <td>{table.totals.change === null ? "—" : <Delta value={table.totals.change} />}</td>
                {months ? table.totals.cells.map((v, i) => <td key={keys[i]}>{whole(v)}</td>) : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}
