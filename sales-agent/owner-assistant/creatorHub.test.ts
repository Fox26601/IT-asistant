import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Hono } from "hono";
import { resolveMiniAppUrl } from "./miniAppAuth.js";
import { buildCreatorsView } from "./cardsView.js";
import { mountMiniAppRoutes, type MiniAppDeps } from "./miniAppRoutes.js";
import {
  OwnerApiError,
  creatorDetailFromListItem,
  creatorMediaUploadPurpose,
  ownerApiErrorText,
  ownerMediaUploadErrorText,
  flattenCreatorCabinetRaw,
  normalizeBookingPractices,
  normalizeCardImages,
  normalizeCreatorCabinetDetail,
  normalizeCustomsGroupCatalog,
  normalizeCustomsGroupOptIns,
  normalizeCustomsGroupPackages,
  normalizeCustomsTemplates,
  normalizeCreatorDeepLinks,
  normalizeEarningsSummary,
  normalizeTipMenuItems,
  validateCreatorMediaUrl,
  type CreatorList,
  type CreatorListItem,
  type IssueActionInput,
} from "./ownerApi.js";
import {
  clearMediaHandoff,
  getMediaHandoff,
  resetMediaHandoffStoreForTests,
  startMediaHandoff,
} from "./mediaHandoff.js";

const BOT_TOKEN = "123456:ABC-DEF";
const OWNER_ID = 390914758;
const NOW_SEC = 1_700_000_000;
const CREATOR_ID = "5a1c2d3e-aaaa-4bbb-8ccc-0123456789cd";

function signInitData(fields: Record<string, string>): string {
  const params = new URLSearchParams(fields);
  const pairs: string[] = [];
  for (const [k, v] of params.entries()) pairs.push(`${k}=${v}`);
  pairs.sort();
  const secretKey = createHmac("sha256", "WebAppData").update(BOT_TOKEN, "utf8").digest();
  const hash = createHmac("sha256", secretKey).update(pairs.join("\n"), "utf8").digest("hex");
  params.set("hash", hash);
  return params.toString();
}

const LIST_ITEM: CreatorListItem = {
  id: CREATOR_ID,
  slug: "kira",
  display_name: "Kira",
  enabled: false,
  version: 3,
  kyc_verified: true,
  kyc_verified_at: "2026-12-04T10:00:00Z",
  owner: "k***@mail.com",
  created_at: "2026-11-02T00:00:00Z",
  admin_path: "/admin?tab=creators&creator_search=kira#admin-creator-1",
  buttons: [{ label: "✅ Активировать", token: "oa:approve", action: "creator.approve" }],
};

const CREATORS: CreatorList = {
  state: "pending",
  total: 1,
  actions_enabled: true,
  items: [LIST_ITEM],
};

test("resolveMiniAppUrl deep-links creator hub with section", () => {
  assert.equal(
    resolveMiniAppUrl("https://bot.example.com/", { tab: "queue", creator: CREATOR_ID, section: "media" }),
    `https://bot.example.com/owner-app?tab=queue&creator=${CREATOR_ID}&section=media`
  );
  assert.equal(resolveMiniAppUrl("https://bot.example.com/", "queue"), "https://bot.example.com/owner-app?tab=queue");
});

test("creatorDetailFromListItem marks list fallback for Обзор", () => {
  const d = creatorDetailFromListItem(LIST_ITEM, true);
  assert.equal(d.detail_available, false);
  assert.equal(d.source, "list_fallback");
  assert.equal(d.slug, "kira");
  assert.equal(d.actions_enabled, true);
  assert.equal(d.kyc_verified, true);
});

test("normalizeCreatorCabinetDetail maps HF cabinet DTO", () => {
  const d = normalizeCreatorCabinetDetail(
    {
      id: CREATOR_ID,
      slug: "kira",
      display_name: "Kira",
      enabled: true,
      version: 42,
      kyc_verified: true,
      owner: "k***@mail.com",
      created_at: "2026-11-02T00:00:00Z",
      tagline: "Soft evenings",
      has_avatar: true,
      avatar_url: "https://symbolicpleasures.com/media/creator-cards/kira.jpeg",
      webcam_booking_enabled: true,
      webcam_booking_price_minor: 2500,
      webcam_practices_count: 4,
      personal_customs_count: 3,
      group_optin: true,
      tip_menu_count: 6,
      admission_fiat_minor: 0,
      payout_network: "symp",
      payout_wallet_masked: "0x…a1b2",
      earnings: { unpaid_minor: 12000, currency: "USD", recent_count: 2 },
      actions_enabled: true,
    },
    { source: "hf" }
  );
  assert.equal(d.detail_available, true);
  assert.equal(d.source, "hf");
  assert.equal(d.webcam_booking_price_minor, 2500);
  assert.equal(d.earnings?.unpaid_minor, 12000);
  assert.equal(d.has_avatar, true);
});

