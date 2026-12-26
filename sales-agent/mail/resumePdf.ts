/**
 * Canonical resume PDF used for job-application corp-mail attachments.
 * A download or file that is not this exact PDF is rejected.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

export const RESUME_PDF_FILENAME = "Daniil_Gorlov_CV.pdf";
export const RESUME_PDF_URL =
  "https://cvgorlov.vercel.app/resume/Daniil_Gorlov_CV.pdf";
export const RESUME_PDF_SIZE = 205940;
export const RESUME_PDF_SHA256 =
  "5da86fdc10200fecdd1b7e44cf75f6940a5a3c4c509e7ed869165c81a2b49d8a";
export const RESUME_PDF_MAGIC = "%PDF-1.3";

export type ResumePdfErrorCode =
  | "resume_pdf_missing"
  | "resume_pdf_not_pdf"
  | "resume_pdf_invalid"
  | "resume_pdf_download_failed";

export class ResumePdfError extends Error {
  readonly code: ResumePdfErrorCode;
  constructor(code: ResumePdfErrorCode, message: string) {
    super(message);
    this.name = "ResumePdfError";
    this.code = code;
  }
}

export function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function looksLikePdf(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-";
}

/** Throws unless buf is the canonical resume PDF (size, PDF 1.3 header, SHA-256). */
export function assertResumePdf(buf: Buffer): void {
  if (!buf.length) {
    throw new ResumePdfError("resume_pdf_missing", "resume PDF is empty");
  }
  if (!looksLikePdf(buf) || buf.subarray(0, 8).toString("latin1") !== RESUME_PDF_MAGIC) {
    throw new ResumePdfError("resume_pdf_not_pdf", "resume file is not the expected PDF");
  }
  if (buf.length !== RESUME_PDF_SIZE || sha256Hex(buf) !== RESUME_PDF_SHA256) {
    throw new ResumePdfError(
      "resume_pdf_invalid",
      "resume PDF does not match the canonical file"
    );
  }
}

export async function loadResumePdfFromPath(filePath: string): Promise<Buffer> {
  let buf: Buffer;
  try {
    buf = await readFile(filePath);
  } catch {
    throw new ResumePdfError("resume_pdf_missing", "resume PDF file is missing");
  }
  if (!buf.length) {
    throw new ResumePdfError("resume_pdf_missing", "resume PDF is empty");
  }
  assertResumePdf(buf);
  return buf;
}

/** Load a local PDF for corp-mail. Missing or non-PDF files throw; the resume name must match the canonical hash. */
export async function loadPdfAttachmentFromPath(filePath: string): Promise<{
  filename: string;
  content: Buffer;
  contentType: "application/pdf";
}> {
  const filename = basename(filePath);
  let buf: Buffer;
  try {
    buf = await readFile(filePath);
  } catch {
    throw new ResumePdfError("resume_pdf_missing", "attachment file is missing");
  }
  if (!buf.length) {
    throw new ResumePdfError("resume_pdf_missing", "attachment file is empty");
  }
  if (!looksLikePdf(buf)) {
    throw new ResumePdfError("resume_pdf_not_pdf", "attachment file is not a PDF");
  }
  if (filename === RESUME_PDF_FILENAME) {
    assertResumePdf(buf);
  }
  return { filename, content: buf, contentType: "application/pdf" };
}

let resumePdfFetch: typeof fetch = fetch;

/** Test hook so webhook tests can stub the resume download without replacing global fetch. */
export function setResumePdfFetch(fetchImpl: typeof fetch | null): void {
  resumePdfFetch = fetchImpl ?? fetch;
}

export async function downloadResumePdf(
  fetchImpl: typeof fetch = resumePdfFetch
): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetchImpl(RESUME_PDF_URL);
  } catch {
    throw new ResumePdfError(
      "resume_pdf_download_failed",
      "resume PDF download failed"
    );
  }
  if (!res.ok) {
    throw new ResumePdfError(
      "resume_pdf_download_failed",
      `resume PDF download failed (${res.status})`
    );
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) {
    throw new ResumePdfError("resume_pdf_missing", "resume PDF download was empty");
  }
  assertResumePdf(buf);
  return buf;
}
