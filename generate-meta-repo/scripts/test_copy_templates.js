const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { copyTemplates, parseArgs, TEMPLATE_ENTRIES } = require('./copy_templates.js');

console.log('--- Running Generate Meta-Repo Templates & Copier Unit Tests ---');

const SCRIPT_PATH = path.join(__dirname, 'copy_templates.js');
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-repo-test-'));

function runNode(script, args = [], cwd = tmpBase) {
  return execFileSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

try {
  // 1. parseArgs & --help
  assert.deepStrictEqual(parseArgs(['./ws']), {
    targetDir: './ws',
    force: false,
    noCi: false,
    dryRun: false,
    help: false,
  });
  assert.deepStrictEqual(parseArgs(['./ws', '-f', '--no-ci', '--dry-run']), {
    targetDir: './ws',
    force: true,
    noCi: true,
    dryRun: true,
    help: false,
  });
  assert.throws(() => parseArgs(['./ws', '--unknown']), /Unknown option/);

  const helpOutput = runNode(SCRIPT_PATH, ['--help']);
  assert.ok(helpOutput.includes('--force, -f'));
  assert.ok(helpOutput.includes('--no-ci'));
  assert.ok(helpOutput.includes('--dry-run'));
  console.log('  ✓ parseArgs & --help: parses flags cleanly and prints documented options');

  // 2. Greenfield copy + Evolution Mode skip-existing + --force overwrite
  const wsDir = path.join(tmpBase, 'ws-greenfield');
  const drySummary = copyTemplates(wsDir, { dryRun: true });
  assert.strictEqual(drySummary.copied.length, TEMPLATE_ENTRIES.length);
  assert.ok(!fs.existsSync(wsDir), 'dry-run must not create target files');

  const firstCopy = copyTemplates(wsDir);
  assert.strictEqual(firstCopy.copied.length, 5);
  assert.strictEqual(firstCopy.skipped.length, 0);
  assert.ok(fs.existsSync(path.join(wsDir, 'scripts', 'bootstrap.mjs')));
  assert.ok(fs.existsSync(path.join(wsDir, 'scripts', 'run.mjs')));
  assert.ok(fs.existsSync(path.join(wsDir, 'scripts', 'install-cli.mjs')));
  assert.ok(fs.existsSync(path.join(wsDir, 'scripts', 'check-manifest.mjs')));
  assert.ok(fs.existsSync(path.join(wsDir, '.github', 'workflows', 'meta-repo.yml')));

  // Simulate user customization in Evolution Mode
  const customMarker = '// user-custom-edit\n';
  const bootstrapPath = path.join(wsDir, 'scripts', 'bootstrap.mjs');
  fs.writeFileSync(bootstrapPath, customMarker + fs.readFileSync(bootstrapPath, 'utf8'));

  const secondCopy = copyTemplates(wsDir);
  assert.strictEqual(secondCopy.copied.length, 0);
  assert.strictEqual(secondCopy.skipped.length, 5);
  assert.ok(fs.readFileSync(bootstrapPath, 'utf8').startsWith(customMarker), 'Evolution Mode must preserve customized scripts');

  const forcedCopy = copyTemplates(wsDir, { force: true });
  assert.strictEqual(forcedCopy.copied.length, 5);
  assert.ok(!fs.readFileSync(bootstrapPath, 'utf8').startsWith(customMarker), '--force must overwrite customized scripts');

  // --no-ci skips workflow file
  const noCiDir = path.join(tmpBase, 'ws-no-ci');
  const noCiSummary = copyTemplates(noCiDir, { noCi: true });
  assert.strictEqual(noCiSummary.copied.length, 4);
  assert.ok(!fs.existsSync(path.join(noCiDir, '.github', 'workflows', 'meta-repo.yml')));
  console.log('  ✓ copyTemplates: greenfield copy, dry-run, Evolution skip protection, --force, and --no-ci');

  // 3. check-manifest.mjs: valid manifest including Companion IaC parent grouping
  fs.writeFileSync(path.join(wsDir, '.gitignore'), '/apps/\n/services/\n/legacy/\n.specs/\n');
  fs.writeFileSync(
    path.join(wsDir, 'repos.json'),
    JSON.stringify(
      {
        version: 1,
        repos: [
          {
            name: 'web-portal',
            path: 'apps/web-portal/web-portal',
            remote: 'git@github.com:acme/web-portal.git',
            category: 'frontend',
            product: 'checkout',
            port: 3000,
            run: 'host',
            dev: 'pnpm dev',
            companion: 'web-portal-iac',
          },
          {
            name: 'web-portal-iac',
            path: 'apps/web-portal/web-portal-iac',
            remote: 'git@github.com:acme/web-portal-iac.git',
            category: 'iac',
            product: 'checkout',
            companionOf: 'web-portal',
          },
          {
            name: 'checkout-api',
            path: 'services/checkout',
            remote: null,
            category: 'backend',
            product: 'checkout',
            port: 4001,
            run: 'docker',
          },
          {
            name: 'legacy-monolith',
            path: 'legacy/monolith',
            remote: 'git@github.com:acme/legacy-monolith.git',
            category: 'legacy',
            branch: 'master',
          },
        ],
      },
      null,
      2,
    ),
  );

  const validOut = runNode(path.join(wsDir, 'scripts', 'check-manifest.mjs'), [], wsDir);
  assert.ok(validOut.includes('Valid manifest (4 repositories)'));
  console.log('  ✓ check-manifest.mjs: accepts valid manifest with companion IaC sibling pair');

  // 4. check-manifest.mjs: catches nested Git repos, missing .gitignore, dangling companion, duplicate port
  const badDir = path.join(tmpBase, 'ws-bad');
  copyTemplates(badDir, { noCi: true });
  fs.writeFileSync(path.join(badDir, '.gitignore'), '/apps/\n');
  fs.writeFileSync(
    path.join(badDir, 'repos.json'),
    JSON.stringify({
      version: 1,
      repos: [
        { name: 'frontend', path: 'apps/frontend', category: 'frontend', port: 3000, run: 'host', companion: 'missing-iac' },
        { name: 'frontend-iac', path: 'apps/frontend/iac', category: 'iac' },
        { name: 'api', path: 'services/api', category: 'backend', port: 3000, run: 'docker' },
      ],
    }),
  );

  let badStderr = '';
  try {
    runNode(path.join(badDir, 'scripts', 'check-manifest.mjs'), [], badDir);
    assert.fail('check-manifest.mjs should fail on invalid manifest');
  } catch (err) {
    badStderr = err.stderr ? err.stderr.toString() : '';
  }
  assert.ok(badStderr.includes('nested repository path'), 'must reject nested repo paths');
  assert.ok(badStderr.includes("'/services/' is missing from .gitignore"), 'must reject missing .gitignore prefix');
  assert.ok(badStderr.includes("companion 'missing-iac' not found"), 'must reject dangling companion reference');
  assert.ok(badStderr.includes('duplicate port: 3000'), 'must reject duplicate ports');
  console.log('  ✓ check-manifest.mjs: catches nested repos, missing .gitignore, dangling companion, and duplicate ports');

  // 5. bootstrap.mjs --dry-run: filters, legacy exclusion, --https, and remote: null skip
  const bootDefault = runNode(path.join(wsDir, 'scripts', 'bootstrap.mjs'), ['--dry-run'], wsDir);
  assert.ok(bootDefault.includes('[CLONE]  web-portal'));
  assert.ok(bootDefault.includes('[CLONE]  web-portal-iac'));
  assert.ok(bootDefault.includes('skipped: checkout-api (no remote)'));
  assert.ok(!bootDefault.includes('legacy-monolith'), 'default bootstrap must exclude legacy repos');

  const bootIacHttps = runNode(path.join(wsDir, 'scripts', 'bootstrap.mjs'), ['--category=iac', '--https', '--dry-run'], wsDir);
  assert.ok(bootIacHttps.includes('https://github.com/acme/web-portal-iac.git'));
  assert.ok(!bootIacHttps.includes('web-portal ->'));

  const bootLegacy = runNode(path.join(wsDir, 'scripts', 'bootstrap.mjs'), ['--legacy', '--dry-run'], wsDir);
  assert.ok(bootLegacy.includes('--branch master'));
  assert.ok(bootLegacy.includes('legacy-monolith'));
  console.log('  ✓ bootstrap.mjs: dry-run honors legacy exclusion, --category=iac, --https, --legacy, and remote: null');

  // 6. run.mjs: dynamic usage output and unknown service guard
  const runList = runNode(path.join(wsDir, 'scripts', 'run.mjs'), [], wsDir);
  assert.ok(runList.includes('web-portal'));
  assert.ok(runList.includes('checkout-api'));
  assert.ok(runList.includes('make run S="web-portal checkout-api"'));

  let unknownErr = '';
  try {
    runNode(path.join(wsDir, 'scripts', 'run.mjs'), ['nonexistent-svc'], wsDir);
    assert.fail('run.mjs should fail on unknown service');
  } catch (err) {
    unknownErr = err.stderr ? err.stderr.toString() : '';
  }
  assert.ok(unknownErr.includes('Unknown service(s): nonexistent-svc'));
  console.log('  ✓ run.mjs: lists runnable services dynamically and rejects unknown service names');

  // 7. check-manifest.mjs + bootstrap.mjs: values that would reach git, the shell or CI logs
  const script = (dir, name, args = [], env = {}) =>
    spawnSync(process.execPath, [path.join(dir, 'scripts', name), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
  const writeManifest = (dir, repos) => fs.writeFileSync(path.join(dir, 'repos.json'), JSON.stringify({ version: 1, repos }));
  const newWorkspace = (name) => {
    const dir = path.join(tmpBase, name);
    copyTemplates(dir, { noCi: true });
    fs.writeFileSync(path.join(dir, '.gitignore'), '/apps/\n');
    return fs.realpathSync(dir);
  };
  const unsafeDir = newWorkspace('ws-unsafe');
  for (const unsafe of [
    { path: 'apps/$(touch PWNED)' },
    { path: 'apps/with space' },
    { path: 'apps/../../escaped' },
    { path: 'apps/./api' },
    { path: '-apps/api' },
    { remote: '--upload-pack=touch OPTPWN;false' },
    { remote: 'https://user:ghp_SECRET@github.com/acme/api.git' },
    { remote: 'https://ghp_SECRET@github.com/acme/api.git' },
    { remote: 'ssh://user:ghp_SECRET@example.com/acme/api.git' },
    { branch: '--orphan=zz' },
    { ref: '--orphan=zz' },
  ]) {
    writeManifest(unsafeDir, [{ name: 'api', path: 'apps/api', category: 'backend', remote: null, ...unsafe }]);
    for (const [name, args] of [['check-manifest.mjs', []], ['bootstrap.mjs', ['--dry-run']]]) {
      const res = script(unsafeDir, name, args);
      assert.strictEqual(res.status, 1, `${name} must reject ${JSON.stringify(unsafe)}`);
      assert.ok(res.stderr.includes('Invalid manifest'), res.stderr);
      assert.ok(!(res.stdout + res.stderr).includes('ghp_SECRET'), 'a secret must never be printed');
    }
  }
  for (const remote of ['git@github.com:acme/api.git', 'ssh://git@github.com:22/acme/api.git', 'https://github.com/acme/api.git']) {
    writeManifest(unsafeDir, [{ name: 'api', path: 'apps/serviço.v2/api', category: 'backend', remote }]);
    assert.strictEqual(script(unsafeDir, 'check-manifest.mjs').status, 0, `${remote} must be accepted`);
  }
  writeManifest(unsafeDir, [{ name: 'api', path: 'apps/@acme/.api', category: 'backend' }]);
  assert.strictEqual(script(unsafeDir, 'check-manifest.mjs').status, 0);
  console.log('  ✓ check-manifest.mjs & bootstrap.mjs: reject credentials, options and unsafe paths before running git');

  // 7b. check-manifest.mjs: the files that repeat the manifest, each compared only when it exists
  const drift = (files) => {
    for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(wsDir, file), content);
    const res = script(wsDir, 'check-manifest.mjs');
    assert.strictEqual(script(wsDir, 'check-manifest.mjs', ['--manifest-only']).status, 0, 'drift must not stop a clone');
    return res.stderr.split('\n').slice(1).map((l) => l.replace(/^ {2}- /, '')).filter(Boolean);
  };
  const editor = (...folders) => `{\n  // { "path": "apps/commented-out" }\n  "folders": [${folders.map((p) => `{ "path": "${p}" }`)}], "settings": { "shell": { "path": "bash" } }\n}`;
  const inSync = {
    'docker-compose.dev.yml': 'services:\n  checkout-api:\n    image: x\n',
    'README.md': '| web-portal | `3000` |\n| checkout-api | `4001` |\n',
    'acme.code-workspace': editor('docs', './apps/web-portal/', 'services/checkout/src'),
  };
  assert.deepStrictEqual(drift({ ...inSync, 'acme.code-workspace': editor('docs', './apps/web-portal/', 'services/checkout') }), []);
  assert.deepStrictEqual(drift(inSync), ["checkout-api: 'services/checkout' is missing from the folders of acme.code-workspace"]);
  assert.deepStrictEqual(
    drift({
      'docker-compose.dev.yml': 'services:\n  other:\n    depends_on:\n      checkout-api: { condition: service_started }\n',
      'README.md': '| web-portal | 13000 |\n| checkout-api | 4001 |\n',
      'acme.code-workspace': editor('.', 'apps/retired'),
    }),
    [
      'web-portal: port 3000 is missing from README.md',
      'checkout-api: runs in docker but is not a service in docker-compose.dev.yml',
      "the editor workspace opens 'apps/retired', which is not in repos.json",
    ],
  );
  assert.deepStrictEqual(drift({ ...inSync, 'docker-compose.dev.yml': 'include:\n  - api.yml\n', 'acme.code-workspace': editor('apps/web-portal', 'services') }), []);
  console.log('  ✓ check-manifest.mjs: finds Compose, README and editor files that no longer match the manifest');

  // 8. bootstrap.mjs: a pinned ref is applied to existing clones, and never at the cost of local work
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: path.join(tmpBase, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  fs.writeFileSync(gitEnv.GIT_CONFIG_GLOBAL, '[user]\n  name = Test\n  email = test@example.com\n[init]\n  defaultBranch = main\n');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const origin = path.join(tmpBase, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet');
  const commit = (cwd, content) => {
    fs.writeFileSync(path.join(cwd, 'file.txt'), content);
    git(cwd, 'add', '.');
    git(cwd, 'commit', '--quiet', '-m', content);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const v1 = commit(origin, 'one');
  git(origin, 'tag', 'v1');
  fs.writeFileSync(path.join(origin, '.gitignore'), 'local.env\n');
  const v2 = commit(origin, 'two');
  git(origin, 'checkout', '--quiet', '-b', 'tracks-env', 'v1');
  fs.writeFileSync(path.join(origin, 'local.env'), 'from the repository');
  fs.mkdirSync(path.join(origin, 'release'));
  fs.writeFileSync(path.join(origin, 'release', 'notes.txt'), 'notes');
  commit(origin, 'env');
  git(origin, 'tag', 'v0-env');
  git(origin, 'checkout', '--quiet', 'main');

  const pinDir = newWorkspace('ws-pin');
  const clone = path.join(pinDir, 'apps', 'api');
  const pin = (ref) => writeManifest(pinDir, [{ name: 'api', path: 'apps/api', category: 'backend', remote: origin, ref }]);
  const bootstrap = () => script(pinDir, 'bootstrap.mjs', [], gitEnv);
  pin('nope');
  assert.strictEqual(bootstrap().status, 1);
  assert.strictEqual(bootstrap().status, 1, 'a failed pin must fail again on the next run');
  pin('v1');
  assert.strictEqual(bootstrap().status, 0);
  assert.strictEqual(git(clone, 'rev-parse', 'HEAD'), v1, 'an existing clone must move to the pinned ref');
  assert.strictEqual(bootstrap().status, 0);
  pin(v2);
  fs.writeFileSync(path.join(clone, 'file.txt'), 'uncommitted');
  assert.strictEqual(bootstrap().status, 1);
  assert.strictEqual(fs.readFileSync(path.join(clone, 'file.txt'), 'utf8'), 'uncommitted');
  const unreferenced = commit(clone, 'committed on a detached HEAD');
  assert.strictEqual(bootstrap().status, 1);
  assert.strictEqual(git(clone, 'rev-parse', 'HEAD'), unreferenced, 'commits on no branch must not be left behind');
  git(clone, 'branch', 'keep');
  assert.strictEqual(bootstrap().status, 0);
  assert.strictEqual(git(clone, 'rev-parse', 'HEAD'), v2);
  fs.writeFileSync(path.join(clone, 'local.env'), 'my secrets');
  pin('v0-env');
  assert.strictEqual(bootstrap().status, 1);
  assert.strictEqual(fs.readFileSync(path.join(clone, 'local.env'), 'utf8'), 'my secrets', 'ignored files must survive');
  fs.unlinkSync(path.join(clone, 'local.env'));
  assert.strictEqual(bootstrap().status, 0);
  pin('release');
  assert.strictEqual(bootstrap().status, 1, 'a folder name is not a ref');
  console.log('  ✓ bootstrap.mjs: moves existing clones to the pinned ref without discarding work');

  // 9. install-cli.mjs: workspaces share one rc file without touching each other or the user's lines
  if (process.platform === 'win32') {
    console.log('  - install-cli.mjs & Makefile: skipped on Windows (they need a POSIX shell)');
  } else {
    testInstallCli();
    testMakefile();
  }

  function testInstallCli() {
    const home = path.join(tmpBase, 'home');
    fs.mkdirSync(home);
    const rc = path.join(home, '.zshrc');
    const cliEnv = { HOME: home, ZDOTDIR: home, SHELL: '/bin/zsh' };
    const [wsA, wsB] = [newWorkspace('ws-cli-a'), newWorkspace('ws-cli-b')];
    const userLines = 'export ONE=1\n\n\n\ncat <<EOF\na\n\n\n\nb\nEOF\n';
    const legacyB = `# >>> meta-repo CLI >>>\nbeta() {\n  make --no-print-directory -C "${wsB}" "$@"\n}\n# <<< meta-repo CLI <<<\n`;
    fs.writeFileSync(rc, `${userLines}${legacyB}export TWO=2\n`);

    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--name=acmecli'], cliEnv).status, 0);
    assert.ok(fs.readFileSync(rc, 'utf8').startsWith(`${userLines}${legacyB}export TWO=2\n`), 'installing A must keep B and the user lines as they were');
    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--name=beta'], cliEnv).status, 1, "another workspace's name must be refused");

    assert.strictEqual(script(wsB, 'install-cli.mjs', ['--name=betacli'], cliEnv).status, 0);
    let rcText = fs.readFileSync(rc, 'utf8');
    assert.ok(!rcText.includes('beta() {'), 'the old-format block of this workspace is replaced');
    assert.ok(rcText.includes('acmecli() {') && rcText.includes('betacli() {'));
    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--uninstall'], cliEnv).status, 0);
    rcText = fs.readFileSync(rc, 'utf8');
    assert.ok(!rcText.includes('acmecli') && rcText.includes('betacli() {'), "uninstalling A must keep B's CLI");
    assert.ok(rcText.startsWith(`${userLines}export TWO=2\n`));

    // A moved workspace takes its name back
    const wsMoved = path.join(tmpBase, 'ws-cli-moved');
    fs.renameSync(wsB, wsMoved);
    assert.strictEqual(script(wsMoved, 'install-cli.mjs', ['--name=betacli'], cliEnv).status, 0);
    assert.strictEqual(fs.readFileSync(rc, 'utf8').split('betacli() {').length, 2);

    // An end marker of another workspace does not close a block
    const crossed = '# >>> meta-repo CLI: /a >>>\na() {\n}\nexport KEEP=1\n# <<< meta-repo CLI: /b <<<\n';
    fs.writeFileSync(rc, crossed);
    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--name=acmecli'], cliEnv).status, 1);
    assert.strictEqual(fs.readFileSync(rc, 'utf8'), crossed);

    // An incomplete block stops everything
    const broken = `# <<< meta-repo CLI <<<\n# >>> meta-repo CLI >>>\nx() {\n}\nexport KEEP=1\n`;
    fs.writeFileSync(rc, broken);
    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--name=acmecli'], cliEnv).status, 1);
    assert.strictEqual(script(wsA, 'install-cli.mjs', ['--uninstall'], cliEnv).status, 1);
    assert.strictEqual(fs.readFileSync(rc, 'utf8'), broken);
    console.log('  ✓ install-cli.mjs: keeps other workspaces and user lines, and stops at an incomplete block');
  }

  function testMakefile() {
    // 10. blueprint Makefile: batch targets fail when a repository fails
    const blueprint = fs.readFileSync(path.join(__dirname, '..', 'blueprint.md'), 'utf8');
    const makeDir = newWorkspace('ws-make');
    fs.writeFileSync(path.join(makeDir, 'Makefile'), blueprint.match(/```makefile\n([\s\S]*?)```/)[1]);
    writeManifest(makeDir, [
      { name: 'good', path: 'apps/good', category: 'backend', remote: origin },
      { name: 'pinned', path: 'apps/pinned', category: 'library', remote: origin, ref: 'v1' },
      { name: 'local', path: 'apps/local', category: 'iac', remote: null },
      { name: 'absent', path: 'apps/absent', category: 'backend', remote: null },
    ]);
    assert.strictEqual(script(makeDir, 'bootstrap.mjs', [], gitEnv).status, 0);
    const [good, local] = ['good', 'local'].map((name) => path.join(makeDir, 'apps', name));
    fs.mkdirSync(local);
    git(local, 'init', '--quiet');
    commit(local, 'local only');
    const make = (...args) => spawnSync('make', args, { cwd: makeDir, encoding: 'utf8', env: gitEnv });
    const expectMake = (status, ...args) => {
      const res = make(...args);
      assert.strictEqual(res.status === 0, status === 0, `make ${args.join(' ')} → ${res.status}\n${res.stdout}${res.stderr}`);
      return res.stdout;
    };
    for (const target of ['pull', 'status', 'branches', 'sync-main', 'install']) expectMake(0, target);
    expectMake(0, 'exec', 'CMD=true');
    assert.strictEqual(expectMake(1, 'exec', 'CMD=false').match(/✗/g).length, 3, 'every repository must still be visited');
    expectMake(0, 'exec', 'CMD=test -f file.txt', 'CATEGORY=backend');

    // A blocked checkout
    git(good, 'checkout', '--quiet', '-b', 'feature');
    commit(good, 'feature work');
    fs.writeFileSync(path.join(good, 'file.txt'), 'dirty');
    expectMake(1, 'checkout', 'BRANCH=main');
    git(good, 'checkout', '--quiet', '--force', 'main');
    expectMake(0, 'checkout', 'BRANCH=feature');
    git(good, 'checkout', '--quiet', 'main');

    // An autostash conflict, which git itself reports as success
    commit(origin, 'three');
    fs.writeFileSync(path.join(good, 'file.txt'), 'conflicting edit');
    assert.ok(expectMake(1, 'pull').includes('✗ apps/good'));
    git(good, 'checkout', '--quiet', '--force', 'main');

    // An unreachable remote
    git(good, 'remote', 'set-url', 'origin', path.join(tmpBase, 'gone'));
    expectMake(1, 'pull');
    expectMake(1, 'sync-main');

    // A repository git cannot read is a failure, not one without a remote
    git(good, 'remote', 'set-url', 'origin', origin);
    expectMake(0, 'pull');
    fs.writeFileSync(path.join(good, '.git', 'HEAD'), 'garbage');
    for (const target of ['pull', 'sync-main', 'branches']) expectMake(1, target);

    // An invalid manifest, and one that tries to run a command
    writeManifest(makeDir, [{ name: 'x', path: 'apps/$(touch PWNED)', category: 'backend' }]);
    make('status');
    assert.ok(!fs.existsSync(path.join(makeDir, 'PWNED')), 'a path must never run as a command');
    fs.writeFileSync(path.join(makeDir, 'repos.json'), '{broken');
    expectMake(1, 'status');
    console.log('  ✓ Makefile blueprint: batch targets visit every repository and fail when one fails');
  }

  console.log('\nResults: 11/11 generate-meta-repo tests passed.\n');
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}
