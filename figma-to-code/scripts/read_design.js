#!/usr/bin/env node

/**
 * Prints a Figma design as a compact tree, from wherever it is
 * https://github.com/pedroab0/skills
 *
 * A spec in .specs/ is read offline. A link costs an API call only when .specs/ has no spec of that frame.
 */

const fs = require('fs');
const path = require('path');
const { decodeTextBuffer, resolveSpecPath, describeSpecFile } = require('./inspect_spec.js');

const PLUGIN = 'the Node JSON Extractor plugin (https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor)';

const isLink = (source) => /^https?:\/\/|figma\.com\//i.test(source || '');

// Every design in .specs/, newest first. Other JSON files and token dictionaries are left out.
function localSpecs() {
  if (!fs.existsSync('.specs')) return [];
  return fs
    .readdirSync('.specs')
    .filter((file) => file.endsWith('.json'))
    .flatMap((name) => {
      const file = path.join('.specs', name);
      try {
        const spec = JSON.parse(decodeTextBuffer(fs.readFileSync(file)));
        if (!(spec.node || spec.document || (spec.type && spec.name))) return [];
        return [{ file, fileKey: spec.fileKey, nodeId: spec.nodeId, time: fs.statSync(file).mtimeMs }];
      } catch (_) {
        return [];
      }
    })
    .sort((a, b) => b.time - a.time);
}

// The plugin only knows the node, so a spec that also names the file wins.
function findLocalSpec({ fileKey, nodeId }) {
  const matches = localSpecs().filter((s) => s.nodeId === nodeId && (!s.fileKey || s.fileKey === fileKey));
  return matches.find((s) => s.fileKey) || matches[0];
}

function parseLink(link) {
  const target = require('./fetch_figma.js').parseFigmaUrl(link);
  if (!target.fileKey) throw new Error(`"${link}" is not a link to a Figma design.`);
  if (!target.nodeId) {
    throw new Error('This link opens a whole Figma file, not a frame, so nothing was fetched. Ask the user for the link to one frame: right-click it in Figma, then Copy/Paste as > Copy link to selection.');
  }
  return target;
}

function onlyLocalSpec() {
  const specs = localSpecs();
  if (specs.length === 1) return specs[0].file;
  if (specs.length) throw new Error(`.specs/ has more than one design. Ask the user which one to build:\n  • ${specs.map((s) => s.file).join('\n  • ')}`);
  throw new Error(`There is no design in .specs/. Ask the user for one: a link to the Figma frame, or a .json exported to .specs/ with ${PLUGIN}, which uses no API quota.`);
}

function printSpec(file) {
  const uiSpec = [file.replace(/\.json$/i, '-ui.spec.md'), path.join(path.dirname(file), 'ui.spec.md')].find((f) => fs.existsSync(f));
  if (uiSpec) console.log(`# UI spec: ${path.relative(process.cwd(), uiSpec)} (read it too: behavior, copy and known gaps)`);
  console.log(describeSpecFile(file));
}

function printUsage() {
  console.log(`
Prints a Figma design as a compact tree: one line per layer, in visual order.

Usage:
  node read_design.js [<spec> | "<FigmaURL>"] [options]

Arguments:
  <spec>               Path to JSON spec (e.g. .specs/card.json) or shorthand (e.g. card). No API call
  <FigmaURL>           Link to one frame. Uses its spec in .specs/ if there is one, else 1 Tier 1 API call
  (nothing)            The only spec in .specs/

Options:
  --force, -f          Fetch the link again, even with a local spec
  --help, -h           Show this help message

With a link, the options of fetch_figma.js work too (see its --help).
`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return printUsage();
  try {
    const link = args.find(isLink);
    if (!link) {
      const source = args.find((a) => !a.startsWith('-'));
      if (/\.zip$/i.test(source || '')) throw new Error('Extract all of the .zip into .specs/ first, then pass its .json.');
      const uiSpec = /^(.*)-ui\.spec\.md$/i.exec(source || '');
      if (uiSpec && !fs.existsSync(`${uiSpec[1]}.json`)) throw new Error(`${uiSpec[1]}.json does not exist. Read ${source} and build from it.`);
      return printSpec(uiSpec ? `${uiSpec[1]}.json` : source ? resolveSpecPath(source) : onlyLocalSpec());
    }
    const target = parseLink(link);
    const local = !args.some((a) => ['--force', '--fresh', '-f'].includes(a)) && findLocalSpec(target);
    if (!local) return await require('./fetch_figma.js').main([...process.argv, '--tree']);
    const unsure = local.fileKey ? '' : ' It does not say which Figma file it came from.';
    console.log(`# Local spec of this frame, 0 API calls.${unsure} If this is not the design the user means, or it changed in Figma, run again with --force.`);
    printSpec(local.file);
  } catch (err) {
    console.error(`\n✖ ${err.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { isLink, parseLink, findLocalSpec };
