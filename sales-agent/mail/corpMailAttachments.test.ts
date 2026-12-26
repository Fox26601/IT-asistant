import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import nodemailer from "nodemailer";
import { config } from "../config/env.js";
import {
  sendCorpMail,
  validateCorpMailAttachments,
  decodeCorpMailAttachments,
} from "./corpMail.js";
import {
  RESUME_PDF_FILENAME,
  RESUME_PDF_SHA256,
  RESUME_PDF_SIZE,
  ResumePdfError,
  assertResumePdf,
  downloadResumePdf,
  loadPdfAttachmentFromPath,
  setResumePdfFetch,
  sha256Hex,
} from "./resumePdf.js";
import { createWebApp } from "../shared/http/webApp.js";

const GMAIL_FROM = "danila.foxman@gmail.com";
const DUMMY_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "utf8");

type SentMail = {
  from: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
};

async function withSmtpMock<T>(
  fn: (sent: SentMail[]) => Promise<T>
): Promise<T> {
  const saved = { ...config };
  const sent: SentMail[] = [];
  const original = nodemailer.createTransport;
  Object.assign(config, {
    resendApiKey: "",
    mailFrom: "",
    smtpHost: "smtp.test",
    smtpUser: "u",
    smtpPassword: "p",
    smtpFrom: GMAIL_FROM,
  });
  (nodemailer as { createTransport: unknown }).createTransport = () => ({
    sendMail: async (m: SentMail) => {
      sent.push(m);
      return { messageId: "id" };
    },
  });
  try {
    return await fn(sent);
  } finally {
    (nodemailer as { createTransport: unknown }).createTransport = original;
    Object.assign(config, saved);
  }
}

async function canonicalResume(): Promise<Buffer> {
  return downloadResumePdf();
}

test("canonical resume PDF matches the expected size, header, and hash", async () => {
  const pdf = await canonicalResume();
  assert.equal(pdf.length, RESUME_PDF_SIZE);
  assert.equal(pdf.subarray(0, 8).toString("latin1"), "%PDF-1.3");
  assert.equal(sha256Hex(pdf), RESUME_PDF_SHA256);
  assertResumePdf(pdf);
});

test("SMTP send includes a PDF attachment in the outbound message", async () => {
  const pdf = await canonicalResume();
  await withSmtpMock(async (sent) => {
    await sendCorpMail({
      to: "jobs@example.test",
      subject: "Application",
      text: "Please find the resume attached.",
      attachments: [
        {
          filename: RESUME_PDF_FILENAME,
          content: pdf,
          contentType: "application/pdf",
        },
      ],
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].from, GMAIL_FROM);
    assert.equal(sent[0].attachments?.length, 1);
    assert.equal(sent[0].attachments?.[0].filename, RESUME_PDF_FILENAME);
    assert.equal(sent[0].attachments?.[0].contentType, "application/pdf");
    assert.ok(Buffer.isBuffer(sent[0].attachments?.[0].content));
    assert.equal(sent[0].attachments?.[0].content.length, RESUME_PDF_SIZE);
    assert.equal(sha256Hex(sent[0].attachments![0].content), RESUME_PDF_SHA256);
  });
});

test("SMTP send includes a generic PDF attachment", async () => {
  await withSmtpMock(async (sent) => {
    await sendCorpMail({
      to: "jobs@example.test",
      subject: "Application",
      text: "Attached.",
      attachments: [
        { filename: "note.pdf", content: DUMMY_PDF, contentType: "application/pdf" },
      ],
    });
    assert.equal(sent[0].attachments?.[0].filename, "note.pdf");
    assert.equal(sent[0].attachments?.[0].content.equals(DUMMY_PDF), true);
  });
});

test("missing attachment content is not sent as if attached", async () => {
  await withSmtpMock(async (sent) => {
    await assert.rejects(
      () =>
        sendCorpMail({
          to: "jobs@example.test",
          subject: "Application",
          text: "Attached.",
          attachments: [
            {
              filename: RESUME_PDF_FILENAME,
              content: Buffer.alloc(0),
              contentType: "application/pdf",
            },
          ],
        }),
      /attachment_missing/
    );
    assert.equal(sent.length, 0);
  });
});

test("non-PDF attachment is not sent as if attached", async () => {
  await withSmtpMock(async (sent) => {
    await assert.rejects(
      () =>
        sendCorpMail({
          to: "jobs@example.test",
          subject: "Application",
          text: "Attached.",
          attachments: [
            {
              filename: "note.pdf",
              content: Buffer.from("this is not a pdf", "utf8"),
              contentType: "application/pdf",
            },
          ],
        }),
      /attachment_not_pdf/
    );
    assert.equal(sent.length, 0);
  });
});

