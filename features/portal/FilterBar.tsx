"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { portalNavStart } from "@/components/portal/PortalNavProgress";
import styles from "./SalesFilters.module.css";

/**
 * GET forma koja menja adresu bez punog učitavanja: strana ostaje, brojke i
 * grafikon prelaze u novo stanje. Bez JavaScript-a radi kao obična forma.
 */
export function FilterForm({ action, label, children }: { action: string; label: string; children: ReactNode }) {
  const router = useRouter();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = new URLSearchParams();
    for (const [name, value] of new FormData(e.currentTarget)) {
      // Prazan period znači „sve vreme“, pa mora ostati u adresi; ostala prazna polja ne nose ništa.
      if (typeof value === "string" && (value || name === "from" || name === "to")) next.set(name, value);
    }
    const url = `${action}?${next.toString()}`;
    if (url === `${window.location.pathname}${window.location.search}`) return;
    portalNavStart();
    router.push(url, { scroll: false });
  };
  return <form action={action} method="get" role="search" aria-label={label} className={styles.bar} onSubmit={submit}>{children}</form>;
}

/** Lista koja filter primeni čim se izabere vrednost. */
export function FilterSelect({ name, label, value, options, disabled, note, wide }: {
  name: string;
  label: string;
  value: string;
  /** Prva je „svi“ (prazna vrednost). */
  options: { value: string; label: string }[];
  disabled?: boolean;
  note?: string;
  /** U okviru „Još filtera“ naziv je vidljiv iznad liste. */
  wide?: boolean;
}) {
  const [current, setCurrent] = useState(value);
  const id = useId();
  // Filter se menja i spolja (kartice, „artikli →“, „Poništite“).
  useEffect(() => setCurrent(value), [value]);
  return (
    <label className={wide ? styles.wide : styles.pick}>
      <span className={wide ? undefined : "pn-sr"}>{label}</span>
      <select
        name={name}
        value={current}
        disabled={disabled}
        data-set={current ? "" : undefined}
        aria-describedby={note ? id : undefined}
        onChange={(e) => {
          const form = e.currentTarget.form;
          setCurrent(e.currentTarget.value);
          // Tek posle upisa nove vrednosti, da je forma pošalje.
          window.setTimeout(() => form?.requestSubmit());
        }}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {note ? <small id={id}>{note}</small> : null}
    </label>
  );
}

/** Dugme koje otvara okvir ispod sebe. Sadržaj ostaje u formi i kada je zatvoren. */
export function FilterPop({ label, active, align = "left", children }: { label: string; active?: boolean; align?: "left" | "right"; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      // Kalendar unutra prvi zatvara sebe.
      if (e.key !== "Escape" || e.defaultPrevented || root.current?.querySelector(".pd-pop")) return;
      setOpen(false);
      button.current?.focus();
    };
    const form = root.current?.closest("form");
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    form?.addEventListener("submit", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
      form?.removeEventListener("submit", close);
    };
  }, [open]);
  return (
    <div className={styles.popRoot} ref={root}>
      <button ref={button} type="button" className={styles.trigger} data-set={active ? "" : undefined} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      <div id={id} className={styles.pop} data-align={align} hidden={!open}>{children}</div>
    </div>
  );
}
