// Browser test of native PayPal (?ppx=1): the real public/index.html, api/quote.js and api/pay.js against a fake Whop and a
// fake PayPal popup. The fake refuses a charge whose total differs from the approved one, as Whop does. Charges nothing.
// node e2e/paypal_popup.mjs   (needs the playwright package)
import http from "node:http"; import fs from "node:fs"; import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)("playwright");
const PORT = 8791, BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, { WHOP_API_KEY: "k", WHOP_COMPANY_ID: "biz_test", WHOP_PRODUCT_ID: "prod_t", SESSION_SECRET: "s", CHECKOUT_URL: BASE });
const { createSession } = await import("../lib/session.js");
const H = {}; for (const n of ["session", "quote", "pay"]) H[n] = (await import(`../api/${n}.js`)).default;
let W; const reset = (o = {}) => { W = { quotes: {}, quoteCalls: 0, charges: [], refused: 0, ...o }; };
const RATE = { WY: 300, CO: 450 };
globalThis.fetch = async (url, init) => {
  const b = JSON.parse(init.body), p = new URL(url).pathname, j = (o, s = 201) => new Response(JSON.stringify(o), { status: s });
  const place = (a) => [a.country, a.state, a.postal_code].join();
  if (p.endsWith("/payment_quotes")) {
    W.quoteCalls++; if (W.quoteDown) return j({ error: { message: "down" } }, 500);
    const tax = RATE[b.shipping_address.state] || 0, total = Math.round(b.plan.initial_price * 100) + tax, id = `pq_${W.quoteCalls}`;
    W.quotes[id] = { total, place: place(b.shipping_address) };
    return j({ id, total: { amount: (total / 100).toFixed(2) }, tax_amount: { amount: (tax / 100).toFixed(2) }, tax_status: "calculated", tax_behavior: "exclusive", located_by: "shipping_address", expires_at: new Date(Date.now() + 6e5).toISOString() });
  }
  const q = W.quotes[b.quote_id], approved = Number(b.confirmation_token.split("_")[1]);
  if (W.expire || !q || q.place !== place(b.shipping_address) || q.total !== approved) { W.refused++; return j({ error: { code: W.expire ? "quote_expired" : "quote_mismatch", message: "The total changed after PayPal approved the payment. Please pay again." } }, 400); }
  W.charges.push(q.total); return j({ id: "pay_1", status: "paid" });
};
const html = new URL("../public/index.html", import.meta.url);
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, BASE), h = H[u.pathname.replace("/api/", "")];
  if (h) { let t = ""; for await (const c of req) t += c;
    const r = { c: 200, setHeader() {}, status(c) { this.c = c; return this; }, json(o) { res.writeHead(this.c, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); }, end() { res.end(); } };
    return h({ method: req.method, headers: req.headers, query: Object.fromEntries(u.searchParams), body: t ? JSON.parse(t) : {} }, r); }
  if (u.pathname !== "/") { res.statusCode = 204; return res.end(); }
  res.setHeader("Content-Type", "text/html"); fs.createReadStream(html).pipe(res);
}).listen(PORT);
// Fake Whop Elements: PayPal reports each address on both events, waits for the new total, then the buyer approves it
const ELEMENTS = `window.WhopElements=function(){return{payments:{create:function(){return{create:function(){return{mount:function(){},select:function(){return Promise.resolve()}}},update:function(){}}},
 paymentRequest:{create:function(o){var hs=[],req={onShippingAddressChange:function(f){hs.push(f)},onBillingAddressChange:function(f){hs.push(f)},update:function(){},
  canMakePayment:function(a){return Promise.resolve(a?{payPal:true}:{})},
  show:function(){var amt=o.amount,t=window.__pp;return (async function(){for(const a of t.addresses){for(const h of hs){const u=await new Promise(function(ok){h({address:a,updateWith:ok})});
    if(u.errors){t.error=u.errors[0].message;var e=new Error('cancelled');e.code='payment_request_cancelled';throw e}amt=u.amount;t.lines=u.lineItems}}
    t.approved=amt;var a=t.final||t.addresses[t.addresses.length-1];
    return{ctok:'ctok_'+amt,payer:{email:'a@b.com',name:'Ann Lee'},shipping:{address:Object.assign({name:'Ann Lee',line1:'1 Main St'},a)}}})()}};return req}}}}};`;
const WY = { country: "US", state: "WY", postal_code: "82001", city: "Cheyenne" }, CO = { country: "US", state: "Colorado", postal_code: "80202", city: "Denver" };
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
let bad = 0;
async function run(name, whop, pp, expect) {
  reset(whop); const errs = [];
  const pg = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); pg.on("pageerror", (e) => errs.push(e.message));
  await pg.route("**/*", (r) => r.request().url().startsWith(BASE) ? r.continue() : r.request().url().includes("elements.js") ? r.fulfill({ contentType: "text/javascript", body: ELEMENTS }) : r.abort());
  await pg.addInitScript((x) => { window.__pp = x; }, pp);
  const s = createSession({ order: { l: [[1, 1, 4999, 4999]], c: "USD", t: 4999 }, cur: "USD", tot: 4999, gross: 4999, title: "Drum", desc: "1x Drum", mk: "US", j: "e2e", disp: [{ title: "Drum", options: [], qty: 1 }], attrs: {} });
  await pg.goto(`${BASE}/?ppx=1&s=${s}`); await pg.click('#xbtns [data-type="paypal_express"]', { timeout: 10000 });
  await pg.waitForTimeout(1500);
  const r = { approved: await pg.evaluate(() => window.__pp.approved), lines: await pg.evaluate(() => window.__pp.lines), charges: W.charges, quotes: W.quoteCalls, refused: W.refused, msg: await pg.evaluate(() => document.querySelector("#e-express")?.textContent || ""), errs };
  const ok = expect(r) && !errs.length; if (!ok) bad++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : JSON.stringify(r)); await pg.context().close();
}
const again = (r) => !r.charges.length && /not been charged/.test(r.msg);
await run("Wyoming: $52.99 approved and $52.99 charged", {}, { addresses: [WY] }, (r) => r.approved === 5299 && r.charges.join() === "5299" && r.quotes === 1 && r.lines.reduce((n, l) => n + l.amount, 0) === 5299);
await run("buyer switches address in PayPal", {}, { addresses: [WY, CO] }, (r) => r.approved === 5449 && r.charges.join() === "5449");
await run("ZIP+4 in the final address still matches", {}, { addresses: [WY], final: { ...WY, postal_code: "82001-1234" } }, (r) => r.charges.join() === "5299");
await run("final address taxed differently: not charged", {}, { addresses: [WY], final: CO }, (r) => again(r) && r.refused === 0);
await run("quote service down: not charged", { quoteDown: true }, { addresses: [WY] }, again);
await run("quote expired at charge time: asks again", { expire: true }, { addresses: [WY] }, again);
await b.close(); srv.close(); process.exit(bad ? 1 : 0);
