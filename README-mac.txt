My-tv — macOS Setup
===================

Before the app works correctly on macOS, you need to allow both the app
and the bundled FFmpeg binary through macOS security.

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
STEP 2 — Allow FFmpeg (required for video playback)
────────────────────────────────────────────────────────────────
The first time you try to play a stream, macOS will block the bundled
FFmpeg binary. To allow it:

1. Try to play any channel or video in the app.
2. macOS will show a security alert — click "OK" to dismiss it.
3. Go to: System Settings → Privacy & Security → scroll down to the
   Security section → click "Open Anyway" next to ffmpeg.
4. Go back to the app and play again — it will now work.

────────────────────────────────────────────────────────────────
NOTE
────────────────────────────────────────────────────────────────
You only need to do this once. After allowing both My-tv and FFmpeg,
everything will work normally on every launch.

If System Settings does not show the "Open Anyway" button, open
Terminal and run:

  xattr -dr com.apple.quarantine /Applications/My-tv.app

Then try launching the app again.
