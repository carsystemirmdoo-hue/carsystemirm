const MONEY = new Intl.NumberFormat("sr-Latn-RS", { maximumFractionDigits: 0 });

type Series = { year: number; values: (number | null)[] };

/**
 * Stubići po mesecima: tekuća godina (crvena) pored prethodne (grafit). Jedna osa, nula na dnu;
 * minus mesec se crta kao nula. Detalj meseca je u `<title>` cele kolone (prelaz mišem),
 * a ista vrednost stoji u tabeli ispod.
 */
export function MonthChart({ labels, current, previous }: { labels: string[]; current: Series; previous: Series | null }) {
  const W = 720;
  const H = 200;
  const top = 12;
  const bottom = 22;
  const left = 4;
  const plotH = H - top - bottom;
  const all = [...current.values, ...(previous?.values ?? [])].filter((v): v is number => v !== null);
  const max = Math.max(1, ...all);
  const colW = (W - left) / 12;
  const barW = Math.min(18, (colW - 10) / 2);
  const y = (v: number) => top + plotH - (Math.max(0, v) / max) * plotH;
  const grid = [0.25, 0.5, 0.75, 1].map((f) => top + plotH - f * plotH);
  const fmt = (v: number | null) => (v === null ? "—" : `${MONEY.format(v)} RSD`);

  return (
    <div className="portal-year-chart">
      <div className="portal-chart-legend">
        <span><i style={{ background: "var(--p-red)" }} />{current.year}</span>
        {previous ? <span><i style={{ background: "var(--p-graphite)" }} />{previous.year}</span> : null}
        <span>najviše {MONEY.format(max)} RSD</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="portal-year-chart-svg" role="img" aria-label={`Neto prodaja po mesecima, ${current.year}${previous ? ` i ${previous.year}` : ""}`}>
        {grid.map((g) => (
          <line key={g} x1={left} x2={W} y1={g} y2={g} className="grid" />
        ))}
        <line x1={left} x2={W} y1={top + plotH} y2={top + plotH} className="axis" />
        {labels.map((label, i) => {
          const cx = left + colW * i + colW / 2;
          const c = current.values[i];
          const p = previous?.values[i] ?? null;
          return (
            <g key={label} className="col">
              <title>{`${label}: ${current.year} ${fmt(c)}${previous ? ` · ${previous.year} ${fmt(p)}` : ""}`}</title>
              <rect x={left + colW * i} y={0} width={colW} height={H} className="hit" />
              {previous && p !== null ? (
                <rect x={cx - barW - 1} y={y(p)} width={barW} height={top + plotH - y(p)} rx={3} className="bar prev" />
              ) : null}
              {c !== null ? (
                <rect x={previous ? cx + 1 : cx - barW / 2} y={y(c)} width={barW} height={top + plotH - y(c)} rx={3} className="bar cur" />
              ) : null}
              <text x={cx} y={H - 6} textAnchor="middle" className="label">{label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
