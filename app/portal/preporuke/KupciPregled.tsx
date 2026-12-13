import Link from "next/link";
import { ClickableRows } from "@/components/portal/ClickableRows";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { SortHeader } from "@/components/portal/SortHeader";
import { DateRangeField } from "@/components/portal/DateRangeField";
import { isAllTime, periodLabel } from "@/lib/portal/periodMemory.mjs";
import { sortRows } from "@/lib/ui/sortRows.mjs";
import type { RecommendationCustomerCount } from "@/lib/recommendations/query";

/**
 * Preporuke — lista kupaca sa brojem preporuka (2026-11-10).
 *
 * Komercijalista ovde bira kupca; klik otvara samo preporuke tog kupca
 * (`/portal/kupci/[id]/preporuke`), gde se pravi ponuda ili artikal odbija sa
 * razlogom — posle čega je broj ovde manji. Detaljan pregled po artiklima
 * ostaje na `?prikaz=artikli` (vlasnik i kancelarija).
 */
/** Kolone za ređanje (adresa: ?red=…&smer=…) i njihov prirodan prvi smer. */
const KOLONE = {
  kupac: { value: (r: RecommendationCustomerCount) => r.customerName, first: "asc" },
  ponuda: { value: (r: RecommendationCustomerCount) => r.total, first: "desc" },
  kasni: { value: (r: RecommendationCustomerCount) => r.overdue, first: "desc" },
  sada: { value: (r: RecommendationCustomerCount) => r.due, first: "desc" },
  uskoro: { value: (r: RecommendationCustomerCount) => r.dueSoon, first: "desc" },
} as const;
type Kolona = keyof typeof KOLONE;

type Debt = { total: number; overdue: number };
type Contact = { lastOn: string; outcomeLabel: string; followUpOn: string | null };

const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;

