import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

export const ANTIGRAVITY_OAUTH_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs"
]);

function formatDefaultDisplayName(email) {
  const local = String(email || "").split("@")[0] || String(email || "");
  return local
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeTimingEqual(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (!left || !right) return false;
  const bufA = Buffer.from(left, "utf8");
  const bufB = Buffer.from(right, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseStoredRefreshToken(keychainPayload) {
  const raw = String(keychainPayload || "").trim();
  if (!raw) return "";
  let jsonText = raw;
  if (raw.startsWith("go-keyring-base64:")) {
    try {
      jsonText = Buffer.from(raw.slice(18), "base64").toString("utf8");
    } catch {
      return "";
    }
  }
  try {
    const obj = JSON.parse(jsonText);
    const rt = obj?.token?.refresh_token || obj?.refresh_token || "";
    return typeof rt === "string" ? rt.trim() : "";
  } catch {
    return "";
  }
}

/**
 * 生成 OAuth 2.0 PKCE S256 密钥对。
 * @returns {{ codeVerifier: string, codeChallenge: string }}
 */
export function generatePkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
  return { codeVerifier, codeChallenge };
}

/**
 * 构造同源 Antigravity Google OAuth 2.0 授权 URL。
 */
export function buildAuthorizationUrl({
  clientId,
  redirectUri,
  state,
  codeChallenge,
  loginHint = ""
}) {
  const cid = String(clientId || "").trim();
  const redir = String(redirectUri || "").trim();
  const st = String(state || "").trim();
  const challenge = String(codeChallenge || "").trim();
  if (!cid || !redir || !st || !challenge) {
    throw new Error("缺少构造 Google OAuth 授权链接所需的必要参数");
  }
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", cid);
  url.searchParams.set("redirect_uri", redir);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", ANTIGRAVITY_OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  url.searchParams.set("state", st);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  const hint = String(loginHint || "").trim();
  if (hint) {
    url.searchParams.set("login_hint", hint);
  }
  return url.toString();
}

/**
 * 解析自动或手动粘贴的 OAuth 回调地址 / 查询串。
 * @param {string} rawInput
 * @returns {{ code: string, state: string, error: string, errorDescription: string }}
 */
export function parseCallbackInput(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    throw new Error("请粘贴完整的 OAuth 回调地址");
  }
  let searchParams = null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      searchParams = new URL(trimmed).searchParams;
    } else if (trimmed.startsWith("/")) {
      searchParams = new URL(trimmed, "http://localhost").searchParams;
    } else if (trimmed.startsWith("?")) {
      searchParams = new URLSearchParams(trimmed.slice(1));
    } else if (trimmed.includes("code=") || trimmed.includes("error=") || trimmed.includes("state=")) {
      const qIdx = trimmed.indexOf("?");
      const query = qIdx >= 0 ? trimmed.slice(qIdx + 1) : trimmed;
      searchParams = new URLSearchParams(query);
    }
  } catch {
    searchParams = null;
  }
  if (!searchParams) {
    throw new Error("回调地址格式无效，请粘贴以 http://localhost: 开头并包含 code= 与 state= 的完整地址");
  }
  const error = String(searchParams.get("error") || "").trim();
  const errorDescription = String(searchParams.get("error_description") || "").trim();
  const code = String(searchParams.get("code") || "").trim();
  const state = String(searchParams.get("state") || "").trim();
  if (!error && !code) {
    throw new Error("回调地址中未找到授权码 code 参数");
  }
  return { code, state, error, errorDescription };
}

/**
 * 解码 Google OAuth 返回的 id_token JWT Payload。
 * @param {string} idToken
 * @returns {{ email: string, name: string, picture: string, sub: string }}
 */
export function decodeIdTokenClaims(idToken) {
  const empty = { email: "", name: "", picture: "", sub: "" };
  if (typeof idToken !== "string" || !idToken.includes(".")) return empty;
  try {
    const parts = idToken.split(".");
    if (parts.length < 2) return empty;
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!claims || typeof claims !== "object") return empty;
    return {
      email: typeof claims.email === "string" ? claims.email.trim() : "",
      name: typeof claims.name === "string" ? claims.name.trim() : "",
      picture: typeof claims.picture === "string" ? claims.picture.trim() : "",
      sub: typeof claims.sub === "string" ? claims.sub.trim() : ""
    };
  } catch {
    return empty;
  }
}

