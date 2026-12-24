#!/usr/bin/env node

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');
const { decodeTextBuffer, resolveSpecPath, formatTree } = require('./inspect_spec.js');

console.log('--- Running Spec Inspector Unit Tests ---');
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const at = (x, y, width, height) => ({ x, y, width, height });
const text = (characters, extra = {}) => ({ name: characters, type: 'TEXT', characters, ...extra });
const tree = (spec) => formatTree(spec).split('\n').filter((l) => !l.startsWith('#'));
const warnings = (spec) => formatTree(spec).split('\n').filter((l) => l.startsWith('# WARNING'));

const card = {
  name: 'Product Card',
  type: 'FRAME',
  bounds: { width: 360, height: 480 },
  layoutMode: 'VERTICAL',
  itemSpacing: 16,
  itemSpacingToken: 'spacing/md',
  padding: { top: 24, right: 20, bottom: 24, left: 20 },
  paddingToken: 'spacing/lg',
  cornerRadius: 12,
  cornerRadiusToken: 'radii/lg',
  fills: [{ type: 'SOLID', color: '#FFFFFF', token: 'color/surface' }],
  children: [
    text('Headphones', {
      bounds: { width: 320, height: 28 },
      typography: { fontFamily: 'Inter', fontSize: 20, fontWeight: 700, lineHeightPx: 28 },
      fills: [{ type: 'SOLID', color: '#111827' }],
    }),
    { name: 'Buy', type: 'INSTANCE', component: { name: 'Button' }, props: { variant: 'primary', hasIcon: true } },
  ],
};

test('prints layout, tokens, text, typography, components and props', () => {
  assert.deepStrictEqual(tree(card), [
    'FRAME Product Card 360x480 | col | gap spacing/md=16 | pad spacing/lg=24 20 24 20 | fill color/surface=#FFFFFF | r radii/lg=12',
    '  TEXT "Headphones" 320x28 | fill #111827 | Inter 20/28 700',
    '  <Button> | name "Buy" | {"variant":"primary","hasIcon":true}',
  ]);
  assert.deepStrictEqual(tree({ name: 'File', node: card }), tree(card));
  assert.deepStrictEqual(warnings(card), []);
});

