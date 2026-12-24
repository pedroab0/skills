#!/usr/bin/env node

/**
 * Skills Installer CLI
 * https://github.com/pedroab0/skills
 *
 * Install curated AI agent skills for Claude Code, Cursor, Antigravity, OpenCode, Kiro, and Codex.
 * Usage: npx @pedroab0/skills@latest [options]
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

// ANSI colors & styling
const isColorSupported = !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR);
const style = {
  bold: (t) => (isColorSupported ? `\x1b[1m${t}\x1b[0m` : t),
  dim: (t) => (isColorSupported ? `\x1b[2m${t}\x1b[0m` : t),
  green: (t) => (isColorSupported ? `\x1b[32m${t}\x1b[0m` : t),
  cyan: (t) => (isColorSupported ? `\x1b[36m${t}\x1b[0m` : t),
  yellow: (t) => (isColorSupported ? `\x1b[33m${t}\x1b[0m` : t),
  red: (t) => (isColorSupported ? `\x1b[31m${t}\x1b[0m` : t),
};

const ROOT_DIR = path.resolve(__dirname, '..');

// Visual Tree / Clack-style Icons
const ui = {
  header: (title) => console.log(`\n${style.bold(style.cyan('◆'))}  ${style.bold(title)}`),
  bar: () => console.log(style.dim('│')),
  step: (title) => console.log(`${style.cyan('◇')}  ${style.bold(title)}`),
  item: (text) => console.log(`${style.dim('│')}  ${text}`),
  itemActive: (text) => console.log(`${style.dim('│')}  ${style.cyan('●')} ${text}`),
  itemInactive: (text) => console.log(`${style.dim('│')}  ${style.dim('○')} ${text}`),
  confirmed: (text) => console.log(`${style.dim('│')}\n${style.green('✔')}  ${text}\n${style.dim('│')}`),
  done: (text) => console.log(`${style.green('✔')}  ${style.bold(text)}\n${style.dim('└')}  ${style.dim('https://github.com/pedroab0/skills')}\n`),
  cancel: () => console.log(`${style.dim('│')}\n${style.yellow('✖')}  ${style.yellow('Installation cancelled.')}\n${style.dim('└')}\n`),
};

function printBanner() {
  ui.header(`Skills Installer ${style.dim('(by @pedroab0)')}`);
  ui.item(style.dim('Curated AI Agent Skills for Claude Code, Antigravity, Cursor, Kiro, OpenCode & Codex'));
  ui.item(style.dim('https://github.com/pedroab0/skills'));
  ui.bar();
}

function printUsage() {
  console.log(`
${style.bold('Usage:')}
  npx @pedroab0/skills@latest [options]
  (or: npx github:pedroab0/skills [options])

${style.bold('Options:')}
  --agent <name>       Target agent: claude, antigravity, cursor, kiro, opencode, codex, all
  --skill <name>       Skill to install (or comma-separated, or "all", "sdd")
  --global             Install globally (available across all projects on your machine)
  --local              Install in current project workspace only
  --dest <path>        Custom destination directory
  --symlink            Create symlinks instead of copying (recommended for local repos)
  --list, -l           List available skills and exit
  --help, -h           Show this help message

${style.bold('Examples:')}
  npx @pedroab0/skills@latest
  npx @pedroab0/skills@latest --agent claude --skill all
  npx @pedroab0/skills@latest --agent opencode --skill sdd
  npx @pedroab0/skills@latest --agent codex --skill sdd
  npx @pedroab0/skills@latest --agent kiro --skill sdd
  npx @pedroab0/skills@latest --agent antigravity --skill figma-extractor,figma-to-code
  npx @pedroab0/skills@latest --dest ~/.claude/skills --skill figma-to-spec
`);
}

// -----------------------------------------------------------------------------
// Frontmatter & Skill Discovery
// -----------------------------------------------------------------------------

function parseFrontmatterField(content, field) {
  const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return '';
  const lines = fm[1].split(/\r?\n/);
  const line = lines.find((l) => l.startsWith(`${field}:`));
  if (!line) return '';
  const raw = line.slice(field.length + 1).trim();
  if (raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

function rewriteRelativeLinksForCursor(body, skill) {
  return body.replace(/\]\((?!https?:|#|\/)([^)\s#]+\.md)(#[^)]*)?\)/g, (m, rel, hash = '') => {
    return fs.existsSync(path.join(skill.path, rel))
      ? `](../skills/${skill.name}/${rel}${hash || ''})`
      : m;
  });
}

function getAvailableSkills() {
  const skills = [];
  try {
    const entries = fs.readdirSync(ROOT_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'bin' && entry.name !== 'node_modules') {
        const skillPath = path.join(ROOT_DIR, entry.name);
        const skillMdPath = path.join(skillPath, 'SKILL.md');
        if (fs.existsSync(skillMdPath)) {
          let description = '';
          try {
            const content = fs.readFileSync(skillMdPath, 'utf8');
            description = parseFrontmatterField(content, 'description');
          } catch (_) {}
          skills.push({
            name: entry.name,
            path: skillPath,
            description: description || 'AI agent skill',
          });
        }
      }
    }
  } catch (err) {
    console.error('Error scanning skills:', err.message);
  }
  return skills;
}

// -----------------------------------------------------------------------------
// Agent Detection & Configurations
// -----------------------------------------------------------------------------

function getAgentConfigs(cwd) {
  const home = os.homedir();
  const claudeHome = process.env.CLAUDE_CONFIG_DIR
    ? process.env.CLAUDE_CONFIG_DIR.replace(/^~(?=$|[\\/])/, home)
    : path.join(home, '.claude');
  const kiroHome = process.env.KIRO_HOME
    ? process.env.KIRO_HOME.replace(/^~(?=$|[\\/])/, home)
    : path.join(home, '.kiro');
  const codexHome = process.env.CODEX_HOME
    ? process.env.CODEX_HOME.replace(/^~(?=$|[\\/])/, home)
    : path.join(home, '.codex');
  const xdgConfig = process.env.XDG_CONFIG_HOME
    ? process.env.XDG_CONFIG_HOME.replace(/^~(?=$|[\\/])/, home)
    : path.join(home, '.config');
  const opencodeHome = process.env.OPENCODE_CONFIG_DIR
    ? process.env.OPENCODE_CONFIG_DIR.replace(/^~(?=$|[\\/])/, home)
    : path.join(xdgConfig, 'opencode');

  return {
    claude: {
      name: 'Claude Code',
      globalPath: path.join(claudeHome, 'skills'),
      localPath: path.join(cwd, '.claude', 'skills'),
      isDetected: fs.existsSync(claudeHome) || fs.existsSync(path.join(cwd, '.claude')),
    },
    antigravity: {
      name: 'Google Antigravity',
      globalPath: path.join(home, '.gemini', 'config', 'skills'),
      fallbackPath: path.join(home, '.gemini', 'antigravity-cli', 'skills'),
      localPath: path.join(cwd, '.agents', 'skills'), // it does not read .gemini/skills
      isDetected: fs.existsSync(path.join(home, '.gemini', 'config')) || fs.existsSync(path.join(home, '.gemini', 'antigravity-cli')),
    },
    cursor: {
      name: 'Cursor',
      globalPath: path.join(home, '.cursor', 'rules'),
      localPath: path.join(cwd, '.cursor', 'rules'),
      isDetected: fs.existsSync(path.join(cwd, '.cursor')) || fs.existsSync(path.join(home, '.cursor')),
      isCursorRule: true,
    },
    kiro: {
      name: 'Kiro',
      globalPath: path.join(kiroHome, 'skills'),
      localPath: path.join(cwd, '.kiro', 'skills'),
      isDetected: fs.existsSync(kiroHome) || fs.existsSync(path.join(cwd, '.kiro')),
    },
    opencode: {
      name: 'OpenCode',
      globalPath: path.join(opencodeHome, 'skills'),
      localPath: path.join(cwd, '.opencode', 'skills'),
      isDetected: fs.existsSync(opencodeHome) || fs.existsSync(path.join(cwd, '.opencode')),
    },
    codex: {
      name: 'OpenAI Codex',
      globalPath: path.join(codexHome, 'skills'),
      localPath: path.join(cwd, '.agents', 'skills'),
      isDetected:
        fs.existsSync(codexHome) ||
        fs.existsSync(path.join(home, '.agents', 'skills')) ||
        fs.existsSync(path.join(cwd, '.agents', 'skills')) ||
        fs.existsSync(path.join(cwd, '.codex')),
    },
  };
}

// -----------------------------------------------------------------------------
// Interactive Selection & Keypress Handling
// -----------------------------------------------------------------------------

let nonTTYLineIterator = null;
let nonTTYInterface = null;
async function readLineNonTTY(promptQuery) {
  process.stdout.write(`${style.cyan('◆')}  ${promptQuery}`);
  if (!nonTTYLineIterator) {
    nonTTYInterface = readline.createInterface({
      input: process.stdin,
      terminal: false,
    });
    nonTTYLineIterator = nonTTYInterface[Symbol.asyncIterator]();
  }
  const next = await nonTTYLineIterator.next();
  return next.done ? '' : next.value;
}

function getTerminalRows(text) {
  const cols = process.stdout.columns || 80;
  const clean = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  return Math.max(1, Math.ceil(clean.length / cols));
}

// Ensure terminal cursor is restored on exit
process.on('exit', () => {
  if (process.stdout.isTTY) process.stdout.write('\x1b[?25h');
});
process.on('SIGINT', () => {
  process.stdout.write('\x1b[?25h');
  ui.cancel();
  process.exit(0);
});

/**
 * Interactive select prompt with keyboard navigation (↑/↓, numbers 1-9, Enter to confirm, ESC to cancel).
 * Automatically falls back to line-based input when running in non-TTY (CI / piped) environments.
 */
