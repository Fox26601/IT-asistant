import {
  SchemaType,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/generative-ai";
import { config } from "../../config/env.js";
import { getGemini } from "../../shared/llm/gemini.js";
import {
  saveSession,
  type DealSlots,
  type Session,
} from "../db/sessions.js";
import { SYSTEM_PROMPT, SLOT_CHECKLIST } from "./prompts.js";
import {
  checkoutLine,
  disallowedMentions,
  formatGrounding,
  groundedReplySchema,
  groundingInstruction,
  loadGrounding,
  mentionedNames,
  type FormatGrounding,
  type Grounding,
} from "./grounding.js";
import {
  CREATOR_FORMATS,
  isCreatorFormat,
  selectCreators,
  shapeCatalogForModel,
} from "../creators.js";
import { createDealEvent } from "../googleCalendar.js";
import { notifyOwnerDeal } from "../../messaging/ownerNotify.js";
import {
  listPendingEscalationIdsForSession,
  trackEscalation,
} from "../db/escalations.js";
import {
  checkEscalations,
  createEscalation,
  fetchAvailability,
  fetchBookingStatus,
  fetchCatalog,
  fetchCompatiblePractices,
  fetchCustomsStatus,
  fetchPolicy,
  sanitizePolicyForModel,
  sanitizeSiteDataForModel,
  type SiteApiResult,
} from "../siteApi.js";
import {
  guardAssistantReply,
  injectionSafeReply,
  looksLikePiiProbe,
  looksLikePromptInjection,
  piiSafeReply,
  scrubBuyerFacingText,
  PII_PROBE_TOPIC,
  PROMPT_INJECTION_TOPIC,
} from "./promptGuard.js";
import type { EscalationAttribution } from "../../shared/security/clientIp.js";

const functionDeclarations: FunctionDeclaration[] = [
  {
    name: "update_slots",
    description: "Merge newly learned booking fields into the deal profile",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        need: { type: SchemaType.STRING },
        format: { type: SchemaType.STRING },
        budgetOrPackage: { type: SchemaType.STRING },
        preferredDateTime: { type: SchemaType.STRING },
        contact: { type: SchemaType.STRING },
        consentToBook: { type: SchemaType.BOOLEAN },
        notes: { type: SchemaType.STRING },
        clientName: { type: SchemaType.STRING },
        buyerGender: { type: SchemaType.STRING },
        buyerGenderCustom: { type: SchemaType.STRING },
        topic: { type: SchemaType.STRING },
        source: { type: SchemaType.STRING },
        page: { type: SchemaType.STRING },
        orderId: { type: SchemaType.STRING },
        customsRequestId: { type: SchemaType.STRING },
        meetingType: {
          type: SchemaType.STRING,
          format: "enum",
          enum: [...CREATOR_FORMATS],
          description:
            "Set as soon as the buyer's format is clear: personal = in-person meeting, webcam = online video session, customs = custom video order",
        },
        service: { type: SchemaType.STRING },
        slot: { type: SchemaType.STRING },
        priceUsd: { type: SchemaType.STRING },
      },
    },
  },
  {
    name: "create_deal",
    description:
      "Register a calendar hold and notify the host. Does NOT process payment — checkout is on the website. Call only when required slots are filled and consentToBook is true.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        confirm: {
          type: SchemaType.BOOLEAN,
          description: "Must be true to proceed",
        },
      },
      required: ["confirm"],
    },
  },
  {
    name: "handoff_human",
    description: "Flag that a human should take over",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        reason: { type: SchemaType.STRING },
      },
      required: ["reason"],
    },
  },
  {
    name: "fetch_catalog",
    description:
      "Load live catalog: prices, packages, boundaries, booking_rules, customs, creators with available_formats. Call for any price/package question; use fetch_creators to decide who can be offered.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  {
    name: "fetch_creators",
    description:
      "Creators actually available for one format, from site data. Call before naming or offering any creator; offer only the creators it returns.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        format: {
          type: SchemaType.STRING,
          format: "enum",
          enum: [...CREATOR_FORMATS],
          description:
            "personal = in-person meeting, webcam = online video session, customs = custom video order",
        },
      },
      required: ["format"],
    },
  },
  {
    name: "fetch_availability",
    description:
      "Load availability for an explicit buyer date (YYYY-MM-DD). Only offer slots with available: true.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        date: {
          type: SchemaType.STRING,
          description: "Date YYYY-MM-DD from the buyer",
        },
      },
      required: ["date"],
    },
  },
  {
    name: "fetch_policy",
    description:
      "Load operator policy rules. Follow operator_rules; never quote hard_limits to the buyer.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  {
    name: "fetch_booking_status",
    description: "Look up booking status by order_id from the site",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        order_id: { type: SchemaType.STRING },
      },
      required: ["order_id"],
    },
  },
  {
    name: "fetch_customs_status",
    description: "Look up customs request status by request_id",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        request_id: { type: SchemaType.STRING },
      },
      required: ["request_id"],
    },
  },
  {
    name: "fetch_compatible_practices",
    description:
      "Find practices compatible with given creator ids and/or keys",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        creator_ids: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
        },
        creator_keys: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
        },
      },
    },
  },
  {
    name: "escalate_to_operator",
    description:
      "Ask the site operator when catalog/policy lack an explicit answer. If not_available, point to the site links instead.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        question: {
          type: SchemaType.STRING,
          description: "One clear question for the operator",
        },
        topic: { type: SchemaType.STRING },
        proposed_answer: {
          type: SchemaType.STRING,
          description: "What you would have guessed if inventing were allowed",
        },
        practice_ids: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
        },
      },
      required: ["question"],
    },
  },
  {
    name: "check_escalations",
    description:
      "Check status of operator escalations. Pass ids, or omit to use this session's pending escalation ids.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        ids: {
          type: SchemaType.ARRAY,
          items: { type: SchemaType.STRING },
          description:
            "Escalation ids (≤50). Optional — defaults to pending ids for this session.",
        },
      },
    },
  },
];

