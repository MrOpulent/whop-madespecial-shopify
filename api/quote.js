// api/quote.js — the tax-inclusive total for Whop's native PayPal popup (paypal_express).
// PayPal captures exactly what the buyer approved, and Whop adds sales tax by address, so the tax has to be in the amount
// before the buyer approves. The page calls this each time PayPal reports an address, shows the returned total in PayPal,
// then sends the quote id with the payment (api/pay.js). Creates a Whop Payment Quote; it charges nothing.
//   POST { s, account?, address: { country, state, postal_code, city } }
//     -> { id, total, tax, taxIncluded, expiresAt } (total and tax in minor units) | { error }
import { readSession } from "../lib/session.js";
import { ISO } from "../lib/validate.js";
import { createQuote, scopeProblem } from "../lib/whop.js";
import { purchaseFor, taxAddress } from "../lib/purchase.js";
import { journey } from "../lib/http.js";

const digitsOf = (cur) => { try { return new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits; } catch { return 2; } };
// Whop's Money object ({ amount: "52.99", decimals: 2 }) or a plain number, in minor units
function minor(m, digits) {
  const n = Number(m && typeof m === "object" ? m.amount : m);
  return m == null || m === "" || !Number.isFinite(n) ? NaN : Math.round(n * 10 ** digits);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).end();
  const b = req.body || {};
  let s;
  try { s = readSession(String(b.s || "")); }
  catch (e) { return res.status(400).json({ error: e.code || "session_invalid" }); }
  const address = taxAddress(b.address || {});
  if (!ISO.includes(address.country)) return res.status(400).json({ error: "bad_address" });

  const fail = (why, data = {}) => {
    journey(s.j, "paypal_quote_failed", { why, country: address.country, ...data }, true);
    return res.status(200).json({ error: "quote_unavailable" });
  };
  try {
    const account = typeof b.account === "string" ? b.account : undefined;
    const r = await createQuote({ ...purchaseFor(s, account), shipping_address: address }, account);
    if (!r.ok) {
      const setup = scopeProblem(r.data);
      console.error(setup ? `SETUP PROBLEM — ${setup}` : "whop_payment_quote", r.status, JSON.stringify(r.data).slice(0, 800));
      return fail("whop_refused", { status: r.status, code: r.data?.error?.code || r.data?.code || "" });
    }
    const q = r.data, digits = digitsOf(s.cur);
    const total = minor(q.total, digits), tax = minor(q.tax_amount ?? 0, digits);
    const taxIncluded = q.tax_behavior === "inclusive";
    if (!/^pq_\w+$/.test(String(q.id || "")) || !(total > 0) || !(tax >= 0)) return fail("bad_reply");
    // Only a quote priced for this address can be paid ("unavailable" tax or an IP / country guess can't)
    if (!["calculated", "not_applicable"].includes(q.tax_status)) return fail("tax_status", { tax_status: q.tax_status });
    if (q.located_by && !/address$/.test(q.located_by) || q.located_by === "ip_address") return fail("located_by", { located_by: q.located_by });
    // Same goods price as the checkout page shows; only sales tax may be added on top
    const cart = Math.round(s.tot / 100 * 10 ** digits);
    if (Math.abs(total - (taxIncluded ? 0 : tax) - cart) > 1) return fail("total_differs", { total, tax, cart });
    journey(s.j, "paypal_quoted", { quote: q.id, total, tax, currency: s.cur, country: address.country, tax_status: q.tax_status });
    return res.status(200).json({ id: q.id, total, tax, taxIncluded, expiresAt: Date.parse(q.expires_at || "") || null });
  } catch (e) {
    console.error("quote_error", e.message);
    return fail("error", { error: String(e.message).slice(0, 200) });
  }
}