async function selectPrompt({ title, items, defaultIndex = 0, onConfirm }) {
  // Non-TTY fallback (piped input / CI environments)
  if (!process.stdin.isTTY) {
    ui.step(title);
    items.forEach((item, idx) => {
      const hintStr = item.hint ? ` ${style.dim(item.hint)}` : '';
      const badgeStr = item.badge ? ` ${item.badge}` : '';
      if (idx === defaultIndex) {
        ui.itemActive(`${idx + 1}. ${style.bold(item.label)}${hintStr}${badgeStr}`);
      } else {
        ui.itemInactive(`${idx + 1}. ${item.label}${hintStr}${badgeStr}`);
      }
    });
    ui.bar();

    const ans = await readLineNonTTY(`Enter choice [1-${items.length}, or ESC to exit, default: ${defaultIndex + 1}]: `);
    const trimmed = (ans || '').trim();
    if (['0', 'q', 'exit', 'quit'].includes(trimmed.toLowerCase())) {
      ui.cancel();
      process.exit(0);
    }

    let pickedIdx = defaultIndex;
    const parsed = parseInt(trimmed, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= items.length) {
      pickedIdx = parsed - 1;
    } else if (trimmed) {
      const matchIdx = items.findIndex((it) => String(it.value).toLowerCase() === trimmed.toLowerCase());
      if (matchIdx === -1) {
        console.error(style.red(`\n✗ "${trimmed}" is not one of the choices, so nothing was installed.`));
        process.exit(1);
      }
      pickedIdx = matchIdx;
    }

    const picked = items[pickedIdx];
    if (onConfirm) {
      onConfirm(picked);
    } else {
      ui.confirmed(`Selected: ${style.bold(picked.label)}`);
    }
    return picked.value;
  }

  // Interactive TTY mode with arrow keys and raw mode
  return new Promise((resolve) => {
    let activeIndex = defaultIndex;
    let rowsRendered = 0;

    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();

    // Hide terminal cursor
    process.stdout.write('\x1b[?25l');

    const restoreTerminal = () => {
      process.stdout.write('\x1b[?25h');
      if (process.stdin.setRawMode) {
        try {
          process.stdin.setRawMode(false);
        } catch (_) {}
      }
      process.stdin.removeListener('keypress', onKeypress);
      try {
        process.stdin.pause();
      } catch (_) {}
    };

    const cleanupAndExit = () => {
      restoreTerminal();
      ui.cancel();
      process.exit(0);
    };

    const render = (isInitial = false) => {
      if (isInitial) {
        ui.step(title);
      } else if (rowsRendered > 0) {
        readline.moveCursor(process.stdout, 0, -rowsRendered);
        readline.cursorTo(process.stdout, 0);
        readline.clearScreenDown(process.stdout);
      }

      const lines = [];
      items.forEach((item, idx) => {
        const isActive = idx === activeIndex;
        const num = `${idx + 1}.`;
        const hintStr = item.hint ? ` ${style.dim(item.hint)}` : '';
        const badgeStr = item.badge ? ` ${item.badge}` : '';
        if (isActive) {
          lines.push(`${style.dim('│')}  ${style.cyan('●')} ${style.bold(style.cyan(`${num} ${item.label}`))}${hintStr}${badgeStr}`);
        } else {
          lines.push(`${style.dim('│')}  ${style.dim('○')} ${style.dim(`${num} ${item.label}`)}${hintStr}${badgeStr}`);
        }
      });

      lines.push(style.dim('│'));
      lines.push(
        `${style.dim('│')}  ${style.dim('Use ')}${style.cyan('↑/↓')}${style.dim(' to navigate, ')}${style.cyan('[Enter]')}${style.dim(' or ')}${style.cyan('1-' + items.length)}${style.dim(' to select, ')}${style.dim('[ESC] to exit')}`
      );

      process.stdout.write(lines.join('\n') + '\n');
      rowsRendered = lines.reduce((acc, line) => acc + getTerminalRows(line), 0);
    };

    const confirmSelection = (selectedIndex) => {
      activeIndex = selectedIndex;

      // Erase the options + tip line
      if (rowsRendered > 0) {
        readline.moveCursor(process.stdout, 0, -rowsRendered);
        readline.cursorTo(process.stdout, 0);
        readline.clearScreenDown(process.stdout);
      }

      // Re-render the frozen list without the tip line
      const frozenLines = [];
      items.forEach((item, idx) => {
        const isActive = idx === activeIndex;
        const num = `${idx + 1}.`;
        const hintStr = item.hint ? ` ${style.dim(item.hint)}` : '';
        const badgeStr = item.badge ? ` ${item.badge}` : '';
        if (isActive) {
          frozenLines.push(`${style.dim('│')}  ${style.cyan('●')} ${style.bold(style.cyan(`${num} ${item.label}`))}${hintStr}${badgeStr}`);
        } else {
          frozenLines.push(`${style.dim('│')}  ${style.dim('○')} ${style.dim(`${num} ${item.label}`)}${hintStr}${badgeStr}`);
        }
      });
      process.stdout.write(frozenLines.join('\n') + '\n');

      restoreTerminal();

      const selected = items[activeIndex];
      if (onConfirm) {
        onConfirm(selected);
      } else {
        ui.confirmed(`Selected: ${style.bold(selected.label)}`);
      }
      resolve(selected.value);
    };

    const onKeypress = (char, key) => {
      if (!key) {
        if (char >= '1' && char <= String(items.length)) {
          confirmSelection(parseInt(char, 10) - 1);
        }
        return;
      }

      // ESC, Ctrl+C, or 'q'
      if (key.name === 'escape' || (key.ctrl && key.name === 'c') || char === 'q') {
        cleanupAndExit();
        return;
      }

      // Up arrow or 'k'
      if (key.name === 'up' || char === 'k') {
        activeIndex = (activeIndex - 1 + items.length) % items.length;
        render(false);
        return;
      }

      // Down arrow or 'j'
      if (key.name === 'down' || char === 'j') {
        activeIndex = (activeIndex + 1) % items.length;
        render(false);
        return;
      }

      // Direct number key selection
      if (char >= '1' && char <= String(items.length)) {
        confirmSelection(parseInt(char, 10) - 1);
        return;
      }

      // Enter / Return
      if (key.name === 'return' || key.name === 'enter') {
        confirmSelection(activeIndex);
        return;
      }
    };

    process.stdin.on('keypress', onKeypress);
    render(true);
  });
}

