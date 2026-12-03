import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkManifest, runSafetyChecks } from "./dist/index.js";

async function main(path) {
  if (!path) throw new Error("Usage: pnpm voice-check <module>");
  const module = await import(pathToFileURL(resolve(path)).href);
  const config = typeof module.openVoiceCheck === "function" ? await module.openVoiceCheck() : module;
  try {
    const findings = checkManifest(config.manifest, config.handlers);
    for (const { severity, code, action, path } of findings)
      console.log(`${severity} ${code} ${action}${path ?? ""}`);
    const checks = await runSafetyChecks(config.safetyFixture);
    for (const { name, passed } of checks) console.log(`${passed ? "pass" : "fail"} ${name}`);
    const errors = findings.filter(({ severity }) => severity === "error").length;
    console.log(`${errors} error(s), ${findings.length - errors} warning(s)`);
    if (errors || checks.some(({ passed }) => !passed)) process.exitCode = 1;
  } finally {
    await config.close?.();
  }
}

try {
  await main(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
