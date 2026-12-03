import { strict as assert } from "node:assert";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { prompts } from "./prompts.js";
import { createSession } from "./session.mjs";
import { staticFiles } from "./web-files.mjs";

const destination = resolve(".notes/pages/dist");
const entries = [
  { id: "move", title: "Move Priya’s appointment", role: "front-desk", turns: ["move", "sharma"] },
  { id: "note", title: "Read Tom Becker’s note", role: "front-desk", turns: ["note"] },
  { id: "cancel", title: "A stylist tries to cancel", role: "stylist", turns: ["cancel"] },
];
const assets = new Map();
let audioBytes = 0;

async function audio(path, source) {
  if (!assets.has(path)) {
    const wave = await readFile(new URL(source, import.meta.url));
    assert.equal(wave.toString("ascii", 0, 4), "RIFF");
    assert.equal(wave.toString("ascii", 36, 40), "data");
    assets.set(path, { source, duration: Math.ceil(1_000 * wave.readUInt32LE(40) / wave.readUInt32LE(28)) });
    audioBytes += wave.length;
  }
  return assets.get(path).duration;
}

async function capture({ id, title, role, turns }) {
  const session = createSession({ tenantId: "maple", role });
  try {
    const diary = session.diary();
    const exchanges = [];
    const timeline = [];
    let card;
    for (const [index, turn] of turns.entries()) {
      const request = { type: "typed", id: `${id}-${index}`, text: prompts[turn], screen: { day: "2026-12-07" } };
      const source = `salon/clips/replay/${turn}.wav`;
      const lead = await audio(source, `./clips/replay/${turn}.wav`) + 150;
      const frames = [{ atMs: 0, audio: source }];
      const recorded = await session.scripted(request.text, request.id, request.screen, { spoken: true });
      assert.equal(recorded.filter((frame) => frame.audio).length, 1, `${turn} assistant recording`);
      const reply = recorded.find((frame) => frame.audio);
      const duration = await audio(reply.audio.slice(1), staticFiles.get(reply.audio)[0]);
      for (const frame of recorded) {
        if (frame.audio) frames.push({ atMs: lead + frame.atMs, audio: frame.audio.slice(1) });
        else {
          card = frame.packet?.confirmation ?? card;
          const offset = frame.packet.type === "receipt" ? reply.atMs + duration : frame.atMs;
          frames.push({ atMs: lead + offset, packet: frame.packet });
        }
      }
      exchanges.push({ request, frames });
      timeline.push(session.telemetry().events.slice());
    }
    let decision;
    if (id === "move") {
      assert.equal(card?.action, "moveAppointment");
      const response = await session.decide({ operation: "decide", request: card.request, proposal: card.proposal, decision: "yes", source: "tap" });
      assert.ok(response.ok);
      decision = { ...await response.json(), events: session.telemetry().events.slice() };
      assert.equal(decision.diary.bookings.find(({ id }) => id === "a05").startsAt, "2026-12-07T21:00:00.000Z");
    } else {
      assert.equal(card, undefined);
      assert.deepEqual(session.diary(), diary);
    }
    return { id, title, diary, timeline, decision, recording: { version: 1, exchanges } };
  } finally {
    await session.close();
  }
}

const replays = [];
for (const entry of entries) replays.push(await capture(entry));
assert.ok(audioBytes < 5_000_000, `Replay audio is ${audioBytes} bytes`);
await rm(destination, { recursive: true, force: true });
await mkdir(resolve(destination, "salon"), { recursive: true });
await mkdir(resolve(destination, "sdk"), { recursive: true });
const config = JSON.stringify({ mode: "replay", replays });
assert.ok(audioBytes + Buffer.byteLength(config) < 5_000_000, "Recorded sessions exceed 5 MB");
await writeFile(resolve(destination, "salon/config.json"), config);
for (const [path, [source, mime]] of staticFiles) {
  if (path.includes("livekit") || path === "/sdk/index.js" || mime === "audio/wav") continue;
  if (path === "/") {
    const html = await readFile(new URL(source, import.meta.url), "utf8");
    await writeFile(resolve(destination, "index.html"), html.replace(/^.*(?:livekit\.js|type="importmap").*\r?\n/gm, ""));
  } else await copyFile(new URL(source, import.meta.url), resolve(destination, path.slice(1)));
}
for (const [path, { source }] of assets) {
  const file = resolve(destination, path);
  await mkdir(dirname(file), { recursive: true });
  await copyFile(new URL(source, import.meta.url), file);
}
console.log(`Built three salon replays with ${audioBytes} audio bytes and ${Buffer.byteLength(config)} JSON bytes in ${destination}`);
