import type { defineActions, JsonValue } from "./index.js";
import type { UserActionHandler } from "./server.js";

type FindingCode =
  | "identity-input"
  | "missing-handler"
  | "unbounded-string"
  | "unbounded-array"
  | "missing-undo"
  | "missing-prepare";

export interface ManifestFinding {
  severity: "error" | "warning";
  code: FindingCode;
  action: string;
  path?: string;
}

const identity = new Set([
  "tenant", "tenantid", "tenantidentifier", "user", "userid", "username", "userrole",
  "identity", "actorid", "principal", "principalid", "sessionid", "organizationid",
  "orgid", "workspaceid", "permissions", "auth", "authtoken", "accesstoken",
]);
const maps = ["properties", "patternProperties", "dependentSchemas", "$defs", "definitions"];
const lists = ["allOf", "anyOf", "oneOf", "prefixItems"];
const children = [
  "items", "contains", "if", "then", "else", "not", "propertyNames",
  "additionalProperties", "unevaluatedProperties", "unevaluatedItems", "contentSchema",
];

function object(value: JsonValue | undefined): value is { readonly [key: string]: JsonValue } {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function segment(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

function inspect(
  schema: JsonValue,
  path: string,
  add: (code: FindingCode, path: string) => void,
) {
  if (!object(schema)) return;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const finiteValues = "const" in schema || Array.isArray(schema.enum);
  if (!finiteValues && types.includes("string") && typeof schema.maxLength !== "number")
    add("unbounded-string", path);
  if (!finiteValues && types.includes("array") && typeof schema.maxItems !== "number")
    add("unbounded-array", path);

  for (const key of maps) {
    const entries = schema[key];
    if (!object(entries)) continue;
    for (const [name, child] of Object.entries(entries)) {
      const childPath = `${path}/${key}/${segment(name)}`;
      if (key === "properties" && identity.has(name.toLowerCase().replace(/[^a-z0-9]/g, "")))
        add("identity-input", childPath);
      inspect(child, childPath, add);
    }
  }
  for (const key of lists) {
    const entries = schema[key];
    if (!Array.isArray(entries)) continue;
    for (const [index, child] of entries.entries())
      inspect(child, `${path}/${key}/${index}`, add);
  }
  for (const key of children) {
    const child = schema[key];
    if (child !== undefined) inspect(child, `${path}/${key}`, add);
  }
}

/** Report model input and handler safeguards without invoking application code. */
export function checkManifest(
  manifest: ReturnType<typeof defineActions>,
  handlers: ReadonlyMap<string, UserActionHandler>,
): ManifestFinding[] {
  const findings: ManifestFinding[] = [];
  for (const { name: action, inputSchema } of manifest.toMcpTools().tools) {
    function add(code: FindingCode, path?: string) {
      const severity = code === "identity-input" || code === "missing-handler" ? "error" : "warning";
      findings.push({ severity, code, action, ...(path !== undefined && { path }) });
    }
    inspect(inputSchema, "", add);
    const { effect } = manifest.policyFor(action);
    const handler = handlers.get(action);
    if (effect === "read") continue;
    if (typeof handler?.execute !== "function") add("missing-handler");
    if (effect === "destructive" && typeof handler?.undo !== "function") add("missing-undo");
    if (typeof handler?.prepare !== "function") add("missing-prepare");
  }
  return findings;
}
