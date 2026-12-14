import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const READ_CACHE_TTL_MS = 4000;
const WINCRED_SCRIPT_TIMEOUT_MS = 12000;
const DEFAULT_PERSIST_LOCAL_MACHINE = 2;

const WIN_CRED_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class AgWinCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct FILETIME {
    public uint dwLowDateTime;
    public uint dwHighDateTime;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credentialPtr);

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool CredWriteW(ref CREDENTIAL userCredential, uint flags);

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool CredEnumerateW(string filter, uint flags, out uint count, out IntPtr credentialsPtr);

  [DllImport("advapi32.dll", SetLastError = false)]
  private static extern void CredFree(IntPtr buffer);

  public class ReadResult {
    public bool Found;
    public string TargetName;
    public string UserName;
    public uint Persist;
    public string BlobBase64;
  }

  private static bool LooksLikeOAuthBlob(byte[] bytes) {
    if (bytes == null || bytes.Length == 0) return false;
    string u8 = Encoding.UTF8.GetString(bytes).Trim();
    if (LooksLikeOAuthString(u8)) return true;
    if (bytes.Length >= 2 && bytes.Length % 2 == 0) {
      string u16 = Encoding.Unicode.GetString(bytes).TrimEnd('\\0').Trim();
      if (LooksLikeOAuthString(u16)) return true;
    }
    return false;
  }

  private static bool LooksLikeOAuthString(string s) {
    if (string.IsNullOrEmpty(s)) return false;
    if (s.StartsWith("go-keyring-base64:", StringComparison.Ordinal)) return true;
    if (s.StartsWith("{", StringComparison.Ordinal) &&
        (s.Contains("id_token_email") || s.Contains("refresh_token") || s.Contains("access_token"))) {
      return true;
    }
    return false;
  }

  private static ReadResult ExtractFromPtr(IntPtr credPtr) {
    CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(credPtr, typeof(CREDENTIAL));
    if (cred.Type != 1 || cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) {
      return null;
    }
    byte[] blob = new byte[cred.CredentialBlobSize];
    Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
    return new ReadResult {
      Found = true,
      TargetName = cred.TargetName ?? "",
      UserName = cred.UserName ?? "",
      Persist = cred.Persist,
      BlobBase64 = Convert.ToBase64String(blob)
    };
  }

  private static bool IsLikelyAntigravityTarget(string targetName, bool strictWildcard) {
    string t = (targetName ?? "").Trim();
    if (string.IsNullOrEmpty(t)) return false;
    bool hasAntigravity = t.IndexOf("antigravity", StringComparison.OrdinalIgnoreCase) >= 0;
    bool hasGemini = t.IndexOf("gemini", StringComparison.OrdinalIgnoreCase) >= 0;
    bool hasOtherApp =
      t.IndexOf("mcp", StringComparison.OrdinalIgnoreCase) >= 0 ||
      t.IndexOf("plugin", StringComparison.OrdinalIgnoreCase) >= 0 ||
      t.IndexOf("gemini-cli", StringComparison.OrdinalIgnoreCase) >= 0;
    if (!hasAntigravity && hasOtherApp) return false;
    if (strictWildcard) {
      return (hasAntigravity || hasGemini) && !hasOtherApp;
    }
    return true;
  }

  public static ReadResult TryReadTargets(string[] targets, string[] enumFilters) {
    if (targets != null) {
      foreach (string t in targets) {
        if (string.IsNullOrEmpty(t)) continue;
        IntPtr ptr;
        if (CredReadW(t, 1, 0, out ptr)) {
          try {
            ReadResult rr = ExtractFromPtr(ptr);
            if (rr != null) return rr;
          } finally {
            CredFree(ptr);
          }
        }
      }
    }
    if (enumFilters != null) {
      foreach (string filter in enumFilters) {
        uint count = 0;
        IntPtr arrayPtr = IntPtr.Zero;
        bool strictWildcard = string.IsNullOrEmpty(filter);
        string nativeFilter = strictWildcard ? null : filter;
        if (CredEnumerateW(nativeFilter, 0, out count, out arrayPtr)) {
          try {
            for (int i = 0; i < (int)count; i++) {
              IntPtr pCred = Marshal.ReadIntPtr(arrayPtr, i * IntPtr.Size);
              if (pCred == IntPtr.Zero) continue;
              CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(pCred, typeof(CREDENTIAL));
              if (cred.Type != 1 || cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) continue;
              if (!IsLikelyAntigravityTarget(cred.TargetName, strictWildcard)) continue;
              byte[] blob = new byte[cred.CredentialBlobSize];
              Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
              if (LooksLikeOAuthBlob(blob)) {
                return new ReadResult {
                  Found = true,
                  TargetName = cred.TargetName ?? "",
                  UserName = cred.UserName ?? "",
                  Persist = cred.Persist,
                  BlobBase64 = Convert.ToBase64String(blob)
                };
              }
            }
          } finally {
            CredFree(arrayPtr);
          }
        }
      }
    }
    return new ReadResult { Found = false };
  }

  public static int WriteGeneric(string targetName, string userName, uint persist, byte[] blobBytes) {
    IntPtr blobPtr = IntPtr.Zero;
    try {
      if (blobBytes != null && blobBytes.Length > 0) {
        blobPtr = Marshal.AllocCoTaskMem(blobBytes.Length);
        Marshal.Copy(blobBytes, 0, blobPtr, blobBytes.Length);
      }
      CREDENTIAL cred = new CREDENTIAL();
      cred.Flags = 0;
      cred.Type = 1;
      cred.TargetName = targetName;
      cred.Comment = null;
      cred.CredentialBlobSize = (uint)(blobBytes != null ? blobBytes.Length : 0);
      cred.CredentialBlob = blobPtr;
      cred.Persist = persist > 0 ? persist : 2;
      cred.AttributeCount = 0;
      cred.Attributes = IntPtr.Zero;
      cred.TargetAlias = null;
      cred.UserName = string.IsNullOrEmpty(userName) ? null : userName;
      if (!CredWriteW(ref cred, 0)) {
        return Marshal.GetLastWin32Error();
      }
      return 0;
    } finally {
      if (blobPtr != IntPtr.Zero) {
        Marshal.FreeCoTaskMem(blobPtr);
      }
    }
  }
}
"@

