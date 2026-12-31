import type { ReactNode } from "react";
import Link from "next/link";
import { TrendChart } from "@/components/charts/TrendChart";
import type { PortalUser } from "@/lib/authz/session";
import { countOrderRequestsByState, listOrderRequests } from "@/lib/ordering/ordering-service";
import { dmy, percent, quantity } from "@/lib/ordering/panelFormat.mjs";
import { countOf } from "@/lib/ordering/plural.mjs";
import { listPriceRequests } from "@/lib/ordering/price-request-service";
import { resolvePricingScope } from "@/lib/pricing/pricing-scope";
import { listPriceRules } from "@/lib/pricing/rule-service";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { loadOwnerOverview, type OwnerOverviewData } from "@/lib/sales/owner-overview";
import { averageInvoice, deltaPercent } from "@/lib/sales/totals.mjs";
import type { dueFollowUps } from "@/lib/sales-tools/customer-desk-service";
import type { CustomerDebt } from "@/lib/sales-tools/receivables-service";
import { OwnerGoalForm } from "./OwnerGoalForm";
import { linePath, sampleCurve } from "@/lib/ui/curve.mjs";
import { trendMode, wholeMoney as whole } from "./trend-modes";
import styles from "./OwnerHome.module.css";

/** Najviše dva različita naziva, pa „i još N“. */
function names(list: (string | null)[]) {
  const unique = [...new Set(list.filter((n): n is string => Boolean(n)))];
  const rest = unique.length - 2;
  return unique.slice(0, 2).join(", ") + (rest > 0 ? ` i još ${rest}` : "");
}

type Task = { key: string; title: string; detail: string; amount?: number; urgent?: boolean; href: string; cta: string };

