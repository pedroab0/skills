const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, spawnSync } = require('child_process');
// The installer reads these. A test must not see, or write to, the folders of whoever runs it.
const testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-test-home-'));
process.env.HOME = process.env.USERPROFILE = testHome;
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'KIRO_HOME', 'OPENCODE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'FIGMA_ACCESS_TOKEN', 'FIGMA_TOKEN']) delete process.env[name];
process.on('exit', () => fs.rmSync(testHome, { recursive: true, force: true }));

const {
  getAvailableSkills,
  getAgentConfigs,
  checkFigmaToken,
  installSkill,
  parseFrontmatterField,
  rewriteRelativeLinksForCursor,
} = require('../bin/cli.js');

console.log('--- Running CLI & Installer Unit Tests ---');

// 1. Skill Discovery & Frontmatter Parsing
const skills = getAvailableSkills();
assert.strictEqual(skills.length, 4, 'Should discover exactly 4 skills');
const skillNames = skills.map((s) => s.name).sort();
assert.deepStrictEqual(skillNames, ['figma-extractor', 'figma-to-code', 'figma-to-spec', 'generate-meta-repo']);

assert.strictEqual(
  parseFrontmatterField("---\nname: test\ndescription: 'Simple text with ''nested'' quotes'\n---\nBody", 'description'),
  "Simple text with 'nested' quotes",
);
assert.strictEqual(
  parseFrontmatterField('---\nname: test\ndescription: "Double \\"quoted\\" text"\n---\nBody', 'description'),
  'Double "quoted" text',
);
assert.strictEqual(
  parseFrontmatterField('---\nname: test\ndescription: Plain text\n---\nBody', 'description'),
  'Plain text',
);
console.log('  ✓ getAvailableSkills & parseFrontmatterField: discovers skills and robustly parses frontmatter');

// 2. Agent Configs
const configs = getAgentConfigs('/mock/project');
process.env.CLAUDE_CONFIG_DIR = '~/.claude-custom';
const tildeClaudeConfigs = getAgentConfigs('/mock/project');
process.env.OPENCODE_CONFIG_DIR = '~/.opencode-custom';
const tildeOpencodeConfigs = getAgentConfigs('/mock/project');
delete process.env.CLAUDE_CONFIG_DIR;
delete process.env.OPENCODE_CONFIG_DIR;
assert.ok(configs.claude, 'claude config exists');
assert.strictEqual(configs.claude.name, 'Claude Code');
assert.ok(configs.claude.globalPath.endsWith(path.join('.claude', 'skills')));
assert.ok(configs.claude.localPath.endsWith(path.join('.claude', 'skills')));
assert.strictEqual(
  tildeClaudeConfigs.claude.globalPath,
  path.join(os.homedir(), '.claude-custom', 'skills'),
  'CLAUDE_CONFIG_DIR should expand leading ~',
);
assert.ok(configs.antigravity, 'antigravity config exists');
assert.ok(configs.antigravity.globalPath.includes(path.join('.gemini', 'config', 'skills')));
assert.ok(configs.antigravity.localPath.endsWith(path.join('.agents', 'skills')), 'Antigravity ignores .gemini/skills');
assert.ok(configs.cursor, 'cursor config exists');
assert.ok(configs.kiro, 'kiro config exists');
assert.ok(configs.kiro.globalPath.endsWith(path.join('.kiro', 'skills')));
assert.ok(configs.kiro.localPath.endsWith(path.join('.kiro', 'skills')));
assert.ok(configs.opencode, 'opencode config exists');
assert.strictEqual(configs.opencode.name, 'OpenCode');
assert.ok(configs.opencode.globalPath.endsWith(path.join('.config', 'opencode', 'skills')));
assert.ok(configs.opencode.localPath.endsWith(path.join('.opencode', 'skills')));
assert.strictEqual(
  tildeOpencodeConfigs.opencode.globalPath,
  path.join(os.homedir(), '.opencode-custom', 'skills'),
  'OPENCODE_CONFIG_DIR should expand leading ~',
);
assert.ok(configs.codex, 'codex config exists');
assert.strictEqual(configs.codex.name, 'OpenAI Codex');
assert.ok(configs.codex.globalPath.endsWith(path.join('.codex', 'skills')));
assert.ok(configs.codex.localPath.endsWith(path.join('.agents', 'skills')));
assert.strictEqual(configs.cursor.isCursorRule, true);
console.log('  ✓ getAgentConfigs: returns expected configurations');

