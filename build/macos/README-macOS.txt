ATS Co-Driver for macOS
======================

Your tablet becomes the GPS and dashboard of your truck in American Truck Simulator.
Free and open source. This is the macOS build (Apple Silicon).

Requirements
------------
- macOS 12 or newer on an Apple Silicon Mac (M1/M2/M3/M4...).
- American Truck Simulator from Steam (the native macOS build).
- About 2 GB of free disk space: the map is built on your Mac from your own game files.

Install
-------
1. Unzip ATS-Co-Driver-__VERSION__-macOS.zip.
2. Drag "ATS Co-Driver.app" into /Applications (or anywhere you like).
3. Open the app. macOS may warn that it is from an unidentified developer (the app is
   free software and not notarized by Apple): right-click the app and choose Open once, or run:
       xattr -dr com.apple.quarantine "/Applications/ATS Co-Driver.app"
4. The first start builds the map from your game files (a few minutes, once) and downloads
   the voice (about 60 MB). Progress is shown in your browser. Keep the app running while
   you play; closing it stops Co-Driver.
5. Start American Truck Simulator. The first time it asks about "advanced SDK features": choose OK.
6. On your phone or tablet (same Wi-Fi), scan the QR code or open the address shown, then
   "Add to Home screen". If macOS asks whether "node" may accept incoming network
   connections, allow it.

Voice
-----
The bundled voice engine (Piper) speaks with the natural offline voice "Amy".
If Piper could not be bundled, Co-Driver uses the macOS system voice instead
(System Settings > Accessibility > Spoken Content).

Uninstall
---------
Quit ATS Co-Driver, then double-click "Uninstall ATS Co-Driver.command".
It removes the game plugin and asks whether to delete the map, the voice and your settings,
and whether to move the app to the Trash.

Troubleshooting
---------------
- Logs: ~/Library/Logs/ATS-Co-Driver.out.log (Finder launches) and
  ~/Library/Application Support/ATS Co-Driver/logs/ (launcher.log, server.log, map-*.log).
- "ATS Co-Driver is damaged and cannot be opened": the download was quarantined by
  Gatekeeper. Run the xattr command from step 3, or right-click the app and choose Open.
- The tablet cannot connect: make sure both devices are on the same Wi-Fi network and that
  the macOS firewall allows incoming connections for the app.
- The game does not see the plugin: it is installed into
  "American Truck Simulator.app/Contents/MacOS/plugins" and loaded when the game starts.

Not affiliated with or endorsed by SCS Software. American Truck Simulator is a trademark
of SCS Software. No game data is included.
