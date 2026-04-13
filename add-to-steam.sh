#!/usr/bin/env bash
# add-to-steam.sh — Add My-tv to Steam as a non-Steam shortcut.
chmod +x "$0" 2>/dev/null
#
# HOW TO USE:
#   Double-click this file in your file manager, or run: bash add-to-steam.sh
#
# What it does:
#   1. Opens a terminal window if needed (double-click friendly)
#   2. Closes Steam if it is running
#   3. Adds My-tv to your Steam library
#   4. Tells you to reopen Steam when done

# ---------------------------------------------------------------------------
# If not running inside a terminal, re-launch inside one
# ---------------------------------------------------------------------------
if [ ! -t 1 ]; then
    export VAPOR_SCRIPT="$(realpath "$0")"
    # --workdir "$HOME" overrides Konsole's profile initial directory (avoids "could not find..." warning)
    if   command -v konsole        &>/dev/null; then exec konsole --hold --workdir "$HOME" -e bash -c 'bash "$VAPOR_SCRIPT"'
    elif command -v xterm          &>/dev/null; then exec xterm -hold -e bash -c 'bash "$VAPOR_SCRIPT"'
    elif command -v gnome-terminal &>/dev/null; then exec gnome-terminal -- bash -c 'bash "$VAPOR_SCRIPT"; echo; read -rp "Press Enter to close..."'
    elif command -v xfce4-terminal &>/dev/null; then exec xfce4-terminal --hold -e bash -c 'bash "$VAPOR_SCRIPT"'
    else
        bash "$VAPOR_SCRIPT" > "$(dirname "$VAPOR_SCRIPT")/add-to-steam.log" 2>&1
        exit $?
    fi
fi

# ---------------------------------------------------------------------------
# Close Steam if it is running
# ---------------------------------------------------------------------------
if pgrep -x steam &>/dev/null || pgrep -f "steam.sh" &>/dev/null; then
    echo "Steam is running — closing it now..."
    pkill -x steam 2>/dev/null
    pkill -f "steam.sh" 2>/dev/null
    # Wait up to 10 s for Steam to exit
    for i in $(seq 1 10); do
        pgrep -x steam &>/dev/null || break
        sleep 1
    done
    echo "Steam closed."
    echo
fi

# ---------------------------------------------------------------------------
# Run the Python logic inline
# ---------------------------------------------------------------------------
python3 - "$0" <<'PYEOF'
import binascii, glob, os, shutil, struct, sys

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
    body += _str_field("Exe", f'"{exe}"')
    body += _str_field("StartDir", f'"{start_dir}"')
    body += _str_field("icon", icon)
    body += _str_field("ShortcutPath", "")
    body += _str_field("LaunchOptions", "")
    body += _uint32_field("IsHidden", 0)
    body += _uint32_field("AllowDesktopConfig", 1)
    body += _uint32_field("AllowOverlay", 1)
    body += _uint32_field("openvr", 0)
    body += _uint32_field("Devkit", 0)
    body += _str_field("DevkitGameID", "")
    body += _uint32_field("DevkitOverrideAppID", 0)
    body += _uint32_field("LastPlayTime", 0)
    body += _str_field("FlatpakAppID", "")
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
    results = []
    for base in bases:
        if not os.path.isdir(base):
            continue
        for uid in os.listdir(base):
            if uid.isdigit():
                results.append(os.path.join(base, uid, "config", "shortcuts.vdf"))
    return results

# --- Artwork ---

# Maps source filename → Steam grid suffix
ARTWORK = {
    "portait.png":     "p",       # 600×900  portrait cover
    "header-grid.png": "",        # 920×430  grid/header
    "hero.png":        "_hero",   # 1920×620 hero banner
    "logo.png":        "_logo",   # transparent logo
    "icon.png":        "_icon",   # 256×256  icon
}

def install_artwork(script_dir, app_id, grid_dir):
    artwork_dir = os.path.join(script_dir, "steam-artwork")
    if not os.path.isdir(artwork_dir):
        print("  (no steam-artwork folder found — skipping artwork)")
        return None

    os.makedirs(grid_dir, exist_ok=True)
    icon_dest = None

    for src_name, suffix in ARTWORK.items():
        src = os.path.join(artwork_dir, src_name)
        if not os.path.exists(src):
            print(f"  WARNING: artwork file not found: {src_name}")
            continue
        ext = os.path.splitext(src_name)[1]          # .png
        dest = os.path.join(grid_dir, f"{app_id}{suffix}{ext}")
        shutil.copy2(src, dest)
        print(f"  Artwork: {src_name} → {os.path.basename(dest)}")
        if src_name == "icon.png":
            icon_dest = dest

    return icon_dest

# --- Find My-tv executable and artwork root ---
# Expected layout:
#   <script_dir>/
#     add-to-steam.sh
#     my-tv/
#       My-tv
#       steam-artwork/
#
# Returns (exe_path, artwork_root)

def find_vapor(script_dir):
    # Script lives inside linux-unpacked/ alongside the My-tv binary
    for name in [APP_NAME, APP_NAME.lower()]:
        p = os.path.join(script_dir, name)
        if os.path.isfile(p):
            return p, script_dir
    return None, None

# --- Main ---

# sys.argv[1] is the path to the .sh file itself (passed by bash above)
script_dir = os.path.dirname(os.path.abspath(sys.argv[1]))
print(f"Script dir : {script_dir}")
print(f"Looking for: {os.path.join(script_dir, APP_NAME)}")

exe, artwork_root = find_vapor(script_dir)
if not exe:
    print("ERROR: Could not find My-tv.")
    print("       Expected My-tv binary in the same folder as this script.")
    print(f"       Contents of script dir: {os.listdir(script_dir)}")
    sys.exit(1)

exe = os.path.abspath(exe)
start_dir = os.path.dirname(exe)
app_id = _app_id(exe, APP_NAME)
print(f"Found exe  : {exe}")
print(f"Artwork dir: {artwork_root}")

os.chmod(exe, os.stat(exe).st_mode | 0o111)

shortcut_files = find_shortcut_files()
print(f"Steam users: {shortcut_files if shortcut_files else 'NONE FOUND'}")
if not shortcut_files:
    print("ERROR: Could not find a Steam installation.")
    print("       Make sure Steam is installed.")
    sys.exit(1)

updated = 0
for path in shortcut_files:
    uid = os.path.basename(os.path.dirname(os.path.dirname(path)))
    config_dir = os.path.dirname(path)
    grid_dir = os.path.join(config_dir, "grid")
    os.makedirs(config_dir, exist_ok=True)

    data = open(path, "rb").read() if os.path.exists(path) else b"\x00shortcuts\x00\x08\x08"

    if exe.encode() in data:
        print(f"[user {uid}] Already in Steam shortcuts — skipping.")
        install_artwork(artwork_root, app_id, grid_dir)
        continue

    if os.path.exists(path):
        shutil.copy2(path, path + ".bak")
        print(f"[user {uid}] Backed up shortcuts.vdf → shortcuts.vdf.bak")

    icon_path = install_artwork(artwork_root, app_id, grid_dir) or ""
    open(path, "wb").write(_inject(data, exe, APP_NAME, start_dir, icon_path))
    print(f"[user {uid}] Added My-tv to Steam shortcuts.")
    updated += 1

if updated == 0:
    print("\nNothing to do — My-tv is already in all Steam accounts found.")
else:
    print(f"\nDone! Added to {updated} Steam account(s).")
    print("Open Steam and My-tv will appear in your library.")
PYEOF

echo
read -rp "Press Enter to close..."
