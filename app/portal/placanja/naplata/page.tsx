import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { collectionsByMonth, collectionsSummary } from "@/lib/sales-tools/collections.mjs";
import { autoRefreshReceivables, collectionsData } from "@/lib/sales-tools/receivables-service";

export const metadata = { title: "Naplata" };
export const dynamic = "force-dynamic";

const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
const MESECI = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

const PERIODI = [
  { key: "sve", label: "Od početka praćenja" },
  { key: "mesec", label: "Ovaj mesec" },
  { key: "prosli", label: "Prošli mesec" },
  { key: "30", label: "Poslednjih 30 dana" },
] as const;
type Period = (typeof PERIODI)[number]["key"];

function range(key: Period, today: string, first: string) {
  const month = today.slice(0, 7);
  let from = first;
  let to = today;
  if (key === "mesec") from = `${month}-01`;
  if (key === "30") from = addDays(today, -29);
  if (key === "prosli") {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    from = d.toISOString().slice(0, 10);
    to = addDays(`${month}-01`, -1);
  }
  // Pre prvog snimka tabele dugovanja portal ne zna uplate — period se skraćuje i to se kaže na ekranu.
  return { from: from < first ? first : from, to, clipped: from < first || key === "sve" };
}

/**
 * Naplata (2026-12-01, zahtev vlasnika): koliko je naplaćeno po danu, mesecu i komercijalisti,
 * naspram fakturisanog u istom periodu. Izvor su snimci tabela dugovanja kancelarije od prvog
 * povezivanja (10.11.2026.) — ranije uplate portal ne zna.
 */
