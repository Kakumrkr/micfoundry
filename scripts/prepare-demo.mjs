import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import shared from "../bench/windows-assets.json" with { type: "json" };
import platforms from "./demo-assets.json" with { type: "json" };

const existing = new Map(shared.map((asset) => [asset.file, asset]));

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}

async function verifiedAsset(cache, { file, url, sha256: expected }, signal) {
  const destination = join(cache, file);
  if (await sha256(destination).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  }) === expected) return destination;
  console.log(`Downloading ${file}`);
  const partial = `${destination}.${randomUUID()}.partial`;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error(`Download failed for ${file} (HTTP ${response.status})`);
    const hash = createHash("sha256");
    await pipeline(Readable.fromWeb(response.body), async function* (source) {
      for await (const bytes of source) {
        hash.update(bytes);
        yield bytes;
      }
    }, createWriteStream(partial, { flags: "wx" }), { signal });
    if (hash.digest("hex") !== expected) throw new Error(`SHA-256 mismatch for ${file}`);
    await rename(partial, destination);
    return destination;
  } finally {
    await rm(partial, { force: true });
  }
}

async function unpack(archive, destination, { sha256: checksum, strip, members, binary }) {
  const marker = join(destination, `.${basename(archive)}.sha256`);
  const cached = await readFile(marker, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (cached === checksum) {
    const ready = await Promise.all((binary ? [binary] : members ?? ["package.json"]).map(
      (file) => access(join(destination, file)).then(() => true, () => false),
    ));
    if (ready.every(Boolean)) return;
  }
  await mkdir(destination, { recursive: true });
  execFileSync("tar", ["-xf", archive, "-C", destination,
    ...(strip ? ["--strip-components", String(strip)] : []), ...(members ?? [])], { stdio: "inherit" });
  await writeFile(marker, checksum);
}

export async function prepareDemo(signal) {
  const platform = `${process.platform}-${process.arch}`;
  const assets = platforms[platform];
  if (!assets) throw new Error("Live mode supports Windows and Linux x64. Use pnpm demo --scripted for recorded practice.");
  const cache = resolve(".notes/bench");
  const native = join(cache, "demo", platform);
  const downloads = join(native, "downloads");
  await mkdir(downloads, { recursive: true });
  for (const name of ["qwen.gguf", "ggml-base.en.bin", "lexicon-en-us.txt", "kitten-nano-en-v0_8-fp32.tar.bz2"]) {
    const pin = existing.get(name);
    const path = await verifiedAsset(cache, pin, signal);
    if (pin.unpack) await unpack(path, cache, pin);
  }
  const binaries = {};
  for (const name of ["llama", "livekit"]) {
    const pin = { ...existing.get(assets[name].file), ...assets[name] };
    const destination = join(native, name);
    await unpack(await verifiedAsset(cache, pin, signal), destination, pin);
    binaries[name] = join(destination, pin.binary);
  }
  for (const binding of [...platforms.bindings, ...assets.bindings]) {
    const file = basename(new URL(binding.url).pathname);
    const path = await verifiedAsset(downloads, { ...binding, file }, signal);
    await unpack(path, join(native, "node_modules", binding.name), { ...binding, strip: 1 });
  }
  return { ...binaries, cache, bindings: native, libraries: dirname(binaries.llama) };
}
