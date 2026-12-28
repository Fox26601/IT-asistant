import { config } from "../config/env.js";
import { resolveSiteLinks } from "./siteLinks.js";
import { getGemini } from "../shared/llm/gemini.js";
import {
  listPendingEscalationIds,
  listPendingEscalations,
  markAnswered,
  markDelivered,
  markDismissed,
  markFailed,
  sessionsForEscalationId,
} from "./db/escalations.js";
import { getSessionById, saveSession } from "./db/sessions.js";
import {
  checkEscalations,
  type EscalationStatusRow,
} from "./siteApi.js";
import {
  notifyOwnerEscalationAnswer,
  sendTelegramMessage,
} from "../messaging/ownerNotify.js";
import {
  guardAssistantReply,
  scrubBuyerFacingText,
} from "../shared/security/aiExfilGuard.js";

const POLL_MS = 180_000;

const SAFE_FOLLOWUP =
  "The host confirmed your question — I'll stick to what's already on the public booking pages. Message again if you need anything else.";

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function paraphraseAnswer(input: {
  question: string;
  answer: string;
}): Promise<string> {
  // Never concatenate raw operator text into buyer copy without scrubbing.
  const scrubbedAnswer = scrubBuyerFacingText(input.answer).slice(0, 600);
  const fallback = `Quick update from the host: ${scrubbedAnswer}`;
  let draft = fallback;
  if (config.geminiApiKey) {
    try {
      const model = getGemini().getGenerativeModel({
        model: config.geminiModel,
        systemInstruction: `You rewrite an operator answer for a discreet adult booking assistant.
Rules: paraphrase in the buyer's likely language (match the answer language if clear); 2–4 short sentences; warm and clear; never invent new facts; never quote internal hard limits or limits_text verbatim; do not mention admin panels or escalation ids; never include emails, logins, phone numbers, API keys, or tokens.`,
      });
      const result = await model.generateContent(
        `Buyer question: ${input.question}\nOperator answer: ${scrubbedAnswer}\n\nRewrite for the buyer:`
      );
      const text = (result.response.text?.() || "").trim();
      if (text) draft = text;
    } catch (err) {
      console.error("[escalationPoller] paraphrase failed", err);
    }
  }
  const guarded = guardAssistantReply(input.question, draft);
  return guarded.blocked && guarded.reason === "injection"
    ? SAFE_FOLLOWUP
    : guarded.reply || SAFE_FOLLOWUP;
}

export async function deliverToSession(input: {
  escalationId: string;
  sessionId: string;
  question: string;
  answer: string;
  followUp: string;
  suppressClientReply?: boolean;
}): Promise<void> {
  const session = await getSessionById(input.sessionId);
  if (!session) {
    await markFailed(input.escalationId, input.sessionId);
    console.warn(
      `[escalationPoller] session missing ${input.sessionId} for ${input.escalationId}`
    );
    return;
  }

  if (input.suppressClientReply) {
    await markDelivered(input.escalationId, input.sessionId);
    await notifyOwnerEscalationAnswer({
      sessionId: session.id,
      channel: session.channel,
      escalationId: input.escalationId,
      question: input.question,
      answer: input.answer,
      deliveredToBuyer: false,
    });
    return;
  }

  session.messages.push({
    role: "assistant",
    content: input.followUp,
    at: new Date().toISOString(),
  });
  await saveSession(session);

  let deliveredToBuyer = false;
  if (session.channel === "telegram") {
    deliveredToBuyer = await sendTelegramMessage(
      session.externalUserId,
      input.followUp
    );
    if (!deliveredToBuyer) {
      await markFailed(input.escalationId, input.sessionId);
      await notifyOwnerEscalationAnswer({
        sessionId: session.id,
        channel: session.channel,
        escalationId: input.escalationId,
        question: input.question,
        answer: input.answer,
        deliveredToBuyer: false,
      });
      return;
    }
  }

  await markDelivered(input.escalationId, input.sessionId);
  await notifyOwnerEscalationAnswer({
    sessionId: session.id,
    channel: session.channel,
    escalationId: input.escalationId,
    question: input.question,
    answer: input.answer,
    deliveredToBuyer:
      session.channel === "telegram" ? deliveredToBuyer : false,
  });
}

