import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { percent } from "@/lib/ordering/panelFormat.mjs";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { BUCKETS, BUCKET_LABELS, debtAging, debtTrend } from "@/lib/sales-tools/debtAging.mjs";
import { agingLines, agingSnapshots, autoRefreshReceivables, oldDebtList } from "@/lib/sales-tools/receivables-service";
import { OldDebtTable } from "./OldDebt";

export const metadata = { title: "Dug po starosti" };
export const dynamic = "force-dynamic";

const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
const stamp = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}. u ${s.slice(11, 16)}`;
const money = (n: number) => (n === 0 ? <span className="portal-table-sub">—</span> : whole(n));

/** Dani za kretanje duga: danas i svakih 7 dana unazad do prvog snimka. */
function trendDays(today: string, first: string | null) {
  if (!first) return [today];
  const out: string[] = [];
  for (let t = Date.parse(today); ; t -= 7 * 864e5) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d < first) break;
    out.push(d);
    if (out.length > 60) break;
  }
  return out.reverse();
}

/**
 * Dug po starosti (2026-12-01, zahtev vlasnika): otvorene stavke iz tabela kancelarije
 * po danima posle valute, po komercijalisti (tabela) i najveći dužnici koji kasne.
 */
export default async function DebtAgingPage() {
  const user = await requireCapability("view:dugovanja", "/portal/dugovanja/starost");
  const refreshProblem = await autoRefreshReceivables(user.id);
  const today = belgradeDate(new Date());
  const all = seesAllCustomers(user);
  const [{ snapshot, lines }, snaps, oldDebt] = await Promise.all([agingLines(user), agingSnapshots(user), all ? oldDebtList() : Promise.resolve([])]);
  const oldTotal = oldDebt.reduce((t, e) => t + e.total, 0);

  if (!snapshot) {
    return (
      <>
        <PageHeader eyebrow="Finansije" title="Dug po starosti" />
        <p className="portal-empty">Tabela dugovanja još nije učitana. <Link href="/portal/dugovanja">Otvorite Dugovanja</Link>.</p>
      </>
    );
  }

  const r = debtAging(lines, today);
  const firstDay = snaps.map((s) => s.day).sort()[0] ?? null;
  const trend = debtTrend(snaps, trendDays(today, firstDay));
  const t = r.total;
  const late60 = t.buckets.d61_90 + t.buckets.d90;

  return (
    <>
      <PageHeader
        eyebrow="Finansije"
        title="Dug po starosti"
        description={`Otvorene fakture iz tabela kancelarije, po danima posle valute. Stanje ${dm(today)}; tabela proverena ${stamp(snapshot.checkedAt)}.${all ? "" : " Prikazani su samo Vaši kupci."}`}
        actions={<Link href="/portal/dugovanja" className="portal-button">Dugovanja po kupcu</Link>}
      />
      {refreshProblem ? <p className="portal-permission-ok" role="status">{refreshProblem}</p> : null}

      <section className="portal-panel">
        <div className="portal-metrics">
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Ukupan dug</span>
            <strong className="portal-metric-value">{whole(t.total)} RSD</strong>
            <small className="portal-metric-context">
              {t.invoices} faktura · {t.customers} kupaca{oldTotal > 0 ? <> · bez starog duga ({whole(oldTotal)}, <a href="#stari-dug">ispod</a>)</> : null}
            </small>
          </div>
          <div className="portal-metric" data-tone={t.overdue > 0 ? "danger" : "success"}>
            <span className="portal-metric-label">Kasni (prošla valuta)</span>
            <strong className="portal-metric-value">{whole(t.overdue)} RSD</strong>
            <small className="portal-metric-context">{percent(t.overdueShare)} ukupnog duga</small>
          </div>
          <div className="portal-metric" data-tone="warning">
            <span className="portal-metric-label">Kasni preko 60 dana</span>
            <strong className="portal-metric-value">{whole(late60)} RSD</strong>
            <small className="portal-metric-context">od toga preko 90 dana {whole(t.buckets.d90)} RSD</small>
          </div>
          <div className="portal-metric" data-tone="success">
            <span className="portal-metric-label">Nije dospelo</span>
            <strong className="portal-metric-value">{whole(t.buckets.nedospelo)} RSD</strong>
            <small className="portal-metric-context">{t.buckets.bez_valute > 0 ? `bez valute u tabeli ${whole(t.buckets.bez_valute)} RSD` : "valuta danas ili kasnije"}</small>
          </div>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Po komercijalistima</h2>
            <p>Komercijalista je tabela kancelarije u kojoj je faktura upisana. Iznosi u RSD.</p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Komercijalista</th>
                <th scope="col">Ukupno</th>
                {BUCKETS.map((b) => (b === "bez_valute" && t.buckets.bez_valute === 0 ? null : <th scope="col" key={b}>{BUCKET_LABELS[b]}</th>))}
                <th scope="col">Kasni</th>
                <th scope="col">Kupaca</th>
              </tr>
            </thead>
            <tbody>
              {r.byRep.map((row) => (
                <tr key={row.rep}>
                  <th scope="row">{row.rep}</th>
                  <td><strong>{whole(row.total)}</strong></td>
                  {BUCKETS.map((b) => (b === "bez_valute" && t.buckets.bez_valute === 0 ? null : <td key={b}>{money(row.buckets[b])}</td>))}
                  <td>{percent(row.overdueShare)}</td>
                  <td>{row.customers}</td>
                </tr>
              ))}
            </tbody>
            {/* Zbir u <tfoot>: ređanje kolona menja samo redove u <tbody>. */}
            <tfoot>
              <tr>
                <th scope="row">Ukupno</th>
                <td><strong>{whole(t.total)}</strong></td>
                {BUCKETS.map((b) => (b === "bez_valute" && t.buckets.bez_valute === 0 ? null : <td key={b}><strong>{money(t.buckets[b])}</strong></td>))}
                <td><strong>{percent(t.overdueShare)}</strong></td>
                <td>{t.customers}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Najveći dug koji kasni</h2>
            <p>Prvo kupci sa najviše duga starijeg od 60 dana, pa ukupno dospelo. Naziv vodi na fakture kupca.</p>
          </div>
        </div>
        {r.topOverdue.length === 0 ? (
          <p className="portal-empty">Nema faktura koje kasne.</p>
        ) : (
          <div className="portal-table-wrap">
            <table className="portal-table">
              <thead>
                <tr>
                  <th scope="col">Kupac</th>
                  <th scope="col">Komercijalista</th>
                  <th scope="col">Kasni ukupno</th>
                  <th scope="col">1–30 d</th>
                  <th scope="col">31–60 d</th>
                  <th scope="col">61–90 d</th>
                  <th scope="col">Preko 90 d</th>
                  <th scope="col">Najduže</th>
                  <th scope="col">Ceo dug</th>
                </tr>
              </thead>
              <tbody>
                {r.topOverdue.map((c) => (
                  <tr key={`${c.customerId ?? c.name}`}>
                    <th scope="row">
                      {c.customerId ? <Link href={`/portal/dugovanja/${c.customerId}`}>{c.name}</Link> : <>{c.name} <small className="portal-table-sub">nije povezan</small></>}
                    </th>
                    <td>{c.reps}</td>
                    <td><strong>{whole(c.overdue)}</strong></td>
                    <td>{money(c.buckets.d1_30)}</td>
                    <td>{money(c.buckets.d31_60)}</td>
                    <td>{money(c.buckets.d61_90)}</td>
                    <td>{money(c.buckets.d90)}</td>
                    <td>{c.maxDays} d</td>
                    <td>{whole(c.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {oldDebt.length ? (
        <section className="portal-panel" id="stari-dug">
          <div className="portal-section-header">
            <div>
              <h2>Stari dug — izdvojeno ({whole(oldTotal)} RSD)</h2>
              <p>
                Nazivi iz tabela kancelarije koji su izdvojeni kao stari dug (kupac više ne kupuje). Ne ulaze u ukupan dug, „kasni“, naplatu, stop
                listu ni mesečni izveštaj. Da li je plaćeno, otpisano ili stornirano, vidi se u kartici kupca u BizniSoftu; kad se reši, kancelarija ga
                briše iz tabele.
              </p>
            </div>
          </div>
          <OldDebtTable entries={oldDebt} canEdit={all} />
        </section>
      ) : null}

      <section className="portal-panel">
        <div className="portal-section-header">
          <div>
            <h2>Kretanje duga</h2>
            <p>
              Stanje na svakih 7 dana, od prvog snimka tabele ({firstDay ? dm(firstDay) + firstDay.slice(0, 4) + "." : "—"}). „Kasni“ se računa na taj dan.
              Poređenje sa prošlom godinom biće moguće kad se snimci nagomilaju.
            </p>
          </div>
        </div>
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">Dan</th>
                <th scope="col">Ukupan dug</th>
                <th scope="col">Kasni</th>
                <th scope="col">Udeo koji kasni</th>
              </tr>
            </thead>
            <tbody>
              {[...trend].reverse().map((d) => (
                <tr key={d.day}>
                  <th scope="row">{dm(d.day)}{d.day === today ? " (danas)" : ""}</th>
                  <td>{whole(d.total)}</td>
                  <td>{whole(d.overdue)}</td>
                  <td>{d.total > 0 ? percent(Math.round((d.overdue / d.total) * 1000) / 10) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
