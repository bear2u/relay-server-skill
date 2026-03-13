import WebSocket from "ws";

const host = process.env.RELAY_HOST?.trim() || "127.0.0.1";
const port = parsePort(process.env.RELAY_PORT, 18792);

async function main() {
  const { command, expression, targetHint, urlToOpen } = parseArgs(process.argv.slice(2));

  if (command === "help") {
    printHelp();
    return;
  }

  const targets = await fetchTargets();

  if (command === "tabs") {
    printJson(targets);
    return;
  }

  if (command === "open") {
    const cdp = await connectCdp();
    try {
      const result = await sendCommand(cdp, "Target.createTarget", {
        url: urlToOpen,
      });
      printJson({
        ok: true,
        url: urlToOpen,
        targetId: result?.targetId,
      });
      return;
    } finally {
      cdp.close();
    }
  }

  if (targets.length === 0) {
    throw new Error("No attached tabs found. Attach a tab in Chrome first.");
  }

  const target = resolveTarget(targets, targetHint);
  const cdp = await connectCdp();

  try {
    const { sessionId } = await sendCommand(cdp, "Target.attachToTarget", {
      targetId: target.id,
    });
    if (typeof sessionId !== "string" || !sessionId.trim()) {
      throw new Error("Failed to attach to target session.");
    }

    if (command === "text") {
      const text = await evaluate(cdp, sessionId, `
        (() => {
          const body = document.body;
          return body ? body.innerText : "";
        })()
      `);
      process.stdout.write(String(text ?? ""));
      if (!String(text ?? "").endsWith("\n")) {
        process.stdout.write("\n");
      }
      return;
    }

    if (command === "summary") {
      const summary = await evaluate(cdp, sessionId, buildSummaryExpression());
      process.stdout.write(formatSummary(summary));
      return;
    }

    if (command === "html") {
      const html = await evaluate(cdp, sessionId, `
        (() => document.documentElement ? document.documentElement.outerHTML : "")()
      `);
      process.stdout.write(String(html ?? ""));
      if (!String(html ?? "").endsWith("\n")) {
        process.stdout.write("\n");
      }
      return;
    }

    if (command === "eval") {
      const result = await evaluate(cdp, sessionId, expression);
      if (typeof result === "string") {
        process.stdout.write(result);
        if (!result.endsWith("\n")) {
          process.stdout.write("\n");
        }
        return;
      }
      printJson(result);
      return;
    }

    throw new Error(`Unsupported command: ${command}`);
  } finally {
    cdp.close();
  }
}

function parsePort(raw, fallback) {
  const value = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(value) && value > 0 && value <= 65535 ? value : fallback;
}

function parseArgs(args) {
  let targetHint;
  const positional = [];

  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if (current === "--target") {
      targetHint = args[i + 1];
      i += 1;
      continue;
    }
    positional.push(current);
  }

  const command = positional[0] || "help";
  const expression = positional.slice(1).join(" ").trim();
  const urlToOpen = positional[1]?.trim();

  if (command === "eval" && !expression) {
    throw new Error('Missing JavaScript expression. Example: npm run client -- eval "document.title"');
  }
  if (command === "open" && !urlToOpen) {
    throw new Error('Missing URL. Example: npm run client -- open "https://example.com"');
  }

  return {
    command,
    expression,
    targetHint,
    urlToOpen,
  };
}

async function fetchTargets() {
  const response = await fetch(`http://${host}:${port}/json/list`);
  if (!response.ok) {
    throw new Error(`Relay returned HTTP ${response.status} for /json/list`);
  }
  return await response.json();
}

function resolveTarget(targets, targetHint) {
  if (!targetHint) {
    return targets[0];
  }

  const exact = targets.find((target) => target.id === targetHint);
  if (exact) {
    return exact;
  }

  const prefixMatches = targets.filter((target) => String(target.id || "").startsWith(targetHint));
  if (prefixMatches.length === 1) {
    return prefixMatches[0];
  }
  if (prefixMatches.length > 1) {
    throw new Error(`Target hint "${targetHint}" is ambiguous.`);
  }

  throw new Error(`No target matched "${targetHint}".`);
}

async function connectCdp() {
  const ws = new WebSocket(`ws://${host}:${port}/cdp`);

  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  return ws;
}

