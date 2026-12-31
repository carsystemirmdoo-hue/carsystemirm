"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { portalNavStart } from "@/components/portal/PortalNavProgress";
import { CURVE_POINTS, areaPath, linePath, sampleCurve } from "@/lib/ui/curve.mjs";
import styles from "./TrendChart.module.css";

export type TrendPoint = {
  /** Ispod ose. */
  label: string;
  /** Pun naziv dela perioda, za oblačić i tabelu. */
  title: string;
  value: string;
  note: string;
  /** Isti deo ranijeg perioda sa datumom, npr. „16/07 – 22/07: 120.000 RSD“. */
  before?: string;
  net: number;
  previous?: number;
  /** Naplaćeno u istom delu perioda; `null` = pre početka praćenja naplate (tu linije nema). */
  paid?: number | null;
  /** Za oblačić, npr. „Naplaćeno: 1.200.000 RSD“. */
  paidText?: string;
  href?: string;
};

export type TrendMode = {
  key: string;
  name: string;
  points: TrendPoint[];
  /** Tačni datumi isprekidane linije, za legendu. */
  beforeSpan?: string;
  /** Naziv isprekidane linije kad se razlikuje po prikazu; inače `legend.before`. */
  beforeName?: string;
  /** Okrugle granice ose i njihovi natpisi. */
  low: number;
  high: number;
  ticks: { at: number; text: string }[];
};

type Curves = { now: number[]; before: number[] };

const MORPH_MS = 460;
const ease = (t: number) => 1 - (1 - t) ** 3;

function curvesOf(mode: TrendMode): Curves {
  const span = mode.high - mode.low || 1;
  const share = (n: number) => (n - mode.low) / span;
  return {
    now: sampleCurve(mode.points.map((p) => share(p.net))),
    before: sampleCurve(mode.points.map((p) => share(p.previous ?? 0))),
  };
}

/**
 * Linija naplate: samo od prvog dela sa podatkom do kraja, na istoj osi kao promet.
 * Bez pokreta — iscrtava se odmah.
 */
function paidPath(mode: TrendMode): string {
  const n = mode.points.length;
  const start = mode.points.findIndex((p) => p.paid !== undefined && p.paid !== null);
  if (start < 0 || n < 2) return "";
  const span = mode.high - mode.low || 1;
  const values = mode.points.slice(start).map((p) => ((p.paid ?? 0) - mode.low) / span);
  if (values.length === 1) {
    const x = (start / (n - 1)) * 1000;
    const yy = (1 - values[0]) * 1000;
    return `M${(x - 6).toFixed(1)} ${yy.toFixed(1)}L${(x + 6).toFixed(1)} ${yy.toFixed(1)}`;
  }
  const count = Math.max(2, Math.round((CURVE_POINTS * (n - 1 - start)) / (n - 1)) + 1);
  const ys = sampleCurve(values, count);
  const x0 = start / (n - 1);
  return ys.map((v, i) => `${i ? "L" : "M"}${((x0 + (i / (count - 1)) * (1 - x0)) * 1000).toFixed(1)} ${((1 - v) * 1000).toFixed(1)}`).join("");
}

/**
 * Linija prometa. Iscrtava se jednom sleva, a pri promeni prikaza ili filtera
 * postojeća kriva meko prelazi u novu. Pokret menja samo putanju i `transform`,
 * bez ponovnog rasporeda strane. Uz „manje pokreta“ u sistemu promena je trenutna.
 */
