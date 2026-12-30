import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initSuiteExtensions } from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const GIF_1X1 = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const JPEG_MIN = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const WEBP_MIN = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0x14, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP"),
  Buffer.from("VP8 "),
  Buffer.from([0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
]);

class MockResponse {
  constructor(body, { contentType = "text/plain", status = 200, headers = {} } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

function makeMockOe() {
  const routes = new Map();
  return {
    api(pathname, handler, method = "POST") {
      const m = String(method).toUpperCase();
      if (!routes.has(pathname)) routes.set(pathname, new Map());
      routes.get(pathname).set(m, handler);
    },
    call(pathname, method = "GET", payload = undefined, req = undefined) {
      const handler = routes.get(pathname)?.get(String(method).toUpperCase());
      assert.ok(handler, `missing route ${method} ${pathname}`);
      return handler(payload, req);
    }
  };
}

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ag-splash-test-"));
  const dataDir = path.join(root, "data");
  const pluginRoot = path.join(root, "plugin");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(pluginRoot, "rules"), { recursive: true });
  return { root, dataDir, pluginRoot };
}

test("Splash default disabled state does not trigger account switch animation", async (t) => {
  const { root, dataDir, pluginRoot } = makeTempEnv();
  const pushedEvents = [];
  const syncedConfigs = [];

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot,
    syncHostSplashConfig: (p) => syncedConfigs.push(p),
    pushHostSplashEvent: (p) => {
      pushedEvents.push(p);
      return true;
    }
  });
  t.after(() => {
    ext.closeBridge();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const initState = ext.getSplashState();
  assert.equal(initState.ok, true);
  assert.equal(initState.config.enabled, false);
  assert.equal(initState.config.durationMs, 5000);
  assert.equal(initState.config.hostBgEnabled, false);
  assert.equal(initState.config.hostBgMode, "wallpaper");
  assert.equal(initState.config.hostBgStrength, 35);
  assert.equal(initState.config.hostBgBlur, 4);
  assert.equal(initState.config.hostBgCardTransparency, 56);
  assert.equal(initState.config.onStartup, true);
  assert.equal(initState.config.onAccountSwitch, true);
  assert.deepEqual(initState.config.wallpapers, []);
  assert.equal(initState.pendingEvent, null);

  const swRes = ext.notifySplashAccountSwitch({
    fromEmail: "a@example.com",
    toEmail: "b@example.com",
    reloadWindow: true,
    source: "sidebar"
  });
  assert.equal(swRes.triggered, false);
  assert.equal(swRes.reason, "disabled");
  assert.equal(pushedEvents.length, 0);
  assert.equal(ext.getSplashBootstrapPayload().pendingEvent, null);
  assert.equal(syncedConfigs.length, 0);
});

