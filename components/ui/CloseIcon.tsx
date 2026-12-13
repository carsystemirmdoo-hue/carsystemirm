/**
 * Ikonica „zatvorite / uklonite“ (2026-12-09). Zamenjuje tekstualne znake „×“ i „✕“:
 * njihov položaj i debljina zavise od fonta, pa nisu bili tačno centrirani u dugmetu.
 * Krst je geometrijski centriran u okviru 1em i zauzima oko polovine visine slova,
 * kao znak „×“ koji menja. Debljina linije prati boju teksta.
 */
export function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 12 12"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      style={{ display: "inline-block", verticalAlign: "-0.125em", flexShrink: 0 }}
    >
      <path d="M3.2 3.2 L8.8 8.8 M8.8 3.2 L3.2 8.8" />
    </svg>
  );
}
