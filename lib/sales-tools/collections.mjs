/**
 * Naplata po periodu (2026-12-01, zahtev vlasnika) — čista logika, bez baze.
 *
 * Portal nema izvod banke: uplata se vidi po tabelama dugovanja kancelarije (samo otvorene
 * stavke). Za razliku od „Plaćanja“ (početak i kraj perioda), ovde se ide snimak po snimak:
 *   - pad ostatka fakture = uplata, datirana radnim danom PRE upisa u tabelu (`paymentDay`); ako
 *     portal danima nije čitao tabelu, `from` je najraniji mogući dan, a `day` poslednji;
 *   - rast ostatka (faktura se vratila u tabelu, ispravka) prvo PONIŠTAVA poslednje uplate te
 *     fakture — pa faktura koja nestane i vrati se ne broji se dvaput; ostatak rasta je nov dug;
 *   - faktura koja se pojavi i nestane između dva snimka perioda takođe se broji;
 *   - ako u snimku nema CELE tabele (komercijaliste) iz koje je faktura, snimak se za tu fakturu
 *     preskače — to je nepročitana tabela, ne uplata.
 * Nestanak iz tabele može biti i storno ili ispravka kancelarije; to se iz tabele ne razlikuje.
 */

import { paymentDay } from "./paymentDay.mjs";
import { lineKey } from "./recentPayments.mjs";

/**
 * @typedef {{ customerId: string | null, customerKey: string, customerName: string, sourceLabel: string | null, invoiceNumber: string | null, issuedOn: string | null, amount: number | null, remaining: number }} SnapLine
 * @typedef {{ id: string, day: string, checkedDay?: string, createdAt: string, lines: SnapLine[], labels: string[] }} Snap
 * @typedef {{ day: string, from: string | null, seenDay: string, amount: number, rep: string, customerKey: string, customerName: string, customerId: string | null, invoiceNumber: string | null, issuedOn: string | null, before: number, full: boolean }} PaymentEvent
 * `checkedDay` snimka = dan poslednje provere u kojoj je sadržaj još bio isti.
 */

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * Sve uplate viđene kroz snimke (hronološki). Prvi snimak je polazno stanje.
 * @param {Snap[]} snapshots
 * @returns {PaymentEvent[]}
 */
export function paymentEvents(snapshots) {
  const snaps = [...snapshots].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  /** @type {Map<string, { remaining: number, line: SnapLine, checkedDay: string, events: PaymentEvent[] }>} */
  const state = new Map();
  /** @type {PaymentEvent[]} */
  const all = [];

  const keyOf = (/** @type {SnapLine} */ l) => lineKey({ ...l, customerId: l.customerKey });

  snaps.forEach((s, i) => {
    /** @type {Map<string, { remaining: number, line: SnapLine }>} */
    const now = new Map();
    for (const l of s.lines) {
      const k = keyOf(l);
      if (!k) continue;
      const cur = now.get(k);
      if (cur) cur.remaining += l.remaining;
      else now.set(k, { remaining: l.remaining, line: l });
    }
    const labels = new Set(s.labels);
    const checkedDay = s.checkedDay && s.checkedDay > s.day ? s.checkedDay : s.day;
    if (i > 0) {
      // Pad: fakture iz ranijeg stanja koje su manje ili nestale (samo ako je njihova tabela pročitana).
      for (const [k, st] of state) {
        if (st.line.sourceLabel && !labels.has(st.line.sourceLabel)) continue;
        const after = now.get(k)?.remaining ?? 0;
        const delta = r2(st.remaining - after);
        if (delta >= 0.5) {
          const when = paymentDay({ seenDay: s.day, checkedDay: st.checkedDay, issuedOn: st.line.issuedOn });
          const ev = {
            day: when.paidOn,
            from: when.paidFrom,
            seenDay: s.day,
            amount: delta,
            rep: st.line.sourceLabel ?? "Tabela",
            customerKey: st.line.customerKey,
            customerName: st.line.customerName,
            customerId: st.line.customerId,
            invoiceNumber: st.line.invoiceNumber,
            issuedOn: st.line.issuedOn,
            before: st.remaining,
            full: after < 0.5,
          };
          st.events.push(ev);
          all.push(ev);
        } else if (delta <= -0.5) {
          cancel(st.events, -delta);
        }
        st.remaining = after;
        st.checkedDay = checkedDay;
      }
    }
    // Nove fakture (vraćene i uvećane su obrađene iznad, kroz `delta < 0`).
    for (const [k, n] of now) {
      const st = state.get(k);
      if (!st) state.set(k, { remaining: n.remaining, line: n.line, checkedDay, events: [] });
      else st.line = n.line;
    }
  });
  return all.filter((e) => e.amount >= 0.5);
}