test("resume filename with the wrong bytes is rejected", async () => {
  await withSmtpMock(async (sent) => {
    await assert.rejects(
      () =>
        sendCorpMail({
          to: "jobs@example.test",
          subject: "Application",
          text: "Attached.",
          attachments: [
            {
              filename: RESUME_PDF_FILENAME,
              content: DUMMY_PDF,
              contentType: "application/pdf",
            },
          ],
        }),
      /resume_pdf_not_pdf|resume_pdf_invalid/
    );
    assert.equal(sent.length, 0);
  });
});

test("missing local PDF path is refused", async () => {
  await assert.rejects(
    () => loadPdfAttachmentFromPath("/tmp/does-not-exist-Daniil_Gorlov_CV.pdf"),
    (err: unknown) => err instanceof ResumePdfError && err.code === "resume_pdf_missing"
  );
});

test("non-PDF local file is refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "corp-mail-"));
  const path = join(dir, "note.pdf");
  try {
    await writeFile(path, "plain text, not a pdf");
    await assert.rejects(
      () => loadPdfAttachmentFromPath(path),
      (err: unknown) => err instanceof ResumePdfError && err.code === "resume_pdf_not_pdf"
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("download rejects a response that is not the canonical PDF", async () => {
  await assert.rejects(
    () =>
      downloadResumePdf(async () =>
        new Response("not a pdf", { status: 200, headers: { "content-type": "text/plain" } })
      ),
    (err: unknown) => err instanceof ResumePdfError && err.code === "resume_pdf_not_pdf"
  );
  await assert.rejects(
    () =>
      downloadResumePdf(async () =>
        new Response(new Uint8Array(DUMMY_PDF), { status: 200, headers: { "content-type": "application/pdf" } })
      ),
    (err: unknown) =>
      err instanceof ResumePdfError &&
      (err.code === "resume_pdf_not_pdf" || err.code === "resume_pdf_invalid")
  );
});

test("validateCorpMailAttachments accepts the canonical resume and rejects empty content", async () => {
  const pdf = await canonicalResume();
  assert.equal(
    validateCorpMailAttachments([
      { filename: RESUME_PDF_FILENAME, content: pdf, contentType: "application/pdf" },
    ]),
    null
  );
  assert.equal(
    validateCorpMailAttachments([
      { filename: RESUME_PDF_FILENAME, content: Buffer.alloc(0) },
    ]),
    "attachment_missing"
  );
});

test("decodeCorpMailAttachments refuses missing base64 content", () => {
  const decoded = decodeCorpMailAttachments([{ filename: "note.pdf" }]);
  assert.deepEqual(decoded, { ok: false, error: "invalid_attachments" });
  const empty = decodeCorpMailAttachments([
    { filename: "note.pdf", contentBase64: "" },
  ]);
  assert.equal(empty.ok, false);
});

test("webhook attachResume sends the canonical PDF and refuses a bad download", async () => {
  const pdf = await canonicalResume();
  const saved = { ...config };
  const originalTransport = nodemailer.createTransport;
  const sent: SentMail[] = [];

  Object.assign(config, {
    webhookSecret: "test-webhook-secret-32chars-ok",
    resendApiKey: "",
    mailFrom: "",
    smtpHost: "smtp.test",
    smtpUser: "u",
    smtpPassword: "p",
    smtpFrom: GMAIL_FROM,
  });
  (nodemailer as { createTransport: unknown }).createTransport = () => ({
    sendMail: async (m: SentMail) => {
      sent.push(m);
      return { messageId: "webhook-id" };
    },
  });

  const app = createWebApp();
  const headers = {
    "content-type": "application/json",
    "x-webhook-secret": "test-webhook-secret-32chars-ok",
  };

  try {
    setResumePdfFetch(async () =>
      new Response(new Uint8Array(pdf), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      })
    );

    const ok = await app.request("/webhooks/corp-mail", {
      method: "POST",
      headers,
      body: JSON.stringify({
        to: "jobs@example.test",
        subject: "Application",
        text: "Please find the resume attached.",
        confirm: "SEND",
        attachResume: true,
      }),
    });
    assert.equal(ok.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].attachments?.[0].filename, RESUME_PDF_FILENAME);
    assert.equal(sha256Hex(sent[0].attachments![0].content), RESUME_PDF_SHA256);

    sent.length = 0;
    setResumePdfFetch(async () => new Response("nope", { status: 200 }));

    const bad = await app.request("/webhooks/corp-mail", {
      method: "POST",
      headers,
      body: JSON.stringify({
        to: "jobs@example.test",
        subject: "Application",
        text: "Please find the resume attached.",
        confirm: "SEND",
        attachResume: true,
      }),
    });
    assert.equal(bad.status, 400);
    const badBody = (await bad.json()) as { error?: string };
    assert.equal(badBody.error, "resume_pdf_not_pdf");
    assert.equal(sent.length, 0);
  } finally {
    setResumePdfFetch(null);
    (nodemailer as { createTransport: unknown }).createTransport = originalTransport;
    Object.assign(config, saved);
  }
});
