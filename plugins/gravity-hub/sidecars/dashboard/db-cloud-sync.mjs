import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";

const DEFAULT_TIMEOUT_MS = 12000;
const MAX_LATENCY_SAMPLES_PER_DAY = 36;
const MAX_MERGED_LATENCY_SAMPLES_PER_DAY = 120;
const MAX_CONV_IDS_PER_BUCKET = 200;
const DEFAULT_TABLE_PREFIX = "gh_";

function safeInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function safeFloat(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Number(n.toFixed(6)) : fallback;
}

function sanitizePrefix(prefix) {
  const clean = String(prefix || DEFAULT_TABLE_PREFIX).replace(/[^a-zA-Z0-9_]/g, "");
  if (!clean) return DEFAULT_TABLE_PREFIX;
  return clean.endsWith("_") ? clean : `${clean}_`;
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, obj, mode = undefined) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const text = JSON.stringify(obj, null, 2) + "\n";
  fs.writeFileSync(tmp, text, mode ? { encoding: "utf8", mode } : "utf8");
  fs.renameSync(tmp, filePath);
  if (mode) {
    try { fs.chmodSync(filePath, mode); } catch {}
  }
}

function expandHomePath(p) {
  const s = String(p || "").trim();
  if (s === "~") return os.homedir();
  if (s.startsWith("~/") || s.startsWith("~\\")) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

/**
 * 统一解析用户输入的数据库连接串（支持 MySQL / PostgreSQL / SQLite 文件 / libSQL HTTP）
 */
export function parseDatabaseUrl(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) return null;

  // 1. 直接文件路径（SQLite 共享文件，如 /Volumes/NAS/ag.db, ~/iCloud/ag.db, Z:\ag.db）
  if (
    raw === ":memory:" ||
    raw.startsWith("/") ||
    raw.startsWith("~/") ||
    raw.startsWith("./") ||
    raw.startsWith("../") ||
    /^[a-zA-Z]:[\\/]/.test(raw) ||
    /^\\\\[^\\]+\\/.test(raw) ||
    (!raw.includes("://") && /\.(?:db|sqlite|sqlite3)$/i.test(raw))
  ) {
    const filePath = raw === ":memory:" ? ":memory:" : path.resolve(expandHomePath(raw));
    return {
      dialect: "sqlite",
      raw,
      filePath,
      host: "local-file",
      port: 0,
      database: raw === ":memory:" ? ":memory:" : path.basename(filePath)
    };
  }

  // 2. sqlite:// URI
  if (/^sqlite3?:\/\//i.test(raw)) {
    const rest = raw.replace(/^sqlite3?:\/\//i, "");
    const qIdx = rest.indexOf("?");
    const pathPart = decodeURIComponent(qIdx >= 0 ? rest.slice(0, qIdx) : rest);
    const filePath = pathPart === ":memory:" ? ":memory:" : path.resolve(expandHomePath(pathPart));
    return {
      dialect: "sqlite",
      raw,
      filePath,
      host: "local-file",
      port: 0,
      database: pathPart === ":memory:" ? ":memory:" : path.basename(filePath)
    };
  }

  // 3. libsql:// 或 https://*.turso.io
  if (/^libsql:\/\//i.test(raw) || /^https?:\/\/[^/]*turso\.io/i.test(raw)) {
    const normalized = raw.replace(/^libsql:\/\//i, "https://");
    let u;
    try {
      u = new URL(normalized);
    } catch {
      throw new Error("无效的 libSQL / Turso 连接串格式");
    }
    const authToken =
      u.searchParams.get("authToken") ||
      u.searchParams.get("token") ||
      decodeURIComponent(u.password || "") ||
      "";
    const endpoint = `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")}`;
    return {
      dialect: "libsql",
      raw,
      endpoint,
      authToken,
      host: u.hostname,
      port: Number(u.port) || (u.protocol === "https:" ? 443 : 80),
      database: u.hostname
    };
  }

  // 4. mysql:// / mysqls:// / mariadb://
  if (/^(?:mysqls?|mariadb):\/\//i.test(raw)) {
    const isTlsScheme = /^mysqls:\/\//i.test(raw);
    const parseable = raw.replace(/^(?:mysqls?|mariadb):\/\//i, "http://");
    let u;
    try {
      u = new URL(parseable);
    } catch {
      throw new Error("无效的 MySQL 连接串格式，示例：mysql://user:pass@host:3306/dbname");
    }
    const sslParam = (u.searchParams.get("ssl") || u.searchParams.get("sslmode") || u.searchParams.get("ssl-mode") || "").toLowerCase();
    const ssl = isTlsScheme || ["1", "true", "require", "required", "verify_ca", "verify_identity", "verify-full"].includes(sslParam);
    const rejectUnauthorized = ["verify_ca", "verify_identity", "verify-full"].includes(sslParam);
    const database = decodeURIComponent((u.pathname || "").replace(/^\/+/, ""));
    if (!u.hostname) throw new Error("MySQL 连接串缺少主机地址 (host)");
    if (!database) throw new Error("MySQL 连接串缺少数据库名，示例：mysql://user:pass@host:3306/dbname");
    return {
      dialect: "mysql",
      raw,
      host: u.hostname,
      port: Number(u.port) || 3306,
      user: decodeURIComponent(u.username || "root"),
      password: decodeURIComponent(u.password || ""),
      database,
      ssl,
      rejectUnauthorized
    };
  }

  // 5. postgres:// / postgresql://
  if (/^postgres(?:ql)?:\/\//i.test(raw)) {
    const parseable = raw.replace(/^postgres(?:ql)?:\/\//i, "http://");
    let u;
    try {
      u = new URL(parseable);
    } catch {
      throw new Error("无效的 PostgreSQL 连接串格式，示例：postgresql://user:pass@host:5432/dbname");
    }
    const sslmode = (u.searchParams.get("sslmode") || u.searchParams.get("ssl") || "prefer").toLowerCase();
    const database = decodeURIComponent((u.pathname || "").replace(/^\/+/, "")) || "postgres";
    if (!u.hostname) throw new Error("PostgreSQL 连接串缺少主机地址 (host)");
    return {
      dialect: "postgres",
      raw,
      host: u.hostname,
      port: Number(u.port) || 5432,
      user: decodeURIComponent(u.username || "postgres"),
      password: decodeURIComponent(u.password || ""),
      database,
      sslmode,
      rejectUnauthorized: sslmode === "verify-full" || sslmode === "verify-ca"
    };
  }

  throw new Error("不支持的数据库链接格式，请使用 mysql://、postgresql://、sqlite://、libsql:// 或 .db 文件路径");
}

/**
 * 脱敏展示数据库连接串（严禁在前端或日志中暴露明文密码 / Token）
 */
export function maskDatabaseUrl(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) return "";
  try {
    const parsed = parseDatabaseUrl(raw);
    if (!parsed) return "";
    if (parsed.dialect === "sqlite") {
      return `sqlite://${parsed.filePath}`;
    }
    if (parsed.dialect === "libsql") {
      return `${parsed.endpoint}${parsed.authToken ? "?authToken=••••••" : ""}`;
    }
    const scheme = parsed.dialect === "mysql" ? (parsed.ssl ? "mysqls" : "mysql") : "postgresql";
    const userPart = parsed.user ? `${parsed.user}${parsed.password ? ":••••••" : ""}@` : "";
    return `${scheme}://${userPart}${parsed.host}:${parsed.port}/${parsed.database}`;
  } catch {
    return raw.replace(/:([^:@/\s]+)@/g, ":••••••@").replace(/(authToken|token|password)=([^&\s]+)/gi, "$1=••••••");
  }
}

/**
 * 跨方言防注入字面量编码（字符串全部转为 UTF-8 十六进制，零转义漏洞）
 */
function sqlStr(dialect, value) {
  const s = value === null || value === undefined ? "" : String(value);
  if (!s) return "''";
  const hex = Buffer.from(s, "utf8").toString("hex");
  if (dialect === "mysql") return `CAST(X'${hex}' AS CHAR CHARACTER SET utf8mb4)`;
  if (dialect === "postgres") return `convert_from(decode('${hex}', 'hex'), 'UTF8')`;
  return `CAST(X'${hex}' AS TEXT)`;
}

function sqlJson(dialect, obj) {
  let s = "{}";
  try {
    s = JSON.stringify(obj ?? {});
  } catch {
    s = "{}";
  }
  return sqlStr(dialect, s);
}

function escSqlComment(text) {
  return String(text || "").replace(/'/g, "''");
}

/**
 * 将毫秒时间戳格式化为本地人类可读时间串：YYYY-MM-DD HH:mm:ss
 */
export function formatSqlDateTime(ms = Date.now()) {
  const n = Number(ms);
  const d = Number.isFinite(n) && n > 0 ? new Date(n) : new Date();
  const pad = (v) => String(v).padStart(2, "0");
  const out = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(out) ? out : "1970-01-01 00:00:00";
}

/**
 * 兼容解析数据库中的时间字段（同时支持新版 'YYYY-MM-DD HH:mm:ss' / ISO 字符串与旧版毫秒时间戳整数）
 */
export function parseDbTimestampMs(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) && t > 0 ? Math.round(t) : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }
  const s = String(value).trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  // 本地无时区标准格式：YYYY-MM-DD HH:mm:ss(.SSS)
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (m) {
    const msPart = m[7] ? Number(m[7].slice(0, 3).padEnd(3, "0")) : 0;
    const dt = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
      msPart
    );
    const t = dt.getTime();
    return Number.isFinite(t) && t > 0 ? Math.round(t) : 0;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function sqlDateTimeVal(dialect, ms, useLegacyInt = false) {
  if (useLegacyInt) return String(safeInt(ms));
  const formatted = formatSqlDateTime(ms);
  return `'${formatted}'`;
}

/* ============================================================================
 * 1.5 防篡改 HMAC-SHA256 签名与三方言数据库写锁触发器引擎
 * ============================================================================ */

function canonicalizeJson(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256Hex(text) {
  return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

function hmacSha256Hex(secret, text) {
  return crypto.createHmac("sha256", String(secret || "")).update(String(text ?? ""), "utf8").digest("hex");
}

export function deriveWriteLockToken(secret) {
  const s = String(secret || "").trim();
  if (!s) return "";
  return hmacSha256Hex(s, "ag-db-write-lock-v1").slice(0, 32);
}

export function computeSecretFingerprint(secret) {
  const s = String(secret || "").trim();
  if (!s) return "";
  return sha256Hex(`ag-lock-fp:${s}`).slice(0, 8).toUpperCase();
}

function centiSec(v) {
  return Math.round(safeFloat(v) * 100);
}

export function signMachineRow(secret, m) {
  if (!secret) return "";
  return hmacSha256Hex(
    secret,
    ["M", String(m.machineId || ""), String(m.machineName || ""), String(m.platform || "")].join("|")
  );
}

export function signDailyRow(secret, machineId, r) {
  if (!secret) return "";
  return hmacSha256Hex(
    secret,
    [
      "D",
      String(machineId || ""),
      String(r.statDate || ""),
      safeInt(r.inputTok),
      safeInt(r.outTok),
      safeInt(r.cacheRead),
      safeInt(r.thinkTok),
      safeInt(r.requests),
      safeInt(r.userTurns),
      safeInt(r.effOutTok),
      centiSec(r.effSec),
      centiSec(r.ttftSum),
      safeInt(r.ttftCount),
      centiSec(r.turnDurSum),
      safeInt(r.validTurnCount),
      sha256Hex(canonicalizeJson(r.tpsHist && typeof r.tpsHist === "object" ? r.tpsHist : {})),
      sha256Hex(canonicalizeJson(Array.isArray(r.latencySamples) ? r.latencySamples : []))
    ].join("|")
  );
}

export function signHourlyRow(secret, machineId, r) {
  if (!secret) return "";
  return hmacSha256Hex(
    secret,
    [
      "H",
      String(machineId || ""),
      String(r.hourKey || ""),
      safeInt(r.inputTok),
      safeInt(r.outTok),
      safeInt(r.cacheRead),
      safeInt(r.thinkTok),
      safeInt(r.requests),
      safeInt(r.userTurns),
      safeInt(r.effOutTok),
      centiSec(r.effSec),
      centiSec(r.ttftSum),
      safeInt(r.ttftCount),
      centiSec(r.turnDurSum),
      safeInt(r.validTurnCount),
      sha256Hex(canonicalizeJson(r.tpsHist && typeof r.tpsHist === "object" ? r.tpsHist : {})),
      sha256Hex(canonicalizeJson(r.models && typeof r.models === "object" ? r.models : {}))
    ].join("|")
  );
}

export function signBreakdownRow(secret, machineId, r) {
  if (!secret) return "";
  return hmacSha256Hex(
    secret,
    [
      "B",
      String(machineId || ""),
      String(r.statDate || ""),
      String(r.dimType || ""),
      String(r.dimKey || ""),
      sha256Hex(canonicalizeJson(r.payload && typeof r.payload === "object" ? r.payload : {}))
    ].join("|")
  );
}

export function signMachineSummary(secret, machineId, dailyRows = [], breakdownRows = []) {
  if (!secret) return "";
  let sumIn = 0;
  let sumOut = 0;
  let sumCache = 0;
  let sumThink = 0;
  let sumReq = 0;
  const dParts = [];
  for (const r of dailyRows) {
    sumIn += safeInt(r.inputTok);
    sumOut += safeInt(r.outTok);
    sumCache += safeInt(r.cacheRead);
    sumThink += safeInt(r.thinkTok);
    sumReq += safeInt(r.requests);
    const sig = r.rowSig || signDailyRow(secret, machineId, r);
    dParts.push(`${r.statDate}:${sig}`);
  }
  dParts.sort();

  const bParts = [];
  for (const r of breakdownRows) {
    const sig = r.rowSig || signBreakdownRow(secret, machineId, r);
    bParts.push(`${r.statDate}|${r.dimType}|${r.dimKey}:${sig}`);
  }
  bParts.sort();

  return hmacSha256Hex(
    secret,
    [
      "S",
      String(machineId || ""),
      dailyRows.length,
      sumIn,
      sumOut,
      sumCache,
      sumThink,
      sumReq,
      breakdownRows.length,
      sha256Hex(dParts.join("\n")),
      sha256Hex(bParts.join("\n"))
    ].join("|")
  );
}

/**
 * 严格验签过滤器（仅允许通过 HMAC-SHA256 校验的记录进入图 1 统计，拒收一切外部手改/伪造行并检测外部删行）
 */
export function verifyCloudDatasetIntegrity(dataset, secret, { localMachineId = "" } = {}) {
  const ds = dataset && typeof dataset === "object" ? dataset : {};
  const rawMachines = Array.isArray(ds.machines) ? ds.machines : [];
  const rawDaily = Array.isArray(ds.dailyRows) ? ds.dailyRows : [];
  const rawHourly = Array.isArray(ds.hourlyRows) ? ds.hourlyRows : [];
  const rawBd = Array.isArray(ds.breakdownRows) ? ds.breakdownRows : [];

  if (!secret) {
    return {
      machines: rawMachines,
      dailyRows: rawDaily,
      hourlyRows: rawHourly,
      breakdownRows: rawBd,
      integrity: {
        locked: false,
        verifiedRows: 0,
        rejectedRows: 0,
        tamperedMachines: [],
        deleteDetectedMachines: []
      }
    };
  }

  let verifiedRows = 0;
  let rejectedRows = 0;
  const tamperedMachineIds = new Set();
  const deleteDetectedMachineIds = new Set();
  const machineNameById = new Map();
  const validMachines = [];

  for (const m of rawMachines) {
    if (!m?.machineId) continue;
    machineNameById.set(m.machineId, m.machineName || m.machineId);
    if (localMachineId && m.machineId === localMachineId) {
      validMachines.push(m);
      continue;
    }
    const expected = signMachineRow(secret, m);
    if (m.rowSig && m.rowSig === expected) {
      verifiedRows += 1;
      validMachines.push(m);
    } else {
      rejectedRows += 1;
      tamperedMachineIds.add(m.machineId);
    }
  }

  const validMachineIdSet = new Set(validMachines.map((m) => m.machineId));
  const dailyRows = [];
  for (const r of rawDaily) {
    if (!r?.machineId) continue;
    if (localMachineId && r.machineId === localMachineId) {
      dailyRows.push(r);
      continue;
    }
    if (!validMachineIdSet.has(r.machineId)) {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
      continue;
    }
    const expected = signDailyRow(secret, r.machineId, r);
    if (r.rowSig && r.rowSig === expected) {
      verifiedRows += 1;
      dailyRows.push(r);
    } else {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
    }
  }

  const hourlyRows = [];
  for (const r of rawHourly) {
    if (!r?.machineId) continue;
    if (localMachineId && r.machineId === localMachineId) {
      hourlyRows.push(r);
      continue;
    }
    if (!validMachineIdSet.has(r.machineId)) {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
      continue;
    }
    const expected = signHourlyRow(secret, r.machineId, r);
    if (r.rowSig && r.rowSig === expected) {
      verifiedRows += 1;
      hourlyRows.push(r);
    } else {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
    }
  }

  const breakdownRows = [];
  for (const r of rawBd) {
    if (!r?.machineId) continue;
    if (localMachineId && r.machineId === localMachineId) {
      breakdownRows.push(r);
      continue;
    }
    if (!validMachineIdSet.has(r.machineId)) {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
      continue;
    }
    const expected = signBreakdownRow(secret, r.machineId, r);
    if (r.rowSig && r.rowSig === expected) {
      verifiedRows += 1;
      breakdownRows.push(r);
    } else {
      rejectedRows += 1;
      tamperedMachineIds.add(r.machineId);
    }
  }

  // 设备级全量摘要验签（检出外部手工 DELETE 删行或删明细）
  for (const m of validMachines) {
    if (localMachineId && m.machineId === localMachineId) continue;
    const mDaily = dailyRows.filter((r) => r.machineId === m.machineId);
    const mBd = breakdownRows.filter((r) => r.machineId === m.machineId);
    const expectedSummary = signMachineSummary(secret, m.machineId, mDaily, mBd);
    if (!m.summarySig || m.summarySig !== expectedSummary) {
      deleteDetectedMachineIds.add(m.machineId);
    }
  }

  return {
    machines: validMachines,
    dailyRows,
    hourlyRows,
    breakdownRows,
    integrity: {
      locked: true,
      verifiedRows,
      rejectedRows,
      tamperedMachines: Array.from(tamperedMachineIds).map((id) => machineNameById.get(id) || id),
      deleteDetectedMachines: Array.from(deleteDetectedMachineIds).map((id) => machineNameById.get(id) || id)
    }
  };
}

/**
 * 激活当前数据库连接的引力中枢合法写入会话（配合触发器锁放行引力中枢、拦截外部工具）
 */
async function activateWriteSession(client, dialect, p, writeToken) {
  const tok = String(writeToken || "").replace(/[^a-f0-9]/gi, "");
  if (!tok) return { sqliteLocked: false };
  const d = dialect === "libsql" ? "sqlite" : dialect;
  if (d === "mysql") {
    await client.query(`SET @ag_write_token = '${tok}'`);
    return { sqliteLocked: false };
  }
  if (d === "postgres") {
    await client.query(`SELECT set_config('app.ag_write_token', '${tok}', false)`);
    return { sqliteLocked: false };
  }
  // SQLite / libSQL：若已安装锁表，开启排他写入事务并短暂写入会话令牌
  try {
    const exists = await client.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${p}_write_lock'`);
    if (Array.isArray(exists) && exists.length > 0) {
      if (dialect === "sqlite") {
        try { await client.query("BEGIN IMMEDIATE"); } catch {}
      }
      await client.query(`UPDATE ${p}_write_lock SET unlocked_token = '${tok}' WHERE id = 1`);
      return { sqliteLocked: true, inTxn: dialect === "sqlite" };
    }
  } catch {}
  return { sqliteLocked: false };
}

async function deactivateWriteSession(client, dialect, p, ctx = {}) {
  if (!ctx?.sqliteLocked) return;
  try {
    await client.query(`UPDATE ${p}_write_lock SET unlocked_token = '' WHERE id = 1`);
  } catch {}
  if (ctx.inTxn) {
    try { await client.query("COMMIT"); } catch {
      try { await client.query("ROLLBACK"); } catch {}
    }
  }
}

export async function installWriteLockTriggers(client, dialect, prefix, writeToken) {
  const p = sanitizePrefix(prefix);
  const tok = String(writeToken || "").replace(/[^a-f0-9]/gi, "");
  if (!tok) throw new Error("缺少有效的写锁会话令牌");
  const d = dialect === "libsql" ? "sqlite" : dialect;
  const msg = "Antigravity Write Lock: 仅允许通过引力中枢写入或移除统计数据";

  if (d === "mysql") {
    const ops = [
      ["bi", "BEFORE INSERT"],
      ["bu", "BEFORE UPDATE"],
      ["bd", "BEFORE DELETE"]
    ];
    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tbl = `${p}${spec.suffix}`;
      for (const [code, timing] of ops) {
        const trg = `trg_${tbl}_${code}`;
        await client.query(`DROP TRIGGER IF EXISTS ${trg}`);
        await client.query(
          `CREATE TRIGGER ${trg} ${timing} ON ${tbl} FOR EACH ROW ` +
          `BEGIN IF IFNULL(@ag_write_token, '') <> '${tok}' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${msg}'; END IF; END`
        );
      }
    }
    return { ok: true, triggerCount: CLOUD_SCHEMA_SPEC.length * 3 };
  }

  if (d === "postgres") {
    const fn = `${p}enforce_write_lock`;
    await client.query(
      `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$\n` +
      `BEGIN\n` +
      `  IF COALESCE(current_setting('app.ag_write_token', true), '') <> '${tok}' THEN\n` +
      `    RAISE EXCEPTION '${msg}';\n` +
      `  END IF;\n` +
      `  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;\n` +
      `  RETURN NEW;\n` +
      `END;\n` +
      `$$ LANGUAGE plpgsql`
    );
    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tbl = `${p}${spec.suffix}`;
      const trg = `trg_${tbl}_write_lock`;
      await client.query(`DROP TRIGGER IF EXISTS ${trg} ON ${tbl}`);
      await client.query(
        `CREATE TRIGGER ${trg} BEFORE INSERT OR UPDATE OR DELETE ON ${tbl} FOR EACH ROW EXECUTE FUNCTION ${fn}()`
      );
    }
    return { ok: true, triggerCount: CLOUD_SCHEMA_SPEC.length };
  }

  // SQLite / libSQL：创建锁表 + 12 个行级 BEFORE 触发器
  const lockTbl = `${p}_write_lock`;
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${lockTbl} (id INTEGER PRIMARY KEY CHECK (id = 1), unlocked_token TEXT NOT NULL DEFAULT '')`
  );
  await client.query(`INSERT OR IGNORE INTO ${lockTbl} (id, unlocked_token) VALUES (1, '')`);
  await client.query(`UPDATE ${lockTbl} SET unlocked_token = '' WHERE id = 1`);

  const ops = [
    ["bi", "BEFORE INSERT"],
    ["bu", "BEFORE UPDATE"],
    ["bd", "BEFORE DELETE"]
  ];
  for (const spec of CLOUD_SCHEMA_SPEC) {
    const tbl = `${p}${spec.suffix}`;
    for (const [code, timing] of ops) {
      const trg = `trg_${tbl}_${code}`;
      await client.query(`DROP TRIGGER IF EXISTS ${trg}`);
      await client.query(
        `CREATE TRIGGER ${trg} ${timing} ON ${tbl} ` +
        `WHEN COALESCE((SELECT unlocked_token FROM ${lockTbl} WHERE id = 1), '') != '${tok}' ` +
        `BEGIN SELECT RAISE(ABORT, '${msg}'); END`
      );
    }
  }
  return { ok: true, triggerCount: CLOUD_SCHEMA_SPEC.length * 3 };
}

export async function dropWriteLockTriggers(client, dialect, prefix) {
  const p = sanitizePrefix(prefix);
  const d = dialect === "libsql" ? "sqlite" : dialect;
  if (d === "mysql" || d === "sqlite") {
    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tbl = `${p}${spec.suffix}`;
      for (const code of ["bi", "bu", "bd"]) {
        try { await client.query(`DROP TRIGGER IF EXISTS trg_${tbl}_${code}`); } catch {}
      }
    }
    if (d === "sqlite") {
      try { await client.query(`DROP TABLE IF EXISTS ${p}_write_lock`); } catch {}
    }
    return { ok: true };
  }
  if (d === "postgres") {
    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tbl = `${p}${spec.suffix}`;
      try { await client.query(`DROP TRIGGER IF EXISTS trg_${tbl}_write_lock ON ${tbl}`); } catch {}
    }
    try { await client.query(`DROP FUNCTION IF EXISTS ${p}enforce_write_lock()`); } catch {}
  }
  return { ok: true };
}

/**
 * 生成数据库账号权限隔离 SQL（给外部查看工具只读权限、给引力中枢最小同步权限）
 */
export function getDbPrivilegeIsolationSql(dialect = "mysql", prefix = DEFAULT_TABLE_PREFIX) {
  const p = sanitizePrefix(prefix);
  const d = dialect === "libsql" ? "sqlite" : dialect;
  const tables = CLOUD_SCHEMA_SPEC.map((s) => `${p}${s.suffix}`);

  if (d === "postgres") {
    return [
      "-- ============================================================================",
      "-- PostgreSQL 账号最小权限隔离模板（建议由管理员执行一次）",
      "-- 1) ag_readonly：供 Navicat / DataGrip / DBeaver 日常查询，彻底禁止写入/删改",
      "-- 2) ag_sync：专供 Antigravity 引力中枢同步（请替换强密码后使用）",
      "-- ============================================================================",
      "",
      "CREATE ROLE ag_readonly LOGIN PASSWORD '请替换为只读查询强密码';",
      `GRANT SELECT ON ${tables.join(", ")} TO ag_readonly;`,
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ${tables.join(", ")} FROM ag_readonly;`,
      "",
      "CREATE ROLE ag_sync LOGIN PASSWORD '请替换为引力中枢专用强密码';",
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ${tables.join(", ")} TO ag_sync;`,
      ""
    ].join("\n");
  }

  if (d === "sqlite") {
    return [
      "-- SQLite / libSQL 文件级防篡改提示：",
      "-- 1) 引力中枢开启「防篡改写锁」后，已自动在库内挂载 12 个 BEFORE INSERT/UPDATE/DELETE 触发器；",
      "-- 2) 任何外部 SQLite 浏览器直接增/删/改都会触发 ABORT 报错拦截；",
      "-- 3) 即使强行删掉触发器篡改数据，引力中枢图 1 验签也会直接拒收并弹出篡改告警。",
      ""
    ].join("\n");
  }

  return [
    "-- ============================================================================",
    "-- MariaDB / MySQL 账号最小权限隔离模板（请把 app_db 与密码替换为你的实际值）",
    "-- 1) ag_readonly：供 Navicat / DataGrip / DBeaver 日常查表，彻底无法新增/修改/删除",
    "-- 2) ag_sync：专供 Antigravity 引力中枢同步（无 DROP/TRIGGER 权限，无法绕过写锁）",
    "-- ============================================================================",
    "",
    "-- 1. 创建数据库管理工具专用【只读账号】",
    "CREATE USER IF NOT EXISTS 'ag_readonly'@'%' IDENTIFIED BY '请替换为只读查询强密码';",
    "GRANT SELECT ON app_db.* TO 'ag_readonly'@'%';",
    "",
    "-- 2. 创建引力中枢专用【最小权限同步账号】（先用 root 点一次「封存并开启防篡改锁」建好触发器，再换此账号）",
    "CREATE USER IF NOT EXISTS 'ag_sync'@'%' IDENTIFIED BY '请替换为引力中枢专用强密码';",
    ...tables.map((t) => `GRANT SELECT, INSERT, UPDATE, DELETE ON app_db.${t} TO 'ag_sync'@'%';`),
    "",
    "FLUSH PRIVILEGES;",
    "",
    "-- 3. （可选进阶）在安全组或账号层限制 root 仅允许本机 localhost 登录，日常查表改用 ag_readonly 即可！",
    ""
  ].join("\n");
}

/**
 * 四张同步表的统一结构元数据（Single Source of Truth：驱动 MySQL / PostgreSQL / SQLite 建表、注释与旧表平滑升级）
 */
const CLOUD_SCHEMA_SPEC = [
  {
    suffix: "machines",
    comment: "引力中枢-多设备同步节点表",
    timeCols: ["last_sync_at", "updated_at"],
    primaryKey: ["machine_id"],
    columns: [
      {
        name: "machine_id",
        mysql: "VARCHAR(64) NOT NULL",
        postgres: "VARCHAR(64) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "设备唯一标识ID（主键）"
      },
      {
        name: "machine_name",
        mysql: "VARCHAR(128) NOT NULL",
        postgres: "VARCHAR(128) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "设备显示名称（用于多机贡献区分）"
      },
      {
        name: "platform",
        mysql: "VARCHAR(32) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(32) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "操作系统平台（darwin/win32/linux）"
      },
      {
        name: "app_version",
        mysql: "VARCHAR(32) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(32) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "引力中枢客户端版本号"
      },
      {
        name: "last_sync_at",
        mysql: "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
        postgres: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "最近同步时间（YYYY-MM-DD HH:mm:ss）"
      },
      {
        name: "updated_at",
        mysql: "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
        postgres: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "记录最后更新时间（YYYY-MM-DD HH:mm:ss）"
      },
      {
        name: "row_sig",
        mysql: "VARCHAR(64) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(64) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "防篡改HMAC-SHA256行签名"
      },
      {
        name: "summary_sig",
        mysql: "VARCHAR(64) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(64) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "设备全量摘要防删改签名"
      }
    ]
  },
  {
    suffix: "daily_totals",
    comment: "引力中枢-按日聚合算力与Token消耗表",
    timeCols: ["updated_at"],
    primaryKey: ["machine_id", "stat_date"],
    columns: [
      {
        name: "machine_id",
        mysql: "VARCHAR(64) NOT NULL",
        postgres: "VARCHAR(64) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "设备唯一标识ID"
      },
      {
        name: "stat_date",
        mysql: "VARCHAR(16) NOT NULL",
        postgres: "VARCHAR(16) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "统计日期（YYYY-MM-DD）"
      },
      {
        name: "input_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "输入Token总数（不含缓存命中）"
      },
      {
        name: "out_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "输出Token总数"
      },
      {
        name: "cache_read",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "提示词缓存命中Token总数"
      },
      {
        name: "think_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "深度思考推理Token总数"
      },
      {
        name: "requests",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "模型API请求总次数"
      },
      {
        name: "user_turns",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "用户提问对话轮数"
      },
      {
        name: "eff_out_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "有效计速输出Token数（用于计算TPS）"
      },
      {
        name: "eff_sec",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "有效生成总耗时（秒）"
      },
      {
        name: "ttft_sum",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "首字延迟TTFT累计耗时（秒）"
      },
      {
        name: "ttft_count",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "有效首字延迟采样次数"
      },
      {
        name: "turn_dur_sum",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "单轮对话响应累计耗时（秒）"
      },
      {
        name: "valid_turn_count",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "有效单轮耗时采样次数"
      },
      {
        name: "tps_hist_json",
        mysql: "MEDIUMTEXT NOT NULL",
        postgres: "TEXT NOT NULL DEFAULT '{}'",
        sqlite: "TEXT NOT NULL DEFAULT '{}'",
        comment: "输出速率TPS区间分布直方图（JSON）"
      },
      {
        name: "latency_samples_json",
        mysql: "MEDIUMTEXT NOT NULL",
        postgres: "TEXT NOT NULL DEFAULT '[]'",
        sqlite: "TEXT NOT NULL DEFAULT '[]'",
        comment: "延迟与速率散点采样明细（JSON）"
      },
      {
        name: "updated_at",
        mysql: "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
        postgres: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "记录最后更新时间（YYYY-MM-DD HH:mm:ss）"
      },
      {
        name: "row_sig",
        mysql: "VARCHAR(64) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(64) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "防篡改HMAC-SHA256行签名"
      }
    ]
  },
  {
    suffix: "hourly_totals",
    comment: "引力中枢-按小时聚合算力与Token消耗表",
    timeCols: ["updated_at"],
    primaryKey: ["machine_id", "hour_key"],
    columns: [
      {
        name: "machine_id",
        mysql: "VARCHAR(64) NOT NULL",
        postgres: "VARCHAR(64) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "设备唯一标识ID"
      },
      {
        name: "hour_key",
        mysql: "VARCHAR(24) NOT NULL",
        postgres: "VARCHAR(24) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "统计小时分桶键（YYYY-MM-DD HH:00）"
      },
      {
        name: "input_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时输入Token总数"
      },
      {
        name: "out_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时输出Token总数"
      },
      {
        name: "cache_read",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时缓存命中Token总数"
      },
      {
        name: "think_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时深度思考Token总数"
      },
      {
        name: "requests",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时模型API请求次数"
      },
      {
        name: "user_turns",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时用户对话轮数"
      },
      {
        name: "eff_out_tok",
        mysql: "BIGINT NOT NULL DEFAULT 0",
        postgres: "BIGINT NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时有效计速输出Token数"
      },
      {
        name: "eff_sec",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "该小时有效生成总耗时（秒）"
      },
      {
        name: "ttft_sum",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "该小时首字延迟TTFT累计耗时（秒）"
      },
      {
        name: "ttft_count",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时有效首字延迟采样次数"
      },
      {
        name: "turn_dur_sum",
        mysql: "DOUBLE NOT NULL DEFAULT 0",
        postgres: "DOUBLE PRECISION NOT NULL DEFAULT 0",
        sqlite: "REAL NOT NULL DEFAULT 0",
        comment: "该小时单轮响应累计耗时（秒）"
      },
      {
        name: "valid_turn_count",
        mysql: "INT NOT NULL DEFAULT 0",
        postgres: "INTEGER NOT NULL DEFAULT 0",
        sqlite: "INTEGER NOT NULL DEFAULT 0",
        comment: "该小时有效单轮耗时采样次数"
      },
      {
        name: "tps_hist_json",
        mysql: "MEDIUMTEXT NOT NULL",
        postgres: "TEXT NOT NULL DEFAULT '{}'",
        sqlite: "TEXT NOT NULL DEFAULT '{}'",
        comment: "该小时输出速率TPS分布直方图（JSON）"
      },
      {
        name: "models_json",
        mysql: "MEDIUMTEXT NOT NULL",
        postgres: "TEXT NOT NULL DEFAULT '{}'",
        sqlite: "TEXT NOT NULL DEFAULT '{}'",
        comment: "该小时各模型分项Token与速率统计（JSON）"
      },
      {
        name: "updated_at",
        mysql: "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
        postgres: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "记录最后更新时间（YYYY-MM-DD HH:mm:ss）"
      },
      {
        name: "row_sig",
        mysql: "VARCHAR(64) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(64) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "防篡改HMAC-SHA256行签名"
      }
    ]
  },
  {
    suffix: "daily_breakdowns",
    comment: "引力中枢-按日多维度（模型/项目/账号/工具）消耗明细表",
    timeCols: ["updated_at"],
    primaryKey: ["machine_id", "stat_date", "dim_type", "dim_key"],
    columns: [
      {
        name: "machine_id",
        mysql: "VARCHAR(64) NOT NULL",
        postgres: "VARCHAR(64) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "设备唯一标识ID"
      },
      {
        name: "stat_date",
        mysql: "VARCHAR(16) NOT NULL",
        postgres: "VARCHAR(16) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "统计日期（YYYY-MM-DD）"
      },
      {
        name: "dim_type",
        mysql: "VARCHAR(16) NOT NULL",
        postgres: "VARCHAR(16) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "统计维度类型（model/project/account/tool）"
      },
      {
        name: "dim_key",
        mysql: "VARCHAR(190) NOT NULL",
        postgres: "VARCHAR(190) NOT NULL",
        sqlite: "TEXT NOT NULL",
        comment: "维度键值（模型ID/项目名/账号邮箱/工具名）"
      },
      {
        name: "payload_json",
        mysql: "MEDIUMTEXT NOT NULL",
        postgres: "TEXT NOT NULL DEFAULT '{}'",
        sqlite: "TEXT NOT NULL DEFAULT '{}'",
        comment: "该维度当日聚合明细数据（JSON）"
      },
      {
        name: "updated_at",
        mysql: "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
        postgres: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "记录最后更新时间（YYYY-MM-DD HH:mm:ss）"
      },
      {
        name: "row_sig",
        mysql: "VARCHAR(64) NOT NULL DEFAULT ''",
        postgres: "VARCHAR(64) NOT NULL DEFAULT ''",
        sqlite: "TEXT NOT NULL DEFAULT ''",
        comment: "防篡改HMAC-SHA256行签名"
      }
    ]
  }
];

function buildCreateTableStatements(dialect, p) {
  if (dialect === "mysql") {
    return CLOUD_SCHEMA_SPEC.map((spec) => {
      const tableName = `${p}${spec.suffix}`;
      const lines = spec.columns.map(
        (col) => `  ${col.name} ${col.mysql} COMMENT '${escSqlComment(col.comment)}',`
      );
      lines.push(`  PRIMARY KEY (${spec.primaryKey.join(", ")})`);
      return `CREATE TABLE IF NOT EXISTS ${tableName} (\n${lines.join("\n")}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='${escSqlComment(spec.comment)}'`;
    });
  }

  if (dialect === "postgres") {
    return CLOUD_SCHEMA_SPEC.map((spec) => {
      const tableName = `${p}${spec.suffix}`;
      const lines = spec.columns.map((col) => `  ${col.name} ${col.postgres},`);
      lines.push(`  PRIMARY KEY (${spec.primaryKey.join(", ")})`);
      return `CREATE TABLE IF NOT EXISTS ${tableName} (\n${lines.join("\n")}\n)`;
    });
  }

  // SQLite / libSQL：在 CREATE TABLE 内附带标准 SQL 行级中文注释（可执行且便于查阅）
  return CLOUD_SCHEMA_SPEC.map((spec) => {
    const tableName = `${p}${spec.suffix}`;
    const lines = spec.columns.map(
      (col) => `  ${col.name} ${col.sqlite}, -- ${col.comment}`
    );
    lines.push(`  PRIMARY KEY (${spec.primaryKey.join(", ")})`);
    return `-- ${spec.comment}\nCREATE TABLE IF NOT EXISTS ${tableName} (\n${lines.join("\n")}\n)`;
  });
}

function buildPostgresCommentStatements(p) {
  const stmts = [];
  for (const spec of CLOUD_SCHEMA_SPEC) {
    const tableName = `${p}${spec.suffix}`;
    stmts.push(`COMMENT ON TABLE ${tableName} IS '${escSqlComment(spec.comment)}'`);
    for (const col of spec.columns) {
      stmts.push(`COMMENT ON COLUMN ${tableName}.${col.name} IS '${escSqlComment(col.comment)}'`);
    }
  }
  return stmts;
}

/**
 * 生成三方言建表 DDL（含完整中文表注释与字段注释，供自动初始化与前端复制）
 */
export function getSchemaStatements(dialect = "mysql", prefix = DEFAULT_TABLE_PREFIX) {
  const p = sanitizePrefix(prefix);
  const d = dialect === "libsql" ? "sqlite" : dialect;
  const createStmts = buildCreateTableStatements(d, p);
  if (d === "postgres") {
    return [...createStmts, ...buildPostgresCommentStatements(p)];
  }
  return createStmts;
}

export function getSchemaDdl(dialect = "mysql", prefix = DEFAULT_TABLE_PREFIX) {
  const p = sanitizePrefix(prefix);
  const d = dialect === "libsql" ? "sqlite" : dialect;
  if (d === "postgres") {
    const blocks = [];
    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tableName = `${p}${spec.suffix}`;
      const colLines = spec.columns.map((col) => `  ${col.name} ${col.postgres},`);
      colLines.push(`  PRIMARY KEY (${spec.primaryKey.join(", ")})`);
      const createSql = `CREATE TABLE IF NOT EXISTS ${tableName} (\n${colLines.join("\n")}\n);`;
      const commentLines = [
        `COMMENT ON TABLE ${tableName} IS '${escSqlComment(spec.comment)}';`,
        ...spec.columns.map(
          (col) => `COMMENT ON COLUMN ${tableName}.${col.name} IS '${escSqlComment(col.comment)}';`
        )
      ];
      blocks.push(`${createSql}\n${commentLines.join("\n")}`);
    }
    return blocks.join("\n\n") + "\n";
  }
  return getSchemaStatements(d, p).map((s) => `${s.trim()};`).join("\n\n") + "\n";
}

/**
 * 幂等建表 + 历史旧表无损平滑升级：
 * 1. 自动补齐 MySQL / MariaDB / PostgreSQL 缺失的表注释与字段注释
 * 2. 自动将早期版本的 BIGINT / INTEGER 毫秒时间戳列无损升级为可读 DATETIME / TIMESTAMP / TEXT（YYYY-MM-DD HH:mm:ss）
 * 3. 若旧库账号无 ALTER 权限导致列类型无法升级，优雅记录 legacyIntTimeTables 以防破坏同步
 */
async function ensureCloudSchema(client, dialect, prefix = DEFAULT_TABLE_PREFIX, { ensureComments = false } = {}) {
  const p = sanitizePrefix(prefix);
  const d = dialect === "libsql" ? "sqlite" : dialect;
  const legacyIntTimeTables = new Set();

  // 1. 幂等建表（新表一步到位自带 DATETIME/TIMESTAMP/TEXT 与完整注释）
  for (const ddl of buildCreateTableStatements(d, p)) {
    await client.query(ddl);
  }

  const nowStr = formatSqlDateTime(Date.now());
  const tzOffsetSec = -new Date().getTimezoneOffset() * 60;
  const tableListSql = CLOUD_SCHEMA_SPEC.map((s) => `'${p}${s.suffix}'`).join(", ");

  if (d === "mysql") {
    let metaRows = [];
    try {
      metaRows = await client.query(
        `SELECT t.TABLE_NAME AS table_name, t.TABLE_COMMENT AS table_comment, c.COLUMN_NAME AS column_name, c.DATA_TYPE AS data_type, c.COLUMN_COMMENT AS column_comment ` +
        `FROM information_schema.TABLES t ` +
        `JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME ` +
        `WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME IN (${tableListSql})`
      );
    } catch {
      metaRows = [];
    }
    if (!Array.isArray(metaRows) || metaRows.length === 0) {
      return { legacyIntTimeTables };
    }

    const byTable = new Map();
    for (const row of metaRows) {
      const tName = String(row.table_name ?? row.TABLE_NAME ?? "").toLowerCase();
      const cName = String(row.column_name ?? row.COLUMN_NAME ?? "").toLowerCase();
      if (!tName || !cName) continue;
      if (!byTable.has(tName)) {
        byTable.set(tName, {
          tableComment: String(row.table_comment ?? row.TABLE_COMMENT ?? "").trim(),
          cols: new Map()
        });
      }
      byTable.get(tName).cols.set(cName, {
        dataType: String(row.data_type ?? row.DATA_TYPE ?? "").toLowerCase(),
        comment: String(row.column_comment ?? row.COLUMN_COMMENT ?? "").trim()
      });
    }

    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tableName = `${p}${spec.suffix}`;
      const info = byTable.get(tableName.toLowerCase());
      if (!info) continue;

      const intTimeCols = spec.timeCols.filter((c) => {
        const dt = info.cols.get(c)?.dataType || "";
        return dt === "bigint" || dt === "int" || dt === "integer";
      });

      const colsNeedModify = new Set(intTimeCols);
      const colsNeedAdd = [];
      for (const col of spec.columns) {
        const colInfo = info.cols.get(col.name);
        if (!colInfo) {
          if (col.name === "row_sig" || col.name === "summary_sig") {
            colsNeedAdd.push(col);
          }
        } else if (!colInfo.comment) {
          colsNeedModify.add(col.name);
        }
      }
      const needTableComment = !info.tableComment;
      if (intTimeCols.length === 0 && colsNeedModify.size === 0 && colsNeedAdd.length === 0 && !needTableComment) {
        continue;
      }

      try {
        if (intTimeCols.length > 0) {
          // Step A: 先将整数时间列拓宽为 VARCHAR(32)，避免 strict mode 直接转 DATETIME 报错
          const toVarchar = intTimeCols.map((c) => `MODIFY COLUMN ${c} VARCHAR(32) NOT NULL DEFAULT ''`).join(", ");
          await client.query(`ALTER TABLE ${tableName} ${toVarchar}`);

          // Step B: 将历史 11+ 位毫秒时间戳无损转换为本地 YYYY-MM-DD HH:mm:ss
          const setClauses = intTimeCols.map(
            (c) =>
              `${c} = CASE ` +
              `WHEN ${c} REGEXP '^[0-9]{11,}$' THEN DATE_FORMAT(DATE_ADD('1970-01-01 00:00:00', INTERVAL (FLOOR(CAST(${c} AS UNSIGNED) / 1000) + (${tzOffsetSec})) SECOND), '%Y-%m-%d %H:%i:%s') ` +
              `WHEN ${c} REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(${c}, 19) ` +
              `ELSE '${nowStr}' END`
          ).join(", ");
          await client.query(`UPDATE ${tableName} SET ${setClauses}`);
        }

        // Step C: 一次性应用 DATETIME 类型 + 新增缺失签名列 + 表注释 + 全部缺失的字段注释
        const alterParts = [];
        if (needTableComment) {
          alterParts.push(`COMMENT='${escSqlComment(spec.comment)}'`);
        }
        for (const col of colsNeedAdd) {
          alterParts.push(`ADD COLUMN ${col.name} ${col.mysql} COMMENT '${escSqlComment(col.comment)}'`);
        }
        for (const col of spec.columns) {
          if (colsNeedModify.has(col.name)) {
            alterParts.push(`MODIFY COLUMN ${col.name} ${col.mysql} COMMENT '${escSqlComment(col.comment)}'`);
          }
        }
        if (alterParts.length > 0) {
          await client.query(`ALTER TABLE ${tableName} ${alterParts.join(", ")}`);
        }
      } catch (e) {
        if (intTimeCols.length > 0) {
          legacyIntTimeTables.add(spec.suffix);
        }
        if (ensureComments) throw e;
      }
    }
    return { legacyIntTimeTables };
  }

  if (d === "postgres") {
    let migratedAny = false;
    let colRows = [];
    try {
      colRows = await client.query(
        `SELECT table_name, column_name, data_type FROM information_schema.columns ` +
        `WHERE table_schema = current_schema() AND table_name IN (${tableListSql})`
      );
    } catch {
      colRows = [];
    }

    const pgIntByTable = new Map();
    const pgColsByTable = new Map();
    for (const r of Array.isArray(colRows) ? colRows : []) {
      const tName = String(r.table_name || "").toLowerCase();
      const cName = String(r.column_name || "").toLowerCase();
      const dt = String(r.data_type || "").toLowerCase();
      if (!pgColsByTable.has(tName)) pgColsByTable.set(tName, new Set());
      pgColsByTable.get(tName).add(cName);
      if ((cName === "last_sync_at" || cName === "updated_at") && (dt === "bigint" || dt === "integer")) {
        if (!pgIntByTable.has(tName)) pgIntByTable.set(tName, []);
        pgIntByTable.get(tName).push(cName);
      }
    }

    for (const spec of CLOUD_SCHEMA_SPEC) {
      const tableName = `${p}${spec.suffix}`;
      const existingCols = pgColsByTable.get(tableName.toLowerCase());
      if (existingCols && existingCols.size > 0) {
        for (const col of spec.columns) {
          if ((col.name === "row_sig" || col.name === "summary_sig") && !existingCols.has(col.name)) {
            try {
              await client.query(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${col.name} ${col.postgres}`);
              migratedAny = true;
            } catch (e) {
              if (ensureComments) throw e;
            }
          }
        }
      }
      const intCols = pgIntByTable.get(tableName.toLowerCase()) || [];
      if (intCols.length === 0) continue;
      try {
        const clauses = [];
        for (const c of intCols) {
          clauses.push(
            `ALTER COLUMN ${c} DROP DEFAULT`,
            `ALTER COLUMN ${c} TYPE TIMESTAMP WITHOUT TIME ZONE USING (` +
              `CASE WHEN ${c} > 100000000000 ` +
              `THEN TIMESTAMP '1970-01-01 00:00:00' + (((${c} / 1000) + (${tzOffsetSec})) * INTERVAL '1 second') ` +
              `ELSE TIMESTAMP '${nowStr}' END` +
            `)`,
            `ALTER COLUMN ${c} SET DEFAULT CURRENT_TIMESTAMP`
          );
        }
        await client.query(`ALTER TABLE ${tableName} ${clauses.join(", ")}`);
        migratedAny = true;
      } catch (e) {
        legacyIntTimeTables.add(spec.suffix);
        if (ensureComments) throw e;
      }
    }

    let needComments = ensureComments || migratedAny;
    if (!needComments) {
      try {
        const descRows = await client.query(
          `SELECT c.relname AS table_name, obj_description(c.oid, 'pg_class') AS table_comment ` +
          `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace ` +
          `WHERE n.nspname = current_schema() AND c.relname IN (${tableListSql})`
        );
        if (Array.isArray(descRows) && descRows.length > 0) {
          const commented = descRows.filter((r) => String(r.table_comment || "").trim()).length;
          if (commented < CLOUD_SCHEMA_SPEC.length) needComments = true;
        }
      } catch {}
    }

    if (needComments) {
      for (const cStmt of buildPostgresCommentStatements(p)) {
        await client.query(cStmt);
      }
    }
    return { legacyIntTimeTables };
  }

  // SQLite / libSQL：无损补齐签名列 + 将历史 INTEGER 毫秒时间戳平滑转为可读 YYYY-MM-DD HH:mm:ss
  for (const spec of CLOUD_SCHEMA_SPEC) {
    const tableName = `${p}${spec.suffix}`;
    try {
      const colsInfo = await client.query(`PRAGMA table_info(${tableName})`);
      const existing = new Set((Array.isArray(colsInfo) ? colsInfo : []).map((c) => String(c.name || "").toLowerCase()));
      for (const col of spec.columns) {
        if ((col.name === "row_sig" || col.name === "summary_sig") && !existing.has(col.name)) {
          await client.query(`ALTER TABLE ${tableName} ADD COLUMN ${col.name} ${col.sqlite}`);
        }
      }
    } catch {}
    const setClauses = spec.timeCols.map(
      (c) =>
        `${c} = CASE ` +
        `WHEN typeof(${c}) = 'integer' AND ${c} > 100000000000 THEN datetime(CAST(${c} AS INTEGER) / 1000 + (${tzOffsetSec}), 'unixepoch') ` +
        `WHEN typeof(${c}) = 'integer' THEN '${nowStr}' ` +
        `ELSE ${c} END`
    ).join(", ");
    const whereClause = spec.timeCols.map((c) => `typeof(${c}) = 'integer'`).join(" OR ");
    try {
      await client.query(`UPDATE ${tableName} SET ${setClauses} WHERE ${whereClause}`);
    } catch {}
  }

  return { legacyIntTimeTables };
}

