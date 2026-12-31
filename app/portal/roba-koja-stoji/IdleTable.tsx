"use client";

import Link from "next/link";
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SortHeader } from "@/components/portal/SortHeader";
import { telHref } from "@/lib/sales-tools/customerDesk.mjs";
import type { IdleBuyer, IdleRow, IdleStock } from "@/lib/stock/idle-stock-service";
import { brandStockValue, DEFAULT_IDLE, filterIdle, groupStockValue, IDLE_CHOICES, idleByBrand, idleGroups, selectionTotal } from "@/lib/stock/idleStock.mjs";
import { foldText } from "@/lib/stock/lagerSearch.mjs";
import { staleNote, workdaysSince } from "@/lib/stock/stockAge.mjs";
import { onlyVisible } from "@/lib/ui/selection.mjs";
import { nextSort, sortRows } from "@/lib/ui/sortRows.mjs";
import { useVisibleSelection } from "@/lib/ui/useVisibleSelection";
import { articleBuyersAction } from "./actions";
import styles from "./RobaStoji.module.css";

/**
 * Filteri rade u pregledaču; kupci artikla se čitaju sa servera tek kad se red otvori.
 * Podrazumevano lista po grupama (brend → linija proizvoda), zatvorene grupe sa zbirom; artikli,
 * cele grupe i brendovi se štikliraju, a traka dole sabira VP vrednost označenog.
 */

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
/** „ · 39,8 % lagera grupe“ — prazno kada lager nije poznat. */
const share = (part: number, whole_: number, what: string) =>
  whole_ > 0 ? ` · ${((part / whole_) * 100).toLocaleString("sr-Latn-RS", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %${what}` : "";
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
  const [view, setView] = useState<"grupe" | "lista" | "zbir">("grupe");
  const [groupOrder, setGroupOrder] = useState<"vise" | "manje" | "naziv">("vise");
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [allOpen, setAllOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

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
  const tree = useMemo(() => idleGroups(found, { order: groupOrder }), [found, groupOrder]);
  // Pretraga otvara sve grupe: traženo mora odmah da se vidi.
  const searching = deferredQ.trim() !== "";
  const isOpenGroup = (key: string) => allOpen || searching || openGroups.has(key);
  // Označeno je uvek samo iz prikazanog: promena perioda, brenda ili pretrage skida sakriveno.
  const foundIds = useMemo(() => found.map((r) => r.id), [found]);
  useVisibleSelection(setSelected, foundIds);
  const shownSelected = useMemo(() => onlyVisible(selected, foundIds), [selected, foundIds]);
  const picked = useMemo(() => selectionTotal(found, shownSelected), [found, shownSelected]);
  const setMany = (ids: string[], on: boolean) =>
    setSelected((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  // Isti izbor ređa brendove, grupe i artikle u grupi; klik na zaglavlje kolone posle toga
  // menja samo redosled artikala u grupi (npr. po poslednjoj prodaji).
  const pickOrder = (o: "vise" | "manje" | "naziv") => {
    setGroupOrder(o);
    setSort(o === "naziv" ? { key: "artikal", dir: "asc" } : { key: "vrednost", dir: o === "vise" ? "desc" : "asc" });
  };
  const toggleGroup = (key: string) =>
    setOpenGroups((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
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

  const row = (r: IdleRow, inGroup = false) => {
    const isOpen = open === r.id;
    const unit = unitLabel(r.unit);
    return (
      <Fragment key={r.id}>
        <tr className={[isOpen ? styles.openRow : "", inGroup ? styles.inGroup : ""].filter(Boolean).join(" ") || undefined}>
          <td className={styles.article}>
            <span className={styles.articleLine}>
            <Check checked={selected.has(r.id)} onChange={(on) => setMany([r.id], on)} label={`Označite ${r.name}`} />
            <button type="button" className={styles.articleButton} aria-expanded={isOpen} aria-controls={isOpen ? `kupci-${r.id}` : undefined} onClick={() => toggle(r.id)}>
              <span className={styles.arrow} aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
              <span className={styles.name}>{r.name}</span>
            </button>
            </span>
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
          <tr className={inGroup ? `${styles.detailRow} ${styles.inGroup}` : styles.detailRow}>
            <td colSpan={6} id={`kupci-${r.id}`}>
              <BuyerList state={buyers[r.id] ?? "ucitavam"} row={r} today={data.today} onRetry={() => void load(r.id)} />
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  };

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
        <div className={styles.viewbar}>
          <div className={styles.chips} role="group" aria-label="Prikaz">
            <button type="button" className={styles.chip} aria-pressed={view === "grupe"} onClick={() => setView("grupe")}>Po grupama</button>
            <button type="button" className={styles.chip} aria-pressed={view === "lista"} onClick={() => setView("lista")}>Jedna lista</button>
            <button type="button" className={styles.chip} aria-pressed={view === "zbir"} onClick={() => setView("zbir")}>Zbir po grupama</button>
          </div>
          {view !== "lista" ? (
            <label className={styles.inline}>
              Redosled
              <select value={groupOrder} onChange={(e) => pickOrder(e.target.value as "vise" | "manje" | "naziv")} aria-label="Redosled grupa i artikala">
                <option value="vise">najveća vrednost prvo</option>
                <option value="manje">najmanja vrednost prvo</option>
                <option value="naziv">po nazivu</option>
              </select>
            </label>
          ) : null}
          {view === "grupe" && !searching ? (
            <button type="button" className={styles.linkButton} onClick={() => { setAllOpen((v) => !v); setOpenGroups(new Set()); }}>
              {allOpen ? "Zatvorite sve grupe" : "Otvorite sve grupe"}
            </button>
          ) : null}
          <label className={styles.check}>
            <Check
              checked={found.length > 0 && found.every((r) => selected.has(r.id))}
              mixed={found.some((r) => selected.has(r.id))}
              onChange={(on) => setMany(found.map((r) => r.id), on)}
              label="Označite sve prikazano"
            />
            Označite sve prikazano
          </label>
        </div>

        <p className={styles.info}>
          Lager od <b>{dmy(data.stockDate)}</b>
          {stale ? <span className={styles.stale}> ({stale})</span> : null}.{" "}
          {data.salesSince ? <>Prodaja po fakturama od <b>{dmy(data.salesSince)}</b>; „nikad“ znači da od tada nije prodato. </> : null}
          {newCount ? "Nova roba je stigla u poslednjih 90 dana i još nije prodata, pa je sklonjena dok je ne uključite. " : ""}
          {data.unlinked ? `Još ${data.unlinked} ${plural(data.unlinked, "šifra", "šifre", "šifara")} sa lagera nema vezu sa šifarnikom, pa im se prodaja ne zna i nisu ovde.` : ""}
        </p>

        {view === "zbir" ? (
          <GroupSummary
            tree={tree}
            total={value}
            stockTotal={data.inStockValue}
            byGroup={data.stockValueByGroup}
            selected={selected}
            onSelect={setMany}
            onOpen={(key) => {
              setOpenGroups(new Set([key]));
              setAllOpen(false);
              setView("grupe");
            }}
          />
        ) : (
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
              {view === "lista"
                ? found.slice(0, limit).map((r) => row(r))
                : tree.map((b) => (
                    <Fragment key={b.brand}>
                      <GroupHead
                        level="brand"
                        label={b.label}
                        count={b.count}
                        value={b.value}
                        withoutPrice={b.withoutPrice}
                        rows={b.groups.flatMap((g) => g.rows)}
                        selected={selected}
                        onSelect={setMany}
                      />
                      {b.groups.map((g) => {
                        const gOpen = isOpenGroup(g.key);
                        return (
                          <Fragment key={g.key}>
                            <GroupHead
                              level="group"
                              label={g.rest ? `${b.brand} · ostalo` : g.label}
                              count={g.count}
                              value={g.value}
                              withoutPrice={g.withoutPrice}
                              rows={g.rows}
                              selected={selected}
                              onSelect={setMany}
                              open={gOpen}
                              onToggle={searching || allOpen ? undefined : () => toggleGroup(g.key)}
                            />
                            {gOpen ? g.rows.map((r) => row(r, true)) : null}
                            {gOpen ? (
                              <tr className={`${styles.groupTotal} ${styles.inGroup}`}>
                                <td colSpan={6}>
                                  <div className={styles.groupTotalLine}>
                                  <span>Zbir grupe {g.rest ? `${b.brand} · ostalo` : g.label} · {g.count} {plural(g.count, "artikal", "artikla", "artikala")}{g.withoutPrice ? ` · ${g.withoutPrice} bez VP cene nije u zbiru` : ""}{share(g.value, groupStockValue(b.brand, g.rows, data.stockValueByGroup), " lagera grupe")}</span>
                                  <b>{whole(g.value)} RSD</b>
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  ))}
            </tbody>
          </table>
        </div>
        )}
        <p className={styles.more} aria-live="polite">
          {view !== "lista" ? (
            `${found.length} ${plural(found.length, "artikal", "artikla", "artikala")} u ${tree.reduce((n, b) => n + b.groups.length, 0)} grupa.`
          ) : found.length > limit ? (
            <>
              Prikazano {limit} od {found.length}.{" "}
              <button type="button" className={styles.chip} onClick={() => setLimit((n) => n + STEP)}>Prikažite još</button>
            </>
          ) : (
            `${found.length} ${plural(found.length, "artikal", "artikla", "artikala")}.`
          )}
        </p>
        {picked.count ? (
          <div className={styles.selbar} role="status" aria-live="polite">
            <div>
              <span className={styles.sellabel}>Označeno {whole(picked.count)} {plural(picked.count, "artikal", "artikla", "artikala")}</span>
              <strong>{money(picked.value)} RSD</strong>
              <span className={styles.sub}>
                VP vrednost bez PDV-a, bez rabata
                {picked.withoutPrice ? ` · ${picked.withoutPrice} bez VP cene nije u zbiru` : ""}
              </span>
            </div>
            <form method="post" action="/api/portal/roba-koja-stoji/izvoz" className={styles.selactions}>
              {[...shownSelected].map((id) => <input key={id} type="hidden" name="id" value={id} />)}
              <button type="submit" className="portal-button">Excel označenog</button>
              <button type="button" className={styles.linkButton} onClick={() => setSelected(new Set())}>Poništite izbor</button>
            </form>
          </div>
        ) : null}
      </section>
    </>
  );
}

type Tree = ReturnType<typeof idleGroups<IdleRow>>;

/** Zbir po grupama: brend pa njegove grupe, sa udelom u brendu i u ukupnom; klik otvara grupu. */
function GroupSummary({ tree, total, stockTotal, byGroup, selected, onSelect, onOpen }: { tree: Tree; total: number; stockTotal: number; byGroup: Record<string, number>; selected: ReadonlySet<string>; onSelect: (ids: string[], on: boolean) => void; onOpen: (key: string) => void }) {
  const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString("sr-Latn-RS", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %` : "—");
  // „Od lagera grupe“: koliko VP vrednosti lagera te grupe (i robe koja se prodaje) stoji.
  const own = (idle: number, stock: number) => (
    <>
      <b>{pct(idle, stock)}</b>
      <span className={styles.sub}>od {whole(stock)}</span>
    </>
  );
  const box = (rows: readonly IdleRow[], label: string) => {
    const ids = rows.map((r) => r.id);
    return <Check checked={ids.length > 0 && ids.every((id) => selected.has(id))} mixed={ids.some((id) => selected.has(id))} onChange={(on) => onSelect(ids, on)} label={`Označite ${label}`} />;
  };
  if (!tree.length) return <p className={styles.note}>Nema robe koja stoji za ovaj izbor.</p>;
  return (
    <div className={styles.tablewrap}>
      <table className={`${styles.table} ${styles.summary}`} data-sort="off">
        <thead>
          <tr>
            <th scope="col">Grupa</th>
            <th scope="col" className={styles.num}>Artikala</th>
            <th scope="col" className={styles.num}>VP vrednost</th>
            <th scope="col" className={styles.num}>Udeo u brendu</th>
            <th scope="col" className={styles.num}>Udeo u ukupnom</th>
            <th scope="col" className={styles.num} title="Koliko VP vrednosti lagera te grupe stoji">Od lagera grupe</th>
            <th scope="col" className={styles.num} title="Udeo u VP vrednosti celog lagera">Udeo u celom lageru</th>
          </tr>
        </thead>
        <tbody>
          {tree.map((b) => (
            <Fragment key={b.brand}>
              <tr className={styles.brandRow}>
                <th scope="rowgroup" className={styles.summaryName}>
                  <span className={styles.groupLine}>{box(b.groups.flatMap((g) => g.rows), b.brand)}<span className={styles.groupName}>{b.brand}</span></span>
                </th>
                <td className={styles.num} data-label="Artikala">{b.count}</td>
                <td className={styles.num} data-label="VP vrednost"><b>{whole(b.value)}</b></td>
                <td className={styles.num} data-label="Udeo u brendu">100 %</td>
                <td className={styles.num} data-label="Udeo u ukupnom"><b>{pct(b.value, total)}</b></td>
                <td className={styles.num} data-label="Od lagera brenda">{own(b.value, brandStockValue(b.brand, byGroup))}</td>
                <td className={styles.num} data-label="Udeo u celom lageru"><b>{pct(b.value, stockTotal)}</b></td>
              </tr>
              {b.groups.map((g) => {
                const label = g.rest ? `${b.brand} · ostalo` : g.label;
                return (
                  <tr key={g.key} className={styles.inGroup}>
                    <th scope="row" className={styles.summaryName}>
                      <span className={styles.groupLine}>
                        {box(g.rows, label)}
                        <button type="button" className={styles.groupButton} onClick={() => onOpen(g.key)} title="Otvorite grupu">
                          <span className={styles.groupName}>{label}</span>
                        </button>
                      </span>
                      {g.withoutPrice ? <span className={styles.sub}>{g.withoutPrice} bez VP cene nije u zbiru</span> : null}
                    </th>
                    <td className={styles.num} data-label="Artikala">{g.count}</td>
                    <td className={styles.num} data-label="VP vrednost">{whole(g.value)}</td>
                    <td className={styles.num} data-label="Udeo u brendu">{pct(g.value, b.value)}</td>
                    <td className={styles.num} data-label="Udeo u ukupnom">{pct(g.value, total)}</td>
                    <td className={styles.num} data-label="Od lagera grupe">{own(g.value, groupStockValue(b.brand, g.rows, byGroup))}</td>
                    <td className={styles.num} data-label="Udeo u celom lageru">{pct(g.value, stockTotal)}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className={styles.brandRow}>
            <th scope="row">Ukupno</th>
            <td className={styles.num}>{tree.reduce((n, b) => n + b.count, 0)}</td>
            <td className={styles.num}><b>{whole(total)} RSD</b></td>
            <td />
            <td className={styles.num}>100 %</td>
            <td className={styles.num}>{own(total, stockTotal)}</td>
            <td className={styles.num}><b>{pct(total, stockTotal)}</b></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Polje za štikliranje sa stanjem „delimično“ (deo grupe označen). */
function Check({ checked, mixed = false, onChange, label }: { checked: boolean; mixed?: boolean; onChange: (on: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed && !checked;
  }, [mixed, checked]);
  return <input ref={ref} type="checkbox" className={styles.box} checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />;
}

function GroupHead(props: {
  level: "brand" | "group";
  label: string;
  count: number;
  value: number;
  withoutPrice: number;
  rows: readonly IdleRow[];
  selected: ReadonlySet<string>;
  onSelect: (ids: string[], on: boolean) => void;
  open?: boolean;
  onToggle?: () => void;
}) {
  const ids = props.rows.map((r) => r.id);
  const all = ids.every((id) => props.selected.has(id));
  const some = ids.some((id) => props.selected.has(id));
  const title: ReactNode = (
    <>
      {props.level === "group" ? <span className={styles.arrow} aria-hidden="true">{props.open ? "▾" : "▸"}</span> : null}
      <span className={styles.groupName}>{props.label}</span>
      <span className={styles.groupCount}>{props.count} {plural(props.count, "artikal", "artikla", "artikala")}</span>
    </>
  );
  return (
    <tr className={props.level === "brand" ? styles.brandRow : styles.groupRow}>
      <td colSpan={6}>
        <div className={styles.groupLine}>
          <Check checked={all} mixed={some} onChange={(on) => props.onSelect(ids, on)} label={`Označite ${props.label}`} />
          {props.onToggle ? (
            <button type="button" className={styles.groupButton} aria-expanded={props.open} onClick={props.onToggle}>{title}</button>
          ) : (
            <span className={styles.groupButton}>{title}</span>
          )}
          <span className={styles.groupValue}>
            {whole(props.value)} RSD
            {props.withoutPrice ? <span className={styles.sub}>{props.withoutPrice} bez VP cene</span> : null}
          </span>
        </div>
      </td>
    </tr>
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
