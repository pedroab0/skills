#!/usr/bin/env node

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
// The script keeps its rate limits in the home folder. A test must not touch the real one.
const testHome = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-test-home-'));
process.env.HOME = process.env.USERPROFILE = testHome;
process.on('exit', () => fs.rmSync(testHome, { recursive: true, force: true }));

const {
  decodeEnvBuffer,
  loadEnv,
  parseEnvLine,
  parseFigmaUrl,
  normalizeNodeId,
  getAuthHeaders,
  formatRgba,
  simplifyFills,
  normalizePropKey,
  normalizeComponentProps,
  buildVariableMap,
  pruneFigmaNode,
  parseArguments,
  formatApiError,
  fetchFigmaVariables,
  checkAndApplyRateGate,
  recordRateLimitLockout,
  resetRateGateState,
  loadRateGateState,
} = require('./fetch_figma.js');

let passedTests = 0;
let totalTests = 0;
const pendingTests = [];

function test(name, fn) {
  totalTests++;
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      pendingTests.push(
        res.then(
          () => {
            console.log(`  ✓ ${name}`);
            passedTests++;
          },
          (err) => {
            console.error(`  ✗ ${name}`);
            console.error(`    ${err.message}`);
          }
        )
      );
    } else {
      console.log(`  ✓ ${name}`);
      passedTests++;
    }
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

console.log('--- Running Figma Extractor Unit Tests ---');

