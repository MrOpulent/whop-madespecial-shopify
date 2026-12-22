// lib/purchase.js — what Whop is asked to charge for a checkout session. api/quote.js (tax-inclusive PayPal total) and
// api/pay.js (the charge) must describe the same purchase and the same tax address, or Whop refuses the quote
// ("quote_mismatch"), so both build them here.

// Returns { plan, promo_code? } for POST /payment_quotes and POST /payments
export function purchaseFor(s, account) {
  const current = !!process.env.WHOP_PRODUCT_ID && account !== process.env.WHOP_COMPANY_ID_OLD;
  const product = current
    ? { product_id: process.env.WHOP_PRODUCT_ID }
    : { product: { external_identifier: "madespecial-branded-checkout", title: `${process.env.STORE_NAME || "MadeSpecial"} order`, visibility: "hidden" } };
  // A Whop promo is applied by Whop on the pre-discount price. The session total is already the discounted amount.
  const sendPromo = !!(s.wp && Number.isFinite(Number(s.wbase)) && current);
  return {
    ...(sendPromo && { promo_code: String(s.wp).slice(0, 60) }),
    plan: {
      ...product,
      currency: s.cur.toLowerCase(),
      plan_type: "one_time",
      initial_price: (sendPromo ? Number(s.wbase) : s.tot) / 100,
      title: s.title,
      description: s.desc,
    },
  };
}

// The part of an address that decides tax, written one way (US ZIP+4 -> 5 digits, "sw1a1aa" -> "SW1A 1AA").
export function taxAddress({ country, state, postal_code, city }) {
  const t = (v, n = 60) => String(v ?? "").trim().slice(0, n);
  const c = t(country, 2).toUpperCase();
  let zip = t(postal_code, 12).toUpperCase().replace(/\s+/g, " ");
  if (c === "US") zip = zip.slice(0, 5);
  if ((c === "GB" || c === "CA") && zip.replace(/ /g, "").length >= 5) { const z = zip.replace(/ /g, ""); zip = `${z.slice(0, -3)} ${z.slice(-3)}`; }
  return { country: c, ...(t(state) && { state: t(state) }), ...(zip && { postal_code: zip }), ...(t(city) && { city: t(city) }) };
}