export function TrendChart({ modes, initial, label, legend }: { modes: TrendMode[]; initial?: string; label: string; legend: { now: string; before: string; paid?: string } }) {
  const router = useRouter();
  const [key, setKey] = useState(initial ?? modes[0].key);
  const mode = modes.find((m) => m.key === key) ?? modes[0];
  const { points } = mode;
  const last = points.length - 1;
  const hasBefore = points.some((p) => p.previous !== undefined);
  const paidLine = paidPath(mode);

  const [first] = useState(() => {
    const c = curvesOf(mode);
    const zero = -mode.low / (mode.high - mode.low || 1);
    return { line: linePath(c.now), area: areaPath(c.now, zero), before: linePath(c.before) };
  });
  const line = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const before = useRef<SVGPathElement>(null);
  const shown = useRef<Curves | null>(null);

  useEffect(() => {
    const target = curvesOf(mode);
    const zero = -mode.low / (mode.high - mode.low || 1);
    const from = shown.current;
    const draw = (c: Curves) => {
      shown.current = c;
      line.current?.setAttribute("d", linePath(c.now));
      area.current?.setAttribute("d", areaPath(c.now, zero));
      before.current?.setAttribute("d", linePath(c.before));
    };
    if (!from || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(target);
      return;
    }
    let frame = 0;
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const t = Math.min(1, (now - start) / MORPH_MS);
      const k = ease(t);
      const mix = (a: number[], b: number[]) => b.map((v, i) => a[i] + (v - a[i]) * k);
      draw(t === 1 ? target : { now: mix(from.now, target.now), before: mix(from.before, target.before) });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [mode]);

  // Izabrana tačka. `on` = da li se pokazivač vidi; poslednje mesto se pamti da pokazivač klizi, ne skače.
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [at, setAt] = useState<number | null>(null);
  const [on, setOn] = useState(false);
  const index = Math.min(at ?? last, last);
  const point = points[index];

  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(last, Math.round(((e.clientX - box.left) / box.width) * last))));
    setOn(true);
  };
  const open = (href?: string) => {
    if (!href) return;
    portalNavStart();
    router.push(href);
  };
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      setAt(Math.max(0, Math.min(last, on ? to : index)));
      setOn(true);
    } else if (e.key === "Enter") open(point.href);
    else if (e.key === "Escape") setOn(false);
  };

  const span = mode.high - mode.low || 1;
  const y = (n: number) => (1 - (n - mode.low) / span) * 100;
  const px = (index / Math.max(1, last)) * size.w;
  const tipWidth = Math.min(230, size.w);
  const tipX = Math.max(0, Math.min(size.w - tipWidth, px - tipWidth / 2));
  const every = Math.max(1, Math.ceil(points.length / 8));

  return (
    <div className={styles.root}>
      <div className={styles.top}>
        <ul className={styles.legend}>
          <li><i data-kind="now" />{legend.now}</li>
          {hasBefore ? <li><i data-kind="before" />{mode.beforeName ?? legend.before}{mode.beforeSpan ? `: ${mode.beforeSpan}` : ""}</li> : null}
          {paidLine && legend.paid ? <li><i data-kind="paid" />{legend.paid}</li> : null}
        </ul>
        {modes.length > 1 ? (
          <div className={styles.modes} role="group" aria-label={label}>
            {modes.map((m) => (
              <button key={m.key} type="button" aria-pressed={m.key === mode.key} onClick={() => { setKey(m.key); setOn(false); setAt(null); }}>
                {m.name}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className={styles.chart}>
        <div className={styles.axis} aria-hidden="true">
          {mode.ticks.map((t, i) => <span key={i} style={{ top: `${y(t.at)}%` }}>{t.text}</span>)}
        </div>
        <div
          ref={plot}
          className={styles.plot}
          data-link={point.href ? "" : undefined}
          tabIndex={0}
          role="group"
          aria-label={label}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(e) => {
            // Podignut prst nije odlazak: iznos ostaje dok se ne dodirne nešto drugo (`onBlur`).
            if (e.pointerType !== "touch") setOn(false);
          }}
          onBlur={() => setOn(false)}
          onKeyDown={keys}
          onClick={(e) => {
            // Na dodir se samo prikazuje vrednost; otvaranje je na klik mišem i Enter.
            if ((e.nativeEvent as unknown as { pointerType?: string }).pointerType !== "touch") open(point.href);
          }}
        >
          {mode.ticks.map((t, i) => <span key={i} className={styles.grid} style={{ top: `${y(t.at)}%` }} aria-hidden="true" />)}
          <svg className={styles.svg} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
            <path ref={area} className={styles.area} d={first.area} />
            <path ref={before} className={styles.before} data-hidden={hasBefore ? undefined : ""} d={first.before} />
            <path ref={line} className={styles.line} d={first.line} />
            {paidLine ? <path className={styles.paid} d={paidLine} /> : null}
          </svg>
          {points.length <= 16 ? (
            <div key={`${mode.key}-${points[0].title}-${points.length}`} className={styles.dots} aria-hidden="true">
              {points.map((p, i) => <i key={i} style={{ left: `${(i / Math.max(1, last)) * 100}%`, top: `${y(p.net)}%` }} />)}
            </div>
          ) : null}
          <div className={styles.pointer} data-on={on || undefined} aria-hidden="true">
            <span className={styles.cross} style={{ transform: `translate3d(${px}px,0,0)` }} />
            <span className={styles.dot} style={{ transform: `translate3d(${px}px,${(y(point.net) / 100) * size.h}px,0)` }} />
            <div className={styles.tip} style={{ width: tipWidth, transform: `translate3d(${tipX}px,0,0)` }}>
              <span>{point.title}</span>
              <b>{point.value}</b>
              <span>{point.note}</span>
              {point.before ? <span>{point.before}</span> : null}
              {point.paidText ? <span className={styles.tipPaid}>{point.paidText}</span> : null}
            </div>
          </div>
          <p className="pn-sr" aria-live="polite">{on ? `${point.title}: ${point.value}, ${point.note}${point.before ? `, ${point.before}` : ""}${point.paidText ? `, ${point.paidText}` : ""}` : ""}</p>
        </div>
        <div key={`${mode.key}-${points[0].title}`} className={styles.labels} aria-hidden="true">
          {points.map((p, i) => ((last - i) % every === 0 ? <span key={i} data-edge={i === 0 ? "start" : i === last ? "end" : undefined} style={{ left: `${(i / Math.max(1, last)) * 100}%` }}>{p.label}</span> : null))}
        </div>
      </div>

      <details className={styles.table}>
        <summary>Prikaži kao tabelu</summary>
        <table data-sort="off">
          <thead><tr><th scope="col">Period</th><th scope="col">Fakture</th><th scope="col">Promet</th>{paidLine ? <th scope="col">Naplaćeno</th> : null}</tr></thead>
          <tbody>{points.map((p, i) => <tr key={i}><th scope="row">{p.title}</th><td>{p.note}</td><td>{p.value}</td>{paidLine ? <td>{p.paidText?.replace(/^Naplaćeno: /, "") ?? "—"}</td> : null}</tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}
