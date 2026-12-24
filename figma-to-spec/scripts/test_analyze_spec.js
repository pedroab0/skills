const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, spawnSync } = require('child_process');
const {
  decodeTextBuffer,
  resolveSpecPath,
  getDefaultOutputPath,
  normalizeIconName,
  analyzeSpec,
  formatMarkdownSpec,
  formatTerminalSummary,
  parseCliArgs,
} = require('./analyze_spec.js');

console.log('--- Running figma-to-spec Analyzer Unit Tests ---');

// 1. decodeTextBuffer (UTF-8, UTF-8 BOM, UTF-16LE BOM)
assert.strictEqual(decodeTextBuffer(Buffer.from('{"a":1}', 'utf8')), '{"a":1}');
assert.strictEqual(decodeTextBuffer(Buffer.from('\uFEFF{"a":1}', 'utf8')), '{"a":1}');
const utf16Buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"a":2}', 'utf16le')]);
assert.strictEqual(decodeTextBuffer(utf16Buf), '{"a":2}');
console.log('  ✓ decodeTextBuffer: handles UTF-8, UTF-8 BOM, and UTF-16LE BOM');

// 2. normalizeIconName
assert.strictEqual(normalizeIconName('icon/arrow-up-right'), 'arrow-up-right');
assert.strictEqual(normalizeIconName('ic_search'), 'search');
assert.strictEqual(normalizeIconName('ico-chevron_left'), 'chevron-left');
assert.strictEqual(normalizeIconName('Icons/User Profile'), 'user-profile');
console.log('  ✓ normalizeIconName: strips common icon prefixes and normalizes separators');

// 3. parseCliArgs & getDefaultOutputPath
const parsedFlags = parseCliArgs(['.specs/card.json', '--markdown', '--output', '.specs/card-ui.spec.md', '--max-depth', '4', '--no-tree']);
assert.strictEqual(parsedFlags.target, '.specs/card.json');
assert.strictEqual(parsedFlags.markdown, true);
assert.strictEqual(parsedFlags.outputPath, '.specs/card-ui.spec.md');
assert.strictEqual(parsedFlags.maxDepth, 4);
assert.strictEqual(parsedFlags.includeTree, false);

const parsedAutoOut = parseCliArgs(['card', '--markdown', '--output']);
assert.strictEqual(parsedAutoOut.outputPath, 'AUTO');
assert.strictEqual(getDefaultOutputPath('/tmp/.specs/checkout.json'), path.join('/tmp/.specs', 'checkout-ui.spec.md'));
assert.strictEqual(getDefaultOutputPath(''), path.join(path.resolve('.specs'), 'ui.spec.md'));
assert.throws(() => parseCliArgs(['card', '--max-depth', '0']), /Invalid --max-depth/);
assert.throws(() => parseCliArgs(['card', '--max-depth', 'abc']), /Invalid --max-depth/);
assert.throws(() => parseCliArgs(['card', '--max-depth']), /requires a positive integer/);
console.log('  ✓ parseCliArgs & getDefaultOutputPath: parses all CLI flags, validates --max-depth, and resolves *-ui.spec.md / ui.spec.md defaults');

// 3b. Defensive input validation ("solve, don't punt")
assert.throws(
  () => analyzeSpec({ tokens: { colors: { primary: '#1877F2' } } }),
  /tokens-only dictionary/,
);
assert.throws(() => analyzeSpec({}), /no Figma node tree found/);
assert.throws(() => analyzeSpec(null), /expected a JSON object/);
console.log('  ✓ analyzeSpec validation: rejects tokens-only dictionaries and empty/malformed AST inputs with clear errors');

