#!/usr/bin/env node

/**
 * Compact design tree for Figma specs
 * https://github.com/pedroab0/skills
 *
 * Prints a spec (.specs/*.json, from fetch_figma.js or the Figma plugin) as one line per
 * layer, in visual order, so the agent never has to load the JSON into context.
 *
 * Kept byte-identical in figma-node-builder and figma-to-code (test/test_skills.js).
 */

const fs = require('fs');
const path = require('path');

function decodeTextBuffer(buf) {
  if (!Buffer.isBuffer(buf)) {
    const str = String(buf || '');
    return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString('utf16le', 2);
  }
  const str = buf.toString('utf8');
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function resolveSpecPath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Please specify a specification file (e.g. .specs/card.json or card)');
  }

  const raw = inputPath.trim();
  const candidates = [
    raw,
    raw.endsWith('.json') ? raw : `${raw}.json`,
    path.join('.specs', raw),
    path.join('.specs', raw.endsWith('.json') ? raw : `${raw}.json`),
    path.join(process.cwd(), '.specs', raw.endsWith('.json') ? raw : `${raw}.json`),
  ];

  for (const c of candidates) {
    const resolved = path.resolve(c);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved;
    }
  }

  throw new Error(`Spec file not found for "${inputPath}". Looked in:\n  • ${candidates.slice(0, 3).join('\n  • ')}`);
}

// -----------------------------------------------------------------------------
// Compact Tree
// -----------------------------------------------------------------------------

const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const tokenized = (value, token) => (token ? `${token}=${value}` : String(value));
const describePaint = (p) =>
  typeof p === 'string' ? p : tokenized(p.color || `${p.type}${p.scaleMode ? `:${p.scaleMode}` : ''}`, p.token);
const kidsOf = (node) => (Array.isArray(node.children) ? node.children.filter(Boolean) : []);
const hasAutoLayout = (node) => Boolean(node.layoutMode && node.layoutMode !== 'NONE');
const componentName = (node) => (node.component && node.component.name) || node.name;
const hasPosition = (node) => Boolean(node.bounds && typeof node.bounds.x === 'number');

function describeStrokes(strokes) {
  // The plugin writes one entry per paint; fetch_figma.js writes { weight, align, colors }.
  const list = Array.isArray(strokes)
    ? strokes.map((s) => ({ weight: s.weight, align: s.align, paint: describePaint(s) }))
    : (strokes.colors || []).map((c) => ({ weight: strokes.weight, align: strokes.align, paint: describePaint(c) }));
  return list.map((s) => [round(s.weight), s.align, s.paint].filter((v) => v !== undefined).join(' ')).join(' + ');
}

function describeTypography(t, bounds) {
  const parts = [`${t.fontFamily || 'font?'} ${round(t.fontSize)}/${t.lineHeightPx || 'auto'} ${t.fontWeight || ''}`.trim()];
  if (/italic/i.test(t.fontStyle || '')) parts.push('italic');
  if (t.letterSpacing) parts.push(`ls ${round(t.letterSpacing)}`);
  if (t.textAlignHorizontal && t.textAlignHorizontal !== 'LEFT') parts.push(t.textAlignHorizontal);
  // Vertical alignment only shows when the box is taller than its line.
  if (t.textAlignVertical && t.textAlignVertical !== 'TOP' && bounds && bounds.height > (t.lineHeightPx || t.fontSize) * 1.5) {
    parts.push(`v-${t.textAlignVertical}`);
  }
  return parts.join(' ');
}

