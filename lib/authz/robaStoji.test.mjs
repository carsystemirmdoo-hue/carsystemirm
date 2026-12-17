import assert from "node:assert/strict";
import test from "node:test";
import { can, capabilityForPath, navGroupsFor, PACKAGE_KEYS } from "./permissions.mjs";

const hrefs = (user) => navGroupsFor(user).flatMap((g) => g.items.map((i) => i.href));

test("Roba koja stoji: samo vlasnik, i nijedan paket je ne otvara drugima", () => {
  assert.equal(capabilityForPath("/portal/roba-koja-stoji"), "view:roba_stoji");
  assert.ok(hrefs({ role: "gazda", permissions: [] }).includes("/portal/roba-koja-stoji"));
  for (const role of ["komercijalista", "kancelarija", "magacioner"]) {
    const user = { role, permissions: PACKAGE_KEYS };
    assert.equal(can(user, "view:roba_stoji"), false, role);
    assert.ok(!hrefs(user).includes("/portal/roba-koja-stoji"), role);
  }
});
