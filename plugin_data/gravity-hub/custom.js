/**
 * user/custom.js — 用户专属前端扩展钩子（Google Gemini 套件增强）
 * 说明：宿主界面语言已迁移至 Antigravity 官方「设置 → 外观 → 语言」，本脚本不再改写宿主文本。
 * 包含：
 *  1. 禁用 File Launcher 自动弹窗与旧版残留翻译观察器一次性清理
 *  2. 顶栏极简 >_ CLI / ✦ 中枢 / 文库 / 目录 / ↻ 更新 快捷按钮（按需面板自愈）
 *  3. 原生 RetrieveUserQuotaSummary + GetUserStatus 周额度/5h额度同步 & 触发自动切号提示
 *  4. GitHub 扩展套件新版本非侵入式提醒气泡（支持一键更新 / 忽略此版本）
 *  5. 被动记录当前路由供「历史目录」定位（不执行任何启动跳转）
 */
try {
  if (window.__ag_slash_skill_i18n_observer) {
    try { window.__ag_slash_skill_i18n_observer.disconnect(); } catch {}
    window.__ag_slash_skill_i18n_observer = null;
  }
  if (window.__ag_slash_portal_cleanup) {
    try { window.__ag_slash_portal_cleanup(); } catch {}
    window.__ag_slash_portal_cleanup = null;
  }
  if (window.__ag_chat_i18n_observer) {
    try { window.__ag_chat_i18n_observer.disconnect(); } catch {}
    window.__ag_chat_i18n_observer = null;
    window.__ag_chat_i18n_obs_target = null;
  }
  if (window.__ag_sidebar_ctxmenu_fn) {
    try { document.removeEventListener("contextmenu", window.__ag_sidebar_ctxmenu_fn, true); } catch {}
    window.__ag_sidebar_ctxmenu_fn = null;
  }
  if (document?.querySelectorAll) {
    document.querySelectorAll("[data-ag-zh-label], [data-ag-custom-skill], [data-ag-zh-desc]").forEach((el) => {
      el.removeAttribute("data-ag-zh-label");
      el.removeAttribute("data-ag-custom-skill");
      el.removeAttribute("data-ag-zh-desc");
    });
  }
} catch (_) {}

try {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && /experiment|flag/i.test(k)) {
      const v = localStorage.getItem(k);
      if (v && v.includes("enable-sidecar-pill-auto-open")) {
        const parsed = JSON.parse(v);
        if (parsed && typeof parsed === "object") {
          delete parsed["enable-sidecar-pill-auto-open"];
          localStorage.setItem(k, JSON.stringify(parsed));
        }
      }
    }
  }
} catch (_) {}

(function initGeminiSuiteHostBridge(ctxObj) {
  const bridge = ctxObj && ctxObj.suiteBridge;
  const SUITE_INJECT_GEN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  window.__AG_LAST_PATCH_CTX__ = ctxObj || null;

  function isSuiteActive() {
    const c1 = window.__AG_LAST_PATCH_CTX__?.config;
    const c2 = window.__AG_PATCH_CTX__?.config;
    if (c1 && c1.enabled === false) return false;
    if (c2 && c2.enabled === false) return false;
    return true;
  }

  window.__ag_suite_teardown_fn = function teardownGravityHostUi() {
    try {
      if (window.__ag_suite_host_interval_id) {
        clearInterval(window.__ag_suite_host_interval_id);
        window.__ag_suite_host_interval_id = null;
      }
      if (window.__ag_suite_quota_interval_id) {
        clearInterval(window.__ag_suite_quota_interval_id);
        window.__ag_suite_quota_interval_id = null;
      }
      if (window.__ag_suite_route_interval_id) {
        clearInterval(window.__ag_suite_route_interval_id);
        window.__ag_suite_route_interval_id = null;
      }
      if (window.__ag_suite_history_nav_timer) {
        clearInterval(window.__ag_suite_history_nav_timer);
        window.__ag_suite_history_nav_timer = null;
      }
      if (window.__ag_suite_notice_timer) {
        clearTimeout(window.__ag_suite_notice_timer);
        window.__ag_suite_notice_timer = null;
      }
      if (window.__ag_auto_resume_boot_timer) {
        clearTimeout(window.__ag_auto_resume_boot_timer);
        window.__ag_auto_resume_boot_timer = null;
      }
      if (window.__NB_AUTO_RESUME__) {
        window.__NB_AUTO_RESUME__.inFlight = false;
      }
      if (window.__nb_preset_scheme_observer) {
        try { window.__nb_preset_scheme_observer.disconnect(); } catch {}
        window.__nb_preset_scheme_observer = null;
      }
      if (window.__nb_appearance_observer) {
        try { window.__nb_appearance_observer.disconnect(); } catch {}
        window.__nb_appearance_observer = null;
      }
      if (window.__ag_sidebar_scroll_timer) {
        clearTimeout(window.__ag_sidebar_scroll_timer);
        window.__ag_sidebar_scroll_timer = null;
      }
      if (window.__ag_sidebar_scroll_state) {
        const sst = window.__ag_sidebar_scroll_state;
        if (sst.settleTimer) { try { clearTimeout(sst.settleTimer); } catch {} sst.settleTimer = 0; }
        if (sst.flushRaf) { try { cancelAnimationFrame(sst.flushRaf); } catch {} sst.flushRaf = 0; }
        if (sst.pendingNodes && typeof sst.pendingNodes.clear === "function") sst.pendingNodes.clear();
        sst.scrolling = false;
        window.__ag_sidebar_scroll_state = null;
      }
      if (window.__ag_sidebar_scroll_fn && window.__ag_sidebar_scroll_target) {
        try { window.__ag_sidebar_scroll_target.removeEventListener("scroll", window.__ag_sidebar_scroll_fn, true); } catch {}
      }
      window.__ag_sidebar_scroll_fn = null;
      window.__ag_sidebar_scroll_target = null;
      if (window.__nb_model_menu_obs_v2) {
        try { window.__nb_model_menu_obs_v2.disconnect(); } catch {}
        window.__nb_model_menu_obs_v2 = null;
      }
      if (window.__nb_model_trigger_click_fn) {
        try {
          document.removeEventListener("pointerdown", window.__nb_model_trigger_click_fn, true);
          document.removeEventListener("click", window.__nb_model_trigger_click_fn, true);
        } catch {}
        window.__nb_model_trigger_click_fn = null;
      }
      if (window.__ag_slash_skill_i18n_observer) {
        try { window.__ag_slash_skill_i18n_observer.disconnect(); } catch {}
        window.__ag_slash_skill_i18n_observer = null;
      }
      if (window.__ag_chat_i18n_observer) {
        try { window.__ag_chat_i18n_observer.disconnect(); } catch {}
        window.__ag_chat_i18n_observer = null;
        window.__ag_chat_i18n_obs_target = null;
      }
      const box = document.getElementById("antigravity.agentSidePanelInputBox");
      if (box && box.__nb_resize_obs_v3) {
        try { box.__nb_resize_obs_v3.disconnect(); } catch {}
        box.__nb_resize_obs_v3 = null;
      }
      const mText = document.getElementById("ag-live-metrics-text");
      if (mText && mText.__nb_mut_obs_v3) {
        try { mText.__nb_mut_obs_v3.disconnect(); } catch {}
        mText.__nb_mut_obs_v3 = null;
      }
      const compSt = window.__NB_COMPOSER_STATE__;
      if (compSt) {
        if (compSt.rafId) cancelAnimationFrame(compSt.rafId);
        clearTimeout(compSt.morphTimer);
        clearTimeout(compSt.morphHardCapTimer);
        compSt.rafId = 0;
        compSt.morphTimer = 0;
        compSt.morphHardCapTimer = 0;
        compSt.isMorphing = false;
      }
      if (typeof window.__ag_fx_governor_cleanup === "function") {
        try { window.__ag_fx_governor_cleanup(); } catch {}
        window.__ag_fx_governor_cleanup = null;
      }

      window.__ag_suite_host_timers_v1 = false;
      window.__ag_suite_last_route_v1 = false;
      window.__nb_preset_scheme_obs_v1 = false;
      window.__nb_appearance_obs_v1 = false;
      window.__ag_sidebar_obs_v1 = false;

      document.querySelectorAll("[data-ag-zh-label], [data-ag-custom-skill], [data-ag-zh-desc]").forEach((el) => {
        el.removeAttribute("data-ag-zh-label");
        el.removeAttribute("data-ag-custom-skill");
        el.removeAttribute("data-ag-zh-desc");
      });

      const removeIds = [
        "ag-suite-cli-btn",
        "ag-suite-aura-btn",
        "ag-suite-vault-btn",
        "ag-suite-explorer-btn",
        "ag-suite-update-btn",
        "ag-suite-mini-notice",
        "ag-suite-update-toast",
        "nb-live-quota-popover",
        "nb-live-quota-pill",
        "nb-docked-metrics-strip",
        "nb-tt-tps-monitor-row",
        "nb-tt-cache-hit-row",
        "nb-chat-day-nav",
        "nb-sb-drop-guide",
        "nb-gravity-splash-root",
        "nb-gravity-host-bg"
      ];
      for (const id of removeIds) {
        document.getElementById(id)?.remove();
      }
      if (typeof window.__ag_splash_cleanup === "function") {
        try { window.__ag_splash_cleanup(); } catch {}
      }
      document.querySelectorAll('.nb-glow-ring-shell, [data-nb-injected="1"], .nb-menu-qheader, .nb-menu-qbadge').forEach((el) => el.remove());

      const stripAttrs = [
        "data-nb-quota-level",
        "data-nb-metrics-tier",
        "data-nb-dock-tier",
        "data-nb-hide-sep",
        "data-nb-pane-morphing",
        "data-nb-gpu-ring",
        "data-nb-fx-idle",
        "data-nb-fx-perf-mode",
        "data-nb-agent-running",
        "data-nb-no-trail",
        "data-nb-sidebar",
        "data-nb-sb-role",
        "data-nb-sb-kind",
        "data-nb-sb-active",
        "data-nb-sb-running",
        "data-nb-sb-open",
        "data-nb-sb-has-active",
        "data-nb-sb-has-running",
        "data-nb-sb-current-project",
        "data-nb-sb-first-project",
        "data-nb-sb-ico",
        "data-nb-sb-local-suffix",
        "data-nb-sb-title-leaf",
        "data-nb-sb-has-actions",
        "data-nb-sb-menu-open",
        "data-nb-sb-scrolling",
        "data-nb-sb-dragging-active",
        "data-nb-sb-drop-slot",
        "data-nb-sb-drop-slot-misaligned",
        "data-nb-sb-shift",
        "data-nb-sb-dragging",
        "data-nb-sb-drag-ghost",
        "data-nb-dialog",
        "data-nb-dlg-label",
        "data-nb-dlg-close",
        "data-nb-chat-role",
        "data-nb-reply-segmented",
        "data-nb-reply-seg",
        "data-nb-reply-first",
        "data-nb-popover",
        "data-nb-menu-surface",
        "data-nb-pos-rel",
        "data-nb-native-rail-muted"
      ];
      const rootEl = document.documentElement;
      if (rootEl) {
        rootEl.removeAttribute("data-nb-fx-sidebar");
        rootEl.removeAttribute("data-nb-fx-composer");
        rootEl.removeAttribute("data-nb-fx-popovers");
        rootEl.removeAttribute("data-nb-fx-chat");
        rootEl.removeAttribute("data-nb-fx-reply-cards");
        rootEl.removeAttribute("data-nb-fx-brand");
        rootEl.removeAttribute("data-nb-fx-minimal");
        rootEl.removeAttribute("data-nb-sb-hide-local");
        rootEl.removeAttribute("data-nb-fx-idle");
        rootEl.removeAttribute("data-nb-fx-perf-mode");
        rootEl.removeAttribute("data-nb-agent-running");
        rootEl.removeAttribute("data-nb-host-bg");
        rootEl.style.removeProperty("--nb-host-bg-accent");
        rootEl.style.removeProperty("--nb-host-bg-strength");
        rootEl.style.removeProperty("--nb-host-bg-opacity");
        rootEl.style.removeProperty("--nb-host-bg-blur");
      }
      if (window.__ag_sidebar_observer) {
        try { window.__ag_sidebar_observer.disconnect(); } catch {}
        window.__ag_sidebar_observer = null;
      }
      window.__ag_sidebar_obs_target = null;
      window.__ag_sidebar_obs_ver = null;
      if (window.__ag_sidebar_drag_state) {
        const dst = window.__ag_sidebar_drag_state;
        if (dst.rafId) {
          try { cancelAnimationFrame(dst.rafId); } catch {}
          dst.rafId = 0;
        }
        if (dst.settleTimer) {
          try { clearTimeout(dst.settleTimer); } catch {}
          dst.settleTimer = 0;
        }
        window.__ag_sidebar_drag_state = null;
      }
      if (window.__ag_sidebar_drag_down_fn && window.__ag_sidebar_drag_target) {
        try { window.__ag_sidebar_drag_target.removeEventListener("pointerdown", window.__ag_sidebar_drag_down_fn, true); } catch {}
      }
      if (window.__ag_sidebar_drag_scroll_fn && window.__ag_sidebar_drag_target) {
        try { window.__ag_sidebar_drag_target.removeEventListener("scroll", window.__ag_sidebar_drag_scroll_fn, true); } catch {}
      }
      window.__ag_sidebar_drag_down_fn = null;
      window.__ag_sidebar_drag_scroll_fn = null;
      window.__ag_sidebar_drag_target = null;
      if (window.__ag_sidebar_drag_move_fn) {
        try { document.removeEventListener("pointermove", window.__ag_sidebar_drag_move_fn, true); } catch {}
        window.__ag_sidebar_drag_move_fn = null;
      }
      if (window.__ag_sidebar_drag_end_fn) {
        try {
          document.removeEventListener("pointerup", window.__ag_sidebar_drag_end_fn, true);
          document.removeEventListener("pointercancel", window.__ag_sidebar_drag_end_fn, true);
          document.removeEventListener("dragend", window.__ag_sidebar_drag_end_fn, true);
          window.removeEventListener("blur", window.__ag_sidebar_drag_end_fn);
        } catch {}
        window.__ag_sidebar_drag_end_fn = null;
      }
      if (window.__ag_chat_observer) {
        try { window.__ag_chat_observer.disconnect(); } catch {}
        window.__ag_chat_observer = null;
      }
      window.__ag_chat_obs_target = null;
      window.__ag_chat_obs_ver = null;
      if (window.__ag_chat_host_observer) {
        try { window.__ag_chat_host_observer.disconnect(); } catch {}
        window.__ag_chat_host_observer = null;
      }
      window.__ag_chat_host_obs_targets = null;
      window.__ag_chat_host_obs_ver = null;
      if (Array.isArray(window.__ag_chat_switch_timers)) {
        for (const tid of window.__ag_chat_switch_timers) clearTimeout(tid);
        window.__ag_chat_switch_timers = [];
      }
      window.__ag_chat_route_change_fn = null;
      if (window.__ag_chat_sidebar_click_fn) {
        try { document.removeEventListener("click", window.__ag_chat_sidebar_click_fn, true); } catch {}
        window.__ag_chat_sidebar_click_fn = null;
      }
      if (window.__ag_portal_body_observer) {
        try { window.__ag_portal_body_observer.disconnect(); } catch {}
        window.__ag_portal_body_observer = null;
      }
      if (window.__ag_portal_sub_observers) {
        try {
          for (const [, subObs] of window.__ag_portal_sub_observers) {
            try { subObs.disconnect(); } catch {}
          }
          window.__ag_portal_sub_observers.clear();
        } catch {}
      }
      if (window.__ag_slash_portal_cleanup) {
        try { window.__ag_slash_portal_cleanup(); } catch {}
        window.__ag_slash_portal_cleanup = null;
      }
      if (window.__ag_sidebar_hover_fn && document.body) {
        try { document.body.removeEventListener("pointerover", window.__ag_sidebar_hover_fn); } catch {}
        window.__ag_sidebar_hover_fn = null;
      }
      if (window.__ag_conv_hover_raf) {
        try { cancelAnimationFrame(window.__ag_conv_hover_raf); } catch {}
        window.__ag_conv_hover_raf = 0;
      }
      if (window.__ag_conv_hover_timer) {
        try { clearTimeout(window.__ag_conv_hover_timer); } catch {}
        window.__ag_conv_hover_timer = 0;
      }
      document.querySelectorAll?.('[data-nb-sb-role="conv-row"], [data-testid="conversation-row-sidebar"]').forEach((el) => {
        try {
          el.style?.removeProperty?.("--nb-conv-fade-cut");
          el.style?.removeProperty?.("--nb-conv-fade-span");
        } catch {}
      });
      if (window.__ag_sidebar_ctxmenu_fn) {
        try { document.removeEventListener("contextmenu", window.__ag_sidebar_ctxmenu_fn, true); } catch {}
        window.__ag_sidebar_ctxmenu_fn = null;
      }
      window.__ag_sidebar_obs_v1 = false;
      for (const attr of stripAttrs) {
        document.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));
      }
    } catch {}
  };

  if (ctxObj && ctxObj.config && ctxObj.config.enabled === false) {
    window.__ag_suite_teardown_fn();
    return;
  }

  // 0. 零重启即时同步预设属性（宿主界面语言已交由官方「设置 → 外观 → 语言」管理）
  function syncPresetsState(curCtx) {
    try {
      const root = document.documentElement;
      const cfg = curCtx && curCtx.config;
      if (root && cfg && cfg.presets) {
        const scheme = root.getAttribute("data-ag-color-scheme") === "dark" ? "dark" : "light";
        const lp = String(cfg.presets.light || "default").trim() || "default";
        const dp = String(cfg.presets.dark || "default").trim() || "default";
        if (root.getAttribute("data-ag-light-preset") !== lp) root.setAttribute("data-ag-light-preset", lp);
        if (root.getAttribute("data-ag-dark-preset") !== dp) root.setAttribute("data-ag-dark-preset", dp);
        const target = scheme === "dark" ? dp : lp;
        if (root.getAttribute("data-ag-preset") !== target) root.setAttribute("data-ag-preset", target);
      }
      const mPill = document.getElementById("ag-live-metrics-pill");
      if (mPill && /Aura Dashboard/i.test(mPill.getAttribute("aria-label") || "")) {
        mPill.setAttribute("aria-label", "点击展开或折叠引力中枢侧边栏");
      }
    } catch {}
  }

  syncPresetsState(ctxObj);
  if (!window.__nb_preset_scheme_obs_v1) {
    window.__nb_preset_scheme_obs_v1 = true;
    try {
      if (window.__nb_preset_scheme_observer) {
        try { window.__nb_preset_scheme_observer.disconnect(); } catch {}
      }
      const presetObs = new MutationObserver(() => {
        if (!isSuiteActive()) return;
        const latest = window.__AG_LAST_PATCH_CTX__ || window.__AG_PATCH_CTX__;
        if (!latest || !latest.config || !latest.config.presets) return;
        const root = document.documentElement;
        const scheme = root.getAttribute("data-ag-color-scheme") === "dark" ? "dark" : "light";
        const wanted = scheme === "dark" ? (latest.config.presets.dark || "default") : (latest.config.presets.light || "default");
        if (root.getAttribute("data-ag-preset") !== wanted) root.setAttribute("data-ag-preset", wanted);
      });
      presetObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ag-color-scheme"] });
      window.__nb_preset_scheme_observer = presetObs;
    } catch {}
  }

  if (!bridge || !bridge.origin || !bridge.token) return;
  window.__AG_SUITE_BRIDGE__ = bridge;

  // 若热重载注入了新版脚本，移除旧版尚未开始更新的悬浮更新弹窗，防止继续触发旧闭包
  try {
    const staleToast = document.getElementById("ag-suite-update-toast");
    if (staleToast && staleToast.dataset.updating !== "1") {
      staleToast.remove();
    }
  } catch {}

  const BRIDGE_FALLBACK_ORIGINS = [
    "http://127.0.0.1:51989",
    "http://127.0.0.1:51990",
    "http://127.0.0.1:51991",
    "http://127.0.0.1:51992",
    "http://127.0.0.1:51993"
  ];

  const bridgeFetch = async (path, opts = {}) => {
    const active = window.__AG_SUITE_BRIDGE__ || bridge;
    if (!active || !active.origin || !active.token) {
      throw new Error("本地桥接服务暂未就绪");
    }
    const headers = Object.assign({}, opts.headers || {}, { "X-Suite-Token": active.token });
    const reqInit = Object.assign({}, opts, { headers });
    try {
      return await fetch(`${active.origin}${path}`, reqInit);
    } catch (firstErr) {
      // 当旧 Sidecar 重启切入固定端口段且宿主尚未重注入 CDP 时，用持久化 Token 自动探测存活桥接端口
      for (const candOrigin of BRIDGE_FALLBACK_ORIGINS) {
        if (candOrigin === active.origin) continue;
        const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
        const tm = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, 800) : null;
        try {
          const probe = await fetch(`${candOrigin}/api/suite-tps-monitor`, {
            method: "GET",
            headers: { "X-Suite-Token": active.token },
            signal: ac ? ac.signal : undefined
          });
          if (probe && probe.ok) {
            window.__AG_SUITE_BRIDGE__ = { origin: candOrigin, token: active.token };
            return await fetch(`${candOrigin}${path}`, reqInit);
          }
        } catch {} finally {
          if (tm) clearTimeout(tm);
        }
      }
      throw firstErr;
    }
  };

  function showMiniNotice(text, isError) {
    let el = document.getElementById("ag-suite-mini-notice");
    if (!el) {
      el = document.createElement("div");
      el.id = "ag-suite-mini-notice";
      el.setAttribute("data-ag-no-i18n", "1");
      document.body.appendChild(el);
    } else if (el.getAttribute("data-ag-no-i18n") !== "1") {
      el.setAttribute("data-ag-no-i18n", "1");
    }
    el.textContent = text;
    el.dataset.err = isError ? "1" : "0";
    el.classList.add("show");
    clearTimeout(window.__ag_suite_notice_timer);
    window.__ag_suite_notice_timer = setTimeout(() => el.classList.remove("show"), 4200);
  }

  // 1. 顶栏注入极简 >_ CLI、✦ 中枢 / 文库 / 目录 与 ↻ 更新 快捷按钮
  const GRAVITY_SIDE_EXTENSIONS = {
    hub: {
      btnId: "ag-suite-aura-btn",
      sidecarId: "gravity-hub/dashboard",
      tabIdPrefix: "sidecar__gravity-hub/dashboard",
      labelRe: /^(引力中枢|Gravity Hub|星云中枢|Nebula Hub|Aura 控制台|Aura Dashboard)$/i,
      menuRe: /引力中枢|Gravity Hub|星云中枢|Nebula Hub|Aura 控制台|Aura Dashboard/i
    },
    vault: {
      btnId: "ag-suite-vault-btn",
      sidecarId: "gravity-vault/dock",
      tabIdPrefix: "sidecar__gravity-vault/dock",
      labelRe: /^(引力文库|Gravity Vault|File Launcher|文件启动器)$/i,
      menuRe: /引力文库|Gravity Vault|File Launcher|文件启动器/i
    },
    explorer: {
      btnId: "ag-suite-explorer-btn",
      sidecarId: "gravity-explorer/panel",
      tabIdPrefix: "sidecar__gravity-explorer/panel",
      labelRe: /^(引力目录|Gravity Explorer|Workspace Files|Workspace File Tree|项目文件)$/i,
      menuRe: /引力目录|Gravity Explorer|Workspace Files|Workspace File Tree|项目文件/i
    }
  };

  function getTopbarVisibleChecker() {
    const winW = window.innerWidth || 1440;
    const isVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left < winW - 5;
    };
    const isSidePanelVisible = () =>
      isVisible(document.querySelector('[data-testid="new-tab-card-extensions"]')) ||
      isVisible(document.querySelector('[data-testid="side-panel-new-tab-button"]')) ||
      Array.from(document.querySelectorAll(".agy-aux-tab")).some(isVisible);
    return { isVisible, isSidePanelVisible };
  }

  function syncTopbarExtActiveState() {
    const { isVisible, isSidePanelVisible } = getTopbarVisibleChecker();
    const specs = Object.entries(GRAVITY_SIDE_EXTENSIONS);
    if (!isSidePanelVisible()) {
      for (const [, spec] of specs) {
        document.getElementById(spec.btnId)?.classList.remove("is-active");
      }
      return;
    }

    let activeKey = "";
    const auxTabs = Array.from(document.querySelectorAll(".agy-aux-tab")).filter(isVisible);
    const activeTabEl = auxTabs.find((tab) => {
      const btn = tab.querySelector("button");
      return (
        tab.classList.contains("bg-secondary") ||
        tab.getAttribute("data-active") === "true" ||
        btn?.getAttribute("aria-selected") === "true" ||
        btn?.getAttribute("data-active") === "true"
      );
    });
    if (activeTabEl) {
      const btn = activeTabEl.querySelector("button");
      const tabId = btn?.getAttribute("data-tab-id") || "";
      const txt = (btn?.innerText || btn?.getAttribute("title") || activeTabEl.innerText || "").trim();
      for (const [k, spec] of specs) {
        if ((tabId && tabId.startsWith(spec.tabIdPrefix)) || (txt && spec.labelRe.test(txt))) {
          activeKey = k;
          break;
        }
      }
    }
    if (!activeKey) {
      const tabParam = new URLSearchParams(location.search).get("tab") || "";
      if (tabParam) {
        for (const [k, spec] of specs) {
          if (tabParam.startsWith(spec.tabIdPrefix)) {
            activeKey = k;
            break;
          }
        }
      }
    }

    for (const [k, spec] of specs) {
      document.getElementById(spec.btnId)?.classList.toggle("is-active", k === activeKey);
    }
  }

  function isSidecarSlotStuck(spec) {
    if (!spec || !spec.sidecarId) return false;
    const slot = document.querySelector(`[data-testid="sidecar-iframe-slot"][data-sidecar-id="${spec.sidecarId}"]`);
    if (!slot) return true;
    const iframe = slot.querySelector("iframe");
    if (!iframe) return true;
    const src = String(iframe.getAttribute("src") || "").trim();
    if (!src || src === "about:blank") return true;
    const spinners = slot.querySelectorAll('.animate-spin, [class*="animate-spin"], [role="progressbar"]');
    for (const sp of spinners) {
      const st = getComputedStyle(sp);
      const r = sp.getBoundingClientRect();
      if (st.display !== "none" && st.visibility !== "hidden" && Number(st.opacity) > 0 && r.width > 0 && r.height > 0) {
        return true;
      }
    }
    return false;
  }

  function findAuxTabCloseBtn(tabBtn) {
    const tabWrap = tabBtn?.closest?.(".agy-aux-tab");
    if (!tabWrap) return null;
    return (
      tabWrap.querySelector('[data-testid*="close" i]') ||
      tabWrap.querySelector('button[aria-label^="Close" i]') ||
      tabWrap.querySelector('button[aria-label^="关闭"]') ||
      tabWrap.querySelector("button:not([data-tab-id])") ||
      null
    );
  }

  async function openGravityExtensionTab(extKey = "hub", opts = {}) {
    const spec = GRAVITY_SIDE_EXTENSIONS[extKey] || GRAVITY_SIDE_EXTENSIONS.hub;
    const now = Date.now();
    if (now < (window.__ag_open_ext_busy_until || 0)) return;
    window.__ag_open_ext_busy_until = now + 2600;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const { isVisible, isSidePanelVisible } = getTopbarVisibleChecker();

    try {
      // 1) 若右侧边栏确实收起，先触发柔和模糊过渡再展开
      if (!isSidePanelVisible()) {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn) {
          window.__NB_QUOTA_UI__?.triggerPaneMorph?.(220);
          toggleBtn.click();
          for (let i = 0; i < 10; i++) {
            await sleep(60);
            if (isSidePanelVisible()) break;
          }
        }
      }

      // 2) 若标签栏里已有目标扩展标签，先切换并检查是否卡在灰色转圈/空 iframe；若卡死则关闭重建
      const tabBtns = Array.from(document.querySelectorAll(".agy-aux-tab button"));
      const existing =
        tabBtns.find((b) => (b.getAttribute("data-tab-id") || "").startsWith(spec.tabIdPrefix)) ||
        tabBtns.find((b) => spec.labelRe.test((b.innerText || b.getAttribute("title") || "").trim()));
      if (existing) {
        const tabWrap = existing.closest(".agy-aux-tab");
        const wasActive = Boolean(
          tabWrap?.classList.contains("bg-secondary") ||
          tabWrap?.getAttribute("data-active") === "true" ||
          existing.getAttribute("aria-selected") === "true" ||
          existing.getAttribute("data-active") === "true"
        );
        existing.click();
        setTimeout(syncTopbarExtActiveState, 90);
        await sleep(180);

        let stuck = isSidecarSlotStuck(spec);
        if (stuck && !wasActive && !opts?.forceRecoverIfStuck) {
          await sleep(1500);
          stuck = isSidecarSlotStuck(spec);
        }
        if (!stuck) return;

        const closeBtn = findAuxTabCloseBtn(existing);
        if (!closeBtn) return;
        if (!opts?.silent) {
          showMiniNotice("检测到扩展面板未就绪，正在重新连接...", false);
        }
        closeBtn.click();
        await sleep(220);
      }

      // 3) 若当前尚未停留在新标签导航页，先点「+ 新标签」；若已在空侧边栏导航页，直接找「扩展」卡片
      let extCard = document.querySelector('[data-testid="new-tab-card-extensions"]');
      if (!isVisible(extCard)) {
        const newTabBtn = document.querySelector('[data-testid="side-panel-new-tab-button"]');
        if (isVisible(newTabBtn)) {
          newTabBtn.click();
          for (let i = 0; i < 10; i++) {
            await sleep(70);
            extCard = document.querySelector('[data-testid="new-tab-card-extensions"]');
            if (isVisible(extCard)) break;
          }
        }
      }

      // 4) 点击「扩展」并在弹出的扩展菜单里精准点击目标扩展
      if (isVisible(extCard)) {
        extCard.click();
        for (let i = 0; i < 10; i++) {
          await sleep(80);
          const menuItems = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"]'));
          const targetItem = menuItems.find((el) => spec.menuRe.test((el.innerText || "").trim()));
          if (targetItem) {
            targetItem.click();
            setTimeout(syncTopbarExtActiveState, 150);
            return;
          }
        }
      }

      // 5) 兜底路径：通过顶栏更多操作 -> 扩展插件子菜单打开
      const moreBtn = document.querySelector('[data-testid="titlebar-more-actions"]');
      if (isVisible(moreBtn)) {
        moreBtn.click();
        let extMenuItem = null;
        for (let i = 0; i < 8; i++) {
          await sleep(70);
          const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"]'));
          extMenuItem =
            items.find((el) => el.matches?.('[data-testid*="extension" i]') || el.querySelector?.('[data-testid*="extension" i]')) ||
            items.find((el) => /扩展插件|扩展|插件|Extensions/i.test((el.innerText || "").trim()));
          if (extMenuItem) break;
        }
        if (extMenuItem) {
          extMenuItem.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
          extMenuItem.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
          extMenuItem.click();
          for (let i = 0; i < 10; i++) {
            await sleep(80);
            const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"]'));
            const targetItem = items.find((el) => spec.menuRe.test((el.innerText || "").trim()));
            if (targetItem) {
              targetItem.click();
              setTimeout(syncTopbarExtActiveState, 150);
              return;
            }
          }
        }
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      }
    } finally {
      window.__ag_open_ext_busy_until = 0;
      setTimeout(syncTopbarExtActiveState, 180);
    }
  }

  const openAuraDashboardTab = () => openGravityExtensionTab("hub");

  function ensureCliButton() {
    const anchor =
      document.querySelector('[data-testid="titlebar-more-actions"]') ||
      document.querySelector('[data-testid="toggle-overview-panel"]');
    if (!anchor || !anchor.parentElement) return;
    const parent = anchor.parentElement;

    window.__ag_open_aura_fn = openAuraDashboardTab;
    window.__ag_open_ext_fn = openGravityExtensionTab;

    if (!window.__ag_topbar_ext_sync_hook_v1) {
      window.__ag_topbar_ext_sync_hook_v1 = true;
      document.addEventListener(
        "click",
        (ev) => {
          const t = ev.target;
          if (!t || typeof t.closest !== "function") return;
          const auxTab = t.closest(".agy-aux-tab");
          const isToggle = Boolean(t.closest('[data-testid="toggle-aux-sidebar"]'));
          if (auxTab || isToggle) {
            setTimeout(syncTopbarExtActiveState, 60);
            setTimeout(syncTopbarExtActiveState, 220);
          }
          // 仅在用户主动点击某个已打开的引力扩展标签（非关闭按钮）后按需检测并自愈卡死面板
          if (auxTab && !t.closest('[data-testid*="close" i], button[aria-label^="Close" i], button[aria-label^="关闭"], button:not([data-tab-id])')) {
            const tabBtn = auxTab.querySelector("button[data-tab-id]") || auxTab.querySelector("button");
            const tabId = tabBtn?.getAttribute("data-tab-id") || "";
            const txt = (tabBtn?.innerText || tabBtn?.getAttribute("title") || auxTab.innerText || "").trim();
            let clickedKey = "";
            for (const [k, spec] of Object.entries(GRAVITY_SIDE_EXTENSIONS)) {
              if ((tabId && tabId.startsWith(spec.tabIdPrefix)) || (txt && spec.labelRe.test(txt))) {
                clickedKey = k;
                break;
              }
            }
            if (clickedKey) {
              const targetKey = clickedKey;
              setTimeout(() => {
                if (!isSuiteActive()) return;
                const spec = GRAVITY_SIDE_EXTENSIONS[targetKey];
                const curTab = document.querySelector(`.agy-aux-tab button[data-tab-id^="${spec.tabIdPrefix}"]`)?.closest(".agy-aux-tab");
                const stillActive = Boolean(
                  curTab &&
                  (curTab.classList.contains("bg-secondary") ||
                    curTab.getAttribute("data-active") === "true" ||
                    curTab.querySelector("button")?.getAttribute("aria-selected") === "true" ||
                    curTab.querySelector("button")?.getAttribute("data-active") === "true")
                );
                if (stillActive && isSidecarSlotStuck(spec)) {
                  openGravityExtensionTab(targetKey, { forceRecoverIfStuck: true, silent: true }).catch(() => {});
                }
              }, 1800);
            }
          }
        },
        true
      );
    }

    let auraBtn = document.getElementById("ag-suite-aura-btn");
    if (!auraBtn) {
      auraBtn = document.createElement("button");
      auraBtn.id = "ag-suite-aura-btn";
      auraBtn.dataset.v = "4";
      auraBtn.dataset.nbSuiteV = "6";
      auraBtn.setAttribute("data-ag-no-i18n", "1");
      auraBtn.type = "button";
      auraBtn.title = "打开引力中枢（模型额度池 / 周额度自动切号 / 防幻觉护栏 / Gemini 流光设置）";
      auraBtn.innerHTML = `<span class="ag-suite-ico ag-aura-ico"><svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5C8.58 5.25 10.75 7.42 14.5 8C10.75 8.58 8.58 10.75 8 14.5C7.42 10.75 5.25 8.58 1.5 8C5.25 7.42 7.42 5.25 8 1.5Z"/></svg></span><span>中枢</span>`;
      auraBtn.addEventListener("click", () => window.__ag_open_ext_fn && window.__ag_open_ext_fn("hub"));
    } else if (auraBtn.dataset.nbSuiteV !== "6") {
      auraBtn.dataset.v = "4";
      auraBtn.dataset.nbSuiteV = "6";
      auraBtn.setAttribute("data-ag-no-i18n", "1");
      auraBtn.title = "打开引力中枢（模型额度池 / 周额度自动切号 / 防幻觉护栏 / Gemini 流光设置）";
      auraBtn.innerHTML = `<span class="ag-suite-ico ag-aura-ico"><svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5C8.58 5.25 10.75 7.42 14.5 8C10.75 8.58 8.58 10.75 8 14.5C7.42 10.75 5.25 8.58 1.5 8C5.25 7.42 7.42 5.25 8 1.5Z"/></svg></span><span>中枢</span>`;
    } else if (auraBtn.getAttribute("data-ag-no-i18n") !== "1") {
      auraBtn.setAttribute("data-ag-no-i18n", "1");
    }

    const oldVaultBtn = document.getElementById("ag-suite-vault-btn");
    if (oldVaultBtn && oldVaultBtn.dataset.v !== "5") oldVaultBtn.remove();
    let vaultBtn = document.getElementById("ag-suite-vault-btn");
    if (!vaultBtn) {
      vaultBtn = document.createElement("button");
      vaultBtn.id = "ag-suite-vault-btn";
      vaultBtn.dataset.v = "5";
      vaultBtn.setAttribute("data-ag-no-i18n", "1");
      vaultBtn.type = "button";
      vaultBtn.title = "打开引力文库（会话文档归档 / 右侧分栏直开 / 一键 @引用）";
      vaultBtn.innerHTML = `<span class="ag-suite-ico ag-vault-ico"><svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 1.75H4a1.25 1.25 0 0 0-1.25 1.25v10A1.25 1.25 0 0 0 4 14.25h8A1.25 1.25 0 0 0 13.25 13V5.5L9.5 1.75Z"/><path d="M9.5 1.75V5.5h3.75"/><path d="M5.5 8.5h5"/><path d="M5.5 11h3.5"/></svg></span><span>文库</span>`;
      vaultBtn.addEventListener("click", () => window.__ag_open_ext_fn && window.__ag_open_ext_fn("vault"));
    } else if (vaultBtn.getAttribute("data-ag-no-i18n") !== "1") {
      vaultBtn.setAttribute("data-ag-no-i18n", "1");
    }

    const oldExplorerBtn = document.getElementById("ag-suite-explorer-btn");
    if (oldExplorerBtn && oldExplorerBtn.dataset.v !== "5") oldExplorerBtn.remove();
    let explorerBtn = document.getElementById("ag-suite-explorer-btn");
    if (!explorerBtn) {
      explorerBtn = document.createElement("button");
      explorerBtn.id = "ag-suite-explorer-btn";
      explorerBtn.dataset.v = "5";
      explorerBtn.setAttribute("data-ag-no-i18n", "1");
      explorerBtn.type = "button";
      explorerBtn.title = "打开引力目录（访达四栏目录树 / 项目搜索 / 轻量预览）";
      explorerBtn.innerHTML = `<span class="ag-suite-ico ag-explorer-ico"><svg width="11.5" height="11.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.75A1.25 1.25 0 0 1 3.25 2.5h3.1l1.25 1.5h5.15A1.25 1.25 0 0 1 14 5.25v7A1.25 1.25 0 0 1 12.75 13.5h-9.5A1.25 1.25 0 0 1 2 12.25v-8.5Z"/></svg></span><span>目录</span>`;
      explorerBtn.addEventListener("click", () => window.__ag_open_ext_fn && window.__ag_open_ext_fn("explorer"));
    } else if (explorerBtn.getAttribute("data-ag-no-i18n") !== "1") {
      explorerBtn.setAttribute("data-ag-no-i18n", "1");
    }

    let updBtn = document.getElementById("ag-suite-update-btn");
    if (!updBtn) {
      updBtn = document.createElement("button");
      updBtn.id = "ag-suite-update-btn";
      updBtn.setAttribute("data-ag-no-i18n", "1");
      updBtn.type = "button";
      updBtn.title = "点击一键热重载主题样式并检查 GitHub 套件新版本";
      updBtn.innerHTML = `<span class="ag-upd-ico">↻</span><span class="ag-upd-label">更新</span>`;
      updBtn.addEventListener("click", async () => {
        const b = window.__AG_SUITE_BRIDGE__;
        if (!b) return;
        updBtn.disabled = true;
        const lbl = updBtn.querySelector(".ag-upd-label");
        const prevText = lbl ? lbl.textContent : "更新";
        if (lbl) lbl.textContent = "检查中...";
        try {
          await bridgeFetch("/api/suite-reload", { method: "POST" }).catch(() => {});
          window.__ag_reload_hub_iframe_fn?.();
          const r = await bridgeFetch("/api/suite-update/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "check" })
          });
          const info = r.ok ? await r.json() : null;
          if (info && info.hasUpdate) {
            updBtn.classList.add("has-update");
            if (lbl) lbl.textContent = `新版 v${info.latestVersion}`;
            const toastFn = window.__ag_suite_render_update_toast || renderUpdateToast;
            toastFn({ ...info, shouldNotify: true });
            showMiniNotice(`发现套件新版本 v${info.latestVersion}（当前 v${info.currentVersion}）`, false);
          } else {
            updBtn.classList.remove("has-update");
            if (lbl) lbl.textContent = "更新";
            showMiniNotice(`样式已热重载 · 当前已是最新 v${info?.currentVersion || ""}`, false);
          }
        } catch {
          if (lbl) lbl.textContent = prevText;
          showMiniNotice("检查更新失败，请确认网络或代理状态", true);
        } finally {
          updBtn.disabled = false;
        }
      });
    } else {
      if (updBtn.getAttribute("data-ag-no-i18n") !== "1") {
        updBtn.setAttribute("data-ag-no-i18n", "1");
      }
      const lbl = updBtn.querySelector(".ag-upd-label");
      if (lbl && lbl.textContent === "刷新" && !updBtn.classList.contains("has-update")) {
        lbl.textContent = "更新";
      }
    }

    let cliBtn = document.getElementById("ag-suite-cli-btn");
    if (!cliBtn) {
      cliBtn = document.createElement("button");
      cliBtn.id = "ag-suite-cli-btn";
      cliBtn.setAttribute("data-ag-no-i18n", "1");
      cliBtn.type = "button";
      cliBtn.title = "在当前项目目录一键启动 agy CLI 终端（自动继承当前账号与系统代理）";
      cliBtn.innerHTML = `<span class="ag-cli-chevron">&gt;_</span><span>CLI</span>`;
      cliBtn.addEventListener("click", async () => {
        const b = window.__AG_SUITE_BRIDGE__;
        if (!b) return;
        cliBtn.disabled = true;
        try {
          let cwd = "";
          try {
            const tabParam = new URLSearchParams(location.search).get("tab") || "";
            const m = tabParam.match(/file__file:\/\/(\/[^?&#]+)/);
            if (m) {
              const p = decodeURIComponent(m[1]);
              cwd = p.replace(/\/[^/]+$/, "");
            }
          } catch {}
          const res = await fetch(`${b.origin}/api/launch-cli`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Suite-Token": b.token },
            body: JSON.stringify({ cwd })
          });
          const j = await res.json();
          if (j.ok) {
            const proxyTag = j.proxyApplied ? ` · 已自动注入代理` : "";
            showMiniNotice(`已打开 ${j.terminal || "CLI"}${proxyTag} · ${j.cwd}`, false);
          } else {
            showMiniNotice(j.error || "启动 agy CLI 失败", true);
          }
        } catch {
          showMiniNotice("无法连接本地套件桥接服务", true);
        } finally {
          cliBtn.disabled = false;
        }
      });
    }

    const ordered = [cliBtn, auraBtn, vaultBtn, explorerBtn, updBtn];
    let cursor = anchor;
    for (let i = ordered.length - 1; i >= 0; i--) {
      const node = ordered[i];
      if (node.parentElement !== parent || node.nextElementSibling !== cursor) {
        parent.insertBefore(node, cursor);
      }
      cursor = node;
    }

    syncTopbarExtActiveState();
  }

  // 2. 通过 Antigravity 原生 RetrieveUserQuotaSummary + GetUserStatus 与 Sidecar Bridge 协同同步每周/5h额度、底栏实时胶囊与运行中只读查额度
  const QUOTA_LOCAL_CACHE_KEY = "nb_quota_cache_v1";
  const quotaState = (window.__NB_QUOTA_STATE__ = window.__NB_QUOTA_STATE__ || {
    payload: null,
    autoSwitch: null,
    updatedAt: 0,
    lastSyncAttemptAt: 0,
    inFlight: false,
    baselineByKey: {}
  });
  if (!quotaState.payload) {
    try {
      const cachedRaw = localStorage.getItem(QUOTA_LOCAL_CACHE_KEY);
      if (cachedRaw) {
        const cachedObj = JSON.parse(cachedRaw);
        if (cachedObj && Array.isArray(cachedObj.groups) && cachedObj.groups.length > 0) {
          quotaState.payload = {
            email: cachedObj.email || "",
            planName: cachedObj.planName || "",
            groups: cachedObj.groups
          };
          quotaState.updatedAt = Number(cachedObj.updatedAt || Date.now());
          recordQuotaBaseline(quotaState.payload);
        }
      }
    } catch {}
  }

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatResetCompact(iso) {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    const diff = t - Date.now();
    if (diff <= 0) return "即将重置";
    const mins = Math.floor(diff / 60000);
    const hrs = Math.floor(mins / 60);
    const days = Math.floor(hrs / 24);
    if (days > 0) return `${days}天${hrs % 24}小时后重置`;
    if (hrs > 0) return `${hrs}小时${mins % 60}分后重置`;
    return `${mins}分钟后重置`;
  }

  function getActiveModelText() {
    const btn = document.querySelector('[data-testid="model-selector-trigger"]');
    if (!btn) return "";
    return (btn.innerText || btn.textContent || "").trim();
  }

  function pickActiveQuotaGroup(groups) {
    if (!Array.isArray(groups) || groups.length === 0) return null;
    const valid = groups.filter((g) => g && !/\bargon\b/i.test(g.weeklyBucketId || g.key || g.label || ""));
    if (valid.length === 0) return null;
    const modelTxt = getActiveModelText();
    if (/claude|gpt|opus|sonnet/i.test(modelTxt)) {
      return valid.find((g) => /3p|claude|gpt/i.test(g.weeklyBucketId || g.key || g.label || "")) || valid[0];
    }
    return valid.find((g) => /gemini/i.test(g.weeklyBucketId || g.key || g.label || "")) || valid[0];
  }

  function getGroupBaselineKey(email, group) {
    const conv = location.pathname || "/";
    return `${email || "anon"}::${conv}::${group.key || group.label || "pool"}`;
  }

  function recordQuotaBaseline(payload) {
    if (!payload || !Array.isArray(payload.groups)) return;
    for (const g of payload.groups) {
      const k = getGroupBaselineKey(payload.email, g);
      if (!quotaState.baselineByKey[k]) {
        quotaState.baselineByKey[k] = {
          weeklyPct: typeof g.weeklyPct === "number" ? g.weeklyPct : null,
          fiveHourPct: typeof g.fiveHourPct === "number" ? g.fiveHourPct : null
        };
      }
    }
  }

  function getGroupBurn(email, group) {
    if (!group) return { weeklyBurn: 0, fiveHourBurn: 0, maxBurn: 0 };
    const base = quotaState.baselineByKey[getGroupBaselineKey(email, group)];
    if (!base) return { weeklyBurn: 0, fiveHourBurn: 0, maxBurn: 0 };
    const weeklyBurn =
      typeof base.weeklyPct === "number" && typeof group.weeklyPct === "number"
        ? Math.max(0, base.weeklyPct - group.weeklyPct)
        : 0;
    const fiveHourBurn =
      typeof base.fiveHourPct === "number" && typeof group.fiveHourPct === "number"
        ? Math.max(0, base.fiveHourPct - group.fiveHourPct)
        : 0;
    return { weeklyBurn, fiveHourBurn, maxBurn: Math.max(weeklyBurn, fiveHourBurn) };
  }

  function quotaLevelClass(pct) {
    if (pct === null || pct === undefined) return "nb-q-ok";
    if (pct <= 15) return "nb-q-crit";
    if (pct <= 40) return "nb-q-warn";
    return "nb-q-ok";
  }

  let popoverHideTimer = null;
  let popoverPinned = false;
  let lastPopoverAnchor = null;
  let lastPopoverLocked = false;

  function isQuotaPopoverOpen() {
    const pop = document.getElementById("nb-live-quota-popover");
    return Boolean(pop && pop.classList.contains("show"));
  }

  function positionQuotaPopover(pop, anchorEl) {
    if (!pop || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 312;
    const popH = pop.offsetHeight || 220;
    const pad = 10;
    let left = rect.left;
    if (left + popW > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - popW - pad);
    }
    let top = rect.top - popH - 10;
    if (top < pad) {
      top = Math.min(window.innerHeight - popH - pad, rect.bottom + 10);
    }
    pop.style.left = `${Math.max(pad, Math.round(left))}px`;
    pop.style.top = `${Math.max(pad, Math.round(top))}px`;
  }

  function renderQuotaPopoverContent(pop, isRunningLocked) {
    const p = quotaState.payload;
    const as = quotaState.autoSwitch;
    const rawGroups = Array.isArray(p?.groups) ? p.groups : [];
    const groups = rawGroups.filter((g) => g && !/\bargon\b/i.test(g.weeklyBucketId || g.key || g.label || ""));
    const activeGroup = pickActiveQuotaGroup(groups);
    const activeKey = activeGroup ? activeGroup.key || activeGroup.label : "";

    const lockBanner = isRunningLocked
      ? `<div class="nb-qp-lock-banner"><span>🔒</span><span>智能体运行中不可切换模型 · 实时只读剩余额度</span></div>`
      : "";

    const accountText = p?.email
      ? `${p.planName ? p.planName + " · " : ""}${p.email}`
      : p?.planName || "正在读取账号额度";

    const asRuleParts = [];
    if (as?.config?.weeklyEnabled !== false) asRuleParts.push(`周≤${as.config.thresholdPct}%`);
    if (as?.config?.fiveHourEnabled !== false) asRuleParts.push(`5h≤${as.config.fiveHourThresholdPct ?? 10}%`);
    const asRuleText = asRuleParts.length > 0 ? asRuleParts.join(" · ") : `≤${as?.config?.thresholdPct ?? 10}%`;
    const asTag =
      as && as.config?.enabled
        ? `<span class="nb-qp-as-tag">${asRuleText} → ${escHtml((as.nextTargetEmail || "自动切号").split("@")[0])}</span>`
        : "";

    const poolsHtml =
      groups.length > 0
        ? groups
            .map((g) => {
              const isAct = (g.key || g.label) === activeKey;
              const wPct = typeof g.weeklyPct === "number" ? Math.max(0, Math.min(100, Math.round(g.weeklyPct))) : (typeof g.pct === "number" ? Math.round(g.pct) : null);
              const hPct = typeof g.fiveHourPct === "number" ? Math.max(0, Math.min(100, Math.round(g.fiveHourPct))) : null;
              const wLvl = quotaLevelClass(wPct);
              const hLvl = quotaLevelClass(hPct);
              const wReset = formatResetCompact(g.weeklyResetTime || g.resetTime);
              const hReset = formatResetCompact(g.fiveHourResetTime);
              const wUsed = wPct !== null ? Math.max(0, 100 - wPct) : null;
              const hUsed = hPct !== null ? Math.max(0, 100 - hPct) : null;
              return `
                <div class="nb-qp-pool${isAct ? " is-active" : ""}">
                  <div class="nb-qp-pool-head">
                    <span class="nb-qp-pool-name">${escHtml(g.label)}${isAct ? `<span class="nb-qp-cur-tag">当前</span>` : ""}</span>
                    <span class="nb-qp-pool-pct ${wLvl}">周余 <b>${wPct !== null ? wPct + "%" : "--"}</b>${wUsed !== null ? ` <small>(已用 ${wUsed}%)</small>` : ""}</span>
                  </div>
                  <div class="nb-qp-track"><div class="nb-qp-fill ${wLvl}" style="width:${wPct !== null ? wPct : 0}%"></div></div>
                  ${wReset ? `<div class="nb-qp-reset">${escHtml(wReset)}</div>` : ""}
                  ${
                    hPct !== null
                      ? `<div class="nb-qp-5h">
                          <div class="nb-qp-pool-head">
                            <span class="nb-qp-5h-lbl">5小时限额</span>
                            <span class="nb-qp-pool-pct ${hLvl}">余 <b>${hPct}%</b>${hUsed !== null ? ` <small>(已用 ${hUsed}%)</small>` : ""}${hReset ? ` · ${escHtml(hReset)}` : ""}</span>
                          </div>
                          <div class="nb-qp-track mini"><div class="nb-qp-fill ${hLvl}" style="width:${hPct}%"></div></div>
                        </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")
        : `<div class="nb-qp-empty">正在从 Antigravity 同步实时额度池，请稍候...</div>`;

    const burn = getGroupBurn(p?.email, activeGroup);
    const burnSummary =
      burn.maxBurn > 0
        ? `本会话消耗：${burn.weeklyBurn > 0 ? `周 -${burn.weeklyBurn}%` : ""}${burn.weeklyBurn > 0 && burn.fiveHourBurn > 0 ? " · " : ""}${burn.fiveHourBurn > 0 ? `5h -${burn.fiveHourBurn}%` : ""}`
        : "本会话暂无明显配额扣减";
    const syncTimeStr = quotaState.updatedAt
      ? (() => {
          const d = new Date(quotaState.updatedAt);
          return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
        })()
      : "--:--:--";

    pop.innerHTML = `
      ${lockBanner}
      <div class="nb-qp-head">
        <div class="nb-qp-acct">
          <div class="nb-qp-title">${escHtml(accountText)}</div>
          ${asTag}
        </div>
        <div class="nb-qp-actions">
          <button type="button" class="nb-qp-refresh-btn" data-nb-act="refresh" title="立即向 Antigravity 强制拉取最新模型额度"><span class="nb-qp-spin-ico">↻</span><span>刷新额度</span></button>
          <button type="button" class="nb-qp-icon-btn" data-nb-act="open-hub" title="打开引力中枢控制台">✦</button>
        </div>
      </div>
      <div class="nb-qp-pools">${poolsHtml}</div>
      <div class="nb-qp-foot">
        <span>${escHtml(burnSummary)}</span>
        <span>同步于 ${syncTimeStr}</span>
      </div>
    `;

    pop.querySelector('[data-nb-act="refresh"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const lblEl = btn.querySelector("span:last-child");
      btn.disabled = true;
      btn.classList.add("spinning");
      if (lblEl) lblEl.textContent = "刷新中...";
      syncNativeModelQuotas(true)
        .then((res) => {
          if (res?.refreshed) {
            const act = pickActiveQuotaGroup(Array.isArray(quotaState.payload?.groups) ? quotaState.payload.groups : []);
            const detail = act
              ? `${act.label} 周 ${typeof act.weeklyPct === "number" ? act.weeklyPct + "%" : "--"}${typeof act.fiveHourPct === "number" ? " / 5h " + act.fiveHourPct + "%" : ""}`
              : "最新额度已同步";
            showMiniNotice(`↻ 已实时刷新额度：${detail}`, false);
          } else {
            showMiniNotice("↻ 已重读最近缓存额度（实时接口暂未响应）", false);
          }
        })
        .finally(() => {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.classList.remove("spinning");
            if (lblEl) lblEl.textContent = "刷新额度";
          }
        });
    });
    pop.querySelector('[data-nb-act="open-hub"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      hideQuotaPopover(true);
      if (window.__ag_open_aura_fn) window.__ag_open_aura_fn();
    });
  }

  function getModelTriggerBtn() {
    return (
      document.querySelector('#antigravity\\.agentSidePanelInputBox [data-testid="model-selector-trigger"]') ||
      document.querySelector('[data-testid="model-selector-trigger"]')
    );
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 20 && r.height > 20;
  }

  function getRawItemLabel(el) {
    if (!el) return "";
    if (typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
      try {
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const parts = [];
        let n;
        while ((n = tw.nextNode())) {
          if (n.parentElement && n.parentElement.closest('[data-nb-injected="1"]')) continue;
          const txt = n.nodeValue || "";
          if (txt.trim()) parts.push(txt.trim());
        }
        if (parts.length > 0) return parts.join(" ").replace(/\s+/g, " ").trim();
      } catch {}
    }
    return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function matchQuotaGroupForLabel(label, groups) {
    if (!Array.isArray(groups) || groups.length === 0) return null;
    const s = String(label || "").trim();
    if (!s || /\bargon\b/i.test(s)) return null;
    const valid = groups.filter((g) => g && !/\bargon\b/i.test(g.weeklyBucketId || g.key || g.label || ""));
    if (valid.length === 0) return null;
    const findGeminiCore = () =>
      valid.find(
        (g) => /gemini/i.test(g.weeklyBucketId || g.key || g.label || "")
      ) || valid[0];
    if (/claude|gpt|sonnet|opus|haiku|\bo1\b|\bo3\b|\bo4\b|3p/i.test(s)) {
      return (
        valid.find((g) => /3p|claude|gpt/i.test(g.weeklyBucketId || g.key || g.label || "")) ||
        null
      );
    }
    if (/gemini|编排器|orchestrator|neon|carbon|hydrogen|flash/i.test(s)) {
      return findGeminiCore();
    }
    return null;
  }

  function findOpenModelMenus() {
    const raw = Array.from(
      document.querySelectorAll(
        '[role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper]'
      )
    );
    const excludeSel =
      '[data-mention-menu], [data-slash-menu], #antigravity\\.agentSidePanelInputBox, [data-testid*="mention"], [data-testid*="slash"], [data-testid*="autocomplete"]';
    const visible = raw.filter(
      (el) => el && isElementVisible(el) && !el.matches(excludeSel) && !el.closest(excludeSel)
    );
    const matched = visible.filter((menu) => {
      const rect = menu.getBoundingClientRect();
      if (rect.width > 480 || rect.width < 140 || rect.height < 60) return false;
      if (menu.querySelector("input, textarea")) return false;
      const fullTxt = menu.textContent || "";
      if (/Browse rules|Search conversations|扩展插件|项目规则|Context provider/i.test(fullTxt)) return false;
      const items = Array.from(
        menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button')
      ).filter((row) => !row.closest('[data-nb-injected="1"]'));
      if (items.length === 0) return false;
      let modelHits = 0;
      let hasUsageItem = false;
      for (const row of items) {
        const lbl = getRawItemLabel(row);
        if (/^(?:查看用量|查看使用情况|使用情况|查看配额|用量|view usage)$/i.test(lbl)) hasUsageItem = true;
        else if (/^(?:编排器\s*)?(?:Gemini\s+\d|Claude\s+(?:Opus|Sonnet|Haiku)|GPT-?OSS|Orchestrator\b)/i.test(lbl)) modelHits++;
      }
      return (hasUsageItem && modelHits >= 1) || (modelHits >= 3 && rect.width <= 460 && !menu.querySelector("input"));
    });
    // 先筛选模型菜单，再在已命中的模型菜单集合内去重，避免悬停展开子菜单时误丢弃父级模型菜单
    return matched.filter(
      (el) => !matched.some((other) => other !== el && el.contains(other))
    );
  }

  function isModelMenuOpen() {
    const btn = getModelTriggerBtn();
    if (btn && (btn.getAttribute("aria-expanded") === "true" || btn.getAttribute("data-state") === "open")) {
      return true;
    }
    return findOpenModelMenus().length > 0;
  }

  function showQuotaPopover(anchorEl, isRunningLocked, pinned = false) {
    if (!anchorEl) return;
    if (!isRunningLocked && isModelMenuOpen()) {
      hideQuotaPopover(true);
      return;
    }
    clearTimeout(popoverHideTimer);
    lastPopoverAnchor = anchorEl;
    lastPopoverLocked = Boolean(isRunningLocked);
    if (pinned) popoverPinned = true;

    let pop = document.getElementById("nb-live-quota-popover");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "nb-live-quota-popover";
      pop.setAttribute("data-ag-no-i18n", "1");
      pop.addEventListener("mouseenter", () => clearTimeout(popoverHideTimer));
      pop.addEventListener("mouseleave", () => {
        if (!popoverPinned) scheduleHideQuotaPopover();
      });
      document.body.appendChild(pop);
    } else if (pop.getAttribute("data-ag-no-i18n") !== "1") {
      pop.setAttribute("data-ag-no-i18n", "1");
    }
    renderQuotaPopoverContent(pop, lastPopoverLocked);
    pop.classList.add("show");
    positionQuotaPopover(pop, anchorEl);
    if (!quotaState.payload && !quotaState.inFlight) {
      syncNativeModelQuotas(true);
    }
  }

  function hideQuotaPopover(force = false) {
    if (popoverPinned && !force) return;
    popoverPinned = false;
    const pop = document.getElementById("nb-live-quota-popover");
    if (pop) pop.classList.remove("show");
  }

  function scheduleHideQuotaPopover() {
    if (popoverPinned) return;
    clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(() => hideQuotaPopover(false), 220);
  }

  function enhanceOpenModelMenu() {
    // 清理菜单内所有额度头/行内额度徽章，仅保留主题底色与流光装饰
    document.querySelectorAll(".nb-menu-qheader, .nb-menu-qbadge").forEach((el) => el.remove());

    const menus = findOpenModelMenus();
    const validSet = new Set(menus);
    const staleTagged = document.querySelectorAll('[data-nb-menu-surface="model"]');
    for (let i = 0; i < staleTagged.length; i++) {
      if (!validSet.has(staleTagged[i])) {
        staleTagged[i].removeAttribute("data-nb-menu-surface");
      }
    }
    if (menus.length === 0) {
      decorateUsageSubmenus();
      return;
    }

    if (isQuotaPopoverOpen()) hideQuotaPopover(true);
    for (const menu of menus) {
      if (menu.getAttribute?.("data-state") === "closed") continue;
      menu.setAttribute("data-nb-menu-surface", "model");
      if (getComputedStyle(menu).position === "static") {
        menu.setAttribute("data-nb-pos-rel", "1");
      }
    }
    const allMenus = document.querySelectorAll('[role="menu"], [data-radix-menu-content], [data-mention-menu]');
    for (let i = 0; i < allMenus.length; i++) {
      const m = allMenus[i];
      if (!m || m.getAttribute?.("data-state") === "closed" || !isElementVisible(m)) continue;
      if (getComputedStyle(m).position === "static") {
        m.setAttribute("data-nb-pos-rel", "1");
      }
    }
    decorateUsageSubmenus();
  }

  function ensureModelMenuObserver() {
    if (window.__nb_model_menu_obs_v2) {
      try { window.__nb_model_menu_obs_v2.disconnect(); } catch {}
      window.__nb_model_menu_obs_v2 = null;
    }
    ensureSidebarObserver?.();
  }

  function syncModelTriggerQuotaLevel() {
    const btn = getModelTriggerBtn();
    if (!btn) return;
    const groups = Array.isArray(quotaState.payload?.groups) ? quotaState.payload.groups : [];
    const active = pickActiveQuotaGroup(groups);
    let lvl = "ok";
    if (active) {
      const wPct =
        typeof active.weeklyPct === "number"
          ? Math.round(active.weeklyPct)
          : typeof active.pct === "number"
          ? Math.round(active.pct)
          : null;
      const hPct = typeof active.fiveHourPct === "number" ? Math.round(active.fiveHourPct) : null;
      const nums = [wPct, hPct].filter((v) => typeof v === "number");
      lvl = quotaLevelClass(nums.length ? Math.min(...nums) : null).replace("nb-q-", "");
    }
    if (btn.getAttribute("data-nb-quota-level") !== lvl) {
      btn.setAttribute("data-nb-quota-level", lvl);
    }
  }

  function renderLiveQuotaPill() {
    const legacyPill = document.getElementById("nb-live-quota-pill");
    if (legacyPill) legacyPill.remove();

    syncModelTriggerQuotaLevel();

    if (isQuotaPopoverOpen() && lastPopoverAnchor) {
      const pop = document.getElementById("nb-live-quota-popover");
      if (pop) {
        renderQuotaPopoverContent(pop, lastPopoverLocked);
        positionQuotaPopover(pop, lastPopoverAnchor);
      }
    }
    enhanceOpenModelMenu();
  }

  function ensureLiveQuotaPill() {
    const legacyPill = document.getElementById("nb-live-quota-pill");
    if (legacyPill) legacyPill.remove();

    syncModelTriggerQuotaLevel();

    const btn = getModelTriggerBtn();
    if (btn && !btn.__nb_model_quota_bound_v2) {
      btn.__nb_model_quota_bound_v2 = true;
      let hoverOpenTimer = null;

      btn.addEventListener("mouseenter", () => {
        clearTimeout(hoverOpenTimer);
        if (getDisabledModelTrigger() || isModelMenuOpen()) return;
        hoverOpenTimer = setTimeout(() => {
          if (!getDisabledModelTrigger() && !isModelMenuOpen() && btn.matches(":hover")) {
            window.__NB_QUOTA_UI__?.showQuotaPopover(btn, false, false);
          }
        }, 180);
      });

      const hideOnInteract = () => {
        clearTimeout(hoverOpenTimer);
        if (!getDisabledModelTrigger()) {
          window.__NB_QUOTA_UI__?.hideQuotaPopover(true);
        }
      };
      btn.addEventListener("pointerdown", hideOnInteract);
      btn.addEventListener("click", hideOnInteract);

      btn.addEventListener("mouseleave", () => {
        clearTimeout(hoverOpenTimer);
        const pop = document.getElementById("nb-live-quota-popover");
        if (!(pop && pop.matches(":hover"))) {
          window.__NB_QUOTA_UI__?.scheduleHideQuotaPopover();
        }
      });
    }

    ensureModelMenuObserver();
    if (
      document.querySelector(
        '[role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-nb-menu-surface]'
      )
    ) {
      enhanceOpenModelMenu();
    }
  }

  function getDisabledModelTrigger() {
    const btn =
      document.querySelector('#antigravity\\.agentSidePanelInputBox [data-testid="model-selector-trigger"]') ||
      document.querySelector('[data-testid="model-selector-trigger"]');
    if (!btn) return null;
    const isDisabled =
      Boolean(btn.disabled) ||
      btn.getAttribute("aria-disabled") === "true" ||
      Boolean(btn.closest('[aria-disabled="true"]'));
    return isDisabled ? btn : null;
  }

  function isPointInRect(x, y, rect, pad = 2) {
    return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
  }

  let wasAgentRunning = false;
  let lastMetricsSignature = "";
  let turnSyncTimer = null;

  function checkTurnCompletionAndRefresh() {
    const stopBtn =
      document.querySelector('button[data-testid="stop-button"], button[data-testid="input-cancel-button"]') ||
      document.querySelector('#antigravity\\.agentSidePanelInputBox button[aria-label*="Stop" i], #antigravity\\.agentSidePanelInputBox button[aria-label*="Cancel" i], #antigravity\\.agentSidePanelInputBox button[aria-label*="停止"], #antigravity\\.agentSidePanelInputBox button[aria-label*="取消"]');
    const isRunning = Boolean(stopBtn) || Boolean(getDisabledModelTrigger());
    const rootEl = document.documentElement;
    if (rootEl) {
      if (isRunning) {
        if (rootEl.getAttribute("data-nb-agent-running") !== "1") {
          rootEl.setAttribute("data-nb-agent-running", "1");
        }
        if (!document.hidden && (typeof document.hasFocus !== "function" || document.hasFocus())) {
          rootEl.removeAttribute("data-nb-fx-idle");
        }
      } else if (rootEl.hasAttribute("data-nb-agent-running")) {
        rootEl.removeAttribute("data-nb-agent-running");
      }
    }
    const metricsEl = document.getElementById("ag-live-metrics-text");
    const sig = metricsEl ? (metricsEl.textContent || "").trim() : "";

    const finishedTurn = (wasAgentRunning && !isRunning) || (sig && lastMetricsSignature && sig !== lastMetricsSignature && !isRunning);
    const startedTurn = !wasAgentRunning && isRunning;
    wasAgentRunning = isRunning;
    if (startedTurn) window.__ag_fx_governor_sync?.();
    if (startedTurn || finishedTurn) {
      try { syncSidebarRunningRows(); } catch {}
    }
    if (sig) lastMetricsSignature = sig;

    if (finishedTurn) {
      const needFastSwitchCheck = Boolean(
        quotaState.autoSwitch?.deferredBusy || quotaState.autoSwitch?.pendingConfirm
      );
      clearTimeout(turnSyncTimer);
      turnSyncTimer = setTimeout(() => {
        syncNativeModelQuotas(true);
        window.__NB_QUOTA_UI__?.refreshCacheHitStat?.(true);
      }, needFastSwitchCheck ? 380 : 800);
    }
  }

  async function syncLsAuth() {
    const csrf = window.__APP_CONFIG__ && window.__APP_CONFIG__.csrfToken;
    if (!csrf) return false;
    const postRpc = async (url, ms) => {
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, ms) : null;
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Codeium-Csrf-Token": csrf
          },
          body: "{}",
          signal: ac ? ac.signal : undefined
        });
        return Boolean(r && r.ok);
      } catch {
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    try {
      const hasOk = await postRpc("/exa.language_server_pb.LanguageServerService/HasAuthToken", 2500);
      const statusOk = await postRpc("/exa.language_server_pb.LanguageServerService/GetAuthStatus", 6000);
      return Boolean(hasOk || statusOk);
    } catch {
      return false;
    }
  }

  window.__NB_QUOTA_UI__ = {
    ensureLiveQuotaPill,
    renderLiveQuotaPill,
    checkTurnCompletionAndRefresh,
    getDisabledModelTrigger,
    isPointInRect,
    showQuotaPopover,
    hideQuotaPopover,
    scheduleHideQuotaPopover,
    enhanceOpenModelMenu,
    ensureModelMenuObserver,
    matchQuotaGroupForLabel,
    decorateUsageSubmenus,
    isQuotaPopoverOpen: () => isQuotaPopoverOpen(),
    syncLsAuth,
    probeLsQuota: () => fetchRawLsQuotaPayload(3000),
    syncQuota: (force) => syncNativeModelQuotas(force)
  };

  if (!window.__nb_quota_ui_hooks_v1) {
    window.__nb_quota_ui_hooks_v1 = true;
    let hoveringDisabledTrigger = false;
    let lastQuotaMoveTs = 0;

    document.addEventListener(
      "pointermove",
      (e) => {
        if (!wasAgentRunning && !hoveringDisabledTrigger) return;
        const now = Date.now();
        if (now - lastQuotaMoveTs < 120) return;
        lastQuotaMoveTs = now;
        const ui = window.__NB_QUOTA_UI__;
        if (!ui) return;
        const disabledBtn = ui.getDisabledModelTrigger();
        if (disabledBtn) {
          const r = disabledBtn.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && ui.isPointInRect(e.clientX, e.clientY, r, 3)) {
            if (!hoveringDisabledTrigger || !ui.isQuotaPopoverOpen()) {
              hoveringDisabledTrigger = true;
              ui.showQuotaPopover(disabledBtn, true, false);
            }
            return;
          }
        }
        if (hoveringDisabledTrigger) {
          hoveringDisabledTrigger = false;
          const pop = document.getElementById("nb-live-quota-popover");
          const pill = document.getElementById("nb-live-quota-pill");
          const overPop = pop && pop.matches(":hover");
          const overPill = pill && pill.matches(":hover");
          if (!overPop && !overPill) ui.scheduleHideQuotaPopover();
        }
      },
      { passive: true }
    );

    document.addEventListener(
      "click",
      (e) => {
        const ui = window.__NB_QUOTA_UI__;
        if (!ui) return;
        const pop = document.getElementById("nb-live-quota-popover");
        const pill = document.getElementById("nb-live-quota-pill");
        if (pop && pop.contains(e.target)) return;
        if (pill && pill.contains(e.target)) return;

        const disabledBtn = ui.getDisabledModelTrigger();
        if (disabledBtn) {
          const r = disabledBtn.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && ui.isPointInRect(e.clientX, e.clientY, r, 3)) {
            e.preventDefault();
            e.stopPropagation();
            ui.showQuotaPopover(disabledBtn, true, true);
            ui.syncQuota(true);
            return;
          }
        }
        if (ui.isQuotaPopoverOpen()) ui.hideQuotaPopover(true);
      },
      true
    );

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && window.__NB_QUOTA_UI__?.isQuotaPopoverOpen()) {
        window.__NB_QUOTA_UI__.hideQuotaPopover(true);
      }
    });
  }

  function persistLocalQuotaCache(payload, updatedAt) {
    try {
      if (payload && Array.isArray(payload.groups) && payload.groups.length > 0) {
        localStorage.setItem(
          QUOTA_LOCAL_CACHE_KEY,
          JSON.stringify({
            email: payload.email || "",
            planName: payload.planName || "",
            groups: payload.groups,
            updatedAt: Number(updatedAt || Date.now())
          })
        );
      }
    } catch {}
  }

  async function fetchRawLsQuotaPayload(timeoutMs = 2500) {
    const csrf = window.__APP_CONFIG__ && window.__APP_CONFIG__.csrfToken;
    if (!csrf) return null;
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, Math.max(800, Number(timeoutMs) || 2500)) : null;
    try {
      const reqOpts = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Codeium-Csrf-Token": csrf
        },
        body: JSON.stringify({}),
        signal: ac ? ac.signal : undefined
      };
      const [statusRes, summaryRes] = await Promise.allSettled([
        fetch("/exa.language_server_pb.LanguageServerService/GetUserStatus", reqOpts).then((r) => (r.ok ? r.json() : null)),
        fetch("/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary", reqOpts).then((r) => (r.ok ? r.json() : null))
      ]);

      const us = (statusRes.status === "fulfilled" && statusRes.value && statusRes.value.userStatus) || {};
      const summaryGroups =
        (summaryRes.status === "fulfilled" && summaryRes.value && summaryRes.value.response && summaryRes.value.response.groups) || [];

      let groups = [];
      if (Array.isArray(summaryGroups) && summaryGroups.length > 0) {
        const readBucketPct = (bk) => {
          if (!bk || typeof bk !== "object") return null;
          if (typeof bk.remainingFraction === "number") return Math.round(bk.remainingFraction * 100);
          if (bk.disabled === true || (bk.resetTime && bk.remainingFraction === undefined)) return 0;
          return null;
        };
        groups = summaryGroups
          .filter((g) => {
            const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
            if (/\bargon\b/i.test(String(g?.displayName || g?.groupId || ""))) return false;
            return !buckets.some((bk) => /\bargon\b/i.test(String(bk?.bucketId || "")));
          })
          .map((g) => {
          const buckets = Array.isArray(g.buckets) ? g.buckets : [];
          const weekly = buckets.find((bk) => bk.window === "weekly" || /weekly/i.test(bk.bucketId || ""));
          const fiveH = buckets.find((bk) => bk.window === "5h" || /5h/i.test(bk.bucketId || ""));
          const weeklyPct = readBucketPct(weekly);
          const fiveHourPct = readBucketPct(fiveH);
          let cnLabel = g.displayName || "模型池";
          if (/Gemini Models/i.test(cnLabel)) cnLabel = "Gemini 核心池";
          else if (/Claude and GPT/i.test(cnLabel)) cnLabel = "Claude / GPT";
          return {
            key: (weekly && weekly.bucketId) || (fiveH && fiveH.bucketId) || cnLabel,
            label: cnLabel,
            description: g.description || "",
            weeklyBucketId: (weekly && weekly.bucketId) || "",
            weeklyPct,
            weeklyResetTime: (weekly && weekly.resetTime) || "",
            fiveHourPct,
            fiveHourResetTime: (fiveH && fiveH.resetTime) || "",
            pct: weeklyPct !== null ? weeklyPct : fiveHourPct,
            resetTime: (weekly && weekly.resetTime) || (fiveH && fiveH.resetTime) || ""
          };
        });
      } else {
        // 回退至 GetUserStatus 的单模型额度聚合
        const configs = (us.cascadeModelConfigData && us.cascadeModelConfigData.clientModelConfigs) || [];
        const bucketMap = new Map();
        for (const c of configs) {
          const label = String(c.label || "");
          if (/\bargon\b/i.test(label)) continue;
          const rem = c.quotaInfo && typeof c.quotaInfo.remainingFraction === "number" ? c.quotaInfo.remainingFraction : null;
          const resetTime = (c.quotaInfo && c.quotaInfo.resetTime) || "";
          if (rem === null) continue;
          let groupKey = "gemini-weekly";
          let groupLabel = "Gemini 核心池";
          if (/Claude|GPT/i.test(label)) {
            groupKey = "3p-weekly";
            groupLabel = "Claude / GPT";
          }
          const pct = Math.round(rem * 100);
          const prev = bucketMap.get(groupKey);
          if (!prev) {
            bucketMap.set(groupKey, {
              key: groupKey,
              weeklyBucketId: groupKey,
              label: groupLabel,
              weeklyPct: pct,
              weeklyResetTime: "",
              fiveHourPct: pct,
              fiveHourResetTime: resetTime,
              pct,
              resetTime,
              source: "fallback"
            });
          } else if (pct < prev.pct) {
            prev.pct = pct;
            prev.weeklyPct = pct;
            prev.fiveHourPct = pct;
            if (resetTime) {
              prev.resetTime = resetTime;
              prev.fiveHourResetTime = resetTime;
            }
          }
        }
        groups = Array.from(bucketMap.values());
      }

      if (groups.length > 0) {
        return {
          email: us.email || "",
          planName: (us.planStatus && us.planStatus.planInfo && us.planStatus.planInfo.planName) || (us.userTier && us.userTier.name) || "",
          groups
        };
      }
      return null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function syncNativeModelQuotas(force = false) {
    const b = window.__AG_SUITE_BRIDGE__;
    if (!b) return { ok: false, refreshed: false, updatedAt: quotaState.updatedAt || 0 };
    if (quotaState.inFlightPromise) {
      if (!force) return await quotaState.inFlightPromise;
      try { await quotaState.inFlightPromise; } catch {}
    }
    const now = Date.now();
    if (!force && now - quotaState.lastSyncAttemptAt < 7000) {
      return { ok: Boolean(quotaState.payload), refreshed: false, updatedAt: quotaState.updatedAt || 0 };
    }
    quotaState.inFlight = true;
    quotaState.lastSyncAttemptAt = now;
    const run = (async () => {
      let liveOk = false;
      try {
        let payload = await fetchRawLsQuotaPayload(2500);
        let autoSwitchNotice = null;

      const agentBusy = Boolean(
        document.querySelector('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]') ||
        getDisabledModelTrigger()
      );
      const busyParam = agentBusy ? "1" : "0";

      if (payload && Array.isArray(payload.groups) && payload.groups.length > 0) {
        liveOk = true;
        quotaState.payload = payload;
        quotaState.updatedAt = Date.now();
        recordQuotaBaseline(payload);
        persistLocalQuotaCache(payload, quotaState.updatedAt);

        const postRes = await bridgeFetch("/api/suite-quota", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, agentBusy })
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        if (postRes && postRes.autoSwitch) {
          autoSwitchNotice = postRes.autoSwitch;
        }
        const asRes = await bridgeFetch(`/api/suite-auto-switch?busy=${busyParam}`, {
          method: "GET"
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        if (asRes && asRes.ok) {
          quotaState.autoSwitch = asRes;
        }
      } else {
        // 宿主缺少 csrfToken 或 LS RPC 超时/为空时，直接走 Sidecar Bridge 秒级缓存/直连回退
        const [getRes, asRes] = await Promise.allSettled([
          bridgeFetch(`/api/suite-quota${force ? "?refresh=1" : ""}`, {
            method: "GET"
          }).then((r) => (r.ok ? r.json() : null)),
          bridgeFetch(`/api/suite-auto-switch?busy=${busyParam}`, {
            method: "GET"
          }).then((r) => (r.ok ? r.json() : null))
        ]);
        if (asRes.status === "fulfilled" && asRes.value && asRes.value.ok) {
          quotaState.autoSwitch = asRes.value;
        }
        if (getRes.status === "fulfilled" && getRes.value && getRes.value.ok) {
          const d = getRes.value.data;
          if (getRes.value.refreshed) liveOk = true;
          if (d && Array.isArray(d.groups) && d.groups.length > 0) {
            const bridgePayload = {
              email: d.email || "",
              planName: d.planName || "",
              groups: d.groups
            };
            quotaState.payload = bridgePayload;
            quotaState.updatedAt = Number(d.updatedAt || Date.now());
            recordQuotaBaseline(bridgePayload);
            persistLocalQuotaCache(bridgePayload, quotaState.updatedAt);
          }
          if (getRes.value.autoSwitch) {
            autoSwitchNotice = getRes.value.autoSwitch;
          }
        }
      }

      if (autoSwitchNotice && autoSwitchNotice.triggered) {
        quotaState.lastDeferredNoticeAt = 0;
        quotaState.lastBounceWarnAt = 0;
        quotaState.lastBounceWarnKey = "";
        const reasonText = String(autoSwitchNotice.reason || "").trim();
        const toText = String(autoSwitchNotice.toEmail || "").trim();
        const noticeKey = `${autoSwitchNotice.at || ""}|${autoSwitchNotice.bounceRecovered ? "bounce" : "auto"}|${autoSwitchNotice.fromEmail || ""}|${toText}|${reasonText}`;
        if (quotaState.lastAutoSwitchNoticeKey !== noticeKey) {
          quotaState.lastAutoSwitchNoticeKey = noticeKey;
          const alreadyDescribesSwitch = Boolean(
            autoSwitchNotice.bounceRecovered ||
            (toText && reasonText.includes(toText))
          );
          const msg = alreadyDescribesSwitch
            ? `⚡ ${reasonText || `已自动切换账号至 ${toText}`}`
            : `⚡ ${reasonText ? `${reasonText}，` : ""}已自动切换账号至 ${toText}`;
          showMiniNotice(msg, false);
          if (Number(autoSwitchNotice.autoResumePlannedCount || 0) > 0 || quotaState.autoSwitch?.config?.autoResumeStopped !== false) {
            setTimeout(() => {
              if (!isSuiteActive()) return;
              syncNativeModelQuotas(true)
                .catch(() => {})
                .finally(() => {
                  window.__NB_QUOTA_UI__?.checkAndRunAutoResume?.(true);
                });
            }, 2600);
          }
        }
      } else if (
        autoSwitchNotice &&
        autoSwitchNotice.reason === "deferred_agent_busy" &&
        Date.now() - (quotaState.lastDeferredNoticeAt || 0) > 60000
      ) {
        quotaState.lastDeferredNoticeAt = Date.now();
        showMiniNotice("⏳ 额度已触达切号阈值，将在当前任务完成后自动切号", false);
      } else if (quotaState.autoSwitch?.switchBounceWarning?.message) {
        const bw = quotaState.autoSwitch.switchBounceWarning;
        const bwAt = Number(bw.at) || 0;
        const bwKey = `${bwAt}|${bw.fromEmail || ""}|${bw.toEmail || ""}|${bw.message}`;
        const bwFresh = !bwAt || Date.now() - bwAt <= 10 * 60 * 1000;
        let seenKey = quotaState.lastBounceWarnKey || "";
        if (!seenKey) {
          try { seenKey = sessionStorage.getItem("ag_suite_last_bounce_warn_key") || ""; } catch {}
        }
        if (bwFresh && seenKey !== bwKey) {
          quotaState.lastBounceWarnKey = bwKey;
          quotaState.lastBounceWarnAt = Date.now();
          try { sessionStorage.setItem("ag_suite_last_bounce_warn_key", bwKey); } catch {}
          showMiniNotice(`⚠️ ${bw.message}`, true);
        }
      }
      ensureLiveQuotaPill();
      renderLiveQuotaPill();
      if (isQuotaPopoverOpen()) {
        const pop = document.getElementById("nb-live-quota-popover");
        if (pop) renderQuotaPopoverContent(pop, lastPopoverLocked);
      }
      window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
    } catch {} finally {
      quotaState.inFlight = false;
      quotaState.inFlightPromise = null;
    }
    return { ok: Boolean(quotaState.payload), refreshed: liveOk, updatedAt: quotaState.updatedAt || 0 };
  })();
  quotaState.inFlightPromise = run;
  return await run;
  }

  // 3. GitHub 扩展套件新版本非侵入式提醒气泡
  function fmtUpdateBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${Math.round(b)} B`;
  }

  function fmtUpdateEta(sec) {
    const s = Number(sec);
    if (!Number.isFinite(s) || s <= 0) return "";
    if (s < 60) return `约 ${Math.round(s)}s`;
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return `约 ${m}m${String(rem).padStart(2, "0")}s`;
  }

  function clearTopUpdateBadge() {
    const updBtn = document.getElementById("ag-suite-update-btn");
    if (updBtn) {
      updBtn.classList.remove("has-update");
      const lbl = updBtn.querySelector(".ag-upd-label");
      if (lbl) lbl.textContent = "更新";
    }
  }

  function renderUpdateToast(info) {
    if (!info || (!info.hasUpdate && !(info.updateProgress && info.updateProgress.active))) {
      const existing = document.getElementById("ag-suite-update-toast");
      if (existing && existing.dataset.updating !== "1") existing.remove();
      clearTopUpdateBadge();
      return;
    }
    if (!info.shouldNotify && !(info.updateProgress && info.updateProgress.active)) return;
    const prevCard = document.getElementById("ag-suite-update-toast");
    if (prevCard) {
      if (prevCard.dataset.updating === "1") return;
      prevCard.remove();
    }
    const card = document.createElement("div");
    card.id = "ag-suite-update-toast";
    card.setAttribute("data-ag-no-i18n", "1");
    const items = (info.highlights || []).slice(0, 3).map((x) => `<li>${escHtml(x)}</li>`).join("");
    const safeLatest = escHtml(info.latestVersion || info.updateProgress?.targetVersion || "");
    const safeCurrent = escHtml(info.currentVersion || "");
    card.innerHTML = `
      <div class="ag-ut-head">
        <div class="ag-ut-title">✨ 主题与扩展套件有新版本 <span>v${safeLatest}</span></div>
        <button class="ag-ut-close" type="button" aria-label="关闭">×</button>
      </div>
      <div class="ag-ut-sub">当前版本 v${safeCurrent} → 最新版本 v${safeLatest}</div>
      ${items ? `<ul class="ag-ut-list">${items}</ul>` : ""}
      <div class="ag-ut-progress" data-state="idle" style="display:none">
        <div class="ag-ut-prog-head">
          <span class="ag-ut-prog-stage">准备更新...</span>
          <span class="ag-ut-prog-pct">0%</span>
        </div>
        <div class="ag-ut-prog-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="ag-ut-prog-fill" style="width:0%"></div>
        </div>
        <div class="ag-ut-prog-meta">
          <span class="ag-ut-prog-bytes"></span>
          <span class="ag-ut-prog-speed"></span>
        </div>
      </div>
      <div class="ag-ut-status" role="status" aria-live="polite" style="display:none"></div>
      <div class="ag-ut-actions">
        <button class="ag-ut-btn primary" type="button" data-act="update">立即一键更新</button>
        <button class="ag-ut-btn ghost" type="button" data-act="dismiss">忽略此版本</button>
      </div>
      <div class="ag-ut-hint">如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新。</div>
    `;
    document.body.appendChild(card);

    const statusEl = card.querySelector(".ag-ut-status");
    const progEl = card.querySelector(".ag-ut-progress");
    const progStageEl = card.querySelector(".ag-ut-prog-stage");
    const progPctEl = card.querySelector(".ag-ut-prog-pct");
    const progTrackEl = card.querySelector(".ag-ut-prog-track");
    const progFillEl = card.querySelector(".ag-ut-prog-fill");
    const progBytesEl = card.querySelector(".ag-ut-prog-bytes");
    const progSpeedEl = card.querySelector(".ag-ut-prog-speed");
    const updateBtn = card.querySelector('[data-act="update"]');
    const dismissBtn = card.querySelector('[data-act="dismiss"]');
    let pollingCancelled = false;
    let pollActive = false;

    const stageLabels = {
      connecting: "正在连接 GitHub...",
      downloading: "正在下载更新...",
      extracting: "正在解压更新包...",
      staging: "正在热注入样式...",
      syncing: "正在同步 3 个扩展...",
      done: "更新已完成",
      error: "更新未完成"
    };

    const stopPolling = () => {
      pollingCancelled = true;
      pollActive = false;
    };

    const setStatus = (text, state = "") => {
      if (!statusEl) return;
      statusEl.textContent = text || "";
      statusEl.dataset.state = state;
      statusEl.style.display = text ? "flex" : "none";
    };

    const applyToastProgress = (p) => {
      if (!progEl || !p) return;
      const stage = p.stage || "connecting";
      const pct = Math.max(0, Math.min(100, Math.round(Number(p.percent) || 0)));
      const indet = Boolean(p.indeterminate) && stage !== "done" && stage !== "error";
      progEl.style.display = "block";
      progEl.dataset.state = stage;
      if (progStageEl) progStageEl.textContent = p.phaseLabel || stageLabels[stage] || "正在同步更新...";
      if (progPctEl) progPctEl.textContent = indet ? "..." : `${pct}%`;
      if (progTrackEl) progTrackEl.setAttribute("aria-valuenow", String(pct));
      if (progFillEl) {
        progFillEl.dataset.indeterminate = indet ? "1" : "0";
        progFillEl.style.width = indet ? "38%" : `${pct}%`;
      }
      if (progBytesEl) {
        if (stage === "syncing" && Number(p.totalFiles) > 0) {
          progBytesEl.textContent = `${p.copiedFiles || 0} / ${p.totalFiles} 文件`;
        } else if (Number(p.downloadedBytes) > 0 && Number(p.totalBytes) > 0) {
          progBytesEl.textContent = `${fmtUpdateBytes(p.downloadedBytes)} / ${p.isEstimated ? "约 " : ""}${fmtUpdateBytes(p.totalBytes)}`;
        } else if (Number(p.downloadedBytes) > 0) {
          progBytesEl.textContent = `已下载 ${fmtUpdateBytes(p.downloadedBytes)}`;
        } else {
          progBytesEl.textContent = p.detail || "";
        }
      }
      if (progSpeedEl) {
        const parts = [];
        if (Number(p.speedBps) > 0) parts.push(`${fmtUpdateBytes(p.speedBps)}/s`);
        const eta = fmtUpdateEta(p.etaSeconds);
        if (eta && stage !== "done" && stage !== "error") parts.push(`剩余 ${eta}`);
        else if (Number(p.elapsedMs) >= 1000 && stage !== "done") parts.push(`已用时 ${Math.floor(Number(p.elapsedMs) / 1000)}s`);
        progSpeedEl.textContent = parts.join(" · ");
      }
      const topUpdBtn = document.getElementById("ag-suite-update-btn");
      if (topUpdBtn && p.active) {
        const topLbl = topUpdBtn.querySelector(".ag-upd-label");
        if (topLbl) topLbl.textContent = indet ? "更新中..." : `更新 ${pct}%`;
      }
    };

    const completeUpdateSuccess = (ver) => {
      stopPolling();
      delete card.dataset.updating;
      clearTopUpdateBadge();
      applyToastProgress({
        active: false,
        stage: "done",
        percent: 100,
        indeterminate: false,
        phaseLabel: "更新已完成",
        detail: `v${ver || info.latestVersion}`
      });
      card.remove();
      showMiniNotice(`已同步更新至 v${ver || info.latestVersion}，样式已热生效（插件代码更新重启生效）`, false);
    };

    const failUpdate = (errMsg) => {
      stopPolling();
      delete card.dataset.updating;
      if (progEl) {
        progEl.dataset.state = "error";
        if (progFillEl) progFillEl.dataset.indeterminate = "0";
      }
      if (updateBtn) {
        updateBtn.disabled = false;
        updateBtn.textContent = "重试一键更新";
      }
      if (dismissBtn) dismissBtn.disabled = false;
      const topUpdBtn = document.getElementById("ag-suite-update-btn");
      if (topUpdBtn && info.hasUpdate) {
        const topLbl = topUpdBtn.querySelector(".ag-upd-label");
        if (topLbl) topLbl.textContent = `新版 v${info.latestVersion}`;
      }
      setStatus(`更新未完成：${errMsg}（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`, "error");
      showMiniNotice(`更新失败：${errMsg}；如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新`, true);
    };

    const startPollingProgress = async (fallbackTargetVer) => {
      if (pollActive) return;
      pollActive = true;
      pollingCancelled = false;
      let targetVer = fallbackTargetVer || info.latestVersion || "";
      let failCount = 0;

      while (!pollingCancelled) {
        await new Promise((res) => setTimeout(res, 450));
        if (pollingCancelled) return;
        try {
          const pr = await bridgeFetch("/api/suite-update/progress", { method: "GET" });
          if (!pr.ok) throw new Error(`HTTP ${pr.status}`);
          const p = await pr.json();
          failCount = 0;
          if (p && p.targetVersion) targetVer = p.targetVersion;
          if (p && (p.active || p.stage === "done" || p.stage === "error")) {
            applyToastProgress(p);
          }
          if (p && p.stage === "done") {
            completeUpdateSuccess(p.version || targetVer);
            return;
          }
          if (p && p.stage === "error") {
            failUpdate(p.error || "同步脚本返回失败");
            return;
          }
          if (p && !p.active && p.stage === "idle") {
            const chk = await bridgeFetch("/api/suite-update", { method: "GET" });
            if (chk.ok) {
              const fresh = await chk.json();
              if (fresh && fresh.syncStatus && fresh.syncStatus.state === "error") {
                failUpdate(fresh.syncStatus.error || "扩展文件原子同步失败");
                return;
              }
              if (
                fresh &&
                fresh.ok &&
                (fresh.syncedPluginVersion === targetVer ||
                  (fresh.syncStatus && fresh.syncStatus.state === "done" && fresh.syncStatus.version === targetVer) ||
                  !fresh.hasUpdate)
              ) {
                completeUpdateSuccess(fresh.currentVersion || targetVer);
                return;
              }
            }
          }
        } catch (err) {
          failCount++;
          if (failCount >= 3) {
            try {
              const chk = await bridgeFetch("/api/suite-update", { method: "GET" });
              if (chk.ok) {
                const fresh = await chk.json();
                if (fresh && fresh.syncStatus && fresh.syncStatus.state === "error") {
                  failUpdate(fresh.syncStatus.error || "扩展文件原子同步失败");
                  return;
                }
                if (
                  fresh &&
                  fresh.ok &&
                  (fresh.syncedPluginVersion === targetVer ||
                    (fresh.syncStatus && fresh.syncStatus.state === "done" && fresh.syncStatus.version === targetVer) ||
                    !fresh.hasUpdate)
                ) {
                  completeUpdateSuccess(fresh.currentVersion || targetVer);
                  return;
                }
              }
            } catch {}
          }
          if (failCount >= 12) {
            failUpdate((err && err.message) || "网络连接中断或 Sidecar 超时，请检查网络或代理状态");
            return;
          }
        }
      }
    };

    card.querySelector(".ag-ut-close")?.addEventListener("click", () => {
      stopPolling();
      card.remove();
    });
    dismissBtn?.addEventListener("click", async () => {
      stopPolling();
      card.remove();
      try {
        await bridgeFetch("/api/suite-update/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "dismiss", version: info.latestVersion })
        });
      } catch {}
    });
    updateBtn?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      card.dataset.updating = "1";
      btn.disabled = true;
      if (dismissBtn) dismissBtn.disabled = true;
      btn.textContent = "正在同步更新...";
      setStatus("", "");
      applyToastProgress({
        active: true,
        stage: "connecting",
        percent: 2,
        indeterminate: true,
        phaseLabel: "正在连接 GitHub...",
        detail: info.latestVersion ? `目标 v${info.latestVersion}` : ""
      });

      try {
        const r = await bridgeFetch("/api/suite-update/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update", async: true })
        });
        const j = await r.json();
        if (j && j.ok) {
          if (j.progress) applyToastProgress(j.progress);
          const targetVer = j.progress?.targetVersion || j.updatedTo || info.latestVersion;
          if (j.accepted || j.updating || j.syncing) {
            await startPollingProgress(targetVer);
            return;
          }
          completeUpdateSuccess(targetVer);
          return;
        }
        failUpdate((j && j.error) || "同步脚本返回失败");
      } catch (err) {
        // Sidecar 热更重建期间可能瞬断，回查进度与落盘状态
        await startPollingProgress(info.latestVersion);
        if (!pollingCancelled && card.dataset.updating === "1") {
          failUpdate((err && err.message) || "网络连接中断或 Sidecar 超时，请检查网络或代理状态");
        }
      }
    });

    if (info.updateProgress && info.updateProgress.active) {
      card.dataset.updating = "1";
      if (updateBtn) {
        updateBtn.disabled = true;
        updateBtn.textContent = "正在同步更新...";
      }
      if (dismissBtn) dismissBtn.disabled = true;
      setStatus("", "");
      applyToastProgress(info.updateProgress);
      startPollingProgress(info.updateProgress.targetVersion || info.latestVersion);
    }
  }
  window.__ag_suite_render_update_toast = renderUpdateToast;

  async function checkUpdatesOnce() {
    try {
      const r = await bridgeFetch("/api/suite-update", { method: "GET" });
      if (r.ok) {
        const info = await r.json();
        const updBtn = document.getElementById("ag-suite-update-btn");
        if (updBtn && info && info.hasUpdate) {
          updBtn.classList.add("has-update");
          const lbl = updBtn.querySelector(".ag-upd-label");
          if (lbl) lbl.textContent = `新版 v${info.latestVersion}`;
        }
        renderUpdateToast(info);
      }
    } catch {}
  }

  // 4. 被动记忆当前会话路由（供「历史目录」定位），严禁在启动时执行自动跳转或重建扩展面板
  function initLastRoutePersistence() {
    if (window.__ag_suite_last_route_v1) return;
    const isStandaloneWin = /^\/(settings-standalone|artifact|terminal-standalone)\b/i.test(location.pathname);
    if (isStandaloneWin) return;
    window.__ag_suite_last_route_v1 = true;

    let trackingReady = true;
    let lastSavedRoute = "";
    let saveTimer = null;

    const getCurrentRoute = () => `${location.pathname || "/"}${location.search || ""}`;
    const getCleanTitle = () => (document.title || "").replace(/\s*-\s*Antigravity\s*$/i, "").trim();

    const postRouteNow = (keepalive) => {
      const b = window.__AG_SUITE_BRIDGE__;
      if (!b || !trackingReady) return;
      const route = getCurrentRoute();
      if (!route || route === lastSavedRoute) return;
      // 如果只是空根路径且没有参数，不覆盖已记忆的具体对话页面
      if (route === "/" && lastSavedRoute && lastSavedRoute.startsWith("/c/")) return;
      try {
        fetch(`${b.origin}/api/suite-last-route`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Suite-Token": b.token },
          body: JSON.stringify({ route, title: getCleanTitle() }),
          keepalive: Boolean(keepalive)
        })
          .then((r) => {
            if (r && r.ok) lastSavedRoute = route;
          })
          .catch(() => {});
      } catch {}
    };

    const scheduleSave = () => {
      if (!trackingReady) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => postRouteNow(false), 350);
    };

    // 拦截 SPA 路由变化 + 退出事件被动保存
    try {
      const origPush = history.pushState;
      const origReplace = history.replaceState;
      history.pushState = function (...args) {
        const ret = origPush.apply(this, args);
        scheduleSave();
        return ret;
      };
      history.replaceState = function (...args) {
        const ret = origReplace.apply(this, args);
        scheduleSave();
        return ret;
      };
    } catch {}
    window.addEventListener("popstate", scheduleSave, { passive: true });
    window.addEventListener("pagehide", () => {
      if (isSuiteActive()) postRouteNow(true);
    }, { passive: true });
    window.addEventListener("beforeunload", () => {
      if (isSuiteActive()) postRouteNow(true);
    }, { passive: true });
    if (window.__ag_suite_route_interval_id) clearInterval(window.__ag_suite_route_interval_id);
    window.__ag_suite_route_interval_id = setInterval(() => {
      if (!isSuiteActive() || document.hidden) return;
      if (trackingReady && getCurrentRoute() !== lastSavedRoute) scheduleSave();
    }, 5000);

    setTimeout(() => postRouteNow(false), 600);
  }

  function getLiveComposerBox() {
    return (
      document.getElementById("antigravity.agentSidePanelInputBox") ||
      document.querySelector(".nb-cockpit-bar")?.closest('[id*="InputBox"]') ||
      document.querySelector('[data-testid="model-selector-trigger"]')?.closest('[id*="InputBox"]') ||
      null
    );
  }

  function ensureComposerResponsiveObserver() {
    const inlineTiers = ["full", "compact", "no-labels", "core", "ctx-only"];
    const st = (window.__NB_COMPOSER_STATE__ = window.__NB_COMPOSER_STATE__ || {
      lastSig: "",
      rafId: 0,
      lastBoxW: 0,
      isMorphing: false,
      morphTimer: 0,
      morphHardCapTimer: 0
    });

    const findRightObstacleLeft = (box, footerEl, triggerEl) => {
      const boxRect = box.getBoundingClientRect();
      const triggerRect = triggerEl ? triggerEl.getBoundingClientRect() : null;
      const baseTop = triggerRect && triggerRect.height > 0 ? triggerRect.top : footerEl ? footerEl.getBoundingClientRect().top : 0;
      const minX = triggerRect && triggerRect.width > 0 ? triggerRect.right - 2 : boxRect.left + 80;
      let minRightLeft = boxRect.right;

      const selectors = [
        '[data-testid="permissions-selector-trigger"]',
        '[data-testid="voice-live-pill"]',
        '[data-testid="voice-start-button"]',
        'button[data-testid="send-button"]',
        '.agy-send-button',
        'button[data-testid="stop-button"]',
        'button[data-testid="input-cancel-button"]'
      ];
      const candidates = new Set();
      const searchRoot = footerEl || box;
      for (const sel of selectors) {
        searchRoot.querySelectorAll(sel).forEach((el) => candidates.add(el));
      }
      if (footerEl) {
        const footerRow = footerEl.closest(".agy-composer-footer") || footerEl.parentElement;
        if (footerRow) {
          for (const sel of selectors) {
            footerRow.querySelectorAll(sel).forEach((el) => candidates.add(el));
          }
          Array.from(footerRow.children).forEach((child) => {
            if (!child.contains(document.getElementById("ag-live-metrics-pill"))) {
              candidates.add(child);
            }
          });
        }
      }

      for (const el of candidates) {
        if (!el || !el.isConnected) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (baseTop > 0 && Math.abs(r.top - baseTop) > 40) continue;
        if (r.left > minX && r.left < minRightLeft) {
          minRightLeft = r.left;
        }
      }
      return minRightLeft;
    };

    const ensureDockedStrip = (box) => {
      let strip = document.getElementById("nb-docked-metrics-strip");
      const card = box.querySelector(".surface-composer-card") || box;
      if (!strip || !strip.isConnected) {
        strip = document.createElement("div");
        strip.id = "nb-docked-metrics-strip";
      }
      const footerAnchor =
        box.querySelector(".agy-composer-footer") ||
        getModelTriggerBtn()?.closest(".agy-composer-footer, .flex.items-center.justify-between");
      if (footerAnchor && footerAnchor.parentElement && footerAnchor.parentElement === card) {
        if (strip.parentElement !== card || strip.nextElementSibling !== footerAnchor) {
          card.insertBefore(strip, footerAnchor);
        }
      } else if (strip.parentElement !== card) {
        card.prepend(strip);
      }
      return strip;
    };

    const solveMetricsTier = (force = false) => {
      if (typeof document !== "undefined" && document.hidden) return;
      const box = getLiveComposerBox();
      const mPill = document.getElementById("ag-live-metrics-pill");
      if (!box || !box.isConnected || !mPill || !mPill.isConnected) return;
      if (box.hasAttribute("data-nb-composer-size")) {
        box.removeAttribute("data-nb-composer-size");
      }

      if (mPill.parentElement && mPill.parentElement.id !== "nb-docked-metrics-strip") {
        mPill.__nbInlineParent = mPill.parentElement;
      }
      const inlineParent = mPill.__nbInlineParent;
      let leftGroup = inlineParent;
      if (leftGroup && getComputedStyle(leftGroup).display === "contents") {
        leftGroup = leftGroup.parentElement;
      }
      const footerRow =
        (leftGroup && leftGroup.closest(".agy-composer-footer")) ||
        box.querySelector(".agy-composer-footer") ||
        (leftGroup ? leftGroup.parentElement : null);

      if (mPill.style.display === "none") {
        delete mPill.dataset.nbDocked;
        const strip = document.getElementById("nb-docked-metrics-strip");
        if (strip) strip.classList.remove("active");
        return;
      }

      const cockpitBar =
        mPill.querySelector(".nb-cockpit-bar") || mPill.querySelector("#ag-live-metrics-text");
      if (!cockpitBar) return;

      const modelBtn = getModelTriggerBtn();
      const triggerW = Math.round(modelBtn?.offsetWidth || 0);
      const boxW = Math.round(box.clientWidth);
      const pillW = Math.round(mPill.clientWidth);
      const metricsLen = (mPill.textContent || "").length;
      const rightObstX = Math.round(findRightObstacleLeft(box, footerRow || leftGroup, modelBtn));
      const sig = `${boxW}|${pillW}|${rightObstX}|${triggerW}|${metricsLen}`;
      if (!force && sig === st.lastSig && box.hasAttribute("data-nb-metrics-tier")) return;
      st.lastSig = sig;

      // 同帧恢复到内联槽位精确测量，避免重绘抖动
      delete mPill.dataset.nbDocked;
      if (inlineParent && inlineParent.isConnected && mPill.parentElement !== inlineParent) {
        inlineParent.appendChild(mPill);
      }
      const existingStrip = document.getElementById("nb-docked-metrics-strip");
      if (existingStrip) {
        existingStrip.classList.remove("active");
        existingStrip.removeAttribute("data-nb-dock-tier");
      }

      const prevSep = (() => {
        const s = mPill.previousElementSibling;
        if (!s) return null;
        if (s.querySelector("button") || (s.textContent || "").trim() !== "") return null;
        return s.offsetWidth <= 6 ? s : null;
      })();
      if (prevSep) prevSep.removeAttribute("data-nb-hide-sep");

      const pillStyle = getComputedStyle(mPill);
      const beforeStyle = getComputedStyle(mPill, "::before");
      const beforeExtra =
        beforeStyle && beforeStyle.content && beforeStyle.content !== "none"
          ? (parseFloat(beforeStyle.width) || 0) +
            (parseFloat(beforeStyle.marginLeft) || 0) +
            (parseFloat(beforeStyle.marginRight) || 0)
          : 0;
      const innerPad =
        (parseFloat(pillStyle.paddingLeft) || 0) +
        (parseFloat(pillStyle.paddingRight) || 0) +
        beforeExtra;

      const boxRect = box.getBoundingClientRect();
      const hardRightEdge = Math.min(boxRect.right - 10, rightObstX - 8);

      let chosen = "docked-top";
      for (const tier of inlineTiers) {
        box.setAttribute("data-nb-metrics-tier", tier);
        const barRect = cockpitBar.getBoundingClientRect();
        const pillRect = mPill.getBoundingClientRect();
        const fitsInner =
          cockpitBar.scrollWidth + innerPad <= Math.ceil(mPill.clientWidth) + 1 &&
          mPill.scrollWidth <= mPill.clientWidth + 1;
        const fitsBarRect = barRect.right <= pillRect.right + 1;
        const fitsRightBoundary = barRect.right <= hardRightEdge && pillRect.right <= hardRightEdge + 2;
        if (fitsInner && fitsBarRect && fitsRightBoundary) {
          chosen = tier;
          break;
        }
      }

      if (chosen === "docked-top") {
        box.setAttribute("data-nb-metrics-tier", "docked-top");
        if (prevSep) prevSep.setAttribute("data-nb-hide-sep", "1");
        const strip = ensureDockedStrip(box);
        mPill.dataset.nbDocked = "1";
        if (mPill.parentElement !== strip) strip.appendChild(mPill);
        strip.classList.add("active");

        const dockedTiers = ["full", "compact", "no-labels", "core", "ctx-only"];
        for (const dTier of dockedTiers) {
          strip.setAttribute("data-nb-dock-tier", dTier);
          if (cockpitBar.scrollWidth <= Math.max(80, strip.clientWidth - 8)) {
            break;
          }
        }
      } else {
        if (box.getAttribute("data-nb-metrics-tier") !== chosen) {
          box.setAttribute("data-nb-metrics-tier", chosen);
        }
        if (prevSep) prevSep.removeAttribute("data-nb-hide-sep");
      }
    };

    const clearPaneMorph = () => {
      clearTimeout(st.morphTimer);
      clearTimeout(st.morphHardCapTimer);
      st.morphTimer = 0;
      st.morphHardCapTimer = 0;
      st.isMorphing = false;
      document
        .querySelectorAll('[data-testid="conversation-view"][data-nb-pane-morphing], [data-nb-pane-morphing="1"]')
        .forEach((el) => el.removeAttribute("data-nb-pane-morphing"));
    };

    const triggerPaneMorph = (settleMs = 150) => {
      const convView =
        document.querySelector('[data-testid="conversation-view"]') ||
        getLiveComposerBox();
      if (!convView || !convView.isConnected) return;
      st.isMorphing = true;
      if (convView.getAttribute("data-nb-pane-morphing") !== "1") {
        convView.setAttribute("data-nb-pane-morphing", "1");
      }
      clearTimeout(st.morphTimer);
      st.morphTimer = setTimeout(() => {
        st.morphTimer = 0;
        requestAnimationFrame(() => {
          solveMetricsTier(true);
          requestAnimationFrame(() => {
            clearPaneMorph();
          });
        });
      }, settleMs);
      if (!st.morphHardCapTimer) {
        st.morphHardCapTimer = setTimeout(() => {
          st.morphHardCapTimer = 0;
          solveMetricsTier(true);
          clearPaneMorph();
        }, 650);
      }
    };

    const scheduleSolve = (force = false) => {
      if (st.rafId) cancelAnimationFrame(st.rafId);
      st.rafId = requestAnimationFrame(() => {
        st.rafId = 0;
        solveMetricsTier(force);
      });
    };

    if (window.__NB_QUOTA_UI__) {
      window.__NB_QUOTA_UI__.syncComposerResponsiveLayout = scheduleSolve;
      window.__NB_QUOTA_UI__.triggerPaneMorph = triggerPaneMorph;
      window.__NB_QUOTA_UI__.enhanceOpenModelMenu = enhanceOpenModelMenu;
      window.__NB_QUOTA_UI__.ensureModelMenuObserver = ensureModelMenuObserver;
      window.__NB_QUOTA_UI__.matchQuotaGroupForLabel = matchQuotaGroupForLabel;
    }

    // 点击展开/收起右侧分栏或关闭分栏标签瞬间提前激活高斯模糊柔和过渡
    if (!window.__nb_aux_morph_click_v1) {
      window.__nb_aux_morph_click_v1 = true;
      document.addEventListener(
        "click",
        (e) => {
          const target = e.target instanceof Element ? e.target : null;
          if (!target) return;
          if (
            target.closest('[data-testid="toggle-aux-sidebar"]') ||
            target.closest('.agy-aux-tab [data-testid*="close" i], .agy-aux-tab button[aria-label*="Close" i], .agy-aux-tab button[aria-label*="关闭"], .agy-aux-tab button:not([data-tab-id])')
          ) {
            window.__NB_QUOTA_UI__?.triggerPaneMorph?.(220);
          }
        },
        true
      );
    }

    // 挂钩遥测渲染：每次实时数字刷新后立即重算尺寸档位、记录吞吐样本并检查是否需要自动执行 /compact
    if (typeof window.__ag_render_metrics === "function" && !window.__ag_render_metrics.__nbWrapped) {
      const origRender = window.__ag_render_metrics;
      const wrapped = function (...args) {
        const ret = origRender.apply(this, args);
        if (!getLiveComposerBox()?.__nb_resize_obs_v3) ensureComposerResponsiveObserver();
        scheduleSolve(false);
        window.__NB_QUOTA_UI__?.recordLiveTpsSample?.();
        window.__NB_QUOTA_UI__?.checkAndTriggerAutoCompact?.();
        return ret;
      };
      wrapped.__nbWrapped = true;
      window.__ag_render_metrics = wrapped;
    }

    const box = getLiveComposerBox();
    const alreadyBound = Boolean(box && box.__nb_resize_obs_v3);
    const metricsPill = document.getElementById("ag-live-metrics-pill");
    if (box && !st.lastBoxW) {
      st.lastBoxW = Math.round(box.clientWidth);
    }
    if (box && !box.__nb_resize_obs_v3 && typeof ResizeObserver === "function") {
      try {
        const ro = new ResizeObserver(() => {
          const liveBox = getLiveComposerBox();
          const curW = liveBox ? Math.round(liveBox.clientWidth) : 0;
          const delta = st.lastBoxW > 0 && curW > 0 ? Math.abs(curW - st.lastBoxW) : 0;
          if (curW > 0) st.lastBoxW = curW;
          if (delta >= 16) {
            triggerPaneMorph(140);
          } else if (!st.isMorphing) {
            scheduleSolve(false);
          }
        });
        ro.observe(box);
        const footerObs = box.querySelector(".agy-composer-footer");
        if (footerObs) ro.observe(footerObs);
        let container = metricsPill ? metricsPill.parentElement : null;
        if (container && container.id === "nb-docked-metrics-strip") {
          container = metricsPill.__nbInlineParent || null;
        }
        if (container && getComputedStyle(container).display === "contents") {
          container = container.parentElement;
        }
        if (container && container !== box) ro.observe(container);
        const modelBtnObs = getModelTriggerBtn();
        if (modelBtnObs && modelBtnObs !== box && modelBtnObs !== container) ro.observe(modelBtnObs);
        box.__nb_resize_obs_v3 = ro;
      } catch {}
    }

    if (!window.__nb_win_resize_composer_v2) {
      window.__nb_win_resize_composer_v2 = true;
      window.addEventListener("resize", () => {
        ensureComposerResponsiveObserver();
        window.__NB_QUOTA_UI__?.syncComposerResponsiveLayout?.(true);
      }, { passive: true });
    }

    const metricsTextEl = document.getElementById("ag-live-metrics-text");
    if (metricsTextEl && !metricsTextEl.__nb_mut_obs_v3 && typeof MutationObserver === "function") {
      try {
        const mo = new MutationObserver(() => scheduleSolve(false));
        mo.observe(metricsTextEl, { childList: true, subtree: true, characterData: true });
        metricsTextEl.__nb_mut_obs_v3 = mo;
      } catch {}
    }

    solveMetricsTier(!alreadyBound);
  }

  // 4.5 监听当前对话实时上下文水位，空闲且超出设定阈值（默认 500k）时自动发送 /compact
  const autoCompactState = (window.__NB_AUTO_COMPACT__ = window.__NB_AUTO_COMPACT__ || {
    cfg: { enabled: false, thresholdK: 500, cooldownMinutes: 5 },
    cfgLoadedAt: 0,
    idleSince: 0,
    inFlight: false,
    lastTriggerByCascade: {},
    lastTriggeredSigByCascade: {}
  });
  autoCompactState.cfgLoadedAt = 0;

  async function refreshAutoCompactConfig(force = false) {
    const now = Date.now();
    if (!force && autoCompactState.cfgLoadedAt && now - autoCompactState.cfgLoadedAt < 15000) {
      return autoCompactState.cfg;
    }
    try {
      const r = await bridgeFetch("/api/suite-auto-compact", { method: "GET" });
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) {
          autoCompactState.cfg = {
            enabled: j.enabled === true,
            thresholdK: Math.max(100, Math.min(1000, Number(j.thresholdK) || 500)),
            cooldownMinutes: Math.max(1, Math.min(60, Number(j.cooldownMinutes) || 5))
          };
          autoCompactState.cfgLoadedAt = now;
        }
      }
    } catch {}
    return autoCompactState.cfg;
  }

  function isAgentIdleForCompact() {
    const box = getLiveComposerBox();
    if (!box) return { idle: false, box: null, ed: null };
    const ed = box.querySelector('[contenteditable="true"]');
    if (!ed || !ed.isConnected || ed.offsetParent === null) {
      return { idle: false, box, ed: null };
    }
    const stopBtn =
      box.querySelector('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]') ||
      document.querySelector('button[data-testid="stop-button"]') ||
      box.querySelector('button[aria-label*="Stop" i], button[aria-label*="Cancel" i], button[aria-label*="停止"], button[aria-label*="取消"]');
    if (stopBtn || getDisabledModelTrigger()) {
      return { idle: false, box, ed };
    }
    if ((ed.innerText || "").trim().length > 0) {
      return { idle: false, box, ed };
    }
    return { idle: true, box, ed };
  }

  function findComposerSendButton(box) {
    if (!box) return null;
    const explicit = box.querySelector(
      'button[data-testid="send-button"], .agy-send-button, button[aria-label*="Send" i], button[aria-label*="发送"]'
    );
    if (explicit && !explicit.disabled) return explicit;
    const btns = Array.from(box.querySelectorAll("button"));
    for (let i = btns.length - 1; i >= 0; i--) {
      const b = btns[i];
      if (!b || b.disabled || b.offsetParent === null) continue;
      const tid = b.getAttribute("data-testid") || "";
      const aria = b.getAttribute("aria-label") || "";
      if (
        /^(model-selector-trigger|permissions-selector-trigger|input-cancel-button|stop-button)$/.test(tid) ||
        /Add context|Record voice|Stop|Cancel|添加上下文|语音|停止|取消/i.test(aria)
      ) {
        continue;
      }
      return b;
    }
    return null;
  }

  async function executeSlashCompact(cascadeId, ctxTok, thresholdK) {
    if (autoCompactState.inFlight) return;
    const check = isAgentIdleForCompact();
    if (!check.idle || !check.ed) return;

    autoCompactState.inFlight = true;
    const now = Date.now();
    const metrics = window.__ag_last_metrics;
    autoCompactState.lastTriggerByCascade[cascadeId] = now;
    if (metrics?.sig) autoCompactState.lastTriggeredSigByCascade[cascadeId] = metrics.sig;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const kCtx = Math.round(ctxTok / 1000);
      showMiniNotice(`当前上下文已达 ${kCtx}k（≥ ${thresholdK}k），自动执行 /compact 压缩...`, false);

      const { box, ed } = check;
      ed.focus();
      try {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(ed);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch {}

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, "/compact");
      } catch {}
      await sleep(80);
      if (!inserted && !(ed.innerText || "").trim()) {
        try {
          ed.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: "insertText",
              data: "/compact",
              bubbles: true,
              cancelable: true
            })
          );
          await sleep(80);
        } catch {}
      }

      await sleep(160);

      // 若弹出斜杠命令候选框，优先按属性定位 compact 命令项
      const menuItems = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"]'));
      const isVisibleMenuItem = (item) => {
        const rect = item.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const compactOption =
        menuItems.find((item) => {
          if (!isVisibleMenuItem(item)) return false;
          const hoverKey = item.getAttribute("data-hover-option-key") || item.closest?.("[data-hover-option-key]")?.getAttribute("data-hover-option-key") || "";
          if (/compact/i.test(hoverKey)) return true;
          const lbl = (item.querySelector?.('[data-testid="menu-option-label"]')?.textContent || "").trim();
          return /^\/?compact$/i.test(lbl);
        }) ||
        menuItems.find((item) => {
          if (!isVisibleMenuItem(item)) return false;
          const txt = (item.innerText || "").trim();
          return /(?:^|\s)\/?compact(?:\s|$|\))|压缩上下文|压缩对话|压缩/i.test(txt);
        });
      if (compactOption) {
        compactOption.click();
        await sleep(140);
      }

      // 若选中斜杠命令后仍停留在输入框等待发送，校验文本严格为 /compact 才提交，防止误发重复文本
      const curTxt = (ed.innerText || "").trim();
      if (curTxt.length > 0) {
        if (!/^\/compact$/i.test(curTxt)) {
          return;
        }
        const sendBtn = findComposerSendButton(box);
        if (sendBtn && !sendBtn.disabled) {
          sendBtn.click();
        } else {
          ed.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              code: "Enter",
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true
            })
          );
        }
      }

      bridgeFetch("/api/suite-auto-compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lastCompactAt: now,
          lastCascadeId: cascadeId,
          lastCtxTok: ctxTok
        })
      }).catch(() => {});
    } catch {} finally {
      setTimeout(() => {
        autoCompactState.inFlight = false;
      }, 2000);
    }
  }

  async function checkAndTriggerAutoCompact() {
    if (autoCompactState.inFlight) return;
    if (/^\/(settings-standalone|artifact|terminal-standalone)\b/i.test(location.pathname)) return;
    const pathMatch = String(location.pathname || "").match(/^\/c\/([a-z0-9-]+)/i);
    if (!pathMatch) {
      autoCompactState.idleSince = 0;
      return;
    }

    const cfg = await refreshAutoCompactConfig(false);
    if (!cfg || !cfg.enabled) {
      autoCompactState.idleSince = 0;
      return;
    }

    const m = window.__ag_last_metrics;
    if (!m || !m.hasData || !m.cascadeId) return;
    if (m.cascadeId !== pathMatch[1]) return;

    const thresholdK = Math.max(100, Math.min(1000, Number(cfg.thresholdK) || 500));
    const ctxTok = Number(m.ctxTok) || 0;
    // 上下文显著回落时解除本轮签名去重，允许后续继续监控压缩
    if (ctxTok < thresholdK * 800) {
      delete autoCompactState.lastTriggeredSigByCascade[m.cascadeId];
    }
    if (ctxTok < thresholdK * 1000) {
      autoCompactState.idleSince = 0;
      return;
    }

    const state = isAgentIdleForCompact();
    if (!state.idle) {
      autoCompactState.idleSince = 0;
      return;
    }

    const now = Date.now();
    if (!autoCompactState.idleSince) {
      autoCompactState.idleSince = now;
      return;
    }
    if (now - autoCompactState.idleSince < 2500) return;

    const cooldownMs = Math.max(1, Number(cfg.cooldownMinutes) || 5) * 60 * 1000;
    const lastAt = autoCompactState.lastTriggerByCascade[m.cascadeId] || 0;
    if (lastAt && now - lastAt < cooldownMs) return;
    if (m.sig && autoCompactState.lastTriggeredSigByCascade[m.cascadeId] === m.sig) return;

    await executeSlashCompact(m.cascadeId, ctxTok, thresholdK);
  }

  // 4b-2. 低额度自动切号后自动续跑因额度中断的会话（跨重载持久化 + 逐一原子认领防重复发送）
  const autoResumeState = (window.__NB_AUTO_RESUME__ = window.__NB_AUTO_RESUME__ || {
    inFlight: false,
    lastPollAt: 0,
    lastWaitRefreshAt: 0,
    winId: SUITE_INJECT_GEN
  });
  autoResumeState.winId = SUITE_INJECT_GEN;

  function getActiveConversationIdsForResume() {
    let selCid = "";
    try {
      const selRow = document.querySelector('[data-testid="conversation-row-sidebar"][data-selected="true"]');
      selCid = String(selRow?.getAttribute("data-cascade-id") || "").trim().toLowerCase();
    } catch {}
    const pathMatch = String(location.pathname || "").match(/^\/c\/([0-9a-f-]{36})/i);
    const pathCid = pathMatch ? pathMatch[1].toLowerCase() : "";
    const metricsCid = String(window.__ag_last_metrics?.cascadeId || "").trim().toLowerCase();
    return { selCid, pathCid, metricsCid };
  }

  function isComposerReadyForResume() {
    const box = getLiveComposerBox();
    if (!box) return { ready: false, box: null, ed: null };
    const ed = box.querySelector('[contenteditable="true"]');
    if (!ed || !ed.isConnected) return { ready: false, box, ed: null };
    const visible = ed.offsetParent !== null || (ed.getBoundingClientRect?.().width || 0) > 0;
    if (!visible) return { ready: false, box, ed: null };
    return { ready: true, box, ed };
  }

  async function navigateToConversationForResume(cascadeId) {
    const targetId = String(cascadeId || "").trim();
    const targetLower = targetId.toLowerCase();
    if (!targetLower) return { ok: false, reason: "invalid_cascade_id" };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const before = getActiveConversationIdsForResume();
    const alreadyOnTarget =
      before.selCid === targetLower ||
      before.pathCid === targetLower ||
      before.metricsCid === targetLower;

    let usedSidebarClick = false;
    if (!alreadyOnTarget) {
      let rowEl = null;
      try {
        rowEl =
          document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${targetId}"]`) ||
          document.querySelector(`a[href="/c/${targetId}"], a[href^="/c/${targetId}?"]`);
      } catch {}
      if (!rowEl) {
        try {
          const allRows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
          for (let i = 0; i < allRows.length; i++) {
            if (String(allRows[i].getAttribute("data-cascade-id") || "").trim().toLowerCase() === targetLower) {
              rowEl = allRows[i];
              break;
            }
          }
        } catch {}
      }

      if (rowEl) {
        usedSidebarClick = true;
        const clickTarget =
          rowEl.querySelector?.('a[href^="/c/"]') ||
          (rowEl.tagName === "A" || rowEl.tagName === "BUTTON" ? rowEl : rowEl.querySelector?.("button")) ||
          rowEl;
        try {
          clickTarget.click();
        } catch {
          try { rowEl.click(); } catch {}
        }
      } else {
        try {
          history.pushState(history.state, "", `/c/${targetId}`);
          window.dispatchEvent(new PopStateEvent("popstate"));
        } catch {
          return { ok: false, reason: "pushstate_failed" };
        }
      }
    }

    const deadline = Date.now() + 6500;
    let routeConfirmed = alreadyOnTarget;
    while (Date.now() < deadline) {
      if (!isSuiteActive()) return { ok: false, reason: "suite_inactive" };
      const cur = getActiveConversationIdsForResume();
      if (!routeConfirmed) {
        if (cur.selCid === targetLower || cur.metricsCid === targetLower) {
          routeConfirmed = true;
        } else if (usedSidebarClick && cur.pathCid === targetLower) {
          routeConfirmed = true;
        } else if (!usedSidebarClick && cur.pathCid === targetLower && (!before.selCid || cur.selCid !== before.selCid)) {
          routeConfirmed = true;
        }
      }
      if (routeConfirmed) {
        const comp = isComposerReadyForResume();
        if (comp.ready) {
          // 留出 520ms 缓冲让 Antigravity 完成该会话的运行/停止状态水合
          await sleep(520);
          return { ok: true, reason: alreadyOnTarget ? "already_open" : (usedSidebarClick ? "sidebar_click" : "history_push") };
        }
      }
      await sleep(150);
    }
    return { ok: false, reason: routeConfirmed ? "composer_timeout" : "navigate_unconfirmed" };
  }

  async function sendResumePromptToActiveComposer(promptText) {
    const text = String(promptText || "继续执行刚才因额度不足中断的任务").trim();
    if (!text) return { status: "failed", resultNote: "empty_prompt" };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const comp = isComposerReadyForResume();
    if (!comp.ready || !comp.box || !comp.ed) {
      return { status: "failed", resultNote: "composer_not_ready" };
    }
    const { box, ed } = comp;

    const isBusyNow = () => {
      const stopBtn =
        box.querySelector('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]') ||
        document.querySelector('button[data-testid="stop-button"]') ||
        box.querySelector('button[aria-label*="Stop" i], button[aria-label*="Cancel" i], button[aria-label*="停止"], button[aria-label*="取消"]');
      return Boolean(stopBtn || getDisabledModelTrigger());
    };

    if (isBusyNow()) {
      return { status: "skipped", resultNote: "already_running" };
    }
    if ((ed.innerText || "").trim().length > 0) {
      return { status: "skipped", resultNote: "composer_has_draft" };
    }

    try {
      ed.focus();
      try {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(ed);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch {}

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, text);
      } catch {}
      await sleep(90);
      if (!inserted && !(ed.innerText || "").trim()) {
        try {
          ed.dispatchEvent(
            new InputEvent("beforeinput", {
              inputType: "insertText",
              data: text,
              bubbles: true,
              cancelable: true
            })
          );
          await sleep(90);
        } catch {}
      }

      await sleep(120);
      if (!(ed.innerText || "").trim()) {
        return { status: "failed", resultNote: "insert_failed" };
      }

      const triggerSubmit = (preferEnter = false) => {
        if (!preferEnter) {
          const sendBtn = findComposerSendButton(box);
          if (sendBtn && !sendBtn.disabled) {
            sendBtn.click();
            return true;
          }
        }
        ed.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
          })
        );
        return true;
      };

      triggerSubmit(false);

      const confirmDeadline = Date.now() + 2800;
      let enterRetried = false;
      while (Date.now() < confirmDeadline) {
        await sleep(160);
        const remTxt = (ed.innerText || "").trim();
        if (remTxt.length === 0 || isBusyNow()) {
          return { status: "sent", resultNote: "submitted" };
        }
        if (!enterRetried && confirmDeadline - Date.now() < 1800) {
          enterRetried = true;
          triggerSubmit(true);
        }
      }
      return { status: "failed", resultNote: "submit_unconfirmed" };
    } catch {
      return { status: "failed", resultNote: "send_exception" };
    }
  }

  async function checkAndRunAutoResume(force = false) {
    if (!isSuiteActive() || autoResumeState.inFlight) return;
    if (/^\/(settings-standalone|artifact|terminal-standalone)\b/i.test(location.pathname)) return;
    const now = Date.now();
    if (!force && now - (autoResumeState.lastPollAt || 0) < 3500) return;
    autoResumeState.lastPollAt = now;

    const liveEmail = String(quotaState.payload?.email || "").trim();
    const qs = liveEmail ? `?email=${encodeURIComponent(liveEmail)}` : "";
    let statusRes = null;
    try {
      const r = await bridgeFetch(`/api/suite-auto-switch/resume${qs}`, { method: "GET" });
      if (!r || !r.ok) return;
      statusRes = await r.json();
    } catch {
      return;
    }
    if (!statusRes || !statusRes.ok) return;

    // 切号刚完成、语言服务仍在切换账号期间，主动触发一次实时额度同步以加速确认新账号就绪
    if (
      statusRes.waiting &&
      (statusRes.reason === "still_on_old_account" || statusRes.reason === "waiting_account_adoption") &&
      now - (autoResumeState.lastWaitRefreshAt || 0) >= 5000
    ) {
      autoResumeState.lastWaitRefreshAt = now;
      syncNativeModelQuotas(false).catch(() => {});
      return;
    }

    if (!statusRes.ready || !statusRes.plan || !Array.isArray(statusRes.plan.items)) return;
    const plan = statusRes.plan;
    const pendingItems = plan.items.filter((it) => it && it.status === "pending" && it.cascadeId);
    if (pendingItems.length === 0) return;

    autoResumeState.inFlight = true;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const curIds = getActiveConversationIdsForResume();
    const origCid =
      curIds.selCid ||
      curIds.pathCid ||
      (String(plan.returnRoute || "").match(/^\/c\/([0-9a-f-]{36})/i)?.[1] || "").toLowerCase();

    let sentCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    try {
      showMiniNotice(`⚡ 切号完成，正在自动续跑 ${pendingItems.length} 个因额度中断的会话...`, false);

      for (let i = 0; i < pendingItems.length; i++) {
        if (!isSuiteActive()) break;
        const item = pendingItems[i];
        const cid = String(item.cascadeId || "").trim();
        if (!cid) continue;

        let claimRes = null;
        try {
          const cr = await bridgeFetch("/api/suite-auto-switch/resume", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "claim",
              planId: plan.planId,
              cascadeId: cid,
              windowId: autoResumeState.winId
            })
          });
          claimRes = cr && cr.ok ? await cr.json() : null;
        } catch {
          claimRes = null;
        }
        if (!claimRes || !claimRes.claimed) {
          if (claimRes && (claimRes.reason === "already_running" || claimRes.reason === "already_resumed")) {
            skippedCount++;
          }
          continue;
        }

        const navRes = await navigateToConversationForResume(cid);
        let outcome = null;
        if (!navRes.ok) {
          outcome = { status: "failed", resultNote: navRes.reason || "navigate_failed" };
        } else {
          outcome = await sendResumePromptToActiveComposer(claimRes.prompt || plan.prompt);
        }

        if (outcome.status === "sent") sentCount++;
        else if (outcome.status === "skipped") skippedCount++;
        else failedCount++;

        await bridgeFetch("/api/suite-auto-switch/resume", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "complete",
            planId: plan.planId,
            cascadeId: cid,
            windowId: autoResumeState.winId,
            status: outcome.status,
            resultNote: outcome.resultNote || ""
          })
        }).catch(() => {});

        if (i < pendingItems.length - 1) {
          await sleep(900);
        }
      }

      // 队列执行完后，若当前不在原本停留的会话，轻柔切回原会话
      if (origCid && isSuiteActive()) {
        const afterIds = getActiveConversationIdsForResume();
        if (afterIds.selCid !== origCid && afterIds.pathCid !== origCid) {
          await navigateToConversationForResume(origCid).catch(() => {});
        }
      }

      if (sentCount > 0 || failedCount > 0) {
        const parts = [];
        if (sentCount > 0) parts.push(`已自动续跑 ${sentCount} 个因额度中断的会话`);
        if (skippedCount > 0) parts.push(`跳过 ${skippedCount} 个`);
        if (failedCount > 0) parts.push(`${failedCount} 个需手动确认`);
        showMiniNotice(
          sentCount > 0 ? `✓ ${parts.join(" · ")}` : `⚠️ 自动续跑未完成（${parts.join(" · ")}）`,
          sentCount === 0 && failedCount > 0
        );
      }
    } catch {} finally {
      setTimeout(() => {
        autoResumeState.inFlight = false;
      }, 1200);
    }
  }

  if (window.__NB_QUOTA_UI__) {
    window.__NB_QUOTA_UI__.checkAndTriggerAutoCompact = checkAndTriggerAutoCompact;
    window.__NB_QUOTA_UI__.refreshAutoCompactConfig = refreshAutoCompactConfig;
    window.__NB_QUOTA_UI__.checkAndRunAutoResume = checkAndRunAutoResume;
  }

  // 4c. 三级 UI 特效开关同步、GPU 无遮罩微纹理流光环挂载 & 左侧导航系统重构标定（纯语义属性标记，不改文本/事件，暂停主题即刻还原）
  function ensureComposerGlowRing() {
    try {
      const box = document.getElementById("antigravity.agentSidePanelInputBox");
      const card = box ? box.querySelector(".surface-composer-card") : null;
      const compOff =
        !isSuiteActive() ||
        document.documentElement?.getAttribute("data-nb-fx-composer") === "off" ||
        document.documentElement?.getAttribute("data-nb-fx-minimal") === "on";
      if (compOff) {
        if (card) {
          card.removeAttribute("data-nb-gpu-ring");
          const oldShell = card.querySelector(":scope > .nb-glow-ring-shell");
          if (oldShell) oldShell.remove();
        } else {
          document.querySelectorAll(".nb-glow-ring-shell").forEach((el) => el.remove());
        }
        return;
      }
      if (!card) return;
      let shell = card.querySelector(":scope > .nb-glow-ring-shell");
      if (!shell) {
        shell = document.createElement("span");
        shell.className = "nb-glow-ring-shell";
        shell.setAttribute("data-nb-injected", "1");
        shell.setAttribute("aria-hidden", "true");
        const rotor = document.createElement("span");
        rotor.className = "nb-glow-ring-rotor";
        const cap = document.createElement("span");
        cap.className = "nb-glow-ring-cap";
        shell.appendChild(rotor);
        shell.appendChild(cap);
        card.appendChild(shell);
      } else {
        if (!shell.querySelector(":scope > .nb-glow-ring-rotor")) {
          const rotor = document.createElement("span");
          rotor.className = "nb-glow-ring-rotor";
          shell.appendChild(rotor);
        }
        if (!shell.querySelector(":scope > .nb-glow-ring-cap")) {
          const cap = document.createElement("span");
          cap.className = "nb-glow-ring-cap";
          shell.appendChild(cap);
        }
      }
      if (card.getAttribute("data-nb-gpu-ring") !== "1") {
        card.setAttribute("data-nb-gpu-ring", "1");
      }
    } catch {}
  }

  function syncUiEffectsFromThemeVars() {
    try {
      const root = document.documentElement;
      if (!root) return;
      if (!isSuiteActive()) {
        root.removeAttribute("data-nb-fx-sidebar");
        root.removeAttribute("data-nb-fx-composer");
        root.removeAttribute("data-nb-fx-popovers");
        root.removeAttribute("data-nb-fx-chat");
        root.removeAttribute("data-nb-fx-reply-cards");
        root.removeAttribute("data-nb-fx-brand");
        root.removeAttribute("data-nb-fx-minimal");
        root.removeAttribute("data-nb-sb-hide-local");
        root.removeAttribute("data-nb-fx-perf-mode");
        ensureComposerGlowRing();
        clearChatStreamDecorations();
        return;
      }
      const st = root.style;
      const sbFx = st.getPropertyValue("--nb-fx-sidebar").trim() === "on" ? "on" : "off";
      const rawComp = st.getPropertyValue("--nb-fx-composer").trim();
      const glowPlay = st.getPropertyValue("--nb-glow-play-state").trim();
      const compFx = rawComp === "off" || (!rawComp && glowPlay === "paused") ? "off" : "on";
      const popFx = st.getPropertyValue("--nb-fx-popovers").trim() === "off" ? "off" : "on";
      const chatFx = st.getPropertyValue("--nb-fx-chat").trim() === "off" ? "off" : "on";
      const replyCardsFx = st.getPropertyValue("--nb-fx-reply-cards").trim() === "on" ? "on" : "off";
      const brandFx = st.getPropertyValue("--nb-fx-brand").trim() === "off" ? "off" : "on";
      const minimalFx = st.getPropertyValue("--nb-fx-minimal-ide").trim() === "on" ? "on" : "off";
      const hideLocalFx = st.getPropertyValue("--nb-sb-hide-local").trim() === "on" ? "on" : "off";
      const rawPerf = st.getPropertyValue("--nb-fx-perf-mode").trim();
      const perfMode = rawPerf === "flow" || rawPerf === "static" ? rawPerf : "smart";

      if (root.getAttribute("data-nb-fx-sidebar") !== sbFx) root.setAttribute("data-nb-fx-sidebar", sbFx);
      if (root.getAttribute("data-nb-fx-composer") !== compFx) root.setAttribute("data-nb-fx-composer", compFx);
      if (root.getAttribute("data-nb-fx-popovers") !== popFx) root.setAttribute("data-nb-fx-popovers", popFx);
      if (root.getAttribute("data-nb-fx-chat") !== chatFx) root.setAttribute("data-nb-fx-chat", chatFx);
      if (root.getAttribute("data-nb-fx-minimal") !== minimalFx) root.setAttribute("data-nb-fx-minimal", minimalFx);
      if (root.getAttribute("data-nb-sb-hide-local") !== hideLocalFx) root.setAttribute("data-nb-sb-hide-local", hideLocalFx);
      const prevReplyCards = root.getAttribute("data-nb-fx-reply-cards");
      if (prevReplyCards !== replyCardsFx) {
        root.setAttribute("data-nb-fx-reply-cards", replyCardsFx);
        if (replyCardsFx === "off") {
          clearAiReplySegments(document);
        } else {
          ensureChatStreamObserver();
          scheduleDecorateChatStream();
        }
      }
      if (root.getAttribute("data-nb-fx-brand") !== brandFx) root.setAttribute("data-nb-fx-brand", brandFx);
      const prevPerf = root.getAttribute("data-nb-fx-perf-mode");
      if (prevPerf !== perfMode) {
        root.setAttribute("data-nb-fx-perf-mode", perfMode);
        window.__ag_fx_governor_sync?.();
      }
      if (chatFx === "off" && replyCardsFx === "off") {
        clearChatStreamDecorations();
      }
      if (window.__ag_chat_i18n_observer) {
        try { window.__ag_chat_i18n_observer.disconnect(); } catch {}
        window.__ag_chat_i18n_observer = null;
        window.__ag_chat_i18n_obs_target = null;
      }
      ensureComposerGlowRing();
    } catch {}
  }

  const SB_NON_FOLDER_ICO_RE = /\b(chevron|caret|ellipsis|more|plus|trash|pin|archive|spinner|loader|settings|cog|gear|sliders|wrench|user|users|log-out|logout|help|feedback|message|bell|search|filter|sort|refresh|rotate|check|x|close|edit|pencil|copy|external-link|globe|terminal|shield|sparkles|plug|puzzle|clock|calendar|sun|moon|monitor|menu|panel|sidebar|arrow|info|alert)\b/i;

  const isAfterNode = (ref, node) =>
    Boolean(ref && node && ref !== node && !ref.contains(node) && (ref.compareDocumentPosition(node) & 4));
  const isBeforeNode = (ref, node) =>
    Boolean(ref && node && ref !== node && !ref.contains(node) && (ref.compareDocumentPosition(node) & 2));

  function setSbRoleAttr(node, role, kind = "") {
    if (!node) return;
    if (node.getAttribute("data-nb-sb-role") !== role) node.setAttribute("data-nb-sb-role", role);
    if (kind) {
      if (node.getAttribute("data-nb-sb-kind") !== kind) node.setAttribute("data-nb-sb-kind", kind);
    } else if (node.hasAttribute("data-nb-sb-kind")) {
      node.removeAttribute("data-nb-sb-kind");
    }
  }

  function setSbActiveFlag(node) {
    if (!node) return false;
    const active =
      node.getAttribute("aria-current") === "page" ||
      node.getAttribute("data-active") === "true" ||
      node.getAttribute("data-selected") === "true" ||
      node.getAttribute("aria-selected") === "true" ||
      /\b(bg-secondary|bg-sidebar-accent|bg-accent)\b/.test(node.className || "") ||
      Boolean(node.querySelector('[aria-current="page"], [data-active="true"], [data-selected="true"]')) ||
      Boolean(node.closest('[data-active="true"], [aria-current="page"], [data-selected="true"]'));
    if (active) {
      if (node.getAttribute("data-nb-sb-active") !== "1") node.setAttribute("data-nb-sb-active", "1");
    } else if (node.hasAttribute("data-nb-sb-active")) {
      node.removeAttribute("data-nb-sb-active");
    }
    return active;
  }

  const SB_RUNNING_STATUS_RE = /^(?:running|working|in_progress|in-progress|streaming|generating|thinking|executing|busy|waiting|awaiting|pending_approval|needs_approval)$/i;
  const SB_RUNNING_ARIA_RE = /\b(?:running|working|generating|streaming|in\s+progress|thinking|executing|loading|terminal|command|waiting|approval|permission)\b|运行中|执行中|生成中|思考中|处理中|终端|命令|等待确认|待批准|待确认/i;
  const SB_RUNNING_CLS_RE = /\b(?:animate-spin|animate-bounce|animate-ping|animate-pulse|spinner|pulsing|running-dots|dot-pulse|dot-grid|loading-dots)\b/i;
  const SB_ACTIVE_STATUS_SVG_RE = /\b(?:lucide-terminal|terminal|square-terminal|lucide-loader|loader-2|loader-circle|refresh-cw|hourglass|hand|shield-alert|circle-alert|triangle-alert|command|activity|cpu|sparkles|bot)\b/i;
  const SB_NON_RUNNING_SVG_RE = /\b(?:ellipsis|more-horizontal|more-vertical|grip|drag|folder|file|git-branch|archive|trash|pin|check|chevron|caret|plus|settings|cog|gear|bookmark|star|globe|cloud|lock|x-circle|close)\b/i;
  const SB_ACTION_BTN_ARIA_RE = /\b(?:archive|more|options|actions|delete|remove|rename|pin|unpin|menu|close|dismiss)\b|归档|更多|操作|删除|重命名|置顶|菜单|关闭/i;

  function isElementVisiblyShown(el, cr, fastOnly = false) {
    if (!el || el.nodeType !== 1) return false;
    let cur = el;
    while (cur && cur !== cr) {
      const cls = String(cur.getAttribute?.("class") || "");
      if (/\b(?:hidden|invisible)\b/.test(cls)) return false;
      if (!fastOnly && typeof getComputedStyle === "function") {
        try {
          const cs = getComputedStyle(cur);
          if (cs) {
            if (cs.display === "none" || cs.visibility === "hidden") return false;
            if (cs.opacity !== "" && Number(cs.opacity) === 0 && !hasRunningCssAnimation(cur)) return false;
          }
        } catch {}
      }
      cur = cur.parentElement;
    }
    return true;
  }

  function buttonHasActiveStatusCue(btn) {
    if (!btn) return false;
    const aria = String(btn.getAttribute?.("aria-label") || "").trim();
    if (aria && SB_RUNNING_ARIA_RE.test(aria) && !SB_ACTION_BTN_ARIA_RE.test(aria)) return true;
    const svgs = btn.querySelectorAll?.("svg") || [];
    for (let i = 0; i < svgs.length; i++) {
      const cls = String(svgs[i].getAttribute?.("class") || "");
      if (SB_ACTIVE_STATUS_SVG_RE.test(cls) || SB_RUNNING_CLS_RE.test(cls)) return true;
    }
    return false;
  }

  function isActionIconButton(btn) {
    if (!btn || String(btn.tagName || "").toUpperCase() !== "BUTTON") return false;
    if (buttonHasActiveStatusCue(btn)) return false;
    const aria = String(btn.getAttribute?.("aria-label") || btn.getAttribute?.("title") || "").trim();
    if (aria && SB_ACTION_BTN_ARIA_RE.test(aria)) return true;
    if (btn.closest?.('[data-nb-sb-role="conv-actions"]')) return true;
    const txt = String(btn.textContent || "").trim();
    if (txt) return false;
    const svgs = btn.querySelectorAll?.("svg") || [];
    for (let i = 0; i < svgs.length; i++) {
      if (SB_NON_RUNNING_SVG_RE.test(String(svgs[i].getAttribute?.("class") || ""))) return true;
    }
    const r = typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
    if (r && r.width > 48) return false;
    return true;
  }

  function isInsideConvRunningSkipZone(el, cr) {
    if (!el || el === cr) return false;
    let cur = el;
    while (cur && cur !== cr) {
      const role = cur.getAttribute?.("data-nb-sb-role");
      if (role === "conv-time") return true;
      if (role === "conv-actions") {
        // 仅当该节点确实位于纯操作按钮栏内（内部不含标题/非按钮状态图标）时才跳过
        if (!cur.querySelector?.('[data-nb-sb-role="conv-title"]') && String(cur.textContent || "").trim() === "") {
          if (el.closest?.("button") && isActionIconButton(el.closest("button"))) return true;
        }
      }
      if (cur.getAttribute?.("data-nb-injected") === "1") return true;
      if (isActionIconButton(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function hasRunningCssAnimation(el, checkPseudo = false) {
    if (!el) return false;
    const rawStyle = String(el.getAttribute?.("style") || "");
    if (/animation(?:-name)?\s*:\s*(?!none\b)[^;]+/i.test(rawStyle)) return true;
    if (typeof getComputedStyle === "function") {
      try {
        const anim = String(getComputedStyle(el)?.animationName || "");
        if (anim && anim !== "none") return true;
        if (checkPseudo) {
          const bAnim = String(getComputedStyle(el, "::before")?.animationName || "");
          if (bAnim && bAnim !== "none") return true;
          const aAnim = String(getComputedStyle(el, "::after")?.animationName || "");
          if (aAnim && aAnim !== "none") return true;
        }
      } catch {}
    }
    return false;
  }

  function detectConvRowRunning(cr, fastOnly = false) {
    if (!cr || cr.nodeType !== 1) return false;
    if (
      cr.getAttribute("data-running") === "true" ||
      cr.getAttribute("data-busy") === "true" ||
      cr.getAttribute("data-streaming") === "true" ||
      cr.getAttribute("aria-busy") === "true" ||
      SB_RUNNING_STATUS_RE.test(String(cr.getAttribute("data-status") || "").trim())
    ) {
      return true;
    }
    const explicitNodes = cr.querySelectorAll?.(
      '[role="progressbar"], [aria-busy="true"], [data-running="true"], [data-status], [data-testid*="spinner" i], [data-testid*="running" i], [data-testid*="working" i], [data-testid*="loading" i], [data-testid*="busy" i], [data-testid*="terminal" i], [data-testid*="waiting" i], [data-testid*="approval" i], [aria-label]'
    ) || [];
    for (let i = 0; i < explicitNodes.length; i++) {
      const el = explicitNodes[i];
      if (isInsideConvRunningSkipZone(el, cr)) continue;
      if (
        el.getAttribute("role") === "progressbar" ||
        el.getAttribute("aria-busy") === "true" ||
        el.getAttribute("data-running") === "true"
      ) {
        return true;
      }
      const ds = String(el.getAttribute("data-status") || "").trim();
      if (ds && SB_RUNNING_STATUS_RE.test(ds)) return true;
      const tid = String(el.getAttribute("data-testid") || "");
      if (/spinner|running|working|loading|busy|terminal|waiting|approval/i.test(tid)) return true;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag !== "A" && el.getAttribute?.("data-nb-sb-role") !== "conv-title") {
        const txtLen = String(el.textContent || "").trim().length;
        if (txtLen <= 18) {
          const aria = String(el.getAttribute("aria-label") || "").trim();
          if (aria && SB_RUNNING_ARIA_RE.test(aria) && !SB_ACTION_BTN_ARIA_RE.test(aria)) return true;
        }
      }
    }
    const hasConvTime = Boolean(cr.querySelector?.('[data-nb-sb-role="conv-time"]'));
    // 静态空闲行快速退出：展示耗时时间戳（9m/4d/17d）的行不调用任何 getBoundingClientRect / getComputedStyle，杜绝滚动强制回流
    if (hasConvTime) {
      const animHit = cr.querySelector?.(".animate-spin, .animate-bounce, .animate-ping");
      if (animHit && !isInsideConvRunningSkipZone(animHit, cr)) return true;
      return false;
    }
    // 非操作按钮区域内的小型 <canvas>（如 Lottie/Canvas 绘制的四点运行动画）
    const canvases = cr.querySelectorAll?.("canvas") || [];
    for (let i = 0; i < canvases.length; i++) {
      const cv = canvases[i];
      if (isInsideConvRunningSkipZone(cv, cr)) continue;
      if (!isElementVisiblyShown(cv, cr, fastOnly)) continue;
      if (fastOnly) return true;
      const r = typeof cv.getBoundingClientRect === "function" ? cv.getBoundingClientRect() : null;
      if (!r || r.width === 0 || (r.width <= 36 && r.height <= 36)) return true;
    }
    const svgs = cr.querySelectorAll?.("svg") || [];
    for (let i = 0; i < svgs.length; i++) {
      const sv = svgs[i];
      if (isInsideConvRunningSkipZone(sv, cr)) continue;
      if (!isElementVisiblyShown(sv, cr, fastOnly)) continue;
      const cls = String(sv.getAttribute?.("class") || "");
      if (SB_NON_RUNNING_SVG_RE.test(cls)) continue;
      if (SB_ACTIVE_STATUS_SVG_RE.test(cls)) return true;
      if (SB_RUNNING_CLS_RE.test(cls) || (!fastOnly && hasRunningCssAnimation(sv))) return true;
      if (sv.querySelector?.("animate, animateTransform")) return true;
      const r = !fastOnly && typeof sv.getBoundingClientRect === "function" ? sv.getBoundingClientRect() : null;
      const smallSvg = !r || r.width === 0 || (r.width <= 32 && r.height <= 32);
      const dotShapes = sv.querySelectorAll?.("circle, rect, ellipse") || [];
      if (smallSvg && dotShapes.length >= 3 && dotShapes.length <= 12) return true;
      const allShapes = sv.querySelectorAll?.("circle, rect, ellipse, path, line, polyline, polygon") || [];
      if (smallSvg && allShapes.length >= 4 && allShapes.length <= 16) return true;
      // 终端执行 / 等待命令确认图标（>_：polyline + line 或 2 条路径，且当前行无时间戳）
      const hasPolyline = Boolean(sv.querySelector?.("polyline"));
      const hasLine = Boolean(sv.querySelector?.("line"));
      if (smallSvg && hasPolyline && hasLine) return true;
      // 无时间戳会话行右侧可见的非操作态状态 SVG（兼容 >_ / 2×2 四点 / 各类执行与待确认图标，排除单圆静态未读点）
      if (
        smallSvg &&
        allShapes.length >= 1 &&
        !(allShapes.length === 1 && String(allShapes[0].tagName || "").toUpperCase() === "CIRCLE")
      ) {
        return true;
      }
      for (let s = 0; s < allShapes.length; s++) {
        const sh = allShapes[s];
        const sCls = String(sh.getAttribute?.("class") || "");
        if (SB_RUNNING_CLS_RE.test(sCls) || (!fastOnly && hasRunningCssAnimation(sh))) return true;
        if (smallSvg && String(sh.tagName || "").toUpperCase() === "PATH") {
          const dAttr = String(sh.getAttribute?.("d") || "");
          const moves = dAttr.match(/[Mm]\s*[-.\d]/g);
          if (moves && moves.length >= 4) return true;
        }
      }
    }
    const elems = cr.querySelectorAll?.("div, span") || [];
    for (let i = 0; i < elems.length; i++) {
      const el = elems[i];
      if (isInsideConvRunningSkipZone(el, cr)) continue;
      if (String(el.textContent || "").trim()) continue;
      const cls = String(el.getAttribute?.("class") || "");
      if (/\b(?:animate-spin|animate-bounce|animate-ping)\b/i.test(cls)) return true;
      const r = !fastOnly && typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      const smallBox = !r || r.width === 0 || (r.width <= 36 && r.height <= 36);
      const ch = el.children || [];
      if (smallBox && ch.length > 0) {
        // 同时兼容扁平 4 子节点与 2x2 嵌套双行结构（统计所有空叶子圆点后代）
        const leaves = el.querySelectorAll?.("span, div") || [];
        let dotCount = 0;
        for (let k = 0; k < leaves.length; k++) {
          const c = leaves[k];
          if (!c || (c.children && c.children.length > 0)) continue;
          if (isInsideConvRunningSkipZone(c, cr)) continue;
          if (String(c.textContent || "").trim()) continue;
          const cCls = String(c.getAttribute?.("class") || "");
          const cStyle = String(c.getAttribute?.("style") || "");
          const hasDotCue =
            /rounded-full|dot|circle|animate-|pulse|spin|bounce|bg-|opacity-/i.test(cCls) ||
            /border-radius\s*:\s*(?:50%|999|100%)|animation|opacity/i.test(cStyle);
          if (hasDotCue) {
            dotCount++;
          } else if (!fastOnly && typeof c.getBoundingClientRect === "function") {
            const cr2 = c.getBoundingClientRect();
            if (cr2 && cr2.width > 0 && cr2.width <= 10 && cr2.height > 0 && cr2.height <= 10) dotCount++;
          }
        }
        if (dotCount >= 3 && dotCount <= 9) return true;
      }
      if (ch.length === 0) {
        if (/\banimate-pulse\b/i.test(cls)) return true;
        if (!fastOnly && smallBox && hasRunningCssAnimation(el, true)) return true;
      }
    }
    if (
      cr.getAttribute("data-nb-sb-active") === "1" &&
      typeof document !== "undefined" &&
      document.documentElement?.getAttribute("data-nb-agent-running") === "1"
    ) {
      return true;
    }
    return false;
  }

  function setSbRunningFlag(cr, fastOnly = false) {
    if (!cr) return false;
    const running = detectConvRowRunning(cr, fastOnly);
    if (running) {
      if (cr.getAttribute("data-nb-sb-running") !== "1") cr.setAttribute("data-nb-sb-running", "1");
    } else if (cr.hasAttribute("data-nb-sb-running")) {
      cr.removeAttribute("data-nb-sb-running");
    }
    return running;
  }

  function syncSidebarRunningRows() {
    if (!isSuiteActive() || !document.body) return;
    try {
      const sidebars = document.querySelectorAll('[data-nb-sidebar="1"]');
      for (let i = 0; i < sidebars.length; i++) {
        const sb = sidebars[i];
        const rows = Array.from(sb.querySelectorAll('[data-nb-sb-role="conv-row"], [data-testid="conversation-row-sidebar"]'));
        let changed = false;
        for (let r = 0; r < rows.length; r++) {
          const cr = rows[r];
          markConvRowTimes(cr);
          markConvRowActions(cr);
          const prev = cr.getAttribute("data-nb-sb-running") === "1";
          const next = setSbRunningFlag(cr);
          if (prev !== next) changed = true;
        }
        if (changed) {
          const sectionHeaderEl = findSidebarSectionHeader(sb);
          const accountFooter = findSidebarAccountFooter(sb, sectionHeaderEl);
          syncSidebarWorkspaceActiveDiff(sb, rows, sectionHeaderEl, accountFooter);
        }
      }
    } catch {}
  }

  function markConvRowTimes(row) {
    if (!row) return;
    const leaves = row.querySelectorAll("span, div, time");
    for (let k = 0; k < leaves.length; k++) {
      const lf = leaves[k];
      const lt = lf.children.length === 0 ? (lf.textContent || "").trim() : "";
      const isTime = Boolean(
        lt &&
        /^(?:now|just\s+now|yesterday|刚刚|昨天|\d+\s*(?:s|m|h|d|w|mo|y)(?:\s+ago)?|\d+\s*(?:秒|分|分钟|小时|天|周|月|个月|年)(?:前)?)$/i.test(lt)
      );
      if (isTime) {
        setSbRoleAttr(lf, "conv-time");
      } else if (lf.getAttribute("data-nb-sb-role") === "conv-time") {
        lf.removeAttribute("data-nb-sb-role");
      }
    }
  }

  function markConvRowActions(cr) {
    if (!cr) return;
    const divs = Array.from(cr.querySelectorAll("div"));
    // 仅标定最内层的纯图标操作按钮容器（不含标题文本、不含时间戳、不含同级非按钮状态图标）
    const actionDivs = new Set();
    for (let d = 0; d < divs.length; d++) {
      const dv = divs[d];
      if (dv.querySelector('a[href^="/c/"], [data-nb-sb-role="conv-title"], [data-nb-sb-role="conv-time"]')) continue;
      if (String(dv.textContent || "").trim() !== "") continue;
      const btns = dv.querySelectorAll("button");
      if (btns.length < 1 || btns.length > 5) continue;
      let hasDirectBtn = false;
      const children = dv.children || [];
      let hasNonBtnStatusChild = false;
      for (let c = 0; c < children.length; c++) {
        const ch = children[c];
        const tag = String(ch.tagName || "").toUpperCase();
        if (tag === "BUTTON") {
          hasDirectBtn = true;
        } else if (!ch.querySelector?.("button")) {
          hasNonBtnStatusChild = true;
        }
      }
      if (hasNonBtnStatusChild) continue;
      if (!hasDirectBtn) {
        // 允许仅 1 层包装且无其他子分支，但跳过已包含更内层同按钮集合的外层容器
        const nestedSame = Array.from(dv.querySelectorAll("div")).some(
          (inner) => inner !== dv && inner.querySelectorAll("button").length === btns.length
        );
        if (nestedSame) continue;
      }
      if (btns.length >= 2 || Array.from(btns).some((b) => isActionIconButton(b))) {
        actionDivs.add(dv);
      }
    }
    for (let d = 0; d < divs.length; d++) {
      const dv = divs[d];
      if (actionDivs.has(dv)) {
        setSbRoleAttr(dv, "conv-actions");
      } else if (dv.getAttribute("data-nb-sb-role") === "conv-actions") {
        dv.removeAttribute("data-nb-sb-role");
      }
    }
    const hasBtn = actionDivs.size > 0 || Boolean(cr.querySelector?.("button"));
    if (hasBtn) {
      if (cr.getAttribute("data-nb-sb-has-actions") !== "1") cr.setAttribute("data-nb-sb-has-actions", "1");
      const menuOpen = Boolean(cr.querySelector?.('button[aria-expanded="true"], button[data-state="open"]'));
      if (menuOpen) {
        if (cr.getAttribute("data-nb-sb-menu-open") !== "1") cr.setAttribute("data-nb-sb-menu-open", "1");
      } else if (cr.hasAttribute("data-nb-sb-menu-open")) {
        cr.removeAttribute("data-nb-sb-menu-open");
      }
    } else {
      if (cr.hasAttribute("data-nb-sb-has-actions")) cr.removeAttribute("data-nb-sb-has-actions");
      if (cr.hasAttribute("data-nb-sb-menu-open")) cr.removeAttribute("data-nb-sb-menu-open");
    }
  }

  const SB_CONV_TIME_ONLY_RE = /^(?:now|just\s+now|yesterday|刚刚|昨天|\d+\s*(?:s|m|h|d|w|mo|y)(?:\s+ago)?|\d+\s*(?:秒|分|分钟|小时|天|周|月|个月|年)(?:前)?)$/i;
  const SB_CONV_SKIP_TAGS = new Set(["BUTTON", "SVG", "PATH", "CIRCLE", "RECT", "LINE", "POLYLINE", "POLYGON", "TIME", "INPUT"]);

  function findConvRowTitleEl(cr) {
    if (!cr) return null;
    const walk = (root) => {
      const children = root?.children || [];
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (!ch || ch.nodeType !== 1) continue;
        const tag = String(ch.tagName || "").toUpperCase();
        if (SB_CONV_SKIP_TAGS.has(tag)) continue;
        const role = ch.getAttribute?.("data-nb-sb-role");
        if (role === "conv-actions" || role === "conv-time") continue;
        const txt = String(ch.textContent || "").trim();
        if (!txt || SB_CONV_TIME_ONLY_RE.test(txt)) continue;
        const hasBtn = Boolean(ch.querySelector?.("button"));
        if (!hasBtn) return ch;
        const nested = walk(ch);
        if (nested) return nested;
      }
      return null;
    };
    const linkEl = cr.querySelector?.('a[href^="/c/"]');
    if (linkEl) {
      const linkTxt = String(linkEl.textContent || "").trim();
      if (linkTxt && !SB_CONV_TIME_ONLY_RE.test(linkTxt)) {
        if (!linkEl.querySelector?.("button")) return linkEl;
        const insideLink = walk(linkEl);
        if (insideLink) return insideLink;
      }
    }
    return walk(cr);
  }

  function markConvRowTitle(cr) {
    if (!cr) return null;
    const titleEl = findConvRowTitleEl(cr);
    if (titleEl) {
      setSbRoleAttr(titleEl, "conv-title");
      const hasInnerTrunc = Boolean(titleEl.querySelector?.("span.truncate"));
      if (!hasInnerTrunc) {
        if (titleEl.getAttribute("data-nb-sb-title-leaf") !== "1") titleEl.setAttribute("data-nb-sb-title-leaf", "1");
      } else if (titleEl.hasAttribute("data-nb-sb-title-leaf")) {
        titleEl.removeAttribute("data-nb-sb-title-leaf");
      }
      return titleEl;
    }
    return null;
  }

  function syncConvRowHoverMask(cr) {
    if (!cr) return false;
    const titleEl = cr.querySelector?.('[data-nb-sb-role="conv-title"]') || markConvRowTitle(cr);
    if (!titleEl || typeof titleEl.getBoundingClientRect !== "function") return false;
    const titleRect = titleEl.getBoundingClientRect();
    if (!titleRect || !(titleRect.width > 4)) return false;
    const btns = cr.querySelectorAll?.("button") || [];
    let minBtnLeft = Infinity;
    for (let i = 0; i < btns.length; i++) {
      const btn = btns[i];
      if (!btn || titleEl.contains?.(btn)) continue;
      if (typeof btn.getBoundingClientRect !== "function") continue;
      const br = btn.getBoundingClientRect();
      if (!br || !(br.width > 4 && br.height > 4)) continue;
      if (typeof getComputedStyle === "function") {
        try {
          const cs = getComputedStyle(btn);
          if (cs && (cs.display === "none" || cs.visibility === "hidden")) continue;
        } catch {}
      }
      if (br.left < minBtnLeft) minBtnLeft = br.left;
    }
    if (!Number.isFinite(minBtnLeft)) return false;
    const overlap = titleRect.right - minBtnLeft;
    if (overlap <= -4) {
      cr.style.setProperty("--nb-conv-fade-cut", "0px");
      cr.style.setProperty("--nb-conv-fade-span", "0px");
    } else {
      const cutPx = Math.max(0, Math.min(Math.floor(titleRect.width * 0.65), Math.ceil(overlap + 8)));
      const spanPx = Math.min(20, Math.max(12, Math.floor((titleRect.width - cutPx) * 0.25)));
      cr.style.setProperty("--nb-conv-fade-cut", `${cutPx}px`);
      cr.style.setProperty("--nb-conv-fade-span", `${spanPx}px`);
    }
    return true;
  }

  const SB_SETTINGS_LABEL_RE = /^(?:settings|系统设置|设置|preferences|偏好设置)$/i;

  function isSidebarSettingsControl(el) {
    if (!el || typeof el.matches !== "function") return false;
    if (el.matches('[data-testid="settings-button"], [data-nb-sb-role="account-settings"], a[href*="settings" i]')) {
      return true;
    }
    const tid = (el.getAttribute?.("data-testid") || "").toLowerCase();
    if (tid.includes("settings")) return true;
    const hasFolderSvg = Boolean(el.querySelector?.('svg[class*="folder" i]'));
    if (hasFolderSvg) return false;
    const aria = (el.getAttribute?.("aria-label") || "").trim();
    const title = (el.getAttribute?.("title") || "").trim();
    if (SB_SETTINGS_LABEL_RE.test(aria) || SB_SETTINGS_LABEL_RE.test(title)) {
      return true;
    }
    if (el.querySelector?.('svg[class*="settings" i], svg[class*="cog" i], svg[class*="gear" i]')) {
      const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt || SB_SETTINGS_LABEL_RE.test(txt)) return true;
    }
    return false;
  }

  function isSidebarAccountOrSettingsEl(el) {
    if (!el) return false;
    if (el.id === "ag-sidebar-account-btn") return true;
    if (el.closest?.('#ag-sidebar-account-btn, [data-testid="settings-button"], [data-nb-sb-role="account-footer"], [data-nb-sb-role="account-profile"], [data-nb-sb-role="account-settings"]')) {
      return true;
    }
    return isSidebarSettingsControl(el);
  }

  function clearSidebarIcoAttrs(rootEl) {
    if (!rootEl) return;
    if (rootEl.tagName?.toLowerCase() === "svg") {
      if (rootEl.hasAttribute?.("data-nb-sb-ico")) rootEl.removeAttribute("data-nb-sb-ico");
      return;
    }
    rootEl.querySelectorAll?.("svg[data-nb-sb-ico]")?.forEach((sv) => {
      sv.removeAttribute("data-nb-sb-ico");
    });
  }

  function tagFolderSvgInProjectRow(pr) {
    if (!pr || isSidebarAccountOrSettingsEl(pr)) return;
    const svgs = pr.querySelectorAll("svg");
    for (let s = 0; s < svgs.length; s++) {
      const sv = svgs[s];
      if (isSidebarAccountOrSettingsEl(sv)) continue;
      const innerBtn = sv.closest("button");
      if (innerBtn && innerBtn !== pr) continue;
      const cls = String(sv.getAttribute("class") || "");
      if (SB_NON_FOLDER_ICO_RE.test(cls)) continue;
      if (sv.getAttribute("data-nb-sb-ico") !== "folder") {
        sv.setAttribute("data-nb-sb-ico", "folder");
      }
      break;
    }
  }

  function findSidebarSectionHeader(sb) {
    const isSafeHeaderRow = (el) =>
      Boolean(
        el &&
        el !== sb &&
        el.tagName !== "BUTTON" &&
        !el.querySelector?.('a[href^="/c/"], [data-testid="conversation-row-sidebar"], [data-nb-sb-role="project-row"], [data-nb-sb-role="conv-row"]') &&
        el.querySelectorAll?.("button").length <= 5
      );
    const cached = sb.querySelector('[data-nb-sb-role="section-header"]');
    if (cached && cached.isConnected && sb.contains(cached)) {
      const parent = cached.parentElement;
      const cachedBtns = cached.querySelectorAll?.("button").length || 0;
      const parentHasMore =
        cachedBtns <= 1 &&
        isSafeHeaderRow(parent) &&
        (parent.querySelectorAll?.("button").length || 0) >= 2 &&
        (parent.children?.length || 0) <= 6;
      if (isSafeHeaderRow(cached) && !parentHasMore) return cached;
      cached.removeAttribute("data-nb-sb-role");
    }
    const textNodes = sb.querySelectorAll("div, span, p, h2, h3, button");
    for (let i = 0; i < textNodes.length; i++) {
      const tn = textNodes[i];
      const isPlainLeaf = tn.children.length === 0;
      const isSvgButton =
        tn.tagName === "BUTTON" &&
        Array.from(tn.children).every((c) => c.tagName?.toLowerCase() === "svg");
      if (!isPlainLeaf && !isSvgButton) continue;
      if (tn.closest('[data-testid="conversation-row-sidebar"], [data-nb-sb-role="conv-row"], [data-nb-sb-role="project-row"]')) continue;
      const t = (tn.textContent || "").replace(/\s+/g, " ").trim();
      if (/^(?:项目|项目管理|工作区|工作空间|Workspaces?|Projects?)$/i.test(t)) {
        const ownerBtn = tn.closest?.("button") || null;
        if (ownerBtn) {
          let hdr = ownerBtn.parentElement;
          let matched = null;
          for (let step = 0; step < 4 && hdr && hdr !== sb; step++) {
            if (
              hdr.querySelector('a[href^="/c/"], [data-testid="conversation-row-sidebar"], [data-nb-sb-role="project-row"], [data-nb-sb-role="conv-row"]') ||
              hdr.querySelectorAll("button").length > 5 ||
              hdr.children.length > 6
            ) {
              break;
            }
            const btns = Array.from(hdr.querySelectorAll("button"));
            if (btns.some((b) => b !== ownerBtn)) {
              matched = hdr;
              break;
            }
            hdr = hdr.parentElement;
          }
          const finalHdr = matched || ownerBtn.parentElement;
          if (finalHdr && finalHdr !== sb && !finalHdr.querySelector('a[href^="/c/"], [data-testid="conversation-row-sidebar"]')) {
            return finalHdr;
          }
          continue;
        }
        let hdr = tn.parentElement;
        let matched = null;
        for (let step = 0; step < 3 && hdr && hdr !== sb; step++) {
          if (
            hdr.querySelector('a[href^="/c/"], [data-testid="conversation-row-sidebar"], [data-nb-sb-role="project-row"], [data-nb-sb-role="conv-row"]') ||
            hdr.querySelectorAll("button").length > 3 ||
            hdr.children.length > 4
          ) {
            break;
          }
          if (hdr.querySelector("button")) {
            matched = hdr;
            break;
          }
          hdr = hdr.parentElement;
        }
        const finalHdr = matched || tn.parentElement;
        if (finalHdr && finalHdr !== sb && !finalHdr.querySelector('a[href^="/c/"], [data-testid="conversation-row-sidebar"]')) {
          return finalHdr;
        }
      }
    }
    return null;
  }

  function findSidebarAccountFooter(sb, sectionHeaderEl) {
    const settingsBtn = sb.querySelector('[data-testid="settings-button"]');
    const accountBtn = sb.querySelector("#ag-sidebar-account-btn");
    const isSafeFooterBox = (el) =>
      Boolean(
        el &&
        el !== sb &&
        el !== settingsBtn &&
        el !== accountBtn &&
        (!sectionHeaderEl || !el.contains(sectionHeaderEl)) &&
        !el.querySelector('[data-testid="conversation-row-sidebar"], a[href^="/c/"]')
      );
    const cached = sb.querySelector('[data-nb-sb-role="account-footer"]');
    if (cached) {
      if (
        cached.isConnected &&
        sb.contains(cached) &&
        isSafeFooterBox(cached) &&
        (!settingsBtn || cached.contains(settingsBtn)) &&
        (!accountBtn || cached.contains(accountBtn))
      ) {
        return cached;
      }
      cached.removeAttribute("data-nb-sb-role");
    }
    if (settingsBtn && accountBtn) {
      let cur = settingsBtn.parentElement;
      for (let step = 0; step < 4 && cur && cur !== sb; step++) {
        if (isSafeFooterBox(cur) && cur.contains(accountBtn)) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }
    const anchor = settingsBtn || accountBtn;
    if (anchor) {
      let cur = anchor.parentElement;
      for (let step = 0; step < 3 && cur && cur !== sb; step++) {
        if (isSafeFooterBox(cur)) {
          const ft = cur.textContent || "";
          if (ft.includes("@") || Boolean(cur.querySelector("img"))) {
            return cur;
          }
        }
        cur = cur.parentElement;
      }
      if (isSafeFooterBox(anchor.parentElement)) {
        return anchor.parentElement;
      }
    }
    const imgs = sb.querySelectorAll("img");
    for (let i = imgs.length - 1; i >= 0; i--) {
      let cur = imgs[i].parentElement;
      for (let step = 0; step < 3 && cur && cur !== sb; step++) {
        if (isSafeFooterBox(cur)) {
          const ft = cur.textContent || "";
          if (ft.includes("@") || cur.querySelector("button")) {
            return cur;
          }
        }
        cur = cur.parentElement;
      }
    }
    return null;
  }

  function tagAccountFooterControls(accountFooter, sb) {
    if (accountFooter) {
      setSbRoleAttr(accountFooter, "account-footer");
      clearSidebarIcoAttrs(accountFooter);
      accountFooter.querySelectorAll("button, a").forEach((b) => {
        const bTxt = (b.textContent || "").trim();
        const isProfile = b.id === "ag-sidebar-account-btn" || bTxt.includes("@") || Boolean(b.querySelector("img"));
        if (isProfile) {
          setSbRoleAttr(b, "account-profile");
          b.removeAttribute("data-nb-sb-open");
          b.removeAttribute("data-nb-sb-current-project");
          clearSidebarIcoAttrs(b);
        } else if (isSidebarSettingsControl(b) || (!bTxt && Boolean(b.querySelector("svg")))) {
          setSbRoleAttr(b, "account-settings");
          b.removeAttribute("data-nb-sb-open");
          b.removeAttribute("data-nb-sb-current-project");
          clearSidebarIcoAttrs(b);
        }
      });
    }
    if (sb) {
      sb.querySelectorAll('[data-testid="settings-button"], [data-nb-sb-role="account-settings"], [data-nb-sb-role="account-profile"], #ag-sidebar-account-btn').forEach((el) => {
        if (el.id === "ag-sidebar-account-btn") {
          setSbRoleAttr(el, "account-profile");
        } else if (isSidebarSettingsControl(el)) {
          setSbRoleAttr(el, "account-settings");
        }
        el.removeAttribute("data-nb-sb-open");
        el.removeAttribute("data-nb-sb-current-project");
        clearSidebarIcoAttrs(el);
      });
    }
  }

  const setRole = setSbRoleAttr;

  function decorateSidebarRowNode(row, sbCtx) {
    if (!(row instanceof Element)) return null;
    const { sectionHeaderEl, accountFooter } = sbCtx;
    if (sectionHeaderEl && sectionHeaderEl.contains(row) && row !== accountFooter) return null;
    if (accountFooter && (row === accountFooter || accountFooter.contains(row))) return null;
    if (isSidebarAccountOrSettingsEl(row)) {
      if (isSidebarSettingsControl(row)) {
        setSbRoleAttr(row, "account-settings");
        row.removeAttribute("data-nb-sb-open");
        row.removeAttribute("data-nb-sb-current-project");
      } else if (row.id === "ag-sidebar-account-btn") {
        setSbRoleAttr(row, "account-profile");
        row.removeAttribute("data-nb-sb-open");
        row.removeAttribute("data-nb-sb-current-project");
      }
      clearSidebarIcoAttrs(row);
      return "account-footer";
    }
    if (row.closest('[data-nb-sb-role="conv-actions"]')) return null;

    const parentConv = row.closest('[data-testid="conversation-row-sidebar"], [data-nb-sb-role="conv-row"]');
    if (parentConv && parentConv !== row) return null;

    const txt = (row.textContent || "").replace(/\s+/g, " ").trim();
    const tid = (row.getAttribute("data-testid") || "").toLowerCase();
    const href = row.getAttribute("href") || "";
    const isOfficialConv = tid === "conversation-row-sidebar" || (row.tagName === "A" && href.startsWith("/c/"));

    if (!isOfficialConv && (!txt || /^[\u00b7\u2022\u2026\u22ef+\-×✕✓]$/.test(txt))) return null;

    const inTopNavZone = sectionHeaderEl ? isBeforeNode(sectionHeaderEl, row) : !isOfficialConv;

    if (tid.includes("new-conversation") || /^(?:\+?\s*)?(新建对话|新对话|新建会话|New conversation|New chat)$/i.test(txt)) {
      setSbRoleAttr(row, "new-chat");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "new-chat") ic.setAttribute("data-nb-sb-ico", "new-chat");
      sbCtx.newChatEl = row;
      return "new-chat";
    }
    let navPluginsEl = null;
    if (inTopNavZone && (tid.includes("automations") || /\/automations\b/i.test(href) || /^(自动化任务|自动化|Automations)(?:\s+\d+)?$/i.test(txt))) {
      setRole(row, "nav-item", "automation");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "automation") ic.setAttribute("data-nb-sb-ico", "automation");
      sbCtx.navAutoEl = row;
      return "nav-item";
    }
    if (inTopNavZone && (tid.includes("customizations") || tid.includes("skills") || /\/(?:customizations|skills)\b/i.test(href) || /^(技能与自定义|自定义|技能|Customizations|Skills)(?:\s+\d+)?$/i.test(txt))) {
      setRole(row, "nav-item", "skills");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "skills") ic.setAttribute("data-nb-sb-ico", "skills");
      sbCtx.navSkillsEl = row;
      return "nav-item";
    }
    if (
      inTopNavZone &&
      (
        /^(扩展插件|插件|扩展|插件管理|Plugins|Extensions|Plugin\s+Manager|Marketplace)(?:\s+\d+)?$/i.test(txt) ||
        tid.includes("plugins") ||
        tid.includes("extensions") ||
        /\/plugins\b/i.test(href)
      )
    ) {
      navPluginsEl = row;
      setRole(row, "nav-item", "plugins");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "plugins") ic.setAttribute("data-nb-sb-ico", "plugins");
      sbCtx.navPluginsEl = navPluginsEl;
      return "nav-item";
    }
    if (/^(收起|展开|显示更少|显示更多|查看全部|再显示\s*\d+\s*项|展开其余\s*\d+\s*项|Show\s+(?:less|more|\d+\s+more)|See\s+all)$/i.test(txt)) {
      setSbRoleAttr(row, "toggle-more");
      return "toggle-more";
    }
    if (sectionHeaderEl && !isAfterNode(sectionHeaderEl, row)) return null;

    const hasTime = /(\b\d+\s*(?:s|m|h|d|w|mo|y)(?:\s+ago)?|now|just\s+now|yesterday|刚刚|昨天|分钟前?|小时前?|天前?|周前?|月前?|个月前?|\d+\s*(?:秒|分|分钟|小时|天|周|月|个月|年)(?:前)?)$/i.test(txt);
    const hasExpandAttr = row.hasAttribute("aria-expanded") || row.hasAttribute("data-state");
    const hasSvg = Boolean(row.querySelector("svg"));

    if (isOfficialConv || hasTime || (!hasExpandAttr && !hasSvg)) {
      setSbRoleAttr(row, "conv-row");
      setSbActiveFlag(row);
      markConvRowTimes(row);
      markConvRowActions(row);
      markConvRowTitle(row);
      setSbRunningFlag(row, Boolean(sbCtx.fastOnly));
      sbCtx.convRows.push(row);
      return "conv-row";
    }

    setSbRoleAttr(row, "project-row");
    if (row.getAttribute("aria-expanded") === "true" || row.getAttribute("data-state") === "open") {
      if (row.getAttribute("data-nb-sb-open") !== "1") row.setAttribute("data-nb-sb-open", "1");
    } else if (row.hasAttribute("data-nb-sb-open")) {
      row.removeAttribute("data-nb-sb-open");
    }
    setSbActiveFlag(row);
    tagFolderSvgInProjectRow(row);
    const localSpans = row.querySelectorAll("span, div");
    for (let k = 0; k < localSpans.length; k++) {
      const sp = localSpans[k];
      if (sp.children.length > 0) continue;
      const stxt = (sp.textContent || "").trim();
      if (/^[·•\s]*(这台电脑|此电脑|This\s+(?:PC|Mac|Computer)|Local)$/i.test(stxt)) {
        if (sp.getAttribute("data-nb-sb-local-suffix") !== "1") sp.setAttribute("data-nb-sb-local-suffix", "1");
        const prev = sp.previousElementSibling;
        if (prev && prev.children.length === 0 && /^[·•]$/.test((prev.textContent || "").trim())) {
          if (prev.getAttribute("data-nb-sb-local-suffix") !== "1") prev.setAttribute("data-nb-sb-local-suffix", "1");
        }
      }
    }
    return "project-row";
  }

  function decorateSidebarFolderSvgs(scopeEl, sbCtx) {
    if (!scopeEl) return;
    const { sectionHeaderEl, accountFooter } = sbCtx;
    const svgs = scopeEl.tagName?.toLowerCase() === "svg"
      ? [scopeEl]
      : scopeEl.querySelectorAll("svg");
    for (let s = 0; s < svgs.length; s++) {
      const sv = svgs[s];
      if (sv.hasAttribute("data-nb-sb-ico")) continue;
      if (sv.closest('[data-nb-sb-role="conv-row"], [data-nb-sb-role="section-header"], [data-nb-sb-role="toggle-more"], [data-nb-sb-role="new-chat"], [data-nb-sb-role="nav-item"], [data-nb-sb-role="account-footer"], [data-nb-sb-role="account-profile"], [data-nb-sb-role="account-settings"], [data-testid="settings-button"], #ag-sidebar-account-btn, a[href*="settings" i]')) continue;
      if (isSidebarAccountOrSettingsEl(sv)) {
        clearSidebarIcoAttrs(sv);
        continue;
      }
      const pRow = sv.closest('[data-nb-sb-role="project-row"]');
      if (pRow && pRow.querySelector('svg[data-nb-sb-ico="folder"]')) continue;
      if (sectionHeaderEl && !isAfterNode(sectionHeaderEl, sv)) continue;
      if (accountFooter && (accountFooter.contains(sv) || isAfterNode(accountFooter, sv))) continue;
      const cls = String(sv.getAttribute("class") || "");
      if (SB_NON_FOLDER_ICO_RE.test(cls)) continue;
      const ctrlParent = sv.closest('button, a, [role="button"]');
      if (ctrlParent) {
        if (isSidebarAccountOrSettingsEl(ctrlParent)) continue;
        const bTxt = (ctrlParent.textContent || "").trim();
        if (!bTxt || /^[\u00b7\u2022\u2026\u22ef+\-×✕✓]$/.test(bTxt)) continue;
      }
      const holder = sv.parentElement?.parentElement || sv.parentElement;
      if (!holder || !(holder.textContent || "").trim()) continue;
      sv.setAttribute("data-nb-sb-ico", "folder");
    }
  }

  function syncSidebarWorkspaceActiveDiff(sb, convRows, sectionHeaderEl, accountFooter) {
    const desiredHasActive = new Set();
    const desiredCurrentProj = new Set();
    const desiredHasRunningProj = new Set();
    const activeConvRows = [];
    const runningConvRows = [];
    for (let i = 0; i < convRows.length; i++) {
      const cr = convRows[i];
      const isAct = cr.getAttribute("data-nb-sb-active") === "1";
      const isRun = cr.getAttribute("data-nb-sb-running") === "1";
      if (isAct) activeConvRows.push(cr);
      if (isRun) runningConvRows.push(cr);
      let wr = cr.parentElement;
      for (let step = 0; step < 4 && wr && wr !== sb; step++) {
        if ((sectionHeaderEl && wr.contains(sectionHeaderEl)) || (accountFooter && wr.contains(accountFooter))) {
          wr = wr.parentElement;
          continue;
        }
        const projBtns = wr.querySelectorAll('[data-nb-sb-role="project-row"]');
        if (projBtns.length === 1) {
          setSbRoleAttr(wr, "workspace-group");
          if (isAct) {
            desiredHasActive.add(wr);
            desiredCurrentProj.add(projBtns[0]);
          }
          if (isRun) {
            desiredHasRunningProj.add(projBtns[0]);
          }
          break;
        }
        wr = wr.parentElement;
      }
    }

    // 兼容新版扁平虚拟化侧栏（project-row 与 conv-row 为同级绝对定位兄弟，不存在外层 workspace-group）：
    // 按垂直位置找出首位项目行（免顶部分隔线）、当前激活会话及所有运行中会话正上方的所属项目行
    const allProjRows = Array.from(sb.querySelectorAll('[data-nb-sb-role="project-row"]'));
    let firstProj = null;
    let firstTop = Infinity;
    const projPositions = [];
    for (let i = 0; i < allProjRows.length; i++) {
      const pr = allProjRows[i];
      const r = pr.getBoundingClientRect?.();
      const top = r && r.height > 0 ? r.top : i * 1000;
      projPositions.push({ el: pr, top });
      if (top < firstTop) {
        firstTop = top;
        firstProj = pr;
      }
    }
    const resolveOwnerProj = (cr) => {
      const crRect = cr.getBoundingClientRect?.();
      if (!crRect || crRect.height <= 0) return null;
      let owner = null;
      let ownerTop = -Infinity;
      for (let j = 0; j < projPositions.length; j++) {
        const p = projPositions[j];
        if (p.top <= crRect.top + 2 && p.top > ownerTop) {
          ownerTop = p.top;
          owner = p.el;
        }
      }
      return owner;
    };
    if (desiredCurrentProj.size === 0 && activeConvRows.length > 0 && projPositions.length > 0) {
      for (let i = 0; i < activeConvRows.length; i++) {
        const owner = resolveOwnerProj(activeConvRows[i]);
        if (owner) desiredCurrentProj.add(owner);
      }
    }
    if (runningConvRows.length > 0 && projPositions.length > 0) {
      for (let i = 0; i < runningConvRows.length; i++) {
        const owner = resolveOwnerProj(runningConvRows[i]);
        if (owner) desiredHasRunningProj.add(owner);
      }
    }

    sb.querySelectorAll("[data-nb-sb-first-project]").forEach((n) => {
      if (n !== firstProj) n.removeAttribute("data-nb-sb-first-project");
    });
    if (firstProj && firstProj.getAttribute("data-nb-sb-first-project") !== "1") {
      firstProj.setAttribute("data-nb-sb-first-project", "1");
    }

    sb.querySelectorAll("[data-nb-sb-has-active]").forEach((n) => {
      if (!desiredHasActive.has(n)) n.removeAttribute("data-nb-sb-has-active");
    });
    sb.querySelectorAll("[data-nb-sb-current-project]").forEach((n) => {
      if (!desiredCurrentProj.has(n)) n.removeAttribute("data-nb-sb-current-project");
    });
    sb.querySelectorAll("[data-nb-sb-has-running]").forEach((n) => {
      if (!desiredHasRunningProj.has(n)) n.removeAttribute("data-nb-sb-has-running");
    });
    for (const wr of desiredHasActive) {
      if (wr.getAttribute("data-nb-sb-has-active") !== "1") wr.setAttribute("data-nb-sb-has-active", "1");
    }
    for (const pr of desiredCurrentProj) {
      if (pr.getAttribute("data-nb-sb-current-project") !== "1") pr.setAttribute("data-nb-sb-current-project", "1");
    }
    for (const pr of desiredHasRunningProj) {
      if (pr.getAttribute("data-nb-sb-has-running") !== "1") pr.setAttribute("data-nb-sb-has-running", "1");
    }
  }

  function isSidebarDragGhostCandidate(el) {
    if (!el || !(el instanceof Element)) return false;
    const role = el.getAttribute?.("role") || "";
    if (role === "dialog" || role === "menu" || role === "listbox" || role === "tooltip") return false;
    if (el.id === "root" || el.id === "app" || (el.id && (el.id.startsWith("ag-") || el.id.startsWith("nb-")))) return false;
    if (el.closest?.('[data-mention-menu], [data-radix-menu-content], [role="dialog"], [role="menu"]')) return false;
    if (el.querySelector?.('input, textarea, [role="dialog"], [role="menu"], [role="listbox"]')) return false;
    const rect = el.getBoundingClientRect?.();
    if (!rect || rect.width < 120 || rect.width > 480 || rect.height < 24 || rect.height > 88) return false;
    const st = getComputedStyle(el);
    const rawStyle = el.getAttribute?.("style") || "";
    const isFixedOrOverlay = st.position === "fixed" || /position:\s*fixed/i.test(rawStyle);
    const hasTranslate = /translate(?:3d)?\(/i.test(rawStyle) || (st.transform && st.transform !== "none");
    const isGrabCursor = st.cursor === "grabbing" || /cursor:\s*grabbing/i.test(rawStyle);
    const isPointerNone = st.pointerEvents === "none" || /pointer-events:\s*none/i.test(rawStyle);
    if (el.getAttribute?.("data-dragging") === "true" || el.getAttribute?.("aria-grabbed") === "true") return true;
    return isFixedOrOverlay && (hasTranslate || isGrabCursor || isPointerNone);
  }

  function syncSidebarDragVisuals(sb, dragCtx) {
    if (!sb || !(sb instanceof Element)) return;
    // 非拖拽态 O(1) 零成本早退：避免滚动或普通 DOM 变动触发全侧栏 div/li 扫描与布局读取
    const hasDragHint =
      Boolean(dragCtx?.pointerActive) ||
      Boolean(typeof window !== "undefined" && window.__ag_sidebar_drag_state && (window.__ag_sidebar_drag_state.dragging || window.__ag_sidebar_drag_state.armed)) ||
      sb.hasAttribute("data-nb-sb-dragging-active") ||
      Boolean(sb.querySelector?.('.border-dashed, [data-dragging="true"], [aria-grabbed="true"], [data-nb-sb-drop-slot], [data-nb-sb-dragging], [data-nb-sb-shift]'));
    if (!hasDragHint) return;
    const hideDropGuide = () => {
      if (typeof document.getElementById !== "function") return;
      const g = document.getElementById("nb-sb-drop-guide");
      if (g && g.style) {
        g.style.display = "none";
        g.style.opacity = "0";
      }
    };
    const showDropGuide = (left, top, width, height) => {
      if (typeof document.getElementById !== "function" || typeof document.createElement !== "function" || !document.body) return;
      let g = document.getElementById("nb-sb-drop-guide");
      if (!g) {
        g = document.createElement("div");
        g.id = "nb-sb-drop-guide";
        if (typeof g.setAttribute === "function") g.setAttribute("data-nb-injected", "1");
        document.body.appendChild(g);
      }
      if (!g.style) return;
      const rx = Math.round(left);
      const ry = Math.round(top);
      const rw = Math.max(40, Math.round(width));
      const rh = Math.max(22, Math.round(height));
      g.style.left = "0px";
      g.style.top = "0px";
      g.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      g.style.width = `${rw}px`;
      g.style.height = `${rh}px`;
      g.style.display = "block";
      g.style.opacity = "1";
      if (typeof g.setAttribute === "function") {
        g.setAttribute("data-nb-guide-left", String(rx));
        g.setAttribute("data-nb-guide-top", String(ry));
      }
    };
    const clearAllShifts = () => {
      sb.querySelectorAll("[data-nb-sb-shift]").forEach((n) => n.removeAttribute("data-nb-sb-shift"));
    };
    const parseComputedTranslateY = (el) => {
      if (!el || typeof getComputedStyle !== "function") return 0;
      try {
        const tr = String(getComputedStyle(el)?.translate || "").trim();
        if (!tr || tr === "none") return 0;
        const parts = tr.split(/\s+/);
        if (parts.length < 2) return 0;
        const y = parseFloat(parts[1]);
        return Number.isFinite(y) ? y : 0;
      } catch {
        return 0;
      }
    };

    // 统一合并实时指针状态：确保 MutationObserver / scroll 回调不会丢失正在拖拽中的 pointerY 与 startRow
    let effCtx = dragCtx || null;
    if (!effCtx && typeof window !== "undefined" && window.__ag_sidebar_drag_state) {
      const dst = window.__ag_sidebar_drag_state;
      if (dst && (dst.dragging || dst.armed)) {
        effCtx = {
          pointerActive: Boolean(dst.dragging || dst.armed),
          pointerY: Number.isFinite(dst.lastY) ? dst.lastY : null,
          startRow: dst.startRow || null
        };
      }
    }

    const rawSlots = [];
    const candSlots = sb.querySelectorAll("div, li");
    for (let i = 0; i < candSlots.length; i++) {
      const el = candSlots[i];
      const cls = typeof el.className === "string" ? el.className : "";
      const rawStyle = el.getAttribute?.("style") || "";
      const mayDashed = /\bborder-dashed\b/.test(cls) || /border[^;]*dashed/i.test(rawStyle);
      if (!mayDashed) continue;
      const rect = el.getBoundingClientRect?.();
      if (!rect || rect.width < 80 || rect.height < 20 || rect.height > 96) continue;
      rawSlots.push(el);
    }
    const desiredDropSlots = new Set(
      rawSlots.filter((el) => !rawSlots.some((other) => other !== el && el.contains(other)))
    );

    const sectionHeaderEl = sb.querySelector?.('[data-nb-sb-role="section-header"]') || null;
    const accountFooter = sb.querySelector?.('[data-nb-sb-role="account-footer"]') || null;
    const isExcludedDragEl = (el) => {
      if (!el || el === sb) return true;
      for (const slot of desiredDropSlots) {
        if (slot === el || slot.contains(el) || el.contains(slot)) return true;
      }
      if (sectionHeaderEl && (el === sectionHeaderEl || sectionHeaderEl.contains(el) || el.contains(sectionHeaderEl))) return true;
      if (accountFooter && (el === accountFooter || accountFooter.contains(el) || el.contains(accountFooter))) return true;
      if (el.closest?.('[data-nb-sb-role="nav-group"], [data-nb-sb-role="new-chat"], [data-nb-sb-role="nav-item"]')) return true;
      const r = el.getBoundingClientRect?.();
      if (!r || r.width < 100 || r.height < 18 || r.height > 110) return true;
      return false;
    };
    const pickSingleOuter = (list) => {
      const uniq = [];
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!el || uniq.includes(el)) continue;
        uniq.push(el);
      }
      const outer = uniq.filter((el) => !uniq.some((other) => other !== el && other.contains(el)));
      // 硬性基数保护：同一时刻最多只能命中 1 个真实拖拽行，超过 1 个直接清空防止误标列表
      return outer.length === 1 ? outer : [];
    };
    const parseZ = (el, st) => {
      const rawStyle = el.getAttribute?.("style") || "";
      const m = rawStyle.match(/z-index\s*:\s*(-?\d+)/i);
      if (m) return parseInt(m[1], 10);
      const cz = parseInt(st?.zIndex, 10);
      return Number.isFinite(cz) ? cz : 0;
    };

    const activeSlot = desiredDropSlots.size > 0;
    const pointerActive = Boolean(effCtx && effCtx.pointerActive);
    const pointerY = effCtx && Number.isFinite(effCtx.pointerY) ? effCtx.pointerY : null;
    let pickedDragging = [];

    // Tier 1: 显式拖拽属性
    const explicitList = [];
    const explicitDrag = sb.querySelectorAll('[data-dragging="true"], [aria-grabbed="true"]');
    for (let i = 0; i < explicitDrag.length; i++) {
      if (!isExcludedDragEl(explicitDrag[i])) explicitList.push(explicitDrag[i]);
    }
    pickedDragging = pickSingleOuter(explicitList);

    // 预扫候选列表供 Tier 2a / 2b / 2c 使用
    let scannedRows = null;
    const getScannedRows = () => {
      if (scannedRows) return scannedRows;
      scannedRows = [];
      const seen = new Set();
      const sbRows = sb.querySelectorAll(
        '[data-nb-sb-role="project-row"], [data-nb-sb-role="workspace-group"], div[style*="transform"], div[style*="position: fixed"], div[style*="cursor: grabbing"], div[style*="z-index"], [class*="shadow-"]'
      );
      for (let i = 0; i < sbRows.length; i++) {
        const el = sbRows[i];
        if (seen.has(el) || isExcludedDragEl(el)) continue;
        seen.add(el);
        const st = getComputedStyle(el) || {};
        scannedRows.push({ el, st, z: parseZ(el, st) });
      }
      return scannedRows;
    };

    // Tier 2a: position: fixed 或 cursor: grabbing
    if (!pickedDragging.length && (activeSlot || pointerActive)) {
      const fixedOrGrab = [];
      for (const item of getScannedRows()) {
        const rawStyle = item.el.getAttribute?.("style") || "";
        const isFixed = item.st.position === "fixed" || item.el.style?.position === "fixed" || /position:\s*fixed/i.test(rawStyle);
        const isGrabbing = item.st.cursor === "grabbing" || item.el.style?.cursor === "grabbing" || /cursor:\s*grabbing/i.test(rawStyle);
        if (isFixed || isGrabbing) fixedOrGrab.push(item.el);
      }
      pickedDragging = pickSingleOuter(fixedOrGrab);
    }

    // Tier 2b: 严格最高正数 z-index（支持 z-index: 1、z-10、z-50 等；所有 z-index: 0 自然排除）
    if (!pickedDragging.length && (activeSlot || pointerActive)) {
      let maxZ = 0;
      const rows = getScannedRows();
      for (const item of rows) {
        if (item.z > maxZ) maxZ = item.z;
      }
      if (maxZ >= 1) {
        const topZ = rows.filter((item) => item.z === maxZ).map((item) => item.el);
        pickedDragging = pickSingleOuter(topZ);
      }
    }

    // Tier 2c: 拖拽槽存在时，唯一带有原生阴影的候选行（命中无高 z-index 的宿主阴影拖卡）
    if (!pickedDragging.length && activeSlot) {
      const shadowed = [];
      for (const item of getScannedRows()) {
        const bs = String(item.st.boxShadow || "");
        if (bs && bs !== "none") shadowed.push(item.el);
      }
      pickedDragging = pickSingleOuter(shadowed);
    }

    // Tier 2d: 拖拽槽存在且有按下起拖行时，匹配 pointerY ± 48px 内的 startRow
    if (!pickedDragging.length && activeSlot && effCtx && effCtx.startRow) {
      const sr = effCtx.startRow;
      if (sr.isConnected !== false && sb.contains(sr) && !isExcludedDragEl(sr)) {
        const rect = sr.getBoundingClientRect?.();
        const top = rect && Number.isFinite(rect.top) ? rect.top : null;
        const bottom = rect && Number.isFinite(rect.bottom) ? rect.bottom : (rect && top !== null ? top + rect.height : null);
        if (pointerY === null || (top !== null && bottom !== null && pointerY >= top - 48 && pointerY <= bottom + 48)) {
          pickedDragging = [sr];
        }
      }
    }

    const desiredDragging = new Set(pickedDragging);

    // 检测 body 层悬浮拖拽幽灵卡（如 dnd-kit DragOverlay）
    const preliminaryDrag = desiredDropSlots.size > 0 || desiredDragging.size > 0;
    const ghostCandidates = [];
    if ((preliminaryDrag || pointerActive) && document.body?.children) {
      const children = document.body.children;
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (!ch || !(ch instanceof Element)) continue;
        if (isSidebarDragGhostCandidate(ch)) {
          if (!ghostCandidates.includes(ch)) ghostCandidates.push(ch);
        } else if (ch.querySelector) {
          const inner = ch.querySelector('[data-dragging="true"], [aria-grabbed="true"], div[style*="translate"], div[style*="position: fixed"]');
          if (inner && isSidebarDragGhostCandidate(inner) && !ghostCandidates.includes(inner)) {
            ghostCandidates.push(inner);
          }
        }
      }
    }
    const desiredGhosts = new Set(ghostCandidates.length === 1 ? ghostCandidates : []);
    const activeDrag = desiredDropSlots.size > 0 || desiredDragging.size > 0 || desiredGhosts.size > 0;

    // 1:1 跟手虚位与平滑让位计算（彻底抛弃旧版“只找最大静止空隙”的错位逻辑）
    const desiredMisaligned = new Set();
    const desiredShifts = new Map();
    let guideRect = null;

    if (activeDrag) {
      const sbRect = sb.getBoundingClientRect?.() || null;
      const hdrRect = sectionHeaderEl?.getBoundingClientRect?.() || null;
      const footRect = accountFooter?.getBoundingClientRect?.() || null;
      const listTop = hdrRect && Number.isFinite(hdrRect.bottom)
        ? hdrRect.bottom
        : (sbRect && Number.isFinite(sbRect.top) ? sbRect.top : 0);
      const listBottom = footRect && Number.isFinite(footRect.top)
        ? footRect.top
        : (sbRect && Number.isFinite(sbRect.bottom) ? sbRect.bottom : 1e6);

      const isSameOrRelatedToDragged = (node) => {
        for (const dr of desiredDragging) {
          if (node === dr || dr.contains(node) || node.contains(dr)) return true;
        }
        for (const sl of desiredDropSlots) {
          if (node === sl || sl.contains(node) || node.contains(sl)) return true;
        }
        return false;
      };

      // 收集可视区域内全部非拖拽态兄弟项目行（包含刚滚入视口、尚未补标 project-row 的同级虚拟化行）
      const taggedProjRows = Array.from(sb.querySelectorAll('[data-nb-sb-role="project-row"]'));
      const candidateSet = new Set(taggedProjRows);
      const listParents = new Set();
      for (let i = 0; i < taggedProjRows.length; i++) {
        const p = taggedProjRows[i].parentElement;
        if (p && p !== sb) listParents.add(p);
        if (p && p.parentElement && p.parentElement !== sb) listParents.add(p.parentElement);
      }
      for (const lp of listParents) {
        const kids = lp.children || [];
        for (let k = 0; k < kids.length; k++) {
          const ch = kids[k];
          if (!ch || ch.nodeType !== 1 || candidateSet.has(ch)) continue;
          const role = ch.getAttribute?.("data-nb-sb-role") || "";
          if (role === "conv-row" || role === "toggle-more" || role === "section-header" || role === "account-footer" || role === "nav-group") continue;
          if (ch.querySelector?.('[data-nb-sb-role="project-row"], [data-nb-sb-role="conv-row"], [data-testid="conversation-row-sidebar"], [data-nb-sb-role="section-header"], [data-nb-sb-role="account-footer"]')) continue;
          if (isSameOrRelatedToDragged(ch)) continue;
          const cr = ch.getBoundingClientRect?.();
          if (!cr || cr.width < 80 || cr.height < 20 || cr.height > 64) continue;
          if (String(ch.textContent || "").trim().length === 0) continue;
          candidateSet.add(ch);
        }
      }

      const rawCandidates = Array.from(candidateSet).filter(
        (el) => !Array.from(candidateSet).some((other) => other !== el && other.contains(el))
      );

      const visibleProjectRows = [];
      for (let i = 0; i < rawCandidates.length; i++) {
        const pr = rawCandidates[i];
        if (isSameOrRelatedToDragged(pr)) continue;
        if (sectionHeaderEl && (pr === sectionHeaderEl || sectionHeaderEl.contains(pr))) continue;
        if (accountFooter && (pr === accountFooter || accountFooter.contains(pr))) continue;
        if (pr.closest?.('[data-nb-sb-role="nav-group"], [data-nb-sb-role="new-chat"], [data-nb-sb-role="nav-item"]')) continue;

        const prStyle = typeof getComputedStyle === "function" ? (getComputedStyle(pr) || {}) : {};
        if (prStyle.display === "none" || prStyle.visibility === "hidden" || (prStyle.opacity !== "" && Number(prStyle.opacity) === 0)) continue;
        let shiftTarget = pr;
        const wg = pr.closest?.('[data-nb-sb-role="workspace-group"]');
        if (wg && wg !== sb && !isSameOrRelatedToDragged(wg) && wg.querySelectorAll('[data-nb-sb-role="project-row"]').length === 1) {
          shiftTarget = wg;
        }
        const r = pr.getBoundingClientRect?.();
        if (!r || !Number.isFinite(r.top) || r.height < 16 || r.width < 60) continue;
        const rBottom = Number.isFinite(r.bottom) ? r.bottom : r.top + r.height;
        const curShiftY = parseComputedTranslateY(shiftTarget);
        const baseTop = r.top - curShiftY;
        const baseBottom = rBottom - curShiftY;
        if (baseBottom < listTop - 4 || baseTop > listBottom + 4) continue;
        visibleProjectRows.push({
          el: pr,
          shiftTarget,
          baseTop,
          baseBottom,
          baseMid: (baseTop + baseBottom) / 2,
          left: Number.isFinite(r.left) ? r.left : 0,
          width: r.width,
          height: baseBottom - baseTop
        });
      }
      visibleProjectRows.sort((a, b) => a.baseTop - b.baseTop);

      // 确定单一真实追踪 Y：优先实时鼠标指针 pointerY，次选悬浮拖卡中心 Y
      let trackY = pointerActive && pointerY !== null ? pointerY : null;
      if (trackY === null) {
        const dragVisual = desiredGhosts.values().next().value || desiredDragging.values().next().value || null;
        if (dragVisual) {
          const dr = dragVisual.getBoundingClientRect?.();
          if (dr && Number.isFinite(dr.top) && dr.height > 0) {
            const dBottom = Number.isFinite(dr.bottom) ? dr.bottom : dr.top + dr.height;
            const dMid = (dr.top + dBottom) / 2;
            if (dMid >= listTop - 48 && dMid <= listBottom + 48) {
              trackY = dMid;
            }
          }
        }
      }

      if (trackY !== null && visibleProjectRows.length > 0) {
        // 指针/拖卡实时跟手模式：始终隐藏宿主可能错位的原生 .border-dashed，只保留唯一跟手虚位
        for (const slot of desiredDropSlots) desiredMisaligned.add(slot);

        const heights = visibleProjectRows.map((r) => r.height).sort((a, b) => a - b);
        const medianH = heights[Math.floor(heights.length / 2)] || 32;
        const slotH = Math.min(34, Math.max(24, Math.round(medianH - 2)));
        const openGapThreshold = Math.max(22, medianH * 0.64);
        const refLeft = visibleProjectRows[0].left;
        const refWidth = visibleProjectRows[0].width;

        // 计算鼠标所在的目标插入槽位索引（0..n）
        let insertIdx = visibleProjectRows.length;
        for (let i = 0; i < visibleProjectRows.length; i++) {
          if (trackY < visibleProjectRows[i].baseMid) {
            insertIdx = i;
            break;
          }
        }

        let slotTop = listTop + 2;
        if (insertIdx === 0) {
          const first = visibleProjectRows[0];
          const topGap = Math.max(0, first.baseTop - listTop);
          if (topGap >= openGapThreshold) {
            slotTop = listTop + (topGap - slotH) / 2;
          } else {
            for (let i = 0; i < visibleProjectRows.length; i++) {
              desiredShifts.set(visibleProjectRows[i].shiftTarget, "down-full");
            }
            slotTop = Math.max(listTop + 1, first.baseTop + (28 - slotH) / 2);
          }
        } else if (insertIdx === visibleProjectRows.length) {
          const last = visibleProjectRows[visibleProjectRows.length - 1];
          const bottomAvail = Math.max(0, listBottom - last.baseBottom);
          if (bottomAvail >= slotH + 4) {
            slotTop = last.baseBottom + 2;
          } else {
            for (let i = 0; i < visibleProjectRows.length; i++) {
              desiredShifts.set(visibleProjectRows[i].shiftTarget, "up-full");
            }
            slotTop = Math.min(listBottom - slotH - 1, last.baseBottom - 28 + 2);
          }
        } else {
          const above = visibleProjectRows[insertIdx - 1];
          const below = visibleProjectRows[insertIdx];
          const existingGap = Math.max(0, below.baseTop - above.baseBottom);
          if (existingGap >= openGapThreshold) {
            slotTop = above.baseBottom + (existingGap - slotH) / 2;
          } else if (visibleProjectRows[0].baseTop - 14 >= listTop - 4) {
            // 对称让位（上行 -14px / 下行 +14px）：在鼠标正下方撕开 28px 真实空位，同时每行偏移 < 半行高，绝不引起落点差一行
            for (let i = 0; i < insertIdx; i++) {
              desiredShifts.set(visibleProjectRows[i].shiftTarget, "up");
            }
            for (let i = insertIdx; i < visibleProjectRows.length; i++) {
              desiredShifts.set(visibleProjectRows[i].shiftTarget, "down");
            }
            slotTop = (above.baseBottom + below.baseTop - slotH) / 2;
          } else {
            // 靠近顶部粘性标题时避免上行被标题遮挡：上行原地不动，下行顺移 +28px
            for (let i = insertIdx; i < visibleProjectRows.length; i++) {
              desiredShifts.set(visibleProjectRows[i].shiftTarget, "down-full");
            }
            slotTop = above.baseBottom + (28 + existingGap - slotH) / 2;
          }
        }

        const maxTop = Math.max(listTop + 1, listBottom - slotH - 1);
        slotTop = Math.max(listTop + 1, Math.min(maxTop, slotTop));
        guideRect = { left: refLeft, top: slotTop, width: refWidth, height: slotH };
      } else if (desiredDropSlots.size > 0 && visibleProjectRows.length > 0) {
        // 无指针坐标兜底（如键盘重排或纯 DOM 状态）：检测原生虚线框是否越界/重叠，仅错位时回退真实空位
        for (const slot of desiredDropSlots) {
          const sr = slot.getBoundingClientRect?.();
          if (!sr || !Number.isFinite(sr.top)) continue;
          const sBottom = Number.isFinite(sr.bottom) ? sr.bottom : sr.top + sr.height;
          let misaligned = Boolean(sectionHeaderEl) && sr.top < listTop - 3;
          if (!misaligned) {
            for (let i = 0; i < visibleProjectRows.length; i++) {
              const rr = visibleProjectRows[i];
              const overlap = Math.min(sBottom, rr.baseBottom) - Math.max(sr.top, rr.baseTop);
              if (overlap >= Math.min(sr.height, rr.height) * 0.35) {
                misaligned = true;
                break;
              }
            }
          }
          if (misaligned) desiredMisaligned.add(slot);
        }
        if (desiredMisaligned.size > 0) {
          const heights = visibleProjectRows.map((r) => r.height).sort((a, b) => a - b);
          const medianH = heights[Math.floor(heights.length / 2)] || 36;
          const refLeft = visibleProjectRows[0].left;
          const refWidth = visibleProjectRows[0].width;
          const minGap = Math.max(22, medianH * 0.62);
          let bestGap = null;
          const considerGap = (gTop, gBottom) => {
            const clampedTop = Math.max(listTop, gTop);
            const clampedBottom = Math.min(listBottom, gBottom);
            const gH = clampedBottom - clampedTop;
            if (gH >= minGap && (!bestGap || gH > bestGap.height)) {
              bestGap = { top: clampedTop, bottom: clampedBottom, height: gH };
            }
          };
          considerGap(listTop + 2, visibleProjectRows[0].baseTop);
          for (let i = 0; i < visibleProjectRows.length - 1; i++) {
            considerGap(visibleProjectRows[i].baseBottom, visibleProjectRows[i + 1].baseTop);
          }
          if (bestGap) {
            const guideH = Math.min(Math.max(28, medianH), Math.max(22, bestGap.height - 6));
            const guideTop = bestGap.top + (bestGap.height - guideH) / 2;
            guideRect = { left: refLeft, top: guideTop, width: refWidth, height: guideH };
          }
        }
      }
    }

    sb.querySelectorAll("[data-nb-sb-drop-slot]").forEach((n) => {
      if (!desiredDropSlots.has(n)) n.removeAttribute("data-nb-sb-drop-slot");
    });
    for (const el of desiredDropSlots) {
      if (el.getAttribute("data-nb-sb-drop-slot") !== "1") el.setAttribute("data-nb-sb-drop-slot", "1");
    }

    sb.querySelectorAll("[data-nb-sb-drop-slot-misaligned]").forEach((n) => {
      if (!desiredMisaligned.has(n)) n.removeAttribute("data-nb-sb-drop-slot-misaligned");
    });
    for (const el of desiredMisaligned) {
      if (el.getAttribute("data-nb-sb-drop-slot-misaligned") !== "1") el.setAttribute("data-nb-sb-drop-slot-misaligned", "1");
    }

    if (activeDrag && desiredShifts.size > 0) {
      sb.querySelectorAll("[data-nb-sb-shift]").forEach((n) => {
        if (!desiredShifts.has(n)) n.removeAttribute("data-nb-sb-shift");
      });
      for (const [el, dir] of desiredShifts.entries()) {
        if (el.getAttribute("data-nb-sb-shift") !== dir) el.setAttribute("data-nb-sb-shift", dir);
      }
    } else {
      clearAllShifts();
    }

    if (guideRect) {
      showDropGuide(guideRect.left, guideRect.top, guideRect.width, guideRect.height);
    } else {
      hideDropGuide();
    }

    sb.querySelectorAll("[data-nb-sb-dragging]").forEach((n) => {
      if (!desiredDragging.has(n)) n.removeAttribute("data-nb-sb-dragging");
    });
    for (const el of desiredDragging) {
      if (el.getAttribute("data-nb-sb-dragging") !== "1") el.setAttribute("data-nb-sb-dragging", "1");
    }

    document.querySelectorAll("[data-nb-sb-drag-ghost]").forEach((n) => {
      if (!desiredGhosts.has(n)) n.removeAttribute("data-nb-sb-drag-ghost");
    });
    for (const gh of desiredGhosts) {
      if (gh.getAttribute("data-nb-sb-drag-ghost") !== "1") gh.setAttribute("data-nb-sb-drag-ghost", "1");
      if (gh.hasAttribute("data-nb-popover")) gh.removeAttribute("data-nb-popover");
    }

    if (activeDrag) {
      if (sb.getAttribute("data-nb-sb-dragging-active") !== "1") sb.setAttribute("data-nb-sb-dragging-active", "1");
    } else if (sb.hasAttribute("data-nb-sb-dragging-active")) {
      sb.removeAttribute("data-nb-sb-dragging-active");
    }
  }

  function decorateLeftSidebarDom() {
    if (!isSuiteActive() || !document.body) return;
    try {
      const sidebars = [];
      const tagged = document.querySelectorAll('[data-nb-sidebar="1"]');
      for (let i = 0; i < tagged.length; i++) {
        if (tagged[i].isConnected) sidebars.push(tagged[i]);
      }
      if (!sidebars.length) {
        const candAside = document.querySelectorAll("aside, .bg-sidebar");
        for (let i = 0; i < candAside.length; i++) {
          const el = candAside[i];
          const rect = el.getBoundingClientRect();
          const isNested = sidebars.some((s) => s.contains(el));
          if (!isNested && rect.width >= 150 && rect.width <= 480 && rect.height >= 260 && rect.left < 60) {
            sidebars.push(el);
          } else if (el.hasAttribute("data-nb-sidebar")) {
            el.removeAttribute("data-nb-sidebar");
          }
        }
      }
      if (!sidebars.length) return;

      for (const sb of sidebars) {
        const wasTagged = sb.getAttribute("data-nb-sidebar") === "1";
        if (!wasTagged) sb.setAttribute("data-nb-sidebar", "1");

        const sectionHeaderEl = findSidebarSectionHeader(sb);
        if (sectionHeaderEl) {
          setSbRoleAttr(sectionHeaderEl, "section-header");
          sectionHeaderEl.querySelectorAll('button, [role="button"]').forEach((b) => {
            const bTxt = (b.textContent || "").replace(/\s+/g, " ").trim();
            const isTrigger = bTxt.length > 0 && (/^(?:项目|项目管理|工作区|工作空间|Workspaces?|Projects?)$/i.test(bTxt) || !/^[\u00b7\u2022\u2026\u22ef+\-×✕✓]$/.test(bTxt));
            setSbRoleAttr(b, isTrigger ? "section-trigger" : "section-action");
          });
        }
        const accountFooter = findSidebarAccountFooter(sb, sectionHeaderEl);
        tagAccountFooterControls(accountFooter, sb);

        const sbCtx = {
          sectionHeaderEl,
          accountFooter,
          newChatEl: null,
          navAutoEl: null,
          navSkillsEl: null,
          navPluginsEl: null,
          convRows: []
        };

        const rowSel = '[data-testid="conversation-row-sidebar"], a[href^="/c/"], a, button, [role="button"], [role="treeitem"]';
        const rows = sb.querySelectorAll(rowSel);
        for (let i = 0; i < rows.length; i++) {
          decorateSidebarRowNode(rows[i], sbCtx);
        }

        let desiredNavGroup = null;
        const navPeers = [sbCtx.navAutoEl, sbCtx.navSkillsEl, sbCtx.navPluginsEl].filter(Boolean);
        if (sbCtx.newChatEl && navPeers.length > 0) {
          let anc = sbCtx.newChatEl.parentElement;
          for (let step = 0; step < 6 && anc && anc !== sb; step++) {
            if (navPeers.every((p) => anc.contains(p))) {
              if ((!sectionHeaderEl || !anc.contains(sectionHeaderEl)) && !anc.querySelector('[data-nb-sb-role="conv-row"]')) {
                desiredNavGroup = anc;
                setSbRoleAttr(anc, "nav-group");
              }
              break;
            }
            anc = anc.parentElement;
          }
        }
        sb.querySelectorAll('[data-nb-sb-role="nav-group"]').forEach((g) => {
          if (g !== desiredNavGroup) g.removeAttribute("data-nb-sb-role");
        });

        syncSidebarWorkspaceActiveDiff(sb, sbCtx.convRows, sectionHeaderEl, accountFooter);
        syncSidebarDragVisuals(sb);
        decorateSidebarFolderSvgs(sb, sbCtx);
        sb.querySelectorAll('svg[data-nb-sb-ico="folder"]').forEach((sv) => {
          const cls = String(sv.getAttribute("class") || "");
          if (SB_NON_FOLDER_ICO_RE.test(cls) || isSidebarAccountOrSettingsEl(sv)) {
            sv.removeAttribute("data-nb-sb-ico");
          }
        });

        if (!wasTagged && window.__ag_sidebar_obs_target !== sb) {
          queueMicrotask(() => ensureSidebarObserver());
        }
      }
    } catch {}
  }

  function decorateSidebarIncremental(sb, dirtyNodes) {
    if (!isSuiteActive() || !sb || !dirtyNodes || dirtyNodes.size === 0) return;
    if (dirtyNodes.size > 80) {
      decorateLeftSidebarDom();
      return;
    }
    try {
      const sectionHeaderEl = findSidebarSectionHeader(sb);
      const accountFooter = findSidebarAccountFooter(sb, sectionHeaderEl);
      if (!sectionHeaderEl) {
        decorateLeftSidebarDom();
        return;
      }
      const sbCtx = {
        sectionHeaderEl,
        accountFooter,
        newChatEl: null,
        navAutoEl: null,
        navSkillsEl: null,
        navPluginsEl: null,
        convRows: []
      };
      const rowSel = '[data-testid="conversation-row-sidebar"], a[href^="/c/"], a, button, [role="button"], [role="treeitem"]';
      const seenRows = new Set();
      let needGlobalActiveSync = false;

      for (const node of dirtyNodes) {
        if (!(node instanceof Element) || !node.isConnected || !sb.contains(node)) continue;
        if (sectionHeaderEl.contains(node) || (accountFooter && accountFooter.contains(node)) || isSidebarAccountOrSettingsEl(node)) {
          decorateLeftSidebarDom();
          return;
        }
        const hostRow = node.closest(rowSel);
        if (hostRow && sb.contains(hostRow) && !seenRows.has(hostRow)) {
          seenRows.add(hostRow);
          const wasAct = hostRow.getAttribute("data-nb-sb-active") === "1";
          const wasRun = hostRow.getAttribute("data-nb-sb-running") === "1";
          const kind = decorateSidebarRowNode(hostRow, sbCtx);
          if (kind === "new-chat" || kind === "nav-item") {
            decorateLeftSidebarDom();
            return;
          }
          if (
            wasAct ||
            hostRow.getAttribute("data-nb-sb-active") === "1" ||
            wasRun !== (hostRow.getAttribute("data-nb-sb-running") === "1")
          ) {
            needGlobalActiveSync = true;
          }
        }
        const nestedRows = node.querySelectorAll(rowSel);
        for (let i = 0; i < nestedRows.length; i++) {
          const r = nestedRows[i];
          if (seenRows.has(r)) continue;
          seenRows.add(r);
          const wasAct = r.getAttribute("data-nb-sb-active") === "1";
          const wasRun = r.getAttribute("data-nb-sb-running") === "1";
          const kind = decorateSidebarRowNode(r, sbCtx);
          if (kind === "new-chat" || kind === "nav-item") {
            decorateLeftSidebarDom();
            return;
          }
          if (
            wasAct ||
            r.getAttribute("data-nb-sb-active") === "1" ||
            wasRun !== (r.getAttribute("data-nb-sb-running") === "1")
          ) {
            needGlobalActiveSync = true;
          }
        }
        decorateSidebarFolderSvgs(node, sbCtx);
      }

      if (needGlobalActiveSync) {
        const allConvRows = Array.from(sb.querySelectorAll('[data-nb-sb-role="conv-row"]'));
        syncSidebarWorkspaceActiveDiff(sb, allConvRows, sectionHeaderEl, accountFooter);
      }
      if (
        sb.hasAttribute("data-nb-sb-dragging-active") ||
        window.__ag_sidebar_drag_state?.dragging ||
        window.__ag_sidebar_drag_state?.armed ||
        sb.querySelector?.('.border-dashed, [data-dragging="true"], [aria-grabbed="true"]')
      ) {
        syncSidebarDragVisuals(sb);
      }
    } catch {}
  }

  // 滚动期零回流极速通道：单帧最多处理 48 节点，严禁调用 getBoundingClientRect / getComputedStyle / 全侧栏重扫，确保虚拟列表高频上下滚动零白屏
  function decorateSidebarScrollFast(sb, dirtyNodes) {
    if (!isSuiteActive() || !sb || !dirtyNodes || dirtyNodes.size === 0) return false;
    try {
      const sectionHeaderEl = sb.querySelector('[data-nb-sb-role="section-header"]') || null;
      const accountFooter = sb.querySelector('[data-nb-sb-role="account-footer"]') || null;
      const sbCtx = {
        sectionHeaderEl,
        accountFooter,
        newChatEl: null,
        navAutoEl: null,
        navSkillsEl: null,
        navPluginsEl: null,
        convRows: [],
        fastOnly: true
      };
      const rowSel = '[data-testid="conversation-row-sidebar"], a[href^="/c/"], a, button, [role="button"], [role="treeitem"]';
      const seenRows = new Set();
      let budget = 48;
      for (const node of Array.from(dirtyNodes)) {
        dirtyNodes.delete(node);
        if (!(node instanceof Element) || !node.isConnected || !sb.contains(node)) continue;
        if (sectionHeaderEl && sectionHeaderEl.contains(node)) continue;
        if (accountFooter && accountFooter.contains(node)) continue;
        const hostRow = node.closest(rowSel);
        if (hostRow && sb.contains(hostRow) && !seenRows.has(hostRow)) {
          seenRows.add(hostRow);
          decorateSidebarRowNode(hostRow, sbCtx);
          if (--budget <= 0) break;
        }
        const nestedRows = node.querySelectorAll(rowSel);
        for (let i = 0; i < nestedRows.length; i++) {
          const r = nestedRows[i];
          if (seenRows.has(r)) continue;
          seenRows.add(r);
          decorateSidebarRowNode(r, sbCtx);
          if (--budget <= 0) break;
        }
        decorateSidebarFolderSvgs(node, sbCtx);
        if (budget <= 0) break;
      }
      return dirtyNodes.size > 0;
    } catch {
      return false;
    }
  }

  function isChatImmersiveActive() {
    return isSuiteActive() && document.documentElement?.getAttribute("data-nb-fx-chat") !== "off";
  }

  function isReplyCardsActive() {
    return isSuiteActive() && document.documentElement?.getAttribute("data-nb-fx-reply-cards") === "on";
  }

  function isChatDecoratorNeeded() {
    return isChatImmersiveActive() || isReplyCardsActive();
  }

  function clearAiReplySegments(rootEl) {
    try {
      const scope = rootEl || document;
      if (rootEl && rootEl.nodeType === 1 && rootEl.hasAttribute?.("data-nb-reply-segmented")) {
        rootEl.removeAttribute("data-nb-reply-segmented");
      }
      scope.querySelectorAll?.("[data-nb-reply-segmented]").forEach((el) => {
        el.removeAttribute("data-nb-reply-segmented");
      });
      scope.querySelectorAll?.("[data-nb-reply-seg]").forEach((el) => {
        el.removeAttribute("data-nb-reply-seg");
      });
      scope.querySelectorAll?.("[data-nb-reply-first]").forEach((el) => {
        el.removeAttribute("data-nb-reply-first");
      });
    } catch {}
  }

  // 零 DOM 搬移逻辑分段：仅在 React 原有直接子节点上打标，防止 removeChild 协调崩溃
  function segmentAiReplyDom(replyEl) {
    if (!replyEl) return false;
    try {
      const md = replyEl.matches?.(".md-divider-spacing, .prose, .markdown")
        ? replyEl
        : (replyEl.querySelector?.(":scope > .md-divider-spacing, :scope > .prose, :scope > .markdown, .md-divider-spacing, .prose, .markdown") || replyEl.firstElementChild);
      if (!md || !md.children) {
        clearAiReplySegments(replyEl);
        return false;
      }
      const items = Array.from(md.children).filter(
        (ch) => ch && !/^(?:STYLE|SCRIPT|LINK|TEMPLATE)$/i.test(ch.tagName || "")
      );
      const isHeading = (el) => /^H[1-4]$/i.test(el.tagName || "");
      const isHr = (el) => /^HR$/i.test(el.tagName || "");
      if (!items.some((el) => isHeading(el) || isHr(el))) {
        clearAiReplySegments(replyEl);
        return false;
      }

      const isStructBlock = (el) => Boolean(el && /^(?:UL|OL|PRE|TABLE|DIV)$/i.test(el.tagName || ""));
      const groups = [];
      let cur = null;
      const flushCur = () => {
        if (cur && cur.nodes.length > 0) groups.push(cur);
        cur = null;
      };
      const isOutroNode = (el, prevEl, idx, total) => {
        if (idx !== total - 1 || !cur || cur.kind !== "section" || cur.nodes.length < 2) return false;
        if (!isStructBlock(prevEl)) return false;
        if (/^BLOCKQUOTE$/i.test(el.tagName || "")) return true;
        if (/^P$/i.test(el.tagName || "")) {
          const txt = (el.textContent || "").trim();
          return /[？?]$/.test(txt);
        }
        return false;
      };

      for (let i = 0; i < items.length; i++) {
        const el = items[i];
        el.removeAttribute("data-nb-reply-first");
        if (isHr(el)) {
          flushCur();
          el.setAttribute("data-nb-reply-seg", "divider");
          continue;
        }
        if (isHeading(el)) {
          flushCur();
          cur = { kind: "section", nodes: [el] };
          continue;
        }
        const prevEl = i > 0 ? items[i - 1] : null;
        if (isOutroNode(el, prevEl, i, items.length)) {
          flushCur();
          cur = { kind: "outro", nodes: [el] };
          flushCur();
          continue;
        }
        if (!cur) cur = { kind: "lead", nodes: [] };
        cur.nodes.push(el);
      }
      flushCur();

      replyEl.setAttribute("data-nb-reply-segmented", "1");
      let firstGroupMarked = false;
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const g = groups[gIdx];
        const len = g.nodes.length;
        if (!len) continue;
        if (!firstGroupMarked) {
          g.nodes[0].setAttribute("data-nb-reply-first", "1");
          firstGroupMarked = true;
        }
        if (len === 1) {
          g.nodes[0].setAttribute("data-nb-reply-seg", g.kind === "section" ? "head-single" : "single");
          continue;
        }
        g.nodes[0].setAttribute("data-nb-reply-seg", g.kind === "section" ? "head" : "start");
        for (let k = 1; k < len - 1; k++) {
          g.nodes[k].setAttribute("data-nb-reply-seg", "mid");
        }
        g.nodes[len - 1].setAttribute("data-nb-reply-seg", "tail");
      }
      return true;
    } catch {
      return false;
    }
  }

  function clearChatStreamDecorations() {
    try {
      if (window.__ag_chat_observer) {
        try { window.__ag_chat_observer.disconnect(); } catch {}
        window.__ag_chat_observer = null;
      }
      if (window.__ag_chat_host_observer) {
        try { window.__ag_chat_host_observer.disconnect(); } catch {}
        window.__ag_chat_host_observer = null;
      }
      window.__ag_chat_host_obs_targets = null;
      if (Array.isArray(window.__ag_chat_switch_timers)) {
        for (const tid of window.__ag_chat_switch_timers) clearTimeout(tid);
        window.__ag_chat_switch_timers = [];
      }
      window.__ag_chat_route_change_fn = null;
      if (window.__ag_chat_sidebar_click_fn) {
        try { document.removeEventListener("click", window.__ag_chat_sidebar_click_fn, true); } catch {}
        window.__ag_chat_sidebar_click_fn = null;
      }
      if (window.__ag_chat_click_target && window.__ag_chat_click_fn) {
        try { window.__ag_chat_click_target.removeEventListener("click", window.__ag_chat_click_fn, true); } catch {}
      }
      window.__ag_chat_click_target = null;
      window.__ag_chat_click_fn = null;
      window.__ag_chat_obs_target = null;
      document.querySelectorAll("[data-nb-chat-role]").forEach((el) => {
        el.removeAttribute("data-nb-chat-role");
      });
      clearAiReplySegments(document);
    } catch {}
  }

  function decorateChatStreamDom() {
    if (!isChatDecoratorNeeded() || !document.body) return;
    const vpSet = new Set();
    try {
      document.querySelectorAll('[data-testid="conversation-view"] [data-testid="autoscroll-viewport"], [data-testid="autoscroll-viewport"]').forEach((el) => {
        if (
          el.closest?.('[data-testid="conversation-view"]') ||
          el.querySelector?.('[data-testid="agent-response"], [data-testid="user-message"], [data-testid="user-input-step"]')
        ) {
          vpSet.add(el);
        }
      });
    } catch {}
    if (!vpSet.size) return;

    const setChatRole = (el, role) => {
      if (!el || el.nodeType !== 1) return;
      if (el.getAttribute("data-nb-chat-role") !== role) el.setAttribute("data-nb-chat-role", role);
    };

    const isBorderedChatCard = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.matches?.('pre, code, table, button, img, svg, [data-nb-injected="1"]')) return false;
      if (el.closest?.('pre, code, table, #antigravity\\.agentSidePanelInputBox, aside, [data-mention-menu]')) return false;
      const cs = getComputedStyle(el);
      const bw = parseFloat(cs.borderTopWidth) || 0;
      const hasBorder = bw > 0 && cs.borderTopColor !== "rgba(0, 0, 0, 0)" && cs.borderTopColor !== "transparent";
      const hasBg = cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
      const br = parseFloat(cs.borderTopLeftRadius) || 0;
      return (hasBorder || hasBg) && br >= 6;
    };

    const isFeedbackLabel = (s) => /\b(?:good|bad|thumb|like|dislike|up|down)\b|赞|踩/i.test(s || "");
    const timeHintRe = /(?:(?:\d+\s*(?:s|sec|m|min|h|hr|d|w|mo)\s*ago)|(?:\d+\s*(?:秒|分钟|小时|天|周|个月)前)|just\s+now|yesterday|刚刚|昨天)/i;

    vpSet.forEach((vp) => {
      const vpRect = vp.getBoundingClientRect();
      if (vpRect.width <= 0 || vpRect.height <= 0) return;

      // 1) 讨论 / 问答历史卡 & 活跃内联卡 (qa-card / qa-header / qa-question / qa-answer / inline-card)
      try {
        vp.querySelectorAll('[data-testid="ask-question-entry-readonly"]').forEach((entry) => {
          let card = null;
          let cur = entry.parentElement;
          for (let step = 0; step < 3 && cur && cur !== vp; step++) {
            const hasHdrSibling = cur.children.length >= 2 && !cur.children[0].contains(entry);
            if (cur.classList?.contains("rounded-xl") || hasHdrSibling || isBorderedChatCard(cur)) {
              card = cur;
              if (hasHdrSibling) break;
            }
            cur = cur.parentElement;
          }
          if (card && card !== vp) {
            setChatRole(card, "qa-card");
            if (card.children.length >= 2 && !card.children[0].contains(entry)) {
              setChatRole(card.children[0], "qa-header");
            }
          }
          const parts = Array.from(entry.children).filter((ch) => (ch.textContent || "").trim());
          if (parts.length >= 1) setChatRole(parts[0], "qa-question");
          for (let b = 1; b < parts.length; b++) setChatRole(parts[b], "qa-answer");
        });

        vp.querySelectorAll('[data-testid="inline-card"]').forEach((ic) => {
          setChatRole(ic, "inline-card");
        });

        // 旧版无 ask-question-entry-readonly 时的文本回退识别
        const allLeafLike = vp.querySelectorAll("div, span, p, button");
        for (let i = 0; i < allLeafLike.length; i++) {
          const el = allLeafLike[i];
          if (el.closest?.('.prose, .markdown, .md-divider-spacing, pre, code, [data-nb-chat-role="qa-card"], [data-nb-injected="1"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.height <= 0 || r.height > 44 || r.width <= 0) continue;
          const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!/^\d+\s*(?:questions?|个问题)$/i.test(txt)) continue;

          let card = el.parentElement;
          for (let step = 0; step < 4 && card && card !== vp; step++) {
            const cr = card.getBoundingClientRect();
            if (cr.width >= 220 && cr.height >= 56 && (card.classList?.contains("rounded-xl") || isBorderedChatCard(card))) break;
            card = card.parentElement;
          }
          if (!card || card === vp || !(card.classList?.contains("rounded-xl") || isBorderedChatCard(card))) continue;
          setChatRole(card, "qa-card");
          let headerRow = el;
          while (headerRow.parentElement && headerRow.parentElement !== card && headerRow.parentElement.getBoundingClientRect().height <= 46) {
            headerRow = headerRow.parentElement;
          }
          setChatRole(headerRow, "qa-header");

          const bodyRoot = card.children.length === 2 && card.children[0].contains(headerRow)
            ? card.children[1]
            : card;
          const candBlocks = [];
          const children = bodyRoot ? bodyRoot.children : [];
          for (let k = 0; k < children.length; k++) {
            const ch = children[k];
            if (ch === headerRow || ch.contains(headerRow)) continue;
            if (!(ch.textContent || "").trim()) continue;
            candBlocks.push(ch);
          }
          if (candBlocks.length === 1 && candBlocks[0].children.length >= 2) {
            const sub = Array.from(candBlocks[0].children).filter((c) => (c.textContent || "").trim());
            if (sub.length >= 2) candBlocks.splice(0, 1, ...sub);
          }
          if (candBlocks.length >= 2) {
            setChatRole(candBlocks[0], "qa-question");
            for (let b = 1; b < candBlocks.length; b++) setChatRole(candBlocks[b], "qa-answer");
          } else if (candBlocks.length === 1) {
            const txtOne = (candBlocks[0].textContent || "").trim();
            setChatRole(candBlocks[0], /^(?:\(Recommended\)|（推荐）|\(推荐\))/.test(txtOne) ? "qa-answer" : "qa-question");
          }
        }
      } catch {}

      // 2) 计划模式卡片 (plan-card / plan-card-header / step-plan / step-plan-chip)
      try {
        vp.querySelectorAll('[data-testid="artifact-card"]').forEach((card) => {
          setChatRole(card, "plan-card");
          const hdr = card.querySelector('[data-testid="artifact-card-header"]');
          if (hdr) setChatRole(hdr, "plan-card-header");
        });
        vp.querySelectorAll('[data-testid="step-plan"]').forEach((sp) => {
          setChatRole(sp, "step-plan");
        });
        vp.querySelectorAll('[data-testid="step-plan-chip"]').forEach((chip) => {
          setChatRole(chip, "step-plan-chip");
        });
      } catch {}

      // 3) 文件变更审阅条 (diff-bar / diff-review-btn)
      try {
        const boxEls = vp.querySelectorAll("div");
        for (let i = 0; i < boxEls.length; i++) {
          const box = boxEls[i];
          if (box.closest?.('.prose, .markdown, .md-divider-spacing, pre, code, [data-nb-chat-role="qa-card"], [data-nb-chat-role="plan-card"], [data-nb-chat-role="step-plan"], [data-nb-injected="1"]')) continue;
          const br = box.getBoundingClientRect();
          if (br.height < 28 || br.height > 82 || br.width < 180) continue;
          const bt = (box.textContent || "").replace(/\s+/g, " ").trim();
          if (!/(?:\d+\s*files?\s+changed|\d+\s*个文件(?:已)?(?:变更|更改|修改)|已(?:变更|更改|修改)\s*\d+\s*个文件)/i.test(bt)) continue;
          if (!isBorderedChatCard(box)) continue;
          if (box.querySelector('[data-nb-chat-role="diff-bar"]')) continue;
          let p = box.parentElement;
          while (p && p !== vp) {
            if (p.getAttribute("data-nb-chat-role") === "diff-bar") p.removeAttribute("data-nb-chat-role");
            p = p.parentElement;
          }
          setChatRole(box, "diff-bar");
          const btns = box.querySelectorAll('button, [role="button"]');
          for (let b = 0; b < btns.length; b++) {
            const btnTxt = (btns[b].textContent || "").replace(/\s+/g, " ").trim();
            if (/^(?:审阅|审查|查看变更|Review)$/i.test(btnTxt)) {
              setChatRole(btns[b], "diff-review-btn");
            }
          }
        }
      } catch {}

      // 4) 已工作 / 已思考 / 工具组过程折叠条
      try {
        vp.querySelectorAll('[data-testid="worked-for-collapsible"]').forEach((wk) => {
          const hdr = wk.matches('button, [role="button"]') ? wk : (wk.querySelector('button, [role="button"]') || wk.firstElementChild);
          if (hdr) {
            const hr = hdr.getBoundingClientRect();
            if (hr.height <= 56) {
              setChatRole(hdr, "worked-trigger");
            }
          }
        });
        vp.querySelectorAll('[data-testid="thinking-collapsible-trigger"]').forEach((btn) => {
          setChatRole(btn, "thought-trigger");
        });
        vp.querySelectorAll('[data-testid="tool-group-collapsible"]').forEach((tg) => {
          setChatRole(tg, "tool-group-trigger");
        });
        vp.querySelectorAll('button, [role="button"]').forEach((btn) => {
          if (btn.getAttribute("data-nb-chat-role")) return;
          if (btn.closest?.('.prose, .markdown, .md-divider-spacing, pre, [data-nb-chat-role="qa-card"], [data-nb-chat-role="plan-card"], [data-nb-chat-role="step-plan"], [data-nb-chat-role="diff-bar"], [data-nb-injected="1"]')) return;
          const r = btn.getBoundingClientRect();
          if (r.height <= 0 || r.height > 46) return;
          const bt = (btn.textContent || "").replace(/\s+/g, " ").trim();
          if (/^(?:已思考|思考了|Thought\s+for)\b/i.test(bt)) {
            setChatRole(btn, "thought-trigger");
          }
        });
      } catch {}

      // 5) 我发送的消息气泡、斜杠指令徽章、附件与计划确认条 (Proceeded with)
      try {
        vp.querySelectorAll('[data-testid="user-input-step"]').forEach((step) => {
          const bubble = step.querySelector('[data-testid="user-message-bubble"]');
          const media = step.querySelector('[data-testid="user-message-media-scroll"]');
          const actions = step.querySelector('[data-testid="user-message-actions"]');
          const frame = step.querySelector(".agy-user-bubble-frame");

          if (bubble || media || step.classList.contains("items-end")) {
            setChatRole(step, "user-turn");
          }
          if (frame) setChatRole(frame, "user-bubble-frame");

          if (bubble) {
            setChatRole(bubble, "user-bubble");
            const bRect = bubble.getBoundingClientRect();
            bubble.querySelectorAll('[data-uri^="slashCommand:"]').forEach((ch) => {
              setChatRole(ch, "slash-chip");
            });
            const chips = bubble.querySelectorAll("span, div, a, button");
            for (let c = 0; c < chips.length; c++) {
              const ch = chips[c];
              if (ch.getAttribute("data-nb-chat-role") === "slash-chip" || !ch.querySelector("svg")) continue;
              const cr = ch.getBoundingClientRect();
              if (cr.height < 16 || cr.height > 30 || cr.width < 28 || cr.width > 160) continue;
              const ct = (ch.textContent || "").replace(/\s+/g, " ").trim();
              if (/^[/@]?(?:plan|grill-me|boost|goal|compact|schedule|browser|teamwork|learn|swarm|plugin|plugins)$/i.test(ct)) {
                setChatRole(ch, "slash-chip");
              }
            }
            const innerDivs = bubble.querySelectorAll("div, span");
            for (let d = 0; d < innerDivs.length; d++) {
              const el = innerDivs[d];
              const cs = getComputedStyle(el);
              if (cs.position !== "absolute") continue;
              const dr = el.getBoundingClientRect();
              if (dr.height > 0 && dr.height <= 96 && dr.width >= Math.max(40, bRect.width * 0.45) && dr.bottom >= bRect.bottom - 10) {
                if ((cs.backgroundImage && cs.backgroundImage.includes("gradient")) || cs.pointerEvents === "none") {
                  setChatRole(el, "user-bubble-fade");
                }
              }
            }
          } else {
            const proceedBox = step.querySelector(".agy-user-bubble");
            if (proceedBox) {
              setChatRole(proceedBox, "plan-proceed");
            }
          }

          if (media) setChatRole(media, "user-attachments");
          if (actions) {
            setChatRole(actions, "user-footer");
          }
        });
      } catch {}

      // 6) AI 回复卡片、工具栏与旧版结构底栏回退
      try {
        vp.querySelectorAll('[data-testid="cascade-system-message-toolbar"]').forEach((tb) => {
          setChatRole(tb, "ai-footer");
        });
        vp.querySelectorAll('[data-testid="agent-response"]').forEach((resp) => {
          setChatRole(resp, "ai-turn");
          const bodyContainer = Array.from(resp.children).find(
            (c) => c.tagName === "DIV" && c.getAttribute("data-testid") !== "turn-cards-container"
          );
          if (bodyContainer) {
            const chs = bodyContainer.children;
            for (let i = 0; i < chs.length; i++) {
              const block = chs[i];
              if (block.tagName !== "DIV") continue;
              if (block.getAttribute("data-testid") === "planner-response-text") continue;
              if (block.querySelector('[data-testid="thinking-collapsible-trigger"], [data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid="step-plan"]')) continue;
              if (block.matches('.prose, .markdown, .md-divider-spacing') || block.querySelector('.md-divider-spacing, .prose, .markdown, [data-testid="agent-message-bubble"]')) {
                setChatRole(block, "ai-reply");
                if (isReplyCardsActive()) {
                  segmentAiReplyDom(block);
                } else {
                  clearAiReplySegments(block);
                }
              }
            }
          }
        });

        // 旧版无 user-input-step / cascade-system-message-toolbar 时的紧凑底栏回退
        const footerCands = [];
        const rows = vp.querySelectorAll("div, footer");
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row.getAttribute("data-nb-chat-role")) continue;
          if (row.closest?.('.prose, .markdown, .md-divider-spacing, pre, code, table, [data-testid="user-input-step"], [data-testid="cascade-system-message-toolbar"], [data-nb-chat-role="qa-card"], [data-nb-chat-role="diff-bar"], [data-nb-chat-role="plan-card"], [data-nb-injected="1"]')) continue;
          const rr = row.getBoundingClientRect();
          if (rr.height < 16 || rr.height > 46 || rr.width < 60) continue;
          const btns = Array.from(row.querySelectorAll('button, [role="button"]')).filter((b) => {
            const br = b.getBoundingClientRect();
            return br.width > 0 && br.width <= 40 && br.height > 0 && br.height <= 40;
          });
          if (btns.length < 2 || btns.length > 6) continue;
          const rt = (row.textContent || "").replace(/\s+/g, " ").trim();
          if (rt.length > 48) continue;
          const hasTime = timeHintRe.test(rt);
          const hasFeedback = btns.some((b) => isFeedbackLabel(`${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""}`));
          if (!hasTime && !hasFeedback) continue;
          footerCands.push({ row, rr, btns, hasFeedback });
        }

        const leafFooters = footerCands.filter(
          (a) => !footerCands.some((b) => a.row !== b.row && a.row.contains(b.row))
        );
        for (let i = 0; i < leafFooters.length; i++) {
          const { row: footer, rr: fr, btns, hasFeedback } = leafFooters[i];
          const isRightAligned = fr.left > vpRect.left + vpRect.width * 0.42 || fr.right >= vpRect.right - 64;
          const isAi = hasFeedback || btns.length >= 4 || (!isRightAligned && !footer.closest('[data-testid*="user" i]'));
          if (isAi) {
            setChatRole(footer, "ai-footer");
            let turn = footer.parentElement;
            for (let step = 0; step < 2 && turn && turn !== vp; step++) {
              const tr = turn.getBoundingClientRect();
              if (tr.height > fr.height + 24 && !turn.querySelector('[data-nb-chat-role="user-footer"]')) {
                setChatRole(turn, "ai-turn");
                break;
              }
              turn = turn.parentElement;
            }
          } else {
            setChatRole(footer, "user-footer");
          }
        }
      } catch {}

    });
  }

  let chatStreamRafPending = false;
  let chatDecoratingSync = false;
  let lastChatSyncAt = 0;

  function scheduleDecorateChatStream() {
    if (chatStreamRafPending || !isChatDecoratorNeeded()) return;
    chatStreamRafPending = true;
    requestAnimationFrame(() => {
      chatStreamRafPending = false;
      decorateChatStreamDom();
    });
  }

  function runChatDecorateImmediate() {
    if (!isChatDecoratorNeeded() || document.hidden || chatDecoratingSync) return;
    const now = Date.now();
    if (now - lastChatSyncAt < 16) {
      scheduleDecorateChatStream();
      return;
    }
    chatDecoratingSync = true;
    lastChatSyncAt = now;
    try {
      decorateChatStreamDom();
    } finally {
      chatDecoratingSync = false;
    }
  }

  function syncChatHostObserver(vp) {
    if (!isChatDecoratorNeeded() || !document.body || typeof MutationObserver !== "function") return;
    const targetSet = new Set();
    const overviewHost = document.querySelector('[data-testid="overview-panel-host"]');
    if (overviewHost) targetSet.add(overviewHost);
    const cv = document.querySelector('[data-testid="conversation-view"]');
    if (cv) {
      targetSet.add(cv);
      if (cv.parentElement) targetSet.add(cv.parentElement);
    }
    if (vp?.parentElement) {
      targetSet.add(vp.parentElement);
      if (vp.parentElement.parentElement) targetSet.add(vp.parentElement.parentElement);
    }
    const targets = Array.from(targetSet);
    if (!targets.length) {
      if (window.__ag_chat_host_observer) {
        try { window.__ag_chat_host_observer.disconnect(); } catch {}
        window.__ag_chat_host_observer = null;
      }
      window.__ag_chat_host_obs_targets = null;
      return;
    }
    const prevTargets = window.__ag_chat_host_obs_targets;
    if (
      window.__ag_chat_host_obs_ver === SUITE_INJECT_GEN &&
      window.__ag_chat_host_observer &&
      Array.isArray(prevTargets) &&
      prevTargets.length === targets.length &&
      prevTargets.every((el, idx) => el === targets[idx])
    ) {
      return;
    }
    if (window.__ag_chat_host_observer) {
      try { window.__ag_chat_host_observer.disconnect(); } catch {}
      window.__ag_chat_host_observer = null;
    }
    const hostObs = new MutationObserver(() => {
      if (!isChatDecoratorNeeded() || document.hidden) return;
      window.__ag_chat_switch_at = Date.now();
      ensureChatStreamObserver({ immediate: true });
    });
    for (let i = 0; i < targets.length; i++) {
      hostObs.observe(targets[i], { childList: true, subtree: false });
    }
    window.__ag_chat_host_observer = hostObs;
    window.__ag_chat_host_obs_targets = targets;
    window.__ag_chat_host_obs_ver = SUITE_INJECT_GEN;
  }

  function ensureChatStreamObserver(opts) {
    if (!isChatDecoratorNeeded() || !document.body || typeof MutationObserver !== "function") {
      if (!isChatDecoratorNeeded()) clearChatStreamDecorations();
      return;
    }
    const vp = document.querySelector('[data-testid="conversation-view"] [data-testid="autoscroll-viewport"]')
      || document.querySelector('[data-testid="autoscroll-viewport"]');
    syncChatHostObserver(vp);
    if (!vp) return;
    if (window.__ag_chat_obs_ver === SUITE_INJECT_GEN && window.__ag_chat_observer && window.__ag_chat_obs_target === vp) {
      if (opts && opts.immediate) runChatDecorateImmediate();
      return;
    }
    if (window.__ag_chat_observer) {
      try { window.__ag_chat_observer.disconnect(); } catch {}
      window.__ag_chat_observer = null;
    }
    if (window.__ag_chat_click_target && window.__ag_chat_click_fn) {
      try { window.__ag_chat_click_target.removeEventListener("click", window.__ag_chat_click_fn, true); } catch {}
    }
    const chatObs = new MutationObserver((mutations) => {
      if (!isChatDecoratorNeeded() || document.hidden) return;
      for (let i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
          if (Date.now() - (window.__ag_chat_switch_at || 0) <= 1800) {
            runChatDecorateImmediate();
          }
          scheduleDecorateChatStream();
          return;
        }
      }
    });
    chatObs.observe(vp, { childList: true, subtree: true });
    const onVpClick = () => {
      if (!isChatDecoratorNeeded() || document.hidden) return;
      scheduleDecorateChatStream();
      setTimeout(() => scheduleDecorateChatStream(), 120);
    };
    vp.addEventListener("click", onVpClick, { capture: true, passive: true });
    window.__ag_chat_observer = chatObs;
    window.__ag_chat_obs_target = vp;
    window.__ag_chat_obs_ver = SUITE_INJECT_GEN;
    window.__ag_chat_click_target = vp;
    window.__ag_chat_click_fn = onVpClick;
    runChatDecorateImmediate();
    scheduleDecorateChatStream();
  }

  function triggerChatRouteTransition() {
    if (document.hidden) return;
    if (!isChatDecoratorNeeded()) return;
    window.__ag_chat_switch_at = Date.now();
    if (Array.isArray(window.__ag_chat_switch_timers)) {
      for (const tid of window.__ag_chat_switch_timers) clearTimeout(tid);
    }
    window.__ag_chat_switch_timers = [];
    ensureChatStreamObserver({ immediate: true });
    requestAnimationFrame(() => ensureChatStreamObserver({ immediate: true }));
    for (const delayMs of [40, 140, 320]) {
      window.__ag_chat_switch_timers.push(setTimeout(() => ensureChatStreamObserver({ immediate: true }), delayMs));
    }
  }

  function ensureChatRouteHooks() {
    if (!isChatDecoratorNeeded() || !document.body) return;
    window.__ag_chat_route_change_fn = triggerChatRouteTransition;
    if (!window.__ag_chat_route_hooks_v1) {
      window.__ag_chat_route_hooks_v1 = true;
      try {
        const origPush = history.pushState;
        const origReplace = history.replaceState;
        let lastRoute = `${location.pathname || "/"}${location.search || ""}`;
        const notifyIfRouteChanged = () => {
          const nextRoute = `${location.pathname || "/"}${location.search || ""}`;
          if (nextRoute !== lastRoute) {
            lastRoute = nextRoute;
            window.__ag_chat_route_change_fn?.();
          }
        };
        if (typeof origPush === "function") {
          history.pushState = function (...args) {
            const ret = origPush.apply(this, args);
            notifyIfRouteChanged();
            return ret;
          };
        }
        if (typeof origReplace === "function") {
          history.replaceState = function (...args) {
            const ret = origReplace.apply(this, args);
            notifyIfRouteChanged();
            return ret;
          };
        }
      } catch {}
      window.addEventListener("popstate", () => window.__ag_chat_route_change_fn?.(), { passive: true });
    }
    if (window.__ag_chat_sidebar_click_fn) {
      try { document.removeEventListener("click", window.__ag_chat_sidebar_click_fn, true); } catch {}
    }
    const onSidebarClick = (e) => {
      if (!isChatDecoratorNeeded() || document.hidden) return;
      const target = e.target;
      if (target && target.closest?.('aside a, aside button, aside [role="button"], aside [data-nb-sb-role]')) {
        window.__ag_chat_route_change_fn?.();
      }
    };
    document.addEventListener("click", onSidebarClick, true);
    window.__ag_chat_sidebar_click_fn = onSidebarClick;
  }

  function hasVisibleBoxSurface(el) {
    const cs = getComputedStyle(el);
    const hasBg = cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
    const hasBorder = (parseFloat(cs.borderTopWidth) || 0) > 0 && cs.borderTopColor !== "rgba(0, 0, 0, 0)";
    return hasBg || hasBorder;
  }

  function findFloatingBox(rootEl, depth) {
    if (!rootEl || depth > 5) return null;
    const role = rootEl.getAttribute?.("role") || "";
    if (role === "dialog" || role === "menu" || role === "listbox") return null;
    if (rootEl.matches?.("[data-mention-menu]")) return null;
    if (rootEl.querySelector?.('input, textarea, [role="dialog"], [role="menu"], [role="listbox"]')) return null;

    const rect = rootEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const inSize = rect.width >= 36 && rect.width <= 480 && rect.height >= 20 && rect.height <= 260;
    const isSelfVisual = inSize && hasVisibleBoxSurface(rootEl);

    const children = rootEl.children;
    for (let i = 0; i < children.length && i < 4; i++) {
      const found = findFloatingBox(children[i], depth + 1);
      if (found) {
        if (!isSelfVisual) return found;
        const fRect = found.getBoundingClientRect();
        if (fRect.width >= rect.width * 0.75 && fRect.height >= rect.height * 0.75) {
          return found;
        }
      }
    }

    return isSelfVisual ? rootEl : null;
  }

  function findMenuCardBox(rootEl, depth) {
    if (!rootEl || depth > 5) return null;
    if (rootEl.id === "ag-live-metrics-tooltip" || rootEl.id === "nb-live-quota-popover" || rootEl.id === "root" || rootEl.id === "app") {
      return null;
    }
    const rect = rootEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const inSize = rect.width >= 160 && rect.width <= 520 && rect.height >= 80 && rect.height <= 540;
    const isSelfVisual = inSize && hasVisibleBoxSurface(rootEl);

    const children = rootEl.children;
    for (let i = 0; i < children.length && i < 4; i++) {
      const found = findMenuCardBox(children[i], depth + 1);
      if (found) {
        if (!isSelfVisual) return found;
        const fRect = found.getBoundingClientRect();
        if (fRect.width >= rect.width * 0.75 && fRect.height >= rect.height * 0.75) {
          return found;
        }
      }
    }

    return isSelfVisual ? rootEl : null;
  }

  function decorateUsageSubmenus() {
    if (!isSuiteActive() || !document.body) return;
    try {
      const raw = Array.from(
        document.querySelectorAll(
          '[role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-radix-popper-content-wrapper] > [data-side], [data-side], [data-floating-ui-portal] > div, body > div'
        )
      );
      const hits = [];
      for (let i = 0; i < raw.length; i++) {
        const el = raw[i];
        if (!el || el.id === "ag-live-metrics-tooltip" || el.id === "nb-live-quota-popover" || el.id === "root" || el.id === "app") continue;
        if (el.getAttribute?.("data-state") === "closed") continue;
        if (el.getAttribute?.("data-nb-menu-surface") === "model") continue;
        if (el.childElementCount > 40) continue;
        if (el.matches?.("[data-mention-menu], aside") || el.closest?.('[data-mention-menu], [data-nb-sidebar="1"], #ag-live-metrics-tooltip, #nb-live-quota-popover') || el.querySelector?.('[data-mention-menu], #antigravity\\.agentSidePanelInputBox, [data-testid="conversation-view"], aside')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 160 || r.width > 520 || r.height < 80 || r.height > 540) continue;
        const txt = (el.textContent || "").trim();
        if (/查看用量|查看使用情况|View usage|Gemini 4 Neon/i.test(txt)) continue;
        if (!/每周限额|每周限制|每周期限额|5\s*小时限额|5\s*小时限制|Weekly limit|5-?hour limit|5h limit|后重置|重置于|将于.*重置|Resets?\s+in|Resets?\s+at/i.test(txt)) continue;
        const box = findMenuCardBox(el, 0) || el;
        const br = box.getBoundingClientRect();
        if (br.width >= 160 && br.width <= 520 && br.height >= 80 && br.height <= 540) {
          hits.push(box);
        }
      }
      const uniqueInner = hits.filter((a) => !hits.some((b) => a !== b && a.contains(b)));
      for (let i = 0; i < uniqueInner.length; i++) {
        const box = uniqueInner[i];
        let p = box.parentElement;
        while (p && p !== document.body) {
          if (p.getAttribute?.("data-nb-menu-surface") === "usage") {
            p.removeAttribute("data-nb-menu-surface");
          }
          p = p.parentElement;
        }
        if (box.getAttribute("data-nb-menu-surface") !== "usage") {
          box.setAttribute("data-nb-menu-surface", "usage");
        }
        if (getComputedStyle(box).position === "static") {
          box.setAttribute("data-nb-pos-rel", "1");
        }
        const innerEls = box.querySelectorAll("*");
        for (let k = 0; k < innerEls.length; k++) {
          const ch = innerEls[k];
          if (!ch || !ch.style || ch.tagName === "svg" || ch.closest?.("svg")) continue;
          if (ch.style.background || ch.style.backgroundColor) {
            ch.style.setProperty("background", "transparent", "important");
            ch.style.setProperty("background-color", "transparent", "important");
          }
        }
      }
    } catch {}
  }

  function decorateHostPopovers() {
    if (!isSuiteActive() || !document.body) return;
    decorateUsageSubmenus();
    try {
      const activeSidebars = document.querySelectorAll('[data-nb-sidebar="1"]');
      for (let i = 0; i < activeSidebars.length; i++) syncSidebarDragVisuals(activeSidebars[i]);
      const candidates = new Set();

      const explicitNodes = document.querySelectorAll(
        '[role="tooltip"], [data-radix-popper-content-wrapper] > [data-side], [data-radix-popper-content-wrapper] [data-state="open"], [data-radix-popper-content-wrapper] [data-state="delayed-open"], [data-radix-popper-content-wrapper] [data-state="instant-open"], [data-side], [data-placement], [data-floating-ui-portal] > div'
      );
      for (let i = 0; i < explicitNodes.length; i++) {
        const el = explicitNodes[i];
        if (el.matches?.("[data-mention-menu]") || el.closest?.("[data-mention-menu]") || el.querySelector?.("[data-mention-menu]")) continue;
        const resolved = findFloatingBox(el, 0);
        if (resolved) candidates.add(resolved);
        else if (el.getAttribute?.("role") === "tooltip" || hasVisibleBoxSurface(el)) candidates.add(el);
      }

      // Antigravity 宿主悬停详情卡片可能通过通用 Portal 直接挂载于 document.body 顶层
      const bodyChildren = document.body.children;
      for (let i = 0; i < bodyChildren.length; i++) {
        const portal = bodyChildren[i];
        if (!portal || !portal.tagName) continue;
        const tag = portal.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "LINK" || tag === "SVG") continue;
        const pid = portal.id || "";
        if (pid === "root" || pid === "app" || pid.startsWith("ag-") || pid.startsWith("nb-")) continue;
        if (portal.hasAttribute?.("data-nb-sb-drag-ghost") || isSidebarDragGhostCandidate(portal)) continue;
        if (portal.matches?.('[role="dialog"], [role="menu"], [role="listbox"], [data-mention-menu]') || portal.querySelector?.("[data-mention-menu]")) continue;

        const rect = portal.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const box = findFloatingBox(portal, 0);
        if (box) candidates.add(box);
      }

      // 去除外层定位包装器与内层卡片重复命中的祖先节点，杜绝双层边框与内层色块遮挡
      const candidateList = Array.from(candidates);
      const filtered = [];
      for (let i = 0; i < candidateList.length; i++) {
        const a = candidateList[i];
        let hasChildCandidate = false;
        for (let j = 0; j < candidateList.length; j++) {
          const b = candidateList[j];
          if (a !== b && a.contains(b)) {
            hasChildCandidate = true;
            break;
          }
        }
        if (hasChildCandidate) {
          if (a.hasAttribute?.("data-nb-popover")) a.removeAttribute("data-nb-popover");
        } else {
          filtered.push(a);
        }
      }

      for (const pop of filtered) {
        if (!pop || pop.id === "ag-live-metrics-tooltip" || pop.id === "nb-live-quota-popover" || pop.id === "nb-chat-day-nav") continue;
        if (pop.hasAttribute?.("data-nb-sb-drag-ghost") || isSidebarDragGhostCandidate(pop)) continue;
        if (pop.closest?.('[data-mention-menu], #ag-live-metrics-tooltip, #nb-live-quota-popover, #nb-chat-day-nav, [data-nb-sidebar="1"], [data-nb-sb-drag-ghost="1"]')) continue;
        const role = pop.getAttribute?.("role") || "";
        if (role === "dialog" || role === "menu" || role === "listbox") continue;
        if (pop.querySelector?.('input, textarea, [role="dialog"], [role="menu"], [role="listbox"]')) continue;

        let p = pop.parentElement;
        while (p && p !== document.body) {
          if (p.hasAttribute?.("data-nb-popover")) p.removeAttribute("data-nb-popover");
          p = p.parentElement;
        }

        const rect = pop.getBoundingClientRect();
        if (rect.width < 36 || rect.width > 480 || rect.height < 20 || rect.height > 260) continue;

        const txt = (pop.textContent || "").trim();
        if (!txt) continue;

        const isHoverCard =
          role !== "tooltip" &&
          (rect.height >= 54 || /\bUpdated\b|更新于|刚刚更新|昨天更新/i.test(txt) || pop.querySelectorAll("svg").length >= 2);
        const kind = isHoverCard ? "hover-card" : "tooltip";
        if (pop.getAttribute("data-nb-popover") !== kind) pop.setAttribute("data-nb-popover", kind);
        if (kind === "hover-card" && getComputedStyle(pop).position === "static") {
          pop.setAttribute("data-nb-pos-rel", "1");
        }

        const innerEls = pop.querySelectorAll("*");
        for (let k = 0; k < innerEls.length; k++) {
          const ch = innerEls[k];
          if (!ch || !ch.style || ch.tagName === "KBD" || ch.closest?.("svg")) continue;
          if (ch.style.background || ch.style.backgroundColor) {
            ch.style.setProperty("background", "transparent", "important");
            ch.style.setProperty("background-color", "transparent", "important");
          }
          if (ch.style.borderColor || ch.style.border) {
            ch.style.setProperty("border-color", "transparent", "important");
          }
        }

        if (kind === "hover-card") {
          const svgs = pop.querySelectorAll("svg");
          if (svgs.length >= 2) {
            const firstSvg = svgs[0];
            const rowTxt = (firstSvg.parentElement?.textContent || "").trim();
            if (!firstSvg.closest("button") && !/\bUpdated\b|更新于|刚刚更新|昨天更新/i.test(rowTxt)) {
              if (firstSvg.getAttribute("data-nb-sb-ico") !== "folder") {
                firstSvg.setAttribute("data-nb-sb-ico", "folder");
              }
            }
          }
        }

      }
      decorateHostDialogs();
    } catch {}
  }

  function decorateHostDialogs() {
    if (!isSuiteActive() || !document.body) return;
    try {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      for (let i = 0; i < dialogs.length; i++) {
        const dlg = dialogs[i];
        if (!dlg || dlg.closest?.('[data-nb-injected="1"]')) continue;
        const txt = (dlg.textContent || "").trim();
        const isCreateProj = /(创建项目|Create\s+Project|New\s+Project|添加文件夹|选择文件夹)/i.test(txt);
        if (isCreateProj && dlg.getAttribute("data-nb-dialog") !== "create-project") {
          dlg.setAttribute("data-nb-dialog", "create-project");
        }
        const leaves = dlg.querySelectorAll("label, span, div, p");
        for (let k = 0; k < leaves.length; k++) {
          const el = leaves[k];
          if (el.children.length > 0) continue;
          const t = (el.textContent || "").trim();
          if (/^(位置|Location|选择文件夹|Select\s+folder|名称|Name|工作区|Workspace)$/i.test(t)) {
            if (el.getAttribute("data-nb-dlg-label") !== "1") el.setAttribute("data-nb-dlg-label", "1");
          }
        }
        const dlgRect = dlg.getBoundingClientRect?.();
        const btns = dlg.querySelectorAll("button");
        for (let b = 0; b < btns.length; b++) {
          const btn = btns[b];
          const bTxt = (btn.textContent || "").trim();
          const aria = `${btn.getAttribute("aria-label") || ""} ${btn.getAttribute("title") || ""}`;
          const isExplicitClose = /close|关闭/i.test(aria) || bTxt === "×" || bTxt === "✕";
          let isTopRightIcon = false;
          if (!bTxt && btn.querySelector("svg") && dlgRect && dlgRect.width > 120) {
            const br = btn.getBoundingClientRect?.();
            if (br && br.width <= 44 && br.height <= 44 && br.right >= dlgRect.right - 44 && br.top <= dlgRect.top + 56) {
              isTopRightIcon = true;
            }
          }
          if ((isExplicitClose || isTopRightIcon) && btn.getAttribute("data-nb-dlg-close") !== "1") {
            btn.setAttribute("data-nb-dlg-close", "1");
          }
        }
      }
    } catch {}
  }

  let sidebarRafPending = false;
  let pendingAreas = { sidebar: false, popover: false, menu: false };
  function scheduleDecorateSidebar(areas) {
    if (areas) {
      if (areas.sidebar) pendingAreas.sidebar = true;
      if (areas.popover) pendingAreas.popover = true;
      if (areas.menu) pendingAreas.menu = true;
    } else {
      pendingAreas.sidebar = true;
      pendingAreas.popover = true;
      pendingAreas.menu = true;
    }
    if (sidebarRafPending || !isSuiteActive()) return;
    sidebarRafPending = true;
    requestAnimationFrame(() => {
      sidebarRafPending = false;
      const todo = pendingAreas;
      pendingAreas = { sidebar: false, popover: false, menu: false };
      if (todo.sidebar) decorateLeftSidebarDom();
      if (todo.popover) decorateHostPopovers();
      if (todo.menu) window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
    });
  }

  function classifyHostMutations(mutations) {
    const res = { sidebar: false, menu: false, popover: false, sidebarDirtyNodes: new Set() };
    if (!Array.isArray(mutations)) return res;
    const menuSel = '[role="menu"], [data-radix-menu-content], [data-radix-popper-content-wrapper]';
    const skipInputSel = '#antigravity\\.agentSidePanelInputBox, [data-mention-menu], .prose, .markdown, [class*="chat-message"]';
    const sbSel = '[data-nb-sidebar="1"], aside, nav';
    const popSel = '[role="tooltip"], [data-radix-popper-content-wrapper], [data-side], [data-placement], [data-floating-ui-portal]';

    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const t = m.target instanceof Element ? m.target : null;
      if (t && t.closest?.('[data-nb-injected="1"], #ag-live-metrics-pill, #ag-live-metrics-tooltip')) continue;

      if (m.type === "attributes") {
        if (!t) continue;
        if (t.matches?.(menuSel) || t.querySelector?.(menuSel) || t.getAttribute("data-testid") === "model-selector-trigger") {
          if (!t.closest?.('[data-mention-menu]') && (t.getAttribute("data-state") === "open" || t.getAttribute("aria-expanded") === "true")) {
            res.menu = true;
          }
        }
        if (t.closest?.(sbSel)) {
          res.sidebar = true;
          res.sidebarDirtyNodes.add(t);
        } else if (!t.closest?.(skipInputSel) && (t.matches?.('[data-state], [aria-expanded]') || t.closest?.(popSel))) {
          res.popover = true;
        }
        continue;
      }

      if (m.type === "characterData") {
        const pt = m.target?.parentElement;
        if (!pt || pt.closest?.(skipInputSel)) continue;
        if (pt.closest?.(sbSel)) {
          res.sidebar = true;
          res.sidebarDirtyNodes.add(pt);
        } else if (pt.closest?.(popSel) || pt.closest?.('body > div:not(#root):not(#app)')) {
          res.popover = true;
        }
        continue;
      }

      if (m.addedNodes && m.addedNodes.length > 0) {
        const tInSb = Boolean(t && t.closest?.(sbSel));
        if (tInSb) res.sidebar = true;
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (!(n instanceof Element)) {
            if (tInSb && t) res.sidebarDirtyNodes.add(t);
            continue;
          }
          if (n.closest?.('[data-nb-injected="1"]')) continue;
          if (n.matches?.('[data-mention-menu], [role="listbox"]') || n.closest?.(skipInputSel) || n.querySelector?.("[data-mention-menu]")) continue;
          if (n.matches?.(menuSel) || n.querySelector?.(menuSel)) res.menu = true;
          if (tInSb || n.matches?.(sbSel) || n.querySelector?.(sbSel)) {
            res.sidebar = true;
            res.sidebarDirtyNodes.add(n);
          } else if (n.matches?.(popSel) || n.querySelector?.(popSel) || n.parentElement === document.body) {
            res.popover = true;
          }
        }
      }
    }
    return res;
  }

  function ensureSidebarObserver() {
    if (window.__nb_model_menu_obs_v2) {
      try { window.__nb_model_menu_obs_v2.disconnect(); } catch {}
      window.__nb_model_menu_obs_v2 = null;
    }
    if (typeof MutationObserver !== "function" || !document.body) return;
    // 每次热重载生成唯一代际令牌，确保旧闭包 MutationObserver 与事件监听被 100% 断开替换，杜绝新旧版本交替改写 DOM 导致的抖动
    const SB_OBS_VER = SUITE_INJECT_GEN;
    const sidebarTarget = document.querySelector('[data-nb-sidebar="1"], aside') || document.body;
    const isIsolatedSidebar = sidebarTarget !== document.body;
    if (
      window.__ag_sidebar_obs_ver === SB_OBS_VER &&
      window.__ag_sidebar_observer &&
      window.__ag_sidebar_obs_target === sidebarTarget &&
      window.__ag_portal_body_observer &&
      window.__ag_sidebar_hover_fn &&
      window.__ag_sidebar_drag_down_fn &&
      window.__ag_sidebar_drag_target === sidebarTarget &&
      window.__nb_model_trigger_click_fn &&
      (!isIsolatedSidebar || window.__ag_sidebar_scroll_target === sidebarTarget)
    ) {
      return;
    }
    window.__ag_sidebar_obs_v1 = true;
    window.__ag_sidebar_obs_ver = SB_OBS_VER;
    try {
      if (window.__ag_sidebar_observer) {
        try { window.__ag_sidebar_observer.disconnect(); } catch {}
        window.__ag_sidebar_observer = null;
      }
      if (window.__ag_sidebar_scroll_timer) {
        clearTimeout(window.__ag_sidebar_scroll_timer);
        window.__ag_sidebar_scroll_timer = null;
      }
      if (window.__ag_sidebar_scroll_state) {
        const oldSst = window.__ag_sidebar_scroll_state;
        if (oldSst.settleTimer) { try { clearTimeout(oldSst.settleTimer); } catch {} oldSst.settleTimer = 0; }
        if (oldSst.flushRaf) { try { cancelAnimationFrame(oldSst.flushRaf); } catch {} oldSst.flushRaf = 0; }
        if (oldSst.pendingNodes && typeof oldSst.pendingNodes.clear === "function") oldSst.pendingNodes.clear();
      }
      if (window.__ag_sidebar_scroll_fn && window.__ag_sidebar_scroll_target) {
        try { window.__ag_sidebar_scroll_target.removeEventListener("scroll", window.__ag_sidebar_scroll_fn, true); } catch {}
      }
      window.__ag_sidebar_scroll_fn = null;
      window.__ag_sidebar_scroll_target = null;

      // 移除旧版残留的根级滚动属性（滚动状态仅维护在纯 JS 内存，严禁在 <aside> 上反复增删属性导致 1500+ 节点全量样式重算）
      if (sidebarTarget.hasAttribute("data-nb-sb-scrolling")) {
        sidebarTarget.removeAttribute("data-nb-sb-scrolling");
      }

      const scrollState = {
        scrolling: false,
        lastScrollAt: 0,
        settleTimer: 0,
        flushRaf: 0,
        pendingNodes: new Set(),
        needsSettle: false
      };
      window.__ag_sidebar_scroll_state = scrollState;

      const scheduleSidebarDirtyFlush = () => {
        if (scrollState.flushRaf || !isSuiteActive()) return;
        scrollState.flushRaf = requestAnimationFrame(() => {
          scrollState.flushRaf = 0;
          if (!isSuiteActive() || !sidebarTarget.isConnected) {
            scrollState.pendingNodes.clear();
            return;
          }
          if (scrollState.pendingNodes.size === 0) return;
          if (scrollState.scrolling) {
            const hasMore = decorateSidebarScrollFast(sidebarTarget, scrollState.pendingNodes);
            if (hasMore) scheduleSidebarDirtyFlush();
            return;
          }
          const batch = new Set(scrollState.pendingNodes);
          scrollState.pendingNodes.clear();
          decorateSidebarIncremental(sidebarTarget, batch);
        });
      };

      const sbObs = new MutationObserver((mutations) => {
        if (!isSuiteActive() || document.hidden) return;
        const areas = classifyHostMutations(mutations);
        if (!areas.sidebar && !areas.menu && !areas.popover) return;
        if (areas.menu) {
          window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
        }
        if (isIsolatedSidebar && areas.sidebar && areas.sidebarDirtyNodes.size > 0) {
          // 统一合批至下一帧 rAF，严禁在 MutationObserver 微任务中同步阻塞 React 虚拟列表渲染
          for (const dn of areas.sidebarDirtyNodes) scrollState.pendingNodes.add(dn);
          scheduleSidebarDirtyFlush();
          if (areas.popover) scheduleDecorateSidebar({ sidebar: false, popover: true, menu: false });
          return;
        }
        if (areas.sidebar || areas.popover) {
          scheduleDecorateSidebar({ sidebar: areas.sidebar, popover: areas.popover, menu: false });
        }
      });
      sbObs.observe(sidebarTarget, {
        childList: true,
        subtree: true,
        characterData: isIsolatedSidebar,
        attributes: true,
        attributeFilter: ["aria-current", "aria-expanded", "aria-busy", "data-active", "data-selected", "data-state", "data-status", "data-running"]
      });
      window.__ag_sidebar_observer = sbObs;
      window.__ag_sidebar_obs_target = sidebarTarget;

      if (isIsolatedSidebar) {
        const onSidebarScroll = () => {
          if (!isSuiteActive() || document.hidden) return;
          scrollState.scrolling = true;
          scrollState.lastScrollAt = Date.now();
          scrollState.needsSettle = true;
          if (scrollState.settleTimer) clearTimeout(scrollState.settleTimer);
          scrollState.settleTimer = setTimeout(() => {
            scrollState.settleTimer = 0;
            scrollState.scrolling = false;
            if (!isSuiteActive() || !sidebarTarget.isConnected) return;
            const pendingUntagged = sidebarTarget.querySelectorAll('[data-testid="conversation-row-sidebar"]:not([data-nb-sb-role])');
            for (let i = 0; i < pendingUntagged.length; i++) {
              scrollState.pendingNodes.add(pendingUntagged[i]);
            }
            if (scrollState.pendingNodes.size > 0) {
              scheduleSidebarDirtyFlush();
            }
            if (scrollState.needsSettle) {
              scrollState.needsSettle = false;
              requestAnimationFrame(() => {
                if (!isSuiteActive() || !sidebarTarget.isConnected || scrollState.scrolling) return;
                syncSidebarRunningRows();
              });
            }
          }, 130);
          window.__ag_sidebar_scroll_timer = scrollState.settleTimer;
        };
        sidebarTarget.addEventListener("scroll", onSidebarScroll, { capture: true, passive: true });
        window.__ag_sidebar_scroll_fn = onSidebarScroll;
        window.__ag_sidebar_scroll_target = sidebarTarget;
      }

      // 仅观察 document.body 直接子节点的 Portal 增删，并为悬浮 Portal 节点挂局部 characterData 观察器，彻底隔离聊天流式吐字
      const portalMap = (window.__ag_portal_sub_observers = window.__ag_portal_sub_observers || new Map());
      const attachPortalSubObserver = (node) => {
        if (!(node instanceof Element) || portalMap.has(node)) return;
        const pid = node.id || "";
        if (pid === "root" || pid === "app" || pid.startsWith("ag-") || pid.startsWith("nb-")) return;
        if (node.tagName === "SCRIPT" || node.tagName === "STYLE" || node.tagName === "LINK") return;
        if (node.matches?.("[data-mention-menu]") || node.querySelector?.("[data-mention-menu]")) return;
        const subObs = new MutationObserver(() => {
          if (!isSuiteActive() || document.hidden) return;
          scheduleDecorateSidebar({ sidebar: false, popover: true, menu: true });
        });
        subObs.observe(node, { childList: true, subtree: true, characterData: true });
        portalMap.set(node, subObs);
      };
      if (window.__ag_portal_body_observer) {
        try { window.__ag_portal_body_observer.disconnect(); } catch {}
        window.__ag_portal_body_observer = null;
      }
      for (const ch of Array.from(document.body.children)) attachPortalSubObserver(ch);
      const bodyPortalObs = new MutationObserver((mutations) => {
        if (!isSuiteActive() || document.hidden) return;
        let hasNewPortal = false;
        let hasMenu = false;
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.addedNodes) {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const n = m.addedNodes[j];
              if (!(n instanceof Element)) continue;
              const nid = n.id || "";
              if (nid === "root" || nid === "app" || nid.startsWith("ag-") || nid.startsWith("nb-")) continue;
              if (n.matches?.("[data-mention-menu]") || n.querySelector?.("[data-mention-menu]")) continue;
              attachPortalSubObserver(n);
              hasNewPortal = true;
              if (n.matches?.('[role="menu"], [data-radix-menu-content], [data-radix-popper-content-wrapper]') || n.querySelector?.('[role="menu"], [data-radix-menu-content]')) {
                hasMenu = true;
              }
            }
          }
          if (m.removedNodes) {
            for (let j = 0; j < m.removedNodes.length; j++) {
              const n = m.removedNodes[j];
              const sub = portalMap.get(n);
              if (sub) {
                try { sub.disconnect(); } catch {}
                portalMap.delete(n);
              }
            }
          }
        }
        if (hasMenu) window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
        if (hasNewPortal) scheduleDecorateSidebar({ sidebar: false, popover: true, menu: false });
      });
      bodyPortalObs.observe(document.body, { childList: true, subtree: false });
      window.__ag_portal_body_observer = bodyPortalObs;

      if (window.__ag_sidebar_hover_fn) {
        try { document.body.removeEventListener("pointerover", window.__ag_sidebar_hover_fn); } catch {}
        window.__ag_sidebar_hover_fn = null;
      }
      let lastHoverTs = 0;
      let lastHoverSidebarTs = 0;
      let lastHoverConvRow = null;
      let lastHoverConvWidth = 0;
      const onPointerOver = (e) => {
        if (!isSuiteActive() || document.hidden) return;
        // 侧栏滚动期间直接早退，防止静止鼠标下方高速掠过的列表行反复触发 getBoundingClientRect / getComputedStyle
        if (window.__ag_sidebar_scroll_state?.scrolling) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || target.closest?.('#antigravity\\.agentSidePanelInputBox, [data-mention-menu], .prose, .markdown, [class*="chat-message"]')) return;
        const convRow = target.closest?.('[data-nb-sb-role="conv-row"], [data-testid="conversation-row-sidebar"]');
        if (convRow) {
          const w = convRow.getBoundingClientRect ? Math.round(convRow.getBoundingClientRect().width) : 0;
          if (convRow !== lastHoverConvRow || w !== lastHoverConvWidth) {
            lastHoverConvRow = convRow;
            lastHoverConvWidth = w;
            markConvRowActions(convRow);
            markConvRowTitle(convRow);
            syncConvRowHoverMask(convRow);
            if (window.__ag_conv_hover_raf) {
              try { cancelAnimationFrame(window.__ag_conv_hover_raf); } catch {}
              window.__ag_conv_hover_raf = 0;
            }
            if (window.__ag_conv_hover_timer) {
              try { clearTimeout(window.__ag_conv_hover_timer); } catch {}
              window.__ag_conv_hover_timer = 0;
            }
            window.__ag_conv_hover_raf = requestAnimationFrame(() => {
              window.__ag_conv_hover_raf = 0;
              if (convRow.matches?.(":hover")) {
                markConvRowActions(convRow);
                markConvRowTitle(convRow);
                syncConvRowHoverMask(convRow);
              }
            });
            window.__ag_conv_hover_timer = setTimeout(() => {
              window.__ag_conv_hover_timer = 0;
              if (convRow.matches?.(":hover")) {
                markConvRowActions(convRow);
                markConvRowTitle(convRow);
                syncConvRowHoverMask(convRow);
              }
            }, 160);
          }
        } else {
          lastHoverConvRow = null;
          lastHoverConvWidth = 0;
        }
        const now = Date.now();
        if (now - lastHoverTs < 180) return;
        lastHoverTs = now;
        const sbHost = target.closest?.('[data-nb-sidebar="1"], aside, nav');
        const nearSidebar = Boolean(sbHost);
        const hasUntaggedRow = nearSidebar && !target.closest?.('[data-nb-sb-role]');
        const wantSidebar = hasUntaggedRow && now - lastHoverSidebarTs >= 600;
        if (wantSidebar) lastHoverSidebarTs = now;
        const hasPopoverPortal =
          document.body.children.length > 3 ||
          Boolean(document.querySelector('[role="tooltip"], [data-radix-popper-content-wrapper], [data-floating-ui-portal]'));
        if (!wantSidebar && !hasPopoverPortal) return;
        if (wantSidebar && sbHost && sbHost.getAttribute("data-nb-sidebar") === "1") {
          decorateSidebarIncremental(sbHost, new Set([target]));
          if (hasPopoverPortal) scheduleDecorateSidebar({ sidebar: false, popover: true, menu: false });
          return;
        }
        scheduleDecorateSidebar({ sidebar: wantSidebar, popover: hasPopoverPortal, menu: false });
      };
      document.body.addEventListener("pointerover", onPointerOver, { passive: true });
      window.__ag_sidebar_hover_fn = onPointerOver;

      if (window.__ag_sidebar_drag_state) {
        const oldDst = window.__ag_sidebar_drag_state;
        if (oldDst.rafId) {
          try { cancelAnimationFrame(oldDst.rafId); } catch {}
          oldDst.rafId = 0;
        }
        if (oldDst.settleTimer) {
          try { clearTimeout(oldDst.settleTimer); } catch {}
          oldDst.settleTimer = 0;
        }
      }
      if (window.__ag_sidebar_drag_down_fn && window.__ag_sidebar_drag_target) {
        try { window.__ag_sidebar_drag_target.removeEventListener("pointerdown", window.__ag_sidebar_drag_down_fn, true); } catch {}
      }
      if (window.__ag_sidebar_drag_scroll_fn && window.__ag_sidebar_drag_target) {
        try { window.__ag_sidebar_drag_target.removeEventListener("scroll", window.__ag_sidebar_drag_scroll_fn, true); } catch {}
        window.__ag_sidebar_drag_scroll_fn = null;
      }
      if (window.__ag_sidebar_drag_move_fn) {
        try { document.removeEventListener("pointermove", window.__ag_sidebar_drag_move_fn, true); } catch {}
        window.__ag_sidebar_drag_move_fn = null;
      }
      if (window.__ag_sidebar_drag_end_fn) {
        try {
          document.removeEventListener("pointerup", window.__ag_sidebar_drag_end_fn, true);
          document.removeEventListener("pointercancel", window.__ag_sidebar_drag_end_fn, true);
          document.removeEventListener("dragend", window.__ag_sidebar_drag_end_fn, true);
          window.removeEventListener("blur", window.__ag_sidebar_drag_end_fn);
        } catch {}
        window.__ag_sidebar_drag_end_fn = null;
      }

      const dragState = {
        armed: false,
        dragging: false,
        startX: 0,
        startY: 0,
        lastY: 0,
        startRow: null,
        rafId: 0,
        settleTimer: 0
      };
      window.__ag_sidebar_drag_state = dragState;

      const scheduleDragSync = () => {
        if (dragState.rafId) return;
        dragState.rafId = requestAnimationFrame(() => {
          dragState.rafId = 0;
          if (!isSuiteActive() || !sidebarTarget.isConnected) return;
          syncSidebarDragVisuals(sidebarTarget, {
            pointerActive: Boolean(dragState.dragging || dragState.armed),
            pointerY: dragState.lastY,
            startRow: dragState.startRow
          });
        });
      };

      const onDragMoveSync = (e) => {
        if (!dragState.armed || !isSuiteActive()) return;
        const dx = Math.abs((e.clientX || 0) - dragState.startX);
        const dy = Math.abs((e.clientY || 0) - dragState.startY);
        dragState.lastY = e.clientY || 0;
        if (!dragState.dragging && (dx >= 4 || dy >= 4)) {
          dragState.dragging = true;
        }
        if (!dragState.dragging) return;
        scheduleDragSync();
      };

      const onDragScrollSync = () => {
        if (!dragState.dragging || !isSuiteActive()) return;
        scheduleDragSync();
      };

      const onDragDownSync = (e) => {
        if (!isSuiteActive() || e.button !== 0) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || target.closest('input, textarea, [contenteditable="true"], [data-nb-sb-role="conv-row"], [data-nb-sb-role="section-header"], [data-nb-sb-role="account-footer"]')) {
          return;
        }
        const sectionHeaderEl = sidebarTarget.querySelector?.('[data-nb-sb-role="section-header"]');
        const accountFooter = sidebarTarget.querySelector?.('[data-nb-sb-role="account-footer"]');
        const hdrBottom = sectionHeaderEl?.getBoundingClientRect?.()?.bottom ?? -Infinity;
        const footTop = accountFooter?.getBoundingClientRect?.()?.top ?? Infinity;
        const cy = e.clientY || 0;
        if (cy < hdrBottom || cy > footTop) return;

        let startRow = target.closest('[data-nb-sb-role="project-row"]');
        if (startRow && startRow.parentElement && startRow.parentElement !== sidebarTarget) {
          const pStyle = startRow.parentElement.getAttribute?.("style") || "";
          if (/transform\s*:/i.test(pStyle)) {
            startRow = startRow.parentElement;
          }
        }
        dragState.armed = true;
        dragState.dragging = false;
        dragState.startX = e.clientX || 0;
        dragState.startY = cy;
        dragState.lastY = cy;
        dragState.startRow = startRow;
        if (dragState.settleTimer) {
          clearTimeout(dragState.settleTimer);
          dragState.settleTimer = 0;
        }
        document.removeEventListener("pointermove", onDragMoveSync, true);
        document.addEventListener("pointermove", onDragMoveSync, { capture: true, passive: true });
        sidebarTarget.removeEventListener("scroll", onDragScrollSync, true);
        sidebarTarget.addEventListener("scroll", onDragScrollSync, { capture: true, passive: true });
        window.__ag_sidebar_drag_move_fn = onDragMoveSync;
        window.__ag_sidebar_drag_scroll_fn = onDragScrollSync;
      };

      const onDragEndSync = () => {
        dragState.armed = false;
        dragState.dragging = false;
        dragState.startRow = null;
        if (dragState.rafId) {
          try { cancelAnimationFrame(dragState.rafId); } catch {}
          dragState.rafId = 0;
        }
        if (window.__ag_sidebar_drag_move_fn) {
          try { document.removeEventListener("pointermove", window.__ag_sidebar_drag_move_fn, true); } catch {}
          window.__ag_sidebar_drag_move_fn = null;
        }
        if (window.__ag_sidebar_drag_scroll_fn) {
          try { sidebarTarget.removeEventListener("scroll", window.__ag_sidebar_drag_scroll_fn, true); } catch {}
          window.__ag_sidebar_drag_scroll_fn = null;
        }
        if (!isSuiteActive()) return;
        const flushClean = () => {
          if (!isSuiteActive()) return;
          document.querySelectorAll('[data-nb-sidebar="1"]').forEach((sb) => syncSidebarDragVisuals(sb));
        };
        flushClean();
        requestAnimationFrame(flushClean);
        if (dragState.settleTimer) clearTimeout(dragState.settleTimer);
        dragState.settleTimer = setTimeout(() => {
          dragState.settleTimer = 0;
          flushClean();
        }, 120);
      };

      sidebarTarget.addEventListener("pointerdown", onDragDownSync, { capture: true, passive: true });
      document.addEventListener("pointerup", onDragEndSync, true);
      document.addEventListener("pointercancel", onDragEndSync, true);
      document.addEventListener("dragend", onDragEndSync, true);
      window.addEventListener("blur", onDragEndSync);
      window.__ag_sidebar_drag_down_fn = onDragDownSync;
      window.__ag_sidebar_drag_target = sidebarTarget;
      window.__ag_sidebar_drag_end_fn = onDragEndSync;

      if (window.__nb_model_trigger_click_fn) {
        try {
          document.removeEventListener("pointerdown", window.__nb_model_trigger_click_fn, true);
          document.removeEventListener("click", window.__nb_model_trigger_click_fn, true);
        } catch {}
        window.__nb_model_trigger_click_fn = null;
      }
      const onMenuTriggerInteract = (e) => {
        if (!isSuiteActive()) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        if (
          target.closest('[data-testid="model-selector-trigger"]') ||
          target.closest('[role="menuitem"]')
        ) {
          Promise.resolve().then(() => {
            window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
          });
          requestAnimationFrame(() => {
            window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
          });
        }
      };
      document.addEventListener("pointerdown", onMenuTriggerInteract, true);
      document.addEventListener("click", onMenuTriggerInteract, true);
      window.__nb_model_trigger_click_fn = onMenuTriggerInteract;

      if (window.__ag_sidebar_ctxmenu_fn) {
        try { document.removeEventListener("contextmenu", window.__ag_sidebar_ctxmenu_fn, true); } catch {}
        window.__ag_sidebar_ctxmenu_fn = null;
      }
    } catch {}
  }

  function initFxPowerGovernor() {
    if (typeof window.__ag_fx_governor_cleanup === "function") {
      try { window.__ag_fx_governor_cleanup(); } catch {}
      window.__ag_fx_governor_cleanup = null;
    }
    const BURST_MS = 8000;
    const INTERACT_SEL =
      '#antigravity\\.agentSidePanelInputBox, [role="menu"], [data-mention-menu], #nb-live-quota-popover, #ag-live-metrics-tooltip, #ag-suite-cli-btn, #ag-suite-aura-btn, #ag-suite-vault-btn, #ag-suite-explorer-btn, #ag-suite-update-btn';
    let idleTimer = 0;
    let lastHoverBurstAt = 0;

    const getPerfMode = () => {
      const m = document.documentElement?.getAttribute("data-nb-fx-perf-mode") || "smart";
      return m === "flow" || m === "static" ? m : "smart";
    };

    const setIdle = (idle) => {
      const root = document.documentElement;
      if (!root) return;
      if (!isSuiteActive()) {
        root.removeAttribute("data-nb-fx-idle");
        return;
      }
      if (idle) {
        if (root.getAttribute("data-nb-fx-idle") !== "1") {
          root.setAttribute("data-nb-fx-idle", "1");
        }
      } else if (root.hasAttribute("data-nb-fx-idle")) {
        root.removeAttribute("data-nb-fx-idle");
      }
    };

    const isWindowInactive = () =>
      document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus());

    const scheduleIdleCheck = (delayMs = BURST_MS) => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        const mode = getPerfMode();
        if (mode === "static" || isWindowInactive()) {
          setIdle(true);
          return;
        }
        if (mode === "flow") {
          setIdle(false);
          return;
        }
        if (wasAgentRunning) {
          scheduleIdleCheck(6000);
          return;
        }
        setIdle(true);
      }, delayMs);
    };

    const wakeBurst = (delayMs = BURST_MS) => {
      const mode = getPerfMode();
      if (mode === "static" || isWindowInactive()) {
        clearTimeout(idleTimer);
        setIdle(true);
        return;
      }
      setIdle(false);
      if (mode === "flow") {
        clearTimeout(idleTimer);
        return;
      }
      scheduleIdleCheck(delayMs);
    };

    const onScopedInteract = (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !target.closest?.(INTERACT_SEL)) return;
      wakeBurst(BURST_MS);
    };

    const onComposerHover = (e) => {
      if (getPerfMode() !== "smart") return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !target.closest?.(INTERACT_SEL)) return;
      const now = Date.now();
      if (now - lastHoverBurstAt < 1500) return;
      lastHoverBurstAt = now;
      wakeBurst(BURST_MS);
    };

    const onVisibilityOrFocus = () => {
      const mode = getPerfMode();
      if (mode === "static" || isWindowInactive()) {
        clearTimeout(idleTimer);
        setIdle(true);
        return;
      }
      wakeBurst(BURST_MS);
    };

    document.addEventListener("focusin", onScopedInteract, true);
    document.addEventListener("keydown", onScopedInteract, true);
    document.addEventListener("input", onScopedInteract, true);
    document.addEventListener("pointerdown", onScopedInteract, true);
    document.addEventListener("pointerover", onComposerHover, { passive: true });
    window.addEventListener("focus", onVisibilityOrFocus, { passive: true });
    window.addEventListener("blur", onVisibilityOrFocus, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityOrFocus);

    window.__ag_fx_governor_sync = onVisibilityOrFocus;
    onVisibilityOrFocus();

    window.__ag_fx_governor_cleanup = () => {
      clearTimeout(idleTimer);
      document.removeEventListener("focusin", onScopedInteract, true);
      document.removeEventListener("keydown", onScopedInteract, true);
      document.removeEventListener("input", onScopedInteract, true);
      document.removeEventListener("pointerdown", onScopedInteract, true);
      document.removeEventListener("pointerover", onComposerHover);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("blur", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.__ag_fx_governor_sync = null;
    };
  }

  let lastSidebarTickAt = 0;
  let wasHostAgentBusy = false;
  window.__ag_suite_host_tick_fn = () => {
    syncUiEffectsFromThemeVars();
    if (!isSuiteActive()) return;
    ensureCliButton();
    window.__NB_QUOTA_UI__?.checkAndRunAutoResume?.();
    // 复用现有 4 秒轻量 tick 监测对话从「运行中 → 刚结束」跳变，零新增定时器实现对话结束即刷配额
    const isHostAgentBusyNow = Boolean(
      document.querySelector('button[data-testid="input-cancel-button"], button[data-testid="stop-button"]')
    );
    if (wasHostAgentBusy && !isHostAgentBusyNow) {
      syncNativeModelQuotas(true).catch(() => {});
    }
    wasHostAgentBusy = isHostAgentBusyNow;
    if (document.hidden) return;
    ensureComposerResponsiveObserver();
    ensureSidebarObserver();
    ensureChatStreamObserver();
    ensureChatRouteHooks();
    if (!document.querySelector("[data-mention-menu]")) {
      const now = Date.now();
      const sbScrolling = Boolean(window.__ag_sidebar_scroll_state?.scrolling);
      if (!sbScrolling) {
        const needsSidebar =
          now - lastSidebarTickAt >= 8000 ||
          Boolean(document.querySelector("aside:not([data-nb-sidebar=\"1\"])"));
        if (needsSidebar) {
          lastSidebarTickAt = now;
          decorateLeftSidebarDom();
          decorateChatStreamDom();
        } else {
          syncSidebarRunningRows();
        }
      }
      const hasFloatingUi = Boolean(
        document.querySelector('[role="menu"], [role="listbox"], [role="tooltip"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-nb-menu-surface]') ||
        document.body.children.length > 3
      );
      if (hasFloatingUi) {
        decorateHostPopovers();
        window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
      }
    }
    window.__NB_QUOTA_UI__?.ensureLiveQuotaPill();
    window.__NB_QUOTA_UI__?.checkTurnCompletionAndRefresh();
    window.__NB_QUOTA_UI__?.syncComposerResponsiveLayout?.();
    window.__NB_QUOTA_UI__?.checkAndTriggerAutoCompact?.();
  };

  syncUiEffectsFromThemeVars();
  decorateLeftSidebarDom();
  decorateChatStreamDom();
  decorateHostPopovers();
  ensureSidebarObserver();
  ensureChatStreamObserver();
  ensureChatRouteHooks();
  initFxPowerGovernor();

  if (!window.__ag_suite_host_timers_v1) {
    window.__ag_suite_host_timers_v1 = true;
    ensureCliButton();
    ensureLiveQuotaPill();
    ensureComposerResponsiveObserver();
    refreshAutoCompactConfig(true);
    window.addEventListener("focus", () => {
      if (isSuiteActive()) refreshAutoCompactConfig(true);
    }, { passive: true });
    if (window.__ag_suite_host_interval_id) clearInterval(window.__ag_suite_host_interval_id);
    window.__ag_suite_host_interval_id = setInterval(() => window.__ag_suite_host_tick_fn?.(), 4000);
    initLastRoutePersistence();
    setTimeout(() => { if (isSuiteActive()) syncNativeModelQuotas(false); }, 50);
    setTimeout(() => { if (isSuiteActive()) syncNativeModelQuotas(true); }, 1200);
    if (window.__ag_auto_resume_boot_timer) clearTimeout(window.__ag_auto_resume_boot_timer);
    window.__ag_auto_resume_boot_timer = setTimeout(() => {
      if (isSuiteActive()) window.__NB_QUOTA_UI__?.checkAndRunAutoResume?.(true);
    }, 2200);
    setTimeout(() => { if (isSuiteActive()) syncNativeModelQuotas(false); }, 6000);
    if (window.__ag_suite_quota_interval_id) clearInterval(window.__ag_suite_quota_interval_id);
    window.__ag_suite_quota_interval_id = setInterval(() => {
      if (isSuiteActive() && !document.hidden) syncNativeModelQuotas(false);
    }, 20000);
    setTimeout(() => { if (isSuiteActive()) checkUpdatesOnce(); }, 4500);
  } else {
    if (window.__ag_suite_host_interval_id) clearInterval(window.__ag_suite_host_interval_id);
    window.__ag_suite_host_interval_id = setInterval(() => window.__ag_suite_host_tick_fn?.(), 4000);
    if (window.__ag_suite_quota_interval_id) clearInterval(window.__ag_suite_quota_interval_id);
    window.__ag_suite_quota_interval_id = setInterval(() => {
      if (isSuiteActive() && !document.hidden) syncNativeModelQuotas(false);
    }, 20000);
    ensureCliButton();
    ensureLiveQuotaPill();
    ensureComposerResponsiveObserver();
    initLastRoutePersistence();
    refreshAutoCompactConfig(true);
    syncNativeModelQuotas(true);
    if (window.__ag_auto_resume_boot_timer) clearTimeout(window.__ag_auto_resume_boot_timer);
    window.__ag_auto_resume_boot_timer = setTimeout(() => {
      if (isSuiteActive()) window.__NB_QUOTA_UI__?.checkAndRunAutoResume?.(true);
    }, 1800);
  }
  // 4b. 全局外观联动：将引力中枢的「跟随系统 / 深空暗夜 / 极光浅色」实时同步至 Antigravity 原生 themeModeProvider
  const APPEARANCE_SEQ_STORAGE_KEY = "nb_last_applied_appearance_seq";
  const APPEARANCE_MODE_MAP = { auto: 1, system: 1, light: 2, dark: 3 };

  function findAntigravityThemeModeProvider() {
    if (window.__nb_theme_mode_provider && typeof window.__nb_theme_mode_provider.pushUpdate === "function") {
      return window.__nb_theme_mode_provider;
    }
    try {
      const rootEl = document.getElementById("root") || document.body?.firstElementChild;
      if (!rootEl) return null;
      const fiberKey = Object.keys(rootEl).find((k) => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"));
      if (!fiberKey) return null;
      const visited = new Set();
      const stack = [rootEl[fiberKey]];
      while (stack.length && visited.size < 5000) {
        const node = stack.pop();
        if (!node || visited.has(node)) continue;
        visited.add(node);
        const val = node.memoizedProps?.value;
        if (val && typeof val === "object" && val.themeModeProvider && typeof val.themeModeProvider.pushUpdate === "function") {
          window.__nb_theme_mode_provider = val.themeModeProvider;
          return val.themeModeProvider;
        }
        if (node.child) stack.push(node.child);
        if (node.sibling) stack.push(node.sibling);
      }
    } catch {}
    return null;
  }

  function applyHostAppearance(mode) {
    const key = String(mode || "").trim().toLowerCase();
    const targetMode = APPEARANCE_MODE_MAP[key];
    if (!targetMode) return false;
    const provider = findAntigravityThemeModeProvider();
    if (!provider) return false;
    const curState = typeof provider.getState === "function" ? provider.getState() : undefined;
    if (curState !== targetMode) {
      provider.pushUpdate(targetMode);
    }
    setTimeout(() => {
      try {
        if (typeof window.__ag_sync_color_scheme_fn === "function") {
          window.__ag_sync_color_scheme_fn();
        }
      } catch {}
    }, 80);
    return true;
  }

  function syncHostAppearanceFromThemeVars(retry = 0) {
    try {
      const st = document.documentElement.style;
      const mode = st.getPropertyValue("--ag-suite-appearance").trim();
      const seq = st.getPropertyValue("--ag-suite-appearance-seq").trim();
      if (!mode || !seq) return;
      try {
        if (localStorage.getItem(APPEARANCE_SEQ_STORAGE_KEY) === seq) return;
      } catch {}
      const provider = findAntigravityThemeModeProvider();
      if (!provider) {
        if (retry < 10) {
          setTimeout(() => syncHostAppearanceFromThemeVars(retry + 1), 250);
        }
        return;
      }
      try { localStorage.setItem(APPEARANCE_SEQ_STORAGE_KEY, seq); } catch {}
      applyHostAppearance(mode);
    } catch {}
  }

  // 4c. 实时 Token 吞吐极值监控（峰值 / 最低 / 平均）+ 可开关悬浮窗与后端同步
  const TPS_MONITOR_STORAGE_KEY = "nb_tps_monitor_v1";
  const TPS_RESET_SEQ_KEY = "nb_tps_reset_seq_v1";
  const tpsMonitorLocal = (window.__NB_TPS_MONITOR_STATE__ = window.__NB_TPS_MONITOR_STATE__ || (() => {
    const base = { peakTps: 0, minTps: 0, sumTps: 0, avgTps: 0, sampleCount: 0, lastTps: 0, lastSig: "", updatedAt: 0 };
    try {
      const raw = localStorage.getItem(TPS_MONITOR_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const sampleCount = Math.max(0, Math.round(Number(parsed.sampleCount) || 0));
          const sumTps = Math.max(0, Number(parsed.sumTps) || 0);
          const peakTps = Math.max(0, Math.round(Number(parsed.peakTps) || 0));
          const minTps = Math.max(0, Math.round(Number(parsed.minTps) || 0));
          const avgTps = sampleCount > 0 ? Math.round(sumTps / sampleCount) : 0;
          return {
            peakTps,
            minTps,
            sumTps,
            avgTps,
            sampleCount,
            lastTps: Math.max(0, Math.round(Number(parsed.lastTps) || 0)),
            lastSig: typeof parsed.lastSig === "string" ? parsed.lastSig : "",
            updatedAt: Number(parsed.updatedAt) || 0
          };
        }
      }
    } catch {}
    return base;
  })());

  function persistLocalTpsMonitor() {
    try {
      localStorage.setItem(TPS_MONITOR_STORAGE_KEY, JSON.stringify(tpsMonitorLocal));
    } catch {}
  }

  function isTpsMonitorEnabled() {
    try {
      const val = document.documentElement.style.getPropertyValue("--ag-tps-monitor").trim().toLowerCase();
      return val !== "off";
    } catch {
      return true;
    }
  }

  function resetLocalTpsMonitor(seqValue) {
    tpsMonitorLocal.peakTps = 0;
    tpsMonitorLocal.minTps = 0;
    tpsMonitorLocal.sumTps = 0;
    tpsMonitorLocal.avgTps = 0;
    tpsMonitorLocal.sampleCount = 0;
    tpsMonitorLocal.lastTps = 0;
    tpsMonitorLocal.lastSig = "";
    tpsMonitorLocal.updatedAt = Date.now();
    persistLocalTpsMonitor();
    if (seqValue) {
      try { localStorage.setItem(TPS_RESET_SEQ_KEY, String(seqValue)); } catch {}
    }
    syncTpsTooltipRow();
  }

  function checkTpsMonitorResetFromThemeVars() {
    try {
      const seq = document.documentElement.style.getPropertyValue("--ag-tps-monitor-reset").trim();
      if (!seq) return;
      let prevSeq = "";
      try { prevSeq = localStorage.getItem(TPS_RESET_SEQ_KEY) || ""; } catch {}
      if (seq !== prevSeq) {
        resetLocalTpsMonitor(seq);
      }
    } catch {}
  }

  function syncTpsTooltipRow() {
    try {
      const tip = document.getElementById("ag-live-metrics-tooltip");
      if (!tip) return;
      ensureTooltipTpsObserver(tip);
      const enabled = isTpsMonitorEnabled();
      const existing = document.getElementById("nb-tt-tps-monitor-row");
      if (!enabled || tpsMonitorLocal.sampleCount <= 0) {
        if (existing) existing.remove();
        return;
      }
      const nextHtml =
        `<span class="ag-tt-lbl">吞吐极值 (${tpsMonitorLocal.sampleCount}次)</span>` +
        `<span class="ag-tt-val">` +
        `<span class="ag-tt-num" style="color:#34a853">峰 ${tpsMonitorLocal.peakTps}</span>` +
        ` <span class="ag-tt-dot">·</span> ` +
        `<span class="ag-tt-num">均 ${tpsMonitorLocal.avgTps}</span>` +
        ` <span class="ag-tt-dot">·</span> ` +
        `<span class="ag-tt-num" style="color:#fbbc05">低 ${tpsMonitorLocal.minTps}</span>` +
        ` <span class="ag-tt-muted">tok/s</span>` +
        `</span>`;
      if (existing) {
        if (existing.innerHTML !== nextHtml) {
          tip.__nbUpdatingTps = true;
          existing.innerHTML = nextHtml;
          tip.__nbUpdatingTps = false;
        }
        return;
      }
      const row = document.createElement("div");
      row.className = "ag-tt-row";
      row.id = "nb-tt-tps-monitor-row";
      row.innerHTML = nextHtml;
      const footer = tip.querySelector(".ag-tt-footer");
      tip.__nbUpdatingTps = true;
      if (footer && footer.parentElement === tip) {
        tip.insertBefore(row, footer);
      } else {
        tip.appendChild(row);
      }
      tip.__nbUpdatingTps = false;
    } catch {}
  }

  function ensureTooltipTpsObserver(tip) {
    if (!tip || tip.__nb_tps_tt_obs) return;
    tip.__nb_tps_tt_obs = true;
    try {
      const mo = new MutationObserver(() => {
        if (tip.__nbUpdatingTps) return;
        if (isTpsMonitorEnabled() && tpsMonitorLocal.sampleCount > 0 && !document.getElementById("nb-tt-tps-monitor-row")) {
          syncTpsTooltipRow();
        }
        if (window.__NB_CACHE_HIT_STATE__?.lastInputTokens > 0 && !document.getElementById("nb-tt-cache-hit-row")) {
          syncCacheHitTooltipRow();
        }
      });
      mo.observe(tip, { childList: true });
    } catch {}
  }

  const cacheHitState = (window.__NB_CACHE_HIT_STATE__ = window.__NB_CACHE_HIT_STATE__ || {
    convId: "",
    lastFetchAt: 0,
    lastHitRatePct: null,
    lastInputTokens: 0,
    lastCacheReadTokens: 0,
    status: "warmup",
    advisoryLevel: "neutral",
    lastColdNoticeAt: 0,
    lastColdNoticeConv: ""
  });

  function formatCompactTok(n) {
    const v = Number(n) || 0;
    if (v >= 1e12) return (v / 1e12).toFixed(2) + "T";
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return Math.round(v / 1e3) + "k";
    return String(Math.round(v));
  }

  function syncCacheHitTooltipRow() {
    try {
      const tip = document.getElementById("ag-live-metrics-tooltip");
      if (!tip) return;
      ensureTooltipTpsObserver(tip);
      const existing = document.getElementById("nb-tt-cache-hit-row");
      if (!isSuiteActive() || !cacheHitState.lastInputTokens || cacheHitState.lastHitRatePct === null) {
        if (existing) existing.remove();
        return;
      }
      const pct = cacheHitState.lastHitRatePct;
      const color = pct >= 75 ? "#34a853" : pct >= 40 ? "#fbbc05" : "#ea4335";
      const tag =
        cacheHitState.advisoryLevel === "cold_high_ctx"
          ? "冷·建议开新会话"
          : cacheHitState.status === "hot"
          ? "热·省额度"
          : cacheHitState.status === "warm"
          ? "温"
          : "冷";
      const nextHtml =
        `<span class="ag-tt-lbl">前缀缓存命中</span>` +
        `<span class="ag-tt-val">` +
        `<span class="ag-tt-num" style="color:${color}">${pct}%</span>` +
        ` <span class="ag-tt-dot">·</span> ` +
        `<span class="ag-tt-muted">${formatCompactTok(cacheHitState.lastCacheReadTokens)}/${formatCompactTok(cacheHitState.lastInputTokens)} (${tag})</span>` +
        `</span>`;
      if (existing) {
        if (existing.innerHTML !== nextHtml) {
          tip.__nbUpdatingTps = true;
          existing.innerHTML = nextHtml;
          tip.__nbUpdatingTps = false;
        }
        return;
      }
      const row = document.createElement("div");
      row.className = "ag-tt-row";
      row.id = "nb-tt-cache-hit-row";
      row.innerHTML = nextHtml;
      const footer = tip.querySelector(".ag-tt-footer");
      tip.__nbUpdatingTps = true;
      if (footer && footer.parentElement === tip) {
        tip.insertBefore(row, footer);
      } else {
        tip.appendChild(row);
      }
      tip.__nbUpdatingTps = false;
    } catch {}
  }

  async function refreshCacheHitStat(force = false) {
    try {
      if (!isSuiteActive()) return;
      const m = location.pathname.match(/\/c\/([0-9a-f-]{16,64})/i);
      const convId = m ? m[1] : "";
      if (!convId) return;
      const now = Date.now();
      if (!force && cacheHitState.convId === convId && now - cacheHitState.lastFetchAt < 5000) {
        syncCacheHitTooltipRow();
        return;
      }
      cacheHitState.lastFetchAt = now;
      cacheHitState.convId = convId;
      const r = await bridgeFetch(`/api/suite-history/overview?conversationId=${encodeURIComponent(convId)}&limit=1`, { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      const cs = j?.cacheStats;
      if (cs) {
        cacheHitState.lastHitRatePct = cs.lastHitRatePct;
        cacheHitState.lastInputTokens = Number(cs.lastInputTokens) || 0;
        cacheHitState.lastCacheReadTokens = Number(cs.lastCacheReadTokens) || 0;
        cacheHitState.status = cs.status || "warmup";
        cacheHitState.advisoryLevel = cs.advisory?.level || "neutral";
        syncCacheHitTooltipRow();

        const coldReady =
          cacheHitState.advisoryLevel === "cold_high_ctx" &&
          !wasAgentRunning &&
          (cacheHitState.lastColdNoticeConv !== convId || now - cacheHitState.lastColdNoticeAt >= 10 * 60 * 1000);
        if (coldReady) {
          cacheHitState.lastColdNoticeConv = convId;
          cacheHitState.lastColdNoticeAt = now;
          showMiniNotice("当前前缀缓存已冷，继续追问将全量重算高额上下文；可在引力中枢「历史目录」勾选 1–3 条证据开启新会话", false);
        }
      }
    } catch {}
  }

  function tryScrollToHistoryKeyword(nav) {
    const kw = String(nav?.keyword || "").replace(/…$/, "").trim().slice(0, 28);
    if (!kw) return false;
    const candidates = document.querySelectorAll('[class*="chat-message"], [data-testid*="message"], .prose, main article, main section');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const txt = (el.textContent || "").trim();
      if (txt && txt.includes(kw)) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        const prevOutline = el.style.outline;
        const prevRadius = el.style.borderRadius;
        el.style.outline = "2px solid #8ab4f8";
        el.style.borderRadius = "8px";
        setTimeout(() => {
          el.style.outline = prevOutline;
          el.style.borderRadius = prevRadius;
        }, 2200);
        return true;
      }
    }
    return false;
  }

  async function pollPendingHistoryNavigate() {
    try {
      if (!isSuiteActive() || document.hidden) return;
      if (typeof document.hasFocus === "function" && !document.hasFocus()) return;
      const r = await bridgeFetch("/api/suite-history/navigate", { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      const nav = j?.pending;
      if (!nav || !nav.conversationId) return;
      const targetRoute = `/c/${nav.conversationId}`;
      if (!location.pathname.startsWith(targetRoute)) {
        try {
          history.pushState(history.state, "", targetRoute);
          window.dispatchEvent(new PopStateEvent("popstate"));
        } catch {
          location.assign(`${location.origin}${targetRoute}`);
          return;
        }
        setTimeout(() => {
          const hit = tryScrollToHistoryKeyword(nav);
          if (!hit) {
            showMiniNotice(`已打开会话，请检索「${nav.keyword.slice(0, 18)}」或核查 transcript.jsonl#L${nav.lineStart}-L${nav.lineEnd}`, false);
          }
        }, 650);
      } else {
        const hit = tryScrollToHistoryKeyword(nav);
        if (!hit) {
          showMiniNotice(`未命中页面节点，请搜「${nav.keyword.slice(0, 18)}」(transcript.jsonl#L${nav.lineStart}-L${nav.lineEnd})`, false);
        }
      }
    } catch {}
  }

  if (window.__ag_suite_history_nav_timer) clearInterval(window.__ag_suite_history_nav_timer);
  window.__ag_suite_history_nav_timer = setInterval(pollPendingHistoryNavigate, 4000);
  if (window.__ag_day_sync_poll_timer) {
    clearInterval(window.__ag_day_sync_poll_timer);
    window.__ag_day_sync_poll_timer = null;
  }
  try {
    document.querySelectorAll('[data-nb-native-rail-muted="1"]').forEach((el) => el.removeAttribute("data-nb-native-rail-muted"));
    document.getElementById("nb-chat-day-nav")?.remove();
  } catch {}
  setTimeout(() => refreshCacheHitStat(false), 1800);

  function recordLiveTpsSample() {
    try {
      checkTpsMonitorResetFromThemeVars();
      if (!isTpsMonitorEnabled()) {
        syncTpsTooltipRow();
        return getTpsMonitorSnapshot();
      }
      const m = window.__ag_last_metrics;
      let tps = Math.round(Number(m?.displayTps) || 0);
      if (tps <= 0) {
        const pillNum = document.querySelector("#ag-live-metrics-pill .nb-cp-tps b")?.textContent?.trim();
        tps = Math.round(Number(pillNum) || 0);
      }
      const sig = String(m?.sig || "");
      if (Number.isFinite(tps) && tps > 0 && tps < 50000 && (!sig || sig !== tpsMonitorLocal.lastSig)) {
        const now = Date.now();
        tpsMonitorLocal.peakTps = Math.max(tpsMonitorLocal.peakTps || 0, tps);
        tpsMonitorLocal.minTps = tpsMonitorLocal.minTps > 0 ? Math.min(tpsMonitorLocal.minTps, tps) : tps;
        tpsMonitorLocal.sumTps = (tpsMonitorLocal.sumTps || 0) + tps;
        tpsMonitorLocal.sampleCount = (tpsMonitorLocal.sampleCount || 0) + 1;
        tpsMonitorLocal.avgTps = Math.round(tpsMonitorLocal.sumTps / tpsMonitorLocal.sampleCount);
        tpsMonitorLocal.lastTps = tps;
        if (sig) tpsMonitorLocal.lastSig = sig;
        tpsMonitorLocal.updatedAt = now;
        persistLocalTpsMonitor();

        const b = window.__AG_SUITE_BRIDGE__;
        if (b && b.origin && b.token) {
          fetch(`${b.origin}/api/suite-tps-monitor`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Suite-Token": b.token },
            body: JSON.stringify({ sample: { tps, sig, ts: now } })
          }).catch(() => {});
        }
      }
      syncTpsTooltipRow();
    } catch {}
    return getTpsMonitorSnapshot();
  }

  function getTpsMonitorSnapshot() {
    return {
      enabled: isTpsMonitorEnabled(),
      peakTps: tpsMonitorLocal.peakTps,
      minTps: tpsMonitorLocal.minTps,
      avgTps: tpsMonitorLocal.avgTps,
      sampleCount: tpsMonitorLocal.sampleCount,
      lastTps: tpsMonitorLocal.lastTps,
      updatedAt: tpsMonitorLocal.updatedAt
    };
  }

  if (window.__NB_QUOTA_UI__) {
    window.__NB_QUOTA_UI__.applyHostAppearance = applyHostAppearance;
    window.__NB_QUOTA_UI__.syncHostAppearanceFromThemeVars = syncHostAppearanceFromThemeVars;
    window.__NB_QUOTA_UI__.getTpsMonitorState = getTpsMonitorSnapshot;
    window.__NB_QUOTA_UI__.recordLiveTpsSample = recordLiveTpsSample;
    window.__NB_QUOTA_UI__.resetTpsMonitor = () => resetLocalTpsMonitor(String(Date.now()));
    window.__NB_QUOTA_UI__.refreshCacheHitStat = refreshCacheHitStat;
    window.__NB_QUOTA_UI__.syncCacheHitTooltipRow = syncCacheHitTooltipRow;
  }

  syncHostAppearanceFromThemeVars(0);
  recordLiveTpsSample();

  if (!window.__nb_appearance_obs_v1) {
    window.__nb_appearance_obs_v1 = true;
    try {
      if (window.__nb_appearance_observer) {
        try { window.__nb_appearance_observer.disconnect(); } catch {}
      }
      const appObs = new MutationObserver(() => {
        if (!isSuiteActive()) return;
        syncHostAppearanceFromThemeVars(0);
        syncUiEffectsFromThemeVars();
        checkTpsMonitorResetFromThemeVars();
        syncTpsTooltipRow();
      });
      appObs.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
      window.__nb_appearance_observer = appObs;
    } catch {}
  }

  // ===== Section 16: GPT 风格启动与切换账号全屏动画（支持自定义 PNG/JPG/GIF/WebP 等壁纸与宿主背景联动） =====
  (function initGravitySplashController() {
    const SPLASH_ROOT_ID = "nb-gravity-splash-root";
    const HOST_BG_ROOT_ID = "nb-gravity-host-bg";
    const SPLASH_CFG_LS_KEY = "ag_gravity_splash_cfg_v1";
    const SPLASH_BOOT_SS_KEY = "__ag_splash_boot_shown_v1";
    const SPLASH_PENDING_SS_KEY = "__ag_splash_pending_switch_v1";
    const SPLASH_ACKED_SS_KEY = "__ag_splash_acked_event_id_v1";
    const SPLASH_CARD_TRANS_LS_KEY = "__ag_splash_card_transparency_v1";
    const NB_DASH_ASSET_REV = "20261229-v2246";
    const DEFAULT_SPLASH_CFG = {
      enabled: false,
      style: "starlight",
      onStartup: true,
      onAccountSwitch: true,
      activeWallpaperId: "",
      randomOnTrigger: false,
      fitMode: "cover",
      overlayDim: 48,
      overlayBlur: 0,
      durationMs: 5000,
      hostBgEnabled: false,
      hostBgMode: "wallpaper",
      hostBgStrength: 35,
      hostBgBlur: 4,
      hostBgCardTransparency: 56,
      wallpapers: []
    };
    let dashReloadAckTimer = null;

    function readHostCardTransFallback() {
      try {
        const raw = localStorage.getItem(SPLASH_CARD_TRANS_LS_KEY);
        if (raw !== null && raw !== "") {
          const n = Number(raw);
          if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)));
        }
      } catch {}
      return 56;
    }

    function writeHostCardTransFallback(val) {
      const n = Number(val);
      if (!Number.isFinite(n)) return;
      try { localStorage.setItem(SPLASH_CARD_TRANS_LS_KEY, String(Math.max(0, Math.min(100, Math.round(n))))); } catch {}
    }

    function applyHostCardTransparencyVars(rootEl, cardTrans) {
      if (!rootEl) return 56;
      const n = cardTrans === null || cardTrans === undefined || cardTrans === "" ? NaN : Number(cardTrans);
      const t = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : readHostCardTransFallback();
      const baseA = Number(((100 - t) / 100).toFixed(3));
      const hiA = Number(Math.min(1, baseA * 1.18).toFixed(3));
      const loA = Number((baseA * 0.82).toFixed(3));
      const sbA = Number((baseA * 0.68).toFixed(3));
      const lightA = Number(Math.min(0.98, baseA * 1.24).toFixed(3));
      const lightHiA = Number(Math.min(0.98, baseA * 1.40).toFixed(3));
      const lightSbA = Number(Math.min(0.96, baseA * 0.95).toFixed(3));
      rootEl.style.setProperty("--nb-host-card-alpha", String(baseA));
      rootEl.style.setProperty("--nb-host-card-alpha-hi", String(hiA));
      rootEl.style.setProperty("--nb-host-card-alpha-lo", String(loA));
      rootEl.style.setProperty("--nb-host-sb-alpha", String(sbA));
      rootEl.style.setProperty("--nb-host-card-alpha-light", String(lightA));
      rootEl.style.setProperty("--nb-host-card-alpha-light-hi", String(lightHiA));
      rootEl.style.setProperty("--nb-host-sb-alpha-light", String(lightSbA));
      return t;
    }

    let activeCfg = { ...DEFAULT_SPLASH_CFG };
    let builtinWallpapers = [];
    let maskAccountsFlag = false;
    let currentObjectUrl = "";
    let hostBgObjectUrl = "";
    let hostBgMediaToken = 0;
    let hostBgAppliedWpId = "";
    let currentFallbackTimer = null;
    let currentFadeTimer = null;
    let currentCompleteTimer = null;
    let currentEscHandler = null;
    let activeMediaToken = 0;

    function maskEmailText(email) {
      const s = String(email || "").trim();
      if (!s) return "";
      if (!maskAccountsFlag) return s;
      const at = s.indexOf("@");
      if (at <= 0) return "*".repeat(Math.min(8, s.length));
      return "*".repeat(at) + s.slice(at);
    }

    function escapeHtml(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function normalizeCfgLocal(raw) {
      const src = raw && typeof raw === "object" ? raw : {};
      const clamp = (v, min, max, fb) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fb;
        return Math.max(min, Math.min(max, Math.round(n)));
      };
      return {
        enabled: Boolean(src.enabled),
        style: src.style === "classic" ? "classic" : "starlight",
        onStartup: src.onStartup !== false,
        onAccountSwitch: src.onAccountSwitch !== false,
        activeWallpaperId: String(src.activeWallpaperId || "").trim(),
        randomOnTrigger: Boolean(src.randomOnTrigger),
        fitMode: src.fitMode === "contain" ? "contain" : "cover",
        overlayDim: clamp(src.overlayDim, 0, 85, 48),
        overlayBlur: clamp(src.overlayBlur, 0, 24, 0),
        durationMs: clamp(src.durationMs, 1500, 10000, 5000),
        hostBgEnabled: Boolean(src.hostBgEnabled),
        hostBgMode: "wallpaper",
        hostBgStrength: clamp(src.hostBgStrength, 10, 85, 35),
        hostBgBlur: clamp(src.hostBgBlur, 0, 24, 4),
        hostBgCardTransparency: (() => {
          const rawCt = src.hostBgCardTransparency;
          if (rawCt !== undefined && rawCt !== null && rawCt !== "" && Number.isFinite(Number(rawCt))) {
            const ct = Math.max(0, Math.min(100, Math.round(Number(rawCt))));
            writeHostCardTransFallback(ct);
            return ct;
          }
          return readHostCardTransFallback();
        })(),
        wallpapers: Array.isArray(src.wallpapers) ? src.wallpapers : []
      };
    }

    let cachedActiveMeta = null;

    function loadCachedCfg() {
      try {
        const txt = localStorage.getItem(SPLASH_CFG_LS_KEY);
        if (txt) {
          const parsed = JSON.parse(txt);
          if (parsed && typeof parsed === "object") {
            if (Array.isArray(parsed.__builtins)) builtinWallpapers = parsed.__builtins;
            if (parsed.__activeWallpaper && typeof parsed.__activeWallpaper === "object") {
              cachedActiveMeta = parsed.__activeWallpaper;
            }
            return normalizeCfgLocal(parsed);
          }
        }
      } catch {}
      return { ...DEFAULT_SPLASH_CFG };
    }

    function persistCachedCfg(cfg, extraBuiltins = null, extraActive = null) {
      try {
        const builtinsSlim = Array.isArray(extraBuiltins)
          ? extraBuiltins
          : (Array.isArray(builtinWallpapers) ? builtinWallpapers : []);
        const activeMeta = extraActive || cachedActiveMeta || null;
        if (extraActive) cachedActiveMeta = extraActive;
        const rawWallpapers = Array.isArray(cfg?.wallpapers) ? cfg.wallpapers : [];
        const slimWallpapers = [];
        const seenWpIds = new Set();
        const pushSlimWp = (w) => {
          if (!w || !w.id || seenWpIds.has(w.id)) return;
          seenWpIds.add(w.id);
          slimWallpapers.push({
            id: w.id,
            name: w.name || "",
            mime: w.mime || "",
            ext: w.ext || ""
          });
        };
        if (cfg?.activeWallpaperId) {
          const hit = rawWallpapers.find((w) => w && w.id === cfg.activeWallpaperId);
          if (hit) pushSlimWp(hit);
        }
        for (const w of rawWallpapers) {
          if (slimWallpapers.length >= 200) break;
          pushSlimWp(w);
        }
        const payload = {
          ...cfg,
          wallpapers: slimWallpapers,
          __builtins: builtinsSlim.slice(0, 60).map((b) => ({
            id: b.id,
            category: b.category,
            categoryLabel: b.categoryLabel,
            name: b.name,
            enTag: b.enTag,
            greeting: b.greeting,
            accent: b.accent,
            mime: b.mime,
            ext: b.ext,
            isBuiltin: true
          })),
          __activeWallpaper: activeMeta ? {
            id: activeMeta.id,
            name: activeMeta.name,
            enTag: activeMeta.enTag,
            greeting: activeMeta.greeting,
            accent: activeMeta.accent,
            mime: activeMeta.mime,
            ext: activeMeta.ext,
            isBuiltin: Boolean(activeMeta.isBuiltin)
          } : null
        };
        localStorage.setItem(SPLASH_CFG_LS_KEY, JSON.stringify(payload));
      } catch {}
    }

    function clearTimers() {
      if (currentFallbackTimer) {
        clearTimeout(currentFallbackTimer);
        currentFallbackTimer = null;
      }
      if (currentFadeTimer) {
        clearTimeout(currentFadeTimer);
        currentFadeTimer = null;
      }
      if (currentCompleteTimer) {
        clearTimeout(currentCompleteTimer);
        currentCompleteTimer = null;
      }
    }

    function revokeCurrentObjectUrl() {
      if (currentObjectUrl) {
        try { URL.revokeObjectURL(currentObjectUrl); } catch {}
        currentObjectUrl = "";
      }
    }

    function removeEscHandler() {
      if (currentEscHandler) {
        try { window.removeEventListener("keydown", currentEscHandler, true); } catch {}
        currentEscHandler = null;
      }
    }

    function clearPendingSession() {
      try { sessionStorage.removeItem(SPLASH_PENDING_SS_KEY); } catch {}
    }

    function markEventAcked(eventId) {
      if (!eventId) return;
      try { sessionStorage.setItem(SPLASH_ACKED_SS_KEY, String(eventId)); } catch {}
      bridgeFetch("/api/suite-splash/ack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: String(eventId) })
      }).catch(() => {});
    }

    function isEventAcked(eventId) {
      if (!eventId) return false;
      try { return sessionStorage.getItem(SPLASH_ACKED_SS_KEY) === String(eventId); } catch { return false; }
    }

    function dismissGravitySplash(immediate = false) {
      clearTimers();
      removeEscHandler();
      const root = document.getElementById(SPLASH_ROOT_ID);
      if (!root) {
        revokeCurrentObjectUrl();
        return;
      }
      if (immediate) {
        activeMediaToken++;
        revokeCurrentObjectUrl();
        root.remove();
        return;
      }
      root.classList.add("nb-splash-leaving");
      currentFadeTimer = setTimeout(() => {
        currentFadeTimer = null;
        activeMediaToken++;
        revokeCurrentObjectUrl();
        document.getElementById(SPLASH_ROOT_ID)?.remove();
      }, 540);
    }

    function resolveScheme() {
      const attr = document.documentElement?.getAttribute?.("data-ag-color-scheme");
      if (attr === "light" || attr === "dark") return attr;
      if (document.body?.classList?.contains?.("theme-light")) return "light";
      return "dark";
    }

    function getAllWallpapersPool(cfg) {
      const custom = Array.isArray(cfg?.wallpapers) ? cfg.wallpapers : [];
      const builtins = Array.isArray(builtinWallpapers) ? builtinWallpapers : [];
      return [...custom, ...builtins];
    }

    function resolveWallpaperMeta(cfg, wallpaperId, explicitMeta = null) {
      if (explicitMeta && typeof explicitMeta === "object" && (!wallpaperId || explicitMeta.id === wallpaperId)) {
        return explicitMeta;
      }
      const pool = getAllWallpapersPool(cfg);
      const hit = wallpaperId ? pool.find((w) => w.id === wallpaperId) : null;
      if (hit) return hit;
      return pool[0] || null;
    }

    function pickWallpaperId(cfg, preferredId = "") {
      const pool = getAllWallpapersPool(cfg);
      if (preferredId && pool.some((w) => w.id === preferredId)) return preferredId;
      if (cfg?.randomOnTrigger && pool.length > 1) {
        return pool[Math.floor(Math.random() * pool.length)]?.id || "";
      }
      if (cfg?.activeWallpaperId && (pool.length === 0 || pool.some((w) => w.id === cfg.activeWallpaperId))) {
        return cfg.activeWallpaperId;
      }
      const defaultFav = pool.find((w) => w.id === "builtin_genshin_yelan");
      return defaultFav?.id || pool[0]?.id || "";
    }

    function revokeHostBgObjectUrl() {
      if (hostBgObjectUrl) {
        try { URL.revokeObjectURL(hostBgObjectUrl); } catch {}
        hostBgObjectUrl = "";
      }
    }

    function clearHostBackground() {
      hostBgMediaToken++;
      hostBgAppliedWpId = "";
      revokeHostBgObjectUrl();
      document.getElementById(HOST_BG_ROOT_ID)?.remove();
      const rootEl = document.documentElement;
      if (rootEl) {
        rootEl.removeAttribute("data-nb-host-bg");
        rootEl.style.removeProperty("--nb-host-bg-accent");
        rootEl.style.removeProperty("--nb-host-bg-strength");
        rootEl.style.removeProperty("--nb-host-bg-opacity");
        rootEl.style.removeProperty("--nb-host-bg-blur");
        rootEl.style.removeProperty("--nb-host-card-alpha");
        rootEl.style.removeProperty("--nb-host-card-alpha-hi");
        rootEl.style.removeProperty("--nb-host-card-alpha-lo");
        rootEl.style.removeProperty("--nb-host-sb-alpha");
        rootEl.style.removeProperty("--nb-host-card-alpha-light");
        rootEl.style.removeProperty("--nb-host-card-alpha-light-hi");
        rootEl.style.removeProperty("--nb-host-sb-alpha-light");
      }
    }

    function getGravityHubIframe() {
      try {
        return document.querySelector('[data-testid="sidecar-iframe-slot"][data-sidecar-id="gravity-hub/dashboard"] iframe');
      } catch {
        return null;
      }
    }

    function reloadGravityHubIframe() {
      try {
        const hubIfr = getGravityHubIframe();
        if (!hubIfr) return false;
        if (dashReloadAckTimer) {
          clearTimeout(dashReloadAckTimer);
          dashReloadAckTimer = null;
        }
        try {
          hubIfr.contentWindow?.postMessage({ type: "nb-dash-force-reload" }, "*");
        } catch {}
        const curSrc = hubIfr.src;
        dashReloadAckTimer = setTimeout(() => {
          dashReloadAckTimer = null;
          try {
            const latest = getGravityHubIframe();
            if (latest && curSrc) latest.src = curSrc;
          } catch {}
        }, 120);
        return true;
      } catch {
        return false;
      }
    }

    function syncHostSchemeToHubIframe() {
      try {
        const hubWin = getGravityHubIframe()?.contentWindow;
        if (!hubWin) return;
        hubWin.postMessage({ type: "nb-host-bg-scheme", scheme: resolveScheme() }, "*");
      } catch {}
    }

    function applyHostBackground(cfg, preferredWpId = "", explicitMeta = null) {
      const useCfg = normalizeCfgLocal(cfg || activeCfg);
      const rootEl = document.documentElement;
      if (!rootEl || !isSuiteActive() || !useCfg.enabled || !useCfg.hostBgEnabled) {
        clearHostBackground();
        return;
      }
      const wpId = preferredWpId || pickWallpaperId(useCfg);
      const wpMeta = resolveWallpaperMeta(useCfg, wpId, explicitMeta);
      const strength = Math.max(10, Math.min(85, Number(useCfg.hostBgStrength) || 35));
      const blur = Math.max(0, Math.min(24, Number(useCfg.hostBgBlur) || 0));
      const accentHex = wpMeta?.accent || "#8ab4f8";

      rootEl.setAttribute("data-nb-host-bg", "wallpaper");
      rootEl.style.setProperty("--nb-host-bg-accent", accentHex);
      rootEl.style.setProperty("--nb-host-bg-strength", `${strength}%`);
      rootEl.style.setProperty("--nb-host-bg-opacity", String(strength / 100));
      rootEl.style.setProperty("--nb-host-bg-blur", `${blur}px`);
      applyHostCardTransparencyVars(rootEl, useCfg.hostBgCardTransparency);
      syncHostSchemeToHubIframe();

      // wallpaper 模式：在 body 挂载底层固定壁纸容器（z-index: -1，绝不遮挡交互）
      const mountParent = document.body;
      if (!mountParent) return;
      let bgEl = document.getElementById(HOST_BG_ROOT_ID);
      if (!bgEl) {
        bgEl = document.createElement("div");
        bgEl.id = HOST_BG_ROOT_ID;
        bgEl.setAttribute("aria-hidden", "true");
        bgEl.innerHTML = `<img class="nb-host-bg-img" alt="" decoding="async" /><div class="nb-host-bg-scrim"></div>`;
        mountParent.insertBefore(bgEl, mountParent.firstChild);
      }
      if (!wpId || (wpId === hostBgAppliedWpId && bgEl.querySelector(".nb-host-bg-img.is-loaded"))) {
        return;
      }
      const imgEl = bgEl.querySelector(".nb-host-bg-img");
      if (!imgEl) return;
      const myToken = ++hostBgMediaToken;
      hostBgAppliedWpId = wpId;
      imgEl.classList.remove("is-loaded");
      bridgeFetch(`/api/suite-splash/media?id=${encodeURIComponent(wpId)}`, { method: "GET" })
        .then((res) => (res && res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob || myToken !== hostBgMediaToken || !imgEl.isConnected) return;
          revokeHostBgObjectUrl();
          const assign = (srcUrl, isObj) => {
            imgEl.onload = () => {
              if (myToken === hostBgMediaToken && imgEl.isConnected) {
                imgEl.classList.add("is-loaded");
              }
            };
            imgEl.onerror = () => {
              if (isObj && typeof FileReader !== "undefined") {
                try {
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string" && myToken === hostBgMediaToken && imgEl.isConnected) {
                      revokeHostBgObjectUrl();
                      imgEl.onerror = null;
                      imgEl.src = reader.result;
                    }
                  };
                  reader.readAsDataURL(blob);
                } catch {}
              }
            };
            imgEl.src = srcUrl;
            if (imgEl.complete && imgEl.naturalWidth > 0 && myToken === hostBgMediaToken) {
              imgEl.classList.add("is-loaded");
            }
          };
          try {
            const objUrl = URL.createObjectURL(blob);
            hostBgObjectUrl = objUrl;
            assign(objUrl, true);
          } catch {
            if (typeof FileReader !== "undefined") {
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") assign(reader.result, false);
              };
              reader.readAsDataURL(blob);
            }
          }
        })
        .catch(() => {});
    }

    // 0ms 即刻全彩流光聚焦转场：图片就绪立即激活柔焦绽放 + 斜向光幕扫过 + 连续镜头慢推，无黑白定格等待
    function loadWallpaperIntoRoot(root, wallpaperId, meta, styleMode, instant) {
      if (!root || !wallpaperId) return;
      const myToken = ++activeMediaToken;
      const mainImg = root.querySelector(".nb-splash-bg-img");
      const ambientImg = root.querySelector(".nb-splash-bg-ambient");
      if (!mainImg) return;

      const triggerBloom = () => {
        if (myToken !== activeMediaToken || !root.isConnected) return;
        root.setAttribute("data-has-wallpaper", "1");
        const applyShow = () => {
          if (myToken !== activeMediaToken || !root.isConnected) return;
          if (styleMode === "starlight" && !instant) {
            root.classList.add("is-blooming");
          }
          mainImg.classList.add("is-loaded");
          if (ambientImg) ambientImg.classList.add("is-loaded");
        };
        if (typeof requestAnimationFrame === "function" && !instant) {
          requestAnimationFrame(applyShow);
        } else {
          applyShow();
        }
      };

      const applyUrl = (url, isObjUrl, blobForFallback) => {
        if (myToken !== activeMediaToken || !root.isConnected) {
          if (isObjUrl) {
            try { URL.revokeObjectURL(url); } catch {}
          }
          return;
        }
        const onLoad = () => {
          if (myToken !== activeMediaToken) return;
          triggerBloom();
        };
        const onError = () => {
          if (isObjUrl && blobForFallback && typeof FileReader !== "undefined") {
            try {
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string" && myToken === activeMediaToken && root.isConnected) {
                  revokeCurrentObjectUrl();
                  mainImg.onerror = null;
                  mainImg.src = reader.result;
                  if (ambientImg) ambientImg.src = reader.result;
                }
              };
              reader.readAsDataURL(blobForFallback);
            } catch {}
          }
        };
        mainImg.onload = onLoad;
        mainImg.onerror = onError;
        if (ambientImg) ambientImg.src = url;
        mainImg.src = url;
      };

      bridgeFetch(`/api/suite-splash/media?id=${encodeURIComponent(wallpaperId)}`, { method: "GET" })
        .then((res) => (res && res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob || myToken !== activeMediaToken || !root.isConnected) return;
          revokeCurrentObjectUrl();
          try {
            const objUrl = URL.createObjectURL(blob);
            currentObjectUrl = objUrl;
            applyUrl(objUrl, true, blob);
          } catch {
            if (typeof FileReader !== "undefined") {
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") applyUrl(reader.result, false, null);
              };
              reader.readAsDataURL(blob);
            }
          }
        })
        .catch(() => {});
    }

    function renderSplashOverlay({
      kind = "startup",
      phase = "complete",
      fromEmail = "",
      toEmail = "",
      wallpaperId = "",
      wallpaperMeta = null,
      cfg = activeCfg,
      instant = false,
      preview = false,
      eventId = ""
    } = {}) {
      if (!isSuiteActive() && !preview) return false;
      const mountParent = document.body || document.documentElement;
      if (!mountParent) return false;

      clearTimers();
      removeEscHandler();

      const useCfg = normalizeCfgLocal(cfg || activeCfg);
      const styleMode = useCfg.style === "classic" ? "classic" : "starlight";
      const isSwitch = kind === "account-switch" || kind === "switch";
      const isSwitching = isSwitch && phase === "switching";
      const scheme = resolveScheme();
      const dim = Math.max(0, Math.min(85, useCfg.overlayDim)) / 100;
      const blur = Math.max(0, Math.min(24, useCfg.overlayBlur));
      const baseHold = Math.max(1500, Math.min(10000, Number(useCfg.durationMs) || 5000));
      const finalHoldMs = isSwitch && instant ? Math.max(2200, Math.min(baseHold, 3500)) : baseHold;
      const resolvedWpId = wallpaperId || pickWallpaperId(useCfg);
      const wpMeta = resolveWallpaperMeta(useCfg, resolvedWpId, wallpaperMeta);
      const accentColor = wpMeta?.accent || "#f48fb1";
      const enTagRaw = wpMeta?.enTag || (wpMeta?.name ? String(wpMeta.name).replace(/\.[^.]+$/, "").toUpperCase().slice(0, 28) : "G R A V I T Y");
      const baseGreeting = wpMeta?.greeting || "欢迎回来";
      const hasAnyWp = getAllWallpapersPool(useCfg).length > 0;

      const titleText = styleMode === "starlight"
        ? "Antigravity"
        : (isSwitch ? (isSwitching ? "正在切换工作区账号" : "账号已就绪") : "Antigravity");
      const subtitleText = isSwitch
        ? (isSwitching ? "正在刷新授权凭据并衔接上下文..." : `${baseGreeting}，工作区已就绪`)
        : (!hasAnyWp ? "可在引力中枢 → 视觉与流光舱选择或导入壁纸" : (preview ? `${baseGreeting} · 点击任意处关闭预览` : baseGreeting));

      let accountHtml = "";
      if (isSwitch && (fromEmail || toEmail)) {
        const fTxt = maskEmailText(fromEmail);
        const tTxt = maskEmailText(toEmail);
        if (fTxt && tTxt && fTxt !== tTxt) {
          accountHtml = `<div class="nb-splash-account-pill"><span class="nb-splash-acct-from">${escapeHtml(fTxt)}</span><span class="nb-splash-acct-arrow">→</span><span class="nb-splash-acct-to">${escapeHtml(tTxt)}</span></div>`;
        } else if (tTxt || fTxt) {
          accountHtml = `<div class="nb-splash-account-pill"><span class="nb-splash-acct-to">${escapeHtml(tTxt || fTxt)}</span></div>`;
        }
      }

      let root = document.getElementById(SPLASH_ROOT_ID);
      const reusingExisting = Boolean(root);
      if (!root) {
        root = document.createElement("div");
        root.id = SPLASH_ROOT_ID;
        mountParent.appendChild(root);
      }

      root.className = instant ? "is-instant" : "";
      root.setAttribute("data-style", styleMode);
      root.setAttribute("data-kind", isSwitch ? "switch" : "startup");
      root.setAttribute("data-phase", isSwitching ? "switching" : "complete");
      root.setAttribute("data-fit", useCfg.fitMode);
      root.setAttribute("data-scheme", scheme);
      root.setAttribute("role", "status");
      root.setAttribute("aria-live", "polite");
      root.style.setProperty("--nb-splash-dim", String(dim));
      root.style.setProperty("--nb-splash-blur", `${blur}px`);
      root.style.setProperty("--nb-splash-accent", accentColor);
      root.style.setProperty("--nb-splash-duration", `${finalHoldMs}ms`);

      const starSvg = `
        <svg class="nb-splash-star" viewBox="0 0 48 48" width="${styleMode === "starlight" ? 26 : 40}" height="${styleMode === "starlight" ? 26 : 40}" fill="none">
          <defs>
            <linearGradient id="nbSplashStarGrad" x1="6" y1="6" x2="42" y2="42" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#ffffff"/>
              <stop offset="45%" stop-color="${escapeHtml(accentColor)}"/>
              <stop offset="100%" stop-color="#8ab4f8"/>
            </linearGradient>
          </defs>
          <path d="M24 4c1.8 11.4 8.6 18.2 20 20-11.4 1.8-18.2 8.6-20 20-1.8-11.4-8.6-18.2-20-20 11.4-1.8 18.2-8.6 20-20Z" fill="url(#nbSplashStarGrad)"/>
          <circle cx="24" cy="24" r="3.2" fill="#ffffff" fill-opacity="0.92"/>
        </svg>
      `;

      if (!reusingExisting || root.dataset.wpId !== resolvedWpId || root.dataset.styleMode !== styleMode) {
        root.dataset.wpId = resolvedWpId || "";
        root.dataset.styleMode = styleMode;
        root.removeAttribute("data-has-wallpaper");
        root.classList.remove("is-blooming");
        if (styleMode === "starlight") {
          root.innerHTML = `
            <div class="nb-splash-bg-wrap" aria-hidden="true">
              <img class="nb-splash-bg-ambient" alt="" decoding="async" />
              <img class="nb-splash-bg-img" alt="" decoding="async" />
            </div>
            <div class="nb-splash-scrim" aria-hidden="true"></div>
            <div class="nb-splash-light-veil" aria-hidden="true"></div>
            <div class="nb-splash-starlight" aria-hidden="true">
              <span class="nb-splash-streak nb-splash-streak-a"></span>
              <span class="nb-splash-streak nb-splash-streak-b"></span>
              <span class="nb-splash-glint nb-splash-glint-1"></span>
              <span class="nb-splash-glint nb-splash-glint-2"></span>
              <span class="nb-splash-glint nb-splash-glint-3"></span>
            </div>
            <div class="nb-splash-corner-logo" aria-hidden="true">
              <span class="nb-splash-orbit nb-splash-orbit-outer"></span>
              ${starSvg}
            </div>
            <div class="nb-splash-hero-left">
              <div class="nb-splash-title">${escapeHtml(titleText)}</div>
              <div class="nb-splash-subtitle">${escapeHtml(subtitleText)}</div>
              <div class="nb-splash-account-slot">${accountHtml}</div>
              <div class="nb-splash-progress" aria-hidden="true"><span class="nb-splash-progress-fill"></span></div>
            </div>
            <div class="nb-splash-footer-tag" aria-hidden="true">
              <span class="nb-splash-tag-text">${escapeHtml(enTagRaw)}</span>
              <span class="nb-splash-starline"></span>
            </div>
            <div class="nb-splash-skip-hint">点击任意处或按 Esc 跳过</div>
          `;
        } else {
          root.innerHTML = `
            <div class="nb-splash-bg-wrap" aria-hidden="true">
              <img class="nb-splash-bg-ambient" alt="" decoding="async" />
              <img class="nb-splash-bg-img" alt="" decoding="async" />
            </div>
            <div class="nb-splash-scrim" aria-hidden="true"></div>
            <div class="nb-splash-aura" aria-hidden="true"></div>
            <div class="nb-splash-stage">
              <div class="nb-splash-emblem" aria-hidden="true">
                <span class="nb-splash-orbit nb-splash-orbit-outer"></span>
                <span class="nb-splash-orbit nb-splash-orbit-inner"></span>
                <span class="nb-splash-pulse-ring"></span>
                <span class="nb-splash-emblem-core">${starSvg}</span>
              </div>
              <div class="nb-splash-title">${escapeHtml(titleText)}</div>
              <div class="nb-splash-account-slot">${accountHtml}</div>
              <div class="nb-splash-subtitle">${escapeHtml(subtitleText)}</div>
              <div class="nb-splash-progress" aria-hidden="true"><span class="nb-splash-progress-fill"></span></div>
            </div>
            <div class="nb-splash-skip-hint">点击任意处或按 Esc 跳过</div>
          `;
        }
        if (resolvedWpId) loadWallpaperIntoRoot(root, resolvedWpId, wpMeta, styleMode, instant);
      } else {
        const titleEl = root.querySelector(".nb-splash-title");
        const slotEl = root.querySelector(".nb-splash-account-slot");
        const subEl = root.querySelector(".nb-splash-subtitle");
        const tagEl = root.querySelector(".nb-splash-tag-text");
        if (titleEl) titleEl.textContent = titleText;
        if (slotEl) slotEl.innerHTML = accountHtml;
        if (subEl) subEl.textContent = subtitleText;
        if (tagEl) tagEl.textContent = enTagRaw;
      }

      if (resolvedWpId && !preview) {
        applyHostBackground(useCfg, resolvedWpId, wpMeta);
      }

      root.onclick = () => {
        clearPendingSession();
        if (eventId) markEventAcked(eventId);
        dismissGravitySplash(false);
      };

      currentEscHandler = (e) => {
        if (e.key === "Escape") {
          clearPendingSession();
          if (eventId) markEventAcked(eventId);
          dismissGravitySplash(false);
        }
      };
      window.addEventListener("keydown", currentEscHandler, true);

      if (isSwitching) {
        currentFallbackTimer = setTimeout(() => {
          currentFallbackTimer = null;
          clearPendingSession();
          dismissGravitySplash(false);
        }, 16000);
      } else {
        currentCompleteTimer = setTimeout(() => {
          currentCompleteTimer = null;
          dismissGravitySplash(false);
        }, finalHoldMs);
      }
      return true;
    }

    function handleSplashTriggerPayload(payload) {
      if (!payload || typeof payload !== "object") return false;
      if (payload.maskAccounts !== undefined) maskAccountsFlag = Boolean(payload.maskAccounts);
      if (Array.isArray(payload.builtins)) builtinWallpapers = payload.builtins;
      if (payload.config) {
        activeCfg = normalizeCfgLocal(payload.config);
        if (!payload.event?.preview) persistCachedCfg(activeCfg);
      }
      const ev = payload.event;
      if (!ev || typeof ev !== "object") return false;
      const isPreview = Boolean(ev.preview);
      if (!isPreview && !activeCfg.enabled) return false;
      if (!isPreview && ev.kind === "account-switch" && !activeCfg.onAccountSwitch) return false;

      if (ev.phase === "switching" && ev.reloadWindow) {
        try {
          sessionStorage.setItem(SPLASH_PENDING_SS_KEY, JSON.stringify({
            id: ev.id || "",
            kind: "account-switch",
            fromEmail: ev.fromEmail || "",
            toEmail: ev.toEmail || "",
            wallpaperId: ev.wallpaperId || "",
            wallpaperMeta: ev.wallpaperMeta || payload.wallpaperMeta || null,
            expiresAt: Number(ev.expiresAt) || Date.now() + 25000
          }));
        } catch {}
      } else {
        clearPendingSession();
        if (!isPreview && ev.id) markEventAcked(ev.id);
      }

      return renderSplashOverlay({
        kind: ev.kind || "startup",
        phase: ev.phase || "complete",
        fromEmail: ev.fromEmail || "",
        toEmail: ev.toEmail || "",
        wallpaperId: ev.wallpaperId || "",
        wallpaperMeta: ev.wallpaperMeta || payload.wallpaperMeta || null,
        cfg: activeCfg,
        instant: false,
        preview: isPreview,
        eventId: ev.id || ""
      });
    }

    function syncSplashConfigFromHost(payload) {
      if (!payload || typeof payload !== "object") return;
      if (payload.maskAccounts !== undefined) maskAccountsFlag = Boolean(payload.maskAccounts);
      if (Array.isArray(payload.builtins)) builtinWallpapers = payload.builtins;
      if (payload.activeWallpaper && typeof payload.activeWallpaper === "object") {
        cachedActiveMeta = payload.activeWallpaper;
      }
      if (payload.config) {
        activeCfg = normalizeCfgLocal(payload.config);
        persistCachedCfg(activeCfg, payload.builtins || null, payload.activeWallpaper || null);
      }
      applyHostBackground(activeCfg, activeCfg.activeWallpaperId, cachedActiveMeta);
    }

    function maybeRunBootSplash(sourcePayload) {
      const now = Date.now();
      let pendingFromSession = null;
      try {
        const rawPending = sessionStorage.getItem(SPLASH_PENDING_SS_KEY);
        if (rawPending) {
          const parsed = JSON.parse(rawPending);
          if (parsed && Number(parsed.expiresAt || 0) > now) pendingFromSession = parsed;
          else clearPendingSession();
        }
      } catch {
        clearPendingSession();
      }

      const pendingFromPayload =
        sourcePayload?.pendingEvent && Number(sourcePayload.pendingEvent.expiresAt || 0) > now
          ? sourcePayload.pendingEvent
          : null;
      const activePending = pendingFromSession || pendingFromPayload;

      if (activePending && activeCfg.enabled && activeCfg.onAccountSwitch && !isEventAcked(activePending.id)) {
        try { sessionStorage.setItem(SPLASH_BOOT_SS_KEY, "1"); } catch {}
        clearPendingSession();
        markEventAcked(activePending.id);
        renderSplashOverlay({
          kind: "account-switch",
          phase: "complete",
          fromEmail: activePending.fromEmail || "",
          toEmail: activePending.toEmail || "",
          wallpaperId: activePending.wallpaperId || "",
          wallpaperMeta: activePending.wallpaperMeta || sourcePayload?.activeWallpaper || cachedActiveMeta || null,
          cfg: activeCfg,
          instant: true,
          eventId: activePending.id || ""
        });
        return true;
      }

      let alreadyBooted = false;
      try { alreadyBooted = sessionStorage.getItem(SPLASH_BOOT_SS_KEY) === "1"; } catch {}
      if (!alreadyBooted && activeCfg.enabled && activeCfg.onStartup && isSuiteActive()) {
        try { sessionStorage.setItem(SPLASH_BOOT_SS_KEY, "1"); } catch {}
        renderSplashOverlay({
          kind: "startup",
          phase: "complete",
          wallpaperMeta: sourcePayload?.activeWallpaper || cachedActiveMeta || null,
          cfg: activeCfg,
          instant: false
        });
        return true;
      }
      return false;
    }

    // 包装切号错误回调：若切号校验失败或超时，立即撤销切号遮罩防止卡死
    const prevErrHandler = window.__ag_account_switch_error;
    window.__ag_account_switch_error = function wrappedSplashSwitchError(msg) {
      clearPendingSession();
      dismissGravitySplash(false);
      if (typeof prevErrHandler === "function") {
        return prevErrHandler.apply(this, arguments);
      }
      return undefined;
    };

    window.__ag_splash_sync_config = syncSplashConfigFromHost;
    window.__ag_splash_trigger = handleSplashTriggerPayload;
    window.__ag_splash_dismiss = (immediate) => {
      clearPendingSession();
      dismissGravitySplash(Boolean(immediate));
    };
    if (typeof window.__ag_host_bg_msg_handler === "function") {
      try { window.removeEventListener("message", window.__ag_host_bg_msg_handler); } catch {}
    }
    const hostBgMsgHandler = (e) => {
      const data = e?.data;
      if (!data || typeof data !== "object") return;
      const hubWin = getGravityHubIframe()?.contentWindow;
      if (!hubWin || e.source !== hubWin) return;
      if (data.type === "nb-dash-reload-ack") {
        if (dashReloadAckTimer) {
          clearTimeout(dashReloadAckTimer);
          dashReloadAckTimer = null;
        }
        return;
      }
      if (data.type === "nb-host-bg-hello") {
        if (data.cardTransparency !== undefined && data.cardTransparency !== null && data.cardTransparency !== "" && Number.isFinite(Number(data.cardTransparency))) {
          const ct = applyHostCardTransparencyVars(document.documentElement, data.cardTransparency);
          activeCfg.hostBgCardTransparency = ct;
          writeHostCardTransFallback(ct);
        }
        syncHostSchemeToHubIframe();
        return;
      }
      if (data.type === "nb-host-bg-live") {
        if (!activeCfg.enabled || !activeCfg.hostBgEnabled || !isSuiteActive()) return;
        const rootEl = document.documentElement;
        if (!rootEl) return;
        if (data.strength !== undefined) {
          const s = Number(data.strength);
          if (Number.isFinite(s)) {
            const clampedS = Math.max(10, Math.min(85, Math.round(s)));
            rootEl.style.setProperty("--nb-host-bg-strength", `${clampedS}%`);
            rootEl.style.setProperty("--nb-host-bg-opacity", String(clampedS / 100));
          }
        }
        if (data.blur !== undefined) {
          const b = Number(data.blur);
          if (Number.isFinite(b)) {
            const clampedB = Math.max(0, Math.min(24, Math.round(b)));
            rootEl.style.setProperty("--nb-host-bg-blur", `${clampedB}px`);
          }
        }
        if (data.cardTransparency !== undefined && data.cardTransparency !== null && data.cardTransparency !== "" && Number.isFinite(Number(data.cardTransparency))) {
          const ct = applyHostCardTransparencyVars(rootEl, data.cardTransparency);
          activeCfg.hostBgCardTransparency = ct;
          writeHostCardTransFallback(ct);
        }
      }
    };
    window.__ag_host_bg_msg_handler = hostBgMsgHandler;
    window.addEventListener("message", hostBgMsgHandler);
    window.__ag_reload_hub_iframe_fn = reloadGravityHubIframe;

    const hadPriorSuiteInject = Boolean(window.__ag_splash_cleanup);
    if (hadPriorSuiteInject && window.__ag_dash_asset_rev !== NB_DASH_ASSET_REV) {
      window.__ag_dash_asset_rev = NB_DASH_ASSET_REV;
      reloadGravityHubIframe();
    } else {
      window.__ag_dash_asset_rev = NB_DASH_ASSET_REV;
    }

    window.__ag_splash_cleanup = () => {
      if (dashReloadAckTimer) {
        clearTimeout(dashReloadAckTimer);
        dashReloadAckTimer = null;
      }
      if (typeof window.__ag_host_bg_msg_handler === "function") {
        try { window.removeEventListener("message", window.__ag_host_bg_msg_handler); } catch {}
        window.__ag_host_bg_msg_handler = null;
      }
      clearPendingSession();
      dismissGravitySplash(true);
      clearHostBackground();
    };

    // 初始化：读取 bootstrap 快照（无则回退本地缓存），判断是否为切号跨重载或冷启动
    const bootData = ctxObj && ctxObj.splashBootstrap;
    if (bootData && typeof bootData === "object") {
      syncSplashConfigFromHost(bootData);
    } else {
      activeCfg = loadCachedCfg();
      applyHostBackground(activeCfg, activeCfg.activeWallpaperId, cachedActiveMeta);
    }

    maybeRunBootSplash(bootData || null);

    // 异步向桥接层拉取最新配置，避免 bootstrap 缓存过期或缺失时漏播冷启动动画
    if (!bootData) {
      bridgeFetch("/api/suite-splash", { method: "GET" })
        .then((r) => (r && r.ok ? r.json() : null))
        .then((res) => {
          if (res && res.ok && res.config) {
            syncSplashConfigFromHost(res);
            maybeRunBootSplash(res);
          }
        })
        .catch(() => {});
    }
  })();
})(typeof ctx !== "undefined" ? ctx : (typeof boot !== "undefined" ? boot : null));

