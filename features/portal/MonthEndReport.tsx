import Link from "next/link";
import { Metric, SectionHeader } from "@/components/portal/PortalPrimitives";
import { SalesBars } from "@/features/portal/SalesAnalytics";
import { dmy } from "@/lib/ordering/panelFormat.mjs";
import type { SalesBreakdownRow } from "@/lib/sales/queries";
import type { MonthEndGroup } from "@/lib/stock/monthEnd.mjs";
import type { MonthEndMonth, MonthEndView } from "@/lib/stock/month-end-service";

/** Lager na kraju meseca — prikaz (podatke učitava strana `/portal/zalihe/kraj-meseca`). */
export const MONTH_END_PATH = "/portal/zalihe/kraj-meseca";
const MONEY = new Intl.NumberFormat("sr-Latn-RS", { maximumFractionDigits: 0 });
const COUNT = new Intl.NumberFormat("sr-Latn-RS");
const MONTHS = ["januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septembar", "oktobar", "novembar", "decembar"];
const monthName = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}.`;
const day = (iso: string) => dmy(new Date(`${iso}T12:00:00Z`));
const money = (v: number) => MONEY.format(Math.round(v));

function Change({ now, before }: { now: number; before: number | null }) {
  if (before === null) return <span className="portal-table-sub">—</span>;
  if (before <= 0) return now > 0 ? <span className="sales-delta" data-trend="new">novo</span> : <span className="portal-table-sub">—</span>;
  const pct = Math.round(((now - before) / before) * 100);
  const trend = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
  return (
    <span className="sales-delta" data-trend={trend}>
      {pct > 0 ? "↑" : pct < 0 ? "↓" : ""}
      {Math.abs(pct)} %
    </span>
  );
}


export type MonthEndTotal = { value: number; previous: number | null; inStock: number; previousInStock: number | null; unpriced: number; lines: number };

export function MonthEndReport({
  months,
  selected,
  compare,
  target,
  groups,
  total,
  view,
  mode,
}: {
  months: readonly MonthEndMonth[];
  selected: MonthEndMonth;
  compare: MonthEndMonth | null;
  target: string;
  groups: readonly MonthEndGroup[];
  total: MonthEndTotal;
  view: MonthEndView;
  mode: "godina" | "mesec";
}) {
  const compareLabel = compare ? monthName(compare.month) : null;
  const href = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(Object.entries({ mesec: selected.month, poredi: mode === "mesec" ? "mesec" : null, po: view === "grupa" ? "grupa" : null, ...changes }).filter((e): e is [string, string] => Boolean(e[1])));
    return `${MONTH_END_PATH}${next.size ? `?${next.toString()}` : ""}`;
  };
  const asRows = (key: "value" | "previous") =>
    groups.map((g) => ({ key: g.key, label: g.label, net: (key === "value" ? g.value : g.previous) ?? 0 }) as unknown as SalesBreakdownRow);
  const partial = selected.snapshotDate !== selected.month;

  return (
    <>
      <section className="portal-panel">
        <SectionHeader
          title={`Stanje za ${monthName(selected.month)}`}
          description={
            partial
              ? `Poslednji potvrđen lager u ovom mesecu je od ${day(selected.snapshotDate)}; menja se dok mesec traje.`
              : `Stanje na dan ${day(selected.snapshotDate)}${selected.source === "istorija" ? " (istorijski izvoz)" : ""}.`
          }
        />
        <form className="sales-compare" method="get" action={MONTH_END_PATH}>
          <label>
            <span>Mesec: </span>
            <select name="mesec" defaultValue={selected.month}>
              {months.map((m) => (
                <option key={m.month} value={m.month}>{monthName(m.month)}</option>
              ))}
            </select>
          </label>
          {mode === "mesec" ? <input type="hidden" name="poredi" value="mesec" /> : null}
          {view === "grupa" ? <input type="hidden" name="po" value="grupa" /> : null}
          <button type="submit" className="portal-button" data-variant="secondary">Prikažite</button>
        </form>
        <nav className="sales-compare" aria-label="Poredi sa">
          <span>Poredi sa:</span>
          <Link href={href({ poredi: null })} aria-current={mode === "godina" ? "true" : undefined}>Isti mesec prošle godine</Link>
          <Link href={href({ poredi: "mesec" })} aria-current={mode === "mesec" ? "true" : undefined}>Prethodni mesec</Link>
        </nav>
        <nav className="sales-compare" aria-label="Prikaz">
          <span>Po:</span>
          <Link href={href({ po: null })} aria-current={view === "brend" ? "true" : undefined}>Brendu</Link>
          <Link href={href({ po: "grupa" })} aria-current={view === "grupa" ? "true" : undefined}>Grupi proizvoda</Link>
        </nav>
        <div className="portal-metrics">
          <Metric
            label="VP vrednost lagera"
            value={`${money(total.value)} RSD`}
            change={total.previous !== null && total.previous > 0 ? `${total.value >= total.previous ? "+" : ""}${Math.round(((total.value - total.previous) / total.previous) * 100)} %` : undefined}
            tone={total.previous === null || total.previous <= 0 ? "neutral" : total.value >= total.previous ? "success" : "danger"}
            context={compare ? `${compareLabel}: ${money(total.previous ?? 0)} RSD` : `nema snimka za ${monthName(target)}`}
          />
          <Metric
            label="Šifara na stanju"
            value={COUNT.format(total.inStock)}
            context={total.previousInStock !== null ? `${compareLabel}: ${COUNT.format(total.previousInStock)}` : undefined}
          />
          <Metric
            label="Na stanju bez VP cene"
            value={COUNT.format(total.unpriced)}
            tone={total.unpriced ? "warning" : "neutral"}
            context={total.unpriced ? "ne ulaze u vrednost (snimak pre čuvanja cena ili izvoz bez VP cene)" : "sve stavke imaju VP cenu"}
          />
        </div>
      </section>

      <section className="portal-panel">
        <SectionHeader
          title={view === "brend" ? "Po brendu" : "Po grupi proizvoda"}
          description={`Vrednost = količina × VP cena iz izveštaja tog dana.${compare ? "" : ` Za ${monthName(target)} nema sačuvanog stanja — dodajte ga izvozom na poslednji dan tog meseca.`}`}
        />
        <SalesBars rows={asRows("value")} previous={compare ? asRows("previous") : null} label={compareLabel ?? undefined} nowLabel={monthName(selected.month)} />
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr>
                <th scope="col">{view === "brend" ? "Brend" : "Grupa proizvoda"}</th>
                <th scope="col">VP vrednost</th>
                {compare ? <th scope="col">{compareLabel}</th> : null}
                {compare ? <th scope="col">Promena</th> : null}
                <th scope="col">Šifara na stanju</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.key}>
                  <th scope="row">{g.label}</th>
                  <td className="portal-table-number">
                    <strong>{money(g.value)}</strong>
                    {g.unpriced ? <small className="portal-table-sub">{g.unpriced} na stanju bez VP cene</small> : null}
                  </td>
                  {compare ? <td className="portal-table-number">{money(g.previous ?? 0)}</td> : null}
                  {compare ? <td className="portal-table-number"><Change now={g.value} before={g.previous} /></td> : null}
                  <td className="portal-table-number">
                    {COUNT.format(g.inStock)}
                    {g.previousInStock !== null ? <small className="portal-table-sub">{compareLabel}: {COUNT.format(g.previousInStock)}</small> : null}
                  </td>
                </tr>
              ))}
              {groups.length === 0 ? (
                <tr><td colSpan={compare ? 5 : 3}>Nema stavki za ovaj mesec.</td></tr>
              ) : null}
            </tbody>
            {groups.length ? (
              <tfoot>
                <tr>
                  <th scope="row">Ukupno</th>
                  <td className="portal-table-number"><strong>{money(total.value)}</strong></td>
                  {compare ? <td className="portal-table-number">{money(total.previous ?? 0)}</td> : null}
                  {compare ? <td className="portal-table-number"><Change now={total.value} before={total.previous} /></td> : null}
                  <td className="portal-table-number">{COUNT.format(total.inStock)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </section>

      <section className="portal-panel">
        <SectionHeader title="Sačuvani meseci" description="Svaki potvrđen lager upisuje stanje svog meseca (noviji dan zamenjuje stariji). Ranije godine: otpremite izvoz „Stanje zaliha“ na poslednji dan meseca i izaberite „Sačuvajte kao stanje na kraju meseca“. Ne briše se." />
        <div className="portal-table-wrap">
          <table className="portal-table">
            <thead>
              <tr><th scope="col">Mesec</th><th scope="col">Stanje na dan</th><th scope="col">Izvor</th><th scope="col">Stavki</th><th scope="col">VP vrednost</th></tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <th scope="row"><Link href={href({ mesec: m.month })}>{monthName(m.month)}</Link></th>
                  <td>{day(m.snapshotDate)}</td>
                  <td>{m.source === "istorija" ? "istorijski izvoz" : "potvrđen lager"}</td>
                  <td className="portal-table-number">{COUNT.format(m.lines)}{m.priced < m.lines ? <small className="portal-table-sub"> · {COUNT.format(m.lines - m.priced)} bez cene</small> : null}</td>
                  <td className="portal-table-number">{m.priced ? money(m.value) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
