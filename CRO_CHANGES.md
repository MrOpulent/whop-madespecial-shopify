# CRO changes to madespecial.store, 27–28 Nov 2026

Written for Dishant. Everything here was made by the CRO agent ("Conversion | CRO & AOV") through the Shopify connector, on owner approval. This PR adds the live files at their theme paths under `theme/` plus this document. **Nothing in this PR changes Shopify. Please review and merge it yourself; the CRO agent will not merge it.**

- Store: madespecial.store (admin store `0muhvz-sr`)
- Live theme: **190039490742** ("6-inch L preview (copy of AR Final, 27 Nov)", role MAIN)
- Times are Asia/Dubai (UTC+4) unless marked Z.
- Every file in `theme/` that this PR adds or changes was md5-checked against the live theme. The first 18 were checked on 28 Nov 2026 ~21:30 Dubai (live theme `updatedAt` 2026-11-28T14:56:03Z). The 6 Pocket ATC files were checked at go-live (~21:33 Dubai, theme commit `de1256c`). All 24 match the live theme.

## What is already in `main` and what this PR adds

- `main` (PR #15, "Add live MadeSpecial theme snapshot (27 Nov 2026)") already contains the live theme as of 27 Nov 22:10 Dubai. That includes the green #0E2A1B redesign, the `?view=ms` collection page, the Pocket/Pro/Plus PDP edits, `ms-pdp-compare`, `ms-pdp-names`, `ms-promo` and the 6-inch page.
- This PR adds the six changes made **after** that snapshot, all on 28 Nov. They are the only live theme files whose `updatedAt` is later than the snapshot: 23 new files and one edited file (`layout/theme.liquid`).
- Three small admin-side changes are not theme files and cannot be in git: the template suffix on three products (see Changes 1, 2 and 5).

## Change summary

| # | Change | Live? | Shopify theme commit | Date (Dubai) | Files |
|---|---|---|---|---|---|
| 1 | Pro Drum (6-inch) ATC page | **Live** | `cf4a716` | 28 Nov ~12:05 | 6 new |
| 2 | Plus Drum (10-inch XL) ATC page | **Live** | `d962475` | 28 Nov ~12:49–12:57 | 6 new + `layout/theme.liquid` edit |
| 2b | Plus gallery: gift-box photo first | **Live** | `8b4267a` | 28 Nov ~13:01–13:03 | `snippets/rainsong10atc-gallery.liquid` |
| 3 | New collections page `?view=mscoll` | **Live** | `30d4833` | 28 Nov ~16:44–16:49 | 5 new |
| 4 | mscoll banner "Black Friday: save up to 40%" | **Live** | `f284d9f` | 28 Nov ~18:54–18:57 | `sections/mscoll-page.liquid` |
| 5 | Pocket (4-inch) ATC page, CCA-27 | **Live** | `de1256c` | 28 Nov ~21:33 | 6 new |

Never published: connector commit **`f860704`** (the 6-inch L launch attempt). Shopify refused it with `changed_on_shopify` because it held stale copies of `base.css`, `collection.json`, `product.rainsong.json`, `product.xxl-premium.json` and `rainsong-info.liquid`. **Do not publish it.** Its useful parts reached live by other routes and are already in `main` (PR #14 and #15).

Files this agent deliberately never wrote: `assets/base.css`, `templates/collection.json`, `templates/product.rainsong.json`, `templates/product.xxl-premium.json`, `snippets/rainsong-info.liquid`.

---

## 1. Pro Drum (6-inch) ATC page. LIVE

- **What:** a new product template, `rainsong-6inch-atc`, for the Pro Drum. 2-pack "Keep one, give one" is preselected (order 2/3/4/1), real Judge.me store rating first (hidden under 10 reviews or under 4.0), five real customer videos under the buy box, a US delivery window under the button, and sticky bar copy. Prices, compare-at, Kaching bundles, apps and Whop are untouched.
- **Why:** the Pro page converted at 2.37% ATC against 4.34% on the old Pocket page. The gap audit and test plan are in the CRO agent's notes (`pro-atc/audit.md`, `test-plan.md`).
- **Owner approval:** t193u, "Switch it live".
- **Theme commit:** `cf4a716` (live, then `theme_publish`). 6 new files, all new names; nothing shared was edited.
- **Files:**
  - `theme/sections/rainsong6atc-page.liquid`
  - `theme/sections/rainsong6atc-proof.liquid`
  - `theme/snippets/rainsong6atc-after.liquid`
  - `theme/snippets/rainsong6atc-gallery.liquid`
  - `theme/snippets/rainsong6atc-info.liquid`
  - `theme/templates/product.rainsong-6inch-atc.json`
- **Non-theme change:** product `15516011856054` (Pro Drum) `templateSuffix` changed from `rainsong-6inch` to `rainsong-6inch-atc`. This lives in Shopify only. If you rebuild the store from git, set it again.
- **Rollback (about 1 minute):** `productUpdate(product:{id:"gid://shopify/Product/15516011856054", templateSuffix:"rainsong-6inch"})`, or Admin > Products > Pro drum > Theme template > `rainsong-6inch`. The six files are inert without the suffix and can stay.

## 2. Plus Drum (10-inch XL) ATC page. LIVE

- **What:** a new product template, `rainsong-plus-atc`, for the Plus Drum (product `15490220327094`, $179.99 / 2 for $299.99 / 3 for $359.99 / 4 for $419.99 via Kaching). Same levers as the Pro page: 2-pack preselected, real rating, customer videos, delivery window ("7 extras worth $100").
- **Owner approval:** "Switch the 10-inch page live fully".
- **Theme commit:** `d962475`. 7 files awaited publish.
- **Files:**
  - `theme/sections/rainsong10atc-page.liquid`
  - `theme/sections/rainsong10atc-proof.liquid`
  - `theme/snippets/rainsong10atc-after.liquid`
  - `theme/snippets/rainsong10atc-gallery.liquid` (see 2b)
  - `theme/snippets/rainsong10atc-info.liquid`
  - `theme/templates/product.rainsong-plus-atc.json`
  - `theme/layout/theme.liquid` (**existing file, one-line edit**)
- **The one edit to an existing file**, `layout/theme.liquid` line 155 (the SEO snippet condition):
  ```diff
  -    {% if template.suffix == 'rainsong' %}
  +    {% if template.suffix == 'rainsong' or template.suffix == 'rainsong-plus-atc' %}
  ```
  Before md5 `360b2f6d…` (this is what `main` has), after md5 `e3e47018…` (live). The diff is also in `docs/cro-changes/rollback/layout__theme.liquid.plus-atc.diff`.
- **Non-theme change:** product `15490220327094` `templateSuffix` changed from `rainsong` to `rainsong-plus-atc`.
- **Rollback (about 1 minute):** `productUpdate(product:{id:"gid://shopify/Product/15490220327094", templateSuffix:"rainsong"})`. The new files can stay unused. Reverting the `theme.liquid` condition is optional and safe to skip.

### 2b. Plus gallery: gift-box image first. LIVE

- **Owner approval:** "Use the teal gift-box image as the first image".
- **Theme commit:** `8b4267a`. Only `snippets/rainsong10atc-gallery.liquid` changed (md5 `55795423…` to `3c8c7f7a…`). The first image is now `rainsong-hero-gift-box.jpg` (preloaded, not lazy). Product media order was not changed. Note: that photo looks AI-generated and no real 10-inch gift-box photo exists; the owner chose it anyway.
- **Rollback:** restore `snippets/rainsong10atc-gallery.liquid` from `docs/cro-changes/rollback/snippets__rainsong10atc-gallery.liquid.d962475-before-giftfirst`, commit, publish that one file.

## 3. New collections page `?view=mscoll`. LIVE

- **What:** a second collections page (Pocket, Plus, Pro cards with 2-pack and 4-pack quick-add) to A/B against the original `?view=ms`. Quick add reads the Kaching bundle settings from each product page, then POSTs `/cart/add.js` with `properties.__kaching_bundles`. It falls back to a link to the product page if that fails.
- **Owner approval:** "Yeah make this into its own new page."
- **Theme commit:** `30d4833` (live theme was already MAIN, then `theme_publish` of the 5 new files). 5 new files, nothing existing edited.
- **Files:**
  - `theme/sections/mscoll-page.liquid`
  - `theme/snippets/mscoll-card.liquid`
  - `theme/assets/mscoll.css`
  - `theme/assets/mscoll.js`
  - `theme/templates/collection.mscoll.json`
- **URLs:** new https://madespecial.store/collections/all?view=mscoll. Original (unchanged) https://madespecial.store/collections/all?view=ms.
- **Rollback:**
  1. Instant: in RedTrack, send 100% of the rotation to `...?view=ms`, keeping UTMs and click IDs.
  2. Optional: delete or rename `templates/collection.mscoll.json` on the live theme so `?view=mscoll` stops resolving. The other four files can stay. Commit and publish that one deletion.
  3. Do not revert product templates or prices.

## 4. mscoll banner, "Black Friday: save up to 40%". LIVE

- **What:** the mscoll header kicker and sticky offer bar now read "Black Friday: save up to 40%" with a smaller "when you buy 4". It matches the Black Friday ads and the original page. The percentage is computed from the same 4-pack totals the cards print and is capped at 40% (Plus 4-pack is just over 40%). Non-USD markets fall back to "Black Friday" / "Free shipping on every order" with no percentage.
- **Owner approval:** t222u, "Yes change it to keep the messaging consistent."
- **Theme commit:** `f284d9f`. Only `sections/mscoll-page.liquid` changed (md5 `b5c15c79…` to `40d48613…`).
- **File:** `theme/sections/mscoll-page.liquid` (this PR carries the **current** version).
- **Rollback:** write `docs/cro-changes/rollback/sections__mscoll-page.liquid.30d4833-before-banner` back to `sections/mscoll-page.liquid` on the live theme, commit, publish that one file.

## 5. Pocket (4-inch) ATC page. LIVE

- **What:** a new product template, `rainsong-4inch-atc`, for the Pocket Drum (4-inch). 2-pack "One for you, one to give" is preselected (order 2/3/4/1) at $79.99; the 1-pack is $49.99 and the 4-pack is $139.99. Real Judge.me product rating first (4.9 from 27 reviews; falls back to the store rating; hidden under 10 reviews or under 4.0). Outcome headline "Set it outside. The rain plays it." Three benefits, including "No music skills needed. Tap any note with the included mallet, or let the rain play it." A US delivery window and a real verified Judge.me quote (Peggy F.) under the button. Customer videos sit under the buy box. Sticky bar shows earlier on phones. No bonus accessories are claimed. Prices, compare-at, Kaching bundles, apps, Whop and tracking are untouched. The existing `templates/product.rainsong-4inch.json` was not overwritten.
- **Why:** the live Pocket page had the 1-pack preselected, which was a regression from the old 9-note page that held 4.34–4.70% ATC. The same ATC levers used on Pro and Plus were applied, with gift/multi-pack positioning at this lower price.
- **Owner approval:** t226u, "Make the pages you made for the pocket drum and the 10 inch drum live" (the 10-inch page was already live).
- **Theme commit:** `de1256c` (`de1256cd7b90908391137f44481f27f9dc7d2638`, live, then `theme_publish`). Awaiting-publish list was exactly these 6 new namespaced files:
  1. `theme/sections/rainsong4atc-page.liquid` md5 `1c088ad689fb0969fe040cd78e47e22c`
  2. `theme/sections/rainsong4atc-proof.liquid` md5 `93c3f8ed7064c7bd24b421d248f9ddc0`
  3. `theme/snippets/rainsong4atc-after.liquid` md5 `cf1326868d61b79ca5abd5030d8a82c2`
  4. `theme/snippets/rainsong4atc-gallery.liquid` md5 `3c275fdd1de3d74a7ded4649845d4fcb`
  5. `theme/snippets/rainsong4atc-info.liquid` md5 `41555fe171efb9f572183f4b497a777c`
  6. `theme/templates/product.rainsong-4inch-atc.json` md5 `adfa7d21d4bffe8c15cc870b93ce7f77`
- **Product suffix:** product 15423518245046 (`steel-tongue-rain-drum-4-inch`) `templateSuffix`: **rainsong-4inch → rainsong-4inch-atc**.
- **Preview theme 190059315382 was not published.** Connector commit `f860704` was not published. Protected files were unchanged.
- **Rollback:** set the product template suffix back to `rainsong-4inch` (Admin > Products > Pocket drum > Theme template, or `productUpdate` with `templateSuffix: "rainsong-4inch"`). Instant. The 6 new files can stay in the theme; they are unused without the suffix.

---

## Tracking notes (collections test)

- **RedTrack runs a 50/50 rotation** between lander A `https://madespecial.store/collections/all?view=ms` (control) and lander B `https://madespecial.store/collections/all?view=mscoll`. The 8 Black Friday ads (BF01–BF08) go to that rotation, with no `preview_theme_id`.
- **Click ID:** pass it as **`rtkcid={clickid}`**. Nothing is dropped on either lander, and it matches the existing offer #111. `rtkclickid` is fragile: on `ms` it loses the click at the step into the product page, and everywhere it skips RedTrack's page events.
- **Known gap, not fixed yet:** the `ms` card links drop `clickid` and `sub*`. The CRO agent offered a fix; it needs the owner's explicit go-ahead ("fix the ms links"). This PR does not change `ms`.
- **Add-to-cart events:** both landers use the existing theme hook in `layout/theme.liquid` (it wraps `fetch` for `/cart/add.js`) and the RedTrack `AddToCart` postback. Compare **event counts**, not value: Meta, GA4 and Google Ads report list price (e.g. $99.98), while RedTrack and the axon custom event report the post-discount price (e.g. $80).
- **Pixel caveat:** both landers are collection views, not product ViewContent, so AppLovin/Meta see a different page-view event than on product landings. No synthetic product view was added.
- **Read of the test:** RedTrack ATC events ÷ lander visits, per lander. CPA guardrail under $86. Rollback is 100% to lander A.
- Pre-existing gaps (not caused by these changes): TikTok fires only on the checkout domain, Snap has no ADD_CART, the Whop `add_to_cart` has no value, Triple Whale makes no storefront call.

## Checks done on each go-live

Headful Chrome at 390 px and 1440 px, trackers blocked, carts cleared, no payment taken. Pro: live page serves the new template, 2-pack $159.99 preselected. Plus: 2-pack preselected at $299.99, Kaching bundle property present, cart drawer opens, checkout reached at `checkout.madespecial.store` (Whop) and stopped at the contact form. Pocket: live page serves the new template at `/products/steel-tongue-rain-drum-4-inch` (HTTP 200, theme 190039490742), 2-pack $79.99 preselected, 1-pack $49.99 and 4-pack $139.99 shown, third benefit line present, cart drawer opens with 2 drums at $79.99 and the Kaching property, checkout reached at `checkout.madespecial.store` and stopped at the contact form. mscoll Pocket quick-add still adds the 2-pack; the `?view=ms` Pocket card still links to the live product URL with no `preview_theme_id`. mscoll: all 12 pack/color add cases pass at 390 px, no horizontal overflow, original `?view=ms` unchanged. Protected files' md5s were unchanged after every publish.

## What Dishant needs to do

1. Review this PR (files under `theme/` are byte-identical to live; confirm with `md5sum` against Admin > Themes > Edit code if you like).
2. Merge into `main` yourself. Merging does **not** deploy the Shopify theme.
3. If you ever re-upload the theme from git, include the three product template suffixes from Changes 1, 2 and 5, and keep the five protected files out of any partial upload.
4. The repo's `theme/` snapshot is still missing 42 files the connector could not export (see `theme/MISSING-FILES.txt`), and a few JSON files in the 27 Nov snapshot do not match live byte-for-byte (for example `templates/product.usa-evelyn.json`, `templates/product.usa-maria.json`, `config/settings_data.json`, and many locale and template JSON files, most last changed 27 Nov 09:40Z). These were not changed by the changes above. A fresh Download theme file zip from Shopify would settle both.
