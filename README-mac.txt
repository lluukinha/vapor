My-tv — macOS Setup
===================

────────────────────────────────────────────────────────────────
STEP 1 — Open the app for the first time
────────────────────────────────────────────────────────────────
1. Open the .dmg and drag My-tv to your Applications folder.
2. Double-click My-tv to launch it.
3. macOS will block it with a message like "cannot be opened because
   the developer cannot be verified."
4. Go to: System Settings → Privacy & Security → scroll down to the
   Security section → click "Open Anyway" next to My-tv.
5. Launch My-tv again and confirm "Open" in the dialog.

────────────────────────────────────────────────────────────────
STEP 2 — Install FFmpeg for streaming and recording
────────────────────────────────────────────────────────────────
If you use Homebrew, run `brew install ffmpeg` in Terminal.
Otherwise, visit https://ffmpeg.org/download.html and install the
macOS executable in /usr/local/bin. Restart My-tv after installation.
