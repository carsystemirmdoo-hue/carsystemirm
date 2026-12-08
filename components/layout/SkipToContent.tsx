"use client";

import type { MouseEvent } from "react";

/**
 * „Preskočite na sadržaj“ (2026-12-08): prvi Tab na strani. Zaglavlje ima 11+
 * mesta za fokus pre sadržaja, pa korisnik tastature bez ovoga prolazi kroz ceo
 * meni na svakoj strani. Strane nemaju zajednički `id` na `<main>` (52 fajla),
 * pa veza fokusira prvi `<main>` kroz JavaScript; bez JavaScripta `#sadrzaj`
 * ostaje bezopasno sidro.
 */
export function SkipToContent() {
  function focusMain(event: MouseEvent<HTMLAnchorElement>) {
    const main = document.querySelector<HTMLElement>("main");
    if (!main) return;
    event.preventDefault();
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: "start" });
  }

  return (
    <a href="#sadrzaj" className="cs-skip-link" onClick={focusMain}>
      Preskočite na sadržaj
    </a>
  );
}
