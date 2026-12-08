"use client";

import Link from "next/link";
import { CustomerCartLink } from "@/components/cart/CustomerCartLink";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { customerSignOutAction } from "@/app/prijava/kupac/actions";
import { ensureCustomerSession } from "@/components/customer-buy/customerSession";
import styles from "./CustomerAccountMenu.module.css";

/** Trenutna strana sa upitom (npr. `?varijanta=`), da se kupac vrati na isti proizvod i varijantu. */
const here = (pathname: string | null) => (typeof window === "undefined" ? pathname || "/" : `${window.location.pathname}${window.location.search}`);

type State = { signedIn: true; company: string; name: string; cartCount?: number } | { signedIn: false; loginLink: boolean } | null;

/**
 * Kupčev nalog u javnom zaglavlju.
 *
 * Stanje prijave se čita posle učitavanja (`/api/kupac/sesija`), pa javne
 * strane ostaju statične. Dok odgovor ne stigne, ne iscrtava se ništa — bolje
 * nego da zaglavlje trepne „Prijava" prijavljenom kupcu.
 */
export function CustomerAccountMenu({ variant = "desktop", onNavigate }: { variant?: "desktop" | "mobile"; onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<State>(null);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstLoad = useRef(true);

  useEffect(() => {
    let alive = true;
    /*
     * Bez markera (postavlja ga prijava kupca) server se ne pita: anonimni
     * posetioci ne prave nijedan dodatan zahtev, a javne strane ostaju statične.
     */
    if (!/(?:^|;\s*)cs_kupac=1/.test(document.cookie)) {
      setState({ signedIn: false, loginLink: process.env.NEXT_PUBLIC_CUSTOMER_LOGIN_LINK !== "0" });
      return;
    }
    const load = () =>
      fetch("/api/kupac/sesija", { cache: "no-store", credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body) => alive && setState(body))
        .catch(() => alive && setState(null));
    // Prvi poziv je zajednički sa ostatkom strane (obnova sa zapamćenog uređaja);
    // posle promene strane stanje se čita sveže (npr. broj stavki u korpi).
    if (firstLoad.current) {
      firstLoad.current = false;
      ensureCustomerSession().then((body) => alive && setState(body));
    } else {
      load();
    }
    window.addEventListener("focus", load);
    // Dodavanje u korpu sa kataloga ili „Poručite ponovo“ javlja novi broj stavki (ista serverska korpa).
    const onCart = (e: Event) => {
      const count = (e as CustomEvent<{ count?: number }>).detail?.count;
      if (typeof count === "number") setState((st) => (st && st.signedIn ? { ...st, cartCount: count } : st));
    };
    window.addEventListener("cs-korpa", onCart);
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("cs-korpa", onCart);
    };
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    // Escape vraća fokus na dugme (2026-12-08); ranije je fokus ostajao na nestaloj stavci.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    // Tab van panela ga zatvara, kao klik van njega.
    const root = rootRef.current;
    const onFocusOut = (e: FocusEvent) => {
      if (root && e.relatedTarget instanceof Node && !root.contains(e.relatedTarget)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    root?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      root?.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  if (!state) return null;

  if (!state.signedIn) {
    if (!state.loginLink) return null;
    const href = `/prijava?callbackUrl=${encodeURIComponent(pathname || "/")}`;
    // Varijanta se bira bez promene putanje — adresa za povratak se čita tek pri kliku.
    const toLogin = (e: React.MouseEvent) => {
      e.preventDefault();
      onNavigate?.();
      router.push(`/prijava?callbackUrl=${encodeURIComponent(here(pathname))}`);
    };
    return variant === "mobile" ? (
      <Link href={href} className={styles.mobileLink} onClick={toLogin}>
        Prijava
      </Link>
    ) : (
      // Kompaktno, kao pretraga: puna reč bi sabila glavnu navigaciju.
      <Link href={href} className={styles.login} onClick={toLogin} aria-label="Prijava (kupci i zaposleni)" title="Prijava" data-account="signed-out">
        <UserIcon />
      </Link>
    );
  }

  const cartLabel = state.cartCount ? `Korpa (${state.cartCount})` : "Korpa";
  // „Moj nalog“ otvara postojeći kupčev panel (dok. 61 K5).
  const links = [
    { href: "/kupac", label: "Pregled naloga" },
    { href: "/kupac/korpa", label: cartLabel },
    { href: "/kupac/fakture", label: "Fakture" },
    { href: "/kupac/porudzbine", label: "Zahtevi i porudžbine" },
    { href: "/kupac/upiti", label: "Upiti" },
    { href: "/kupac/firma", label: "Podaci firme" },
    { href: "/kupac/bezbednost", label: "Bezbednost naloga" },
  ];

  if (variant === "mobile") {
    return (
      <div className={styles.mobileBlock}>
        <span className={styles.mobileCompany}>
          <small>Prijavljeni ste</small>
          {state.company}
        </span>
        {links.map((l) => {
          const NavLink = l.href === "/kupac/korpa" ? CustomerCartLink : Link;
          return (
          <NavLink key={l.href} href={l.href} className={styles.mobileLink} onClick={onNavigate}>
            {l.label}
          </NavLink>
        ); })}
        <form action={customerSignOutAction}>
          <input type="hidden" name="returnTo" value={here(pathname)} />
          <button type="submit" className={styles.mobileLink}>Odjavite se</button>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.root} ref={rootRef} data-account="signed-in">
      <CustomerCartLink href="/kupac/korpa" className={styles.cart} aria-label={state.cartCount ? `Korpa, ${state.cartCount} stavki` : "Korpa"}>
        <CartIcon />
        {state.cartCount ? <span className={styles.cartCount}>{state.cartCount}</span> : null}
      </CustomerCartLink>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        title={`Moj nalog: ${state.company}`}
      >
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.triggerIcon} aria-hidden="true"><UserIcon /></span>
        <span className={styles.triggerText}>Moj nalog</span>
        <span className={styles.srOnly}>: {state.company}</span>
      </button>
      {open ? (
        /* Obična lista veza (disclosure), ne `role="menu"`: meni traži strelice i
           sme da sadrži samo stavke, a ovde su i ime firme i forma odjave. */
        <div id={menuId} className={styles.menu}>
          <p className={styles.who}>
            {state.name}
            <small>{state.company}</small>
          </p>
          {links.map((l) => {
          const NavLink = l.href === "/kupac/korpa" ? CustomerCartLink : Link;
          return (
            <NavLink key={l.href} href={l.href} onClick={() => setOpen(false)}>
              {l.label}
            </NavLink>
          ); })}
          <form action={customerSignOutAction}>
            <input type="hidden" name="returnTo" value={here(pathname)} />
            <button type="submit">Odjavite se</button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function CartIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4h2l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2" />
      <circle cx="10" cy="20" r="1.2" />
      <circle cx="17.5" cy="20" r="1.2" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </svg>
  );
}
