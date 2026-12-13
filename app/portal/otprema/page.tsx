import Link from "next/link";
import { Metric, PageHeader, Panel } from "@/components/portal/PortalPrimitives";
import { requireCapability } from "@/lib/authz/session";
import { can } from "@/lib/authz/permissions.mjs";
import { bexStatus, loadOtpremaDay } from "@/lib/shipping/otprema-service";
import { belgradeToday, isIsoDate } from "@/lib/shipping/otpremaRules.mjs";
import { AddShipment, AnnouncePanel, CustomerRow } from "./OtpremaDan";

export const metadata = { title: "Otprema" };
export const dynamic = "force-dynamic";

const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}.`;
const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const kg = new Intl.NumberFormat("sr-RS", { maximumFractionDigits: 1 });

/**
 * Otprema danas (0069): otpremnice dana po kupcu → težina i broj paketa → na kraju dana jedno
 * dugme najavljuje sve BEX-u → adresnice A4 (4 po listu). Plaćanje po ugovoru, bez otkupa.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireCapability("view:otprema", "/portal/otprema");
  const params = await searchParams;
  const today = belgradeToday();
  const date = params.datum && isIsoDate(params.datum) ? params.datum : today;
  const canShipNow = can(user, "shipments:create");
  const day = await loadOtpremaDay(date, canShipNow ? params.dodaj : null);
  const bex = bexStatus();
  const canShip = canShipNow;
  const bexNote =
    bex.state === "ready"
      ? null
      : bex.state === "off"
        ? "BEX slanje je isključeno (FEATURE_BEX) — pošiljke se mogu pripremati."
        : `BEX nije podešen: ${bex.missing.join(", ")}.`;

  return (
    <>
      <PageHeader
        eyebrow="Logistika"
        title={date === today ? "Otprema danas" : `Otprema ${dmy(date)}`}
        description="Otpremnice dana po kupcu. Upišite težinu i broj paketa, pa na kraju dana sve najavite BEX-u i odštampajte adresnice."
        meta={
          <span style={{ display: "inline-flex", gap: "0.8rem", alignItems: "center" }}>
            <Link href={`/portal/otprema?datum=${shift(date, -1)}`}>← {dmy(shift(date, -1))}</Link>
            {date !== today ? <Link href="/portal/otprema">danas</Link> : null}
            <Link href={`/portal/otprema?datum=${shift(date, 1)}`}>{dmy(shift(date, 1))} →</Link>
          </span>
        }
      />

      {!day.ready ? (
        <Panel>
          <p className="portal-panel-body">Otprema još nije uključena na ovoj bazi (migracija 0069).</p>
        </Panel>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))", gap: "0.75rem" }}>
            <Metric label="Kupaca sa otpremnicom" value={String(day.customers.filter((c) => c.invoices.length).length)} />
            <Metric label="Spremno za slanje" value={String(day.totals.drafts)} tone={day.totals.drafts ? "info" : "neutral"} />
            <Metric label="Najavljeno BEX-u" value={String(day.totals.announced)} tone={day.totals.announced ? "success" : "neutral"} />
            <Metric label="Paketa / kg" value={`${day.totals.packages} / ${kg.format(day.totals.weightKg)}`} />
            {day.totals.unknown ? <Metric label="Proveriti u BEX portalu" value={String(day.totals.unknown)} tone="warning" /> : null}
            {day.totals.failed ? <Metric label="BEX odbio" value={String(day.totals.failed)} tone="danger" /> : null}
          </div>

          {canShip ? (
            <Panel>
              <AnnouncePanel date={date} drafts={day.totals.drafts + day.totals.failed} bexReady={bex.state === "ready"} bexNote={bexNote} />
            </Panel>
          ) : null}

          {canShip ? (
            <Panel>
              <AddShipment date={date} />
            </Panel>
          ) : null}

          {day.customers.length ? (
            <div style={{ display: "grid", gap: "0.6rem" }}>
              {day.customers.map((c) => (
                <CustomerRow key={c.customerId} c={c} date={date} canShip={canShip} />
              ))}
            </div>
          ) : (
            <Panel>
              <p className="portal-panel-body">
                Za {dmy(date)} nema otpremnica u portalu. Otpremnice stižu sa kancelarijskog računara preko konektora, često
                tek sledećeg dana — pošiljku zato možete dodati preko „Dodajte pošiljku“, a otpremnica se poveže kad stigne.
              </p>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