// 0. Environment Parsing Tests
test('parseEnvLine: parses double-quoted value and strips trailing comments', () => {
  const line = 'export FIGMA_ACCESS_TOKEN="figd_abc123" # personal token';
  const res = parseEnvLine(line);
  assert.deepStrictEqual(res, { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_abc123' });
});

test('parseEnvLine: parses single-quoted value and strips trailing comments', () => {
  const line = "FIGMA_ACCESS_TOKEN='figd_xyz789' # comment with quotes";
  const res = parseEnvLine(line);
  assert.deepStrictEqual(res, { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_xyz789' });
});

test('parseEnvLine: parses unquoted value and strips trailing comments', () => {
  const line = 'FIGMA_ACCESS_TOKEN=figd_plain_token # dev token';
  const res = parseEnvLine(line);
  assert.deepStrictEqual(res, { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_plain_token' });
});

test('parseEnvLine: parses value containing equal sign', () => {
  const line = 'FIGMA_OAUTH="abc=123=xyz"';
  const res = parseEnvLine(line);
  assert.deepStrictEqual(res, { key: 'FIGMA_OAUTH', val: 'abc=123=xyz' });
});

test('parseEnvLine: returns null for comments, empty lines, and lines without equal sign', () => {
  assert.strictEqual(parseEnvLine('# FIGMA_TOKEN=123'), null);
  assert.strictEqual(parseEnvLine(''), null);
  assert.strictEqual(parseEnvLine('export FIGMA_TOKEN'), null);
});

test('parseEnvLine: parses Windows PowerShell $env: syntax, CRLF, and SetEnvironmentVariable', () => {
  assert.deepStrictEqual(
    parseEnvLine('$env:FIGMA_ACCESS_TOKEN="figd_win_ps1"\r\n'),
    { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_win_ps1' }
  );
  assert.deepStrictEqual(
    parseEnvLine("$Env:FIGMA_ACCESS_TOKEN = 'figd_win_single' # ps comment\r\n"),
    { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_win_single' }
  );
  assert.deepStrictEqual(
    parseEnvLine('${env:FIGMA_TOKEN}="figd_braced"'),
    { key: 'FIGMA_TOKEN', val: 'figd_braced' }
  );
  assert.deepStrictEqual(
    parseEnvLine('[System.Environment]::SetEnvironmentVariable("FIGMA_ACCESS_TOKEN", "figd_sys_env", "User")'),
    { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_sys_env' }
  );
});

test('parseEnvLine: parses Windows CMD set syntax without corrupting SETTINGS/EXPORT keys', () => {
  assert.deepStrictEqual(
    parseEnvLine('set FIGMA_ACCESS_TOKEN=figd_cmd_plain\r\n'),
    { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_cmd_plain' }
  );
  assert.deepStrictEqual(
    parseEnvLine('set "FIGMA_ACCESS_TOKEN=figd_cmd_quoted"'),
    { key: 'FIGMA_ACCESS_TOKEN', val: 'figd_cmd_quoted' }
  );
  assert.deepStrictEqual(
    parseEnvLine('SETTINGS=enabled'),
    { key: 'SETTINGS', val: 'enabled' }
  );
  assert.deepStrictEqual(
    parseEnvLine('EXPORT_MODE=fast'),
    { key: 'EXPORT_MODE', val: 'fast' }
  );
  // Arbitrary PowerShell local variables must not parse as env identifiers
  assert.strictEqual(parseEnvLine('$MaximumHistoryCount = 4096'), null);
});

test('loadEnv & decodeEnvBuffer: loads FIGMA_ vars from UTF-16LE PowerShell profile and ignores non-FIGMA_ vars', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-win-env-'));
  const savedAccess = process.env.FIGMA_ACCESS_TOKEN;
  const savedOther = process.env.UNRELATED_PS_SECRET;
  delete process.env.FIGMA_ACCESS_TOKEN;
  delete process.env.UNRELATED_PS_SECRET;

  try {
    const psDir = path.join(tmpRoot, 'OneDrive', 'Documentos', 'WindowsPowerShell');
    fs.mkdirSync(psDir, { recursive: true });
    const psFile = path.join(psDir, 'Microsoft.PowerShell_profile.ps1');

    const psContent = '$env:FIGMA_ACCESS_TOKEN="figd_utf16_powershell"\r\n$env:UNRELATED_PS_SECRET="should_not_leak"\r\n';
    const utf16WithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(psContent, 'utf16le')]);
    fs.writeFileSync(psFile, utf16WithBom);

    assert.ok(decodeEnvBuffer(utf16WithBom).includes('figd_utf16_powershell'));

    loadEnv({ cwd: tmpRoot, home: tmpRoot });
    assert.strictEqual(process.env.FIGMA_ACCESS_TOKEN, 'figd_utf16_powershell');
    assert.strictEqual(process.env.UNRELATED_PS_SECRET, undefined);

    // Case-insensitive PowerShell $env:figma_access_token normalization
    delete process.env.FIGMA_ACCESS_TOKEN;
    fs.writeFileSync(psFile, '$env:figma_access_token="figd_lowercase_ps"\r\n', 'utf8');
    loadEnv({ cwd: tmpRoot, home: tmpRoot });
    assert.strictEqual(process.env.FIGMA_ACCESS_TOKEN, 'figd_lowercase_ps');

    // Workspace .env must take precedence over shell profile
    delete process.env.FIGMA_ACCESS_TOKEN;
    fs.writeFileSync(path.join(tmpRoot, '.env'), 'FIGMA_ACCESS_TOKEN="figd_from_dotenv"\n', 'utf8');
    loadEnv({ cwd: tmpRoot, home: tmpRoot });
    assert.strictEqual(process.env.FIGMA_ACCESS_TOKEN, 'figd_from_dotenv');
  } finally {
    if (savedAccess !== undefined) process.env.FIGMA_ACCESS_TOKEN = savedAccess;
    else delete process.env.FIGMA_ACCESS_TOKEN;
    if (savedOther !== undefined) process.env.UNRELATED_PS_SECRET = savedOther;
    else delete process.env.UNRELATED_PS_SECRET;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// 1. URL Parsing Tests
test('parseFigmaUrl: extracts fileKey and nodeId with hyphens', () => {
  const url = 'https://www.figma.com/design/1KP9pVQ1ptZzHa3Gcpr6ta/Consulta-e-pagamento?node-id=4023-474&t=abcd';
  const res = parseFigmaUrl(url);
  assert.strictEqual(res.fileKey, '1KP9pVQ1ptZzHa3Gcpr6ta');
  assert.strictEqual(res.nodeId, '4023:474');
});

test('parseFigmaUrl: handles /file/ URL with encoded colon', () => {
  const url = 'https://www.figma.com/file/ABCD1234efgh5678ijkl/Design-System?node-id=0%3A1';
  const res = parseFigmaUrl(url);
  assert.strictEqual(res.fileKey, 'ABCD1234efgh5678ijkl');
  assert.strictEqual(res.nodeId, '0:1');
});

test('parseFigmaUrl: handles /board/ FigJam URL', () => {
  const url = 'https://www.figma.com/board/FigJamKey1234567890/Sticky-Notes?node-id=10-20';
  const res = parseFigmaUrl(url);
  assert.strictEqual(res.fileKey, 'FigJamKey1234567890');
  assert.strictEqual(res.nodeId, '10:20');
});

test('parseFigmaUrl: handles URL without node-id', () => {
  const url = 'https://www.figma.com/design/1KP9pVQ1ptZzHa3Gcpr6ta/App-Design';
  const res = parseFigmaUrl(url);
  assert.strictEqual(res.fileKey, '1KP9pVQ1ptZzHa3Gcpr6ta');
  assert.strictEqual(res.nodeId, null);
});

// 2. Node ID Normalization Tests
test('normalizeNodeId: preserves colons and converts hyphens', () => {
  assert.strictEqual(normalizeNodeId('4023-474'), '4023:474');
  assert.strictEqual(normalizeNodeId('0:1'), '0:1');
  assert.strictEqual(normalizeNodeId('4023:474'), '4023:474');
  assert.strictEqual(normalizeNodeId('0-0'), '0:0');
  assert.strictEqual(normalizeNodeId('0%3A1'), '0:1');
  assert.strictEqual(normalizeNodeId(':123:456:'), '123:456');
  assert.strictEqual(normalizeNodeId(null), null);
});

// 3. Auth Headers Tests
test('getAuthHeaders: legacy PAT uses X-Figma-Token', () => {
  const headers = getAuthHeaders('figma_pat_123456789');
  assert.deepStrictEqual(headers, { 'X-Figma-Token': 'figma_pat_123456789' });
});

test('getAuthHeaders: figd_ PAT token uses X-Figma-Token', () => {
  const headers = getAuthHeaders('figd_abcdef123456');
  assert.deepStrictEqual(headers, { 'X-Figma-Token': 'figd_abcdef123456' });
});

test('getAuthHeaders: Bearer prefix token passes through', () => {
  const headers = getAuthHeaders('Bearer custom_oauth_token');
  assert.deepStrictEqual(headers, { Authorization: 'Bearer custom_oauth_token' });
});

// 4. Color formatting Tests
test('formatRgba: converts solid colors to uppercase HEX', () => {
  assert.strictEqual(formatRgba({ r: 1, g: 0, b: 0, a: 1 }), '#FF0000');
  assert.strictEqual(formatRgba({ r: 0, g: 1, b: 0, a: 1 }), '#00FF00');
  assert.strictEqual(formatRgba({ r: 0, g: 0, b: 1, a: 1 }), '#0000FF');
});

test('formatRgba: converts semi-transparent colors to rgba string', () => {
  const rgba = formatRgba({ r: 0, g: 0.5, b: 1, a: 0.8 });
  assert.strictEqual(rgba, 'rgba(0, 128, 255, 0.8)');
});

test('formatRgba: combines color.a and fill opacity correctly', () => {
  const rgba = formatRgba({ r: 1, g: 0, b: 0, a: 1 }, 0.5);
  assert.strictEqual(rgba, 'rgba(255, 0, 0, 0.5)');
});

test('formatRgba: clamps RGB values below 0 and above 1', () => {
  assert.strictEqual(formatRgba({ r: -0.1, g: 1.2, b: 0.5, a: 1 }), '#00FF80');
});

test('formatRgba: clamps alpha values above 1', () => {
  assert.strictEqual(formatRgba({ r: 1, g: 0, b: 0, a: 1.5 }, 1.2), '#FF0000');
});

// 5. Component Props Normalization Tests
test('normalizePropKey: strips hash and converts to camelCase', () => {
  assert.strictEqual(normalizePropKey('Variant#1234:56'), 'variant');
  assert.strictEqual(normalizePropKey('Has Icon#402:1'), 'hasIcon');
  assert.strictEqual(normalizePropKey('Button Size#999'), 'buttonSize');
  assert.strictEqual(normalizePropKey('state'), 'state');
});

test('normalizePropKey: handles Unicode letters and Portuguese/Spanish accents', () => {
  assert.strictEqual(normalizePropKey('Opção Selecionada'), 'opçãoSelecionada');
  assert.strictEqual(normalizePropKey('Ícone Ativo#123'), 'íconeAtivo');
  assert.strictEqual(normalizePropKey('Configuração Geral'), 'configuraçãoGeral');
  assert.strictEqual(normalizePropKey('Has Icon?'), 'hasIcon');
});

test('normalizeComponentProps: cleans values and keys', () => {
  const rawProps = {
    'Variant#123': { type: 'VARIANT', value: 'Primary' },
    'Has Icon#456': { type: 'BOOLEAN', value: true },
    'Label#789': { type: 'TEXT', value: 'Confirm Order' },
  };
  const cleaned = normalizeComponentProps(rawProps);
  assert.deepStrictEqual(cleaned, {
    variant: 'Primary',
    hasIcon: true,
    label: 'Confirm Order',
  });
});

// 6. Figma Variables / Token Mapping Tests
test('buildVariableMap: formats tokens dictionary and lookup map', () => {
  const mockMeta = {
    variables: {
      'VariableID:100': {
        id: 'VariableID:100',
        name: 'colors/brand/primary',
        resolvedType: 'COLOR',
        variableCollectionId: 'Set:1',
        valuesByMode: { 'Mode:1': { r: 0.1, g: 0.5, b: 0.9, a: 1 } },
      },
      'VariableID:200': {
        id: 'VariableID:200',
        name: 'spacing/md',
        resolvedType: 'FLOAT',
        variableCollectionId: 'Set:1',
        valuesByMode: { 'Mode:1': 16 },
      },
    },
    variableCollections: {
      'Set:1': { id: 'Set:1', name: 'Default', defaultModeId: 'Mode:1' },
    },
  };

  const { varMap, dictionary } = buildVariableMap(mockMeta);
  assert.strictEqual(varMap['VariableID:100'].name, 'colors/brand/primary');
  assert.strictEqual(dictionary.colors['colors/brand/primary'], '#1A80E6');
  assert.strictEqual(dictionary.spacing['spacing/md'], 16);

  const named = (names) => ({ variables: Object.fromEntries(names.map((name) => [name, { name, resolvedType: 'FLOAT', valuesByMode: { m: 1 } }])) });
  const buckets = buildVariableMap(named(['radius/sm', 'font/body', 'z-index'])).dictionary;
  assert.deepStrictEqual(buckets, { colors: {}, spacing: {}, radii: { 'radius/sm': 1 }, typography: { 'font/body': 1 }, other: { 'z-index': 1 } });
});

test('buildVariableMap: uses the default mode, follows aliases and survives a cycle', () => {
  const variable = (name, valuesByMode) => ({ name, resolvedType: 'COLOR', variableCollectionId: 'C:1', valuesByMode });
  const alias = (id) => ({ type: 'VARIABLE_ALIAS', id });
  const white = { r: 1, g: 1, b: 1, a: 1 };
  const { dictionary } = buildVariableMap({
    variables: {
      base: variable('base', { dark: { r: 0, g: 0, b: 0, a: 1 }, light: white }),
      action: variable('action', { light: alias('base') }),
      loopA: variable('loopA', { light: alias('loopB') }),
      loopB: variable('loopB', { light: alias('loopA') }),
    },
    variableCollections: { 'C:1': { defaultModeId: 'light' } },
  });
  assert.deepStrictEqual(dictionary.colors, { base: '#FFFFFF', action: '#FFFFFF', loopA: undefined, loopB: undefined });
});

// 7. AST Pruning & Token Attachment Tests
test('pruneFigmaNode: resolves variables and component instance', () => {
  const instanceNode = {
    id: '4023:474',
    name: 'Primary Button Instance',
    type: 'INSTANCE',
    componentId: 'Comp:10',
    componentProperties: {
      'Variant#1': { type: 'VARIANT', value: 'Primary' },
      'Size#2': { type: 'VARIANT', value: 'Large' },
    },
    layoutMode: 'HORIZONTAL',
    itemSpacing: 12,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 12,
    paddingBottom: 12,
    cornerRadius: 8,
    fills: [
      {
        type: 'SOLID',
        color: { r: 0.1, g: 0.5, b: 0.9, a: 1 },
      },
    ],
    boundVariables: {
      fills: [{ type: 'VARIABLE_ALIAS', id: 'VariableID:100' }],
      itemSpacing: { type: 'VARIABLE_ALIAS', id: 'VariableID:200' },
      cornerRadius: { type: 'VARIABLE_ALIAS', id: 'VariableID:300' },
    },
    absoluteBoundingBox: { width: 140, height: 44, x: 10, y: 20 },
    // Bloated fields:
    fillGeometry: [{ path: 'M0 0' }],
    vectorData: {},
  };

  const context = {
    varMap: {
      'VariableID:100': { name: 'colors/brand/primary', resolvedType: 'COLOR' },
      'VariableID:200': { name: 'spacing/sm', resolvedType: 'FLOAT' },
      'VariableID:300': { name: 'radii/md', resolvedType: 'FLOAT' },
    },
    components: {
      'Comp:10': { id: 'Comp:10', name: 'Variant=Primary, Size=Large', componentSetId: 'Set:Button' },
    },
    componentSets: {
      'Set:Button': { id: 'Set:Button', name: 'Button' },
    },
  };

  const pruned = pruneFigmaNode(instanceNode, context);

  // Component & props resolution
  assert.strictEqual(pruned.component.name, 'Button');
  assert.deepStrictEqual(pruned.props, { variant: 'Primary', size: 'Large' });

  // Token resolution
  assert.strictEqual(pruned.fills[0].color, '#1A80E6');
  assert.strictEqual(pruned.fills[0].token, 'colors/brand/primary');
  assert.strictEqual(pruned.itemSpacingToken, 'spacing/sm');
  assert.strictEqual(pruned.cornerRadiusToken, 'radii/md');

  // Bloated fields stripped
  assert.strictEqual(pruned.fillGeometry, undefined);
  assert.strictEqual(pruned.vectorData, undefined);
});

test('pruneFigmaNode: --shallow-instances collapses children of instances', () => {
  const instanceWithChildren = {
    id: '4023:474',
    name: 'Button',
    type: 'INSTANCE',
    componentProperties: { 'Label#1': { value: 'Click' } },
    absoluteBoundingBox: { width: 120, height: 40 },
    children: [
      { id: '1', name: 'Icon Frame', type: 'FRAME', children: [] },
      { id: '2', name: 'Label', type: 'TEXT', characters: 'Click' },
      { id: '3', name: 'Hint', type: 'TEXT', characters: 'Opens a new tab' },
      { id: '4', name: 'Old', type: 'TEXT', characters: 'Hidden', visible: false },
    ],
  };

  const page = { name: 'Page', type: 'FRAME', children: [instanceWithChildren] };
  const [shallow] = pruneFigmaNode(page, {}, { shallowInstances: true }).children;
  assert.deepStrictEqual(shallow.texts, ['Opens a new tab'], 'copy that no prop carries must survive');
  assert.strictEqual(pruneFigmaNode(instanceWithChildren, {}, { shallowInstances: true }).children.length, 3, 'the selected layer stays whole');
  assert.strictEqual(shallow.type, 'INSTANCE');
  assert.deepStrictEqual(shallow.props, { label: 'Click' });
  assert.strictEqual(shallow.children, undefined);
  assert.strictEqual(shallow.bounds.width, 120);
});

// 8. Argument Parsing Tests
test('parseArguments: --tokens and --shallow-instances flags', () => {
  const argv = [
    'node',
    'fetch_figma.js',
    'https://www.figma.com/design/xyz123/Test?node-id=1-2',
    '--tokens',
    '--shallow-instances',
  ];
  const res = parseArguments(argv);
  assert.strictEqual(res.fileKey, 'xyz123');
  assert.strictEqual(res.tokensOnly, true);
  assert.strictEqual(res.shallowInstances, true);
});

test('parseArguments: --pretty, --include-tokens, and --include-ids flags', () => {
  const argv = [
    'node',
    'fetch_figma.js',
    'https://www.figma.com/design/xyz123/Test?node-id=1-2',
    '--pretty',
    '--include-tokens',
    '--include-ids',
  ];
  const res = parseArguments(argv);
  assert.strictEqual(res.pretty, true);
  assert.strictEqual(res.includeTokens, true);
  assert.strictEqual(res.includeIds, true);
});

test('parseArguments: -i, --image, and -o flags', () => {
  const argv1 = ['node', 'fetch_figma.js', 'https://www.figma.com/design/xyz123/Test?node-id=1-2', '-i'];
  assert.strictEqual(parseArguments(argv1).downloadImage, true);

  const argv2 = ['node', 'fetch_figma.js', 'xyz123', '1:2', '-o', './custom.png'];
  const res2 = parseArguments(argv2);
  assert.strictEqual(res2.fileKey, 'xyz123');
  assert.strictEqual(res2.nodeId, '1:2');
  assert.strictEqual(res2.downloadImage, true);
  assert.strictEqual(res2.imagePath, './custom.png');
});

test('parseArguments: --spec sets atomic specJsonPath and companion imagePath', () => {
  const argv = ['node', 'fetch_figma.js', 'https://www.figma.com/design/xyz123/Test?node-id=1-2', '--spec', 'card'];
  const res = parseArguments(argv);
  assert.strictEqual(res.specName, 'card');
  assert.strictEqual(res.specJsonPath, path.join('.specs', 'card.json'));
  assert.strictEqual(res.imagePath, path.join('.specs', 'card.png'));
  assert.strictEqual(res.downloadImage, false, 'Default --spec must NOT download image to conserve Tier 1 quota');

  const argvWithImage = ['node', 'fetch_figma.js', 'https://www.figma.com/design/xyz123/Test?node-id=1-2', '--spec', 'card', '-i'];
  const resWithImage = parseArguments(argvWithImage);
  assert.strictEqual(resWithImage.specName, 'card');
  assert.strictEqual(resWithImage.downloadImage, true, '--spec with -i must enable image download');

  const argvCustom = ['node', 'fetch_figma.js', 'xyz123', '1:2', '--spec', 'custom/dir/navbar.json'];
  const resCustom = parseArguments(argvCustom);
  assert.strictEqual(resCustom.specJsonPath, path.join('custom', 'dir', 'navbar.json'));
  assert.strictEqual(resCustom.imagePath, path.join('custom', 'dir', 'navbar.png'));
  assert.strictEqual(resCustom.downloadImage, false);
});

test('parseArguments: supports base URL with positional nodeId fallback', () => {
  const argv = [
    'node',
    'fetch_figma.js',
    'https://www.figma.com/design/1KP9pVQ1ptZzHa3Gcpr6ta/Consulta-e-pagamento',
    '4023-474',
  ];
  const res = parseArguments(argv);
  assert.strictEqual(res.fileKey, '1KP9pVQ1ptZzHa3Gcpr6ta');
  assert.strictEqual(res.nodeId, '4023:474');
});

test('parseArguments: URL with node-id preserves its node-id even if extra positional provided', () => {
  const argv = [
    'node',
    'fetch_figma.js',
    'https://www.figma.com/design/1KP9pVQ1ptZzHa3Gcpr6ta/Consulta-e-pagamento?node-id=10-20',
    '99-99',
  ];
  const res = parseArguments(argv);
  assert.strictEqual(res.fileKey, '1KP9pVQ1ptZzHa3Gcpr6ta');
  assert.strictEqual(res.nodeId, '10:20');
});

// 9. ID Stripping & Optimization Tests
test('pruneFigmaNode: omits node id by default and keeps it with includeIds', () => {
  const node = { id: '10:20', name: 'Header', type: 'FRAME' };
  const compact = pruneFigmaNode(node);
  assert.strictEqual(compact.id, undefined);

  const withId = pruneFigmaNode(node, {}, { includeIds: true });
  assert.strictEqual(withId.id, '10:20');
});

// 10. API Error Formatting & 429 Rate Limit Tests
test('formatApiError: formats 429 error with exact retryAfter seconds and policy', () => {
  const err = new Error('Too Many Requests');
  err.statusCode = 429;
  err.retryAfter = 45;
  err.rateLimitType = 'tier_1';

  const res = formatApiError(err);
  assert.strictEqual(res.statusCode, 429);
  assert.strictEqual(res.isRateLimited, true);
  assert.strictEqual(res.retryAfter, 45);
  assert.strictEqual(res.rateLimitType, 'tier_1');
  assert.ok(res.error.includes('Please retry after 45 seconds'));
  assert.ok(res.error.includes('(Policy: tier_1)'));
});

test('formatApiError: formats 429 error without retryAfter using fallback message', () => {
  const err = new Error('Too Many Requests');
  err.statusCode = 429;

  const res = formatApiError(err);
  assert.strictEqual(res.statusCode, 429);
  assert.strictEqual(res.isRateLimited, true);
  assert.strictEqual(res.retryAfter, undefined);
  assert.ok(res.error.includes('Please wait 30-60 seconds before making more requests.'));
});

test('formatApiError: formats 401/403 token expiration error', () => {
  const err = new Error('Unauthorized');
  err.statusCode = 401;

  const res = formatApiError(err);
  assert.strictEqual(res.statusCode, 401);
  assert.strictEqual(res.isTokenExpiredOrInvalid, true);
  assert.ok(res.error.includes('FIGMA_TOKEN_EXPIRED_OR_INVALID'));
});

test('formatApiError: formats 429 error with large retryAfter explaining Starter plan quota', () => {
  const err = new Error('Too Many Requests');
  err.statusCode = 429;
  err.retryAfter = 255590;
  err.rateLimitType = 'high';

  const res = formatApiError(err);
  assert.strictEqual(res.statusCode, 429);
  assert.strictEqual(res.isRateLimited, true);
  assert.strictEqual(res.retryAfter, 255590);
  assert.ok(res.error.includes('Please retry after 255590 seconds'));
  assert.ok(res.error.includes('Starter plan quota'));
  assert.ok(res.error.includes('(Policy: high)'));
});

test('fetchFigmaVariables: handles 403 gracefully and re-throws 429', async () => {
  // Test error handling branch behavior
  const https = require('https');
  const originalGet = https.get;

  // 1. Simulate 403 Forbidden (missing file_variables:read scope)
  const key403 = 'testKey_scope_403';
  resetRateGateState(key403);
  https.get = (options, cb) => {
    const res = {
      statusCode: 403,
      headers: {},
      setEncoding: () => {},
      on: (event, handler) => {
        if (event === 'data') handler('{"status":403,"error":true,"message":"Invalid scope"}');
        if (event === 'end') handler();
      },
    };
    cb(res);
    return { on: () => {}, setTimeout: () => {} };
  };

  try {
    const res403 = await fetchFigmaVariables(key403, {});
    assert.strictEqual(res403, null, '403 on variables should return null fallback');

    // Proactively verify capability caching:
    // With state.variablesSupported === false, a subsequent call must skip the network request
    let getCalled = false;
    https.get = () => {
      getCalled = true;
      throw new Error('Network should not have been called');
    };
    const cachedRes = await fetchFigmaVariables(key403, {});
    assert.strictEqual(cachedRes, null);
    assert.strictEqual(getCalled, false, 'Cached variablesSupported: false must skip network request');
  } finally {
    https.get = originalGet;
    resetRateGateState(key403);
  }

  // 2. Simulate 429 Rate Limit (must re-throw)
  const key429 = 'testKey_rate_429';
  resetRateGateState(key429);
  https.get = (options, cb) => {
    const res = {
      statusCode: 429,
      headers: { 'retry-after': '60' },
      setEncoding: () => {},
      on: (event, handler) => {
        if (event === 'data') handler('{"status":429,"err":"Rate limit"}');
        if (event === 'end') handler();
      },
    };
    cb(res);
    return { on: () => {}, setTimeout: () => {} };
  };

  try {
    let threw = false;
    try {
      await fetchFigmaVariables(key429, {});
    } catch (e) {
      threw = true;
      assert.strictEqual(e.statusCode, 429);
    }
    assert.ok(threw, '429 on variables should be rethrown');
  } finally {
    https.get = originalGet;
    resetRateGateState(key429);
  }
});

// 11. Rate Limit Gate & Circuit Breaker Tests
test('parseArguments: --reset-circuit-breaker, --bypass-rate-gate, and --force flags', () => {
  const res1 = parseArguments(['node', 'fetch.js', 'key123', '--reset-circuit-breaker']);
  assert.strictEqual(res1.resetRateGate, true);

  const res2 = parseArguments(['node', 'fetch.js', 'key123', '--bypass-rate-gate']);
  assert.strictEqual(res2.bypassRateGate, true);

  const res3 = parseArguments(['node', 'fetch.js', 'key123', '--force']);
  assert.strictEqual(res3.force, true);

  const res4 = parseArguments(['node', 'fetch.js', 'key123', '-f']);
  assert.strictEqual(res4.force, true);
});

test('checkAndApplyRateGate & recordRateLimitLockout: enforces circuit breaker lockout', async () => {
  const testFileKey = 'test_locked_file_123';
  resetRateGateState(testFileKey);

  // 1. Initial check on unlocked file should succeed
  await checkAndApplyRateGate(testFileKey, { noWait: true });

  // 2. Record 429 lockout of 300 seconds
  recordRateLimitLockout(testFileKey, 300);
  const state = loadRateGateState();
  assert.ok(state.files[testFileKey].lockedUntil > Date.now());

  // 3. Next check must be blocked by circuit breaker
  let blocked = false;
  try {
    await checkAndApplyRateGate(testFileKey, { noWait: true });
  } catch (err) {
    blocked = true;
    assert.strictEqual(err.isCircuitBreaker, true);
    assert.strictEqual(err.statusCode, 429);
    assert.ok(err.message.includes('FIGMA_CIRCUIT_BREAKER_ACTIVE'));
  }
  assert.ok(blocked, 'Circuit breaker should block requests to locked file');

  // 4. Reset rate gate clears lock
  resetRateGateState(testFileKey);
  let cleared = true;
  try {
    await checkAndApplyRateGate(testFileKey, { noWait: true });
  } catch (_) {
    cleared = false;
  }
  assert.ok(cleared, 'Resetting rate gate should clear lockout');
});

test('formatApiError: formats circuit breaker error with isCircuitBreaker flag', () => {
  const err = new Error('FIGMA_CIRCUIT_BREAKER_ACTIVE: File locked');
  err.isCircuitBreaker = true;
  err.statusCode = 429;
  err.retryAfter = 120;

  const res = formatApiError(err);
  assert.strictEqual(res.isCircuitBreaker, true);
  assert.strictEqual(res.isRateLimited, true);
  assert.strictEqual(res.statusCode, 429);
  assert.strictEqual(res.retryAfter, 120);
  assert.ok(res.error.includes('FIGMA_CIRCUIT_BREAKER_ACTIVE'));
});

test('checkAndApplyRateGate: records request timestamps into sliding window', async () => {
  const testKey = 'test_sliding_window_123';
  resetRateGateState(testKey);

  await checkAndApplyRateGate(testKey, { noWait: true });
  await checkAndApplyRateGate(testKey, { noWait: true });

  const state = loadRateGateState();
  assert.strictEqual(state.files[testKey].timestamps.length, 2);
  resetRateGateState(testKey);
});

test('pruneFigmaNode: collapses pure SVG/vector subtrees, icon instances, and masked image groups', () => {
  const mockScreen = {
    name: 'Hero Section',
    type: 'FRAME',
    layoutMode: 'HORIZONTAL',
    layoutWrap: 'NO_WRAP',
    primaryAxisAlignItems: 'MIN',
    counterAxisAlignItems: 'CENTER',
    rectangleCornerRadii: [0, 0, 0, 0],
    absoluteBoundingBox: { width: 1200, height: 600 },
    children: [
      // 1. Complex imported SVG illustration with vectors + rectangles + clip masks
      {
        name: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><path d="M0 0"/></svg>',
        type: 'FRAME',
        layoutMode: 'NONE',
        absoluteBoundingBox: { width: 400, height: 300 },
        children: [
          { name: 'Clip path', type: 'RECTANGLE', isMask: true, fills: [] },
          { name: 'Rectangle 12', type: 'RECTANGLE', fills: [{ type: 'SOLID', color: { r: 0, g: 0.7, b: 0.5 } }] },
          {
            name: 'Group',
            type: 'GROUP',
            children: [
              { name: 'Vector 1', type: 'VECTOR', fills: [{ type: 'SOLID', color: { r: 0, g: 0.7, b: 0.5 } }] },
              { name: 'Vector 2', type: 'VECTOR', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] },
              { name: 'Boolean', type: 'BOOLEAN_OPERATION', children: [{ name: 'Sub', type: 'VECTOR' }] },
            ],
          },
        ],
      },
      // 2. Icon INSTANCE with internal stroke vectors
      {
        name: 'Icons',
        type: 'INSTANCE',
        componentId: 'comp_icon_1',
        componentProperties: { 'Tipo#12:3': { value: 'arrow-up' } },
        layoutAlign: 'INHERIT',
        absoluteBoundingBox: { width: 24, height: 24 },
        children: [
          { name: 'Vector (Stroke)', type: 'VECTOR', strokes: [{ type: 'SOLID', color: { r: 0, g: 1, b: 0.5 } }], strokeWeight: 2 },
          { name: 'Vector (Stroke)', type: 'VECTOR', strokes: [{ type: 'SOLID', color: { r: 0, g: 1, b: 0.5 } }], strokeWeight: 2 },
        ],
      },
      // 3. Masked Photo Group (zero text/components) -> collapses to single image container
      {
        name: 'Mask group',
        type: 'GROUP',
        absoluteBoundingBox: { width: 280, height: 200 },
        children: [
          { name: 'Mask', type: 'RECTANGLE', isMask: true, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
          { name: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA', type: 'RECTANGLE', fills: [{ type: 'IMAGE' }] },
        ],
      },
      // 4. Hero Banner with IMAGE background AND real UI TEXT -> MUST keep text children!
      {
        name: 'Promo Banner',
        type: 'FRAME',
        fills: [{ type: 'IMAGE' }],
        absoluteBoundingBox: { width: 320, height: 180 },
        children: [
          {
            name: 'Headline',
            type: 'TEXT',
            characters: '50% OFF',
            style: { fontFamily: 'Inter', fontSize: 24, fontWeight: 700, letterSpacing: 0, textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP' },
          },
        ],
      },
    ],
  };

  const context = {
    varMap: {},
    components: { comp_icon_1: { name: 'Tipo=arrow-up', componentSetId: 'set_icons' } },
    componentSets: { set_icons: { name: 'Icons' } },
  };

  const pruned = pruneFigmaNode(mockScreen, context);

  // Default layout noise omitted
  assert.strictEqual(pruned.layoutWrap, undefined);
  assert.strictEqual(pruned.primaryAxisAlignItems, undefined);
  assert.strictEqual(pruned.counterAxisAlignItems, 'CENTER');
  assert.strictEqual(pruned.cornerRadii, undefined);

  // 1. SVG illustration collapsed into 1 leaf VECTOR node with sanitized name
  const svgNode = pruned.children[0];
  assert.strictEqual(svgNode.name, 'SVG');
  assert.strictEqual(svgNode.type, 'VECTOR');
  assert.strictEqual(svgNode.isSvg, true);
  assert.strictEqual(svgNode.children, undefined);
  assert.deepStrictEqual(svgNode.bounds, { width: 400, height: 300 });

  // 2. Icon instance keeps INSTANCE + component + props + inherited stroke color, drops Vector children
  const iconNode = pruned.children[1];
  assert.strictEqual(iconNode.type, 'INSTANCE');
  assert.deepStrictEqual(iconNode.component, { name: 'Icons', variant: 'Tipo=arrow-up' });
  assert.deepStrictEqual(iconNode.props, { tipo: 'arrow-up' });
  assert.strictEqual(iconNode.children, undefined);
  assert.strictEqual(iconNode.fills[0].color, '#00FF80');

  // 3. Masked image group collapsed
  const imgGroup = pruned.children[2];
  assert.strictEqual(imgGroup.children, undefined);
  assert.deepStrictEqual(imgGroup.fills, [{ type: 'IMAGE' }]);

  // 4. Promo banner with IMAGE fill + TEXT preserves its TEXT child
  const banner = pruned.children[3];
  assert.strictEqual(banner.children.length, 1);
  assert.strictEqual(banner.children[0].characters, '50% OFF');
  assert.strictEqual(banner.children[0].typography.letterSpacing, undefined);
  assert.strictEqual(banner.children[0].typography.textAlignHorizontal, undefined);
});

test('figma-plugin code.js: serializeNode prunes SVGs, zeroed cornerRadii/padding, and resolves getMainComponentAsync', async () => {
  const vm = require('vm');
  const pluginCode = fs.readFileSync(path.join(__dirname, '..', 'figma-plugin', 'code.js'), 'utf8');
  let postedMsg = null;

  const mockSelectionNode = {
    name: 'Card Screen',
    type: 'FRAME',
    width: 800,
    height: 400,
    layoutMode: 'VERTICAL',
    primaryAxisAlignItems: 'MIN',
    counterAxisAlignItems: 'MIN',
    layoutWrap: 'NO_WRAP',
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    cornerRadius: 0,
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomRightRadius: 0,
    bottomLeftRadius: 0,
    exportAsync: async () => new Uint8Array([137, 80, 78, 71]),
    children: [
      {
        name: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        type: 'GROUP',
        width: 48,
        height: 48,
        children: [
          { name: 'Vector 1', type: 'VECTOR', width: 48, height: 48, fills: [{ type: 'SOLID', color: { r: 0, g: 0.5, b: 1 } }] },
          { name: 'Rect 1', type: 'RECTANGLE', width: 20, height: 20, fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] },
        ],
      },
      {
        name: 'Action Icon',
        type: 'INSTANCE',
        width: 24,
        height: 24,
        topLeftRadius: 0,
        topRightRadius: 0,
        bottomRightRadius: 0,
        bottomLeftRadius: 0,
        componentProperties: { 'Variant#1:2': { value: 'Check' } },
        getMainComponentAsync: async () => ({
          name: 'Variant=Check',
          parent: { type: 'COMPONENT_SET', name: 'Icon' },
        }),
        children: [
          { name: 'Path', type: 'VECTOR', width: 16, height: 12, strokes: [{ type: 'SOLID', color: { r: 0, g: 0.8, b: 0.4 } }], strokeWeight: 2 },
        ],
      },
      {
        name: 'DT Money',
        type: 'TEXT',
        width: 116,
        height: 41,
        characters: 'DT Money',
        fills: Symbol('figma.mixed'),
        fontName: Symbol('figma.mixed'),
        fontSize: 16,
        fontWeight: Symbol('figma.mixed'),
        lineHeight: { unit: 'PERCENT', value: 160 },
        letterSpacing: { unit: 'PERCENT', value: 0 },
        textAlignHorizontal: 'LEFT',
        textAlignVertical: 'TOP',
        getRangeFills: () => [{ type: 'SOLID', color: { r: 0.88, g: 0.88, b: 0.9 } }],
        getRangeFontName: () => ({ family: 'Roboto', style: 'Bold' }),
        getRangeFontWeight: () => 700,
      },
    ],
  };

  const sandbox = {
    __html__: '',
    console,
    Uint8Array,
    Math,
    Number,
    Object,
    Array,
    Set,
    String,
    figma: {
      showUI: () => {},
      on: () => {},
      notify: () => {},
      currentPage: { selection: [mockSelectionNode] },
      ui: {
        postMessage: (msg) => {
          postedMsg = msg;
        },
        onmessage: null,
      },
    },
  };

  vm.runInNewContext(pluginCode, sandbox);
  // Wait microtasks for async exportCurrentSelection()
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(postedMsg && postedMsg.type === 'SPEC_EXPORTED', 'Plugin should post SPEC_EXPORTED');
  const spec = JSON.parse(JSON.stringify(postedMsg.spec));
  assert.strictEqual(spec.padding, undefined, 'Zero padding must be omitted');
  assert.strictEqual(spec.cornerRadii, undefined, '[0,0,0,0] cornerRadii must be omitted');
  assert.strictEqual(spec.layoutWrap, undefined, 'Default NO_WRAP must be omitted');

  // Group SVG collapsed & base64 layer name cleaned
  assert.strictEqual(spec.children[0].name, 'Image');
  assert.strictEqual(spec.children[0].type, 'VECTOR');
  assert.strictEqual(spec.children[0].isSvg, true);
  assert.strictEqual(spec.children[0].children, undefined);

  // Instance resolved via getMainComponentAsync & vector child collapsed
  assert.strictEqual(spec.children[1].type, 'INSTANCE');
  assert.deepStrictEqual(spec.children[1].component, { name: 'Icon', variant: 'Variant=Check' });
  assert.deepStrictEqual(spec.children[1].props, { variant: 'Check' });
  assert.strictEqual(spec.children[1].children, undefined);

  // Mixed-style TEXT resolves getRange* fallbacks, numeric fontWeight, and PERCENT lineHeightPx
  const mixedText = spec.children[2];
  assert.strictEqual(mixedText.type, 'TEXT');
  assert.strictEqual(mixedText.fills[0].color, '#E0E0E6');
  assert.deepStrictEqual(mixedText.typography, {
    fontFamily: 'Roboto',
    fontStyle: 'Bold',
    fontWeight: 700,
    fontSize: 16,
    lineHeightPx: 26,
  });
});

const pacingTest = () => test('checkAndApplyRateGate: waits 2.5 seconds between calls and stops at 5 calls per minute', async () => {
  const key = 'test_pacing';
  const real = { now: Date.now, setTimeout: global.setTimeout, error: console.error };
  const waits = [];
  let clock = real.now();
  Date.now = () => clock;
  global.setTimeout = (done, ms) => { waits.push(ms); clock += ms; done(); };
  console.error = () => {};
  try {
    for (let i = 0; i < 6; i++) await checkAndApplyRateGate(key);
  } finally {
    Date.now = real.now;
    global.setTimeout = real.setTimeout;
    console.error = real.error;
    resetRateGateState(key);
  }
  assert.deepStrictEqual(waits.slice(0, 4), [2500, 2500, 2500, 2500]);
  assert.strictEqual(waits.slice(4).reduce((a, b) => a + b), 60200 - 4 * 2500, 'the sixth call waits until the first one is a minute old');
});

// It replaces the clock, so it runs when no other test is waiting.
Promise.all(pendingTests).then(pacingTest).then(() => Promise.all(pendingTests)).then(() => {
  console.log(`\nResults: ${passedTests}/${totalTests} tests passed.`);
  if (passedTests !== totalTests) {
    process.exit(1);
  }
});

