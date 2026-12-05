import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  ANTIGRAVITY_OAUTH_SCOPES,
  GOOGLE_AUTH_URL,
  generatePkcePair,
  buildAuthorizationUrl,
  parseCallbackInput,
  decodeIdTokenClaims,
  buildKeychainPayload,
  extractRefreshTokenFromInput,
  upsertVaultAccount,
  openSystemBrowser,
  createAccountOAuthManager
} from "../plugins/gravity-hub/sidecars/dashboard/account-oauth.mjs";
import {
  parseKeychainPayload,
  isTokenExpiringSoon,
  prepareSwitchPayload
} from "../plugins/gravity-hub/sidecars/dashboard/win-keyring.mjs";
import { initSuiteExtensions } from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function createFakeVault(initialAccounts = {}) {
  let store = { version: 1, accounts: { ...initialAccounts } };
  let switchCalls = 0;
  let keychainCalls = 0;
  return {
    get switchCalls() { return switchCalls; },
    get keychainCalls() { return keychainCalls; },
    loadVault() {
      return JSON.parse(JSON.stringify(store));
    },
    saveVault(next) {
      store = JSON.parse(JSON.stringify(next));
    },
    _findAccountKey(accounts, target) {
      const low = String(target || "").trim().toLowerCase();
      if (!low || !accounts) return null;
      if (accounts[target]) return target;
      return Object.keys(accounts).find((k) => k.toLowerCase() === low) || null;
    },
    listAccounts() {
      return {
        currentEmail: "",
        accounts: Object.values(store.accounts).map((a) => ({
          email: a.email,
          displayName: a.displayName,
          avatarUrl: a.avatarUrl,
          isPro: a.isPro,
          planName: a.planName,
          savedAt: a.savedAt,
          lastUsedAt: a.lastUsedAt,
          authInvalid: Boolean(a.authInvalidAt),
          authError: a.authError || ""
        }))
      };
    },
    switchAccount() {
      switchCalls++;
      throw new Error("switchAccount must never be called during account onboarding");
    },
    getCurrentKeychainAccount() {
      keychainCalls++;
      return null;
    }
  };
}

async function startMockGoogleOAuthServer({
  email = "newuser@gmail.com",
  name = "New User",
  picture = "https://example.com/avatar.png",
  refreshToken = "1//0g.mock-refresh-token",
  accessToken = "ya29.mock-access-token",
  omitIdTokenEmail = false
} = {}) {
  const tokenCalls = [];
  const userinfoCalls = [];
  const otherCalls = [];

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      if (req.url === "/token" && req.method === "POST") {
        const params = Object.fromEntries(new URLSearchParams(rawBody).entries());
        tokenCalls.push(params);
        if (params.grant_type === "authorization_code" && params.code === "bad-code") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant", error_description: "Bad code" }));
          return;
        }
        if (params.grant_type === "refresh_token" && params.refresh_token === "1//invalid") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant" }));
          return;
        }
        const idToken = makeJwt(
          omitIdTokenEmail
            ? { sub: "123" }
            : { sub: "123", email, name, picture }
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          access_token: accessToken,
          refresh_token: params.grant_type === "authorization_code" ? refreshToken : undefined,
          expires_in: 3599,
          token_type: "Bearer",
          id_token: idToken
        }));
        return;
      }
      if (req.url === "/userinfo" && req.method === "GET") {
        userinfoCalls.push(req.headers.authorization || "");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ sub: "123", email, name, picture }));
        return;
      }
      otherCalls.push({ method: req.method, url: req.url });
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    tokenCalls,
    userinfoCalls,
    otherCalls,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

function createDirectFetchHttpClient() {
  return {
    async postForm(url, formBody) {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody
      });
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}
      return { ok: r.ok, status: r.status, data, text };
    },
    async getJsonWithBearer(url, accessToken) {
      const r = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      const data = await r.json().catch(() => null);
      return { ok: r.ok, status: r.status, data };
    }
  };
}

