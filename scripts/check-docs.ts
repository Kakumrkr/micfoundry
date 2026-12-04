import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const lineLimits = new Map([
  ["README.md", 250],
  ["PROJECT.md", 100],
  ["AGENTS.md", 120],
  ["CONTRIBUTING.md", 150],
  ["CODE_OF_CONDUCT.md", 120],
  ["SECURITY.md", 80],
  ["CHANGELOG.md", 300],
  [".github/pull_request_template.md", 80],
  ["docs/ROADMAP.md", 300],
  ["docs/ARCHITECTURE.md", 250],
  ["docs/BENCHMARKS.md", 150],
]);

export function checkDocument(
  path: string,
  contents: string,
  packageRoots: Set<string>,
): string[] {
  const lines = contents.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  if (path === "docs/DECISIONS.md") {
    const errors: string[] = [];
    let entryStart = -1;
    for (const [index, line] of lines.entries()) {
      if (line.startsWith("## ")) entryStart = index;
      if (
        entryStart === -1 &&
        line.trim() &&
        !(index === 0 && line === "# Decisions")
      ) {
        return [`${path}:${index + 1} must belong to a decision entry`];
      }
      if (entryStart >= 0 && line.trim() && index - entryStart >= 6) {
        errors.push(`${path}:${index + 1} exceeds six lines for this entry`);
        break;
      }
    }
    return errors;
  }

  let limit = lineLimits.get(path);
  if (/^\.agents\/skills\/[a-z0-9-]+\/SKILL\.md$/.test(path)) limit = 80;
  if (path.endsWith("/README.md") && packageRoots.has(dirname(path))) limit = 60;
  if (limit === undefined) return [`${path} is outside the Markdown allowlist`];

  return lines.length > limit
    ? [`${path} has ${lines.length} lines (limit ${limit})`]
    : [];
}

if (import.meta.main) {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((path) => path && existsSync(path));
  const packageRoots = new Set(
    files
      .filter((path) => /^packages\/[^/]+\/package\.json$/.test(path))
      .map((path) => dirname(path)),
  );
  const errors = files
    .filter((path) => /\.(md|markdown|mdx)$/i.test(path))
    .flatMap((path) =>
      checkDocument(path, readFileSync(path, "utf8"), packageRoots),
    );
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Markdown paths and line limits passed.");
  }
}