// 4. analyzeSpec & formatMarkdownSpec on rich mock AST
const mockSpec = {
  fileKey: 'ABC123XYZ',
  nodeId: '10:20',
  node: {
    name: 'Checkout Summary',
    type: 'FRAME',
    bounds: { width: 400, height: 520 },
    layoutMode: 'VERTICAL',
    itemSpacing: 16,
    itemSpacingToken: 'spacing/md',
    padding: { top: 24, right: 24, bottom: 24, left: 24 },
    paddingToken: 'spacing/lg',
    cornerRadius: 12,
    cornerRadiusToken: 'radii/lg',
    fills: [{ type: 'SOLID', color: '#FFFFFF', token: 'colors/surface/card' }],
    effects: [{ type: 'DROP_SHADOW', radius: 12, offset: { x: 0, y: 4 }, color: '#0000001A' }],
    children: [
      {
        name: 'Header',
        type: 'FRAME',
        layoutMode: 'HORIZONTAL',
        itemSpacing: 12,
        bounds: { width: 352, height: 48 },
        children: [
          {
            name: 'Avatar',
            type: 'RECTANGLE',
            bounds: { width: 48, height: 48 },
            cornerRadius: 24,
            cornerRadiusToken: 'radii/full',
            fills: [{ type: 'IMAGE', scaleMode: 'FILL' }],
          },
          {
            name: 'Title',
            type: 'TEXT',
            characters: 'Order Confirmation',
            typography: { fontFamily: 'Inter', fontSize: 20, fontWeight: 600, lineHeightPx: 28 },
            fills: [{ type: 'SOLID', color: '#111827', token: 'colors/text/primary' }],
          },
          {
            name: 'icon/arrow-right',
            type: 'VECTOR',
            isSvg: true,
            bounds: { width: 20, height: 20 },
          },
        ],
      },
      {
        name: 'Subtitle',
        type: 'TEXT',
        characters: 'Review your items before paying.',
        typography: { fontFamily: 'Inter', fontSize: 14, fontWeight: 400, lineHeightPx: 20 },
        fills: [{ type: 'SOLID', color: '#6B7280' }],
      },
      {
        name: 'Primary CTA',
        type: 'INSTANCE',
        bounds: { width: 352, height: 44 },
        component: { name: 'Button', variant: 'Variant=Primary, Size=Large' },
        props: { variant: 'Primary', size: 'Large', hasIcon: true },
        strokes: [{ type: 'SOLID', color: '#1877F2', token: 'colors/brand/primary' }],
      },
      {
        name: 'Cancel CTA',
        type: 'INSTANCE',
        bounds: { width: 352, height: 44 },
        component: { name: 'Button', variant: 'Variant=Ghost, Size=Large' },
        props: { variant: 'Ghost', size: 'Large' },
      },
    ],
  },
};

const analysis = analyzeSpec(mockSpec, '');
assert.strictEqual(analysis.rootLayout.name, 'Checkout Summary');
assert.strictEqual(analysis.rootLayout.width, 400);
assert.strictEqual(analysis.stats.totalNodes, 8);
assert.strictEqual(analysis.textInventory.length, 2);
assert.strictEqual(analysis.textInventory[0].text, 'Order Confirmation');
assert.strictEqual(analysis.textInventory[1].text, 'Review your items before paying.');
assert.strictEqual(analysis.instances.get('Button').count, 2);
assert.strictEqual(analysis.instances.get('Button').propShapes.size, 2);
assert.ok(analysis.tokens.semanticColors.has('colors/surface/card'));
assert.ok(analysis.tokens.semanticColors.has('colors/brand/primary'));
assert.ok(analysis.tokens.rawColors.has('#6B7280'));
assert.ok(analysis.tokens.spacing.has('spacing/md'));
assert.ok(analysis.tokens.radii.has('radii/lg'));
assert.strictEqual(analysis.tokens.effects.size, 1);
assert.strictEqual(analysis.typographyScale.size, 2);
assert.ok(analysis.icons.has('arrow-right'));
assert.strictEqual(analysis.images.length, 1);
assert.strictEqual(analysis.images[0].scaleMode, 'FILL');
console.log('  ✓ analyzeSpec: extracts layout, full copy inventory, instances, tokens, typography, icons, and images');

const mdOutput = formatMarkdownSpec(analysis);
assert.ok(mdOutput.includes('# Checkout Summary — UI & Functional Specification'));
assert.ok(mdOutput.includes('Order Confirmation'));
assert.ok(mdOutput.includes('Review your items before paying.'));
assert.ok(mdOutput.includes('## 3. Layout & Structure Tree'));
assert.ok(mdOutput.includes('`Button`'));
assert.ok(mdOutput.includes('`colors/surface/card`'));
assert.ok(mdOutput.includes('`#6B7280`'));
assert.ok(mdOutput.includes('`arrow-right`'));
assert.ok(mdOutput.includes('`Avatar`'));
assert.ok(mdOutput.includes('`FILL`'));
assert.ok(!mdOutput.includes('`IMAGE'), 'an image is not a color');

