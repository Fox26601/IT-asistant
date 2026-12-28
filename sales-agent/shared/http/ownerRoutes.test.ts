import assert from "node:assert/strict";
import { test } from "node:test";

process.env.TELEGRAM_BOT_TOKEN = "123456:TEST";
process.env.GEMINI_API_KEY = "test-key";
process.env.OWNER_NOTIFY_WEBHOOK_SECRET = "test-owner-notify-secret-0123456789";
process.env.CRON_SECRET = "";
delete process.env.RENDER_DEPLOY_WEBHOOK_SECRET;

const { createServerApp } = await import("./serverApp.js");
const { authorizeCronStrict } = await import("../security/webhookAuth.js");

const app = createServerApp();

test("owner cron routes refuse requests when CRON_SECRET is unset, even with the platform header", async () => {
  for (const path of ["/cron/owner-digest", "/cron/owner-stuck", "/cron/rebuild-followups"]) {
    const res = await app.request(path, { headers: { "x-vercel-cron": "1" } });
    assert.equal(res.status, 401, path);
  }
});

test("strict cron auth needs the exact bearer secret", () => {
  const req = (auth?: string) => ({
    req: { header: (n: string) => (n === "authorization" ? auth : undefined), query: () => undefined },
  });
  assert.equal(authorizeCronStrict(req("Bearer abc"), "abc"), true);
  assert.equal(authorizeCronStrict(req("Bearer abd"), "abc"), false);
  assert.equal(authorizeCronStrict(req(undefined), "abc"), false);
  assert.equal(authorizeCronStrict(req("Bearer "), ""), false);
});

test("owner-event webhook rejects unsigned and wrongly signed requests before any side effect", async () => {
  const body = JSON.stringify({ event_id: "e1", type: "payment.paid", severity: "info", occurred_at: "", data: {} });
  const unsigned = await app.request("/webhooks/owner-event", { method: "POST", body });
  assert.equal(unsigned.status, 401);
  const bad = await app.request("/webhooks/owner-event", {
    method: "POST",
    body,
    headers: {
      "x-owner-timestamp": String(Math.floor(Date.now() / 1000)),
      "x-owner-signature": "00".repeat(32),
    },
  });
  assert.equal(bad.status, 401);
});

test("render-deploy webhook fails closed without its secret", async () => {
  const res = await app.request("/webhooks/render-deploy", { method: "POST", body: "{}" });
  assert.equal(res.status, 503);
});
