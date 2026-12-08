import assert from "node:assert/strict";
import test from "node:test";
import {
  BexError,
  buildShipment,
  categoryForWeight,
  createBexClient,
  DEFAULT_INTEGRATIONS_URL,
  DEFAULT_SHIP_URL,
  parsePostShipmentsResponse,
  parseShipmentHistory,
  publicBexStatus,
  readBexConfig,
  splitHouseNumber,
  splitStreet,
  statusView,
} from "./client.mjs";

const TOKEN = "lazni-token-samo-za-test";
const READY_ENV = { FEATURE_BEX: "1", BEX_API_KEY: TOKEN, BEX_CLIENT_ID: "12345" };

/** Polja zadatka (Task Struct) koja BEX traži u svakom zahtevu. */
const TASK_FIELDS = [
  "type", "nameType", "name1", "name2", "taxId", "adressType", "municipalities", "place", "street",
  "houseNumber", "apartment", "contactPerson", "phone", "date", "timeFrom", "timeTo",
  "preNotification", "comment", "parcelShop",
];
/** Polja pošiljke (ShipmentList Struct). */
const SHIPMENT_FIELDS = [
  "shipmentId", "serviceSpeed", "shipmentType", "shipmentCategory", "shipmentWeight", "totalPackages",
  "invoiceAmount", "shipmentContents", "commentPublic", "commentPrivate", "personalDelivery",
  "returnSignedInvoices", "returnSignedConfirmation", "returnPackage", "payType", "insuranceAmount",
  "payToSender", "payToSenderViaAccount", "sendersAccountNumber", "bankTransferComment", "tasks", "reports",
];

const company = () => ({
  kind: /** @type {const} */ ("company"),
  name: "Auto lak Novi Sad d.o.o.",
  taxId: "100000001",
  place: "NOVI SAD",
  street: "Kisačka",
  houseNumber: "10a",
  contactPerson: "Pera",
  phone: "0641234567",
});

/* ---------------------------------------------------------------- podešavanje */

test("podešavanje: bez FEATURE_BEX=1 je isključeno i klijent se ne pravi", () => {
  const c = readBexConfig({ BEX_API_KEY: TOKEN, BEX_CLIENT_ID: "1" });
  assert.equal(c.state, "off");
  assert.throws(() => createBexClient({ config: c }), (/** @type {any} */ e) => e instanceof BexError && e.code === "disabled");
  assert.equal(readBexConfig({ ...READY_ENV, FEATURE_BEX: "true" }).state, "off");
});

test("podešavanje: uključeno bez ključa je nepotpuno i kaže šta fali, bez vrednosti", () => {
  const c = readBexConfig({ FEATURE_BEX: "1", BEX_CLIENT_ID: "1" });
  assert.equal(c.state, "incomplete");
  assert.deepEqual(c.missing, ["BEX_API_KEY"]);
  assert.throws(() => createBexClient({ config: c }), (/** @type {any} */ e) => e.code === "not_configured");
});

test("podešavanje: podrazumevane adrese iz dokumentacije i odbijanje http adrese", () => {
  const c = readBexConfig(READY_ENV);
  assert.equal(c.state, "ready");
  assert.equal(c.shipUrl, DEFAULT_SHIP_URL);
  assert.equal(c.integrationsUrl, DEFAULT_INTEGRATIONS_URL);
  const bad = readBexConfig({ ...READY_ENV, BEX_BASE_URL: "http://api.bex.rs/ship" });
  assert.equal(bad.state, "incomplete");
  assert.match(bad.missing.join(), /BEX_BASE_URL/);
});

test("podešavanje: javno stanje ne sadrži token", () => {
  const s = publicBexStatus(readBexConfig(READY_ENV));
  assert.ok(!JSON.stringify(s).includes(TOKEN));
});

/* ---------------------------------------------------------------- najava */

test("najava: sva polja strukture su prisutna, pošiljalac je KlijentId, plaćanje po ugovoru", () => {
  const s = buildShipment({ recipient: company(), packages: 2, weightKg: 7.5, privateNote: "POR-1042" }, { clientId: "12345" });
  assert.deepEqual(Object.keys(s).sort(), [...SHIPMENT_FIELDS].sort());
  for (const t of s.tasks) assert.deepEqual(Object.keys(t).sort(), [...TASK_FIELDS].sort());
  const [from, to] = s.tasks;
  assert.equal(from.type, 1);
  assert.equal(from.nameType, 3);
  assert.equal(from.name1, "12345");
  assert.equal(to.type, 2);
  assert.equal(to.nameType, 2);
  assert.equal(to.taxId, "100000001");
  assert.equal(to.name2, "");
  assert.equal(to.adressType, 1);
  assert.equal(to.houseNumber, 10);
  assert.equal(to.apartment, "a");
  assert.equal(s.shipmentId, 0);
  assert.equal(s.shipmentCategory, 5); // 7,5 kg → do 10 kg
  assert.equal(s.shipmentWeight, 0);
  assert.equal(s.totalPackages, 2);
  assert.equal(s.payType, 6);
  assert.equal(s.shipmentContents, 12);
  assert.equal(s.commentPrivate, "POR-1042");
  assert.equal(s.payToSenderViaAccount, false);
  assert.equal(s.sendersAccountNumber, "");
});