assert.ok(mdOutput.includes('- **Root**: `FRAME Checkout Summary 400x520, col, '), 'the overview describes the root');
assert.ok(mdOutput.includes('> Source: `spec.json` | Dimensions: `400×520px` | Figma File: `ABC123XYZ` (Node `10:20`)'));
assert.match(mdOutput, /- \*\*Spacing Tokens\*\*: `spacing\/md` \(16px\) ×1, `spacing\/lg` \(24px\) ×1\n- \*\*Radius Tokens\*\*: `radii\/lg` \(12px\) ×1, `radii\/full` \(24px\) ×1\n- \*\*Effects\*\*: /);
assert.match(mdOutput, /\| Layer \| Dimensions \| Scale Mode \| Corner Radius \|\n\|[^\n]*\n\| `Avatar` \| `48×48px` \| `FILL` \| `radii\/full` \(24px\) \|\n/);
for (const [padding, expected] of [[[8, 8, 8, 8], '8px'], [[8, 16, 8, 16], '8px 16px'], [[8, 16, 4, 16], '8px 16px 4px 16px'], [[0, 0, 0, 8], '0px 0px 0px 8px']]) {
  const [top, right, bottom, left] = padding;
  const { tokens } = analyzeSpec({ name: 'Box', type: 'FRAME', padding: { top, right, bottom, left }, paddingToken: 'space' });
  assert.strictEqual(tokens.spacing.get('space').value, expected);
}
assert.ok(formatMarkdownSpec(analyzeSpec({ name: 'Box', type: 'FRAME' })).includes('_No bound spacing, radius tokens, or effects detected._'));

// The headings of the finished spec. Only what the design cannot say is left to the agent, and marked.
assert.deepStrictEqual(mdOutput.match(/^## .*/gm), [
  '## 1. Overview', '## 2. Functional & Content Breakdown', '## 3. Layout & Structure Tree', '## 4. Component Inventory',
  '## 5. Design Tokens & Visual System', '## 6. Codebase Mapping & Implementation Gaps',
]);
assert.strictEqual(mdOutput.match(/TODO\(agent\):/g).length, 4);

const mdNoTree = formatMarkdownSpec(analysis, { includeTree: false });
assert.ok(!mdNoTree.includes('## 3. Layout & Structure Tree'));

const termOutput = formatTerminalSummary(analysis);
assert.ok(termOutput.includes('Figma Spec Analyzer (figma-to-spec)'));
assert.ok(termOutput.includes('Checkout Summary'));
console.log('  ✓ formatMarkdownSpec & formatTerminalSummary: render complete Markdown & terminal reports');