// [key, text] pairs. The key says which property a repeated item changed or lost.
function describeNode(node) {
  const out = [];
  const add = (key, text) => out.push([key, text]);
  const b = node.bounds;
  if (b) add('size', `${b.width}x${b.height}`);
  if (hasPosition(node)) add('position', `@${b.x},${b.y}`);
  if (node.layoutPositioning === 'ABSOLUTE') add('absolute', 'absolute');
  if (node.type === 'INSTANCE' && node.name !== componentName(node)) add('name', `name ${JSON.stringify(node.name)}`);
  if (node.visible === false) add('hidden', 'hidden');

  if (hasAutoLayout(node)) add('layout', { VERTICAL: 'col', HORIZONTAL: 'row' }[node.layoutMode] || node.layoutMode);
  else if (kidsOf(node).length) add('layout', 'no-layout');
  if (node.layoutWrap === 'WRAP') add('wrap', 'wrap');
  // With SPACE_BETWEEN the stored gap is whatever was left over, not a design value.
  if (node.itemSpacing && node.primaryAxisAlignItems !== 'SPACE_BETWEEN') add('gap', `gap ${tokenized(round(node.itemSpacing), node.itemSpacingToken)}`);
  if (node.padding) {
    const p = node.padding;
    add('pad', `pad ${tokenized([p.top, p.right, p.bottom, p.left].map(round).join(' '), node.paddingToken)}`);
  }
  if (node.primaryAxisAlignItems && node.primaryAxisAlignItems !== 'MIN') add('justify', `justify ${node.primaryAxisAlignItems}`);
  if (node.counterAxisAlignItems && node.counterAxisAlignItems !== 'MIN') add('items', `items ${node.counterAxisAlignItems}`);
  if (node.layoutGrow) add('grow', 'grow');
  if (node.layoutAlign === 'STRETCH') add('stretch', 'stretch');
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    if (node[key]) add(key, `${key} ${round(node[key])}`);
  }

  if (node.fills && node.fills.length) add('fill', `fill ${node.fills.map(describePaint).join(' + ')}`);
  const strokes = node.strokes && describeStrokes(node.strokes);
  if (strokes) add('stroke', `stroke ${strokes}`);
  if (node.cornerRadius) add('radius', `r ${tokenized(round(node.cornerRadius), node.cornerRadiusToken)}`);
  if (node.cornerRadii) add('radius', `r ${[].concat(node.cornerRadii).map(round).join(' ')}`);
  if (node.opacity !== undefined) add('opacity', `opacity ${round(node.opacity)}`);
  if (node.effects) {
    const describe = (e) =>
      [e.type, e.offset && `${round(e.offset.x)} ${round(e.offset.y)}`, e.radius && `blur ${round(e.radius)}`, e.color];
    add('effects', `fx ${node.effects.map((e) => describe(e).filter(Boolean).join(' ')).join(' + ')}`);
  }
  const typography = node.typography || node.style;
  if (node.type === 'TEXT' && typography) add('typography', describeTypography(typography, b));
  if (node.props) add('props', JSON.stringify(node.props));
  if (node.svg) add('svg', `svg ${path.basename(node.svg, '.svg')}`);
  return out;
}

const label = (node) => {
  if (node.type === 'TEXT') return `TEXT ${JSON.stringify(node.characters || '')}`;
  return node.type === 'INSTANCE' ? `<${componentName(node)}>` : `${node.type} ${node.name}`;
};

// Two layers repeat when they have the same structure. Text layers are named after their content, so skip those names.
const shapeOf = (node) =>
  JSON.stringify([node.type, node.type === 'TEXT' ? '' : node.type === 'INSTANCE' ? componentName(node) : node.name, kidsOf(node).map(shapeOf)]);

const flatten = (node) => [node, ...kidsOf(node).flatMap(flatten)];

function describeDifferences(first, repeat) {
  const base = flatten(first);
  const out = [];
  flatten(repeat).forEach((node, i) => {
    const before = describeNode(base[i]);
    const after = describeNode(node);
    const isText = node.type === 'TEXT';
    const changes = after
      .filter(([key, text]) => !(isText && key === 'size') && !before.some(([k, t]) => k === key && t === text))
      .map(([, text]) => text);
    for (const [key] of before) if (!after.some(([k]) => k === key)) changes.push(`no ${key}`);
    // Every copy of an icon has its own SVG reference. On its own, that is not a difference.
    if (changes.length === 1 && changes[0].startsWith('svg ')) changes.pop();
    const head = isText ? JSON.stringify(node.characters || '') : i && changes.length ? label(node) : '';
    if (head || changes.length) out.push([head, changes.join(' | ')].filter(Boolean).join(' '));
  });
  return out.join('; ') || 'nothing';
}