export default async function CollectionsPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const user = await requireCapability("view:dugovanja", "/portal/placanja/naplata");
  const { period } = await searchParams;
  const key: Period = PERIODI.find((p) => p.key === period)?.key ?? "sve";
  const refreshProblem = await autoRefreshReceivables(user.id);
  const today = belgradeDate(new Date());
  const data = await collectionsData(user);
  const all = seesAllCustomers(user);

  const header = (
    <PageHeader
      eyebrow="Finansije"
      title="Naplata"
      description={`Uplate prepoznate iz tabela dugovanja kancelarije (faktura nestala ili joj se smanjio ostatak), naspram fakturisanog sa PDV-om.${all ? "" : " Samo Vaši kupci."}`}
      actions={
        <nav className="portal-tabs" aria-label="Period">
          {PERIODI.map((p) => (
            <Link key={p.key} href={p.key === "sve" ? "/portal/placanja/naplata" : `/portal/placanja/naplata?period=${p.key}`} data-active={p.key === key} aria-current={p.key === key ? "page" : undefined}>
              {p.label}
            </Link>
          ))}
        </nav>
      }
    />
  );

  if (!data.firstDay) {
    return (
      <>
        {header}
        <p className="portal-empty">Tabela dugovanja još nije učitana.</p>
      </>
    );
  }

  const { from, to, clipped } = range(key, today, data.firstDay);
  const s = collectionsSummary(data.events, data.invoiced, { from, to });
  const months = collectionsByMonth(data.events, data.invoiced, data.firstDay, today).reverse();
  // Dug na početku (poslednji snimak PRE perioda, ili prvi snimak) i na kraju perioda.
  const before = [...data.debtByDay].filter((d) => d.day < from).pop() ?? data.debtByDay[0];
  const after = [...data.debtByDay].filter((d) => d.day <= to).pop();
  const debtChange = before && after ? after.total - before.total : null;
  const lastInvoiceDay = data.invoiced.map((x) => x.day).sort().pop();

  return (
    <>
      {header}
      {refreshProblem ? <p className="portal-permission-ok" role="status">{refreshProblem}</p> : null}

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>{dm(from)}–{dm(to)}{to.slice(0, 4)}.</h2>
            {clipped ? (
              <p>
                <strong>Portal prati uplate od {dm(data.firstDay)}{data.firstDay.slice(0, 4)}.</strong> — tog dana je prvi put povezana tabela
                dugovanja kancelarije. Uplate pre toga nisu u ovom pregledu, pa „{key === "sve" ? "Od početka praćenja" : "period"}“ počinje tim danom.
              </p>
            ) : null}
            <p>
              Dan uplate je dan kada je kancelarija ažurirala tabelu (posle vikenda se skupi više dana). Nestanak fakture iz tabele
              može biti i storno ili ispravka — iz tabele se to ne razlikuje.
            </p>
          </div>
        </div>
        <div className="portal-metrics">
          <div className="portal-metric" data-tone="success">
            <span className="portal-metric-label">Naplaćeno</span>
            <strong className="portal-metric-value">{whole(s.paid)} RSD</strong>
            <small className="portal-metric-context">{s.payments} uplata · {s.customers} kupaca</small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Fakturisano (sa PDV-om)</span>
            <strong className="portal-metric-value">{whole(s.invoiced)} RSD</strong>
            <small className="portal-metric-context">{lastInvoiceDay ? `fakture uvezene do ${dm(lastInvoiceDay)}` : "nema faktura u periodu"}</small>
          </div>
          <div className="portal-metric" data-tone={s.ratio !== null && s.ratio >= 100 ? "success" : "warning"}>
            <span className="portal-metric-label">Naplaćeno / fakturisano</span>
            <strong className="portal-metric-value">{percent(s.ratio)}</strong>
            <small className="portal-metric-context">preko 100 % = naplaćuje se i stari dug</small>
          </div>
          <div className="portal-metric" data-tone={debtChange !== null && debtChange <= 0 ? "success" : "danger"}>
            <span className="portal-metric-label">Dug u periodu</span>
            <strong className="portal-metric-value">{debtChange === null ? "—" : `${debtChange > 0 ? "+" : ""}${whole(debtChange)} RSD`}</strong>
            <small className="portal-metric-context">{before && after ? `${whole(before.total)} → ${whole(after.total)}` : "—"}</small>
          </div>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po komercijalistima</h2>
            <p>Uplata pripada tabeli u kojoj je faktura bila; fakturisano — tabeli u kojoj je kupac danas. Iznosi u RSD.</p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Komercijalista</th>
                <th scope="col">Naplaćeno</th>
                <th scope="col">Fakturisano</th>
                <th scope="col">Naplaćeno / fakturisano</th>
                <th scope="col">Uplata</th>
                <th scope="col">Kupaca platilo</th>
              </tr>
            </thead>
            <tbody>
              {s.byRep.map((r) => (
                <tr key={r.rep}>
                  <th scope="row">{r.rep}</th>
                  <td><strong>{whole(r.paid)}</strong></td>
                  <td>{whole(r.invoiced)}</td>
                  <td>{percent(r.ratio)}</td>
                  <td>{r.payments}</td>
                  <td>{r.customers}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Ukupno</th>
                <td><strong>{whole(s.paid)}</strong></td>
                <td><strong>{whole(s.invoiced)}</strong></td>
                <td><strong>{percent(s.ratio)}</strong></td>
                <td>{s.payments}</td>
                <td>{s.customers}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po mesecima</h2>
            <p>
              Od {dm(data.firstDay)}{data.firstDay.slice(0, 4)}. — prvi mesec je nepun. Poređenje sa istim mesecom prošle godine biće moguće kad se
              snimci nagomilaju (ili uz izvod banke za ranije godine).
            </p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Mesec</th>
                <th scope="col">Naplaćeno</th>
                <th scope="col">Fakturisano</th>
                <th scope="col">Naplaćeno / fakturisano</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <th scope="row">
                    {MESECI[Number(m.month.slice(5, 7)) - 1]} {m.month.slice(0, 4)}.
                    {m.from.slice(8, 10) !== "01" ? <small className="portal-table-sub"> od {dm(m.from)}</small> : null}
                  </th>
                  <td>{whole(m.paid)}</td>
                  <td>{whole(m.invoiced)}</td>
                  <td>{percent(m.ratio)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Po danima</h2>
              <p>Dan ažuriranja tabele.</p>
            </div>
          </div>
          {s.byDay.length === 0 ? (
            <p className="portal-empty">Nema uplata u periodu.</p>
          ) : (
            <div className="portal-table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th scope="col">Dan</th>
                    <th scope="col">Naplaćeno</th>
                  </tr>
                </thead>
                <tbody>
                  {[...s.byDay].reverse().map((d) => (
                    <tr key={d.day}>
                      <th scope="row">{dm(d.day)}{d.day.slice(0, 4)}.</th>
                      <td>{whole(d.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Ko je najviše platio</h2>
              <p>20 kupaca sa najvećom uplatom u periodu.</p>
            </div>
          </div>
          {s.topCustomers.length === 0 ? (
            <p className="portal-empty">Nema uplata u periodu.</p>
          ) : (
            <div className="portal-table-wrap">
              <table className="portal-table">
                <thead>
                  <tr>
                    <th scope="col">Kupac</th>
                    <th scope="col">Komercijalista</th>
                    <th scope="col">Naplaćeno</th>
                  </tr>
                </thead>
                <tbody>
                  {s.topCustomers.map((c) => (
                    <tr key={c.customerId ?? c.name}>
                      <th scope="row">{c.customerId ? <Link href={`/portal/dugovanja/${c.customerId}`}>{c.name}</Link> : c.name}</th>
                      <td>{c.rep}</td>
                      <td>{whole(c.paid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
    </>
  );
}
