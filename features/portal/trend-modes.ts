import type { TrendMode } from "@/components/charts/TrendChart";
import { dmy, quantity } from "@/lib/ordering/panelFormat.mjs";
import { plural } from "@/lib/ordering/plural.mjs";
import { axisTop } from "@/lib/sales/ownerOverview.mjs";
import type { TrendBucket, TrendUnit } from "@/lib/sales/trend.mjs";

/** Ceo iznos sa valutom; decimale na pregledu samo smetaju. */
export function wholeMoney(n: number) {
  const text = quantity(Math.abs(Math.round(n)));
  const sign = Math.round(n) < 0 ? "−" : "";
  return `${sign}${text}\u00a0RSD`;
}

/** Kratak iznos za osu: 1,5 mil. / 500 hilj. */
function short(n: number) {
  const abs = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (abs >= 1e6) return `${sign}${quantity(abs / 1e6)}\u00a0mil.`;
  if (abs >= 1e3) return `${sign}${quantity(abs / 1e3)}\u00a0hilj.`;
  return `${sign}${quantity(abs)}`;
}

/** Dan i mesec bez godine. */
const dayMonth = (iso: string) => dmy(iso).slice(0, 5);

function month(iso: string, style: "short" | "long") {
  return new Intl.DateTimeFormat("sr-Latn-RS", style === "short" ? { month: "short", timeZone: "UTC" } : { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** Ceo obuhvat delova, npr. „16/07/2026 – 07/10/2026“. */
const spanOf = (list: TrendBucket[]) => `${dmy(list[0].from)} – ${dmy(list[list.length - 1].to)}`;

/** Delovi perioda → gotovi natpisi i osa za `TrendChart`. */
export function trendMode(input: {
  key: string;
  name: string;
  unit: TrendUnit;
  buckets: TrendBucket[];
  before: TrendBucket[] | null;
  beforeName?: string;
  href?: (b: TrendBucket) => string;
  /** Naplaćeno po istim delovima; `null` za deo pre početka praćenja naplate. */
  paid?: readonly (number | null)[] | null;
}): TrendMode {
  const { unit, buckets, before } = input;
  const paid = input.paid ?? null;
  const all = [...buckets, ...(before ?? [])].map((b) => b.net).concat((paid ?? []).filter((n): n is number => n !== null));
  const high = axisTop(Math.max(...all));
  const lowest = Math.min(0, ...all);
  const low = lowest < 0 ? -axisTop(-lowest) : 0;
  const title = (b: TrendBucket) => (unit === "dan" ? dmy(b.to) : unit === "mesec" ? month(b.from, "long") : `${dayMonth(b.from)} – ${dayMonth(b.to)}`);
  return {
    key: input.key,
    name: input.name,
    beforeName: input.beforeName,
    beforeSpan: before?.length ? spanOf(before) : undefined,
    low,
    high,
    ticks: [...(low < 0 ? [low] : []), 0, ...(all.some((n) => n > 0) ? [high / 2, high] : [])].map((at) => ({ at, text: short(at) })),
    points: buckets.map((b, i) => ({
      label: unit === "mesec" ? month(b.from, "short") : dayMonth(b.to),
      title: title(b),
      value: wholeMoney(b.net),
      note: `${quantity(b.invoiceCount)} ${plural(b.invoiceCount, ["faktura", "fakture", "faktura"])}`,
      before: before ? `${unit === "nedelja" ? `${dayMonth(before[i].from)} – ${dmy(before[i].to)}` : title(before[i])}: ${wholeMoney(before[i].net)}` : undefined,
      net: b.net,
      previous: before ? before[i].net : undefined,
      paid: paid ? (paid[i] ?? null) : undefined,
      paidText: paid && paid[i] !== null && paid[i] !== undefined ? `Naplaćeno: ${wholeMoney(paid[i]!)}` : undefined,
      href: input.href?.(b),
    })),
  };
}
