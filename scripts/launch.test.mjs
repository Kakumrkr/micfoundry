import assert from "node:assert/strict";
import { test } from "node:test";

test("the link checker resolves repository paths and rendered Markdown anchors", async () => {
  const { checkLinks } = await import("./check-links.mjs");
  const files = new Map([
    ["README.md", [
      "[ref][guide] and ![sample](docs/a%20b.png)",
      "[![nested inline](docs/a%20b.png)][guide] and [![nested ref][badge]][guide]",
      "[guide]: docs/Guide.md#r%C3%A9sum%C3%A9-1",
      "[badge]: docs/a%20b.png",
      "[code](src/main.js#L1-L2) and [folder](docs/)",
      "<a href='/docs/Guide.md#custom'>link</a>",
      "[external](https://example.com/missing) and `[inline](missing)`",
      "```md\n[fenced](missing)\n```",
    ].join("\n\n")],
    ["docs/Guide.md", "## Résumé\n\n## *Résumé*\n\n<a name='custom'></a>"],
    ["docs/a b.png", ""],
    ["src/main.js", "line one\nline two\n"],
  ]);
  assert.deepEqual(checkLinks(files), []);
  files.set("README.md", "[wrong case](docs/guide.md) [missing anchor](docs/Guide.md#absent) [missing line](src/main.js#L3) [outside](../README.md)");
  assert.equal(checkLinks(files).length, 4);
  files.set("README.md", "[![missing][broken]][guide]\n\n[guide]: docs/Guide.md\n[broken]: docs/missing.png");
  const nestedErrors = checkLinks(files);
  assert.equal(nestedErrors.length, 1);
  assert.match(nestedErrors[0], /README\.md:.*docs\/missing\.png.*missing path \(docs\/missing\.png\)/);
});

test("the launch checkout includes community policies and issue templates", async () => {
  const { missingCommunityFiles } = await import("./check-links.mjs");
  assert.deepEqual(missingCommunityFiles(), []);
});

test("the scripted smoke check reads the executable quickstart from the README", async () => {
  const { readQuickstart } = await import("./check-scripted.mjs");
  const block = "## Run the scripted salon desk\n\n```sh\npnpm install --frozen-lockfile\npnpm demo --scripted\n```\n";
  assert.deepEqual(readQuickstart(block), ["pnpm install --frozen-lockfile", "pnpm demo --scripted"]);
  assert.throws(() => readQuickstart(block.replace(" --scripted", "")), /scripted/);
});

test("release preparation requires a shared stable version and extracts its notes", async () => {
  const { releaseNotes, validateVersion } = await import("./release.mjs");
  const changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-12-03\n\n### Added\n\n- First release.\n\n[0.1.0]: https://example.com\n";
  assert.equal(validateVersion("v0.1.0", ["0.1.0", "0.1.0"]), "0.1.0");
  assert.throws(() => validateVersion("v0.1.0", ["0.1.0", "0.1.1"]), /match/);
  assert.throws(() => validateVersion("v0.1.0-rc.1", ["0.1.0-rc.1"]), /stable/);
  assert.equal(releaseNotes(changelog, "0.1.0"), "### Added\n\n- First release.\n");
  assert.throws(() => releaseNotes(changelog, "0.2.0"), /Changelog/i);
});
