import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { requireCapability } from "@/lib/authz/session";
import { autoRefreshReceivables, paymentsSinceStart, recentPayments } from "@/lib/sales-tools/receivables-service";
import { RecentPayments } from "./RecentPayments";

export const metadata = { title: "Plaćanja" };
export const dynamic = "force-dynamic";

/** Izbor perioda; podrazumevano 5 dana (odluka vlasnika 2026-11-24), „Od početka“ od 2026-12-21. */
const PERIODS = [5, 10, 30] as const;
const ALL = "sve";

/**
 * Plaćanja (2026-11-24): ko je uplatio u poslednjih N dana, koliko i šta mu je ostalo.
 * Komercijalista vidi samo svoje kupce; vlasnik i kancelarija sve.
 */
export default async function PlacanjaPage({ searchParams }: { searchParams: Promise<{ dana?: string }> }) {
  const user = await requireCapability("view:dugovanja", "/portal/placanja");
  const { dana } = await searchParams;
  const all = dana === ALL;
  const days = PERIODS.find((p) => String(p) === dana) ?? 5;
  const refreshProblem = await autoRefreshReceivables(user.id);
  const recent = all ? await paymentsSinceStart(user) : await recentPayments(user, days);
  return (
    <>
      <PageHeader
        eyebrow="Finansije"
        title="Plaćanja"
        description="Ko je uplatio, koliko i šta mu je ostalo da plati. Kliknite na kupca da vidite plaćene i otvorene fakture."
        actions={
          <nav className="portal-tabs" aria-label="Period">
            {PERIODS.map((p) => (
              <Link key={p} href={p === 5 ? "/portal/placanja" : `/portal/placanja?dana=${p}`} data-active={!all && p === days} aria-current={!all && p === days ? "page" : undefined}>
                {p} dana
              </Link>
            ))}
            <Link href={`/portal/placanja?dana=${ALL}`} data-active={all} aria-current={all ? "page" : undefined}>
              Od početka
            </Link>
          </nav>
        }
      />
      {refreshProblem ? <p className="dg-msg dg-msg--err" role="status">{refreshProblem}</p> : null}
      <p className="portal-page-note">
        Zbirno po mesecima i komercijalistima, naspram fakturisanog: <Link href="/portal/placanja/naplata">Naplata →</Link>
      </p>
      <RecentPayments payments={recent.payments} since={recent.since} days={all ? null : days} />
    </>
  );
}
