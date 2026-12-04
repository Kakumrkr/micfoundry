import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archiveName, packPackages, packages, publishArchive, root } from "./package-archives.mjs";

const repository = "Kakumrkr/voice-toolkit";

export function validateVersion(tag, versions) {
  assert.match(tag, /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/,
    "Release tags must use a stable semantic version (vMAJOR.MINOR.PATCH)");
  const version = tag.slice(1);
  assert.ok(!version.startsWith("0.0."), "Release versions start at 0.1.0");
  assert.ok(versions.every((candidate) => candidate === version), `All workspace versions must match ${tag}`);
  return version;
}

export function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const heading = `## [${version}] - `;
  const index = lines.findIndex((line) => line.startsWith(heading) && /^\d{4}-\d{2}-\d{2}$/.test(line.slice(heading.length)));
  assert.ok(index >= 0, `CHANGELOG.md needs a dated section for ${version}`);
  const next = lines.findIndex((line, position) => position > index && (/^## /.test(line) || /^\[[^\]]+\]: /.test(line)));
  const notes = lines.slice(index + 1, next < 0 ? undefined : next).join("\n").trim();
  assert.ok(notes, `CHANGELOG.md has no release notes for ${version}`);
  return `${notes}\n`;
}

async function workspaceVersion(tag) {
  const paths = ["package.json"];
  const workspaces = await readdir(join(root, "packages"), { withFileTypes: true });
  for (const workspace of workspaces) {
    if (workspace.isDirectory()) paths.push(`packages/${workspace.name}/package.json`);
  }
  const manifests = await Promise.all(paths.map(async (path) => JSON.parse(await readFile(join(root, path), "utf8"))));
  const version = validateVersion(tag ?? `v${manifests[0].version}`, manifests.map((manifest) => manifest.version));
  const publishable = manifests.filter((manifest) => !manifest.private).map((manifest) => manifest.name).sort();
  assert.deepEqual(publishable, packages.map((name) => `@micfoundry/${name}`).sort());
  return version;
}

async function alreadyPublished(directory, name, version) {
  const url = `https://registry.npmjs.org/@micfoundry%2f${name}/${version}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return false;
  assert.ok(response.ok, `npm registry lookup for ${name}@${version} failed (${response.status})`);
  const { dist } = await response.json();
  const archive = await readFile(join(directory, archiveName(name, version)));
  const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
  assert.equal(dist?.integrity, integrity, `${name}@${version} already exists with different package bytes`);
  assert.ok(dist?.attestations?.url, `${name}@${version} already exists without npm attestations`);
  return true;
}

async function release(mode, tag, destination) {
  assert.ok(mode === "--dry-run" || mode === "--publish", "Use --dry-run or --publish");
  const version = await workspaceVersion(tag);
  const notes = releaseNotes(await readFile(join(root, "CHANGELOG.md"), "utf8"), version);
  if (mode === "--publish") {
    assert.ok(destination && process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REPOSITORY === repository
      && process.env.GITHUB_EVENT_NAME === "push" && process.env.GITHUB_REF === `refs/tags/${tag}`
      && process.env.ACTIONS_ID_TOKEN_REQUEST_URL, "Publishing requires the trusted GitHub tag workflow");
    const directory = resolve(destination);
    assert.equal(await readFile(join(directory, "release-notes.md"), "utf8"), notes);
    for (const name of packages) await readFile(join(directory, archiveName(name, version)));
    const published = await Promise.all(packages.map((name) => alreadyPublished(directory, name, version)));
    for (const [index, name] of packages.entries()) {
      const archive = archiveName(name, version);
      if (published[index]) console.log(`${archive}: matching npm release with attestations already exists`);
      else publishArchive(directory, archive, false);
    }
    return;
  }
  const directory = destination ? resolve(destination) : await mkdtemp(join(tmpdir(), "micfoundry-release-"));
  if (destination) await mkdir(directory, { recursive: true });
  try {
    const archives = await packPackages(directory);
    for (const archive of archives) publishArchive(directory, archive, true);
    await writeFile(join(directory, "release-notes.md"), notes);
    console.log(`Release v${version} dry run passed with changelog notes and ${archives.length} packages.`);
  } finally {
    if (!destination) await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (import.meta.main) await release(...process.argv.slice(2));