test("najava: fizičko lice nosi prezime u name1 i ime u name2, bez PIB-a", () => {
  const s = buildShipment(
    { recipient: { kind: "person", name: "Petrović", firstName: "Marko", place: "INĐIJA", street: "Vojvode Putnika", houseNumber: "bb", phone: "0601111111" }, packages: 1, weightKg: 0.3 },
    { clientId: "1" },
  );
  const to = s.tasks[1];
  assert.equal(to.nameType, 1);
  assert.equal(to.name1, "Petrović");
  assert.equal(to.name2, "Marko");
  assert.equal(to.taxId, "");
  assert.equal(to.houseNumber, 0);
  assert.equal(s.shipmentCategory, 1);
});

test("najava: id mesta i ulice iz BEX adresara menjaju tip adrese", () => {
  const r = { ...company(), placeId: 4240, streetId: 62220 };
  assert.equal(buildShipment({ recipient: r, packages: 1, weightKg: 1 }, { clientId: "1" }).tasks[1].adressType, 3);
  const onlyPlace = { ...company(), placeId: 4240 };
  const t = buildShipment({ recipient: onlyPlace, packages: 1, weightKg: 1 }, { clientId: "1" }).tasks[1];
  assert.equal(t.adressType, 2);
  assert.equal(t.place, "4240");
  assert.equal(t.street, "Kisačka");
});

test("najava: otkup traži račun, najviše 100.000 RSD, poziv na broj samo cifre", () => {
  const base = { recipient: company(), packages: 1, weightKg: 1 };
  assert.throws(() => buildShipment({ ...base, codAmount: 5000 }, { clientId: "1" }), /tekući račun/);
  assert.throws(() => buildShipment({ ...base, codAmount: 100_001, codAccount: "160-1-1" }, { clientId: "1" }), /najviše/);
  assert.throws(() => buildShipment({ ...base, codAmount: 10, codAccount: "160-1-1", codReference: "97-12" }, { clientId: "1" }), /poziv na broj/);
  const ok = buildShipment({ ...base, codAmount: 5000, codAccount: "160-0000000000-00", codReference: "1042" }, { clientId: "1" });
  assert.equal(ok.payToSender, 5000);
  assert.equal(ok.payToSenderViaAccount, true);
  assert.equal(ok.bankTransferComment, "1042");
});

test("najava: neispravni podaci se odbijaju pre slanja, sa svim razlozima odjednom", () => {
  assert.throws(
    () => buildShipment({ recipient: { ...company(), taxId: "123", phone: "" }, packages: 0, weightKg: 1 }, { clientId: "" }),
    (/** @type {any} */ e) => e instanceof BexError && e.code === "invalid_shipment" && /KlijentId/.test(e.message) && /1–99/.test(e.message) && /PIB/.test(e.message) && /telefon/.test(e.message),
  );
  assert.throws(() => buildShipment({ recipient: company(), packages: 1 }, { clientId: "1" }), /težina ili kategorija/);
  assert.throws(() => buildShipment({ recipient: company(), packages: 1, category: 77 }, { clientId: "1" }), /kategorija 77/);
});

test("najava: preko 50 kg je kategorija 31 sa težinom", () => {
  const s = buildShipment({ recipient: company(), packages: 3, weightKg: 62.4 }, { clientId: "1" });
  assert.equal(s.shipmentCategory, 31);
  assert.equal(s.shipmentWeight, 63);
});

test("kategorije po težini: granice su uključive", () => {
  assert.deepEqual([0.5, 0.51, 2, 5, 30, 50, 50.1].map(categoryForWeight), [1, 2, 3, 4, 8, 9, 31]);
  assert.throws(() => categoryForWeight(0), /veća od nule/);
});

test("kućni broj: broj, slovo, kosa crta, bb", () => {
  assert.deepEqual(splitHouseNumber("3"), { houseNumber: 3, apartment: "" });
  assert.deepEqual(splitHouseNumber("12/4"), { houseNumber: 12, apartment: "4" });
  assert.deepEqual(splitHouseNumber("bb"), { houseNumber: 0, apartment: "" });
  assert.deepEqual(splitHouseNumber(146), { houseNumber: 146, apartment: "" });
});

