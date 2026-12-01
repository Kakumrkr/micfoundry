import { ActionRequestError, UnknownRequestError } from "./errors.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { type ActionHandler, type ActionPreparation, openActionExecutor } from "./execution.js";
import type { defineActions, JsonValue } from "./index.js";

export interface UserContext {
  readonly tenantId: string;
  readonly userId: string;
  /** Action names currently granted by the host. */
  readonly permissions: readonly string[];
}

type Input = { readonly [field: string]: JsonValue };
type Reply = { result: JsonValue; undoData?: JsonValue };

export interface UserActionHandler {
  prepare?(user: UserContext, input: Input): ActionPreparation;
  execute(
    user: UserContext,
    input: Input,
    request: string,
  ): Reply | Promise<Reply>;
  undo?(
    user: UserContext,
    input: Input,
    receipt: JsonValue,
    request: string,
  ): void | Promise<void>;
}

interface Options {
  journalDirectory: string;
  manifest: ReturnType<typeof defineActions>;
  handlers: ReadonlyMap<string, UserActionHandler>;
  spokenDecisions?: boolean;
  authenticate(
    request: Request,
  ): UserContext | null | Promise<UserContext | null>;
}

class Rejection extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function respond(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Mount handleUser behind the host's trusted user-interaction route. */
export function createActionServer(options: Options) {
  async function handle(
    request: Request,
    userInteraction: boolean,
  ): Promise<Response> {
    try {
      if (request.method !== "POST") throw new Rejection(405, "POST required");
      const session = await options.authenticate(request);
      if (
        !session ||
        !nonempty(session.tenantId) ||
        !nonempty(session.userId) ||
        !Array.isArray(session.permissions) ||
        !session.permissions.every(nonempty)
      ) {
        throw new Rejection(401, "Authentication required");
      }
      const user = Object.freeze({
        tenantId: session.tenantId,
        userId: session.userId,
        permissions: Object.freeze([...session.permissions]),
      });
      const allows = (action: string) => {
        if (!user.permissions.includes(action))
          throw new Rejection(403, "Action forbidden");
      };
      if (
        request.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() !== "application/json"
      )
        throw new Rejection(415, "JSON required");
      const data: unknown = await request.json().catch(() => null);
      if (!object(data)) throw new Rejection(400, "Invalid operation");
      const {
        operation,
        request: key,
        action,
        input,
        proposal,
        decision,
        source,
      } = data;
      if (operation !== "history" && !nonempty(key))
        throw new Rejection(400, "Request key required");
      const fields = operation === "history" ? ["operation"] : ["operation", "request"];
      switch (operation) {
        case "prefetch":
        case "revise":
        case "propose":
          if (!nonempty(action) || !object(input))
            throw new Rejection(400, "Invalid proposal");
          allows(action);
          fields.push("action", "input");
          break;
        case "decide":
        case "undo":
          if (!userInteraction)
            throw new Rejection(403, "User decision required");
          if (source !== undefined && source !== "tap" && source !== "voice")
            throw new Rejection(400, "Invalid decision source");
          if (source === "voice" && options.spokenDecisions !== true)
            throw new Rejection(403, "Spoken decisions disabled");
          if (decision !== "yes" && !(decision === "no" &&
              (operation === "decide" || source !== undefined)))
            throw new Rejection(400, "Explicit decision required");
          fields.push("decision", "source");
          break;
        case "history":
        case "status":
        case "audit":
        case "execute":
          break;
        default:
          throw new Rejection(400, "Invalid operation");
      }
      if (
        operation !== "prefetch" &&
        operation !== "propose" &&
        operation !== "status" &&
        operation !== "audit" &&
        operation !== "history"
      ) {
        if (!nonempty(proposal))
          throw new Rejection(400, "Proposal ID required");
        fields.push("proposal");
      }
      if (!Object.keys(data).every((field) => fields.includes(field)))
        throw new Rejection(400, "Unexpected field");
      if (operation === "prefetch") {
        const policy = options.manifest.checkProposal(action as string, input);
        if (policy.effect !== "read" || policy.confirmation !== "none")
          throw new Rejection(403, "Prefetch requires an unconfirmed read");
      }

      const owner = createHash("sha256")
        .update(JSON.stringify([user.tenantId, user.userId]))
        .digest("hex");
      const handlers = new Map<string, ActionHandler>();
      for (const name of user.permissions) {
        const handler = options.handlers.get(name);
        if (!handler) continue;
        const bound: ActionHandler = {
          execute: (args, id) => handler.execute(user, args, id),
        };
        const prepare = handler.prepare?.bind(handler);
        if (prepare) bound.prepare = (args) => prepare(user, args);
        const undo = handler.undo?.bind(handler);
        if (undo) bound.undo = (args, receipt, id) => undo(user, args, receipt, id);
        handlers.set(name, bound);
      }
      const executor = openActionExecutor(
        join(options.journalDirectory, `${owner}.sqlite`),
        options.manifest,
        handlers,
      );
      try {
        if (operation === "history") return respond(executor.history());
        if (!nonempty(key)) throw new Rejection(400, "Request key required");
        if (operation === "propose")
          return respond(
            executor.propose(key, action as string, input as Input),
          );
        if (operation === "prefetch") {
          request.signal.throwIfAborted();
          const state = executor.propose(key, action as string, input as Input);
          if ("clarify" in state) return respond(state);
          return respond(await executor.execute(key, state.proposal));
        }
        const state = executor.status(key);
        allows(state.action);
        // Pin authorization to the exact revision even when another connection revises it.
        if (fields.includes("proposal") && state.proposal !== proposal)
          throw new Rejection(409, "Stale proposal");
        switch (operation) {
          case "status":
            return respond(state);
          case "audit": {
            const events = executor.audit(key);
            for (const event of events) allows(event.action);
            return respond(events);
          }
          case "revise":
            return respond(
              executor.revise(
                key,
                state.proposal,
                action as string,
                input as Input,
              ),
            );
          case "execute":
            return respond(await executor.execute(key, state.proposal));
          case "decide":
            return respond(
              await executor.decide(
                key,
                state.proposal,
                decision as "yes" | "no",
                source === "voice" ? "voice" : "tap",
              ),
            );
          case "undo":
            return respond(
              decision === "no"
                ? executor.declineUndo(key, state.proposal, source === "voice" ? "voice" : "tap")
                : await executor.undo(key, state.proposal, "yes", source === "voice" ? "voice" : "tap"),
            );
        }
      } finally {
        executor.close();
      }
    } catch (error) {
      if (error instanceof Rejection)
        return respond({ error: error.message }, error.status);
      if (error instanceof UnknownRequestError)
        return respond({ error: "Unknown request" }, 404);
      if (error instanceof ActionRequestError)
        return respond({ error: error.message }, 409);
      return respond({ error: "Action service unavailable" }, 500);
    }
  }
  return {
    handle: (request: Request) => handle(request, false),
    handleUser: (request: Request) => handle(request, true),
  };
}
