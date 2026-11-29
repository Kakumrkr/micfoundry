import { readFileSync } from "node:fs";

const allowed = new Set([
  "MIT",
  "Apache-2.0",
  "0BSD",
  "BSD-2-Clause",
  "BSD-3-Clause",
]);

export function checkLicenses(
  report: Record<string, { name: string }[]>,
): string[] {
  const groups = Object.entries(report);
  if (!groups.length) return ["pnpm returned an empty license report"];

  const errors: string[] = [];
  for (const [expression, packages] of groups) {
    if (!Array.isArray(packages) || !packages.length)
      throw new Error("Invalid pnpm license report");
    const alternatives = expression
      .replace(/^\(([^()]+)\)$/, "$1")
      .split(" OR ");
    if (
      !alternatives.every((term) => /^[\w.-]+(?: AND [\w.-]+)*$/.test(term)) ||
      !alternatives.some((term) =>
        term.split(" AND ").every((license) => allowed.has(license)),
      )
    ) {
      errors.push(
        `${expression}: ${packages.map((pkg) => pkg.name).join(", ")}`,
      );
    }
  }
  return errors;
}

if (import.meta.main) {
  const errors = checkLicenses(JSON.parse(readFileSync(0, "utf8")));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Installed dependency licenses passed.");
  }
}
