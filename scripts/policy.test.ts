import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname } from "node:path";
import { checkDocument } from "./check-docs.ts";
import { checkLicenses } from "./check-licenses.ts";

test("only named project documents and actual package READMEs receive a line allowance", () => {
  const roots = new Set([dirname("packages/sdk/package.json")]);
  for (const [path, cap] of [
    ["README.md", 250],
    ["PROJECT.md", 100],
    ["AGENTS.md", 120],
    ["docs/ROADMAP.md", 300],
    ["docs/ARCHITECTURE.md", 250],
    ["docs/BENCHMARKS.md", 150],
    ["CONTRIBUTING.md", 150],
    ["CODE_OF_CONDUCT.md", 120],
    ["SECURITY.md", 80],
    ["CHANGELOG.md", 300],
    [".github/pull_request_template.md", 80],
    [".agents/skills/session-close/SKILL.md", 80],
    ["packages/sdk/README.md", 60],
  ] as const) {
    assert.deepEqual(checkDocument(path, "line\r\n".repeat(cap), roots), []);
    assert.equal(
      checkDocument(path, "line\r\n".repeat(cap + 1), roots).length,
      1,
    );
  }
  for (const path of [
    "notes.md",
    "packages/unknown/README.md",
    "packages/sdk/notes.md",
    "docs/PLAN.md",
    ".agents/skills/SKILL.md",
    ".agents/skills/close/notes.md",
    ".agents/skills/Close/SKILL.md",
  ]) {
    assert.equal(checkDocument(path, "", roots).length, 1);
  }
});

test("decision entries each have a six-line budget", () => {
  const entry = `## Decision\n${"line\n".repeat(5)}`;
  assert.deepEqual(
    checkDocument("docs/DECISIONS.md", `${entry}\n${entry}`, new Set()),
    [],
  );
  assert.equal(
    checkDocument("docs/DECISIONS.md", `${entry}extra`, new Set()).length,
    1,
  );
  assert.equal(
    checkDocument("docs/DECISIONS.md", "# Decisions\nloose notes", new Set())
      .length,
    1,
  );
});

test("dependency licenses require an approved grant", () => {
  const packages = [{ name: "example" }];
  for (const license of [
    "MIT",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "(MIT OR Apache-2.0)",
    "(Apache-2.0 AND BSD-3-Clause)",
    "0BSD",
  ]) {
    assert.deepEqual(checkLicenses({ [license]: packages }), []);
  }
  for (const license of [
    "Unknown",
    "GPL-3.0-only",
    "MIT AND GPL-3.0-only",
    "GPL-3.0-only AND (MIT OR MIT OR MIT)",
  ]) {
    assert.equal(checkLicenses({ [license]: packages }).length, 1);
  }
  assert.equal(checkLicenses({}).length, 1);
});