test("normalizeCreatorCabinetDetail flattens nested HF profile/media blocks", () => {
  const flat = flattenCreatorCabinetRaw({
    id: CREATOR_ID,
    slug: "kira",
    profile: {
      tagline: "nested tag",
      model_name: "Kira M",
      model_gender: "woman",
      url_instagram: "https://instagram.com/kira",
      about_sort_order: 7,
    },
    media: {
      has_avatar: true,
      avatar_url: "https://symbolicpleasures.com/media/creator-cards/kira.jpeg",
    },
    webcam: {
      enabled: true,
      base_price_minor: 2500,
      practices_active: 4,
      boundaries: "No face",
      practices: [
        {
          id: "prac-1",
          title: "Dance",
          description: "2 min",
          price_minor: 1500,
          active: true,
          offer_on_request: false,
          buyer_audience: "any",
        },
      ],
      personal_boundaries: "Soft only",
      personal_practices: [
        { title: "Dinner", price_minor: 5000, active: true, buyer_audience: "men" },
      ],
    },
    live: {
      room_slug: "kira-live",
      tip_menu_active: 6,
      admission_fiat_minor: 0,
      tip_menu: [
        { label: "Heart", price_minor: 100, active: true, sort_order: 0 },
        { label: "Kiss", price_minor: 500, active: false, sort_order: 1 },
      ],
    },
    customs: {
      personal_active: 3,
      group_optin_active: 2,
      personal_boundaries: "no humiliation",
      personal_templates: [
        { id: "pt1", kind: "photo", title: "Nudes", price_minor: 300, active: true },
        { kind: "video", title: "Solo", priceMinor: 500 },
      ],
      group_catalog: [{ id: "gp1", title: "DP", description: "Both", defaultMinor: 1000 }],
      group_optins: [
        { practiceId: "gp1", priceMinor: 1200, canTop: true, canBottom: false },
      ],
      packages_active: 1,
      own_packages: [
        {
          id: "pkg1",
          kind: "video",
          label: "Couple scene",
          hint: "10 min",
          unitPrice: "25.00",
          roleGiving: true,
          roleReceiving: true,
        },
      ],
    },
    wallet: { address_masked: "0x…a1b2", ticker: "symp" },
  });
  assert.equal(flat.tagline, "nested tag");
  assert.equal(flat.model_name, "Kira M");
  assert.equal(flat.model_gender, "woman");
  assert.equal(flat.url_instagram, "https://instagram.com/kira");
  assert.equal(flat.about_sort_order, 7);
  assert.equal(flat.has_avatar, true);
  assert.equal(flat.webcam_booking_enabled, true);
  assert.equal(flat.tip_menu_count, 6);
  assert.equal(flat.group_optin, true);
  assert.equal(flat.payout_network, "symp");
  assert.equal(flat.webcam_boundaries, "No face");
  assert.equal((flat.webcam_practices as any[])[0].title, "Dance");
  assert.equal((flat.personal_practices as any[])[0].buyer_audience, "men");
  assert.equal((flat.tip_menu as any[]).length, 2);
  assert.equal(flat.personal_customs_boundaries, "no humiliation");
  assert.equal((flat.personal_templates as any[])[0].title, "Nudes");
  assert.equal((flat.group_catalog as any[])[0].title, "DP");
  assert.equal((flat.group_optins as any[])[0].can_top, true);
  assert.equal((flat.group_packages as any[])[0].price_minor, 2500);
  assert.equal(flat.group_packages_count, 1);

  const d = normalizeCreatorCabinetDetail(flat, { source: "hf", actionsEnabled: true });
  assert.equal(d.model_name, "Kira M");
  assert.equal(d.url_instagram, "https://instagram.com/kira");
  assert.equal(d.about_sort_order, 7);
  assert.equal(d.actions_enabled, true);
  assert.equal(d.webcam_practices?.[0]?.title, "Dance");
  assert.equal(d.personal_practices?.[0]?.buyer_audience, "men");
  assert.equal(d.tip_menu?.[1]?.label, "Kiss");
  assert.equal(d.tip_menu?.[1]?.active, false);
  assert.equal(d.personal_templates?.[1]?.kind, "video");
  assert.equal(d.personal_templates?.[1]?.price_minor, 500);
  assert.equal(d.group_optins?.[0]?.practice_id, "gp1");
  assert.equal(d.group_packages?.[0]?.role_receiving, true);
});

test("normalizeCustoms* coerce web-ish shapes", () => {
  const templates = normalizeCustomsTemplates([
    { kind: "photo", title: "Set", price: "3.5", active: true },
    { kind: "VIDEO", label: "Clip", priceMinor: 900 },
  ]);
  assert.equal(templates?.[0]?.price_minor, 350);
  assert.equal(templates?.[1]?.kind, "video");
  assert.equal(templates?.[1]?.title, "Clip");

  const catalog = normalizeCustomsGroupCatalog([
    { id: "a1", label: "Oral", descriptionTxt: "desc", defaultMinor: 800 },
  ]);
  assert.equal(catalog?.[0]?.title, "Oral");
  assert.equal(catalog?.[0]?.default_price_minor, 800);

  const optins = normalizeCustomsGroupOptIns([
    { practiceId: "a1", price_minor: 1200, roleGiving: true, checked: true },
  ]);
  assert.equal(optins?.[0]?.practice_id, "a1");
  assert.equal(optins?.[0]?.can_top, true);
  assert.equal(optins?.[0]?.can_bottom, false);

  const packages = normalizeCustomsGroupPackages([
    { kind: "photo", label: "Set", unit_price: "12", role_giving: false, role_receiving: true },
  ]);
  assert.equal(packages?.[0]?.price_minor, 1200);
  assert.equal(packages?.[0]?.role_receiving, true);
});

test("normalizeBookingPractices and tip menu coerce web-ish shapes", () => {
  const practices = normalizeBookingPractices([
    {
      title: "Show",
      priceMinor: 2500,
      offerOnRequestOnly: true,
      buyerAudience: "women",
      active: true,
    },
  ]);
  assert.equal(practices?.[0]?.price_minor, 2500);
  assert.equal(practices?.[0]?.offer_on_request, true);
  assert.equal(practices?.[0]?.buyer_audience, "women");

  const tips = normalizeTipMenuItems([{ title: "Wave", price_minor: 200, active: true }]);
  assert.equal(tips?.[0]?.label, "Wave");
  assert.equal(tips?.[0]?.price_minor, 200);
});

test("validateCreatorMediaUrl allows only SITE_BASE_URL /media paths", () => {
  const ok = validateCreatorMediaUrl(
    "https://symbolicpleasures.com/media/creator-cards/kira.jpeg",
    "https://symbolicpleasures.com"
  );
  assert.equal(ok.ok, true);
  const badHost = validateCreatorMediaUrl("https://evil.example/media/x.jpeg", "https://symbolicpleasures.com");
  assert.equal(badHost.ok, false);
  const badPath = validateCreatorMediaUrl("https://symbolicpleasures.com/admin/secret", "https://symbolicpleasures.com");
  assert.equal(badPath.ok, false);
});

test("buildCreatorsView adds Карточка web_app and В админке", () => {
  const card = buildCreatorsView({
    list: CREATORS,
    state: "pending",
    page: 0,
    assistantEnabled: true,
    adminBaseUrl: "https://symbolicpleasures.com",
    publicBaseUrl: "https://bot.example.com",
  });
  const flat = card.replyMarkup.inline_keyboard.flat();
  const hub = flat.find((b) => "web_app" in b && (b as any).text?.includes("Карточка"));
  assert.ok(hub);
  assert.ok((hub as any).web_app.url.includes(`creator=${CREATOR_ID}`));
  assert.ok((hub as any).web_app.url.includes("tab=queue"));
  const admin = flat.find((b) => "url" in b && (b as any).text?.includes("админке"));
  assert.ok(admin);
});

