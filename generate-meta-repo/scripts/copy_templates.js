#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL_ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.join(SKILL_ROOT, 'templates');

const TEMPLATE_ENTRIES = [
  { src: path.join('scripts', 'bootstrap.mjs'), dest: path.join('scripts', 'bootstrap.mjs'), executable: true, ci: false },
  { src: path.join('scripts', 'run.mjs'), dest: path.join('scripts', 'run.mjs'), executable: true, ci: false },
  { src: path.join('scripts', 'install-cli.mjs'), dest: path.join('scripts', 'install-cli.mjs'), executable: true, ci: false },
  { src: path.join('scripts', 'check-manifest.mjs'), dest: path.join('scripts', 'check-manifest.mjs'), executable: true, ci: false },
  { src: 'meta-repo.yml', dest: path.join('.github', 'workflows', 'meta-repo.yml'), executable: false, ci: true },
];

function printHelp() {
  console.log(`Usage: node copy_templates.js <target-dir> [options]

Copies the bundled scripts (scripts/*.mjs) and CI workflow into <target-dir>. When
<target-dir>/repos.json exists, also writes from it: .gitignore, Makefile, README.md,
AGENTS.md, CLAUDE.md, *.code-workspace, docs/ and specs/.

Existing files are kept. Run it again after changing repos.json to refresh .gitignore and
the parts between "repos:start" and "repos:end".

Options:
  --force, -f      Overwrite existing script and workflow files (never the other files)
  --no-ci          Skip copying .github/workflows/meta-repo.yml
  --dry-run        Preview actions without creating or modifying files
  --help, -h       Show this help message
`);
}

