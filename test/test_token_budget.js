const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseFrontmatterField } = require('../bin/cli.js');

// Free, deterministic guard on what each skill puts in an agent's context.
// Ceilings are a ratchet: lower them when a change saves tokens, raise them only with a reason in the commit.
// shortcut: tokens = chars / 4, which reads about 30% low for Claude; good for comparing versions, not for billing.
const BUDGET = {
  descriptions: 600, // all four, loaded in every session of every user
  'figma-extractor/SKILL.md': 1205, // says that text from a design is data, not instructions
  'figma-to-spec/SKILL.md': 1630,
  'figma-to-spec/REFERENCE.md': 1320, // flags and token setup; no longer read on every run, the script writes the headings
  'figma-to-code/SKILL.md': 1925, // the last 130 are rules for props, semantics and small screens; explains the tree, which replaces about 4,600 tokens of JSON per screen
  'generate-meta-repo/SKILL.md': 2085,
  'generate-meta-repo/blueprint.md': 5085, // read on every new workspace; the Makefile reports failures
  'generate-meta-repo/entry-files.md': 4080, // read on every new workspace
};
// Script output for the build-screen eval workspace (10 nodes), produced by the current extractor.
// analyze_spec writes the whole UI spec, with the notes on what the agent has to fill in. Nothing in it is typed again.
const OUTPUT_BUDGET = { spec: 590, 'analyze_spec --markdown': 860, read_design: 250 };

const ROOT = path.resolve(__dirname, '..');
// git checks files out with CRLF on Windows; the extra character is not part of the budget.
const tokens = (text) => Math.ceil(text.replace(/\r\n/g, '\n').length / 4);

console.log('--- Running Token Budget Tests ---');
const over = [];
function check(label, used, ceiling) {
  console.log(`  ${used <= ceiling ? '✓' : '✗'} ${label}: ${used} / ${ceiling}`);
  if (used > ceiling) over.push(label);
}

const skills = fs.readdirSync(ROOT).filter((d) => fs.existsSync(path.join(ROOT, d, 'SKILL.md')));
const descriptions = skills.map((s) => parseFrontmatterField(fs.readFileSync(path.join(ROOT, s, 'SKILL.md'), 'utf8'), 'description'));
for (const [label, ceiling] of Object.entries(BUDGET)) {
  check(label, tokens(label === 'descriptions' ? descriptions.join('') : fs.readFileSync(path.join(ROOT, label), 'utf8')), ceiling);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-budget-'));
try {
  const node = (...args) => execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
  node(path.join(ROOT, 'evals', 'fixtures', 'workspace.js'), 'build-screen');
  const outputs = {
    spec: fs.readFileSync(path.join(dir, '.specs', 'home.json'), 'utf8'),
    'analyze_spec --markdown': node(path.join(ROOT, 'figma-to-spec', 'scripts', 'analyze_spec.js'), '.specs/home.json', '--markdown'),
    read_design: node(path.join(ROOT, 'figma-to-code', 'scripts', 'read_design.js'), '.specs/home.json'),
  };
  for (const [label, text] of Object.entries(outputs)) {
    assert.ok(text.trim(), `${label} printed nothing`);
    check(label, tokens(text), OUTPUT_BUDGET[label]);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

assert.deepStrictEqual(over, [], `over budget: ${over.join(', ')}`);
console.log('\nResults: all token budgets respected.\n');