test("Splash supports PNG, JPG, GIF, WebP and real-image .img via base64 and localPath with strict validation", async (t) => {
  const { root, dataDir, pluginRoot } = makeTempEnv();
  const syncedConfigs = [];
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot,
    syncHostSplashConfig: (p) => syncedConfigs.push(p),
    pushHostSplashEvent: () => true
  });
  const oe = makeMockOe();
  ext.registerOnOe(oe, MockResponse);

  const bridgeOrigin = await ext.waitReady();
  const bridge = ext.getBridgeInfo();
  t.after(() => {
    ext.closeBridge();
    fs.rmSync(root, { recursive: true, force: true });
  });

  assert.ok(bridgeOrigin && bridge?.token);

  // Base64 PNG 上传（带 data URL 前缀）
  const pngRes = oe.call("/api/suite-splash/upload", "POST", {
    name: "nebula.png",
    mime: "image/png",
    dataBase64: `data:image/png;base64,${PNG_1X1.toString("base64")}`,
    setActive: true
  });
  assert.equal(pngRes.ok, true);
  assert.equal(pngRes.wallpaper.mime, "image/png");
  assert.equal(pngRes.wallpaper.ext, ".png");

  // GIF89a 原帧无损上传
  const gifRes = oe.call("/api/suite-splash/upload", "POST", {
    name: "pulse.gif",
    mime: "image/gif",
    dataBase64: GIF_1X1.toString("base64"),
    setActive: true
  });
  assert.equal(gifRes.ok, true);
  assert.equal(gifRes.wallpaper.mime, "image/gif");
  assert.equal(gifRes.wallpaper.ext, ".gif");

  // JPEG 上传
  const jpgRes = oe.call("/api/suite-splash/upload", "POST", {
    name: "aurora.jpg",
    dataBase64: JPEG_MIN.toString("base64"),
    setActive: false
  });
  assert.equal(jpgRes.ok, true);
  assert.equal(jpgRes.wallpaper.mime, "image/jpeg");
  assert.equal(jpgRes.wallpaper.ext, ".jpg");

  // 本地路径导入（模拟用户把真实 WebP 命名为 .img）
  const localImgPath = path.join(root, "custom-wall.img");
  fs.writeFileSync(localImgPath, WEBP_MIN);
  const localRes = oe.call("/api/suite-splash/upload", "POST", {
    localPath: localImgPath,
    setActive: false
  });
  assert.equal(localRes.ok, true);
  assert.equal(localRes.wallpaper.mime, "image/webp");
  assert.equal(localRes.wallpaper.ext, ".webp");
  assert.equal(localRes.wallpaper.name, "custom-wall.img");

  // Oe.api 介质输出返回原始二进制与准确 Content-Type
  const oeMedia = oe.call("/api/suite-splash/media", "GET", { id: gifRes.wallpaper.id });
  assert.ok(oeMedia instanceof MockResponse);
  assert.equal(oeMedia.status, 200);
  assert.equal(oeMedia.contentType, "image/gif");
  assert.deepEqual(Buffer.from(oeMedia.body), GIF_1X1);

  // bridgeServer 鉴权与二进制输出
  const unauthResp = await fetch(`${bridge.origin}/api/suite-splash/media?id=${encodeURIComponent(gifRes.wallpaper.id)}`);
  assert.equal(unauthResp.status, 403);

  const authResp = await fetch(`${bridge.origin}/api/suite-splash/media?id=${encodeURIComponent(gifRes.wallpaper.id)}`, {
    headers: { "X-Suite-Token": bridge.token }
  });
  assert.equal(authResp.status, 200);
  assert.equal(authResp.headers.get("content-type"), "image/gif");
  const downloaded = Buffer.from(await authResp.arrayBuffer());
  assert.deepEqual(downloaded, GIF_1X1);

  // 非法魔数、SVG 含 script、路径穿越、不存在路径、超大文件均被拦截
  const badMagic = oe.call("/api/suite-splash/upload", "POST", {
    name: "fake.png",
    dataBase64: Buffer.from("not-an-image-at-all").toString("base64")
  });
  assert.equal(badMagic.ok, false);

  const badSvg = oe.call("/api/suite-splash/upload", "POST", {
    name: "xss.svg",
    mime: "image/svg+xml",
    dataBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64")
  });
  assert.equal(badSvg.ok, false);

  const missingPath = oe.call("/api/suite-splash/upload", "POST", {
    localPath: path.join(root, "does-not-exist.png")
  });
  assert.equal(missingPath.ok, false);

  const traversalMedia = oe.call("/api/suite-splash/media", "GET", { id: "../../etc/passwd" });
  assert.equal(traversalMedia.status, 404);

  const traversalDel = oe.call("/api/suite-splash/delete", "POST", { id: "../suite-splash.json" });
  assert.equal(traversalDel.ok, false);

  const oversized = oe.call("/api/suite-splash/upload", "POST", {
    name: "huge.png",
    dataBase64: "A".repeat(45 * 1024 * 1024)
  });
  assert.equal(oversized.ok, false);

  // 磁盘手动删除壁纸文件后自动从列表中剔除
  const jpgFile = path.join(dataDir, "splash-wallpapers", jpgRes.wallpaper.filename);
  fs.unlinkSync(jpgFile);
  const afterMissing = ext.getSplashState();
  assert.equal(afterMissing.config.wallpapers.some((w) => w.id === jpgRes.wallpaper.id), false);

  // 删除当前激活壁纸后自动回退到剩余壁纸
  const delRes = oe.call("/api/suite-splash/delete", "POST", { id: gifRes.wallpaper.id });
  assert.equal(delRes.ok, true);
  assert.notEqual(delRes.config.activeWallpaperId, gifRes.wallpaper.id);
  assert.ok(delRes.config.wallpapers.length === 2);
  assert.ok(syncedConfigs.length >= 4);
});

