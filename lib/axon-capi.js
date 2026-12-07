// AppLovin (Axon) server-side Purchase, sent after the Shopify order exists.
// Replaces the Purchase event of AppLovin's Shopify app, which misses Whop checkouts. Turn that app's
// Purchase off in the same release, or AppLovin counts each order twice.
// Only orders from an AppLovin ad click are sent (AXON_REQUIRE_CLICK, default on): a Google or Meta order, or a
// visitor who only has the Axon cookie, is not an AppLovin purchase.
// Never throws, gives up after ~2.5 s, and cannot change the webhook result.
//
// Env:
//   AXON_CAPI=off|test|on            default off (the undo switch)
//                                    test: only checkouts opened with ?axon_test=1, or payment ids in
//                                    AXON_PURCHASE_TEST_PAYMENTS (the $1 test)
//   AXON_CAPI_KEY                    Conversion API key (Axon Ads Manager > Account > Keys)
//                                    (APPLOVIN_CAPI_KEY is read when AXON_CAPI_KEY is not set)
//   AXON_EVENT_KEY                   Event Key, the pixel_id (default: the key already on madespecial.store)
//   AXON_REQUIRE_CLICK=on|off        default on. With AXON_CAPI=on, only orders with an AppLovin click are sent:
//                                    aleid / alart / axwrt from the ad URL, or utm_source / tw_source = applovin.
//                                    The _axeid cookie alone is not a click. off: every paid order (the undo).
//   AXON_MIN_VALUE                   default 5. With AXON_CAPI=on, orders below this net value are not sent
//                                    ($1 tests, and /api/reconcile re-creating deleted test payments).
//                                    Measured in USD when the shop amount is USD, else in the order currency.
//                                    Test-marked orders (?axon_test=1 or AXON_PURCHASE_TEST_PAYMENTS) are not sent either.
//                                    AXON_CAPI=test is unchanged: it still sends only the test orders.
// One sender per order: this event's dedupe_id is whop-<payment id>, the same id as the checkout thank-you
// purchase. Any other AppLovin Purchase sender (RedTrack's AppLovin CAPI pixel, the Shopify app) uses a different
// id, so AppLovin cannot dedupe it against this one. Turn its Purchase off while this is on.
// Docs: https://support.applovin.com/en/growth/promoting-your-websites/api/axon-conversion-api

import crypto from "node:crypto";
import { axonPurchaseTest } from "./ads.js";
import {
  attrMap, axonClicked, contents, e164, eventIdFor, eventTimeSec, money, postJson, publicIp, queryBags,
} from "./server-ads.js";

export const AXON_CAPI_TIMEOUT_MS = 2500;
const AXON_URL = "https://b.applovin.com/v1/event";
const DEFAULT_EVENT_KEY = "39e4030b-05d4-4ccf-a868-d6a93ec89d02";
const CHECKOUT_URL = () => String(process.env.CHECKOUT_URL || "https://checkout.madespecial.store").replace(/\/$/, "");
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function axonMode(env = process.env) {
  const v = String(env.AXON_CAPI ?? "").trim().toLowerCase();
  if (/^(1|true|yes|on)$/.test(v)) return "on";
  if (v === "test") return "test";
  return "off";
}

