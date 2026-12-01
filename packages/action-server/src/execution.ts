import { ActionRequestError } from "./errors.js";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { defineActions, JsonValue } from "./index.js";
import { Journal } from "./journal.js";
import type { DecisionSource, Status, UndoStatus } from "./journal.js";
export type { DecisionSource } from "./journal.js";

type Input = { readonly [field: string]: JsonValue };
type MaybePromise<T> = T | Promise<T>;
type Decision = "yes" | "no";

export type ActionClarification = {
  clarify: { question: string; choices?: readonly JsonValue[] };
};
export type ActionPreparation =
  | ActionClarification
  | { input: Input; readBack: string; preview?: JsonValue };

export interface ActionHandler {
  /** Resolve the proposal using read-only host data. Runs synchronously before journaling. */
  prepare?(input: Input): ActionPreparation;
  execute(
    input: Input,
    request: string,
  ): MaybePromise<{ result: JsonValue; undoData?: JsonValue }>;
  undo?(input: Input, undoData: JsonValue, request: string): MaybePromise<void>;
}

/** Throw only when the host knows no side effect occurred. */
export class ActionNotAppliedError extends Error {}

export interface ExecutionStatus {
  request: string;
  proposal: string;
  action: string;
  input: Input;
  readBack?: string;
  preview?: JsonValue;
  confirmation: "required" | "none";
  status: Status;
  result: JsonValue;
  undo: UndoStatus;
  undoUntil: number | null;
}

export type ProposalResult = ExecutionStatus | ActionClarification;

export interface CompletedChange {
  request: string;
  proposal: string;
  action: string;
  readBack: string;
  undoReadBack: string;
  undo: UndoStatus;
  undoUntil: number | null;
}

function encode(value: JsonValue): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined || !isDeepStrictEqual(JSON.parse(encoded), value)) {
    throw new ActionRequestError("Expected decoded JSON data");
  }
  return encoded;
}

function checkDecision(decision: Decision) {
  if (decision !== "yes" && decision !== "no")
    throw new ActionRequestError("Expected an explicit yes or no");
}

function digestInput(input: Input) {
  const sorted = JSON.stringify(input, (_field, value: JsonValue) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value).sort().map((key) => [key, (value as Input)[key]]),
        )
      : value,
  );
  return createHash("sha256").update(sorted).digest("hex");
}

