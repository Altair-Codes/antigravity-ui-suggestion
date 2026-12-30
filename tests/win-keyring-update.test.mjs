import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import {
  decodeWinCredBlob,
  encodeWinCredBlob,
  parseSecurityArgs,
  parseKeychainPayload,
  isTokenExpiringSoon,
  prepareSwitchPayload,
  isUnifiedSessionActive,
  ensureUnifiedPayload,
  isNativeUnifiedOAuthPayload,
  createCrossPlatformKeychainExec,
  syncStandaloneTokenFileIfPresent
} from "../plugins/gravity-hub/sidecars/dashboard/win-keyring.mjs";
import {
  initSuiteExtensions,
  buildDetachedSyncWorkerSource,
  parseGitCloneProgressLine,
  computeArchiveDownloadProgress
} from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

function makePayload(email, tokenSuffix = "tok") {
  const json = JSON.stringify({
    id_token_email: email,
    token: {
      access_token: `ya29.${tokenSuffix}`,
      refresh_token: `1//0g.${tokenSuffix}`,
      expiry: "2099-01-01T00:00:00Z"
    }
  });
  return "go-keyring-base64:" + Buffer.from(json, "utf8").toString("base64");
}

test("decodeWinCredBlob and encodeWinCredBlob support UTF-8 and UTF-16LE roundtrip", () => {
  const p1 = makePayload("alice@gmail.com", "a1");
  const dUtf8 = decodeWinCredBlob(Buffer.from(p1, "utf8"));
  assert.deepEqual(dUtf8, { payload: p1, encoding: "utf8" });
  assert.equal(encodeWinCredBlob(dUtf8.payload, dUtf8.encoding).toString("utf8"), p1);

  const p2 = makePayload("bob@gmail.com", "b2");
  const u16WithNull = Buffer.concat([Buffer.from(p2, "utf16le"), Buffer.from([0, 0])]);
  const dUtf16 = decodeWinCredBlob(u16WithNull);
  assert.deepEqual(dUtf16, { payload: p2, encoding: "utf16le" });
  assert.equal(encodeWinCredBlob(dUtf16.payload, dUtf16.encoding).toString("utf16le"), p2);

  const rawJson = JSON.stringify({ id_token_email: "carol@gmail.com", refresh_token: "1//r" });
  const dJson16 = decodeWinCredBlob(Buffer.from(rawJson, "utf16le"));
  assert.deepEqual(dJson16, { payload: rawJson, encoding: "utf16le" });

  assert.equal(decodeWinCredBlob(Buffer.alloc(0)), null);
  assert.equal(decodeWinCredBlob(null), null);
});

test("parseSecurityArgs extracts service, account, and secret", () => {
  assert.deepEqual(
    parseSecurityArgs(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]),
    { action: "find", service: "gemini", account: "antigravity", secret: "" }
  );
  assert.deepEqual(
    parseSecurityArgs(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", "secret-val"]),
    { action: "add", service: "gemini", account: "antigravity", secret: "secret-val" }
  );
});

test("createCrossPlatformKeychainExec handles Windows dual-account capture, cache invalidation, and switch writeback", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-wincred-test-"));
  const appStoragePath = path.join(tmpRoot, "app_storage.json");
  fs.writeFileSync(appStoragePath, JSON.stringify({ "agy.onboarding.lastLoginUsername": "first@gmail.com" }), "utf8");

  try {
    let activeTarget = "LegacyGeneric:target=gemini:antigravity";
    let activeBlob = Buffer.from(makePayload("first@gmail.com", "1"), "utf16le");
    let callCount = 0;
    const calls = [];

    const mockExec = (file, args, opts) => {
      callCount++;
      calls.push({ file, args, mode: opts?.env?.AG_WINCRED_MODE, env: opts?.env });
      if (opts?.env?.AG_WINCRED_MODE === "find") {
        return JSON.stringify({
          Found: true,
          TargetName: activeTarget,
          UserName: "antigravity",
          Persist: 2,
          BlobBase64: activeBlob.toString("base64")
        });
      }
      if (opts?.env?.AG_WINCRED_MODE === "add") {
        activeTarget = opts.env.AG_WINCRED_TARGET;
        activeBlob = Buffer.from(opts.env.AG_WINCRED_BLOB_B64, "base64");
        return JSON.stringify({ ok: true, win32Error: 0 });
      }
      throw new Error("unexpected call");
    };

    const execCmd = createCrossPlatformKeychainExec({
      storageDir: tmpRoot,
      platform: "win32",
      execFileSyncFn: mockExec,
      appStoragePath
    });

    // 首次读取命中账号 1，并落盘非敏感 win_cred_meta.json（保留 targetName 与 utf16le 编码）
    const p1 = execCmd(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]);
    assert.equal(p1, makePayload("first@gmail.com", "1"));
    assert.equal(callCount, 1);

    const meta = JSON.parse(fs.readFileSync(path.join(tmpRoot, "win_cred_meta.json"), "utf8"));
    assert.equal(meta.targetName, "LegacyGeneric:target=gemini:antigravity");
    assert.equal(meta.blobEncoding, "utf16le");

    // 4 秒缓存命中，不重复拉起 PowerShell
    const p1Cached = execCmd(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]);
    assert.equal(p1Cached, p1);
    assert.equal(callCount, 1);

    // 模拟用户在 Windows 桌面端登录第二个账号并触发 app_storage.json 更新
    const p2Expected = makePayload("second@gmail.com", "2");
    activeBlob = Buffer.from(p2Expected, "utf16le");
    fs.writeFileSync(appStoragePath, JSON.stringify({ "agy.onboarding.lastLoginUsername": "second@gmail.com" }), "utf8");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(appStoragePath, future, future);

    const p2 = execCmd(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]);
    assert.equal(p2, p2Expected);
    assert.equal(callCount, 2);

    // 切回账号 1，应按原 targetName 与 utf16le 编码写回并立即清空读缓存
    execCmd(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", p1]);
    assert.equal(callCount, 3);
    assert.equal(calls[2].env.AG_WINCRED_TARGET, "LegacyGeneric:target=gemini:antigravity");
    assert.equal(decodeWinCredBlob(activeBlob)?.payload, p1);

    const pAfterSwitch = execCmd(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]);
    assert.equal(pAfterSwitch, p1);
    assert.equal(callCount, 4);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Windows hot-update script, Sidecar wiring, and UI progress feedback stay intact", () => {
  const psBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  assert.deepEqual([...psBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  const psTxt = psBuf.toString("utf8");
  assert.match(psTxt, /param\(\s*\[switch\]\$UpdateOnly\s*\)/);
  assert.ok(psTxt.includes("if ($UpdateOnly)"), "install-win.ps1 must handle -UpdateOnly fast path");
  assert.ok(psTxt.includes("-TimeoutSec 12"), "install-win.ps1 must bound agy CLI download timeout");
  const idxSidecarPatch = psTxt.indexOf("已完成 3 个纯 Node.js 扩展的 Windows 启动配置校验");
  const idxWriteVer = psTxt.indexOf('"suite-version.json"');
  assert.ok(idxSidecarPatch > 0 && idxWriteVer > idxSidecarPatch, "suite-version.json must be written AFTER sidecar/plugin copy");

  const seTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(seTxt.includes('"-UpdateOnly"'), "runOneClickUpdate must pass -UpdateOnly on Windows");
  assert.match(seTxt, /function notifyHistoryAccount[\s\S]*accountVault\.saveCurrentAccount/);

  const mainTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainTxt.includes('./win-keyring.mjs'), "main.mjs must import ./win-keyring.mjs");
  assert.ok(mainTxt.includes("execKeychainCmd:_createKeychainExec"), "main.mjs must wire cross-platform keychain executor");
  assert.ok(mainTxt.includes("onAccountSwitch:"), "main.mjs must hook onAccountSwitch auto-save");

  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const hintPhrase = "如果无法热更新，请执行安装脚本手动更新，或让 Antigravity 帮您更新";
  assert.ok(cJs.includes("ag-ut-status") && cJs.includes("completeUpdateSuccess"), "custom.js update toast must show inline progress & verify after catch");
  assert.ok(cJs.includes(hintPhrase), "custom.js must include manual update fallback hint");
  assert.ok(cCss.includes("#ag-suite-update-toast .ag-ut-status") && cCss.includes("#ag-suite-update-toast .ag-ut-hint"), "custom.css must style .ag-ut-status and .ag-ut-hint");
  assert.ok(fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8").includes(hintPhrase), "index.html must include manual update fallback hint");
  assert.ok(fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8").includes(hintPhrase), "app.js must include manual update fallback hint");
  assert.equal(cJs, fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8"));
  assert.equal(cCss, fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8"));
});

test("i18n.override.json release asset is removed and installers stop deploying host translation dicts", () => {
  assert.equal(fs.existsSync(path.resolve("plugin_data/gravity-hub/i18n.override.json")), false, "plugin_data/gravity-hub/i18n.override.json must not exist");
  assert.equal(fs.existsSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/i18n.override.json")), false, "user/i18n.override.json must not exist");
  const macSh = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  const winPs = fs.readFileSync(path.resolve("install-win.ps1"), "utf8");
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(!macSh.includes('for f in custom.css custom.js i18n.override.json'), "install-mac.sh must not copy i18n.override.json");
  assert.ok(!winPs.includes('"custom.css", "custom.js", "i18n.override.json"'), "install-win.ps1 must not copy i18n.override.json");
  assert.ok(!macSh.includes('rm -f "$GRAVITY_DATA_DST/i18n.override.json"'), "install-mac.sh must preserve user backup i18n.override.json");
  assert.ok(!mainSrc.includes("i18n.override.json"), "main.mjs must not read or seed i18n.override.json");
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(!cJs.includes("onSidebarProjectContextMenu"), "custom.js must not hijack native OS right-click context menu for translation");
});

test("parseKeychainPayload handles token without id_token_email and prepareSwitchPayload rotates writer_id", () => {
  const newFormatJson = JSON.stringify({
    token: {
      access_token: "ya29.new",
      token_type: "Bearer",
      refresh_token: "1//0g.new",
      expiry: "2026-12-01T12:00:00+08:00"
    },
    auth_method: "consumer",
    writer_id: "OLD_WRITER_ID_123"
  });
  const newFormatPayload = "go-keyring-base64:" + Buffer.from(newFormatJson, "utf8").toString("base64");
  assert.equal(parseKeychainPayload(newFormatPayload, ""), null);
  const parsed = parseKeychainPayload(newFormatPayload, "fourth@gmail.com");
  assert.equal(parsed?.email, "fourth@gmail.com");
  assert.equal(parsed?.payload, newFormatPayload);

  const switched = prepareSwitchPayload(newFormatPayload, "fourth@gmail.com");
  assert.ok(switched.startsWith("go-keyring-base64:"));
  const switchedJson = JSON.parse(Buffer.from(switched.slice(18), "base64").toString("utf8"));
  assert.equal(switchedJson.id_token_email, "fourth@gmail.com");
  assert.notEqual(switchedJson.writer_id, "OLD_WRITER_ID_123");
  assert.ok(switchedJson.writer_id.length >= 32);
});

test("Auto-switch exempts bounce-back cooldown and triggers post-switch anti-bounce recovery", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoswitch-bounce-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acctA@gmail.com";
  let switchCalls = [];
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "acctA@gmail.com", isCurrent: activeEmail === "acctA@gmail.com" },
        { email: "acctB@gmail.com", isCurrent: activeEmail === "acctB@gmail.com" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault
  });

  try {
    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(bridge?.origin);

    const callBridge = (p, opts = {}) =>
      fetch(`${bridge.origin}${p}`, {
        ...opts,
        headers: { "X-Suite-Token": bridge.token, "Content-Type": "application/json", ...(opts.headers || {}) }
      }).then((r) => r.json());

    await callBridge("/api/suite-auto-switch", {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        poolKey: "gemini-weekly",
        weeklyEnabled: true,
        thresholdPct: 10,
        fiveHourEnabled: true,
        fiveHourThresholdPct: 10,
        cooldownMinutes: 10,
        reloadWindow: false
      })
    });

    const mkQuota = (email, fiveH, nowTs) => ({
      email,
      now: nowTs,
      agentBusy: false,
      groups: [
        {
          key: "gemini-weekly",
          weeklyBucketId: "gemini-weekly",
          label: "Gemini 核心池",
          weeklyPct: 50,
          fiveHourPct: fiveH
        }
      ]
    });

    const t0 = Date.now();
    // 第 1 次触线进入 1/2 确认
    const r1 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 10, t0)) });
    assert.equal(r1.autoSwitch.reason, "confirming_1_of_2");

    // 4 秒后第 2 次实测确认，应切换至 acctB
    const r2 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 10, t0 + 4000)) });
    assert.equal(r2.autoSwitch.triggered, true);
    assert.equal(r2.autoSwitch.toEmail, "acctB@gmail.com");
    assert.deepEqual(switchCalls, ["acctB@gmail.com"]);

    // 模拟 30 秒后客户端在 90 秒守护期内被弹回 acctA：立即触发防弹回纠偏切回 acctB
    const r3 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 1, t0 + 34000)) });
    assert.equal(r3.autoSwitch.triggered, true);
    assert.equal(r3.autoSwitch.bounceRecovered, true);
    assert.equal(r3.autoSwitch.toEmail, "acctB@gmail.com");
    assert.deepEqual(switchCalls, ["acctB@gmail.com", "acctB@gmail.com"]);

    // 模拟 3 分钟后（已超过 90 秒防弹回守护期，但仍在 10 分钟冷却期内）再次看到旧号 acctA 且额度 <=10%：豁免长冷却并重新切换至 acctB
    const r4 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 1, t0 + 180000)) });
    assert.equal(r4.autoSwitch.reason, "confirming_1_of_2");
    const r5 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 1, t0 + 184000)) });
    assert.equal(r5.autoSwitch.triggered, true);
    assert.equal(r5.autoSwitch.toEmail, "acctB@gmail.com");
    assert.equal(switchCalls.length, 3);
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("isTokenExpiringSoon detects expired/expiring tokens and prepareSwitchPayload applies tokenPatch", () => {
  const baseNow = Date.parse("2026-12-01T12:00:00Z");
  const mkTok = (expiry, accessToken = "ya29.orig") => {
    const obj = {
      id_token_email: "acct@gmail.com",
      writer_id: "ORIG_WRITER",
      token: { access_token: accessToken, refresh_token: "1//0g.ref", expiry }
    };
    return "go-keyring-base64:" + Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
  };

  assert.equal(isTokenExpiringSoon(mkTok("2026-12-01T11:50:00Z"), 5 * 60 * 1000, baseNow), true);
  assert.equal(isTokenExpiringSoon(mkTok("2026-12-01T12:04:00Z"), 5 * 60 * 1000, baseNow), true);
  assert.equal(isTokenExpiringSoon(mkTok("2026-12-01T12:50:00Z"), 5 * 60 * 1000, baseNow), false);
  assert.equal(isTokenExpiringSoon(mkTok("2026-12-01T12:50:00Z", ""), 5 * 60 * 1000, baseNow), true);

  const patched = prepareSwitchPayload(mkTok("2026-12-01T11:50:00Z"), "acct@gmail.com", {
    access_token: "ya29.refreshed",
    expiry: "2026-12-01T12:50:00.000Z"
  });
  const parsed = JSON.parse(Buffer.from(patched.slice(18), "base64").toString("utf8"));
  assert.equal(parsed.id_token_email, "acct@gmail.com");
  assert.notEqual(parsed.writer_id, "ORIG_WRITER");
  assert.equal(parsed.token.access_token, "ya29.refreshed");
  assert.equal(parsed.token.expiry, "2026-12-01T12:50:00.000Z");
  assert.equal(isTokenExpiringSoon(patched, 5 * 60 * 1000, baseNow), false);
});

test("notifyManualAccountSwitch clears pendingSwitchGuard and confirming prewarms candidate token", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-manual-guard-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acctA@gmail.com";
  const switchCalls = [];
  const prewarmCalls = [];
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "acctA@gmail.com", isCurrent: activeEmail === "acctA@gmail.com" },
        { email: "acctB@gmail.com", isCurrent: activeEmail === "acctB@gmail.com" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    refreshAccountBeforeSwitch: async (email) => {
      prewarmCalls.push(email);
      return { refreshed: true };
    },
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault
  });

  try {
    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(bridge?.origin);
    const callBridge = (p, opts = {}) =>
      fetch(`${bridge.origin}${p}`, {
        ...opts,
        headers: { "X-Suite-Token": bridge.token, "Content-Type": "application/json", ...(opts.headers || {}) }
      }).then((r) => r.json());

    await callBridge("/api/suite-auto-switch", {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        poolKey: "gemini-weekly",
        weeklyEnabled: true,
        thresholdPct: 10,
        fiveHourEnabled: true,
        fiveHourThresholdPct: 10,
        cooldownMinutes: 10,
        reloadWindow: false
      })
    });

    const mkHealthyOrHit = (email, fiveH, nowTs) => ({
      email,
      now: nowTs,
      agentBusy: false,
      groups: [
        {
          key: "gemini-weekly",
          weeklyBucketId: "gemini-weekly",
          label: "Gemini 核心池",
          weeklyPct: 50,
          fiveHourPct: fiveH
        }
      ]
    });

    const t0 = Date.now();
    const r1 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkHealthyOrHit("acctA@gmail.com", 10, t0)) });
    assert.equal(r1.autoSwitch.reason, "confirming_1_of_2");
    assert.deepEqual(prewarmCalls, ["acctB@gmail.com"]);

    const r2 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkHealthyOrHit("acctA@gmail.com", 10, t0 + 4000)) });
    assert.equal(r2.autoSwitch.triggered, true);
    assert.equal(r2.autoSwitch.toEmail, "acctB@gmail.com");
    assert.equal(switchCalls.length, 1);

    // 用户手动切回 acctA：应清空 90 秒防回弹守护哨兵
    activeEmail = "acctA@gmail.com";
    ext.notifyManualAccountSwitch("acctA@gmail.com");

    // 紧接着 10 秒后上报 acctA 额度为 40%（健康）或触发中但尚未达到 2/2 确认，都不应触发 bounceRecovered
    const r3 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkHealthyOrHit("acctA@gmail.com", 40, t0 + 14000)) });
    assert.equal(Boolean(r3.autoSwitch.bounceRecovered), false);
    assert.equal(r3.autoSwitch.triggered, false);
    assert.equal(switchCalls.length, 1);
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("main.mjs wires refreshAccountBeforeSwitch and notifyManualAccountSwitch for manual switch", () => {
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("isTokenExpiringSoon as _isTokenExpiringSoon"));
  assert.ok(mainSrc.includes("async refreshAccountBeforeSwitch("));
  assert.ok(mainSrc.includes("notifyManualAccountSwitch"));
  assert.ok(mainSrc.includes("__agSuiteNotifyManualSwitch"));
  assert.ok(mainSrc.includes("async triggerHostQuotaRefresh()"));
});

test("Manual quota refresh honors SidecarApp e.refresh query object and triggers CDP host fallback", async () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-manual-quota-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let hostFallbackCount = 0;
  const routes = new Map();
  const fakeOe = {
    api(p, handler, method = "POST") {
      routes.set(`${method.toUpperCase()} ${p}`, handler);
    }
  };
  let extRef = null;
  extRef = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    triggerHostQuotaRefresh: async () => {
      hostFallbackCount += 1;
      const postHandler = routes.get("POST /api/suite-quota");
      postHandler({
        email: "live@gmail.com",
        planName: "Pro",
        groups: [
          {
            key: "gemini-weekly",
            weeklyBucketId: "gemini-weekly",
            label: "Gemini 核心池",
            weeklyPct: 88,
            fiveHourPct: 95
          }
        ]
      });
      return true;
    }
  });

  try {
    extRef.registerOnOe(fakeOe, class {});
    const postQuota = routes.get("POST /api/suite-quota");
    const getQuota = routes.get("GET /api/suite-quota");
    assert.ok(typeof postQuota === "function" && typeof getQuota === "function");

    // 预置旧缓存
    postQuota({
      email: "live@gmail.com",
      now: Date.now() - 10000,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 90, fiveHourPct: 99 }]
    });

    // SidecarApp GET /api/suite-quota?refresh=1 仅传第 1 参数 e={refresh:"1"}，第 2 参数 req 为 undefined
    const res = await getQuota({ refresh: "1" });
    assert.equal(res.ok, true);
    assert.equal(hostFallbackCount, 1);
    assert.equal(res.refreshed, true);
    assert.equal(res.source, "live");
    assert.equal(res.data.groups[0].weeklyPct, 88);
    assert.equal(res.data.groups[0].fiveHourPct, 95);

    // 验证前端双卡片、宿主浮窗与样式均有手动刷新入口
    const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
    const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
    assert.ok(idxHtml.includes("nb-btn-refresh-quota") && idxHtml.includes("nb-btn-refresh-vault-quota"));
    assert.ok(appJs.includes("runManualQuotaRefresh") && appJs.includes("nb-btn-refresh-vault-quota"));
    assert.ok(cJs.includes("nb-qp-refresh-btn") && cJs.includes("quotaState.inFlightPromise"));
    assert.ok(cCss.includes(".nb-qp-refresh-btn"));
  } finally {
    if (prevLsAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevCsrf !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevCsrf;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    extRef.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Hot-update fixes: dynamic bridgeFetch, macOS --update-only atomic sync, and tarball fallback stay wired", () => {
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const shSrc = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");

  assert.ok(cJs.includes("window.__AG_SUITE_BRIDGE__ || bridge"));
  assert.ok(cJs.includes("window.__ag_suite_render_update_toast = renderUpdateToast"));
  assert.ok(cJs.includes('dataset.updating = "1"'));

  assert.ok(shSrc.includes("--update-only"));
  assert.ok(shSrc.includes("GRAVITY_NODE_BIN"));
  assert.ok(shSrc.includes("--exclude='sidecar.json'"));

  assert.ok(extSrc.includes("function buildProxyChildEnv("));
  assert.ok(extSrc.includes("codeload.github.com/Altair-Codes/antigravity-ui-suggestion"));
  assert.ok(extSrc.includes('"--update-only"'));
  assert.ok(extSrc.includes("suite-bridge-secret.json") && extSrc.includes("detachedLaunched"));
  assert.ok(cJs.includes("BRIDGE_FALLBACK_ORIGINS"));
});

test("Persistent bridgeToken, offline reset button, and two-pass stale candidate fallback work without ping-pong", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-offline-reset-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acct1@gmail.com";
  const switchCalls = [];
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "acct1@gmail.com", isCurrent: activeEmail === "acct1@gmail.com" },
        { email: "acct2@gmail.com", isCurrent: activeEmail === "acct2@gmail.com" },
        { email: "acct3@gmail.com", isCurrent: activeEmail === "acct3@gmail.com" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };

  // 1. 验证重启 Sidecar 后 bridgeToken 持久化不变
  const ext1 = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  await ext1.waitReady();
  const b1 = ext1.getBridgeInfo();
  assert.ok(b1?.token && b1.token.length >= 32);
  ext1.closeBridge();

  const ext2 = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    await ext2.waitReady();
    const b2 = ext2.getBridgeInfo();
    assert.equal(b2.token, b1.token, "bridgeToken must persist across Sidecar restarts");

    const routes = new Map();
    ext2.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postQuota = routes.get("POST /api/suite-quota");
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");

    const now0 = Date.parse("2026-12-01T08:00:00Z");
    const futureWeekly = "2026-12-06T08:00:00Z";
    const futureFiveH = "2026-12-01T12:00:00Z";

    // 开启自动切号（周<=10%, 5h<=10%, 冷却 1 分钟）
    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 1,
      reloadWindow: false
    });

    // 预置快照：acct2 2 小时前周额度 4%（未到重置时间），acct3 1 小时前周额度 100%
    postQuota({
      email: "acct2@gmail.com",
      now: now0 - 2 * 3600 * 1000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 4, weeklyResetTime: futureWeekly, fiveHourPct: 80, fiveHourResetTime: futureFiveH }]
    });
    postQuota({
      email: "acct3@gmail.com",
      now: now0 - 3600 * 1000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 100, weeklyResetTime: futureWeekly, fiveHourPct: 100, fiveHourResetTime: futureFiveH }]
    });
    postQuota({
      email: "acct1@gmail.com",
      now: now0,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 90, weeklyResetTime: futureWeekly, fiveHourPct: 60, fiveHourResetTime: futureFiveH }]
    });

    // 第 1 轮健康优先：即使 acct2 快照超过 30 分钟，也应跳过已知周 4% 的 acct2，优先把 acct3 作为下一顺位
    const stBefore = getAuto({ now: now0 });
    assert.equal(stBefore.nextTargetEmail, "acct3@gmail.com");

    // 2. 当 acct3 也曾在 45 分钟前耗尽到 5%（全员快照均 <=10%）时，第 2 轮兜底应挑 >=30m 的 acct2 实测一次
    postQuota({
      email: "acct3@gmail.com",
      now: now0 - 45 * 60 * 1000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 5, weeklyResetTime: futureWeekly, fiveHourPct: 5, fiveHourResetTime: futureFiveH }]
    });
    const stFallback = getAuto({ now: now0 });
    assert.equal(stFallback.nextTargetEmail, "acct2@gmail.com");

    // 3. 点击「✓ 标记离线已重置」：仅离线账号（acct2/acct3）变为 100% 且带 manualResetAt，当前在线 acct1 保持 90%/60%
    const stAfterReset = postAuto({ resetOfflineSnapshots: true, now: now0 + 1000 });
    const a1 = stAfterReset.accounts.find((a) => a.email === "acct1@gmail.com");
    const a2 = stAfterReset.accounts.find((a) => a.email === "acct2@gmail.com");
    const a3 = stAfterReset.accounts.find((a) => a.email === "acct3@gmail.com");
    assert.equal(a1.pools.find((p) => p.key === "gemini-weekly").weeklyPct, 90);
    assert.equal(a1.manualResetAt, 0);
    assert.equal(a2.pools.find((p) => p.key === "gemini-weekly").weeklyPct, 100);
    assert.ok(a2.manualResetAt > 0);
    assert.equal(a3.pools.find((p) => p.key === "gemini-weekly").weeklyPct, 100);
    assert.ok(a3.manualResetAt > 0);

    const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    assert.ok(idxHtml.includes("nb-btn-reset-offline-quota"));
    assert.ok(appJs.includes("resetOfflineSnapshots") && appJs.includes("fmtShortReset"));
  } finally {
    ext2.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Account privacy masking persists maskAccounts pref and masks cockpit email displays", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-mask-pref-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const ext = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub") });
  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const getPrefs = routes.get("GET /api/suite-account-prefs");
    const postPrefs = routes.get("POST /api/suite-account-prefs");

    assert.equal(getPrefs().maskAccounts, false);
    const savedOn = postPrefs({ maskAccounts: true });
    assert.equal(savedOn.maskAccounts, true);
    assert.equal(getPrefs().maskAccounts, true);
    const savedOff = postPrefs({ maskAccounts: false });
    assert.equal(savedOff.maskAccounts, false);

    const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const cssTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    assert.ok(idxHtml.includes("nb-btn-mask-accounts"));
    assert.ok(cssTxt.includes(".nb-btn.ghost.is-active"));
    assert.ok(appJs.includes("maskAccountEmail") && appJs.includes("maskEmailsInText"));

    // 校验脱敏函数风格：从开头到 @ 前全部等长替换为 *（如 song2219463270@gmail.com -> **************@gmail.com）
    const fnMatch = appJs.match(
      /function maskAccountLocal[\s\S]*?function maskEmailsInText[\s\S]*?return raw\.replace\([^\n]+\);\s*\}/
    );
    assert.ok(fnMatch);
    const buildMaskers = new Function(
      "maskAccountsState",
      `${fnMatch[0]} return { maskAccountLocal, maskAccountEmail, maskEmailsInText };`
    );
    const maskOn = buildMaskers(true);
    const maskOff = buildMaskers(false);
    assert.equal(maskOn.maskAccountLocal("song2219463270"), "**************");
    assert.equal(maskOn.maskAccountLocal("abcd"), "****");
    assert.equal(maskOn.maskAccountLocal("a"), "*");
    assert.equal(maskOn.maskAccountEmail("song2219463270@gmail.com"), "**************@gmail.com");
    assert.equal(maskOn.maskAccountEmail("ab@gmail.com"), "**@gmail.com");
    assert.equal(
      maskOn.maskEmailsInText("下一顺位：song2219463270@gmail.com → pen1234980@gmail.com"),
      "下一顺位：**************@gmail.com → **********@gmail.com"
    );
    assert.equal(maskOff.maskAccountLocal("song2219463270"), "song2219463270");
    assert.equal(maskOff.maskAccountEmail("song2219463270@gmail.com"), "song2219463270@gmail.com");
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Model selector keeps visual spacing and main.mjs coreRuntimeJs removes built-in host translation dicts and observer", async () => {
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  const cssSrc = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  assert.ok(cssSrc.includes('button[data-testid="model-selector-trigger"] span [class*="opacity-"]'), "custom.css must space effort span");
  assert.ok(!mainSrc.includes('Se={code:"zh-CN"'), "main.mjs must remove built-in zh-CN host dictionary");
  assert.ok(!mainSrc.includes('ye={code:"ja-JP"'), "main.mjs must remove built-in ja-JP host dictionary");
  assert.ok(!mainSrc.includes('be={code:"ko-KR"'), "main.mjs must remove built-in ko-KR host dictionary");
  assert.ok(!mainSrc.includes("r.__ag_i18n_observer=new MutationObserver"), "main.mjs must remove host i18n MutationObserver");

  const start = mainSrc.indexOf("coreRuntimeJs:`") + "coreRuntimeJs:`".length;
  const end = mainSrc.indexOf("`}}catch{return null}})()");
  assert.ok(start > 20 && end > start, "main.mjs coreRuntimeJs bounds must be valid");
  const coreJs = new Function(`return \`${mainSrc.slice(start, end)}\``)();
  assert.doesNotThrow(() => new Function(coreJs), "coreRuntimeJs must compile cleanly");
  assert.ok(!coreJs.includes('e.title="Settings"'), "coreRuntimeJs must not overwrite host settings button title to English");
  assert.ok(mainSrc.includes('"zh-CN":{latestCall:"本轮最新调用"'), "suite telemetry tooltip must remain Chinese");
});

