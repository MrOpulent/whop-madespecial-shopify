// Native PayPal: the quote gives the total with sales tax, and the charge uses that same quote. Whop is a fake (global fetch).
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
process.env.WHOP_API_KEY = "test_key"; process.env.WHOP_COMPANY_ID = "biz_test"; process.env.WHOP_PRODUCT_ID = "prod_test"; process.env.SESSION_SECRET = "s";
const { createSession } = await import("../lib/session.js");
const { default: quote } = await import("../api/quote.js");
const { default: pay } = await import("../api/pay.js");

let calls, reply;
const money = (a, c = "usd") => ({ amount: a, currency: c, decimals: 2 });
const Q = (o = {}) => ({ id: "pq_1", subtotal: money("49.99"), tax_amount: money("3.00"), total: money("52.99"), tax_status: "calculated", tax_behavior: "exclusive", located_by: "shipping_address", expires_at: new Date(Date.now() + 6e5).toISOString(), ...o });
globalThis.fetch = async (url, init) => {
  const c = { path: new URL(url).pathname, headers: init.headers, body: JSON.parse(init.body) }; calls.push(c);
  const [data, status = 201] = reply(c); return new Response(JSON.stringify(data), { status });
};
beforeEach(() => { calls = []; reply = () => [Q()]; });
const sess = (o = {}) => createSession({ order: { l: [[1, 1, 4999, 4999]], c: "USD", t: 4999 }, cur: "USD", tot: 4999, title: "Drum", desc: "1x Drum", mk: "US", j: "j1", ...o });
async function call(h, body) {
  const r = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(o) { this.out = o; return this; }, end() {} };
  await h({ method: "POST", headers: { host: "checkout.test" }, body }, r); return r;
}
const WY = { country: "US", state: "WY", postal_code: "82001-1234", city: "Cheyenne" };
const buyer = { contact: { email: "a@b.com" }, shipping: { country_code: "US", first_name: "Ann", last_name: "Lee", address1: "1 Main St", city: "Cheyenne", province: "WY", zip: "82001-1234" } };

test("$49.99 + $3.00 Wyoming tax is quoted as 5299 cents", async () => {
  const r = await call(quote, { s: sess(), address: WY });
  assert.deepEqual([r.out.id, r.out.total, r.out.tax, r.out.taxIncluded], ["pq_1", 5299, 300, false]);
  assert.equal(calls[0].path, "/api/v1/payment_quotes");
});
test("the charge names the quote, the same purchase and the same tax address", async () => {
  const s = sess();
  await call(quote, { s, address: WY });
  reply = () => [{ id: "pay_1", status: "paid" }];
  const r = await call(pay, { s, confirmationToken: "ctok_1", quote: "pq_1", ...buyer });
  assert.equal(r.out.status, "paid");
  assert.equal(calls[1].body.quote_id, "pq_1");
  assert.deepEqual(calls[1].body.plan, calls[0].body.plan);
  assert.deepEqual(calls[1].body.shipping_address, calls[0].body.shipping_address);
  assert.equal(calls[1].body.shipping_address.postal_code, "82001");
});
test("a promo code is described the same way in the quote and the charge", async () => {
  const s = sess({ wp: "SAVE10", wbase: 5999 });
  await call(quote, { s, account: "biz_test", address: WY }); await call(pay, { s, account: "biz_test", confirmationToken: "ctok_1", quote: "pq_1", ...buyer });
  for (const c of calls) assert.deepEqual([c.body.promo_code, c.body.plan.initial_price], ["SAVE10", 59.99]);
});
test("card and wallet payments carry no quote fields", async () => {
  reply = () => [{ id: "pay_1", status: "paid" }];
  await call(pay, { s: sess(), confirmationToken: "ctok_1", ...buyer });
  assert.equal("quote_id" in calls[0].body || "shipping_address" in calls[0].body, false);
});
test("a quote that cannot be paid, or whose goods price differs, is refused", async () => {
  for (const o of [{ tax_status: "unavailable" }, { located_by: "ip_address" }, { located_by: "presentment_country" }, { total: money("62.99") }, { total: null }]) {
    reply = () => [Q(o)];
    assert.equal((await call(quote, { s: sess(), address: WY })).out.error, "quote_unavailable", JSON.stringify(o));
  }
  reply = () => [{ error: { code: "zip_code_outside_state" } }, 400];
  assert.equal((await call(quote, { s: sess(), address: WY })).out.error, "quote_unavailable");
});
test("included tax, no tax and yen totals", async () => {
  reply = () => [Q({ total: money("49.99"), tax_amount: money("8.33"), tax_behavior: "inclusive" })];
  assert.equal((await call(quote, { s: sess(), address: WY })).out.total, 4999);
  reply = () => [Q({ total: money("49.99"), tax_amount: money("0"), tax_behavior: null, tax_status: "not_applicable", located_by: null })];
  assert.equal((await call(quote, { s: sess(), address: WY })).out.total, 4999);
  reply = () => [Q({ total: money("5500", "jpy"), tax_amount: money("500", "jpy") })];
  assert.equal((await call(quote, { s: sess({ cur: "JPY", tot: 500000 }), address: { country: "JP", postal_code: "100-0001" } })).out.total, 5500);
});
test("a refused quote asks for PayPal again instead of showing a decline", async () => {
  for (const e of [{ code: "quote_expired" }, { code: "quote_mismatch" }, { message: "The total changed after PayPal approved the payment. Please pay again." }]) {
    reply = () => [{ error: e }, 400];
    assert.equal((await call(pay, { s: sess(), confirmationToken: "ctok_1", quote: "pq_1", ...buyer })).out.error, "paypal_retry");
  }
  reply = () => [{ error: { code: "card_declined", message: "Declined" } }, 402];
  assert.equal((await call(pay, { s: sess(), confirmationToken: "ctok_1", quote: "pq_1", ...buyer })).out.error, "payment_failed");
});