test("buildCreatorsView adds hub section deep-links (P5)", () => {
  const card = buildCreatorsView({
    list: CREATORS,
    state: "pending",
    page: 0,
    assistantEnabled: true,
    adminBaseUrl: "https://symbolicpleasures.com",
    publicBaseUrl: "https://bot.example.com",
  });
  const webApps = card.replyMarkup.inline_keyboard
    .flat()
    .filter((b) => "web_app" in b) as Array<{ text?: string; web_app: { url: string } }>;
  const byLabel = Object.fromEntries(webApps.map((b) => [b.text, b.web_app.url]));
  for (const [label, section] of [
    ["Профиль", "profile"],
    ["Бронь", "booking"],
    ["Кастомы", "customs"],
    ["Лайв", "live"],
    ["Кошелёк", "wallet"],
    ["Доход", "earnings"],
  ] as const) {
    assert.ok(byLabel[label], `missing section button ${label}`);
    assert.ok(byLabel[label].includes(`creator=${CREATOR_ID}`));
    assert.ok(byLabel[label].includes(`section=${section}`));
  }
});

test("normalizeEarningsSummary matches HF P5 DTO contract", () => {
  const nested = normalizeEarningsSummary({
    balances: [
      { currency: "USD", accrued_minor: 50000, paid_out_minor: 20000, payable_minor: 30000 },
      { currency: "EUR", accrued_minor: 1000, paid_out_minor: 0, payable_minor: 1000 },
    ],
    recent: [
      {
        id: "e1",
        entry_type: "sale_credit",
        label: "Heart tip",
        amount_minor: 500,
        currency: "USD",
        created_at: "2026-12-05T18:00:00Z",
      },
    ],
    payouts_recent: [
      {
        id: "p1",
        entry_type: "payout",
        amount_minor: 20000,
        currency: "USD",
        created_at: "2026-12-01T12:00:00Z",
        label: "Weekly",
      },
    ],
    unpaid_minor: 30000,
    currency: "USD",
    recent_count: 1,
    needs_payout_wallet: true,
  });
  assert.equal(nested?.unpaid_minor, 30000);
  assert.equal(nested?.currency, "USD");
  assert.equal(nested?.balances.length, 2);
  assert.equal(nested?.balances[1]?.payable_minor, 1000);
  assert.equal(nested?.recent[0]?.entry_type, "sale_credit");
  assert.equal(nested?.recent[0]?.label, "Heart tip");
  assert.equal(nested?.payouts_recent[0]?.entry_type, "payout");
  assert.equal(nested?.recent_count, 1);
  assert.equal(nested?.needs_payout_wallet, true);

  const empty = normalizeEarningsSummary({
    balances: [],
    recent: [],
    payouts_recent: [],
    unpaid_minor: 0,
    recent_count: 0,
    needs_payout_wallet: false,
  });
  assert.deepEqual(empty?.balances, []);
  assert.deepEqual(empty?.recent, []);
  assert.deepEqual(empty?.payouts_recent, []);
  assert.equal(empty?.unpaid_minor, 0);
  assert.equal(empty?.needs_payout_wallet, false);

  const viaFlatten = flattenCreatorCabinetRaw({
    id: CREATOR_ID,
    admin_path: "/admin?tab=creators",
    deep_links: {
      admin: "/admin?tab=creators",
      catalog_admin: "/admin?tab=creators&catalog=1",
      collaboration_admin: "/admin?tab=creators&collab=1",
      hub_sections: {
        overview: "overview",
        profile: "profile",
        media: "media",
        booking: "booking",
        customs: "customs",
        live: "live",
        wallet: "wallet",
        earnings: "earnings",
      },
    },
    earnings: {
      balances: [{ currency: "USD", payable_minor: 4400, accrued_minor: 4400, paid_out_minor: 0 }],
      recent: [
        {
          id: "r1",
          entry_type: "booking",
          label: "Booking",
          amount_minor: 4400,
          currency: "USD",
          created_at: "2026-12-05T10:00:00Z",
        },
      ],
      payouts_recent: [],
      unpaid_minor: 4400,
      currency: "USD",
      recent_count: 1,
      needs_payout_wallet: false,
    },
  });
  const earn = normalizeEarningsSummary(viaFlatten.earnings);
  assert.equal(earn?.unpaid_minor, 4400);
  assert.equal(earn?.balances[0]?.currency, "USD");
  assert.equal(earn?.recent[0]?.label, "Booking");
  const links = normalizeCreatorDeepLinks(viaFlatten.deep_links, "/admin?tab=creators");
  assert.equal(links?.hub_sections.earnings, "earnings");
  assert.equal(links?.catalog_admin, "/admin?tab=creators&catalog=1");
  assert.equal(links?.collaboration_admin, "/admin?tab=creators&collab=1");
});

