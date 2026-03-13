---
name: relay-web-debugger
description: Use a local relay server plus Chrome extension to attach to an already-open Chrome tab, then inspect, summarize, scrape, verify, and debug that page through CDP. Trigger when the user mentions relay-app, Browser Relay, attached tab, Chrome extension, CDP, current Chrome tab, or wants to test/debug/scrape a local or third-party website from their real browser session instead of changing the site or launching an isolated browser.
---

# Relay Web Debugger

Use this skill to work against an attached Chrome tab through the local `relay-app` CDP bridge.

## Quick Rules

- Prefer this skill when the page is already open in Chrome or the user wants to keep their existing browser session.
- Do not ask the user to modify the target website.
- Do not require OpenClaw Gateway or `profile="chrome"` for this skill. Use `relay-app/server.js` and `relay-app/client.js`.
- If no attached tab exists, tell the user to start the relay server and verify the extension auto-attach domain list includes the target host. Manual clicking is the fallback, not the default.
- Start with `npm run client -- tabs` or `npm run client -- summary` before deeper actions.
- Reuse the same target id when multiple tabs are attached.

## Prerequisites

Confirm or establish these:

1. A reusable `relay-app` directory exists in a stable location. Prefer `RELAY_APP_DIR`; otherwise use a known fixed path you control.
2. `relay-app/server.js` is running.
3. `relay-app/chrome-extension` is loaded in Chrome.
4. The page is open in Chrome.
5. The target tab is attached and shows `ON`, either automatically by domain match or manually.

If the relay status page says `Relay reachable at http://127.0.0.1:18792/`, the extension can see the relay server. Then confirm either auto-attach or manual attach produced an `ON` badge.

## Standard Workflow

1. Identify the target page.
- For local projects, inspect the repo for the dev command and local URL.
- For third-party sites, use the URL already open in Chrome when possible.

2. Verify relay state.
- Resolve the relay app directory first.
- Prefer `cd "$RELAY_APP_DIR"` when set.
- Prefer the helper script: `./ensure-relay.sh`.
- This must behave as: if the Docker relay is already up, do nothing; otherwise start it.
- Fall back to `docker compose up -d --build` only when the helper script is unavailable.
- Fall back to `npm start` only when Docker is intentionally not being used.
- Then run `npm run client -- tabs`.
- If the site should auto-attach, verify the extension's saved domains include that host.

3. Read the current page first.
- If the user gave a URL and no useful attached tab exists, open it with `npm run client -- open "<url>"`.
- `cd relay-app && npm run client -- summary`
- `cd relay-app && npm run client -- text`
- `cd relay-app && npm run client -- eval "document.title"`

4. Use the output to guide debugging or testing.
- Summarize structure, key text, links, buttons, and page purpose.
- Confirm whether the current page matches the intended target.
- If needed, use additional CDP evaluation through `npm run client -- eval "..."`

5. After code changes in another project:
- Refresh the same attached tab.
- Let the extension auto-attach again after navigation when the host matches a saved domain.
- Re-run `summary`, `text`, or targeted `eval` checks against the same page.

## What This Is Good For

- Debugging a local web app in the real Chrome session.
- Inspecting a third-party site without changing its source.
- Scraping visible content, links, buttons, and page metadata.
- Re-checking the same page during iterative development.
- Working with sites that depend on existing login state, cookies, or extensions.

## Failure Handling

- If `npm run client -- tabs` returns no targets, first verify the extension domain list covers the current host. Then use a manual click only if auto-attach is not configured.
- If the extension shows `!`, start the relay server or fix the port in the extension options.
- If multiple tabs are attached, pass `--target <id-prefix>`.
- If `summary` is too noisy, use `eval` with a specific selector expression.

## Command Patterns

- `cd "$RELAY_APP_DIR" && ./ensure-relay.sh`
- `cd "$RELAY_APP_DIR" && docker compose up -d --build`
- `cd "$RELAY_APP_DIR" && npm start`
- `cd "$RELAY_APP_DIR" && npm run client -- tabs`
- `cd "$RELAY_APP_DIR" && npm run client -- open "https://example.com"`
- `cd "$RELAY_APP_DIR" && npm run client -- summary`
- `cd "$RELAY_APP_DIR" && npm run client -- text`
- `cd "$RELAY_APP_DIR" && npm run client -- html`
- `cd "$RELAY_APP_DIR" && npm run client -- eval "document.title"`
- `cd "$RELAY_APP_DIR" && npm run client -- summary --target D384`

## Prompt Patterns

- "Use $relay-web-debugger to inspect the Chrome tab I attached and summarize the page."
- "Use $relay-web-debugger to verify the current local app page after I refresh it."
- "Use $relay-web-debugger to scrape the visible content from the attached third-party site."
