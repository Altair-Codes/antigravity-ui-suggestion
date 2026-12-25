#!/usr/bin/env bash
set -e

HERE="$(cd "$(dirname "$0")" && pwd)"
UPDATE_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --update-only|-UpdateOnly) UPDATE_ONLY=1 ;;
  esac
done

if [ "$UPDATE_ONLY" -eq 1 ]; then
  echo "🔄 正在静默热更新 Antigravity 引力套件 (Gravity Suite v2.2.44)..."
else
  echo "🚀 正在安装 Antigravity 引力套件 (Gravity Suite v2.2.44 · 纯 Node.js 增强三扩展)..."
fi

NODE_BIN=""
NODE_VER=""
NODE_MAJOR=0
SIDECAR_CMD="node"

is_electron_runtime_path() {
  case "$1" in
    *.app/Contents/*|*Antigravity*Helper*|*Electron*) return 0 ;;
  esac
  return 1
}

resolve_node_candidate() {
  local cand="$1"
  [ -n "$cand" ] && [ -x "$cand" ] || return 1
  is_electron_runtime_path "$cand" && return 1
  local info ver electron_ver exec_p real_p target major
  info="$(env -u ELECTRON_RUN_AS_NODE "$cand" -e 'const fs=require("fs");const p=process.execPath;let r=p;try{r=fs.realpathSync(p)}catch{};process.stdout.write(process.versions.node+"\n"+(process.versions.electron?"1":"0")+"\n"+p+"\n"+r)' 2>/dev/null)" || return 1
  {
    IFS= read -r ver
    IFS= read -r is_electron
    IFS= read -r exec_p
    IFS= read -r real_p
  } <<< "$info"
  [ -n "$ver" ] && [ -n "$real_p" ] || return 1
  [ "$is_electron" = "1" ] && return 1
  is_electron_runtime_path "$exec_p" && return 1
  is_electron_runtime_path "$real_p" && return 1
  major="${ver%%.*}"
  case "$major" in ''|*[!0-9]*) return 1 ;; esac

  target="$real_p"
  case "$cand" in
    /opt/homebrew/bin/node|/usr/local/bin/node|/opt/homebrew/opt/node*/bin/node|/usr/local/opt/node*/bin/node)
      if env -i HOME="$HOME" PATH="/usr/bin:/bin:/usr/sbin:/sbin" "$cand" -e 'process.exit(0)' >/dev/null 2>&1; then
        target="$cand"
      fi
      ;;
  esac

  env -i HOME="$HOME" PATH="/usr/bin:/bin:/usr/sbin:/sbin" "$target" -e 'process.exit(0)' >/dev/null 2>&1 || return 1
  printf '%s\t%s\t%s\n' "$ver" "$major" "$target"
}

if [ -n "${GRAVITY_NODE_BIN:-}" ] && [ -x "$GRAVITY_NODE_BIN" ]; then
  if RESOLVED="$(resolve_node_candidate "$GRAVITY_NODE_BIN")"; then
    IFS=$'\t' read -r r_ver r_major r_bin <<< "$RESOLVED"
    if [ "$r_major" -ge 18 ]; then
      NODE_BIN="$r_bin"
      NODE_VER="$r_ver"
      NODE_MAJOR="$r_major"
    fi
  fi
fi

if [ -z "$NODE_BIN" ]; then
  BEST_VER=""
  BEST_MAJOR=0
  BEST_BIN=""
  add_candidate_list() {
    local p
    for p in "$@"; do
      [ -n "$p" ] && [ -x "$p" ] || continue
      if ! RESOLVED="$(resolve_node_candidate "$p")"; then
        continue
      fi
      IFS=$'\t' read -r r_ver r_major r_bin <<< "$RESOLVED"
      if [ "$r_major" -lt 18 ]; then
        continue
      fi
      if [ -z "$BEST_BIN" ]; then
        BEST_VER="$r_ver"
        BEST_MAJOR="$r_major"
        BEST_BIN="$r_bin"
        continue
      fi
      local newer
      newer="$(printf '%s\n%s\n' "$BEST_VER" "$r_ver" | sort -V | tail -n 1)"
      if [ "$r_ver" != "$BEST_VER" ] && [ "$newer" = "$r_ver" ]; then
        BEST_VER="$r_ver"
        BEST_MAJOR="$r_major"
        BEST_BIN="$r_bin"
      fi
    done
  }

  PATH_NODE="$(command -v node || true)"
  [ -n "$PATH_NODE" ] && add_candidate_list "$PATH_NODE"
  add_candidate_list \
    "$HOME"/.nvm/versions/node/*/bin/node \
    "$HOME/Library/Application Support/fnm/node-versions"/*/installation/bin/node \
    "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node \
    "$HOME"/.fnm/node-versions/*/installation/bin/node \
    "$HOME"/.volta/tools/image/node/*/bin/node \
    "$HOME"/.asdf/installs/nodejs/*/bin/node \
    "$HOME"/.local/share/mise/installs/node/*/bin/node \
    "$HOME"/.nodenv/versions/*/bin/node \
    /opt/homebrew/opt/node@24/bin/node \
    /opt/homebrew/opt/node@22/bin/node \
    /opt/homebrew/opt/node@20/bin/node \
    /opt/homebrew/bin/node \
    /usr/local/opt/node@22/bin/node \
    /usr/local/bin/node

  NODE_BIN="$BEST_BIN"
  NODE_VER="$BEST_VER"
  NODE_MAJOR="$BEST_MAJOR"
