#!/usr/bin/env bash
# add-to-steam.sh — Add My-tv to Steam as a non-Steam shortcut.
chmod +x "$0" 2>/dev/null

# ---------------------------------------------------------------------------
# Log file — always written next to this script
# ---------------------------------------------------------------------------
LOG_FILE="$(dirname "$(realpath "$0")")/add-to-steam.log"
exec > >(tee -a "$LOG_FILE") 2>&1
echo "--- $(date '+%Y-%m-%d %H:%M:%S') ---"

# ---------------------------------------------------------------------------
# If not running inside a terminal, re-launch inside one
# ---------------------------------------------------------------------------
if [ ! -t 1 ]; then
    export VAPOR_SCRIPT="$(realpath "$0")"
    if   command -v konsole        &>/dev/null; then exec konsole --hold --workdir "$HOME" -e bash -c 'bash "$VAPOR_SCRIPT"'
    elif command -v xterm          &>/dev/null; then exec xterm -hold -e bash -c 'bash "$VAPOR_SCRIPT"'
    elif command -v gnome-terminal &>/dev/null; then exec gnome-terminal -- bash -c 'bash "$VAPOR_SCRIPT"; echo; read -rp "Press Enter to close..."'
    elif command -v xfce4-terminal &>/dev/null; then exec xfce4-terminal --hold -e bash -c 'bash "$VAPOR_SCRIPT"'
    else
        bash "$VAPOR_SCRIPT"
        exit $?
    fi
fi

echo "================================================"
echo "  Add My-tv to Steam"
echo "================================================"
echo ""

# ---------------------------------------------------------------------------
# Close Steam if it is running (remember to reopen it later)
# ---------------------------------------------------------------------------
STEAM_WAS_RUNNING=false
if pgrep -x steam &>/dev/null || pgrep -f "steam.sh" &>/dev/null; then
    STEAM_WAS_RUNNING=true
    echo "[1/3] Closing Steam..."
    pkill -x steam    2>/dev/null
    pkill -f "steam.sh" 2>/dev/null
    for i in $(seq 1 10); do
        pgrep -x steam &>/dev/null || break
        sleep 1
    done
    echo "      Steam closed."
else
    echo "[1/3] Steam is not running — continuing."
fi
echo ""

# ---------------------------------------------------------------------------
# Add My-tv to Steam shortcuts
# ---------------------------------------------------------------------------
echo "[2/3] Adding My-tv to Steam..."
echo ""

python3 - "$0" <<'PYEOF'
import binascii, os, shutil, struct, sys, traceback

APP_NAME = "My-tv"

# --- VDF binary helpers ---

def _str_field(key, value):
    return b"\x01" + key.encode() + b"\x00" + value.encode("utf-8") + b"\x00"

def _uint32_field(key, value):
    return b"\x02" + key.encode() + b"\x00" + struct.pack("<I", value & 0xFFFFFFFF)

def _app_id(exe, name):
    crc = binascii.crc32((exe + name).encode("utf-8")) & 0xFFFFFFFF
    return crc | 0x80000000

def _build_entry(index, exe, name, start_dir, icon=""):
    body  = _uint32_field("appid", _app_id(exe, name))
    body += _str_field("AppName", name)
    body += _str_field("Exe",           f'"{exe}"')
    body += _str_field("StartDir",      f'"{start_dir}"')
    body += _str_field("icon",          icon)
    body += _str_field("ShortcutPath",  "")
    body += _str_field("LaunchOptions", "")
    body += _uint32_field("IsHidden",           0)
    body += _uint32_field("AllowDesktopConfig",  1)
    body += _uint32_field("AllowOverlay",         1)
    body += _uint32_field("openvr",               0)
    body += _uint32_field("Devkit",               0)
    body += _str_field("DevkitGameID",    "")
    body += _uint32_field("DevkitOverrideAppID",  0)
    body += _uint32_field("LastPlayTime",          0)
    body += _str_field("FlatpakAppID",    "")
    body += b"\x00tags\x00\x08"
    return b"\x00" + str(index).encode() + b"\x00" + body + b"\x08"

def _inject(data, exe, name, start_dir, icon=""):
    index = data.count(b"\x01Exe\x00")
    entry = _build_entry(index, exe, name, start_dir, icon)
    if data.endswith(b"\x08\x08"):
        return data[:-2] + entry + b"\x08\x08"
    return b"\x00shortcuts\x00" + entry + b"\x08\x08"

# --- Steam paths ---

