import test from "node:test";
import assert from "node:assert/strict";
import { buildOrderDetailView, buildOrdersView } from "./cardsView.js";
import { formatOrders } from "./digestFormat.js";
import { formatOwnerEvent, parseOwnerEvent } from "./eventFormat.js";
import { renderOwnerMiniAppHtml } from "./miniAppHtml.js";
import type { OwnerOrderDetail, OwnerOrderItem } from "./ownerApi.js";

test("order cards and lists mark is_test orders with TEST badge", () => {
  const testOrder: OwnerOrderItem = {
    kind: "payment",
    id: "11111111-1111-1111-1111-111111111111",
    ref: "pprec-sandbox-1234",
    status: "paid",
    label: "subscribe_recurring_checkout",
    amount_minor: 2999,
    currency: "USD",
    customer: "sb@example.com",
    is_test: true,
    created_at: "2026-12-04T20:00:00Z",
    updated_at: "2026-12-04T20:00:00Z",
  };
  const liveOrder: OwnerOrderItem = {
    ...testOrder,
    id: "22222222-2222-2222-2222-222222222222",
    ref: "np-live-5678",
    is_test: false,
  };

  const view = buildOrdersView({
    kind: "all",
    status: "all",
    page: 0,
    items: [testOrder, liveOrder],
    publicBaseUrl: "",
  });
  assert.ok(view.text.includes("<code>TEST</code>"));

  const detail: OwnerOrderDetail = { ...testOrder, facts: { processor: "paypal" } };
  const detailView = buildOrderDetailView({
    order: detail,
    backCb: "ov:o:a:a:0",
    refreshCb: "ov:od:p:1:aa0",
    assistantEnabled: false,
    publicBaseUrl: "",
  });
  assert.ok(detailView.text.includes("TEST (sandbox"));

  const plain = formatOrders("Заказы", [testOrder, liveOrder]);
  assert.ok(plain.includes("[TEST]"));
});

test("owner events mark is_test payments with [TEST]", () => {
  const ev = parseOwnerEvent({
    event_id: "evt-sb-1",
    type: "payment.paid",
    severity: "info",
    occurred_at: "2026-12-04T20:00:00Z",
    data: {
      kind: "subscription",
      amount_minor: 2999,
      currency: "USD",
      processor: "paypal",
      customer: "sb@example.com",
      payment_ref: "pprec-sb-1",
      is_test: true,
    },
  });
  assert.ok(ev);
  const text = formatOwnerEvent(ev);
  assert.ok(text.includes("[TEST]"));
});

test("mini app html renders TEST badge when is_test is true", () => {
  const html = renderOwnerMiniAppHtml();
  assert.ok(html.includes("o.is_test"));
  assert.ok(html.includes("it.is_test"));
  assert.ok(html.includes('"TEST"'));
});
