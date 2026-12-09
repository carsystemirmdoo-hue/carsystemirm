import Link from "next/link";
import { DateField } from "@/components/portal/DateField";
import { Delta, PageHeader } from "@/components/portal/PortalPrimitives";
import { NoInvoicesYet } from "@/features/portal/SalesFilters";
import { money, moneyRsd } from "@/features/portal/SalesAnalytics";
import { requireCapability } from "@/lib/authz/session";
import { hasImportedInvoices, loadSalesDays } from "@/lib/sales/queries";
import { customerTrends, yearOverYear } from "@/lib/sales/yearOverYear.mjs";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { MonthChart } from "./MonthChart";

export const metadata = { title: "Prodaja po godinama" };
export const dynamic = "force-dynamic";

const MESECI = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "avg", "sep", "okt", "nov", "dec"];
const MESECI_PUNO = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];

/** Danas u Beogradu, YYYY-MM-DD. */
function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date());
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;

function Change({ value }: { value: number | null }) {
  return value === null ? <span className="portal-table-sub">—</span> : <Delta value={value} />;
}

/**
 * Prodaja po godinama (2026-12-01, zahtev vlasnika): ova godina do danas naspram istog
 * perioda ranijih godina, po mesecima i po komercijalistima. Isti obim kupaca kao Analitika.
 */
