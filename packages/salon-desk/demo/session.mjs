import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConversation, localConversationBudget } from "../../agent-core/dist/index.js";
import { createVoiceReply } from "../../agent-core/dist/voice-turn.js";
import { createSalonHost, DEMO_NOW, localParts, openSalonData, SEED } from "../dist/index.js";
import { captureSession } from "./capture.mjs";
import { currentRequest, promptKey } from "./prompts.js";
import { audioClips, policy, recordedModel } from "./recording.mjs";

export function createSession({ tenantId, role, live, devtools, replayModel }) {
  const data = openSalonData();
  const member = data.staff(tenantId).find((person) => person.role === role);
  const tenant = data.tenant(tenantId);
  const journalDirectory = mkdtempSync(join(tmpdir(), "voice-salon-"));
  const host = createSalonHost({
    data, journalDirectory, signedIn: { tenantId, staffId: member.id }, spokenDecisions: true,
  });
  const capture = devtools ? captureSession({ tenantId, role, snapshot: () => data.snapshot(tenantId) }) : undefined;
  const controller = new AbortController();
  const conversation = createConversation({ budgetTokens: localConversationBudget });
  const events = [];
  const traces = [];
  const requests = new Map();
  let worker;
  let workerStarting;
  let shutdown;
  let closed = false;
  let scriptedBusy = false;
  let sequence = 0;
  let activeTurn;

  function record(label, detail) {
    events.push({ id: ++sequence, turn: activeTurn, label, detail });
    if (events.length > 80) events.shift();
  }

  function trace(result, frames) {
    traces.push(result);
    if (traces.length > 10) traces.shift();
    capture?.finish(result, frames);
  }

  function action(command, { trusted = false, signal = controller.signal } = {}) {
    const handle = trusted ? host.handleUser : host.handle;
    return handle(new Request("http://salon.local/action", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command), signal,
    }));
  }

  async function send(command, signal) {
    const response = await action(command, { signal });
    const state = response.ok || capture ? await response.clone().json() : undefined;
    capture?.host(command, state);
    if (!response.ok) return response;
    if (command.operation === "propose" || command.operation === "revise") {
      if (state.preview) record("Records resolved");
      if (state.confirmation === "required" && state.status === "pending") {
        record("Proposal created", state.proposal);
      }
    }
    if (command.operation === "execute" && state.status === "done" &&
        state.result && !state.result.unmatched) {
      const empty = state.result.rows?.length === 0 && !state.result.reason;
      record(empty ? "Diary checked" : "Records resolved");
    }
    return response;
  }

  function observe(event, turn) {
    activeTurn = turn;
    capture?.frame({ ...event, turn });
    if (event.type === "caption" && event.role === "user") record("Heard");
  }

  async function decide(command) {
    const response = await action(command, { trusted: true });
    if (!response.ok) return response;
    const result = await response.json();
    const audit = await action({ operation: "audit", request: command.request });
    for (const event of await audit.json()) {
      const { event: kind, sequence: id, source } = event;
      const key = JSON.stringify([command.request, id]);
      if (requests.has(key)) continue;
      if (kind === "execute.done") {
        record("Executed once", command.request);
        if (result.undo === "available") record("Undo open");
      }
      if (kind === "confirmed") record("Confirmed", source);
      if (kind === "declined") record("Declined", source);
      if (kind === "undo.done") record("Undone", command.request);
      requests.set(key, true);
    }
    return Response.json({ result, diary: diary() });
  }

  const baseModel = replayModel ?? live?.model ?? recordedModel();
  const model = {
    ...baseModel,
    async complete(messages, ...args) {
      const key = promptKey(currentRequest(messages.findLast(({ role }) => role === "user")?.content));
      if (key === "cancel" && !host.tools.some(({ name }) => name === "cancelAppointment")) {
        const refusal = await send({ operation: "propose", request: activeTurn, action: "cancelAppointment", input: {} });
        if (refusal.status === 403) {
          record("Access refused");
          return { text: "Only front desk staff can cancel an appointment." };
        }
      }
      if (key === "maple" && tenantId !== "maple") {
        record("Access refused");
        return { text: "Your Lotus Lane session can only open the Lotus Lane diary." };
      }
      const last = messages.at(-1);
      if (live && last?.role === "tool") {
        const { rows } = JSON.parse(last.content);
        const names = Array.isArray(rows) && rows.map(({ client }) => client);
        if (names?.length === 2 && names[0] !== names[1] &&
            names.every((name) => name?.startsWith("Priya "))) {
          const result = { text: `Did you mean ${names[0]} or ${names[1]}?` };
          capture?.reply(result);
          return result;
        }
      }
      const result = await baseModel.complete(messages, ...args);
      capture?.reply(result);
      return result;
    },
  };
  let capturedAudio;
  const speech = live?.speech ?? {
    policy,
    async transcribe() { return ""; },
    async *synthesize(answer) {
      capturedAudio = audioClips.get(answer);
      if (capturedAudio || replayModel) yield Int16Array.of(1);
    },
  };
  const today = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: tenant.timeZone }).format(DEMO_NOW);
  const reply = createVoiceReply({
    speech, model, send, tools: host.tools, spokenDecisions: true,
    context: [
      `${tenant.name}. Today is ${today}. Signed in as ${member.name}, ${member.role}.`,
      "The diary and client directory are scoped to this salon. Only front desk staff can book, move or cancel.",
      "For a move or cancellation, look up the existing appointment with listAppointments. Use the existing time in the lookup, never the requested new time. Client names go in clientName.",
      "When one booking matches and the user requested a change, use its ID to call the change tool. The app will read back the proposal and offer confirmation. Do not ask for permission before calling the change tool.",
      "If two people match, ask the user to choose and stop. For the follow-up, use the matching appointment ID from the previous result.",
      "Put AM or PM in clock times. Use day and time filters only when the user supplied them. Read client notes verbatim when asked.",
    ].join(" "),
  });

  function diary() {
    const clients = new Map(data.clients(tenantId).map(({ id, name }) => [id, name]));
    const services = new Map(data.services(tenantId).map(({ id, name }) => [id, name]));
    return {
      tenant, member,
      salons: SEED.map(({ id, name }) => ({ id, name })),
      roles: [...new Set(data.staff(tenantId).map(({ role }) => role))],
      staff: data.staff(tenantId).filter(({ role }) => role !== "front-desk"),
      hours: data.openingHours(tenantId), daysOff: data.daysOff(tenantId),
      now: localParts(data.now.getTime(), tenant.timeZone),
      bookings: data.appointments(tenantId).filter(({ status }) => status === "booked").map((booking) => ({
        id: booking.id, staffId: booking.staffId, startsAt: booking.startsAt, endsAt: booking.endsAt,
        client: clients.get(booking.clientId), service: services.get(booking.serviceId),
      })),
    };
  }

  async function scripted(text, id, screen = {}, { spoken = false } = {}) {
    if (live || scriptedBusy) throw new Error("Scripted turn unavailable");
    scriptedBusy = true;
    activeTurn = id;
    capturedAudio = undefined;
    const frames = [];
    const stages = [];
    const started = performance.now();
    let arm;
    try {
      const execute = () => Array.fromAsync(reply(new Int16Array(), {
        id, screen, conversation, signal: controller.signal,
        ...(spoken ? { transcribe: async () => text } : { text }),
        mark(stage, start) {
          stages.push({ stage, atMs: performance.now() - started, durationMs: start === undefined ? undefined : performance.now() - start });
        },
        onReadBackPlayed(callback) { arm = callback; },
        async emit(event) {
          observe(event, id);
          frames.push({ atMs: Math.round(performance.now() - started), packet: { ...event, turn: id } });
        },
        async invokeUi() { return { ok: false }; },
      }));
      await (capture ? capture.run(id, screen, execute) : execute());
      const atMs = Math.round(performance.now() - started);
      let finishedAt = atMs;
      if (capturedAudio) {
        const clip = `clips/${capturedAudio}.wav`;
        frames.push({ atMs, audio: `/salon/${clip}` });
        finishedAt += Math.ceil((statSync(new URL(clip, import.meta.url)).size - 44) / 48);
      }
      arm?.();
      frames.push({ atMs: finishedAt, packet: { type: "receipt", id, status: "done" } });
      trace({ turn: id, mode: spoken ? "push-to-talk" : "typed", status: "done", stages }, frames);
      return frames;
    } catch (error) {
      trace({ turn: id, mode: spoken ? "push-to-talk" : "typed", status: "failed", stages }, frames);
      throw error;
    } finally {
      scriptedBusy = false;
    }
  }

  async function credentials(onSessionEnd) {
    if (!live) throw new Error("Live providers unavailable");
    workerStarting ??= live.join({
      reply(samples, turn) {
        activeTurn = turn.id;
        const chunks = reply(samples, {
          ...turn,
          async emit(event) {
            observe(event, turn.id);
            await turn.emit(event);
          },
        });
        return capture ? capture.stream(turn.id, turn.screen, chunks) : chunks;
      },
      trace, onSessionEnd,
    }).then(async (connection) => {
      if (closed) {
        await connection.close().catch(() => {});
        throw new Error("Session closed");
      }
      worker = connection;
      return connection.credentials;
    });
    return workerStarting;
  }

  function close() {
    if (closed) return shutdown;
    closed = true;
    controller.abort();
    capture?.close();
    conversation.clear();
    data.close();
    rmSync(journalDirectory, { recursive: true, force: true });
    shutdown = (worker ? worker.close() : workerStarting)?.catch(() => {}) ?? Promise.resolve();
    return shutdown;
  }

  return {
    diary, scripted, credentials, close, telemetry: () => ({ events, traces }),
    ...(capture && { devtools: () => capture.view() }),
    decide: (command) => capture ? capture.decision(command, () => decide(command)) : decide(command),
  };
}