test("ulica i broj iz BEX adresara", () => {
  assert.deepEqual(splitStreet("KRALJA PETRA PRVOG (1.) 87A"), { street: "KRALJA PETRA PRVOG (1.)", houseNumber: "87A" });
  assert.deepEqual(splitStreet("IVE KURJAČKOG 24/24"), { street: "IVE KURJAČKOG", houseNumber: "24/24" });
  assert.deepEqual(splitStreet("KRUŠAR BB"), { street: "KRUŠAR", houseNumber: "bb" });
  assert.deepEqual(splitStreet("JNA 95"), { street: "JNA", houseNumber: "95" });
  assert.deepEqual(splitStreet("ELEMIRSKI PUT"), { street: "ELEMIRSKI PUT", houseNumber: "" });
});

test("najava: firma bez PIB-a ide bez PIB-a, pogrešan PIB se odbija", () => {
  const s = buildShipment({ recipient: { ...company(), taxId: "" }, packages: 1, weightKg: 1 }, { clientId: "1" });
  assert.equal(s.tasks[1].taxId, "");
  assert.equal(s.tasks[1].nameType, 2);
  assert.throws(() => buildShipment({ recipient: { ...company(), taxId: "12345" }, packages: 1, weightKg: 1 }, { clientId: "1" }), /PIB/);
});

/* ---------------------------------------------------------------- odgovori iz dokumentacije */

test("odgovor najave: primer iz dokumentacije", () => {
  const r = parsePostShipmentsResponse({ shipmentsResultList: [{ state: true, shipmentId: 255658625, err: "" }], reqstate: true, reqerr: "" });
  assert.deepEqual(r, [{ ok: true, shipmentId: 255658625, error: null }]);
});

test("odgovor najave: pojedinačna greška ostaje u listi, greška zahteva baca", () => {
  const r = parsePostShipmentsResponse({ shipmentsResultList: [{ state: false, shipmentId: 0, err: "Nepostojeće mesto" }], reqstate: true, reqerr: "" });
  assert.deepEqual(r, [{ ok: false, shipmentId: null, error: "Nepostojeće mesto" }]);
  assert.throws(() => parsePostShipmentsResponse({ reqstate: false, reqerr: "Neispravan token" }), (/** @type {any} */ e) => e.code === "rejected" && /Neispravan token/.test(e.message));
  assert.throws(() => parsePostShipmentsResponse("x"), (/** @type {any} */ e) => e.code === "bad_response");
});

test("istorija: primer iz dokumentacije, poslednji događaj je trenutno stanje", () => {
  const h = parseShipmentHistory({
    eventPrediction: "Pošiljka je preuzeta, dostavu možete očekivati narednog radnog dana do 16h.",
    listShipmentHistory: [
      { shipmentId: 255658625, statusCode: 11, scanCode: 0, reasonCode: 0, statusName: "Preuzeto", statusDate: "2025-08-07", statusLocation: "Šabac", timeStamp: "2025-08-07T12:41:59", timeZone: "GMT+2" },
      { shipmentId: 255658625, statusCode: 1, scanCode: 0, reasonCode: 0, statusName: "Evidentirano", statusDate: "2025-08-07", statusLocation: "Šabac", timeStamp: "2025-08-07T11:54:50", timeZone: "GMT+2" },
    ],
  });
  assert.equal(h.events.length, 2);
  assert.equal(h.events[0].phase, "registered");
  assert.equal(h.current?.phase, "picked_up");
  assert.equal(h.current?.location, "Šabac");
  assert.match(h.prediction, /narednog radnog dana/);
});

test("statusi: poznati kodovi i nepoznat kod ostaje vidljiv", () => {
  assert.equal(statusView(21).phase, "delivered");
  assert.equal(statusView(30).phase, "returned");
  assert.deepEqual(statusView(99, "Na pretovaru"), { phase: "other", label: "Na pretovaru" });
});

/* ---------------------------------------------------------------- HTTP */

/** Lažni fetch: beleži pozive, vraća unapred zadat odgovor. */
function fakeFetch(/** @type {(url: string, init: any) => { status?: number, json?: unknown, raw?: string } | Error} */ reply) {
  /** @type {{ url: string, init: any }[]} */
  const calls = [];
  const impl = async (/** @type {any} */ url, /** @type {any} */ init) => {
    calls.push({ url: String(url), init });
    const r = reply(String(url), init);
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    const body = r.raw ?? JSON.stringify(r.json);
    return new Response(body, { status, headers: { "Content-Type": "application/json" } });
  };
  return { impl: /** @type {typeof fetch} */ (/** @type {unknown} */ (impl)), calls };
}

const client = (/** @type {ReturnType<typeof fakeFetch>} */ f) => createBexClient({ config: readBexConfig(READY_ENV), fetchImpl: f.impl });