test("Auto-switch rotates exhausted fromEmail to tail (#N) and demotes lastSwitchFrom when accountOrder is empty", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-fifo-rotate-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "633@gmail.com";
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      // 故意让刚换下的 633 拥有较高 lastUsedAt 模拟 listAccounts 默认排序把它顶到 #2 的历史问题
      accounts: [
        { email: "270@gmail.com", isCurrent: activeEmail === "270@gmail.com" },
        { email: "633@gmail.com", isCurrent: activeEmail === "633@gmail.com" },
        { email: "616@gmail.com", isCurrent: activeEmail === "616@gmail.com" },
        { email: "592@gmail.com", isCurrent: activeEmail === "592@gmail.com" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    switchAccount: (email) => {
      activeEmail = email;
      return { success: true, email };
    }
  };

  // 场景 A：空 accountOrder + 已知 lastSwitchFrom = 633 时，默认排序自动把 633 沉至 #4 末位
  fs.writeFileSync(
    path.join(dataDir, "suite-auto-switch.json"),
    JSON.stringify({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: [],
      lastSwitchFrom: "633@gmail.com",
      lastSwitchTo: "270@gmail.com"
    }),
    "utf8"
  );
  activeEmail = "270@gmail.com";
  const extA = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    const routesA = new Map();
    extA.registerOnOe({ api(p, h, m = "POST") { routesA.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const stEmpty = routesA.get("GET /api/suite-auto-switch")({});
    assert.deepEqual(
      stEmpty.accounts.map((a) => a.email),
      ["270@gmail.com", "616@gmail.com", "592@gmail.com", "633@gmail.com"]
    );
    assert.equal(stEmpty.nextTargetEmail, "616@gmail.com");
  } finally {
    extA.closeBridge();
  }

  // 场景 B：有明确顺位 [633, 270, 616, 592] 时，633 触发切号至 270 后应将 270 置 #1、633 沉至 #4 队尾并持久化
  activeEmail = "633@gmail.com";
  const extB = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    const routesB = new Map();
    extB.registerOnOe({ api(p, h, m = "POST") { routesB.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routesB.get("POST /api/suite-auto-switch");
    const getAuto = routesB.get("GET /api/suite-auto-switch");
    const postQuota = routesB.get("POST /api/suite-quota");

    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 1,
      reloadWindow: false,
      accountOrder: ["633@gmail.com", "270@gmail.com", "616@gmail.com", "592@gmail.com"]
    });

    const t0 = Date.now();
    const mk633 = (nowTs) => ({
      email: "633@gmail.com",
      now: nowTs,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 77, fiveHourPct: 9 }]
    });
    const r1 = postQuota(mk633(t0));
    assert.equal(r1.autoSwitch.reason, "confirming_1_of_2");
    const r2 = postQuota(mk633(t0 + 4000));
    assert.equal(r2.autoSwitch.triggered, true);
    assert.equal(r2.autoSwitch.toEmail, "270@gmail.com");

    const stAfter = getAuto({});
    assert.deepEqual(
      stAfter.config.accountOrder,
      ["270@gmail.com", "616@gmail.com", "592@gmail.com", "633@gmail.com"]
    );
    assert.deepEqual(
      stAfter.accounts.map((a) => a.email),
      ["270@gmail.com", "616@gmail.com", "592@gmail.com", "633@gmail.com"]
    );
    assert.equal(stAfter.nextTargetEmail, "616@gmail.com");
  } finally {
    extB.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Zero host title/placeholder rewrite, multi-hop auto-switch bypasses cooldown, manual rotate, and deferred busy probe work", async () => {
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(!cJs.includes("input[placeholder]"), "custom.js must not rewrite host input placeholder attributes");
  assert.ok(!cJs.includes("data-ag-orig-placeholder"), "custom.js must not mutate data-ag-orig-placeholder");
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(!mainSrc.includes("function P_ph("), "main.mjs must remove placeholder translation hook");
  assert.ok(!mainSrc.includes('e.title="Settings"'), "main.mjs must not overwrite host settings button title");

  // 验证多跳连续换号、手动切号队列沉尾与忙碌解除、以及 disabled:true 零额度桶判定
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-multihop-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acctA@gmail.com";
  let reloadCount = 0;
  const switchCalls = [];
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "acctA@gmail.com", isCurrent: activeEmail === "acctA@gmail.com" },
        { email: "acctB@gmail.com", isCurrent: activeEmail === "acctB@gmail.com" },
        { email: "acctC@gmail.com", isCurrent: activeEmail === "acctC@gmail.com" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault,
    reloadHostWindow: async () => {
      reloadCount++;
      return true;
    }
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      orderMode: "manual",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["acctA@gmail.com", "acctB@gmail.com", "acctC@gmail.com"]
    });

    const t0 = Date.now();
    const mkLow = (email, nowTs, busy = false) => ({
      email,
      now: nowTs,
      agentBusy: busy,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 10 }]
    });

    // 1. acctA 连续两次触线：先被 busy 延后，转为 idle 后切往 acctB
    postQuota(mkLow("acctA@gmail.com", t0, true));
    const rBusy = postQuota(mkLow("acctA@gmail.com", t0 + 2000, true));
    assert.equal(rBusy.autoSwitch.reason, "deferred_agent_busy");

    const rIdle = getAuto({ busy: "0", now: t0 + 2500 });
    assert.equal(rIdle.lastEvaluation.triggered, true);
    assert.equal(rIdle.lastEvaluation.toEmail, "acctB@gmail.com");

    // 2. 切入 acctB 后仅 30 秒（远小于 10 分钟冷却）acctB 也消耗到 10%，应不被 10m 冷却阻塞，立即连续跳切至健康 acctC
    const b1 = postQuota(mkLow("acctB@gmail.com", t0 + 30000, false));
    assert.equal(b1.autoSwitch.reason, "confirming_1_of_2");
    const b2 = postQuota(mkLow("acctB@gmail.com", t0 + 32000, false));
    assert.equal(b2.autoSwitch.triggered, true);
    assert.equal(b2.autoSwitch.toEmail, "acctC@gmail.com");

    // 3. 手动切号 notifyManualAccountSwitch(acctA, acctC) 应将 acctA 置首、acctC 沉尾，并在随后 3 秒误读到旧号 acctC 时纠偏切回 acctA
    activeEmail = "acctA@gmail.com";
    ext.notifyManualAccountSwitch("acctA@gmail.com", "acctC@gmail.com");
    const stManual = getAuto({});
    assert.deepEqual(
      stManual.config.accountOrder,
      ["acctA@gmail.com", "acctB@gmail.com", "acctC@gmail.com"]
    );
    const bounceRes = postQuota(mkLow("acctC@gmail.com", Date.now() + 3000, false));
    assert.equal(bounceRes.autoSwitch.triggered, true);
    assert.equal(bounceRes.autoSwitch.bounceRecovered, true);
    assert.equal(bounceRes.autoSwitch.toEmail, "acctA@gmail.com");
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("evaluateAutoSwitch prevents self-switch when curEmail !== activeEmail and skips unhealthy activeEmail", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-desync-switch-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acctB@gmail.com";
  const saveCalls = [];
  const switchCalls = [];
  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "acctA@gmail.com", isCurrent: activeEmail === "acctA@gmail.com" },
        { email: "acctB@gmail.com", isCurrent: activeEmail === "acctB@gmail.com" },
        { email: "acctC@gmail.com", isCurrent: activeEmail === "acctC@gmail.com" }
      ]
    }),
    saveCurrentAccount: (em) => {
      saveCalls.push(em);
      return { success: true, email: activeEmail };
    },
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["acctB@gmail.com", "acctC@gmail.com", "acctA@gmail.com"]
    });

    const t0 = Date.now();
    const mkQuota = (email, fiveH, nowTs) => ({
      email,
      now: nowTs,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 50, fiveHourPct: fiveH }]
    });

    // 场景 A：Keychain 已是 acctB（健康 80%），但 LS 仍停留在已耗尽的 acctA（3%）：
    // 不得出现 fromEmail=acctB -> toEmail=acctB 自切，必须记录 acctA -> acctB 且不以 acctA 误覆盖 saveCurrentAccount
    postQuota(mkQuota("acctB@gmail.com", 80, t0));
    postQuota(mkQuota("acctA@gmail.com", 3, t0 + 1000));
    const rSw1 = postQuota(mkQuota("acctA@gmail.com", 3, t0 + 3000));
    assert.equal(rSw1.autoSwitch.triggered, true);
    assert.equal(rSw1.autoSwitch.fromEmail, "acctA@gmail.com");
    assert.equal(rSw1.autoSwitch.toEmail, "acctB@gmail.com");
    assert.notEqual(rSw1.autoSwitch.fromEmail, rSw1.autoSwitch.toEmail);
    assert.ok(!saveCalls.includes("acctA@gmail.com"), "desynced curEmail must not call saveCurrentAccount");
    const st1 = getAuto({});
    assert.equal(st1.switchHistory[0].fromEmail, "acctA@gmail.com");
    assert.equal(st1.switchHistory[0].toEmail, "acctB@gmail.com");
    assert.equal(st1.config.accountOrder[st1.config.accountOrder.length - 1], "acctA@gmail.com");

    // 场景 B：Keychain 为 acctB（同样不健康 5%），LS 停留在 acctA（3%）：
    // 必须同时跳过 acctA 与 acctB，选中健康的 acctC，绝不发生 acctB -> acctB
    postQuota(mkQuota("acctB@gmail.com", 5, t0 + 25000));
    postQuota(mkQuota("acctA@gmail.com", 3, t0 + 26000));
    const rSw2 = postQuota(mkQuota("acctA@gmail.com", 3, t0 + 28000));
    assert.equal(rSw2.autoSwitch.triggered, true);
    assert.equal(rSw2.autoSwitch.fromEmail, "acctA@gmail.com");
    assert.equal(rSw2.autoSwitch.toEmail, "acctC@gmail.com");
    assert.notEqual(rSw2.autoSwitch.fromEmail, rSw2.autoSwitch.toEmail);
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("security & self-healing regression checks across hub, explorer, vault and installers", () => {
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("--data-binary") && mainSrc.includes("@-") && mainSrc.includes("ch.stdin.end(n)"), "refreshAccessToken must pass form body via stdin");
  assert.ok(!mainSrc.includes('"-d",n,"https://oauth2.googleapis.com/token"'), "OAuth secrets must not be passed in curl argv");
  assert.ok(!mainSrc.includes("r.__ag_i18n_observer=new MutationObserver") && !mainSrc.includes("i18n.override.json"), "main.mjs must remove host i18n observer and override dict loading");

  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(extSrc.includes("crypto.timingSafeEqual"), "bridge token verification must use constant-time comparison");

  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(cJs.includes("isSidecarSlotStuck") && cJs.includes("findAuxTabCloseBtn") && !cJs.includes("scheduleSidecarBootWatchdog") && cJs.includes("clickedKey"), "custom.js must keep on-demand sidecar stuck-spinner self-healing without boot watchdog");
  assert.ok(cJs.includes(".map((x) => `<li>${escHtml(x)}</li>`)") && cJs.includes("escHtml(info.latestVersion"), "renderUpdateToast must escape remote highlights and version strings");

  const explorerMain = fs.readFileSync(path.resolve("plugins/gravity-explorer/sidecars/panel/main.mjs"), "utf8");
  assert.ok(!explorerMain.includes("cmd.exe"), "gravity-explorer must not use cmd.exe /c start");
  assert.ok(explorerMain.includes("AG_OPEN_TARGET") && explorerMain.includes("Start-Process -LiteralPath $env:AG_OPEN_TARGET"));
  assert.ok(!explorerMain.includes("data?.fullPath || safeResolveInRoot"), "open-native-tab/reveal/open-os must enforce safeResolveInRoot");

  const vaultMain = fs.readFileSync(path.resolve("plugins/gravity-vault/sidecars/dock/main.mjs"), "utf8");
  assert.ok(!vaultMain.includes("cmd.exe"), "gravity-vault must not use cmd.exe /c start");
  assert.ok(vaultMain.includes("Start-Process -LiteralPath $env:AG_OPEN_TARGET"));

  const macSh = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  assert.ok(macSh.includes('if [ "$UPDATE_ONLY" -eq 0 ] || [ ! -f "$cfg_dst" ]; then'), "install-mac.sh --update-only must preserve existing config.json");

  const winBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  assert.deepEqual([...winBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  assert.ok(winBuf.toString("utf8").includes("(-not $UpdateOnly) -or (-not (Test-Path $cfgDst))"), "install-win.ps1 -UpdateOnly must preserve existing config.json");
});

test("Account usage distribution supports default merged view, split expand toggle, and prefs persistence", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-acct-view-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const ext = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub") });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const getPrefs = routes.get("GET /api/suite-account-prefs");
    const postPrefs = routes.get("POST /api/suite-account-prefs");

    assert.equal(getPrefs().accountViewMode, "merged");
    assert.equal(postPrefs({ accountViewMode: "split" }).accountViewMode, "split");
    assert.equal(getPrefs().accountViewMode, "split");
    assert.equal(postPrefs({ accountViewMode: "invalid" }).accountViewMode, "merged");
    assert.equal(postPrefs({ accountViewMode: "merged" }).accountViewMode, "merged");

    const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    const cssTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");

    assert.ok(idxHtml.includes('id="nb-accounts-view-seg"') && idxHtml.includes('data-mode="merged"') && idxHtml.includes('data-mode="split"'));
    assert.ok(appJs.includes("buildMergedHeatmapHtml") && appJs.includes("data-nb-toggle-acct-view") && appJs.includes("分账号额度消耗"));
    assert.ok(cssTxt.includes(".nb-acct-expand-btn") && cssTxt.includes(".nb-merged-track") && cssTxt.includes('html[data-theme="light"] .nb-acct-expand-btn'));
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Cross-platform autoEnsureCdpModeOnStartup and Windows taskbar shortcut patching stay intact", () => {
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(extSrc.includes("isLocalCdpLive"), "suite-extensions must verify live DevToolsActivePort before skipping/triggering relaunch");
  assert.ok(extSrc.includes("findWindowsAntigravityProcess"), "suite-extensions must detect non-CDP Antigravity.exe on Windows");
  assert.match(extSrc, /autoEnsureCdpModeOnStartup[\s\S]*process\.platform !== "darwin" && process\.platform !== "win32"/);
  assert.ok(extSrc.includes("if (!isBridgeTestEnv)"), "autoEnsureCdpModeOnStartup must not trigger during test runs");

  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("isCdpConnected:()=>Ve.getTargetCount()>0"), "main.mjs must wire isCdpConnected into _initSuiteExt");

  const psBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  assert.deepEqual([...psBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  const psTxt = psBuf.toString("utf8");
  assert.ok(psTxt.includes("User Pinned\\TaskBar") && psTxt.includes("CommonDesktopDirectory"), "install-win.ps1 must patch taskbar and public shortcuts");
});

test("auto-switch pre-refreshes expiring candidate tokens asynchronously, blocks invalid_grant, and purges deprecated Argon pool", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-auth-argon-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  // 预置包含遗留 gemini-argon-wtu-weekly 与历史快照的配置，验证加载时自动迁移清理
  fs.writeFileSync(
    path.join(dataDir, "suite-auto-switch.json"),
    JSON.stringify({
      enabled: true,
      poolKey: "gemini-argon-wtu-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["cur@gmail.com", "bad@gmail.com", "good@gmail.com"],
      accountQuotaSnapshots: {
        "bad@gmail.com": {
          updatedAt: Date.now() - 1000,
          "gemini-weekly": 95,
          "gemini-argon-wtu-weekly": 100,
          pools: {
            "gemini-weekly": { key: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 95, fiveHourPct: 100 },
            "gemini-argon-wtu-weekly": { key: "gemini-argon-wtu-weekly", label: "Gemini 4 Argon", weeklyPct: 100, fiveHourPct: 100 }
          }
        }
      }
    }, null, 2),
    "utf8"
  );

  let activeEmail = "cur@gmail.com";
  const switchCalls = [];
  const refreshCalls = [];
  let badRefreshMode = "invalid_grant";

  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: [
        { email: "cur@gmail.com", isCurrent: activeEmail === "cur@gmail.com", isPro: true, planName: "Pro" },
        { email: "bad@gmail.com", isCurrent: activeEmail === "bad@gmail.com", isPro: true, planName: "Pro" },
        { email: "good@gmail.com", isCurrent: activeEmail === "good@gmail.com", isPro: true, planName: "Pro" }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: activeEmail }),
    isAccountTokenExpiring: (email) => email !== "cur@gmail.com",
    refreshAccountBeforeSwitch: async (email) => {
      refreshCalls.push(email);
      await new Promise((r) => setTimeout(r, 15));
      if (email === "bad@gmail.com") {
        return badRefreshMode === "invalid_grant"
          ? { refreshed: false, fresh: false, invalidGrant: true, expired: true, error: "invalid_grant" }
          : { refreshed: true, fresh: true, expired: false };
      }
      if (badRefreshMode === "all_fail") {
        return { refreshed: false, fresh: false, invalidGrant: true, expired: true, error: "invalid_grant" };
      }
      return { refreshed: true, fresh: true, expired: false };
    },
    switchAccount: (email) => {
      switchCalls.push(email);
      activeEmail = email;
      return { success: true, email };
    }
  };

  const ext = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    // 1. 验证 legacy Argon poolKey 自动迁移为 gemini-weekly，且快照与 backupCount 准确
    const initState = getAuto({});
    assert.equal(initState.config.poolKey, "gemini-weekly");
    assert.equal(initState.vaultCount, 3);
    assert.equal(initState.backupCount, 2);
    const badInit = initState.accounts.find((a) => a.email === "bad@gmail.com");
    assert.ok(badInit.pools.every((p) => !/argon/i.test(p.key || p.label)));

    // 2. 上报含 Argon 池的实时配额，验证 Argon 被过滤、同步后 bad@gmail.com 因刷新 invalid_grant 被跳过而切向 good@gmail.com
    const t0 = Date.now();
    const mkPayload = (nowTs) => ({
      email: "cur@gmail.com",
      now: nowTs,
      agentBusy: false,
      groups: [
        { key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 5 },
        { key: "gemini-argon-wtu-weekly", weeklyBucketId: "gemini-argon-wtu-weekly", label: "Gemini 4 Argon", weeklyPct: 100, fiveHourPct: 100 }
      ]
    });
    const r1 = postQuota(mkPayload(t0));
    assert.equal(r1.autoSwitch.reason, "confirming_1_of_2");

    const r2 = postQuota(mkPayload(t0 + 2500));
    // 绝不同步写入过期 Token！必须先返回 pendingRefresh: true
    assert.equal(r2.autoSwitch.triggered, false);
    assert.equal(r2.autoSwitch.pendingRefresh, true);
    assert.equal(switchCalls.length, 0);

    // 等待异步预刷新链完成
    await new Promise((r) => setTimeout(r, 90));
    assert.deepEqual(refreshCalls, ["bad@gmail.com", "good@gmail.com"]);
    assert.deepEqual(switchCalls, ["good@gmail.com"], "must skip invalid_grant bad@gmail.com and switch directly to good@gmail.com");

    const afterState = getAuto({});
    assert.ok(afterState.accounts.find((a) => a.email === "bad@gmail.com")?.authInvalid, "failed candidate should be flagged authInvalid");
    assert.ok(afterState.accounts.every((a) => a.pools.every((p) => !/argon/i.test(p.key || p.label))));
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 3. 当全部备选账号刷新均失败时，完全阻止切换并暴露 autoSwitchWarning
  const tmpFailRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-all-auth-fail-"));
  const failDataDir = path.join(tmpFailRoot, "data");
  fs.mkdirSync(failDataDir, { recursive: true });
  const failSwitchCalls = [];
  const failVault = {
    listAccounts: () => ({
      currentEmail: "cur@gmail.com",
      accounts: [
        { email: "cur@gmail.com", isCurrent: true },
        { email: "bad1@gmail.com", isCurrent: false },
        { email: "bad2@gmail.com", isCurrent: false }
      ]
    }),
    saveCurrentAccount: () => ({ success: true, email: "cur@gmail.com" }),
    isAccountTokenExpiring: (email) => email !== "cur@gmail.com",
    refreshAccountBeforeSwitch: async () => ({
      refreshed: false,
      fresh: false,
      invalidGrant: true,
      expired: true,
      error: "invalid_grant"
    }),
    switchAccount: (email) => {
      failSwitchCalls.push(email);
      return { success: true, email };
    }
  };
  const extFail = initSuiteExtensions({ dataDir: failDataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault: failVault });
  try {
    const routesFail = new Map();
    extFail.registerOnOe({ api(p, h, m = "POST") { routesFail.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAutoF = routesFail.get("POST /api/suite-auto-switch");
    const getAutoF = routesFail.get("GET /api/suite-auto-switch");
    const postQuotaF = routesFail.get("POST /api/suite-quota");
    postAutoF({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["cur@gmail.com", "bad1@gmail.com", "bad2@gmail.com"]
    });
    const t1 = Date.now();
    postQuotaF({ email: "cur@gmail.com", now: t1, agentBusy: false, groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 4 }] });
    postQuotaF({ email: "cur@gmail.com", now: t1 + 2500, agentBusy: false, groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 4 }] });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(failSwitchCalls.length, 0, "must never call switchAccount when all candidates fail OAuth refresh");
    const warnState = getAutoF({});
    assert.equal(warnState.autoSwitchWarning?.reason, "all_candidates_auth_invalid");
  } finally {
    extFail.closeBridge();
    fs.rmSync(tmpFailRoot, { recursive: true, force: true });
  }

  // 4. 验证 UI 与 main.mjs 修复锚点完整存在
  const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  assert.ok(!idxHtml.includes("gemini-argon-wtu-weekly"), "index.html must not list deprecated Argon pool option");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appJs.includes("共 ${totalAccounts} 个账号 · ${backupAccounts} 个备选") && !appJs.includes("${j.vaultCount || 0} 个备选账号"));
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(!cJs.includes("gemini-argon-wtu-weekly"), "custom.js must not classify deprecated Argon pool");
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  for (const sym of [
    "_findAccountKey(",
    "isAccountTokenExpiring(",
    "refreshAccessTokenDetailed(",
    "__ag_account_switch_error",
    "__agSuiteGetLiveEmail",
    "当前认证",
    "凭据失效"
  ]) {
    assert.ok(mainSrc.includes(sym), `main.mjs missing expected symbol: ${sym}`);
  }

  // 5. 提取 main.mjs 内嵌 coreRuntimeJs 并使用 vm.Script 校验零语法错误
  const rtStart = mainSrc.indexOf("coreRuntimeJs:`") + "coreRuntimeJs:`".length;
  assert.ok(rtStart > "coreRuntimeJs:`".length, "coreRuntimeJs marker must exist in main.mjs");
  let rtEnd = rtStart;
  while (rtEnd < mainSrc.length) {
    if (mainSrc[rtEnd] === "\\") { rtEnd += 2; continue; }
    if (mainSrc[rtEnd] === "`") break;
    rtEnd++;
  }
  const rtCode = vm.runInNewContext("`" + mainSrc.slice(rtStart, rtEnd) + "`");
  assert.doesNotThrow(() => new vm.Script(rtCode), "main.mjs coreRuntimeJs must parse cleanly");
});

test("Active account stays pinned at #1 on external login and fallback quota snapshots unify 5h/weekly format", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-pin-first-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const upTs = Date.parse("2026-12-04T05:22:00Z");
  const fiveHReset = "2026-12-04T10:21:28Z";
  const futureWeekly = "2026-12-08T10:00:00Z";
  // 模拟外部重新登录后，旧 accountOrder 将 currentEmail (633) 留在 #4，且 270 存在降级回退导致的 fiveHourPct:null 脏快照
  fs.writeFileSync(
    path.join(dataDir, "suite-auto-switch.json"),
    JSON.stringify({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["270@gmail.com", "616@gmail.com", "980@gmail.com", "633@gmail.com", "592@gmail.com"],
      accountQuotaSnapshots: {
        "270@gmail.com": {
          updatedAt: upTs,
          "gemini-weekly": 100,
          pools: {
            "gemini-weekly": {
              key: "gemini-weekly",
              label: "Gemini 核心池",
              weeklyPct: 100,
              weeklyResetTime: fiveHReset,
              fiveHourPct: null,
              fiveHourResetTime: ""
            }
          }
        },
        "633@gmail.com": {
          updatedAt: upTs,
          "gemini-weekly": 41,
          pools: {
            "gemini-weekly": {
              key: "gemini-weekly",
              label: "Gemini 核心池",
              weeklyPct: 41,
              weeklyResetTime: futureWeekly,
              fiveHourPct: 59,
              fiveHourResetTime: fiveHReset
            }
          }
        }
      }
    }, null, 2),
    "utf8"
  );

  const accountVault = {
    listAccounts: () => ({
      currentEmail: "633@gmail.com",
      accounts: [
        { email: "270@gmail.com", isCurrent: false },
        { email: "616@gmail.com", isCurrent: false },
        { email: "980@gmail.com", isCurrent: false },
        { email: "633@gmail.com", isCurrent: true },
        { email: "592@gmail.com", isCurrent: false }
      ]
    })
  };

  const ext = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    // 1. 当前在线账号 633 应自动置顶为 #1，其余保持原有相对顺位，下一顺位应是 #2 (270)
    const st = getAuto({ now: upTs + 60000 });
    assert.deepEqual(
      st.accounts.map((a) => a.email),
      ["633@gmail.com", "270@gmail.com", "616@gmail.com", "980@gmail.com", "592@gmail.com"]
    );
    assert.equal(st.accounts[0].isCurrent, true);
    assert.equal(st.nextTargetEmail, "270@gmail.com");

    // 2. 270 的脏回退快照已自动自愈为 fiveHourPct: 100、且不再把 5h 重置时间当作 weeklyResetTime
    const pool270 = st.accounts.find((a) => a.email === "270@gmail.com").pools.find((p) => p.key === "gemini-weekly");
    assert.equal(pool270.fiveHourPct, 100);
    assert.equal(pool270.effectiveFiveHourPct, 100);
    assert.equal(pool270.weeklyResetTime, "");
    assert.equal(pool270.fiveHourResetTime, fiveHReset);

    // 3. 随后收到降级回退上报 (source: "fallback") 时，不应覆盖 633 已有的真实周额度 41% 和 weeklyResetTime
    postQuota({
      email: "633@gmail.com",
      now: upTs + 120000,
      agentBusy: false,
      groups: [
        {
          key: "gemini-weekly",
          weeklyBucketId: "gemini-weekly",
          label: "Gemini 核心池",
          weeklyPct: 100,
          weeklyResetTime: "",
          fiveHourPct: 100,
          fiveHourResetTime: "2026-12-04T11:00:00Z",
          pct: 100,
          resetTime: "2026-12-04T11:00:00Z",
          source: "fallback"
        }
      ]
    });
    const stAfter = getAuto({ now: upTs + 120000 });
    const pool633After = stAfter.accounts[0].pools.find((p) => p.key === "gemini-weekly");
    assert.equal(pool633After.weeklyPct, 41, "fallback quota must preserve existing real weeklyPct");
    assert.equal(pool633After.weeklyResetTime, futureWeekly, "fallback quota must preserve existing real weeklyResetTime");
    assert.equal(pool633After.fiveHourPct, 100);
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Auto-switch card surfaces and persists account subscription tier badges (Pro/Ultra/Free)", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-plan-tier-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const accountVault = {
    listAccounts: () => ({
      currentEmail: "cur@gmail.com",
      accounts: [
        { email: "cur@gmail.com", isCurrent: true },
        { email: "snapOnly@gmail.com", isCurrent: false },
        { email: "vaultUltra@gmail.com", isCurrent: false, isPro: true, planName: "Google AI Ultra" }
      ]
    })
  };
  const ext = initSuiteExtensions({ dataDir, pluginRoot: path.resolve("plugins/gravity-hub"), accountVault });
  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      accountOrder: ["cur@gmail.com", "snapOnly@gmail.com", "vaultUltra@gmail.com"]
    });
    // snapOnly 上报一次带 planName="Google AI Pro" 的配额，验证会持久化到快照；随后 cur 上报 "Google AI Free"
    postQuota({
      email: "snapOnly@gmail.com",
      planName: "Google AI Pro",
      now: Date.now(),
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 95, fiveHourPct: 95 }]
    });
    postQuota({
      email: "cur@gmail.com",
      planName: "Google AI Free",
      now: Date.now() + 1000,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 88, fiveHourPct: 88 }]
    });

    const st = getAuto({});
    assert.equal(st.currentPlanName, "Google AI Free");
    assert.equal(st.accounts.find((a) => a.email === "cur@gmail.com")?.planName, "Google AI Free");
    assert.equal(st.accounts.find((a) => a.email === "snapOnly@gmail.com")?.planName, "Google AI Pro");
    assert.equal(st.accounts.find((a) => a.email === "vaultUltra@gmail.com")?.planName, "Google AI Ultra");

    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    const cssTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
    assert.ok(appJs.includes("formatPlanTierBadge") && appJs.includes("j.currentPlanName"), "app.js must render subscription tier badges");
    assert.ok(cssTxt.includes(".nb-badge.tier-pro") && cssTxt.includes(".nb-badge.tier-ultra") && cssTxt.includes(".nb-badge.tier-free"), "styles.css must style tier badges");
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Sidebar account switch error propagation uses v('Runtime.evaluate') and enforces 15s frontend timeout guard", () => {
  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  const attachIdx = mainSrc.indexOf("attachTarget(e){");
  assert.ok(attachIdx > 0, "attachTarget must exist in main.mjs");
  const switchIdx = mainSrc.indexOf('E.action==="switch"', attachIdx);
  assert.ok(switchIdx > attachIdx, "switch handler must exist inside attachTarget");
  const switchSlice = mainSrc.slice(switchIdx, switchIdx + 1600);
  assert.ok(!switchSlice.includes("l.send("), "attachTarget switch handler must use v('Runtime.evaluate'), never resolve function l.send()");
  assert.ok(switchSlice.includes('v("Runtime.evaluate"') && switchSlice.includes("notifySwitchErr"), "switch handler must notify error via v()");
  assert.ok(mainSrc.includes("__ag_switch_tm") && mainSrc.includes("15000"), "frontend switch UI must include 15s timeout fallback");

  const rtStart = mainSrc.indexOf("coreRuntimeJs:`") + "coreRuntimeJs:`".length;
  let rtEnd = rtStart;
  while (rtEnd < mainSrc.length) {
    if (mainSrc[rtEnd] === "\\") { rtEnd += 2; continue; }
    if (mainSrc[rtEnd] === "`") break;
    rtEnd++;
  }
  const rtCode = vm.runInNewContext("`" + mainSrc.slice(rtStart, rtEnd) + "`");
  assert.doesNotThrow(() => new vm.Script(rtCode), "main.mjs coreRuntimeJs must remain syntactically valid");
});

