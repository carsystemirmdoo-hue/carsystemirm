"use client";

import { useState } from "react";
import { useSeasonalCampaign } from "@/components/seasonal/useSeasonalCampaign";
import styles from "./HolidayStrip.module.css";

/**
 * Tanka praznična traka preko vrha heroja početne, samo dok traje sezonska kampanja
 * (`lib/seasonal`). Leži preko heroja, pa njeno pojavljivanje posle hidratacije ne
 * pomera stranicu. Zatvaranje važi do sledećeg učitavanja — ništa se ne pamti u pregledaču.
 */
export function HolidayStrip() {
  const seasonal = useSeasonalCampaign();
  const [closed, setClosed] = useState(false);
  if (!seasonal || closed) return null;
  const { copy, theme } = seasonal.campaign;

  return (
    <aside className={styles.strip} data-theme={theme} aria-label={copy.eyebrow}>
      <p className={styles.text}>
        <span className={styles.eyebrow} aria-hidden="true">
          ✦ {copy.eyebrow}
        </span>
        <span className={styles.title}>{copy.title}</span>
        <span className={styles.description}>{copy.description}</span>
      </p>
      <button
        type="button"
        className={styles.close}
        onClick={() => setClosed(true)}
        aria-label="Zatvorite praznični pozdrav"
      >
        ×
      </button>
    </aside>
  );
}
