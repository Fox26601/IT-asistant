import { cors } from "hono/cors";
import { config } from "../../config/env.js";

function allowedOrigins(): Set<string> {
  const set = new Set<string>();
  if (config.siteBaseUrl) set.add(config.siteBaseUrl.replace(/\/$/, ""));
  if (config.publicBaseUrl) set.add(config.publicBaseUrl.replace(/\/$/, ""));
  // Localhost only outside production (preview/dev).
  if (!config.isVercel || process.env.VERCEL_ENV !== "production") {
    set.add("http://localhost:3000");
    set.add("http://127.0.0.1:3000");
    set.add(`http://localhost:${config.port}`);
    set.add(`http://127.0.0.1:${config.port}`);
  }
  return set;
}

/**
 * Browser CORS for Mini App / public pages only.
 * Webhooks are server-to-server — do not allow x-webhook-secret from browsers
 * (XSS on the marketing origin must not be able to call agent webhooks).
 */
export function createCorsMiddleware() {
  const origins = allowedOrigins();
  return cors({
    origin: (origin) => {
      if (!origin) return "";
      return origins.has(origin.replace(/\/$/, "")) ? origin : "";
    },
    allowMethods: ["GET", "POST", "OPTIONS", "HEAD"],
    allowHeaders: ["Content-Type"],
    maxAge: 86400,
  });
}