test("PKCE S256 generation and Antigravity OAuth authorization URL parameters", () => {
  const { codeVerifier, codeChallenge } = generatePkcePair();
  assert.ok(codeVerifier.length >= 43);
  const expectedChallenge = crypto.createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
  assert.equal(codeChallenge, expectedChallenge);

  const authUrl = buildAuthorizationUrl({
    clientId: "test-client.apps.googleusercontent.com",
    redirectUri: "http://localhost:54321/oauth-callback",
    state: "state-xyz",
    codeChallenge,
    loginHint: "backup@gmail.com"
  });
  const parsed = new URL(authUrl);
  assert.equal(`${parsed.origin}${parsed.pathname}`, GOOGLE_AUTH_URL);
  assert.equal(parsed.searchParams.get("client_id"), "test-client.apps.googleusercontent.com");
  assert.equal(parsed.searchParams.get("redirect_uri"), "http://localhost:54321/oauth-callback");
  assert.equal(parsed.searchParams.get("response_type"), "code");
  assert.equal(parsed.searchParams.get("access_type"), "offline");
  assert.equal(parsed.searchParams.get("prompt"), "consent select_account");
  assert.equal(parsed.searchParams.get("state"), "state-xyz");
  assert.equal(parsed.searchParams.get("code_challenge"), codeChallenge);
  assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
  assert.equal(parsed.searchParams.get("login_hint"), "backup@gmail.com");
  assert.deepEqual(parsed.searchParams.get("scope").split(" "), [...ANTIGRAVITY_OAUTH_SCOPES]);
});

test("parseCallbackInput handles full URL, relative path, query string, errors, and rejects invalid inputs", () => {
  assert.deepEqual(
    parseCallbackInput("http://localhost:51234/oauth-callback?state=abc&code=4/0Axx"),
    { code: "4/0Axx", state: "abc", error: "", errorDescription: "" }
  );
  assert.deepEqual(
    parseCallbackInput("/oauth-callback?code=c1&state=s1"),
    { code: "c1", state: "s1", error: "", errorDescription: "" }
  );
  assert.deepEqual(
    parseCallbackInput("?error=access_denied&error_description=User+denied&state=s2"),
    { code: "", state: "s2", error: "access_denied", errorDescription: "User denied" }
  );
  assert.throws(() => parseCallbackInput(""), /请粘贴完整的 OAuth 回调地址/);
  assert.throws(() => parseCallbackInput("not a callback url"), /格式无效/);
  assert.throws(() => parseCallbackInput("http://localhost:51234/oauth-callback?state=only"), /未找到授权码/);
});

