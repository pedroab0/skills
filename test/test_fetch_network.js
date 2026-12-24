// Runs the three fetch_figma.js copies as real processes against a local server that misbehaves
// the way networks and Figma do. No request leaves the machine.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

console.log('--- Running Figma Fetch Network Tests ---');

const ROOT = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-network-'));
const requests = []; // { skill, host, url, token }
const scopeFixed = new Set(); // skills whose token may read the variables of file "var403"
const node = { document: { id: '1:2', name: 'Card', type: 'FRAME' }, components: {}, componentSets: {} };

const variables = {
  variables: { 'V:1': { name: 'color/brand', resolvedType: 'COLOR', variableCollectionId: 'C:1', valuesByMode: { m: { r: 1, g: 0, b: 0, a: 1 } } } },
  variableCollections: { 'C:1': { defaultModeId: 'm' } },
};
const branded = { ...node, document: { ...node.document, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, boundVariables: { color: { type: 'VARIABLE_ALIAS', id: 'V:1' } } }] } };

// The file key in the URL picks the behaviour.
const server = http.createServer((req, res) => {
  const { url } = req;
  requests.push({ skill: req.headers['x-skill'], host: req.headers['x-orig-host'], url, token: req.headers['x-figma-token'] });
  const json = (status, body, headers = {}) => {
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  };
  const cutMidBody = () => {
    res.writeHead(200, { 'content-length': 1000 });
    res.write('{"name":');
    setTimeout(() => req.socket.destroy(), 30);
  };
  if (url.startsWith('/cut.png')) return cutMidBody();
  if (url.startsWith('/down.png')) return json(302, {}, { location: 'http://img.example.com/ok.png' });
  if (url.startsWith('/ok.png')) return res.end('NEW-IMAGE');
  if (url.startsWith('/logo.svg')) return res.end('<svg viewBox="0 0 1 1"><path fill="#00B37E" d="M0"/></svg>');
  if (url.startsWith('/v1/images/') && url.includes('format=svg')) {
    return json(200, { images: { '1:2': 'https://img.example.com/logo.svg', 'I1:3;4:5': 'https://img.example.com/logo.svg', '1:9': null } });
  }
  if (url.startsWith('/v1/images/')) {
    return json(200, { images: { '1:2': `https://img.example.com/${(url.match(/img(cut|down)/) || [])[1] || 'ok'}.png` } });
  }
  if (url.includes('/variables/')) {
    if (url.includes('/vars/')) return json(200, { status: 200, meta: variables });
    if (url.includes('var403') && !scopeFixed.has(req.headers['x-skill'])) return json(403, {});
    return url.includes('var429') ? json(429, {}, { 'retry-after': '300' }) : json(200, { status: 200, meta: {} });
  }
  if (url.includes('/files/cut/')) return cutMidBody();
  if (url.includes('/files/otherhost/')) return json(302, {}, { location: 'https://other.example.com/v1/files/ok/nodes?ids=1:2' });
  if (url.includes('/files/downgrade/')) return json(302, {}, { location: 'http://api.figma.com/v1/files/ok/nodes?ids=1:2' });
  if (url.includes('/files/samehost/')) return json(302, {}, { location: '/v1/files/ok/nodes?ids=1:2' });
  return json(200, { name: 'File', nodes: { '1:2': url.includes('/files/vars/') ? branded : node } });
});

const preload = path.join(tmpDir, 'preload.js');
fs.writeFileSync(
  preload,
  `const http = require('http'), https = require('https'), get = http.get;
const local = (o, cb) => get({ ...o, hostname: '127.0.0.1', port: process.env.MOCK_PORT,
  headers: { ...o.headers, 'x-orig-host': o.hostname, 'x-skill': process.env.MOCK_SKILL } }, cb);
http.get = local; https.get = local;`,
);