// AppLovin's rule: trim, lowercase; for gmail.com / googlemail.com also drop dots and anything after "+".
export function axonEmailHash(email) {
  let s = String(email ?? "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  if (at < 1 || at === s.length - 1) return "";
  let [local, domain] = [s.slice(0, at), s.slice(at + 1)];
  if (domain === "gmail.com" || domain === "googlemail.com") local = local.split("+")[0].replace(/\./g, "");
  if (!local) return "";
  return sha256(`${local}@${domain}`);
}

// Digits only, country code included, no "+" and no leading zeros.
export function axonPhoneHash(raw, country) {
  const phone = e164(raw, country);
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  return digits.length >= 8 ? sha256(digits) : "";
}

function firstValue(attrs, re) {
  const map = attrMap(attrs);
  for (const [k, v] of map) if (re.test(k) && v.length <= 500 && !/[\s{}<>]/.test(v)) return v;
  for (const bag of queryBags(map)) for (const [k, v] of bag) if (re.test(k) && v && v.length <= 500 && !/[\s{}<>]/.test(v)) return v;
  return "";
}

export function axonRequireClick(env = process.env) {
  return !/^(0|false|no|off)$/i.test(String(env.AXON_REQUIRE_CLICK ?? "").trim());
}

export function axonMinValue(env = process.env) {
  const n = Number(String(env.AXON_MIN_VALUE ?? "").trim());
  return String(env.AXON_MIN_VALUE ?? "").trim() !== "" && Number.isFinite(n) && n >= 0 ? n : 5;
}

// Net value used for the minimum: the shop-currency amount when it is USD, else the order total in its own currency.
export function axonNetValue(info) {
  const shopCur = String(info?.shopCurrency || "").trim().toUpperCase();
  const shop = Number(info?.shopTotalCents);
  if (shopCur === "USD" && Number.isFinite(shop)) return Math.round(shop) / 100;
  const total = Number(info?.totalCents);
  return Number.isFinite(total) ? Math.round(total) / 100 : null;
}

function testPayment(info, env) {
  const ids = String(env.AXON_PURCHASE_TEST_PAYMENTS || "").split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  return ids.includes(String(info?.payId || "")) || axonPurchaseTest(info?.attrs);
}

// Builds the request. Does not send. { skipped } when nothing should go out.
export function buildAxonPurchase(info, env = process.env) {
  const mode = axonMode(env);
  const eventId = eventIdFor(info?.payId);
  if (mode === "off") return { eventId, skipped: "disabled" };
  if (mode === "test" && !testPayment(info, env)) return { eventId, skipped: "not_test" };
  if (mode === "on") {
    if (testPayment(info, env)) return { eventId, skipped: "test_order" };
    const net = axonNetValue(info);
    if (net != null && net < axonMinValue(env)) return { eventId, skipped: "below_min" };
    if (axonRequireClick(env) && !axonClicked(info?.attrs)) return { eventId, skipped: "no_click" };
  }
  if (!eventId) return { eventId: "", skipped: "no_payment_id" };
  const key = String(env.AXON_CAPI_KEY || env.APPLOVIN_CAPI_KEY || "").trim();
  if (!key) return { eventId, skipped: "no_key" };
  const pixel = String(env.AXON_EVENT_KEY || DEFAULT_EVENT_KEY).trim();
  const currency = String(info.currency || "").trim().toUpperCase();
  const value = money(info.totalCents);
  if (!/^[A-Z]{3}$/.test(currency) || value == null) return { eventId, skipped: "bad_money" };

  const map = attrMap(info.attrs);
  const ip = publicIp(info.ip || map.get("client_ip_address") || "");
  const ua = String(info.ua || map.get("client_user_agent") || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 500);
  const email = axonEmailHash(info.email);
  const phone = axonPhoneHash(info.phone, info.country);
  const aleid = firstValue(info.attrs, /^(?:aleid|_axeid)$/i);
  const axwrt = firstValue(info.attrs, /^(?:axwrt|_axwrt)$/i);
  const alart = firstValue(info.attrs, /^(?:alart|_axart)$/i);
  const user_data = {
    esi: "web",
    ...(ip && { client_ip_address: ip }),
    ...(ua && { client_user_agent: ua }),
    ...(email && { email }),
    ...(phone && { phone }),
    ...(aleid && { aleid }),
    ...(axwrt && { axwrt }),
    ...(alart && { alart }),
  };
  if (!email && !phone && !aleid && !axwrt && !alart) return { eventId, skipped: "no_identifier" };

  const items = contents(info.lines, info.totalCents, info.names).map((it) => ({
    item_id: it.id, item_variant_id: it.id, quantity: it.quantity, price: it.price, ...(it.name && { item_name: it.name }),
  }));
  const codes = [...new Set((info.discountCodes || []).map((c) => String(c || "").trim()).filter((c) => c && c !== "BUNDLE-UPSELL"))];
  const body = {
    events: [{
      name: "purchase",
      event_time: eventTimeSec(info.paidAt) * 1000,
      event_source_url: `${CHECKOUT_URL()}/`,
      dedupe_id: eventId,
      user_data,
      data: {
        currency,
        value,
        transaction_id: String(info.orderName || eventId).slice(0, 120),
        shipping: 0,
        tax: 0,
        items,
        discount_applications: codes.map((code) => ({ code: code.slice(0, 60), title: code.slice(0, 60) })),
      },
    }],
  };
  return {
    eventId, body,
    url: `${AXON_URL}?pixel_id=${encodeURIComponent(pixel)}`,
    headers: { "Content-Type": "application/json", Authorization: key },
    key,
  };
}

function log(eventId, status, error) {
  console.log(`axon_capi event_id=${eventId || "-"} status=${status ?? "-"} error=${error || "-"}`);
}

function clean(text, key) {
  let s = String(text || "").replace(/\s+/g, " ").trim();
  if (key && key.length > 3) s = s.split(key).join("[redacted]");
  return (s || "-").slice(0, 140);
}

// Never throws. Off, test-mode skips and a missing key return without a network call
// (a missing key or identifier is logged). A timeout or HTTP error is logged and swallowed.
export async function reportAxonPurchase(info, env = process.env) {
  let built;
  try {
    built = buildAxonPurchase(info || {}, env);
    if (!built.url) {
      if (built.skipped && built.skipped !== "disabled" && built.skipped !== "not_test") log(built.eventId, "-", built.skipped);
      return { eventId: built.eventId, skipped: built.skipped };
    }
    const r = await postJson(built.url, built.headers, built.body, AXON_CAPI_TIMEOUT_MS);
    const text = await r.text().catch(() => "");
    const error = r.ok ? "" : clean(text || `http_${r.status}`, built.key);
    log(built.eventId, r.status, error);
    return { eventId: built.eventId, status: r.status, error };
  } catch (e) {
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    const eventId = built?.eventId || eventIdFor(info?.payId);
    log(eventId, "-", timeout ? "timeout" : clean(e?.message, built?.key));
    return { eventId, error: timeout ? "timeout" : "request_failed" };
  }
}

// The send's result as one order tag, so a miss can still be checked after Vercel's ~1-day log window.
// axon-sent (HTTP 2xx) | axon-error-<status|timeout|request> | axon-skip-<reason>. "" when AppLovin is off or
// the order is not a test in test mode (nothing to record). The event id is whop-<payment id>, already a tag.
export function axonOrderTag(result) {
  const r = result || {};
  if (r.skipped) return r.skipped === "disabled" || r.skipped === "not_test" ? "" : `axon-skip-${String(r.skipped).replace(/_/g, "-")}`;
  if (r.status >= 200 && r.status < 300) return "axon-sent";
  if (r.status) return `axon-error-${r.status}`;
  if (r.error === "timeout") return "axon-error-timeout";
  return r.error ? "axon-error-request" : "";
}