export async function OwnerHome({
  user,
  followUps,
  debts,
  customersToCall,
  accountsWaiting,
  workQueue,
}: {
  user: PortalUser;
  followUps: Awaited<ReturnType<typeof dueFollowUps>>;
  /** `null` dok kancelarija ne poveže tabelu dugovanja. */
  debts: CustomerDebt[] | null;
  customersToCall: number;
  accountsWaiting: number;
  /** Posao kancelarije („Čeka obradu“): kod vlasnika stoji ispod grafikona. */
  workQueue?: ReactNode;
}) {
  const today = belgradeDate(new Date());
  const [data, rules, orderCounts, newOrders, priceRequests] = await Promise.all([
    loadOwnerOverview(user, today),
    resolvePricingScope(user).then((scope) => listPriceRules(scope, { statuses: ["pending_approval"] })),
    countOrderRequestsByState(user),
    listOrderRequests(user, null, null, { state: "novi" }),
    listPriceRequests(user),
  ]);

  const overdue = (debts ?? []).filter((d) => d.overdueTotal > 0).sort((a, b) => b.overdueTotal - a.overdueTotal);
  const overdueTotal = overdue.reduce((s, d) => s + d.overdueTotal, 0);
  const openRequests = priceRequests.filter((r) => r.status === "open");

  const tasks: Task[] = [];
  if (rules.length)
    tasks.push({
      key: "rabati",
      title: `${countOf(rules.length, ["predlog rabata čeka", "predloga rabata čekaju", "predloga rabata čeka"])} Vašu odluku`,
      detail: names(rules.map((r) => r.customerName ?? r.customerGroupName)),
      href: "/portal/cene/odobravanje",
      cta: "Odlučite",
    });
  for (const f of followUps.slice(0, 3))
    tasks.push({
      key: f.noteId,
      title: `Javite se: ${f.customerName}`,
      detail: f.late ? `Kasni od ${dmy(f.followUpOn)}${f.body ? ` · ${f.body}` : ""}` : f.body || f.outcomeLabel,
      urgent: f.late,
      href: `/portal/kupci/${f.customerId}/preporuke`,
      cta: "Otvorite",
    });
  if (overdue.length)
    tasks.push({
      key: "naplata",
      title: `${countOf(overdue.length, ["kupac kasni", "kupca kasne", "kupaca kasni"])} sa plaćanjem`,
      detail: `Najviše: ${overdue[0].customerName}, ${whole(overdue[0].overdueTotal)}`,
      amount: overdueTotal,
      urgent: true,
      href: "/portal/dugovanja?red=dospelo&smer=desc",
      cta: "Pogledajte",
    });
  if (orderCounts.novi)
    tasks.push({
      key: "zahtevi",
      title: countOf(orderCounts.novi, ["nova porudžbina sa portala", "nove porudžbine sa portala", "novih porudžbina sa portala"]),
      detail: names(newOrders.map((o) => o.customerName)),
      // Lista vraća najviše 200 redova; iznos se prikazuje samo kada je potpun.
      amount: newOrders.length >= orderCounts.novi ? newOrders.reduce((s, o) => s + o.grossTotal, 0) : undefined,
      href: "/portal/zahtevi?stanje=novi",
      cta: "Pogledajte",
    });
  if (openRequests.length)
    tasks.push({
      key: "upiti",
      title: `${countOf(openRequests.length, ["upit kupca", "upita kupaca", "upita kupaca"])} bez odgovora`,
      detail: names(openRequests.map((r) => r.customerName)),
      href: "/portal/zahtevi/uslovi",
      cta: "Pogledajte",
    });
  if (customersToCall)
    tasks.push({
      key: "preporuke",
      title: `${countOf(customersToCall, ["kupac kasni", "kupca kasne", "kupaca kasni"])} sa uobičajenom kupovinom`,
      detail: "Prošao je rok u kome obično dopunjuju bar jedan artikal",
      href: "/portal/preporuke",
      cta: "Koga pozvati",
    });
  if (accountsWaiting)
    tasks.push({
      key: "nalozi",
      title: `${countOf(accountsWaiting, ["nalog kupca čeka", "naloga kupaca čekaju", "naloga kupaca čeka"])} potvrdu`,
      detail: "Poziv se izdaje kada potvrdite firmu i osobu",
      href: "/portal/kupci/nalozi",
      cta: "Otvorite",
    });

  const { current, previous } = data;
  const range = `from=${current.from}&to=${current.to}`;
  const avgNow = averageInvoice(current.net, current.invoiceCount);
  const avgBefore = averageInvoice(previous.net, previous.invoiceCount);

  return (
    <div className={styles.home}>
      <section className={styles.top} id="pregled-vlasnika" aria-label="Poslednjih 30 dana">
        <div className={styles.kpis}>
          <Kpi label="Promet, 30 dana" value={whole(current.net)} delta={deltaPercent(current.net, previous.net)} href={`/portal/analitika?${range}`} spark={data.weeks.map((w) => w.net)} lead />
          <Kpi label="Fakture, 30 dana" value={quantity(current.invoiceCount)} delta={deltaPercent(current.invoiceCount, previous.invoiceCount)} href={`/portal/prodaja?${range}`} spark={data.weeks.map((w) => w.invoiceCount)} />
          <Kpi label="Prosečna faktura" value={avgNow === null ? "—" : whole(avgNow)} delta={avgNow === null || avgBefore === null ? null : deltaPercent(avgNow, avgBefore)} href={`/portal/analitika?${range}`} spark={data.weeks.map((w) => averageInvoice(w.net, w.invoiceCount) ?? 0)} />
          {debts ? (
            <Kpi
              label="Dospelo, nenaplaćeno"
              value={whole(overdueTotal)}
              note={`od ukupno ${whole(debts.reduce((s, d) => s + d.total, 0))}`}
              href="/portal/dugovanja?red=dospelo&smer=desc"
            />
          ) : null}
        </div>
        <Goal month={data.month} today={today} />
      </section>

      <Trend trend={data.trend} />

      {workQueue}

      <section className="portal-panel" aria-labelledby="ceka-vas-naslov">
        <div className="portal-section-header">
          <div>
            <h2 id="ceka-vas-naslov">Čeka Vas</h2>
            {tasks.length ? null : <p>Trenutno ništa ne čeka Vašu odluku.</p>}
          </div>
        </div>
        {tasks.length ? (
          <ul className={styles.tasks}>
            {tasks.map((t) => (
              <li key={t.key} data-urgent={t.urgent || undefined}>
                <div>
                  <strong>{t.title}</strong>
                  <span>{t.detail}</span>
                </div>
                <b>{t.amount === undefined ? "" : whole(t.amount)}</b>
                <Link className="portal-button" href={t.href} aria-label={`${t.cta}: ${t.title}`}>{t.cta}</Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className={styles.pair}>
        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Najveći kupci</h2>
              <p>Promet u poslednjih 30 dana, bez PDV-a.</p>
            </div>
            <Link className="portal-section-link" href={`/portal/analitika?prikaz=kupci&${range}`}>Svi kupci →</Link>
          </div>
          {data.top.length ? (
            <ol className={styles.ranks}>
              {data.top.map((c) => (
                <li key={c.customerId}>
                  <Link href={`/portal/kupci/${c.customerId}`}>{c.label}</Link>
                  <b>{whole(c.net)}</b>
                  <i style={{ transform: `scaleX(${Math.max(0.01, c.net / data.top[0].net)})` }} aria-hidden="true" />
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.empty}>U poslednjih 30 dana nema faktura.</p>
          )}
        </section>

        <section className="portal-panel">
          <div className="portal-section-header">
            <div>
              <h2>Kupuju manje nego ranije</h2>
              <p>Poslednjih 30 dana prema 30 dana pre toga.</p>
            </div>
          </div>
          {data.drops.length ? (
            <ul className={styles.drops}>
              {data.drops.map((c) => (
                <li key={c.customerId}>
                  <Link href={`/portal/kupci/${c.customerId}`}>{c.label}</Link>
                  <b>−{whole(c.previous - c.current)}</b>
                  <span>{c.current > 0 ? `sa ${whole(c.previous)} na ${whole(c.current)}` : `ranije ${whole(c.previous)}, sada bez kupovine`}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>Nijedan kupac ne kupuje manje nego u prethodnih 30 dana.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function Kpi({ label, value, delta, note, href, lead, spark }: { spark?: number[]; label: string; value: string; delta?: number | null; note?: string; href: string; lead?: boolean }) {
  const rounded = delta === null || delta === undefined ? null : Math.round(delta);
  return (
    <Link href={href} className={styles.kpi} data-lead={lead || undefined}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small data-dir={rounded === null || rounded === 0 ? undefined : rounded > 0 ? "up" : "down"}>
        {note ??
          (rounded === null
            ? "nema ranijeg perioda za poređenje"
            : rounded === 0
              ? "isto kao prethodnih 30 dana"
              : rounded > 0
                ? `▲ ${percent(rounded)} više nego prethodnih 30 dana`
                : `▼ ${percent(-rounded)} manje nego prethodnih 30 dana`)}
      </small>
      {spark ? <Spark values={spark} /> : null}
    </Link>
  );
}

function Goal({ month, today }: { month: OwnerOverviewData["month"]; today: string }) {
  const name = new Intl.DateTimeFormat("sr-Latn-RS", { month: "long", timeZone: "UTC" }).format(new Date(`${today}T12:00:00Z`));
  const { goal, sold, progress } = month;
  if (!goal || !progress)
    return (
      <div className={styles.goal}>
        <p>Postavite mesečni cilj prometa i ovde ćete svakog dana videti koliko je ostalo.</p>
        <OwnerGoalForm value="" label="Postavite cilj" />
      </div>
    );
  return (
    <div className={styles.goal}>
      <div className={styles.goalHead}>
        <h2>{`Cilj za ${name}`}</h2>
        <strong>{percent(progress.percent)}</strong>
      </div>
      <div className={styles.track} role="progressbar" aria-label={`Cilj za ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, progress.percent))}>
        <i style={{ transform: `scaleX(${Math.min(100, Math.max(0, progress.percent)) / 100})` }} />
      </div>
      <p>
        {`${whole(sold)} od ${whole(goal)}. `}
        {progress.reached
          ? "Cilj je ispunjen."
          : progress.daysLeft === 0
            ? `Danas je poslednji dan, nedostaje ${whole(progress.left)}.`
            : `Nedostaje ${whole(progress.left)}, a ${progress.daysLeft === 1 ? "ostao je još 1 dan" : `do kraja meseca je još ${countOf(progress.daysLeft, ["dan", "dana", "dana"])}`}.`}
        {!progress.reached && progress.projected !== null && progress.daysLeft > 1 ? ` Ovim tempom mesec se završava na oko ${whole(progress.projected)}.` : ""}
      </p>
      <OwnerGoalForm value={quantity(goal)} label="Promenite cilj" />
    </div>
  );
}

/** Tok poslednjih 12 nedelja ispod brojke; bez ose, samo pravac. */
function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 0);
  if (!max) return null;
  return (
    <svg className={styles.spark} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
      <path d={linePath(sampleCurve(values.map((v) => Math.max(0, v) / max), 73))} />
    </svg>
  );
}

/** Promet kroz vreme; klik na nedelju ili mesec otvara Analitiku za taj period. */
function Trend({ trend }: { trend: OwnerOverviewData["trend"] }) {
  const href = (b: { from: string; to: string }) => `/portal/analitika?from=${b.from}&to=${b.to}`;
  const modes = [
    trendMode({ key: "30", name: "30 dana", unit: "dan", ...trend.days, beforeName: "prethodnih 30 dana" }),
    trendMode({ key: "12n", name: "12 nedelja", unit: "nedelja", ...trend.weeks, beforeName: "prošle godine", href }),
    ...(trend.months ? [trendMode({ key: "12m", name: "12 meseci", unit: "mesec", ...trend.months, beforeName: "prošle godine", href })] : []),
  ];
  const { buckets } = trend.weeks;
  return (
    <section className="portal-panel">
      <div className="portal-section-header">
        <div>
          <h2>Kretanje prometa</h2>
          <p>Bez PDV-a. Pređite preko linije da vidite iznos, a klik na nedelju otvara Analitiku.</p>
        </div>
        <Link className="portal-section-link" href={`/portal/analitika?from=${buckets[0].from}&to=${buckets[buckets.length - 1].to}`}>Analitika →</Link>
      </div>
      <TrendChart modes={modes} initial="12n" label="Kretanje prometa" legend={{ now: "promet", before: "ranije" }} />
    </section>
  );
}
