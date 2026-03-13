import Fastify from "fastify";
import { WebSocketServer } from "ws";

const host = process.env.RELAY_HOST?.trim() || "127.0.0.1";
const port = parsePort(process.env.RELAY_PORT, 18792);

const app = Fastify({
  logger: true,
});

let extensionSocket = null;
let nextRelayId = 1;

const cdpClients = new Set();
const pendingCommands = new Map();
const connectedTargets = new Map();

const extensionWss = new WebSocketServer({ noServer: true });
const cdpWss = new WebSocketServer({ noServer: true });

function parsePort(raw, fallback) {
  const value = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(value) && value > 0 && value <= 65535 ? value : fallback;
}

function createVersionPayload() {
  const payload = {
    Browser: "OpenClaw/extension-relay",
    "Protocol-Version": "1.3",
  };

  if (extensionIsConnected() || connectedTargets.size > 0) {
    payload.webSocketDebuggerUrl = `ws://${host}:${port}/cdp`;
  }

  return payload;
}

function extensionIsConnected() {
  return Boolean(extensionSocket && extensionSocket.readyState === extensionSocket.OPEN);
}

function listTargets() {
  return Array.from(connectedTargets.values()).map((target) => ({
    id: target.targetId,
    type: target.targetInfo.type ?? "page",
    title: target.targetInfo.title ?? "",
    description: target.targetInfo.title ?? "",
    url: target.targetInfo.url ?? "",
    webSocketDebuggerUrl: `ws://${host}:${port}/cdp`,
    devtoolsFrontendUrl: `/devtools/inspector.html?ws=${host}:${port}/cdp`,
  }));
}

function sendJson(ws, payload) {
  if (!ws || ws.readyState !== ws.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
}

function broadcastEvent(payload) {
  const encoded = JSON.stringify(payload);
  for (const ws of cdpClients) {
    if (ws.readyState !== ws.OPEN) {
      continue;
    }
    ws.send(encoded);
  }
}

function resolvePending(id, result, error) {
  const pending = pendingCommands.get(id);
  if (!pending) {
    return;
  }
  pendingCommands.delete(id);
  clearTimeout(pending.timer);
  if (error) {
    sendJson(pending.ws, {
      id: pending.commandId,
      sessionId: pending.sessionId,
      error: { message: error },
    });
    return;
  }
  sendJson(pending.ws, {
    id: pending.commandId,
    sessionId: pending.sessionId,
    result,
  });
}

function rejectAllPending(message) {
  for (const [id, pending] of pendingCommands) {
    clearTimeout(pending.timer);
    sendJson(pending.ws, {
      id: pending.commandId,
      sessionId: pending.sessionId,
      error: { message },
    });
    pendingCommands.delete(id);
  }
}

function sendExistingTargets(ws, mode) {
  for (const target of connectedTargets.values()) {
    if (mode === "autoAttach") {
      sendJson(ws, {
        method: "Target.attachedToTarget",
        params: {
          sessionId: target.sessionId,
          targetInfo: { ...target.targetInfo, attached: true },
          waitingForDebugger: false,
        },
      });
      continue;
    }

    sendJson(ws, {
      method: "Target.targetCreated",
      params: {
        targetInfo: { ...target.targetInfo, attached: true },
      },
    });
  }
}

function dropTargetBySession(sessionId) {
  const target = connectedTargets.get(sessionId);
  if (!target) {
    return null;
  }
  connectedTargets.delete(sessionId);
  return target;
}

function dropTargetsByTargetId(targetId) {
  const removed = [];
  for (const [sessionId, target] of connectedTargets) {
    if (target.targetId !== targetId) {
      continue;
    }
    connectedTargets.delete(sessionId);
    removed.push(target);
  }
  return removed;
}

async function routeCdpCommand(ws, command) {
  switch (command.method) {
    case "Browser.getVersion":
      return {
        protocolVersion: "1.3",
        product: "Chrome/OpenClaw-Extension-Relay",
        revision: "0",
        userAgent: "OpenClaw-Extension-Relay",
        jsVersion: "V8",
      };
    case "Browser.setDownloadBehavior":
    case "Target.setAutoAttach":
    case "Target.setDiscoverTargets":
      return {};
    case "Target.getTargets":
      return {
        targetInfos: Array.from(connectedTargets.values()).map((target) => ({
          ...target.targetInfo,
          attached: true,
        })),
      };
    case "Target.getTargetInfo": {
      const params = command.params ?? {};
      const targetId = typeof params.targetId === "string" ? params.targetId : undefined;
      if (targetId) {
        const target = Array.from(connectedTargets.values()).find((entry) => entry.targetId === targetId);
        return { targetInfo: target?.targetInfo };
      }
      if (command.sessionId && connectedTargets.has(command.sessionId)) {
        return { targetInfo: connectedTargets.get(command.sessionId)?.targetInfo };
      }
      return { targetInfo: Array.from(connectedTargets.values())[0]?.targetInfo };
    }
    case "Target.attachToTarget": {
      const params = command.params ?? {};
      const targetId = typeof params.targetId === "string" ? params.targetId : undefined;
      if (!targetId) {
        throw new Error("targetId required");
      }
      const target = Array.from(connectedTargets.values()).find((entry) => entry.targetId === targetId);
      if (!target) {
        throw new Error("target not found");
      }
      return { sessionId: target.sessionId };
    }
    default: {
      if (!extensionIsConnected()) {
        throw new Error("Extension not connected");
      }

      const relayId = nextRelayId++;
      const timer = setTimeout(() => {
        resolvePending(relayId, undefined, `extension request timeout: ${command.method}`);
      }, 30_000);

      pendingCommands.set(relayId, {
        ws,
        commandId: command.id,
        sessionId: command.sessionId,
        timer,
      });

      sendJson(extensionSocket, {
        id: relayId,
        method: "forwardCDPCommand",
        params: {
          method: command.method,
          params: command.params,
          sessionId: command.sessionId,
        },
      });

      return null;
    }
  }
}

function handleExtensionEvent(message) {
  const event = message.params ?? {};
  const method = event.method;
  const params = event.params;
  const sessionId = event.sessionId;

  if (typeof method !== "string") {
    return;
  }

  if (method === "Target.attachedToTarget") {
    const targetInfo = params?.targetInfo;
    if (targetInfo?.type && targetInfo.type !== "page") {
      return;
    }
    if (params?.sessionId && targetInfo?.targetId) {
      connectedTargets.set(params.sessionId, {
        sessionId: params.sessionId,
        targetId: targetInfo.targetId,
        targetInfo,
      });
    }
  } else if (method === "Target.detachedFromTarget") {
    if (params?.sessionId) {
      dropTargetBySession(params.sessionId);
    } else if (params?.targetId) {
      dropTargetsByTargetId(params.targetId);
    }
  } else if (method === "Target.targetDestroyed" || method === "Target.targetCrashed") {
    if (params?.targetId) {
      dropTargetsByTargetId(params.targetId);
    }
  } else if (method === "Target.targetInfoChanged") {
    const targetInfo = params?.targetInfo;
    const targetId = targetInfo?.targetId;
    if (targetId) {
      for (const [sid, target] of connectedTargets) {
        if (target.targetId !== targetId) {
          continue;
        }
        connectedTargets.set(sid, {
          ...target,
          targetInfo: { ...target.targetInfo, ...targetInfo },
        });
      }
    }
  }

  broadcastEvent({
    method,
    params,
    sessionId,
  });
}

app.get("/", async () => {
  return "OK";
});

app.get("/extension/status", async () => {
  return { connected: extensionIsConnected() };
});

app.get("/json/version", async () => {
  return createVersionPayload();
});

app.get("/json", async () => {
  return listTargets();
});

app.get("/json/list", async () => {
  return listTargets();
});

app.get("/json/activate/:targetId", async (_request, reply) => {
  reply.code(200).send("OK");
});

app.get("/json/close/:targetId", async (_request, reply) => {
  reply.code(200).send("OK");
});

app.server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", `http://${host}:${port}`);

  if (url.pathname === "/extension") {
    if (extensionIsConnected()) {
      socket.write("HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    extensionWss.handleUpgrade(request, socket, head, (ws) => {
      extensionWss.emit("connection", ws, request);
    });
    return;
  }

  if (url.pathname === "/cdp") {
    cdpWss.handleUpgrade(request, socket, head, (ws) => {
      cdpWss.emit("connection", ws, request);
    });
    return;
  }

  socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
  socket.destroy();
});

