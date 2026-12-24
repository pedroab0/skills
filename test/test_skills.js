// Enforces the authoring rules of AGENTS.md. The size of each file is in test_token_budget.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');
const { execFileSync } = require('child_process');
const { getAvailableSkills, parseFrontmatterField } = require('../bin/cli.js');

console.log('--- Running Agent Skills Best-Practices Linter & Parity Tests ---');

const ROOT_DIR = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT_DIR, ...parts), 'utf8').replace(/\r\n/g, '\n');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT_DIR, encoding: 'utf8' }).split('\0').filter((f) => f && fs.existsSync(path.join(ROOT_DIR, f)));
const pkg = JSON.parse(read('package.json'));
const SKILLS = [...new Set(tracked.filter((f) => f.endsWith('/SKILL.md')).map((f) => f.split('/')[0]))];

// Third person singular. Any "-s" word would pass a pattern ("This", "Always"), so a new verb is added here.
const VERBS = ['Analyzes', 'Audits', 'Builds', 'Converts', 'Creates', 'Extracts', 'Generates', 'Reviews', 'Scaffolds', 'Writes'];
// Skills that document their flags somewhere other than REFERENCE.md
const FLAG_DOCS = { 'generate-meta-repo': 'blueprint.md' };

const headingId = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
const withoutCode = (md) => md.replace(/^```[^]*?^```/gm, '');
const headingIds = (md) => (withoutCode(md).match(/^#+ .*/gm) || []).map((h) => headingId(h.replace(/^#+ /, '')));
const flagsIn = (text) => text.match(/(?<![\w-])--?[a-zA-Z][a-z0-9-]*/g) || [];

function helpFlags(script) {
  const help = execFileSync(process.execPath, [path.join(ROOT_DIR, script), '--help'], { encoding: 'utf8' });
  const flags = (help.match(/^ +--?[a-zA-Z][^\n]*/gm) || []).flatMap((line) => flagsIn(line.trim().split(/\s{2,}/)[0]));
  assert.ok(flags.length > 0, `${script} --help lists no options`);
  return new Set(flags);
}

const discovered = getAvailableSkills();
assert.deepStrictEqual(discovered.map((s) => s.name).sort(), [...SKILLS].sort(), 'the installer must find every skill');
const plugin = JSON.parse(read('.claude-plugin', 'plugin.json'));
assert.deepStrictEqual([...plugin.skills].sort(), SKILLS.map((s) => `./${s}`).sort(), 'the evals must load every skill');

for (const skill of SKILLS) {
  const skillMd = read(skill, 'SKILL.md');
  const frontmatter = skillMd.match(/^---\n([^]*?)\n---\n([^]*)$/);
  assert.ok(frontmatter, `${skill}/SKILL.md must start with YAML frontmatter`);
  const body = frontmatter[2];
  const name = parseFrontmatterField(skillMd, 'name');
  const description = parseFrontmatterField(skillMd, 'description');

  // 1. Name
  assert.strictEqual(name, skill, `the name in ${skill}/SKILL.md must be the folder's`);
  assert.match(name, /^[a-z0-9-]{1,64}$/);
  assert.doesNotMatch(name, /anthropic|claude/);
  assert.ok(pkg.files.includes(skill), `${skill} is missing from "files" in package.json, so npm would not publish it`);

  // 2. Description
  assert.ok(description && description.length <= 1024, `${skill}: the description must have 1 to 1024 characters`);
  assert.strictEqual(discovered.find((s) => s.name === skill).description, description);
  assert.doesNotMatch(description, /<[^>]+>/, `${skill}: no XML or HTML tags in the description`);
  assert.doesNotMatch(description, /\b(I|me|my|we|our|you|your)\b/i, `${skill}: the description must be in the third person`);
  assert.ok(VERBS.includes(description.match(/^\w*/)[0]), `${skill}: the description must start with one of: ${VERBS.join(', ')}`);
  assert.match(description, /\bUse when(ever)? the user\b/, `${skill}: the description must say when to use the skill`);
  for (const line of frontmatter[1].split('\n')) {
    assert.ok(/^[\w-]+: *['"]/.test(line) || !/: .*(: | #)/.test(line), `${skill}: quote the value, YAML reads ": " and " #" as syntax: ${line}`);
  }

  // 3. SKILL.md size and the documents next to it
  const bodyLines = body.split('\n').length;
  assert.ok(bodyLines <= 110, `${skill}/SKILL.md has ${bodyLines} lines; move details to a reference file (limit: 110)`);
  const documents = tracked.filter((f) => f.startsWith(`${skill}/`) && f.endsWith('.md'));
  for (const file of documents) {
    const md = read(file);
    for (const [, target] of withoutCode(md).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const [relative, anchor] = target.split('#');
      const linked = path.posix.join(path.posix.dirname(file), relative);
      if (!file.endsWith('README.md')) assert.doesNotMatch(relative, /\//, `${file}: "${target}" must be in the skill folder, one level deep`);
      assert.ok(!relative || fs.existsSync(path.join(ROOT_DIR, linked)), `${file}: "${target}" does not exist`);
      if (anchor) assert.ok(headingIds(relative ? read(linked) : md).includes(anchor), `${file}: no heading for "${target}"`);
    }
    for (const [, script] of md.matchAll(/<skill-dir>\/([\w./-]+)/g)) {
      const at = [skill, ''].some((dir) => fs.existsSync(path.join(ROOT_DIR, dir, script)));
      assert.ok(at, `${file}: <skill-dir>/${script} does not exist`);
    }
    assert.doesNotMatch(md, /node <skill-dir>/, `${file}: put the script path in double quotes`);
    assert.doesNotMatch(md, /(scripts|references?)\\/, `${file}: use forward slashes in paths`);
    if (!/(README|SKILL)\.md$/.test(file) && md.split('\n').length > 100) {
      assert.match(md, /^## Contents$/m, `${file} has more than 100 lines and needs a "## Contents"`);
    }
  }

  // 4. Scripts: Node.js built-ins only, and the same flags in --help and in the documentation
  const scripts = tracked.filter((f) => f.startsWith(`${skill}/`) && /\.(js|mjs)$/.test(f));
  for (const file of scripts) {
    for (const [, id] of read(file).matchAll(/(?:\brequire\(|\bimport\(|^import (?:[^'"\n]* from )?)['"]([^'"]+)['"]/gm)) {
      assert.ok(id.startsWith('.') || builtinModules.includes(id.replace(/^node:/, '')), `${file}: "${id}" is not a Node.js built-in`);
    }
  }
  const documented = read(skill, FLAG_DOCS[skill] || 'REFERENCE.md');
  // The flag columns of the option tables, or every code span where there is no table
  const rows = (documented.match(/^\| `-.*/gm) || []).map((row) => flagsIn(row.split(/(?<!\\)\|/).slice(1, 3).join(' ')));
  const mentioned = rows.length > 0 ? rows.flat() : (documented.match(/`[^`\n]+`/g) || []).flatMap(flagsIn);
  const commands = scripts.filter((f) => /^[\w-]+\/scripts\/(?!test_)\w+\.js$/.test(f));
  const inHelp = new Set();
  for (const script of commands) {
    for (const flag of helpFlags(script)) {
      inHelp.add(flag);
      assert.ok(mentioned.includes(flag), `${script}: "${flag}" is in --help but not in the documentation`);
    }
  }
  const code = commands.map((f) => read(f)).join('');
  for (const [main, ...aliases] of rows) {
    assert.ok(inHelp.has(main), `${skill}: the documentation lists "${main}", which no --help has`);
    for (const flag of aliases) assert.ok(code.includes(`'${flag}'`), `${skill}: the documentation lists "${flag}", which no script reads`);
  }

  // 5. Evals: one case that shows when the skill loads, and one that shows what it does
  const cases = tracked.filter((f) => /^evals\/cases\/[\w-]+\/case\.yaml$/.test(f)).map((f) => ({ name: f.split('/')[2], yaml: read(f) }));
  assert.ok(cases.some((c) => c.yaml.includes(`name: fires-${skill}`)), `${skill} has no trigger case in evals/cases`);
  assert.ok(cases.some((c) => c.yaml.includes(`tags: [behaviour, ${skill}]`)), `${skill} has no behaviour case in evals/cases`);

  console.log(`  ✓ ${skill}: description, ${bodyLines} lines, ${documents.length} documents, ${commands.length} commands, evals`);
}

// 6. The skills that read a spec ship the same tree printer
assert.strictEqual(read('figma-to-code/scripts/inspect_spec.js'), read('figma-to-spec/scripts/inspect_spec.js'), 'figma-to-code and figma-to-spec must ship the same inspect_spec.js');

// 7. The three fetchers extract a design the same way. Only their command lines differ.
const extraction = (skill) => read(skill, 'scripts', 'fetch_figma.js').split('// CLI Argument Parsing')[0];
for (const skill of ['figma-to-spec', 'figma-to-code']) {
  assert.ok(extraction(skill) === extraction('figma-extractor'), `${skill} and figma-extractor must share the code of fetch_figma.js above "CLI Argument Parsing"`);
}
console.log('  ✓ shared scripts are equal in every skill that ships them');

// 8. The repository itself
for (const file of tracked) {
  assert.doesNotMatch(file, /(^|\/)(demos?|playground)\//, `${file}: demo folders stay out of git`);
  if (/(^|\/)test_\w+\.js$/.test(file)) assert.ok(pkg.scripts.test.includes(`node ${file}`), `npm test does not run ${file}`);
}
assert.ok(!pkg.dependencies, 'the package must have no dependencies');
console.log('  ✓ npm test runs every test file, no demo folder is tracked, no dependency');

console.log('\nResults: All agent skills conform to the rules in AGENTS.md.\n');
