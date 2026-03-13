# Relay Server

Standalone local Chrome relay server plus unpacked Chrome extension for driving an existing Chrome tab over CDP.

This folder is intended to be reusable in other projects. You can copy `relay-app/` into another repository and run it as an independent local tool.

## What This Does

- `server.js` starts a local relay on `127.0.0.1:18792`
- `chrome-extension/` is the unpacked Chrome extension
- The extension attaches to the current tab with `chrome.debugger`
- The relay exposes a small CDP-compatible bridge at `/json/version`, `/json/list`, `/cdp`, and `/extension`

## Open Source Use

This folder is designed to be used as a small standalone component in other projects.

Typical reuse cases:

- local web app QA in a real Chrome session
- scraping or inspecting a third-party website without modifying it
- attaching a Chrome tab to a custom agent or automation flow
- running a lightweight local relay next to another project

You do not need the rest of the OpenClaw repository to understand the runtime flow in this folder.

## Requirements

- Node.js installed
- Google Chrome or Chromium
- Docker Desktop or Docker Engine if you want background containerized runtime

## Project Layout

- `server.js`: local relay server
- `client.js`: simple CDP client for reading tab content
- `chrome-extension/`: unpacked Chrome extension source
- `compose.yaml`: background Docker service
- `ensure-relay.sh`: start-if-needed helper
- `skills/relay-web-debugger/`: reusable Codex skill

## Install

```bash
cd relay-app
npm install
```

If you copied this folder into another repository, run the same command from that copied folder.

## Run The Relay Server

Default:

```bash
cd relay-app
npm start
```

Custom host/port:

```bash
cd relay-app
RELAY_HOST=127.0.0.1 RELAY_PORT=18792 npm start
```

When the server is up, this should respond:

```bash
curl http://127.0.0.1:18792/json/version
```

Expected shape:

```json
{"Browser":"OpenClaw/extension-relay","Protocol-Version":"1.3"}
```

## Load The Chrome Extension

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select `relay-app/chrome-extension`
5. Pin the extension

## Configure The Extension

1. Open the extension options page
2. Leave the port as `18792` unless you changed `RELAY_PORT`
3. Add any hosts you want to auto-attach, for example:
   - `localhost`
   - `127.0.0.1`
   - `*.staging.example.com`
4. Click `Save`
5. Confirm the status says the relay is reachable

## Attach A Tab

1. Start the relay server
2. Open the page you want to control in Chrome
3. Click the extension toolbar button on that tab
4. Confirm the badge shows `ON`

Only attached tabs can be controlled.

If the tab hostname matches one of the saved auto-attach domains, the extension will attach automatically after load and navigation.

## Typical Local Workflow

1. Start your web app dev server
2. Start `relay-app/server.js`
3. Open your app in Chrome
4. Attach the tab with the extension
5. Use your automation or agent flow against the attached tab

## Reuse In Another Project

Minimal integration pattern:

1. Copy this folder into your repo, for example `tools/relay-server/`
2. Start the relay:

```bash
cd tools/relay-server
./ensure-relay.sh
```

3. Load the unpacked extension from `tools/relay-server/chrome-extension`
4. Add your local dev host to `Auto-attach domains`
5. Open or refresh the page in Chrome
6. Use `client.js` or the bundled skill to inspect and test the attached tab

## Read Current Tab Content With CDP

This repo includes a small CDP client script:

```bash
cd relay-app
npm run client -- tabs
```

Show attached tabs:

```bash
cd relay-app
npm run client -- tabs
```

Parse the current page into a structured summary:

```bash
cd relay-app
npm run client -- summary
```

Read visible text from the first attached tab:

```bash
cd relay-app
npm run client -- text
```

Read full HTML from the first attached tab:

```bash
cd relay-app
npm run client -- html
```

Run custom JavaScript in the attached tab:

```bash
cd relay-app
npm run client -- eval "document.title"
```

If more than one tab is attached, pick one by target id or prefix:

```bash
cd relay-app
npm run client -- summary --target 4A2F
```

## Troubleshooting

### Red `!` badge on the extension

The relay server is not reachable.

Check:

- `npm start` is still running
- The extension port matches the relay port
- `curl http://127.0.0.1:18792/json/version` returns JSON

### Extension loads but attach fails

Check:

- You clicked the extension on a normal web page, not `chrome://...`
- The relay server is still running
- No other process is already using port `18792`

### Port already in use

Use another port:

```bash
cd relay-app
RELAY_PORT=19092 npm start
```

Then update the extension options to the same port.

## Run In Docker

Build and start in the background:

```bash
cd relay-app
docker compose up -d --build
```

Check status:

```bash
cd relay-app
docker compose ps
curl http://127.0.0.1:18792/json/version
```

Stop it:

```bash
cd relay-app
docker compose down
```

With `restart: unless-stopped`, the container stays in the background and comes back on Docker restart until you explicitly stop it.

## Ensure Relay Automatically

Use the helper script to get the behavior "if running, skip; otherwise start":

```bash
cd relay-app
./ensure-relay.sh
```

This script:

- checks whether `relay-server` is already running
- starts `docker compose up -d --build` only when needed
- waits for `http://127.0.0.1:18792/json/version` to become healthy

## Fully Automated Flow

If the extension is loaded, connected, and the target host matches one of the saved auto-attach domains, you can let the tooling open a tab and attach it automatically.

Example:

```bash
cd relay-app
npm run client -- open "https://esb.codedeck.kr/"
npm run client -- tabs
npm run client -- summary
```

This works best when:

- the relay server is already running
- the extension has been reloaded after changes
- the target domain is in `Auto-attach domains`

## Skill Integration

This folder includes a reusable skill at:

- `skills/relay-web-debugger/`

The intended workflow for agents is:

1. run `./ensure-relay.sh`
2. open a target URL with `npm run client -- open "<url>"`
3. rely on extension auto-attach for matching domains
4. read and test the page with `tabs`, `summary`, `text`, `html`, and `eval`
