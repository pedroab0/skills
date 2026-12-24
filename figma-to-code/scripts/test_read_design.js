#!/usr/bin/env node

// Offline half of read_design.js. Links that reach the API are in test/test_fetch_network.js.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

console.log('--- Running Design Source Tests ---');
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'read-design-')));
const write = (file, content) => {
  fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
  fs.writeFileSync(path.join(tmp, file), typeof content === 'string' ? content : JSON.stringify(content));
};
const frame = (name, extra) => ({ name, type: 'FRAME', ...extra });
const run = (...args) => {
  const env = { ...process.env, HOME: tmp, USERPROFILE: tmp };
  delete env.FIGMA_ACCESS_TOKEN;
  delete env.FIGMA_TOKEN;
  const r = spawnSync(process.execPath, [path.join(__dirname, 'read_design.js'), ...args], { cwd: tmp, env, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
};
const link = (key, node) => `https://www.figma.com/design/${key}/App?node-id=${node}`;

try {
  test('without a design, says what to ask the user for', () => {
    const { status, out } = run();
    assert.strictEqual(status, 1);
    assert.match(out, /Ask the user for one: a link to the Figma frame, or a \.json exported .*plugin/);
  });

  test('without an argument, uses the only spec and ignores other JSON files', () => {
    write('.specs/tokens.json', { tokens: { colors: {} } });
    write('.specs/broken.json', '{');
    write('.specs/home.json', frame('Home', { nodeId: '1:2' }));
    const { status, out } = run();
    assert.strictEqual(status, 0, out);
    assert.match(out, /FRAME Home/);
  });

  test('with several specs, lists them instead of choosing', () => {
    write('.specs/card.json', { name: 'File', fileKey: 'KEYA', nodeId: '10:20', node: frame('Card') });
    const { status, out } = run();
    assert.strictEqual(status, 1);
    assert.ok(/Ask the user which one/.test(out) && out.includes('home.json') && out.includes('card.json') && !out.includes('tokens.json'), out);
  });

  test('reads a spec by path, by name or by its UI spec, and points to that UI spec', () => {
    assert.ok(!run('home').out.includes('UI spec'));
    write('.specs/card-ui.spec.md', '# Card');
    for (const source of ['card', '.specs/card.json', '.specs/card-ui.spec.md']) {
      const { status, out } = run(source);
      assert.strictEqual(status, 0, out);
      assert.ok(out.startsWith(`# UI spec: ${path.join('.specs', 'card-ui.spec.md')} (read it too`) && out.includes('FRAME Card'), out);
    }
    write('.specs/lost-ui.spec.md', '# Lost');
    assert.match(run('.specs/lost-ui.spec.md').out, /lost\.json does not exist\. Read .*lost-ui\.spec\.md and build from it/);
    assert.match(run('.specs/home.zip').out, /Extract all of the \.zip/);
  });

  test('a link uses the local spec of the same frame, and never one of another file', () => {
    const same = run(link('KEYA', '10-20'));
    assert.strictEqual(same.status, 0, same.out);
    assert.ok(/^# Local spec of this frame, 0 API calls\. If/.test(same.out) && same.out.includes('FRAME Card'), same.out);
    // A plugin export of the same node id does not say its file, so the spec that does wins
    write('.specs/plugin.json', frame('From plugin', { nodeId: '10:20' }));
    assert.match(run(link('KEYA', '10-20')).out, /FRAME Card/);
    assert.match(run(link('KEYB', '10-20')).out, /does not say which Figma file[^]*FRAME From plugin/);
  });

  test('a link that needs the API stops without a token, and offers the plugin', () => {
    const { status, out } = run(link('KEYA', '99-1'));
    assert.strictEqual(status, 1);
    assert.match(out, /FIGMA_ACCESS_TOKEN is not set.*Personal Access Tokens.*Node JSON Extractor plugin/);
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nResults: ${passed}/${passed} design source tests passed.\n`);