if (-not ("AgWinCred" -as [type])) {
  Add-Type -TypeDefinition $code -Language CSharp
}

$mode = $env:AG_WINCRED_MODE
if ($mode -eq "find") {
  $svc = $env:AG_WINCRED_SERVICE
  $acct = $env:AG_WINCRED_ACCOUNT
  $hint = $env:AG_WINCRED_HINT_TARGET
  $targets = @()
  if ($svc -and $acct) {
    $targets += "$svc\`:$acct"
    $targets += "LegacyGeneric:target=$svc\`:$acct"
    $targets += "$svc-$acct"
  }
  if ($hint -and ($targets -notcontains $hint)) { $targets += $hint }
  $filters = @()
  if ($svc) { $filters += "$svc*" }
  if ($acct) { $filters += "*$acct*" }
  $filters += ""
  $res = [AgWinCred]::TryReadTargets($targets, $filters)
  $res | ConvertTo-Json -Compress
} elseif ($mode -eq "add") {
  $target = $env:AG_WINCRED_TARGET
  $user = $env:AG_WINCRED_USER
  $persist = [uint32]([int]$env:AG_WINCRED_PERSIST)
  $bytes = [Convert]::FromBase64String($env:AG_WINCRED_BLOB_B64)
  $err = [AgWinCred]::WriteGeneric($target, $user, $persist, $bytes)
  @{ ok = ($err -eq 0); win32Error = $err } | ConvertTo-Json -Compress
} else {
  @{ ok = $false; error = "unknown mode" } | ConvertTo-Json -Compress
}
`;

let encodedScriptCache = "";
function getEncodedPsScript() {
  if (!encodedScriptCache) {
    encodedScriptCache = Buffer.from(WIN_CRED_PS_SCRIPT, "utf16le").toString("base64");
  }
  return encodedScriptCache;
}

function extractEmailFromIdToken(idToken) {
  if (typeof idToken !== "string" || !idToken.includes(".")) return "";
  try {
    const parts = idToken.split(".");
    if (parts.length < 2) return "";
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof claims?.email === "string" && claims.email.includes("@") ? claims.email.trim() : "";
  } catch {
    return "";
  }
}

/**
 * 解析 Antigravity Keychain / 凭据管理器令牌（兼容新版无 id_token_email 格式）。
 * @param {string} raw
 * @param {string} [fallbackEmail=""]
 * @returns {{ email: string, payload: string, rawJson: object } | null}
 */
export function parseKeychainPayload(raw, fallbackEmail = "") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  let jsonText = trimmed;
  if (trimmed.startsWith("go-keyring-base64:")) {
    try {
      jsonText = Buffer.from(trimmed.slice(18), "base64").toString("utf8");
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") return null;
    const directEmail =
      parsed.id_token_email ||
      parsed.email ||
      parsed.token?.id_token_email ||
      extractEmailFromIdToken(parsed.token?.id_token || parsed.id_token);
    if (typeof directEmail === "string" && directEmail.includes("@")) {
      return { email: directEmail.trim(), payload: trimmed, rawJson: parsed };
    }
    const hasOAuthToken = Boolean(
      parsed.token?.refresh_token ||
      parsed.token?.access_token ||
      parsed.refresh_token ||
      parsed.access_token
    );
    const fb = String(fallbackEmail || "").trim();
    if (hasOAuthToken && fb.includes("@")) {
      return { email: fb, payload: trimmed, rawJson: parsed };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 判断缓存 Keychain 凭据的 access_token 是否已过期或即将过期。
 * @param {string} rawPayload
 * @param {number} [bufferMs=300000]
 * @param {number} [now=Date.now()]
 * @returns {boolean}
 */
export function isTokenExpiringSoon(rawPayload, bufferMs = 5 * 60 * 1000, now = Date.now()) {
  const parsed = parseKeychainPayload(rawPayload, "probe@local");
  if (!parsed || !parsed.rawJson || typeof parsed.rawJson !== "object") return true;
  const rawJson = parsed.rawJson;
  const accessToken = rawJson.token?.access_token || rawJson.access_token;
  if (typeof accessToken !== "string" || !accessToken.trim()) return true;
  const expiryRaw = rawJson.token?.expiry || rawJson.expiry;
  if (typeof expiryRaw !== "string" || !expiryRaw.trim()) return false;
  const expMs = Date.parse(expiryRaw);
  if (!Number.isFinite(expMs)) return false;
  return expMs <= now + bufferMs;
}

/**
 * 切号写入前生成全新随机 writer_id 并补全 id_token_email，防止被旧语言服务或缓存覆盖回弹；
 * 若提供 tokenPatch，同步更新 access_token 与 expiry。
 * @param {string} rawPayload
 * @param {string} targetEmail
 * @param {{ access_token?: string, expiry?: string } | null} [tokenPatch=null]
 * @returns {string}
 */
export function prepareSwitchPayload(rawPayload, targetEmail, tokenPatch = null) {
  const trimmed = String(rawPayload || "").trim();
  if (!trimmed) return "";
  const isB64 = trimmed.startsWith("go-keyring-base64:");
  const jsonText = isB64 ? Buffer.from(trimmed.slice(18), "base64").toString("utf8") : trimmed;
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") return trimmed;
    const next = { ...parsed, writer_id: crypto.randomBytes(32).toString("base64url") };
    const cleanEmail = String(targetEmail || "").trim();
    if (cleanEmail.includes("@")) {
      next.id_token_email = cleanEmail;
    }
    if (
      tokenPatch &&
      typeof tokenPatch === "object" &&
      typeof tokenPatch.access_token === "string" &&
      tokenPatch.access_token.trim()
    ) {
      const freshTok = tokenPatch.access_token.trim();
      const freshExpiry =
        typeof tokenPatch.expiry === "string" && tokenPatch.expiry.trim() ? tokenPatch.expiry.trim() : "";
      if (next.token && typeof next.token === "object") {
        next.token = { ...next.token, access_token: freshTok };
        if (freshExpiry) next.token.expiry = freshExpiry;
      } else {
        next.access_token = freshTok;
        if (freshExpiry) next.expiry = freshExpiry;
      }
    }
    const serialized = JSON.stringify(next);
    return isB64 ? `go-keyring-base64:${Buffer.from(serialized, "utf8").toString("base64")}` : serialized;
  } catch {
    return trimmed;
  }
}

/**
 * 检测本机是否已启用 Antigravity 2.40.0+ 统一会话（~/.gemini/antigravity-unified-session）。
 * @param {string} [homeDir=os.homedir()]
 * @returns {boolean}
 */
export function isUnifiedSessionActive(homeDir = os.homedir()) {
  const dir = String(homeDir || "").trim();
  if (!dir) return false;
  try {
    return fs.existsSync(path.join(dir, ".gemini", "antigravity-unified-session"));
  } catch {
    return false;
  }
}

/**
 * 在写入统一会话凭据项前确保载荷包含 unified 标记。
 * @param {string} rawPayload
 * @param {boolean} [unified=true]
 * @returns {string}
 */
export function ensureUnifiedPayload(rawPayload, unified = true) {
  const trimmed = String(rawPayload || "").trim();
  if (!trimmed || !unified) return trimmed;
  const isB64 = trimmed.startsWith("go-keyring-base64:");
  const jsonText = isB64 ? Buffer.from(trimmed.slice(18), "base64").toString("utf8") : trimmed;
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") return trimmed;
    const next = { ...parsed, unified: true };
    const serialized = JSON.stringify(next);
    return isB64 ? `go-keyring-base64:${Buffer.from(serialized, "utf8").toString("base64")}` : serialized;
  } catch {
    return trimmed;
  }
}

/**
 * 判断凭据是否为 Antigravity 2.40.0+ 原生统一会话 OAuth 令牌（由宿主 language_server 独立 OAuth 客户端管理刷新）。
 * 特征：unified === true、存在非空 refresh_token，且 token 对象不含旧版 Node OAuth 写入的 expires_in 字段。
 * @param {string|object} payloadOrParsed
 * @returns {boolean}
 */
export function isNativeUnifiedOAuthPayload(payloadOrParsed) {
  const parsed =
    typeof payloadOrParsed === "string"
      ? parseKeychainPayload(payloadOrParsed)
      : payloadOrParsed && typeof payloadOrParsed === "object"
        ? payloadOrParsed
        : null;
  const raw = parsed?.rawJson && typeof parsed.rawJson === "object" ? parsed.rawJson : parsed;
  if (!raw || typeof raw !== "object" || raw.unified !== true) return false;
  const tok = raw.token && typeof raw.token === "object" ? raw.token : null;
  if (!tok || Object.prototype.hasOwnProperty.call(tok, "expires_in")) return false;
  const rt = tok.refresh_token || raw.refresh_token;
  return typeof rt === "string" && rt.trim().length > 0;
}

function replaceSecurityFlagValue(args = [], flag = "", nextValue = "") {
  const list = Array.isArray(args) ? [...args] : [];
  for (let i = 0; i < list.length - 1; i++) {
    if (String(list[i] || "") === flag) {
      list[i + 1] = nextValue;
      return list;
    }
  }
  return list;
}

function looksLikeValidPayloadString(str) {
  const s = String(str || "").trim();
  if (!s) return false;
  if (s.startsWith("go-keyring-base64:")) {
    try {
      const decoded = Buffer.from(s.slice(18), "base64").toString("utf8");
      const obj = JSON.parse(decoded);
      const email = obj?.id_token_email || obj?.email || obj?.token?.id_token_email;
      if (typeof email === "string" && email.includes("@")) return true;
      return Boolean(obj?.token?.refresh_token || obj?.token?.access_token || obj?.refresh_token);
    } catch {
      return true;
    }
  }
  if (s.startsWith("{")) {
    try {
      const obj = JSON.parse(s);
      const email = obj?.id_token_email || obj?.email || obj?.token?.id_token_email;
      if (typeof email === "string" && email.includes("@")) return true;
      return Boolean(obj?.token?.refresh_token || obj?.token?.access_token || obj?.refresh_token);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * 自动识别并解码 Windows CredentialBlob（兼容 UTF-8 与 UTF-16LE）。
 * @param {Buffer|Uint8Array|string} input
 * @returns {{ payload: string, encoding: "utf8"|"utf16le" } | null}
 */
export function decodeWinCredBlob(input) {
  if (input === null || input === undefined) return null;
  const buf = Buffer.isBuffer(input)
    ? input
    : typeof input === "string"
    ? Buffer.from(input, "utf8")
    : Buffer.from(input);
  if (buf.length === 0) return null;

  const u8 = buf.toString("utf8").replace(/\u0000+$/, "").trim();
  if (!u8.includes("\u0000") && looksLikeValidPayloadString(u8)) {
    return { payload: u8, encoding: "utf8" };
  }

  if (buf.length >= 2 && buf.length % 2 === 0) {
    const u16 = buf.toString("utf16le").replace(/\u0000+$/, "").trim();
    if (looksLikeValidPayloadString(u16)) {
      return { payload: u16, encoding: "utf16le" };
    }
    let oddZeroCount = 0;
    const samplePairs = Math.min(32, Math.floor(buf.length / 2));
    for (let i = 0; i < samplePairs; i++) {
      if (buf[i * 2 + 1] === 0 && buf[i * 2] !== 0) oddZeroCount++;
    }
    if (samplePairs > 0 && oddZeroCount / samplePairs >= 0.75 && u16) {
      return { payload: u16, encoding: "utf16le" };
    }
  }

  if (u8 && !u8.includes("\u0000")) {
    return { payload: u8, encoding: "utf8" };
  }
  return null;
}

/**
 * 按指定编码将凭据字符串编码为写入 Windows 凭据管理器的字节缓冲区。
 * @param {string} payload
 * @param {"utf8"|"utf16le"} [encoding="utf8"]
 * @returns {Buffer}
 */
export function encodeWinCredBlob(payload, encoding = "utf8") {
  const str = String(payload || "");
  return encoding === "utf16le" ? Buffer.from(str, "utf16le") : Buffer.from(str, "utf8");
}

/**
 * 解析 AccountVault 传入的类 macOS security 参数列表。
 * @param {string[]} args
 * @returns {{ action: "find"|"add"|"unknown", service: string, account: string, secret: string }}
 */
export function parseSecurityArgs(args = []) {
  const list = Array.isArray(args) ? args : [];
  const cmd = String(list[0] || "");
  let service = "";
  let account = "";
  let secret = "";
  for (let i = 1; i < list.length; i++) {
    const flag = String(list[i] || "");
    if (flag === "-s" && i + 1 < list.length) {
      service = String(list[++i] || "");
    } else if (flag === "-a" && i + 1 < list.length) {
      account = String(list[++i] || "");
    } else if (flag === "-w" && i + 1 < list.length) {
      secret = String(list[++i] || "");
    }
  }
  const action =
    cmd === "find-generic-password"
      ? "find"
      : cmd === "add-generic-password"
      ? "add"
      : "unknown";
  return { action, service, account, secret };
}

function getFileMtimeMs(filePath) {
  if (!filePath) return 0;
  try {
    return fs.statSync(filePath).mtimeMs || 0;
  } catch {
    return 0;
  }
}

/**
 * 创建跨平台凭据执行函数（macOS 使用 /usr/bin/security，Windows 使用凭据管理器 Win32 API）。
 */
export function createCrossPlatformKeychainExec({
  storageDir = "",
  platform = process.platform,
  execFileSyncFn = execFileSync,
  appStoragePath = "",
  homeDir = ""
} = {}) {
  const effectiveHomeDir = String(homeDir || (platform === process.platform ? os.homedir() : "")).trim();
  let detectedUnifiedAccount = false;

  if (platform === "darwin") {
    const runSec = (secArgs) =>
      execFileSyncFn("/usr/bin/security", secArgs, {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"]
      });

    return (args) => {
      const parsed = parseSecurityArgs(args);
      const isAntigravityDefault = parsed.service === "gemini" && parsed.account === "antigravity";
      if (!isAntigravityDefault) {
        return runSec(args);
      }

      if (parsed.action === "find") {
        const preferUnified = isUnifiedSessionActive(effectiveHomeDir) || detectedUnifiedAccount;
        const acctOrder = preferUnified ? ["antigravity-unified", "antigravity"] : ["antigravity", "antigravity-unified"];
        let firstErr = null;
        for (const acct of acctOrder) {
          try {
            const out = runSec(replaceSecurityFlagValue(args, "-a", acct));
            if (acct === "antigravity-unified") {
              detectedUnifiedAccount = true;
            }
            return out;
          } catch (err) {
            if (!firstErr) firstErr = err;
          }
        }
        throw firstErr || new Error("No Antigravity Keychain item found");
      }

      if (parsed.action === "add") {
        let unifiedActive = isUnifiedSessionActive(effectiveHomeDir) || detectedUnifiedAccount;
        if (!unifiedActive) {
          try {
            runSec(["find-generic-password", "-s", "gemini", "-a", "antigravity-unified"]);
            unifiedActive = true;
            detectedUnifiedAccount = true;
          } catch {}
        }
        if (!unifiedActive) {
          return runSec(args);
        }

        const unifiedSecret = ensureUnifiedPayload(parsed.secret, true);
        let unifiedArgs = replaceSecurityFlagValue(args, "-a", "antigravity-unified");
        unifiedArgs = replaceSecurityFlagValue(unifiedArgs, "-w", unifiedSecret);
        const res = runSec(unifiedArgs);

        let legacyExists = false;
        try {
          runSec(["find-generic-password", "-s", "gemini", "-a", "antigravity"]);
          legacyExists = true;
        } catch {}
        if (legacyExists) {
          try {
            runSec(args);
          } catch {}
        }
        return res;
      }

      return runSec(args);
    };
  }

  if (platform !== "win32") {
    return () => {
      throw new Error(`Keychain integration is not supported on platform: ${platform}`);
    };
  }

  const metaPath = storageDir ? path.join(storageDir, "win_cred_meta.json") : "";
  let readCache = null;

  function loadMeta() {
    if (!metaPath) return null;
    try {
      if (!fs.existsSync(metaPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function saveMeta(meta) {
    if (!metaPath || !meta) return;
    try {
      fs.mkdirSync(path.dirname(metaPath), { recursive: true });
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            targetName: String(meta.targetName || ""),
            userName: String(meta.userName || ""),
            persist: Number(meta.persist) || DEFAULT_PERSIST_LOCAL_MACHINE,
            blobEncoding: meta.blobEncoding === "utf16le" ? "utf16le" : "utf8"
          },
          null,
          2
        ),
        "utf8"
      );
    } catch {}
  }

  const runWinCredFind = (service, acct, hintTarget) => {
    const rawOut = execFileSyncFn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", getEncodedPsScript()],
      {
        encoding: "utf8",
        timeout: WINCRED_SCRIPT_TIMEOUT_MS,
        windowsHide: true,
        env: {
          ...process.env,
          AG_WINCRED_MODE: "find",
          AG_WINCRED_SERVICE: service,
          AG_WINCRED_ACCOUNT: acct,
          AG_WINCRED_HINT_TARGET: hintTarget
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    let resObj = null;
    try {
      resObj = JSON.parse(String(rawOut || "").trim());
    } catch {
      resObj = null;
    }
    return resObj;
  };

  return (args) => {
    const parsed = parseSecurityArgs(args);
    const service = parsed.service || "gemini";
    const account = parsed.account || "antigravity";

    if (parsed.action === "find") {
      const isAntigravityDefault = service === "gemini" && account === "antigravity";
      const preferUnified = isAntigravityDefault && (isUnifiedSessionActive(effectiveHomeDir) || detectedUnifiedAccount);
      const mtimeNow = getFileMtimeMs(appStoragePath);
      if (
        readCache &&
        readCache.service === service &&
        readCache.account === account &&
        readCache.preferUnified === preferUnified &&
        readCache.appStorageMtime === mtimeNow &&
        Date.now() - readCache.ts < READ_CACHE_TTL_MS
      ) {
        return readCache.payload;
      }

      const meta = loadMeta();
      const acctOrder = isAntigravityDefault
        ? (preferUnified ? ["antigravity-unified", "antigravity"] : ["antigravity", "antigravity-unified"])
        : [account];

      let hitObj = null;
      let hitAcct = account;
      for (const acct of acctOrder) {
        const metaTarget = String(meta?.targetName || "");
        const hintForAcct =
          acct === "antigravity-unified"
            ? (metaTarget.toLowerCase().includes("antigravity-unified") ? metaTarget : "")
            : (metaTarget.toLowerCase().includes("antigravity-unified") ? "" : metaTarget);
        const resObj = runWinCredFind(service, acct, hintForAcct);
        if (resObj && resObj.Found && resObj.BlobBase64) {
          hitObj = resObj;
          hitAcct = acct;
          break;
        }
      }

      if (!hitObj) {
        throw new Error(`No Windows Credential found for ${service}:${account}`);
      }

      const decoded = decodeWinCredBlob(Buffer.from(hitObj.BlobBase64, "base64"));
      if (!decoded || !decoded.payload) {
        throw new Error(`Failed to decode Windows Credential blob for ${hitObj.TargetName || service}`);
      }

      if (hitAcct === "antigravity-unified") {
        detectedUnifiedAccount = true;
      }

      saveMeta({
        targetName: hitObj.TargetName || `${service}:${hitAcct}`,
        userName: hitObj.UserName || hitAcct,
        persist: hitObj.Persist || DEFAULT_PERSIST_LOCAL_MACHINE,
        blobEncoding: decoded.encoding
      });

      readCache = {
        service,
        account,
        preferUnified,
        payload: decoded.payload,
        ts: Date.now(),
        appStorageMtime: mtimeNow
      };
      return decoded.payload;
    }

    if (parsed.action === "add") {
      if (!parsed.secret) {
        throw new Error("Empty credential secret passed to add-generic-password");
      }
      const meta = loadMeta();
      const isAntigravityDefault = service === "gemini" && account === "antigravity";
      const unifiedActive = isAntigravityDefault && (isUnifiedSessionActive(effectiveHomeDir) || detectedUnifiedAccount);
      const writeSecret = unifiedActive ? ensureUnifiedPayload(parsed.secret, true) : parsed.secret;

      let targetName = meta?.targetName || `${service}:${account}`;
      let userName = meta?.userName || account;
      if (unifiedActive && !targetName.toLowerCase().includes("antigravity-unified")) {
        targetName = `${service}:antigravity-unified`;
        userName = "antigravity-unified";
      }

      const persist = Number(meta?.persist) || DEFAULT_PERSIST_LOCAL_MACHINE;
      const encoding = meta?.blobEncoding === "utf16le" ? "utf16le" : "utf8";
      const blobB64 = encodeWinCredBlob(writeSecret, encoding).toString("base64");

      const rawOut = execFileSyncFn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", getEncodedPsScript()],
        {
          encoding: "utf8",
          timeout: WINCRED_SCRIPT_TIMEOUT_MS,
          windowsHide: true,
          env: {
            ...process.env,
            AG_WINCRED_MODE: "add",
            AG_WINCRED_TARGET: targetName,
            AG_WINCRED_USER: userName,
            AG_WINCRED_PERSIST: String(persist),
            AG_WINCRED_BLOB_B64: blobB64
          },
          stdio: ["ignore", "pipe", "pipe"]
        }
      );

      let resObj = null;
      try {
        resObj = JSON.parse(String(rawOut || "").trim());
      } catch {
        resObj = null;
      }
      if (!resObj || !resObj.ok) {
        throw new Error(
          `CredWriteW failed for ${targetName} (win32Error=${resObj?.win32Error ?? "unknown"})`
        );
      }
      if (unifiedActive) {
        saveMeta({
          targetName,
          userName,
          persist,
          blobEncoding: encoding
        });
      }
      readCache = null;
      return "";
    }

    throw new Error(`Unsupported security command: ${parsed.action}`);
  };
}

/**
 * 若 ~/.gemini/jetski-standalone-oauth-token 文件回退凭据已存在，则原子同步写入新账号 JSON 凭据；
 * 若该文件不存在，则直接跳过，绝不主动创建。
 * @param {string} rawPayload
 * @param {string} [homeDir=os.homedir()]
 * @returns {{ updated: boolean, path?: string, reason?: string }}
 */
export function syncStandaloneTokenFileIfPresent(rawPayload, homeDir = os.homedir()) {
  const tokenFilePath = path.join(String(homeDir || os.homedir()), ".gemini", "jetski-standalone-oauth-token");
  if (!fs.existsSync(tokenFilePath)) {
    return { updated: false, reason: "absent" };
  }
  const trimmed = String(rawPayload || "").trim();
  if (!trimmed) {
    return { updated: false, reason: "empty_payload" };
  }
  let jsonText = trimmed;
  if (trimmed.startsWith("go-keyring-base64:")) {
    try {
      jsonText = Buffer.from(trimmed.slice(18), "base64").toString("utf8");
    } catch {
      return { updated: false, reason: "decode_failed" };
    }
  }
  let parsed = null;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { updated: false, reason: "invalid_json" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { updated: false, reason: "invalid_payload" };
  }
  const hasOAuthToken = Boolean(
    parsed.token?.refresh_token ||
    parsed.token?.access_token ||
    parsed.refresh_token ||
    parsed.access_token
  );
  if (!hasOAuthToken) {
    return { updated: false, reason: "missing_oauth_token" };
  }
  const tmpPath = `${tokenFilePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(parsed), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, tokenFilePath);
    return { updated: true, path: tokenFilePath };
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw err;
  }
}