test("waitForLsAccountAdoptionAndReload invokes HasAuthToken + GetAuthStatus before GetUserStatus and enforces post-reload grace window", async () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-ls-auth-sync-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const rpcCalls = [];
  let lsEmail = "acctA@gmail.com";
  let hasAuthCalled = false;
  let getAuthStatusCalled = false;
  const server = http.createServer((req, res) => {
    rpcCalls.push(req.url);
    if (req.url?.endsWith("/HasAuthToken")) {
      hasAuthCalled = true;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ hasToken: true }));
      return;
    }
    if (req.url?.endsWith("/GetAuthStatus")) {
      getAuthStatusCalled = true;
      if (hasAuthCalled) lsEmail = "acctB@gmail.com";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ authResult: { email: lsEmail } }));
      return;
    }
    if (req.url?.endsWith("/GetUserStatus")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          userStatus: {
            email: lsEmail,
            planStatus: { planInfo: { planName: "Google AI Pro" } }
          }
        })
      );
      return;
    }
    if (req.url?.endsWith("/RetrieveUserQuotaSummary")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          response: {
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [{ bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.9 }]
              }
            ]
          }
        })
      );
      return;
    }
    res.writeHead(404).end();
  });

  let ext = null;
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    process.env.ANTIGRAVITY_LS_ADDRESS = `http://127.0.0.1:${addr.port}`;
    process.env.ANTIGRAVITY_CSRF_TOKEN = "test-csrf-token";

    let switchCalls = [];
    let reloadCount = 0;
    ext = initSuiteExtensions({
      dataDir,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      reloadHostWindow: async () => {
        reloadCount += 1;
        return true;
      },
      accountVault: {
        listAccounts: () => ({
          currentEmail: "acctB@gmail.com",
          accounts: [
            { email: "acctA@gmail.com", isCurrent: false },
            { email: "acctB@gmail.com", isCurrent: true }
          ]
        }),
        getCurrentKeychainAccount: () => ({ email: "acctB@gmail.com" }),
        switchAccount: (email) => {
          switchCalls.push(email);
          return { success: true, email };
        }
      }
    });

    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(bridge?.origin);

    ext.notifyManualAccountSwitch("acctB@gmail.com", "acctA@gmail.com");
    const adoptRes = await ext.waitForLsAccountAdoptionAndReload("acctB@gmail.com", "acctA@gmail.com", {
      reloadWindow: true
    });

    assert.equal(adoptRes.adopted, true);
    assert.equal(adoptRes.reloaded, true);
    assert.equal(reloadCount, 1);
    assert.equal(hasAuthCalled && getAuthStatusCalled, true);

    const hasIdx = rpcCalls.findIndex((u) => u?.endsWith("/HasAuthToken"));
    const statusIdx = rpcCalls.findIndex((u) => u?.endsWith("/GetAuthStatus"));
    const userIdx = rpcCalls.findIndex((u) => u?.endsWith("/GetUserStatus"));
    assert.ok(hasIdx >= 0 && statusIdx > hasIdx && userIdx > statusIdx, "Must call HasAuthToken -> GetAuthStatus -> GetUserStatus");

    const callBridge = (p, opts = {}) =>
      fetch(`${bridge.origin}${p}`, {
        ...opts,
        headers: { "X-Suite-Token": bridge.token, "Content-Type": "application/json", ...(opts.headers || {}) }
      }).then((r) => r.json());

    // 重载结束后 5s 宽限期内即使收到旧页面在途 acctA 上报，也不应误触发回弹纠偏
    const rGrace = await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: Date.now() + 1000,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 80 }]
      })
    });
    assert.equal(Boolean(rGrace.autoSwitch?.bounceRecovered), false);
    assert.equal(switchCalls.length, 0);

    // 超过 5s 宽限期后若仍真正弹回旧号，则触发防回弹纠偏
    const rAfterGrace = await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: Date.now() + 6500,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 80 }]
      })
    });
    assert.equal(rAfterGrace.autoSwitch?.triggered, true);
    assert.equal(rAfterGrace.autoSwitch?.bounceRecovered, true);
    assert.equal(rAfterGrace.autoSwitch?.toEmail, "acctB@gmail.com");
    assert.deepEqual(switchCalls, ["acctB@gmail.com"]);
  } finally {
    try { ext?.closeBridge(); } catch {}
    await new Promise((resolve) => server.close(resolve));
    if (prevLsAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
    else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    if (prevCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    else process.env.ANTIGRAVITY_CSRF_TOKEN = prevCsrf;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("syncStandaloneTokenFileIfPresent updates existing fallback file atomically without creating absent files", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ag-fallback-token-"));
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    fs.mkdirSync(geminiDir, { recursive: true });
    const tokenPath = path.join(geminiDir, "jetski-standalone-oauth-token");
    const newPayload = makePayload("newacct@gmail.com", "freshTok");

    const resAbsent = syncStandaloneTokenFileIfPresent(newPayload, tmpHome);
    assert.deepEqual(resAbsent, { updated: false, reason: "absent" });
    assert.equal(fs.existsSync(tokenPath), false);

    fs.writeFileSync(tokenPath, JSON.stringify({ id_token_email: "oldacct@gmail.com", token: { refresh_token: "1//old" } }), "utf8");
    const resUpdated = syncStandaloneTokenFileIfPresent(newPayload, tmpHome);
    assert.equal(resUpdated.updated, true);
    assert.equal(resUpdated.path, tokenPath);

    const parsed = JSON.parse(fs.readFileSync(tokenPath, "utf8"));
    assert.equal(parsed.id_token_email, "newacct@gmail.com");
    assert.equal(parsed.token?.access_token, "ya29.freshTok");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("win-keyring prioritizes standard credential targets and filters unrelated wildcard credentials", () => {
  const wkSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/win-keyring.mjs"), "utf8");
  assert.ok(wkSrc.includes("const WINCRED_SCRIPT_TIMEOUT_MS = 12000;"));
  assert.ok(wkSrc.includes("IsLikelyAntigravityTarget"));
  const findIdx = wkSrc.indexOf('if ($mode -eq "find")');
  const findSlice = wkSrc.slice(findIdx, findIdx + 450);
  const stdIdx = findSlice.indexOf('$targets += "$svc\\`:$acct"');
  const hintIdx = findSlice.indexOf('if ($hint -and ($targets -notcontains $hint))');
  assert.ok(stdIdx > 0 && hintIdx > stdIdx, "Standard $svc:$acct target must be queried before cached $hint");
});

test("custom.js deduplicates bounce notices without double phrasing, stays mirrored, and main.mjs wires auth sync", () => {
  const rootCustom = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const mirrorCustom = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(rootCustom, mirrorCustom), 0, "custom.js mirror copy must stay byte-identical");

  const customTxt = rootCustom.toString("utf8");
  assert.ok(customTxt.includes("async function syncLsAuth()"));
  assert.ok(customTxt.includes("LanguageServerService/HasAuthToken") && customTxt.includes("LanguageServerService/GetAuthStatus"));
  assert.ok(customTxt.includes("syncLsAuth,") && customTxt.includes("syncQuota:"));
  assert.ok(customTxt.includes("lastAutoSwitchNoticeKey") && customTxt.includes("alreadyDescribesSwitch"));

  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("syncStandaloneTokenFileIfPresent as _syncStandaloneTokenFile"));
  assert.ok(mainSrc.includes("_syncStandaloneTokenFile(c.keychainPayload)"));
  assert.ok(mainSrc.includes("__agLastProgrammaticSwitchAt"));
  assert.ok(mainSrc.includes("async triggerHostAuthSync()") && mainSrc.includes("triggerHostAuthSync:()=>Ve.triggerHostAuthSync()"));
});

test("Sidebar Plugins nav styling and bilingual host selectors work without rewriting host text", () => {
  const rootCustomJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const mirrorCustomJsBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(rootCustomJsBuf, mirrorCustomJsBuf), 0, "custom.js mirror must stay byte-identical");
  const customJs = rootCustomJsBuf.toString("utf8");
  assert.ok(customJs.includes("let navPluginsEl = null;"));
  assert.ok(customJs.includes("inTopNavZone"));
  assert.ok(customJs.includes("navPeers.every((p) => anc.contains(p))"));
  assert.ok(customJs.includes('setRole(row, "nav-item", "plugins")'));
  assert.ok(customJs.includes('ic.setAttribute("data-nb-sb-ico", "plugins")'));
  assert.ok(customJs.includes("function markConvRowTimes(") && !customJs.includes("lf.textContent = zhTime"));

  const rootCustomCssBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"));
  const mirrorCustomCssBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"));
  assert.equal(Buffer.compare(rootCustomCssBuf, mirrorCustomCssBuf), 0, "custom.css mirror must stay byte-identical");
  const customCss = rootCustomCssBuf.toString("utf8");
  assert.ok(customCss.includes('[data-nb-sb-role="nav-group"] > *'));
  assert.ok(customCss.includes('[data-nb-sb-role="nav-item"][data-nb-sb-kind="plugins"]'));
  assert.ok(customCss.includes('svg[data-nb-sb-ico="plugins"]'));
});

test("Chat stream immersive layout, --nb-fx-chat switch, ghost Add Account button, and official-language compatibility stay intact", () => {
  const indexHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  assert.ok(indexHtml.includes('class="nb-btn ghost nb-btn-sm" id="nb-btn-add-account"'), "#nb-btn-add-account must use ghost button style");
  assert.ok(indexHtml.includes('id="nb-fx-chat-enabled"'), "index.html must expose #nb-fx-chat-enabled switch");

  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appJs.includes('tv["--nb-fx-chat"] !== "off"'));
  assert.ok(appJs.includes('nb-fx-chat-enabled') && appJs.includes('"--nb-fx-chat": on ? "on" : "off"'));

  const rootCfgBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/config.json"));
  const mirrorCfgBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/config.json"));
  assert.equal(Buffer.compare(rootCfgBuf, mirrorCfgBuf), 0, "config.json mirror must stay byte-identical");
  const cfg = JSON.parse(rootCfgBuf.toString("utf8"));
  assert.equal(cfg.themeVars?.["--nb-fx-chat"], "on");

  const rootJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const mirrorJsBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(rootJsBuf, mirrorJsBuf), 0, "custom.js mirror must stay byte-identical");
  const customJs = rootJsBuf.toString("utf8");
  for (const sym of [
    "decorateChatStreamDom",
    "ensureChatStreamObserver",
    "clearChatStreamDecorations",
    "data-nb-fx-chat",
    "data-nb-chat-role",
    '"--nb-fx-chat"'
  ]) {
    assert.ok(customJs.includes(sym), `custom.js missing ${sym}`);
  }
  assert.ok(customJs.includes("查看变更") && customJs.includes("Review"), "diff-bar review selector must support official Chinese and English");
  assert.ok(customJs.includes("思考了") && customJs.includes("Thought\\s+for"), "thought-trigger fallback must support official Chinese and English");

  const rootCssBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"));
  const mirrorCssBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"));
  assert.equal(Buffer.compare(rootCssBuf, mirrorCssBuf), 0, "custom.css mirror must stay byte-identical");
  const customCss = rootCssBuf.toString("utf8");
  const sec15Idx = customCss.indexOf("15. 中央对话流主题沉浸分层布局");
  assert.ok(sec15Idx > 0, "custom.css must contain section 15");
  const sec15 = customCss.slice(sec15Idx);
  for (const sel of [
    'html[data-nb-fx-chat="on"]',
    '[data-nb-chat-role="user-bubble"]',
    '[data-nb-chat-role="qa-card"]',
    '[data-nb-chat-role="diff-bar"]',
    '[data-nb-chat-role="worked-trigger"]'
  ]) {
    assert.ok(sec15.includes(sel), `Section 15 missing selector ${sel}`);
  }
  assert.equal(/@keyframes|\banimation\s*:/i.test(sec15), false, "Section 15 must have zero persistent @keyframes/animation");
});

test("quota sweep silently probes all accounts via official LS bridge, isolates auto-switch, restores original, and enforces cooldown", async () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevLsCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-quota-sweep-ok-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, "suite-auto-switch.json"),
    JSON.stringify({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 90,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 90,
      cooldownMinutes: 10,
      reloadWindow: true,
      accountOrder: ["orig@gmail.com", "off1@gmail.com", "off2@gmail.com"],
      accountQuotaSnapshots: {}
    }, null, 2),
    "utf8"
  );

  let activeEmail = "orig@gmail.com";
  let lsAdoptedEmail = "orig@gmail.com";
  let reloadCalls = 0;
  const switchLog = [];
  const syncProfileLog = [];
  const sampleByEmail = {
    "orig@gmail.com": {
      email: "orig@gmail.com",
      planName: "Google AI Pro",
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 95, fiveHourPct: 98, weeklyResetTime: "2026-12-13T10:00:00Z", fiveHourResetTime: "2026-12-06T19:00:00Z" }]
    },
    "off1@gmail.com": {
      email: "off1@gmail.com",
      planName: "Google AI Ultra",
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 42, fiveHourPct: 100, weeklyResetTime: "2026-12-10T10:00:00Z", fiveHourResetTime: "" }]
    },
    "off2@gmail.com": {
      email: "off2@gmail.com",
      planName: "Google AI Pro",
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 77, fiveHourPct: 80, weeklyResetTime: "2026-12-11T10:00:00Z", fiveHourResetTime: "2026-12-06T18:30:00Z" }]
    }
  };

  const accountVault = {
    listAccounts: () => ({
      currentEmail: activeEmail,
      accounts: ["orig@gmail.com", "off1@gmail.com", "off2@gmail.com"].map((em) => ({
        email: em,
        isCurrent: em === activeEmail,
        isPro: true,
        planName: "Pro"
      }))
    }),
    getCurrentKeychainAccount: () => ({ email: activeEmail, payload: "{}" }),
    saveCurrentAccount: (em) => ({ success: true, email: em }),
    syncProfile: (p) => {
      syncProfileLog.push(p);
      return true;
    },
    refreshAccountBeforeSwitch: async () => ({ refreshed: true, fresh: true, expired: false }),
    switchAccount: (email, opts) => {
      switchLog.push({ email, silentProbe: Boolean(opts?.silentProbe) });
      activeEmail = email;
      return { success: true, email };
    }
  };

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault,
    reloadHostWindow: async () => { reloadCalls += 1; return true; },
    triggerHostAuthSync: async () => { lsAdoptedEmail = activeEmail; return true; },
    probeHostLsQuota: async () => {
      const snap = sampleByEmail[lsAdoptedEmail];
      return snap ? JSON.parse(JSON.stringify(snap)) : null;
    },
    queryHostAgentBusy: async () => false,
    isCdpConnected: () => true,
    quotaSweepCooldownMs: 5 * 60 * 1000,
    quotaSweepPollDelaysMs: [15, 25],
    quotaSweepRestoreDelaysMs: [15, 25]
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postSweep = routes.get("POST /api/suite-quota/sweep");
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");

    const startRes = await postSweep({});
    assert.equal(startRes.ok, true);
    assert.equal(startRes.started, true);

    // 巡检期间模拟宿主自动切号上报 & 状态轮询：必须完全隔离（不切号、不乱序、不污染 cachedQuota）
    await new Promise((r) => setTimeout(r, 10));
    const midPost = postQuota(sampleByEmail["off1@gmail.com"]);
    assert.equal(midPost.suppressedBySweep, true);
    assert.equal(midPost.autoSwitch.reason, "quota_sweep_active");

    const midState = getAuto({});
    assert.equal(midState.currentEmail, "orig@gmail.com", "getAutoSwitchState must stay pinned on originalEmail during sweep");
    assert.deepEqual(midState.config.accountOrder, ["orig@gmail.com", "off1@gmail.com", "off2@gmail.com"]);

    const finalSweep = await ext.waitQuotaSweepDone();
    assert.equal(finalSweep.active, false);
    assert.equal(finalSweep.phase, "completed");
    assert.equal(finalSweep.restored, true);
    assert.equal(finalSweep.updatedCount, 3);
    assert.equal(reloadCalls, 0, "silent quota sweep must never reload host window");
    assert.equal(activeEmail, "orig@gmail.com", "must restore original account");
    assert.equal(lsAdoptedEmail, "orig@gmail.com", "LS must adopt original account back");
    assert.deepEqual(switchLog, [
      { email: "off1@gmail.com", silentProbe: true },
      { email: "off2@gmail.com", silentProbe: true },
      { email: "orig@gmail.com", silentProbe: true }
    ]);

    const afterState = getAuto({});
    assert.equal(afterState.currentEmail, "orig@gmail.com");
    const off1 = afterState.accounts.find((a) => a.email === "off1@gmail.com");
    const off2 = afterState.accounts.find((a) => a.email === "off2@gmail.com");
    assert.equal(off1.pools[0].weeklyPct, 42);
    assert.equal(off2.pools[0].weeklyPct, 77);
    assert.equal(ext.getQuotaCache()?.email, "orig@gmail.com", "cachedQuota must stay pinned to original account");
    assert.ok(syncProfileLog.some((p) => p.email === "off1@gmail.com" && p.planName === "Google AI Ultra"));

    // 完成后立即二次触发必须命中 5 分钟防风控冷却
    const secondRes = await postSweep({});
    assert.equal(secondRes.ok, false);
    assert.ok(secondRes.cooldownRemainingSec > 0);
  } finally {
    ext.closeBridge();
    if (prevLsAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevLsCsrf !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsCsrf;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("quota sweep enforces busy/save guards, skips invalid_grant, fail-fasts unsupported LS, and supports cancellation", async () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevLsCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  const mkBase = (extraVault = {}, extraInit = {}) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-quota-sweep-guard-"));
    const dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    let activeEmail = extraInit.initialEmail || "orig@gmail.com";
    const switchCalls = [];
    const accountsList = extraInit.accountsList || ["orig@gmail.com", "bad@gmail.com", "good@gmail.com"];
    const accountVault = {
      listAccounts: () => ({
        currentEmail: activeEmail,
        accounts: accountsList.map((em) => ({ email: em, isCurrent: em === activeEmail, isPro: true, planName: "Pro" }))
      }),
      getCurrentKeychainAccount: () => ({ email: activeEmail, payload: "{}" }),
      saveCurrentAccount: (em) => ({ success: true, email: em }),
      refreshAccountBeforeSwitch: async (em) => {
        if (em === "bad@gmail.com") return { refreshed: false, fresh: false, invalidGrant: true, expired: true, error: "invalid_grant" };
        return { refreshed: true, fresh: true, expired: false };
      },
      switchAccount: (em, opts) => {
        switchCalls.push({ email: em, silentProbe: Boolean(opts?.silentProbe) });
        activeEmail = em;
        return { success: true, email: em };
      },
      ...extraVault
    };
    const ext = initSuiteExtensions({
      dataDir,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      accountVault,
      triggerHostAuthSync: async () => true,
      probeHostLsQuota: async () => ({
        email: activeEmail,
        planName: "Pro",
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 88, fiveHourPct: 90 }]
      }),
      queryHostAgentBusy: async () => false,
      isCdpConnected: () => true,
      quotaSweepCooldownMs: 5 * 60 * 1000,
      quotaSweepPollDelaysMs: [15, 25],
      quotaSweepRestoreDelaysMs: [15, 25],
      ...extraInit.overrides
    });
    return { tmpRoot, ext, switchCalls, getActive: () => activeEmail };
  };

  // 1) 对话忙拦截
  {
    const env = mkBase({}, { overrides: { queryHostAgentBusy: async () => true } });
    try {
      const r = await env.ext.startQuotaSweep();
      assert.equal(r.ok, false);
      assert.equal(r.busy, true);
      assert.equal(env.switchCalls.length, 0);
    } finally {
      env.ext.closeBridge();
      fs.rmSync(env.tmpRoot, { recursive: true, force: true });
    }
  }

  // 2) 当前在线账号未入库拦截
  {
    const env = mkBase(
      {
        listAccounts: () => ({
          currentEmail: "unsaved@gmail.com",
          accounts: [
            { email: "bad@gmail.com", isCurrent: false, isPro: true },
            { email: "good@gmail.com", isCurrent: false, isPro: true }
          ]
        })
      },
      { initialEmail: "unsaved@gmail.com" }
    );
    try {
      const r = await env.ext.startQuotaSweep();
      assert.equal(r.ok, false);
      assert.equal(r.needSaveCurrent, true);
      assert.equal(env.switchCalls.length, 0);
    } finally {
      env.ext.closeBridge();
      fs.rmSync(env.tmpRoot, { recursive: true, force: true });
    }
  }

  // 3) invalid_grant 离线号跳过不写钥匙串，后续正常号完成并切回原号
  {
    const env = mkBase();
    try {
      const r = await env.ext.startQuotaSweep();
      assert.equal(r.ok, true);
      const done = await env.ext.waitQuotaSweepDone();
      assert.equal(done.phase, "completed");
      assert.equal(done.skippedCount, 1);
      assert.equal(done.updatedCount, 2);
      assert.equal(env.switchCalls.some((c) => c.email === "bad@gmail.com"), false, "must never switch keychain to invalid_grant account");
      assert.equal(env.getActive(), "orig@gmail.com");
    } finally {
      env.ext.closeBridge();
      fs.rmSync(env.tmpRoot, { recursive: true, force: true });
    }
  }

  // 4) 首离线号无法无重载接管时快速失败并切回原号，不施加冷却
  {
    const env = mkBase({}, {
      accountsList: ["orig@gmail.com", "off1@gmail.com", "off2@gmail.com"],
      overrides: {
        probeHostLsQuota: async () => ({
          email: "orig@gmail.com",
          planName: "Pro",
          groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 90, fiveHourPct: 90 }]
        })
      }
    });
    try {
      const r = await env.ext.startQuotaSweep();
      assert.equal(r.ok, true);
      const done = await env.ext.waitQuotaSweepDone();
      assert.equal(done.phase, "unsupported");
      assert.equal(done.stoppedReason, "ls_silent_adopt_unsupported");
      assert.equal(done.restored, true);
      assert.equal(done.cooldownRemainingSec, 0, "fail-fast unsupported must not impose cooldown");
      assert.equal(env.switchCalls.some((c) => c.email === "off2@gmail.com"), false, "fail-fast must stop before probing second offline account");
      assert.equal(env.getActive(), "orig@gmail.com");
    } finally {
      env.ext.closeBridge();
      fs.rmSync(env.tmpRoot, { recursive: true, force: true });
    }
  }

  // 5) 巡检中途取消立刻中止并安全切回原号
  {
    const env = mkBase({}, {
      accountsList: ["orig@gmail.com", "off1@gmail.com", "off2@gmail.com"],
      overrides: {
        quotaSweepPollDelaysMs: [80, 80]
      }
    });
    try {
      const r = await env.ext.startQuotaSweep();
      assert.equal(r.ok, true);
      await new Promise((res) => setTimeout(res, 25));
      const cancelRes = env.ext.cancelQuotaSweep();
      assert.equal(cancelRes.cancelled, true);
      const done = await env.ext.waitQuotaSweepDone();
      assert.equal(done.active, false);
      assert.equal(done.phase, "cancelled");
      assert.equal(done.restored, true);
      assert.equal(env.getActive(), "orig@gmail.com");
    } finally {
      env.ext.closeBridge();
      fs.rmSync(env.tmpRoot, { recursive: true, force: true });
    }
  }
  if (prevLsAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
  else delete process.env.ANTIGRAVITY_LS_ADDRESS;
  if (prevLsCsrf !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsCsrf;
  else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
});

test("quota sweep UI wiring, custom.js mirror, main.mjs bridge, and zero-Cloud-Code compliance guardrails stay intact", () => {
  const customRoot = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const customMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(customRoot, customMirror), 0, "custom.js mirror must stay byte-identical");
  const customTxt = customRoot.toString("utf8");
  assert.ok(customTxt.includes("fetchRawLsQuotaPayload"));
  assert.ok(customTxt.includes("probeLsQuota"));

  const mainTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainTxt.includes("probeHostLsQuota"));
  assert.ok(mainTxt.includes("silentProbe"));
  assert.ok(mainTxt.includes("isQuotaSweepActive"));

  const suiteTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  for (const txt of [customTxt, mainTxt, suiteTxt]) {
    assert.equal(
      /cloudcode-pa|daily-cloudcode-pa|loadCodeAssist|streamGenerateContent/i.test(txt),
      false,
      "quota sweep must never contact Cloud Code private endpoints"
    );
  }
  for (const txt of [customTxt, suiteTxt]) {
    assert.equal(
      /fetchAvailableModels/i.test(txt),
      false,
      "quota sweep bridge must not call fetchAvailableModels"
    );
  }

  const htmlTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  assert.ok(htmlTxt.includes('id="nb-btn-sweep-all-quota"'));
  assert.ok(htmlTxt.includes('id="nb-sweep-banner"'));
  assert.ok(htmlTxt.includes('id="nb-btn-cancel-sweep"'));

  const cssTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  assert.ok(cssTxt.includes(".nb-sweep-banner"));
  assert.ok(cssTxt.includes(".nb-order-item.is-probing"));

  const appTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appTxt.includes("/api/suite-quota/sweep"));
  assert.ok(appTxt.includes("nb-btn-sweep-all-quota"));
  assert.ok(appTxt.includes("nb-btn-cancel-sweep"));
});

test("Windows CDP relaunch isolates via Win32_Process, patches shortcuts before -UpdateOnly exit, and avoids macOS-only banner text", () => {
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(extSrc.includes("Invoke-CimMethod -ClassName Win32_Process -MethodName Create"), "win32 relaunch must detach via Win32_Process.Create to avoid Job Object termination");
  assert.ok(extSrc.includes("Stop-Process -Name Antigravity -Force"), "win32 relaunch must force stop Antigravity.exe");
  assert.ok(extSrc.includes("Get-Process -Name Antigravity"), "findWindowsAntigravityProcess must fall back to Get-Process");

  const psBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  assert.deepEqual([...psBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  const psTxt = psBuf.toString("utf8");
  const idxShortcut = psTxt.indexOf("User Pinned\\TaskBar");
  const idxUpdateExit = psTxt.indexOf("if ($UpdateOnly)");
  assert.ok(idxShortcut > 0 && idxUpdateExit > idxShortcut, "install-win.ps1 must patch shortcuts BEFORE returning in -UpdateOnly");

  const htmlTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const bannerIdx = htmlTxt.indexOf('id="nb-banner-cdp"');
  const bannerSlice = htmlTxt.slice(bannerIdx, bannerIdx + 450);
  assert.ok(!bannerSlice.includes("macOS"), "#nb-banner-cdp must remain cross-platform");
});

test("split-brain recovery prioritizes live LS account, fixes sweep originalEmail & dismiss, and clears manual switch reason", async () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevLsCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-split-brain-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  // 1) 脑裂状态下权威在线号解析、保护离线重置快照、且不篡改磁盘 accountOrder
  let kcEmail = "song@gmail.com";
  const saveCalls = [];
  const switchCalls = [];
  const ext1 = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault: {
      listAccounts: () => ({
        currentEmail: kcEmail,
        accounts: [
          { email: "song@gmail.com", isCurrent: kcEmail === "song@gmail.com", isPro: true, planName: "Pro" },
          { email: "breeze@gmail.com", isCurrent: kcEmail === "breeze@gmail.com", isPro: true, planName: "Pro" },
          { email: "peng@gmail.com", isCurrent: kcEmail === "peng@gmail.com", isPro: true, planName: "Pro" }
        ]
      }),
      getCurrentKeychainAccount: () => ({ email: kcEmail, payload: "{}" }),
      saveCurrentAccount: (em) => { saveCalls.push(em); return { success: true, email: em }; },
      refreshAccountBeforeSwitch: async () => ({ refreshed: true, fresh: true, expired: false }),
      switchAccount: (em, opts) => { switchCalls.push({ email: em, silentProbe: Boolean(opts?.silentProbe) }); kcEmail = em; return { success: true, email: em }; }
    },
    probeHostLsQuota: async () => ({
      email: "breeze@gmail.com",
      planName: "Pro",
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 92, fiveHourPct: 96 }]
    }),
    queryHostAgentBusy: async () => false,
    isCdpConnected: () => true,
    quotaSweepPollDelaysMs: [15, 25],
    quotaSweepRestoreDelaysMs: [15, 25]
  });

  try {
    const routes = new Map();
    ext1.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");
    const postQuota = routes.get("POST /api/suite-quota");
    const postSweep = routes.get("POST /api/suite-quota/sweep");

    const t0 = Date.now();
    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      weeklyEnabled: true,
      thresholdPct: 10,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 10,
      cooldownMinutes: 10,
      reloadWindow: false,
      accountOrder: ["song@gmail.com", "peng@gmail.com", "breeze@gmail.com"]
    });
    // 真实在线 LS 账号是 breeze@gmail.com，而 Keychain 错停在 song@gmail.com
    postQuota({
      email: "song@gmail.com",
      now: t0 - 20000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 51, fiveHourPct: 100 }]
    });
    postQuota({
      email: "breeze@gmail.com",
      now: t0,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 92, fiveHourPct: 96 }]
    });

    assert.equal(ext1.getAuthoritativeActiveEmail(t0 + 1000), "breeze@gmail.com");
    const stSplit = getAuto({ now: t0 + 1000 });
    assert.equal(stSplit.currentEmail, "breeze@gmail.com");
    assert.equal(stSplit.keychainEmail, "song@gmail.com");
    assert.equal(stSplit.keychainDesynced, true);
    assert.equal(stSplit.accounts[0].email, "breeze@gmail.com");
    assert.equal(stSplit.accounts[0].isCurrent, true);
    const savedDiskOrder = JSON.parse(fs.readFileSync(path.join(dataDir, "suite-auto-switch.json"), "utf8")).accountOrder;
    assert.deepEqual(savedDiskOrder, ["song@gmail.com", "peng@gmail.com", "breeze@gmail.com"], "desynced view must not overwrite disk accountOrder");

    // 标记离线已重置应保护真实在线的 breeze，只重置 song 与 peng
    const stAfterReset = postAuto({ resetOfflineSnapshots: true, now: t0 + 2000 });
    const breezePools = stAfterReset.accounts.find((a) => a.email === "breeze@gmail.com").pools;
    const songPools = stAfterReset.accounts.find((a) => a.email === "song@gmail.com").pools;
    assert.equal(breezePools[0].weeklyPct, 92);
    assert.equal(songPools[0].weeklyPct, 100);

    // 2) 脑裂态下点击巡检：必须先探测 LS 将 originalEmail 锚定为 breeze，计数 1/3，且还原回 breeze 后报 unsupported 而非 restore_failed
    const startRes = await postSweep({});
    assert.equal(startRes.ok, true);
    const doneSweep = await ext1.waitQuotaSweepDone();
    assert.equal(doneSweep.originalEmail, "breeze@gmail.com");
    assert.equal(doneSweep.updatedCount, 1);
    assert.equal(doneSweep.restored, true);
    assert.equal(doneSweep.phase, "unsupported");
    assert.equal(doneSweep.stoppedReason, "ls_silent_adopt_unsupported");
    assert.equal(kcEmail, "breeze@gmail.com");
    assert.equal(saveCalls.includes("breeze@gmail.com"), false, "must not call saveCurrentAccount while keychain was song@gmail.com");

    // 关闭警告横幅
    const dismissRes = await postSweep({ action: "dismiss" });
    assert.equal(dismissRes.ok, true);
    assert.equal(dismissRes.dismissed, true);
    assert.equal(dismissRes.status.phase, "idle");
    assert.equal(dismissRes.status.dismissed, true);

    // 3) 模拟先有一次自动切号残留 lastTriggerReason，再手动切号应清空 lastTriggerReason 并标记 manual
    const rTrig1 = postQuota({
      email: "breeze@gmail.com",
      now: t0 + 10000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 8, fiveHourPct: 90 }]
    });
    assert.equal(rTrig1.autoSwitch.reason, "confirming_1_of_2");
    const rTrig2 = postQuota({
      email: "breeze@gmail.com",
      now: t0 + 13000,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 8, fiveHourPct: 90 }]
    });
    assert.equal(rTrig2.autoSwitch.triggered, true);
    const afterAutoCfg = getAuto({ now: t0 + 14000 }).config;
    assert.equal(afterAutoCfg.lastSwitchKind, "auto");
    assert.ok(afterAutoCfg.lastTriggerReason.includes("8%"));

    // 确认新号已被 LS 接管以解除 pendingSwitchGuard 后，再次触发 unsupported 横幅并验证手动切号自动清理
    postQuota({
      email: afterAutoCfg.lastSwitchTo,
      now: t0 + 14500,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 90 }]
    });
    const rSweep2 = await postSweep({ bypassCooldown: true });
    assert.equal(rSweep2.ok, true);
    const doneSweep2 = await ext1.waitQuotaSweepDone();
    assert.equal(doneSweep2.phase, "unsupported");

    kcEmail = "breeze@gmail.com";
    ext1.notifyManualAccountSwitch("breeze@gmail.com", afterAutoCfg.lastSwitchTo);
    const afterManualState = getAuto({ now: t0 + 15000 });
    assert.equal(afterManualState.config.lastSwitchKind, "manual");
    assert.equal(afterManualState.config.lastTriggerReason, "");
    assert.equal(afterManualState.quotaSweep.phase, "idle");
    assert.equal(afterManualState.quotaSweep.dismissed, true);
  } finally {
    ext1.closeBridge();
    if (prevLsAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevLsCsrf !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsCsrf;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 4) 前端与 main.mjs 接线断言
  const htmlTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  assert.ok(htmlTxt.includes('id="nb-sweep-bar"'));
  assert.ok(htmlTxt.includes('id="nb-btn-dismiss-sweep"'));
  const cssTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  assert.ok(cssTxt.includes('html[data-theme="light"] .nb-sweep-banner.is-warn'));
  const appTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appTxt.includes('action: "dismiss"'));
  assert.ok(appTxt.includes('barEl.style.display = "none"'));
  assert.ok(appTxt.includes('cfg.lastSwitchKind === "manual"'));
  const mainTxt = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainTxt.includes("__agSuiteGetActiveEmail"));
});

