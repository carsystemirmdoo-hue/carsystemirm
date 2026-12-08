import assert from "node:assert/strict";
import test from "node:test";
import { normalizeArticleName } from "./articleName.mjs";
import { measureLabel } from "./nameMatch.mjs";

// Nazivi iz BizniSofta koje je vlasnik prijavio 2026-12-08 (šifra zalepljena za litražu).
const CASES = [
  ["BASLAC 2K UNIVERSAL LAK 40-405L", "BASLAC 2K UNIVERSAL LAK 40-40 5L", "5 L"],
  ["BASLAC 2K UNIVERSAL LAK 40-401L", "BASLAC 2K UNIVERSAL LAK 40-40 1L", "1 L"],
  ["BASLAC 2K HERTER NORMAL 50-200,5L", "BASLAC 2K HERTER NORMAL 50-20 0,5L", "500 ml"],
  ["BASLAC 2K HERTER NORMAL 50-201L", "BASLAC 2K HERTER NORMAL 50-20 1L", "1 L"],
  ["BASLAC 2K HERTER NORMAL 50-4200,5L", "BASLAC 2K HERTER NORMAL 50-420 0,5L", "500 ml"],
  ["BASLAC 2K UNIVERSAL LAK 40-4401L", "BASLAC 2K UNIVERSAL LAK 40-440 1L", "1 L"],
  ["BASLAC 35-M3511L BASECOAT", "BASLAC 35-M351 1L BASECOAT", "1 L"],
  ["BASLAC AKRILNI RAZREDJIVAC NORMAL 60-205L", "BASLAC AKRILNI RAZREDJIVAC NORMAL 60-20 5L", "5 L"],
  ["BASLAC AMBIENT CLEAR VOC 40-5102L", "BASLAC AMBIENT CLEAR VOC 40-510 2L", "2 L"],
  ["BASLAC ANTISILIKON 70-105L", "BASLAC ANTISILIKON 70-10 5L", "5 L"],
  ["BASLAC ANTISILIKON 70-101L", "BASLAC ANTISILIKON 70-10 1L", "1 L"],
  ["BASLAC BLEANDING REDUCER 65-100,5L", "BASLAC BLEANDING REDUCER 65-10 0,5L", "500 ml"],
  ["BASLAC HERTERBRZI VOC 50-4152,5L", "BASLAC HERTERBRZI VOC 50-415 2,5L", "2,5 L"],
  ["BASLAC HERTER CLEAR VOC BRZI50-4152,5L", "BASLAC HERTER CLEAR VOC BRZI50-415 2,5L", "2,5 L"],
  ["BASLAC AMBIENT HERTER 50-5100,5L", "BASLAC AMBIENT HERTER 50-510 0,5L", "500 ml"],
  ["BASLAC HERTER BRZI VOC 2K 50-4150,5L", "BASLAC HERTER BRZI VOC 2K 50-415 0,5L", "500 ml"],
];

test("zalepljena šifra i litraža se razdvajaju (svih 13 prijavljenih artikala)", () => {
  for (const [src, want, pack] of CASES) {
    assert.equal(normalizeArticleName(src), want, src);
    assert.equal(measureLabel(src), pack, `pakovanje: ${src}`);
    assert.equal(measureLabel(want), pack, `pakovanje posle ispravke: ${want}`);
  }
});

test("ispravan naziv ostaje isti; dupli razmaci se sabijaju", () => {
  assert.equal(normalizeArticleName("BASLAC 2K LAK 40-40 5L"), "BASLAC 2K LAK 40-40 5L");
  assert.equal(normalizeArticleName("BASLAC 2K UNIVERSAL LAK 40-440 5L"), "BASLAC 2K UNIVERSAL LAK 40-440 5L");
  assert.equal(normalizeArticleName("BASLAC ANTISILIKON 70-10  1L"), "BASLAC ANTISILIKON 70-10 1L");
  assert.equal(normalizeArticleName("BASLAC 2K HERTER NORMAL 50-420 2,5L"), "BASLAC 2K HERTER NORMAL 50-420 2,5L");
  assert.equal(normalizeArticleName("  CS P25C ŠMIRGLA 150MM P240 "), "CS P25C ŠMIRGLA 150MM P240");
});

test("bez lažnih podela", () => {
  // bez jedinice
  assert.equal(normalizeArticleName("BASLACUNIVERZALHS LAK 40-450"), "BASLACUNIVERZALHS LAK 40-450");
  // ostatak nije uobičajeno pakovanje (7 L, 05)
  assert.equal(normalizeArticleName("NESTO 40-4407L"), "NESTO 40-4407L");
  assert.equal(normalizeArticleName("NESTO 40-4405L".replace("5L", "05L")), "NESTO 40-44005L");
  // R-M šifre nijansi i obične zapremine
  assert.equal(normalizeArticleName("RM CB 58M0,125L"), "RM CB 58M0,125L");
  assert.equal(normalizeArticleName("NORBIN LAK N15-V20 VOC 4L"), "NORBIN LAK N15-V20 VOC 4L");
  assert.equal(normalizeArticleName("POSUDA PVC 1.4L"), "POSUDA PVC 1.4L");
  // telefon/datum sa crticom bez jedinice
  assert.equal(normalizeArticleName("CS 2K-500 KIT"), "CS 2K-500 KIT");
});