// -----------------------------------------------------------------------------
// Token Verification
// -----------------------------------------------------------------------------

function decodeEnvBuffer(buf) {
  if (!Buffer.isBuffer(buf)) {
    const str = String(buf || '');
    return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString('utf16le', 2);
  }
  const str = buf.toString('utf8');
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function getPowerShellProfilePaths(home) {
  const paths = [];
  if (process.env.PROFILE && process.env.PROFILE.toLowerCase().endsWith('.ps1')) {
    paths.push(process.env.PROFILE);
  }

  const docRoots = [];
  if (home) {
    docRoots.push(
      path.join(home, 'Documents'),
      path.join(home, 'Documentos'),
      path.join(home, 'OneDrive', 'Documents'),
      path.join(home, 'OneDrive', 'Documentos'),
    );
  }

  const oneDriveEnvs = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial,
  ].filter(Boolean);

  for (const od of oneDriveEnvs) {
    docRoots.push(path.join(od, 'Documents'), path.join(od, 'Documentos'));
  }

  const shellDirs = ['PowerShell', 'WindowsPowerShell'];
  const profileFiles = [
    'Microsoft.PowerShell_profile.ps1',
    'Microsoft.VSCode_profile.ps1',
    'profile.ps1',
  ];

  for (const docRoot of docRoots) {
    if (!fs.existsSync(docRoot)) continue;
    for (const shellDir of shellDirs) {
      const fullShellDir = path.join(docRoot, shellDir);
      if (!fs.existsSync(fullShellDir)) continue;
      for (const profileFile of profileFiles) {
        paths.push(path.join(fullShellDir, profileFile));
      }
    }
  }

  if (home) {
    const xdgPsDir = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'powershell');
    if (fs.existsSync(xdgPsDir)) {
      for (const profileFile of profileFiles) {
        paths.push(path.join(xdgPsDir, profileFile));
      }
    }
  }

  return Array.from(new Set(paths));
}