test("Mini App creator detail falls back to list when HF detail missing", async () => {
  const calls: string[] = [];
  const app = new Hono();
  const mockDeps: Partial<MiniAppDeps> = {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: false,
    nowSec: () => NOW_SEC,
    creatorDetailEnabled: true,
    siteBaseUrl: "https://symbolicpleasures.com",
    creators: async (_id, state) => {
      calls.push(`list:${state}`);
      return state === "pending" ? CREATORS : { state: "enabled", total: 0, items: [], actions_enabled: true };
    },
    creatorDetail: async () => {
      calls.push("detail");
      throw new OwnerApiError("not_found", 404);
    },
    digest: async () => ({
      period: "daily",
      paid: { count: 0, revenue: [] },
      by_kind: [],
      new_subscriptions: 0,
      disputes_opened: 0,
      open_disputes: 0,
      failed_payments: 0,
      dead_letter_jobs: 0,
      stuck: { bookings: 0, customs: 0, physical: 0 },
    }),
    health: async () => ({
      database_ok: true,
      dispute_table_ready: true,
      jobs_pending: 0,
      jobs_failed_24h: 0,
      oldest_pending_job_seconds: 0,
      webhooks_stuck: 0,
      failed_payments_15m: 0,
      open_disputes: 0,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }),
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    supportSummary: async () => ({
      generated_at: "",
      threads_awaiting: 0,
      threads: [],
      stash_open: 0,
      stash: [],
      escalations_open: 0,
      escalations: [],
      voice_tickets_open: 0,
      voice_tickets: [],
    }),
  };
  mountMiniAppRoutes(app, mockDeps);

  const html = await app.request("/owner-app");
  assert.equal(html.status, 200);
  const csp = html.headers.get("content-security-policy") || "";
  assert.ok(csp.includes("img-src"));
  assert.ok(csp.includes("https://symbolicpleasures.com"));
  assert.ok((await html.text()).includes("Карточка"));

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}`, {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.ok, true);
  assert.equal(json.creator.source, "list_fallback");
  assert.equal(json.creator.detail_available, false);
  assert.equal(json.creator.slug, "kira");
  assert.deepEqual(calls, ["detail", "list:pending"]);
});

test("Mini App creator detail returns HF DTO when available", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: false,
    nowSec: () => NOW_SEC,
    creatorDetailEnabled: true,
    siteBaseUrl: "https://symbolicpleasures.com",
    creators: async () => CREATORS,
    creatorDetail: async () =>
      normalizeCreatorCabinetDetail(
        {
          ...LIST_ITEM,
          tagline: "hello",
          has_avatar: true,
          avatar_url: "https://symbolicpleasures.com/media/creator-cards/kira.jpeg",
          webcam_booking_enabled: true,
          webcam_booking_price_minor: 2500,
          actions_enabled: true,
        },
        { source: "hf", actionsEnabled: true }
      ),
    digest: async () => ({
      period: "daily",
      paid: { count: 0, revenue: [] },
      by_kind: [],
      new_subscriptions: 0,
      disputes_opened: 0,
      open_disputes: 0,
      failed_payments: 0,
      dead_letter_jobs: 0,
      stuck: { bookings: 0, customs: 0, physical: 0 },
    }),
    health: async () => ({
      database_ok: true,
      dispute_table_ready: true,
      jobs_pending: 0,
      jobs_failed_24h: 0,
      oldest_pending_job_seconds: 0,
      webhooks_stuck: 0,
      failed_payments_15m: 0,
      open_disputes: 0,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }),
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    supportSummary: async () => ({
      generated_at: "",
      threads_awaiting: 0,
      threads: [],
      stash_open: 0,
      stash: [],
      escalations_open: 0,
      escalations: [],
      voice_tickets_open: 0,
      voice_tickets: [],
    }),
  });

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}`, {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.creator.source, "hf");
  assert.equal(json.creator.detail_available, true);
  assert.equal(json.creator.tagline, "hello");
  assert.equal(json.creator.webcam_booking_price_minor, 2500);
});

