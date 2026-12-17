"use client";

import Link from "next/link";
import { Fragment, useDeferredValue, useMemo, useState } from "react";
import { SortHeader } from "@/components/portal/SortHeader";
import { telHref } from "@/lib/sales-tools/customerDesk.mjs";
import type { IdleBuyer, IdleRow, IdleStock } from "@/lib/stock/idle-stock-service";
import { DEFAULT_IDLE, filterIdle, IDLE_CHOICES, idleByBrand } from "@/lib/stock/idleStock.mjs";
import { foldText } from "@/lib/stock/lagerSearch.mjs";
import { staleNote, workdaysSince } from "@/lib/stock/stockAge.mjs";
import { nextSort, sortRows } from "@/lib/ui/sortRows.mjs";
import { articleBuyersAction } from "./actions";
import styles from "./RobaStoji.module.css";

/** Filteri rade u pregledaču; kupci artikla se čitaju sa servera tek kad se red otvori. */

const STEP = 200;
type SortKey = "artikal" | "stanje" | "vrednost" | "poslednja" | "godina" | "kupci";
const SORT: Record<SortKey, { value: (r: IdleRow) => string | number | null; first: "asc" | "desc" }> = {
  artikal: { value: (r) => r.name, first: "asc" },
  stanje: { value: (r) => r.stock, first: "desc" },
  vrednost: { value: (r) => r.value, first: "desc" },
  // Nikad prodato je najstarije: ide pre svih datuma, ne na kraj kao prazna vrednost.
  poslednja: { value: (r) => r.lastSaleOn ?? "0000", first: "asc" },
  godina: { value: (r) => r.sold12, first: "asc" },
  kupci: { value: (r) => r.buyers, first: "desc" },
};

const qty = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 3 });
const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const money = (n: number) => n.toLocaleString("sr-Latn-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.`;
const unitLabel = (u: string | null) => (u ? (u.toUpperCase() === "LIT" ? "L" : u.toLowerCase()) : "");
const choiceLabel = (c: string) => (c === "nikad" ? "Nikad prodato" : c === "3" || c === "24" ? `${c} meseca` : `${c} meseci`);
/** Srpska množina: 1 artikal, 2–4 artikla, 5+ artikala. */
const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10;
  const dd = n % 100;
  return d === 1 && dd !== 11 ? one : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many;
};
/** „pre 14 meseci“ / „pre 3 godine“ — od poslednje prodaje do danas. */
function ago(from: string, today: string) {
  const days = Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000);
  const months = Math.floor(days / 30.4);
  if (months < 1) return days === 0 ? "danas" : `pre ${days} ${plural(days, "dan", "dana", "dana")}`;
  if (months < 24) return `pre ${months} ${plural(months, "mesec", "meseca", "meseci")}`;
  const years = Math.floor(months / 12);
  return `pre ${years} ${plural(years, "godinu", "godine", "godina")}`;
}

type Buyers = { total: number; buyers: IdleBuyer[] } | "ucitavam" | "greska";

