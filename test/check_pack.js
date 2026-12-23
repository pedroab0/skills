// npm packs whatever sits inside the skill folders, tracked or not, so this fails when an
// untracked file (a local .env, a test JSON, a demo app) would be published.
const { execSync } = require('child_process');
const path = require('path');

const MAX_PACKAGE_BYTES = 150 * 1000;
const run = (command) =>
  execSync(command, { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const pack = Object.values(JSON.parse(run('npm pack --dry-run --json')))[0];
const tracked = new Set(run('git ls-files -z').split('\0'));
const untracked = pack.files.map((f) => f.path).filter((p) => !tracked.has(p));

console.log(`${pack.files.length} files, ${(pack.size / 1000).toFixed(1)} kB`);
if (untracked.length > 0) {
  console.error(`✗ These files are not tracked by git but would be published:\n  ${untracked.join('\n  ')}`);
}
if (pack.size > MAX_PACKAGE_BYTES) {
  console.error(`✗ The package is over the ${MAX_PACKAGE_BYTES / 1000} kB limit.`);
}
if (untracked.length > 0 || pack.size > MAX_PACKAGE_BYTES) process.exit(1);
console.log('✓ Package contents and size are fine.');