test("creator media proxy allowlists SITE_BASE_URL images", async () => {
  const app = new Hono();
  let fetched = "";
  mountMiniAppRoutes(app, {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: false,
    nowSec: () => NOW_SEC,
    creatorDetailEnabled: true,
    siteBaseUrl: "https://symbolicpleasures.com",
    creators: async () => CREATORS,
    creatorDetail: async () =>
      normalizeCreatorCabinetDetail(
        {
          ...LIST_ITEM,
          avatar_url: "https://symbolicpleasures.com/media/creator-cards/kira.jpeg",
          has_avatar: true,
        },
        { source: "hf", actionsEnabled: true }
      ),
    fetchMedia: async (url) => {
      fetched = url;
      return new Response(Uint8Array.from([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    },
    digest: async () => ({
      period: "daily",
      paid: { count: 0, revenue: [] },
      by_kind: [],
      new_subscriptions: 0,
      disputes_opened: 0,
      open_disputes: 0,
      failed_payments: 0,
      dead_letter_jobs: 0,
      stuck: { bookings: 0, customs: 0, physical: 0 },
    }),
    health: async () => ({
      database_ok: true,
      dispute_table_ready: true,
      jobs_pending: 0,
      jobs_failed_24h: 0,
      oldest_pending_job_seconds: 0,
      webhooks_stuck: 0,
      failed_payments_15m: 0,
      open_disputes: 0,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }),
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    supportSummary: async () => ({
      generated_at: "",
      threads_awaiting: 0,
      threads: [],
      stash_open: 0,
      stash: [],
      escalations_open: 0,
      escalations: [],
      voice_tickets_open: 0,
      voice_tickets: [],
    }),
  });

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}/media/avatar`, {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal(fetched, "https://symbolicpleasures.com/media/creator-cards/kira.jpeg");
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes], [1, 2, 3, 4]);
});

function baseHubDeps(overrides: Partial<MiniAppDeps> = {}): Partial<MiniAppDeps> {
  return {
    botToken: BOT_TOKEN,
    ownerAllowlist: [String(OWNER_ID)],
    assistantEnabled: true,
    mailEnabled: false,
    nowSec: () => NOW_SEC,
    creatorDetailEnabled: true,
    siteBaseUrl: "https://symbolicpleasures.com",
    creators: async () => CREATORS,
    creatorDetail: async () =>
      normalizeCreatorCabinetDetail(
        {
          ...LIST_ITEM,
          tagline: "hello",
          model_name: "Kira",
          actions_enabled: true,
        },
        { source: "hf", actionsEnabled: true }
      ),
    digest: async () => ({
      period: "daily",
      paid: { count: 0, revenue: [] },
      by_kind: [],
      new_subscriptions: 0,
      disputes_opened: 0,
      open_disputes: 0,
      failed_payments: 0,
      dead_letter_jobs: 0,
      stuck: { bookings: 0, customs: 0, physical: 0 },
    }),
    health: async () => ({
      database_ok: true,
      dispute_table_ready: true,
      jobs_pending: 0,
      jobs_failed_24h: 0,
      oldest_pending_job_seconds: 0,
      webhooks_stuck: 0,
      failed_payments_15m: 0,
      open_disputes: 0,
      owner_push_enabled: true,
      owner_push_configured: true,
    }),
    siteReady: async () => true,
    intake: async () => ({ bookings: { paused: false }, customs: { paused: false } }),
    stuck: async () => ({
      thresholds: { booking_hours: 2, customs_hours: 48, physical_hours: 72 },
      counts: { bookings: 0, customs: 0, physical: 0 },
      items: [],
    }),
    supportSummary: async () => ({
      generated_at: "",
      threads_awaiting: 0,
      threads: [],
      stash_open: 0,
      stash: [],
      escalations_open: 0,
      escalations: [],
      voice_tickets_open: 0,
      voice_tickets: [],
    }),
    ...overrides,
  };
}

test("Mini App HTML ships S2/S2a profile edit sheet chrome", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const html = await (await app.request("/owner-app")).text();
  assert.ok(html.includes("Править"));
  assert.ok(html.includes("Сохранить"));
  assert.ok(html.includes("creator.profile.patch"));
  assert.ok(html.includes("creator.profile.set_sort_order"));
  assert.ok(html.includes('id="edit-sheet"'));
  assert.ok(html.includes("openProfileEditSheet"));
  assert.ok(html.includes("creator.profile.set_slug"));
  assert.ok(html.includes("openSlugChangeSheet"));
  assert.ok(html.includes("creator.card.set_enabled"));
  assert.ok(html.includes("hubWritesEnabled"));
  assert.ok(html.includes("inheritActionsEnabledFromList"));
  assert.ok(html.includes("hubWriteGateLabel"));
});

test("Mini App HTML ships S4 booking + S6a tip-menu editors", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const html = await (await app.request("/owner-app")).text();
  assert.ok(html.includes("renderHubBooking"));
  assert.ok(html.includes("renderHubLive"));
  assert.ok(html.includes("Включить приём"));
  assert.ok(html.includes("Выключить приём"));
  assert.ok(html.includes("Меню webcam"));
  assert.ok(html.includes("Личные практики"));
  assert.ok(html.includes("Сохранить меню"));
  assert.ok(html.includes("Tip-menu"));
  assert.ok(html.includes("creator.webcam.set_enabled"));
  assert.ok(html.includes("creator.webcam.set_base_price"));
  assert.ok(html.includes("creator.webcam.save_menu"));
  assert.ok(html.includes("creator.booking.save_personal_menu"));
  assert.ok(html.includes("creator.live.save_tip_menu"));
  assert.ok(html.includes("typedConfirmDialog"));
  assert.ok(html.includes("Новые брони webcam не принимаются"));
  assert.ok(html.includes("creator.live.save_admission"));
  assert.ok(html.includes("openAdmissionSheet"));
});

test("Mini App HTML ships P4 media wallet slug admission + C2", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const html = await (await app.request("/owner-app")).text();
  assert.ok(html.includes("renderHubMedia"));
  assert.ok(html.includes("renderHubWallet"));
  assert.ok(html.includes("startMediaHandoff"));
  assert.ok(html.includes("addMediaFromFile"));
  assert.ok(html.includes("showBusySheet"));
  assert.ok(html.includes("Загружаю фото…"));
  assert.ok(html.includes("макс 4 МБ"));
  assert.ok(html.includes("Изменить кошелёк"));
  assert.ok(html.includes("Сохранить кошелёк"));
  assert.ok(html.includes("creator.payout.set_wallet"));
  assert.ok(html.includes("creator.media.set_card_pool"));
  assert.ok(html.includes("creator.media.clear_banner"));
  assert.ok(html.includes("creator.media.set_avatar"));
  assert.ok(html.includes("append"));
  assert.ok(html.includes("media/handoff"));
  assert.ok(html.includes("media/upload"));
  assert.ok(html.includes("Из чата"));
  assert.ok(html.includes("Да, подтверждаю"));
  assert.ok(html.includes("Выплаты уйдут на новый адрес"));
  assert.ok(html.includes("Старые ссылки /about/"));
  assert.ok(html.includes("Обложка случайная"));
  // Pool add is append (no overwrite scare-copy / no typed @slug gate).
  assert.ok(html.includes("Существующие фото останутся"));
  assert.ok(html.includes("prepareMediaUploadFile"));
  assert.ok(html.includes("absSiteMediaUrl"));
  assert.ok(!html.includes("Старое изображение перестанет отдаваться по старому ключу"));
  // Loading must be an in-app sheet, not a stuck tg.showAlert spinner.
  assert.ok(html.includes("Never use tg.showAlert as a spinner"));
});

test("Mini App HTML ships S8 Доход + hub empty-states (P5)", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const res = await app.request("/owner-app");
  const html = await res.text();
  const csp = res.headers.get("content-security-policy") || "";
  assert.ok(html.includes("renderHubEarnings"));
  assert.ok(html.includes('case "earnings"'));
  assert.ok(html.includes("hubEmptyState"));
  assert.ok(html.includes("Балансы"));
  assert.ok(html.includes("Недавние"));
  assert.ok(html.includes("payouts_recent") || html.includes("Выплаты (read-only)"));
  assert.ok(html.includes("needs_payout_wallet"));
  assert.ok(html.includes("Нужен payout-кошелёк"));
  assert.ok(html.includes("Mass-payout"));
  assert.ok(html.includes("только чтение"));
  assert.ok(html.includes("entry_type"));
  assert.ok(html.includes("deep_links"));
  assert.ok(html.includes("collaboration_admin"));
  assert.ok(html.includes("Пул пуст"));
  assert.ok(html.includes("Меню пусто"));
  assert.ok(html.includes("return renderHubEarnings(c)"));
  assert.ok(csp.includes("base-uri 'self'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("form-action 'self'"));
  assert.ok(csp.includes("blob:"), "CSP img-src must allow blob thumbs from media proxy");
});

/** Parity smoke vs UX §5 — every mapped control reachable or deep-linked in Mini App HTML. */
test("P5 parity QA: UX §5 sections present in Mini App HTML", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const html = await (await app.request("/owner-app")).text();
  const must = [
    // S0/S1
    "Карточка",
    "renderHubOverview",
    // S2/S2a/S2b
    "renderHubProfile",
    "creator.profile.patch",
    "creator.profile.set_slug",
    "creator.card.set_enabled",
    // S3
    "renderHubMedia",
    "creator.media.set_card_pool",
    "Из каталога (в админке)",
    // S4*
    "renderHubBooking",
    "creator.webcam.set_enabled",
    "creator.webcam.save_menu",
    "creator.booking.save_personal_menu",
    // S5*
    "renderHubCustoms",
    "creator.customs.save_personal",
    "creator.customs.save_group_optin",
    "creator.customs.save_group_packages",
    // S6*
    "renderHubLive",
    "creator.live.save_tip_menu",
    "creator.live.save_admission",
    // S7*
    "renderHubWallet",
    "creator.payout.set_wallet",
    // S8
    "renderHubEarnings",
    "Доход",
    // non-goals absent as write actions
  ];
  for (const needle of must) {
    assert.ok(html.includes(needle), `parity missing: ${needle}`);
  }
  assert.ok(!html.includes("creator.mass_payout"));
  assert.ok(!html.includes("creator.live.go_live"));
  assert.ok(!html.includes("creator.customs.save_collaboration"));
});

test("Mini App allowlists profile.patch and set_sort_order via actions/run", async () => {
  const issued: IssueActionInput[] = [];
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      issue: async (_id, input) => {
        issued.push(input);
        return { ok: true, token: "tok-profile", step: 1, requires_confirm: true, expires_at: "2026-12-05T12:00:00Z" };
      },
      step: async () => ({
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "ctok-profile",
        action: "creator.profile.patch",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        preview: { summary: "tagline changed" },
      }),
      execute: async () => ({
        ok: true,
        executed: true,
        action: "creator.profile.patch",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        status: "enabled",
        version: 4,
      }),
    })
  );

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });

  const preview = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.profile.patch",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      payload: { tagline: "new", expected_version: 3 },
      confirm: false,
    }),
  });
  assert.equal(preview.status, 200);
  const previewJson = (await preview.json()) as any;
  assert.equal(previewJson.needs_confirm, true);
  assert.equal(issued[0]?.action, "creator.profile.patch");
  assert.deepEqual(issued[0]?.payload, { tagline: "new", expected_version: 3 });

  const sortPreview = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.profile.set_sort_order",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      payload: { about_sort_order: 9, expected_version: 3 },
      confirm: false,
    }),
  });
  assert.equal(sortPreview.status, 200);
  assert.equal(issued[1]?.action, "creator.profile.set_sort_order");

  const slugPreview = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.profile.set_slug",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      payload: { slug: "nova", expected_version: 3 },
      confirm: false,
    }),
  });
  assert.equal(slugPreview.status, 200);
  assert.equal(issued[2]?.action, "creator.profile.set_slug");
});

test("Mini App allowlists P2 booking and tip-menu actions via actions/run", async () => {
  const issued: IssueActionInput[] = [];
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      issue: async (_id, input) => {
        issued.push(input);
        return { ok: true, token: "tok-p2", step: 1, requires_confirm: true, expires_at: "2026-12-05T12:00:00Z" };
      },
      step: async () => ({
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "ctok-p2",
        action: "creator.webcam.set_base_price",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        preview: { summary: "base price" },
      }),
      execute: async () => ({
        ok: true,
        executed: true,
        action: "creator.webcam.set_base_price",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        status: "enabled",
        version: 5,
      }),
    })
  );

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });

  const actions = [
    {
      action: "creator.webcam.set_enabled",
      payload: { enabled: true, expected_version: 4 },
    },
    {
      action: "creator.webcam.set_base_price",
      payload: { base_price_minor: 2500, expected_version: 4 },
    },
    {
      action: "creator.webcam.save_menu",
      payload: {
        boundaries: "No face",
        practices: [{ title: "Dance", price_minor: 1500, active: true, buyer_audience: "any" }],
        expected_version: 4,
      },
    },
    {
      action: "creator.booking.save_personal_menu",
      payload: {
        boundaries: "",
        practices: [{ title: "Dinner", price_minor: 5000, active: true }],
        expected_version: 4,
      },
    },
    {
      action: "creator.live.save_tip_menu",
      payload: {
        items: [{ label: "Heart", price_minor: 100, active: true, sort_order: 0 }],
        expected_version: 4,
      },
    },
  ] as const;

  for (const spec of actions) {
    const res = await app.request("/webapp/api/actions/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
      body: JSON.stringify({
        action: spec.action,
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        payload: spec.payload,
        confirm: false,
      }),
    });
    assert.equal(res.status, 200, spec.action);
  }
  assert.deepEqual(
    issued.map((i) => i.action),
    actions.map((a) => a.action)
  );
  assert.deepEqual(issued[2]?.payload, actions[2].payload);

  const admission = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.live.save_admission",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      payload: { admission_fiat_minor: 500, admission_token_minor: 0, expected_version: 4 },
      confirm: false,
    }),
  });
  assert.equal(admission.status, 200);
  assert.equal(issued[5]?.action, "creator.live.save_admission");
});

test("Mini App HTML ships S5 customs editors", async () => {
  const app = new Hono();
  mountMiniAppRoutes(app, baseHubDeps());
  const html = await (await app.request("/owner-app")).text();
  assert.ok(html.includes("renderHubCustoms"));
  assert.ok(html.includes("renderPersonalCustomsEditor"));
  assert.ok(html.includes("renderGroupOptInEditor"));
  assert.ok(html.includes("renderGroupPackagesEditor"));
  assert.ok(html.includes("Personal · @"));
  assert.ok(html.includes("Group opt-in"));
  assert.ok(html.includes("Сохранить opt-in"));
  assert.ok(html.includes("Сохранить пакеты"));
  assert.ok(html.includes("creator.customs.save_personal"));
  assert.ok(html.includes("creator.customs.save_group_optin"));
  assert.ok(html.includes("creator.customs.save_group_packages"));
  assert.ok(!html.includes("creator.customs.save_group_catalog"));
  assert.ok(!html.includes("creator.customs.save_collaboration"));
});

test("Mini App allowlists P3 customs actions via actions/run", async () => {
  const issued: IssueActionInput[] = [];
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      issue: async (_id, input) => {
        issued.push(input);
        return { ok: true, token: "tok-p3", step: 1, requires_confirm: true, expires_at: "2026-12-05T12:00:00Z" };
      },
      step: async () => ({
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "ctok-p3",
        action: "creator.customs.save_personal",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        preview: { summary: "customs personal" },
      }),
      execute: async () => ({
        ok: true,
        executed: true,
        action: "creator.customs.save_personal",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        status: "enabled",
        version: 6,
      }),
    })
  );

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });

  const actions = [
    {
      action: "creator.customs.save_personal",
      payload: {
        boundaries: "no humiliation",
        templates: [{ kind: "photo", title: "Nudes", price_minor: 300, active: true }],
        expected_version: 5,
      },
    },
    {
      action: "creator.customs.save_group_optin",
      payload: {
        items: [{ practice_id: "gp1", price_minor: 1200, can_top: true, can_bottom: false }],
        expected_version: 5,
      },
    },
    {
      action: "creator.customs.save_group_packages",
      payload: {
        packages: [
          {
            kind: "video",
            label: "Couple",
            hint: "10m",
            price_minor: 2500,
            role_giving: true,
            role_receiving: true,
          },
        ],
        expected_version: 5,
      },
    },
  ] as const;

  for (const spec of actions) {
    const res = await app.request("/webapp/api/actions/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
      body: JSON.stringify({
        action: spec.action,
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        payload: spec.payload,
        confirm: false,
      }),
    });
    assert.equal(res.status, 200, spec.action);
  }
  assert.deepEqual(
    issued.map((i) => i.action),
    actions.map((a) => a.action)
  );
  assert.deepEqual(issued[0]?.payload, actions[0].payload);

  const deferredCatalog = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.customs.save_group_catalog",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      confirm: false,
    }),
  });
  assert.equal(deferredCatalog.status, 400);

  const deferredCollab = await app.request("/webapp/api/actions/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({
      action: "creator.customs.save_collaboration",
      object_type: "creator_profile",
      object_id: CREATOR_ID,
      confirm: false,
    }),
  });
  assert.equal(deferredCollab.status, 400);
});

test("normalizeCardImages caps at 5 and accepts string or object rows", () => {
  const imgs = normalizeCardImages([
    "k1",
    { key: "k2", url: "https://symbolicpleasures.com/media/creator-cards/a.jpeg" },
    { k: "k3" },
    "k1",
    "k4",
    "k5",
    "k6",
  ]);
  assert.equal(imgs?.length, 5);
  assert.equal(imgs?.[0]?.key, "k1");
  assert.equal(imgs?.[1]?.url?.includes("/media/"), true);
});

test("flattenCreatorCabinetRaw maps about_card_enabled card pool and wallet extra", () => {
  const flat = flattenCreatorCabinetRaw({
    id: CREATOR_ID,
    slug: "kira",
    profile: { about_card_enabled: false },
    media: {
      card_image_keys: ["a", "b"],
      has_banner: true,
    },
    wallet: { address_masked: "0x…zz99", ticker: "symp", has_extra_id: true },
  });
  assert.equal(flat.about_card_enabled, false);
  assert.equal((flat.card_images as any[])[1].key, "b");
  assert.equal(flat.payout_has_extra_id, true);
  assert.equal(flat.payout_network, "symp");
});

test("Mini App allowlists P4 dangerous media wallet admission actions", async () => {
  const issued: IssueActionInput[] = [];
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      issue: async (_id, input) => {
        issued.push(input);
        return { ok: true, token: "tok-p4", step: 1, requires_confirm: true, expires_at: "2026-12-05T12:00:00Z" };
      },
      step: async () => ({
        ok: true,
        executed: false,
        needs_confirm: true,
        confirm_token: "ctok-p4",
        action: "creator.payout.set_wallet",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        preview: { summary: "wallet" },
      }),
      execute: async () => ({
        ok: true,
        executed: true,
        action: "creator.payout.set_wallet",
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        status: "enabled",
        version: 9,
      }),
    })
  );

  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });

  const actions = [
    {
      action: "creator.profile.set_slug",
      payload: { slug: "nova", expected_version: 8 },
    },
    {
      action: "creator.card.set_enabled",
      payload: { enabled: false, expected_version: 8 },
    },
    {
      action: "creator.payout.set_wallet",
      payload: { address: "0xabc123zzz9", ticker: "symp", expected_version: 8 },
    },
    {
      action: "creator.live.save_admission",
      payload: { admission_fiat_minor: 1000, admission_token_minor: 0, expected_version: 8 },
    },
    {
      action: "creator.media.set_card_pool",
      payload: { keys: ["k1", "k2"], expected_version: 8 },
    },
    {
      action: "creator.media.clear_banner",
      payload: { expected_version: 8 },
    },
    {
      action: "creator.media.set_banner",
      payload: { storage_key: "banner-1", expected_version: 8 },
    },
    {
      action: "creator.media.set_avatar",
      payload: { storage_key: "avatar-1", mode: "append", expected_version: 8 },
    },
    {
      action: "creator.media.clear_avatar",
      payload: { storage_key: "avatar-1", expected_version: 8 },
    },
  ] as const;

  for (const spec of actions) {
    const res = await app.request("/webapp/api/actions/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
      body: JSON.stringify({
        action: spec.action,
        object_type: "creator_profile",
        object_id: CREATOR_ID,
        payload: spec.payload,
        confirm: false,
      }),
    });
    assert.equal(res.status, 200, spec.action);
  }
  assert.deepEqual(
    issued.map((i) => i.action),
    actions.map((a) => a.action)
  );
});

test("creatorMediaUploadPurpose maps Mini App kinds to HF purpose", () => {
  assert.equal(creatorMediaUploadPurpose("card_pool"), "card");
  assert.equal(creatorMediaUploadPurpose("avatar"), "avatar");
  assert.equal(creatorMediaUploadPurpose("banner"), "banner");
});

test("owner media upload error copy covers HF reject codes", () => {
  assert.equal(ownerMediaUploadErrorText("not_found"), "Профиль креатора не найден на сайте.");
  assert.ok(ownerMediaUploadErrorText("invalid_purpose")?.includes("purpose"));
  assert.ok(ownerMediaUploadErrorText("heic_not_web_safe")?.includes("HEIC"));
  assert.ok(ownerMediaUploadErrorText("storage_not_configured")?.includes("Хранилище"));
  assert.equal(
    ownerApiErrorText(new OwnerApiError("not_found", 404, "not_found")),
    "Профиль креатора не найден на сайте."
  );
  assert.equal(
    ownerApiErrorText(new OwnerApiError("bad_request", 400, "invalid_purpose")),
    ownerMediaUploadErrorText("invalid_purpose")
  );
});

test("creator detail inherits actions_enabled from list when HF omits it", async () => {
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 11,
            created_at: "2026-11-02T00:00:00Z",
            card_images: [{ key: "k1", url: "https://symbolicpleasures.com/media/creator-cards/a.jpeg" }],
          },
          { source: "hf", actionsEnabled: false }
        ),
      creators: async () => ({ ...CREATORS, actions_enabled: true }),
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}`, {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.ok, true);
  assert.equal(json.creator.actions_enabled, true);
  assert.equal(json.creator.card_images[0].key, "k1");
});

test("creator detail keeps HF top-level actions_enabled without list fallback", async () => {
  let listCalls = 0;
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 12,
            created_at: "2026-11-02T00:00:00Z",
            tagline: "hello",
            model_name: "Kira",
          },
          { source: "hf", actionsEnabled: true }
        ),
      creators: async () => {
        listCalls += 1;
        return { ...CREATORS, actions_enabled: false };
      },
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}`, {
    headers: { "X-Telegram-Init-Data": validInit },
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.ok, true);
  assert.equal(json.creator.actions_enabled, true);
  assert.equal(json.creator.tagline, "hello");
  assert.equal(listCalls, 0);
});

test("media upload endpoint proxies file to HF uploadMedia", async () => {
  const seen: Array<{ kind: string; bytes: number; filename?: string }> = [];
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 11,
            created_at: "2026-11-02T00:00:00Z",
            actions_enabled: true,
          },
          { source: "hf", actionsEnabled: true }
        ),
      uploadMedia: async (_owner, _id, input) => {
        seen.push({ kind: input.kind, bytes: input.bytes.byteLength, filename: input.filename });
        return { ok: true, storage_key: "creator_card/x/photo.jpg", url: "/media/creator-cards/x" };
      },
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const fd = new FormData();
  fd.append("kind", "card_pool");
  fd.append("file", new Blob([Uint8Array.from([1, 2, 3, 4])], { type: "image/jpeg" }), "shot.jpg");
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}/media/upload`, {
    method: "POST",
    headers: { "X-Telegram-Init-Data": validInit },
    body: fd,
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.ok, true);
  assert.equal(json.storage_key, "creator_card/x/photo.jpg");
  assert.equal(json.kind, "card_pool");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.kind, "card_pool");
  assert.equal(seen[0]?.bytes, 4);
});