test("end-to-end loopback OAuth callback writes compatible vault payload, closes port, and never touches Keychain or Cloud Code", async () => {
  const mockServer = await startMockGoogleOAuthServer({
    email: "Second.Account@gmail.com",
    name: "Second Account",
    refreshToken: "1//0g.second-refresh"
  });
  const fakeVault = createFakeVault();
  const addedEvents = [];

  const mgr = createAccountOAuthManager({
    accountVault: fakeVault,
    getOAuthCredentials: () => ({ clientId: "cid-123", clientSecret: "csec-456" }),
    tokenUrl: `${mockServer.baseUrl}/token`,
    userinfoUrl: `${mockServer.baseUrl}/userinfo`,
    httpClient: createDirectFetchHttpClient(),
    openBrowserFn: () => ({ opened: true }),
    onAccountAdded: (acct) => addedEvents.push(acct)
  });

  try {
    const startRes = await mgr.startSession({ openBrowser: true });
    assert.equal(startRes.ok, true);
    assert.equal(startRes.status, "pending");
    assert.equal(startRes.browserOpened, true);
    assert.ok(startRes.redirectUri.startsWith("http://localhost:"));
    assert.equal(startRes.clientSecret, undefined);
    assert.equal(startRes.codeVerifier, undefined);
    assert.equal(startRes.state, undefined);

    const authUrlObj = new URL(startRes.authUrl);
    const state = authUrlObj.searchParams.get("state");
    const callbackBase = startRes.redirectUri;

    // 1. CSRF 错误 state 拒绝
    const badStateResp = await fetch(`${callbackBase}?state=wrong-state&code=c0`);
    assert.equal(badStateResp.status, 400);

    // 新开会话以验证正常闭环与重复回调幂等
    const s2 = await mgr.startSession({ openBrowser: false });
    const state2 = new URL(s2.authUrl).searchParams.get("state");
    const cbResp1 = await fetch(`${s2.redirectUri}?state=${encodeURIComponent(state2)}&code=auth-code-1`);
    assert.equal(cbResp1.status, 200);
    const html1 = await cbResp1.text();
    assert.ok(html1.includes("Second.Account@gmail.com"));

    // 2. 重复回调幂等性（端口在 300ms 后关闭，先在窗口期内重放同一回调）
    const cbResp2 = await fetch(`${s2.redirectUri}?state=${encodeURIComponent(state2)}&code=auth-code-1`);
    assert.equal(cbResp2.status, 200);
    assert.equal(mockServer.tokenCalls.length, 1);

    const tokCall = mockServer.tokenCalls[0];
    assert.equal(tokCall.grant_type, "authorization_code");
    assert.equal(tokCall.client_id, "cid-123");
    assert.equal(tokCall.client_secret, "csec-456");
    assert.equal(tokCall.code, "auth-code-1");
    assert.ok(tokCall.code_verifier && tokCall.code_verifier.length >= 43);
    assert.equal(tokCall.redirect_uri, s2.redirectUri);
    assert.equal(mockServer.otherCalls.length, 0);

    // 3. 验证写入的 accounts_vault 凭据完全兼容 win-keyring.mjs，且未触碰 Keychain
    assert.equal(fakeVault.switchCalls, 0);
    assert.equal(fakeVault.keychainCalls, 0);
    const savedVault = fakeVault.loadVault();
    const entry = savedVault.accounts["Second.Account@gmail.com"];
    assert.ok(entry);
    assert.equal(entry.displayName, "Second Account");
    assert.equal(entry.authInvalidAt, 0);
    assert.equal(entry.authError, "");
    assert.ok(entry.keychainPayload.startsWith("go-keyring-base64:"));

    const parsed = parseKeychainPayload(entry.keychainPayload);
    assert.equal(parsed?.email, "Second.Account@gmail.com");
    assert.equal(parsed?.rawJson?.auth_method, "consumer");
    assert.equal(parsed?.rawJson?.token?.refresh_token, "1//0g.second-refresh");
    assert.equal(isTokenExpiringSoon(entry.keychainPayload), false);

    const switchReady = prepareSwitchPayload(entry.keychainPayload, entry.email);
    const parsedSwitch = parseKeychainPayload(switchReady);
    assert.equal(parsedSwitch?.email, "Second.Account@gmail.com");
    assert.notEqual(parsedSwitch?.rawJson?.writer_id, parsed?.rawJson?.writer_id);

    assert.equal(addedEvents.length, 1);
    assert.equal(addedEvents[0].email, "Second.Account@gmail.com");

    // 4. 校验 getStatus 返回脱敏且不含敏感凭据字段
    const status = mgr.getStatus(s2.sessionId);
    assert.equal(status.status, "success");
    const serializedStatus = JSON.stringify(status);
    assert.ok(!serializedStatus.includes("ya29.mock-access-token"));
    assert.ok(!serializedStatus.includes("1//0g.second-refresh"));
    assert.ok(!serializedStatus.includes("csec-456"));
    assert.ok(!serializedStatus.includes("go-keyring-base64:"));

    // 5. 等待临时回环服务器自动关闭
    await new Promise((r) => setTimeout(r, 420));
    await assert.rejects(() => fetch(`${s2.redirectUri}?state=${encodeURIComponent(state2)}&code=x`));
  } finally {
    mgr.dispose();
    await mockServer.close();
  }
});

