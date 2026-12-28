import { randomBytes } from "node:crypto";
import type { MailboxId } from "../mail/corpMail.js";
import { mailContentHash } from "../mail/ownerMailGovernance.js";
import { ensureSchema, getSql } from "../shared/db/pg.js";

export type MailDraftStatus = "draft" | "sending" | "sent" | "failed" | "cancelled";
export type RecipientKind = "customer" | "external";

export type MailDraft = {
  id: string;
  ownerId: string;
  mailbox: MailboxId;
  to: string;
  recipientKind: RecipientKind;
  orderKind?: string;
  orderId?: string;
  subject: string;
  body: string;
  contentHash: string;
  externalAck: boolean;
  defaultAck: boolean;
  status: MailDraftStatus;
  errorCode?: string;
  createdAt: number;
  expiresAt: number;
};

export const MAIL_DRAFT_TTL_MS = 24 * 3_600_000;

export function newDraftId(): string {
  return randomBytes(9).toString("base64url");
}

/** Hash of exactly what would be sent, recomputed from the draft fields. */
export function draftHash(d: Pick<MailDraft, "mailbox" | "to" | "subject" | "body">): string {
  return mailContentHash(d.mailbox, d.to, d.subject, d.body);
}

export function draftIntact(d: MailDraft): boolean {
  return draftHash(d) === d.contentHash;
}

/** Acknowledgements the owner must give before the send button appears. */
export function pendingAcks(d: MailDraft): Array<"external" | "default_mailbox"> {
  const out: Array<"external" | "default_mailbox"> = [];
  if (d.recipientKind === "external" && !d.externalAck) out.push("external");
  if (d.mailbox === "default" && !d.defaultAck) out.push("default_mailbox");
  return out;
}

export type NewMailDraft = Omit<
  MailDraft,
  "id" | "contentHash" | "externalAck" | "defaultAck" | "status" | "errorCode" | "createdAt" | "expiresAt"
> & { id?: string; now?: number };

export function buildDraft(input: NewMailDraft): MailDraft {
  const now = input.now ?? Date.now();
  const base = {
    id: input.id ?? newDraftId(),
    ownerId: input.ownerId,
    mailbox: input.mailbox,
    to: input.to,
    recipientKind: input.recipientKind,
    orderKind: input.orderKind,
    orderId: input.orderId,
    subject: input.subject,
    body: input.body,
  };
  return {
    ...base,
    contentHash: draftHash(base),
    externalAck: false,
    defaultAck: false,
    status: "draft",
    createdAt: now,
    expiresAt: now + MAIL_DRAFT_TTL_MS,
  };
}

export type MailDraftStore = {
  create(draft: MailDraft): Promise<void>;
  get(id: string, ownerId: string): Promise<MailDraft | null>;
  /** Replaces mailbox, hash and the personal-mailbox acknowledgement of an editable draft. */
  setMailbox(id: string, ownerId: string, mailbox: MailboxId): Promise<MailDraft | null>;
  ack(id: string, ownerId: string, which: "external" | "default_mailbox"): Promise<MailDraft | null>;
  /** Atomically moves draft -> sending; only one caller can win. */
  claimForSend(id: string, ownerId: string, nowMs: number): Promise<MailDraft | null>;
  finish(
    id: string,
    status: "sent" | "failed" | "cancelled",
    opts?: { errorCode?: string; providerMessageId?: string }
  ): Promise<void>;
  cancel(id: string, ownerId: string): Promise<boolean>;
};

export function memoryMailDraftStore(): MailDraftStore & { rows: Map<string, MailDraft> } {
  const rows = new Map<string, MailDraft>();
  const own = (id: string, ownerId: string) => {
    const d = rows.get(id);
    return d && d.ownerId === ownerId ? d : null;
  };
  return {
    rows,
    async create(draft) {
      rows.set(draft.id, { ...draft });
    },
    async get(id, ownerId) {
      const d = own(id, ownerId);
      return d ? { ...d } : null;
    },
    async setMailbox(id, ownerId, mailbox) {
      const d = own(id, ownerId);
      if (!d || d.status !== "draft") return null;
      d.mailbox = mailbox;
      d.defaultAck = false;
      d.contentHash = draftHash(d);
      return { ...d };
    },
    async ack(id, ownerId, which) {
      const d = own(id, ownerId);
      if (!d || d.status !== "draft") return null;
      if (which === "external") d.externalAck = true;
      else d.defaultAck = true;
      return { ...d };
    },
    async claimForSend(id, ownerId, nowMs) {
      const d = own(id, ownerId);
      if (!d || d.status !== "draft" || d.expiresAt <= nowMs) return null;
      d.status = "sending";
      return { ...d };
    },
    async finish(id, status, opts) {
      const d = rows.get(id);
      if (!d) return;
      d.status = status;
      d.errorCode = opts?.errorCode;
    },
    async cancel(id, ownerId) {
      const d = own(id, ownerId);
      if (!d || d.status !== "draft") return false;
      d.status = "cancelled";
      return true;
    },
  };
}