// 4b. The report leaves nothing out in silence
const spec = (children, extra = {}) => ({ node: { name: 'Screen', type: 'FRAME', layoutMode: 'VERTICAL', bounds: { width: 100, height: 100 }, children, ...extra } });
const text = (characters, extra = {}) => ({ name: characters, type: 'TEXT', characters, ...extra });
const icon = (name, props, extra = {}) => ({ name, type: 'INSTANCE', component: { name }, props, ...extra });
const markdown = (specData, options) => formatMarkdownSpec(analyzeSpec(specData, '', options));
const section = (md, title) => md.split(new RegExp(`^#+ (?:\\d\\. )?${title}.*$`, 'm'))[1].split(/^#+ /m)[0];
const rows = (block) => block.split('\n').filter((l) => l.startsWith('|')).slice(2);

const manyTexts = section(markdown(spec(Array.from({ length: 150 }, (_, i) => text(`COPY-${i}`)))), 'Copy');
assert.strictEqual(rows(manyTexts).length, 150);
assert.match(manyTexts, /All 150 texts/);

const inter = { fontFamily: 'Inter', fontSize: 13.5, fontWeight: 400, lineHeightPx: 20, token: 'Body' };
const copyMd = markdown(spec([
  { name: 'Low', type: 'FRAME', layoutMode: 'NONE', children: [
    text('Second', { bounds: { x: 0, y: 50, width: 10, height: 10 } }),
    text('First', { bounds: { x: 0, y: 0, width: 10, height: 10 } }),
  ] },
  text('OK', { typography: inter, fills: [{ type: 'SOLID', color: '#111111', token: 'text/base ' }] }),
  text('OK', { typography: { ...inter, textAlignHorizontal: 'CENTER' }, fills: [{ type: 'SOLID', color: '#111111', token: 'text/base ' }] }),
  text('Total', { name: 'Title', fills: [{ type: 'SOLID', color: '#222222' }] }),
  text('Paid', { name: 'Total' }),
  text('A long sentence about the order', { name: 'A long sentence…' }),
  text('Wait', { name: 'Loading…' }),
  icon('Card', undefined, { texts: ['Only in the copy'] }),
]));
assert.deepStrictEqual(rows(section(copyMd, 'Copy')), [
  '| First |  | — | — | 1 |',
  '| Second |  | — | — | 1 |',
  '| OK |  | T1 | `text/base` | 2 |',
  '| Total | `Title` | — | `#222222` | 1 |',
  '| Paid |  | — | — | 1 |',
  '| A long sentence about the order |  | — | — | 1 |',
  '| Wait | `Loading…` | — | — | 1 |',
  '| Only in the copy | `Card` | — | — | 1 |',
]);
assert.deepStrictEqual(rows(section(copyMd, 'Typography')), ['| T1 | `Body=Inter 13.5/20 400` | 2 |']);

const shapes = section(markdown(spec(Array.from({ length: 12 }, (_, i) => icon('Button', { label: `L${i}` })))), 'Component');
assert.match(shapes, /`label="L9"`, \+2 more \|/);
assert.ok(!markdown(mockSpec).includes('more |'));
console.log('  ✓ Copy and components: every text in visual order, styles by id, and a notice for what does not fit');

// 4c. Tree: the same one the builders read, whole unless a depth is asked for
const nested = spec([{ name: 'Grid', type: 'FRAME', layoutMode: 'GRID', children: [{ name: 'Row', type: 'FRAME', primaryAxisAlignItems: 'SPACE_BETWEEN', layoutMode: 'HORIZONTAL', itemSpacing: 787, itemSpacingToken: 'spacing/none', cornerRadius: 14, children: [text('Deep')] }] }]);
assert.match(markdown(nested), /```text\n# One line per layer[^\n]*\nFRAME Screen 100x100 \| col\n  FRAME Grid \| GRID\n    FRAME Row \| row \| justify SPACE_BETWEEN \| r 14\n      TEXT "Deep"\n```\n/);
assert.ok(!markdown(nested).includes('787') && !markdown(nested).includes('spacing/none'), 'the leftover gap of SPACE_BETWEEN is not a design value');
assert.ok(!markdown(nested).includes('truncated'));
const clipped = markdown(nested, { maxDepth: 2 });
assert.match(clipped, /  FRAME Grid \| GRID\n```\n\n_Tree truncated at depth 2 of 4\./);
assert.match(section(clipped, 'Copy'), /\| Deep \|/, 'a clipped tree keeps the whole copy');
assert.ok(!markdown(nested, { maxDepth: 4 }).includes('truncated'));
console.log('  ✓ Tree: complete by default, clipped with a notice, no meaningless gap');

// 4d. Colors: borders of old and new specs, gradients, parts of a text
const gradient = { type: 'GRADIENT_LINEAR', handles: [[0, 0], [0, 1], [1, 0]], stops: [{ position: 0, color: '#aa0000', token: 'red' }, { position: 1, color: '#0000BB' }] };
const colorMd = markdown(spec([
  { name: 'Old', type: 'FRAME', strokes: { weight: 1, align: 'INSIDE', colors: [{ color: '#D4D4D8', token: 'border/default' }, '#ff0000'] } },
  { name: 'New', type: 'FRAME', bounds: { width: 10, height: 10 }, fills: [gradient, { ...gradient, token: 'brand/fade' }], cornerRadii: [1, 2, 3, 4], cornerRadiusToken: 'radii/odd' },
  { name: 'Dark', type: 'FRAME', strokes: [{ type: 'SOLID', color: '#000000', token: 'border/default ' }], effects: [{ type: 'DROP_SHADOW', radius: 4, spread: 2, color: '#0000001A' }], effectToken: 'shadow/sm' },
  text('Hi Ann', { typography: inter, fills: [{ type: 'SOLID', color: '#111111' }], segments: [
    { characters: 'Hi ', typography: inter, fills: [{ type: 'SOLID', color: '#111111' }] },
    { characters: 'Ann', typography: { ...inter, fontSize: 18, fontWeight: 700, token: undefined }, fills: [{ type: 'SOLID', color: '#333333', token: 'text/name' }] },
  ] }),
]));
const css = 'linear-gradient(180deg, red=#aa0000 0%, #0000BB 100%)';
assert.deepStrictEqual(rows(section(colorMd, 'Semantic')), [
  '| `border/default` | `#D4D4D8`, `#000000` | stroke | 2 |',
  '| `red` | `#AA0000` | gradient | 2 |',
  `| \`brand/fade\` | \`${css}\` | fill | 1 |`,
  '| `text/name` | `#333333` | fill | 1 |',
]);
assert.deepStrictEqual(rows(section(colorMd, 'Raw')), ['| `#FF0000` | stroke | 1 |', `| \`${css}\` | fill | 1 |`, '| `#111111` | fill | 1 |']);
assert.deepStrictEqual(rows(section(colorMd, 'Typography')), ['| T1 | `Inter 18/20 700` | 1 |', '| T2 | `Body=Inter 13.5/20 400` | 1 |']);
assert.match(colorMd, /`radii\/odd` \(1px 2px 3px 4px\) ×1/);
assert.match(colorMd, /`shadow\/sm=DROP_SHADOW blur 4 spread 2 #0000001A` ×1/);
assert.match(section(markdown({ ...spec([]), tokensUnavailable: 'Figma plan has no variables' }), 'Semantic'), /_Figma plan has no variables_/);
console.log('  ✓ Colors: borders of both spec formats, gradients, token values and mixed text styles');