function hasFigmaTokenInText(text) {
  if (!text) return false;
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (
      /^(?:export\s+|set\s+"?|\$env:|\$\{env:)?(?:FIGMA_ACCESS_TOKEN|FIGMA_TOKEN)\}?\s*=\s*["']?[^\s"'#]/i.test(trimmed) ||
      /^\[(?:System\.)?Environment\]::SetEnvironmentVariable\(\s*['"](?:FIGMA_ACCESS_TOKEN|FIGMA_TOKEN)['"]/i.test(trimmed)
    ) {
      return true;
    }
  }
  return false;
}

function checkFigmaToken(options = {}) {
  const ignoreProcessEnv = Boolean(options.ignoreProcessEnv);
  if (!ignoreProcessEnv && (process.env.FIGMA_ACCESS_TOKEN || process.env.FIGMA_TOKEN)) {
    return { found: true, source: 'environment variable' };
  }
  const cwd = options.cwd || process.cwd();
  const home = options.home !== undefined ? options.home : (process.env.HOME || process.env.USERPROFILE || os.homedir());
  const candidates = Array.from(
    new Set(
      [
        path.join(cwd, '.env'),
        path.join(cwd, '.env.local'),
        home ? path.join(home, '.env') : null,
        home ? path.join(home, '.zshrc') : null,
        home ? path.join(home, '.zprofile') : null,
        home ? path.join(home, '.zshenv') : null,
        home ? path.join(home, '.bashrc') : null,
        home ? path.join(home, '.bash_profile') : null,
        home ? path.join(home, '.profile') : null,
        ...getPowerShellProfilePaths(home),
      ].filter(Boolean),
    ),
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        const text = decodeEnvBuffer(fs.readFileSync(c));
        if (hasFigmaTokenInText(text)) {
          return { found: true, source: path.basename(c) };
        }
      } catch (_) {}
    }
  }
  return { found: false };
}

