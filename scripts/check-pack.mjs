import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { packPackages, packages, publishArchive, root, run } from "./package-archives.mjs";

const directory = await mkdtemp(join(tmpdir(), "micfoundry-pack-"));

try {
  const fromWorkspace = relative(root, directory);
  assert.ok(isAbsolute(fromWorkspace) || fromWorkspace.startsWith(`..${sep}`),
    "The test app must be outside the workspace");
  const archives = await packPackages(directory);
  for (const archive of archives) publishArchive(directory, archive, true);

  const app = join(directory, "app");
  await mkdir(app);
  await writeFile(join(app, "package.json"), '{"type":"module","private":true}');
  const install = ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false",
    ...archives.map((archive) => `../${archive}`)];
  run("npm", install, app, `npm ${install.join(" ")}`);
  const installed = await readdir(join(app, "node_modules", "@micfoundry"));
  assert.deepEqual(installed.sort(), [...packages].sort());
  // The sample stays private. Its built store resolves the action server from the installed tarball.
  await cp(join(root, "packages/salon-desk/dist"), join(app, "salon"), { recursive: true });
  await copyFile(join(root, "packages/salon-desk/demo/replies.json"), join(app, "replies.json"));
  await copyFile(join(root, "scripts/pack-turn.mjs"), join(app, "turn.mjs"));
  console.log(run(process.execPath, ["turn.mjs"], app));
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
