import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawn, execFile, execFileSync } from "node:child_process";
import { createHistoryIndex } from "./history-index.mjs";
import { createAccountOAuthManager } from "./account-oauth.mjs";
import { createCloudDbSyncManager } from "./db-cloud-sync.mjs";

let _nodeSqliteDatabaseSync = null;
try {
  const _sqliteMod = await import("node:sqlite").catch(() => null);
  if (_sqliteMod && typeof _sqliteMod.DatabaseSync === "function") {
    _nodeSqliteDatabaseSync = _sqliteMod.DatabaseSync;
  }
} catch {
  _nodeSqliteDatabaseSync = null;
}

const DEFAULT_AUTO_RESUME_PROMPT = "继续执行刚才因额度不足中断的任务";
const AUTO_RESUME_LOOKBACK_MS = 20 * 60 * 1000;
const AUTO_RESUME_TTL_MS = 5 * 60 * 1000;
const AUTO_RESUME_CLAIM_TIMEOUT_MS = 30 * 1000;
const AUTO_RESUME_MAX_ITEMS = 10;
const QUOTA_STOP_ERROR_RE =
  /(?:individual\s+quota\s+reached|quota\s+(?:reached|exceeded|exhausted|limit)|usage\s+limit\s+reached|5-hour\s+[^\n.]{0,40}limit\s+reached|weekly\s+[^\n.]{0,40}limit\s+reached|resource_exhausted|rate[\s_-]*limit(?:ed|\s+exceeded|\s+reached)?|too\s+many\s+requests|\b429\b|exceeded\s+your\s+(?:current\s+)?quota|quota\s+will\s+reset|model\s+quota\s+exhausted|额度已达上限|额度不足|额度已用尽|达到[^\n，。]{0,12}限额|超出[^\n，。]{0,12}配额)/i;

function readPbVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length && shift <= 63n) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { val: result, next: pos };
    shift += 7n;
  }
  return null;
}

export function decodeStepCreatedAtMs(metaBuf) {
  if (!metaBuf || metaBuf.length < 4) return 0;
  try {
    const buf = Buffer.isBuffer(metaBuf) ? metaBuf : Buffer.from(metaBuf);
    let pos = 0;
    while (pos < buf.length) {
      const tag = readPbVarint(buf, pos);
      if (!tag) break;
      pos = tag.next;
      const fieldNum = Number(tag.val >> 3n);
      const wireType = Number(tag.val & 7n);
      if (wireType === 2) {
        const len = readPbVarint(buf, pos);
        if (!len) break;
        pos = len.next;
        const end = pos + Number(len.val);
        if (fieldNum === 1 && end <= buf.length) {
          let p = pos;
          let sec = 0n;
          let nanos = 0n;
          while (p < end) {
            const st = readPbVarint(buf, p);
            if (!st) break;
            p = st.next;
            const sf = Number(st.val >> 3n);
            const sw = Number(st.val & 7n);
            if (sw === 0) {
              const sv = readPbVarint(buf, p);
              if (!sv) break;
              p = sv.next;
              if (sf === 1) sec = sv.val;
              else if (sf === 2) nanos = sv.val;
            } else {
              break;
            }
          }
          const secNum = Number(sec);
          if (secNum >= 1600000000 && secNum <= 2500000000) {
            return secNum * 1000 + Math.floor(Number(nanos) / 1e6);
          }
        }
        pos = end;
      } else if (wireType === 0) {
        const v = readPbVarint(buf, pos);
        if (!v) break;
        pos = v.next;
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        break;
      }
    }
  } catch {}
  return 0;
}

function extractReadableBlobText(blob) {
  if (!blob) return "";
  try {
    const buf = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
    if (!buf.length) return "";
    return buf.toString("utf8").replace(/[^\x20-\x7e\u4e00-\u9fff]+/g, " ").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

export function inspectConversationDbState(dbPath, { DatabaseSync = _nodeSqliteDatabaseSync } = {}) {
  if (!dbPath || typeof DatabaseSync !== "function" || !fs.existsSync(dbPath)) return null;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    const rows = db
      .prepare("SELECT idx, step_type, status, metadata, error_details, step_payload FROM steps ORDER BY idx DESC LIMIT 4")
      .all();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const latest = rows[0];
    const latestIdx = Number(latest.idx) || 0;
    const latestType = Number(latest.step_type) || 0;
    const latestStatus = Number(latest.status) || 0;
    const latestCreatedAtMs = decodeStepCreatedAtMs(latest.metadata);
    const isRunning = latestStatus === 1 || latestStatus === 2 || latestStatus === 8;

    let stoppedByQuota = false;
    let quotaErrorStepIdx = -1;
    let quotaErrorAtMs = 0;
    let quotaErrorExcerpt = "";

    if (!isRunning) {
      // 仅检查尚未被后续用户消息(14)/模型规划(15)/工具调用(132)推进的尾部错误步骤
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const stType = Number(r.step_type) || 0;
        const stStatus = Number(r.status) || 0;
        if (i > 0 && (stType === 14 || stType === 15 || stType === 132)) break;
        if (stType === 17 || stStatus === 7) {
          const errText = `${extractReadableBlobText(r.error_details)} ${extractReadableBlobText(r.step_payload)}`.trim();
          const hit = errText.match(QUOTA_STOP_ERROR_RE);
          if (hit) {
            stoppedByQuota = true;
            quotaErrorStepIdx = Number(r.idx) || 0;
            quotaErrorAtMs = decodeStepCreatedAtMs(r.metadata) || latestCreatedAtMs;
            const start = Math.max(0, (hit.index || 0) - 12);
            quotaErrorExcerpt = errText.slice(start, start + 140).trim();
          }
          break;
        }
        // 非 101 系统元数据步时终止向前回溯，避免误命中更早的已恢复错误
        if (stType !== 101) break;
      }
    }

    const stoppedByErrorOrCancel =
      !isRunning && (latestType === 17 || latestStatus === 6 || latestStatus === 7);
    // 正常完成并处于空闲等待的会话，末尾恒为 step_type=15 & status=3；
    // 若末尾停在工具调用(132)/系统唤醒(101)而无后续 Planner 终态(15,3)，或 Planner 非终态/错误终态，说明执行链被切号或额度拦腰截断
    const isUnclosedTurn =
      latestType === 132 ||
      latestType === 101 ||
      latestType === 17 ||
      (latestType === 15 && latestStatus !== 3);

    return {
      latestIdx,
      latestType,
      latestStatus,
      latestCreatedAtMs,
      isRunning,
      isUnclosedTurn,
      stoppedByQuota,
      quotaErrorStepIdx,
      quotaErrorAtMs,
      quotaErrorExcerpt,
      stoppedByErrorOrCancel
    };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
  }
}

export function scanConversationsForAutoResume({
  conversationsDir,
  switchAt = Date.now(),
  lookbackMs = AUTO_RESUME_LOOKBACK_MS,
  activeLookbackMs = 5 * 60 * 1000,
  isPostReload = false,
  preSwitchRunningMap = null,
  maxItems = AUTO_RESUME_MAX_ITEMS,
  DatabaseSync = _nodeSqliteDatabaseSync
} = {}) {
  const result = { stoppedItems: [], runningItems: [] };
  if (!conversationsDir || typeof DatabaseSync !== "function" || !fs.existsSync(conversationsDir)) {
    return result;
  }
  const minMtime = Math.max(0, Number(switchAt) - Math.max(60000, Number(lookbackMs) || AUTO_RESUME_LOOKBACK_MS));
  const minActiveAt = Math.max(0, Number(switchAt) - Math.max(30000, Number(activeLookbackMs) || 5 * 60 * 1000));
  const maxStepAt = Number(switchAt) + 3 * 60 * 1000;
  let files = [];
  try {
    files = fs
      .readdirSync(conversationsDir)
      .filter((f) => /^[0-9a-f-]{36}\.db$/i.test(f))
      .map((f) => {
        const full = path.join(conversationsDir, f);
        try {
          const st = fs.statSync(full);
          return { cascadeId: f.slice(0, -3), path: full, mtimeMs: st.mtimeMs || 0 };
        } catch {
          return null;
        }
      })
      .filter((x) => x && (x.mtimeMs >= minMtime || Boolean(preSwitchRunningMap && preSwitchRunningMap.has(x.cascadeId))))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 35);
  } catch {
    return result;
  }

  for (const item of files) {
    const info = inspectConversationDbState(item.path, { DatabaseSync });
    if (!info) continue;
    const stepAt = info.latestCreatedAtMs || item.mtimeMs;
    const recentlyActive = stepAt >= minActiveAt && stepAt <= maxStepAt;

    if (info.isRunning && item.mtimeMs >= minActiveAt) {
      result.runningItems.push({
        cascadeId: item.cascadeId,
        lastStepIdx: info.latestIdx,
        mtimeMs: item.mtimeMs
      });
      continue;
    }
    if (info.stoppedByQuota) {
      const eventAt = info.quotaErrorAtMs || item.mtimeMs;
      if (eventAt >= minMtime && eventAt <= maxStepAt) {
        result.stoppedItems.push({
          cascadeId: item.cascadeId,
          errorStepIdx: info.quotaErrorStepIdx >= 0 ? info.quotaErrorStepIdx : info.latestIdx,
          errorAtMs: eventAt,
          reason: "quota_exhausted",
          excerpt: info.quotaErrorExcerpt || "Individual quota reached"
        });
      }
      continue;
    }
    if (preSwitchRunningMap && preSwitchRunningMap.has(item.cascadeId)) {
      const pre = preSwitchRunningMap.get(item.cascadeId);
      const preIdx = Number(pre?.lastStepIdx) || 0;
      const completedCleanly = info.latestType === 15 && info.latestStatus === 3 && info.latestIdx > preIdx;
      const progressedByUser = info.latestType === 14 && info.latestIdx > preIdx;
      if (!completedCleanly && !progressedByUser && (info.stoppedByErrorOrCancel || info.isUnclosedTurn)) {
        result.stoppedItems.push({
          cascadeId: item.cascadeId,
          errorStepIdx: info.latestIdx,
          errorAtMs: stepAt,
          reason: "switch_interrupted",
          excerpt: info.stoppedByErrorOrCancel ? "切号重载期间任务中断" : "工具/思考间隙被切号中断，尚未生成答复"
        });
      }
      continue;
    }
    // 切号前：工具刚跑完(132)/系统唤醒(101)尚未产出终态回复(15,3)的近期活跃会话正处于模型思考间隙，登记进 runningItems
    if (!isPostReload && !preSwitchRunningMap && info.isUnclosedTurn && recentlyActive) {
      result.runningItems.push({
        cascadeId: item.cascadeId,
        lastStepIdx: info.latestIdx,
        mtimeMs: item.mtimeMs
      });
      continue;
    }
    // 切号重载后：近期活跃会话仍停在未闭合工具/规划轮次，或切号前 90 秒内提交的用户指令(14)至今无任何回复（且时间戳早于切号，排除用户重载后刚手发的新消息）
    const stalledPreSwitchUserPrompt =
      info.latestType === 14 &&
      stepAt >= Number(switchAt) - 90 * 1000 &&
      stepAt <= Number(switchAt);
    if (isPostReload && ((info.isUnclosedTurn && recentlyActive) || stalledPreSwitchUserPrompt)) {
      result.stoppedItems.push({
        cascadeId: item.cascadeId,
        errorStepIdx: info.latestIdx,
        errorAtMs: stepAt,
        reason: "switch_interrupted",
        excerpt: stalledPreSwitchUserPrompt ? "切号前提交的指令因切号中断，尚未得到回复" : "切号期间任务未完成即中止"
      });
    }
  }

  result.stoppedItems.sort((a, b) => (b.errorAtMs || 0) - (a.errorAtMs || 0));
  if (result.stoppedItems.length > maxItems) {
    result.stoppedItems = result.stoppedItems.slice(0, maxItems);
  }
  return result;
}

const REPO_URL = "https://github.com/Altair-Codes/antigravity-ui-suggestion";
const REPO_GIT_URL = `${REPO_URL}.git`;
const DEFAULT_UPDATE_BRANCH = "main";
const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 小时

function buildRemoteVersionUrl(branch = DEFAULT_UPDATE_BRANCH) {
  const safeBranch = String(branch || DEFAULT_UPDATE_BRANCH).trim() || DEFAULT_UPDATE_BRANCH;
  return `https://raw.githubusercontent.com/Altair-Codes/antigravity-ui-suggestion/${encodeURIComponent(safeBranch)}/version.json`;
}

export const GUARDRAIL_TEMPLATES = {
  strict: `# 防幻觉与节俭工程护栏 (Strict)

<!-- aura-guardrail-tier: strict -->

1. **未读禁猜**：修改或解释不熟悉的代码、接口与配置前，先用 \`read_file\` 或 \`run_command\` 实查源码或真实输出；未核查部分明示「未验证」，绝不把历史陈述当作当前现状。
2. **最小改动**：改动严格收敛在当前任务范围内，优先复用现有机制，保留无关注释与文档字符串。
3. **问答与执行分离**：只读排查不改文件；明确修改指令按「实查 → 精准修改 → 窄范围实测」闭环交付。
4. **节俭检索纪律**：大文件先定位行号再切片读（禁盲目整文件连读）；命令输出按需 \`head/tail/grep\` 截断；不重复读取未改动的已读文件；\`edit_file\` 携带 3–5 行唯一锚点。
5. **诚实验证**：修改后运行最窄范围构建/单测验证并直出结果，严禁伪造日志或将部分/跳过汇报为全量通过；引用文件附 \`[文件名](file:///绝对路径#L行号)\`。
6. **中文进度输出**：除标识符与路径外，步骤清单 \`update_steps\`、状态 \`update_focus\` 与 \`toolSummary\` 一律用简体中文。
`,
  standard: `# 防幻觉与节俭护栏 (Standard)

<!-- aura-guardrail-tier: standard -->

1. **未读禁猜**：改动或解释前先实查源码或输出，未核查明示「未验证」。
2. **节俭最小改动**：收敛在任务范围内；大文件定位行号切片读，截断超长命令日志，不重读未变文件。
3. **诚实验证**：改后跑最窄范围测试并如实汇报，不伪造输出。
4. **中文进度输出**：步骤清单 \`update_steps\`、状态 \`update_focus\` 与 \`toolSummary\` 一律用简体中文（标识符/路径除外）。
`,
  lite: `# 极简防幻觉护栏 (Lite)

<!-- aura-guardrail-tier: lite -->

- **未读禁猜**：改前先读源码/日志，未查明示「未验证」。
- **省流定位**：大文件切片读、长日志截断、不重读未变文件。
- **诚实验证**：改后跑窄范围校验并如实反馈。
- **中文进度输出**：\`update_steps\`、\`update_focus\` 与 \`toolSummary\` 一律用简体中文。
`
};

const DEFAULT_AUTO_SWITCH_CFG = {
  enabled: false,
  poolKey: "gemini-weekly",
  weeklyEnabled: true,
  thresholdPct: 5,
  fiveHourEnabled: true,
  fiveHourThresholdPct: 0,
  cooldownMinutes: 10,
  reloadWindow: true,
  autoResumeStopped: true,
  autoResumePrompt: DEFAULT_AUTO_RESUME_PROMPT,
  lastQuotaSweepAt: 0,
  accountOrder: [],
  lastSwitchAt: 0,
  lastSwitchFrom: "",
  lastSwitchTo: "",
  lastSwitchKind: "",
  lastTriggerReason: "",
  lastAutoResume: null,
  switchHistory: [],
  accountQuotaSnapshots: {}
};

function normalizeAutoResumePrompt(val, fallback = DEFAULT_AUTO_RESUME_PROMPT) {
  if (typeof val !== "string") return fallback;
  const clean = val.replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  return clean || fallback;
}

function normalizePct(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n) || val === "" || val === null || val === undefined) return fallback;
  return Math.max(0, Math.min(95, Math.round(n)));
}

function normalizeCooldown(val, fallback = 10) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(180, Math.round(n)));
}

function compareSemver(a, b) {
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

const SIZE_UNIT_MULTIPLIERS = {
  b: 1,
  bytes: 1,
  kb: 1000,
  kib: 1024,
  mb: 1000 * 1000,
  mib: 1024 * 1024,
  gb: 1000 * 1000 * 1000,
  gib: 1024 * 1024 * 1024
};

function parseHumanBytes(numStr, unitStr) {
  const n = Number(numStr);
  if (!Number.isFinite(n) || n < 0) return 0;
  const mult = SIZE_UNIT_MULTIPLIERS[String(unitStr || "b").toLowerCase()] || 1;
  return Math.round(n * mult);
}

export function parseGitCloneProgressLine(line) {
  const text = String(line || "").trim();
  if (!text) return null;
  let m = text.match(/Counting objects:\s*(\d+)%/i);
  if (m) {
    const phasePct = Math.max(0, Math.min(100, Number(m[1]) || 0));
    return { phase: "counting", phasePct, overallPct: 3 + Math.round(phasePct * 0.02) };
  }
  m = text.match(/Compressing objects:\s*(\d+)%/i);
  if (m) {
    const phasePct = Math.max(0, Math.min(100, Number(m[1]) || 0));
    return { phase: "compressing", phasePct, overallPct: 5 + Math.round(phasePct * 0.01) };
  }
  m = text.match(/Receiving objects:\s*(\d+)%(?:\s*\((\d+)\/(\d+)\))?(?:,\s*([\d.]+)\s*(bytes|B|KiB|MiB|GiB|KB|MB|GB))?(?:\s*\|\s*([\d.]+)\s*(bytes|B|KiB|MiB|GiB|KB|MB|GB)\/s)?/i);
  if (m) {
    const phasePct = Math.max(0, Math.min(100, Number(m[1]) || 0));
    const current = m[2] ? Number(m[2]) || 0 : 0;
    const total = m[3] ? Number(m[3]) || 0 : 0;
    const receivedBytes = m[4] ? parseHumanBytes(m[4], m[5]) : 0;
    const speedBps = m[6] ? parseHumanBytes(m[6], m[7]) : 0;
    return {
      phase: "receiving",
      phasePct,
      current,
      total,
      receivedBytes,
      speedBps,
      overallPct: 6 + Math.round(phasePct * 0.68)
    };
  }
  m = text.match(/Resolving deltas:\s*(\d+)%/i);
  if (m) {
    const phasePct = Math.max(0, Math.min(100, Number(m[1]) || 0));
    return { phase: "resolving", phasePct, overallPct: 74 + Math.round(phasePct * 0.04) };
  }
  m = text.match(/Updating files:\s*(\d+)%(?:\s*\((\d+)\/(\d+)\))?/i);
  if (m) {
    const phasePct = Math.max(0, Math.min(100, Number(m[1]) || 0));
    const current = m[2] ? Number(m[2]) || 0 : 0;
    const total = m[3] ? Number(m[3]) || 0 : 0;
    return {
      phase: "checkout",
      phasePct,
      current,
      total,
      overallPct: 78 + Math.round(phasePct * 0.08)
    };
  }
  return null;
}

export function computeArchiveDownloadProgress({
  downloadedBytes = 0,
  contentLengthBytes = 0,
  estimatedTotalBytes = 0,
  speedBps = 0,
  basePct = 6,
  spanPct = 72
} = {}) {
  const dl = Math.max(0, Number(downloadedBytes) || 0);
  const cl = Math.max(0, Number(contentLengthBytes) || 0);
  const est = Math.max(0, Number(estimatedTotalBytes) || 0);
  const spd = Math.max(0, Number(speedBps) || 0);
  const base = Math.max(0, Math.min(99, Number(basePct) || 0));
  const span = Math.max(1, Math.min(100 - base, Number(spanPct) || 72));

  let ratio = 0;
  let totalBytes = 0;
  let isEstimated = false;
  let indeterminate = false;

  if (cl > 0) {
    ratio = Math.min(1, dl / cl);
    totalBytes = cl;
  } else if (est > 0) {
    ratio = Math.min(0.96, dl / est);
    totalBytes = est;
    isEstimated = true;
  } else {
    indeterminate = true;
  }

  const percent = indeterminate ? base : Math.min(base + span, base + Math.round(ratio * span));
  const etaSeconds = spd > 0 && totalBytes > dl ? Math.ceil((totalBytes - dl) / spd) : null;
  return {
    percent,
    indeterminate,
    downloadedBytes: dl,
    totalBytes,
    isEstimated,
    speedBps: spd,
    etaSeconds
  };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

export function buildDetachedSyncWorkerSource() {
  return `"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const jobPath = process.argv[2];
if (!jobPath) process.exit(2);
const job = JSON.parse(fs.readFileSync(jobPath, "utf8"));

const BOOT_LOG = job.bootLogFile || path.join(job.appDataDir || path.join(os.homedir(), ".gemini", "antigravity"), "sidecar_data", "gravity-suite-boot.log");

function appendLog(msg) {
  try {
    fs.mkdirSync(path.dirname(BOOT_LOG), { recursive: true });
    fs.appendFileSync(BOOT_LOG, new Date().toISOString() + " [gravity-sync-worker] " + String(msg).replace(/\\r?\\n/g, " | ") + "\\n", "utf8");
  } catch {}
}

function sleepSync(ms) {
  if (!ms || ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

function readJson(p, fb) {
  try {
    if (!fs.existsSync(p)) return fb;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fb;
  }
}

function atomicWriteJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp." + process.pid;
  const content = JSON.stringify(obj, null, 2) + "\\n";
  fs.writeFileSync(tmp, content, "utf8");
  const waits = [0, 120, 260, 500];
  let lastErr = null;
  for (let i = 0; i < waits.length; i++) {
    if (waits[i] > 0) sleepSync(waits[i]);
    try {
      fs.renameSync(tmp, p);
      return;
    } catch (e) {
      lastErr = e;
    }
  }
  try { fs.copyFileSync(tmp, p); } catch (e) { lastErr = e; }
  try { fs.rmSync(tmp, { force: true }); } catch {}
  if (!fs.existsSync(p) && lastErr) throw lastErr;
}

function atomicCopyFile(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = dst + ".tmp." + process.pid;
  fs.copyFileSync(src, tmp);
  const waits = [0, 120, 260, 500];
  let lastErr = null;
  for (let i = 0; i < waits.length; i++) {
    if (waits[i] > 0) sleepSync(waits[i]);
    try {
      fs.renameSync(tmp, dst);
      return;
    } catch (e) {
      lastErr = e;
      if (e && e.code !== "EPERM" && e.code !== "EBUSY" && e.code !== "EACCES") break;
    }
  }
  for (let i = 0; i < waits.length; i++) {
    if (waits[i] > 0) sleepSync(waits[i]);
    try {
      fs.copyFileSync(src, dst);
      try { fs.rmSync(tmp, { force: true }); } catch {}
      return;
    } catch (e) {
      lastErr = e;
    }
  }
  try { fs.rmSync(tmp, { force: true }); } catch {}
  throw lastErr || new Error("copy failed: " + dst);
}

function countFiles(dir) {
  let count = 0;
  try {
    if (!fs.existsSync(dir)) return 0;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) count += countFiles(full);
      else if (ent.isFile() && ent.name !== "sidecar.json") count++;
    }
  } catch {}
  return count;
}

function syncDirContents(srcDir, dstDir, opts) {
  opts = opts || {};
  fs.mkdirSync(dstDir, { recursive: true });
  const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcEntries.map((e) => e.name));
  for (const ent of srcEntries) {
    const sPath = path.join(srcDir, ent.name);
    const dPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      const isUserSeed = Boolean(opts.isHub && ent.name === "user" && path.basename(dstDir) === "dashboard");
      syncDirContents(sPath, dPath, { ...opts, preserveUserFiles: opts.preserveUserFiles || isUserSeed });
    } else if (ent.isFile()) {
      if (ent.name === "sidecar.json") continue;
      if (opts.preserveUserFiles && ent.name === "config.json" && fs.existsSync(dPath)) continue;
      atomicCopyFile(sPath, dPath);
      if (opts.progress) {
        opts.progress.copiedFiles++;
        opts.progress.report(false);
      }
    }
  }
  if (!opts.preserveUserFiles && fs.existsSync(dstDir)) {
    const dstEntries = fs.readdirSync(dstDir, { withFileTypes: true });
    for (const ent of dstEntries) {
      if (ent.name === "sidecar.json" || ent.name.includes(".tmp.")) continue;
      if (!srcNames.has(ent.name)) {
        try { fs.rmSync(path.join(dstDir, ent.name), { recursive: true, force: true }); } catch {}
      }
    }
  }
}

function isElectronPath(p) {
  return /\\.app\\/Contents\\/|Antigravity(?:\\s+Helper)?(?:\\.exe)?$|Electron(?:\\.exe)?$/i.test(String(p || ""));
}

function probeMacNodeCandidate(cand, homeDir) {
  if (!cand || cand === "node" || isElectronPath(cand)) return null;
  try {
    if (!fs.existsSync(cand)) return null;
    const cleanEnv = { HOME: homeDir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
    const info = execFileSync(
      cand,
      ["-e", "const fs=require('fs');const p=process.execPath;let r=p;try{r=fs.realpathSync(p)}catch{};process.stdout.write(process.versions.node+'\\n'+(process.versions.electron?'1':'0')+'\\n'+p+'\\n'+r)"],
      { env: cleanEnv, encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }
    ).trim().split(/\\r?\\n/);
    const ver = info[0] || "";
    const isEl = info[1] === "1";
    const execP = info[2] || "";
    const realP = info[3] || "";
    if (!ver || isEl || isElectronPath(execP) || isElectronPath(realP)) return null;
    const major = parseInt(ver.split(".")[0], 10) || 0;
    if (major < 18) return null;
    let target = realP;
    if (/^(\\/opt\\/homebrew|\\/usr\\/local)\\/(opt\\/node[^/]*\\/)?bin\\/node$/.test(cand)) {
      try {
        execFileSync(cand, ["-e", "process.exit(0)"], { env: cleanEnv, timeout: 3000, stdio: "ignore" });
        target = cand;
      } catch {}
    }
    execFileSync(target, ["-e", "process.exit(0)"], { env: cleanEnv, timeout: 3000, stdio: "ignore" });
    return { ver, major, bin: target };
  } catch {
    return null;
  }
}

function compareNodeVer(a, b) {
  const pa = String(a || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function globBinNodes(dir, subRel) {
  const out = [];
  try {
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const cand = path.join(dir, ent.name, subRel);
      if (fs.existsSync(cand)) out.push(cand);
    }
  } catch {}
  return out;
}

function resolveSafeSidecarCommand(existingCmd, homeDir, appDataDir) {
  if (process.platform === "win32") return "node";
  if (existingCmd === "node") return "node";
  if (existingCmd && !isElectronPath(existingCmd)) {
    const probed = probeMacNodeCandidate(existingCmd, homeDir);
    if (probed) return probed.bin;
  }
  const cands = [
    ...globBinNodes(path.join(homeDir, ".nvm", "versions", "node"), path.join("bin", "node")),
    ...globBinNodes(path.join(homeDir, "Library", "Application Support", "fnm", "node-versions"), path.join("installation", "bin", "node")),
    ...globBinNodes(path.join(homeDir, ".local", "share", "fnm", "node-versions"), path.join("installation", "bin", "node")),
    ...globBinNodes(path.join(homeDir, ".fnm", "node-versions"), path.join("installation", "bin", "node")),
    ...globBinNodes(path.join(homeDir, ".volta", "tools", "image", "node"), path.join("bin", "node")),
    ...globBinNodes(path.join(homeDir, ".asdf", "installs", "nodejs"), path.join("bin", "node")),
    ...globBinNodes(path.join(homeDir, ".local", "share", "mise", "installs", "node"), path.join("bin", "node")),
    ...globBinNodes(path.join(homeDir, ".nodenv", "versions"), path.join("bin", "node")),
    "/opt/homebrew/opt/node@24/bin/node",
    "/opt/homebrew/opt/node@22/bin/node",
    "/opt/homebrew/opt/node@20/bin/node",
    "/opt/homebrew/bin/node",
    "/usr/local/opt/node@22/bin/node",
    "/usr/local/bin/node"
  ];
  let best = null;
  for (const c of cands) {
    const p = probeMacNodeCandidate(c, homeDir);
    if (!p) continue;
    if (!best || compareNodeVer(p.ver, best.ver) > 0) best = p;
  }
  if (!best) return "node";
  if (/\\s/.test(best.bin)) {
    const safeLink = path.join(appDataDir || path.join(homeDir, ".gemini", "antigravity"), "bin", "gravity-node");
    try {
      fs.mkdirSync(path.dirname(safeLink), { recursive: true });
      try { fs.unlinkSync(safeLink); } catch {}
      fs.symlinkSync(best.bin, safeLink);
      execFileSync(safeLink, ["-e", "process.exit(0)"], { env: { HOME: homeDir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout: 3000, stdio: "ignore" });
      return safeLink;
    } catch {}
  }
  return best.bin;
}

const SIDECAR_RELS = [
  ["gravity-hub", "sidecars/dashboard/sidecar.json"],
  ["gravity-explorer", "sidecars/panel/sidecar.json"],
  ["gravity-vault", "sidecars/dock/sidecar.json"]
];

function verifyInstalledSuite(pluginsDst, targetVersion) {
  for (const p of ["gravity-hub", "gravity-explorer", "gravity-vault"]) {
    const pj = readJson(path.join(pluginsDst, p, "plugin.json"), null);
    if (!pj || pj.version !== targetVersion) {
      throw new Error("plugin.json version mismatch for " + p + ": expected " + targetVersion + ", got " + (pj && pj.version));
    }
  }
  const idxPath = path.join(pluginsDst, "gravity-hub", "sidecars", "dashboard", "index.html");
  if (!fs.existsSync(idxPath)) throw new Error("missing index.html after sync");
  const idxTxt = fs.readFileSync(idxPath, "utf8");
  if (!idxTxt.includes("v" + targetVersion)) {
    throw new Error("index.html does not contain v" + targetVersion + " after sync");
  }
  for (const [p, rel] of SIDECAR_RELS) {
    const scPath = path.join(pluginsDst, p, rel);
    const sc = readJson(scPath, null);
    if (!sc || !sc.command) throw new Error("missing sidecar.json command for " + p);
    if (isElectronPath(sc.command)) throw new Error("forbidden Electron/Helper command in " + p + " sidecar.json: " + sc.command);
  }
}

function writeSyncStatus(statusFile, payload) {
  if (!statusFile) return;
  try { atomicWriteJson(statusFile, payload); } catch {}
}

function commitVersionFiles(job, newVer) {
  const dirs = new Set([...(job.hotTargetDirs || []), path.join(job.pluginsDst, "gravity-hub", "sidecars", "dashboard", "user")]);
  for (const d of dirs) {
    try { atomicWriteJson(path.join(d, "suite-version.json"), newVer); } catch {}
  }
  if (job.versionFile) atomicWriteJson(job.versionFile, newVer);
}

function runPureNodeSync() {
  const { tmpDir, pluginsDst, homeDir, appDataDir, hotTargetDirs, targetVersion, newVer } = job;
  const pluginOrder = ["gravity-explorer", "gravity-vault", "gravity-hub"];
  let totalFiles = 0;
  for (const p of pluginOrder) {
    totalFiles += countFiles(path.join(tmpDir, "plugins", p));
  }
  const syncStartedAt = Date.now();
  let lastReportAt = 0;
  const progress = {
    copiedFiles: 0,
    totalFiles,
    currentPlugin: "",
    report(force) {
      const now = Date.now();
      if (!force && now - lastReportAt < 250) return;
      lastReportAt = now;
      const pct = 90 + Math.min(9, Math.round((this.copiedFiles / Math.max(1, this.totalFiles)) * 9));
      writeSyncStatus(job.syncStatusFile, {
        state: "syncing",
        stage: "syncing",
        percent: pct,
        copiedFiles: this.copiedFiles,
        totalFiles: this.totalFiles,
        currentPlugin: this.currentPlugin,
        targetVersion,
        startedAt: syncStartedAt,
        updatedAt: now
      });
    }
  };
  progress.report(true);

  for (const p of pluginOrder) {
    const src = path.join(tmpDir, "plugins", p);
    const dst = path.join(pluginsDst, p);
    if (!fs.existsSync(src)) throw new Error("missing source plugin dir: " + p);
    progress.currentPlugin = p;
    progress.report(true);
    syncDirContents(src, dst, { isHub: p === "gravity-hub", preserveUserFiles: false, progress });
  }
  progress.report(true);

  for (const [p, rel] of SIDECAR_RELS) {
    const srcSc = path.join(tmpDir, "plugins", p, rel);
    const dstSc = path.join(pluginsDst, p, rel);
    const existing = readJson(dstSc, null);
    const merged = readJson(srcSc, {});
    merged.command = resolveSafeSidecarCommand(existing && existing.command, homeDir, appDataDir);
    atomicWriteJson(dstSc, merged);
  }

  const hotDirs = new Set([...(hotTargetDirs || []), path.join(pluginsDst, "gravity-hub", "sidecars", "dashboard", "user")]);
  for (const d of hotDirs) {
    fs.mkdirSync(d, { recursive: true });
    for (const f of ["custom.css", "custom.js"]) {
      const sf = path.join(tmpDir, "plugin_data", "gravity-hub", f);
      if (fs.existsSync(sf)) atomicCopyFile(sf, path.join(d, f));
    }
    const cfgSrc = path.join(tmpDir, "plugin_data", "gravity-hub", "config.json");
    const cfgDst = path.join(d, "config.json");
    if (fs.existsSync(cfgSrc) && !fs.existsSync(cfgDst)) {
      atomicCopyFile(cfgSrc, cfgDst);
    }
    const lrPath = path.join(d, "suite-last-route.json");
    if (fs.existsSync(lrPath)) {
      const lrRaw = readJson(lrPath, null);
      if (lrRaw && typeof lrRaw === "object" && lrRaw.enabled !== false) {
        atomicWriteJson(lrPath, {
          enabled: false,
          route: typeof lrRaw.route === "string" ? lrRaw.route : "",
          title: typeof lrRaw.title === "string" ? lrRaw.title : "",
          savedAt: Number(lrRaw.savedAt) || 0
        });
      }
    }
  }

  verifyInstalledSuite(pluginsDst, targetVersion);
  commitVersionFiles(job, newVer);
  return { copiedFiles: progress.copiedFiles, totalFiles: progress.totalFiles };
}

function runScriptFallback() {
  const cleanEnv = { ...process.env };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  if (process.platform === "win32") {
    const ps = path.join(job.tmpDir, "install-win.ps1");
    execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, "-UpdateOnly"], {
      cwd: job.tmpDir,
      env: cleanEnv,
      timeout: 240000,
      windowsHide: true,
      stdio: "ignore"
    });
  } else {
    const sh = path.join(job.tmpDir, "install-mac.sh");
    execFileSync("/bin/bash", [sh, "--update-only"], {
      cwd: job.tmpDir,
      env: cleanEnv,
      timeout: 240000,
      stdio: "ignore"
    });
  }
  verifyInstalledSuite(job.pluginsDst, job.targetVersion);
  commitVersionFiles(job, job.newVer);
}

(function main() {
  try {
    sleepSync(Number(job.delayMs) || 0);
    try {
      const stats = runPureNodeSync() || {};
      const now = Date.now();
      writeSyncStatus(job.syncStatusFile, {
        state: "done",
        stage: "done",
        ok: true,
        percent: 100,
        copiedFiles: Number(stats.copiedFiles) || 0,
        totalFiles: Number(stats.totalFiles) || 0,
        version: job.targetVersion,
        verified: true,
        via: "node-worker",
        finishedAt: now,
        updatedAt: now
      });
      appendLog("sync ok via=node-worker version=" + job.targetVersion);
    } catch (firstErr) {
      const msg1 = firstErr && firstErr.message ? firstErr.message : String(firstErr);
      appendLog("pure-node sync failed (" + msg1 + "), fallback=" + Boolean(job.allowScriptFallback));
      if (!job.allowScriptFallback) throw firstErr;
      runScriptFallback();
      const now = Date.now();
      writeSyncStatus(job.syncStatusFile, {
        state: "done",
        stage: "done",
        ok: true,
        percent: 100,
        version: job.targetVersion,
        verified: true,
        via: "script-fallback",
        finishedAt: now,
        updatedAt: now
      });
      appendLog("sync ok via=script-fallback version=" + job.targetVersion);
    }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const now = Date.now();
    writeSyncStatus(job.syncStatusFile, {
      state: "error",
      stage: "error",
      ok: false,
      targetVersion: job.targetVersion,
      error: msg,
      finishedAt: now,
      updatedAt: now
    });
    appendLog("sync FAILED version=" + job.targetVersion + " err=" + msg);
    process.exitCode = 1;
  } finally {
    try { if (job.tmpDir) fs.rmSync(job.tmpDir, { recursive: true, force: true }); } catch {}
    try { if (job.archivePath) fs.rmSync(job.archivePath, { force: true }); } catch {}
    try { if (job.workerPath) fs.rmSync(job.workerPath, { force: true }); } catch {}
    try { fs.rmSync(jobPath, { force: true }); } catch {}
  }
})();
`;
}

export function getSafeExecCwd() {
  for (const candidate of [os.tmpdir(), os.homedir()]) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {}
  }
  return process.platform === "win32" ? "C:\\" : "/";
}

function ensureValidProcessCwd() {
  try {
    const cur = process.cwd();
    if (cur && fs.existsSync(cur)) return cur;
  } catch {}
  const safe = getSafeExecCwd();
  try {
    process.chdir(safe);
  } catch {}
  return safe;
}

function detectSystemProxyEnv() {
  const proxy = {
    HTTP_PROXY: process.env.HTTP_PROXY || process.env.http_proxy || "",
    HTTPS_PROXY: process.env.HTTPS_PROXY || process.env.https_proxy || "",
    ALL_PROXY: process.env.ALL_PROXY || process.env.all_proxy || "",
    NO_PROXY: process.env.NO_PROXY || process.env.no_proxy || "127.0.0.1,localhost,::1"
  };

  if (proxy.HTTPS_PROXY || proxy.HTTP_PROXY || proxy.ALL_PROXY) {
    if (!proxy.HTTPS_PROXY && proxy.HTTP_PROXY) proxy.HTTPS_PROXY = proxy.HTTP_PROXY;
    if (!proxy.HTTP_PROXY && proxy.HTTPS_PROXY) proxy.HTTP_PROXY = proxy.HTTPS_PROXY;
    return proxy;
  }

  if (process.platform === "darwin") {
    try {
      const out = execFileSync("scutil", ["--proxy"], { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
      const getVal = (key) => {
        const m = out.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, "m"));
        return m ? m[1].trim() : "";
      };
      if (getVal("HTTPSEnable") === "1") {
        const host = getVal("HTTPSProxy");
        const port = getVal("HTTPSPort");
        if (host && port) proxy.HTTPS_PROXY = `http://${host}:${port}`;
      }
      if (getVal("HTTPEnable") === "1") {
        const host = getVal("HTTPProxy");
        const port = getVal("HTTPPort");
        if (host && port) proxy.HTTP_PROXY = `http://${host}:${port}`;
      }
      if (getVal("SOCKSEnable") === "1") {
        const host = getVal("SOCKSProxy");
        const port = getVal("SOCKSPort");
        if (host && port) proxy.ALL_PROXY = `socks5://${host}:${port}`;
      }
      if (!proxy.HTTPS_PROXY && proxy.HTTP_PROXY) proxy.HTTPS_PROXY = proxy.HTTP_PROXY;
      if (!proxy.HTTP_PROXY && proxy.HTTPS_PROXY) proxy.HTTP_PROXY = proxy.HTTPS_PROXY;
    } catch {}
  } else if (process.platform === "win32") {
    try {
      const out = execFileSync(
        "reg",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
        { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 2000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
      );
      const enMatch = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
      const srvMatch = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
      if (enMatch && parseInt(enMatch[1], 16) === 1 && srvMatch) {
        const raw = srvMatch[1].trim();
        let httpP = "";
        let httpsP = "";
        if (raw.includes("=")) {
          for (const part of raw.split(";")) {
            const [k, v] = part.split("=");
            if (!k || !v) continue;
            const kl = k.trim().toLowerCase();
            const val = v.trim();
            if (kl === "https") httpsP = /^https?:\/\//i.test(val) ? val : `http://${val}`;
            if (kl === "http") httpP = /^https?:\/\//i.test(val) ? val : `http://${val}`;
            if (kl === "socks") proxy.ALL_PROXY = /^socks/i.test(val) ? val : `socks5://${val}`;
          }
        } else {
          const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
          httpP = normalized;
          httpsP = normalized;
        }
        proxy.HTTP_PROXY = httpP || httpsP;
        proxy.HTTPS_PROXY = httpsP || httpP;
      }
    } catch {}
  }

  return proxy;
}

export function buildProxyChildEnv(extra = {}) {
  const proxyEnv = detectSystemProxyEnv();
  const childEnv = { ...process.env, ...extra };
  if (proxyEnv.HTTPS_PROXY) {
    childEnv.HTTPS_PROXY = proxyEnv.HTTPS_PROXY;
    childEnv.https_proxy = proxyEnv.HTTPS_PROXY;
  }
  if (proxyEnv.HTTP_PROXY) {
    childEnv.HTTP_PROXY = proxyEnv.HTTP_PROXY;
    childEnv.http_proxy = proxyEnv.HTTP_PROXY;
  }
  if (!proxyEnv.HTTPS_PROXY && !proxyEnv.HTTP_PROXY && proxyEnv.ALL_PROXY) {
    const socks = proxyEnv.ALL_PROXY.replace(/^socks5:\/\//i, "socks5h://");
    childEnv.ALL_PROXY = socks;
    childEnv.all_proxy = socks;
  }
  if (proxyEnv.NO_PROXY) {
    childEnv.NO_PROXY = proxyEnv.NO_PROXY;
    childEnv.no_proxy = proxyEnv.NO_PROXY;
  }
  return childEnv;
}

function resolveAgyCliPath() {
  const home = os.homedir();
  const candidates = process.platform === "win32"
    ? [
        path.join(home, ".gemini", "bin", "agy.exe"),
        path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy", "bin", "agy.exe"),
        path.join(home, ".local", "bin", "agy.exe")
      ]
    : [
        path.join(home, ".local", "bin", "agy"),
        path.join(home, ".gemini", "bin", "agy"),
        "/opt/homebrew/bin/agy",
        "/usr/local/bin/agy"
      ];

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }

  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const arg = process.platform === "win32" ? "agy.exe" : "agy";
    const out = execFileSync(cmd, [arg], { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    const first = out.split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  } catch {}
  return null;
}

function shellEscapePosix(str) {
  return "'" + String(str).replace(/'/g, "'\\''") + "'";
}

function appleScriptEscape(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function launchAgyCli({ cwd, model, dryRun } = {}) {
  const cliPath = resolveAgyCliPath();
  if (!cliPath) {
    return {
      ok: false,
      installed: false,
      error: "未检测到 agy CLI，请先在终端安装官方 agy CLI（macOS: ~/.local/bin/agy，Windows: ~/.gemini/bin/agy.exe）"
    };
  }

  let targetCwd = typeof cwd === "string" && cwd.trim() ? cwd.trim() : "";
  if (targetCwd.startsWith("file://")) {
    try {
      targetCwd = decodeURIComponent(new URL(targetCwd).pathname);
      if (process.platform === "win32" && /^\/[A-Za-z]:/.test(targetCwd)) targetCwd = targetCwd.slice(1);
    } catch {}
  }
  if (!targetCwd || !fs.existsSync(targetCwd) || !fs.statSync(targetCwd).isDirectory()) {
    targetCwd = os.homedir();
  }

  const extraArgs = [];
  if (typeof model === "string" && model.trim() && !/[\r\n\0]/.test(model)) {
    extraArgs.push("--model", model.trim());
  }

  const proxyEnv = detectSystemProxyEnv();

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      installed: true,
      cliPath,
      cwd: targetCwd,
      platform: process.platform,
      args: extraArgs,
      proxy: proxyEnv
    };
  }

  try {
    if (process.platform === "darwin") {
      const exportsList = [
        "TERM=xterm-256color",
        "COLORTERM=truecolor",
        `NO_PROXY=${shellEscapePosix(proxyEnv.NO_PROXY)}`,
        `no_proxy=${shellEscapePosix(proxyEnv.NO_PROXY)}`
      ];
      if (proxyEnv.HTTP_PROXY) {
        exportsList.push(`HTTP_PROXY=${shellEscapePosix(proxyEnv.HTTP_PROXY)}`, `http_proxy=${shellEscapePosix(proxyEnv.HTTP_PROXY)}`);
      }
      if (proxyEnv.HTTPS_PROXY) {
        exportsList.push(`HTTPS_PROXY=${shellEscapePosix(proxyEnv.HTTPS_PROXY)}`, `https_proxy=${shellEscapePosix(proxyEnv.HTTPS_PROXY)}`);
      }
      if (proxyEnv.ALL_PROXY) {
        exportsList.push(`ALL_PROXY=${shellEscapePosix(proxyEnv.ALL_PROXY)}`, `all_proxy=${shellEscapePosix(proxyEnv.ALL_PROXY)}`);
      }
      const cliInvoke = [shellEscapePosix(cliPath), ...extraArgs.map(shellEscapePosix)].join(" ");
      const shellCmd = `cd ${shellEscapePosix(targetCwd)} && export ${exportsList.join(" ")} && unset NO_COLOR && ${cliInvoke}`;
      const escapedCmd = appleScriptEscape(shellCmd);
      const script = [
        'set wasRunning to application "Terminal" is running',
        'tell application "Terminal"',
        '  activate',
        '  if wasRunning then',
        `    do script "${escapedCmd}"`,
        '  else',
        '    if (count of windows) > 0 then',
        `      do script "${escapedCmd}" in front window`,
        '    else',
        `      do script "${escapedCmd}"`,
        '    end if',
        '  end if',
        'end tell'
      ].join("\n");
      const child = spawn("osascript", ["-e", script], { detached: true, stdio: "ignore" });
      child.unref();
      return {
        ok: true,
        installed: true,
        terminal: "Terminal.app",
        cliPath,
        cwd: targetCwd,
        proxyApplied: Boolean(proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY),
        proxyUrl: proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY || ""
      };
    }

    if (process.platform === "win32") {
      const childEnv = { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", NO_PROXY: proxyEnv.NO_PROXY };
      delete childEnv.NO_COLOR;
      const setLines = [];
      if (proxyEnv.HTTP_PROXY) {
        childEnv.HTTP_PROXY = proxyEnv.HTTP_PROXY;
        childEnv.http_proxy = proxyEnv.HTTP_PROXY;
        setLines.push(`set "HTTP_PROXY=${proxyEnv.HTTP_PROXY}"`);
      }
      if (proxyEnv.HTTPS_PROXY) {
        childEnv.HTTPS_PROXY = proxyEnv.HTTPS_PROXY;
        childEnv.https_proxy = proxyEnv.HTTPS_PROXY;
        setLines.push(`set "HTTPS_PROXY=${proxyEnv.HTTPS_PROXY}"`);
      }
      if (proxyEnv.ALL_PROXY) {
        childEnv.ALL_PROXY = proxyEnv.ALL_PROXY;
        childEnv.all_proxy = proxyEnv.ALL_PROXY;
        setLines.push(`set "ALL_PROXY=${proxyEnv.ALL_PROXY}"`);
      }
      const argsStr = extraArgs.map((a) => `"${a.replace(/"/g, "")}"`).join(" ");
      const cmdInner = [...setLines, `"${cliPath}"${argsStr ? " " + argsStr : ""}`].join(" && ");
      let hasWt = false;
      try {
        execFileSync("where.exe", ["wt.exe"], { timeout: 1500, stdio: "ignore" });
        hasWt = true;
      } catch {}
      if (hasWt) {
        const child = spawn("wt.exe", ["-d", targetCwd, "cmd", "/k", cmdInner], {
          cwd: targetCwd,
          env: childEnv,
          detached: true,
          stdio: "ignore",
          windowsHide: false
        });
        child.unref();
        return {
          ok: true,
          installed: true,
          terminal: "Windows Terminal",
          cliPath,
          cwd: targetCwd,
          proxyApplied: Boolean(proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY),
          proxyUrl: proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY || ""
        };
      }
      const child = spawn("cmd.exe", ["/c", "start", "", "/D", targetCwd, "cmd.exe", "/k", cmdInner], {
        cwd: targetCwd,
        env: childEnv,
        detached: true,
        stdio: "ignore",
        windowsHide: false
      });
      child.unref();
      return {
        ok: true,
        installed: true,
        terminal: "cmd.exe",
        cliPath,
        cwd: targetCwd,
        proxyApplied: Boolean(proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY),
        proxyUrl: proxyEnv.HTTPS_PROXY || proxyEnv.HTTP_PROXY || proxyEnv.ALL_PROXY || ""
      };
    }

    return { ok: false, installed: true, error: `暂不支持在 ${process.platform} 自动拉起终端` };
  } catch (err) {
    return { ok: false, installed: true, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchRemoteVersionJson(branch = DEFAULT_UPDATE_BRANCH) {
  const remoteUrl = buildRemoteVersionUrl(branch);
  const childEnv = buildProxyChildEnv();

  // 1. 优先尝试 curl（自动注入检测到的系统代理，4 秒超时）
  try {
    const out = await new Promise((resolve, reject) => {
      execFile(
        process.platform === "win32" ? "curl.exe" : "curl",
        ["-fsSL", "--max-time", "4", `${remoteUrl}?t=${Date.now()}`],
        { cwd: getSafeExecCwd(), encoding: "utf8", env: childEnv, timeout: 4500, windowsHide: true },
        (err, stdout) => {
          if (err) reject(err);
          else resolve(stdout);
        }
      );
    });
    const parsed = JSON.parse(String(out || "").trim());
    if (parsed && typeof parsed.version === "string") return parsed;
  } catch {}

  // 2. 回退到 Node 原生 fetch（4 秒超时）
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const resp = await fetch(`${remoteUrl}?t=${Date.now()}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const parsed = await resp.json();
      if (parsed && typeof parsed.version === "string") return parsed;
    }
  } catch {}

  return null;
}

export function initSuiteExtensions({
  dataDir,
  pluginRoot,
  reloadAll,
  accountVault,
  oauthConfig = null,
  syncHostAccounts = null,
  recordAccountSwitch,
  reloadHostWindow,
  triggerHostQuotaRefresh = null,
  triggerHostAuthSync = null,
  probeHostLsQuota = null,
  queryHostAgentBusy = null,
  isCdpConnected = null,
  syncHostSplashConfig = null,
  pushHostSplashEvent = null,
  getLocalAnalyticsOverview = null,
  conversationsDir: conversationsDirOverride = "",
  quotaSweepCooldownMs = 5 * 60 * 1000,
  quotaSweepPollDelaysMs = [250, 650, 1000, 1200],
  quotaSweepRestoreDelaysMs = [250, 600, 900, 1200],
  disableThemeBeforeUninstall
}) {
  ensureValidProcessCwd();
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR || path.join(os.homedir(), ".gemini", "antigravity");
  const isBridgeTestEnv = Boolean(
    process.env.NODE_TEST_CONTEXT || path.resolve(dataDir).startsWith(path.resolve(os.tmpdir()))
  );
  const bootLogFile = path.join(appDataDir, "sidecar_data", "gravity-suite-boot.log");
  function appendHubBootLog(msg) {
    try {
      fs.mkdirSync(path.dirname(bootLogFile), { recursive: true });
      const line = `${new Date().toISOString()} [gravity-hub] pid=${process.pid} node=${process.version} exec=${process.execPath} ${String(msg).replace(/\r?\n/g, " | ")}\n`;
      fs.appendFileSync(bootLogFile, line, "utf8");
    } catch {}
  }
  if (!process.__gravityHubLogHooked) {
    process.__gravityHubLogHooked = true;
    process.on("uncaughtException", (err) => {
      appendHubBootLog(`uncaughtException: ${err?.stack || err?.message || err}`);
      console.error("[gravity-hub] uncaughtException:", err);
      process.exit(1);
    });
    process.on("unhandledRejection", (reason) => {
      appendHubBootLog(`unhandledRejection: ${reason?.stack || reason?.message || reason}`);
      console.error("[gravity-hub] unhandledRejection:", reason);
    });
  }
  appendHubBootLog(`boot port=${process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || ""} ls=${process.env.ANTIGRAVITY_LS_ADDRESS || ""}`);

  // 自动从旧版 nebula-hub / aura-dashboard 平滑迁移用户配置与账号备选库数据
  try {
    const legacyDirs = [
      path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "nebula-hub"),
      path.join(os.homedir(), ".gemini", "antigravity", "sidecar_data", "nebula-hub", "dashboard"),
      path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "aura-dashboard"),
      path.join(os.homedir(), ".gemini", "antigravity", "sidecar_data", "aura-dashboard", "dashboard")
    ];
    fs.mkdirSync(dataDir, { recursive: true });
    const migrateFiles = [
      "accounts_vault.json",
      "account_timeline.json",
      "suite-auto-switch.json",
      "suite-last-route.json",
      "suite-update-state.json",
      "suite-account-prefs.json",
      "suite-auto-compact.json",
      "suite-tps-monitor.json"
    ];
    for (const lDir of legacyDirs) {
      if (!fs.existsSync(lDir)) continue;
      for (const f of migrateFiles) {
        const srcF = path.join(lDir, f);
        const dstF = path.join(dataDir, f);
        if (fs.existsSync(srcF) && !fs.existsSync(dstF)) {
          try { fs.copyFileSync(srcF, dstF); } catch {}
        }
      }
    }
  } catch {}

  const rulesPath = path.join(pluginRoot, "rules", "AGENTS.md");
  const versionFile = path.join(dataDir, "suite-version.json");
  const syncStatusFile = path.join(dataDir, "suite-sync-status.json");
  const updateStateFile = path.join(dataDir, "suite-update-state.json");
  const autoSwitchFile = path.join(dataDir, "suite-auto-switch.json");
  const autoResumeFile = path.join(dataDir, "suite-auto-resume.json");
  const conversationsDir = String(conversationsDirOverride || path.join(appDataDir, "conversations")).trim();
  const lastRouteFile = path.join(dataDir, "suite-last-route.json");
  const accountPrefsFile = path.join(dataDir, "suite-account-prefs.json");
  const autoCompactFile = path.join(dataDir, "suite-auto-compact.json");
  const quotaCacheFile = path.join(dataDir, "suite-quota-cache.json");
  const tpsMonitorFile = path.join(dataDir, "suite-tps-monitor.json");
  const historyPrefsFile = path.join(dataDir, "suite-history-prefs.json");
  const splashConfigFile = path.join(dataDir, "suite-splash.json");
  const splashWallpapersDir = path.join(dataDir, "splash-wallpapers");
  const builtinSplashDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "presets-splash");
  const SPLASH_MAX_FILE_BYTES = 16 * 1024 * 1024;
  const SPLASH_MAX_WALLPAPERS = 20;
  const SPLASH_PENDING_TTL_MS = 25000;
  const BUILTIN_SPLASH_PRESETS = [
    // === 保留的 40 款原生真 4K 无黑边精选 ===
    { id: "builtin_genshin_raiden", category: "genshin", categoryLabel: "原神", name: "雷电将军 · 一心净土", enTag: "R A I D E N  S H O G U N", greeting: "欢迎回来，旅行者", accent: "#b388ff", tags: "原神 御姐 紫黑 雷电 华服 高跟", filename: "genshin_raiden.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_hutao", category: "genshin", categoryLabel: "原神", name: "胡桃 · 蝶引来生", enTag: "H U  T A O", greeting: "欢迎回来，旅行者", accent: "#ff7058", tags: "原神 可爱 黑红 蝴蝶 璃月", filename: "genshin_hutao.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_kazuha", category: "genshin", categoryLabel: "原神", name: "稻妻花火 · 万叶夏夜", enTag: "I N A Z U M A  N I G H T", greeting: "欢迎回来，旅行者", accent: "#fb923c", tags: "原神 稻妻 花火 枫叶 夜景", filename: "genshin_kazuha.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_elysia", category: "honkai3", categoryLabel: "崩坏3", name: "爱莉希雅 · 粉色星海", enTag: "E L Y S I A", greeting: "欢迎回来，舰长", accent: "#f48fb1", tags: "崩坏3 粉发 礼服 优雅 浪漫", filename: "honkai_elysia.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_kimi", category: "anime", categoryLabel: "日漫精选", name: "你的名字 · 彗星黄昏", enTag: "K I M I  N O  N A  W A", greeting: "黄昏之时，欢迎回来", accent: "#93c5fd", tags: "日漫 新海诚 彗星 黄昏 星空", filename: "anime_kimi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_train", category: "anime", categoryLabel: "日漫精选", name: "千与千寻 · 海上小屋", enTag: "S P I R I T E D  A W A Y", greeting: "下一站，灵感启程", accent: "#67e8f9", tags: "日漫 宫崎骏 治愈 海面 吉卜力", filename: "anime_train.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_ningguang", category: "genshin", categoryLabel: "原神", name: "凝光 · 纱中幽兰", enTag: "N I N G G U A N G", greeting: "欢迎回来，旅行者", accent: "#f5c26b", tags: "原神 御姐 晚礼服 高跟 璃月 优雅", filename: "genshin_ningguang.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_yelan", category: "genshin", categoryLabel: "原神", name: "夜兰 · 兰生幽谷", enTag: "Y E L A N", greeting: "欢迎回来，旅行者", accent: "#38bdf8", tags: "原神 御姐 黑丝 高跟 魅影 蓝黑", filename: "genshin_yelan.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_yae", category: "genshin", categoryLabel: "原神", name: "八重神子 · 浮世笑百姿", enTag: "Y A E  M I K O", greeting: "欢迎回来，旅行者", accent: "#f48fb1", tags: "原神 御姐 巫女 粉发 优雅 狐耳", filename: "genshin_yae.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_lisa", category: "genshin", categoryLabel: "原神", name: "丽莎 · 蔷薇魔女", enTag: "L I S A  M I N C I", greeting: "欢迎回来，旅行者", accent: "#a78bfa", tags: "原神 御姐 黑丝 高跟 魔女 紫金", filename: "genshin_lisa.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_beidou", category: "genshin", categoryLabel: "原神", name: "北斗 · 无冕龙王", enTag: "B E I D O U", greeting: "欢迎回来，旅行者", accent: "#fb7185", tags: "原神 御姐 长靴 红黑 旗袍 飒爽", filename: "genshin_beidou.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_clorinde", category: "genshin", categoryLabel: "原神", name: "克洛琳德 · 秉烛猎影", enTag: "C L O R I N D E", greeting: "欢迎回来，旅行者", accent: "#818cf8", tags: "原神 御姐 黑丝 长靴 枫丹 优雅", filename: "genshin_clorinde.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_rita", category: "honkai3", categoryLabel: "崩坏3", name: "丽塔 · 失落迷迭", enTag: "R I T A  R O S S W E I S S E", greeting: "欢迎回来，舰长", accent: "#c084fc", tags: "崩坏3 御姐 黑丝 蕾丝 高跟 礼裙", filename: "honkai_rita.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_eden", category: "honkai3", categoryLabel: "崩坏3", name: "伊甸 · 黄金璀璨", enTag: "E D E N", greeting: "欢迎回来，舰长", accent: "#fb7185", tags: "崩坏3 御姐 晚礼服 丝绒 高跟 歌姬", filename: "honkai_eden.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_hsr_kafka", category: "hsr", categoryLabel: "星穹铁道", name: "卡芙卡 · 蛛网余韵", enTag: "K A F K A", greeting: "欢迎回来，开拓者", accent: "#c084fc", tags: "星穹铁道 御姐 黑丝 高跟 大衣 紫红", filename: "hsr_kafka.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_hsr_blackswan", category: "hsr", categoryLabel: "星穹铁道", name: "黑天鹅 · 溯忆星纱", enTag: "B L A C K  S W A N", greeting: "欢迎回来，开拓者", accent: "#a78bfa", tags: "星穹铁道 御姐 黑丝 礼裙 塔罗 紫蓝", filename: "hsr_blackswan.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_hsr_jade", category: "hsr", categoryLabel: "星穹铁道", name: "翡翠 · 慈玉典押", enTag: "J A D E", greeting: "欢迎回来，开拓者", accent: "#d8b4fe", tags: "星穹铁道 御姐 黑丝 高跟 礼帽 优雅", filename: "hsr_jade.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_hsr_acheron", category: "hsr", categoryLabel: "星穹铁道", name: "黄泉 · 残梦尽染", enTag: "A C H E R O N", greeting: "欢迎回来，开拓者", accent: "#e879f9", tags: "星穹铁道 御姐 长靴 紫刀 冷艳", filename: "hsr_acheron.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_zzz_janedoe", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "简·杜 · 暗夜游刃", enTag: "J A N E  D O E", greeting: "欢迎回来，绳匠", accent: "#f43f5e", tags: "绝区零 御姐 黑丝 高跟 长靴 都市", filename: "zzz_janedoe.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_zzz_yanagi", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "月城柳 · 苍月执刃", enTag: "T S U K I S H I R O  Y A N A G I", greeting: "欢迎回来，绳匠", accent: "#f48fb1", tags: "绝区零 御姐 黑丝 眼镜 高跟 干练", filename: "zzz_yanagi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_zzz_evelyn", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "伊芙琳 · 夜幕契约", enTag: "E V E L Y N", greeting: "欢迎回来，绳匠", accent: "#fb923c", tags: "绝区零 御姐 黑丝 高跟 晚装 金发", filename: "zzz_evelyn.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_zzz_astrayao", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "耀嘉音 · 璀璨星途", enTag: "A S T R A  Y A O", greeting: "欢迎回来，绳匠", accent: "#fbbf24", tags: "绝区零 晚礼服 高跟 歌姬 可爱 华丽", filename: "zzz_astrayao.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_ak_kaltsit", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "凯尔希 · 残烬医影", enTag: "K A L ' T S I T", greeting: "欢迎回来，博士", accent: "#6ee7b7", tags: "明日方舟 御姐 长裙 白发 冷峻 医者", filename: "ak_kaltsit.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_ak_skadi", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "斯卡蒂 · 浊心海歌", enTag: "S K A D I", greeting: "欢迎回来，博士", accent: "#fb7185", tags: "明日方舟 御姐 礼服 白发 红裙 深海", filename: "ak_skadi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_bibidong", category: "donghua", categoryLabel: "国漫风华", name: "比比东 · 武魂教皇", enTag: "B I  B I  D O N G", greeting: "欢迎回来，大人", accent: "#a78bfa", tags: "国漫 斗罗大陆 御姐 高跟 权杖 紫金", filename: "dh_bibidong.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_baiyuekui", category: "donghua", categoryLabel: "国漫风华", name: "白月魁 · 灵笼白老板", enTag: "B A I  Y U E  K U I", greeting: "欢迎回来，幸存者", accent: "#e2e8f0", tags: "国漫 灵笼 御姐 白发 长靴 飒爽", filename: "dh_baiyuekui.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_yaoyue", category: "donghua", categoryLabel: "国漫风华", name: "邀月 · 移花宫主", enTag: "Y A O  Y U E", greeting: "欢迎回来，公子", accent: "#93c5fd", tags: "国漫 古风 御姐 月白 华服 清冷", filename: "dh_yaoyue.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_haitang", category: "donghua", categoryLabel: "国漫风华", name: "海棠朵朵 · 北齐圣女", enTag: "H A I  T A N G", greeting: "欢迎回来，公子", accent: "#7dd3fc", tags: "国漫 古风 侠女 素衣 洒脱", filename: "dh_haitang.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_silili", category: "donghua", categoryLabel: "国漫风华", name: "司理理 · 绯衣倾城", enTag: "S I  L I  L I", greeting: "欢迎回来，公子", accent: "#f43f5e", tags: "国漫 古风 红衣 华服 绝美 优雅", filename: "dh_silili.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_makima", category: "anime", categoryLabel: "日漫精选", name: "玛奇玛 · 绯瞳支配", enTag: "M A K I M A", greeting: "欢迎回来，创作者", accent: "#f43f5e", tags: "日漫 电锯人 御姐 西装 优雅 气场", filename: "anime_makima.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_nami", category: "anime", categoryLabel: "日漫精选", name: "娜美 · 晴海航海士", enTag: "N A M I", greeting: "欢迎回来，创作者", accent: "#fb923c", tags: "日漫 海贼王 橙发 明朗 长靴 活力", filename: "anime_nami.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_a2", category: "games", categoryLabel: "游戏女神", name: "A2 · 孤羽银锋", enTag: "Y O R H A  A 2", greeting: "欢迎回来，操作员", accent: "#cbd5e1", tags: "游戏 尼尔 御姐 银发 长靴 冷艳", filename: "game_a2.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_tifa", category: "games", categoryLabel: "游戏女神", name: "蒂法 · 第七天堂", enTag: "T I F A  L O C K H A R T", greeting: "欢迎回来，伙伴", accent: "#60a5fa", tags: "游戏 最终幻想7 御姐 格斗 黑发 长靴", filename: "game_tifa.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_cammy", category: "games", categoryLabel: "游戏女神", name: "嘉米 · 苍鹰特工", enTag: "C A M M Y", greeting: "欢迎回来，挑战者", accent: "#6ee7b7", tags: "游戏 街霸 金发 长靴 飒爽 经典", filename: "game_cammy.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_morrigan", category: "games", categoryLabel: "游戏女神", name: "莫莉卡 · 夜翼幻影", enTag: "M O R R I G A N", greeting: "欢迎回来，夜行者", accent: "#34d399", tags: "游戏 恶魔战士 御姐 黑丝 翼装 暗夜", filename: "game_morrigan.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_adawong", category: "games", categoryLabel: "游戏女神", name: "艾达·王 · 绯影特工", enTag: "A D A  W O N G", greeting: "欢迎回来，特工", accent: "#f43f5e", tags: "游戏 生化危机 御姐 旗袍 高跟 红黑", filename: "game_adawong.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_takao", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "高雄 · 苍刃凛风", enTag: "T A K A O", greeting: "欢迎回来，指挥官", accent: "#93c5fd", tags: "碧蓝航线 御姐 黑丝 长刀 制服 凛冽", filename: "gacha_takao.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_belfast", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "贝尔法斯特 · 皇家女仆", enTag: "B E L F A S T", greeting: "欢迎回来，主人", accent: "#cbd5e1", tags: "碧蓝航线 御姐 白丝 礼裙 银发 优雅", filename: "gacha_belfast.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_raikou", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "源赖光 · 雷霆华装", enTag: "M I N A M O T O  R A I K O U", greeting: "欢迎回来，御主", accent: "#c084fc", tags: "FGO 御姐 紫装 和风 高跟 华丽", filename: "gacha_raikou.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_rapi", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "拉毗 · 破晓战线", enTag: "R A P I  N I K K E", greeting: "欢迎回来，指挥官", accent: "#fb7185", tags: "NIKKE 御姐 黑丝 长靴 制服 干练", filename: "gacha_rapi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },

    // === 替换升级的 60 款原生真 4K 无黑边精选 ===
    { id: "builtin_genshin_keqing", category: "genshin", categoryLabel: "原神", name: "刻晴 · 霓裾翩跹", enTag: "K E Q I N G", greeting: "欢迎回来，旅行者", accent: "#9e7aa6", tags: "原神 可爱 黑丝 晚礼服 紫金 4K", filename: "genshin_keqing.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_arlecchino", category: "genshin", categoryLabel: "原神", name: "阿蕾奇诺 · 厄月孤灯", enTag: "A R L E C C H I N O", greeting: "欢迎回来，旅行者", accent: "#868290", tags: "原神 御姐 西装 长靴 高跟 4K", filename: "genshin_arlecchino.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_furina", category: "genshin", categoryLabel: "原神", name: "芙宁娜 · 众水之诗", enTag: "F U R I N A", greeting: "欢迎回来，旅行者", accent: "#688cad", tags: "原神 可爱 礼服 白丝 蓝金 4K", filename: "genshin_furina.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_nahida", category: "genshin", categoryLabel: "原神", name: "纳西妲 · 净善梦境", enTag: "N A H I D A", greeting: "欢迎回来，旅行者", accent: "#88935d", tags: "原神 清新 碧绿 须弥 梦境 4K", filename: "genshin_nahida.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_zhongli", category: "genshin", categoryLabel: "原神", name: "钟离 · 尘世闲游", enTag: "Z H O N G L I", greeting: "欢迎回来，旅行者", accent: "#79636e", tags: "原神 璃月 黑金 岩神 优雅 4K", filename: "genshin_zhongli.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_jean", category: "genshin", categoryLabel: "原神", name: "琴 · 蒲公英骑士", enTag: "J E A N", greeting: "欢迎回来，旅行者", accent: "#ae846d", tags: "原神 御姐 长靴 骑士 蒙德 4K", filename: "genshin_jean.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_genshin_shenhe", category: "genshin", categoryLabel: "原神", name: "申鹤 · 孤辰茕怀", enTag: "S H E N H E", greeting: "欢迎回来，旅行者", accent: "#987b81", tags: "原神 御姐 黑丝 仙姿 白发 4K", filename: "genshin_shenhe.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_kiana", category: "honkai3", categoryLabel: "崩坏3", name: "琪亚娜 · 薪炎星火", enTag: "K I A N A", greeting: "欢迎回来，舰长", accent: "#6d89b4", tags: "崩坏3 白发 长靴 披风 薪炎 4K", filename: "honkai_kiana.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_mei", category: "honkai3", categoryLabel: "崩坏3", name: "雷电芽衣 · 午后星光", enTag: "R A I D E N  M E I", greeting: "欢迎回来，舰长", accent: "#906552", tags: "崩坏3 御姐 黑发 黑丝 4K", filename: "honkai_mei.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_bronya", category: "honkai3", categoryLabel: "崩坏3", name: "布洛妮娅 · 静谧真理", enTag: "B R O N Y A", greeting: "欢迎回来，舰长", accent: "#697189", tags: "崩坏3 冰蓝 礼裙 白丝 4K", filename: "honkai_bronya.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_fuhua", category: "honkai3", categoryLabel: "崩坏3", name: "符华 · 苍玄墨夜", enTag: "F U  H U A", greeting: "欢迎回来，舰长", accent: "#9b7a80", tags: "崩坏3 墨夜 国风 优雅 4K", filename: "honkai_fuhua.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_himeko", category: "honkai3", categoryLabel: "崩坏3", name: "姬子 · 真红玫瑰", enTag: "M U R A T A  H I M E K O", greeting: "欢迎回来，舰长", accent: "#7179a4", tags: "崩坏3 御姐 晚礼服 红黑 4K", filename: "honkai_himeko.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_durandal", category: "honkai3", categoryLabel: "崩坏3", name: "幽兰黛尔 · 天元骑英", enTag: "D U R A N D A L", greeting: "欢迎回来，舰长", accent: "#7a627e", tags: "崩坏3 御姐 白丝 骑士 长靴 4K", filename: "honkai_durandal.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_honkai_aponia", category: "honkai3", categoryLabel: "崩坏3", name: "阿波尼亚 · 深罪之槛", enTag: "A P O N I A", greeting: "欢迎回来，舰长", accent: "#6e7caa", tags: "崩坏3 御姐 白丝 蕾丝 圣洁 4K", filename: "honkai_aponia.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_hsr_firefly", category: "hsr", categoryLabel: "星穹铁道", name: "流萤 · 萤火初夏", enTag: "F I R E F L Y", greeting: "欢迎回来，开拓者", accent: "#817c56", tags: "星穹铁道 可爱 白丝 礼裙 星海 4K", filename: "hsr_firefly.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_zzz_miyabi", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "星见雅 · 霜刃狐影", enTag: "M I Y A B I", greeting: "欢迎回来，绳匠", accent: "#967f75", tags: "绝区零 黑丝 长靴 狐耳 4K", filename: "zzz_miyabi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_ak_w", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "W · 绯红狂欢", enTag: "W  A R K N I G H T S", greeting: "欢迎回来，博士", accent: "#878388", tags: "明日方舟 长靴 黑红 帅气 4K", filename: "ak_w.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_ak_schwarz", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "黑 · 汐斯塔曜影", enTag: "S C H W A R Z", greeting: "欢迎回来，博士", accent: "#97664d", tags: "明日方舟 御姐 黑丝 长靴 4K", filename: "ak_schwarz.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_ak_surtr", category: "zzz_ak", categoryLabel: "绝区零·方舟", name: "明日方舟 · 曜火蔷薇", enTag: "A R K N I G H T S", greeting: "欢迎回来，博士", accent: "#8a8574", tags: "明日方舟 4K 黑丝 御姐 红黑", filename: "ak_surtr.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_sakura_star", category: "sakura", categoryLabel: "百变小樱", name: "百变小樱 · 封印解除", enTag: "S A K U R A", greeting: "封印解除，欢迎回来", accent: "#d5998e", tags: "百变小樱 可爱 粉色 魔法 4K", filename: "sakura_star.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_sakura_clear", category: "sakura", categoryLabel: "百变小樱", name: "百变小樱 · 飞翔星翼", enTag: "C L E A R  C A R D", greeting: "绝对没问题，欢迎回来", accent: "#656c7b", tags: "百变小樱 可爱 白裙 白丝 4K", filename: "sakura_clear.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_sakura_circle", category: "sakura", categoryLabel: "百变小樱", name: "百变小樱 · 樱花和风", enTag: "C A R D C A P T O R", greeting: "隐藏着星星力量的钥匙", accent: "#64a9c8", tags: "百变小樱 可爱 和风 樱花 4K", filename: "sakura_circle.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_01", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 幽兰旗袍", enTag: "O R I E N T A L  S I L K", greeting: "欢迎回来，尊者", accent: "#72899d", tags: "国风 旗袍 黑丝 御姐 优雅 4K", filename: "dh_4k_01.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_02", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 冰魄仙姿", enTag: "O R I E N T A L  A R T", greeting: "欢迎回来，尊者", accent: "#58768e", tags: "国风 仙姿 礼裙 白发 4K", filename: "dh_4k_02.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_03", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 绯影流云", enTag: "O R I E N T A L  A R T", greeting: "欢迎回来，公子", accent: "#7f868d", tags: "国风 红衣 华服 御姐 4K", filename: "dh_4k_03.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_04", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 鬼刀星澜", enTag: "G H O S T  B L A D E", greeting: "欢迎回来，大人", accent: "#75889c", tags: "国风 鬼刀 礼服 高冷 4K", filename: "dh_4k_04.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_05", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 紫霄琉璃", enTag: "O R I E N T A L  A R T", greeting: "欢迎回来，大人", accent: "#6d7e8c", tags: "国风 紫衣 华服 优雅 4K", filename: "dh_4k_05.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_06", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 锦绣青衣", enTag: "C H I N E S E  D R E S S", greeting: "欢迎回来，公子", accent: "#80829f", tags: "国风 旗袍 丝袜 御姐 优雅 4K", filename: "dh_4k_06.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_07", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 墨梅旗袍", enTag: "C H I N E S E  D R E S S", greeting: "欢迎回来，公子", accent: "#ac727b", tags: "国风 旗袍 黑丝 御姐 4K", filename: "dh_4k_07.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_08", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 琼华夜宴", enTag: "C H I N E S E  D R E S S", greeting: "欢迎回来，公子", accent: "#6d8d96", tags: "国风 晚礼服 高跟 御姐 4K", filename: "dh_4k_08.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_09", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 绯红锦袍", enTag: "Q I P A O  B E A U T Y", greeting: "欢迎回来，尊者", accent: "#a76834", tags: "国风 旗袍 红黑 黑丝 4K", filename: "dh_4k_09.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_10", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 雪月风花", enTag: "Q I P A O  E L E G A N T", greeting: "欢迎回来，尊者", accent: "#8c8474", tags: "国风 白丝 旗袍 清冷 4K", filename: "dh_4k_10.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_11", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 素衣剑影", enTag: "G U W E I Z  A R T", greeting: "欢迎回来，幸存者", accent: "#81858c", tags: "国风 御姐 刀剑 冷艳 4K", filename: "dh_4k_11.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_12", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 霓裳羽衣", enTag: "H A N F U  G R A C E", greeting: "欢迎回来，公子", accent: "#856b56", tags: "国风 汉服 仙姿 优雅 4K", filename: "dh_4k_12.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_13", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 青鸾长歌", enTag: "C H I N E S E  S T Y L E", greeting: "欢迎回来，公子", accent: "#aa7571", tags: "国风 古风 长裙 飘逸 4K", filename: "dh_4k_13.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_14", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 丹青画卷", enTag: "C H I N E S E  D R E S S", greeting: "欢迎回来，尊者", accent: "#80858f", tags: "国风 旗袍 蕾丝 丝袜 4K", filename: "dh_4k_14.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_dh_4k_15", category: "donghua", categoryLabel: "国漫风华", name: "国风华裳 · 凤羽鎏金", enTag: "C H I N E S E  D R E S S", greeting: "欢迎回来，尊者", accent: "#796a57", tags: "国风 金黑 礼服 御姐 4K", filename: "dh_4k_15.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_miku", category: "anime", categoryLabel: "日漫精选", name: "初音未来 · 星空暮色", enTag: "H A T S U N E  M I K U", greeting: "欢迎回来，创作者", accent: "#786d73", tags: "日漫 初音未来 可爱 长靴 黑丝 4K", filename: "anime_miku.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_yor", category: "anime", categoryLabel: "日漫精选", name: "约尔·福杰 · 荆棘公主", enTag: "Y O R  F O R G E R", greeting: "欢迎回来，创作者", accent: "#937f79", tags: "日漫 间谍过家家 御姐 晚礼服 长靴 4K", filename: "anime_yor.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_hancock", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 绯红晚装", enTag: "A N I M E  C R I M S O N", greeting: "欢迎回来，创作者", accent: "#8d8584", tags: "日漫 御姐 红裙 晚礼服 优雅 4K", filename: "anime_hancock.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_robin", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 幽蓝黑羽", enTag: "A N I M E  E L E G A N T", greeting: "欢迎回来，创作者", accent: "#a47776", tags: "日漫 御姐 黑发 丝袜 礼服 4K", filename: "anime_robin.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_tsunade", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 绯樱和风", enTag: "K I M O N O  A N I M E", greeting: "欢迎回来，创作者", accent: "#b1765b", tags: "日漫 和风 御姐 礼服 4K", filename: "anime_tsunade.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_meiterumi", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 靛海琉璃", enTag: "A N I M E  W A V E", greeting: "欢迎回来，创作者", accent: "#868192", tags: "日漫 御姐 蓝发 丝袜 优雅 4K", filename: "anime_meiterumi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_konan", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 紫罗兰星语", enTag: "A N I M E  V I O L E T", greeting: "欢迎回来，创作者", accent: "#9a788b", tags: "日漫 优雅 礼裙 紫蓝 4K", filename: "anime_konan.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_rangiku", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 金穗流光", enTag: "A N I M E  G O L D", greeting: "欢迎回来，创作者", accent: "#a8675b", tags: "日漫 金发 御姐 丝袜 礼服 4K", filename: "anime_rangiku.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_yoruichi", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 紫夜星影", enTag: "A N I M E  N I G H T", greeting: "欢迎回来，创作者", accent: "#ab6b72", tags: "日漫 御姐 紫发 丝袜 夜景 4K", filename: "anime_yoruichi.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_zero_two", category: "anime", categoryLabel: "日漫精选", name: "日漫精选 · 绯樱蝶舞", enTag: "A N I M E  R O S E", greeting: "欢迎回来，创作者", accent: "#8d8088", tags: "日漫 粉发 礼裙 丝袜 可爱 4K", filename: "anime_zero_two.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_frieren", category: "anime", categoryLabel: "日漫精选", name: "芙莉莲 · 苍星旅途", enTag: "F R I E R E N", greeting: "欢迎回来，创作者", accent: "#8a6c1e", tags: "日漫 白发 魔法 白丝 治愈 4K", filename: "anime_frieren.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_anime_rem", category: "anime", categoryLabel: "日漫精选", name: "雷姆 · 星蓝女仆", enTag: "R E M  R E Z E R O", greeting: "欢迎回来，创作者", accent: "#ad816e", tags: "日漫 女仆 蓝发 白丝 蕾丝 4K", filename: "anime_rem.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_2b", category: "games", categoryLabel: "游戏女神", name: "2B · 机械挽歌", enTag: "Y O R H A  2 B", greeting: "欢迎回来，操作员", accent: "#7b8792", tags: "游戏 尼尔 御姐 黑丝 高跟 长靴 4K", filename: "game_2b.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_aerith", category: "games", categoryLabel: "游戏女神", name: "爱丽丝 · 花海祈愿", enTag: "A E R I T H", greeting: "欢迎回来，伙伴", accent: "#927898", tags: "游戏 最终幻想7 礼裙 红衣 温柔 4K", filename: "game_aerith.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_chunli", category: "games", categoryLabel: "游戏女神", name: "春丽 · 华灯旋腿", enTag: "C H U N - L I", greeting: "欢迎回来，挑战者", accent: "#7c716f", tags: "游戏 街霸 御姐 旗袍 黑丝 长靴 4K", filename: "game_chunli.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_mai", category: "games", categoryLabel: "游戏女神", name: "不知火舞 · 绯扇流光", enTag: "M A I  S H I R A N U I", greeting: "欢迎回来，挑战者", accent: "#9a7c77", tags: "游戏 拳皇 御姐 和风 红白 4K", filename: "game_mai.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_game_bayonetta", category: "games", categoryLabel: "游戏女神", name: "游戏女神 · 霓虹星刃", enTag: "G A M E  H E R O I N E", greeting: "欢迎回来，夜行者", accent: "#997d77", tags: "游戏 御姐 长靴 科幻 高跟 4K", filename: "game_bayonetta.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_atago", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "碧蓝精选 · 苍海制服", enTag: "A Z U R  L A N E", greeting: "欢迎回来，指挥官", accent: "#ae8275", tags: "碧蓝航线 4K 黑丝 制服 御姐", filename: "gacha_atago.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_eugen", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "欧根亲王 · 铁血玫瑰", enTag: "P R I N Z  E U G E N", greeting: "欢迎回来，指挥官", accent: "#718d8e", tags: "碧蓝航线 御姐 长靴 银发 优雅 4K", filename: "gacha_eugen.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_taihou", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "碧蓝精选 · 绯华盛筵", enTag: "A Z U R  L A N E", greeting: "欢迎回来，指挥官", accent: "#ae8c6e", tags: "碧蓝航线 4K 晚礼服 高跟 御姐", filename: "gacha_taihou.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_scathach", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "斯卡哈 · 影之国女王", enTag: "S C A T H A C H", greeting: "欢迎回来，御主", accent: "#7c7fb6", tags: "FGO 御姐 黑丝 长靴 枪兵 冷艳 4K", filename: "gacha_scathach.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_tamamo", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "玉藻前 · 玉藻巫女", enTag: "T A M A M O", greeting: "欢迎回来，御主", accent: "#987f7b", tags: "FGO 狐耳 巫女 可爱 优雅 4K", filename: "gacha_tamamo.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_gacha_rosanna", category: "gacha", categoryLabel: "碧蓝·FGO·NIKKE", name: "罗珊娜 · 暗夜女王", enTag: "R O S A N N A", greeting: "欢迎回来，指挥官", accent: "#738799", tags: "NIKKE 御姐 礼裙 高跟 黑金 4K", filename: "gacha_rosanna.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },

    // === 扩展新增的 100 款原生真 4K 丝袜蕾丝角色精选 ===
    { id: "builtin_silk_001", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 暗夜蔷薇", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#7287ab", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_001.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_002", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 暮色星轨", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#957e7b", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_002.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_003", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 黑绒长夜", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#7b888e", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_003.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_004", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 紫电余韵", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#8e7e8e", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_004.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_005", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 霓虹侧影", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#986c41", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_005.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_006", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 绯月幻梦", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#7b8696", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_006.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_007", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 都市丽人", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#617885", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_007.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_008", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 雾蓝夜幕", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#7c859a", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_008.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_009", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 丝缕微光", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#87685c", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_009.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_010", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 冷艳独白", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#9a8336", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_010.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_011", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 鎏金酒会", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#ac7181", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_011.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_012", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 幽廊回响", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#838877", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_012.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_013", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 玄衣优雅", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#936250", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_013.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_014", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 暗香疏影", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#7b8697", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_014.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_015", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 星辰执念", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#3a85d6", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_015.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_016", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 苍穹落羽", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#3d94c3", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_016.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_017", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 静谧书斋", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#86828c", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_017.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_018", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 微醺晚风", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#667b94", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_018.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_019", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 黑曜之瞳", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#5085c4", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_019.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_020", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 银月轻纱", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#72779e", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_020.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_021", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 绯红契约", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#918274", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_021.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_022", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "黑丝御姐 · 梦魇丝语", enTag: "B L A C K  S I L K", greeting: "欢迎回来，主上", accent: "#927c65", tags: "黑丝 丝袜 连裤袜 御姐 高跟 4K", filename: "silk_022.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_023", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 初雪祈愿", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#a76a73", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_023.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_024", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 云端白鸽", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#a2b1d1", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_024.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_025", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 珍珠星海", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#887e9c", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_025.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_026", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 洁白花嫁", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#77b0c5", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_026.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_027", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 晨曦微澜", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#7babb5", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_027.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_028", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 月光芭蕾", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#7f96b6", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_028.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_029", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 百合庭院", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#879ad9", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_029.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_030", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 樱吹白裙", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#906371", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_030.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_031", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 琉璃糖霜", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#5d879f", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_031.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_032", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 纯白羽翼", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#7a8699", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_032.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_033", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 微风回廊", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#677588", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_033.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_034", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 海盐星夜", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#808496", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_034.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_035", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 浅蓝茶会", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#917f81", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_035.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_036", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 绒白恋曲", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#8f817a", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_036.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_037", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 霜雪天使", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#9a7a82", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_037.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_038", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 白昼绮梦", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#5e6c89", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_038.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_039", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 银发星语", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#92826f", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_039.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_040", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 晶莹蝶翼", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#9d6442", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_040.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_041", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 柔光晨露", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#71939d", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_041.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_042", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 碧空风铃", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#838296", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_042.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_043", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 奶油玫瑰", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#9c5d68", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_043.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_044", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "白丝轻羽 · 星辉誓约", enTag: "W H I T E  S I L K", greeting: "欢迎回来，主上", accent: "#8f807f", tags: "白丝 丝袜 过膝袜 可爱 礼裙 4K", filename: "silk_044.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_045", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 雕花晚宴", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#8e664e", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_045.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_046", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 丝缎蝶结", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#938d74", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_046.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_047", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 雪绒蕾丝", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#778f73", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_047.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_048", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 玄黑花边", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#ae9cc5", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_048.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_049", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 宫廷绸缎", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#936561", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_049.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_050", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 月白刺绣", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#a37a6d", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_050.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_051", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 绯色镶边", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#7e81aa", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_051.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_052", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 复古褶裙", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#97694d", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_052.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_053", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 银线微芒", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#6692a5", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_053.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_054", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 柔雾丝语", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#79a5a7", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_054.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_055", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 紫藤花语", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#7583ae", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_055.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_056", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 粉晶缎带", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#9f8d78", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_056.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_057", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 珍珠花边", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#8e848b", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_057.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_058", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 暗纹长袜", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#a39991", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_058.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_059", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 琉璃裙摆", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#d79c9a", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_059.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_060", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 轻纱拂面", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#767f73", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_060.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_061", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 雾粉绮梦", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#a96b6f", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_061.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_062", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 幽兰丝带", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#7c8982", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_062.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_063", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 冰晶织梦", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#867ea5", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_063.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_064", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "蕾丝华裳 · 繁花落影", enTag: "L A C E  &  S I L K", greeting: "欢迎回来，主上", accent: "#7b8697", tags: "蕾丝 丝袜 花边 礼服 精致 4K", filename: "silk_064.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_065", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 皇家茶室", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#995872", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_065.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_066", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 暗夜女仆", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#79879a", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_066.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_067", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 哥特钟楼", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#966270", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_067.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_068", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 黑羽洋裙", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#a3767f", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_068.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_069", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 白边蕾丝", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#c097b8", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_069.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_070", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 红黑蔷薇", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#9ba3ac", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_070.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_071", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 银匙午后", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#8e856c", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_071.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_072", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 午夜庄园", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#a17a6e", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_072.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_073", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 紫月洋装", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#967c82", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_073.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_074", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 复古洋馆", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#977a88", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_074.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_075", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 星夜礼侍", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#9e66be", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_075.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_076", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 甜心侍者", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#76809a", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_076.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_077", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 黑白琴键", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#6f78ae", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_077.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_078", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "女仆哥特 · 幽蓝烛光", enTag: "G O T H I C  L A C E", greeting: "欢迎回来，主人", accent: "#b0746b", tags: "女仆 哥特 蕾丝 丝袜 白丝 黑丝 4K", filename: "silk_078.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_079", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 锦绣芳华", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#7592ce", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_079.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_080", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 绯夜金盏", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#a05d44", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_080.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_081", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 墨翠长裙", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#9594b5", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_081.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_082", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 灯影摇曳", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#a56b47", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_082.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_083", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 兰亭晚宴", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#77a1be", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_083.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_084", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 流苏玉佩", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#938c92", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_084.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_085", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 香槟星夜", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#9c7e6a", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_085.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_086", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 丝绒红毯", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#d29465", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_086.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_087", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 月夜花窗", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#a36d2d", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_087.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_088", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 幽紫华灯", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#77879a", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_088.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_089", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 醉梦霓裳", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#ad778f", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_089.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_090", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "旗袍晚装 · 翠岚新月", enTag: "E L E G A N T  S I L K", greeting: "欢迎回来，主上", accent: "#916276", tags: "旗袍 晚礼服 高跟 黑丝 优雅 4K", filename: "silk_090.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_091", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 流光溢彩", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#938172", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_091.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_092", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 秋樱暖阳", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#a17a6e", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_092.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_093", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 暮蓝海岸", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#88857b", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_093.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_094", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 微光教室", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#858199", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_094.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_095", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 晚霞天台", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#927a66", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_095.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_096", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 霓虹雨夜", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#b361c3", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_096.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_097", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 樱岚列车", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#848583", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_097.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_098", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 晶澈碧海", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#8c837b", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_098.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_099", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 星夜书房", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#7ca0c5", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_099.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true },
    { id: "builtin_silk_100", category: "silk_lace", categoryLabel: "丝袜蕾丝", name: "过膝丝袜 · 浮光掠影", enTag: "S T O C K I N G S", greeting: "欢迎回来，主上", accent: "#768993", tags: "丝袜 过膝袜 蕾丝 高跟 御姐 4K", filename: "silk_100.jpg", mime: "image/jpeg", ext: ".jpg", isBuiltin: true }
  ];
  let pendingSplashEvent = null;

  function migrateLastRouteDisabledOnBoot() {
    try {
      if (!fs.existsSync(lastRouteFile)) return;
      const raw = readJsonSafe(lastRouteFile, null);
      if (!raw || typeof raw !== "object") return;
      if (raw.enabled !== false) {
        writeJsonSafe(lastRouteFile, {
          enabled: false,
          route: typeof raw.route === "string" ? raw.route : "",
          title: typeof raw.title === "string" ? raw.title : "",
          savedAt: Number(raw.savedAt) || 0
        });
      }
    } catch {}
  }
  migrateLastRouteDisabledOnBoot();
  const historyIndex = createHistoryIndex({ dataDir, appDataDir });
  const cloudDbSync = createCloudDbSyncManager({
    dataDir,
    appVersion: String(
      readJsonSafe(path.join(dataDir, "suite-version.json"), null)?.version ||
      readJsonSafe(path.join(pluginRoot, "plugin.json"), null)?.version ||
      ""
    ),
    getLocalOverview: getLocalAnalyticsOverview,
    disableAutoTimer: isBridgeTestEnv
  });
  let pendingHistoryNav = null;
  let historyNavSeq = 0;

  function getHistoryPrefs() {
    const raw = readJsonSafe(historyPrefsFile, {});
    const maxN = Math.round(Number(raw?.maxProjectSessions));
    return {
      ok: true,
      crossSessionEnabled: raw?.crossSessionEnabled === true,
      maxProjectSessions: Number.isFinite(maxN) && maxN >= 2 ? Math.min(20, maxN) : 12,
      lastAccountEmail: typeof raw?.lastAccountEmail === "string" ? raw.lastAccountEmail.trim() : "",
      accountEpoch: Math.max(1, Math.round(Number(raw?.accountEpoch) || 1))
    };
  }

  function saveHistoryPrefs(patch = {}) {
    const cur = getHistoryPrefs();
    const maxRaw = Math.round(Number(patch?.maxProjectSessions));
    const next = {
      crossSessionEnabled: typeof patch?.crossSessionEnabled === "boolean" ? patch.crossSessionEnabled : cur.crossSessionEnabled,
      maxProjectSessions: Number.isFinite(maxRaw) && maxRaw >= 2 ? Math.min(20, maxRaw) : cur.maxProjectSessions,
      lastAccountEmail: cur.lastAccountEmail,
      accountEpoch: cur.accountEpoch
    };
    writeJsonSafe(historyPrefsFile, next);
    return { ok: true, ...next };
  }

  function notifyHistoryAccount(emailRaw) {
    const email = String(emailRaw || "").trim().toLowerCase();
    if (!email) return getHistoryPrefs();
    const cur = getHistoryPrefs();
    if (accountVault && typeof accountVault.saveCurrentAccount === "function") {
      try {
        const snap = getVaultSnapshot();
        const exists = snap.accounts.some((a) => a && a.email && a.email.toLowerCase() === email);
        if (!exists) {
          setTimeout(() => {
            try { accountVault.saveCurrentAccount(emailRaw); } catch {}
          }, 400).unref?.();
        }
      } catch {}
    }
    if (cur.lastAccountEmail && cur.lastAccountEmail === email) {
      return cur;
    }
    const nextEpoch = cur.lastAccountEmail ? cur.accountEpoch + 1 : cur.accountEpoch;
    if (cur.lastAccountEmail) {
      pendingHistoryNav = null;
    }
    const next = {
      crossSessionEnabled: cur.crossSessionEnabled,
      maxProjectSessions: cur.maxProjectSessions,
      lastAccountEmail: email,
      accountEpoch: nextEpoch
    };
    writeJsonSafe(historyPrefsFile, next);
    return { ok: true, ...next };
  }

  function handleHistoryOverview({ conversationId, limit }) {
    const prefs = getHistoryPrefs();
    const convId = resolveTargetConversationId(conversationId);
    const res = historyIndex.getOverview(convId, { limit: Number(limit) || 60 });
    return {
      ...res,
      crossSessionEnabled: prefs.crossSessionEnabled,
      accountEpoch: prefs.accountEpoch,
      activeAccountEmail: prefs.lastAccountEmail
    };
  }

  function handleHistorySearch({ conversationId, q, type, pinnedOnly, scope, limit }) {
    const prefs = getHistoryPrefs();
    const convId = resolveTargetConversationId(conversationId);
    const effectiveScope = prefs.crossSessionEnabled && scope === "project" ? "project" : "session";
    const res = historyIndex.searchTurns({
      conversationId: convId,
      query: q || "",
      evidenceType: type || "all",
      pinnedOnly: Boolean(pinnedOnly),
      scope: effectiveScope,
      limit: Number(limit) || 60
    });
    return {
      ...res,
      crossSessionEnabled: prefs.crossSessionEnabled,
      accountEpoch: prefs.accountEpoch,
      activeAccountEmail: prefs.lastAccountEmail
    };
  }

  function handleHistorySync(body = {}) {
    const prefs = getHistoryPrefs();
    const convId = resolveTargetConversationId(body.conversationId);
    if (prefs.crossSessionEnabled && body.scope === "project") {
      return historyIndex.syncProjectConversations(convId, {
        maxSessions: prefs.maxProjectSessions,
        forceRebuild: Boolean(body.rebuild)
      });
    }
    return historyIndex.syncConversation(convId, { forceRebuild: Boolean(body.rebuild) });
  }

  function handleHistoryPack(body = {}) {
    const convId = resolveTargetConversationId(body.conversationId);
    return historyIndex.buildExcerptPack({
      conversationId: convId,
      turnIndices: body.turnIndices,
      selections: body.selections,
      maxItems: body.maxItems,
      maxBytes: body.maxBytes,
      taskHint: body.taskHint
    });
  }

  function resolveTargetConversationId(rawId) {
    const direct = String(rawId || "").trim();
    if (direct && !direct.includes("..") && !direct.includes("/")) return direct;
    try {
      const lr = getLastRouteState();
      const route = String(lr?.route || "");
      const m = route.match(/\/c\/([0-9a-f-]{16,64})/i);
      if (m) return m[1];
    } catch {}
    return "";
  }

  function setPendingHistoryNav(payload = {}) {
    const convId = resolveTargetConversationId(payload.conversationId);
    if (!convId) return { ok: false, error: "缺少 conversationId" };
    historyNavSeq += 1;
    pendingHistoryNav = {
      seq: historyNavSeq,
      conversationId: convId,
      turnIndex: Number(payload.turnIndex) || 1,
      keyword: String(payload.keyword || "").trim().slice(0, 80),
      lineStart: Number(payload.lineStart) || 1,
      lineEnd: Number(payload.lineEnd) || 1,
      createdAt: Date.now()
    };
    return { ok: true, pending: pendingHistoryNav };
  }

  function consumePendingHistoryNav(peek = false) {
    if (!pendingHistoryNav) return { ok: true, pending: null };
    if (Date.now() - pendingHistoryNav.createdAt > 30000) {
      pendingHistoryNav = null;
      return { ok: true, pending: null };
    }
    const cur = pendingHistoryNav;
    if (!peek) pendingHistoryNav = null;
    return { ok: true, pending: cur };
  }

  let historyDaySync = {
    seq: 0,
    jumpSeq: 0,
    conversationId: "",
    activeDayKey: "",
    activeTurnIndex: 0,
    jumpDayKey: "",
    source: "",
    updatedAt: 0
  };

  function getHistoryDaySyncState() {
    return { ok: true, state: { ...historyDaySync } };
  }

  function updateHistoryDaySyncState(payload = {}) {
    const convId = resolveTargetConversationId(payload.conversationId) || historyDaySync.conversationId;
    const activeDayKey = String(payload.activeDayKey || "").trim().slice(0, 32);
    const jumpDayKey = String(payload.jumpDayKey || "").trim().slice(0, 32);
    const activeTurnIndex = Number(payload.activeTurnIndex) || 0;
    const source = String(payload.source || "").trim().slice(0, 24);

    historyDaySync.seq += 1;
    if (convId) historyDaySync.conversationId = convId;
    if (jumpDayKey) {
      historyDaySync.jumpSeq += 1;
      historyDaySync.jumpDayKey = jumpDayKey;
      historyDaySync.activeDayKey = jumpDayKey;
    } else if (activeDayKey) {
      historyDaySync.activeDayKey = activeDayKey;
    }
    if (activeTurnIndex > 0) historyDaySync.activeTurnIndex = activeTurnIndex;
    if (source) historyDaySync.source = source;
    historyDaySync.updatedAt = Date.now();
    return { ok: true, state: { ...historyDaySync } };
  }

  const DEFAULT_TPS_MONITOR = {
    enabled: true,
    peakTps: 0,
    minTps: 0,
    sumTps: 0,
    avgTps: 0,
    sampleCount: 0,
    lastTps: 0,
    lastSig: "",
    peakAt: 0,
    minAt: 0,
    updatedAt: 0
  };

  function getTpsMonitorState() {
    const raw = readJsonSafe(tpsMonitorFile, {});
    const sampleCount = Math.max(0, Math.round(Number(raw?.sampleCount) || 0));
    const sumTps = Math.max(0, Number(raw?.sumTps) || 0);
    const peakTps = Math.max(0, Math.round(Number(raw?.peakTps) || 0));
    const minTps = Math.max(0, Math.round(Number(raw?.minTps) || 0));
    const avgTps = sampleCount > 0 ? Math.round(sumTps / sampleCount) : 0;
    return {
      ok: true,
      enabled: raw?.enabled !== false,
      peakTps,
      minTps,
      sumTps,
      avgTps,
      sampleCount,
      lastTps: Math.max(0, Math.round(Number(raw?.lastTps) || 0)),
      lastSig: typeof raw?.lastSig === "string" ? raw.lastSig : "",
      peakAt: Number(raw?.peakAt) || 0,
      minAt: Number(raw?.minAt) || 0,
      updatedAt: Number(raw?.updatedAt) || 0
    };
  }

  function saveTpsMonitorState(patch) {
    const cur = getTpsMonitorState();
    const { ok: _ignore, ...curData } = cur;
    if (patch?.action === "reset") {
      const resetNext = {
        ...DEFAULT_TPS_MONITOR,
        enabled: curData.enabled,
        updatedAt: Date.now()
      };
      writeJsonSafe(tpsMonitorFile, resetNext);
      return { ok: true, ...resetNext };
    }

    const next = { ...curData };
    if (typeof patch?.enabled === "boolean") {
      next.enabled = patch.enabled;
      next.updatedAt = Date.now();
    }

    const sample = patch?.sample;
    if (next.enabled !== false && sample && typeof sample === "object") {
      const tps = Math.round(Number(sample.tps));
      const sig = typeof sample.sig === "string" ? sample.sig.trim() : "";
      const ts = Number(sample.ts) || Date.now();
      if (Number.isFinite(tps) && tps > 0 && tps < 50000 && (!sig || sig !== next.lastSig)) {
        next.peakTps = Math.max(next.peakTps || 0, tps);
        if (!next.peakAt || tps >= next.peakTps) next.peakAt = ts;
        if (next.minTps <= 0 || tps <= next.minTps) {
          next.minTps = tps;
          next.minAt = ts;
        }
        next.sumTps = (next.sumTps || 0) + tps;
        next.sampleCount = (next.sampleCount || 0) + 1;
        next.avgTps = Math.round(next.sumTps / next.sampleCount);
        next.lastTps = tps;
        if (sig) next.lastSig = sig;
        next.updatedAt = ts;
      }
    }

    writeJsonSafe(tpsMonitorFile, next);
    return { ok: true, ...next };
  }

  function normalizeHeatmapDays(v) {
    const n = Number(v);
    return n === 90 || n === 365 ? n : 30;
  }

  function normalizeAccountViewMode(v) {
    return v === "split" ? "split" : "merged";
  }

  function getAccountPrefs() {
    const raw = readJsonSafe(accountPrefsFile, {});
    return {
      ok: true,
      hideUntracked: Boolean(raw?.hideUntracked),
      assignUntrackedTo: typeof raw?.assignUntrackedTo === "string" ? raw.assignUntrackedTo.trim() : "",
      heatmapDays: normalizeHeatmapDays(raw?.heatmapDays),
      maskAccounts: Boolean(raw?.maskAccounts),
      accountViewMode: normalizeAccountViewMode(raw?.accountViewMode)
    };
  }

  function saveAccountPrefs(patch) {
    const cur = getAccountPrefs();
    const next = {
      hideUntracked: typeof patch?.hideUntracked === "boolean" ? patch.hideUntracked : cur.hideUntracked,
      assignUntrackedTo: typeof patch?.assignUntrackedTo === "string" ? patch.assignUntrackedTo.trim().slice(0, 160) : cur.assignUntrackedTo,
      heatmapDays: patch?.heatmapDays !== undefined ? normalizeHeatmapDays(patch.heatmapDays) : cur.heatmapDays,
      maskAccounts: typeof patch?.maskAccounts === "boolean" ? patch.maskAccounts : cur.maskAccounts,
      accountViewMode: patch?.accountViewMode !== undefined ? normalizeAccountViewMode(patch.accountViewMode) : cur.accountViewMode
    };
    writeJsonSafe(accountPrefsFile, next);
    return { ok: true, ...next };
  }

  // ===== GPT 风格启动与切换账号动画 + 自定义壁纸库 =====
  function detectImageFormat(buf, rawName = "", rawMime = "") {
    if (!Buffer.isBuffer(buf) || buf.length < 2) return null;
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
      return { ext: ".png", mime: "image/png" };
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: ".jpg", mime: "image/jpeg" };
    }
    if (buf.length >= 6) {
      const hdr6 = buf.subarray(0, 6).toString("ascii");
      if (hdr6 === "GIF87a" || hdr6 === "GIF89a") {
        return { ext: ".gif", mime: "image/gif" };
      }
    }
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return { ext: ".webp", mime: "image/webp" };
    }
    if (buf[0] === 0x42 && buf[1] === 0x4d) {
      return { ext: ".bmp", mime: "image/bmp" };
    }
    if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = buf.subarray(8, 12).toString("ascii");
      if (brand === "avif" || brand === "avis" || brand === "mif1") {
        return { ext: ".avif", mime: "image/avif" };
      }
    }
    const lowerName = String(rawName || "").trim().toLowerCase();
    const lowerMime = String(rawMime || "").trim().toLowerCase();
    if (lowerName.endsWith(".svg") || lowerMime === "image/svg+xml") {
      const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("utf8");
      if (/<svg[\s>]/i.test(head) && !/<script[\s>]/i.test(buf.toString("utf8"))) {
        return { ext: ".svg", mime: "image/svg+xml" };
      }
    }
    return null;
  }

  function resolveSplashFilePath(filename) {
    const clean = String(filename || "").trim();
    if (!clean || clean.includes("/") || clean.includes("\\") || clean.includes("..")) return "";
    const baseDir = path.resolve(splashWallpapersDir);
    const fullPath = path.resolve(baseDir, clean);
    if (!fullPath.startsWith(baseDir + path.sep)) return "";
    return fullPath;
  }

  function resolveBuiltinFilePath(filename) {
    const clean = String(filename || "").trim();
    if (!clean || clean.includes("/") || clean.includes("\\") || clean.includes("..")) return "";
    const baseDir = path.resolve(builtinSplashDir);
    const fullPath = path.resolve(baseDir, clean);
    if (!fullPath.startsWith(baseDir + path.sep)) return "";
    return fullPath;
  }

  function getAvailableBuiltinWallpapers() {
    const out = [];
    for (const item of BUILTIN_SPLASH_PRESETS) {
      const fullPath = resolveBuiltinFilePath(item.filename);
      if (!fullPath) continue;
      let st = null;
      try {
        if (!fs.existsSync(fullPath)) continue;
        st = fs.statSync(fullPath);
        if (!st.isFile() || st.size <= 0) continue;
      } catch {
        continue;
      }
      out.push({
        ...item,
        size: Number(st.size) || 0
      });
    }
    return out;
  }

  function findSplashWallpaperMeta(cfg, idRaw, builtinsList = null) {
    const id = String(idRaw || "").trim();
    if (!id) return null;
    const customHit = Array.isArray(cfg?.wallpapers) ? cfg.wallpapers.find((w) => w.id === id) : null;
    if (customHit) {
      const baseTitle = String(customHit.name || "").replace(/\.[^.]+$/, "").trim();
      const spacedTag = baseTitle
        ? baseTitle.toUpperCase().slice(0, 28)
        : "CUSTOM WALLPAPER";
      return {
        ...customHit,
        isBuiltin: false,
        category: "custom",
        categoryLabel: "自定义",
        enTag: spacedTag,
        greeting: "欢迎回来",
        accent: "#8ab4f8"
      };
    }
    const builtins = Array.isArray(builtinsList) ? builtinsList : getAvailableBuiltinWallpapers();
    const builtinHit = builtins.find((b) => b.id === id);
    return builtinHit ? { ...builtinHit } : null;
  }

  function normalizeSplashConfig(raw, builtinsList = null) {
    const src = raw && typeof raw === "object" ? raw : {};
    const clampNum = (val, min, max, fallback) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(min, Math.min(max, Math.round(n)));
    };
    const allowedMimes = new Set([
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/bmp",
      "image/avif",
      "image/svg+xml"
    ]);
    const listRaw = Array.isArray(src.wallpapers) ? src.wallpapers : [];
    const seenIds = new Set();
    const wallpapers = [];
    for (const item of listRaw) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.id || "").trim();
      if (!/^wp_[a-z0-9_]+$/i.test(id) || seenIds.has(id)) continue;
      const filename = String(item.filename || "").trim();
      const fullPath = resolveSplashFilePath(filename);
      if (!fullPath) continue;
      let st = null;
      try {
        if (!fs.existsSync(fullPath)) continue;
        st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
      } catch {
        continue;
      }
      const mime = allowedMimes.has(String(item.mime || "").toLowerCase())
        ? String(item.mime).toLowerCase()
        : "application/octet-stream";
      const safeName = String(item.name || filename).replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 120) || filename;
      seenIds.add(id);
      wallpapers.push({
        id,
        name: safeName,
        filename,
        mime,
        ext: path.extname(filename).toLowerCase(),
        size: Number(st.size) || Number(item.size) || 0,
        createdAt: Number(item.createdAt) || Date.now()
      });
      if (wallpapers.length >= SPLASH_MAX_WALLPAPERS) break;
    }
    const builtins = Array.isArray(builtinsList) ? builtinsList : getAvailableBuiltinWallpapers();
    let activeWallpaperId = String(src.activeWallpaperId || "").trim();
    const hasCustomActive = wallpapers.some((w) => w.id === activeWallpaperId);
    const hasBuiltinActive = builtins.some((b) => b.id === activeWallpaperId);
    if (!hasCustomActive && !hasBuiltinActive) {
      const preferredBuiltin = builtins.find((b) => b.id === "builtin_honkai_elysia") || builtins[0];
      activeWallpaperId = wallpapers[0]?.id || preferredBuiltin?.id || "";
    }
    return {
      enabled: Boolean(src.enabled),
      style: src.style === "classic" ? "classic" : "starlight",
      onStartup: src.onStartup !== false,
      onAccountSwitch: src.onAccountSwitch !== false,
      activeWallpaperId,
      randomOnTrigger: Boolean(src.randomOnTrigger),
      fitMode: src.fitMode === "contain" ? "contain" : "cover",
      overlayDim: clampNum(src.overlayDim, 0, 85, 48),
      overlayBlur: clampNum(src.overlayBlur, 0, 24, 0),
      durationMs: clampNum(src.durationMs, 1500, 10000, 5000),
      hostBgEnabled: Boolean(src.hostBgEnabled),
      hostBgMode: "wallpaper",
      hostBgStrength: clampNum(src.hostBgStrength, 10, 85, 35),
      hostBgBlur: clampNum(src.hostBgBlur, 0, 24, 4),
      hostBgCardTransparency: clampNum(src.hostBgCardTransparency, 0, 100, 56),
      wallpapers,
      updatedAt: Number(src.updatedAt) || 0
    };
  }

  function getSplashConfig() {
    const raw = readJsonSafe(splashConfigFile, null);
    return normalizeSplashConfig(raw);
  }

  function getActivePendingSplashEvent(now = Date.now()) {
    if (!pendingSplashEvent) return null;
    if (Number(pendingSplashEvent.expiresAt || 0) <= now) {
      pendingSplashEvent = null;
      return null;
    }
    return { ...pendingSplashEvent };
  }

  function getSplashState() {
    const builtins = getAvailableBuiltinWallpapers();
    const raw = readJsonSafe(splashConfigFile, null);
    const cfg = normalizeSplashConfig(raw, builtins);
    const activeWallpaper = findSplashWallpaperMeta(cfg, cfg.activeWallpaperId, builtins);
    return {
      ok: true,
      config: cfg,
      builtins,
      activeWallpaper,
      pendingEvent: getActivePendingSplashEvent(),
      maskAccounts: Boolean(getAccountPrefs().maskAccounts),
      maxFileBytes: SPLASH_MAX_FILE_BYTES,
      maxWallpapers: SPLASH_MAX_WALLPAPERS
    };
  }

  function getSplashBootstrapPayload() {
    const builtins = getAvailableBuiltinWallpapers();
    const raw = readJsonSafe(splashConfigFile, null);
    const cfg = normalizeSplashConfig(raw, builtins);
    const pendingEvent = getActivePendingSplashEvent();
    const activeWallpaper = findSplashWallpaperMeta(cfg, pendingEvent?.wallpaperId || cfg.activeWallpaperId, builtins);
    return {
      config: cfg,
      builtins,
      activeWallpaper,
      pendingEvent,
      maskAccounts: Boolean(getAccountPrefs().maskAccounts)
    };
  }

  function pickSplashWallpaperId(cfg, preferredId = "", builtinsList = null) {
    const builtins = Array.isArray(builtinsList) ? builtinsList : getAvailableBuiltinWallpapers();
    const pool = [...(Array.isArray(cfg?.wallpapers) ? cfg.wallpapers : []), ...builtins];
    if (preferredId && pool.some((w) => w.id === preferredId)) return preferredId;
    if (cfg?.randomOnTrigger && pool.length > 1) {
      const idx = Math.floor(Math.random() * pool.length);
      return pool[idx]?.id || "";
    }
    return cfg?.activeWallpaperId || cfg?.wallpapers?.[0]?.id || builtins[0]?.id || "";
  }

  function notifySplashConfigSynced() {
    if (typeof syncHostSplashConfig === "function") {
      try {
        Promise.resolve(syncHostSplashConfig(getSplashBootstrapPayload())).catch(() => {});
      } catch {}
    }
  }

  function saveSplashConfig(patch = {}) {
    const builtins = getAvailableBuiltinWallpapers();
    const cur = normalizeSplashConfig(readJsonSafe(splashConfigFile, null), builtins);
    const src = patch && typeof patch === "object" ? patch : {};
    const merged = normalizeSplashConfig({
      ...cur,
      ...(src.enabled !== undefined ? { enabled: Boolean(src.enabled) } : {}),
      ...(src.style !== undefined ? { style: src.style === "classic" ? "classic" : "starlight" } : {}),
      ...(src.onStartup !== undefined ? { onStartup: Boolean(src.onStartup) } : {}),
      ...(src.onAccountSwitch !== undefined ? { onAccountSwitch: Boolean(src.onAccountSwitch) } : {}),
      ...(src.activeWallpaperId !== undefined ? { activeWallpaperId: String(src.activeWallpaperId || "") } : {}),
      ...(src.randomOnTrigger !== undefined ? { randomOnTrigger: Boolean(src.randomOnTrigger) } : {}),
      ...(src.fitMode !== undefined ? { fitMode: src.fitMode === "contain" ? "contain" : "cover" } : {}),
      ...(src.overlayDim !== undefined ? { overlayDim: src.overlayDim } : {}),
      ...(src.overlayBlur !== undefined ? { overlayBlur: src.overlayBlur } : {}),
      ...(src.durationMs !== undefined ? { durationMs: src.durationMs } : {}),
      ...(src.hostBgEnabled !== undefined ? { hostBgEnabled: Boolean(src.hostBgEnabled) } : {}),
      hostBgMode: "wallpaper",
      ...(src.hostBgStrength !== undefined ? { hostBgStrength: src.hostBgStrength } : {}),
      ...(src.hostBgBlur !== undefined ? { hostBgBlur: src.hostBgBlur } : {}),
      ...(src.hostBgCardTransparency !== undefined ? { hostBgCardTransparency: src.hostBgCardTransparency } : {}),
      wallpapers: cur.wallpapers,
      updatedAt: Date.now()
    }, builtins);
    writeJsonSafe(splashConfigFile, merged);
    notifySplashConfigSynced();
    return getSplashState();
  }

  function uploadSplashWallpaper({ name = "", mime = "", dataBase64 = "", localPath = "", setActive = true } = {}) {
    const cur = getSplashConfig();
    if (cur.wallpapers.length >= SPLASH_MAX_WALLPAPERS) {
      return { ok: false, error: `壁纸库已达上限（最多 ${SPLASH_MAX_WALLPAPERS} 张），请先删除不需要的壁纸` };
    }
    let buf = null;
    let displayName = String(name || "").replace(/[\x00-\x1f\x7f]/g, "").trim();
    let effectiveMime = String(mime || "").trim();

    if (typeof localPath === "string" && localPath.trim()) {
      let targetPath = localPath.trim().replace(/^["']|["']$/g, "");
      if (targetPath === "~" || targetPath.startsWith("~/") || targetPath.startsWith("~\\")) {
        targetPath = path.join(os.homedir(), targetPath.slice(1));
      }
      targetPath = path.resolve(targetPath);
      if (!fs.existsSync(targetPath)) {
        return { ok: false, error: "指定的本地图片路径不存在" };
      }
      let st = null;
      try {
        st = fs.statSync(targetPath);
      } catch {
        return { ok: false, error: "无法读取指定的本地图片文件" };
      }
      if (!st.isFile()) {
        return { ok: false, error: "指定路径不是有效的图片文件" };
      }
      if (st.size <= 0) {
        return { ok: false, error: "图片文件为空" };
      }
      if (st.size > SPLASH_MAX_FILE_BYTES) {
        return { ok: false, error: `图片体积超过上限（最大 ${Math.round(SPLASH_MAX_FILE_BYTES / (1024 * 1024))} MB）` };
      }
      try {
        buf = fs.readFileSync(targetPath);
      } catch (err) {
        return { ok: false, error: `读取图片失败：${err instanceof Error ? err.message : String(err)}` };
      }
      if (!displayName) displayName = path.basename(targetPath);
    } else if (typeof dataBase64 === "string" && dataBase64.trim()) {
      let b64 = dataBase64.trim();
      const dataUrlMatch = /^data:([^;,]+)?(?:;[^,]*)*;base64,([\s\S]+)$/i.exec(b64);
      if (dataUrlMatch) {
        if (!effectiveMime && dataUrlMatch[1]) effectiveMime = dataUrlMatch[1].trim();
        b64 = dataUrlMatch[2];
      }
      const cleanB64 = b64.replace(/\s+/g, "");
      const approxBytes = Math.floor((cleanB64.length * 3) / 4);
      if (approxBytes > SPLASH_MAX_FILE_BYTES + 1024) {
        return { ok: false, error: `图片体积超过上限（最大 ${Math.round(SPLASH_MAX_FILE_BYTES / (1024 * 1024))} MB）` };
      }
      try {
        buf = Buffer.from(cleanB64, "base64");
      } catch {
        return { ok: false, error: "图片 Base64 数据解析失败" };
      }
      if (!buf || buf.length <= 0) {
        return { ok: false, error: "图片内容为空" };
      }
      if (buf.length > SPLASH_MAX_FILE_BYTES) {
        return { ok: false, error: `图片体积超过上限（最大 ${Math.round(SPLASH_MAX_FILE_BYTES / (1024 * 1024))} MB）` };
      }
    } else {
      return { ok: false, error: "请选择图片文件或填写本地图片路径" };
    }

    const fmt = detectImageFormat(buf, displayName, effectiveMime);
    if (!fmt) {
      return { ok: false, error: "不支持的图片格式或文件头校验失败（支持 PNG、JPG、GIF、WebP、AVIF、BMP、SVG 及真实图片内容的 .img）" };
    }

    const id = `wp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const filename = `${id}${fmt.ext}`;
    const fullPath = resolveSplashFilePath(filename);
    if (!fullPath) {
      return { ok: false, error: "生成壁纸文件路径失败" };
    }
    try {
      fs.mkdirSync(splashWallpapersDir, { recursive: true });
      const tmpPath = `${fullPath}.tmp`;
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, fullPath);
    } catch (err) {
      return { ok: false, error: `保存壁纸失败：${err instanceof Error ? err.message : String(err)}` };
    }

    const entry = {
      id,
      name: (displayName || filename).slice(0, 120),
      filename,
      mime: fmt.mime,
      ext: fmt.ext,
      size: buf.length,
      createdAt: Date.now()
    };
    const nextWallpapers = [entry, ...cur.wallpapers].slice(0, SPLASH_MAX_WALLPAPERS);
    const nextActiveId = setActive !== false || !cur.activeWallpaperId ? id : cur.activeWallpaperId;
    const nextCfg = normalizeSplashConfig({
      ...cur,
      wallpapers: nextWallpapers,
      activeWallpaperId: nextActiveId,
      updatedAt: Date.now()
    });
    writeJsonSafe(splashConfigFile, nextCfg);
    notifySplashConfigSynced();
    return {
      ok: true,
      wallpaper: entry,
      ...getSplashState()
    };
  }

  function deleteSplashWallpaper(idRaw) {
    const id = String(idRaw || "").trim();
    if (id.startsWith("builtin_")) {
      return { ok: false, error: "内置精选壁纸不可删除" };
    }
    if (!/^wp_[a-z0-9_]+$/i.test(id)) {
      return { ok: false, error: "无效的壁纸 ID" };
    }
    const builtins = getAvailableBuiltinWallpapers();
    const cur = normalizeSplashConfig(readJsonSafe(splashConfigFile, null), builtins);
    const target = cur.wallpapers.find((w) => w.id === id);
    if (!target) {
      return { ok: false, error: "未找到该壁纸" };
    }
    const fullPath = resolveSplashFilePath(target.filename);
    if (fullPath) {
      try {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
      } catch {}
    }
    const remaining = cur.wallpapers.filter((w) => w.id !== id);
    const fallbackBuiltin = builtins.find((b) => b.id === "builtin_honkai_elysia") || builtins[0];
    const nextActiveId = cur.activeWallpaperId === id
      ? (remaining[0]?.id || fallbackBuiltin?.id || "")
      : cur.activeWallpaperId;
    const nextCfg = normalizeSplashConfig({
      ...cur,
      wallpapers: remaining,
      activeWallpaperId: nextActiveId,
      updatedAt: Date.now()
    }, builtins);
    writeJsonSafe(splashConfigFile, nextCfg);
    if (pendingSplashEvent && pendingSplashEvent.wallpaperId === id) {
      pendingSplashEvent = null;
    }
    notifySplashConfigSynced();
    return getSplashState();
  }

  function readSplashMedia(idRaw) {
    const id = String(idRaw || "").trim();
    if (id.startsWith("builtin_")) {
      const preset = BUILTIN_SPLASH_PRESETS.find((b) => b.id === id);
      if (!preset) {
        return { ok: false, status: 404, error: "内置壁纸不存在" };
      }
      const fullPath = resolveBuiltinFilePath(preset.filename);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return { ok: false, status: 404, error: "内置壁纸文件不存在" };
      }
      try {
        const buffer = fs.readFileSync(fullPath);
        return {
          ok: true,
          buffer,
          mime: preset.mime || "image/jpeg",
          filename: preset.filename,
          item: { ...preset, size: buffer.length }
        };
      } catch {
        return { ok: false, status: 500, error: "读取内置壁纸失败" };
      }
    }
    if (!/^wp_[a-z0-9_]+$/i.test(id)) {
      return { ok: false, status: 404, error: "壁纸文件不存在" };
    }
    const cfg = getSplashConfig();
    const item = cfg.wallpapers.find((w) => w.id === id);
    if (!item) {
      return { ok: false, status: 404, error: "壁纸文件不存在" };
    }
    const fullPath = resolveSplashFilePath(item.filename);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return { ok: false, status: 404, error: "壁纸文件不存在" };
    }
    try {
      const buffer = fs.readFileSync(fullPath);
      return {
        ok: true,
        buffer,
        mime: item.mime || "application/octet-stream",
        filename: item.filename,
        item
      };
    } catch {
      return { ok: false, status: 500, error: "读取壁纸文件失败" };
    }
  }

  function notifySplashAccountSwitch({ fromEmail = "", toEmail = "", reloadWindow = true, source = "manual" } = {}) {
    const builtins = getAvailableBuiltinWallpapers();
    const cfg = normalizeSplashConfig(readJsonSafe(splashConfigFile, null), builtins);
    if (!cfg.enabled || !cfg.onAccountSwitch) {
      pendingSplashEvent = null;
      return { triggered: false, reason: "disabled" };
    }
    const now = Date.now();
    const wallpaperId = pickSplashWallpaperId(cfg, "", builtins);
    const wallpaperMeta = findSplashWallpaperMeta(cfg, wallpaperId, builtins);
    const ev = {
      id: `sw_${now}_${crypto.randomBytes(3).toString("hex")}`,
      kind: "account-switch",
      phase: reloadWindow ? "switching" : "complete",
      reloadWindow: Boolean(reloadWindow),
      fromEmail: String(fromEmail || "").trim(),
      toEmail: String(toEmail || "").trim(),
      source: String(source || "manual"),
      wallpaperId,
      wallpaperMeta,
      at: now,
      expiresAt: now + SPLASH_PENDING_TTL_MS
    };
    if (reloadWindow) {
      pendingSplashEvent = ev;
    } else {
      pendingSplashEvent = null;
    }
    if (typeof pushHostSplashEvent === "function") {
      try {
        Promise.resolve(
          pushHostSplashEvent({
            event: ev,
            config: cfg,
            builtins,
            wallpaperMeta,
            maskAccounts: Boolean(getAccountPrefs().maskAccounts)
          })
        ).catch(() => {});
      } catch {}
    }
    return { triggered: true, event: ev };
  }

  async function previewSplashAnimation({ kind = "startup", wallpaperId = "" } = {}) {
    const builtins = getAvailableBuiltinWallpapers();
    const cfg = normalizeSplashConfig(readJsonSafe(splashConfigFile, null), builtins);
    const isSwitch = kind === "account-switch" || kind === "switch";
    const resolvedWallpaperId = pickSplashWallpaperId(cfg, String(wallpaperId || "").trim(), builtins);
    const wallpaperMeta = findSplashWallpaperMeta(cfg, resolvedWallpaperId, builtins);
    const now = Date.now();
    const curEmail = String(getAuthoritativeActiveEmail(now) || cachedQuota?.email || "current@example.com").trim();
    const ev = {
      id: `pv_${now}_${crypto.randomBytes(3).toString("hex")}`,
      kind: isSwitch ? "account-switch" : "startup",
      phase: "complete",
      preview: true,
      reloadWindow: false,
      fromEmail: isSwitch ? curEmail : "",
      toEmail: isSwitch ? "workspace@gravity.dev" : curEmail,
      source: "preview",
      wallpaperId: resolvedWallpaperId,
      wallpaperMeta,
      at: now,
      expiresAt: now + SPLASH_PENDING_TTL_MS
    };
    if (typeof pushHostSplashEvent !== "function") {
      return { ok: false, error: "当前未连接 Antigravity 宿主窗口（CDP 未挂载）" };
    }
    const delivered = Boolean(
      await pushHostSplashEvent({
        event: ev,
        config: { ...cfg, enabled: true },
        builtins,
        wallpaperMeta,
        maskAccounts: Boolean(getAccountPrefs().maskAccounts)
      })
    );
    if (!delivered) {
      return { ok: false, error: "当前未连接 Antigravity 宿主窗口，请确认以引力启动模式打开后再预览" };
    }
    return { ok: true, event: ev };
  }

  function ackSplashEvent(eventIdRaw = "") {
    const eventId = String(eventIdRaw || "").trim();
    if (!pendingSplashEvent) return { ok: true, cleared: false };
    if (!eventId || pendingSplashEvent.id === eventId) {
      pendingSplashEvent = null;
      return { ok: true, cleared: true };
    }
    return { ok: true, cleared: false };
  }

  function isDeprecatedPoolKey(keyOrLabel) {
    return /\bargon\b/i.test(String(keyOrLabel || ""));
  }

  function filterDeprecatedQuotaGroups(groups) {
    if (!Array.isArray(groups)) return [];
    return groups.filter((g) => g && !isDeprecatedPoolKey(g.weeklyBucketId || g.key || g.label));
  }

  const initialDiskQuota = readJsonSafe(quotaCacheFile, null);
  let cachedQuota =
    initialDiskQuota && Array.isArray(initialDiskQuota.groups)
      ? { ...initialDiskQuota, groups: filterDeprecatedQuotaGroups(initialDiskQuota.groups) }
      : null;
  let lastAutoSwitchResult = null;
  let lsQuotaInFlight = null;
  let lastLsFetchAt = 0;
  let lastQuotaDiskWriteAt = 0;
  let lastQuotaContentSig = "";
  let sessionActivityQuotaTimer = null;
  let cachedRemote = null;
  let lastRemoteCheckAt = 0;
  let updateInProgress = false;
  let updateProgress = {
    active: false,
    stage: "idle",
    method: "",
    percent: 0,
    indeterminate: false,
    downloadedBytes: 0,
    totalBytes: 0,
    isEstimated: false,
    speedBps: 0,
    etaSeconds: null,
    copiedFiles: 0,
    totalFiles: 0,
    currentPlugin: "",
    phaseLabel: "",
    detail: "",
    targetVersion: "",
    startedAt: 0,
    updatedAt: 0,
    finishedAt: 0,
    error: "",
    result: null
  };

  function patchUpdateProgress(patch) {
    updateProgress = {
      ...updateProgress,
      ...patch,
      updatedAt: Date.now()
    };
    return updateProgress;
  }

  function getUpdateProgressSnapshot() {
    const local = getLocalVersionInfo();
    const syncStatus = readJsonSafe(syncStatusFile, null);
    const now = Date.now();
    const syncUpdatedAt = Number(syncStatus?.updatedAt || syncStatus?.startedAt || 0);
    const syncStartedAt = Number(syncStatus?.startedAt || 0);
    const syncFinishedAt = Number(syncStatus?.finishedAt || 0);
    let snap = { ...updateProgress };

    if (
      syncStatus?.state === "syncing" &&
      now - syncUpdatedAt < 35000 &&
      now - syncStartedAt < 240000 &&
      (snap.stage === "syncing" || !snap.active)
    ) {
      const copiedFiles = Number(syncStatus.copiedFiles) || snap.copiedFiles || 0;
      const totalFiles = Number(syncStatus.totalFiles) || snap.totalFiles || 0;
      const currentPlugin = String(syncStatus.currentPlugin || snap.currentPlugin || "");
      const pct = Math.max(90, Math.min(99, Number(syncStatus.percent) || snap.percent || 90));
      snap = {
        ...snap,
        active: true,
        stage: "syncing",
        percent: pct,
        indeterminate: totalFiles === 0 && copiedFiles === 0,
        copiedFiles,
        totalFiles,
        currentPlugin,
        targetVersion: String(syncStatus.targetVersion || snap.targetVersion || ""),
        phaseLabel: currentPlugin ? `正在原子同步 ${currentPlugin}...` : "正在原子同步并校验 3 个扩展...",
        detail: totalFiles > 0 ? `${copiedFiles} / ${totalFiles} 文件` : "",
        startedAt: snap.startedAt || syncStartedAt || now,
        updatedAt: syncUpdatedAt || now
      };
    } else if (
      syncStatus?.state === "done" &&
      ((snap.targetVersion && syncStatus.version === snap.targetVersion && now - syncFinishedAt < 600000) ||
        (snap.startedAt > 0 && syncFinishedAt >= snap.startedAt))
    ) {
      snap = {
        ...snap,
        active: false,
        stage: "done",
        ok: true,
        percent: 100,
        indeterminate: false,
        speedBps: 0,
        etaSeconds: null,
        copiedFiles: Number(syncStatus.copiedFiles) || snap.copiedFiles || 0,
        totalFiles: Number(syncStatus.totalFiles) || snap.totalFiles || 0,
        version: String(syncStatus.version || snap.targetVersion || local.version),
        verified: Boolean(syncStatus.verified),
        phaseLabel: "更新已完成",
        detail: `v${syncStatus.version || snap.targetVersion || local.version}`,
        finishedAt: syncFinishedAt || snap.finishedAt || now,
        error: ""
      };
      if (updateProgress.active && updateProgress.stage === "syncing") {
        updateProgress = { ...snap };
      }
    } else if (
      syncStatus?.state === "error" &&
      snap.startedAt > 0 &&
      syncFinishedAt >= snap.startedAt
    ) {
      snap = {
        ...snap,
        active: false,
        stage: "error",
        ok: false,
        indeterminate: false,
        speedBps: 0,
        etaSeconds: null,
        phaseLabel: "更新未完成",
        error: String(syncStatus.error || snap.error || "扩展文件原子同步失败"),
        detail: String(syncStatus.error || snap.error || ""),
        finishedAt: syncFinishedAt || now
      };
      if (updateProgress.active && updateProgress.stage === "syncing") {
        updateProgress = { ...snap };
      }
    }

    const elapsedMs = snap.startedAt > 0 ? Math.max(0, (snap.active ? now : (snap.finishedAt || now)) - snap.startedAt) : 0;
    return {
      ...snap,
      currentVersion: local.version,
      syncedPluginVersion: local.syncedPluginVersion || local.version,
      elapsedMs
    };
  }

  function isUpdateCurrentlyRunning() {
    return Boolean(updateInProgress || getUpdateProgressSnapshot().active);
  }

  function getLastRouteState() {
    const raw = readJsonSafe(lastRouteFile, {});
    const next = {
      enabled: false,
      route: typeof raw?.route === "string" ? raw.route : "",
      title: typeof raw?.title === "string" ? raw.title : "",
      savedAt: Number(raw?.savedAt) || 0
    };
    if (fs.existsSync(lastRouteFile) && raw?.enabled !== false) {
      try { writeJsonSafe(lastRouteFile, next); } catch {}
    }
    return {
      ok: true,
      ...next
    };
  }

  function saveLastRouteState(patch) {
    const cur = getLastRouteState();
    const next = {
      enabled: false,
      route: cur.route,
      title: cur.title,
      savedAt: cur.savedAt
    };
    if (typeof patch?.route === "string") {
      const r = patch.route.trim();
      const isStandalone = /^\/(settings-standalone|artifact|terminal-standalone)\b/i.test(r);
      if (r.startsWith("/") && !isStandalone) {
        next.route = r;
        next.savedAt = Date.now();
        if (typeof patch?.title === "string") next.title = patch.title.trim().slice(0, 120);
      }
    }
    writeJsonSafe(lastRouteFile, next);
    return { ok: true, ...next };
  }

  function normalizeThresholdK(val, fallback = 500) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.max(100, Math.min(1000, n));
  }

  function normalizeCompactCooldownMin(val, fallback = 5) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.max(1, Math.min(60, n));
  }

  function getAutoCompactState() {
    const raw = readJsonSafe(autoCompactFile, {});
    return {
      ok: true,
      enabled: raw?.enabled === true,
      thresholdK: normalizeThresholdK(raw?.thresholdK, 500),
      cooldownMinutes: normalizeCompactCooldownMin(raw?.cooldownMinutes, 5),
      lastCompactAt: Number(raw?.lastCompactAt) || 0,
      lastCascadeId: typeof raw?.lastCascadeId === "string" ? raw.lastCascadeId.trim() : "",
      lastCtxTok: Number(raw?.lastCtxTok) || 0
    };
  }

  function saveAutoCompactState(patch) {
    const cur = getAutoCompactState();
    const next = {
      enabled: typeof patch?.enabled === "boolean" ? patch.enabled : cur.enabled,
      thresholdK: patch?.thresholdK !== undefined ? normalizeThresholdK(patch.thresholdK, cur.thresholdK) : cur.thresholdK,
      cooldownMinutes: patch?.cooldownMinutes !== undefined ? normalizeCompactCooldownMin(patch.cooldownMinutes, cur.cooldownMinutes) : cur.cooldownMinutes,
      lastCompactAt: typeof patch?.lastCompactAt === "number" && patch.lastCompactAt > 0 ? patch.lastCompactAt : cur.lastCompactAt,
      lastCascadeId: typeof patch?.lastCascadeId === "string" ? patch.lastCascadeId.trim().slice(0, 120) : cur.lastCascadeId,
      lastCtxTok: typeof patch?.lastCtxTok === "number" && patch.lastCtxTok >= 0 ? Math.round(patch.lastCtxTok) : cur.lastCtxTok
    };
    writeJsonSafe(autoCompactFile, next);
    return { ok: true, ...next };
  }

  function getGuardrailsState() {
    try {
      if (!fs.existsSync(rulesPath)) {
        return { ok: true, tier: "off", enabled: false, rulesPath, bytes: 0 };
      }
      const txt = fs.readFileSync(rulesPath, "utf8");
      const m = txt.match(/aura-guardrail-tier:\s*(strict|standard|lite|off)/i);
      const tier = m ? m[1].toLowerCase() : (txt.trim().length > 0 ? "strict" : "off");
      return {
        ok: true,
        tier,
        enabled: tier !== "off",
        rulesPath,
        bytes: Buffer.byteLength(txt, "utf8")
      };
    } catch (err) {
      return { ok: false, tier: "off", enabled: false, rulesPath, error: String(err) };
    }
  }

  function setGuardrailsTier(tierRaw) {
    const tier = ["off", "lite", "standard", "strict"].includes(String(tierRaw || "").toLowerCase())
      ? String(tierRaw).toLowerCase()
      : "strict";
    try {
      if (tier === "off") {
        if (fs.existsSync(rulesPath)) fs.unlinkSync(rulesPath);
      } else {
        fs.mkdirSync(path.dirname(rulesPath), { recursive: true });
        fs.writeFileSync(rulesPath, GUARDRAIL_TEMPLATES[tier], "utf8");
      }
      return { ...getGuardrailsState(), changed: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  let hostAgentBusyState = { busy: false, updatedAt: 0 };
  let breachStreak = { email: "", ruleKey: "", count: 0, firstAt: 0, lastAt: 0 };
  let confirmRecheckTimer = null;
  let deferredBusyTimer = null;
  let adoptionWaitActive = false;
  let pendingSwitchGuard = null;
  let lastManualSwitchAt = 0;
  let switchBounceWarning = null;
  let autoSwitchWarning = null;
  let autoSwitchRefreshInFlight = null;
  let guardVerifyTimers = [];
  const tokenPrewarmAt = new Map();
  const tokenPrewarmPromises = new Map();
  const failedSwitchCandidates = new Map();
  const FAILED_CANDIDATE_TTL_MS = 10 * 60 * 1000;
  const SWITCH_BOUNCE_WARN_TTL_MS = 10 * 60 * 1000;
  const SWEEP_COOLDOWN_MS = Math.max(0, Number(quotaSweepCooldownMs) || 0);
  let lastQuotaSweepCompletedAt = 0;
  let sweepCapturedPayload = null;
  let quotaSweepPromise = null;
  let quotaSweepState = {
    active: false,
    cancelRequested: false,
    phase: "idle",
    originalEmail: "",
    currentEmail: "",
    total: 0,
    completed: 0,
    updatedCount: 0,
    skippedCount: 0,
    failedCount: 0,
    startedAt: 0,
    finishedAt: 0,
    restored: true,
    stoppedReason: "",
    dismissed: false,
    message: "",
    results: []
  };

  const accountOAuth = createAccountOAuthManager({
    accountVault,
    getOAuthCredentials: () => ({
      clientId: String(process.env.AGY_OAUTH_CLIENT_ID || oauthConfig?.clientId || "").trim(),
      clientSecret: String(process.env.AGY_OAUTH_CLIENT_SECRET || oauthConfig?.clientSecret || "").trim()
    }),
    buildProxyEnv: buildProxyChildEnv,
    getSafeCwd: getSafeExecCwd,
    onAccountAdded: (savedAccount) => {
      const addedLower = String(savedAccount?.email || "").trim().toLowerCase();
      if (addedLower) {
        failedSwitchCandidates.delete(addedLower);
        if (
          autoSwitchWarning &&
          (autoSwitchWarning.reason === "all_candidates_auth_invalid" ||
            String(autoSwitchWarning.message || "").toLowerCase().includes(addedLower))
        ) {
          autoSwitchWarning = null;
        }
        if (
          switchBounceWarning &&
          (String(switchBounceWarning.toEmail || "").toLowerCase() === addedLower ||
            String(switchBounceWarning.fromEmail || "").toLowerCase() === addedLower)
        ) {
          switchBounceWarning = null;
        }
      }
      Promise.resolve(syncHostAccounts?.()).catch(() => {});
    }
  });

  function isCandidateAuthBlocked(acc, now = Date.now()) {
    if (!acc || !acc.email) return true;
    if (acc.authInvalid) return true;
    const rec = failedSwitchCandidates.get(acc.email.toLowerCase());
    if (!rec) return false;
    if (now - rec.at < FAILED_CANDIDATE_TTL_MS) return true;
    failedSwitchCandidates.delete(acc.email.toLowerCase());
    return false;
  }

  function sanitizeAutoSwitchSnapshots(snaps) {
    if (!snaps || typeof snaps !== "object") return { snapshots: {}, changed: false };
    let changed = false;
    const out = {};
    for (const [emailKey, snap] of Object.entries(snaps)) {
      if (!snap || typeof snap !== "object") {
        out[emailKey] = snap;
        continue;
      }
      const nextSnap = { ...snap };
      for (const fk of Object.keys(nextSnap)) {
        if (fk !== "pools" && fk !== "updatedAt" && fk !== "manualResetAt" && isDeprecatedPoolKey(fk)) {
          delete nextSnap[fk];
          changed = true;
        }
      }
      if (nextSnap.pools && typeof nextSnap.pools === "object") {
        const nextPools = {};
        for (const [pk, pv] of Object.entries(nextSnap.pools)) {
          if (isDeprecatedPoolKey(pk) || isDeprecatedPoolKey(pv?.key || pv?.label)) {
            changed = true;
            continue;
          }
          const nextP = { ...pv };
          const wPct = typeof nextP.weeklyPct === "number" ? nextP.weeklyPct : null;
          if (wPct === 100 && (nextP.fiveHourPct === null || nextP.fiveHourPct === undefined)) {
            nextP.fiveHourPct = 100;
            changed = true;
          }
          if (nextP.weeklyResetTime && !nextP.fiveHourResetTime) {
            const wMs = Date.parse(nextP.weeklyResetTime);
            const upMs = Number(nextSnap.updatedAt) || 0;
            // 修复历史回退分支将约5小时重置时间误存为 weeklyResetTime 的脏字段
            if (Number.isFinite(wMs) && upMs > 0 && wMs - upMs > 0 && wMs - upMs <= 12 * 3600 * 1000) {
              if (!nextP.fiveHourResetTime) nextP.fiveHourResetTime = nextP.weeklyResetTime;
              nextP.weeklyResetTime = "";
              changed = true;
            }
          }
          nextPools[pk] = nextP;
        }
        nextSnap.pools = nextPools;
      }
      out[emailKey] = nextSnap;
    }
    return { snapshots: out, changed };
  }

  function loadAutoSwitchConfig() {
    const raw = readJsonSafe(autoSwitchFile, {});
    const weeklyEnabled = raw?.weeklyEnabled !== false;
    const fiveHourEnabled = raw?.fiveHourEnabled !== false;
    const rawPoolKey = typeof raw?.poolKey === "string" ? raw.poolKey.trim() : "";
    const migratedPool = isDeprecatedPoolKey(rawPoolKey)
      ? DEFAULT_AUTO_SWITCH_CFG.poolKey
      : (rawPoolKey || DEFAULT_AUTO_SWITCH_CFG.poolKey);
    const sanitized = sanitizeAutoSwitchSnapshots(raw?.accountQuotaSnapshots);
    const cfg = {
      ...DEFAULT_AUTO_SWITCH_CFG,
      ...(raw && typeof raw === "object" ? raw : {}),
      poolKey: migratedPool,
      accountQuotaSnapshots: sanitized.snapshots,
      weeklyEnabled,
      thresholdPct: normalizePct(raw?.thresholdPct, DEFAULT_AUTO_SWITCH_CFG.thresholdPct),
      fiveHourEnabled,
      fiveHourThresholdPct: normalizePct(raw?.fiveHourThresholdPct, DEFAULT_AUTO_SWITCH_CFG.fiveHourThresholdPct),
      cooldownMinutes: normalizeCooldown(raw?.cooldownMinutes, DEFAULT_AUTO_SWITCH_CFG.cooldownMinutes),
      autoResumeStopped: raw?.autoResumeStopped !== false,
      autoResumePrompt: normalizeAutoResumePrompt(raw?.autoResumePrompt, DEFAULT_AUTO_RESUME_PROMPT),
      lastAutoResume: raw?.lastAutoResume && typeof raw.lastAutoResume === "object" ? raw.lastAutoResume : null,
      switchHistory: Array.isArray(raw?.switchHistory) ? raw.switchHistory.slice(0, 10) : []
    };
    if ((isDeprecatedPoolKey(rawPoolKey) || sanitized.changed) && fs.existsSync(autoSwitchFile)) {
      try { writeJsonSafe(autoSwitchFile, cfg); } catch {}
    }
    return cfg;
  }

  function resetOfflineAccountSnapshots(curCfg, now = Date.now()) {
    const vault = getVaultSnapshot();
    const activeEmail = resolveAuthoritativeActiveEmail(vault, curCfg, now);
    const activeLower = activeEmail.toLowerCase();
    const nextSnaps = { ...(curCfg?.accountQuotaSnapshots || {}) };

    for (const acc of vault.accounts || []) {
      const em = String(acc?.email || "").trim();
      if (!em || (activeLower && em.toLowerCase() === activeLower)) continue;
      // 清理可能大小写不一致的旧键
      for (const k of Object.keys(nextSnaps)) {
        if (k.toLowerCase() === em.toLowerCase() && k !== em) delete nextSnaps[k];
      }
      const prev = nextSnaps[em] && typeof nextSnaps[em] === "object" ? nextSnaps[em] : {};
      const prevPools = prev.pools && typeof prev.pools === "object" ? prev.pools : {};
      const baseKeys = new Set(["gemini-weekly", "3p-weekly", ...Object.keys(prevPools)].filter((pk) => !isDeprecatedPoolKey(pk)));
      const pools = {};
      const flat = {};
      for (const pk of baseKeys) {
        const oldP = prevPools[pk] || {};
        if (isDeprecatedPoolKey(oldP?.key || oldP?.label)) continue;
        const defLabel =
          pk === "gemini-weekly"
            ? "Gemini 核心池"
            : pk === "3p-weekly"
            ? "Claude / GPT"
            : oldP.label || pk;
        pools[pk] = {
          key: pk,
          label: oldP.label || defLabel,
          weeklyPct: 100,
          weeklyResetTime: "",
          fiveHourPct: 100,
          fiveHourResetTime: ""
        };
        flat[pk] = 100;
      }
      nextSnaps[em] = {
        ...flat,
        updatedAt: now,
        manualResetAt: now,
        pools
      };
    }
    return nextSnaps;
  }

  function saveAutoSwitchConfig(patch) {
    const cur = loadAutoSwitchConfig();
    const now = Number(patch?.now) || Date.now();
    const rawPoolPatch = typeof patch?.poolKey === "string" ? patch.poolKey.trim() : "";
    const safePoolPatch = rawPoolPatch ? (isDeprecatedPoolKey(rawPoolPatch) ? DEFAULT_AUTO_SWITCH_CFG.poolKey : rawPoolPatch) : "";
    const next = {
      ...cur,
      ...(typeof patch?.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(safePoolPatch ? { poolKey: safePoolPatch } : {}),
      ...(typeof patch?.weeklyEnabled === "boolean" ? { weeklyEnabled: patch.weeklyEnabled } : {}),
      ...(patch?.thresholdPct !== undefined ? { thresholdPct: normalizePct(patch.thresholdPct, cur.thresholdPct) } : {}),
      ...(typeof patch?.fiveHourEnabled === "boolean" ? { fiveHourEnabled: patch.fiveHourEnabled } : {}),
      ...(patch?.fiveHourThresholdPct !== undefined
        ? { fiveHourThresholdPct: normalizePct(patch.fiveHourThresholdPct, cur.fiveHourThresholdPct) }
        : {}),
      ...(patch?.cooldownMinutes !== undefined
        ? { cooldownMinutes: normalizeCooldown(patch.cooldownMinutes, cur.cooldownMinutes) }
        : {}),
      ...(typeof patch?.reloadWindow === "boolean" ? { reloadWindow: patch.reloadWindow } : {}),
      ...(typeof patch?.autoResumeStopped === "boolean" ? { autoResumeStopped: patch.autoResumeStopped } : {}),
      ...(typeof patch?.autoResumePrompt === "string"
        ? { autoResumePrompt: normalizeAutoResumePrompt(patch.autoResumePrompt, cur.autoResumePrompt) }
        : {}),
      ...(Array.isArray(patch?.accountOrder)
        ? { accountOrder: [...new Set(patch.accountOrder.map((x) => String(x || "").trim()).filter(Boolean))] }
        : {}),
      ...(patch?.resetOfflineSnapshots === true
        ? { accountQuotaSnapshots: resetOfflineAccountSnapshots(cur, now) }
        : {})
    };
    breachStreak = { email: "", ruleKey: "", count: 0, firstAt: 0, lastAt: 0 };
    writeJsonSafe(autoSwitchFile, next);
    return next;
  }

  function buildOrderedAccounts(vaultAccounts, savedOrder, opts = null) {
    const byLower = new Map();
    for (const a of vaultAccounts || []) {
      if (a && a.email) byLower.set(a.email.toLowerCase(), a);
    }
    const ordered = [];
    const seen = new Set();
    const hasSavedOrder = Array.isArray(savedOrder) && savedOrder.some((em) => {
      const k = String(em || "").toLowerCase();
      return k && byLower.has(k);
    });
    if (hasSavedOrder) {
      for (const em of savedOrder || []) {
        const k = String(em || "").toLowerCase();
        if (byLower.has(k) && !seen.has(k)) {
          ordered.push(byLower.get(k));
          seen.add(k);
        }
      }
      for (const a of vaultAccounts || []) {
        if (!a || !a.email) continue;
        const k = a.email.toLowerCase();
        if (!seen.has(k)) {
          ordered.push(a);
          seen.add(k);
        }
      }
      const activeLower = String(opts?.activeEmail || "").trim().toLowerCase();
      if (activeLower && ordered.length > 1) {
        const activeIdx = ordered.findIndex((a) => a && a.email && a.email.toLowerCase() === activeLower);
        if (activeIdx > 0) {
          const [activeAcc] = ordered.splice(activeIdx, 1);
          ordered.unshift(activeAcc);
        }
      }
      return ordered;
    }

    const rawList = [];
    for (const a of vaultAccounts || []) {
      if (!a || !a.email) continue;
      const k = a.email.toLowerCase();
      if (!seen.has(k)) {
        rawList.push(a);
        seen.add(k);
      }
    }
    if (!opts || typeof opts !== "object" || rawList.length < 2) {
      return rawList;
    }
    const activeLower = String(opts.activeEmail || "").trim().toLowerCase();
    const lastFromLower = String(opts.lastSwitchFrom || "").trim().toLowerCase();
    const isDemoted = typeof opts.isDemoted === "function" ? opts.isDemoted : () => false;

    const curGroup = [];
    const healthyOffline = [];
    const demotedOffline = [];
    for (const a of rawList) {
      const k = a.email.toLowerCase();
      if (activeLower && k === activeLower) {
        curGroup.push(a);
      } else if ((lastFromLower && k === lastFromLower) || isDemoted(a.email)) {
        demotedOffline.push(a);
      } else {
        healthyOffline.push(a);
      }
    }
    // 同为降级离线号时，刚被替换的 lastSwitchFrom 固定置于队尾末位
    demotedOffline.sort((a, b) => {
      const aLast = a.email.toLowerCase() === lastFromLower ? 1 : 0;
      const bLast = b.email.toLowerCase() === lastFromLower ? 1 : 0;
      return aLast - bLast;
    });
    return [...curGroup, ...healthyOffline, ...demotedOffline];
  }

  /**
   * 切号发生后将新切入账号置首（#1）、被替换的低额度旧账号沉至队尾（#N），其余按环顺位后移。
   * @param {Array<{email: string}>} orderedAccounts
   * @param {string} fromEmail
   * @param {string} toEmail
   * @returns {string[]}
   */
  function rotateAccountOrderOnSwitch(orderedAccounts, fromEmail, toEmail) {
    const list = Array.isArray(orderedAccounts) ? orderedAccounts.filter((a) => a && a.email) : [];
    const toClean = String(toEmail || "").trim();
    const fromClean = String(fromEmail || "").trim();
    if (!toClean) return list.map((a) => a.email);
    const toLower = toClean.toLowerCase();
    const fromLower = fromClean.toLowerCase();

    const byLower = new Map();
    for (const a of list) byLower.set(a.email.toLowerCase(), a.email);
    const actualTo = byLower.get(toLower) || toClean;
    const actualFrom = fromLower ? (byLower.get(fromLower) || fromClean) : "";

    const toIdx = list.findIndex((a) => a.email.toLowerCase() === toLower);
    const rest = [];
    if (toIdx >= 0) {
      for (let i = 1; i < list.length; i++) {
        const em = list[(toIdx + i) % list.length].email;
        const k = em.toLowerCase();
        if (k !== toLower && k !== fromLower) rest.push(em);
      }
    } else {
      for (const a of list) {
        const k = a.email.toLowerCase();
        if (k !== toLower && k !== fromLower) rest.push(a.email);
      }
    }

    const out = [actualTo, ...rest];
    if (actualFrom && fromLower !== toLower) {
      out.push(actualFrom);
    }
    const seen = new Set();
    return out.filter((em) => {
      const k = em.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function findAccountSnapshot(snaps, email) {
    if (!snaps || typeof snaps !== "object" || !email) return null;
    if (snaps[email]) return snaps[email];
    const target = String(email).toLowerCase();
    for (const [k, v] of Object.entries(snaps)) {
      if (k.toLowerCase() === target) return v;
    }
    return null;
  }

  function resolveEffectivePoolSnapshot(snap, poolKey, now = Date.now()) {
    if (!snap || typeof snap !== "object") return null;
    const normalizeEntry = (p) => {
      const resetMs = p.weeklyResetTime ? Date.parse(p.weeklyResetTime) : NaN;
      const resetRecovered = Number.isFinite(resetMs) && now > resetMs;
      const effectiveWeeklyPct = resetRecovered ? 100 : p.weeklyPct;

      const hasFiveHour = typeof p.fiveHourPct === "number";
      const hResetMs = p.fiveHourResetTime ? Date.parse(p.fiveHourResetTime) : NaN;
      const fiveHourResetRecovered = Number.isFinite(hResetMs) && now > hResetMs;
      const effectiveFiveHourPct = hasFiveHour ? (fiveHourResetRecovered ? 100 : p.fiveHourPct) : null;

      return {
        ...p,
        pct: effectiveWeeklyPct,
        rawPct: p.weeklyPct,
        effectivePct: Math.min(effectiveWeeklyPct, effectiveFiveHourPct ?? 100),
        effectiveWeeklyPct,
        resetRecovered,
        effectiveFiveHourPct,
        fiveHourResetRecovered
      };
    };

    const poolsObj = snap.pools && typeof snap.pools === "object" ? snap.pools : null;
    if (poolsObj) {
      const entries = Object.values(poolsObj).filter(
        (p) => p && typeof p.weeklyPct === "number" && !isDeprecatedPoolKey(p.key || p.label)
      );
      if (!poolKey || poolKey === "any-weekly") {
        const normalized = entries.map(normalizeEntry);
        normalized.sort((a, b) => a.effectivePct - b.effectivePct);
        return normalized[0] || null;
      }
      const safeKey = isDeprecatedPoolKey(poolKey) ? "gemini-weekly" : poolKey;
      let matched = poolsObj[safeKey];
      if (!matched || isDeprecatedPoolKey(matched?.key || matched?.label)) {
        if (safeKey === "gemini-weekly") matched = entries.find((e) => /gemini/i.test(e.key || "") && !isDeprecatedPoolKey(e.key || e.label));
        else if (safeKey === "3p-weekly") matched = entries.find((e) => /3p|claude|gpt/i.test(e.key || "") || /claude|gpt/i.test(e.label || ""));
      }
      if (matched && typeof matched.weeklyPct === "number") {
        return normalizeEntry(matched);
      }
    }
    if (poolKey && !isDeprecatedPoolKey(poolKey) && typeof snap[poolKey] === "number") {
      return {
        key: poolKey,
        pct: snap[poolKey],
        rawPct: snap[poolKey],
        effectiveWeeklyPct: snap[poolKey],
        resetRecovered: false,
        fiveHourPct: null,
        effectiveFiveHourPct: null,
        fiveHourResetRecovered: false
      };
    }
    return null;
  }

  function formatAccountPools(snap, now = Date.now()) {
    if (!snap || typeof snap !== "object") return [];
    const poolsObj = snap.pools && typeof snap.pools === "object" ? snap.pools : null;
    if (poolsObj) {
      return Object.values(poolsObj)
        .filter((p) => p && typeof p.weeklyPct === "number" && !isDeprecatedPoolKey(p.key || p.label))
        .map((p) => {
          const resetMs = p.weeklyResetTime ? Date.parse(p.weeklyResetTime) : NaN;
          const resetRecovered = Number.isFinite(resetMs) && now > resetMs;
          const effectiveWeeklyPct = resetRecovered ? 100 : p.weeklyPct;
          const hResetMs = p.fiveHourResetTime ? Date.parse(p.fiveHourResetTime) : NaN;
          const fiveHourResetRecovered = Number.isFinite(hResetMs) && now > hResetMs;
          const rawFiveHourPct = typeof p.fiveHourPct === "number" ? p.fiveHourPct : (effectiveWeeklyPct === 100 ? 100 : null);
          const effectiveFiveHourPct = rawFiveHourPct !== null ? (fiveHourResetRecovered ? 100 : rawFiveHourPct) : null;
          return {
            key: p.key || "",
            label: p.label || p.key || "",
            weeklyPct: p.weeklyPct,
            effectiveWeeklyPct,
            resetRecovered,
            weeklyResetTime: p.weeklyResetTime || "",
            fiveHourPct: rawFiveHourPct,
            effectiveFiveHourPct,
            fiveHourResetRecovered,
            fiveHourResetTime: p.fiveHourResetTime || ""
          };
        });
    }
    const labelMap = {
      "gemini-weekly": "Gemini 核心池",
      "3p-weekly": "Claude / GPT"
    };
    const out = [];
    for (const [k, v] of Object.entries(snap)) {
      if (k === "updatedAt" || k === "pools" || typeof v !== "number" || isDeprecatedPoolKey(k)) continue;
      out.push({
        key: k,
        label: labelMap[k] || k,
        weeklyPct: v,
        effectiveWeeklyPct: v,
        resetRecovered: false,
        weeklyResetTime: "",
        fiveHourPct: null,
        effectiveFiveHourPct: null,
        fiveHourResetRecovered: false,
        fiveHourResetTime: ""
      });
    }
    return out;
  }

  function isSnapshotBelowThreshold(snap, poolKey, cfg, now = Date.now()) {
    if (!snap) return false;
    const weeklyTh = Number(cfg?.thresholdPct ?? 10);
    const fiveHourTh = Number(cfg?.fiveHourThresholdPct ?? 10);
    const checkWeekly = cfg?.weeklyEnabled !== false;
    const checkFiveHour = cfg?.fiveHourEnabled !== false;
    const bucket = poolKey === "any-weekly" ? "" : (poolKey || cfg?.poolKey);
    const eff = resolveEffectivePoolSnapshot(snap, bucket, now);
    if (!eff) return false;
    const wBlocked =
      checkWeekly &&
      !eff.resetRecovered &&
      typeof eff.effectiveWeeklyPct === "number" &&
      eff.effectiveWeeklyPct <= weeklyTh;
    const hBlocked =
      checkFiveHour &&
      !eff.fiveHourResetRecovered &&
      typeof eff.effectiveFiveHourPct === "number" &&
      eff.effectiveFiveHourPct <= fiveHourTh;
    return Boolean(wBlocked || hBlocked);
  }

  function makeOrderOpts(activeEmail, cfg, poolKey, now = Date.now()) {
    const snaps = cfg?.accountQuotaSnapshots || {};
    return {
      activeEmail,
      lastSwitchFrom: cfg?.lastSwitchFrom || "",
      isDemoted: (email) => isSnapshotBelowThreshold(findAccountSnapshot(snaps, email), poolKey, cfg, now)
    };
  }

  function pickNextCandidates(orderedAccounts, activeEmail, monitoredBucketId, cfg, snaps, now) {
    if (!Array.isArray(orderedAccounts) || orderedAccounts.length < 2) return [];

    const activeLower = String(activeEmail || "").toLowerCase();
    const curIdx = orderedAccounts.findIndex((a) => a.email.toLowerCase() === activeLower);
    const rotated = [];
    const startIdx = curIdx >= 0 ? curIdx + 1 : 0;
    for (let i = 0; i < orderedAccounts.length; i++) {
      const acc = orderedAccounts[(startIdx + i) % orderedAccounts.length];
      if (acc && acc.email && acc.email.toLowerCase() !== activeLower) rotated.push(acc);
    }
    if (rotated.length === 0) return [];

    const healthy = rotated.filter((cand) => !isCandidateAuthBlocked(cand, now));
    if (healthy.length === 0) return [];

    const out = [];
    const seen = new Set();
    // 第 1 轮：严格按顺位优先选择已知余量充足（或未建快照/已到期重置）的候选账号
    for (const cand of healthy) {
      const snap = findAccountSnapshot(snaps, cand.email);
      if (!isSnapshotBelowThreshold(snap, monitoredBucketId || cfg?.poolKey, cfg, now)) {
        const k = cand.email.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          out.push(cand);
        }
      }
    }

    // 第 2 轮（提前重置兜底）：若全部候选的本地快照均不足，按顺位挑快照已超过 30 分钟的离线号实测一次
    if (out.length === 0) {
      for (const cand of healthy) {
        const snap = findAccountSnapshot(snaps, cand.email);
        if (snap && now - (snap.updatedAt || 0) >= 30 * 60 * 1000) {
          const k = cand.email.toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            out.push(cand);
          }
        }
      }
    }
    return out;
  }

  function pickNextCandidate(orderedAccounts, activeEmail, monitoredBucketId, cfg, snaps, now) {
    const list = pickNextCandidates(orderedAccounts, activeEmail, monitoredBucketId, cfg, snaps, now);
    return list[0] || null;
  }

  function getVaultSnapshot() {
    if (!accountVault || typeof accountVault.listAccounts !== "function") {
      return { available: false, currentEmail: "", accounts: [] };
    }
    try {
      const res = accountVault.listAccounts();
      const accounts = Array.isArray(res?.accounts) ? res.accounts : (Array.isArray(res) ? res : []);
      const currentEmail = res?.currentEmail || res?.activeEmail || accounts.find((a) => a.isCurrent || a.active)?.email || "";
      return { available: true, currentEmail, accounts };
    } catch {
      return { available: false, currentEmail: "", accounts: [] };
    }
  }

  function getActiveBounceWarning(now = Date.now()) {
    if (!switchBounceWarning) return null;
    const at = Number(switchBounceWarning.at) || 0;
    if (at > 0 && now - at > SWITCH_BOUNCE_WARN_TTL_MS) {
      switchBounceWarning = null;
      return null;
    }
    return switchBounceWarning;
  }

  function resolveAuthoritativeActiveEmail(vault, cfg = null, now = Date.now()) {
    if (quotaSweepState.active && quotaSweepState.originalEmail) {
      return String(quotaSweepState.originalEmail).trim();
    }
    const vaultEmail = String(vault?.currentEmail || "").trim();
    const liveEmail = String(cachedQuota?.email || "").trim();
    if (adoptionWaitActive || pendingSwitchGuard) {
      return vaultEmail || liveEmail || "";
    }
    if (liveEmail.includes("@")) {
      const liveLower = liveEmail.toLowerCase();
      const vaultLower = vaultEmail.toLowerCase();
      if (!vaultEmail || liveLower === vaultLower) {
        return liveEmail;
      }
      const activeBounce = getActiveBounceWarning(now);
      const bounceFromLower = String(activeBounce?.fromEmail || "").trim().toLowerCase();
      if (bounceFromLower && bounceFromLower === liveLower) {
        return liveEmail;
      }
      const liveUpdatedAt = Number(cachedQuota?.updatedAt) || 0;
      const latestSwitchAt = Math.max(Number(cfg?.lastSwitchAt) || 0, lastManualSwitchAt);
      if (liveUpdatedAt > 0 && liveUpdatedAt >= latestSwitchAt && now - liveUpdatedAt <= 10 * 60 * 1000) {
        return liveEmail;
      }
    }
    return vaultEmail || liveEmail || "";
  }

  function getAuthoritativeActiveEmail(now = Date.now()) {
    return resolveAuthoritativeActiveEmail(getVaultSnapshot(), loadAutoSwitchConfig(), now);
  }

  function extractMonitoredPoolMetrics(quotaPayload, poolKey, now = Date.now()) {
    const groups = filterDeprecatedQuotaGroups(quotaPayload?.groups);
    const entries = [];
    for (const g of groups) {
      const rawW = typeof g.weeklyPct === "number" ? g.weeklyPct : (typeof g.pct === "number" ? g.pct : null);
      const rawH = typeof g.fiveHourPct === "number" ? g.fiveHourPct : null;
      if (rawW === null && rawH === null) continue;

      const wResetTime = g.weeklyResetTime || g.resetTime || "";
      const wResetMs = wResetTime ? Date.parse(wResetTime) : NaN;
      const weeklyRecovered = Number.isFinite(wResetMs) && now > wResetMs;
      const wPct = rawW !== null ? (weeklyRecovered ? 100 : rawW) : null;

      const hResetTime = g.fiveHourResetTime || "";
      const hResetMs = hResetTime ? Date.parse(hResetTime) : NaN;
      const fiveHourRecovered = Number.isFinite(hResetMs) && now > hResetMs;
      const hPct = rawH !== null ? (fiveHourRecovered ? 100 : rawH) : null;

      entries.push({
        bucketId: g.weeklyBucketId || g.key || "",
        key: g.key || "",
        label: g.label || g.key || "",
        weeklyPct: wPct,
        rawWeeklyPct: rawW,
        weeklyRecovered,
        weeklyResetTime: wResetTime,
        fiveHourPct: hPct,
        rawFiveHourPct: rawH,
        fiveHourRecovered,
        fiveHourResetTime: hResetTime
      });
    }
    if (entries.length === 0) return { weekly: null, fiveHour: null };

    if (poolKey === "any-weekly") {
      const weeklyList = entries.filter((e) => typeof e.weeklyPct === "number").sort((a, b) => a.weeklyPct - b.weeklyPct);
      const fiveHList = entries.filter((e) => typeof e.fiveHourPct === "number").sort((a, b) => a.fiveHourPct - b.fiveHourPct);
      return {
        weekly: weeklyList[0] ? { ...weeklyList[0], pct: weeklyList[0].weeklyPct } : null,
        fiveHour: fiveHList[0] ? { ...fiveHList[0], pct: fiveHList[0].fiveHourPct } : null
      };
    }

    const safeKey = isDeprecatedPoolKey(poolKey) ? "gemini-weekly" : poolKey;
    let matched = entries.find((e) => e.bucketId === safeKey || e.key === safeKey);
    if (!matched) {
      if (safeKey === "gemini-weekly") matched = entries.find((e) => /gemini/i.test(e.bucketId) && !isDeprecatedPoolKey(e.bucketId)) || entries[0];
      else if (safeKey === "3p-weekly") matched = entries.find((e) => /3p|claude|gpt/i.test(e.bucketId) || /claude|gpt/i.test(e.label)) || null;
    }
    if (!matched) return { weekly: null, fiveHour: null };
    return {
      weekly: typeof matched.weeklyPct === "number" ? { ...matched, pct: matched.weeklyPct } : null,
      fiveHour: typeof matched.fiveHourPct === "number" ? { ...matched, pct: matched.fiveHourPct } : null
    };
  }

  function resetBreachStreak() {
    breachStreak = { email: "", ruleKey: "", count: 0, firstAt: 0, lastAt: 0 };
    if (confirmRecheckTimer) {
      clearTimeout(confirmRecheckTimer);
      confirmRecheckTimer = null;
    }
    if (deferredBusyTimer) {
      clearTimeout(deferredBusyTimer);
      deferredBusyTimer = null;
    }
  }

  function scheduleConfirmRecheck() {
    if (confirmRecheckTimer) return;
    if (!process.env.ANTIGRAVITY_LS_ADDRESS || !process.env.ANTIGRAVITY_CSRF_TOKEN) return;
    confirmRecheckTimer = setTimeout(() => {
      confirmRecheckTimer = null;
      fetchQuotaFromLanguageServer(true).catch(() => {});
    }, 1800);
    if (typeof confirmRecheckTimer.unref === "function") confirmRecheckTimer.unref();
  }

  function scheduleDeferredBusyRecheck() {
    if (deferredBusyTimer) return;
    deferredBusyTimer = setTimeout(async () => {
      deferredBusyTimer = null;
      let liveBusy = null;
      if (typeof queryHostAgentBusy === "function") {
        try {
          const res = await queryHostAgentBusy();
          if (typeof res === "boolean") liveBusy = res;
        } catch {}
      }
      if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
        try {
          const beforeAt = cachedQuota?.updatedAt || 0;
          await fetchQuotaFromLanguageServer(true);
          if ((cachedQuota?.updatedAt || 0) > beforeAt) return;
        } catch {}
      }
      if (liveBusy === false && cachedQuota) {
        updateQuotaCache(cachedQuota, { agentBusy: false });
      } else if (liveBusy === true) {
        scheduleDeferredBusyRecheck();
      }
    }, 2800);
    if (typeof deferredBusyTimer.unref === "function") deferredBusyTimer.unref();
  }

  function clearGuardVerifyTimers() {
    for (const t of guardVerifyTimers) {
      clearTimeout(t);
    }
    guardVerifyTimers = [];
  }

  function prewarmNextCandidateToken(vault, curEmail, poolKey, cfg, now = Date.now()) {
    if (!accountVault || typeof accountVault.refreshAccountBeforeSwitch !== "function") return;
    try {
      const ordered = buildOrderedAccounts(vault?.accounts || [], cfg?.accountOrder, makeOrderOpts(curEmail, cfg, poolKey || cfg?.poolKey, now));
      if (ordered.length < 2) return;
      const cand = pickNextCandidate(ordered, curEmail, poolKey || cfg?.poolKey, cfg, cfg?.accountQuotaSnapshots || {}, now);
      const email = String(cand?.email || "").trim();
      if (!email) return;
      const key = email.toLowerCase();
      if (tokenPrewarmPromises.has(key)) return;
      const lastPrewarm = Number(tokenPrewarmAt.get(key) || 0);
      if (now - lastPrewarm < 180000) return;
      tokenPrewarmAt.set(key, now);
      const p = Promise.resolve(accountVault.refreshAccountBeforeSwitch(email))
        .then((res) => {
          if (res && res.invalidGrant) {
            failedSwitchCandidates.set(key, { at: Date.now(), reason: res.error || "invalid_grant" });
          }
          return res;
        })
        .catch(() => null)
        .finally(() => {
          tokenPrewarmPromises.delete(key);
        });
      tokenPrewarmPromises.set(key, p);
    } catch {}
  }

  async function triggerLsAuthSync(timeoutMs = 6000) {
    const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || "";
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || "";
    try {
      if (lsAddress && csrfToken) {
        const baseUrl = /^https?:\/\//i.test(lsAddress) ? lsAddress.replace(/\/+$/, "") : `http://${lsAddress}`;
        const baseBudget = Math.max(1000, Number(timeoutMs) || 6000);
        const postRpc = async (method, ms) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), ms);
          if (typeof timer.unref === "function") timer.unref();
          try {
            const r = await fetch(`${baseUrl}/exa.language_server_pb.LanguageServerService/${method}`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-codeium-csrf-token": csrfToken },
              body: "{}",
              signal: ctrl.signal
            });
            return Boolean(r && r.ok);
          } catch {
            return false;
          } finally {
            clearTimeout(timer);
          }
        };
        const hasAuthTokenOk = await postRpc("HasAuthToken", Math.min(2500, baseBudget));
        const getAuthStatusOk = await postRpc("GetAuthStatus", Math.max(4500, baseBudget));
        if (hasAuthTokenOk || getAuthStatusOk) {
          return { ok: true, via: "ls", hasAuthTokenOk, getAuthStatusOk };
        }
      }
      if (typeof triggerHostAuthSync === "function") {
        const hostOk = Boolean(await triggerHostAuthSync());
        return { ok: hostOk, via: "host" };
      }
    } catch {}
    return { ok: false };
  }

  async function waitForLsAccountAdoptionAndReload(toEmail, fromEmail = "", { reloadWindow = true } = {}) {
    if (!reloadWindow || typeof reloadHostWindow !== "function") {
      return { adopted: false, reloaded: false };
    }
    const toLower = String(toEmail || "").trim().toLowerCase();
    const fromLower = String(fromEmail || "").trim().toLowerCase();
    const sleep = (ms) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (typeof t.unref === "function") t.unref();
      });
    const syncFreshKeychainBack = () => {
      if (!accountVault || typeof accountVault.saveCurrentAccount !== "function" || !toLower) return;
      try {
        const kcLower = String(accountVault.getCurrentKeychainAccount?.()?.email || "").trim().toLowerCase();
        if (kcLower === toLower) {
          accountVault.saveCurrentAccount(toEmail);
        }
      } catch {}
    };

    adoptionWaitActive = true;
    let adopted = false;
    let reloaded = false;
    try {
      const hasLsEnv = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
      if ((hasLsEnv || typeof triggerHostAuthSync === "function") && toLower) {
        const delays = [250, 750, 1100, 1400, 1700];
        for (let i = 0; i < delays.length; i++) {
          await sleep(delays[i]);
          try { await triggerLsAuthSync(6000); } catch {}
          try { await fetchQuotaFromLanguageServer(true); } catch {}
          const liveLower = String(cachedQuota?.email || "").trim().toLowerCase();
          if (liveLower === toLower) {
            adopted = true;
            syncFreshKeychainBack();
            break;
          }
          if (i === 1 && (!liveLower || liveLower === fromLower || liveLower !== toLower)) {
            if (accountVault) {
              let kcLower = "";
              try {
                kcLower = String(accountVault.getCurrentKeychainAccount?.()?.email || "").trim().toLowerCase();
              } catch {}
              if (!kcLower || kcLower !== toLower) {
                if (typeof accountVault.refreshAccountBeforeSwitch === "function") {
                  try { await accountVault.refreshAccountBeforeSwitch(toEmail); } catch {}
                }
                if (typeof accountVault.switchAccount === "function") {
                  try { accountVault.switchAccount(toEmail); } catch {}
                }
              }
            }
          }
        }
      } else {
        await sleep(1100);
      }

      try {
        if (adopted) markAutoResumeAccountAdopted(toEmail);
        reloaded = Boolean(await reloadHostWindow());
      } catch {}
    } finally {
      adoptionWaitActive = false;
      if (pendingSwitchGuard && String(pendingSwitchGuard.toEmail || "").trim().toLowerCase() === toLower) {
        const doneAt = Date.now();
        pendingSwitchGuard.lastRetryAt = doneAt;
        pendingSwitchGuard.graceUntil = doneAt + 5000;
        scheduleGuardVerifications();
      }
    }

    const postTimer = setTimeout(() => {
      Promise.resolve(adopted ? null : triggerLsAuthSync(6000))
        .catch(() => {})
        .finally(() => {
          Promise.resolve(fetchQuotaFromLanguageServer(true))
            .then(() => {
              const liveNow = String(cachedQuota?.email || "").trim().toLowerCase();
              if (liveNow === toLower) syncFreshKeychainBack();
            })
            .catch(() => {});
          if (typeof triggerHostQuotaRefresh === "function") {
            Promise.resolve(triggerHostQuotaRefresh()).catch(() => {});
          }
        });
    }, 2500);
    if (typeof postTimer.unref === "function") postTimer.unref();

    return { adopted, reloaded };
  }

  function notifyManualAccountSwitch(email = "", fromEmail = "") {
    lastManualSwitchAt = Date.now();
    pendingSwitchGuard = null;
    switchBounceWarning = null;
    autoSwitchWarning = null;
    clearGuardVerifyTimers();
    resetBreachStreak();
    if (!quotaSweepState.active && (quotaSweepState.phase === "restore_failed" || quotaSweepState.phase === "unsupported")) {
      quotaSweepState.phase = "idle";
      quotaSweepState.restored = true;
      quotaSweepState.stoppedReason = "";
      quotaSweepState.message = "";
      quotaSweepState.dismissed = true;
    }
    const clean = String(email || "").trim();
    const fromClean = String(fromEmail || "").trim();
    if (clean) {
      failedSwitchCandidates.delete(clean.toLowerCase());
      const curPlan = loadAutoResumePlan();
      if (curPlan && String(curPlan.toEmail || "").toLowerCase() !== clean.toLowerCase()) {
        abortAutoResumePlan("manual_switch_override");
      }
    }
    if (clean.includes("@")) {
      notifyHistoryAccount(clean);
    }
    if (clean.includes("@") && fromClean.includes("@") && clean.toLowerCase() !== fromClean.toLowerCase()) {
      const now = Date.now();
      try {
        const cfg = loadAutoSwitchConfig();
        const vault = getVaultSnapshot();
        const monitoredBucket = cfg.poolKey === "any-weekly" ? "" : cfg.poolKey;
        const ordered = buildOrderedAccounts(
          vault.accounts,
          cfg.accountOrder,
          makeOrderOpts(clean, cfg, monitoredBucket || cfg.poolKey, now)
        );
        const rotatedOrder = rotateAccountOrderOnSwitch(ordered, fromClean, clean);
        writeJsonSafe(autoSwitchFile, {
          ...cfg,
          accountOrder: rotatedOrder,
          lastSwitchAt: now,
          lastSwitchFrom: fromClean,
          lastSwitchTo: clean,
          lastSwitchKind: "manual",
          lastTriggerReason: ""
        });
      } catch {}
      pendingSwitchGuard = {
        fromEmail: fromClean,
        toEmail: clean,
        at: now,
        expiresAt: now + 90000,
        retries: 0,
        lastRetryAt: now,
        graceUntil: 0
      };
      scheduleGuardVerifications();
    }
  }

  function scheduleGuardVerifications() {
    clearGuardVerifyTimers();
    const hasLsEnv = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
    if (!hasLsEnv && typeof triggerHostAuthSync !== "function") return;
    for (const delayMs of [6000, 14000, 26000]) {
      const t = setTimeout(() => {
        if (!pendingSwitchGuard || adoptionWaitActive) return;
        Promise.resolve(triggerLsAuthSync(3000))
          .catch(() => {})
          .finally(() => {
            if (!pendingSwitchGuard || adoptionWaitActive) return;
            fetchQuotaFromLanguageServer(true).catch(() => {});
          });
      }, delayMs);
      if (typeof t.unref === "function") t.unref();
      guardVerifyTimers.push(t);
    }
  }

  function verifyPostSwitchState(liveEmailRaw, now = Date.now(), cfgOverride = null) {
    if (quotaSweepState.active) return null;
    if (!pendingSwitchGuard) return null;
    if (adoptionWaitActive) return null;
    if (now > pendingSwitchGuard.expiresAt) {
      pendingSwitchGuard = null;
      clearGuardVerifyTimers();
      return null;
    }
    if (pendingSwitchGuard.graceUntil && now < pendingSwitchGuard.graceUntil) {
      return null;
    }
    const liveLower = String(liveEmailRaw || "").trim().toLowerCase();
    if (!liveLower) return null;
    const toLower = String(pendingSwitchGuard.toEmail || "").toLowerCase();
    const fromLower = String(pendingSwitchGuard.fromEmail || "").toLowerCase();
    if (liveLower === toLower) {
      pendingSwitchGuard = null;
      switchBounceWarning = null;
      clearGuardVerifyTimers();
      markAutoResumeAccountAdopted(liveEmailRaw);
      return null;
    }
    if (liveLower === fromLower) {
      if (
        pendingSwitchGuard.retries < 2 &&
        now - pendingSwitchGuard.lastRetryAt >= 2500 &&
        accountVault &&
        typeof accountVault.switchAccount === "function"
      ) {
        pendingSwitchGuard.retries += 1;
        pendingSwitchGuard.lastRetryAt = now;
        const toEmail = pendingSwitchGuard.toEmail;
        const doBounceRetry = () => {
          const retryNow = Date.now();
          if (pendingSwitchGuard) {
            pendingSwitchGuard.graceUntil = Math.max(pendingSwitchGuard.graceUntil || 0, retryNow + 4500);
          }
          try {
            accountVault.switchAccount(toEmail);
            notifyHistoryAccount(toEmail);
            if (typeof recordAccountSwitch === "function") {
              try { recordAccountSwitch(toEmail); } catch {}
            }
          } catch {}
          const cfg = cfgOverride || loadAutoSwitchConfig();
          const hasLsEnv = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
          const shouldReload = Boolean(cfg.reloadWindow && typeof reloadHostWindow === "function");
          if (hasLsEnv || typeof triggerHostAuthSync === "function" || shouldReload) {
            adoptionWaitActive = true;
            (async () => {
              try {
                try { await triggerLsAuthSync(3500); } catch {}
                if (shouldReload) {
                  await new Promise((resolve) => {
                    const t = setTimeout(resolve, 500);
                    if (typeof t.unref === "function") t.unref();
                  });
                  try { await reloadHostWindow(); } catch {}
                }
              } finally {
                adoptionWaitActive = false;
                if (pendingSwitchGuard) {
                  pendingSwitchGuard.graceUntil = Math.max(pendingSwitchGuard.graceUntil || 0, Date.now() + 4500);
                }
              }
            })().catch(() => {});
          }
        };
        if (
          typeof accountVault.isAccountTokenExpiring === "function" &&
          typeof accountVault.refreshAccountBeforeSwitch === "function" &&
          accountVault.isAccountTokenExpiring(toEmail)
        ) {
          Promise.resolve(accountVault.refreshAccountBeforeSwitch(toEmail, 5000))
            .then((ref) => {
              if (ref && (ref.refreshed || ref.fresh)) doBounceRetry();
            })
            .catch(() => {});
          return {
            triggered: false,
            bounceRetryRefreshing: true,
            fromEmail: liveEmailRaw,
            toEmail
          };
        }
        try {
          doBounceRetry();
          return {
            triggered: true,
            bounceRecovered: true,
            at: now,
            fromEmail: liveEmailRaw,
            toEmail,
            reason: `检测到切号回弹至 ${liveEmailRaw}，已自动纠偏切换至 ${toEmail}`
          };
        } catch {}
      } else if (pendingSwitchGuard.retries >= 2 && now - pendingSwitchGuard.lastRetryAt >= 5000) {
        switchBounceWarning = {
          fromEmail: liveEmailRaw,
          toEmail: pendingSwitchGuard.toEmail,
          at: now,
          reason: "bounce_detected",
          message: `切号至 ${pendingSwitchGuard.toEmail} 后被客户端弹回 ${liveEmailRaw}，请关闭多余窗口或重启一次客户端后重试`
        };
        pendingSwitchGuard = null;
        clearGuardVerifyTimers();
        abortAutoResumePlan("account_bounced");
      }
    }
    return null;
  }

  function loadAutoResumePlan() {
    const raw = readJsonSafe(autoResumeFile, null);
    if (!raw || typeof raw !== "object" || !raw.planId) return null;
    return raw;
  }

  function saveAutoResumePlan(plan) {
    try {
      writeJsonSafe(autoResumeFile, plan);
    } catch {}
    return plan;
  }

  function summarizeAutoResumePlan(plan) {
    if (!plan || typeof plan !== "object") return null;
    const items = Array.isArray(plan.items) ? plan.items : [];
    const sent = items.filter((it) => it && it.status === "sent").length;
    const skipped = items.filter((it) => it && it.status === "skipped").length;
    const failed = items.filter((it) => it && it.status === "failed").length;
    const pending = items.filter((it) => it && (it.status === "pending" || it.status === "claimed")).length;
    return {
      planId: plan.planId,
      at: Date.now(),
      switchAt: Number(plan.switchAt) || 0,
      fromEmail: String(plan.fromEmail || ""),
      toEmail: String(plan.toEmail || ""),
      status: String(plan.status || "completed"),
      total: items.length,
      sent,
      skipped,
      failed,
      pending,
      cascadeIds: items.filter((it) => it && it.status === "sent").map((it) => it.cascadeId)
    };
  }

  function persistAutoResumeSummaryToConfig(plan) {
    try {
      const summary = summarizeAutoResumePlan(plan);
      if (!summary || (summary.total === 0 && summary.status === "completed")) return summary;
      const curCfg = loadAutoSwitchConfig();
      writeJsonSafe(autoSwitchFile, {
        ...curCfg,
        lastAutoResume: summary
      });
      return summary;
    } catch {
      return null;
    }
  }

  function createAutoResumePlan({ fromEmail, toEmail, switchAt = Date.now(), cfg }) {
    if (cfg?.autoResumeStopped === false) return null;
    const scanned = scanConversationsForAutoResume({
      conversationsDir,
      switchAt,
      lookbackMs: AUTO_RESUME_LOOKBACK_MS,
      maxItems: AUTO_RESUME_MAX_ITEMS
    });
    const lastRoute = getLastRouteState();
    const returnRoute = String(lastRoute?.route || "").startsWith("/c/") ? String(lastRoute.route) : "";
    const prompt = normalizeAutoResumePrompt(cfg?.autoResumePrompt, DEFAULT_AUTO_RESUME_PROMPT);
    const items = scanned.stoppedItems.map((it) => ({
      cascadeId: it.cascadeId,
      errorStepIdx: Number(it.errorStepIdx) || 0,
      errorAtMs: Number(it.errorAtMs) || switchAt,
      reason: it.reason || "quota_exhausted",
      excerpt: String(it.excerpt || "").slice(0, 140),
      status: "pending",
      claimedBy: "",
      claimedAt: 0,
      finishedAt: 0,
      resultNote: ""
    }));
    const plan = {
      planId: `ar_${switchAt}_${crypto.randomBytes(3).toString("hex")}`,
      createdAt: switchAt,
      expiresAt: switchAt + AUTO_RESUME_TTL_MS,
      switchAt,
      fromEmail: String(fromEmail || ""),
      toEmail: String(toEmail || ""),
      prompt,
      returnRoute,
      reloadWindow: cfg?.reloadWindow !== false,
      accountAdopted: false,
      postReloadScanned: false,
      status: "waiting_account",
      abortReason: "",
      preSwitchRunning: scanned.runningItems.map((r) => ({
        cascadeId: r.cascadeId,
        lastStepIdx: Number(r.lastStepIdx) || 0
      })),
      items
    };
    return saveAutoResumePlan(plan);
  }

  function markAutoResumeAccountAdopted(emailRaw) {
    const plan = loadAutoResumePlan();
    if (!plan || plan.status === "completed" || plan.status === "aborted" || plan.status === "expired") return null;
    const emLower = String(emailRaw || "").trim().toLowerCase();
    const toLower = String(plan.toEmail || "").trim().toLowerCase();
    if (!emLower || !toLower || emLower !== toLower) return plan;
    if (!plan.accountAdopted) {
      plan.accountAdopted = true;
      plan.adoptedAt = Date.now();
      saveAutoResumePlan(plan);
    }
    return plan;
  }

  function abortAutoResumePlan(reason = "aborted") {
    const plan = loadAutoResumePlan();
    if (!plan || plan.status === "completed" || plan.status === "aborted" || plan.status === "expired") return null;
    plan.status = "aborted";
    plan.abortReason = String(reason || "aborted");
    plan.finishedAt = Date.now();
    saveAutoResumePlan(plan);
    return plan;
  }

  function refreshAutoResumePlanFromDbs(plan, now = Date.now()) {
    if (!plan || !Array.isArray(plan.items)) return plan;
    const preMap = new Map();
    for (const r of Array.isArray(plan.preSwitchRunning) ? plan.preSwitchRunning : []) {
      if (r && r.cascadeId) preMap.set(r.cascadeId, r);
    }
    const rescanned = scanConversationsForAutoResume({
      conversationsDir,
      switchAt: Number(plan.switchAt) || now,
      lookbackMs: AUTO_RESUME_LOOKBACK_MS,
      isPostReload: true,
      preSwitchRunningMap: preMap.size > 0 ? preMap : null,
      maxItems: AUTO_RESUME_MAX_ITEMS
    });

    const existingIds = new Set(plan.items.map((it) => it.cascadeId));
    for (const hit of rescanned.stoppedItems) {
      if (!hit || !hit.cascadeId || existingIds.has(hit.cascadeId)) continue;
      if (plan.items.length >= AUTO_RESUME_MAX_ITEMS) break;
      existingIds.add(hit.cascadeId);
      plan.items.push({
        cascadeId: hit.cascadeId,
        errorStepIdx: Number(hit.errorStepIdx) || 0,
        errorAtMs: Number(hit.errorAtMs) || now,
        reason: hit.reason || "quota_exhausted",
        excerpt: String(hit.excerpt || "").slice(0, 140),
        status: "pending",
        claimedBy: "",
        claimedAt: 0,
        finishedAt: 0,
        resultNote: ""
      });
    }

    // 复核每条待续跑会话的本地 DB：若用户已手动发送消息、任务已在运行或已正常收尾，自动跳过防重复发送
    for (const it of plan.items) {
      if (!it || it.status !== "pending") continue;
      const dbPath = path.join(conversationsDir, `${it.cascadeId}.db`);
      const st = inspectConversationDbState(dbPath);
      if (!st) continue;
      if (st.isRunning) {
        it.status = "skipped";
        it.resultNote = "already_running";
        it.finishedAt = now;
      } else if (st.latestIdx > (Number(it.errorStepIdx) || 0) && !st.stoppedByQuota && !st.isUnclosedTurn) {
        it.status = "skipped";
        it.resultNote = "already_resumed";
        it.finishedAt = now;
      } else if (st.latestType === 14 && st.latestIdx > (Number(it.errorStepIdx) || 0)) {
        it.status = "skipped";
        it.resultNote = "already_resumed";
        it.finishedAt = now;
      }
    }

    // 将用户原本停留的会话排在队列末尾，续跑完毕后自然停留在原对话
    const retMatch = String(plan.returnRoute || "").match(/^\/c\/([0-9a-f-]{36})/i);
    const returnCid = retMatch ? retMatch[1].toLowerCase() : "";
    if (returnCid && plan.items.length > 1) {
      plan.items.sort((a, b) => {
        const aIsRet = String(a?.cascadeId || "").toLowerCase() === returnCid ? 1 : 0;
        const bIsRet = String(b?.cascadeId || "").toLowerCase() === returnCid ? 1 : 0;
        if (aIsRet !== bIsRet) return aIsRet - bIsRet;
        return (Number(b?.errorAtMs) || 0) - (Number(a?.errorAtMs) || 0);
      });
    }

    const hasPending = plan.items.some((it) => it && (it.status === "pending" || it.status === "claimed"));
    const stillWatchingPreRunning =
      !hasPending &&
      preMap.size > 0 &&
      rescanned.runningItems.some((r) => r && preMap.has(r.cascadeId)) &&
      now - (Number(plan.adoptedAt) || Number(plan.switchAt) || now) < 10000;
    if (stillWatchingPreRunning) {
      plan.postReloadScanned = false;
      plan.status = "waiting_settle";
      return saveAutoResumePlan(plan);
    }

    plan.postReloadScanned = true;
    plan.status = hasPending ? "ready" : "completed";
    if (!hasPending) {
      plan.finishedAt = now;
      persistAutoResumeSummaryToConfig(plan);
    }
    return saveAutoResumePlan(plan);
  }

  function getAutoResumeStatus({ liveEmail = "", now = Date.now() } = {}) {
    const plan = loadAutoResumePlan();
    if (!plan) return { ok: true, ready: false, waiting: false, plan: null };
    if (plan.status === "completed" || plan.status === "aborted" || plan.status === "expired") {
      return { ok: true, ready: false, waiting: false, plan: null, lastPlan: summarizeAutoResumePlan(plan) };
    }
    if (now > (Number(plan.expiresAt) || 0)) {
      plan.status = "expired";
      plan.finishedAt = now;
      saveAutoResumePlan(plan);
      return { ok: true, ready: false, waiting: false, reason: "expired", plan: null };
    }
    if (adoptionWaitActive) {
      return { ok: true, ready: false, waiting: true, reason: "adoption_in_progress", plan };
    }
    const toLower = String(plan.toEmail || "").trim().toLowerCase();
    const liveLower = String(liveEmail || cachedQuota?.email || "").trim().toLowerCase();
    const fromLower = String(plan.fromEmail || "").trim().toLowerCase();
    if (switchBounceWarning && String(switchBounceWarning.toEmail || "").toLowerCase() === toLower) {
      abortAutoResumePlan("account_bounced");
      return { ok: true, ready: false, waiting: false, reason: "account_bounced", plan: null };
    }
    if (!plan.accountAdopted) {
      if (liveLower && toLower && liveLower === toLower) {
        plan.accountAdopted = true;
        plan.adoptedAt = now;
        saveAutoResumePlan(plan);
      } else {
        const reason = liveLower && fromLower && liveLower === fromLower ? "still_on_old_account" : "waiting_account_adoption";
        return { ok: true, ready: false, waiting: true, reason, plan };
      }
    }
    if (!plan.postReloadScanned) {
      refreshAutoResumePlanFromDbs(plan, now);
      if (plan.status === "waiting_settle") {
        return { ok: true, ready: false, waiting: true, reason: "waiting_settle", plan };
      }
    }
    // 回收超时未回执的 claimed 项（防止窗口意外关闭导致卡死）
    let reclaimed = false;
    for (const it of Array.isArray(plan.items) ? plan.items : []) {
      if (it && it.status === "claimed" && now - (Number(it.claimedAt) || 0) > AUTO_RESUME_CLAIM_TIMEOUT_MS) {
        it.status = "pending";
        it.claimedBy = "";
        it.claimedAt = 0;
        reclaimed = true;
      }
    }
    if (reclaimed) saveAutoResumePlan(plan);

    const hasPending = (plan.items || []).some((it) => it && it.status === "pending");
    const hasClaimed = (plan.items || []).some((it) => it && it.status === "claimed");
    if (!hasPending && !hasClaimed) {
      plan.status = "completed";
      plan.finishedAt = now;
      saveAutoResumePlan(plan);
      const summary = persistAutoResumeSummaryToConfig(plan);
      return { ok: true, ready: false, waiting: false, plan: null, lastPlan: summary };
    }
    return { ok: true, ready: plan.status === "ready" && hasPending, waiting: false, plan };
  }

  function handleAutoResumeAction(bodyObj, now = Date.now()) {
    const action = String(bodyObj?.action || "").trim().toLowerCase();
    const planId = String(bodyObj?.planId || "").trim();
    const cascadeId = String(bodyObj?.cascadeId || "").trim();
    const windowId = String(bodyObj?.windowId || "host").trim().slice(0, 64);
    const plan = loadAutoResumePlan();
    if (!plan || (planId && plan.planId !== planId)) {
      return { ok: false, error: "auto_resume_plan_not_found" };
    }
    if (action === "abort") {
      abortAutoResumePlan(String(bodyObj?.reason || "user_aborted"));
      return { ok: true, aborted: true };
    }
    if (action === "claim") {
      if (plan.status !== "ready" || now > (Number(plan.expiresAt) || 0)) {
        return { ok: true, claimed: false, reason: "plan_not_ready" };
      }
      const item = (plan.items || []).find((it) => it && it.cascadeId === cascadeId);
      if (!item) return { ok: true, claimed: false, reason: "item_not_found" };
      if (item.status === "claimed" && now - (Number(item.claimedAt) || 0) > AUTO_RESUME_CLAIM_TIMEOUT_MS) {
        item.status = "pending";
        item.claimedBy = "";
        item.claimedAt = 0;
      }
      if (item.status !== "pending") {
        return { ok: true, claimed: false, reason: `item_${item.status}` };
      }
      // 最终发送前二次读取本地 DB，彻底避免重复发送
      const dbPath = path.join(conversationsDir, `${item.cascadeId}.db`);
      const st = inspectConversationDbState(dbPath);
      if (st) {
        if (st.isRunning) {
          item.status = "skipped";
          item.resultNote = "already_running";
          item.finishedAt = now;
          saveAutoResumePlan(plan);
          return { ok: true, claimed: false, reason: "already_running" };
        }
        if (
          (st.latestIdx > (Number(item.errorStepIdx) || 0) && !st.stoppedByQuota && !st.isUnclosedTurn) ||
          (st.latestType === 14 && st.latestIdx > (Number(item.errorStepIdx) || 0))
        ) {
          item.status = "skipped";
          item.resultNote = "already_resumed";
          item.finishedAt = now;
          saveAutoResumePlan(plan);
          return { ok: true, claimed: false, reason: "already_resumed" };
        }
      }
      item.status = "claimed";
      item.claimedBy = windowId;
      item.claimedAt = now;
      saveAutoResumePlan(plan);
      return {
        ok: true,
        claimed: true,
        planId: plan.planId,
        prompt: plan.prompt || DEFAULT_AUTO_RESUME_PROMPT,
        item
      };
    }
    if (action === "complete") {
      const item = (plan.items || []).find((it) => it && it.cascadeId === cascadeId);
      if (!item) return { ok: false, error: "item_not_found" };
      const stVal = ["sent", "skipped", "failed"].includes(String(bodyObj?.status || ""))
        ? String(bodyObj.status)
        : "sent";
      item.status = stVal;
      item.resultNote = String(bodyObj?.resultNote || "").slice(0, 120);
      item.finishedAt = now;
      const allDone = (plan.items || []).every(
        (it) => it && (it.status === "sent" || it.status === "skipped" || it.status === "failed")
      );
      let summary = null;
      if (allDone) {
        plan.status = "completed";
        plan.finishedAt = now;
        saveAutoResumePlan(plan);
        summary = persistAutoResumeSummaryToConfig(plan);
      } else {
        saveAutoResumePlan(plan);
      }
      return { ok: true, allDone, summary, plan };
    }
    return { ok: false, error: "unknown_action" };
  }

  function commitAutoSwitchTarget({
    fromEmail,
    activeEmail,
    activeLower,
    curLower,
    target,
    orderedAccounts,
    cfg,
    weeklyHit,
    fiveHourHit,
    metrics,
    monitored,
    now = Date.now()
  }) {
    // 切换前仅在 Keychain 与 LS 账号一致时保存当前账号凭据，防止错位态覆盖
    if (typeof accountVault.saveCurrentAccount === "function" && (!activeEmail || activeLower === curLower)) {
      try { accountVault.saveCurrentAccount(fromEmail); } catch {}
    }
    const switched = accountVault.switchAccount(target.email);
    const toEmail = switched.email || target.email;
    if (!toEmail || toEmail.toLowerCase() === curLower) {
      return { triggered: false, reason: "all_candidates_below_threshold", monitored, metrics };
    }
    autoSwitchWarning = null;
    failedSwitchCandidates.delete(toEmail.toLowerCase());
    notifyHistoryAccount(toEmail);
    if (typeof recordAccountSwitch === "function") {
      try { recordAccountSwitch(toEmail); } catch {}
    }
    pendingSwitchGuard = {
      fromEmail,
      toEmail,
      at: now,
      expiresAt: now + 90000,
      retries: 0,
      lastRetryAt: now,
      graceUntil: 0
    };
    switchBounceWarning = null;
    scheduleGuardVerifications();
    const reasonParts = [];
    if (weeklyHit && metrics?.weekly) reasonParts.push(`${metrics.weekly.label} 每周剩余 ${metrics.weekly.pct}% ≤ ${cfg.thresholdPct}%`);
    if (fiveHourHit && metrics?.fiveHour) reasonParts.push(`${metrics.fiveHour.label} 5小时剩余 ${metrics.fiveHour.pct}% ≤ ${cfg.fiveHourThresholdPct}%`);
    const reason = reasonParts.join(" 且 ");
    const historyEntry = {
      at: now,
      fromEmail,
      toEmail,
      reason,
      weeklyPct: metrics?.weekly?.pct ?? null,
      fiveHourPct: metrics?.fiveHour?.pct ?? null
    };
    const prevHistory = Array.isArray(cfg.switchHistory) ? cfg.switchHistory : [];
    const rotatedOrder = rotateAccountOrderOnSwitch(orderedAccounts, fromEmail, toEmail);
    writeJsonSafe(autoSwitchFile, {
      ...cfg,
      accountOrder: rotatedOrder,
      lastSwitchAt: now,
      lastSwitchFrom: fromEmail,
      lastSwitchTo: toEmail,
      lastSwitchKind: "auto",
      lastTriggerReason: reason,
      switchHistory: [historyEntry, ...prevHistory].slice(0, 10)
    });
    resetBreachStreak();

    notifySplashAccountSwitch({
      fromEmail,
      toEmail,
      reloadWindow: Boolean(cfg.reloadWindow),
      source: "auto"
    });

    const autoResumePlan = createAutoResumePlan({
      fromEmail,
      toEmail,
      switchAt: now,
      cfg
    });

    if (cfg.reloadWindow && typeof reloadHostWindow === "function") {
      waitForLsAccountAdoptionAndReload(toEmail, fromEmail, { reloadWindow: true }).catch(() => {});
    } else if (
      (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) ||
      typeof triggerHostAuthSync === "function"
    ) {
      triggerLsAuthSync(3500).catch(() => {});
    }

    return {
      triggered: true,
      at: now,
      fromEmail,
      toEmail,
      reason,
      monitored,
      metrics,
      autoResumePlannedCount: autoResumePlan ? autoResumePlan.items.length : 0
    };
  }

  function runAsyncRefreshAndAutoSwitch({
    candidates,
    fromEmail,
    activeEmail,
    activeLower,
    curLower,
    orderedAccounts,
    cfg,
    weeklyHit,
    fiveHourHit,
    metrics,
    monitored
  }) {
    if (autoSwitchRefreshInFlight) return autoSwitchRefreshInFlight;
    autoSwitchRefreshInFlight = (async () => {
      try {
        for (const cand of candidates) {
          if (!cand || !cand.email || cand.email.toLowerCase() === curLower) continue;
          let needsSwitch = true;
          if (typeof accountVault.isAccountTokenExpiring === "function" && accountVault.isAccountTokenExpiring(cand.email)) {
            let ref = null;
            const candKey = cand.email.toLowerCase();
            try {
              const pendingPrewarm = tokenPrewarmPromises.get(candKey);
              ref = pendingPrewarm
                ? await pendingPrewarm
                : await accountVault.refreshAccountBeforeSwitch(cand.email, 5000);
            } catch (err) {
              ref = { refreshed: false, fresh: false, error: err instanceof Error ? err.message : String(err) };
            }
            if (!ref || (!ref.refreshed && !ref.fresh)) {
              failedSwitchCandidates.set(candKey, {
                at: Date.now(),
                reason: ref?.error || (ref?.invalidGrant ? "invalid_grant" : "refresh_failed")
              });
              needsSwitch = false;
            }
          }
          if (!needsSwitch) continue;
          const res = commitAutoSwitchTarget({
            fromEmail,
            activeEmail,
            activeLower,
            curLower,
            target: cand,
            orderedAccounts,
            cfg,
            weeklyHit,
            fiveHourHit,
            metrics,
            monitored,
            now: Date.now()
          });
          lastAutoSwitchResult = res;
          if (res?.triggered) return res;
        }
        autoSwitchWarning = {
          at: Date.now(),
          reason: "all_candidates_auth_invalid",
          message: "备选账号 OAuth 凭据已失效或刷新失败，已阻止自动切号以免触发谷歌重新登录，请先重新登录刷新备选账号凭据"
        };
        const blockedRes = {
          triggered: false,
          reason: "all_candidates_auth_invalid",
          monitored,
          metrics
        };
        lastAutoSwitchResult = blockedRes;
        return blockedRes;
      } finally {
        autoSwitchRefreshInFlight = null;
      }
    })();
    return autoSwitchRefreshInFlight;
  }

  function recordAccountQuotaSnapshot(quotaPayload, now = Date.now()) {
    const curEmail = String(quotaPayload?.email || "").trim();
    if (!curEmail || !Array.isArray(quotaPayload?.groups)) return null;
    const cfg = loadAutoSwitchConfig();
    const snap = { ...(cfg.accountQuotaSnapshots || {}) };
    const prevSnap = findAccountSnapshot(snap, curEmail);
    const prevPools = prevSnap?.pools && typeof prevSnap.pools === "object" ? prevSnap.pools : {};
    const resolvedCurPlan = String(quotaPayload?.planName || prevSnap?.planName || "").trim();
    if (resolvedCurPlan && accountVault && typeof accountVault.syncProfile === "function") {
      try {
        accountVault.syncProfile({
          email: curEmail,
          planName: resolvedCurPlan,
          isPro: !/\bfree\b/i.test(resolvedCurPlan)
        });
      } catch {}
    }
    for (const k of Object.keys(snap)) {
      if (k.toLowerCase() === curEmail.toLowerCase() && k !== curEmail) delete snap[k];
    }
    const emailSnap = {
      updatedAt: now,
      ...(resolvedCurPlan ? { planName: resolvedCurPlan } : {}),
      pools: {}
    };
    for (const g of filterDeprecatedQuotaGroups(quotaPayload.groups)) {
      const k = g.weeklyBucketId || g.key;
      if (!k || isDeprecatedPoolKey(k)) continue;
      const prevP = prevPools[k] && typeof prevPools[k] === "object" ? prevPools[k] : null;
      const isFallback = g.source === "fallback";
      const prevWValid = prevP && typeof prevP.weeklyPct === "number" && Boolean(prevP.weeklyResetTime) && (!Number.isFinite(Date.parse(prevP.weeklyResetTime)) || Date.parse(prevP.weeklyResetTime) > now);
      const rawWPct = typeof g.weeklyPct === "number" ? g.weeklyPct : (typeof g.pct === "number" ? g.pct : null);
      const weeklyPct = (isFallback && prevWValid) ? prevP.weeklyPct : rawWPct;
      const weeklyResetTime = (isFallback && prevWValid) ? prevP.weeklyResetTime : (g.weeklyResetTime || (isFallback ? "" : g.resetTime) || prevP?.weeklyResetTime || "");
      const rawHPct = typeof g.fiveHourPct === "number" ? g.fiveHourPct : (isFallback && typeof g.pct === "number" ? g.pct : null);
      const fiveHourPct = rawHPct !== null ? rawHPct : (weeklyPct === 100 ? 100 : (typeof prevP?.fiveHourPct === "number" ? prevP.fiveHourPct : null));
      const fiveHourResetTime = g.fiveHourResetTime || (isFallback ? (g.resetTime || prevP?.fiveHourResetTime || "") : (prevP?.fiveHourResetTime || ""));
      if (typeof weeklyPct === "number") emailSnap[k] = weeklyPct;
      emailSnap.pools[k] = {
        key: k,
        label: g.label || k,
        weeklyPct,
        weeklyResetTime,
        fiveHourPct,
        fiveHourResetTime
      };
    }
    snap[curEmail] = emailSnap;
    cfg.accountQuotaSnapshots = snap;
    writeJsonSafe(autoSwitchFile, cfg);
    return cfg;
  }

  function evaluateAutoSwitch(quotaPayload, opts = {}) {
    if (quotaSweepState.active) {
      return { triggered: false, reason: "quota_sweep_active" };
    }
    const now = Number(opts?.now) || Date.now();
    if (typeof opts?.agentBusy === "boolean") {
      hostAgentBusyState = { busy: opts.agentBusy, updatedAt: now };
    } else if (typeof quotaPayload?.agentBusy === "boolean") {
      hostAgentBusyState = { busy: quotaPayload.agentBusy, updatedAt: now };
    }

    const cfg = recordAccountQuotaSnapshot(quotaPayload, now) || loadAutoSwitchConfig();
    const curEmail = String(quotaPayload?.email || "").trim();

    // 闸门 1：总开关 & 至少启用一条规则 & switchAccount 可用
    const checkWeekly = cfg.weeklyEnabled !== false;
    const checkFiveHour = cfg.fiveHourEnabled !== false;
    if (!cfg.enabled || (!checkWeekly && !checkFiveHour) || !accountVault || typeof accountVault.switchAccount !== "function") {
      resetBreachStreak();
      return { triggered: false };
    }

    // 闸门 2：账号一致性核验（仅当未在金库内的新过渡态才拦截，已入库账号直接参与监控）
    const vault = getVaultSnapshot();
    const activeEmail = vault.currentEmail || "";
    const curLower = curEmail.toLowerCase();
    const curInVault = vault.accounts.some((a) => a && a.email && a.email.toLowerCase() === curLower);
    if (!curEmail || (activeEmail && curLower !== activeEmail.toLowerCase() && !curInVault)) {
      resetBreachStreak();
      return { triggered: false, reason: "account_mismatch" };
    }

    // 闸门 3：结合 resetTime 过期自动恢复判定 + 精确 0~95 阈值比较
    const metrics = extractMonitoredPoolMetrics(quotaPayload, cfg.poolKey, now);
    const weeklyHit = Boolean(checkWeekly && metrics.weekly && !metrics.weekly.weeklyRecovered && metrics.weekly.pct <= cfg.thresholdPct);
    const fiveHourHit = Boolean(checkFiveHour && metrics.fiveHour && !metrics.fiveHour.fiveHourRecovered && metrics.fiveHour.pct <= cfg.fiveHourThresholdPct);
    const monitored = weeklyHit ? metrics.weekly : fiveHourHit ? metrics.fiveHour : (metrics.weekly || metrics.fiveHour);

    if (!weeklyHit && !fiveHourHit) {
      resetBreachStreak();
      return { triggered: false, monitored, metrics };
    }

    // 闸门 4：连续 2 次独立实测确认（防单次接口毛刺或瞬间抖动误切）
    const emailLower = curLower;
    const ruleKey = [
      weeklyHit ? `w:${metrics.weekly.bucketId}` : "",
      fiveHourHit ? `h:${metrics.fiveHour.bucketId}` : ""
    ].filter(Boolean).join("+");

    const sameStreak =
      breachStreak.email === emailLower &&
      breachStreak.ruleKey === ruleKey &&
      now - breachStreak.lastAt <= 180000;

    if (!sameStreak) {
      breachStreak = { email: emailLower, ruleKey, count: 1, firstAt: now, lastAt: now };
      prewarmNextCandidateToken(vault, curEmail, monitored?.bucketId || cfg.poolKey, cfg, now);
      scheduleConfirmRecheck();
      return { triggered: false, reason: "confirming_1_of_2", pendingConfirm: true, monitored, metrics };
    }
    if (now - breachStreak.firstAt < 1500) {
      breachStreak.lastAt = now;
      prewarmNextCandidateToken(vault, curEmail, monitored?.bucketId || cfg.poolKey, cfg, now);
      scheduleConfirmRecheck();
      return { triggered: false, reason: "confirming_1_of_2", pendingConfirm: true, monitored, metrics };
    }
    breachStreak.count = Math.max(2, breachStreak.count + 1);
    breachStreak.lastAt = now;

    // 闸门 5：智能体空闲保护（回复/代码修改期间延后切号，绝不中途打断；保持计数不过期并挂起 2.8s 探测兜底以便空闲瞬间立即切换）
    const isAgentBusy = hostAgentBusyState.busy && now - hostAgentBusyState.updatedAt < 45000;
    if (isAgentBusy) {
      prewarmNextCandidateToken(vault, curEmail, monitored?.bucketId || cfg.poolKey, cfg, now);
      scheduleDeferredBusyRecheck();
      return { triggered: false, reason: "deferred_agent_busy", deferred: true, monitored, metrics };
    }
    if (deferredBusyTimer) {
      clearTimeout(deferredBusyTimer);
      deferredBusyTimer = null;
    }

    // 闸门 6：切号冷却保护（15s 窗口稳定期后，弹回旧号与连续多跳换号均豁免 10 分钟长冷却，避免新号耗尽被卡死）
    const cooldownMs = cfg.cooldownMinutes * 60 * 1000;
    const sinceLastSwitch = cfg.lastSwitchAt ? now - cfg.lastSwitchAt : Infinity;
    const inStabilizeWindow = Boolean(cfg.lastSwitchAt && sinceLastSwitch >= 0 && sinceLastSwitch < 15000);
    const bouncedBackToOld = Boolean(
      cfg.lastSwitchFrom &&
      cfg.lastSwitchTo &&
      curLower === cfg.lastSwitchFrom.toLowerCase() &&
      sinceLastSwitch >= 15000
    );
    const switchedToNewAndExhausted = Boolean(
      cfg.lastSwitchFrom &&
      curLower !== cfg.lastSwitchFrom.toLowerCase() &&
      sinceLastSwitch >= 15000
    );
    if (inStabilizeWindow || (!bouncedBackToOld && !switchedToNewAndExhausted && cfg.lastSwitchAt && sinceLastSwitch < cooldownMs)) {
      return { triggered: false, reason: "cooldown", monitored, metrics };
    }

    // 闸门 7：严格顺位候选校验（必须存在不同账号、凭据健康且未双限额同时不足）
    const fromEmail = curEmail;
    const activeLower = activeEmail ? activeEmail.toLowerCase() : "";
    const isDesynced = Boolean(activeEmail && activeLower !== curLower);
    const monitoredBucket = monitored?.bucketId || cfg.poolKey;
    const orderedAccounts = buildOrderedAccounts(
      vault.accounts,
      cfg.accountOrder,
      makeOrderOpts(fromEmail, cfg, monitoredBucket, now)
    );
    if (orderedAccounts.length < 2) {
      return { triggered: false, reason: "no_candidate_accounts", monitored, metrics };
    }

    const candidates = [];
    if (isDesynced) {
      const activeAcc = orderedAccounts.find((a) => a && a.email && a.email.toLowerCase() === activeLower);
      if (activeAcc && !isCandidateAuthBlocked(activeAcc, now)) {
        const activeSnap = findAccountSnapshot(cfg.accountQuotaSnapshots || {}, activeAcc.email);
        if (!isSnapshotBelowThreshold(activeSnap, monitoredBucket, cfg, now)) {
          candidates.push(activeAcc);
        }
      }
    }
    const ranked = pickNextCandidates(
      orderedAccounts,
      fromEmail,
      monitoredBucket,
      cfg,
      cfg.accountQuotaSnapshots || {},
      now
    );
    for (const c of ranked) {
      if (!c || !c.email) continue;
      if (c.email.toLowerCase() === activeLower && isDesynced) {
        const activeSnap = findAccountSnapshot(cfg.accountQuotaSnapshots || {}, c.email);
        if (isSnapshotBelowThreshold(activeSnap, monitoredBucket, cfg, now)) continue;
      }
      if (!candidates.some((x) => x.email.toLowerCase() === c.email.toLowerCase())) {
        candidates.push(c);
      }
    }

    const filteredCandidates = candidates.filter((c) => {
      if (!c || !c.email || c.email.toLowerCase() === curLower) return false;
      if (
        switchedToNewAndExhausted &&
        !bouncedBackToOld &&
        cfg.lastSwitchAt &&
        sinceLastSwitch < cooldownMs &&
        cfg.lastSwitchFrom &&
        c.email.toLowerCase() === cfg.lastSwitchFrom.toLowerCase()
      ) {
        return false;
      }
      return true;
    });

    const target = filteredCandidates[0] || null;
    if (!target) {
      if (candidates.length > 0) {
        return { triggered: false, reason: "cooldown", monitored, metrics };
      }
      return { triggered: false, reason: "all_candidates_below_threshold", monitored, metrics };
    }

    try {
      // 目标账号缓存 Token 已过期或即将过期时，必须先完成异步 OAuth 刷新并校验有效后再写入 Keychain，严禁写入过期 Token 触发客户端谷歌登录！
      if (
        typeof accountVault.isAccountTokenExpiring === "function" &&
        typeof accountVault.refreshAccountBeforeSwitch === "function" &&
        accountVault.isAccountTokenExpiring(target.email)
      ) {
        if (autoSwitchRefreshInFlight) {
          return { triggered: false, reason: "refreshing_candidate_token", pendingRefresh: true, targetEmail: target.email, monitored, metrics };
        }
        runAsyncRefreshAndAutoSwitch({
          candidates: filteredCandidates,
          fromEmail,
          activeEmail,
          activeLower,
          curLower,
          orderedAccounts,
          cfg,
          weeklyHit,
          fiveHourHit,
          metrics,
          monitored
        });
        return { triggered: false, reason: "refreshing_candidate_token", pendingRefresh: true, targetEmail: target.email, monitored, metrics };
      }

      return commitAutoSwitchTarget({
        fromEmail,
        activeEmail,
        activeLower,
        curLower,
        target,
        orderedAccounts,
        cfg,
        weeklyHit,
        fiveHourHit,
        metrics,
        monitored,
        now
      });
    } catch (err) {
      return { triggered: false, error: err instanceof Error ? err.message : String(err), monitored, metrics };
    }
  }

  function mergeReleaseHistory(...sources) {
    const byVer = new Map();
    const ingestItem = (raw) => {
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
      const nextHl = hl.length > prev.highlights.length ? hl : prev.highlights;
      const nextTitle = prev.title || title;
      const nextPub = prev.publishedAt || publishedAt;
      byVer.set(ver, { version: ver, publishedAt: nextPub, title: nextTitle, highlights: nextHl });
    };
    for (const src of sources) {
      if (!src || typeof src !== "object") continue;
      if (Array.isArray(src.releases)) {
        for (const item of src.releases) ingestItem(item);
      }
      if (src.version && Array.isArray(src.highlights) && src.highlights.length > 0) {
        ingestItem(src);
      }
    }
    return Array.from(byVer.values()).sort((a, b) => compareSemver(b.version, a.version));
  }

  let lastUpdateCompletedAt = 0;

  function readMinSyncedPluginVersion() {
    const pluginsParent = path.dirname(pluginRoot);
    const candidates = [
      path.join(pluginRoot, "plugin.json"),
      path.join(pluginsParent, "gravity-explorer", "plugin.json"),
      path.join(pluginsParent, "gravity-vault", "plugin.json")
    ];
    let minVer = "";
    for (const pj of candidates) {
      const data = readJsonSafe(pj, null);
      const v = data?.version ? String(data.version).trim() : "";
      if (!v) continue;
      if (!minVer || compareSemver(v, minVer) < 0) minVer = v;
    }
    return minVer;
  }

  function getLocalVersionInfo() {
    const fallback = { version: "2.2.52", publishedAt: "", repoUrl: REPO_URL, branch: DEFAULT_UPDATE_BRANCH, highlights: [], releases: [] };
    const fromData = readJsonSafe(versionFile, null);
    const fromSeed = readJsonSafe(path.join(pluginRoot, "sidecars", "dashboard", "user", "suite-version.json"), null);
    const syncStatus = readJsonSafe(syncStatusFile, null);
    const syncedPluginVersion = readMinSyncedPluginVersion();
    const base = fromData && fromData.version
      ? { ...fallback, ...fromData }
      : (fromSeed && fromSeed.version ? { ...fallback, ...fromSeed } : fallback);
    const syncNow = Date.now();
    const syncUpdatedAt = Number(syncStatus?.updatedAt || syncStatus?.startedAt || 0);
    const syncStartedAt = Number(syncStatus?.startedAt || 0);
    const syncInGrace =
      (syncStatus?.state === "syncing" && syncNow - syncUpdatedAt < 35000 && syncNow - syncStartedAt < 180000) ||
      (lastUpdateCompletedAt > 0 && syncNow - lastUpdateCompletedAt < 35000);
    if (
      fromData?.version &&
      syncedPluginVersion &&
      compareSemver(syncedPluginVersion, fromData.version) < 0 &&
      !syncInGrace &&
      (!process.env.NODE_TEST_CONTEXT || fromSeed?.version === syncedPluginVersion || syncStatus?.state === "error" || !fromSeed?.version)
    ) {
      base.version = syncedPluginVersion;
      base.pluginOutOfSync = true;
    }
    base.syncedPluginVersion = syncedPluginVersion || base.version;
    base.syncStatus = syncStatus || null;
    base.releases = mergeReleaseHistory(fromData, fromSeed);
    return base;
  }

  async function checkSuiteUpdate({ force = false } = {}) {
    const local = getLocalVersionInfo();
    const branch = String(local.branch || DEFAULT_UPDATE_BRANCH).trim() || DEFAULT_UPDATE_BRANCH;
    const state = readJsonSafe(updateStateFile, { dismissedVersion: "", lastCheckedAt: 0, lastRemote: null });
    const now = Date.now();

    if (!force && cachedRemote && now - lastRemoteCheckAt < UPDATE_CACHE_TTL_MS) {
      // memory cache hit
    } else if (!force && state.lastRemote && now - (state.lastCheckedAt || 0) < UPDATE_CACHE_TTL_MS) {
      cachedRemote = state.lastRemote;
      lastRemoteCheckAt = state.lastCheckedAt;
    } else {
      const fetched = await fetchRemoteVersionJson(branch);
      if (fetched) {
        cachedRemote = fetched;
        lastRemoteCheckAt = now;
        writeJsonSafe(updateStateFile, {
          ...state,
          lastCheckedAt: now,
          lastRemote: fetched
        });
      }
    }

    const remote = cachedRemote || state.lastRemote || null;
    const latestVersion = remote?.version || local.version;
    const hasUpdate = Boolean(local.pluginOutOfSync || (remote && compareSemver(latestVersion, local.version) > 0));
    const dismissedVersion = state.dismissedVersion || "";

    return {
      ok: true,
      currentVersion: local.version,
      latestVersion,
      branch,
      hasUpdate,
      pluginOutOfSync: Boolean(local.pluginOutOfSync),
      syncedPluginVersion: local.syncedPluginVersion || local.version,
      syncStatus: local.syncStatus || null,
      shouldNotify: hasUpdate && dismissedVersion !== latestVersion,
      dismissedVersion,
      highlights: Array.isArray(remote?.highlights) ? remote.highlights : local.highlights || [],
      releases: mergeReleaseHistory(remote, local),
      publishedAt: remote?.publishedAt || local.publishedAt || "",
      repoUrl: remote?.repoUrl || local.repoUrl || REPO_URL,
      lastCheckedAt: lastRemoteCheckAt || state.lastCheckedAt || 0,
      updating: isUpdateCurrentlyRunning(),
      updateProgress: getUpdateProgressSnapshot()
    };
  }

  async function runOneClickUpdate() {
    if (updateInProgress) {
      return { ok: false, error: "正在同步更新中，请稍候..." };
    }
    updateInProgress = true;
    const startedAt = Date.now();
    const safeCwd = getSafeExecCwd();
    ensureValidProcessCwd();
    const local = getLocalVersionInfo();
    const branch = String(local.branch || DEFAULT_UPDATE_BRANCH).trim() || DEFAULT_UPDATE_BRANCH;
    const stateSnap = readJsonSafe(updateStateFile, {});
    const estimatedTotalBytes = Number(
      cachedRemote?.archiveSizeBytes ||
      stateSnap?.lastRemote?.archiveSizeBytes ||
      local?.archiveSizeBytes ||
      376644742
    );
    const targetHintVer = String(cachedRemote?.version || stateSnap?.lastRemote?.version || local?.version || "");
    const stamp = `${startedAt}-${process.pid}`;
    const tmpDir = path.join(os.tmpdir(), `ag-ui-sync-${stamp}`);
    const archivePath = path.join(os.tmpdir(), `ag-ui-sync-${stamp}.${process.platform === "win32" ? "zip" : "tar.gz"}`);
    const workerPath = path.join(os.tmpdir(), `ag-ui-sync-worker-${stamp}.cjs`);
    const jobPath = path.join(os.tmpdir(), `ag-ui-sync-job-${stamp}.json`);
    const isElectronExec = Boolean(
      process.versions?.electron ||
      /\.app\/Contents\/|Antigravity(?:\s+Helper)?(?:\.exe)?$|Electron(?:\.exe)?$/i.test(process.execPath || "")
    );
    const childEnv = buildProxyChildEnv(isElectronExec ? {} : { GRAVITY_NODE_BIN: process.execPath });
    delete childEnv.ELECTRON_RUN_AS_NODE;
    if (isElectronExec) delete childEnv.GRAVITY_NODE_BIN;

    patchUpdateProgress({
      active: true,
      stage: "connecting",
      method: "",
      percent: 2,
      indeterminate: true,
      downloadedBytes: 0,
      totalBytes: estimatedTotalBytes,
      isEstimated: true,
      speedBps: 0,
      etaSeconds: null,
      copiedFiles: 0,
      totalFiles: 0,
      currentPlugin: "",
      phaseLabel: "正在连接 GitHub...",
      detail: targetHintVer ? `目标 v${targetHintVer}` : "",
      targetVersion: targetHintVer,
      startedAt,
      finishedAt: 0,
      error: "",
      result: null
    });

    const execAsync = (bin, args, opts) =>
      new Promise((resolve, reject) => {
        execFile(bin, args, opts, (err, stdout, stderr) => {
          if (err) reject(new Error(String(stderr || stdout || err.message).slice(-600)));
          else resolve(stdout || "");
        });
      });

    const gitPhaseLabels = {
      counting: "正在统计仓库对象...",
      compressing: "正在准备传输压缩包...",
      receiving: "正在从 GitHub 下载更新...",
      resolving: "正在校验仓库增量...",
      checkout: "正在检出更新文件..."
    };

    try {
      let fetchMethod = "git";
      try {
        const gitEnv = { ...childEnv, GIT_TERMINAL_PROMPT: "0" };
        await new Promise((resolve, reject) => {
          let settled = false;
          let lastOutput = "";
          let stderrLineBuf = "";
          let maxPct = 3;
          const finish = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(stallTimer);
            clearTimeout(hardTimer);
            if (err) reject(err);
            else resolve();
          };
          const ch = spawn("git", ["clone", "--progress", "--depth", "1", "--branch", branch, REPO_GIT_URL, tmpDir], { cwd: safeCwd, env: gitEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
          let stallTimer = setTimeout(() => {
            try { ch.kill(); } catch {}
            finish(new Error("git clone 无响应超过 90 秒"));
          }, 90000);
          const hardTimer = setTimeout(() => {
            try { ch.kill(); } catch {}
            finish(new Error("git clone 超过 900 秒总上限"));
          }, 900000);
          stallTimer.unref?.();
          hardTimer.unref?.();
          const resetStall = () => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(() => {
              try { ch.kill(); } catch {}
              finish(new Error("git clone 无响应超过 90 秒"));
            }, 90000);
            stallTimer.unref?.();
          };
          ch.stdout?.on("data", (chunk) => {
            resetStall();
            lastOutput = (lastOutput + chunk.toString("utf8")).slice(-1200);
          });
          ch.stderr?.on("data", (chunk) => {
            resetStall();
            const txt = chunk.toString("utf8");
            lastOutput = (lastOutput + txt).slice(-1200);
            stderrLineBuf += txt;
            const parts = stderrLineBuf.split(/[\r\n]+/);
            stderrLineBuf = parts.pop() || "";
            for (const line of parts) {
              const parsed = parseGitCloneProgressLine(line);
              if (!parsed) continue;
              maxPct = Math.max(maxPct, parsed.overallPct);
              const stage = parsed.phase === "checkout" ? "extracting" : "downloading";
              patchUpdateProgress({
                stage,
                method: "git",
                percent: maxPct,
                indeterminate: false,
                downloadedBytes: parsed.receivedBytes > 0 ? parsed.receivedBytes : updateProgress.downloadedBytes,
                totalBytes: estimatedTotalBytes,
                isEstimated: true,
                speedBps: parsed.speedBps > 0 ? parsed.speedBps : updateProgress.speedBps,
                etaSeconds:
                  parsed.phase === "receiving" && parsed.speedBps > 0 && estimatedTotalBytes > (parsed.receivedBytes || updateProgress.downloadedBytes)
                    ? Math.ceil((estimatedTotalBytes - (parsed.receivedBytes || updateProgress.downloadedBytes)) / parsed.speedBps)
                    : null,
                phaseLabel: gitPhaseLabels[parsed.phase] || "正在从 GitHub 下载更新...",
                detail: parsed.phase === "checkout" && parsed.total > 0
                  ? `${parsed.current} / ${parsed.total} 文件`
                  : (parsed.phasePct > 0 ? `${parsed.phasePct}%` : "")
              });
            }
          });
          ch.on("error", (err) => finish(err));
          ch.on("close", (code) => {
            if (code === 0) finish(null);
            else finish(new Error((lastOutput || `git clone exited with code ${code}`).slice(-600)));
          });
        });
      } catch (gitErr) {
        fetchMethod = "tarball";
        appendHubBootLog(`update git clone fallback (${gitErr instanceof Error ? gitErr.message : String(gitErr)})`);
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
        fs.mkdirSync(tmpDir, { recursive: true });
        patchUpdateProgress({
          stage: "connecting",
          method: "curl",
          percent: 5,
          indeterminate: true,
          downloadedBytes: 0,
          totalBytes: estimatedTotalBytes,
          isEstimated: true,
          speedBps: 0,
          etaSeconds: null,
          phaseLabel: "正在切换归档高速通道...",
          detail: ""
        });
        const encBranch = encodeURIComponent(branch);
        const archiveUrls = process.platform === "win32"
          ? [
              `https://codeload.github.com/Altair-Codes/antigravity-ui-suggestion/zip/refs/heads/${encBranch}`,
              `https://github.com/Altair-Codes/antigravity-ui-suggestion/archive/refs/heads/${encBranch}.zip`
            ]
          : [
              `https://codeload.github.com/Altair-Codes/antigravity-ui-suggestion/tar.gz/refs/heads/${encBranch}`,
              `https://github.com/Altair-Codes/antigravity-ui-suggestion/archive/refs/heads/${encBranch}.tar.gz`
            ];
        let downloaded = false;
        let lastDlErr = null;
        for (const url of archiveUrls) {
          try {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            const curlBin = process.platform === "win32" ? "curl.exe" : "curl";
            const curlArgs = process.platform === "win32"
              ? ["-fsSL", "--ssl-no-revoke", "--connect-timeout", "20", "--speed-limit", "10240", "--speed-time", "45", "--max-time", "900", "-o", archivePath, url]
              : ["-fsSL", "--connect-timeout", "20", "--speed-limit", "10240", "--speed-time", "45", "--max-time", "900", "-o", archivePath, url];
            await new Promise((resolve, reject) => {
              let settled = false;
              let stderrTail = "";
              let lastSize = 0;
              let lastGrowthAt = Date.now();
              const samples = [];
              const finish = (err) => {
                if (settled) return;
                settled = true;
                clearInterval(pollTimer);
                clearTimeout(hardTimer);
                if (err) reject(err);
                else resolve();
              };
              const ch = spawn(curlBin, curlArgs, { cwd: safeCwd, env: childEnv, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
              ch.stderr?.on("data", (d) => {
                stderrTail = (stderrTail + d.toString("utf8")).slice(-600);
              });
              const pollTimer = setInterval(() => {
                let sz = 0;
                try {
                  if (fs.existsSync(archivePath)) sz = fs.statSync(archivePath).size;
                } catch {}
                const now = Date.now();
                if (sz > lastSize) {
                  lastSize = sz;
                  lastGrowthAt = now;
                } else if (now - lastGrowthAt > 65000) {
                  try { ch.kill(); } catch {}
                  finish(new Error("curl 下载停滞超过 65 秒（文件未继续增长）"));
                  return;
                }
                samples.push({ t: now, bytes: sz });
                while (samples.length > 2 && now - samples[0].t > 3000) samples.shift();
                const first = samples[0];
                const dt = (now - first.t) / 1000;
                const speedBps = dt >= 0.25 && sz >= first.bytes ? Math.round((sz - first.bytes) / dt) : 0;
                const prog = computeArchiveDownloadProgress({
                  downloadedBytes: sz,
                  contentLengthBytes: 0,
                  estimatedTotalBytes,
                  speedBps,
                  basePct: 6,
                  spanPct: 72
                });
                patchUpdateProgress({
                  stage: "downloading",
                  method: "curl",
                  ...prog,
                  phaseLabel: "正在下载更新归档...",
                  detail: ""
                });
              }, 300);
              const hardTimer = setTimeout(() => {
                try { ch.kill(); } catch {}
                finish(new Error("curl 下载超过 910 秒总上限"));
              }, 910000);
              pollTimer.unref?.();
              hardTimer.unref?.();
              ch.on("error", (err) => finish(err));
              ch.on("close", (code) => {
                if (code === 0) finish(null);
                else finish(new Error((stderrTail || `curl exited with code ${code}`).slice(-600)));
              });
            });
            if (!fs.existsSync(archivePath) || fs.statSync(archivePath).size < 1024) {
              throw new Error("下载到的更新归档为空或不完整");
            }
            downloaded = true;
            break;
          } catch (cErr) {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            lastDlErr = cErr;
          }
          try {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            const ac = typeof AbortController === "function" ? new AbortController() : null;
            let stallTimer = null;
            let hardTimer = null;
            const armStall = () => {
              if (!ac) return;
              if (stallTimer) clearTimeout(stallTimer);
              stallTimer = setTimeout(() => {
                try { ac.abort(new Error("下载流停滞超过 45 秒")); } catch {}
              }, 45000);
              stallTimer.unref?.();
            };
            if (ac) {
              armStall();
              hardTimer = setTimeout(() => {
                try { ac.abort(new Error("下载流超过 900 秒总上限")); } catch {}
              }, 900000);
              hardTimer.unref?.();
            }
            try {
              const resp = await fetch(url, { redirect: "follow", signal: ac ? ac.signal : undefined });
              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
              if (!resp.body || typeof resp.body.getReader !== "function") {
                throw new Error("当前运行时不支持流式下载响应");
              }
              const contentLengthBytes = Number(resp.headers?.get("content-length")) || 0;
              const reader = resp.body.getReader();
              const outStream = fs.createWriteStream(archivePath);
              let streamErr = null;
              outStream.on("error", (err) => { streamErr = err; });
              let downloadedBytes = 0;
              let lastReportAt = 0;
              const samples = [];
              try {
                while (true) {
                  armStall();
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (streamErr) throw streamErr;
                  if (value && value.byteLength > 0) {
                    const bufChunk = Buffer.from(value);
                    if (!outStream.write(bufChunk)) {
                      await new Promise((resWrite, rejWrite) => {
                        const onDrain = () => { cleanup(); resWrite(); };
                        const onErr = (e) => { cleanup(); rejWrite(e); };
                        const cleanup = () => {
                          outStream.removeListener("drain", onDrain);
                          outStream.removeListener("error", onErr);
                        };
                        outStream.once("drain", onDrain);
                        outStream.once("error", onErr);
                      });
                    }
                    downloadedBytes += bufChunk.length;
                    const now = Date.now();
                    samples.push({ t: now, bytes: downloadedBytes });
                    while (samples.length > 2 && now - samples[0].t > 3000) samples.shift();
                    if (now - lastReportAt >= 250) {
                      lastReportAt = now;
                      const first = samples[0];
                      const dt = (now - first.t) / 1000;
                      const speedBps = dt >= 0.25 && downloadedBytes >= first.bytes ? Math.round((downloadedBytes - first.bytes) / dt) : 0;
                      const prog = computeArchiveDownloadProgress({
                        downloadedBytes,
                        contentLengthBytes,
                        estimatedTotalBytes,
                        speedBps,
                        basePct: 6,
                        spanPct: 72
                      });
                      patchUpdateProgress({
                        stage: "downloading",
                        method: "node-fetch",
                        ...prog,
                        phaseLabel: "正在流式下载更新归档...",
                        detail: ""
                      });
                    }
                  }
                }
                await new Promise((resEnd, rejEnd) => {
                  outStream.end((err) => (err ? rejEnd(err) : resEnd()));
                });
                if (streamErr) throw streamErr;
              } catch (rwErr) {
                try { outStream.destroy(); } catch {}
                try { reader.cancel?.(); } catch {}
                throw rwErr;
              }
              if (downloadedBytes < 1024) throw new Error(`archive too small (${downloadedBytes}B)`);
              fetchMethod = "node-fetch";
              downloaded = true;
              break;
            } finally {
              if (stallTimer) clearTimeout(stallTimer);
              if (hardTimer) clearTimeout(hardTimer);
            }
          } catch (fErr) {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            lastDlErr = fErr;
          }
        }
        if (!downloaded) {
          throw new Error(`下载更新归档失败：${lastDlErr instanceof Error ? lastDlErr.message : String(lastDlErr)}`);
        }

        patchUpdateProgress({
          stage: "extracting",
          percent: 80,
          indeterminate: true,
          speedBps: 0,
          etaSeconds: null,
          phaseLabel: "正在解压更新归档...",
          detail: ""
        });
        if (process.platform === "win32") {
          try {
            await execAsync("tar.exe", ["-xf", archivePath, "--strip-components=1", "-C", tmpDir], {
              cwd: safeCwd,
              env: childEnv,
              timeout: 180000,
              windowsHide: true
            });
          } catch {
            const escPs = (v) => String(v || "").replace(/'/g, "''");
            await execAsync(
              "powershell.exe",
              [
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                `Expand-Archive -LiteralPath '${escPs(archivePath)}' -DestinationPath '${escPs(tmpDir)}' -Force; $sub = Get-ChildItem -LiteralPath '${escPs(tmpDir)}' -Directory | Select-Object -First 1; if ($sub) { Get-ChildItem -LiteralPath $sub.FullName -Force | Move-Item -Destination '${escPs(tmpDir)}' -Force; Remove-Item -LiteralPath $sub.FullName -Force }`
              ],
              { cwd: safeCwd, env: childEnv, timeout: 240000, windowsHide: true }
            );
          }
        } else {
          await execAsync("tar", ["-xzf", archivePath, "--strip-components=1", "-C", tmpDir], {
            cwd: safeCwd,
            env: childEnv,
            timeout: 180000,
            windowsHide: true
          });
        }
        patchUpdateProgress({
          stage: "extracting",
          percent: 86,
          indeterminate: false,
          phaseLabel: "正在校验更新包完整性...",
          detail: ""
        });
      }

      const newVer = readJsonSafe(path.join(tmpDir, "version.json"), null);
      const srcCustomJs = path.join(tmpDir, "plugin_data", "gravity-hub", "custom.js");
      if (!newVer || !newVer.version || !fs.existsSync(srcCustomJs)) {
        throw new Error("拉取到的更新包不完整（缺少 version.json 或 custom.js），请稍后重试");
      }

      patchUpdateProgress({
        stage: "staging",
        percent: 87,
        indeterminate: false,
        speedBps: 0,
        etaSeconds: null,
        targetVersion: newVer.version,
        phaseLabel: "正在热注入样式与脚本...",
        detail: `v${newVer.version}`
      });

      // 第一阶段：仅热写样式/脚本/词典并触发宿主实时热注入；suite-version.json 留待 Worker 校验 3 扩展完整落盘后再提交，杜绝「假已最新」
      const normData = path.resolve(dataDir);
      const normTmp = path.resolve(os.tmpdir());
      const isTmpTest = Boolean(process.env.NODE_TEST_CONTEXT || normData.startsWith(normTmp));
      const hotTargetDirs = isTmpTest
        ? [dataDir]
        : [
            ...new Set([
              dataDir,
              path.join(appDataDir, "plugin_data", "gravity-hub"),
              path.join(appDataDir, "sidecar_data", "gravity-hub", "dashboard")
            ])
          ];
      for (const dstDir of hotTargetDirs) {
        try {
          fs.mkdirSync(dstDir, { recursive: true });
          for (const fname of ["custom.css", "custom.js"]) {
            const sf = path.join(tmpDir, "plugin_data", "gravity-hub", fname);
            if (fs.existsSync(sf)) fs.copyFileSync(sf, path.join(dstDir, fname));
          }
          const cfgSrc = path.join(tmpDir, "plugin_data", "gravity-hub", "config.json");
          const cfgDst = path.join(dstDir, "config.json");
          if (fs.existsSync(cfgSrc) && !fs.existsSync(cfgDst)) {
            fs.copyFileSync(cfgSrc, cfgDst);
          }
          const lrPath = path.join(dstDir, "suite-last-route.json");
          if (fs.existsSync(lrPath)) {
            const lrRaw = readJsonSafe(lrPath, null);
            if (lrRaw && typeof lrRaw === "object" && lrRaw.enabled !== false) {
              writeJsonSafe(lrPath, {
                enabled: false,
                route: typeof lrRaw.route === "string" ? lrRaw.route : "",
                title: typeof lrRaw.title === "string" ? lrRaw.title : "",
                savedAt: Number(lrRaw.savedAt) || 0
              });
            }
          }
        } catch {}
      }

      const syncInitNow = Date.now();
      writeJsonSafe(syncStatusFile, {
        state: "syncing",
        stage: "syncing",
        percent: 90,
        copiedFiles: 0,
        totalFiles: 0,
        currentPlugin: "",
        targetVersion: newVer.version,
        startedAt: syncInitNow,
        updatedAt: syncInitNow
      });
      lastUpdateCompletedAt = syncInitNow;
      const st = readJsonSafe(updateStateFile, {});
      writeJsonSafe(updateStateFile, { ...st, lastRemote: newVer, lastCheckedAt: syncInitNow, dismissedVersion: "" });
      cachedRemote = newVer;
      lastRemoteCheckAt = syncInitNow;

      if (typeof reloadAll === "function") {
        try { await reloadAll(); } catch {}
      }

      // 第二阶段：拉起脱离父进程的纯 Node.js 原子同步 Worker，按 explorer → vault → hub 顺序落盘并回读校验，零 PowerShell/python3/git 依赖
      // 兜底脚本保留参数标记："-UpdateOnly" / "--update-only"
      const pluginsDst = path.dirname(pluginRoot);
      const job = {
        tmpDir,
        archivePath,
        workerPath,
        pluginsDst,
        homeDir: os.homedir(),
        appDataDir,
        hotTargetDirs,
        versionFile,
        syncStatusFile,
        bootLogFile,
        targetVersion: newVer.version,
        newVer,
        delayMs: 450,
        allowScriptFallback: true
      };
      fs.writeFileSync(workerPath, buildDetachedSyncWorkerSource(), "utf8");
      writeJsonSafe(jobPath, job);
      const workerEnv = { ...childEnv, ELECTRON_RUN_AS_NODE: "1" };
      const bg = spawn(process.execPath, [workerPath, jobPath], {
        cwd: safeCwd,
        env: workerEnv,
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      bg.unref();
      const detachedLaunched = true;

      const stage1Res = {
        ok: true,
        updatedTo: newVer.version,
        syncing: true,
        needsRestart: true,
        via: fetchMethod,
        log: "样式已热生效，后台正在原子同步并校验 3 个扩展落盘"
      };
      patchUpdateProgress({
        active: true,
        stage: "syncing",
        percent: 90,
        indeterminate: false,
        copiedFiles: 0,
        totalFiles: 0,
        currentPlugin: "",
        targetVersion: newVer.version,
        phaseLabel: "正在原子同步并校验 3 个扩展...",
        detail: `v${newVer.version}`,
        result: stage1Res
      });

      appendHubBootLog(`update stage1 ok via=${fetchMethod} version=${newVer.version} detached=${detachedLaunched}`);
      setTimeout(() => { updateInProgress = false; }, 2500).unref?.();
      return stage1Res;
    } catch (err) {
      updateInProgress = false;
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      try { fs.rmSync(archivePath, { force: true }); } catch {}
      try { fs.rmSync(workerPath, { force: true }); } catch {}
      try { fs.rmSync(jobPath, { force: true }); } catch {}
      const msg = err instanceof Error ? err.message : String(err);
      const now = Date.now();
      writeJsonSafe(syncStatusFile, {
        state: "error",
        stage: "error",
        ok: false,
        targetVersion: updateProgress.targetVersion || targetHintVer,
        error: msg,
        finishedAt: now,
        updatedAt: now
      });
      patchUpdateProgress({
        active: false,
        stage: "error",
        indeterminate: false,
        speedBps: 0,
        etaSeconds: null,
        phaseLabel: "更新未完成",
        detail: msg,
        error: msg,
        finishedAt: now
      });
      appendHubBootLog(`update failed: ${msg}`);
      const hint = msg.includes("Unable to read current working directory")
        ? "（当前 Sidecar 工作目录已失效，请重启一次 Antigravity 或在仓库目录执行一次 bash install-mac.sh 后重试）"
        : "";
      return { ok: false, error: `${msg}${hint}` };
    }
  }

  async function handleUpdateAction(body) {
    const action = String(body?.action || "").toLowerCase();
    if (action === "dismiss") {
      const ver = String(body?.version || "").trim();
      const st = readJsonSafe(updateStateFile, {});
      writeJsonSafe(updateStateFile, { ...st, dismissedVersion: ver });
      return { ok: true, dismissedVersion: ver };
    }
    if (action === "check") {
      return await checkSuiteUpdate({ force: true });
    }
    if (action === "update") {
      if (body?.async === true) {
        if (isUpdateCurrentlyRunning()) {
          return {
            ok: true,
            accepted: true,
            alreadyRunning: true,
            updating: true,
            progress: getUpdateProgressSnapshot()
          };
        }
        const local = getLocalVersionInfo();
        const stateSnap = readJsonSafe(updateStateFile, {});
        const targetHintVer = String(cachedRemote?.version || stateSnap?.lastRemote?.version || local?.version || "");
        const estimatedTotalBytes = Number(
          cachedRemote?.archiveSizeBytes ||
          stateSnap?.lastRemote?.archiveSizeBytes ||
          local?.archiveSizeBytes ||
          376644742
        );
        patchUpdateProgress({
          active: true,
          stage: "connecting",
          method: "",
          percent: 2,
          indeterminate: true,
          downloadedBytes: 0,
          totalBytes: estimatedTotalBytes,
          isEstimated: true,
          speedBps: 0,
          etaSeconds: null,
          copiedFiles: 0,
          totalFiles: 0,
          currentPlugin: "",
          phaseLabel: "正在连接 GitHub...",
          detail: targetHintVer ? `目标 v${targetHintVer}` : "",
          targetVersion: targetHintVer,
          startedAt: Date.now(),
          finishedAt: 0,
          error: "",
          result: null
        });
        runOneClickUpdate().catch(() => {});
        return {
          ok: true,
          accepted: true,
          updating: true,
          progress: getUpdateProgressSnapshot()
        };
      }
      return await runOneClickUpdate();
    }
    return { ok: false, error: `未知操作: ${action}` };
  }

  function extractLsBucketPct(bk) {
    if (!bk || typeof bk !== "object") return null;
    if (typeof bk.remainingFraction === "number") return Math.round(bk.remainingFraction * 100);
    if (bk.disabled === true || (bk.resetTime && bk.remainingFraction === undefined)) return 0;
    return null;
  }

  function normalizeLsQuotaPayload(us, summary) {
    const summaryGroups = summary?.response?.groups || [];
    let groups = [];
    if (Array.isArray(summaryGroups) && summaryGroups.length > 0) {
      groups = summaryGroups
        .filter((g) => {
          const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
          if (isDeprecatedPoolKey(g?.displayName || g?.groupId)) return false;
          return !buckets.some((bk) => isDeprecatedPoolKey(bk?.bucketId));
        })
        .map((g) => {
          const buckets = Array.isArray(g.buckets) ? g.buckets : [];
          const weekly = buckets.find((bk) => bk.window === "weekly" || /weekly/i.test(bk.bucketId || ""));
          const fiveH = buckets.find((bk) => bk.window === "5h" || /5h/i.test(bk.bucketId || ""));
          const weeklyPct = extractLsBucketPct(weekly);
          const fiveHourPct = extractLsBucketPct(fiveH);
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
      const configs = us?.cascadeModelConfigData?.clientModelConfigs || [];
      const bucketMap = new Map();
      for (const c of configs) {
        const label = String(c.label || "");
        if (isDeprecatedPoolKey(label)) continue;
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
    return {
      email: us?.email || "",
      planName: us?.planStatus?.planInfo?.planName || us?.userTier?.name || "",
      groups: filterDeprecatedQuotaGroups(groups)
    };
  }

  function computeQuotaContentSignature(payload) {
    if (!payload || typeof payload !== "object") return "";
    const email = String(payload.email || "").trim().toLowerCase();
    const plan = String(payload.planName || "").trim();
    const groups = Array.isArray(payload.groups) ? payload.groups : [];
    const gSig = groups
      .map((g) => `${g.weeklyBucketId || g.key || g.label || ""}:${g.weeklyPct ?? ""}:${g.fiveHourPct ?? ""}:${g.pct ?? ""}:${g.weeklyResetTime || g.resetTime || ""}:${g.fiveHourResetTime || ""}`)
      .join("|");
    return `${email}#${plan}#${gSig}`;
  }

  function shouldProbeHostBusyForQuota(payload, now = Date.now()) {
    if (typeof queryHostAgentBusy !== "function") return false;
    const cfg = loadAutoSwitchConfig();
    const checkWeekly = cfg.weeklyEnabled !== false;
    const checkFiveHour = cfg.fiveHourEnabled !== false;
    if (!cfg.enabled || (!checkWeekly && !checkFiveHour)) return false;
    if (breachStreak.count > 0 || lastAutoSwitchResult?.reason === "deferred_agent_busy") return true;
    const metrics = extractMonitoredPoolMetrics(payload, cfg.poolKey, now);
    const weeklyNear = Boolean(checkWeekly && metrics.weekly && !metrics.weekly.weeklyRecovered && metrics.weekly.pct <= cfg.thresholdPct + 3);
    const fiveHourNear = Boolean(checkFiveHour && metrics.fiveHour && !metrics.fiveHour.fiveHourRecovered && metrics.fiveHour.pct <= cfg.fiveHourThresholdPct + 3);
    return weeklyNear || fiveHourNear;
  }

  async function fetchQuotaFromLanguageServer(force = false) {
    if (quotaSweepState.active) return cachedQuota;
    const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || "";
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || "";
    if (!lsAddress || !csrfToken) return cachedQuota;

    const now = Date.now();
    if (!force && now - lastLsFetchAt < 3000 && cachedQuota) return cachedQuota;
    if (lsQuotaInFlight) return await lsQuotaInFlight;

    const baseUrl = /^https?:\/\//i.test(lsAddress) ? lsAddress.replace(/\/+$/, "") : `http://${lsAddress}`;
    const timeoutMs = force ? 3500 : 2500;

    lsQuotaInFlight = (async () => {
      lastLsFetchAt = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const opts = {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-codeium-csrf-token": csrfToken },
          body: "{}",
          signal: ctrl.signal
        };
        const [statusRes, summaryRes] = await Promise.allSettled([
          fetch(`${baseUrl}/exa.language_server_pb.LanguageServerService/GetUserStatus`, opts).then((r) => (r.ok ? r.json() : null)),
          fetch(`${baseUrl}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, opts).then((r) => (r.ok ? r.json() : null))
        ]);
        const us = statusRes.status === "fulfilled" && statusRes.value?.userStatus ? statusRes.value.userStatus : null;
        const summary = summaryRes.status === "fulfilled" ? summaryRes.value : null;
        if (us || summary) {
          const payload = normalizeLsQuotaPayload(us, summary);
          if (payload.groups.length > 0 || payload.email) {
            let liveBusy;
            // 仅在配额逼近切号阈值或处于延迟切号确认期时才走 CDP 探测宿主忙碌态，常态下 0 CDP 开销
            if (shouldProbeHostBusyForQuota(payload, Date.now())) {
              try {
                const res = await queryHostAgentBusy();
                if (typeof res === "boolean") liveBusy = res;
              } catch {}
            }
            updateQuotaCache(payload, typeof liveBusy === "boolean" ? { agentBusy: liveBusy } : {});
          }
        }
      } catch {} finally {
        clearTimeout(timer);
        lsQuotaInFlight = null;
      }
      return cachedQuota;
    })();

    return await lsQuotaInFlight;
  }

  // 会话落盘事件驱动秒刷（1.5s 防抖合并流式输出，闲置零额外开销）
  function notifySessionActivity() {
    if (bridgeClosed || quotaSweepState.active) return;
    if (sessionActivityQuotaTimer) {
      clearTimeout(sessionActivityQuotaTimer);
      sessionActivityQuotaTimer = null;
    }
    sessionActivityQuotaTimer = setTimeout(() => {
      sessionActivityQuotaTimer = null;
      if (bridgeClosed || quotaSweepState.active) return;
      fetchQuotaFromLanguageServer(false).catch(() => {});
    }, 1500);
    if (typeof sessionActivityQuotaTimer.unref === "function") sessionActivityQuotaTimer.unref();
  }

  function updateQuotaCache(payload, opts = {}) {
    if (!payload || typeof payload !== "object") return { ok: false, error: "Invalid quota payload" };
    const now = Number(opts?.now) || Date.now();
    const cleanedPayload = {
      ...payload,
      groups: filterDeprecatedQuotaGroups(payload.groups)
    };
    if (quotaSweepState.active) {
      sweepCapturedPayload = cleanedPayload;
      if (cleanedPayload.email && Array.isArray(cleanedPayload.groups) && cleanedPayload.groups.length > 0) {
        recordAccountQuotaSnapshot(cleanedPayload, now);
      }
      const origLower = String(quotaSweepState.originalEmail || "").trim().toLowerCase();
      const payLower = String(cleanedPayload.email || "").trim().toLowerCase();
      if (!origLower || (payLower && payLower === origLower)) {
        cachedQuota = {
          ...cleanedPayload,
          updatedAt: now
        };
        try { writeJsonSafe(quotaCacheFile, cachedQuota); } catch {}
      }
      return {
        ok: true,
        updatedAt: now,
        suppressedBySweep: true,
        autoSwitch: { triggered: false, reason: "quota_sweep_active" }
      };
    }
    let bounceRecovery = null;
    if (cleanedPayload.email) {
      notifyHistoryAccount(cleanedPayload.email);
      failedSwitchCandidates.delete(String(cleanedPayload.email).trim().toLowerCase());
      if (cleanedPayload.planName && accountVault && typeof accountVault.syncProfile === "function") {
        try {
          accountVault.syncProfile({
            email: cleanedPayload.email,
            planName: cleanedPayload.planName,
            isPro: !/\bfree\b/i.test(String(cleanedPayload.planName))
          });
        } catch {}
      }
      bounceRecovery = verifyPostSwitchState(cleanedPayload.email, now);
      markAutoResumeAccountAdopted(cleanedPayload.email);
    }
    cachedQuota = {
      ...cleanedPayload,
      updatedAt: now
    };
    const nextSig = computeQuotaContentSignature(cleanedPayload);
    if (nextSig !== lastQuotaContentSig || now - lastQuotaDiskWriteAt >= 60000) {
      lastQuotaContentSig = nextSig;
      lastQuotaDiskWriteAt = now;
      try { writeJsonSafe(quotaCacheFile, cachedQuota); } catch {}
    }
    lastAutoSwitchResult = bounceRecovery || evaluateAutoSwitch(cachedQuota, {
      ...opts,
      now,
      agentBusy: typeof opts?.agentBusy === "boolean"
        ? opts.agentBusy
        : (typeof cleanedPayload.agentBusy === "boolean" ? cleanedPayload.agentBusy : undefined)
    });
    return { ok: true, updatedAt: cachedQuota.updatedAt, autoSwitch: lastAutoSwitchResult };
  }

  async function getQuotaCacheAsync({ force = false } = {}) {
    const empty = !cachedQuota || !Array.isArray(cachedQuota.groups) || cachedQuota.groups.length === 0;
    const stale = !cachedQuota || Date.now() - (cachedQuota.updatedAt || 0) > 5000;
    const beforeAt = cachedQuota?.updatedAt || 0;
    if (force || empty) {
      await fetchQuotaFromLanguageServer(true);
      if ((cachedQuota?.updatedAt || 0) <= beforeAt && typeof triggerHostQuotaRefresh === "function") {
        let timer = null;
        try {
          await Promise.race([
            Promise.resolve(triggerHostQuotaRefresh()),
            new Promise((resolve) => {
              timer = setTimeout(resolve, 4500);
              if (typeof timer.unref === "function") timer.unref();
            })
          ]);
        } catch {} finally {
          if (timer) clearTimeout(timer);
        }
      }
    } else if (stale) {
      // 超过 5 秒同步拉一次本机 LS（~15ms）直接返回新鲜配额，彻底消除跨拍滞后
      await fetchQuotaFromLanguageServer(false);
    }
    const refreshed = Boolean((cachedQuota?.updatedAt || 0) > beforeAt);
    return {
      ok: true,
      data: cachedQuota,
      refreshed,
      source: refreshed ? "live" : "cache",
      autoSwitch: lastAutoSwitchResult
    };
  }

  function withRaceTimeout(promise, ms, fallbackVal = null) {
    let t = null;
    return Promise.race([
      Promise.resolve(promise).catch(() => fallbackVal),
      new Promise((resolve) => {
        t = setTimeout(() => resolve(fallbackVal), Math.max(200, Number(ms) || 2500));
        if (typeof t.unref === "function") t.unref();
      })
    ]).finally(() => {
      if (t) clearTimeout(t);
    });
  }

  async function probeLsQuotaReadOnly(timeoutMs = 3500) {
    const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || "";
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || "";
    if (lsAddress && csrfToken) {
      const baseUrl = /^https?:\/\//i.test(lsAddress) ? lsAddress.replace(/\/+$/, "") : `http://${lsAddress}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.max(800, Number(timeoutMs) || 3500));
      if (typeof timer.unref === "function") timer.unref();
      try {
        const opts = {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-codeium-csrf-token": csrfToken },
          body: "{}",
          signal: ctrl.signal
        };
        const [statusRes, summaryRes] = await Promise.allSettled([
          fetch(`${baseUrl}/exa.language_server_pb.LanguageServerService/GetUserStatus`, opts).then((r) => (r.ok ? r.json() : null)),
          fetch(`${baseUrl}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, opts).then((r) => (r.ok ? r.json() : null))
        ]);
        const us = statusRes.status === "fulfilled" && statusRes.value?.userStatus ? statusRes.value.userStatus : null;
        const summary = summaryRes.status === "fulfilled" ? summaryRes.value : null;
        if (us || summary) {
          const payload = normalizeLsQuotaPayload(us, summary);
          if (payload && (payload.groups.length > 0 || payload.email)) {
            return {
              ...payload,
              groups: filterDeprecatedQuotaGroups(payload.groups)
            };
          }
        }
      } catch {} finally {
        clearTimeout(timer);
      }
    }
    if (typeof probeHostLsQuota === "function") {
      try {
        const hostPayload = await withRaceTimeout(probeHostLsQuota(), Math.max(1500, (Number(timeoutMs) || 3500) + 1000), null);
        if (hostPayload && typeof hostPayload === "object" && Array.isArray(hostPayload.groups) && (hostPayload.groups.length > 0 || hostPayload.email)) {
          return {
            ...hostPayload,
            groups: filterDeprecatedQuotaGroups(hostPayload.groups)
          };
        }
      } catch {}
    }
    if (typeof triggerHostQuotaRefresh === "function") {
      try {
        sweepCapturedPayload = null;
        await withRaceTimeout(triggerHostQuotaRefresh(), 4500, false);
        if (sweepCapturedPayload && Array.isArray(sweepCapturedPayload.groups) && (sweepCapturedPayload.groups.length > 0 || sweepCapturedPayload.email)) {
          return sweepCapturedPayload;
        }
      } catch {}
    }
    return null;
  }

  function isQuotaSweepActive() {
    return Boolean(quotaSweepState.active);
  }

  function getQuotaSweepStatus(now = Date.now()) {
    const cfg = loadAutoSwitchConfig();
    const lastAt = Math.max(Number(lastQuotaSweepCompletedAt) || 0, Number(cfg.lastQuotaSweepAt) || 0);
    const cooldownRemainingSec =
      SWEEP_COOLDOWN_MS > 0 && lastAt > 0 && now - lastAt < SWEEP_COOLDOWN_MS
        ? Math.ceil((SWEEP_COOLDOWN_MS - (now - lastAt)) / 1000)
        : 0;
    return {
      ...quotaSweepState,
      results: Array.isArray(quotaSweepState.results) ? quotaSweepState.results.map((r) => ({ ...r })) : [],
      cooldownRemainingSec,
      cooldownSeconds: Math.round(SWEEP_COOLDOWN_MS / 1000)
    };
  }

  function cancelQuotaSweep() {
    if (!quotaSweepState.active) {
      return { ok: true, cancelled: false, status: getQuotaSweepStatus() };
    }
    quotaSweepState.cancelRequested = true;
    quotaSweepState.message = "正在取消全量巡检并准备切回原账号...";
    return { ok: true, cancelled: true, status: getQuotaSweepStatus() };
  }

  function dismissQuotaSweepNotice() {
    if (quotaSweepState.active) {
      return { ok: false, active: true, error: "全量额度巡检进行中，无法关闭提示", status: getQuotaSweepStatus() };
    }
    quotaSweepState.phase = "idle";
    quotaSweepState.restored = true;
    quotaSweepState.stoppedReason = "";
    quotaSweepState.message = "";
    quotaSweepState.dismissed = true;
    return { ok: true, dismissed: true, status: getQuotaSweepStatus() };
  }

  async function waitQuotaSweepDone() {
    if (quotaSweepPromise) {
      await quotaSweepPromise.catch(() => {});
    }
    return getQuotaSweepStatus();
  }

  async function startQuotaSweep(opts = {}) {
    if (quotaSweepState.active || quotaSweepPromise) {
      return { ok: false, inProgress: true, error: "全量额度巡检正在进行中，请稍候", status: getQuotaSweepStatus() };
    }
    if (adoptionWaitActive || pendingSwitchGuard) {
      return { ok: false, error: "当前正在切号同步中，请等待完成后再巡检", status: getQuotaSweepStatus() };
    }
    if (!accountVault || typeof accountVault.switchAccount !== "function") {
      return { ok: false, error: "当前多账号金库未就绪，无法执行全量巡检", status: getQuotaSweepStatus() };
    }
    const vault = getVaultSnapshot();
    const accounts = Array.isArray(vault.accounts) ? vault.accounts : [];
    if (!vault.available || accounts.length < 2) {
      return { ok: false, error: "当前金库不足 2 个账号，无需全量巡检，请直接点击「↻ 刷新额度」", status: getQuotaSweepStatus() };
    }
    const statusBefore = getQuotaSweepStatus();
    if (!opts?.bypassCooldown && statusBefore.cooldownRemainingSec > 0) {
      const remSec = statusBefore.cooldownRemainingSec;
      const remText = remSec >= 60 ? `${Math.ceil(remSec / 60)} 分钟` : `${remSec} 秒`;
      return {
        ok: false,
        cooldownRemainingSec: remSec,
        error: `为避免频繁切号触发风控，请在 ${remText}后再使用「↻ 巡检全部额度」`,
        status: statusBefore
      };
    }

    const recentBusy = Boolean(hostAgentBusyState?.busy && Date.now() - (hostAgentBusyState.updatedAt || 0) < 15000);
    let liveBusy = null;
    if (typeof queryHostAgentBusy === "function") {
      liveBusy = await withRaceTimeout(queryHostAgentBusy(), 2500, null);
    }
    if (liveBusy === true || (liveBusy === null && recentBusy)) {
      return {
        ok: false,
        busy: true,
        error: "当前有对话任务正在运行，为避免中断推理已拦截全量巡检，请等回复完成后再试",
        status: getQuotaSweepStatus()
      };
    }

    const hasLsEnv = Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN);
    const hasProbeBridge = typeof probeHostLsQuota === "function" || typeof triggerHostQuotaRefresh === "function";
    if (!hasLsEnv && !hasProbeBridge) {
      return { ok: false, error: "当前缺少本地语言服务或宿主探测通道，无法进行全量额度巡检", status: getQuotaSweepStatus() };
    }
    if (!hasLsEnv && typeof isCdpConnected === "function") {
      let connected = false;
      try { connected = Boolean(isCdpConnected()); } catch {}
      if (!connected) {
        return { ok: false, error: "当前未检测到 Antigravity 客户端连接，请先打开或重连客户端后再巡检", status: getQuotaSweepStatus() };
      }
    }

    const cfgBefore = loadAutoSwitchConfig();
    const preProbed = await probeLsQuotaReadOnly(3500);
    const preProbedEmail = String(preProbed?.email || "").trim();
    let originalEmail =
      (preProbedEmail.includes("@") ? preProbedEmail : "") ||
      resolveAuthoritativeActiveEmail(vault, cfgBefore, Date.now()) ||
      String(vault.currentEmail || cachedQuota?.email || "").trim();
    let originalLower = originalEmail.toLowerCase();
    const originalInVault = Boolean(originalEmail && accounts.some((a) => String(a?.email || "").trim().toLowerCase() === originalLower));
    if (!originalInVault) {
      return {
        ok: false,
        needSaveCurrent: true,
        error: `当前在线账号${originalEmail ? `（${originalEmail}）` : ""}尚未保存到金库，请先点击「+ 保存当前账号入库」，确保巡检完成后能 100% 自动切回原账号`,
        status: getQuotaSweepStatus()
      };
    }
    try {
      const kcEmail = String(accountVault.getCurrentKeychainAccount?.(originalEmail)?.email || "").trim().toLowerCase();
      if (!kcEmail || kcEmail === originalLower) {
        accountVault.saveCurrentAccount?.(originalEmail);
      }
    } catch {}

    const cfg = cfgBefore;
    const monitoredBucket = cfg.poolKey === "any-weekly" ? "" : cfg.poolKey;
    const ordered = buildOrderedAccounts(
      accounts,
      cfg.accountOrder,
      makeOrderOpts(originalEmail, cfg, monitoredBucket || cfg.poolKey, Date.now())
    );
    let offlineAccounts = ordered.filter((a) => a && a.email && a.email.toLowerCase() !== originalLower);
    const total = 1 + offlineAccounts.length;
    const pollDelays = Array.isArray(quotaSweepPollDelaysMs) && quotaSweepPollDelaysMs.length > 0 ? quotaSweepPollDelaysMs : [250, 650, 1000, 1200];
    const restoreDelays = Array.isArray(quotaSweepRestoreDelaysMs) && quotaSweepRestoreDelaysMs.length > 0 ? quotaSweepRestoreDelaysMs : [250, 600, 900, 1200];
    const sleep = (ms) => new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(0, Number(ms) || 0));
      if (typeof t.unref === "function") t.unref();
    });

    quotaSweepState = {
      active: true,
      cancelRequested: false,
      phase: "probing",
      originalEmail,
      currentEmail: originalEmail,
      total,
      completed: 0,
      updatedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      startedAt: Date.now(),
      finishedAt: 0,
      restored: true,
      stoppedReason: "",
      dismissed: false,
      message: `正在巡检全部 ${total} 个账号额度（0/${total}）...`,
      results: []
    };

    quotaSweepPromise = (async () => {
      let switchedAwayFromOriginal = false;
      let probedOfflineCount = 0;
      let latestOriginalPayload = cachedQuota && (!cachedQuota.email || String(cachedQuota.email).trim().toLowerCase() === originalLower) ? cachedQuota : null;
      let restored = true;
      let stoppedReason = "";

      try {
        // 1) 先无切号读取当前在线原账号最新额度
        quotaSweepState.currentEmail = originalEmail;
        quotaSweepState.message = `正在读取当前在线账号 ${originalEmail}（0/${total}）...`;
        const origProbed =
          preProbed && Array.isArray(preProbed.groups) && preProbed.groups.length > 0
            ? preProbed
            : await probeLsQuotaReadOnly(3500);
        const origProbedEmail = String(origProbed?.email || "").trim();
        const origProbedLower = origProbedEmail.toLowerCase();
        if (origProbedEmail && origProbedLower !== originalLower) {
          const matchedVaultOrig = accounts.find((a) => String(a?.email || "").trim().toLowerCase() === origProbedLower);
          if (matchedVaultOrig) {
            originalEmail = matchedVaultOrig.email;
            originalLower = origProbedLower;
            quotaSweepState.originalEmail = originalEmail;
            quotaSweepState.currentEmail = originalEmail;
            offlineAccounts = ordered.filter((a) => a && a.email && a.email.toLowerCase() !== originalLower);
            latestOriginalPayload = cachedQuota && (!cachedQuota.email || String(cachedQuota.email).trim().toLowerCase() === originalLower) ? cachedQuota : null;
          }
        }
        if (origProbed && (!origProbed.email || String(origProbed.email).trim().toLowerCase() === originalLower) && Array.isArray(origProbed.groups) && origProbed.groups.length > 0) {
          const normOrig = { ...origProbed, email: origProbed.email || originalEmail };
          latestOriginalPayload = normOrig;
          recordAccountQuotaSnapshot(normOrig, Date.now());
          quotaSweepState.updatedCount += 1;
          quotaSweepState.results.push({ email: originalEmail, status: "updated", isOriginal: true, planName: normOrig.planName || "" });
        } else {
          quotaSweepState.results.push({ email: originalEmail, status: "cached", isOriginal: true });
        }
        quotaSweepState.completed = 1;

        // 2) 依次静默切换备选离线账号并由官方语言服务探测双限额
        for (const acc of offlineAccounts) {
          if (quotaSweepState.cancelRequested) {
            stoppedReason = "cancelled";
            break;
          }
          if (typeof queryHostAgentBusy === "function") {
            const busyNow = await withRaceTimeout(queryHostAgentBusy(), 1800, null);
            if (busyNow === true) {
              stoppedReason = "agent_busy";
              break;
            }
          }

          quotaSweepState.currentEmail = acc.email;
          quotaSweepState.message = `正在巡检 ${acc.email}（${quotaSweepState.completed}/${total}）...`;

          let ref = null;
          if (typeof accountVault.refreshAccountBeforeSwitch === "function") {
            try {
              ref = await accountVault.refreshAccountBeforeSwitch(acc.email, 8000);
            } catch {}
          }
          if (ref && (ref.invalidGrant || (!ref.fresh && !ref.refreshed && ref.expired))) {
            quotaSweepState.skippedCount += 1;
            quotaSweepState.completed += 1;
            quotaSweepState.results.push({
              email: acc.email,
              status: ref.invalidGrant ? "auth_invalid" : "refresh_failed",
              reason: ref.error || ""
            });
            continue;
          }
          if (quotaSweepState.cancelRequested) {
            stoppedReason = "cancelled";
            break;
          }

          try {
            accountVault.switchAccount(acc.email, { silentProbe: true });
            switchedAwayFromOriginal = true;
            probedOfflineCount += 1;
          } catch (err) {
            quotaSweepState.failedCount += 1;
            quotaSweepState.completed += 1;
            quotaSweepState.results.push({
              email: acc.email,
              status: "switch_error",
              reason: err instanceof Error ? err.message : String(err)
            });
            continue;
          }

          let adopted = false;
          const targetLower = acc.email.toLowerCase();
          for (const delayMs of pollDelays) {
            await sleep(delayMs);
            if (quotaSweepState.cancelRequested) {
              stoppedReason = "cancelled";
              break;
            }
            try { await triggerLsAuthSync(3500); } catch {}
            const probed = await probeLsQuotaReadOnly(3500);
            const probedLower = String(probed?.email || "").trim().toLowerCase();
            if (probed && probedLower === targetLower && Array.isArray(probed.groups) && probed.groups.length > 0) {
              recordAccountQuotaSnapshot(probed, Date.now());
              failedSwitchCandidates.delete(targetLower);
              adopted = true;
              quotaSweepState.updatedCount += 1;
              quotaSweepState.results.push({ email: acc.email, status: "updated", planName: probed.planName || "" });
              break;
            }
          }

          quotaSweepState.completed += 1;
          if (stoppedReason === "cancelled") {
            if (!adopted) quotaSweepState.results.push({ email: acc.email, status: "cancelled" });
            break;
          }
          if (!adopted) {
            quotaSweepState.failedCount += 1;
            quotaSweepState.results.push({ email: acc.email, status: "timeout" });
            if (probedOfflineCount === 1) {
              stoppedReason = "ls_silent_adopt_unsupported";
              break;
            }
          }
        }
      } catch (err) {
        if (!stoppedReason) stoppedReason = "error";
        quotaSweepState.message = `全量巡检异常中断：${err instanceof Error ? err.message : String(err)}`;
      } finally {
        if (switchedAwayFromOriginal) {
          restored = false;
          quotaSweepState.phase = "restoring";
          quotaSweepState.currentEmail = originalEmail;
          quotaSweepState.message = `巡检完成，正在切回原账号 ${originalEmail}...`;
          for (let attempt = 0; attempt < 2 && !restored; attempt++) {
            if (typeof accountVault.refreshAccountBeforeSwitch === "function") {
              try { await accountVault.refreshAccountBeforeSwitch(originalEmail, 6000); } catch {}
            }
            try {
              accountVault.switchAccount(originalEmail, { silentProbe: true });
            } catch {}
            for (const delayMs of restoreDelays) {
              await sleep(delayMs);
              try { await triggerLsAuthSync(3500); } catch {}
              const probed = await probeLsQuotaReadOnly(3500);
              const probedLower = String(probed?.email || "").trim().toLowerCase();
              if (probed && probedLower === originalLower) {
                restored = true;
                if (Array.isArray(probed.groups) && probed.groups.length > 0) {
                  latestOriginalPayload = probed;
                  recordAccountQuotaSnapshot(probed, Date.now());
                }
                break;
              }
            }
          }
        }

        if (latestOriginalPayload) {
          cachedQuota = {
            ...latestOriginalPayload,
            updatedAt: Date.now()
          };
          try { writeJsonSafe(quotaCacheFile, cachedQuota); } catch {}
        }

        const doneAt = Date.now();
        if (probedOfflineCount > 0 && stoppedReason !== "ls_silent_adopt_unsupported") {
          lastQuotaSweepCompletedAt = doneAt;
          try {
            const latestCfg = loadAutoSwitchConfig();
            writeJsonSafe(autoSwitchFile, { ...latestCfg, lastQuotaSweepAt: doneAt });
          } catch {}
        }

        quotaSweepState.active = false;
        quotaSweepState.currentEmail = "";
        quotaSweepState.finishedAt = doneAt;
        quotaSweepState.restored = restored;
        quotaSweepState.stoppedReason = stoppedReason;

        if (!restored && switchedAwayFromOriginal) {
          quotaSweepState.phase = "restore_failed";
          quotaSweepState.message = `已更新 ${quotaSweepState.updatedCount}/${total} 个账号，但语言服务未及时切回 ${originalEmail}，请点击「切换」或重载一次窗口确认`;
        } else if (stoppedReason === "ls_silent_adopt_unsupported") {
          quotaSweepState.phase = "unsupported";
          quotaSweepState.message = `已更新当前在线账号（${quotaSweepState.updatedCount}/${total}），当前语言服务不支持无重载静默切换其他账号（已安全保持在 ${originalEmail}），请关闭多余窗口或重启客户端后重试，也可使用「✓ 标记离线已重置」或手动切号同步`;
        } else if (stoppedReason === "cancelled") {
          quotaSweepState.phase = "cancelled";
          quotaSweepState.message = `已取消全量巡检（已刷新 ${quotaSweepState.updatedCount} 个账号，并切回 ${originalEmail}）`;
        } else if (stoppedReason === "agent_busy") {
          quotaSweepState.phase = "interrupted_busy";
          quotaSweepState.message = `检测到正在发起对话，已中止剩余巡检并切回 ${originalEmail}（已刷新 ${quotaSweepState.updatedCount} 个账号）`;
        } else {
          quotaSweepState.phase = "completed";
          const extra = [];
          if (quotaSweepState.skippedCount > 0) extra.push(`跳过 ${quotaSweepState.skippedCount} 个失效号`);
          if (quotaSweepState.failedCount > 0) extra.push(`超时 ${quotaSweepState.failedCount} 个`);
          const extraTxt = extra.length > 0 ? `（${extra.join("，")}）` : "";
          quotaSweepState.message = `已完成全部额度巡检：${quotaSweepState.updatedCount}/${total} 个账号已同步最新双限额${extraTxt}，已恢复 ${originalEmail}`;
        }

        quotaSweepPromise = null;
        try { Promise.resolve(syncHostAccounts?.()).catch(() => {}); } catch {}
      }
    })();

    return { ok: true, started: true, status: getQuotaSweepStatus() };
  }

  // 启动后快速预拉取一次实时配额并每 15 秒静默刷新，确保浮窗与面板毫秒级秒开并及时触发自动切号
  const lsInitTimer = setTimeout(() => { fetchQuotaFromLanguageServer(false).catch(() => {}); }, 350);
  if (typeof lsInitTimer.unref === "function") lsInitTimer.unref();
  const lsPollTimer = setInterval(() => { fetchQuotaFromLanguageServer(false).catch(() => {}); }, 15000);
  if (typeof lsPollTimer.unref === "function") lsPollTimer.unref();

  function getAutoSwitchState(opts = {}) {
    const now = Number(opts?.now) || Date.now();
    if (typeof opts?.busy === "boolean") {
      hostAgentBusyState = { busy: opts.busy, updatedAt: now };
      if (!opts.busy && lastAutoSwitchResult?.reason === "deferred_agent_busy" && cachedQuota) {
        lastAutoSwitchResult = evaluateAutoSwitch(cachedQuota, { agentBusy: false, now });
      }
    }
    const cfg = loadAutoSwitchConfig();
    const vault = getVaultSnapshot();
    const activeEmail = resolveAuthoritativeActiveEmail(vault, cfg, now);
    const keychainEmail = String(vault.currentEmail || "").trim();
    const keychainDesynced = Boolean(
      !quotaSweepState.active &&
      !adoptionWaitActive &&
      !pendingSwitchGuard &&
      activeEmail &&
      keychainEmail &&
      activeEmail.toLowerCase() !== keychainEmail.toLowerCase()
    );
    const monitoredBucket = cfg.poolKey === "any-weekly" ? "" : cfg.poolKey;
    const ordered = buildOrderedAccounts(
      vault.accounts,
      cfg.accountOrder,
      makeOrderOpts(activeEmail, cfg, monitoredBucket || cfg.poolKey, now)
    );
    const orderedEmails = ordered.map((a) => a.email);
    if (
      !quotaSweepState.active &&
      !keychainDesynced &&
      activeEmail &&
      orderedEmails.length >= 2 &&
      orderedEmails[0].toLowerCase() === activeEmail.toLowerCase() &&
      Array.isArray(cfg.accountOrder) &&
      cfg.accountOrder.length > 0 &&
      String(cfg.accountOrder[0] || "").toLowerCase() !== orderedEmails[0].toLowerCase() &&
      fs.existsSync(autoSwitchFile)
    ) {
      try {
        writeJsonSafe(autoSwitchFile, { ...cfg, accountOrder: orderedEmails });
        cfg.accountOrder = orderedEmails;
      } catch {}
    }
    const nextCand = pickNextCandidate(
      ordered,
      activeEmail,
      monitoredBucket,
      cfg,
      cfg.accountQuotaSnapshots || {},
      now
    );
    const nextTargetEmail = nextCand ? nextCand.email : "";
    const cooldownMs = (cfg.cooldownMinutes || 10) * 60 * 1000;
    const cooldownRemainingSec =
      cfg.lastSwitchAt && now - cfg.lastSwitchAt < cooldownMs
        ? Math.ceil((cooldownMs - (now - cfg.lastSwitchAt)) / 1000)
        : 0;
    const metrics = cachedQuota ? extractMonitoredPoolMetrics(cachedQuota, cfg.poolKey, now) : { weekly: null, fiveHour: null };
    const pendingConfirm = Boolean(
      lastAutoSwitchResult?.reason === "confirming_1_of_2" &&
      breachStreak.count > 0 &&
      now - breachStreak.lastAt <= 180000
    );
    const deferredBusy = Boolean(lastAutoSwitchResult?.reason === "deferred_agent_busy");
    const hasOnlineInList = Boolean(activeEmail && ordered.some((a) => a && a.email && a.email.toLowerCase() === activeEmail.toLowerCase()));
    const backupCount = Math.max(0, ordered.length - (hasOnlineInList ? 1 : 0));
    const currentAcctObj = activeEmail
      ? ordered.find((a) => a && a.email && a.email.toLowerCase() === activeEmail.toLowerCase())
      : null;
    const currentAcctSnap = activeEmail ? findAccountSnapshot(cfg.accountQuotaSnapshots, activeEmail) : null;
    const currentPlanName = String(
      cachedQuota?.planName || currentAcctObj?.planName || currentAcctSnap?.planName || (currentAcctObj?.isPro ? "Pro" : "")
    ).trim();
    return {
      ok: true,
      config: {
        ...cfg,
        accountOrder: ordered.map((a) => a.email)
      },
      monitoredPct: metrics.weekly ? metrics.weekly.pct : null,
      monitoredLabel: metrics.weekly ? metrics.weekly.label : "",
      monitoredFiveHourPct: metrics.fiveHour ? metrics.fiveHour.pct : null,
      monitoredFiveHourLabel: metrics.fiveHour ? metrics.fiveHour.label : "",
      cooldownRemainingSec,
      pendingConfirm,
      pendingRefresh: Boolean(autoSwitchRefreshInFlight),
      deferredBusy,
      switchBounceWarning: getActiveBounceWarning(now),
      autoSwitchWarning,
      lastAutoResume: cfg.lastAutoResume || null,
      activeAutoResume: (() => {
        const p = loadAutoResumePlan();
        if (!p || p.status === "completed" || p.status === "aborted" || p.status === "expired") return null;
        if (now > (Number(p.expiresAt) || 0)) return null;
        return summarizeAutoResumePlan(p);
      })(),
      switchHistory: Array.isArray(cfg.switchHistory) ? cfg.switchHistory : [],
      lastEvaluation: lastAutoSwitchResult,
      vaultCount: ordered.length,
      backupCount,
      currentEmail: activeEmail,
      keychainEmail,
      keychainDesynced,
      currentPlanName,
      nextTargetEmail,
      quotaSweep: getQuotaSweepStatus(now),
      accounts: ordered.map((a, idx) => {
        const acctSnap = findAccountSnapshot(cfg.accountQuotaSnapshots, a.email);
        const rec = failedSwitchCandidates.get(a.email.toLowerCase());
        const recActive = Boolean(rec && now - rec.at < FAILED_CANDIDATE_TTL_MS);
        const isCurrent = Boolean(activeEmail && a.email.toLowerCase() === activeEmail.toLowerCase());
        const livePlan = isCurrent && cachedQuota?.planName && (!cachedQuota?.email || cachedQuota.email.toLowerCase() === a.email.toLowerCase())
          ? String(cachedQuota.planName).trim()
          : "";
        const resolvedPlanName = String(
          livePlan || a.planName || acctSnap?.planName || (a.isPro ? "Pro" : "")
        ).trim();
        const resolvedIsPro = Boolean(a.isPro || (resolvedPlanName && !/\bfree\b/i.test(resolvedPlanName)));
        return {
          orderIndex: idx + 1,
          email: a.email,
          isCurrent,
          isNext: Boolean(nextTargetEmail && a.email.toLowerCase() === nextTargetEmail.toLowerCase()),
          isPro: resolvedIsPro,
          planName: resolvedPlanName,
          authInvalid: Boolean(a.authInvalid || recActive),
          authError: a.authError || (recActive ? rec.reason : ""),
          lastWeekly: acctSnap,
          snapshotUpdatedAt: acctSnap?.updatedAt || 0,
          manualResetAt: acctSnap?.manualResetAt || 0,
          pools: formatAccountPools(acctSnap, now)
        };
      })
    };
  }

  function resolveDevToolsActivePortFile() {
    const home = os.homedir();
    if (process.platform === "darwin") {
      return path.join(home, "Library", "Application Support", "Antigravity", "DevToolsActivePort");
    }
    if (process.platform === "win32") {
      const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
      return path.join(appData, "Antigravity", "DevToolsActivePort");
    }
    const cfgHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
    return path.join(cfgHome, "Antigravity", "DevToolsActivePort");
  }

  async function isLocalCdpLive() {
    if (typeof isCdpConnected === "function") {
      try {
        if (isCdpConnected()) return true;
      } catch {}
    }
    try {
      const portFile = resolveDevToolsActivePortFile();
      if (!fs.existsSync(portFile)) return false;
      const firstLine = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0]?.trim();
      const port = parseInt(firstLine || "", 10);
      if (!Number.isFinite(port) || port <= 0) return false;
      const ctrl = new AbortController();
      const tm = setTimeout(() => { try { ctrl.abort(); } catch {} }, 800);
      tm.unref?.();
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctrl.signal });
        return Boolean(resp && resp.ok);
      } finally {
        clearTimeout(tm);
      }
    } catch {
      return false;
    }
  }

  function findDarwinAntigravityProcess(preferredAppPath = "") {
    try {
      const preferredBin = preferredAppPath ? path.join(preferredAppPath, "Contents", "MacOS", "Antigravity") : "";
      const out = execFileSync("/bin/ps", ["-axo", "pid=,command="], {
        cwd: getSafeExecCwd(),
        encoding: "utf8",
        timeout: 2000,
        stdio: ["ignore", "pipe", "ignore"]
      });
      let fallbackProc = null;
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const m = line.match(/^(\d+)\s+(.+)$/);
        if (!m) continue;
        const pid = m[1];
        const cmd = m[2];
        if (preferredBin && (cmd === preferredBin || cmd.startsWith(preferredBin + " "))) {
          return { pid, cmdLine: cmd, appPath: preferredAppPath };
        }
        const matchAny = cmd.match(/^(\/.+?\.app)\/Contents\/MacOS\/Antigravity(?:\s|$)/);
        if (matchAny && !cmd.includes("Helper")) {
          fallbackProc = { pid, cmdLine: cmd, appPath: matchAny[1] };
        }
      }
      return fallbackProc;
    } catch {}
    return null;
  }

  function findWindowsAntigravityProcess() {
    try {
      const psScript = [
        "$p = Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object -First 1;",
        "if ($p) { @{ pid = $p.ProcessId; exePath = $p.ExecutablePath; cmdLine = $p.CommandLine } | ConvertTo-Json -Compress }",
        "else { $gp = Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Select-Object -First 1; if ($gp) { @{ pid = $gp.Id; exePath = $gp.Path; cmdLine = '' } | ConvertTo-Json -Compress } }"
      ].join(" ");
      const encoded = Buffer.from(psScript, "utf16le").toString("base64");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
        { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 6000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      if (!out) return null;
      const parsed = JSON.parse(out);
      if (parsed && parsed.pid) {
        return {
          pid: String(parsed.pid),
          exePath: String(parsed.exePath || ""),
          cmdLine: String(parsed.cmdLine || "")
        };
      }
    } catch {}
    return null;
  }

  function relaunchAntigravityWithCdp() {
    if (process.platform === "darwin") {
      const defaultAppPath = fs.existsSync("/Applications/Antigravity.app")
        ? "/Applications/Antigravity.app"
        : path.join(os.homedir(), "Applications", "Antigravity.app");
      const proc = findDarwinAntigravityProcess(defaultAppPath);
      const appPath = proc?.appPath && fs.existsSync(proc.appPath) ? proc.appPath : defaultAppPath;
      const launcherApp = fs.existsSync("/Applications/Antigravity Gravity.app")
        ? "/Applications/Antigravity Gravity.app"
        : fs.existsSync("/Applications/Antigravity Nebula.app")
          ? "/Applications/Antigravity Nebula.app"
          : "/Applications/Antigravity Aura.app";
      const oldPid = proc?.pid || "";

      // 优先通过 launchd (open -g -a "Antigravity Gravity.app") 拉起重启流程：
      // 进程完全脱离 Antigravity / language_server 进程树，避免退出瞬间被连带杀掉导致无法重开或竞态闪退
      if (fs.existsSync(launcherApp)) {
        const openArgs = ["-g", "-n", "-a", launcherApp, "--args", oldPid ? `--relaunch-pid=${oldPid}` : "--relaunch"];
        const child = spawn("/usr/bin/open", openArgs, { cwd: getSafeExecCwd(), detached: true, stdio: "ignore" });
        child.unref();
        return { ok: true, platform: "darwin", appPath, launcherApp, oldPid };
      }

      const sh = `
sleep 0.5
/usr/bin/osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
i=0
while [ "$i" -lt 40 ]; do
  if [ -n "${oldPid}" ] && ! kill -0 "${oldPid}" 2>/dev/null; then break; fi
  sleep 0.2
  i=$((i + 1))
done
if [ -n "${oldPid}" ] && kill -0 "${oldPid}" 2>/dev/null; then
  kill -TERM "${oldPid}" 2>/dev/null || true
  sleep 1
fi
sleep 0.8
/usr/bin/open -a "${appPath}" --args --remote-debugging-port=0
`;
      const child = spawn("/usr/bin/nohup", ["/bin/sh", "-c", sh], { cwd: getSafeExecCwd(), detached: true, stdio: "ignore" });
      child.unref();
      return { ok: true, platform: "darwin", appPath, oldPid };
    }
    if (process.platform === "win32") {
      const escPs = (v) => String(v || "").replace(/'/g, "''");
      const winProc = findWindowsAntigravityProcess();
      // 通过 Win32_Process.Create 在 WMI 服务进程树外执行重启脚本，彻底避免 Antigravity 退出时 Windows Job Object 连带杀掉重启脚本
      const innerLines = [
        "$ErrorActionPreference = 'SilentlyContinue'",
        "Start-Sleep -Milliseconds 600",
        "$p = (Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Select-Object -First 1).Path",
        `if (-not $p) { $p = '${escPs(winProc?.exePath || "")}' }`,
        "if (-not $p) {",
        "  foreach ($c in @(",
        "    (Join-Path $env:LOCALAPPDATA 'Programs\\Antigravity\\Antigravity.exe'),",
        "    (Join-Path $env:LOCALAPPDATA 'Programs\\Google Antigravity\\Antigravity.exe'),",
        "    (Join-Path $env:ProgramFiles 'Antigravity\\Antigravity.exe'),",
        "    (Join-Path ${env:ProgramFiles(x86)} 'Antigravity\\Antigravity.exe')",
        "  )) { if ($c -and (Test-Path -LiteralPath $c)) { $p = $c; break } }",
        "}",
        "Stop-Process -Name Antigravity -Force -ErrorAction SilentlyContinue",
        "Wait-Process -Name Antigravity -Timeout 10 -ErrorAction SilentlyContinue",
        "Start-Sleep -Milliseconds 900",
        "if ($p -and (Test-Path -LiteralPath $p)) { Start-Process -FilePath $p -ArgumentList '--remote-debugging-port=0' }"
      ].join("\n");
      const innerEncoded = Buffer.from(innerLines, "utf16le").toString("base64");
      const outerScript = [
        "$ErrorActionPreference = 'SilentlyContinue'",
        `$cmd = 'powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ${innerEncoded}'`,
        "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd } -ErrorAction SilentlyContinue",
        "if (-not $r -or $r.ReturnValue -ne 0) {",
        `  & powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ${innerEncoded}`,
        "}"
      ].join("\n");
      const encoded = Buffer.from(outerScript, "utf16le").toString("base64");
      const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
        cwd: getSafeExecCwd(),
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      child.unref();
      return { ok: true, platform: "win32", oldPid: winProc?.pid || "", isolated: true };
    }
    return { ok: false, error: `Unsupported platform: ${process.platform}` };
  }

  const autoCdpFile = path.join(dataDir, "suite-auto-cdp-relaunch.json");

  async function autoEnsureCdpModeOnStartup() {
    if (process.platform !== "darwin" && process.platform !== "win32") return;
    try {
      const auraCfg = readJsonSafe(path.join(dataDir, "config.json"), { enabled: true });
      if (auraCfg && (auraCfg.enabled === false || auraCfg.autoRelaunchCdp === false)) {
        return;
      }
      if (await isLocalCdpLive()) {
        return;
      }

      let curPid = "";
      let cmdLine = "";
      if (process.platform === "darwin") {
        const defaultAppPath = fs.existsSync("/Applications/Antigravity.app")
          ? "/Applications/Antigravity.app"
          : path.join(os.homedir(), "Applications", "Antigravity.app");
        const proc = findDarwinAntigravityProcess(defaultAppPath);
        curPid = proc?.pid || "";
        cmdLine = proc?.cmdLine || "";
      } else if (process.platform === "win32") {
        const proc = findWindowsAntigravityProcess();
        curPid = proc?.pid || "";
        cmdLine = proc?.cmdLine || "";
      }

      if (!curPid || (cmdLine && cmdLine.includes("--remote-debugging-port"))) {
        return;
      }

      const now = Date.now();
      const prev = readJsonSafe(autoCdpFile, { lastPid: "", lastRelaunchAt: 0 });
      if (String(prev?.lastPid || "") === String(curPid) || now - (Number(prev?.lastRelaunchAt) || 0) < 25000) {
        return;
      }

      writeJsonSafe(autoCdpFile, {
        lastPid: String(curPid),
        lastRelaunchAt: now,
        platform: process.platform,
        reason: "missing_remote_debugging_port_after_update_or_launch"
      });
      console.log(`[Gravity Hub] Detected Antigravity (${process.platform} pid=${curPid}) running without --remote-debugging-port; auto-relaunching into Gravity Theme mode...`);
      relaunchAntigravityWithCdp();
    } catch (err) {
      console.warn("[Gravity Hub] autoEnsureCdpModeOnStartup failed:", err?.message || err);
    }
  }

  if (!isBridgeTestEnv) {
    const cdpEnsureTimer = setTimeout(() => {
      autoEnsureCdpModeOnStartup().catch(() => {});
    }, 2200);
    cdpEnsureTimer.unref?.();
  }

  function findAntigravityAsarAndExe() {
    const home = os.homedir();
    const candidates = [];
    let runningExe = "";
    let appPath = "";

    if (process.platform === "win32") {
      try {
        runningExe = execFileSync(
          "powershell.exe",
          ["-NoProfile", "-Command", "(Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Select-Object -First 1).Path"],
          { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 2500, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
        ).trim();
        if (runningExe) candidates.push(path.join(path.dirname(runningExe), "resources", "app.asar"));
      } catch {}
      const localApp = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
      const prog = process.env.ProgramFiles || "C:\\Program Files";
      const prog86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
      candidates.push(
        path.join(localApp, "Programs", "Antigravity", "resources", "app.asar"),
        path.join(localApp, "Programs", "antigravity", "resources", "app.asar"),
        path.join(localApp, "Programs", "Google Antigravity", "resources", "app.asar"),
        path.join(prog, "Antigravity", "resources", "app.asar"),
        path.join(prog, "Google Antigravity", "resources", "app.asar"),
        path.join(prog86, "Antigravity", "resources", "app.asar")
      );
    } else if (process.platform === "darwin") {
      appPath = fs.existsSync("/Applications/Antigravity.app")
        ? "/Applications/Antigravity.app"
        : fs.existsSync(path.join(home, "Applications", "Antigravity.app"))
          ? path.join(home, "Applications", "Antigravity.app")
          : "/Applications/Antigravity.app";
      candidates.push(
        "/Applications/Antigravity.app/Contents/Resources/app.asar",
        path.join(home, "Applications", "Antigravity.app", "Contents", "Resources", "app.asar")
      );
    } else {
      candidates.push(
        "/opt/Antigravity/resources/app.asar",
        "/opt/antigravity/resources/app.asar",
        "/usr/share/antigravity/resources/app.asar",
        "/usr/lib/antigravity/resources/app.asar"
      );
    }

    for (const c of candidates) {
      try {
        if (c && fs.existsSync(c) && fs.statSync(c).isFile()) {
          if (!runningExe && process.platform === "win32") {
            const maybeExe = path.join(path.dirname(path.dirname(c)), "Antigravity.exe");
            if (fs.existsSync(maybeExe)) runningExe = maybeExe;
          }
          return { asarPath: c, exePath: runningExe, appPath };
        }
      } catch {}
    }
    return { asarPath: null, exePath: runningExe, appPath };
  }

  function restoreMacDockToNative() {
    if (process.platform !== "darwin") return false;
    const dockPlist = path.join(os.homedir(), "Library", "Preferences", "com.apple.dock.plist");
    if (!fs.existsSync(dockPlist) || !fs.existsSync("/usr/bin/osascript")) return false;
    const nativeApp = fs.existsSync("/Applications/Antigravity.app")
      ? "/Applications/Antigravity.app"
      : path.join(os.homedir(), "Applications", "Antigravity.app");
    const tmpPlist = path.join(os.tmpdir(), `gravity-dock-restore-${process.pid}.plist`);
    const jxa = [
      'ObjC.import("Foundation");',
      "function run(argv) {",
      "  const outPath = argv[0]; const nativePath = argv[1];",
      "  const task = $.NSTask.alloc.init;",
      '  task.launchPath = "/usr/bin/defaults";',
      '  task.arguments = ["export", "com.apple.dock", "-"];',
      "  const pipe = $.NSPipe.pipe; task.standardOutput = pipe; task.launch;",
      "  const data = pipe.fileHandleForReading.readDataToEndOfFile; task.waitUntilExit;",
      '  if (task.terminationStatus !== 0 || !data || data.length === 0) return "error";',
      "  const plist = $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(data, $.NSPropertyListMutableContainersAndLeaves, Ref(), Ref());",
      '  if (!plist) return "error";',
      '  const apps = plist.objectForKey("persistent-apps"); if (!apps) return "unchanged";',
      '  const nativeUrl = "file://" + nativePath.split("/").map(encodeURIComponent).join("/") + "/";',
      "  let hasNative = false;",
      "  for (let i = 0; i < apps.count; i++) {",
      '    const td = apps.objectAtIndex(i).objectForKey("tile-data");',
      '    const fd = td && td.objectForKey("file-data");',
      '    const u = fd ? String(ObjC.unwrap(fd.objectForKey("_CFURLString")) || "") : "";',
      '    if (decodeURIComponent(u).replace(/\\/+$/, "").endsWith("/Applications/Antigravity.app")) { hasNative = true; break; }',
      "  }",
      "  let changed = false, inserted = hasNative;",
      "  for (let i = apps.count - 1; i >= 0; i--) {",
      '    const td = apps.objectAtIndex(i).objectForKey("tile-data");',
      '    const fd = td && td.objectForKey("file-data");',
      '    const u = fd ? String(ObjC.unwrap(fd.objectForKey("_CFURLString")) || "") : "";',
      '    const dec = decodeURIComponent(u).replace(/\\/+$/, "");',
      '    if (dec.endsWith("/Applications/Antigravity Gravity.app") || dec.endsWith("/Applications/Antigravity Nebula.app") || dec.endsWith("/Applications/Antigravity Aura.app")) {',
      "      if (inserted) { apps.removeObjectAtIndex(i); changed = true; }",
      "      else {",
      '        const tile = $.NSMutableDictionary.dictionary; tile.setObjectForKey("file-tile", "tile-type");',
      "        const ntd = $.NSMutableDictionary.dictionary, nfd = $.NSMutableDictionary.dictionary;",
      '        nfd.setObjectForKey(nativeUrl, "_CFURLString");',
      '        nfd.setObjectForKey($.NSNumber.numberWithInt(15), "_CFURLStringType");',
      '        ntd.setObjectForKey(nfd, "file-data"); ntd.setObjectForKey("Antigravity", "file-label");',
      '        ntd.setObjectForKey("com.google.antigravity", "bundle-identifier");',
      '        ntd.setObjectForKey($.NSNumber.numberWithInt(41), "file-type");',
      '        ntd.setObjectForKey($.NSNumber.numberWithBool(false), "dock-extra");',
      '        ntd.setObjectForKey($.NSNumber.numberWithBool(false), "is-beta");',
      '        tile.setObjectForKey(ntd, "tile-data"); apps.replaceObjectAtIndexWithObject(i, tile);',
      "        inserted = true; changed = true;",
      "      }",
      "    }",
      "  }",
      '  if (!changed) return "unchanged";',
      "  const out = $.NSPropertyListSerialization.dataWithPropertyListFormatOptionsError(plist, $.NSPropertyListBinaryFormat_v1_0, 0, Ref());",
      '  return (out && out.writeToFileAtomically(outPath, true)) ? "changed" : "error";',
      "}"
    ].join("\n");
    try {
      const res = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxa, tmpPlist, nativeApp], {
        cwd: getSafeExecCwd(),
        encoding: "utf8",
        timeout: 5000,
        stdio: ["ignore", "pipe", "ignore"]
      }).trim();
      if (res === "changed" && fs.existsSync(tmpPlist)) {
        execFileSync("/usr/bin/defaults", ["import", "com.apple.dock", tmpPlist], { cwd: getSafeExecCwd(), timeout: 5000, stdio: "ignore" });
        try { execFileSync("/usr/bin/killall", ["Dock"], { cwd: getSafeExecCwd(), timeout: 3000, stdio: "ignore" }); } catch {}
        return true;
      }
    } catch {} finally {
      try { fs.rmSync(tmpPlist, { force: true }); } catch {}
    }
    return false;
  }

  function findWindowsShortcutsWithCdp() {
    if (process.platform !== "win32") return [];
    const ps = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$wsh = New-Object -ComObject WScript.Shell",
      "$roots = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'), (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar'), [Environment]::GetFolderPath('CommonDesktopDirectory'), (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs'))",
      "foreach ($r in $roots) {",
      "  if ($r -and (Test-Path $r)) {",
      "    Get-ChildItem -Path $r -Filter '*Antigravity*.lnk' -Recurse | ForEach-Object {",
      "      $sc = $wsh.CreateShortcut($_.FullName)",
      "      if (($sc.Arguments -match 'remote-debugging-port') -or ($sc.TargetPath -match 'Antigravity Gravity\\.exe$')) { Write-Output $_.FullName }",
      "    }",
      "  }",
      "}"
    ].join("\n");
    try {
      const encoded = Buffer.from(ps, "utf16le").toString("base64");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-EncodedCommand", encoded],
        { cwd: getSafeExecCwd(), encoding: "utf8", timeout: 3000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
      );
      return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    } catch {
      return [];
    }
  }

  function stripWindowsShortcutCdpArg(lnkPath) {
    if (process.platform !== "win32" || !lnkPath) return false;
    const esc = (s) => String(s || "").replace(/'/g, "''");
    const targetTxt = path.join(os.homedir(), ".gemini", "antigravity", "launcher", "launcher-target.txt");
    const { exePath } = findAntigravityAsarAndExe();
    const savedExe = fs.existsSync(targetTxt) ? String(fs.readFileSync(targetTxt, "utf8") || "").trim() : "";
    const restoreExe = esc(savedExe || exePath || "");
    const ps = [
      "$ErrorActionPreference = 'Stop'",
      `$p = '${esc(lnkPath)}'`,
      "if (Test-Path -LiteralPath $p) {",
      "  $wsh = New-Object -ComObject WScript.Shell",
      "  $sc = $wsh.CreateShortcut($p)",
      "  $dirty = $false",
      "  $next = ($sc.Arguments -replace '(?i)(^|\\s)--remote-debugging-port(=\\S+)?', ' ').Trim()",
      "  if ($next -ne $sc.Arguments) { $sc.Arguments = $next; $dirty = $true }",
      `  if ($sc.TargetPath -match 'Antigravity Gravity\\.exe$' -and '${restoreExe}' -and (Test-Path -LiteralPath '${restoreExe}')) {`,
      `    $sc.TargetPath = '${restoreExe}'`,
      `    $sc.IconLocation = '${restoreExe},0'`,
      `    $sc.WorkingDirectory = Split-Path -Parent '${restoreExe}'`,
      "    $sc.Description = 'Antigravity'",
      "    $dirty = $true",
      "  }",
      "  if ($dirty) { $sc.Save() }",
      "}"
    ].join("\n");
    try {
      const encoded = Buffer.from(ps, "utf16le").toString("base64");
      execFileSync("powershell.exe", ["-NoProfile", "-EncodedCommand", encoded], {
        cwd: getSafeExecCwd(),
        timeout: 3000,
        windowsHide: true,
        stdio: "ignore"
      });
      return true;
    } catch {
      return false;
    }
  }

  function collectUninstallPlan() {
    const home = os.homedir();
    const suiteNames = [
      "gravity-hub",
      "gravity-explorer",
      "gravity-vault",
      "aura-dashboard",
      "nebula-hub",
      "workspace-file-tree",
      "file-launcher"
    ];
    const pluginsRoot = path.join(home, ".gemini", "config", "plugins");
    const pluginDataRoot = path.join(appDataDir, "plugin_data");
    const sidecarDataRoot = path.join(appDataDir, "sidecar_data");

    const items = [];
    const seen = new Set();
    const pushItem = (item) => {
      if (!item || !item.path || seen.has(item.path)) return;
      seen.add(item.path);
      items.push(item);
    };

    for (const name of suiteNames) {
      const pDir = path.join(pluginsRoot, name);
      if (fs.existsSync(pDir)) {
        pushItem({
          category: "plugin",
          label: `扩展目录 (${name})`,
          path: pDir,
          action: "remove",
          kind: "dir"
        });
      }
      const dDir = path.join(pluginDataRoot, name);
      if (fs.existsSync(dDir)) {
        pushItem({
          category: "plugin_data",
          label: `配置与主题数据 (${name})`,
          path: dDir,
          action: "remove",
          kind: "dir"
        });
      }
      const sDir = path.join(sidecarDataRoot, name);
      if (fs.existsSync(sDir)) {
        pushItem({
          category: "sidecar_data",
          label: `Sidecar 运行数据 (${name})`,
          path: sDir,
          action: "remove",
          kind: "dir"
        });
      }
    }

    if (fs.existsSync(dataDir)) {
      const resolvedDataDir = path.resolve(dataDir);
      const isCoreData = resolvedDataDir.includes("gravity-hub") || resolvedDataDir.includes("nebula-hub") || resolvedDataDir.includes("aura-dashboard");
      if (isCoreData && !seen.has(resolvedDataDir)) {
        pushItem({
          category: "plugin_data",
          label: "引力中枢运行数据目录",
          path: resolvedDataDir,
          action: "remove",
          kind: "dir"
        });
      }
    }

    if (fs.existsSync(bootLogFile)) {
      pushItem({
        category: "log",
        label: "引力套件启动日志",
        path: bootLogFile,
        action: "remove",
        kind: "file"
      });
    }

    if (process.platform === "darwin") {
      const launchers = [
        "/Applications/Antigravity Gravity.app",
        path.join(home, "Applications", "Antigravity Gravity.app"),
        "/Applications/Antigravity Nebula.app",
        "/Applications/Antigravity Aura.app"
      ];
      for (const lp of launchers) {
        if (fs.existsSync(lp)) {
          pushItem({
            category: "launcher",
            label: `无侵入 CDP 启动器 (${path.basename(lp)})`,
            path: lp,
            action: "remove",
            kind: "dir"
          });
        }
      }
      const launcherLog = "/tmp/antigravity-gravity-launcher.log";
      if (fs.existsSync(launcherLog)) {
        pushItem({
          category: "log",
          label: "启动器运行日志",
          path: launcherLog,
          action: "remove",
          kind: "file"
        });
      }
    }

    const { asarPath } = findAntigravityAsarAndExe();
    if (asarPath) {
      const bakPath = `${asarPath}.bak`;
      const pendingPath = `${asarPath}.cdp_pending`;
      if (fs.existsSync(bakPath)) {
        pushItem({
          category: "asar",
          label: "还原官方原生 app.asar 备份",
          path: bakPath,
          targetPath: asarPath,
          action: "restore",
          kind: "file"
        });
      }
      if (fs.existsSync(pendingPath)) {
        pushItem({
          category: "asar",
          label: "清除待应用的 CDP 补丁缓存",
          path: pendingPath,
          action: "remove",
          kind: "file"
        });
      }
    }

    if (process.platform === "win32") {
      const winLauncherDir = path.join(home, ".gemini", "antigravity", "launcher");
      if (fs.existsSync(winLauncherDir)) {
        pushItem({
          category: "launcher",
          label: "Windows 引力启动器目录 (Antigravity Gravity.exe)",
          path: winLauncherDir,
          action: "remove",
          kind: "dir"
        });
      }
      for (const lnk of findWindowsShortcutsWithCdp()) {
        pushItem({
          category: "shortcut",
          label: `还原快捷方式至官方 Antigravity (${path.basename(lnk)})`,
          path: lnk,
          action: "strip-cdp-arg",
          kind: "file"
        });
      }
    }

    const removeCount = items.filter((i) => i.action === "remove").length;
    const restoreCount = items.filter((i) => i.action === "restore").length;
    const shortcutCount = items.filter((i) => i.action === "strip-cdp-arg").length;

    return {
      ok: true,
      platform: process.platform,
      items,
      summary: {
        totalCount: items.length,
        removeCount,
        restoreCount,
        shortcutCount
      },
      preservedNotes: [
        "保留官方 Antigravity 应用本体与全部历史对话记录 (conversations/)",
        "保留官方账号配置与登录状态 (app_storage.json)",
        "不触碰非引力套件的第三方扩展（如 swarm 等）"
      ]
    };
  }

  function spawnNativeRelaunchAndCleanup({ delayedRemovePaths = [], restoreAsar = null, relaunchNative = true } = {}) {
    if (process.platform === "darwin") {
      const appPath = fs.existsSync("/Applications/Antigravity.app")
        ? "/Applications/Antigravity.app"
        : path.join(os.homedir(), "Applications", "Antigravity.app");
      const proc = findDarwinAntigravityProcess(appPath);
      const oldPid = proc?.pid || "";
      const lockFile = path.join(os.homedir(), "Library", "Application Support", "Antigravity", "SingletonLock");
      const rmLines = delayedRemovePaths.map((p) => `rm -rf -- ${shellEscapePosix(p)} 2>/dev/null || true`).join("\n");
      const restoreLine = restoreAsar
        ? `mv -f -- ${shellEscapePosix(restoreAsar.bakPath)} ${shellEscapePosix(restoreAsar.asarPath)} 2>/dev/null || true`
        : "";
      const relaunchLine = relaunchNative && fs.existsSync(appPath)
        ? `/usr/bin/open -a ${shellEscapePosix(appPath)}`
        : "";
      const sh = `
sleep 0.8
if [ -n "${oldPid}" ] || /usr/bin/pgrep -x Antigravity >/dev/null 2>&1; then
  /usr/bin/osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  i=0
  while [ "$i" -lt 40 ]; do
    if [ -n "${oldPid}" ] && ! kill -0 "${oldPid}" 2>/dev/null; then break; fi
    if [ -z "${oldPid}" ] && ! /usr/bin/pgrep -x Antigravity >/dev/null 2>&1; then break; fi
    sleep 0.2
    i=$((i + 1))
  done
  if [ -n "${oldPid}" ] && kill -0 "${oldPid}" 2>/dev/null; then
    kill -TERM "${oldPid}" 2>/dev/null || true
    sleep 1
  fi
  j=0
  while [ "$j" -lt 20 ]; do
    [ ! -L ${shellEscapePosix(lockFile)} ] && [ ! -e ${shellEscapePosix(lockFile)} ] && break
    sleep 0.15
    j=$((j + 1))
  done
  sleep 0.6
fi
${rmLines}
${restoreLine}
${relaunchLine}
`;
      const child = spawn("/usr/bin/nohup", ["/bin/sh", "-c", sh], { cwd: getSafeExecCwd(), detached: true, stdio: "ignore" });
      child.unref();
      return true;
    }

    if (process.platform === "win32") {
      const { exePath } = findAntigravityAsarAndExe();
      const escPs = (s) => String(s || "").replace(/'/g, "''");
      const rmBlock = delayedRemovePaths
        .map((p) => `if (Test-Path -LiteralPath '${escPs(p)}') { Remove-Item -LiteralPath '${escPs(p)}' -Recurse -Force -ErrorAction SilentlyContinue }`)
        .join("\n");
      const restoreBlock = restoreAsar
        ? `if (Test-Path -LiteralPath '${escPs(restoreAsar.bakPath)}') { Move-Item -LiteralPath '${escPs(restoreAsar.bakPath)}' -Destination '${escPs(restoreAsar.asarPath)}' -Force -ErrorAction SilentlyContinue }`
        : "";
      const lines = [
        "$ErrorActionPreference = 'SilentlyContinue'",
        "Start-Sleep -Milliseconds 900",
        "$runningPath = (Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Select-Object -First 1).Path",
        `if (-not $runningPath) { $runningPath = '${escPs(exePath)}' }`,
        "Stop-Process -Name Antigravity -ErrorAction SilentlyContinue",
        "Wait-Process -Name Antigravity -Timeout 10 -ErrorAction SilentlyContinue",
        "Start-Sleep -Milliseconds 600",
        restoreBlock,
        rmBlock,
        relaunchNative ? "if ($runningPath -and (Test-Path -LiteralPath $runningPath)) { Start-Process -FilePath $runningPath }" : ""
      ].filter(Boolean).join("\n");
      const encoded = Buffer.from(lines, "utf16le").toString("base64");
      const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
        cwd: getSafeExecCwd(),
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      child.unref();
      return true;
    }

    return false;
  }

  async function executeCompleteUninstall({ confirm = false, dryRun = false, relaunchNative = true } = {}) {
    const plan = collectUninstallPlan();
    if (dryRun) {
      return { ...plan, dryRun: true };
    }
    if (confirm !== true) {
      return { ok: false, error: "需要显式确认 (confirm: true) 才能执行彻底清除" };
    }

    if (typeof disableThemeBeforeUninstall === "function") {
      try { await disableThemeBeforeUninstall(); } catch {}
    }
    try { historyIndex.close(); } catch {}
    if (process.platform === "darwin") {
      try { restoreMacDockToNative(); } catch {}
    }

    const removed = [];
    const restored = [];
    const failed = [];
    const delayedRemovePaths = [];
    let restoreAsar = null;

    for (const item of plan.items) {
      if (item.action === "remove") {
        try {
          fs.rmSync(item.path, { recursive: true, force: true });
          if (fs.existsSync(item.path)) {
            delayedRemovePaths.push(item.path);
          } else {
            removed.push(item.path);
          }
        } catch (err) {
          delayedRemovePaths.push(item.path);
          failed.push({ path: item.path, error: err instanceof Error ? err.message : String(err) });
        }
      } else if (item.action === "restore") {
        try {
          fs.copyFileSync(item.path, item.targetPath);
          try { fs.rmSync(item.path, { force: true }); } catch {}
          restored.push(item.targetPath);
        } catch (err) {
          restoreAsar = { bakPath: item.path, asarPath: item.targetPath };
          failed.push({ path: item.path, error: err instanceof Error ? err.message : String(err) });
        }
      } else if (item.action === "strip-cdp-arg") {
        if (stripWindowsShortcutCdpArg(item.path)) {
          restored.push(item.path);
        } else {
          failed.push({ path: item.path, error: "未能更新快捷方式参数" });
        }
      }
    }

    let relaunchScheduled = false;
    if (relaunchNative || delayedRemovePaths.length > 0 || restoreAsar) {
      relaunchScheduled = spawnNativeRelaunchAndCleanup({
        delayedRemovePaths,
        restoreAsar,
        relaunchNative: Boolean(relaunchNative)
      });
    }

    return {
      ok: true,
      removed,
      restored,
      failed,
      delayedCount: delayedRemovePaths.length + (restoreAsar ? 1 : 0),
      relaunchScheduled,
      message: relaunchScheduled
        ? "已彻底清除引力套件并正在重启为官方原生 Antigravity"
        : "已彻底清除引力套件，手动重新打开官方 Antigravity 即恢复原生界面"
    };
  }

  // 启动带持久化密钥与固定优先端口段的本地 CORS 桥接服务，确保 Sidecar 重启后宿主窗口无需重开即可继续通信
  const bridgeSecretFile = isBridgeTestEnv
    ? path.join(dataDir, "suite-bridge-secret.json")
    : path.join(appDataDir, "plugin_data", "gravity-hub", "suite-bridge-secret.json");
  const bridgeToken = (() => {
    try {
      const existing = readJsonSafe(bridgeSecretFile, null);
      if (existing && typeof existing.token === "string" && /^[0-9a-f]{32,}$/i.test(existing.token)) {
        return existing.token;
      }
    } catch {}
    const generated = crypto.randomBytes(24).toString("hex");
    try {
      fs.mkdirSync(path.dirname(bridgeSecretFile), { recursive: true });
      fs.writeFileSync(bridgeSecretFile, JSON.stringify({ token: generated }, null, 2), { encoding: "utf8", mode: 0o600 });
    } catch {}
    return generated;
  })();
  const bridgeTokenBuf = Buffer.from(bridgeToken, "utf8");
  function isValidBridgeToken(tok) {
    if (typeof tok !== "string" || !tok) return false;
    const incomingBuf = Buffer.from(tok, "utf8");
    if (incomingBuf.length !== bridgeTokenBuf.length) return false;
    return crypto.timingSafeEqual(incomingBuf, bridgeTokenBuf);
  }
  let bridgeOrigin = "";

  const bridgeServer = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Suite-Token");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const tok = req.headers["x-suite-token"];
    if (!isValidBridgeToken(tok)) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
      return;
    }

    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    if (urlObj.pathname === "/api/suite-splash/media" && req.method === "GET") {
      const m = readSplashMedia(urlObj.searchParams.get("id") || "");
      if (!m.ok) {
        res.writeHead(m.status || 404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: m.error || "壁纸文件不存在" }));
        return;
      }
      res.writeHead(200, {
        "Content-Type": m.mime,
        "Cache-Control": "public, max-age=31536000, immutable"
      });
      res.end(m.buffer);
      return;
    }

    let bodyObj = {};
    if (req.method === "POST") {
      const raw = await new Promise((resolve) => {
        let s = "";
        req.on("data", (c) => { if (s.length < 256 * 1024) s += c; });
        req.on("end", () => resolve(s));
      });
      if (raw.trim()) {
        try { bodyObj = JSON.parse(raw); } catch {}
      }
    }

    let result = { ok: false, error: "Not found" };
    let status = 200;
    try {
      if (urlObj.pathname === "/api/launch-cli" && req.method === "GET") {
        const cliPath = resolveAgyCliPath();
        const proxy = detectSystemProxyEnv();
        result = { ok: true, installed: Boolean(cliPath), cliPath, platform: process.platform, proxy };
      } else if (urlObj.pathname === "/api/launch-cli" && req.method === "POST") {
        result = launchAgyCli(bodyObj);
      } else if (urlObj.pathname === "/api/suite-guardrails" && req.method === "GET") {
        result = getGuardrailsState();
      } else if (urlObj.pathname === "/api/suite-guardrails" && req.method === "POST") {
        result = setGuardrailsTier(bodyObj.tier);
      } else if (urlObj.pathname === "/api/suite-update" && req.method === "GET") {
        result = await checkSuiteUpdate({ force: urlObj.searchParams.get("force") === "1" });
      } else if (urlObj.pathname === "/api/suite-update/progress" && req.method === "GET") {
        result = { ok: true, ...getUpdateProgressSnapshot() };
      } else if (urlObj.pathname === "/api/suite-update/action" && req.method === "POST") {
        result = await handleUpdateAction(bodyObj);
      } else if (urlObj.pathname === "/api/suite-quota" && req.method === "GET") {
        result = await getQuotaCacheAsync({ force: urlObj.searchParams.get("refresh") === "1" });
      } else if (urlObj.pathname === "/api/suite-quota" && req.method === "POST") {
        result = updateQuotaCache(bodyObj, {
          now: Number(bodyObj?.now) || undefined,
          agentBusy: typeof bodyObj?.agentBusy === "boolean" ? bodyObj.agentBusy : undefined
        });
      } else if (urlObj.pathname === "/api/suite-quota/sweep" && req.method === "GET") {
        result = getQuotaSweepStatus();
      } else if (urlObj.pathname === "/api/suite-quota/sweep" && req.method === "POST") {
        result =
          bodyObj?.action === "cancel"
            ? cancelQuotaSweep()
            : bodyObj?.action === "dismiss"
            ? dismissQuotaSweepNotice()
            : await startQuotaSweep(bodyObj);
      } else if (urlObj.pathname === "/api/suite-auto-switch" && req.method === "GET") {
        const bParam = urlObj.searchParams.get("busy");
        result = getAutoSwitchState({
          busy: bParam === "1" ? true : (bParam === "0" ? false : undefined)
        });
      } else if (urlObj.pathname === "/api/suite-auto-switch" && req.method === "POST") {
        saveAutoSwitchConfig(bodyObj);
        result = getAutoSwitchState();
      } else if (urlObj.pathname === "/api/suite-auto-switch/resume" && req.method === "GET") {
        result = getAutoResumeStatus({
          liveEmail: urlObj.searchParams.get("email") || ""
        });
      } else if (urlObj.pathname === "/api/suite-auto-switch/resume" && req.method === "POST") {
        result = handleAutoResumeAction(bodyObj);
      } else if (urlObj.pathname === "/api/suite-last-route" && req.method === "GET") {
        result = getLastRouteState();
      } else if (urlObj.pathname === "/api/suite-last-route" && req.method === "POST") {
        result = saveLastRouteState(bodyObj);
      } else if (urlObj.pathname === "/api/suite-auto-compact" && req.method === "GET") {
        result = getAutoCompactState();
      } else if (urlObj.pathname === "/api/suite-auto-compact" && req.method === "POST") {
        result = saveAutoCompactState(bodyObj);
      } else if (urlObj.pathname === "/api/suite-account-prefs" && req.method === "GET") {
        result = getAccountPrefs();
      } else if (urlObj.pathname === "/api/suite-account-prefs" && req.method === "POST") {
        result = saveAccountPrefs(bodyObj);
      } else if (urlObj.pathname === "/api/suite-splash" && req.method === "GET") {
        result = getSplashState();
      } else if (urlObj.pathname === "/api/suite-splash" && req.method === "POST") {
        result = saveSplashConfig(bodyObj);
      } else if (urlObj.pathname === "/api/suite-splash/ack" && req.method === "POST") {
        result = ackSplashEvent(bodyObj.eventId);
      } else if (urlObj.pathname === "/api/suite-tps-monitor" && req.method === "GET") {
        result = getTpsMonitorState();
      } else if (urlObj.pathname === "/api/suite-tps-monitor" && req.method === "POST") {
        result = saveTpsMonitorState(bodyObj);
      } else if (urlObj.pathname === "/api/suite-reload" && req.method === "POST") {
        if (typeof reloadAll === "function") await reloadAll();
        result = { ok: true, reloaded: true };
      } else if (urlObj.pathname === "/api/suite-relaunch-cdp" && req.method === "POST") {
        result = relaunchAntigravityWithCdp();
      } else if (urlObj.pathname === "/api/suite-uninstall/preview" && req.method === "GET") {
        result = collectUninstallPlan();
      } else if (urlObj.pathname === "/api/suite-uninstall" && req.method === "POST") {
        result = await executeCompleteUninstall(bodyObj);
      } else if (urlObj.pathname === "/api/suite-history/prefs" && req.method === "GET") {
        result = getHistoryPrefs();
      } else if (urlObj.pathname === "/api/suite-history/prefs" && req.method === "POST") {
        result = saveHistoryPrefs(bodyObj);
      } else if (urlObj.pathname === "/api/suite-history/overview" && req.method === "GET") {
        result = handleHistoryOverview({
          conversationId: urlObj.searchParams.get("conversationId"),
          limit: urlObj.searchParams.get("limit")
        });
      } else if (urlObj.pathname === "/api/suite-history/search" && req.method === "GET") {
        result = handleHistorySearch({
          conversationId: urlObj.searchParams.get("conversationId"),
          q: urlObj.searchParams.get("q") || "",
          type: urlObj.searchParams.get("type") || "all",
          pinnedOnly: urlObj.searchParams.get("pinnedOnly") === "1",
          scope: urlObj.searchParams.get("scope") || "session",
          limit: urlObj.searchParams.get("limit")
        });
      } else if (urlObj.pathname === "/api/suite-history/turn" && req.method === "GET") {
        const convId = resolveTargetConversationId(urlObj.searchParams.get("conversationId"));
        const turnIndex = Number(urlObj.searchParams.get("turnIndex"));
        result = historyIndex.getTurnDetail({ conversationId: convId, turnIndex });
      } else if (urlObj.pathname === "/api/suite-history/verify" && req.method === "GET") {
        const convId = resolveTargetConversationId(urlObj.searchParams.get("conversationId"));
        const turnIndex = Number(urlObj.searchParams.get("turnIndex"));
        result = historyIndex.verifyTurnFiles({ conversationId: convId, turnIndex });
      } else if (urlObj.pathname === "/api/suite-history/pin" && req.method === "POST") {
        const convId = resolveTargetConversationId(bodyObj.conversationId);
        result = historyIndex.toggleTurnPin({
          conversationId: convId,
          turnIndex: bodyObj.turnIndex,
          customTitle: bodyObj.customTitle,
          note: bodyObj.note,
          pinned: bodyObj.pinned
        });
      } else if (urlObj.pathname === "/api/suite-history/pack" && req.method === "POST") {
        result = handleHistoryPack(bodyObj);
      } else if (urlObj.pathname === "/api/suite-history/sync" && req.method === "POST") {
        result = handleHistorySync(bodyObj);
      } else if (urlObj.pathname === "/api/suite-history/reset" && req.method === "POST") {
        const convId = bodyObj.all ? "" : resolveTargetConversationId(bodyObj.conversationId);
        result = historyIndex.resetIndex(convId);
      } else if (urlObj.pathname === "/api/suite-history/navigate" && req.method === "GET") {
        result = consumePendingHistoryNav(urlObj.searchParams.get("peek") === "1");
      } else if (urlObj.pathname === "/api/suite-history/navigate" && req.method === "POST") {
        result = setPendingHistoryNav(bodyObj);
      } else if (urlObj.pathname === "/api/suite-history/day-sync" && req.method === "GET") {
        result = getHistoryDaySyncState();
      } else if (urlObj.pathname === "/api/suite-history/day-sync" && req.method === "POST") {
        result = updateHistoryDaySyncState(bodyObj);
      } else {
        status = 404;
      }
    } catch (err) {
      status = 500;
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(result));
  });
  bridgeServer.requestTimeout = 0;

  let bridgeClosed = false;
  const bridgeCandidatePorts = isBridgeTestEnv ? [0] : [51989, 51989, 51990, 51991, 51992, 51993, 0];
  const bridgeReadyPromise = (async () => {
    for (let idx = 0; idx < bridgeCandidatePorts.length; idx++) {
      if (bridgeClosed) return null;
      const port = bridgeCandidatePorts[idx];
      const bound = await new Promise((resolve) => {
        const onError = (err) => {
          bridgeServer.removeListener("listening", onListening);
          resolve({ ok: false, code: err?.code || "" });
        };
        const onListening = () => {
          bridgeServer.removeListener("error", onError);
          resolve({ ok: true });
        };
        bridgeServer.once("error", onError);
        bridgeServer.once("listening", onListening);
        try {
          bridgeServer.listen(port, "127.0.0.1");
        } catch (err) {
          bridgeServer.removeListener("error", onError);
          bridgeServer.removeListener("listening", onListening);
          resolve({ ok: false, code: err?.code || "" });
        }
      });
      if (bound.ok) {
        const addr = bridgeServer.address();
        if (addr && typeof addr === "object") {
          bridgeOrigin = `http://127.0.0.1:${addr.port}`;
          appendHubBootLog(`bridge listening on 127.0.0.1:${addr.port} sidecarPort=${process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || ""}`);
        }
        return bridgeOrigin;
      }
      if (idx === 0 && bound.code === "EADDRINUSE") {
        await new Promise((r) => {
          const t = setTimeout(r, 180);
          t.unref?.();
        });
      }
    }
    return null;
  })();

  function parseBody(e) {
    if (!e) return {};
    if (typeof e === "string") {
      try { return JSON.parse(e); } catch { return {}; }
    }
    return typeof e === "object" ? e : {};
  }

  function registerOnOe(Oe, ResponseClass) {
    Oe.api("/api/suite-guardrails", () => getGuardrailsState(), "GET");
    Oe.api("/api/suite-guardrails", (e) => setGuardrailsTier(parseBody(e).tier), "POST");

    Oe.api("/api/launch-cli", () => {
      const cliPath = resolveAgyCliPath();
      const proxy = detectSystemProxyEnv();
      return { ok: true, installed: Boolean(cliPath), cliPath, platform: process.platform, proxy };
    }, "GET");
    Oe.api("/api/launch-cli", (e) => launchAgyCli(parseBody(e)), "POST");

    Oe.api("/api/suite-update", async (e) => await checkSuiteUpdate({ force: e?.force === "1" || e?.force === true }), "GET");
    Oe.api("/api/suite-update/progress", () => ({ ok: true, ...getUpdateProgressSnapshot() }), "GET");
    Oe.api("/api/suite-update/action", async (e) => await handleUpdateAction(parseBody(e)), "POST");

    Oe.api("/api/suite-quota", async (e, req) => {
      const force =
        e?.refresh === "1" ||
        e?.refresh === true ||
        Boolean(req?.url && String(req.url).includes("refresh=1"));
      return await getQuotaCacheAsync({ force });
    }, "GET");
    Oe.api("/api/suite-quota", (e) => {
      const b = parseBody(e);
      return updateQuotaCache(b, {
        now: Number(b?.now) || undefined,
        agentBusy: typeof b?.agentBusy === "boolean" ? b.agentBusy : undefined
      });
    }, "POST");
    Oe.api("/api/suite-quota/sweep", () => getQuotaSweepStatus(), "GET");
    Oe.api("/api/suite-quota/sweep", async (e) => {
      const b = parseBody(e);
      return b?.action === "cancel"
        ? cancelQuotaSweep()
        : b?.action === "dismiss"
        ? dismissQuotaSweepNotice()
        : await startQuotaSweep(b);
    }, "POST");

    Oe.api("/api/suite-auto-switch", (e, req) => {
      const u = String(req?.url || "");
      const busy =
        e?.busy === "1" || e?.busy === true
          ? true
          : e?.busy === "0" || e?.busy === false
          ? false
          : u.includes("busy=1")
          ? true
          : u.includes("busy=0")
          ? false
          : undefined;
      return getAutoSwitchState({
        busy,
        now: Number(e?.now) || undefined
      });
    }, "GET");
    Oe.api("/api/suite-auto-switch", (e) => {
      saveAutoSwitchConfig(parseBody(e));
      return getAutoSwitchState();
    }, "POST");
    Oe.api("/api/suite-auto-switch/resume", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-auto-switch/resume"), "http://127.0.0.1");
      const liveEmail = String(e?.email || u.searchParams.get("email") || "").trim();
      return getAutoResumeStatus({ liveEmail });
    }, "GET");
    Oe.api("/api/suite-auto-switch/resume", (e) => handleAutoResumeAction(parseBody(e)), "POST");

    Oe.api("/api/accounts/oauth/start", async (e) => {
      const b = parseBody(e);
      try {
        return await accountOAuth.startSession({
          openBrowser: b.openBrowser !== false,
          loginHint: typeof b.loginHint === "string" ? b.loginHint : ""
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }, "POST");
    Oe.api("/api/accounts/oauth/status", (e, req) => {
      const u = new URL(String(req?.url || "/api/accounts/oauth/status"), "http://127.0.0.1");
      const sessionId = String(e?.sessionId || u.searchParams.get("sessionId") || "").trim();
      return accountOAuth.getStatus(sessionId);
    }, "GET");
    Oe.api("/api/accounts/oauth/complete", async (e) => {
      const b = parseBody(e);
      try {
        return await accountOAuth.completeManualCallback({
          sessionId: typeof b.sessionId === "string" ? b.sessionId : "",
          callbackUrl: typeof b.callbackUrl === "string" ? b.callbackUrl : ""
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }, "POST");
    Oe.api("/api/accounts/oauth/cancel", (e) => {
      const b = parseBody(e);
      return accountOAuth.cancelSession(typeof b.sessionId === "string" ? b.sessionId : "");
    }, "POST");
    Oe.api("/api/accounts/import-token", async (e) => {
      const b = parseBody(e);
      try {
        return await accountOAuth.importRefreshToken({
          input: typeof b.input === "string" ? b.input : ""
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }, "POST");

    Oe.api("/api/suite-last-route", () => getLastRouteState(), "GET");
    Oe.api("/api/suite-last-route", (e) => saveLastRouteState(parseBody(e)), "POST");
    Oe.api("/api/suite-auto-compact", () => getAutoCompactState(), "GET");
    Oe.api("/api/suite-auto-compact", (e) => saveAutoCompactState(parseBody(e)), "POST");
    Oe.api("/api/suite-account-prefs", () => getAccountPrefs(), "GET");
    Oe.api("/api/suite-account-prefs", (e) => saveAccountPrefs(parseBody(e)), "POST");
    Oe.api("/api/suite-splash", () => getSplashState(), "GET");
    Oe.api("/api/suite-splash", (e) => saveSplashConfig(parseBody(e)), "POST");
    Oe.api("/api/suite-splash/upload", (e) => uploadSplashWallpaper(parseBody(e)), "POST");
    Oe.api("/api/suite-splash/delete", (e) => deleteSplashWallpaper(parseBody(e)?.id), "POST");
    Oe.api("/api/suite-splash/preview", async (e) => await previewSplashAnimation(parseBody(e)), "POST");
    Oe.api("/api/suite-splash/ack", (e) => ackSplashEvent(parseBody(e)?.eventId), "POST");
    Oe.api("/api/suite-splash/media", (e, req) => {
      const id = String(e?.id || (req?.url ? new URL(String(req.url), "http://127.0.0.1").searchParams.get("id") : "") || "");
      const m = readSplashMedia(id);
      if (!m.ok) {
        return new ResponseClass(JSON.stringify({ ok: false, error: m.error || "壁纸文件不存在" }), {
          contentType: "application/json; charset=utf-8",
          status: m.status || 404
        });
      }
      return new ResponseClass(m.buffer, {
        contentType: m.mime,
        status: 200,
        headers: { "Cache-Control": "public, max-age=31536000, immutable" }
      });
    }, "GET");
    Oe.api("/api/suite-tps-monitor", () => getTpsMonitorState(), "GET");
    Oe.api("/api/suite-tps-monitor", (e) => saveTpsMonitorState(parseBody(e)), "POST");
    Oe.api("/api/suite-relaunch-cdp", () => relaunchAntigravityWithCdp(), "POST");
    Oe.api("/api/suite-uninstall/preview", () => collectUninstallPlan(), "GET");
    Oe.api("/api/suite-uninstall", async (e) => await executeCompleteUninstall(parseBody(e)), "POST");

    Oe.api("/api/suite-history/prefs", () => getHistoryPrefs(), "GET");
    Oe.api("/api/suite-history/prefs", (e) => saveHistoryPrefs(parseBody(e)), "POST");
    Oe.api("/api/suite-history/overview", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-history/overview"), "http://127.0.0.1");
      return handleHistoryOverview({
        conversationId: e?.conversationId || u.searchParams.get("conversationId"),
        limit: e?.limit || u.searchParams.get("limit")
      });
    }, "GET");
    Oe.api("/api/suite-history/search", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-history/search"), "http://127.0.0.1");
      return handleHistorySearch({
        conversationId: e?.conversationId || u.searchParams.get("conversationId"),
        q: String(e?.q ?? u.searchParams.get("q") ?? ""),
        type: String(e?.type ?? u.searchParams.get("type") ?? "all"),
        pinnedOnly: e?.pinnedOnly === true || e?.pinnedOnly === "1" || u.searchParams.get("pinnedOnly") === "1",
        scope: String(e?.scope ?? u.searchParams.get("scope") ?? "session"),
        limit: e?.limit || u.searchParams.get("limit")
      });
    }, "GET");
    Oe.api("/api/suite-history/turn", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-history/turn"), "http://127.0.0.1");
      const convId = resolveTargetConversationId(e?.conversationId || u.searchParams.get("conversationId"));
      const turnIndex = Number(e?.turnIndex ?? u.searchParams.get("turnIndex"));
      return historyIndex.getTurnDetail({ conversationId: convId, turnIndex });
    }, "GET");
    Oe.api("/api/suite-history/verify", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-history/verify"), "http://127.0.0.1");
      const convId = resolveTargetConversationId(e?.conversationId || u.searchParams.get("conversationId"));
      const turnIndex = Number(e?.turnIndex ?? u.searchParams.get("turnIndex"));
      return historyIndex.verifyTurnFiles({ conversationId: convId, turnIndex });
    }, "GET");
    Oe.api("/api/suite-history/pin", (e) => {
      const b = parseBody(e);
      const convId = resolveTargetConversationId(b.conversationId);
      return historyIndex.toggleTurnPin({
        conversationId: convId,
        turnIndex: b.turnIndex,
        customTitle: b.customTitle,
        note: b.note,
        pinned: b.pinned
      });
    }, "POST");
    Oe.api("/api/suite-history/pack", (e) => handleHistoryPack(parseBody(e)), "POST");
    Oe.api("/api/suite-history/sync", (e) => handleHistorySync(parseBody(e)), "POST");
    Oe.api("/api/suite-history/reset", (e) => {
      const b = parseBody(e);
      const convId = b.all ? "" : resolveTargetConversationId(b.conversationId);
      return historyIndex.resetIndex(convId);
    }, "POST");
    Oe.api("/api/suite-history/navigate", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-history/navigate"), "http://127.0.0.1");
      const peek = e?.peek === "1" || e?.peek === true || u.searchParams.get("peek") === "1";
      return consumePendingHistoryNav(peek);
    }, "GET");
    Oe.api("/api/suite-history/navigate", (e) => setPendingHistoryNav(parseBody(e)), "POST");
    Oe.api("/api/suite-history/day-sync", () => getHistoryDaySyncState(), "GET");
    Oe.api("/api/suite-history/day-sync", (e) => updateHistoryDaySyncState(parseBody(e)), "POST");

    Oe.api("/api/suite-cloud-db", () => cloudDbSync.getState(), "GET");
    Oe.api("/api/suite-cloud-db", (e) => {
      try {
        return cloudDbSync.saveConfig(parseBody(e));
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }, "POST");
    Oe.api("/api/suite-cloud-db/test", async (e) => await cloudDbSync.testConnection(parseBody(e)), "POST");
    Oe.api("/api/suite-cloud-db/sync", async (e) => await cloudDbSync.syncNow(parseBody(e)), "POST");
    Oe.api("/api/suite-cloud-db/overview", async (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-cloud-db/overview"), "http://127.0.0.1");
      const scope = String(e?.scope || u.searchParams.get("scope") || "merged");
      const refreshMode = String(e?.refresh || u.searchParams.get("refresh") || "");
      if (refreshMode === "1" || refreshMode === "force") {
        await cloudDbSync.syncIfStale({ force: true });
      } else if (refreshMode === "auto") {
        await cloudDbSync.syncIfStale({ maxAgeMs: 45000, force: false });
      }
      return cloudDbSync.getMergedOverview({ scope });
    }, "GET");
    Oe.api("/api/suite-cloud-db/ddl", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-cloud-db/ddl"), "http://127.0.0.1");
      const dialect = String(e?.dialect || u.searchParams.get("dialect") || "mysql");
      return cloudDbSync.getDdl(dialect);
    }, "GET");
    Oe.api("/api/suite-cloud-db/rearm-triggers", async () => await cloudDbSync.rearmTriggers(), "POST");
    Oe.api("/api/suite-cloud-db/lock-secret", (e) => cloudDbSync.manageIntegritySecret(parseBody(e)), "POST");
    Oe.api("/api/suite-cloud-db/remove-machine", async (e) => await cloudDbSync.removeRemoteMachine(parseBody(e)), "POST");
    Oe.api("/api/suite-cloud-db/lock-sql", (e, req) => {
      const u = new URL(String(req?.url || "/api/suite-cloud-db/lock-sql"), "http://127.0.0.1");
      const dialect = String(e?.dialect || u.searchParams.get("dialect") || "mysql");
      return cloudDbSync.getLockIsolationSql(dialect);
    }, "GET");

    Oe.api("/suite-panel-addon.js", () => {
      const src = panelAddonPath && fs.existsSync(panelAddonPath)
        ? fs.readFileSync(panelAddonPath, "utf8")
        : "";
      return new ResponseClass(src, {
        contentType: "application/javascript; charset=utf-8",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate" }
      });
    }, "GET");
  }

  return {
    getBridgeInfo: () => (bridgeOrigin ? { origin: bridgeOrigin, token: bridgeToken } : null),
    getQuotaCache: () => cachedQuota,
    notifySessionActivity,
    waitReady: () => bridgeReadyPromise,
    notifyManualAccountSwitch,
    getSplashBootstrapPayload,
    notifySplashAccountSwitch,
    getSplashState,
    saveSplashConfig,
    uploadSplashWallpaper,
    deleteSplashWallpaper,
    readSplashMedia,
    previewSplashAnimation,
    ackSplashEvent,
    getAuthoritativeActiveEmail,
    waitForLsAccountAdoptionAndReload,
    triggerLsAuthSync,
    startQuotaSweep,
    cancelQuotaSweep,
    dismissQuotaSweepNotice,
    getQuotaSweepStatus,
    isQuotaSweepActive,
    waitQuotaSweepDone,
    getAutoResumeStatus,
    handleAutoResumeAction,
    checkSuiteUpdate,
    registerOnOe,
    closeBridge: () => {
      bridgeClosed = true;
      quotaSweepState.cancelRequested = true;
      clearTimeout(lsInitTimer);
      clearInterval(lsPollTimer);
      clearGuardVerifyTimers();
      if (sessionActivityQuotaTimer) {
        clearTimeout(sessionActivityQuotaTimer);
        sessionActivityQuotaTimer = null;
      }
      if (confirmRecheckTimer) {
        clearTimeout(confirmRecheckTimer);
        confirmRecheckTimer = null;
      }
      if (deferredBusyTimer) {
        clearTimeout(deferredBusyTimer);
        deferredBusyTimer = null;
      }
      try { accountOAuth.dispose(); } catch {}
      try { cloudDbSync.close(); } catch {}
      try { historyIndex.close(); } catch {}
      try { bridgeServer.close(); } catch {}
    }
  };
}