const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Figma lists layers back to front, which says nothing about where they are. Without auto-layout, sort by position.
function inVisualOrder(parent) {
  const painted = kidsOf(parent);
  if (hasAutoLayout(parent) || !painted.every(hasPosition)) return painted.map((node) => ({ node }));
  const sorted = painted.slice().sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
  return sorted.map((node, i) => ({
    node,
    // Sorting moved it before a layer that it covers, such as a modal backdrop.
    onTop: sorted.slice(i + 1).some((other) => painted.indexOf(other) < painted.indexOf(node) && overlaps(node.bounds, other.bounds)),
  }));
}

function formatTree(specData, { specPath, previewPath } = {}) {
  const root = specData.node || specData.document || specData;
  const lines = [];
  let unordered = false;

  function walk(node, depth, onTop) {
    const details = describeNode(node).map(([, text]) => text);
    const size = node.bounds ? ` ${details.shift()}` : '';
    if (onTop) details.unshift('on top');
    lines.push('  '.repeat(depth) + [label(node) + size, ...details].join(' | '));
    const kids = inVisualOrder(node);
    if (kids.length > 1 && !hasAutoLayout(node) && node.type !== 'DOCUMENT' && node.type !== 'CANVAS' && !kids.every((k) => hasPosition(k.node))) {
      unordered = true;
    }
    let shown = null;
    for (const kid of kids) {
      const shape = shapeOf(kid.node);
      if (shown && shown.shape === shape && kidsOf(kid.node).length) {
        lines.push(`${'  '.repeat(depth + 1)}= same as above, differs: ${kid.onTop ? 'on top; ' : ''}${describeDifferences(shown.node, kid.node)}`);
      } else {
        walk(kid.node, depth + 1, kid.onTop);
        shown = { shape, node: kid.node };
      }
    }
  }
  walk(root, 0);

  const head = [];
  if (specPath) head.push(`# Spec: ${specPath}`);
  if (previewPath) head.push(`# Preview: ${previewPath}`);
  head.push(
    '# One line per layer, top to bottom: TYPE name WxH | @x,y offset inside a parent without auto-layout | styles. <Name> is a component instance. token=value is a design token.',
  );
  if (specData.tokensUnavailable) head.push(`# WARNING: ${specData.tokensUnavailable}`);
  if (specData.image && specData.image.error) head.push(`# WARNING: ${specData.image.error}`);
  if (unordered) {
    head.push(
      '# WARNING: this spec has no positions, so layers under "no-layout" are in paint order (back to front), NOT top to bottom. Take their order from the preview image, or export the spec again with the current plugin or extractor.',
    );
  }
  return [...head, ...lines].join('\n');
}

// -----------------------------------------------------------------------------
// CLI Execution
// -----------------------------------------------------------------------------

// The SVGs only come in the plugin's .zip. With the JSON alone there is nothing to save.
function dropMissingSvgs(node, dir) {
  if (node.svg && !fs.existsSync(path.resolve(dir, node.svg))) delete node.svg;
  kidsOf(node).forEach((kid) => dropMissingSvgs(kid, dir));
}

function printUsage() {
  console.log(`
Prints a Figma spec as a compact tree: one line per layer, in visual order.

Usage:
  node inspect_spec.js <path-or-name>

Arguments:
  <path-or-name>       Path to JSON spec (e.g. .specs/card.json) or shorthand (e.g. card)

Options:
  --help, -h           Show this help message
`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }

  const positional = args.filter((a) => !a.startsWith('-'));
  if (positional.length === 0) {
    console.error('Error: Missing spec file argument.');
    printUsage();
    process.exit(1);
  }

  try {
    const specPath = resolveSpecPath(positional[0]);
    const spec = JSON.parse(decodeTextBuffer(fs.readFileSync(specPath)));
    const preview = specPath.replace(/\.json$/i, '.png');
    dropMissingSvgs(spec.node || spec.document || spec, path.dirname(specPath));
    const relative = (file) => path.relative(process.cwd(), file) || file;
    console.log(
      formatTree(spec, {
        specPath: relative(specPath),
        previewPath: preview !== specPath && fs.existsSync(preview) ? relative(preview) : null,
      }),
    );
  } catch (err) {
    console.error(`\n✖ ${err.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { decodeTextBuffer, resolveSpecPath, formatTree };
