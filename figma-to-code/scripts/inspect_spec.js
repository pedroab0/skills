#!/usr/bin/env node

/**
 * Compact design tree for Figma specs
 * https://github.com/pedroab0/skills
 *
 * Prints a spec (.specs/*.json, from fetch_figma.js or the Figma plugin) as one line per
 * layer, in visual order, so the agent never has to load the JSON into context.
 *
 * Kept byte-identical in figma-to-code and figma-to-spec (test/test_skills.js).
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
const tokenized = (value, token) => (token ? `${token.trim()}=${value}` : String(value));
const kidsOf = (node) => (Array.isArray(node.children) ? node.children.filter(Boolean) : []);
const hasAutoLayout = (node) => Boolean(node.layoutMode && node.layoutMode !== 'NONE');
const componentName = (node) => (node.component && node.component.name) || node.name;
const hasPosition = (node) => Boolean(node.bounds && typeof node.bounds.x === 'number');

// Figma places a gradient with three points of the layer, from 0 to 1: start, end and width. CSS wants an angle or a
// center, with stops measured along its own line.
function describeGradient(p, { width: w, height: h } = {}) {
  const [start, end, side] = (p.handles || []).map(([x, y]) => [x * w, y * h]);
  const stopsAt = (at) =>
    p.stops.map((s) => `${tokenized(s.color, s.token)} ${Math.round(at(s.position) * 1000) / 10}%`).join(', ');
  const asIs = (position) => position;
  const fallback = `${p.type} ${stopsAt(asIs)}`;
  if (!side || !w || !h) return fallback;

  const along = [end[0] - start[0], end[1] - start[1]];
  const across = [side[0] - start[0], side[1] - start[1]];
  const angle = ([x, y]) => (Math.round((Math.atan2(x, -y) * 180) / Math.PI) + 360) % 360;
  const center = `at ${start.map(Math.round).map((v) => `${v}px`).join(' ')}`;
  if (p.type === 'GRADIENT_LINEAR') {
    const det = along[0] * across[1] - along[1] * across[0];
    if (!det) return fallback;
    // How much the gradient advances per pixel. In a stretched layer this is not the direction of the handles.
    const slope = [across[1] / det, -across[0] / det];
    const speed = Math.hypot(...slope);
    const cssLength = (Math.abs(w * slope[0]) + Math.abs(h * slope[1])) / speed;
    const middle = slope[0] * (w / 2 - start[0]) + slope[1] * (h / 2 - start[1]);
    return `linear-gradient(${angle(slope)}deg, ${stopsAt((position) => (position - middle) / speed / cssLength + 0.5)})`;
  }
  if (p.type === 'GRADIENT_RADIAL') {
    // shortcut: a tilted ellipse becomes an upright one, add a rotated layer when a design needs it.
    const radii = [Math.hypot(...along), Math.hypot(...across)].map(Math.round);
    if (Math.abs(along[1]) > Math.abs(along[0])) radii.reverse();
    return `radial-gradient(${radii.map((v) => `${v}px`).join(' ')} ${center}, ${stopsAt(asIs)})`;
  }
  if (p.type === 'GRADIENT_ANGULAR') return `conic-gradient(from ${angle(along)}deg ${center}, ${stopsAt(asIs)})`;
  return fallback; // CSS has no diamond gradient
}

function describePaint(p, bounds) {
  if (typeof p === 'string') return p;
  if (p.stops) return tokenized(describeGradient(p, bounds), p.token);
  const opacity = p.type === 'IMAGE' && p.opacity ? ` opacity ${round(p.opacity)}` : '';
  return tokenized(p.color || `${p.type}${p.scaleMode ? `:${p.scaleMode}` : ''}${opacity}`, p.token);
}

// Older specs from fetch_figma.js hold { weight, align, colors } instead of one entry per paint.
function strokesOf({ strokes }) {
  if (!strokes || Array.isArray(strokes)) return strokes || [];
  return (strokes.colors || []).map((c) => ({ ...strokes, ...(typeof c === 'string' ? { color: c } : c) }));
}

function describeStrokes(node) {
  const weight = (s) => tokenized((s.weights || [s.weight]).map(round).join(' '), s.weightToken);
  return strokesOf(node)
    .map((s) => [s.weights || s.weight !== undefined ? weight(s) : '', s.dashed ? 'dashed' : '', s.align, describePaint(s, node.bounds)].filter(Boolean).join(' '))
    .join(' + ');
}

function describeEffects(node) {
  const describe = (e) =>
    [e.type, e.offset && `${round(e.offset.x)} ${round(e.offset.y)}`, e.radius && `blur ${round(e.radius)}`, e.spread && `spread ${round(e.spread)}`, e.color];
  return tokenized(node.effects.map((e) => describe(e).filter(Boolean).join(' ')).join(' + '), node.effectToken);
}

function describeTypography(t, bounds) {
  const font = `${t.fontFamily || 'font?'} ${round(t.fontSize)}/${t.lineHeightPx || 'auto'} ${t.fontWeight || ''}`.trim();
  const parts = [tokenized(font, t.token)];
  if (/italic/i.test(t.fontStyle || '')) parts.push('italic');
  if (t.letterSpacing) parts.push(`ls ${round(t.letterSpacing)}`);
  if (t.textCase) parts.push(t.textCase);
  if (t.textDecoration) parts.push(t.textDecoration);
  if (t.textAlignHorizontal && t.textAlignHorizontal !== 'LEFT') parts.push(t.textAlignHorizontal);
  // Vertical alignment only shows when the box is taller than its line.
  if (t.textAlignVertical && t.textAlignVertical !== 'TOP' && bounds && bounds.height > (t.lineHeightPx || t.fontSize) * 1.5) {
    parts.push(`v-${t.textAlignVertical}`);
  }
  if (t.maxLines) parts.push(`max-lines ${t.maxLines}`);
  if (t.link) parts.push(`link ${t.link}`);
  return parts.join(' ');
}

// A text with more than one style: each part, with the style only when it is not the one of the whole layer.
function describeSegments(node, typography) {
  const own = [describeTypography({ ...typography, textAlignHorizontal: undefined, maxLines: undefined }), (node.fills || []).map((p) => describePaint(p)).join(' + ')];
  return node.segments
    .map((segment) => {
      const style = [describeTypography(segment.typography || {}), (segment.fills || []).map((p) => describePaint(p)).join(' + ')];
      return [JSON.stringify(segment.characters), ...style.filter((text, i) => text !== own[i])].join(' ');
    })
    .join(' + ');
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
  if (node.counterAxisSpacing) add('row-gap', `row-gap ${round(node.counterAxisSpacing)}`);
  if (node.padding) {
    const p = node.padding;
    add('pad', `pad ${tokenized([p.top, p.right, p.bottom, p.left].map(round).join(' '), node.paddingToken)}`);
  }
  if (node.primaryAxisAlignItems && node.primaryAxisAlignItems !== 'MIN') add('justify', `justify ${node.primaryAxisAlignItems}`);
  if (node.counterAxisAlignItems && node.counterAxisAlignItems !== 'MIN') add('items', `items ${node.counterAxisAlignItems}`);
  const sizing = [['w', node.layoutSizingHorizontal], ['h', node.layoutSizingVertical]].filter(([, mode]) => mode);
  if (sizing.length) {
    // Text hugs its content unless told otherwise, as in CSS.
    for (const [axis, mode] of sizing) if (mode === 'FILL' || node.type !== 'TEXT') add(axis, `${axis}-${mode.toLowerCase()}`);
  } else {
    if (node.layoutGrow) add('grow', 'grow');
    if (node.layoutAlign === 'STRETCH') add('stretch', 'stretch');
  }
  for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    if (node[key]) add(key, `${key} ${round(node[key])}`);
  }

  if (node.fills && node.fills.length) add('fill', `fill ${node.fills.map((p) => describePaint(p, b)).join(' + ')}`);
  const strokes = describeStrokes(node);
  if (strokes) add('stroke', `stroke ${strokes}`);
  if (node.cornerRadius) add('radius', `r ${tokenized(round(node.cornerRadius), node.cornerRadiusToken)}`);
  if (node.cornerRadii) add('radius', `r ${tokenized([].concat(node.cornerRadii).map(round).join(' '), node.cornerRadiusToken)}`);
  if (node.opacity !== undefined) add('opacity', `opacity ${round(node.opacity)}`);
  if (node.effects) add('effects', `fx ${describeEffects(node)}`);
  const typography = node.typography || node.style;
  if (node.type === 'TEXT' && typography) add('typography', describeTypography(typography, b));
  if (node.segments) add('parts', `parts ${describeSegments(node, typography || {})}`);
  if (node.props) add('props', JSON.stringify(node.props));
  if (node.texts) add('texts', `texts ${node.texts.map((t) => JSON.stringify(t)).join(' ')}`);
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
    // From a link, every copy of an icon has its own node id, and nothing says whether the drawing is the same.
    if (changes.length === 1 && /^svg I?\d+:\d/.test(changes[0])) changes.pop();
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

// The same drawing exported twice differs in generated ids and in the last decimals.
const drawingOf = (svg) =>
  svg.replace(/\bid="[^"]*"|url\(#[^)]*\)|href="#[^"]*"/g, '').replace(/\d+\.\d+/g, (n) => String(Math.round(n * 100) / 100));

// The SVGs only come in the plugin's .zip. With the JSON alone there is nothing to save.
// Copies of one drawing point to the same file, so repeated layers only differ when their icons do.
function resolveSvgs(node, dir, seen = new Map()) {
  if (node.svg) {
    const file = path.resolve(dir, node.svg);
    if (fs.existsSync(file)) {
      const drawing = drawingOf(fs.readFileSync(file, 'utf8'));
      if (!seen.has(drawing)) seen.set(drawing, node.svg);
      node.svg = seen.get(drawing);
    } else delete node.svg;
  }
  kidsOf(node).forEach((kid) => resolveSvgs(kid, dir, seen));
}

function describeSpecFile(specPath) {
  const spec = JSON.parse(decodeTextBuffer(fs.readFileSync(specPath)));
  const preview = specPath.replace(/\.json$/i, '.png');
  resolveSvgs(spec.node || spec.document || spec, path.dirname(specPath));
  const relative = (file) => path.relative(process.cwd(), file) || file;
  return formatTree(spec, {
    specPath: relative(specPath),
    previewPath: preview !== specPath && fs.existsSync(preview) ? relative(preview) : null,
  });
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
    console.log(describeSpecFile(resolveSpecPath(positional[0])));
  } catch (err) {
    console.error(`\n✖ ${err.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  decodeTextBuffer,
  resolveSpecPath,
  resolveSvgs,
  describePaint,
  strokesOf,
  describeEffects,
  describeTypography,
  inVisualOrder,
  formatTree,
  describeSpecFile,
};