export default async function SalesByYearPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireCapability("view:analitika", "/portal/analitika/godine");
  const params = await searchParams;
  const danas = today();
  const cutoff = /^\d{4}-\d{2}-\d{2}$/.test(params.do ?? "") && params.do! <= danas && params.do! >= "2000-01-01" ? params.do! : danas;

  if (!(await hasImportedInvoices())) {
    return (
      <>
        <PageHeader eyebrow="Pregled" title="Prodaja po godinama" />
        <NoInvoicesYet screen="Prodaja po godinama" />
      </>
    );
  }

  const days = await loadSalesDays(user, { to: cutoff });
  const r = yearOverYear(days, { cutoff });
  const t = customerTrends(days, { cutoff });
  const kc = t.concentration.current;
  const kp = t.concentration.previous;
  const cur = r.byYear[r.byYear.length - 1];
  const prev = r.byYear.length > 1 ? r.byYear[r.byYear.length - 2] : null;
  const presek = `1.1.–${dm(cutoff)}`;
  const years = [...r.byYear].reverse();
  const shownYears = r.years.slice(-3);
  const repYears = r.years.slice(-4);

  return (
    <>
      <PageHeader
        eyebrow="Pregled"
        title="Prodaja po godinama"
        description={`Neto prodaja (posle rabata, bez PDV-a) za ${presek} svake godine — ista dužina perioda, pa je poređenje pošteno i dok godina traje.`}
        actions={
          <form method="get" action="/portal/analitika/godine" className="portal-inline-form">
            {/* Datum posle današnjeg ili pre 2000. server vraća na danas (vidi `cutoff`). */}
            <DateField name="do" label="Presek do dana" defaultValue={cutoff} required />
            <button type="submit" className="portal-button">Prikažite</button>
            {cutoff !== danas ? <Link href="/portal/analitika/godine">Danas</Link> : null}
            <Link href="/portal/analitika/mesecni-izvestaj">Mesečni izveštaj</Link>
          </form>
        }
      />

      <section className="portal-panel">
        <div className="portal-metrics">
          <div className="portal-metric" data-tone="success">
            <span className="portal-metric-label">{r.currentYear}, {presek}</span>
            <strong className="portal-metric-value">{moneyRsd(cur.ytd.net)}</strong>
            <small className="portal-metric-context">
              {prev ? <>lani isto vreme {moneyRsd(prev.ytd.net)} · <Change value={cur.ytdChange} /></> : "nema prethodne godine"}
            </small>
          </div>
          <div className="portal-metric" data-tone="info">
            <span className="portal-metric-label">{MESECI_PUNO[r.monthToDate.month - 1]} do {dm(cutoff)}</span>
            <strong className="portal-metric-value">{moneyRsd(r.monthToDate.current)}</strong>
            <small className="portal-metric-context">
              {r.monthToDate.previous === null ? "—" : <>lani isti dani {moneyRsd(r.monthToDate.previous)} · <Change value={r.monthToDate.change} /></>}
            </small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Kupaca koji su kupili</span>
            <strong className="portal-metric-value">{r.customers.current}</strong>
            <small className="portal-metric-context">
              {r.customers.previous === null ? "—" : `lani ${r.customers.previous} · ${r.customers.gained} novih · ${r.customers.lost} nije kupilo ove godine`}
            </small>
          </div>
          <div className="portal-metric" data-tone="warning">
            <span className="portal-metric-label">Prosečan rabat</span>
            <strong className="portal-metric-value">{percent(cur.ytd.rebate)}</strong>
            <small className="portal-metric-context">{prev ? `lani ${percent(prev.ytd.rebate)} · na VP vrednost` : "na VP vrednost"}</small>
          </div>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po mesecima</h2>
            <p>
              {r.currentYear} naspram {r.currentYear - 1}. Tekući mesec se poredi sa istim brojem dana lani; tabela ispod ima i ranije godine.
            </p>
          </div>
        </div>
        <MonthChart
          labels={MESECI}
          current={{ year: r.currentYear, values: r.months.map((m) => (m.future ? null : m.values[m.values.length - 1])) }}
          previous={r.years.length > 1 ? { year: r.currentYear - 1, values: r.months.map((m) => m.values[m.values.length - 2]) } : null}
        />
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Mesec</th>
                {shownYears.map((y) => (
                  <th scope="col" key={y}>{y}</th>
                ))}
                <th scope="col">Promena</th>
              </tr>
            </thead>
            <tbody>
              {r.months.map((m) => (
                <tr key={m.month}>
                  <th scope="row">
                    {MESECI_PUNO[m.month - 1]}
                    {m.partial ? <small className="portal-table-sub"> do {dm(cutoff)}</small> : null}
                  </th>
                  {shownYears.map((y) => {
                    const v = m.values[r.years.indexOf(y)];
                    return <td key={y}>{y === r.currentYear && m.future ? "—" : money(v)}</td>;
                  })}
                  <td><Change value={m.change} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po godinama</h2>
            <p>„Do {dm(cutoff)}“ poredi isti deo godine; „cela godina“ samo završene godine.</p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Godina</th>
                <th scope="col">Do {dm(cutoff)}</th>
                <th scope="col">Promena</th>
                <th scope="col">Cela godina</th>
                <th scope="col">Promena</th>
                <th scope="col">Kupaca</th>
                <th scope="col">Rabat</th>
              </tr>
            </thead>
            <tbody>
              {years.map((y) => (
                <tr key={y.year}>
                  <th scope="row">{y.year}</th>
                  <td>{money(y.ytd.net)}</td>
                  <td><Change value={y.ytdChange} /></td>
                  <td>{y.complete ? money(y.full.net) : <span className="portal-table-sub">u toku</span>}</td>
                  <td><Change value={y.fullChange} /></td>
                  <td>{y.ytd.customers}</td>
                  <td>{percent(y.ytd.rebate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po komercijalistima</h2>
            <p>
              {presek} svake godine. Komercijalista je sa fakture, a kad ga faktura nema — po današnjoj dodeli kupca, pa se i
              ranije godine pripisuju današnjem komercijalisti. „Nije kupilo“ = kupci koji su kupili lani do {dm(cutoff)}, a ove godine nisu.
            </p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Komercijalista</th>
                {repYears.map((y) => (
                  <th scope="col" key={y}>{y}</th>
                ))}
                <th scope="col">Promena</th>
                <th scope="col">Kupaca</th>
                <th scope="col">Nije kupilo</th>
                <th scope="col">Rabat</th>
              </tr>
            </thead>
            <tbody>
              {r.reps.map((rep) => (
                <tr key={rep.rep}>
                  <th scope="row">{rep.rep}</th>
                  {repYears.map((y) => (
                    <td key={y}>{money(rep.years.find((x) => x.year === y)?.ytd ?? 0)}</td>
                  ))}
                  <td><Change value={rep.change} /></td>
                  <td>
                    {rep.ytd.customers}
                    <small className="portal-table-sub"> lani {rep.prevYtd.customers}</small>
                  </td>
                  <td>{rep.lostCustomers}</td>
                  <td>{percent(rep.ytd.rebate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Koliko zavisimo od najvećih kupaca</h2>
            <p>Udeo najvećih kupaca u neto prometu {presek}; lani za isti period. Veći udeo = veći rizik ako jedan od njih ode.</p>
          </div>
        </div>
        <div className="portal-metrics">
          <div className="portal-metric" data-tone={kc.top10 !== null && kc.top10 >= 50 ? "warning" : "neutral"}>
            <span className="portal-metric-label">Prvih 10 kupaca</span>
            <strong className="portal-metric-value">{percent(kc.top10)}</strong>
            <small className="portal-metric-context">lani {percent(kp.top10)}</small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Prvih 20 kupaca</span>
            <strong className="portal-metric-value">{percent(kc.top20)}</strong>
            <small className="portal-metric-context">lani {percent(kp.top20)}</small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">80 % prometa nosi</span>
            <strong className="portal-metric-value">{kc.for80 ?? "—"} kupaca</strong>
            <small className="portal-metric-context">od {kc.customers} koji su kupili · lani {kp.for80 ?? "—"} od {kp.customers}</small>
          </div>
        </div>
        {t.top10.length ? (
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th scope="col">Kupac</th>
                  <th scope="col">Komercijalista</th>
                  <th scope="col">{r.currentYear}</th>
                  <th scope="col">Udeo</th>
                  <th scope="col">{r.currentYear - 1}</th>
                  <th scope="col">Promena</th>
                </tr>
              </thead>
              <tbody>
                {t.top10.map((c) => (
                  <tr key={c.customerId}>
                    <th scope="row"><Link href={`/portal/kupci/${c.customerId}`}>{c.name}</Link></th>
                    <td>{c.rep}</td>
                    <td>{money(c.current)}</td>
                    <td>{percent(c.share)}</td>
                    <td>{money(c.previous)}</td>
                    <td><Change value={c.change} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Kupci u padu</h2>
            <p>
              Kupili su lani {presek}, a ove godine za isti period manje — {t.decliningCount} kupaca, ukupno {money(Math.abs(t.decliningSum))} RSD manje
              ({t.stoppedCount} ove godine ništa). Rast kod {t.growingCount} kupaca donosi {money(t.growingSum)} RSD. Prikazano je {t.declining.length} sa najvećim padom.
            </p>
          </div>
        </div>
        {t.declining.length === 0 ? (
          <p className="portal-empty">Nema kupaca u padu.</p>
        ) : (
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th scope="col">Kupac</th>
                  <th scope="col">Komercijalista</th>
                  <th scope="col">{r.currentYear - 1}</th>
                  <th scope="col">{r.currentYear}</th>
                  <th scope="col">Razlika</th>
                  <th scope="col">Promena</th>
                  <th scope="col">Poslednja kupovina</th>
                </tr>
              </thead>
              <tbody>
                {t.declining.map((c) => (
                  <tr key={c.customerId}>
                    <th scope="row">
                      <Link href={`/portal/kupci/${c.customerId}`}>{c.name}</Link>
                      {c.stopped ? <small className="portal-table-sub"> ove godine ništa</small> : null}
                    </th>
                    <td>{c.rep}</td>
                    <td>{money(c.previous)}</td>
                    <td>{money(c.current)}</td>
                    <td><strong>{money(c.diff)}</strong></td>
                    <td><Change value={c.change} /></td>
                    <td>{c.lastDay ? `${dm(c.lastDay)}${c.lastDay.slice(0, 4)}.` : "—"}</td>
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