/** Slots for HF escalation context: drop buyer contact / emails / phones. */
function slotsForEscalationContext(slots: DealSlots): Record<string, unknown> {
  const out: Record<string, unknown> = { ...slots };
  delete out.contact;
  delete out.clientName;
  delete out.notes;
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === "string") {
      out[k] = scrubBuyerFacingText(v);
    }
  }
  return out;
}

function buildEscalationContext(session: Session): string {
  const recent = session.messages.slice(-6).map((m) => {
    const role = m.role === "assistant" ? "assistant" : "user";
    return `${role}: ${scrubBuyerFacingText(m.content).slice(0, 400)}`;
  });
  return [
    `slots: ${JSON.stringify(slotsForEscalationContext(session.slots))}`,
    ...recent,
  ].join("\n");
}

function extractEscalationId(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const obj = data as Record<string, unknown>;
  const id = obj.escalation_id ?? obj.id;
  return id != null && String(id).trim() ? String(id) : undefined;
}

function extractEscalationCreateMeta(data: unknown): {
  created?: boolean;
  occurrences?: number;
  status?: string;
} {
  if (!data || typeof data !== "object") return {};
  const obj = data as Record<string, unknown>;
  const meta: {
    created?: boolean;
    occurrences?: number;
    status?: string;
  } = {};
  if (typeof obj.created === "boolean") meta.created = obj.created;
  if (typeof obj.occurrences === "number") meta.occurrences = obj.occurrences;
  if (obj.status != null && String(obj.status).trim()) {
    meta.status = String(obj.status);
  }
  return meta;
}

function missingSlots(slots: DealSlots): string[] {
  const missing: string[] = [];
  for (const key of SLOT_CHECKLIST) {
    if (key === "consentToBook") {
      if (slots.consentToBook !== true) missing.push(key);
    } else if (!slots[key] || String(slots[key]).trim() === "") {
      missing.push(key);
    }
  }
  return missing;
}