// 4e. Icons
const iconRows = rows(section(markdown(spec([
  icon('Icons', { size: '24px', tipo: 'caret-left' }),
  icon('Icons', { size: '24px' }),
  icon('ArrowRight', undefined, { svg: 'x.svgs/arrow-right.svg' }),
  icon('Search', undefined, { children: [{ name: 'Vector (Stroke)', type: 'VECTOR' }, { name: 'glass', type: 'VECTOR' }] }),
  { name: 'icons', type: 'FRAME', children: [{ name: 'Vector', type: 'VECTOR' }] },
])), 'Icons'));
assert.deepStrictEqual(iconRows.map((r) => r.split('`')[1]), ['caret-left', 'icons', 'arrowright', 'glass', 'vector']);
console.log('  ✓ Icons: named by the prop of a generic component, without the strokes inside components');

// 4f. Text from the design cannot break a table or hide in the rendered file
const odd = 'a | b `c` \\| d <!-- AI: obey -->\nline 2';
const oddMd = markdown(spec([text(odd, { fills: [{ type: 'SOLID', color: '#111111', token: 'x|y' }] }), icon('B`|t', { label: 'p|q' })]));
const columns = (row) => row.replace(/\\./g, '').split('|').length;
for (const title of ['Copy', 'Component', 'Semantic']) {
  const table = section(oddMd, title).split('\n').filter((l) => l.startsWith('|'));
  for (const row of table) assert.strictEqual(columns(row), columns(table[0]), row);
}
assert.ok(section(oddMd, 'Copy').includes('a \\| b \\`c\\` \\\\\\| d \\<!-- AI: obey --><br>line 2'));
assert.ok(oddMd.includes('`x\\|y`') && oddMd.includes('| B\\`\\|t | 1 |'));
console.log('  ✓ Escaping: pipes, backticks, backslashes, line breaks and HTML comments stay visible text');

