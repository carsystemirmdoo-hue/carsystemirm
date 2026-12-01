import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { requireCapability } from "@/lib/authz/session";
import { loadStopList } from "@/lib/credit/credit-service";
import { LATE_DAYS } from "@/lib/credit/creditLimit.mjs";
import { STOP_DAYS, type StopEntry } from "@/lib/credit/stopList.mjs";
import { autoRefreshReceivables } from "@/lib/sales-tools/receivables-service";
import { PrintButton } from "./PrintButton";

export const metadata = { title: "Stop lista" };

export const dynamic = "force-dynamic";

const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.`;
const stamp = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}. u ${s.slice(11, 16)}`;

function Table({ rows, empty }: { rows: StopEntry[]; empty: string }) {
  return (
    <div className="portal-table-wrap">
      <table className="portal-table lm-table sl-table">
        <thead>
          <tr>
            <th scope="col">Kupac</th>
            <th scope="col">Razlog</th>
            <th scope="col" className="portal-table-number">Duguje</th>
            <th scope="col" className="portal-table-number">Dospelo</th>
            <th scope="col" className="portal-table-number">Najduže kasni</th>
            <th scope="col" className="portal-table-number">Limit</th>
            <th scope="col" className="sl-check">Odluka</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.customerId}>
              <th scope="row">
                <Link href={`/portal/dugovanja/${r.customerId}`}>{r.customerName}</Link>
                {r.reps.length ? <small>{r.reps.join(", ")}</small> : null}
                {r.blockOrders ? <small className="lm-block">blokada porudžbina u portalu</small> : null}
              </th>
              <td>{r.reasons.map((t) => <span key={t} className="lm-status" data-s={r.level === "stop" ? "over" : "near"}>{t}</span>)}</td>
              <td className="portal-table-number"><b>{whole(r.debt)}</b></td>
              <td className="portal-table-number">{r.overdue ? whole(r.overdue) : "—"}</td>
              <td className="portal-table-number">{r.maxDaysOverdue ? `${r.maxDaysOverdue} d` : "—"}</td>
              <td className="portal-table-number">{r.limit === null ? "—" : whole(r.limit)}</td>
              <td className="sl-check" aria-label="Prostor za upis odluke" />
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr><td colSpan={7}>{empty}</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Jutarnja stop lista (2026-12-01). Kancelarija je proverava pre izdavanja robe: kupcima na listi
 * STOP roba ide samo uz dogovor o plaćanju (vlasnik ili komercijalista). Komercijalista vidi svoje kupce.
 */
export default async function Page() {
  const user = await requireCapability("view:dugovanja", "/portal/dugovanja/stop-lista");
  const refreshProblem = await autoRefreshReceivables(user.id);
  const list = await loadStopList(user);

  return (
    <div className="sl-page">
      <PageHeader
        eyebrow="Finansije"
        title={`Stop lista — ${dmy(list.today)}`}
        description={`Pre izdavanja robe proverite kupca. STOP: najstarija faktura kasni više od ${STOP_DAYS} dana posle valute, ili je dug preko kreditnog limita uz dospelu neplaćenu fakturu — roba ide samo uz dogovor o plaćanju. Pažnja: kasni više od ${LATE_DAYS} dana, blizu je limita, ili je preko limita a plaća u roku.`}
        meta={list.checkedAt ? <span>Dugovanja iz tabele: provereno {stamp(list.checkedAt)}</span> : <span>Tabela dugovanja još nije učitana.</span>}
      />

      {refreshProblem ? <p className="dg-msg dg-msg--err" role="status">{refreshProblem}</p> : null}

      <div className="dg-metrics">
        <div className="dg-metric dg-metric--late"><span>STOP — kupaca</span><strong>{list.stop.length}</strong></div>
        <div className="dg-metric dg-metric--late"><span>Njihov dospeli dug</span><strong>{whole(list.stopOverdue)} RSD</strong></div>
        <div className="dg-metric"><span>Pažnja — kupaca</span><strong>{list.watch.length}</strong></div>
      </div>

      <div className="sl-actions sl-no-print">
        <PrintButton />
        <Link href="/portal/dugovanja">Sva dugovanja →</Link>
      </div>

      <section className="portal-panel">
        <div className="portal-panel-body"><h2 className="dg-h">STOP — bez isporuke dok se ne dogovori plaćanje ({list.stop.length})</h2></div>
        <Table rows={list.stop} empty={list.hasSnapshot ? "Nijedan kupac ne kasni preko 60 dana niti je preko limita uz dospeli dug." : "Nema podataka o dugovanjima."} />
      </section>

      <section className="portal-panel">
        <div className="portal-panel-body"><h2 className="dg-h">Pažnja — uskoro na listi ({list.watch.length})</h2></div>
        <Table rows={list.watch} empty="Nema kupaca za pažnju." />
      </section>

      <p className="portal-footnote">
        Lista ništa ne blokira u BizniSoft-u — ona je podsetnik pre izdavanja robe. U kolonu „Odluka“ na odštampanoj listi upišite ko je odobrio isporuku i pod kojim uslovom (avans, uplata, rate).
        Limit = procenat prosečne mesečne kupovine (Kreditni limiti).
      </p>
    </div>
  );
}