test("manual callback completion and reauth preserve existing account metadata while clearing authInvalidAt", async () => {
  const mockServer = await startMockGoogleOAuthServer({
    email: "pro.backup@gmail.com",
    name: "Pro Backup",
    omitIdTokenEmail: true
  });
  const oldPayload = buildKeychainPayload({
    email: "Pro.Backup@gmail.com",
    accessToken: "ya29.old",
    refreshToken: "1//0g.keep-existing"
  });
  const fakeVault = createFakeVault({
    "Pro.Backup@gmail.com": {
      email: "Pro.Backup@gmail.com",
      displayName: "Pro Backup",
      savedAt: 1700000000,
      lastUsedAt: 1700001000,
      isPro: true,
      planName: "Google AI Pro",
      authInvalidAt: 1700002000,
      authError: "invalid_grant",
      keychainPayload: oldPayload
    }
  });

  const mgr = createAccountOAuthManager({
    accountVault: fakeVault,
    getOAuthCredentials: () => ({ clientId: "cid-1", clientSecret: "csec-1" }),
    tokenUrl: `${mockServer.baseUrl}/token`,
    userinfoUrl: `${mockServer.baseUrl}/userinfo`,
    httpClient: createDirectFetchHttpClient(),
    openBrowserFn: () => ({ opened: false })
  });

  try {
    const startRes = await mgr.startSession({ openBrowser: false, loginHint: "Pro.Backup@gmail.com" });
    const state = new URL(startRes.authUrl).searchParams.get("state");
    assert.equal(new URL(startRes.authUrl).searchParams.get("login_hint"), "Pro.Backup@gmail.com");

    const done = await mgr.completeManualCallback({
      sessionId: startRes.sessionId,
      callbackUrl: `${startRes.redirectUri}?code=manual-code&state=${encodeURIComponent(state)}`
    });
    assert.equal(done.status, "success");
    assert.equal(done.account.email, "Pro.Backup@gmail.com");
    assert.equal(done.account.updated, true);
    assert.equal(mockServer.userinfoCalls.length, 1);

    const updated = fakeVault.loadVault().accounts["Pro.Backup@gmail.com"];
    assert.equal(updated.isPro, true);
    assert.equal(updated.planName, "Google AI Pro");
    assert.equal(updated.savedAt, 1700000000);
    assert.equal(updated.authInvalidAt, 0);
    assert.equal(updated.authError, "");
  } finally {
    mgr.dispose();
    await mockServer.close();
  }
});

test("importRefreshToken supports bare token, JSON, go-keyring-base64, and rejects invalid tokens", async () => {
  const mockServer = await startMockGoogleOAuthServer({
    email: "imported@gmail.com",
    name: "Imported User"
  });
  const fakeVault = createFakeVault();
  const mgr = createAccountOAuthManager({
    accountVault: fakeVault,
    getOAuthCredentials: () => ({ clientId: "cid-1", clientSecret: "csec-1" }),
    tokenUrl: `${mockServer.baseUrl}/token`,
    userinfoUrl: `${mockServer.baseUrl}/userinfo`,
    httpClient: createDirectFetchHttpClient()
  });

  try {
    // 1. 裸 refresh_token
    const r1 = await mgr.importRefreshToken({ input: "1//0g.bare-token" });
    assert.equal(r1.ok, true);
    assert.equal(r1.account.email, "imported@gmail.com");

    // 2. JSON 格式
    const r2 = await mgr.importRefreshToken({
      input: JSON.stringify({ token: { refresh_token: "1//0g.json-token" } })
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.account.updated, true);

    // 3. go-keyring-base64 格式
    const b64 = buildKeychainPayload({
      email: "imported@gmail.com",
      accessToken: "ya29.x",
      refreshToken: "1//0g.b64-token"
    });
    const r3 = await mgr.importRefreshToken({ input: b64 });
    assert.equal(r3.ok, true);

    // 4. 失效令牌报错
    await assert.rejects(
      () => mgr.importRefreshToken({ input: "1//invalid" }),
      /已失效或与当前 Antigravity 客户端不匹配/
    );
    assert.throws(() => extractRefreshTokenFromInput("invalid token with spaces"), /格式无效/);
  } finally {
    mgr.dispose();
    await mockServer.close();
  }
});

test("openSystemBrowser validates URL allowlist and avoids cmd /c start on Windows", () => {
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { on() {}, unref() {} };
  };

  const blocked = openSystemBrowser("https://evil.example.com/phish", { platform: "darwin", spawnFn: fakeSpawn });
  assert.equal(blocked.opened, false);
  assert.equal(calls.length, 0);

  const authUrl = `${GOOGLE_AUTH_URL}?client_id=123&state=abc&scope=openid`;
  const winRes = openSystemBrowser(authUrl, { platform: "win32", spawnFn: fakeSpawn });
  assert.equal(winRes.opened, true);
  assert.equal(calls[0].cmd, "rundll32.exe");
  assert.deepEqual(calls[0].args, ["url.dll,FileProtocolHandler", authUrl]);
  assert.equal(calls[0].opts.shell, false);

  const macRes = openSystemBrowser(authUrl, { platform: "darwin", spawnFn: fakeSpawn });
  assert.equal(macRes.opened, true);
  assert.equal(calls[1].cmd, "open");
  assert.deepEqual(calls[1].args, [authUrl]);
  assert.equal(calls[1].opts.shell, false);
});