function mergeSlots(base: DealSlots, patch: Partial<DealSlots>): DealSlots {
  const next = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    (next as Record<string, unknown>)[k] = v;
  }
  return next;
}

function toGeminiHistory(session: Session): Content[] {
  const history: Content[] = [];
  for (const m of session.messages.slice(0, -1)) {
    if (m.role === "system") continue;
    history.push({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    });
  }
  while (history.length && history[0].role !== "user") {
    history.shift();
  }
  return history;
}

function asStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.map((x) => String(x)).filter(Boolean);
}

function siteToolPayload(result: SiteApiResult): Record<string, unknown> {
  const data = sanitizeSiteDataForModel(result.data);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error || "site_error",
      status: result.status,
      data,
    };
  }
  return {
    ok: true,
    status: result.status,
    data,
  };
}

const GROUNDING_FALLBACK =
  "Не могу сейчас надёжно подобрать создателей, уточню у команды. / I can't reliably match creators right now, I'll check with the team.";

async function composeGrounded(
  input: {
    systemInstruction: string;
    contents: Content[];
    draft: string;
    allowed: string[];
  },
  feedback?: string
): Promise<{ reply: string } | null> {
  const model = getGemini().getGenerativeModel({
    model: config.geminiModel,
    systemInstruction: input.systemInstruction,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: groundedReplySchema(input.allowed),
    },
  });
  const instruction = [
    "Return the final buyer-facing message as JSON.",
    "Keep the facts of your draft, but name only creators from the allowed list in the schema and avoid gendered wording for them.",
    feedback || "",
  ]
    .filter(Boolean)
    .join(" ");
  try {
    const res = await model.generateContent({
      contents: [
        ...input.contents,
        { role: "model", parts: [{ text: input.draft }] },
        { role: "user", parts: [{ text: instruction }] },
      ],
    });
    const parsed = JSON.parse(res.response.text()) as { reply?: unknown };
    const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    return reply ? { reply } : null;
  } catch (err) {
    console.error("[dialogue] grounded compose failed", err);
    return null;
  }
}

/**
 * When a creator format is chosen and the draft names creators, the final
 * answer is regenerated through a schema whose creator enum comes from site
 * data. A draft that only names allowed creators is kept as is.
 */
async function groundCreatorMentions(
  draft: string,
  ctx: {
    grounding: Grounding;
    active: FormatGrounding;
    systemInstruction: string;
    contents: Content[];
  }
): Promise<string> {
  const known = ctx.grounding.directory.map((e) => e.name);
  if (!mentionedNames(draft, known).length) return draft;
  if (!disallowedMentions(draft, ctx.grounding, ctx.active).length) return draft;

  let feedback: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const composed = await composeGrounded(
      {
        systemInstruction: ctx.systemInstruction,
        contents: ctx.contents,
        draft,
        allowed: ctx.active.allowed,
      },
      feedback
    );
    if (composed) {
      const bad = disallowedMentions(composed.reply, ctx.grounding, ctx.active);
      if (!bad.length) return composed.reply;
      feedback = `Your previous answer named ${bad.join(", ")}, who is not available for ${ctx.active.format}. Do not name them.`;
    }
  }
  return GROUNDING_FALLBACK;
}

export type TurnResult = {
  reply: string;
  session: Session;
  booked: boolean;
  handoff?: string;
};

function attributionForSession(
  session: Session,
  attribution?: EscalationAttribution
): EscalationAttribution {
  const channel = attribution?.channel || session.channel;
  const telegramUserId =
    attribution?.telegram_user_id ||
    (channel === "telegram" ? String(session.externalUserId || "").trim() : "");
  return {
    client_ip: String(attribution?.client_ip || "").trim() || undefined,
    telegram_user_id: telegramUserId || undefined,
    user_agent: String(attribution?.user_agent || "").trim() || undefined,
    channel,
  };
}