function parseArgs(argv) {
  const opts = {
    targetDir: null,
    force: false,
    noCi: false,
    dryRun: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--force' || arg === '-f') {
      opts.force = true;
    } else if (arg === '--no-ci') {
      opts.noCi = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.targetDir) {
      opts.targetDir = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return opts;
}

function copyTemplates(targetDir, options = {}) {
  const { force = false, noCi = false, dryRun = false } = options;
  const resolvedTarget = path.resolve(targetDir);
  const summary = { copied: [], skipped: [] };

  for (const entry of TEMPLATE_ENTRIES) {
    if (noCi && entry.ci) continue;

    const srcPath = path.join(TEMPLATES_DIR, entry.src);
    const destPath = path.join(resolvedTarget, entry.dest);
    const relDest = entry.dest.split(path.sep).join('/');

    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing bundled template: ${srcPath}`);
    }

    if (fs.existsSync(destPath) && !force) {
      summary.skipped.push(relDest);
      continue;
    }

    if (!dryRun) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
      if (entry.executable && process.platform !== 'win32') {
        try {
          fs.chmodSync(destPath, 0o755);
        } catch (_) {}
      }
    }

    summary.copied.push(relDest);
  }

  return summary;
}

// --- Files written from repos.json --------------------------------------------

const VALID_ALIAS = /^[a-z][a-z0-9_-]{1,30}$/; // same rule as install-cli.mjs; it also ends up in the Makefile
const SAFE_SEGMENT = /^(?!\.+$)[\p{L}\p{N}_.@][\p{L}\p{N}_.@-]*$/u; // same characters as check-manifest.mjs
const BLOCK = /(repos:start[^\n]*\n)[\s\S]*?(\r?\n[^\n]*repos:end)/;
// Folders that belong to git, tools or this skill, so they never show up as folders of the team.
const TOOL_DIRS = new Set(['.git', '.github', '.specs', 'node_modules', 'scripts', '.vscode', '.idea', '.husky',
  '.claude', '.cursor', '.windsurf', '.gemini', '.agents', '.agent', '.codex', '.opencode', '.kiro']);

const trimSlash = (p) => p.replace(/\/+$/, '');
const cell = (value) => String(value).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|');
const table = (head, rows) => [head, head.replace(/[^|]+/g, ' :--- '), ...rows].join('\n');
const setBlock = (text, content) => text.replace(BLOCK, (_, start, end) => start + content + end);

function render(name, vars) {
  // Windows checkouts may hold CRLF, which bash rejects inside a Makefile.
  const text = fs.readFileSync(path.join(TEMPLATES_DIR, name), 'utf8').replace(/\r\n/g, '\n');
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key]);
}

function listDirs(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
}

// An application and its IaC repository share a parent folder, so the editor shows them as one entry.
function editorFolders(repos) {
  const folders = new Map();
  for (const repo of repos) {
    if (repo.category === 'legacy') continue;
    const own = trimSlash(repo.path);
    const parent = path.posix.dirname(own);
    const siblings = repos.filter((r) => path.posix.dirname(trimSlash(r.path)) === parent);
    const group = repo.companionOf || repo.name;
    const paired = parent !== '.' && siblings.length > 1 && siblings.every((r) => (r.companionOf || r.name) === group);
    const app = repos.find((r) => r.name === group) || repo;
    const label = [app.stack, paired && 'IaC'].filter(Boolean).join(' + ');
    folders.set(paired ? parent : own, label ? `${app.name} (${label})` : app.name);
  }
  return [...folders].map(([dir, name]) => ({ name, path: dir }));
}

function missingIgnoreLines(text, repos) {
  const have = new Set(text.split('\n').map((l) => l.trim()));
  const tops = [...new Set(repos.map((r) => String(r.path || '').split('/')[0]))].filter((t) => SAFE_SEGMENT.test(t));
  const lines = [...tops.map((t) => `/${t}/`), '.specs/', 'node_modules/', '.DS_Store', '*.log'].filter((l) => !have.has(l));
  // Order matters to git: the exception only works after the rule it opens.
  const env = ['.env', '.env.*', '!.env.example'];
  return env.every((l) => have.has(l)) ? lines : [...lines, ...env];
}

function renderWorkspace(targetDir, options = {}) {
  const { dryRun = false } = options;
  const root = path.resolve(targetDir);
  const at = (file) => path.join(root, file);
  const read = (file) => (fs.existsSync(at(file)) ? fs.readFileSync(at(file), 'utf8') : null);
  const manifest = JSON.parse(read('repos.json'));
  const repos = manifest.repos;
  if (!Array.isArray(repos)) throw new Error('repos.json has no "repos" list');

  const log = [];
  const write = (tag, file, content) => {
    log.push(`[${tag}] ${file}`);
    if (dryRun) return;
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), content);
  };

  const ignore = read('.gitignore') || '';
  const missing = missingIgnoreLines(ignore, repos);
  if (missing.length > 0) {
    const header = '# Cloned repositories (see repos.json) and local files\n';
    const lines = `${header}${missing.join('\n')}\n`;
    write(ignore ? 'ADD' : 'NEW', '.gitignore', ignore.includes(header) ? ignore.replace(header, () => lines) : `${ignore && ignore.trimEnd() + '\n\n'}${lines}`);
  }

  // Everything below repeats the manifest, so an invalid one stops here.
  if (!dryRun) {
    const check = spawnSync(process.execPath, [at('scripts/check-manifest.mjs'), '--manifest-only'], { encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`fix repos.json and run this again\n${check.stderr.trim()}`);
  }

  const name = String(manifest.name || path.basename(root)).replace(/\s+/g, ' ');
  const alias = manifest.alias || name.toLowerCase().replace(/-workspace$/, '');
  if (!VALID_ALIAS.test(alias)) throw new Error(`"alias" in repos.json must be 2-31 lowercase letters, numbers, '-' or '_' (got '${alias}')`);
  const editor = (fs.existsSync(root) ? fs.readdirSync(root) : []).find((f) => f.endsWith('.code-workspace')) || `${alias}.code-workspace`;

  const tops = [...new Set(repos.map((r) => r.path.split('/')[0]))];
  const isRepo = (dir) => fs.existsSync(path.join(dir, '.git'));
  const teamDirs = listDirs(root).filter((d) => !TOOL_DIRS.has(d) && !tops.includes(d) && !isRepo(at(d)) && !listDirs(at(d)).some((s) => isRepo(at(path.join(d, s)))));
  const sharedDirs = [...new Set(['docs', 'specs', ...teamDirs])];
  const folders = editorFolders(repos);
  const folderLine = (f) => `    ${JSON.stringify(f)}`;
  const hasPair = folders.some((f) => !repos.some((r) => trimSlash(r.path) === f.path));
  const vars = {
    name,
    alias,
    editor,
    product: (repos.find((r) => r.product) || { product: '<name>' }).product,
    example: repos.filter((r) => r.run).slice(0, 2).map((r) => r.name).join(' ') || '<service>',
    folders: sharedDirs.map((d) => `${folderLine({ name: d, path: d })},`).join('\n'),
    settings: hasPair ? ',\n\n    // Two repositories inside one folder: an application and its infrastructure\n    "git.autoRepositoryDetection": "subFolders"' : '',
    dirs: sharedDirs.map((d) => `- \`${d}/\`${{ docs: ': architecture, decisions and runbooks', specs: ': feature specifications' }[d] || ''}`).join('\n'),
  };
  const portsTable = table('| Repository | Directory | Port | Runs on |', repos.map((r) => `| \`${r.name}\` | \`${r.path}\` | ${r.port ? `\`${r.port}\`` : '-'} | ${r.run || (r.category === 'legacy' ? 'legacy, cloned on demand' : '-')} |`));
  const mapTable = table('| Repository | Path | Stack | Role |', repos.map((r) => `| \`${r.name}\` | \`${r.path}\` | ${cell(r.stack || '-')} | ${cell(r.role || r.category)} |`));

  // A folder that is not a meta-repo yet may hold the team's own README or rules. They stay as they are, and ours go below.
  const makefile = read('Makefile');
  const isMetaRepo = makefile !== null && makefile.includes('bootstrap.mjs');
  const document = (file, template, block, what) => {
    const text = read(file);
    const ours = render(template, { ...vars, repos: block });
    if (text === null) return write('NEW', file, ours);
    if (BLOCK.test(text)) return setBlock(text, block) === text ? undefined : write('SYNC', file, setBlock(text, block));
    // The editor file is JSON: nothing can be added below it.
    if (isMetaRepo || !file.endsWith('.md')) return log.push(`[KEEP] ${file}: update ${what} by hand`);
    return write('MERGE', file, `${text.trimEnd()}\n\n${ours.slice(ours.search(/^## /m))}`);
  };

  if (makefile === null) write('NEW', 'Makefile', render('Makefile', vars));
  else if (isMetaRepo && !makefile.includes('step uv sync')) log.push('[KEEP] Makefile: check that "install" handles the package manager of each repository you add (uv, npm, Go...)');
  else if (!isMetaRepo) log.push(`[TODO] Makefile is not from a meta-repo: add the targets of ${path.join(TEMPLATES_DIR, 'Makefile')} to it`);

  document('README.md', 'README.md.tpl', portsTable, 'the ports');
  document('AGENTS.md', 'AGENTS.md.tpl', mapTable, 'the workspace map');
  // Some teams keep CLAUDE.md as a link to AGENTS.md, which already reaches Claude.
  const linked = read('CLAUDE.md') !== null && read('AGENTS.md') !== null && fs.realpathSync(at('CLAUDE.md')) === fs.realpathSync(at('AGENTS.md'));
  const claude = read('CLAUDE.md');
  if (claude === null) write('NEW', 'CLAUDE.md', render('CLAUDE.md.tpl', vars));
  else if (!linked && !/^@(\.\/)?AGENTS\.md\s*$/m.test(claude)) write('MERGE', 'CLAUDE.md', `@AGENTS.md\n\n${claude}`);
  document(editor, 'workspace.jsonc.tpl', folders.map(folderLine).join(',\n'), 'the folders (no legacy ones)');

  for (const dir of ['docs', 'specs']) {
    if (!fs.existsSync(at(dir)) || fs.readdirSync(at(dir)).length === 0) write('NEW', `${dir}/.gitkeep`, '');
  }
  return log;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\nRun with --help for usage.`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (!opts.targetDir) {
    console.error('Error: Missing <target-dir>.\nRun with --help for usage.');
    process.exit(1);
  }

  const summary = copyTemplates(opts.targetDir, opts);
  const prefix = opts.dryRun ? '(dry-run) ' : '';

  for (const file of summary.copied) {
    console.log(`${prefix}[COPY] ${file}`);
  }
  for (const file of summary.skipped) {
    console.log(`${prefix}[SKIP] ${file} (already exists; pass --force to overwrite)`);
  }

  console.log(`\n${prefix}Copied: ${summary.copied.length} · Skipped: ${summary.skipped.length}`);

  if (!fs.existsSync(path.join(path.resolve(opts.targetDir), 'repos.json'))) {
    console.log('\nNo repos.json yet: write it, then run this again to get the Makefile, README.md, AGENTS.md, CLAUDE.md, .gitignore and editor file.');
    return;
  }
  try {
    const log = renderWorkspace(opts.targetDir, opts);
    console.log(`\nFrom repos.json:\n${log.map((l) => prefix + l).join('\n') || 'everything is up to date'}`);
  } catch (err) {
    console.error(`\nError: ${err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { copyTemplates, renderWorkspace, parseArgs, TEMPLATE_ENTRIES };
