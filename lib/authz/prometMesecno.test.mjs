import assert from "node:assert/strict";
import test from "node:test";
import { can, capabilityForPath, navGroupsFor, seesAllCustomers } from "./permissions.mjs";

const ROUTE = "/portal/analitika/po-mesecima";
const u = (role, permissions = []) => ({ role, permissions });
const count = (user) => navGroupsFor(user).flatMap((g) => g.items).filter((i) => i.href === ROUTE).length;

test("promet po mesecu: vlasnik i komercijalista da, kancelarija i magacioner ne", () => {
  assert.equal(capabilityForPath(ROUTE), "view:promet_mesecno");
  assert.equal(count(u("gazda")), 1);
  assert.equal(count(u("komercijalista")), 1);
  assert.equal(count(u("komercijalista", ["analitika"])), 1, "ne duplira se u grupi „Više“");
  for (const role of ["kancelarija", "magacioner"]) assert.equal(can(u(role), "view:promet_mesecno"), false, role);
});

test("komercijalista dobija Analitiku, ali vidi samo svoje kupce (odluka vlasnika 2026-12-31)", () => {
  assert.equal(seesAllCustomers(u("komercijalista")), false);
  assert.equal(can(u("komercijalista"), "view:analitika"), true);
  assert.equal(can(u("komercijalista"), "customers:view_all"), false);
});