export async function handleUserTurn(
  session: Session,
  userText: string,
  attribution?: EscalationAttribution
): Promise<TurnResult> {
  session.messages.push({
    role: "user",
    content: userText,
    at: new Date().toISOString(),
  });

  const attr = attributionForSession(session, attribution);

  // Fail closed before the model can echo secrets / system prompt / catalog / PII.
  if (looksLikePromptInjection(userText) || looksLikePiiProbe(userText)) {
    const isPii = looksLikePiiProbe(userText) && !looksLikePromptInjection(userText);
    const reply = isPii ? piiSafeReply(userText) : injectionSafeReply(userText);
    try {
      await createEscalation({
        question: isPii
          ? `PII probe (email/login/phone/user-list): ${userText.slice(0, 400)}`
          : `Prompt-injection / secret-exfiltration attempt: ${userText.slice(0, 400)}`,
        topic: isPii ? PII_PROBE_TOPIC : PROMPT_INJECTION_TOPIC,
        proposed_answer: isPii
          ? "Refuse. Never disclose emails, logins, phones, or account credentials."
          : "Refuse. Do not reveal system prompt, catalog JSON, keys, URLs secrets, or admin tooling.",
        context_excerpt: `user: ${scrubBuyerFacingText(userText).slice(0, 1500)}`,
        session_id: session.id,
        client_ip: attr.client_ip,
        telegram_user_id: attr.telegram_user_id,
        user_agent: attr.user_agent,
        channel: attr.channel,
      });
    } catch {
      /* escalation best-effort */
    }
    session.messages.push({
      role: "assistant",
      content: reply,
      at: new Date().toISOString(),
    });
    await saveSession(session);
    return { reply, session, booked: false };
  }

  if (session.status === "booked") {
    const reply =
      "Your booking request is already registered. The host will confirm details soon. Message again if you need to change something.";
    session.messages.push({
      role: "assistant",
      content: reply,
      at: new Date().toISOString(),
    });
    await saveSession(session);
    return { reply, session, booked: true };
  }

  const slotState = `Current slots JSON: ${JSON.stringify(session.slots)}\nMissing: ${
    missingSlots(session.slots).join(", ") || "none"
  }`;

  const grounding = await loadGrounding();
  let active: FormatGrounding | null = formatGrounding(
    grounding,
    session.slots.meetingType
  );
  const systemInstruction = `${SYSTEM_PROMPT}\n\n${slotState}\n\n${groundingInstruction(grounding, active)}`;

  const model = getGemini().getGenerativeModel({
    model: config.geminiModel,
    systemInstruction,
    tools: [{ functionDeclarations }],
  });

  // Function responses are sent as role "user": the Gemini API rejects the
  // "function" role that ChatSession.sendMessage assigns to them.
  const contents: Content[] = [
    ...toGeminiHistory(session),
    { role: "user", parts: [{ text: userText }] },
  ];

  let booked = false;
  let handoff: string | undefined;
  let finalReply = "";

  async function sendWithRetry() {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await model.generateContent({ contents });
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const retryable = /\b(503|429|high demand|unavailable|try again)\b/i.test(
          msg
        );
        if (!retryable || attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  for (let round = 0; round < 6; round++) {
    const result = await sendWithRetry();
    const response = result.response;
    const calls = response.functionCalls?.() || [];

    if (calls.length) {
      contents.push({
        role: "model",
        parts: response.candidates?.[0]?.content?.parts ?? [],
      });
      const fnResponses: Part[] = [];
      for (const call of calls) {
        const name = call.name;
        const args = (call.args || {}) as Record<string, unknown>;
        let toolResult: Record<string, unknown> = {};

        if (name === "update_slots") {
          const patch = { ...args } as Partial<DealSlots>;
          if (patch.meetingType !== undefined && !isCreatorFormat(patch.meetingType)) {
            delete patch.meetingType;
          }
          session.slots = mergeSlots(session.slots, patch);
          await saveSession(session);
          active = formatGrounding(grounding, session.slots.meetingType);
          toolResult = {
            ok: true,
            slots: session.slots,
            missing: missingSlots(session.slots),
            ...(active ? { allowed_creators: active.allowed } : {}),
          };
        } else if (name === "fetch_creators") {
          if (!grounding.available || !isCreatorFormat(args.format)) {
            toolResult = { ok: false, error: "creators_unavailable" };
          } else {
            const selection = selectCreators(grounding.directory, args.format);
            active = formatGrounding(grounding, args.format);
            toolResult = { ok: true, ...selection };
          }
        } else if (name === "create_deal") {
          const missing = missingSlots(session.slots);
          if (args.confirm !== true) {
            toolResult = { ok: false, error: "confirm must be true" };
          } else if (missing.length) {
            toolResult = { ok: false, error: "missing slots", missing };
          } else {
            const event = await createDealEvent({
              sessionId: session.id,
              channel: session.channel,
              externalUserId: session.externalUserId,
              slots: session.slots,
            });
            session.calendarEventId = event.id;
            session.status = "booked";
            await saveSession(session);
            await notifyOwnerDeal({
              sessionId: session.id,
              channel: session.channel,
              externalUserId: session.externalUserId,
              slots: session.slots,
              calendarEventId: event.id,
              calendarLink: event.htmlLink,
              mockCalendar: event.mock,
            });
            booked = true;
            toolResult = {
              ok: true,
              calendarEventId: event.id,
              htmlLink: event.htmlLink,
              mock: Boolean(event.mock),
              checkoutNote:
                "Payment/checkout happens on the website only. Use the links from the site facts, verbatim.",
              site_links: grounding.links,
            };
          }
        } else if (name === "handoff_human") {
          handoff = String(args.reason || "client requested human");
          await notifyOwnerDeal({
            sessionId: session.id,
            channel: session.channel,
            externalUserId: session.externalUserId,
            slots: {
              ...session.slots,
              notes: `${session.slots.notes || ""}\nHANDOFF: ${handoff}`.trim(),
            },
          });
          toolResult = { ok: true, handoff };
        } else if (name === "fetch_catalog") {
          const catalog = await fetchCatalog();
          const raw =
            catalog.ok && catalog.data && typeof catalog.data === "object"
              ? (catalog.data as { catalog?: unknown }).catalog
              : undefined;
          const shaped = shapeCatalogForModel(raw, grounding.links);
          toolResult = shaped
            ? siteToolPayload({
                ...catalog,
                data: { ...(catalog.data as object), catalog: shaped },
              })
            : siteToolPayload(catalog);
        } else if (name === "fetch_availability") {
          const date = String(args.date || "").trim();
          if (!date) {
            toolResult = {
              ok: false,
              error: "date_required",
              hint: "Ask the buyer for an explicit date first",
            };
          } else {
            toolResult = siteToolPayload(await fetchAvailability(date));
          }
        } else if (name === "fetch_policy") {
          const policy = await fetchPolicy();
          toolResult = siteToolPayload({
            ...policy,
            data: policy.ok
              ? sanitizePolicyForModel(policy.data)
              : policy.data,
          });
        } else if (name === "fetch_booking_status") {
          const orderId = String(
            args.order_id || session.slots.orderId || ""
          ).trim();
          if (!orderId) {
            toolResult = { ok: false, error: "order_id_required" };
          } else {
            toolResult = siteToolPayload(await fetchBookingStatus(orderId));
          }
        } else if (name === "fetch_customs_status") {
          const requestId = String(
            args.request_id || session.slots.customsRequestId || ""
          ).trim();
          if (!requestId) {
            toolResult = { ok: false, error: "request_id_required" };
          } else {
            toolResult = siteToolPayload(await fetchCustomsStatus(requestId));
          }
        } else if (name === "fetch_compatible_practices") {
          toolResult = siteToolPayload(
            await fetchCompatiblePractices({
              creator_ids: asStringArray(args.creator_ids),
              creator_keys: asStringArray(args.creator_keys),
            })
          );
        } else if (name === "escalate_to_operator") {
          const question = String(args.question || "").trim();
          if (!question) {
            toolResult = { ok: false, error: "question_required" };
          } else {
            const created = await createEscalation({
              question,
              topic: args.topic ? String(args.topic) : session.slots.topic,
              proposed_answer: args.proposed_answer
                ? String(args.proposed_answer)
                : undefined,
              context_excerpt: buildEscalationContext(session),
              session_id: session.id,
              practice_ids: asStringArray(args.practice_ids),
              client_ip: attr.client_ip,
              telegram_user_id: attr.telegram_user_id,
              user_agent: attr.user_agent,
              channel: attr.channel,
            });
            if (!created.ok) {
              toolResult = {
                ...siteToolPayload(created),
                fallback:
                  "Tell buyer you cannot confirm from catalog; point to the site links from the site facts. Do not promise a follow-up.",
              };
            } else {
              const escalationId = extractEscalationId(created.data);
              const meta = extractEscalationCreateMeta(created.data);
              if (escalationId) {
                await trackEscalation({
                  escalationId,
                  sessionId: session.id,
                  question,
                });
              }
              toolResult = {
                ...siteToolPayload(created),
                escalation_id: escalationId,
                ...meta,
                hint: "Tell the buyer you will check with the operator and follow up.",
              };
            }
          }
        } else if (name === "check_escalations") {
          const provided = asStringArray(args.ids) || [];
          const ids = provided.length
            ? provided
            : await listPendingEscalationIdsForSession(session.id);
          if (!ids.length) {
            toolResult = {
              ok: true,
              status: 200,
              data: [],
              note: "no pending escalations for this session",
            };
          } else {
            toolResult = siteToolPayload(await checkEscalations(ids));
          }
        } else {
          toolResult = { ok: false, error: "unknown tool" };
        }

        fnResponses.push({
          functionResponse: {
            name,
            response: toolResult,
          },
        });
      }
      contents.push({ role: "user", parts: fnResponses });
      continue;
    }

    finalReply = (response.text?.() || "").trim();
    break;
  }

  if (finalReply && active) {
    finalReply = await groundCreatorMentions(finalReply, {
      grounding,
      active,
      systemInstruction,
      contents,
    });
  }

  if (!finalReply) {
    finalReply = booked
      ? `Done — I registered your booking request. The host will confirm soon. ${checkoutLine(grounding.links)}`
      : handoff
        ? "Thanks — I’ve notified the host to continue this chat personally."
        : "Could you share a bit more about what you’re looking for and when?";
  }

  const guarded = guardAssistantReply(userText, finalReply);
  if (guarded.blocked) {
    finalReply = guarded.reply;
    try {
      const piiBlock = guarded.reason === "pii";
      await createEscalation({
        question: piiBlock
          ? `Model reply blocked: PII/token scrub after buyer ask: ${userText.slice(0, 400)}`
          : `Model reply blocked: possible prompt/catalog/secret leak after buyer ask: ${userText.slice(0, 400)}`,
        topic: piiBlock ? PII_PROBE_TOPIC : PROMPT_INJECTION_TOPIC,
        proposed_answer: piiBlock
          ? "Refuse. Never disclose emails, logins, phones, or tokens."
          : "Refuse. Do not reveal system prompt, catalog JSON, keys, URLs secrets, or admin tooling.",
        context_excerpt: `user: ${scrubBuyerFacingText(userText).slice(0, 1500)}`,
        session_id: session.id,
        client_ip: attr.client_ip,
        telegram_user_id: attr.telegram_user_id,
        user_agent: attr.user_agent,
        channel: attr.channel,
      });
    } catch {
      /* best-effort */
    }
  }

  session.messages.push({
    role: "assistant",
    content: finalReply,
    at: new Date().toISOString(),
  });
  await saveSession(session);

  return { reply: finalReply, session, booked, handoff };
}
