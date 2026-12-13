"use client";

import { useEffect } from "react";
import { replaceOklch } from "@/lib/ui/oklchFallback.mjs";

/**
 * Pretvara `oklch()` u inline `style` atributima u `rgb()` — samo u pregledaču
 * koji `oklch()` ne zna (Chrome/Edge 109 na Windows 7/8.1, Safari < 15.4).
 * Moderni pregledač izlazi odmah i ništa ne posmatra. Vidi lib/ui/oklchFallback.mjs.
 */
export function LegacyInlineColorFallback() {
  useEffect(() => {
    if (typeof CSS === "undefined" || CSS.supports("color", "oklch(0 0 0)")) return;

    const fix = (element: Element) => {
      const style = element.getAttribute("style");
      if (!style || !style.includes("oklch(")) return;
      const next = replaceOklch(style);
      if (next !== style) element.setAttribute("style", next);
    };

    document.querySelectorAll('[style*="oklch("]').forEach(fix);

    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes" && record.target instanceof Element) {
          fix(record.target);
          continue;
        }
        record.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          fix(node);
          node.querySelectorAll('[style*="oklch("]').forEach(fix);
        });
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style"],
    });
    return () => observer.disconnect();
  }, []);

  return null;
}