extensionWss.on("connection", (ws) => {
  extensionSocket = ws;
  app.log.info("Extension connected");

  ws.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (typeof message?.id === "number" && ("result" in message || "error" in message)) {
      resolvePending(message.id, message.result, typeof message.error === "string" ? message.error : undefined);
      return;
    }

    if (message?.method === "pong") {
      return;
    }

    if (message?.method === "forwardCDPEvent") {
      handleExtensionEvent(message);
    }
  });

  ws.on("close", () => {
    if (extensionSocket === ws) {
      extensionSocket = null;
      app.log.info("Extension disconnected");
      rejectAllPending("Extension disconnected");
    }
  });
});

cdpWss.on("connection", (ws) => {
  cdpClients.add(ws);

  ws.on("message", async (raw) => {
    let command;
    try {
      command = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (typeof command?.id !== "number" || typeof command?.method !== "string") {
      return;
    }

    try {
      const result = await routeCdpCommand(ws, command);
      if (result === null) {
        return;
      }

      if (command.method === "Target.setAutoAttach" && !command.sessionId) {
        sendExistingTargets(ws, "autoAttach");
      }

      if (command.method === "Target.setDiscoverTargets" && command.params?.discover === true) {
        sendExistingTargets(ws, "discover");
      }

      if (command.method === "Target.attachToTarget") {
        const targetId = command.params?.targetId;
        const target = Array.from(connectedTargets.values()).find((entry) => entry.targetId === targetId);
        if (target) {
          sendJson(ws, {
            method: "Target.attachedToTarget",
            params: {
              sessionId: target.sessionId,
              targetInfo: { ...target.targetInfo, attached: true },
              waitingForDebugger: false,
            },
          });
        }
      }

      sendJson(ws, {
        id: command.id,
        sessionId: command.sessionId,
        result,
      });
    } catch (error) {
      sendJson(ws, {
        id: command.id,
        sessionId: command.sessionId,
        error: {
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  });

  ws.on("close", () => {
    cdpClients.delete(ws);
  });
});

await app.listen({ host, port });
app.log.info(`relay listening on http://${host}:${port}`);