export function IdleTable({ data }: { data: IdleStock }) {
  const [choice, setChoice] = useState<string>(DEFAULT_IDLE);
  const [brand, setBrand] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [includeNew, setIncludeNew] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "vrednost", dir: "desc" });
  const [limit, setLimit] = useState(STEP);
  const [open, setOpen] = useState<string | null>(null);
  const [buyers, setBuyers] = useState<Record<string, Buyers>>({});
  const deferredQ = useDeferredValue(q);

  // Zbir po brendu gleda sve filtere osim samog brenda, da se drugi brend može izabrati.
  const matching = useMemo(() => {
    const words = foldText(deferredQ).split(" ").filter(Boolean);
    return filterIdle(data.rows, { choice, includeNew, words, today: data.today });
  }, [data.rows, data.today, choice, includeNew, deferredQ]);
  const brands = useMemo(() => idleByBrand(matching), [matching]);
  const found = useMemo(() => {
    const list = brand ? matching.filter((r) => r.brand === brand) : matching;
    return sortRows(list, SORT[sort.key].value, sort.dir) as IdleRow[];
  }, [matching, brand, sort]);
  const value = found.reduce((s, r) => s + (r.value ?? 0), 0);
  const noPrice = found.filter((r) => r.value === null).length;
  const newCount = useMemo(() => data.rows.filter((r) => r.isNew).length, [data.rows]);
  const stale = data.stockDate ? staleNote(workdaysSince(data.stockDate, data.today)) : null;

  const load = async (id: string) => {
    setBuyers((b) => ({ ...b, [id]: "ucitavam" }));
    try {
      const r = await articleBuyersAction(id);
      setBuyers((b) => ({ ...b, [id]: r }));
    } catch {
      setBuyers((b) => ({ ...b, [id]: "greska" }));
    }
  };
  const toggle = (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    const have = buyers[id];
    if (!have || have === "greska") void load(id);
  };

  const head = (key: SortKey, label: string, align: "left" | "right" = "left") => (
    <SortHeader
      label={label}
      active={sort.key === key}
      dir={sort.dir}
      align={align}
      onClick={() => setSort((cur) => nextSort(cur, key, SORT[key].first) as { key: SortKey; dir: "asc" | "desc" })}
    />
  );
  const exportHref = `/api/portal/roba-koja-stoji/izvoz?${new URLSearchParams({
    bez: choice,
    ...(brand ? { brend: brand } : {}),
    ...(deferredQ.trim() ? { q: deferredQ.trim() } : {}),
    ...(includeNew ? { nova: "1" } : {}),
  }).toString()}`;

  if (!data.stockDate) return <p className="portal-empty">Lager još nije uvezen, pa se ne zna šta stoji. Otpremite izvoz na ekranu „Uvoz lagera“.</p>;

  return (
    <>
      <section className="portal-panel">
        <div className="portal-metrics">
          <div className="portal-metric" data-tone="warning">
            <span className="portal-metric-label">{brand ?? "Svi brendovi"} · {choice === "nikad" ? "nikad prodato" : `bez prodaje ${choiceLabel(choice)}`}</span>
            <strong className="portal-metric-value">{whole(value)} RSD</strong>
            <small className="portal-metric-context">
              VP vrednost bez PDV-a, bez rabata{noPrice ? ` · ${noPrice} ${plural(noPrice, "artikal", "artikla", "artikala")} bez VP cene nije u zbiru` : ""}
            </small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Artikala</span>
            <strong className="portal-metric-value">{whole(found.length)}</strong>
            <small className="portal-metric-context">od {whole(data.inStock)} na stanju</small>
          </div>
          <div className="portal-metric" data-tone="neutral">
            <span className="portal-metric-label">Udeo u lageru</span>
            <strong className="portal-metric-value">
              {data.inStockValue > 0 ? `${((value / data.inStockValue) * 100).toLocaleString("sr-Latn-RS", { maximumFractionDigits: 1 })} %` : "—"}
            </strong>
            <small className="portal-metric-context">od {whole(data.inStockValue)} RSD VP vrednosti celog lagera</small>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.field} role="group" aria-label="Bez prodaje duže od">
            <span>Bez prodaje duže od</span>
            <div className={styles.chips}>
              {IDLE_CHOICES.map((c) => (
                <button key={c} type="button" className={styles.chip} aria-pressed={choice === c} onClick={() => { setChoice(c); setLimit(STEP); }}>
                  {choiceLabel(c)}
                </button>
              ))}
            </div>
          </div>
          <label className={styles.field}>
            <span>Brend</span>
            <select value={brand ?? ""} onChange={(e) => { setBrand(e.target.value || null); setLimit(STEP); }}>
              <option value="">Svi brendovi ({matching.length})</option>
              {brand && !brands.some((b) => b.brand === brand) ? <option value={brand}>{brand} (0)</option> : null}
              {brands.map((b) => (
                <option key={b.brand} value={b.brand}>{b.brand} ({b.count}) — {whole(b.value)} RSD</option>
              ))}
            </select>
          </label>
          <label className={`${styles.field} ${styles.grow}`}>
            <span>Pretraga</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Naziv ili šifra" autoComplete="off" spellCheck={false} />
          </label>
          {newCount ? (
            <label className={styles.check}>
              <input type="checkbox" checked={includeNew} onChange={(e) => setIncludeNew(e.target.checked)} />
              I nova roba ({newCount})
            </label>
          ) : null}
          <a className="portal-button" href={exportHref} download title="Svi redovi koji odgovaraju filterima">Excel</a>
        </div>

        <p className={styles.info}>
          Lager od <b>{dmy(data.stockDate)}</b>
          {stale ? <span className={styles.stale}> ({stale})</span> : null}.{" "}
          {data.salesSince ? <>Prodaja po fakturama od <b>{dmy(data.salesSince)}</b>; „nikad“ znači da od tada nije prodato. </> : null}
          {newCount ? "Nova roba je stigla u poslednjih 90 dana i još nije prodata, pa je sklonjena dok je ne uključite. " : ""}
          {data.unlinked ? `Još ${data.unlinked} ${plural(data.unlinked, "šifra", "šifre", "šifara")} sa lagera nema vezu sa šifarnikom, pa im se prodaja ne zna i nisu ovde.` : ""}
        </p>

        <div className={styles.tablewrap}>
          <table className={styles.table} data-sort="off">
            <thead>
              <tr>
                {head("artikal", "Artikal")}
                {head("stanje", "Stanje", "right")}
                {head("vrednost", "VP vrednost", "right")}
                {head("poslednja", "Poslednja prodaja")}
                {head("godina", "Prodato 12 meseci", "right")}
                {head("kupci", "Kupaca", "right")}
              </tr>
            </thead>
            <tbody>
              {found.length === 0 ? (
                <tr><td colSpan={6} className={styles.empty}>Nema robe koja stoji za ovaj izbor.</td></tr>
              ) : null}
              {found.slice(0, limit).map((r) => {
                const isOpen = open === r.id;
                const unit = unitLabel(r.unit);
                return (
                  <Fragment key={r.id}>
                    <tr className={isOpen ? styles.openRow : undefined}>
                      <td className={styles.article}>
                        <button type="button" className={styles.articleButton} aria-expanded={isOpen} aria-controls={isOpen ? `kupci-${r.id}` : undefined} onClick={() => toggle(r.id)}>
                          <span className={styles.arrow} aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
                          <span className={styles.name}>{r.name}</span>
                        </button>
                        <span className={styles.sub}>
                          <span className={styles.code}>{r.code}</span> · {r.brand}
                          {r.outOfProgramme ? <span className={styles.tag}>van programa</span> : null}
                          {r.isNew ? <span className={styles.tag}>nova roba</span> : null}
                        </span>
                      </td>
                      <td className={styles.num} data-label="Stanje">
                        {qty(r.stock)} {unit}
                        {r.arrivedOn ? <span className={styles.sub}>stiglo {dmy(r.arrivedOn)}</span> : null}
                      </td>
                      <td className={styles.num} data-label="VP vrednost">
                        <b>{r.value === null ? "—" : whole(r.value)}</b>
                        <span className={styles.sub}>{r.price === null ? "nema VP cene" : `${money(r.price)} / ${unit || "JM"}`}</span>
                      </td>
                      <td data-label="Poslednja prodaja">
                        {r.lastSaleOn ? dmy(r.lastSaleOn) : "nikad"}
                        {r.lastSaleOn ? <span className={styles.sub}>{ago(r.lastSaleOn, data.today)}</span> : null}
                      </td>
                      <td className={styles.num} data-label="Prodato 12 meseci">{r.sold12 ? `${qty(r.sold12)} ${unit}` : "0"}</td>
                      <td className={styles.num} data-label="Kupaca">{r.buyers}</td>
                    </tr>
                    {isOpen ? (
                      <tr className={styles.detailRow}>
                        <td colSpan={6} id={`kupci-${r.id}`}>
                          <BuyerList state={buyers[r.id] ?? "ucitavam"} row={r} today={data.today} onRetry={() => void load(r.id)} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.more} aria-live="polite">
          {found.length > limit ? (
            <>
              Prikazano {limit} od {found.length}.{" "}
              <button type="button" className={styles.chip} onClick={() => setLimit((n) => n + STEP)}>Prikažite još</button>
            </>
          ) : (
            `${found.length} ${plural(found.length, "artikal", "artikla", "artikala")}.`
          )}
        </p>
      </section>
    </>
  );
}

function BuyerList({ state, row, today, onRetry }: { state: Buyers; row: IdleRow; today: string; onRetry: () => void }) {
  if (state === "ucitavam") return <p className={styles.note} role="status">Učitavam kupce…</p>;
  if (state === "greska") {
    return (
      <p className={styles.note} role="alert">
        Kupci nisu učitani. <button type="button" className={styles.chip} onClick={onRetry}>Pokušajte ponovo</button>
      </p>
    );
  }
  if (!state.buyers.length) return <p className={styles.note}>Nema kupca koji je ovo uzimao po uvezenim fakturama.</p>;
  const unit = unitLabel(row.unit);
  return (
    <div className={styles.buyers}>
      <h3>
        Ko je uzimao{state.total > state.buyers.length ? ` — prvih ${state.buyers.length} od ${state.total}` : ""}
        <small> po ukupnoj količini</small>
      </h3>
      <ul>
        {state.buyers.map((b) => (
          <li key={b.customerId}>
            <div className={styles.buyerMain}>
              <Link href={`/portal/kupci/${b.customerId}`}>{b.name}</Link>
              <span className={styles.sub}>{[b.city, b.reps.length ? b.reps.join(", ") : "bez komercijaliste"].filter(Boolean).join(" · ")}</span>
            </div>
            <div>
              <b>{qty(b.quantity)} {unit}</b>
              <span className={styles.sub}>
                {b.purchases} {plural(b.purchases, "faktura", "fakture", "faktura")}
                {b.lastPrice === null ? "" : ` · plaćao ${money(b.lastPrice)}`}
              </span>
            </div>
            <div>
              poslednji put {dmy(b.lastOn)}
              <span className={styles.sub}>{b.lastAnyOn ? `poslednja faktura ${ago(b.lastAnyOn, today)}` : ""}</span>
            </div>
            <div className={styles.phones}>
              {b.contactName ? <span className={styles.sub}>{b.contactName}</span> : null}
              {b.phones.length ? b.phones.map((p) => <a key={p} href={telHref(p) ?? undefined}>{p}</a>) : <span className={styles.sub}>nema telefona</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
