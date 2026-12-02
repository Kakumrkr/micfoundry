import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";

const browser = new URL("../../browser-sdk/", import.meta.url);
const files = new Map([
  ["/", ["demo/index.html", "text/html"]],
  ["/client.js", ["demo/client.js", "text/javascript"]],
  ["/livekit-global.js", ["demo/livekit-global.js", "text/javascript"]],
  [
    "/livekit.js",
    [
      "node_modules/livekit-client/dist/livekit-client.umd.js",
      "text/javascript",
    ],
  ],
]);
for (const module of [
  "index",
  "client",
  "connection",
  "confirmation-card",
  "livekit",
  "protocol",
  "replay",
]) {
  files.set(`/sdk/${module}.js`, [`dist/${module}.js`, "text/javascript"]);
}

export function demoHttp(handler) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (req.method === "GET") {
        const file = files.get(req.url);
        if (file) {
          const [path, mime] = file;
          const body = await readFile(new URL(path, browser));
          return res.writeHead(200, { "content-type": mime }).end(body);
        }
      }
      await handler(req, res);
    } catch {
      if (res.headersSent) return res.end();
      return res.writeHead(500).end();
    }
  };
}

export function json(res, status, body) {
  return res
    .writeHead(status, { "content-type": "application/json" })
    .end(JSON.stringify(body));
}

export function roomToken({ key, secret, identity, room, seconds, video }) {
  const encode = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const jwt = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    iss: key,
    sub: identity,
    exp: Math.floor(Date.now() / 1000) + seconds,
    video: { roomJoin: true, room, ...video },
  })}`;
  return `${jwt}.${createHmac("sha256", secret).update(jwt).digest("base64url")}`;
}
