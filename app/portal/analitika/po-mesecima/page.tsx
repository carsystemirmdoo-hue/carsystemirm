import Link from "next/link";
import { Delta, PageHeader } from "@/components/portal/PortalPrimitives";
import { NoInvoicesYet } from "@/features/portal/SalesFilters";
import { can, seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { loadAssignedCustomerIds } from "@/lib/authz/user-repository";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { monthlyOverview, repMonthTable } from "@/lib/sales/monthly.mjs";
import { loadInvoiceYears, loadRepMonths, loadSalesAndInvoicedDays } from "@/lib/sales/queries";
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
export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ godina?: string; komercijalista?: string }> }) {
  const user = await requireCapability("view:promet_mesecno", "/portal/analitika/po-mesecima");
  const { godina, komercijalista } = await searchParams;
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
  const [days, data] = await Promise.all([
    loadSalesAndInvoicedDays(user, { from: `${year - 1}-01-01`, to: `${year}-12-31`, assignedTo: rep?.repId ?? null }),
    showPaid ? collectionsData(user, { onlyCustomers }) : null,
  ]);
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