/**
 * 构造与 Antigravity 原生 Keychain 完全一致的 go-keyring-base64 凭据串。
 */
export function buildKeychainPayload({
  email,
  accessToken,
  refreshToken,
  tokenType = "Bearer",
  expiresIn = 3599,
  expiry = ""
}) {
  const cleanEmail = String(email || "").trim();
  const cleanAccess = String(accessToken || "").trim();
  const cleanRefresh = String(refreshToken || "").trim();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("缺少有效的账号邮箱，无法生成本地凭据");
  }
  if (!cleanAccess) {
    throw new Error("缺少 access_token，无法生成本地凭据");
  }
  if (!cleanRefresh) {
    throw new Error("缺少 refresh_token，无法生成本地凭据");
  }
  const secNum = Number(expiresIn);
  const sec = Number.isFinite(secNum) && secNum > 0 ? Math.round(secNum) : 3599;
  const expiryIso =
    typeof expiry === "string" && expiry.trim()
      ? expiry.trim()
      : new Date(Date.now() + Math.max(60, sec - 60) * 1000).toISOString();

  const payloadObj = {
    token: {
      access_token: cleanAccess,
      token_type: String(tokenType || "Bearer").trim() || "Bearer",
      refresh_token: cleanRefresh,
      expiry: expiryIso,
      expires_in: sec
    },
    auth_method: "consumer",
    id_token_email: cleanEmail,
    writer_id: crypto.randomBytes(32).toString("base64url")
  };
  return "go-keyring-base64:" + Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64");
}

/**
 * 从用户输入中解析 refresh_token（支持裸 token、JSON 或 go-keyring-base64 凭据）。
 * @param {string} rawInput
 * @returns {{ refreshToken: string, emailHint: string }}
 */
export function extractRefreshTokenFromInput(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    throw new Error("请输入同源 Refresh Token、凭据 JSON 或 go-keyring-base64 凭据串");
  }
  let candidate = trimmed;
  if (candidate.startsWith("go-keyring-base64:")) {
    try {
      candidate = Buffer.from(candidate.slice(18), "base64").toString("utf8");
    } catch {
      throw new Error("go-keyring-base64 凭据解码失败，请检查粘贴内容是否完整");
    }
  }
  if (candidate.startsWith("{")) {
    let parsed = null;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      throw new Error("JSON 凭据格式错误，无法解析");
    }
    const rt = parsed?.token?.refresh_token || parsed?.refresh_token || "";
    const emailHint =
      parsed?.id_token_email ||
      parsed?.email ||
      parsed?.token?.id_token_email ||
      "";
    if (typeof rt !== "string" || !rt.trim()) {
      throw new Error("凭据 JSON 中未找到有效的 refresh_token 字段");
    }
    return {
      refreshToken: rt.trim(),
      emailHint: typeof emailHint === "string" ? emailHint.trim() : ""
    };
  }
  if (/[\s\r\n]/.test(trimmed)) {
    throw new Error("Refresh Token 格式无效（不应包含空白或换行），请粘贴单个令牌或完整 JSON");
  }
  return { refreshToken: trimmed, emailHint: "" };
}

/**
 * 非破坏性地将账号凭据写入本地 accounts_vault.json（绝不写系统 Keychain 或重载宿主窗口）。
 */