/* ============================================================================
 * 底层缓冲读写辅助（纯 Node.js，零外部依赖）
 * ============================================================================ */

class SocketReader {
  constructor(socket, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.closed = false;
    this.error = null;

    this._onData = (chunk) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
      this._flush();
    };
    this._onErr = (err) => {
      this.error = err || new Error("数据库连接异常断开");
      this._flush();
    };
    this._onClose = () => {
      this.closed = true;
      this._flush();
    };
    socket.on("data", this._onData);
    socket.on("error", this._onErr);
    socket.on("close", this._onClose);
  }

  replaceSocket(newSocket) {
    this.detach();
    this.socket = newSocket;
    this.closed = false;
    this.error = null;
    newSocket.on("data", this._onData);
    newSocket.on("error", this._onErr);
    newSocket.on("close", this._onClose);
  }

  detach() {
    if (!this.socket) return;
    this.socket.off("data", this._onData);
    this.socket.off("error", this._onErr);
    this.socket.off("close", this._onClose);
  }

  _flush() {
    while (this.waiters.length > 0) {
      const w = this.waiters[0];
      if (this.buf.length >= w.n) {
        this.waiters.shift();
        clearTimeout(w.timer);
        const out = this.buf.subarray(0, w.n);
        this.buf = this.buf.subarray(w.n);
        w.resolve(out);
      } else if (this.error) {
        this.waiters.shift();
        clearTimeout(w.timer);
        w.reject(this.error);
      } else if (this.closed) {
        this.waiters.shift();
        clearTimeout(w.timer);
        w.reject(new Error("数据库连接已提前关闭"));
      } else {
        break;
      }
    }
  }

  readExact(n, timeoutMs = this.timeoutMs) {
    if (n <= 0) return Promise.resolve(Buffer.alloc(0));
    if (this.buf.length >= n) {
      const out = this.buf.subarray(0, n);
      this.buf = this.buf.subarray(n);
      return Promise.resolve(out);
    }
    if (this.error) return Promise.reject(this.error);
    if (this.closed) return Promise.reject(new Error("数据库连接已关闭"));
    return new Promise((resolve, reject) => {
      const w = {
        n,
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(w);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error(`数据库响应超时 (${timeoutMs}ms)`));
        }, timeoutMs)
      };
      this.waiters.push(w);
    });
  }
}

