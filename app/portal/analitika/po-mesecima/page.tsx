import Link from "next/link";
import { Delta, PageHeader } from "@/components/portal/PortalPrimitives";
import { NoInvoicesYet } from "@/features/portal/SalesFilters";
import { can } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { monthlyOverview } from "@/lib/sales/monthly.mjs";
import { loadInvoiceYears, loadSalesAndInvoicedDays } from "@/lib/sales/queries";
import { collectionsByMonth } from "@/lib/sales-tools/collections.mjs";
import { autoRefreshReceivables, collectionsData } from "@/lib/sales-tools/receivables-service";

export const metadata = { title: "Prodaja i naplata po mesecu" };
export const dynamic = "force-dynamic";

const MESECI = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
const monthEnd = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * Prodaja i naplata po mesecu (2026-12-17, zahtev vlasnika): oba broja u istom redu. Prodaja je
 * ista kao u Analitici; naplata je ista kao na ekranu „Naplata“ (snimci tabela dugovanja).
 */
export default async function MonthlyPage({ searchParams }: { searchParams: Promise<{ godina?: string }> }) {
  const user = await requireCapability("view:analitika", "/portal/analitika/po-mesecima");
  const { godina } = await searchParams;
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
  const [days, data] = await Promise.all([
    loadSalesAndInvoicedDays(user, { from: `${year - 1}-01-01`, to: `${year}-12-31` }),
    showPaid ? collectionsData(user) : null,
  ]);
  const firstDay = data?.firstDay ?? null;
  const collections = data && firstDay ? collectionsByMonth(data.events, data.invoiced, firstDay, today) : [];
  const { months, total } = monthlyOverview(days, collections, { year, today });

  return (
    <>
      <PageHeader
        eyebrow="Pregled"
        title={title}
        description="Koliko je prodato i koliko je naplaćeno u svakom mesecu. Prodaja je bez PDV-a, posle rabata; fakturisano i naplaćeno su sa PDV-om."
        actions={
          <nav className="portal-tabs" aria-label="Godina">
            {years.map((y) => (
              <Link key={y} href={`/portal/analitika/po-mesecima?godina=${y}`} data-active={y === year} aria-current={y === year ? "page" : undefined}>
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
            <h2>{year}.</h2>
            <p>
              Tekući mesec se poredi sa istim brojem dana prošle godine. Klik na mesec otvara prodaju po kupcima za taj mesec.
              {showPaid
                ? firstDay
                  ? ` Naplata se prati od ${dm(firstDay)}${firstDay.slice(0, 4)}. — ranije uplate portal nema, pa je tu crtica. Preko 100 % znači da se naplaćuje i stari dug.`
                  : " Tabela dugovanja još nije učitana, pa naplate nema."
                : ""}
            </p>
          </div>
        </div>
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
                    <Link href={`/portal/analitika?prikaz=kupci&from=${m.key}-01&to=${monthEnd(m.key)}`}>{MESECI[m.month - 1]}</Link>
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

      <p className="portal-footnote">
        Detaljnije: <Link href="/portal/analitika/godine">Prodaja po godinama i komercijalistima</Link>
        {showPaid ? <> · <Link href="/portal/placanja/naplata">Naplata po danima i komercijalistima</Link></> : null}
      </p>
    </>
  );
}