test("Built-in 5 curated 4K splash presets exist with valid JPEG magic bytes, unique IDs/filenames, are protected from deletion, and support starlight/classic style", async (t) => {
  const { root, dataDir, pluginRoot } = makeTempEnv();
  const pushed = [];
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot,
    syncHostSplashConfig: () => {},
    pushHostSplashEvent: (payload) => {
      pushed.push(payload);
      return true;
    }
  });
  const oe = makeMockOe();
  ext.registerOnOe(oe, MockResponse);
  await ext.waitReady();
  const bridge = ext.getBridgeInfo();
  t.after(() => {
    ext.closeBridge();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const st = oe.call("/api/suite-splash", "GET");
  assert.equal(st.ok, true);
  assert.equal(st.config.enabled, false, "must stay disabled by default");
  assert.equal(st.config.style, "starlight", "default style should be starlight");
  assert.equal(st.maxWallpapers, 0, "custom wallpapers must be unlimited (0)");
  assert.equal(st.builtins.length, 5, "must bundle exactly 5 curated 4K default presets");
  assert.equal(st.config.activeWallpaperId, "builtin_genshin_yelan", "default active wallpaper must be builtin_genshin_yelan");

  function parseJpegDims(buf) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      while (buf[i] === 0xff) i++;
      const marker = buf[i++];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > buf.length) break;
      const len = buf.readUInt16BE(i);
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { height: buf.readUInt16BE(i + 3), width: buf.readUInt16BE(i + 5) };
      }
      i += len;
    }
    return null;
  }

  const expectedIds = [
    "builtin_genshin_yelan",
    "builtin_genshin_arlecchino",
    "builtin_dh_4k_11",
    "builtin_game_2b",
    "builtin_silk_017"
  ];
  assert.deepEqual(st.builtins.map((b) => b.id), expectedIds, "5 curated built-in IDs must match user favorites in order");

  const seenIds = new Set();
  const seenFiles = new Set();
  const presetDir = path.resolve("plugins/gravity-hub/sidecars/dashboard/presets-splash");
  let totalBytes = 0;
  for (const item of st.builtins) {
    assert.ok(item.id.startsWith("builtin_"));
    assert.ok(!seenIds.has(item.id), `duplicate preset id ${item.id}`);
    assert.ok(!seenFiles.has(item.filename), `duplicate preset filename ${item.filename}`);
    seenIds.add(item.id);
    seenFiles.add(item.filename);
    assert.equal(item.isBuiltin, true);
    assert.ok(item.greeting && item.enTag && item.accent);
    const fp = path.join(presetDir, item.filename);
    assert.ok(fs.existsSync(fp), `missing preset file ${item.filename}`);
    const buf = fs.readFileSync(fp);
    assert.ok(buf.length > 30 * 1024 && buf.length < 5 * 1024 * 1024, `unexpected file size for ${item.filename}: ${buf.length}`);
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);
    assert.equal(buf[2], 0xff);
    const dims = parseJpegDims(buf);
    assert.ok(dims && dims.width >= 3840 && dims.height >= 2160, `below 4K for ${item.filename}: ${JSON.stringify(dims)}`);
    totalBytes += buf.length;
  }
  const diskJpgs = fs.readdirSync(presetDir).filter((f) => f.endsWith(".jpg")).sort();
  assert.deepEqual(diskJpgs, [...seenFiles].sort(), "presets-splash disk files must match BUILTIN_SPLASH_PRESETS 1:1 with zero orphans");
  assert.ok(totalBytes < 20 * 1024 * 1024, `slim 5-preset pack should be < 20MB, got ${totalBytes}`);

  // Oe.api & bridgeServer 都能拉取内置壁纸
  const sampleId = "builtin_genshin_yelan";
  const oeMedia = oe.call("/api/suite-splash/media", "GET", { id: sampleId });
  assert.equal(oeMedia.status, 200);
  assert.equal(oeMedia.contentType, "image/jpeg");
  const unauth = await fetch(`${bridge.origin}/api/suite-splash/media?id=${encodeURIComponent(sampleId)}`);
  assert.equal(unauth.status, 403);
  const auth = await fetch(`${bridge.origin}/api/suite-splash/media?id=${encodeURIComponent(sampleId)}`, {
    headers: { "X-Suite-Token": bridge.token }
  });
  assert.equal(auth.status, 200);
  assert.equal(auth.headers.get("content-type"), "image/jpeg");
  assert.equal((await auth.arrayBuffer()).byteLength, Buffer.byteLength(oeMedia.body));

  // 内置壁纸禁止删除
  const delBuiltin = oe.call("/api/suite-splash/delete", "POST", { id: sampleId });
  assert.equal(delBuiltin.ok, false);

  // 动效风格与激活内置壁纸持久化
  const savedClassic = oe.call("/api/suite-splash", "POST", {
    style: "classic",
    activeWallpaperId: "builtin_game_2b"
  });
  assert.equal(savedClassic.config.style, "classic");
  assert.equal(savedClassic.config.activeWallpaperId, "builtin_game_2b");
  assert.equal(savedClassic.activeWallpaper.category, "games");

  // 预览内置壁纸附带专属元数据
  const pv = await oe.call("/api/suite-splash/preview", "POST", {
    kind: "startup",
    wallpaperId: "builtin_silk_017"
  });
  assert.equal(pv.ok, true);
  assert.equal(pv.event.wallpaperMeta?.category, "silk_lace");
  assert.equal(pushed[pushed.length - 1]?.wallpaperMeta?.id, "builtin_silk_017");
});