// -----------------------------------------------------------------------------
// Skill Installation Logic
// -----------------------------------------------------------------------------

const EXCLUDED_SKILL_DIRS = new Set(['demo', 'demos', '.specs', 'node_modules', '.git']);

function shouldCopySkillEntry(rootSkillPath) {
  return (srcPath) => {
    const rel = path.relative(rootSkillPath, srcPath);
    if (!rel) return true;
    const parts = rel.split(/[\\/]/);
    const base = parts[parts.length - 1];
    if (base === '.DS_Store' || base === 'Thumbs.db' || /^test_.*\.js$/i.test(base)) {
      return false;
    }
    for (let i = 0; i < parts.length; i++) {
      if (EXCLUDED_SKILL_DIRS.has(parts[i])) return false;
      if (parts[i] === 'figma-plugin' && parts[i + 1] === 'assets') return false;
    }
    return true;
  };
}

// Real path of a location that may not exist yet: resolves its deepest existing ancestor.
function realPathOf(location) {
  const resolved = path.resolve(location);
  try {
    return fs.realpathSync.native(resolved);
  } catch (err) {
    const parent = path.dirname(resolved);
    if (parent === resolved) throw err;
    return path.join(realPathOf(parent), path.basename(resolved));
  }
}

function isSameOrInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Puts a skill at targetPath through a hidden sibling, so a failed copy leaves the previous
 * install in place and the skill's own source is never deleted.
 */
