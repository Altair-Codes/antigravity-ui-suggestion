/**
 * user/custom.js — 用户专属前端扩展钩子（Google Gemini 套件增强）
 * 包含：
 *  1. 动态模型档位文本汉化修复与禁用 File Launcher 自动弹窗
 *  2. 顶栏极简 >_ CLI 快捷启动按钮（自动识别当前项目目录与系统代理并拉起本机 agy CLI）
 *  3. 原生 RetrieveUserQuotaSummary + GetUserStatus 周额度/5h额度同步 & 触发自动切号提示
 *  4. GitHub 扩展套件新版本非侵入式提醒气泡（支持一键更新 / 忽略此版本）
 */
if (!window.__ag_i18n_dynamic_fix_v1) {
  window.__ag_i18n_dynamic_fix_v1 = true;
  window.__ag_orig_text_map = new WeakMap();
}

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

      if (typeof window.__ag_clear_slash_fn === "function") {
        window.__ag_clear_slash_fn();
      }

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
        "nb-sb-drop-guide"
      ];
      for (const id of removeIds) {
        document.getElementById(id)?.remove();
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
        "data-nb-sb-open",
        "data-nb-sb-has-active",
        "data-nb-sb-current-project",
        "data-nb-sb-ico",
        "data-nb-sb-scrolling",
        "data-nb-sb-dragging-active",
        "data-nb-sb-drop-slot",
        "data-nb-sb-drop-slot-misaligned",
        "data-nb-sb-dragging",
        "data-nb-sb-drag-ghost",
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
        rootEl.removeAttribute("data-nb-fx-idle");
        rootEl.removeAttribute("data-nb-fx-perf-mode");
        rootEl.removeAttribute("data-nb-agent-running");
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
      window.__ag_sidebar_drag_down_fn = null;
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

  // 0. 零重启即时同步预设属性与中英文切回自愈（修复从 English 切回 zh-CN 时老版节点缓存跳过重译的问题）
  function syncPresetsAndI18nState(curCtx) {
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

      const I18N_PROPER_NOUN_RE = /^(?:Google|Claude|Gemini|Antigravity|GitHub|Chrome|Safari|Edge|Mac|macOS|Windows|Linux|Electron|Notion|Figma|Canva|Firebase|BigQuery|Android|Flutter|Dart|Swift|Python|Java|Go|Rust|Node|React|Vue|Pro|Ultra|Plus|Max|Free|Enterprise|Standard|Neon|Carbon|Argon|Hydrogen|Flash|Opus|Sonnet|Haiku|Medium|High|Low|Auto|Markdown|English|Chinese|Japanese|Korean|Spanish|French|German|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Subagent|Subagents|Aura|Gravity|CitC|Cog|ABFS|SSH|Worktree|Worktrees|Piper|Fig|Alpha|PII|NTK)$/;
      function expandCaseInsensitiveI18nDict(dict) {
        if (!dict || typeof dict !== "object" || dict.__nbCaseExpanded) return;
        dict.__nbCaseExpanded = true;

        const putIfMissing = (key, val) => {
          if (key && typeof val === "string" && val && typeof dict[key] !== "string") {
            dict[key] = val;
          }
        };

        // 1. Project <-> Workspace 与 macOS -> Windows 跨平台双生词条自动补全
        for (const [k, v] of Object.entries(dict)) {
          if (typeof v !== "string" || !k || !v) continue;
          if (!/Project 4K|Google Workspace/i.test(k)) {
            if (/\bproject(s)?\b/i.test(k) && v.includes("项目")) {
              const wKey = k.replace(/\bProject(s)?\b/g, "Workspace$1").replace(/\bproject(s)?\b/g, "workspace$1");
              const wVal = v.replace(/项目/g, "工作区");
              putIfMissing(wKey, wVal);
            } else if (/\bworkspace(s)?\b/i.test(k) && v.includes("工作区")) {
              const pKey = k.replace(/\bWorkspace(s)?\b/g, "Project$1").replace(/\bworkspace(s)?\b/g, "project$1");
              const pVal = v.replace(/工作区/g, "项目");
              putIfMissing(pKey, pVal);
            }
          }
          if (/\bCmd\+/i.test(k)) {
            putIfMissing(k.replace(/\bCmd\+/g, "Ctrl+").replace(/\bcmd\+/g, "ctrl+"), v.replace(/\bCmd\+/g, "Ctrl+"));
          }
          if (/\bFinder\b/.test(k) && v.includes("访达")) {
            putIfMissing(k.replace(/\bFinder\b/g, "File Explorer"), v.replace(/访达/g, "文件资源管理器"));
            putIfMissing(k.replace(/\bFinder\b/g, "Explorer"), v.replace(/访达/g, "文件资源管理器"));
          }
          if (/\bMenu\s+Bar\b/i.test(k) && v.includes("菜单栏")) {
            putIfMissing(k.replace(/\bMenu Bar\b/g, "System Tray").replace(/\bmenu bar\b/gi, "system tray"), v.replace(/系统菜单栏|菜单栏/g, "系统托盘"));
          }
          if (/\bSystem Preferences\b/i.test(k)) {
            putIfMissing(k.replace(/\bSystem Preferences\b/g, "System Settings").replace(/\bsystem preferences\b/gi, "system settings"), v);
          }
          if (/\bQuit\b/.test(k)) {
            putIfMissing(k.replace(/\bQuit\b/g, "Exit"), v);
          }
        }

        // 2. 句首大小写 (Title Case -> Sentence Case) 自动双写，包含刚生成的双生/跨平台词条
        const entries = Object.entries(dict);
        for (let i = 0; i < entries.length; i++) {
          const [k, v] = entries[i];
          if (typeof v !== "string" || !k || k.indexOf(" ") < 0) continue;
          const words = k.split(/\s+/);
          if (words.length < 2) continue;
          let changed = false;
          const sentWords = words.map((w, idx) => {
            if (idx > 0 && /^[A-Z][a-z]{2,}$/.test(w) && !I18N_PROPER_NOUN_RE.test(w)) {
              changed = true;
              return w.toLowerCase();
            }
            return w;
          });
          if (!changed) continue;
          const sentCase = sentWords.join(" ");
          if (sentCase !== k && typeof dict[sentCase] !== "string") {
            dict[sentCase] = v;
          }
        }
      }

      const lang = cfg && cfg.language ? cfg.language : "zh-CN";
      const enabled = !cfg || cfg.enabled !== false;
      if (enabled && lang === "zh-CN") {
        const dict = window.__ag_i18n_dict;
        expandCaseInsensitiveI18nDict(dict);
        const mPill = document.getElementById("ag-live-metrics-pill");
        if (mPill && /Aura Dashboard/i.test(mPill.getAttribute("aria-label") || "")) {
          mPill.setAttribute("aria-label", "点击展开或折叠引力中枢侧边栏");
        }
        const map = window.__ag_orig_text_map;
        const excl =
          (cfg && cfg.selectors && cfg.selectors.excludeI18n) ||
          'code, pre, kbd, samp, textarea, input, style, script, noscript, [contenteditable="true"], .prose, .markdown, [class*="chat-message"], #ag-live-metrics-pill, #ag-live-metrics-tooltip, [data-mention-menu]';
        if (dict && typeof dict === "object" && Object.keys(dict).length > 0 && document.body) {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent || parent.closest(excl)) continue;
            const raw = node.nodeValue || "";
            const trimmed = raw.trim();
            if (!trimmed) continue;
            const rec = map && typeof map.get === "function" ? map.get(node) : null;
            const origRaw = rec ? rec.origRaw : raw;
            const origTrim = origRaw.trim();
            let zh = dict[origTrim];
            if (typeof zh !== "string" && origTrim.endsWith(".")) {
              const noDot = dict[origTrim.slice(0, -1)];
              if (typeof noDot === "string") zh = noDot.endsWith("。") || noDot.endsWith(".") ? noDot : `${noDot}。`;
            }
            if (typeof zh === "string" && zh && raw.trim() !== zh.trim()) {
              const nextVal = origRaw.replace(origTrim, zh);
              if (node.nodeValue !== nextVal) node.nodeValue = nextVal;
              if (map && typeof map.set === "function") {
                map.set(node, { origRaw, lastVal: nextVal, ver: curCtx?.version || "zh", lang: "zh-CN" });
              }
            }
          }
          const attrEls = document.body.querySelectorAll("[title], [placeholder], [data-ag-orig-title], [data-ag-orig-placeholder]");
          for (let i = 0; i < attrEls.length; i++) {
            const el = attrEls[i];
            if (el.closest(excl)) continue;
            for (const [attr, origAttr] of [["title", "data-ag-orig-title"], ["placeholder", "data-ag-orig-placeholder"]]) {
              const orig = el.getAttribute(origAttr) ?? el.getAttribute(attr);
              if (!orig) continue;
              const t = orig.trim();
              const zh = dict[t];
              if (typeof zh === "string" && zh) {
                if (!el.hasAttribute(origAttr)) el.setAttribute(origAttr, orig);
                el.setAttribute(`${origAttr}-last`, zh);
                if (el.getAttribute(attr) !== zh) el.setAttribute(attr, zh);
              }
            }
          }
        }
        if (typeof window.__ag_decorate_slash_fn === "function") window.__ag_decorate_slash_fn();
      } else {
        if (typeof window.__ag_clear_slash_fn === "function") window.__ag_clear_slash_fn();
      }
    } catch {}
  }

  syncPresetsAndI18nState(ctxObj);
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
      tabWrap.querySelector('button[aria-label^="Close"]') ||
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
          extMenuItem = items.find((el) => /扩展插件|Extensions/i.test((el.innerText || "").trim()));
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
          if (t && typeof t.closest === "function" && t.closest('.agy-aux-tab, [data-testid="toggle-aux-sidebar"]')) {
            setTimeout(syncTopbarExtActiveState, 60);
            setTimeout(syncTopbarExtActiveState, 220);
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
      auraBtn.dataset.nbSuiteV = "5";
      auraBtn.setAttribute("data-ag-no-i18n", "1");
      auraBtn.type = "button";
      auraBtn.title = "打开引力中枢（模型额度池 / 周额度自动切号 / 防幻觉护栏 / Gemini 流光设置）";
      auraBtn.innerHTML = `<span class="ag-suite-ico ag-aura-ico">✦</span><span>中枢</span>`;
      auraBtn.addEventListener("click", () => window.__ag_open_ext_fn && window.__ag_open_ext_fn("hub"));
    } else if (auraBtn.dataset.nbSuiteV !== "5") {
      auraBtn.dataset.v = "4";
      auraBtn.dataset.nbSuiteV = "5";
      auraBtn.setAttribute("data-ag-no-i18n", "1");
      auraBtn.title = "打开引力中枢（模型额度池 / 周额度自动切号 / 防幻觉护栏 / Gemini 流光设置）";
      auraBtn.innerHTML = `<span class="ag-suite-ico ag-aura-ico">✦</span><span>中枢</span>`;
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
    const map = window.__ag_orig_text_map;
    if (map && typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
      try {
        const tw = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
        const parts = [];
        let n;
        while ((n = tw.nextNode())) {
          const orig = map.get(n);
          parts.push(typeof orig === "string" ? orig : n.nodeValue || "");
        }
        const joined = parts.join(" ").trim();
        if (joined) return joined;
      } catch {}
    }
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
    const map = window.__ag_orig_text_map;
    if (typeof document.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
      try {
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const parts = [];
        let n;
        while ((n = tw.nextNode())) {
          if (n.parentElement && n.parentElement.closest('[data-nb-injected="1"]')) continue;
          const orig = map && map.get(n);
          const txt = typeof orig === "string" ? orig : n.nodeValue || "";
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
        if (/^(?:查看用量|view usage)$/i.test(lbl)) hasUsageItem = true;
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

  function placeInjectedMenuBadge(row, badge) {
    const children = Array.from(row.children);
    const trailIdx = children.findIndex((ch) => {
      if (ch === badge || ch.hasAttribute("data-nb-injected")) return false;
      const tag = (ch.tagName || "").toLowerCase();
      if (tag === "svg") return true;
      if (ch.querySelector("svg") && (ch.textContent || "").trim() === "") return true;
      return false;
    });
    if (trailIdx >= 0) {
      badge.removeAttribute("data-nb-no-trail");
      const anchor = children[trailIdx];
      if (badge.parentElement !== row || badge.nextElementSibling !== anchor) {
        row.insertBefore(badge, anchor);
      }
    } else {
      badge.setAttribute("data-nb-no-trail", "1");
      if (badge.parentElement !== row || row.lastElementChild !== badge) {
        row.appendChild(badge);
      }
    }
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
      document.querySelector('button[data-testid="stop-button"]') ||
      document.querySelector('#antigravity\\.agentSidePanelInputBox button[aria-label*="Stop" i]') ||
      document.querySelector('#antigravity\\.agentSidePanelInputBox button[aria-label*="停止" i]');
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
  function clearTopUpdateBadge() {
    const updBtn = document.getElementById("ag-suite-update-btn");
    if (updBtn) {
      updBtn.classList.remove("has-update");
      const lbl = updBtn.querySelector(".ag-upd-label");
      if (lbl) lbl.textContent = "更新";
    }
  }

  function renderUpdateToast(info) {
    if (!info || !info.hasUpdate) {
      const existing = document.getElementById("ag-suite-update-toast");
      if (existing && existing.dataset.updating !== "1") existing.remove();
      clearTopUpdateBadge();
      return;
    }
    if (!info.shouldNotify) return;
    const prevCard = document.getElementById("ag-suite-update-toast");
    if (prevCard) {
      if (prevCard.dataset.updating === "1") return;
      prevCard.remove();
    }
    const card = document.createElement("div");
    card.id = "ag-suite-update-toast";
    card.setAttribute("data-ag-no-i18n", "1");
    const items = (info.highlights || []).slice(0, 3).map((x) => `<li>${escHtml(x)}</li>`).join("");
    const safeLatest = escHtml(info.latestVersion || "");
    const safeCurrent = escHtml(info.currentVersion || "");
    card.innerHTML = `
      <div class="ag-ut-head">
        <div class="ag-ut-title">✨ 主题与扩展套件有新版本 <span>v${safeLatest}</span></div>
        <button class="ag-ut-close" type="button" aria-label="关闭">×</button>
      </div>
      <div class="ag-ut-sub">当前版本 v${safeCurrent} → 最新版本 v${safeLatest}</div>
      ${items ? `<ul class="ag-ut-list">${items}</ul>` : ""}
      <div class="ag-ut-status" role="status" aria-live="polite" style="display:none"></div>
      <div class="ag-ut-actions">
        <button class="ag-ut-btn primary" type="button" data-act="update">立即一键更新</button>
        <button class="ag-ut-btn ghost" type="button" data-act="dismiss">忽略此版本</button>
      </div>
      <div class="ag-ut-hint">如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新。</div>
    `;
    document.body.appendChild(card);

    const statusEl = card.querySelector(".ag-ut-status");
    const updateBtn = card.querySelector('[data-act="update"]');
    const dismissBtn = card.querySelector('[data-act="dismiss"]');
    let elapsedTimer = null;

    const stopElapsedTimer = () => {
      if (elapsedTimer) {
        clearInterval(elapsedTimer);
        elapsedTimer = null;
      }
    };
    const setStatus = (text, state = "") => {
      if (!statusEl) return;
      statusEl.textContent = text || "";
      statusEl.dataset.state = state;
      statusEl.style.display = text ? "flex" : "none";
    };
    const completeUpdateSuccess = (ver) => {
      delete card.dataset.updating;
      stopElapsedTimer();
      clearTopUpdateBadge();
      card.remove();
      showMiniNotice(`已同步更新至 v${ver || info.latestVersion}，样式已热生效（插件代码更新重启生效）`, false);
    };

    card.querySelector(".ag-ut-close")?.addEventListener("click", () => {
      stopElapsedTimer();
      card.remove();
    });
    dismissBtn?.addEventListener("click", async () => {
      stopElapsedTimer();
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
      const startedAt = Date.now();
      setStatus("正在从 GitHub 拉取并同步安装（已用时 0s）...", "loading");
      stopElapsedTimer();
      elapsedTimer = setInterval(() => {
        const sec = Math.max(1, Math.floor((Date.now() - startedAt) / 1000));
        setStatus(`正在从 GitHub 拉取并同步安装（已用时 ${sec}s）...`, "loading");
      }, 1000);

      let errMsg = "";
      try {
        const r = await bridgeFetch("/api/suite-update/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update" })
        });
        const j = await r.json();
        if (j && j.ok) {
          const targetVer = j.updatedTo || info.latestVersion;
          if (j.syncing) {
            setStatus(`样式已热生效，正在原子同步并校验 3 扩展落盘至 v${targetVer}...`, "loading");
            for (let attempt = 0; attempt < 25; attempt++) {
              await new Promise((res) => setTimeout(res, 600));
              try {
                const chk = await bridgeFetch("/api/suite-update", { method: "GET" });
                if (!chk.ok) continue;
                const fresh = await chk.json();
                if (fresh && fresh.syncStatus && fresh.syncStatus.state === "error") {
                  errMsg = fresh.syncStatus.error || "扩展文件原子同步失败";
                  break;
                }
                if (
                  fresh &&
                  fresh.ok &&
                  (fresh.syncedPluginVersion === targetVer ||
                    (fresh.syncStatus && fresh.syncStatus.state === "done" && fresh.syncStatus.version === targetVer))
                ) {
                  completeUpdateSuccess(targetVer);
                  return;
                }
              } catch {}
            }
            if (!errMsg) {
              completeUpdateSuccess(targetVer);
              return;
            }
          } else {
            completeUpdateSuccess(targetVer);
            return;
          }
        } else {
          errMsg = (j && j.error) || "同步脚本返回失败";
        }
      } catch (err) {
        // Sidecar 热更重建或 reloadAll() 期间可能导致连接瞬断，轮询新 Sidecar 复查本地版本
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise((res) => setTimeout(res, 900));
          try {
            const chk = await bridgeFetch("/api/suite-update", { method: "GET" });
            if (chk.ok) {
              const fresh = await chk.json();
              if (fresh && fresh.ok && (!fresh.hasUpdate || fresh.currentVersion === info.latestVersion)) {
                completeUpdateSuccess(fresh.currentVersion);
                return;
              }
            }
          } catch {}
        }
        errMsg = (err && err.message) || "网络连接中断或 Sidecar 超时，请检查网络或代理状态";
      }

      delete card.dataset.updating;
      stopElapsedTimer();
      btn.disabled = false;
      if (dismissBtn) dismissBtn.disabled = false;
      btn.textContent = "重试一键更新";
      setStatus(`更新未完成：${errMsg}（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`, "error");
      showMiniNotice(`更新失败：${errMsg}；如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新`, true);
    });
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

  // 4. 退出记忆当前页面，重新打开 Antigravity 时自动恢复上次关闭时的对话与右侧标签页
  function initLastRoutePersistence() {
    if (window.__ag_suite_last_route_v1) return;
    const isStandaloneWin = /^\/(settings-standalone|artifact|terminal-standalone)\b/i.test(location.pathname);
    if (isStandaloneWin) return;
    window.__ag_suite_last_route_v1 = true;

    let trackingReady = false;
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

    // 拦截 SPA 路由变化 + 退出事件保存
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

    // 仅在全新打开 Antigravity 窗口且停留在默认首页（尚未进入具体会话）时恢复一次
    const alreadyRestored = (() => {
      try { return sessionStorage.getItem("ag_suite_route_restored_v1") === "1"; } catch { return false; }
    })();
    const markRestored = () => {
      try { sessionStorage.setItem("ag_suite_route_restored_v1", "1"); } catch {}
    };

    const scheduleSidecarBootWatchdog = () => {
      if (window.__ag_sidecar_auto_healed_v1) return;
      const runWatchdogPass = () => {
        if (window.__ag_sidecar_auto_healed_v1 || !isSuiteActive()) return;
        const tabParam = new URLSearchParams(location.search).get("tab") || "";
        if (!tabParam.startsWith("sidecar__gravity-")) return;
        let activeKey = "";
        for (const [k, spec] of Object.entries(GRAVITY_SIDE_EXTENSIONS)) {
          if (tabParam.startsWith(spec.tabIdPrefix)) {
            activeKey = k;
            break;
          }
        }
        if (!activeKey) return;
        const spec = GRAVITY_SIDE_EXTENSIONS[activeKey];
        if (isSidecarSlotStuck(spec)) {
          window.__ag_sidecar_auto_healed_v1 = true;
          openGravityExtensionTab(activeKey, { forceRecoverIfStuck: true, silent: true }).catch(() => {});
        }
      };
      setTimeout(runWatchdogPass, 6500);
      setTimeout(runWatchdogPass, 13000);
    };

    const isDefaultLanding = location.pathname === "/" || /^\/new\b/i.test(location.pathname);
    if (!alreadyRestored && isDefaultLanding) {
      markRestored();
      bridgeFetch("/api/suite-last-route", { method: "GET" })
        .then((r) => (r.ok ? r.json() : null))
        .then((info) => {
          const targetRoute = info && info.enabled && typeof info.route === "string" ? info.route.trim() : "";
          if (targetRoute && targetRoute !== "/" && targetRoute !== getCurrentRoute()) {
            try {
              history.replaceState(history.state, "", targetRoute);
              window.dispatchEvent(new PopStateEvent("popstate"));
              setTimeout(() => {
                // 若 React 路由未响应初始 popstate，则执行一次平滑整页跳转兜底
                if (`${location.pathname}${location.search}` !== targetRoute) {
                  location.replace(`${location.origin}${targetRoute}`);
                }
              }, 380);
              showMiniNotice(`已自动恢复上次关闭时的页面${info.title ? " · " + info.title : ""}`, false);
              scheduleSidecarBootWatchdog();
            } catch {}
          }
          setTimeout(() => {
            trackingReady = true;
            postRouteNow(false);
          }, 1200);
        })
        .catch(() => {
          trackingReady = true;
        });
    } else {
      markRestored();
      trackingReady = true;
      setTimeout(() => postRouteNow(false), 600);
      scheduleSidecarBootWatchdog();
    }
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
            target.closest('.agy-aux-tab button[aria-label*="Close" i], .agy-aux-tab button[aria-label*="关闭" i], .agy-aux-tab [data-testid*="close"]')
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
      box.querySelector('button[aria-label*="Stop" i], button[aria-label*="Cancel" i], button[aria-label*="停止"]');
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
        /Add context|Record voice|Stop|Cancel|停止/i.test(aria)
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

      // 若弹出斜杠命令候选框，优先点击「压缩上下文 / compact」项
      const menuItems = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"]'));
      const compactOption = menuItems.find((item) => {
        const rect = item.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const txt = (item.innerText || "").trim();
        return /(?:^|\s)\/?compact(?:\s|$|\))|压缩上下文/i.test(txt);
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

  if (window.__NB_QUOTA_UI__) {
    window.__NB_QUOTA_UI__.checkAndTriggerAutoCompact = checkAndTriggerAutoCompact;
    window.__NB_QUOTA_UI__.refreshAutoCompactConfig = refreshAutoCompactConfig;
  }

  // 4c. 三级 UI 特效开关同步、GPU 无遮罩微纹理流光环挂载 & 左侧导航系统重构标定（纯语义属性标记，不改文本/事件，暂停主题即刻还原）
  function ensureComposerGlowRing() {
    try {
      const box = document.getElementById("antigravity.agentSidePanelInputBox");
      const card = box ? box.querySelector(".surface-composer-card") : null;
      const compOff =
        !isSuiteActive() ||
        document.documentElement?.getAttribute("data-nb-fx-composer") === "off";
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
      const rawPerf = st.getPropertyValue("--nb-fx-perf-mode").trim();
      const perfMode = rawPerf === "flow" || rawPerf === "static" ? rawPerf : "smart";

      if (root.getAttribute("data-nb-fx-sidebar") !== sbFx) root.setAttribute("data-nb-fx-sidebar", sbFx);
      if (root.getAttribute("data-nb-fx-composer") !== compFx) root.setAttribute("data-nb-fx-composer", compFx);
      if (root.getAttribute("data-nb-fx-popovers") !== popFx) root.setAttribute("data-nb-fx-popovers", popFx);
      if (root.getAttribute("data-nb-fx-chat") !== chatFx) root.setAttribute("data-nb-fx-chat", chatFx);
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
      if (isChineseModeActive()) {
        ensureChatLiveI18nObserver();
      } else if (window.__ag_chat_i18n_observer) {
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

  function localizeConvRowTimes(row) {
    if (!row) return;
    const leaves = row.querySelectorAll("span, div, time");
    const zhOn = !window.__AG_LAST_PATCH_CTX__?.config?.language || window.__AG_LAST_PATCH_CTX__.config.language === "zh-CN";
    for (let k = 0; k < leaves.length; k++) {
      const lf = leaves[k];
      if (lf.children.length > 0) continue;
      let lt = (lf.textContent || "").trim();
      if (zhOn) {
        const zhTime = lt
          .replace(/^now$/i, "刚刚")
          .replace(/^(\d+)\s*s$/i, "$1秒")
          .replace(/^(\d+)\s*m$/i, "$1分")
          .replace(/^(\d+)\s*h$/i, "$1小时")
          .replace(/^(\d+)\s*d$/i, "$1天")
          .replace(/^(\d+)\s*w$/i, "$1周")
          .replace(/^(\d+)\s*mo$/i, "$1月")
          .replace(/^(\d+)\s*y$/i, "$1年");
        if (zhTime !== lt) {
          lf.textContent = zhTime;
          lt = zhTime;
        }
      }
      if (/^(?:now|刚刚|\d+\s*(?:s|m|h|d|w|mo|y)|\d+\s*(?:秒|分|小时|天|周|月|年)|\d+\s*(?:秒前|分钟前|小时前|天前|周前|个月前|月前)|[^\s]{1,6}(?:分钟|小时|天前|周前|月前))$/i.test(lt)) {
        setSbRoleAttr(lf, "conv-time");
      }
    }
  }

  function markConvRowActions(cr) {
    if (!cr) return;
    const divs = cr.querySelectorAll("div");
    for (let d = 0; d < divs.length; d++) {
      const dv = divs[d];
      if (dv.querySelector('a[href^="/c/"]')) continue;
      const btns = dv.querySelectorAll("button");
      if (btns.length >= 2 && btns.length <= 5) {
        setSbRoleAttr(dv, "conv-actions");
      }
    }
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
    const cached = sb.querySelector('[data-nb-sb-role="section-header"]');
    if (cached && cached.isConnected && sb.contains(cached)) return cached;
    const textNodes = sb.querySelectorAll("div, span, p, h2, h3");
    for (let i = 0; i < textNodes.length; i++) {
      const tn = textNodes[i];
      if (tn.children.length > 0) continue;
      if (tn.closest('[data-testid="conversation-row-sidebar"], [data-nb-sb-role="conv-row"], [data-nb-sb-role="project-row"]')) continue;
      const t = (tn.textContent || "").replace(/\s+/g, " ").trim();
      if (/^(项目管理|工作区|Workspaces|Projects)$/i.test(t)) {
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

    if (/^(?:\+?\s*)?(新建对话|New conversation|New chat)$/i.test(txt) || tid.includes("new-conversation")) {
      setSbRoleAttr(row, "new-chat");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "new-chat") ic.setAttribute("data-nb-sb-ico", "new-chat");
      sbCtx.newChatEl = row;
      return "new-chat";
    }
    let navPluginsEl = null;
    if (inTopNavZone && (/^(自动化任务|Automations)(?:\s+\d+)?$/i.test(txt) || tid.includes("automations"))) {
      setRole(row, "nav-item", "automation");
      setSbActiveFlag(row);
      const ic = row.querySelector("svg");
      if (ic && ic.getAttribute("data-nb-sb-ico") !== "automation") ic.setAttribute("data-nb-sb-ico", "automation");
      sbCtx.navAutoEl = row;
      return "nav-item";
    }
    if (inTopNavZone && /^(技能与自定义|Customizations|Skills)(?:\s+\d+)?$/i.test(txt)) {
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
        /^(扩展插件|插件|插件管理|Plugins|Extensions|Plugin\s+Manager|Marketplace)(?:\s+\d+)?$/i.test(txt) ||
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
    if (/^(收起|展开|Show less|Show more|See all)$/i.test(txt)) {
      setSbRoleAttr(row, "toggle-more");
      return "toggle-more";
    }
    if (sectionHeaderEl && !isAfterNode(sectionHeaderEl, row)) return null;

    const hasTime = /(\b\d+\s*(?:s|m|h|d|w|mo|y)|now|刚刚|分钟|小时|天前|周前|月前|\d+\s*(?:秒|分|小时|天|周|月|年))$/i.test(txt);
    const hasExpandAttr = row.hasAttribute("aria-expanded") || row.hasAttribute("data-state");
    const hasSvg = Boolean(row.querySelector("svg"));

    if (isOfficialConv || hasTime || (!hasExpandAttr && !hasSvg)) {
      setSbRoleAttr(row, "conv-row");
      setSbActiveFlag(row);
      localizeConvRowTimes(row);
      markConvRowActions(row);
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
    for (let i = 0; i < convRows.length; i++) {
      const cr = convRows[i];
      const isAct = cr.getAttribute("data-nb-sb-active") === "1";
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
          break;
        }
        wr = wr.parentElement;
      }
    }
    sb.querySelectorAll("[data-nb-sb-has-active]").forEach((n) => {
      if (!desiredHasActive.has(n)) n.removeAttribute("data-nb-sb-has-active");
    });
    sb.querySelectorAll("[data-nb-sb-current-project]").forEach((n) => {
      if (!desiredCurrentProj.has(n)) n.removeAttribute("data-nb-sb-current-project");
    });
    for (const wr of desiredHasActive) {
      if (wr.getAttribute("data-nb-sb-has-active") !== "1") wr.setAttribute("data-nb-sb-has-active", "1");
    }
    for (const pr of desiredCurrentProj) {
      if (pr.getAttribute("data-nb-sb-current-project") !== "1") pr.setAttribute("data-nb-sb-current-project", "1");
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
      g.style.left = `${Math.round(left)}px`;
      g.style.top = `${Math.round(top)}px`;
      g.style.width = `${Math.max(40, Math.round(width))}px`;
      g.style.height = `${Math.max(22, Math.round(height))}px`;
      g.style.display = "block";
      g.style.opacity = "1";
    };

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
    const pointerActive = Boolean(dragCtx && dragCtx.pointerActive);
    const pointerY = dragCtx && Number.isFinite(dragCtx.pointerY) ? dragCtx.pointerY : null;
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

    // Tier 2d: 拖拽槽存在且有按下起拖行时，匹配 pointerY ± 42px 内的 startRow
    if (!pickedDragging.length && activeSlot && dragCtx && dragCtx.startRow) {
      const sr = dragCtx.startRow;
      if (sr.isConnected !== false && sb.contains(sr) && !isExcludedDragEl(sr)) {
        const rect = sr.getBoundingClientRect?.();
        const top = rect && Number.isFinite(rect.top) ? rect.top : null;
        const bottom = rect && Number.isFinite(rect.bottom) ? rect.bottom : (rect && top !== null ? top + rect.height : null);
        if (pointerY === null || (top !== null && bottom !== null && pointerY >= top - 42 && pointerY <= bottom + 42)) {
          pickedDragging = [sr];
        }
      }
    }

    const desiredDragging = new Set(pickedDragging);
    const activeDrag = desiredDropSlots.size > 0 || desiredDragging.size > 0;

    // 错位原生虚线框检测 + 真实空位引导框定位
    const desiredMisaligned = new Set();
    let guideRect = null;
    if (desiredDropSlots.size > 0) {
      const sbRect = sb.getBoundingClientRect?.() || null;
      const hdrRect = sectionHeaderEl?.getBoundingClientRect?.() || null;
      const footRect = accountFooter?.getBoundingClientRect?.() || null;
      const listTop = hdrRect && Number.isFinite(hdrRect.bottom)
        ? hdrRect.bottom
        : (sbRect && Number.isFinite(sbRect.top) ? sbRect.top : 0);
      const listBottom = footRect && Number.isFinite(footRect.top)
        ? footRect.top
        : (sbRect && Number.isFinite(sbRect.bottom) ? sbRect.bottom : 1e6);

      const visibleProjectRows = [];
      const allProjectRows = sb.querySelectorAll('[data-nb-sb-role="project-row"]');
      for (let i = 0; i < allProjectRows.length; i++) {
        const pr = allProjectRows[i];
        let skip = false;
        for (const dr of desiredDragging) {
          if (pr === dr || dr.contains(pr) || pr.contains(dr)) { skip = true; break; }
        }
        if (skip) continue;
        for (const sl of desiredDropSlots) {
          if (pr === sl || sl.contains(pr) || pr.contains(sl)) { skip = true; break; }
        }
        if (skip) continue;
        const r = pr.getBoundingClientRect?.();
        if (!r || !Number.isFinite(r.top) || r.height < 16 || r.width < 60) continue;
        const rBottom = Number.isFinite(r.bottom) ? r.bottom : r.top + r.height;
        if (rBottom < listTop - 2 || r.top > listBottom + 2) continue;
        visibleProjectRows.push({
          top: r.top,
          bottom: rBottom,
          left: Number.isFinite(r.left) ? r.left : 0,
          width: r.width,
          height: r.height
        });
      }
      visibleProjectRows.sort((a, b) => a.top - b.top);

      for (const slot of desiredDropSlots) {
        const sr = slot.getBoundingClientRect?.();
        if (!sr || !Number.isFinite(sr.top)) continue;
        const sBottom = Number.isFinite(sr.bottom) ? sr.bottom : sr.top + sr.height;
        let misaligned = Boolean(sectionHeaderEl) && sr.top < listTop - 3;
        if (!misaligned) {
          for (let i = 0; i < visibleProjectRows.length; i++) {
            const rr = visibleProjectRows[i];
            const overlap = Math.min(sBottom, rr.bottom) - Math.max(sr.top, rr.top);
            if (overlap >= Math.min(sr.height, rr.height) * 0.35) {
              misaligned = true;
              break;
            }
          }
        }
        if (misaligned) desiredMisaligned.add(slot);
      }

      if (desiredMisaligned.size > 0 && visibleProjectRows.length > 0) {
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

        considerGap(listTop + 2, visibleProjectRows[0].top);
        for (let i = 0; i < visibleProjectRows.length - 1; i++) {
          considerGap(visibleProjectRows[i].bottom, visibleProjectRows[i + 1].top);
        }

        if (bestGap) {
          const guideH = Math.min(Math.max(28, medianH), Math.max(22, bestGap.height - 6));
          const guideTop = bestGap.top + (bestGap.height - guideH) / 2;
          guideRect = { left: refLeft, top: guideTop, width: refWidth, height: guideH };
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

    const ghostCandidates = [];
    if (activeDrag && document.body?.children) {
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
    document.querySelectorAll("[data-nb-sb-drag-ghost]").forEach((n) => {
      if (!desiredGhosts.has(n)) n.removeAttribute("data-nb-sb-drag-ghost");
    });
    for (const gh of desiredGhosts) {
      if (gh.getAttribute("data-nb-sb-drag-ghost") !== "1") gh.setAttribute("data-nb-sb-drag-ghost", "1");
      if (gh.hasAttribute("data-nb-popover")) gh.removeAttribute("data-nb-popover");
    }

    if (activeDrag || desiredGhosts.size > 0) {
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
          sectionHeaderEl.querySelectorAll("button").forEach((b) => setSbRoleAttr(b, "section-action"));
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
          const kind = decorateSidebarRowNode(hostRow, sbCtx);
          if (kind === "new-chat" || kind === "nav-item") {
            decorateLeftSidebarDom();
            return;
          }
          if (wasAct || hostRow.getAttribute("data-nb-sb-active") === "1") needGlobalActiveSync = true;
        }
        const nestedRows = node.querySelectorAll(rowSel);
        for (let i = 0; i < nestedRows.length; i++) {
          const r = nestedRows[i];
          if (seenRows.has(r)) continue;
          seenRows.add(r);
          const wasAct = r.getAttribute("data-nb-sb-active") === "1";
          const kind = decorateSidebarRowNode(r, sbCtx);
          if (kind === "new-chat" || kind === "nav-item") {
            decorateLeftSidebarDom();
            return;
          }
          if (wasAct || r.getAttribute("data-nb-sb-active") === "1") needGlobalActiveSync = true;
        }
        decorateSidebarFolderSvgs(node, sbCtx);
      }

      if (needGlobalActiveSync) {
        const allConvRows = Array.from(sb.querySelectorAll('[data-nb-sb-role="conv-row"]'));
        syncSidebarWorkspaceActiveDiff(sb, allConvRows, sectionHeaderEl, accountFooter);
      }
      syncSidebarDragVisuals(sb);
    } catch {}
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

  function isChineseModeActive() {
    const html = document.documentElement;
    if (html && html.getAttribute("data-aura-active") === "false") return false;
    const ctx = window.__AG_LAST_PATCH_CTX__ || window.__AG_PATCH_CTX__;
    if (ctx && ctx.config) {
      if (ctx.config.enabled === false) return false;
      if (ctx.config.language && ctx.config.language !== "zh-CN") return false;
    }
    return true;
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

  function translateRelativeAgoUnit(raw) {
    const t = String(raw || "").trim();
    if (!t) return "";
    if (/^just\s+now$/i.test(t)) return "刚刚";
    const m = t.match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mon|mons|month|months)\s+ago$/i);
    if (!m) return "";
    const n = m[1];
    const u = m[2].toLowerCase();
    if (u.startsWith("mo")) return `${n} 个月前`;
    if (u.startsWith("w")) return `${n} 周前`;
    if (u.startsWith("d")) return `${n} 天前`;
    if (u.startsWith("h")) return `${n} 小时前`;
    if (u.startsWith("m")) return `${n} 分钟前`;
    return `${n} 秒前`;
  }

  const CHAT_I18N_EXCLUDE_SEL = '.prose, .markdown, .md-divider-spacing, [data-testid="user-message-content"], pre, code, kbd, samp, textarea, input, style, script, [contenteditable="true"], #antigravity\\.agentSidePanelInputBox, #ag-live-metrics-pill, #ag-live-metrics-tooltip, #nb-live-quota-pill, #nb-live-quota-popover, #nb-chat-day-nav, [data-ag-no-i18n="1"], [data-nb-injected="1"]';

  const LIVE_ACTIVITY_PHRASE_MAP = {
    "preparing tool calls": "正在准备工具调用",
    "preparing tool call": "正在准备工具调用",
    "running tool calls": "正在执行工具调用",
    "running tool call": "正在执行工具调用",
    "executing tool calls": "正在执行工具调用",
    "executing tool call": "正在执行工具调用",
    "calling tools": "正在调用工具",
    "calling tool": "正在调用工具",
    "running tools": "正在运行工具",
    "running tool": "正在运行工具",
    "waiting for tool calls": "正在等待工具调用",
    "waiting for tool call": "正在等待工具调用",
    "waiting for tools": "正在等待工具调用",
    "waiting for tool": "正在等待工具调用",
    "preparing commands": "正在准备命令",
    "preparing command": "正在准备命令",
    "running commands": "正在执行命令",
    "running command": "正在运行命令",
    "reading files": "正在读取文件",
    "reading file": "正在读取文件",
    "editing files": "正在编辑文件",
    "editing file": "正在编辑文件",
    "writing files": "正在写入文件",
    "writing file": "正在写入文件",
    "creating files": "正在创建文件",
    "creating file": "正在创建文件",
    "updating files": "正在更新文件",
    "updating file": "正在更新文件",
    "searching files": "正在搜索文件",
    "searching file": "正在搜索文件",
    "exploring files": "正在探索文件",
    "exploring file": "正在探索文件",
    "reviewing files": "正在审阅文件",
    "reviewing file": "正在审阅文件",
    "reviewing changes": "正在审阅变更",
    "searching the web": "正在搜索网页",
    "searching web": "正在搜索网页",
    "searching the codebase": "正在搜索代码库",
    "searching codebase": "正在搜索代码库",
    "browsing the web": "正在浏览网页",
    "browsing web": "正在浏览网页",
    "browsing": "正在浏览网页",
    "running subagents": "正在运行子代理",
    "running subagent": "正在运行子代理",
    "waiting for subagents": "正在等待子代理",
    "waiting for subagent": "正在等待子代理",
    "launching subagents": "正在启动子代理",
    "launching subagent": "正在启动子代理",
    "preparing response": "正在准备回复",
    "generating response": "正在生成回复",
    "updating plan": "正在更新计划",
    "updating steps": "正在更新步骤",
    "loading context": "正在加载上下文",
    "gathering context": "正在收集上下文",
    "waiting for model": "正在等待模型响应",
    "waiting for response": "正在等待响应",
    "waiting for approval": "正在等待批准",
    "waiting for confirmation": "正在等待确认",
    "waiting for command": "正在等待命令执行",
    "waiting for user": "正在等待用户输入",
    "waiting for input": "正在等待输入",
    "working": "正在工作",
    "thinking": "正在思考",
    "planning": "正在规划",
    "reasoning": "正在推理",
    "analyzing": "正在分析",
    "preparing": "正在准备",
    "generating": "正在生成",
    "responding": "正在回复",
    "summarizing": "正在总结",
    "verifying": "正在验证",
    "exploring": "正在探索",
    "searching": "正在搜索",
    "reviewing": "正在审阅",
    "compacting": "正在压缩"
  };

  const LIVE_ACTIVITY_ZH_PREFIXES = new Set(Object.values(LIVE_ACTIVITY_PHRASE_MAP));

  const LIVE_ACTIVITY_KEYS_PATTERN = Object.keys(LIVE_ACTIVITY_PHRASE_MAP)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"))
    .join("|");

  const COMPACT_DURATION_UNIT_PART = "(?:<\\s*1\\s*(?:s|sec|secs|second|seconds)(?![a-zA-Z])|less\\s+than\\s+(?:a|1)\\s+seconds?|\\d+(?:\\.\\d+)?\\s*(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?![a-zA-Z])(?:[\\s,]+\\d+(?:\\.\\d+)?\\s*(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?![a-zA-Z])){0,3})";
  const LIVE_ACTIVITY_FULL_RE = new RegExp(`^(${LIVE_ACTIVITY_KEYS_PATTERN})(?:\\s*\\((\\d+)\\))?(\\.{3}|…)?(?:\\s+(${COMPACT_DURATION_UNIT_PART}))?$`, "i");
  const LIVE_ACTIVITY_SPLIT_PREFIX_RE = new RegExp(`^(${LIVE_ACTIVITY_KEYS_PATTERN})(\\s*\\(|\\.{3}|…)?$`, "i");
  const WORKED_OR_THOUGHT_FULL_RE = new RegExp(`^(Worked|Thought)\\s+for(?:\\s+(${COMPACT_DURATION_UNIT_PART}))?$`, "i");
  const STATUS_CONTEXT_HINT_RE = /(?:正在|已工作|已思考|已浏览|已探索|Worked\s+for|Thought\s+for|Preparing|Working|Thinking|Planning|Running|Executing|Generating|Waiting|Searching|Reading|Editing|Exploring|Analyzing|Reasoning|Reviewing|Summarizing|Verifying|Calling|Compacting)/i;

  function formatCompactDurationZh(raw) {
    const t = String(raw || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 48) return "";
    if (/^(?:<\s*1\s*(?:s|sec|secs|second|seconds)|less\s+than\s+(?:a|1)\s+seconds?)$/i.test(t)) {
      return "<1秒";
    }
    const tokenRe = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?![a-zA-Z])/gi;
    let out = "";
    let count = 0;
    const remainder = t.replace(tokenRe, (_, n, u) => {
      count++;
      const k = u.toLowerCase();
      if (k.startsWith("d")) out += `${n}天`;
      else if (k.startsWith("h")) out += `${n}小时`;
      else if (k.startsWith("m")) out += `${n}分`;
      else out += `${n}秒`;
      return "";
    }).replace(/[\s,]+/g, "");
    if (!count || remainder.length > 0) return "";
    return out;
  }

  function translateLiveActivityStatus(raw) {
    const t = String(raw || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 140 || !/[a-zA-Z]/.test(t)) return "";
    const wt = t.match(WORKED_OR_THOUGHT_FULL_RE);
    if (wt) {
      const prefix = /^worked$/i.test(wt[1]) ? "已工作" : "已思考";
      if (!wt[2]) return prefix;
      const durZh = formatCompactDurationZh(wt[2]);
      return durZh ? `${prefix} ${durZh}` : "";
    }
    const full = t.match(LIVE_ACTIVITY_FULL_RE);
    if (full) {
      const zh = LIVE_ACTIVITY_PHRASE_MAP[full[1].toLowerCase()];
      if (!zh) return "";
      let out = zh;
      if (full[2]) out += ` (${full[2]})`;
      if (full[3]) out += full[3];
      if (full[4]) {
        const durZh = formatCompactDurationZh(full[4]);
        if (durZh) out += ` ${durZh}`;
      }
      return out;
    }
    const splitPrefix = t.match(LIVE_ACTIVITY_SPLIT_PREFIX_RE);
    if (splitPrefix && splitPrefix[2]) {
      const zh = LIVE_ACTIVITY_PHRASE_MAP[splitPrefix[1].toLowerCase()];
      if (zh) return `${zh}${splitPrefix[2]}`;
    }
    return "";
  }

  function isDurationStatusContext(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest?.('[data-testid="worked-for-collapsible"], [data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], [data-nb-chat-role="worked-trigger"], [data-nb-chat-role="thought-trigger"]')) {
      return true;
    }
    const btn = el.closest?.('button, [role="button"]');
    if (!btn) return false;
    if (btn.closest?.('[data-testid="user-input-step"], [data-testid="cascade-system-message-toolbar"], [data-nb-chat-role="qa-card"], [data-nb-chat-role="diff-bar"], [data-nb-chat-role="plan-card"], [data-nb-injected="1"]')) {
      return false;
    }
    const bt = (btn.textContent || "").replace(/\s+/g, " ").trim();
    if (!bt || bt.length > 140) return false;
    if (btn.hasAttribute("aria-expanded") || btn.hasAttribute("data-state")) return true;
    if (STATUS_CONTEXT_HINT_RE.test(bt)) return true;
    if (btn.closest?.('[data-testid="agent-response"]') && btn.querySelector?.("svg")) return true;
    return false;
  }

  function translateStepPlanMeta(rest) {
    if (!rest) return "";
    return rest
      .split(/\s*·\s*/)
      .map((part) => {
        const s = part.trim();
        let mm = s.match(/^(\d+)\s+skipped$/i);
        if (mm) return `跳过 ${mm[1]} 步`;
        mm = s.match(/^(\d+)\s+failed$/i);
        if (mm) return `失败 ${mm[1]} 步`;
        return s;
      })
      .filter(Boolean)
      .join(" · ");
  }

  function translateToolGroupSummary(raw) {
    const t = String(raw || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 96) return "";
    const parts = t.split(/\s*,\s*/).filter(Boolean);
    if (!parts.length) return "";
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (/^Explored$/i.test(p)) {
        out.push("已浏览");
      } else if (/^Explored\s+files?$/i.test(p)) {
        out.push("已浏览文件");
      } else {
        let m = p.match(/^Explored\s+(\d+)\s+files?$/i);
        if (m) {
          out.push(`已浏览 ${m[1]} 个文件`);
          continue;
        }
        if (/^ran\s+commands?$/i.test(p)) {
          out.push("执行命令");
          continue;
        }
        if (/^edited\s+files?$/i.test(p)) {
          out.push("修改文件");
          continue;
        }
        m = p.match(/^edited\s+(\d+)\s+files?$/i);
        if (m) {
          out.push(`修改 ${m[1]} 个文件`);
          continue;
        }
        return "";
      }
    }
    return out.length ? out.join("，") : "";
  }

  function translateChatChromeNode(rootEl) {
    if (!rootEl || !isChineseModeActive() || typeof document.createTreeWalker !== "function") return;
    try {
      const tw = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = tw.nextNode())) {
        const parent = tn.parentElement;
        if (!parent || parent.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
        const raw = tn.nodeValue || "";
        const trimmed = raw.trim();
        if (!trimmed || trimmed.length > 140 || !/[a-zA-Z]/.test(trimmed)) continue;
        let zh = "";
        const qm = trimmed.match(/^(\d+)\s+questions?$/i);
        if (qm) zh = `${qm[1]} 个问题`;
        else {
          const sm = trimmed.match(/^(\d+\s*\/\s*\d+)\s+steps?(?:\s*·\s*(.+))?$/i);
          if (sm) {
            const extra = translateStepPlanMeta(sm[2]);
            zh = extra ? `${sm[1].replace(/\s+/g, "")} 步 · ${extra}` : `${sm[1].replace(/\s+/g, "")} 步`;
          } else if (/^Proceeded\s+with$/i.test(trimmed)) {
            zh = "已确认执行";
          } else if (/^Auto-proceeded\s+with$/i.test(trimmed)) {
            zh = "已自动确认执行";
          } else {
            const inToolGroup = Boolean(parent.closest?.('[data-testid="tool-group-collapsible"]'));
            const tg = (inToolGroup || /^(?:Explored|Ran\s+command|Edited\s+file)/i.test(trimmed))
              ? translateToolGroupSummary(trimmed)
              : "";
            if (tg) zh = tg;
            else {
              const liveZh = translateLiveActivityStatus(trimmed);
              if (liveZh) zh = liveZh;
              else {
                const am = translateRelativeAgoUnit(trimmed);
                if (am) zh = am;
                else if (isDurationStatusContext(parent)) {
                  const durZh = formatCompactDurationZh(trimmed);
                  if (durZh) zh = durZh;
                }
              }
            }
          }
        }
        if (zh && zh !== trimmed) {
          const nextVal = raw.replace(trimmed, zh);
          if (tn.nodeValue !== nextVal) tn.nodeValue = nextVal;
        }
      }
      // 兼容 React 将计数、复数 s、前缀或计时单位拆成多个相邻 TextNode 或子 span
      const containerList = [];
      if (rootEl.nodeType === 1 && rootEl.matches?.('button, [role="button"], span, div')) {
        containerList.push(rootEl);
      }
      const descContainers = rootEl.querySelectorAll('button, [role="button"], span, div');
      for (let i = 0; i < descContainers.length; i++) containerList.push(descContainers[i]);
      for (let i = 0; i < containerList.length; i++) {
        const c = containerList[i];
        if (!c || c.children.length > 6) continue;
        if (c.children.length === 0 && c.childNodes.length < 2) continue;
        if (c.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
        const combined = (c.textContent || "").replace(/\s+/g, " ").trim();
        if (!combined || combined.length > 140 || !/[a-zA-Z]/.test(combined)) continue;

        if (/^(?:\d+\s+questions?|\d+\s*\/\s*\d+\s+steps?)$/i.test(combined)) {
          const subTw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
          let stn;
          let replacedUnit = false;
          while ((stn = subTw.nextNode())) {
            const sv = stn.nodeValue || "";
            if (/^\s*questions?\s*$/i.test(sv)) {
              stn.nodeValue = " 个问题";
              replacedUnit = true;
            } else if (/^\s*steps?\s*$/i.test(sv)) {
              stn.nodeValue = " 步";
              replacedUnit = true;
            } else if (replacedUnit && /^\s*s\s*$/i.test(sv)) {
              stn.nodeValue = "";
            }
          }
          continue;
        }

        const inDurCtx = isDurationStatusContext(c);
        const maybeSplitActivity = /^(?:Worked|Thought)\s+for\b|^(?:已工作|已思考|正在)/i.test(combined) || Boolean(translateLiveActivityStatus(combined));
        if (!inDurCtx && !maybeSplitActivity) continue;

        const subTw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
        let stn;
        let eatTrailingPluralS = false;
        let prevEndedWithNumber = false;
        while ((stn = subTw.nextNode())) {
          const sp = stn.parentElement;
          if (sp && sp.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
          const sv = stn.nodeValue || "";
          const st = sv.trim();
          if (!st) continue;
          if (eatTrailingPluralS && /^s$/i.test(st)) {
            if (stn.nodeValue !== "") stn.nodeValue = "";
            eatTrailingPluralS = false;
            prevEndedWithNumber = false;
            continue;
          }
          eatTrailingPluralS = false;

          const liveSub = translateLiveActivityStatus(st);
          if (liveSub) {
            const nextVal = sv.replace(st, liveSub);
            if (stn.nodeValue !== nextVal) stn.nodeValue = nextVal;
            if (!/\(\d+\)|[….]|\d/.test(st)) {
              eatTrailingPluralS = Boolean(LIVE_ACTIVITY_PHRASE_MAP[`${st.toLowerCase()}s`]);
            }
            prevEndedWithNumber = false;
            continue;
          }

          if (LIVE_ACTIVITY_ZH_PREFIXES.has(st)) {
            eatTrailingPluralS = true;
            prevEndedWithNumber = false;
            continue;
          }

          if (inDurCtx) {
            const durSub = formatCompactDurationZh(st);
            if (durSub) {
              const nextVal = sv.replace(st, durSub);
              if (stn.nodeValue !== nextVal) stn.nodeValue = nextVal;
              prevEndedWithNumber = false;
              continue;
            }
            if (prevEndedWithNumber) {
              let unitZh = "";
              if (/^(?:seconds?|secs?|sec|s)$/i.test(st)) unitZh = "秒";
              else if (/^(?:minutes?|mins?|min|m)$/i.test(st)) unitZh = "分";
              else if (/^(?:hours?|hrs?|hr|h)$/i.test(st)) unitZh = "小时";
              else if (/^(?:days?|d)$/i.test(st)) unitZh = "天";
              if (unitZh) {
                const nextVal = sv.replace(st, unitZh);
                if (stn.nodeValue !== nextVal) stn.nodeValue = nextVal;
                prevEndedWithNumber = false;
                continue;
              }
            }
          }
          prevEndedWithNumber = /\d(?:\.\d+)?\s*$/.test(sv);
        }
      }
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
    const timeHintRe = /(?:(?:\d+\s*(?:s|sec|m|min|h|hr|d|w|mo)\s*ago)|(?:\d+\s*(?:秒|分钟|小时|天|周|个月)前)|just\s+now|刚刚)/i;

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
              translateChatChromeNode(card.children[0]);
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
          translateChatChromeNode(headerRow);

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
            setChatRole(candBlocks[0], /^(?:\(Recommended\)|（推荐）)/.test(txtOne) ? "qa-answer" : "qa-question");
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
          translateChatChromeNode(chip);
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
          if (!/(?:\d+\s*files?\s+changed|\d+\s*个文件变更)/i.test(bt)) continue;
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
            if (/^(?:审阅|Review)$/i.test(btnTxt)) {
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
              translateChatChromeNode(hdr);
            }
          }
        });
        vp.querySelectorAll('[data-testid="thinking-collapsible-trigger"]').forEach((btn) => {
          setChatRole(btn, "thought-trigger");
          translateChatChromeNode(btn);
        });
        vp.querySelectorAll('[data-testid="tool-group-collapsible"]').forEach((tg) => {
          setChatRole(tg, "tool-group-trigger");
          translateChatChromeNode(tg);
        });
        vp.querySelectorAll('button, [role="button"]').forEach((btn) => {
          if (btn.getAttribute("data-nb-chat-role")) return;
          if (btn.closest?.('.prose, .markdown, .md-divider-spacing, pre, [data-nb-chat-role="qa-card"], [data-nb-chat-role="plan-card"], [data-nb-chat-role="step-plan"], [data-nb-chat-role="diff-bar"], [data-nb-injected="1"]')) return;
          const r = btn.getBoundingClientRect();
          if (r.height <= 0 || r.height > 46) return;
          const bt = (btn.textContent || "").replace(/\s+/g, " ").trim();
          if (/^(?:已思考|Thought\s+for)\b/i.test(bt)) {
            setChatRole(btn, "thought-trigger");
            translateChatChromeNode(btn);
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
              translateChatChromeNode(proceedBox);
            }
          }

          if (media) setChatRole(media, "user-attachments");
          if (actions) {
            setChatRole(actions, "user-footer");
            translateChatChromeNode(actions);
          }
        });
      } catch {}

      // 6) AI 回复卡片、工具栏与旧版结构底栏回退
      try {
        vp.querySelectorAll('[data-testid="cascade-system-message-toolbar"]').forEach((tb) => {
          setChatRole(tb, "ai-footer");
          translateChatChromeNode(tb);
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
          translateChatChromeNode(footer);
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

      // 7) 补充翻译视口中可能游离在卡片外的残余 UI 文案
      translateChatChromeNode(vp);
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
    if (window.__ag_chat_observer && window.__ag_chat_obs_target === vp) {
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
    window.__ag_chat_click_target = vp;
    window.__ag_chat_click_fn = onVpClick;
    runChatDecorateImmediate();
    scheduleDecorateChatStream();
  }

  function ensureChatLiveI18nObserver() {
    if (!isChineseModeActive() || !document.body || typeof MutationObserver !== "function") {
      if (window.__ag_chat_i18n_observer) {
        try { window.__ag_chat_i18n_observer.disconnect(); } catch {}
        window.__ag_chat_i18n_observer = null;
      }
      window.__ag_chat_i18n_obs_target = null;
      return;
    }
    const root = document.querySelector('[data-testid="conversation-view"]')
      || document.querySelector('[data-testid="autoscroll-viewport"]');
    if (!root) return;
    if (window.__ag_chat_i18n_observer && window.__ag_chat_i18n_obs_target === root) return;
    if (window.__ag_chat_i18n_observer) {
      try { window.__ag_chat_i18n_observer.disconnect(); } catch {}
      window.__ag_chat_i18n_observer = null;
    }

    const dirtySet = new Set();
    let scheduled = false;
    const flushDirty = () => {
      scheduled = false;
      if (!isChineseModeActive() || document.hidden || !root.isConnected) {
        dirtySet.clear();
        return;
      }
      if (dirtySet.size === 0) return;
      if (dirtySet.size > 120) {
        dirtySet.clear();
        translateChatChromeNode(root);
        return;
      }
      const list = Array.from(dirtySet);
      dirtySet.clear();
      const setRef = new Set(list);
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (!el || !el.isConnected || el.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
        let hasAnc = false;
        for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
          if (setRef.has(p)) {
            hasAnc = true;
            break;
          }
        }
        if (!hasAnc) translateChatChromeNode(el);
      }
    };
    const scheduleFlush = () => {
      if (scheduled || dirtySet.size === 0) return;
      scheduled = true;
      if (typeof queueMicrotask === "function") queueMicrotask(flushDirty);
      else Promise.resolve().then(flushDirty);
    };

    const obs = new MutationObserver((mutations) => {
      if (!isChineseModeActive() || document.hidden) return;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === "characterData") {
          const tn = m.target;
          const val = tn?.nodeValue || "";
          if (!val || val.length > 160 || !/[a-zA-Z]/.test(val)) continue;
          const parent = tn.parentElement;
          if (!parent || parent.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
          const scope = parent.closest?.('[data-testid="worked-for-collapsible"], [data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], button, [role="button"]') || parent;
          dirtySet.add(scope);
        } else if (m.type === "childList" && m.addedNodes && m.addedNodes.length > 0) {
          const t = m.target;
          if (t instanceof Element && t.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
          for (let j = 0; j < m.addedNodes.length; j++) {
            const node = m.addedNodes[j];
            if (node.nodeType === 1) {
              if (!node.closest?.(CHAT_I18N_EXCLUDE_SEL)) dirtySet.add(node);
            } else if (node.nodeType === 3) {
              const val = node.nodeValue || "";
              if (!val || val.length > 160 || !/[a-zA-Z]/.test(val)) continue;
              const parent = node.parentElement;
              if (!parent || parent.closest?.(CHAT_I18N_EXCLUDE_SEL)) continue;
              const scope = parent.closest?.('[data-testid="worked-for-collapsible"], [data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], button, [role="button"]') || parent;
              dirtySet.add(scope);
            }
          }
        }
      }
      if (dirtySet.size > 0) scheduleFlush();
    });

    obs.observe(root, { childList: true, subtree: true, characterData: true });
    window.__ag_chat_i18n_observer = obs;
    window.__ag_chat_i18n_obs_target = root;
    translateChatChromeNode(root);
  }

  function triggerChatRouteTransition() {
    if (document.hidden) return;
    if (isChineseModeActive()) {
      ensureChatLiveI18nObserver();
      requestAnimationFrame(() => ensureChatLiveI18nObserver());
      setTimeout(() => ensureChatLiveI18nObserver(), 140);
    }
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
    if ((!isChatDecoratorNeeded() && !isChineseModeActive()) || !document.body) return;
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
      if ((!isChatDecoratorNeeded() && !isChineseModeActive()) || document.hidden) return;
      const target = e.target;
      if (target && target.closest?.('aside a, aside button, aside [role="button"], aside [data-nb-sb-role]')) {
        window.__ag_chat_route_change_fn?.();
      }
    };
    document.addEventListener("click", onSidebarClick, true);
    window.__ag_chat_sidebar_click_fn = onSidebarClick;
  }

  const POPOVER_PHRASE_MAP = {
    "Archive Conversation": "归档对话",
    "Archive conversation": "归档对话",
    "Unarchive Conversation": "取消归档对话",
    "Pin Conversation": "置顶对话",
    "Pin conversation": "置顶对话",
    "Unpin Conversation": "取消置顶对话",
    "Unpin conversation": "取消置顶对话",
    "Rename Conversation": "重命名对话",
    "Rename conversation": "重命名对话",
    "Delete Conversation": "删除对话",
    "Delete conversation": "删除对话",
    "More Actions": "更多操作",
    "More actions": "更多操作",
    "More options": "更多操作",
    "Filter workspaces": "筛选工作区",
    "Add workspace": "添加工作区",
    "New conversation": "新建对话",
    "New chat": "新建对话",
    "Automations": "自动化任务",
    "Customizations": "技能与自定义",
    "Plugins": "扩展插件",
    "Extensions": "扩展插件",
    "Thinking effort": "思考深度",
    "Thinking Effort": "思考深度",
    "Controls how much time and quota the model spends reasoning before responding. Higher effort improves accuracy on hard problems, at the cost of slower responses and higher quota use.": "控制模型在回复前投入多少思考时间与额度。更高的思考深度可提升复杂问题的准确度，但会增加响应耗时并消耗更多额度。"
  };

  const MONTH_EN_TO_NUM = {
    january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
    may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
    september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12
  };

  function translateModelTipText(norm) {
    if (!norm || norm.length > 320 || !/[A-Za-z]{3}/.test(norm)) return "";
    const rmMatch = norm.match(/^(.+?)\s+will be removed(?:\s+from\s+Antigravity)?\s+on\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\.?$/i);
    if (rmMatch) {
      const mNum = MONTH_EN_TO_NUM[rmMatch[2].toLowerCase()];
      const dateStr = mNum ? `${rmMatch[4]} 年 ${mNum} 月 ${rmMatch[3]} 日` : `${rmMatch[2]} ${rmMatch[3]}, ${rmMatch[4]}`;
      return `${rmMatch[1].trim()} 将于 ${dateStr} 从 Antigravity 下线。`;
    }
    if (/\b(?:is being deprecated|will be removed soon|is leaving soon)\b/i.test(norm)) {
      return norm.includes("deprecated") ? "该模型即将弃用并下线。" : "该模型即将下线。";
    }
    if (/\bplan(?:ning|s)?\b/i.test(norm) && /\bexecut(?:e|es|or|ion)\b/i.test(norm)) {
      return "编排器组合模式：使用强推理模型规划与审阅，搭配轻量高速模型执行编码与检索。";
    }
    if (
      /^(?:For|Best for|Ideal for|Designed for|Built for|Great for|Fast,|Lightweight|Balanced|High intelligence|Our (?:most|fastest))/i.test(norm) &&
      /\b(?:reasoning|complex|problems?|tasks?|coding|everyday|fast|lightweight|agentic|frontier|balanced|capable|throughput|cost-effective|efficiency)\b/i.test(norm)
    ) {
      const tags = [];
      if (/\b(?:most|deep|hardest|frontier|complex)\b/i.test(norm) && /\breasoning\b/i.test(norm)) tags.push("深度推理");
      else if (/\breasoning\b/i.test(norm)) tags.push("逻辑推理");
      if (/\bcomplex\b/i.test(norm) && /\bcoding\b/i.test(norm)) tags.push("复杂编码");
      else if (/\bcoding\b/i.test(norm)) tags.push("日常编码");
      if (/\bcomplex\s+problems?\b/i.test(norm)) tags.push("复杂难题");
      else if (/\bcomplex\s+tasks?\b/i.test(norm)) tags.push("复杂任务");
      if (/\bagentic\b/i.test(norm)) tags.push("智能体任务");
      if (/\beveryday\b/i.test(norm)) tags.push("日常高频任务");
      if (/\b(?:fast|fastest|quick|high-throughput)\b/i.test(norm)) tags.push("极速响应");
      if (/\b(?:lightweight|cost-effective)\b/i.test(norm)) tags.push("轻量高性价比");
      if (/\bbalanced\b/i.test(norm)) tags.push("性能与速度均衡");
      if (tags.length > 0) {
        const uniq = Array.from(new Set(tags));
        const dot = norm.endsWith(".") ? "。" : "";
        return `适用于${uniq.join("与")}${dot}`;
      }
    }
    return "";
  }

  function translateDynamicPopoverText(raw) {
    const t = String(raw || "").trim();
    if (!t) return "";
    if (POPOVER_PHRASE_MAP[t]) return POPOVER_PHRASE_MAP[t];
    const norm = t.replace(/\s+/g, " ");
    if (POPOVER_PHRASE_MAP[norm]) return POPOVER_PHRASE_MAP[norm];

    const globalDict = window.__ag_i18n_dict;
    if (globalDict && typeof globalDict === "object") {
      if (typeof globalDict[t] === "string" && globalDict[t]) return globalDict[t];
      if (typeof globalDict[norm] === "string" && globalDict[norm]) return globalDict[norm];
      if (norm.endsWith(".")) {
        const noDot = globalDict[norm.slice(0, -1)];
        if (typeof noDot === "string" && noDot) return noDot.endsWith("。") || noDot.endsWith(".") ? noDot : `${noDot}。`;
      } else {
        const withDot = globalDict[`${norm}.`];
        if (typeof withDot === "string" && withDot) return withDot.replace(/。$/, "");
      }
    }

    const modelTipZh = translateModelTipText(norm);
    if (modelTipZh) return modelTipZh;

    const shortcutMatch = t.match(/^(.+?)\s+([⌥⌘⌃⇧]+[A-Za-z0-9⌫⏎⎋]*|(?:Ctrl|Alt|Shift|Cmd|Opt|Meta)(?:\+[A-Za-z0-9]+)+)$/i);
    if (shortcutMatch && POPOVER_PHRASE_MAP[shortcutMatch[1].trim()]) {
      return `${POPOVER_PHRASE_MAP[shortcutMatch[1].trim()]} ${shortcutMatch[2]}`;
    }
    const ofMatch = t.match(/^(\d+)\s+of\s+(\d+)$/i);
    if (ofMatch) return `第 ${ofMatch[1]} / ${ofMatch[2]} 轮`;
    const imgMatch = t.match(/^(\d+)\s+image\s+attachments?$/i);
    if (imgMatch) return `${imgMatch[1]} 张图片附件`;
    const attMatch = t.match(/^(\d+)\s+(?:file\s+)?attachments?$/i);
    if (attMatch) return `${attMatch[1]} 个附件`;
    const resetsMatch = t.match(/^Resets?\s+in\s+(.+)$/i);
    if (resetsMatch) {
      let rest = resetsMatch[1].trim();
      rest = rest
        .replace(/(\d+)\s*d(?:ays?)?/gi, "$1 天")
        .replace(/(\d+)\s*h(?:ours?|rs?)?/gi, "$1 小时")
        .replace(/(\d+)\s*m(?:in(?:utes?)?)?/gi, "$1 分钟")
        .replace(/\s+/g, " ")
        .trim();
      return `${rest}后重置`;
    }
    const up = translateRelativeAgoUnit(t);
    if (up) return up;
    if (/^Updated\s+just\s+now$/i.test(t)) return "刚刚更新";
    if (/^Updated\s+yesterday$/i.test(t)) return "昨天更新";
    const updMatch = t.match(/^Updated\s+(.+)$/i);
    if (updMatch) {
      let rest = updMatch[1].trim();
      rest = rest
        .replace(/^(\d+)\s*s(?:ec(?:ond)?s?)?\s*ago$/i, "$1 秒前")
        .replace(/^(\d+)\s*m(?:in(?:ute)?s?)?\s*ago$/i, "$1 分钟前")
        .replace(/^(\d+)\s*h(?:our)?s?\s*ago$/i, "$1 小时前")
        .replace(/^(\d+)\s*d(?:ay)?s?\s*ago$/i, "$1 天前")
        .replace(/^(\d+)\s*w(?:eek)?s?\s*ago$/i, "$1 周前")
        .replace(/^(\d+)\s*mo(?:nth)?s?\s*ago$/i, "$1 个月前");
      return `更新于 ${rest}`;
    }
    return "";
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
      const zhOn = typeof document !== "undefined" && (!window.__AG_LAST_PATCH_CTX__?.config?.language || window.__AG_LAST_PATCH_CTX__.config.language === "zh-CN");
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
        if (/查看用量|View usage|Gemini 4 Neon/i.test(txt)) continue;
        if (!/每周限额|5\s*小时限额|Weekly limit|5-?hour limit|后重置|Resets?\s+in/i.test(txt)) continue;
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
        if (zhOn && typeof document.createTreeWalker === "function") {
          const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode())) {
            const rawVal = tn.nodeValue || "";
            const trimmed = rawVal.trim();
            if (!trimmed) continue;
            const zh = translateDynamicPopoverText(trimmed);
            if (zh && trimmed !== zh) {
              const nextVal = rawVal.replace(trimmed, zh);
              if (tn.nodeValue !== nextVal) tn.nodeValue = nextVal;
            }
          }
        }
      }
    } catch {}
  }

  function decorateHostPopoversAndI18n() {
    if (!isSuiteActive() || !document.body) return;
    decorateUsageSubmenus();
    try {
      const activeSidebars = document.querySelectorAll('[data-nb-sidebar="1"]');
      for (let i = 0; i < activeSidebars.length; i++) syncSidebarDragVisuals(activeSidebars[i]);
      const zhOn = typeof document !== "undefined" && (!window.__AG_LAST_PATCH_CTX__?.config?.language || window.__AG_LAST_PATCH_CTX__.config.language === "zh-CN");
      if (zhOn) {
        const dict = window.__AG_PATCH_CTX__?.dict || window.__ag_i18n_dict || {};
        const phInputs = document.querySelectorAll('input[placeholder]:not([data-ag-no-i18n="1"])');
        for (let i = 0; i < phInputs.length; i++) {
          const inp = phInputs[i];
          if (inp.closest?.('[data-ag-no-i18n="1"], .prose, .markdown, [class*="chat-message"]')) continue;
          const ph = (inp.getAttribute("placeholder") || "").trim();
          const tr = ph && (dict[ph] || (ph === "Search settings" ? "搜索设置" : ""));
          if (typeof tr === "string" && tr && ph !== tr) {
            if (!inp.hasAttribute("data-ag-orig-placeholder")) inp.setAttribute("data-ag-orig-placeholder", ph);
            inp.setAttribute("placeholder", tr);
          }
        }
      }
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

        if (zhOn && typeof document.createTreeWalker === "function") {
          const walker = document.createTreeWalker(pop, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode())) {
            const rawVal = tn.nodeValue || "";
            const trimmed = rawVal.trim();
            if (!trimmed) continue;
            const zh = translateDynamicPopoverText(trimmed);
            if (zh && trimmed !== zh) {
              const nextVal = rawVal.replace(trimmed, zh);
              if (tn.nodeValue !== nextVal) tn.nodeValue = nextVal;
            }
          }
          // 兼容被拆分成多段内联 span 的纯文本提示 Tooltip
          if (
            kind === "tooltip" &&
            !pop.querySelector("button, a, input, textarea, [role='menuitem']")
          ) {
            const curNorm = (pop.textContent || "").replace(/\s+/g, " ").trim();
            if (curNorm && /[A-Za-z]{3}/.test(curNorm)) {
              const fullZh = translateDynamicPopoverText(curNorm);
              if (fullZh && fullZh !== curNorm) {
                pop.textContent = fullZh;
              }
            }
          }
          // 兼容将 "4" / " of " / "23" 拆成多个 span 的计数节点
          const splitLeaves = pop.querySelectorAll("span, div, p");
          for (let s = 0; s < splitLeaves.length; s++) {
            const lf = splitLeaves[s];
            if (!lf || lf.children.length > 3) continue;
            const leafTxt = (lf.textContent || "").replace(/\s+/g, " ").trim();
            if (!/^(\d+)\s+of\s+(\d+)$/i.test(leafTxt)) continue;
            const subW = document.createTreeWalker(lf, NodeFilter.SHOW_TEXT);
            let stn;
            while ((stn = subW.nextNode())) {
              const sv = stn.nodeValue || "";
              if (/^\s*of\s*$/i.test(sv)) stn.nodeValue = " / ";
            }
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
      if (todo.popover) decorateHostPopoversAndI18n();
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
    const SB_OBS_VER = "2.2.41-drag-v2";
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
      const sbObs = new MutationObserver((mutations) => {
        if (!isSuiteActive() || document.hidden) return;
        const areas = classifyHostMutations(mutations);
        if (!areas.sidebar && !areas.menu && !areas.popover) return;
        if (areas.menu) {
          window.__NB_QUOTA_UI__?.enhanceOpenModelMenu?.();
        }
        if (isIsolatedSidebar && areas.sidebar && areas.sidebarDirtyNodes.size > 0) {
          decorateSidebarIncremental(sidebarTarget, areas.sidebarDirtyNodes);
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
        attributeFilter: ["aria-current", "aria-expanded", "data-active", "data-selected", "data-state"]
      });
      window.__ag_sidebar_observer = sbObs;
      window.__ag_sidebar_obs_target = sidebarTarget;

      if (window.__ag_sidebar_scroll_timer) {
        clearTimeout(window.__ag_sidebar_scroll_timer);
        window.__ag_sidebar_scroll_timer = null;
      }
      if (window.__ag_sidebar_scroll_fn && window.__ag_sidebar_scroll_target) {
        try { window.__ag_sidebar_scroll_target.removeEventListener("scroll", window.__ag_sidebar_scroll_fn, true); } catch {}
      }
      window.__ag_sidebar_scroll_fn = null;
      window.__ag_sidebar_scroll_target = null;

      if (isIsolatedSidebar) {
        let scrollCheckRaf = 0;
        const onSidebarScroll = () => {
          if (!isSuiteActive() || document.hidden) return;
          if (sidebarTarget.getAttribute("data-nb-sb-scrolling") !== "1") {
            sidebarTarget.setAttribute("data-nb-sb-scrolling", "1");
          }
          if (window.__ag_sidebar_scroll_timer) clearTimeout(window.__ag_sidebar_scroll_timer);
          window.__ag_sidebar_scroll_timer = setTimeout(() => {
            window.__ag_sidebar_scroll_timer = null;
            if (sidebarTarget.isConnected && sidebarTarget.hasAttribute("data-nb-sb-scrolling")) {
              sidebarTarget.removeAttribute("data-nb-sb-scrolling");
            }
          }, 140);
          if (!scrollCheckRaf) {
            scrollCheckRaf = requestAnimationFrame(() => {
              scrollCheckRaf = 0;
              if (!isSuiteActive() || !sidebarTarget.isConnected) return;
              const pending = sidebarTarget.querySelectorAll('[data-testid="conversation-row-sidebar"]:not([data-nb-sb-role])');
              if (pending.length > 0) {
                decorateSidebarIncremental(sidebarTarget, new Set(pending));
              }
            });
          }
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
      const onPointerOver = (e) => {
        if (!isSuiteActive() || document.hidden) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target || target.closest?.('#antigravity\\.agentSidePanelInputBox, [data-mention-menu], .prose, .markdown, [class*="chat-message"]')) return;
        const now = Date.now();
        if (now - lastHoverTs < 180) return;
        lastHoverTs = now;
        const nearSidebar = Boolean(target.closest?.('[data-nb-sidebar="1"], aside, nav'));
        const wantSidebar = nearSidebar && now - lastHoverSidebarTs >= 600;
        if (wantSidebar) lastHoverSidebarTs = now;
        const hasPopoverPortal =
          document.body.children.length > 3 ||
          Boolean(document.querySelector('[role="tooltip"], [data-radix-popper-content-wrapper], [data-floating-ui-portal]'));
        if (!wantSidebar && !hasPopoverPortal) return;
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

      const onDragMoveSync = (e) => {
        if (!dragState.armed || !isSuiteActive()) return;
        const dx = Math.abs((e.clientX || 0) - dragState.startX);
        const dy = Math.abs((e.clientY || 0) - dragState.startY);
        dragState.lastY = e.clientY || 0;
        if (!dragState.dragging && (dx >= 5 || dy >= 5)) {
          dragState.dragging = true;
        }
        if (!dragState.dragging || dragState.rafId) return;
        dragState.rafId = requestAnimationFrame(() => {
          dragState.rafId = 0;
          if (!isSuiteActive() || !sidebarTarget.isConnected) return;
          syncSidebarDragVisuals(sidebarTarget, {
            pointerActive: dragState.dragging,
            pointerY: dragState.lastY,
            startRow: dragState.startRow
          });
        });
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
        window.__ag_sidebar_drag_move_fn = onDragMoveSync;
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
        if (!isSuiteActive()) return;
        const flushClean = () => {
          if (!isSuiteActive()) return;
          document.querySelectorAll('[data-nb-sidebar="1"]').forEach((sb) => syncSidebarDragVisuals(sb));
        };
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
      const onSidebarProjectContextMenu = (e) => {
        if (!isSuiteActive() || !isChineseModeActive()) return;
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        if (target.closest('input, textarea, [contenteditable="true"], [data-nb-sb-role="conv-row"]')) return;
        const projRow = target.closest('[data-nb-sidebar="1"] [data-nb-sb-role="project-row"]');
        if (!projRow) return;

        const projRect = projRow.getBoundingClientRect();
        const searchScopes = [projRow];
        if (projRow.parentElement && projRow.parentElement.getBoundingClientRect().height < 84) {
          searchScopes.push(projRow.parentElement);
        }

        let menuBtn = null;
        for (let s = 0; s < searchScopes.length && !menuBtn; s++) {
          const scope = searchScopes[s];
          const explicit = scope.querySelector(
            'button[aria-haspopup="menu"], button[aria-label*="More" i], button[aria-label*="options" i], button[aria-label*="更多"], button[title*="More" i], button[title*="更多"]'
          );
          if (explicit && explicit !== projRow && !explicit.closest('[data-nb-sb-role="conv-row"]')) {
            menuBtn = explicit;
            break;
          }
        }
        if (!menuBtn) {
          const iconBtns = [];
          for (let s = 0; s < searchScopes.length; s++) {
            const scope = searchScopes[s];
            const btns = scope.querySelectorAll("button, [role='button']");
            for (let b = 0; b < btns.length; b++) {
              const btn = btns[b];
              if (btn === projRow || btn.closest('[data-nb-sb-role="conv-row"]')) continue;
              const r = btn.getBoundingClientRect();
              if (r.width <= 0 || r.width > 38 || r.height <= 0 || r.height > 38) continue;
              if (r.bottom < projRect.top - 4 || r.top > projRect.bottom + 4) continue;
              const hint = `${btn.getAttribute("aria-label") || ""} ${btn.getAttribute("title") || ""}`;
              if (/\b(?:new|add|plus|create)\b|新建/i.test(hint)) continue;
              iconBtns.push({ btn, left: r.left });
            }
          }
          iconBtns.sort((a, b) => a.left - b.left);
          if (iconBtns.length >= 2) {
            menuBtn = iconBtns[0].btn;
          } else if (iconBtns.length === 1 && iconBtns[0].left >= projRect.left + projRect.width * 0.45) {
            menuBtn = iconBtns[0].btn;
          }
        }
        if (!menuBtn) return;

        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();

        try {
          menuBtn.dispatchEvent(
            new PointerEvent("pointerdown", {
              bubbles: true,
              cancelable: true,
              button: 0,
              ctrlKey: false,
              pointerType: "mouse"
            })
          );
        } catch {}
        try { menuBtn.click(); } catch {}
        scheduleDecorateSidebar({ sidebar: false, popover: false, menu: true });
      };
      document.addEventListener("contextmenu", onSidebarProjectContextMenu, true);
      window.__ag_sidebar_ctxmenu_fn = onSidebarProjectContextMenu;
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
  window.__ag_suite_host_tick_fn = () => {
    syncUiEffectsFromThemeVars();
    if (!isSuiteActive()) return;
    ensureCliButton();
    if (document.hidden) return;
    ensureComposerResponsiveObserver();
    ensureSidebarObserver();
    ensureChatStreamObserver();
    ensureChatLiveI18nObserver();
    ensureChatRouteHooks();
    if (!document.querySelector("[data-mention-menu]")) {
      const now = Date.now();
      const needsSidebar =
        now - lastSidebarTickAt >= 8000 ||
        Boolean(document.querySelector("aside:not([data-nb-sidebar=\"1\"])"));
      if (needsSidebar) {
        lastSidebarTickAt = now;
        decorateLeftSidebarDom();
        decorateChatStreamDom();
      }
      const hasFloatingUi = Boolean(
        document.querySelector('[role="menu"], [role="listbox"], [role="tooltip"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-nb-menu-surface]') ||
        document.body.children.length > 3
      );
      if (hasFloatingUi) {
        decorateHostPopoversAndI18n();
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
  decorateHostPopoversAndI18n();
  ensureSidebarObserver();
  ensureChatStreamObserver();
  ensureChatLiveI18nObserver();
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
})(typeof ctx !== "undefined" ? ctx : (typeof boot !== "undefined" ? boot : null));

// 5. 斜杠命令 (/) 与技能弹窗菜单全量汉化：格式化为「中文名 (英文名)」+ 中文描述
(function initSlashAndSkillLocalization() {
  const SLASH_SKILL_I18N = {
    // 核心系统斜杠命令
    "plan": { zhName: "计划", zhDesc: "在执行任务前仔细规划方案与步骤。" },
    "goal": { zhName: "目标", zhDesc: "持续深入运行，直至指定目标完全达成。" },
    "compact": { zhName: "压缩上下文", zhDesc: "立即压缩当前会话（总结历史记录以释放上下文窗口空间）。" },
    "schedule": { zhName: "定时任务", zhDesc: "按周期计划或作为一次性定时器运行指令。" },
    "browser": { zhName: "浏览器", zhDesc: "调用内置浏览器子代理执行网页交互与自动化任务。" },
    "grill-me": { zhName: "访谈对齐", zhDesc: "通过交互式提问访谈与您对齐方案设计细节。" },
    "teamwork": { zhName: "团队协作", zhDesc: "调用多智能体团队自主协作攻克大型复杂项目。" },
    "teamwork-preview": { zhName: "团队协作预览", zhDesc: "调用多智能体团队自主协作攻克大型复杂项目。" },
    "learn": { zhName: "经验反思", zhDesc: "总结近期成功经验或纠正内容，沉淀为可复用的技能或规则。" },
    "boost": { zhName: "深度增强", zhDesc: "调用 Boost 多智能体编排器处理高复杂度任务。" },
    "btw": { zhName: "顺便提问", zhDesc: "在不打断当前主对话流程的情况下快速穿插提问。" },

    // MCP 提示词命令
    "mcp:notion_notion:make-this-a-notion-database": { zhName: "转为 Notion 数据库", zhDesc: "将当前工作内容转换为可追踪的 Notion 数据库。" },
    "mcp:notion_notion:make-this-a-notion-page": { zhName: "转为 Notion 页面", zhDesc: "将当前工作内容保存为持久化的 Notion 文档页面。" },
    "mcp:figma_figma:create_design_system_rules": { zhName: "生成 Figma 设计系统规则", zhDesc: "为当前代码仓库生成 Figma 设计系统对接规则提示词。" },

    // Antigravity 内置核心技能与扩展技能
    "gravity-theme": { zhName: "引力中枢控制", zhDesc: "控制、检查与配置 Antigravity 引力中枢（Google Gemini 流光主题、中英双语与斜杠汉化、零遮挡一体式遥测舱、多账号自动切号与防幻觉护栏）。", custom: true },
    "gravity-vault": { zhName: "引力文库", zhDesc: "打开引力文库侧边栏管理会话交付物与项目文档，支持右侧分栏直开、一键复制 @引用、批量操作、收藏防压缩与按日归档。", custom: true },
    "nebula-theme": { zhName: "引力中枢控制", zhDesc: "控制、检查与配置 Antigravity 引力中枢（Google Gemini 流光主题、中英双语与斜杠汉化、零遮挡一体式遥测舱、多账号自动切号与防幻觉护栏）。", custom: true },
    "agy-customizations": { zhName: "自定义系统指南", zhDesc: "Antigravity 自定义系统完整指南：涵盖技能、规则、插件、钩子与 MCP 服务的创建与加载优先级。" },
    "antigravity-guide": { zhName: "官方使用指南", zhDesc: "Google Antigravity (AGY) 综合指南与快速参考，涵盖 agy CLI、IDE、SDK、斜杠命令、快捷键与扩展配置。" },
    "aura-theme": { zhName: "引力中枢控制", zhDesc: "控制、检查与配置 Antigravity 引力中枢（Google Gemini 流光主题、字体排版、中英双语、一体式遥测舱、CDP 热重载与 API）。", custom: true },
    "automation": { zhName: "自动化任务向导", zhDesc: "交互式设计并创建后台定时自动化任务（也可通过 /automation 命令触发）。" },
    "conversations": { zhName: "会话管理", zhDesc: "通过本地接口编程管理 Antigravity 会话：新建、列表、读取状态、重命名、归档、置顶、星标、分组或删除会话。" },
    "file-launcher": { zhName: "引力文库", zhDesc: "打开引力文库侧边栏管理会话交付物与项目文档，支持右侧分栏直开、一键复制 @引用与按日归档。" },
    "generative_ui": { zhName: "生成式交互界面", zhDesc: "在聊天内联或独立制品中渲染富交互 HTML 组件（图表、数据可视化、交互控件与教学演示）。" },
    "google-antigravity-sdk": { zhName: "Antigravity SDK 开发", zhDesc: "使用 Google Antigravity (AGY) SDK 设计、实现和调试自主 AI 智能体与多智能体系统。" },
    "mcp-app-development": { zhName: "MCP 交互应用开发", zhDesc: "为 Antigravity 构建、打包和调试可在对话或侧边栏渲染交互界面的 MCP Server 应用。" },
    "migrate-agent-settings": { zhName: "迁移智能体配置", zhDesc: "将其他编程助手（Claude Code、Codex、Cursor、Gemini CLI）的 MCP、技能、命令与规则一键迁移为 Antigravity 插件。" },
    "migrate-workflows": { zhName: "迁移旧版工作流", zhDesc: "将全局或工作区中的旧版 Workflows 自动迁移为现代 Skills（生成 SKILL.md 并安全归档旧文件）。" },
    "plugin": { zhName: "插件管理与开发", zhDesc: "管理与创建插件（将技能、子代理、规则、MCP 与钩子打包为独立单元进行安装、启用或停用）。" },
    "run-workflow": { zhName: "运行多智能体工作流", zhDesc: "编写并运行 Python 动态工作流脚本（使用 agent、parallel、pipeline、phase 编排多智能体并发与流水线任务）。" },
    "swarm": { zhName: "多智能体集群", zhDesc: "（预览 / 高额度消耗）启动多智能体集群：多个智能体在各自会话中并行工作，并通过共享看板协同完成任务。" },
    "swarm_monitor": { zhName: "集群状态监控", zhDesc: "专用于 Swarm 集群监控节点：定时检查集群是否停滞并唤醒对应成员解除阻塞。" },
    "swarm_pane": { zhName: "集群总览面板", zhDesc: "专用于 Swarm 集群协调器：维护集群目标、工作分组与截图时间线概览面板。" },
    "ui-plugin-navigation": { zhName: "UI 扩展面板导航", zhDesc: "发现与当前任务相关的 UI 扩展面板，并在对话中生成一键打开右侧面板的快捷胶囊链接。" },

    // 用户自定义工程研发技能（带 ★ 专属标识）
    "plan-task": { zhName: "任务拆解规划", zhDesc: "将业务需求拆成范围、状态、接口、数据和可验收步骤；用于需求设计和实施计划。", custom: true },
    "develop-feature": { zhName: "业务功能开发", zhDesc: "实现 Java、Vue 或小程序业务功能并完成相关验证；不用于只读故障诊断。", custom: true },
    "diagnose-issue": { zhName: "故障诊断定位", zhDesc: "依据报错、日志、截图或链路证据定位已发生故障，再验证修复。", custom: true },
    "change-database": { zhName: "数据库变更设计", zhDesc: "设计或修改表、SQL、存储过程及报表，验证历史数据兼容和恢复路径。", custom: true },
    "change-local-config": { zhName: "本机配置安全修改", zhDesc: "修改安装器、本机配置或可恢复的桌面定制流程，保护配置、进程和恢复能力。", custom: true },
    "refine-ui": { zhName: "界面与交互优化", zhDesc: "基于现有页面或截图完成 UI 优化、App 换皮及移动端浮层选择。", custom: true },
    "security-audit": { zhName: "白盒安全审计", zhDesc: "基于证据链与独立交叉证伪机制，对代码库、API、云架构与 AI/LLM 系统执行白盒安全审计、漏洞挖掘与可信验证。", custom: true },
    "verify-delivery": { zhName: "交付验收核验", zhDesc: "对完成的变更执行相关检查、恢复演练及交付证据核验；区分本地完成与远端发布。", custom: true },
    "go-backend-pro": { zhName: "Go 后端开发专家", zhDesc: "适用于 Go 语言后端开发（Gin API、GORM 数据操作、Goroutine 并发、Channel 与错误处理）。", custom: true },
    "spring-boot-developer": { zhName: "Spring Boot 开发专家", zhDesc: "适用于 Java / Spring Boot / MyBatis-Plus 业务开发（后端接口、CRUD、实体建模、Service 逻辑与数据库操作）。", custom: true },
    "vue3-element-expert": { zhName: "Vue3 前端开发专家", zhDesc: "适用于 Vue3 前端开发（SFC 单文件组件、页面重构、Pinia 状态管理、Element Plus / Ant Design Vue 表单表格）。", custom: true },

    // Chrome DevTools & Web 调试技能
    "a11y-debugging": { zhName: "无障碍调试审计", zhDesc: "使用 Chrome DevTools MCP 进行无障碍（a11y）调试与审计（语义化 HTML、ARIA 标签、焦点状态、键盘导航与对比度）。" },
    "chrome-devtools": { zhName: "Chrome 开发者工具", zhDesc: "通过 Chrome DevTools MCP 进行网页调试、故障排查、浏览器交互自动化、性能分析与网络请求检查。" },
    "chrome-extensions": { zhName: "Chrome 扩展开发", zhDesc: "遵循 Manifest V3 最佳实践构建、调试与发布 Chrome 浏览器扩展程序。" },
    "cookie-debugging": { zhName: "Cookie 与会话调试", zhDesc: "使用 Chrome DevTools MCP 检查和调试 Cookie、会话状态、401/403 认证问题及 SameSite 合规性。" },
    "debug-optimize-lcp": { zhName: "LCP 加载性能优化", zhDesc: "使用 Chrome DevTools MCP 诊断并优化最大内容绘制（LCP）、首屏加载速度与核心 Web 指标（CWV）。" },
    "memory-leak-debugging": { zhName: "内存泄漏诊断", zhDesc: "使用 Chrome DevTools MCP 内存快照工具诊断并解决 JavaScript / Node.js 应用的高内存占用与内存泄漏。" },
    "modern-web-guidance": { zhName: "现代 Web 开发指南", zhDesc: "检索现代 Web 开发（HTML/CSS 与客户端 JS）最新标准与最佳实践，避免使用过时 API。" },
    "troubleshooting": { zhName: "DevTools 连接排障", zhDesc: "排查并解决 Chrome DevTools MCP 的页面连接、目标实例及服务初始化失败问题。" },

    // Canva 设计技能
    "canva-brand-check": { zhName: "Canva 品牌规范检查", zhDesc: "对照品牌工具包检查 Canva 设计稿，报告偏离品牌色板、字体、Logo 使用规范及文案语调之处（只读不改稿）。" },
    "canva-bulk-create": { zhName: "Canva 批量生成设计", zhDesc: "基于带自动填充字段的品牌模板与表格数据（CSV、JSON 或表格），按行批量生成 Canva 设计稿。" },
    "canva-cli": { zhName: "Canva 命令行工具", zhDesc: "使用 Canva CLI (canva api) 在本地脚本中直接操作 Canva 设计稿、文件夹、素材与导出任务。" },
    "canva-design-feedback": { zhName: "Canva 设计评审反馈", zhDesc: "审阅 Canva 设计稿并提供视觉层级、文案传达、排版间距、一致性、可读性与无障碍方面的结构化改进建议。" },
    "canva-edit-design": { zhName: "Canva 编辑设计稿", zhDesc: "编辑现有 Canva 设计稿：修改文本、替换/增删图片视频、调整字号字重颜色对齐、移动缩放元素及更新标题。" },
    "canva-implement-feedback": { zhName: "Canva 落实评审意见", zhDesc: "读取 Canva 设计稿中的所有评论线程，汇总审阅诉求并直接执行明确修改，同时标记需人工决策的事项。" },
    "canva-resize-for-social-media": { zhName: "Canva 社媒多尺寸适配", zhDesc: "将现有 Canva 设计稿批量适配并生成多平台社交媒体尺寸变体（TikTok、Instagram、小红书/微信/YouTube 等）。" },

    // Figma 设计与代码协同技能
    "figma-3d-transforms": { zhName: "Figma 3D 变换效果", zhDesc: "在 Figma 中添加或编辑 3D 变换（景深、透视、Z 轴旋转、倾斜、等轴测及视差卡片效果）。" },
    "figma-code-connect": { zhName: "Figma 代码连接映射", zhDesc: "创建并维护 Figma Code Connect 映射模板文件（.figma.ts / .figma.js），将设计组件与代码片段关联。" },
    "figma-code-workflows": { zhName: "Figma 代码导入工作流", zhDesc: "将本地 HTML 或项目代码导入 Figma，选择可编辑设计画框、可运行代码图层或独立 Make 文件并修复预览。" },
    "figma-create-new-file": { zhName: "Figma 新建设计文件", zhDesc: "在创建新的 Figma Design、FigJam 或 Slides 文件前必须加载的前置技能。" },
    "figma-design-to-code": { zhName: "Figma 设计稿转代码", zhDesc: "将 Figma 设计稿还原为高质量前端代码的必选前置技能（调用 get_design_context 前必须加载）。" },
    "figma-generate-design": { zhName: "Figma 生成页面设计", zhDesc: "将现有应用页面、视图或多区块布局转换为使用设计系统 Token 组装的 Figma 页面与组件。" },
    "figma-generate-diagram": { zhName: "Figma 生成架构图表", zhDesc: "在 FigJam 中生成流程图、架构图、时序图、ER 图、状态机或甘特图的必选前置技能。" },
    "figma-generate-library": { zhName: "Figma 构建设计系统库", zhDesc: "从代码库构建或更新 Figma 专业级设计系统（变量 Token、组件变体集、深浅主题与基础规范）。" },
    "figma-generative-plugins": { zhName: "Figma 生成式插件开发", zhDesc: "创建、编写、修复或扩展可复用的生成式 Figma 插件（调用 create/update_generative_plugin 前必读）。" },
    "figma-implement-motion": { zhName: "Figma 动效转代码", zhDesc: "将 Figma 中的微交互与动画过渡还原为生产级前端动效代码。" },
    "figma-shaders": { zhName: "Figma 着色器特效", zhDesc: "在 Figma 中创建、修改或迭代自定义 Shader 着色器特效与程序化纹理填充。" },
    "figma-spec": { zhName: "Figma 产品规格文档", zhDesc: "在 Figma 独立规格文档或内嵌规格中创建、阅读、编辑和评审 PRD、设计简报与 RFC 技术文档。" },
    "figma-swiftui": { zhName: "Figma 与 SwiftUI 互转", zhDesc: "支持 Figma 设计稿转 iOS/iPad SwiftUI 代码，或将 SwiftUI 视图与 Token 反向同步回 Figma 文件。" },
    "figma-use": { zhName: "Figma 插件脚本执行", zhDesc: "调用 use_figma 在 Figma 文件上下文中执行 JS 读写操作（创建修改节点、绑定变量、构建组件变体）的必选前置技能。" },
    "figma-use-figjam": { zhName: "FigJam 白板操作", zhDesc: "在 FigJam 白板环境中使用 use_figma 工具创建与编排白板节点。" },
    "figma-use-motion": { zhName: "Figma 动效关键帧编排", zhDesc: "通过 use_figma 为 Figma 节点添加、编辑和检查关键帧动画、缓动曲线与时间轴时长。" },
    "figma-use-slides": { zhName: "Figma 幻灯片编排", zhDesc: "在 Figma Slides 演示文稿环境中使用 use_figma 工具创建与编辑幻灯片。" },

    // Mobbin 移动端/网页 UI 参考技能
    "best-practices": { zhName: "Mobbin 最佳实践", zhDesc: "说明 Mobbin 的能力边界及各技能协作方式，在进行 UI 设计参考检索前优先读取。" },
    "plain-writing": { zhName: "平实界面文案写作", zhDesc: "让 Mobbin 生成的设计分析报告像真人撰写一样平实自然，去除 AI 腔调、夸张修饰与套路化排比。" },
    "redesign-screen": { zhName: "界面重设计方案", zhDesc: "参考 Mobbin 上真实上线产品的交互模式重新设计现有页面，保留原有设计系统并输出前后对比图与分析报告。" },
    "search": { zhName: "Mobbin 界面检索优化", zhDesc: "在调用 search_screens / search_flows / search_sections 前优化检索词与筛选模式以获取更精准的 UI 参考。" },

    // Notion 知识库与项目管理技能
    "notion-build-my-engineering-wiki": { zhName: "构建 Notion 工程百科", zhDesc: "整合技术文档、项目上下文与聊天记录，在 Notion 中搭建结构化的工程团队知识库首页。" },
    "notion-create-my-team-handbook": { zhName: "创建 Notion 团队手册", zhDesc: "将分散的流程制度与团队文档整理为易于检索、权责清晰的 Notion 团队手册。" },
    "notion-database-designer": { zhName: "Notion 数据库设计", zhDesc: "将零散笔记与周期性工作转化为字段与视图合理的 Notion 任务/内容追踪数据库。" },
    "notion-knowledge-capture": { zhName: "Notion 知识沉淀", zhDesc: "将对话记录与笔记沉淀为 Notion 百科页面、操作指南、FAQ、决策记录（ADR）或复盘文档。" },
    "notion-meeting-prep": { zhName: "Notion 会议筹备", zhDesc: "结合 Notion 上下文与相关调研准备会议议程、内部预读材料与决策简报。" },
    "notion-organize-my-semester": { zhName: "Notion 学期课程整理", zhDesc: "根据课程大纲、讲义笔记与作业安排，在 Notion 中规划整学期的学习与待办事项。" },
    "notion-plan-marketing-campaigns": { zhName: "Notion 营销活动策划", zhDesc: "在 Notion 中统一组织营销活动简报、内容创意、排期日历与制作进度。" },
    "notion-research-documentation": { zhName: "Notion 跨源调研报告", zhDesc: "跨 Notion 工作区检索并核对资料，结合外部调研汇总为带引用出处的简报、对比分析或研究报告。" },
    "notion-set-up-my-project": { zhName: "Notion 项目空间搭建", zhDesc: "创建包含任务、文档与会议记录的 Notion 项目主页，并协助关联团队与项目数据库。" },
    "notion-setup": { zhName: "Notion 智能体初始化", zhDesc: "配置 Notion 工作区连接，使智能体能够记住您的偏好、定位常用文档并接续上次工作。" },
    "notion-spec-to-implementation": { zhName: "Notion 规格转实施计划", zhDesc: "将 Notion 产品或技术规格文档拆解为实施计划、关联任务列表，并基于证据持续更新开发进度。" },
    "notion-weekly-project-digest": { zhName: "Notion 项目周报生成", zhDesc: "对比报告周期内的任务变更、关键决策与阻塞项，生成有据可查的 Notion 项目或团队周报。" },

    // InVideo 视频生成与剪辑技能
    "invideo": { zhName: "InVideo 视频剪辑制作", zhDesc: "在可视化时间轴上制作、剪辑、拼接、配字幕与调色（适用于宣传片、产品发布、解说视频与短视频）。" },
    "invideo-generate": { zhName: "InVideo 多模态素材生成", zhDesc: "为 InVideo 视频生成 AI 图像、视频片段、旁白配音、背景音乐、音效与 3D 素材。" },
    "invideo-media": { zhName: "InVideo 媒体素材管理", zhDesc: "检索与管理上传素材、正版图库视频音乐，并处理配音、音效、降噪与多语种配音。" },
    "invideo-pipeline": { zhName: "InVideo 批量自动化管线", zhDesc: "支持从 CSV 批量生成多支视频、JSON 幂等调用、CI 集成及多智能体协同剪辑同一项目。" },
    "invideo-timeline": { zhName: "InVideo 时间轴深度控制", zhDesc: "精细控制时间轴帧计算、多轨道图层、关键帧动画、变速曲线、LUT 调色、着色器特效与音频闪避。" },
    "higgsfield-to-invideo": { zhName: "Higgsfield 片段转成片", zhDesc: "将 Higgsfield 生成的视频片段按序拼接，添加字幕与配乐并导出成品视频。" },
    "hyperframes-to-invideo": { zhName: "HyperFrames 转成片", zhDesc: "将 HyperFrames 合成渲染为 MP4 并上传至 InVideo 完成剪辑、字幕、配乐与导出。" },
    "magnific-to-invideo": { zhName: "Magnific 片段转成片", zhDesc: "将 Magnific 生成的片段在 InVideo 中按序剪辑、配字幕与音乐并导出成片。" },
    "openedit-to-invideo": { zhName: "OpenEdit 方案转成片", zhDesc: "将 OpenEdit 剪辑方案渲染上传至 InVideo，完成精剪、字幕、配乐与导出。" },
    "remotion-to-invideo": { zhName: "Remotion 动画转成片", zhDesc: "将 Remotion 代码动画渲染为 MP4 上传至 InVideo，添加字幕与配乐后导出成片。" },
    "runway-to-invideo": { zhName: "Runway 片段转成片", zhDesc: "将 Runway 生成的视频片段在 InVideo 中拼接、添加字幕和音乐并导出成片。" },

    // Dart & Flutter 研发技能
    "dart-add-unit-test": { zhName: "Dart 编写单元测试", zhDesc: "使用 package:test 为函数、方法和类编写与组织单元测试，确保逻辑正确且无回归缺陷。" },
    "dart-build-cli-app": { zhName: "Dart 构建命令行工具", zhDesc: "使用 package:args 构建 Dart CLI 命令行应用的架构规范、入口结构、退出码、流路由与子进程管理。" },
    "dart-collect-coverage": { zhName: "Dart 测试覆盖率采集", zhDesc: "使用 coverage 包采集 Dart 代码测试覆盖率并生成 LCOV 报告。" },
    "dart-fix-runtime-errors": { zhName: "Dart 修复运行时错误", zhDesc: "结合 get_runtime_errors 与 LSP 获取活动堆栈、定位故障行、应用修复并通过热重载验证。" },
    "dart-generate-test-mocks": { zhName: "Dart 生成测试 Mock", zhDesc: "使用 package:mockito 与 build_runner 为外部依赖（API 或数据库）定义并生成 Mock 对象。" },
    "dart-migrate-to-checks-package": { zhName: "Dart 迁移至 checks 断言", zhDesc: "将测试代码中 package:matcher 的 expect 断言迁移至现代化的 package:checks。" },
    "dart-resolve-package-conflicts": { zhName: "Dart 解决依赖版本冲突", zhDesc: "当 pub get 因包版本不兼容失败时，诊断并解决依赖冲突的标准工作流。" },
    "dart-run-static-analysis": { zhName: "Dart 静态代码分析", zhDesc: "运行 dart analyze 识别警告与错误，并使用 dart fix --apply 自动修复规范问题。" },
    "dart-setup-ffi-assets": { zhName: "Dart 配置 FFI 原生库", zhDesc: "通过 Dart Native Assets 钩子系统（build.dart / link.dart）编译并打包 C/C++ 动态或静态库。" },
    "dart-use-doc-examples": { zhName: "Dart 文档注入代码示例", zhDesc: "使用 {@example} 指令将外部代码示例注入 Dartdoc，并通过 #region 标签过滤展示片段。" },
    "dart-use-ffigen": { zhName: "Dart 自动生成 FFI 绑定", zhDesc: "使用 package:ffigen 自动生成 C / Objective-C / Swift 的 FFI 绑定，替代手写 dart:ffi。" },
    "dart-use-path-package": { zhName: "Dart 跨平台路径处理", zhDesc: "使用 package:path 与 package:file 安全地进行跨平台文件路径拼接、拆分与扩展名提取。" },
    "dart-use-pattern-matching": { zhName: "Dart 3 模式匹配与解构", zhDesc: "地道运用 Dart 3 模式匹配、switch 表达式与解构来校验数据结构、处理密封类并简化控制流。" },
    "dart-use-primary-constructors": { zhName: "Dart 主构造函数语法", zhDesc: "编写与迁移符合 Dart 新规范的主构造函数（Primary Constructors）与简写初始化语法。" },
    "dart-write-documentation": { zhName: "Dart 编写 API 文档注释", zhDesc: "遵循 Effective Dart 规范为库、类、方法与变量编写高质量的 /// API 文档注释。" },
    "flutter-add-integration-test": { zhName: "Flutter 添加集成测试", zhDesc: "配置 Flutter Driver 并利用 integration_test 包将 UI 交互操作转化为持久化集成测试。" },
    "flutter-add-widget-preview": { zhName: "Flutter 添加组件预览", zhDesc: "使用 previews.dart 系统为新建或修改的 UI 组件添加交互式 Widget 预览。" },
    "flutter-add-widget-test": { zhName: "Flutter 添加组件测试", zhDesc: "使用 WidgetTester 实现组件级测试，验证 UI 渲染与点击、滚动、输入等用户交互。" },
    "flutter-apply-architecture-best-practices": { zhName: "Flutter 分层架构实践", zhDesc: "采用推荐的 UI / Logic / Data 分层架构组织或重构 Flutter 应用以提升可扩展性。" },
    "flutter-build-responsive-layout": { zhName: "Flutter 响应式布局", zhDesc: "使用 LayoutBuilder、MediaQuery 或 Expanded/Flexible 构建同时适配手机、平板与桌面的响应式界面。" },
    "flutter-fix-layout-issues": { zhName: "Flutter 修复布局溢出", zhDesc: "使用 Dart 与 Flutter MCP 工具诊断并修复 RenderFlex overflowed 及无界约束等布局错误。" },
    "flutter-implement-json-serialization": { zhName: "Flutter JSON 序列化", zhDesc: "使用 dart:convert 为模型类规范实现 fromJson 与 toJson 序列化方法。" },
    "flutter-setup-declarative-routing": { zhName: "Flutter 声明式路由配置", zhDesc: "使用 go_router 配置 MaterialApp.router，支持深度链接与 Web 浏览器历史导航。" },
    "flutter-setup-localization": { zhName: "Flutter 国际化多语言配置", zhDesc: "配置 flutter_localizations 与 intl 依赖、启用代码生成并创建 l10n.yaml 多语言配置。" },
    "flutter-use-http-package": { zhName: "Flutter HTTP 网络请求", zhDesc: "使用 http 包规范执行 GET、POST、PUT、DELETE 等 REST API 网络请求。" },
    "xcode-project-setup": { zhName: "Xcode 项目依赖配置", zhDesc: "安全修改 iOS Xcode 项目 (.pbxproj) 以添加 Swift Packages 依赖并链接源文件。" },

    // Firebase 研发与安全规则技能
    "extension-to-functions-codebase": { zhName: "Firebase 扩展转云函数", zhDesc: "将已安装的 Firebase Extension 转换为独立的 Cloud Functions 代码库或可发布的 npm 包。" },
    "firebase-ai-logic-basics": { zhName: "Firebase AI 逻辑集成", zhDesc: "在 Web 应用中集成 Firebase AI Logic（Gemini API），涵盖配置、多模态推理、结构化输出与安全防护。" },
    "firebase-app-hosting-basics": { zhName: "Firebase 全栈应用托管", zhDesc: "使用 Firebase App Hosting 部署和管理带服务端渲染（SSR）的 Next.js / Angular 全栈 Web 应用。" },
    "firebase-auth-basics": { zhName: "Firebase 身份认证配置", zhDesc: "配置与使用 Firebase Authentication 实现用户登录、账号管理及基于认证规则的数据访问控制。" },
    "firebase-basics": { zhName: "Firebase CLI 基础配置", zhDesc: "Firebase CLI 安装、版本检查、账号登录、项目创建与切换（firebase use）以及应用配置文件下载。" },
    "firebase-crashlytics": { zhName: "Firebase 崩溃监控集成", zhDesc: "在应用中配置和集成 Firebase Crashlytics SDK 以实现崩溃报告采集与诊断。" },
    "firebase-data-connect": { zhName: "Firebase PostgreSQL 数据连接", zhDesc: "构建与部署基于 PostgreSQL 的 Firebase Data Connect 后端（表结构设计、授权查询变更与类型安全 SDK 生成）。" },
    "firebase-firestore": { zhName: "Firestore 数据库开发", zhDesc: "配置、管理与查询 Cloud Firestore 数据库（数据建模、安全规则、索引配置及多端 SDK 集成）。" },
    "firebase-hosting-basics": { zhName: "Firebase 静态网站托管", zhDesc: "部署与配置经典 Firebase Hosting（静态站点、SPA 单页应用、自定义域名、重定向重写与预览通道）。" },
    "firebase-remote-config-basics": { zhName: "Firebase 远程配置与开关", zhDesc: "管理 Firebase Remote Config 模板、特性开关、端侧默认值、fetchAndActivate 及实时监听。" },
    "firebase-security-rules-auditor": { zhName: "Firebase 安全规则审计", zhDesc: "审计 Firestore 与 Cloud Storage 安全规则中的越权漏洞、角色绕过、资源耗尽、类型校验与所有权检查缺陷。" },
    "firestore-rules-creation": { zhName: "Firestore 安全规则编写", zhDesc: "设计、编写、重构并加固生产级 Cloud Firestore 安全规则（firestore.rules）。" },

    // Gemini API & Google Maps 技能
    "gemini-api-cli": { zhName: "Gemini API 命令行工具", zhDesc: "在终端通过 gemini-api 调用 Gemini 接口进行图片/语音/音乐/视频生成、YouTube 与文件分析、音视频转写及深度研究。" },
    "gemini-api-dev": { zhName: "Gemini API 应用开发", zhDesc: "使用官方 google-genai (Python) 与 @google/genai (TS/JS) SDK 开发文本、多模态、图像视频语音生成、函数调用与结构化输出。" },
    "gemini-live-api-dev": { zhName: "Gemini Live 实时双向流开发", zhDesc: "使用 Gemini 3.8 Live API 构建基于 WebSocket 的低延迟实时音视频与文本双向流应用（含 VAD、后台推理与实时转录翻译）。" },
    "gemini-omni-flash-api": { zhName: "Gemini Omni 视频生成与编辑", zhDesc: "使用 Gemini Omni 1.2 Flash 进行生成式视频编辑、文生视频、图生视频、首尾帧过渡与视频延展。" },
    "genie-4-live-world": { zhName: "Genie 4 实时交互世界模拟", zhDesc: "使用 Genie 4 通过 Live Interactions API 构建实时交互式 3D 世界生成与物理模拟应用。" },
    "google-maps-platform": { zhName: "Google 地图平台开发", zhDesc: "使用 Google Maps Platform API 与 SDK 构建地图渲染、地点检索、地理编码、路线规划、3D 街景与环境数据功能。" },

    // Google Cloud / BigQuery / Data Agent Kit 技能
    "accidental-data-loss-prevention": { zhName: "防数据误删安全护栏", zhDesc: "在执行任何可能导致不可逆数据丢失的 SQL（DROP/TRUNCATE）、云存储删除或基础设施销毁前，强制暂停并获取用户明确授权。" },
    "bigquery-ai-ml": { zhName: "BigQuery AI 与机器学习", zhDesc: "利用 BigQuery 内置机器学习与生成式 AI 进行时序预测、异常检测、向量语义检索、文本分类摘要与因果分析。" },
    "bigquery-bigframes": { zhName: "BigQuery DataFrames (Python)", zhDesc: "使用 BigQuery DataFrames (BigFrames) 编写 Python 数据处理、分析与机器学习代码。" },
    "bigquery-data-transfer-service": { zhName: "BigQuery 数据传输服务 (DTS)", zhDesc: "发现并检查 BigQuery 数据传输服务（DTS）配置，识别现有数据接入管道并提取传输元数据。" },
    "bigquery-graph-author": { zhName: "BigQuery 属性图建模", zhDesc: "从数据表或模型文档构建 BigQuery 属性图（CREATE PROPERTY GRAPH DDL、关系校验与语义度量定义）。" },
    "bigquery-graph-query": { zhName: "BigQuery 图数据库查询 (GQL)", zhDesc: "使用原生 GQL（图查询语言）、多跳路径、GRAPH_TABLE 与向量混合检索查询 BigQuery 属性图。" },
    "bigquery-observability": { zhName: "BigQuery 可观测性与监控", zhDesc: "通过 INFORMATION_SCHEMA、Cloud Monitoring 与 REST API 检索 BigQuery 槽位争用、作业并发、队列延迟与计费遥测。" },
    "bigquery-optimization": { zhName: "BigQuery 性能与成本优化", zhDesc: "优化 BigQuery 容量规划、表分区与聚簇设计、SQL/MERGE 查询性能、物化视图与 BI Engine 加速。" },
    "bigquery-troubleshooting": { zhName: "BigQuery 故障与慢查询排障", zhDesc: "对失败、卡慢或高成本的 BigQuery 作业进行执行图瓶颈定位与根因分析（RCA）。" },
    "bigtable-basics": { zhName: "Bigtable 实例与表设计", zhDesc: "创建 Bigtable 实例与表、设计高性能行键与列族、编写查询代码并诊断热点（Hotspotting）性能问题。" },
    "building-data-apps": { zhName: "构建现代数据看板应用", zhDesc: "构建现代化数据应用、可视化监控看板与交互式分析报表。" },
    "cloud-databases-onboarding": { zhName: "Google Cloud 数据库选型向导", zhDesc: "评估业务数据库需求，基于选型矩阵推荐最匹配的 Google Cloud 数据库产品或迁移目标并协助创建实例。" },
    "curate-context": { zhName: "知识目录上下文编排", zhDesc: "使用 kcmd 创建、导入、编辑、修复或发布适用于 BigQuery/Spanner/Cloud SQL 的 Open Knowledge Format (OKF) 知识目录上下文集。" },
    "dak-setup": { zhName: "Data Agent Kit 初始化配置", zhDesc: "检查 gcloud 与 ADC 凭据，收集 GCP 项目 ID、区域与服务并运行 dak-setup 完成数据智能体套件配置。" },
    "data-autocleaning": { zhName: "数据自动清洗与标准化", zhDesc: "面向 Dataform / dbt / BigQuery 管道的自动化数据质量校验、Schema 映射与数据清洗转换。" },
    "dataform-bigquery": { zhName: "Dataform SQLX 数据管道", zhDesc: "为 BigQuery ELT 编写规范高效的 Dataform SQLX 数据转换管道、源声明与工作流配置。" },
    "dbt-bigquery": { zhName: "dbt BigQuery 数据建模", zhDesc: "创建、修改与优化面向 BigQuery 的 dbt 数据模型、SQL 转换与项目配置。" },
    "discover-assets": { zhName: "GCP 数据资产发现与检索", zhDesc: "在 Google Cloud 中搜索与检查数据资产、表结构 Schema、元数据及数据治理策略。" },
    "enforcing-resource-attribution": { zhName: "CLI 资源标签归属强制", zhDesc: "在通过 run_command 执行 bq 或 gcloud 命令时自动确保携带合规的资源归属标签。" },
    "federate-lakehouse-catalog": { zhName: "数据湖仓联邦目录配置", zhDesc: "将 Google Cloud Lakehouse 联邦目录连接至外部 Iceberg REST 目录（如 Databricks Unity、AWS Glue）以供 BigQuery/Spark 查询。" },
    "gcp-composer-troubleshooting": { zhName: "Cloud Composer (Airflow) 排障", zhDesc: "对 Cloud Composer (Apache Airflow) 中失败的编排管道与 DAG 执行根因分析（RCA）并生成修复方案。" },
    "gcp-data-pipelines": { zhName: "GCP 数据管道总入口", zhDesc: "在 Google Cloud 上构建、管理与编排数据管道（dbt、Dataflow、Dataform、Spark、DTS 与 Cloud Composer）的导航入口。" },
    "gcp-dataflow": { zhName: "Cloud Dataflow (Beam) 管道", zhDesc: "编写、打包、运行与排查 Dataflow 上的 Apache Beam 流批一体数据管道及 Flex Templates。" },
    "gcp-managed-airflow-dag-authoring": { zhName: "Airflow DAG 编写与校验", zhDesc: "面向 Cloud Composer (MSAA) 的 Apache Airflow 2/3 DAG 编写规范、环境发现与本地/远程校验流程。" },
    "gcp-managed-airflow-migrations": { zhName: "Airflow 版本升级迁移", zhDesc: "指导将 Cloud Composer 中的 Airflow DAG 平滑迁移至 Airflow 2.11.1 或 Airflow 3，自动扫描破坏性变更。" },
    "gcp-managed-airflow-recommendations": { zhName: "Cloud Composer 调优建议", zhDesc: "提供 Cloud Composer (Airflow) 环境配置、弹性扩缩容、防组件重启与系统健康度分析的最佳实践。" },
    "gcp-managed-spark-upgrades": { zhName: "GCP Spark 运行时版本升级", zhDesc: "将 Google Cloud Managed Spark (Dataproc) 集群与 Serverless 作业升级至新版本，包含静态兼容性分析与代码改造。" },
    "gcp-pipeline-orchestration": { zhName: "Composer 多源数据管道编排", zhDesc: "为 Google Cloud Composer 生成或更新跨 dbt、Notebook、Spark、Dataform、Vertex AI 与 BigQuery 的编排定义并部署触发。" },
    "gcp-pipeline-resource-provisioning": { zhName: "数据管道资源声明式交付", zhDesc: "通过 deployment.yaml 自动管理开发/预发/生产环境的 BigQuery、Dataform、Dataproc 与 DTS 资源声明式创建。" },
    "gcp-spark": { zhName: "GCP PySpark 作业开发", zhDesc: "在 Google Cloud Managed Spark 上编写、调优并运行 PySpark 与 Apache Spark 数据处理作业。" },
    "gcp-spark-observability": { zhName: "GCP Spark 集群与作业监控", zhDesc: "监控与评估 Dataproc Serverless 及 GCE 集群的 Spark 批次、会话、DCU 算力消耗、Shuffle 存储、僵尸集群与配额告警。" },
    "gcp-spark-troubleshooting": { zhName: "GCP Spark 作业故障诊断", zhDesc: "排查 Google Cloud Spark / Dataproc 失败或卡慢作业，分析 GCS 驱动日志与事件日志中的 OOM、403 权限及类缺失错误。" },
    "gcs-security-assessment": { zhName: "Cloud Storage 存储安全评估", zhDesc: "基于遥测数据评估 GCS 存储桶与项目的安全态势（公开访问、IAM 过度授权、CMEK 加密、VPC 服务控制与审计日志）。" },
    "google-cloud-storage-basics": { zhName: "Cloud Storage 对象存储管理", zhDesc: "创建与管理 GCS 存储桶、对象上传下载、签名 URL、IAM/ACL 权限、存储级别生命周期、软删除保护及性能调优。" },
    "google-cloud-storage-bucket-architect": { zhName: "GCS 存储桶架构设计", zhDesc: "根据业务负载分析并设计默认安全、高性价比的 GCS 存储桶配置（区域、存储类型、统一访问控制、防公开访问与生命周期）。" },
    "google-cloud-storage-fuse": { zhName: "Cloud Storage FUSE 挂载调优", zhDesc: "使用 gcsfuse 将 GCS 存储桶挂载为 POSIX 文件系统，在 GKE / GCE / Cloud Run 上调优缓存与 ML 检查点读写性能。" },
    "managing-python-dependencies": { zhName: "Python 虚拟环境与依赖管理", zhDesc: "确保遵循项目级 Python 虚拟环境与包管理规范（如 uv / poetry / venv），避免污染全局 pip 环境。" },
    "ml-best-practices": { zhName: "机器学习与数据分析规范", zhDesc: "执行聚类、分类、回归、时序预测、假设检验、模型对比等机器学习或数据分析任务时的必选方法论规范。" },
    "notebook-guidance": { zhName: "Jupyter Notebook 分析指南", zhDesc: "指导使用 Jupyter Notebook 结合 BigQuery 进行数据探索、清洗、可视化绘图、分步验证与机器学习建模。" },
    "resolving-mcp-region-configs": { zhName: "GCP 区域级 MCP 配置校验", zhDesc: "在使用 Composer / Dataform / Dataflow 区域级 MCP 工具前检查并修复未替换的 $GCP_REGION 区域占位符。" },
    "schema-mapping": { zhName: "源表到目标表 Schema 映射", zhDesc: "面向多表（>3 张表）ETL/ELT 数据集成任务，深入分析并生成高保真的源端到目标端 Schema 转换映射清单。" }
  };

  // 构建英文描述 -> 中文描述快速查找表（即使某些场景下命令名被过滤也能精确翻译描述）
  const DESC_LOOKUP = new Map();
  for (const info of Object.values(SLASH_SKILL_I18N)) {
    if (info && info.zhDesc) {
      DESC_LOOKUP.set(info.zhDesc, info.zhDesc);
    }
  }

  // 智能词根回退：当未来新装了不在静态表中的新技能（kebab-case 或 mcp:xxx:yyy）时自动生成中文名
  const SLUG_WORD_DICT = {
    "mcp": "MCP", "notion": "Notion", "figma": "Figma", "canva": "Canva", "flutter": "Flutter",
    "dart": "Dart", "firebase": "Firebase", "firestore": "Firestore", "bigquery": "BigQuery",
    "bigtable": "Bigtable", "gcp": "GCP", "gcs": "GCS", "gemini": "Gemini", "invideo": "InVideo",
    "chrome": "Chrome", "devtools": "DevTools", "spark": "Spark", "airflow": "Airflow",
    "dataform": "Dataform", "dataflow": "Dataflow", "dbt": "dbt", "xcode": "Xcode",
    "create": "创建", "edit": "编辑", "update": "更新", "delete": "删除", "search": "搜索",
    "debug": "调试", "debugging": "调试", "test": "测试", "testing": "测试", "setup": "配置",
    "config": "配置", "guide": "指南", "guidance": "指南", "basics": "基础", "optimization": "优化",
    "optimize": "优化", "troubleshooting": "排障", "observability": "监控", "security": "安全",
    "audit": "审计", "auditor": "审计", "migration": "迁移", "migrations": "迁移", "migrate": "迁移",
    "generate": "生成", "design": "设计", "code": "代码", "workflow": "工作流", "workflows": "工作流",
    "pipeline": "管道", "pipelines": "管道", "data": "数据", "api": "API", "cli": "CLI",
    "app": "应用", "apps": "应用", "ui": "界面", "theme": "主题", "plugin": "插件", "plugins": "插件",
    "rules": "规则", "skill": "技能", "skills": "技能", "agent": "智能体", "agents": "智能体"
  };

  function resolveSlashOrSkillEntry(rawLabel, descText) {
    if (!rawLabel) return null;
    if (SLASH_SKILL_I18N[rawLabel]) return SLASH_SKILL_I18N[rawLabel];
    // 兼容可能已包含中文或括号的情况
    const parenMatch = rawLabel.match(/\(([a-zA-Z0-9_:-]+)\)\s*$/);
    if (parenMatch && SLASH_SKILL_I18N[parenMatch[1]]) {
      return SLASH_SKILL_I18N[parenMatch[1]];
    }
    // 针对未知的 mcp:server:prompt 或多段 kebab-case 技能名的智能回退（排除含点号/斜杠的文件名）
    if (!/[./\\]/.test(rawLabel) && (/^mcp:[a-z0-9_:-]+$/i.test(rawLabel) || (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(rawLabel) && descText && descText.length > 12))) {
      const cleanSlug = rawLabel.replace(/^mcp:[^:]+:/i, "");
      const parts = cleanSlug.split(/[-_:]+/).filter(Boolean);
      const translatedParts = parts.map((w) => SLUG_WORD_DICT[w.toLowerCase()] || w);
      const hasChinese = translatedParts.some((p) => /[\u4e00-\u9fa5]/.test(p));
      if (hasChinese) {
        return {
          zhName: translatedParts.join(" "),
          zhDesc: /[\u4e00-\u9fa5]/.test(descText || "") ? "" : ""
        };
      }
    }
    return null;
  }

  function isChineseModeActive() {
    const html = document.documentElement;
    if (html && html.getAttribute("data-aura-active") === "false") return false;
    const ctx = window.__AG_LAST_PATCH_CTX__ || window.__AG_PATCH_CTX__;
    if (ctx && ctx.config) {
      if (ctx.config.enabled === false) return false;
      if (ctx.config.language && ctx.config.language !== "zh-CN") return false;
    }
    return true;
  }

  function clearSlashMenuDom() {
    document.querySelectorAll("[data-ag-zh-label]").forEach((el) => el.removeAttribute("data-ag-zh-label"));
    document.querySelectorAll("[data-ag-custom-skill]").forEach((el) => el.removeAttribute("data-ag-custom-skill"));
    document.querySelectorAll("[data-ag-zh-desc]").forEach((el) => el.removeAttribute("data-ag-zh-desc"));
  }

  window.__ag_decorate_slash_fn = () => decorateSlashMenuDom();
  window.__ag_clear_slash_fn = () => clearSlashMenuDom();

  const MENTION_MENU_I18N = {
    "Browse": "浏览",
    "Browse rules": "浏览项目规则",
    "Browse Rules": "浏览项目规则",
    "Search conversations": "搜索对话",
    "Search Conversations": "搜索对话",
    "Context provider failed to start": "上下文服务启动失败",
    "Extensions": "扩展插件",
    "Plugins": "扩展插件",
    "Rules": "项目规则",
    "Conversation": "对话操作",
    "Conversations": "对话操作",
    "MCP": "MCP 服务",
    "Files": "工作区文件",
    "Folders": "文件夹",
    "Recent": "最近使用",
    "Suggested": "推荐",
    "MCP Servers": "MCP 服务",
    "Terminals": "终端",
    "Git": "Git",
    "Problems": "诊断问题",
    "Code": "代码片段",
    "Docs": "文档"
  };

  const MENTION_OPTION_LABEL_I18N = {
    "Rules": "项目规则",
    "Conversation": "对话操作",
    "Conversations": "对话操作",
    "Browse rules": "浏览项目规则",
    "Search conversations": "搜索对话"
  };

  const MENTION_DESC_PATTERNS = [
    [/^Create, edit, review, resize, and brand-check Canva designs/i, "使用 Canva MCP 服务创建、编辑、审阅、调整尺寸并核验品牌规范。"],
    [/^Reliable automation, in-depth debugging, and performance analysis in Chrome/i, "通过 Chrome DevTools 与 Puppeteer 进行浏览器自动化、深度调试与性能分析。"],
    [/^This plugin provides a specialized suite of skills for data engineers/i, "面向数据工程师与数据库从业者的 Google Cloud 数据工程专家技能套件。"],
    [/^Turn Figma designs into production code/i, "连接 Figma 设计稿，将视觉设计转换为生产代码与 Design Token。"],
    [/^Create, inspect, and implement Figma designs/i, "连接 Figma 设计稿，读取视觉上下文、变量与代码连接规范。"],
    [/^Connect to Notion workspace/i, "连接 Notion 工作区以检索、创建与同步文档及数据库。"],
    [/^Integrate Firebase backend services/i, "集成 Firebase 身份认证、Firestore 规则与托管部署工作流。"],
    [/^Browse, search, and manage Google Drive files/i, "浏览、检索并管理 Google Drive 文件与文件夹。"],
    [/^Use Gemini API for text, image, audio, and video/i, "调用 Gemini API 进行多模态理解与媒体生成。"],
    [/^Official Gemini API documentation/i, "查询 Gemini API 官方文档与模型能力参考。"],
    [/^Firebase tools and skills for building/i, "用于构建、配置与部署 Firebase 应用的官方工具套件。"],
    [/^Flutter and Dart development workflows/i, "Flutter 与 Dart 全流程开发、测试与界面辅助技能集。"],
    [/^Mobbin design inspiration/i, "检索 Mobbin 移动端与网页 UI 设计参考与交互流程。"],
    [/^Create and edit videos with InVideo/i, "使用 InVideo MCP 服务生成、剪辑与导出视频作品。"],
    [/^Browse workspace rules$/i, "浏览并引用当前工作区的工程规范与规则文件。"],
    [/^Browse rules$/i, "浏览项目规则"],
    [/^Search conversations$/i, "搜索对话"],
    [/^Search previous conversations$/i, "搜索并引用历史对话上下文。"],
    [/^Context provider failed to start$/i, "上下文服务启动失败"]
  ];

  function matchMentionDesc(rawDesc) {
    if (!rawDesc) return "";
    if (MENTION_MENU_I18N[rawDesc]) return MENTION_MENU_I18N[rawDesc];
    for (let i = 0; i < MENTION_DESC_PATTERNS.length; i++) {
      if (MENTION_DESC_PATTERNS[i][0].test(rawDesc)) {
        return MENTION_DESC_PATTERNS[i][1];
      }
    }
    return "";
  }

  function translateMentionMenuContainer(menuEl) {
    if (!menuEl || typeof document.createTreeWalker !== "function") return;
    const tw = document.createTreeWalker(menuEl, NodeFilter.SHOW_TEXT);
    let tn;
    while ((tn = tw.nextNode())) {
      const parent = tn.parentElement;
      if (!parent || parent.closest('[data-testid="menu-option-label"], [data-testid="menu-option-description"]')) continue;
      const raw = tn.nodeValue || "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 260) continue;
      const zh = matchMentionDesc(trimmed);
      if (zh && zh !== trimmed) {
        const nextVal = raw.replace(trimmed, zh);
        if (tn.nodeValue !== nextVal) tn.nodeValue = nextVal;
      }
    }
  }

  const SLASH_FIRST_BATCH = 20;
  const SLASH_CHUNK_SIZE = 32;
  let slashChunkTimer = 0;

  function applySlashOptionRow(labelEl) {
    if (!labelEl || !labelEl.isConnected) return;
    const rawName = (labelEl.textContent || "").trim();
    const row = labelEl.parentElement;
    const descEl = row ? row.querySelector('[data-testid="menu-option-description"]') : null;
    const rawDesc = descEl ? (descEl.textContent || "").trim() : "";

    if (labelEl.dataset.nbSlashSeen === rawName && (!descEl || descEl.dataset.nbSlashDescSeen === rawDesc)) {
      return;
    }
    labelEl.dataset.nbSlashSeen = rawName;
    if (descEl) descEl.dataset.nbSlashDescSeen = rawDesc;

    let entry = resolveSlashOrSkillEntry(rawName, rawDesc);
    if (!entry && (MENTION_OPTION_LABEL_I18N[rawName] || matchMentionDesc(rawDesc))) {
      entry = {
        zhName: MENTION_OPTION_LABEL_I18N[rawName] || "",
        zhDesc: matchMentionDesc(rawDesc)
      };
    }

    if (entry && entry.zhName) {
      if (labelEl.getAttribute("data-ag-zh-label") !== entry.zhName) {
        labelEl.setAttribute("data-ag-zh-label", entry.zhName);
      }
      if (entry.custom) {
        labelEl.setAttribute("data-ag-custom-skill", "1");
      } else if (labelEl.hasAttribute("data-ag-custom-skill")) {
        labelEl.removeAttribute("data-ag-custom-skill");
      }
    } else {
      if (labelEl.hasAttribute("data-ag-zh-label")) labelEl.removeAttribute("data-ag-zh-label");
      if (labelEl.hasAttribute("data-ag-custom-skill")) labelEl.removeAttribute("data-ag-custom-skill");
    }

    if (descEl) {
      const zhDesc = (entry && entry.zhDesc) || matchMentionDesc(rawDesc);
      if (zhDesc) {
        if (descEl.getAttribute("data-ag-zh-desc") !== zhDesc) {
          descEl.setAttribute("data-ag-zh-desc", zhDesc);
        }
      } else if (descEl.hasAttribute("data-ag-zh-desc")) {
        descEl.removeAttribute("data-ag-zh-desc");
      }
    }
  }

  function decorateSlashMenuDom() {
    if (slashChunkTimer) {
      clearTimeout(slashChunkTimer);
      slashChunkTimer = 0;
    }
    if (!isChineseModeActive()) {
      clearSlashMenuDom();
      return;
    }

    const mentionMenus = document.querySelectorAll("[data-mention-menu]");
    for (let m = 0; m < mentionMenus.length; m++) {
      translateMentionMenuContainer(mentionMenus[m]);
    }

    // 1) 处理下拉菜单项 [data-testid="menu-option-label"]：首屏前 20 条同步处理，其余按每批 32 条分片补全
    const labels = Array.from(document.querySelectorAll('[data-testid="menu-option-label"]'));
    const firstEnd = Math.min(labels.length, SLASH_FIRST_BATCH);
    for (let i = 0; i < firstEnd; i++) {
      applySlashOptionRow(labels[i]);
    }
    if (labels.length > firstEnd) {
      let idx = firstEnd;
      const runChunk = () => {
        slashChunkTimer = 0;
        if (!isChineseModeActive()) return;
        const end = Math.min(labels.length, idx + SLASH_CHUNK_SIZE);
        for (; idx < end; idx++) {
          applySlashOptionRow(labels[idx]);
        }
        if (idx < labels.length) {
          slashChunkTimer = setTimeout(runChunk, 0);
        }
      };
      slashChunkTimer = setTimeout(runChunk, 0);
    }

    // 2) 处理右侧悬停详情卡片 [data-testid="hover-card-title"] 与 [data-testid="hover-card-description"]
    const hoverTitles = document.querySelectorAll('[data-testid="hover-card-title"]');
    for (let i = 0; i < hoverTitles.length; i++) {
      const titleWrap = hoverTitles[i];
      const titleSpan = titleWrap.querySelector("span.truncate") || titleWrap.querySelector("span:last-child");
      if (!titleSpan) continue;
      const rawTitle = (titleSpan.textContent || "").trim();
      const card = titleWrap.parentElement;
      const hoverDescEl = card ? card.querySelector('[data-testid="hover-card-description"]') : null;
      const rawHoverDesc = hoverDescEl ? (hoverDescEl.textContent || "").trim() : "";

      if (titleSpan.dataset.nbSlashSeen === rawTitle && (!hoverDescEl || hoverDescEl.dataset.nbSlashDescSeen === rawHoverDesc)) {
        continue;
      }
      titleSpan.dataset.nbSlashSeen = rawTitle;
      if (hoverDescEl) hoverDescEl.dataset.nbSlashDescSeen = rawHoverDesc;

      const entry = resolveSlashOrSkillEntry(rawTitle, rawHoverDesc);
      if (entry && entry.zhName) {
        if (titleSpan.getAttribute("data-ag-zh-label") !== entry.zhName) {
          titleSpan.setAttribute("data-ag-zh-label", entry.zhName);
        }
        if (entry.custom) {
          titleSpan.setAttribute("data-ag-custom-skill", "1");
        } else if (titleSpan.hasAttribute("data-ag-custom-skill")) {
          titleSpan.removeAttribute("data-ag-custom-skill");
        }
        if (hoverDescEl && entry.zhDesc) {
          if (hoverDescEl.getAttribute("data-ag-zh-desc") !== entry.zhDesc) {
            hoverDescEl.setAttribute("data-ag-zh-desc", entry.zhDesc);
          }
        }
      } else {
        if (titleSpan.hasAttribute("data-ag-zh-label")) {
          titleSpan.removeAttribute("data-ag-zh-label");
        }
        if (titleSpan.hasAttribute("data-ag-custom-skill")) {
          titleSpan.removeAttribute("data-ag-custom-skill");
        }
        if (hoverDescEl && hoverDescEl.hasAttribute("data-ag-zh-desc")) {
          hoverDescEl.removeAttribute("data-ag-zh-desc");
        }
      }
    }
  }

  let rafPending = false;
  function scheduleDecorate(immediate = false) {
    if (immediate) {
      decorateSlashMenuDom();
      return;
    }
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      decorateSlashMenuDom();
    });
  }

  decorateSlashMenuDom();

  if (window.__ag_slash_skill_i18n_observer) {
    try { window.__ag_slash_skill_i18n_observer.disconnect(); } catch {}
    window.__ag_slash_skill_i18n_observer = null;
  }
  if (window.__ag_slash_portal_cleanup) {
    try { window.__ag_slash_portal_cleanup(); } catch {}
    window.__ag_slash_portal_cleanup = null;
  }
  if (window.__AG_LAST_PATCH_CTX__?.config?.enabled === false) {
    clearSlashMenuDom();
    return;
  }
  const slashTargetSel = '[data-mention-menu], [data-testid="menu-option-label"], [data-testid="menu-option-description"], [data-testid="hover-card-title"], [data-testid="hover-card-description"]';
  const activeInnerObs = new Map();
  const portalHostObsMap = new Map();
  const slashProbeTimers = new Set();

  const isOwnedPortalHost = (el) => {
    if (!(el instanceof Element)) return false;
    const id = el.id || "";
    if (!id) return true;
    return id !== "root" && id !== "app" && !id.startsWith("ag-") && !id.startsWith("nb-");
  };

  const bindSlashInnerObserver = (node) => {
    if (!(node instanceof Element) || activeInnerObs.has(node)) return;
    const subObs = new MutationObserver(() => {
      if (isChineseModeActive()) scheduleDecorate(true);
    });
    subObs.observe(node, { childList: true, subtree: true, characterData: true });
    activeInnerObs.set(node, subObs);
  };

  const bindPortalHostObserver = (portalEl) => {
    if (!isOwnedPortalHost(portalEl) || portalHostObsMap.has(portalEl)) return;
    const pObs = new MutationObserver((mutations) => {
      if (!isChineseModeActive()) return;
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        if (!added || added.length === 0) continue;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (n instanceof Element && (n.matches?.(slashTargetSel) || n.querySelector?.(slashTargetSel))) {
            syncActiveSlashObservers();
            scheduleDecorate(true);
            return;
          }
        }
      }
    });
    pObs.observe(portalEl, { childList: true, subtree: true });
    portalHostObsMap.set(portalEl, pObs);
  };

  const syncPortalHostObservers = () => {
    if (!isChineseModeActive() || !document.body) {
      for (const [, pObs] of portalHostObsMap) {
        try { pObs.disconnect(); } catch {}
      }
      portalHostObsMap.clear();
      return;
    }
    const bodyKids = document.body.children;
    for (let i = 0; i < bodyKids.length; i++) {
      bindPortalHostObserver(bodyKids[i]);
    }
    for (const [el, pObs] of portalHostObsMap) {
      if (!el.isConnected) {
        try { pObs.disconnect(); } catch {}
        portalHostObsMap.delete(el);
      }
    }
  };

  const syncActiveSlashObservers = () => {
    if (!isChineseModeActive()) {
      for (const [, subObs] of activeInnerObs) {
        try { subObs.disconnect(); } catch {}
      }
      activeInnerObs.clear();
      return;
    }
    const menus = document.querySelectorAll("[data-mention-menu]");
    const liveRoots = new Set();
    for (let i = 0; i < menus.length; i++) {
      const m = menus[i];
      const portalRoot = m.closest("body > div") || m.parentElement || m;
      if (isOwnedPortalHost(portalRoot)) {
        liveRoots.add(portalRoot);
        bindSlashInnerObserver(portalRoot);
      } else {
        liveRoots.add(m);
        bindSlashInnerObserver(m);
      }
    }
    const hoverCards = document.querySelectorAll('[data-testid="hover-card-title"]');
    for (let i = 0; i < hoverCards.length; i++) {
      const cardRoot = hoverCards[i].closest("body > div") || hoverCards[i].parentElement;
      if (isOwnedPortalHost(cardRoot)) {
        liveRoots.add(cardRoot);
        bindSlashInnerObserver(cardRoot);
      }
    }
    for (const [el, subObs] of activeInnerObs) {
      if (!el.isConnected || !liveRoots.has(el)) {
        try { subObs.disconnect(); } catch {}
        activeInnerObs.delete(el);
      }
    }
  };

  const clearSlashProbeTimers = () => {
    for (const tid of slashProbeTimers) {
      clearTimeout(tid);
    }
    slashProbeTimers.clear();
  };

  const probeSlashMenuSoon = () => {
    if (!isChineseModeActive()) return;
    clearSlashProbeTimers();
    for (const delayMs of [16, 70, 180, 380]) {
      const tid = setTimeout(() => {
        slashProbeTimers.delete(tid);
        if (!isChineseModeActive()) return;
        syncPortalHostObservers();
        syncActiveSlashObservers();
        if (document.querySelector("[data-mention-menu]") || document.querySelector('[data-testid="menu-option-label"]')) {
          scheduleDecorate(true);
        }
      }, delayMs);
      slashProbeTimers.add(tid);
    }
  };

  const obs = new MutationObserver((mutations) => {
    if (!isChineseModeActive()) return;
    let relevant = false;
    let portalListChanged = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.addedNodes && m.addedNodes.length > 0) {
        for (let j = 0; j < m.addedNodes.length; j++) {
          const n = m.addedNodes[j];
          if (n instanceof Element) {
            if (isOwnedPortalHost(n)) portalListChanged = true;
            if (n.matches?.(slashTargetSel) || n.querySelector?.(slashTargetSel)) {
              relevant = true;
              break;
            }
          }
        }
        if (relevant) break;
      }
      if (m.removedNodes && m.removedNodes.length > 0 && activeInnerObs.size > 0) {
        syncActiveSlashObservers();
      }
    }
    if (portalListChanged) syncPortalHostObservers();
    if (relevant) {
      syncActiveSlashObservers();
      scheduleDecorate(true);
    }
  });
  const onSlashTriggerKey = (e) => {
    if (
      e.key === "/" ||
      e.key === "@" ||
      e.key === "Escape" ||
      e.key === "Backspace" ||
      e.key === "Process" ||
      e.code === "Slash"
    ) {
      probeSlashMenuSoon();
    }
  };
  const onSlashInputOrComp = (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (!t.closest?.('#antigravity\\.agentSidePanelInputBox, [contenteditable="true"]')) return;
    const txt = (t.textContent || t.value || "").slice(-32);
    if (txt.includes("/") || txt.includes("@") || document.querySelector("[data-mention-menu]")) {
      probeSlashMenuSoon();
    }
  };
  const onSlashFocusRestore = () => {
    if (document.hidden) return;
    syncPortalHostObservers();
    syncActiveSlashObservers();
    probeSlashMenuSoon();
  };
  const startSlashObservers = () => {
    if (!document.body) return;
    obs.observe(document.body, { childList: true, subtree: false });
    syncPortalHostObservers();
    syncActiveSlashObservers();
    document.addEventListener("keydown", onSlashTriggerKey, true);
    document.addEventListener("input", onSlashInputOrComp, true);
    document.addEventListener("compositionend", onSlashInputOrComp, true);
    window.addEventListener("focus", onSlashFocusRestore, true);
    document.addEventListener("visibilitychange", onSlashFocusRestore, true);
  };
  if (document.body) {
    startSlashObservers();
  } else {
    window.addEventListener("DOMContentLoaded", () => {
      decorateSlashMenuDom();
      startSlashObservers();
    });
  }
  window.__ag_slash_skill_i18n_observer = obs;
  window.__ag_slash_portal_cleanup = () => {
    clearSlashProbeTimers();
    document.removeEventListener("keydown", onSlashTriggerKey, true);
    document.removeEventListener("input", onSlashInputOrComp, true);
    document.removeEventListener("compositionend", onSlashInputOrComp, true);
    window.removeEventListener("focus", onSlashFocusRestore, true);
    document.removeEventListener("visibilitychange", onSlashFocusRestore, true);
    for (const [, pObs] of portalHostObsMap) {
      try { pObs.disconnect(); } catch {}
    }
    portalHostObsMap.clear();
    for (const [, subObs] of activeInnerObs) {
      try { subObs.disconnect(); } catch {}
    }
    activeInnerObs.clear();
  };
})();

