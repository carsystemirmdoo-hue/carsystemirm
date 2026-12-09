"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useCart } from "./CartProvider";
import styles from "./Cart.module.css";
import { CloseIcon } from "@/components/ui/CloseIcon";

/**
 * Korpa kao lista proizvoda za upit. Cena se ne prikazuje — javna cena ne
 * postoji, a cena prijavljenog kupca se rešava kroz postojeću integraciju.
 */
export function CartDrawer() {
  const { items, count, isOpen, closeCart, setQuantity, remove, clear } =
    useCart();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  /*
   * Ponašanje modalnog prozora (2026-12-08): fokus ulazi u korpu, Escape je
   * zatvara, Tab ostaje unutra, a fokus se po zatvaranju vraća tamo odakle je
   * korpa otvorena (dugme korpe).
   */
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeCart();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getAttribute("aria-hidden") !== "true" && element.tabIndex >= 0);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, [isOpen, closeCart]);

  if (!isOpen) return null;

  return (
    <div ref={dialogRef} className={styles.overlay} role="dialog" aria-modal="true" aria-label="Korpa">
      <button
        type="button"
        className={styles.scrim}
        aria-hidden="true"
        tabIndex={-1}
        onClick={closeCart}
      />
      <aside className={styles.drawer}>
        <header className={styles.drawerHeader}>
          <h2>Lista za upit</h2>
          <span>{count} {count === 1 ? "stavka" : "stavki"}</span>
          <button ref={closeRef} type="button" onClick={closeCart} aria-label="Zatvorite korpu">
            <CloseIcon />
          </button>
        </header>

        {items.length === 0 ? (
          <p className={styles.empty}>
            Lista je prazna. Dodajte proizvode sa stranice sistema ili iz kataloga.
          </p>
        ) : (
          <ul className={styles.list}>
            {items.map((item) => (
              <li key={item.id}>
                <div className={styles.thumb}>
                  {item.image ? (
                    <Image src={item.image} alt="" width={56} height={72} />
                  ) : null}
                </div>
                <div className={styles.itemInfo}>
                  <strong>{item.sku}</strong>
                  <span>{item.name}</span>
                  {item.volume ? <small>{item.volume}</small> : null}
                </div>
                <div className={styles.itemActions}>
                  <label>
                    <span className="sr-only">Količina za {item.sku}</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={item.quantity}
                      onChange={(event) =>
                        setQuantity(item.id, Number(event.target.value))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => remove(item.id)}
                    aria-label={`Uklonite ${item.sku}`}
                  >
                    Uklonite
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <footer className={styles.drawerFooter}>
          <p className={styles.note}>
            Dostupnost, pakovanje i cenu potvrđujemo odgovorom na upit.
          </p>
          <div className={styles.footerActions}>
            <Link className={styles.primary} href="/portal/korpa" onClick={closeCart}>
              Otvorite listu
            </Link>
            {items.length > 0 ? (
              <button type="button" className={styles.ghost} onClick={clear}>
                Ispraznite
              </button>
            ) : null}
          </div>
        </footer>
      </aside>
    </div>
  );
}
