// api/whop-webhook.js — Whop "payment succeeded" -> paid Shopify order (same prices + discount as the cart).
// api/reconcile.js reuses fulfil(). Ad pixels are optional and run only after the order exists (lib/server-ads.js).
// Env: lib/shopify.js vars + WHOP_API_KEY, WHOP_WEBHOOK_SECRET, optional REDTRACK_POSTBACK_URL / REDTRACK_TRACKING_ORIGIN / REDTRACK_EVENT
// Purchase pixels (TikTok / Snap / Pinterest, and AppLovin via lib/axon-capi.js) are a separate step after the order exists. They run only when
// SERVER_ADS_ENABLED is on, and a failure there cannot change this response. See lib/server-ads.js.
import { adminGql } from "../lib/shopify.js";
import { getPayment, verifyWebhook, unpackMeta } from "../lib/whop.js";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { SHIP_TITLE, delivery } from "./session.js";
import { journey } from "../lib/http.js";
import { whopRefundToShopify } from "./shopify-webhook.js";
import { clickIdFrom, postRedtrack } from "../lib/ads.js";
import { reportServerAds } from "../lib/server-ads.js";
import { axonOrderTag, reportAxonPurchase } from "../lib/axon-capi.js";
import { buildCompleted, sendOutcraft } from "../lib/outcraft.js";

const amt = (c) => (c / 100).toFixed(2);

