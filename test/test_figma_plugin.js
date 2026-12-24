#!/usr/bin/env node
'use strict';

// Runs the Figma plugin's code.js against a fake `figma` and compares its spec with the REST extractor's.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const { pruneFigmaNode } = require(path.join(ROOT, 'figma-extractor', 'scripts', 'fetch_figma.js'));
const { formatTree } = require(path.join(ROOT, 'figma-node-builder', 'scripts', 'inspect_spec.js'));
const MIXED = Symbol('figma.mixed');

async function exportWithPlugin(node) {
  const messages = [];
  const figma = {
    showUI() {},
    on() {},
    currentPage: { selection: [node] },
    ui: { postMessage: (m) => messages.push(m) },
  };
  const code = fs.readFileSync(path.join(ROOT, 'figma-extractor', 'figma-plugin', 'code.js'), 'utf8');
  vm.runInNewContext(code, { figma, __html__: '', console });
  for (let i = 0; i < 100 && !messages.length; i++) await new Promise((ok) => setImmediate(ok));
  return JSON.parse(JSON.stringify(messages[0].spec));
}

const box = (x, y, width, height) => ({ absoluteBoundingBox: { x, y, width, height }, width, height });
const solid = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
// The same layers as each source describes them. A group child's own x,y is relative to the frame, so it must not be used.
const layers = () => ({
  type: 'FRAME', name: 'Home', ...box(1000, 500, 400, 300),
  children: [
    { type: 'FRAME', name: 'Table', layoutMode: 'VERTICAL', ...box(1040, 600, 320, 180), children: [
      { type: 'RECTANGLE', name: 'Row', fills: solid, ...box(1040, 600, 320, 40) },
      { type: 'RECTANGLE', name: 'Badge', layoutPositioning: 'ABSOLUTE', fills: solid, ...box(1340, 590, 20, 20) },
    ] },
    { type: 'GROUP', name: 'Header', ...box(1040, 520, 320, 40), children: [
      { type: 'RECTANGLE', name: 'Bar', fills: solid, x: 70, y: 25, ...box(1070, 525, 50, 20) },
      { type: 'TEXT', name: 'Title', characters: 'Hi', ...box(1130, 525, 50, 20), fontName: MIXED, fontSize: 16, fontWeight: 400, style: { fontFamily: 'Roboto', fontSize: 16, fontWeight: 400 },
        getRangeFontName() { throw new Error('unavailable'); }, getStyledTextSegments: () => [{ fontName: { family: 'Roboto', style: 'Regular' } }] },
    ] },
    { type: 'VECTOR', name: 'Line', fills: solid, ...box(1040, 570, 320, 2) },
  ],
});

(async () => {
  console.log('--- Running Figma Plugin Tests ---');
  const plugin = await exportWithPlugin({ ...layers(), exportAsync: async () => new Uint8Array() });
  const rest = pruneFigmaNode(layers());

  const [table, header, line] = plugin.children;
  assert.deepStrictEqual(plugin.bounds, { width: 400, height: 300 });
  assert.deepStrictEqual(table.bounds, { width: 320, height: 180, x: 40, y: 100 });
  assert.deepStrictEqual(header.children[0].bounds, { width: 50, height: 20, x: 30, y: 5 });
  assert.deepStrictEqual(line.bounds, { width: 320, height: 2, x: 40, y: 70 });
  console.log('  ✓ children of frames and groups without auto-layout get their offset inside the parent');

  assert.deepStrictEqual(table.children[0].bounds, { width: 320, height: 40 });
  assert.deepStrictEqual(table.children[1].bounds, { width: 20, height: 20, x: 300, y: -10 });
  assert.strictEqual(table.children[1].layoutPositioning, 'ABSOLUTE');
  console.log('  ✓ auto-layout children get no offset, unless they ignore the auto-layout');

  assert.strictEqual(header.children[1].typography.fontFamily, 'Roboto');
  console.log('  ✓ the font family is found when Figma only answers by text segment');

  assert.strictEqual(formatTree(plugin), formatTree(rest));
  console.log('  ✓ the plugin and the REST extractor produce the same tree');
  console.log('\nResults: Figma plugin tests passed.\n');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
