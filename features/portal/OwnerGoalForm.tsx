"use client";

import { useActionState } from "react";
import { saveGoalAction } from "@/app/portal/cilj-actions";
import styles from "./OwnerHome.module.css";

/** Izmena mesečnog cilja; otvara se na klik, da iznos ne stoji kao polje usred pregleda. */
export function OwnerGoalForm({ value, label }: { value: string; label: string }) {
  const [state, action, pending] = useActionState(saveGoalAction, null);
  return (
    <details className={styles.goalEdit}>
      <summary>{label}</summary>
      <form action={action} className={styles.goalForm}>
        <label htmlFor="mesecni-cilj">Mesečni cilj, bez PDV-a</label>
        <div>
          <input id="mesecni-cilj" name="cilj" inputMode="numeric" autoComplete="off" defaultValue={value} key={value} aria-describedby="mesecni-cilj-poruka" />
          <button className="portal-button" data-variant="primary" type="submit" disabled={pending}>
            {pending ? "Čuvam…" : "Sačuvaj"}
          </button>
        </div>
        <p id="mesecni-cilj-poruka" role="status" data-error={state && !state.ok ? "" : undefined}>{state?.text ?? ""}</p>
      </form>
    </details>
  );
}