test("switchBounceWarning expires after 10m TTL and custom.js deduplicates bounce mini-notices by event key", () => {
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevLsCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-bounce-ttl-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let activeEmail = "acctB@gmail.com";
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault: {
      listAccounts: () => ({
        currentEmail: activeEmail,
        accounts: [
          { email: "acctA@gmail.com", isCurrent: activeEmail === "acctA@gmail.com" },
          { email: "acctB@gmail.com", isCurrent: activeEmail === "acctB@gmail.com" }
        ]
      }),
      switchAccount: (em) => {
        activeEmail = em;
        return { success: true, email: em };
      }
    }
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postQuota = routes.get("POST /api/suite-quota");
    const getAuto = routes.get("GET /api/suite-auto-switch");

    ext.notifyManualAccountSwitch("acctB@gmail.com", "acctA@gmail.com");
    const t0 = Date.now();
    const mkOld = (nowTs) => ({
      email: "acctA@gmail.com",
      now: nowTs,
      agentBusy: false,
      groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 80, fiveHourPct: 80 }]
    });

    // retry 1 -> retry 2 -> bounce_detected warning
    postQuota(mkOld(t0 + 3000));
    postQuota(mkOld(t0 + 10000));
    const tWarn = t0 + 18000;
    postQuota(mkOld(tWarn));

    const stActive = getAuto({ now: tWarn + 60000 });
    assert.ok(stActive.switchBounceWarning && stActive.switchBounceWarning.reason === "bounce_detected");
    assert.equal(stActive.currentEmail, "acctA@gmail.com");

    const stExpired = getAuto({ now: tWarn + 10 * 60 * 1000 + 1 });
    assert.equal(stExpired.switchBounceWarning, null);
  } finally {
    ext.closeBridge();
    if (prevLsAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevLsCsrf !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsCsrf;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const rootCustom = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const mirrorCustom = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(rootCustom, mirrorCustom), 0, "custom.js mirror must stay byte-identical");
  const customTxt = rootCustom.toString("utf8");
  assert.ok(customTxt.includes("lastBounceWarnKey"));
  assert.ok(customTxt.includes("ag_suite_last_bounce_warn_key"));
  assert.equal(customTxt.includes("Date.now() - (quotaState.lastBounceWarnAt || 0) > 60000"), false);
});

