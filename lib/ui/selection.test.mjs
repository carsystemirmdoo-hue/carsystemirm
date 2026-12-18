import assert from "node:assert/strict";
import test from "node:test";
import { onlyVisible } from "./selection.mjs";

test("izbor posle filtera: ostaje samo prikazano; bez promene isti skup", () => {
  const sel = new Set(["a", "b", "c"]);
  assert.deepEqual([...onlyVisible(sel, ["b", "c", "d"])], ["b", "c"]);
  assert.equal(onlyVisible(sel, ["a", "b", "c", "x"]), sel);
  const empty = new Set();
  assert.equal(onlyVisible(empty, []), empty);
  assert.equal(onlyVisible(sel, []).size, 0);
});
