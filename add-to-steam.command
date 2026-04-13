#!/usr/bin/env bash
# add-to-steam.command — Add My-tv to Steam as a non-Steam shortcut (macOS)
#
# HOW TO USE:
#   Double-click this file in Finder (opens Terminal automatically).
#   If macOS blocks it: right-click → Open → Open.
#
# What it does:
#   1. Closes Steam gracefully if it is running
#   2. Adds My-tv to your Steam library
#   3. Tells you to reopen Steam when done

# ---------------------------------------------------------------------------
# Close Steam if running
# ---------------------------------------------------------------------------
if pgrep -f "Steam.app" &>/dev/null || pgrep -x steam &>/dev/null; then
    echo "Steam is running — closing it now..."
    osascript -e 'quit app "Steam"' 2>/dev/null
    # Wait up to 10 s for Steam to exit
    for i in $(seq 1 10); do
        pgrep -f "Steam.app" &>/dev/null || break
        sleep 1
    done
    # Force-kill if still alive
    pkill -f "Steam.app" 2>/dev/null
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
    body += _str_field("Exe",          f'"{exe}"')
    body += _str_field("StartDir",     f'"{start_dir}"')
    body += _str_field("icon",         icon)
    body += _str_field("ShortcutPath", "")
    body += _str_field("LaunchOptions","--no-sandbox")
    body += _uint32_field("IsHidden",            0)
    body += _uint32_field("AllowDesktopConfig",  1)
    body += _uint32_field("AllowOverlay",         1)
    body += _uint32_field("openvr",               0)
    body += _uint32_field("Devkit",               0)
    body += _str_field("DevkitGameID",    "")
    body += _uint32_field("DevkitOverrideAppID", 0)
    body += _uint32_field("LastPlayTime",         0)
    body += _str_field("FlatpakAppID",    "")
    body += b"\x00tags\x00\x08"
    return b"\x00" + str(index).encode() + b"\x00" + body + b"\x08"

def _inject(data, exe, name, start_dir, icon=""):
    index = data.count(b"\x01Exe\x00")
    entry = _build_entry(index, exe, name, start_dir, icon)
    if data.endswith(b"\x08\x08"):
        return data[:-2] + entry + b"\x08\x08"
    return b"\x00shortcuts\x00" + entry + b"\x08\x08"

# --- Steam paths (macOS) ---

def find_shortcut_files():
    bases = [
        os.path.expanduser("~/Library/Application Support/Steam/userdata"),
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

ARTWORK = {
    "portait.png":     "p",      # 600x900  portrait cover
    "header-grid.png": "",       # 920x430  grid/header
    "hero.png":        "_hero",  # 1920x620 hero banner
    "logo.png":        "_logo",  # transparent logo
    "icon.png":        "_icon",  # 256x256  icon
}

def install_artwork(script_dir, app_id, grid_dir):
    art_dir = os.path.join(script_dir, "steam-artwork")
    if not os.path.isdir(art_dir):
        print("  (no steam-artwork folder found — skipping artwork)")
        return ""
    os.makedirs(grid_dir, exist_ok=True)
    icon_dest = ""
    for src_name, suffix in ARTWORK.items():
        src = os.path.join(art_dir, src_name)
        if not os.path.exists(src):
            print(f"  WARNING: artwork file not found: {src_name}")
            continue
        ext  = os.path.splitext(src_name)[1]
        dest = os.path.join(grid_dir, f"{app_id}{suffix}{ext}")
        shutil.copy2(src, dest)
        print(f"  Artwork: {src_name} → {os.path.basename(dest)}")
        if src_name == "icon.png":
            icon_dest = dest
    return icon_dest

# --- Find My-tv .app bundle ---

def find_vapor_app(script_dir):
    # 1. Exact match next to script
    for name in [f"{APP_NAME}.app", f"{APP_NAME.lower()}.app"]:
        p = os.path.join(script_dir, name)
        if os.path.isdir(p):
            return p
    # 2. Any .app bundle next to script
    for item in sorted(os.listdir(script_dir)):
        if item.endswith(".app") and os.path.isdir(os.path.join(script_dir, item)):
            return os.path.join(script_dir, item)
    # 3. Applications folder
    p = f"/Applications/{APP_NAME}.app"
    if os.path.isdir(p):
        return p
    return None

# --- Main ---

script_dir = os.path.dirname(os.path.abspath(sys.argv[1]))

app_bundle = find_vapor_app(script_dir)
if not app_bundle:
    print(f"ERROR: Could not find {APP_NAME}.app")
    print( "       Make sure this script is in the same folder as My-tv.app")
    print( "       or that My-tv is installed in /Applications.")
    sys.exit(1)

app_bundle = os.path.abspath(app_bundle)
start_dir  = os.path.dirname(app_bundle)
app_id     = _app_id(app_bundle, APP_NAME)
print(f"Found: {app_bundle}")

# Make the inner executable runnable (electron apps bundle their own binary)
inner_exe = os.path.join(app_bundle, "Contents", "MacOS", APP_NAME)
if os.path.exists(inner_exe):
    os.chmod(inner_exe, os.stat(inner_exe).st_mode | 0o111)

shortcut_files = find_shortcut_files()
if not shortcut_files:
    print("ERROR: Could not find a Steam installation.")
    print("       Make sure Steam is installed.")
    sys.exit(1)

updated = 0
for path in shortcut_files:
    uid       = os.path.basename(os.path.dirname(os.path.dirname(path)))
    config_dir = os.path.dirname(path)
    grid_dir   = os.path.join(config_dir, "grid")
    os.makedirs(config_dir, exist_ok=True)

    data = open(path, "rb").read() if os.path.exists(path) else b"\x00shortcuts\x00\x08\x08"

    if app_bundle.encode() in data:
        print(f"[user {uid}] Already in Steam shortcuts — skipping.")
        install_artwork(script_dir, app_id, grid_dir)
        continue

    if os.path.exists(path):
        shutil.copy2(path, path + ".bak")
        print(f"[user {uid}] Backed up shortcuts.vdf → shortcuts.vdf.bak")

    icon_path = install_artwork(script_dir, app_id, grid_dir)
    open(path, "wb").write(_inject(data, app_bundle, APP_NAME, start_dir, icon_path))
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
