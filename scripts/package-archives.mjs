import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const packages = ["action-server", "browser-sdk", "agent-core"];
const windows = process.platform === "win32";

export function run(command, args, cwd, windowsCommand, env) {
  const child = windowsCommand && windows
    ? spawnSync(process.env.ComSpec, ["/d", "/c", windowsCommand], {
      cwd, env, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true,
    })
    : spawnSync(command, args, { cwd, env, encoding: "utf8", windowsHide: true });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `${command} ${args.join(" ")}\n${child.stdout}${child.stderr}`);
  return child.stdout.trim();
}

export function archiveName(name, version) {
  assert.match(version, /^[\w.+-]+$/);
  return `micfoundry-${name}-${version}.tgz`;
}

export async function packPackages(directory) {
  const archives = [];
  const license = await readFile(join(root, "LICENSE"), "utf8");
  for (const name of packages) {
    const cwd = join(root, "packages", name);
    const manifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
    assert.equal(manifest.name, `@micfoundry/${name}`);
    assert.ok(!manifest.private);
    const archive = archiveName(name, manifest.version);
    run("pnpm", ["pack", "--pack-destination", directory], cwd, 'pnpm pack --pack-destination "%MICFOUNDRY_PACK_DIR%"', {
      ...process.env, MICFOUNDRY_PACK_DIR: directory,
    });
    const files = run("tar", ["-tf", archive], directory).split(/\r?\n/);
    for (const file of files) {
      assert.match(file, /^package\/(?:dist\/.+|README\.md|LICENSE|package\.json)$/, archive);
    }
    for (const file of ["README.md", "LICENSE", "package.json"]) assert.ok(files.includes(`package/${file}`), archive);
    assert.equal(run("tar", ["-xOf", archive, "package/LICENSE"], directory).replaceAll("\r\n", "\n"),
      license.trim().replaceAll("\r\n", "\n"));
    const packed = JSON.parse(run("tar", ["-xOf", archive, "package/package.json"], directory));
    assert.equal(packed.name, manifest.name);
    assert.equal(packed.version, manifest.version);
    assert.equal(packed.license, "MIT");
    assert.equal(packed.sideEffects, false);
    for (const { types, import: js } of Object.values(packed.exports)) {
      for (const file of [types, js]) assert.ok(files.includes(`package/${file.slice(2)}`), file);
    }
    assert.ok(Object.values(packed.dependencies).every((specifier) => !specifier.startsWith("workspace:")));
    console.log(`${manifest.name}: ${files.length} allowed files in ${archive}`);
    archives.push(archive);
  }
  return archives;
}

export function publishArchive(directory, archive, dryRun) {
  const args = ["publish", `./${archive}`, "--access", "public", "--ignore-scripts", "--provenance",
    "--registry", "https://registry.npmjs.org"];
  // Validate the archive without checking version uniqueness on the live registry.
  if (dryRun) args.push("--dry-run", "--offline", "--cache", ".npm-dry-run-cache");
  run("npm", args, directory, `npm ${args.join(" ")}`);
  console.log(`${archive}: npm publish ${dryRun ? "dry run passed" : "completed"}`);
}
