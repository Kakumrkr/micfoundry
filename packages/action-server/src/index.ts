import { ActionRequestError } from "./errors.js";
import { Ajv2020 } from "ajv/dist/2020.js";
export * from "./execution.js";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface ActionInputSchema {
  readonly type: "object";
  readonly additionalProperties: false;
  readonly [keyword: string]: JsonValue;
}

export type Effect = "read" | "write" | "destructive";
export type Confirmation = "none" | "required";

export type ActionDeclaration = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ActionInputSchema;
} & (
  | { readonly effect: "read"; readonly confirmation?: Confirmation }
  | {
      readonly effect: "write" | "destructive";
      readonly confirmation?: "required";
    }
);

function confirmationFor(
  effect: Effect,
  confirmation?: Confirmation,
): Confirmation {
  if (effect !== "read" && effect !== "write" && effect !== "destructive") {
    throw new Error("Unknown action effect");
  }
  if (confirmation === undefined)
    return effect === "read" ? "none" : "required";
  if (
    confirmation === "required" ||
    (effect === "read" && confirmation === "none")
  ) {
    return confirmation;
  }
  throw new Error(`Invalid confirmation policy for ${effect} action`);
}

/** Register action declarations and compile their argument schemas. */
export function defineActions(declarations: readonly ActionDeclaration[]) {
  const validator = new Ajv2020({
    strict: true,
    ownProperties: true,
    addUsedSchema: false,
  });
  const actions = new Map<
    string,
    {
      description: string;
      effect: Effect;
      confirmation: Confirmation;
      inputSchema: ActionInputSchema;
      accepts: (input: unknown) => boolean;
    }
  >();

  for (const {
    name,
    description,
    effect,
    confirmation,
    inputSchema,
  } of declarations) {
    if (typeof name !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(name)) {
      throw new Error("Invalid action name");
    }
    if (actions.has(name)) throw new Error(`Duplicate action: ${name}`);
    if (typeof description !== "string" || !description.trim()) {
      throw new Error(`Missing description for ${name}`);
    }
    if (
      inputSchema?.type !== "object" ||
      inputSchema.additionalProperties !== false
    ) {
      throw new Error(
        `${name} needs an object schema with additionalProperties: false`,
      );
    }
    if (inputSchema.$async !== undefined)
      throw new Error("Action schemas must be synchronous");
    const schema = structuredClone(inputSchema);
    actions.set(name, {
      description,
      effect,
      confirmation: confirmationFor(effect, confirmation),
      inputSchema: schema,
      accepts: validator.compile(schema),
    });
  }

  function declaredAction(name: string) {
    const action = actions.get(name);
    if (!action) throw new ActionRequestError(`Unknown action: ${name}`);
    return action;
  }

  return {
    /** Read the current policy for an action whose canonical inputs the host prepared. */
    policyFor(name: string) {
      const action = declaredAction(name);
      return { effect: action.effect, confirmation: action.confirmation };
    },

    /** Check decoded JSON arguments and return the host's policy for this proposal. */
    checkProposal(name: string, input: unknown) {
      const action = declaredAction(name);
      if (!action.accepts(input)) throw new ActionRequestError(`Invalid inputs for ${name}`);
      return { effect: action.effect, confirmation: action.confirmation };
    },

    /** Produce the result payload of MCP tools/list. */
    toMcpTools() {
      return {
        tools: Array.from(
          actions,
          ([name, { description, inputSchema, effect }]) => ({
            name,
            description,
            inputSchema: structuredClone(inputSchema),
            annotations: {
              readOnlyHint: effect === "read",
              // An ordinary write can replace data. Only additive writes warrant a false hint.
              ...(effect === "destructive" && { destructiveHint: true }),
            },
          }),
        ),
      };
    },
  };
}
export * from "./server.js";
export * from "./names.js";
export * from "./date-time.js";
export * from "./manifest-check.js";
export * from "./safety-checks.js";
