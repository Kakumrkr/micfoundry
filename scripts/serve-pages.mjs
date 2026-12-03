import { once } from "node:events";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(".notes/pages/dist");
const prefix = "/voice-toolkit/";
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/svg+xml", ".wav": "audio/wav" };

export async function servePages(port, onMiss = () => {}) {
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== "GET" || !req.url.startsWith(prefix)) throw new Error();
      const name = req.url.slice(prefix.length) || "index.html";
      if (!/^(?:[\w-]+\/)*[\w-]+\.(?:html|css|js|json|svg|ico|wav)$/.test(name)) throw new Error();
      const file = resolve(root, name);
      await stat(file);
      res.setHeader("Content-Type", mime[extname(name)]);
      createReadStream(file).on("error", () => res.destroy()).pipe(res);
    } catch {
      onMiss(req.url);
      res.writeHead(404).end();
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await servePages(7871);
  console.log(`Open ${url}`);
}