// Buyer-facing method for the Shopify order. PayPal (redirect "paypal" or native "paypal_express") is named
// PayPal, so its tracking numbers are sent to Whop; a card uses Whop's own label.
export function paymentMethodName(p) {
  const type = String(p?.payment_method_type || p?.payment_instrument?.payment_method_type || "").trim().toLowerCase();
  const shown = String(p?.payment_instrument?.display_name || "").trim();
  if (/^paypal/.test(type) || /\bpaypal\b/i.test(shown)) return "PayPal";
  if (shown) return shown.slice(0, 80);
  if (!type) return "";
  return type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// Shop currency + the currency the shopper actually paid in (e.g. USD shop, GBP shopper)
const bag = (shopC, shopCur, payC, payCur) => ({
  shopMoney: { amount: amt(shopC), currencyCode: shopCur },
  ...(payCur && payCur !== shopCur && { presentmentMoney: { amount: amt(payC), currencyCode: payCur } }),
});

const FIND = `query($q: String!) { orders(first: 1, query: $q) { nodes { id name } } }`;
const CREATE = `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
}`;

export async function fulfil(d) {
  d = d || {};
  if (d.metadata) d = { ...d, metadata: unpackMeta(d.metadata) }; // long values arrive split (500-character limit)
  if (d.metadata?.upsell_of) return fulfilUpsell(d); // post-purchase upsell -> add to the original order
  let o, attrs = {};
  try { o = JSON.parse(d.metadata?.order); attrs = JSON.parse(d.metadata?.attrs || "{}"); }
  catch { return { status: 200, body: { error: "no_order_metadata" } }; } // not a store order (e.g. dashboard test event)

  {
    // Whop retries webhooks: never create the same order twice
    const tag = `whop-${d.id}`;
    const found = await adminGql(FIND, { q: `tag:'${tag}'` });
    if (found.orders.nodes.length) return { status: 200, body: { duplicate: found.orders.nodes[0].name } };

    const sc = o.sc || o.c; // shop currency
    const paid = Math.round(Number(d.presentment_total ?? d.total ?? d.final_amount ?? d.subtotal ?? o.t / 100) * 100);
    // Branded checkout (api/pay.js) sends the buyer's details in metadata.ship (v2). Otherwise (Whop-hosted
    // checkout) they come from Whop's payment; if the webhook lacks them, read the payment.
    let form = null; try { const x = JSON.parse(d.metadata?.ship || "null"); if (x && x.v === 2 && x.s) form = x; } catch {}
    let p = d;
    if (!form && (!p.shipping_address || !(p.customer_email || p.user?.email))) {
      try { p = { ...d, ...(await getPayment(d.id)) }; } catch (e) { console.error("getPayment", e.message); }
    }
    const fromForm = (a) => a && { name: `${a.first_name} ${a.last_name}`.trim(), first: a.first_name, last: a.last_name,
      line1: a.address1, line2: a.address2, city: a.city, state: a.province, postal_code: a.zip, country: a.country_code };
    const sa = form ? fromForm(form.s) : (p.shipping_address || p.billing_address || {});
    const ba = form ? (fromForm(form.b) || sa) : sa;
    const email = (form && form.email) || p.customer_email || p.user?.email || p.email || null;
    const rawPhone = (form && form.phone) || p.customer_phone || p.member?.phone || p.membership?.phone_number || null;
    // Shopify only accepts valid international numbers (+447911123456). Fix the format, or keep the raw number in the note.
    const phone = (() => {
      if (!rawPhone) return null;
      const s = String(rawPhone).trim(), cc = sa.country ? String(sa.country).toUpperCase() : undefined;
      const n = parsePhoneNumberFromString(s, cc) || parsePhoneNumberFromString(s.startsWith("+") ? s : `+${s.replace(/\D/g, "")}`);
      return n && n.isValid() ? n.number : null;
    })();
    const phoneNote = rawPhone && !phone ? ` — phone (not valid for Shopify): ${rawPhone}` : "";
    const toAddr = (x) => {
      const [first, ...rest] = String(x.name || p.user?.name || "").trim().split(/\s+/);
      return {
        firstName: x.first || first || null, lastName: x.last || rest.join(" ") || first || null, phone,
        address1: x.line1 || null, address2: x.line2 || null, city: x.city || null,
        provinceCode: x.state || null, zip: x.postal_code ? String(x.postal_code).toUpperCase() : null,
        countryCode: x.country ? String(x.country).toUpperCase() : null,
      };
    };
    const addr = toAddr(sa), billAddr = toAddr(ba);
    const noAddress = !form && !p.shipping_address;

    if (!paymentMethodName(p)) {
      try { p = { ...p, ...(await getPayment(d.id)) }; } catch (e) { console.error("getPayment", e.message); }
    }
    const methodName = paymentMethodName(p);
    const eta = delivery(d.paid_at ? new Date(d.paid_at) : new Date());
    const order = {
      email,
      ...(phone && { phone }),
      currency: sc,
      ...(o.c !== sc && { presentmentCurrency: o.c }),
      lineItems: o.l.map(([v, q, u, su, ns], i) => ({
        variantId: `gid://shopify/ProductVariant/${v}`, quantity: q, priceSet: bag(su ?? u, sc, u, o.c),
        requiresShipping: !ns, // the drum ships; shipping protection doesn't
        // Kaching bundle details etc. (line item properties from the cart)
        ...(o.p?.[i] && Object.keys(o.p[i]).length && { properties: Object.entries(o.p[i]).map(([name, value]) => ({ name, value: String(value) })) }),
      })),
      // Delivery method shown on the order (free worldwide shipping). Rename via SHIPPING_TITLE if you like.
      shippingLines: [{ title: SHIP_TITLE(), code: "TRACKED", source: "whop", priceSet: bag(0, sc, 0, o.c) }],
      ...(o.d > 0 && { discountCode: { itemFixedDiscountCode: { code: o.dc || "BUNDLE-UPSELL", amountSet: bag(o.sd ?? o.d, sc, o.d, o.c) } } }),
      // Tracking (RedTrack click ID, UTMs, ad IDs) + cart attributes -> order "Additional details"
      customAttributes: [...Object.entries(attrs).map(([key, value]) => ({ key, value: String(value) })), { key: "whop_payment_id", value: String(d.id) },
        ...(methodName ? [{ key: "Payment method", value: methodName }, { key: "Payment id", value: String(d.id) }] : []),
        ...(d.metadata?.j ? [{ key: "checkout_journey_id", value: String(d.metadata.j) }] : []),
        ...(eta ? [{ key: "Estimated delivery", value: eta.text }] : [])],
      financialStatus: "PAID",
      transactions: [{ kind: "SALE", status: "SUCCESS", gateway: "Whop", amountSet: bag(o.st ?? o.t, sc, o.t, o.c) }],
      ...(addr.address1 && { shippingAddress: addr, billingAddress: billAddr.address1 ? billAddr : addr }),
      tags: ["whop", tag, ...appTags(o, attrs), ...(d._tags || []), ...(form?.marketing ? ["accepts-marketing"] : []), ...(Math.abs(paid - o.t) > 1 ? ["whop-amount-check"] : []), ...(noAddress ? ["whop-no-shipping-address"] : [])],
      note: `${d._note ? d._note + " — " : ""}Whop payment ${d.id}${noAddress ? " — no shipping address from Whop, used billing address; confirm with the customer" : ""}${phoneNote}`,
    };
    const options = { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: true };
    const noRegion = (a, src) => ({ ...a, provinceCode: null, address2: [a.address2, src.state].filter(Boolean).join(", ") || null });
    // Try the full order; if Shopify rejects a detail (region code, phone format, address), retry with less
    // so a paid order is never lost. Each fallback is noted on the order.
    const attempts = [
      ["full", order],
      ["no region code", { ...order, ...(addr.address1 && { shippingAddress: noRegion(addr, sa), billingAddress: noRegion(billAddr.address1 ? billAddr : addr, billAddr.address1 ? ba : sa) }) }],
      ["no phone", (() => { const { phone: _p, ...rest } = order;
                            return { ...rest, ...(addr.address1 && { shippingAddress: { ...noRegion(addr, sa), phone: null },
                                                                     billingAddress: { ...noRegion(billAddr.address1 ? billAddr : addr, billAddr.address1 ? ba : sa), phone: null } }) }; })()],
      ["no address", (() => { const { phone: _p, shippingAddress: _s, billingAddress: _b, ...rest } = order;
                              return { ...rest, note: `${order.note} — Shopify rejected the address; Whop address: ${JSON.stringify(sa)} phone: ${rawPhone || "-"}` }; })()],
      // Last resort: no customer details at all, everything kept in the note. A paid order must always exist.
      ["minimal", (() => { const { phone: _p, email: _e, shippingAddress: _s, billingAddress: _b, ...rest } = order;
                           return { ...rest, note: `${order.note} — details rejected by Shopify; email: ${email || "-"} phone: ${rawPhone || "-"} address: ${JSON.stringify(sa)}` }; })()],
    ];
    let r, used;
    // Same order without line item properties, in case Shopify refuses one of them
    attempts.splice(1, 0, ["no line properties", { ...order, lineItems: order.lineItems.map(({ properties: _x, ...li }) => li) }]);
    for (const [label, ord] of attempts) {
      try { r = await adminGql(CREATE, { order: label === "full" ? ord : { ...ord, tags: [...ord.tags, `whop-fallback-${label.replace(/ /g, "-")}`] }, options }); }
      catch (e) { r = { orderCreate: { order: null, userErrors: [{ field: null, message: String(e.message).slice(0, 300) }] } }; } // keep trying
      used = label;
      if (!r.orderCreate.userErrors.length) break;
      console.error(`orderCreate (${label})`, JSON.stringify(r.orderCreate.userErrors));
    }
    if (used !== "full") console.error("order created with fallback:", used);

    // The only Purchase revenue postback. The thank-you page does not send this sum, or RedTrack counts the sale twice.
    // A separate upsell order is an extra payment, reported as Upsell so it does not replace the original.
    if (!r.orderCreate.userErrors.length) {
      const upsellOrder = (d._tags || []).includes("upsell-separate-order");
      await postRedtrack({
        clickid: clickIdFrom(attrs),
        type: upsellOrder ? "Upsell" : (process.env.REDTRACK_EVENT || "Purchase"),
        sum: Number(amt(upsellOrder ? o.t : (o.st ?? o.t))),
        currency: upsellOrder ? o.c : (o.sc || o.c),
        eventId: upsellOrder ? `upsell-${d.id}` : (d.metadata?.j || ""),
      });
    }

    // OutcraftAI: the checkout was paid, stop its recovery outreach. Same unique_id (journey id) as checkout/updated.
    // Sent even if Shopify refused the order: the payment succeeded either way. Never throws, gives up after ~2.5s.
    if (d.metadata?.j && !(d._tags || []).includes("upsell-separate-order"))
      await sendOutcraft(buildCompleted({ j: String(d.metadata.j), paidCents: paid, o, attrs, email, phone: phone || rawPhone, ship: sa, method: methodName }));

    if (!r.orderCreate.userErrors.length && r.orderCreate.order?.id)
      await addRisk(r.orderCreate.order.id, d, sa, ba).catch((e) => console.error("order_risk", e.message));

    // After the order exists and after RedTrack. Off unless SERVER_ADS_ENABLED is set.
    // This cannot change the webhook result: it does not throw, and it gives up after ~2.5s.
    if (!r.orderCreate.userErrors.length && r.orderCreate.order?.id) {
      try {
        await reportServerAds({
          payId: d.id,
          orderName: r.orderCreate.order.name,
          attrs,
          email,
          phone: rawPhone,
          country: sa.country,
          currency: o.c,
          totalCents: o.t,
          lines: o.l,
          names: o.nm,
          ip: (p && p.ip_address) || d.ip_address || "",
          paidAt: d.paid_at,
        });
      } catch {
        console.log("server_ads network=- event_id=- status=- error=guard");
      }
    }

    // AppLovin server Purchase for every paid order (lib/axon-capi.js). Off unless AXON_CAPI is test or on.
    // With AXON_CAPI=on, orders under AXON_MIN_VALUE (default $5) and test-marked orders are skipped. This also covers
    // /api/reconcile, which calls fulfil(): it still creates the order, it just does not report it to AppLovin.
    // Same rules as above: after the order exists, never throws, gives up after ~2.5s.
    // The result is also written onto the order as a tag (axon-sent / axon-skip-* / axon-error-*). A failed tag
    // changes nothing else; Shopify's orders/updated webhook is not handled by api/shopify-webhook.js.
    if (!r.orderCreate.userErrors.length && r.orderCreate.order?.id) {
      let axon = null;
      try {
        axon = await reportAxonPurchase({
          payId: d.id,
          orderName: r.orderCreate.order.name,
          attrs,
          email,
          phone: rawPhone,
          country: sa.country,
          currency: o.c,
          totalCents: o.t,
          shopCurrency: sc,
          shopTotalCents: o.st ?? (o.c === sc ? o.t : undefined),
          lines: o.l,
          names: o.nm,
          discountCodes: String(o.dc || "").split(","),
          ip: (p && p.ip_address) || d.ip_address || "",
          paidAt: d.paid_at,
        });
      } catch {
        console.log("axon_capi event_id=- status=- error=guard");
      }
      const axonTag = axonOrderTag(axon);
      if (axonTag) {
        try {
          const t = await adminGql(TAGS_ADD, { id: r.orderCreate.order.id, tags: [axonTag] });
          if (t?.tagsAdd?.userErrors?.length) console.error("axon_tag", JSON.stringify(t.tagsAdd.userErrors));
        } catch (e) { console.error("axon_tag", String(e?.message || e).slice(0, 200)); }
      }
    }

    const err = r.orderCreate.userErrors;
    if (err.length) { console.error("orderCreate", JSON.stringify(err)); journey(d.metadata?.j, "order_failed", { payment: d.id, err: err.slice(0, 3) }, true); return { status: 500, body: { err } }; }
    journey(d.metadata?.j, "order_created", { payment: d.id, order: r.orderCreate.order.name, fallback: used === "full" ? null : used }, used !== "full");
    return { status: 200, body: { order: r.orderCreate.order.name, fallback: used === "full" ? undefined : used } };
  }
}

// Tags your apps normally add: Kaching Bundles (KACHING_TAG) and the post-purchase upsell (UPSELL_TAG)
const KACHING_TAG = () => process.env.KACHING_TAG || "Kaching Bundles";
export const UPSELL_TAG = () => process.env.UPSELL_TAG || "OCU Zipify Post-Purchase Upsell Bought";
function appTags(o, attrs) {
  const kaching = (o.p || []).some((p) => Object.keys(p || {}).some((k) => /kaching/i.test(k))) || Object.keys(attrs || {}).some((k) => /kaching/i.test(k));
  return kaching ? KACHING_TAG().split(",").map((t) => t.trim()).filter(Boolean) : [];
}

const MB = "shopMoney { amount currencyCode } presentmentMoney { amount currencyCode }";
const EDIT_BEGIN = `mutation($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { id } userErrors { field message } } }`;
const EDIT_ADD = `mutation($id: ID!, $variantId: ID!, $quantity: Int!) {
  orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {
    calculatedLineItem { id originalUnitPriceSet { ${MB} } } userErrors { field message } } }`;
const EDIT_DISC = `mutation($id: ID!, $lineItemId: ID!, $discount: OrderEditAppliedDiscountInput!) {
  orderEditAddLineItemDiscount(id: $id, lineItemId: $lineItemId, discount: $discount) {
    calculatedLineItem { id calculatedDiscountAllocations { allocatedAmountSet { ${MB} } } } userErrors { field message } } }`;
const EDIT_CUSTOM = `mutation($id: ID!, $title: String!, $price: MoneyInput!, $quantity: Int!) {
  orderEditAddCustomItem(id: $id, title: $title, price: $price, quantity: $quantity, requiresShipping: false, taxable: false) {
    calculatedLineItem { id } userErrors { field message } } }`;
const EDIT_COMMIT = `mutation($id: ID!, $staffNote: String) {
  orderEditCommit(id: $id, notifyCustomer: false, staffNote: $staffNote) { order { id name } userErrors { field message } } }`;
const TAGS_ADD = `mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }`;
const MANUAL_PAY = `mutation($id: ID!, $name: String) { orderCreateManualPayment(id: $id, paymentMethodName: $name) { userErrors { field message } } }`;
const MARK_PAID = `mutation($input: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $input) { userErrors { field message } } }`;
const ue = (x) => Object.values(x || {})[0]?.userErrors || [];

const cents = (x) => Math.round(Number(x) * 100);
// Prices the just-added offer line so it totals exactly the charged amount (before tax). Returns { got, cur, note, off }.
export async function priceOfferLine(calc, li, u) {
  const P = li?.originalUnitPriceSet || {};
  // Order edits run in the order's presentment currency; the charge is in u.c (shop-currency amount u.st as a fallback)
  let side = "presentmentMoney", target = u.t, cur = u.c;
  if (P.presentmentMoney?.currencyCode !== u.c) {
    if (P.shopMoney?.currencyCode === u.sc && u.st != null) { side = "shopMoney"; target = u.st; cur = u.sc; }
    else { console.error("upsell_price_currency", JSON.stringify(P), u.c, u.sc); return { got: null, cur: u.c, note: "price not adjusted: currency mismatch", off: true }; }
  }
  const unit = cents(P[side]?.amount), full = unit * u.q;
  let got = full, note = "";
  if (full > target) {
    const diff = full - target;
    const tryDisc = async (discount) => {
      const x = await adminGql(EDIT_DISC, { id: calc, lineItemId: li.id, discount: { ...discount, description: "Post-purchase offer" } });
      if (ue(x).length) { console.error("upsell_discount", JSON.stringify(ue(x))); return null; }
      return full - (x.orderEditAddLineItemDiscount.calculatedLineItem?.calculatedDiscountAllocations || []).reduce((a, d) => a + cents(d.allocatedAmountSet?.[side]?.amount || 0), 0);
    };
    // One unit: an exact fixed amount. Several: a precise percentage (a fixed amount may be applied per unit).
    let r = u.q === 1 && side === "presentmentMoney" ? await tryDisc({ fixedValue: { amount: (diff / 100).toFixed(2), currencyCode: cur } }) : null;
    if (r == null) r = await tryDisc({ percentValue: Math.round((diff / full) * 100 * 1e6) / 1e6 });
    if (r == null) throw new Error("offer discount refused");
    got = r;
  }
  if (got < target) {
    // Offer above the Shopify price (or a rounding cent): add the difference as a non-shipping, non-taxable line
    const add = target - got;
    const x = await adminGql(EDIT_CUSTOM, { id: calc, title: "Post-purchase offer price adjustment", price: { amount: (add / 100).toFixed(2), currencyCode: cur }, quantity: 1 });
    if (ue(x).length) { console.error("upsell_adjust", JSON.stringify(ue(x))); note = `line is ${(got / 100).toFixed(2)} ${cur}, ${(add / 100).toFixed(2)} short of the charge`; }
    else { note = `includes ${(add / 100).toFixed(2)} ${cur} price adjustment line`; got = target; }
  }
  const off = got !== target;
  if (off) console.error("upsell_price_mismatch", JSON.stringify({ got, target, cur }));
  return { got, cur, note: note || (off ? `line ${(got / 100).toFixed(2)} vs charge ${(target / 100).toFixed(2)} ${cur}` : ""), off };
}

// Post-purchase upsell paid on the thank-you page: add it to the original Shopify order (like Zipify OCU does).
// If the original order can't be edited, create a separate paid order linked to it. Never both, never twice.
async function fulfilUpsell(d) {
  let u, parentPay = d.metadata.upsell_of;
  try { u = JSON.parse(d.metadata.upsell); } catch { return { status: 200, body: { error: "bad_upsell_metadata" } }; }
  const tag = `whop-${d.id}`;
  const dup = await adminGql(FIND, { q: `tag:'${tag}'` });
  if (dup.orders.nodes.length) return { status: 200, body: { duplicate: dup.orders.nodes[0].name } };

  let parent = (await adminGql(FIND, { q: `tag:'whop-${parentPay}'` })).orders.nodes[0];
  if (!parent) { await new Promise((ok) => setTimeout(ok, 8000)); parent = (await adminGql(FIND, { q: `tag:'whop-${parentPay}'` })).orders.nodes[0]; }

  if (parent) {
    let committed = false, adj = null;
    try {
      const b = await adminGql(EDIT_BEGIN, { id: parent.id });
      if (ue(b).length) throw new Error(JSON.stringify(ue(b)));
      const calc = b.orderEditBegin.calculatedOrder.id;
      const a = await adminGql(EDIT_ADD, { id: calc, variantId: `gid://shopify/ProductVariant/${u.v}`, quantity: u.q });
      if (ue(a).length) throw new Error(JSON.stringify(ue(a)));
      // The Shopify line must record what the buyer was charged before tax (u.t in u.c), whatever the variant costs
      // in Shopify. Variant line (keeps SKU, inventory and fulfillment), then a discount down to the price, or a
      // non-shipping adjustment line up to it when the offer is priced above the variant.
      adj = await priceOfferLine(calc, a.orderEditAddVariant.calculatedLineItem, u);
      const c = await adminGql(EDIT_COMMIT, { id: calc, staffNote: `Post-purchase upsell paid with Whop payment ${d.id}: ${(u.t / 100).toFixed(2)} ${u.c} before tax${adj?.note ? ` (${adj.note})` : ""}` });
      if (ue(c).length) throw new Error(JSON.stringify(ue(c)));
      committed = true;
    } catch (e) { console.error("upsell_order_edit", e.message); }

    if (committed) {
      // Mark it as ours first (prevents a second add on retries), then record the payment
      try { const t = await adminGql(TAGS_ADD, { id: parent.id, tags: [tag, ...UPSELL_TAG().split(",").map((x) => x.trim()).filter(Boolean)] }); if (ue(t).length) console.error("upsell_tags", JSON.stringify(ue(t))); }
      catch (e) { console.error("upsell_tags", e.message); }
      try {
        const m = await adminGql(MANUAL_PAY, { id: parent.id, name: "Whop" });
        if (ue(m).length) { const m2 = await adminGql(MARK_PAID, { input: { id: parent.id } }); if (ue(m2).length) console.error("upsell_paid", JSON.stringify(ue(m2))); }
      } catch (e) {
        try { await adminGql(MARK_PAID, { input: { id: parent.id } }); } catch (e2) { console.error("upsell_paid", e2.message); }
      }
      let upAttrs = {};
      try { upAttrs = JSON.parse(d.metadata?.attrs || "{}"); } catch { /* attrs stay empty */ }
      await postRedtrack({
        clickid: clickIdFrom(upAttrs),
        type: "Upsell",
        sum: Number(amt(u.t)),
        currency: u.c,
        eventId: `upsell-${d.id}`,
      });
      journey(d.metadata?.j, "upsell_added_to_order", { payment: d.id, order: parent.name, line_total: adj?.got, target: u.t, currency: adj?.cur }, !!adj?.off);
      return { status: 200, body: { order: parent.name, upsell: "added_to_order" } };
    }
  }
  // Fallback: separate paid order with the same customer, address and tracking
  // Offer priced above the variant (e.g. a pair): raise the unit price so line total minus discount is exactly what was charged
  const unit = u.q * u.u < u.t ? Math.ceil(u.t / u.q) : u.u;
  const sunit = u.su != null && u.st != null && u.q * u.su < u.st ? Math.ceil(u.st / u.q) : u.su;
  const o = { l: [[u.v, u.q, unit, sunit]], c: u.c, t: u.t, d: u.q * unit - u.t, sc: u.sc, st: u.st, sd: sunit != null && u.st != null ? u.q * sunit - u.st : undefined, dc: "POST-PURCHASE", ...(u.n && { nm: [String(u.n).slice(0, 120)] }) };
  return fulfil({ ...d, metadata: { order: JSON.stringify(o), attrs: d.metadata.attrs, ship: d.metadata.ship, j: d.metadata.j, cx: d.metadata.cx },
    _tags: [...UPSELL_TAG().split(",").map((x) => x.trim()).filter(Boolean), "upsell-separate-order"],
    _note: `Post-purchase upsell for ${parent ? parent.name : `Whop payment ${parentPay}`} (could not be added to that order)` });
}

const RISK = `mutation($i: OrderRiskAssessmentCreateInput!) {
  orderRiskAssessmentCreate(orderRiskAssessmentInput: $i) { userErrors { field message } }
}`;
// Whop's risk score, 3-D Secure, CVC/AVS checks and IP -> Shopify "Order risk" (High / Medium / Low)
async function addRisk(orderId, d, sa, ba) {
  let p = d;
  if (p.risk_score === undefined || p.verification_checks === undefined) {
    try { p = { ...d, ...(await getPayment(d.id)) }; } catch (e) { console.error("risk getPayment", e.message); }
  }
  const facts = [], add = (description, sentiment) => facts.push({ description: description.slice(0, 256), sentiment });
  const score = typeof p.risk_score === "number" ? p.risk_score : null;
  let level = score === null ? "LOW" : score >= 75 ? "HIGH" : score >= 40 ? "MEDIUM" : "LOW";
  if (score !== null) add(`Whop risk score ${score}/100`, score >= 75 ? "NEGATIVE" : score >= 40 ? "NEUTRAL" : "POSITIVE");
  if (p.three_ds_verified === true) add("Card verified with 3-D Secure", "POSITIVE");
  const v = p.verification_checks || {}, bad = [];
  const chk = (val, label) => {
    if (!val) return;
    const x = String(val).toLowerCase();
    if (/^(pass|match|y|yes|true)/.test(x)) add(`${label} matched`, "POSITIVE");
    else if (/^(fail|mismatch|no_match|n|no|false)/.test(x)) { add(`${label} did not match`, "NEGATIVE"); bad.push(label); }
    else add(`${label}: ${val}`, "NEUTRAL");
  };
  chk(v.card_security_code, "Card security code (CVC)");
  chk(v.address_line1, "Billing street address (AVS)");
  chk(v.zip_code, "Billing postal code (AVS)");
  chk(v.card_holder_name, "Cardholder name");
  if (bad.includes("Card security code (CVC)") || bad.length >= 2) level = level === "HIGH" ? "HIGH" : "MEDIUM";
  if (sa.country && ba.country && String(sa.country).toUpperCase() !== String(ba.country).toUpperCase())
    add(`Billing country (${ba.country}) differs from shipping country (${sa.country})`, "NEUTRAL");
  const card = p.payment_instrument?.card;
  if (p.payment_instrument) add(`Paid with ${p.payment_instrument.display_name || p.payment_instrument.payment_method_type}${card?.last4 ? ` •••• ${card.last4}` : ""}`, "NEUTRAL");
  if (p.ip_address) add(`Customer IP address ${p.ip_address}`, "NEUTRAL");
  if (!facts.length) add("Paid through Whop (no risk details returned)", "NEUTRAL");
  const r = await adminGql(RISK, { i: { orderId, riskLevel: level, facts: facts.slice(0, 20) } });
  if (r.orderRiskAssessmentCreate.userErrors.length) console.error("order_risk", JSON.stringify(r.orderRiskAssessmentCreate.userErrors));
}

export const config = { api: { bodyParser: false } }; // raw body for signature check

const rawBody = (req) => new Promise((ok, fail) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); req.on("error", fail);
});

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  let evt;
  try { evt = verifyWebhook(await rawBody(req), req.headers); }
  catch (e) { console.error("webhook_verify", e.message); return res.status(401).json({ error: "bad_signature" }); }

  const type = evt.type || evt.action;
  // A refund made in Whop (dashboard, dispute...) -> recorded on the Shopify order, which is cancelled once fully refunded
  if (["refund.created", "refund.updated"].includes(type)) {
    try { const r = await whopRefundToShopify(evt.data); return res.status(r.status).json(r.body); }
    catch (e) { console.error("whop_refund_to_shopify", e.message); return res.status(500).json({ error: "server_error" }); } // Whop retries
  }
  if (!["payment.succeeded", "payment_succeeded"].includes(type)) return res.status(200).json({ skipped: type });
  try {
    const r = await fulfil(evt.data);
    return res.status(r.status).json(r.body);
  } catch (e) {
    console.error("webhook_error", e);
    return res.status(500).json({ error: "server_error" }); // 500 => Whop retries
  }
}