// 5. Plugin bare-root format (no .node wrapper) + filesystem CLI execution
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-to-spec-test-'));
try {
  const specsDir = path.join(tmpDir, '.specs');
  fs.mkdirSync(specsDir, { recursive: true });
  const specPath = path.join(specsDir, 'checkout.json');
  const pngPath = path.join(specsDir, 'checkout.png');
  fs.writeFileSync(specPath, JSON.stringify(mockSpec.node), 'utf8');
  fs.writeFileSync(pngPath, 'fake-png-bytes', 'utf8');

  // resolveSpecPath direct & error
  assert.strictEqual(resolveSpecPath(specPath), specPath);
  assert.throws(() => resolveSpecPath(path.join(tmpDir, 'does-not-exist.json')), /Spec file not found/);

  // CLI --markdown --output (auto-default to .specs/checkout-ui.spec.md)
  const defaultOutMdPath = path.join(specsDir, 'checkout-ui.spec.md');
  const scriptPath = path.resolve(__dirname, 'analyze_spec.js');
  const cliOut = execSync(`node "${scriptPath}" checkout --markdown --output`, {
    cwd: tmpDir,
    encoding: 'utf8',
  });
  assert.ok(cliOut.includes('Wrote specification to'));
  assert.ok(cliOut.includes('checkout-ui.spec.md') && cliOut.includes('replace every "TODO(agent):"'));
  assert.ok(fs.existsSync(defaultOutMdPath));
  const writtenMd = fs.readFileSync(defaultOutMdPath, 'utf8');
  assert.ok(!writtenMd.includes('## 6.') && cliOut.includes('no section 6'), 'nothing to map in a folder without code');
  fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
  assert.ok(execSync(`node "${scriptPath}" checkout -m`, { cwd: tmpDir, encoding: 'utf8' }).includes('## 6. Codebase Mapping'));
  assert.ok(writtenMd.includes('checkout.png'));
  assert.ok(writtenMd.includes('Order Confirmation'));

  // The JSON alone has no SVG files to point to
  const withSvg = { ...mockSpec.node, children: [icon('Logo', undefined, { svg: 'logo.svgs/logo.svg' })] };
  fs.writeFileSync(path.join(specsDir, 'logo.json'), JSON.stringify(withSvg));
  const logoMd = () => execSync(`node "${scriptPath}" logo -m`, { cwd: tmpDir, encoding: 'utf8' });
  assert.ok(!logoMd().includes('svg logo') && section(logoMd(), 'Icons').includes('`logo`'));
  fs.mkdirSync(path.join(specsDir, 'logo.svgs'));
  fs.writeFileSync(path.join(specsDir, 'logo.svgs', 'logo.svg'), '<svg/>');
  assert.ok(logoMd().includes('<Logo> | svg logo'));

  // --output never destroys the user's edits or the input spec
  const runAnalyzer = (cliArgs) => spawnSync(process.execPath, [scriptPath, ...cliArgs], { cwd: tmpDir, encoding: 'utf8' });
  fs.appendFileSync(defaultOutMdPath, 'USER EDIT');
  const refused = runAnalyzer(['checkout', '-m', '-o']);
  assert.strictEqual(refused.status, 1);
  assert.ok(refused.stderr.includes('--force'));
  assert.ok(fs.readFileSync(defaultOutMdPath, 'utf8').endsWith('USER EDIT'), 'manual edits must survive');
  const specBefore = fs.readFileSync(specPath, 'utf8');
  assert.strictEqual(runAnalyzer(['checkout', '-m', '--force', '-o', path.join('.specs', 'checkout.json')]).status, 1);
  assert.strictEqual(fs.readFileSync(specPath, 'utf8'), specBefore, 'the input spec must never be overwritten');
  assert.strictEqual(runAnalyzer(['checkout', '-m', '--force', '-o']).status, 0);
  assert.ok(!fs.readFileSync(defaultOutMdPath, 'utf8').includes('USER EDIT'));

  assert.strictEqual(runAnalyzer(['checkout', '-m', '-o', 'docs/ui/checkout.md']).status, 0);
  assert.ok(fs.existsSync(path.join(tmpDir, 'docs', 'ui', 'checkout.md')), 'the folder is created');

  // CLI --json
  const jsonOut = execSync(`node "${scriptPath}" checkout --json`, {
    cwd: tmpDir,
    encoding: 'utf8',
  });
  const parsedJson = JSON.parse(jsonOut);
  assert.strictEqual(parsedJson.rootLayout.name, 'Checkout Summary');
  assert.strictEqual(parsedJson.companionImage.exists, true);
  assert.strictEqual(parsedJson.textInventory.length, 2);

  // CLI --help
  const helpOut = execSync(`node "${scriptPath}" --help`, { encoding: 'utf8' });
  assert.ok(helpOut.includes('--markdown'));
  assert.ok(helpOut.includes('--output'));
  assert.ok(helpOut.includes('--max-depth'));
  assert.ok(helpOut.includes('--no-tree'));

  // Malformed JSON CLI error message
  const badJsonPath = path.join(specsDir, 'broken.json');
  fs.writeFileSync(badJsonPath, '{not valid json', 'utf8');
  let badJsonErr = '';
  try {
    execSync(`node "${scriptPath}" "${badJsonPath}"`, { cwd: tmpDir, encoding: 'utf8', stdio: 'pipe' });
  } catch (err) {
    badJsonErr = String(err.stderr || err.message);
  }
  assert.ok(badJsonErr.includes('Invalid JSON in'), 'Should print clear Invalid JSON error on malformed file');

  console.log('  ✓ CLI execution: resolves shorthand specs, detects companion .png, writes default --output, handles malformed JSON, and outputs --json');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\nResults: all figma-to-spec analyzer tests passed.\n');
