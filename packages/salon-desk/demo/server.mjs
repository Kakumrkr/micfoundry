import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readBrowserPacket } from "../../browser-sdk/dist/protocol.js";
import { SEED } from "../dist/index.js";
import { createSession } from "./session.mjs";

const staticFiles = new Map([
  ["/", ["./index.html", "text/html"]],
  ["/salon/desk.css", ["./desk.css", "text/css"]],
  ["/salon/assistant.css", ["./assistant.css", "text/css"]],
  ["/livekit.js", ["../../browser-sdk/node_modules/livekit-client/dist/livekit-client.umd.js", "text/javascript"]],
  ["/livekit-global.js", ["../../browser-sdk/demo/livekit-global.js", "text/javascript"]],
  ["/favicon.ico", ["./mark.svg", "image/svg+xml"]],
]);
for (const name of ["app", "calendar", "assistant", "audio", "prompts"])
  staticFiles.set(`/salon/${name}.js`, [`./${name}.js`, "text/javascript"]);
for (const name of ["index", "client", "connection", "confirmation-card", "devtools", "livekit", "protocol", "replay"])
  staticFiles.set(`/sdk/${name}.js`, [`../../browser-sdk/dist/${name}.js`, "text/javascript"]);
for (const name of ["which-priya", "move", "jordan", "role", "tenant", "note"])
  staticFiles.set(`/salon/clips/${name}.wav`, [`./clips/${name}.wav`, "audio/wav"]);

const json = (res, status, body) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

async function body(req) {
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 12 * 1024) throw new RangeError("Request too large");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function startSalonDesk({ port = 7870, live, devtools = false } = {}) {
  const sessions = new Map();
  const ttl = 30 * 60_000;
  const mode = live ? "live" : "scripted";
  function closeSession(key) {
    const existing = sessions.get(key);
    if (!existing) return;
    sessions.delete(key);
    clearTimeout(existing.timer);
    existing.session.close();
  }

  const server = createServer(async (req, res) => {
    const expectedHost = `127.0.0.1:${server.address().port}`;
    const origin = `http://${expectedHost}`;
    const path = new URL(req.url, origin).pathname;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (req.headers.host !== expectedHost) return res.writeHead(403).end();
      if (req.method === "GET") {
        const file = staticFiles.get(path);
        if (file) {
          const [source, mime] = file;
          const content = await readFile(new URL(source, import.meta.url));
          return res.writeHead(200, { "content-type": mime }).end(content);
        }
        if (path === "/salon/config") return json(res, 200, { mode, devtools });
      }
      if (!path.startsWith("/salon/")) return res.writeHead(404).end();
      if (req.method === "POST" && req.headers.origin !== origin) return res.writeHead(403).end();
      if (req.method === "POST" && path === "/salon/session") {
        const { tenantId, role } = JSON.parse(await body(req));
        const seed = SEED.find(({ id }) => id === tenantId);
        if (!seed?.staff.some(([, , memberRole]) => memberRole === role))
          return json(res, 400, { message: "Choose a salon and an available role." });
        if (sessions.size >= 32) return json(res, 503, { message: "Too many open practice sessions." });
        const key = randomBytes(24).toString("hex");
        const session = createSession({ tenantId, role, live, devtools });
        const timer = setTimeout(() => closeSession(key), ttl);
        timer.unref();
        sessions.set(key, { session, timer });
        return json(res, 200, { key, diary: session.diary() });
      }
      const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
      const session = sessions.get(key)?.session;
      if (!session) return json(res, 401, { message: "Your practice session has ended." });
      if (req.method === "GET" && path === "/salon/telemetry") return json(res, 200, session.telemetry());
      if (req.method === "GET" && path === "/salon/devtools")
        return session.devtools ? json(res, 200, session.devtools()) : res.writeHead(404).end();
      if (req.method !== "POST") return res.writeHead(405).end();
      if (path === "/salon/close") {
        closeSession(key);
        return res.writeHead(204).end();
      }
      if (path === "/salon/join") {
        try {
          const credentials = await session.credentials(() => closeSession(key));
          return json(res, 200, credentials);
        } catch {
          return json(res, 503, { message: "Voice provider unavailable. Reconnect to retry." });
        }
      }
      if (path === "/salon/turn" && mode === "scripted") {
        const packet = readBrowserPacket(await body(req));
        if (packet?.type !== "typed") return res.writeHead(400).end();
        return json(res, 200, await session.scripted(packet.text, packet.id, packet.screen));
      }
      if (path === "/salon/decision") {
        const command = JSON.parse(await body(req));
        if (!["decide", "undo"].includes(command.operation)) return res.writeHead(400).end();
        const result = await session.decide(command);
        return json(res, result.status, await result.json());
      }
      return res.writeHead(404).end();
    } catch (error) {
      const badRequest = error instanceof SyntaxError || error instanceof RangeError;
      if (res.headersSent) return res.end();
      return json(res, badRequest ? 400 : 503, { message: badRequest ? "Invalid request." : "Voice provider unavailable. Try again." });
    }
  });
  server.on("close", () => {
    for (const key of sessions.keys()) closeSession(key);
  });
  return server.listen(port, "127.0.0.1");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.SALON_PORT ?? 7870);
  const server = startSalonDesk({ port, devtools: process.argv.includes("--devtools") });
  server.on("listening", () => console.log(`Open http://127.0.0.1:${server.address().port}/`));
}
