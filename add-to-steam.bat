@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='%~f0'; $lines=Get-Content $f -Encoding UTF8; [ScriptBlock]::Create(($lines | Select-Object -Skip 1) -join \"`n\").Invoke()"
goto :eof
# ---- PowerShell starts here (line above is batch-only) ----
# add-to-steam.bat — Add My-tv to Steam as a non-Steam shortcut (Windows)
#
# HOW TO USE: Double-click this file. That's it.
# Steam will be closed automatically if running.
# Reopen Steam when done — My-tv will appear in your library.

$APP_NAME = "My-tv"
$ENC      = [System.Text.Encoding]::UTF8

# ---------------------------------------------------------------------------
# CRC32 (matches Steam's non-Steam shortcut ID formula)
# ---------------------------------------------------------------------------
function Get-CRC32([byte[]]$bytes) {
    [uint32]$crc  = 0xFFFFFFFF
    [uint32]$poly = 0xEDB88320
    foreach ($b in $bytes) {
        $crc = $crc -bxor [uint32]$b
        for ($i = 0; $i -lt 8; $i++) {
            if ($crc -band 1) { $crc = ($crc -shr 1) -bxor $poly }
            else               { $crc = $crc -shr 1 }
        }
    }
    return $crc -bxor 0xFFFFFFFF
}

function Get-AppId([string]$exe, [string]$name) {
    $crc = Get-CRC32 ($ENC.GetBytes($exe + $name))
    return [uint32]($crc -bor 0x80000000)
}

# ---------------------------------------------------------------------------
# Binary VDF helpers
# ---------------------------------------------------------------------------
function vStr([string]$key, [string]$val) {
    return [byte[]]0x01 + $ENC.GetBytes($key) + [byte[]]0x00 + $ENC.GetBytes($val) + [byte[]]0x00
}

function vU32([string]$key, [uint32]$val) {
    return [byte[]]0x02 + $ENC.GetBytes($key) + [byte[]]0x00 + [System.BitConverter]::GetBytes($val)
}

function Build-Entry([int]$index, [string]$exe, [string]$name, [string]$startDir, [string]$icon) {
    $appId = Get-AppId $exe $name
    $body  = @()
    $body += vU32 "appid"                $appId
    $body += vStr "AppName"              $name
    $body += vStr "Exe"                  "`"$exe`""
    $body += vStr "StartDir"             "`"$startDir`""
    $body += vStr "icon"                 $icon
    $body += vStr "ShortcutPath"         ""
    $body += vStr "LaunchOptions"        "--no-sandbox"
    $body += vU32 "IsHidden"             0
    $body += vU32 "AllowDesktopConfig"   1
    $body += vU32 "AllowOverlay"         1
    $body += vU32 "openvr"               0
    $body += vU32 "Devkit"               0
    $body += vStr "DevkitGameID"         ""
    $body += vU32 "DevkitOverrideAppID"  0
    $body += vU32 "LastPlayTime"         0
    $body += vStr "FlatpakAppID"         ""
    $body += [byte[]]0x00 + $ENC.GetBytes("tags") + [byte[]]0x00, 0x08  # empty tags object
    $header = [byte[]]0x00 + $ENC.GetBytes("$index") + [byte[]]0x00
    return $header + $body + [byte[]]0x08
}

function Inject-Shortcut([byte[]]$data, [string]$exe, [string]$name, [string]$startDir, [string]$icon) {
    # Count existing shortcuts by Exe field markers
    $marker = $ENC.GetBytes("`u{01}Exe`u{00}")
    $count  = 0
    $pos    = 0
    while ($true) {
        $idx = [Array]::IndexOf($data, $marker[0], $pos)
        if ($idx -lt 0) { break }
        $match = $true
        for ($i = 1; $i -lt $marker.Length; $i++) {
            if ($data[$idx + $i] -ne $marker[$i]) { $match = $false; break }
        }
        if ($match) { $count++; $pos = $idx + $marker.Length } else { $pos = $idx + 1 }
    }

    $entry = Build-Entry $count $exe $name $startDir $icon

    if ($data[-2] -eq 0x08 -and $data[-1] -eq 0x08) {
        return $data[0..($data.Length - 3)] + $entry + [byte[]]0x08, 0x08
    }
    $root = [byte[]]0x00 + $ENC.GetBytes("shortcuts") + [byte[]]0x00
    return $root + $entry + [byte[]]0x08, 0x08
}

# ---------------------------------------------------------------------------
# Find Steam userdata
# ---------------------------------------------------------------------------
function Find-SteamUserdata {
    # Registry is most reliable
    try {
        $reg = Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction Stop
        $ud  = Join-Path $reg.SteamPath "userdata"
        if (Test-Path $ud) { return $ud }
    } catch {}

    foreach ($p in @(
        "${env:ProgramFiles(x86)}\Steam\userdata",
        "$env:ProgramFiles\Steam\userdata",
        "$env:LOCALAPPDATA\Steam\userdata"
    )) { if (Test-Path $p) { return $p } }

    return $null
}

function Get-ShortcutFiles {
    $ud = Find-SteamUserdata
    if (-not $ud) { return @() }
    return Get-ChildItem $ud -Directory |
        Where-Object { $_.Name -match '^\d+$' } |
        ForEach-Object { Join-Path $_.FullName "config\shortcuts.vdf" }
}

# ---------------------------------------------------------------------------
# Artwork
# ---------------------------------------------------------------------------
$ARTWORK = @{
    "portait.png"     = "p"      # 600x900  portrait cover
    "header-grid.png" = ""       # 920x430  grid/header
    "hero.png"        = "_hero"  # 1920x620 hero banner
    "logo.png"        = "_logo"  # transparent logo
    "icon.png"        = "_icon"  # 256x256  icon
}

function Install-Artwork([string]$scriptDir, [uint32]$appId, [string]$gridDir) {
    $artDir = Join-Path $scriptDir "steam-artwork"
    if (-not (Test-Path $artDir)) {
        Write-Host "  (no steam-artwork folder found — skipping artwork)"
        return ""
    }
    New-Item -ItemType Directory -Force -Path $gridDir | Out-Null
    $iconDest = ""
    foreach ($kv in $ARTWORK.GetEnumerator()) {
        $src = Join-Path $artDir $kv.Key
        if (-not (Test-Path $src)) { Write-Host "  WARNING: artwork file not found: $($kv.Key)"; continue }
        $ext  = [System.IO.Path]::GetExtension($kv.Key)
        $dest = Join-Path $gridDir "$appId$($kv.Value)$ext"
        Copy-Item $src $dest -Force
        Write-Host "  Artwork: $($kv.Key) -> $(Split-Path $dest -Leaf)"
        if ($kv.Key -eq "icon.png") { $iconDest = $dest }
    }
    return $iconDest
}

# ---------------------------------------------------------------------------
# Find My-tv executable
# ---------------------------------------------------------------------------
function Find-My-tvExe([string]$scriptDir) {
    foreach ($pat in @("$APP_NAME.exe", "$APP_NAME-*.exe", "*.exe")) {
        $hits = Get-ChildItem $scriptDir -Filter $pat -ErrorAction SilentlyContinue |
                Sort-Object Name
        if ($hits) { return $hits[-1].FullName }
    }
    # Also check dist\ subfolder (dev builds)
    $dist = Join-Path $scriptDir "dist"
    if (Test-Path $dist) {
        $hits = Get-ChildItem $dist -Filter "*.exe" -ErrorAction SilentlyContinue | Sort-Object Name
        if ($hits) { return $hits[-1].FullName }
    }
    return $null
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
$scriptDir = Split-Path -Parent (Convert-Path $MyInvocation.MyCommand.Path 2>$null)
if (-not $scriptDir) { $scriptDir = $PSScriptRoot }
if (-not $scriptDir) { $scriptDir = (Get-Location).Path }

# Kill Steam if running
$steamProc = Get-Process -Name steam -ErrorAction SilentlyContinue
if ($steamProc) {
    Write-Host "Steam is running — closing it now..."
    $steamProc | Stop-Process -Force
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Process -Name steam -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
    }
    Write-Host "Steam closed."
    Write-Host ""
}

# Find exe
$exe = Find-My-tvExe $scriptDir
if (-not $exe) {
    Write-Host "ERROR: Could not find My-tv.exe."
    Write-Host "       Make sure this script is in the same folder as My-tv.exe"
    Read-Host "`nPress Enter to close"
    exit 1
}
Write-Host "Found: $exe"
$startDir = Split-Path $exe -Parent
$appId    = Get-AppId $exe $APP_NAME

# Find Steam shortcuts files
$shortcutFiles = Get-ShortcutFiles
if (-not $shortcutFiles) {
    Write-Host "ERROR: Could not find a Steam installation."
    Write-Host "       Make sure Steam is installed."
    Read-Host "`nPress Enter to close"
    exit 1
}

$updated = 0
foreach ($path in $shortcutFiles) {
    $uid      = Split-Path (Split-Path $path -Parent) -Parent | Split-Path -Leaf
    $configDir = Split-Path $path -Parent
    $gridDir   = Join-Path $configDir "grid"
    New-Item -ItemType Directory -Force -Path $configDir | Out-Null

    $empty = [byte[]]( 0x00 ) + $ENC.GetBytes("shortcuts") + [byte[]]( 0x00, 0x08, 0x08 )
    $data  = if (Test-Path $path) { [System.IO.File]::ReadAllBytes($path) } else { $empty }

    $exeBytes = $ENC.GetBytes($exe)
    $alreadyIn = $false
    $idx = [Array]::IndexOf($data, $exeBytes[0])
    while ($idx -ge 0 -and $idx + $exeBytes.Length -le $data.Length) {
        $seg = $data[$idx..($idx + $exeBytes.Length - 1)]
        if ([System.Linq.Enumerable]::SequenceEqual($seg, $exeBytes)) { $alreadyIn = $true; break }
        $idx = [Array]::IndexOf($data, $exeBytes[0], $idx + 1)
    }

    if ($alreadyIn) {
        Write-Host "[user $uid] Already in Steam shortcuts — skipping."
        Install-Artwork $scriptDir $appId $gridDir | Out-Null
        continue
    }

    if (Test-Path $path) {
        Copy-Item $path "$path.bak" -Force
        Write-Host "[user $uid] Backed up shortcuts.vdf -> shortcuts.vdf.bak"
    }

    $iconPath = Install-Artwork $scriptDir $appId $gridDir
    $newData  = Inject-Shortcut $data $exe $APP_NAME $startDir $iconPath
    [System.IO.File]::WriteAllBytes($path, $newData)
    Write-Host "[user $uid] Added My-tv to Steam shortcuts."
    $updated++
}

Write-Host ""
if ($updated -eq 0) {
    Write-Host "Nothing to do — My-tv is already in all Steam accounts found."
} else {
    Write-Host "Done! Added to $updated Steam account(s)."
    Write-Host "Open Steam and My-tv will appear in your library."
}

Read-Host "`nPress Enter to close"