async function testSkill(skill) {
  const cwd = path.join(tmpDir, skill);
  const home = path.join(cwd, 'home');
  fs.mkdirSync(home, { recursive: true });
  const runWith = (env, ...cliArgs) => runScript('fetch_figma.js', env, ...cliArgs, '--bypass-rate-gate');
  const runScript = (script, env, ...cliArgs) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ['-r', preload, path.join(ROOT, skill, 'scripts', script), ...cliArgs],
        {
          cwd,
          env: { ...process.env, HOME: home, USERPROFILE: home, FIGMA_ACCESS_TOKEN: 'figd_test', MOCK_PORT: server.address().port, MOCK_SKILL: skill, ...env },
        },
      );
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('close', (status) => resolve({ status, out }));
    });
  const run = (...cliArgs) => runWith({}, ...cliArgs);
  const file = (name) => path.join(cwd, name);
  const read = (name) => fs.readFileSync(file(name), 'utf8');
  const hasSpecFlag = skill !== 'figma-to-code';

  // A response cut mid-body is an error, not a silent exit 0
  const cut = await run('cut', '1:2');
  assert.strictEqual(cut.status, 1, `cut response: ${cut.out}`);
  assert.ok(cut.out.includes('Connection closed'), cut.out);

  // A cut image download keeps the existing image and leaves no partial file
  fs.writeFileSync(file('keep.png'), 'OLD-IMAGE');
  const imageCut = await run('imgcut', '1:2', '--force', '-i', '-o', 'keep.png');
  assert.strictEqual(imageCut.status, 0, imageCut.out);
  assert.strictEqual(read('keep.png'), 'OLD-IMAGE');
  assert.ok(imageCut.out.includes('may be outdated'), imageCut.out);
  assert.deepStrictEqual(fs.readdirSync(cwd).sort(), ['home', 'keep.png'], 'no partial file may be left behind');

  // --force refreshes it
  await run('ok', '1:2', '--force', '-i', '-o', 'keep.png');
  assert.strictEqual(read('keep.png'), 'NEW-IMAGE');

  // The token stays on its host, and never travels over a downgraded connection
  assert.strictEqual((await run('otherhost', '1:2', '--no-variables')).status, 0);
  assert.strictEqual((await run('samehost', '1:2', '--no-variables')).status, 0);
  const downgrade = await run('downgrade', '1:2', '--no-variables');
  assert.strictEqual(downgrade.status, 1);
  assert.ok(downgrade.out.includes('Refusing to follow a redirect'), downgrade.out);
  const mine = requests.filter((r) => r.skill === skill);
  const leaked = mine.filter((r) => r.token && r.host !== 'api.figma.com');
  assert.deepStrictEqual(leaked, []);
  assert.ok(mine.some((r) => r.host === 'other.example.com'), 'the redirect must still be followed');
  assert.ok(mine.some((r) => r.url.includes('/files/ok/') && r.host === 'api.figma.com' && r.token), 'a same-host redirect keeps the token');

  // A 429 on variables keeps the node tree, says so, and records the lockout
  const limited = await run('var429', '1:2', ...(hasSpecFlag ? ['--spec', 'limited'] : []));
  assert.strictEqual(limited.status, 0, limited.out);
  const limitedSpec = JSON.parse(hasSpecFlag ? read('.specs/limited.json') : limited.out);
  assert.strictEqual(limitedSpec.node.name, 'Card');
  assert.ok(limitedSpec.tokensUnavailable.includes('300 seconds'));
  assert.ok(limited.out.includes('rate-limited the variables request'));
  const gate = JSON.parse(fs.readFileSync(path.join(home, '.figma_ratelimit.json'), 'utf8'));
  assert.ok(gate.files.var429.lockedUntil > Date.now());

  // "Not supported" is remembered to save calls, but --tokens asks again after the token is fixed
  const variableCalls = () => requests.filter((r) => r.skill === skill && r.url.includes('/var403/variables')).length;
  await run('var403', '1:2');
  await run('var403', '1:2');
  assert.strictEqual(variableCalls(), 1);
  scopeFixed.add(skill);
  assert.strictEqual((await run('var403', '--tokens')).status, 0);
  await run('var403', '1:2');
  assert.strictEqual(variableCalls(), 3);

  // An image redirected to http is refused too
  const imageDowngrade = await run('imgdown', '1:2', '-i', '-o', 'down.png');
  assert.ok(imageDowngrade.out.includes('Refusing to follow a redirect'), imageDowngrade.out);
  assert.ok(!fs.existsSync(file('down.png')));

  if (hasSpecFlag) {
    // A saved spec is reused without a token, but never for another design
    await run('ok', '1:2', '--spec', 'saved/reuse');
    const saved = JSON.parse(read('saved/reuse.json'));
    assert.deepStrictEqual([saved.fileKey, saved.nodeId], ['ok', '1:2']);
    const mineNow = () => requests.filter((r) => r.skill === skill);
    const calls = mineNow().length;
    const reused = await runWith({ FIGMA_ACCESS_TOKEN: '' }, 'ok', '1:2', '--spec', 'saved/reuse');
    assert.ok(reused.status === 0 && reused.out.includes('Reusing local'), reused.out);
    for (const other of [['other', '1:2'], ['ok', '7:7'], ['ok'], ['ok', '1:2', '--tokens']]) {
      const conflict = await run(...other, '--spec', 'saved/reuse');
      assert.ok(conflict.status === 1 && conflict.out.includes('SPEC_NAME_CONFLICT'), conflict.out);
    }
    assert.strictEqual(mineNow().length, calls, 'none of these may spend a call');
    // Only the preview is missing: fetch the preview, not the design
    assert.strictEqual((await run('ok', '1:2', '--spec', 'saved/reuse', '-i')).status, 0);
    assert.deepStrictEqual(mineNow().slice(calls).map((r) => r.url.split('?')[0]), ['/v1/images/ok', '/ok.png']);
    assert.strictEqual(read('saved/reuse.png'), 'NEW-IMAGE');
  }

  if (!hasSpecFlag) {
    // --tree replaces the JSON, but keeps the preview path and both warnings
    const tree = await run('ok', '1:2', '--tree', '-i', '-o', 'tree.png');
    assert.strictEqual(tree.status, 0, tree.out);
    assert.match(tree.out, /^# Preview: .*tree\.png\n#.*\nFRAME Card\n$/);
    const warned = await run('imgcut-var429', '1:2', '--tree', '--force', '-i', '-o', 'tree.png');
    // --svg saves several components with one API call, and spends none when a target is unusable
    const imageCalls = () => requests.filter((r) => r.skill === skill && r.url.includes('format=svg'));
    const saved = await run('ok', '--svg', '1:2=icons/Logo.tsx', '--svg', 'I1:3;4:5=icons/Seal.tsx');
    assert.strictEqual(saved.status, 0, saved.out);
    assert.match(saved.out, /^✔ icons\/Logo\.tsx .*currentColor.*\n✔ icons\/Seal\.tsx .*\nImport these/);
    assert.ok(!saved.out.includes('<path') && read('icons/Seal.tsx').includes('export function Seal'));
    assert.deepStrictEqual(imageCalls().map((r) => decodeURIComponent(r.url)), ['/v1/images/ok?ids=1:2,I1:3;4:5&format=svg']);
    const again = await run('ok', '--svg', '1:2=icons/Logo.tsx');
    assert.strictEqual(again.status, 1);
    assert.ok(again.out.includes('already exists'), again.out);
    assert.strictEqual(imageCalls().length, 1);
    const none = await run('ok', '--svg', '1:9=icons/None.tsx');
    assert.ok(none.status === 1 && none.out.includes('no SVG for \\"1:9\\"'), none.out);
    assert.match(warned.out, /# WARNING: Figma rate-limited the variables request[^]*# WARNING: Failed to download image preview[^]*\nFRAME Card\n$/);

    // read_design.js: a link costs one call, unless .specs/ has a spec of that frame
    const link = 'https://www.figma.com/design/ok/App?node-id=1-2';
    const mineNow = () => requests.filter((r) => r.skill === skill && r.url.includes('/nodes')).length;
    const readDesign = (env, ...cliArgs) => runScript('read_design.js', env, ...cliArgs);
    let calls = mineNow();
    const fetched = await readDesign({}, link, '--no-variables');
    assert.ok(fetched.status === 0 && /\nFRAME Card\n$/.test(fetched.out), fetched.out);
    assert.strictEqual(mineNow(), ++calls);
    fs.mkdirSync(file('.specs/home.svgs'), { recursive: true });
    fs.writeFileSync(file('.specs/home.svgs/logo.svg'), '<svg viewBox="0 0 1 1"><path fill="#00B37E" d="M0"/></svg>');
    fs.writeFileSync(file('.specs/home.json'), JSON.stringify({ name: 'Local card', type: 'FRAME', nodeId: '1:2', children: [{ name: 'logo', type: 'VECTOR', svg: 'home.svgs/logo.svg' }] }));
    const local = await readDesign({ FIGMA_ACCESS_TOKEN: '' }, link);
    assert.ok(local.status === 0 && local.out.includes('0 API calls. It does not say which Figma file') && local.out.includes('FRAME Local card'), local.out);
    assert.strictEqual(mineNow(), calls);
    const forced = await readDesign({}, link, '--force', '--no-variables');
    assert.ok(forced.out.includes('FRAME Card'), forced.out);
    assert.strictEqual(mineNow(), ++calls);
    for (const [url, message] of [['https://www.figma.com/design/ok/App', /link to one frame/], ['https://www.figma.com/community', /not a link to a Figma design/]]) {
      const refusedLink = await readDesign({}, url);
      assert.ok(refusedLink.status === 1 && message.test(refusedLink.out), refusedLink.out);
    }
    assert.strictEqual(mineNow(), calls, 'none of these may spend a call');

    // save_svgs.js takes the same link: a node id comes from the API tree, a name from the local spec
    const svgCalls = imageCalls().length;
    const named = await runScript('save_svgs.js', { FIGMA_ACCESS_TOKEN: '' }, link, 'logo=icons/Named.tsx');
    assert.ok(named.status === 0 && read('icons/Named.tsx').includes('function Named'), named.out);
    assert.strictEqual(imageCalls().length, svgCalls);
    const byId = await runScript('save_svgs.js', {}, link, '1:2=icons/ById.tsx', 'I1:3;4:5=icons/ByOther.tsx');
    assert.ok(byId.status === 0 && read('icons/ByOther.tsx').includes('function ByOther'), byId.out);
    assert.strictEqual(imageCalls().length, svgCalls + 1);
  }

  if (hasSpecFlag) {
    // Token names reach the layers; the whole list of tokens only on request
    const saveVars = async (...cliArgs) => {
      assert.strictEqual((await run('vars', ...cliArgs, '--spec', './vars', '--force')).status, 0);
      const saved = JSON.parse(read('vars.json'));
      fs.unlinkSync(file('vars.json'));
      return saved;
    };
    const tokens = { colors: { 'color/brand': '#FF0000' }, spacing: {}, radii: {}, typography: {}, other: {} };
    const plain = await saveVars('1:2');
    assert.deepStrictEqual([plain.node.fills[0].token, plain.tokens], ['color/brand', undefined]);
    assert.deepStrictEqual((await saveVars('1:2', '--include-tokens')).tokens, tokens);
    assert.deepStrictEqual(await saveVars('--tokens'), { fileKey: 'vars', tokens });

    // Reusing that spec later repeats the warning
    assert.ok((await run('var429', '1:2', '--spec', 'limited')).out.includes('token names are missing'));

    // The spec survives a failed image download
    const specImageCut = await run('imgcut', '1:2', '--spec', 'withimage', '-i');
    assert.strictEqual(specImageCut.status, 0, specImageCut.out);
    assert.ok(specImageCut.out.includes('Failed to download image preview'), specImageCut.out);
    assert.strictEqual(JSON.parse(read('.specs/withimage.json')).node.name, 'Card');
    assert.deepStrictEqual(fs.readdirSync(file('.specs')).sort(), ['limited.json', 'withimage.json']);

    // --force -i refreshes the preview next to the spec
    fs.writeFileSync(file('.specs/withimage.png'), 'OLD-IMAGE');
    await run('ok', '1:2', '--spec', 'withimage', '--force', '-i');
    assert.strictEqual(read('.specs/withimage.png'), 'NEW-IMAGE');

    // --force only replaces specs, and finds out before spending an API call
    fs.writeFileSync(file('package.json'), '{"name":"app","type":"module"}');
    const callsBefore = requests.filter((r) => r.skill === skill).length;
    const refused = await run('ok', '1:2', '--spec', './package', '--force');
    assert.strictEqual(refused.status, 1);
    assert.ok(refused.out.includes('SPEC_PATH_NOT_A_SPEC'), refused.out);
    assert.strictEqual(read('package.json'), '{"name":"app","type":"module"}');
    assert.strictEqual(requests.filter((r) => r.skill === skill).length, callsBefore);
    fs.writeFileSync(file('app-tokens.json'), '{"tokens":{"mine":1}}');
    assert.strictEqual((await run('ok', '1:2', '--spec', './app-tokens', '--force')).status, 1, "the app's own tokens file is not a spec");
    fs.writeFileSync(file('.specs/utf16.json'), Buffer.from('\ufeff{"name":"Card","type":"FRAME"}', 'utf16le'));
    assert.strictEqual((await run('ok', '1:2', '--spec', 'utf16', '--force')).status, 0, 'a UTF-16 spec is a spec');
    fs.writeFileSync(file('.specs/plugin.json'), '{"name":"Card","type":"FRAME"}');
    assert.strictEqual((await run('ok', '1:2', '--spec', 'plugin', '--force')).status, 0, 'a plugin export is a spec');
  }
  console.log(`  ✓ ${skill}: survives cut connections, 429s and redirects without losing files or the token`);
}

server.listen(0, '127.0.0.1', async () => {
  let failed = false;
  try {
    assert.strictEqual(
      fs.readFileSync(path.join(ROOT, 'figma-extractor/scripts/fetch_figma.js'), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'figma-to-spec/scripts/fetch_figma.js'), 'utf8'),
      'figma-extractor and figma-to-spec must ship the same fetch_figma.js',
    );
    await Promise.all(['figma-extractor', 'figma-to-spec', 'figma-to-code'].map(testSkill));
  } catch (err) {
    failed = true;
    console.error(err);
  }
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (failed) process.exit(1);
  console.log('\nResults: Figma fetch network tests passed.\n');
});