function connectTcp(host, port, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`连接 ${host}:${port} 超时 (${timeoutMs}ms)`));
    }, timeoutMs);
    sock.once("connect", () => {
      clearTimeout(timer);
      sock.setNoDelay(true);
      resolve(sock);
    });
    sock.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function upgradeTls(socket, host, rejectUnauthorized = false, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({
      socket,
      servername: net.isIP(host) ? undefined : host,
      rejectUnauthorized
    });
    const timer = setTimeout(() => {
      tlsSock.destroy();
      reject(new Error(`TLS 握手超时 (${timeoutMs}ms)`));
    }, timeoutMs);
    tlsSock.once("secureConnect", () => {
      clearTimeout(timer);
      resolve(tlsSock);
    });
    tlsSock.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function writeAll(socket, buf) {
  return new Promise((resolve, reject) => {
    socket.write(buf, (err) => (err ? reject(err) : resolve()));
  });
}

function xorBuffers(a, b) {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i % b.length];
  }
  return out;
}

/* ============================================================================
 * 1. 纯 Node.js MySQL Protocol v10 客户端（支持 MySQL 5.7 / 8.0 / 8.4 / MariaDB）
 * ============================================================================ */

const MYSQL_CLIENT_LONG_PASSWORD = 0x00000001;
const MYSQL_CLIENT_LONG_FLAG = 0x00000004;
const MYSQL_CLIENT_CONNECT_WITH_DB = 0x00000008;
const MYSQL_CLIENT_PROTOCOL_41 = 0x00000200;
const MYSQL_CLIENT_SSL = 0x00000800;
const MYSQL_CLIENT_TRANSACTIONS = 0x00002000;
const MYSQL_CLIENT_SECURE_CONNECTION = 0x00008000;
const MYSQL_CLIENT_PLUGIN_AUTH = 0x00080000;
const MYSQL_CLIENT_DEPRECATE_EOF = 0x01000000;

function readNullStr(buf, offset) {
  const end = buf.indexOf(0x00, offset);
  if (end < 0) return { str: buf.subarray(offset).toString("utf8"), next: buf.length };
  return { str: buf.subarray(offset, end).toString("utf8"), next: end + 1 };
}

function readLenEncInt(buf, offset) {
  const first = buf[offset];
  if (first < 0xfb) return { val: first, next: offset + 1 };
  if (first === 0xfb) return { val: null, next: offset + 1 };
  if (first === 0xfc) return { val: buf.readUInt16LE(offset + 1), next: offset + 3 };
  if (first === 0xfd) return { val: buf.readUIntLE(offset + 1, 3), next: offset + 4 };
  if (first === 0xfe) {
    const big = buf.readBigUInt64LE(offset + 1);
    return { val: Number(big), next: offset + 9 };
  }
  return { val: 0, next: offset + 1 };
}

function mysqlNativeAuth(password, scramble) {
  if (!password) return Buffer.alloc(0);
  const s1 = crypto.createHash("sha1").update(Buffer.from(password, "utf8")).digest();
  const s2 = crypto.createHash("sha1").update(s1).digest();
  const s3 = crypto.createHash("sha1").update(Buffer.concat([scramble.subarray(0, 20), s2])).digest();
  return xorBuffers(s1, s3);
}

function mysqlCachingSha2Auth(password, scramble) {
  if (!password) return Buffer.alloc(0);
  const s1 = crypto.createHash("sha256").update(Buffer.from(password, "utf8")).digest();
  const s2 = crypto.createHash("sha256").update(s1).digest();
  const s3 = crypto.createHash("sha256").update(Buffer.concat([s2, scramble.subarray(0, 20)])).digest();
  return xorBuffers(s1, s3);
}

