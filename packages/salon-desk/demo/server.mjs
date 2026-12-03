import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { readBrowserPacket } from "../../browser-sdk/dist/protocol.js";
import { SEED } from "../dist/index.js";
import { createSession } from "./session.mjs";
import { staticFiles } from "./web-files.mjs";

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

const digest = (secret) => createHash("sha256").update(secret).digest();

export function startSalonDesk({ port = 7870, live, devtools = false, hosted } = {}) {
  const sessions = new Map();
  const ttl = 30 * 60_000;
  const mode = live || hosted ? "live" : "scripted";
  const invite = hosted?.invite && digest(hosted.invite);
  let occupied;

  function closeSession(key) {
    const existing = sessions.get(key);
    if (!existing) return Promise.resolve();
    sessions.delete(key);
    clearTimeout(existing.timer);
    const closed = existing.session.close();
    if (occupied === key) void closed.finally(() => { occupied = undefined; });
    return closed;
  }

  async function joinHosted(req, res, key, entry) {
    if (invite && !timingSafeEqual(invite, digest(String(req.headers["x-demo-invite"] ?? ""))))
      return json(res, 403, { message: "Open the full demo invitation link to use the microphone." });
    if (hosted.quota?.()) return json(res, 429, { message: "Free voice quota is limited right now." });
    if (occupied && occupied !== key) {
      res.setHeader("Retry-After", "30");
      return json(res, 503, { message: "Live demo queue is busy. Please try again in 30 seconds." });
    }
    if (!occupied) {
      occupied = key;
      const duration = hosted.sessionMs ?? 300_000;
      entry.expiresAt = Date.now() + duration;
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => closeSession(key), duration);
      entry.timer.unref();
    }
    res.once("close", () => { if (!res.writableEnded) closeSession(key); });
    try {
      const credentials = await entry.session.credentials(() => closeSession(key));
      if (!sessions.has(key) || res.destroyed) return res.writeHead(401).end();
      return json(res, 200, { ...credentials, expiresAt: entry.expiresAt });
    } catch {
      closeSession(key);
      return json(res, 503, { message: "Voice provider unavailable. Reconnect to retry." });
    }
  }

  const server = createServer(async (req, res) => {
    const origin = hosted?.origin ?? `http://127.0.0.1:${server.address().port}`;
    const path = new URL(req.url, origin).pathname;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (!hosted && req.headers.host !== new URL(origin).host) return res.writeHead(403).end();
      if (req.method === "GET") {
        if (hosted && path === "/health") return json(res, 200, { ready: true });
        const file = staticFiles.get(path);
        if (file) {
          const [source, mime] = file;
          const content = await readFile(new URL(source, import.meta.url));
          return res.writeHead(200, { "content-type": mime }).end(content);
        }
        if (path === "/salon/config" || path === "/salon/config.json")
          return json(res, 200, { mode, devtools, ...(hosted && { hosted: true, replayUrl: hosted.replayUrl }) });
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
        const session = createSession({ tenantId, role, live: hosted?.createLive?.() ?? live, devtools });
        const timer = setTimeout(() => closeSession(key), ttl);
        timer.unref();
        sessions.set(key, { session, timer });
        return json(res, 200, { key, diary: session.diary() });
      }
      const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
      const entry = sessions.get(key);
      const session = entry?.session;
      if (!session) return json(res, 401, { message: "Your practice session has ended." });
      if (req.method === "GET" && path === "/salon/telemetry") {
        const quota = occupied === key && hosted?.quota?.();
        return json(res, 200, { ...session.telemetry(), ...(quota && { quota }) });
      }
      if (req.method === "GET" && path === "/salon/devtools")
        return session.devtools ? json(res, 200, session.devtools()) : res.writeHead(404).end();
      if (req.method !== "POST") return res.writeHead(405).end();
      if (path === "/salon/close") {
        closeSession(key);
        return res.writeHead(204).end();
      }
      if (path === "/salon/join") {
        if (hosted) return joinHosted(req, res, key, entry);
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
        if (hosted && occupied !== key) return res.writeHead(403).end();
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
  server.closeSessions = () => Promise.all([...sessions.keys()].map(closeSession));
  return server.listen(port, hosted?.address ?? "127.0.0.1");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.SALON_PORT ?? 7870);
  const server = startSalonDesk({ port, devtools: process.argv.includes("--devtools") });
  server.on("listening", () => console.log(`Open http://127.0.0.1:${server.address().port}/`));
}