export function upsertVaultAccount(
  accountVault,
  { email, accessToken, refreshToken, tokenType = "Bearer", expiresIn = 3599, displayName = "", avatarUrl = "" }
) {
  if (!accountVault || typeof accountVault.loadVault !== "function" || typeof accountVault.saveVault !== "function") {
    throw new Error("多账号金库尚未就绪，请稍后重试");
  }
  const cleanEmail = String(email || "").trim();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("未获取到有效的 Google 账号邮箱");
  }

  const vault = accountVault.loadVault();
  if (!vault.accounts || typeof vault.accounts !== "object") {
    vault.accounts = {};
  }

  let existingKey = null;
  if (typeof accountVault._findAccountKey === "function") {
    existingKey = accountVault._findAccountKey(vault.accounts, cleanEmail);
  } else {
    const targetLower = cleanEmail.toLowerCase();
    existingKey = Object.keys(vault.accounts).find((k) => k.toLowerCase() === targetLower) || null;
  }

  const existing = existingKey ? vault.accounts[existingKey] : null;
  let effectiveRefreshToken = String(refreshToken || "").trim();
  if (!effectiveRefreshToken && existing?.keychainPayload) {
    effectiveRefreshToken = parseStoredRefreshToken(existing.keychainPayload);
  }
  if (!effectiveRefreshToken) {
    throw new Error("Google 未返回 refresh_token，请在授权页确认授权离线访问权限后重试");
  }

  const finalEmail = existing?.email || cleanEmail;
  const keychainPayload = buildKeychainPayload({
    email: finalEmail,
    accessToken,
    refreshToken: effectiveRefreshToken,
    tokenType,
    expiresIn
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const resolvedDisplayName =
    (typeof displayName === "string" && displayName.trim()) ||
    existing?.displayName ||
    formatDefaultDisplayName(finalEmail);
  const resolvedAvatarUrl =
    (typeof avatarUrl === "string" && avatarUrl.trim()) ||
    existing?.avatarUrl ||
    "";

  const targetKey = existingKey || finalEmail;
  const nextEntry = {
    ...(existing || {}),
    email: finalEmail,
    displayName: resolvedDisplayName,
    ...(resolvedAvatarUrl ? { avatarUrl: resolvedAvatarUrl } : {}),
    savedAt: existing?.savedAt || nowSec,
    lastUsedAt: existing?.lastUsedAt || nowSec,
    keychainPayload,
    authInvalidAt: 0,
    authError: ""
  };
  vault.accounts[targetKey] = nextEntry;
  accountVault.saveVault(vault);

  return {
    email: finalEmail,
    displayName: nextEntry.displayName,
    avatarUrl: nextEntry.avatarUrl || "",
    updated: Boolean(existing)
  };
}

/**
 * 跨平台调起系统默认浏览器访问授权页（仅允许官方 Google OAuth2 授权域名）。
 */
export function openSystemBrowser(url, { platform = process.platform, spawnFn = spawn } = {}) {
  const targetUrl = String(url || "").trim();
  if (!targetUrl.startsWith(`${GOOGLE_AUTH_URL}?`)) {
    return { opened: false, error: "授权链接校验未通过，已拒绝调起浏览器" };
  }
  try {
    let cmd = "xdg-open";
    let args = [targetUrl];
    const spawnOpts = { detached: true, stdio: "ignore", shell: false };
    if (platform === "darwin") {
      cmd = "open";
      args = [targetUrl];
    } else if (platform === "win32") {
      // Windows 严禁通过 cmd /c start 传含 & 的 URL，使用 rundll32 url.dll 安全打开
      cmd = "rundll32.exe";
      args = ["url.dll,FileProtocolHandler", targetUrl];
      spawnOpts.windowsHide = true;
    }
    const child = spawnFn(cmd, args, spawnOpts);
    child?.on?.("error", () => {});
    child?.unref?.();
    return { opened: true };
  } catch (err) {
    return {
      opened: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

/**
 * 创建默认代理感知 HTTP 客户端：优先通过 curl 走系统代理并通过 stdin 传参防命令行泄密，失败回退 Node fetch。
 */
export function createProxyAwareHttpClient({
  buildProxyEnv = () => ({ ...process.env }),
  getSafeCwd = () => process.cwd(),
  spawnFn = spawn
} = {}) {
  const curlBin = process.platform === "win32" ? "curl.exe" : "curl";

  function runCurl(args, stdinText, timeoutMs) {
    return new Promise((resolve, reject) => {
      const ch = spawnFn(curlBin, args, {
        cwd: getSafeCwd(),
        env: buildProxyEnv(),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"]
      });
      const chunks = [];
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          try { ch.kill(); } catch {}
          reject(new Error("curl timeout"));
        }
      }, timeoutMs + 500);
      timer.unref?.();
      ch.stdout?.on("data", (d) => chunks.push(d));
      ch.on("error", (err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      });
      ch.on("close", (code) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          const rawOut = Buffer.concat(chunks).toString("utf8");
          if (code === 0 || rawOut.trim().length > 0) {
            const nl = rawOut.lastIndexOf("\n");
            const body = nl >= 0 ? rawOut.slice(0, nl) : rawOut;
            const status = nl >= 0 ? parseInt(rawOut.slice(nl + 1).trim(), 10) || 0 : 0;
            resolve({ status, body });
          } else {
            reject(new Error(`curl exit ${code}`));
          }
        }
      });
      ch.stdin?.end(stdinText);
    });
  }

  async function postForm(url, formBody, timeoutMs = 10000) {
    const maxSec = Math.max(2, Math.ceil(timeoutMs / 1000));
    let curlFailed = false;
    try {
      const { status, body } = await runCurl(
        [
          "-sSL",
          "--max-time",
          String(maxSec),
          "-w",
          "\n%{http_code}",
          "-X",
          "POST",
          "-H",
          "Content-Type: application/x-www-form-urlencoded",
          "--data-binary",
          "@-",
          url
        ],
        String(formBody || ""),
        timeoutMs
      );
      let data = null;
      try { data = JSON.parse(String(body || "{}")); } catch {}
      if (status >= 200 && status < 300) {
        return { ok: true, status, data, text: body };
      }
      if (status >= 400 && status < 600) {
        return { ok: false, status, data, text: body };
      }
      curlFailed = true;
    } catch {
      curlFailed = true;
    }

    if (curlFailed) {
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, timeoutMs) : null;
      timer?.unref?.();
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: String(formBody || ""),
          signal: ac ? ac.signal : undefined
        });
        const text = await resp.text();
        let data = null;
        try { data = JSON.parse(text || "{}"); } catch {}
        return { ok: resp.ok, status: resp.status, data, text };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return { ok: false, status: 0, data: null, text: "" };
  }

  async function getJsonWithBearer(url, accessToken, timeoutMs = 8000) {
    const cleanTok = String(accessToken || "").trim();
    if (!cleanTok || /[\r\n"]/.test(cleanTok)) {
      return { ok: false, status: 0, data: null, error: "invalid_access_token" };
    }
    const maxSec = Math.max(2, Math.ceil(timeoutMs / 1000));
    let curlFailed = false;
    try {
      const configStdin = `header = "Authorization: Bearer ${cleanTok}"\n`;
      const { status, body } = await runCurl(
        ["-sSL", "--max-time", String(maxSec), "-w", "\n%{http_code}", "-K", "-", url],
        configStdin,
        timeoutMs
      );
      let data = null;
      try { data = JSON.parse(String(body || "{}")); } catch {}
      if (status >= 200 && status < 300) {
        return { ok: true, status, data };
      }
      if (status >= 400 && status < 600) {
        return { ok: false, status, data };
      }
      curlFailed = true;
    } catch {
      curlFailed = true;
    }

    if (curlFailed) {
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, timeoutMs) : null;
      timer?.unref?.();
      try {
        const resp = await fetch(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${cleanTok}` },
          signal: ac ? ac.signal : undefined
        });
        const data = await resp.json().catch(() => null);
        return { ok: resp.ok, status: resp.status, data };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return { ok: false, status: 0, data: null };
  }

  return { postForm, getJsonWithBearer };
}

function buildCallbackHtmlPage({ success, title, detail }) {
  const accent = success ? "#34A853" : "#EA4335";
  const badge = success ? "✓ 授权成功" : "✕ 授权未完成";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} - Antigravity 引力中枢</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0d1117; color: #e6edf3; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; padding: 20px; }
    .card { max-width: 460px; width: 100%; background: #161b22; border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    .pill { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; color: ${accent}; background: ${accent}22; border: 1px solid ${accent}55; margin-bottom: 12px; }
    h1 { margin: 0 0 8px; font-size: 18px; line-height: 1.4; }
    p { margin: 0; font-size: 13.5px; line-height: 1.6; color: #9da7b3; word-break: break-word; }
    .tip { margin-top: 16px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.08); font-size: 12px; color: #7d8590; }
  </style>
</head>
<body>
  <div class="card">
    <div class="pill">${badge}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(detail)}</p>
    <div class="tip">您现在可以关闭此浏览器标签页，返回 Antigravity 引力中枢查看金库列表。</div>
  </div>
</body>
</html>`;
}

/**
 * 创建同源 Antigravity 多账号 OAuth 登记管理器。
 */
export function createAccountOAuthManager({
  accountVault,
  getOAuthCredentials,
  buildProxyEnv = () => ({ ...process.env }),
  getSafeCwd = () => process.cwd(),
  onAccountAdded = null,
  tokenUrl = GOOGLE_TOKEN_URL,
  userinfoUrl = GOOGLE_USERINFO_URL,
  httpClient = null,
  openBrowserFn = openSystemBrowser,
  sessionTtlMs = 10 * 60 * 1000
} = {}) {
  const client = httpClient || createProxyAwareHttpClient({ buildProxyEnv, getSafeCwd });
  let activeSession = null;

  function resolveCredentials() {
    const creds = typeof getOAuthCredentials === "function" ? getOAuthCredentials() : {};
    const clientId = String(creds?.clientId || "").trim();
    const clientSecret = String(creds?.clientSecret || "").trim();
    if (!clientId || !clientSecret) {
      throw new Error("缺少 Antigravity OAuth 客户端凭据配置");
    }
    return { clientId, clientSecret };
  }

  function closeSessionResources(session) {
    if (!session) return;
    if (session.ttlTimer) {
      clearTimeout(session.ttlTimer);
      session.ttlTimer = null;
    }
    if (session.closeDelayTimer) {
      clearTimeout(session.closeDelayTimer);
      session.closeDelayTimer = null;
    }
    for (const srv of session.servers || []) {
      try { srv.close(); } catch {}
    }
    session.servers = [];
  }

  function scheduleServerClose(session, delayMs = 300) {
    if (!session || session.closeDelayTimer) return;
    if (session.ttlTimer) {
      clearTimeout(session.ttlTimer);
      session.ttlTimer = null;
    }
    session.closeDelayTimer = setTimeout(() => {
      session.closeDelayTimer = null;
      for (const srv of session.servers || []) {
        try { srv.close(); } catch {}
      }
      session.servers = [];
    }, delayMs);
    session.closeDelayTimer.unref?.();
  }

  function toPublicSessionView(session) {
    if (!session) {
      return { ok: true, active: false, status: "idle" };
    }
    return {
      ok: true,
      active: session.status === "pending" || session.status === "exchanging",
      sessionId: session.sessionId,
      status: session.status,
      authUrl: session.authUrl,
      redirectUri: session.redirectUri,
      expiresAt: session.expiresAt,
      browserOpened: Boolean(session.browserOpened),
      ...(session.browserError ? { browserError: session.browserError } : {}),
      ...(session.account ? { account: { ...session.account } } : {}),
      ...(session.error ? { error: session.error } : {})
    };
  }

  async function resolveUserProfile({ idToken, accessToken }) {
    const claims = decodeIdTokenClaims(idToken);
    let email = claims.email;
    let displayName = claims.name;
    let avatarUrl = claims.picture;

    if (!email || !displayName || !avatarUrl) {
      try {
        const infoResp = await client.getJsonWithBearer(userinfoUrl, accessToken, 8000);
        if (infoResp.ok && infoResp.data && typeof infoResp.data === "object") {
          if (!email && typeof infoResp.data.email === "string") {
            email = infoResp.data.email.trim();
          }
          if (!displayName && typeof infoResp.data.name === "string") {
            displayName = infoResp.data.name.trim();
          }
          if (!avatarUrl && typeof infoResp.data.picture === "string") {
            avatarUrl = infoResp.data.picture.trim();
          }
        }
      } catch {}
    }
    return { email, displayName, avatarUrl };
  }

  async function exchangeCodeOnce(session, code) {
    if (session.exchangePromise) {
      return await session.exchangePromise;
    }
    if (session.status === "success" && session.account) {
      return toPublicSessionView(session);
    }
    if (session.status === "cancelled" || session.status === "expired") {
      throw new Error(session.status === "expired" ? "当前授权会话已过期，请重新发起授权" : "当前授权会话已取消");
    }

    session.status = "exchanging";
    session.exchangePromise = (async () => {
      try {
        const { clientId, clientSecret } = resolveCredentials();
        const form = new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          client_secret: clientSecret,
          code,
          code_verifier: session.codeVerifier,
          redirect_uri: session.redirectUri
        }).toString();

        const tokResp = await client.postForm(tokenUrl, form, 10000);
        const tokData = tokResp.data;
        if (!tokResp.ok || !tokData || typeof tokData.access_token !== "string" || !tokData.access_token) {
          const errCode = tokData?.error || (tokResp.status ? `http_${tokResp.status}` : "network_error");
          const errDesc = tokData?.error_description ? `：${tokData.error_description}` : "";
          throw new Error(`向 Google 换取令牌失败（${errCode}${errDesc}）`);
        }

        const profile = await resolveUserProfile({
          idToken: tokData.id_token,
          accessToken: tokData.access_token
        });
        if (!profile.email || !profile.email.includes("@")) {
          throw new Error("未能从 Google 授权响应中解析到账号邮箱，请确认已勾选邮箱权限");
        }

        const savedAccount = upsertVaultAccount(accountVault, {
          email: profile.email,
          accessToken: tokData.access_token,
          refreshToken: tokData.refresh_token || "",
          tokenType: tokData.token_type || "Bearer",
          expiresIn: tokData.expires_in || 3599,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl
        });

        session.status = "success";
        session.account = savedAccount;
        session.error = "";
        try {
          await onAccountAdded?.(savedAccount);
        } catch {}
        return toPublicSessionView(session);
      } catch (err) {
        session.status = "error";
        session.error = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        scheduleServerClose(session, 300);
      }
    })();

    return await session.exchangePromise;
  }

  function createLoopbackHandler(session) {
    return async (req, res) => {
      try {
        const reqUrl = new URL(String(req.url || "/"), "http://localhost");
        if (req.method !== "GET" || reqUrl.pathname !== "/oauth-callback") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not Found");
          return;
        }

        if (session.status === "cancelled" || session.status === "expired") {
          const html = buildCallbackHtmlPage({
            success: false,
            title: session.status === "expired" ? "授权链接已过期" : "授权会话已取消",
            detail: "请返回 Antigravity 引力中枢重新点击「+ 添加账号」发起授权。"
          });
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }

        const errParam = String(reqUrl.searchParams.get("error") || "").trim();
        const errDesc = String(reqUrl.searchParams.get("error_description") || "").trim();
        const stateParam = String(reqUrl.searchParams.get("state") || "").trim();
        const codeParam = String(reqUrl.searchParams.get("code") || "").trim();

        if (!safeTimingEqual(stateParam, session.state)) {
          session.status = "error";
          session.error = "OAuth state 校验未通过，已拒绝本次回调";
          const html = buildCallbackHtmlPage({
            success: false,
            title: "安全校验未通过",
            detail: "回调 state 与当前授权会话不匹配，请重新发起授权。"
          });
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          scheduleServerClose(session, 300);
          return;
        }

        if (errParam) {
          session.status = "error";
          session.error = `Google 授权被拒绝或取消（${errParam}${errDesc ? `：${errDesc}` : ""}）`;
          const html = buildCallbackHtmlPage({
            success: false,
            title: "Google 授权未完成",
            detail: session.error
          });
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          scheduleServerClose(session, 300);
          return;
        }

        if (!codeParam) {
          session.status = "error";
          session.error = "回调缺少授权码 code";
          const html = buildCallbackHtmlPage({
            success: false,
            title: "回调参数不完整",
            detail: "未收到 Google 返回的授权码 code，请重试。"
          });
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          scheduleServerClose(session, 300);
          return;
        }

        try {
          const result = await exchangeCodeOnce(session, codeParam);
          const html = buildCallbackHtmlPage({
            success: true,
            title: `已成功登记 ${result.account?.email || "Google 账号"}`,
            detail: "账号凭据已安全存入本地引力金库（未退出您当前正在使用的 Antigravity 会话）。"
          });
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const html = buildCallbackHtmlPage({
            success: false,
            title: "账号登记失败",
            detail: msg
          });
          res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
        res.end(buildCallbackHtmlPage({ success: false, title: "内部错误", detail: msg }));
      }
    };
  }

  async function bindLoopbackServers(session) {
    const primary = http.createServer(createLoopbackHandler(session));
    const port = await new Promise((resolve, reject) => {
      primary.once("error", reject);
      primary.listen(0, "127.0.0.1", () => {
        primary.removeListener("error", reject);
        const addr = primary.address();
        if (!addr || typeof addr !== "object" || !addr.port) {
          reject(new Error("无法分配本地 OAuth 回调端口"));
          return;
        }
        resolve(addr.port);
      });
    });
    primary.unref?.();
    session.servers.push(primary);

    // Best-effort 监听 IPv6 ::1，兼容部分系统浏览器将 localhost 解析到 ::1
    try {
      const secondary = http.createServer(createLoopbackHandler(session));
      await new Promise((resolve) => {
        const onErr = () => {
          try { secondary.close(); } catch {}
          resolve(false);
        };
        secondary.once("error", onErr);
        secondary.listen(port, "::1", () => {
          secondary.removeListener("error", onErr);
          secondary.unref?.();
          session.servers.push(secondary);
          resolve(true);
        });
      });
    } catch {}

    return port;
  }

  async function startSession({ openBrowser = true, loginHint = "" } = {}) {
    const { clientId } = resolveCredentials();
    if (activeSession) {
      if (activeSession.status === "pending") {
        activeSession.status = "cancelled";
      }
      closeSessionResources(activeSession);
      activeSession = null;
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = crypto.randomBytes(24).toString("base64url");
    const sessionId = crypto.randomBytes(12).toString("hex");
    const expiresAt = Date.now() + Math.max(30_000, Number(sessionTtlMs) || 10 * 60 * 1000);

    const session = {
      sessionId,
      state,
      codeVerifier,
      redirectUri: "",
      authUrl: "",
      status: "pending",
      expiresAt,
      browserOpened: false,
      browserError: "",
      account: null,
      error: "",
      exchangePromise: null,
      servers: [],
      ttlTimer: null,
      closeDelayTimer: null
    };

    try {
      const port = await bindLoopbackServers(session);
      session.redirectUri = `http://localhost:${port}/oauth-callback`;
      session.authUrl = buildAuthorizationUrl({
        clientId,
        redirectUri: session.redirectUri,
        state: session.state,
        codeChallenge,
        loginHint
      });
    } catch (err) {
      closeSessionResources(session);
      throw err;
    }

    session.ttlTimer = setTimeout(() => {
      if (session.status === "pending") {
        session.status = "expired";
        session.error = "授权会话已超时（10 分钟），请重新发起授权";
        closeSessionResources(session);
      }
    }, Math.max(30_000, Number(sessionTtlMs) || 10 * 60 * 1000));
    session.ttlTimer.unref?.();

    activeSession = session;

    if (openBrowser) {
      const openRes = openBrowserFn(session.authUrl);
      session.browserOpened = Boolean(openRes?.opened);
      if (!session.browserOpened && openRes?.error) {
        session.browserError = openRes.error;
      }
    }

    return toPublicSessionView(session);
  }

  function getStatus(sessionId = "") {
    const targetId = String(sessionId || "").trim();
    if (!activeSession) {
      return { ok: true, active: false, status: "idle" };
    }
    if (targetId && activeSession.sessionId !== targetId) {
      return { ok: false, active: false, status: "not_found", error: "授权会话不存在或已被新会话替换" };
    }
    return toPublicSessionView(activeSession);
  }

  async function completeManualCallback({ sessionId = "", callbackUrl = "" } = {}) {
    if (!activeSession) {
      throw new Error("当前没有进行中的授权会话，请先点击「打开浏览器授权」或「生成授权链接」");
    }
    const targetId = String(sessionId || "").trim();
    if (targetId && activeSession.sessionId !== targetId) {
      throw new Error("授权会话已过期或已被新会话替换，请重新生成授权链接");
    }
    if (activeSession.status === "success" && activeSession.account) {
      return toPublicSessionView(activeSession);
    }

    const parsed = parseCallbackInput(callbackUrl);
    if (parsed.state && !safeTimingEqual(parsed.state, activeSession.state)) {
      throw new Error("回调地址中的 state 与当前授权会话不匹配，请确认粘贴的是本次授权回调地址");
    }
    if (!parsed.state && activeSession.status !== "exchanging") {
      throw new Error("回调地址缺少 state 安全校验参数，请粘贴完整的 localhost 回调地址");
    }
    if (parsed.error) {
      activeSession.status = "error";
      activeSession.error = `Google 授权未完成（${parsed.error}${parsed.errorDescription ? `：${parsed.errorDescription}` : ""}）`;
      scheduleServerClose(activeSession, 100);
      throw new Error(activeSession.error);
    }

    return await exchangeCodeOnce(activeSession, parsed.code);
  }

  function cancelSession(sessionId = "") {
    if (!activeSession) {
      return { ok: true, active: false, status: "idle" };
    }
    const targetId = String(sessionId || "").trim();
    if (targetId && activeSession.sessionId !== targetId) {
      return { ok: true, active: false, status: "idle" };
    }
    if (activeSession.status === "pending") {
      activeSession.status = "cancelled";
    }
    closeSessionResources(activeSession);
    const view = toPublicSessionView(activeSession);
    activeSession = null;
    return view;
  }

  async function importRefreshToken({ input = "" } = {}) {
    const { clientId, clientSecret } = resolveCredentials();
    const { refreshToken, emailHint } = extractRefreshTokenFromInput(input);

    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken
    }).toString();

    const tokResp = await client.postForm(tokenUrl, form, 10000);
    const tokData = tokResp.data;
    if (!tokResp.ok || !tokData || typeof tokData.access_token !== "string" || !tokData.access_token) {
      const errCode = tokData?.error || (tokResp.status ? `http_${tokResp.status}` : "network_error");
      if (errCode === "invalid_grant" || errCode === "unauthorized_client") {
        throw new Error(`Refresh Token 已失效或与当前 Antigravity 客户端不匹配（${errCode}）`);
      }
      throw new Error(`验证 Refresh Token 失败（${errCode}）`);
    }

    const profile = await resolveUserProfile({
      idToken: tokData.id_token,
      accessToken: tokData.access_token
    });
    const finalEmail = profile.email || emailHint;
    if (!finalEmail || !finalEmail.includes("@")) {
      throw new Error("未能识别该令牌对应的 Google 账号邮箱，请改用浏览器 OAuth 授权登记");
    }

    const savedAccount = upsertVaultAccount(accountVault, {
      email: finalEmail,
      accessToken: tokData.access_token,
      refreshToken: tokData.refresh_token || refreshToken,
      tokenType: tokData.token_type || "Bearer",
      expiresIn: tokData.expires_in || 3599,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl
    });

    try {
      await onAccountAdded?.(savedAccount);
    } catch {}

    return {
      ok: true,
      account: savedAccount
    };
  }

  function dispose() {
    if (activeSession) {
      if (activeSession.status === "pending") {
        activeSession.status = "cancelled";
      }
      closeSessionResources(activeSession);
      activeSession = null;
    }
  }

  return {
    startSession,
    getStatus,
    completeManualCallback,
    cancelSession,
    importRefreshToken,
    dispose
  };
}
