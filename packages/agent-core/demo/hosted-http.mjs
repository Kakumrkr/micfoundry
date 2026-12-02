import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import { createDemoHost } from "./host.mjs";
import { demoHttp, json, roomToken } from "./http.mjs";

const hash = (value) => createHash("sha256").update(value).digest();

export function limitHostedTurns({ limit = 12, openTranscription, reply }) {
  let remaining = limit;
  const exhausted = () => new Error("Demo turn limit reached");
  return {
    openTranscription(signal) {
      if (remaining === 0) return { push() {}, async finish() { throw exhausted(); } };
      remaining--;
      return openTranscription(signal);
    },
    reply(samples, turn) {
      if (!turn.transcribe) {
        if (remaining === 0) throw exhausted();
        remaining--;
      }
      return reply(samples, turn);
    },
  };
}

export function hostedDemo({
  base,
  url,
  key,
  secret,
  invite,
  connect,
  sessionMs = 300_000,
}) {
  const inviteHash = hash(`Bearer ${invite}`);
  const sessions = new Map();
  let stopping = false;

  async function join(req, res) {
    if (!timingSafeEqual(hash(req.headers.authorization ?? ""), inviteHash))
      return json(res, 403, { message: "Open the full demo invitation link." });
    if (stopping || sessions.size >= 2) {
      res.setHeader("Retry-After", "60");
      return json(res, 503, {
        message: "The demo is busy. Try again in a minute.",
      });
    }

    const access = randomBytes(32).toString("base64url");
    const room = `board-${randomUUID()}`;
    const host = createDemoHost({ base, access, tenantId: room });
    const worker = Promise.resolve().then(() =>
      connect({
        url,
        token: roomToken({
          key,
          secret,
          room,
          identity: "worker",
          seconds: 60,
        }),
        listener: "listener",
        host,
        onSessionEnd: () => void close(),
      }),
    );
    const timer = setTimeout(() => void close(), sessionMs);
    let closing;
    const session = { host, close, active: () => !closing };
    sessions.set(`Bearer ${access}`, session);

    function close() {
      if (closing) return closing;
      clearTimeout(timer);
      closing = worker
        .then((stop) => stop())
        .catch(() => {})
        .finally(() => {
          try {
            host.close();
          } finally {
            sessions.delete(`Bearer ${access}`);
          }
        })
        .catch(() => {});
      return closing;
    }

    res.once("close", () => {
      if (!res.writableEnded) void close();
    });
    try {
      await worker;
      if (!closing && !res.destroyed) {
        const token = roomToken({
          key,
          secret,
          room,
          identity: "listener",
          seconds: 60,
          video: { canPublishSources: ["microphone"], canPublishData: true },
        });
        return json(res, 200, {
          url,
          token,
          access,
          label: host.label,
          hosted: true,
        });
      }
    } catch {
      void close();
    }
    if (!res.destroyed)
      return json(res, 503, {
        message: "Voice service is unavailable. Try again shortly.",
      });
  }

  const server = createServer(
    demoHttp(async (req, res) => {
      if (req.method === "GET" && req.url === "/health")
        return json(res, stopping ? 503 : 200, { ready: !stopping });
      if (req.method !== "POST" || !["/join", "/decision"].includes(req.url))
        return res.writeHead(404).end();
      if (req.headers.origin !== base) return res.writeHead(403).end();
      if (req.url === "/join") return join(req, res);
      const session = sessions.get(req.headers.authorization);
      if (!session?.active()) return res.writeHead(403).end();
      return session.host.decide(req, res);
    }),
  );
  return {
    server,
    async close() {
      stopping = true;
      const closed = new Promise((resolve) => server.close(resolve));
      await Promise.all([
        closed,
        ...Array.from(sessions.values(), (session) => session.close()),
      ]);
    },
  };
}
