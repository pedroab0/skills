#!/usr/bin/env node
'use strict';

// Runs the Figma plugin's code.js against a fake `figma` and compares its spec with the REST extractor's.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const { pruneFigmaNode } = require(path.join(ROOT, 'figma-extractor', 'scripts', 'fetch_figma.js'));
const { formatTree } = require(path.join(ROOT, 'figma-to-code', 'scripts', 'inspect_spec.js'));
const MIXED = Symbol('figma.mixed');

async function exportWithPlugin(node, names = {}) {
  const messages = [];
  const figma = {
    showUI() {},
    on() {},
    currentPage: { selection: [node] },
    ui: { postMessage: (m) => messages.push(m) },
    variables: { getVariableByIdAsync: async (id) => (names[id] ? { name: names[id] } : null) },
    getStyleByIdAsync: async (id) => (names[id] ? { name: names[id] } : null),
  };
  const code = fs.readFileSync(path.join(ROOT, 'figma-extractor', 'figma-plugin', 'code.js'), 'utf8');
  vm.runInNewContext(code, { figma, __html__: '', console: { ...console, warn() {} } });
  const next = async () => {
    for (let i = 0; i < 100 && !messages.length; i++) await new Promise((ok) => setImmediate(ok));
    return messages.shift();
  };
  const exported = await next();
  const askSvgs = (exportId) => {
    figma.ui.onmessage({ type: 'EXPORT_SVGS', exportId });
    return next();
  };
  return { spec: JSON.parse(JSON.stringify(exported.spec)), exported, askSvgs };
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
  const { spec: plugin } = await exportWithPlugin({ ...layers(), exportAsync: async () => new Uint8Array() });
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

  assert.strictEqual(formatTree(plugin).replace(/ \| svg \S+/g, ''), formatTree(rest));
  console.log('  ✓ the plugin and the REST extractor produce the same tree');

  // Everything else a design carries, in the shape of each API: the plugin's typings and the REST schema.
  const black = { r: 0, g: 0, b: 0 };
  const blue = { r: 0, g: 0, b: 1 };
  const alias = (id) => ({ type: 'VARIABLE_ALIAS', id });
  const names = { 'VariableID:1': 'color/brand', 'VariableID:2': 'space/4', 'VariableID:3': 'space/2', 'VariableID:4': 'radius/lg', 'S:1': 'Heading/H1', 'S:2': 'color/text', 'S:3': 'shadow/md' };
  const sides = { paddingTop: 8, paddingRight: 16, paddingBottom: 8, paddingLeft: 16 };
  const shared = {
    type: 'FRAME', name: 'Card', ...box(0, 0, 200, 100), layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 8, counterAxisSpacing: 12, ...sides,
    layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', layoutGrow: 1, maxWidth: 400, strokeAlign: 'INSIDE', cornerRadius: 12,
    effects: [{ type: 'DROP_SHADOW', color: { ...black, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 2, visible: true }],
  };
  const boundVariables = {
    itemSpacing: alias('VariableID:3'), paddingTop: alias('VariableID:3'), paddingBottom: alias('VariableID:3'), paddingLeft: alias('VariableID:2'),
    topLeftRadius: alias('VariableID:4'), topRightRadius: alias('VariableID:4'), bottomLeftRadius: alias('VariableID:4'), bottomRightRadius: alias('VariableID:4'),
  };
  const bound = (color, id) => ({ type: 'SOLID', color, boundVariables: { color: alias(id) } });
  const stops = [{ position: 0, color: { ...black, a: 1 } }, { position: 1, color: { ...blue, a: 0.5 }, boundVariables: { color: alias('VariableID:1') } }];
  const photo = { type: 'RECTANGLE', name: 'Photo', ...box(0, 0, 50, 50) };
  const glow = { type: 'RECTANGLE', name: 'Glow', ...box(0, 0, 80, 40) };
  const area = { type: 'VECTOR', name: 'Area', ...box(0, 0, 80, 40), strokes: [], strokeWeight: 1 };
  const grid = { type: 'VECTOR', name: 'Grid', ...box(0, 0, 80, 1), fills: [], strokes: [{ type: 'SOLID', color: black }], strokeWeight: 1, strokeAlign: 'CENTER', opacity: 0.2 };
  const logo = { type: 'GROUP', name: 'Logo', ...box(0, 0, 20, 20), opacity: 0.5, children: [{ type: 'VECTOR', name: 'Path', ...box(0, 0, 20, 20), fills: [{ type: 'SOLID', color: blue }] }] };
  const texts = { type: 'TEXT', name: 'Terms', characters: 'I accept the terms', ...box(0, 0, 100, 20) };

  const { spec: richPlugin } = await exportWithPlugin({
    ...shared, id: '1:2', boundVariables, fills: [{ type: 'GRADIENT_LINEAR', opacity: 0.5, gradientTransform: [[0, 1, 0], [-1, 0, 1]], gradientStops: stops }],
    strokes: [bound(blue, 'VariableID:1')], strokeWeight: MIXED, strokeTopWeight: 0, strokeRightWeight: 0, strokeBottomWeight: 1, strokeLeftWeight: 0, dashPattern: [4, 4],
    effectStyleId: 'S:3', exportAsync: async () => new Uint8Array(),
    children: [
      { ...photo, fills: [{ type: 'IMAGE', scaleMode: 'CROP', opacity: 0.4 }] },
      { ...glow, fills: [{ type: 'GRADIENT_RADIAL', gradientTransform: [[0, 1, 0], [-1, 0, 1]], gradientStops: stops }] },
      { ...area, fills: [{ type: 'GRADIENT_LINEAR', gradientTransform: [[0, 1, 0], [-1, 0, 1]], gradientStops: stops }] }, grid, logo,
      { ...texts, fills: MIXED, fillStyleId: MIXED, textStyleId: 'S:1', fontName: MIXED, fontSize: 14, fontWeight: MIXED, textCase: 'UPPER', textDecoration: MIXED, hyperlink: MIXED,
        lineHeight: { unit: 'PIXELS', value: 20 }, letterSpacing: { unit: 'PERCENT', value: 0 }, textTruncation: 'ENDING', maxLines: 2,
        getRangeFills: () => [{ type: 'SOLID', color: black }], getRangeFillStyleId: () => 'S:2', getRangeFontName: () => ({ family: 'Inter', style: 'Regular' }), getRangeFontWeight: () => 400,
        getStyledTextSegments: () => [
          { characters: 'I accept the ', fontName: { family: 'Inter', style: 'Regular' }, fontSize: 14, fontWeight: 400, lineHeight: { unit: 'PIXELS', value: 20 }, textCase: 'UPPER', textStyleId: 'S:1', fills: [{ type: 'SOLID', color: black }], fillStyleId: 'S:2', hyperlink: null },
          { characters: 'terms', fontName: { family: 'Inter', style: 'Bold' }, fontSize: 14, fontWeight: 700, lineHeight: { unit: 'PIXELS', value: 20 }, textCase: 'UPPER', textStyleId: '', textDecoration: 'UNDERLINE', fills: [bound(blue, 'VariableID:1')], fillStyleId: '', hyperlink: { type: 'URL', value: 'https://example.com/terms' } },
        ] },
    ],
  }, names);
  const style = { fontFamily: 'Inter', fontSize: 14, fontWeight: 400, lineHeightPx: 20, textCase: 'UPPER' };
  const richRest = pruneFigmaNode(
    {
      ...shared, boundVariables, fills: [{ type: 'GRADIENT_LINEAR', opacity: 0.5, gradientHandlePositions: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }, { x: 0, y: 0 }], gradientStops: stops }],
      strokes: [bound(blue, 'VariableID:1')], strokeWeight: 1, individualStrokeWeights: { top: 0, right: 0, bottom: 1, left: 0 }, strokeDashes: [4, 4], styles: { effect: 'S:3' },
      children: [
        { ...photo, fills: [{ type: 'IMAGE', scaleMode: 'STRETCH', opacity: 0.4 }] },
        { ...glow, fills: [{ type: 'GRADIENT_RADIAL', gradientHandlePositions: [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }], gradientStops: stops }] },
        { ...area, fills: [{ type: 'GRADIENT_LINEAR', gradientHandlePositions: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }, { x: 0, y: 0 }], gradientStops: stops }] }, grid, logo,
        { ...texts, fills: [{ type: 'SOLID', color: black }], styles: { text: 'S:1', fill: 'S:2' }, style: { ...style, textTruncation: 'ENDING', maxLines: 2 }, characterStyleOverrides: [...Array(13).fill(0), ...Array(5).fill(7)],
          styleOverrideTable: { 7: { fontWeight: 700, textDecoration: 'UNDERLINE', hyperlink: { type: 'URL', url: 'https://example.com/terms' }, fills: [bound(blue, 'VariableID:1')] } } },
      ],
    },
    { varMap: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name }])), styles: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name }])) },
  );
  const expected = [
    'FRAME Card 200x100 | row | wrap | gap space/2=8 | row-gap 12 | pad space/2 16 space/2 space/4=8 16 8 16 | w-fill | h-hug | maxWidth 400' +
      ' | fill linear-gradient(180deg, rgba(0, 0, 0, 0.5) 0%, color/brand=rgba(0, 0, 255, 0.25) 100%) | stroke 0 0 1 0 dashed INSIDE color/brand=#0000FF' +
      ' | r radius/lg=12 | fx shadow/md=DROP_SHADOW 0 4 blur 8 spread 2 rgba(0, 0, 0, 0.25)',
    '  RECTANGLE Photo 50x50 | fill IMAGE:CROP opacity 0.4',
    '  RECTANGLE Glow 80x40 | fill radial-gradient(40px 20px at 40px 20px, #000000 0%, color/brand=rgba(0, 0, 255, 0.5) 100%)',
    '  VECTOR Area 80x40 | fill linear-gradient(180deg, #000000 0%, color/brand=rgba(0, 0, 255, 0.5) 100%)',
    '  VECTOR Grid 80x1 | stroke 1 CENTER #000000 | opacity 0.2',
    '  VECTOR Logo 20x20 | fill #0000FF | opacity 0.5',
    '  TEXT "I accept the terms" 100x20 | fill color/text=#000000 | Heading/H1=Inter 14/20 400 UPPER max-lines 2' +
      ' | parts "I accept the " + "terms" Inter 14/20 700 UPPER UNDERLINE link https://example.com/terms color/brand=#0000FF',
  ];
  assert.deepStrictEqual(formatTree(richPlugin).replace(/ \| svg \S+/g, '').split('\n').slice(1), expected);
  assert.deepStrictEqual(formatTree(richRest).split('\n').slice(1), expected);
  assert.strictEqual(richPlugin.nodeId, '1:2');
  console.log('  ✓ gradients, borders, tokens, styles, sizing, shadows and mixed text are the same from both sources');

  // A line drawn horizontally and turned 90 degrees, a logo with two colors, and a group that the API gives the radius of its child
  const rotated = { type: 'LINE', name: 'Divider', absoluteBoundingBox: { x: 10, y: 5, width: 0.0001, height: 83 }, strokes: [{ type: 'SOLID', color: blue }], strokeWeight: 1, strokeAlign: 'CENTER' };
  const brand = { type: 'VECTOR', name: 'Brand', ...box(20, 5, 40, 20) };
  const cards = { type: 'GROUP', name: 'Cards', ...box(0, 90, 50, 50), children: [{ type: 'RECTANGLE', name: 'Card', ...box(0, 90, 50, 50), cornerRadius: 6, fills: solid }, { ...texts, ...box(0, 90, 50, 20) }] };
  const frame = { type: 'FRAME', name: 'Odd', ...box(0, 0, 200, 200) };
  const { spec: oddPlugin } = await exportWithPlugin({
    ...frame, exportAsync: async () => new Uint8Array(),
    children: [{ ...rotated, width: 83, height: 0 }, { ...brand, fills: MIXED, fillStyleId: MIXED, vectorNetwork: { regions: [{ fills: [] }, { fills: [{ type: 'SOLID', color: blue }], fillStyleId: 'S:2' }, { fills: solid }] } }, cards],
  }, names);
  const oddRest = pruneFigmaNode({ ...frame, children: [rotated, { ...brand, fills: [{ type: 'SOLID', color: blue }], styles: { fill: 'S:2' } }, { ...cards, cornerRadius: 6 }] }, { styles: { 'S:2': { name: 'color/text' } } });
  const oddTree = formatTree(oddPlugin).replace(/ \| svg \S+/g, '');
  assert.ok(oddTree.includes('VECTOR Divider 0x83 | @10,5 ') && oddTree.includes('VECTOR Brand 40x20 | @20,5 | fill color/text=#0000FF'), oddTree);
  assert.ok(oddTree.includes('GROUP Cards 50x50 | @0,90 | no-layout\n'), oddTree);
  assert.strictEqual(formatTree(oddRest), oddTree);
  console.log('  ✓ rotated lines, logos with several colors and groups are the same from both sources');

  // Which groups become one icon or one photo, and which keep their layers. `node` is the same for both sources.
  const node = (type, name, size, extra, ...children) => ({ type, name, ...box(0, 0, ...size), ...extra, ...(children.length && { children }) });
  const S = [40, 20];
  const shape = (type, extra) => node(type, 'Part', [10, 10], { fills: solid, ...extra });
  const image = shape('RECTANGLE', { fills: [{ type: 'IMAGE', scaleMode: 'FIT' }] });
  const label = node('TEXT', 'Label', [10, 10], { characters: 'Hi' });
  const button = { ...node('INSTANCE', 'Button', [10, 10], {}, label), mainComponent: { name: 'Button', parent: { type: 'PAGE', name: 'Page' } }, componentId: 'B' };
  const svgExport = { exportSettings: [{ format: 'SVG' }] };
  const rowLayout = { layoutMode: 'HORIZONTAL' };
  const collapse = {
    ...frame,
    children: [
      node('GROUP', 'Logo dots', S, {}, shape('ELLIPSE'), shape('ELLIPSE')),
      node('GROUP', 'Dots', S, {}, shape('ELLIPSE'), shape('ELLIPSE')),
      node('GROUP', 'Logo wall', [300, 20], {}, shape('ELLIPSE'), shape('ELLIPSE')),
      node('FRAME', 'Icon badge', S, { ...rowLayout, fills: solid }, shape('VECTOR')),
      node('GROUP', 'Icon row', S, {}, shape('VECTOR'), node('FRAME', 'Inner', S, rowLayout, shape('VECTOR'))),
      node('GROUP', 'Icon with hidden text', S, {}, shape('VECTOR'), { ...label, visible: false }),
      node('FRAME', 'Wordmark', S, svgExport, shape('VECTOR'), label),
      node('FRAME', 'Wordmark with button', S, svgExport, shape('VECTOR'), node('GROUP', 'Inner', S, {}, label, button)),
      node('FRAME', 'Photo', S, { cornerRadius: 8 }, image),
      node('GROUP', 'Masked', S, {}, shape('RECTANGLE', { isMask: true }), node('GROUP', 'Inner', S, {}, image)),
      node('GROUP', 'Things', S, {}, image),
      node('FRAME', 'Photo row', S, rowLayout, image),
      node('GROUP', 'Photo with button', S, {}, image, node('GROUP', 'Inner', S, {}, button)),
      node('GROUP', 'Photo and button', S, {}, image, button),
      node('RECTANGLE', 'Tab', S, { topLeftRadius: 4, topRightRadius: 4, bottomRightRadius: 0, bottomLeftRadius: 0, rectangleCornerRadii: [4, 4, 0, 0] }),
      node('FRAME', 'Bar', S, { ...rowLayout, primaryAxisAlignItems: 'SPACE_BETWEEN', counterAxisAlignItems: 'CENTER' }, label),
    ],
  };
  const { spec: collapsedPlugin } = await exportWithPlugin({ ...collapse, exportAsync: async () => new Uint8Array() });
  const collapsed = formatTree(collapsedPlugin).replace(/ \| svg \S+/g, '');
  assert.strictEqual(formatTree(pruneFigmaNode(collapse, { components: { B: { name: 'Button' } } })), collapsed);
  assert.deepStrictEqual(collapsedPlugin.children.map((c) => `${c.name}: ${c.children ? 'layers' : c.type}`), [
    'Logo dots: VECTOR', 'Dots: layers', 'Logo wall: layers', 'Icon badge: layers', 'Icon row: layers', 'Icon with hidden text: VECTOR',
    'Wordmark: VECTOR', 'Wordmark with button: layers',
    'Photo: FRAME', 'Masked: GROUP', 'Things: layers', 'Photo row: layers', 'Photo with button: layers', 'Photo and button: layers', 'Tab: RECTANGLE', 'Bar: layers',
  ]);
  for (const line of ['FRAME Photo 40x20 | @0,0 | fill IMAGE:FIT | r 8', 'GROUP Masked 40x20 | @0,0 | fill IMAGE:FIT', 'RECTANGLE Tab 40x20 | @0,0 | r 4 4 0 0', 'FRAME Bar 40x20 | @0,0 | row | justify SPACE_BETWEEN | items CENTER']) {
    assert.ok(collapsed.includes(`  ${line}\n`), `${line}\n${collapsed}`);
  }
  console.log('  ✓ the same groups become one icon or one photo in both sources, and never when they hold text or components');

  const icon = (variant, svg) => ({
    type: 'INSTANCE', name: 'Icons', ...box(0, 0, 24, 24), componentProperties: { Tipo: { value: variant } },
    mainComponent: { name: `Tipo=${variant}`, parent: { type: 'COMPONENT_SET', name: 'Ícones' } },
    children: [{ type: 'VECTOR', name: 'Path', fills: solid, ...box(0, 0, 20, 20) }],
    exportAsync: async ({ format }) => {
      if (!svg) throw new Error('cannot render');
      return `${format}:${svg}`;
    },
  });
  const { spec, exported, askSvgs } = await exportWithPlugin({
    type: 'FRAME', name: 'My Card', layoutMode: 'HORIZONTAL', ...box(0, 0, 100, 100), exportAsync: async () => new Uint8Array(),
    children: [
      icon('caret-left', 'left'), icon('caret-left', 'left again'), icon('broken', null),
      { type: 'VECTOR', name: 'Vector', fills: solid, ...box(0, 0, 5, 5), exportAsync: async () => 'one' },
      { type: 'VECTOR', name: 'Vector', fills: solid, ...box(9, 0, 5, 5), exportAsync: async () => 'two' },
      { type: 'VECTOR', name: 'Clipped', fills: solid, ...box(200, 0, 5, 5), exportAsync: async ({ useAbsoluteBounds }) => {
        if (!useAbsoluteBounds) throw new Error('no visible layers');
        return 'whole';
      } },
    ],
  });
  assert.deepStrictEqual(
    spec.children.map((c) => c.svg),
    ['icones-caret-left', 'icones-caret-left', 'icones-broken', 'vector', 'vector-2', 'clipped'].map((n) => `my_card.svgs/${n}.svg`),
  );
  assert.strictEqual(exported.svgCount, 5);
  const svgs = await askSvgs(exported.exportId);
  assert.deepStrictEqual(Array.from(svgs.files, (f) => [f.name, f.data]), [
    ['my_card.svgs/icones-caret-left.svg', 'SVG:left'],
    ['my_card.svgs/vector.svg', 'one'],
    ['my_card.svgs/vector-2.svg', 'two'],
    ['my_card.svgs/clipped.svg', 'whole'],
  ]);
  assert.deepStrictEqual([svgs.failed, svgs.stale], [1, false]);
  const empty = [];
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'figma-extractor', 'figma-plugin', 'code.js'), 'utf8'), {
    figma: { showUI() {}, on() {}, currentPage: { selection: [] }, ui: { postMessage: (m) => empty.push(m.type) } }, __html__: '', console,
  });
  assert.deepStrictEqual(empty, ['NO_SELECTION']);
  const old = await askSvgs(exported.exportId - 1);
  assert.deepStrictEqual([old.stale, old.files.length], [true, 0]);
  console.log('  ✓ SVGs are named after the layer, shared by equal icons, and reported when they fail or the selection changed');
  console.log('\nResults: Figma plugin tests passed.\n');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
