// A full refund or cancel in Shopify returns the sales tax too. Whop and Shopify are fakes; nothing is refunded.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { test, mock, beforeEach } from "node:test";
process.env.WHOP_API_KEY = "k"; process.env.WHOP_COMPANY_ID = "biz_test"; process.env.SHOPIFY_CLIENT_SECRET = "shh"; delete process.env.REFUND_ON_CANCEL;
let order, pays, keys, fail;
const gql = [];
mock.module("../lib/shopify.js", { namedExports: { API: "t", adminToken: async () => "t", storefrontGql: async () => ({}),
  adminGql: async (q, v) => { gql.push({ q, v }); if (/^query/.test(q)) return { order }; if (/refundCreate/.test(q)) return { refundCreate: { refund: { id: "x" }, userErrors: [] } }; return { tagsAdd: { userErrors: [] } }; } } });
const { default: hook } = await import("../api/shopify-webhook.js");
const m = (c, cur = "usd") => ({ amount: (c / 100).toFixed(2), currency: cur, decimals: 2 });
globalThis.fetch = async (url, init = {}) => {
  const [, id, act] = new URL(url).pathname.match(/payments\/(\w+)(\/refund)?/), p = pays[id], j = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (!act) return j({ id, total: p.settled ? m(p.settled) : m(p.total), presentment_total: m(p.total, p.settled ? "gbp" : "usd"), refunded_amount: m(p.back), refundable: p.back < p.total });
  const k = init.headers["Idempotency-Key"]; if (keys[k]) return j({});
  if (fail === id) return j({ error: { message: "down" } }, 500);
  const b = JSON.parse(init.body), a = b.partial_amount == null ? p.total - p.back : Math.round(b.partial_amount * 100);
  if (a <= 0 || a > p.total - p.back) return j({ error: { message: "too much" } }, 400);
  p.asked = b.partial_amount; p.back += a; keys[k] = 1; return j({});
};
const set = (c) => ({ presentmentMoney: { amount: (c / 100).toFixed(2), currencyCode: "USD" } });
function setup(received, refunds, payments) {
  pays = Object.fromEntries(Object.entries(payments).map(([id, total]) => [id, { total, back: 0 }]));
  order = { id: "gid://shopify/Order/1", name: "#1", tags: Object.keys(payments).map((p) => `whop-${p}`), cancelledAt: null, customAttributes: [{ key: "whop_payment_id", value: Object.keys(payments)[0] }],
    transactions: [], totalReceivedSet: set(received), refunds: [] };
  sync(refunds);
}
function sync(refunds) {
  order.refunds = refunds.map((c, i) => ({ id: `gid://shopify/Refund/${i + 1}`, createdAt: new Date(1e12 + i * 1e3).toISOString(), note: "", totalRefundedSet: set(c) }));
  order.totalRefundedSet = set(refunds.reduce((a, b) => a + b, 0));
}
async function send(topic, body) {
  const raw = JSON.stringify(body), req = Readable.from([raw]);
  Object.assign(req, { method: "POST", headers: { "x-shopify-topic": topic, "x-shopify-hmac-sha256": crypto.createHmac("sha256", "shh").update(raw).digest("base64") } });
  const r = { code: 200, status(c) { this.code = c; return this; }, json(o) { this.out = o; return this; }, end() {} };
  await hook(req, r); return r;
}
const refund = (id) => send("refunds/create", { id, order_id: 1 });
beforeEach(() => { keys = {}; fail = null; gql.length = 0; });

test("order #9542: a full $49.99 refund returns all $52.99", async () => {
  setup(4999, [4999], { pay_a: 5299 }); await refund(1); assert.equal(pays.pay_a.back, 5299);
});
test("cancelling without a refund returns all $52.99 and records the Shopify amount", async () => {
  setup(4999, [], { pay_a: 5299 }); await send("orders/cancelled", { id: 1 });
  assert.equal(pays.pay_a.back, 5299);
  assert.equal(gql.find((g) => /refundCreate/.test(g.q)).v.input.transactions[0].amount, "49.99");
});
test("cancelling with a refund (both webhooks) refunds once", async () => {
  setup(4999, [4999], { pay_a: 5299 }); await refund(1); await send("orders/cancelled", { id: 1 }); assert.equal(pays.pay_a.back, 5299);
});
test("a partial refund returns the amount entered; the last one returns the rest with the tax", async () => {
  setup(4999, [2000], { pay_a: 5299 }); await refund(1); assert.equal(pays.pay_a.back, 2000);
  sync([2000, 2999]); await refund(2); assert.equal(pays.pay_a.back, 5299);
});
test("an order with a post-purchase offer returns the tax on both payments", async () => {
  setup(7298, [7298], { pay_a: 5299, pay_b: 2437 }); await refund(1); assert.deepEqual([pays.pay_a.back, pays.pay_b.back], [5299, 2437]);
});
test("a repeated webhook refunds nothing more", async () => {
  setup(4999, [4999], { pay_a: 5299 }); await refund(1); const r = await refund(1); assert.equal(r.code, 200); assert.equal(pays.pay_a.back, 5299);
});
test("if one payment fails, Shopify's retry refunds only that one", async () => {
  setup(7298, [7298], { pay_a: 5299, pay_b: 2437 }); fail = "pay_a"; assert.equal((await refund(1)).code, 500);
  assert.deepEqual([pays.pay_a.back, pays.pay_b.back], [0, 2437]);
  fail = null; assert.equal((await refund(1)).code, 200); assert.deepEqual([pays.pay_a.back, pays.pay_b.back], [5299, 2437]);
});
test("an order without tax is refunded as before", async () => {
  setup(4999, [4999], { pay_a: 4999 }); await refund(1); assert.equal(pays.pay_a.back, 4999);
});
test("a partial refund on a UK order is sent in the payment's own currency; a full one returns the rest", async () => {
  setup(8000, [2000], { pay_a: 8000 }); pays.pay_a.settled = 10000; // paid GBP 80.00, held as USD 100.00
  for (const x of [order.totalReceivedSet, order.totalRefundedSet]) x.presentmentMoney.currencyCode = "GBP";
  await refund(1); assert.equal(pays.pay_a.asked, 25);
  setup(8000, [8000], { pay_a: 8000 }); pays.pay_a.settled = 10000; order.totalReceivedSet.presentmentMoney.currencyCode = "GBP";
  await refund(1); assert.equal(pays.pay_a.asked, undefined); assert.equal(pays.pay_a.back, 8000);
});
