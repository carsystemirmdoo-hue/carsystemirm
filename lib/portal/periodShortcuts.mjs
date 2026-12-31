import { danasBeograd, precica } from "../dates/dmy.mjs";
import { periodLabel } from "./periodMemory.mjs";

/** Prečice perioda na ekranima portala. */
export const PERIOD_SHORTCUTS = /** @type {const} */ ([
  { kod: "30_dana", tekst: "30 dana" },
  { kod: "90_dana", tekst: "90 dana" },
  { kod: "ovaj_mesec", tekst: "Ovaj mesec" },
  { kod: "prethodni_mesec", tekst: "Prethodni mesec" },
  { kod: "ova_godina", tekst: "Ova godina" },
  { kod: "prosla_godina", tekst: "Prošla godina" },
  { kod: "sve", tekst: "Sve vreme" },
]);

/** Prečica koja odgovara periodu. @param {string} from @param {string} to */
export function shortcutFor(from, to, today = danasBeograd()) {
  return PERIOD_SHORTCUTS.find((p) => {
    const r = precica(p.kod, today);
    return r.od === from && r.do === to;
  });
}

/** Natpis na dugmetu perioda: naziv prečice ili datumi. @param {string} from @param {string} to */
export function periodName(from, to, today = danasBeograd()) {
  return shortcutFor(from, to, today)?.tekst ?? periodLabel({ from: from || null, to: to || null });
}