test("media upload rejects Mini App payload over 4 MiB with clear message", async () => {
  const app = new Hono();
  let uploaded = false;
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 11,
            created_at: "2026-11-02T00:00:00Z",
            actions_enabled: true,
          },
          { source: "hf", actionsEnabled: true }
        ),
      uploadMedia: async () => {
        uploaded = true;
        return { ok: true, storage_key: "creator_card/x/photo.jpg" };
      },
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const fd = new FormData();
  fd.append("kind", "card_pool");
  fd.append(
    "file",
    new Blob([new Uint8Array(4 * 1024 * 1024 + 1)], { type: "image/jpeg" }),
    "big.jpg"
  );
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}/media/upload`, {
    method: "POST",
    headers: { "X-Telegram-Init-Data": validInit },
    body: fd,
  });
  assert.equal(res.status, 400);
  const json = (await res.json()) as any;
  assert.equal(json.ok, false);
  assert.ok(String(json.message || "").includes("4 МБ"));
  assert.equal(uploaded, false);
});

test("media upload surfaces HF not_found as clear RU error", async () => {
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 11,
            created_at: "2026-11-02T00:00:00Z",
            actions_enabled: true,
          },
          { source: "hf", actionsEnabled: true }
        ),
      uploadMedia: async () => {
        throw new OwnerApiError("not_found", 404, "not_found");
      },
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const fd = new FormData();
  fd.append("kind", "card_pool");
  fd.append("file", new Blob([Uint8Array.from([1, 2, 3, 4])], { type: "image/jpeg" }), "shot.jpg");
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}/media/upload`, {
    method: "POST",
    headers: { "X-Telegram-Init-Data": validInit },
    body: fd,
  });
  assert.equal(res.status, 404);
  const json = (await res.json()) as any;
  assert.equal(json.ok, false);
  assert.equal(json.error, "not_found");
  assert.ok(String(json.message || "").includes("Профиль креатора не найден"));
});