function parseMysqlError(payload) {
  const code = payload.length >= 3 ? payload.readUInt16LE(1) : 0;
  let off = 3;
  let sqlState = "";
  if (payload.length > 3 && payload[3] === 0x23) {
    sqlState = payload.subarray(4, 9).toString("ascii");
    off = 9;
  }
  const msg = payload.subarray(off).toString("utf8");
  return new Error(`MySQL Error ${code}${sqlState ? ` (${sqlState})` : ""}: ${msg}`);
}

class PureMysqlClient {
  constructor(cfg, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.cfg = cfg;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.reader = null;
    this.serverVersion = "";
    this.deprecateEof = false;
  }

  async _readPacket() {
    const chunks = [];
    let seqId = 0;
    while (true) {
      const hdr = await this.reader.readExact(4, this.timeoutMs);
      const len = hdr[0] | (hdr[1] << 8) | (hdr[2] << 16);
      seqId = hdr[3];
      const payload = len > 0 ? await this.reader.readExact(len, this.timeoutMs) : Buffer.alloc(0);
      chunks.push(payload);
      if (len < 0xffffff) break;
    }
    return { seqId, payload: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks) };
  }

  async _writePacket(payload, seqId) {
    let offset = 0;
    let seq = seqId & 0xff;
    do {
      const sliceLen = Math.min(0xffffff, payload.length - offset);
      const hdr = Buffer.alloc(4);
      hdr[0] = sliceLen & 0xff;
      hdr[1] = (sliceLen >> 8) & 0xff;
      hdr[2] = (sliceLen >> 16) & 0xff;
      hdr[3] = seq;
      await writeAll(this.socket, Buffer.concat([hdr, payload.subarray(offset, offset + sliceLen)]));
      offset += sliceLen;
      seq = (seq + 1) & 0xff;
      if (sliceLen === 0xffffff && offset === payload.length) {
        const emptyHdr = Buffer.from([0, 0, 0, seq]);
        await writeAll(this.socket, emptyHdr);
        seq = (seq + 1) & 0xff;
      }
    } while (offset < payload.length);
    return seq;
  }

  async connect() {
    this.socket = await connectTcp(this.cfg.host, this.cfg.port, this.timeoutMs);
    this.reader = new SocketReader(this.socket, this.timeoutMs);

    const hs = await this._readPacket();
    const p = hs.payload;
    if (p[0] === 0xff) throw parseMysqlError(p);
    if (p[0] !== 10) throw new Error(`不支持的 MySQL 协议版本: ${p[0]}`);

    let off = 1;
    const ver = readNullStr(p, off);
    this.serverVersion = ver.str;
    off = ver.next;
    off += 4; // connection id
    const authPart1 = p.subarray(off, off + 8);
    off += 8;
    off += 1; // filler
    const capLow = p.readUInt16LE(off);
    off += 2;
    let capHigh = 0;
    let authLen = 0;
    let authPart2 = Buffer.alloc(0);
    let authPlugin = "mysql_native_password";
    if (off + 5 <= p.length) {
      off += 1; // charset
      off += 2; // status flags
      capHigh = p.readUInt16LE(off);
      off += 2;
      authLen = p[off] || 0;
      off += 1;
      off += 10; // reserved
      const part2Len = Math.max(13, authLen - 8);
      if (off + part2Len <= p.length) {
        authPart2 = p.subarray(off, off + part2Len);
        const nul = authPart2.indexOf(0x00);
        if (nul >= 0) authPart2 = authPart2.subarray(0, nul);
        off += part2Len;
      }
      if (off < p.length) {
        authPlugin = readNullStr(p, off).str || "mysql_native_password";
      }
    }
    const serverCaps = (capHigh << 16) | capLow;
    const scramble = Buffer.concat([authPart1, authPart2]);
    this.deprecateEof = Boolean(serverCaps & MYSQL_CLIENT_DEPRECATE_EOF);

    let clientFlags =
      MYSQL_CLIENT_LONG_PASSWORD |
      MYSQL_CLIENT_LONG_FLAG |
      MYSQL_CLIENT_PROTOCOL_41 |
      MYSQL_CLIENT_TRANSACTIONS |
      MYSQL_CLIENT_SECURE_CONNECTION |
      MYSQL_CLIENT_PLUGIN_AUTH;
    if (this.cfg.database) clientFlags |= MYSQL_CLIENT_CONNECT_WITH_DB;
    if (this.deprecateEof) clientFlags |= MYSQL_CLIENT_DEPRECATE_EOF;

    let nextSeq = (hs.seqId + 1) & 0xff;
    let usingTls = false;
    if (this.cfg.ssl) {
      if (!(serverCaps & MYSQL_CLIENT_SSL)) {
        throw new Error("目标 MySQL 服务器未启用 SSL/TLS");
      }
      clientFlags |= MYSQL_CLIENT_SSL;
      const sslReq = Buffer.alloc(32);
      sslReq.writeUInt32LE(clientFlags >>> 0, 0);
      sslReq.writeUInt32LE(0x01000000, 4);
      sslReq[8] = 45; // utf8mb4_general_ci
      nextSeq = await this._writePacket(sslReq, nextSeq);
      const tlsSock = await upgradeTls(this.socket, this.cfg.host, Boolean(this.cfg.rejectUnauthorized), this.timeoutMs);
      this.socket = tlsSock;
      this.reader.replaceSocket(tlsSock);
      usingTls = true;
    }

    const computeAuth = (pluginName, nonce) => {
      if (pluginName === "caching_sha2_password") return mysqlCachingSha2Auth(this.cfg.password, nonce);
      return mysqlNativeAuth(this.cfg.password, nonce);
    };

    const authResp = computeAuth(authPlugin, scramble);
    const fixed = Buffer.alloc(32);
    fixed.writeUInt32LE(clientFlags >>> 0, 0);
    fixed.writeUInt32LE(0x01000000, 4);
    fixed[8] = 45; // utf8mb4
    const parts = [
      fixed,
      Buffer.from(this.cfg.user || "root", "utf8"),
      Buffer.from([0x00]),
      Buffer.from([authResp.length]),
      authResp
    ];
    if (this.cfg.database) {
      parts.push(Buffer.from(this.cfg.database, "utf8"), Buffer.from([0x00]));
    }
    parts.push(Buffer.from(authPlugin, "utf8"), Buffer.from([0x00]));
    nextSeq = await this._writePacket(Buffer.concat(parts), nextSeq);

    // 认证循环（兼容 AuthSwitchRequest + caching_sha2_password 快速/RSA 完整认证）
    let activePlugin = authPlugin;
    let activeScramble = scramble;
    for (let step = 0; step < 6; step++) {
      const pkt = await this._readPacket();
      const b = pkt.payload;
      if (b[0] === 0x00) return this;
      if (b[0] === 0xff) throw parseMysqlError(b);
      if (b[0] === 0xfe) {
        // AuthSwitchRequest
        const sw = readNullStr(b, 1);
        activePlugin = sw.str || "mysql_native_password";
        let swData = b.subarray(sw.next);
        const nul = swData.indexOf(0x00);
        if (nul >= 0) swData = swData.subarray(0, nul);
        activeScramble = swData;
        const resp = computeAuth(activePlugin, activeScramble);
        nextSeq = await this._writePacket(resp, (pkt.seqId + 1) & 0xff);
        continue;
      }
      if (b[0] === 0x01 && activePlugin === "caching_sha2_password") {
        const status = b[1];
        if (status === 0x03) {
          // Fast auth succeeded, next packet is OK
          continue;
        }
        if (status === 0x04) {
          const pwdNull = Buffer.concat([Buffer.from(this.cfg.password || "", "utf8"), Buffer.from([0x00])]);
          if (usingTls) {
            nextSeq = await this._writePacket(pwdNull, (pkt.seqId + 1) & 0xff);
            continue;
          }
          // 请求服务器 RSA 公钥
          nextSeq = await this._writePacket(Buffer.from([0x02]), (pkt.seqId + 1) & 0xff);
          const keyPkt = await this._readPacket();
          if (keyPkt.payload[0] === 0xff) throw parseMysqlError(keyPkt.payload);
          const pem = keyPkt.payload.subarray(1).toString("utf8");
          const xored = xorBuffers(pwdNull, activeScramble.subarray(0, 20));
          const encrypted = crypto.publicEncrypt(
            { key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
            xored
          );
          nextSeq = await this._writePacket(encrypted, (keyPkt.seqId + 1) & 0xff);
          continue;
        }
      }
      throw new Error(`MySQL 认证遇到未预期响应字节: 0x${b[0].toString(16)}`);
    }
    throw new Error("MySQL 认证超过最大交互轮次");
  }

  async query(sql) {
    const payload = Buffer.concat([Buffer.from([0x03]), Buffer.from(sql, "utf8")]);
    await this._writePacket(payload, 0);
    const first = await this._readPacket();
    const p = first.payload;
    if (p[0] === 0xff) throw parseMysqlError(p);
    if (p[0] === 0x00) return [];

    const colCount = readLenEncInt(p, 0).val || 0;
    const cols = [];
    for (let i = 0; i < colCount; i++) {
      const colPkt = await this._readPacket();
      const cp = colPkt.payload;
      let off = 0;
      for (let f = 0; f < 5; f++) {
        const l = readLenEncInt(cp, off);
        off = l.next + (l.val || 0);
        if (f === 4) {
          const nameStart = l.next;
          cols.push(cp.subarray(nameStart, off).toString("utf8"));
        }
      }
    }
    if (!this.deprecateEof) {
      const eof = await this._readPacket();
      if (eof.payload[0] === 0xff) throw parseMysqlError(eof.payload);
    }

    const rows = [];
    while (true) {
      const rowPkt = await this._readPacket();
      const rp = rowPkt.payload;
      if (rp[0] === 0xff) throw parseMysqlError(rp);
      if (rp[0] === 0xfe && rp.length < 9) break;
      const row = {};
      let off = 0;
      for (let c = 0; c < cols.length; c++) {
        if (rp[off] === 0xfb) {
          row[cols[c]] = null;
          off += 1;
        } else {
          const l = readLenEncInt(rp, off);
          const end = l.next + (l.val || 0);
          row[cols[c]] = rp.subarray(l.next, end).toString("utf8");
          off = end;
        }
      }
      rows.push(row);
    }
    return rows;
  }

  async close() {
    if (!this.socket) return;
    try {
      await this._writePacket(Buffer.from([0x01]), 0);
    } catch {}
    try { this.reader?.detach(); } catch {}
    try { this.socket.destroy(); } catch {}
    this.socket = null;
  }
}

/* ============================================================================
 * 2. 纯 Node.js PostgreSQL Protocol v3.0 客户端（支持 MD5 & SCRAM-SHA-256 & TLS）
 * ============================================================================ */

function parsePgError(payload) {
  const fields = {};
  let off = 0;
  while (off < payload.length && payload[off] !== 0) {
    const code = String.fromCharCode(payload[off]);
    const nul = payload.indexOf(0x00, off + 1);
    const val = payload.subarray(off + 1, nul >= 0 ? nul : payload.length).toString("utf8");
    fields[code] = val;
    off = nul >= 0 ? nul + 1 : payload.length;
  }
  return new Error(`PostgreSQL Error${fields.C ? ` (${fields.C})` : ""}: ${fields.M || "未知错误"}`);
}

function buildPgMessage(typeChar, bodyBuf) {
  const out = Buffer.alloc(5 + bodyBuf.length);
  out[0] = typeChar.charCodeAt(0);
  out.writeInt32BE(4 + bodyBuf.length, 1);
  bodyBuf.copy(out, 5);
  return out;
}

class PurePostgresClient {
  constructor(cfg, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.cfg = cfg;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.reader = null;
    this.serverVersion = "";
  }

  async _readMsg() {
    const hdr = await this.reader.readExact(5, this.timeoutMs);
    const type = String.fromCharCode(hdr[0]);
    const len = hdr.readInt32BE(1) - 4;
    const payload = len > 0 ? await this.reader.readExact(len, this.timeoutMs) : Buffer.alloc(0);
    return { type, payload };
  }

  async connect() {
    this.socket = await connectTcp(this.cfg.host, this.cfg.port, this.timeoutMs);
    this.reader = new SocketReader(this.socket, this.timeoutMs);

    const sslmode = this.cfg.sslmode || "prefer";
    if (sslmode !== "disable") {
      const sslReq = Buffer.alloc(8);
      sslReq.writeInt32BE(8, 0);
      sslReq.writeInt32BE(80877103, 4);
      await writeAll(this.socket, sslReq);
      const ans = await this.reader.readExact(1, this.timeoutMs);
      const code = String.fromCharCode(ans[0]);
      if (code === "S") {
        const tlsSock = await upgradeTls(this.socket, this.cfg.host, Boolean(this.cfg.rejectUnauthorized), this.timeoutMs);
        this.socket = tlsSock;
        this.reader.replaceSocket(tlsSock);
      } else if (["require", "verify-ca", "verify-full"].includes(sslmode)) {
        throw new Error("PostgreSQL 服务器不支持 SSL/TLS 连接");
      }
    }

    const params = [
      "user", this.cfg.user || "postgres",
      "database", this.cfg.database || "postgres",
      "client_encoding", "UTF8"
    ];
    const bodyParts = [Buffer.alloc(4)];
    bodyParts[0].writeInt32BE(196608, 0); // Protocol v3.0
    for (const part of params) {
      bodyParts.push(Buffer.from(part, "utf8"), Buffer.from([0x00]));
    }
    bodyParts.push(Buffer.from([0x00]));
    const startupBody = Buffer.concat(bodyParts);
    const startup = Buffer.alloc(4 + startupBody.length);
    startup.writeInt32BE(4 + startupBody.length, 0);
    startupBody.copy(startup, 4);
    await writeAll(this.socket, startup);

    let scramState = null;
    while (true) {
      const msg = await this._readMsg();
      if (msg.type === "E") throw parsePgError(msg.payload);
      if (msg.type === "S") {
        // ParameterStatus
        const k = readNullStr(msg.payload, 0);
        const v = readNullStr(msg.payload, k.next);
        if (k.str === "server_version") this.serverVersion = v.str;
        continue;
      }
      if (msg.type === "K" || msg.type === "N") continue;
      if (msg.type === "Z") return this;
      if (msg.type === "R") {
        const authType = msg.payload.readInt32BE(0);
        if (authType === 0) continue; // AuthenticationOk
        if (authType === 3) {
          const body = Buffer.concat([Buffer.from(this.cfg.password || "", "utf8"), Buffer.from([0x00])]);
          await writeAll(this.socket, buildPgMessage("p", body));
          continue;
        }
        if (authType === 5) {
          const salt = msg.payload.subarray(4, 8);
          const inner = crypto.createHash("md5").update(Buffer.from(`${this.cfg.password || ""}${this.cfg.user || ""}`, "utf8")).digest("hex");
          const outer = crypto.createHash("md5").update(Buffer.concat([Buffer.from(inner, "utf8"), salt])).digest("hex");
          const body = Buffer.concat([Buffer.from(`md5${outer}`, "utf8"), Buffer.from([0x00])]);
          await writeAll(this.socket, buildPgMessage("p", body));
          continue;
        }
        if (authType === 10) {
          // AuthenticationSASL
          const mechs = [];
          let off = 4;
          while (off < msg.payload.length && msg.payload[off] !== 0) {
            const s = readNullStr(msg.payload, off);
            if (s.str) mechs.push(s.str);
            off = s.next;
          }
          if (!mechs.includes("SCRAM-SHA-256")) {
            throw new Error(`不支持的 PostgreSQL SASL 认证机制: ${mechs.join(", ")}`);
          }
          const clientNonce = crypto.randomBytes(18).toString("base64");
          const clientFirstBare = `n=,r=${clientNonce}`;
          const clientFirst = `n,,${clientFirstBare}`;
          scramState = { clientNonce, clientFirstBare };
          const mechBuf = Buffer.from("SCRAM-SHA-256\0", "utf8");
          const firstBuf = Buffer.from(clientFirst, "utf8");
          const lenBuf = Buffer.alloc(4);
          lenBuf.writeInt32BE(firstBuf.length, 0);
          await writeAll(this.socket, buildPgMessage("p", Buffer.concat([mechBuf, lenBuf, firstBuf])));
          continue;
        }
        if (authType === 11 && scramState) {
          // AuthenticationSASLContinue
          const serverFirst = msg.payload.subarray(4).toString("utf8");
          const kv = Object.fromEntries(serverFirst.split(",").map((part) => {
            const eq = part.indexOf("=");
            return [part.slice(0, eq), part.slice(eq + 1)];
          }));
          const serverNonce = kv.r || "";
          if (!serverNonce.startsWith(scramState.clientNonce)) {
            throw new Error("SCRAM-SHA-256 服务端 nonce 校验失败");
          }
          const salt = Buffer.from(kv.s || "", "base64");
          const iterations = parseInt(kv.i || "4096", 10);
          const saltedPassword = crypto.pbkdf2Sync(Buffer.from(this.cfg.password || "", "utf8"), salt, iterations, 32, "sha256");
          const clientKey = crypto.createHmac("sha256", saltedPassword).update("Client Key").digest();
          const storedKey = crypto.createHash("sha256").update(clientKey).digest();
          const clientFinalWithoutProof = `c=biws,r=${serverNonce}`;
          const authMessage = `${scramState.clientFirstBare},${serverFirst},${clientFinalWithoutProof}`;
          const clientSignature = crypto.createHmac("sha256", storedKey).update(authMessage, "utf8").digest();
          const clientProof = xorBuffers(clientKey, clientSignature).toString("base64");
          const serverKey = crypto.createHmac("sha256", saltedPassword).update("Server Key").digest();
          scramState.expectedServerSig = crypto.createHmac("sha256", serverKey).update(authMessage, "utf8").digest("base64");
          const clientFinal = `${clientFinalWithoutProof},p=${clientProof}`;
          await writeAll(this.socket, buildPgMessage("p", Buffer.from(clientFinal, "utf8")));
          continue;
        }
        if (authType === 12 && scramState) {
          // AuthenticationSASLFinal
          const serverFinal = msg.payload.subarray(4).toString("utf8");
          const m = serverFinal.match(/(?:^|,)v=([^,]+)/);
          if (m && scramState.expectedServerSig && m[1] !== scramState.expectedServerSig) {
            throw new Error("SCRAM-SHA-256 服务端签名校验失败");
          }
          continue;
        }
        throw new Error(`不支持的 PostgreSQL 认证类型: ${authType}`);
      }
    }
  }

