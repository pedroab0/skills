#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const stop = (message) => {
  console.error(`✗ Invalid manifest: ${message}`);
  process.exit(1);
};

let repos;
try {
  ({ repos } = JSON.parse(readFileSync(join(ROOT, "repos.json"), "utf-8")));
} catch (err) {
  stop(`repos.json could not be read (${err.message})`);
}
if (!Array.isArray(repos)) stop("repos.json needs a 'repos' list");
if (!existsSync(join(ROOT, ".gitignore"))) stop(".gitignore is missing (subproject code would be committed to the meta-repo)");
const ignored = new Set(readFileSync(join(ROOT, ".gitignore"), "utf-8").split("\n").map((l) => l.trim()));

const errors = [];
const seen = { name: new Set(), path: new Set(), port: new Set() };
const normalizedPaths = [];
// Paths reach the shell through the Makefile, so only names that need no quoting are allowed.
const SAFE_PATH = /^[\p{L}\p{N}_.@][\p{L}\p{N}_.@-]*(\/[\p{L}\p{N}_.@][\p{L}\p{N}_.@-]*)*\/?$/u;

for (const repo of repos) {
  const id = repo.name ?? "<unnamed>";
  for (const field of ["name", "path", "category"]) {
    if (!repo[field]) errors.push(`${id}: missing required field '${field}'`);
  }
  if (repo.name && !/^[a-z][a-z0-9-]*$/.test(repo.name)) errors.push(`${id}: 'name' must be lowercase alphanumeric with hyphens`);
  if (repo.run && !["docker", "host"].includes(repo.run)) errors.push(`${id}: 'run' must be 'docker' or 'host'`);
  if (repo.run && !repo.port) errors.push(`${id}: runnable services require 'port'`);

  for (const field of ["remote", "branch", "ref"]) {
    if (repo[field] == null) continue;
    if (typeof repo[field] !== "string" || repo[field].startsWith("-")) errors.push(`${id}: '${field}' must be text that does not start with '-'`);
  }
  // The value is never printed: CI logs would keep the secret.
  if (/^https?:\/\/[^/]*@|:\/\/[^/]*:[^/]*@/i.test(repo.remote ?? "")) {
    errors.push(`${id}: 'remote' contains a user or token before '@'; remove it and let git's credential helper sign in (revoke the token if it was ever committed)`);
  }

  for (const key of ["name", "path", "port"]) {
    if (repo[key] == null) continue;
    const value = String(repo[key]).replace(/\/+$/, ""); // "apps/a/" is "apps/a", and "3000" is 3000
    if (seen[key].has(value)) errors.push(`duplicate ${key}: ${value}`);
    seen[key].add(value);
  }

  if (repo.path) {
    if (!SAFE_PATH.test(repo.path) || /(^|\/)\.+(\/|$)/.test(repo.path)) {
      errors.push(`${id}: 'path' must be a clean relative forward-slash path with only letters, numbers, '.', '_', '@' and '-' (got '${repo.path}')`);
    } else {
      const cleanPath = repo.path.replace(/\/+$/, "");
      normalizedPaths.push({ id, path: cleanPath });
      const topLevel = `/${cleanPath.split("/")[0]}/`;
      if (!ignored.has(topLevel)) errors.push(`${id}: '${topLevel}' is missing from .gitignore (subproject code would be committed to the meta-repo)`);
    }
  }
}

for (const a of normalizedPaths) {
  for (const b of normalizedPaths) {
    if (a.path !== b.path && b.path.startsWith(`${a.path}/`)) {
      errors.push(`nested repository path: '${b.path}' (${b.id}) is inside '${a.path}' (${a.id}) — group sibling repos in a neutral parent folder`);
    }
  }
}

for (const repo of repos) {
  const id = repo.name ?? "<unnamed>";
  if (repo.companion && !seen.name.has(repo.companion)) errors.push(`${id}: companion '${repo.companion}' not found in repos.json`);
  if (repo.companionOf && !seen.name.has(repo.companionOf)) errors.push(`${id}: companionOf '${repo.companionOf}' not found in repos.json`);
}

// The files that repeat the manifest, and what only 'make run' needs. bootstrap.mjs skips them: an outdated README must not stop a clone.
if (!process.argv.includes("--manifest-only")) {
  const read = (file) => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf-8") : null);

  const compose = read("docker-compose.dev.yml");
  const readme = read("README.md");
  for (const { name, run, port, dev } of repos) {
    if (run === "host" && !dev) errors.push(`${name}: runs on the host, so it needs 'dev', the command that starts it`);
    // Services sit one level below "services:". Deeper, the name is only a dependency.
    if (run === "docker" && compose !== null && !/^include:/m.test(compose) && !new RegExp(`^ {1,4}["']?${name}["']?:`, "m").test(compose)) {
      errors.push(`${name}: runs in docker but is not a service in docker-compose.dev.yml`);
    }
    if (port && readme !== null && !new RegExp(`\\b${port}\\b`).test(readme)) errors.push(`${name}: port ${port} is missing from README.md`);
  }

  const editorFiles = readdirSync(ROOT).filter((file) => file.endsWith(".code-workspace"));
  const folders = editorFiles.flatMap((file) =>
    [...read(file).replace(/^\s*\/\/.*$/gm, "").matchAll(/"path"\s*:\s*"([^"]+)"/g)].map((m) => m[1].replace(/^\.\//, "").replace(/\/+$/, "")),
  );
  const holds = (outer, inner) => outer === "." || outer === inner || inner.startsWith(`${outer}/`);
  for (const folder of new Set(folders)) {
    const known = normalizedPaths.some(({ path }) => holds(folder, path) || holds(path, folder));
    if (!known && ignored.has(`/${folder.split("/")[0]}/`)) errors.push(`the editor workspace opens '${folder}', which is not in repos.json`);
  }
  const legacy = new Set(repos.filter((r) => r.category === "legacy").map((r) => r.name));
  for (const { id, path } of editorFiles.length > 0 ? normalizedPaths : []) {
    if (!legacy.has(id) && !folders.some((folder) => holds(folder, path))) errors.push(`${id}: '${path}' is missing from the folders of ${editorFiles.join(", ")}`);
  }
}

if (errors.length > 0) {
  console.error(`✗ Invalid manifest (${errors.length}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✓ Valid manifest (${repos.length} repositories)`);
