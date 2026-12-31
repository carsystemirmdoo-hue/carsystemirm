"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";
import { DateField } from "@/components/portal/DateField";
import { dmy } from "@/lib/ordering/panelFormat.mjs";
import { ARTIKAL, GRUPA, countOf } from "@/lib/ordering/plural.mjs";
import { dominantPercent, netCentsFor, parseAmount, parsePercent, planChanges, rebateForNet, samePercent } from "@/lib/pricing/rebateTable.mjs";
import type { RebateTableRow } from "@/lib/pricing/rebate-table-service";
import { applyRebateTableAction } from "./actions";
import styles from "./RebateTable.module.css";
import { onlyVisible } from "@/lib/ui/selection.mjs";
import { useVisibleSelection } from "@/lib/ui/useVisibleSelection";

type Filter = "svi" | "uzima" | "ne";
type View = "stablo" | "ravno";
const PAGE = 200;

const money = new Intl.NumberFormat("sr-Latn-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rsd = (c: number | null) => (c === null ? "—" : money.format(c / 100));
const pct = (p: number | null) => (p === null ? "na upit" : `${String(Math.round(p * 1000) / 1000).replace(".", ",")} %`);
const plus = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** Ključ polja: b:BREND, g:GRUPA, a:<id> (rabat) ili n:<id> (neto cena). */
type Inputs = Record<string, string>;

/** Unos polja → izmene u obliku koji proverava server (b:/g:/a: rabat, n: neto cena). */
function parseInputs(inputs: Inputs, includeOwn: boolean) {
  const e = { brands: {} as Record<string, number>, groups: {} as Record<string, number>, articles: {} as Record<string, number>, nets: {} as Record<string, number>, includeOwn };
  const bad = new Set<string>();
  for (const [k, v] of Object.entries(inputs)) {
    if (!v.trim()) continue;
    const kind = k.slice(0, 1);
    const id = k.slice(2);
    if (kind === "n") {
      const n = parseAmount(v);
      if (n === null) bad.add(k);
      else e.nets[id] = Math.round(n * 100);
      continue;
    }
    const p = parsePercent(v);
    if (p === null) {
      bad.add(k);
      continue;
    }
    if (kind === "b") e.brands[id] = p;
    else if (kind === "g") e.groups[id] = p;
    else e.articles[id] = p;
  }
  return { edits: e, bad };
}

export function RebateTable({
  customerId,
  rows,
  today,
  canPropose,
  canApprove,
  buysLabel = "Uzima (12 meseci)",
  avansRows = null,
  avansCanPropose = false,
  avansCanApprove = false,
}: {
  customerId: string;
  rows: RebateTableRow[];
  today: string;
  canPropose: boolean;
  canApprove: boolean;
  /** Natpis kartice „Uzima“ — sa izabranim periodom „Uzima (u periodu)“ (2026-11-13). */
  buysLabel?: string;
  /** Isti artikli za AVANSNO plaćanje (2026-11-23): odloženo i avans u jednoj tabeli, jedno pored drugog. */
  avansRows?: RebateTableRow[] | null;
  avansCanPropose?: boolean;
  avansCanApprove?: boolean;
}) {
  const router = useRouter();
  // Podrazumevano SVI artikli u ponudi — i oni koje kupac još ne uzima, da bi im se rabat pripremio unapred (2026-11-10).
  const [filter, setFilter] = useState<Filter>("svi");
  const [brandFilter, setBrandFilter] = useState("svi");
  const [view, setView] = useState<View>("stablo");
  const [q, setQ] = useState("");
  // Otvoreno: brendovi i grupe koje kupac uzima.
  const [open, setOpen] = useState<Set<string>>(() => new Set(rows.filter((r) => r.buysNow).flatMap((r) => [r.brand, `g|${r.group}`])));
  const [inputs, setInputs] = useState<Inputs>({});
  const [inputsA, setInputsA] = useState<Inputs>({});
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [bulk, setBulk] = useState("");
  const [bulkA, setBulkA] = useState("");
  const [includeOwn, setIncludeOwn] = useState(false);
  const [from, setFrom] = useState(plus(today, 1));
  const [fromOk, setFromOk] = useState(true);
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const byId = useMemo(() => new Map(rows.map((r) => [r.articleId, r])), [rows]);
  const brands = useMemo(() => [...new Set(rows.map((r) => r.brand))].sort((a, b) => a.localeCompare(b, "sr")), [rows]);

  // Unos → izmene (isti oblik koji proverava server).
  const edits = useMemo(() => parseInputs(inputs, includeOwn), [inputs, includeOwn]);
  const editsA = useMemo(() => parseInputs(inputsA, includeOwn), [inputsA, includeOwn]);
  const aRows = useMemo(() => avansRows ?? [], [avansRows]);
  const aBy = useMemo(() => new Map(aRows.map((r) => [r.articleId, r])), [aRows]);
  const planA = useMemo(() => planChanges(aRows, editsA.edits), [aRows, editsA]);
  const itemA = useMemo(() => new Map(planA.items.map((i) => [i.articleId, i])), [planA]);
  const allInA = useMemo(() => {
    const brand = new Map<string, RebateTableRow[]>();
    const group = new Map<string, RebateTableRow[]>();
    for (const r of aRows) {
      brand.set(r.brand, [...(brand.get(r.brand) ?? []), r]);
      group.set(r.group, [...(group.get(r.group) ?? []), r]);
    }
    return { brand, group };
  }, [aRows]);
  const plan = useMemo(() => planChanges(rows, edits.edits), [rows, edits]);
  const itemBy = useMemo(() => new Map(plan.items.map((i) => [i.articleId, i])), [plan]);
  const keptBy = useMemo(() => new Set(plan.kept.map((k) => k.articleId)), [plan]);
  const skippedBy = useMemo(() => new Map(plan.skipped.map((s) => [s.articleId, s.reason])), [plan]);

  const needle = q.trim().toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter((r) => {
        if (filter === "uzima" && !r.buysNow) return false;
        if (filter === "ne" && r.buysNow) return false;
        if (brandFilter !== "svi" && r.brand !== brandFilter) return false;
        if (needle && !`${r.name} ${r.code} ${r.group}`.toLowerCase().includes(needle)) return false;
        return true;
      }),
    [rows, filter, brandFilter, needle],
  );

  // Izabrano je samo iz prikazanog: filter, brend ili pretraga skidaju sakrivene artikle, da grupna
  // izmena ne upiše rabat artiklima koje korisnik ne vidi.
  const visibleIds = useMemo(() => visible.map((r) => r.articleId), [visible]);
  useVisibleSelection(setSel, visibleIds);

  const tree = useMemo(() => {
    const m = new Map<string, Map<string, RebateTableRow[]>>();
    for (const r of visible) {
      const g = m.get(r.brand) ?? new Map<string, RebateTableRow[]>();
      g.set(r.group, [...(g.get(r.group) ?? []), r]);
      m.set(r.brand, g);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0], "sr")).map(([brand, groups]) => ({
      brand,
      groups: [...groups].sort((a, b) => a[0].localeCompare(b[0], "sr")).map(([group, list]) => ({ group, list })),
    }));
  }, [visible]);

  const allIn = useMemo(() => {
    const brand = new Map<string, RebateTableRow[]>();
    const group = new Map<string, RebateTableRow[]>();
    for (const r of rows) {
      brand.set(r.brand, [...(brand.get(r.brand) ?? []), r]);
      group.set(r.group, [...(group.get(r.group) ?? []), r]);
    }
    return { brand, group };
  }, [rows]);

  // Pretraga i filter otvaraju sve što pogađaju; inače je otvoreno ono što je korisnik otvorio.
  const isOpen = (key: string) => Boolean(needle) || brandFilter !== "svi" || open.has(key);
  const toggle = (key: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  const setInput = (key: string, value: string, avans = false) => {
    setResult(null);
    (avans ? setInputsA : setInputs)((s) => {
      const n = { ...s, [key]: value };
      // Rabat i neto cena istog artikla isključuju jedno drugo.
      if (value.trim() && key.startsWith("a:")) delete n[`n:${key.slice(2)}`];
      if (value.trim() && key.startsWith("n:")) delete n[`a:${key.slice(2)}`];
      if (!value.trim()) delete n[key];
      return n;
    });
  };
  const select = (ids: string[], on: boolean) => setSel((s) => {
    const n = new Set(s);
    for (const id of ids) {
      if (on) n.add(id);
      else n.delete(id);
    }
    return n;
  });
  const applyBulk = () => {
    const p = parsePercent(bulk);
    const pa = parsePercent(bulkA);
    if (p === null && pa === null) return;
    const put = (v: number) => (s: Inputs) => {
      const n = { ...s };
      for (const id of onlyVisible(sel, visibleIds)) {
        n[`a:${id}`] = String(v).replace(".", ",");
        delete n[`n:${id}`];
      }
      return n;
    };
    if (p !== null) setInputs(put(p));
    if (pa !== null && avansCanPropose) setInputsA(put(pa));
    setSel(new Set());
    setBulk("");
    setBulkA("");
  };

  // Spisak promena: po izmeni, sa brojem artikala koji se stvarno menjaju.
  const changes = useMemo(() => {
    const list: { key: string; scope: string; kind: string; change: string; detail: string }[] = [];
    const count = (origin: string) => plan.items.filter((i) => i.origin === origin).length;
    const keptN = (origin: string) => plan.kept.filter((k) => k.origin === origin).length;
    const skipN = (origin: string) => plan.skipped.filter((k) => k.origin === origin).length;
    const wideDetail = (origin: string) => {
      const parts = [`menja se ${countOf(count(origin), ARTIKAL)}`];
      if (keptN(origin)) parts.push(`${keptN(origin)} posebnih dogovora ostaje`);
      if (skipN(origin)) parts.push(`${skipN(origin)} preskočeno`);
      return parts.join(" · ");
    };
    for (const [b, p] of Object.entries(edits.edits.brands)) {
      list.push({ key: `b:${b}`, scope: `Brend ${b}`, kind: "svi artikli brenda", change: `${pct(dominantPercent(allIn.brand.get(b) ?? []))} → ${pct(p)}`, detail: wideDetail(`brend ${b}`) });
    }
    for (const [g, p] of Object.entries(edits.edits.groups)) {
      list.push({ key: `g:${g}`, scope: g, kind: "grupa", change: `${pct(dominantPercent(allIn.group.get(g) ?? []))} → ${pct(p)}`, detail: wideDetail(`grupa ${g}`) });
    }
    for (const id of Object.keys(edits.edits.articles)) {
      const r = byId.get(id);
      const it = itemBy.get(id);
      if (!r) continue;
      list.push({ key: `a:${id}`, scope: r.name, kind: `artikal · ${r.code}`, change: `${pct(r.currentPercent)} → ${pct(edits.edits.articles[id])}`, detail: it ? "menja se 1 artikal" : (skippedBy.get(id) ?? "bez promene") });
    }
    for (const id of Object.keys(edits.edits.nets)) {
      const r = byId.get(id);
      if (!r) continue;
      const d = rebateForNet(r.baseCents, edits.edits.nets[id]);
      list.push({
        key: `n:${id}`,
        scope: r.name,
        kind: `neto cena · ${r.code}`,
        change: d.ok ? `${rsd(r.netCents)} → ${rsd(d.netCents)} (rabat ${pct(d.percent)})` : "—",
        detail: !d.ok ? d.error : d.exact ? (skippedBy.get(id) ?? "menja se 1 artikal") : `tačno ${rsd(edits.edits.nets[id])} rabat ne daje; važiće najbliža ${rsd(d.netCents)}`,
      });
    }
    const countA = (origin: string) => planA.items.filter((i) => i.origin === origin).length;
    for (const [b, p] of Object.entries(editsA.edits.brands)) {
      list.push({ key: `A|b:${b}`, scope: `Avans · brend ${b}`, kind: "svi artikli brenda", change: `${pct(dominantPercent(allInA.brand.get(b) ?? []))} → ${pct(p)}`, detail: `menja se ${countOf(countA(`brend ${b}`), ARTIKAL)}` });
    }
    for (const [g, p] of Object.entries(editsA.edits.groups)) {
      list.push({ key: `A|g:${g}`, scope: `Avans · ${g}`, kind: "grupa", change: `${pct(dominantPercent(allInA.group.get(g) ?? []))} → ${pct(p)}`, detail: `menja se ${countOf(countA(`grupa ${g}`), ARTIKAL)}` });
    }
    for (const id of Object.keys(editsA.edits.articles)) {
      const r = aBy.get(id);
      if (!r) continue;
      list.push({ key: `A|a:${id}`, scope: `Avans · ${r.name}`, kind: `artikal · ${r.code}`, change: `${pct(r.currentPercent)} → ${pct(editsA.edits.articles[id])}`, detail: itemA.get(id) ? "menja se 1 artikal" : (planA.skipped.find((x) => x.articleId === id)?.reason ?? "bez promene") });
    }
    return list;
  }, [edits, plan, allIn, byId, itemBy, skippedBy, editsA, planA, allInA, aBy, itemA]);

  const save = (approveNow: boolean) => {
    const exp = (items: { articleId: string; replacesRuleId: string | null }[]) => Object.fromEntries(items.map((it) => [it.articleId, it.replacesRuleId]));
    start(async () => {
      const done: string[] = [];
      // Prvo odloženo (osnovni), pa avans — svaki svojim tokom; greška jednog ne briše uspeh drugog.
      if (plan.items.length) {
        const r = await applyRebateTableAction({ customerId, edits: edits.edits, effectiveFrom: from, reason, approveNow, expected: exp(plan.items), paymentCondition: null });
        if (!r.ok) return setResult({ ok: false, text: `Odloženo: ${r.error}` });
        setInputs({});
        done.push(`Odloženo — ${r.message}`);
      }
      if (planA.items.length) {
        const r = await applyRebateTableAction({ customerId, edits: editsA.edits, effectiveFrom: from, reason, approveNow: approveNow && avansCanApprove, expected: exp(planA.items), paymentCondition: "avans" });
        if (!r.ok) {
          setResult({ ok: false, text: `${done.length ? `${done.join(" ")} ` : ""}Avans: ${r.error}` });
          if (done.length) router.refresh();
          return;
        }
        setInputsA({});
        done.push(r.message);
      }
      setSel(new Set());
      setReason("");
      setResult({ ok: true, text: done.join(" ") });
      router.refresh();
    });
  };

  const buysTotal = rows.filter((r) => r.buysNow).length;
  const reasonOk = reason.trim().length >= 10;
  const blockedSave = pending || !(plan.items.length + planA.items.length) || edits.bad.size + editsA.bad.size > 0 || !fromOk || !reasonOk || plan.tooMany || planA.tooMany;

  const pctInput = (key: string, placeholder: string, label: string, avans = false) => {
    const src = avans ? inputsA : inputs;
    const bad = (avans ? editsA : edits).bad;
    return (
      <span className={styles.pct}>
        <input
          type="text"
          inputMode="decimal"
          className={bad.has(key) ? styles.bad : src[key] ? styles.dirty : undefined}
          value={src[key] ?? ""}
          placeholder={placeholder}
          onChange={(e) => setInput(key, e.target.value, avans)}
          disabled={avans ? !avansCanPropose : !canPropose}
          aria-label={label}
        />
        %
      </span>
    );
  };
  const ph = (p: number | null) => (p === null ? "" : String(p).replace(".", ","));
  const avansWide = (list: RebateTableRow[], key: string, label: string) =>
    avansRows ? (
      <>
        <td className={styles.other}>{(() => { const d = dominantPercent(list); return d === null ? "na upit" : `najčešće ${pct(d)}`; })()}</td>
        <td className={styles.other}>{pctInput(key, ph(dominantPercent(list)), label, true)}</td>
        <td className={styles.other} />
      </>
    ) : null;

  const avansCells = (base: RebateTableRow, lid: boolean) => {
    const a = aBy.get(base.articleId);
    if (!a) return (<><td className={styles.other}>—</td><td className={styles.other} /><td className={styles.other} /></>);
    const it = itemA.get(a.articleId);
    const changed = it && !samePercent(it.percent, a.currentPercent);
    const newNet = it && a.baseCents !== null ? netCentsFor(a.baseCents, it.percent) : null;
    return (
      <>
        <td className={styles.other}>
          {changed ? `${pct(a.currentPercent)} → ${pct(it!.percent)}` : pct(a.currentPercent)}
          <span className={changed ? styles.srcNew : a.source === "artikal" ? styles.srcOwn : styles.src}>
            {changed ? "nova" : a.source === "artikal" ? "avans · artikal" : a.source === "sire" ? "kao odloženo" : "nije određen"}
          </span>
          {a.blocked ? <span className={styles.warn}>{a.blocked}</span> : null}
        </td>
        <td className={styles.other}>{lid ? <span className={styles.sub}>kao posuda</span> : pctInput(`a:${a.articleId}`, ph(a.currentPercent), `Nov avansni rabat za ${a.name}`, true)}</td>
        <td className={`${styles.num} ${styles.other}`}>
          {rsd(newNet ?? a.netCents)}
          {changed && a.netCents !== null ? <span className={styles.sub}>bilo {rsd(a.netCents)}</span> : null}
        </td>
      </>
    );
  };

  const artRow = (r: RebateTableRow, indent: boolean) => {
    const it = itemBy.get(r.articleId);
    const newPct = it?.percent ?? null;
    const changed = newPct !== null && !samePercent(newPct, r.currentPercent);
    const newNet = it ? (it.netCents ?? (r.baseCents !== null ? netCentsFor(r.baseCents, it.percent) : null)) : null;
    const netKey = `n:${r.articleId}`;
    const netDerived = edits.edits.nets[r.articleId] !== undefined ? rebateForNet(r.baseCents, edits.edits.nets[r.articleId]) : null;
    // Poklopac obaveznog para (0056): rabat ide uz posudu, ne bira se posebno.
    const lid = r.pairCodes.length > 0;
    return (
      <tr key={r.articleId} className={`${styles.art} ${sel.has(r.articleId) ? styles.sel : ""} ${r.buysNow ? "" : styles.off}`}>
        <td>
          <input type="checkbox" checked={sel.has(r.articleId)} onChange={(e) => select([r.articleId], e.target.checked)} disabled={!canPropose || lid} aria-label={`Izaberite ${r.name}`} />
        </td>
        <td className={indent ? styles.nameArt : undefined}>
          {r.name}
          <span className={styles.sub}>
            <span className={styles.code}>{r.code}</span> · {r.group}
          </span>
        </td>
        <td>
          <span className={r.buysNow ? styles.yes : styles.no}>{r.buysNow ? `Uzima · ${r.purchaseDays}×` : r.purchaseDays ? "Ranije" : "Ne uzima"}</span>
          <span className={styles.sub}>{r.lastPurchaseOn ? `poslednja ${dmy(r.lastPurchaseOn)}` : "nijedna kupovina"}</span>
        </td>
        <td className={styles.num}>{rsd(r.baseCents)}</td>
        <td>
          {changed ? `${pct(r.currentPercent)} → ${pct(newPct)}` : pct(r.currentPercent)}
          <span className={changed ? styles.srcNew : r.source === "artikal" ? styles.srcOwn : styles.src}>
            {changed ? (it?.netCents !== null && it?.netCents !== undefined ? "nova · iz neto cene" : "nova") : r.source === "artikal" ? "artikal" : r.source === "sire" ? "šire pravilo" : "nije određen"}
          </span>
          {keptBy.has(r.articleId) ? <span className={styles.keep}>poseban dogovor ostaje</span> : null}
          {r.blocked ? <span className={styles.warn}>{r.blocked}</span> : null}
          {lid ? <span className={styles.note}>ide uz posudu {r.pairCodes.join(", ")} — isti rabat</span> : null}
        </td>
        <td>{lid ? <span className={styles.sub}>kao posuda</span> : pctInput(`a:${r.articleId}`, r.currentPercent === null ? "" : String(r.currentPercent).replace(".", ","), `Nov rabat za ${r.name}`)}</td>
        <td className={styles.num}>
          <span className={styles.pct}>
            <input
              type="text"
              inputMode="decimal"
              className={`${styles.netInput} ${edits.bad.has(netKey) || (netDerived && !netDerived.ok) ? styles.bad : inputs[netKey] ? styles.dirty : ""}`}
              value={inputs[netKey] ?? ""}
              placeholder={rsd(newNet ?? r.netCents)}
              onChange={(e) => setInput(netKey, e.target.value)}
              disabled={!canPropose || r.baseCents === null || lid}
              aria-label={`Nova neto cena za ${r.name}`}
            />
          </span>
          {changed && r.netCents !== null ? <span className={styles.sub}>bilo {rsd(r.netCents)}</span> : null}
          {netDerived ? (
            <span className={netDerived.ok && netDerived.exact ? styles.note : styles.noteWarn}>
              {!netDerived.ok ? netDerived.error : netDerived.exact ? `= rabat ${pct(netDerived.percent)}` : `tačno tu cenu rabat ne daje; najbliže ${rsd(netDerived.netCents)} uz ${pct(netDerived.percent)}`}
            </span>
          ) : null}
        </td>
        {avansRows ? avansCells(r, lid) : null}
      </tr>
    );
  };

  const flat = view === "ravno" ? visible.slice(0, shown) : [];


  return (
    <>
      <section className={styles.metrics} aria-label="Sažetak">
        <div><span>Artikala u ponudi</span><strong>{rows.length}</strong></div>
        <div><span>{buysLabel}</span><strong>{buysTotal}</strong></div>
        <div><span>Ne uzima</span><strong>{rows.length - buysTotal}</strong></div>
        <div><span>Rabat po artiklu</span><strong>{rows.filter((r) => r.source === "artikal").length}</strong></div>
        <div className={styles.red}><span>Artikala za promenu</span><strong>{plan.items.length + planA.items.length}</strong></div>
      </section>

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
            <input type="search" placeholder="Pretraga: naziv, šifra, grupa (npr. P19)" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} aria-label="Pretraga artikala" />
          </label>
          <div className={styles.seg} role="group" aria-label="Kupovina">
            {([["svi", "Svi"], ["uzima", "Uzima"], ["ne", "Ne uzima"]] as const).map(([k, l]) => (
              <button key={k} type="button" className={filter === k ? styles.on : undefined} aria-pressed={filter === k} onClick={() => { setFilter(k); setShown(PAGE); }}>{l}</button>
            ))}
          </div>
          <label className={styles.selectLabel}>
            Brend
            <select value={brandFilter} onChange={(e) => { setBrandFilter(e.target.value); setShown(PAGE); }}>
              <option value="svi">Svi brendovi</option>
              {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <div className={styles.seg} role="group" aria-label="Prikaz">
            <button type="button" className={view === "stablo" ? styles.on : undefined} aria-pressed={view === "stablo"} onClick={() => setView("stablo")}>Brend › grupa › artikal</button>
            <button type="button" className={view === "ravno" ? styles.on : undefined} aria-pressed={view === "ravno"} onClick={() => setView("ravno")}>Samo artikli</button>
          </div>
        </div>

        <div className={styles.tablewrap}>
          {/* Stablo brend › grupa › artikal se ne ređa (pomešale bi se grupe); „Samo artikli“ da. */}
          <table className={styles.table} data-sort={view === "stablo" ? "off" : undefined}>
            <thead>
              <tr>
                <th className={styles.check} aria-label="Izbor" />
                <th>Brend / grupa / artikal</th>
                <th>Kupovina</th>
                <th className={styles.num}>VP cena</th>
                <th>{avansRows ? "Odloženo · važeći" : "Važeći rabat"}</th>
                <th>{avansRows ? "Odloženo · nov" : "Nov rabat"}</th>
                <th className={styles.num}>{avansRows ? "Odloženo · neto" : "Neto cena (bez PDV-a)"}</th>
                {avansRows ? (
                  <>
                    <th className={styles.other}>Avans · važeći</th>
                    <th className={styles.other}>Avans · nov</th>
                    <th className={`${styles.num} ${styles.other}`}>Avans · neto</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {view === "stablo"
                ? tree.map(({ brand, groups }) => {
                    const all = allIn.brand.get(brand) ?? [];
                    const ids = groups.flatMap((g) => g.list.map((r) => r.articleId));
                    const dom = dominantPercent(all);
                    const bKey = `b:${brand}`;
                    return (
                      <Fragment key={brand}>
                        <tr className={styles.brand}>
                          <td><input type="checkbox" checked={ids.length > 0 && ids.every((id) => sel.has(id))} onChange={(e) => select(ids, e.target.checked)} disabled={!canPropose} aria-label={`Izaberite artikle brenda ${brand}`} /></td>
                          <td>
                            <button type="button" className={styles.tog} onClick={() => toggle(brand)} aria-expanded={isOpen(brand)} aria-label={`${isOpen(brand) ? "Zatvorite" : "Otvorite"} ${brand}`}>{isOpen(brand) ? "▾" : "▸"}</button>
                            {brand}
                            <span className={styles.sub}>{countOf(all.length, ARTIKAL)} · {countOf(groups.length, GRUPA)}</span>
                          </td>
                          <td>uzima {all.filter((r) => r.buysNow).length} od {all.length}</td>
                          <td />
                          <td>{dom === null ? "na upit" : `najčešće ${pct(dom)}`}</td>
                          <td>{pctInput(bKey, dom === null ? "" : String(dom).replace(".", ","), `Nov rabat za ceo brend ${brand}`)}</td>
                          <td className={styles.num}><span className={styles.sub}>za ceo brend</span></td>
                          {avansWide(allInA.brand.get(brand) ?? [], bKey, `Nov avansni rabat za ceo brend ${brand}`)}
                        </tr>
                        {isOpen(brand)
                          ? groups.map(({ group, list }) => {
                              const gAll = allIn.group.get(group) ?? [];
                              const gIds = list.map((r) => r.articleId);
                              const gDom = dominantPercent(gAll);
                              const gKey = `g:${group}`;
                              const gOpen = isOpen(`g|${group}`);
                              return (
                                <Fragment key={group}>
                                  <tr className={styles.group}>
                                    <td><input type="checkbox" checked={gIds.every((id) => sel.has(id))} onChange={(e) => select(gIds, e.target.checked)} disabled={!canPropose} aria-label={`Izaberite artikle grupe ${group}`} /></td>
                                    <td className={styles.nameGroup}>
                                      <button type="button" className={styles.tog} onClick={() => toggle(`g|${group}`)} aria-expanded={gOpen} aria-label={`${gOpen ? "Zatvorite" : "Otvorite"} ${group}`}>{gOpen ? "▾" : "▸"}</button>
                                      <b>{group}</b>
                                      <span className={styles.sub}>{countOf(gAll.length, ARTIKAL)}</span>
                                    </td>
                                    <td>uzima {gAll.filter((r) => r.buysNow).length} od {gAll.length}</td>
                                    <td />
                                    <td>{gDom === null ? "na upit" : `najčešće ${pct(gDom)}`}</td>
                                    <td>{pctInput(gKey, gDom === null ? "" : String(gDom).replace(".", ","), `Nov rabat za grupu ${group}`)}</td>
                                    <td className={styles.num}><span className={styles.sub}>za celu grupu</span></td>
                                    {avansWide(allInA.group.get(group) ?? [], gKey, `Nov avansni rabat za grupu ${group}`)}
                                  </tr>
                                  {gOpen ? list.map((r) => artRow(r, true)) : null}
                                </Fragment>
                              );
                            })
                          : null}
                      </Fragment>
                    );
                  })
                : flat.map((r) => artRow(r, false))}
              {visible.length === 0 ? (
                <tr><td colSpan={avansRows ? 10 : 7} className={styles.empty}>Nema artikala za ovaj filter.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {view === "ravno" && visible.length > shown ? (
          <div className={styles.more}>
            <button type="button" className="portal-button" data-variant="secondary" onClick={() => setShown((s) => s + PAGE)}>
              Prikažite još ({visible.length - shown})
            </button>
          </div>
        ) : null}
        <div className={styles.legend}>
          <span><span className={styles.src}>šire pravilo</span> rabat brenda ili kupca</span>
          <span><span className={styles.srcOwn}>artikal</span> rabat tog artikla — grupna promena ne dira poseban dogovor</span>
          <span><span className={styles.srcNew}>nova</span> promena koja još nije sačuvana</span>
          <span>Neto cena se upisuje po artiklu; rabat se iz nje računa tako da faktura u BizniSoftu da tačno tu cenu (rabat na 3 decimale, pola pare naniže).</span>
        </div>
      </section>

      {sel.size > 0 && canPropose ? (
        <div className={styles.bulk} role="region" aria-label="Grupna izmena">
          <b>Izabrano: {countOf(sel.size, ARTIKAL)}</b>
          <label>
            {avansRows ? "Odloženo" : "Postavite rabat"}
            <input type="text" inputMode="decimal" value={bulk} onChange={(e) => setBulk(e.target.value)} aria-label="Rabat za izabrane artikle" /> %
          </label>
          {avansRows && avansCanPropose ? (
            <label>
              Avans
              <input type="text" inputMode="decimal" value={bulkA} onChange={(e) => setBulkA(e.target.value)} aria-label="Avansni rabat za izabrane artikle" /> %
            </label>
          ) : null}
          <button type="button" className="portal-button" data-variant="primary" disabled={parsePercent(bulk) === null && parsePercent(bulkA) === null} onClick={applyBulk}>Primenite na izabrane</button>
          <button type="button" className={styles.ghost} onClick={() => setSel(new Set())}>Poništite izbor</button>
        </div>
      ) : null}

      <section className={`${styles.panel} ${styles.changes}`} aria-label="Promene">
        <h2>Promene ({changes.length})</h2>
        <p className={styles.lead}>Pre čuvanja: šta se menja, sa koliko na koliko i na koliko artikala. Vlasnik svaku sačuvanu promenu vidi u „Promene komercijalista“.</p>
        {!canPropose ? <p className={styles.lead}>Rabate ovog kupca možete samo da pregledate.</p> : null}
        {changes.length === 0 && canPropose ? (
          <p className={styles.lead}>Nema promena. Upišite nov rabat za ceo brend, grupu ili artikal, neto cenu artikla, ili čekirajte artikle i postavite im rabat zajedno.</p>
        ) : null}
        {changes.map((c) => (
          <div key={c.key} className={styles.chg}>
            <div><b>{c.scope}</b><span className={styles.sub}>{c.kind}</span></div>
            <div className={styles.arrow}>{c.change}</div>
            <div className={styles.sub}>{c.detail}</div>
            <button type="button" className={styles.x} onClick={() => (c.key.startsWith("A|") ? setInput(c.key.slice(2), "", true) : setInput(c.key, ""))}>Uklonite</button>
          </div>
        ))}
        {plan.kept.length ? (
          <label className={styles.includeOwn}>
            <input type="checkbox" checked={includeOwn} onChange={(e) => setIncludeOwn(e.target.checked)} />
            Uključite i posebne dogovore ({plan.kept.length}) u promenu grupe ili brenda
          </label>
        ) : null}
        {plan.tooMany ? <p className={styles.warn}>Previše artikala u jednom čuvanju ({plan.items.length}). Sačuvajte u delovima, npr. po grupi.</p> : null}
        {changes.length && canPropose ? (
          <div className={styles.form}>
            <div className={styles.dateBox}>
              <DateField name="vaziOd" label="Važi od" value={from} onChange={(iso, ok) => { setFrom(iso); setFromOk(ok && iso >= today); }} error={fromOk ? undefined : "Datum ne sme biti u prošlosti."} />
            </div>
            <label className={styles.field}>
              Obrazloženje (vidi ga vlasnik, najmanje 10 znakova)
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="npr. dogovor sa kupcem za 2027" maxLength={600} />
            </label>
            <button type="button" className="portal-button" data-variant="secondary" disabled={blockedSave} onClick={() => save(false)}>Sačuvajte kao predlog</button>
            {canApprove ? (
              <button type="button" className="portal-button" data-variant="primary" disabled={blockedSave} onClick={() => save(true)}>
                {pending ? "Čuva se…" : "Odobrite odmah"}
              </button>
            ) : null}
          </div>
        ) : null}
        {result ? <div className={result.ok ? styles.ok : styles.err} role="status">{result.text}</div> : null}
      </section>
    </>
  );
}
