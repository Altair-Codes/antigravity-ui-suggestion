param(
  [switch]$UpdateOnly
)

$ErrorActionPreference = "Stop"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "🚀 正在安装 Antigravity 引力套件 (Gravity Suite v2.2.54 · 纯 Node.js 增强三扩展 Windows)..." -ForegroundColor Cyan

$nodeExe = ""
$nodeCmd = Get-Command "node" -ErrorAction SilentlyContinue
if ($nodeCmd -and $nodeCmd.Source) {
  $nodeExe = $nodeCmd.Source
} else {
  $nodeCandidates = @()
  if ($env:ProgramFiles) { $nodeCandidates += (Join-Path $env:ProgramFiles "nodejs\node.exe") }
  if ($env:LOCALAPPDATA) { $nodeCandidates += (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe") }
  if ($env:NVM_SYMLINK) { $nodeCandidates += (Join-Path $env:NVM_SYMLINK "node.exe") }
  if ($env:USERPROFILE) {
    $nodeCandidates += (Join-Path $env:USERPROFILE ".volta\bin\node.exe")
    $nodeCandidates += (Join-Path $env:USERPROFILE "scoop\shims\node.exe")
  }
  foreach ($cand in $nodeCandidates) {
    if ($cand -and (Test-Path -LiteralPath $cand)) {
      $nodeExe = $cand
      break
    }
  }
}
if ($nodeExe) {
  $nodeVerRaw = (& $nodeExe -v 2>$null | Out-String).Trim()
  Write-Host "  • Node.js: $nodeExe ($nodeVerRaw)" -ForegroundColor Gray
  if ($nodeVerRaw -match '^v?(\d+)\.(\d+)') {
    $nMaj = [int]$Matches[1]; $nMin = [int]$Matches[2]
    if ($nMaj -lt 22 -or ($nMaj -eq 22 -and $nMin -lt 5)) {
      Write-Host "  ⚠️ 当前系统 PATH 中的 Node ($nodeVerRaw) 低于 v22.5（不自带 node:sqlite）；已启用降级兼容，新版 Antigravity 启动扩展时也会优先使用内置 Node 24。" -ForegroundColor Yellow
    }
  }
} else {
  Write-Host "  • 未检测到独立 Node.js，将由 Antigravity 内置 Node 24 原生启动（已启用零外部依赖原子安装）" -ForegroundColor Yellow
}

$PluginsDst              = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$GravityDataDst          = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\gravity-hub"
$GravitySidecarDataDst   = Join-Path $env:USERPROFILE ".gemini\antigravity\sidecar_data\gravity-hub\dashboard"
New-Item -ItemType Directory -Force -Path $PluginsDst, $GravityDataDst, $GravitySidecarDataDst | Out-Null

# 0. 平滑迁移旧版 nebula-hub 与 aura-dashboard 的账号备选金库与配置，并清理旧版插件目录
$LegacyDirs = @(
  (Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\nebula-hub"),
  (Join-Path $env:USERPROFILE ".gemini\antigravity\sidecar_data\nebula-hub\dashboard"),
  (Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\aura-dashboard"),
  (Join-Path $env:USERPROFILE ".gemini\antigravity\sidecar_data\aura-dashboard\dashboard")
)
foreach ($LegacyDir in $LegacyDirs) {
  if (Test-Path $LegacyDir) {
    foreach ($mf in @("accounts_vault.json", "account_timeline.json", "suite-auto-switch.json", "suite-last-route.json", "suite-update-state.json", "suite-account-prefs.json", "suite-auto-compact.json")) {
      $srcMf = Join-Path $LegacyDir $mf
      $dstMf1 = Join-Path $GravityDataDst $mf
      $dstMf2 = Join-Path $GravitySidecarDataDst $mf
      if ((Test-Path $srcMf) -and -not (Test-Path $dstMf1)) { Copy-Item -Force $srcMf $dstMf1 }
      if ((Test-Path $srcMf) -and -not (Test-Path $dstMf2)) { Copy-Item -Force $srcMf $dstMf2 }
    }
  }
}

foreach ($oldP in @("aura-dashboard", "nebula-hub", "workspace-file-tree", "file-launcher")) {
  $oldPath = Join-Path $PluginsDst $oldP
  if (Test-Path $oldPath) { Remove-Item -Recurse -Force $oldPath }
}

# 1. 复制安装全自研纯 Node.js 3 扩展（引力中枢 / 引力目录 / 引力文库）—— 原地覆盖以避免占用目录句柄导致删除失败
foreach ($p in @("gravity-hub", "gravity-explorer", "gravity-vault")) {
  $src = Join-Path $Here "plugins\$p"
  $dst = Join-Path $PluginsDst $p
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item -Path (Join-Path $src "*") -Destination $dst -Recurse -Force
}
# 1b. 清理已精简移除的旧版内置壁纸残留，避免升级后仍占用数百 MB 磁盘
$srcPresetsDir = Join-Path $Here "plugins\gravity-hub\sidecars\dashboard\presets-splash"
$dstPresetsDir = Join-Path $PluginsDst "gravity-hub\sidecars\dashboard\presets-splash"
if ((Test-Path -LiteralPath $srcPresetsDir) -and (Test-Path -LiteralPath $dstPresetsDir)) {
  $keepPresetNames = @{}
  Get-ChildItem -LiteralPath $srcPresetsDir -File | ForEach-Object { $keepPresetNames[$_.Name] = $true }
  Get-ChildItem -LiteralPath $dstPresetsDir -File | ForEach-Object {
    if (-not $keepPresetNames.ContainsKey($_.Name)) {
      Remove-Item -Force -LiteralPath $_.FullName -ErrorAction SilentlyContinue
    }
  }
}

# 2. 同步 Google Gemini 四色流体流光主题与零遮挡遥测舱配置到全部候选目录（停止部署宿主汉化词典，已有用户备份保留；热更新时保留用户已定制的 config.json）
$GravityUserSeedDst = Join-Path $PluginsDst "gravity-hub\sidecars\dashboard\user"
New-Item -ItemType Directory -Force -Path $GravityUserSeedDst | Out-Null
foreach ($f in @("custom.css", "custom.js")) {
  $srcFile = Join-Path $Here "plugin_data\gravity-hub\$f"
  Copy-Item -Force $srcFile (Join-Path $GravityDataDst $f)
  Copy-Item -Force $srcFile (Join-Path $GravitySidecarDataDst $f)
  Copy-Item -Force $srcFile (Join-Path $GravityUserSeedDst $f)
}
$staleSeedI18n = Join-Path $GravityUserSeedDst "i18n.override.json"
if (Test-Path -LiteralPath $staleSeedI18n) {
  Remove-Item -Force -LiteralPath $staleSeedI18n
}
$srcCfgFile = Join-Path $Here "plugin_data\gravity-hub\config.json"
Copy-Item -Force $srcCfgFile (Join-Path $GravityUserSeedDst "config.json")
foreach ($cfgDst in @((Join-Path $GravityDataDst "config.json"), (Join-Path $GravitySidecarDataDst "config.json"))) {
  if ((-not $UpdateOnly) -or (-not (Test-Path $cfgDst))) {
    Copy-Item -Force $srcCfgFile $cfgDst
  }
}

# 2b. 迁移旧版 suite-last-route.json：将 enabled 强制设为 false（保留历史会话 route/title/savedAt，UTF-8 无 BOM 原子写回）
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
foreach ($lrDst in @((Join-Path $GravityDataDst "suite-last-route.json"), (Join-Path $GravitySidecarDataDst "suite-last-route.json"))) {
  if (Test-Path -LiteralPath $lrDst) {
    try {
      $lrObj = Get-Content -LiteralPath $lrDst -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($null -ne $lrObj -and ($lrObj.enabled -ne $false)) {
        $lrNext = [ordered]@{
          enabled = $false
          route   = if ($lrObj.route -is [string]) { $lrObj.route } else { "" }
          title   = if ($lrObj.title -is [string]) { $lrObj.title } else { "" }
          savedAt = if ($null -ne $lrObj.savedAt) { [int64]$lrObj.savedAt } else { 0 }
        }
        $lrTmp = "$lrDst.tmp"
        [System.IO.File]::WriteAllText($lrTmp, (($lrNext | ConvertTo-Json -Depth 4) + "`n"), $utf8NoBom)
        Move-Item -Force -LiteralPath $lrTmp -Destination $lrDst
      }
    } catch {}
  }
}

# 3. 零外部依赖原子复制源端原生 UTF-8 无 BOM sidecar.json（command 固定为 node，避免缺失独立 Node 时中断更新）
$sidecarRels = @(
  "gravity-hub\sidecars\dashboard\sidecar.json",
  "gravity-explorer\sidecars\panel\sidecar.json",
  "gravity-vault\sidecars\dock\sidecar.json"
)
foreach ($rel in $sidecarRels) {
  $srcJson = Join-Path $Here ("plugins\" + $rel)
  $dstJson = Join-Path $PluginsDst $rel
  $dstParent = Split-Path -Parent $dstJson
  New-Item -ItemType Directory -Force -Path $dstParent | Out-Null
  $tmpJson = "$dstJson.tmp"
  Copy-Item -Force -LiteralPath $srcJson -Destination $tmpJson
  Move-Item -Force -LiteralPath $tmpJson -Destination $dstJson
}
Write-Host "  • 已完成 3 个纯 Node.js 扩展的 Windows 启动配置校验"

# 在所有扩展与静态资源均同步校验完成后，再写入 suite-version.json 防止半途失败造成“假已最新”
$VerFile = Join-Path $Here "version.json"
if (Test-Path $VerFile) {
  Copy-Item -Force $VerFile (Join-Path $GravityDataDst "suite-version.json")
  Copy-Item -Force $VerFile (Join-Path $GravitySidecarDataDst "suite-version.json")
  Copy-Item -Force $VerFile (Join-Path $GravityUserSeedDst "suite-version.json")
}

# 4. 保持桌面、开始菜单、任务栏固定图标与公共目录快捷方式直接指向官方 Antigravity.exe（避免双任务栏图标），并附带 --remote-debugging-port=0
try {
  $WshShell = New-Object -ComObject WScript.Shell
  $lnkRoots = @(
    [Environment]::GetFolderPath("Desktop"),
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"),
    (Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
    [Environment]::GetFolderPath("CommonDesktopDirectory"),
    (Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs")
  )

  # 探测官方 Antigravity.exe 真实路径（用于还原旧版 Antigravity Gravity.exe 快捷方式）
  $nativeExe = ""
  try {
    $runningProc = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($runningProc -and $runningProc.Path -and (Test-Path -LiteralPath $runningProc.Path)) {
      $nativeExe = $runningProc.Path
    }
  } catch {}
  if (-not $nativeExe) {
    $savedTargetTxt = Join-Path $env:USERPROFILE ".gemini\antigravity\launcher\launcher-target.txt"
    if (Test-Path -LiteralPath $savedTargetTxt) {
      try {
        $savedPath = (Get-Content -LiteralPath $savedTargetTxt -Raw -Encoding UTF8).Trim()
        if ($savedPath -and (Test-Path -LiteralPath $savedPath) -and ($savedPath -notmatch 'Antigravity Gravity\.exe$')) {
          $nativeExe = $savedPath
        }
      } catch {}
    }
  }
  if (-not $nativeExe) {
    $exeCandidates = @()
    if ($env:LOCALAPPDATA) {
      $exeCandidates += (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe")
      $exeCandidates += (Join-Path $env:LOCALAPPDATA "Programs\antigravity\Antigravity.exe")
      $exeCandidates += (Join-Path $env:LOCALAPPDATA "Programs\Google Antigravity\Antigravity.exe")
    }
    if ($env:ProgramFiles) {
      $exeCandidates += (Join-Path $env:ProgramFiles "Antigravity\Antigravity.exe")
      $exeCandidates += (Join-Path $env:ProgramFiles "Google Antigravity\Antigravity.exe")
    }
    if (${env:ProgramFiles(x86)}) {
      $exeCandidates += (Join-Path ${env:ProgramFiles(x86)} "Antigravity\Antigravity.exe")
    }
    foreach ($ec in $exeCandidates) {
      if ($ec -and (Test-Path -LiteralPath $ec)) { $nativeExe = $ec; break }
    }
  }
  if (-not $nativeExe) {
    foreach ($root in $lnkRoots) {
      if ($root -and (Test-Path -LiteralPath $root)) {
        $found = Get-ChildItem -Path $root -Filter "*Antigravity*.lnk" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
          try {
            $sc = $WshShell.CreateShortcut($_.FullName)
            if ($sc.TargetPath -and ($sc.TargetPath -notmatch 'Antigravity Gravity\.exe$') -and (Test-Path -LiteralPath $sc.TargetPath)) {
              $sc.TargetPath
            }
          } catch {}
        } | Select-Object -First 1
        if ($found) { $nativeExe = $found; break }
      }
    }
  }

  $restoredCount = 0
  $patchedCount = 0
  foreach ($root in $lnkRoots) {
    if ($root -and (Test-Path $root)) {
      Get-ChildItem -Path $root -Filter "*Antigravity*.lnk" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        try {
          $sc = $WshShell.CreateShortcut($_.FullName)
          $dirty = $false
          if ($sc.TargetPath -match 'Antigravity Gravity\.exe$') {
            if ($nativeExe) {
              $sc.TargetPath = $nativeExe
              $sc.IconLocation = "$nativeExe,0"
              $sc.WorkingDirectory = Split-Path -Parent $nativeExe
              $sc.Description = "Antigravity"
              $dirty = $true
              $restoredCount++
            }
          }
          if ($sc.Arguments -notmatch "remote-debugging-port") {
            $sc.Arguments = (($sc.Arguments + " --remote-debugging-port=0").Trim())
            $dirty = $true
            $patchedCount++
          }
          if ($dirty) {
            $sc.Save()
          }
        } catch {}
      }
    }
  }
  if ($restoredCount -gt 0) {
    Write-Host "  • 已将 $restoredCount 个旧版 Antigravity Gravity.exe 快捷方式还原为官方 Antigravity.exe（保持单一任务栏图标）" -ForegroundColor Gray
  } elseif ($patchedCount -gt 0) {
    Write-Host "  • 已为 $patchedCount 个官方 Antigravity.exe 快捷方式补充 --remote-debugging-port=0" -ForegroundColor Gray
  }
} catch {}

if ($UpdateOnly) {
  Write-Host "  • 热更新同步完成（已同步修补快捷方式，并跳过首次安装耗时的 CLI/试启动步骤）" -ForegroundColor Gray
  Write-Host "`n✅ 引力套件 (Gravity Suite v2.2.54) 热更新完成！首次升级请完整退出并重启一次 Antigravity 以清除旧窗口残留的注入翻译。" -ForegroundColor Green
  exit 0
}

# 5. 为 app.asar 开启 CDP 调试端口（容错：若安装在 Program Files 无写权限或无独立 Node 则不阻塞快捷方式注入）
if ($nodeExe) {
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = "Continue"
    & $nodeExe (Join-Path $Here "enable-cdp.mjs")
  } catch {
    Write-Host "  ⚠️ [CDP] enable-cdp.mjs 执行出现异常（将由快捷方式 --remote-debugging-port=0 兜底）：$($_.Exception.Message)" -ForegroundColor Yellow
  } finally {
    $ErrorActionPreference = $prevEap
  }
} else {
  Write-Host "  • [CDP] 未检测到独立 Node.js，已跳过 app.asar 修补（将由快捷方式 --remote-debugging-port=0 兜底）" -ForegroundColor Yellow
}

# 6. 如未安装官方 Antigravity CLI (agy)，自动安装（设置 12 秒超时防止网络受限卡死）
if (-not (Get-Command "agy" -ErrorAction SilentlyContinue)) {
  Write-Host "  • 正在安装官方 Antigravity CLI (agy)..."
  try {
    $agyInstaller = Invoke-RestMethod -Uri "https://antigravity.google/cli/install.ps1" -TimeoutSec 12
    if ($agyInstaller) { Invoke-Expression $agyInstaller }
  } catch {}
}

# 7. 安装后 Windows 环境自检（sidecar_sdk、三扩展试启动、系统代理回环绕过检测）
Write-Host "`n🔍 正在执行 Windows 三扩展启动自检..." -ForegroundColor Cyan
$sdkEntry = Join-Path $env:USERPROFILE ".gemini\antigravity\lib\node_modules\sidecar_sdk\index.mjs"
if (Test-Path $sdkEntry) {
  Write-Host "  • [SDK] 已找到 sidecar_sdk: $sdkEntry" -ForegroundColor Gray
} else {
  Write-Host "  ⚠️ [SDK] 未检测到 $sdkEntry（若尚未登录/初始化过 Antigravity，请先登录客户端一次再重试）" -ForegroundColor Yellow
}

$sidecarEntries = @(
  @{ Name = "引力中枢 (gravity-hub)"; Path = (Join-Path $PluginsDst "gravity-hub\sidecars\dashboard\main.mjs") },
  @{ Name = "引力目录 (gravity-explorer)"; Path = (Join-Path $PluginsDst "gravity-explorer\sidecars\panel\main.mjs") },
  @{ Name = "引力文库 (gravity-vault)"; Path = (Join-Path $PluginsDst "gravity-vault\sidecars\dock\main.mjs") }
)

if ($nodeExe) {
  $prevLsAddr = $env:ANTIGRAVITY_LS_ADDRESS
  $prevCsrf = $env:ANTIGRAVITY_CSRF_TOKEN
  $prevPort = $env:ANTIGRAVITY_SIDECAR_WEB_PORT
  try {
    $env:ANTIGRAVITY_LS_ADDRESS = "127.0.0.1:5387"
    $env:ANTIGRAVITY_CSRF_TOKEN = "install-check"
    foreach ($item in $sidecarEntries) {
      $entryPath = $item.Path
      & $nodeExe --check $entryPath 2>$null
      if ($LASTEXITCODE -ne 0) {
        Write-Host "  ❌ [$($item.Name)] 语法检查失败: $entryPath" -ForegroundColor Red
        continue
      }
      $env:ANTIGRAVITY_SIDECAR_WEB_PORT = "0"
      $outTmp = Join-Path $env:TEMP "ag_check_out.txt"
      $errTmp = Join-Path $env:TEMP "ag_check_err.txt"
      Remove-Item $outTmp, $errTmp -ErrorAction SilentlyContinue
      $proc = Start-Process -FilePath $nodeExe -ArgumentList "`"$entryPath`"" -NoNewWindow -PassThru -RedirectStandardOutput $outTmp -RedirectStandardError $errTmp
      Start-Sleep -Milliseconds 1500
      if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        Write-Host "  ✅ [$($item.Name)] 试启动正常" -ForegroundColor Green
      } else {
        Write-Host "  ❌ [$($item.Name)] 试启动退出 (code=$($proc.ExitCode))" -ForegroundColor Red
        if (Test-Path $errTmp) { Get-Content $errTmp -Tail 12 | ForEach-Object { Write-Host "     $_" -ForegroundColor Red } }
        if (Test-Path $outTmp) { Get-Content $outTmp -Tail 6 | ForEach-Object { Write-Host "     $_" -ForegroundColor DarkGray } }
      }
      Remove-Item $outTmp, $errTmp -ErrorAction SilentlyContinue
    }
  } finally {
    $env:ANTIGRAVITY_LS_ADDRESS = $prevLsAddr
    $env:ANTIGRAVITY_CSRF_TOKEN = $prevCsrf
    $env:ANTIGRAVITY_SIDECAR_WEB_PORT = $prevPort
  }
} else {
  Write-Host "  • 未检测到独立 Node.js，已跳过三扩展语法检查与试启动（将由 Antigravity 内置 Node 24 直接拉起）" -ForegroundColor Yellow
}

try {
  $inet = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
  if ($inet -and $inet.ProxyEnable -eq 1) {
    $ov = [string]($inet.ProxyOverride)
    if ($ov -notmatch '<local>|127\.0\.0\.1|localhost') {
      Write-Host "  ⚠️ 检测到系统代理 ($($inet.ProxyServer)) 未配置绕过本地回环 (<local>;127.0.0.1;localhost)，可能导致侧边栏扩展白屏！建议在 Windows 代理设置中勾选「请勿将代理服务器用于本地(Intranet)地址」或加入 127.0.0.1;localhost;<local>。" -ForegroundColor Yellow
    }
  }
} catch {}

$bootLog = Join-Path $env:USERPROFILE ".gemini\antigravity\sidecar_data\gravity-suite-boot.log"
$agLogs = Join-Path $env:APPDATA "Antigravity\logs"
Write-Host "  • 启动日志路径: $bootLog" -ForegroundColor Gray
Write-Host "  • 客户端日志目录: $agLogs" -ForegroundColor Gray

Write-Host "`n✅ 引力套件 (Gravity Suite v2.2.54) 安装完成！请完整退出并重启一次 Antigravity，并在官方「设置 → 外观 → 语言」选择「简体中文」即可。" -ForegroundColor Green
