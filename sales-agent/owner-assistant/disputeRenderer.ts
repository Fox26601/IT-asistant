import { createHash, timingSafeEqual } from "node:crypto";
import { deflateSync } from "node:zlib";
import { config } from "../config/env.js";
import { redactSecrets } from "../shared/security/redact.js";

export type RenderEvidenceRequest = {
  dispute_id?: string;
  evidence_view_url?: string;
  unblur_frames?: boolean;
};

export type RenderedArtifact = {
  kind: "evidence_pdf" | "evidence_preview_png";
  filename: string;
  content_type: "application/pdf" | "image/png";
  data_base64: string;
  sha256: string;
  blurred: boolean;
};

export type RenderEvidenceResult = {
  status: number;
  body: Record<string, unknown>;
};

export type DisputeRendererDeps = {
  secret?: string;
  siteBaseUrl?: string;
  defaultUnblurFrames?: boolean;
  fetchImpl?: typeof fetch;
};

const EVIDENCE_PATH_RE = /^\/internal\/disputes\/[A-Za-z0-9_-]{1,120}\/evidence-view$/;

const FORBIDDEN_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateOrMetadataIp(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h) return true;
  if (FORBIDDEN_HOSTNAMES.has(h) || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function authorizeRendererSecret(providedRaw: string | undefined, expectedRaw: string): "ok" | "not_configured" | "unauthorized" {
  const expected = expectedRaw.trim();
  if (!expected) return "not_configured";
  const provided = (providedRaw ?? "").trim();
  if (!provided) return "unauthorized";
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return "unauthorized";
  return timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

/**
 * Strict SSRF allowlist: only signed `/internal/disputes/{id}/evidence-view` URLs
 * on `SITE_BASE_URL` origin are permitted; private/metadata/loopback/foreign/file URLs are rejected.
 */
export function validateEvidenceViewUrl(
  rawUrl: string | undefined,
  allowedSiteBaseUrl: string
): { ok: true; url: URL } | { ok: false; error: "forbidden_url"; reason: string } {
  const candidate = (rawUrl ?? "").trim();
  const baseStr = allowedSiteBaseUrl.trim().replace(/\/+$/, "");
  if (!candidate || !baseStr) {
    return { ok: false, error: "forbidden_url", reason: "missing_url_or_base" };
  }
  let target: URL;
  let allowed: URL;
  try {
    target = new URL(candidate);
    allowed = new URL(baseStr);
  } catch {
    return { ok: false, error: "forbidden_url", reason: "malformed_url" };
  }
  if (target.username || target.password) {
    return { ok: false, error: "forbidden_url", reason: "userinfo_forbidden" };
  }
  if (target.protocol !== "https:" && !(allowed.protocol === "http:" && target.protocol === "http:")) {
    return { ok: false, error: "forbidden_url", reason: "protocol_forbidden" };
  }
  if (target.origin !== allowed.origin) {
    return { ok: false, error: "forbidden_url", reason: "origin_mismatch" };
  }
  // Even if someone misconfigures base or tries IP literals, block private/metadata targets unless exact non-IP or test localhost origin matches.
  if (isPrivateOrMetadataIp(target.hostname) && target.hostname !== allowed.hostname) {
    return { ok: false, error: "forbidden_url", reason: "private_ip_forbidden" };
  }
  if (target.hostname === "169.254.169.254") {
    return { ok: false, error: "forbidden_url", reason: "metadata_ip_forbidden" };
  }
  if (!EVIDENCE_PATH_RE.test(target.pathname)) {
    return { ok: false, error: "forbidden_url", reason: "path_not_allowed" };
  }
  const exp = target.searchParams.get("exp")?.trim() ?? "";
  const sig = target.searchParams.get("sig")?.trim() ?? "";
  if (!exp || !sig) {
    return { ok: false, error: "forbidden_url", reason: "missing_signature" };
  }
  return { ok: true, url: target };
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function pdfEscape(s: string): string {
  return s
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildEvidencePdf(lines: string[]): Buffer {
  const safeLines = lines.slice(0, 44).map((l) => pdfEscape(l.slice(0, 96)));
  const streamParts = ["BT", "/F1 10 Tf", "40 760 Td", "14 TL"];
  for (let i = 0; i < safeLines.length; i++) {
    if (i > 0) streamParts.push("T*");
    streamParts.push(`(${safeLines[i]}) Tj`);
  }
  streamParts.push("ET");
  const contentStream = streamParts.join("\n");

  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "ascii")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(body, "ascii"));
    body += o;
  }
  const xrefPos = Buffer.byteLength(body, "ascii");
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, "ascii");
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildSummaryPng(blurred: boolean): Buffer {
  const width = 320;
  const height = 180;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      const inHeader = y < 34;
      const inCard = x >= 16 && x < width - 16 && y >= 48 && y < height - 16;
      if (inHeader) {
        raw[px] = 24;
        raw[px + 1] = 24;
        raw[px + 2] = 36;
      } else if (inCard) {
        // Blurred cards use muted gray/slate checkerboard bars; unblurred uses light card.
        const checker = blurred && ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0);
        raw[px] = checker ? 203 : 241;
        raw[px + 1] = checker ? 213 : 245;
        raw[px + 2] = checker ? 225 : 249;
      } else {
        raw[px] = 248;
        raw[px + 1] = 250;
        raw[px + 2] = 252;
      }
    }
  }

  const idat = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function summarizePackLines(
  disputeId: string,
  blurred: boolean,
  pack: Record<string, unknown> | null,
  rawHtmlExcerpt: string
): string[] {
  const lines: string[] = [
    "DISPUTE EVIDENCE SUMMARY",
    `Dispute ID: ${disputeId}`,
    `Blurred Previews: ${blurred ? "TRUE (default privacy mask)" : "FALSE"}`,
  ];
  if (pack) {
    if (typeof pack.external_dispute_id === "string") lines.push(`External Dispute: ${pack.external_dispute_id}`);
    if (typeof pack.order_id === "string") lines.push(`Order ID: ${pack.order_id}`);
    if (typeof pack.processor === "string") lines.push(`Processor: ${pack.processor}`);
    if (typeof pack.reason === "string") lines.push(`Reason: ${pack.reason}`);
    if (typeof pack.customer_masked === "string") lines.push(`Customer (masked): ${pack.customer_masked}`);
    if (typeof pack.amount_minor === "number" && typeof pack.currency === "string") {
      lines.push(`Amount: ${(pack.amount_minor / 100).toFixed(2)} ${pack.currency}`);
    }
    const receipt = pack.receipt as Record<string, unknown> | undefined;
    if (receipt) {
      lines.push(`Payment Status: ${String(receipt.payment_status ?? "")}`);
      lines.push(`ToS Accepted: ${String(Boolean(receipt.tos_accepted))}`);
    }
    const delivery = pack.delivery as Record<string, unknown> | undefined;
    if (delivery) {
      lines.push(`Delivery Category: ${String(delivery.category ?? "")}`);
      if (typeof delivery.summary === "string" && delivery.summary) {
        lines.push(`Delivery Summary: ${delivery.summary}`);
      }
    }
    if (Array.isArray(pack.access_events)) {
      lines.push(`Access Events Count: ${pack.access_events.length}`);
    }
    if (Array.isArray(pack.chat_excerpts)) {
      lines.push(`Chat Excerpts Count: ${pack.chat_excerpts.length}`);
    }
    if (typeof pack.policy_summary === "string" && pack.policy_summary) {
      lines.push(`Policy: ${pack.policy_summary}`);
    }
  } else if (rawHtmlExcerpt) {
    lines.push("Source: HTML evidence view");
    lines.push(rawHtmlExcerpt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180));
  }
  return lines.map((l) => redactSecrets(l));
}

