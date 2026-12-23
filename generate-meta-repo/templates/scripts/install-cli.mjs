#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The workspace path is optional: blocks written by older versions of this script lack it.
const MARK_START = /^# >>> meta-repo CLI(: .*)? >>>\r?$/;
const MARK_END = /^# <<< meta-repo CLI(: .*)? <<<\r?$/;
const VALID_NAME = /^[a-z][a-z0-9_-]{1,30}$/;
const RESERVED = new Set(["git", "make", "node", "npm", "pnpm", "docker", "code", "test", "cd", "ls", "rm", "sh", "bash", "zsh", "fish", "sudo"]);

const args = process.argv.slice(2);
const uninstall = args.includes("--uninstall");
const nameArg = args.find((a) => a.startsWith("--name="))?.split("=")[1];

function detectRcFile() {
  const shell = process.env.SHELL ?? "";
  const home = homedir();
  if (shell.endsWith("zsh")) return { kind: "posix", file: join(process.env.ZDOTDIR ?? home, ".zshrc") };
  if (shell.endsWith("bash")) {
    const profile = join(home, ".bash_profile");
    return { kind: "posix", file: existsSync(profile) ? profile : join(home, ".bashrc") };
  }
  if (shell.endsWith("fish")) return { kind: "fish", file: join(home, ".config", "fish", "config.fish") };
  return null;
}

// Safe: only called with names already validated against VALID_NAME
const commandExists = (name) => spawnSync("sh", ["-c", `command -v ${name}`], { stdio: "ignore" }).status === 0;

function validate(name) {
  if (!VALID_NAME.test(name)) return "use lowercase letters, numbers, '-' or '_', starting with a letter (2–31 chars)";
  if (RESERVED.has(name) || commandExists(name)) return `'${name}' is already an existing system command`;
  const owner = parts.find((p) => p.name === name && p.root && p.root !== ROOT && existsSync(p.root));
  if (owner) return `'${name}' already runs the workspace at ${owner.root}`;
  return null;
}

// Splits the rc file into the user's own lines and the CLI blocks of every workspace on this machine.
function parseRc(content) {
  const parts = [];
  let block = null;
  for (const line of content.split("\n")) {
    if (MARK_START.test(line)) {
      if (block) return null;
      block = [line];
    } else if (!block) {
      parts.push({ lines: [line] });
    } else {
      block.push(line);
      const end = MARK_END.exec(line);
      if (!end) continue;
      if (end[1] !== MARK_START.exec(block[0])[1]) return null; // the end of another workspace's block
      const text = block.join("\n");
      parts.push({
        lines: block,
        root: text.match(/ -C "(.+?)"/)?.[1],
        name: text.match(/^(?:function )?([a-z][a-z0-9_-]*)(?:\(\) \{)?\r?$/m)?.[1],
      });
      block = null;
    }
  }
  return block ? null : parts;
}

function buildBlock(kind, name) {
  const cmd = `make --no-print-directory -C "${ROOT}"`;
  const body = kind === "fish" ? `function ${name}\n    ${cmd} $argv\nend` : `${name}() {\n  ${cmd} "$@"\n}`;
  return `# >>> meta-repo CLI: ${ROOT} >>>\n${body}\n# <<< meta-repo CLI: ${ROOT} <<<\n`;
}

async function askName(defaultName) {
  if (nameArg) return nameArg;
  if (!process.stdin.isTTY) return defaultName; // non-interactive fallback
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = (await rl.question(`  CLI command name [${defaultName}]: `)).trim().toLowerCase();
      const candidate = answer || defaultName;
      const error = validate(candidate);
      if (!error) return candidate;
      console.log(`  ✗ ${error}. Please try again.`);
    }
  } finally {
    rl.close();
  }
}

const target = detectRcFile();
if (!target) {
  console.error(`Unsupported shell: ${process.env.SHELL ?? "unknown"}. On Windows, use WSL2 or add a PowerShell function manually to $PROFILE.`);
  process.exit(1);
}

mkdirSync(dirname(target.file), { recursive: true });
const current = existsSync(target.file) ? readFileSync(target.file, "utf-8") : "";
const parts = parseRc(current);
if (!parts) {
  console.error(`✗ ${target.file} has an incomplete "meta-repo CLI" block (a start marker without its own end marker). Nothing was changed; fix or delete that block, then try again.`);
  process.exit(1);
}
const without = (isRemoved) => parts.filter((p) => !isRemoved(p)).flatMap((p) => p.lines).join("\n");

if (uninstall) {
  if (!parts.some((p) => p.root === ROOT)) {
    console.log(`No CLI for this workspace in ${target.file}. Nothing was changed.`);
    process.exit(0);
  }
  writeFileSync(target.file, without((p) => p.root === ROOT));
  console.log(`✓ CLI removed from ${target.file}. Open a new terminal to apply.`);
  process.exit(0);
}

const sanitized = basename(ROOT).toLowerCase().replace(/[^a-z0-9_-]/g, "");
const defaultName = VALID_NAME.test(sanitized) ? sanitized : "workspace";

console.log("\n  Workspace CLI Installer\n  ───────────────────────");
const name = await askName(defaultName);
const error = validate(name);
if (error) {
  console.error(`  ✗ ${error}.`);
  process.exit(1);
}

// A block with this name left behind by a moved or deleted workspace is replaced too.
const prefix = without((p) => p.root === ROOT || (p.root && p.name === name)).trimEnd();
const block = buildBlock(target.kind, name);
writeFileSync(target.file, prefix ? `${prefix}\n\n${block}` : block);
console.log(`\n  ✓ Command '${name}' configured in ${target.file}`);
console.log(`  → Activate now with: source ${target.file}`);
console.log(`  → Run '${name} <command>' (e.g., '${name} status') from any subdirectory.\n`);
