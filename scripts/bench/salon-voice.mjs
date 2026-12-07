import { writeFile } from "node:fs/promises";
import { cpus, release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { formatSalonSpeech, salonLexicon } from "../../packages/salon-desk/demo/pronunciation.mjs";
import { click, connectSample, launch, openChrome, startUtterance, waitFor } from "./chrome.mjs";
import { createClips, summarize } from "./voice.mjs";

const trials = [
  { id: "read", text: "What time is Priya Sharma's haircut today?", action: "listAppointments",
    reply: /Priya Sharma.*(?:3(?::00)?\s*PM|three)/is, appointment: "a05" },
  { id: "which-priya", text: "Move Priya's appointment from three in the afternoon to four in the afternoon.",
    action: "listAppointments", reply: /(?=.*Sharma)(?=.*Patel).*\?/is, appointment: "a05", second: "a09" },
  { id: "move-confirmed", text: "Priya Sharma.", action: "moveAppointment",
    reply: /Priya Sharma.*4 PM/is, appointment: "a05", decision: "yes",
    target: "2026-12-07T21:00:00.000Z" },
  { id: "cancel-declined", text: "Cancel Priya Sharma's color appointment on Friday at ten in the morning.", action: "cancelAppointment",
    reply: /cancel.*Priya Sharma.*Friday/is, appointment: "a22", decision: "no" },
];

export function scoreSalonTurn({ fixture, checks }) {
  return checks.action === true && checks.reply === true && checks.pending === true &&
    (!["move-confirmed", "cancel-declined"].includes(fixture) || checks.decision === true);
}

export function summarizeSalonVoice(rows) {
  return summarize(rows, [], (_fixture, row) => scoreSalonTurn(row));
}

function startDemo() {
  let url, hardware, replyTts;
  const demo = launch("pwsh", ["-NoProfile", "-File", "bench/windows.ps1", "-SalonDemo"], (line) => {
    if (line.startsWith("Open http://127.0.0.1:7870/")) url = line.slice(5).trim();
    if (line.startsWith("{")) {
      const record = JSON.parse(line);
      hardware ??= record.benchmarkHardware;
      replyTts ??= record.replyTts;
    }
  }, { ...process.env, VOICE_TOOLKIT_BENCH: "1", SALON_DEVTOOLS: "1" });
  return {
    close: demo.close,
    async ready() {
      await waitFor(() => { demo.check(); return url; }, "local salon demo", 180_000);
      return { url, hardware, replyTts };
    },
  };
}

const installObserver = `
  const request = window.fetch;
  window.fetch = async (url, ...args) => {
    const response = await request(url, ...args);
    if (String(url).endsWith("/devtools") && response.ok)
      window.benchmarkCapture = await response.clone().json();
    return response;
  };
`;

const audioTimes = () => {
  const { clipEnd, firstAudio, released } = window.voiceBench;
  return {
    clipEndToBrowserAudioMs: firstAudio == null ? null : Math.round((firstAudio - clipEnd) * 1_000),
    releaseToBrowserAudioMs: firstAudio == null ? null : Math.round((firstAudio - released) * 1_000),
  };
};

async function capture(page, read, description) {
  return waitFor(async () => {
    const view = await page.evaluate(() => window.benchmarkCapture);
    return view && read(view);
  }, description);
}

async function reset(page) {
  await page.evaluate(() => { window.benchmarkCapture = undefined; });
  await click(page, "#reset");
  await click(page, "#reset-confirm");
  await waitFor(() => page.evaluate(() => !document.querySelector("#connect").hidden &&
    !document.querySelector("#connect").disabled), "fresh practice diary");
  await connectSample(page, "Ready for you");
}

async function runTurn(page, expected, clip) {
  const prior = await page.evaluate(() => window.benchmarkCapture?.turns.length ?? 0);
  await startUtterance(page, clip.base64);
  await waitFor(() => page.evaluate(() => ["idle", "waiting"].includes(document.querySelector("#orb").dataset.state)),
    `${expected.id} reply to finish`, 55_000);
  const observed = await page.evaluate(audioTimes);
  await click(page, "#toggle-timeline");
  const { turn, scenario } = await capture(page, (view) =>
    view.turns.length > prior && view.scenario && { turn: view.turns.at(-1), scenario: view.scenario },
  `${expected.id} completed trace`);
  const browser = await page.evaluate(() => ({
    ghost: document.querySelector("[data-ghost]")?.dataset.start,
    before: document.querySelector("[data-booking=a05]")?.dataset.start,
    card: !document.querySelector("#card-actions").hidden,
  }));
  const matching = turn.host.filter(({ response }) => response.action === expected.action);
  const snapshot = (data) => data.snapshot.appointments.find(({ id }) => id === expected.appointment);
  const reply = expected.reply.test(turn.captions.join(" "));
  let action, pending, decision;
  if (expected.decision) {
    const proposal = matching.find(({ response }) => response.status === "pending" &&
      response.input.appointmentId === expected.appointment &&
      (expected.target ? response.input.startsAt === expected.target : response.preview.after.status === "cancelled"));
    action = Boolean(proposal);
    pending = browser.card && snapshot(scenario).version === 1 &&
      (!expected.target || (browser.before === "900" && browser.ghost === "960"));
    if (browser.card) {
      await click(page, expected.decision === "yes" ? "#confirm" : "#decline");
      const settled = await capture(page, (view) => view.scenario?.decisions.length > scenario.decisions.length && view.scenario,
        `${expected.id} trusted decision`);
      const status = await waitFor(() => page.evaluate(() => document.querySelector("#card-actions").hidden && ({
        moved: document.querySelector("[data-booking=a05]")?.dataset.start,
      })), `${expected.id} card closed`);
      const next = snapshot(settled);
      decision = settled.decisions.at(-1).decision === expected.decision &&
        (expected.target ? next.startsAt === expected.target && next.version === 2 && status.moved === "960" :
          isDeepStrictEqual(snapshot(scenario), next));
    }
  } else {
    action = matching.some(({ response }) => response.status === "done" &&
      response.result?.rows?.some(({ id }) => id === expected.appointment) &&
      (!expected.second || response.result.rows.some(({ id }) => id === expected.second)));
    pending = !browser.card && !browser.ghost && snapshot(scenario).version === 1;
  }
  await click(page, "#close-timeline");
  await delay(300);
  return {
    fixture: expected.id, observed,
    checks: { action, reply, pending, ...(expected.decision && { decision: !!decision }) },
    worker: { status: turn.status, stages: turn.stages },
  };
}

const helpText = `Salon voice benchmark

Runs the local salon demo, drives it in Chrome, and records how fast
spoken replies arrive for a set of appointment requests.

Usage:
  node scripts/bench/salon-voice.mjs [options]

Options:
  --rounds <n>      Number of benchmark rounds, 1 to 25 (default: 5)
  --browser <path>  Path to the Chrome executable to use (optional)
  -h, --help        Show this help and exit

Example (smoke run):
  node scripts/bench/salon-voice.mjs --rounds 1

Results are written to .notes/bench/voice-salon-results.json
`;
async function main() {
  const { values } = parseArgs({ options: { rounds: { type: "string", default: "5" }, browser: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) {
    console.log(helpText);
    return;
  }
  const rounds = Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 25)
    throw new Error("--rounds must be an integer from 1 through 25");
  const clips = await createClips(trials.map(({ id, text }) => ({ id, text: formatSalonSpeech(text) })), {
    lexicon: await salonLexicon(),
  });
  const demo = startDemo();
  let page;
  try {
    const { url, hardware, replyTts } = await demo.ready();
    page = await openChrome(url, values.browser, {
      prepare: ({ call }) => call("Page.addScriptToEvaluateOnNewDocument", { source: installObserver }),
      ready: () => document.querySelector("#intro")?.open,
    });
    await click(page, "#skip-intro");
    await connectSample(page, "Ready for you");
    await runTurn(page, trials[0], clips.get(trials[0].id));
    const rows = [];
    for (let round = 1; round <= rounds; round++) {
      await reset(page);
      for (const [index, trial] of trials.entries()) {
        if (index === 1 || index === 3) await reset(page);
        const row = { round, ...await runTurn(page, trial, clips.get(trial.id)) };
        rows.push(row);
        const result = scoreSalonTurn(row) ? "pass" : JSON.stringify(row.checks);
        console.log(`Round ${round} ${trial.id} ${result} ${row.observed.clipEndToBrowserAudioMs ?? "no audio"} ms`);
      }
    }
    const summary = summarizeSalonVoice(rows);
    const report = {
      capturedAt: new Date().toISOString(),
      runtime: {
        ...hardware, cpu: cpus()[0]?.model.trim(), windows: release(), node: process.version,
        browser: page.version, replyTts,
      },
      protocol: {
        rounds, warmupTurns: 1, sampleRate: 24_000, speakerId: 0, mode: "push-to-talk",
        fixtures: trials.map(({ id }) => {
          const { samples, pcmSha256 } = clips.get(id);
          return { id, samples, pcmSha256 };
        }),
      },
      summary, rows,
    };
    const output = ".notes/bench/voice-salon-results.json";
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(summary, output);
    if (summary.correctActions !== rows.length || summary.completedAudioTurns !== rows.length) process.exitCode = 1;
  } finally {
    try { page?.close(); }
    finally { demo.close(); }
  }
}

if (import.meta.main) await main();
