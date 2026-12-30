export function renderOwnerMiniAppHtml(): string {
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
  <title>Панель владельца</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <style>
    :root {
      --bg: var(--tg-theme-bg-color, #0f1116);
      --bg2: var(--tg-theme-secondary-bg-color, #181c24);
      --text: var(--tg-theme-text-color, #f1f5f9);
      --hint: var(--tg-theme-hint-color, #94a3b8);
      --btn: var(--tg-theme-button-color, #3b82f6);
      --btn-text: var(--tg-theme-button-text-color, #ffffff);
      --accent: var(--tg-theme-accent-text-color, #60a5fa);
      --danger: var(--tg-theme-destructive-text-color, #f87171);
      --ok: #22c55e;
      --warn: #f59e0b;
      --border: rgba(148, 163, 184, 0.16);
      --radius: 14px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0 0 74px;
      background: var(--bg);
      color: var(--text);
      font: 14px/1.42 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      background: var(--bg);
      border-bottom: 1px solid var(--border);
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .title-wrap { display: flex; flex-direction: column; min-width: 0; }
    .title { font-size: 16px; font-weight: 700; }
    .subtitle { font-size: 12px; color: var(--hint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .btn {
      border: 0;
      border-radius: 10px;
      padding: 8px 12px;
      font: 600 13px/1.2 inherit;
      cursor: pointer;
      background: var(--btn);
      color: var(--btn-text);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .btn.secondary { background: var(--bg2); color: var(--text); border: 1px solid var(--border); }
    .btn.danger { background: rgba(248, 113, 113, 0.16); color: var(--danger); border: 1px solid rgba(248, 113, 113, 0.35); }
    .btn.success { background: rgba(34, 197, 94, 0.16); color: var(--ok); border: 1px solid rgba(34, 197, 94, 0.35); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    main { padding: 12px 14px; display: flex; flex-direction: column; gap: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .card {
      background: var(--bg2);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .card.tap { cursor: pointer; -webkit-tap-highlight-color: transparent; }
    .card.tap:active { opacity: 0.88; }
    .kpi-label { font-size: 12px; color: var(--hint); }
    .kpi-val { font-size: 19px; font-weight: 700; }
    .kpi-sub { font-size: 11px; color: var(--hint); }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; }
    .chips.scroll {
      flex-wrap: nowrap;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      padding-bottom: 2px;
      scrollbar-width: none;
    }
    .chips.scroll::-webkit-scrollbar { display: none; }
    .chip {
      border: 1px solid var(--border);
      background: var(--bg2);
      color: var(--text);
      border-radius: 999px;
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .chip.active { background: var(--btn); color: var(--btn-text); border-color: transparent; }
    .thumb {
      width: 56px;
      height: 56px;
      border-radius: 12px;
      object-fit: cover;
      background: var(--bg);
      border: 1px solid var(--border);
    }
    .thumb.banner {
      width: 100%;
      height: 72px;
      border-radius: 10px;
    }
    .media-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .media-slot {
      position: relative;
      aspect-ratio: 3 / 4;
      border-radius: 12px;
      border: 1px dashed var(--border);
      background: var(--bg);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .media-slot.filled { border-style: solid; }
    .media-slot img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .media-slot .slot-x {
      position: absolute;
      top: 4px;
      right: 4px;
      border: 0;
      border-radius: 8px;
      background: rgba(0,0,0,0.55);
      color: #fff;
      font: 700 12px/1 inherit;
      padding: 4px 6px;
      cursor: pointer;
    }
    .media-slot.add {
      cursor: pointer;
      color: var(--hint);
      font-weight: 700;
      font-size: 12px;
      flex-direction: column;
      gap: 4px;
    }
    input[type="text"], input[type="search"], textarea {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--bg2);
      color: var(--text);
      padding: 9px 11px;
      font: 14px/1.35 inherit;
      outline: none;
    }
    .list-item {
      background: var(--bg2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      cursor: pointer;
    }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: rgba(96, 165, 250, 0.16);
      color: var(--accent);
    }
    .badge.ok { background: rgba(34, 197, 94, 0.16); color: var(--ok); }
    .badge.warn { background: rgba(245, 158, 11, 0.16); color: var(--warn); }
    .badge.danger { background: rgba(248, 113, 113, 0.16); color: var(--danger); }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .muted { color: var(--hint); font-size: 12px; }
    nav.tabs {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      background: var(--bg2);
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      padding: 6px 4px calc(6px + env(safe-area-inset-bottom, 0px));
      z-index: 20;
    }
    .tab-btn {
      border: 0;
      background: transparent;
      color: var(--hint);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      font: 600 11px/1.1 inherit;
      padding: 4px 2px;
      cursor: pointer;
    }
    .tab-btn.active { color: var(--accent); }
    .drawer {
      position: fixed;
      inset: 0;
      background: var(--bg);
      z-index: 30;
      overflow-y: auto;
      padding: 14px 14px 36px;
      display: none;
      flex-direction: column;
      gap: 12px;
    }
    .drawer.open { display: flex; }
    .esc-full-text {
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .esc-preview {
      max-height: 7.2em;
      overflow: hidden;
    }
    .esc-full-open {
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .esc-reason { width: 100%; min-height: 44px; justify-content: flex-start; font-size: 14px; }
    .err-banner {
      background: rgba(248, 113, 113, 0.16);
      border: 1px solid rgba(248, 113, 113, 0.35);
      color: var(--danger);
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 13px;
    }
    svg.chart { width: 100%; height: auto; display: block; }
    .field-label { font-size: 12px; color: var(--hint); font-weight: 600; }
    .sheet-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.45);
      z-index: 40;
      display: none;
    }
    .sheet-backdrop.open { display: block; }
    .sheet {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      max-height: 88vh;
      background: var(--bg);
      border-radius: 16px 16px 0 0;
      z-index: 41;
      display: none;
      flex-direction: column;
      border-top: 1px solid var(--border);
    }
    .sheet.open { display: flex; }
    .sheet-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 12px 14px 8px;
      border-bottom: 1px solid var(--border);
    }
    .sheet-body {
      overflow-y: auto;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      flex: 1;
      -webkit-overflow-scrolling: touch;
    }
    .sheet-footer {
      border-top: 1px solid var(--border);
      padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
      display: flex;
      gap: 8px;
      justify-content: flex-end;
      background: var(--bg);
    }
    .menu-row {
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: var(--bg2);
    }
    .menu-row-title { font-weight: 600; font-size: 14px; }
    .check-row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 14px;
      align-items: center;
      font-size: 13px;
    }
    .check-row label { display: flex; align-items: center; gap: 6px; }
    select.field-input {
      width: 100%;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--bg2);
      color: var(--text);
      padding: 9px 11px;
      font: 14px/1.35 inherit;
      outline: none;
    }
  </style>
</head>
<body>
  <header>
    <div class="title-wrap">
      <div class="title" id="hdr-title">Панель владельца</div>
      <div class="subtitle" id="hdr-sub">Подключение к Telegram…</div>
    </div>
    <button class="btn secondary" id="btn-refresh" type="button">Обновить</button>
  </header>

  <main id="app-main"></main>

  <div class="drawer" id="detail-drawer"></div>
  <div class="sheet-backdrop" id="sheet-backdrop"></div>
  <div class="sheet" id="edit-sheet" role="dialog" aria-modal="true"></div>

  <nav class="tabs" id="tab-bar">
    <button class="tab-btn active" data-tab="digest" type="button"><span>📊</span><span>Сводка</span></button>
    <button class="tab-btn" data-tab="orders" type="button"><span>📦</span><span>Заказы</span></button>
    <button class="tab-btn" data-tab="queue" type="button"><span>🛡</span><span>Очередь</span></button>
    <button class="tab-btn" data-tab="support" type="button"><span>💬</span><span>Чат</span></button>
    <button class="tab-btn" data-tab="system" type="button"><span>🩺</span><span>Система</span></button>
  </nav>

<script>
(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  const initData = (tg && tg.initData) || "";
  if (tg) {
    try { tg.ready(); tg.expand(); } catch {}
  }

  const params = new URLSearchParams(location.search);
  const initialTab = ["digest", "orders", "queue", "support", "system"].includes(params.get("tab"))
    ? params.get("tab")
    : "digest";
  const queueParam = (params.get("queue") || "").trim().toLowerCase();
  const sectionParam = (params.get("section") || "").trim().toLowerCase();
  const initialQueuePanel =
    queueParam === "ai" || (!params.get("creator") && sectionParam === "ai") ? "ai" : "ops";
  const HUB_SECTIONS = [
    { id: "overview", label: "Обзор" },
    { id: "profile", label: "Профиль" },
    { id: "media", label: "Медиа" },
    { id: "booking", label: "Бронь" },
    { id: "customs", label: "Кастомы" },
    { id: "live", label: "Лайв" },
    { id: "wallet", label: "Кошелёк" },
    { id: "earnings", label: "Доход" },
  ];
  const SECTION_ALIASES = {
    overview: "overview", обзор: "overview",
    profile: "profile", профиль: "profile",
    media: "media", медиа: "media",
    booking: "booking", бронь: "booking",
    customs: "customs", кастомы: "customs",
    live: "live", лайв: "live",
    wallet: "wallet", кошелёк: "wallet", кошелек: "wallet",
    earnings: "earnings", доход: "earnings",
  };
  const deepCreator = (params.get("creator") || "").trim();
  const deepSectionRaw = (params.get("section") || "overview").trim().toLowerCase();
  const deepSection = SECTION_ALIASES[deepSectionRaw] || "overview";

  const state = {
    tab: initialTab,
    period: "daily",
    kind: "all",
    status: "all",
    query: "",
    creatorState: "pending",
    queuePanel: initialQueuePanel,
    aiFilter: "open",
    aiEscalations: null,
    aiOpenCount: null,
    systemPanel: (params.get("section") || "").trim().toLowerCase() === "rules" ? "rules" : "services",
    aiRules: null,
    boot: null,
    digest: null,
    orders: null,
    moderation: null,
    creators: null,
    support: null,
    disputeSearch: "",
    disputeResult: null,
    error: "",
    loading: false,
    hubCreatorId: deepCreator || "",
    hubSection: deepSection,
    hubSubView: "",
    hubDetail: null,
    sheetOpen: false,
  };

  const PRACTICE_MAX = 40;
  const TIP_MENU_MAX = 40;
  const CUSTOMS_MAX = 40;
  const AUDIENCE_LABELS = { any: "Любая", men: "Мужчины", women: "Женщины" };
  const CUSTOMS_KIND_LABELS = { photo: "Фото", video: "Видео" };

  const mainEl = document.getElementById("app-main");
  const drawerEl = document.getElementById("detail-drawer");
  const sheetBackdrop = document.getElementById("sheet-backdrop");
  const editSheet = document.getElementById("edit-sheet");
  const hdrTitle = document.getElementById("hdr-title");
  const hdrSub = document.getElementById("hdr-sub");

  const GENDER_LABELS = {
    "": "Не указан",
    woman: "Женщина",
    man: "Мужчина",
    nonbinary: "Небинарный",
    prefer_not: "Не указывать",
    other: "Другое",
  };
  const PROFILE_PATCH_KEYS = [
    "model_name",
    "tagline",
    "profile_bio",
    "bio",
    "location",
    "specs",
    "model_gender",
    "model_gender_custom",
    "url_instagram",
    "url_twitter",
    "url_onlyfans",
    "url_fansly",
  ];

  function haptic(type, val) {
    try {
      if (!tg || !tg.HapticFeedback) return;
      if (type === "impact") tg.HapticFeedback.impactOccurred(val || "light");
      else if (type === "notify") tg.HapticFeedback.notificationOccurred(val || "success");
    } catch {}
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "onclick") node.addEventListener("click", v);
        else if (k === "oninput") node.addEventListener("input", v);
        else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const ch of Array.isArray(children) ? children : [children]) {
        if (ch === null || ch === undefined) continue;
        node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  function fmtMoney(minor, cur) {
    const n = Number(minor) || 0;
    return (n / 100).toFixed(2) + " " + String(cur || "USD").toUpperCase();
  }

  function fmtRev(rev) {
    if (!Array.isArray(rev) || !rev.length) return "0 USD";
    return rev.map((r) => fmtMoney(r.amount_minor, r.currency)).join(" + ");
  }

  async function api(path, opts) {
    const res = await fetch(path, {
      method: (opts && opts.method) || "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Init-Data": initData,
      },
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) {
      const msg = data.message || data.error || ("HTTP " + res.status);
      throw new Error(msg);
    }
    return data;
  }

  function confirmDialog(message) {
    return new Promise((resolve) => {
      if (tg && typeof tg.showConfirm === "function") {
        try {
          tg.showConfirm(message, (ok) => resolve(Boolean(ok)));
          return;
        } catch {}
      }
      resolve(window.confirm(message));
    });
  }

  /** C2 typed gate: type expected token (e.g. @slug / last-4) before confirm. */
  function typedConfirmDialog(message, expectedToken, titleText) {
    const expected = String(expectedToken || "").trim();
    return new Promise((resolve) => {
      openSheet((box) => {
        box.appendChild(
          el("div", { class: "sheet-head" }, [
            el("strong", { text: titleText || "Подтверждение" }),
            el("button", {
              class: "btn secondary",
              text: "✕",
              onclick: () => { closeSheet(); resolve(false); },
            }),
          ])
        );
        const body = el("div", { class: "sheet-body" }, [
          el("div", { text: message }),
          el("div", { class: "field-label", text: "Введи " + expected + " для подтверждения" }),
        ]);
        const input = el("input", { type: "text", autocomplete: "off", placeholder: expected });
        body.appendChild(input);
        box.appendChild(body);
        const confirmBtn = el("button", {
          class: "btn danger",
          text: "Да, подтверждаю",
          disabled: "disabled",
          onclick: () => {
            if (input.value.trim() !== expected) return;
            closeSheet();
            resolve(true);
          },
        });
        input.addEventListener("input", () => {
          if (input.value.trim() === expected) confirmBtn.removeAttribute("disabled");
          else confirmBtn.setAttribute("disabled", "disabled");
        });
        box.appendChild(
          el("div", { class: "sheet-footer" }, [
            el("button", {
              class: "btn secondary",
              text: "Отмена",
              onclick: () => { closeSheet(); resolve(false); },
            }),
            confirmBtn,
          ])
        );
      });
    });
  }

  /** Native Telegram alert; resolves when dismissed so follow-up UI is not swallowed. */
  function notifyAlert(message) {
    return new Promise((resolve) => {
      if (tg && typeof tg.showAlert === "function") {
        try {
          tg.showAlert(String(message || ""), () => resolve());
          return;
        } catch {}
      }
      try { window.alert(String(message || "")); } catch {}
      resolve();
    });
  }

  /**
   * In-app busy sheet for long work (upload). Never use tg.showAlert as a spinner —
   * it stays until OK and blocks/queues later alerts + sheets (hang on «Загружаю фото…»).
   */
  function showBusySheet(message, opts) {
    const onCancel = opts && typeof opts.onCancel === "function" ? opts.onCancel : null;
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Загрузка" }),
          el("button", {
            class: "btn secondary",
            text: "Закрыть",
            onclick: () => {
              closeSheet();
              if (onCancel) onCancel();
            },
          }),
        ])
      );
      box.appendChild(
        el("div", { class: "sheet-body" }, [
          el("div", { text: message || "Загружаю…" }),
          el("div", {
            class: "muted",
            text: "Подожди ответа или нажми «Закрыть», чтобы отменить.",
          }),
        ])
      );
    });
    if (sheetBackdrop) {
      sheetBackdrop.onclick = () => {
        closeSheet();
        if (onCancel) onCancel();
      };
    }
  }

  function syncBackButton() {
    if (!tg || !tg.BackButton) return;
    try {
      if (state.sheetOpen) {
        tg.BackButton.show();
        tg.BackButton.onClick(closeSheet);
      } else if (drawerEl.classList.contains("open") && state.hubSubView) {
        tg.BackButton.show();
        tg.BackButton.onClick(() => {
          state.hubSubView = "";
          if (state.hubDetail) paintCreatorHub(state.hubDetail);
          else closeDrawer();
        });
      } else if (drawerEl.classList.contains("open")) {
        tg.BackButton.show();
        tg.BackButton.onClick(closeDrawer);
      } else {
        tg.BackButton.hide();
      }
    } catch {}
  }

  let onSheetClosed = null;

  function closeSheet() {
    state.sheetOpen = false;
    const closed = onSheetClosed;
    onSheetClosed = null;
    if (closed) closed();
    if (editSheet) {
      editSheet.classList.remove("open");
      editSheet.innerHTML = "";
    }
    if (sheetBackdrop) sheetBackdrop.classList.remove("open");
    syncBackButton();
  }

  function openSheet(renderFn) {
    if (!editSheet || !sheetBackdrop) return;
    const closed = onSheetClosed;
    onSheetClosed = null;
    if (closed) closed();
    editSheet.innerHTML = "";
    renderFn(editSheet);
    sheetBackdrop.classList.add("open");
    editSheet.classList.add("open");
    state.sheetOpen = true;
    sheetBackdrop.onclick = () => closeSheet();
    syncBackButton();
  }

  function closeDrawer() {
    closeSheet();
    drawerEl.classList.remove("open");
    drawerEl.innerHTML = "";
    state.hubCreatorId = "";
    state.hubSubView = "";
    state.hubDetail = null;
    syncBackButton();
  }

  function usdFromMinor(minor) {
    const n = Number(minor) || 0;
    return (n / 100).toFixed(2).replace(/\\.00$/, "");
  }

  function minorFromUsd(raw) {
    const n = Number(String(raw ?? "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
  }

  function clonePractices(list) {
    return (Array.isArray(list) ? list : []).map((p, i) => ({
      _key: "p-" + i + "-" + Date.now().toString(36),
      id: p.id || "",
      title: p.title || "",
      description: p.description || "",
      price_usd: usdFromMinor(p.price_minor),
      active: p.active !== false,
      offer_on_request: Boolean(p.offer_on_request),
      buyer_audience: p.buyer_audience === "men" || p.buyer_audience === "women" ? p.buyer_audience : "any",
    }));
  }

  function emptyPractice() {
    return {
      _key: "p-new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      id: "",
      title: "",
      description: "",
      price_usd: "",
      active: true,
      offer_on_request: false,
      buyer_audience: "any",
    };
  }

  function cloneTipItems(list) {
    return (Array.isArray(list) ? list : []).map((t, i) => ({
      _key: "t-" + i + "-" + Date.now().toString(36),
      id: t.id || "",
      label: t.label || "",
      price_usd: usdFromMinor(t.price_minor),
      active: t.active !== false,
      sort_order: t.sort_order != null ? Number(t.sort_order) : i,
    }));
  }

  function emptyTipItem(sortOrder) {
    return {
      _key: "t-new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      id: "",
      label: "",
      price_usd: "",
      active: true,
      sort_order: sortOrder || 0,
    };
  }

  function cloneCustomsTemplates(list) {
    return (Array.isArray(list) ? list : []).map((t, i) => ({
      _key: "ct-" + i + "-" + Date.now().toString(36),
      id: t.id || "",
      kind: t.kind === "photo" ? "photo" : "video",
      title: t.title || "",
      price_usd: usdFromMinor(t.price_minor),
      active: t.active !== false,
    }));
  }

  function emptyCustomsTemplate(kind) {
    return {
      _key: "ct-new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      id: "",
      kind: kind === "photo" ? "photo" : "video",
      title: "",
      price_usd: "",
      active: true,
    };
  }

  function cloneGroupOptIns(c) {
    const catalog = Array.isArray(c.group_catalog) ? c.group_catalog : [];
    const optins = Array.isArray(c.group_optins) ? c.group_optins : [];
    const byId = {};
    optins.forEach((o) => {
      if (o && o.practice_id) byId[o.practice_id] = o;
    });
    if (catalog.length) {
      return catalog.map((prac, i) => {
        const cur = byId[prac.id];
        return {
          _key: "go-" + i + "-" + (prac.id || ""),
          practice_id: prac.id || "",
          title: prac.title || (cur && cur.title) || "Практика",
          description: prac.description || (cur && cur.description) || "",
          selected: Boolean(cur && cur.active !== false),
          price_usd: usdFromMinor(
            (cur && cur.price_minor) || prac.default_price_minor || 0
          ),
          can_top: Boolean(cur && cur.can_top),
          can_bottom: Boolean(cur && cur.can_bottom),
        };
      });
    }
    return optins.map((o, i) => ({
      _key: "go-" + i + "-" + (o.practice_id || ""),
      practice_id: o.practice_id || "",
      title: o.title || "Практика",
      description: o.description || "",
      selected: o.active !== false,
      price_usd: usdFromMinor(o.price_minor),
      can_top: Boolean(o.can_top),
      can_bottom: Boolean(o.can_bottom),
    }));
  }

  function cloneGroupPackages(list) {
    return (Array.isArray(list) ? list : []).map((p, i) => ({
      _key: "gp-" + i + "-" + Date.now().toString(36),
      id: p.id || "",
      kind: p.kind === "photo" ? "photo" : "video",
      label: p.label || "",
      hint: p.hint || "",
      price_usd: usdFromMinor(p.price_minor),
      role_giving: Boolean(p.role_giving),
      role_receiving: Boolean(p.role_receiving),
    }));
  }

  function emptyGroupPackage() {
    return {
      _key: "gp-new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      id: "",
      kind: "video",
      label: "",
      hint: "",
      price_usd: "",
      role_giving: true,
      role_receiving: false,
    };
  }

  async function runCreatorAction(c, action, payload, confirmText, section) {
    const done = await runAction(
      {
        action: action,
        object_type: "creator_profile",
        object_id: c.id,
        payload: { ...payload, expected_version: Number(c.version) || 0 },
      },
      confirmText,
      { alreadyConfirmed: true }
    );
    if (!done) return null;
    closeSheet();
    await openCreatorHub(c.id, section || state.hubSection);
    return done;
  }

  function openDrawer(renderFn) {
    drawerEl.innerHTML = "";
    renderFn(drawerEl);
    drawerEl.classList.add("open");
    syncBackButton();
  }

  function clipDiff(v, n) {
    const s = String(v ?? "");
    if (s.length <= (n || 48)) return s;
    return s.slice(0, n || 48) + "…";
  }

  function genderLabel(code) {
    return GENDER_LABELS[code] || code || "Не указан";
  }

  async function runAction(spec, confirmText, opts) {
    haptic("impact", "medium");
    const step = await api("/webapp/api/actions/run", {
      method: "POST",
      body: { ...spec, confirm: false },
    });
    if (step.needs_confirm) {
      if (!(opts && opts.alreadyConfirmed)) {
        const ok = await confirmDialog(confirmText || "Подтвердить действие?");
        if (!ok) return null;
      }
      const done = await api("/webapp/api/actions/run", {
        method: "POST",
        body: { ...spec, confirm: true },
      });
      haptic("notify", "success");
      return done;
    }
    haptic("notify", "success");
    return step;
  }

  function renderBarChart(byKind) {
    if (!Array.isArray(byKind) || !byKind.length) {
      return el("div", { class: "muted", text: "Нет данных по категориям за период." });
    }
    const maxVal = Math.max(1, ...byKind.map((x) => Number(x.count) || 0));
    const width = 320;
    const rowH = 26;
    const height = byKind.length * rowH + 8;
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("class", "chart");

    byKind.forEach((item, idx) => {
      const y = idx * rowH + 4;
      const count = Number(item.count) || 0;
      const barW = Math.max(4, Math.round((count / maxVal) * 185));

      const lbl = document.createElementNS(svgNS, "text");
      lbl.setAttribute("x", "0");
      lbl.setAttribute("y", String(y + 14));
      lbl.setAttribute("fill", "currentColor");
      lbl.setAttribute("font-size", "11");
      lbl.textContent = String(item.kind || "").slice(0, 14);
      svg.appendChild(lbl);

      const rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("x", "96");
      rect.setAttribute("y", String(y + 3));
      rect.setAttribute("width", String(barW));
      rect.setAttribute("height", "14");
      rect.setAttribute("rx", "4");
      rect.setAttribute("fill", "var(--btn)");
      svg.appendChild(rect);

      const num = document.createElementNS(svgNS, "text");
      num.setAttribute("x", String(102 + barW));
      num.setAttribute("y", String(y + 14));
      num.setAttribute("fill", "var(--hint)");
      num.setAttribute("font-size", "11");
      num.textContent = String(count);
      svg.appendChild(num);
    });
    return svg;
  }

  function renderDigestTab() {
    const d = state.digest || (state.boot && state.boot.digest_daily);
    const intake = state.boot && state.boot.intake;
    const flags = (state.boot && state.boot.flags) || {};

    const periodRow = el("div", { class: "chips" }, [
      el("button", {
        class: "chip" + (state.period === "daily" ? " active" : ""),
        text: "За 24 часа",
        onclick: async () => {
          state.period = "daily";
          await loadTabData("digest");
        },
      }),
      el("button", {
        class: "chip" + (state.period === "weekly" ? " active" : ""),
        text: "За неделю",
        onclick: async () => {
          state.period = "weekly";
          await loadTabData("digest");
        },
      }),
    ]);
    mainEl.appendChild(periodRow);

    if (!d) {
      mainEl.appendChild(el("div", { class: "card", text: "Загрузка сводки…" }));
      return;
    }

    const stuckTotal = (d.stuck.bookings || 0) + (d.stuck.customs || 0) + (d.stuck.physical || 0);
    const aiCountLabel = state.aiOpenCount == null ? "—" : String(state.aiOpenCount);
    mainEl.appendChild(
      el("div", { class: "grid" }, [
        el("div", { class: "card" }, [
          el("div", { class: "kpi-label", text: "Выручка" }),
          el("div", { class: "kpi-val", text: fmtRev(d.paid.revenue) }),
          el("div", { class: "kpi-sub", text: "Оплат: " + d.paid.count }),
        ]),
        el("div", { class: "card" }, [
          el("div", { class: "kpi-label", text: "Споры / Сбои" }),
          el("div", { class: "kpi-val", text: d.open_disputes + " / " + d.failed_payments }),
          el("div", { class: "kpi-sub", text: "Новых подписок: " + d.new_subscriptions }),
        ]),
        el("div", { class: "card" }, [
          el("div", { class: "kpi-label", text: "Зависшие" }),
          el("div", { class: "kpi-val", text: String(stuckTotal) }),
          el("div", { class: "kpi-sub", text: "Брони " + d.stuck.bookings + " · Кастом " + d.stuck.customs }),
        ]),
        el("div", { class: "card" }, [
          el("div", { class: "kpi-label", text: "Упавшие задачи" }),
          el("div", { class: "kpi-val", text: String(d.dead_letter_jobs || 0) }),
          el("div", { class: "kpi-sub", text: state.period === "weekly" && d.previous ? "Пред. нед: " + d.previous.count : "Очередь OK" }),
        ]),
        el("div", {
          class: "card tap",
          role: "button",
          tabindex: "0",
          onclick: () => { goToAiQueue(); },
        }, [
          el("div", { class: "kpi-label", text: "AI эскалации" }),
          el("div", {
            class: "kpi-val",
            text: aiCountLabel,
            style: state.aiOpenCount > 0 ? "color: var(--warn)" : undefined,
          }),
          el("div", { class: "kpi-sub", text: "Открытые · Очередь → AI" }),
        ]),
      ])
    );

    mainEl.appendChild(
      el("div", { class: "card" }, [
        el("div", { class: "kpi-label", text: "Распределение по типам" }),
        renderBarChart(d.by_kind),
      ])
    );

    if (intake) {
      const pauseCard = el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "Приём заказов" }),
          el("span", {
            class: "badge " + (intake.bookings.paused || intake.customs.paused ? "warn" : "ok"),
            text: intake.bookings.paused || intake.customs.paused ? "Есть пауза" : "Активен",
          }),
        ]),
        el("div", {
          class: "muted",
          text: "Брони: " + (intake.bookings.paused ? "на паузе" : "активны") + " · Кастомы: " + (intake.customs.paused ? "на паузе" : "активны"),
        }),
      ]);
      if (flags.assistant_enabled) {
        pauseCard.appendChild(
          el("div", { class: "chips" }, [
            el("button", {
              class: "btn secondary",
              text: "⏸ Всё 24ч",
              onclick: async () => {
                try {
                  await runAction(
                    { action: "intake.set_pause", object_type: "site_setting", object_id: "both", payload: { target: "both", paused: true, ttl_minutes: 1440 } },
                    "Поставить брони и кастомы на паузу на 24 часа?"
                  );
                  await refreshAll();
                } catch (e) { notifyAlert(e.message); }
              },
            }),
            el("button", {
              class: "btn success",
              text: "▶️ Возобновить всё",
              onclick: async () => {
                try {
                  await runAction(
                    { action: "intake.set_pause", object_type: "site_setting", object_id: "both", payload: { target: "both", paused: false, ttl_minutes: 0 } },
                    "Возобновить приём броней и кастомов?"
                  );
                  await refreshAll();
                } catch (e) { notifyAlert(e.message); }
              },
            }),
          ])
        );
      }
      mainEl.appendChild(pauseCard);
    }
  }

  async function openOrderDrawer(kind, id) {
    haptic("impact", "light");
    openDrawer((box) => box.appendChild(el("div", { class: "card", text: "Загрузка заказа…" })));
    try {
      const res = await api("/webapp/api/orders/" + encodeURIComponent(kind) + "/" + encodeURIComponent(id));
      const o = res.order;
      openDrawer((box) => {
        box.appendChild(
          el("div", { class: "row" }, [
            el("strong", { text: "Заказ · " + o.kind }),
            el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }),
          ])
        );
        const card = el("div", { class: "card" }, [
          el("div", { class: "row" }, [
            el("span", { class: "mono", text: o.ref || o.id }),
            el("div", { class: "row" }, [
              o.is_test ? el("span", { class: "badge warn", text: "TEST" }) : null,
              el("span", { class: "badge", text: o.status }),
            ]),
          ]),
          el("div", { class: "kpi-val", text: fmtMoney(o.amount_minor, o.currency) }),
          el("div", { class: "muted", text: "Клиент: " + (o.customer || "—") }),
          o.label ? el("div", { text: o.label }) : null,
          o.created_at ? el("div", { class: "muted", text: "Создан: " + o.created_at }) : null,
        ]);
        box.appendChild(card);

        const factEntries = Object.entries(o.facts || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
        if (factEntries.length) {
          const fCard = el("div", { class: "card" }, [el("strong", { text: "Детали заказа" })]);
          factEntries.slice(0, 14).forEach(([k, v]) => {
            fCard.appendChild(
              el("div", { class: "row" }, [
                el("span", { class: "muted", text: k }),
                el("span", { class: "mono", text: typeof v === "object" ? JSON.stringify(v) : String(v) }),
              ])
            );
          });
          box.appendChild(fCard);
        }

        if (Array.isArray(o.disputes) && o.disputes.length) {
          const dCard = el("div", { class: "card" }, [el("strong", { text: "Связанные диспуты" })]);
          o.disputes.forEach((d) => {
            dCard.appendChild(
              el("div", { class: "row" }, [
                el("span", { class: "mono", text: d.id }),
                el("span", { class: "badge danger", text: d.status + " · " + fmtMoney(d.amount_minor, d.currency) }),
              ])
            );
          });
          box.appendChild(dCard);
        }
      });
    } catch (e) {
      openDrawer((box) => {
        box.appendChild(el("div", { class: "err-banner", text: e.message }));
        box.appendChild(el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }));
      });
    }
  }

  function renderOrdersTab() {
    const kinds = [["all", "Все"], ["payment", "Оплаты"], ["booking", "Брони"], ["customs", "Кастом"], ["physical", "Физ."]];
    const statuses = [["all", "Любой"], ["open", "Open"], ["paid", "Paid"], ["pending", "Pending"], ["failed", "Failed"]];

    mainEl.appendChild(
      el("div", { class: "chips" }, kinds.map(([k, lbl]) =>
        el("button", {
          class: "chip" + (state.kind === k ? " active" : ""),
          text: lbl,
          onclick: async () => { state.kind = k; await loadTabData("orders"); },
        })
      ))
    );
    mainEl.appendChild(
      el("div", { class: "chips" }, statuses.map(([s, lbl]) =>
        el("button", {
          class: "chip" + (state.status === s ? " active" : ""),
          text: lbl,
          onclick: async () => { state.status = s; await loadTabData("orders"); },
        })
      ))
    );
    const searchInput = el("input", {
      type: "search",
      placeholder: "Поиск по ref, клиенту, описанию…",
      value: state.query,
      oninput: (e) => {
        state.query = e.target.value;
        renderCurrent();
      },
    });
    mainEl.appendChild(searchInput);

    const items = (state.orders || []).filter((it) => {
      if (!state.query.trim()) return true;
      const q = state.query.trim().toLowerCase();
      return [it.ref, it.id, it.customer, it.label, it.status, it.kind].some((v) => String(v || "").toLowerCase().includes(q));
    });

    if (!items.length) {
      mainEl.appendChild(el("div", { class: "card", text: "Заказов по фильтру не найдено." }));
      return;
    }

    items.forEach((it) => {
      mainEl.appendChild(
        el("div", { class: "list-item", onclick: () => openOrderDrawer(it.kind, it.id) }, [
          el("div", { class: "row" }, [
            el("strong", { text: it.kind + " · " + fmtMoney(it.amount_minor, it.currency) }),
            el("div", { class: "row" }, [
              it.is_test ? el("span", { class: "badge warn", text: "TEST" }) : null,
              el("span", { class: "badge", text: it.status }),
            ]),
          ]),
          el("div", { class: "muted", text: (it.customer || "—") + " · " + (it.ref || it.id) }),
        ])
      );
    });
  }

  async function goToAiQueue() {
    state.tab = "queue";
    state.queuePanel = "ai";
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tab") === "queue");
    });
    haptic("impact", "light");
    closeDrawer();
    await loadTabData("queue");
  }

  function escShortLabel(id) {
    const clean = String(id || "").replace(/[^A-Za-z0-9_-]/g, "");
    return clean.length > 6 ? "ESC-" + clean.slice(-6) : "ESC-" + (clean || "?");
  }

  function filterAiEscalationsClient(items, filter) {
    const list = Array.isArray(items) ? items : [];
    const now = Date.now();
    switch (filter) {
      case "hot":
        return list.filter((e) => (Number(e.occurrences) || 0) >= 3);
      case "snoozed":
        return list.filter((e) => e.snooze_until && Date.parse(e.snooze_until) > now);
      case "human":
        return list.filter((e) => e.human_active);
      case "done":
        return list.filter((e) => e.status === "answered" || e.status === "dismissed" || e.resolved_reason);
      case "open":
      default:
        return list.filter(
          (e) =>
            e.status === "open" &&
            !(e.snooze_until && Date.parse(e.snooze_until) > now)
        );
    }
  }

  function isMoneyLikeEsc(esc) {
    const blob = ((esc.question || "") + " " + (esc.topic || "") + " " + (esc.proposed_answer || "")).toLowerCase();
    if (esc.priority === 0 || esc.dispute_id) return true;
    return /refund|chargeback|dispute|возврат|деньги|спор|legal|юрист/.test(blob);
  }

  /** Resolves with the chosen P0 reason code, or null when the sheet is closed. */
  function pickP0DismissReason(esc, action, reasons) {
    return new Promise((resolve) => {
      let picked = null;
      openSheet((box) => {
        box.appendChild(
          el("div", { class: "sheet-head" }, [
            el("strong", { text: action === "close" ? "✔ Причина закрытия" : "🗑 Причина отклонения" }),
            el("span", { class: "badge danger", text: "P0" }),
          ])
        );
        const body = el("div", { class: "sheet-body" }, [
          el("div", {
            class: "muted",
            text: escShortLabel(esc.id) + ": для P0 нужна причина. Выбор сразу закрывает эскалацию без ответа клиенту." +
              (reasons.some((r) => r.code === "needs_human") ? " «Нужен человек» забирает диалог у AI и оставляет её открытой." : ""),
          }),
        ]);
        reasons.forEach((r) => {
          body.appendChild(
            el("button", {
              class: "btn secondary esc-reason",
              type: "button",
              "data-reason": r.code,
              text: r.label,
              onclick: () => {
                picked = r.code;
                closeSheet();
              },
            })
          );
        });
        box.appendChild(body);
        box.appendChild(
          el("div", { class: "sheet-footer" }, [
            el("button", { class: "btn secondary", type: "button", text: "⬅️ Назад", onclick: closeSheet }),
          ])
        );
      });
      onSheetClosed = () => resolve(picked);
    });
  }

  function p0DismissReasons(esc) {
    return Array.isArray(esc.dismiss_reason_options) && esc.dismiss_reason_options.length
      ? esc.dismiss_reason_options
      : null;
  }

  async function runP0Dismiss(esc, action, reasons) {
    const reason = await pickP0DismissReason(esc, action, reasons);
    if (!reason) return null;
    return runAiEscAction(esc, action, { p0_reason: reason });
  }

  async function runAiEscAction(esc, action, extra) {
    const payload = Object.assign({ action: action }, extra || {});
    const path = "/webapp/api/ai/escalations/" + encodeURIComponent(esc.id) + "/action";
    let res = await api(path, { method: "POST", body: payload });
    if (res && res.needs_reason) {
      if (payload.p0_reason || !Array.isArray(res.reasons) || !res.reasons.length) {
        throw new Error("Причина не принята. Обнови карточку и повтори.");
      }
      return runP0Dismiss(esc, action, res.reasons);
    }
    if (res && res.needs_confirm) {
      const ok = await confirmDialog(
        "Тема денег/спора. Подтвердить отправку ответа клиентскому AI-контуру?"
      );
      if (!ok) return null;
      res = await api(path, { method: "POST", body: Object.assign({}, payload, { confirm: true }) });
    }
    haptic("notify", "success");
    return res;
  }

  async function refreshAiAfterAction(res) {
    await loadAiEscalationsSoft();
    if (res && res.escalation) {
      renderCurrent();
      openAiEscalationDrawer(res.escalation);
    } else {
      closeDrawer();
      renderCurrent();
    }
  }

  const ESC_TEXT_PREVIEW_CHARS = 280;

  function appendEscalationTextBlock(card, label, text, emptyText, alwaysOpen) {
    card.appendChild(el("div", { class: "kpi-label", text: label }));
    const value = String(text || "");
    if (!value) {
      card.appendChild(el("div", { class: "muted", text: emptyText || "—" }));
      return;
    }
    const long = value.length > ESC_TEXT_PREVIEW_CHARS;
    card.appendChild(
      el("div", {
        class: long ? "esc-full-text esc-preview" : "esc-full-text",
        text: value,
      })
    );
    if (alwaysOpen || long) {
      card.appendChild(
        el("button", {
          class: "btn secondary",
          text: "Открыть полностью",
          onclick: () => openEscalationFullText(label, value),
        })
      );
    }
  }

  function openEscalationFullText(label, text) {
    const full = String(text || "");
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: label }),
          el("button", { class: "btn secondary", text: "Закрыть", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "esc-full-open", text: full }));
      box.appendChild(body);
    });
  }

  async function loadAiEscalationDetail(id) {
    haptic("impact", "light");
    openDrawer((box) => box.appendChild(el("div", { class: "card", text: "Загрузка эскалации…" })));
    try {
      const res = await api("/webapp/api/ai/escalations/" + encodeURIComponent(id));
      if (!res || !res.escalation) throw new Error("Нет данных эскалации");
      openAiEscalationDrawer(res.escalation);
    } catch (e) {
      openDrawer((box) => {
        box.appendChild(
          el("div", { class: "row" }, [
            el("strong", { text: "Эскалация" }),
            el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }),
          ])
        );
        box.appendChild(el("div", { class: "err-banner", text: (e && e.message) || String(e) }));
      });
    }
  }

  function openAiEscalationDrawer(esc) {
    haptic("impact", "light");
    openDrawer((box) => {
      const badges = [];
      const p0Reasons = p0DismissReasons(esc);
      if (p0Reasons || esc.priority === 0) badges.push("P0");
      else if (esc.priority >= 2) badges.push("P2");
      else badges.push("P1");
      if ((Number(esc.occurrences) || 0) >= 3) badges.push("Hot ×" + esc.occurrences);
      if (esc.human_active) badges.push("Human");
      const open = String(esc.status || "") === "open";
      const statusEl = el("span", {
        class: "mono muted",
        text: "Статус: " + (esc.status || "—") + (esc.resolved_reason ? " · " + esc.resolved_reason : ""),
      });
      box.appendChild(
        el("div", { class: "row" }, [
          el("strong", { text: "🚨 " + escShortLabel(esc.id) }),
          el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }),
        ])
      );
      const visitorRequest = typeof esc.visitor_request === "string" ? esc.visitor_request : "";
      const requestText = visitorRequest.trim()
        ? visitorRequest
        : esc.full_request || esc.context_excerpt || esc.question || "";
      const modelReplyPresent = typeof esc.model_reply === "string";
      const replyStored = modelReplyPresent
        ? Boolean(String(esc.model_reply).trim())
        : esc.model_reply_stored === true || Boolean(esc.full_reply);
      const replyText = modelReplyPresent
        ? String(esc.model_reply || "")
        : replyStored
          ? esc.full_reply || ""
          : "";
      const detailCard = el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("span", { class: "badge", text: badges.join(" · ") || esc.status || "—" }),
          statusEl,
        ]),
        el("div", { class: "kpi-label", text: "Тема" }),
        el("div", { class: "esc-full-text", text: esc.topic || "—" }),
      ]);
      appendEscalationTextBlock(detailCard, "Запрос", requestText, "—", true);
      if (esc.question && esc.question !== requestText) {
        appendEscalationTextBlock(detailCard, "Вопрос", esc.question, "—");
      }
      appendEscalationTextBlock(
        detailCard,
        "Ответ модели",
        replyStored ? replyText : "",
        "Ответ модели не сохранён",
        true
      );
      if (esc.proposed_answer) {
        appendEscalationTextBlock(detailCard, "Предложенный ответ", esc.proposed_answer, "—");
      }
      if (esc.answer_text) {
        appendEscalationTextBlock(detailCard, "Ответ оператора", esc.answer_text, "—");
      }
      box.appendChild(detailCard);

      if (!open) {
        box.appendChild(
          el("div", { class: "card muted", text: "Эскалация уже закрыта — действий нет." })
        );
        return;
      }

      const flags = (state.boot && state.boot.flags) || {};
      if (flags.assistant_enabled === false) {
        box.appendChild(
          el("div", { class: "err-banner", text: "Кнопки управления выключены (OWNER_ASSISTANT_ENABLED=false)." })
        );
        return;
      }

      const actions = el("div", { class: "card" }, [el("strong", { text: "Действия" })]);
      const btnRow = el("div", { class: "row", style: "flex-wrap:wrap;gap:8px" });

      const addAct = (label, cls, fn) => {
        btnRow.appendChild(
          el("button", {
            class: "btn " + (cls || ""),
            text: label,
            onclick: async () => {
              try {
                const res = await fn();
                if (res) await refreshAiAfterAction(res);
              } catch (e) {
                notifyAlert(e.message || String(e));
              }
            },
          })
        );
      };

      if (esc.proposed_answer) {
        addAct("✅ Approve", "success", async () => {
          const ok = await confirmDialog(
            isMoneyLikeEsc(esc)
              ? "Money/legal тема. Отправить предложенный ответ?"
              : "Отправить предложенный ответ клиентскому AI?"
          );
          if (!ok) return null;
          return runAiEscAction(esc, "approve", { confirm: true });
        });
      }

      addAct("✏️ Edit & send", "primary", async () => {
        const draft = prompt("Отредактируй ответ и отправь:", esc.proposed_answer || "");
        if (draft == null) return null;
        const text = String(draft).trim();
        if (!text) {
          notifyAlert("Пустой ответ");
          return null;
        }
        const ok = await confirmDialog("Отправить отредактированный ответ?");
        if (!ok) return null;
        return runAiEscAction(esc, "approve_edit", { answer_text: text, confirm: true });
      });

      addAct("🗑 Dismiss", "danger", async () => {
        if (p0Reasons) return runP0Dismiss(esc, "dismiss", p0Reasons);
        const ok = await confirmDialog("Отклонить эскалацию без ответа клиенту?");
        if (!ok) return null;
        return runAiEscAction(esc, "dismiss", { reason: "dismissed" });
      });

      addAct("👤 Handoff", "", async () => {
        const ok = await confirmDialog("Забрать диалог у AI (human handoff)?");
        if (!ok) return null;
        return runAiEscAction(esc, "handoff");
      });

      addAct("✔ Close", "secondary", async () => {
        if (p0Reasons) return runP0Dismiss(esc, "close", p0Reasons);
        const ok = await confirmDialog("Закрыть эскалацию (dismiss reason=closed)?");
        if (!ok) return null;
        return runAiEscAction(esc, "close");
      });

      actions.appendChild(btnRow);
      box.appendChild(actions);
    });
  }

  function renderAiQueuePanel() {
    const filters = [
      { id: "open", label: "Open" },
      { id: "hot", label: "Hot" },
      { id: "snoozed", label: "Snoozed" },
      { id: "human", label: "Human" },
      { id: "done", label: "Done" },
    ];
    mainEl.appendChild(
      el("div", { class: "chips scroll" },
        filters.map((f) =>
          el("button", {
            class: "chip" + (state.aiFilter === f.id ? " active" : ""),
            text: f.label,
            onclick: () => {
              state.aiFilter = f.id;
              renderCurrent();
            },
          })
        )
      )
    );

    const items = filterAiEscalationsClient(state.aiEscalations, state.aiFilter);
    const card = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "🚨 AI эскалации" }),
        el("span", {
          class: "badge " + (state.aiOpenCount > 0 ? "warn" : "ok"),
          text: state.aiOpenCount == null ? "—" : String(state.aiOpenCount) + " open",
        }),
      ]),
    ]);
    if (!state.aiEscalations) {
      card.appendChild(el("div", { class: "muted", text: "Загрузка эскалаций…" }));
    } else if (!items.length) {
      card.appendChild(
        el("div", {
          class: "muted",
          text: state.aiFilter === "open" ? "Очередь пуста — AI справляется" : "Нет элементов для фильтра.",
        })
      );
    } else {
      items.forEach((esc) => {
        const row = el("div", { class: "list-item" }, [
          el("div", {
            onclick: () => loadAiEscalationDetail(esc.id),
          }, [
            el("div", { class: "row" }, [
              el("strong", { text: escShortLabel(esc.id) }),
              el("span", {
                class: "badge " + (esc.priority === 0 ? "danger" : (Number(esc.occurrences) || 0) >= 3 ? "warn" : ""),
                text: esc.status + (esc.occurrences > 1 ? " · ×" + esc.occurrences : ""),
              }),
            ]),
            el("div", { text: esc.topic || "Без темы" }),
            el("div", {
              class: "muted",
              text: (esc.question || "").slice(0, 120) || "—",
            }),
          ]),
        ]);
        if (String(esc.status || "") === "open") {
          const quick = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:8px" });
          const qBtn = (label, cls, action, needsAnswer) => {
            if (needsAnswer && !esc.proposed_answer) return;
            quick.appendChild(
              el("button", {
                class: "btn secondary",
                style: "padding:6px 10px;font-size:12px",
                text: label,
                onclick: async (ev) => {
                  ev.stopPropagation();
                  try {
                    const ok = await confirmDialog(label + " · " + escShortLabel(esc.id) + "?");
                    if (!ok) return;
                    const res = await runAiEscAction(esc, action, { confirm: true });
                    if (res) {
                      await loadAiEscalationsSoft();
                      renderCurrent();
                      if (res.escalation) openAiEscalationDrawer(res.escalation);
                    }
                  } catch (e) {
                    notifyAlert(e.message || String(e));
                  }
                },
              })
            );
          };
          qBtn("✅", "success", "approve", true);
          qBtn("🗑", "danger", "dismiss", false);
          qBtn("👤", "", "handoff", false);
          row.appendChild(quick);
        }
        card.appendChild(row);
      });
    }
    mainEl.appendChild(card);
  }

  function renderQueueTab() {
    mainEl.appendChild(
      el("div", { class: "chips" }, [
        el("button", {
          class: "chip" + (state.queuePanel !== "ai" ? " active" : ""),
          text: "Операции",
          onclick: () => {
            state.queuePanel = "ops";
            renderCurrent();
          },
        }),
        el("button", {
          class: "chip" + (state.queuePanel === "ai" ? " active" : ""),
          text: "AI" + (state.aiOpenCount != null ? " · " + state.aiOpenCount : ""),
          onclick: async () => {
            state.queuePanel = "ai";
            await loadTabData("queue");
          },
        }),
      ])
    );

    if (state.queuePanel === "ai") {
      renderAiQueuePanel();
      return;
    }

    const flags = (state.boot && state.boot.flags) || {};
    const stuck = state.boot && state.boot.stuck;
    if (stuck) {
      const sCard = el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "⏳ Зависшие заказы" }),
          el("span", { class: "badge " + (stuck.items.length ? "warn" : "ok"), text: String(stuck.items.length) }),
        ]),
      ]);
      if (!stuck.items.length) {
        sCard.appendChild(el("div", { class: "muted", text: "Зависших заказов нет." }));
      } else {
        stuck.items.slice(0, 10).forEach((it) => {
          sCard.appendChild(
            el("div", { class: "list-item", onclick: () => openOrderDrawer(it.kind, it.id) }, [
              el("div", { class: "row" }, [
                el("strong", { text: it.kind + " · " + it.age_hours + " ч" }),
                el("span", { text: fmtMoney(it.amount_minor, it.currency) }),
              ]),
              el("div", { class: "muted", text: (it.customer || "—") + " · " + (it.ref || it.id) }),
            ])
          );
        });
      }
      mainEl.appendChild(sCard);
    }

    const mod = state.moderation;
    if (mod) {
      const mCard = el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "🛡 Жалобы (" + mod.pending + ")" }),
          el("span", { class: "badge", text: mod.actions_enabled ? "Действия вкл" : "Только чтение" }),
        ]),
      ]);
      if (!mod.items.length) {
        mCard.appendChild(el("div", { class: "muted", text: "Жалоб в очереди нет." }));
      } else {
        mod.items.forEach((it) => {
          const itemBox = el("div", { class: "list-item" }, [
            el("div", { class: "row" }, [
              el("strong", { text: it.reason || "Жалоба" }),
              el("span", { class: "mono", text: it.id.slice(-8) }),
            ]),
            it.content_title ? el("div", { class: "muted", text: it.content_title + (it.creator_slug ? " · @" + it.creator_slug : "") }) : null,
            it.detail ? el("div", { class: "muted", text: it.detail }) : null,
          ]);
          if (flags.assistant_enabled && mod.actions_enabled) {
            const btns = el("div", { class: "chips" }, [
              el("button", {
                class: "btn secondary",
                text: "Отклонить",
                onclick: async (ev) => {
                  ev.stopPropagation();
                  try {
                    await runAction({ action: "report.dismiss", object_type: "content_report", object_id: it.id }, "Отклонить жалобу?");
                    await loadTabData("queue");
                  } catch (e) { notifyAlert(e.message); }
                },
              }),
              el("button", {
                class: "btn success",
                text: "Решена",
                onclick: async (ev) => {
                  ev.stopPropagation();
                  try {
                    await runAction({ action: "report.resolve", object_type: "content_report", object_id: it.id }, "Закрыть жалобу как решённую?");
                    await loadTabData("queue");
                  } catch (e) { notifyAlert(e.message); }
                },
              }),
            ]);
            if (it.can_takedown) {
              btns.appendChild(
                el("button", {
                  class: "btn danger",
                  text: "Снять контент",
                  onclick: async (ev) => {
                    ev.stopPropagation();
                    const reason = window.prompt("Причина снятия (от 3 символов):");
                    if (!reason || reason.trim().length < 3) return;
                    try {
                      await runAction(
                        { action: "report.takedown", object_type: "content_report", object_id: it.id, payload: { reason: reason.trim() } },
                        "Снять контент с сайта и закрыть жалобу?"
                      );
                      await loadTabData("queue");
                    } catch (e) { notifyAlert(e.message); }
                  },
                })
              );
            }
            itemBox.appendChild(btns);
          }
          mCard.appendChild(itemBox);
        });
      }
      mainEl.appendChild(mCard);
    }

    const cr = state.creators;
    const cCard = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "🧑‍🎤 Креаторы" }),
        el("div", { class: "chips" }, [
          el("button", {
            class: "chip" + (state.creatorState === "pending" ? " active" : ""),
            text: "Ждут",
            onclick: async () => { state.creatorState = "pending"; await loadTabData("queue"); },
          }),
          el("button", {
            class: "chip" + (state.creatorState === "enabled" ? " active" : ""),
            text: "Активные",
            onclick: async () => { state.creatorState = "enabled"; await loadTabData("queue"); },
          }),
        ]),
      ]),
    ]);
    if (cr && cr.items.length) {
      cr.items.forEach((it) => {
        const box = el("div", { class: "list-item" }, [
          el("div", { class: "row" }, [
            el("strong", { text: "@" + it.slug + (it.display_name ? " · " + it.display_name : "") }),
            el("span", {
              class: "badge " + (it.kyc_verified ? "ok" : it.kyc_under_review ? "warn" : "danger"),
              text: it.kyc_verified ? "KYC OK" : it.kyc_under_review ? "На проверке" : "Нет KYC",
            }),
          ]),
          it.owner ? el("div", { class: "muted", text: it.owner }) : null,
        ]);
        const btns = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:8px" });
        btns.appendChild(
          el("button", {
            class: "btn",
            text: "Карточка",
            onclick: async (ev) => {
              ev.stopPropagation();
              await openCreatorHub(it.id);
            },
          })
        );
        if (flags.assistant_enabled && cr.actions_enabled) {
          const addBtn = (cls, label, action, confirm) => {
            btns.appendChild(
              el("button", {
                class: "btn " + cls,
                text: label,
                onclick: async (ev) => {
                  ev.stopPropagation();
                  try {
                    await runAction({ action: action, object_type: "creator_profile", object_id: it.id }, confirm);
                    await loadTabData("queue");
                  } catch (e) { notifyAlert(e.message); }
                },
              })
            );
          };
          if (!it.enabled && it.kyc_verified) {
            addBtn("success", "Активировать", "creator.approve", "Активировать креатора @" + it.slug + "?");
          } else if (!it.enabled && !it.kyc_verified) {
            addBtn("success", "KYC подтверждён", "creator.kyc_verify", "Отметить KYC подтверждённым для @" + it.slug + "?");
            if (!it.kyc_under_review) {
              addBtn("", "На проверке", "creator.kyc_review", "Пометить KYC «на проверке» для @" + it.slug + "?");
            }
            addBtn("", "Напомнить", "creator.kyc_remind", "Отправить напоминание о верификации @" + it.slug + "?");
            addBtn("danger", "Отклонить", "creator.reject", "Отклонить заявку @" + it.slug + "?");
          } else if (it.enabled) {
            addBtn("danger", "Отключить", "creator.disable", "Отключить креатора @" + it.slug + "?");
          }
        }
        box.appendChild(btns);
        cCard.appendChild(box);
      });
    } else {
      cCard.appendChild(el("div", { class: "muted", text: "Список пуст." }));
    }
    mainEl.appendChild(cCard);

    const dCard = el("div", { class: "card" }, [
      el("strong", { text: "⚖️ Поиск диспута" }),
      el("div", { class: "row" }, [
        el("input", {
          type: "text",
          placeholder: "ID диспута (например PP-R-…)",
          value: state.disputeSearch,
          oninput: (e) => { state.disputeSearch = e.target.value; },
        }),
        el("button", {
          class: "btn",
          text: "Найти",
          onclick: async () => {
            const id = state.disputeSearch.trim();
            if (!id) return;
            try {
              const res = await api("/webapp/api/disputes/" + encodeURIComponent(id));
              state.disputeResult = res.dispute;
              renderCurrent();
            } catch (e) { notifyAlert(e.message); }
          },
        }),
      ]),
    ]);
    if (state.disputeResult) {
      const d = state.disputeResult;
      dCard.appendChild(
        el("div", { class: "list-item" }, [
          el("div", { class: "row" }, [
            el("span", { class: "mono", text: d.external_dispute_id || d.id }),
            el("span", { class: "badge danger", text: d.status + " · " + d.contest_state }),
          ]),
          el("div", { text: fmtMoney(d.amount_minor, d.currency) + " · " + (d.customer || "—") }),
          d.can_stop && flags.assistant_enabled
            ? el("button", {
                class: "btn danger",
                text: "🛑 Стоп авто-оспаривание",
                onclick: async () => {
                  try {
                    await runAction({ action: "dispute.stop_auto", object_type: "payment_dispute", object_id: d.id }, "Остановить авто-оспаривание диспута?");
                    const refreshed = await api("/webapp/api/disputes/" + encodeURIComponent(d.id));
                    state.disputeResult = refreshed.dispute;
                    renderCurrent();
                  } catch (e) { notifyAlert(e.message); }
                },
              })
            : null,
        ])
      );
    }
    mainEl.appendChild(dCard);
  }

  function fmtUsdFromMinor(minor) {
    if (minor === undefined || minor === null || !Number.isFinite(Number(minor))) return "—";
    return "$" + (Number(minor) / 100).toFixed(2);
  }

  function creatorKycBadge(c) {
    if (c.kyc_verified) return el("span", { class: "badge ok", text: "KYC✓" });
    if (c.kyc_under_review) return el("span", { class: "badge warn", text: "На проверке" });
    return el("span", { class: "badge danger", text: "Нет KYC" });
  }

  /** HF list exposes OWNER_WRITE as actions_enabled; detail may omit it (pre-#104). */
  function inheritActionsEnabledFromList(c) {
    if (!c || c.actions_enabled) return c;
    if (state.creators && state.creators.actions_enabled) c.actions_enabled = true;
    return c;
  }

  function hubWritesEnabled(c) {
    const flags = (state.boot && state.boot.flags) || {};
    inheritActionsEnabledFromList(c);
    return Boolean(flags.assistant_enabled && c && c.actions_enabled);
  }

  function hubWriteGateLabel() {
    const flags = (state.boot && state.boot.flags) || {};
    if (!flags.assistant_enabled) return "Управление выкл";
    return "Запись выключена";
  }

  function appendCreatorActionButtons(container, c, after) {
    if (!hubWritesEnabled(c)) return;
    const addBtn = (cls, label, action, confirm) => {
      container.appendChild(
        el("button", {
          class: "btn " + cls,
          text: label,
          onclick: async () => {
            try {
              await runAction({ action: action, object_type: "creator_profile", object_id: c.id }, confirm);
              if (after) await after();
            } catch (e) { notifyAlert(e.message); }
          },
        })
      );
    };
    if (!c.enabled && c.kyc_verified) {
      addBtn("success", "Активировать", "creator.approve", "Активировать креатора @" + c.slug + "?");
    } else if (!c.enabled && !c.kyc_verified) {
      addBtn("success", "KYC подтверждён", "creator.kyc_verify", "Отметить KYC подтверждённым для @" + c.slug + "?");
      if (!c.kyc_under_review) {
        addBtn("", "На проверке", "creator.kyc_review", "Пометить KYC «на проверке» для @" + c.slug + "?");
      }
      addBtn("", "Напомнить", "creator.kyc_remind", "Отправить напоминание о верификации @" + c.slug + "?");
      addBtn("danger", "Отклонить", "creator.reject", "Отклонить заявку @" + c.slug + "?");
    } else if (c.enabled) {
      addBtn("danger", "Отключить", "creator.disable", "Отключить креатора @" + c.slug + "?");
    }
  }

  function renderHubStub(title) {
    return el("div", { class: "card" }, [
      el("strong", { text: title }),
      el("div", {
        class: "muted",
        text: "Нет полного GET detail с сайта — секция недоступна. Обнови или открой снова после HF.",
      }),
    ]);
  }

  /** Empty-state card when detail is present but section has nothing to show. */
  function hubEmptyState(title, message) {
    return el("div", { class: "card" }, [
      el("strong", { text: title }),
      el("div", { class: "muted", text: message }),
    ]);
  }

  function renderHubOverview(c) {
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    const head = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "@" + c.slug + (c.display_name ? " · " + c.display_name : "") }),
        el("div", { class: "chips" }, [
          el("span", { class: "badge " + (c.enabled ? "ok" : "warn"), text: c.enabled ? "Вкл" : "Выкл" }),
          creatorKycBadge(c),
        ]),
      ]),
      el("div", { class: "muted", text: "v" + (c.version || 0) + (c.created_at ? " · создан " + c.created_at : "") }),
      c.owner ? el("div", { class: "muted", text: "Владелец: " + c.owner }) : null,
      !c.detail_available
        ? el("div", { class: "muted", text: "Сводка кабинета ограничена: полный GET detail ещё не на сайте — показаны поля из очереди." })
        : null,
    ]);
    wrap.appendChild(head);

    const actions = el("div", { class: "card" }, [el("strong", { text: "Быстрые действия" })]);
    const actionRow = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:8px" });
    appendCreatorActionButtons(actionRow, c, async () => {
      await openCreatorHub(c.id, state.hubSection);
      await loadTabData("queue");
    });
    if (c.admin_path) {
      actionRow.appendChild(
        el("button", {
          class: "btn secondary",
          text: "🌐 В админке",
          onclick: () => {
            const base = (state.boot && state.boot.site_base) || "";
            const path = c.admin_path.startsWith("http")
              ? c.admin_path
              : (base ? base.replace(new RegExp("/+$"), "") + c.admin_path : c.admin_path);
            if (tg && typeof tg.openLink === "function" && path.startsWith("http")) {
              try { tg.openLink(path); return; } catch {}
            }
            if (path.startsWith("http")) window.open(path, "_blank");
            else notifyAlert(path);
          },
        })
      );
    }
    actions.appendChild(actionRow);
    wrap.appendChild(actions);

    const summary = el("div", { class: "card" }, [el("strong", { text: "Сводка кабинета" })]);
    const lines = [];
    if (c.detail_available) {
      lines.push("Профиль: " + (c.tagline || c.profile_bio || c.bio ? "заполнен" : "пусто") + " · avatar " + (c.has_avatar ? "✓" : "—"));
      const cam = c.webcam_booking_enabled === true ? "ON" : c.webcam_booking_enabled === false ? "OFF" : "—";
      lines.push(
        "Бронь: webcam " + cam +
          " · " + fmtUsdFromMinor(c.webcam_booking_price_minor) + "/10м" +
          " · " + (c.webcam_practices_count != null ? c.webcam_practices_count : "—") + " усл."
      );
      lines.push(
        "Кастомы: " + (c.personal_customs_count != null ? c.personal_customs_count : "—") + " personal" +
          (c.group_optin === true ? " · group opt-in" : c.group_optin === false ? " · group off" : "")
      );
      lines.push(
        "Лайв: tip-menu " + (c.tip_menu_count != null ? c.tip_menu_count : "—") +
          " · admission " + fmtUsdFromMinor(c.admission_fiat_minor)
      );
      lines.push(
        "Кошелёк: " + (c.payout_network || "—") +
          (c.payout_wallet_masked ? " · " + c.payout_wallet_masked : " · не задан")
      );
      const earn = c.earnings;
      if (earn) {
        const balN = earn.balances && earn.balances.length ? earn.balances.length + " вал." : null;
        lines.push(
          "Доход: к выплате " +
            fmtMoney(earn.unpaid_minor != null ? earn.unpaid_minor : 0, earn.currency || "USD") +
            (balN ? " · " + balN : "") +
            (earn.recent_count != null ? " · recent " + earn.recent_count : "") +
            (earn.needs_payout_wallet ? " · нужен кошелёк" : "")
        );
      } else {
        lines.push("Доход: нет начислений");
      }
    } else {
      lines.push("Профиль / бронь / кастомы / лайв / кошелёк / доход: ждут HF GET /api/owner/creators/{id}.");
      lines.push("KYC и статус выше — из очереди (Ждут / Активные).");
    }
    lines.forEach((t) => summary.appendChild(el("div", { class: "muted", text: t })));
    wrap.appendChild(summary);
    return wrap;
  }

  function renderHubProfile(c) {
    if (!c.detail_available) return renderHubStub("Профиль");
    const canEdit = hubWritesEnabled(c);
    const cardOn = c.about_card_enabled !== false;
    const head = el("div", { class: "row" }, [
      el("strong", { text: "Профиль" }),
      canEdit
        ? el("button", {
            class: "btn",
            text: "Править",
            onclick: () => openProfileEditSheet(c),
          })
        : el("span", { class: "muted", text: hubWriteGateLabel() }),
    ]);
    const card = el("div", { class: "card" }, [head]);
    const genderText =
      c.model_gender === "other" && c.model_gender_custom
        ? genderLabel("other") + ": " + c.model_gender_custom
        : genderLabel(c.model_gender || "");
    const safeRows = [
      ["Имя", c.model_name || c.display_name || "—"],
      ["Слоган", c.tagline || "—"],
      ["Bio профиля", c.profile_bio || "—"],
      ["Пол", genderText || "—"],
      ["О себе", c.bio || "—"],
      ["Локация", c.location || "—"],
      ["Спеки", c.specs || "—"],
      ["Instagram", c.url_instagram || "—"],
      ["X / Twitter", c.url_twitter || "—"],
      ["OnlyFans", c.url_onlyfans || "—"],
      ["Fansly", c.url_fansly || "—"],
      ["Порядок", c.about_sort_order != null ? String(c.about_sort_order) : "—"],
    ];
    card.appendChild(
      el("div", { class: "row" }, [
        el("span", { class: "muted", text: "@slug" }),
        el("span", { text: "@" + c.slug }),
      ])
    );
    card.appendChild(
      el("div", { class: "row" }, [
        el("span", { class: "muted", text: "Карточка" }),
        el("span", { text: cardOn ? "Вкл (публичная)" : "Выкл (скрыта)" }),
      ])
    );
    safeRows.forEach(([k, v]) => {
      const row = el("div", {
        class: "row" + (canEdit ? " tap" : ""),
        style: canEdit ? "cursor:pointer" : "",
        onclick: canEdit ? () => openProfileEditSheet(c) : undefined,
      }, [
        el("span", { class: "muted", text: k }),
        el("span", { text: v }),
      ]);
      card.appendChild(row);
    });
    if (canEdit) {
      const actions = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:4px" });
      actions.appendChild(
        el("button", {
          class: "btn secondary",
          text: "Изменить ник",
          onclick: () => openSlugChangeSheet(c),
        })
      );
      actions.appendChild(
        el("button", {
          class: "btn " + (cardOn ? "danger" : "success"),
          text: cardOn ? "Выкл. карточку" : "Вкл. карточку",
          onclick: () => toggleAboutCardEnabled(c, !cardOn),
        })
      );
      card.appendChild(actions);
    }
    return card;
  }

  function openSlugChangeSheet(c) {
    const draft = { slug: "" };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Смена @slug · @" + c.slug }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Новый ник" }));
      const input = el("input", {
        type: "text",
        maxlength: "40",
        placeholder: "без @",
        oninput: (e) => { draft.slug = e.target.value; },
      });
      body.appendChild(input);
      body.appendChild(
        el("div", {
          class: "muted",
          text: "Старые ссылки /about/@" + c.slug + " сломаются.",
        })
      );
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn danger",
            text: "Изменить ник",
            onclick: async () => {
              const next = String(draft.slug || "").trim().replace(/^@/, "").toLowerCase();
              if (!/^[a-z0-9_]{3,32}$/.test(next)) {
                notifyAlert("Ник: 3–32 символа, латиница/цифры/_.");
                return;
              }
              if (next === String(c.slug || "").toLowerCase()) {
                notifyAlert("Ник не изменился.");
                return;
              }
              try {
                const ok = await typedConfirmDialog(
                  "Старые ссылки /about/@" + c.slug + " сломаются.\\nНовый ник: @" + next,
                  next,
                  "Смена @slug"
                );
                if (!ok) return;
                await runCreatorAction(
                  c,
                  "creator.profile.set_slug",
                  { slug: next },
                  "Изменить ник на @" + next + "?",
                  "profile"
                );
              } catch (e) {
                notifyAlert(e.message || "Не удалось сменить ник.");
              }
            },
          }),
        ])
      );
    });
  }

  async function toggleAboutCardEnabled(c, enabled) {
    if (!hubWritesEnabled(c)) {
      notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    try {
      const msg = enabled
        ? "Публичная карточка @" + c.slug + " будет включена."
        : "Публичная карточка @" + c.slug + " будет скрыта.";
      const ok = await typedConfirmDialog(msg, "@" + c.slug, enabled ? "Вкл. карточку" : "Выкл. карточку");
      if (!ok) return;
      await runCreatorAction(
        c,
        "creator.card.set_enabled",
        { enabled: Boolean(enabled) },
        msg,
        "profile"
      );
    } catch (e) {
      notifyAlert(e.message || "Не удалось изменить карточку.");
    }
  }

  function openProfileEditSheet(c) {
    const draft = {
      model_name: c.model_name || "",
      tagline: c.tagline || "",
      profile_bio: c.profile_bio || "",
      bio: c.bio || "",
      location: c.location || "",
      specs: c.specs || "",
      model_gender: c.model_gender || "",
      model_gender_custom: c.model_gender_custom || "",
      url_instagram: c.url_instagram || "",
      url_twitter: c.url_twitter || "",
      url_onlyfans: c.url_onlyfans || "",
      url_fansly: c.url_fansly || "",
      about_sort_order: c.about_sort_order != null ? Number(c.about_sort_order) : 0,
    };
    const baseline = { ...draft };

    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Профиль · @" + c.slug }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      const field = (label, key, opts) => {
        body.appendChild(el("div", { class: "field-label", text: label }));
        if (opts && opts.kind === "select") {
          const sel = el("select", { class: "field-input" });
          (opts.options || []).forEach((o) => {
            const opt = document.createElement("option");
            opt.value = o.value;
            opt.textContent = o.label;
            if (o.value === draft[key]) opt.selected = true;
            sel.appendChild(opt);
          });
          sel.addEventListener("change", () => {
            draft[key] = sel.value;
            if (key === "model_gender") {
              const wrap = body.querySelector("[data-gender-custom]");
              if (wrap) wrap.style.display = draft.model_gender === "other" ? "" : "none";
            }
          });
          body.appendChild(sel);
          return;
        }
        const multiline = Boolean(opts && opts.multiline);
        const node = multiline
          ? el("textarea", { rows: String((opts && opts.rows) || 3) })
          : el("input", { type: (opts && opts.type) || "text" });
        if (opts && opts.maxLength) node.setAttribute("maxlength", String(opts.maxLength));
        if (opts && opts.type === "number") {
          node.setAttribute("min", "0");
          node.setAttribute("max", "999");
          node.setAttribute("step", "1");
        }
        node.value = String(draft[key] ?? (opts && opts.type === "number" ? 0 : ""));
        node.addEventListener("input", (e) => {
          draft[key] = e.target.value;
        });
        body.appendChild(node);
      };

      field("Имя", "model_name", { maxLength: 120 });
      field("Слоган", "tagline", { multiline: true, rows: 2, maxLength: 200 });
      field("Bio профиля", "profile_bio", { multiline: true, rows: 3, maxLength: 500 });
      field("Пол", "model_gender", {
        kind: "select",
        options: [
          { value: "", label: "Не указан" },
          { value: "woman", label: "Женщина" },
          { value: "man", label: "Мужчина" },
          { value: "nonbinary", label: "Небинарный" },
          { value: "prefer_not", label: "Не указывать" },
          { value: "other", label: "Другое" },
        ],
      });
      const customWrap = el("div", {
        "data-gender-custom": "1",
        style: draft.model_gender === "other" ? "" : "display:none",
      });
      customWrap.appendChild(el("div", { class: "field-label", text: "Свой вариант пола" }));
      customWrap.appendChild(
        el("input", {
          type: "text",
          maxlength: "80",
          value: draft.model_gender_custom,
          oninput: (e) => { draft.model_gender_custom = e.target.value; },
        })
      );
      body.appendChild(customWrap);
      field("О себе", "bio", { multiline: true, rows: 5, maxLength: 8000 });
      field("Локация", "location", { maxLength: 100 });
      field("Спеки", "specs", { multiline: true, rows: 4, maxLength: 4000 });
      field("Instagram", "url_instagram", { maxLength: 240 });
      field("X / Twitter", "url_twitter", { maxLength: 240 });
      field("OnlyFans", "url_onlyfans", { maxLength: 240 });
      field("Fansly", "url_fansly", { maxLength: 240 });
      field("Порядок", "about_sort_order", { type: "number" });
      body.appendChild(
        el("div", { class: "muted", text: "@slug меняется отдельной кнопкой «Изменить ник»." })
      );
      box.appendChild(body);

      const footer = el("div", { class: "sheet-footer" }, [
        el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
        el("button", {
          class: "btn",
          text: "Сохранить",
          onclick: async () => {
            const sortRaw = Number(draft.about_sort_order);
            const sortOrder = Number.isFinite(sortRaw) ? Math.max(0, Math.min(999, Math.round(sortRaw))) : 0;
            draft.about_sort_order = sortOrder;
            if (draft.model_gender !== "other") draft.model_gender_custom = "";

            const patch = {};
            const diffs = [];
            PROFILE_PATCH_KEYS.forEach((key) => {
              const next = String(draft[key] ?? "").trim();
              const prev = String(baseline[key] ?? "").trim();
              if (next !== prev) {
                patch[key] = next;
                const label =
                  key === "model_name" ? "Имя"
                  : key === "tagline" ? "Слоган"
                  : key === "profile_bio" ? "Bio профиля"
                  : key === "bio" ? "О себе"
                  : key === "location" ? "Локация"
                  : key === "specs" ? "Спеки"
                  : key === "model_gender" ? "Пол"
                  : key === "model_gender_custom" ? "Пол (своё)"
                  : key === "url_instagram" ? "Instagram"
                  : key === "url_twitter" ? "X / Twitter"
                  : key === "url_onlyfans" ? "OnlyFans"
                  : key === "url_fansly" ? "Fansly"
                  : key;
                const show = key === "model_gender" ? genderLabel(next) : clipDiff(next || "—");
                const was = key === "model_gender" ? genderLabel(prev) : clipDiff(prev || "—");
                diffs.push(label + ': "' + was + '" → "' + show + '"');
              }
            });
            const sortChanged = Number(baseline.about_sort_order) !== sortOrder;
            if (sortChanged) {
              diffs.push('Порядок: "' + baseline.about_sort_order + '" → "' + sortOrder + '"');
            }
            if (!diffs.length) {
              notifyAlert("Нет изменений.");
              return;
            }
            const confirmText =
              "Подтвердить изменения @" + c.slug + "?\\n" + diffs.slice(0, 8).join("\\n") +
              (diffs.length > 8 ? "\\n…" : "");
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              let expectedVersion = Number(c.version) || 0;
              if (Object.keys(patch).length) {
                const done = await runAction(
                  {
                    action: "creator.profile.patch",
                    object_type: "creator_profile",
                    object_id: c.id,
                    payload: { ...patch, expected_version: expectedVersion },
                  },
                  confirmText,
                  { alreadyConfirmed: true }
                );
                if (!done) return;
                const nextVer = done && done.execute && done.execute.version;
                expectedVersion = Number.isFinite(Number(nextVer)) ? Number(nextVer) : expectedVersion + 1;
              }
              if (sortChanged) {
                const sortDone = await runAction(
                  {
                    action: "creator.profile.set_sort_order",
                    object_type: "creator_profile",
                    object_id: c.id,
                    payload: { about_sort_order: sortOrder, expected_version: expectedVersion },
                  },
                  confirmText,
                  { alreadyConfirmed: true }
                );
                if (!sortDone) return;
              }
              closeSheet();
              await openCreatorHub(c.id, "profile");
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить.");
            }
          },
        }),
      ]);
      box.appendChild(footer);
    });
  }

  function absSiteMediaUrl(raw) {
    const u = String(raw || "").trim();
    if (!u) return "";
    if (/^https?:\\/\\//i.test(u)) return u;
    if (u.charAt(0) !== "/") return "";
    const base = ((state.boot && state.boot.site_base) || "").replace(new RegExp("/+$"), "");
    return base ? base + u : "";
  }

  function showThumbUnavailable(img) {
    try {
      img.replaceWith(el("div", { class: "muted", text: "Превью недоступно" }));
    } catch {}
  }

  function loadThumbViaProxy(img, kind, creatorId, poolIndex) {
    const q = kind === "pool" && poolIndex != null ? "?i=" + encodeURIComponent(String(poolIndex)) : "";
    fetch("/webapp/api/creators/" + encodeURIComponent(creatorId) + "/media/" + kind + q, {
      headers: { "X-Telegram-Init-Data": initData },
    })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error("proxy"))))
      .then((blob) => {
        if (!blob || !(blob.type || "").startsWith("image/")) throw new Error("not_image");
        img.src = URL.createObjectURL(blob);
      })
      .catch(() => showThumbUnavailable(img));
  }

  function attachAuthedThumb(img, kind, creatorId, directUrl, poolIndex) {
    img.alt = kind || "photo";
    const abs = absSiteMediaUrl(directUrl);
    if (abs) {
      img.onerror = () => {
        img.onerror = null;
        loadThumbViaProxy(img, kind, creatorId, poolIndex);
      };
      img.src = abs;
      return;
    }
    loadThumbViaProxy(img, kind, creatorId, poolIndex);
  }

  function isHeicLikeFile(file) {
    if (!file) return false;
    const name = String(file.name || "").toLowerCase();
    const type = String(file.type || "").toLowerCase();
    if (/image\\/(heic|heif)/i.test(type)) return true;
    if (/\\.heic$|\\.heif$/i.test(name)) return true;
    return false;
  }

  /** Decode via <img>/canvas → JPEG File for upload + local thumb (iPhone HEIC / odd types). */
  function rasterizeImageFileToJpeg(file, maxEdge) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const edge = Math.max(1, Number(maxEdge) || 1600);
          let w = img.naturalWidth || img.width || 0;
          let h = img.naturalHeight || img.height || 0;
          if (!w || !h) {
            reject(new Error("decode"));
            return;
          }
          const scale = Math.min(1, edge / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("canvas"));
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (blob) => {
              URL.revokeObjectURL(url);
              if (!blob) {
                reject(new Error("jpeg"));
                return;
              }
              const outName = String(file.name || "photo").replace(/\\.\\w+$/, "") + ".jpg";
              resolve(new File([blob], outName, { type: "image/jpeg" }));
            },
            "image/jpeg",
            0.88
          );
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("decode"));
      };
      img.src = url;
    });
  }

  async function prepareMediaUploadFile(file) {
    const type = String(file.type || "").toLowerCase();
    const okType = !type || /^image\\/(jpeg|png|webp|gif)$/i.test(type);
    if (okType && !isHeicLikeFile(file)) return file;
    if (isHeicLikeFile(file) || /^image\\//i.test(type) || !type) {
      try {
        return await rasterizeImageFileToJpeg(file, 1600);
      } catch {
        if (isHeicLikeFile(file)) {
          throw new Error("HEIC не поддерживается в Mini App — сохрани фото как JPEG/PNG в Фото и повтори.");
        }
        throw new Error("Не удалось прочитать изображение. Сохрани как JPEG/PNG и повтори.");
      }
    }
    throw new Error("Нужно изображение JPEG, PNG, WebP или GIF (не HEIC).");
  }

  function adminDeepLink(c, kind) {
    const dl = c.deep_links || {};
    const raw =
      kind === "catalog"
        ? dl.catalog_admin || dl.admin || c.admin_path
        : kind === "collaboration"
          ? dl.collaboration_admin || dl.admin || c.admin_path
          : dl.admin || c.admin_path;
    if (!raw) return "";
    const base = (state.boot && state.boot.site_base) || "";
    return String(raw).startsWith("http")
      ? String(raw)
      : (base ? base.replace(new RegExp("/+$"), "") + raw : String(raw));
  }

  async function startMediaHandoff(c, kind) {
    if (!hubWritesEnabled(c)) {
      notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    try {
      const res = await api("/webapp/api/creators/" + encodeURIComponent(c.id) + "/media/handoff", {
        method: "POST",
        body: {
          kind: kind,
          expected_version: Number(c.version) || 0,
        },
      });
      notifyAlert((res && res.message) || "Пришли фото в чат с ботом.");
      try { if (tg && tg.close) tg.close(); } catch {}
    } catch (e) {
      notifyAlert(e.message || "Не удалось начать загрузку.");
    }
  }

  async function uploadPickedMedia(c, kind, file, externalSignal) {
    const fd = new FormData();
    fd.append("file", file, file.name || "photo.jpg");
    fd.append("kind", kind);
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      try { ctrl.abort(); } catch {}
    }, 55000);
    if (externalSignal) {
      if (externalSignal.aborted) ctrl.abort();
      else {
        externalSignal.addEventListener(
          "abort",
          () => {
            try { ctrl.abort(); } catch {}
          },
          { once: true }
        );
      }
    }
    let res;
    try {
      res = await fetch("/webapp/api/creators/" + encodeURIComponent(c.id) + "/media/upload", {
        method: "POST",
        headers: { "X-Telegram-Init-Data": initData },
        body: fd,
        signal: ctrl.signal,
      });
    } catch (err) {
      if (err && (err.name === "AbortError" || err.name === "TimeoutError")) {
        throw new Error("Загрузка прервана или превысила лимит времени (55 с). Попробуй ещё раз или «Из чата».");
      }
      throw new Error((err && err.message) || "Сеть недоступна — не удалось загрузить фото.");
    } finally {
      clearTimeout(timer);
    }
    let json = null;
    try { json = await res.json(); } catch {}
    if (!res.ok || !(json && json.ok && json.storage_key)) {
      const msg = (json && (json.message || json.error)) || ("HTTP " + res.status);
      throw new Error(typeof msg === "string" ? msg : "Не удалось загрузить фото.");
    }
    return json;
  }

  function pickMediaFile() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.heic,.heif";
      input.style.display = "none";
      const done = (file) => {
        try { input.remove(); } catch {}
        resolve(file || null);
      };
      input.onchange = () => done(input.files && input.files[0] ? input.files[0] : null);
      input.oncancel = () => done(null);
      document.body.appendChild(input);
      input.click();
    });
  }

  async function addMediaFromFile(c, kind) {
    if (!hubWritesEnabled(c)) {
      await notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    let cancelled = false;
    const ac = new AbortController();
    let localPreviewUrl = "";
    try {
      const picked = await pickMediaFile();
      if (!picked) return;
      let file;
      try {
        file = await prepareMediaUploadFile(picked);
      } catch (prepErr) {
        await notifyAlert((prepErr && prepErr.message) || "Не удалось подготовить фото.");
        return;
      }
      // Vercel serverless request body ~4.5 MiB — gate early with a clear path.
      const maxMiniAppBytes = 4 * 1024 * 1024;
      if (file.size > maxMiniAppBytes) {
        await notifyAlert(
          "Файл слишком большой для Mini App (макс 4 МБ). Сожми фото или нажми «Из чата»."
        );
        return;
      }
      try { localPreviewUrl = URL.createObjectURL(file); } catch {}
      const isBanner = kind === "banner";
      const isPoolAppend = kind === "card_pool";
      const poolCount = Array.isArray(c.card_images) ? c.card_images.length : 0;
      const confirmText = isBanner
        ? "Поставить баннер для @" + c.slug + "?"
        : isPoolAppend
          ? "Добавить фото в пул @" + c.slug + " (" + poolCount + "/5)?\\nСуществующие фото останутся — это дополнение, не замена."
          : "Заменить аватар @" + c.slug + "?";
      const dangerOk = await confirmDialog(confirmText);
      if (!dangerOk) return;
      showBusySheet("Загружаю фото…", {
        onCancel: () => {
          cancelled = true;
          try { ac.abort(); } catch {}
        },
      });
      let uploaded;
      try {
        uploaded = await uploadPickedMedia(c, kind, file, ac.signal);
      } finally {
        closeSheet();
      }
      if (cancelled) return;
      if (isBanner) {
        await runCreatorAction(
          c,
          "creator.media.set_banner",
          { storage_key: uploaded.storage_key },
          "Поставить баннер?",
          "media"
        );
      } else {
        await runCreatorAction(
          c,
          "creator.media.set_avatar",
          { storage_key: uploaded.storage_key, mode: kind === "avatar" ? "replace" : "append" },
          isPoolAppend ? "Добавить фото в пул?" : "Заменить аватар?",
          "media"
        );
      }
    } catch (e) {
      try { closeSheet(); } catch {}
      if (cancelled || (e && e.name === "AbortError")) return;
      await notifyAlert((e && e.message) || "Не удалось добавить фото.");
    } finally {
      if (localPreviewUrl) {
        try { URL.revokeObjectURL(localPreviewUrl); } catch {}
      }
    }
  }

  async function removeCardPoolKey(c, key) {
    if (!hubWritesEnabled(c)) {
      notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    try {
      const ok = await confirmDialog("Удалить это фото из пула @" + c.slug + "?");
      if (!ok) return;
      const nextKeys = (c.card_images || []).map((x) => x.key).filter((k) => k && k !== key);
      await runCreatorAction(
        c,
        "creator.media.set_card_pool",
        { keys: nextKeys },
        "Удалить фото?",
        "media"
      );
    } catch (e) {
      notifyAlert(e.message || "Не удалось удалить фото.");
    }
  }

  async function clearBanner(c) {
    if (!hubWritesEnabled(c)) {
      notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    try {
      const ok = await confirmDialog("Убрать баннер @" + c.slug + "?");
      if (!ok) return;
      await runCreatorAction(
        c,
        "creator.media.clear_banner",
        {},
        "Убрать баннер?",
        "media"
      );
    } catch (e) {
      notifyAlert(e.message || "Не удалось убрать баннер.");
    }
  }

  function renderHubMedia(c) {
    if (!c.detail_available) return renderHubStub("Медиа");
    const canEdit = hubWritesEnabled(c);
    const pool = Array.isArray(c.card_images) ? c.card_images.slice(0, 5) : [];
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });

    const poolCard = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "Фото карточки" }),
        el("span", { class: "muted", text: pool.length + "/5" }),
      ]),
      el("div", {
        class: "muted",
        text: "Обложка случайная при каждом показе — без фиксированного primary.",
      }),
    ]);
    if (!canEdit) {
      poolCard.appendChild(el("div", { class: "muted", text: hubWriteGateLabel() }));
    }
    const grid = el("div", { class: "media-grid" });
    pool.forEach((item, idx) => {
      const slot = el("div", { class: "media-slot filled" });
      const img = el("img", { alt: "photo " + (idx + 1) });
      slot.appendChild(img);
      attachAuthedThumb(img, "pool", c.id, item.url, idx);
      if (canEdit) {
        slot.appendChild(
          el("button", {
            class: "slot-x",
            type: "button",
            text: "×",
            title: "Удалить",
            onclick: (e) => {
              e.stopPropagation();
              removeCardPoolKey(c, item.key);
            },
          })
        );
      }
      grid.appendChild(slot);
    });
    if (canEdit && pool.length < 5) {
      grid.appendChild(
        el("button", {
          class: "media-slot add",
          type: "button",
          text: "+ Добавить",
          onclick: () => addMediaFromFile(c, "card_pool"),
        })
      );
    }
    poolCard.appendChild(grid);
    if (!pool.length) {
      poolCard.appendChild(
        el("div", {
          class: "muted",
          text: canEdit
            ? "Пул пуст — добавь до 5 фото (файл или из чата) либо из каталога в админке."
            : "Пул пуст — добавь до 5 фото или из каталога в админке.",
        })
      );
    }
    if (canEdit) {
      const row = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:6px" });
      if (pool.length < 5) {
        row.appendChild(
          el("button", {
            class: "btn",
            text: "Добавить",
            onclick: () => addMediaFromFile(c, "card_pool"),
          })
        );
        row.appendChild(
          el("button", {
            class: "btn secondary",
            text: "Из чата",
            onclick: () => startMediaHandoff(c, "card_pool"),
          })
        );
      }
      poolCard.appendChild(row);
    }
    wrap.appendChild(poolCard);

    const bannerCard = el("div", { class: "card" }, [el("strong", { text: "Баннер" })]);
    if (c.has_banner || c.banner_url) {
      const img = el("img", { class: "thumb banner", alt: "banner" });
      bannerCard.appendChild(img);
      attachAuthedThumb(img, "banner", c.id, c.banner_url);
    } else {
      bannerCard.appendChild(el("div", { class: "muted", text: "Баннер: нет" }));
    }
    if (canEdit) {
      const row = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:6px" });
      row.appendChild(
        el("button", {
          class: "btn",
          text: c.has_banner || c.banner_url ? "Заменить баннер" : "Добавить баннер",
          onclick: () => addMediaFromFile(c, "banner"),
        })
      );
      row.appendChild(
        el("button", {
          class: "btn secondary",
          text: "Из чата",
          onclick: () => startMediaHandoff(c, "banner"),
        })
      );
      if (c.has_banner || c.banner_url) {
        row.appendChild(
          el("button", {
            class: "btn danger",
            text: "Убрать баннер",
            onclick: () => clearBanner(c),
          })
        );
      }
      bannerCard.appendChild(row);
    }
    wrap.appendChild(bannerCard);

    const adminUrl = adminDeepLink(c, "catalog");
    const catalog = el("div", { class: "card" }, [
      el("strong", { text: "Каталог" }),
      el("div", { class: "muted", text: "Выбор из каталога — только в админке." }),
    ]);
    if (adminUrl) {
      catalog.appendChild(
        el("button", {
          class: "btn secondary",
          text: "Из каталога (в админке)",
          onclick: () => openAdminDeepLink(adminUrl),
        })
      );
    }
    wrap.appendChild(catalog);
    return wrap;
  }

  function renderHubWallet(c) {
    if (!c.detail_available) return renderHubStub("Кошелёк");
    const canEdit = hubWritesEnabled(c);
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    const hasWallet = Boolean(c.payout_wallet_masked);
    if (!hasWallet) {
      wrap.appendChild(
        hubEmptyState("Кошелёк", "Payout-адрес не задан. Задай кошелёк или открой Доход для сводки.")
      );
    }
    if (c.earnings && c.earnings.needs_payout_wallet) {
      wrap.appendChild(
        el("div", { class: "card" }, [
          el("strong", { text: "Нужен payout-кошелёк" }),
          el("div", {
            class: "muted",
            text:
              "К выплате " +
              fmtMoney(c.earnings.unpaid_minor || 0, c.earnings.currency || "USD") +
              " — без адреса выплаты не уйдут.",
          }),
        ])
      );
    }
    const unpaid =
      c.earnings && c.earnings.unpaid_minor != null
        ? fmtMoney(c.earnings.unpaid_minor, c.earnings.currency || "USD")
        : null;
    wrap.appendChild(
      el("div", { class: "card" }, [
        el("strong", { text: "Кошелёк payout" }),
        el("div", { class: "row" }, [
          el("span", { class: "muted", text: "Тикер" }),
          el("span", { text: c.payout_network || "—" }),
        ]),
        el("div", { class: "row" }, [
          el("span", { class: "muted", text: "Адрес" }),
          el("span", { class: "mono", text: c.payout_wallet_masked || "не задан" }),
        ]),
        el("div", {
          class: "muted",
          text:
            (c.payout_has_extra_id ? "Memo/extra задан · " : "") +
            (unpaid ? "К выплате ≈ " + unpaid : "Маскированный адрес; полный — только при смене."),
        }),
      ])
    );
    const actions = el("div", { class: "card" });
    if (canEdit) {
      actions.appendChild(
        el("button", {
          class: "btn danger",
          text: "Изменить кошелёк",
          onclick: () => openWalletEditSheet(c),
        })
      );
    } else {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    wrap.appendChild(actions);
    wrap.appendChild(
      el("div", { class: "card" }, [
        el("button", {
          class: "btn secondary",
          text: "Доход",
          onclick: () => {
            state.hubSection = hubSectionId(c, "earnings");
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
      ])
    );
    return wrap;
  }

  function hubSectionId(c, key) {
    const hs = c.deep_links && c.deep_links.hub_sections;
    return (hs && hs[key]) || key;
  }

  function openAdminDeepLink(pathOrUrl) {
    if (!pathOrUrl) return;
    const base = (state.boot && state.boot.site_base) || "";
    const path = String(pathOrUrl).startsWith("http")
      ? String(pathOrUrl)
      : (base ? base.replace(new RegExp("/+$"), "") + pathOrUrl : pathOrUrl);
    if (tg && typeof tg.openLink === "function" && path.startsWith("http")) {
      try { tg.openLink(path); return; } catch {}
    }
    if (path.startsWith("http")) window.open(path, "_blank");
    else notifyAlert(path);
  }

  function appendEarningsLine(card, r, fallbackCur) {
    const title = r.label || r.entry_type || r.id || "начисление";
    const amt =
      r.amount_minor != null
        ? fmtMoney(r.amount_minor, r.currency || fallbackCur || "USD")
        : "—";
    card.appendChild(
      el("div", { class: "list-item" }, [
        el("div", { class: "row" }, [
          el("span", { text: title }),
          el("strong", { text: amt }),
        ]),
        el("div", {
          class: "muted",
          text: [r.entry_type, r.created_at].filter(Boolean).join(" · ") || "—",
        }),
      ])
    );
  }

  function renderHubEarnings(c) {
    if (!c.detail_available) return renderHubStub("Доход");
    const earn = c.earnings || {
      balances: [],
      recent: [],
      payouts_recent: [],
      unpaid_minor: 0,
      recent_count: 0,
      needs_payout_wallet: false,
    };
    const balances = Array.isArray(earn.balances) ? earn.balances : [];
    const recent = Array.isArray(earn.recent) ? earn.recent : [];
    const payouts = Array.isArray(earn.payouts_recent) ? earn.payouts_recent : [];
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });

    const head = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "Доход" }),
        el("span", { class: "badge warn", text: "только чтение" }),
      ]),
      el("div", {
        class: "muted",
        text: "Сводка ledger. Mass-payout / clawback — только в админке, здесь нет.",
      }),
    ]);
    head.appendChild(
      el("div", {
        class: "row",
        style: "margin-top:8px",
      }, [
        el("span", { class: "muted", text: "К выплате" }),
        el("strong", {
          text: fmtMoney(earn.unpaid_minor != null ? earn.unpaid_minor : 0, earn.currency || "USD"),
        }),
      ])
    );
    wrap.appendChild(head);

    if (earn.needs_payout_wallet) {
      wrap.appendChild(
        el("div", { class: "card" }, [
          el("strong", { text: "Нужен payout-кошелёк" }),
          el("div", {
            class: "muted",
            text: "Есть сумма к выплате, а кошелёк не задан. Укажи адрес в Кошельке.",
          }),
          el("button", {
            class: "btn danger",
            text: "Кошелёк",
            onclick: () => {
              state.hubSection = hubSectionId(c, "wallet");
              state.hubSubView = "";
              paintCreatorHub(c);
            },
          }),
        ])
      );
    }

    const emptyLedger =
      !balances.length &&
      !recent.length &&
      !payouts.length &&
      !(Number(earn.unpaid_minor) > 0);
    if (emptyLedger) {
      wrap.appendChild(
        hubEmptyState("Пусто", "Начислений пока нет. balances / recent / payouts_recent пусты.")
      );
    }

    if (balances.length) {
      const balCard = el("div", { class: "card" }, [el("strong", { text: "Балансы" })]);
      balances.forEach((b) => {
        const cur = (b.currency || "USD").toUpperCase();
        balCard.appendChild(
          el("div", { class: "list-item" }, [
            el("div", { class: "row" }, [
              el("strong", { text: cur }),
              el("span", {
                text: "к выплате " + fmtMoney(b.payable_minor != null ? b.payable_minor : 0, cur),
              }),
            ]),
            el("div", {
              class: "muted",
              text:
                "начислено " + fmtMoney(b.accrued_minor != null ? b.accrued_minor : 0, cur) +
                " · выплачено " + fmtMoney(b.paid_out_minor != null ? b.paid_out_minor : 0, cur),
            }),
          ])
        );
      });
      wrap.appendChild(balCard);
    }

    if (recent.length) {
      const recCard = el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "Недавние" }),
          el("span", {
            class: "muted",
            text: String(earn.recent_count != null ? earn.recent_count : recent.length),
          }),
        ]),
      ]);
      recent.slice(0, 20).forEach((r) => appendEarningsLine(recCard, r, earn.currency));
      wrap.appendChild(recCard);
    } else if (!emptyLedger) {
      wrap.appendChild(hubEmptyState("Недавние", "Последних начислений нет."));
    }

    if (payouts.length) {
      const payCard = el("div", { class: "card" }, [
        el("strong", { text: "Выплаты (read-only)" }),
        el("div", { class: "muted", text: "Инфо из ledger — без approve / mass-payout." }),
      ]);
      payouts.slice(0, 20).forEach((r) => appendEarningsLine(payCard, r, earn.currency));
      wrap.appendChild(payCard);
    }

    const adminUrl =
      (c.deep_links && (c.deep_links.admin || c.deep_links.catalog_admin)) ||
      c.admin_path;
    const nav = el("div", { class: "card" }, [
      el("div", { class: "row", style: "flex-wrap:wrap;gap:6px" }, [
        el("button", {
          class: "btn" + (earn.needs_payout_wallet ? " danger" : ""),
          text: "Кошелёк",
          onclick: () => {
            state.hubSection = hubSectionId(c, "wallet");
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        adminUrl
          ? el("button", {
              class: "btn secondary",
              text: "🌐 В админке",
              onclick: () => openAdminDeepLink(adminUrl),
            })
          : null,
      ]),
    ]);
    wrap.appendChild(nav);
    return wrap;
  }

  function openWalletEditSheet(c) {
    const draft = {
      address: "",
      ticker: c.payout_network === "usdttrc20" ? "usdttrc20" : "symp",
      extra_id: "",
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Кошелёк · @" + c.slug }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Адрес" }));
      body.appendChild(
        el("input", {
          type: "text",
          autocomplete: "off",
          placeholder: "0x… или TRC20",
          oninput: (e) => { draft.address = e.target.value; },
        })
      );
      body.appendChild(el("div", { class: "field-label", text: "Тикер" }));
      const sel = el("select");
      [
        { value: "symp", label: "symp" },
        { value: "usdttrc20", label: "usdttrc20" },
      ].forEach((o) => {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.label;
        if (o.value === draft.ticker) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener("change", () => { draft.ticker = sel.value; });
      body.appendChild(sel);
      body.appendChild(el("div", { class: "field-label", text: "Memo / extra (опц.)" }));
      body.appendChild(
        el("input", {
          type: "text",
          oninput: (e) => { draft.extra_id = e.target.value; },
        })
      );
      body.appendChild(
        el("div", {
          class: "muted",
          text: "Выплаты уйдут на новый адрес. Ошибка = потеря средств.",
        })
      );
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn danger",
            text: "Сохранить кошелёк",
            onclick: async () => {
              const address = String(draft.address || "").trim();
              if (address.length < 8) {
                notifyAlert("Укажи адрес кошелька.");
                return;
              }
              const last4 = address.slice(-4);
              try {
                const ok = await typedConfirmDialog(
                  "⚠ Смена payout-кошелька\\nНовый: …" + last4 + " · " + draft.ticker +
                    "\\nВыплаты уйдут на новый адрес. Ошибка = потеря средств.",
                  last4,
                  "Смена payout-кошелька"
                );
                if (!ok) return;
                const payload = {
                  address: address,
                  ticker: draft.ticker,
                };
                if (String(draft.extra_id || "").trim()) {
                  payload.extra_id = String(draft.extra_id).trim();
                }
                await runCreatorAction(
                  c,
                  "creator.payout.set_wallet",
                  payload,
                  "Сохранить кошелёк?",
                  "wallet"
                );
              } catch (e) {
                notifyAlert(e.message || "Не удалось сохранить кошелёк.");
              }
            },
          }),
        ])
      );
    });
  }

  function openAdmissionSheet(c) {
    const draft = {
      fiat_usd: usdFromMinor(c.admission_fiat_minor || 0) || "0",
      token_usd: usdFromMinor(c.admission_token_minor || 0) || "0",
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Вход · @" + c.slug }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      if (c.live_room_slug) {
        body.appendChild(el("div", { class: "muted", text: "Комната: " + c.live_room_slug + " (read-only)" }));
      }
      body.appendChild(el("div", { class: "field-label", text: "Билет USD" }));
      body.appendChild(
        el("input", {
          type: "number",
          min: "0",
          max: "5000",
          step: "0.01",
          value: draft.fiat_usd,
          oninput: (e) => { draft.fiat_usd = e.target.value; },
        })
      );
      body.appendChild(el("div", { class: "field-label", text: "Билет токены ($ экв.)" }));
      body.appendChild(
        el("input", {
          type: "number",
          min: "0",
          max: "5000",
          step: "0.01",
          value: draft.token_usd,
          oninput: (e) => { draft.token_usd = e.target.value; },
        })
      );
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Сохранить вход",
            onclick: async () => {
              const fiat = minorFromUsd(draft.fiat_usd);
              const token = minorFromUsd(draft.token_usd);
              if (fiat == null || token == null || fiat < 0 || token < 0) {
                notifyAlert("Укажи корректные суммы (≥ 0).");
                return;
              }
              const confirmText =
                "Сохранить вход @" + c.slug + "?\\nUSD " + fmtUsdFromMinor(c.admission_fiat_minor) +
                " → $" + (fiat / 100).toFixed(2) +
                " · токены $" + (token / 100).toFixed(2);
              try {
                const ok = await confirmDialog(confirmText);
                if (!ok) return;
                await runCreatorAction(
                  c,
                  "creator.live.save_admission",
                  {
                    admission_fiat_minor: fiat,
                    admission_token_minor: token,
                  },
                  confirmText,
                  "live"
                );
              } catch (e) {
                notifyAlert(e.message || "Не удалось сохранить вход.");
              }
            },
          }),
        ])
      );
    });
  }

  async function toggleWebcamEnabled(c, enabled) {
    if (!hubWritesEnabled(c)) {
      notifyAlert(hubWriteGateLabel() + ".");
      return;
    }
    try {
      let ok = false;
      if (enabled) {
        ok = await confirmDialog("Включить приём брони webcam для @" + c.slug + "?");
      } else {
        ok = await typedConfirmDialog(
          "Новые брони webcam не принимаются.\\nВыключить приём для @" + c.slug + "?",
          "@" + c.slug
        );
      }
      if (!ok) return;
      await runCreatorAction(
        c,
        "creator.webcam.set_enabled",
        { enabled: Boolean(enabled) },
        enabled ? "Включить приём?" : "Выключить приём?",
        "booking"
      );
    } catch (e) {
      notifyAlert(e.message || "Не удалось изменить приём.");
    }
  }

  function openWebcamPriceSheet(c) {
    const draft = { price_usd: usdFromMinor(c.webcam_booking_price_minor || 0) || "100" };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "База цены · @" + c.slug }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Цена за 10 мин ($)" }));
      const input = el("input", {
        type: "number",
        min: "1",
        max: "5000",
        step: "0.01",
        value: draft.price_usd,
        oninput: (e) => { draft.price_usd = e.target.value; },
      });
      body.appendChild(input);
      body.appendChild(el("div", { class: "muted", text: "Минимум $1 · база × (минуты / 10) + практики." }));
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Сохранить",
            onclick: async () => {
              const minor = minorFromUsd(draft.price_usd);
              if (minor == null || minor < 100) {
                notifyAlert("Укажи цену не меньше $1.");
                return;
              }
              const confirmText =
                "Сохранить базу @" + c.slug + ": " + fmtUsdFromMinor(c.webcam_booking_price_minor) +
                " → $" + (minor / 100).toFixed(2) + " / 10м?";
              try {
                const ok = await confirmDialog(confirmText);
                if (!ok) return;
                await runCreatorAction(
                  c,
                  "creator.webcam.set_base_price",
                  { base_price_minor: minor },
                  confirmText,
                  "booking"
                );
              } catch (e) {
                notifyAlert(e.message || "Не удалось сохранить цену.");
              }
            },
          }),
        ])
      );
    });
  }

  function openPracticeRowSheet(row, onDone) {
    const draft = {
      title: row.title || "",
      description: row.description || "",
      price_usd: row.price_usd || "",
      active: row.active !== false,
      offer_on_request: Boolean(row.offer_on_request),
      buyer_audience: row.buyer_audience === "men" || row.buyer_audience === "women" ? row.buyer_audience : "any",
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Практика" }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      const field = (label, key, opts) => {
        if (opts && opts.kind === "check") {
          const lab = el("label", { class: "check-row" });
          const cb = el("input", { type: "checkbox" });
          cb.checked = Boolean(draft[key]);
          cb.addEventListener("change", () => { draft[key] = cb.checked; });
          lab.appendChild(cb);
          lab.appendChild(document.createTextNode(" " + label));
          body.appendChild(lab);
          return;
        }
        body.appendChild(el("div", { class: "field-label", text: label }));
        if (opts && opts.kind === "select") {
          const sel = el("select", { class: "field-input" });
          (opts.options || []).forEach((o) => {
            const opt = document.createElement("option");
            opt.value = o.value;
            opt.textContent = o.label;
            if (o.value === draft[key]) opt.selected = true;
            sel.appendChild(opt);
          });
          sel.addEventListener("change", () => { draft[key] = sel.value; });
          body.appendChild(sel);
          return;
        }
        const node = (opts && opts.multiline)
          ? el("textarea", { rows: String((opts && opts.rows) || 3) })
          : el("input", { type: (opts && opts.type) || "text" });
        if (opts && opts.maxLength) node.setAttribute("maxlength", String(opts.maxLength));
        if (opts && opts.type === "number") {
          node.setAttribute("min", "1");
          node.setAttribute("step", "0.01");
        }
        node.value = String(draft[key] ?? "");
        node.addEventListener("input", (e) => { draft[key] = e.target.value; });
        body.appendChild(node);
      };
      field("Название", "title", { maxLength: 200 });
      field("Описание", "description", { multiline: true, rows: 3, maxLength: 500 });
      field("Цена ($)", "price_usd", { type: "number" });
      field("Аудитория", "buyer_audience", {
        kind: "select",
        options: [
          { value: "any", label: "Любая" },
          { value: "men", label: "Мужчины" },
          { value: "women", label: "Женщины" },
        ],
      });
      field("По запросу", "offer_on_request", { kind: "check" });
      field("Активна", "active", { kind: "check" });
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Готово",
            onclick: () => {
              const title = String(draft.title || "").trim();
              const minor = minorFromUsd(draft.price_usd);
              if (title && (minor == null || minor < 100)) {
                notifyAlert("Цена практики не меньше $1.");
                return;
              }
              closeSheet();
              onDone({
                ...row,
                title: title,
                description: String(draft.description || "").trim(),
                price_usd: draft.price_usd,
                active: Boolean(draft.active),
                offer_on_request: Boolean(draft.offer_on_request),
                buyer_audience: draft.buyer_audience,
              });
            },
          }),
        ])
      );
    });
  }

  function openTipRowSheet(row, onDone) {
    const draft = {
      label: row.label || "",
      price_usd: row.price_usd || "",
      active: row.active !== false,
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Пункт tip-menu" }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Название" }));
      body.appendChild(el("input", {
        type: "text",
        maxlength: "120",
        value: draft.label,
        oninput: (e) => { draft.label = e.target.value; },
      }));
      body.appendChild(el("div", { class: "field-label", text: "Цена ($)" }));
      body.appendChild(el("input", {
        type: "number",
        min: "1",
        step: "0.01",
        value: draft.price_usd,
        oninput: (e) => { draft.price_usd = e.target.value; },
      }));
      const activeLab = el("label", { class: "check-row" });
      const activeCb = el("input", { type: "checkbox" });
      activeCb.checked = draft.active;
      activeCb.addEventListener("change", () => { draft.active = activeCb.checked; });
      activeLab.appendChild(activeCb);
      activeLab.appendChild(document.createTextNode(" Активен"));
      body.appendChild(activeLab);
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Готово",
            onclick: () => {
              const label = String(draft.label || "").trim();
              const minor = minorFromUsd(draft.price_usd);
              if (label && (minor == null || minor < 100)) {
                notifyAlert("Цена пункта не меньше $1.");
                return;
              }
              closeSheet();
              onDone({
                ...row,
                label: label,
                price_usd: draft.price_usd,
                active: Boolean(draft.active),
              });
            },
          }),
        ])
      );
    });
  }

  function practicesPayload(rows) {
    return rows
      .map((r) => {
        const title = String(r.title || "").trim();
        if (!title) return null;
        const minor = minorFromUsd(r.price_usd);
        return {
          id: r.id || undefined,
          title: title,
          description: String(r.description || "").trim(),
          price_minor: minor == null ? 0 : minor,
          active: r.active !== false,
          offer_on_request: Boolean(r.offer_on_request),
          buyer_audience: r.buyer_audience === "men" || r.buyer_audience === "women" ? r.buyer_audience : "any",
        };
      })
      .filter(Boolean);
  }

  function tipMenuPayload(rows) {
    return rows
      .map((r, i) => {
        const label = String(r.label || "").trim();
        if (!label) return null;
        const minor = minorFromUsd(r.price_usd);
        return {
          id: r.id || undefined,
          label: label,
          price_minor: minor == null ? 0 : minor,
          active: r.active !== false,
          sort_order: i,
        };
      })
      .filter(Boolean);
  }

  function renderPracticeMenuEditor(c, kind) {
    const isWebcam = kind === "webcam";
    const action = isWebcam ? "creator.webcam.save_menu" : "creator.booking.save_personal_menu";
    const title = isWebcam ? "Меню webcam" : "Личные практики";
    const draft = {
      boundaries: isWebcam ? (c.webcam_boundaries || "") : (c.personal_boundaries || ""),
      rows: clonePractices(isWebcam ? c.webcam_practices : c.personal_practices),
    };
    if (!draft.rows.length) draft.rows.push(emptyPractice());

    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "row" }, [
        el("button", {
          class: "btn secondary",
          text: "← Бронь",
          onclick: () => {
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        el("strong", { text: title + " · @" + c.slug }),
      ])
    );

    const card = el("div", { class: "card" });
    card.appendChild(el("div", { class: "field-label", text: "Границы / hard limits" }));
    const boundaries = el("textarea", {
      rows: "3",
      maxlength: "2000",
      value: draft.boundaries,
      oninput: (e) => { draft.boundaries = e.target.value; },
    });
    card.appendChild(boundaries);
    card.appendChild(el("div", { class: "muted", text: "Что ассистент должен отказать. Макс. 2000 символов." }));

    const list = el("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:10px" });
    const paintRows = () => {
      list.innerHTML = "";
      draft.rows.forEach((row, idx) => {
        const rowEl = el("div", { class: "menu-row" }, [
          el("div", { class: "menu-row-title", text: (row.title || "Без названия") + (row.active === false ? " · выкл" : "") }),
          el("div", {
            class: "muted",
            text:
              (row.price_usd ? "$" + row.price_usd : "—") +
              " · " + (AUDIENCE_LABELS[row.buyer_audience] || "Любая") +
              (row.offer_on_request ? " · по запросу" : ""),
          }),
          el("div", { class: "row" }, [
            el("button", {
              class: "btn secondary",
              text: "Править",
              onclick: () => openPracticeRowSheet(row, (next) => {
                draft.rows[idx] = next;
                paintRows();
              }),
            }),
            el("button", {
              class: "btn danger",
              text: "Удалить",
              onclick: () => {
                draft.rows = draft.rows.filter((_, i) => i !== idx);
                if (!draft.rows.length) draft.rows.push(emptyPractice());
                paintRows();
              },
            }),
          ]),
        ]);
        list.appendChild(rowEl);
      });
    };
    paintRows();
    card.appendChild(list);

    const actions = el("div", { class: "row", style: "margin-top:10px;flex-wrap:wrap;gap:6px" });
    actions.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Добавить",
        onclick: () => {
          if (draft.rows.length >= PRACTICE_MAX) {
            notifyAlert("Максимум " + PRACTICE_MAX + " практик.");
            return;
          }
          draft.rows.push(emptyPractice());
          paintRows();
        },
      })
    );
    const canEdit = hubWritesEnabled(c);
    if (canEdit) {
      actions.appendChild(
        el("button", {
          class: "btn",
          text: "Сохранить меню",
          onclick: async () => {
            const practices = practicesPayload(draft.rows);
            for (const p of practices) {
              if (p.price_minor < 100) {
                notifyAlert("У «" + p.title + "» цена меньше $1.");
                return;
              }
            }
            const confirmText =
              "Сохранить " + title.toLowerCase() + " @" + c.slug + "?\\nПрактик: " + practices.length;
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              await runCreatorAction(
                c,
                action,
                { boundaries: String(draft.boundaries || "").trim(), practices: practices },
                confirmText,
                "booking"
              );
              state.hubSubView = "";
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить меню.");
            }
          },
        })
      );
    } else {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    card.appendChild(actions);
    wrap.appendChild(card);
    return wrap;
  }

  function renderTipMenuEditor(c) {
    const draft = { rows: cloneTipItems(c.tip_menu) };
    if (!draft.rows.length) draft.rows.push(emptyTipItem(0));
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "row" }, [
        el("button", {
          class: "btn secondary",
          text: "← Лайв",
          onclick: () => {
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        el("strong", { text: "Tip-menu · @" + c.slug }),
      ])
    );
    if (c.live_room_slug) {
      wrap.appendChild(el("div", { class: "muted", text: "Комната: " + c.live_room_slug + " (read-only)" }));
    }
    const card = el("div", { class: "card" });
    const list = el("div", { style: "display:flex;flex-direction:column;gap:8px" });
    const paintRows = () => {
      list.innerHTML = "";
      draft.rows.forEach((row, idx) => {
        list.appendChild(
          el("div", { class: "menu-row" }, [
            el("div", {
              class: "menu-row-title",
              text: (row.label || "Без названия") + (row.active === false ? " · выкл" : ""),
            }),
            el("div", { class: "muted", text: row.price_usd ? "$" + row.price_usd : "—" }),
            el("div", { class: "row" }, [
              el("button", {
                class: "btn secondary",
                text: "Править",
                onclick: () => openTipRowSheet(row, (next) => {
                  draft.rows[idx] = next;
                  paintRows();
                }),
              }),
              el("button", {
                class: "btn danger",
                text: "Удалить",
                onclick: () => {
                  draft.rows = draft.rows.filter((_, i) => i !== idx);
                  if (!draft.rows.length) draft.rows.push(emptyTipItem(0));
                  paintRows();
                },
              }),
            ]),
          ])
        );
      });
    };
    paintRows();
    card.appendChild(list);
    const actions = el("div", { class: "row", style: "margin-top:10px;flex-wrap:wrap;gap:6px" });
    actions.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Добавить",
        onclick: () => {
          if (draft.rows.length >= TIP_MENU_MAX) {
            notifyAlert("Максимум " + TIP_MENU_MAX + " пунктов.");
            return;
          }
          draft.rows.push(emptyTipItem(draft.rows.length));
          paintRows();
        },
      })
    );
    const canEdit = hubWritesEnabled(c);
    if (canEdit) {
      actions.appendChild(
        el("button", {
          class: "btn",
          text: "Сохранить меню",
          onclick: async () => {
            const items = tipMenuPayload(draft.rows);
            if (items.length > TIP_MENU_MAX) {
              notifyAlert("Максимум " + TIP_MENU_MAX + " пунктов.");
              return;
            }
            for (const it of items) {
              if (it.price_minor < 100) {
                notifyAlert("У «" + it.label + "» цена меньше $1.");
                return;
              }
            }
            const confirmText =
              "Сохранить tip-menu @" + c.slug + "?\\nПунктов: " + items.length;
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              await runCreatorAction(
                c,
                "creator.live.save_tip_menu",
                { items: items },
                confirmText,
                "live"
              );
              state.hubSubView = "";
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить tip-menu.");
            }
          },
        })
      );
    } else {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    card.appendChild(actions);
    card.appendChild(el("div", { class: "muted", text: "Admission (вход) — в следующей фазе (P4)." }));
    wrap.appendChild(card);
    return wrap;
  }

  function openCustomsTemplateSheet(row, onDone) {
    const draft = {
      kind: row.kind === "photo" ? "photo" : "video",
      title: row.title || "",
      price_usd: row.price_usd || "",
      active: row.active !== false,
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Кастом · " + (CUSTOMS_KIND_LABELS[draft.kind] || draft.kind) }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Тип" }));
      const kindSel = el("select", { class: "field-input" });
      [["photo", "Фото"], ["video", "Видео"]].forEach(([v, lab]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = lab;
        if (v === draft.kind) opt.selected = true;
        kindSel.appendChild(opt);
      });
      kindSel.addEventListener("change", () => { draft.kind = kindSel.value; });
      body.appendChild(kindSel);
      body.appendChild(el("div", { class: "field-label", text: "Название" }));
      body.appendChild(el("input", {
        type: "text",
        maxlength: "500",
        value: draft.title,
        oninput: (e) => { draft.title = e.target.value; },
      }));
      body.appendChild(el("div", {
        class: "field-label",
        text: draft.kind === "video" ? "Цена ($ / мин)" : "Цена ($ / фото)",
      }));
      body.appendChild(el("input", {
        type: "number",
        min: "1",
        step: "0.01",
        value: draft.price_usd,
        oninput: (e) => { draft.price_usd = e.target.value; },
      }));
      const activeLab = el("label", { class: "check-row" });
      const activeCb = el("input", { type: "checkbox" });
      activeCb.checked = draft.active;
      activeCb.addEventListener("change", () => { draft.active = activeCb.checked; });
      activeLab.appendChild(activeCb);
      activeLab.appendChild(document.createTextNode(" Активен"));
      body.appendChild(activeLab);
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Готово",
            onclick: () => {
              const title = String(draft.title || "").trim();
              const minor = minorFromUsd(draft.price_usd);
              if (title && (minor == null || minor < 100)) {
                notifyAlert("Цена кастома не меньше $1.");
                return;
              }
              closeSheet();
              onDone({
                ...row,
                kind: draft.kind === "photo" ? "photo" : "video",
                title: title,
                price_usd: draft.price_usd,
                active: Boolean(draft.active),
              });
            },
          }),
        ])
      );
    });
  }

  function openGroupPackageSheet(row, onDone) {
    const draft = {
      kind: row.kind === "photo" ? "photo" : "video",
      label: row.label || "",
      hint: row.hint || "",
      price_usd: row.price_usd || "",
      role_giving: Boolean(row.role_giving),
      role_receiving: Boolean(row.role_receiving),
    };
    openSheet((box) => {
      box.appendChild(
        el("div", { class: "sheet-head" }, [
          el("strong", { text: "Свой group-пакет" }),
          el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
        ])
      );
      const body = el("div", { class: "sheet-body" });
      body.appendChild(el("div", { class: "field-label", text: "Тип" }));
      const kindSel = el("select", { class: "field-input" });
      [["photo", "Фото"], ["video", "Видео"]].forEach(([v, lab]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = lab;
        if (v === draft.kind) opt.selected = true;
        kindSel.appendChild(opt);
      });
      kindSel.addEventListener("change", () => { draft.kind = kindSel.value; });
      body.appendChild(kindSel);
      body.appendChild(el("div", { class: "field-label", text: "Название" }));
      body.appendChild(el("input", {
        type: "text",
        maxlength: "500",
        value: draft.label,
        oninput: (e) => { draft.label = e.target.value; },
      }));
      body.appendChild(el("div", { class: "field-label", text: "Подсказка" }));
      body.appendChild(el("textarea", {
        rows: "2",
        maxlength: "500",
        value: draft.hint,
        oninput: (e) => { draft.hint = e.target.value; },
      }));
      body.appendChild(el("div", { class: "field-label", text: "Цена ($)" }));
      body.appendChild(el("input", {
        type: "number",
        min: "1",
        step: "0.01",
        value: draft.price_usd,
        oninput: (e) => { draft.price_usd = e.target.value; },
      }));
      [["role_giving", "Top / giving"], ["role_receiving", "Bottom / receiving"]].forEach(([key, lab]) => {
        const rowLab = el("label", { class: "check-row" });
        const cb = el("input", { type: "checkbox" });
        cb.checked = Boolean(draft[key]);
        cb.addEventListener("change", () => { draft[key] = cb.checked; });
        rowLab.appendChild(cb);
        rowLab.appendChild(document.createTextNode(" " + lab));
        body.appendChild(rowLab);
      });
      box.appendChild(body);
      box.appendChild(
        el("div", { class: "sheet-footer" }, [
          el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
          el("button", {
            class: "btn",
            text: "Готово",
            onclick: () => {
              const label = String(draft.label || "").trim();
              const minor = minorFromUsd(draft.price_usd);
              if (label && (minor == null || minor < 100)) {
                notifyAlert("Цена пакета не меньше $1.");
                return;
              }
              closeSheet();
              onDone({
                ...row,
                kind: draft.kind === "photo" ? "photo" : "video",
                label: label,
                hint: String(draft.hint || "").trim(),
                price_usd: draft.price_usd,
                role_giving: Boolean(draft.role_giving),
                role_receiving: Boolean(draft.role_receiving),
              });
            },
          }),
        ])
      );
    });
  }

  function customsTemplatesPayload(rows) {
    return rows
      .map((r) => {
        const title = String(r.title || "").trim();
        if (!title || r.active === false) return null;
        const minor = minorFromUsd(r.price_usd);
        return {
          id: r.id || undefined,
          kind: r.kind === "photo" ? "photo" : "video",
          title: title,
          price_minor: minor == null ? 0 : minor,
          active: true,
        };
      })
      .filter(Boolean);
  }

  function groupOptInPayload(rows) {
    return rows
      .filter((r) => r.selected && r.practice_id && (r.can_top || r.can_bottom))
      .map((r) => {
        const minor = minorFromUsd(r.price_usd);
        return {
          practice_id: r.practice_id,
          price_minor: minor == null ? 0 : minor,
          can_top: Boolean(r.can_top),
          can_bottom: Boolean(r.can_bottom),
          active: true,
        };
      });
  }

  function groupPackagesPayload(rows) {
    return rows
      .map((r) => {
        const label = String(r.label || "").trim();
        if (!label) return null;
        const minor = minorFromUsd(r.price_usd);
        return {
          id: r.id || undefined,
          kind: r.kind === "photo" ? "photo" : "video",
          label: label,
          hint: String(r.hint || "").trim(),
          price_minor: minor == null ? 0 : minor,
          unit_price: minor == null ? "" : (minor / 100).toFixed(2),
          role_giving: Boolean(r.role_giving),
          role_receiving: Boolean(r.role_receiving),
        };
      })
      .filter(Boolean);
  }

  function renderPersonalCustomsEditor(c) {
    const draft = {
      boundaries: c.personal_customs_boundaries || "",
      rows: cloneCustomsTemplates(c.personal_templates),
      kindTab: "photo",
    };
    if (!draft.rows.length) draft.rows.push(emptyCustomsTemplate("photo"));

    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "row" }, [
        el("button", {
          class: "btn secondary",
          text: "← Кастомы",
          onclick: () => {
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        el("strong", { text: "Personal · @" + c.slug }),
      ])
    );

    const card = el("div", { class: "card" });
    card.appendChild(el("div", { class: "field-label", text: "Границы / hard limits" }));
    card.appendChild(el("textarea", {
      rows: "3",
      maxlength: "2000",
      value: draft.boundaries,
      oninput: (e) => { draft.boundaries = e.target.value; },
    }));
    card.appendChild(el("div", {
      class: "muted",
      text: "Что ассистент должен отказать в personal-кастомах. Макс. 2000.",
    }));

    const chips = el("div", { class: "chips", style: "margin-top:10px" });
    const list = el("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:10px" });

    const paintKindChips = () => {
      chips.innerHTML = "";
      ["photo", "video"].forEach((kind) => {
        const count = draft.rows.filter((r) => r.kind === kind).length;
        chips.appendChild(
          el("button", {
            class: "chip" + (draft.kindTab === kind ? " active" : ""),
            text: (CUSTOMS_KIND_LABELS[kind] || kind) + (count ? " · " + count : ""),
            onclick: () => {
              draft.kindTab = kind;
              paintKindChips();
              paintRows();
            },
          })
        );
      });
    };

    const paintRows = () => {
      list.innerHTML = "";
      const visible = draft.rows
        .map((row, idx) => ({ row, idx }))
        .filter(({ row }) => row.kind === draft.kindTab);
      if (!visible.length) {
        list.appendChild(el("div", {
          class: "muted",
          text: draft.kindTab === "photo" ? "Нет photo-кастомов." : "Нет video-кастомов.",
        }));
        return;
      }
      visible.forEach(({ row, idx }) => {
        list.appendChild(
          el("div", { class: "menu-row" }, [
            el("div", {
              class: "menu-row-title",
              text: (row.title || "Без названия") + (row.active === false ? " · выкл" : ""),
            }),
            el("div", {
              class: "muted",
              text:
                (row.price_usd ? "$" + row.price_usd : "—") +
                (row.kind === "video" ? " / мин" : " / фото"),
            }),
            el("div", { class: "row" }, [
              el("button", {
                class: "btn secondary",
                text: "Править",
                onclick: () => openCustomsTemplateSheet(row, (next) => {
                  draft.rows[idx] = next;
                  paintKindChips();
                  paintRows();
                }),
              }),
              el("button", {
                class: "btn danger",
                text: "Удалить",
                onclick: () => {
                  draft.rows = draft.rows.filter((_, i) => i !== idx);
                  if (!draft.rows.length) draft.rows.push(emptyCustomsTemplate(draft.kindTab));
                  paintKindChips();
                  paintRows();
                },
              }),
            ]),
          ])
        );
      });
    };

    paintKindChips();
    paintRows();
    card.appendChild(chips);
    card.appendChild(list);

    const actions = el("div", { class: "row", style: "margin-top:10px;flex-wrap:wrap;gap:6px" });
    actions.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Добавить",
        onclick: () => {
          if (draft.rows.length >= CUSTOMS_MAX) {
            notifyAlert("Максимум " + CUSTOMS_MAX + " шаблонов.");
            return;
          }
          draft.rows.push(emptyCustomsTemplate(draft.kindTab));
          paintKindChips();
          paintRows();
        },
      })
    );
    const canEdit = hubWritesEnabled(c);
    if (canEdit) {
      actions.appendChild(
        el("button", {
          class: "btn",
          text: "Сохранить",
          onclick: async () => {
            const templates = customsTemplatesPayload(draft.rows);
            for (const t of templates) {
              if (t.price_minor < 100) {
                notifyAlert("У «" + t.title + "» цена меньше $1.");
                return;
              }
            }
            if (templates.length > CUSTOMS_MAX) {
              notifyAlert("Максимум " + CUSTOMS_MAX + " шаблонов.");
              return;
            }
            const confirmText =
              "Сохранить personal-кастомы @" + c.slug + "?\\nШаблонов: " + templates.length;
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              await runCreatorAction(
                c,
                "creator.customs.save_personal",
                {
                  boundaries: String(draft.boundaries || "").trim(),
                  templates: templates,
                },
                confirmText,
                "customs"
              );
              state.hubSubView = "";
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить personal-кастомы.");
            }
          },
        })
      );
    } else {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    card.appendChild(actions);
    wrap.appendChild(card);
    return wrap;
  }

  function renderGroupOptInEditor(c) {
    const draft = { rows: cloneGroupOptIns(c) };
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "row" }, [
        el("button", {
          class: "btn secondary",
          text: "← Кастомы",
          onclick: () => {
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        el("strong", { text: "Group opt-in · @" + c.slug }),
      ])
    );
    const card = el("div", { class: "card" });
    card.appendChild(el("div", {
      class: "muted",
      text: "Каталог практик read-only. Вкл. Offered, цена ≥ $1, Top и/или Bottom.",
    }));
    const list = el("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:10px" });
    const paintRows = () => {
      list.innerHTML = "";
      if (!draft.rows.length) {
        list.appendChild(el("div", {
          class: "muted",
          text: "Каталог пуст — добавь практики в админке, затем обнови карточку.",
        }));
        return;
      }
      draft.rows.forEach((row, idx) => {
        const roles = [];
        if (row.can_top) roles.push("Top");
        if (row.can_bottom) roles.push("Bottom");
        list.appendChild(
          el("div", { class: "menu-row" }, [
            el("div", {
              class: "menu-row-title",
              text: (row.title || "Практика") + (row.selected ? "" : " · выкл"),
            }),
            el("div", {
              class: "muted",
              text:
                (row.price_usd ? "$" + row.price_usd + " / мин" : "—") +
                (roles.length ? " · " + roles.join("/") : ""),
            }),
            row.description
              ? el("div", { class: "muted", text: row.description })
              : null,
            el("div", { class: "row", style: "flex-wrap:wrap;gap:6px" }, [
              el("button", {
                class: "btn secondary",
                text: row.selected ? "Offered ✓" : "Offered",
                onclick: () => {
                  row.selected = !row.selected;
                  if (row.selected && !row.can_top && !row.can_bottom) row.can_top = true;
                  paintRows();
                },
              }),
              el("button", {
                class: "btn secondary",
                text: row.can_top ? "Top ✓" : "Top",
                onclick: () => {
                  if (!row.selected) return;
                  row.can_top = !row.can_top;
                  paintRows();
                },
              }),
              el("button", {
                class: "btn secondary",
                text: row.can_bottom ? "Bottom ✓" : "Bottom",
                onclick: () => {
                  if (!row.selected) return;
                  row.can_bottom = !row.can_bottom;
                  paintRows();
                },
              }),
              el("button", {
                class: "btn secondary",
                text: "Цена",
                onclick: () => {
                  openSheet((box) => {
                    const priceDraft = { price_usd: row.price_usd || "" };
                    box.appendChild(
                      el("div", { class: "sheet-head" }, [
                        el("strong", { text: "Цена / мин · " + (row.title || "") }),
                        el("button", { class: "btn secondary", text: "✕", onclick: closeSheet }),
                      ])
                    );
                    const body = el("div", { class: "sheet-body" });
                    body.appendChild(el("div", { class: "field-label", text: "USD / мин" }));
                    body.appendChild(el("input", {
                      type: "number",
                      min: "1",
                      step: "0.01",
                      value: priceDraft.price_usd,
                      oninput: (e) => { priceDraft.price_usd = e.target.value; },
                    }));
                    box.appendChild(body);
                    box.appendChild(
                      el("div", { class: "sheet-footer" }, [
                        el("button", { class: "btn secondary", text: "Отмена", onclick: closeSheet }),
                        el("button", {
                          class: "btn",
                          text: "Готово",
                          onclick: () => {
                            const minor = minorFromUsd(priceDraft.price_usd);
                            if (minor == null || minor < 100) {
                              notifyAlert("Цена не меньше $1.");
                              return;
                            }
                            row.price_usd = priceDraft.price_usd;
                            closeSheet();
                            paintRows();
                          },
                        }),
                      ])
                    );
                  });
                },
              }),
            ]),
          ])
        );
      });
    };
    paintRows();
    card.appendChild(list);

    const canEdit = hubWritesEnabled(c);
    const actions = el("div", { class: "row", style: "margin-top:10px;flex-wrap:wrap;gap:6px" });
    if (canEdit && draft.rows.length) {
      actions.appendChild(
        el("button", {
          class: "btn",
          text: "Сохранить opt-in",
          onclick: async () => {
            const optins = groupOptInPayload(draft.rows);
            for (const o of optins) {
              if (o.price_minor < 100) {
                notifyAlert("Цена opt-in меньше $1.");
                return;
              }
              if (!o.can_top && !o.can_bottom) {
                notifyAlert("У каждой offered практики нужен Top и/или Bottom.");
                return;
              }
            }
            const confirmText =
              "Сохранить group opt-in @" + c.slug + "?\\nOffered: " + optins.length;
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              await runCreatorAction(
                c,
                "creator.customs.save_group_optin",
                { items: optins },
                confirmText,
                "customs"
              );
              state.hubSubView = "";
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить opt-in.");
            }
          },
        })
      );
    } else if (!canEdit) {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    if (c.admin_path) {
      actions.appendChild(
        el("button", {
          class: "btn secondary",
          text: "Каталог в админке",
          onclick: () => {
            const base = (state.boot && state.boot.site_base) || "";
            const path = c.admin_path.startsWith("http")
              ? c.admin_path
              : (base ? base.replace(new RegExp("/+$"), "") + c.admin_path : c.admin_path);
            if (tg && typeof tg.openLink === "function" && path.startsWith("http")) {
              try { tg.openLink(path); return; } catch {}
            }
            if (path.startsWith("http")) window.open(path, "_blank");
            else notifyAlert(path);
          },
        })
      );
    }
    card.appendChild(actions);
    wrap.appendChild(card);
    return wrap;
  }

  function renderGroupPackagesEditor(c) {
    const draft = { rows: cloneGroupPackages(c.group_packages) };
    if (!draft.rows.length) draft.rows.push(emptyGroupPackage());
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "row" }, [
        el("button", {
          class: "btn secondary",
          text: "← Кастомы",
          onclick: () => {
            state.hubSubView = "";
            paintCreatorHub(c);
          },
        }),
        el("strong", { text: "Свои пакеты · @" + c.slug }),
      ])
    );
    const card = el("div", { class: "card" });
    const list = el("div", { style: "display:flex;flex-direction:column;gap:8px" });
    const paintRows = () => {
      list.innerHTML = "";
      draft.rows.forEach((row, idx) => {
        const roles = [];
        if (row.role_giving) roles.push("Top");
        if (row.role_receiving) roles.push("Bottom");
        list.appendChild(
          el("div", { class: "menu-row" }, [
            el("div", {
              class: "menu-row-title",
              text:
                (CUSTOMS_KIND_LABELS[row.kind] || row.kind) +
                " · " + (row.label || "Без названия"),
            }),
            el("div", {
              class: "muted",
              text:
                (row.price_usd ? "$" + row.price_usd : "—") +
                (roles.length ? " · " + roles.join("/") : "") +
                (row.hint ? " · " + row.hint : ""),
            }),
            el("div", { class: "row" }, [
              el("button", {
                class: "btn secondary",
                text: "Править",
                onclick: () => openGroupPackageSheet(row, (next) => {
                  draft.rows[idx] = next;
                  paintRows();
                }),
              }),
              el("button", {
                class: "btn danger",
                text: "Удалить",
                onclick: () => {
                  draft.rows = draft.rows.filter((_, i) => i !== idx);
                  if (!draft.rows.length) draft.rows.push(emptyGroupPackage());
                  paintRows();
                },
              }),
            ]),
          ])
        );
      });
    };
    paintRows();
    card.appendChild(list);
    const actions = el("div", { class: "row", style: "margin-top:10px;flex-wrap:wrap;gap:6px" });
    actions.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Добавить",
        onclick: () => {
          if (draft.rows.length >= CUSTOMS_MAX) {
            notifyAlert("Максимум " + CUSTOMS_MAX + " пакетов.");
            return;
          }
          draft.rows.push(emptyGroupPackage());
          paintRows();
        },
      })
    );
    const canEdit = hubWritesEnabled(c);
    if (canEdit) {
      actions.appendChild(
        el("button", {
          class: "btn",
          text: "Сохранить пакеты",
          onclick: async () => {
            const packages = groupPackagesPayload(draft.rows);
            for (const p of packages) {
              if (p.price_minor < 100) {
                notifyAlert("У «" + p.label + "» цена меньше $1.");
                return;
              }
            }
            const confirmText =
              "Сохранить свои group-пакеты @" + c.slug + "?\\nПакетов: " + packages.length;
            try {
              const ok = await confirmDialog(confirmText);
              if (!ok) return;
              await runCreatorAction(
                c,
                "creator.customs.save_group_packages",
                { packages: packages },
                confirmText,
                "customs"
              );
              state.hubSubView = "";
            } catch (e) {
              notifyAlert(e.message || "Не удалось сохранить пакеты.");
            }
          },
        })
      );
    } else {
      actions.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    card.appendChild(actions);
    wrap.appendChild(card);
    return wrap;
  }

  function renderHubCustoms(c) {
    if (!c.detail_available) return renderHubStub("Кастомы");
    if (state.hubSubView === "personal_customs") return renderPersonalCustomsEditor(c);
    if (state.hubSubView === "group_optin") return renderGroupOptInEditor(c);
    if (state.hubSubView === "group_packages") return renderGroupPackagesEditor(c);

    const personalCount =
      c.personal_customs_count != null
        ? c.personal_customs_count
        : (c.personal_templates || []).filter((t) => t.active !== false).length;
    const optInCount =
      c.group_optin_count != null
        ? c.group_optin_count
        : (c.group_optins || []).filter((o) => o.active !== false).length;
    const packagesCount =
      c.group_packages_count != null
        ? c.group_packages_count
        : (c.group_packages || []).length;

    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    wrap.appendChild(
      el("div", { class: "card" }, [
        el("strong", { text: "Кастомы" }),
        el("div", {
          class: "muted",
          text:
            "Personal " + personalCount +
            " · group opt-in " + optInCount +
            " · свои пакеты " + packagesCount,
        }),
      ])
    );
    if (!personalCount && !optInCount && !packagesCount) {
      wrap.appendChild(
        hubEmptyState("Пусто", "Нет personal / opt-in / пакетов — открой чип и добавь.")
      );
    }

    const collabUrl = adminDeepLink(c, "collaboration");
    if (collabUrl) {
      wrap.appendChild(
        el("div", { class: "card" }, [
          el("strong", { text: "Collaboration" }),
          el("div", {
            class: "muted",
            text: "Редактор collaboration — только в админке (deep_links.collaboration_admin).",
          }),
          el("button", {
            class: "btn secondary",
            text: "🌐 Collaboration в админке",
            onclick: () => openAdminDeepLink(collabUrl),
          }),
        ])
      );
    }

    const chips = el("div", { class: "chips" });
    [
      ["personal_customs", "Personal"],
      ["group_optin", "Group opt-in"],
      ["group_packages", "Свои пакеты"],
    ].forEach(([id, label]) => {
      chips.appendChild(
        el("button", {
          class: "chip",
          text: label,
          onclick: () => {
            state.hubSubView = id;
            paintCreatorHub(c);
          },
        })
      );
    });
    wrap.appendChild(el("div", { class: "card" }, [
      el("strong", { text: "Разделы" }),
      chips,
    ]));
    return wrap;
  }

  function renderHubBooking(c) {
    if (!c.detail_available) return renderHubStub("Бронь");
    if (state.hubSubView === "webcam_menu") return renderPracticeMenuEditor(c, "webcam");
    if (state.hubSubView === "personal_menu") return renderPracticeMenuEditor(c, "personal");
    const canEdit = hubWritesEnabled(c);
    const camOn = c.webcam_booking_enabled === true;
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    const head = el("div", { class: "card" }, [
      el("div", { class: "row" }, [
        el("strong", { text: "Бронь" }),
        el("span", {
          class: "badge " + (camOn ? "ok" : "warn"),
          text: camOn ? "Webcam ON" : "Webcam OFF",
        }),
      ]),
      el("div", {
        class: "muted",
        text:
          "База " + fmtUsdFromMinor(c.webcam_booking_price_minor) + "/10м · webcam " +
          (c.webcam_practices_count != null ? c.webcam_practices_count : (c.webcam_practices || []).length) +
          " · личные " +
          (c.personal_practices_count != null ? c.personal_practices_count : (c.personal_practices || []).length),
      }),
    ]);
    wrap.appendChild(head);
    const camCount =
      c.webcam_practices_count != null ? c.webcam_practices_count : (c.webcam_practices || []).length;
    const perCount =
      c.personal_practices_count != null
        ? c.personal_practices_count
        : (c.personal_practices || []).length;
    if (!camCount && !perCount) {
      wrap.appendChild(
        hubEmptyState("Меню пусто", "Нет webcam/личных практик — открой меню и добавь позиции.")
      );
    }

    const actions = el("div", { class: "card" }, [el("strong", { text: "Действия" })]);
    const row = el("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:8px" });
    if (canEdit) {
      row.appendChild(
        el("button", {
          class: "btn " + (camOn ? "danger" : ""),
          text: camOn ? "Выключить приём" : "Включить приём",
          onclick: () => toggleWebcamEnabled(c, !camOn),
        })
      );
      row.appendChild(
        el("button", {
          class: "btn secondary",
          text: "База $/10 мин",
          onclick: () => openWebcamPriceSheet(c),
        })
      );
    } else {
      row.appendChild(el("span", { class: "muted", text: hubWriteGateLabel() }));
    }
    row.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Меню webcam",
        onclick: () => {
          state.hubSubView = "webcam_menu";
          paintCreatorHub(c);
        },
      })
    );
    row.appendChild(
      el("button", {
        class: "btn secondary",
        text: "Личные практики",
        onclick: () => {
          state.hubSubView = "personal_menu";
          paintCreatorHub(c);
        },
      })
    );
    actions.appendChild(row);
    wrap.appendChild(actions);
    return wrap;
  }

  function renderHubLive(c) {
    if (!c.detail_available) return renderHubStub("Лайв");
    if (state.hubSubView === "tip_menu") return renderTipMenuEditor(c);
    const wrap = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    const tipN = c.tip_menu_count != null ? c.tip_menu_count : (c.tip_menu || []).length;
    wrap.appendChild(
      el("div", { class: "card" }, [
        el("strong", { text: "Лайв — монетизация" }),
        el("div", {
          class: "muted",
          text:
            "Комната: " + (c.live_room_slug || "—") +
            " · tip-menu " + tipN +
            " · admission " + fmtUsdFromMinor(c.admission_fiat_minor),
        }),
        el("div", { class: "muted", text: "Go-live / coauthors / mods — только в админке." }),
      ])
    );
    if (!tipN && !(c.admission_fiat_minor > 0) && !(c.admission_token_minor > 0)) {
      wrap.appendChild(
        hubEmptyState("Пусто", "Tip-menu пуст и вход не задан — открой Tip-menu или Вход.")
      );
    }
    const canEdit = hubWritesEnabled(c);
    const actions = el("div", { class: "card" }, [
      el("div", { class: "row", style: "flex-wrap:wrap;gap:6px" }, [
        el("button", {
          class: "btn",
          text: "Tip-menu",
          onclick: () => {
            state.hubSubView = "tip_menu";
            paintCreatorHub(c);
          },
        }),
        canEdit
          ? el("button", {
              class: "btn secondary",
              text: "Вход (admission)",
              onclick: () => openAdmissionSheet(c),
            })
          : el("span", { class: "muted", text: "Вход — запись выкл." }),
      ]),
    ]);
    wrap.appendChild(actions);
    return wrap;
  }

  function renderHubSectionBody(c) {
    switch (state.hubSection) {
      case "profile": return renderHubProfile(c);
      case "media": return renderHubMedia(c);
      case "booking": return renderHubBooking(c);
      case "customs": return renderHubCustoms(c);
      case "live": return renderHubLive(c);
      case "wallet": return renderHubWallet(c);
      case "earnings": return renderHubEarnings(c);
      default: return renderHubOverview(c);
    }
  }

  function paintCreatorHub(c) {
    openDrawer((box) => {
      box.appendChild(
        el("div", { class: "row" }, [
          el("strong", { text: "← Очередь · Карточка" }),
          el("button", {
            class: "btn secondary",
            text: "Закрыть",
            onclick: () => {
              state.hubCreatorId = "";
              state.hubSubView = "";
              state.hubDetail = null;
              closeDrawer();
            },
          }),
        ])
      );
      const chips = el("div", { class: "chips scroll" });
      HUB_SECTIONS.forEach((sec) => {
        chips.appendChild(
          el("button", {
            class: "chip" + (state.hubSection === sec.id ? " active" : ""),
            text: sec.label,
            onclick: () => {
              state.hubSection = sec.id;
              state.hubSubView = "";
              paintCreatorHub(c);
            },
          })
        );
      });
      box.appendChild(chips);
      box.appendChild(renderHubSectionBody(c));
    });
  }

  async function openCreatorHub(creatorId, section) {
    if (!creatorId) return;
    haptic("impact", "light");
    state.hubCreatorId = creatorId;
    if (section) state.hubSection = section;
    state.hubSubView = "";
    openDrawer((box) => box.appendChild(el("div", { class: "card", text: "Загрузка карточки…" })));
    try {
      const res = await api("/webapp/api/creators/" + encodeURIComponent(creatorId));
      const creator = inheritActionsEnabledFromList(res.creator);
      state.hubDetail = creator;
      paintCreatorHub(creator);
    } catch (e) {
      openDrawer((box) => {
        box.appendChild(el("div", { class: "err-banner", text: e.message }));
        box.appendChild(el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }));
      });
    }
  }

  async function openThreadDrawer(threadId) {
    haptic("impact", "light");
    openDrawer((box) => box.appendChild(el("div", { class: "card", text: "Загрузка переписки…" })));
    try {
      const res = await api("/webapp/api/support/threads/" + encodeURIComponent(threadId));
      const th = res.thread;
      const flags = (state.boot && state.boot.flags) || {};
      let replyText = "";
      openDrawer((box) => {
        box.appendChild(
          el("div", { class: "row" }, [
            el("strong", { text: "Чат #" + th.thread_id.slice(-8) }),
            el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }),
          ])
        );
        box.appendChild(el("div", { class: "muted", text: "Клиент: " + (th.customer || "—") }));
        const msgBox = el("div", { class: "card" });
        (th.messages || []).forEach((m) => {
          const who = m.role === "support" ? "Ты" : m.role === "customer" ? "Клиент" : m.role;
          msgBox.appendChild(
            el("div", { class: "list-item" }, [
              el("div", { class: "muted", text: who + (m.created_at ? " · " + m.created_at : "") }),
              el("div", { text: m.body }),
            ])
          );
        });
        box.appendChild(msgBox);
        if (flags.assistant_enabled && flags.mail_enabled) {
          const area = el("textarea", {
            rows: "3",
            placeholder: "Ответ клиенту в чат поддержки…",
            oninput: (e) => { replyText = e.target.value; },
          });
          box.appendChild(area);
          box.appendChild(
            el("button", {
              class: "btn",
              text: "Отправить ответ в чат",
              onclick: async () => {
                if (!replyText.trim()) return;
                try {
                  await runAction(
                    { action: "support.reply_chat", object_type: "support_thread", object_id: th.thread_id, payload: { body: replyText.trim() } },
                    "Отправить ответ клиенту в чат поддержки?"
                  );
                  await openThreadDrawer(th.thread_id);
                } catch (e) { notifyAlert(e.message); }
              },
            })
          );
        } else {
          box.appendChild(el("div", { class: "muted", text: "Отправка ответов отключена (OWNER_MAIL_ENABLED / OWNER_ASSISTANT_ENABLED=false)." }));
        }
      });
    } catch (e) {
      openDrawer((box) => {
        box.appendChild(el("div", { class: "err-banner", text: e.message }));
        box.appendChild(el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }));
      });
    }
  }

  function renderSupportTab() {
    const s = state.support || (state.boot && state.boot.support);
    if (!s) {
      mainEl.appendChild(el("div", { class: "card", text: "Загрузка обращений…" }));
      return;
    }
    mainEl.appendChild(
      el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "Обращения" }),
          el("span", { class: "badge", text: "Ждут " + s.threads_awaiting + " · Stash " + s.stash_open + " · Эскал. " + s.escalations_open }),
        ]),
      ])
    );
    if (!s.threads.length) {
      mainEl.appendChild(el("div", { class: "card", text: "Открытых обращений нет." }));
      return;
    }
    s.threads.forEach((t) => {
      mainEl.appendChild(
        el("div", { class: "list-item", onclick: () => openThreadDrawer(t.thread_id) }, [
          el("div", { class: "row" }, [
            el("strong", { text: "#" + t.thread_id.slice(-8) + " · " + (t.customer || "—") }),
            el("span", { class: "badge " + (t.awaiting_hours >= 2 ? "danger" : "warn"), text: t.awaiting_hours + "ч" }),
          ]),
          el("div", { class: "muted", text: t.preview || "—" }),
        ])
      );
    });
  }

  function ruleShortLabel(id) {
    const clean = String(id || "").replace(/[^A-Za-z0-9_-]/g, "");
    return clean.length > 4 ? "RULE-" + clean.slice(-4) : "RULE-" + (clean || "?");
  }

  async function loadAiRulesSoft() {
    try {
      const res = await api("/webapp/api/ai/rules");
      state.aiRules = Array.isArray(res.rules) ? res.rules : [];
    } catch {
      if (!Array.isArray(state.aiRules)) state.aiRules = [];
    }
  }

  function openAiRuleDrawer(rule) {
    haptic("impact", "light");
    openDrawer((box) => {
      const stateLabel = !rule.enabled ? "off" : rule.dry_run ? "dry-run" : "active";
      box.appendChild(
        el("div", { class: "row" }, [
          el("strong", { text: "📋 " + ruleShortLabel(rule.rule_id) }),
          el("button", { class: "btn secondary", text: "Закрыть", onclick: closeDrawer }),
        ])
      );
      box.appendChild(
        el("div", { class: "card" }, [
          el("div", { class: "row" }, [
            el("span", { class: "badge", text: stateLabel }),
            el("span", { class: "mono muted", text: "v" + (rule.version || 0) }),
          ]),
          el("div", { class: "kpi-label", text: "Имя" }),
          el("div", { text: rule.name || "—" }),
          el("div", { class: "kpi-label", text: "Assistant · priority" }),
          el("div", { text: (rule.assistant || "all") + " · " + (rule.priority || 0) }),
          el("div", { class: "kpi-label", text: "Guidance" }),
          el("div", { text: rule.guidance_text || "—" }),
        ])
      );
      const actions = el("div", { class: "card" }, [el("strong", { text: "Действия" })]);
      const row = el("div", { class: "row", style: "flex-wrap:wrap;gap:8px" });
      row.appendChild(
        el("button", {
          class: "btn",
          text: rule.enabled ? "⏸ Выключить" : "🟢 Включить",
          onclick: async () => {
            try {
              const ok = await confirmDialog((rule.enabled ? "Выключить" : "Включить") + " правило " + ruleShortLabel(rule.rule_id) + "?");
              if (!ok) return;
              await api("/webapp/api/ai/rules/action", {
                method: "POST",
                body: { action: "toggle", rule_id: rule.rule_id },
              });
              haptic("notify", "success");
              await loadAiRulesSoft();
              const next = (state.aiRules || []).find((r) => r.rule_id === rule.rule_id) || rule;
              openAiRuleDrawer(Object.assign({}, rule, next, { enabled: !rule.enabled }));
            } catch (e) {
              notifyAlert(e.message || String(e));
            }
          },
        })
      );
      row.appendChild(
        el("button", {
          class: "btn danger",
          text: "🗑 Архив",
          onclick: async () => {
            try {
              const ok = await confirmDialog("Архивировать (выключить) правило " + ruleShortLabel(rule.rule_id) + "?");
              if (!ok) return;
              await api("/webapp/api/ai/rules/action", {
                method: "POST",
                body: { action: "delete", rule_id: rule.rule_id, confirm: true },
              });
              haptic("notify", "success");
              await loadAiRulesSoft();
              closeDrawer();
              renderCurrent();
            } catch (e) {
              notifyAlert(e.message || String(e));
            }
          },
        })
      );
      row.appendChild(
        el("button", {
          class: "btn secondary",
          text: "📜 Аудит",
          onclick: async () => {
            try {
              const res = await api("/webapp/api/ai/audit?rule_id=" + encodeURIComponent(rule.rule_id) + "&limit=15");
              const lines = (res.audit || []).slice(0, 15).map((a) => {
                const t = String(a.happened_at || "").slice(11, 16) || "??:??";
                return t + " · " + (a.action_name || "—");
              });
              notifyAlert(lines.length ? lines.join("\\n") : "Аудит пуст");
            } catch (e) {
              notifyAlert(e.message || String(e));
            }
          },
        })
      );
      actions.appendChild(row);
      box.appendChild(actions);
    });
  }

  function renderAiRulesPanel() {
    mainEl.appendChild(
      el("div", { class: "card" }, [
        el("div", { class: "row" }, [
          el("strong", { text: "📋 Правила AI" }),
          el("button", {
            class: "btn secondary",
            text: "➕ Добавить",
            onclick: async () => {
              try {
                const name = prompt("Имя правила:", "New rule");
                if (name == null || !String(name).trim()) return;
                const ok = await confirmDialog("Создать правило «" + String(name).trim() + "» (dry-run, force_human)?");
                if (!ok) return;
                await api("/webapp/api/ai/rules/action", {
                  method: "POST",
                  body: {
                    action: "create",
                    assistant: "all",
                    snapshot: {
                      name: String(name).trim().slice(0, 80),
                      priority: 100,
                      stop_processing: true,
                      enabled: true,
                      dry_run: true,
                      match: { money_like: false },
                      actions: { force_human: true },
                      guidance_text: "",
                      tags: [],
                    },
                  },
                });
                haptic("notify", "success");
                await loadAiRulesSoft();
                renderCurrent();
              } catch (e) {
                notifyAlert(e.message || String(e));
              }
            },
          }),
        ]),
      ])
    );
    if (!state.aiRules) {
      mainEl.appendChild(el("div", { class: "card muted", text: "Загрузка правил…" }));
      return;
    }
    if (!state.aiRules.length) {
      mainEl.appendChild(el("div", { class: "card muted", text: "Правил пока нет." }));
      return;
    }
    state.aiRules.forEach((rule) => {
      mainEl.appendChild(
        el("div", {
          class: "list-item",
          onclick: () => openAiRuleDrawer(rule),
        }, [
          el("div", { class: "row" }, [
            el("strong", { text: ruleShortLabel(rule.rule_id) + " · " + (rule.name || "—") }),
            el("span", {
              class: "badge " + (!rule.enabled ? "" : rule.dry_run ? "warn" : "ok"),
              text: !rule.enabled ? "off" : rule.dry_run ? "dry-run" : "active",
            }),
          ]),
          el("div", {
            class: "muted",
            text: (rule.assistant || "all") + " · p" + (rule.priority || 0),
          }),
        ])
      );
    });
  }

  function renderSystemTab() {
    mainEl.appendChild(
      el("div", { class: "chips" }, [
        el("button", {
          class: "chip" + (state.systemPanel !== "rules" ? " active" : ""),
          text: "Сервисы",
          onclick: () => {
            state.systemPanel = "services";
            renderCurrent();
          },
        }),
        el("button", {
          class: "chip" + (state.systemPanel === "rules" ? " active" : ""),
          text: "Правила AI",
          onclick: async () => {
            state.systemPanel = "rules";
            await loadTabData("system");
          },
        }),
      ])
    );

    if (state.systemPanel === "rules") {
      renderAiRulesPanel();
      return;
    }

    const h = state.boot && state.boot.health;
    const ready = state.boot && state.boot.site_ready;
    const flags = (state.boot && state.boot.flags) || {};
    if (!h) {
      mainEl.appendChild(el("div", { class: "card", text: "Загрузка статуса…" }));
      return;
    }
    const items = [
      ["Сайт (ready)", ready ? "OK" : "Проблема"],
      ["База данных", h.database_ok ? "OK" : "Проблема"],
      ["Таблица споров", h.dispute_table_ready ? "OK" : "Проблема"],
      ["Очередь задач", String(h.jobs_pending)],
      ["Упавших (24ч)", String(h.jobs_failed_24h)],
      ["Зависших вебхуков", String(h.webhooks_stuck)],
      ["Ошибок оплаты (15м)", String(h.failed_payments_15m)],
      ["Открытых споров", String(h.open_disputes)],
      ["Push владельцу", h.owner_push_enabled ? (h.owner_push_configured ? "Вкл" : "Не настроен") : "Выкл"],
      ["Кнопки управления", flags.assistant_enabled ? "Вкл" : "Выкл"],
      ["Отправка писем", flags.mail_enabled ? "Вкл" : "Выкл"],
    ];
    const card = el("div", { class: "card" }, [el("strong", { text: "Состояние сервисов" })]);
    items.forEach(([k, v]) => {
      card.appendChild(el("div", { class: "row" }, [el("span", { class: "muted", text: k }), el("span", { class: "mono", text: v })]));
    });
    if (h.last_paid_at) {
      card.appendChild(el("div", { class: "row" }, [el("span", { class: "muted", text: "Последняя оплата" }), el("span", { class: "mono", text: h.last_paid_at })]));
    }
    mainEl.appendChild(card);
  }

  function renderCurrent() {
    mainEl.innerHTML = "";
    if (state.error) {
      mainEl.appendChild(el("div", { class: "err-banner", text: state.error }));
    }
    if (state.tab === "digest") renderDigestTab();
    else if (state.tab === "orders") renderOrdersTab();
    else if (state.tab === "queue") renderQueueTab();
    else if (state.tab === "support") renderSupportTab();
    else renderSystemTab();
  }

  async function loadAiEscalationsSoft() {
    try {
      const ai = await api("/webapp/api/ai/escalations");
      state.aiEscalations = Array.isArray(ai.items) ? ai.items : [];
      state.aiOpenCount = typeof ai.open_count === "number" ? ai.open_count : state.aiEscalations.length;
    } catch {
      /* fail-closed: keep panel usable, show em dash / empty list */
      state.aiOpenCount = null;
      if (!Array.isArray(state.aiEscalations)) state.aiEscalations = [];
    }
  }

  async function loadTabData(tab) {
    state.error = "";
    try {
      if (tab === "digest") {
        const res = await api("/webapp/api/digest?period=" + state.period);
        state.digest = res.digest;
        await loadAiEscalationsSoft();
      } else if (tab === "orders") {
        const q = new URLSearchParams();
        if (state.kind !== "all") q.set("kind", state.kind);
        if (state.status !== "all") q.set("status", state.status);
        q.set("limit", "40");
        const res = await api("/webapp/api/orders?" + q.toString());
        state.orders = res.items || [];
      } else if (tab === "queue") {
        if (state.queuePanel === "ai") {
          await loadAiEscalationsSoft();
        } else {
          const [mod, cr] = await Promise.all([
            api("/webapp/api/moderation"),
            api("/webapp/api/creators?state=" + state.creatorState),
          ]);
          state.moderation = mod.queue;
          state.creators = cr.creators;
          await loadAiEscalationsSoft();
        }
      } else if (tab === "support") {
        const res = await api("/webapp/api/support");
        state.support = res.summary;
      } else if (tab === "system") {
        state.boot = await api("/webapp/api/bootstrap");
        if (state.systemPanel === "rules") await loadAiRulesSoft();
      }
    } catch (e) {
      state.error = e.message;
    }
    renderCurrent();
  }

  async function refreshAll() {
    state.error = "";
    try {
      state.boot = await api("/webapp/api/bootstrap");
      const u = state.boot.owner || {};
      hdrTitle.textContent = "Панель владельца";
      hdrSub.textContent = (u.first_name || "Owner") + (u.username ? " @" + u.username : "") + " · ID " + u.id;
      await loadTabData(state.tab);
      if (state.hubCreatorId) {
        await openCreatorHub(state.hubCreatorId, state.hubSection);
      }
    } catch (e) {
      hdrSub.textContent = "Доступ запрещён";
      state.error = "Не удалось авторизоваться через Telegram Mini App: " + e.message;
      renderCurrent();
    }
  }

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.getAttribute("data-tab");
      if (!next) return;
      state.tab = next;
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      haptic("impact", "light");
      closeDrawer();
      await loadTabData(next);
    });
  });
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.getAttribute("data-tab") === state.tab));

  document.getElementById("btn-refresh").addEventListener("click", async () => {
    haptic("impact", "light");
    await refreshAll();
  });

  refreshAll();
})();
</script>
</body>
</html>`;
}
