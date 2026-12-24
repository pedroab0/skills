#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Manifest values become git arguments and folders on disk, so an invalid manifest stops here.
const check = spawnSync(process.execPath, [join(ROOT, "scripts", "check-manifest.mjs"), "--manifest-only"], { stdio: ["ignore", "ignore", "inherit"] });
if (check.status !== 0) process.exit(1);

const { repos } = JSON.parse(readFileSync(join(ROOT, "repos.json"), "utf-8"));

const args = process.argv.slice(2);
// A mistyped --dry-run would clone for real, so an unknown option stops here.
const unknown = args.filter((a) => !/^--(https|dry-run|all|legacy|category=.+|product=.+)$/.test(a));
if (unknown.length > 0) {
  console.error(`Unknown option(s): ${unknown.join(" ")}. Use --dry-run, --all, --legacy, --https, --category=<name> or --product=<name>.`);
  process.exit(1);
}
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const opts = {
  https: flag("https"),
  dryRun: flag("dry-run"),
  all: flag("all"),
  legacy: flag("legacy"),
  category: option("category"),
  product: option("product"),
};

function isSelected(repo) {
  if (opts.legacy) return repo.category === "legacy";
  if (!opts.all && repo.category === "legacy") return false; // exclude legacy by default
  if (opts.category && repo.category !== opts.category) return false;
  if (opts.product && repo.product !== opts.product) return false;
  return true;
}

// git@host:org/repo.git -> https://host/org/repo.git (works with any Git host)
const toHttps = (url) => url.replace(/^git@([^:]+):/, "https://$1/");

function git(gitArgs, cwd) {
  if (opts.dryRun) {
    console.log(`    (dry-run) git ${gitArgs.join(" ")}`);
    return true;
  }
  return spawnSync("git", gitArgs, { cwd, stdio: "inherit" }).status === 0;
}

// Without --no-overwrite-ignore git silently replaces ignored files (a local .env) that the ref tracks;
// without the final "--" it takes a missing ref for a folder of the same name.
const gitCheckout = (ref, target) => git(["checkout", "--quiet", "--no-overwrite-ignore", ref, "--"], target);

// Moves an existing clone to its pinned ref. Never discards work: it reports the repo as failed instead.
function checkoutRef(ref, target) {
  const read = (...gitArgs) => {
    const res = spawnSync("git", gitArgs, { cwd: target, encoding: "utf-8" });
    return res.status === 0 ? res.stdout.trim() : null;
  };
  const wanted = read("rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
  if (wanted && wanted === read("rev-parse", "HEAD")) return true;
  if (read("status", "--porcelain", "--untracked-files=no") !== "") {
    console.error(`    ✗ not moved to pinned ref '${ref}': there are uncommitted changes`);
    return false;
  }
  if (read("rev-list", "--max-count=1", "HEAD", "--not", "--branches", "--tags", "--remotes") !== "") {
    console.error(`    ✗ not moved to pinned ref '${ref}': HEAD has commits that are on no branch`);
    return false;
  }
  return gitCheckout(ref, target);
}

const selected = repos.filter(isSelected);
if (selected.length === 0 && (opts.category || opts.product)) {
  console.error(`No repository in repos.json matches ${args.join(" ")}.`);
  process.exit(1);
}

const summary = { cloned: [], updated: [], skipped: [], failed: [] };

for (const repo of selected) {
  const target = join(ROOT, repo.path);

  if (!repo.remote) {
    summary.skipped.push(`${repo.name} (no remote)`);
    continue;
  }

  const remote = opts.https ? toHttps(repo.remote) : repo.remote;

  if (existsSync(join(target, ".git"))) {
    console.log(`[UPDATE] ${repo.name}`);
    let ok = git(["fetch", "--all", "--prune"], target);
    if (ok && repo.ref) ok = checkoutRef(repo.ref, target);
    (ok ? summary.updated : summary.failed).push(repo.name);
    continue;
  }

  console.log(`[CLONE]  ${repo.name} -> ${repo.path}`);
  if (!opts.dryRun) mkdirSync(dirname(target), { recursive: true });
  const branchArgs = repo.branch ? ["--branch", repo.branch] : [];
  let ok = git(["clone", ...branchArgs, remote, target]);
  if (ok && repo.ref) ok = gitCheckout(repo.ref, target); // optional ref pinning
  (ok ? summary.cloned : summary.failed).push(repo.name);
}

console.log(
  `\nCloned: ${summary.cloned.length} · Updated: ${summary.updated.length} · ` +
    `Skipped: ${summary.skipped.length} · Failed: ${summary.failed.length}`,
);
for (const item of summary.skipped) console.log(`  - skipped: ${item}`);
for (const item of summary.failed) console.log(`  ✗ failed:  ${item}`);
process.exit(summary.failed.length > 0 ? 1 : 0);
