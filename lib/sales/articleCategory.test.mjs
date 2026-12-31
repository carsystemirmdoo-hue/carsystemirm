import assert from "node:assert/strict";
import test from "node:test";
import { categoryFromName, classifyArticles, parseSelection, selectedArticleIds, serializeSelection, toggleSelection } from "./articleCategory.mjs";

test("ključne reči u nazivu daju grupu", () => {
  assert.equal(categoryFromName("CF ŠMIRGLA P120 150MM 15 RUPA"), "abrazivi");
  assert.equal(categoryFromName("CS GIT SOFT 1,8KG"), "kitovi");
  assert.equal(categoryFromName("NASTROFLEX TRAKA 19MM"), "maskiranje");
  assert.equal(categoryFromName("CS POLIR PASTA 1KG"), "poliranje");
  assert.equal(categoryFromName("COS.SPREJ CRNI MAT 400ML"), "sprejevi");
  assert.equal(categoryFromName("RM LAK 2K CLEAR 1L"), "boje");
  assert.equal(categoryFromName("CS RUKAVICE NITRIL L"), "zastita");
  assert.equal(categoryFromName("CS POSUDA ZA MEŠANJE 0,5L"), "pribor");
  assert.equal(categoryFromName("BMA ROLNA 115 P 320"), "abrazivi");
  assert.equal(categoryFromName("CMM 2/3/4 UPDATE 2025 68/41/27"), "boje");
  assert.equal(categoryFromName("FA-520L FILTERI PODNI"), "radionica");
  assert.equal(categoryFromName("CS TRAKA 50 CM"), "maskiranje", "CM kao mera nije ton-karta");
  assert.equal(categoryFromName("NEŠTO NEPOZNATO"), null);
});

test("katalog ima prednost, pa naziv, pa serija i brend; ostatak je nerazvrstan", () => {
  const classes = classifyArticles([
    { id: "1", name: "CS PROFLEX 1L", catalogCategory: "kitovi" },
    { id: "2", name: "CS PROFLEX 3L" },
    { id: "3", name: "CS ŠMIRGLA P240" },
    { id: "4", name: "CS BLANKO X" },
    { id: "5", name: "BLANKO PROIZVOD" },
    { id: "6", name: "CF DISK P80", catalogCategory: "nepostojeca" },
  ]);
  assert.deepEqual(classes.get("1"), { group: "kitovi", sub: "Carsystem" });
  assert.equal(classes.get("2").group, "kitovi", "ista serija CS PROFLEX");
  assert.equal(classes.get("3").group, "abrazivi");
  assert.equal(classes.get("4").group, "kitovi", "brend Carsystem — najčešća grupa (kitovi 2 : abrazivi 1)");
  assert.deepEqual(classes.get("5"), { group: "nerazvrstano", sub: "Ostalo" });
  assert.equal(classes.get("6").group, "abrazivi", "nepoznata kategorija iz kataloga se ne veruje");
});

test("izbor iz adrese: grupe, podgrupe i artikli", () => {
  const id = "0b8c6c3e-0000-4000-8000-000000000001";
  const sel = parseSelection(`g:kitovi,s:abrazivi|C.A.R.FIT,a:${id},g:nepostojeca,x:y,`);
  assert.deepEqual(sel, { groups: ["kitovi"], subs: ["abrazivi|C.A.R.FIT"], articles: [id] });
  assert.equal(serializeSelection(sel), `g:kitovi,s:abrazivi|C.A.R.FIT,a:${id}`);
  assert.deepEqual(toggleSelection(sel, "groups", "kitovi").groups, []);
  const classes = new Map([["k1", { group: "kitovi", sub: "Carsystem" }], ["c1", { group: "abrazivi", sub: "C.A.R.FIT" }], ["c2", { group: "abrazivi", sub: "sia" }]]);
  assert.deepEqual(selectedArticleIds(sel, classes).sort(), [id, "c1", "k1"].sort());
});