fi

if [ -z "$NODE_BIN" ]; then
  SIDECAR_CMD="node"
  echo '  • 未检测到独立 Node.js，已设为 "node"（由 Antigravity 内置 Node 24 原生启动；安装独立 Node v22+ 可进一步加速本地索引）'
else
  case "$NODE_BIN" in
    *[[:space:]]*)
      SAFE_NODE_LINK="$HOME/.gemini/antigravity/bin/gravity-node"
      mkdir -p "$(dirname "$SAFE_NODE_LINK")"
      ln -sf "$NODE_BIN" "$SAFE_NODE_LINK"
      if env -i HOME="$HOME" PATH="/usr/bin:/bin:/usr/sbin:/sbin" "$SAFE_NODE_LINK" -e 'process.exit(0)' >/dev/null 2>&1; then
        NODE_BIN="$SAFE_NODE_LINK"
      fi
      ;;
  esac
  SIDECAR_CMD="$NODE_BIN"
  echo "  • Node.js: $NODE_BIN (v${NODE_VER})"
  if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "  • 提示：检测到 Node v${NODE_VER}，建议升级至 Node.js v22+ 以启用原生 node:sqlite 增量索引加速。"
  fi
fi

PLUGINS_DST="$HOME/.gemini/config/plugins"
GRAVITY_DATA_DST="$HOME/.gemini/antigravity/plugin_data/gravity-hub"
GRAVITY_SIDECAR_DATA_DST="$HOME/.gemini/antigravity/sidecar_data/gravity-hub/dashboard"
mkdir -p "$PLUGINS_DST" "$GRAVITY_DATA_DST" "$GRAVITY_SIDECAR_DATA_DST"

# 0. 平滑迁移旧版 nebula-hub 与 aura-dashboard 的账号金库、时间线与偏好配置，并清理旧版插件目录
if [ "$UPDATE_ONLY" -eq 0 ]; then
  MIGRATED=0
  for LEGACY_DIR in \
    "$HOME/.gemini/antigravity/plugin_data/nebula-hub" \
    "$HOME/.gemini/antigravity/sidecar_data/nebula-hub/dashboard" \
    "$HOME/.gemini/antigravity/plugin_data/aura-dashboard" \
    "$HOME/.gemini/antigravity/sidecar_data/aura-dashboard/dashboard"
  do
    if [ -d "$LEGACY_DIR" ]; then
      for mf in accounts_vault.json account_timeline.json suite-auto-switch.json suite-last-route.json suite-update-state.json suite-account-prefs.json suite-auto-compact.json; do
        if [ -f "$LEGACY_DIR/$mf" ] && [ ! -f "$GRAVITY_DATA_DST/$mf" ]; then
          cp -p "$LEGACY_DIR/$mf" "$GRAVITY_DATA_DST/$mf"
          MIGRATED=1
        fi
        if [ -f "$LEGACY_DIR/$mf" ] && [ ! -f "$GRAVITY_SIDECAR_DATA_DST/$mf" ]; then
          cp -p "$LEGACY_DIR/$mf" "$GRAVITY_SIDECAR_DATA_DST/$mf"
        fi
      done
    fi
  done
  if [ "$MIGRATED" -eq 1 ]; then
    echo "  • 已从旧版插件无损迁移多账号金库与用户配置至引力中枢 (gravity-hub)"
  fi

  rm -rf \
    "$PLUGINS_DST/aura-dashboard" \
    "$PLUGINS_DST/nebula-hub" \
    "$PLUGINS_DST/workspace-file-tree" \
    "$PLUGINS_DST/file-launcher" \
    "/Applications/Antigravity Aura.app" \
    "/Applications/Antigravity Nebula.app"
