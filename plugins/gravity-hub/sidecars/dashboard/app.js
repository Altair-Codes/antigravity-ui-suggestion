/**
 * 引力中枢 (Gravity Hub v2.1) — 原生中文三舱 Bento 网格控制台前端引擎
 * 100% 自研编写：完整会话/全局多维度遥测、交互式 SVG 图表、30/90 天配额热力图与多账号顺位自动切号
 */
(function initNebulaHubPanel() {
  const apiFetch = (path, opts) =>
    window.sidecar && typeof window.sidecar.fetch === "function"
      ? window.sidecar.fetch(path, opts)
      : fetch(path, opts);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    const el = document.getElementById("nb-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__nb_toast_timer);
    window.__nb_toast_timer = setTimeout(() => el.classList.remove("show"), 3200);
  }

  // 等待态 4 模式工具：Spinner 原地锁宽转圈（>=380ms 防闪烁 + 防连点）& >300ms 延迟等高骨架屏
  const SKEL_QUOTA_HTML = Array.from({ length: 2 }, () => `
    <div class="nb-skel-quota-card" aria-hidden="true">
      <div style="display:flex;justify-content:space-between;gap:12px;"><span class="nb-skel-bar" style="width:42%;height:13px;"></span><span class="nb-skel-bar" style="width:26%;height:13px;"></span></div>
      <span class="nb-skel-bar" style="width:100%;height:7px;"></span>
      <span class="nb-skel-bar" style="width:60%;height:10px;"></span>
    </div>
  `).join("");

  const SKEL_ACCOUNT_HTML = Array.from({ length: 3 }, () => `
    <div class="nb-skel-account-row" aria-hidden="true">
      <div style="display:flex;justify-content:space-between;gap:10px;"><span class="nb-skel-bar" style="width:48%;height:13px;"></span><span class="nb-skel-bar" style="width:22%;height:18px;"></span></div>
      <div style="display:flex;gap:8px;"><span class="nb-skel-bar" style="width:36%;height:18px;"></span><span class="nb-skel-bar" style="width:34%;height:18px;"></span></div>
    </div>
  `).join("");

  function scheduleDelayedSkeleton(containerEl, skeletonHtml, delayMs = 300) {
    if (!containerEl) return () => {};
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || !containerEl.isConnected) return;
      if (containerEl.querySelector(".nb-quota-box, .nb-order-item")) return;
      containerEl.innerHTML = skeletonHtml;
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }

  async function withButtonSpinner(btn, taskFn, { minSpinMs = 380, loadingLabel = "", slowWarnMs = 10000 } = {}) {
    if (!btn) return await taskFn();
    if (btn.dataset.nbBusy === "1") return;
    btn.dataset.nbBusy = "1";
    const startAt = Date.now();
    const prevMinWidth = btn.style.minWidth;
    const rectW = btn.offsetWidth;
    if (rectW > 0) btn.style.minWidth = `${rectW}px`;
    const labelSpan = btn.querySelector(":scope > span:last-of-type");
    const prevText = labelSpan ? labelSpan.textContent : btn.textContent;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.classList.add("is-spinning");
    if (loadingLabel) {
      if (labelSpan) labelSpan.textContent = loadingLabel;
      else btn.textContent = loadingLabel;
    }
    let slowTimer = null;
    if (slowWarnMs > 0) {
      slowTimer = setTimeout(() => {
        if (btn.dataset.nbBusy === "1") {
          showToast("仍在处理中，请稍候...");
        }
      }, slowWarnMs);
    }
    try {
      return await taskFn();
    } finally {
      if (slowTimer) clearTimeout(slowTimer);
      const waitMs = Math.max(0, minSpinMs - (Date.now() - startAt));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      if (loadingLabel) {
        if (labelSpan) labelSpan.textContent = prevText;
        else btn.textContent = prevText;
      }
      btn.classList.remove("is-spinning");
      btn.removeAttribute("aria-busy");
      btn.disabled = false;
      btn.style.minWidth = prevMinWidth;
      delete btn.dataset.nbBusy;
    }
  }

  function fmtInt(n) {
    return Math.round(Number(n) || 0).toLocaleString("en-US");
  }

  function fmtNum(n) {
    const v = Number(n) || 0;
    if (v >= 1e12) return (v / 1e12).toFixed(2) + "T";
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "k";
    return String(Math.round(v));
  }

  function fmtCompactInt(n) {
    const v = Number(n) || 0;
    if (v >= 1e12) return (v / 1e12).toFixed(2) + "T";
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (v >= 1e3) return Math.round(v / 1e3) + "k";
    return String(Math.round(v));
  }

  function fmtTokenZh(n) {
    const v = Number(n) || 0;
    if (v >= 1e12) return `${(v / 1e12).toFixed(2)} 万亿`;
    if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`;
    if (v >= 1e4) return `${(v / 1e4).toFixed(1)} 万`;
    return fmtInt(v);
  }

  function fmtHeroTokenApprox(n) {
    const v = Number(n) || 0;
    if (v >= 1e12) return `≈ ${(v / 1e12).toFixed(2)} 万亿（${(v / 1e12).toFixed(2)}T）`;
    if (v >= 1e9) return `≈ ${(v / 1e8).toFixed(2)} 亿（${(v / 1e9).toFixed(2)}B）`;
    if (v >= 1e8) return `≈ ${(v / 1e8).toFixed(2)} 亿（${(v / 1e6).toFixed(1)}M）`;
    if (v >= 1e6) return `≈ ${(v / 1e6).toFixed(1)}M（${(v / 1e4).toFixed(0)} 万）`;
    if (v >= 1e4) return `≈ ${(v / 1e4).toFixed(1)} 万（${(v / 1e3).toFixed(1)}K）`;
    if (v >= 1e3) return `≈ ${(v / 1e3).toFixed(1)}K`;
    return "";
  }

  function formatResetTime(iso) {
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

  function pctColor(pct) {
    if (pct === null || pct === undefined) return "#8ab4f8";
    return pct <= 15 ? "#f28b82" : pct <= 40 ? "#fdd663" : "#81c995";
  }

  // 共享浮动 Tooltip（挂载于 body，防止卡片 overflow 裁剪）
  const popoverEl = document.getElementById("nb-popover-tooltip");
  let popoverHideTimer = null;

  function positionPopover(x, y) {
    if (!popoverEl) return;
    const pad = 12;
    const rect = popoverEl.getBoundingClientRect();
    let left = x + 14;
    let top = y - rect.height - 10;
    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, x - rect.width - 14);
    }
    if (top < pad) {
      top = Math.min(window.innerHeight - rect.height - pad, y + 16);
    }
    popoverEl.style.left = `${Math.max(pad, left)}px`;
    popoverEl.style.top = `${Math.max(pad, top)}px`;
  }

  function showPopover(html, clientX, clientY) {
    if (!popoverEl || !html) return;
    clearTimeout(popoverHideTimer);
    popoverEl.innerHTML = html;
    popoverEl.style.display = "block";
    positionPopover(clientX, clientY);
  }

  function hidePopover(delayMs = 40) {
    if (!popoverEl) return;
    clearTimeout(popoverHideTimer);
    if (delayMs <= 0) {
      popoverEl.style.display = "none";
      return;
    }
    popoverHideTimer = setTimeout(() => {
      popoverEl.style.display = "none";
    }, delayMs);
  }

  function bindDataTooltips(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll("[data-tooltip-html]").forEach((node) => {
      if (node.dataset.nbTipBound === "1") return;
      node.dataset.nbTipBound = "1";
      node.addEventListener("mouseenter", (e) => {
        showPopover(node.getAttribute("data-tooltip-html"), e.clientX, e.clientY);
      });
      node.addEventListener("mousemove", (e) => {
        if (popoverEl && popoverEl.style.display === "block") {
          positionPopover(e.clientX, e.clientY);
        }
      });
      node.addEventListener("mouseleave", () => hidePopover(60));
      node.addEventListener("click", (e) => {
        if (!node.classList.contains("nb-help-q")) return;
        e.stopPropagation();
        const r = node.getBoundingClientRect();
        showPopover(node.getAttribute("data-tooltip-html"), r.left + r.width / 2, r.top);
      });
      node.addEventListener("focus", () => {
        if (!node.classList.contains("nb-help-q")) return;
        const r = node.getBoundingClientRect();
        showPopover(node.getAttribute("data-tooltip-html"), r.left + r.width / 2, r.top);
      });
      node.addEventListener("blur", () => hidePopover(60));
    });
    if (!window.__nb_tip_doc_click_v1) {
      window.__nb_tip_doc_click_v1 = true;
      document.addEventListener("click", (e) => {
        if (!e.target?.closest?.(".nb-help-q")) hidePopover(0);
      });
    }
  }

  function lsGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch {
      return fallback;
    }
  }

  function lsSet(key, val) {
    try {
      localStorage.setItem(key, String(val));
    } catch {}
  }

  // 0. 面板亮暗外观 & 48 套模式预设联动（跟随系统 / 深空暗夜 / 极光浅色；8 款引力/Codex + 40 套 GitPulse）
  const DARK_PRESET_ALIAS = { nord: "nord-dark" };
  const LIGHT_PRESET_ALIAS = { "tokyo-day": "tokyo-night-day", "nord-snow": "nord-light" };
  const normalizeDarkPreset = (p) => DARK_PRESET_ALIAS[p] || p || "default";
  const normalizeLightPreset = (p) => LIGHT_PRESET_ALIAS[p] || p || "default";

  // 48 套暗夜/日间视觉预设的专属侧栏配色（选中色 & 运行中对话色 + 预览底色，与 custom.css 逐一同步）
  const SIDEBAR_PRESET_COLORS = {
    dark: {
      default:              { sel: "#60a5fa", run: "#f59e0b", sb: "#16171a", fg: "#e3e3e3" },
      "claude-dark":        { sel: "#d4a87e", run: "#38bdf8", sb: "#1a1918", fg: "#eae6df" },
      "vintage-dark":       { sel: "#e08262", run: "#2dd4bf", sb: "#12100e", fg: "#e5dec9" },
      "codex-dark":         { sel: "#3a83f7", run: "#f59e0b", sb: "#181818", fg: "#ffffff" },
      "gitpulse-dark":      { sel: "#4c9aff", run: "#f59e0b", sb: "#1a1c22", fg: "#eef0f4" },
      "github-dark":        { sel: "#58a6ff", run: "#e3b341", sb: "#0d1117", fg: "#e6edf3" },
      "idea-darcula":       { sel: "#6897bb", run: "#e08c3e", sb: "#2b2b2b", fg: "#dfe1e5" },
      dracula:              { sel: "#bd93f9", run: "#50fa7b", sb: "#21222c", fg: "#f8f8f2" },
      "sublime-monokai":    { sel: "#66d9ef", run: "#fd971f", sb: "#1e1f1c", fg: "#f8f8f2" },
      "tokyo-night":        { sel: "#7aa2f7", run: "#e0af68", sb: "#16161e", fg: "#c0caf5" },
      "one-dark-pro":       { sel: "#61afef", run: "#e5c07b", sb: "#21252b", fg: "#e5e9f0" },
      "catppuccin-mocha":   { sel: "#89b4fa", run: "#fab387", sb: "#181825", fg: "#cdd6f4" },
      "nord-dark":          { sel: "#88c0d0", run: "#ebcb8b", sb: "#272c36", fg: "#eceff4" },
      "gruvbox-dark":       { sel: "#83a598", run: "#fabd2f", sb: "#222424", fg: "#ebdbb2" },
      "solarized-dark":     { sel: "#268bd2", run: "#cb8a18", sb: "#00212b", fg: "#eee8d5" },
      "rose-pine":          { sel: "#c4a7e7", run: "#f6c177", sb: "#191724", fg: "#e0def4" },
      "kanagawa-wave":      { sel: "#7e9cd8", run: "#e6c384", sb: "#16161d", fg: "#dcd7ba" },
      "everforest-dark":    { sel: "#7fbbb3", run: "#dbbc7f", sb: "#272e33", fg: "#d3c6aa" },
      "night-owl":          { sel: "#82aaff", run: "#ecc48d", sb: "#01111d", fg: "#d6deeb" },
      "ayu-mirage":         { sel: "#73d0ff", run: "#ffcc66", sb: "#1a1f29", fg: "#cbccc6" },
      "material-ocean":     { sel: "#82aaff", run: "#ffcb6b", sb: "#090b10", fg: "#eeffff" },
      "catppuccin-macchiato": { sel: "#8aadf4", run: "#f5a97f", sb: "#1e2030", fg: "#cad3f5" },
      "vesper-dark":        { sel: "#ffc799", run: "#99ffe4", sb: "#101010", fg: "#f2f2f2" },
      "synthwave-84":       { sel: "#36f9f6", run: "#ff7edb", sb: "#201730", fg: "#f8f8f2" }
    },
    light: {
      default:                    { sel: "#1a73e8", run: "#d97706", sb: "#f4f6fa", fg: "#1f1f1f" },
      "high-contrast":            { sel: "#8a5a2b", run: "#0f766e", sb: "#ebe8e1", fg: "#1f1d1a" },
      "claude-desktop-purewhite": { sel: "#1a73e8", run: "#d97706", sb: "#eef0f3", fg: "#1f2328" },
      "codex-light":              { sel: "#2563eb", run: "#d97706", sb: "#fafafa", fg: "#1a1c1f" },
      "gitpulse-light":           { sel: "#2563eb", run: "#d97706", sb: "#f1f3f6", fg: "#1f2430" },
      "github-light":             { sel: "#0969da", run: "#bf7000", sb: "#f6f8fa", fg: "#1f2328" },
      "idea-light":               { sel: "#3574f0", run: "#c27d0e", sb: "#ebecf0", fg: "#1e1f22" },
      "solarized-light":          { sel: "#268bd2", run: "#cb4b16", sb: "#eee8d5", fg: "#073642" },
      "one-light":                { sel: "#4078f2", run: "#c18401", sb: "#eaeaea", fg: "#282c34" },
      "catppuccin-latte":         { sel: "#1e66f5", run: "#df8e1d", sb: "#e6e9ef", fg: "#4c4f69" },
      "tokyo-night-day":          { sel: "#2e7de9", run: "#b15c00", sb: "#d5d6db", fg: "#3760bf" },
      "nord-light":               { sel: "#4c74a8", run: "#c27d28", sb: "#e5e9f0", fg: "#2e3440" },
      "gruvbox-light":            { sel: "#076678", run: "#c96f0c", sb: "#ebdbb2", fg: "#3c3836" },
      "rose-pine-dawn":           { sel: "#907aa9", run: "#ea9d34", sb: "#f2e9e1", fg: "#575279" },
      "everforest-light":         { sel: "#3a94c5", run: "#d48a00", sb: "#efebd4", fg: "#4b565c" },
      "kanagawa-lotus":           { sel: "#4d699b", run: "#d18300", sb: "#e7dba0", fg: "#434357" },
      "ayu-light":                { sel: "#2b8fd6", run: "#e08a1e", sb: "#f3f4f5", fg: "#444b54" },
      "night-owl-light":          { sel: "#4876d6", run: "#c96765", sb: "#f0f0f0", fg: "#303a4c" },
      "material-lighter":         { sel: "#4b70ad", run: "#e08b1b", sb: "#eef0f2", fg: "#3f535d" },
      "github-soft-light":        { sel: "#0969da", run: "#b86b00", sb: "#eaedf1", fg: "#1f2328" },
      "quiet-light":              { sel: "#7a3e9d", run: "#2e8540", sb: "#edeaf2", fg: "#333333" },
      "flexoki-light":            { sel: "#205ea6", run: "#c27803", sb: "#f2f0e5", fg: "#100f0f" },
      "blossom-light":            { sel: "#805ad5", run: "#d97706", sb: "#f6edf2", fg: "#3b2d38" },
      "iceberg-light":            { sel: "#2d539e", run: "#c57339", sb: "#dfe3ed", fg: "#2d3448" }
    }
  };
  let customSbSelectedColor = "";
  let customSbRunningColor = "";
  let activeSbColorTarget = "selected";
  const sbColorHsvState = {
    selected: { h: 213, s: 0.616, v: 0.98 },
    running: { h: 38, s: 0.955, v: 0.96 }
  };
  function normalizeHexColor(raw) {
    const s = String(raw || "").trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
    }
    return "";
  }
  function hexToHsv(hex, fallbackHue = 213) {
    const norm = normalizeHexColor(hex);
    if (!norm) return { h: fallbackHue, s: 0.6, v: 0.95 };
    const r = parseInt(norm.slice(1, 3), 16) / 255;
    const g = parseInt(norm.slice(3, 5), 16) / 255;
    const b = parseInt(norm.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const d = mx - mn;
    let h = fallbackHue;
    if (d > 1e-6) {
      if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (mx === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    const s = mx > 1e-6 ? d / mx : 0;
    return { h: Math.round(h) % 360, s, v: mx };
  }
  function hsvToHex(h, s, v) {
    const hh = ((Number(h) % 360) + 360) % 360;
    const ss = Math.max(0, Math.min(1, Number(s) || 0));
    const vv = Math.max(0, Math.min(1, Number(v) || 0));
    const c = vv * ss;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = vv - c;
    let r = 0, g = 0, b = 0;
    if (hh < 60) { r = c; g = x; }
    else if (hh < 120) { r = x; g = c; }
    else if (hh < 180) { g = c; b = x; }
    else if (hh < 240) { g = x; b = c; }
    else if (hh < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const to2 = (n) => Math.max(0, Math.min(255, Math.round((n + m) * 255))).toString(16).padStart(2, "0");
    return `#${to2(r)}${to2(g)}${to2(b)}`;
  }
  function getEffectiveSbColors() {
    const mode = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    const presetId = mode === "light" ? normalizeLightPreset(activeLightPreset) : normalizeDarkPreset(activeDarkPreset);
    const map = SIDEBAR_PRESET_COLORS[mode] || SIDEBAR_PRESET_COLORS.dark;
    const presetMeta = map[presetId] || map.default;
    return {
      mode,
      presetId,
      presetMeta,
      effSel: customSbSelectedColor || presetMeta.sel,
      effRun: customSbRunningColor || presetMeta.run
    };
  }
  function renderSidebarColorStudio(preserveHsvTarget = "") {
    const previewEl = document.getElementById("nb-sb-color-preview");
    if (!previewEl) return;
    const { mode, presetId, presetMeta, effSel, effRun } = getEffectiveSbColors();

    if (preserveHsvTarget !== "selected") {
      sbColorHsvState.selected = hexToHsv(effSel, sbColorHsvState.selected.h);
    }
    if (preserveHsvTarget !== "running") {
      sbColorHsvState.running = hexToHsv(effRun, sbColorHsvState.running.h);
    }

    previewEl.setAttribute("data-pv-mode", mode);
    previewEl.style.setProperty("--pv-bg", presetMeta.sb);
    previewEl.style.setProperty("--pv-fg", presetMeta.fg);
    previewEl.style.setProperty("--pv-sel", effSel);
    previewEl.style.setProperty("--pv-run", effRun);

    const studioEl = document.getElementById("nb-sb-palette-studio");
    if (studioEl) studioEl.setAttribute("data-active-target", activeSbColorTarget);

    const gridSel = mode === "light" ? "#nb-preset-light-grid" : "#nb-preset-dark-grid";
    const presetLabel =
      document.querySelector(`${gridSel} .nb-preset-card[data-preset="${presetId}"] .nb-preset-name`)?.textContent?.trim() ||
      presetId;
    const hasCustom = Boolean(customSbSelectedColor || customSbRunningColor);
    const modeBadge = document.getElementById("nb-sb-color-mode-badge");
    if (modeBadge) {
      modeBadge.textContent = hasCustom ? "自定义覆盖中" : `跟随预设 · ${presetLabel}`;
      modeBadge.classList.toggle("ok", hasCustom);
    }
    const resetAllBtn = document.getElementById("nb-sb-color-reset-all");
    if (resetAllBtn) resetAllBtn.style.display = hasCustom ? "" : "none";

    // 更新两个色槽卡片
    const updateSlot = (kind, customVal, effVal) => {
      const dotEl = document.getElementById(`nb-sb-${kind}-dot`);
      const chipEl = document.getElementById(`nb-sb-${kind}-chip`);
      const statusEl = document.getElementById(`nb-sb-${kind}-status`);
      if (dotEl) dotEl.style.background = effVal;
      if (chipEl) chipEl.textContent = effVal.toUpperCase();
      if (statusEl) {
        statusEl.textContent = customVal ? "自定义" : "预设";
        statusEl.classList.toggle("is-custom", Boolean(customVal));
      }
    };
    updateSlot("selected", customSbSelectedColor, effSel);
    updateSlot("running", customSbRunningColor, effRun);

    document.querySelectorAll(".nb-sb-target-tab[data-sb-target]").forEach((btn) => {
      const isAct = btn.dataset.sbTarget === activeSbColorTarget;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    });

    // 更新 2D 调色板、彩虹色相滑条、HEX 与快捷色点
    const isSel = activeSbColorTarget === "selected";
    const activeEff = isSel ? effSel : effRun;
    const activeCustom = isSel ? customSbSelectedColor : customSbRunningColor;
    const hsv = sbColorHsvState[activeSbColorTarget] || hexToHsv(activeEff, 213);

    const svPad = document.getElementById("nb-sb-sv-pad");
    const svCursor = document.getElementById("nb-sb-sv-cursor");
    const hueBar = document.getElementById("nb-sb-hue-bar");
    const hueThumb = document.getElementById("nb-sb-hue-thumb");
    if (svPad) svPad.style.setProperty("--sb-hue", String(hsv.h));
    if (svCursor) {
      svCursor.style.left = `${(hsv.s * 100).toFixed(2)}%`;
      svCursor.style.top = `${((1 - hsv.v) * 100).toFixed(2)}%`;
      svCursor.style.background = activeEff;
    }
    if (hueBar) {
      hueBar.style.setProperty("--sb-hue", String(hsv.h));
      hueBar.setAttribute("aria-valuenow", String(Math.round(hsv.h)));
    }
    if (hueThumb) {
      hueThumb.style.left = `${((hsv.h / 360) * 100).toFixed(2)}%`;
    }

    const nativePicker = document.getElementById("nb-sb-native-picker");
    const activeHexInput = document.getElementById("nb-sb-active-hex");
    const activeResetBtn = document.getElementById("nb-sb-active-reset");
    if (nativePicker && nativePicker.value.toLowerCase() !== activeEff) nativePicker.value = activeEff;
    if (activeHexInput && document.activeElement !== activeHexInput) activeHexInput.value = activeEff.toUpperCase();
    if (activeResetBtn) activeResetBtn.style.display = activeCustom ? "" : "none";

    document.querySelectorAll("#nb-sb-swatches .nb-sb-swatch-btn").forEach((btn) => {
      btn.classList.toggle("active", (btn.dataset.color || "").toLowerCase() === activeEff);
    });

    // 色相分离度实时提示
    const contrastTip = document.getElementById("nb-sb-contrast-tip");
    if (contrastTip) {
      const h1 = hexToHsv(effSel, 213).h;
      const h2 = hexToHsv(effRun, 38).h;
      const rawDiff = Math.abs(h1 - h2);
      const hueDiff = Math.round(Math.min(rawDiff, 360 - rawDiff));
      const warn = hueDiff < 55;
      contrastTip.classList.toggle("is-warn", warn);
      contrastTip.textContent = warn
        ? `色相较接近 (${hueDiff}°) · 建议拉大两者色差更易辨认`
        : `色相分离 ${hueDiff}° · 选中态与运行态区分清晰`;
    }
  }

  const isEmbeddedInHost = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  let hostSyncedColorScheme = "";

  const sysLightQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  let panelThemePref = lsGet("nb.panel.theme", "auto");
  let activeDarkPreset = normalizeDarkPreset(lsGet("nb.panel.darkPreset", "default"));
  let activeLightPreset = normalizeLightPreset(lsGet("nb.panel.lightPreset", "default"));

  function applyPanelTheme(pref) {
    panelThemePref = pref || "auto";
    const resolved = panelThemePref === "auto" ? (sysLightQuery && sysLightQuery.matches ? "light" : "dark") : panelThemePref;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.preset = resolved === "dark" ? activeDarkPreset : activeLightPreset;
    const isPassthrough = document.documentElement.getAttribute("data-nb-dash-bg") === "passthrough";
    document.documentElement.style.colorScheme =
      isPassthrough && (hostSyncedColorScheme === "dark" || hostSyncedColorScheme === "light")
        ? hostSyncedColorScheme
        : resolved;
    document.querySelectorAll("#nb-panel-theme-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.panelTheme === panelThemePref);
    });
    renderSidebarColorStudio();
  }
  applyPanelTheme(panelThemePref);
  sysLightQuery?.addEventListener?.("change", () => {
    if (panelThemePref === "auto") applyPanelTheme("auto");
  });
  window.addEventListener("message", (e) => {
    const data = e?.data;
    if (!data || typeof data !== "object" || e.source !== window.parent) return;
    if (data.type === "nb-dash-force-reload") {
      try { window.parent?.postMessage({ type: "nb-dash-reload-ack" }, "*"); } catch {}
      try { window.location.reload(); } catch {}
      return;
    }
    if (data.type !== "nb-host-bg-scheme") return;
    const scheme = data.scheme === "light" ? "light" : (data.scheme === "dark" ? "dark" : "");
    if (!scheme) return;
    hostSyncedColorScheme = scheme;
    if (document.documentElement?.getAttribute("data-nb-dash-bg") === "passthrough") {
      document.documentElement.style.colorScheme = scheme;
    }
  });

  // 1. 四舱 Tab 切换（持久化记忆上次停留舱位）
  const tabs = document.querySelectorAll(".nb-tab");
  const views = {
    cockpit: document.getElementById("nb-view-cockpit"),
    history: document.getElementById("nb-view-history"),
    studio: document.getElementById("nb-view-studio"),
    system: document.getElementById("nb-view-system")
  };
  let activePanelTab = "cockpit";
  let onHistoryTabActivated = null;
  let onCockpitTabActivated = null;
  let onStudioTabToggled = null;
  function activateTab(target) {
    const valid = views[target] ? target : "cockpit";
    const changed = activePanelTab !== valid;
    activePanelTab = valid;
    tabs.forEach((b) => {
      const isAct = b.dataset.tab === valid;
      b.classList.toggle("active", isAct);
      b.setAttribute("aria-selected", isAct ? "true" : "false");
    });
    Object.entries(views).forEach(([k, el]) => {
      if (el) el.classList.toggle("active", k === valid);
    });
    hidePopover(0);
    if (typeof onStudioTabToggled === "function") {
      onStudioTabToggled(valid === "studio");
    }
    if (valid === "history" && typeof onHistoryTabActivated === "function") {
      onHistoryTabActivated();
    } else if (changed && valid === "cockpit" && typeof onCockpitTabActivated === "function") {
      onCockpitTabActivated();
    }
  }
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab || "cockpit";
      lsSet("nb.panel.tab", target);
      activateTab(target);
    });
  });
  activateTab(lsGet("nb.panel.tab", "cockpit"));

  // 2. 顶部快捷动作：热重载、检查更新、启动 CLI、主题模式重启
  document.getElementById("nb-btn-top-reload")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      try {
        const r = await apiFetch("/api/reload", { method: "POST" });
        showToast(r.ok ? "引力视觉样式与脚本已实时热重载" : "热重载失败");
        refreshStatus();
      } catch {
        showToast("热重载请求失败");
      }
    }, { loadingLabel: "重载中" });
  });

  async function triggerLaunchCli(btn) {
    if (btn) btn.disabled = true;
    try {
      const r = await apiFetch("/api/launch-cli", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const j = await r.json();
      const proxyTip = j.proxyApplied ? "（已自动注入系统代理）" : "";
      showToast(j.ok ? `已启动 ${j.terminal || "CLI"}${proxyTip}：${j.cwd}` : `启动失败：${j.error || ""}`);
    } catch {
      showToast("启动 CLI 请求失败");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  document.getElementById("nb-btn-top-cli")?.addEventListener("click", (e) => triggerLaunchCli(e.currentTarget));
  document.getElementById("nb-btn-sys-cli")?.addEventListener("click", (e) => triggerLaunchCli(e.currentTarget));

  document.getElementById("nb-btn-relaunch-cdp")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = "正在切入引力模式...";
    try {
      const r = await apiFetch("/api/suite-relaunch-cdp", { method: "POST" });
      const j = await r.json();
      showToast(j.ok ? "正在带参重启 Antigravity 切入引力主题模式..." : `重启失败：${j.error || ""}`);
    } catch {
      b.disabled = false;
      b.textContent = "⚡ 主题模式重启";
    }
  });

  function syncThemeEnabledUi(enabled) {
    const isEnabled = enabled !== false;
    const enEl = document.getElementById("nb-cfg-enabled");
    if (enEl) enEl.checked = isEnabled;

    const topBtn = document.getElementById("nb-btn-top-theme-toggle");
    if (topBtn) {
      topBtn.textContent = isEnabled ? "暂停主题" : "恢复主题";
      topBtn.classList.toggle("warn-action", !isEnabled);
      topBtn.classList.toggle("ghost", isEnabled);
      topBtn.title = isEnabled
        ? "暂时关闭引力主题与界面修改，恢复原生外观（保留全部配置）"
        : "一键恢复之前配置好的引力流光主题";
    }

    const studioBtn = document.getElementById("nb-btn-studio-theme-toggle");
    if (studioBtn) {
      studioBtn.textContent = isEnabled ? "暂停主题" : "恢复主题";
      studioBtn.classList.toggle("primary", !isEnabled);
      studioBtn.classList.toggle("ghost", isEnabled);
    }

    const sysBtn = document.getElementById("nb-btn-sys-theme-toggle");
    if (sysBtn) {
      sysBtn.textContent = isEnabled ? "暂停并还原原生" : "恢复引力主题";
      sysBtn.classList.toggle("primary", !isEnabled);
      sysBtn.classList.toggle("ghost", isEnabled);
    }

    const stateBadge = document.getElementById("nb-theme-state-badge");
    if (stateBadge) {
      stateBadge.textContent = isEnabled ? "主题已启用" : "已暂停（原生界面）";
      stateBadge.classList.toggle("ok", isEnabled);
    }

    const pausedBanner = document.getElementById("nb-banner-paused");
    if (pausedBanner) {
      pausedBanner.style.display = isEnabled ? "none" : "block";
    }
  }

  // 3. CDP 状态与模型额度池同步
  async function refreshStatus() {
    try {
      const r = await apiFetch("/api/status", { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      const themeEnabled = j.enabled !== false;
      syncThemeEnabledUi(themeEnabled);
      const pill = document.getElementById("nb-cdp-pill");
      const banner = document.getElementById("nb-banner-cdp");
      if (pill) {
        pill.classList.remove("warn", "paused");
        if (!themeEnabled) {
          pill.textContent = "⏸ 主题已暂停";
          pill.classList.add("paused");
        } else if (j.connected) {
          pill.textContent = `● 已挂载 (${j.targetCount} 窗口)`;
        } else {
          pill.textContent = "○ 纯净未挂载";
          pill.classList.add("warn");
        }
      }
      if (banner) {
        banner.style.display = themeEnabled && !j.connected ? "block" : "none";
      }
      if (j.activeCascadeId && j.activeCascadeId !== window.__nb_active_conv_id) {
        window.__nb_active_conv_id = j.activeCascadeId;
      }
    } catch {}
  }

  let maskAccountsState = lsGet("nb.analytics.maskAccounts", "0") === "1";

  function maskAccountLocal(str) {
    const s = String(str || "").trim();
    if (!s || !maskAccountsState) return s;
    return "*".repeat(Array.from(s).length);
  }

  function maskAccountEmail(email) {
    const s = String(email || "").trim();
    if (!s || !maskAccountsState) return s;
    const at = s.indexOf("@");
    if (at <= 0) return maskAccountLocal(s);
    return `${maskAccountLocal(s.slice(0, at))}@${s.slice(at + 1)}`;
  }

  function maskEmailsInText(text) {
    const raw = String(text || "");
    if (!raw || !maskAccountsState) return raw;
    return raw.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (em) => maskAccountEmail(em));
  }

  const ICO_EYE_ON = `<svg class="nb-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
  const ICO_EYE_OFF = `<svg class="nb-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

  function syncMaskAccountsBtn() {
    const btn = document.getElementById("nb-btn-mask-accounts");
    if (!btn) return;
    btn.classList.toggle("is-active", maskAccountsState);
    btn.innerHTML = maskAccountsState
      ? `${ICO_EYE_ON}<span>显示账号</span>`
      : `${ICO_EYE_OFF}<span>隐藏账号</span>`;
  }
  syncMaskAccountsBtn();

  let lastQuotaGridSig = "";
  let lastQuotaBadgeText = "";
  let lastQuotaUpdatedText = "";
  let lastVaultListHtml = "";

  async function refreshQuota(force = false) {
    try {
      const r = await apiFetch(`/api/suite-quota${force ? "?refresh=1" : ""}`, { method: "GET" });
      if (!r.ok) return { ok: false, refreshed: false };
      const j = await r.json();
      const data = j.data;
      const grid = document.getElementById("nb-quota-grid");
      const badge = document.getElementById("nb-quota-plan-badge");
      const updEl = document.getElementById("nb-quota-updated-at");
      if (!grid) return { ok: Boolean(j.ok), refreshed: Boolean(j.refreshed), updatedAt: Number(data?.updatedAt || 0) };
      if (!data || !Array.isArray(data.groups) || data.groups.length === 0) {
        if (lastQuotaGridSig !== "__empty__") {
          lastQuotaGridSig = "__empty__";
          grid.innerHTML = `<div class="nb-empty-hint">正在等待宿主窗口或 Language Server 同步当前账号每周 / 5 小时模型配额池...</div>`;
        }
        return { ok: true, refreshed: Boolean(j.refreshed), updatedAt: 0 };
      }
      if (badge) {
        const nextBadge = `${data.planName || "Google AI"}${data.email ? " · " + maskAccountEmail(data.email) : ""}`;
        if (nextBadge !== lastQuotaBadgeText) {
          lastQuotaBadgeText = nextBadge;
          badge.textContent = nextBadge;
        }
      }
      if (updEl && data.updatedAt) {
        const dt = new Date(data.updatedAt);
        const nextUpd = `同步于 ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}:${String(dt.getSeconds()).padStart(2, "0")}`;
        if (nextUpd !== lastQuotaUpdatedText) {
          lastQuotaUpdatedText = nextUpd;
          updEl.textContent = nextUpd;
        }
      }
      const visibleGroups = data.groups.filter((g) => !/\bargon\b/i.test(String(g.weeklyBucketId || g.key || g.label || "")));
      if (visibleGroups.length === 0) {
        if (lastQuotaGridSig !== "__empty__") {
          lastQuotaGridSig = "__empty__";
          grid.innerHTML = `<div class="nb-empty-hint">正在等待宿主窗口或 Language Server 同步当前账号每周 / 5 小时模型配额池...</div>`;
        }
        return { ok: true, refreshed: Boolean(j.refreshed), updatedAt: Number(data?.updatedAt || 0) };
      }
      const renderedRows = visibleGroups.map((g) => {
        const wPct = typeof g.weeklyPct === "number" ? Math.max(0, Math.min(100, Math.round(g.weeklyPct))) : (typeof g.pct === "number" ? Math.round(g.pct) : null);
        const hPct = typeof g.fiveHourPct === "number" ? Math.max(0, Math.min(100, Math.round(g.fiveHourPct))) : null;
        const wReset = formatResetTime(g.weeklyResetTime || g.resetTime);
        const hReset = formatResetTime(g.fiveHourResetTime);
        return { label: g.label, wPct, hPct, wReset, hReset };
      });
      const nextGridSig = `${data.email || ""}|${renderedRows.map((x) => `${x.label}:${x.wPct}:${x.hPct}:${x.wReset}:${x.hReset}`).join("|")}`;
      const gridChanged = nextGridSig !== lastQuotaGridSig;
      // 零重绘护栏：配额与重置文本完全未变化时跳过 innerHTML 重建（0 DOM 重排 / 0 GPU 重新合成）
      if (gridChanged) {
        const hadPrev = Boolean(lastQuotaGridSig && lastQuotaGridSig !== "__empty__");
        lastQuotaGridSig = nextGridSig;
        grid.innerHTML = renderedRows
          .map((x) => {
            const wCol = pctColor(x.wPct);
            const hCol = pctColor(x.hPct);
            return `
            <div class="nb-quota-box">
              <div class="nb-quota-top">
                <span class="nb-quota-name">${esc(x.label)}</span>
                <span class="nb-muted">每周限额 <b class="nb-quota-pct" style="color:${wCol}">${x.wPct !== null ? x.wPct + "%" : "--"}</b></span>
              </div>
              <div class="nb-track">
                <div class="nb-fill" style="width:${x.wPct !== null ? x.wPct : 0}%;background:${wCol}"></div>
              </div>
              <div class="nb-muted">${esc(x.wReset || "每周共享配额池")}</div>
              ${
                x.hPct !== null
                  ? `<div class="nb-quota-5h">
                      <div class="nb-quota-top" style="margin-bottom:3px;">
                        <span class="nb-muted">5 小时限额</span>
                        <span class="nb-muted"><b class="nb-quota-pct" style="color:${hCol};font-size:11.5px;">${x.hPct}%</b>${x.hReset ? " · " + esc(x.hReset) : ""}</span>
                      </div>
                      <div class="nb-track" style="height:4px;">
                        <div class="nb-fill" style="width:${x.hPct}%;background:${hCol}"></div>
                      </div>
                    </div>`
                  : ""
              }
            </div>
          `;
          })
          .join("");
        // 额度实际发生跳变时顺带联动同步下方金库在线卡片，保证上下数字零时差一致
        if (hadPrev && !force) {
          syncAutoSwitch().catch(() => {});
        }
      }
      return { ok: true, refreshed: Boolean(j.refreshed), changed: gridChanged, updatedAt: Number(data?.updatedAt || 0) };
    } catch {
      return { ok: false, refreshed: false };
    }
  }

  async function runManualQuotaRefresh(btn) {
    if (!btn) return;
    await withButtonSpinner(btn, async () => {
      const qRes = await refreshQuota(true);
      await syncAutoSwitch();
      if (qRes?.refreshed) {
        const dt = qRes.updatedAt ? new Date(qRes.updatedAt) : new Date();
        const tm = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}:${String(dt.getSeconds()).padStart(2, "0")}`;
        showToast(`已实时刷新当前账号配额与金库状态（同步于 ${tm}）`);
      } else {
        showToast("已同步最近缓存配额（未连上实时接口，请确认 Antigravity 窗口已打开）");
      }
    }, { loadingLabel: "刷新中..." });
  }

  document.getElementById("nb-btn-refresh-quota")?.addEventListener("click", async (e) => {
    await runManualQuotaRefresh(e.currentTarget);
  });

  document.getElementById("nb-btn-refresh-vault-quota")?.addEventListener("click", async (e) => {
    await runManualQuotaRefresh(e.currentTarget);
  });

  // 4. 多账号备选金库与自动切号
  let latestOrderedEmails = [];
  let quotaSweepPollTimer = null;
  let quotaSweepObservedActive = false;
  let lastNotifiedSweepFinishedAt = 0;
  const SWEEP_BTN_DEFAULT_TITLE = "静默通过本地官方语言服务依次读取金库内全部账号的真实周/5h额度，完成后自动切回原账号（需对话空闲，冷却 5 分钟，不直连私有接口）";

  function stopQuotaSweepPolling() {
    if (quotaSweepPollTimer) {
      clearInterval(quotaSweepPollTimer);
      quotaSweepPollTimer = null;
    }
  }

  function startQuotaSweepPolling() {
    if (quotaSweepPollTimer) return;
    quotaSweepPollTimer = setInterval(() => {
      syncAutoSwitch().catch(() => {});
    }, 900);
  }

  function renderQuotaSweepState(sweep) {
    const s = sweep && typeof sweep === "object" ? sweep : null;
    const active = Boolean(s?.active);
    const sweepBtn = document.getElementById("nb-btn-sweep-all-quota");
    const refreshBtn = document.getElementById("nb-btn-refresh-vault-quota");
    const resetOfflineBtn = document.getElementById("nb-btn-reset-offline-quota");
    const banner = document.getElementById("nb-sweep-banner");
    const textEl = document.getElementById("nb-sweep-text");
    const barEl = document.getElementById("nb-sweep-bar");
    const fillEl = document.getElementById("nb-sweep-bar-fill");
    const cancelBtn = document.getElementById("nb-btn-cancel-sweep");
    const dismissBtn = document.getElementById("nb-btn-dismiss-sweep");

    if (sweepBtn) {
      sweepBtn.disabled = active;
      sweepBtn.classList.toggle("is-spinning", active);
      const sweepSpan = sweepBtn.querySelector("span");
      if (sweepSpan) sweepSpan.textContent = active ? "巡检中..." : "巡检全部额度";
      else sweepBtn.textContent = active ? "巡检中..." : "巡检全部额度";
      const cdSec = Number(s?.cooldownRemainingSec) || 0;
      sweepBtn.title = !active && cdSec > 0
        ? `${SWEEP_BTN_DEFAULT_TITLE}（冷却剩余约 ${cdSec >= 60 ? `${Math.ceil(cdSec / 60)} 分钟` : `${cdSec} 秒`}）`
        : SWEEP_BTN_DEFAULT_TITLE;
    }
    if (refreshBtn) refreshBtn.disabled = active;
    if (resetOfflineBtn) resetOfflineBtn.disabled = active;

    if (active) {
      quotaSweepObservedActive = true;
      startQuotaSweepPolling();
      if (banner) {
        banner.style.display = "flex";
        banner.classList.remove("is-warn");
      }
      if (textEl) {
        const msg = s.message || `正在巡检全部账号额度（${Number(s.completed) || 0}/${Number(s.total) || 0}）...`;
        textEl.textContent = maskEmailsInText(msg);
      }
      if (barEl) barEl.style.display = "";
      if (fillEl) {
        const total = Math.max(1, Number(s.total) || 1);
        const comp = Math.max(0, Math.min(total, Number(s.completed) || 0));
        const pct = s.phase === "restoring" ? 96 : Math.round((comp / total) * 100);
        fillEl.style.width = `${pct}%`;
      }
      if (cancelBtn) {
        cancelBtn.style.display = s.phase === "restoring" ? "none" : "inline-flex";
        cancelBtn.disabled = Boolean(s.cancelRequested);
        cancelBtn.textContent = s.cancelRequested ? "正在取消..." : "取消巡检";
      }
      if (dismissBtn) dismissBtn.style.display = "none";
      return;
    }

    stopQuotaSweepPolling();
    const finishedAt = Number(s?.finishedAt) || 0;
    if (quotaSweepObservedActive && finishedAt > 0 && finishedAt !== lastNotifiedSweepFinishedAt) {
      quotaSweepObservedActive = false;
      lastNotifiedSweepFinishedAt = finishedAt;
      refreshQuota(false).catch(() => {});
      if (s?.message) {
        showToast(maskEmailsInText(s.message));
      }
    }

    const showPersistentWarn = Boolean(
      s &&
      !s.dismissed &&
      finishedAt > 0 &&
      ((s.restored === false && s.phase === "restore_failed") || s.phase === "unsupported")
    );
    if (showPersistentWarn) {
      if (banner) {
        banner.style.display = "flex";
        banner.classList.add("is-warn");
      }
      if (textEl) textEl.textContent = maskEmailsInText(s.message || "巡检后切回原账号未完成确认，请手动点击「切换」或重载一次窗口。");
      if (barEl) barEl.style.display = "none";
      if (fillEl) fillEl.style.width = "0%";
      if (cancelBtn) cancelBtn.style.display = "none";
      if (dismissBtn) {
        dismissBtn.style.display = "inline-flex";
        dismissBtn.disabled = false;
      }
    } else if (banner) {
      banner.style.display = "none";
      banner.classList.remove("is-warn");
      if (barEl) barEl.style.display = "";
      if (dismissBtn) dismissBtn.style.display = "none";
    }
  }

  async function syncAutoSwitch() {
    try {
      const r = await apiFetch("/api/suite-auto-switch", { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      if (!j.ok) return;
      const cfg = j.config || {};
      const enEl = document.getElementById("nb-as-enabled");
      const poolEl = document.getElementById("nb-as-pool");
      const orderModeEl = document.getElementById("nb-as-order-mode");
      const weeklyEnEl = document.getElementById("nb-as-weekly-enabled");
      const thEl = document.getElementById("nb-as-threshold");
      const fiveHourEnEl = document.getElementById("nb-as-5h-enabled");
      const fiveHourThEl = document.getElementById("nb-as-5h-threshold");
      const cdEl = document.getElementById("nb-as-cooldown");
      const reloadEl = document.getElementById("nb-as-reload");
      const autoResumeEl = document.getElementById("nb-as-auto-resume");
      const resumePromptEl = document.getElementById("nb-as-resume-prompt");
      const countBadge = document.getElementById("nb-vault-count-badge");
      const activeBadge = document.getElementById("nb-autoswitch-active-badge");
      const summaryEl = document.getElementById("nb-as-summary");
      const listEl = document.getElementById("nb-as-order-list");

      const weeklyOn = cfg.weeklyEnabled !== false;
      const fiveHourOn = cfg.fiveHourEnabled !== false;
      const orderMode = cfg.orderMode === "manual" ? "manual" : "reset-priority";
      const isAutoOrder = orderMode === "reset-priority";
      const weeklyTh = Number.isFinite(Number(cfg.thresholdPct)) ? Number(cfg.thresholdPct) : 5;
      const fiveHourTh = Number.isFinite(Number(cfg.fiveHourThresholdPct)) ? Number(cfg.fiveHourThresholdPct) : 0;
      const autoResumeOn = cfg.autoResumeStopped !== false;
      const autoResumePromptVal = String(cfg.autoResumePrompt || "继续执行刚才因额度不足中断的任务").trim();

      const rawPoolKey = cfg.poolKey || "gemini-weekly";
      const normalizedPoolKey = /\bargon\b/i.test(rawPoolKey) ? "gemini-weekly" : rawPoolKey;
      if (enEl) enEl.checked = Boolean(cfg.enabled);
      if (poolEl) poolEl.value = normalizedPoolKey;
      if (orderModeEl) orderModeEl.value = orderMode;
      if (weeklyEnEl) weeklyEnEl.checked = weeklyOn;
      if (thEl) thEl.value = String(weeklyTh);
      if (fiveHourEnEl) fiveHourEnEl.checked = fiveHourOn;
      if (fiveHourThEl) fiveHourThEl.value = String(fiveHourTh);
      if (cdEl) cdEl.value = String(cfg.cooldownMinutes ?? 10);
      if (reloadEl) reloadEl.checked = cfg.reloadWindow !== false;
      if (autoResumeEl) autoResumeEl.checked = autoResumeOn;
      if (resumePromptEl && document.activeElement !== resumePromptEl) {
        resumePromptEl.value = autoResumePromptVal;
      }
      const totalAccounts = Number(j.vaultCount) || 0;
      const backupAccounts = Number.isFinite(Number(j.backupCount)) ? Number(j.backupCount) : Math.max(0, totalAccounts - (j.currentEmail ? 1 : 0));
      if (countBadge) {
        countBadge.textContent = totalAccounts > 0
          ? `共 ${totalAccounts} 个账号 · ${backupAccounts} 个备选`
          : "共 0 个账号";
      }

      const ruleParts = [];
      if (weeklyOn) ruleParts.push(`周≤${weeklyTh}%`);
      if (fiveHourOn) ruleParts.push(`5h≤${fiveHourTh}%`);
      const ruleText = ruleParts.length > 0 ? ruleParts.join(" · ") : `≤${weeklyTh}%`;

      const briefEl = document.getElementById("nb-as-strategy-brief");
      if (briefEl) {
        const poolNameMap = {
          "gemini-weekly": "Gemini 核心池",
          "3p-weekly": "Claude / GPT",
          "any-weekly": "任意模型池"
        };
        const poolDisplay = poolNameMap[normalizedPoolKey] || normalizedPoolKey;
        const orderDisplay = isAutoOrder ? "临近重置优先" : "固定顺位";
        const briefRules = [];
        if (weeklyOn) briefRules.push(`周剩余 ≤ ${weeklyTh}%`);
        if (fiveHourOn) briefRules.push(`5h 剩余 ≤ ${fiveHourTh}%`);
        const cdVal = cfg.cooldownMinutes ?? 10;
        briefEl.textContent = `策略：${poolDisplay} · ${orderDisplay} · ${briefRules.length ? briefRules.join(" / ") : "双规则关闭"} · 冷却 ${cdVal} 分钟${cfg.reloadWindow === false ? " · 不重载窗口" : ""}${autoResumeOn ? " · 自动续跑" : ""}`;
      }

      if (activeBadge) {
        activeBadge.style.display = cfg.enabled ? "inline-flex" : "none";
        activeBadge.textContent = j.nextTargetEmail
          ? `${ruleText} → ${maskAccountLocal(j.nextTargetEmail.split("@")[0])}`
          : `${ruleText} 自动切号`;
      }
      if (summaryEl) {
        const monParts = [];
        if (typeof j.monitoredPct === "number") {
          monParts.push(`周 ${j.monitoredPct}%${weeklyOn ? `(≤${weeklyTh}%)` : "(未启用)"}`);
        }
        if (typeof j.monitoredFiveHourPct === "number") {
          monParts.push(`5h ${j.monitoredFiveHourPct}%${fiveHourOn ? `(≤${fiveHourTh}%)` : "(未启用)"}`);
        }
        const monNote =
          monParts.length > 0
            ? `当前监控池「${j.monitoredLabel || j.monitoredFiveHourLabel || cfg.poolKey}」实时余量 ${monParts.join(" / ")} · `
            : "";
        const guardNote = j.deferredBusy
          ? " · ⏳ 已触达阈值，等待当前对话任务完成后自动切号"
          : j.pendingRefresh
          ? " · 🔄 正在预刷新目标账号 OAuth 凭据后再切换"
          : j.pendingConfirm
          ? " · 🔍 已检测到初次触线，正在进行 2 次独立实测确认"
          : j.autoSwitchWarning?.message
          ? ` · ⚠️ ${j.autoSwitchWarning.message}`
          : j.switchBounceWarning?.message
          ? ` · ⚠️ ${j.switchBounceWarning.message}`
          : j.keychainDesynced && j.keychainEmail && j.currentEmail
          ? ` · ⚠️ 钥匙串凭据（${j.keychainEmail}）与当前在线语言服务（${j.currentEmail}）不一致，建议点击当前账号或在需要时重启客户端对齐`
          : "";
        const coolNote = j.cooldownRemainingSec > 0 ? ` · 冷却剩余 ${Math.ceil(j.cooldownRemainingSec / 60)} 分钟` : "";
        const lastLog = cfg.lastSwitchAt
          ? (cfg.lastSwitchKind === "manual" || !cfg.lastTriggerReason
            ? ` · 上次手动切号：${cfg.lastSwitchFrom || ""} → ${cfg.lastSwitchTo || ""}`
            : ` · 上次自动切号：${cfg.lastSwitchFrom || ""} → ${cfg.lastSwitchTo || ""}（${cfg.lastTriggerReason}）`)
          : "";
        const activeAr = j.activeAutoResume || null;
        const lastAr = j.lastAutoResume || cfg.lastAutoResume || null;
        const resumeNote = activeAr
          ? (activeAr.status === "waiting_account"
            ? ` · ⏳ 等待新账号就绪后自动续跑中断会话${activeAr.total > 0 ? `（已识别 ${activeAr.total} 个）` : ""}`
            : ` · 🔄 正在自动续跑中断会话（已发送 ${activeAr.sent}/${activeAr.total}，待处理 ${activeAr.pending}）`)
          : lastAr && Number(lastAr.total) > 0
          ? ` · 上次自动续跑：已发送 ${lastAr.sent}/${lastAr.total} 个会话${lastAr.skipped > 0 ? `（跳过 ${lastAr.skipped}）` : ""}${lastAr.failed > 0 ? `（${lastAr.failed} 个需手动确认）` : ""}`
          : "";
        let earlierHintNote = "";
        if (isAutoOrder && j.earlierResetHint && j.earlierResetHint.email) {
          const hMs = Date.parse(String(j.earlierResetHint.weeklyResetTime || ""));
          let hTimeTag = "";
          if (Number.isFinite(hMs)) {
            const hd = new Date(hMs);
            hTimeTag = `${String(hd.getMonth() + 1).padStart(2, "0")}/${String(hd.getDate()).padStart(2, "0")} ${String(hd.getHours()).padStart(2, "0")}:${String(hd.getMinutes()).padStart(2, "0")}重置`;
          }
          earlierHintNote = ` · 💡 备选号 ${j.earlierResetHint.email} 周重置更早${hTimeTag ? `（${hTimeTag}）` : ""}，可按需优先切换避免周额度过期`;
        }
        const orderModeHint = isAutoOrder ? "已按周重置→5h重置临近度自动排序" : "可用 ↑/↓ 调整顺位";
        const rawSummary =
          j.vaultCount >= 2
            ? `${monNote}轮换队列已就绪（共 ${j.vaultCount} 个账号${j.nextTargetEmail ? "，下一顺位：" + j.nextTargetEmail : ""}），${orderModeHint}${earlierHintNote}${guardNote}${coolNote}${lastLog}${resumeNote}`
            : `${monNote}当前金库已存 ${j.vaultCount} 个账号。点击「+ 添加账号」通过官方 Google OAuth 一键登记其他账号（无需退出当前会话），也可切换登录后点「+ 保存当前账号入库」${guardNote}${lastLog}${resumeNote}`;
        summaryEl.textContent = maskEmailsInText(rawSummary);
      }
      const accounts = j.accounts || [];
      latestOrderedEmails = accounts.map((a) => a.email);
      const sweepState = j.quotaSweep || null;
      const sweepActive = Boolean(sweepState?.active);
      renderQuotaSweepState(sweepState);
      if (listEl) {
        const fmtSyncAgo = (ts) => {
          if (!ts) return "未同步";
          const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
          if (sec < 60) return "刚刚同步";
          const min = Math.floor(sec / 60);
          if (min < 60) return `${min}分钟前`;
          const hr = Math.floor(min / 60);
          if (hr < 24) return `${hr}小时前`;
          return `${Math.floor(hr / 24)}天前`;
        };
        const shortPoolName = (lbl, key) => {
          if (/3p|claude|gpt/i.test(key || lbl || "")) return "Claude/GPT";
          if (/gemini/i.test(key || lbl || "")) return "Gemini";
          return lbl || key;
        };
        const fmtShortReset = (iso) => {
          if (!iso) return "";
          const ms = Date.parse(iso);
          if (!Number.isFinite(ms)) return "";
          const d = new Date(ms);
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          const hh = String(d.getHours()).padStart(2, "0");
          const mi = String(d.getMinutes()).padStart(2, "0");
          return `${mm}/${dd} ${hh}:${mi}重置`;
        };
        const fmtShortFiveHourReset = (iso) => {
          if (!iso) return "";
          const ms = Date.parse(iso);
          if (!Number.isFinite(ms) || ms <= Date.now()) return "";
          const d = new Date(ms);
          const nowD = new Date();
          const sameDay =
            d.getFullYear() === nowD.getFullYear() &&
            d.getMonth() === nowD.getMonth() &&
            d.getDate() === nowD.getDate();
          const hh = String(d.getHours()).padStart(2, "0");
          const mi = String(d.getMinutes()).padStart(2, "0");
          if (sameDay) return `${hh}:${mi}重置`;
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const dd = String(d.getDate()).padStart(2, "0");
          return `${mm}/${dd} ${hh}:${mi}重置`;
        };
        const formatPlanTierBadge = (planName, isPro) => {
          const raw = String(planName || "").trim();
          const low = raw.toLowerCase();
          let label = "";
          let cls = "tier-pro";
          if (low.includes("ultra")) {
            label = "Ultra";
            cls = "tier-ultra";
          } else if (low.includes("enterprise") || low.includes("team")) {
            label = "Team";
            cls = "tier-pro";
          } else if (low.includes("pro") || low.includes("plus") || low.includes("max") || isPro) {
            label = "Pro";
            cls = "tier-pro";
          } else if (low.includes("free") || low.includes("standard")) {
            label = "Free";
            cls = "tier-free";
          } else if (raw) {
            label = raw;
            cls = "tier-pro";
          }
          if (!label) return "";
          return `<span class="nb-badge ${cls}" title="当前订阅档位：${esc(raw || label)}">${esc(label)}</span>`;
        };
        const nextListHtml = accounts
          .map((a, idx) => {
            const pools = (Array.isArray(a.pools) ? a.pools : []).filter(
              (p) => p && !/\bargon\b/i.test(String(p.key || p.label || ""))
            );
            const poolsHtml =
              pools.length > 0
                ? `<div class="nb-acct-pool-tags">${pools
                    .map((p) => {
                      const wPct = typeof p.effectiveWeeklyPct === "number" ? p.effectiveWeeklyPct : p.weeklyPct;
                      const hPct = typeof p.effectiveFiveHourPct === "number" ? p.effectiveFiveHourPct : p.fiveHourPct;
                      const minPct = hPct !== null && typeof hPct === "number" ? Math.min(wPct, hPct) : wPct;
                      const col = pctColor(minPct);
                      const resetText =
                        !p.resetRecovered && typeof wPct === "number" && wPct < 100 && p.weeklyResetTime
                          ? fmtShortReset(p.weeklyResetTime)
                          : "";
                      const wResetHtml = resetText
                        ? `<span class="nb-pool-reset">(${esc(resetText)})</span>`
                        : "";
                      const wText = p.resetRecovered
                        ? `周 已重置≈100%`
                        : `周 ${typeof wPct === "number" ? `${wPct}%` : "--"}${wResetHtml}`;
                      const hResetText =
                        !p.fiveHourResetRecovered && typeof hPct === "number" && hPct < 100 && p.fiveHourResetTime
                          ? fmtShortFiveHourReset(p.fiveHourResetTime)
                          : "";
                      const hResetHtml = hResetText
                        ? `<span class="nb-pool-reset">(${esc(hResetText)})</span>`
                        : "";
                      const hInner =
                        hPct !== null && typeof hPct === "number"
                          ? (p.fiveHourResetRecovered ? "5h 已重置≈100%" : `5h ${hPct}%${hResetHtml}`)
                          : "";
                      const hHtml = hInner
                        ? `<span class="nb-pool-sep" aria-hidden="true">·</span><span class="nb-pool-5h">${hInner}</span>`
                        : "";
                      const poolName = shortPoolName(p.label, p.key);
                      const hResetTip = hResetText ? ` · 5h ${hResetText}` : "";
                      const wResetTip = resetText ? ` · 周 ${resetText}` : "";
                      const chipTitle = `${poolName}${wResetTip}${hResetTip}`;
                      return `<span class="nb-pool-chip" style="color:${col};border-color:${col}44" title="${esc(chipTitle)}"><span class="nb-pool-name">${esc(poolName)}</span><span class="nb-pool-val"><span class="nb-pool-weekly">${wText}</span>${hHtml}</span></span>`;
                    })
                    .join("")}</div>`
                : (!a.isCurrent
                  ? `<div class="nb-acct-pool-tags"><span class="nb-pool-chip nb-pool-chip-muted">未切入同步额度（切入后由官方语言服务被动同步）</span></div>`
                  : "");
            const agoLabel = !a.isCurrent && a.manualResetAt
              ? "手动标记已重置"
              : (a.snapshotUpdatedAt ? fmtSyncAgo(a.snapshotUpdatedAt) : "");
            const agoTxt = agoLabel ? `<span class="nb-muted nb-order-ago">${esc(agoLabel)}</span>` : "";
            const tierBadgeHtml = formatPlanTierBadge(a.planName || (a.isCurrent ? j.currentPlanName : ""), Boolean(a.isPro));
            const isProbing = Boolean(sweepActive && sweepState?.currentEmail && a.email && a.email.toLowerCase() === String(sweepState.currentEmail).toLowerCase());
            const rankNum = Number(a.orderIndex) || (idx + 1);
            const rankCls = rankNum === 1 ? " is-rank-1" : (rankNum === 2 ? " is-rank-2" : (rankNum === 3 ? " is-rank-3" : ""));
            const rankReasonTip = String(a.rankReason || "").trim();
            const moveDisabledReason = a.isCurrent
              ? "当前在线账号固定在首位"
              : (isAutoOrder ? "当前为「临近重置优先」自动排序，如需手动调整请在编辑策略中切换为固定顺位" : "");
            return `
              <div class="nb-order-item${a.isCurrent ? " is-current" : ""}${a.isNext ? " is-next" : ""}${isProbing ? " is-probing" : ""}">
                <div class="nb-order-main">
                  <div class="nb-order-head">
                    <span class="nb-order-idx${rankCls}"${rankReasonTip ? ` title="${esc(rankReasonTip)}"` : ""}>#${rankNum}</span>
                    <span class="nb-order-email">${esc(maskAccountEmail(a.email))}</span>
                    ${tierBadgeHtml}
                    ${a.isCurrent ? `<span class="nb-badge ok">当前在线</span>` : ""}
                    ${a.isNext ? `<span class="nb-badge"${rankReasonTip ? ` title="${esc(rankReasonTip)}"` : ""}>下一顺位</span>` : ""}
                    ${isProbing ? `<span class="nb-badge">巡检中...</span>` : ""}
                    ${a.authInvalid ? `<span class="nb-badge danger" title="${esc(a.authError || "OAuth凭据已失效")}">凭据失效 · 需重登</span>` : ""}
                    ${agoTxt}
                  </div>
                  ${poolsHtml}
                </div>
                <div class="nb-order-actions">
                  <button type="button" class="nb-mini-btn" data-move="up" data-idx="${idx}" ${sweepActive || isAutoOrder || idx === 0 || a.isCurrent || (idx === 1 && accounts[0]?.isCurrent) ? "disabled" : ""} title="${esc(moveDisabledReason || "上移顺位")}">↑</button>
                  <button type="button" class="nb-mini-btn" data-move="down" data-idx="${idx}" ${sweepActive || isAutoOrder || idx === accounts.length - 1 || a.isCurrent ? "disabled" : ""} title="${esc(moveDisabledReason || "下移顺位")}">↓</button>
                  ${a.authInvalid ? `<button type="button" class="nb-mini-btn nb-mini-reauth" data-reauth="${esc(a.email)}" ${sweepActive ? "disabled" : ""} title="通过官方 Google OAuth 重新授权刷新凭据">重新授权</button>` : ""}
                  ${!a.isCurrent ? `<button type="button" class="nb-mini-btn" data-switch="${esc(a.email)}" ${sweepActive ? "disabled" : ""}>切换</button>` : ""}
                  ${!a.isCurrent ? `<button type="button" class="nb-mini-btn danger" data-delete="${esc(a.email)}" ${sweepActive ? "disabled" : ""} title="从备选金库移除">移除</button>` : ""}
                </div>
              </div>
            `;
          })
          .join("");

        // 零重绘护栏：多账号列表内容未变化时跳过 DOM 重建与事件重绑（同时避免冲掉「确认移除?」交互态）
        if (nextListHtml === lastVaultListHtml) return;
        lastVaultListHtml = nextListHtml;
        listEl.innerHTML = nextListHtml;

        listEl.querySelectorAll("button[data-move]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const idx = Number(btn.dataset.idx);
            const dir = btn.dataset.move === "up" ? -1 : 1;
            const targetIdx = idx + dir;
            if (targetIdx < 0 || targetIdx >= latestOrderedEmails.length) return;
            const nextOrder = [...latestOrderedEmails];
            const [moved] = nextOrder.splice(idx, 1);
            nextOrder.splice(targetIdx, 0, moved);
            await apiFetch("/api/suite-auto-switch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ accountOrder: nextOrder })
            });
            showToast("已更新账号轮换顺位");
            syncAutoSwitch();
          });
        });

        listEl.querySelectorAll("button[data-switch]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const email = btn.dataset.switch;
            btn.disabled = true;
            try {
              const r = await apiFetch("/api/accounts/switch", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, reloadWindow: document.getElementById("nb-as-reload")?.checked !== false })
              });
              const resJson = await r.json();
              showToast(resJson.ok ? `已切换至 ${maskAccountEmail(email)}，正在刷新宿主窗口...` : `切换失败：${resJson.error || ""}`);
              syncAutoSwitch();
            } finally {
              btn.disabled = false;
            }
          });
        });

        listEl.querySelectorAll("button[data-delete]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const email = btn.dataset.delete;
            if (btn.dataset.confirm !== "1") {
              btn.dataset.confirm = "1";
              btn.textContent = "确认移除?";
              setTimeout(() => {
                if (btn.isConnected && btn.dataset.confirm === "1") {
                  delete btn.dataset.confirm;
                  btn.textContent = "移除";
                }
              }, 3000);
              return;
            }
            btn.disabled = true;
            try {
              const r = await apiFetch("/api/accounts/delete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email })
              });
              const resJson = await r.json();
              showToast(resJson.ok ? `已从金库移除 ${maskAccountEmail(email)}` : `移除失败：${resJson.error || ""}`);
              syncAutoSwitch();
            } finally {
              btn.disabled = false;
            }
          });
        });

        listEl.querySelectorAll("button[data-reauth]").forEach((btn) => {
          btn.addEventListener("click", () => {
            openAddAccountModal({ loginHint: btn.dataset.reauth || "", mode: "oauth" });
          });
        });
      }
    } catch {}
  }

  async function saveAutoSwitchPolicy() {
    const enabled = Boolean(document.getElementById("nb-as-enabled")?.checked);
    const poolKey = document.getElementById("nb-as-pool")?.value || "gemini-weekly";
    const orderMode = document.getElementById("nb-as-order-mode")?.value === "manual" ? "manual" : "reset-priority";
    const weeklyEnabledEl = document.getElementById("nb-as-weekly-enabled");
    const fiveHourEnabledEl = document.getElementById("nb-as-5h-enabled");
    let weeklyEnabled = weeklyEnabledEl ? Boolean(weeklyEnabledEl.checked) : true;
    const fiveHourEnabled = fiveHourEnabledEl ? Boolean(fiveHourEnabledEl.checked) : true;
    if (enabled && !weeklyEnabled && !fiveHourEnabled) {
      weeklyEnabled = true;
      if (weeklyEnabledEl) weeklyEnabledEl.checked = true;
    }
    const parsePctInput = (elId, fallback) => {
      const raw = String(document.getElementById(elId)?.value ?? "").trim();
      if (raw === "") return fallback;
      const n = Number(raw);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(0, Math.min(95, Math.round(n)));
    };
    const thresholdPct = parsePctInput("nb-as-threshold", 5);
    const fiveHourThresholdPct = parsePctInput("nb-as-5h-threshold", 0);
    const cooldownRaw = Number(document.getElementById("nb-as-cooldown")?.value ?? 10);
    const cooldownMinutes = Number.isFinite(cooldownRaw) ? Math.max(1, Math.min(180, Math.round(cooldownRaw))) : 10;
    const reloadWindow = document.getElementById("nb-as-reload")?.checked !== false;
    const autoResumeStopped = document.getElementById("nb-as-auto-resume")?.checked !== false;
    const autoResumePrompt = String(document.getElementById("nb-as-resume-prompt")?.value || "").trim() || "继续执行刚才因额度不足中断的任务";
    const r = await apiFetch("/api/suite-auto-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled,
        poolKey,
        orderMode,
        weeklyEnabled,
        thresholdPct,
        fiveHourEnabled,
        fiveHourThresholdPct,
        cooldownMinutes,
        reloadWindow,
        autoResumeStopped,
        autoResumePrompt
      })
    });
    const j = await r.json();
    if (j.ok) {
      const ruleNotes = [];
      if (weeklyEnabled) ruleNotes.push(`周余 ≤ ${thresholdPct}%`);
      if (fiveHourEnabled) ruleNotes.push(`5h余 ≤ ${fiveHourThresholdPct}%`);
      const orderText = orderMode === "manual" ? "固定顺位" : "临近重置优先";
      showToast(enabled ? `已保存自动切号策略（${orderText} · ${ruleNotes.join(" 或 ")} · 冷却 ${cooldownMinutes} 分钟${autoResumeStopped ? " · 自动续跑" : ""}）` : `已保存顺位策略（${orderText}，低额度自动切号未开启）`);
      syncAutoSwitch();
    }
  }
  document.getElementById("nb-as-enabled")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-as-order-mode")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-as-weekly-enabled")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-as-5h-enabled")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-as-reload")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-as-auto-resume")?.addEventListener("change", saveAutoSwitchPolicy);
  document.getElementById("nb-btn-as-save")?.addEventListener("click", (e) => {
    withButtonSpinner(e.currentTarget, saveAutoSwitchPolicy, { loadingLabel: "保存中..." });
  });

  // 多账号头部「⋯ 更多」下拉菜单 & 折叠策略编辑面板
  const vaultMoreBtn = document.getElementById("nb-btn-vault-more");
  const vaultMoreMenu = document.getElementById("nb-vault-more-menu");
  function setVaultMoreOpen(open) {
    if (!vaultMoreMenu || !vaultMoreBtn) return;
    vaultMoreMenu.hidden = !open;
    vaultMoreBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  vaultMoreBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    setVaultMoreOpen(vaultMoreMenu ? vaultMoreMenu.hidden : false);
  });
  vaultMoreMenu?.addEventListener("click", () => {
    setVaultMoreOpen(false);
  });
  document.addEventListener("click", (e) => {
    if (!vaultMoreMenu || vaultMoreMenu.hidden) return;
    if (!vaultMoreMenu.contains(e.target) && !vaultMoreBtn?.contains(e.target)) {
      setVaultMoreOpen(false);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && vaultMoreMenu && !vaultMoreMenu.hidden) {
      setVaultMoreOpen(false);
    }
  });

  const asStrategyToggleBtn = document.getElementById("nb-btn-as-toggle-edit");
  const asStrategyPanel = document.getElementById("nb-as-strategy-panel");
  asStrategyToggleBtn?.addEventListener("click", () => {
    if (!asStrategyPanel) return;
    const nextOpen = asStrategyPanel.hidden;
    asStrategyPanel.hidden = !nextOpen;
    asStrategyToggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    asStrategyToggleBtn.textContent = nextOpen ? "收起策略 ▴" : "编辑策略 ▾";
  });
  document.getElementById("nb-btn-save-current-acct")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await apiFetch("/api/accounts/save-current", { method: "POST" });
      const j = await r.json();
      showToast(j.ok ? "已将当前登录账号凭据保存至引力金库" : `保存失败：${j.error || ""}`);
      syncAutoSwitch();
    } finally {
      b.disabled = false;
    }
  });
  document.getElementById("nb-btn-reset-offline-quota")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await apiFetch("/api/suite-auto-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetOfflineSnapshots: true })
      });
      const j = await r.json();
      showToast(j.ok ? "✓ 已将离线备选账号标记为 100% 已重置（切入后将自动回写最新实测额度）" : "操作失败，请重试");
      await syncAutoSwitch();
    } finally {
      b.disabled = false;
    }
  });
  document.getElementById("nb-btn-sweep-all-quota")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await apiFetch("/api/suite-quota/sweep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok && j.started) {
        quotaSweepObservedActive = true;
        if (j.status) renderQuotaSweepState(j.status);
        showToast("已启动静默全量额度巡检，请勿发起新对话...");
        await syncAutoSwitch();
      } else {
        if (j.status) renderQuotaSweepState(j.status);
        showToast(maskEmailsInText(j.error || "无法启动全量额度巡检"));
      }
    } catch {
      showToast("无法启动全量额度巡检，请稍后重试");
    } finally {
      if (!quotaSweepObservedActive) b.disabled = false;
    }
  });
  document.getElementById("nb-btn-cancel-sweep")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await apiFetch("/api/suite-quota/sweep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" })
      });
      const j = await r.json().catch(() => ({}));
      if (j.status) renderQuotaSweepState(j.status);
      showToast("已请求取消巡检，正在安全切回原账号...");
    } catch {}
  });
  document.getElementById("nb-btn-dismiss-sweep")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await apiFetch("/api/suite-quota/sweep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss" })
      });
      const j = await r.json().catch(() => ({}));
      if (j.status) renderQuotaSweepState(j.status);
      await syncAutoSwitch();
    } catch {
      b.disabled = false;
    }
  });
  document.getElementById("nb-btn-mask-accounts")?.addEventListener("click", async () => {
    const prev = maskAccountsState;
    maskAccountsState = !prev;
    syncMaskAccountsBtn();
    const saved = await persistAccountPrefs({ maskAccounts: maskAccountsState });
    if (saved === false) {
      maskAccountsState = prev;
      syncMaskAccountsBtn();
      showToast("保存隐私显示设置失败，已自动回滚");
      return;
    }
    await Promise.all([refreshQuota(false), syncAutoSwitch()]);
    showToast(maskAccountsState ? "已开启账号隐私脱敏，可安心截图分享" : "已恢复完整账号显示");
  });

  // 4.5 添加备选账号弹窗（同源 Google OAuth 浏览器授权 + Refresh Token 导入）
  const addAcctModal = document.getElementById("nb-add-account-modal");
  const addAcctSeg = document.getElementById("nb-add-acct-seg");
  const addAcctPanelOAuth = document.getElementById("nb-add-acct-panel-oauth");
  const addAcctPanelImport = document.getElementById("nb-add-acct-panel-import");
  const oauthStartBtn = document.getElementById("nb-btn-oauth-start");
  const oauthRegenBtn = document.getElementById("nb-btn-oauth-regen");
  const oauthStatusBox = document.getElementById("nb-oauth-status-box");
  const oauthUrlWrap = document.getElementById("nb-oauth-url-wrap");
  const oauthUrlInput = document.getElementById("nb-oauth-url-input");
  const oauthCopyBtn = document.getElementById("nb-btn-oauth-copy");
  const oauthCallbackWrap = document.getElementById("nb-oauth-callback-wrap");
  const oauthCallbackInput = document.getElementById("nb-oauth-callback-input");
  const oauthCompleteBtn = document.getElementById("nb-btn-oauth-complete");
  const importTokenInput = document.getElementById("nb-import-token-input");
  const importTokenSubmitBtn = document.getElementById("nb-btn-import-token-submit");
  const importTokenStatusBox = document.getElementById("nb-import-token-status");

  let oauthPollTimer = null;
  let activeOAuthSessionId = "";
  let activeOAuthStatus = "idle";
  let pendingOAuthLoginHint = "";

  async function copyTextToClipboard(text) {
    const value = String(text || "");
    if (!value) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.pointerEvents = "none";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function stopOAuthPolling() {
    if (oauthPollTimer) {
      clearTimeout(oauthPollTimer);
      oauthPollTimer = null;
    }
  }

  function setStatusBox(el, kind, text) {
    if (!el) return;
    el.classList.remove("is-waiting", "is-ok", "is-err");
    if (kind === "waiting") el.classList.add("is-waiting");
    else if (kind === "ok") el.classList.add("is-ok");
    else if (kind === "err") el.classList.add("is-err");
    el.style.display = text ? "" : "none";
    el.textContent = text || "";
  }

  function switchAddAccountMode(mode) {
    const nextMode = mode === "import" ? "import" : "oauth";
    if (addAcctSeg) {
      addAcctSeg.querySelectorAll("button[data-mode]").forEach((btn) => {
        const isActive = btn.dataset.mode === nextMode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
      });
    }
    if (addAcctPanelOAuth) addAcctPanelOAuth.style.display = nextMode === "oauth" ? "" : "none";
    if (addAcctPanelImport) addAcctPanelImport.style.display = nextMode === "import" ? "" : "none";
  }

  function applyOAuthSessionState(j) {
    if (!j || typeof j !== "object") return;
    if (j.sessionId) activeOAuthSessionId = j.sessionId;
    activeOAuthStatus = j.status || "idle";

    if (j.authUrl) {
      if (oauthUrlWrap) oauthUrlWrap.style.display = "";
      if (oauthUrlInput) oauthUrlInput.value = j.authUrl;
      if (oauthCallbackWrap) oauthCallbackWrap.style.display = "";
    }

    if (activeOAuthStatus === "pending") {
      const hintTxt = pendingOAuthLoginHint ? `（目标账号：${maskAccountEmail(pendingOAuthLoginHint)}）` : "";
      const msg = j.browserOpened
        ? `⏳ 已打开系统浏览器，请在网页中完成 Google 授权并允许访问${hintTxt}；授权后将自动回传并入库。`
        : `🔗 授权链接已生成${hintTxt}；请复制上方链接在浏览器打开，完成后若未自动回调可粘贴回调地址到下方。`;
      setStatusBox(oauthStatusBox, "waiting", msg);
    } else if (activeOAuthStatus === "exchanging") {
      setStatusBox(oauthStatusBox, "waiting", "🔄 已收到授权码，正在向 Google 验证令牌并写入本地金库...");
    } else if (activeOAuthStatus === "success") {
      stopOAuthPolling();
      const masked = maskAccountEmail(j.account?.email || "");
      const verb = j.account?.updated ? "已刷新并更新" : "已成功登记";
      setStatusBox(oauthStatusBox, "ok", `✓ ${verb}账号 ${masked} 至本地引力金库（未退出当前登录会话）。`);
      showToast(`已登记账号 ${masked}`);
      syncAutoSwitch();
    } else if (activeOAuthStatus === "error" || activeOAuthStatus === "expired" || activeOAuthStatus === "cancelled") {
      stopOAuthPolling();
      const errText = j.error || (activeOAuthStatus === "expired" ? "授权会话已过期，请重新生成链接" : "授权会话已取消");
      setStatusBox(oauthStatusBox, "err", `✕ ${errText}`);
    } else if (j.ok === false && j.error) {
      stopOAuthPolling();
      setStatusBox(oauthStatusBox, "err", `✕ ${j.error}`);
    }
  }

  async function pollOAuthStatus() {
    stopOAuthPolling();
    if (!addAcctModal || addAcctModal.style.display === "none") return;
    if (!activeOAuthSessionId) return;
    if (activeOAuthStatus !== "pending" && activeOAuthStatus !== "exchanging") return;

    try {
      const r = await apiFetch(`/api/accounts/oauth/status?sessionId=${encodeURIComponent(activeOAuthSessionId)}`, {
        method: "GET"
      });
      const j = await r.json();
      applyOAuthSessionState(j);
    } catch {}

    if (
      addAcctModal &&
      addAcctModal.style.display !== "none" &&
      (activeOAuthStatus === "pending" || activeOAuthStatus === "exchanging")
    ) {
      oauthPollTimer = setTimeout(pollOAuthStatus, 1200);
    }
  }

  async function startOAuthFlow({ openBrowser }) {
    stopOAuthPolling();
    if (oauthStartBtn) oauthStartBtn.disabled = true;
    if (oauthRegenBtn) oauthRegenBtn.disabled = true;
    setStatusBox(oauthStatusBox, "waiting", openBrowser ? "正在启动本地回环监听并打开浏览器..." : "正在生成一次性 PKCE 授权链接...");
    try {
      const r = await apiFetch("/api/accounts/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ openBrowser, loginHint: pendingOAuthLoginHint })
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        setStatusBox(oauthStatusBox, "err", `✕ 启动授权失败：${j.error || "未知错误"}`);
        return;
      }
      if (oauthCallbackInput) oauthCallbackInput.value = "";
      applyOAuthSessionState(j);
      if (j.status === "pending" || j.status === "exchanging") {
        oauthPollTimer = setTimeout(pollOAuthStatus, 1200);
      }
    } catch (err) {
      setStatusBox(oauthStatusBox, "err", `✕ 无法连接本地服务：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (oauthStartBtn) oauthStartBtn.disabled = false;
      if (oauthRegenBtn) oauthRegenBtn.disabled = false;
    }
  }

  async function completeManualOAuth() {
    const rawCallback = String(oauthCallbackInput?.value || "").trim();
    if (!rawCallback) {
      setStatusBox(oauthStatusBox, "err", "请先粘贴完整的 localhost 回调地址");
      return;
    }
    if (oauthCompleteBtn) oauthCompleteBtn.disabled = true;
    setStatusBox(oauthStatusBox, "waiting", "🔄 正在校验回调并向 Google 换取令牌...");
    try {
      const r = await apiFetch("/api/accounts/oauth/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: activeOAuthSessionId, callbackUrl: rawCallback })
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        setStatusBox(oauthStatusBox, "err", `✕ ${j.error || "完成授权失败"}`);
        return;
      }
      if (oauthCallbackInput) oauthCallbackInput.value = "";
      applyOAuthSessionState(j);
    } catch (err) {
      setStatusBox(oauthStatusBox, "err", `✕ 提交失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (oauthCompleteBtn) oauthCompleteBtn.disabled = false;
    }
  }

  async function submitImportToken() {
    const rawToken = String(importTokenInput?.value || "").trim();
    if (!rawToken) {
      setStatusBox(importTokenStatusBox, "err", "请先粘贴 Refresh Token、JSON 或 go-keyring-base64 凭据串");
      return;
    }
    if (importTokenSubmitBtn) importTokenSubmitBtn.disabled = true;
    setStatusBox(importTokenStatusBox, "waiting", "🔄 正在向 Google OAuth 校验令牌并获取账号邮箱...");
    try {
      const r = await apiFetch("/api/accounts/import-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: rawToken })
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        setStatusBox(importTokenStatusBox, "err", `✕ ${j.error || "导入失败"}`);
        return;
      }
      if (importTokenInput) importTokenInput.value = "";
      const masked = maskAccountEmail(j.account?.email || "");
      const verb = j.account?.updated ? "已刷新并更新" : "已成功导入";
      setStatusBox(importTokenStatusBox, "ok", `✓ ${verb}账号 ${masked} 至本地引力金库（未退出当前登录会话）。`);
      showToast(`已导入账号 ${masked}`);
      syncAutoSwitch();
    } catch (err) {
      setStatusBox(importTokenStatusBox, "err", `✕ 请求失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (importTokenSubmitBtn) importTokenSubmitBtn.disabled = false;
    }
  }

  function openAddAccountModal({ loginHint = "", mode = "oauth" } = {}) {
    if (!addAcctModal) return;
    stopOAuthPolling();
    activeOAuthSessionId = "";
    activeOAuthStatus = "idle";
    pendingOAuthLoginHint = String(loginHint || "").trim();
    switchAddAccountMode(mode);
    if (oauthUrlWrap) oauthUrlWrap.style.display = "none";
    if (oauthUrlInput) oauthUrlInput.value = "";
    if (oauthCallbackWrap) oauthCallbackWrap.style.display = "none";
    if (oauthCallbackInput) oauthCallbackInput.value = "";
    if (importTokenInput) importTokenInput.value = "";
    setStatusBox(importTokenStatusBox, "", "");
    const initTip = pendingOAuthLoginHint
      ? `准备为失效账号 ${maskAccountEmail(pendingOAuthLoginHint)} 重新授权；点击下方按钮在浏览器重新登录同意即可刷新凭据。`
      : "点击上方按钮发起 Google 授权；完成后页面将自动接收回环回调并登记入库。";
    setStatusBox(oauthStatusBox, "", initTip);
    addAcctModal.style.display = "flex";
  }

  function closeAddAccountModal() {
    stopOAuthPolling();
    const sid = activeOAuthSessionId;
    const statusNow = activeOAuthStatus;
    activeOAuthSessionId = "";
    activeOAuthStatus = "idle";
    pendingOAuthLoginHint = "";
    if (importTokenInput) importTokenInput.value = "";
    if (addAcctModal) addAcctModal.style.display = "none";
    if (sid && statusNow === "pending") {
      apiFetch("/api/accounts/oauth/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sid })
      }).catch(() => {});
    }
  }

  document.getElementById("nb-btn-add-account")?.addEventListener("click", () => {
    openAddAccountModal({ mode: "oauth" });
  });
  document.getElementById("nb-btn-close-add-account")?.addEventListener("click", closeAddAccountModal);
  document.getElementById("nb-btn-cancel-add-account")?.addEventListener("click", closeAddAccountModal);
  addAcctModal?.addEventListener("click", (e) => {
    if (e.target === addAcctModal) closeAddAccountModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && addAcctModal && addAcctModal.style.display !== "none") {
      closeAddAccountModal();
    }
  });
  addAcctSeg?.querySelectorAll("button[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchAddAccountMode(btn.dataset.mode || "oauth");
    });
  });
  oauthStartBtn?.addEventListener("click", () => startOAuthFlow({ openBrowser: true }));
  oauthRegenBtn?.addEventListener("click", () => startOAuthFlow({ openBrowser: false }));
  oauthCopyBtn?.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(oauthUrlInput?.value || "");
    showToast(ok ? "已复制 Google OAuth 授权链接" : "复制失败，请手动选中链接复制");
  });
  oauthCompleteBtn?.addEventListener("click", completeManualOAuth);
  importTokenSubmitBtn?.addEventListener("click", submitImportToken);

  // 5. 全量会话与全局 SQLite 遥测引擎 + 交互式图表 + 热力图
  const MODEL_COLORS = ["#3B82F6", "#F59E0B", "#10B981", "#8B5CF6", "#EC4899", "#06B6D4", "#6366F1", "#14B8A6"];

  const USD_TO_CNY = 7.25;

  function fmtUsdCny(usd, { decimals = 2, cnyDecimals = 2 } = {}) {
    const val = Math.max(0, Number(usd) || 0);
    const cny = val * USD_TO_CNY;
    return `$${val.toFixed(decimals)} | ¥${cny.toFixed(cnyDecimals)}`;
  }

  const TOOL_META = {
    run_command: { name: "终端命令执行", category: "执行", color: "#F59E0B" },
    view_file: { name: "文件与代码读取", category: "读取", color: "#00A67E" },
    read_file: { name: "文件与代码读取", category: "读取", color: "#00A67E" },
    list_dir: { name: "文件与代码读取", category: "读取", color: "#00A67E" },
    read_url_content: { name: "网页内容读取", category: "读取", color: "#00A67E" },
    replace_file_content: { name: "代码编辑与写入", category: "编辑", color: "#3B82F6" },
    edit_file: { name: "代码编辑与写入", category: "编辑", color: "#3B82F6" },
    write_to_file: { name: "代码编辑与写入", category: "编辑", color: "#3B82F6" },
    write_file: { name: "代码编辑与写入", category: "编辑", color: "#3B82F6" },
    grep_search: { name: "代码库检索", category: "检索", color: "#8B5CF6" },
    find_by_name: { name: "文件定位检索", category: "检索", color: "#8B5CF6" },
    search_web: { name: "联网搜索与文档", category: "联网", color: "#06B6D4" },
    invoke_subagent: { name: "多智能体协作", category: "协作", color: "#EC4899" },
    manage_subagents: { name: "多智能体协作", category: "协作", color: "#EC4899" },
    send_message: { name: "智能体间通信", category: "协作", color: "#EC4899" },
    define_subagent: { name: "定义子智能体", category: "协作", color: "#EC4899" },
    schedule: { name: "定时与任务调度", category: "调度", color: "#10B981" },
    manage_task: { name: "后台任务管理", category: "调度", color: "#10B981" },
    ask_question: { name: "用户交互确认", category: "交互", color: "#6366F1" },
    update_steps: { name: "进度清单更新", category: "扩展", color: "#948F85" },
    update_focus: { name: "当前焦点更新", category: "扩展", color: "#948F85" },
    search_marketplace: { name: "插件市场检索", category: "扩展", color: "#948F85" },
    swarm: { name: "多智能体集群", category: "协作", color: "#EC4899" },
    enter_plan_mode: { name: "切换规划模式", category: "扩展", color: "#948F85" },
    exit_plan_mode: { name: "确认执行计划", category: "扩展", color: "#948F85" }
  };

  function getToolMeta(rawName) {
    const known = TOOL_META[rawName];
    if (known) return known;
    return { name: rawName, category: "扩展", color: "#948F85" };
  }

  function formatModelDisplay(modelId, modelName) {
    const id = String(modelId || "").trim();
    const rawName = String(modelName || id || "未知模型").trim();
    const base = rawName.replace(/\s*\((High|Medium|Low)\)\s*$/i, "").trim() || rawName;
    const low = `${id} ${rawName}`.toLowerCase();
    const tierZh = /\bhigh\b|\(high\)/i.test(low)
      ? "高"
      : /\bmedium\b|\(medium\)/i.test(low)
        ? "中"
        : /\blow\b|\(low\)/i.test(low)
          ? "低"
          : "";

    if (low.includes("neon")) return `${base} (霓虹·${tierZh ? tierZh + "阶推理" : "高阶推理"})`;
    if (low.includes("argon")) return `${base} (氩·${tierZh ? tierZh + "阶推理" : "高阶推理"})`;
    if (low.includes("hydrogen")) return `${base} (氢·${tierZh ? tierZh + "速推理" : "高速推理"})`;
    if (low.includes("carbon")) return `${base} (碳·${tierZh ? tierZh + "阶旗舰" : "旗舰推理"})`;
    if (low.includes("flash")) return `${base} (闪速轻量)`;
    if (low.includes("claude") && low.includes("opus")) return `${base} (旗舰${tierZh ? "·" + tierZh : "思考"})`;
    if (low.includes("claude") && low.includes("sonnet")) return `${base} (均衡高效${tierZh ? "·" + tierZh : ""})`;
    if (low.includes("claude") && low.includes("haiku")) return `${base} (极速轻量)`;
    if (low.includes("gpt")) return `${base} (通用推理${tierZh ? "·" + tierZh : ""})`;
    if (low.includes("2.5") || low.includes("pro")) return `${base} (专业推理)`;
    return `${base} (${tierZh ? tierZh + "档模型" : "智能推理"})`;
  }

  function getModelPricing(idOrName) {
    const s = String(idOrName || "").toLowerCase();
    if (!s) return { inputRate: 0, outputRate: 0, cacheRate: 0 };
    if (s.includes("claude")) {
      if (s.includes("opus")) return { inputRate: 15, outputRate: 75, cacheRate: 1.5 };
      if (s.includes("haiku")) return { inputRate: 0.8, outputRate: 4, cacheRate: 0.08 };
      return { inputRate: 3, outputRate: 15, cacheRate: 0.3 };
    }
    if (s.includes("gpt")) return { inputRate: 2.5, outputRate: 10, cacheRate: 0.25 };
    if (!s.includes("gemini")) return { inputRate: 0, outputRate: 0, cacheRate: 0 };
    if (s.includes("carbon") || s.includes("argon") || s.includes("neon")) {
      return { inputRate: 2, outputRate: 10, cacheRate: 0.2 };
    }
    if (s.includes("hydrogen")) return { inputRate: 1.5, outputRate: 7.5, cacheRate: 0.15 };
    if (s.includes("pro") || s.includes("2.5")) return { inputRate: 1.25, outputRate: 10, cacheRate: 0.125 };
    return { inputRate: 0.75, outputRate: 3.75, cacheRate: 0.075 };
  }

  function calcCost(idOrName, inTok, outTok, cacheRead) {
    const r = getModelPricing(idOrName);
    return ((Number(inTok) || 0) * r.inputRate + (Number(outTok) || 0) * r.outputRate + (Number(cacheRead) || 0) * r.cacheRate) / 1e6;
  }

  function calcCacheSavings(idOrName, cacheRead) {
    const r = getModelPricing(idOrName);
    return ((Number(cacheRead) || 0) * Math.max(0, r.inputRate - r.cacheRate)) / 1e6;
  }

  function formatDateKeyLocal(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseDateKeyLocal(key) {
    const [y, m, d] = String(key || "").split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function shortDateLabel(key) {
    const dt = parseDateKeyLocal(key);
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  function enumerateDateKeys(startDate, endDate) {
    const res = [];
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    while (cur <= end && res.length < 2000) {
      res.push(formatDateKeyLocal(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return res;
  }

  const MIN_PLAUSIBLE_STAT_DATE = "2020-01-01";

  function resolveAllHistoryDateBounds(today) {
    const ov = cachedOverview;
    const todayKey = formatDateKeyLocal(today);
    const maxFutureDate = new Date(today.getFullYear() + 1, today.getMonth(), today.getDate());
    const maxPlausibleKey = formatDateKeyLocal(maxFutureDate);
    const validKeySet = new Set();
    const allKeySet = new Set();
    const consider = (k) => {
      const s = String(k || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return;
      allKeySet.add(s);
      if (s >= MIN_PLAUSIBLE_STAT_DATE && s <= maxPlausibleKey) {
        validKeySet.add(s);
      }
    };
    if (Array.isArray(ov?.timeRangeSeries)) {
      for (const row of ov.timeRangeSeries) {
        if (!row) continue;
        const tot = (row.inputTok || 0) + (row.outTok || 0) + (row.cacheRead || 0) + (row.requests || 0);
        if (tot > 0) consider(row.date);
      }
    }
    for (const dict of [ov?.dailyModelStats, ov?.dailyToolStats, ov?.dailyProjectStats, ov?.dailyAccountStats]) {
      if (dict && typeof dict === "object") {
        for (const k of Object.keys(dict)) consider(k);
      }
    }
    if (validKeySet.size === 0) {
      if (allKeySet.size > 0) {
        return Array.from(allKeySet).sort();
      }
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      return enumerateDateKeys(start, today);
    }
    const sortedValid = Array.from(validKeySet).sort();
    const minKey = sortedValid[0];
    const maxKey = sortedValid[sortedValid.length - 1];
    const minDate = parseDateKeyLocal(minKey);
    const endDate = maxKey > todayKey ? parseDateKeyLocal(maxKey) : today;
    const spanDays = Math.round((endDate.getTime() - minDate.getTime()) / 86400000) + 1;
    if (spanDays > 2000) {
      return sortedValid;
    }
    return enumerateDateKeys(minDate, endDate);
  }

  function resolveRangeSpec(rangeKey, customStart, customEnd) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const labels = {
      session: { zh: "当前会话", en: "Active Session" },
      today: { zh: "今日", en: "Today" },
      yesterday: { zh: "昨日", en: "Yesterday" },
      "this-week": { zh: "本周", en: "This Week" },
      "this-month": { zh: "本月", en: "This Month" },
      "last-7-days": { zh: "近 7 天", en: "Last 7 Days" },
      "last-30-days": { zh: "近 30 天", en: "Last 30 Days" },
      all: { zh: "全部", en: "All Time" },
      custom: { zh: "自定义", en: "Custom Range" }
    };
    const meta = labels[rangeKey] || labels["last-30-days"];
    let dates = [];
    if (rangeKey === "today") {
      dates = [formatDateKeyLocal(today)];
    } else if (rangeKey === "yesterday") {
      const yest = new Date(today);
      yest.setDate(yest.getDate() - 1);
      dates = [formatDateKeyLocal(yest)];
    } else if (rangeKey === "this-week") {
      const dow = (today.getDay() + 6) % 7; // Mon = 0
      const start = new Date(today);
      start.setDate(start.getDate() - dow);
      dates = enumerateDateKeys(start, today);
    } else if (rangeKey === "this-month") {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      dates = enumerateDateKeys(start, today);
    } else if (rangeKey === "last-7-days") {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      dates = enumerateDateKeys(start, today);
    } else if (rangeKey === "all") {
      dates = resolveAllHistoryDateBounds(today);
    } else if (rangeKey === "custom" && customStart && customEnd) {
      const s = parseDateKeyLocal(customStart);
      const e = parseDateKeyLocal(customEnd);
      dates = s <= e ? enumerateDateKeys(s, e) : enumerateDateKeys(e, s);
    } else if (rangeKey !== "session") {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      dates = enumerateDateKeys(start, today);
    }
    return {
      range: rangeKey,
      labelZh: meta.zh,
      labelEn: meta.en,
      dates,
      dateSet: new Set(dates)
    };
  }

  function medianFromHist(tpsHist) {
    if (!tpsHist || typeof tpsHist !== "object") return 0;
    const entries = Object.entries(tpsHist)
      .map(([k, c]) => [Number(k), Number(c) || 0])
      .filter(([v, c]) => Number.isFinite(v) && v > 0 && c > 0)
      .sort((a, b) => a[0] - b[0]);
    const total = entries.reduce((acc, [, c]) => acc + c, 0);
    if (total <= 0) return 0;
    let seen = 0;
    const mid = total * 0.5;
    for (const [v, c] of entries) {
      seen += c;
      if (seen >= mid) return Math.round(v);
    }
    return entries[entries.length - 1][0];
  }

  function quantile(sortedArr, q) {
    if (!sortedArr.length) return 0;
    const pos = (sortedArr.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sortedArr[base + 1] !== undefined) {
      return sortedArr[base] + rest * (sortedArr[base + 1] - sortedArr[base]);
    }
    return sortedArr[base];
  }

  let cachedOverview = null;
  let cachedSession = null;
  let activeRange = lsGet("nb.analytics.range", "last-30-days");
  let projectsScope = lsGet("nb.analytics.projectScope", "follow");
  let accountsScope = lsGet("nb.analytics.accountScope", "follow");
  function normalizeHeatmapDays(v) {
    const n = Number(v);
    return n === 90 || n === 365 ? n : 30;
  }

  function normalizeAccountViewMode(v) {
    return v === "split" ? "split" : "merged";
  }

  let accountPrefs = {
    hideUntracked: lsGet("nb.analytics.hideUntracked", "0") === "1",
    assignUntrackedTo: lsGet("nb.analytics.assignUntrackedTo", ""),
    heatmapDays: normalizeHeatmapDays(lsGet("nb.analytics.heatmapDays", "30")),
    maskAccounts: maskAccountsState,
    accountViewMode: normalizeAccountViewMode(lsGet("nb.analytics.accountViewMode", "merged"))
  };
  let customStart = lsGet("nb.analytics.customStart", formatDateKeyLocal(new Date(Date.now() - 6 * 86400000)));
  let customEnd = lsGet("nb.analytics.customEnd", formatDateKeyLocal(new Date()));

  const customStartEl = document.getElementById("nb-custom-start");
  const customEndEl = document.getElementById("nb-custom-end");
  if (customStartEl) customStartEl.value = customStart;
  if (customEndEl) customEndEl.value = customEnd;
  document.querySelectorAll("#nb-range-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.range === activeRange);
  });
  const initCustomRow = document.getElementById("nb-custom-range-row");
  if (initCustomRow) initCustomRow.style.display = activeRange === "custom" ? "flex" : "none";
  document.querySelectorAll("#nb-projects-scope-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.scope === projectsScope);
  });
  document.querySelectorAll("#nb-accounts-scope-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.scope === accountsScope);
  });

  // 商业 API 单价表悬浮窗
  const costInfoBtn = document.getElementById("nb-cost-info-btn");
  if (costInfoBtn) {
    const pricingRows = [
      { name: "Gemini 4 Carbon / Neon", color: "#3B82F6", inR: 2.0, outR: 10.0, cR: 0.2 },
      { name: "Gemini 4 Hydrogen", color: "#06B6D4", inR: 1.5, outR: 7.5, cR: 0.15 },
      { name: "Gemini 3.8 Flash", color: "#10B981", inR: 0.75, outR: 3.75, cR: 0.075 },
      { name: "Claude Opus / Sonnet", color: "#EC4899", inR: 15.0, outR: 75.0, cR: 1.5 }
    ];
    const pricingHtml = `
      <div class="nb-tip-head"><span>商业 API 参考单价</span><span class="nb-tip-tag">per 1M tok · $1≈¥${USD_TO_CNY}</span></div>
      <table class="nb-tip-table">
        <thead><tr><th>Model</th><th>Input</th><th>Output</th><th>Cache</th></tr></thead>
        <tbody>
          ${pricingRows
            .map(
              (r) =>
                `<tr><td><i class="nb-dot" style="background:${r.color}"></i>${r.name}</td><td>${fmtUsdCny(r.inR, { decimals: 2, cnyDecimals: 1 })}</td><td>${fmtUsdCny(r.outR, { decimals: 2, cnyDecimals: 1 })}</td><td>${fmtUsdCny(r.cR, { decimals: 3, cnyDecimals: 2 })}</td></tr>`
            )
            .join("")}
        </tbody>
      </table>
    `;
    costInfoBtn.addEventListener("mouseenter", (e) => showPopover(pricingHtml, e.clientX, e.clientY));
    costInfoBtn.addEventListener("mouseleave", () => hidePopover(60));
  }

  function extractTpsExtrema(tpsHist, scatterPts, speedBuckets, fallbackAvg = 0) {
    const samples = [];
    if (tpsHist && typeof tpsHist === "object") {
      for (const [k, v] of Object.entries(tpsHist)) {
        const val = Math.round(Number(k));
        const cnt = Number(v) || 0;
        if (Number.isFinite(val) && val > 0 && val < 50000 && cnt > 0) {
          samples.push(val);
        }
      }
    }
    if (Array.isArray(scatterPts)) {
      for (const pt of scatterPts) {
        const val = Math.round(Number(pt?.speed) || 0);
        if (Number.isFinite(val) && val > 0 && val < 50000) {
          samples.push(val);
        }
      }
    }
    if (Array.isArray(speedBuckets)) {
      for (const b of speedBuckets) {
        for (const m of Object.values(b?.models || {})) {
          const val = Math.round(Number(m?.tps) || 0);
          if (Number.isFinite(val) && val > 0 && val < 50000) {
            samples.push(val);
          }
        }
      }
    }
    if (samples.length === 0) {
      const fb = Math.round(Number(fallbackAvg) || 0);
      return fb > 0 ? { peakTps: fb, minTps: fb, sampleCount: 1 } : { peakTps: 0, minTps: 0, sampleCount: 0 };
    }
    let peakTps = samples[0];
    let minTps = samples[0];
    for (let i = 1; i < samples.length; i++) {
      if (samples[i] > peakTps) peakTps = samples[i];
      if (samples[i] < minTps) minTps = samples[i];
    }
    return {
      peakTps,
      minTps,
      sampleCount: samples.length
    };
  }

  let latestRenderedAgg = null;
  let latestRenderedSpec = null;
  let tpsMonitorState = {
    enabled: lsGet("nb.tps.monitor.enabled", "1") !== "0",
    peakTps: 0,
    minTps: 0,
    avgTps: 0,
    sampleCount: 0,
    lastTps: 0
  };

  function buildRangeAggregate(overview, session, spec) {
    if (spec.range === "session") {
      if (!session) return null;
      const t = session.totalTokens || { input: 0, output: 0, cacheRead: 0, thinking: 0, total: 0 };
      const steps = Array.isArray(session.steps) ? session.steps : [];
      const activityBars = steps.map((s, idx) => ({
        label: `#${s.idx || idx + 1}`,
        fullLabel: `Step #${s.idx || idx + 1}${s.modelName ? " · " + s.modelName : ""}`,
        inTok: s.inTok || 0,
        outTok: s.outTok || 0,
        cacheRead: s.cacheRead || 0,
        requests: 1
      }));
      const models = (session.models || []).map((m) => ({
        ...m,
        inTok: m.inputTok ?? m.inTok ?? 0,
        outTok: m.outTok ?? 0,
        cacheRead: m.cacheRead ?? 0,
        thinkTok: m.thinkTok ?? 0
      }));
      const acctCost = (session.accounts || []).reduce((acc, a) => acc + (a.cost || 0), 0);
      const modelCost = models.reduce((acc, m) => acc + calcCost(m.modelId || m.modelName, m.inTok, m.outTok, m.cacheRead), 0);
      const cost = acctCost > 0 ? acctCost : modelCost;
      const speedSeries = buildSessionSpeedSeries(session);
      const stepTpsVals = steps.map((s) => Math.round(Number(s.tokPerSec) || 0)).filter((v) => v > 0 && v < 50000);
      const avgSessionTps = Math.round(Number(session.avgTokPerSec) || 0);
      const peakSessionTps = stepTpsVals.length > 0 ? Math.max(...stepTpsVals) : avgSessionTps;
      const minSessionTps = stepTpsVals.length > 0 ? Math.min(...stepTpsVals) : avgSessionTps;
      const scatterPts = steps
        .filter((s) => (s.ttft || 0) > 0 && (s.totDur || 0) > 0)
        .map((s, idx) => ({
          ttft: Number(s.ttft) || 0,
          totDur: Number(s.totDur) || 0,
          outTok: Number(s.outTok) || 0,
          speed: Number(s.tokPerSec) || 0,
          label: `Step #${s.idx || idx + 1}`
        }));
      const projects = session.project
        ? [{ ...session.project, conversationCount: 1, tokenCount: t.total || 0, inputTok: t.input || 0, outTok: t.output || 0, cacheRead: t.cacheRead || 0, requests: session.totalRequests || 0 }]
        : [];
      return {
        isSession: true,
        totalTokens: t,
        requests: session.totalRequests || 0,
        userTurns: session.sessionTurns || 0,
        avgTokPerSec: avgSessionTps,
        p50TokPerSec: Math.round(Number(session.p50TokPerSec || session.e2eTokPerSec) || 0),
        peakTokPerSec: peakSessionTps,
        minTokPerSec: minSessionTps,
        tpsSampleCount: stepTpsVals.length,
        avgTurnLatency: Number(session.avgTurnLatency) || 0,
        avgTtft: Number(session.avgTtft) || 0,
        cacheEfficiency: Number(session.cacheEfficiency) || 0,
        estimatedCost: cost,
        activityBars,
        models,
        speedSeries,
        scatterPts,
        tools: session.tools || [],
        projects,
        accounts: session.accounts || []
      };
    }

    if (!overview) return null;
    const isSingleDay = spec.range === "today" || spec.range === "yesterday";
    const seriesByDate = new Map((overview.timeRangeSeries || []).map((d) => [d.date, d]));

    let inTok = 0;
    let outTok = 0;
    let cacheRead = 0;
    let thinkTok = 0;
    let requests = 0;
    let userTurns = 0;
    let effOutTok = 0;
    let effSec = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let turnDurSum = 0;
    let validTurnCount = 0;
    const tpsHist = {};
    const scatterPts = [];
    const activityBars = [];

    if (isSingleDay && spec.dates.length === 1) {
      const targetDate = spec.dates[0];
      const hourMap = new Map((overview.hourlySeries || []).map((h) => [h.hourKey, h]));
      for (let hr = 0; hr < 24; hr++) {
        const hKey = `${targetDate} ${String(hr).padStart(2, "0")}:00`;
        const row = hourMap.get(hKey);
        if (row) {
          inTok += row.inputTok || 0;
          outTok += row.outTok || 0;
          cacheRead += row.cacheRead || 0;
          thinkTok += row.thinkTok || 0;
          requests += row.requests || 0;
          userTurns += row.userTurns || 0;
          effOutTok += row.effOutTok || 0;
          effSec += row.effSec || 0;
          ttftSum += row.ttftSum || 0;
          ttftCount += row.ttftCount || 0;
          turnDurSum += row.turnDurSum || 0;
          validTurnCount += row.validTurnCount || 0;
          if (row.tpsHist) {
            for (const [k, v] of Object.entries(row.tpsHist)) {
              tpsHist[k] = (tpsHist[k] || 0) + v;
            }
          }
        }
        activityBars.push({
          label: `${String(hr).padStart(2, "0")}:00`,
          fullLabel: hKey,
          inTok: row?.inputTok || 0,
          outTok: row?.outTok || 0,
          cacheRead: row?.cacheRead || 0,
          requests: row?.requests || 0
        });
      }
      const dayRow = seriesByDate.get(targetDate);
      if (dayRow?.latencySamples) {
        for (const pt of dayRow.latencySamples) {
          if ((pt.ttft || 0) > 0 && (pt.totDur || 0) > 0) scatterPts.push({ ...pt, label: targetDate });
        }
      }
    } else {
      for (const dtKey of spec.dates) {
        const row = seriesByDate.get(dtKey);
        if (row) {
          inTok += row.inputTok || 0;
          outTok += row.outTok || 0;
          cacheRead += row.cacheRead || 0;
          thinkTok += row.thinkTok || 0;
          requests += row.requests || 0;
          userTurns += row.userTurns || 0;
          effOutTok += row.effOutTok || 0;
          effSec += row.effSec || 0;
          ttftSum += row.ttftSum || 0;
          ttftCount += row.ttftCount || 0;
          turnDurSum += row.turnDurSum || 0;
          validTurnCount += row.validTurnCount || 0;
          if (row.tpsHist) {
            for (const [k, v] of Object.entries(row.tpsHist)) {
              tpsHist[k] = (tpsHist[k] || 0) + v;
            }
          }
          if (Array.isArray(row.latencySamples)) {
            for (const pt of row.latencySamples) {
              if ((pt.ttft || 0) > 0 && (pt.totDur || 0) > 0) scatterPts.push({ ...pt, label: dtKey });
            }
          }
        }
        activityBars.push({
          label: shortDateLabel(dtKey),
          fullLabel: dtKey,
          inTok: row?.inputTok || 0,
          outTok: row?.outTok || 0,
          cacheRead: row?.cacheRead || 0,
          requests: row?.requests || 0
        });
      }
    }

    // 聚合模型统计 + 模型速度趋势
    const modelMap = new Map();
    const speedBuckets = [];
    if (isSingleDay && spec.dates.length === 1 && overview.hourlyModelStats) {
      const targetDate = spec.dates[0];
      for (let hr = 0; hr < 24; hr++) {
        const hKey = `${targetDate} ${String(hr).padStart(2, "0")}:00`;
        const hModels = overview.hourlyModelStats[hKey];
        if (!hModels) continue;
        const slotModels = {};
        for (const [mKey, m] of Object.entries(hModels)) {
          if (!mKey || mKey === "unknown" || (m.modelName || "").toLowerCase().includes("unknown")) continue;
          const prev = modelMap.get(mKey) || { modelId: m.modelId || mKey, modelName: m.modelName || mKey, inTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 0, effOutTok: 0, effSec: 0, ttftSec: 0 };
          prev.inTok += m.inTok || 0;
          prev.outTok += m.outTok || 0;
          prev.cacheRead += m.cacheRead || 0;
          prev.thinkTok += m.thinkTok || 0;
          prev.requests += m.requests || 0;
          prev.effOutTok += m.effOutTok || 0;
          prev.effSec += m.effSec || 0;
          prev.ttftSec += m.ttftSec || 0;
          modelMap.set(mKey, prev);
          if ((m.effOutTok || 0) > 0 && (m.effSec || 0) > 0) {
            slotModels[mKey] = { modelId: prev.modelId, modelName: prev.modelName, tps: Math.round(m.effOutTok / m.effSec), requests: m.requests || 0 };
          }
        }
        if (Object.keys(slotModels).length > 0) {
          speedBuckets.push({ label: `${String(hr).padStart(2, "0")}:00`, fullLabel: hKey, models: slotModels });
        }
      }
    } else if (overview.dailyModelStats) {
      for (const dtKey of spec.dates) {
        const dModels = overview.dailyModelStats[dtKey];
        if (!dModels) continue;
        const slotModels = {};
        for (const [mKey, m] of Object.entries(dModels)) {
          if (!mKey || mKey === "unknown" || (m.modelName || "").toLowerCase().includes("unknown")) continue;
          const prev = modelMap.get(mKey) || { modelId: m.modelId || mKey, modelName: m.modelName || mKey, inTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 0, effOutTok: 0, effSec: 0, ttftSec: 0 };
          prev.inTok += m.inTok || 0;
          prev.outTok += m.outTok || 0;
          prev.cacheRead += m.cacheRead || 0;
          prev.thinkTok += m.thinkTok || 0;
          prev.requests += m.requests || 0;
          prev.effOutTok += m.effOutTok || 0;
          prev.effSec += m.effSec || 0;
          prev.ttftSec += m.ttftSec || 0;
          modelMap.set(mKey, prev);
          if ((m.effOutTok || 0) > 0 && (m.effSec || 0) > 0) {
            slotModels[mKey] = { modelId: prev.modelId, modelName: prev.modelName, tps: Math.round(m.effOutTok / m.effSec), requests: m.requests || 0 };
          }
        }
        if (Object.keys(slotModels).length > 0) {
          speedBuckets.push({ label: shortDateLabel(dtKey), fullLabel: dtKey, models: slotModels });
        }
      }
    }

    const models = Array.from(modelMap.values())
      .map((m) => ({
        ...m,
        totalTokens: m.inTok + m.outTok + m.cacheRead,
        avgTps: m.effSec > 0 ? Math.round(m.effOutTok / m.effSec) : 0,
        avgTtft: m.requests > 0 ? Math.round((m.ttftSec / m.requests) * 100) / 100 : 0
      }))
      .filter((m) => m.totalTokens > 0 || m.requests > 0)
      .sort((a, b) => b.totalTokens - a.totalTokens);

    const modelEstimatedCost = models.reduce((acc, m) => acc + calcCost(m.modelId || m.modelName, m.inTok, m.outTok, m.cacheRead), 0);

    // 聚合工具分布
    const toolCounts = new Map();
    if (overview.dailyToolStats) {
      for (const dtKey of spec.dates) {
        const dtTools = overview.dailyToolStats[dtKey];
        if (!dtTools) continue;
        for (const [rawName, cnt] of Object.entries(dtTools)) {
          toolCounts.set(rawName, (toolCounts.get(rawName) || 0) + (Number(cnt) || 0));
        }
      }
    }
    const toolTotal = Array.from(toolCounts.values()).reduce((a, b) => a + b, 0);
    const tools = Array.from(toolCounts.entries())
      .map(([rawName, count]) => {
        const meta = getToolMeta(rawName);
        return {
          rawName,
          name: meta.name,
          category: meta.category,
          color: meta.color,
          count,
          percentage: toolTotal > 0 ? Math.round((count / toolTotal) * 1000) / 10 : 0
        };
      })
      .sort((a, b) => b.count - a.count);

    // 聚合工作区分布
    const projMap = new Map();
    const projConvSets = new Map();
    if (overview.dailyProjectStats) {
      for (const dtKey of spec.dates) {
        const dp = overview.dailyProjectStats[dtKey];
        if (!dp) continue;
        for (const [pk, p] of Object.entries(dp)) {
          if (!projMap.has(pk)) {
            projMap.set(pk, {
              projectKey: p.projectKey,
              name: p.name,
              fullPath: p.fullPath,
              displayPath: p.displayPath,
              badgeText: p.badgeText,
              isWorkspace: p.isWorkspace,
              tokenCount: 0,
              inputTok: 0,
              outTok: 0,
              cacheRead: 0,
              requests: 0,
              conversationCount: 0
            });
            projConvSets.set(pk, new Set());
          }
          const cur = projMap.get(pk);
          cur.inputTok += p.inTok || 0;
          cur.outTok += p.outTok || 0;
          cur.cacheRead += p.cacheRead || 0;
          cur.tokenCount += (p.inTok || 0) + (p.outTok || 0) + (p.cacheRead || 0);
          cur.requests += p.requests || 0;
          const set = projConvSets.get(pk);
          for (const cid of p.conversationIds || []) set.add(cid);
        }
      }
    }
    for (const [pk, cur] of projMap.entries()) {
      cur.conversationCount = projConvSets.get(pk)?.size || 0;
    }
    const projects = Array.from(projMap.values()).sort((a, b) => b.tokenCount - a.tokenCount || b.conversationCount - a.conversationCount);

    // 聚合账号分布
    const acctMap = new Map();
    const acctConvSets = new Map();
    const acctOverviewByEmail = new Map((overview.accountDistribution || []).map((a) => [a.account, a]));
    if (overview.dailyAccountStats) {
      for (const dtKey of spec.dates) {
        const da = overview.dailyAccountStats[dtKey];
        if (!da) continue;
        for (const [em, a] of Object.entries(da)) {
          if (!acctMap.has(em)) {
            const ov = acctOverviewByEmail.get(em);
            acctMap.set(em, {
              account: em,
              totalTokens: 0,
              cost: 0,
              inputTok: 0,
              outTok: 0,
              cacheRead: 0,
              thinkTok: 0,
              requests: 0,
              conversationCount: 0,
              isCurrent: Boolean(ov?.isCurrent),
              isUntracked: Boolean(ov?.isUntracked || em.toLowerCase().includes("untracked")),
              quotaCapacity: ov?.quotaCapacity,
              userTier: ov?.userTier,
              planName: ov?.planName,
              planDetails: ov?.planDetails
            });
            acctConvSets.set(em, new Set());
          }
          const cur = acctMap.get(em);
          cur.inputTok += a.inTok || 0;
          cur.outTok += a.outTok || 0;
          cur.cacheRead += a.cacheRead || 0;
          cur.thinkTok += a.thinkTok || 0;
          cur.totalTokens += (a.inTok || 0) + (a.outTok || 0) + (a.cacheRead || 0);
          cur.cost += a.cost || 0;
          cur.requests += a.requests || 0;
          const set = acctConvSets.get(em);
          for (const cid of a.conversationIds || []) set.add(cid);
        }
      }
    }
    for (const [em, cur] of acctMap.entries()) {
      const set = acctConvSets.get(em);
      cur.convIds = set ? Array.from(set) : [];
      cur.conversationCount = cur.convIds.length;
    }
    const accounts = Array.from(acctMap.values()).sort((a, b) => {
      if (a.isUntracked !== b.isUntracked) return a.isUntracked ? 1 : -1;
      if (Math.abs((b.cost || 0) - (a.cost || 0)) > 0.0001) return (b.cost || 0) - (a.cost || 0);
      return b.totalTokens - a.totalTokens;
    });

    const acctRangeCost = accounts.reduce((acc, a) => acc + (a.cost || 0), 0);
    const estimatedCost = acctRangeCost > 0 ? acctRangeCost : modelEstimatedCost;

    const totalTok = inTok + outTok + cacheRead;
    const denom = inTok + cacheRead;
    const cacheEfficiency = denom > 0 ? Math.round((cacheRead / denom) * 1000) / 10 : 0;
    const avgTokPerSec = effSec > 0 ? Math.round(effOutTok / effSec) : 0;
    const p50TokPerSec = medianFromHist(tpsHist) || avgTokPerSec;
    const tpsExtrema = extractTpsExtrema(tpsHist, scatterPts, speedBuckets, avgTokPerSec);
    const avgTtft = ttftCount > 0 ? Math.round((ttftSum / ttftCount) * 100) / 100 : 0;
    const avgTurnLatency = validTurnCount > 0 ? Math.round((turnDurSum / validTurnCount) * 100) / 100 : 0;

    return {
      isSession: false,
      totalTokens: { input: inTok, output: outTok, cacheRead, thinking: thinkTok, total: totalTok },
      requests,
      userTurns,
      avgTokPerSec,
      p50TokPerSec,
      peakTokPerSec: tpsExtrema.peakTps,
      minTokPerSec: tpsExtrema.minTps,
      tpsSampleCount: tpsExtrema.sampleCount,
      avgTurnLatency,
      avgTtft,
      cacheEfficiency,
      estimatedCost,
      activityBars,
      models,
      speedSeries: { models, buckets: speedBuckets, dateBounds: spec.dates },
      scatterPts,
      tools,
      projects,
      accounts
    };
  }

  function buildSessionSpeedSeries(session) {
    const models = (session.models || []).filter((m) => m.modelId !== "unknown");
    const slots = session.speedTimeline?.slots || [];
    const buckets = slots.map((slot) => {
      const dt = new Date(slot.bucketStartSec * 1000);
      const lbl = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
      const mOut = {};
      for (const [mKey, m] of Object.entries(slot.models || {})) {
        if ((m.effOutTok || 0) > 0 && (m.effSec || 0) > 0) {
          mOut[mKey] = {
            modelId: m.modelId || mKey,
            modelName: m.modelName || mKey,
            tps: Math.round(m.effOutTok / m.effSec),
            requests: m.requests || 0
          };
        }
      }
      return { label: lbl, fullLabel: dt.toLocaleString(), models: mOut };
    });
    return { models, buckets, dateBounds: buckets.map((b) => b.label) };
  }

  function renderTpsMonitorSection(agg = latestRenderedAgg, spec = latestRenderedSpec) {
    const monEnabled = tpsMonitorState.enabled !== false;
    const toggleTop = document.getElementById("nb-tps-monitor-toggle");
    const toggleStudio = document.getElementById("nb-cfg-tps-monitor");
    const resetBtn = document.getElementById("nb-btn-tps-reset");
    const gridEl = document.getElementById("nb-tps-monitor-grid");
    const noteEl = document.getElementById("nb-tps-monitor-note");
    const peakEl = document.getElementById("nb-kpi-tps-peak");
    const avgEl = document.getElementById("nb-kpi-tps-avg");
    const minEl = document.getElementById("nb-kpi-tps-min");

    if (toggleTop) toggleTop.checked = monEnabled;
    if (toggleStudio) toggleStudio.checked = monEnabled;
    if (resetBtn) resetBtn.style.display = monEnabled ? "" : "none";
    if (gridEl) gridEl.style.display = monEnabled ? "grid" : "none";

    if (!monEnabled) {
      if (noteEl) noteEl.textContent = "已关闭 Token 吞吐监控（打开开关即可恢复峰值 / 最低 / 平均采样）";
      return;
    }

    const rangePeak = Math.round(Number(agg?.peakTokPerSec) || 0);
    const rangeMin = Math.round(Number(agg?.minTokPerSec) || 0);
    const rangeAvg = Math.round(Number(agg?.avgTokPerSec) || 0);
    const livePeak = Math.round(Number(tpsMonitorState.peakTps) || 0);
    const liveMin = Math.round(Number(tpsMonitorState.minTps) || 0);
    const liveAvg = Math.round(Number(tpsMonitorState.avgTps) || 0);
    const liveCount = Math.round(Number(tpsMonitorState.sampleCount) || 0);

    const isSessionView = spec?.range === "session" || Boolean(agg?.isSession);
    const isRemoteOnlyScope = Boolean(
      typeof cloudDbScope === "string" &&
      cloudDbScope.startsWith("machine:") &&
      cloudDbState?.machineId &&
      cloudDbScope !== `machine:${cloudDbState.machineId}`
    );
    const useLiveOnly = !isRemoteOnlyScope && (isSessionView || (rangePeak <= 0 && livePeak > 0));
    let peak = 0;
    let avg = 0;
    let min = 0;

    if (isRemoteOnlyScope) {
      peak = rangePeak;
      avg = rangeAvg;
      min = rangeMin;
    } else if (useLiveOnly && liveCount > 0) {
      peak = Math.max(rangePeak, livePeak);
      avg = rangeAvg > 0 ? rangeAvg : liveAvg;
      min = rangeMin > 0 && liveMin > 0 ? Math.min(rangeMin, liveMin) : (liveMin || rangeMin);
    } else if (rangePeak > 0 || rangeAvg > 0) {
      peak = Math.max(rangePeak, livePeak);
      avg = rangeAvg > 0 ? rangeAvg : liveAvg;
      min = rangeMin > 0 ? (liveMin > 0 ? Math.min(rangeMin, liveMin) : rangeMin) : liveMin;
    } else if (liveCount > 0) {
      peak = livePeak;
      avg = liveAvg;
      min = liveMin;
    }

    if (peakEl) peakEl.textContent = peak > 0 ? `${peak} tok/s` : "-- tok/s";
    if (avgEl) avgEl.textContent = avg > 0 ? `${avg} tok/s` : "-- tok/s";
    if (minEl) minEl.textContent = min > 0 ? `${min} tok/s` : "-- tok/s";

    if (noteEl) {
      if (isRemoteOnlyScope) {
        const remoteMachine = (cachedCloudOverview?._cloudMeta?.machines || cloudDbState?.machines || []).find(
          (m) => `machine:${m.machineId}` === cloudDbScope
        );
        const mLabel = remoteMachine?.machineName || "远端设备";
        noteEl.textContent = peak > 0
          ? `远端统计 · 「${mLabel}」在「${spec?.labelZh || "当前范围"}」的合并吞吐样本`
          : `远端统计 · 「${mLabel}」在当前范围内暂无吞吐样本`;
      } else if (liveCount > 0) {
        noteEl.textContent = `监控中 · 实时累计采样 ${liveCount} 次（峰 ${livePeak} / 均 ${liveAvg} / 低 ${liveMin} tok/s）`;
      } else if (peak > 0) {
        noteEl.textContent = `监控中 · 已结合「${spec?.labelZh || "当前范围"}」历史样本，新生成回复将实时累加`;
      } else {
        noteEl.textContent = "监控中 · 正在等待下一轮流式生成采样...";
      }
    }
  }

  function renderHeroAndKpis(agg, spec) {
    latestRenderedAgg = agg || latestRenderedAgg;
    latestRenderedSpec = spec || latestRenderedSpec;
    const t = agg?.totalTokens || { input: 0, output: 0, cacheRead: 0, thinking: 0, total: 0 };
    const total = Number(t.total) || 0;
    const approx = fmtHeroTokenApprox(total);

    document.getElementById("nb-hero-total").textContent = fmtInt(total);
    const approxEl = document.getElementById("nb-hero-approx");
    approxEl.textContent = approx;
    approxEl.title = total > 0 ? `1B = 10 亿 = 1,000M · 精确值: ${fmtInt(total)} Token` : "";

    const pctOf = (v) => (total > 0 ? `(${((v / total) * 100).toFixed(1)}%)` : "(0.0%)");
    const setBreakdownEl = (id, val) => {
      const el = document.getElementById(id);
      if (!el) return;
      const num = Number(val) || 0;
      el.textContent = fmtTokenZh(num);
      el.title = `${fmtInt(num)} Token（${fmtNum(num)}）`;
    };
    setBreakdownEl("nb-hb-in", t.input);
    document.getElementById("nb-hb-in-pct").textContent = pctOf(t.input);
    setBreakdownEl("nb-hb-cache", t.cacheRead);
    document.getElementById("nb-hb-cache-pct").textContent = pctOf(t.cacheRead);
    setBreakdownEl("nb-hb-think", t.thinking);
    document.getElementById("nb-hb-think-pct").textContent = pctOf(t.thinking);
    setBreakdownEl("nb-hb-out", t.output);
    document.getElementById("nb-hb-out-pct").textContent = pctOf(t.output);

    const bar = document.getElementById("nb-hero-bar");
    if (bar) {
      const denom = Math.max(1, (t.input || 0) + (t.cacheRead || 0) + (t.thinking || 0) + (t.output || 0));
      const segs = [
        { val: t.cacheRead || 0, color: "#10b981", name: "缓存读取" },
        { val: t.input || 0, color: "#6366f1", name: "输入" },
        { val: t.thinking || 0, color: "#a855f7", name: "思考过程" },
        { val: t.output || 0, color: "#60a5fa", name: "输出" }
      ].filter((s) => s.val > 0);
      bar.innerHTML = segs
        .map((s) => {
          const w = Math.max(0.4, (s.val / denom) * 100);
          return `<span class="nb-hero-seg" style="width:${w.toFixed(2)}%;background:${s.color}" title="${s.name}: ${fmtInt(s.val)}（${fmtTokenZh(s.val)} · ${fmtNum(s.val)}）"></span>`;
        })
        .join("");
    }

    document.getElementById("nb-kpi-tps").textContent = agg && agg.avgTokPerSec > 0 ? String(agg.avgTokPerSec) : "--";
    renderTpsMonitorSection(agg, spec);
    document.getElementById("nb-kpi-p50").textContent = agg && agg.p50TokPerSec > 0 ? `${agg.p50TokPerSec} tok/s` : "--";
    document.getElementById("nb-kpi-turn-lat").textContent = agg && agg.avgTurnLatency > 0 ? `${agg.avgTurnLatency.toFixed(2)}s` : "--";

    const reqs = agg?.requests || 0;
    const turns = agg?.userTurns || 0;
    const tokPerTurn = turns > 0 ? Math.round(total / turns) : 0;
    document.getElementById("nb-kpi-reqs").textContent = fmtInt(reqs);
    document.getElementById("nb-kpi-turns").textContent = `${fmtInt(turns)} 轮`;
    const tokPerTurnEl = document.getElementById("nb-kpi-tok-per-turn");
    tokPerTurnEl.textContent = tokPerTurn > 0 ? fmtTokenZh(tokPerTurn) : "--";
    tokPerTurnEl.title = tokPerTurn > 0 ? `${fmtInt(tokPerTurn)} Token（${fmtNum(tokPerTurn)}）` : "";

    document.getElementById("nb-kpi-cache").textContent = agg ? `${agg.cacheEfficiency.toFixed(1)}%` : "--";
    document.getElementById("nb-kpi-ttft").textContent = agg && agg.avgTtft > 0 ? agg.avgTtft.toFixed(2) : "--";
    const costVal = Math.max(0, Number(agg?.estimatedCost) || 0);
    const costEl = document.getElementById("nb-kpi-cost");
    if (costEl) {
      costEl.innerHTML = `<span class="nb-cost-usd">$${costVal.toFixed(2)}</span><span class="nb-cost-sep">|</span><span class="nb-cost-cny">¥${(costVal * USD_TO_CNY).toFixed(2)}</span>`;
    }
    document.getElementById("nb-activity-title").textContent = `Token 活跃趋势（${spec.labelZh}）`;
  }

  function niceAxisMax(maxVal) {
    if (maxVal <= 0) return 100;
    const exp = Math.pow(10, Math.floor(Math.log10(maxVal)));
    const frac = maxVal / exp;
    const mult = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
    return mult * exp;
  }

  function renderActivityChart(rawBars) {
    const el = document.getElementById("nb-activity-chart");
    if (!el) return;
    if (!rawBars || rawBars.length === 0 || rawBars.every((b) => b.inTok + b.outTok + b.cacheRead === 0)) {
      el.innerHTML = `<div class="nb-empty-hint" style="text-align:center;padding:34px 0;">当前时间范围内暂无 Token 活动记录</div>`;
      return;
    }

    // 超长周期（「全部」/ 半年以上自定义）自动按固定天数分桶聚合，保持点阵柱间距清晰且 SVG 节点轻量
    let bars = rawBars;
    if (rawBars.length > 65) {
      const bucketSize = Math.ceil(rawBars.length / 44);
      const grouped = [];
      for (let i = 0; i < rawBars.length; i += bucketSize) {
        const slice = rawBars.slice(i, i + bucketSize);
        const first = slice[0];
        const last = slice[slice.length - 1];
        const aggBar = {
          label: first.fullLabel && /^\d{4}-\d{2}-\d{2}$/.test(first.fullLabel)
            ? first.fullLabel.slice(2, 7).replace("-", "/")
            : first.label,
          fullLabel: slice.length > 1 ? `${first.fullLabel} ~ ${last.fullLabel}（${slice.length}天汇总）` : first.fullLabel,
          inTok: 0,
          outTok: 0,
          cacheRead: 0,
          requests: 0
        };
        for (const s of slice) {
          aggBar.inTok += s.inTok || 0;
          aggBar.outTok += s.outTok || 0;
          aggBar.cacheRead += s.cacheRead || 0;
          aggBar.requests += s.requests || 0;
        }
        grouped.push(aggBar);
      }
      bars = grouped;
    }

    const W = 720;
    const H = 200;
    const padL = 52;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    const maxSum = Math.max(100, ...bars.map((b) => (b.inTok || 0) + (b.outTok || 0) + (b.cacheRead || 0)));
    const yMax = niceAxisMax(maxSum);
    const ticks = [0, 0.25, 0.5, 0.75, 1];

    const gridSvg = ticks
      .map((r) => {
        const y = padT + chartH - r * chartH;
        const val = yMax * r;
        const lbl = val === 0 ? "0" : fmtNum(val);
        return `
          <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3" />
          <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="10" font-family="var(--nb-font-mono)">${lbl}</text>
        `;
      })
      .join("");

    const n = bars.length;
    const step = chartW / n;
    const barW = Math.max(5, Math.min(20, step * 0.66));
    const labelStep = Math.max(1, Math.ceil(n / 10));
    // 点阵式堆叠图参数（参考设计工程高工艺数据可视化，兼顾 24h/7d/30d/90d 密度）
    const colsPerBar = barW >= 14 ? 2 : 1;
    const dotR = colsPerBar === 2 ? Math.min(2.6, Math.max(1.8, (barW - 3) / 4.2)) : Math.min(2.8, Math.max(1.5, barW / 2.6));
    const rowPitch = dotR * 2 + 2.4;
    const maxDotRows = Math.max(6, Math.floor((chartH - 2) / rowPitch));
    const colGap = colsPerBar === 2 ? Math.max(dotR * 2 + 2, barW - dotR * 2) : 0;

    const barsSvg = bars
      .map((b, i) => {
        const centerX = padL + i * step + step / 2;
        const cacheVal = b.cacheRead || 0;
        const inVal = b.inTok || 0;
        const outVal = b.outTok || 0;
        const tot = cacheVal + inVal + outVal;

        const totalRows = tot > 0 ? Math.max(1, Math.min(maxDotRows, Math.round((tot / yMax) * maxDotRows))) : 0;
        let cacheRows = tot > 0 ? Math.round((cacheVal / tot) * totalRows) : 0;
        let inRows = tot > 0 ? Math.round((inVal / tot) * totalRows) : 0;
        let outRows = Math.max(0, totalRows - cacheRows - inRows);
        if (tot > 0 && cacheRows + inRows + outRows === 0) {
          if (cacheVal >= inVal && cacheVal >= outVal) cacheRows = 1;
          else if (inVal >= outVal) inRows = 1;
          else outRows = 1;
        }
        // 避免四舍五入溢出 maxDotRows
        while (cacheRows + inRows + outRows > maxDotRows) {
          if (cacheRows >= inRows && cacheRows >= outRows && cacheRows > 0) cacheRows -= 1;
          else if (inRows >= outRows && inRows > 0) inRows -= 1;
          else if (outRows > 0) outRows -= 1;
          else break;
        }

        const dots = [];
        const xOffsets = colsPerBar === 2 ? [centerX - colGap / 2, centerX + colGap / 2] : [centerX];
        const totalStack = cacheRows + inRows + outRows;
        for (let r = 0; r < totalStack; r++) {
          const cy = padT + chartH - dotR - 1 - r * rowPitch;
          const color = r < cacheRows ? "#10b981" : r < cacheRows + inRows ? "#6366f1" : "#60a5fa";
          for (let c = 0; c < xOffsets.length; c++) {
            dots.push(`<circle cx="${xOffsets[c].toFixed(1)}" cy="${cy.toFixed(1)}" r="${dotR.toFixed(2)}" fill="${color}" />`);
          }
        }

        const tip = `
          <div class="nb-tip-head"><span>${esc(b.fullLabel)}</span><span class="nb-tip-tag">${b.requests} 次调用</span></div>
          <div class="nb-tip-row"><span>总计</span><b>${fmtNum(tot)}</b></div>
          <div class="nb-tip-row"><span><i class="nb-dot" style="background:#60a5fa"></i>输出</span><b>${fmtNum(b.outTok)}</b></div>
          <div class="nb-tip-row"><span><i class="nb-dot" style="background:#6366f1"></i>输入</span><b>${fmtNum(b.inTok)}</b></div>
          <div class="nb-tip-row"><span><i class="nb-dot" style="background:#10b981"></i>缓存读取</span><b>${fmtNum(b.cacheRead)}</b></div>
        `;

        const showLbl = i % labelStep === 0 || i === n - 1;
        return `
          <g class="nb-svg-bar-grp" data-tooltip-html="${esc(tip)}">
            <rect x="${(padL + i * step).toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${chartH}" fill="transparent" />
            ${dots.join("")}
          </g>
          ${showLbl ? `<text x="${centerX.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#6b7280" font-size="9.5" font-family="var(--nb-font-mono)">${esc(b.label)}</text>` : ""}
        `;
      })
      .join("");

    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="nb-svg-chart">${gridSvg}${barsSvg}</svg>`;
    bindDataTooltips(el);
  }

  function renderModelsDistribution(models, spec) {
    const el = document.getElementById("nb-models-list");
    const sumEl = document.getElementById("nb-models-summary");
    if (!el) return;
    const activeModels = (models || []).filter((m) => (m.totalTokens || 0) > 0);
    if (activeModels.length === 0) {
      if (sumEl) sumEl.style.display = "none";
      el.innerHTML = `<div class="nb-empty-hint">当前范围暂无模型调用记录</div>`;
      return;
    }

    const enriched = activeModels.map((m) => {
      const cost = calcCost(m.modelId || m.modelName, m.inTok, m.outTok, m.cacheRead);
      const saved = calcCacheSavings(m.modelId || m.modelName, m.cacheRead);
      return { ...m, _cost: cost, _saved: saved, _display: formatModelDisplay(m.modelId, m.modelName) };
    });

    const totTok = enriched.reduce((a, m) => a + (m.totalTokens || 0), 0);
    const totCost = enriched.reduce((a, m) => a + m._cost, 0);
    const totSaved = enriched.reduce((a, m) => a + m._saved, 0);

    if (sumEl) {
      sumEl.style.display = "flex";
      sumEl.innerHTML = `
        <span>API 折算总额 <b>≈ ${fmtUsdCny(totCost)}</b> · 总计 <b>${fmtNum(totTok)}</b> Token · 缓存省下 <b>≈ ${fmtUsdCny(totSaved)}</b></span>
        <span class="nb-scope-pill">${esc(spec?.labelZh || "近 30 天")}</span>
      `;
    }

    const maxTok = Math.max(1, ...enriched.map((m) => m.totalTokens || 0));
    el.innerHTML = enriched
      .map((m, idx) => {
        const color = MODEL_COLORS[idx % MODEL_COLORS.length];
        const tot = m.totalTokens || 0;
        const barPct = tot > 0 ? Math.max(0.8, (tot / maxTok) * 100) : 0;
        const denom = (m.inTok || 0) + (m.cacheRead || 0);
        const cachePct = denom > 0 ? Math.round(((m.cacheRead || 0) / denom) * 100) : 0;
        const cnyStr = (m._cost * USD_TO_CNY).toFixed(2);
        return `
          <div class="nb-model-row">
            <div class="nb-model-top">
              <div class="nb-model-id-wrap">
                <i class="nb-dot" style="background:${color}"></i>
                <span class="nb-model-name">${esc(m._display)}</span>
                <span class="nb-code-pill">${esc(m.modelId)}</span>
              </div>
              <div class="nb-model-totals">
                <span class="nb-model-cost" title="按商业 API 公开单价折算 (美元 | 人民币)">≈ $${m._cost.toFixed(2)} <span class="nb-cost-sep">|</span> <small>¥${cnyStr}</small></span>
                <b>${fmtNum(tot)}</b> <span class="nb-muted">Token (${m.requests} 次调用)</span>
              </div>
            </div>
            <div class="nb-model-track"><div class="nb-model-fill" style="width:${barPct.toFixed(2)}%;background:${color}"></div></div>
            <div class="nb-model-foot">
              <span class="nb-muted">缓存 ${cachePct}% (${fmtNum(m.cacheRead)}) · 输出 ${fmtNum(m.outTok)} · 输入 ${fmtNum(m.inTok)} · 思考 ${fmtNum(m.thinkTok)}</span>
              <span class="nb-tps-pill">${m.avgTps > 0 ? `${m.avgTps} tok/s` : "-- tok/s"}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderSpeedTrendsChart(speedSeries, models) {
    const el = document.getElementById("nb-speed-trends-chart");
    const legEl = document.getElementById("nb-speed-legend");
    if (!el || !legEl) return;

    const topModels = (models || []).filter((m) => (m.totalTokens || 0) > 0).slice(0, 6);
    legEl.innerHTML = topModels
      .map((m, idx) => `<span class="nb-leg-item"><i class="nb-leg-line" style="background:${MODEL_COLORS[idx % MODEL_COLORS.length]}"></i>${esc(formatModelDisplay(m.modelId, m.modelName))}</span>`)
      .join("");

    const rawBuckets = speedSeries?.buckets || [];
    if (topModels.length === 0 || rawBuckets.length === 0) {
      el.innerHTML = `<div class="nb-empty-hint" style="text-align:center;padding:30px 0;">暂无足够流式速率样本</div>`;
      return;
    }

    // 若存在完整日期轴，按真实日期刻度对齐（保留空日期位置，使趋势横轴时间比例真实）；超长周期自动按桶聚合
    const bounds = Array.isArray(speedSeries?.dateBounds) ? speedSeries.dateBounds : [];
    let buckets = rawBuckets;
    if (bounds.length >= 2 && bounds.length <= 60 && /^\d{4}-\d{2}-\d{2}$/.test(bounds[0])) {
      const byFull = new Map(rawBuckets.map((b) => [b.fullLabel, b]));
      const firstActive = bounds.findIndex((d) => byFull.has(d));
      const trimmed = firstActive > 0 ? bounds.slice(firstActive) : bounds;
      buckets = trimmed.map((dtKey) => byFull.get(dtKey) || { label: shortDateLabel(dtKey), fullLabel: dtKey, models: {} });
    } else if (rawBuckets.length > 65) {
      const bucketSize = Math.ceil(rawBuckets.length / 44);
      const grouped = [];
      for (let i = 0; i < rawBuckets.length; i += bucketSize) {
        const slice = rawBuckets.slice(i, i + bucketSize);
        const first = slice[0];
        const last = slice[slice.length - 1];
        const mAcc = {};
        for (const b of slice) {
          for (const [mKey, m] of Object.entries(b.models || {})) {
            if (!mAcc[mKey]) mAcc[mKey] = { modelId: m.modelId, modelName: m.modelName, tpsSum: 0, cnt: 0, requests: 0 };
            if ((m.tps || 0) > 0) {
              mAcc[mKey].tpsSum += m.tps;
              mAcc[mKey].cnt += 1;
            }
            mAcc[mKey].requests += m.requests || 0;
          }
        }
        const mergedModels = {};
        for (const [mKey, v] of Object.entries(mAcc)) {
          if (v.cnt > 0) {
            mergedModels[mKey] = { modelId: v.modelId, modelName: v.modelName, tps: Math.round(v.tpsSum / v.cnt), requests: v.requests };
          }
        }
        grouped.push({
          label: first.fullLabel && /^\d{4}-\d{2}-\d{2}$/.test(first.fullLabel)
            ? first.fullLabel.slice(2, 7).replace("-", "/")
            : first.label,
          fullLabel: slice.length > 1 ? `${first.fullLabel} ~ ${last.fullLabel}` : first.fullLabel,
          models: mergedModels
        });
      }
      buckets = grouped;
    }

    const W = 720;
    const H = 195;
    const padL = 42;
    const padR = 16;
    const padT = 14;
    const padB = 26;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    let maxTps = 100;
    for (const b of buckets) {
      for (const m of Object.values(b.models || {})) {
        if (m.tps > maxTps) maxTps = m.tps;
      }
    }
    const yMax = niceAxisMax(maxTps * 1.1);
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const gridSvg = ticks
      .map((r) => {
        const y = padT + chartH - r * chartH;
        const val = Math.round(yMax * r);
        return `
          <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3" />
          <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="10" font-family="var(--nb-font-mono)">${val}</text>
        `;
      })
      .join("");

    const n = buckets.length;
    const xOf = (i) => (n <= 1 ? padL + chartW / 2 : padL + (i / (n - 1)) * chartW);
    const labelStep = Math.max(1, Math.ceil(n / 7));
    const xLblSvg = buckets
      .map((b, i) => {
        if (i % labelStep !== 0 && i !== n - 1) return "";
        return `<text x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#6b7280" font-size="9.5" font-family="var(--nb-font-mono)">${esc(b.label)}</text>`;
      })
      .join("");

    const seriesSvg = topModels
      .map((m, idx) => {
        const color = MODEL_COLORS[idx % MODEL_COLORS.length];
        const displayTitle = formatModelDisplay(m.modelId, m.modelName);
        const pts = [];
        buckets.forEach((b, i) => {
          const hit = b.models?.[m.modelId] || Object.values(b.models || {}).find((x) => x.modelName === m.modelName);
          if (hit && hit.tps > 0) {
            pts.push({ x: xOf(i), y: padT + chartH - (hit.tps / yMax) * chartH, tps: hit.tps, reqs: hit.requests, bucket: b.fullLabel });
          }
        });
        if (pts.length === 0) return "";
        const lineSvg =
          pts.length >= 2
            ? `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" opacity="0.88" />`
            : "";
        const dotsSvg = pts
          .map((p) => {
            const tip = `
              <div class="nb-tip-head"><span>${esc(displayTitle)}</span><span class="nb-tip-tag">${esc(p.bucket)}</span></div>
              <div class="nb-tip-row"><span>流式速率</span><b>${p.tps} tok/s</b></div>
              <div class="nb-tip-row"><span>调用次数</span><b>${p.reqs} 次</b></div>
            `;
            return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="${color}" stroke="#131314" stroke-width="1.2" class="nb-svg-pt" data-tooltip-html="${esc(tip)}" />`;
          })
          .join("");
        return lineSvg + dotsSvg;
      })
      .join("");

    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="nb-svg-chart">${gridSvg}${xLblSvg}${seriesSvg}</svg>`;
    bindDataTooltips(el);
  }

  function renderLatencyScatterChart(rawPts, spec) {
    const titleEl = document.getElementById("nb-scatter-title");
    const legEl = document.getElementById("nb-scatter-legend");
    const el = document.getElementById("nb-latency-scatter-chart");
    if (!el || !legEl) return;

    if (titleEl) {
      titleEl.textContent = `单轮耗时与首字延迟分布（${spec.labelZh}）`;
    }

    const pts = (rawPts || []).filter((p) => p.ttft > 0 && p.totDur > 0 && p.ttft < 300 && p.totDur < 600);
    if (pts.length === 0) {
      legEl.innerHTML = "";
      el.innerHTML = `<div class="nb-empty-hint" style="text-align:center;padding:30px 0;">暂无足够响应耗时散点数据</div>`;
      return;
    }

    const ttfts = pts.map((p) => p.ttft).sort((a, b) => a - b);
    const durs = pts.map((p) => p.totDur).sort((a, b) => a - b);
    const p50X = quantile(ttfts, 0.5);
    const p50Y = quantile(durs, 0.5);
    const p95X = quantile(ttfts, 0.95);
    const p95Y = quantile(durs, 0.95);

    legEl.innerHTML = `
      <span class="nb-leg-item"><i class="nb-dot" style="background:#10b981"></i>轮次 (${fmtInt(pts.length)})</span>
      <span class="nb-leg-item"><i class="nb-leg-dash" style="border-color:#3B82F6"></i>P50 中位 (${p50X.toFixed(1)}s · ${p50Y.toFixed(1)}s)</span>
      <span class="nb-leg-item"><i class="nb-leg-dash" style="border-color:#F59E0B"></i>P95 尾部 (${p95X.toFixed(1)}s · ${p95Y.toFixed(1)}s)</span>
    `;

    const xMax = Math.max(5, Math.ceil(Math.max(p95X * 1.45, ...ttfts.slice(-5)) / 5) * 5);
    const yMax = Math.max(5, Math.ceil(Math.max(p95Y * 1.45, ...durs.slice(-5)) / 5) * 5);

    const W = 720;
    const H = 225;
    const padL = 44;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    const xOf = (v) => padL + Math.min(1, Math.max(0, v / xMax)) * chartW;
    const yOf = (v) => padT + chartH - Math.min(1, Math.max(0, v / yMax)) * chartH;

    const gridSvg = [0, 0.2, 0.4, 0.6, 0.8, 1]
      .map((r) => {
        const y = padT + chartH - r * chartH;
        const x = padL + r * chartW;
        return `
          <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.05)" stroke-dasharray="2 3" />
          <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="9.5" font-family="var(--nb-font-mono)">${Math.round(yMax * r)}s</text>
          <text x="${x.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#6b7280" font-size="9.5" font-family="var(--nb-font-mono)">${Math.round(xMax * r)}s</text>
        `;
      })
      .join("");

    const diagEnd = Math.min(xMax, yMax);
    const diagSvg = `
      <line x1="${xOf(0).toFixed(1)}" y1="${yOf(0).toFixed(1)}" x2="${xOf(diagEnd).toFixed(1)}" y2="${yOf(diagEnd).toFixed(1)}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="3 4" />
      <text x="${(xOf(diagEnd) - 8).toFixed(1)}" y="${(yOf(diagEnd) - 6).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="9.5" font-family="var(--nb-font-mono)">y = x（零流式参考线）</text>
    `;

    const refSvg = `
      <line x1="${xOf(p50X).toFixed(1)}" y1="${padT}" x2="${xOf(p50X).toFixed(1)}" y2="${padT + chartH}" stroke="#3B82F6" stroke-dasharray="3 3" opacity="0.7" />
      <line x1="${padL}" y1="${yOf(p50Y).toFixed(1)}" x2="${W - padR}" y2="${yOf(p50Y).toFixed(1)}" stroke="#3B82F6" stroke-dasharray="3 3" opacity="0.7" />
      <line x1="${xOf(p95X).toFixed(1)}" y1="${padT}" x2="${xOf(p95X).toFixed(1)}" y2="${padT + chartH}" stroke="#F59E0B" stroke-dasharray="3 3" opacity="0.7" />
      <line x1="${padL}" y1="${yOf(p95Y).toFixed(1)}" x2="${W - padR}" y2="${yOf(p95Y).toFixed(1)}" stroke="#F59E0B" stroke-dasharray="3 3" opacity="0.7" />
      <rect x="${(xOf(p50X) - 26).toFixed(1)}" y="3" width="52" height="15" rx="4" fill="#1d4ed8" opacity="0.88" />
      <text x="${xOf(p50X).toFixed(1)}" y="13.5" text-anchor="middle" fill="#eff6ff" font-size="9" font-family="var(--nb-font-mono)">P50 ${p50X.toFixed(1)}s</text>
      <rect x="${(xOf(p95X) - 26).toFixed(1)}" y="3" width="52" height="15" rx="4" fill="#b45309" opacity="0.9" />
      <text x="${xOf(p95X).toFixed(1)}" y="13.5" text-anchor="middle" fill="#fffbeb" font-size="9" font-family="var(--nb-font-mono)">P95 ${p95X.toFixed(1)}s</text>
      <rect x="${(W - padR - 36).toFixed(1)}" y="${(yOf(p50Y) - 8).toFixed(1)}" width="36" height="15" rx="4" fill="#1d4ed8" opacity="0.88" />
      <text x="${(W - padR - 18).toFixed(1)}" y="${(yOf(p50Y) + 2.5).toFixed(1)}" text-anchor="middle" fill="#eff6ff" font-size="9" font-family="var(--nb-font-mono)">${p50Y.toFixed(1)}s</text>
      <rect x="${(W - padR - 36).toFixed(1)}" y="${(yOf(p95Y) - 8).toFixed(1)}" width="36" height="15" rx="4" fill="#b45309" opacity="0.9" />
      <text x="${(W - padR - 18).toFixed(1)}" y="${(yOf(p95Y) + 2.5).toFixed(1)}" text-anchor="middle" fill="#fffbeb" font-size="9" font-family="var(--nb-font-mono)">${p95Y.toFixed(1)}s</text>
    `;

    const maxDraw = 420;
    const sampled = pts.length <= maxDraw ? pts : Array.from({ length: maxDraw }, (_, i) => pts[Math.floor((i * pts.length) / maxDraw)]);
    const ptsSvg = sampled
      .map((p) => {
        const tip = `
          <div class="nb-tip-head"><span>${esc(p.label || "轮次")}</span>${p.speed ? `<span class="nb-tip-tag">${p.speed} tok/s</span>` : ""}</div>
          <div class="nb-tip-row"><span>首字延迟</span><b>${p.ttft.toFixed(2)}s</b></div>
          <div class="nb-tip-row"><span>总耗时</span><b>${p.totDur.toFixed(2)}s</b></div>
          ${p.outTok ? `<div class="nb-tip-row"><span>输出</span><b>${fmtInt(p.outTok)} Token</b></div>` : ""}
        `;
        return `<circle cx="${xOf(p.ttft).toFixed(1)}" cy="${yOf(p.totDur).toFixed(1)}" r="2.2" fill="#10b981" fill-opacity="0.7" class="nb-svg-pt" data-tooltip-html="${esc(tip)}" />`;
      })
      .join("");

    const axesTitles = `
      <text x="${padL + chartW / 2}" y="${H - 2}" text-anchor="middle" fill="#6b7280" font-size="9.5">首字响应时间 (TTFT，秒)</text>
      <text x="11" y="${padT + chartH / 2}" text-anchor="middle" fill="#6b7280" font-size="9.5" transform="rotate(-90 11 ${padT + chartH / 2})">总耗时 (秒)</text>
    `;

    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="nb-svg-chart">${gridSvg}${diagSvg}${ptsSvg}${refSvg}${axesTitles}</svg>`;
    bindDataTooltips(el);
  }

  function renderToolsDistribution(tools) {
    const totalEl = document.getElementById("nb-tools-total");
    const listEl = document.getElementById("nb-tools-list");
    if (!listEl) return;
    const total = (tools || []).reduce((acc, t) => acc + (t.count || 0), 0);
    if (totalEl) totalEl.textContent = fmtInt(total);
    if (!tools || tools.length === 0) {
      listEl.innerHTML = `<div class="nb-empty-hint">当前范围暂无工具调用记录</div>`;
      return;
    }
    const maxCnt = Math.max(1, ...tools.map((t) => t.count || 0));
    listEl.innerHTML = tools
      .slice(0, 18)
      .map((t) => {
        const meta = getToolMeta(t.rawName || t.name);
        const wPct = Math.max(0.8, ((t.count || 0) / maxCnt) * 100);
        const isRenamed = meta.name && meta.name !== t.rawName;
        return `
          <div class="nb-tool-row">
            <div class="nb-tool-top">
              <div class="nb-tool-left">
                <span class="nb-cat-badge" style="color:${meta.color};border-color:${meta.color}44;background:${meta.color}18">${esc(meta.category)}</span>
                <span class="nb-tool-name">${esc(meta.name)}</span>
                ${isRenamed || t.rawName ? `<span class="nb-code-pill">${esc(t.rawName || t.name)}</span>` : ""}
              </div>
              <div class="nb-tool-right">
                <b>${fmtInt(t.count)}</b> <span class="nb-muted">次调用</span>
                <span class="nb-pct-pill">${Number(t.percentage || 0).toFixed(1)}%</span>
              </div>
            </div>
            <div class="nb-model-track"><div class="nb-model-fill" style="width:${wPct.toFixed(2)}%;background:${meta.color}"></div></div>
          </div>
        `;
      })
      .join("");
  }

  function renderProjectsDistribution(agg, overview, spec) {
    const el = document.getElementById("nb-projects-list");
    if (!el) return;
    const list = projectsScope === "all-time" ? overview?.projects || [] : agg?.projects || [];
    const scopeLbl = projectsScope === "all-time" ? "全量历史" : spec.labelZh;

    if (!list || list.length === 0) {
      el.innerHTML = `<div class="nb-empty-hint">当前范围暂无工作区活动记录</div>`;
      return;
    }
    const totTok = list.reduce((a, p) => a + (p.tokenCount || 0), 0);
    const totSessions = list.reduce((a, p) => a + (p.conversationCount || 0), 0);

    const rowsHtml = list
      .map((p) => {
        const pct = totTok > 0 ? ((p.tokenCount || 0) / totTok) * 100 : 0;
        const pctStr = (p.tokenCount || 0) > 0 && pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;
        const dispName = !p.isWorkspace && p.name === "Conversations" ? "独立会话" : p.name;
        const pathPill =
          p.isWorkspace && p.fullPath
            ? `<span class="nb-path-pill"><span class="nb-path-txt" title="${esc(p.fullPath)}">${esc(p.displayPath || p.name)}</span><button type="button" class="nb-open-dir-btn" data-open-path="${esc(p.fullPath)}" title="在文件管理器中打开">↗</button></span>`
            : `<span class="nb-path-pill muted">无关联工作区</span>`;
        return `
          <div class="nb-proj-row">
            <div class="nb-proj-top">
              <span class="nb-proj-name">${esc(dispName)}</span>
              <div class="nb-proj-stats">
                <span class="nb-muted">${fmtInt(p.conversationCount)} 个会话 ·</span>
                <b>${fmtNum(p.tokenCount)}</b> <span class="nb-muted">Token</span>
                <span class="nb-pct-pill">${pctStr}</span>
              </div>
            </div>
            <div class="nb-model-track"><div class="nb-model-fill" style="width:${pct.toFixed(2)}%;background:#3B82F6"></div></div>
            <div class="nb-proj-foot">${pathPill}</div>
          </div>
        `;
      })
      .join("");

    el.innerHTML = `
      <div class="nb-dist-summary">
        <span><b>${fmtInt(list.length)}</b> 个工作区 · <b>${fmtInt(totSessions)}</b> 个会话 · <b>${fmtNum(totTok)}</b> Token</span>
        <span class="nb-scope-pill">${esc(scopeLbl)}</span>
      </div>
      <div class="nb-proj-list">${rowsHtml}</div>
    `;

    el.querySelectorAll("button[data-open-path]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const p = btn.getAttribute("data-open-path");
        if (!p) return;
        try {
          const r = await apiFetch("/api/open-directory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: p })
          });
          const j = await r.json();
          if (!j.ok) showToast(`打开目录失败：${j.error || ""}`);
        } catch {
          showToast("打开目录请求失败");
        }
      });
    });
  }

  function syncAccountPrefsUi(rawAccounts) {
    const hideEl = document.getElementById("nb-acct-hide-untracked");
    if (hideEl) hideEl.checked = Boolean(accountPrefs.hideUntracked);
    const activeViewMode = normalizeAccountViewMode(accountPrefs.accountViewMode);
    document.querySelectorAll("#nb-accounts-view-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === activeViewMode);
    });
    const activeDays = normalizeHeatmapDays(accountPrefs.heatmapDays);
    document.querySelectorAll("#nb-heatmap-range-seg button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.days) === activeDays);
    });
    const assignSel = document.getElementById("nb-acct-assign-untracked");
    if (assignSel) {
      const realEmails = Array.from(
        new Set(
          (rawAccounts || [])
            .filter((a) => !a.isUntracked && !String(a.account || "").toLowerCase().includes("untracked"))
            .map((a) => a.account)
            .filter(Boolean)
        )
      );
      const prevVal = accountPrefs.assignUntrackedTo || "";
      assignSel.innerHTML =
        `<option value="">单独列出（不归属）</option>` +
        realEmails.map((em) => `<option value="${esc(em)}">归属至 ${esc(maskAccountEmail(em))}</option>`).join("");
      assignSel.value = realEmails.includes(prevVal) ? prevVal : "";
      assignSel.disabled = realEmails.length === 0;
    }
    const barEl = document.getElementById("nb-acct-controls-bar");
    const hasUntracked = (rawAccounts || []).some(
      (a) => a.isUntracked || String(a.account || "").toLowerCase().includes("untracked")
    );
    if (barEl) {
      barEl.style.display = hasUntracked ? "flex" : "none";
    }
  }

  async function persistAccountPrefs(patch) {
    accountPrefs = { ...accountPrefs, ...patch };
    accountPrefs.heatmapDays = normalizeHeatmapDays(accountPrefs.heatmapDays);
    accountPrefs.accountViewMode = normalizeAccountViewMode(accountPrefs.accountViewMode);
    if (typeof patch?.maskAccounts === "boolean") {
      maskAccountsState = patch.maskAccounts;
    }
    accountPrefs.maskAccounts = Boolean(maskAccountsState);
    lsSet("nb.analytics.hideUntracked", accountPrefs.hideUntracked ? "1" : "0");
    lsSet("nb.analytics.assignUntrackedTo", accountPrefs.assignUntrackedTo || "");
    lsSet("nb.analytics.heatmapDays", String(accountPrefs.heatmapDays));
    lsSet("nb.analytics.maskAccounts", maskAccountsState ? "1" : "0");
    lsSet("nb.analytics.accountViewMode", accountPrefs.accountViewMode);
    let savedOk = true;
    try {
      const r = await apiFetch("/api/suite-account-prefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountPrefs)
      });
      savedOk = Boolean(r && r.ok);
    } catch {
      savedOk = false;
    }
    renderAllAnalytics();
    return savedOk;
  }

  function resolveDailyAcctStat(dailyAccountStats, dt, accountEmail, mergeUntracked) {
    const dayObj = dailyAccountStats?.[dt];
    if (!dayObj) return null;
    const base = dayObj[accountEmail];
    if (!mergeUntracked) return base || null;
    let extra = null;
    for (const [k, v] of Object.entries(dayObj)) {
      if (k.toLowerCase().includes("untracked")) {
        if (!extra) extra = { inTok: 0, outTok: 0, cacheRead: 0, cost: 0, requests: 0 };
        extra.inTok += v.inTok || 0;
        extra.outTok += v.outTok || 0;
        extra.cacheRead += v.cacheRead || 0;
        extra.cost += v.cost || 0;
        extra.requests += v.requests || 0;
      }
    }
    if (!base && !extra) return null;
    return {
      inTok: (base?.inTok || 0) + (extra?.inTok || 0),
      outTok: (base?.outTok || 0) + (extra?.outTok || 0),
      cacheRead: (base?.cacheRead || 0) + (extra?.cacheRead || 0),
      cost: (base?.cost || 0) + (extra?.cost || 0),
      requests: (base?.requests || 0) + (extra?.requests || 0)
    };
  }

  function buildHeatmapHtml(acct, dailyAccountStats) {
    const days = normalizeHeatmapDays(accountPrefs.heatmapDays);
    const totalCells = days === 365 ? 364 : days;
    const titleSuffix = days === 365 ? "近 1 年" : `近 ${days} 天`;
    const mergeUntracked = Boolean(acct._mergedUntracked);
    const today = new Date();
    const dates = [];
    for (let i = totalCells - 1; i >= 0; i--) {
      dates.push(formatDateKeyLocal(new Date(today.getTime() - i * 86400000)));
    }
    let maxVal = 0;
    for (const dt of dates) {
      const dStat = resolveDailyAcctStat(dailyAccountStats, dt, acct.account, mergeUntracked);
      const cost = dStat?.cost || 0;
      maxVal = Math.max(maxVal, cost);
    }
    if (maxVal <= 0) maxVal = 5;

    const cellsHtml = dates
      .map((dt) => {
        const dStat = resolveDailyAcctStat(dailyAccountStats, dt, acct.account, mergeUntracked);
        const tok = dStat ? (dStat.inTok || 0) + (dStat.outTok || 0) + (dStat.cacheRead || 0) : 0;
        const cost = dStat?.cost || 0;
        const reqs = dStat?.requests || 0;
        const hasAct = tok > 0 || cost > 0;
        if (!hasAct) {
          const tip = `<div class="nb-tip-head"><span>${dt}</span></div><div class="nb-muted">暂无活动记录</div>`;
          return `<div class="nb-hm-cell level-0" data-tooltip-html="${esc(tip)}"></div>`;
        }
        const ratio = Math.min(1, Math.max(0.05, cost / maxVal));
        const level = ratio > 0.65 ? "level-4" : ratio > 0.4 ? "level-3" : ratio > 0.15 ? "level-2" : "level-1";
        const tip = `
          <div class="nb-tip-head"><span>${dt}</span><span class="nb-tip-tag">${fmtUsdCny(cost)}</span></div>
          <div class="nb-tip-row"><span>Token 总量</span><b>${fmtNum(tok)} (${fmtInt(reqs)} 次)</b></div>
        `;
        return `<div class="nb-hm-cell ${level}" data-tooltip-html="${esc(tip)}"></div>`;
      })
      .join("");

    const midDate = dates[Math.floor(dates.length / 2)] || dates[0];
    return `
      <div class="nb-heatmap-box">
        <div class="nb-heatmap-meta">
          <span>配额消耗活跃度（${titleSuffix}）</span>
          <span class="nb-heatmap-legend">
            <span>少</span>
            <i class="nb-hm-cell level-0"></i>
            <i class="nb-hm-cell level-1"></i>
            <i class="nb-hm-cell level-2"></i>
            <i class="nb-hm-cell level-3"></i>
            <i class="nb-hm-cell level-4"></i>
            <span>多</span>
          </span>
        </div>
        <div class="nb-heatmap-grid days-${days}">${cellsHtml}</div>
        <div class="nb-heatmap-dates">
          <span>${shortDateLabel(dates[0])}</span>
          <span>${shortDateLabel(midDate)}</span>
          <span>${shortDateLabel(dates[dates.length - 1])}</span>
        </div>
      </div>
    `;
  }

  function buildMergedHeatmapHtml(workList, dailyAccountStats) {
    const days = normalizeHeatmapDays(accountPrefs.heatmapDays);
    const totalCells = days === 365 ? 364 : days;
    const titleSuffix = days === 365 ? "近 1 年" : `近 ${days} 天`;
    const today = new Date();
    const dates = [];
    for (let i = totalCells - 1; i >= 0; i--) {
      dates.push(formatDateKeyLocal(new Date(today.getTime() - i * 86400000)));
    }

    const dayTotals = new Map();
    let maxVal = 0;
    for (const dt of dates) {
      let cost = 0;
      let tok = 0;
      let reqs = 0;
      const breakdown = [];
      for (const acct of workList || []) {
        const dStat = resolveDailyAcctStat(dailyAccountStats, dt, acct.account, Boolean(acct._mergedUntracked));
        if (!dStat) continue;
        const c = dStat.cost || 0;
        const t = (dStat.inTok || 0) + (dStat.outTok || 0) + (dStat.cacheRead || 0);
        const r = dStat.requests || 0;
        if (c > 0 || t > 0) {
          cost += c;
          tok += t;
          reqs += r;
          breakdown.push({
            label: acct.isUntracked ? "早期未跟踪历史" : maskAccountEmail(acct.account),
            cost: c,
            tok: t
          });
        }
      }
      breakdown.sort((a, b) => b.cost - a.cost || b.tok - a.tok);
      dayTotals.set(dt, { cost, tok, reqs, breakdown });
      maxVal = Math.max(maxVal, cost);
    }
    if (maxVal <= 0) maxVal = 5;

    const cellsHtml = dates
      .map((dt) => {
        const info = dayTotals.get(dt) || { cost: 0, tok: 0, reqs: 0, breakdown: [] };
        const hasAct = info.tok > 0 || info.cost > 0;
        if (!hasAct) {
          const tip = `<div class="nb-tip-head"><span>${dt}</span></div><div class="nb-muted">暂无活动记录</div>`;
          return `<div class="nb-hm-cell level-0" data-tooltip-html="${esc(tip)}"></div>`;
        }
        const ratio = Math.min(1, Math.max(0.05, info.cost / maxVal));
        const level = ratio > 0.65 ? "level-4" : ratio > 0.4 ? "level-3" : ratio > 0.15 ? "level-2" : "level-1";
        const topAcctsHtml = info.breakdown
          .slice(0, 4)
          .map((b) => `<div class="nb-tip-row"><span>${esc(b.label)}</span><b>${fmtUsdCny(b.cost)}</b></div>`)
          .join("");
        const tip = `
          <div class="nb-tip-head"><span>${dt}</span><span class="nb-tip-tag">${fmtUsdCny(info.cost)}</span></div>
          <div class="nb-tip-row"><span>合并总量</span><b>${fmtNum(info.tok)} (${fmtInt(info.reqs)} 次)</b></div>
          ${topAcctsHtml}
        `;
        return `<div class="nb-hm-cell ${level}" data-tooltip-html="${esc(tip)}"></div>`;
      })
      .join("");

    const midDate = dates[Math.floor(dates.length / 2)] || dates[0];
    return `
      <div class="nb-heatmap-box">
        <div class="nb-heatmap-meta">
          <span>全部账号配额消耗活跃度（${titleSuffix}）</span>
          <span class="nb-heatmap-legend">
            <span>少</span>
            <i class="nb-hm-cell level-0"></i>
            <i class="nb-hm-cell level-1"></i>
            <i class="nb-hm-cell level-2"></i>
            <i class="nb-hm-cell level-3"></i>
            <i class="nb-hm-cell level-4"></i>
            <span>多</span>
          </span>
        </div>
        <div class="nb-heatmap-grid days-${days}">${cellsHtml}</div>
        <div class="nb-heatmap-dates">
          <span>${shortDateLabel(dates[0])}</span>
          <span>${shortDateLabel(midDate)}</span>
          <span>${shortDateLabel(dates[dates.length - 1])}</span>
        </div>
      </div>
    `;
  }

  function renderAccountsDistribution(agg, overview, spec) {
    const el = document.getElementById("nb-accounts-list");
    if (!el) return;
    const rawList = accountsScope === "all-time" ? overview?.accountDistribution || [] : agg?.accounts || [];
    const scopeLbl = accountsScope === "all-time" ? "全量历史" : spec.labelZh;
    syncAccountPrefsUi(rawList);

    if (!rawList || rawList.length === 0) {
      el.innerHTML = `<div class="nb-empty-hint">当前范围暂无账号消耗记录</div>`;
      return;
    }

    // 1) 复制并按需合并「早期未跟踪历史」至指定真实账号，或按偏好隐藏
    let workList = rawList.map((item) => ({
      ...item,
      isUntracked: Boolean(item.isUntracked || String(item.account || "").toLowerCase().includes("untracked")),
      convIds: Array.isArray(item.convIds) ? [...item.convIds] : [],
      _mergedUntracked: false
    }));

    const untrackedItems = workList.filter((a) => a.isUntracked);
    const assignTargetEmail = accountPrefs.assignUntrackedTo || "";
    const assignTarget = assignTargetEmail
      ? workList.find((a) => !a.isUntracked && a.account === assignTargetEmail)
      : null;

    let hiddenNote = "";
    if (assignTarget && untrackedItems.length > 0) {
      const mergedSet = new Set(assignTarget.convIds || []);
      for (const u of untrackedItems) {
        assignTarget.totalTokens = (assignTarget.totalTokens || 0) + (u.totalTokens || 0);
        assignTarget.cost = (assignTarget.cost || 0) + (u.cost || 0);
        assignTarget.inputTok = (assignTarget.inputTok || 0) + (u.inputTok || 0);
        assignTarget.outTok = (assignTarget.outTok || 0) + (u.outTok || 0);
        assignTarget.cacheRead = (assignTarget.cacheRead || 0) + (u.cacheRead || 0);
        assignTarget.thinkTok = (assignTarget.thinkTok || 0) + (u.thinkTok || 0);
        assignTarget.requests = (assignTarget.requests || 0) + (u.requests || 0);
        if (u.convIds && u.convIds.length) {
          for (const cid of u.convIds) mergedSet.add(cid);
        } else {
          assignTarget.conversationCount = (assignTarget.conversationCount || 0) + (u.conversationCount || 0);
        }
      }
      if (mergedSet.size > 0) {
        assignTarget.convIds = Array.from(mergedSet);
        assignTarget.conversationCount = mergedSet.size;
      }
      assignTarget._mergedUntracked = true;
      workList = workList.filter((a) => !a.isUntracked);
    } else if (accountPrefs.hideUntracked && untrackedItems.length > 0) {
      const uCost = untrackedItems.reduce((a, x) => a + (x.cost || 0), 0);
      const uTok = untrackedItems.reduce((a, x) => a + (x.totalTokens || 0), 0);
      hiddenNote = `已隐藏早期历史 ${fmtUsdCny(uCost)} (${fmtNum(uTok)} Token)`;
      workList = workList.filter((a) => !a.isUntracked);
    }

    if (workList.length === 0) {
      el.innerHTML = `<div class="nb-empty-hint">已隐藏早期历史记录，当前范围暂无其他账号数据</div>`;
      return;
    }

    const totCost = workList.reduce((a, x) => a + (x.cost || 0), 0);
    const totTok = workList.reduce((a, x) => a + (x.totalTokens || 0), 0);
    const realCount = workList.filter((a) => !a.isUntracked).length;
    const hasSeparateUntracked = workList.some((a) => a.isUntracked);

    // 去重会话总数：优先按 convIds 并集去重，全量历史未隐藏/已归属时以 overview.totalConversations 为上限基准
    const dedupConvSet = new Set();
    let hasConvIds = false;
    for (const item of workList) {
      for (const cid of item.convIds || []) {
        dedupConvSet.add(cid);
        hasConvIds = true;
      }
    }
    let totSess = 0;
    if (hasConvIds) {
      totSess = dedupConvSet.size;
    } else if (accountsScope === "all-time" && overview?.dailyAccountStats) {
      const ovConvSet = new Set();
      const visibleAccounts = new Set(workList.map((w) => w.account));
      for (const dayObj of Object.values(overview.dailyAccountStats)) {
        for (const [em, st] of Object.entries(dayObj || {})) {
          const targetEm = assignTarget && em.toLowerCase().includes("untracked") ? assignTarget.account : em;
          if (!visibleAccounts.has(targetEm)) continue;
          for (const cid of st.conversationIds || []) ovConvSet.add(cid);
        }
      }
      totSess = ovConvSet.size > 0 ? ovConvSet.size : Math.max(...workList.map((a) => a.conversationCount || 0), 0);
    } else {
      totSess = Math.max(...workList.map((a) => a.conversationCount || 0), 0);
    }
    if (accountsScope === "all-time" && !accountPrefs.hideUntracked && Number(overview?.totalConversations) > 0) {
      totSess = overview.totalConversations;
    }

    const primaryRealEmail =
      workList.find((x) => !x.isUntracked && x.isCurrent)?.account ||
      workList.find((x) => !x.isUntracked)?.account ||
      "";

    const rowsHtml = workList
      .map((a) => {
        const sharePct = totCost > 0 ? ((a.cost || 0) / totCost) * 100 : totTok > 0 ? ((a.totalTokens || 0) / totTok) * 100 : 0;
        const cap = a.quotaCapacity;
        const tierName = a.planName || a.userTier || cap?.planName || cap?.userTier || "";
        const isCalibrated = cap?.status === "calibrated";
        const s5 = Number(cap?.sampleCount5h ?? (cap?.history?.length || 0));
        const s7 = Number(cap?.sampleCountWeekly ?? (cap?.history?.length || 0));
        const est5h = isCalibrated && s5 >= 2 ? (cap?.fiveHourCost ?? (cap?.fiveHourTokens ? Math.round((cap.fiveHourTokens * 0.35) / 1e6 * 100) / 100 : null)) : null;
        const est7d = isCalibrated && s7 >= 2 ? (cap?.sevenDayCost ?? (cap?.sevenDayTokens ? Math.round((cap.sevenDayTokens * 0.35) / 1e6 * 100) / 100 : null)) : null;
        const quotaPills =
          !a.isUntracked && (est5h || est7d)
            ? `<div class="nb-acct-pills">
                ${est5h ? `<span class="nb-code-pill" title="基于近期配额消耗变化反推估算，仅供参考">5h 估算 ~${fmtUsdCny(est5h, { cnyDecimals: 1 })}</span>` : ""}
                ${est7d ? `<span class="nb-code-pill" title="基于近期配额消耗变化反推估算，仅供参考">7d 估算 ~${fmtUsdCny(est7d, { cnyDecimals: 1 })}</span>` : ""}
              </div>`
            : "";

        const untrackedAssignBtn =
          a.isUntracked && primaryRealEmail
            ? `<button type="button" class="nb-btn ghost nb-btn-sm" data-nb-assign-untracked="${esc(primaryRealEmail)}" title="将开启账号追踪前的早期历史合并计入主账号">一键归属至 ${esc(maskAccountLocal(primaryRealEmail.split("@")[0]))}</button>`
            : "";

        const dispAcctName = a.isUntracked ? "早期未跟踪历史数据" : maskAccountEmail(a.account);
        return `
          <div class="nb-acct-row">
            <div class="nb-acct-top">
              <div class="nb-acct-id">
                <span class="nb-acct-name">${esc(dispAcctName)}</span>
                ${!a.isUntracked && tierName ? `<span class="nb-badge ok">${esc(tierName)}</span>` : ""}
                ${a.isCurrent ? `<span class="nb-badge">当前在线</span>` : ""}
                ${a._mergedUntracked ? `<span class="nb-badge">含早期历史</span>` : ""}
                ${a.isUntracked ? `<span class="nb-pct-pill">追踪开启前</span>` : ""}
              </div>
              <div class="nb-acct-spend">
                <span class="nb-muted">折算消耗:</span> <b>${fmtUsdCny(a.cost || 0)}</b>
                <span class="nb-pct-pill">${sharePct.toFixed(1)}%</span>
              </div>
            </div>
            <div class="nb-model-track"><div class="nb-model-fill" style="width:${sharePct.toFixed(2)}%;background:${a.isUntracked ? "#6b7280" : "#3B82F6"}"></div></div>
            <div class="nb-acct-foot">
              <span class="nb-muted">
                ${a.isUntracked ? `${fmtNum(a.totalTokens)} Token · ${fmtInt(a.requests)} 次调用 · Antigravity 本地库未记录历史邮箱，此为安装引力中枢前的历史用量` : `${fmtNum(a.totalTokens)} Token · ${fmtInt(a.requests)} 次调用`}
              </span>
              ${quotaPills}${untrackedAssignBtn}
            </div>
            ${!a.isUntracked ? buildHeatmapHtml(a, overview?.dailyAccountStats) : ""}
          </div>
        `;
      })
      .join("");

    const acctSummaryPrefix = realCount > 0
      ? `<b>${fmtInt(realCount)}</b> 个真实账号${hasSeparateUntracked ? " <span class=\"nb-muted\">(+ 早期历史)</span>" : ""}`
      : `<b>早期未跟踪历史</b>`;

    const viewMode = normalizeAccountViewMode(accountPrefs.accountViewMode);
    let bodyHtml = "";

    if (viewMode === "merged") {
      const totReqs = workList.reduce((a, x) => a + (x.requests || 0), 0);
      let est5hSum = 0;
      let est5hCount = 0;
      let est7dSum = 0;
      let est7dCount = 0;
      for (const a of workList) {
        if (a.isUntracked) continue;
        const cap = a.quotaCapacity;
        const isCalibrated = cap?.status === "calibrated";
        const s5 = Number(cap?.sampleCount5h ?? (cap?.history?.length || 0));
        const s7 = Number(cap?.sampleCountWeekly ?? (cap?.history?.length || 0));
        const e5 = isCalibrated && s5 >= 2 ? (cap?.fiveHourCost ?? (cap?.fiveHourTokens ? Math.round((cap.fiveHourTokens * 0.35) / 1e6 * 100) / 100 : null)) : null;
        const e7 = isCalibrated && s7 >= 2 ? (cap?.sevenDayCost ?? (cap?.sevenDayTokens ? Math.round((cap.sevenDayTokens * 0.35) / 1e6 * 100) / 100 : null)) : null;
        if (typeof e5 === "number" && e5 > 0) {
          est5hSum += e5;
          est5hCount++;
        }
        if (typeof e7 === "number" && e7 > 0) {
          est7dSum += e7;
          est7dCount++;
        }
      }
      const mergedQuotaPills =
        est5hCount > 0 || est7dCount > 0
          ? `<div class="nb-acct-pills">
              ${est5hCount > 0 ? `<span class="nb-code-pill" title="已校准 ${est5hCount} 个账号 5h 估算之和，仅供参考">5h 合计估算 ~${fmtUsdCny(est5hSum, { cnyDecimals: 1 })}</span>` : ""}
              ${est7dCount > 0 ? `<span class="nb-code-pill" title="已校准 ${est7dCount} 个账号 7d 估算之和，仅供参考">7d 合计估算 ~${fmtUsdCny(est7dSum, { cnyDecimals: 1 })}</span>` : ""}
            </div>`
          : "";

      const segHtml = workList
        .map((a, idx) => {
          const sharePct = totCost > 0 ? ((a.cost || 0) / totCost) * 100 : totTok > 0 ? ((a.totalTokens || 0) / totTok) * 100 : 0;
          if (sharePct <= 0) return "";
          const segColor = a.isUntracked ? "#6b7280" : MODEL_COLORS[idx % MODEL_COLORS.length];
          const dispName = a.isUntracked ? "早期未跟踪历史数据" : maskAccountEmail(a.account);
          const tip = `
            <div class="nb-tip-head"><span>${esc(dispName)}</span><span class="nb-tip-tag">${sharePct.toFixed(1)}%</span></div>
            <div class="nb-tip-row"><span>折算消耗</span><b>${fmtUsdCny(a.cost || 0)}</b></div>
            <div class="nb-tip-row"><span>Token / 调用</span><b>${fmtNum(a.totalTokens)} · ${fmtInt(a.requests)} 次</b></div>
          `;
          return `<div class="nb-merged-seg" style="width:${sharePct.toFixed(2)}%;background:${segColor}" data-tooltip-html="${esc(tip)}"></div>`;
        })
        .join("");

      const hasMergedUntracked = workList.some((a) => a._mergedUntracked);
      const mergedHeatmapHtml = buildMergedHeatmapHtml(workList, overview?.dailyAccountStats);

      bodyHtml = `
        <div class="nb-acct-list">
          <div class="nb-acct-row is-merged-card">
            <div class="nb-acct-top">
              <div class="nb-acct-id">
                <span class="nb-acct-name">全部账号合并消耗</span>
                <span class="nb-badge ok">${fmtInt(workList.length)} 个账号</span>
                ${hasMergedUntracked ? `<span class="nb-badge">含早期历史</span>` : ""}
              </div>
              <div class="nb-acct-spend">
                <span class="nb-muted">折算消耗:</span> <b>${fmtUsdCny(totCost)}</b>
                <span class="nb-pct-pill">100%</span>
              </div>
            </div>
            <div class="nb-model-track nb-merged-track">${segHtml}</div>
            <div class="nb-acct-foot">
              <span class="nb-muted">${fmtNum(totTok)} Token · ${fmtInt(totReqs)} 次调用 · ${fmtInt(totSess)} 个会话</span>
              ${mergedQuotaPills}
            </div>
            ${mergedHeatmapHtml}
          </div>
          <button type="button" class="nb-acct-expand-btn" data-nb-toggle-acct-view="split">
            <span>分账号额度消耗（展开全部 ${fmtInt(workList.length)} 个账号）</span>
            <span class="nb-acct-expand-arrow">▾</span>
          </button>
        </div>
      `;
    } else {
      bodyHtml = `
        <button type="button" class="nb-acct-expand-btn is-expanded" data-nb-toggle-acct-view="merged">
          <span>分账号额度消耗（已展开 ${fmtInt(workList.length)} 个账号 · 点击收起为合并展示）</span>
          <span class="nb-acct-expand-arrow">▴</span>
        </button>
        <div class="nb-acct-list">${rowsHtml}</div>
      `;
    }

    el.innerHTML = `
      <div class="nb-dist-summary">
        <span>${acctSummaryPrefix} · <b>${fmtInt(totSess)}</b> 个会话 · 折算 <b>${fmtUsdCny(totCost)}</b> <span class="nb-muted">(${fmtNum(totTok)} Token)</span></span>
        <div class="nb-inline-controls" style="gap:6px;">
          ${hiddenNote ? `<span class="nb-muted" style="font-size:11px;">${esc(hiddenNote)}</span>` : ""}
          <span class="nb-scope-pill">${esc(scopeLbl)}</span>
        </div>
      </div>
      ${bodyHtml}
    `;
    el.querySelectorAll("[data-nb-toggle-acct-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = normalizeAccountViewMode(btn.getAttribute("data-nb-toggle-acct-view"));
        persistAccountPrefs({ accountViewMode: nextMode });
      });
    });
    el.querySelectorAll("[data-nb-assign-untracked]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-nb-assign-untracked") || "";
        if (!target) return;
        persistAccountPrefs({ assignUntrackedTo: target, hideUntracked: false });
        showToast(`已将早期未跟踪历史合并至 ${target}`);
      });
    });
    bindDataTooltips(el);
  }

  function renderAllAnalytics() {
    const spec = resolveRangeSpec(activeRange, customStart, customEnd);
    let agg = buildRangeAggregate(cachedOverview, cachedSession, spec);
    if (!agg && activeRange === "session" && cachedOverview) {
      // 当前无活跃会话时回退展示全局近 30 天
      activeRange = "last-30-days";
      document.querySelectorAll("#nb-range-seg button").forEach((b) => {
        b.classList.toggle("active", b.dataset.range === activeRange);
      });
      const fallbackSpec = resolveRangeSpec(activeRange, customStart, customEnd);
      agg = buildRangeAggregate(cachedOverview, cachedSession, fallbackSpec);
      if (agg) {
        renderHeroAndKpis(agg, fallbackSpec);
        renderActivityChart(agg.activityBars);
        renderModelsDistribution(agg.models, fallbackSpec);
        renderSpeedTrendsChart(agg.speedSeries, agg.models);
        renderLatencyScatterChart(agg.scatterPts, fallbackSpec);
        renderToolsDistribution(agg.tools);
        renderProjectsDistribution(agg, cachedOverview, fallbackSpec);
        renderAccountsDistribution(agg, cachedOverview, fallbackSpec);
      }
      return;
    }
    if (!agg) return;
    renderHeroAndKpis(agg, spec);
    renderActivityChart(agg.activityBars);
    renderModelsDistribution(agg.models, spec);
    renderSpeedTrendsChart(agg.speedSeries, agg.models);
    renderLatencyScatterChart(agg.scatterPts, spec);
    renderToolsDistribution(agg.tools);
    renderProjectsDistribution(agg, cachedOverview, spec);
    renderAccountsDistribution(agg, cachedOverview, spec);
  }

  const savedCloudScopeRaw = lsGet("nb.cloud.scope", "");
  let cloudDbScope = savedCloudScopeRaw || "local";
  let cloudDbScopeUserPicked = Boolean(savedCloudScopeRaw);
  let cloudDbState = null;
  let cachedLocalOverview = null;
  let cachedCloudOverview = null;

  function ensureNonSessionRangeForCloud(notify = false) {
    if (activeRange !== "session") return;
    activeRange = "last-30-days";
    lsSet("nb.analytics.range", activeRange);
    document.querySelectorAll("#nb-range-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.range === activeRange);
    });
    const customRowEl = document.getElementById("nb-custom-range-row");
    if (customRowEl) customRowEl.style.display = "none";
    if (notify) {
      showToast("已切换至「近 30 天」以展示跨设备合并统计图表");
    }
  }

  function detectDialectLabel(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return { label: "自动识别", ddl: "" };
    if (/^mysqls:\/\//i.test(s)) return { label: "MySQL (TLS)", ddl: "mysql" };
    if (/^(mysql|mariadb):\/\//i.test(s)) return { label: "MySQL", ddl: "mysql" };
    if (/^postgres(ql)?:\/\//i.test(s)) return { label: "PostgreSQL", ddl: "postgres" };
    if (/^(libsql|https?):\/\//i.test(s)) return { label: "libSQL", ddl: "sqlite" };
    if (/^sqlite:/i.test(s) || /\.(db|sqlite|sqlite3)$/i.test(s) || /^[~./\\]/.test(s) || /^[A-Za-z]:[\\/]/.test(s)) {
      return { label: "SQLite", ddl: "sqlite" };
    }
    return { label: "未知格式", ddl: "" };
  }

  function fmtSyncClock(ts) {
    const n = Number(ts) || 0;
    if (!n) return "尚未同步";
    const d = new Date(n);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${mi}`;
  }

  function renderCloudScopeControls() {
    const seg = document.getElementById("nb-cloud-scope-seg");
    const sel = document.getElementById("nb-cloud-machine-select");
    const syncBtn = document.getElementById("nb-btn-cloud-quick-sync");
    const strip = document.getElementById("nb-cloud-machines-strip");
    const configured = Boolean(cloudDbState?.configured);
    if (seg) seg.style.display = configured ? "inline-flex" : "none";
    if (syncBtn) syncBtn.style.display = configured ? "inline-flex" : "none";

    if (!configured) {
      if (sel) sel.style.display = "none";
      if (strip) strip.style.display = "none";
      if (cloudDbScope !== "local") {
        cloudDbScope = "local";
        lsSet("nb.cloud.scope", "local");
      }
      return;
    }

    const machines = cachedCloudOverview?._cloudMeta?.machines || cloudDbState?.machines || [];
    if (seg) {
      const segVal = cloudDbScope === "local" ? "local" : "merged";
      seg.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.cloudScope === segVal && !cloudDbScope.startsWith("machine:"));
      });
    }
    if (sel) {
      if (machines.length > 0) {
        sel.style.display = "inline-block";
        const curVal = cloudDbScope.startsWith("machine:") ? cloudDbScope : "";
        sel.innerHTML = `<option value="">全部设备 (${machines.length})</option>` + machines.map((m) => {
          const val = `machine:${m.machineId}`;
          const tag = m.isLocal ? " · 本机" : "";
          return `<option value="${esc(val)}">${esc(m.machineName || m.machineId)}${tag}</option>`;
        }).join("");
        sel.value = machines.some((m) => `machine:${m.machineId}` === curVal) ? curVal : "";
      } else {
        sel.style.display = "none";
      }
    }

    if (strip) {
      const meta = cachedCloudOverview?._cloudMeta;
      if (cloudDbScope !== "local" && meta && Array.isArray(meta.machines) && meta.machines.length > 0) {
        strip.style.display = "flex";
        const chips = meta.machines.map((m) => {
          const isLocal = Boolean(m.isLocal || m.machineId === cloudDbState?.machineId);
          const tok = fmtTokenZh(m.totalTokens || 0);
          return `<span class="nb-cloud-machine-chip${isLocal ? " is-local" : ""}" title="${esc(m.machineId)} · ${esc(m.platform || "")}"><span>${esc(m.machineName || m.machineId)}${isLocal ? " (本机)" : ""}</span><b>${m.sharePct ?? 0}%</b><span class="nb-muted">${esc(tok)}</span></span>`;
        }).join("");
        const offlineTag = meta.offlineCache ? `<span class="nb-badge warn">离线缓存</span>` : "";
        const ig = meta.integrity;
        let lockTag = "";
        if (ig?.locked) {
          const rej = Number(ig.rejectedRows) || 0;
          const delCnt = Array.isArray(ig.deleteDetectedMachines) ? ig.deleteDetectedMachines.length : 0;
          if (rej > 0 || delCnt > 0) {
            const parts = [];
            if (rej > 0) parts.push(`已拦截 ${rej} 条外部篡改记录（未计入）`);
            if (delCnt > 0) parts.push(`检测到 ${ig.deleteDetectedMachines.join("、")} 疑似外部删改`);
            lockTag = `<span class="nb-badge danger" title="${esc(parts.join("；"))}">${esc(parts[0])}</span>`;
          } else {
            lockTag = `<span class="nb-badge ok" title="已启用 HMAC-SHA256 逐行验签${ig.triggersActive ? " + 数据库写锁触发器" : ""}">防篡改已锁</span>`;
          }
        }
        const scopeTag = cloudDbScope.startsWith("machine:") ? "单机筛选" : `已合并 ${meta.machineCount} 台设备`;
        strip.innerHTML = `<div class="nb-cloud-chips"><span class="nb-muted">${esc(scopeTag)}</span>${chips}</div><div class="nb-inline-controls" style="gap:6px;">${lockTag}${offlineTag}<span class="nb-muted">同步于 ${esc(fmtSyncClock(meta.syncedAt || cloudDbState?.lastSyncAt))}</span></div>`;
      } else {
        strip.style.display = "none";
      }
    }
  }

  function renderCloudDbCard() {
    const st = cloudDbState;
    if (!st) return;
    const badge = document.getElementById("nb-cdb-status-badge");
    const autoEl = document.getElementById("nb-cdb-auto-sync");
    const nameEl = document.getElementById("nb-cdb-machine-name");
    const dialectEl = document.getElementById("nb-cdb-dialect-badge");
    const hintEl = document.getElementById("nb-cdb-masked-hint");
    const metaEl = document.getElementById("nb-cdb-sync-meta");
    const ddlSel = document.getElementById("nb-cdb-ddl-dialect");
    const listEl = document.getElementById("nb-cdb-machines-list");

    const dialectMap = { mysql: "MySQL", postgres: "PostgreSQL", sqlite: "SQLite", libsql: "libSQL" };
    const dialectName = dialectMap[st.dialect] || "自动识别";

    if (badge) {
      badge.classList.remove("ok", "warn", "danger");
      if (!st.configured) {
        badge.textContent = "未配置";
      } else if (st.lastError) {
        badge.textContent = "同步异常 · 已降级缓存";
        badge.classList.add("warn");
      } else if (st.lastSyncAt) {
        badge.textContent = `已连接 · ${dialectName}`;
        badge.classList.add("ok");
      } else {
        badge.textContent = `已配置 · ${dialectName}`;
        badge.classList.add("ok");
      }
    }
    if (autoEl) autoEl.checked = st.autoSync !== false;
    if (nameEl && document.activeElement !== nameEl) {
      nameEl.value = st.machineName || "";
    }
    const urlInput = document.getElementById("nb-cdb-url");
    if (dialectEl && (!urlInput || !urlInput.value.trim())) {
      dialectEl.textContent = st.configured ? dialectName : "自动识别";
    }
    if (ddlSel && st.dialect && (!urlInput || !urlInput.value.trim())) {
      ddlSel.value = st.dialect === "libsql" ? "sqlite" : st.dialect;
    }
    if (hintEl) {
      hintEl.textContent = st.configured && st.maskedUrl
        ? `当前已保存：${st.maskedUrl}`
        : "支持 mysql:// · postgresql:// · sqlite:///path/stats.db · libsql://";
    }
    if (metaEl) {
      if (st.lastError) {
        metaEl.textContent = `最近同步失败：${st.lastError}`;
      } else if (st.lastSyncAt) {
        const cnt = Array.isArray(st.machines) ? st.machines.length : 0;
        metaEl.textContent = `最近同步：${fmtSyncClock(st.lastSyncAt)} · 云端共 ${cnt} 台设备 · 密码仅存本机 0600 凭据文件`;
      } else {
        metaEl.textContent = "密码仅存本机 0600 凭据文件，连接串留空保存可保留原密码";
      }
    }
    if (listEl) {
      const machines = Array.isArray(st.machines) ? st.machines : [];
      if (st.configured && machines.length > 0) {
        listEl.style.display = "flex";
        listEl.innerHTML = machines.map((m) => {
          const isMe = m.machineId === st.machineId;
          return `<div class="nb-cdb-machine-row"><span><b>${esc(m.machineName || m.machineId)}</b>${isMe ? ` <span class="nb-badge ok">本机</span>` : ""} <span class="nb-muted">${esc(m.platform || "")}${m.appVersion ? " · v" + esc(m.appVersion) : ""}</span></span><span class="nb-cdb-machine-actions"><span class="nb-muted">更新于 ${esc(fmtSyncClock(m.lastSyncAt))}</span><button type="button" class="nb-btn ghost nb-btn-xs nb-btn-cdb-remove-machine" data-machine-id="${esc(m.machineId)}" data-machine-name="${esc(m.machineName || m.machineId)}" data-is-local="${isMe ? "1" : "0"}" title="通过引力中枢安全移除该设备在云端 4 张表中的所有记录">移除远程</button></span></div>`;
        }).join("");
      } else {
        listEl.style.display = "none";
      }
    }

    // 防篡改写锁与验签约束区块（默认强制常驻启用，不提供关闭/解锁开关）
    const lockBlock = document.getElementById("nb-cdb-lock-block");
    const lockBadge = document.getElementById("nb-cdb-lock-badge");
    const lockFp = document.getElementById("nb-cdb-lock-fp");
    const lockHint = document.getElementById("nb-cdb-lock-hint");
    const copySecBtn = document.getElementById("nb-btn-cdb-copy-secret");
    if (lockBlock) {
      lockBlock.style.display = st.configured ? "flex" : "none";
    }
    if (st.configured) {
      const ig = st.integritySummary || {};
      const hasSecret = Boolean(st.hasIntegritySecret);
      const rej = Number(ig.rejectedRows) || 0;
      const delCnt = Array.isArray(ig.deleteDetectedMachines) ? ig.deleteDetectedMachines.length : 0;
      if (lockBadge) {
        lockBadge.classList.remove("ok", "warn", "danger");
        if (!hasSecret) {
          lockBadge.textContent = st.lastError && st.lastError.includes("多机口令") ? "待填入多机口令" : "首次同步自动封存";
          lockBadge.classList.add("warn");
        } else if (rej > 0 || delCnt > 0) {
          lockBadge.textContent = rej > 0 ? `已拦截 ${rej} 条外部篡改` : "检测到外部删改";
          lockBadge.classList.add("danger");
        } else {
          lockBadge.textContent = st.triggersActive ? "常驻锁死 · 触发器+验签" : "常驻保护 · 验签拒收";
          lockBadge.classList.add("ok");
        }
      }
      if (lockFp) {
        if (st.integrityFingerprint) {
          lockFp.style.display = "inline-block";
          lockFp.textContent = `指纹 #${st.integrityFingerprint}`;
        } else {
          lockFp.style.display = "none";
        }
      }
      if (lockHint) {
        if (!hasSecret) {
          lockHint.textContent = "首次点击「立即同步」会自动封存历史数据并挂载数据库写锁触发器；若是第二台电脑，请先粘贴第一台设备的锁口令";
        } else if (rej > 0 || delCnt > 0) {
          const warnMsgs = [];
          if (rej > 0) warnMsgs.push(`已拦截 ${rej} 条未验签/外部手改记录（未计入图 1）`);
          if (delCnt > 0) warnMsgs.push(`设备「${ig.deleteDetectedMachines.join("、")}」摘要校验异常（疑似外部删行）`);
          lockHint.textContent = warnMsgs.join(" · ");
        } else {
          lockHint.textContent = st.triggersActive
            ? `已于 ${fmtSyncClock(st.sealedAt || st.lastSyncAt)} 自动封存并常驻锁死：外部工具无法直接增删改，图 1 逐行校验 HMAC-SHA256 签名`
            : `已常驻启用 HMAC-SHA256 显示层验签锁（未计入外部未签名记录）；可点击「刷新写锁触发器」或复制只读隔离 SQL 加固权限`;
        }
      }
      if (copySecBtn) {
        copySecBtn.style.display = hasSecret ? "inline-flex" : "none";
      }
    }
  }

  async function loadCloudDbState() {
    try {
      const r = await apiFetch("/api/suite-cloud-db", { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      if (j && j.ok) {
        cloudDbState = j;
        if (j.configured && !cloudDbScopeUserPicked) {
          cloudDbScope = "merged";
          lsSet("nb.cloud.scope", "merged");
          cloudDbScopeUserPicked = true;
          ensureNonSessionRangeForCloud(false);
        }
        renderCloudDbCard();
        renderCloudScopeControls();
      }
    } catch {}
  }

  async function refreshTelemetry(force = false) {
    try {
      const q = force ? "?force=1" : "";
      const wantCloud = Boolean(cloudDbState?.configured && cloudDbScope !== "local");
      const cloudRefreshParam = force ? "1" : (cloudDbState?.autoSync !== false ? "auto" : "");
      const cloudUrl = `/api/suite-cloud-db/overview?scope=${encodeURIComponent(cloudDbScope)}${cloudRefreshParam ? `&refresh=${cloudRefreshParam}` : ""}`;
      const reqs = [
        apiFetch(`/api/analytics/overview${q}`, { method: "GET" }).then((r) => r.json()),
        apiFetch(`/api/analytics/session${q}`, { method: "GET" }).then((r) => r.json())
      ];
      if (wantCloud) {
        reqs.push(apiFetch(cloudUrl, { method: "GET" }).then((r) => r.json()));
      }
      const results = await Promise.allSettled(reqs);
      const ovRes = results[0];
      const sessRes = results[1];
      const cloudRes = results[2];

      if (ovRes.status === "fulfilled" && ovRes.value?.ok && ovRes.value.data) {
        cachedLocalOverview = ovRes.value.data;
      }
      if (sessRes.status === "fulfilled" && sessRes.value?.ok && sessRes.value.data) {
        cachedSession = sessRes.value.data;
      }
      if (wantCloud && cloudRes && cloudRes.status === "fulfilled" && cloudRes.value?.ok && cloudRes.value.data) {
        cachedCloudOverview = cloudRes.value.data;
        cachedOverview = cachedCloudOverview;
        if (cachedCloudOverview._cloudMeta && cloudDbState) {
          cloudDbState = {
            ...cloudDbState,
            lastSyncAt: cachedCloudOverview._cloudMeta.syncedAt || cloudDbState.lastSyncAt,
            machines: Array.isArray(cachedCloudOverview._cloudMeta.machines) && cachedCloudOverview._cloudMeta.machines.length
              ? cachedCloudOverview._cloudMeta.machines
              : cloudDbState.machines
          };
          renderCloudDbCard();
        }
      } else {
        cachedCloudOverview = null;
        cachedOverview = cachedLocalOverview;
      }
      renderCloudScopeControls();
      renderAllAnalytics();
    } catch {}
    syncTpsMonitor();
  }

  async function syncTpsMonitor() {
    try {
      const r = await apiFetch("/api/suite-tps-monitor", { method: "GET" });
      if (!r.ok) {
        renderTpsMonitorSection();
        return;
      }
      const j = await r.json();
      if (j && j.ok) {
        tpsMonitorState = {
          enabled: j.enabled !== false,
          peakTps: Number(j.peakTps) || 0,
          minTps: Number(j.minTps) || 0,
          avgTps: Number(j.avgTps) || 0,
          sampleCount: Number(j.sampleCount) || 0,
          lastTps: Number(j.lastTps) || 0
        };
        lsSet("nb.tps.monitor.enabled", tpsMonitorState.enabled ? "1" : "0");
        renderTpsMonitorSection();
      }
    } catch {
      renderTpsMonitorSection();
    }
  }

  async function setTpsMonitorEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    tpsMonitorState.enabled = nextEnabled;
    lsSet("nb.tps.monitor.enabled", nextEnabled ? "1" : "0");
    renderTpsMonitorSection();

    try {
      await apiFetch("/api/suite-tps-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled })
      });
    } catch {}

    await patchConfig(
      {
        themeVars: {
          ...(currentConfig?.themeVars || {}),
          "--ag-tps-monitor": nextEnabled ? "on" : "off"
        }
      },
      nextEnabled ? "已开启 Token 吞吐极值监控（峰值 / 最低 / 平均）" : "已关闭 Token 吞吐监控"
    );
  }

  async function resetTpsMonitor() {
    const seq = String(Date.now());
    tpsMonitorState = {
      ...tpsMonitorState,
      peakTps: 0,
      minTps: 0,
      avgTps: 0,
      sampleCount: 0,
      lastTps: 0
    };
    renderTpsMonitorSection();

    try {
      await apiFetch("/api/suite-tps-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" })
      });
    } catch {}

    await patchConfig(
      {
        themeVars: {
          ...(currentConfig?.themeVars || {}),
          "--ag-tps-monitor-reset": seq
        }
      },
      "已重置实时 Token 吞吐采样记录"
    );
  }

  document.getElementById("nb-tps-monitor-toggle")?.addEventListener("change", (e) => {
    setTpsMonitorEnabled(e.currentTarget.checked);
  });
  document.getElementById("nb-cfg-tps-monitor")?.addEventListener("change", (e) => {
    setTpsMonitorEnabled(e.currentTarget.checked);
  });
  document.getElementById("nb-btn-tps-reset")?.addEventListener("click", resetTpsMonitor);

  // 时间范围按钮 & 自定义日期 & 作用域切换
  const rangeSeg = document.getElementById("nb-range-seg");
  const customRow = document.getElementById("nb-custom-range-row");
  rangeSeg?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeRange = btn.dataset.range || "last-30-days";
      lsSet("nb.analytics.range", activeRange);
      rangeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
      if (customRow) customRow.style.display = activeRange === "custom" ? "flex" : "none";
      if (activeRange === "session" && !cachedSession) {
        refreshTelemetry(false);
      } else {
        renderAllAnalytics();
      }
    });
  });

  document.getElementById("nb-btn-apply-custom")?.addEventListener("click", () => {
    customStart = customStartEl?.value || customStart;
    customEnd = customEndEl?.value || customEnd;
    lsSet("nb.analytics.customStart", customStart);
    lsSet("nb.analytics.customEnd", customEnd);
    renderAllAnalytics();
  });

  document.getElementById("nb-btn-refresh-analytics")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      await refreshTelemetry(true);
      showToast(cloudDbScope !== "local" && cloudDbState?.configured ? "已刷新多机合并遥测数据" : "已刷新本地 SQLite 会话遥测数据");
    }, { loadingLabel: "刷新中" });
  });

  // 多机云端消耗同步范围切换 & 快捷同步 & 系统中枢配置交互
  document.getElementById("nb-cloud-scope-seg")?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.cloudScope || "local";
      cloudDbScope = next;
      cloudDbScopeUserPicked = true;
      lsSet("nb.cloud.scope", next);
      if (next !== "local") ensureNonSessionRangeForCloud(true);
      refreshTelemetry(false);
    });
  });

  document.getElementById("nb-cloud-machine-select")?.addEventListener("change", (e) => {
    const val = String(e.currentTarget.value || "");
    cloudDbScope = val || "merged";
    cloudDbScopeUserPicked = true;
    lsSet("nb.cloud.scope", cloudDbScope);
    ensureNonSessionRangeForCloud(true);
    refreshTelemetry(false);
  });

  async function triggerCloudDbSync(btn, { switchToMerged = false, savePendingInput = false } = {}) {
    await withButtonSpinner(btn, async () => {
      try {
        if (savePendingInput) {
          const machineName = String(document.getElementById("nb-cdb-machine-name")?.value || "").trim();
          const databaseUrl = String(document.getElementById("nb-cdb-url")?.value || "").trim();
          const autoSync = Boolean(document.getElementById("nb-cdb-auto-sync")?.checked);
          const saveRes = await apiFetch("/api/suite-cloud-db", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ machineName, databaseUrl, autoSync })
          }).then((r) => r.json());
          if (!saveRes.ok) {
            showToast(`保存配置失败：${saveRes.error || "请检查连接串格式"}`);
            return;
          }
          cloudDbState = saveRes;
          const urlInput = document.getElementById("nb-cdb-url");
          if (urlInput && databaseUrl) urlInput.value = "";
        }
        const j = await apiFetch("/api/suite-cloud-db/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        }).then((r) => r.json());
        await loadCloudDbState();
        if (j && j.ok) {
          if (switchToMerged && cloudDbScope === "local") {
            cloudDbScope = "merged";
            cloudDbScopeUserPicked = true;
            lsSet("nb.cloud.scope", "merged");
          }
          if (cloudDbScope !== "local") ensureNonSessionRangeForCloud(false);
          await refreshTelemetry(false);
          const up = j.uploaded || {};
          showToast(`云端同步完成：已上传 ${up.daily || 0} 天 / ${up.breakdowns || 0} 条聚合桶，已更新全部图表（合并 ${j.machineCount || 1} 台设备）`);
        } else {
          showToast(`云同步失败：${j?.error || "请检查数据库连通性"}`);
        }
      } catch {
        showToast("云同步请求失败");
      }
    }, { loadingLabel: "同步中..." });
  }

  document.getElementById("nb-btn-cloud-quick-sync")?.addEventListener("click", (e) => {
    triggerCloudDbSync(e.currentTarget, { switchToMerged: true });
  });

  document.getElementById("nb-cdb-url")?.addEventListener("input", (e) => {
    const info = detectDialectLabel(e.currentTarget.value);
    const dialectEl = document.getElementById("nb-cdb-dialect-badge");
    const ddlSel = document.getElementById("nb-cdb-ddl-dialect");
    if (dialectEl) dialectEl.textContent = info.label;
    if (ddlSel && info.ddl) ddlSel.value = info.ddl;
  });

  document.getElementById("nb-cdb-auto-sync")?.addEventListener("change", async (e) => {
    const cb = e.currentTarget;
    const next = Boolean(cb.checked);
    try {
      const r = await apiFetch("/api/suite-cloud-db", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoSync: next })
      });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j?.error || "failed");
      cloudDbState = j;
      renderCloudDbCard();
      showToast(next ? "已开启云端统计自动后台同步（每 5 分钟增量合并）" : "已关闭自动后台同步，仍可随时手动同步");
    } catch {
      cb.checked = !next;
      showToast("更新自动同步开关失败，已回滚");
    }
  });

  document.getElementById("nb-btn-cdb-save")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      const machineName = String(document.getElementById("nb-cdb-machine-name")?.value || "").trim();
      const databaseUrl = String(document.getElementById("nb-cdb-url")?.value || "").trim();
      const autoSync = Boolean(document.getElementById("nb-cdb-auto-sync")?.checked);
      try {
        const j = await apiFetch("/api/suite-cloud-db", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineName, databaseUrl, autoSync })
        }).then((r) => r.json());
        if (j && j.ok) {
          cloudDbState = j;
          const urlInput = document.getElementById("nb-cdb-url");
          if (urlInput && databaseUrl) urlInput.value = "";
          renderCloudDbCard();
          renderCloudScopeControls();
          if (j.configured && databaseUrl) {
            // 新配置了远端链接时立即拉取一次并切至多机合并，确保所有统计图表同步刷新
            const syncRes = await apiFetch("/api/suite-cloud-db/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({})
            }).then((r) => r.json()).catch(() => null);
            await loadCloudDbState();
            if (syncRes && syncRes.ok) {
              cloudDbScope = "merged";
              cloudDbScopeUserPicked = true;
              lsSet("nb.cloud.scope", "merged");
              ensureNonSessionRangeForCloud(false);
              await refreshTelemetry(false);
              showToast(`已保存 ${j.dialect?.toUpperCase() || "数据库"} 连接并完成首轮同步，全部统计图已更新（合并 ${syncRes.machineCount || 1} 台设备）`);
            } else {
              showToast(`已安全保存 ${j.dialect?.toUpperCase() || "数据库"} 配置（首次自动同步未成功：${syncRes?.error || "请点「测试并建表」排查"}）`);
            }
          } else {
            showToast(j.configured ? `已保存设备名称配置（${j.machineName || ""}）` : "已保存设备名称配置");
          }
        } else {
          showToast(`保存失败：${j?.error || "连接串格式不正确"}`);
        }
      } catch {
        showToast("保存云端数据库配置失败");
      }
    }, { loadingLabel: "保存中" });
  });

  document.getElementById("nb-btn-cdb-test")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      const databaseUrl = String(document.getElementById("nb-cdb-url")?.value || "").trim();
      try {
        const j = await apiFetch("/api/suite-cloud-db/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(databaseUrl ? { databaseUrl } : {})
        }).then((r) => r.json());
        if (j && j.ok) {
          showToast(`连接成功（${j.dialect}${j.serverVersion ? " " + j.serverVersion : ""}），4 张统计表已就绪`);
        } else {
          showToast(`连接测试失败：${j?.error || "无法连接目标数据库"}`);
        }
      } catch {
        showToast("连接测试请求失败");
      }
    }, { loadingLabel: "测试中..." });
  });

  document.getElementById("nb-btn-cdb-sync")?.addEventListener("click", (e) => {
    triggerCloudDbSync(e.currentTarget, { switchToMerged: true, savePendingInput: true });
  });

  document.getElementById("nb-btn-cdb-copy-ddl")?.addEventListener("click", async () => {
    const dialect = document.getElementById("nb-cdb-ddl-dialect")?.value || "mysql";
    try {
      const j = await apiFetch(`/api/suite-cloud-db/ddl?dialect=${encodeURIComponent(dialect)}`, { method: "GET" }).then((r) => r.json());
      if (!j?.ok || !j.sql) {
        showToast("获取建表 SQL 失败");
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(j.sql);
      } else {
        const ta = document.createElement("textarea");
        ta.value = j.sql;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(`已复制 ${dialect.toUpperCase()} 建表 SQL（共 4 张聚合统计表）`);
    } catch {
      showToast("复制建表 SQL 失败");
    }
  });

  document.getElementById("nb-btn-cdb-clear")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1";
      btn.textContent = "确认解绑?";
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === "1") {
          delete btn.dataset.confirm;
          btn.textContent = "解绑";
        }
      }, 3000);
      return;
    }
    delete btn.dataset.confirm;
    btn.textContent = "解绑";
    await withButtonSpinner(btn, async () => {
      try {
        const j = await apiFetch("/api/suite-cloud-db", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clearUrl: true })
        }).then((r) => r.json());
        if (j && j.ok) {
          cloudDbState = j;
          cloudDbScope = "local";
          lsSet("nb.cloud.scope", "local");
          const urlInput = document.getElementById("nb-cdb-url");
          if (urlInput) urlInput.value = "";
          renderCloudDbCard();
          await refreshTelemetry(false);
          showToast("已清除远端数据库连接并切回本机统计");
        }
      } catch {
        showToast("解绑失败");
      }
    });
  });

  // 仅刷新重装数据库写锁触发器（绝不替外部篡改数据补签，无解锁后门）
  document.getElementById("nb-btn-cdb-rearm")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      try {
        const j = await apiFetch("/api/suite-cloud-db/rearm-triggers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        }).then((r) => r.json());
        if (j && j.ok) {
          await loadCloudDbState();
          await refreshTelemetry(false);
          showToast(`已刷新数据库写锁触发器（共 ${j.triggerCount || 0} 个 · 指纹 #${j.fingerprint || ""}）`);
        } else {
          showToast(`刷新写锁触发器失败：${j?.error || "请检查数据库连通性与 TRIGGER 权限"}`);
        }
      } catch {
        showToast("刷新写锁触发器请求失败");
      }
    }, { loadingLabel: "刷新中..." });
  });

  // 复制防篡改锁口令供第二台设备同步使用
  document.getElementById("nb-btn-cdb-copy-secret")?.addEventListener("click", async () => {
    try {
      const j = await apiFetch("/api/suite-cloud-db/lock-secret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export" })
      }).then((r) => r.json());
      if (!j?.ok || !j.secret) {
        showToast(j?.error || "获取锁口令失败");
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(j.secret);
      } else {
        const ta = document.createElement("textarea");
        ta.value = j.secret;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(`已复制防篡改锁口令（指纹 #${j.fingerprint || ""}），粘贴到另一台设备的「多机口令」栏即可互认`);
    } catch {
      showToast("复制锁口令失败");
    }
  });

  // 应用多机共享防篡改锁口令（不重签远端数据，仅配置本机验签/写锁凭证）
  document.getElementById("nb-btn-cdb-apply-secret")?.addEventListener("click", async (e) => {
    const input = document.getElementById("nb-cdb-lock-secret");
    const secret = String(input?.value || "").trim();
    if (!secret || secret.length < 8) {
      showToast("请输入至少 8 位防篡改锁口令");
      return;
    }
    await withButtonSpinner(e.currentTarget, async () => {
      try {
        const j = await apiFetch("/api/suite-cloud-db/lock-secret", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret })
        }).then((r) => r.json());
        if (j && j.ok) {
          if (input) input.value = "";
          await loadCloudDbState();
          await refreshTelemetry(true);
          showToast(`已保存多机防篡改锁口令（指纹 #${j.fingerprint || ""}）并重新验签`);
        } else {
          showToast(`应用口令失败：${j?.error || "口令无效"}`);
        }
      } catch {
        showToast("应用锁口令请求失败");
      }
    }, { loadingLabel: "应用中" });
  });

  // 复制只读权限隔离 SQL
  document.getElementById("nb-btn-cdb-copy-lock-sql")?.addEventListener("click", async () => {
    const dialect = document.getElementById("nb-cdb-ddl-dialect")?.value || cloudDbState?.dialect || "mysql";
    try {
      const j = await apiFetch(`/api/suite-cloud-db/lock-sql?dialect=${encodeURIComponent(dialect)}`, { method: "GET" }).then((r) => r.json());
      if (!j?.ok || !j.sql) {
        showToast("获取只读隔离 SQL 失败");
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(j.sql);
      } else {
        const ta = document.createElement("textarea");
        ta.value = j.sql;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(`已复制 ${dialect.toUpperCase()} 只读账号与最小权限隔离 SQL`);
    } catch {
      showToast("复制只读隔离 SQL 失败");
    }
  });

  // 中枢内「移除远程设备」（唯一合法删除入口，二次确认防误点）
  document.getElementById("nb-cdb-machines-list")?.addEventListener("click", async (e) => {
    const btn = e.target?.closest?.(".nb-btn-cdb-remove-machine");
    if (!btn) return;
    const machineId = String(btn.dataset.machineId || "").trim();
    const machineName = String(btn.dataset.machineName || machineId);
    const isLocal = btn.dataset.isLocal === "1";
    if (!machineId) return;
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1";
      btn.textContent = "确认移除?";
      btn.classList.add("nb-btn-danger-ghost");
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === "1") {
          delete btn.dataset.confirm;
          btn.textContent = "移除远程";
          btn.classList.remove("nb-btn-danger-ghost");
        }
      }, 3500);
      return;
    }
    delete btn.dataset.confirm;
    await withButtonSpinner(btn, async () => {
      try {
        const j = await apiFetch("/api/suite-cloud-db/remove-machine", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineId })
        }).then((r) => r.json());
        if (j && j.ok) {
          if (cloudDbScope === `machine:${machineId}`) {
            cloudDbScope = "merged";
            lsSet("nb.cloud.scope", "merged");
          }
          await loadCloudDbState();
          await refreshTelemetry(false);
          showToast(
            isLocal
              ? `已移除本机「${machineName}」在云端的旧记录（关闭自动同步前，下次同步会重新上传本机实时数据）`
              : `已从云端 4 张表永久移除远端设备「${machineName}」并更新统计图表`
          );
        } else {
          showToast(`移除远程设备失败：${j?.error || "请检查数据库连接与锁口令"}`);
        }
      } catch {
        showToast("移除远程设备请求失败");
      }
    }, { loadingLabel: "移除中..." });
  });

  document.getElementById("nb-projects-scope-seg")?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      projectsScope = btn.dataset.scope || "follow";
      lsSet("nb.analytics.projectScope", projectsScope);
      document.querySelectorAll("#nb-projects-scope-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      renderAllAnalytics();
    });
  });

  document.getElementById("nb-accounts-scope-seg")?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      accountsScope = btn.dataset.scope || "follow";
      lsSet("nb.analytics.accountScope", accountsScope);
      document.querySelectorAll("#nb-accounts-scope-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      renderAllAnalytics();
    });
  });

  document.getElementById("nb-accounts-view-seg")?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = normalizeAccountViewMode(btn.dataset.mode);
      persistAccountPrefs({ accountViewMode: mode });
    });
  });

  document.getElementById("nb-heatmap-range-seg")?.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const days = normalizeHeatmapDays(btn.dataset.days);
      persistAccountPrefs({ heatmapDays: days });
    });
  });

  document.getElementById("nb-acct-hide-untracked")?.addEventListener("change", (e) => {
    persistAccountPrefs({ hideUntracked: Boolean(e.currentTarget.checked) });
  });

  document.getElementById("nb-acct-assign-untracked")?.addEventListener("change", (e) => {
    persistAccountPrefs({ assignUntrackedTo: String(e.currentTarget.value || "") });
  });

  // 6. 视觉与流光舱配置读写
  let currentConfig = null;
  async function loadStudioConfig() {
    try {
      const [cfgRes, fontRes] = await Promise.all([
        apiFetch("/api/config", { method: "GET" }).then((r) => r.json()),
        apiFetch("/api/system-fonts", { method: "GET" }).then((r) => r.json()).catch(() => ({ fonts: [] }))
      ]);
      const fonts = Array.isArray(fontRes?.fonts) ? fontRes.fonts : [];
      const populateSelect = (id, defaultLabel, currentVal) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        sel.innerHTML = `<option value="default">${defaultLabel}</option>` + fonts.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
        sel.value = fonts.includes(currentVal) ? currentVal : "default";
      };

      if (cfgRes && cfgRes.config) {
        currentConfig = cfgRes.config;
        const c = currentConfig;
        syncThemeEnabledUi(c.enabled !== false);

        const darkPreset = normalizeDarkPreset(c.presets?.dark);
        const lightPreset = normalizeLightPreset(c.presets?.light);
        activeDarkPreset = darkPreset;
        activeLightPreset = lightPreset;
        lsSet("nb.panel.darkPreset", darkPreset);
        lsSet("nb.panel.lightPreset", lightPreset);
        document.querySelectorAll("#nb-preset-dark-grid .nb-preset-card").forEach((card) => {
          card.classList.toggle("active", card.dataset.preset === darkPreset);
        });
        document.querySelectorAll("#nb-preset-light-grid .nb-preset-card").forEach((card) => {
          card.classList.toggle("active", card.dataset.preset === lightPreset);
        });

        // 流光边框、三级 UI 特效开关与全局外观 themeVars 回显
        const tv = c.themeVars || {};
        const savedAppearance = tv["--ag-suite-appearance"];
        if (savedAppearance === "auto" || savedAppearance === "dark" || savedAppearance === "light") {
          lsSet("nb.panel.theme", savedAppearance);
          applyPanelTheme(savedAppearance);
        } else {
          applyPanelTheme(panelThemePref);
        }

        const sidebarFxOn = tv["--nb-fx-sidebar"] === "on";
        const composerFxOn = tv["--nb-fx-composer"]
          ? tv["--nb-fx-composer"] !== "off"
          : tv["--nb-glow-play-state"] !== "paused";
        const popoversFxOn = tv["--nb-fx-popovers"] !== "off";
        const chatFxOn = tv["--nb-fx-chat"] !== "off";
        const replyCardsFxOn = tv["--nb-fx-reply-cards"] === "on";
        const brandFxOn = tv["--nb-fx-brand"] !== "off";
        const minimalIdeOn = tv["--nb-fx-minimal-ide"] === "on";
        const hideLocalSuffixOn = tv["--nb-sb-hide-local"] === "on";
        customSbSelectedColor = normalizeHexColor(tv["--nb-sb-selected-custom"]);
        customSbRunningColor = normalizeHexColor(tv["--nb-sb-running-custom"]);
        renderSidebarColorStudio();

        document.documentElement.dataset.nbFxBrand = brandFxOn ? "on" : "off";

        const sbFxEl = document.getElementById("nb-fx-sidebar-enabled");
        const compFxEl = document.getElementById("nb-fx-composer-enabled");
        const popFxEl = document.getElementById("nb-fx-popovers-enabled");
        const chatFxEl = document.getElementById("nb-fx-chat-enabled");
        const replyCardsFxEl = document.getElementById("nb-fx-reply-cards-enabled");
        const brandFxEl = document.getElementById("nb-fx-brand-enabled");
        const minimalIdeEl = document.getElementById("nb-fx-minimal-ide-enabled");
        const hideLocalSuffixEl = document.getElementById("nb-sb-hide-local-enabled");
        const compParamsEl = document.getElementById("nb-composer-fx-params");
        if (sbFxEl) sbFxEl.checked = sidebarFxOn;
        if (compFxEl) compFxEl.checked = composerFxOn;
        if (popFxEl) popFxEl.checked = popoversFxOn;
        if (chatFxEl) chatFxEl.checked = chatFxOn;
        if (replyCardsFxEl) replyCardsFxEl.checked = replyCardsFxOn;
        if (brandFxEl) brandFxEl.checked = brandFxOn;
        if (minimalIdeEl) minimalIdeEl.checked = minimalIdeOn;
        if (hideLocalSuffixEl) hideLocalSuffixEl.checked = hideLocalSuffixOn;
        if (compParamsEl) compParamsEl.classList.toggle("is-dimmed", !composerFxOn || minimalIdeOn);

        const speedNum = parseFloat(String(tv["--nb-glow-speed"] || "4.8s").replace(/s$/i, "")) || 4.8;
        const speedInput = document.getElementById("nb-glow-speed");
        const speedVal = document.getElementById("nb-glow-speed-val");
        if (speedInput) speedInput.value = String(speedNum);
        if (speedVal) speedVal.textContent = `${speedNum.toFixed(1)}s`;

        const glowWidth = String(tv["--nb-glow-width"] || "1.5px");
        document.querySelectorAll("#nb-glow-width-seg button").forEach((b) => {
          b.classList.toggle("active", b.dataset.width === glowWidth);
        });

        const perfMode = tv["--nb-fx-perf-mode"] === "flow" || tv["--nb-fx-perf-mode"] === "static"
          ? tv["--nb-fx-perf-mode"]
          : "smart";
        document.querySelectorAll("#nb-fx-perf-mode-seg button").forEach((b) => {
          b.classList.toggle("active", b.dataset.mode === perfMode);
        });

        // 字体与自定义字体名
        populateSelect("nb-font-primary", "系统默认 (System Default)", c.typography?.primarySans || "default");
        populateSelect("nb-font-fallback", "系统默认中文 (PingFang SC)", c.typography?.fallbackSans || "default");
        populateSelect("nb-font-mono", "系统默认等宽 (SF Mono / Menlo)", c.typography?.mono || "default");
        const customPrimEl = document.getElementById("nb-font-primary-custom");
        const customFallEl = document.getElementById("nb-font-fallback-custom");
        const customMonoEl = document.getElementById("nb-font-mono-custom");
        if (customPrimEl) customPrimEl.value = c.typography?.customPrimarySans || "";
        if (customFallEl) customFallEl.value = c.typography?.customFallbackSans || "";
        if (customMonoEl) customMonoEl.value = c.typography?.customMono || "";

        const sz = String(c.typography?.fontSize || 15);
        document.querySelectorAll("#nb-font-size-seg button").forEach((b) => {
          b.classList.toggle("active", b.dataset.size === sz);
        });

        // 遥测与间隔
        const telEl = document.getElementById("nb-cfg-telemetry");
        if (telEl) telEl.checked = c.telemetry?.enabled !== false;
        const tvTps = tv["--ag-tps-monitor"];
        if (tvTps === "off" || tvTps === "on") {
          tpsMonitorState.enabled = tvTps !== "off";
          lsSet("nb.tps.monitor.enabled", tpsMonitorState.enabled ? "1" : "0");
          renderTpsMonitorSection();
        }
        const telIv = String(c.telemetry?.interval || 2000);
        document.querySelectorAll("#nb-telemetry-interval-seg button").forEach((b) => {
          b.classList.toggle("active", b.dataset.interval === telIv);
        });

        // 输入框排版与引擎模块开关
        const colEl = document.getElementById("nb-composer-collinear");
        const waxEl = document.getElementById("nb-composer-waxseal");
        const arrEl = document.getElementById("nb-composer-hidearrows");
        if (colEl) colEl.checked = Boolean(c.composer?.collinear);
        if (waxEl) waxEl.checked = Boolean(c.composer?.waxSeal);
        if (arrEl) arrEl.checked = Boolean(c.composer?.hideArrows);

        const dlEl = document.getElementById("nb-mod-deadlock");
        const cssEl = document.getElementById("nb-mod-customcss");
        const jsEl = document.getElementById("nb-mod-customjs");
        const actEl = document.getElementById("nb-mod-activity");
        if (dlEl) dlEl.checked = c.modules?.deadlockHealer !== false;
        if (cssEl) cssEl.checked = c.modules?.customCss !== false;
        if (jsEl) jsEl.checked = c.modules?.customJs !== false;
        if (actEl) actEl.checked = c.modules?.activitySummary !== false;
      }
    } catch {}
  }

  async function patchConfig(patch, toastMsg) {
    try {
      const r = await apiFetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      if (r.ok) {
        const j = await r.json();
        currentConfig = j.config || currentConfig;
        if (currentConfig && typeof currentConfig.enabled === "boolean") {
          syncThemeEnabledUi(currentConfig.enabled);
        }
        showToast(toastMsg || "✦ 引力视觉配置已实时热生效");
        return true;
      }
    } catch {
      showToast("保存配置失败");
    }
    return false;
  }

  async function toggleThemeEnabled(nextEnabled) {
    const ok = await patchConfig(
      { enabled: Boolean(nextEnabled) },
      nextEnabled
        ? "▶ 已恢复引力视觉引擎（原有配置全部保留）"
        : "⏸ 已暂停引力主题修改并还原原生外观（配置已保留，随时可恢复）"
    );
    if (ok) refreshStatus();
  }

  document.getElementById("nb-cfg-enabled")?.addEventListener("change", (e) => {
    toggleThemeEnabled(e.currentTarget.checked);
  });
  document.getElementById("nb-btn-top-theme-toggle")?.addEventListener("click", () => {
    const isEnabled = currentConfig ? currentConfig.enabled !== false : true;
    toggleThemeEnabled(!isEnabled);
  });
  document.getElementById("nb-btn-resume-theme")?.addEventListener("click", () => toggleThemeEnabled(true));
  document.getElementById("nb-btn-studio-theme-toggle")?.addEventListener("click", () => {
    const isEnabled = currentConfig ? currentConfig.enabled !== false : true;
    toggleThemeEnabled(!isEnabled);
  });
  document.getElementById("nb-btn-sys-theme-toggle")?.addEventListener("click", () => {
    const isEnabled = currentConfig ? currentConfig.enabled !== false : true;
    toggleThemeEnabled(!isEnabled);
  });
  document.getElementById("nb-btn-sys-reload-win")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const r = await apiFetch("/api/reload-window", { method: "POST" });
      showToast(r.ok ? "↻ 已触发宿主窗口刷新" : "刷新窗口失败");
    } catch {
      showToast("刷新窗口请求失败");
    } finally {
      btn.disabled = false;
    }
  });

  // 彻底清除扩展二次确认弹窗逻辑
  const uninstallModal = document.getElementById("nb-uninstall-modal");
  const uninstallListEl = document.getElementById("nb-uninstall-list");
  const uninstallSummaryEl = document.getElementById("nb-uninstall-summary");
  const uninstallPreserveEl = document.getElementById("nb-uninstall-preserve");
  const uninstallAckEl = document.getElementById("nb-uninstall-ack");
  const uninstallRelaunchEl = document.getElementById("nb-uninstall-relaunch");
  const uninstallConfirmBtn = document.getElementById("nb-btn-confirm-uninstall");

  function closeUninstallModal() {
    if (uninstallModal) uninstallModal.style.display = "none";
  }

  async function openUninstallModal() {
    if (!uninstallModal) return;
    if (uninstallAckEl) uninstallAckEl.checked = false;
    if (uninstallConfirmBtn) {
      uninstallConfirmBtn.disabled = true;
      uninstallConfirmBtn.textContent = "确认彻底清除并还原原生";
    }
    if (uninstallSummaryEl) uninstallSummaryEl.textContent = "正在扫描待清理的引力套件目录与启动参数...";
    if (uninstallListEl) uninstallListEl.innerHTML = `<div class="nb-muted">扫描中...</div>`;
    uninstallModal.style.display = "flex";

    try {
      const r = await apiFetch("/api/suite-uninstall/preview", { method: "GET" });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        if (uninstallSummaryEl) uninstallSummaryEl.textContent = `预览扫描失败：${j.error || "未知错误"}`;
        if (uninstallListEl) uninstallListEl.innerHTML = "";
        return;
      }
      const items = Array.isArray(j.items) ? j.items : [];
      if (uninstallSummaryEl) {
        uninstallSummaryEl.textContent = items.length > 0
          ? `共检测到 ${items.length} 项引力套件产物（删除 ${j.summary?.removeCount ?? 0} 项 / 还原 ${j.summary?.restoreCount ?? 0} 项 / 清理快捷方式 ${j.summary?.shortcutCount ?? 0} 项）：`
          : "未检测到残留文件或已清除干净。";
      }
      if (uninstallListEl) {
        uninstallListEl.innerHTML = items.length > 0
          ? items.map((it) => {
              const isRestore = it.action === "restore" || it.action === "strip-cdp-arg";
              const tagText = it.action === "restore" ? "还原备份" : it.action === "strip-cdp-arg" ? "移除参数" : "删除";
              return `
                <div class="nb-uninstall-item">
                  <div>
                    <div><b>${esc(it.label)}</b></div>
                    <div class="nb-uninstall-path">${esc(it.path)}</div>
                  </div>
                  <span class="nb-uninstall-tag ${isRestore ? "restore" : ""}">${tagText}</span>
                </div>
              `;
            }).join("")
          : `<div class="nb-muted">当前无待清理条目。</div>`;
      }
      if (uninstallPreserveEl && Array.isArray(j.preservedNotes) && j.preservedNotes.length > 0) {
        uninstallPreserveEl.innerHTML = j.preservedNotes.map((n) => `<div>✅ ${esc(n)}</div>`).join("");
      }
    } catch {
      if (uninstallSummaryEl) uninstallSummaryEl.textContent = "无法连接服务端预览接口，请重试";
      if (uninstallListEl) uninstallListEl.innerHTML = "";
    }
  }

  document.getElementById("nb-btn-open-uninstall")?.addEventListener("click", openUninstallModal);
  document.getElementById("nb-btn-close-uninstall")?.addEventListener("click", closeUninstallModal);
  document.getElementById("nb-btn-cancel-uninstall")?.addEventListener("click", closeUninstallModal);
  uninstallModal?.addEventListener("click", (e) => {
    if (e.target === uninstallModal) closeUninstallModal();
  });
  uninstallAckEl?.addEventListener("change", () => {
    if (uninstallConfirmBtn) uninstallConfirmBtn.disabled = !uninstallAckEl.checked;
  });
  uninstallConfirmBtn?.addEventListener("click", async () => {
    if (!uninstallAckEl?.checked) return;
    uninstallConfirmBtn.disabled = true;
    uninstallConfirmBtn.textContent = "正在彻底清除...";
    try {
      const relaunchNative = uninstallRelaunchEl ? Boolean(uninstallRelaunchEl.checked) : true;
      const r = await apiFetch("/api/suite-uninstall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, relaunchNative })
      });
      const j = await r.json();
      if (j.ok) {
        closeUninstallModal();
        syncThemeEnabledUi(false);
        const openBtn = document.getElementById("nb-btn-open-uninstall");
        if (openBtn) {
          openBtn.disabled = true;
          openBtn.textContent = "✓ 扩展已彻底清除";
        }
        const pill = document.getElementById("nb-cdp-pill");
        if (pill) {
          pill.textContent = "✓ 已还原原生";
          pill.classList.remove("warn");
          pill.classList.add("paused");
        }
        showToast(j.message || "已彻底清除引力套件并还原原生 Antigravity");
      } else {
        showToast(`清除失败：${j.error || "未知错误"}`);
        uninstallConfirmBtn.disabled = false;
        uninstallConfirmBtn.textContent = "确认彻底清除并还原原生";
      }
    } catch {
      showToast("执行清除请求失败");
      uninstallConfirmBtn.disabled = false;
      uninstallConfirmBtn.textContent = "确认彻底清除并还原原生";
    }
  });

  document.querySelectorAll("#nb-panel-theme-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pref = btn.dataset.panelTheme || "auto";
      lsSet("nb.panel.theme", pref);
      applyPanelTheme(pref);
      const toastMsg =
        pref === "auto"
          ? "已同步切换 Antigravity 与引力中枢为跟随系统外观"
          : pref === "light"
          ? "已同步切换 Antigravity 与引力中枢为极光浅色"
          : "已同步切换 Antigravity 与引力中枢为深空暗夜";
      patchConfig(
        {
          themeVars: {
            ...(currentConfig?.themeVars || {}),
            "--ag-suite-appearance": pref,
            "--ag-suite-appearance-seq": String(Date.now())
          }
        },
        toastMsg
      );
    });
  });

  document.querySelectorAll("#nb-preset-dark-grid .nb-preset-card").forEach((card) => {
    card.addEventListener("click", () => {
      const preset = normalizeDarkPreset(card.dataset.preset);
      activeDarkPreset = preset;
      lsSet("nb.panel.darkPreset", preset);
      applyPanelTheme(panelThemePref);
      renderSidebarColorStudio();
      document.querySelectorAll("#nb-preset-dark-grid .nb-preset-card").forEach((c) => c.classList.toggle("active", c === card));
      patchConfig(
        { presets: { ...(currentConfig?.presets || {}), dark: preset } },
        `暗夜模式预设已切换：${card.querySelector(".nb-preset-name")?.textContent || preset}`
      );
    });
  });

  document.querySelectorAll("#nb-preset-light-grid .nb-preset-card").forEach((card) => {
    card.addEventListener("click", () => {
      const preset = normalizeLightPreset(card.dataset.preset);
      activeLightPreset = preset;
      lsSet("nb.panel.lightPreset", preset);
      applyPanelTheme(panelThemePref);
      renderSidebarColorStudio();
      document.querySelectorAll("#nb-preset-light-grid .nb-preset-card").forEach((c) => c.classList.toggle("active", c === card));
      patchConfig(
        { presets: { ...(currentConfig?.presets || {}), light: preset } },
        `日间模式预设已切换：${card.querySelector(".nb-preset-name")?.textContent || preset}`
      );
    });
  });

  // 侧栏会话选中色与运行中对话色内置 HSV 调色板（零重启写入 themeVars，清空即自动回落至 48 套预设专属色）
  const sbColorPatchTimers = { selected: null, running: null };
  function applyCustomSbColor(kind, rawHex, immediate = false, preserveHsv = false) {
    const normalized = rawHex === "" ? "" : normalizeHexColor(rawHex);
    if (rawHex !== "" && !normalized) return false;
    const varName = kind === "selected" ? "--nb-sb-selected-custom" : "--nb-sb-running-custom";
    const label = kind === "selected" ? "侧栏选中色" : "运行中对话色";
    if (kind === "selected") customSbSelectedColor = normalized;
    else customSbRunningColor = normalized;
    renderSidebarColorStudio(preserveHsv ? kind : "");
    clearTimeout(sbColorPatchTimers[kind]);
    const commit = () => {
      patchConfig(
        { themeVars: { [varName]: normalized } },
        normalized ? `${label}已自定义为 ${normalized.toUpperCase()}` : `${label}已恢复跟随当前主题预设`
      );
    };
    if (immediate) commit();
    else sbColorPatchTimers[kind] = setTimeout(commit, 140);
    return true;
  }

  function selectSbColorTarget(target) {
    const next = target === "running" ? "running" : "selected";
    if (activeSbColorTarget === next) return;
    activeSbColorTarget = next;
    renderSidebarColorStudio();
  }

  document.querySelectorAll(".nb-sb-target-tab[data-sb-target]").forEach((btn) => {
    btn.addEventListener("click", () => selectSbColorTarget(btn.dataset.sbTarget));
  });
  document.querySelectorAll("#nb-sb-color-preview [data-sb-pv-target]").forEach((btn) => {
    btn.addEventListener("click", () => selectSbColorTarget(btn.dataset.sbPvTarget));
  });

  // 2D 饱和度/明度调色板拖拽与键盘微调
  const svPadEl = document.getElementById("nb-sb-sv-pad");
  if (svPadEl) {
    const pickSvFromPoint = (clientX, clientY, immediate = false) => {
      const rect = svPadEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
      const cur = sbColorHsvState[activeSbColorTarget];
      cur.s = s;
      cur.v = v;
      applyCustomSbColor(activeSbColorTarget, hsvToHex(cur.h, s, v), immediate, true);
    };
    let svDragging = false;
    svPadEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      svDragging = true;
      try { svPadEl.setPointerCapture(e.pointerId); } catch {}
      pickSvFromPoint(e.clientX, e.clientY, false);
    });
    svPadEl.addEventListener("pointermove", (e) => {
      if (!svDragging) return;
      pickSvFromPoint(e.clientX, e.clientY, false);
    });
    const endSvDrag = (e) => {
      if (!svDragging) return;
      svDragging = false;
      try { svPadEl.releasePointerCapture(e.pointerId); } catch {}
      pickSvFromPoint(e.clientX, e.clientY, true);
    };
    svPadEl.addEventListener("pointerup", endSvDrag);
    svPadEl.addEventListener("pointercancel", () => { svDragging = false; });
    svPadEl.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.08 : 0.025;
      const cur = sbColorHsvState[activeSbColorTarget];
      if (e.key === "ArrowLeft") cur.s = Math.max(0, cur.s - step);
      else if (e.key === "ArrowRight") cur.s = Math.min(1, cur.s + step);
      else if (e.key === "ArrowUp") cur.v = Math.min(1, cur.v + step);
      else if (e.key === "ArrowDown") cur.v = Math.max(0, cur.v - step);
      else return;
      e.preventDefault();
      applyCustomSbColor(activeSbColorTarget, hsvToHex(cur.h, cur.s, cur.v), true, true);
    });
  }

  // 360° 彩虹色相滑条拖拽与键盘微调
  const hueBarEl = document.getElementById("nb-sb-hue-bar");
  if (hueBarEl) {
    const pickHueFromPoint = (clientX, immediate = false) => {
      const rect = hueBarEl.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const h = Math.min(359, Math.round(ratio * 360));
      const cur = sbColorHsvState[activeSbColorTarget];
      cur.h = h;
      applyCustomSbColor(activeSbColorTarget, hsvToHex(h, cur.s, cur.v), immediate, true);
    };
    let hueDragging = false;
    hueBarEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      hueDragging = true;
      try { hueBarEl.setPointerCapture(e.pointerId); } catch {}
      pickHueFromPoint(e.clientX, false);
    });
    hueBarEl.addEventListener("pointermove", (e) => {
      if (!hueDragging) return;
      pickHueFromPoint(e.clientX, false);
    });
    const endHueDrag = (e) => {
      if (!hueDragging) return;
      hueDragging = false;
      try { hueBarEl.releasePointerCapture(e.pointerId); } catch {}
      pickHueFromPoint(e.clientX, true);
    };
    hueBarEl.addEventListener("pointerup", endHueDrag);
    hueBarEl.addEventListener("pointercancel", () => { hueDragging = false; });
    hueBarEl.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 15 : 4;
      const cur = sbColorHsvState[activeSbColorTarget];
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") cur.h = (cur.h - step + 360) % 360;
      else if (e.key === "ArrowRight" || e.key === "ArrowUp") cur.h = (cur.h + step) % 360;
      else return;
      e.preventDefault();
      applyCustomSbColor(activeSbColorTarget, hsvToHex(cur.h, cur.s, cur.v), true, true);
    });
  }

  // 系统取色器兜底、HEX 输入、快捷色点与恢复预设
  const nativePickerEl = document.getElementById("nb-sb-native-picker");
  nativePickerEl?.addEventListener("input", (e) => {
    applyCustomSbColor(activeSbColorTarget, e.currentTarget.value, false);
  });
  nativePickerEl?.addEventListener("change", (e) => {
    applyCustomSbColor(activeSbColorTarget, e.currentTarget.value, true);
  });

  const activeHexInputEl = document.getElementById("nb-sb-active-hex");
  activeHexInputEl?.addEventListener("input", (e) => {
    const val = e.currentTarget.value.trim();
    const candidate = val.startsWith("#") ? val : `#${val}`;
    if (/^#[0-9a-fA-F]{6}$/.test(candidate)) {
      applyCustomSbColor(activeSbColorTarget, candidate, false);
    }
  });
  const commitActiveHexInput = () => {
    if (!activeHexInputEl) return;
    const val = activeHexInputEl.value.trim();
    if (!val) {
      applyCustomSbColor(activeSbColorTarget, "", true);
      return;
    }
    const candidate = val.startsWith("#") ? val : `#${val}`;
    if (!applyCustomSbColor(activeSbColorTarget, candidate, true)) {
      renderSidebarColorStudio();
      showToast("请输入合法的十六进制色值（如 #60A5FA）");
    }
  };
  activeHexInputEl?.addEventListener("blur", commitActiveHexInput);
  activeHexInputEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitActiveHexInput();
      activeHexInputEl.blur();
    }
  });

  document.getElementById("nb-sb-active-reset")?.addEventListener("click", () => {
    applyCustomSbColor(activeSbColorTarget, "", true);
  });
  document.querySelectorAll("#nb-sb-swatches .nb-sb-swatch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyCustomSbColor(activeSbColorTarget, btn.dataset.color || "", true);
    });
  });

  document.getElementById("nb-sb-color-reset-all")?.addEventListener("click", () => {
    clearTimeout(sbColorPatchTimers.selected);
    clearTimeout(sbColorPatchTimers.running);
    customSbSelectedColor = "";
    customSbRunningColor = "";
    renderSidebarColorStudio();
    patchConfig(
      { themeVars: { "--nb-sb-selected-custom": "", "--nb-sb-running-custom": "" } },
      "侧栏选中色与运行中对话色已恢复跟随当前主题预设"
    );
  });

  // 三级 UI 特效开关实时控制（左侧栏 / 输出对话框 / 其他品牌特效）
  document.getElementById("nb-fx-sidebar-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    patchConfig(
      { themeVars: { "--nb-fx-sidebar": on ? "on" : "off" } },
      on ? "已开启左侧导航栏品牌特效" : "已关闭左侧栏多余特效（保留统一深蓝灰与选中高亮）"
    );
  });

  document.getElementById("nb-fx-composer-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    document.getElementById("nb-composer-fx-params")?.classList.toggle("is-dimmed", !on);
    patchConfig(
      {
        themeVars: on
          ? { "--nb-fx-composer": "on", "--nb-glow-play-state": "", "--nb-glow-ring-dark": "", "--nb-glow-ring-light": "" }
          : {
              "--nb-fx-composer": "off",
              "--nb-glow-play-state": "paused",
              "--nb-glow-ring-dark": "linear-gradient(rgba(148,176,224,0.16), rgba(148,176,224,0.16))",
              "--nb-glow-ring-light": "linear-gradient(rgba(26,115,232,0.18), rgba(26,115,232,0.18))"
            }
      },
      on ? "已开启输出对话框五色动态流光特效" : "已关闭输出对话框动态流光（切换为素净边框）"
    );
  });

  document.getElementById("nb-fx-popovers-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    patchConfig(
      { themeVars: { "--nb-fx-popovers": on ? "on" : "off" } },
      on ? "已开启浮窗与菜单主题流光特效" : "已关闭浮窗动态流光（保留统一玻璃底色与 1px 静态边框）"
    );
  });

  document.getElementById("nb-fx-chat-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    patchConfig(
      { themeVars: { "--nb-fx-chat": on ? "on" : "off" } },
      on ? "已开启中央对话流主题沉浸布局" : "已关闭对话流沉浸布局（还原原生消息流样式）"
    );
  });

  document.getElementById("nb-fx-reply-cards-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    patchConfig(
      { themeVars: { "--nb-fx-reply-cards": on ? "on" : "off" } },
      on ? "已开启 AI 回复分块卡片（按标题自动切分独立小节）" : "已关闭 AI 回复分块卡片（还原原生流式回复排版）"
    );
  });

  document.getElementById("nb-fx-brand-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    document.documentElement.dataset.nbFxBrand = on ? "on" : "off";
    patchConfig(
      { themeVars: { "--nb-fx-brand": on ? "on" : "off" } },
      on ? "已开启引力中枢与品牌区域光影特效" : "已关闭其他品牌区域装饰光影特效"
    );
  });

  document.getElementById("nb-fx-minimal-ide-enabled")?.addEventListener("change", async (e) => {
    const cb = e.currentTarget;
    const on = Boolean(cb.checked);
    const compOn = Boolean(document.getElementById("nb-fx-composer-enabled")?.checked);
    document.getElementById("nb-composer-fx-params")?.classList.toggle("is-dimmed", !compOn || on);
    const ok = await patchConfig(
      { themeVars: { "--nb-fx-minimal-ide": on ? "on" : "off" } },
      on ? "已开启极简 IDE 去 AI 味聚焦模式（单强调色静态冷边）" : "已恢复默认引力流光特效风格"
    );
    if (!ok) {
      cb.checked = !on;
      document.getElementById("nb-composer-fx-params")?.classList.toggle("is-dimmed", !compOn || !on);
    }
  });

  document.getElementById("nb-sb-hide-local-enabled")?.addEventListener("change", async (e) => {
    const cb = e.currentTarget;
    const on = Boolean(cb.checked);
    const ok = await patchConfig(
      { themeVars: { "--nb-sb-hide-local": on ? "on" : "off" } },
      on ? "已隐藏左侧栏项目名后的「· 这台电脑」后缀" : "已恢复显示「· 这台电脑」后缀（弱化样式）"
    );
    if (!ok) {
      cb.checked = !on;
    }
  });

  let glowSpeedTimer = null;
  document.getElementById("nb-glow-speed")?.addEventListener("input", (e) => {
    const v = parseFloat(e.currentTarget.value) || 4.8;
    const speedVal = document.getElementById("nb-glow-speed-val");
    if (speedVal) speedVal.textContent = `${v.toFixed(1)}s`;
    clearTimeout(glowSpeedTimer);
    glowSpeedTimer = setTimeout(() => {
      patchConfig({ themeVars: { "--nb-glow-speed": `${v.toFixed(1)}s` } }, `流光周期已调整为 ${v.toFixed(1)}s`);
    }, 180);
  });

  document.querySelectorAll("#nb-glow-width-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const w = btn.dataset.width || "1.5px";
      document.querySelectorAll("#nb-glow-width-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      patchConfig({ themeVars: { "--nb-glow-width": w } }, `流光边框粗细已设为 ${w}`);
    });
  });

  document.querySelectorAll("#nb-fx-perf-mode-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode || "smart";
      document.querySelectorAll("#nb-fx-perf-mode-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      const msg =
        mode === "flow"
          ? "流光策略已切至「低耗常动」（前台 10 FPS 持续流动）"
          : mode === "static"
          ? "流光策略已切至「静态全彩」（完整五色渐变，零动画占用）"
          : "流光策略已切至「智能动态」（交互/回复时流动，静置 8s 自动定格）";
      patchConfig({ themeVars: { "--nb-fx-perf-mode": mode } }, msg);
    });
  });

  function collectTypographyPatch(overrides = {}) {
    return {
      typography: {
        primarySans: document.getElementById("nb-font-primary")?.value || "default",
        customPrimarySans: (document.getElementById("nb-font-primary-custom")?.value || "").trim(),
        fallbackSans: document.getElementById("nb-font-fallback")?.value || "default",
        customFallbackSans: (document.getElementById("nb-font-fallback-custom")?.value || "").trim(),
        mono: document.getElementById("nb-font-mono")?.value || "default",
        customMono: (document.getElementById("nb-font-mono-custom")?.value || "").trim(),
        fontSize: currentConfig?.typography?.fontSize || 15,
        ...overrides
      }
    };
  }

  ["nb-font-primary", "nb-font-fallback", "nb-font-mono", "nb-font-primary-custom", "nb-font-fallback-custom", "nb-font-mono-custom"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      patchConfig(collectTypographyPatch(), "已实时更新字体排版");
    });
  });

  document.querySelectorAll("#nb-font-size-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sz = parseInt(btn.dataset.size || "15", 10);
      document.querySelectorAll("#nb-font-size-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      patchConfig(collectTypographyPatch({ fontSize: sz }), `对话字号已调整为 ${sz}px`);
    });
  });

  document.getElementById("nb-cfg-telemetry")?.addEventListener("change", (e) => {
    patchConfig(
      { telemetry: { ...(currentConfig?.telemetry || {}), enabled: e.currentTarget.checked } },
      e.currentTarget.checked ? "已开启底部一体式流光遥测舱" : "已隐藏底部遥测舱"
    );
  });

  document.querySelectorAll("#nb-telemetry-interval-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const iv = parseInt(btn.dataset.interval || "2000", 10) || 2000;
      document.querySelectorAll("#nb-telemetry-interval-seg button").forEach((b) => b.classList.toggle("active", b === btn));
      patchConfig({ telemetry: { ...(currentConfig?.telemetry || {}), interval: iv } }, `遥测同步间隔已设为 ${(iv / 1000).toFixed(0)}s`);
    });
  });

  const composerMap = [
    ["nb-composer-collinear", "collinear", "底栏单行紧凑同排"],
    ["nb-composer-waxseal", "waxSeal", "输入框微浮雕质感"],
    ["nb-composer-hidearrows", "hideArrows", "隐藏跳转箭头"]
  ];
  composerMap.forEach(([id, key, label]) => {
    document.getElementById(id)?.addEventListener("change", (e) => {
      patchConfig(
        { composer: { ...(currentConfig?.composer || {}), [key]: e.currentTarget.checked } },
        `${e.currentTarget.checked ? "已开启" : "已关闭"}${label}`
      );
    });
  });

  const moduleMap = [
    ["nb-mod-deadlock", "deadlockHealer", "界面死锁自愈"],
    ["nb-mod-customcss", "customCss", "流光主题样式注入"],
    ["nb-mod-customjs", "customJs", "顶栏与斜杠增强脚本"],
    ["nb-mod-activity", "activitySummary", "会话活动摘要"]
  ];
  moduleMap.forEach(([id, key, label]) => {
    document.getElementById(id)?.addEventListener("change", (e) => {
      patchConfig(
        { modules: { ...(currentConfig?.modules || {}), [key]: e.currentTarget.checked } },
        `${e.currentTarget.checked ? "已启用" : "已停用"}${label}`
      );
    });
  });

  // 7. 工程护栏、自动压缩、CLI 状态与在线更新
  async function syncSystemCenter() {
    try {
      const [grRes, acRes, cliRes, updRes] = await Promise.all([
        apiFetch("/api/suite-guardrails", { method: "GET" }).then((r) => r.json()).catch(() => null),
        apiFetch("/api/suite-auto-compact", { method: "GET" }).then((r) => r.json()).catch(() => null),
        apiFetch("/api/launch-cli", { method: "GET" }).then((r) => r.json()).catch(() => null),
        apiFetch("/api/suite-update", { method: "GET" }).then((r) => r.json()).catch(() => null)
      ]);

      if (grRes && grRes.ok) {
        const badge = document.getElementById("nb-guardrail-badge");
        const desc = document.getElementById("nb-guardrail-desc");
        document.querySelectorAll("#nb-guardrail-seg button").forEach((b) => {
          b.classList.toggle("active", b.dataset.tier === grRes.tier);
        });
        if (badge) {
          badge.textContent =
            grRes.tier === "strict"
              ? "严格 6 项护栏"
              : grRes.tier === "standard"
              ? "标准 4 项护栏"
              : grRes.tier === "lite"
              ? "极简省流护栏"
              : "已关闭";
        }
        if (desc) {
          const tierName =
            grRes.tier === "strict"
              ? "严格 6 项节俭护栏"
              : grRes.tier === "standard"
              ? "标准 4 项节俭护栏"
              : "极简省 Token 护栏";
          desc.textContent = grRes.enabled
            ? `已写入生效（${tierName} · ${grRes.bytes} 字节 · 静态零缓存破坏）`
            : "当前已关闭工程纪律护栏";
        }
      }

      if (acRes && acRes.ok) {
        const acCheck = document.getElementById("nb-ac-enabled");
        const acThreshold = document.getElementById("nb-ac-threshold");
        const acDesc = document.getElementById("nb-ac-desc");
        if (acCheck) acCheck.checked = acRes.enabled === true;
        if (acThreshold) acThreshold.value = String(acRes.thresholdK || 500);
        if (acDesc) {
          if (acRes.lastCompactAt > 0) {
            const dt = new Date(acRes.lastCompactAt);
            const tStr = `${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
            const kStr = acRes.lastCtxTok > 0 ? `（当时上下文 ${Math.round(acRes.lastCtxTok / 1000)}k Token）` : "";
            acDesc.textContent = `监听当前对话上下文，空闲且 ≥ ${acRes.thresholdK || 500}k 时自动发送 /compact · 上次触发：${tStr}${kStr}`;
          } else {
            acDesc.textContent = `监听当前对话实时上下文水位，空闲且 ≥ ${acRes.thresholdK || 500}k Token 时自动发送 /compact 释放上下文空间`;
          }
        }
      }

      if (cliRes && cliRes.ok) {
        const cliDesc = document.getElementById("nb-cli-desc");
        const proxyStr = cliRes.proxy && (cliRes.proxy.HTTPS_PROXY || cliRes.proxy.HTTP_PROXY || cliRes.proxy.ALL_PROXY);
        if (cliDesc) {
          cliDesc.textContent = cliRes.installed
            ? `已就绪：${cliRes.cliPath}${proxyStr ? " · 自动注入代理：" + proxyStr : " · 直连模式"}`
            : "未检测到 agy CLI";
        }
      }

      if (updRes && updRes.ok) {
        applyUpdateState(updRes);
      }
    } catch {}
  }

  document.querySelectorAll("#nb-guardrail-seg button").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tier = btn.dataset.tier;
      const r = await apiFetch("/api/suite-guardrails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier })
      });
      const j = await r.json();
      if (j.ok) {
        const label =
          tier === "strict"
            ? "严格 6 项护栏"
            : tier === "standard"
            ? "标准 4 项护栏"
            : tier === "lite"
            ? "极简省流护栏"
            : "";
        showToast(tier === "off" ? "已关闭防幻觉工程护栏" : `已切换为「${label}」`);
        syncSystemCenter();
      }
    });
  });

  document.getElementById("nb-ac-enabled")?.addEventListener("change", async (e) => {
    const enabled = e.currentTarget.checked;
    try {
      const r = await apiFetch("/api/suite-auto-compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      if (r.ok) {
        showToast(enabled ? "已开启对话上下文超阈值自动 /compact" : "已暂停自动 /compact 压缩");
        syncSystemCenter();
      } else {
        showToast("当前运行中服务端需重启 Antigravity 后启用此新接口");
      }
    } catch {
      showToast("保存自动压缩开关失败");
    }
  });

  document.getElementById("nb-ac-threshold")?.addEventListener("change", async (e) => {
    const rawVal = parseInt(String(e.currentTarget.value || "500"), 10);
    const thresholdK = Math.max(100, Math.min(1000, Number.isFinite(rawVal) ? rawVal : 500));
    e.currentTarget.value = String(thresholdK);
    try {
      const r = await apiFetch("/api/suite-auto-compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thresholdK })
      });
      if (r.ok) {
        showToast(`自动 /compact 上下文阈值已设为 ${thresholdK}k Token`);
        syncSystemCenter();
      } else {
        showToast("当前运行中服务端需重启 Antigravity 后启用此新接口");
      }
    } catch {
      showToast("保存自动压缩阈值失败");
    }
  });

  const SEEN_RELEASE_STORAGE_KEY = "nb_seen_release_ver";
  let latestUpdateInfo = null;

  function compareClientSemver(a, b) {
    const pa = String(a || "0.0.0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "0.0.0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      const da = pa[i] || 0;
      const db = pb[i] || 0;
      if (da > db) return 1;
      if (da < db) return -1;
    }
    return 0;
  }

  function readSeedReleases() {
    try {
      const el = document.getElementById("nb-releases-seed");
      if (!el) return [];
      const arr = JSON.parse(el.textContent || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function buildMergedReleases(info) {
    const byVer = new Map();
    const ingest = (raw) => {
      if (!raw || typeof raw !== "object") return;
      const ver = String(raw.version || "").replace(/^v/i, "").trim();
      if (!ver) return;
      const hl = Array.isArray(raw.highlights)
        ? raw.highlights.map((h) => String(h || "").trim()).filter(Boolean)
        : [];
      const title = String(raw.title || "").trim();
      const publishedAt = String(raw.publishedAt || "").trim();
      const prev = byVer.get(ver);
      if (!prev) {
        byVer.set(ver, { version: ver, publishedAt, title, highlights: hl });
        return;
      }
      byVer.set(ver, {
        version: ver,
        publishedAt: prev.publishedAt || publishedAt,
        title: prev.title || title,
        highlights: hl.length > prev.highlights.length ? hl : prev.highlights
      });
    };

    if (Array.isArray(info?.releases)) {
      for (const item of info.releases) ingest(item);
    }
    if (info?.latestVersion && Array.isArray(info?.highlights) && info.highlights.length > 0) {
      ingest({
        version: info.latestVersion,
        publishedAt: info.publishedAt || "",
        title: info.hasUpdate ? "远端可更新版本" : "",
        highlights: info.highlights
      });
    }
    for (const item of readSeedReleases()) ingest(item);
    return Array.from(byVer.values()).sort((a, b) => compareClientSemver(b.version, a.version));
  }

  function syncChangelogUnreadDot(info) {
    const dot = document.getElementById("nb-ver-unread-dot");
    if (!dot || !info) return;
    const targetVer = String((info.hasUpdate ? info.latestVersion : info.currentVersion) || "").replace(/^v/i, "").trim();
    if (!targetVer) {
      dot.style.display = "none";
      return;
    }
    let seen = "";
    try {
      seen = String(localStorage.getItem(SEEN_RELEASE_STORAGE_KEY) || "").replace(/^v/i, "").trim();
    } catch {}
    dot.style.display = seen !== targetVer ? "inline-block" : "none";
  }

  function formatReleaseDate(iso) {
    const s = String(iso || "").trim();
    if (!s) return "";
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s.slice(0, 10);
  }

  function renderChangelogModal(info) {
    const data = info || latestUpdateInfo || { currentVersion: (document.getElementById("nb-ver-pill-text")?.textContent || "").replace(/^v/i, "") };
    const listEl = document.getElementById("nb-changelog-list");
    const curVerEl = document.getElementById("nb-cl-cur-ver");
    const countEl = document.getElementById("nb-cl-count");
    const updStrip = document.getElementById("nb-cl-update-strip");
    const updText = document.getElementById("nb-cl-update-text");
    const curVer = String(data.currentVersion || "").replace(/^v/i, "").trim();
    const latestVer = String(data.latestVersion || curVer).replace(/^v/i, "").trim();
    const releases = buildMergedReleases(data);

    if (curVerEl) curVerEl.textContent = curVer ? `当前 v${curVer}` : "当前版本";
    if (countEl) countEl.textContent = `共 ${releases.length} 版`;
    if (updStrip) {
      if (data.hasUpdate && latestVer) {
        updStrip.style.display = "flex";
        if (updText) updText.textContent = `✨ 发现可升级新版本：v${curVer} → v${latestVer}`;
      } else {
        updStrip.style.display = "none";
      }
    }
    if (!listEl) return;
    if (!releases.length) {
      listEl.innerHTML = `<div class="nb-cl-empty">暂无版本更新公告记录。</div>`;
      return;
    }
    listEl.innerHTML = releases.map((rel) => {
      const isCurrent = curVer && rel.version === curVer;
      const isRemoteNew = Boolean(data.hasUpdate && latestVer && rel.version === latestVer && compareClientSemver(rel.version, curVer) > 0);
      const cls = ["nb-cl-item", isCurrent ? "is-current" : "", isRemoteNew ? "is-remote-new" : ""].filter(Boolean).join(" ");
      const tags = [];
      if (isRemoteNew) tags.push(`<span class="nb-cl-tag is-new">✨ 最新可更新</span>`);
      if (isCurrent) tags.push(`<span class="nb-cl-tag">当前版本</span>`);
      const dateStr = formatReleaseDate(rel.publishedAt);
      const titleHtml = rel.title ? `<div class="nb-cl-title">${esc(rel.title)}</div>` : "";
      const bulletsHtml = rel.highlights.length
        ? `<ul class="nb-cl-bullets">${rel.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>`
        : `<div class="nb-muted" style="margin-top:6px;">暂无详细变更条目。</div>`;
      return `
        <article class="${cls}">
          <div class="nb-cl-item-head">
            <div class="nb-cl-ver-group">
              <span class="nb-cl-ver">v${esc(rel.version)}</span>
              ${tags.join("")}
            </div>
            ${dateStr ? `<span class="nb-cl-date">${esc(dateStr)}</span>` : ""}
          </div>
          ${titleHtml}
          ${bulletsHtml}
        </article>
      `;
    }).join("");
  }

  function syncModalScrollLock() {
    try {
      const hasOpen = Array.from(document.querySelectorAll(".nb-modal-backdrop"))
        .some((el) => el && el.style.display !== "none");
      document.documentElement?.classList.toggle("nb-modal-open", hasOpen);
      document.body?.classList.toggle("nb-modal-open", hasOpen);
    } catch {}
  }

  function openChangelogModal() {
    const modal = document.getElementById("nb-changelog-modal");
    if (!modal) return;
    renderChangelogModal(latestUpdateInfo);
    modal.style.display = "flex";
    syncModalScrollLock();
    const info = latestUpdateInfo || {};
    const targetVer = String((info.hasUpdate ? info.latestVersion : info.currentVersion) || (document.getElementById("nb-ver-pill-text")?.textContent || "")).replace(/^v/i, "").trim();
    if (targetVer) {
      try { localStorage.setItem(SEEN_RELEASE_STORAGE_KEY, targetVer); } catch {}
    }
    const dot = document.getElementById("nb-ver-unread-dot");
    if (dot) dot.style.display = "none";
  }

  function closeChangelogModal() {
    const modal = document.getElementById("nb-changelog-modal");
    if (modal) modal.style.display = "none";
    syncModalScrollLock();
  }

  document.getElementById("nb-ver-pill")?.addEventListener("click", openChangelogModal);
  document.getElementById("nb-btn-close-changelog")?.addEventListener("click", closeChangelogModal);
  document.getElementById("nb-btn-cl-ok")?.addEventListener("click", closeChangelogModal);
  document.getElementById("nb-btn-cl-update")?.addEventListener("click", (e) => performOneClickUpdate(e.currentTarget));
  document.getElementById("nb-changelog-modal")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "nb-changelog-modal") closeChangelogModal();
  });
  document.getElementById("nb-changelog-modal")?.addEventListener("wheel", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !t.closest("#nb-changelog-list")) {
      e.preventDefault();
    }
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const m = document.getElementById("nb-changelog-modal");
      if (m && m.style.display !== "none") closeChangelogModal();
    }
  });

  let panelUpdatePolling = false;

  function fmtUpdBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${Math.round(b)} B`;
  }

  function fmtUpdEta(sec) {
    const s = Number(sec);
    if (!Number.isFinite(s) || s <= 0) return "";
    if (s < 60) return `约 ${Math.round(s)}s`;
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return `约 ${m}m${String(rem).padStart(2, "0")}s`;
  }

  function renderPanelUpdateProgress(p) {
    const containers = [
      document.getElementById("nb-upd-progress"),
      document.getElementById("nb-sys-upd-progress")
    ].filter(Boolean);
    if (!p || (!p.active && p.stage === "idle")) {
      for (const el of containers) el.style.display = "none";
      return;
    }
    const stageLabels = {
      connecting: "正在连接 GitHub...",
      downloading: "正在下载更新...",
      extracting: "正在解压更新包...",
      staging: "正在热注入样式...",
      syncing: "正在同步 3 个扩展...",
      done: "更新已完成",
      error: "更新未完成"
    };
    const stage = p.stage || "connecting";
    const pct = Math.max(0, Math.min(100, Math.round(Number(p.percent) || 0)));
    const indet = Boolean(p.indeterminate) && stage !== "done" && stage !== "error";
    let bytesText = "";
    if (stage === "syncing" && Number(p.totalFiles) > 0) {
      bytesText = `${p.copiedFiles || 0} / ${p.totalFiles} 文件`;
    } else if (Number(p.downloadedBytes) > 0 && Number(p.totalBytes) > 0) {
      bytesText = `${fmtUpdBytes(p.downloadedBytes)} / ${p.isEstimated ? "约 " : ""}${fmtUpdBytes(p.totalBytes)}`;
    } else if (Number(p.downloadedBytes) > 0) {
      bytesText = `已下载 ${fmtUpdBytes(p.downloadedBytes)}`;
    } else {
      bytesText = p.detail || "";
    }
    const speedParts = [];
    if (Number(p.speedBps) > 0) speedParts.push(`${fmtUpdBytes(p.speedBps)}/s`);
    const eta = fmtUpdEta(p.etaSeconds);
    if (eta && stage !== "done" && stage !== "error") speedParts.push(`剩余 ${eta}`);
    else if (Number(p.elapsedMs) >= 1000 && stage !== "done") speedParts.push(`已用时 ${Math.floor(Number(p.elapsedMs) / 1000)}s`);
    const speedText = speedParts.join(" · ");

    for (const el of containers) {
      el.style.display = "block";
      el.dataset.state = stage;
      const stEl = el.querySelector(".nb-upd-prog-stage");
      const pcEl = el.querySelector(".nb-upd-prog-pct");
      const trEl = el.querySelector(".nb-upd-prog-track");
      const flEl = el.querySelector(".nb-upd-prog-fill");
      const btEl = el.querySelector(".nb-upd-prog-bytes");
      const spEl = el.querySelector(".nb-upd-prog-speed");
      if (stEl) stEl.textContent = p.phaseLabel || stageLabels[stage] || "正在同步更新...";
      if (pcEl) pcEl.textContent = indet ? "..." : `${pct}%`;
      if (trEl) trEl.setAttribute("aria-valuenow", String(pct));
      if (flEl) {
        flEl.dataset.indeterminate = indet ? "1" : "0";
        flEl.style.width = indet ? "38%" : `${pct}%`;
      }
      if (btEl) btEl.textContent = bytesText;
      if (spEl) spEl.textContent = speedText;
    }

    if (p.active) {
      const btnText = indet ? "更新中..." : `更新中 ${pct}%`;
      for (const b of [document.getElementById("nb-btn-sys-update"), document.getElementById("nb-btn-banner-update")]) {
        if (b) {
          b.disabled = true;
          b.textContent = btnText;
        }
      }
    }
  }

  function restorePanelUpdateButtons() {
    for (const b of [document.getElementById("nb-btn-sys-update"), document.getElementById("nb-btn-banner-update")]) {
      if (b) {
        b.disabled = false;
        b.textContent = "立即一键更新";
      }
    }
  }

  async function pollPanelUpdateProgress(targetVerHint, triggerBtn) {
    if (panelUpdatePolling) return;
    panelUpdatePolling = true;
    let targetVer = targetVerHint || latestUpdateInfo?.latestVersion || "";
    let failCount = 0;

    try {
      while (true) {
        await new Promise((res) => setTimeout(res, 450));
        try {
          const pr = await apiFetch("/api/suite-update/progress", { method: "GET" });
          if (!pr.ok) throw new Error(`HTTP ${pr.status}`);
          const p = await pr.json();
          failCount = 0;
          if (p && p.targetVersion) targetVer = p.targetVersion;
          if (p && (p.active || p.stage === "done" || p.stage === "error")) {
            renderPanelUpdateProgress(p);
          }
          if (p && p.stage === "done") {
            const chk = await apiFetch("/api/suite-update", { method: "GET" }).catch(() => null);
            const fresh = chk && chk.ok ? await chk.json().catch(() => null) : null;
            if (fresh) applyUpdateState(fresh);
            const doneVer = p.version || targetVer || fresh?.currentVersion || "";
            showToast(`已完整同步至 v${doneVer}，正在刷新面板...`);
            setTimeout(() => {
              try { window.location.reload(); } catch {}
            }, 300);
            return;
          }
          if (p && p.stage === "error") {
            showToast(`更新失败：${p.error || "请重试或执行安装脚本"}（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`);
            return;
          }
          if (p && !p.active && p.stage === "idle") {
            const chk = await apiFetch("/api/suite-update", { method: "GET" });
            if (chk.ok) {
              const fresh = await chk.json();
              if (fresh && fresh.syncStatus && fresh.syncStatus.state === "error") {
                renderPanelUpdateProgress({ active: false, stage: "error", percent: 0, phaseLabel: "更新未完成", detail: fresh.syncStatus.error || "" });
                showToast(`插件同步未完成：${fresh.syncStatus.error || "请重试或执行安装脚本"}`);
                applyUpdateState(fresh);
                return;
              }
              if (
                fresh &&
                fresh.ok &&
                (fresh.syncedPluginVersion === targetVer ||
                  (fresh.syncStatus && fresh.syncStatus.state === "done" && fresh.syncStatus.version === targetVer) ||
                  !fresh.hasUpdate)
              ) {
                renderPanelUpdateProgress({ active: false, stage: "done", percent: 100, phaseLabel: "更新已完成", detail: `v${fresh.currentVersion || targetVer}` });
                applyUpdateState(fresh);
                showToast(`已完整同步至 v${fresh.currentVersion || targetVer}，正在刷新面板...`);
                setTimeout(() => {
                  try { window.location.reload(); } catch {}
                }, 300);
                return;
              }
            }
          }
        } catch (err) {
          failCount++;
          if (failCount >= 3) {
            try {
              const chk = await apiFetch("/api/suite-update", { method: "GET" });
              if (chk.ok) {
                const fresh = await chk.json();
                applyUpdateState(fresh);
                if (
                  fresh &&
                  fresh.ok &&
                  (fresh.syncedPluginVersion === targetVer ||
                    (fresh.syncStatus && fresh.syncStatus.state === "done" && fresh.syncStatus.version === targetVer) ||
                    !fresh.hasUpdate)
                ) {
                  showToast(`已同步至 v${fresh.currentVersion || targetVer}，正在刷新面板...`);
                  setTimeout(() => {
                    try { window.location.reload(); } catch {}
                  }, 300);
                  return;
                }
              }
            } catch {}
          }
          if (failCount >= 12) {
            renderPanelUpdateProgress({ active: false, stage: "error", percent: 0, phaseLabel: "更新未完成", detail: (err && err.message) || "连接中断或超时" });
            showToast(`更新失败：${(err && err.message) || "连接中断或超时"}（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`);
            return;
          }
        }
      }
    } finally {
      panelUpdatePolling = false;
      restorePanelUpdateButtons();
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = "立即一键更新";
      }
    }
  }

  function applyUpdateState(info) {
    if (!info || !info.ok) return;
    latestUpdateInfo = info;
    const verPill = document.getElementById("nb-ver-pill");
    const verPillText = document.getElementById("nb-ver-pill-text");
    const sysDesc = document.getElementById("nb-sys-update-desc");
    const sysUpdBtn = document.getElementById("nb-btn-sys-update");
    const banner = document.getElementById("nb-banner-update");

    if (verPillText) verPillText.textContent = `v${info.currentVersion}`;
    else if (verPill) verPill.textContent = `v${info.currentVersion}`;
    syncChangelogUnreadDot(info);
    const clModal = document.getElementById("nb-changelog-modal");
    if (clModal && clModal.style.display !== "none") {
      renderChangelogModal(info);
    }
    if (sysDesc) {
      if (info.pluginOutOfSync) {
        sysDesc.textContent = `检测到扩展文件未完整同步（当前扩展 v${info.syncedPluginVersion || info.currentVersion}，目标 v${info.latestVersion}），点击一键更新自动修复`;
      } else {
        sysDesc.textContent = info.hasUpdate
          ? `发现新版本 v${info.latestVersion}（当前 v${info.currentVersion}），可一键同步更新（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`
          : `当前已是最新版本 v${info.currentVersion} · Altair-Codes/antigravity-ui-suggestion`;
      }
    }
    if (sysUpdBtn) {
      sysUpdBtn.style.display = info.hasUpdate ? "inline-flex" : "none";
    }
    if (banner) {
      if (info.shouldNotify || (info.updateProgress && info.updateProgress.active)) {
        banner.style.display = "block";
        banner.dataset.ver = info.latestVersion;
        const tag = document.getElementById("nb-upd-ver-tag");
        if (tag) tag.textContent = `v${info.currentVersion} → v${info.latestVersion}`;
        const ul = document.getElementById("nb-upd-highlights");
        if (ul) ul.innerHTML = (info.highlights || []).slice(0, 4).map((h) => `<li>${esc(h)}</li>`).join("");
      } else {
        banner.style.display = "none";
      }
    }
    if (info.updateProgress && info.updateProgress.active && !panelUpdatePolling) {
      renderPanelUpdateProgress(info.updateProgress);
      pollPanelUpdateProgress(info.updateProgress.targetVersion || info.latestVersion, sysUpdBtn);
    }
  }

  async function checkUpdateNow(btn) {
    await withButtonSpinner(btn, async () => {
      try {
        const r = await apiFetch("/api/suite-update/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "check" })
        });
        const j = await r.json();
        applyUpdateState(j);
        showToast(j.hasUpdate ? `发现新版本 v${j.latestVersion}！` : `当前已是最新版本 v${j.currentVersion}`);
      } catch {
        showToast("检查更新失败");
      }
    }, { loadingLabel: "检查中" });
  }

  async function performOneClickUpdate(btn) {
    if (panelUpdatePolling) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "更新中...";
    }
    renderPanelUpdateProgress({
      active: true,
      stage: "connecting",
      percent: 2,
      indeterminate: true,
      phaseLabel: "正在连接 GitHub...",
      detail: latestUpdateInfo?.latestVersion ? `目标 v${latestUpdateInfo.latestVersion}` : ""
    });
    try {
      const r = await apiFetch("/api/suite-update/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", async: true })
      });
      const j = await r.json();
      if (j && j.ok) {
        if (j.progress) renderPanelUpdateProgress(j.progress);
        const targetVer = j.progress?.targetVersion || j.updatedTo || latestUpdateInfo?.latestVersion || "";
        if (j.accepted || j.updating || j.syncing) {
          await pollPanelUpdateProgress(targetVer, btn);
          return;
        }
        showToast(`已完整同步至 v${targetVer}，正在刷新面板...`);
        setTimeout(() => {
          try { window.location.reload(); } catch {}
        }, 300);
        return;
      }
      renderPanelUpdateProgress({ active: false, stage: "error", percent: 0, phaseLabel: "更新未完成", detail: j?.error || "" });
      showToast(`更新失败：${j?.error || ""}（如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新）`);
      restorePanelUpdateButtons();
    } catch (err) {
      await pollPanelUpdateProgress(latestUpdateInfo?.latestVersion || "", btn);
    }
  }

  document.getElementById("nb-btn-top-check")?.addEventListener("click", (e) => checkUpdateNow(e.currentTarget));
  document.getElementById("nb-btn-sys-check")?.addEventListener("click", (e) => checkUpdateNow(e.currentTarget));
  document.getElementById("nb-btn-sys-update")?.addEventListener("click", (e) => performOneClickUpdate(e.currentTarget));
  document.getElementById("nb-btn-banner-update")?.addEventListener("click", (e) => performOneClickUpdate(e.currentTarget));
  document.getElementById("nb-btn-banner-dismiss")?.addEventListener("click", async () => {
    const banner = document.getElementById("nb-banner-update");
    const ver = banner?.dataset.ver || "";
    if (banner) banner.style.display = "none";
    await apiFetch("/api/suite-update/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dismiss", version: ver })
    });
    showToast(`已忽略 v${ver} 更新提醒`);
  });

  // 历史目录模块（零额外 Token · 真增量检索、防幻读漂移校验、同项目跨会话与稳定前缀摘录）
  const historyState = {
    convId: "",
    query: "",
    evidenceType: "all",
    pinnedOnly: false,
    crossSessionEnabled: false,
    scope: "session",
    scopeInfo: { scopeUsed: "session", scopeFallback: false, projectLabel: "", sessionCount: 1 },
    accountEpoch: 0,
    items: [],
    expanded: new Set(), // "${convId}:${turnIndex}"
    selected: new Map(), // "${convId}:${turnIndex}" -> { conversationId, turnIndex }
    dayExpandOverrides: new Map(), // "YYYY-MM-DD" -> boolean
    activeDayKey: "",
    activeTurnKey: "",
    lastSeenJumpSeq: 0,
    lastSeenSyncSeq: 0,
    programmaticScrollUntil: 0,
    detailCache: new Map(),
    verifyCache: new Map(),
    packResult: null,
    packPreviewOpen: false,
    searchTimer: null,
    lastSyncedAt: 0
  };

  function turnKey(convId, turnIndex) {
    return `${convId}:${turnIndex}`;
  }

  function syncCrossScopeControls() {
    document.querySelectorAll("#nb-hist-scope-seg button").forEach((b) => {
      const sc = b.dataset.scope;
      if (sc === "project") {
        b.disabled = false;
        b.title = "一步切换查看同项目工作区的历史会话（切号自动清空）";
      }
      b.classList.toggle("active", sc === historyState.scope);
    });
  }

  function handleAccountEpochCheck(resp) {
    const ep = Number(resp?.accountEpoch);
    if (!Number.isFinite(ep) || ep <= 0) return false;
    if (historyState.accountEpoch > 0 && ep !== historyState.accountEpoch) {
      historyState.accountEpoch = ep;
      historyState.items = [];
      historyState.expanded.clear();
      historyState.selected.clear();
      historyState.dayExpandOverrides.clear();
      historyState.activeDayKey = "";
      historyState.activeTurnKey = "";
      historyState.detailCache.clear();
      historyState.verifyCache.clear();
      historyState.packResult = null;
      historyState.packPreviewOpen = false;
      refreshPackPreview();
      renderHistoryList(0);
      showToast("检测到账号切换，已自动清空历史目录视图");
      return true;
    }
    historyState.accountEpoch = ep;
    return false;
  }

  const EV_LABEL_MAP = {
    user_confirm: "用户确认",
    tool_verified: "工具实测",
    tool_called: "曾调用·结果未核",
    assistant_note: "助手陈述"
  };

  function fmtHistTime(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtHistClock(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const HIST_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  function getHistDayMeta(ms) {
    if (!ms || !Number.isFinite(Number(ms))) {
      return { key: "unknown", label: "日期未知", subLabel: "" };
    }
    const d = new Date(Number(ms));
    if (Number.isNaN(d.getTime())) {
      return { key: "unknown", label: "日期未知", subLabel: "" };
    }
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yestStart = new Date(todayStart);
    yestStart.setDate(yestStart.getDate() - 1);
    const key = formatDateKeyLocal(d);
    const todayKey = formatDateKeyLocal(todayStart);
    const yestKey = formatDateKeyLocal(yestStart);
    const pad = (n) => String(n).padStart(2, "0");
    const wd = HIST_WEEKDAYS[d.getDay()] || "";
    const dateCn = `${pad(d.getMonth() + 1)}月${pad(d.getDate())}日`;
    const label = key === todayKey
      ? `今天 · ${dateCn}`
      : key === yestKey
        ? `昨天 · ${dateCn}`
        : dateCn;
    return { key, label, subLabel: wd };
  }

  function isHistDayExpanded(dayKey, groupIndex, forceOpenAll) {
    if (historyState.dayExpandOverrides.has(dayKey)) {
      return Boolean(historyState.dayExpandOverrides.get(dayKey));
    }
    if (forceOpenAll) return true;
    return groupIndex < 3;
  }

  function renderHistoryCacheStats(cs) {
    const rateEl = document.getElementById("nb-hist-cache-rate");
    const badgeEl = document.getElementById("nb-hist-cache-badge");
    const ratioEl = document.getElementById("nb-hist-cache-ratio");
    const uncEl = document.getElementById("nb-hist-cache-uncached");
    const avgEl = document.getElementById("nb-hist-cache-avg");
    const advEl = document.getElementById("nb-hist-cache-advisory");
    if (!rateEl || !badgeEl) return;

    const rate = cs?.lastHitRatePct;
    rateEl.textContent = rate === null || rate === undefined ? "--" : `${rate}%`;
    ratioEl.textContent = cs?.lastInputTokens > 0
      ? `${fmtCompactInt(cs.lastCacheReadTokens)} / ${fmtCompactInt(cs.lastInputTokens)}`
      : "-- / --";
    uncEl.textContent = cs?.lastInputTokens > 0 ? fmtCompactInt(cs.lastUncachedInputTokens) : "--";
    avgEl.textContent = cs?.avgHitRatePct === null || cs?.avgHitRatePct === undefined ? "--" : `${cs.avgHitRatePct}%`;

    badgeEl.classList.remove("ok", "warn");
    const st = cs?.status || "warmup";
    if (st === "hot") {
      badgeEl.textContent = "热缓存 · 省额度";
      badgeEl.classList.add("ok");
    } else if (st === "warm") {
      badgeEl.textContent = "温缓存";
    } else if (st === "cold") {
      badgeEl.textContent = "缓存已冷";
      badgeEl.classList.add("warn");
    } else {
      badgeEl.textContent = "预热中";
    }

    if (advEl) {
      const adv = cs?.advisory;
      if (adv && adv.text) {
        advEl.style.display = "block";
        advEl.classList.toggle("cold", adv.level === "cold_high_ctx");
        advEl.classList.toggle("hot", adv.level === "hot_keep");
        advEl.textContent = adv.text;
      } else {
        advEl.style.display = "none";
      }
    }
  }

  async function refreshPackPreview() {
    const barEl = document.getElementById("nb-hist-pack-bar");
    const statEl = document.getElementById("nb-hist-pack-stat");
    const driftEl = document.getElementById("nb-hist-pack-drift");
    const prevWrap = document.getElementById("nb-hist-pack-preview");
    const preEl = document.getElementById("nb-hist-pack-text");
    if (!barEl) return;

    const picked = Array.from(historyState.selected.values());
    if (!picked.length || !historyState.convId) {
      barEl.style.display = "none";
      if (prevWrap) prevWrap.style.display = "none";
      historyState.packResult = null;
      historyState.packPreviewOpen = false;
      return;
    }

    barEl.style.display = "flex";
    try {
      const r = await apiFetch("/api/suite-history/pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: historyState.convId,
          selections: picked,
          maxItems: 3,
          maxBytes: 1200
        })
      });
      if (!r.ok) return;
      const j = await r.json();
      if (!j.ok) return;
      historyState.packResult = j;
      if (statEl) {
        statEl.textContent = `已选 ${j.itemCount}/3 条 · ${j.utf8Bytes} / ${j.maxBytes} B · 约 ${j.estimatedTokens} tok`;
      }
      if (driftEl) {
        const hasDrift = Boolean(j.driftSummary?.hasDrift);
        driftEl.style.display = hasDrift ? "inline-flex" : "none";
        if (hasDrift) {
          driftEl.textContent = `⚠ 含 ${j.driftSummary.changedFiles} 变更 / ${j.driftSummary.missingFiles} 缺失`;
        }
      }
      if (prevWrap && preEl) {
        prevWrap.style.display = historyState.packPreviewOpen ? "block" : "none";
        if (historyState.packPreviewOpen) preEl.textContent = j.text || "";
      }
    } catch {}
  }

  function renderHistoryList(elapsedMs) {
    const listEl = document.getElementById("nb-history-list");
    const metaEl = document.getElementById("nb-hist-result-meta");
    const toggleAllBtn = document.getElementById("nb-btn-hist-toggle-all-days");
    if (!listEl) return;
    const items = historyState.items || [];

    const dayBuckets = [];
    const bucketMap = new Map();
    for (const it of items) {
      const dm = getHistDayMeta(it.createdAtMs);
      let g = bucketMap.get(dm.key);
      if (!g) {
        g = {
          key: dm.key,
          label: dm.label,
          subLabel: dm.subLabel,
          items: [],
          pinnedCount: 0,
          packedCount: 0,
          sessionIds: new Set()
        };
        bucketMap.set(dm.key, g);
        dayBuckets.push(g);
      }
      g.items.push(it);
      if (it.pinned) g.pinnedCount += 1;
      if (historyState.selected.has(turnKey(it.conversationId, it.turnIndex))) g.packedCount += 1;
      if (it.conversationId) g.sessionIds.add(it.conversationId);
    }

    // 日期严格从新到旧排序（unknown 置尾）；每日内按轮次从新到旧或原有顺序
    dayBuckets.sort((a, b) => {
      if (a.key === "unknown") return 1;
      if (b.key === "unknown") return -1;
      return b.key.localeCompare(a.key);
    });
    for (const g of dayBuckets) {
      g.items.sort((a, b) => (Number(b.turnIndex) || 0) - (Number(a.turnIndex) || 0));
    }

    if (dayBuckets.length && (!historyState.activeDayKey || !bucketMap.has(historyState.activeDayKey))) {
      historyState.activeDayKey = dayBuckets[0].key;
    }

    if (metaEl) {
      const msTxt = typeof elapsedMs === "number" ? ` · ${elapsedMs} ms` : "";
      const pinTip = historyState.pinnedOnly ? " · 仅看收藏" : "";
      const dayTip = dayBuckets.length > 0 ? ` · 共 ${dayBuckets.length} 天` : "";
      const sc = historyState.scopeInfo;
      let scopeTxt = "仅展示当前会话";
      if (sc?.scopeUsed === "project") {
        scopeTxt = `同项目跨会话 (${sc.projectLabel || "已确认"} · ${sc.sessionCount || 1} 会话)`;
      } else if (historyState.scope === "project" && sc?.scopeFallback) {
        scopeTxt = "未确认其他同项目会话，已收敛为当前会话";
      }
      metaEl.textContent = `本地 0 Token 检索 · 命中 ${items.length} 轮${dayTip}${msTxt}${pinTip} · ${scopeTxt}`;
    }

    if (!items.length) {
      if (toggleAllBtn) toggleAllBtn.style.display = "none";
      listEl.innerHTML = `<div class="nb-empty-hint">${historyState.convId ? "当前筛选条件下暂无匹配的轮次记录" : "未检测到当前活动会话，请先在 Antigravity 打开任意对话"}</div>`;
      return;
    }

    const forceOpenAll = Boolean(historyState.query || historyState.pinnedOnly);
    let anyOpen = false;
    const groupStates = dayBuckets.map((g, idx) => {
      const isOpen = isHistDayExpanded(g.key, idx, forceOpenAll);
      if (isOpen) anyOpen = true;
      return { g, isOpen };
    });

    if (toggleAllBtn) {
      toggleAllBtn.style.display = "inline-flex";
      toggleAllBtn.dataset.mode = anyOpen ? "collapse" : "expand";
      toggleAllBtn.textContent = anyOpen ? "▴ 全部收起" : "▾ 全部展开";
    }

    const renderCardHtml = (it, dayKey) => {
      const evClass = it.primaryEvidence || "assistant_note";
      const evLabel = EV_LABEL_MAP[evClass] || "助手陈述";
      const rawFiles = Array.isArray(it.files) ? it.files : [];
      const dedupByBase = new Map();
      for (const f of rawFiles) {
        const base = f.split(/[\\/]/).pop() || f;
        const prev = dedupByBase.get(base);
        if (!prev || f.length > prev.length) dedupByBase.set(base, f);
      }
      const uniqueFiles = Array.from(dedupByBase.values());
      const shownFiles = uniqueFiles.slice(0, 6);
      const extraFiles = Math.max(0, uniqueFiles.length - 6);
      const errs = Array.isArray(it.errorCodes) ? it.errorCodes.slice(0, 4) : [];
      const hitTag = it.hitRatePct !== null && it.hitRatePct !== undefined
        ? `<span class="nb-hist-time">命中 ${it.hitRatePct}%</span>`
        : "";
      const tKey = turnKey(it.conversationId, it.turnIndex);
      const isExpanded = historyState.expanded.has(tKey);
      const isChecked = historyState.selected.has(tKey);
      const isSelected = historyState.activeTurnKey === tKey;
      const detail = historyState.detailCache.get(tKey);
      const verify = historyState.verifyCache.get(tKey);
      const extSessionTag = it.isCurrentSession === false
        ? `<span class="nb-hist-session-tag" title="${esc(it.sessionTitle || it.conversationId)}">同项目 · ${esc(it.sessionTitle || it.conversationId.slice(0, 8))}</span>`
        : "";
      const timeLabel = dayKey === "unknown" ? fmtHistTime(it.createdAtMs) : fmtHistClock(it.createdAtMs);
      const titleText = String(it.displayTitle || it.title || `第 ${it.turnIndex} 轮`);

      let detailHtml = "";
      if (isExpanded) {
        if (!detail) {
          detailHtml = `<div class="nb-hist-detail"><div class="nb-muted">正在按字节偏移定点读取第 ${it.turnIndex} 轮详情与文件漂移校验...</div></div>`;
        } else {
          const toolsHtml = (detail.tools || []).slice(0, 6).map((t) => {
            const stText = t.status === "verified" ? "实测返回" : "曾调用·结果未核";
            return `<div><b>${esc(t.name)}</b> <span class="nb-muted">(${esc(stText)})</span>${t.outputPreview ? `<div class="nb-muted">${esc(t.outputPreview)}</div>` : ""}</div>`;
          }).join("");
          const verifyFiles = verify?.files || [];
          const verifyHtml = verifyFiles.length
            ? `<div class="nb-hist-chips">${verifyFiles.map((f) => {
                const cls = f.status === "missing" ? "missing" : f.status === "changed" ? "changed" : f.status === "unchanged" ? "unchanged" : "unresolved";
                const vBadge = f.vaultPinned ? " ★文库" : "";
                return `<span class="nb-hist-drift-pill ${cls}" title="${esc(f.path)}">${esc(f.basename)} · ${esc(f.label)}${vBadge}</span>`;
              }).join("")}</div>`
            : "";
          detailHtml = `
            <div class="nb-hist-detail" data-action="stop-prop">
              <div class="nb-hist-detail-meta">
                <div class="nb-hist-detail-meta-left">
                  <span class="nb-hist-ev-pill ${esc(evClass)}">${esc(evLabel)}</span>
                  ${extSessionTag}
                  ${it.vaultPinnedCount > 0 ? `<span class="nb-hist-vault-tag">★ 文库关联(${it.vaultPinnedCount})</span>` : ""}
                  <span class="nb-hist-time">L${it.lineStart}-${it.lineEnd}</span>
                  ${hitTag}
                </div>
                <div class="nb-inline-controls" style="gap:5px;">
                  <button type="button" class="nb-btn ghost nb-btn-xs" data-action="nav-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">↗ 定位正文</button>
                  <button type="button" class="nb-btn ghost nb-btn-xs nb-hist-pick-btn ${isChecked ? "is-picked" : ""}" data-action="toggle-pack" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">${isChecked ? "✓ 已入包" : "＋ 入包"}</button>
                  <button type="button" class="nb-btn ghost nb-btn-xs nb-hist-pin-btn ${it.pinned ? "active" : ""}" data-action="pin-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">${it.pinned ? "★ 已收藏" : "☆ 收藏"}</button>
                  <button type="button" class="nb-btn ghost nb-btn-xs" data-action="copy-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">⎘ 出处</button>
                </div>
              </div>
              ${(shownFiles.length || errs.length) ? `
                <div class="nb-hist-chips">
                  ${shownFiles.map((f) => `<span class="nb-hist-file-chip" title="${esc(f)}">${esc(f.split(/[\\/]/).pop() || f)}</span>`).join("")}
                  ${extraFiles > 0 ? `<span class="nb-hist-file-chip">+${extraFiles}</span>` : ""}
                  ${errs.map((e) => `<span class="nb-hist-err-chip">${esc(e)}</span>`).join("")}
                </div>
              ` : ""}
              ${verifyHtml ? `<div><div class="nb-hist-detail-label">0 Token 本地文件实时校验</div>${verifyHtml}</div>` : ""}
              <div>
                <div class="nb-hist-detail-label">用户消息 · 出处 conv:${esc(it.conversationId.slice(0, 8))} transcript.jsonl#L${it.lineStart}-L${it.lineEnd}</div>
                <div class="nb-hist-detail-block">${esc(detail.userText || titleText)}</div>
              </div>
              ${toolsHtml ? `<div><div class="nb-hist-detail-label">工具调用与核验</div><div class="nb-hist-detail-block">${toolsHtml}</div></div>` : ""}
              ${detail.assistantText ? `<div><div class="nb-hist-detail-label">助手历史陈述（仅作历史参考，改动源码前须实查）</div><div class="nb-hist-detail-block">${esc(detail.assistantText)}</div></div>` : ""}
            </div>
          `;
        }
      }

      return `
        <article class="nb-hist-card ${it.pinned ? "pinned" : ""} ${isChecked ? "selected" : ""} ${isSelected ? "is-selected" : ""} ${isExpanded ? "is-expanded" : ""}" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">
          <div class="nb-hist-row" data-action="select-nav-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}">
            <div class="nb-hist-row-main">
              <span class="nb-hist-turn-num">#${it.turnIndex}</span>
              ${(it.pinned || isChecked) ? `
                <span class="nb-hist-row-flags">
                  ${it.pinned ? `<span class="nb-hist-flag-pin" title="已收藏">★</span>` : ""}
                  ${isChecked ? `<span class="nb-hist-flag-pack" title="已加入稳定前缀包">✓</span>` : ""}
                </span>
              ` : ""}
              <div class="nb-hist-title">${esc(titleText)}</div>
            </div>
            <div class="nb-hist-row-right">
              <div class="nb-hist-row-actions">
                <button type="button" class="nb-btn ghost nb-btn-xs" data-action="toggle-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}" title="${isExpanded ? "收起详情" : "展开完整消息、文件标签与漂移校验"}">${isExpanded ? "收起" : "详情"}</button>
                <button type="button" class="nb-btn ghost nb-btn-xs nb-hist-pick-btn ${isChecked ? "is-picked" : ""}" data-action="toggle-pack" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}" title="${isChecked ? "从稳定前缀包移除" : "加入稳定前缀摘录包（最多 3 条）"}">${isChecked ? "✓" : "＋"}</button>
                <button type="button" class="nb-btn ghost nb-btn-xs nb-hist-pin-btn ${it.pinned ? "active" : ""}" data-action="pin-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}" title="${it.pinned ? "取消收藏" : "★ 收藏此轮次"}">${it.pinned ? "★" : "☆"}</button>
                <button type="button" class="nb-btn ghost nb-btn-xs" data-action="copy-turn" data-conv="${esc(it.conversationId)}" data-turn="${it.turnIndex}" title="复制带核验与出处的纯文本摘录">⎘</button>
              </div>
              <span class="nb-hist-row-time">${esc(timeLabel)}</span>
            </div>
          </div>
          ${detailHtml}
        </article>
      `;
    };

    listEl.innerHTML = groupStates.map(({ g, isOpen }) => {
      const cardsHtml = isOpen ? g.items.map((it) => renderCardHtml(it, g.key)).join("") : "";
      const isDayActive = historyState.activeDayKey === g.key;
      return `
        <section class="nb-hist-day-group ${isOpen ? "is-open" : "is-collapsed"} ${isDayActive ? "is-active" : ""}" data-day="${esc(g.key)}">
          <header class="nb-hist-day-head" data-action="toggle-day" data-day="${esc(g.key)}" title="${isOpen ? "点击收起该日记录" : "点击展开查看该日记录"}">
            <div class="nb-hist-day-head-left">
              <span class="nb-hist-day-chevron" aria-hidden="true">▾</span>
              <span class="nb-hist-day-title">${esc(g.label)}</span>
              ${g.subLabel ? `<span class="nb-hist-day-sub">${esc(g.subLabel)}</span>` : ""}
            </div>
            <div class="nb-hist-day-head-right">
              <span class="nb-hist-day-pill count">${g.items.length} 条</span>
              ${g.pinnedCount > 0 ? `<span class="nb-hist-day-pill pin">★ ${g.pinnedCount}</span>` : ""}
              ${g.packedCount > 0 ? `<span class="nb-hist-day-pill pack">✓ ${g.packedCount} 入包</span>` : ""}
              ${g.sessionIds.size > 1 ? `<span class="nb-hist-day-pill sess">${g.sessionIds.size} 会话</span>` : ""}
            </div>
          </header>
          ${isOpen ? `<div class="nb-hist-day-body">${cardsHtml}</div>` : ""}
        </section>
      `;
    }).join("");
  }

  async function resolveCurrentConversationId() {
    if (window.__nb_active_conv_id) return window.__nb_active_conv_id;
    try {
      const r = await apiFetch("/api/status", { method: "GET" });
      if (r.ok) {
        const j = await r.json();
        if (j?.activeCascadeId) {
          window.__nb_active_conv_id = j.activeCascadeId;
          return j.activeCascadeId;
        }
      }
    } catch {}
    return "";
  }

  async function loadHistoryOverview(forceSync = false) {
    const convBadge = document.getElementById("nb-hist-conv-badge");
    const statusBadge = document.getElementById("nb-hist-status-badge");
    try {
      const convId = await resolveCurrentConversationId();
      if (forceSync && convId) {
        historyState.detailCache.clear();
        historyState.verifyCache.clear();
        await apiFetch("/api/suite-history/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: convId, scope: historyState.scope })
        });
      }
      const q = convId ? `?conversationId=${encodeURIComponent(convId)}&limit=80` : "?limit=80";
      const r = await apiFetch(`/api/suite-history/overview${q}`, { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      if (handleAccountEpochCheck(j)) return;

      historyState.crossSessionEnabled = Boolean(j.crossSessionEnabled);
      if (!historyState.crossSessionEnabled) historyState.scope = "session";
      syncCrossScopeControls();

      const nextConvId = j.conversationId || convId || "";
      if (historyState.convId && nextConvId && historyState.convId !== nextConvId) {
        historyState.dayExpandOverrides.clear();
      }
      historyState.convId = nextConvId;
      historyState.lastSyncedAt = Date.now();
      if (convBadge) {
        convBadge.textContent = historyState.convId
          ? `${j.title || "当前会话"} (${historyState.convId.slice(0, 8)})`
          : "未检测到活动会话";
      }
      if (statusBadge) {
        statusBadge.classList.remove("ok", "warn");
        if (j.schemaStatus === "missing_transcript") {
          statusBadge.textContent = "缺失转录已降级";
          statusBadge.classList.add("warn");
        } else {
          statusBadge.textContent = `已同步 ${j.turnCount || 0} 轮`;
          statusBadge.classList.add("ok");
        }
      }
      renderHistoryCacheStats(j.cacheStats);
      if (historyState.query || historyState.evidenceType !== "all" || historyState.pinnedOnly || historyState.scope === "project") {
        await runHistorySearch();
      } else {
        historyState.scopeInfo = { scopeUsed: "session", scopeFallback: false, projectLabel: "", sessionCount: 1 };
        historyState.items = Array.isArray(j.items) ? j.items : [];
        renderHistoryList(j.elapsedMs);
      }
      refreshPackPreview();
    } catch {
      showToast("读取历史目录失败");
    }
  }

  async function runHistorySearch() {
    if (!historyState.convId) {
      renderHistoryList(0);
      return;
    }
    try {
      const qs = new URLSearchParams({
        conversationId: historyState.convId,
        q: historyState.query,
        type: historyState.evidenceType,
        pinnedOnly: historyState.pinnedOnly ? "1" : "0",
        scope: historyState.crossSessionEnabled ? historyState.scope : "session",
        limit: "80"
      });
      const r = await apiFetch(`/api/suite-history/search?${qs.toString()}`, { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      if (handleAccountEpochCheck(j)) return;

      historyState.crossSessionEnabled = Boolean(j.crossSessionEnabled);
      if (!historyState.crossSessionEnabled) historyState.scope = "session";
      syncCrossScopeControls();
      historyState.scopeInfo = {
        scopeUsed: j.scopeUsed || "session",
        scopeFallback: Boolean(j.scopeFallback),
        projectLabel: j.projectLabel || "",
        sessionCount: j.sessionCount || 1
      };
      historyState.items = Array.isArray(j.items) ? j.items : [];
      renderHistoryList(j.elapsedMs);
    } catch {}
  }

  onHistoryTabActivated = () => {
    loadHistoryOverview(false);
  };

  document.getElementById("nb-hist-scope-seg")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-scope]");
    if (!btn) return;
    const sc = btn.dataset.scope || "session";
    if (sc === historyState.scope) return;
    const wantCross = sc === "project";
    try {
      const r = await apiFetch("/api/suite-history/prefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crossSessionEnabled: wantCross })
      });
      const j = await r.json();
      if (j.ok) {
        historyState.crossSessionEnabled = Boolean(j.crossSessionEnabled);
        historyState.scope = wantCross && historyState.crossSessionEnabled ? "project" : "session";
        syncCrossScopeControls();
        showToast(historyState.scope === "project"
          ? "已切换至同项目历史（仅匹配同工作区，切号自动清空）"
          : "已切回当前会话视图");
        await runHistorySearch();
      }
    } catch {
      showToast("切换检索范围失败");
    }
  });

  document.getElementById("nb-btn-hist-toggle-all-days")?.addEventListener("click", (e) => {
    const mode = e.currentTarget?.dataset?.mode === "expand" ? "expand" : "collapse";
    const expand = mode === "expand";
    for (const it of historyState.items || []) {
      const dm = getHistDayMeta(it.createdAtMs);
      historyState.dayExpandOverrides.set(dm.key, expand);
    }
    renderHistoryList();
  });

  document.getElementById("nb-btn-hist-smart-pick")?.addEventListener("click", async () => {
    const pool = Array.isArray(historyState.items) ? historyState.items : [];
    if (!pool.length) return showToast("当前列表暂无可选轮次");
    const evWeight = { tool_verified: 40, user_confirm: 35, tool_called: 15, assistant_note: 5 };
    const scored = pool
      .map((it) => ({
        it,
        score: (it.pinned ? 100 : 0) + (evWeight[it.primaryEvidence] || 0) + (Number(it.turnIndex) || 0) * 0.001
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    historyState.selected.clear();
    for (const { it } of scored) {
      historyState.selected.set(turnKey(it.conversationId, it.turnIndex), {
        conversationId: it.conversationId,
        turnIndex: it.turnIndex
      });
    }
    historyState.packPreviewOpen = true;
    renderHistoryList();
    await refreshPackPreview();
    const stat = historyState.packResult;
    if (stat?.ok) {
      showToast(`✨ 已精选 ${stat.itemCount} 条关键证据（${stat.utf8Bytes} B）并展开预览`);
    }
  });

  document.getElementById("nb-btn-hist-sync")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      await loadHistoryOverview(true);
      showToast("已完成增量索引同步");
    }, { loadingLabel: "同步中..." });
  });

  document.getElementById("nb-btn-hist-rebuild")?.addEventListener("click", async (e) => {
    await withButtonSpinner(e.currentTarget, async () => {
      historyState.detailCache.clear();
      historyState.verifyCache.clear();
      historyState.expanded.clear();
      const convId = historyState.convId || await resolveCurrentConversationId();
      await apiFetch("/api/suite-history/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId })
      });
      await loadHistoryOverview(false);
      showToast("已重建当前会话本地历史索引（已保留 ★ 收藏）");
    }, { loadingLabel: "重建中..." });
  });

  document.getElementById("nb-hist-search")?.addEventListener("input", (e) => {
    historyState.query = String(e.target.value || "").trim();
    clearTimeout(historyState.searchTimer);
    historyState.searchTimer = setTimeout(() => {
      runHistorySearch();
    }, 180);
  });

  document.getElementById("nb-hist-ev-seg")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-ev]");
    if (!btn) return;
    historyState.evidenceType = btn.dataset.ev || "all";
    document.querySelectorAll("#nb-hist-ev-seg button").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    runHistorySearch();
  });

  document.getElementById("nb-btn-hist-pinned-only")?.addEventListener("click", (e) => {
    historyState.pinnedOnly = !historyState.pinnedOnly;
    const btn = e.currentTarget;
    btn.classList.toggle("primary", historyState.pinnedOnly);
    btn.classList.toggle("ghost", !historyState.pinnedOnly);
    runHistorySearch();
  });

  document.getElementById("nb-btn-hist-pack-preview")?.addEventListener("click", () => {
    historyState.packPreviewOpen = !historyState.packPreviewOpen;
    refreshPackPreview();
  });

  document.getElementById("nb-btn-hist-pack-close")?.addEventListener("click", () => {
    historyState.packPreviewOpen = false;
    const prevWrap = document.getElementById("nb-hist-pack-preview");
    if (prevWrap) prevWrap.style.display = "none";
  });

  document.getElementById("nb-btn-hist-pack-clear")?.addEventListener("click", () => {
    historyState.selected.clear();
    refreshPackPreview();
    renderHistoryList();
  });

  document.getElementById("nb-btn-hist-pack-copy")?.addEventListener("click", async () => {
    if (!historyState.packResult) await refreshPackPreview();
    const pack = historyState.packResult;
    if (!pack?.text) return showToast("请先勾选至少 1 条轮次记录");
    try {
      await navigator.clipboard.writeText(pack.text);
      const driftTip = pack.driftSummary?.hasDrift ? "（含待复核/缺失提醒）" : "";
      showToast(`已复制稳定前缀包：${pack.itemCount} 条 · ${pack.utf8Bytes}B${driftTip}`);
    } catch {
      historyState.packPreviewOpen = true;
      refreshPackPreview();
      showToast("剪贴板写入受限，已展开预览供手动复制");
    }
  });

  document.getElementById("nb-history-list")?.addEventListener("click", async (e) => {
    const stopEl = e.target.closest('[data-action="stop-prop"]');
    if (stopEl && e.target.tagName !== "INPUT") {
      e.stopPropagation();
      return;
    }

    const actBtn = e.target.closest("[data-action]");
    if (!actBtn) return;
    const action = actBtn.dataset.action;
    if (action === "toggle-day") {
      e.stopPropagation();
      const dayKey = actBtn.dataset.day || "";
      if (!dayKey) return;
      const groupEl = actBtn.closest(".nb-hist-day-group");
      const currentlyOpen = groupEl ? groupEl.classList.contains("is-open") : true;
      historyState.dayExpandOverrides.set(dayKey, !currentlyOpen);
      renderHistoryList();
      return;
    }
    const turnIndex = Number(actBtn.dataset.turn);
    const targetConv = actBtn.dataset.conv || historyState.convId;
    const item = (historyState.items || []).find((x) => x.conversationId === targetConv && x.turnIndex === turnIndex);
    if (!item) return;
    const tKey = turnKey(item.conversationId, item.turnIndex);

    if (action === "select-nav-turn") {
      const dm = getHistDayMeta(item.createdAtMs);
      historyState.activeTurnKey = tKey;
      historyState.activeDayKey = dm.key;
      historyState.programmaticScrollUntil = Date.now() + 700;
      renderHistoryList();
      try {
        apiFetch("/api/suite-history/day-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: item.conversationId,
            activeDayKey: dm.key,
            activeTurnIndex: item.turnIndex,
            source: "hub"
          })
        });
        const r = await apiFetch("/api/suite-history/navigate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: item.conversationId,
            turnIndex: item.turnIndex,
            keyword: item.displayTitle || item.title,
            lineStart: item.lineStart,
            lineEnd: item.lineEnd
          })
        });
        const j = await r.json();
        if (!j.ok) showToast(`定位失败：${j.error || ""}`);
      } catch {
        showToast("发送定位指令失败");
      }
      return;
    }

    if (action === "toggle-pack") {
      e.stopPropagation();
      const willPick = !historyState.selected.has(tKey);
      if (willPick) {
        if (historyState.selected.size >= 3) {
          showToast("稳定前缀包默认上限 3 条（≤1,200B），可先移出一条再选");
          return;
        }
        historyState.selected.set(tKey, { conversationId: item.conversationId, turnIndex: item.turnIndex });
      } else {
        historyState.selected.delete(tKey);
      }
      renderHistoryList();
      refreshPackPreview();
      return;
    }

    if (action === "pin-turn") {
      e.stopPropagation();
      try {
        const r = await apiFetch("/api/suite-history/pin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: item.conversationId,
            turnIndex: item.turnIndex,
            pinned: !item.pinned
          })
        });
        const j = await r.json();
        if (j.ok) {
          showToast(j.pinned ? `★ 已收藏 Turn #${item.turnIndex}` : `已取消收藏 Turn #${item.turnIndex}`);
          await runHistorySearch();
        }
      } catch {
        showToast("更新收藏状态失败");
      }
      return;
    }

    if (action === "nav-turn") {
      e.stopPropagation();
      try {
        const r = await apiFetch("/api/suite-history/navigate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: item.conversationId,
            turnIndex: item.turnIndex,
            keyword: item.displayTitle || item.title,
            lineStart: item.lineStart,
            lineEnd: item.lineEnd
          })
        });
        const j = await r.json();
        showToast(j.ok ? `已发送定位指令到会话 Turn #${item.turnIndex}` : `定位失败：${j.error || ""}`);
      } catch {
        showToast("发送定位指令失败");
      }
      return;
    }

    if (action === "copy-turn") {
      e.stopPropagation();
      try {
        const r = await apiFetch("/api/suite-history/pack", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: historyState.convId || item.conversationId,
            selections: [{ conversationId: item.conversationId, turnIndex: item.turnIndex }],
            maxItems: 1,
            maxBytes: 1200
          })
        });
        const j = await r.json();
        if (j.ok && j.text) {
          await navigator.clipboard.writeText(j.text);
          showToast(`已复制 Turn #${item.turnIndex} 核验摘录 (${j.utf8Bytes}B)`);
          return;
        }
      } catch {}
      showToast("剪贴板写入受限，请勾选后点「预览摘录」复制");
      return;
    }

    if (action === "toggle-turn") {
      e.stopPropagation();
      if (historyState.expanded.has(tKey)) {
        historyState.expanded.delete(tKey);
        renderHistoryList();
        return;
      }
      historyState.expanded.add(tKey);
      renderHistoryList();
      const qs = new URLSearchParams({
        conversationId: item.conversationId,
        turnIndex: String(turnIndex)
      });
      await Promise.all([
        !historyState.detailCache.has(tKey)
          ? apiFetch(`/api/suite-history/turn?${qs.toString()}`, { method: "GET" })
              .then((r) => (r.ok ? r.json() : null))
              .then((j) => { if (j?.ok) historyState.detailCache.set(tKey, j); })
              .catch(() => {})
          : Promise.resolve(),
        apiFetch(`/api/suite-history/verify?${qs.toString()}`, { method: "GET" })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => { if (j?.ok) historyState.verifyCache.set(tKey, j); })
          .catch(() => {})
      ]);
      renderHistoryList();
    }
  });

  async function pollHistoryDaySync() {
    if (document.hidden) return;
    try {
      const r = await apiFetch("/api/suite-history/day-sync", { method: "GET" });
      if (!r.ok) return;
      const j = await r.json();
      const st = j?.state;
      if (!st || !st.seq) return;

      if (st.jumpSeq > historyState.lastSeenJumpSeq && st.jumpDayKey) {
        historyState.lastSeenJumpSeq = st.jumpSeq;
        historyState.lastSeenSyncSeq = st.seq;
        lsSet("nb.panel.tab", "history");
        activateTab("history");
        if (!historyState.items.length || (st.conversationId && historyState.convId !== st.conversationId)) {
          await loadHistoryOverview(false);
        }
        historyState.dayExpandOverrides.set(st.jumpDayKey, true);
        historyState.activeDayKey = st.jumpDayKey;
        historyState.programmaticScrollUntil = Date.now() + 900;
        renderHistoryList();
        const grp = document.querySelector(`#nb-history-list .nb-hist-day-group[data-day="${CSS.escape(st.jumpDayKey)}"]`);
        if (grp) {
          grp.scrollIntoView({ behavior: "smooth", block: "start" });
          grp.classList.add("is-flash");
          setTimeout(() => grp.classList.remove("is-flash"), 950);
        }
        return;
      }

      if (st.seq > historyState.lastSeenSyncSeq) {
        historyState.lastSeenSyncSeq = st.seq;
        if (st.source !== "hub" && st.activeDayKey && Date.now() > historyState.programmaticScrollUntil) {
          if (st.activeDayKey !== historyState.activeDayKey) {
            historyState.activeDayKey = st.activeDayKey;
            document.querySelectorAll("#nb-history-list .nb-hist-day-group").forEach((el) => {
              el.classList.toggle("is-active", el.dataset.day === st.activeDayKey);
            });
          }
        }
      }
    } catch {}
  }

  let hubDayScrollTimer = null;
  window.addEventListener("scroll", () => {
    if (!views.history?.classList.contains("active")) return;
    if (Date.now() <= historyState.programmaticScrollUntil) return;
    if (hubDayScrollTimer) return;
    hubDayScrollTimer = setTimeout(() => {
      hubDayScrollTimer = null;
      if (Date.now() <= historyState.programmaticScrollUntil) return;
      const groups = Array.from(document.querySelectorAll("#nb-history-list .nb-hist-day-group"));
      if (!groups.length) return;
      let picked = "";
      for (const grp of groups) {
        const rect = grp.getBoundingClientRect();
        if (rect.height <= 0) continue;
        if (rect.top <= 180 && rect.bottom > 64) {
          picked = grp.dataset.day || "";
          break;
        }
      }
      if (!picked) {
        const firstVis = groups.find((g) => g.getBoundingClientRect().bottom > 64);
        picked = firstVis?.dataset.day || "";
      }
      if (picked && picked !== historyState.activeDayKey) {
        historyState.activeDayKey = picked;
        groups.forEach((el) => el.classList.toggle("is-active", el.dataset.day === picked));
        apiFetch("/api/suite-history/day-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: historyState.convId,
            activeDayKey: picked,
            source: "hub"
          })
        }).catch(() => {});
      }
    }, 150);
  }, { passive: true });

  let daySyncPollTimer = 0;
  function scheduleHistoryDaySync() {
    clearTimeout(daySyncPollTimer);
    if (document.hidden) return;
    const delay = views.history?.classList.contains("active") ? 1500 : 4000;
    daySyncPollTimer = setTimeout(async () => {
      await pollHistoryDaySync();
      scheduleHistoryDaySync();
    }, delay);
  }
  pollHistoryDaySync().finally(scheduleHistoryDaySync);

  // 轻量省电调度：面板失焦、隐藏或无操作 15s 时暂停旋转 Logo 动画
  (function initDashboardFxIdleGovernor() {
    let idleTimer = 0;
    let lastMoveTs = 0;
    const setIdle = (idle) => {
      if (idle) document.documentElement.dataset.nbFxIdle = "1";
      else delete document.documentElement.dataset.nbFxIdle;
    };
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => setIdle(true), 15000);
    };
    const onActive = () => {
      if (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus())) {
        setIdle(true);
        return;
      }
      setIdle(false);
      armIdle();
    };
    const onVis = () => {
      if (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus())) {
        clearTimeout(idleTimer);
        setIdle(true);
      } else {
        onActive();
        if (activePanelTab === "cockpit") refreshQuota(false);
        pollHistoryDaySync().finally(scheduleHistoryDaySync);
      }
    };
    window.addEventListener("pointerdown", onActive, { passive: true });
    window.addEventListener("keydown", onActive, { passive: true });
    window.addEventListener("wheel", onActive, { passive: true });
    window.addEventListener("pointermove", () => {
      const now = Date.now();
      if (now - lastMoveTs < 1000) return;
      lastMoveTs = now;
      onActive();
    }, { passive: true });
    window.addEventListener("focus", onVis, { passive: true });
    window.addEventListener("blur", onVis, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    onVis();
  })();

  // 初始化加载与定时刷新
  (async () => {
    try {
      const r = await apiFetch("/api/suite-account-prefs", { method: "GET" });
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) {
          maskAccountsState = Boolean(j.maskAccounts);
          lsSet("nb.analytics.maskAccounts", maskAccountsState ? "1" : "0");
          syncMaskAccountsBtn();
          accountPrefs = {
            hideUntracked: Boolean(j.hideUntracked),
            assignUntrackedTo: typeof j.assignUntrackedTo === "string" ? j.assignUntrackedTo : "",
            heatmapDays: normalizeHeatmapDays(j.heatmapDays),
            maskAccounts: maskAccountsState,
            accountViewMode: normalizeAccountViewMode(j.accountViewMode)
          };
          refreshQuota(false);
          syncAutoSwitch();
        }
      }
    } catch {}
    await loadCloudDbState();
    refreshTelemetry(false);
  })();
  refreshStatus();
  {
    const cancelQuotaSkel = scheduleDelayedSkeleton(document.getElementById("nb-quota-grid"), SKEL_QUOTA_HTML, 300);
    refreshQuota().finally(cancelQuotaSkel);
    const cancelAcctSkel = scheduleDelayedSkeleton(document.getElementById("nb-as-order-list"), SKEL_ACCOUNT_HTML, 300);
    syncAutoSwitch().finally(cancelAcctSkel);
  }
  loadStudioConfig();
  syncSystemCenter();
  renderTpsMonitorSection();
  bindDataTooltips(document.body);

  // ===== GPT / 星海流光聚焦启动与切号动画 + 5 款 4K 精选与无限量本地/文件夹壁纸库 =====
  let splashState = {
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
  const DASH_CARD_TRANS_LS_KEY = "__nb_host_bg_card_transparency_v1";
  function clampDashCardTrans(val) {
    if (val === null || val === undefined || val === "") return 56;
    const n = Number(val);
    if (!Number.isFinite(n)) return 56;
    return Math.max(0, Math.min(100, Math.round(n)));
  }
  function readDashCardTransFallback() {
    try {
      const raw = localStorage.getItem(DASH_CARD_TRANS_LS_KEY);
      if (raw !== null && raw !== "") return clampDashCardTrans(raw);
    } catch {}
    return 56;
  }
  function writeDashCardTransFallback(val) {
    try { localStorage.setItem(DASH_CARD_TRANS_LS_KEY, String(clampDashCardTrans(val))); } catch {}
  }
  function applyDashCardTransparencyVars(rootEl, cardTrans) {
    if (!rootEl) return 56;
    const t = clampDashCardTrans(cardTrans);
    const baseA = Number(((100 - t) / 100).toFixed(3));
    const hiA = Number(Math.min(1, baseA * 1.10).toFixed(3));
    const lightA = Number(Math.min(0.98, baseA * 1.30).toFixed(3));
    const lightHiA = Number(Math.min(0.98, baseA * 1.36).toFixed(3));
    rootEl.style.setProperty("--nb-dash-card-alpha", String(baseA));
    rootEl.style.setProperty("--nb-dash-card-alpha-hi", String(hiA));
    rootEl.style.setProperty("--nb-dash-card-alpha-light", String(lightA));
    rootEl.style.setProperty("--nb-dash-card-alpha-light-hi", String(lightHiA));
    return t;
  }
  function mergeSplashStateFromServer(cfg) {
    if (!cfg || typeof cfg !== "object") return cfg;
    const rawCt = cfg.hostBgCardTransparency;
    const hasCt = rawCt !== undefined && rawCt !== null && rawCt !== "" && Number.isFinite(Number(rawCt));
    const ct = hasCt ? clampDashCardTrans(rawCt) : readDashCardTransFallback();
    if (hasCt) writeDashCardTransFallback(ct);
    return { ...cfg, hostBgCardTransparency: ct };
  }
  let splashBuiltins = [];
  let splashCustomFolderFilter = "__all__";
  let splashCustomSearchQuery = "";
  let splashMaxBytes = 32 * 1024 * 1024;
  let splashMaxWallpapers = 0; // 0 表示不限制张数
  const SPLASH_THUMB_LRU_MAX = 120;
  const splashThumbCache = new Map(); // 5 款内置精选常驻缓存
  const splashCustomThumbLru = new Map(); // 自定义图库有界 LRU（最多 120 条 Blob URL）
  const splashThumbObservers = new Map(); // 按容器独立管理 IntersectionObserver
  let dashBgToken = 0;
  let dashBgAppliedWpId = "";
  let dashBgCustomObjectUrl = "";

  function getCachedThumbUrl(id, isBuiltin) {
    if (!id) return "";
    if (isBuiltin) return splashThumbCache.get(id) || "";
    if (!splashCustomThumbLru.has(id)) return "";
    const u = splashCustomThumbLru.get(id);
    // LRU touch：移至 Map 尾部
    splashCustomThumbLru.delete(id);
    splashCustomThumbLru.set(id, u);
    return u;
  }

  function putCachedThumbUrl(id, url, isBuiltin) {
    if (!id || !url) return;
    if (isBuiltin) {
      splashThumbCache.set(id, url);
      return;
    }
    if (splashCustomThumbLru.has(id)) {
      const old = splashCustomThumbLru.get(id);
      if (old && old !== url) {
        try { URL.revokeObjectURL(old); } catch {}
      }
      splashCustomThumbLru.delete(id);
    }
    splashCustomThumbLru.set(id, url);
    while (splashCustomThumbLru.size > SPLASH_THUMB_LRU_MAX) {
      let evictKey = "";
      for (const k of splashCustomThumbLru.keys()) {
        if (k !== splashState.activeWallpaperId) {
          evictKey = k;
          break;
        }
      }
      if (!evictKey) break;
      const oldUrl = splashCustomThumbLru.get(evictKey);
      splashCustomThumbLru.delete(evictKey);
      if (oldUrl) {
        setTimeout(() => { try { URL.revokeObjectURL(oldUrl); } catch {} }, 1200);
      }
    }
  }

  function disconnectSplashThumbObserver(containerEl) {
    if (!containerEl) return;
    const obs = splashThumbObservers.get(containerEl);
    if (obs) {
      try { obs.disconnect(); } catch {}
      splashThumbObservers.delete(containerEl);
    }
  }

  function pruneStaleCustomThumbs(validIds) {
    for (const [k, url] of Array.from(splashCustomThumbLru.entries())) {
      if (!validIds.has(k)) {
        splashCustomThumbLru.delete(k);
        if (url) {
          try { URL.revokeObjectURL(url); } catch {}
        }
      }
    }
  }

  function formatSplashBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${n} B`;
  }

  function loadSplashThumbIntoImg(imgEl, isBuiltin) {
    if (!imgEl || !imgEl.isConnected) return;
    const id = imgEl.getAttribute("data-thumb-id");
    if (!id || imgEl.dataset.thumbLoaded === "1" || imgEl.dataset.thumbLoading === "1") return;
    const cached = getCachedThumbUrl(id, isBuiltin);
    if (cached) {
      imgEl.src = cached;
      imgEl.dataset.thumbLoaded = "1";
      return;
    }
    imgEl.dataset.thumbLoading = "1";
    const mediaUrl = `/api/suite-splash/media?id=${encodeURIComponent(id)}`;
    apiFetch(mediaUrl, { method: "GET" })
      .then((res) => (res && res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob) return;
        try {
          const objUrl = URL.createObjectURL(blob);
          putCachedThumbUrl(id, objUrl, isBuiltin);
          if (imgEl.isConnected) {
            imgEl.src = objUrl;
            imgEl.dataset.thumbLoaded = "1";
          }
        } catch {
          if (imgEl.isConnected) {
            imgEl.src = mediaUrl;
            imgEl.dataset.thumbLoaded = "1";
          }
        }
      })
      .catch(() => {
        if (imgEl.isConnected) imgEl.src = mediaUrl;
      })
      .finally(() => {
        delete imgEl.dataset.thumbLoading;
      });
  }

  function attachSplashThumbLoader(containerEl, isBuiltin = false) {
    if (!containerEl) return;
    disconnectSplashThumbObserver(containerEl);
    const imgs = Array.from(containerEl.querySelectorAll("img[data-thumb-id]"));
    if (imgs.length === 0) return;
    if (isBuiltin || typeof IntersectionObserver !== "function") {
      imgs.forEach((imgEl) => loadSplashThumbIntoImg(imgEl, isBuiltin));
      return;
    }
    const pending = [];
    for (const imgEl of imgs) {
      const id = imgEl.getAttribute("data-thumb-id");
      const cached = getCachedThumbUrl(id, false);
      if (cached) {
        imgEl.src = cached;
        imgEl.dataset.thumbLoaded = "1";
      } else {
        pending.push(imgEl);
      }
    }
    if (pending.length === 0) return;
    const isScrollable = containerEl.scrollHeight > containerEl.clientHeight + 8 || containerEl.classList.contains("is-many") || containerEl.classList.contains("nb-splash-wide-gallery");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const target = entry.target;
          observer.unobserve(target);
          loadSplashThumbIntoImg(target, false);
        }
      },
      { root: isScrollable ? containerEl : null, rootMargin: "280px 0px" }
    );
    splashThumbObservers.set(containerEl, observer);
    pending.forEach((imgEl) => observer.observe(imgEl));
  }

  function bindGalleryWheelContain(el) {
    if (!el || el.dataset.wheelBound === "1") return;
    el.dataset.wheelBound = "1";
    el.addEventListener("wheel", (e) => {
      if (e.ctrlKey) return;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll <= 1) return;
      let dy = Number(e.deltaY) || 0;
      if (dy === 0) return;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= el.clientHeight;
      const cur = el.scrollTop;
      const next = cur + dy;
      if ((dy < 0 && next <= 0) || (dy > 0 && next >= maxScroll - 1)) {
        el.scrollTop = dy < 0 ? 0 : maxScroll;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
    }, { passive: false });
  }

  function syncShellWideGallery() {
    const shell = document.querySelector(".nb-shell");
    if (!shell) return;
    const count = Array.isArray(splashState.wallpapers) ? splashState.wallpapers.length : 0;
    shell.classList.toggle("is-wide-gallery", activePanelTab === "studio" && count > 8);
  }

  function getCustomFolderKey(item) {
    if (item && item.sourceType === "linked") {
      return String(item.folderLabel || "文件夹").trim() || "文件夹";
    }
    return "__uploaded__";
  }

  function computeCustomWallpaperGroups(wallpapers) {
    const counts = new Map();
    let hasLinked = false;
    let hasUploaded = false;
    for (const w of wallpapers) {
      const k = getCustomFolderKey(w);
      if (k === "__uploaded__") hasUploaded = true;
      else hasLinked = true;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const entries = Array.from(counts.entries()).sort((a, b) => {
      if (a[0] === "__uploaded__") return 1;
      if (b[0] === "__uploaded__") return -1;
      return a[0].localeCompare(b[0], "zh-CN", { numeric: true });
    });
    return { entries, hasLinked, hasUploaded };
  }

  function filterCustomWallpapers(wallpapers) {
    const qTerms = String(splashCustomSearchQuery || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    return wallpapers.filter((w) => {
      if (splashCustomFolderFilter !== "__all__" && getCustomFolderKey(w) !== splashCustomFolderFilter) {
        return false;
      }
      if (qTerms.length === 0) return true;
      const hay = `${w.name || ""} ${w.folderLabel || ""} ${w.ext || ""}`.toLowerCase();
      return qTerms.every((t) => hay.includes(t));
    });
  }

  function renderCustomFolderPills(segEl, wallpapers) {
    if (!segEl) return;
    const { entries, hasLinked } = computeCustomWallpaperGroups(wallpapers);
    if (!hasLinked && entries.length <= 1) {
      segEl.style.display = "none";
      segEl.innerHTML = "";
      return;
    }
    if (splashCustomFolderFilter !== "__all__" && !entries.some(([k]) => k === splashCustomFolderFilter)) {
      splashCustomFolderFilter = "__all__";
    }
    segEl.style.display = "";
    const btns = [
      `<button type="button" data-folder="__all__" class="${splashCustomFolderFilter === "__all__" ? "active" : ""}">全部 (${wallpapers.length})</button>`
    ];
    for (const [k, cnt] of entries) {
      const label = k === "__uploaded__" ? "手动上传" : k;
      btns.push(`<button type="button" data-folder="${esc(k)}" class="${splashCustomFolderFilter === k ? "active" : ""}">${esc(label)} (${cnt})</button>`);
    }
    segEl.innerHTML = btns.join("");
    segEl.querySelectorAll("button[data-folder]").forEach((btn) => {
      btn.addEventListener("click", () => {
        splashCustomFolderFilter = btn.dataset.folder || "__all__";
        renderSplashCustomViews();
      });
    });
  }

  function renderCustomWallpaperGrid(containerEl, filtered, totalCount, builtinsCount) {
    if (!containerEl) return;
    if (totalCount === 0) {
      disconnectSplashThumbObserver(containerEl);
      containerEl.innerHTML = `<div class="nb-splash-gallery-empty">暂无自定义壁纸，可直接使用上方 ${builtinsCount} 款默认 4K 精选壁纸，或点击「📁 选择文件夹」/「选择图片」导入本地图库。</div>`;
      return;
    }
    if (filtered.length === 0) {
      disconnectSplashThumbObserver(containerEl);
      containerEl.innerHTML = `<div class="nb-splash-gallery-empty">当前筛选条件下暂无匹配壁纸，请切换子文件夹或清空搜索词。</div>`;
      return;
    }

    containerEl.innerHTML = filtered
      .map((item) => {
        const isActive = item.id === splashState.activeWallpaperId;
        const isLinked = item.sourceType === "linked";
        const extLabel = String(item.ext || "").replace(/^\./, "").toUpperCase() || "IMG";
        const tagHtml = isLinked && item.folderLabel
          ? `<span class="nb-splash-folder-tag" title="${esc(item.sourcePath || item.folderLabel)}">📁 ${esc(item.folderLabel)}</span>`
          : `<span class="nb-splash-ext-tag">${esc(extLabel)}</span>`;
        const subText = isLinked
          ? `${formatSplashBytes(item.size)} · 直连`
          : formatSplashBytes(item.size);
        return `
          <div class="nb-splash-item ${isActive ? "is-active" : ""}" data-wp-id="${esc(item.id)}" role="button" tabindex="0" title="${esc(item.sourcePath || item.name)}">
            <div class="nb-splash-thumb-wrap">
              <img class="nb-splash-thumb" data-thumb-id="${esc(item.id)}" alt="${esc(item.name)}" loading="lazy" decoding="async" />
              ${tagHtml}
              ${isActive ? `<span class="nb-splash-active-tag">当前</span>` : ""}
            </div>
            <div class="nb-splash-item-meta">
              <div class="nb-splash-item-name">${esc(item.name)}</div>
              <div class="nb-splash-item-sub">${esc(subText)}</div>
            </div>
            <div class="nb-splash-item-actions">
              <button type="button" class="nb-mini-btn" data-wp-preview="${esc(item.id)}">预览</button>
              <button type="button" class="nb-mini-btn danger" data-wp-delete="${esc(item.id)}" title="${isLinked ? "仅从壁纸列表移除，绝不删除磁盘原文件" : "移除该自定义壁纸"}">移除</button>
            </div>
          </div>
        `;
      })
      .join("");

    attachSplashThumbLoader(containerEl, false);
    bindGalleryWheelContain(containerEl);

    containerEl.querySelectorAll(".nb-splash-item[data-wp-id]").forEach((card) => {
      card.addEventListener("click", (ev) => {
        if (ev.target?.closest?.("button")) return;
        const id = card.dataset.wpId;
        if (id && id !== splashState.activeWallpaperId) {
          saveSplashPatch({ activeWallpaperId: id }, "已切换当前启动与切号壁纸");
        }
      });
    });

    containerEl.querySelectorAll("button[data-wp-preview]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        triggerSplashPreview("startup", btn.dataset.wpPreview || "");
      });
    });

    containerEl.querySelectorAll("button[data-wp-delete]").forEach((btn) => {
      btn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.wpDelete;
        if (!id) return;
        if (btn.dataset.confirm !== "1") {
          btn.dataset.confirm = "1";
          btn.textContent = "确认移除?";
          setTimeout(() => {
            if (btn.isConnected && btn.dataset.confirm === "1") {
              delete btn.dataset.confirm;
              btn.textContent = "移除";
            }
          }, 2600);
          return;
        }
        btn.disabled = true;
        try {
          const r = await apiFetch("/api/suite-splash/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id })
          });
          const j = await r.json().catch(() => null);
          if (j && j.ok && j.config) {
            splashState = mergeSplashStateFromServer(j.config);
            if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
            renderSplashSection();
            showToast("已从壁纸列表移除（本地原文件未删除）");
          } else {
            showToast(`移除失败：${j?.error || "未知错误"}`);
          }
        } catch {
          showToast("移除壁纸请求失败");
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function renderSplashCustomViews() {
    const wallpapers = Array.isArray(splashState.wallpapers) ? splashState.wallpapers : [];
    const builtins = Array.isArray(splashBuiltins) ? splashBuiltins : [];
    const galleryEl = document.getElementById("nb-splash-gallery");
    const countBadgeEl = document.getElementById("nb-splash-count-badge");
    const toolbarEl = document.getElementById("nb-splash-custom-toolbar");
    const folderSegEl = document.getElementById("nb-splash-custom-folder-seg");
    const wideOpenBtn = document.getElementById("nb-btn-splash-wide-open");
    const rescanBtn = document.getElementById("nb-btn-splash-rescan-folders");
    const clearAllBtn = document.getElementById("nb-btn-splash-clear-all");

    const { entries, hasLinked } = computeCustomWallpaperGroups(wallpapers);
    const filtered = filterCustomWallpapers(wallpapers);
    const isFiltering = splashCustomFolderFilter !== "__all__" || Boolean(String(splashCustomSearchQuery || "").trim());

    if (countBadgeEl) {
      countBadgeEl.textContent = isFiltering
        ? `显示 ${filtered.length} / 共 ${wallpapers.length} 张`
        : `共 ${wallpapers.length} 张`;
    }
    if (wideOpenBtn) {
      wideOpenBtn.style.display = wallpapers.length > 0 ? "" : "none";
      wideOpenBtn.classList.toggle("primary", wallpapers.length > 8);
      wideOpenBtn.classList.toggle("ghost", wallpapers.length <= 8);
    }
    if (rescanBtn) rescanBtn.style.display = hasLinked ? "" : "none";
    if (clearAllBtn) clearAllBtn.style.display = wallpapers.length > 0 ? "" : "none";

    const showToolbar = wallpapers.length > 8 || (hasLinked && entries.length >= 2);
    if (toolbarEl) toolbarEl.style.display = showToolbar ? "flex" : "none";
    if (folderSegEl) renderCustomFolderPills(folderSegEl, wallpapers);

    if (galleryEl) {
      galleryEl.classList.toggle("is-many", wallpapers.length > 8);
      renderCustomWallpaperGrid(galleryEl, filtered, wallpapers.length, builtins.length);
    }

    syncShellWideGallery();

    // 同步宽屏图库弹窗（如当前已打开）
    const wideModal = document.getElementById("nb-splash-wide-modal");
    if (wideModal && wideModal.style.display !== "none") {
      const wideCountBadge = document.getElementById("nb-splash-wide-count-badge");
      const wideFolderSeg = document.getElementById("nb-splash-wide-folder-seg");
      const wideGalleryEl = document.getElementById("nb-splash-wide-gallery");
      if (wideCountBadge) {
        wideCountBadge.textContent = isFiltering
          ? `显示 ${filtered.length} / 共 ${wallpapers.length} 张`
          : `共 ${wallpapers.length} 张`;
      }
      if (wideFolderSeg) renderCustomFolderPills(wideFolderSeg, wallpapers);
      if (wideGalleryEl) {
        renderCustomWallpaperGrid(wideGalleryEl, filtered, wallpapers.length, builtins.length);
      }
    }
  }

  function renderSplashSection() {
    const enabledEl = document.getElementById("nb-splash-enabled");
    const onStartupEl = document.getElementById("nb-splash-on-startup");
    const onSwitchEl = document.getElementById("nb-splash-on-switch");
    const randomEl = document.getElementById("nb-splash-random");
    const dimEl = document.getElementById("nb-splash-dim");
    const dimValEl = document.getElementById("nb-splash-dim-val");
    const blurEl = document.getElementById("nb-splash-blur");
    const blurValEl = document.getElementById("nb-splash-blur-val");
    const badgeEl = document.getElementById("nb-splash-status-badge");
    const emptyAlertEl = document.getElementById("nb-splash-empty-alert");
    const bodyEl = document.getElementById("nb-splash-body");
    const builtinCountBadgeEl = document.getElementById("nb-splash-builtin-count-badge");
    const builtinGalleryEl = document.getElementById("nb-splash-builtin-gallery");

    const wallpapers = Array.isArray(splashState.wallpapers) ? splashState.wallpapers : [];
    const builtins = Array.isArray(splashBuiltins) ? splashBuiltins : [];
    const totalAvailable = wallpapers.length + builtins.length;
    pruneStaleCustomThumbs(new Set(wallpapers.map((w) => w.id)));

    if (enabledEl) enabledEl.checked = Boolean(splashState.enabled);
    if (onStartupEl) onStartupEl.checked = splashState.onStartup !== false;
    if (onSwitchEl) onSwitchEl.checked = splashState.onAccountSwitch !== false;
    if (randomEl) randomEl.checked = Boolean(splashState.randomOnTrigger);
    if (dimEl) dimEl.value = String(Number(splashState.overlayDim) || 0);
    if (dimValEl) dimValEl.textContent = `${Number(splashState.overlayDim) || 0}%`;
    if (blurEl) blurEl.value = String(Number(splashState.overlayBlur) || 0);
    if (blurValEl) blurValEl.textContent = `${Number(splashState.overlayBlur) || 0}px`;

    const curStyle = splashState.style === "classic" ? "classic" : "starlight";
    document.querySelectorAll("#nb-splash-style-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.style === curStyle);
    });
    document.querySelectorAll("#nb-splash-fit-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.fit === (splashState.fitMode === "contain" ? "contain" : "cover"));
    });
    const durStr = String(Number(splashState.durationMs) || 5000);
    document.querySelectorAll("#nb-splash-duration-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.duration === durStr);
    });

    // Antigravity 窗口壁纸背景（仅在开启启动动画总开关后显示）
    const hostBgRowEl = document.getElementById("nb-splash-hostbg-row");
    const hostBgEnabledEl = document.getElementById("nb-splash-hostbg-enabled");
    const hostBgControlsEl = document.getElementById("nb-splash-hostbg-controls");
    const hostBgStrengthEl = document.getElementById("nb-splash-hostbg-strength");
    const hostBgStrengthValEl = document.getElementById("nb-splash-hostbg-strength-val");
    const hostBgCardTransEl = document.getElementById("nb-splash-hostbg-card-transparency");
    const hostBgCardTransValEl = document.getElementById("nb-splash-hostbg-card-transparency-val");
    const hostBgBlurEl = document.getElementById("nb-splash-hostbg-blur");
    const hostBgBlurValEl = document.getElementById("nb-splash-hostbg-blur-val");

    const hostBgOn = Boolean(splashState.hostBgEnabled);
    const hostBgStrength = Math.max(10, Math.min(85, Number(splashState.hostBgStrength) || 35));
    const hostBgCardTrans = clampDashCardTrans(
      splashState.hostBgCardTransparency !== undefined ? splashState.hostBgCardTransparency : readDashCardTransFallback()
    );
    const hostBgBlur = Math.max(0, Math.min(24, Number(splashState.hostBgBlur) || 0));

    if (hostBgRowEl) hostBgRowEl.style.display = splashState.enabled ? "" : "none";
    if (hostBgEnabledEl) hostBgEnabledEl.checked = hostBgOn;
    if (hostBgControlsEl) hostBgControlsEl.style.display = hostBgOn ? "flex" : "none";
    if (hostBgStrengthEl) hostBgStrengthEl.value = String(hostBgStrength);
    if (hostBgStrengthValEl) hostBgStrengthValEl.textContent = `${hostBgStrength}%`;
    if (hostBgCardTransEl) hostBgCardTransEl.value = String(hostBgCardTrans);
    if (hostBgCardTransValEl) hostBgCardTransValEl.textContent = `${hostBgCardTrans}%`;
    if (hostBgBlurEl) hostBgBlurEl.value = String(hostBgBlur);
    if (hostBgBlurValEl) hostBgBlurValEl.textContent = `${hostBgBlur}px`;

    applyDashboardHostBgPreview(hostBgStrength, hostBgBlur, hostBgCardTrans);

    if (badgeEl) {
      if (!splashState.enabled) {
        badgeEl.textContent = "默认关闭 · 原生启动";
        badgeEl.className = "nb-badge";
      } else if (totalAvailable === 0) {
        badgeEl.textContent = "已开启 · 待添加壁纸";
        badgeEl.className = "nb-badge warn";
      } else {
        badgeEl.textContent = `已启用 · ${builtins.length} 默认${wallpapers.length > 0 ? ` + ${wallpapers.length} 自定义` : ""}`;
        badgeEl.className = "nb-badge ok";
      }
    }
    if (emptyAlertEl) {
      emptyAlertEl.style.display = splashState.enabled && totalAvailable === 0 ? "block" : "none";
    }
    if (bodyEl) {
      bodyEl.classList.toggle("is-dimmed", !splashState.enabled);
    }
    if (builtinCountBadgeEl) {
      builtinCountBadgeEl.textContent = `${builtins.length} 款`;
    }

    // 渲染 5 款默认精选 4K 壁纸
    if (builtinGalleryEl) {
      if (builtins.length === 0) {
        builtinGalleryEl.innerHTML = `<div class="nb-splash-gallery-empty">暂无内置默认壁纸。</div>`;
      } else {
        builtinGalleryEl.innerHTML = builtins
          .map((item) => {
            const isActive = item.id === splashState.activeWallpaperId;
            return `
              <div class="nb-splash-item ${isActive ? "is-active" : ""}" data-builtin-id="${esc(item.id)}" role="button" tabindex="0" style="--wp-accent:${esc(item.accent || "#8ab4f8")}" title="${esc(item.name)} — ${esc(item.tags || item.greeting || "")}">
                <div class="nb-splash-thumb-wrap">
                  <img class="nb-splash-thumb" data-thumb-id="${esc(item.id)}" alt="${esc(item.name)}" loading="lazy" decoding="async" />
                  <span class="nb-splash-cat-tag">${esc(item.categoryLabel || "精选")}</span>
                  ${isActive ? `<span class="nb-splash-active-tag">当前</span>` : ""}
                </div>
                <div class="nb-splash-item-meta">
                  <div class="nb-splash-item-name">${esc(item.name)}</div>
                  <div class="nb-splash-item-sub">${esc(item.tags || item.greeting || "")}</div>
                </div>
                <div class="nb-splash-item-actions">
                  <button type="button" class="nb-mini-btn" data-wp-preview="${esc(item.id)}">▶ 预览</button>
                </div>
              </div>
            `;
          })
          .join("");
        attachSplashThumbLoader(builtinGalleryEl, true);

        builtinGalleryEl.querySelectorAll(".nb-splash-item[data-builtin-id]").forEach((card) => {
          card.addEventListener("click", (ev) => {
            if (ev.target?.closest?.("button")) return;
            const id = card.dataset.builtinId;
            if (id && id !== splashState.activeWallpaperId) {
              saveSplashPatch({ activeWallpaperId: id }, "已切换当前启动与切号壁纸");
            }
          });
        });
        builtinGalleryEl.querySelectorAll("button[data-wp-preview]").forEach((btn) => {
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            triggerSplashPreview("startup", btn.dataset.wpPreview || "");
          });
        });
      }
    }

    // 渲染用户自定义图库（及联动宽屏弹窗）
    renderSplashCustomViews();
  }

  function openSplashWideModal() {
    const modal = document.getElementById("nb-splash-wide-modal");
    if (!modal) return;
    const wideSearch = document.getElementById("nb-splash-wide-search");
    if (wideSearch && wideSearch.value !== splashCustomSearchQuery) {
      wideSearch.value = splashCustomSearchQuery;
    }
    modal.style.display = "flex";
    syncModalScrollLock();
    renderSplashCustomViews();
  }

  function closeSplashWideModal() {
    const modal = document.getElementById("nb-splash-wide-modal");
    if (!modal) return;
    const wideGalleryEl = document.getElementById("nb-splash-wide-gallery");
    if (wideGalleryEl) disconnectSplashThumbObserver(wideGalleryEl);
    modal.style.display = "none";
    syncModalScrollLock();
  }

  async function pickAndImportSplashFolder(triggerBtn) {
    const run = async () => {
      try {
        const r = await apiFetch("/api/suite-splash/pick-folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setActive: true })
        });
        const j = await r.json().catch(() => null);
        if (!j || !j.ok) {
          showToast(j?.error || "导入文件夹失败，可直接在下方粘贴目录路径");
          return;
        }
        if (j.canceled) return;
        if (j.config) splashState = mergeSplashStateFromServer(j.config);
        if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
        splashCustomFolderFilter = "__all__";
        renderSplashSection();
        const added = Number(j.addedCount) || 0;
        const found = Number(j.totalFound) || 0;
        const dup = Number(j.skippedDupCount) || 0;
        if (added > 0) {
          showToast(`📁 已导入 ${added} 张照片（共扫描 ${found} 张${dup > 0 ? `，已跳过 ${dup} 张重复` : ""}）`);
        } else {
          showToast(`📁 文件夹已同步（共 ${found} 张，无新增照片）`);
        }
      } catch {
        showToast("打开文件夹选择器失败，可直接在路径框粘贴文件夹绝对路径");
      }
    };
    if (triggerBtn) {
      await withButtonSpinner(triggerBtn, run, { loadingLabel: "选择中..." });
    } else {
      await run();
    }
  }

  async function loadSplashConfig() {
    try {
      const r = await apiFetch("/api/suite-splash", { method: "GET" });
      if (!r || !r.ok) return;
      const j = await r.json().catch(() => null);
      if (j && j.ok && j.config) {
        splashState = mergeSplashStateFromServer(j.config);
        if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
        if (Number(j.maxFileBytes) > 0) splashMaxBytes = Number(j.maxFileBytes);
        if (Number.isFinite(Number(j.maxWallpapers))) splashMaxWallpapers = Math.max(0, Number(j.maxWallpapers));
        renderSplashSection();
      }
    } catch {}
  }

  async function saveSplashPatch(patch, toastMsg) {
    try {
      const r = await apiFetch("/api/suite-splash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      const j = await r.json().catch(() => null);
      if (j && j.ok && j.config) {
        splashState = mergeSplashStateFromServer(j.config);
        if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
        renderSplashSection();
        if (toastMsg) showToast(toastMsg);
        return true;
      }
      showToast(`保存失败：${j?.error || "未知错误"}`);
    } catch {
      showToast("保存启动动画配置失败");
    }
    return false;
  }

  async function triggerSplashPreview(kind, wallpaperId = "") {
    try {
      const r = await apiFetch("/api/suite-splash/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, wallpaperId })
      });
      const j = await r.json().catch(() => null);
      if (j && j.ok) {
        showToast(kind === "account-switch" ? "⇄ 已在主窗口播放切号动画预览" : "▶ 已在主窗口播放启动动画预览");
      } else {
        showToast(j?.error || "预览失败：请先以引力模式打开主窗口");
      }
    } catch {
      showToast("发送预览请求失败");
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片文件失败"));
      reader.readAsDataURL(file);
    });
  }

  async function uploadSplashFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;
    let successCount = 0;
    let lastError = "";
    for (const file of files) {
      if (file.size > splashMaxBytes) {
        lastError = `${file.name} 超过体积上限（最大 ${Math.round(splashMaxBytes / (1024 * 1024))} MB）`;
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const r = await apiFetch("/api/suite-splash/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: file.name,
            mime: file.type || "",
            dataBase64: dataUrl,
            setActive: true
          })
        });
        const j = await r.json().catch(() => null);
        if (j && j.ok && j.config) {
          splashState = mergeSplashStateFromServer(j.config);
          if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
          successCount++;
        } else {
          lastError = j?.error || `${file.name} 导入失败`;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : "读取文件失败";
      }
    }
    renderSplashSection();
    if (successCount > 0 && !lastError) {
      showToast(`✨ 已导入 ${successCount} 张自定义壁纸`);
    } else if (successCount > 0 && lastError) {
      showToast(`已导入 ${successCount} 张；部分失败：${lastError}`);
    } else if (lastError) {
      showToast(lastError);
    }
  }

  document.getElementById("nb-splash-enabled")?.addEventListener("change", async (e) => {
    const on = Boolean(e.currentTarget.checked);
    const hasWp = (Array.isArray(splashState.wallpapers) && splashState.wallpapers.length > 0) || splashBuiltins.length > 0;
    const msg = on
      ? (hasWp ? "✨ 已开启星海启动与切号动画" : "已开启启动动画：请选择或拖入本地 PNG / JPG / GIF 壁纸")
      : "已关闭启动与切号动画（恢复原生启动）";
    const ok = await saveSplashPatch({ enabled: on }, msg);
    if (ok && on && !hasWp) {
      document.getElementById("nb-splash-dropzone")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
  document.querySelectorAll("#nb-splash-style-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const style = btn.dataset.style === "classic" ? "classic" : "starlight";
      saveSplashPatch({ style }, style === "starlight" ? "✨ 已切换为星海流光聚焦（全彩丝滑过渡）" : "◎ 已切换为极简居中光环");
    });
  });

  let splashCustomSearchTimer = null;
  function handleCustomSearchInput(val, sourceId) {
    const nextVal = String(val || "");
    const otherId = sourceId === "nb-splash-wide-search" ? "nb-splash-custom-search" : "nb-splash-wide-search";
    const otherEl = document.getElementById(otherId);
    if (otherEl && otherEl.value !== nextVal) otherEl.value = nextVal;
    clearTimeout(splashCustomSearchTimer);
    splashCustomSearchTimer = setTimeout(() => {
      splashCustomSearchQuery = nextVal;
      renderSplashCustomViews();
    }, 120);
  }
  document.getElementById("nb-splash-custom-search")?.addEventListener("input", (e) => {
    handleCustomSearchInput(e.currentTarget.value, "nb-splash-custom-search");
  });
  document.getElementById("nb-splash-wide-search")?.addEventListener("input", (e) => {
    handleCustomSearchInput(e.currentTarget.value, "nb-splash-wide-search");
  });

  document.getElementById("nb-btn-splash-wide-open")?.addEventListener("click", openSplashWideModal);
  document.getElementById("nb-btn-close-splash-wide")?.addEventListener("click", closeSplashWideModal);
  document.getElementById("nb-btn-splash-wide-ok")?.addEventListener("click", closeSplashWideModal);
  document.getElementById("nb-splash-wide-modal")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "nb-splash-wide-modal") closeSplashWideModal();
  });
  document.getElementById("nb-splash-wide-modal")?.addEventListener("wheel", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !t.closest("#nb-splash-wide-gallery")) {
      e.preventDefault();
    }
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const wm = document.getElementById("nb-splash-wide-modal");
      if (wm && wm.style.display !== "none") closeSplashWideModal();
    }
  });

  document.getElementById("nb-btn-splash-pick-folder")?.addEventListener("click", (e) => {
    e.stopPropagation();
    pickAndImportSplashFolder(e.currentTarget);
  });
  document.getElementById("nb-btn-splash-wide-pick-folder")?.addEventListener("click", (e) => {
    pickAndImportSplashFolder(e.currentTarget);
  });
  document.getElementById("nb-btn-splash-rescan-folders")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const wallpapers = Array.isArray(splashState.wallpapers) ? splashState.wallpapers : [];
    const roots = Array.from(new Set(wallpapers.filter((w) => w.sourceType === "linked" && w.folderRoot).map((w) => w.folderRoot)));
    if (roots.length === 0) {
      showToast("当前没有可重新扫描的直连文件夹");
      return;
    }
    await withButtonSpinner(btn, async () => {
      let totalAdded = 0;
      let totalFound = 0;
      for (const folderPath of roots) {
        try {
          const r = await apiFetch("/api/suite-splash/import-folder", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folderPath, setActive: false })
          });
          const j = await r.json().catch(() => null);
          if (j && j.ok) {
            if (j.config) splashState = mergeSplashStateFromServer(j.config);
            if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
            totalAdded += Number(j.addedCount) || 0;
            totalFound += Number(j.totalFound) || 0;
          }
        } catch {}
      }
      renderSplashSection();
      showToast(totalAdded > 0 ? `↻ 重扫完成：新增 ${totalAdded} 张（共 ${totalFound} 张）` : `↻ 重扫完成：已同步全部 ${totalFound} 张照片`);
    }, { loadingLabel: "扫描中..." });
  });
  document.getElementById("nb-btn-splash-clear-all")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1";
      btn.textContent = "确认清空列表?";
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === "1") {
          delete btn.dataset.confirm;
          btn.textContent = "清空全部";
        }
      }, 3200);
      return;
    }
    delete btn.dataset.confirm;
    btn.textContent = "清空全部";
    await withButtonSpinner(btn, async () => {
      try {
        const r = await apiFetch("/api/suite-splash/clear", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope: "all" })
        });
        const j = await r.json().catch(() => null);
        if (j && j.ok && j.config) {
          splashState = mergeSplashStateFromServer(j.config);
          if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
          splashCustomFolderFilter = "__all__";
          splashCustomSearchQuery = "";
          const s1 = document.getElementById("nb-splash-custom-search");
          const s2 = document.getElementById("nb-splash-wide-search");
          if (s1) s1.value = "";
          if (s2) s2.value = "";
          renderSplashSection();
          showToast(`已清空 ${Number(j.removedCount) || 0} 条壁纸索引（本地文件夹原图未删除）`);
        } else {
          showToast(`清空失败：${j?.error || "未知错误"}`);
        }
      } catch {
        showToast("清空自定义壁纸请求失败");
      }
    }, { loadingLabel: "清空中..." });
  });
  document.getElementById("nb-splash-on-startup")?.addEventListener("change", (e) => {
    saveSplashPatch({ onStartup: Boolean(e.currentTarget.checked) }, e.currentTarget.checked ? "已开启启动动画" : "已关闭启动动画");
  });
  document.getElementById("nb-splash-on-switch")?.addEventListener("change", (e) => {
    saveSplashPatch({ onAccountSwitch: Boolean(e.currentTarget.checked) }, e.currentTarget.checked ? "已开启切号过渡动画" : "已关闭切号过渡动画");
  });
  document.getElementById("nb-splash-hostbg-enabled")?.addEventListener("change", (e) => {
    const on = Boolean(e.currentTarget.checked);
    saveSplashPatch({ hostBgEnabled: on, hostBgMode: "wallpaper" }, on ? "🖼 已开启壁纸设为窗口背景" : "已恢复 Antigravity 预设/原生背景");
  });

  function revokeDashBgCustomUrl() {
    if (dashBgCustomObjectUrl) {
      try { URL.revokeObjectURL(dashBgCustomObjectUrl); } catch {}
      dashBgCustomObjectUrl = "";
    }
  }

  function clearDashboardHostBgPreview() {
    dashBgToken++;
    dashBgAppliedWpId = "";
    revokeDashBgCustomUrl();
    document.getElementById("nb-dash-host-bg")?.remove();
    const rootEl = document.documentElement;
    if (rootEl) {
      rootEl.removeAttribute("data-nb-dash-bg");
      rootEl.style.removeProperty("--nb-dash-bg-accent");
      rootEl.style.removeProperty("--nb-dash-bg-strength");
      rootEl.style.removeProperty("--nb-dash-bg-opacity");
      rootEl.style.removeProperty("--nb-dash-bg-blur");
      rootEl.style.removeProperty("--nb-dash-card-alpha");
      rootEl.style.removeProperty("--nb-dash-card-alpha-hi");
      rootEl.style.removeProperty("--nb-dash-card-alpha-light");
      rootEl.style.removeProperty("--nb-dash-card-alpha-light-hi");
      rootEl.style.colorScheme = rootEl.dataset.theme || "dark";
    }
  }

  function applyDashboardHostBgPreview(strength, blur, cardTransparency) {
    const rootEl = document.documentElement;
    if (!rootEl || !splashState.enabled || !splashState.hostBgEnabled) {
      clearDashboardHostBgPreview();
      return;
    }
    const useStrength = Math.max(10, Math.min(85, Number(strength) || 35));
    const useBlur = Math.max(0, Math.min(24, Number(blur) || 0));
    const useCardTrans = applyDashCardTransparencyVars(
      rootEl,
      cardTransparency !== undefined ? cardTransparency : splashState.hostBgCardTransparency
    );

    if (isEmbeddedInHost) {
      dashBgToken++;
      dashBgAppliedWpId = "";
      revokeDashBgCustomUrl();
      document.getElementById("nb-dash-host-bg")?.remove();
      rootEl.setAttribute("data-nb-dash-bg", "passthrough");
      rootEl.style.setProperty("--nb-dash-bg-strength", `${useStrength}%`);
      rootEl.style.setProperty("--nb-dash-bg-opacity", String(useStrength / 100));
      rootEl.style.setProperty("--nb-dash-bg-blur", `${useBlur}px`);
      if (hostSyncedColorScheme === "dark" || hostSyncedColorScheme === "light") {
        rootEl.style.colorScheme = hostSyncedColorScheme;
      }
      try {
        window.parent?.postMessage({ type: "nb-host-bg-hello", cardTransparency: useCardTrans }, "*");
      } catch {}
      return;
    }

    rootEl.setAttribute("data-nb-dash-bg", "wallpaper");
    rootEl.style.setProperty("--nb-dash-bg-strength", `${useStrength}%`);
    rootEl.style.setProperty("--nb-dash-bg-opacity", String(useStrength / 100));
    rootEl.style.setProperty("--nb-dash-bg-blur", `${useBlur}px`);

    const wpId = String(
      splashState.activeWallpaperId || splashState.wallpapers?.[0]?.id || splashBuiltins?.[0]?.id || ""
    ).trim();
    if (!wpId || !document.body) return;

    let wrap = document.getElementById("nb-dash-host-bg");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "nb-dash-host-bg";
      wrap.setAttribute("aria-hidden", "true");
      wrap.innerHTML = `<img class="nb-dash-bg-img" alt="" decoding="async" />`;
      document.body.insertBefore(wrap, document.body.firstChild);
    }
    const imgEl = wrap.querySelector(".nb-dash-bg-img");
    if (!imgEl) return;
    if (wpId === dashBgAppliedWpId && imgEl.classList.contains("is-loaded")) return;

    dashBgAppliedWpId = wpId;
    const isBuiltin = wpId.startsWith("builtin_");
    const cachedBgUrl = getCachedThumbUrl(wpId, isBuiltin);
    if (cachedBgUrl) {
      revokeDashBgCustomUrl();
      imgEl.onerror = null;
      imgEl.onload = () => imgEl.classList.add("is-loaded");
      imgEl.src = cachedBgUrl;
      if (imgEl.complete && imgEl.naturalWidth > 0) imgEl.classList.add("is-loaded");
      return;
    }
    const myTok = ++dashBgToken;
    imgEl.classList.remove("is-loaded");
    apiFetch(`/api/suite-splash/media?id=${encodeURIComponent(wpId)}`, { method: "GET" })
      .then((res) => (res && res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || myTok !== dashBgToken || !imgEl.isConnected) return;
        const assign = (srcUrl, isObj) => {
          imgEl.onload = () => {
            if (myTok === dashBgToken && imgEl.isConnected) imgEl.classList.add("is-loaded");
          };
          imgEl.onerror = () => {
            if (isObj && typeof FileReader !== "undefined") {
              try {
                const reader = new FileReader();
                reader.onload = () => {
                  if (typeof reader.result === "string" && myTok === dashBgToken && imgEl.isConnected) {
                    if (!isBuiltin) revokeDashBgCustomUrl();
                    imgEl.onerror = null;
                    imgEl.src = reader.result;
                  }
                };
                reader.readAsDataURL(blob);
              } catch {}
            }
          };
          imgEl.src = srcUrl;
          if (imgEl.complete && imgEl.naturalWidth > 0 && myTok === dashBgToken) {
            imgEl.classList.add("is-loaded");
          }
        };
        try {
          const objUrl = URL.createObjectURL(blob);
          if (isBuiltin) {
            splashThumbCache.set(wpId, objUrl);
          } else {
            revokeDashBgCustomUrl();
            dashBgCustomObjectUrl = objUrl;
          }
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

  let splashHostBgStrengthTimer = null;
  document.getElementById("nb-splash-hostbg-strength")?.addEventListener("input", (e) => {
    const v = Math.max(10, Math.min(85, Number(e.currentTarget.value) || 35));
    const curBlur = Math.max(0, Math.min(24, Number(document.getElementById("nb-splash-hostbg-blur")?.value) || 0));
    const curCardTrans = clampDashCardTrans(document.getElementById("nb-splash-hostbg-card-transparency")?.value);
    const valEl = document.getElementById("nb-splash-hostbg-strength-val");
    if (valEl) valEl.textContent = `${v}%`;
    if (isEmbeddedInHost) {
      try { window.parent?.postMessage({ type: "nb-host-bg-live", strength: v, blur: curBlur, cardTransparency: curCardTrans }, "*"); } catch {}
    } else {
      document.documentElement?.style?.setProperty("--nb-dash-bg-strength", `${v}%`);
      document.documentElement?.style?.setProperty("--nb-dash-bg-opacity", String(v / 100));
    }
    clearTimeout(splashHostBgStrengthTimer);
    splashHostBgStrengthTimer = setTimeout(() => {
      saveSplashPatch({ hostBgStrength: v, hostBgMode: "wallpaper" }, `背景可见度已设为 ${v}%`);
    }, 180);
  });
  let splashHostBgCardTransTimer = null;
  document.getElementById("nb-splash-hostbg-card-transparency")?.addEventListener("input", (e) => {
    const v = clampDashCardTrans(e.currentTarget.value);
    const curStrength = Math.max(10, Math.min(85, Number(document.getElementById("nb-splash-hostbg-strength")?.value) || 35));
    const curBlur = Math.max(0, Math.min(24, Number(document.getElementById("nb-splash-hostbg-blur")?.value) || 0));
    const valEl = document.getElementById("nb-splash-hostbg-card-transparency-val");
    if (valEl) valEl.textContent = `${v}%`;
    splashState.hostBgCardTransparency = v;
    writeDashCardTransFallback(v);
    applyDashCardTransparencyVars(document.documentElement, v);
    if (isEmbeddedInHost) {
      try { window.parent?.postMessage({ type: "nb-host-bg-live", strength: curStrength, blur: curBlur, cardTransparency: v }, "*"); } catch {}
    }
    clearTimeout(splashHostBgCardTransTimer);
    splashHostBgCardTransTimer = setTimeout(() => {
      saveSplashPatch({ hostBgCardTransparency: v, hostBgMode: "wallpaper" }, `卡片透明度已设为 ${v}%`);
    }, 180);
  });
  let splashHostBgBlurTimer = null;
  document.getElementById("nb-splash-hostbg-blur")?.addEventListener("input", (e) => {
    const v = Math.max(0, Math.min(24, Number(e.currentTarget.value) || 0));
    const curStrength = Math.max(10, Math.min(85, Number(document.getElementById("nb-splash-hostbg-strength")?.value) || 35));
    const curCardTrans = clampDashCardTrans(document.getElementById("nb-splash-hostbg-card-transparency")?.value);
    const valEl = document.getElementById("nb-splash-hostbg-blur-val");
    if (valEl) valEl.textContent = `${v}px`;
    if (isEmbeddedInHost) {
      try { window.parent?.postMessage({ type: "nb-host-bg-live", strength: curStrength, blur: v, cardTransparency: curCardTrans }, "*"); } catch {}
    } else {
      document.documentElement?.style?.setProperty("--nb-dash-bg-blur", `${v}px`);
    }
    clearTimeout(splashHostBgBlurTimer);
    splashHostBgBlurTimer = setTimeout(() => {
      saveSplashPatch({ hostBgBlur: v, hostBgMode: "wallpaper" }, `背景柔和虚化已设为 ${v}px`);
    }, 180);
  });
  document.getElementById("nb-splash-random")?.addEventListener("change", (e) => {
    saveSplashPatch({ randomOnTrigger: Boolean(e.currentTarget.checked) }, e.currentTarget.checked ? "已开启每次随机切换壁纸" : "已固定使用当前选中壁纸");
  });
  document.querySelectorAll("#nb-splash-fit-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fitMode = btn.dataset.fit === "contain" ? "contain" : "cover";
      saveSplashPatch({ fitMode }, fitMode === "contain" ? "壁纸已设为完整居中" : "壁纸已设为铺满裁切");
    });
  });
  document.querySelectorAll("#nb-splash-duration-seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const durationMs = Number(btn.dataset.duration) || 5000;
      saveSplashPatch({ durationMs }, `动画停留时长已设为 ${(durationMs / 1000).toFixed(1)}s`);
    });
  });
  let splashDimTimer = null;
  document.getElementById("nb-splash-dim")?.addEventListener("input", (e) => {
    const v = Number(e.currentTarget.value) || 0;
    const valEl = document.getElementById("nb-splash-dim-val");
    if (valEl) valEl.textContent = `${v}%`;
    clearTimeout(splashDimTimer);
    splashDimTimer = setTimeout(() => {
      saveSplashPatch({ overlayDim: v }, `背景暗度已设为 ${v}%`);
    }, 240);
  });
  let splashBlurTimer = null;
  document.getElementById("nb-splash-blur")?.addEventListener("input", (e) => {
    const v = Number(e.currentTarget.value) || 0;
    const valEl = document.getElementById("nb-splash-blur-val");
    if (valEl) valEl.textContent = `${v}px`;
    clearTimeout(splashBlurTimer);
    splashBlurTimer = setTimeout(() => {
      saveSplashPatch({ overlayBlur: v }, `背景虚化已设为 ${v}px`);
    }, 240);
  });
  document.getElementById("nb-btn-splash-preview-startup")?.addEventListener("click", () => triggerSplashPreview("startup"));
  document.getElementById("nb-btn-splash-preview-switch")?.addEventListener("click", () => triggerSplashPreview("account-switch"));

  const splashFileInput = document.getElementById("nb-splash-file-input");
  const splashDropzone = document.getElementById("nb-splash-dropzone");
  document.getElementById("nb-btn-splash-pick")?.addEventListener("click", (e) => {
    e.stopPropagation();
    splashFileInput?.click();
  });
  splashDropzone?.addEventListener("click", () => splashFileInput?.click());
  splashDropzone?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      splashFileInput?.click();
    }
  });
  splashFileInput?.addEventListener("change", (e) => {
    const files = e.currentTarget.files;
    if (files && files.length > 0) uploadSplashFiles(files);
    e.currentTarget.value = "";
  });
  if (splashDropzone) {
    ["dragenter", "dragover"].forEach((evt) => {
      splashDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        splashDropzone.classList.add("is-dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      splashDropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (evt === "dragleave" && splashDropzone.contains(e.relatedTarget)) return;
        splashDropzone.classList.remove("is-dragover");
      });
    });
    splashDropzone.addEventListener("drop", (e) => {
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) uploadSplashFiles(files);
    });
  }

  document.getElementById("nb-btn-splash-import-path")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const input = document.getElementById("nb-splash-path-input");
    const localPath = String(input?.value || "").trim();
    if (!localPath) {
      showToast("请先输入本机图片或文件夹绝对路径");
      input?.focus();
      return;
    }
    btn.disabled = true;
    try {
      const r = await apiFetch("/api/suite-splash/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ localPath, setActive: true })
      });
      const j = await r.json().catch(() => null);
      if (j && j.ok && j.config) {
        splashState = mergeSplashStateFromServer(j.config);
        if (Array.isArray(j.builtins)) splashBuiltins = j.builtins;
        if (input) input.value = "";
        renderSplashSection();
        if (typeof j.totalFound === "number") {
          const added = Number(j.addedCount) || 0;
          const dup = Number(j.skippedDupCount) || 0;
          showToast(added > 0
            ? `📁 已导入文件夹 ${added} 张照片（共扫描 ${j.totalFound} 张${dup > 0 ? `，跳过 ${dup} 张重复` : ""}）`
            : `📁 文件夹已同步（共 ${j.totalFound} 张，无新增照片）`);
        } else {
          showToast(`✨ 已导入壁纸：${j.wallpaper?.name || "图片"}`);
        }
      } else {
        showToast(j?.error || "导入路径失败");
      }
    } catch {
      showToast("导入路径请求失败");
    } finally {
      btn.disabled = false;
    }
  });

  onStudioTabToggled = () => {
    syncShellWideGallery();
  };

  onCockpitTabActivated = () => {
    if (!document.hidden) refreshQuota(false);
  };

  loadSplashConfig();

  setInterval(() => {
    if (!document.hidden) refreshStatus();
  }, 8000);
  // 仅在前台且停留在「额度与算力」舱时每 5 秒轻拉配额（配合零重绘护栏，数据未变时 0 DOM/GPU 开销）
  setInterval(() => {
    if (document.hidden || activePanelTab !== "cockpit") return;
    refreshQuota(false);
  }, 5000);
  setInterval(() => {
    if (document.hidden || activePanelTab !== "cockpit") return;
    syncAutoSwitch();
  }, 15000);
  setInterval(() => {
    if (!document.hidden && activePanelTab === "cockpit") refreshTelemetry();
  }, 12000);
})();
