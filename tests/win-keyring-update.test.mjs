import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  decodeWinCredBlob,
  encodeWinCredBlob,
  parseSecurityArgs,
  createCrossPlatformKeychainExec
} from "../plugins/gravity-hub/sidecars/dashboard/win-keyring.mjs";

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

test("Windows & folder three-dot menu i18n dictionary and cross-platform expansion stay in sync", () => {
  const i18nPath = path.resolve("plugin_data/gravity-hub/i18n.override.json");
  const mirrorPath = path.resolve("plugins/gravity-hub/sidecars/dashboard/user/i18n.override.json");
  const i18nRaw = fs.readFileSync(i18nPath, "utf8");
  assert.equal(i18nRaw, fs.readFileSync(mirrorPath, "utf8"), "i18n.override.json must mirror to user/");
  const dict = JSON.parse(i18nRaw);
  for (const key of [
    "Copy Workspace Name",
    "Copy Project Name",
    "Delete Workspace",
    "Delete Project",
    "Reveal in File Explorer",
    "Open in File Explorer",
    "Cancel (Ctrl+D)",
    "Keep In System Tray",
    "Exit Antigravity"
  ]) {
    assert.ok(typeof dict[key] === "string" && dict[key].length > 0, `i18n.override.json missing ${key}`);
  }
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  assert.ok(cJs.includes("Workspace$1") && cJs.includes("File Explorer") && cJs.includes("System Tray"));
  assert.ok(cJs.includes("probeSlashMenuSoon") && cJs.includes("portalHostObsMap") && cJs.includes("visibilitychange"));
});
