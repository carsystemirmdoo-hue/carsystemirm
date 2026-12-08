import assert from "node:assert/strict";
import test from "node:test";
import { oklchArgumentsToRgb, replaceOklch } from "./oklchFallback.mjs";

test("crna, bela i siva", () => {
  assert.equal(oklchArgumentsToRgb("0 0 0"), "rgb(0, 0, 0)");
  assert.equal(oklchArgumentsToRgb("1 0 0"), "rgb(255, 255, 255)");
  assert.equal(oklchArgumentsToRgb("100% 0 0"), "rgb(255, 255, 255)");
});

test("poznata boja odgovara referenci (±1)", () => {
  // oklch(0.628 0.2577 29.23) je čisto sRGB crveno.
  const [r, g, b] = oklchArgumentsToRgb("0.628 0.2577 29.23").match(/\d+/g).map(Number);
  assert.ok(Math.abs(r - 255) <= 1 && g <= 1 && b <= 1, `${r},${g},${b}`);
});

test("providnost", () => {
  assert.equal(oklchArgumentsToRgb("0 0 0 / 0.5"), "rgba(0, 0, 0, 0.5)");
  assert.equal(oklchArgumentsToRgb("0 0 0 / 40%"), "rgba(0, 0, 0, 0.4)");
});

test("var() i calc() se ne diraju", () => {
  assert.equal(oklchArgumentsToRgb("var(--l) 0.1 20"), null);
  const text = "background: oklch(var(--l) 0.1 20)";
  assert.equal(replaceOklch(text), text);
});

test("zamena u tekstu stila čuva ostale deklaracije", () => {
  const out = replaceOklch("--product-active-color: oklch(1 0 0); width: 10px");
  assert.equal(out, "--product-active-color: rgb(255, 255, 255); width: 10px");
  assert.equal(replaceOklch("color: red"), "color: red");
});