test("http: najava ide na ship adresu sa tokenom u zaglavlju i listom pošiljaka", async () => {
  const f = fakeFetch(() => ({ json: { shipmentsResultList: [{ state: true, shipmentId: 7, err: "" }], reqstate: true, reqerr: "" } }));
  const r = await client(f).postShipments([{ recipient: company(), packages: 1, weightKg: 2 }]);
  assert.deepEqual(r, [{ ok: true, shipmentId: 7, error: null }]);
  const { url, init } = f.calls[0];
  assert.equal(url, "https://api.bex.rs:62503/ship/api/Ship/postShipments");
  assert.equal(init.method, "POST");
  assert.equal(init.headers["X-AUTH-TOKEN"], TOKEN);
  assert.equal(init.headers["Content-Type"], "application/json");
  const sent = JSON.parse(init.body);
  assert.equal(sent.shipmentslist.length, 1);
  assert.equal(sent.shipmentslist[0].tasks[0].name1, "12345");
});

test("http: otkazivanje šalje shipmentid/mtype/lang", async () => {
  const f = fakeFetch(() => ({ json: { state: true, shipmentId: 9, err: "" } }));
  assert.deepEqual(await client(f).deleteShipment(9), { shipmentId: 9 });
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { shipmentid: 9, mtype: 1, lang: 1 });
  const g = fakeFetch(() => ({ json: { state: false, shipmentId: 9, err: "Pošiljka je preuzeta" } }));
  await assert.rejects(client(g).deleteShipment(9), /Pošiljka je preuzeta/);
});

test("http: adresnica se vraća kao PDF, ne-PDF se odbija", async () => {
  const pdf = Buffer.from("%PDF-1.7\nlazni sadrzaj").toString("base64");
  const f = fakeFetch(() => ({ json: { state: true, shipmentId: 5, parcelLabel: pdf, err: null } }));
  const out = await client(f).label({ shipmentId: 5 });
  assert.equal(out.subarray(0, 5).toString(), "%PDF-");
  const u = new URL(f.calls[0].url);
  assert.equal(u.origin + u.pathname, "https://integrations.bexexpress.rs/api/Shipments/getLabelWithProperties");
  assert.deepEqual(Object.fromEntries(u.searchParams), { pageSize: "6", pagePosition: "0", shipmentId: "5", parcelNo: "0" });
  const g = fakeFetch(() => ({ json: { state: true, shipmentId: 5, parcelLabel: Buffer.from("<html>").toString("base64") } }));
  await assert.rejects(client(g).label({ shipmentId: 5 }), (/** @type {any} */ e) => e.code === "bad_response");
});

test("http: praćenje i adresar idu na integrations adresu", async () => {
  const f = fakeFetch((url) =>
    url.includes("shipmentHistory")
      ? { json: { eventPrediction: "", listShipmentHistory: [{ statusCode: 21, statusName: "Dostavljeno", timeStamp: "2025-08-08T10:00:00" }] } }
      : { json: [{ id: 1, name: "BZENICE", zip: "37238", municipalityId: 23 }] },
  );
  const c = client(f);
  assert.equal((await c.shipmentHistory(255658625)).current?.phase, "delivered");
  assert.equal((await c.settlements(23)).length, 1);
  assert.match(f.calls[0].url, /\/api\/Shipments\/shipmentHistory\?trackingValue=255658625$/);
  assert.match(f.calls[1].url, /\/api\/Addresses\/Settlements\?municipalityId=23$/);
});

test("http: greške imaju stabilan kod i nikad ne sadrže token", async () => {
  const cases = [
    [fakeFetch(() => ({ status: 401, json: {} })), "unauthorized"],
    [fakeFetch(() => ({ status: 500, raw: `greska ${TOKEN}` })), "http"],
    [fakeFetch(() => ({ raw: "<html>" })), "bad_response"],
    [fakeFetch(() => new TypeError("fetch failed")), "network"],
    [fakeFetch(() => Object.assign(new Error("t"), { name: "TimeoutError" })), "timeout"],
  ];
  for (const [f, code] of /** @type {[ReturnType<typeof fakeFetch>, string][]} */ (cases)) {
    await assert.rejects(client(f).municipalities(), (/** @type {any} */ e) => {
      assert.ok(e instanceof BexError);
      assert.equal(e.code, code);
      assert.ok(!e.message.includes(TOKEN));
      assert.ok(!JSON.stringify(e).includes(TOKEN));
      return true;
    });
  }
});

test("http: neispravan id se odbija bez poziva", async () => {
  const f = fakeFetch(() => ({ json: {} }));
  await assert.rejects(client(f).shipmentHistory(0), (/** @type {any} */ e) => e.code === "invalid_id");
  await assert.rejects(client(f).streets(-1), (/** @type {any} */ e) => e.code === "invalid_id");
  assert.equal(f.calls.length, 0);
});