test("media handoff start endpoint arms bot session", async () => {
  resetMediaHandoffStoreForTests();
  const app = new Hono();
  mountMiniAppRoutes(
    app,
    baseHubDeps({
      creatorDetail: async () =>
        normalizeCreatorCabinetDetail(
          {
            id: CREATOR_ID,
            slug: "kira",
            display_name: "Kira",
            enabled: true,
            version: 11,
            created_at: "2026-11-02T00:00:00Z",
            admin_path: "/admin?tab=creators",
            actions_enabled: true,
          },
          { source: "hf", actionsEnabled: true }
        ),
    })
  );
  const validInit = signInitData({
    auth_date: String(NOW_SEC),
    user: JSON.stringify({ id: OWNER_ID, first_name: "Daniil" }),
  });
  const res = await app.request(`/webapp/api/creators/${CREATOR_ID}/media/handoff`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": validInit },
    body: JSON.stringify({ kind: "card_pool", expected_version: 11 }),
  });
  assert.equal(res.status, 200);
  const json = (await res.json()) as any;
  assert.equal(json.ok, true);
  assert.equal(json.handoff.kind, "card_pool");
  const session = getMediaHandoff(String(OWNER_ID));
  assert.ok(session);
  assert.equal(session?.creatorId, CREATOR_ID);
  assert.equal(session?.phase, "awaiting_photo");
  clearMediaHandoff(String(OWNER_ID));
});

test("media handoff store start/clear", () => {
  resetMediaHandoffStoreForTests();
  const s = startMediaHandoff({
    ownerId: String(OWNER_ID),
    creatorId: CREATOR_ID,
    slug: "kira",
    kind: "banner",
    expectedVersion: 3,
  });
  assert.equal(s.phase, "awaiting_photo");
  assert.equal(getMediaHandoff(String(OWNER_ID))?.kind, "banner");
  clearMediaHandoff(String(OWNER_ID));
  assert.equal(getMediaHandoff(String(OWNER_ID)), undefined);
});
