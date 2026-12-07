import assert from "node:assert/strict";
import { test } from "node:test";
import { axonOrderTag } from "../lib/axon-capi.js";

test("AppLovin send result becomes one order tag", () => {
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", status: 200, error: "" }), "axon-sent");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", status: 401, error: "unauthorized" }), "axon-error-401");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", error: "timeout" }), "axon-error-timeout");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", error: "request_failed" }), "axon-error-request");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", skipped: "below_min" }), "axon-skip-below-min");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", skipped: "no_click" }), "axon-skip-no-click");
  assert.equal(axonOrderTag({ eventId: "whop-pay_1", skipped: "test_order" }), "axon-skip-test-order");
  // nothing to record: AppLovin off, not a test order in test mode, or the send threw (guard)
  assert.equal(axonOrderTag({ skipped: "disabled" }), "");
  assert.equal(axonOrderTag({ skipped: "not_test" }), "");
  assert.equal(axonOrderTag(null), "");
});
