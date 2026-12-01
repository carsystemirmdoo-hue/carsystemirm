"use client";

export function PrintButton() {
  return (
    <button type="button" className="lm-btn lm-btn-primary" onClick={() => window.print()}>
      Odštampajte
    </button>
  );
}
