import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, describe, test } from "node:test";
import {
  axonEmailHash, axonMode, axonPhoneHash, buildAxonPurchase, reportAxonPurchase, AXON_CAPI_TIMEOUT_MS,
} from "../lib/axon-capi.js";
import { withDevice } from "../api/checkout-session.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

const order = (extra = {}) => ({
  payId: "pay_abc123",
  orderName: "#7600",
  attrs: { _axwrt: "wrt-1", aleid: "le-1", client_user_agent: "Mozilla/5.0 Test", landing_site: "https://madespecial.store/products/x?aleid=le-1" },
  email: "Jane.Doe+ads@Gmail.com",
  phone: "+1 (415) 555-9317",
  country: "US",
  currency: "usd",
  totalCents: 15999,
  lines: [["111", 2, 9999]],
  names: ["Pro Drum"],
  discountCodes: ["BF40", "BUNDLE-UPSELL", ""],
  ip: "8.8.8.8",
  paidAt: "2026-12-01T10:00:00Z",
  ...extra,
});

describe("AppLovin server purchase", { concurrency: false }, () => {
  const realFetch = globalThis.fetch;
  const realLog = console.log;
  const logs = [];
  afterEach(() => { globalThis.fetch = realFetch; console.log = realLog; logs.length = 0; });
  const spyLog = () => { console.log = (...a) => logs.push(a.map(String).join(" ")); };
  const on = { AXON_CAPI: "on", AXON_CAPI_KEY: "capi-secret-key", AXON_EVENT_KEY: "event-key-1" };

  test("mode: off by default; on and test switch it", () => {
    assert.equal(axonMode({}), "off");
    assert.equal(axonMode({ AXON_CAPI: "off" }), "off");
    assert.equal(axonMode({ AXON_CAPI: "true" }), "on");
    assert.equal(axonMode({ AXON_CAPI: "ON" }), "on");
    assert.equal(axonMode({ AXON_CAPI: "test" }), "test");
  });

  test("hashing follows AppLovin's documented examples", () => {
    assert.equal(axonEmailHash("J..A.NE+work.more+extra@GMAIL.COM"), "988b074286b20c503e3015c2076533f3bf4ce5ca6f8a507ab52c2e0f98d620b7");
    assert.equal(axonEmailHash(" Jane.Doe+x@Example.com "), sha("jane.doe+x@example.com"));
    assert.equal(axonEmailHash("nope"), "");
    assert.equal(axonPhoneHash("+1 (415) 555-9317", "US"), sha("14155559317"));
    assert.equal(axonPhoneHash("07911 123456", "GB"), sha("447911123456"));
    assert.equal(axonPhoneHash("", "US"), "");
  });

  test("builds the documented request for an AppLovin click", () => {
    const b = buildAxonPurchase(order(), on);
    assert.equal(b.url, "https://b.applovin.com/v1/event?pixel_id=event-key-1");
    assert.equal(b.headers.Authorization, "capi-secret-key");
    const [ev] = b.body.events;
    assert.equal(ev.name, "purchase");
    assert.equal(ev.dedupe_id, "whop-pay_abc123"); // same id as the thank-you page pixel
    assert.equal(ev.event_time, Date.parse("2026-12-01T10:00:00Z"));
    assert.deepEqual(ev.user_data, {
      esi: "web", client_ip_address: "8.8.8.8", client_user_agent: "Mozilla/5.0 Test",
      email: sha("janedoe@gmail.com"), phone: sha("14155559317"), aleid: "le-1", axwrt: "wrt-1",
    });
    assert.deepEqual(ev.data, {
      currency: "USD", value: 159.99, transaction_id: "#7600", shipping: 0, tax: 0,
      items: [{ item_id: "111", item_variant_id: "111", quantity: 2, price: 80, item_name: "Pro Drum" }],
      discount_applications: [{ code: "BF40", title: "BF40" }],
    });
    // AXON_REQUIRE_CLICK=off (the undo) sends an order with no AppLovin click too.
    const plain = buildAxonPurchase(order({ attrs: { utm_source: "facebook" } }), { ...on, AXON_REQUIRE_CLICK: "off" });
    assert.ok(plain.url);
    assert.equal(plain.body.events[0].user_data.aleid, undefined);
  });

  test("cookie names from the store (_axeid, _axart) are used", () => {
    const b = buildAxonPurchase(order({ attrs: { _axeid: "le-cookie", _axart: "art-1", utm_source: "applovin" } }), on);
    assert.equal(b.body.events[0].user_data.aleid, "le-cookie");
    assert.equal(b.body.events[0].user_data.alart, "art-1");
  });

  test("skips: off, test mode without a test order, no key, no payment id, bad money, nobody to match", () => {
    assert.equal(buildAxonPurchase(order(), {}).skipped, "disabled");
    assert.equal(buildAxonPurchase(order(), { ...on, AXON_CAPI: "test" }).skipped, "not_test");
    assert.ok(buildAxonPurchase(order(), { ...on, AXON_CAPI: "test", AXON_PURCHASE_TEST_PAYMENTS: "pay_x, pay_abc123" }).url);
    assert.ok(buildAxonPurchase(order({ attrs: { landing_site: "https://madespecial.store/?axon_test=1" } }), { ...on, AXON_CAPI: "test" }).url);
    assert.equal(buildAxonPurchase(order(), { AXON_CAPI: "on" }).skipped, "no_key");
    assert.equal(buildAxonPurchase(order(), { AXON_CAPI: "on", APPLOVIN_CAPI_KEY: "old-name-key" }).headers.Authorization, "old-name-key");
    assert.equal(buildAxonPurchase(order({ payId: "" }), on).skipped, "no_payment_id");
    assert.equal(buildAxonPurchase(order({ currency: "" }), on).skipped, "bad_money");
    assert.equal(buildAxonPurchase(order({ totalCents: 0 }), on).skipped, "below_min");
    assert.equal(buildAxonPurchase(order({ email: "", phone: "", attrs: { utm_source: "applovin" } }), on).skipped, "no_identifier");
  });

  test("on: orders under $5 net are not sent ($1 tests, reconcile re-creating deleted test payments)", () => {
    assert.equal(buildAxonPurchase(order({ totalCents: 100 }), on).skipped, "below_min");
    assert.equal(buildAxonPurchase(order({ totalCents: 499 }), on).skipped, "below_min");
    assert.ok(buildAxonPurchase(order({ totalCents: 500 }), on).url);
    assert.ok(buildAxonPurchase(order({ totalCents: 4999 }), on).url);
    // USD shop amount wins over the order currency: £3.50 = $4.40 is skipped, £4.50 = $5.66 is sent
    assert.equal(buildAxonPurchase(order({ currency: "GBP", totalCents: 350, shopCurrency: "USD", shopTotalCents: 440 }), on).skipped, "below_min");
    assert.ok(buildAxonPurchase(order({ currency: "GBP", totalCents: 450, shopCurrency: "USD", shopTotalCents: 566 }), on).url);
    // no USD amount: the order's own currency
    assert.equal(buildAxonPurchase(order({ currency: "EUR", totalCents: 100, shopCurrency: "EUR", shopTotalCents: 100 }), on).skipped, "below_min");
    // AXON_MIN_VALUE overrides; 0 sends everything; junk falls back to 5
    assert.ok(buildAxonPurchase(order({ totalCents: 100 }), { ...on, AXON_MIN_VALUE: "0" }).url);
    assert.equal(buildAxonPurchase(order({ totalCents: 900 }), { ...on, AXON_MIN_VALUE: "10" }).skipped, "below_min");
    assert.equal(buildAxonPurchase(order({ totalCents: 100 }), { ...on, AXON_MIN_VALUE: "abc" }).skipped, "below_min");
  });

  test("on: test-marked orders are not sent; test mode still sends only them", () => {
    const marked = order({ attrs: { ...order().attrs, landing_site: "https://madespecial.store/?axon_test=1" } });
    assert.equal(buildAxonPurchase(marked, on).skipped, "test_order");
    assert.equal(buildAxonPurchase(order(), { ...on, AXON_PURCHASE_TEST_PAYMENTS: "pay_abc123" }).skipped, "test_order");
    assert.ok(buildAxonPurchase(marked, { ...on, AXON_CAPI: "test" }).url);
    assert.ok(buildAxonPurchase(order({ totalCents: 100 }), { ...on, AXON_CAPI: "test", AXON_PURCHASE_TEST_PAYMENTS: "pay_abc123" }).url);
  });

  test("one id per order: dedupe_id is whop-<payment id>, the thank-you purchase's id", () => {
    const ev = buildAxonPurchase(order(), on).body.events[0];
    assert.equal(ev.dedupe_id, "whop-pay_abc123");
    assert.equal(ev.data.transaction_id, "#7600");
  });

  test("a skipped order is logged with its reason and makes no request", async () => {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("{}", { status: 200 }); };
    spyLog();
    const r = await reportAxonPurchase(order({ totalCents: 100 }), on);
    assert.equal(r.skipped, "below_min");
    assert.equal(calls, 0);
    assert.deepEqual(logs, ["axon_capi event_id=whop-pay_abc123 status=- error=below_min"]);
  });

  test("on: only orders from an AppLovin ad click are sent", () => {
    const sent = (attrs, env = on) => buildAxonPurchase(order({ attrs }), env);
    // a click: aleid / alart / axwrt from the ad URL, or an AppLovin source
    assert.ok(sent({ aleid: "le-1" }).url);
    assert.ok(sent({ axwrt: "wrt-1" }).url);
    assert.ok(sent({ landing_site: "https://madespecial.store/products/x?aleid=le-1" }).url);
    assert.ok(sent({ utm_source: "applovin" }).url);
    assert.ok(sent({ tw_source: "axon" }).url);
    assert.ok(sent({ landing_site: "/products/x?utm_source=AppLovin&utm_medium=cpc" }).url);
    // not a click: Google (#7705), Meta, the Axon cookie alone (#7710), nothing at all
    assert.equal(sent({ ref_id: "Cj0KCQiA-gclid", gclid: "Cj0KCQiA-gclid", _axeid: "cookie" }).skipped, "no_click");
    assert.equal(sent({ fbclid: "fb-1", utm_source: "facebook" }).skipped, "no_click");
    assert.equal(sent({ _axeid: "cookie", _axwrt: "cookie", _axart: "cookie" }).skipped, "no_click");
    assert.equal(sent({}).skipped, "no_click");
    assert.equal(sent({ aleid: "undefined" }).skipped, "no_click");
    // the undo, and test mode is unchanged
    assert.ok(sent({ _axeid: "cookie" }, { ...on, AXON_REQUIRE_CLICK: "off" }).url);
    assert.ok(buildAxonPurchase(order({ attrs: { _axeid: "c" } }), { ...on, AXON_CAPI: "test", AXON_PURCHASE_TEST_PAYMENTS: "pay_abc123" }).url);
  });

  test("private IPs are not sent", () => {
    const b = buildAxonPurchase(order({ ip: "10.1.2.3", attrs: { utm_source: "applovin" } }), on);
    assert.equal(b.body.events[0].user_data.client_ip_address, undefined);
  });

  test("off sends nothing and logs nothing", async () => {
    spyLog();
    let called = false;
    globalThis.fetch = async () => { called = true; return { ok: true, status: 200, text: async () => "" }; };
    const r = await reportAxonPurchase(order(), {});
    assert.equal(r.skipped, "disabled");
    assert.equal(called, false);
    assert.deepEqual(logs, []);
  });

  test("posts once and logs the result", async () => {
    spyLog();
    const calls = [];
    globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, text: async () => "" }; };
    const r = await reportAxonPurchase(order(), on);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.method, "POST");
    assert.equal(JSON.parse(calls[0].opts.body).events[0].dedupe_id, "whop-pay_abc123");
    assert.equal(r.status, 200);
    assert.deepEqual(logs, ["axon_capi event_id=whop-pay_abc123 status=200 error=-"]);
  });

  test("an HTTP error is logged without the key and never throws", async () => {
    spyLog();
    globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => "bad key capi-secret-key" });
    const r = await reportAxonPurchase(order(), on);
    assert.equal(r.status, 400);
    assert.match(logs[0], /status=400 error=bad key \[redacted\]/);
    assert.doesNotMatch(logs.join(" "), /capi-secret-key/);
  });

  test("a network failure or hang never throws and stops after the timeout", async () => {
    spyLog();
    globalThis.fetch = async () => { throw new Error("socket hang up"); };
    assert.equal((await reportAxonPurchase(order(), on)).error, "request_failed");
    globalThis.fetch = (url, opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const t0 = Date.now();
    assert.equal((await reportAxonPurchase(order(), on)).error, "timeout");
    assert.ok(Date.now() - t0 < AXON_CAPI_TIMEOUT_MS + 1000);
  });

  test("checkout start records the shopper's browser and public IP, within the size limit", () => {
    const req = { headers: { "user-agent": "Mozilla/5.0 Phone", "x-forwarded-for": "8.8.4.4, 10.0.0.1" } };
    assert.deepEqual(withDevice({ a: "1" }, req), { a: "1", client_ip_address: "8.8.4.4", client_user_agent: "Mozilla/5.0 Phone" });
    assert.deepEqual(withDevice({}, { headers: { "x-forwarded-for": "192.168.1.5" } }), {});
    const full = { big: "x".repeat(1790) };
    assert.deepEqual(withDevice(full, req), full); // never pushes other tracking out
  });
});