type Row = {
  id: string;
  owner_id: string;
  mailbox: string;
  to_addr: string;
  recipient_kind: string;
  order_kind: string | null;
  order_id: string | null;
  subject: string;
  body: string;
  content_hash: string;
  external_ack: boolean;
  default_ack: boolean;
  status: string;
  error_code: string | null;
  created_at: string | Date;
  expires_at: string | Date;
};

function rowToDraft(r: Row): MailDraft {
  return {
    id: r.id,
    ownerId: r.owner_id,
    mailbox: r.mailbox === "default" ? "default" : "kiniks",
    to: r.to_addr,
    recipientKind: r.recipient_kind === "external" ? "external" : "customer",
    orderKind: r.order_kind ?? undefined,
    orderId: r.order_id ?? undefined,
    subject: r.subject,
    body: r.body,
    contentHash: r.content_hash,
    externalAck: r.external_ack,
    defaultAck: r.default_ack,
    status: r.status as MailDraftStatus,
    errorCode: r.error_code ?? undefined,
    createdAt: new Date(r.created_at).getTime(),
    expiresAt: new Date(r.expires_at).getTime(),
  };
}

async function getPgDraft(id: string, ownerId: string): Promise<MailDraft | null> {
  await ensureSchema();
  const rows = (await getSql()`
    SELECT * FROM it_assistant.owner_mail_drafts WHERE id = ${id} AND owner_id = ${ownerId} LIMIT 1
  `) as Row[];
  return rows[0] ? rowToDraft(rows[0]) : null;
}

export const pgMailDraftStore: MailDraftStore = {
  async create(d) {
    await ensureSchema();
    const now = new Date().toISOString();
    await getSql()`
      INSERT INTO it_assistant.owner_mail_drafts
        (id, owner_id, mailbox, to_addr, recipient_kind, order_kind, order_id, subject, body,
         content_hash, external_ack, default_ack, status, created_at, updated_at, expires_at)
      VALUES
        (${d.id}, ${d.ownerId}, ${d.mailbox}, ${d.to}, ${d.recipientKind}, ${d.orderKind ?? null},
         ${d.orderId ?? null}, ${d.subject}, ${d.body}, ${d.contentHash}, ${d.externalAck},
         ${d.defaultAck}, ${d.status}, ${new Date(d.createdAt).toISOString()}, ${now},
         ${new Date(d.expiresAt).toISOString()})
    `;
  },
  get: getPgDraft,
  async setMailbox(id, ownerId, mailbox) {
    const cur = await getPgDraft(id, ownerId);
    if (!cur || cur.status !== "draft") return null;
    const hash = draftHash({ ...cur, mailbox });
    const rows = (await getSql()`
      UPDATE it_assistant.owner_mail_drafts
      SET mailbox = ${mailbox}, default_ack = FALSE, content_hash = ${hash}, updated_at = NOW()
      WHERE id = ${id} AND owner_id = ${ownerId} AND status = 'draft'
      RETURNING *
    `) as Row[];
    return rows[0] ? rowToDraft(rows[0]) : null;
  },
  async ack(id, ownerId, which) {
    await ensureSchema();
    const rows = (
      which === "external"
        ? await getSql()`
            UPDATE it_assistant.owner_mail_drafts SET external_ack = TRUE, updated_at = NOW()
            WHERE id = ${id} AND owner_id = ${ownerId} AND status = 'draft' RETURNING *`
        : await getSql()`
            UPDATE it_assistant.owner_mail_drafts SET default_ack = TRUE, updated_at = NOW()
            WHERE id = ${id} AND owner_id = ${ownerId} AND status = 'draft' RETURNING *`
    ) as Row[];
    return rows[0] ? rowToDraft(rows[0]) : null;
  },
  async claimForSend(id, ownerId, nowMs) {
    await ensureSchema();
    const rows = (await getSql()`
      UPDATE it_assistant.owner_mail_drafts SET status = 'sending', updated_at = NOW()
      WHERE id = ${id} AND owner_id = ${ownerId} AND status = 'draft'
        AND expires_at > ${new Date(nowMs).toISOString()}
      RETURNING *
    `) as Row[];
    return rows[0] ? rowToDraft(rows[0]) : null;
  },
  async finish(id, status, opts) {
    await ensureSchema();
    await getSql()`
      UPDATE it_assistant.owner_mail_drafts
      SET status = ${status}, error_code = ${opts?.errorCode ?? null},
          provider_message_id = ${opts?.providerMessageId ?? null}, updated_at = NOW()
      WHERE id = ${id}
    `;
  },
  async cancel(id, ownerId) {
    await ensureSchema();
    const rows = await getSql()`
      UPDATE it_assistant.owner_mail_drafts SET status = 'cancelled', updated_at = NOW()
      WHERE id = ${id} AND owner_id = ${ownerId} AND status = 'draft' RETURNING id
    `;
    return rows.length > 0;
  },
};
