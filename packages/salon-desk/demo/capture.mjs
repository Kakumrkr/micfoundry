import { AsyncLocalStorage } from "node:async_hooks";

const maxTurns = 24;

export function captureSession({ tenantId, role, snapshot }) {
  const scope = new AsyncLocalStorage();
  const turns = [];
  const decisions = [];
  const lookup = new Map();
  let limited = false;
  let closed = false;
  let pendingDecisions = 0;

  function begin(id, screen) {
    if (closed || limited) return undefined;
    if (turns.length >= maxTurns) {
      limited = true;
      return undefined;
    }
    const entry = {
      request: { type: "typed", id, text: "", screen },
      started: performance.now(), frames: [], replies: [], calls: [], host: [],
    };
    turns.push(entry);
    lookup.set(id, entry);
    return entry;
  }

  function frame(packet) {
    const turn = scope.getStore();
    if (!turn || closed) return;
    if (packet.type === "caption" && packet.role === "user") turn.request.text = packet.text;
    turn.frames.push({ atMs: Math.round(performance.now() - turn.started), packet });
  }

  function finish(trace, frames) {
    const turn = lookup.get(trace.turn);
    if (!turn || closed) return;
    if (frames) turn.frames = frames;
    else {
      const atMs = Math.round(performance.now() - turn.started);
      const status = trace.status === "interrupted" ? "failed" : trace.status;
      turn.frames.push({ atMs, packet: { type: "receipt", id: trace.turn, status } });
    }
    turn.trace = trace;
  }

  return {
    frame, finish,
    run(id, screen, work) {
      const turn = begin(id, screen);
      return turn ? scope.run(turn, work) : work();
    },
    stream(id, screen, iterator) {
      const turn = begin(id, screen);
      if (!turn) return iterator;
      return {
        async *[Symbol.asyncIterator]() {
          try {
            for (;;) {
              const chunk = await scope.run(turn, () => iterator.next());
              if (chunk.done) return;
              yield chunk.value;
            }
          } finally {
            await scope.run(turn, () => iterator.return());
          }
        },
      };
    },
    reply(result) {
      const turn = scope.getStore();
      if (!turn || closed) return;
      const { text, call, promptTokens } = result;
      turn.replies.push({ ...(call ? { call } : { text }), ...(promptTokens !== undefined && { promptTokens }) });
    },
    host(command, response) {
      const turn = scope.getStore();
      if (!turn || closed) return;
      const { operation, action, input } = command;
      if (["propose", "revise", "prefetch"].includes(operation))
        turn.calls.push({ operation, action, input });
      turn.host.push({ command, response });
    },
    async decision(command, work) {
      const after = turns.length;
      pendingDecisions++;
      try {
        const response = await work();
        if (response.ok && !closed && !limited) {
          if (decisions.length >= maxTurns * 2) limited = true;
          else {
            const { operation, request, proposal, decision, source } = command;
            decisions.push({ after, operation, request, proposal, decision, source });
            const turn = source === "voice" ? turns[after - 1] : turns.findLast((entry) =>
              entry.frames.some(({ packet }) => packet?.confirmation?.proposal === proposal));
            const { result } = await response.clone().json();
            if (!closed) turn?.host.push({ command, response: result });
          }
        }
        return response;
      } finally {
        pendingDecisions--;
      }
    },
    view() {
      const visible = turns.filter(({ trace }) => trace?.status !== "silence");
      const ready = !limited && !pendingDecisions && visible.length > 0 &&
        turns.every(({ trace, request }) => trace && (trace.status === "silence" ||
          (trace.status === "done" && request.text)));
      return {
        limited,
        turns: visible.map(({ request, frames, host, replies, trace }) => ({
          id: request.id, text: request.text, mode: trace?.mode,
          captions: frames.flatMap(({ packet }) => packet?.type === "caption" && packet.role === "assistant" ? [packet.text] : []),
          modelCalls: replies.flatMap(({ call }) => call ? [call.function] : []),
          host, stages: trace?.stages ?? [], status: trace?.status ?? "active",
        })),
        ...(ready && {
          scenario: {
            version: 1, tenantId, role,
            decisions: decisions.map((decision) => ({ ...decision,
              after: turns.slice(0, decision.after).filter((turn) => turn.trace?.status !== "silence").length,
            })),
            exchanges: visible.map(({ request, frames }) => ({ request, frames })),
            turns: visible.map(({ replies, calls, trace }) => ({ replies, calls, mode: trace.mode })),
            snapshot: snapshot(),
          },
        }),
      };
    },
    close() {
      closed = true;
      turns.length = 0;
      decisions.length = 0;
      lookup.clear();
    },
  };
}