/** Rast ostatka poništava poslednje uplate iste fakture (LIFO). */
function cancel(/** @type {PaymentEvent[]} */ events, /** @type {number} */ amount) {
  let left = amount;
  for (let j = events.length - 1; j >= 0 && left >= 0.005; j--) {
    const take = Math.min(events[j].amount, left);
    events[j].amount = r2(events[j].amount - take);
    events[j].full = false;
    left = r2(left - take);
  }
}

/**
 * Zbirovi naplate u periodu [from, to] i poređenje sa fakturisanim u istom periodu.
 * @param {PaymentEvent[]} events
 * @param {{ day: string, rep: string, amount: number }[]} invoiced fakturisano sa PDV-om, po danu i komercijalisti
 * @param {{ from: string, to: string }} period
 */
export function collectionsSummary(events, invoiced, { from, to }) {
  const inP = (/** @type {string} */ d) => d >= from && d <= to;
  const ev = events.filter((e) => inP(e.day));
  const inv = invoiced.filter((x) => inP(x.day));

  /** @type {Map<string, { paid: number, invoiced: number, customers: Set<string>, payments: number }>} */
  const reps = new Map();
  const rep = (/** @type {string} */ name) => reps.get(name) ?? reps.set(name, { paid: 0, invoiced: 0, customers: new Set(), payments: 0 }).get(name);
  /** @type {Map<string, { day: string, from: string | null, amount: number }>} */
  const byDay = new Map();
  /** @type {Map<string, { name: string, customerId: string | null, rep: string, paid: number, invoices: number }>} */
  const customers = new Map();

  for (const e of ev) {
    const r = /** @type {NonNullable<ReturnType<typeof rep>>} */ (rep(e.rep));
    r.paid += e.amount;
    r.payments += 1;
    r.customers.add(e.customerKey);
    // Uplate sa nepoznatim tačnim danom (raspon) ne mešaju se sa uplatama tog dana.
    const dayKey = `${e.day}|${e.from ?? ""}`;
    const d = byDay.get(dayKey) ?? { day: e.day, from: e.from, amount: 0 };
    d.amount += e.amount;
    byDay.set(dayKey, d);
    const c = customers.get(e.customerKey) ?? { name: e.customerName, customerId: e.customerId, rep: e.rep, paid: 0, invoices: 0 };
    c.paid += e.amount;
    c.invoices += 1;
    customers.set(e.customerKey, c);
  }
  for (const x of inv) /** @type {NonNullable<ReturnType<typeof rep>>} */ (rep(x.rep)).invoiced += x.amount;

  const ratio = (/** @type {number} */ p, /** @type {number} */ i) => (i > 0 ? Math.round((p / i) * 1000) / 10 : null);
  const paid = r2(ev.reduce((s, e) => s + e.amount, 0));
  const invoicedTotal = r2(inv.reduce((s, x) => s + x.amount, 0));

  return {
    from,
    to,
    paid,
    invoiced: invoicedTotal,
    ratio: ratio(paid, invoicedTotal),
    payments: ev.length,
    customers: new Set(ev.map((e) => e.customerKey)).size,
    byRep: [...reps.entries()]
      .map(([name, r]) => ({ rep: name, paid: r2(r.paid), invoiced: r2(r.invoiced), ratio: ratio(r.paid, r.invoiced), customers: r.customers.size, payments: r.payments }))
      .sort((a, b) => b.paid - a.paid || b.invoiced - a.invoiced || a.rep.localeCompare(b.rep, "sr")),
    byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, d]) => ({ ...d, amount: r2(d.amount) })),
    topCustomers: [...customers.values()]
      .map((c) => ({ ...c, paid: r2(c.paid) }))
      .sort((a, b) => b.paid - a.paid || a.name.localeCompare(b.name, "sr"))
      .slice(0, 20),
  };
}

