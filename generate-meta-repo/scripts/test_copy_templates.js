const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { copyTemplates, renderWorkspace, parseArgs, TEMPLATE_ENTRIES } = require('./copy_templates.js');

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

  // 7a. Mistakes that would otherwise pass in silence
  writeManifest(unsafeDir, [{ name: 'api', path: 'apps/api', category: 'backend', remote: null }]);
  for (const [args, message] of [[['--dryrun'], /Unknown option\(s\): --dryrun/], [['--category', 'iac'], /Unknown option/], [['--category=iac'], /No repository in repos\.json matches/]]) {
    const res = script(unsafeDir, 'bootstrap.mjs', args);
    assert.ok(res.status === 1 && message.test(res.stderr) && !res.stdout, `${args}: ${res.stdout}${res.stderr}`);
  }
  const service = (name, extra) => ({ name, path: `apps/${name}`, category: 'backend', run: 'host', port: 3000, ...extra });
  writeManifest(unsafeDir, [service('api'), service('web', { path: 'apps/api/', port: '3000' })]);
  assert.match(script(unsafeDir, 'check-manifest.mjs').stderr, /duplicate path: apps\/api\n.*duplicate port: 3000/);
  writeManifest(unsafeDir, [service('api')]);
  assert.match(script(unsafeDir, 'check-manifest.mjs').stderr, /api: runs on the host, so it needs 'dev'/);
  assert.strictEqual(script(unsafeDir, 'check-manifest.mjs', ['--manifest-only']).status, 0, 'a missing start command must not stop a clone');
  for (const [content, message] of [['{', /repos\.json could not be read/], ['{}', /needs a 'repos' list/]]) {
    fs.writeFileSync(path.join(unsafeDir, 'repos.json'), content);
    const res = script(unsafeDir, 'check-manifest.mjs');
    assert.ok(res.status === 1 && message.test(res.stderr) && !res.stderr.includes('    at '), res.stderr);
  }
  console.log('  ✓ bootstrap.mjs & check-manifest.mjs: stop at unknown options, empty filters, repeated folders and broken manifests');

  // 7b. run.mjs: starts what was asked for, and its exit code says whether it worked
  const runDir = newWorkspace('ws-run');
  const say = (text, code = 0) => `node -e "console.log('${text} in ' + path.basename(process.cwd())); process.exit(${code})"`;
  writeManifest(runDir, [
    service('web', { dev: say('WEB') }), service('broken', { port: 3001, dev: say('BROKEN', 7) }), service('later', { port: 3002 }),
    service('api', { port: 4001, run: 'docker' }),
  ]);
  for (const folder of ['web', 'broken']) fs.mkdirSync(path.join(runDir, 'apps', folder), { recursive: true });
  const web = script(runDir, 'run.mjs', ['web']);
  assert.ok(web.status === 0 && web.stdout.includes('WEB in web') && !web.stdout.includes('BROKEN'), web.stdout + web.stderr);
  const broken = script(runDir, 'run.mjs', ['web', 'broken']);
  assert.ok(broken.status === 1 && broken.stdout.includes('WEB in web') && broken.stderr.includes('broken stopped with exit code 7'), broken.stdout + broken.stderr);
  const later = script(runDir, 'run.mjs', ['web', 'later']);
  assert.ok(later.status === 1 && later.stderr.includes("Not cloned yet: apps/later. Run 'make bootstrap' first.") && !later.stdout, later.stderr);
  fs.mkdirSync(path.join(runDir, 'apps', 'later'));
  const silent = script(runDir, 'run.mjs', ['web', 'later']);
  assert.ok(silent.status === 1 && silent.stderr.includes('No start command: later.') && !silent.stdout, silent.stderr);
  const noDocker = script(runDir, 'run.mjs', ['api'], { PATH: '', Path: '' });
  assert.ok(noDocker.status === 1 && noDocker.stderr.includes('Could not run docker'), noDocker.stderr);
  if (process.platform !== 'win32') {
    const bin = path.join(runDir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\nshift 3\necho "docker $*"\nexit ${FAKE_DOCKER_EXIT:-0}\n', { mode: 0o755 });
    const PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    assert.strictEqual(script(runDir, 'run.mjs', ['api'], { PATH, BUILD: '1' }).stdout, 'docker up -d --wait --build api\ndocker logs -f api\n');
    const both = script(runDir, 'run.mjs', ['api', 'web'], { PATH }).stdout;
    assert.strictEqual(both, 'docker up -d --wait api\nWEB in web\n');
    const failed = script(runDir, 'run.mjs', ['api', 'web'], { PATH, FAKE_DOCKER_EXIT: '3' });
    assert.ok(failed.status === 3 && !failed.stdout.includes('WEB'), 'the app must not start without its containers');
  }
  console.log('  ✓ run.mjs: lists services, starts containers before host services, and reports every failure');

  // 7c. check-manifest.mjs: the files that repeat the manifest, each compared only when it exists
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
    // 10. Makefile: batch targets fail when a repository fails
    const makeDir = newWorkspace('ws-make');
    writeManifest(makeDir, [
      { name: 'good', path: 'apps/good', category: 'backend', remote: origin },
      { name: 'pinned', path: 'apps/pinned', category: 'library', remote: origin, ref: 'v1' },
      { name: 'local', path: 'apps/local', category: 'iac', remote: null },
      { name: 'absent', path: 'apps/absent', category: 'backend', remote: null },
    ]);
    renderWorkspace(makeDir);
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
    // install: every ecosystem of a repository, a failure that make reports, and no silent skip
    const bin = path.join(tmpBase, 'bin');
    fs.mkdirSync(bin);
    for (const [tool, code] of [['npm', 0], ['uv', 0], ['composer', 3]]) fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho "ran ${tool} $*"\nexit ${code}\n`, { mode: 0o755 });
    const fakePath = `PATH=${bin}:${process.env.PATH}`;
    for (const lock of ['package-lock.json', 'uv.lock']) fs.writeFileSync(path.join(local, lock), '');
    const installed = expectMake(0, 'install', fakePath);
    assert.ok(installed.includes('ran npm ci') && installed.includes('ran uv sync') && installed.includes('apps/good (no lockfile, skipped)'), installed);
    fs.writeFileSync(path.join(local, 'composer.lock'), '');
    assert.ok(expectMake(1, 'install', fakePath).includes('✗ apps/local'));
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
    console.log('  ✓ Makefile: batch targets visit every repository and fail when one fails');
  }

  // 11. The files written from repos.json
  testRender();

  function testRender() {
    const dir = path.join(tmpBase, 'ws-render');
    const files = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).filter((f) => !f.includes(`${path.sep}.git${path.sep}`)).sort();
    const snapshot = (d) => Object.fromEntries(files(d).map((f) => [path.relative(d, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')]));
    const setManifest = (d, repos, extra = {}) => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'repos.json'), JSON.stringify({ version: 1, name: 'acme-workspace', alias: 'acme', ...extra, repos })); };
    const run = (d, ...args) => spawnSync(process.execPath, [SCRIPT_PATH, d, ...args], { encoding: 'utf8' });
    const editorJson = (d, file = 'acme.code-workspace') => JSON.parse(fs.readFileSync(path.join(d, file), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    const web = { name: 'web', path: 'apps/web/web', category: 'frontend', stack: 'Next.js', role: 'Shop | $& front', product: 'shop', port: 3000, run: 'host', dev: 'make dev' };
    const iac = { name: 'web-iac', path: 'apps/web/web-iac', category: 'iac', companionOf: 'web' };
    const api = { name: 'api', path: 'services/api/', category: 'backend', stack: 'Go', port: 4001, run: 'docker' };
    const old = { name: 'old', path: 'legacy/old', category: 'legacy' };

    // A new workspace, valid from the first run
    setManifest(dir, [web, iac, api, old]);
    assert.ok(run(dir, '--dry-run').stdout.includes('(dry-run) [NEW] README.md'));
    assert.deepStrictEqual(Object.keys(snapshot(dir)), ['repos.json'], 'dry-run must not write');
    assert.strictEqual(run(dir).status, 0);
    const first = snapshot(dir);
    assert.deepStrictEqual(Object.keys(first).filter((f) => !f.startsWith('scripts/')).sort(), ['.github/workflows/meta-repo.yml', '.gitignore', 'AGENTS.md', 'CLAUDE.md', 'Makefile', 'README.md', 'acme.code-workspace', 'docs/.gitkeep', 'repos.json', 'specs/.gitkeep'].sort());
    for (const [file, text] of Object.entries(first)) assert.ok(!/\{\{|undefined/.test(text) && (/^(scripts|\.github)\//.test(file) || !text.includes('\r')), `${file} has something left to fill`);
    assert.ok(first['AGENTS.md'].includes('| `web` | `apps/web/web` | Next.js | Shop \\| $& front |'), first['AGENTS.md']);
    assert.ok(first.Makefile.includes('install-cli.mjs --name=acme\n'));
    assert.deepStrictEqual(editorJson(dir).folders, [
      { name: 'docs', path: 'docs' },
      { name: 'specs', path: 'specs' },
      { name: 'web (Next.js + IaC)', path: 'apps/web' },
      { name: 'api (Go)', path: 'services/api' },
    ]);
    assert.strictEqual(editorJson(dir).settings['git.autoRepositoryDetection'], 'subFolders');
    assert.strictEqual(script(dir, 'check-manifest.mjs').status, 0);
    assert.ok(run(dir).stdout.includes('everything is up to date'));
    assert.deepStrictEqual(snapshot(dir), first, 'a second run must change nothing');

    // A manifest that changed: only the generated blocks move
    fs.writeFileSync(path.join(dir, 'README.md'), first['README.md'].replace('## Repositories', 'Our own note.\r\n\n## Repositories'));
    fs.writeFileSync(path.join(dir, 'acme.code-workspace'), first['acme.code-workspace'].replace('    // repos:start', '    {"name":"mine","path":"tools"},\n    // repos:start'));
    setManifest(dir, [web, iac, old, { name: 'worker', path: 'workers/worker', category: 'backend', port: 4003, run: 'docker' }]);
    assert.strictEqual(run(dir, '--force').status, 0);
    const synced = snapshot(dir);
    assert.ok(synced['README.md'].includes('Our own note.\r\n') && synced['README.md'].includes('4003') && !synced['README.md'].includes('4001'));
    assert.deepStrictEqual(editorJson(dir).folders.map((f) => f.path), ['docs', 'specs', 'tools', 'apps/web', 'workers/worker']);
    assert.ok(synced['.gitignore'].includes('/services/\n') && synced['.gitignore'].includes('/workers/\n') && synced['.gitignore'].split('# Cloned').length === 2);
    assert.strictEqual(synced.Makefile, first.Makefile);

    // A folder with the team's own files: every line of them survives, on every run
    const team = path.join(tmpBase, 'ws-team');
    const own = { 'README.md': '# Shop\n\n## Quickstart\n\nAsk for access.\n', 'AGENTS.md': '# Rules\n\n- Cents only.\n', 'CLAUDE.md': '# Claude\n\nBe brief.\n', '.gitignore': '.env*\r\n!.env.example\r\n', '.ai/rules.md': 'x\n' };
    setManifest(team, [{ ...web, path: 'web' }]);
    for (const [file, text] of Object.entries(own)) { fs.mkdirSync(path.dirname(path.join(team, file)), { recursive: true }); fs.writeFileSync(path.join(team, file), text); }
    for (const hidden of ['web/.git', 'clones/other/.git', '.claude/skills']) fs.mkdirSync(path.join(team, hidden), { recursive: true });
    assert.ok(/\[MERGE\] README\.md/.test(run(team).stdout));
    const merged = snapshot(team);
    for (const [file, text] of Object.entries(own)) assert.ok(merged[file].includes(text.trimEnd()), `${file} lost text`);
    assert.ok(merged['CLAUDE.md'].startsWith('@AGENTS.md\n') && merged['AGENTS.md'].includes('## Workspace Map') && merged['README.md'].includes('3000'));
    assert.deepStrictEqual(editorJson(team).folders.map((f) => f.path), ['docs', 'specs', '.ai', 'web'], 'team folders are listed; tools and unlisted clones are not');
    git(team, 'init', '--quiet');
    fs.writeFileSync(path.join(team, '.env.example'), '');
    assert.strictEqual(git(team, 'check-ignore', '--no-index', '.env', '.env.local', 'web/x'), '.env\n.env.local\nweb/x');
    assert.throws(() => git(team, 'check-ignore', '--no-index', '.env.example'), 'the example file must stay versioned');
    fs.rmSync(path.join(team, '.env.example'));
    run(team);
    assert.deepStrictEqual(snapshot(team), merged);

    // An older meta-repo without the blocks: nothing is rewritten, and the output says what is left to do
    const older = path.join(tmpBase, 'ws-older');
    setManifest(older, [web, iac]);
    const custom = { Makefile: 'bootstrap:\n\tnode scripts/bootstrap.mjs\n', 'README.md': '# Old\n', 'AGENTS.md': '# Old\n', 'CLAUDE.md': '@AGENTS.md\n', 'old.code-workspace': '{ "folders": [] }\n' };
    for (const [file, text] of Object.entries(custom)) fs.writeFileSync(path.join(older, file), text);
    const olderOut = run(older).stdout;
    for (const file of ['Makefile', 'README.md', 'AGENTS.md', 'old.code-workspace']) assert.ok(olderOut.includes(`[KEEP] ${file}: `), olderOut);
    for (const [file, text] of Object.entries(custom)) assert.strictEqual(fs.readFileSync(path.join(older, file), 'utf8'), text);
    assert.ok(!fs.existsSync(path.join(older, 'acme.code-workspace')));

    // Someone else's Makefile, and CLAUDE.md as a link to AGENTS.md
    const foreign = path.join(tmpBase, 'ws-foreign');
    setManifest(foreign, [web]);
    fs.writeFileSync(path.join(foreign, 'Makefile'), 'build:\n\techo hi\n');
    fs.writeFileSync(path.join(foreign, 'mine.code-workspace'), '{ "folders": [] }');
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(foreign, 'AGENTS.md'), '# Rules\n');
      fs.symlinkSync('AGENTS.md', path.join(foreign, 'CLAUDE.md'));
    }
    const foreignOut = run(foreign).stdout;
    assert.ok(foreignOut.includes('[TODO] Makefile') && foreignOut.includes('[KEEP] mine.code-workspace: '), foreignOut);
    assert.strictEqual(fs.readFileSync(path.join(foreign, 'mine.code-workspace'), 'utf8'), '{ "folders": [] }', 'an editor file of the team must stay valid JSON');
    assert.strictEqual(fs.readFileSync(path.join(foreign, 'Makefile'), 'utf8'), 'build:\n\techo hi\n');
    if (process.platform !== 'win32') assert.ok(!fs.readFileSync(path.join(foreign, 'AGENTS.md'), 'utf8').includes('@AGENTS.md'), 'AGENTS.md must not import itself');

    // Invalid input stops before the documents
    const bad = path.join(tmpBase, 'ws-invalid');
    setManifest(bad, [{ ...web, path: 'apps/$(touch PWNED)' }]);
    const res = run(bad);
    assert.ok(res.status === 1 && res.stderr.includes('clean relative'), res.stderr);
    assert.ok(!fs.existsSync(path.join(bad, 'README.md')));
    setManifest(bad, [web], { alias: '$(touch PWNED)' });
    assert.ok(run(bad).status === 1 && !fs.existsSync(path.join(bad, 'Makefile')));
    fs.writeFileSync(path.join(bad, 'repos.json'), '{broken');
    assert.strictEqual(run(bad).status, 1);
    console.log('  ✓ copy_templates.js: writes, merges and refreshes the files that repeat repos.json without losing text');
  }

  console.log('\nResults: all generate-meta-repo tests passed.\n');
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}