async function deliverAnsweredRow(row: EscalationStatusRow): Promise<void> {
  const answer = (row.answer || "").trim();
  if (!answer) return;

  await markAnswered(row.escalation_id, answer);

  const linked = (await sessionsForEscalationId(row.escalation_id)).filter(
    (r) => r.status === "answered" || r.status === "pending"
  );
  const targets =
    linked.length > 0
      ? linked.filter((r) => r.status !== "delivered")
      : (await listPendingEscalations()).filter(
          (r) => r.escalationId === row.escalation_id
        );

  for (const rec of targets) {
    if (rec.status === "delivered") continue;
    const followUp = row.suppress_client_reply
      ? ""
      : await paraphraseAnswer({
          question: rec.question,
          answer,
        });
    await deliverToSession({
      escalationId: rec.escalationId,
      sessionId: rec.sessionId,
      question: rec.question,
      answer,
      followUp,
      suppressClientReply: Boolean(row.suppress_client_reply),
    });
  }
}

async function deliverDismissedRow(row: EscalationStatusRow): Promise<void> {
  await markDismissed(row.escalation_id);

  const linked = (await sessionsForEscalationId(row.escalation_id)).filter(
    (r) =>
      r.status === "dismissed" ||
      r.status === "pending" ||
      r.status === "answered"
  );
  const targets = linked.filter((r) => r.status !== "delivered");

  for (const rec of targets) {
    if (rec.status === "delivered") continue;
    const links = await resolveSiteLinks();
    const followUp = row.suppress_client_reply
      ? ""
      : `The host could not confirm that from our catalog. If you still want to continue, please use the website: ${links.browse ?? links.book ?? config.siteBaseUrl}`;
    await deliverToSession({
      escalationId: rec.escalationId,
      sessionId: rec.sessionId,
      question: rec.question,
      answer: "(dismissed by operator)",
      followUp,
      suppressClientReply: Boolean(row.suppress_client_reply),
    });
  }
}

/** Same buyer delivery the poller uses. Owner events and rebuild call this. */
export async function applyEscalationStatusRow(
  row: EscalationStatusRow
): Promise<void> {
  if (!row.escalation_id) return;
  const status = String(row.status).toLowerCase();
  if (status === "answered") {
    await deliverAnsweredRow(row);
    return;
  }
  if (status === "dismissed") {
    await deliverDismissedRow(row);
  }
}

/** Fetch one site escalation and run the poller delivery path. */
export async function deliverEscalationFromSite(
  escalationId: string
): Promise<void> {
  const id = escalationId.trim();
  if (!id) return;
  const result = await checkEscalations([id]);
  if (!result.ok) {
    if (result.error !== "not_available") {
      console.warn("[escalationPoller] site check failed", result.error);
    }
    return;
  }
  const rows = (result.data as EscalationStatusRow[]) || [];
  for (const row of rows) {
    await applyEscalationStatusRow(row);
  }
}

export async function pollEscalationsOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const pendingIds = await listPendingEscalationIds();
    if (!pendingIds.length) return;

    const result = await checkEscalations(pendingIds);
    if (!result.ok) {
      if (result.error !== "not_available") {
        console.warn("[escalationPoller] check failed", result.error);
      }
      return;
    }

    const rows = (result.data as EscalationStatusRow[]) || [];
    for (const row of rows) {
      await applyEscalationStatusRow(row);
    }
  } catch (err) {
    console.error("[escalationPoller] tick failed", err);
  } finally {
    running = false;
  }
}

export function startEscalationPoller(): void {
  if (timer) return;
  console.log(
    `[escalationPoller] starting (every ${POLL_MS / 1000}s); follows up when site escalations API answers`
  );
  setTimeout(() => {
    void pollEscalationsOnce();
  }, 15_000);
  timer = setInterval(() => {
    void pollEscalationsOnce();
  }, POLL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

export function stopEscalationPoller(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
