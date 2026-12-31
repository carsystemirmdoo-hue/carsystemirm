/**
 * Podaci za poručivanje uz izlaznost po artiklu (Analitika → Po artiklima).
 * Prosek je za poslednjih `AVERAGE_MONTHS` meseci do danas, nezavisno od izabranog perioda,
 * da se uvek vidi sadašnji tempo; „meseci zalihe“ = lager ÷ prosek.
 */
export const AVERAGE_MONTHS = 6;

/** Početak prozora proseka: isti dan pre `AVERAGE_MONTHS` meseci (+1 dan). @param {string} today „YYYY-MM-DD“ */
export function averageWindow(today) {
  const [y, m, d] = today.split("-").map(Number);
  // Isti dan pre 6 meseci, ograničen na dužinu tog meseca (31. 12. → 30. 6.), pa dan posle.
  const last = new Date(Date.UTC(y, m - 1 - AVERAGE_MONTHS + 1, 0)).getUTCDate();
  const start = new Date(Date.UTC(y, m - 1 - AVERAGE_MONTHS, Math.min(d, last) + 1));
  return { from: start.toISOString().slice(0, 10), to: today };
}

/**
 * @param {number | null | undefined} stock @param {number | null | undefined} soldInWindow količina za ceo prozor
 * @returns {{ stock: number | null, monthly: number | null, cover: number | null }}
 */
export function orderingFact(stock, soldInWindow) {
  const monthly = soldInWindow && soldInWindow > 0 ? Math.round((soldInWindow / AVERAGE_MONTHS) * 10) / 10 : null;
  const s = stock === undefined ? null : stock;
  const cover = s !== null && monthly ? Math.round((Math.max(0, s) / monthly) * 10) / 10 : null;
  return { stock: s, monthly, cover };
}
