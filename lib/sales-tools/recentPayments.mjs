/** Ključ fakture: kupac + broj fakture; bez broja datum + iznos; bez oba — nema ključa. */
export function lineKey(l) {
  const inv = String(l.invoiceNumber ?? "").replace(/\s+/g, "").toUpperCase();
  if (inv) return `${l.customerId}|f:${inv}`;
  if (l.issuedOn && l.amount !== null && l.amount !== undefined) return `${l.customerId}|d:${l.issuedOn}|${Number(l.amount).toFixed(2)}`;
  return null;
}