/**
 * Po mesecima: naplaćeno i fakturisano za svaki mesec od `firstDay` do `to`.
 * Prvi mesec je nepun (snimci počinju `firstDay`), pa se fakturisano broji od istog dana.
 * @param {PaymentEvent[]} events
 * @param {{ day: string, rep: string, amount: number }[]} invoiced
 * @param {string} firstDay
 * @param {string} to
 */
export function collectionsByMonth(events, invoiced, firstDay, to) {
  /** @type {Map<string, { paid: number, invoiced: number }>} */
  const m = new Map();
  for (let y = Number(firstDay.slice(0, 4)), mo = Number(firstDay.slice(5, 7)); `${y}-${String(mo).padStart(2, "0")}` <= to.slice(0, 7); mo === 12 ? (y++, (mo = 1)) : mo++) {
    m.set(`${y}-${String(mo).padStart(2, "0")}`, { paid: 0, invoiced: 0 });
  }
  for (const e of events) if (e.day >= firstDay && e.day <= to) { const x = m.get(e.day.slice(0, 7)); if (x) x.paid += e.amount; }
  for (const i of invoiced) if (i.day >= firstDay && i.day <= to) { const x = m.get(i.day.slice(0, 7)); if (x) x.invoiced += i.amount; }
  return [...m.entries()].map(([month, v]) => ({
    month,
    from: month === firstDay.slice(0, 7) ? firstDay : `${month}-01`,
    paid: r2(v.paid),
    invoiced: r2(v.invoiced),
    ratio: v.invoiced > 0 ? Math.round((v.paid / v.invoiced) * 1000) / 10 : null,
  }));
}

/**
 * Plaćanja (2026-12-21, zahtev vlasnika): uplate iz `paymentEvents` po kupcu —
 * koliko je ko uplatio i kada, najnovije prvo. Samo povezani kupci (kao na Plaćanjima).
 * @param {PaymentEvent[]} events
 * @returns {Map<string, { paidTotal: number, invoices: { invoiceNumber: string | null, issuedOn: string | null, before: number, after: number, paid: number, full: boolean, paidOn: string, paidFrom: string | null }[] }>}
 */
export function paymentsByCustomerFromEvents(events) {
  /** @type {Map<string, { paidTotal: number, invoices: { invoiceNumber: string | null, issuedOn: string | null, before: number, after: number, paid: number, full: boolean, paidOn: string, paidFrom: string | null }[] }>} */
  const out = new Map();
  for (const e of events) {
    if (!e.customerId || e.amount < 0.5) continue;
    const c = out.get(e.customerId) ?? { paidTotal: 0, invoices: [] };
    const after = Math.max(0, r2(e.before - e.amount));
    c.paidTotal = r2(c.paidTotal + e.amount);
    c.invoices.push({ invoiceNumber: e.invoiceNumber, issuedOn: e.issuedOn, before: e.before, after, paid: e.amount, full: e.full && after < 0.5, paidOn: e.day, paidFrom: e.from });
    out.set(e.customerId, c);
  }
  for (const c of out.values()) c.invoices.sort((x, y) => y.paidOn.localeCompare(x.paidOn) || y.paid - x.paid);
  return out;
}
