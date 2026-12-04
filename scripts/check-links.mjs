import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { marked } from "marked";

const markdown = /\.(?:md|markdown|mdx)$/i;
const communityFiles = [
  "LICENSE", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md", "CHANGELOG.md",
  ".github/ISSUE_TEMPLATE/bug.yml", ".github/ISSUE_TEMPLATE/feature.yml",
  ".github/ISSUE_TEMPLATE/config.yml", ".github/pull_request_template.md", ".github/CODEOWNERS",
];

export function missingCommunityFiles(hasFile = existsSync) {
  return communityFiles.filter((path) => !hasFile(path));
}

function visibleText(tokens) {
  return tokens.map((token) => {
    if (token.type === "html") return "";
    if (token.tokens) return visibleText(token.tokens);
    return token.text ?? "";
  }).join("");
}

function documentInfo(source) {
  const headings = new Set();
  const anchors = new Set();
  const links = new Set();
  const tokens = marked.lexer(source);
  for (const { href } of Object.values(tokens.links)) links.add(href);
  marked.walkTokens(tokens, (token) => {
    if (token.type === "link" || token.type === "image") links.add(token.href);
    if (token.type === "heading") {
      const base = visibleText(token.tokens).trim().toLowerCase()
        .replaceAll(/[^\p{L}\p{N}\p{M}_ -]/gu, "").replaceAll(" ", "-");
      let anchor = base;
      for (let suffix = 1; headings.has(anchor); suffix++) anchor = `${base}-${suffix}`;
      headings.add(anchor);
    }
    if (token.type === "html") {
      const html = token.raw.replaceAll(/<!--[\s\S]*?-->/g, "");
      for (const [, tag, attributes] of html.matchAll(/<([\w-]+)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
        for (const [, attribute, double, single, bare] of attributes.matchAll(
          /\s(href|src|name|id)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        )) {
          const value = double ?? single ?? bare;
          const key = attribute.toLowerCase();
          if (key === "href" || key === "src") links.add(value);
          if (key === "id" || (key === "name" && tag.toLowerCase() === "a")) anchors.add(value);
        }
      }
    }
  });
  return { anchors: new Set([...headings, ...anchors]), links };
}

function resolveLink(source, href) {
  const hash = href.indexOf("#");
  const fragment = hash < 0 ? "" : decodeURIComponent(href.slice(hash + 1));
  const path = decodeURIComponent((hash < 0 ? href : href.slice(0, hash)).split("?")[0]);
  const target = !path ? source : path.startsWith("/")
    ? posix.normalize(path.slice(1))
    : posix.join(posix.dirname(source), path);
  return { target: target.replace(/\/$/, "") || ".", fragment };
}

export function checkLinks(files, read = (path) => files.get(path)) {
  const directories = new Set(["."]);
  const documents = new Map();
  for (const path of files.keys()) {
    for (let dir = posix.dirname(path); !directories.has(dir); dir = posix.dirname(dir)) directories.add(dir);
    if (markdown.test(path)) documents.set(path, documentInfo(read(path)));
  }
  const errors = [];
  for (const [path, { links }] of documents) {
    for (const href of links) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue;
      let target;
      let fragment;
      try {
        ({ target, fragment } = resolveLink(path, href));
      } catch {
        errors.push(`${path}: ${href} contains invalid URL encoding`);
        continue;
      }
      if (!files.has(target) && !directories.has(target)) {
        errors.push(`${path}: ${href} points to a missing path (${target})`);
        continue;
      }
      if (!fragment) continue;
      const document = documents.get(target) ?? documents.get(posix.join(target, "README.md"));
      if (document?.anchors.has(fragment)) continue;
      const lines = /^L([1-9]\d*)(?:-L?([1-9]\d*))?$/.exec(fragment);
      if (lines && files.has(target)) {
        const first = Number(lines[1]);
        const last = Number(lines[2] ?? first);
        const count = read(target).split(/\r?\n/);
        if (count.at(-1) === "") count.pop();
        if (first <= last && last <= count.length) continue;
      }
      errors.push(`${path}: ${href} points to a missing anchor (${fragment})`);
    }
  }
  return errors;
}

if (import.meta.main) {
  const files = new Set(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8", maxBuffer: 10 * 1024 * 1024,
  }).split("\0").filter((path) => path && existsSync(path)));
  const errors = [
    ...missingCommunityFiles((path) => files.has(path)).map((path) => `Missing community file: ${path}`),
    ...checkLinks(files, (path) => readFileSync(path, "utf8")),
  ];
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Relative Markdown links, anchors and community files passed.");
  }
}