test("Unlimited custom wallpapers and recursive direct-link folder import preserve original disk files on delete/clear", async (t) => {
  const { root, dataDir, pluginRoot } = makeTempEnv();
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot,
    syncHostSplashConfig: () => {},
    pushHostSplashEvent: () => true
  });
  const oe = makeMockOe();
  ext.registerOnOe(oe, MockResponse);
  await ext.waitReady();
  const bridge = ext.getBridgeInfo();
  t.after(() => {
    ext.closeBridge();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // 构造含 26 张有效图片（超出旧 20 张上限）+ 嵌套子目录 + 非图文件 + 隐藏文件的测试目录
  const albumDir = path.join(root, "MyWallpapers");
  const subA = path.join(albumDir, "01-原神");
  const subB = path.join(albumDir, "02-游戏", "子目录");
  fs.mkdirSync(subA, { recursive: true });
  fs.mkdirSync(subB, { recursive: true });

  const expectedDiskFiles = [];
  for (let i = 1; i <= 15; i++) {
    const p = path.join(subA, `photo_${String(i).padStart(2, "0")}.png`);
    fs.writeFileSync(p, PNG_1X1);
    expectedDiskFiles.push(p);
  }
  for (let i = 1; i <= 11; i++) {
    const p = path.join(subB, `nested_${String(i).padStart(2, "0")}.gif`);
    fs.writeFileSync(p, GIF_1X1);
    expectedDiskFiles.push(p);
  }
  // 干扰文件：纯文本、假图片、隐藏文件、含 script 的 SVG
  fs.writeFileSync(path.join(albumDir, "readme.txt"), "hello");
  fs.writeFileSync(path.join(subA, "fake.jpg"), "not a real jpeg");
  fs.writeFileSync(path.join(subA, ".hidden.png"), PNG_1X1);
  fs.writeFileSync(path.join(subB, "evil.svg"), "<svg><script>alert(1)</script></svg>");

  // 1. 直接导入整个文件夹（支持超过 20 张、递归、直连不拷贝）
  const imp = oe.call("/api/suite-splash/import-folder", "POST", { folderPath: albumDir, setActive: true });
  assert.equal(imp.ok, true);
  assert.equal(imp.totalFound, 26, "must find all 26 valid images across nested folders");
  assert.equal(imp.addedCount, 26);
  assert.equal(imp.config.wallpapers.length, 26, "must not cap at 20 wallpapers");
  assert.ok(imp.config.wallpapers.every((w) => w.sourceType === "linked" && w.folderRoot === albumDir));
  assert.ok(imp.config.wallpapers.some((w) => w.folderLabel === "01-原神"));
  assert.ok(imp.config.wallpapers.some((w) => w.folderLabel === "02-游戏"));

  // 2. 通过 /api/suite-splash/upload 粘贴目录路径自动识别并委派目录导入（二次扫描自动去重）
  const reimp = oe.call("/api/suite-splash/upload", "POST", { localPath: albumDir, setActive: false });
  assert.equal(reimp.ok, true);
  assert.equal(reimp.totalFound, 26);
  assert.equal(reimp.addedCount, 0, "rescan must deduplicate existing linked images");
  assert.equal(reimp.skippedDupCount, 26);
  assert.equal(reimp.config.wallpapers.length, 26);

  // 3. 验证直连壁纸可通过 Oe.api 与 bridgeServer 正常读取
  const linkedSample = imp.config.wallpapers[0];
  const oeMedia = oe.call("/api/suite-splash/media", "GET", { id: linkedSample.id });
  assert.equal(oeMedia.status, 200);
  const bridgeMedia = await fetch(`${bridge.origin}/api/suite-splash/media?id=${encodeURIComponent(linkedSample.id)}`, {
    headers: { "X-Suite-Token": bridge.token }
  });
  assert.equal(bridgeMedia.status, 200);

  // 4. 删除单张直连壁纸：移出索引，但磁盘原文件必须完好保留
  const delOne = oe.call("/api/suite-splash/delete", "POST", { id: linkedSample.id });
  assert.equal(delOne.ok, true);
  assert.equal(delOne.config.wallpapers.length, 25);
  assert.equal(fs.existsSync(linkedSample.sourcePath), true, "deleting linked wallpaper must NEVER delete original file on disk");

  // 5. 清空全部自定义壁纸：索引清空、激活回退至默认夜兰，但全部 26 张原始文件 100% 完好无损
  const cleared = oe.call("/api/suite-splash/clear", "POST", { scope: "all" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.removedCount, 25);
  assert.equal(cleared.config.wallpapers.length, 0);
  assert.equal(cleared.config.activeWallpaperId, "builtin_genshin_yelan");
  for (const fp of expectedDiskFiles) {
    assert.equal(fs.existsSync(fp), true, `clearSplashWallpapers must NEVER unlink original file: ${fp}`);
  }
});

test("Splash switch event, pendingEvent ack, random rotation, and preview work end-to-end", async (t) => {
  const { root, dataDir, pluginRoot } = makeTempEnv();
  const pushed = [];
  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot,
    syncHostSplashConfig: () => {},
    pushHostSplashEvent: (payload) => {
      pushed.push(payload);
      return true;
    }
  });
  const oe = makeMockOe();
  ext.registerOnOe(oe, MockResponse);
  t.after(() => {
    ext.closeBridge();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const up1 = ext.uploadSplashWallpaper({ name: "a.png", dataBase64: PNG_1X1.toString("base64"), setActive: true });
  const up2 = ext.uploadSplashWallpaper({ name: "b.gif", dataBase64: GIF_1X1.toString("base64"), setActive: false });
  assert.equal(up1.ok, true);
  assert.equal(up2.ok, true);

  const saved = oe.call("/api/suite-splash", "POST", {
    enabled: true,
    onStartup: true,
    onAccountSwitch: true,
    randomOnTrigger: true,
    fitMode: "contain",
    overlayDim: 120,
    overlayBlur: -5,
    durationMs: 8000,
    hostBgEnabled: true,
    hostBgMode: "wallpaper",
    hostBgStrength: 99,
    hostBgBlur: -3
  });
  assert.equal(saved.config.enabled, true);
  assert.equal(saved.config.fitMode, "contain");
  assert.equal(saved.config.overlayDim, 85);
  assert.equal(saved.config.overlayBlur, 0);
  assert.equal(saved.config.durationMs, 8000);
  assert.equal(saved.config.hostBgEnabled, true);
  assert.equal(saved.config.hostBgMode, "wallpaper");
  assert.equal(saved.config.hostBgStrength, 85);
  assert.equal(saved.config.hostBgBlur, 0);

  const legacyTint = oe.call("/api/suite-splash", "POST", {
    hostBgMode: "tint",
    hostBgStrength: 1,
    hostBgBlur: 99
  });
  assert.equal(legacyTint.config.hostBgMode, "wallpaper");
  assert.equal(legacyTint.config.hostBgStrength, 10);
  assert.equal(legacyTint.config.hostBgBlur, 24);

  const invalidMode = oe.call("/api/suite-splash", "POST", {
    hostBgMode: "invalid-mode"
  });
  assert.equal(invalidMode.config.hostBgMode, "wallpaper");

  const cardTransSaved = oe.call("/api/suite-splash", "POST", { hostBgCardTransparency: 72 });
  assert.equal(cardTransSaved.config.hostBgCardTransparency, 72);
  const cardTransLow = oe.call("/api/suite-splash", "POST", { hostBgCardTransparency: -5 });
  assert.equal(cardTransLow.config.hostBgCardTransparency, 0);
  const cardTransHigh = oe.call("/api/suite-splash", "POST", { hostBgCardTransparency: 150 });
  assert.equal(cardTransHigh.config.hostBgCardTransparency, 100);

  // 触发切号事件（跨 reload）
  const sw = ext.notifySplashAccountSwitch({
    fromEmail: "one@example.com",
    toEmail: "two@example.com",
    reloadWindow: true,
    source: "hub"
  });
  assert.equal(sw.triggered, true);
  assert.equal(sw.event.phase, "switching");
  const allIds = new Set([
    up1.wallpaper.id,
    up2.wallpaper.id,
    ...ext.getSplashState().builtins.map((b) => b.id)
  ]);
  assert.ok(allIds.has(sw.event.wallpaperId), `unexpected random wallpaperId: ${sw.event.wallpaperId}`);
  assert.equal(pushed.length, 1);
  assert.equal(ext.getSplashBootstrapPayload().pendingEvent?.id, sw.event.id);

  // ack 消费后 pendingEvent 清空
  const ackRes = oe.call("/api/suite-splash/ack", "POST", { eventId: sw.event.id });
  assert.equal(ackRes.ok, true);
  assert.equal(ackRes.cleared, true);
  assert.equal(ext.getSplashBootstrapPayload().pendingEvent, null);

  // 预览指定壁纸的启动与切号动画
  const pv = await oe.call("/api/suite-splash/preview", "POST", { kind: "startup", wallpaperId: up2.wallpaper.id });
  assert.equal(pv.ok, true);
  assert.equal(pv.event.preview, true);
  assert.equal(pv.event.wallpaperId, up2.wallpaper.id);
  assert.equal(pushed.length, 2);

  // 关闭 onAccountSwitch 时切号不触发
  ext.saveSplashConfig({ onAccountSwitch: false });
  const swOff = ext.notifySplashAccountSwitch({ fromEmail: "a@x.com", toEmail: "b@x.com", reloadWindow: true });
  assert.equal(swOff.triggered, false);
  assert.equal(pushed.length, 2);
});

test("Static wiring and mirror parity stay intact across dashboard and host injection", () => {
  const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const uJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
  const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
  const uCss = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8");
  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  const styles = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const mainJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");

  assert.equal(cJs, uJs, "custom.js mirror must match byte-for-byte");
  assert.equal(cCss, uCss, "custom.css mirror must match byte-for-byte");

  assert.ok(html.includes("nb-splash-card"), "index.html missing nb-splash-card");
  for (const id of [
    "nb-splash-enabled",
    "nb-splash-empty-alert",
    "nb-splash-style-seg",
    "nb-splash-builtin-gallery",
    "nb-splash-builtin-count-badge",
    "nb-splash-on-startup",
    "nb-splash-on-switch",
    "nb-splash-hostbg-row",
    "nb-splash-hostbg-enabled",
    "nb-splash-hostbg-controls",
    "nb-splash-hostbg-strength",
    "nb-splash-hostbg-strength-val",
    "nb-splash-hostbg-card-transparency",
    "nb-splash-hostbg-card-transparency-val",
    "nb-splash-hostbg-blur",
    "nb-splash-hostbg-blur-val",
    "nb-btn-splash-preview-startup",
    "nb-btn-splash-preview-switch",
    "nb-splash-dropzone",
    "nb-splash-file-input",
    "nb-btn-splash-pick",
    "nb-btn-splash-pick-folder",
    "nb-splash-path-input",
    "nb-btn-splash-import-path",
    "nb-btn-splash-wide-open",
    "nb-btn-splash-rescan-folders",
    "nb-btn-splash-clear-all",
    "nb-splash-custom-toolbar",
    "nb-splash-custom-folder-seg",
    "nb-splash-custom-search",
    "nb-splash-gallery",
    "nb-splash-wide-modal",
    "nb-splash-wide-gallery",
    "nb-splash-wide-search",
    "nb-btn-splash-wide-pick-folder",
    "nb-splash-random",
    "nb-splash-fit-seg",
    "nb-splash-duration-seg",
    "nb-splash-dim",
    "nb-splash-blur"
  ]) {
    assert.ok(html.includes(id), `index.html missing ${id}`);
    assert.ok(appJs.includes(id), `app.js missing ${id}`);
  }

  assert.ok(!html.includes("nb-splash-cat-seg") && !html.includes("nb-splash-builtin-search"), "index.html must remove obsolete 200-wallpaper category/search controls");
  assert.ok(!html.includes("最多 20 张") && !html.includes("0 / 20"), "index.html must remove old 20-wallpaper cap copy");
  assert.ok(cJs.includes("builtin_genshin_yelan") && !cJs.includes("builtin_honkai_elysia"), "custom.js default fallback must point to builtin_genshin_yelan");
  assert.ok(cJs.includes("slimWallpapers") && cJs.includes("builtinsSlim"), "custom.js must persist slim wallpapers + builtins in localStorage");
  assert.ok(html.includes('id="nb-splash-hostbg-blur-wrap"') && !html.includes('id="nb-splash-hostbg-blur-wrap" style="display:none;"'), "blur slider wrap must stay visible by default");
  assert.ok(!html.includes("nb-splash-hostbg-mode-seg"), "index.html must remove tint/wallpaper mode switcher");
  assert.ok(!html.includes("nb-splash-hostbg-color"), "index.html must remove hostbg color picker");
  assert.ok(styles.includes(".nb-splash-dropzone") && styles.includes(".nb-shell.is-wide-gallery") && styles.includes(".nb-modal.nb-modal-splash-wide"), "styles.css missing splash wide gallery styles");
  assert.ok(!styles.includes(".nb-splash-cat-seg") && !styles.includes(".nb-splash-builtin-search"), "styles.css must remove obsolete 200-wallpaper category/search rules");
  assert.ok(cCss.includes("#nb-gravity-splash-root"), "custom.css missing splash overlay styles");
  assert.ok(cCss.includes("prefers-reduced-motion: reduce"), "custom.css missing reduced-motion fallback");
  assert.ok(cJs.includes('"nb-gravity-splash-root"'), "custom.js teardown must remove splash overlay");
  assert.ok(cJs.includes('"nb-gravity-host-bg"'), "custom.js teardown must remove host background layer");
  assert.ok(cJs.includes("data-nb-host-bg"), "custom.js must manage data-nb-host-bg attribute");
  assert.ok(cCss.includes("#nb-gravity-host-bg"), "custom.css missing host background layer styles");
  assert.ok(!cCss.includes('data-nb-host-bg="tint"'), "custom.css must remove unused tint mode");
  assert.ok(cCss.includes('data-nb-host-bg="wallpaper"'), "custom.css missing wallpaper mode");
  assert.ok(cCss.includes('html[data-ag-color-scheme="dark"][data-nb-host-bg="wallpaper"][data-nb-host-bg] body'), "wallpaper mode must override body vars");
  assert.ok(cCss.includes("--shell-canvas: transparent !important;") && cCss.includes("--color-sidebar:"), "wallpaper mode must clear shell-canvas and color-sidebar");
  assert.ok(cCss.includes("position: static !important;") && cCss.includes("isolation: auto !important;"), "wallpaper mode must keep body non-stacking so z-index:-1 shows above html bg");
  assert.ok(styles.includes("#nb-dash-host-bg") && styles.includes("z-index: 0;") && styles.includes('html[data-nb-dash-bg="wallpaper"] .nb-shell') && appJs.includes("applyDashboardHostBgPreview"), "dashboard must mirror host background preview with proper stacking");
  assert.ok(cCss.includes("sidecar-iframe-slot") && cCss.includes("gravity-hub/dashboard") && cCss.includes("color-scheme: dark !important;") && cCss.includes("color-scheme: light !important;"), "custom.css must make Gravity Hub iframe transparent and align color-scheme");
  assert.ok(cJs.includes("nb-host-bg-live") && cJs.includes("nb-host-bg-scheme") && cJs.includes("__ag_host_bg_msg_handler"), "custom.js must handle Gravity Hub live background sync and cleanup message handler");
  assert.ok(styles.includes('html[data-nb-dash-bg="passthrough"]'), "styles.css must define passthrough transparent mode for embedded Gravity Hub");
  assert.ok(appJs.includes("isEmbeddedInHost") && appJs.includes('"passthrough"') && appJs.includes("nb-host-bg-live"), "app.js must switch to passthrough mode inside host iframe and emit live updates");
  assert.ok(cCss.includes("--nb-popup-bg: #14161f !important;") && cCss.includes("--nb-composer-bg: #161822 !important;") && cCss.includes("--nb-popup-bg: #f8fafe !important;"), "wallpaper mode must keep popup and composer backgrounds opaque to block conic-gradient bleed");
  assert.ok(cCss.includes("--nb-chat-reply-bg: rgba(14, 16, 24, var(--nb-host-card-alpha, 0.44));") && cCss.includes("--nb-chat-reply-bg: rgba(255, 255, 255, var(--nb-host-card-alpha-light, 0.54));"), "wallpaper mode must override Section 15 chat reply backgrounds to dynamic translucent glass");
  assert.ok(cCss.includes('[data-nb-sb-role="conv-actions"], [data-nb-sb-role="conv-time"], [class*="bg-sidebar"]') && cCss.includes("overflow: hidden !important;"), "wallpaper mode must unify sidebar conv rows and clear nested now/action backgrounds without :has() storms");
  assert.ok(cJs.includes("nb-dash-force-reload") && appJs.includes("nb-dash-force-reload") && cJs.includes("cardTransparency") && appJs.includes("cardTransparency"), "host and hub must sync cardTransparency and support force-reload on suite update");
  assert.ok(styles.includes(".nb-form-row.nb-splash-hostbg-row:first-of-type"), "styles.css must protect hostbg-row border and padding from .nb-form-row:first-of-type");
  assert.match(styles, /\.nb-splash-gallery\.is-many\s*\{[^}]*overscroll-behavior:\s*contain;/s, "styles.css must contain overscroll inside .nb-splash-gallery.is-many");
  assert.ok(appJs.includes("bindGalleryWheelContain") && appJs.includes("{ passive: false }"), "app.js must block wheel scroll chaining out of custom & wide wallpaper galleries");
  assert.ok(cCss.includes('[data-nb-sb-role="section-header"],\nhtml[data-nb-host-bg="wallpaper"][data-nb-host-bg] [data-nb-sidebar="1"] [data-nb-sb-role="account-footer"]'), "wallpaper mode must keep section-header and account-footer transparent");
  assert.match(cCss, /\.nb-glow-ring-rotor\s*\{[^}]*linear\s+infinite/s, "composer glow ring rotor must rotate smoothly with linear timing");
  assert.match(cCss, /\[data-mention-menu\]\[data-mention-menu\]\[data-mention-menu\]\s*\{[^}]*--nb-popup-bg[^}]*linear\s+infinite/s, "slash menu must use opaque --nb-popup-bg and smooth linear rotation");
  assert.ok(cCss.includes('[data-nb-sb-role="section-trigger"]') && cJs.includes('"section-trigger"') && cJs.includes("ownerBtn"), "sidebar section dropdown trigger must be separated from section-action and styled cleanly");
  assert.ok(!cJs.includes("renderEdgeGlowCanvas"), "custom.js must remove stiff Sobel black-and-white canvas delay");
  assert.ok(cJs.includes("nb-splash-light-veil"), "custom.js missing nb-splash-light-veil sweep layer");
  assert.ok(cCss.includes("nbSplashKenBurnsFloat"), "custom.css missing continuous nbSplashKenBurnsFloat");
  assert.ok(cCss.includes('data-style="starlight"'), "custom.css missing starlight mode");
  assert.ok(cJs.includes("window.__ag_splash_trigger"), "custom.js missing __ag_splash_trigger");
  assert.ok(cJs.includes("window.__ag_splash_sync_config"), "custom.js missing __ag_splash_sync_config");
  assert.ok(mainJs.includes("splashBootstrap:"), "main.mjs missing splashBootstrap payload");
  assert.ok(mainJs.includes("splashBootstrap:e.splashBootstrap||null"), "main.mjs Pt() must forward splashBootstrap to __AG_PATCH_CTX__");
  assert.ok(cJs.includes("maybeRunBootSplash"), "custom.js must use maybeRunBootSplash for cold boot & async fallback");
  assert.ok(mainJs.includes("syncHostSplashConfig"), "main.mjs missing syncHostSplashConfig");
  assert.ok(mainJs.includes("pushHostSplashEvent"), "main.mjs missing pushHostSplashEvent");
  assert.ok(mainJs.includes("notifySplashAccountSwitch"), "main.mjs missing notifySplashAccountSwitch");

  // 启动器与 Dock / Windows 快捷方式契约校验
  const macSh = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  const macUnSh = fs.readFileSync(path.resolve("uninstall-mac.sh"), "utf8");
  const winPsBuf = fs.readFileSync(path.resolve("install-win.ps1"));
  const winPs = winPsBuf.toString("utf8");
  const winUnPs = fs.readFileSync(path.resolve("uninstall-win.ps1"), "utf8");

  assert.ok(macSh.includes("ensure_mac_gravity_launcher"), "install-mac.sh missing ensure_mac_gravity_launcher");
  assert.ok(macSh.includes("restore_mac_dock_if_replaced"), "install-mac.sh missing restore_mac_dock_if_replaced");
  assert.ok(!macSh.includes("sync_mac_dock_to_gravity"), "install-mac.sh must not replace Dock with Antigravity Gravity.app");
  assert.ok(!macSh.includes('rm -rf "$LAUNCHER"'), "install-mac.sh must update launcher in-place to preserve Dock inode");
  assert.ok(!macSh.includes("/usr/bin/python3"), "install-mac.sh must not depend on /usr/bin/python3");
  assert.ok(macUnSh.includes("restore_mac_dock_to_native"), "uninstall-mac.sh missing restore_mac_dock_to_native");
  assert.deepEqual([...winPsBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "install-win.ps1 must keep UTF-8 BOM");
  assert.ok(!winPs.includes("csc.exe"), "install-win.ps1 must not compile Antigravity Gravity.exe wrapper");
  assert.ok(winPs.includes("Antigravity Gravity\\.exe"), "install-win.ps1 must restore legacy Antigravity Gravity.exe shortcuts");
  assert.ok(winPs.includes("--remote-debugging-port=0"), "install-win.ps1 must keep --remote-debugging-port=0 on native Antigravity.exe");
  assert.ok(winPs.includes("User Pinned\\TaskBar"), "install-win.ps1 must scan taskbar shortcuts");
  assert.ok(winUnPs.includes("Antigravity Gravity"), "uninstall-win.ps1 must restore shortcuts from Antigravity Gravity.exe");
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.ok(!extSrc.includes("syncLauncherShortcutsAfterUpdate"), "suite-extensions.mjs must not replace Dock/shortcuts during hot update");
  assert.ok(html.includes('data-duration="5000" class="active"'), "index.html default duration should be 5000ms");
  assert.ok(html.includes('data-duration="8000"'), "index.html should support 8000ms option");
});