function sendCommand(ws, method, params, sessionId) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1_000_000_000);

    const onMessage = (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (message?.id !== id) {
        return;
      }

      cleanup();

      if (message.error?.message) {
        reject(new Error(message.error.message));
        return;
      }

      resolve(message.result);
    };

    const onClose = () => {
      cleanup();
      reject(new Error("CDP socket closed before response."));
    };

    const onError = (error) => {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${method}`));
    }, 30_000);

    function cleanup() {
      clearTimeout(timer);
      ws.off("message", onMessage);
      ws.off("close", onClose);
      ws.off("error", onError);
    }

    ws.on("message", onMessage);
    ws.on("close", onClose);
    ws.on("error", onError);

    ws.send(
      JSON.stringify({
        id,
        method,
        params,
        sessionId,
      }),
    );
  });
}

async function evaluate(ws, sessionId, expression) {
  const result = await sendCommand(
    ws,
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );

  if (result?.exceptionDetails) {
    throw new Error(JSON.stringify(result.exceptionDetails));
  }

  return result?.result?.value;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp() {
  process.stdout.write(
    [
      "Relay App client",
      "",
      "Usage:",
      "  npm run client -- tabs",
      '  npm run client -- open "https://example.com"',
      "  npm run client -- summary [--target <id-or-prefix>]",
      "  npm run client -- text [--target <id-or-prefix>]",
      "  npm run client -- html [--target <id-or-prefix>]",
      '  npm run client -- eval "document.title" [--target <id-or-prefix>]',
      "",
      "Environment:",
      "  RELAY_HOST=127.0.0.1",
      "  RELAY_PORT=18792",
      "",
    ].join("\n"),
  );
}

function buildSummaryExpression() {
  return `
    (() => {
      const normalize = (value) => String(value ?? "").replace(/\\s+/g, " ").trim();
      const isVisible = (element) => {
        if (!(element instanceof Element)) return false;
        const style = window.getComputedStyle(element);
        if (!style || style.display === "none" || style.visibility === "hidden") return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const uniqueByText = (items, limit) => {
        const seen = new Set();
        const output = [];
        for (const item of items) {
          const key = normalize(item.text || item.href || "");
          if (!key || seen.has(key)) continue;
          seen.add(key);
          output.push(item);
          if (output.length >= limit) break;
        }
        return output;
      };
      const candidates = [
        document.querySelector("article"),
        document.querySelector("main"),
        document.querySelector("[role='main']"),
        document.body,
      ].filter(Boolean);
      let root = document.body;
      let bestScore = -1;
      for (const candidate of candidates) {
        const score = normalize(candidate.innerText).length;
        if (score > bestScore) {
          bestScore = score;
          root = candidate;
        }
      }

      const headings = Array.from(root.querySelectorAll("h1, h2, h3"))
        .filter(isVisible)
        .map((element) => ({
          level: element.tagName.toLowerCase(),
          text: normalize(element.textContent),
        }))
        .filter((item) => item.text)
        .slice(0, 20);

      const paragraphSelectors = "p, li, blockquote, article div, main div";
      let paragraphs = uniqueByText(
        Array.from(root.querySelectorAll(paragraphSelectors))
          .filter(isVisible)
          .map((element) => ({ text: normalize(element.textContent) }))
          .filter((item) => item.text.length >= 40),
        20,
      ).map((item) => item.text);

      if (paragraphs.length === 0) {
        paragraphs = uniqueByText(
          normalize(root.innerText)
            .split(/\\n+/)
            .map((text) => ({ text: normalize(text) }))
            .filter((item) => item.text.length >= 20),
          20,
        ).map((item) => item.text);
      }

      const links = uniqueByText(
        Array.from(root.querySelectorAll("a[href]"))
          .filter(isVisible)
          .map((element) => ({
            text: normalize(element.textContent),
            href: normalize(element.href),
          }))
          .filter((item) => item.href),
        20,
      );

      const buttons = uniqueByText(
        Array.from(root.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit']"))
          .filter(isVisible)
          .map((element) => ({
            text: normalize(element.textContent || element.value || element.getAttribute("aria-label") || ""),
          }))
          .filter((item) => item.text),
        15,
      ).map((item) => item.text);

      const metaDescription = document.querySelector('meta[name="description"]')?.content
        || document.querySelector('meta[property="og:description"]')?.content
        || "";
      const canonical = document.querySelector('link[rel="canonical"]')?.href || "";

      return {
        title: normalize(document.title),
        url: normalize(location.href),
        description: normalize(metaDescription),
        canonical: normalize(canonical),
        headings,
        paragraphs,
        links,
        buttons,
      };
    })()
  `;
}

function formatSummary(summary) {
  const lines = [];
  lines.push(`Title: ${summary?.title || ""}`);
  lines.push(`URL: ${summary?.url || ""}`);
  if (summary?.description) {
    lines.push(`Description: ${summary.description}`);
  }
  if (summary?.canonical) {
    lines.push(`Canonical: ${summary.canonical}`);
  }

  const headings = Array.isArray(summary?.headings) ? summary.headings : [];
  if (headings.length > 0) {
    lines.push("");
    lines.push("Headings:");
    for (const heading of headings) {
      lines.push(`- ${heading.level}: ${heading.text}`);
    }
  }

  const paragraphs = Array.isArray(summary?.paragraphs) ? summary.paragraphs : [];
  if (paragraphs.length > 0) {
    lines.push("");
    lines.push("Key Text:");
    for (const paragraph of paragraphs) {
      lines.push(`- ${paragraph}`);
    }
  }

  const links = Array.isArray(summary?.links) ? summary.links : [];
  if (links.length > 0) {
    lines.push("");
    lines.push("Links:");
    for (const link of links) {
      const label = link.text ? `${link.text} -> ${link.href}` : link.href;
      lines.push(`- ${label}`);
    }
  }

  const buttons = Array.isArray(summary?.buttons) ? summary.buttons : [];
  if (buttons.length > 0) {
    lines.push("");
    lines.push("Buttons:");
    for (const button of buttons) {
      lines.push(`- ${button}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

await main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