test('prints borders in the shape of both extractors', () => {
  const box = { name: 'Box', type: 'FRAME', layoutMode: 'VERTICAL' };
  const rest = { ...box, strokes: { weight: 1, align: 'INSIDE', colors: [{ color: '#D4D4D8', token: 'border/default' }, '#FF0000'] } };
  const plugin = { ...box, strokes: [{ type: 'SOLID', color: '#D4D4D8', weight: 1, align: 'INSIDE' }] };
  assert.match(tree(rest)[0], /stroke 1 INSIDE border\/default=#D4D4D8 \+ 1 INSIDE #FF0000$/);
  assert.match(tree(plugin)[0], /stroke 1 INSIDE #D4D4D8$/);
});

// The color of a gradient at a point, first as Figma defines it, then as CSS does.
function figmaPosition([start, end, side], [x, y]) {
  const [ax, ay, bx, by] = [end[0] - start[0], end[1] - start[1], side[0] - start[0], side[1] - start[1]];
  return ((x - start[0]) * by - (y - start[1]) * bx) / (ax * by - ay * bx);
}
function cssPosition(css, w, h, [x, y]) {
  const [deg, first, last] = css.match(/-?[\d.]+(?=deg|%)/g).map(Number);
  const [dx, dy] = [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];
  const along = ((x * w - w / 2) * dx + (y * h - h / 2) * dy) / (Math.abs(w * dx) + Math.abs(h * dy)) + 0.5;
  return (along - first / 100) / ((last - first) / 100);
}

test('prints gradients as CSS that puts each color where Figma does', () => {
  const stops = [{ position: 0, color: '#000000' }, { position: 1, color: '#FFFFFF' }];
  const css = (type, handles, width, height, extra) =>
    tree({ name: 'Box', type: 'FRAME', bounds: { width, height }, fills: [{ type, handles, stops, ...extra }] })[0].split('fill ')[1];
  assert.strictEqual(css('GRADIENT_LINEAR', [[0, 0.5], [1, 0.5], [0, 1]], 300, 100), 'linear-gradient(90deg, #000000 0%, #FFFFFF 100%)');
  const tilted = [
    [[0, 0], [1, 1], [-0.5, 0.5], 400, 400], // corner to corner
    [[0, 0], [1, 1], [-0.5, 0.5], 400, 100], // the same, stretched: the lines of equal color tilt with it
    [[0.2, 0.9], [0.7, 0.1], [0.5, 1.2], 320, 180], // starts and ends inside the layer
  ];
  for (const [start, end, side, w, h] of tilted) {
    const printed = css('GRADIENT_LINEAR', [start, end, side], w, h);
    for (const point of [[0, 0], [1, 0], [0.5, 0.5], [0.25, 0.8], [1, 1]]) {
      const [figma, web] = [figmaPosition([start, end, side], point), cssPosition(printed, w, h, point)];
      assert.ok(Math.abs(figma - web) < 0.02, `${printed} at ${point}: Figma ${figma}, CSS ${web}`);
    }
  }
  assert.strictEqual(css('GRADIENT_RADIAL', [[0.5, 0.5], [0.5, 1], [0, 0.5]], 200, 100, { token: 'glow' }), 'glow=radial-gradient(100px 50px at 100px 50px, #000000 0%, #FFFFFF 100%)');
  assert.strictEqual(css('GRADIENT_ANGULAR', [[0.5, 0.5], [1, 0.5], [0.5, 1]], 100, 100), 'conic-gradient(from 90deg at 50px 50px, #000000 0%, #FFFFFF 100%)');
  assert.strictEqual(css('GRADIENT_DIAMOND', [[0.5, 0.5], [1, 0.5], [0.5, 1]], 100, 100), 'GRADIENT_DIAMOND #000000 0%, #FFFFFF 100%');
  assert.strictEqual(tree({ name: 'Old', type: 'FRAME', fills: [{ type: 'GRADIENT_LINEAR' }] })[0], 'FRAME Old | fill GRADIENT_LINEAR');
});

test('prints how a layer is sized, and the copy inside a collapsed instance', () => {
  const sized = (type, extra) => tree({ name: 'x', type, characters: 'x', ...extra })[0];
  assert.strictEqual(sized('FRAME', { layoutGrow: 1, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG' }), 'FRAME x | w-fill | h-hug');
  assert.strictEqual(sized('TEXT', { layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' }), 'TEXT "x"');
  assert.strictEqual(sized('FRAME', { layoutGrow: 1, layoutAlign: 'STRETCH' }), 'FRAME x | grow | stretch', 'older specs');
  assert.strictEqual(sized('FRAME', { fills: [{ color: '#F75A68', token: 'Brand/Red ' }] }), 'FRAME x | fill Brand/Red=#F75A68');
  assert.strictEqual(sized('INSTANCE', { texts: ['Total', 'R$ 10'] }), '<x> | texts "Total" "R$ 10"');
});

test('lists layers without auto-layout in visual order, not paint order', () => {
  const screen = {
    name: 'Home', type: 'FRAME', bounds: { width: 1440, height: 900 },
    children: [
      { name: 'Table', type: 'FRAME', bounds: at(160, 409, 1120, 300) },
      { name: 'Right', type: 'FRAME', bounds: at(700, 40, 100, 50) },
      { name: 'Left', type: 'FRAME', bounds: at(160, 40, 100, 50) },
    ],
  };
  assert.deepStrictEqual(tree(screen), [
    'FRAME Home 1440x900 | no-layout',
    '  FRAME Left 100x50 | @160,40',
    '  FRAME Right 100x50 | @700,40',
    '  FRAME Table 1120x300 | @160,409',
  ]);
  assert.deepStrictEqual(warnings(screen), []);
});

test('marks a layer that covers others when sorting moves it before them', () => {
  const lines = tree({
    name: 'Home', type: 'FRAME',
    children: [
      { name: 'Background', type: 'RECTANGLE', bounds: at(0, 0, 100, 100) },
      { name: 'Content', type: 'FRAME', bounds: at(10, 10, 80, 80) },
      { name: 'Backdrop', type: 'RECTANGLE', bounds: at(0, 5, 100, 95) },
    ],
  });
  assert.match(lines[1], /Background/);
  assert.match(lines[2], /Backdrop 100x95 \| on top/);
  assert.ok(!lines[1].includes('on top') && !lines[3].includes('on top'));
});

test('warns when an old export has no positions, and keeps auto-layout order without a warning', () => {
  const kids = [{ name: 'B', type: 'FRAME', bounds: { width: 1, height: 1 } }, { name: 'A', type: 'FRAME', bounds: { width: 1, height: 1 } }];
  assert.strictEqual(warnings({ name: 'Home', type: 'FRAME', children: kids }).length, 1);
  assert.match(warnings({ name: 'Home', type: 'FRAME', children: kids })[0], /no positions/);
  const row = { name: 'Row', type: 'FRAME', layoutMode: 'HORIZONTAL', children: kids };
  assert.deepStrictEqual(warnings(row), []);
  assert.match(tree(row)[1], /FRAME B/);
});

test('repeats only list every text plus what changed or disappeared', () => {
  const row = (label, amount, color, extra = {}) => ({
    name: 'Row', type: 'INSTANCE', component: { name: 'Row' }, cornerRadius: 5, ...extra,
    children: [text(label, { fills: [{ type: 'SOLID', color: '#111111' }] }), text(amount, { fills: [{ type: 'SOLID', color }] })],
  });
  const { cornerRadius, ...square } = row('C', '3', '#00FF00');
  const lines = tree({ name: 'List', type: 'FRAME', layoutMode: 'VERTICAL', children: [row('A', '1', '#00FF00'), row('B', '2', '#FF0000', { opacity: 0.5 }), square] });
  assert.deepStrictEqual(lines.slice(4), [
    '  = same as above, differs: opacity 0.5; "B"; "2" fill #FF0000',
    '  = same as above, differs: no radius; "C"; "3"',
  ]);
});

test('drops the leftover gap of SPACE_BETWEEN and flags an unknown font', () => {
  assert.strictEqual(tree({ name: 'H', type: 'FRAME', layoutMode: 'HORIZONTAL', itemSpacing: 787, primaryAxisAlignItems: 'SPACE_BETWEEN' })[0], 'FRAME H | row | justify SPACE_BETWEEN');
  assert.match(tree(text('x', { typography: { fontSize: 25.594, fontWeight: 700 } }))[0], /font\? 25\.59\/auto 700$/);
});

const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spec-test-')));
try {
  const specs = path.join(tmpDir, '.specs');
  fs.mkdirSync(specs, { recursive: true });
  fs.writeFileSync(path.join(specs, 'product.json'), JSON.stringify(card), 'utf8');
  fs.writeFileSync(path.join(specs, 'product.png'), 'png');
  const cli = path.join(__dirname, 'inspect_spec.js');

  test('CLI: finds a spec by path or short name, and names its preview', () => {
    for (const name of ['product', '.specs/product', '.specs/product.json']) {
      const out = execFileSync(process.execPath, [cli, name], { cwd: tmpDir, encoding: 'utf8' });
      assert.ok(out.startsWith(`# Spec: ${path.join('.specs', 'product.json')}\n# Preview: ${path.join('.specs', 'product.png')}\n`), out);
      assert.ok(out.includes('FRAME Product Card'));
    }
    assert.strictEqual(resolveSpecPath(path.join(specs, 'product.json')), path.join(specs, 'product.json'));
    const missing = spawnSync(process.execPath, [cli, 'nope'], { cwd: tmpDir, encoding: 'utf8' });
    assert.strictEqual(missing.status, 1);
    assert.match(missing.stderr, /Spec file not found/);
  });

  test('CLI: reads UTF-8 BOM and UTF-16LE BOM specs (Windows PowerShell 5.1 and Notepad)', () => {
    const utf8 = path.join(specs, 'utf8bom.json');
    const utf16 = path.join(specs, 'utf16le.json');
    fs.writeFileSync(utf8, '\uFEFF' + JSON.stringify(card), 'utf8');
    fs.writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(card), 'utf16le')]));
    for (const file of [utf8, utf16]) {
      assert.strictEqual(JSON.parse(decodeTextBuffer(fs.readFileSync(file))).name, 'Product Card');
      assert.ok(execFileSync(process.execPath, [cli, file], { encoding: 'utf8' }).includes('FRAME Product Card'));
    }
  });
  test('CLI: repeated cards show their icon only when the drawing differs', () => {
    const svg = (d, id) => `<svg viewBox="0 0 24 24"><g clip-path="url(#${id})"><path d="${d}" stroke="#00856F"/></g><defs><clipPath id="${id}"/></defs></svg>`;
    const drawings = { icon: svg('M17.091 8.18182L10 15', 'a'), 'icon-2': svg('M17.091 8.18188L10 15', 'b'), 'icon-3': svg('M0 0H24', 'c') };
    fs.mkdirSync(path.join(specs, 'cards.svgs'));
    const names = [...Object.keys(drawings), 'icon-gone'];
    for (const [name, content] of Object.entries(drawings)) fs.writeFileSync(path.join(specs, 'cards.svgs', `${name}.svg`), content);
    const cards = names.map((name) => ({ name: 'Card', type: 'FRAME', children: [{ name: 'Icon', type: 'VECTOR', svg: `cards.svgs/${name}.svg` }, text(`Card ${name}`)] }));
    fs.writeFileSync(path.join(specs, 'cards.json'), JSON.stringify({ name: 'Cards', type: 'FRAME', layoutMode: 'VERTICAL', children: cards }));
    const out = execFileSync(process.execPath, [cli, 'cards'], { cwd: tmpDir, encoding: 'utf8' });
    assert.match(out, /VECTOR Icon \| svg icon\n/);
    assert.deepStrictEqual(out.split('\n').filter((l) => l.includes('same as above')).map((l) => l.trim()), [
      '= same as above, differs: "Card icon-2"',
      '= same as above, differs: VECTOR Icon svg icon-3; "Card icon-3"',
      '= same as above, differs: VECTOR Icon no svg; "Card icon-gone"',
    ]);
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nResults: ${passed}/${passed} Spec Inspector tests passed.\n`);