test("unified session keychain adapter reads/writes antigravity-unified with unified:true on macOS and Windows", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ag-unified-kc-"));
  const geminiDir = path.join(tmpHome, ".gemini");
  fs.mkdirSync(geminiDir, { recursive: true });

  try {
    // 1) isUnifiedSessionActive & ensureUnifiedPayload
    assert.equal(isUnifiedSessionActive(tmpHome), false);
    const plainJson = JSON.stringify({
      id_token_email: "u1@gmail.com",
      writer_id: "W1",
      token: { access_token: "ya29.1", refresh_token: "1//1" }
    });
    const b64Payload = "go-keyring-base64:" + Buffer.from(plainJson, "utf8").toString("base64");
    const ensuredB64 = ensureUnifiedPayload(b64Payload, true);
    assert.ok(ensuredB64.startsWith("go-keyring-base64:"));
    const decB64 = JSON.parse(Buffer.from(ensuredB64.slice(18), "base64").toString("utf8"));
    assert.equal(decB64.unified, true);
    assert.equal(decB64.id_token_email, "u1@gmail.com");
    assert.equal(decB64.writer_id, "W1");
    assert.equal(JSON.parse(ensureUnifiedPayload(plainJson, true)).unified, true);

    // 2) macOS 无标志文件且无 antigravity-unified 时保持传统 antigravity 行为
    const legacyStore = new Map([["gemini:antigravity", makePayload("legacy@gmail.com", "leg")]]);
    const macLegacyExec = createCrossPlatformKeychainExec({
      platform: "darwin",
      homeDir: tmpHome,
      execFileSyncFn: (_bin, args) => {
        const p = parseSecurityArgs(args);
        const key = `${p.service}:${p.account}`;
        if (p.action === "find") {
          if (!legacyStore.has(key)) throw new Error("not found");
          return legacyStore.get(key);
        }
        if (p.action === "add") {
          legacyStore.set(key, p.secret);
          return "";
        }
        throw new Error("unexpected");
      }
    });
    assert.equal(macLegacyExec(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]), legacyStore.get("gemini:antigravity"));
    macLegacyExec(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", makePayload("next@gmail.com", "nxt")]);
    assert.equal(legacyStore.has("gemini:antigravity-unified"), false);
    assert.equal(parseKeychainPayload(legacyStore.get("gemini:antigravity"))?.email, "next@gmail.com");

    // 3) 启用 antigravity-unified-session 后，macOS 优先读取并写入 antigravity-unified 且不创建多余旧键；旧键存在时同步更新
    fs.writeFileSync(path.join(geminiDir, "antigravity-unified-session"), "", "utf8");
    assert.equal(isUnifiedSessionActive(tmpHome), true);

    const unifiedOnlyStore = new Map([
      ["gemini:antigravity-unified", ensureUnifiedPayload(makePayload("breeze@gmail.com", "brz"), true)]
    ]);
    const macUnifiedOnlyExec = createCrossPlatformKeychainExec({
      platform: "darwin",
      homeDir: tmpHome,
      execFileSyncFn: (_bin, args) => {
        const p = parseSecurityArgs(args);
        const key = `${p.service}:${p.account}`;
        if (p.action === "find") {
          if (!unifiedOnlyStore.has(key)) throw new Error("not found");
          return unifiedOnlyStore.get(key);
        }
        if (p.action === "add") {
          unifiedOnlyStore.set(key, p.secret);
          return "";
        }
        throw new Error("unexpected");
      }
    });
    assert.equal(
      parseKeychainPayload(macUnifiedOnlyExec(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]))?.email,
      "breeze@gmail.com"
    );
    macUnifiedOnlyExec(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", makePayload("peng@gmail.com", "png")]);
    assert.equal(unifiedOnlyStore.has("gemini:antigravity"), false, "must not create legacy key when absent");
    const writtenUnified = parseKeychainPayload(unifiedOnlyStore.get("gemini:antigravity-unified"));
    assert.equal(writtenUnified?.email, "peng@gmail.com");
    assert.equal(writtenUnified?.rawJson?.unified, true);

    // 若旧键同时存在，则同步更新旧键避免残余旧号
    const dualStore = new Map([
      ["gemini:antigravity", makePayload("old@gmail.com", "old")],
      ["gemini:antigravity-unified", ensureUnifiedPayload(makePayload("breeze@gmail.com", "brz"), true)]
    ]);
    const macDualExec = createCrossPlatformKeychainExec({
      platform: "darwin",
      homeDir: tmpHome,
      execFileSyncFn: (_bin, args) => {
        const p = parseSecurityArgs(args);
        const key = `${p.service}:${p.account}`;
        if (p.action === "find") {
          if (!dualStore.has(key)) throw new Error("not found");
          return dualStore.get(key);
        }
        if (p.action === "add") {
          dualStore.set(key, p.secret);
          return "";
        }
        throw new Error("unexpected");
      }
    });
    macDualExec(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", makePayload("song@gmail.com", "sng")]);
    assert.equal(parseKeychainPayload(dualStore.get("gemini:antigravity-unified"))?.rawJson?.unified, true);
    assert.equal(parseKeychainPayload(dualStore.get("gemini:antigravity-unified"))?.email, "song@gmail.com");
    assert.equal(parseKeychainPayload(dualStore.get("gemini:antigravity"))?.email, "song@gmail.com");

    // 4) Windows 统一会话：忽略旧 win_cred_meta.json 指向的 gemini:antigravity hint，优先查写 gemini:antigravity-unified
    const winStorageDir = path.join(tmpHome, "win-storage");
    fs.mkdirSync(winStorageDir, { recursive: true });
    fs.writeFileSync(
      path.join(winStorageDir, "win_cred_meta.json"),
      JSON.stringify({ targetName: "gemini:antigravity", userName: "antigravity", persist: 2, blobEncoding: "utf8" }),
      "utf8"
    );
    const winCreds = new Map([
      ["gemini:antigravity", makePayload("oldwin@gmail.com", "ow")],
      ["gemini:antigravity-unified", ensureUnifiedPayload(makePayload("breezewin@gmail.com", "bw"), true)]
    ]);
    const winCalls = [];
    const winUnifiedExec = createCrossPlatformKeychainExec({
      storageDir: winStorageDir,
      platform: "win32",
      homeDir: tmpHome,
      execFileSyncFn: (_file, _args, opts) => {
        const mode = opts?.env?.AG_WINCRED_MODE;
        winCalls.push({ mode, env: opts?.env });
        if (mode === "find") {
          const target = `${opts.env.AG_WINCRED_SERVICE}:${opts.env.AG_WINCRED_ACCOUNT}`;
          const val = winCreds.get(target);
          if (!val) return JSON.stringify({ Found: false });
          return JSON.stringify({
            Found: true,
            TargetName: target,
            UserName: opts.env.AG_WINCRED_ACCOUNT,
            Persist: 2,
            BlobBase64: Buffer.from(val, "utf8").toString("base64")
          });
        }
        if (mode === "add") {
          const decoded = decodeWinCredBlob(Buffer.from(opts.env.AG_WINCRED_BLOB_B64, "base64"));
          winCreds.set(opts.env.AG_WINCRED_TARGET, decoded?.payload || "");
          return JSON.stringify({ ok: true, win32Error: 0 });
        }
        throw new Error("unexpected win mode");
      }
    });
    const winRead = winUnifiedExec(["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"]);
    assert.equal(parseKeychainPayload(winRead)?.email, "breezewin@gmail.com");
    assert.equal(winCalls[0].env.AG_WINCRED_ACCOUNT, "antigravity-unified");
    assert.equal(winCalls[0].env.AG_WINCRED_HINT_TARGET, "");

    winUnifiedExec(["add-generic-password", "-U", "-s", "gemini", "-a", "antigravity", "-w", makePayload("pengwin@gmail.com", "pw")]);
    const winAddCall = winCalls.find((c) => c.mode === "add");
    assert.equal(winAddCall.env.AG_WINCRED_TARGET, "gemini:antigravity-unified");
    assert.equal(winAddCall.env.AG_WINCRED_USER, "antigravity-unified");
    assert.equal(parseKeychainPayload(winCreds.get("gemini:antigravity-unified"))?.email, "pengwin@gmail.com");
    assert.equal(parseKeychainPayload(winCreds.get("gemini:antigravity-unified"))?.rawJson?.unified, true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("custom.js has no leftover host i18n localization hooks and decorates all four unified chat stream roles cleanly", () => {
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  for (const removed of [
    "initSlashAndSkillLocalization",
    "isChineseModeActive",
    "translateToolGroupSummary",
    "已确认执行",
    "已浏览文件"
  ]) {
    assert.equal(customJs.includes(removed), false, `custom.js must remove host i18n symbol/phrase: ${removed}`);
  }

  for (const sym of [
    "ask-question-entry-readonly",
    "user-message-bubble",
    "artifact-card",
    "step-plan",
    "ai-reply",
    "plan-card",
    "plan-proceed",
    "slashCommand:"
  ]) {
    assert.ok(customJs.includes(sym), `custom.js missing chat stream symbol/phrase: ${sym}`);
  }

  const customCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const sec15Idx = customCss.indexOf("15. 中央对话流主题沉浸分层布局");
  assert.ok(sec15Idx > 0, "custom.css must contain section 15");
  const sec15 = customCss.slice(sec15Idx);
  for (const sel of [
    '[data-nb-chat-role="user-bubble-frame"]',
    '[data-nb-chat-role="plan-card"]',
    '[data-nb-chat-role="step-plan"]',
    '[data-nb-chat-role="plan-proceed"]',
    '[data-nb-chat-role="ai-reply"]',
    ".md-divider-spacing"
  ]) {
    assert.ok(sec15.includes(sel), `Section 15 missing unified selector ${sel}`);
  }
  assert.equal(/@keyframes|\banimation\s*:/i.test(sec15), false, "Section 15 must remain free of @keyframes/animation:");
});

test("AI reply segmented cards switch defaults to off, wires dashboard toggle, and segments heading sections without moving DOM nodes", () => {
  const rootCfg = JSON.parse(fs.readFileSync(path.resolve("plugin_data/gravity-hub/config.json"), "utf8"));
  const mirrorCfg = JSON.parse(fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/config.json"), "utf8"));
  assert.equal(rootCfg.themeVars?.["--nb-fx-reply-cards"], "off", "root config must default --nb-fx-reply-cards to off");
  assert.equal(mirrorCfg.themeVars?.["--nb-fx-reply-cards"], "off", "mirror config must default --nb-fx-reply-cards to off");

  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const idxRow = html.indexOf('id="nb-fx-reply-cards-enabled"');
  assert.ok(idxRow > 0, "index.html must expose #nb-fx-reply-cards-enabled");
  const rowSlice = html.slice(Math.max(0, idxRow - 420), idxRow + 120);
  assert.ok(rowSlice.includes("默认关闭"), "AI reply cards toggle must clearly indicate 默认关闭");

  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appJs.includes('tv["--nb-fx-reply-cards"] === "on"'), "app.js must only enable reply cards when explicitly on");
  assert.ok(appJs.includes('nb-fx-reply-cards-enabled') && appJs.includes('"--nb-fx-reply-cards": on ? "on" : "off"'));

  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const fnStart = customJs.indexOf("function clearAiReplySegments(");
  const fnEnd = customJs.indexOf("function clearChatStreamDecorations(");
  assert.ok(fnStart > 0 && fnEnd > fnStart, "custom.js must define clearAiReplySegments and segmentAiReplyDom");
  const segSrc = customJs.slice(fnStart, fnEnd);

  const makeEl = (tagName, { className = "", textContent = "", children = [] } = {}) => {
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      className,
      textContent,
      children,
      firstElementChild: children[0] || null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      matches(sel) {
        return sel.split(",").some((s) => {
          const t = s.trim();
          if (t.startsWith(".")) return className.split(/\s+/).includes(t.slice(1));
          return false;
        });
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (sel === "[data-nb-reply-segmented]" && c.hasAttribute("data-nb-reply-segmented")) out.push(c);
            else if (sel === "[data-nb-reply-seg]" && c.hasAttribute("data-nb-reply-seg")) out.push(c);
            else if (sel === "[data-nb-reply-first]" && c.hasAttribute("data-nb-reply-first")) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) {
        if (sel.includes(".md-divider-spacing")) {
          return children.find((c) => c.matches?.(".md-divider-spacing")) || null;
        }
        return null;
      }
    };
    return el;
  };

  const sandbox = { document: { querySelectorAll: () => [] } };
  vm.runInNewContext(`${segSrc}; globalThis.__fns = { clearAiReplySegments, segmentAiReplyDom };`, sandbox);
  const { clearAiReplySegments, segmentAiReplyDom } = sandbox.__fns;

  const pLead = makeEl("P", { textContent: "已定位并修复问题。" });
  const hRoot = makeEl("H3", { textContent: "根因" });
  const olRoot = makeEl("OL", { textContent: "1. 跨 IIFE 调用异常" });
  const hChange = makeEl("H3", { textContent: "改动内容" });
  const ulChange = makeEl("UL", { textContent: "- custom.js 修复" });
  const hVerify = makeEl("H3", { textContent: "验证结果" });
  const ulVerify = makeEl("UL", { textContent: "- 63/63 通过" });
  const pOutro = makeEl("P", { textContent: "是否需要发布到 GitHub？" });
  const origChildren = [pLead, hRoot, olRoot, hChange, ulChange, hVerify, ulVerify, pOutro];
  const md = makeEl("DIV", { className: "md-divider-spacing", children: [...origChildren] });
  const replyEl = makeEl("DIV", { children: [md] });

  assert.equal(segmentAiReplyDom(replyEl), true);
  assert.equal(replyEl.getAttribute("data-nb-reply-segmented"), "1");
  assert.deepEqual(md.children, origChildren, "segmentAiReplyDom must never wrap, move, or recreate React children");
  assert.equal(pLead.getAttribute("data-nb-reply-seg"), "single");
  assert.equal(pLead.getAttribute("data-nb-reply-first"), "1");
  assert.equal(hRoot.getAttribute("data-nb-reply-seg"), "head");
  assert.equal(olRoot.getAttribute("data-nb-reply-seg"), "tail");
  assert.equal(hChange.getAttribute("data-nb-reply-seg"), "head");
  assert.equal(ulChange.getAttribute("data-nb-reply-seg"), "tail");
  assert.equal(hVerify.getAttribute("data-nb-reply-seg"), "head");
  assert.equal(ulVerify.getAttribute("data-nb-reply-seg"), "tail");
  assert.equal(pOutro.getAttribute("data-nb-reply-seg"), "single");

  clearAiReplySegments(replyEl);
  assert.equal(replyEl.getAttribute("data-nb-reply-segmented"), null);
  assert.equal(hRoot.getAttribute("data-nb-reply-seg"), null);
  assert.equal(pLead.getAttribute("data-nb-reply-first"), null);

  const customCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const sec15 = customCss.slice(customCss.indexOf("15. 中央对话流主题沉浸分层布局"));
  for (const needle of [
    'data-nb-fx-reply-cards="on"',
    'data-nb-reply-segmented="1"',
    '[data-nb-reply-seg="head"]',
    '[data-nb-reply-seg="tail"]',
    '[data-nb-reply-seg="single"]',
    "@layer base",
    "padding-inline-start: 38px !important",
    "blockquote::before"
  ]) {
    assert.ok(sec15.includes(needle), `custom.css Section 15 missing ${needle}`);
  }
  assert.equal(/@keyframes|\banimation\s*:/i.test(sec15), false, "Section 15 must remain free of @keyframes/animation:");
});

test("version.json, suite-version mirrors, header pill changelog modal, and backend mergeReleaseHistory stay synced and strictly ordered", () => {
  const rootBuf = fs.readFileSync(path.resolve("version.json"));
  const dataVerBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/suite-version.json"));
  const seedVerBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/suite-version.json"));
  assert.equal(Buffer.compare(rootBuf, dataVerBuf), 0, "plugin_data suite-version.json must stay byte-identical to version.json");
  assert.equal(Buffer.compare(rootBuf, seedVerBuf), 0, "user seed suite-version.json must stay byte-identical to version.json");

  const verObj = JSON.parse(rootBuf.toString("utf8"));
  assert.ok(Array.isArray(verObj.releases) && verObj.releases.length >= 22, "version.json must list >= 22 releases");
  assert.equal(verObj.releases[0].version, verObj.version, "releases[0].version must match top-level version.json version");

  const cmpVer = (a, b) => {
    const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  };
  for (let i = 0; i < verObj.releases.length; i++) {
    const r = verObj.releases[i];
    assert.match(String(r.version || ""), /^\d+\.\d+\.\d+$/, `release[${i}] must have valid semver`);
    assert.ok(Array.isArray(r.highlights) && r.highlights.length > 0, `release ${r.version} must have non-empty highlights`);
    if (i > 0) {
      assert.ok(cmpVer(verObj.releases[i - 1].version, r.version) > 0, `releases must stay strictly descending (${verObj.releases[i - 1].version} > ${r.version})`);
    }
  }

  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  for (const idAttr of ['id="nb-ver-pill"', 'id="nb-changelog-modal"', 'id="nb-changelog-list"', 'id="nb-releases-seed"']) {
    assert.ok(html.includes(idAttr), `index.html missing ${idAttr}`);
  }
  const seedMatch = html.match(/<script type="application\/json" id="nb-releases-seed">([\s\S]*?)<\/script>/);
  assert.ok(seedMatch, "index.html must embed #nb-releases-seed JSON");
  const parsedSeed = JSON.parse(seedMatch[1]);
  assert.deepEqual(parsedSeed, verObj.releases, "#nb-releases-seed in index.html must match version.json.releases");

  const css = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  for (const cls of [".nb-ver-btn", ".nb-modal.nb-modal-changelog", ".nb-cl-list", ".nb-cl-item", "html.nb-modal-open", "overscroll-behavior: contain"]) {
    assert.ok(css.includes(cls), `styles.css missing ${cls}`);
  }

  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  for (const sym of ["readSeedReleases", "buildMergedReleases", "renderChangelogModal", "openChangelogModal", "syncModalScrollLock", "esc(rel.version)", "esc(h)"]) {
    assert.ok(appJs.includes(sym), `app.js missing ${sym}`);
  }
  assert.ok(appJs.includes('getElementById("nb-changelog-modal")?.addEventListener("wheel"'), "app.js must block wheel bleed on #nb-changelog-modal");

  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(extSrc.includes("function mergeReleaseHistory("), "suite-extensions.mjs must define mergeReleaseHistory");
  assert.ok(extSrc.includes("releases: mergeReleaseHistory(remote, local)"), "checkSuiteUpdate must return merged releases");
});

test("Chat stream instant route/host transition hooks and native first-frame CSS selectors stay intact", () => {
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const customCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");

  for (const sym of [
    "function runChatDecorateImmediate(",
    "function syncChatHostObserver(",
    "function triggerChatRouteTransition(",
    "function ensureChatRouteHooks(",
    "__ag_chat_host_observer",
    "__ag_chat_route_hooks_v1",
    "__ag_chat_route_change_fn",
    "overview-panel-host"
  ]) {
    assert.ok(customJs.includes(sym), `custom.js missing ${sym}`);
  }
  assert.match(
    customJs,
    /hostObs\.observe\(targets\[i\],\s*\{\s*childList:\s*true,\s*subtree:\s*false\s*\}\)/,
    "hostObs must observe container childList with subtree: false"
  );

  const clearStart = customJs.indexOf("function clearChatStreamDecorations()");
  const clearEnd = customJs.indexOf("function decorateChatStreamDom()");
  assert.ok(clearStart > 0 && clearEnd > clearStart, "clearChatStreamDecorations bounds must be valid");
  const clearBody = customJs.slice(clearStart, clearEnd);
  for (const cleaned of ["__ag_chat_host_observer", "__ag_chat_switch_timers", "__ag_chat_route_change_fn", "__ag_chat_sidebar_click_fn"]) {
    assert.ok(clearBody.includes(cleaned), `clearChatStreamDecorations must clean up ${cleaned}`);
  }

  const sec15Start = customCss.indexOf("/* 15.1");
  const sec15 = customCss.slice(sec15Start);
  for (const sel of [
    '[data-testid="user-message-bubble"]',
    '[data-testid="artifact-card"]',
    '[data-testid="step-plan"]',
    '[data-testid="inline-card"]'
  ]) {
    assert.ok(sec15.includes(sel), `custom.css Section 15 missing first-frame selector ${sel}`);
  }
  assert.ok(!/@keyframes|animation\s*:/i.test(sec15), "custom.css Section 15 must remain animation-free");
});

test("Large token unit helpers convert cleanly to 亿 / B / 万 / T across Dashboard and host tooltip", () => {
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");

  const fnStart = appJs.indexOf("function fmtInt(n)");
  const fnEnd = appJs.indexOf("function formatResetTime(iso)");
  assert.ok(fnStart > 0 && fnEnd > fnStart, "app.js token formatter block must exist");
  const fmtSrc = appJs.slice(fnStart, fnEnd);

  const fns = vm.runInNewContext(`${fmtSrc}\n({ fmtInt, fmtNum, fmtCompactInt, fmtTokenZh, fmtHeroTokenApprox });`, {});
  assert.equal(fns.fmtHeroTokenApprox(1_454_363_700), "≈ 14.54 亿（1.45B）");
  assert.equal(fns.fmtTokenZh(1_454_363_700), "14.54 亿");
  assert.equal(fns.fmtCompactInt(1_454_363_700), "1.45B");
  assert.equal(fns.fmtHeroTokenApprox(203_685_523), "≈ 2.04 亿（203.7M）");
  assert.equal(fns.fmtTokenZh(203_685_523), "2.04 亿");
  assert.equal(fns.fmtTokenZh(1_241_334_656), "12.41 亿");
  assert.equal(fns.fmtTokenZh(3_586_437), "358.6 万");
  assert.equal(fns.fmtTokenZh(500), "500");
  assert.equal(fns.fmtHeroTokenApprox(500), "");

  const cStart = customJs.indexOf("function formatCompactTok(n)");
  const cEnd = customJs.indexOf("function syncCacheHitTooltipRow()");
  assert.ok(cStart > 0 && cEnd > cStart, "custom.js formatCompactTok must exist");
  const cFn = vm.runInNewContext(`${customJs.slice(cStart, cEnd)}\nformatCompactTok;`, {});
  assert.equal(cFn(1_454_363_700), "1.45B");
  assert.equal(cFn(203_685_523), "203.7M");
});

test("Native Antigravity 2.40.0 unified OAuth tokens delegate refresh to host LS instead of marking unauthorized_client as invalidGrant", () => {
  const mkB64 = (obj) => `go-keyring-base64:${Buffer.from(JSON.stringify(obj), "utf8").toString("base64")}`;

  const nativeUnified = mkB64({
    unified: true,
    id_token_email: "breeze@gmail.com",
    token: {
      access_token: "ya29.native240",
      token_type: "Bearer",
      refresh_token: "1//0g.native240",
      expiry: "2020-01-01T00:00:00Z"
    }
  });
  const legacyWithExpiresIn = ensureUnifiedPayload(
    mkB64({
      id_token_email: "legacy@gmail.com",
      token: {
        access_token: "ya29.legacy",
        token_type: "Bearer",
        refresh_token: "1//0g.legacy",
        expires_in: 3599,
        expiry: "2020-01-01T00:00:00Z"
      }
    }),
    true
  );
  const nonUnified = mkB64({
    id_token_email: "old@gmail.com",
    token: {
      access_token: "ya29.old",
      token_type: "Bearer",
      refresh_token: "1//0g.old",
      expiry: "2020-01-01T00:00:00Z"
    }
  });
  const unifiedNoRefresh = mkB64({
    unified: true,
    id_token_email: "nort@gmail.com",
    token: {
      access_token: "ya29.nort",
      token_type: "Bearer",
      expiry: "2020-01-01T00:00:00Z"
    }
  });

  assert.equal(isNativeUnifiedOAuthPayload(nativeUnified), true);
  assert.equal(isNativeUnifiedOAuthPayload(parseKeychainPayload(nativeUnified)), true);
  assert.equal(isNativeUnifiedOAuthPayload(legacyWithExpiresIn), false);
  assert.equal(isNativeUnifiedOAuthPayload(nonUnified), false);
  assert.equal(isNativeUnifiedOAuthPayload(unifiedNoRefresh), false);

  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes("isNativeUnifiedOAuthPayload as _isNativeUnifiedOAuthPayload"), "main.mjs must import isNativeUnifiedOAuthPayload");
  assert.ok(!mainSrc.includes('p.error==="invalid_grant"||p.error==="unauthorized_client"'), "curl branch must not classify unauthorized_client as invalidGrant");
  assert.ok(!mainSrc.includes('errCode==="invalid_grant"||errCode==="unauthorized_client"'), "fetch branch must not classify unauthorized_client as invalidGrant");
  assert.ok(mainSrc.includes('clientMismatch:cm'), "refreshAccessTokenDetailed must distinguish clientMismatch");
  assert.ok(mainSrc.includes('delegatedToHost:!0'), "refreshAccountBeforeSwitch must delegate unified/clientMismatch refresh to host LS");
  assert.ok(mainSrc.includes('d.authError==="unauthorized_client"'), "listAccounts must auto-heal stale unauthorized_client authError entries");
});

test("14-inch narrow dashboard layout and zero-reflow seamless left-sidebar scrolling stay intact", () => {
  const stylesCss = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  const idxHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");

  assert.ok(idxHtml.includes("nb-as-field") && idxHtml.includes("nb-as-rule-group") && idxHtml.includes("nb-as-rule-hint"), "index.html must group narrow-screen rules & fields");
  assert.ok(appJs.includes("nb-pool-weekly") && appJs.includes("nb-pool-5h"), "app.js must render structured weekly/5h pool spans");
  assert.ok(stylesCss.includes("@media (max-width: 640px)"), "styles.css must include 14-inch narrow breakpoint");
  assert.ok(stylesCss.includes(".nb-as-field") && stylesCss.includes(".nb-as-rule-group"), "styles.css must style nb-as-field & nb-as-rule-group");
  assert.match(stylesCss, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*\.nb-order-item\s*\{[^}]*flex-direction:\s*column;/);
  assert.match(stylesCss, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*\.nb-order-actions\s*\{[^}]*min-width:\s*0;/);
  assert.match(stylesCss, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*\.nb-pool-chip\s*\{[^}]*border-radius:\s*10px;/);

  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const cJsUser = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
  const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const cCssUser = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8");
  assert.equal(cJs, cJsUser, "plugin_data/gravity-hub/custom.js must remain byte-identical to user/custom.js");
  assert.equal(cCss, cCssUser, "plugin_data/gravity-hub/custom.css must remain byte-identical to user/custom.css");

  assert.ok(!cJs.includes("rr.top < sectionTop"), "custom.js must not skip offscreen sidebar rows by viewport top");
  assert.ok(!cJs.includes("sr.bottom > footerTop"), "custom.js must not skip offscreen folder SVGs by viewport bottom");
  assert.ok(cJs.includes("compareDocumentPosition"), "custom.js must order sidebar sections via compareDocumentPosition");
  assert.ok(cJs.includes("function decorateSidebarIncremental("), "custom.js must expose O(k) incremental sidebar decorator");
  assert.ok(cJs.includes("function decorateSidebarScrollFast("), "custom.js must expose zero-reflow fast scroll decorator");
  assert.ok(cJs.includes("window.__ag_sidebar_scroll_state"), "custom.js must track scroll state in memory without mutating root aside attributes");
  assert.ok(!cJs.includes('setAttribute("data-nb-sb-scrolling", "1")'), "custom.js must NOT toggle data-nb-sb-scrolling on <aside> during scroll");
  assert.ok(cJs.includes('"data-nb-sb-scrolling"'), "teardown must still strip any legacy data-nb-sb-scrolling");
  assert.ok(cJs.includes("characterData: isIsolatedSidebar"), "custom.js must watch characterData only on isolated sidebar aside");
  assert.ok(cCss.includes("overflow-anchor: none !important;"), "custom.css must disable scroll anchoring on virtualized sidebar scrollers");
  const convRowRule = cCss.match(/\[data-nb-sidebar="1"\]\s+\[data-nb-sb-role="conv-row"\],\s*\n\[data-nb-sidebar="1"\]\s+\[data-testid="conversation-row-sidebar"\]\s*\{([^}]*)\}/);
  assert.ok(convRowRule, "custom.css must define conv-row rule");
  assert.ok(!convRowRule[1].includes("contain: layout"), "conv-row must NOT use contain: layout (causes blank upper viewport on fast upward virtualized scroll)");
  assert.ok(!cCss.includes('[data-nb-sb-role="conv-row"] div:has(> button)'), "sidebar CSS must avoid :has(> button) selector storms during scroll");
});

test("v2.2.42 startup white-screen fix, suite-last-route migration, official language migration, and installer sandbox verification", async () => {
  // 1. suite-last-route.json 旧版 enabled: true 自动迁移为 false，保留 route/title/savedAt，并阻止重新开启
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-v2242-verify-"));
  try {
    const legacyDir = path.join(tmpRoot, "legacy-data");
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyRoute = "/c/dead-session-0000?tab=bgtask__123";
    fs.writeFileSync(path.join(legacyDir, "suite-last-route.json"), JSON.stringify({
      enabled: true,
      route: legacyRoute,
      title: "旧会话标题",
      savedAt: 1700000000123
    }, null, 2));
    const extLegacy = initSuiteExtensions({
      dataDir: legacyDir,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      reloadAll: async () => {},
      appDataDir: tmpRoot
    });
    try {
      const migratedDisk = JSON.parse(fs.readFileSync(path.join(legacyDir, "suite-last-route.json"), "utf8"));
      assert.equal(migratedDisk.enabled, false, "boot migration must persist enabled: false");
      assert.equal(migratedDisk.route, legacyRoute, "boot migration must preserve route");
      assert.equal(migratedDisk.title, "旧会话标题", "boot migration must preserve title");
      assert.equal(migratedDisk.savedAt, 1700000000123, "boot migration must preserve savedAt");

      const routes = new Map();
      extLegacy.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
      const getRes = await routes.get("GET /api/suite-last-route")();
      assert.equal(getRes.enabled, false, "GET /api/suite-last-route must return enabled: false");
      assert.equal(getRes.route, legacyRoute, "GET /api/suite-last-route must preserve route");
      assert.equal(getRes.title, "旧会话标题", "GET /api/suite-last-route must preserve title");
      assert.equal(getRes.savedAt, 1700000000123, "GET /api/suite-last-route must preserve savedAt");

      const postRes = await routes.get("POST /api/suite-last-route")(
        JSON.stringify({ enabled: true, route: "/c/new-session-1111", title: "新会话" })
      );
      assert.equal(postRes.enabled, false, "POST /api/suite-last-route must never re-enable auto restore");
      assert.equal(postRes.route, "/c/new-session-1111", "passive route recording must keep working for history directory");
    } finally {
      extLegacy.closeBridge?.();
    }

    // 空目录（全新安装）读取 enabled 必须为 false
    const freshDir = path.join(tmpRoot, "fresh-data");
    fs.mkdirSync(freshDir, { recursive: true });
    const extFresh = initSuiteExtensions({
      dataDir: freshDir,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      reloadAll: async () => {},
      appDataDir: tmpRoot
    });
    try {
      const freshRoutes = new Map();
      extFresh.registerOnOe({ api(p, h, m = "POST") { freshRoutes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
      const getFresh = await freshRoutes.get("GET /api/suite-last-route")();
      assert.equal(getFresh.enabled, false, "fresh install must default suite-last-route enabled to false");
    } finally {
      extFresh.closeBridge?.();
    }

    // 2. custom.js 移除启动跳转与启动看门狗，保留按需面板自愈与被动路由记录
    const cJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
    const cJsMirrorBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
    assert.equal(Buffer.compare(cJsBuf, cJsMirrorBuf), 0, "custom.js mirror must stay byte-identical");
    const cJs = cJsBuf.toString("utf8");
    const fnStart = cJs.indexOf("function initLastRoutePersistence()");
    const fnEnd = cJs.indexOf("function getLiveComposerBox()");
    assert.ok(fnStart > 0 && fnEnd > fnStart, "initLastRoutePersistence bounds must be valid");
    const initLrBody = cJs.slice(fnStart, fnEnd);
    assert.ok(!initLrBody.includes("location.replace"), "initLastRoutePersistence must not redirect via location.replace");
    assert.ok(!initLrBody.includes("PopStateEvent"), "initLastRoutePersistence must not dispatch synthetic popstate on boot");
    assert.ok(!initLrBody.includes("已自动恢复上次关闭时的页面"), "initLastRoutePersistence must not show auto-restore notice");
    assert.ok(!initLrBody.includes("scheduleSidecarBootWatchdog"), "initLastRoutePersistence must not schedule boot watchdog");
    assert.ok(!cJs.includes("scheduleSidecarBootWatchdog"), "custom.js must remove scheduleSidecarBootWatchdog");
    assert.ok(cJs.includes("clickedKey") && cJs.includes("isSidecarSlotStuck(spec)"), "custom.js must recover stuck extension panels on user click");

    // 3. index.html / app.js 移除「启用自动恢复」与宿主语言开关（排除 #nb-releases-seed 历史公告 JSON）
    const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const htmlUi = html.replace(/<script type="application\/json" id="nb-releases-seed">[\s\S]*?<\/script>/, "");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    assert.ok(!htmlUi.includes("nb-lr-enabled") && !htmlUi.includes("启用自动恢复"), "index.html must remove auto-restore switch");
    assert.ok(!htmlUi.includes("nb-cfg-lang-seg"), "index.html must remove host language selector");
    assert.ok(htmlUi.includes("设置 → 外观 → 语言"), "index.html must direct users to official display language setting");
    assert.ok(!appJs.includes("nb-lr-enabled") && !appJs.includes("/api/suite-last-route"), "app.js must remove auto-restore controls");
    assert.ok(!appJs.includes("nb-cfg-lang-seg"), "app.js must remove host language switch handler");

    // 4. macOS 沙箱全量安装与 --update-only 覆盖升级实测
    const fakeHome = path.join(tmpRoot, "mac-home");
    const dataDst = path.join(fakeHome, ".gemini/antigravity/plugin_data/gravity-hub");
    const scDataDst = path.join(fakeHome, ".gemini/antigravity/sidecar_data/gravity-hub/dashboard");
    const userSeedDst = path.join(fakeHome, ".gemini/config/plugins/gravity-hub/sidecars/dashboard/user");
    fs.mkdirSync(dataDst, { recursive: true });
    fs.mkdirSync(scDataDst, { recursive: true });
    fs.mkdirSync(userSeedDst, { recursive: true });
    const backupDict = JSON.stringify({ CustomKey: "保留用户备份" });
    fs.writeFileSync(path.join(dataDst, "i18n.override.json"), backupDict);
    fs.writeFileSync(path.join(userSeedDst, "i18n.override.json"), "{}");
    fs.writeFileSync(path.join(dataDst, "suite-last-route.json"), JSON.stringify({ enabled: true, route: "/c/keep-me?tab=bgtask__9", title: "原会话", savedAt: 42 }));
    execFileSync("bash", [path.resolve("install-mac.sh"), "--update-only"], {
      env: { ...process.env, HOME: fakeHome },
      stdio: "pipe"
    });
    assert.equal(fs.readFileSync(path.join(dataDst, "i18n.override.json"), "utf8"), backupDict, "install-mac.sh must preserve user backup i18n.override.json");
    assert.equal(fs.existsSync(path.join(userSeedDst, "i18n.override.json")), false, "install-mac.sh must not deploy user/i18n.override.json");
    const macMigratedLr = JSON.parse(fs.readFileSync(path.join(dataDst, "suite-last-route.json"), "utf8"));
    assert.equal(macMigratedLr.enabled, false, "install-mac.sh must migrate suite-last-route.json enabled to false");
    assert.equal(macMigratedLr.route, "/c/keep-me?tab=bgtask__9", "install-mac.sh must preserve route");
    const curVer = JSON.parse(fs.readFileSync(path.resolve("version.json"), "utf8")).version;
    for (const p of ["gravity-hub", "gravity-explorer", "gravity-vault"]) {
      const pj = JSON.parse(fs.readFileSync(path.join(fakeHome, ".gemini/config/plugins", p, "plugin.json"), "utf8"));
      assert.equal(pj.version, curVer, `${p}/plugin.json must be ${curVer} after macOS update`);
    }

    // 5. Windows 脚本静态契约检查（UTF-8 BOM、停止部署词典、迁移 suite-last-route.json）
    const psBuf = fs.readFileSync(path.resolve("install-win.ps1"));
    assert.deepEqual([...psBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
    const psTxt = psBuf.toString("utf8");
    assert.ok(!psTxt.includes('"custom.css", "custom.js", "i18n.override.json"'), "install-win.ps1 must not deploy i18n.override.json");
    assert.ok(psTxt.includes("suite-last-route.json") && psTxt.includes("enabled = $false"), "install-win.ps1 must migrate suite-last-route.json enabled to false");
    assert.ok(psTxt.includes(`v${curVer}`), `install-win.ps1 must reference v${curVer}`);

    // 6. main.mjs coreRuntimeJs mock 执行：De() 不改写宿主文案、不创建 i18n MutationObserver
    const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
    const rtStart = mainSrc.indexOf("coreRuntimeJs:`") + "coreRuntimeJs:`".length;
    const rtEnd = mainSrc.indexOf("`}}catch{return null}})()");
    const coreJs = new Function(`return \`${mainSrc.slice(rtStart, rtEnd)}\``)();
    const createdObservers = [];
    const mockHostNode = { nodeType: 3, nodeValue: "Settings", textContent: "Settings" };
    let walkedOnce = false;
    const noopFn = () => {};
    const mockDoc = {
      hidden: false,
      body: {
        appendChild: noopFn,
        querySelectorAll: () => [],
        querySelector: () => null,
        contains: () => true
      },
      documentElement: {
        setAttribute: noopFn,
        removeAttribute: noopFn,
        getAttribute: () => null,
        style: { setProperty: noopFn, removeProperty: noopFn }
      },
      head: { appendChild: noopFn },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: "", className: "", style: {}, dataset: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, getAttribute(k) { return this.attrs[k] ?? null; }, appendChild: noopFn, addEventListener: noopFn, remove: noopFn, querySelector: () => null, querySelectorAll: () => [] }),
      addEventListener: noopFn,
      createTreeWalker: () => ({
        currentNode: null,
        nextNode() {
          if (walkedOnce) return null;
          walkedOnce = true;
          this.currentNode = mockHostNode;
          return mockHostNode;
        }
      })
    };
    const mockWin = {
      top: null,
      location: { pathname: "/", search: "", hash: "", href: "http://127.0.0.1/" },
      history: { state: null, pushState: noopFn, replaceState: noopFn },
      localStorage: { getItem: () => null, setItem: noopFn, removeItem: noopFn, length: 0, key: () => null },
      addEventListener: noopFn,
      matchMedia: () => ({ matches: true, addEventListener: noopFn }),
      __AG_BOOT_PAYLOAD__: {
        version: "2.2.42-test",
        enabled: true,
        platform: "darwin",
        themeMode: "dark",
        presets: { light: "default", dark: "default" },
        modules: { metrics: false, activitySummary: false, deadlockHealer: false, customCss: false, customJs: false },
        selectors: { inputBoxId: "antigravity.agentSidePanelInputBox", branchPillInBox: '[data-testid="branch-pill-trigger"]', homeGreeting: '[data-testid="home-greeting"]' },
        advanced: { labsDeveloperMode: false },
        themeVars: {}
      }
    };
    mockWin.top = mockWin;
    class MockObserver {
      constructor() { createdObservers.push(this); }
      observe() {}
      disconnect() {}
    }
    class MockElement {}
    class MockHTMLElement {}
    new Function("window", "document", "history", "location", "navigator", "Element", "HTMLElement", "Node", "MutationObserver", "NodeFilter", "URLSearchParams", "setInterval", "clearInterval", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "console", coreJs)(
      mockWin, mockDoc, mockWin.history, mockWin.location, { platform: "MacIntel" }, MockElement, MockHTMLElement, { ELEMENT_NODE: 1, TEXT_NODE: 3 }, MockObserver, { SHOW_TEXT: 4 }, URLSearchParams, () => 1, noopFn, () => 1, noopFn, () => 1, noopFn, mockWin.localStorage, console
    );
    assert.equal(mockHostNode.nodeValue, "Settings", "coreRuntimeJs must not rewrite host text nodes");
    assert.equal(mockWin.__ag_i18n_observer ?? null, null, "coreRuntimeJs must not install host i18n MutationObserver");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("All 48 theme presets (8 Gravity/Codex + 40 GitPulse) stay wired across index.html, styles.css, custom.css, and app.js", () => {
  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const styles = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const cCssBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"));
  const cCssMirrorBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"));
  assert.equal(Buffer.compare(cCssBuf, cCssMirrorBuf), 0, "custom.css mirror must stay byte-identical");
  const cCss = cCssBuf.toString("utf8");

  const darkIds = [
    "default", "claude-dark", "vintage-dark", "codex-dark",
    "gitpulse-dark", "github-dark", "idea-darcula", "dracula", "sublime-monokai",
    "tokyo-night", "one-dark-pro", "catppuccin-mocha", "nord-dark", "gruvbox-dark",
    "solarized-dark", "rose-pine", "kanagawa-wave", "everforest-dark", "night-owl",
    "ayu-mirage", "material-ocean", "catppuccin-macchiato", "vesper-dark", "synthwave-84"
  ];
  const lightIds = [
    "default", "high-contrast", "claude-desktop-purewhite", "codex-light",
    "gitpulse-light", "github-light", "idea-light", "solarized-light", "one-light",
    "catppuccin-latte", "tokyo-night-day", "nord-light", "gruvbox-light", "rose-pine-dawn",
    "everforest-light", "kanagawa-lotus", "ayu-light", "night-owl-light", "material-lighter",
    "github-soft-light", "quiet-light", "flexoki-light", "blossom-light", "iceberg-light"
  ];

  for (const id of darkIds) {
    assert.ok(html.includes(`data-preset="${id}"`), `index.html missing dark preset ${id}`);
    assert.ok(styles.includes(`html[data-theme="dark"][data-preset="${id}"]`), `styles.css missing dark preset ${id}`);
    assert.ok(cCss.includes(`html[data-ag-color-scheme="dark"][data-ag-preset="${id}"]`), `custom.css missing dark preset ${id}`);
  }
  for (const id of lightIds) {
    assert.ok(html.includes(`data-preset="${id}"`), `index.html missing light preset ${id}`);
    assert.ok(styles.includes(`html[data-theme="light"][data-preset="${id}"]`), `styles.css missing light preset ${id}`);
    assert.ok(cCss.includes(`html:not([data-ag-color-scheme="dark"])[data-ag-preset="${id}"]`), `custom.css missing light preset ${id}`);
  }

  for (const alias of ["nord", "tokyo-day", "nord-snow"]) {
    assert.ok(styles.includes(`data-preset="${alias}"`), `styles.css missing legacy alias ${alias}`);
    assert.ok(cCss.includes(`data-ag-preset="${alias}"`), `custom.css missing legacy alias ${alias}`);
  }
  assert.ok(appJs.includes("DARK_PRESET_ALIAS") && appJs.includes("LIGHT_PRESET_ALIAS"), "app.js must normalize legacy preset aliases");
  assert.ok(styles.includes(".nb-preset-swatch") && html.includes("nb-preset-swatch"), "swatch UI must be wired in index.html & styles.css");

  const colorChecks = [
    ["gitpulse-dark", "#202229"],
    ["idea-darcula", "#2b2b2b"],
    ["sublime-monokai", "#272822"],
    ["solarized-dark", "#002b36"],
    ["rose-pine", "#1f1d2e"],
    ["kanagawa-wave", "#1f1f28"],
    ["everforest-dark", "#2d353b"],
    ["night-owl", "#011627"],
    ["ayu-mirage", "#1f2430"],
    ["material-ocean", "#0f111a"],
    ["catppuccin-macchiato", "#24273a"],
    ["vesper-dark", "#141414"],
    ["synthwave-84", "#262335"],
    ["gitpulse-light", "#fcfcfd"],
    ["gruvbox-light", "#fbf1c7"],
    ["kanagawa-lotus", "#f2ecbc"],
    ["flexoki-light", "#fffcf0"],
    ["blossom-light", "#fdf8fa"],
    ["iceberg-light", "#e8e9ec"]
  ];
  for (const [id, hex] of colorChecks) {
    assert.match(styles, new RegExp(`data-preset="${id}"[\\s\\S]{0,260}${hex}`), `styles.css ${id} missing ${hex}`);
    assert.match(cCss, new RegExp(`data-ag-preset="${id}"[\\s\\S]{0,260}${hex}`), `custom.css ${id} missing ${hex}`);
  }
});

test("install-mac.sh resolves real GUI-safe Node binary, prefers v22+, and avoids shim/space paths in sidecar.json", () => {
  const shSrc = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  for (const needle of [
    "process.versions?.electron",
    "delete childEnv.ELECTRON_RUN_AS_NODE",
    "delete childEnv.GRAVITY_NODE_BIN"
  ]) {
    assert.ok(extSrc.includes(needle), `suite-extensions.mjs missing ${needle}`);
  }
  for (const needle of [
    "fs.realpathSync(p)",
    "env -u ELECTRON_RUN_AS_NODE",
    "*.app/Contents/*",
    'SIDECAR_CMD="node"',
    'env -i HOME="$HOME" PATH="/usr/bin:/bin:/usr/sbin:/sbin"',
    "gravity-node",
    ".volta/tools/image/node",
    ".asdf/installs/nodejs",
    ".local/share/mise/installs/node",
    "fnm/node-versions",
    ".nvm/versions/node",
    "/opt/homebrew/opt/node@22/bin/node"
  ]) {
    assert.ok(shSrc.includes(needle), `install-mac.sh missing ${needle}`);
  }
  assert.ok(!shSrc.includes("/usr/bin/python3"), "install-mac.sh must not depend on /usr/bin/python3 to write sidecar.json");
  assert.ok(!shSrc.includes('ELECTRON_RUN_AS_NODE=1 "$HELPER_BIN"'), "install-mac.sh must not invoke Electron Helper to write sidecar.json");

  if (process.platform === "darwin") {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ag-mac-node-test-"));
    try {
      const shimDir = path.join(tmpHome, "Library", "Application Support", "fake node", "bin");
      fs.mkdirSync(shimDir, { recursive: true });
      const shimPath = path.join(shimDir, "node");
      fs.writeFileSync(shimPath, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });

      const res = execFileSync("bash", [path.resolve("install-mac.sh"), "--update-only"], {
        env: {
          ...process.env,
          HOME: tmpHome,
          GRAVITY_NODE_BIN: shimPath
        },
        encoding: "utf8"
      });
      assert.ok(res.includes("热更新完成"), "isolated --update-only must complete");

      const hubSidecar = JSON.parse(
        fs.readFileSync(
          path.join(tmpHome, ".gemini/config/plugins/gravity-hub/sidecars/dashboard/sidecar.json"),
          "utf8"
        )
      );
      const realExec = fs.realpathSync(process.execPath);
      assert.equal(hubSidecar.command, realExec, "sidecar.json command must dereference shell shim to real Node binary");
      assert.ok(!/\s/.test(hubSidecar.command), "sidecar.json command must not contain whitespace");

      // 模拟 Antigravity 内置 Electron Helper + 无独立 Node 环境，断言绝不写入 Helper 且自动回退 "node"
      const tmpHomeHelper = fs.mkdtempSync(path.join(os.tmpdir(), "ag-mac-helper-test-"));
      try {
        const helperDir = path.join(tmpHomeHelper, "Applications", "Antigravity.app", "Contents", "Frameworks", "Antigravity Helper.app", "Contents", "MacOS");
        fs.mkdirSync(helperDir, { recursive: true });
        const fakeHelper = path.join(helperDir, "Antigravity Helper");
        fs.writeFileSync(fakeHelper, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });

        const sidecarRels = [
          ".gemini/config/plugins/gravity-hub/sidecars/dashboard/sidecar.json",
          ".gemini/config/plugins/gravity-explorer/sidecars/panel/sidecar.json",
          ".gemini/config/plugins/gravity-vault/sidecars/dock/sidecar.json"
        ];
        for (const rel of sidecarRels) {
          const targetPath = path.join(tmpHomeHelper, rel);
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(
            targetPath,
            JSON.stringify({
              command: "/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper",
              args: ["main.mjs"]
            }, null, 2) + "\n",
            "utf8"
          );
        }

        const helperRes = execFileSync("bash", [path.resolve("install-mac.sh"), "--update-only"], {
          env: {
            HOME: tmpHomeHelper,
            PATH: "/usr/bin:/bin",
            GRAVITY_NODE_BIN: fakeHelper,
            ELECTRON_RUN_AS_NODE: "1"
          },
          encoding: "utf8"
        });
        assert.ok(helperRes.includes("热更新完成"), "no-node fallback --update-only must complete");
        for (const rel of sidecarRels) {
          const data = JSON.parse(fs.readFileSync(path.join(tmpHomeHelper, rel), "utf8"));
          assert.equal(data.command, "node", `${rel} must fall back to "node" instead of Antigravity Helper`);
        }
      } finally {
        fs.rmSync(tmpHomeHelper, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  }
});

test("Sidebar settings gear button never receives folder icon and self-heals stale data-nb-sb-ico", () => {
  const rootCustomJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const mirrorCustomJsBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  assert.equal(Buffer.compare(rootCustomJsBuf, mirrorCustomJsBuf), 0, "custom.js mirror must stay byte-identical");
  const customJs = rootCustomJsBuf.toString("utf8");

  for (const needle of [
    "function isSidebarSettingsControl(",
    "function isSidebarAccountOrSettingsEl(",
    "function clearSidebarIcoAttrs(",
    "settings|cog|gear|sliders",
    'sb.querySelectorAll(\'svg[data-nb-sb-ico="folder"]\')'
  ]) {
    assert.ok(customJs.includes(needle), `custom.js missing ${needle}`);
  }

  const startIdx = customJs.indexOf("const SB_NON_FOLDER_ICO_RE =");
  const endIdx = customJs.indexOf("function decorateSidebarIncremental(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "failed to slice sidebar decoration helpers from custom.js");
  const helpersSrc = customJs.slice(startIdx, endIdx);

  // 极简内存 DOM（支持基础选择器、树关系、属性读写与文档顺序比较）
  const matchesSimple = (el, sel) => {
    const s = sel.trim();
    if (!s) return false;
    if (s.includes(",")) return s.split(",").some((part) => matchesSimple(el, part));
    let rest = s;
    const tagMatch = rest.match(/^([a-z][a-z0-9-]*)/i);
    if (tagMatch) {
      if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const idRe = /#([a-z0-9_-]+)/gi;
    let m;
    while ((m = idRe.exec(rest))) {
      if (el.id !== m[1]) return false;
    }
    rest = rest.replace(idRe, "");
    const clsRe = /\.([a-z0-9_-]+)/gi;
    while ((m = clsRe.exec(rest))) {
      const classes = String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
      if (!classes.includes(m[1])) return false;
    }
    rest = rest.replace(clsRe, "");
    const attrRe = /\[([a-z0-9_-]+)(?:(\*?=)"([^"]*)"(?:\s+(i))?)?\]/gi;
    while ((m = attrRe.exec(rest))) {
      const [, attrName, op, expected, flag] = m;
      if (!el.hasAttribute(attrName)) return false;
      if (op) {
        const raw = String(el.getAttribute(attrName) || "");
        const a = flag === "i" ? raw.toLowerCase() : raw;
        const b = flag === "i" ? expected.toLowerCase() : expected;
        if (op === "=" && a !== b) return false;
        if (op === "*=" && !a.includes(b)) return false;
      }
    }
    rest = rest.replace(attrRe, "").trim();
    return rest === "";
  };

  class MockElement {
    constructor(tagName, attrs = {}, children = []) {
      this.tagName = tagName.toUpperCase();
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.children = [];
      this.parentElement = null;
      this.isConnected = true;
      this._text = "";
      for (const ch of children) {
        if (typeof ch === "string") {
          this._text += ch;
        } else {
          this.appendChild(ch);
        }
      }
    }
    get id() { return this.attrs.get("id") || ""; }
    set id(v) { this.attrs.set("id", String(v)); }
    get className() { return this.attrs.get("class") || ""; }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._text = String(v);
      this.children = [];
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    matches(sel) { return matchesSimple(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    getDescendants() {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelectorAll(sel) {
      return this.getDescendants().filter((el) => matchesSimple(el, sel));
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    getBoundingClientRect() {
      return { left: 0, width: 280, height: 800 };
    }
    compareDocumentPosition(other) {
      if (this === other) return 0;
      let root = this;
      while (root.parentElement) root = root.parentElement;
      const flat = [root, ...root.getDescendants()];
      const a = flat.indexOf(this);
      const b = flat.indexOf(other);
      if (a < 0 || b < 0) return 0;
      return a < b ? 4 : 2;
    }
  }

  const runDecorate = (sidebar) => {
    const doc = {
      body: sidebar,
      querySelectorAll: (sel) => (matchesSimple(sidebar, sel) ? [sidebar, ...sidebar.querySelectorAll(sel)] : sidebar.querySelectorAll(sel)),
      querySelector: (sel) => doc.querySelectorAll(sel)[0] || null
    };
    const fn = new Function(
      "Element",
      "document",
      "window",
      "isSuiteActive",
      "queueMicrotask",
      "ensureSidebarObserver",
      `${helpersSrc}\nreturn { decorateLeftSidebarDom, findSidebarAccountFooter, isSidebarSettingsControl };`
    );
    const api = fn(MockElement, doc, {}, () => true, () => {}, () => {});
    api.decorateLeftSidebarDom();
    return api;
  };

  // 场景 1：启动竞态无账号按钮，仅存在 settings-button（含隐藏文本「系统设置」和 lucide-settings）
  {
    const gearSvg = new MockElement("svg", { class: "lucide lucide-settings" });
    const settingsBtn = new MockElement(
      "button",
      { "data-testid": "settings-button", title: "系统设置" },
      [gearSvg, new MockElement("span", { class: "truncate" }, ["系统设置"])]
    );
    const footer = new MockElement("div", {}, [settingsBtn]);
    const header = new MockElement("div", {}, [new MockElement("span", {}, ["项目管理"])]);
    const sb = new MockElement("aside", { "data-nb-sidebar": "1" }, [header, footer]);
    runDecorate(sb);
    assert.equal(footer.getAttribute("data-nb-sb-role"), "account-footer");
    assert.equal(settingsBtn.getAttribute("data-nb-sb-role"), "account-settings");
    assert.equal(gearSvg.hasAttribute("data-nb-sb-ico"), false);
  }

  // 场景 2：启动占位态（#ag-sidebar-account-btn 显示 Loading... / ...，无 @ 且无 img）
  {
    const gearSvg = new MockElement("svg", { class: "lucide lucide-settings" });
    const settingsBtn = new MockElement(
      "button",
      { "data-testid": "settings-button" },
      [gearSvg, new MockElement("span", { class: "truncate" }, ["Settings"])]
    );
    const accountBtn = new MockElement(
      "button",
      { id: "ag-sidebar-account-btn", type: "button" },
      [new MockElement("div", {}, ["Loading... ..."])]
    );
    const footer = new MockElement("div", {}, [accountBtn, settingsBtn]);
    const header = new MockElement("div", {}, [new MockElement("span", {}, ["项目管理"])]);
    const sb = new MockElement("aside", { "data-nb-sidebar": "1" }, [header, footer]);
    runDecorate(sb);
    assert.equal(footer.getAttribute("data-nb-sb-role"), "account-footer");
    assert.equal(accountBtn.getAttribute("data-nb-sb-role"), "account-profile");
    assert.equal(settingsBtn.getAttribute("data-nb-sb-role"), "account-settings");
    assert.equal(gearSvg.hasAttribute("data-nb-sb-ico"), false);
  }

  // 场景 3：热更新自愈（预置脏状态：account-footer 落在 #ag-sidebar-account-btn、settings-button 被误标 project-row 与 folder）
  {
    const gearSvg = new MockElement("svg", { class: "lucide lucide-cog", "data-nb-sb-ico": "folder" });
    const settingsBtn = new MockElement(
      "button",
      {
        "data-testid": "settings-button",
        "data-nb-sb-role": "project-row",
        "data-nb-sb-open": "1",
        "data-nb-sb-current-project": "1"
      },
      [gearSvg, new MockElement("span", {}, ["系统设置"])]
    );
    const accountBtn = new MockElement(
      "button",
      { id: "ag-sidebar-account-btn", "data-nb-sb-role": "account-footer" },
      [new MockElement("img", { src: "avatar.png" }), new MockElement("span", {}, ["user@example.com"])]
    );
    const footer = new MockElement("div", {}, [accountBtn, settingsBtn]);
    const header = new MockElement("div", {}, [new MockElement("span", {}, ["项目管理"])]);
    const sb = new MockElement("aside", { "data-nb-sidebar": "1" }, [header, footer]);
    runDecorate(sb);
    assert.equal(footer.getAttribute("data-nb-sb-role"), "account-footer");
    assert.equal(accountBtn.getAttribute("data-nb-sb-role"), "account-profile");
    assert.equal(settingsBtn.getAttribute("data-nb-sb-role"), "account-settings");
    assert.equal(settingsBtn.hasAttribute("data-nb-sb-open"), false);
    assert.equal(settingsBtn.hasAttribute("data-nb-sb-current-project"), false);
    assert.equal(gearSvg.hasAttribute("data-nb-sb-ico"), false);
  }

  // 场景 4：真实项目行（含名为 settings 的文件夹项目）仍正常获得 project-row 与 folder 图标
  {
    const projFolderSvg1 = new MockElement("svg", { class: "lucide lucide-folder" });
    const projRow1 = new MockElement(
      "button",
      { "aria-expanded": "true" },
      [projFolderSvg1, new MockElement("span", {}, ["antigravity-ui-suggestion"])]
    );
    const projFolderSvg2 = new MockElement("svg", { class: "lucide lucide-folder" });
    const projRow2 = new MockElement(
      "button",
      { "aria-expanded": "false" },
      [projFolderSvg2, new MockElement("span", {}, ["settings"])]
    );
    const gearSvg = new MockElement("svg", { class: "lucide lucide-settings" });
    const settingsBtn = new MockElement(
      "button",
      { "data-testid": "settings-button" },
      [gearSvg, new MockElement("span", {}, ["系统设置"])]
    );
    const footer = new MockElement("div", {}, [settingsBtn]);
    const header = new MockElement("div", {}, [new MockElement("span", {}, ["项目管理"])]);
    const sb = new MockElement("aside", { "data-nb-sidebar": "1" }, [header, projRow1, projRow2, footer]);
    runDecorate(sb);
    assert.equal(projRow1.getAttribute("data-nb-sb-role"), "project-row");
    assert.equal(projFolderSvg1.getAttribute("data-nb-sb-ico"), "folder");
    assert.equal(projRow2.getAttribute("data-nb-sb-role"), "project-row");
    assert.equal(projFolderSvg2.getAttribute("data-nb-sb-ico"), "folder");
    assert.equal(settingsBtn.getAttribute("data-nb-sb-role"), "account-settings");
    assert.equal(gearSvg.hasAttribute("data-nb-sb-ico"), false);
  }
});

test("Sidebar drag visuals, Windows zero-Node update anti-stale guards, and Explorer/Vault 48-preset sync stay intact", () => {
  // 1. 左侧栏拖拽修复
  const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.equal(cCss, fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8"));
  assert.equal(cJs, fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8"));

  const projRuleMatch = cCss.match(/\[data-nb-sidebar="1"\] \[data-nb-sb-role="project-row"\]\s*\{([^}]+)\}/);
  assert.ok(projRuleMatch, "custom.css must define project-row rule");
  assert.ok(!projRuleMatch[1].includes("contain: layout"), "project-row must not set contain: layout (breaks fixed drag overlay offset)");
  assert.ok(!/transition:[^;]*!important/.test(projRuleMatch[1]), "project-row must not override inline DnD transition with !important");
  for (const sel of [
    '[data-nb-sidebar="1"] .border-dashed:not(:has(.border-dashed))',
    '[data-nb-sidebar="1"] [data-nb-sb-drop-slot="1"]',
    '[data-nb-sb-drag-ghost="1"]',
    '[data-nb-sidebar="1"] [data-nb-sb-dragging="1"]'
  ]) {
    assert.ok(cCss.includes(sel), `custom.css missing drag selector ${sel}`);
  }
  for (const attr of [
    "data-nb-sb-dragging-active",
    "data-nb-sb-drop-slot",
    "data-nb-sb-dragging",
    "data-nb-sb-drag-ghost"
  ]) {
    assert.ok(cJs.includes(`"${attr}"`), `custom.js stripAttrs missing ${attr}`);
  }
  assert.ok(cJs.includes("function syncSidebarDragVisuals("), "custom.js must define syncSidebarDragVisuals");
  assert.ok(cJs.includes("function isSidebarDragGhostCandidate("), "custom.js must define isSidebarDragGhostCandidate");
  assert.match(cJs, /function decorateHostPopovers\([\s\S]*isSidebarDragGhostCandidate\(pop\)/, "popover decorator must skip drag ghost overlay");

  // 2. Windows 零 Node 热更 & 防假已最新 & 自动刷新面板
  const psBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  assert.deepEqual([...psBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  const psTxt = psBuf.toString("utf8");
  assert.ok(!psTxt.includes('Write-Error "❌ 未检测到 Node.js'), "install-win.ps1 must not abort when standalone node.exe is absent");
  const idxSidecar = psTxt.indexOf("已完成 3 个纯 Node.js 扩展的 Windows 启动配置校验");
  const idxVer = psTxt.indexOf('"suite-version.json"');
  assert.ok(idxSidecar > 0 && idxVer > idxSidecar, "install-win.ps1 must copy sidecar.json before writing suite-version.json");

  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(!extSrc.includes("*> $null"), "Windows Stage 2 must log output instead of swallowing with *> $null");
  assert.ok(extSrc.includes("pluginOutOfSync") && extSrc.includes('path.join(pluginRoot, "plugin.json")'), "getLocalVersionInfo must cross-check plugin.json");

  const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
  assert.ok(mainSrc.includes('Oe.page("/",()=>new zt(') && mainSrc.includes("no-cache, no-store, must-revalidate"), 'main.mjs "/" route must disable cache');

  const appSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.match(appSrc, /performOneClickUpdate[\s\S]*window\.location\.reload\(\)/, "app.js must reload panel after update success");

  // 3. 引力目录与引力文库 48 套主题色联动
  const samplePresets = [
    "default", "claude-dark", "codex-dark", "gitpulse-dark", "github-dark", "tokyo-night",
    "catppuccin-mocha", "nord-dark", "gruvbox-dark", "vesper-dark", "synthwave-84",
    "gitpulse-light", "github-light", "catppuccin-latte", "tokyo-night-day", "nord-light",
    "gruvbox-light", "flexoki-light", "blossom-light", "iceberg-light"
  ];
  for (const [label, dir] of [
    ["gravity-explorer", "plugins/gravity-explorer/sidecars/panel"],
    ["gravity-vault", "plugins/gravity-vault/sidecars/dock"]
  ]) {
    const mJs = fs.readFileSync(path.resolve(`${dir}/main.mjs`), "utf8");
    const aJs = fs.readFileSync(path.resolve(`${dir}/app.js`), "utf8");
    const sCss = fs.readFileSync(path.resolve(`${dir}/styles.css`), "utf8");
    assert.ok(mJs.includes('"/api/suite-theme"'), `${label}/main.mjs must expose /api/suite-theme`);
    assert.ok(aJs.includes("async function syncSuiteTheme()") && aJs.includes('"/api/suite-theme"'), `${label}/app.js must sync suite theme`);
    const presetCount = (sCss.match(/html\[data-theme="(?:dark|light)"\]\[data-preset="[^"]+"\]/g) || []).length;
    assert.ok(presetCount >= 51, `${label}/styles.css must embed all 48 presets + 3 legacy aliases (got ${presetCount})`);
    for (const p of samplePresets) {
      assert.ok(sCss.includes(`data-preset="${p}"`), `${label}/styles.css missing preset ${p}`);
    }
  }
});

test("Detached pure-Node sync worker atomically upgrades all 3 plugins, heals Helper sidecar.json, preserves config, and blocks stale fake-latest", async () => {
  // 1. 静态断言：多链路下载容错与前后端落盘轮询
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  for (const needle of [
    "--ssl-no-revoke",
    'fetchMethod = "node-fetch"',
    '"tar.exe"',
    "buildDetachedSyncWorkerSource()",
    "suite-sync-status.json",
    "readMinSyncedPluginVersion"
  ]) {
    assert.ok(extSrc.includes(needle), `suite-extensions.mjs missing ${needle}`);
  }
  const appSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(appSrc.includes("syncedPluginVersion === targetVer"), "app.js must poll syncedPluginVersion before reloading");
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(cJs.includes("syncedPluginVersion === targetVer"), "custom.js must poll syncedPluginVersion after syncing");

  // 2. 端到端真实执行 Detached Pure-Node Sync Worker
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ag-worker-e2e-"));
  try {
    const tmpHome = path.join(sandbox, "home");
    const appDataDir = path.join(tmpHome, ".gemini", "antigravity");
    const pluginsDst = path.join(tmpHome, ".gemini", "config", "plugins");
    const dataDir = path.join(appDataDir, "plugin_data", "gravity-hub");
    const sidecarDataDir = path.join(appDataDir, "sidecar_data", "gravity-hub", "dashboard");
    const srcTmpDir = path.join(sandbox, "src-repo");
    const workerPath = path.join(sandbox, "worker.cjs");
    const jobPath = path.join(sandbox, "job.json");
    const versionFile = path.join(dataDir, "suite-version.json");
    const syncStatusFile = path.join(dataDir, "suite-sync-status.json");
    const bootLogFile = path.join(appDataDir, "sidecar_data", "gravity-suite-boot.log");

    // 预置旧版 2.2.34 + 脏 Antigravity Helper sidecar.json + 用户自定义 config.json
    const scMap = [
      ["gravity-hub", "sidecars/dashboard"],
      ["gravity-explorer", "sidecars/panel"],
      ["gravity-vault", "sidecars/dock"]
    ];
    for (const [p, relDir] of scMap) {
      const dst = path.join(pluginsDst, p, relDir);
      fs.mkdirSync(dst, { recursive: true });
      fs.writeFileSync(path.join(pluginsDst, p, "plugin.json"), JSON.stringify({ name: p, version: "2.2.34" }, null, 2));
      fs.writeFileSync(
        path.join(dst, "sidecar.json"),
        JSON.stringify({
          command: "/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper",
          args: ["main.mjs"]
        }, null, 2)
      );
      if (p === "gravity-hub") {
        fs.writeFileSync(path.join(dst, "index.html"), "<span>v2.2.34</span>");
        fs.writeFileSync(path.join(dst, "stale-old-file.js"), "old");
      }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ userCustomFlag: "keep-me", presets: { dark: "tokyo-night" } }, null, 2));
    fs.writeFileSync(versionFile, JSON.stringify({ version: "2.2.34" }, null, 2));

    // 构造模拟拉取的新版 2.2.39 仓库包
    const targetVersion = "2.2.39";
    const newVer = { version: targetVersion, publishedAt: "2026-12-24T09:55:00+08:00", highlights: ["ok"], releases: [] };
    for (const [p, relDir] of scMap) {
      const sDir = path.join(srcTmpDir, "plugins", p, relDir);
      fs.mkdirSync(sDir, { recursive: true });
      fs.writeFileSync(path.join(srcTmpDir, "plugins", p, "plugin.json"), JSON.stringify({ name: p, version: targetVersion }, null, 2));
      fs.writeFileSync(path.join(sDir, "sidecar.json"), JSON.stringify({ command: "node", args: ["main.mjs"] }, null, 2));
      fs.writeFileSync(path.join(sDir, "main.mjs"), "// updated " + targetVersion);
      if (p === "gravity-hub") {
        fs.writeFileSync(path.join(sDir, "index.html"), `<span>v${targetVersion}</span>`);
      }
    }
    fs.mkdirSync(path.join(srcTmpDir, "plugin_data", "gravity-hub"), { recursive: true });
    fs.writeFileSync(path.join(srcTmpDir, "plugin_data", "gravity-hub", "custom.css"), "/* v2.2.39 */");
    fs.writeFileSync(path.join(srcTmpDir, "plugin_data", "gravity-hub", "custom.js"), "// v2.2.39");
    fs.writeFileSync(path.join(srcTmpDir, "plugin_data", "gravity-hub", "config.json"), JSON.stringify({ userCustomFlag: "should-not-overwrite" }));
    fs.writeFileSync(path.join(dataDir, "i18n.override.json"), JSON.stringify({ keepBackup: "yes" }));
    fs.writeFileSync(path.join(dataDir, "suite-last-route.json"), JSON.stringify({ enabled: true, route: "/c/worker-keep", title: "Worker 会话", savedAt: 99 }));

    fs.writeFileSync(workerPath, buildDetachedSyncWorkerSource(), "utf8");
    fs.writeFileSync(jobPath, JSON.stringify({
      tmpDir: srcTmpDir,
      archivePath: path.join(sandbox, "missing.zip"),
      workerPath,
      pluginsDst,
      homeDir: tmpHome,
      appDataDir,
      hotTargetDirs: [dataDir, sidecarDataDir],
      versionFile,
      syncStatusFile,
      bootLogFile,
      targetVersion,
      newVer,
      delayMs: 0,
      allowScriptFallback: false
    }, null, 2));

    execFileSync(process.execPath, [workerPath, jobPath], { encoding: "utf8", timeout: 15000 });

    for (const [p, relDir] of scMap) {
      const pj = JSON.parse(fs.readFileSync(path.join(pluginsDst, p, "plugin.json"), "utf8"));
      assert.equal(pj.version, targetVersion, `${p}/plugin.json must upgrade to ${targetVersion}`);
      const sc = JSON.parse(fs.readFileSync(path.join(pluginsDst, p, relDir, "sidecar.json"), "utf8"));
      assert.ok(sc.command && !/Antigravity Helper|\.app\/Contents\//i.test(sc.command), `${p} sidecar.json must heal Helper path, got ${sc.command}`);
    }
    assert.ok(fs.readFileSync(path.join(pluginsDst, "gravity-hub", "sidecars/dashboard/index.html"), "utf8").includes(`v${targetVersion}`));
    assert.equal(fs.existsSync(path.join(pluginsDst, "gravity-hub", "sidecars/dashboard/stale-old-file.js")), false, "stale files must be removed");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8")).userCustomFlag, "keep-me", "user config.json must be preserved");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "i18n.override.json"), "utf8")).keepBackup, "yes", "worker must preserve user backup i18n.override.json");
    assert.equal(fs.existsSync(path.join(pluginsDst, "gravity-hub", "sidecars/dashboard/user/i18n.override.json")), false, "worker must not deploy user/i18n.override.json");
    const workerLr = JSON.parse(fs.readFileSync(path.join(dataDir, "suite-last-route.json"), "utf8"));
    assert.equal(workerLr.enabled, false, "worker must migrate suite-last-route.json enabled to false");
    assert.equal(workerLr.route, "/c/worker-keep", "worker must preserve route");
    assert.equal(JSON.parse(fs.readFileSync(versionFile, "utf8")).version, targetVersion);
    assert.equal(JSON.parse(fs.readFileSync(path.join(sidecarDataDir, "suite-version.json"), "utf8")).version, targetVersion);
    const status = JSON.parse(fs.readFileSync(syncStatusFile, "utf8"));
    assert.equal(status.state, "done");
    assert.equal(status.ok, true);
    assert.equal(status.version, targetVersion);
    assert.equal(status.verified, true);
    assert.equal(fs.existsSync(srcTmpDir), false, "worker must clean up tmpDir");

    // 3. 防假已最新自愈校验：suite-version.json 为 2.2.39 但 plugin.json 仍停在 2.2.34
    const staleSandbox = path.join(sandbox, "stale");
    const staleData = path.join(staleSandbox, "data");
    const stalePlugins = path.join(staleSandbox, "plugins");
    const staleHub = path.join(stalePlugins, "gravity-hub");
    fs.mkdirSync(staleData, { recursive: true });
    fs.mkdirSync(path.join(staleHub, "sidecars/dashboard/user"), { recursive: true });
    fs.writeFileSync(path.join(staleData, "suite-version.json"), JSON.stringify({ version: "2.2.39" }));
    fs.writeFileSync(path.join(staleHub, "plugin.json"), JSON.stringify({ version: "2.2.34" }));
    fs.writeFileSync(path.join(staleHub, "sidecars/dashboard/user/suite-version.json"), JSON.stringify({ version: "2.2.34" }));
    fs.writeFileSync(path.join(staleData, "suite-update-state.json"), JSON.stringify({
      lastCheckedAt: Date.now(),
      lastRemote: { version: "2.2.39", highlights: [] }
    }));

    const ext = initSuiteExtensions({
      dataDir: staleData,
      pluginRoot: staleHub,
      reloadAll: async () => {},
      appDataDir: staleSandbox
    });
    try {
      const check = await ext.checkSuiteUpdate({ force: false });
      assert.equal(check.pluginOutOfSync, true, "must detect out-of-sync plugin.json vs suite-version.json");
      assert.equal(check.currentVersion, "2.2.34", "must report actual synced plugin version");
      assert.equal(check.hasUpdate, true, "must allow one-click repair update");
    } finally {
      ext.closeBridge?.();
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("Sidebar drag visuals never tag virtualized z-index:0 rows and enforce single-instance cardinality", () => {
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  assert.ok(!cJs.includes('/z-index\\s*:/i.test(rawStyle) && /translate/i.test(rawStyle)'), "must remove overbroad z-index+translate matcher");
  assert.ok(cCss.includes('.border-dashed:not(:has(.border-dashed))'), "CSS must avoid nested double dashed borders");
  assert.ok(cCss.includes('box-shadow: none !important;'), "drop slot must not draw inner inset ring");
  assert.ok(cCss.includes('color-mix(in srgb, var(--primary, #8ab4f8) 10%, transparent) !important;'), "dark drop slot must use translucent background");
  assert.ok(cCss.includes('color-mix(in srgb, var(--primary, #1a73e8) 8%, transparent) !important;'), "light drop slot must use translucent background");
  assert.ok(!cCss.includes('color-mix(in srgb, var(--primary, #8ab4f8) 12%, var(--nb-sb-bg)) !important;'), "drop slot must NOT use opaque var(--nb-sb-bg) mix");
  assert.ok(!cCss.includes('color-mix(in srgb, var(--primary, #1a73e8) 9%, var(--nb-sb-bg)) !important;'), "light drop slot must NOT use opaque var(--nb-sb-bg) mix");
  assert.ok(
    /\[data-nb-sb-role="section-header"\]\s*\{[^}]*background:\s*var\(--nb-sb-bg\)\s*!important;[^}]*z-index:\s*30\s*!important;/s.test(cCss),
    "section-header must keep opaque background and z-index: 30"
  );
  assert.ok(cCss.includes('#nb-sb-drop-guide'), "CSS must style #nb-sb-drop-guide");
  assert.ok(cJs.includes('const SB_OBS_VER = SUITE_INJECT_GEN;'), "ensureSidebarObserver must guard hot-reload with per-injection generation stamp");
  assert.ok(cJs.includes('"nb-sb-drop-guide"'), "teardown removeIds must include nb-sb-drop-guide");

  const startIdx = cJs.indexOf("function isSidebarDragGhostCandidate(");
  const endIdx = cJs.indexOf("function decorateLeftSidebarDom(");
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const dragSrc = cJs.slice(startIdx, endIdx);

  const matchesOne = (el, sel) => {
    const s = sel.trim();
    if (!s) return false;
    if (s.includes(",")) return s.split(",").some((p) => matchesOne(el, p));
    let rest = s;
    const tagM = rest.match(/^([a-z][a-z0-9-]*)/i);
    if (tagM) {
      if (el.tagName.toLowerCase() !== tagM[1].toLowerCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    const attrRe = /\[([a-z0-9_-]+)(?:(\*?=)"([^"]*)")?\]/gi;
    let m;
    while ((m = attrRe.exec(rest))) {
      const [, name, op, val] = m;
      if (!el.hasAttribute(name)) return false;
      if (op === "=" && String(el.getAttribute(name) || "") !== val) return false;
      if (op === "*=" && !String(el.getAttribute(name) || "").includes(val)) return false;
    }
    return true;
  };

  class MockEl {
    constructor(tag, attrs = {}, children = [], rect = null) {
      this.tagName = tag.toUpperCase();
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this._rect = rect;
      for (const ch of children) this.appendChild(ch);
    }
    get id() { return this.attrs.get("id") || ""; }
    set id(v) { this.attrs.set("id", String(v)); }
    get className() { return this.attrs.get("class") || ""; }
    appendChild(ch) { ch.parentElement = this; this.children.push(ch); return ch; }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    contains(o) { let c = o; while (c) { if (c === this) return true; c = c.parentElement; } return false; }
    closest(sel) { let c = this; while (c) { if (matchesOne(c, sel)) return c; c = c.parentElement; } return null; }
    descendants() { const out = []; const walk = (n) => { for (const ch of n.children) { out.push(ch); walk(ch); } }; walk(this); return out; }
    querySelectorAll(sel) { return this.descendants().filter((e) => matchesOne(e, sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    getBoundingClientRect() {
      if (this._rect) return this._rect;
      return { left: 8, top: 0, width: 240, height: 36, bottom: 36 };
    }
  }

  const runSync = (sb, styleResolver = null, dragCtx = undefined, sharedBody = null) => {
    const body = sharedBody || new MockEl("body", {}, [sb], { left: 0, top: 0, width: 1200, height: 800, bottom: 800 });
    if (sharedBody && !sharedBody.children.includes(sb)) sharedBody.appendChild(sb);
    const doc = {
      body,
      getElementById: (id) => body.descendants().find((e) => e.id === id) || null,
      createElement: (tag) => new MockEl(tag),
      querySelectorAll: (sel) => body.querySelectorAll(sel)
    };
    const defaultStyle = () => ({ position: "static", transform: "none", cursor: "default", pointerEvents: "auto", zIndex: "auto", boxShadow: "none" });
    const fn = new Function("Element", "document", "getComputedStyle", `${dragSrc}\nreturn { syncSidebarDragVisuals };`);
    const api = fn(MockEl, doc, (el) => ({ ...defaultStyle(), ...(styleResolver ? styleResolver(el) : {}) }));
    api.syncSidebarDragVisuals(sb, dragCtx);
    return { doc, body };
  };

  // 场景 A：18 个普通行全带 translate3d + z-index: 0，1 个嵌套虚线槽，1 个真实拖拽行 z-index: 50
  const rows18 = Array.from({ length: 18 }, (_, i) =>
    new MockEl("div", { "data-nb-sb-role": "project-row", style: `transform: translate3d(0px, ${i * 36}px, 0px); z-index: 0;` })
  );
  const innerSlot = new MockEl("div", { class: "border-dashed rounded-md" });
  const outerSlot = new MockEl("div", { class: "border-dashed" }, [innerSlot]);
  const draggedRow = new MockEl("div", { "data-nb-sb-role": "project-row", style: "transform: translate3d(0px, 120px, 0px); z-index: 50;" });
  const sbA = new MockEl("aside", { "data-nb-sidebar": "1" }, [...rows18, outerSlot, draggedRow]);
  runSync(sbA);
  assert.equal(rows18.filter((r) => r.hasAttribute("data-nb-sb-dragging")).length, 0, "virtualized z-index:0 rows must NEVER be marked dragging");
  assert.equal(draggedRow.getAttribute("data-nb-sb-dragging"), "1", "only the elevated z-index:50 row should be marked dragging");
  assert.equal(outerSlot.hasAttribute("data-nb-sb-drop-slot"), false, "outer dashed wrapper must not be double-marked");
  assert.equal(innerSlot.getAttribute("data-nb-sb-drop-slot"), "1", "innermost dashed slot must be marked");
  assert.equal(sbA.getAttribute("data-nb-sb-dragging-active"), "1");

  // 场景 B：硬性基数保护（出现 2 个以上同最高 z-index 候选 -> 全部不标，防误伤）
  const extraDrag = new MockEl("div", { "data-nb-sb-role": "project-row", style: "transform: translate3d(0px, 200px, 0px); z-index: 50;" });
  const sbB = new MockEl("aside", { "data-nb-sidebar": "1" }, [outerSlot, draggedRow, extraDrag]);
  runSync(sbB);
  assert.equal(draggedRow.hasAttribute("data-nb-sb-dragging"), false, "cardinality guard must clear dragging when >1 candidates match");
  assert.equal(extraDrag.hasAttribute("data-nb-sb-dragging"), false);

  // 场景 C：拖拽结束清场
  const sbC = new MockEl("aside", { "data-nb-sidebar": "1", "data-nb-sb-dragging-active": "1" }, [
    new MockEl("div", { "data-nb-sb-role": "project-row", "data-nb-sb-dragging": "1", style: "transform: translate3d(0px, 0px, 0px); z-index: 0;" }),
    new MockEl("div", { "data-nb-sb-drop-slot": "1" })
  ]);
  runSync(sbC);
  assert.equal(sbC.querySelectorAll("[data-nb-sb-dragging]").length, 0);
  assert.equal(sbC.querySelectorAll("[data-nb-sb-drop-slot]").length, 0);
  assert.equal(sbC.hasAttribute("data-nb-sb-dragging-active"), false);

  // 场景 D：18 个 z-index: 0 行 + 1 个 Framer Motion 风格 z-index: 1 拖卡 -> 仅标中该 1 行
  const rows18D = Array.from({ length: 18 }, (_, i) =>
    new MockEl("div", { "data-nb-sb-role": "project-row", style: `transform: translate3d(0px, ${i * 36}px, 0px); z-index: 0;` })
  );
  const slotD = new MockEl("div", { class: "border-dashed" });
  const dragZ1 = new MockEl("div", { "data-nb-sb-role": "project-row", style: "transform: translate3d(0px, 90px, 0px); z-index: 1;" });
  const sbD = new MockEl("aside", { "data-nb-sidebar": "1" }, [...rows18D, slotD, dragZ1]);
  runSync(sbD);
  assert.equal(rows18D.filter((r) => r.hasAttribute("data-nb-sb-dragging")).length, 0, "z-index:0 siblings must not match");
  assert.equal(dragZ1.getAttribute("data-nb-sb-dragging"), "1", "single z-index:1 dragged row must be detected");

  // 场景 E：18 个无阴影行 + 1 个仅带原生 boxShadow 的拖卡（有 .border-dashed 在场）-> 仅标中该 1 行
  const rows18E = Array.from({ length: 18 }, (_, i) =>
    new MockEl("div", { "data-nb-sb-role": "project-row", style: `transform: translate3d(0px, ${i * 36}px, 0px);` })
  );
  const slotE = new MockEl("div", { class: "border-dashed" });
  const dragShadow = new MockEl("div", { "data-nb-sb-role": "project-row", class: "shadow-md" });
  const sbE = new MockEl("aside", { "data-nb-sidebar": "1" }, [...rows18E, slotE, dragShadow]);
  runSync(sbE, (el) => (el === dragShadow ? { boxShadow: "0 8px 20px rgba(0,0,0,0.4)" } : { boxShadow: "none" }));
  assert.equal(rows18E.filter((r) => r.hasAttribute("data-nb-sb-dragging")).length, 0, "non-shadowed siblings must not match");
  assert.equal(dragShadow.getAttribute("data-nb-sb-dragging"), "1", "single shadowed drag card must be detected");

  // 场景 F：原生 .border-dashed 飞到「项目管理」标题上方（且重叠 PlayVerse），真实 68px 空隙在 PlayVerse 与 app 之间
  const hdrF = new MockEl("div", { "data-nb-sb-role": "section-header" }, [], { left: 8, top: 60, width: 240, height: 28, bottom: 88 });
  const rowPlayVerse = new MockEl("div", { "data-nb-sb-role": "project-row" }, [], { left: 8, top: 92, width: 240, height: 34, bottom: 126 });
  const rowApp = new MockEl("div", { "data-nb-sb-role": "project-row" }, [], { left: 8, top: 194, width: 240, height: 34, bottom: 228 });
  const rowBi = new MockEl("div", { "data-nb-sb-role": "project-row" }, [], { left: 8, top: 232, width: 240, height: 34, bottom: 266 });
  const footF = new MockEl("div", { "data-nb-sb-role": "account-footer" }, [], { left: 8, top: 720, width: 240, height: 56, bottom: 776 });
  const badSlotF = new MockEl("div", { class: "border-dashed" }, [], { left: 8, top: 52, width: 240, height: 34, bottom: 86 });
  const sbF = new MockEl(
    "aside",
    { "data-nb-sidebar": "1" },
    [hdrF, badSlotF, rowPlayVerse, rowApp, rowBi, footF],
    { left: 0, top: 0, width: 256, height: 800, bottom: 800 }
  );
  const { doc: docF, body: bodyF } = runSync(sbF);
  assert.equal(badSlotF.getAttribute("data-nb-sb-drop-slot-misaligned"), "1", "slot overlapping header must be marked misaligned");
  const guideF = docF.getElementById("nb-sb-drop-guide");
  assert.ok(guideF, "#nb-sb-drop-guide must be created in document.body");
  assert.equal(guideF.style.display, "block");
  assert.equal(guideF.style.opacity, "1");
  const gTop = parseFloat(guideF.getAttribute("data-nb-guide-top"));
  const gHeight = parseFloat(guideF.style.height);
  assert.ok(guideF.style.transform.includes(`translate3d(`), "guide must use GPU translate3d positioning");
  assert.ok(gTop >= rowPlayVerse._rect.bottom && gTop + gHeight <= rowApp._rect.top, `guide (${gTop}..${gTop + gHeight}) must sit inside PlayVerse..app gap (${rowPlayVerse._rect.bottom}..${rowApp._rect.top})`);

  // 拖拽结束清场：移除错位标记并隐藏 #nb-sb-drop-guide
  sbF.children = sbF.children.filter((c) => c !== badSlotF);
  runSync(sbF, null, undefined, bodyF);
  assert.equal(sbF.querySelectorAll("[data-nb-sb-drop-slot-misaligned]").length, 0);
  assert.equal(guideF.style.display, "none");
  assert.equal(guideF.style.opacity, "0");

  // 场景 G（录屏 16.03.11 核心复现）：原生 .border-dashed 卡死在上方第 3 行空隙，但鼠标已把拖卡拖到第 8~9 行之间
  // 必须无条件隐藏错位原生虚线框，在鼠标实时位置 1:1 撕开虚位并对上下兄弟行执行对称让位（up / down），且过渡中读 computed translate 零漂移
  const hdrG = new MockEl("div", { "data-nb-sb-role": "section-header" }, [], { left: 8, top: 60, width: 240, height: 28, bottom: 88 });
  const footG = new MockEl("div", { "data-nb-sb-role": "account-footer" }, [], { left: 8, top: 720, width: 240, height: 56, bottom: 776 });
  const rowsG = Array.from({ length: 12 }, (_, i) => {
    const top = 110 + i * 32 + (i >= 3 ? 32 : 0); // 原生在第 2~3 行之间留了 32px 静止假空隙
    return new MockEl("div", { "data-nb-sb-role": "project-row", style: "z-index: 0;" }, [], { left: 8, top, width: 240, height: 32, bottom: top + 32 });
  });
  const staleNativeSlotG = new MockEl("div", { class: "border-dashed" }, [], { left: 8, top: 206, width: 240, height: 32, bottom: 238 });
  const draggedG = new MockEl("div", { "data-nb-sb-role": "project-row", style: "z-index: 50;" }, [], { left: 8, top: 386, width: 240, height: 32, bottom: 418 });
  const sbG = new MockEl("aside", { "data-nb-sidebar": "1" }, [hdrG, ...rowsG, staleNativeSlotG, draggedG, footG], { left: 0, top: 0, width: 256, height: 800, bottom: 800 });

  // 鼠标位于第 7 行（rowsG[7]: 366..398）和第 8 行（rowsG[8]: 398..430）边界（pointerY = 399）
  const { doc: docG, body: bodyG } = runSync(sbG, null, { pointerActive: true, pointerY: 399, startRow: draggedG });
  assert.equal(staleNativeSlotG.getAttribute("data-nb-sb-drop-slot-misaligned"), "1", "stale native slot far above cursor must be hidden");
  const guideG = docG.getElementById("nb-sb-drop-guide");
  assert.ok(guideG && guideG.style.display === "block");
  const gTopG = parseFloat(guideG.getAttribute("data-nb-guide-top"));
  assert.ok(Math.abs(gTopG + 15 - 398) <= 4, `pointer-locked guide center (${gTopG + 15}) must track boundary at 398, NOT stale gap at 206`);
  for (let i = 0; i <= 7; i++) {
    assert.equal(rowsG[i].getAttribute("data-nb-sb-shift"), "up", `row ${i} above cursor must shift up`);
  }
  for (let i = 8; i < rowsG.length; i++) {
    assert.equal(rowsG[i].getAttribute("data-nb-sb-shift"), "down", `row ${i} below cursor must shift down`);
  }

  // 模拟 CSS translate 过渡进行到一半（上行 -7px、下行 +7px）时再次触发 pointermove：减去实时 computed translate 后虚位坐标必须纹丝不动
  for (let i = 0; i <= 7; i++) { rowsG[i]._rect = { ...rowsG[i]._rect, top: rowsG[i]._rect.top - 7, bottom: rowsG[i]._rect.bottom - 7 }; }
  for (let i = 8; i < rowsG.length; i++) { rowsG[i]._rect = { ...rowsG[i]._rect, top: rowsG[i]._rect.top + 7, bottom: rowsG[i]._rect.bottom + 7 }; }
  runSync(
    sbG,
    (el) => {
      const idx = rowsG.indexOf(el);
      if (idx >= 0 && idx <= 7) return { translate: "0px -7px" };
      if (idx >= 8) return { translate: "0px 7px" };
      return {};
    },
    { pointerActive: true, pointerY: 399, startRow: draggedG },
    bodyG
  );
  const gTopGMid = parseFloat(guideG.getAttribute("data-nb-guide-top"));
  assert.equal(gTopGMid, gTopG, "mid-transition computed translate subtraction must keep drop guide 100% drift-free");

  // 鼠标松手清场：移除所有兄弟行 data-nb-sb-shift 并隐藏引导虚位
  sbG.children = [hdrG, ...rowsG, footG];
  runSync(sbG, null, undefined, bodyG);
  assert.equal(sbG.querySelectorAll("[data-nb-sb-shift]").length, 0, "all sibling shifts must clear immediately on drag end");
  assert.equal(guideG.style.display, "none");
  assert.ok(cCss.includes('[data-nb-sb-shift="up"]'), "CSS must define sibling parting shift states");
  assert.ok(cJs.includes('"data-nb-sb-shift"'), "teardown must clean up data-nb-sb-shift");
});

test("Hot-update stall-safe timeouts, streaming fetch, real-time progress API, worker file progress, and dual-UI progress bar stay wired", async () => {
  // 1. 纯函数单测：git clone --progress 解析
  const pCount = parseGitCloneProgressLine("remote: Counting objects:  42% (21/50)");
  assert.equal(pCount.phase, "counting");
  assert.equal(pCount.phasePct, 42);
  assert.ok(pCount.overallPct >= 3 && pCount.overallPct <= 5);

  const pComp = parseGitCloneProgressLine("remote: Compressing objects: 100% (30/30), done.");
  assert.equal(pComp.phase, "compressing");
  assert.equal(pComp.phasePct, 100);
  assert.equal(pComp.overallPct, 6);

  const pRecv = parseGitCloneProgressLine("Receiving objects:  50% (120/240), 12.50 MiB | 1.50 MiB/s");
  assert.equal(pRecv.phase, "receiving");
  assert.equal(pRecv.phasePct, 50);
  assert.equal(pRecv.current, 120);
  assert.equal(pRecv.total, 240);
  assert.equal(pRecv.receivedBytes, Math.round(12.5 * 1024 * 1024));
  assert.equal(pRecv.speedBps, Math.round(1.5 * 1024 * 1024));
  assert.equal(pRecv.overallPct, 40);

  const pRecvKiB = parseGitCloneProgressLine("Receiving objects:  10% (2/20), 512.00 KiB | 256.00 KiB/s");
  assert.equal(pRecvKiB.receivedBytes, 512 * 1024);
  assert.equal(pRecvKiB.speedBps, 256 * 1024);

  const pRes = parseGitCloneProgressLine("Resolving deltas: 75% (15/20)");
  assert.equal(pRes.phase, "resolving");
  assert.equal(pRes.overallPct, 77);

  const pOut = parseGitCloneProgressLine("Updating files:  50% (100/200)");
  assert.equal(pOut.phase, "checkout");
  assert.equal(pOut.current, 100);
  assert.equal(pOut.total, 200);
  assert.equal(pOut.overallPct, 82);

  assert.equal(parseGitCloneProgressLine("Cloning into 'foo'..."), null);

  // 2. 纯函数单测：归档下载进度与 ETA
  const exactProg = computeArchiveDownloadProgress({
    downloadedBytes: 500,
    contentLengthBytes: 1000,
    estimatedTotalBytes: 2000,
    speedBps: 100
  });
  assert.equal(exactProg.isEstimated, false);
  assert.equal(exactProg.indeterminate, false);
  assert.equal(exactProg.totalBytes, 1000);
  assert.equal(exactProg.percent, 42);
  assert.equal(exactProg.etaSeconds, 5);

  const estCapProg = computeArchiveDownloadProgress({
    downloadedBytes: 5000,
    contentLengthBytes: 0,
    estimatedTotalBytes: 1000,
    speedBps: 100
  });
  assert.equal(estCapProg.isEstimated, true);
  assert.equal(estCapProg.indeterminate, false);
  assert.equal(estCapProg.percent, 6 + Math.round(0.96 * 72));
  assert.equal(estCapProg.etaSeconds, null);

  const indetProg = computeArchiveDownloadProgress({
    downloadedBytes: 100,
    contentLengthBytes: 0,
    estimatedTotalBytes: 0,
    speedBps: 0
  });
  assert.equal(indetProg.indeterminate, true);
  assert.equal(indetProg.percent, 6);

  // 3. 静态断言：防停滞超时、流式 node-fetch 与双端进度 API
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  for (const needle of [
    '"--connect-timeout"',
    '"--speed-limit"',
    '"--speed-time"',
    '"--max-time", "900"',
    "GIT_TERMINAL_PROMPT",
    "resp.body.getReader()",
    "timeout: 180000",
    "timeout: 240000",
    "/api/suite-update/progress",
    "body?.async === true",
    "bridgeServer.requestTimeout = 0"
  ]) {
    assert.ok(extSrc.includes(needle), `suite-extensions.mjs missing ${needle}`);
  }
  assert.ok(!extSrc.includes("resp.arrayBuffer()"), "archive download must stream instead of buffering via resp.arrayBuffer()");

  // 4. 真实 HTTP 接口校验：/api/suite-update/progress 与 /api/suite-update 含 updateProgress
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ag-upd-prog-"));
  const dataDir = path.join(sandbox, "data");
  const pluginRoot = path.join(sandbox, "plugins", "gravity-hub");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(pluginRoot, "sidecars/dashboard/user"), { recursive: true });
  fs.writeFileSync(path.join(pluginRoot, "plugin.json"), JSON.stringify({ name: "gravity-hub", version: "2.2.44" }));
  fs.writeFileSync(path.join(dataDir, "suite-version.json"), JSON.stringify({ version: "2.2.44" }));
  const ext = initSuiteExtensions({ dataDir, pluginRoot, appDataDir: sandbox });
  try {
    await ext.waitReady();
    const info = ext.getBridgeInfo();
    assert.ok(info && info.origin && info.token, "bridgeServer must expose origin and token");
    const progResp = await fetch(`${info.origin}/api/suite-update/progress`, {
      headers: { "X-Suite-Token": info.token }
    });
    assert.equal(progResp.status, 200);
    const progJson = await progResp.json();
    assert.equal(progJson.ok, true);
    assert.equal(progJson.active, false);
    assert.equal(progJson.stage, "idle");
    assert.equal(progJson.percent, 0);

    const updResp = await fetch(`${info.origin}/api/suite-update`, {
      headers: { "X-Suite-Token": info.token }
    });
    assert.equal(updResp.status, 200);
    const updJson = await updResp.json();
    assert.ok(updJson.updateProgress && updJson.updateProgress.stage === "idle", "/api/suite-update must return updateProgress");

    // 5. Detached Worker 落盘文件进度验证
    const tmpHome = path.join(sandbox, "home");
    const pluginsDst = path.join(tmpHome, ".gemini", "config", "plugins");
    const workerData = path.join(sandbox, "wdata");
    const srcTmpDir = path.join(sandbox, "src-repo");
    const workerPath = path.join(sandbox, "worker.cjs");
    const jobPath = path.join(sandbox, "job.json");
    const syncStatusFile = path.join(workerData, "suite-sync-status.json");
    const versionFile = path.join(workerData, "suite-version.json");
    const scMap = [
      ["gravity-explorer", "sidecars/panel"],
      ["gravity-vault", "sidecars/dock"],
      ["gravity-hub", "sidecars/dashboard"]
    ];
    for (const [p, relDir] of scMap) {
      const sDir = path.join(srcTmpDir, "plugins", p, relDir);
      fs.mkdirSync(sDir, { recursive: true });
      fs.writeFileSync(path.join(srcTmpDir, "plugins", p, "plugin.json"), JSON.stringify({ name: p, version: "2.2.45" }));
      fs.writeFileSync(path.join(sDir, "sidecar.json"), JSON.stringify({ command: "node", args: ["main.mjs"] }));
      fs.writeFileSync(path.join(sDir, "main.mjs"), "// 2.2.45");
      if (p === "gravity-hub") fs.writeFileSync(path.join(sDir, "index.html"), "<span>v2.2.45</span>");
    }
    fs.mkdirSync(path.join(srcTmpDir, "plugin_data", "gravity-hub"), { recursive: true });
    fs.writeFileSync(path.join(srcTmpDir, "plugin_data", "gravity-hub", "custom.css"), "/* 2.2.45 */");
    fs.writeFileSync(path.join(srcTmpDir, "plugin_data", "gravity-hub", "custom.js"), "// 2.2.45");
    fs.writeFileSync(workerPath, buildDetachedSyncWorkerSource(), "utf8");
    fs.writeFileSync(jobPath, JSON.stringify({
      tmpDir: srcTmpDir,
      archivePath: path.join(sandbox, "none.zip"),
      workerPath,
      pluginsDst,
      homeDir: tmpHome,
      appDataDir: sandbox,
      hotTargetDirs: [workerData],
      versionFile,
      syncStatusFile,
      bootLogFile: path.join(sandbox, "boot.log"),
      targetVersion: "2.2.45",
      newVer: { version: "2.2.45" },
      delayMs: 0,
      allowScriptFallback: false
    }));
    execFileSync(process.execPath, [workerPath, jobPath], { encoding: "utf8", timeout: 15000 });
    const wStatus = JSON.parse(fs.readFileSync(syncStatusFile, "utf8"));
    assert.equal(wStatus.stage, "done");
    assert.equal(wStatus.percent, 100);
    assert.equal(wStatus.totalFiles, 7, "worker totalFiles must exclude sidecar.json (2+2+3=7)");
    assert.equal(wStatus.copiedFiles, wStatus.totalFiles, "worker must report copiedFiles === totalFiles");
  } finally {
    ext.closeBridge?.();
    fs.rmSync(sandbox, { recursive: true, force: true });
  }

  // 6. 双端 UI 进度条控件、浅色样式与镜像字节一致性断言
  const cJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const cCssBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"));
  const uJsBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  const uCssBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"));
  assert.equal(Buffer.compare(cJsBuf, uJsBuf), 0, "user/custom.js mirror must stay byte-identical");
  assert.equal(Buffer.compare(cCssBuf, uCssBuf), 0, "user/custom.css mirror must stay byte-identical");

  const cJs = cJsBuf.toString("utf8");
  const cCss = cCssBuf.toString("utf8");
  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const css = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(cJs.includes("ag-ut-progress") && cJs.includes("/api/suite-update/progress") && cJs.includes("async: true"));
  assert.ok(cCss.includes(".ag-ut-prog-track") && cCss.includes(".ag-ut-prog-fill") && cCss.includes("tabular-nums"));
  assert.ok(html.includes('id="nb-upd-progress"') && html.includes('id="nb-sys-upd-progress"'));
  assert.ok(css.includes(".nb-upd-progress") && css.includes('html[data-theme="light"] .nb-upd-progress'));
  assert.ok(appJs.includes("renderPanelUpdateProgress") && appJs.includes("/api/suite-update/progress") && appJs.includes("async: true"));
});

test("Sidebar conversation row hover actions fade title cleanly without overlapping archive/more buttons", () => {
  const cJsBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"));
  const cCssBuf = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"));
  const uJsBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"));
  const uCssBuf = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"));
  assert.equal(Buffer.compare(cJsBuf, uJsBuf), 0, "user/custom.js mirror must stay byte-identical");
  assert.equal(Buffer.compare(cCssBuf, uCssBuf), 0, "user/custom.css mirror must stay byte-identical");

  const cJs = cJsBuf.toString("utf8");
  const cCss = cCssBuf.toString("utf8");
  for (const sym of ["findConvRowTitleEl", "markConvRowTitle", "syncConvRowHoverMask", "--nb-conv-fade-cut", "--nb-conv-fade-span"]) {
    assert.ok(cJs.includes(sym), `custom.js missing ${sym}`);
  }
  assert.ok(cCss.includes('[data-nb-sb-role="conv-title"]') && cCss.includes("mask-image:") && cCss.includes("-webkit-mask-image:"));
  assert.match(cCss, /data-nb-host-bg="wallpaper"[\s\S]*conv-time[\s\S]*opacity:\s*0\s*!important;/);

  // 从 custom.js 提取标题定位与羽化测算函数进行 4 场景沙箱验证
  const fnStart = cJs.indexOf("const SB_CONV_TIME_ONLY_RE =");
  const fnEnd = cJs.indexOf("const SB_SETTINGS_LABEL_RE =");
  assert.ok(fnStart > 0 && fnEnd > fnStart, "must locate conv title helpers in custom.js");
  const helperCode = cJs.slice(fnStart, fnEnd);
  const sandbox = {
    setSbRoleAttr: (el, role) => el.setAttribute("data-nb-sb-role", role),
    getComputedStyle: (el) => el._style || { display: "flex", visibility: "visible" }
  };
  vm.createContext(sandbox);
  vm.runInContext(helperCode, sandbox);

  class MockNode {
    constructor(tagName, attrs = {}, children = [], rect = { left: 0, top: 0, width: 0, height: 0, right: 0 }, text = "") {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this._attrs = { ...attrs };
      this.children = children;
      this._rect = rect;
      this._text = text;
      const map = new Map();
      this.style = {
        setProperty: (k, v) => map.set(k, v),
        getPropertyValue: (k) => map.get(k) || "",
        removeProperty: (k) => map.delete(k)
      };
    }
    getAttribute(k) { return this._attrs[k] ?? null; }
    setAttribute(k, v) { this._attrs[k] = String(v); }
    get textContent() {
      return this._text || this.children.map((c) => c.textContent).join(" ");
    }
    getBoundingClientRect() { return this._rect; }
    contains(target) {
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.children) {
          if (sel === "button" && c.tagName === "BUTTON") out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      const visit = (n) => {
        for (const c of n.children) {
          if (sel === "button" && c.tagName === "BUTTON") return c;
          if (sel === 'a[href^="/c/"]' && c.tagName === "A" && String(c.getAttribute("href") || "").startsWith("/c/")) return c;
          if (sel === '[data-nb-sb-role="conv-title"]' && c.getAttribute("data-nb-sb-role") === "conv-title") return c;
          const hit = visit(c);
          if (hit) return hit;
        }
        return null;
      };
      return visit(this);
    }
  }

  // 场景 A：全宽 <a> + 兄弟 conv-actions (titleRect.right=232, minBtnLeft=172) -> cut=68px
  const aA = new MockNode("a", { href: "/c/1" }, [], { left: 32, top: 0, width: 200, height: 32, right: 232 }, "OpenMail Redesign And Fix");
  const btnArchA = new MockNode("button", {}, [], { left: 172, top: 4, width: 24, height: 24, right: 196 });
  const btnMoreA = new MockNode("button", {}, [], { left: 200, top: 4, width: 24, height: 24, right: 224 });
  const actsA = new MockNode("div", { "data-nb-sb-role": "conv-actions" }, [btnArchA, btnMoreA]);
  const rowA = new MockNode("div", { "data-nb-sb-role": "conv-row" }, [aA, actsA]);
  assert.equal(sandbox.findConvRowTitleEl(rowA), aA);
  assert.equal(sandbox.syncConvRowHoverMask(rowA), true);
  assert.equal(rowA.style.getPropertyValue("--nb-conv-fade-cut"), "68px");

  // 场景 B：含 conv-time 占位缩窄的 <a> (titleRect.right=204, minBtnLeft=172) -> cut=40px
  const aB = new MockNode("a", { href: "/c/2" }, [], { left: 32, top: 0, width: 172, height: 32, right: 204 }, "OpenMail Redesign And Fix");
  const timeB = new MockNode("span", { "data-nb-sb-role": "conv-time" }, [], { left: 206, top: 8, width: 24, height: 16, right: 230 }, "now");
  const btnArchB = new MockNode("button", {}, [], { left: 172, top: 4, width: 24, height: 24, right: 196 });
  const rowB = new MockNode("div", { "data-nb-sb-role": "conv-row" }, [aB, timeB, btnArchB]);
  assert.equal(sandbox.syncConvRowHoverMask(rowB), true);
  assert.equal(rowB.style.getPropertyValue("--nb-conv-fade-cut"), "40px");

  // 场景 C：<a> 包裹内部 <span> 与 conv-actions -> 绝不标中含 <button> 的 <a>，准确标中内层 <span>
  const spanC = new MockNode("span", {}, [], { left: 32, top: 0, width: 180, height: 32, right: 212 }, "Nested Title Text");
  const btnArchC = new MockNode("button", {}, [], { left: 172, top: 4, width: 24, height: 24, right: 196 });
  const actsC = new MockNode("div", { "data-nb-sb-role": "conv-actions" }, [btnArchC]);
  const aC = new MockNode("a", { href: "/c/3" }, [spanC, actsC], { left: 32, top: 0, width: 200, height: 32, right: 232 });
  const rowC = new MockNode("div", { "data-nb-sb-role": "conv-row" }, [aC]);
  assert.equal(sandbox.findConvRowTitleEl(rowC), spanC);
  assert.equal(sandbox.markConvRowTitle(rowC), spanC);
  assert.equal(aC.getAttribute("data-nb-sb-role"), null);
  assert.equal(spanC.getAttribute("data-nb-sb-role"), "conv-title");
  assert.equal(sandbox.syncConvRowHoverMask(rowC), true);
  assert.equal(rowC.style.getPropertyValue("--nb-conv-fade-cut"), "48px");

  // 场景 D：短标题不重叠 (titleRect.right=120, minBtnLeft=172) -> cut=0px, span=0px
  const aD = new MockNode("a", { href: "/c/4" }, [], { left: 32, top: 0, width: 88, height: 32, right: 120 }, "Short");
  const btnArchD = new MockNode("button", {}, [], { left: 172, top: 4, width: 24, height: 24, right: 196 });
  const rowD = new MockNode("div", { "data-nb-sb-role": "conv-row" }, [aD, btnArchD]);
  assert.equal(sandbox.syncConvRowHoverMask(rowD), true);
  assert.equal(rowD.style.getPropertyValue("--nb-conv-fade-cut"), "0px");
  assert.equal(rowD.style.getPropertyValue("--nb-conv-fade-span"), "0px");
});

test("Anti-Slop UI polish, waiting states, Create Project modal fix, and Cloud DB UI contracts stay intact", () => {
  const customCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const customCssMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8");
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const customJsMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
  assert.equal(customCss, customCssMirror, "custom.css and user/custom.css must be byte-identical");
  assert.equal(customJs, customJsMirror, "custom.js and user/custom.js must be byte-identical");

  // 宿主弹窗修复（创建项目「位置」不换行 + × 按钮默认不挂蓝圈）、本机后缀隐藏与极简 IDE 模式
  assert.ok(customJs.includes("decorateHostDialogs") && customJs.includes("data-nb-dlg-label") && customJs.includes("data-nb-dlg-close"));
  assert.ok(customJs.includes("data-nb-sb-local-suffix") && customJs.includes("--nb-sb-hide-local") && customJs.includes("--nb-fx-minimal-ide"));
  assert.ok(customCss.includes('data-nb-dialog="create-project"') && customCss.includes("white-space: nowrap") && customCss.includes(":focus:not(:focus-visible)"));
  assert.ok(customCss.includes('html[data-nb-sb-hide-local="on"]') && customCss.includes('html[data-nb-fx-minimal="on"]'));

  // 引力中枢：IDE 下划线标签、更多下拉菜单、折叠策略条、点阵图、等待态与云同步 UI
  const hubHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const hubCss = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  const hubJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.ok(hubHtml.includes("nb-as-strategy-strip"), "index.html missing nb-as-strategy-strip");
  assert.ok(hubHtml.includes("nb-cloud-db-card"), "index.html missing nb-cloud-db-card");
  for (const id of [
    "nb-btn-vault-more",
    "nb-vault-more-menu",
    "nb-btn-sweep-all-quota",
    "nb-btn-refresh-vault-quota",
    "nb-btn-save-current-acct",
    "nb-btn-reset-offline-quota",
    "nb-as-strategy-brief",
    "nb-btn-as-toggle-edit",
    "nb-as-strategy-panel",
    "nb-fx-minimal-ide-enabled",
    "nb-sb-hide-local-enabled",
    "nb-cloud-scope-seg",
    "nb-cloud-machine-select",
    "nb-btn-cloud-quick-sync",
    "nb-cloud-machines-strip",
    "nb-cdb-url",
    "nb-btn-cdb-save",
    "nb-btn-cdb-test",
    "nb-btn-cdb-sync",
    "nb-btn-cdb-copy-ddl"
  ]) {
    assert.ok(hubHtml.includes(id), `index.html missing ${id}`);
    assert.ok(hubJs.includes(id), `app.js missing ${id}`);
  }
  assert.ok(hubJs.includes("withButtonSpinner") && hubJs.includes("scheduleDelayedSkeleton"), "app.js must wire Spinner + delayed Skeleton waiting states");
  assert.ok(hubJs.includes("<circle cx="), "renderActivityChart must render dot-matrix SVG circles");
  assert.ok(hubCss.includes("font-variant-numeric: tabular-nums") && hubCss.includes("prefers-reduced-motion: reduce") && hubCss.includes(".nb-skel-quota-card"));

  // 引力文库 & 引力目录：单色 SVG、等宽数字、骨架屏/转圈、乐观更新回滚
  const vaultHtml = fs.readFileSync(path.resolve("plugins/gravity-vault/sidecars/dock/index.html"), "utf8");
  const vaultCss = fs.readFileSync(path.resolve("plugins/gravity-vault/sidecars/dock/styles.css"), "utf8");
  const vaultJs = fs.readFileSync(path.resolve("plugins/gravity-vault/sidecars/dock/app.js"), "utf8");
  assert.ok(!vaultHtml.includes("📦") && vaultHtml.includes('class="gvv-ico"'), "gravity-vault index.html must use monochrome inline SVGs");
  assert.ok(vaultCss.includes("font-variant-numeric: tabular-nums") && vaultCss.includes(".gvv-skel-row"));
  assert.ok(vaultJs.includes("optimisticTogglePin") && vaultJs.includes("optimisticArchiveItem") && vaultJs.includes("scheduleDelayedSkeleton"));

  const expHtml = fs.readFileSync(path.resolve("plugins/gravity-explorer/sidecars/panel/index.html"), "utf8");
  const expCss = fs.readFileSync(path.resolve("plugins/gravity-explorer/sidecars/panel/styles.css"), "utf8");
  const expJs = fs.readFileSync(path.resolve("plugins/gravity-explorer/sidecars/panel/app.js"), "utf8");
  assert.ok(!expHtml.includes("📁") && !expHtml.includes("👁") && expHtml.includes('class="gv-ico"'), "gravity-explorer index.html must use monochrome inline SVGs");
  assert.ok(expCss.includes("font-variant-numeric: tabular-nums") && expCss.includes(".gv-skel-row"));
  assert.ok(expJs.includes("scheduleTreeSkeleton") && expJs.includes("withIconSpinner"));
});

test("Sidebar zero-jitter observer generation guard, Space-Before-Lines geometry invariants, and multi-concurrent running task highlight", () => {
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const customCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");

  // 1) 热重载防旧闭包抖动：禁止硬编码静态 SB_OBS_VER，必须使用每次注入唯一生成的 SUITE_INJECT_GEN
  assert.ok(customJs.includes("const SUITE_INJECT_GEN ="), "custom.js must generate per-injection SUITE_INJECT_GEN");
  assert.ok(customJs.includes("const SB_OBS_VER = SUITE_INJECT_GEN;"), "ensureSidebarObserver must key on SUITE_INJECT_GEN to replace stale closures on hot reload");
  assert.ok(customJs.includes("window.__ag_chat_obs_ver === SUITE_INJECT_GEN"), "ensureChatStreamObserver must key on SUITE_INJECT_GEN");
  assert.ok(customJs.includes("window.__ag_chat_host_obs_ver === SUITE_INJECT_GEN"), "syncChatHostObserver must key on SUITE_INJECT_GEN");
  assert.ok(customJs.includes('"data-nb-sb-running"') && customJs.includes('"data-nb-sb-has-running"'), "stripAttrs must clean running highlight attributes");

  // 2) 零几何跳动 & 留白优先于画线 CSS 契约
  const wgRule = customCss.match(/\[data-nb-sidebar="1"\] \[data-nb-sb-role="workspace-group"\][^{]+\{([^}]+)\}/);
  assert.ok(wgRule && !wgRule[1].includes("margin-bottom"), "workspace-group must not inject margin-bottom that shifts virtualized rows");
  assert.ok(!customCss.includes('project-row"]:not([data-nb-sb-first-project="1"])::before'), "project-row must not paint horizontal zebra divider lines (Space Before Lines)");
  const convBeforeRule = customCss.match(/\[data-nb-sidebar="1"\] \[data-nb-sb-role="conv-row"\]::before,[^{]+\{([^}]+)\}/);
  assert.ok(convBeforeRule && !convBeforeRule[1].includes("transition:"), "conv-row::before must not animate layout properties width/top/bottom");
  const toggleMatches = Array.from(customCss.matchAll(/\[data-nb-sidebar="1"\] \[data-nb-sb-role="toggle-more"\]\s*\{([^}]+)\}/g));
  assert.ok(toggleMatches.some((m) => m[1].includes("border: 0 !important")), "toggle-more must stay borderless to prevent height jump");
  assert.ok(customCss.includes('[data-nb-sb-role="conv-row"][data-nb-sb-running="1"]'), "custom.css must highlight running conversation rows");
  assert.ok(customCss.includes('[data-nb-sb-role="conv-row"][data-nb-sb-running="1"][data-nb-sb-active="1"]'), "custom.css must compose running + active state cleanly");

  // 3) 沙箱实测多会话并发运行态检测（5 个并发活动任务 + 3 个静默/悬停/未读蓝点对照行，零基数限制且任务结束后精准撤标）
  const startIdx = customJs.indexOf("const SB_RUNNING_STATUS_RE =");
  const endIdx = customJs.indexOf("const SB_CONV_TIME_ONLY_RE =");
  assert.ok(startIdx > 0 && endIdx > startIdx, "failed to slice running-row detector block");
  const detectorSrc = `function setSbRoleAttr(node, role) { if (node) node.setAttribute("data-nb-sb-role", role); }\n` + customJs.slice(startIdx, endIdx);

  class MockEl {
    constructor(tag, attrs = {}, children = [], text = "") {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
      this.children = children;
      this.parentElement = null;
      this._text = text;
      for (const c of children) c.parentElement = this;
    }
    get textContent() {
      return this._text || this.children.map((c) => c.textContent).join("");
    }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); }
    getBoundingClientRect() { return { width: 16, height: 16, left: 0, top: 0 }; }
    _matches(sel) {
      return sel.split(",").map((s) => s.trim()).some((part) => {
        if (/^(?:svg|div|span|button|time|circle|rect|ellipse|path|line|polyline|polygon|animate|animateTransform|canvas|a)$/i.test(part)) {
          return this.tagName === part.toUpperCase();
        }
        if (part === 'a[href^="/c/"]') {
          return this.tagName === "A" && String(this.getAttribute("href") || "").startsWith("/c/");
        }
        const mEq = part.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i);
        if (mEq) return this.getAttribute(mEq[1]) === mEq[2];
        const mHas = part.match(/^\[([a-z0-9-]+)\]$/i);
        if (mHas) return this.hasAttribute(mHas[1]);
        const mSub = part.match(/^\[([a-z0-9-]+)\*="([^"]+)"\s*i?\]$/i);
        if (mSub) return String(this.getAttribute(mSub[1]) || "").toLowerCase().includes(mSub[2].toLowerCase());
        return false;
      });
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch._matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur._matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  }

  const sandbox = {
    document: { documentElement: new MockEl("html") },
    getComputedStyle: () => ({ animationName: "none" })
  };
  vm.runInNewContext(detectorSrc, sandbox);

  // 7 个并发运行中的会话（涵盖：被 conv-title/<a> 或整行 <button> 包裹的 2x2 四点图标、单 path 4 子路径 SVG、嵌套 2x2 HTML 网格、canvas、animate-spin、progressbar、data-status=running）
  const run1InsideConvTitleAnchor = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("a", { href: "/c/1", "data-nb-sb-role": "conv-title" }, [
      new MockEl("span", { class: "truncate" }, [], "保洁品质大屏"),
      new MockEl("svg", { viewBox: "0 0 16 16" }, [
        new MockEl("circle"), new MockEl("circle"), new MockEl("circle"), new MockEl("circle")
      ])
    ])
  ]);
  const run2InsideFullRowBtnNested2x2 = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("button", { class: "w-full flex items-center" }, [
      new MockEl("span", { class: "truncate" }, [], "秩序安防大屏"),
      new MockEl("div", { class: "flex flex-col gap-0.5" }, [
        new MockEl("div", { class: "flex gap-0.5" }, [
          new MockEl("span", { class: "w-1 h-1 rounded-full opacity-90" }),
          new MockEl("span", { class: "w-1 h-1 rounded-full opacity-40" })
        ]),
        new MockEl("div", { class: "flex gap-0.5" }, [
          new MockEl("span", { class: "w-1 h-1 rounded-full opacity-90" }),
          new MockEl("span", { class: "w-1 h-1 rounded-full opacity-40" })
        ])
      ])
    ])
  ]);
  const run3SinglePath4Dots = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "Single Path 4-Dot Spinner"),
    new MockEl("svg", { viewBox: "0 0 16 16" }, [
      new MockEl("path", { d: "M4 4a1 1 0 1 0 0 2 M10 4a1 1 0 1 0 0 2 M4 10a1 1 0 1 0 0 2 M10 10a1 1 0 1 0 0 2" })
    ])
  ]);
  const run4SpinSvg = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "Deploy Staging Pipeline"),
    new MockEl("svg", { class: "animate-spin w-3.5 h-3.5" }, [new MockEl("path")])
  ]);
  const run5Progress = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "SQL Schema Audit"),
    new MockEl("div", { role: "progressbar" })
  ]);
  const run6StatusAttr = new MockEl("div", { "data-nb-sb-role": "conv-row", "data-status": "running" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "UI Polish Pass")
  ]);
  const run7Canvas = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "Canvas Loader Task"),
    new MockEl("canvas", { width: "16", height: "16" })
  ]);
  // 真实复现：未选中会话行内共享外层 wrapper <div> 同时包含标题、>_ 终端执行图标与悬停操作按钮（Archive + More）
  const run8TerminalSharedWrapper = new MockEl("div", { "data-nb-sb-role": "conv-row", "data-testid": "conversation-row-sidebar" }, [
    new MockEl("div", { class: "flex items-center justify-between w-full" }, [
      new MockEl("span", { "data-nb-sb-role": "conv-title", class: "truncate" }, [], "Server Services Inspection And Formatting"),
      new MockEl("div", { class: "relative flex items-center" }, [
        new MockEl("div", { class: "status-slot" }, [
          new MockEl("svg", { class: "lucide lucide-terminal w-3.5 h-3.5", viewBox: "0 0 24 24" }, [
            new MockEl("polyline", { points: "4 17 10 11 4 5" }),
            new MockEl("line", { x1: "12", x2: "20", y1: "19", y2: "19" })
          ])
        ]),
        new MockEl("div", { class: "hidden group-hover:flex" }, [
          new MockEl("button", { "aria-label": "Archive" }, [new MockEl("svg", { class: "lucide-archive" }, [new MockEl("rect")])]),
          new MockEl("button", { "aria-label": "More" }, [new MockEl("svg", { class: "lucide-ellipsis" }, [new MockEl("circle"), new MockEl("circle"), new MockEl("circle")])])
        ])
      ])
    ])
  ]);
  // 真实复现：React 复用原本带 data-nb-sb-role="conv-time" 的右侧槽位，从 "9m" 切换为 2x2 四点 SVG
  const recycledSlot = new MockEl("span", { "data-nb-sb-role": "conv-time" }, [
    new MockEl("svg", { viewBox: "0 0 16 16" }, [
      new MockEl("circle"), new MockEl("circle"), new MockEl("circle"), new MockEl("circle")
    ])
  ]);
  const run9RecycledTimeSlot = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "Recycled Virtual Row"),
    recycledSlot
  ]);

  // 3 个非运行对照会话：静默带耗时、悬停展示归档/更多按钮（按钮内有 3 圆点 ellipsis SVG）、单静态未读蓝点
  const idleWithTime = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "Fix running docker container"),
    new MockEl("span", { "data-nb-sb-role": "conv-time" }, [], "17d")
  ]);
  const hoveredWithEllipsisBtn = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "调整Word文档格式并归档"),
    new MockEl("div", { "data-nb-sb-role": "conv-actions" }, [
      new MockEl("button", { "aria-label": "Archive" }, [new MockEl("svg", {}, [new MockEl("rect"), new MockEl("path")])]),
      new MockEl("button", { "aria-label": "More" }, [new MockEl("svg", { class: "lucide-ellipsis" }, [new MockEl("circle"), new MockEl("circle"), new MockEl("circle")])])
    ])
  ]);
  const unreadStaticBlueDot = new MockEl("div", { "data-nb-sb-role": "conv-row" }, [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "保洁BI大屏方案设计"),
    new MockEl("span", { class: "w-2 h-2 rounded-full bg-blue-500" })
  ]);

  const runningList = [
    run1InsideConvTitleAnchor,
    run2InsideFullRowBtnNested2x2,
    run3SinglePath4Dots,
    run4SpinSvg,
    run5Progress,
    run6StatusAttr,
    run7Canvas,
    run8TerminalSharedWrapper,
    run9RecycledTimeSlot
  ];
  const idleList = [idleWithTime, hoveredWithEllipsisBtn, unreadStaticBlueDot];

  for (const row of [...runningList, ...idleList]) {
    sandbox.markConvRowTimes(row);
    sandbox.markConvRowActions(row);
    sandbox.setSbRunningFlag(row);
  }
  assert.equal(run8TerminalSharedWrapper.children[0].getAttribute("data-nb-sb-role"), null, "outer row wrapper must NOT be tagged as conv-actions");
  assert.equal(recycledSlot.getAttribute("data-nb-sb-role"), null, "stale conv-time must be cleared when React swaps timestamp to spinner");
  assert.equal(runningList.filter((r) => r.getAttribute("data-nb-sb-running") === "1").length, 9, "all 9 concurrent running conversations (including >_ terminal & recycled slot) must be highlighted simultaneously");
  assert.equal(idleList.filter((r) => r.hasAttribute("data-nb-sb-running")).length, 0, "idle, hovered-button, and static unread-dot conversations must NOT be marked running");

  // 模拟其中 1 个任务执行完毕（四点图标卸载、换回静态时间戳 now），仅该行取消高亮，其余 8 行保持高亮
  run1InsideConvTitleAnchor.children = [
    new MockEl("span", { "data-nb-sb-role": "conv-title" }, [], "保洁品质大屏"),
    new MockEl("span", { "data-nb-sb-role": "conv-time" }, [], "now")
  ];
  for (const c of run1InsideConvTitleAnchor.children) c.parentElement = run1InsideConvTitleAnchor;
  sandbox.markConvRowTimes(run1InsideConvTitleAnchor);
  sandbox.setSbRunningFlag(run1InsideConvTitleAnchor);
  assert.equal(run1InsideConvTitleAnchor.hasAttribute("data-nb-sb-running"), false, "finished conversation must clear data-nb-sb-running immediately");
  assert.equal(runningList.filter((r) => r.getAttribute("data-nb-sb-running") === "1").length, 8, "remaining 8 running conversations must stay highlighted");

  // 校验选中态、后台运行态与选中且运行态的自定义优先 → 48 套预设专属 → 默认兜底三层变量链路
  assert.match(customCss, /--nb-sb-selected-accent:\s*var\(--nb-sb-selected-custom,\s*var\(--nb-sb-selected-preset,\s*var\(--primary,\s*#60a5fa\)\)\);/);
  assert.match(customCss, /--nb-sb-running-accent:\s*var\(--nb-sb-running-custom,\s*var\(--nb-sb-running-preset,\s*#f59e0b\)\);/);
  assert.match(customCss, /--nb-sb-selected-accent:\s*var\(--nb-sb-selected-custom,\s*var\(--nb-sb-selected-preset,\s*var\(--primary,\s*#2563eb\)\)\);/);
  assert.match(customCss, /--nb-sb-running-accent:\s*var\(--nb-sb-running-custom,\s*var\(--nb-sb-running-preset,\s*#d97706\)\);/);
  assert.match(customCss, /--nb-sb-running-active-grad:\s*linear-gradient\(90deg,/);
  assert.match(customCss, /\[data-nb-sb-role="conv-row"\]\[data-nb-sb-running="1"\]::before[\s\S]{0,450}width:\s*5px;\s*\n\s*border-radius:\s*50%;/);
  assert.match(customCss, /html:not\(\[data-ag-color-scheme="dark"\]\)\[data-nb-host-bg="wallpaper"\]\[data-nb-host-bg\]\s+\[data-nb-sidebar="1"\]\s+\[data-nb-sb-role="conv-row"\]\[data-nb-sb-running="1"\]\[data-nb-sb-active="1"\]/);

  // 校验全部 48 套暗夜/日间预设均内置专属选中色与运行对话色，且色相分离 ≥ 110°（暖主色主题不撞色）
  const presetPairs = [...customCss.matchAll(/--nb-sb-selected-preset:\s*(#[0-9a-fA-F]{6})\s*!important;[\s\S]{0,80}?--nb-sb-running-preset:\s*(#[0-9a-fA-F]{6})\s*!important;/g)];
  assert.equal(presetPairs.length, 48, `all 48 dark/light presets must declare dedicated selected & running colors (got ${presetPairs.length})`);
  const hexToHue = (hex) => {
    const h = hex.slice(1);
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return 0;
    return (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  };
  for (const [, selHex, runHex] of presetPairs) {
    const rawDiff = Math.abs(hexToHue(selHex) - hexToHue(runHex));
    const hueDist = Math.min(rawDiff, 360 - rawDiff);
    assert.ok(hueDist >= 110, `preset color pair ${selHex} vs ${runHex} hue distance ${hueDist.toFixed(1)}deg must be >= 110deg`);
  }

  // 校验仪表盘视觉与流光舱内置 HSV 2D 调色板、彩虹色相滑条、紧凑三态预览与 48 套预设表同步
  const dashHtml = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const dashAppJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const dashStylesCss = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  assert.match(dashHtml, /id="nb-sb-color-preview"/);
  assert.match(dashHtml, /id="nb-sb-sv-pad"/);
  assert.match(dashHtml, /id="nb-sb-hue-bar"/);
  assert.match(dashHtml, /id="nb-sb-native-picker"/);
  assert.match(dashHtml, /id="nb-sb-active-hex"/);
  assert.match(dashHtml, /id="nb-sb-contrast-tip"/);
  assert.match(dashHtml, /id="nb-sb-color-reset-all"/);
  assert.match(dashAppJs, /const SIDEBAR_PRESET_COLORS = \{/);
  assert.match(dashAppJs, /function hexToHsv\(/);
  assert.match(dashAppJs, /function hsvToHex\(/);
  assert.match(dashAppJs, /--nb-sb-selected-custom/);
  assert.match(dashAppJs, /--nb-sb-running-custom/);
  assert.match(dashAppJs, /function renderSidebarColorStudio\(/);
  assert.match(dashStylesCss, /\.nb-sb-color-row\s*\{[\s\S]{0,160}flex-wrap:\s*nowrap\s*!important;/);
  assert.match(dashStylesCss, /\.nb-sb-pv-item\s*\{[\s\S]{0,220}height:\s*32px;/);
  assert.match(dashStylesCss, /\.nb-sb-sv-pad\s*\{/);
  assert.match(dashStylesCss, /\.nb-sb-hue-bar\s*\{/);
  assert.match(dashStylesCss, /\.nb-sb-pv-item\.is-both\s*\{/);
  assert.match(dashAppJs, /const fmtShortFiveHourReset = \(iso\) =>/);
  assert.match(dashAppJs, /fiveHourResetTime\s*\?\s*fmtShortFiveHourReset\(p\.fiveHourResetTime\)/);
  assert.match(dashAppJs, /is-rank-1.*is-rank-2.*is-rank-3/);
  assert.match(dashStylesCss, /\.nb-order-idx\.is-rank-1[\s\S]*?#fcd34d/);
  assert.match(dashStylesCss, /\.nb-order-idx\.is-rank-2[\s\S]*?#e2e8f0/);
  assert.match(dashStylesCss, /\.nb-order-idx\.is-rank-3[\s\S]*?#f0ab75/);
  assert.match(dashStylesCss, /html\[data-theme="light"\]\s+\.nb-order-idx\.is-rank-1/);
  assert.match(dashStylesCss, /html\[data-theme="light"\]\s+\.nb-order-idx\.is-rank-2/);
  assert.match(dashStylesCss, /html\[data-theme="light"\]\s+\.nb-order-idx\.is-rank-3/);
});

test("Event-driven quota sync debounces session activity, skips CDP busy probe on healthy quota, avoids redundant disk writes, and guards zero-repaint UI", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-quota-fast-sync-"));
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  let currentFiveHourFraction = 0.91;
  let lsHits = 0;
  let cdpBusyProbeCount = 0;

  const lsServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url?.includes("GetUserStatus")) {
      lsHits += 1;
      res.end(JSON.stringify({
        userStatus: { email: "fastsync@gmail.com", planStatus: { planInfo: { planName: "Pro" } } }
      }));
      return;
    }
    if (req.url?.includes("RetrieveUserQuotaSummary")) {
      res.end(JSON.stringify({
        response: {
          groups: [
            {
              displayName: "Gemini Models",
              buckets: [
                { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.89, resetTime: "2027-01-05T00:00:00Z" },
                { bucketId: "gemini-5h", window: "5h", remainingFraction: currentFiveHourFraction, resetTime: "2026-12-30T14:30:00Z" }
              ]
            }
          ]
        }
      }));
      return;
    }
    res.end("{}");
  });

  let ext = null;
  try {
    await new Promise((resolve) => lsServer.listen(0, "127.0.0.1", resolve));
    const port = lsServer.address().port;
    process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${port}`;
    process.env.ANTIGRAVITY_CSRF_TOKEN = "csrf-fast-test";

    ext = initSuiteExtensions({
      dataDir: tmpRoot,
      pluginRoot: path.resolve("plugins/gravity-hub"),
      queryHostAgentBusy: async () => {
        cdpBusyProbeCount += 1;
        return false;
      }
    });
    await ext.waitReady();

    // 等待启动后 350ms 首次预拉取落盘完成
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(lsHits >= 1, "initial boot fetch must hit local LS");
    assert.equal(cdpBusyProbeCount, 0, "healthy quota (89%/91%) must NEVER invoke CDP queryHostAgentBusy");
    assert.equal(ext.getQuotaCache()?.groups?.[0]?.fiveHourPct, 91);

    const cacheFile = path.join(tmpRoot, "suite-quota-cache.json");
    const firstMtime = fs.statSync(cacheFile).mtimeMs;

    // 模拟 3 秒冷却后额度发生真实下降（91% -> 88%），连续 4 次对话流式写盘事件应经 1.5s 防抖合并为 1 次拉取
    await new Promise((r) => setTimeout(r, 2700));
    const hitsBeforeBurst = lsHits;
    currentFiveHourFraction = 0.88;
    ext.notifySessionActivity();
    await new Promise((r) => setTimeout(r, 120));
    ext.notifySessionActivity();
    await new Promise((r) => setTimeout(r, 120));
    ext.notifySessionActivity();
    await new Promise((r) => setTimeout(r, 120));
    ext.notifySessionActivity();

    await new Promise((r) => setTimeout(r, 1900));
    assert.equal(lsHits - hitsBeforeBurst, 1, "4 burst notifySessionActivity calls must debounce into exactly 1 LS fetch");
    assert.equal(ext.getQuotaCache()?.groups?.[0]?.fiveHourPct, 88, "debounced session activity must pull updated 88% quota immediately");
    assert.equal(cdpBusyProbeCount, 0, "healthy 88% quota must still skip CDP busy probe");
    const updatedMtime = fs.statSync(cacheFile).mtimeMs;
    assert.ok(updatedMtime >= firstMtime, "changed quota content must persist to disk");

    // 再次触发但额度内容未变：验证跳过冗余磁盘写入
    await new Promise((r) => setTimeout(r, 3200));
    const mtimeBeforeNoop = fs.statSync(cacheFile).mtimeMs;
    ext.notifySessionActivity();
    await new Promise((r) => setTimeout(r, 1900));
    assert.equal(fs.statSync(cacheFile).mtimeMs, mtimeBeforeNoop, "unchanged quota payload must skip redundant disk write");

    // 静态契约检查：main.mjs 挂接事件源、app.js 零重绘与 Tab 感知 5s 轻刷、custom.js 忙→闲跳变同步及双端镜像
    const mainSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
    const appSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    const cjsSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
    const cjsMirror = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
    assert.ok(mainSrc.includes("_suiteExt?.notifySessionActivity?.()"), "main.mjs must forward onSessionDbChange to notifySessionActivity");
    assert.ok(appSrc.includes("lastQuotaGridSig") && appSrc.includes("lastVaultListHtml"), "app.js must guard quota grid and vault list against redundant DOM rebuilds");
    assert.ok(appSrc.includes('if (document.hidden || activePanelTab !== "cockpit") return;') && appSrc.includes("}, 5000);"), "app.js must poll quota every 5s only when cockpit tab is visible");
    assert.ok(cjsSrc.includes("wasHostAgentBusy && !isHostAgentBusyNow"), "custom.js must trigger immediate quota sync on busy->idle transition");
    assert.equal(cjsSrc, cjsMirror, "custom.js mirrors must stay byte-identical");
  } finally {
    try { ext?.closeBridge(); } catch {}
    await new Promise((resolve) => lsServer.close(resolve));
    if (prevLsAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
    else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr;
    if (prevCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    else process.env.ANTIGRAVITY_CSRF_TOKEN = prevCsrf;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Multi-account vault reset-priority ordering ranks by weekly reset day -> active 5h reset -> full/unsynced/exhausted/invalid with earlierResetHint", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-reset-priority-"));
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  // 基于当前本地日期构造确定性相对日期时间戳（跨时区 100% 稳定）
  const baseDate = new Date();
  baseDate.setHours(15, 0, 0, 0);
  const now = baseDate.getTime();
  const localTs = (dayOffset, hour, minute = 0) => {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayOffset, hour, minute, 0, 0);
    return d.toISOString();
  };

  let activeEmail = "acct1@gmail.com";
  const allAccounts = [
    { email: "acct1@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acct2@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acct3@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acct4@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acct5@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acctFull@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acctUnsynced@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acctExhaustedLate@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acctExhaustedSoon@gmail.com", isCurrent: false, authInvalid: false },
    { email: "acctInvalid@gmail.com", isCurrent: false, authInvalid: true, authError: "invalid_grant" }
  ];

  const accountVault = {
    getCurrentAccountEmail: () => activeEmail,
    listAccounts: () => allAccounts.map((a) => ({ ...a, isCurrent: a.email === activeEmail })),
    saveCurrentAccount: () => ({ ok: true }),
    switchAccount: (email) => {
      activeEmail = email;
      return { ok: true, email };
    }
  };

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: tmpRoot,
    accountVault
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    const postAuto = routes.get("POST /api/suite-auto-switch");
    const getAuto = routes.get("GET /api/suite-auto-switch");

    // 默认应为 reset-priority 模式
    const initStatus = getAuto({ now });
    assert.equal(initStatus.config.orderMode, "reset-priority");

    // 场景 1 & 2 & 3 & 4：模拟真实截图 + 同日 5h 活跃对比 + 5h=100% 附带未来时间戳防误判 + 5 层混合排序
    // 故意关闭 weeklyEnabled（如截图那样只开 5h <= 7%），验证依然读取 weeklyResetTime 排序！
    const cfgFile = path.join(dataDir, "suite-auto-switch.json");
    postAuto({
      enabled: true,
      poolKey: "gemini-weekly",
      orderMode: "reset-priority",
      weeklyEnabled: false,
      thresholdPct: 5,
      fiveHourEnabled: true,
      fiveHourThresholdPct: 7,
      accountOrder: allAccounts.map((a) => a.email)
    });

    const savedCfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    const mkSnap = (wPct, wResetIso, hPct, hResetIso) => ({
      updatedAt: now - 60_000,
      pools: [
        {
          key: "gemini-weekly",
          label: "Gemini 核心池",
          weeklyPct: wPct,
          weeklyResetTime: wResetIso,
          fiveHourPct: hPct,
          fiveHourResetTime: hResetIso
        }
      ]
    });

    // acct1 (当前在线): 周 +4天 13:44, 5h 100% (附带未来时间戳，应识别为未消耗)
    // acct2: 周 +6天 08:48, 5h 100% (附带更早未来时间戳 +10m，但不该算作活跃 5h 倒计时!)
    // acct3: 周 +6天 17:20, 5h 50% (+1h 重置，活跃 5h!) -> 与 acct2 同日 (+6天)，应因为有活跃 5h 排在 acct2 之前!
    // acct4: 周 +7天 10:43, 5h 39% (+34m 重置)
    // acct5: 周 +7天 14:37, 5h 13% (+47m 重置)
    // acctFull: 周 100% (附带未来时间戳，无活跃周倒计时 -> Tier 1), 5h 60% (+2h 重置)
    // acctUnsynced: 无快照 -> Tier 2
    // acctExhaustedSoon: 5h 0% (+20m 恢复) -> Tier 3 (排在 Late 之前)
    // acctExhaustedLate: 5h 0% (+3h 恢复) -> Tier 3
    // acctInvalid: authInvalid -> Tier 4
    savedCfg.accountQuotaSnapshots = {
      "acct1@gmail.com": mkSnap(67, localTs(4, 13, 44), 100, new Date(now + 5 * 3600_000).toISOString()),
      "acct2@gmail.com": mkSnap(73, localTs(6, 8, 48), 100, new Date(now + 10 * 60_000).toISOString()),
      "acct3@gmail.com": mkSnap(67, localTs(6, 17, 20), 50, new Date(now + 60 * 60_000).toISOString()),
      "acct4@gmail.com": mkSnap(96, localTs(7, 10, 43), 39, new Date(now + 34 * 60_000).toISOString()),
      "acct5@gmail.com": mkSnap(99, localTs(7, 14, 37), 13, new Date(now + 47 * 60_000).toISOString()),
      "acctFull@gmail.com": mkSnap(100, localTs(5, 9, 0), 60, new Date(now + 2 * 3600_000).toISOString()),
      "acctExhaustedLate@gmail.com": mkSnap(80, localTs(5, 10, 0), 0, new Date(now + 3 * 3600_000).toISOString()),
      "acctExhaustedSoon@gmail.com": mkSnap(80, localTs(6, 10, 0), 0, new Date(now + 20 * 60_000).toISOString())
    };
    fs.writeFileSync(cfgFile, JSON.stringify(savedCfg, null, 2));

    const st1 = getAuto({ now });
    const emails1 = st1.accounts.map((a) => a.email);
    assert.deepEqual(emails1, [
      "acct1@gmail.com",             // #1 当前在线
      "acct3@gmail.com",             // #2 Tier 0: +6天同日，活跃 5h (+1h) 胜过 acct2 的 5h=100%(伪未来时间戳)
      "acct2@gmail.com",             // #3 Tier 0: +6天同日，5h 满额
      "acct4@gmail.com",             // #4 Tier 0: +7天同日，5h (+34m) 早于 acct5 (+47m)
      "acct5@gmail.com",             // #5 Tier 0: +7天同日，5h (+47m)
      "acctFull@gmail.com",          // #6 Tier 1: 周 100% 未启用
      "acctUnsynced@gmail.com",      // #7 Tier 2: 未同步快照
      "acctExhaustedSoon@gmail.com", // #8 Tier 3: 触线但 +20m 先恢复
      "acctExhaustedLate@gmail.com", // #9 Tier 3: 触线且 +3h 后恢复
      "acctInvalid@gmail.com"        // #10 Tier 4: 凭据失效
    ]);
    assert.equal(st1.nextTargetEmail, "acct3@gmail.com");
    // 当前在线 acct1 周重置 (+4天) 早于 #2 acct3 (+6天)，因此不触发 earlierResetHint
    assert.equal(st1.earlierResetHint, null);
    assert.ok(st1.accounts[1].rankReason && st1.accounts[1].rankReason.includes("周重置临近"));

    // 场景 5：切到较晚重置的 acct5 (+7天)，则周重置更早的 acct1 (+4天) 应自动跃居 #2 并触发 earlierResetHint
    activeEmail = "acct5@gmail.com";
    const st2 = getAuto({ now });
    assert.equal(st2.accounts[0].email, "acct5@gmail.com");
    assert.equal(st2.accounts[1].email, "acct1@gmail.com");
    assert.equal(st2.nextTargetEmail, "acct1@gmail.com");
    assert.ok(st2.earlierResetHint, "must return earlierResetHint when #2 weekly reset is clearly earlier than #1");
    assert.equal(st2.earlierResetHint.email, "acct1@gmail.com");

    // 场景 6：切回 manual 固定顺位模式后，完全尊重手工 accountOrder（仅当前在线置顶），不再按重置重排，且不触发 earlierResetHint
    postAuto({
      orderMode: "manual",
      accountOrder: ["acct5@gmail.com", "acctFull@gmail.com", "acct4@gmail.com", "acct1@gmail.com"]
    });
    const stManual = getAuto({ now });
    assert.equal(stManual.config.orderMode, "manual");
    assert.equal(stManual.accounts[0].email, "acct5@gmail.com");
    assert.equal(stManual.accounts[1].email, "acctFull@gmail.com");
    assert.equal(stManual.accounts[2].email, "acct4@gmail.com");
    assert.equal(stManual.earlierResetHint, null);

    // 静态 UI 契约验证
    const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    assert.ok(html.includes('id="nb-as-order-mode"'), "index.html missing nb-as-order-mode selector");
    assert.ok(html.includes('value="reset-priority"') && html.includes('value="manual"'), "order mode options missing");
    assert.ok(appJs.includes("nb-as-order-mode") && appJs.includes("earlierResetHint") && appJs.includes("rankReason"), "app.js missing orderMode / earlierResetHint / rankReason wiring");
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});