fi

# 1. 同步 3 个纯 Node.js 扩展（排除 sidecar.json 防覆盖正在使用的 Node 绝对路径，也不污染源码目录）
for p in gravity-hub gravity-explorer gravity-vault; do
  mkdir -p "$PLUGINS_DST/$p"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "$HERE/plugins/$p/" "$PLUGINS_DST/$p/" --exclude='sidecar.json'
  else
    cp -R "$HERE/plugins/$p/." "$PLUGINS_DST/$p/"
  fi
done

# 2. 同步 Google Gemini 四色流体流光主题与零遮挡遥测舱配置到全部数据目录（停止部署宿主汉化词典，已有用户备份保留；热更新时保留用户已定制的 config.json）
mkdir -p "$PLUGINS_DST/gravity-hub/sidecars/dashboard/user"
for f in custom.css custom.js; do
  cp "$HERE/plugin_data/gravity-hub/$f" "$GRAVITY_DATA_DST/$f"
  cp "$HERE/plugin_data/gravity-hub/$f" "$GRAVITY_SIDECAR_DATA_DST/$f"
  cp "$HERE/plugin_data/gravity-hub/$f" "$PLUGINS_DST/gravity-hub/sidecars/dashboard/user/$f"
done
rm -f "$PLUGINS_DST/gravity-hub/sidecars/dashboard/user/i18n.override.json"
cp "$HERE/plugin_data/gravity-hub/config.json" "$PLUGINS_DST/gravity-hub/sidecars/dashboard/user/config.json"
for cfg_dst in "$GRAVITY_DATA_DST/config.json" "$GRAVITY_SIDECAR_DATA_DST/config.json"; do
  if [ "$UPDATE_ONLY" -eq 0 ] || [ ! -f "$cfg_dst" ]; then
    cp "$HERE/plugin_data/gravity-hub/config.json" "$cfg_dst"
  fi
done

# 2b. 迁移旧版 suite-last-route.json：将 enabled 强制设为 false（保留历史会话 route/title/savedAt）
migrate_last_route_js='
const fs = require("node:fs");
const filePath = process.argv[1];
try {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (raw && typeof raw === "object" && raw.enabled !== false) {
    const next = {
      enabled: false,
      route: typeof raw.route === "string" ? raw.route : "",
      title: typeof raw.title === "string" ? raw.title : "",
      savedAt: Number(raw.savedAt) || 0
    };
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, filePath);
  }
} catch {}
'
for lr_dst in "$GRAVITY_DATA_DST/suite-last-route.json" "$GRAVITY_SIDECAR_DATA_DST/suite-last-route.json"; do
  if [ -f "$lr_dst" ]; then
    if [ -n "$NODE_BIN" ]; then
      "$NODE_BIN" -e "$migrate_last_route_js" "$lr_dst" || true
    elif command -v python3 >/dev/null 2>&1; then
      python3 - "$lr_dst" <<'PY' || true
import json, os, sys
p = sys.argv[1]
try:
    with open(p, "r", encoding="utf-8") as f:
        raw = json.load(f)
    if isinstance(raw, dict) and raw.get("enabled") is not False:
        nxt = {
            "enabled": False,
            "route": raw.get("route") if isinstance(raw.get("route"), str) else "",
            "title": raw.get("title") if isinstance(raw.get("title"), str) else "",
            "savedAt": raw.get("savedAt") if isinstance(raw.get("savedAt"), (int, float)) else 0,
        }
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(nxt, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, p)
except Exception:
    pass
PY
    fi
  fi
done