function replaceSkillDir(skill, targetPath, create) {
  const parentDir = path.dirname(targetPath);
  const source = realPathOf(skill.path);
  // Only the parent is resolved: a target that is already a symlink to the source is safe to replace.
  const target = path.join(realPathOf(parentDir), path.basename(targetPath));
  if (isSameOrInside(target, source) || isSameOrInside(source, target)) {
    throw new Error(`the destination is the skill's own source (${source}); choose another --dest`);
  }

  fs.mkdirSync(parentDir, { recursive: true });
  const stagedPath = path.join(parentDir, `.${skill.name}.new-${process.pid}`);
  const previousPath = path.join(parentDir, `.${skill.name}.old-${process.pid}`);
  try {
    create(stagedPath);
    try {
      fs.renameSync(targetPath, previousPath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    try {
      fs.renameSync(stagedPath, targetPath);
    } catch (err) {
      if (fs.existsSync(previousPath)) fs.renameSync(previousPath, targetPath);
      throw err;
    }
  } finally {
    fs.rmSync(stagedPath, { recursive: true, force: true });
  }
  fs.rmSync(previousPath, { recursive: true, force: true });
}

function installSkill(skill, destDir, useSymlink = false, isCursor = false) {
  const copyTo = (dir) => fs.cpSync(skill.path, dir, { recursive: true, filter: shouldCopySkillEntry(skill.path) });

  if (isCursor) {
    replaceSkillDir(skill, path.join(path.dirname(destDir), 'skills', skill.name), copyTo);

    const rawSkillMd = fs.readFileSync(path.join(skill.path, 'SKILL.md'), 'utf8');
    const skillBody = rewriteRelativeLinksForCursor(
      rawSkillMd.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, ''),
      skill,
    );
    const ruleFile = path.join(destDir, `${skill.name}.mdc`);
    const ruleContent = `---
description: ${JSON.stringify(skill.description)}
alwaysApply: false
---

${skillBody}`;
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(ruleFile, ruleContent, 'utf8');
    return { targetPath: ruleFile, isCursorRule: true };
  }

  const targetPath = path.join(destDir, skill.name);
  let isSymlink = false;
  replaceSkillDir(skill, targetPath, (stagedPath) => {
    if (useSymlink) {
      try {
        fs.symlinkSync(skill.path, stagedPath, process.platform === 'win32' ? 'junction' : 'dir');
        isSymlink = true;
        return;
      } catch (_) {}
    }
    copyTo(stagedPath);
    const scriptsDir = path.join(stagedPath, 'scripts');
    if (fs.existsSync(scriptsDir)) {
      try {
        for (const f of fs.readdirSync(scriptsDir)) {
          if (f.endsWith('.js')) {
            fs.chmodSync(path.join(scriptsDir, f), 0o755);
          }
        }
      } catch (_) {}
    }
  });
  return { targetPath, isSymlink };
}

// figma-node-builder became part of figma-to-code in 2.0.0.
const MERGED_SKILL = 'figma-node-builder';

// Copies left by older versions. lstat also sees symlinks whose target is gone.
function findMergedSkill(skillDirs) {
  const places = skillDirs.filter(Boolean).flatMap((dir) => [
    path.join(dir, MERGED_SKILL),
    path.join(dir, `${MERGED_SKILL}.mdc`),
    path.join(path.dirname(dir), 'skills', MERGED_SKILL), // the files behind a Cursor rule
  ]);
  return [...new Set(places)].filter((place) => {
    try {
      return Boolean(fs.lstatSync(place));
    } catch (_) {
      return false;
    }
  });
}

// -----------------------------------------------------------------------------
// Main Execution
// -----------------------------------------------------------------------------

const VALUE_FLAGS = ['--agent', '--skill', '--dest'];
const SWITCH_FLAGS = ['--global', '--local', '--symlink'];

function parseArgs(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const [, name, inlineValue] = /^(--[^=]+)=([\s\S]*)$/.exec(args[i]) || [null, args[i]];
    if (VALUE_FLAGS.includes(name)) {
      const value = inlineValue !== undefined ? inlineValue : args[++i];
      if (!value || (inlineValue === undefined && value.startsWith('-'))) {
        throw new Error(`${name} needs a value.`);
      }
      flags[name] = value;
    } else if (SWITCH_FLAGS.includes(name) && inlineValue === undefined) {
      flags[name] = true;
    } else {
      throw new Error(`Unknown option "${args[i]}".`);
    }
  }
  if (flags['--global'] && flags['--local']) {
    throw new Error('--global and --local cannot be used together.');
  }
  return flags;
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printBanner();
    printUsage();
    process.exit(0);
  }

  const availableSkills = getAvailableSkills();

  if (args.includes('--list') || args.includes('-l')) {
    printBanner();
    console.log(style.bold('Available Skills:\n'));
    for (const s of availableSkills) {
      console.log(`  • ${style.bold(style.cyan(s.name))}`);
      console.log(`    ${style.dim(s.description)}\n`);
    }
    process.exit(0);
  }

  printBanner();

  let flags;
  try {
    flags = parseArgs(args);
  } catch (err) {
    console.error(style.red(`✗ ${err.message} Nothing was installed; run with --help to see the options.`));
    process.exit(1);
  }
  const flagAgent = flags['--agent'] ? flags['--agent'].toLowerCase() : null;
  const flagSkill = flags['--skill'];
  const flagDest = flags['--dest'];
  const flagSymlink = !!flags['--symlink'];
  const flagScope = flags['--global'] ? 'global' : flags['--local'] ? 'local' : null;

  // 1. SELECT SKILLS
  let selectedSkills = [];
  const figmaExtractor = availableSkills.find((s) => s.name === 'figma-extractor');
  const figmaToSpec = availableSkills.find((s) => s.name === 'figma-to-spec');
  const figmaToCode = availableSkills.find((s) => s.name === 'figma-to-code');

  // 'all' and 'sdd' are presets; any other value is a single skill name.
  const skillsFor = (value) =>
    value === 'all'
      ? availableSkills
      : value === 'sdd' || value === 'suite'
        ? [figmaExtractor, figmaToSpec, figmaToCode].filter(Boolean)
        : availableSkills.filter((s) => s.name === value);

  if (flagSkill) {
    const names = flagSkill.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
    const unknown = names.filter((name) => skillsFor(name).length === 0);
    if (unknown.includes(MERGED_SKILL)) {
      console.error(style.yellow(`⚠ ${MERGED_SKILL} is now part of figma-to-code, which also builds from .specs/*.json. Nothing was installed.`));
      console.log('Use --skill figma-to-code instead.');
      process.exit(1);
    }
    if (names.length === 0 || unknown.length > 0) {
      console.error(style.yellow(`⚠ No matching skills found for "${unknown.join(', ') || flagSkill}". Nothing was installed.`));
      console.log(`Available skills: ${availableSkills.map((s) => s.name).join(', ')}, or the presets all, sdd`);
      process.exit(1);
    }
    selectedSkills = [...new Set(names.flatMap(skillsFor))];
  } else {
    const skillOptions = [
      {
        label: 'All skills',
        hint: '(recommended: installs figma-to-code, figma-extractor, figma-to-spec & generate-meta-repo)',
        value: 'all',
      },
      {
        label: 'Figma SDD suite (figma-extractor + figma-to-spec + figma-to-code)',
        value: 'sdd',
      },
      {
        label: 'figma-to-code',
        hint: '- Builds UI code from an extracted spec (.specs/*.json) or a Figma link',
        value: 'figma-to-code',
      },
      {
        label: 'figma-extractor',
        hint: '- Figma design scraper (extracts layout AST, tokens & preview images to .specs/)',
        value: 'figma-extractor',
      },
      {
        label: 'figma-to-spec',
        hint: '- Generates Markdown UI handoff & implementation specs (.specs/*-ui.spec.md) from Figma URLs or JSON',
        value: 'figma-to-spec',
      },
      {
        label: 'generate-meta-repo',
        hint: '- Scaffolds a manifest-based Multi-root Workspace (Meta-Repo) and AI governance',
        value: 'generate-meta-repo',
      },
    ];
    const chosenValue = await selectPrompt({
      title: 'Select skills to install:',
      items: skillOptions,
      defaultIndex: 0,
      onConfirm: (item) => {
        const skillsForChoice = skillsFor(item.value);

        ui.confirmed(`Selected ${style.bold(skillsForChoice.length.toString())} skill(s): ${skillsForChoice.map((s) => style.cyan(s.name)).join(', ')}`);
      },
    });

    selectedSkills = skillsFor(chosenValue);
  }

  // 2. SELECT AGENT / DESTINATION
  const cwd = process.cwd();
  const agentConfigs = getAgentConfigs(cwd);
  let targetDestinations = [];

  if (flagDest) {
    const expandedDest = flagDest.replace(/^~(?=$|[\\/])/, os.homedir());
    targetDestinations.push({
      name: 'Custom Directory',
      path: path.resolve(cwd, expandedDest),
      isCursor: false,
    });
  } else if (flagAgent) {
    const normalizedAgent =
      flagAgent === 'claude-code'
        ? 'claude'
        : flagAgent === 'kiro-ide' || flagAgent === 'kiro-cli'
          ? 'kiro'
          : flagAgent === 'codex-cli'
            ? 'codex'
            : flagAgent === 'opencode-cli'
              ? 'opencode'
              : flagAgent;
    const resolveScopeIsGlobal = (agentKey) => (flagScope ? flagScope === 'global' : agentKey !== 'cursor');
    if (normalizedAgent === 'all') {
      for (const [key, cfg] of Object.entries(agentConfigs)) {
        const useGlobal = resolveScopeIsGlobal(key);
        targetDestinations.push({
          name: cfg.name,
          path: useGlobal ? cfg.globalPath : cfg.localPath,
          isCursor: !!cfg.isCursorRule,
        });
      }
    } else if (agentConfigs[normalizedAgent]) {
      const cfg = agentConfigs[normalizedAgent];
      const useGlobal = resolveScopeIsGlobal(normalizedAgent);
      targetDestinations.push({
        name: cfg.name,
        path: useGlobal ? cfg.globalPath : cfg.localPath,
        isCursor: !!cfg.isCursorRule,
      });
    } else {
      console.error(style.yellow(`⚠ Unknown agent "${flagAgent}". Options: claude, antigravity, cursor, kiro, opencode, codex, all`));
      process.exit(1);
    }
  } else {
    const agentsList = [
      { id: 'all', name: 'All detected agents' },
      { id: 'claude', ...agentConfigs.claude },
      { id: 'antigravity', ...agentConfigs.antigravity },
      { id: 'cursor', ...agentConfigs.cursor },
      { id: 'kiro', ...agentConfigs.kiro },
      { id: 'opencode', ...agentConfigs.opencode },
      { id: 'codex', ...agentConfigs.codex },
    ];

    const agentOptions = agentsList.map((ag) => ({
      label: ag.name,
      badge: ag.isDetected ? style.green('[Detected on this machine]') : '',
      value: ag,
    }));

    const selectedAgent = await selectPrompt({
      title: 'Which AI coding agent do you use?',
      items: agentOptions,
      defaultIndex: 0,
      onConfirm: (item) => {
        ui.confirmed(`Target agent: ${style.bold(item.label)}${item.value.id === 'cursor' ? ' (.cursor/rules)' : ''}`);
      },
    });

    // Scope selection (Global vs Local — Cursor rules live in workspace .cursor/rules by default)
    let isGlobal = selectedAgent.id !== 'cursor';
    if (selectedAgent.id !== 'cursor') {
      const scopeOptions = [
        {
          label: 'Global',
          hint: '(recommended: available across all projects on this machine)',
          value: true,
        },
        {
          label: 'Local',
          hint: '(in current project workspace only)',
          value: false,
        },
      ];

      isGlobal = await selectPrompt({
        title: 'Where should skills be installed?',
        items: scopeOptions,
        defaultIndex: 0,
        onConfirm: (item) => {
          ui.confirmed(`Scope: ${style.bold(item.label)}`);
        },
      });
    }

    if (selectedAgent.id === 'all') {
      for (const [key, cfg] of Object.entries(agentConfigs)) {
        if (cfg.isDetected) {
          const useGlobal = key === 'cursor' ? false : isGlobal;
          targetDestinations.push({
            name: cfg.name,
            path: useGlobal ? cfg.globalPath : cfg.localPath,
            isCursor: !!cfg.isCursorRule,
          });
        }
      }
      if (targetDestinations.length === 0) {
        targetDestinations.push({ name: 'Claude Code', path: agentConfigs.claude.globalPath, isCursor: false });
        targetDestinations.push({ name: 'Antigravity', path: agentConfigs.antigravity.globalPath, isCursor: false });
      }
    } else {
      const cfg = agentConfigs[selectedAgent.id];
      targetDestinations.push({
        name: cfg.name,
        path: isGlobal ? cfg.globalPath : cfg.localPath,
        isCursor: !!cfg.isCursorRule,
      });
    }
  }

  // 3. EXECUTE INSTALLATION
  ui.step('Installing skills...');
  let failures = 0;
  for (const dest of targetDestinations) {
    ui.item(`${style.dim('→')} Installing for ${style.bold(dest.name)} at ${style.dim(dest.path)}`);
    for (const skill of selectedSkills) {
      try {
        const res = installSkill(skill, dest.path, flagSymlink, dest.isCursor);
        const detail = res.isCursorRule ? '(rule created)' : res.isSymlink ? '(symlinked)' : '(copied)';
        ui.item(`${style.green('✓')} ${style.bold(skill.name)} ${style.dim(detail)}`);
      } catch (err) {
        failures++;
        ui.item(`${style.yellow('✗')} Failed to install ${skill.name}: ${err.message}`);
      }
    }
  }
  ui.bar();

  const oldCopies = findMergedSkill([...targetDestinations.map((d) => d.path), ...Object.values(agentConfigs).flatMap((c) => [c.globalPath, c.fallbackPath, c.localPath])]);
  if (oldCopies.length > 0) {
    ui.step(`${style.yellow('⚠')} ${MERGED_SKILL} is now part of figma-to-code`);
    ui.item('figma-to-code also builds from .specs/*.json, offline. The old copies no longer get updates and compete with it:');
    for (const copy of oldCopies) ui.item(`  ${copy}`);
    // Only where the replacement is installed, and only when somebody is answering the prompts.
    const replaced = oldCopies.filter((copy) => fs.existsSync(copy.replace(/figma-node-builder(\.mdc)?$/, 'figma-to-code$1')));
    ui.cancel = () => ui.item('The skills are installed. The old copies were kept.\n');
    const answered = !flagSkill || !(flagDest || flagAgent);
    const remove =
      answered && replaced.length > 0 &&
      (await selectPrompt({
        title: `Delete the ${replaced.length} old cop${replaced.length === 1 ? 'y' : 'ies'} that figma-to-code already replaces?`,
        items: [
          { label: 'Keep', hint: '- agents may keep using the old skill instead of the new one', value: false },
          { label: 'Delete', hint: '- also deletes any change you made inside them', value: true },
        ],
      }));
    const left = new Set(oldCopies);
    for (const copy of remove ? replaced : []) {
      try {
        fs.rmSync(copy, { recursive: true });
        left.delete(copy);
        ui.item(`${style.green('✓')} Deleted ${copy}`);
      } catch (err) {
        ui.item(`${style.yellow('✗')} Could not delete ${copy}: ${err.message}`);
      }
    }
    if (left.size > 0) ui.item('Install figma-to-code for each agent that still has an old copy, then delete that copy.');
    ui.bar();
  }

  // 4. ENVIRONMENT CHECK
  ui.step('Environment check:');
  const tokenStatus = checkFigmaToken();
  if (tokenStatus.found) {
    ui.item(`${style.green('✓')} ${style.bold('FIGMA_ACCESS_TOKEN')} detected via ${tokenStatus.source}`);
  } else {
    ui.item(`${style.yellow('⚠')} ${style.bold('FIGMA_ACCESS_TOKEN')} not detected.`);
    ui.item(`${style.dim('To scrape designs from Figma, set your token:')}`);
    if (process.platform === 'win32') {
      ui.item(`${style.cyan('[Environment]::SetEnvironmentVariable("FIGMA_ACCESS_TOKEN", "figd_your_token_here", "User")')}`);
      ui.item(`${style.dim('or in PowerShell ($PROFILE): $env:FIGMA_ACCESS_TOKEN="figd_your_token_here"')}`);
    } else {
      ui.item(`${style.cyan('export FIGMA_ACCESS_TOKEN="figd_your_token_here"')}`);
    }
    ui.item(`${style.dim('or add it to your project\'s .env file.')}`);
  }
  ui.bar();

  if (failures > 0) {
    const total = selectedSkills.length * targetDestinations.length;
    console.error(style.red(`✗ ${failures} of ${total} installs failed; see the messages above.`));
  } else {
    ui.done('Done! Skills are installed and ready to use.');
  }

  if (nonTTYInterface) {
    try {
      nonTTYInterface.close();
    } catch (_) {}
  }
  try {
    process.stdin.pause();
  } catch (_) {}
  process.exit(failures > 0 ? 1 : 0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('\nFatal error:', err.message);
    process.exit(1);
  });
}

module.exports = {
  selectPrompt,
  parseFrontmatterField,
  rewriteRelativeLinksForCursor,
  getAvailableSkills,
  getAgentConfigs,
  checkFigmaToken,
  installSkill,
  main,
};