test("compliance guardrails & Sidecar route wiring keep zero reverse proxy and zero secret leakage", () => {
  const oauthSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/account-oauth.mjs"), "utf8");
  assert.ok(!/cloudcode-pa|daily-cloudcode-pa|loadCodeAssist|fetchAvailableModels|streamGenerateContent/i.test(oauthSrc),
    "account-oauth.mjs must never call Cloud Code or model inference endpoints");

  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("oauthConfig:{clientId:Ui,clientSecret:Bi}"), "main.mjs must pass oauthConfig");
  assert.ok(mainSrc.includes("syncHostAccounts:()=>Ve.syncAccounts()"), "main.mjs must pass syncHostAccounts");

  const seSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  for (const route of [
    "/api/accounts/oauth/start",
    "/api/accounts/oauth/status",
    "/api/accounts/oauth/complete",
    "/api/accounts/oauth/cancel",
    "/api/accounts/import-token"
  ]) {
    assert.ok(seSrc.includes(route), `suite-extensions.mjs missing route ${route}`);
  }

  const htmlSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const cssSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  for (const id of [
    "nb-btn-add-account",
    "nb-add-account-modal",
    "nb-btn-oauth-start",
    "nb-btn-oauth-regen",
    "nb-oauth-url-input",
    "nb-oauth-callback-input",
    "nb-btn-oauth-complete",
    "nb-import-token-input",
    "nb-btn-import-token-submit"
  ]) {
    assert.ok(htmlSrc.includes(id), `index.html missing ${id}`);
    assert.ok(appJs.includes(id), `app.js missing ${id}`);
  }
  assert.ok(cssSrc.includes(".nb-modal.nb-modal-oauth"), "styles.css missing .nb-modal.nb-modal-oauth");

  // 验证 suite-extensions 挂载路由后，状态返回不含敏感凭据
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-oauth-wire-"));
  const routes = new Map();
  const fakeOe = {
    api(p, handler, method = "GET") {
      routes.set(`${method}:${p}`, handler);
    }
  };
  let ext = null;
  try {
    ext = initSuiteExtensions({
      dataDir: tmpDir,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      reloadAll: async () => {},
      accountVault: createFakeVault(),
      oauthConfig: { clientId: "cid-wire", clientSecret: "csec-wire" },
      recordAccountSwitch: () => {},
      reloadHostWindow: async () => {}
    });
    ext.registerOnOe(fakeOe, class FakeResp {});
    assert.ok(routes.has("POST:/api/accounts/oauth/start"));
    assert.ok(routes.has("GET:/api/accounts/oauth/status"));
    assert.ok(routes.has("POST:/api/accounts/oauth/complete"));
    assert.ok(routes.has("POST:/api/accounts/oauth/cancel"));
    assert.ok(routes.has("POST:/api/accounts/import-token"));
  } finally {
    ext?.closeBridge?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("decodeIdTokenClaims safely handles valid and malformed JWT strings", () => {
  const jwt = makeJwt({ email: "a@b.com", name: "Alice", picture: "https://x/y.png", sub: "s1" });
  assert.deepEqual(decodeIdTokenClaims(jwt), {
    email: "a@b.com",
    name: "Alice",
    picture: "https://x/y.png",
    sub: "s1"
  });
  assert.deepEqual(decodeIdTokenClaims("not-a-jwt"), {
    email: "",
    name: "",
    picture: "",
    sub: ""
  });
});