// 3. installSkill - standard agent copy
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-test-'));
try {
  const figmaExtractor = skills.find((s) => s.name === 'figma-extractor');
  const res = installSkill(figmaExtractor, tmpDir, false, false);
  assert.ok(fs.existsSync(path.join(tmpDir, 'figma-extractor', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(tmpDir, 'figma-extractor', 'scripts', 'fetch_figma.js')));
  assert.ok(!fs.existsSync(path.join(tmpDir, 'figma-extractor', 'demo')), 'Should exclude demo/ folder');
  assert.ok(!fs.existsSync(path.join(tmpDir, 'figma-extractor', 'scripts', 'test_fetch_figma.js')), 'Should exclude unit test files');
  assert.ok(!fs.existsSync(path.join(tmpDir, 'figma-extractor', 'figma-plugin', 'assets')), 'Should exclude heavy plugin marketing assets');
  assert.strictEqual(res.isSymlink, false);
  console.log('  ✓ installSkill: copies lean skill directory without demo, tests, or marketing assets');

  // 4. installSkill - Cursor .mdc rule creation (no duplicate frontmatter, alwaysApply: false, rewritten relative links)
  const cursorProjectDir = path.join(tmpDir, 'cursor-project');
  const cursorRulesDir = path.join(cursorProjectDir, '.cursor', 'rules');
  const cursorSkillsDir = path.join(cursorProjectDir, '.cursor', 'skills', 'figma-extractor');
  const cursorRes = installSkill(figmaExtractor, cursorRulesDir, false, true);
  assert.strictEqual(cursorRes.isCursorRule, true);
  assert.ok(fs.existsSync(path.join(cursorRulesDir, 'figma-extractor.mdc')));
  assert.ok(fs.existsSync(path.join(cursorSkillsDir, 'scripts', 'fetch_figma.js')));
  assert.ok(fs.existsSync(path.join(cursorSkillsDir, 'REFERENCE.md')), 'REFERENCE.md should be copied to cursor skills directory');

  const mdcContent = fs.readFileSync(path.join(cursorRulesDir, 'figma-extractor.mdc'), 'utf8');
  assert.ok(mdcContent.startsWith('---\ndescription:'));
  assert.ok(mdcContent.includes(`description: ${JSON.stringify(figmaExtractor.description)}`));
  assert.ok(mdcContent.includes('alwaysApply: false'), 'Should use agent-requested alwaysApply: false');
  assert.ok(!mdcContent.includes('globs: *'), 'Should not use eager globs: *');
  assert.ok(!mdcContent.includes('name: figma-extractor'), 'Inner SKILL.md frontmatter should be stripped');
  assert.ok(
    mdcContent.includes('](../skills/figma-extractor/REFERENCE.md)'),
    'Relative markdown links to skill files should be rewritten for Cursor rule location',
  );

  // Verify --agent cursor without --global defaults to workspace-local .cursor/rules
  const cursorFlagProject = path.join(tmpDir, 'cursor-flag-project');
  fs.mkdirSync(cursorFlagProject, { recursive: true });
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent cursor --skill figma-to-code`, {
    cwd: cursorFlagProject,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(cursorFlagProject, '.cursor', 'rules', 'figma-to-code.mdc')));
  assert.ok(fs.existsSync(path.join(cursorFlagProject, '.cursor', 'skills', 'figma-to-code', 'scripts', 'fetch_figma.js')));
  console.log('  ✓ installSkill & --agent cursor: creates clean .mdc rule in workspace .cursor/rules');

  // 5. CLI invocation --list
  const listOutput = execSync('node ./bin/cli.js --list', { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.ok(listOutput.includes('figma-extractor'));
  assert.ok(listOutput.includes('figma-to-spec'));
  assert.ok(!listOutput.includes('figma-node-builder'), 'merged into figma-to-code');
  assert.ok(listOutput.includes('figma-to-code'));
  assert.ok(listOutput.includes('generate-meta-repo'));
  console.log('  ✓ cli --list: lists all available skills');

  // 6. CLI non-TTY interactive selection preset 1 (All skills on Enter)
  const destDir1 = path.join(tmpDir, 'dest-1');
  execSync(`node ./bin/cli.js --dest "${destDir1}"`, { cwd: path.resolve(__dirname, '..'), input: '\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir1, 'figma-to-code')));
  assert.ok(fs.existsSync(path.join(destDir1, 'figma-extractor')));
  assert.ok(fs.existsSync(path.join(destDir1, 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(destDir1, 'figma-to-spec', 'scripts', 'analyze_spec.js')));
  assert.ok(fs.existsSync(path.join(destDir1, 'figma-to-spec', 'scripts', 'fetch_figma.js')));
  assert.ok(
    !fs.existsSync(path.join(destDir1, 'figma-to-spec', 'scripts', 'test_analyze_spec.js')),
    'Should exclude unit test files inside figma-to-spec',
  );
  assert.ok(fs.existsSync(path.join(destDir1, 'generate-meta-repo')));
  assert.ok(
    !fs.existsSync(path.join(destDir1, 'generate-meta-repo', '.specs')),
    'Should exclude .specs/ directory inside generate-meta-repo',
  );
  console.log('  ✓ cli preset 1: [Enter] installs all skills (excluding .specs/ and test files)');

  // 7. CLI non-TTY interactive selection preset 2 (SDD Suite)
  const destDir2 = path.join(tmpDir, 'dest-2');
  execSync(`node ./bin/cli.js --dest "${destDir2}"`, { cwd: path.resolve(__dirname, '..'), input: '2\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir2, 'figma-extractor')));
  assert.ok(fs.existsSync(path.join(destDir2, 'figma-to-spec')));
  assert.ok(fs.existsSync(path.join(destDir2, 'figma-to-code')));
  assert.ok(!fs.existsSync(path.join(destDir2, 'generate-meta-repo')));
  console.log('  ✓ cli preset 2: [2] installs SDD suite (figma-extractor + figma-to-spec + figma-to-code)');

  // 8. CLI non-TTY interactive selection preset 3 (figma-to-code only)
  const destDir3 = path.join(tmpDir, 'dest-3');
  execSync(`node ./bin/cli.js --dest "${destDir3}"`, { cwd: path.resolve(__dirname, '..'), input: '3\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir3, 'figma-to-code')));
  assert.ok(!fs.existsSync(path.join(destDir3, 'figma-extractor')));
  assert.ok(!fs.existsSync(path.join(destDir3, 'figma-to-spec')));
  console.log('  ✓ cli preset 3: [3] installs figma-to-code only');

  // 9. CLI non-TTY interactive selection preset 4 (figma-extractor only)
  const destDir4 = path.join(tmpDir, 'dest-4');
  execSync(`node ./bin/cli.js --dest "${destDir4}"`, { cwd: path.resolve(__dirname, '..'), input: '4\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir4, 'figma-extractor')));
  assert.ok(!fs.existsSync(path.join(destDir4, 'figma-to-code')));
  assert.ok(!fs.existsSync(path.join(destDir4, 'figma-to-spec')));
  console.log('  ✓ cli preset 4: [4] installs figma-extractor only');

  // 9b. CLI non-TTY interactive selection preset 5 (figma-to-spec only)
  const destDir5Spec = path.join(tmpDir, 'dest-5-spec');
  execSync(`node ./bin/cli.js --dest "${destDir5Spec}"`, { cwd: path.resolve(__dirname, '..'), input: '5\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir5Spec, 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(destDir5Spec, 'figma-to-spec', 'REFERENCE.md')));
  assert.ok(!fs.existsSync(path.join(destDir5Spec, 'figma-extractor')));
  console.log('  ✓ cli preset 5: [5] installs figma-to-spec only');

  // 10. CLI non-TTY interactive selection preset 6 (generate-meta-repo only)
  const destDir6 = path.join(tmpDir, 'dest-6');
  execSync(`node ./bin/cli.js --dest "${destDir6}"`, { cwd: path.resolve(__dirname, '..'), input: '6\n', encoding: 'utf8' });
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'blueprint.md')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'Makefile')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'reference.md')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'scripts', 'copy_templates.js')));
  assert.ok(!fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'scripts', 'test_copy_templates.js')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'scripts', 'bootstrap.mjs')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'scripts', 'run.mjs')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'scripts', 'install-cli.mjs')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'scripts', 'check-manifest.mjs')));
  assert.ok(fs.existsSync(path.join(destDir6, 'generate-meta-repo', 'templates', 'meta-repo.yml')));
  assert.ok(!fs.existsSync(path.join(destDir6, 'generate-meta-repo', '.specs')));
  assert.ok(!fs.existsSync(path.join(destDir6, 'figma-to-code')));
  console.log('  ✓ cli preset 6: [6] installs generate-meta-repo only');

  // 11. CLI cancellation via 'q'
  const cancelOutput = execSync('node ./bin/cli.js', { cwd: path.resolve(__dirname, '..'), input: 'q\n', encoding: 'utf8' });
  assert.ok(cancelOutput.includes('Installation cancelled'));
  console.log('  ✓ cli cancellation: exits cleanly when user inputs cancel command');

  // 11b. CLI agent selection prompt defaults to "All detected agents" as option 1
  const agentPromptOutput = execSync('node ./bin/cli.js --skill figma-to-code', {
    cwd: path.resolve(__dirname, '..'),
    input: '\nq\n',
    encoding: 'utf8',
  });
  assert.ok(
    agentPromptOutput.includes('1. All detected agents'),
    'Expected "All detected agents" to be the first agent option',
  );
  assert.ok(
    agentPromptOutput.includes('default: 1'),
    'Expected agent prompt default choice to be 1',
  );
  assert.ok(
    agentPromptOutput.includes('Target agent: All detected agents'),
    'Expected [Enter] at agent prompt to select "All detected agents"',
  );
  console.log('  ✓ cli agent prompt: "All detected agents" is first and selected by default');

  // 12. checkFigmaToken: Windows PowerShell profile (UTF-16LE + UTF-8) & commented-out exclusion
  const mockHome = path.join(tmpDir, 'mock-win-home');
  const mockCwd = path.join(tmpDir, 'mock-win-cwd');
  const psProfileDir = path.join(mockHome, 'Documents', 'PowerShell');
  fs.mkdirSync(psProfileDir, { recursive: true });
  fs.mkdirSync(mockCwd, { recursive: true });
  const psProfilePath = path.join(psProfileDir, 'Microsoft.PowerShell_profile.ps1');

  // Commented-out token should NOT report found
  fs.writeFileSync(psProfilePath, '# $env:FIGMA_ACCESS_TOKEN="commented_out"\r\n', 'utf8');
  assert.strictEqual(checkFigmaToken({ cwd: mockCwd, home: mockHome, ignoreProcessEnv: true }).found, false);

  // UTF-16LE BOM PowerShell profile should report found
  const utf16Ps = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('$env:FIGMA_ACCESS_TOKEN="figd_win_token"\r\n', 'utf16le'),
  ]);
  fs.writeFileSync(psProfilePath, utf16Ps);
  // A line without a value, as in a fresh copy of .env.example, is not a token
  fs.writeFileSync(path.join(mockCwd, '.env'), 'FIGMA_ACCESS_TOKEN=\nFIGMA_TOKEN="" # fill in\n');
  assert.strictEqual(checkFigmaToken({ cwd: mockCwd, home: path.join(mockHome, 'empty'), ignoreProcessEnv: true }).found, false);
  fs.writeFileSync(path.join(mockCwd, '.env'), 'export FIGMA_ACCESS_TOKEN="figd_x"\n');
  assert.strictEqual(checkFigmaToken({ cwd: mockCwd, home: path.join(mockHome, 'empty'), ignoreProcessEnv: true }).source, '.env');
  fs.unlinkSync(path.join(mockCwd, '.env'));

  const psStatus = checkFigmaToken({ cwd: mockCwd, home: mockHome, ignoreProcessEnv: true });
  assert.strictEqual(psStatus.found, true);
  assert.strictEqual(psStatus.source, 'Microsoft.PowerShell_profile.ps1');
  console.log('  ✓ checkFigmaToken: detects PowerShell profile (UTF-16LE) and ignores commented tokens');

  // 13. Kiro IDE & CLI support (--agent kiro / kiro-cli / kiro-ide + KIRO_HOME)
  const kiroProjectDir = path.join(tmpDir, 'kiro-project');
  const kiroCustomHome = path.join(tmpDir, 'custom-kiro-home');
  fs.mkdirSync(kiroProjectDir, { recursive: true });

  // Local workspace install via --agent kiro-ide --local
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent kiro-ide --skill sdd --local`, {
    cwd: kiroProjectDir,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(kiroProjectDir, '.kiro', 'skills', 'figma-extractor', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(kiroProjectDir, '.kiro', 'skills', 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(kiroProjectDir, '.kiro', 'skills', 'figma-to-code', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(kiroProjectDir, '.kiro', 'skills', 'generate-meta-repo')));

  // Cursor rule install for figma-to-spec
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent cursor --skill figma-to-spec`, {
    cwd: cursorFlagProject,
    encoding: 'utf8',
  });
  const toSpecMdc = fs.readFileSync(path.join(cursorFlagProject, '.cursor', 'rules', 'figma-to-spec.mdc'), 'utf8');
  assert.ok(toSpecMdc.includes('alwaysApply: false'));
  assert.ok(toSpecMdc.includes('](../skills/figma-to-spec/REFERENCE.md)'));
  assert.ok(fs.existsSync(path.join(cursorFlagProject, '.cursor', 'skills', 'figma-to-spec', 'scripts', 'analyze_spec.js')));

  // Global install honoring KIRO_HOME via --agent kiro-cli --global
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent kiro-cli --skill figma-to-code --global`, {
    cwd: kiroProjectDir,
    env: { ...process.env, KIRO_HOME: kiroCustomHome },
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(kiroCustomHome, 'skills', 'figma-to-code', 'SKILL.md')));
  console.log('  ✓ Kiro IDE & CLI: installs SDD suite (3 skills) into .kiro/skills (local) and $KIRO_HOME/skills (global)');

  // 14. OpenAI Codex support (--agent codex / codex-cli + CODEX_HOME)
  const codexProjectDir = path.join(tmpDir, 'codex-project');
  const codexCustomHome = path.join(tmpDir, 'custom-codex-home');
  fs.mkdirSync(codexProjectDir, { recursive: true });

  // Local workspace install via --agent codex --skill sdd --local
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent codex --skill sdd --local`, {
    cwd: codexProjectDir,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(codexProjectDir, '.agents', 'skills', 'figma-extractor', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(codexProjectDir, '.agents', 'skills', 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(codexProjectDir, '.agents', 'skills', 'figma-to-code', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(codexProjectDir, '.agents', 'skills', 'generate-meta-repo')));

  // Global install honoring CODEX_HOME via --agent codex-cli --skill figma-to-code --global
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent codex-cli --skill figma-to-code --global`, {
    cwd: codexProjectDir,
    env: { ...process.env, CODEX_HOME: codexCustomHome },
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(codexCustomHome, 'skills', 'figma-to-code', 'SKILL.md')));
  console.log('  ✓ OpenAI Codex: installs SDD suite (3 skills) into .agents/skills (local) and $CODEX_HOME/skills (global)');

  // 15. Claude Code support (--agent claude / claude-code + CLAUDE_CONFIG_DIR)
  const claudeProjectDir = path.join(tmpDir, 'claude-project');
  const claudeCustomHome = path.join(tmpDir, 'custom-claude-home');
  fs.mkdirSync(claudeProjectDir, { recursive: true });

  // Local workspace install via --agent claude --skill sdd --local
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent claude --skill sdd --local`, {
    cwd: claudeProjectDir,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(claudeProjectDir, '.claude', 'skills', 'figma-extractor', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(claudeProjectDir, '.claude', 'skills', 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(claudeProjectDir, '.claude', 'skills', 'figma-to-code', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(claudeProjectDir, '.claude', 'skills', 'generate-meta-repo')));

  // Verify local .claude detection even when CLAUDE_CONFIG_DIR points to a non-existent dir
  const prevClaudeEnv = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = path.join(tmpDir, 'non-existent-claude-home');
    assert.strictEqual(
      getAgentConfigs(claudeProjectDir).claude.isDetected,
      true,
      'claude should be detected when local .claude directory exists',
    );
  } finally {
    if (prevClaudeEnv !== undefined) process.env.CLAUDE_CONFIG_DIR = prevClaudeEnv;
    else delete process.env.CLAUDE_CONFIG_DIR;
  }

  // Global install honoring CLAUDE_CONFIG_DIR via --agent claude-code --skill figma-to-code --global
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent claude-code --skill figma-to-code --global`, {
    cwd: claudeProjectDir,
    env: { ...process.env, CLAUDE_CONFIG_DIR: claudeCustomHome },
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(claudeCustomHome, 'skills', 'figma-to-code', 'SKILL.md')));
  console.log('  ✓ Claude Code: installs SDD suite (3 skills) into .claude/skills (local) and $CLAUDE_CONFIG_DIR/skills (global)');

  // 16. OpenCode support (--agent opencode / opencode-cli + OPENCODE_CONFIG_DIR / XDG_CONFIG_HOME)
  const opencodeProjectDir = path.join(tmpDir, 'opencode-project');
  const opencodeCustomHome = path.join(tmpDir, 'custom-opencode-home');
  const opencodeXdgHome = path.join(tmpDir, 'custom-xdg-config');
  fs.mkdirSync(opencodeProjectDir, { recursive: true });

  // Local workspace install via --agent opencode --skill sdd --local
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent opencode --skill sdd --local`, {
    cwd: opencodeProjectDir,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(opencodeProjectDir, '.opencode', 'skills', 'figma-extractor', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(opencodeProjectDir, '.opencode', 'skills', 'figma-to-spec', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(opencodeProjectDir, '.opencode', 'skills', 'figma-to-code', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(opencodeProjectDir, '.opencode', 'skills', 'generate-meta-repo')));

  // Verify local .opencode detection even when OPENCODE_CONFIG_DIR points to a non-existent dir
  const prevOpencodeEnv = process.env.OPENCODE_CONFIG_DIR;
  try {
    process.env.OPENCODE_CONFIG_DIR = path.join(tmpDir, 'non-existent-opencode-home');
    assert.strictEqual(
      getAgentConfigs(opencodeProjectDir).opencode.isDetected,
      true,
      'opencode should be detected when local .opencode directory exists',
    );
  } finally {
    if (prevOpencodeEnv !== undefined) process.env.OPENCODE_CONFIG_DIR = prevOpencodeEnv;
    else delete process.env.OPENCODE_CONFIG_DIR;
  }

  // Global install honoring OPENCODE_CONFIG_DIR (taking priority over XDG_CONFIG_HOME)
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent opencode --skill figma-to-code --global`, {
    cwd: opencodeProjectDir,
    env: { ...process.env, OPENCODE_CONFIG_DIR: opencodeCustomHome, XDG_CONFIG_HOME: opencodeXdgHome },
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(opencodeCustomHome, 'skills', 'figma-to-code', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(opencodeXdgHome, 'opencode', 'skills', 'figma-to-code', 'SKILL.md')));

  // Global install falling back to XDG_CONFIG_HOME/opencode/skills when OPENCODE_CONFIG_DIR is unset
  const envWithoutOpencodeDir = { ...process.env, XDG_CONFIG_HOME: opencodeXdgHome };
  delete envWithoutOpencodeDir.OPENCODE_CONFIG_DIR;
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent opencode --skill figma-to-code --global`, {
    cwd: opencodeProjectDir,
    env: envWithoutOpencodeDir,
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(opencodeXdgHome, 'opencode', 'skills', 'figma-to-code', 'SKILL.md')));

  // Verify opencode-cli alias also resolves to opencode
  const opencodeCliAliasHome = path.join(tmpDir, 'custom-opencode-cli-home');
  execSync(`node "${path.resolve(__dirname, '..', 'bin', 'cli.js')}" --agent opencode-cli --skill figma-to-code --global`, {
    cwd: opencodeProjectDir,
    env: { ...process.env, OPENCODE_CONFIG_DIR: opencodeCliAliasHome },
    encoding: 'utf8',
  });
  assert.ok(fs.existsSync(path.join(opencodeCliAliasHome, 'skills', 'figma-to-code', 'SKILL.md')));
  console.log('  ✓ OpenCode: installs SDD suite (3 skills) into .opencode/skills (local) and $OPENCODE_CONFIG_DIR or $XDG_CONFIG_HOME/opencode/skills (global)');

  // 17. package.json bin collision guard (must not shadow `npx skills`)
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  assert.strictEqual(pkg.bin.skills, undefined, 'package.json bin must not declare "skills" (collides with npx skills)');
  assert.deepStrictEqual(
    pkg.bin,
    { 'pedroab0-skills': 'bin/cli.js' },
    'package.json bin should expose a single non-colliding "pedroab0-skills" entry',
  );
  console.log('  ✓ package.json bin: exposes single "pedroab0-skills" binary without shadowing "skills"');

  // 18. A clone installed onto itself. Runs on a copy: the bug this guards against deletes the source.
  const cloneDir = path.join(tmpDir, 'clone');
  const cloneSkill = path.join(cloneDir, 'figma-to-code');
  fs.mkdirSync(cloneDir);
  fs.cpSync(path.resolve(__dirname, '..', 'bin'), path.join(cloneDir, 'bin'), { recursive: true });
  fs.cpSync(path.resolve(__dirname, '..', 'figma-to-code'), cloneSkill, { recursive: true });
  // Every home is a temp directory, so a regression can never reach the real one.
  const sandboxHome = path.join(tmpDir, 'sandbox-home');
  fs.mkdirSync(path.join(sandboxHome, '.claude'), { recursive: true });
  const sandboxEnv = { ...process.env, HOME: sandboxHome, USERPROFILE: sandboxHome };
  for (const key of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'KIRO_HOME', 'XDG_CONFIG_HOME', 'OPENCODE_CONFIG_DIR']) {
    delete sandboxEnv[key];
  }
  const runClone = (cliArgs, options = {}) =>
    spawnSync(process.execPath, [path.join(cloneDir, 'bin', 'cli.js'), ...cliArgs], {
      cwd: cloneDir,
      env: sandboxEnv,
      input: '',
      encoding: 'utf8',
      ...options,
    });
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const linkedSkills = path.join(tmpDir, 'linked-skills');
  fs.symlinkSync(cloneDir, linkedSkills, linkType);
  const cursorOnClone = path.join(tmpDir, 'cursor-on-clone');
  fs.mkdirSync(path.join(cursorOnClone, '.cursor'), { recursive: true });
  fs.symlinkSync(cloneDir, path.join(cursorOnClone, '.cursor', 'skills'), linkType);
  for (const [label, cliArgs, options] of [
    ['--dest .', ['--skill', 'all', '--dest', '.']],
    ['--dest . --symlink', ['--skill', 'all', '--dest', '.', '--symlink']],
    ['--dest inside the skill', ['--skill', 'all', '--dest', './figma-to-code/scripts']],
    ['--dest symlinked to the clone', ['--skill', 'all', '--dest', linkedSkills]],
    ['Cursor skills symlinked to the clone', ['--skill', 'all', '--agent', 'cursor'], { cwd: cursorOnClone }],
  ]) {
    const res = runClone(cliArgs, options);
    assert.ok(fs.existsSync(path.join(cloneSkill, 'SKILL.md')), `${label}: the source skill must survive`);
    assert.ok(fs.lstatSync(cloneSkill).isDirectory(), `${label}: the source must not become a symlink`);
    assert.strictEqual(res.status, 1, `${label}: must exit 1`);
    assert.ok(!res.stdout.includes('Done!'), `${label}: must not report success`);
  }
  // The clone sits inside the folder the skill would replace
  const outerDir = path.join(tmpDir, 'outer');
  const nestedClone = path.join(outerDir, 'figma-to-code', 'clone');
  fs.cpSync(cloneDir, nestedClone, { recursive: true });
  const nested = spawnSync(process.execPath, [path.join(nestedClone, 'bin', 'cli.js'), '--skill', 'all', '--dest', outerDir], { env: sandboxEnv, encoding: 'utf8' });
  assert.strictEqual(nested.status, 1);
  assert.ok(fs.existsSync(path.join(nestedClone, 'figma-to-code', 'SKILL.md')), 'a clone inside the target must survive');
  console.log('  ✓ self-install: refuses to overwrite the source, directly or through a symlink');

  // 19. Reinstalling over a previous symlink replaces only the link
  const relinkDest = path.join(tmpDir, 'relink');
  assert.strictEqual(runClone(['--skill', 'all', '--dest', relinkDest, '--symlink']).status, 0);
  assert.strictEqual(fs.realpathSync(path.join(relinkDest, 'figma-to-code')), fs.realpathSync(cloneSkill), '--symlink must link to the source');
  assert.strictEqual(runClone(['--skill', 'all', '--dest', relinkDest]).status, 0);
  assert.ok(fs.lstatSync(path.join(relinkDest, 'figma-to-code')).isDirectory());
  assert.ok(fs.existsSync(path.join(cloneSkill, 'SKILL.md')));
  assert.deepStrictEqual(fs.readdirSync(relinkDest), ['figma-to-code'], 'no temporary directory may be left behind');
  // A copy that fails keeps the previous install
  assert.throws(() => installSkill({ name: 'figma-to-code', path: path.join(tmpDir, 'missing-source') }, relinkDest));
  assert.ok(fs.existsSync(path.join(relinkDest, 'figma-to-code', 'SKILL.md')), 'previous install must survive a failed copy');
  assert.deepStrictEqual(fs.readdirSync(relinkDest), ['figma-to-code']);
  console.log('  ✓ reinstall: replaces a symlink safely and keeps the previous install when the copy fails');

  // 20. Anything the installer does not understand installs nothing
  for (const cliArgs of [
    ['--agent=nope', '--skill', 'all'],
    ['--agnet', 'claude', '--skill', 'all'],
    ['--skill', 'all', '--dest', '--global'],
    ['--skill', 'all', '--agent'],
    ['--skill', 'all', '--agent', 'claude', '--global', '--local'],
    ['--skill', 'figma-to-code,typo', '--agent', 'claude'],
  ]) {
    const res = runClone(cliArgs);
    assert.strictEqual(res.status, 1, `"${cliArgs.join(' ')}" must exit 1, got ${res.status}`);
    assert.deepStrictEqual(fs.readdirSync(path.join(sandboxHome, '.claude')), [], `"${cliArgs.join(' ')}" must install nothing`);
  }
  assert.strictEqual(runClone(['--skill', 'all'], { input: 'nonsense\n' }).status, 1, 'an unknown answer must not pick the default');
  assert.deepStrictEqual(fs.readdirSync(path.join(sandboxHome, '.claude')), []);

  // Without input to answer the prompts, the defaults apply: every skill, every detected agent
  const defaultsHome = path.join(tmpDir, 'defaults-home');
  fs.mkdirSync(path.join(defaultsHome, '.claude'), { recursive: true });
  assert.strictEqual(runClone([], { env: { ...sandboxEnv, HOME: defaultsHome, USERPROFILE: defaultsHome } }).status, 0);
  assert.ok(fs.existsSync(path.join(defaultsHome, '.claude', 'skills', 'figma-to-code', 'SKILL.md')));
  assert.deepStrictEqual(fs.readdirSync(defaultsHome), ['.claude'], 'agents that are not detected must be left alone');

  // In a terminal, the menus answer to keys. Each menu that is drawn gets the next key.
  const keysPreload = path.join(tmpDir, 'keys.js');
  fs.writeFileSync(
    keysPreload,
    `const keys = JSON.parse(process.env.TEST_KEYS), stdin = new (require('stream').PassThrough)(), write = process.stdout.write;
let raw = false;
Object.assign(stdin, { isTTY: true, setRawMode: (on) => (raw = on) });
Object.defineProperty(process, 'stdin', { value: stdin });
process.stdout.write = function (text, ...rest) {
  if (String(text).includes(' to navigate')) setImmediate(() => stdin.write(keys.shift()));
  return write.call(this, text, ...rest);
};
process.on('exit', () => console.log(\`raw=\${raw} keys left=\${keys.length}\`));`,
  );
  const pressKeys = (project, ...keys) => {
    const cwd = path.join(tmpDir, project);
    fs.mkdirSync(cwd);
    const env = { ...sandboxEnv, TEST_KEYS: JSON.stringify(keys) };
    const res = spawnSync(process.execPath, ['-r', keysPreload, path.resolve(__dirname, '..', 'bin', 'cli.js')], { cwd, env, encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(res.status, 0, res.stdout + res.stderr);
    assert.ok(res.stdout.includes('raw=false keys left=0'), res.stdout);
    return fs.readdirSync(cwd, { recursive: true }).filter((f) => f.endsWith('SKILL.md'));
  };
  const [up, down, enter] = ['\x1b[A', '\x1b[B', '\r'];
  assert.deepStrictEqual(pressKeys('keys-one', down, 'j', enter, '2', up, enter), [path.join('.claude', 'skills', 'figma-to-code', 'SKILL.md')]);
  assert.deepStrictEqual(pressKeys('keys-quit', down, 'q'), []);
  assert.deepStrictEqual(pressKeys('keys-escape', '\x1b'), []);
  assert.deepStrictEqual(fs.readdirSync(path.join(sandboxHome, '.claude')), []);
  console.log('  ✓ menus: arrows, letters, numbers and Enter choose; q and Escape install nothing');

  // --flag=value works, and presets can be mixed with names
  const inlineDest = path.join(tmpDir, 'inline');
  execSync(`node ./bin/cli.js --skill=sdd,figma-to-spec "--dest=${inlineDest}"`, { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.deepStrictEqual(fs.readdirSync(inlineDest).sort(), ['figma-extractor', 'figma-to-code', 'figma-to-spec']);
  assert.strictEqual(runClone(['--agent=claude', '--skill=all']).status, 0);
  assert.deepStrictEqual(fs.readdirSync(sandboxHome), ['.claude'], '--agent=claude must install for Claude only');
  assert.ok(fs.existsSync(path.join(sandboxHome, '.claude', 'skills', 'figma-to-code', 'SKILL.md')));
  console.log('  ✓ arguments: rejects unknown flags, missing values, unknown skills and unknown answers');

  // 21. Installed inside a project with "type": "module" (every Vite app), the scripts must still run
  const esmProject = path.join(tmpDir, 'esm-project');
  fs.mkdirSync(esmProject);
  fs.writeFileSync(path.join(esmProject, 'package.json'), '{ "type": "module" }');
  const cliPath = path.resolve(__dirname, '..', 'bin', 'cli.js');
  assert.strictEqual(spawnSync(process.execPath, [cliPath, '--agent', 'claude', '--local', '--skill', 'all'], { cwd: esmProject, env: sandboxEnv }).status, 0);
  const installedSkills = path.join(esmProject, '.claude', 'skills');
  for (const skill of fs.readdirSync(installedSkills)) {
    const scripts = path.join(installedSkills, skill, 'scripts');
    for (const name of fs.readdirSync(scripts).filter((f) => f.endsWith('.js'))) {
      const res = spawnSync(process.execPath, [path.join(scripts, name), '--help'], { cwd: esmProject, encoding: 'utf8' });
      assert.strictEqual(res.status, 0, `${skill}/scripts/${name} must run in an ES module project: ${res.stderr}`);
    }
  }
  console.log('  ✓ ES module projects: every installed script runs');

  // 22. A failed install is reported as a failure
  const blockedDest = path.join(tmpDir, 'blocked');
  fs.writeFileSync(blockedDest, 'a file, not a directory');
  const blocked = runClone(['--skill', 'all', '--dest', blockedDest]);
  assert.strictEqual(blocked.status, 1);
  assert.ok(!blocked.stdout.includes('Done!'));
  assert.ok(blocked.stderr.includes('1 of 1 installs failed'));
  console.log('  ✓ failures: a failed install exits 1 without "Done!"');

  // 23. figma-node-builder became part of figma-to-code: old copies are named, and only deleted when the user says so
  const mergedHome = path.join(tmpDir, 'merged-home');
  const mergedProject = path.join(tmpDir, 'merged-project');
  const oldCopies = [
    path.join(mergedHome, '.claude', 'skills', 'figma-node-builder'),
    path.join(mergedProject, '.cursor', 'skills', 'figma-node-builder'),
    path.join(mergedProject, '.cursor', 'rules', 'figma-node-builder.mdc'),
  ];
  for (const dir of oldCopies.slice(0, 2)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'old');
  }
  fs.mkdirSync(path.dirname(oldCopies[2]), { recursive: true });
  fs.writeFileSync(oldCopies[2], 'old');
  const mergedOptions = { cwd: mergedProject, env: { ...sandboxEnv, HOME: mergedHome, USERPROFILE: mergedHome } };
  const migrated = runClone(['--skill', 'all', '--agent', 'claude'], mergedOptions);
  assert.strictEqual(migrated.status, 0, migrated.stderr);
  assert.ok(migrated.stdout.includes('figma-node-builder is now part of figma-to-code'), migrated.stdout);
  for (const copy of oldCopies) {
    assert.ok(migrated.stdout.includes(path.join(path.basename(path.dirname(path.dirname(copy))), path.basename(path.dirname(copy)), path.basename(copy))), `${copy} must be listed`);
    assert.ok(fs.existsSync(copy), `${copy} must not be deleted`);
  }
  // Somebody answering the prompts can delete them, but only where figma-to-code is installed. The default keeps them.
  const answer = (...answers) => runClone(['--skill', 'all'], { ...mergedOptions, input: answers.map((a) => `${a}\n`).join('') });
  assert.ok(answer('2', '1', '').stdout.includes('Delete the 1 old copy'), 'only the Claude copy has a replacement');
  assert.ok(oldCopies.every((copy) => fs.existsSync(copy)), 'the default answer must keep every copy');
  const cleaned = answer('2', '1', '2');
  assert.strictEqual(cleaned.status, 0, cleaned.stderr);
  assert.deepStrictEqual(oldCopies.map((copy) => fs.existsSync(copy)), [false, true, true], cleaned.stdout);
  assert.ok(fs.existsSync(path.join(mergedHome, '.claude', 'skills', 'figma-to-code', 'SKILL.md')));
  // A symlink install points at a folder that no longer exists
  fs.symlinkSync(path.join(tmpDir, 'gone'), path.join(relinkDest, 'figma-node-builder'), 'junction');
  assert.ok(runClone(['--skill', 'all', '--dest', relinkDest]).stdout.includes('is now part of'), 'a broken symlink is an old copy too');
  assert.ok(!runClone(['--skill', 'all', '--dest', path.join(tmpDir, 'fresh')]).stdout.includes('figma-node-builder'), 'nobody else sees the notice');
  const byOldName = runClone(['--skill', 'figma-node-builder', '--dest', path.join(tmpDir, 'by-old-name')]);
  assert.strictEqual(byOldName.status, 1);
  assert.ok(byOldName.stdout.includes('--skill figma-to-code'), byOldName.stdout);
  assert.ok(!fs.existsSync(path.join(tmpDir, 'by-old-name')));
  console.log('  ✓ migration: lists old figma-node-builder copies, deletes them only when asked, and refuses the old name');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\nResults: all CLI tests passed.\n');