def find_shortcut_files():
    bases = [
        os.path.expanduser("~/.local/share/Steam/userdata"),
        os.path.expanduser("~/.steam/steam/userdata"),
        os.path.expanduser("~/.steam/root/userdata"),
    ]
    seen = set()
    results = []
    for base in bases:
        if not os.path.isdir(base):
            continue
        for uid in os.listdir(base):
            p = os.path.join(base, uid, "config", "shortcuts.vdf")
            real = os.path.realpath(p)
            if uid.isdigit() and real not in seen:
                seen.add(real)
                results.append(p)
    return results

# --- Artwork ---

ARTWORK = {
    "portait.png":     "p",
    "header-grid.png": "",
    "hero.png":        "_hero",
    "logo.png":        "_logo",
    "icon.png":        "_icon",
}

def install_artwork(script_dir, app_id, grid_dir):
    artwork_dir = os.path.join(script_dir, "steam-artwork")
    if not os.path.isdir(artwork_dir):
        print("  (no steam-artwork folder — skipping artwork)")
        return ""
    os.makedirs(grid_dir, exist_ok=True)
    icon_dest = ""
    for src_name, suffix in ARTWORK.items():
        src = os.path.join(artwork_dir, src_name)
        if not os.path.exists(src):
            continue
        ext  = os.path.splitext(src_name)[1]
        dest = os.path.join(grid_dir, f"{app_id}{suffix}{ext}")
        shutil.copy2(src, dest)
        if src_name == "icon.png":
            icon_dest = dest
    print("  Artwork installed.")
    return icon_dest

# --- Find executable ---

def find_exe(script_dir):
    p = os.path.join(script_dir, APP_NAME.lower())
    if os.path.isfile(p):
        return p
    return None

# --- Main ---

try:
    script_dir = os.path.dirname(os.path.abspath(sys.argv[1]))
    print(f"  Script dir : {script_dir}")

    exe = find_exe(script_dir)
    if not exe:
        print(f"  ERROR: Could not find 'my-tv' executable in {script_dir}")
        print(f"  Files in folder: {os.listdir(script_dir)}")
        sys.exit(1)

    exe       = os.path.abspath(exe)
    start_dir = os.path.dirname(exe)
    app_id    = _app_id(exe, APP_NAME)
    os.chmod(exe, os.stat(exe).st_mode | 0o111)
    print(f"  Executable : {exe}")

    shortcut_files = find_shortcut_files()
    if not shortcut_files:
        print("  ERROR: Could not find a Steam installation.")
        sys.exit(1)

    print(f"  Steam users: {[os.path.basename(os.path.dirname(os.path.dirname(p))) for p in shortcut_files]}")
    print("")

    updated = 0
    for vdf_path in shortcut_files:
        uid        = os.path.basename(os.path.dirname(os.path.dirname(vdf_path)))
        config_dir = os.path.dirname(vdf_path)
        grid_dir   = os.path.join(config_dir, "grid")
        os.makedirs(config_dir, exist_ok=True)

        data = open(vdf_path, "rb").read() if os.path.exists(vdf_path) else b"\x00shortcuts\x00\x08\x08"

        if exe.encode() in data:
            print(f"  [user {uid}] Already added — updating artwork only.")
            install_artwork(script_dir, app_id, grid_dir)
            continue

        if os.path.exists(vdf_path):
            shutil.copy2(vdf_path, vdf_path + ".bak")

        icon_path = install_artwork(script_dir, app_id, grid_dir)
        open(vdf_path, "wb").write(_inject(data, exe, APP_NAME, start_dir, icon_path))
        print(f"  [user {uid}] My-tv added to Steam!")
        updated += 1

    if updated == 0:
        print("  My-tv is already in Steam — nothing to do.")
    else:
        print(f"  Successfully added to {updated} Steam account(s).")

except Exception:
    print("")
    print("  UNEXPECTED ERROR:")
    traceback.print_exc()
    sys.exit(1)
PYEOF

PYTHON_EXIT=$?

echo ""

# ---------------------------------------------------------------------------
# Reopen Steam if it was running before
# ---------------------------------------------------------------------------
if [ "$STEAM_WAS_RUNNING" = "true" ]; then
    echo "[3/3] Restarting Steam..."
    nohup steam &>/dev/null &
    echo "      Steam is starting."
else
    echo "[3/3] Done. Open Steam to see My-tv in your library."
fi

echo ""
echo "================================================"
if [ $PYTHON_EXIT -eq 0 ]; then
    echo "  All done!"
else
    echo "  Something went wrong. See the error above."
fi
echo "================================================"
echo ""
read -rp "Press Enter to close..."
