import assert from "node:assert/strict";
import test from "node:test";
import { clientIpFromHeaders, normalizeClientIp } from "./clientIp.js";

test("normalizeClientIp accepts v4/v6 and strips junk", () => {
  assert.equal(normalizeClientIp(" 154.83.11.38 "), "154.83.11.38");
  assert.equal(normalizeClientIp("[2001:db8::1]"), "2001:db8::1");
  assert.equal(normalizeClientIp("154.83.11.38:443"), "154.83.11.38");
  assert.equal(normalizeClientIp("unknown"), "");
  assert.equal(normalizeClientIp("not-an-ip"), "");
});

test("clientIpFromHeaders prefers CF then real-ip then XFF", () => {
  assert.equal(
    clientIpFromHeaders((n) =>
      n === "cf-connecting-ip"
        ? "195.86.199.29"
        : n === "x-forwarded-for"
          ? "1.1.1.1"
          : undefined
    ),
    "195.86.199.29"
  );
  assert.equal(
    clientIpFromHeaders((n) =>
      n === "x-forwarded-for" ? "154.83.11.38, 10.0.0.1" : undefined
    ),
    "154.83.11.38"
  );
});