# 3. 原子合并源端 sidecar.json 元数据与 Sidecar 启动命令（.tmp -> rename 零竞争窗口），严禁写入 Antigravity Helper
write_sidecar_manifests_js='
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const here = process.argv[1];
const sidecarCmd = process.argv[2];
const home = os.homedir();
const pairs = [
  ["plugins/gravity-hub/sidecars/dashboard/sidecar.json", ".gemini/config/plugins/gravity-hub/sidecars/dashboard/sidecar.json"],
  ["plugins/gravity-explorer/sidecars/panel/sidecar.json", ".gemini/config/plugins/gravity-explorer/sidecars/panel/sidecar.json"],
  ["plugins/gravity-vault/sidecars/dock/sidecar.json", ".gemini/config/plugins/gravity-vault/sidecars/dock/sidecar.json"]
];
for (const [srcRel, dstRel] of pairs) {
  const srcPath = path.join(here, srcRel);
  const dstPath = path.join(home, dstRel);
  const data = JSON.parse(fs.readFileSync(srcPath, "utf8"));
  data.command = sidecarCmd;
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  const tmpPath = `${dstPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, dstPath);
}
console.log("  • 已完成 3 个纯 Node.js 扩展的 macOS 启动路径适配（command=" + sidecarCmd + "）");
'
if [ -n "$NODE_BIN" ]; then
  "$NODE_BIN" -e "$write_sidecar_manifests_js" "$HERE" "$SIDECAR_CMD"
else
  for rel in \
    "gravity-hub/sidecars/dashboard/sidecar.json" \
    "gravity-explorer/sidecars/panel/sidecar.json" \
    "gravity-vault/sidecars/dock/sidecar.json"
  do
    src_path="$HERE/plugins/$rel"
    dst_path="$PLUGINS_DST/$rel"
    mkdir -p "$(dirname "$dst_path")"
    tmp_path="${dst_path}.tmp"
    cp "$src_path" "$tmp_path"
    mv -f "$tmp_path" "$dst_path"
  done
  echo "  • 已完成 3 个纯 Node.js 扩展的 macOS 启动路径适配（command=node，零外部依赖原子写入）"
fi

if [ -f "$HERE/version.json" ]; then
  cp "$HERE/version.json" "$GRAVITY_DATA_DST/suite-version.json"
  cp "$HERE/version.json" "$GRAVITY_SIDECAR_DATA_DST/suite-version.json"
  cp "$HERE/version.json" "$PLUGINS_DST/gravity-hub/sidecars/dashboard/user/suite-version.json"
fi

# 4. 原地创建/更新无侵入启动器 Antigravity Gravity.app（保护 inode 与 Dock 书签，不修改官方 app.asar 签名）
ensure_mac_gravity_launcher() {
  local dock_plist="$HOME/Library/Preferences/com.apple.dock.plist"
  if [ "$UPDATE_ONLY" -eq 1 ] && [ ! -f "$dock_plist" ]; then
    return 0
  fi
  local asar_dir="/Applications/Antigravity.app/Contents/Resources"
  if [ -f "$asar_dir/app.asar.bak" ]; then
    mv -f "$asar_dir/app.asar.bak" "$asar_dir/app.asar" && echo "  • 已还原官方纯净 app.asar（保障官方热更新签名完整）"
  fi
  local launcher="/Applications/Antigravity Gravity.app"
  mkdir -p "$launcher/Contents/MacOS" "$launcher/Contents/Resources" || return 0
  if [ -f "$asar_dir/icon.icns" ]; then
    cp "$asar_dir/icon.icns" "$launcher/Contents/Resources/icon.icns"
  fi
  cat > "$launcher/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>Antigravity Gravity</string>
  <key>CFBundleExecutable</key>
  <string>launch</string>
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
  <key>CFBundleIdentifier</key>
  <string>com.songh.antigravity-gravity-launcher</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Antigravity Gravity</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>2.2.44</string>
  <key>CFBundleVersion</key>
  <string>25</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
PLIST
  cat > "$launcher/Contents/MacOS/launch" <<'SH'
#!/bin/sh
# Antigravity Gravity 引力套件无侵入 CDP 启动器（不修改 app.asar，100% 保护官方热更新签名）
LOG="/tmp/antigravity-gravity-launcher.log"
log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*" >> "$LOG" 2>/dev/null || true; }

APP="/Applications/Antigravity.app"
[ -d "$APP" ] || APP="$HOME/Applications/Antigravity.app"
LOCK_FILE="$HOME/Library/Application Support/Antigravity/SingletonLock"

RELAUNCH_PID=""
FORCE_RELAUNCH=0
for arg in "$@"; do
  case "$arg" in
    -psn_*) ;;
    --relaunch) FORCE_RELAUNCH=1 ;;
    --relaunch-pid=*) RELAUNCH_PID="${arg#--relaunch-pid=}"; FORCE_RELAUNCH=1 ;;
  esac
done

get_main_pid() {
  /bin/ps -axo pid=,command= 2>/dev/null | /usr/bin/awk -v bin="${APP}/Contents/MacOS/Antigravity" '{
    pid=$1
    sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "")
    if ($0 == bin || index($0, bin " ") == 1) { print pid; exit }
  }'
}

CUR_PID="$(get_main_pid)"
log "Start: cur_pid=${CUR_PID:-none} relaunch_pid=${RELAUNCH_PID:-none} force=${FORCE_RELAUNCH}"

if [ -n "$CUR_PID" ] && [ "$FORCE_RELAUNCH" -eq 0 ]; then
  CUR_CMD="$(/bin/ps -p "$CUR_PID" -o command= 2>/dev/null || true)"
  case "$CUR_CMD" in
    *--remote-debugging-port*)
      log "Already running with CDP (pid=${CUR_PID}); focusing window"
      exec /usr/bin/open -a "$APP"
      ;;
  esac
fi

if [ -n "$CUR_PID" ] || [ -n "$RELAUNCH_PID" ]; then
  TARGET_PID="${RELAUNCH_PID:-$CUR_PID}"
  /usr/bin/osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  i=0
  while [ "$i" -lt 40 ]; do
    if [ -n "$TARGET_PID" ] && ! kill -0 "$TARGET_PID" 2>/dev/null; then break; fi
    if [ -z "$TARGET_PID" ] && [ -z "$(get_main_pid)" ]; then break; fi
    sleep 0.2
    i=$((i + 1))
  done
  if [ -n "$TARGET_PID" ] && kill -0 "$TARGET_PID" 2>/dev/null; then
    kill -TERM "$TARGET_PID" 2>/dev/null || true
    k=0
    while [ "$k" -lt 15 ]; do
      if ! kill -0 "$TARGET_PID" 2>/dev/null; then break; fi
      sleep 0.2
      k=$((k + 1))
    done
  fi
  j=0
  while [ "$j" -lt 20 ]; do
    [ ! -L "$LOCK_FILE" ] && [ ! -e "$LOCK_FILE" ] && break
    sleep 0.15
    j=$((j + 1))
  done
  sleep 0.8
fi

AFTER_PID="$(get_main_pid)"
if [ -n "$AFTER_PID" ] && [ "$AFTER_PID" != "$RELAUNCH_PID" ]; then
  exit 0
fi

log "Launching ${APP} with --remote-debugging-port=0"
exec /usr/bin/open -a "$APP" --args --remote-debugging-port=0
SH
  chmod +x "$launcher/Contents/MacOS/launch"
  codesign --force --sign - "$launcher" >/dev/null 2>&1 || true
  echo "  • 已原地更新引力无侵入启动器：${launcher}（保留 inode 与 Dock 书签）"
}

restore_mac_dock_if_replaced() {
  if [ "${GRAVITY_SKIP_DOCK_SYNC:-0}" = "1" ]; then
    return 0
  fi
  local dock_plist="$HOME/Library/Preferences/com.apple.dock.plist"
  if [ ! -f "$dock_plist" ] || [ ! -x /usr/bin/osascript ]; then
    return 0
  fi
  local native_app="/Applications/Antigravity.app"
  [ -d "$native_app" ] || native_app="$HOME/Applications/Antigravity.app"
  [ -d "$native_app" ] || return 0
  local tmp_plist
  tmp_plist="$(mktemp -t gravity-dock-restore.XXXXXX.plist)"
  local result
  result="$(/usr/bin/osascript -l JavaScript - "$tmp_plist" "$native_app" <<'JXA' 2>/dev/null || echo "error"
ObjC.import("Foundation");
function run(argv) {
  const outPath = argv[0];
  const nativePath = argv[1];
  const task = $.NSTask.alloc.init;
  task.launchPath = "/usr/bin/defaults";
  task.arguments = ["export", "com.apple.dock", "-"];
  const pipe = $.NSPipe.pipe;
  task.standardOutput = pipe;
  task.launch;
  const data = pipe.fileHandleForReading.readDataToEndOfFile;
  task.waitUntilExit;
  if (task.terminationStatus !== 0 || !data || data.length === 0) return "error";
  const fmt = Ref();
  const err = Ref();
  const plist = $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(
    data,
    $.NSPropertyListMutableContainersAndLeaves,
    fmt,
    err
  );
  if (!plist) return "error";
  const apps = plist.objectForKey("persistent-apps");
  if (!apps) return "unchanged";

  const nativeUrl = "file://" + nativePath.split("/").map(encodeURIComponent).join("/") + "/";
  let hasNative = false;
  for (let i = 0; i < apps.count; i++) {
    const td = apps.objectAtIndex(i).objectForKey("tile-data");
    const fd = td && td.objectForKey("file-data");
    const u = fd ? String(ObjC.unwrap(fd.objectForKey("_CFURLString")) || "") : "";
    const decoded = decodeURIComponent(u).replace(/\/+$/, "");
    if (decoded.endsWith("/Applications/Antigravity.app")) {
      hasNative = true;
      break;
    }
  }

  let changed = false;
  let inserted = hasNative;
  for (let i = apps.count - 1; i >= 0; i--) {
    const td = apps.objectAtIndex(i).objectForKey("tile-data");
    const fd = td && td.objectForKey("file-data");
    const u = fd ? String(ObjC.unwrap(fd.objectForKey("_CFURLString")) || "") : "";
    const decoded = decodeURIComponent(u).replace(/\/+$/, "");
    const isGravity =
      decoded.endsWith("/Applications/Antigravity Gravity.app") ||
      decoded.endsWith("/Applications/Antigravity Nebula.app") ||
      decoded.endsWith("/Applications/Antigravity Aura.app");
    if (isGravity) {
      if (inserted) {
        apps.removeObjectAtIndex(i);
        changed = true;
      } else {
        const tile = $.NSMutableDictionary.dictionary;
        tile.setObjectForKey("file-tile", "tile-type");
        const ntd = $.NSMutableDictionary.dictionary;
        const nfd = $.NSMutableDictionary.dictionary;
        nfd.setObjectForKey(nativeUrl, "_CFURLString");
        nfd.setObjectForKey($.NSNumber.numberWithInt(15), "_CFURLStringType");
        ntd.setObjectForKey(nfd, "file-data");
        ntd.setObjectForKey("Antigravity", "file-label");
        ntd.setObjectForKey("com.google.antigravity", "bundle-identifier");
        ntd.setObjectForKey($.NSNumber.numberWithInt(41), "file-type");
        ntd.setObjectForKey($.NSNumber.numberWithBool(false), "dock-extra");
        ntd.setObjectForKey($.NSNumber.numberWithBool(false), "is-beta");
        tile.setObjectForKey(ntd, "tile-data");
        apps.replaceObjectAtIndexWithObject(i, tile);
        inserted = true;
        changed = true;
      }
    }
  }
  if (!changed) return "unchanged";
  const outErr = Ref();
  const outData = $.NSPropertyListSerialization.dataWithPropertyListFormatOptionsError(
    plist,
    $.NSPropertyListBinaryFormat_v1_0,
    0,
    outErr
  );
  if (!outData || !outData.writeToFileAtomically(outPath, true)) return "error";
  return "changed";
}
JXA
)"
  if [ "$result" = "changed" ] && [ -s "$tmp_plist" ]; then
    if /usr/bin/defaults import com.apple.dock "$tmp_plist" >/dev/null 2>&1; then
      /usr/bin/killall Dock >/dev/null 2>&1 || true
      echo "  • 已将 macOS Dock 固定项还原为官方 Antigravity.app（保持单一原生图标）"
    fi
  elif [ "$result" = "unchanged" ]; then
    echo "  • macOS Dock 固定项已保持官方 Antigravity.app（无需刷新 Dock）"
  fi
  rm -f "$tmp_plist"
}

ensure_mac_gravity_launcher
restore_mac_dock_if_replaced

if [ "$UPDATE_ONLY" -eq 1 ]; then
  echo "✅ 引力套件 (Gravity Suite v2.2.44) 热更新完成！首次升级请完整退出 (Cmd + Q) 并重启一次 Antigravity 以清除旧窗口残留的注入翻译。"
  exit 0
fi

# 5. 如未安装官方 Antigravity CLI (agy)，自动安装并配置 PATH
if ! command -v agy >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/agy" ]; then
  echo "  • 正在安装官方 Antigravity CLI (agy)..."
  curl -fsSL --max-time 12 https://antigravity.google/cli/install.sh | bash || true
fi
if [ -f "$HOME/.zshrc" ] && ! grep -q '\.local/bin' "$HOME/.zshrc" 2>/dev/null; then
  printf '\n# Antigravity CLI (agy)\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.zshrc"
fi

echo "✅ 引力套件 (Gravity Suite v2.2.44) 安装完成！请完全退出 Antigravity (Cmd + Q) 并直接从 Dock 中的官方 Antigravity 图标重新打开（避免双图标），在官方「设置 → 外观 → 语言」选择「简体中文」即可。"
