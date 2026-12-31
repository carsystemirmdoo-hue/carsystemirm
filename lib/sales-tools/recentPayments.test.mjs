import test from "node:test";
import assert from "node:assert/strict";
import { lineKey } from "./recentPayments.mjs";

test("ključ: broj fakture bez razmaka i velikim slovima; bez broja datum+iznos; bez oba null", () => {
  assert.equal(lineKey({ customerId: "k", invoiceNumber: " 26-rn 1 " }), "k|f:26-RN1");
  assert.equal(lineKey({ customerId: "k", invoiceNumber: null, issuedOn: "2026-01-02", amount: 5 }), "k|d:2026-01-02|5.00");
  assert.equal(lineKey({ customerId: "k", invoiceNumber: null, issuedOn: null, amount: null }), null);
});
