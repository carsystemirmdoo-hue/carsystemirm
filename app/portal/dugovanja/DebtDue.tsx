import { percent } from "@/lib/ordering/panelFormat.mjs";
import { wholeMoney } from "@/features/portal/trend-modes";
import type { DebtSchedule } from "@/lib/sales-tools/receivables-service";
import styles from "./DebtDue.module.css";

/** Ukupan dug na jednoj traci: šta kasni, šta dospeva uskoro, šta kasnije. */
export function DebtDue({ schedule }: { schedule: DebtSchedule }) {
  const parts = [
    { key: "late30", label: "Kasni preko 30 dana", value: schedule.late30 },
    { key: "late", label: "Kasni do 30 dana", value: schedule.late },
    { key: "week", label: "Dospeva za 7 dana", value: schedule.week },
    { key: "later", label: "Dospeva kasnije", value: schedule.later },
    { key: "undated", label: "Bez upisanog roka", value: schedule.undated },
  ];
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  if (!(total > 0)) return null;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <section className={`portal-panel ${styles.root}`} aria-labelledby="dg-rok">
      <h2 id="dg-rok">Kada novac dospeva</h2>
      <div className={styles.bar} aria-hidden="true">
        {shown.map((p) => <i key={p.key} data-part={p.key} style={{ flexGrow: p.value / total }} />)}
      </div>
      <dl className={styles.list}>
        {shown.map((p) => (
          <div key={p.key} data-part={p.key}>
            <dt>{p.label}</dt>
            <dd>
              <b>{wholeMoney(p.value)}</b> <span>{percent(Math.round((p.value / total) * 100))}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