  async query(sql) {
    const body = Buffer.concat([Buffer.from(sql, "utf8"), Buffer.from([0x00])]);
    await writeAll(this.socket, buildPgMessage("Q", body));
    let cols = [];
    const rows = [];
    let queryErr = null;
    while (true) {
      const msg = await this._readMsg();
      if (msg.type === "E") {
        queryErr = parsePgError(msg.payload);
      } else if (msg.type === "T") {
        const count = msg.payload.readInt16BE(0);
        cols = [];
        let off = 2;
        for (let i = 0; i < count; i++) {
          const n = readNullStr(msg.payload, off);
          cols.push(n.str);
          off = n.next + 18;
        }
      } else if (msg.type === "D") {
        const count = msg.payload.readInt16BE(0);
        const row = {};
        let off = 2;
        for (let i = 0; i < count; i++) {
          const len = msg.payload.readInt32BE(off);
          off += 4;
          if (len < 0) {
            row[cols[i]] = null;
          } else {
            row[cols[i]] = msg.payload.subarray(off, off + len).toString("utf8");
            off += len;
          }
        }
        rows.push(row);
      } else if (msg.type === "Z") {
        if (queryErr) throw queryErr;
        return rows;
      }
    }
  }

  async close() {
    if (!this.socket) return;
    try {
      await writeAll(this.socket, buildPgMessage("X", Buffer.alloc(0)));
    } catch {}
    try { this.reader?.detach(); } catch {}
    try { this.socket.destroy(); } catch {}
    this.socket = null;
  }
}

/* ============================================================================
 * 3. SQLite（Node 22+ 内置 node:sqlite）与 libSQL HTTP 驱动
 * ============================================================================ */

class BuiltinSqliteClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.db = null;
    this.serverVersion = `node:sqlite (${process.version})`;
  }

  async connect() {
    const mod = await import("node:sqlite");
    const DatabaseSync = mod.DatabaseSync;
    if (this.cfg.filePath !== ":memory:") {
      fs.mkdirSync(path.dirname(this.cfg.filePath), { recursive: true });
    }
    this.db = new DatabaseSync(this.cfg.filePath);
    try {
      this.db.exec("PRAGMA busy_timeout = 5000;");
    } catch {}
    const vRow = this.db.prepare("SELECT sqlite_version() AS v").get();
    if (vRow?.v) this.serverVersion = `SQLite ${vRow.v}`;
    return this;
  }

  async query(sql) {
    const trimmed = String(sql || "").trim();
    if (/^(?:SELECT|PRAGMA|WITH)\b/i.test(trimmed)) {
      const rows = this.db.prepare(trimmed).all();
      return rows.map((r) => ({ ...r }));
    }
    this.db.exec(trimmed);
    return [];
  }

  async close() {
    if (!this.db) return;
    try { this.db.close(); } catch {}
    this.db = null;
  }
}

class LibSqlHttpClient {
  constructor(cfg, timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.cfg = cfg;
    this.timeoutMs = timeoutMs;
    this.serverVersion = "libSQL HTTP";
  }

  async connect() {
    await this.query("SELECT 1 AS ok");
    return this;
  }

