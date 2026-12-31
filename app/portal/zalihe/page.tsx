import Link from "next/link";
import { Badge, PageHeader, SectionHeader } from "@/components/portal/PortalPrimitives";
import { can } from "@/lib/authz/permissions.mjs";
import { requireCapability } from "@/lib/authz/session";
import { dmy, dmyTime, quantity } from "@/lib/ordering/panelFormat.mjs";
import { StockDisplayToggle } from "@/features/portal/StockDisplayToggle";
import { customerDisplayDecision } from "@/lib/stock/displayPolicy.mjs";
import { currentStockSnapshot, stockDisplayPolicy, stockHistorySummary } from "@/lib/stock/stock-import-service";
import { listOpenStockRequests } from "@/lib/stock/stock-requests";
import { listMonthEnds } from "@/lib/stock/month-end-service";
import { TrazenoList } from "../nabavka/Trazeno";


export const metadata = { title: "Zalihe" };

export const dynamic = "force-dynamic";

const day = (iso: string | null) => (iso ? dmy(new Date(`${iso}T12:00:00Z`)) : "—");

export default async function Page() {
  const user = await requireCapability("view:zalihe", "/portal/zalihe");
  const [current, policy, history, requests, monthEnds] = await Promise.all([currentStockSnapshot(), stockDisplayPolicy(), stockHistorySummary(), listOpenStockRequests(), listMonthEnds()]);
  const canImport = can(user, "imports:write");
  const envOff = process.env.STOCK_CUSTOMER_DISPLAY === "0";
  const canToggle = can(user, "settings:manage");
  const decision = customerDisplayDecision({
    env: process.env,
    policy: { enabled: true, maxAgeHours: policy.maxAgeHours ?? 24 },
    snapshot: current?.stockDate ? { stockDate: current.stockDate } : null,
    now: new Date(),
  });

  return (
    <>
      <PageHeader
        eyebrow="Logistika"
        title="Zalihe"
        description="Stanje iz poslednjeg potvrđenog izvoza lagera (BizniSoft, 021 VELEPRODAJA)."
        meta={canImport ? <Link href="/portal/zalihe/uvoz">Uvoz lagera →</Link> : undefined}
      />

      <section className="portal-panel">
        <SectionHeader title="Važeći snimak" description="Ručno otpremljen i potvrđen izvoz izveštaja „Stanje zaliha“. To je knjižno stanje iz izvoza, ne garantovana raspoloživost." />
        {current ? (
          <dl className="pl-facts">
            <div><dt>Stanje na dan</dt><dd>{day(current.stockDate)} (iz izveštaja; vreme izvoza nije navedeno)</dd></div>
            <div><dt>Datum štampe</dt><dd>{day(current.printedOn)}</dd></div>
            <div><dt>Potvrđeno</dt><dd>{current.confirmedAt ? dmyTime(current.confirmedAt) : "—"}</dd></div>
            <div><dt>Stavki</dt><dd>{quantity(current.lineCount)}{canImport ? <> · <Link href={`/portal/zalihe/uvoz/${current.id}`}>pregled</Link></> : null}</dd></div>
          </dl>
        ) : (
          <p className="portal-empty">Još nema potvrđenog izvoza lagera.{canImport ? <> <Link href="/portal/zalihe/uvoz">Otpremite prvi.</Link></> : null}</p>
        )}
      </section>

      <section className="portal-panel">
        <SectionHeader
          title="Prikaz kupcima"
          description="Svi prijavljeni kupci vide stanje iz važećeg snimka: broj celih pakovanja samo za proizvode sa potvrđenom vezom i pakovanjem, ostalo „Raspoloživost na upit“. Napomena kupcu: raspoloživost potvrđuje kancelarija."
        />
        <div className="portal-panel-body">
          <dl className="pl-facts">
            <div><dt>Prikaz</dt><dd>{envOff ? <Badge tone="danger">isključen u okruženju</Badge> : policy.enabled ? <Badge tone="success">uključen</Badge> : <Badge tone="neutral">isključen</Badge>}</dd></div>
            <div><dt>Prag svežine</dt><dd>{policy.maxAgeHours ?? 24} h od vremena stanja (izvoz ima samo datum → od početka tog dana)</dd></div>
            <div>
              <dt>Važeći snimak za kupce</dt>
              <dd>
                {!current
                  ? "nema potvrđenog snimka — kupci ne vide stanje"
                  : decision.show
                    ? `brojevi vidljivi do ${dmyTime(decision.validUntil)}`
                    : decision.reason === "zastareo_snimak"
                      ? "stariji od praga — kupci vide „potrebna je provera raspoloživosti“; otpremite i potvrdite današnji izvoz"
                      : "—"}
              </dd>
            </div>
          </dl>
          {canToggle && !envOff ? <StockDisplayToggle enabled={policy.enabled} /> : null}
        </div>
      </section>

      <section className="portal-panel" id="trazeno">
        <SectionHeader
          title={`Traženo — nema na stanju (${requests.length})`}
          description="Šta su kupci tražili, a nije bilo na stanju: ručni upisi komercijalista sa Lager liste (dugme „Traženo“) i stavke porudžbina kupaca kada je potvrđen lager pokazivao 0. Otvoreni zapisi iz poslednjih 90 dana, najnoviji prvi. Kad poručite ili roba stigne, označite redove kao rešene."
        />
        <TrazenoList rows={requests} canResolve={can(user, "view:nabavka")} />
      </section>

      <section className="portal-panel">
        <SectionHeader
          title="Lager na kraju meseca"
          description="Stanje i VP vrednost robe na kraju svakog meseca (VP cena iz izveštaja tog dana), za poređenje sa prethodnim mesecom i istim mesecom ranijih godina. Ne briše se."
        />
        <div className="portal-panel-body">
          {!monthEnds ? (
            <p className="portal-empty">Čuvanje stanja na kraju meseca još nije uključeno na ovoj bazi.</p>
          ) : !monthEnds.length ? (
            <p className="portal-empty">Prvi mesec se upisuje sa sledećim potvrđenim lagerom.</p>
          ) : (
            <dl className="pl-facts">
              <div><dt>Sačuvanih meseci</dt><dd>{quantity(monthEnds.length)}</dd></div>
              <div><dt>Najstariji</dt><dd>{day(monthEnds[monthEnds.length - 1].snapshotDate)}</dd></div>
            </dl>
          )}
          {monthEnds ? (
            <p className="portal-footnote">
              <Link href="/portal/zalihe/kraj-meseca">Poređenje po brendu i grupi →</Link>
              {canImport ? <> · Ranije godine: otpremite izvoz „Stanje zaliha“ na poslednji dan meseca (npr. 31.12.2025) u <Link href="/portal/zalihe/uvoz">Uvozu lagera</Link>.</> : null}
            </p>
          ) : null}
        </div>
      </section>

      <section className="portal-panel">
        <SectionHeader
          title="Istorija lagera"
          description="Od 13. 11. 2026. svaki potvrđen jutarnji uvoz lagera beleži promene stanja po artiklu (koliko je bilo, od kog do kog dana); čuva se godinu dana. Nabavka iz nje izuzima dane kada artikla nije bilo, pa rasprodat artikal ne dobija niži predlog. Detaljne stavke uvoza čuvaju se za 4 poslednja potvrđena lagera."
        />
        <div className="portal-panel-body">
          {!history ? (
            <p className="portal-empty">Istorija lagera još nije uključena na ovoj bazi.</p>
          ) : !history.since ? (
            <p className="portal-empty">Istorija počinje sa prvim sledećim potvrđenim uvozom lagera.</p>
          ) : (
            <dl className="pl-facts">
              <div><dt>Vodi se od</dt><dd>{day(history.since)}</dd></div>
              <div><dt>Praćenih šifara</dt><dd>{quantity(history.codes)}</dd></div>
              <div><dt>Trenutno na nuli</dt><dd>{quantity(history.zeroNow)}</dd></div>
              <div><dt>Promena stanja (7 dana)</dt><dd>{quantity(history.changed7)}</dd></div>
            </dl>
          )}
          {history ? (
            <p className="portal-footnote">
              Traženo — nema na stanju: <strong>{quantity(history.requests)}</strong> otvorenih (90 dana).{" "}
              {can(user, "view:nabavka") ? <Link href="/portal/nabavka#trazeno">Pogledajte na Nabavci →</Link> : null}
            </p>
          ) : null}
        </div>
      </section>

    </>
  );
}
