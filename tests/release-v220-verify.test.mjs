import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHistoryIndex } from "../plugins/gravity-hub/sidecars/dashboard/history-index.mjs";
import { initSuiteExtensions } from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ag-v220-verify-"));
  const dataDir = path.join(root, "data");
  const appDataDir = path.join(root, "appData");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(appDataDir, { recursive: true });
  return { root, dataDir, appDataDir };
}

function appendTurnRecords(streamOrPath, turnStart, turnEnd, isStream = true) {
  const writeLine = (obj) => {
    const line = JSON.stringify(obj) + "\n";
    if (isStream) streamOrPath.write(line);
    else fs.appendFileSync(streamOrPath, line, "utf8");
  };
  for (let i = turnStart; i <= turnEnd; i++) {
    const topic =
      i % 200 === 0
        ? "跨月配额重置口径确认"
        : i % 150 === 0
        ? "排查 SQLITE_BUSY 与 HTTP 403 报错"
        : i % 120 === 0
        ? "优化 prefixCacheHitRate 前缀缓存命中率"
        : `常规模块重构与单测校验 第${i}轮`;
    writeLine({
      step_index: (i - 1) * 3,
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-11-27T05:00:00Z",
      content: `${topic} src/module_${i % 80}.mjs`
    });
    writeLine({
      step_index: (i - 1) * 3 + 1,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-11-27T05:00:02Z",
      input_tokens: 4500,
      cache_read_tokens: 40500,
      output_tokens: 180,
      thinking: `INTERNAL_THOUGHT_ONLY_${i}`,
      tool_calls: [{ name: "read_file", args: { Path: `/repo/src/module_${i % 80}.mjs` } }]
    });
    writeLine({
      step_index: (i - 1) * 3 + 2,
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-11-27T05:00:03Z",
      content: `Showing lines 1-60 of 180`
    });
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Math.round(sorted[idx] * 100) / 100;
}

test("v2.2.0 Stress Benchmark: 10,000 turns + 500 incremental append + 100 queries + 30 slice details", async () => {
  const { root, dataDir, appDataDir } = makeTempEnv();
  const convId = "conv-stress-10k-500";
  try {
    const logDir = path.join(appDataDir, "brain", convId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const tPath = path.join(logDir, "transcript.jsonl");
    const ws = fs.createWriteStream(tPath, { encoding: "utf8" });
    appendTurnRecords(ws, 1, 10000, true);
    ws.end();
    await new Promise((resolve, reject) => {
      ws.on("finish", resolve);
      ws.on("error", reject);
    });

    const idx = createHistoryIndex({ dataDir, appDataDir });
    const t0 = performance.now();
    const sInit = idx.syncConversation(convId);
    const initMs = Math.round((performance.now() - t0) * 100) / 100;
    assert.equal(sInit.turnCount, 10000);

    // 追加 500 轮增量写入，验证非全量重建且 bytesRead 仅占尾部增量
    const totalBefore = fs.statSync(tPath).size;
    appendTurnRecords(tPath, 10001, 10500, false);
    const totalAfter = fs.statSync(tPath).size;
    const expectedDelta = totalAfter - totalBefore;

    const tInc0 = performance.now();
    const sInc = idx.syncConversation(convId);
    const incMs = Math.round((performance.now() - tInc0) * 100) / 100;
    assert.equal(sInc.rebuilt, false);
    assert.equal(sInc.turnCount, 10500);
    assert.equal(sInc.bytesRead, expectedDelta);
    assert.ok(sInc.bytesRead < totalAfter * 0.1, "incremental sync should read <10% of total file");

    // 100 次混合检索压测
    const queries = [
      { q: "跨月", type: "all" },
      { q: "缓存", type: "all" },
      { q: "配额重置", type: "user_confirm" },
      { q: "SQLITE_BUSY", type: "all" },
      { q: "403", type: "all" },
      { q: "prefixCacheHitRate", type: "all" },
      { q: "module_15.mjs", type: "tool_verified" },
      { q: "重构", type: "all" },
      { q: "命中率", type: "all" },
      { q: "src/module_42.mjs", type: "all" }
    ];
    const searchLatencies = [];
    for (let i = 0; i < 100; i++) {
      const item = queries[i % queries.length];
      const r = idx.searchTurns({ conversationId: convId, query: item.q, evidenceType: item.type, limit: 50 });
      assert.ok(r.ok && r.items.length > 0, `expected hits for ${item.q}`);
      searchLatencies.push(r.elapsedMs);
    }
    searchLatencies.sort((a, b) => a - b);

    // 30 次跨首/中/尾轮次的按字节偏移切片展开压测
    const detailLatencies = [];
    const targetTurns = [1, 250, 1500, 3600, 5200, 7800, 9999, 10200, 10499, 10500];
    for (let i = 0; i < 30; i++) {
      const ti = targetTurns[i % targetTurns.length];
      const td0 = performance.now();
      const det = idx.getTurnDetail({ conversationId: convId, turnIndex: ti });
      const elapsed = performance.now() - td0;
      assert.equal(det.ok, true);
      assert.equal(det.turn.turnIndex, ti);
      detailLatencies.push(elapsed);
    }
    detailLatencies.sort((a, b) => a - b);

    const report = {
      init10kMs: initMs,
      inc500Ms: incMs,
      incBytesRead: sInc.bytesRead,
      searchP50Ms: percentile(searchLatencies, 0.5),
      searchP95Ms: percentile(searchLatencies, 0.95),
      searchP99Ms: percentile(searchLatencies, 0.99),
      detailP50Ms: percentile(detailLatencies, 0.5),
      detailP95Ms: percentile(detailLatencies, 0.95)
    };
    console.log("STRESS_REPORT:", JSON.stringify(report));
    assert.ok(report.searchP95Ms <= 200, `search P95 ${report.searchP95Ms}ms > 200ms`);
    assert.ok(report.detailP95Ms <= 15, `detail slice P95 ${report.detailP95Ms}ms > 15ms`);
    idx.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("v2.2.0 Anti-Hallucination Audit: zero false verified claims, drift warnings, and cross-project/account isolation", async () => {
  const { root, dataDir, appDataDir } = makeTempEnv();
  const prevAppDir = process.env.ANTIGRAVITY_APP_DATA_DIR;
  process.env.ANTIGRAVITY_APP_DATA_DIR = appDataDir;

  try {
    const workDir = path.join(root, "repo");
    fs.mkdirSync(workDir, { recursive: true });
    const fUnchanged = path.join(workDir, "stable.mjs");
    const fChanged = path.join(workDir, "edited.mjs");
    const fDeleted = path.join(workDir, "removed.mjs");
    fs.writeFileSync(fUnchanged, "export const a = 1;\n", "utf8");
    fs.writeFileSync(fChanged, "export const b = 1;\n", "utf8");
    fs.writeFileSync(fDeleted, "export const c = 1;\n", "utf8");

    // 构造多项目会话库
    const sdb = new DatabaseSync(path.join(appDataDir, "conversation_summaries.db"));
    sdb.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT,
        last_modified_time TEXT,
        workspace_uris TEXT,
        project_id TEXT,
        killed INTEGER DEFAULT 0
      )
    `);
    const ins = sdb.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, 0)");
    ins.run("conv-audit-main", "主审计会话", "2026-11-27T10:00:00Z", JSON.stringify([`file://${workDir}`]), "audit-p1");
    ins.run("conv-audit-other", "异项目机密", "2026-11-27T09:00:00Z", JSON.stringify(["/other/secret-project"]), "audit-p2");
    sdb.close();

    // 写入 4 种防幻读边界轮次
    const logDir = path.join(appDataDir, "brain", "conv-audit-main", ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      [
        // Turn 1: 工具调用无返回 -> 只能是 tool_called
        JSON.stringify({ step_index: 0, type: "USER_INPUT", created_at: "2026-11-27T09:00:00Z", content: `核对无返回调用 ${fUnchanged}` }),
        JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", created_at: "2026-11-27T09:00:01Z", tool_calls: [{ name: "run_command", args: { CommandLine: "npm test" } }] }),
        // Turn 2: 工具输出被截断 -> 只能是 tool_called
        JSON.stringify({ step_index: 2, type: "USER_INPUT", created_at: "2026-11-27T09:01:00Z", content: `核对截断输出 ${fChanged}` }),
        JSON.stringify({ step_index: 3, type: "PLANNER_RESPONSE", created_at: "2026-11-27T09:01:01Z", tool_calls: [{ name: "run_command", args: { CommandLine: "npm test" } }] }),
        JSON.stringify({ step_index: 4, type: "GENERIC", status: "DONE", created_at: "2026-11-27T09:01:02Z", content: "partial...", truncated_fields: ["content"] }),
        // Turn 3: 工具返回非零退出码 -> 只能是 tool_called
        JSON.stringify({ step_index: 5, type: "USER_INPUT", created_at: "2026-11-27T09:02:00Z", content: `核对失败命令 ${fDeleted}` }),
        JSON.stringify({ step_index: 6, type: "PLANNER_RESPONSE", created_at: "2026-11-27T09:02:01Z", tool_calls: [{ name: "run_command", args: { CommandLine: "node test.mjs" } }] }),
        JSON.stringify({ step_index: 7, type: "GENERIC", status: "DONE", created_at: "2026-11-27T09:02:02Z", content: "Command exited with code 1\nAssertionError" }),
        // Turn 4: 助手口头声称“已修复并验证通过”但无工具调用 -> 只能是 assistant_note
        JSON.stringify({ step_index: 8, type: "USER_INPUT", created_at: "2026-11-27T09:03:00Z", content: "口头声明检查" }),
        JSON.stringify({ step_index: 9, type: "PLANNER_RESPONSE", created_at: "2026-11-27T09:03:01Z", content: "已修复并验证通过全部测试" })
      ].join("\n") + "\n",
      "utf8"
    );

    const otherDir = path.join(appDataDir, "brain", "conv-audit-other", ".system_generated", "logs");
    fs.mkdirSync(otherDir, { recursive: true });
    fs.writeFileSync(
      path.join(otherDir, "transcript.jsonl"),
      JSON.stringify({ step_index: 0, type: "USER_INPUT", created_at: "2026-11-27T09:00:00Z", content: "SECRET_OTHER_PROJECT_TOKEN" }) + "\n",
      "utf8"
    );

    const idx = createHistoryIndex({ dataDir, appDataDir });
    const ov = idx.getOverview("conv-audit-main");
    assert.equal(ov.turnCount, 4);

    // 校验没有任何一轮被误标为 tool_verified
    let falseVerified = 0;
    for (const t of ov.items) {
      if (t.evidenceTypes.includes("tool_verified")) falseVerified += 1;
    }
    assert.equal(falseVerified, 0, "0 turns without clean verified tool output may be marked tool_verified");

    // 触发文件修改与删除，校验漂移识别与摘录警示
    fs.writeFileSync(fChanged, "export const b = 2; // changed\n", "utf8");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(fChanged, future, future);
    fs.rmSync(fDeleted);

    const v1 = idx.verifyTurnFiles({ conversationId: "conv-audit-main", turnIndex: 1 });
    const v2 = idx.verifyTurnFiles({ conversationId: "conv-audit-main", turnIndex: 2 });
    const v3 = idx.verifyTurnFiles({ conversationId: "conv-audit-main", turnIndex: 3 });
    assert.equal(v1.summary.unchanged, 1);
    assert.equal(v2.summary.changed, 1);
    assert.equal(v3.summary.missing, 1);

    const pack = idx.buildExcerptPack({
      conversationId: "conv-audit-main",
      selections: [
        { conversationId: "conv-audit-main", turnIndex: 2 },
        { conversationId: "conv-audit-main", turnIndex: 3 },
        { conversationId: "conv-audit-other", turnIndex: 1 } // 异项目越权尝试
      ]
    });
    assert.equal(pack.itemCount, 2);
    assert.ok(pack.text.includes("仅作历史出处参考"));
    assert.ok(pack.text.includes("⚠"));
    assert.ok(pack.text.includes("✕"));
    assert.ok(!pack.text.includes("SECRET_OTHER_PROJECT_TOKEN"));

    // 跨项目搜索泄漏校验
    const leak = idx.searchTurns({ conversationId: "conv-audit-main", query: "SECRET_OTHER_PROJECT_TOKEN", scope: "project" });
    assert.equal(leak.items.length, 0);

    idx.close();

    // 切号 epoch 隔离验证
    const ext = initSuiteExtensions({ dataDir, pluginRoot: path.join(root, "plugin") });
    let bridge = null;
    for (let i = 0; i < 40; i++) {
      bridge = ext.getBridgeInfo();
      if (bridge) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const call = (p, body) =>
      fetch(`${bridge.origin}${p}`, {
        method: body ? "POST" : "GET",
        headers: { "X-Suite-Token": bridge.token, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
      }).then((r) => r.json());

    await call("/api/suite-quota", { email: "alpha@test.com", groups: [] });
    const e1 = (await call("/api/suite-history/prefs")).accountEpoch;
    await call("/api/suite-quota", { email: "beta@test.com", groups: [] });
    const e2 = (await call("/api/suite-history/prefs")).accountEpoch;
    ext.closeBridge();
    assert.ok(e2 > e1, "accountEpoch must increment on account switch");

    console.log("ANTI_HALLUCINATION_AUDIT:", JSON.stringify({
      falseVerified,
      unchangedOk: v1.summary.unchanged === 1,
      changedOk: v2.summary.changed === 1,
      missingOk: v3.summary.missing === 1,
      crossProjectLeaks: leak.items.length,
      crossPackRejected: pack.itemCount === 2,
      accountEpochIncremented: e2 > e1
    }));
  } finally {
    if (prevAppDir === undefined) delete process.env.ANTIGRAVITY_APP_DATA_DIR;
    else process.env.ANTIGRAVITY_APP_DATA_DIR = prevAppDir;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("v2.2.0 Retrieval Accuracy: 12 positive query classes = 100% recall, 0 false positives, FTS5 special chars safe", () => {
  const { root, dataDir, appDataDir } = makeTempEnv();
  const convId = "conv-recall-001";
  try {
    const logDir = path.join(appDataDir, "brain", convId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      [
        JSON.stringify({ step_index: 0, type: "USER_INPUT", created_at: "2026-11-27T01:00:00Z", content: "修复跨月额度重置口径与防幻觉护栏" }),
        JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", created_at: "2026-11-27T01:00:02Z", thinking: "PRIVATE_THINK_SECRET_999", content: "已检查前缀缓存命中率" }),
        JSON.stringify({ step_index: 2, type: "USER_INPUT", created_at: "2026-11-27T02:00:00Z", content: "排查 plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs 的 parseTranscriptIncremental 报错 ENOENT" }),
        JSON.stringify({ step_index: 3, type: "PLANNER_RESPONSE", created_at: "2026-11-27T02:00:02Z", content: "请求 /api/suite-history/overview 返回 HTTP 403 与 SQLITE_BUSY" }),
        JSON.stringify({ step_index: 4, type: "USER_INPUT", created_at: "2026-11-27T03:00:00Z", content: "单字锁测试" })
      ].join("\n") + "\n",
      "utf8"
    );

    const idx = createHistoryIndex({ dataDir, appDataDir });
    idx.syncConversation(convId);

    const positiveQueries = [
      "跨月",
      "幻觉",
      "缓存",
      "额度重置",
      "suite-extensions.mjs",
      "plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs",
      "/api/suite-history/overview",
      "parseTranscriptIncremental",
      "ENOENT",
      "SQLITE_BUSY",
      "403",
      "锁"
    ];

    let hits = 0;
    for (const q of positiveQueries) {
      const r = idx.searchTurns({ conversationId: convId, query: q });
      assert.ok(r.ok && r.items.length >= 1, `positive query failed: ${q}`);
      hits += 1;
    }

    const negativeQueries = [
      "PRIVATE_THINK_SECRET_999",
      "COMPLETELY_NON_EXISTENT_XYZ_987",
      'a-b:c*d/e"f(g)',
      "OR AND NOT *"
    ];
    let falseHits = 0;
    for (const q of negativeQueries) {
      const r = idx.searchTurns({ conversationId: convId, query: q });
      assert.equal(r.ok, true, `special query threw error: ${q}`);
      falseHits += r.items.length;
    }
    assert.equal(falseHits, 0);

    console.log("RETRIEVAL_AUDIT:", JSON.stringify({
      positiveTested: positiveQueries.length,
      positiveHits: hits,
      recallPct: Math.round((hits / positiveQueries.length) * 100),
      negativeTested: negativeQueries.length,
      falsePositives: falseHits
    }));
    idx.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("v2.2.1 One-Click Update & Installer In-Place Sync: guards deleted cwd", async () => {
  const { execFileSync } = await import("node:child_process");
  const { getSafeExecCwd } = await import("../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs");

  const safeCwd = getSafeExecCwd();
  assert.ok(safeCwd && fs.existsSync(safeCwd), "getSafeExecCwd must return an existing directory");

  // 1. 静态断言：suite-extensions.mjs 对 git clone 显式传入 cwd 且导出 getSafeExecCwd
  const extSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
  assert.match(extSrc, /export function getSafeExecCwd\(/);
  assert.match(extSrc, /execFile\("git",\s*\["clone",\s*"--depth",\s*"1",\s*"--branch",\s*branch,\s*REPO_GIT_URL,\s*tmpDir\],\s*\{\s*cwd:\s*safeCwd/);

  // 2. 静态断言：install-mac.sh / install-win.ps1 采用原地同步，避免删除运行中 Sidecar 目录 inode
  const macSh = fs.readFileSync(path.resolve("install-mac.sh"), "utf8");
  assert.match(macSh, /rsync -a --delete "\$HERE\/plugins\/\$p\/" "\$PLUGINS_DST\/\$p\/"/);
  assert.doesNotMatch(macSh, /rm -rf "\$PLUGINS_DST\/\$p"/);

  const winPs1 = fs.readFileSync(path.resolve("install-win.ps1"), "utf8");
  assert.match(winPs1, /Copy-Item -Path \(Join-Path \$src "\*"\) -Destination \$dst -Recurse -Force/);
  assert.doesNotMatch(winPs1, /Remove-Item -Recurse -Force \$dst/);

  // 3. 行为测试：在独立子进程中删除当前 cwd 后，验证传 getSafeExecCwd() 执行 git --version 与 ensureValidProcessCwd 恢复均成功
  const probeScript = `
    import fs from "node:fs";
    import os from "node:os";
    import path from "node:path";
    import { execFileSync } from "node:child_process";
    import { getSafeExecCwd, initSuiteExtensions } from ${JSON.stringify(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"))};
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ag-dead-cwd-"));
    const deadDir = path.join(root, "dead-cwd");
    const dataDir = path.join(root, "data");
    fs.mkdirSync(deadDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    process.chdir(deadDir);
    fs.rmSync(deadDir, { recursive: true, force: true });
    const gitOut = execFileSync("git", ["--version"], { cwd: getSafeExecCwd(), encoding: "utf8" }).trim();
    const ext = initSuiteExtensions({ dataDir, pluginRoot: root });
    ext.closeBridge();
    const restoredCwd = process.cwd();
    fs.rmSync(root, { recursive: true, force: true });
    console.log(JSON.stringify({ gitOut, restoredOk: fs.existsSync(restoredCwd) }));
  `;
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], { encoding: "utf8" }).trim();
  const parsed = JSON.parse(raw);
  assert.match(parsed.gitOut, /^git version /);
  assert.equal(parsed.restoredOk, true);
});

test("UI Polish: seamless scope toggle, smart-pick, readable fallback title, and left-sidebar glass theme", () => {
  const { root, dataDir, appDataDir } = makeTempEnv();
  try {
    // 1. 纯图片附件空文本轮次不输出 "未命名轮次"，应回退为可读标题
    const convId = "conv-img-attach";
    const logDir = path.join(appDataDir, "brain", convId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const tPath = path.join(logDir, "transcript.jsonl");
    const lines = [
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-11-27T11:00:00Z",
        content: "<USER_REQUEST></USER_REQUEST><ADDITIONAL_METADATA>Attachment: image/png (/tmp/.user_uploaded/media_123.png)</ADDITIONAL_METADATA>"
      }),
      JSON.stringify({
        step_index: 1,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-11-27T11:00:03Z",
        content: "### 已定位并修复一键更新报错问题\n详细说明见正文。"
      })
    ].join("\n") + "\n";
    fs.writeFileSync(tPath, lines, "utf8");

    const idx = createHistoryIndex({ dataDir, appDataDir });
    idx.syncConversation(convId);
    const ov = idx.getOverview(convId);
    assert.equal(ov.items.length, 1);
    assert.notEqual(ov.items[0].title, "未命名轮次");
    assert.ok(ov.items[0].title.includes("已定位并修复一键更新报错问题"), `unexpected fallback title: ${ov.items[0].title}`);
    idx.close();

    // 2. index.html / styles.css 结构断言
    const htmlSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    const cssSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/styles.css"), "utf8");
    assert.doesNotMatch(htmlSrc, /nb-hist-cross-enabled/);
    assert.match(htmlSrc, /nb-btn-hist-smart-pick/);
    assert.match(cssSrc, /\.nb-tabs[\s\S]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);

    // 3. custom.js / custom.css / config.json 左侧边栏统一 Token 体系、三级 UI 特效开关与完全卸载清理
    const cJs = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.js"), "utf8");
    const cCss = fs.readFileSync(path.resolve("plugin_data/gravity-hub/custom.css"), "utf8");
    const appJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
    const cfgJson = JSON.parse(fs.readFileSync(path.resolve("plugin_data/gravity-hub/config.json"), "utf8"));

    assert.equal(cfgJson.themeVars["--nb-fx-sidebar"], "off");
    assert.equal(cfgJson.themeVars["--nb-fx-composer"], "on");
    assert.equal(cfgJson.themeVars["--nb-fx-popovers"], "on");
    assert.equal(cfgJson.themeVars["--nb-fx-brand"], "on");

    for (const id of ["nb-fx-sidebar-enabled", "nb-fx-composer-enabled", "nb-fx-popovers-enabled", "nb-fx-brand-enabled"]) {
      assert.ok(htmlSrc.includes(id), `index.html missing ${id}`);
      assert.ok(appJs.includes(id), `app.js missing ${id}`);
    }
    assert.match(cssSrc, /html\[data-nb-fx-brand="off"\]/);

    assert.match(cJs, /function syncUiEffectsFromThemeVars\(/);
    assert.match(cJs, /function decorateLeftSidebarDom\(/);
    assert.match(cJs, /function decorateUsageSubmenus\(/);
    assert.ok(cJs.includes('data-testid="conversation-row-sidebar"'), "custom.js must match conversation-row-sidebar");
    for (const role of ["nav-group", "workspace-group", "conv-time", "conv-actions", "account-footer"]) {
      assert.ok(cJs.includes(`"${role}"`), `custom.js missing role ${role}`);
    }
    for (const attr of [
      "data-nb-sidebar", "data-nb-sb-role", "data-nb-sb-kind",
      "data-nb-sb-active", "data-nb-sb-open", "data-nb-sb-has-active",
      "data-nb-sb-current-project", "data-nb-sb-ico", "data-nb-popover",
      "data-nb-menu-surface",
      "data-nb-fx-sidebar", "data-nb-fx-composer", "data-nb-fx-popovers", "data-nb-fx-brand"
    ]) {
      assert.ok(cJs.includes(`"${attr}"`), `custom.js stripAttrs missing ${attr}`);
    }
    assert.ok(cCss.includes("--nb-theme-flow-stops"), "custom.css missing --nb-theme-flow-stops");
    assert.ok(cCss.includes('html[data-nb-fx-popovers="on"]'), "custom.css missing html[data-nb-fx-popovers=\"on\"]");
    assert.ok(cCss.includes("conic-gradient(from var(--gemini-angle), var(--ai-stops-loop))"), "custom.css must unify flowing border palette with composer --ai-stops-loop");
    assert.ok(cCss.includes('html body [role="menu"][role="menu"][role="menu"]'), "custom.css must apply high-specificity 0ms base surface directly to [role=\"menu\"]");
    assert.ok(cCss.includes('html body [data-mention-menu][data-mention-menu][data-mention-menu]'), "custom.css must apply high-specificity 0ms base surface and ring directly to [data-mention-menu]");
    assert.ok(cCss.includes("--nb-sb-hover-bg"), "custom.css must sync menu item hover highlight with preset --nb-sb-hover-bg");
    assert.ok(cCss.includes("[data-radix-popper-content-wrapper] > [role=\"menu\"]"), "custom.css must apply 0ms base surface directly to Radix menu wrapper child");
    assert.ok(cCss.includes("mask-composite: exclude"), "custom.css must render Radix menu/popover ring via ::before mask-composite");
    assert.ok(cCss.includes(':not([data-state="closed"])::before'), "custom.css must gate Radix ::before flowing ring with :not([data-state=\"closed\"])");
    assert.match(cCss, /\[data-nb-menu-surface="model"\][\s\S]*background:\s*var\(--nb-sb-bg\)/);
    assert.match(cCss, /\[data-nb-menu-surface="usage"\][\s\S]*background:\s*var\(--nb-sb-bg\)/);
    assert.match(cJs, /function findMenuCardBox\(/);
    assert.match(cJs, /function classifyHostMutations\(/);
    assert.match(cJs, /function expandCaseInsensitiveI18nDict\(/);
    assert.ok(cJs.includes("MENTION_MENU_I18N"), "custom.js must include MENTION_MENU_I18N for @ mention menu");
    assert.ok(cJs.includes("nbSlashSeen"), "custom.js must cache processed slash menu labels to avoid typing lag");
    assert.ok(cfgJson.selectors.excludeI18n.includes("[data-mention-menu]"), "config.json excludeI18n must exclude [data-mention-menu] from full-body i18n rescan");
    assert.ok(cCss.includes("contain: layout style"), "custom.css must isolate [data-mention-menu] layout/style recalculation");
    assert.doesNotMatch(cCss, /data-mention-menu[\s\S]{0,600}backdrop-filter:\s*blur\(16px\)/);
    assert.doesNotMatch(cCss, /data-mention-menu[^\n]*::before/);
    assert.match(cJs, /SLASH_FIRST_BATCH\s*=\s*20/);
    assert.ok(cJs.includes("slashChunkTimer"), "custom.js must chunk offscreen slash/mention rows");
    assert.ok(cJs.includes("Turn Figma designs into production code"), "custom.js must translate Figma mention description");
    assert.match(cJs, /classifyHostMutations[\s\S]*n\.querySelector\?\.\("\[data-mention-menu\]"\)/);
    assert.match(cJs, /findOpenModelMenus[\s\S]*data-mention-menu[\s\S]*matched\.filter\(/);
    assert.match(cJs, /window\.__NB_QUOTA_UI__\s*=\s*\{[\s\S]*enhanceOpenModelMenu[\s\S]*ensureModelMenuObserver/);
    assert.doesNotMatch(cJs, /header\.className\s*=\s*"nb-menu-qheader"/);
    assert.ok(cJs.includes('setAttribute("data-nb-menu-surface", "model")'), "custom.js must retain model menu theme surface tagging");
    assert.ok(cJs.includes('"data-nb-pos-rel"'), "custom.js stripAttrs and layout guards must include data-nb-pos-rel");
    assert.match(cJs, /function decorateHostPopoversAndI18n\(/);
    assert.match(cJs, /function findFloatingBox\(/);
    assert.ok(cJs.includes("document.body.children"), "custom.js must scan document.body.children portals");
    assert.ok(cJs.includes("pointerover"), "custom.js must attach passive pointerover for instant hover detection");
    assert.ok(cJs.includes('removeAttribute("data-nb-popover")'), "custom.js must deduplicate nested popover ancestors");
    const seJs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs"), "utf8");
    assert.ok(seJs.includes("/api/suite-history/day-sync"), "suite-extensions.mjs must expose /api/suite-history/day-sync");
    assert.ok(cJs.includes("ofMatch"), "custom.js must translate N of M turn counters in hover cards");
    assert.ok(cJs.includes("characterData: true"), "custom.js observer must watch characterData changes for hover ticks");
    assert.ok(cJs.includes("image\\s+attachment"), "custom.js must translate image attachment labels");
    assert.ok(!cJs.includes("nb-chat-day-popover"), "custom.js must NOT render floating preview card #nb-chat-day-popover");
    assert.ok(cCss.includes("--nb-sb-selected-solid"), "custom.css missing --nb-sb-selected-solid");
    assert.ok(cCss.includes("--color-sidebar"), "custom.css must override Tailwind v4 --color-sidebar");
    assert.ok(cCss.includes("--tw-gradient-from"), "custom.css must override --tw-gradient-from on hover actions");
    assert.ok(cCss.includes("div:has(> button)"), "custom.css must style conv-row action containers");
    assert.ok(cCss.includes('[data-nb-popover="hover-card"] svg[data-nb-sb-ico="folder"]'), "custom.css must style hover-card folder micro-logo");
    assert.ok(cCss.includes("*:not(svg):not(svg *):not(kbd)"), "custom.css must clear nested hover-card inner backgrounds");
    assert.ok(!cCss.includes("#nb-chat-day-nav"), "custom.css must restore native chat tick rail without #nb-chat-day-nav");
    assert.ok(!cCss.includes("data-nb-native-rail-muted"), "custom.css must NOT hide native chat tick rail");
    assert.ok(htmlSrc.includes("nb-btn-hist-toggle-all-days"), "index.html must include toggle-all-days button");
    assert.ok(appJs.includes("getHistDayMeta"), "app.js must implement getHistDayMeta daily grouping");
    assert.ok(appJs.includes('action === "toggle-day"'), "app.js must handle toggle-day collapse");
    assert.ok(appJs.includes('action === "select-nav-turn"'), "app.js must select & locate turn on compact row click");
    assert.ok(appJs.includes("pollHistoryDaySync"), "app.js must poll /api/suite-history/day-sync for bidirectional sync");
    assert.ok(appJs.includes("programmaticScrollUntil"), "app.js must debounce manual scroll vs programmatic jump");
    assert.ok(cssSrc.includes(".nb-hist-day-group"), "styles.css must style .nb-hist-day-group");
    assert.ok(cssSrc.includes(".nb-hist-row-actions"), "styles.css must reveal compact row actions on hover");
    assert.ok(cssSrc.includes(".nb-hist-card.is-selected"), "styles.css must highlight selected turn card");
    assert.ok(!cssSrc.includes(".nb-hist-day-body > .nb-hist-card:first-child::before"), "styles.css must NOT draw timeline spine on cards");
    assert.match(cssSrc, /\.nb-heatmap-grid\.days-365\s*\{[^}]*grid-template-columns:\s*repeat\(52,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(cssSrc, /\.nb-heatmap-grid\.days-365\s+\.nb-hm-cell\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1/);
    assert.match(cCss, /\[data-nb-popover="tooltip"\]/);
    assert.match(cCss, /\[data-nb-popover="hover-card"\]/);
    const i18nOver = JSON.parse(fs.readFileSync(path.resolve("plugin_data/gravity-hub/i18n.override.json"), "utf8"));
    assert.equal(i18nOver["Archive Conversation"], "归档对话");
    assert.ok(
      typeof i18nOver["Controls how much time and quota the model spends reasoning before responding. Higher effort improves accuracy on hard problems, at the cost of slower responses and higher quota use."] === "string" &&
      i18nOver["Controls how much time and quota the model spends reasoning before responding. Higher effort improves accuracy on hard problems, at the cost of slower responses and higher quota use."].includes("思考深度"),
      "i18n.override.json must translate Thinking effort tooltip"
    );
    assert.equal(i18nOver["Enable AI credit overages"], "启用 AI 点数超额抵扣");
    assert.equal(i18nOver["Your plan: Google AI Pro"], "当前方案：Google AI Pro");
    for (const k of ["Browse", "Browse rules", "Context provider failed to start", "5-hour limit", "Review changes"]) {
      assert.ok(typeof i18nOver[k] === "string" && i18nOver[k].length > 0, `i18n.override.json missing ${k}`);
    }
    for (const ico of ["new-chat", "automation", "skills", "folder"]) {
      assert.ok(cCss.includes(`svg[data-nb-sb-ico="${ico}"]`), `custom.css missing bespoke logo ${ico}`);
    }
    assert.ok(cJs.includes("account-profile"), "custom.js must mark account-profile");
    assert.ok(cCss.includes("account-profile"), "custom.css must style account-profile transparently");
    for (const tok of ["--nb-sb-radius-shell", "--nb-sb-radius-item", "--nb-sb-radius-btn", "--nb-sb-bg", "--nb-sb-selected-bg"]) {
      assert.ok(cCss.includes(tok), `custom.css missing token ${tok}`);
    }
    assert.match(cCss, /--nb-sb-bg:\s*var\(--ag-theme-sidebar/);
    assert.match(cCss, /--nb-sb-selected-bg:\s*linear-gradient\([^)]*var\(--primary/);
    assert.doesNotMatch(cCss, /workspace-group"\]\[data-nb-sb-has-active="1"\]\s*\{[^}]*padding:\s*4px/);
    assert.ok(cJs.includes("工作区"), "custom.js must match 工作区 header");
    assert.ok(cJs.includes("isNested"), "custom.js must dedup nested sidebars");
    assert.ok(appJs.includes("dataset.preset"), "app.js must sync dataset.preset");
    for (const p of ["default", "claude-dark", "vintage-dark", "tokyo-night", "catppuccin-mocha", "dracula", "one-dark-pro", "nord", "github-dark", "gruvbox-dark", "codex-dark", "high-contrast", "claude-desktop-purewhite", "catppuccin-latte", "github-light", "solarized-light", "tokyo-day", "rose-pine-dawn", "nord-snow", "everforest-light", "codex-light"]) {
      assert.ok(cssSrc.includes(`data-preset="${p}"`), `styles.css missing preset ${p}`);
    }
    for (const p of ["codex-dark", "codex-light"]) {
      assert.ok(htmlSrc.includes(`data-preset="${p}"`), `index.html missing preset ${p}`);
      assert.ok(cCss.includes(`data-ag-preset="${p}"`), `custom.css missing preset ${p}`);
    }
    for (const hex of ["#181818", "#3a83f7", "#ad7bf9", "#40c977", "#fa423e", "#1a1c1f", "#924ff7", "#00a240", "#ba2623"]) {
      assert.ok(cssSrc.includes(hex), `styles.css missing Codex color ${hex}`);
      assert.ok(cCss.includes(hex), `custom.css missing Codex color ${hex}`);
    }
    const userCssMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.css"), "utf8");
    assert.equal(cCss, userCssMirror, "plugin_data/gravity-hub/custom.css must match user/custom.css");
    assert.match(cCss, /data-ag-preset="codex-dark"[\s\S]*--ag-theme-sidebar:\s*#181818/);
    assert.match(cCss, /data-ag-preset="codex-light"[\s\S]*--ag-theme-sidebar:\s*#fafafa/);
    assert.match(cCss, /data-ag-preset="codex-dark"\]:is\(\[data-nb-fx-chat="on"\],\s*\[data-nb-fx-reply-cards="on"\]\)/);
    assert.match(cssSrc, /data-preset="codex-dark"[\s\S]*--nb-card:\s*#1c1c1c/);
    assert.match(cssSrc, /data-preset="codex-light"[\s\S]*--nb-bg:\s*#fafafa/);
    assert.ok(cssSrc.includes('html[data-theme="dark"][data-preset="codex-dark"] .nb-brand-row'), "styles.css missing neutral codex-dark brand-row");
    assert.ok(cssSrc.includes('html[data-theme="light"][data-preset="codex-light"] .nb-brand-row'), "styles.css missing neutral codex-light brand-row");
    assert.match(cCss, /html\[data-nb-fx-sidebar="on"\]/);
    assert.match(cCss, /html\[data-nb-fx-composer="off"\]/);
    assert.match(cCss, /html\[data-nb-fx-brand="off"\]/);
    assert.match(cCss, /\[data-nb-sidebar="1"\]\s+\[data-nb-sb-role="new-chat"\]/);
    assert.match(cCss, /\[data-nb-sidebar="1"\]\s+\[data-nb-sb-role="conv-row"\]\[data-nb-sb-active="1"\]/);

    // 4. GPU/CPU 性能专项优化断言：无遮罩 128px 微纹理合成环、10 FPS 锁相降帧、三档节能策略、移除模糊与高频轮询
    assert.ok(cCss.includes("@keyframes nbGlowRotorSpin"), "custom.css must define GPU compositor nbGlowRotorSpin");
    assert.ok(cCss.includes("scale(11)"), "custom.css must scale 128px micro-texture rotor");
    assert.ok(cCss.includes("width: 128px"), "custom.css must size rotor to 128px micro-texture");
    assert.ok(cCss.includes(".nb-glow-ring-shell") && cCss.includes(".nb-glow-ring-rotor") && cCss.includes(".nb-glow-ring-cap"), "custom.css must style zero-mask GPU ring shell, rotor, and cap");
    assert.doesNotMatch(cCss, /\.nb-glow-ring-shell\s*\{[^}]*mask-composite/);
    assert.doesNotMatch(cCss, /conversation-view"\]\[data-nb-pane-morphing="1"\]\s*\{[^}]*blur\(/);
    assert.ok(cCss.includes("steps(60, end)"), "custom.css must phase-align ambient animations to 10 FPS steps(60, end)");
    assert.ok(cCss.includes('html[data-nb-fx-idle="1"]'), "custom.css must pause decorative animations in idle state");
    assert.ok(cCss.includes('html[data-nb-fx-perf-mode="static"]'), "custom.css must support static full-color perf mode");
    assert.ok(!cCss.includes("conic-gradient(from var(--gemini-angle) in oklab"), "custom.css must not force runtime oklab conic interpolation");
    assert.doesNotMatch(cCss, /\.surface-composer-card[\s\S]{0,400}aiBreathGlowDark/);
    assert.doesNotMatch(cCss, /model-selector-trigger[\s\S]{0,900}backdrop-filter:\s*blur\(8px\)/);

    assert.match(cJs, /function ensureComposerGlowRing\(/);
    assert.match(cJs, /function initFxPowerGovernor\(/);
    assert.ok(cJs.includes("nb-glow-ring-cap"), "custom.js must mount solid inner cap .nb-glow-ring-cap");
    for (const attr of ["data-nb-gpu-ring", "data-nb-fx-idle", "data-nb-fx-perf-mode", "data-nb-agent-running"]) {
      assert.ok(cJs.includes(`"${attr}"`), `custom.js stripAttrs missing ${attr}`);
    }
    assert.equal(cfgJson.themeVars["--nb-fx-perf-mode"], "smart");
    assert.ok(cfgJson.telemetry.interval >= 4000, "config.json telemetry.interval must default to >= 4000ms");
    assert.equal(cfgJson.advanced.experimentalFlags["enable-text-transitions"], false);
    assert.equal(cfgJson.advanced.experimentalFlags["enable-trajectory-debug-tools"], false);
    assert.ok(htmlSrc.includes("nb-fx-perf-mode-seg"), "index.html must include nb-fx-perf-mode-seg");
    assert.ok(appJs.includes("nb-fx-perf-mode-seg"), "app.js must wire nb-fx-perf-mode-seg");
    assert.match(cssSrc, /\.nb-logo[\s\S]*steps\(/);
    assert.ok(cssSrc.includes('html[data-nb-fx-idle="1"] .nb-logo'), "styles.css must pause .nb-logo when idle");
    assert.ok(!appJs.includes("setInterval(pollHistoryDaySync, 500)"), "app.js must not poll day-sync at 500ms");
    const mainMjs = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/main.mjs"), "utf8");
    assert.ok(!mainMjs.includes("setInterval(s,800)"), "main.mjs must not poll route every 800ms");
    assert.ok(!mainMjs.includes("backdrop-filter:blur("), "main.mjs must not include backdrop-filter:blur(");

    const userI18nMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/i18n.override.json"), "utf8");
    const repoI18nRaw = fs.readFileSync(path.resolve("plugin_data/gravity-hub/i18n.override.json"), "utf8");
    assert.equal(repoI18nRaw, userI18nMirror, "plugin_data/gravity-hub/i18n.override.json must match user/i18n.override.json");
    for (const k of [
      "Local permissions",
      "Run commands in sandbox; ask before sensitive operations.",
      "From settings",
      "Configure global network secrets and environment variables for your remote environments.",
      "Network secrets",
      "+ Add secret",
      "No global network secrets saved yet.",
      "Environment variables",
      "+ Add variable",
      "No global environment variables saved yet."
    ]) {
      assert.ok(typeof i18nOver[k] === "string" && i18nOver[k].length > 0, `i18n.override.json missing ${k}`);
    }
    assert.match(cCss, /html:not\(\[data-ag-collinear="on"\]\)\s+#antigravity\\\.agentSidePanelInputBox\[id\]\[id\]\[id\]\[id\]/);
    assert.ok(!cCss.includes("#191c27"), "custom.css composer pills must adapt via --nb-composer-bg instead of hardcoded #191c27");
    assert.doesNotMatch(cCss, /\[data-nb-quota-level="(?:warn|crit)"\]\s*\{[^}]*0 0 0 1px/);

    const userJsMirror = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/user/custom.js"), "utf8");
    assert.equal(cJs, userJsMirror, "plugin_data/gravity-hub/custom.js must match user/custom.js");
    assert.ok(!cCss.includes("max-width: clamp(104px, 42vw, 250px)"), "custom.css must widen model-selector-trigger beyond 250px");
    assert.match(cCss, /--nb-toolbar-pill-h:\s*24px;/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\]\s*\{[^}]*480px/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\]\s*\{[^}]*width:\s*fit-content\s*!important[^}]*flex:\s*0 0 auto\s*!important[^}]*padding:\s*0 9px\s*!important/);
    assert.match(cCss, /button\[data-testid="permissions-selector-trigger"\]\s*\{[^}]*width:\s*fit-content\s*!important[^}]*flex:\s*0 0 auto\s*!important[^}]*padding:\s*0 9px\s*!important/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\]\s*>\s*\*:not\(svg\)[\s\S]*padding-block:\s*0\s*!important;\s*margin-block:\s*0\s*!important;/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\]\s+span\s*\{[^}]*max-width:\s*none\s*!important/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\]\s+svg[\s\S]*flex-shrink:\s*0\s*!important/);
    assert.match(cCss, /button\[data-testid="model-selector-trigger"\],\s*#antigravity\\\.agentSidePanelInputBox\s+button\[data-testid="permissions-selector-trigger"\]\s*\{[^}]*justify-content:\s*flex-start\s*!important[^}]*width:\s*fit-content\s*!important[^}]*flex:\s*0 0 auto\s*!important[^}]*height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important[^}]*min-height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important[^}]*max-height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important[^}]*padding:\s*0 9px\s*!important[^}]*overflow:\s*visible\s*!important[^}]*line-height:\s*1\.45\s*!important/);
    assert.doesNotMatch(cCss, /button\[data-testid="permissions-selector-trigger"\]\s*\{[^}]*height:\s*24px/);
    assert.match(cCss, /button\[data-testid="permissions-selector-trigger"\]\s+span\s*\{[^}]*overflow:\s*visible\s*!important[^}]*white-space:\s*nowrap\s*!important[^}]*flex-shrink:\s*0\s*!important/);
    assert.match(cCss, /#ag-live-metrics-pill\s+\.nb-cockpit-bar\s*\{[^}]*height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important;\s*min-height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important;\s*max-height:\s*var\(--nb-toolbar-pill-h,\s*24px\)\s*!important;\s*padding:\s*0 10px\s*!important;/);
    for (const ruleSel of [
      "html #antigravity\\.agentSidePanelInputBox #ag-live-metrics-pill:hover .nb-cockpit-bar",
      'html:not([data-ag-color-scheme="dark"]) #antigravity\\.agentSidePanelInputBox #ag-live-metrics-pill .nb-cockpit-bar',
      'html:not([data-ag-color-scheme="dark"]) #antigravity\\.agentSidePanelInputBox #ag-live-metrics-pill:hover .nb-cockpit-bar',
      'html:not([data-ag-color-scheme="dark"]) #ag-live-metrics-pill .nb-cp-mini-track'
    ]) {
      assert.ok(cCss.includes(ruleSel), `custom.css missing light/hover cockpit specificity rule: ${ruleSel}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
