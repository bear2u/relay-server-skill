# Relay App Chrome Extension (Browser Relay)

Purpose: attach the local relay app to an existing Chrome tab so a local CDP relay server can automate it.

## Dev / load unpacked

1. Start the relay server and ensure it is reachable at `http://127.0.0.1:18792/` (default).
2. Chrome → `chrome://extensions` → enable “Developer mode”.
3. “Load unpacked” → select this `chrome-extension` directory.
4. Pin the extension. Click the icon on a tab to attach/detach.

## Options

- `Relay port`: defaults to `18792`.