/** Open a dedicated execution journal selected by the authenticated host. */
export function openActionExecutor(
  path: string,
  manifest: ReturnType<typeof defineActions>,
  handlers: ReadonlyMap<string, ActionHandler>,
  undoWindowMs = 30_000,
) {
  if (
    !Number.isSafeInteger(undoWindowMs) ||
    undoWindowMs < 0 ||
    !Number.isSafeInteger(Date.now() + undoWindowMs)
  )
    throw new Error("Invalid undo window");
  const journal = new Journal(path);
  const { db } = journal;

  function undoState(row: ReturnType<Journal["get"]>): UndoStatus {
    return row.undo === "available" && Date.now() >= (row.deadline ?? 0)
      ? "expired"
      : row.undo;
  }

  function status(request: string): ExecutionStatus {
    const row = journal.get(request);
    return {
      request,
      proposal: row.proposal,
      action: row.action,
      input: JSON.parse(row.input),
      ...(row.read_back !== null && { readBack: row.read_back }),
      ...(row.preview !== null && { preview: JSON.parse(row.preview) }),
      confirmation: row.confirmation,
      status: row.status,
      result: row.result === null ? null : JSON.parse(row.result),
      undo: undoState(row),
      undoUntil: row.deadline,
    };
  }

  function history(): CompletedChange[] {
    const writes = manifest.toMcpTools().tools
      .filter(({ name, annotations }) => !annotations.readOnlyHint && handlers.has(name))
      .map(({ name }) => name);
    return journal.completedChanges(writes).map((row) => {
      const readBack = row.read_back ?? row.action;
      return {
        request: row.request,
        proposal: row.proposal,
        action: row.action,
        readBack,
        undoReadBack: `Undo this change: ${readBack.replace(/[.!?]+$/, "")}?`,
        undo: undoState(row),
        undoUntil: row.deadline,
      };
    });
  }

  function handlerFor(action: string) {
    const handler = handlers.get(action);
    if (!handler) throw new Error("Missing host handler");
    return handler;
  }

  function validate(action: string, input: Input) {
    const encoded = encode(input);
    const { confirmation } = manifest.checkProposal(
      action,
      JSON.parse(encoded),
    );
    return { encoded, confirmation, handler: handlerFor(action) };
  }

  function prepare(handler: ActionHandler, encoded: string) {
    if (!handler.prepare)
      return { input: encoded, source: null, readBack: null, preview: null };
    const args: Input = JSON.parse(encoded);
    const source = digestInput(args);
    const result = handler.prepare(args);
    if ("clarify" in result) return result;
    if (
      !result.input ||
      typeof result.input !== "object" ||
      Array.isArray(result.input) ||
      typeof result.readBack !== "string" || !result.readBack.trim()
    ) throw new Error("Invalid host preparation");
    return {
      input: encode(result.input),
      source,
      readBack: result.readBack,
      preview: result.preview === undefined ? null : encode(result.preview),
    };
  }

  function propose(request: string, action: string, input: Input): ProposalResult {
    const { encoded, confirmation, handler } = validate(action, input);
    return journal.atomic(() => {
      const row = journal.find(request);
      if (row) {
        const sameInput = row.source_digest === null
          ? isDeepStrictEqual(JSON.parse(row.input), JSON.parse(encoded))
          : row.source_digest === digestInput(JSON.parse(encoded));
        if (row.action !== action || !sameInput) {
          throw new ActionRequestError(
            "Request key already belongs to different inputs or action",
          );
        }
      } else {
        const prepared = prepare(handler, encoded);
        if ("clarify" in prepared) return prepared;
        db.prepare(`INSERT INTO requests(request, proposal, action, input, confirmation, source_digest, read_back, preview)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
          request,
          randomUUID(),
          action,
          prepared.input,
          confirmation,
          prepared.source,
          prepared.readBack,
          prepared.preview,
        );
        journal.record(request, "proposed");
      }
      return status(request);
    });
  }

  function revise(
    request: string,
    proposal: string,
    action: string,
    input: Input,
  ): ProposalResult {
    const { encoded, confirmation, handler } = validate(action, input);
    return journal.atomic(() => {
      if (journal.exact(request, proposal).status !== "pending")
        throw new ActionRequestError("Proposal is closed");
      const prepared = prepare(handler, encoded);
      if ("clarify" in prepared) return prepared;
      journal.record(request, "superseded");
      db.prepare(
        `UPDATE requests SET proposal = ?, action = ?, input = ?, confirmation = ?,
         source_digest = ?, read_back = ?, preview = ? WHERE request = ?`,
      ).run(
        randomUUID(), action, prepared.input, confirmation, prepared.source,
        prepared.readBack, prepared.preview, request,
      );
      journal.record(request, "proposed");
      return status(request);
    });
  }

  function finishError(
    request: string,
    operation: "execute" | "undo",
    error: unknown,
  ) {
    const outcome =
      error instanceof ActionNotAppliedError ? "failed" : "unknown";
    journal.atomic(() => {
      const column = operation === "execute" ? "status" : "undo";
      db.prepare(`UPDATE requests SET ${column} = ? WHERE request = ?`).run(
        outcome,
        request,
      );
      journal.record(request, `${operation}.${outcome}`);
    });
  }

  async function run(request: string, proposal: string, decision?: Decision, source?: DecisionSource) {
    const claim = journal.atomic(() => {
      const row = journal.exact(request, proposal);
      if (row.status !== "pending") return;
      if (decision === "no") {
        db.prepare(
          "UPDATE requests SET status = 'cancelled' WHERE request = ?",
        ).run(request);
        journal.record(request, "declined", source);
        return;
      }
      const input: Input = JSON.parse(row.input);
      const policy = row.source_digest === null
        ? manifest.checkProposal(row.action, input)
        : manifest.policyFor(row.action);
      if (
        (row.confirmation === "required" ||
          policy.confirmation === "required") &&
        decision !== "yes"
      ) {
        throw new ActionRequestError("Explicit confirmation required");
      }
      const handler = handlerFor(row.action);
      if (decision === "yes") journal.record(request, "confirmed", source);
      db.prepare(
        "UPDATE requests SET status = 'running' WHERE request = ?",
      ).run(request);
      journal.record(request, "execute.running");
      return { handler, input };
    });
    if (claim) {
      let result: string;
      let receipt: string | null;
      try {
        const reply = await claim.handler.execute(claim.input, request);
        result = encode(reply.result);
        receipt =
          claim.handler.undo && reply.undoData !== undefined
            ? encode(reply.undoData)
            : null;
      } catch (error) {
        finishError(request, "execute", error);
        return status(request);
      }
      journal.atomic(() => {
        const deadline = receipt === null ? null : Date.now() + undoWindowMs;
        db.prepare(`UPDATE requests SET status = 'done', result = ?, receipt = ?, undo = ?, deadline = ?
          WHERE request = ?`).run(
          result,
          receipt,
          receipt === null ? "unavailable" : "available",
          deadline,
          request,
        );
        journal.record(request, "execute.done");
      });
    }
    return status(request);
  }

  async function undo(request: string, proposal: string, decision: "yes", source?: DecisionSource) {
    if (decision !== "yes")
      throw new ActionRequestError("Explicit undo confirmation required");
    const claim = journal.atomic(() => {
      const row = journal.exact(request, proposal);
      if (row.undo === "unavailable") throw new ActionRequestError("Undo unavailable");
      if (row.undo !== "available") return;
      if (row.deadline === null || Date.now() >= row.deadline)
        throw new ActionRequestError("Undo window expired");
      const handler = handlerFor(row.action);
      if (!handler.undo || row.receipt === null)
        throw new ActionRequestError("Undo unavailable");
      db.prepare("UPDATE requests SET undo = 'running' WHERE request = ?").run(
        request,
      );
      journal.record(request, "undo.confirmed", source);
      journal.record(request, "undo.running");
      return {
        invoke: handler.undo.bind(handler),
        input: JSON.parse(row.input),
        receipt: JSON.parse(row.receipt),
      };
    });
    if (claim) {
      try {
        await claim.invoke(claim.input, claim.receipt, request);
      } catch (error) {
        finishError(request, "undo", error);
        return status(request);
      }
      journal.atomic(() => {
        db.prepare(
          "UPDATE requests SET undo = 'done', receipt = NULL WHERE request = ?",
        ).run(request);
        journal.record(request, "undo.done");
      });
    }
    return status(request);
  }

  return {
    propose,
    revise,
    status,
    history,
    undo,
    declineUndo(request: string, proposal: string, source: DecisionSource) {
      return journal.atomic(() => {
        const row = journal.exact(request, proposal);
        if (undoState(row) === "available")
          journal.record(request, "undo.declined", source);
        return status(request);
      });
    },
    execute: (request: string, proposal: string) => run(request, proposal),
    decide(request: string, proposal: string, decision: Decision, source?: DecisionSource) {
      checkDecision(decision);
      return run(request, proposal, decision, source);
    },
    audit: (request: string) => journal.audit(request),
    /** Use only after the host has established that the original worker stopped. */
    markInterrupted(request: string, proposal: string) {
      return journal.atomic(() => {
        const row = journal.exact(request, proposal);
        const column =
          row.status === "running"
            ? "status"
            : row.undo === "running"
              ? "undo"
              : null;
        if (column) {
          db.prepare(
            `UPDATE requests SET ${column} = 'unknown' WHERE request = ?`,
          ).run(request);
          journal.record(
            request,
            column === "status" ? "execute.unknown" : "undo.unknown",
          );
        }
        return status(request);
      });
    },
    close: () => db.close(),
  };
}
