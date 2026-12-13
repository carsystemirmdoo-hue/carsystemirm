/**
 * Ikonica za dugmad „pauza / pokreni“ (2026-12-08). Zamenjuje tekstualne znake
 * „▶“ i „❚❚“: iOS je „▶“ crtao kao emoji, a visina znaka je zavisila od fonta.
 * Trougao je optički centriran — težište (ne okvir) mu je u sredini, pa okvir
 * stoji ~1 jedinicu desno, kao kod sistemskih plejera. Veličina prati font (1em).
 */
export function PlayPauseIcon({ playing }: { playing: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 12 12"
      width="1em"
      height="1em"
      fill="currentColor"
      style={{ display: "block" }}
    >
      {playing ? (
        <>
          <rect x="2.5" y="2" width="2.5" height="8" rx="0.4" />
          <rect x="7" y="2" width="2.5" height="8" rx="0.4" />
        </>
      ) : (
        <path d="M3.5 1.6 L10.5 6 L3.5 10.4 Z" />
      )}
    </svg>
  );
}