export function KupciPregled({
  rows,
  debts = null,
  contacts = new Map(),
  today = "",
  q,
  red,
  smer,
  hasRun,
  asOfDate,
  showDetailLink,
  period = { from: null, to: null },
}: {
  rows: RecommendationCustomerCount[];
  /** null = korisnik ne vidi dugovanja; inače dug po kupcu iz tabele kancelarije. */
  debts?: Map<string, Debt> | null;
  contacts?: Map<string, Contact>;
  today?: string;
  q: string;
  hasRun: boolean;
  asOfDate: string | null;
  showDetailLink: boolean;
  red?: string;
  smer?: string;
  /** Period „kupovao u periodu" (2026-11-15); prazan = sve vreme. */
  period?: { from: string | null; to: string | null };
}) {
  const key: Kolona = red && red in KOLONE ? (red as Kolona) : "ponuda";
  const dir: "asc" | "desc" = smer === "asc" || smer === "desc" ? smer : KOLONE[key].first;
  const href = (k: Kolona) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    // Period se nosi i kroz ređanje, inače bi klik na kolonu vratio na zapamćen period.
    p.set("from", period.from ?? "");
    p.set("to", period.to ?? "");
    p.set("red", k);
    p.set("smer", k === key ? (dir === "asc" ? "desc" : "asc") : KOLONE[k].first);
    return `/portal/preporuke?${p.toString()}`;
  };
  const head = (k: Kolona, text: string, right = false) => (
    <SortHeader label={text} active={k === key} dir={dir} href={href(k)} align={right ? "right" : "left"} className={right ? "pk-num" : undefined} />
  );
  const t = q.trim().toLocaleLowerCase("sr-Latn");
  const shown = sortRows(t ? rows.filter((r) => r.customerName.toLocaleLowerCase("sr-Latn").includes(t)) : rows, KOLONE[key].value, dir);
  const total = rows.reduce((s, r) => s + r.total, 0);

  return (
    <>
      <PageHeader
        eyebrow="Moji kupci"
        title="Preporuke"
        description="Kupci kojima je vreme za novu porudžbinu. Kliknite na kupca da vidite šta da mu ponudite."
        meta={
          hasRun ? (
            <span>
              {rows.length} kupaca · {total} artikala za ponudu{asOfDate ? ` · obračun ${asOfDate.split("-").reverse().join(".")}.` : ""}
            </span>
          ) : undefined
        }
        actions={showDetailLink ? <Link className="rr-link" href="/portal/preporuke?prikaz=artikli">Detaljno po artiklima →</Link> : undefined}
      />

      <section className="portal-panel">
        <form method="get" className="rr-filters" role="search" aria-label="Pretraga kupaca">
          <DateRangeField nameOd="from" nameDo="to" defaultOd={period.from} defaultDo={period.to} zapamti />
          <label>
            <span>Kupac</span>
            <input type="search" name="q" defaultValue={q} placeholder="Upišite ime kupca" autoComplete="off" />
          </label>
          <input type="hidden" name="red" value={key} />
          <input type="hidden" name="smer" value={dir} />
          <button type="submit">Traži</button>
        </form>
        {isAllTime(period) ? null : (
          <p className="pk-period" role="status">
            Broje se samo artikli koje je kupac kupovao u periodu {periodLabel(period)} Da li kasni, računa se iz cele istorije.
          </p>
        )}

        {!hasRun ? (
          <p className="pk-empty">Preporuke još nisu izračunate.</p>
        ) : (
          <ClickableRows className="portal-table-wrap">
            <table className="portal-table rr-table rr-table--rows pk-table">
              <thead>
                <tr>
                  {head("kupac", "Kupac")}
                  {head("ponuda", "Za ponudu", true)}
                  {head("kasni", "Kasni", true)}
                  {head("sada", "Treba sada", true)}
                  {head("uskoro", "Uskoro", true)}
                  {debts ? <th scope="col" className="pk-num">Duguje</th> : null}
                  <th scope="col">Razgovor</th>
                  <th scope="col" aria-label="Otvaranje" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.customerId}>
                    <th scope="row">
                      <Link className="rr-row-link" href={`/portal/kupci/${r.customerId}/preporuke`}>{r.customerName}</Link>
                    </th>
                    <td className="pk-num" data-label="Za ponudu"><span className="pk-count">{r.total}</span></td>
                    <td className="pk-num" data-label="Kasni">{r.overdue ? <span className="pk-late">{r.overdue}</span> : "—"}</td>
                    <td className="pk-num" data-label="Treba sada">{r.due || "—"}</td>
                    <td className="pk-num" data-label="Uskoro">{r.dueSoon || "—"}</td>
                    {debts ? (
                      <td className="pk-num" data-label="Duguje">
                        {(() => {
                          const d = debts.get(r.customerId);
                          if (!d) return "—";
                          return d.overdue > 0 ? <span className="pk-late">{whole(d.total)}</span> : whole(d.total);
                        })()}
                      </td>
                    ) : null}
                    <td data-label="Razgovor">
                      {(() => {
                        const c = contacts.get(r.customerId);
                        if (!c) return <span className="zt-muted">—</span>;
                        return (
                          <>
                            {c.followUpOn ? (
                              <span className="pk-follow" data-late={c.followUpOn < today ? "" : undefined}>
                                Javiti se {c.followUpOn <= today ? (c.followUpOn === today ? "danas" : `(${dm(c.followUpOn)})`) : dm(c.followUpOn)}
                              </span>
                            ) : (
                              <span>{c.outcomeLabel}</span>
                            )}
                            <span className="pk-sub">poslednji {dm(c.lastOn)}</span>
                          </>
                        );
                      })()}
                    </td>
                    <td className="pk-open">Otvorite →</td>
                  </tr>
                ))}
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={debts ? 8 : 7}>{t ? "Nema kupca sa tim imenom među preporukama." : isAllTime(period) ? "Nijedan kupac trenutno nema preporuku." : "Nijedan kupac nema preporuku za artikle kupovane u ovom periodu."}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </ClickableRows>
        )}
      </section>
    </>
  );
}
