import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "micfoundry-pack-"));
const packages = ["action-server", "agent-core", "browser-sdk"];
const windows = process.platform === "win32";

function run(command, args, cwd, windowsCommand) {
  const child = windowsCommand && windows
    ? spawnSync(process.env.ComSpec, ["/d", "/c", windowsCommand], {
      cwd, env: { ...process.env, MICFOUNDRY_PACK_DIR: directory }, encoding: "utf8",
      windowsHide: true, windowsVerbatimArguments: true,
    })
    : spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `${command} ${args.join(" ")}\n${child.stdout}${child.stderr}`);
  return child.stdout.trim();
}

try {
  const fromWorkspace = relative(root, directory);
  assert.ok(isAbsolute(fromWorkspace) || fromWorkspace.startsWith(`..${sep}`),
    "The test app must be outside the workspace");
  const archives = [];
  const license = await readFile(join(root, "LICENSE"), "utf8");
  for (const name of packages) {
    const cwd = join(root, "packages", name);
    const manifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
    assert.equal(manifest.name, `@micfoundry/${name}`);
    assert.ok(!manifest.private);
    const { version } = manifest;
    assert.match(version, /^[\w.+-]+$/);
    const archive = `micfoundry-${name}-${version}.tgz`;
    run("pnpm", ["pack", "--pack-destination", directory], cwd, 'pnpm pack --pack-destination "%MICFOUNDRY_PACK_DIR%"');
    const files = run("tar", ["-tf", archive], directory).split(/\r?\n/);
    for (const file of files) {
      assert.match(file, /^package\/(?:dist\/.+|README\.md|LICENSE|package\.json)$/, archive);
    }
    for (const file of ["README.md", "LICENSE", "package.json"]) assert.ok(files.includes(`package/${file}`), archive);
    assert.equal(run("tar", ["-xOf", archive, "package/LICENSE"], directory).replaceAll("\r\n", "\n"),
      license.trim().replaceAll("\r\n", "\n"));
    const packed = JSON.parse(run("tar", ["-xOf", archive, "package/package.json"], directory));
    assert.equal(packed.license, "MIT");
    assert.equal(packed.sideEffects, false);
    for (const { types, import: js } of Object.values(packed.exports)) {
      for (const file of [types, js]) assert.ok(files.includes(`package/${file.slice(2)}`), file);
    }
    assert.ok(Object.values(packed.dependencies).every((specifier) => !specifier.startsWith("workspace:")));
    const publish = ["publish", `./${archive}`, "--dry-run", "--access", "public", "--ignore-scripts"];
    run("npm", publish, directory, `npm ${publish.join(" ")}`);
    console.log(`${manifest.name}: ${files.length} allowed files, npm publish dry run passed`);
    archives.push(archive);
  }

  const app = join(directory, "app");
  await mkdir(app);
  await writeFile(join(app, "package.json"), '{"type":"module","private":true}');
  const install = ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false",
    ...archives.map((archive) => `../${archive}`)];
  run("npm", install, app, `npm ${install.join(" ")}`);
  const installed = await readdir(join(app, "node_modules", "@micfoundry"));
  assert.deepEqual(installed.sort(), packages);
  // The sample stays private. Its built store resolves the action server from the installed tarball.
  await cp(join(root, "packages/salon-desk/dist"), join(app, "salon"), { recursive: true });
  await copyFile(join(root, "packages/salon-desk/demo/replies.json"), join(app, "replies.json"));
  await copyFile(join(root, "scripts/pack-turn.mjs"), join(app, "turn.mjs"));
  console.log(run(process.execPath, ["turn.mjs"], app));
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
