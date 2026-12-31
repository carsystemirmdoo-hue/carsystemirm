import assert from "node:assert/strict";
import test from "node:test";
import { areaPath, CURVE_POINTS, linePath, sampleCurve } from "./curve.mjs";

test("kriva prolazi kroz krajeve i ne prelazi izvan vrednosti", () => {
  for (const v of [[0, 5, 0, 0, 9, 3], [2, 2, 2], [1, 8], [-4, 3, -1]]) {
    const s = sampleCurve(v);
    assert.equal(s.length, CURVE_POINTS);
    assert.ok(Math.abs(s[0] - v[0]) < 1e-9 && Math.abs(s.at(-1) - v.at(-1)) < 1e-9);
    assert.ok(Math.max(...s) <= Math.max(...v) + 1e-9 && Math.min(...s) >= Math.min(...v) - 1e-9);
  }
});

test("prazan i jednočlan niz daju ravnu liniju", () => {
  assert.ok(sampleCurve([]).every((y) => y === 0));
  assert.ok(sampleCurve([4]).every((y) => y === 4));
});

test("putanje", () => {
  assert.equal(linePath([0, 1]), "M0.0 1000.0L1000.0 0.0");
  assert.equal(areaPath([0, 1]), "M0.0 1000.0L1000.0 0.0L1000 1000.0L0 1000.0Z");
});