export async function renderDisputeEvidence(
  input: {
    secretHeader: string | undefined;
    body: RenderEvidenceRequest;
  },
  deps: DisputeRendererDeps = {}
): Promise<RenderEvidenceResult> {
  const auth = authorizeRendererSecret(
    input.secretHeader,
    deps.secret ?? config.evidenceRendererSecret
  );
  if (auth === "not_configured") {
    return { status: 503, body: { ok: false, error: "not_configured" } };
  }
  if (auth === "unauthorized") {
    return { status: 401, body: { ok: false, error: "unauthorized" } };
  }

  const disputeId = (input.body.dispute_id ?? "").trim();
  const siteBaseUrl = deps.siteBaseUrl ?? config.siteBaseUrl;
  const urlCheck = validateEvidenceViewUrl(input.body.evidence_view_url, siteBaseUrl);
  if (!urlCheck.ok) {
    return {
      status: 400,
      body: { ok: false, error: urlCheck.error, reason: urlCheck.reason },
    };
  }
  if (!disputeId) {
    return { status: 400, body: { ok: false, error: "dispute_id_required" } };
  }

  // Enforce default blur unless explicitly overridden to true.
  const allowUnblur =
    typeof input.body.unblur_frames === "boolean"
      ? input.body.unblur_frames
      : (deps.defaultUnblurFrames ?? config.disputeEvidenceUnblurFrames);
  const blurred = !allowUnblur;

  const fetchImpl = deps.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(urlCheck.url.toString(), {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json, text/html;q=0.9" },
      signal: AbortSignal.timeout(12_000),
    });
  } catch (err) {
    console.warn("[disputeRenderer] fetch failed", redactSecrets(err));
    return { status: 502, body: { ok: false, error: "evidence_fetch_failed" } };
  }

  if (!res.ok) {
    return {
      status: 502,
      body: { ok: false, error: "evidence_view_upstream", upstream_status: res.status },
    };
  }

  const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
  const rawBody = await res.text();
  let pack: Record<string, unknown> | null = null;
  if (ctype.includes("application/json") || rawBody.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawBody) as { pack?: Record<string, unknown> };
      pack = parsed?.pack && typeof parsed.pack === "object" ? parsed.pack : null;
    } catch {
      pack = null;
    }
  }

  const pdfBuf = buildEvidencePdf(summarizePackLines(disputeId, blurred, pack, rawBody));
  const pngBuf = buildSummaryPng(blurred);

  const artifacts: RenderedArtifact[] = [
    {
      kind: "evidence_pdf",
      filename: `dispute-${disputeId.slice(0, 12)}-evidence.pdf`,
      content_type: "application/pdf",
      data_base64: pdfBuf.toString("base64"),
      sha256: sha256Hex(pdfBuf),
      blurred,
    },
    {
      kind: "evidence_preview_png",
      filename: `dispute-${disputeId.slice(0, 12)}-preview.png`,
      content_type: "image/png",
      data_base64: pngBuf.toString("base64"),
      sha256: sha256Hex(pngBuf),
      blurred,
    },
  ];

  return {
    status: 200,
    body: { ok: true, artifacts },
  };
}
