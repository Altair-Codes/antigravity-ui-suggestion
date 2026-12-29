import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  decodeStepCreatedAtMs,
  inspectConversationDbState,
  scanConversationsForAutoResume,
  initSuiteExtensions
} from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

function encodeVarint(val) {
  let v = BigInt(val);
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function encodeMetadataTimestampMs(ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = Math.floor((ms % 1000) * 1e6);
  const inner = Buffer.concat([
    Buffer.from([0x08]),
    encodeVarint(sec),
    Buffer.from([0x10]),
    encodeVarint(nanos)
  ]);
  return Buffer.concat([Buffer.from([0x0a]), encodeVarint(inner.length), inner]);
}

function createConvDb(dir, uuid, steps) {
  const dbPath = path.join(dir, `${uuid}.db`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE steps (
        idx INTEGER PRIMARY KEY,
        step_type INTEGER NOT NULL,
        status INTEGER NOT NULL,
        has_subtrajectory NUMERIC NOT NULL DEFAULT 0,
        metadata BLOB,
        error_details BLOB,
        permissions BLOB,
        task_details BLOB,
        render_info BLOB,
        step_payload BLOB,
        step_format INTEGER DEFAULT 0
      );
    `);
    const ins = db.prepare(
      "INSERT INTO steps (idx, step_type, status, metadata, error_details, step_payload) VALUES (?, ?, ?, ?, ?, ?)"
    );
    for (const s of steps) {
      ins.run(
        s.idx,
        s.step_type,
        s.status,
        s.tsMs ? encodeMetadataTimestampMs(s.tsMs) : Buffer.alloc(0),
        s.errorText ? Buffer.from(s.errorText, "utf8") : Buffer.alloc(0),
        s.payloadText ? Buffer.from(s.payloadText, "utf8") : Buffer.alloc(0)
      );
    }
  } finally {
    db.close();
  }
  return dbPath;
}

function appendStepToDb(dbPath, s) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "INSERT INTO steps (idx, step_type, status, metadata, error_details, step_payload) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(
      s.idx,
      s.step_type,
      s.status,
      s.tsMs ? encodeMetadataTimestampMs(s.tsMs) : Buffer.alloc(0),
      s.errorText ? Buffer.from(s.errorText, "utf8") : Buffer.alloc(0),
      s.payloadText ? Buffer.from(s.payloadText, "utf8") : Buffer.alloc(0)
    );
  } finally {
    db.close();
  }
}

test("decodeStepCreatedAtMs accurately decodes protobuf field 1 Timestamp", () => {
  const expected = 1798428174012;
  const buf = encodeMetadataTimestampMs(expected);
  assert.equal(decodeStepCreatedAtMs(buf), expected);
  assert.equal(decodeStepCreatedAtMs(Buffer.alloc(0)), 0);
  assert.equal(decodeStepCreatedAtMs(null), 0);
});

test("scanConversationsForAutoResume detects multi-project quota stops and skips already-resumed, running, and stale chats", () => {
  const convDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-scan-"));
  const now = Date.now();
  const cid1 = "11111111-1111-4111-8111-111111111111";
  const cid2 = "22222222-2222-4222-8222-222222222222";
  const cid3 = "33333333-3333-4333-8333-333333333333";
  const cidResumed = "44444444-4444-4444-8444-444444444444";
  const cidRunning = "55555555-5555-4555-8555-555555555555";
  const cidOld = "66666666-6666-4666-8666-666666666666";

  try {
    // 3 并发因额度耗尽停止的会话（覆盖 Gemini / 5h 第三方 / 429 RESOURCE_EXHAUSTED）
    createConvDb(convDir, cid1, [
      { idx: 1, step_type: 14, status: 3, tsMs: now - 40000, payloadText: "做大屏" },
      { idx: 2, step_type: 17, status: 3, tsMs: now - 15000, payloadText: "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 3h55m2s." }
    ]);
    createConvDb(convDir, cid2, [
      { idx: 1, step_type: 14, status: 3, tsMs: now - 35000, payloadText: "修接口" },
      { idx: 2, step_type: 17, status: 3, tsMs: now - 10000, payloadText: "5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset." }
    ]);
    createConvDb(convDir, cid3, [
      { idx: 1, step_type: 14, status: 3, tsMs: now - 30000, payloadText: "跑测试" },
      { idx: 2, step_type: 15, status: 7, tsMs: now - 5000, errorText: "HTTP 429 RESOURCE_EXHAUSTED quota exceeded" }
    ]);
    // 已手动继续的会话（step_type=17 之后已有新的用户输入 step_type=14）
    createConvDb(convDir, cidResumed, [
      { idx: 1, step_type: 17, status: 3, tsMs: now - 25000, payloadText: "Individual quota reached." },
      { idx: 2, step_type: 14, status: 3, tsMs: now - 5000, payloadText: "继续" }
    ]);
    // 正在执行中的会话（status=8）
    const runningPath = createConvDb(convDir, cidRunning, [
      { idx: 1, step_type: 14, status: 3, tsMs: now - 20000, payloadText: "生成报告" },
      { idx: 2, step_type: 15, status: 8, tsMs: now - 2000, payloadText: "thinking..." }
    ]);
    // 超出 20 分钟回看窗口的历史额度报错
    createConvDb(convDir, cidOld, [
      { idx: 1, step_type: 17, status: 3, tsMs: now - 45 * 60 * 1000, payloadText: "Individual quota reached." }
    ]);

    const res1 = scanConversationsForAutoResume({
      conversationsDir: convDir,
      switchAt: now,
      lookbackMs: 20 * 60 * 1000,
      DatabaseSync
    });
    const stoppedIds = res1.stoppedItems.map((x) => x.cascadeId).sort();
    assert.deepEqual(stoppedIds, [cid1, cid2, cid3].sort());
    assert.deepEqual(res1.runningItems.map((x) => x.cascadeId), [cidRunning]);

    // 切号/重载导致原本正在运行的 cidRunning 被中断取消（status=6），二次扫描应识别为 switch_interrupted
    appendStepToDb(runningPath, { idx: 3, step_type: 15, status: 6, tsMs: now + 1000, payloadText: "cancelled" });
    const preMap = new Map([[cidRunning, { cascadeId: cidRunning, lastStepIdx: 2 }]]);
    const res2 = scanConversationsForAutoResume({
      conversationsDir: convDir,
      switchAt: now,
      lookbackMs: 20 * 60 * 1000,
      preSwitchRunningMap: preMap,
      DatabaseSync
    });
    const hitRunning = res2.stoppedItems.find((x) => x.cascadeId === cidRunning);
    assert.ok(hitRunning, "切号前正在运行但被重载中断的会话也应纳入续跑队列");
    assert.equal(hitRunning.reason, "switch_interrupted");

    const stResumed = inspectConversationDbState(path.join(convDir, `${cidResumed}.db`), { DatabaseSync });
    assert.equal(stResumed.stoppedByQuota, false);
  } finally {
    fs.rmSync(convDir, { recursive: true, force: true });
  }
});

test("end-to-end auto-switch auto-resume lifecycle: wait adoption, post-reload merge, atomic claim, and summary persistence", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-e2e-data-"));
  const convDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-e2e-conv-"));
  const now = Date.now();

  const cid1 = "aaaaaaaa-1111-4111-8111-111111111111"; // 用户当前所在会话（应排在队列末尾）
  const cid2 = "bbbbbbbb-2222-4222-8222-222222222222"; // 后台因额度停止的会话
  const cid3 = "cccccccc-3333-4333-8333-333333333333"; // 切号前已停、但重载前用户手动续跑了
  const cid4 = "dddddddd-4444-4444-8444-444444444444"; // 切号前在运行、重载时中断、claim 前又被用户手动启动

  createConvDb(convDir, cid1, [
    { idx: 10, step_type: 17, status: 3, tsMs: now - 3000, payloadText: "Individual quota reached. Resets in 3h." }
  ]);
  createConvDb(convDir, cid2, [
    { idx: 20, step_type: 17, status: 3, tsMs: now - 8000, payloadText: "5-hour third-party usage limit reached." }
  ]);
  const cid3Path = createConvDb(convDir, cid3, [
    { idx: 30, step_type: 17, status: 3, tsMs: now - 12000, payloadText: "Individual quota reached." }
  ]);
  const cid4Path = createConvDb(convDir, cid4, [
    { idx: 40, step_type: 15, status: 8, tsMs: now - 1000, payloadText: "streaming..." }
  ]);

  let activeEmail = "acctA@gmail.com";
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
      activeEmail = email;
      return { success: true, email };
    }
  };

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault,
    conversationsDir: convDir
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

    // 记录当前停留会话为 cid1
    await callBridge("/api/suite-last-route", {
      method: "POST",
      body: JSON.stringify({ route: `/c/${cid1}`, title: "当前会话" })
    });

    // 启用自动切号与自定义续跑指令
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
        reloadWindow: false,
        autoResumeStopped: true,
        autoResumePrompt: "继续推进未完成任务"
      })
    });

    const mkQuota = (email, fiveH, ts) => ({
      email,
      now: ts,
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
    const q1 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 0, t0)) });
    assert.equal(q1.autoSwitch.reason, "confirming_1_of_2");

    const q2 = await callBridge("/api/suite-quota", { method: "POST", body: JSON.stringify(mkQuota("acctA@gmail.com", 0, t0 + 16000)) });
    assert.equal(q2.autoSwitch.triggered, true);
    assert.equal(q2.autoSwitch.toEmail, "acctB@gmail.com");
    assert.equal(q2.autoSwitch.autoResumePlannedCount, 3);

    // 账号尚未切换完成（LS 仍回报旧账号 acctA）时不得提前发送
    const waitRes = await callBridge("/api/suite-auto-switch/resume?email=acctA%40gmail.com", { method: "GET" });
    assert.equal(waitRes.ok, true);
    assert.equal(waitRes.ready, false);
    assert.equal(waitRes.waiting, true);
    assert.equal(waitRes.reason, "still_on_old_account");

    // 模拟重载期间变化：cid3 已被用户手动继续；cid4 因切号被中断取消
    appendStepToDb(cid3Path, { idx: 31, step_type: 14, status: 3, tsMs: Date.now(), payloadText: "我自己继续了" });
    appendStepToDb(cid4Path, { idx: 41, step_type: 15, status: 6, tsMs: Date.now(), payloadText: "cancelled" });

    // 新账号 acctB 就绪后首次查询：触发二次扫描，自动合并 cid4、自动跳过 cid3，并将原会话 cid1 排至末尾
    const readyRes = await callBridge("/api/suite-auto-switch/resume?email=acctB%40gmail.com", { method: "GET" });
    assert.equal(readyRes.ok, true);
    assert.equal(readyRes.ready, true);
    assert.equal(readyRes.plan.prompt, "继续推进未完成任务");
    const items = readyRes.plan.items;
    assert.equal(items.length, 4);
    assert.equal(items[items.length - 1].cascadeId, cid1, "用户原停留会话应排在最后");
    const item3 = items.find((x) => x.cascadeId === cid3);
    assert.equal(item3.status, "skipped");
    assert.equal(item3.resultNote, "already_resumed");
    const item4 = items.find((x) => x.cascadeId === cid4);
    assert.equal(item4.status, "pending");
    assert.equal(item4.reason, "switch_interrupted");

    const planId = readyRes.plan.planId;

    // 原子 claim：窗口 1 认领 cid2 成功，窗口 2 并发认领 cid2 被拒绝（防双发）
    const claim2A = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "claim", planId, cascadeId: cid2, windowId: "win-1" })
    });
    assert.equal(claim2A.claimed, true);
    assert.equal(claim2A.prompt, "继续推进未完成任务");

    const claim2B = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "claim", planId, cascadeId: cid2, windowId: "win-2" })
    });
    assert.equal(claim2B.claimed, false);
    assert.equal(claim2B.reason, "item_claimed");

    // 模拟 claim cid4 前它又开始运行（status=8），二次检查应自动跳过
    appendStepToDb(cid4Path, { idx: 42, step_type: 15, status: 8, tsMs: Date.now(), payloadText: "running again" });
    const claim4 = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "claim", planId, cascadeId: cid4, windowId: "win-1" })
    });
    assert.equal(claim4.claimed, false);
    assert.equal(claim4.reason, "already_running");

    // 完成 cid2，再认领并完成 cid1
    const done2 = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "complete", planId, cascadeId: cid2, windowId: "win-1", status: "sent", resultNote: "submitted" })
    });
    assert.equal(done2.ok, true);
    assert.equal(done2.allDone, false);

    const claim1 = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "claim", planId, cascadeId: cid1, windowId: "win-1" })
    });
    assert.equal(claim1.claimed, true);

    const done1 = await callBridge("/api/suite-auto-switch/resume", {
      method: "POST",
      body: JSON.stringify({ action: "complete", planId, cascadeId: cid1, windowId: "win-1", status: "sent", resultNote: "submitted" })
    });
    assert.equal(done1.ok, true);
    assert.equal(done1.allDone, true);
    assert.equal(done1.summary.sent, 2);
    assert.equal(done1.summary.skipped, 2);
    assert.equal(done1.summary.total, 4);

    // 全部完成后：activeAutoResume 为 null，lastAutoResume 持久化在 /api/suite-auto-switch 中
    const asState = await callBridge("/api/suite-auto-switch", { method: "GET" });
    assert.equal(asState.activeAutoResume, null);
    assert.equal(asState.lastAutoResume.sent, 2);
    assert.equal(asState.lastAutoResume.skipped, 2);
    assert.equal(asState.lastAutoResume.total, 4);
  } finally {
    try { ext.closeBridge(); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(convDir, { recursive: true, force: true });
  }
});

test("autoResumeStopped=false skips plan creation and manual account switch aborts pending auto-resume plan", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-optout-data-"));
  const convDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-optout-conv-"));
  const cid = "eeeeeeee-5555-4555-8555-555555555555";
  createConvDb(convDir, cid, [
    { idx: 5, step_type: 17, status: 3, tsMs: Date.now() - 4000, payloadText: "Individual quota reached." }
  ]);

  let activeEmail = "acctA@gmail.com";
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
      activeEmail = email;
      return { success: true, email };
    }
  };

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault,
    conversationsDir: convDir
  });

  try {
    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const callBridge = (p, opts = {}) =>
      fetch(`${bridge.origin}${p}`, {
        ...opts,
        headers: { "X-Suite-Token": bridge.token, "Content-Type": "application/json", ...(opts.headers || {}) }
      }).then((r) => r.json());

    // 1) 关闭 autoResumeStopped 时不创建续跑计划
    await callBridge("/api/suite-auto-switch", {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        poolKey: "gemini-weekly",
        weeklyEnabled: true,
        thresholdPct: 10,
        fiveHourEnabled: true,
        fiveHourThresholdPct: 10,
        cooldownMinutes: 1,
        reloadWindow: false,
        autoResumeStopped: false
      })
    });
    const t0 = Date.now();
    await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: t0,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 0, fiveHourPct: 0 }]
      })
    });
    const sw1 = await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: t0 + 16000,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 0, fiveHourPct: 0 }]
      })
    });
    assert.equal(sw1.autoSwitch.triggered, true);
    assert.equal(sw1.autoSwitch.autoResumePlannedCount, 0);
    const noPlan = await callBridge("/api/suite-auto-switch/resume?email=acctB%40gmail.com", { method: "GET" });
    assert.equal(noPlan.ready, false);
    assert.equal(noPlan.plan, null);

    // 2) 开启 autoResumeStopped 后触发切号，但中途手动切到另一个账号 acctC，应立即中止待续跑计划
    await callBridge("/api/suite-auto-switch", {
      method: "POST",
      body: JSON.stringify({ autoResumeStopped: true })
    });
    const t1 = t0 + 90000;
    await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctB@gmail.com",
        now: t1,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 0, fiveHourPct: 0 }]
      })
    });
    const sw2 = await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctB@gmail.com",
        now: t1 + 16000,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 0, fiveHourPct: 0 }]
      })
    });
    assert.equal(sw2.autoSwitch.triggered, true);
    assert.equal(sw2.autoSwitch.autoResumePlannedCount, 1);

    ext.notifyManualAccountSwitch("acctA@gmail.com", "acctB@gmail.com");
    const afterAbort = await callBridge("/api/suite-auto-switch/resume?email=acctC%40gmail.com", { method: "GET" });
    assert.equal(afterAbort.ready, false);
    assert.equal(afterAbort.plan, null);
  } finally {
    try { ext.closeBridge(); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(convDir, { recursive: true, force: true });
  }
});

test("host custom.js and Gravity Hub dashboard UI wire auto-resume controls and keep mirrors byte-identical", () => {
  const customJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
  const mirrorCustomJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
  assert.equal(customJs, mirrorCustomJs, "custom.js 镜像必须字节一致");

  assert.match(customJs, /async function navigateToConversationForResume\(/);
  assert.match(customJs, /async function sendResumePromptToActiveComposer\(/);
  assert.match(customJs, /async function checkAndRunAutoResume\(/);
  assert.match(customJs, /\/api\/suite-auto-switch\/resume/);
  assert.match(customJs, /window\.__NB_QUOTA_UI__\.checkAndRunAutoResume = checkAndRunAutoResume;/);
  // 确认 checkAndRunAutoResume 在 document.hidden 提前返回之前执行，确保后台窗口也能自动续跑
  const tickIdx = customJs.indexOf("window.__ag_suite_host_tick_fn = () => {");
  const resumeCallIdx = customJs.indexOf("window.__NB_QUOTA_UI__?.checkAndRunAutoResume?.();", tickIdx);
  const hiddenReturnIdx = customJs.indexOf("if (document.hidden) return;", tickIdx);
  assert.ok(tickIdx > 0 && resumeCallIdx > tickIdx && resumeCallIdx < hiddenReturnIdx, "切号续跑轮询应在 document.hidden 短路之前执行");

  const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
  assert.match(html, /id="nb-as-auto-resume"/);
  assert.match(html, /id="nb-as-resume-prompt"/);

  const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  assert.match(appJs, /autoResumeStopped/);
  assert.match(appJs, /autoResumePrompt/);
  assert.match(appJs, /activeAutoResume/);
  assert.match(appJs, /lastAutoResume/);
  assert.match(appJs, /nb-as-auto-resume/);
  assert.match(appJs, /nb-as-resume-prompt/);

  const css = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
  assert.match(css, /\.nb-as-resume-row\b/);
  assert.match(css, /\.nb-as-resume-input\b/);
});

test("auto-resume captures active tool-gap unclosed turns (step_type=132 status=3) interrupted by auto-switch and skips cleanly completed or stale chats", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-unclosed-data-"));
  const convDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-autoresume-unclosed-conv-"));
  const now = Date.now();

  // 真实 16:32 场景复现：两个并行项目在工具调用刚完成(step_type=132, status=3)、模型正在思考下一轮回复时被切号重载截断
  const cidToolGapA = "1111aaaa-1111-4111-8111-111111111111";
  const cidToolGapB = "2222bbbb-2222-4222-8222-222222222222";
  // 切号前排队中的并行工具(status=1)，重载后自己跑完生成 step_type=15 status=3 -> 必须安全跳过
  const cidSelfCompleted = "3333cccc-3333-4333-8333-333333333333";
  // 正常完成并处于空闲的会话(step_type=15, status=3) -> 绝不能误触发
  const cidCleanIdle = "4444dddd-4444-4444-8444-444444444444";
  // 10 分钟前未闭合的旧会话（超出 5 分钟活跃窗口）-> 绝不能误触发
  const cidStaleUnclosed = "5555eeee-5555-4555-8555-555555555555";

  createConvDb(convDir, cidToolGapA, [
    { idx: 11, step_type: 15, status: 3, tsMs: now - 10000, payloadText: "calling tools" },
    { idx: 12, step_type: 132, status: 3, tsMs: now - 3000, payloadText: "read_file done" },
    { idx: 13, step_type: 132, status: 3, tsMs: now - 3000, payloadText: "run_command done" }
  ]);
  createConvDb(convDir, cidToolGapB, [
    { idx: 2715, step_type: 132, status: 7, tsMs: now - 80000, errorText: "edit_file mismatch" },
    { idx: 2716, step_type: 132, status: 3, tsMs: now - 51000, payloadText: "edit_file ok" }
  ]);
  const selfCompletedPath = createConvDb(convDir, cidSelfCompleted, [
    { idx: 50, step_type: 132, status: 1, tsMs: now - 2000, payloadText: "queued tool" }
  ]);
  createConvDb(convDir, cidCleanIdle, [
    { idx: 188, step_type: 132, status: 3, tsMs: now - 50000, payloadText: "schedule done" },
    { idx: 189, step_type: 15, status: 3, tsMs: now - 49000, payloadText: "all done, waiting" }
  ]);
  createConvDb(convDir, cidStaleUnclosed, [
    { idx: 9, step_type: 132, status: 3, tsMs: now - 12 * 60 * 1000, payloadText: "old abandoned tool" }
  ]);

  // 确认 status=1 被识别为 isRunning，step_type=132 status=3 被识别为 isUnclosedTurn
  const stQueued = inspectConversationDbState(selfCompletedPath, { DatabaseSync });
  assert.equal(stQueued.isRunning, true, "status=1 queued tool must count as isRunning");
  const stGap = inspectConversationDbState(path.join(convDir, `${cidToolGapA}.db`), { DatabaseSync });
  assert.equal(stGap.isUnclosedTurn, true, "trailing step_type=132 status=3 must count as isUnclosedTurn");
  const stIdle = inspectConversationDbState(path.join(convDir, `${cidCleanIdle}.db`), { DatabaseSync });
  assert.equal(stIdle.isUnclosedTurn, false, "trailing step_type=15 status=3 must NOT be unclosed");

  let activeEmail = "acctA@gmail.com";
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
      activeEmail = email;
      return { success: true, email };
    }
  };

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    accountVault,
    conversationsDir: convDir
  });

  try {
    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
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
        weeklyEnabled: false,
        fiveHourEnabled: true,
        fiveHourThresholdPct: 7,
        cooldownMinutes: 10,
        reloadWindow: false,
        autoResumeStopped: true
      })
    });

    const t0 = Date.now();
    await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: t0,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 48, fiveHourPct: 3 }]
      })
    });
    const sw = await callBridge("/api/suite-quota", {
      method: "POST",
      body: JSON.stringify({
        email: "acctA@gmail.com",
        now: t0 + 16000,
        agentBusy: false,
        groups: [{ key: "gemini-weekly", weeklyBucketId: "gemini-weekly", label: "Gemini 核心池", weeklyPct: 48, fiveHourPct: 3 }]
      })
    });
    assert.equal(sw.autoSwitch.triggered, true);

    // 模拟 cidSelfCompleted 在切号后自行完成了最终答复 step_type=15 status=3
    appendStepToDb(selfCompletedPath, { idx: 51, step_type: 15, status: 3, tsMs: Date.now(), payloadText: "completed cleanly" });

    // 新账号 acctB 采纳后：精确捕获 cidToolGapA 与 cidToolGapB，绝不误触 cidSelfCompleted / cidCleanIdle / cidStaleUnclosed
    const ready = await callBridge("/api/suite-auto-switch/resume?email=acctB%40gmail.com", { method: "GET" });
    assert.equal(ready.ok, true);
    assert.equal(ready.ready, true);
    const ids = ready.plan.items.map((x) => x.cascadeId).sort();
    assert.deepEqual(ids, [cidToolGapA, cidToolGapB].sort(), "must auto-resume both tool-gap interrupted sessions and exclude idle/completed/stale chats");
    assert.ok(ready.plan.items.every((x) => x.reason === "switch_interrupted"));
  } finally {
    try { ext.closeBridge(); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(convDir, { recursive: true, force: true });
  }
});
