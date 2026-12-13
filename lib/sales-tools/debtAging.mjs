/**
 * Starost duga (2026-12-01, zahtev vlasnika) — čista logika, bez baze.
 *
 * Ulaz su otvorene stavke iz poslednjeg snimka tabele kancelarije. Stavka se svrstava po
 * danima posle valute (`due_on`): nedospelo (valuta danas ili kasnije), 1–30, 31–60, 61–90,
 * preko 90 dana; bez valute ide u posebnu grupu — ne pretpostavlja se ni da kasni ni da ne kasni.
 *
 * Komercijalista je TABELA iz koje je stavka (kancelarija vodi po jednu tabelu za svakog),
 * pa zbir po komercijalistima uvek daje ukupan dug iz tabela, i za nepovezane redove.
 */

export const BUCKETS = /** @type {const} */ (["nedospelo", "d1_30", "d31_60", "d61_90", "d90", "bez_valute"]);

/** @typedef {typeof BUCKETS[number]} Bucket */

/** @type {Record<Bucket, string>} */
export const BUCKET_LABELS = {
  nedospelo: "Nije dospelo",
  d1_30: "Kasni 1–30 d",
  d31_60: "31–60 d",
  d61_90: "61–90 d",
  d90: "Preko 90 d",
  bez_valute: "Bez valute",
};

/**
 * @param {string | null} dueOn YYYY-MM-DD
 * @param {string} today YYYY-MM-DD
 * @returns {Bucket}
 */
export function bucketOf(dueOn, today) {
  if (!dueOn) return "bez_valute";
  const days = Math.round((Date.parse(today) - Date.parse(dueOn)) / 864e5);
  if (!Number.isFinite(days)) return "bez_valute";
  if (days <= 0) return "nedospelo";
  if (days <= 30) return "d1_30";
  if (days <= 60) return "d31_60";
  if (days <= 90) return "d61_90";
  return "d90";
}

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/** @returns {Record<Bucket, number>} */
const empty = () => ({ nedospelo: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0, bez_valute: 0 });

/** @param {Record<Bucket, number>} b */
const overdueOf = (b) => b.d1_30 + b.d31_60 + b.d61_90 + b.d90;

/**
 * @typedef {{ rep: string, customerKey: string, customerName: string, customerId: string | null, dueOn: string | null, remaining: number }} AgingLine
 * @param {AgingLine[]} lines
 * @param {string} today
 * @param {{ top?: number }} [opts]
 */
export function debtAging(lines, today, { top = 20 } = {}) {
  /** @typedef {{ buckets: Record<Bucket, number>, invoices: number, customers: Set<string> }} Acc */
  /** @returns {Acc} */
  const acc = () => ({ buckets: empty(), invoices: 0, customers: new Set() });
  const total = acc();
  /** @type {Map<string, Acc>} */
  const reps = new Map();
  /** @type {Map<string, Acc & { name: string, customerId: string | null, reps: Set<string>, maxDays: number }>} */
  const customers = new Map();

  for (const l of lines) {
    if (!(l.remaining > 0)) continue;
    const b = bucketOf(l.dueOn, today);
    const days = l.dueOn ? Math.round((Date.parse(today) - Date.parse(l.dueOn)) / 864e5) : 0;
    for (const a of [total, reps.get(l.rep) ?? reps.set(l.rep, acc()).get(l.rep)]) {
      a.buckets[b] += l.remaining;
      a.invoices += 1;
      a.customers.add(l.customerKey);
    }
    let c = customers.get(l.customerKey);
    if (!c) customers.set(l.customerKey, (c = { ...acc(), name: l.customerName, customerId: l.customerId, reps: new Set(), maxDays: 0 }));
    c.buckets[b] += l.remaining;
    c.invoices += 1;
    c.reps.add(l.rep);
    if (b !== "nedospelo" && b !== "bez_valute") c.maxDays = Math.max(c.maxDays, days);
  }

  /** @param {Acc} a */
  const out = (a) => {
    const buckets = /** @type {Record<Bucket, number>} */ (Object.fromEntries(BUCKETS.map((k) => [k, r2(a.buckets[k])])));
    const sum = r2(BUCKETS.reduce((s, k) => s + a.buckets[k], 0));
    const overdue = r2(overdueOf(a.buckets));
    return {
      total: sum,
      overdue,
      overdueShare: sum > 0 ? Math.round((overdue / sum) * 1000) / 10 : null,
      buckets,
      invoices: a.invoices,
      customers: a.customers.size,
    };
  };

  const byRep = [...reps.entries()]
    .map(([rep, a]) => ({ rep, ...out(a) }))
    .sort((x, y) => y.total - x.total || x.rep.localeCompare(y.rep, "sr"));

  const topOverdue = [...customers.values()]
    .map((c) => ({ name: c.name, customerId: c.customerId, reps: [...c.reps].sort().join(", "), maxDays: c.maxDays, ...out(c) }))
    .filter((c) => c.overdue > 0)
    .sort((x, y) => y.buckets.d90 + y.buckets.d61_90 - (x.buckets.d90 + x.buckets.d61_90) || y.overdue - x.overdue || x.name.localeCompare(y.name, "sr"))
    .slice(0, top);

  return { today, total: out(total), byRep, topOverdue };
}

/**
 * Kretanje duga kroz snimke. Za svaki traženi dan važi poslednji snimak napravljen do tog dana
 * (snimak se pravi samo kad se tabela promeni), a „dospelo“ se računa na TAJ dan — pa faktura
 * kojoj je u međuvremenu prošla valuta prelazi u dospelo i bez novog snimka.
 * @param {{ day: string, lines: { dueOn: string | null, remaining: number }[] }[]} snapshots
 * @param {string[]} days YYYY-MM-DD
 */
export function debtTrend(snapshots, days) {
  const sorted = [...snapshots].sort((a, b) => a.day.localeCompare(b.day));
  const out = [];
  for (const day of [...days].sort()) {
    let snap = null;
    for (const s of sorted) if (s.day <= day) snap = s;
    if (!snap) continue;
    let total = 0;
    let overdue = 0;
    for (const l of snap.lines) {
      total += l.remaining;
      const b = bucketOf(l.dueOn, day);
      if (b !== "nedospelo" && b !== "bez_valute") overdue += l.remaining;
    }
    out.push({ day, total: r2(total), overdue: r2(overdue) });
  }
  return out;
}