  async query(sql) {
    const headers = { "Content-Type": "application/json" };
    if (this.cfg.authToken) headers.Authorization = `Bearer ${this.cfg.authToken}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const resp = await fetch(`${this.cfg.endpoint}/v2/pipeline`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          requests: [
            { type: "execute", stmt: { sql } },
            { type: "close" }
          ]
        }),
        signal: ctrl.signal
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        throw new Error(`libSQL HTTP ${resp.status}: ${txt.slice(0, 180)}`);
      }
      const data = await resp.json();
      const first = data?.results?.[0];
      if (!first || first.type === "error") {
        throw new Error(first?.error?.message || "libSQL 执行失败");
      }
      const res = first.response?.result;
      if (!res || !Array.isArray(res.cols)) return [];
      const colNames = res.cols.map((c) => c.name);
      return (res.rows || []).map((r) => {
        const obj = {};
        for (let i = 0; i < colNames.length; i++) {
          const cell = r[i];
          obj[colNames[i]] = cell?.type === "null" ? null : (cell?.value ?? null);
        }
        return obj;
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async close() {}
}

export async function openCloudDbClient(parsedCfg, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!parsedCfg || !parsedCfg.dialect) throw new Error("未配置数据库连接");
  let client;
  if (parsedCfg.dialect === "mysql") client = new PureMysqlClient(parsedCfg, timeoutMs);
  else if (parsedCfg.dialect === "postgres") client = new PurePostgresClient(parsedCfg, timeoutMs);
  else if (parsedCfg.dialect === "sqlite") client = new BuiltinSqliteClient(parsedCfg);
  else if (parsedCfg.dialect === "libsql") client = new LibSqlHttpClient(parsedCfg, timeoutMs);
  else throw new Error(`不支持的数据库类型: ${parsedCfg.dialect}`);
  await client.connect();
  return client;
}

/* ============================================================================
 * 4. 聚合桶抽取、幂等写入与多机无损合并（绝不上传任何聊天正文 / 凭据）
 * ============================================================================ */

const MIN_PLAUSIBLE_STAT_DATE = "2020-01-01";

function isPlausibleStatDate(dateStr) {
  const s = String(dateStr || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= MIN_PLAUSIBLE_STAT_DATE;
}

function normalizeProjectMergeKey(name, fallbackKey) {
  const n = String(name || "").trim();
  if (n) return n.toLowerCase();
  const base = path.basename(String(fallbackKey || "").replace(/[\\/]+$/, ""));
  return (base || String(fallbackKey || "unknown")).toLowerCase();
}

export function extractMachineSnapshot(localOverview, meta = {}) {
  const now = Date.now();
  const machineId = String(meta.machineId || "local").trim();
  const machineName = String(meta.machineName || os.hostname() || "本机").trim().slice(0, 120);
  const platform = String(meta.platform || process.platform || "").slice(0, 32);
  const appVersion = String(meta.appVersion || "").slice(0, 32);
  const ov = localOverview && typeof localOverview === "object" ? localOverview : {};

  const dailyTotals = [];
  for (const row of Array.isArray(ov.timeRangeSeries) ? ov.timeRangeSeries : []) {
    if (!row || !row.date || !isPlausibleStatDate(row.date)) continue;
    const total = safeInt(row.inputTok) + safeInt(row.outTok) + safeInt(row.cacheRead) + safeInt(row.requests);
    if (total <= 0) continue;
    const samples = Array.isArray(row.latencySamples)
      ? row.latencySamples.slice(-MAX_LATENCY_SAMPLES_PER_DAY).map((pt) => {
          const sp = safeInt(pt.speed ?? pt.tps);
          return {
            ttft: safeFloat(pt.ttft),
            totDur: safeFloat(pt.totDur),
            speed: sp,
            tps: sp,
            outTok: safeInt(pt.outTok),
            modelId: String(pt.modelId || "").slice(0, 80),
            modelName: String(pt.modelName || "").slice(0, 80)
          };
        })
      : [];
    dailyTotals.push({
      statDate: String(row.date).slice(0, 16),
      inputTok: safeInt(row.inputTok),
      outTok: safeInt(row.outTok),
      cacheRead: safeInt(row.cacheRead),
      thinkTok: safeInt(row.thinkTok),
      requests: safeInt(row.requests),
      userTurns: safeInt(row.userTurns),
      effOutTok: safeInt(row.effOutTok),
      effSec: safeFloat(row.effSec),
      ttftSum: safeFloat(row.ttftSum),
      ttftCount: safeInt(row.ttftCount),
      turnDurSum: safeFloat(row.turnDurSum),
      validTurnCount: safeInt(row.validTurnCount),
      tpsHist: row.tpsHist && typeof row.tpsHist === "object" ? row.tpsHist : {},
      latencySamples: samples
    });
  }

  // 仅保留近 7 天小时桶，控制远端行数
  const cutoff7d = new Date(now - 7 * 86400 * 1000).toISOString().slice(0, 10);
  const hourlyModelStats = ov.hourlyModelStats && typeof ov.hourlyModelStats === "object" ? ov.hourlyModelStats : {};
  const hourlyTotals = [];
  for (const h of Array.isArray(ov.hourlySeries) ? ov.hourlySeries : []) {
    if (!h || !h.hourKey) continue;
    const datePart = String(h.hourKey).slice(0, 10);
    if (datePart < cutoff7d) continue;
    const total = safeInt(h.inputTok) + safeInt(h.outTok) + safeInt(h.cacheRead) + safeInt(h.requests);
    if (total <= 0) continue;
    hourlyTotals.push({
      hourKey: String(h.hourKey).slice(0, 24),
      inputTok: safeInt(h.inputTok),
      outTok: safeInt(h.outTok),
      cacheRead: safeInt(h.cacheRead),
      thinkTok: safeInt(h.thinkTok),
      requests: safeInt(h.requests),
      userTurns: safeInt(h.userTurns),
      effOutTok: safeInt(h.effOutTok),
      effSec: safeFloat(h.effSec),
      ttftSum: safeFloat(h.ttftSum),
      ttftCount: safeInt(h.ttftCount),
      turnDurSum: safeFloat(h.turnDurSum),
      validTurnCount: safeInt(h.validTurnCount),
      tpsHist: h.tpsHist && typeof h.tpsHist === "object" ? h.tpsHist : {},
      models: hourlyModelStats[h.hourKey] && typeof hourlyModelStats[h.hourKey] === "object" ? hourlyModelStats[h.hourKey] : {}
    });
  }

  const breakdowns = [];
  if (ov.dailyModelStats && typeof ov.dailyModelStats === "object") {
    for (const [dt, mMap] of Object.entries(ov.dailyModelStats)) {
      if (!mMap || typeof mMap !== "object" || !isPlausibleStatDate(dt)) continue;
      for (const [mKey, m] of Object.entries(mMap)) {
        if (!mKey || mKey === "unknown") continue;
        breakdowns.push({
          statDate: dt.slice(0, 16),
          dimType: "model",
          dimKey: String(mKey).slice(0, 185),
          payload: {
            modelId: String(m.modelId || mKey).slice(0, 120),
            modelName: String(m.modelName || mKey).slice(0, 120),
            inTok: safeInt(m.inTok),
            outTok: safeInt(m.outTok),
            cacheRead: safeInt(m.cacheRead),
            thinkTok: safeInt(m.thinkTok),
            requests: safeInt(m.requests),
            effOutTok: safeInt(m.effOutTok),
            effSec: safeFloat(m.effSec),
            ttftSec: safeFloat(m.ttftSec)
          }
        });
      }
    }
  }

  if (ov.dailyToolStats && typeof ov.dailyToolStats === "object") {
    for (const [dt, tMap] of Object.entries(ov.dailyToolStats)) {
      if (!tMap || typeof tMap !== "object" || !isPlausibleStatDate(dt)) continue;
      for (const [rawName, cnt] of Object.entries(tMap)) {
        const count = safeInt(typeof cnt === "object" && cnt !== null ? cnt.count : cnt);
        if (!rawName || count <= 0) continue;
        breakdowns.push({
          statDate: dt.slice(0, 16),
          dimType: "tool",
          dimKey: String(rawName).slice(0, 185),
          payload: { count }
        });
      }
    }
  }

  if (ov.dailyProjectStats && typeof ov.dailyProjectStats === "object") {
    for (const [dt, pMap] of Object.entries(ov.dailyProjectStats)) {
      if (!pMap || typeof pMap !== "object" || !isPlausibleStatDate(dt)) continue;
      for (const [pk, p] of Object.entries(pMap)) {
        if (!p) continue;
        const mergeKey = normalizeProjectMergeKey(p.name, pk);
        breakdowns.push({
          statDate: dt.slice(0, 16),
          dimType: "project",
          dimKey: mergeKey.slice(0, 185),
          payload: {
            projectKey: mergeKey,
            name: String(p.name || mergeKey).slice(0, 140),
            badgeText: String(p.badgeText || "").slice(0, 60),
            isWorkspace: Boolean(p.isWorkspace),
            inTok: safeInt(p.inTok),
            outTok: safeInt(p.outTok),
            cacheRead: safeInt(p.cacheRead),
            requests: safeInt(p.requests),
            conversationIds: Array.isArray(p.conversationIds) ? p.conversationIds.slice(0, MAX_CONV_IDS_PER_BUCKET) : []
          }
        });
      }
    }
  }

  if (ov.dailyAccountStats && typeof ov.dailyAccountStats === "object") {
    for (const [dt, aMap] of Object.entries(ov.dailyAccountStats)) {
      if (!aMap || typeof aMap !== "object" || !isPlausibleStatDate(dt)) continue;
      for (const [em, a] of Object.entries(aMap)) {
        if (!em || !a) continue;
        breakdowns.push({
          statDate: dt.slice(0, 16),
          dimType: "account",
          dimKey: String(em).slice(0, 185),
          payload: {
            inTok: safeInt(a.inTok),
            outTok: safeInt(a.outTok),
            cacheRead: safeInt(a.cacheRead),
            thinkTok: safeInt(a.thinkTok),
            cost: safeFloat(a.cost),
            requests: safeInt(a.requests),
            conversationIds: Array.isArray(a.conversationIds) ? a.conversationIds.slice(0, MAX_CONV_IDS_PER_BUCKET) : []
          }
        });
      }
    }
  }

  return {
    machine: { machineId, machineName, platform, appVersion, lastSyncAt: now, updatedAt: now },
    dailyTotals,
    hourlyTotals,
    breakdowns
  };
}

function buildUpsertMachineSql(dialect, p, m, useLegacyInt = false, { rowSig = "", summarySig = "" } = {}) {
  const cols = "machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig";
  const vals = [
    sqlStr(dialect, m.machineId),
    sqlStr(dialect, m.machineName),
    sqlStr(dialect, m.platform),
    sqlStr(dialect, m.appVersion),
    sqlDateTimeVal(dialect, m.lastSyncAt, useLegacyInt),
    sqlDateTimeVal(dialect, m.updatedAt, useLegacyInt),
    sqlStr(dialect, rowSig || ""),
    sqlStr(dialect, summarySig || "")
  ].join(", ");
  const hasSummarySig = Boolean(summarySig);
  if (dialect === "mysql") {
    const summaryUpd = hasSummarySig ? ", summary_sig=VALUES(summary_sig)" : "";
    return `INSERT INTO ${p}machines (${cols}) VALUES (${vals}) ON DUPLICATE KEY UPDATE machine_name=VALUES(machine_name), platform=VALUES(platform), app_version=VALUES(app_version), last_sync_at=VALUES(last_sync_at), updated_at=VALUES(updated_at), row_sig=VALUES(row_sig)${summaryUpd}`;
  }
  const summaryUpd = hasSummarySig ? ", summary_sig=excluded.summary_sig" : "";
  return `INSERT INTO ${p}machines (${cols}) VALUES (${vals}) ON CONFLICT (machine_id) DO UPDATE SET machine_name=excluded.machine_name, platform=excluded.platform, app_version=excluded.app_version, last_sync_at=excluded.last_sync_at, updated_at=excluded.updated_at, row_sig=excluded.row_sig${summaryUpd}`;
}

function buildUpsertDailyBatchSql(dialect, p, machineId, rows, now, useLegacyInt = false, integritySecret = "") {
  const cols = "machine_id, stat_date, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, latency_samples_json, updated_at, row_sig";
  const tsVal = sqlDateTimeVal(dialect, now, useLegacyInt);
  const tuples = rows.map((r) => `(${[
    sqlStr(dialect, machineId),
    sqlStr(dialect, r.statDate),
    safeInt(r.inputTok),
    safeInt(r.outTok),
    safeInt(r.cacheRead),
    safeInt(r.thinkTok),
    safeInt(r.requests),
    safeInt(r.userTurns),
    safeInt(r.effOutTok),
    safeFloat(r.effSec),
    safeFloat(r.ttftSum),
    safeInt(r.ttftCount),
    safeFloat(r.turnDurSum),
    safeInt(r.validTurnCount),
    sqlJson(dialect, r.tpsHist),
    sqlJson(dialect, r.latencySamples),
    tsVal,
    sqlStr(dialect, integritySecret ? signDailyRow(integritySecret, machineId, r) : "")
  ].join(", ")})`);
  const updateCols = [
    "input_tok", "out_tok", "cache_read", "think_tok", "requests", "user_turns",
    "eff_out_tok", "eff_sec", "ttft_sum", "ttft_count", "turn_dur_sum", "valid_turn_count",
    "tps_hist_json", "latency_samples_json", "updated_at", "row_sig"
  ];
  if (dialect === "mysql") {
    return `INSERT INTO ${p}daily_totals (${cols}) VALUES ${tuples.join(", ")} ON DUPLICATE KEY UPDATE ${updateCols.map((c) => `${c}=VALUES(${c})`).join(", ")}`;
  }
  return `INSERT INTO ${p}daily_totals (${cols}) VALUES ${tuples.join(", ")} ON CONFLICT (machine_id, stat_date) DO UPDATE SET ${updateCols.map((c) => `${c}=excluded.${c}`).join(", ")}`;
}

function buildUpsertHourlyBatchSql(dialect, p, machineId, rows, now, useLegacyInt = false, integritySecret = "") {
  const cols = "machine_id, hour_key, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, models_json, updated_at, row_sig";
  const tsVal = sqlDateTimeVal(dialect, now, useLegacyInt);
  const tuples = rows.map((r) => `(${[
    sqlStr(dialect, machineId),
    sqlStr(dialect, r.hourKey),
    safeInt(r.inputTok),
    safeInt(r.outTok),
    safeInt(r.cacheRead),
    safeInt(r.thinkTok),
    safeInt(r.requests),
    safeInt(r.userTurns),
    safeInt(r.effOutTok),
    safeFloat(r.effSec),
    safeFloat(r.ttftSum),
    safeInt(r.ttftCount),
    safeFloat(r.turnDurSum),
    safeInt(r.validTurnCount),
    sqlJson(dialect, r.tpsHist),
    sqlJson(dialect, r.models),
    tsVal,
    sqlStr(dialect, integritySecret ? signHourlyRow(integritySecret, machineId, r) : "")
  ].join(", ")})`);
  const updateCols = [
    "input_tok", "out_tok", "cache_read", "think_tok", "requests", "user_turns",
    "eff_out_tok", "eff_sec", "ttft_sum", "ttft_count", "turn_dur_sum", "valid_turn_count",
    "tps_hist_json", "models_json", "updated_at", "row_sig"
  ];
  if (dialect === "mysql") {
    return `INSERT INTO ${p}hourly_totals (${cols}) VALUES ${tuples.join(", ")} ON DUPLICATE KEY UPDATE ${updateCols.map((c) => `${c}=VALUES(${c})`).join(", ")}`;
  }
  return `INSERT INTO ${p}hourly_totals (${cols}) VALUES ${tuples.join(", ")} ON CONFLICT (machine_id, hour_key) DO UPDATE SET ${updateCols.map((c) => `${c}=excluded.${c}`).join(", ")}`;
}

function buildUpsertBreakdownBatchSql(dialect, p, machineId, rows, now, useLegacyInt = false, integritySecret = "") {
  const cols = "machine_id, stat_date, dim_type, dim_key, payload_json, updated_at, row_sig";
  const tsVal = sqlDateTimeVal(dialect, now, useLegacyInt);
  const tuples = rows.map((r) => `(${[
    sqlStr(dialect, machineId),
    sqlStr(dialect, r.statDate),
    sqlStr(dialect, r.dimType),
    sqlStr(dialect, r.dimKey),
    sqlJson(dialect, r.payload),
    tsVal,
    sqlStr(dialect, integritySecret ? signBreakdownRow(integritySecret, machineId, r) : "")
  ].join(", ")})`);
  if (dialect === "mysql") {
    return `INSERT INTO ${p}daily_breakdowns (${cols}) VALUES ${tuples.join(", ")} ON DUPLICATE KEY UPDATE payload_json=VALUES(payload_json), updated_at=VALUES(updated_at), row_sig=VALUES(row_sig)`;
  }
  return `INSERT INTO ${p}daily_breakdowns (${cols}) VALUES ${tuples.join(", ")} ON CONFLICT (machine_id, stat_date, dim_type, dim_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at, row_sig=excluded.row_sig`;
}

function parseJsonSafe(raw, fallback) {
  if (raw && typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw || ""));
  } catch {
    return fallback;
  }
}

function mapRawDatasetRows(machines, dailyRows, hourlyRows, breakdownRows) {
  return {
    machines: (Array.isArray(machines) ? machines : []).map((m) => ({
      machineId: String(m.machine_id || ""),
      machineName: String(m.machine_name || m.machine_id || "未知设备"),
      platform: String(m.platform || ""),
      appVersion: String(m.app_version || ""),
      lastSyncAt: parseDbTimestampMs(m.last_sync_at),
      rowSig: String(m.row_sig || ""),
      summarySig: String(m.summary_sig || "")
    })),
    dailyRows: (Array.isArray(dailyRows) ? dailyRows : []).map((r) => ({
      machineId: String(r.machine_id || ""),
      statDate: String(r.stat_date || ""),
      inputTok: safeInt(r.input_tok),
      outTok: safeInt(r.out_tok),
      cacheRead: safeInt(r.cache_read),
      thinkTok: safeInt(r.think_tok),
      requests: safeInt(r.requests),
      userTurns: safeInt(r.user_turns),
      effOutTok: safeInt(r.eff_out_tok),
      effSec: safeFloat(r.eff_sec),
      ttftSum: safeFloat(r.ttft_sum),
      ttftCount: safeInt(r.ttft_count),
      turnDurSum: safeFloat(r.turn_dur_sum),
      validTurnCount: safeInt(r.valid_turn_count),
      tpsHist: parseJsonSafe(r.tps_hist_json, {}),
      latencySamples: parseJsonSafe(r.latency_samples_json, []),
      rowSig: String(r.row_sig || "")
    })),
    hourlyRows: (Array.isArray(hourlyRows) ? hourlyRows : []).map((r) => ({
      machineId: String(r.machine_id || ""),
      hourKey: String(r.hour_key || ""),
      inputTok: safeInt(r.input_tok),
      outTok: safeInt(r.out_tok),
      cacheRead: safeInt(r.cache_read),
      thinkTok: safeInt(r.think_tok),
      requests: safeInt(r.requests),
      userTurns: safeInt(r.user_turns),
      effOutTok: safeInt(r.eff_out_tok),
      effSec: safeFloat(r.eff_sec),
      ttftSum: safeFloat(r.ttft_sum),
      ttftCount: safeInt(r.ttft_count),
      turnDurSum: safeFloat(r.turn_dur_sum),
      validTurnCount: safeInt(r.valid_turn_count),
      tpsHist: parseJsonSafe(r.tps_hist_json, {}),
      models: parseJsonSafe(r.models_json, {}),
      rowSig: String(r.row_sig || "")
    })),
    breakdownRows: (Array.isArray(breakdownRows) ? breakdownRows : []).map((r) => ({
      machineId: String(r.machine_id || ""),
      statDate: String(r.stat_date || ""),
      dimType: String(r.dim_type || ""),
      dimKey: String(r.dim_key || ""),
      payload: parseJsonSafe(r.payload_json, {}),
      rowSig: String(r.row_sig || "")
    }))
  };
}

export async function runCloudSyncOnce(parsedCfg, localOverview, machineMeta, {
  prefix = DEFAULT_TABLE_PREFIX,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  integritySecret = ""
} = {}) {
  const p = sanitizePrefix(prefix);
  const dialect = parsedCfg.dialect;
  const writeToken = integritySecret ? deriveWriteLockToken(integritySecret) : "";
  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  let writeSession = { sqliteLocked: false };
  try {
    // 1. 激活合法写入会话 + 幂等建表/升级（补齐注释、DATETIME、签名列）
    writeSession = await activateWriteSession(client, dialect, p, writeToken);
    const { legacyIntTimeTables } = await ensureCloudSchema(client, dialect, p, { ensureComments: false });

    // 2. 抽取本机数值聚合桶并幂等 Upsert（仅对本机原生采集记录签名，绝不替外部记录补签）
    const snap = extractMachineSnapshot(localOverview, machineMeta);
    const now = snap.machine.updatedAt;
    const localMachineRowSig = integritySecret ? signMachineRow(integritySecret, snap.machine) : "";
    await client.query(buildUpsertMachineSql(dialect, p, snap.machine, legacyIntTimeTables.has("machines"), { rowSig: localMachineRowSig }));

    const BATCH = 40;
    for (let i = 0; i < snap.dailyTotals.length; i += BATCH) {
      await client.query(
        buildUpsertDailyBatchSql(dialect, p, snap.machine.machineId, snap.dailyTotals.slice(i, i + BATCH), now, legacyIntTimeTables.has("daily_totals"), integritySecret)
      );
    }
    for (let i = 0; i < snap.hourlyTotals.length; i += BATCH) {
      await client.query(
        buildUpsertHourlyBatchSql(dialect, p, snap.machine.machineId, snap.hourlyTotals.slice(i, i + BATCH), now, legacyIntTimeTables.has("hourly_totals"), integritySecret)
      );
    }
    for (let i = 0; i < snap.breakdowns.length; i += BATCH) {
      await client.query(
        buildUpsertBreakdownBatchSql(dialect, p, snap.machine.machineId, snap.breakdowns.slice(i, i + BATCH), now, legacyIntTimeTables.has("daily_breakdowns"), integritySecret)
      );
    }

    // 清理本机 8 天前过期小时桶
    const pruneCutoff = new Date(now - 8 * 86400 * 1000).toISOString().slice(0, 10);
    await client.query(
      `DELETE FROM ${p}hourly_totals WHERE machine_id = ${sqlStr(dialect, snap.machine.machineId)} AND hour_key < ${sqlStr(dialect, pruneCutoff)}`
    );

    // 3. 拉取全部设备聚合数据（含防篡改签名列）
    const machines = await client.query(`SELECT machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig FROM ${p}machines ORDER BY last_sync_at DESC`);
    const dailyRows = await client.query(`SELECT machine_id, stat_date, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, latency_samples_json, row_sig FROM ${p}daily_totals`);
    const hourlyRows = await client.query(`SELECT machine_id, hour_key, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, models_json, row_sig FROM ${p}hourly_totals`);
    const breakdownRows = await client.query(`SELECT machine_id, stat_date, dim_type, dim_key, payload_json, row_sig FROM ${p}daily_breakdowns`);

    const mapped = mapRawDatasetRows(machines, dailyRows, hourlyRows, breakdownRows);

    // 4. 若已配置防伪密钥，用本机库内完整聚合桶更新本机 summary_sig（防外部偷删本机历史行）
    if (integritySecret) {
      const myDaily = mapped.dailyRows.filter((r) => r.machineId === snap.machine.machineId);
      const myBd = mapped.breakdownRows.filter((r) => r.machineId === snap.machine.machineId);
      const mySummarySig = signMachineSummary(integritySecret, snap.machine.machineId, myDaily, myBd);
      await client.query(
        `UPDATE ${p}machines SET row_sig = ${sqlStr(dialect, localMachineRowSig)}, summary_sig = ${sqlStr(dialect, mySummarySig)} WHERE machine_id = ${sqlStr(dialect, snap.machine.machineId)}`
      );
      const myM = mapped.machines.find((m) => m.machineId === snap.machine.machineId);
      if (myM) {
        myM.rowSig = localMachineRowSig;
        myM.summarySig = mySummarySig;
      }
    }

    return {
      ok: true,
      dialect,
      serverVersion: client.serverVersion || "",
      syncedAt: now,
      uploaded: {
        daily: snap.dailyTotals.length,
        hourly: snap.hourlyTotals.length,
        breakdowns: snap.breakdowns.length
      },
      dataset: {
        syncedAt: now,
        dialect,
        serverVersion: client.serverVersion || "",
        ...mapped
      }
    };
  } finally {
    await deactivateWriteSession(client, dialect, p, writeSession);
    await client.close();
  }
}

/**
 * 一次性封存现有全部云端记录并开启防篡改锁 + 安装数据库写锁触发器：
 * 1) 补齐签名列；2) 为当前库内全部历史记录写入 HMAC-SHA256 签名及设备摘要签名；
 * 3) 在数据库 4 张表安装写锁触发器拦截所有外部管理工具的 INSERT/UPDATE/DELETE。
 */
export async function sealAndLockCloudDb(parsedCfg, {
  prefix = DEFAULT_TABLE_PREFIX,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  integritySecret = "",
  previousSecret = "",
  installTriggers = true
} = {}) {
  const secret = String(integritySecret || "").trim();
  if (!secret || secret.length < 8) {
    throw new Error("防篡改锁密钥长度不能少于 8 位");
  }
  const p = sanitizePrefix(prefix);
  const dialect = parsedCfg.dialect;
  const newToken = deriveWriteLockToken(secret);
  const oldToken = previousSecret ? deriveWriteLockToken(previousSecret) : "";

  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  let writeSession = { sqliteLocked: false };
  try {
    // 若先前已锁过，先激活旧/新令牌并临时卸载旧触发器，以便平滑重签与重装触发器
    await dropWriteLockTriggers(client, dialect, p);
    writeSession = await activateWriteSession(client, dialect, p, oldToken || newToken);
    if (dialect === "mysql" || dialect === "postgres") {
      await activateWriteSession(client, dialect, p, newToken);
    }

    await ensureCloudSchema(client, dialect, p, { ensureComments: true });

    const machines = await client.query(`SELECT machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig FROM ${p}machines`);
    const dailyRows = await client.query(`SELECT machine_id, stat_date, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, latency_samples_json, row_sig FROM ${p}daily_totals`);
    const hourlyRows = await client.query(`SELECT machine_id, hour_key, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, models_json, row_sig FROM ${p}hourly_totals`);
    const breakdownRows = await client.query(`SELECT machine_id, stat_date, dim_type, dim_key, payload_json, row_sig FROM ${p}daily_breakdowns`);
    const mapped = mapRawDatasetRows(machines, dailyRows, hourlyRows, breakdownRows);

    // 批量更新 daily_totals.row_sig
    const BATCH = 50;
    for (let i = 0; i < mapped.dailyRows.length; i += BATCH) {
      const chunk = mapped.dailyRows.slice(i, i + BATCH);
      const cases = [];
      const keys = [];
      for (const r of chunk) {
        const sig = signDailyRow(secret, r.machineId, r);
        r.rowSig = sig;
        const cond = `(machine_id = ${sqlStr(dialect, r.machineId)} AND stat_date = ${sqlStr(dialect, r.statDate)})`;
        cases.push(`WHEN ${cond} THEN ${sqlStr(dialect, sig)}`);
        keys.push(cond);
      }
      if (cases.length > 0) {
        await client.query(`UPDATE ${p}daily_totals SET row_sig = CASE ${cases.join(" ")} ELSE row_sig END WHERE ${keys.join(" OR ")}`);
      }
    }

    // 批量更新 hourly_totals.row_sig
    for (let i = 0; i < mapped.hourlyRows.length; i += BATCH) {
      const chunk = mapped.hourlyRows.slice(i, i + BATCH);
      const cases = [];
      const keys = [];
      for (const r of chunk) {
        const sig = signHourlyRow(secret, r.machineId, r);
        r.rowSig = sig;
        const cond = `(machine_id = ${sqlStr(dialect, r.machineId)} AND hour_key = ${sqlStr(dialect, r.hourKey)})`;
        cases.push(`WHEN ${cond} THEN ${sqlStr(dialect, sig)}`);
        keys.push(cond);
      }
      if (cases.length > 0) {
        await client.query(`UPDATE ${p}hourly_totals SET row_sig = CASE ${cases.join(" ")} ELSE row_sig END WHERE ${keys.join(" OR ")}`);
      }
    }

    // 批量更新 daily_breakdowns.row_sig
    for (let i = 0; i < mapped.breakdownRows.length; i += BATCH) {
      const chunk = mapped.breakdownRows.slice(i, i + BATCH);
      const cases = [];
      const keys = [];
      for (const r of chunk) {
        const sig = signBreakdownRow(secret, r.machineId, r);
        r.rowSig = sig;
        const cond = `(machine_id = ${sqlStr(dialect, r.machineId)} AND stat_date = ${sqlStr(dialect, r.statDate)} AND dim_type = ${sqlStr(dialect, r.dimType)} AND dim_key = ${sqlStr(dialect, r.dimKey)})`;
        cases.push(`WHEN ${cond} THEN ${sqlStr(dialect, sig)}`);
        keys.push(cond);
      }
      if (cases.length > 0) {
        await client.query(`UPDATE ${p}daily_breakdowns SET row_sig = CASE ${cases.join(" ")} ELSE row_sig END WHERE ${keys.join(" OR ")}`);
      }
    }

    // 更新每台设备的 row_sig 与全量防删改 summary_sig
    for (const m of mapped.machines) {
      const mDaily = mapped.dailyRows.filter((r) => r.machineId === m.machineId);
      const mBd = mapped.breakdownRows.filter((r) => r.machineId === m.machineId);
      const mRowSig = signMachineRow(secret, m);
      const mSumSig = signMachineSummary(secret, m.machineId, mDaily, mBd);
      await client.query(
        `UPDATE ${p}machines SET row_sig = ${sqlStr(dialect, mRowSig)}, summary_sig = ${sqlStr(dialect, mSumSig)} WHERE machine_id = ${sqlStr(dialect, m.machineId)}`
      );
    }

    await deactivateWriteSession(client, dialect, p, writeSession);
    writeSession = { sqliteLocked: false };

    // 安装数据库写锁触发器（若云库账号无 TRIGGER 权限则优雅降级，HMAC 展示验签锁仍完全生效）
    let triggersActive = false;
    let triggerWarning = "";
    if (installTriggers) {
      try {
        await installWriteLockTriggers(client, dialect, p, newToken);
        triggersActive = true;
      } catch (e) {
        triggersActive = false;
        triggerWarning = e instanceof Error ? e.message : String(e);
      }
    }

    return {
      ok: true,
      dialect,
      sealedAt: Date.now(),
      triggersActive,
      triggerWarning,
      sealedCounts: {
        machines: mapped.machines.length,
        daily: mapped.dailyRows.length,
        hourly: mapped.hourlyRows.length,
        breakdowns: mapped.breakdownRows.length
      }
    };
  } finally {
    await deactivateWriteSession(client, dialect, p, writeSession);
    await client.close();
  }
}

/**
 * 仅重装数据库写锁触发器（绝不替任何外部未签名/篡改行补签，杜绝补签后门）
 */
export async function rearmWriteLockTriggers(parsedCfg, {
  prefix = DEFAULT_TABLE_PREFIX,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  integritySecret = ""
} = {}) {
  const secret = String(integritySecret || "").trim();
  if (!secret || secret.length < 8) {
    throw new Error("缺少有效的防篡改锁口令，无法刷新写锁触发器");
  }
  const p = sanitizePrefix(prefix);
  const dialect = parsedCfg.dialect;
  const token = deriveWriteLockToken(secret);
  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  try {
    await ensureCloudSchema(client, dialect, p, { ensureComments: false });
    const res = await installWriteLockTriggers(client, dialect, p, token);
    return { ok: true, dialect, triggersActive: true, triggerCount: res.triggerCount || 0 };
  } finally {
    await client.close();
  }
}

/**
 * 只读探查云端库是否已存在被其他设备签名的记录（防止第二台新设备未配口令时误覆写云端锁）
 */
async function inspectCloudLockPresence(parsedCfg, { prefix = DEFAULT_TABLE_PREFIX, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const p = sanitizePrefix(prefix);
  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  try {
    await ensureCloudSchema(client, parsedCfg.dialect, p, { ensureComments: false });
    const rows = await client.query(`SELECT machine_id, row_sig FROM ${p}machines`);
    const list = Array.isArray(rows) ? rows : [];
    const signedCount = list.filter((r) => String(r.row_sig || "").trim().length >= 32).length;
    return { totalMachines: list.length, signedCount };
  } finally {
    await client.close();
  }
}

/**
 * 通过引力中枢唯一合法删除通道移除指定远端设备在 4 张表中的全部数据（携带写锁会话令牌）
 */
export async function removeRemoteMachineFromCloudDb(parsedCfg, targetMachineId, {
  prefix = DEFAULT_TABLE_PREFIX,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  integritySecret = ""
} = {}) {
  const mid = String(targetMachineId || "").trim();
  if (!mid) throw new Error("请指定要移除的设备 ID");
  const p = sanitizePrefix(prefix);
  const dialect = parsedCfg.dialect;
  const writeToken = integritySecret ? deriveWriteLockToken(integritySecret) : "";
  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  let writeSession = { sqliteLocked: false };
  try {
    writeSession = await activateWriteSession(client, dialect, p, writeToken);
    const idSql = sqlStr(dialect, mid);
    await client.query(`DELETE FROM ${p}daily_breakdowns WHERE machine_id = ${idSql}`);
    await client.query(`DELETE FROM ${p}hourly_totals WHERE machine_id = ${idSql}`);
    await client.query(`DELETE FROM ${p}daily_totals WHERE machine_id = ${idSql}`);
    await client.query(`DELETE FROM ${p}machines WHERE machine_id = ${idSql}`);
    return { ok: true, removedMachineId: mid };
  } finally {
    await deactivateWriteSession(client, dialect, p, writeSession);
    await client.close();
  }
}

export async function testCloudDbConnection(parsedCfg, {
  prefix = DEFAULT_TABLE_PREFIX,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  integritySecret = ""
} = {}) {
  const p = sanitizePrefix(prefix);
  const writeToken = integritySecret ? deriveWriteLockToken(integritySecret) : "";
  const client = await openCloudDbClient(parsedCfg, timeoutMs);
  let writeSession = { sqliteLocked: false };
  try {
    await client.query("SELECT 1 AS ok");
    let ddlOk = true;
    let ddlError = "";
    try {
      writeSession = await activateWriteSession(client, parsedCfg.dialect, p, writeToken);
      await ensureCloudSchema(client, parsedCfg.dialect, p, { ensureComments: true });
    } catch (e) {
      ddlOk = false;
      ddlError = e instanceof Error ? e.message : String(e);
    }
    let machineCount = 0;
    try {
      const cntRows = await client.query(`SELECT COUNT(*) AS cnt FROM ${p}machines`);
      machineCount = safeInt(cntRows?.[0]?.cnt ?? Object.values(cntRows?.[0] || {})[0]);
    } catch {}
    return {
      ok: true,
      dialect: parsedCfg.dialect,
      serverVersion: client.serverVersion || "",
      ddlOk,
      ddlError,
      machineCount
    };
  } finally {
    await deactivateWriteSession(client, parsedCfg.dialect, p, writeSession);
    await client.close();
  }
}

/**
 * 将云端多机快照（并用本机实时快照覆盖本机 ID，确保 0 延迟）合并为与 /api/analytics/overview 完全同构的结构
 */
export function mergeCloudDatasetToOverview(dataset, {
  scope = "merged",
  localOverview = null,
  localMachineId = "",
  localMachineName = "",
  offlineCache = false,
  integrityLocked = false,
  integritySecret = "",
  triggersActive = false
} = {}) {
  const ds = dataset && typeof dataset === "object" ? dataset : null;
  const verified = integrityLocked && integritySecret
    ? verifyCloudDatasetIntegrity(ds, integritySecret, { localMachineId })
    : {
        machines: Array.isArray(ds?.machines) ? ds.machines : [],
        dailyRows: Array.isArray(ds?.dailyRows) ? ds.dailyRows.slice() : [],
        hourlyRows: Array.isArray(ds?.hourlyRows) ? ds.hourlyRows.slice() : [],
        breakdownRows: Array.isArray(ds?.breakdownRows) ? ds.breakdownRows.slice() : [],
        integrity: {
          locked: Boolean(integrityLocked),
          verifiedRows: 0,
          rejectedRows: 0,
          tamperedMachines: [],
          deleteDetectedMachines: []
        }
      };

  const machineMetaMap = new Map();
  for (const m of verified.machines) {
    if (!m.machineId) continue;
    machineMetaMap.set(m.machineId, { ...m, totalTokens: 0, requests: 0, isLocal: m.machineId === localMachineId });
  }

  let dailyRows = verified.dailyRows.slice();
  let hourlyRows = verified.hourlyRows.slice();
  let breakdownRows = verified.breakdownRows.slice();

  // 用本机最新本地数据替换本机在云端快照中的旧桶，保证本机实时更新
  if (localOverview && localMachineId) {
    const liveSnap = extractMachineSnapshot(localOverview, {
      machineId: localMachineId,
      machineName: localMachineName || machineMetaMap.get(localMachineId)?.machineName || os.hostname(),
      platform: process.platform
    });
    machineMetaMap.set(localMachineId, {
      ...liveSnap.machine,
      lastSyncAt: machineMetaMap.get(localMachineId)?.lastSyncAt || liveSnap.machine.lastSyncAt,
      totalTokens: 0,
      requests: 0,
      isLocal: true
    });
    dailyRows = dailyRows.filter((r) => r.machineId !== localMachineId).concat(
      liveSnap.dailyTotals.map((r) => ({ machineId: localMachineId, ...r }))
    );
    hourlyRows = hourlyRows.filter((r) => r.machineId !== localMachineId).concat(
      liveSnap.hourlyTotals.map((r) => ({ machineId: localMachineId, ...r }))
    );
    breakdownRows = breakdownRows.filter((r) => r.machineId !== localMachineId).concat(
      liveSnap.breakdowns.map((r) => ({ machineId: localMachineId, ...r }))
    );
  }

  // 先统计各设备总消耗用于贡献栏展示（跳过 1970/2001 等异常纪元占位行，避免污染汇总）
  for (const r of dailyRows) {
    if (!isPlausibleStatDate(r.statDate)) continue;
    const m = machineMetaMap.get(r.machineId);
    if (m) {
      m.totalTokens += safeInt(r.inputTok) + safeInt(r.outTok) + safeInt(r.cacheRead);
      m.requests += safeInt(r.requests);
    }
  }

  const targetMachineId = scope && scope.startsWith("machine:") ? scope.slice("machine:".length) : "";
  const matchScope = (mid) => (!targetMachineId || mid === targetMachineId);

  const dayMap = new Map();
  for (const r of dailyRows) {
    if (!matchScope(r.machineId) || !isPlausibleStatDate(r.statDate)) continue;
    let cur = dayMap.get(r.statDate);
    if (!cur) {
      cur = {
        date: r.statDate,
        inputTok: 0,
        outTok: 0,
        cacheRead: 0,
        thinkTok: 0,
        requests: 0,
        userTurns: 0,
        effOutTok: 0,
        effSec: 0,
        ttftSum: 0,
        ttftCount: 0,
        turnDurSum: 0,
        validTurnCount: 0,
        tpsHist: {},
        latencySamples: []
      };
      dayMap.set(r.statDate, cur);
    }
    cur.inputTok += safeInt(r.inputTok);
    cur.outTok += safeInt(r.outTok);
    cur.cacheRead += safeInt(r.cacheRead);
    cur.thinkTok += safeInt(r.thinkTok);
    cur.requests += safeInt(r.requests);
    cur.userTurns += safeInt(r.userTurns);
    cur.effOutTok += safeInt(r.effOutTok);
    cur.effSec += safeFloat(r.effSec);
    cur.ttftSum += safeFloat(r.ttftSum);
    cur.ttftCount += safeInt(r.ttftCount);
    cur.turnDurSum += safeFloat(r.turnDurSum);
    cur.validTurnCount += safeInt(r.validTurnCount);
    if (r.tpsHist && typeof r.tpsHist === "object") {
      for (const [k, v] of Object.entries(r.tpsHist)) {
        cur.tpsHist[k] = (cur.tpsHist[k] || 0) + safeInt(v);
      }
    }
    if (Array.isArray(r.latencySamples) && cur.latencySamples.length < MAX_MERGED_LATENCY_SAMPLES_PER_DAY) {
      const remain = MAX_MERGED_LATENCY_SAMPLES_PER_DAY - cur.latencySamples.length;
      for (const pt of r.latencySamples.slice(0, remain)) {
        if (!pt) continue;
        const sp = safeInt(pt.speed ?? pt.tps);
        cur.latencySamples.push({
          ttft: safeFloat(pt.ttft),
          totDur: safeFloat(pt.totDur),
          speed: sp,
          tps: sp,
          outTok: safeInt(pt.outTok),
          modelId: pt.modelId || "",
          modelName: pt.modelName || ""
        });
      }
    }
  }

  const hourMap = new Map();
  const hourlyModelStats = {};
  for (const r of hourlyRows) {
    if (!matchScope(r.machineId) || !r.hourKey) continue;
    let cur = hourMap.get(r.hourKey);
    if (!cur) {
      cur = {
        hourKey: r.hourKey,
        inputTok: 0,
        outTok: 0,
        cacheRead: 0,
        thinkTok: 0,
        requests: 0,
        userTurns: 0,
        effOutTok: 0,
        effSec: 0,
        ttftSum: 0,
        ttftCount: 0,
        turnDurSum: 0,
        validTurnCount: 0,
        tpsHist: {}
      };
      hourMap.set(r.hourKey, cur);
    }
    cur.inputTok += safeInt(r.inputTok);
    cur.outTok += safeInt(r.outTok);
    cur.cacheRead += safeInt(r.cacheRead);
    cur.thinkTok += safeInt(r.thinkTok);
    cur.requests += safeInt(r.requests);
    cur.userTurns += safeInt(r.userTurns);
    cur.effOutTok += safeInt(r.effOutTok);
    cur.effSec += safeFloat(r.effSec);
    cur.ttftSum += safeFloat(r.ttftSum);
    cur.ttftCount += safeInt(r.ttftCount);
    cur.turnDurSum += safeFloat(r.turnDurSum);
    cur.validTurnCount += safeInt(r.validTurnCount);
    if (r.tpsHist && typeof r.tpsHist === "object") {
      for (const [k, v] of Object.entries(r.tpsHist)) {
        cur.tpsHist[k] = (cur.tpsHist[k] || 0) + safeInt(v);
      }
    }
    if (r.models && typeof r.models === "object") {
      if (!hourlyModelStats[r.hourKey]) hourlyModelStats[r.hourKey] = {};
      for (const [mKey, m] of Object.entries(r.models)) {
        const prev = hourlyModelStats[r.hourKey][mKey] || {
          modelId: m.modelId || mKey,
          modelName: m.modelName || mKey,
          inTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 0, effOutTok: 0, effSec: 0, ttftSec: 0
        };
        prev.inTok += safeInt(m.inTok);
        prev.outTok += safeInt(m.outTok);
        prev.cacheRead += safeInt(m.cacheRead);
        prev.thinkTok += safeInt(m.thinkTok);
        prev.requests += safeInt(m.requests);
        prev.effOutTok += safeInt(m.effOutTok);
        prev.effSec += safeFloat(m.effSec);
        prev.ttftSec += safeFloat(m.ttftSec);
        hourlyModelStats[r.hourKey][mKey] = prev;
      }
    }
  }

  const dailyModelStats = {};
  const dailyToolStats = {};
  const dailyProjectStats = {};
  const dailyAccountStats = {};
  const allConvIds = new Set();

  for (const r of breakdownRows) {
    if (!matchScope(r.machineId) || !isPlausibleStatDate(r.statDate) || !r.dimType || !r.dimKey) continue;
    const p = r.payload && typeof r.payload === "object" ? r.payload : {};
    if (r.dimType === "model") {
      if (!dailyModelStats[r.statDate]) dailyModelStats[r.statDate] = {};
      const prev = dailyModelStats[r.statDate][r.dimKey] || {
        modelId: p.modelId || r.dimKey,
        modelName: p.modelName || r.dimKey,
        inTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 0, effOutTok: 0, effSec: 0, ttftSec: 0
      };
      prev.inTok += safeInt(p.inTok);
      prev.outTok += safeInt(p.outTok);
      prev.cacheRead += safeInt(p.cacheRead);
      prev.thinkTok += safeInt(p.thinkTok);
      prev.requests += safeInt(p.requests);
      prev.effOutTok += safeInt(p.effOutTok);
      prev.effSec += safeFloat(p.effSec);
      prev.ttftSec += safeFloat(p.ttftSec);
      dailyModelStats[r.statDate][r.dimKey] = prev;
    } else if (r.dimType === "tool") {
      if (!dailyToolStats[r.statDate]) dailyToolStats[r.statDate] = {};
      dailyToolStats[r.statDate][r.dimKey] = (dailyToolStats[r.statDate][r.dimKey] || 0) + safeInt(p.count);
    } else if (r.dimType === "project") {
      if (!dailyProjectStats[r.statDate]) dailyProjectStats[r.statDate] = {};
      const prev = dailyProjectStats[r.statDate][r.dimKey] || {
        projectKey: r.dimKey,
        name: p.name || r.dimKey,
        fullPath: "",
        displayPath: "",
        badgeText: p.badgeText || "",
        isWorkspace: Boolean(p.isWorkspace),
        inTok: 0, outTok: 0, cacheRead: 0, requests: 0,
        _convSet: new Set(),
        _machines: new Set()
      };
      prev.inTok += safeInt(p.inTok);
      prev.outTok += safeInt(p.outTok);
      prev.cacheRead += safeInt(p.cacheRead);
      prev.requests += safeInt(p.requests);
      prev._machines.add(r.machineId);
      for (const cid of Array.isArray(p.conversationIds) ? p.conversationIds : []) {
        prev._convSet.add(cid);
        allConvIds.add(cid);
      }
      dailyProjectStats[r.statDate][r.dimKey] = prev;
    } else if (r.dimType === "account") {
      if (!dailyAccountStats[r.statDate]) dailyAccountStats[r.statDate] = {};
      const prev = dailyAccountStats[r.statDate][r.dimKey] || {
        inTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, cost: 0, requests: 0,
        _convSet: new Set()
      };
      prev.inTok += safeInt(p.inTok);
      prev.outTok += safeInt(p.outTok);
      prev.cacheRead += safeInt(p.cacheRead);
      prev.thinkTok += safeInt(p.thinkTok);
      prev.cost += safeFloat(p.cost);
      prev.requests += safeInt(p.requests);
      for (const cid of Array.isArray(p.conversationIds) ? p.conversationIds : []) {
        prev._convSet.add(cid);
        allConvIds.add(cid);
      }
      dailyAccountStats[r.statDate][r.dimKey] = prev;
    }
  }

  // 收集本机工作区路径元数据，便于合并后仍保留本机可点击路径
  const localProjMeta = new Map();
  for (const p of Array.isArray(localOverview?.projects) ? localOverview.projects : []) {
    if (!p) continue;
    const mk = normalizeProjectMergeKey(p.name, p.projectKey || p.fullPath);
    if (!localProjMeta.has(mk)) localProjMeta.set(mk, p);
  }
  if (localOverview?.dailyProjectStats && typeof localOverview.dailyProjectStats === "object") {
    for (const pMap of Object.values(localOverview.dailyProjectStats)) {
      for (const [pk, p] of Object.entries(pMap || {})) {
        if (!p) continue;
        const mk = normalizeProjectMergeKey(p.name, pk);
        if (!localProjMeta.has(mk)) localProjMeta.set(mk, p);
      }
    }
  }

  // 把内部 Set 转回标准数组，并同步构建全量历史 projects（供「项目消耗分布 → 全量历史」使用）
  const projAllTimeMap = new Map();
  for (const dt of Object.keys(dailyProjectStats)) {
    for (const pk of Object.keys(dailyProjectStats[dt])) {
      const it = dailyProjectStats[dt][pk];
      const lm = localProjMeta.get(pk);
      const mCnt = it._machines?.size || 1;
      const fullPath = lm?.fullPath || it.fullPath || "";
      const displayPath = mCnt > 1
        ? `跨 ${mCnt} 台设备合并${lm?.displayPath ? ` · ${lm.displayPath}` : ""}`
        : (lm?.displayPath || it.displayPath || "");
      const convIds = Array.from(it._convSet);
      dailyProjectStats[dt][pk] = {
        projectKey: it.projectKey,
        name: it.name,
        fullPath,
        displayPath,
        badgeText: it.badgeText || lm?.badgeText || "",
        isWorkspace: Boolean(it.isWorkspace || lm?.isWorkspace),
        inTok: it.inTok,
        outTok: it.outTok,
        cacheRead: it.cacheRead,
        requests: it.requests,
        conversationIds: convIds
      };

      let pa = projAllTimeMap.get(pk);
      if (!pa) {
        pa = {
          projectKey: it.projectKey,
          name: it.name,
          fullPath,
          displayPath: "",
          badgeText: it.badgeText || lm?.badgeText || "",
          isWorkspace: Boolean(it.isWorkspace || lm?.isWorkspace),
          tokenCount: 0,
          inputTok: 0,
          outTok: 0,
          cacheRead: 0,
          requests: 0,
          _convSet: new Set(),
          _machines: new Set()
        };
        projAllTimeMap.set(pk, pa);
      }
      pa.inputTok += it.inTok;
      pa.outTok += it.outTok;
      pa.cacheRead += it.cacheRead;
      pa.tokenCount += it.inTok + it.outTok + it.cacheRead;
      pa.requests += it.requests;
      for (const cid of convIds) pa._convSet.add(cid);
      for (const mid of it._machines || []) pa._machines.add(mid);
    }
  }
  const projects = Array.from(projAllTimeMap.values())
    .map((pa) => {
      const lm = localProjMeta.get(pa.projectKey);
      const mCnt = pa._machines.size || 1;
      return {
        projectKey: pa.projectKey,
        name: pa.name,
        fullPath: pa.fullPath,
        displayPath: mCnt > 1
          ? `跨 ${mCnt} 台设备合并${lm?.displayPath ? ` · ${lm.displayPath}` : ""}`
          : (lm?.displayPath || pa.displayPath || ""),
        badgeText: pa.badgeText,
        isWorkspace: pa.isWorkspace,
        conversationCount: pa._convSet.size,
        tokenCount: pa.tokenCount,
        inputTok: pa.inputTok,
        outTok: pa.outTok,
        cacheRead: pa.cacheRead,
        requests: pa.requests
      };
    })
    .sort((a, b) => b.tokenCount - a.tokenCount || b.conversationCount - a.conversationCount || a.name.localeCompare(b.name));

  const acctTotals = new Map();
  for (const dt of Object.keys(dailyAccountStats)) {
    for (const em of Object.keys(dailyAccountStats[dt])) {
      const it = dailyAccountStats[dt][em];
      const convIds = Array.from(it._convSet);
      dailyAccountStats[dt][em] = {
        inTok: it.inTok,
        outTok: it.outTok,
        cacheRead: it.cacheRead,
        thinkTok: it.thinkTok,
        cost: safeFloat(it.cost),
        requests: it.requests,
        conversationIds: convIds
      };
      const agg = acctTotals.get(em) || {
        account: em,
        totalTokens: 0,
        inputTok: 0,
        outTok: 0,
        cacheRead: 0,
        thinkTok: 0,
        cost: 0,
        requests: 0,
        convSet: new Set()
      };
      agg.inputTok += it.inTok;
      agg.outTok += it.outTok;
      agg.cacheRead += it.cacheRead;
      agg.thinkTok += it.thinkTok;
      agg.totalTokens += it.inTok + it.outTok + it.cacheRead;
      agg.cost += it.cost;
      agg.requests += it.requests;
      for (const cid of convIds) agg.convSet.add(cid);
      acctTotals.set(em, agg);
    }
  }

  const localAcctMeta = new Map((localOverview?.accountDistribution || []).map((a) => [a.account, a]));
  const accountDistribution = Array.from(acctTotals.values())
    .map((a) => {
      const lm = localAcctMeta.get(a.account);
      const convIds = Array.from(a.convSet);
      return {
        account: a.account,
        totalTokens: a.totalTokens,
        inputTok: a.inputTok,
        outTok: a.outTok,
        cacheRead: a.cacheRead,
        thinkTok: a.thinkTok,
        cost: safeFloat(a.cost),
        requests: a.requests,
        convIds,
        conversationCount: convIds.length,
        isCurrent: Boolean(lm?.isCurrent),
        isUntracked: Boolean(lm?.isUntracked || a.account.toLowerCase().includes("untracked")),
        quotaCapacity: lm?.quotaCapacity,
        userTier: lm?.userTier,
        planName: lm?.planName,
        planDetails: lm?.planDetails
      };
    })
    .sort((a, b) => {
      if (a.isUntracked !== b.isUntracked) return a.isUntracked ? 1 : -1;
      if (Math.abs((b.cost || 0) - (a.cost || 0)) > 0.0001) return (b.cost || 0) - (a.cost || 0);
      return b.totalTokens - a.totalTokens || b.requests - a.requests;
    });

  const machinesList = Array.from(machineMetaMap.values()).sort((a, b) => (b.totalTokens || 0) - (a.totalTokens || 0));
  const grandTotalTokens = machinesList.reduce((acc, m) => acc + (m.totalTokens || 0), 0);
  const machinesWithShare = machinesList.map((m) => ({
    ...m,
    sharePct: grandTotalTokens > 0 ? Math.round((m.totalTokens / grandTotalTokens) * 1000) / 10 : 0
  }));

  const sortedTimeSeries = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  let totIn = 0;
  let totOut = 0;
  let totCache = 0;
  let totThink = 0;
  let totReqs = 0;
  for (const d of sortedTimeSeries) {
    totIn += d.inputTok;
    totOut += d.outTok;
    totCache += d.cacheRead;
    totThink += d.thinkTok;
    totReqs += d.requests;
  }

  return {
    timeRangeSeries: sortedTimeSeries,
    hourlySeries: Array.from(hourMap.values()).sort((a, b) => a.hourKey.localeCompare(b.hourKey)),
    dailyModelStats,
    hourlyModelStats,
    dailyToolStats,
    dailyProjectStats,
    projects,
    topProjects: projects.slice(0, 5).map((p) => ({
      projectId: p.name,
      conversationCount: p.conversationCount,
      tokenCount: p.tokenCount
    })),
    dailyAccountStats,
    accountDistribution,
    totalConversations: allConvIds.size,
    totalRequests: totReqs,
    totalTokens: {
      input: totIn,
      output: totOut,
      cacheRead: totCache,
      thinking: totThink,
      total: totIn + totOut + totCache
    },
    _cloudMeta: {
      scope,
      dialect: ds?.dialect || "",
      serverVersion: ds?.serverVersion || "",
      syncedAt: ds?.syncedAt || 0,
      offlineCache: Boolean(offlineCache),
      machineCount: machinesWithShare.length,
      machines: machinesWithShare,
      integrity: {
        ...verified.integrity,
        triggersActive: Boolean(triggersActive)
      }
    }
  };
}

/* ============================================================================
 * 5. 管理器封装（配置持久化 + 0600 凭据隔离 + 防篡改锁 + 缓存降级 + 定时后台同步）
 * ============================================================================ */

export function createCloudDbSyncManager({
  dataDir,
  appVersion = "",
  getLocalOverview = null,
  autoSyncIntervalMs = 5 * 60 * 1000,
  disableAutoTimer = false
} = {}) {
  const cfgPath = path.join(dataDir, "cloud-db-config.json");
  const secretPath = path.join(dataDir, "cloud-db-secret.json");
  const cachePath = path.join(dataDir, "cloud-analytics-cache.json");

  let syncing = false;
  let inflightSyncPromise = null;
  let lastError = "";
  let lastSyncAt = 0;
  let lastUploadCounts = null;
  let timer = null;
  let startupTimer = null;

  function loadCfg() {
    const raw = readJsonSafe(cfgPath, {});
    let machineId = String(raw.machineId || "").trim();
    if (!machineId) {
      machineId = `gh-${crypto.randomBytes(6).toString("hex")}`;
      try {
        writeJsonSafe(cfgPath, {
          ...raw,
          machineId,
          machineName: String(raw.machineName || os.hostname() || "本机").trim()
        });
      } catch {}
    }
    return {
      machineId,
      machineName: String(raw.machineName || os.hostname() || "本机").trim(),
      autoSync: raw.autoSync !== false,
      tablePrefix: sanitizePrefix(raw.tablePrefix || DEFAULT_TABLE_PREFIX),
      lastSyncAt: safeInt(raw.lastSyncAt || lastSyncAt),
      // 防篡改锁默认强制常驻启用，禁止关闭或解锁
      integrityLocked: true,
      triggersActive: Boolean(raw.triggersActive),
      sealedAt: safeInt(raw.sealedAt || 0)
    };
  }

  function loadSecrets() {
    const s = readJsonSafe(secretPath, {});
    return {
      databaseUrl: String(s.databaseUrl || "").trim(),
      integritySecret: String(s.integritySecret || "").trim()
    };
  }

  function saveSecrets(patch = {}) {
    const cur = loadSecrets();
    const next = {
      databaseUrl: typeof patch.databaseUrl === "string" ? patch.databaseUrl : cur.databaseUrl,
      integritySecret: typeof patch.integritySecret === "string" ? patch.integritySecret : cur.integritySecret
    };
    writeJsonSafe(secretPath, next, 0o600);
    return next;
  }

  function loadSecretUrl() {
    return loadSecrets().databaseUrl;
  }

  function loadIntegritySecret() {
    return loadSecrets().integritySecret;
  }

  function loadCachedDataset() {
    const c = readJsonSafe(cachePath, null);
    return c && typeof c === "object" ? c : null;
  }

  function getState() {
    const cfg = loadCfg();
    const secrets = loadSecrets();
    const rawUrl = secrets.databaseUrl;
    const integritySecret = secrets.integritySecret;
    const cached = loadCachedDataset();
    let parsed = null;
    try {
      parsed = rawUrl ? parseDatabaseUrl(rawUrl) : null;
    } catch {}

    let machines = Array.isArray(cached?.machines) ? cached.machines : [];
    const lockedActive = Boolean(parsed);
    let integritySummary = {
      locked: lockedActive,
      verifiedRows: 0,
      rejectedRows: 0,
      tamperedMachines: [],
      deleteDetectedMachines: [],
      triggersActive: Boolean(cfg.triggersActive)
    };
    if (lockedActive && integritySecret && cached) {
      const check = verifyCloudDatasetIntegrity(cached, integritySecret, { localMachineId: cfg.machineId });
      machines = check.machines;
      integritySummary = {
        ...check.integrity,
        triggersActive: Boolean(cfg.triggersActive)
      };
    }

    return {
      ok: true,
      configured: Boolean(parsed),
      dialect: parsed?.dialect || "",
      maskedUrl: rawUrl ? maskDatabaseUrl(rawUrl) : "",
      machineId: cfg.machineId,
      machineName: cfg.machineName,
      autoSync: cfg.autoSync,
      tablePrefix: cfg.tablePrefix,
      syncing,
      lastSyncAt: lastSyncAt || cfg.lastSyncAt || cached?.syncedAt || 0,
      lastError,
      lastUploadCounts,
      machines: machines.map((m) => ({
        machineId: m.machineId,
        machineName: m.machineName,
        platform: m.platform,
        appVersion: m.appVersion,
        lastSyncAt: m.lastSyncAt
      })),
      integrityLocked: lockedActive,
      hasIntegritySecret: Boolean(integritySecret),
      integrityFingerprint: integritySecret ? computeSecretFingerprint(integritySecret) : "",
      triggersActive: Boolean(cfg.triggersActive),
      sealedAt: cfg.sealedAt || 0,
      integritySummary
    };
  }

  function saveConfig(patch = {}) {
    const cur = loadCfg();
    const next = {
      machineId: cur.machineId,
      machineName: typeof patch.machineName === "string" && patch.machineName.trim()
        ? patch.machineName.trim().slice(0, 64)
        : cur.machineName,
      autoSync: typeof patch.autoSync === "boolean" ? patch.autoSync : cur.autoSync,
      tablePrefix: typeof patch.tablePrefix === "string" && patch.tablePrefix.trim()
        ? sanitizePrefix(patch.tablePrefix)
        : cur.tablePrefix,
      lastSyncAt: cur.lastSyncAt,
      integrityLocked: true,
      triggersActive: cur.triggersActive,
      sealedAt: cur.sealedAt
    };

    if (patch.clearUrl === true) {
      saveSecrets({ databaseUrl: "" });
      next.triggersActive = false;
      next.sealedAt = 0;
      lastError = "";
    } else if (typeof patch.databaseUrl === "string") {
      const trimmed = patch.databaseUrl.trim();
      if (trimmed) {
        parseDatabaseUrl(trimmed); // 校验格式，非法直接抛错
        const prevUrl = loadSecretUrl();
        saveSecrets({ databaseUrl: trimmed });
        if (trimmed !== prevUrl) {
          next.sealedAt = 0;
          next.triggersActive = false;
        }
        lastError = "";
      }
    }

    if (typeof patch.integritySecret === "string" && patch.integritySecret.trim()) {
      const trimmedSecret = patch.integritySecret.trim();
      if (trimmedSecret.length < 8) {
        throw new Error("防篡改锁口令长度不能少于 8 位");
      }
      saveSecrets({ integritySecret: trimmedSecret });
    }

    writeJsonSafe(cfgPath, next);
    return getState();
  }

  /**
   * 强制默认开启防篡改锁的自动引导逻辑：
   * - 云端尚无任何已签名设备：自动生成 32 位防伪口令、一次性封存现有全部记录并挂上数据库写锁触发器；
   * - 云端已被其他设备锁定而本机未配口令：严格阻断写入并提示填入第一台设备的共享锁口令，绝不覆写云端锁。
   */
  async function ensureDefaultIntegrityLock(parsed, cfg) {
    let secret = loadIntegritySecret();
    if (!secret) {
      const probe = await inspectCloudLockPresence(parsed, { prefix: cfg.tablePrefix });
      if (probe.signedCount > 0) {
        throw new Error("检测到云端数据库已由其他设备启用防篡改锁，请从第一台设备点「复制锁口令」并粘贴到本机「多机口令」应用后再同步");
      }
      secret = crypto.randomBytes(16).toString("hex");
      saveSecrets({ integritySecret: secret });
      const sealRes = await sealAndLockCloudDb(parsed, {
        prefix: cfg.tablePrefix,
        integritySecret: secret,
        installTriggers: true
      });
      writeJsonSafe(cfgPath, {
        ...loadCfg(),
        integrityLocked: true,
        triggersActive: Boolean(sealRes.triggersActive),
        sealedAt: sealRes.sealedAt
      });
      return { secret, autoSealed: true, triggersActive: Boolean(sealRes.triggersActive) };
    }

    if (!cfg.sealedAt) {
      const probe = await inspectCloudLockPresence(parsed, { prefix: cfg.tablePrefix });
      if (probe.signedCount === 0) {
        const sealRes = await sealAndLockCloudDb(parsed, {
          prefix: cfg.tablePrefix,
          integritySecret: secret,
          installTriggers: true
        });
        writeJsonSafe(cfgPath, {
          ...loadCfg(),
          integrityLocked: true,
          triggersActive: Boolean(sealRes.triggersActive),
          sealedAt: sealRes.sealedAt
        });
        return { secret, autoSealed: true, triggersActive: Boolean(sealRes.triggersActive) };
      }
      // 第二台设备已填入共享口令，直接认可云端既有封存状态，绝不重签云端外部记录
      writeJsonSafe(cfgPath, {
        ...loadCfg(),
        integrityLocked: true,
        triggersActive: true,
        sealedAt: Date.now()
      });
    }
    return { secret, autoSealed: false, triggersActive: Boolean(loadCfg().triggersActive) };
  }

  async function testConnection(override = {}) {
    const cfg = loadCfg();
    const rawUrl = typeof override.databaseUrl === "string" && override.databaseUrl.trim()
      ? override.databaseUrl.trim()
      : loadSecretUrl();
    if (!rawUrl) {
      return { ok: false, error: "请先输入数据库连接串（mysql://、postgresql:// 或 sqlite://）" };
    }
    try {
      const parsed = parseDatabaseUrl(rawUrl);
      const prefix = override.tablePrefix ? sanitizePrefix(override.tablePrefix) : cfg.tablePrefix;
      const res = await testCloudDbConnection(parsed, {
        prefix,
        integritySecret: loadIntegritySecret()
      });
      return { ...res, maskedUrl: maskDatabaseUrl(rawUrl) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function syncNow(override = {}) {
    if (inflightSyncPromise) return await inflightSyncPromise;
    const cfg = loadCfg();
    const rawUrl = typeof override.databaseUrl === "string" && override.databaseUrl.trim()
      ? override.databaseUrl.trim()
      : loadSecretUrl();
    if (!rawUrl) {
      return { ok: false, error: "尚未配置远端数据库连接串" };
    }
    syncing = true;
    inflightSyncPromise = (async () => {
      try {
        const parsed = parseDatabaseUrl(rawUrl);
        // 强制默认开启并引导防篡改锁（首次自动封存历史数据并挂写锁触发器，多机冲突安全拦截）
        const lockBoot = await ensureDefaultIntegrityLock(parsed, cfg);
        const localOv = override.localOverview || (typeof getLocalOverview === "function" ? getLocalOverview(false) : null);
        const res = await runCloudSyncOnce(parsed, localOv, {
          machineId: cfg.machineId,
          machineName: cfg.machineName,
          platform: process.platform,
          appVersion
        }, {
          prefix: cfg.tablePrefix,
          integritySecret: lockBoot.secret
        });
        lastSyncAt = res.syncedAt;
        lastError = "";
        lastUploadCounts = res.uploaded;
        const latestCfg = loadCfg();
        writeJsonSafe(cfgPath, { ...latestCfg, lastSyncAt: res.syncedAt, integrityLocked: true });
        writeJsonSafe(cachePath, res.dataset);

        const stateAfter = getState();
        return {
          ok: true,
          dialect: res.dialect,
          serverVersion: res.serverVersion,
          syncedAt: res.syncedAt,
          uploaded: res.uploaded,
          autoSealed: lockBoot.autoSealed,
          machineCount: stateAfter.machines.length,
          machines: stateAfter.machines,
          integrity: stateAfter.integritySummary
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        return { ok: false, error: lastError };
      } finally {
        syncing = false;
        inflightSyncPromise = null;
      }
    })();
    return await inflightSyncPromise;
  }

  /**
   * 仅刷新重装数据库写锁触发器（绝不给外部未签名/篡改行补签）
   */
  async function rearmTriggers() {
    const cfg = loadCfg();
    const rawUrl = loadSecretUrl();
    if (!rawUrl) {
      return { ok: false, error: "请先保存数据库连接串" };
    }
    try {
      const parsed = parseDatabaseUrl(rawUrl);
      const lockBoot = await ensureDefaultIntegrityLock(parsed, cfg);
      const res = await rearmWriteLockTriggers(parsed, {
        prefix: cfg.tablePrefix,
        integritySecret: lockBoot.secret
      });
      writeJsonSafe(cfgPath, {
        ...loadCfg(),
        integrityLocked: true,
        triggersActive: Boolean(res.triggersActive)
      });
      return {
        ok: true,
        triggersActive: Boolean(res.triggersActive),
        triggerCount: res.triggerCount || 0,
        fingerprint: computeSecretFingerprint(lockBoot.secret),
        state: getState()
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  function manageIntegritySecret(opts = {}) {
    if (opts.action === "export") {
      const secret = loadIntegritySecret();
      if (!secret) return { ok: false, error: "尚未生成防篡改锁口令，请先点击「立即同步」自动初始化写锁" };
      return { ok: true, secret, fingerprint: computeSecretFingerprint(secret) };
    }
    if (typeof opts.secret === "string" && opts.secret.trim()) {
      const trimmed = opts.secret.trim();
      if (trimmed.length < 8) {
        return { ok: false, error: "防篡改锁口令长度不能少于 8 位" };
      }
      saveSecrets({ integritySecret: trimmed });
      const cur = loadCfg();
      writeJsonSafe(cfgPath, { ...cur, integrityLocked: true, sealedAt: 0 });
      lastError = "";
      return { ok: true, fingerprint: computeSecretFingerprint(trimmed), state: getState() };
    }
    return { ok: false, error: "无效的锁口令操作" };
  }

  async function removeRemoteMachine(opts = {}) {
    const targetMachineId = String(opts.machineId || "").trim();
    if (!targetMachineId) {
      return { ok: false, error: "请指定要移除的远端设备 ID" };
    }
    const cfg = loadCfg();
    const rawUrl = loadSecretUrl();
    if (!rawUrl) {
      return { ok: false, error: "尚未配置远端数据库连接串" };
    }
    try {
      const parsed = parseDatabaseUrl(rawUrl);
      const integritySecret = loadIntegritySecret();
      await removeRemoteMachineFromCloudDb(parsed, targetMachineId, {
        prefix: cfg.tablePrefix,
        integritySecret
      });

      // 从本地缓存同步移除，确保 UI 即刻响应
      const cached = loadCachedDataset();
      if (cached) {
        const nextCached = {
          ...cached,
          machines: (cached.machines || []).filter((m) => m.machineId !== targetMachineId),
          dailyRows: (cached.dailyRows || []).filter((r) => r.machineId !== targetMachineId),
          hourlyRows: (cached.hourlyRows || []).filter((r) => r.machineId !== targetMachineId),
          breakdownRows: (cached.breakdownRows || []).filter((r) => r.machineId !== targetMachineId)
        };
        writeJsonSafe(cachePath, nextCached);
      }

      return {
        ok: true,
        removedMachineId: targetMachineId,
        removedLocal: targetMachineId === cfg.machineId,
        state: getState()
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function syncIfStale({ maxAgeMs = 45000, force = false } = {}) {
    if (!loadSecretUrl()) return { ok: false, skipped: true };
    const cfg = loadCfg();
    const cached = loadCachedDataset();
    const latestTs = lastSyncAt || cfg.lastSyncAt || cached?.syncedAt || 0;
    const age = Date.now() - latestTs;
    if (!force && cached && latestTs > 0 && age < maxAgeMs) {
      return { ok: true, skipped: true, syncedAt: latestTs };
    }
    return await syncNow();
  }

  function getMergedOverview({ scope = "merged", localOverview = null } = {}) {
    const cfg = loadCfg();
    const cached = loadCachedDataset();
    const rawUrl = loadSecretUrl();
    const liveLocal = localOverview || (typeof getLocalOverview === "function" ? getLocalOverview(false) : null);
    if (!rawUrl || !cached) {
      return {
        ok: true,
        configured: Boolean(rawUrl),
        hasCloudData: Boolean(cached),
        data: liveLocal || null
      };
    }
    const merged = mergeCloudDatasetToOverview(cached, {
      scope,
      localOverview: liveLocal,
      localMachineId: cfg.machineId,
      localMachineName: cfg.machineName,
      offlineCache: Boolean(lastError),
      integrityLocked: true,
      integritySecret: loadIntegritySecret(),
      triggersActive: Boolean(cfg.triggersActive)
    });
    return {
      ok: true,
      configured: true,
      hasCloudData: true,
      lastError,
      data: merged
    };
  }

  if (!disableAutoTimer && autoSyncIntervalMs > 0) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      try {
        const cfg = loadCfg();
        if (!cfg.autoSync || !loadSecretUrl() || syncing) return;
        syncNow().catch(() => {});
      } catch {}
    }, 3500);
    startupTimer.unref?.();

    timer = setInterval(() => {
      try {
        const cfg = loadCfg();
        if (!cfg.autoSync || !loadSecretUrl() || syncing) return;
        syncNow().catch(() => {});
      } catch {}
    }, autoSyncIntervalMs);
    timer.unref?.();
  }

  return {
    getState,
    saveConfig,
    testConnection,
    syncNow,
    syncIfStale,
    getMergedOverview,
    rearmTriggers,
    manageIntegritySecret,
    removeRemoteMachine,
    getDdl: (dialect) => {
      const cfg = loadCfg();
      return { ok: true, dialect: dialect || "mysql", tablePrefix: cfg.tablePrefix, sql: getSchemaDdl(dialect || "mysql", cfg.tablePrefix) };
    },
    getLockIsolationSql: (dialect) => {
      const cfg = loadCfg();
      return { ok: true, dialect: dialect || "mysql", tablePrefix: cfg.tablePrefix, sql: getDbPrivilegeIsolationSql(dialect || "mysql", cfg.tablePrefix) };
    },
    close: () => {
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
}
