#!/usr/bin/env node

/**
 * Spec Analyzer CLI for figma-to-spec
 * https://github.com/pedroab0/skills
 *
 * Deeply analyzes extracted Figma node specifications (.specs/*.json) offline
 * and generates structured Markdown or JSON reports (layout tree, full copy
 * inventory, component instances & prop matrices, design tokens, typography
 * scale, normalized icons, and image assets) without loading huge raw ASTs
 * into agent context.
 *
 * Usage:
 *   node analyze_spec.js .specs/card.json [--markdown] [--json] [--output <path>]
 *   node analyze_spec.js card --markdown --max-depth 6
 */

const fs = require('fs');
const path = require('path');
const {
  decodeTextBuffer,
  resolveSpecPath,
  dropMissingSvgs,
  describePaint,
  strokesOf,
  describeEffects,
  describeTypography,
  inVisualOrder,
  formatTree,
} = require('./inspect_spec.js');

// ANSI colors & styling
const isColorSupported = !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR);
const style = {
  bold: (t) => (isColorSupported ? `\x1b[1m${t}\x1b[0m` : t),
  dim: (t) => (isColorSupported ? `\x1b[2m${t}\x1b[0m` : t),
  green: (t) => (isColorSupported ? `\x1b[32m${t}\x1b[0m` : t),
  cyan: (t) => (isColorSupported ? `\x1b[36m${t}\x1b[0m` : t),
  yellow: (t) => (isColorSupported ? `\x1b[33m${t}\x1b[0m` : t),
};

// What the design file cannot say. The agent replaces each one, and none may stay in a finished spec.
const TODO = 'TODO(agent):';

// Values shown per table cell. The rest is announced, and --json has all of them.
const MAX_LISTED = 10;

// -----------------------------------------------------------------------------
// Default Output Path
// -----------------------------------------------------------------------------

function getDefaultOutputPath(specFilePath, isJson = false) {
  const dir = specFilePath ? path.dirname(specFilePath) : path.resolve('.specs');
  const rawBase = specFilePath ? path.basename(specFilePath, path.extname(specFilePath)) : '';
  const cleanBase = rawBase.replace(/-ui\.spec$|\.spec$/i, '').trim();
  if (isJson) {
    return path.join(dir, cleanBase ? `${cleanBase}-analysis.json` : 'ui.analysis.json');
  }
  return path.join(dir, cleanBase ? `${cleanBase}-ui.spec.md` : 'ui.spec.md');
}

// -----------------------------------------------------------------------------
// Normalization & Formatting Helpers
// -----------------------------------------------------------------------------

function normalizeIconName(rawName) {
  if (!rawName || typeof rawName !== 'string') return 'icon';
  let cleaned = rawName.trim();
  cleaned = cleaned.replace(/^(?:icons?|ic|ico)[\/_\-\s]+/i, '');
  cleaned = cleaned.replace(/[\/_\s]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return cleaned || rawName.trim().toLowerCase();
}

// "icon/x", "ic_x" or "ico-x". A component may also be called just "Icons", with the glyph in a prop.
const ICON_PREFIX = /^(?:icons?|ic|ico)[\/_\-\s]/i;
const ICON_COMPONENT = /^(?:icons?|ic|ico)$/i;
const GENERIC_VECTOR = /^vectors?\b/i;

// The name of the icon this layer is, or null.
function iconNameOf(node, insideComponent) {
  const name = node.name || '';
  if (node.type === 'INSTANCE') {
    const component = (node.component && node.component.name) || name;
    if (ICON_COMPONENT.test(component)) {
      const glyph = Object.entries(node.props || {}).find(
        ([key, value]) => typeof value === 'string' && /[a-z]/i.test(value) && !/size|state|status|style|weight|colou?r|theme/i.test(key),
      );
      return glyph ? glyph[1] : component;
    }
    return node.svg || ICON_PREFIX.test(component) || ICON_PREFIX.test(name) ? component : null;
  }
  // The strokes of an icon component are not icons themselves.
  if (insideComponent && GENERIC_VECTOR.test(name)) return null;
  return node.type === 'VECTOR' || node.isSvg || ICON_PREFIX.test(name) ? name || 'vector' : null;
}

function formatDimensions(bounds) {
  if (!bounds || (bounds.width == null && bounds.height == null)) return null;
  const w = bounds.width != null ? Math.round(bounds.width) : '?';
  const h = bounds.height != null ? Math.round(bounds.height) : '?';
  return `${w}×${h}px`;
}

function formatPadding(padding) {
  if (!padding || typeof padding !== 'object') return null;
  const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return null;
  if (top === right && right === bottom && bottom === left) return `${top}px`;
  if (top === bottom && left === right) return `${top}px ${right}px`;
  return `${top}px ${right}px ${bottom}px ${left}px`;
}

function formatPropsSummary(props) {
  if (!props || typeof props !== 'object') return '';
  const keys = Object.keys(props);
  if (keys.length === 0) return '';
  return keys.map((k) => `${k}=${JSON.stringify(props[k])}`).join(' ');
}

// Text for a table cell, as in the design: no hidden HTML comment, no broken column, line breaks kept.
function cell(value) {
  return String(value == null ? '' : value).trim().replace(/[\\|<`]/g, '\\$&').replace(/\r\n|[\r\n\u2028]/g, '<br>');
}

// A code span has no escape for a backtick, and a backslash there breaks the escape of a pipe.
function code(value) {
  const text = String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  return /[`\\]/.test(text) ? cell(text) : `\`${text.replace(/\|/g, '\\|')}\``;
}

function listSome(items) {
  const rest = items.length - MAX_LISTED;
  return items.slice(0, MAX_LISTED).join(', ') + (rest > 0 ? `, +${rest} more` : '');
}

// The same tree without the layers below a depth.
function clipTree(node, depth) {
  if (!node || !Array.isArray(node.children)) return node;
  const { children, ...rest } = node;
  return depth > 1 ? { ...rest, children: children.map((child) => clipTree(child, depth - 1)) } : rest;
}

// -----------------------------------------------------------------------------
// Deep AST Traversal & Analysis
// -----------------------------------------------------------------------------

function analyzeSpec(specData, specFilePath = '', options = {}) {
  if (!specData || typeof specData !== 'object' || Array.isArray(specData)) {
    throw new Error('Invalid AST spec: expected a JSON object containing a Figma node tree.');
  }

  let root = specData;
  if (specData.node && typeof specData.node === 'object') {
    root = specData.node;
  } else if (specData.document && typeof specData.document === 'object') {
    root = specData.document;
  }

  const hasNodeStructure = Boolean(
    root &&
      typeof root === 'object' &&
      (root.type || Array.isArray(root.children) || root.bounds || root.layoutMode),
  );
  if (!hasNodeStructure) {
    if (specData.tokens || specData.variables) {
      throw new Error(
        'This file is a tokens-only dictionary (no Figma node tree). Extract a frame AST spec without --tokens before running analyze_spec.js.',
      );
    }
    throw new Error(
      'Invalid AST spec: no Figma node tree found (expected top-level "node", "document", or node fields such as "type" and "children").',
    );
  }

  const meta = {
    fileKey: (specData && specData.fileKey) || null,
    fileName: (specData && specData.fileName) || null,
    nodeId: (specData && specData.nodeId) || null,
    lastModified: (specData && specData.lastModified) || null,
  };

  const stats = {
    totalNodes: 0,
    maxDepth: 0,
    typesCount: {},
  };

  const tokens = {
    semanticColors: new Map(), // token -> { values: Set, count, roles: Set }
    rawColors: new Map(), // hex or CSS gradient -> { count, roles: Set }
    spacing: new Map(), // token -> { value, count }
    radii: new Map(), // token -> { value, count }
    effects: new Map(), // label -> count
  };

  const instances = new Map(); // componentName -> { count, variants: Set, propShapes: Map<string, number>, parents: Set }
  const textInventory = [];
  const typographyScale = new Map(); // "token=Family size/line-height weight" -> { fontSize, count }
  const icons = new Map(); // normalizedName -> { rawNames: Set, dimensions: Set, count }
  const images = []; // { name, dimensions, scaleMode, cornerRadius, cornerRadiusToken }

  function addColor(token, value, role) {
    const color = value.startsWith('#') ? value.toUpperCase() : value;
    const [map, key] = token ? [tokens.semanticColors, token.trim()] : [tokens.rawColors, color];
    if (!map.has(key)) map.set(key, { ...(token && { values: new Set() }), count: 0, roles: new Set() });
    const entry = map.get(key);
    entry.count++;
    entry.roles.add(role);
    if (token) entry.values.add(color);
  }

  function addPaints(paints, bounds, role) {
    for (const paint of (Array.isArray(paints) ? paints : []).filter(Boolean)) {
      if (paint.type === 'IMAGE') continue;
      addColor(paint.token, describePaint(typeof paint === 'string' ? paint : { ...paint, token: undefined }, bounds), role);
      for (const stop of paint.stops || []) if (stop.token) addColor(stop.token, stop.color, 'gradient');
    }
  }

  // The alignment, the line limit and the link belong to one layer, not to the type scale.
  function typographyKey(t) {
    if (!t || !(t.fontFamily || t.fontSize)) return '';
    return describeTypography({ ...t, textAlignHorizontal: undefined, textAlignVertical: undefined, maxLines: undefined, link: undefined });
  }

  function addTypography(typography) {
    const key = typographyKey(typography);
    if (!key) return;
    const entry = typographyScale.get(key) || { fontSize: typography.fontSize || 0, count: 0 };
    entry.count++;
    typographyScale.set(key, entry);
  }

  function addScaleToken(map, tokenName, value) {
    if (!tokenName) return;
    const key = String(tokenName);
    const existing = map.get(key);
    if (existing) {
      existing.count++;
      if (value && !existing.value) existing.value = value;
    } else {
      map.set(key, { value: value || '', count: 1 });
    }
  }

  function recordIcon(rawName, bounds) {
    const normalized = normalizeIconName(rawName);
    let entry = icons.get(normalized);
    if (!entry) {
      entry = { rawNames: new Set(), dimensions: new Set(), count: 0 };
      icons.set(normalized, entry);
    }
    entry.count++;
    if (rawName) entry.rawNames.add(rawName);
    const dim = formatDimensions(bounds);
    if (dim) entry.dimensions.add(dim);
  }

  function walk(node, depth = 1, parentName = null, insideComponent = false) {
    if (!node || typeof node !== 'object') return;

    stats.totalNodes++;
    if (depth > stats.maxDepth) stats.maxDepth = depth;

    const type = node.type || 'UNKNOWN';
    stats.typesCount[type] = (stats.typesCount[type] || 0) + 1;

    // Component Instances
    const isInstance = type === 'INSTANCE' || Boolean(node.component && node.component.name);
    if (isInstance) {
      const compName = (node.component && node.component.name) || node.name || 'Component';
      let entry = instances.get(compName);
      if (!entry) {
        entry = { count: 0, variants: new Set(), propShapes: new Map(), parents: new Set() };
        instances.set(compName, entry);
      }
      entry.count++;
      if (node.component && node.component.variant) {
        entry.variants.add(node.component.variant);
      }
      const shape = formatPropsSummary(node.props) || '(default)';
      entry.propShapes.set(shape, (entry.propShapes.get(shape) || 0) + 1);
      if (parentName) entry.parents.add(parentName);
      for (const text of node.texts || []) {
        textInventory.push({ layer: compName, text, typography: '', color: '', parent: parentName });
      }
    }

    // Icons / Vectors
    const iconName = iconNameOf(node, insideComponent);
    if (iconName) recordIcon(iconName, node.bounds);

    // Spacing & Radii Tokens
    // With SPACE_BETWEEN the stored gap is whatever was left over, not a design value.
    if (node.itemSpacingToken && node.primaryAxisAlignItems !== 'SPACE_BETWEEN') {
      addScaleToken(tokens.spacing, node.itemSpacingToken, node.itemSpacing != null ? `${node.itemSpacing}px` : '');
    }
    if (node.paddingToken) {
      const padVal = formatPadding(node.padding);
      addScaleToken(tokens.spacing, node.paddingToken, padVal || '');
    }
    if (node.cornerRadiusToken) {
      addScaleToken(tokens.radii, node.cornerRadiusToken, [].concat(node.cornerRadius ?? node.cornerRadii ?? []).map((v) => `${v}px`).join(' '));
    }

    // Colors, images and effects
    addPaints(node.fills, node.bounds, 'fill');
    addPaints(strokesOf(node), node.bounds, 'stroke');
    for (const fill of Array.isArray(node.fills) ? node.fills : []) {
      if (!fill || fill.type !== 'IMAGE') continue;
      images.push({
        name: node.name || 'Image',
        dimensions: formatDimensions(node.bounds) || 'Fluid',
        scaleMode: fill.scaleMode || 'FILL',
        cornerRadius: node.cornerRadius != null ? `${node.cornerRadius}px` : null,
        cornerRadiusToken: node.cornerRadiusToken || null,
      });
    }
    if (Array.isArray(node.effects) && node.effects.length) {
      const key = describeEffects(node);
      tokens.effects.set(key, (tokens.effects.get(key) || 0) + 1);
    }

    // Typography & Text Inventory
    if (type === 'TEXT') {
      const typography = typographyKey(node.typography || node.style);
      addTypography(node.typography || node.style);
      // A text with mixed styles: count only the parts that differ from the layer.
      for (const segment of node.segments || []) {
        if (JSON.stringify(segment.fills) !== JSON.stringify(node.fills)) addPaints(segment.fills, node.bounds, 'fill');
        if (typographyKey(segment.typography) !== typography) addTypography(segment.typography);
      }
      const text = typeof node.characters === 'string' ? node.characters.trim() : '';
      if (text) {
        textInventory.push({
          layer: node.name || 'Text',
          text,
          typography,
          color: (node.fills || []).map((p) => (p.token ? p.token.trim() : describePaint(p, node.bounds))).join(' + '),
          parent: parentName,
        });
      }
    }

    // Traverse children
    for (const child of inVisualOrder(node)) walk(child.node, depth + 1, node.name || parentName, insideComponent || isInstance);
  }

  walk(root, 1, null);

  if (specFilePath) dropMissingSvgs(root, path.dirname(specFilePath));
  const { maxDepth = null } = options;
  const treeLines = formatTree({ ...specData, node: maxDepth ? clipTree(root, maxDepth) : root }).split('\n');

  // Companion Preview Image Resolution
  let companionImage = null;
  if (specFilePath) {
    const dir = path.dirname(specFilePath);
    const baseName = path.basename(specFilePath, '.json');
    const companionPngPath = path.join(dir, `${baseName}.png`);
    companionImage = {
      path: companionPngPath,
      exists: fs.existsSync(companionPngPath),
    };
  } else if (specData && specData.image && specData.image.path) {
    companionImage = {
      path: specData.image.path,
      exists: fs.existsSync(specData.image.path),
    };
  }

  const rootLayout = {
    name: root.name || 'Root',
    type: root.type || 'FRAME',
    width: root.bounds ? root.bounds.width : null,
    height: root.bounds ? root.bounds.height : null,
    layoutMode: root.layoutMode || 'NONE',
    layoutWrap: root.layoutWrap || null,
    primaryAxisAlignItems: root.primaryAxisAlignItems || null,
    counterAxisAlignItems: root.counterAxisAlignItems || null,
    itemSpacing: root.itemSpacing || 0,
    itemSpacingToken: root.itemSpacingToken || null,
    padding: root.padding || null,
    paddingToken: root.paddingToken || null,
    cornerRadius: root.cornerRadius || null,
    cornerRadiusToken: root.cornerRadiusToken || null,
  };

  return {
    specFilePath,
    meta,
    rootLayout,
    stats,
    treeLines,
    maxDepthUsed: maxDepth,
    tokensUnavailable: specData.tokensUnavailable || null,
    textInventory,
    typographyScale,
    instances,
    tokens,
    icons,
    images,
    companionImage,
  };
}

// -----------------------------------------------------------------------------
// Markdown Specification Formatter
// -----------------------------------------------------------------------------

function formatMarkdownSpec(data, options = {}) {
  const includeTree = options.includeTree !== false;
  const {
    specFilePath,
    meta,
    rootLayout,
    stats,
    treeLines,
    maxDepthUsed,
    tokensUnavailable,
    textInventory,
    typographyScale,
    instances,
    tokens,
    icons,
    images,
    companionImage,
  } = data;

  const lines = [];
  const specLabel = specFilePath ? path.basename(specFilePath) : 'spec.json';
  const dimStr = rootLayout.width != null && rootLayout.height != null
    ? `${Math.round(rootLayout.width)}×${Math.round(rootLayout.height)}px`
    : 'Fluid';

  lines.push(`# ${cell(rootLayout.name)} — UI & Functional Specification`);
  lines.push('');

  const metaParts = [`Source: ${code(specLabel)}`, `Dimensions: \`${dimStr}\``];
  if (companionImage && companionImage.exists) {
    metaParts.push(`Preview: \`${path.basename(companionImage.path)}\``);
  }
  if (meta.fileKey) {
    metaParts.push(`Figma File: \`${meta.fileKey}\`${meta.nodeId ? ` (Node \`${meta.nodeId}\`)` : ''}`);
  }
  lines.push(`> ${metaParts.join(' | ')}`);
  lines.push('');

  // 1. Overview
  lines.push('## 1. Overview');
  lines.push('');
  lines.push(`- **Root**: ${code(treeLines.find((line) => !line.startsWith('#')).split(' | ').join(', '))}`);
  lines.push(`- **Layers**: ${stats.totalNodes}, up to ${stats.maxDepth} levels deep`);
  lines.push(`- **Purpose**: ${TODO} what this screen or component does and its primary user goal`);
  lines.push('');

  // 2. Functional & Content Breakdown
  lines.push('## 2. Functional & Content Breakdown');
  lines.push('');
  lines.push('### User-Facing Regions');
  lines.push('');
  lines.push(`${TODO} one bullet per region, top to bottom: its role and behavior`);
  lines.push('');
  lines.push('### Interactive Elements & States');
  lines.push('');
  lines.push(`${TODO} buttons, inputs, toggles and links with their states; mark what is not in the design as *(inferred)*`);
  lines.push('');

  // Copy inventory. Each style gets a short id, explained in the type scale of section 5.
  const typeScale = Array.from(typographyScale.entries()).sort(([, a], [, b]) => b.fontSize - a.fontSize);
  const styleIds = new Map(typeScale.map(([key], i) => [key, `T${i + 1}`]));
  const oneLine = (value) => value.replace(/\s+/g, ' ');
  const allTexts = new Set(textInventory.map((item) => oneLine(item.text)));
  const copy = new Map();
  for (const { layer, text, typography, color } of textInventory) {
    // Figma names a text layer after its first content, and the copies of a component keep that name. The extractors end long names with "…".
    const isText = allTexts.has(oneLine(layer)) || (layer.endsWith('…') && oneLine(text).startsWith(layer.slice(0, -1)));
    const layerName = isText ? '' : code(layer);
    const row = `${cell(text)} | ${layerName} | ${styleIds.get(typography) || '—'} | ${color ? code(color) : '—'}`;
    copy.set(row, (copy.get(row) || 0) + 1);
  }
  lines.push('### Copy & Text Inventory');
  lines.push('');
  if (copy.size > 0) {
    lines.push(`All ${textInventory.length} texts, top to bottom, equal rows merged. A layer shows only when its name is not itself a text. Styles: section 5.`);
    lines.push('');
    lines.push('| Text | Layer | Style | Color / Token | Uses |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const [row, uses] of copy) lines.push(`| ${row} | ${uses} |`);
  } else {
    lines.push('_No text layers found in this specification._');
  }
  lines.push('');

  // 3. Layout & Structure Tree
  if (includeTree) {
    lines.push('## 3. Layout & Structure Tree');
    lines.push('');
    lines.push('```text');
    lines.push(...treeLines);
    lines.push('```');
    if (maxDepthUsed && stats.maxDepth > maxDepthUsed) {
      lines.push('');
      lines.push(`_Tree truncated at depth ${maxDepthUsed} of ${stats.maxDepth}. Re-run without \`--max-depth\` for the full tree._`);
    }
    lines.push('');
  }

  // 4. Component Inventory
  lines.push('## 4. Component Inventory');
  lines.push('');
  if (instances.size > 0) {
    lines.push('| Component | Count | Prop / Variant Shapes | Parent Contexts |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const [compName, info] of instances.entries()) {
      const shapes = listSome(Array.from(info.propShapes.entries()).map(([shape, cnt]) => (cnt > 1 ? `${code(shape)} (${cnt}x)` : code(shape))));
      const parents = listSome(Array.from(info.parents).map(code)) || 'Root';
      lines.push(`| ${code(compName)} | ${info.count} | ${shapes} | ${parents} |`);
    }
  } else {
    lines.push('_No external component instances detected (atomic layout)._');
  }
  lines.push('');

  // 5. Design Tokens & Visual System
  lines.push('## 5. Design Tokens & Visual System');
  lines.push('');

  lines.push('### Semantic Color Tokens');
  lines.push('');
  if (tokens.semanticColors.size > 0) {
    lines.push('| Token | Value | Roles | Uses |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const [tokenName, info] of tokens.semanticColors.entries()) {
      lines.push(`| ${code(tokenName)} | ${listSome(Array.from(info.values).map(code))} | ${Array.from(info.roles).join(', ')} | ${info.count} |`);
    }
  } else {
    lines.push(`_${tokensUnavailable || 'No bound color tokens detected.'}_`);
  }
  lines.push('');

  if (tokens.rawColors.size > 0) {
    lines.push('### Raw / Un-tokenized Colors');
    lines.push('');
    lines.push('| Value | Roles | Uses |');
    lines.push('| :--- | :--- | :--- |');
    for (const [hex, info] of tokens.rawColors.entries()) {
      lines.push(`| ${code(hex)} | ${Array.from(info.roles).join(', ')} | ${info.count} |`);
    }
    lines.push('');
  }

  lines.push('### Spacing, Radii & Effects');
  lines.push('');
  if (tokens.spacing.size > 0) {
    const items = Array.from(tokens.spacing.entries()).map(([k, v]) => `${code(k)}${v.value ? ` (${v.value})` : ''} ×${v.count}`);
    lines.push(`- **Spacing Tokens**: ${items.join(', ')}`);
  }
  if (tokens.radii.size > 0) {
    const items = Array.from(tokens.radii.entries()).map(([k, v]) => `${code(k)}${v.value ? ` (${v.value})` : ''} ×${v.count}`);
    lines.push(`- **Radius Tokens**: ${items.join(', ')}`);
  }
  if (tokens.effects.size > 0) {
    const items = Array.from(tokens.effects.entries()).map(([k, cnt]) => `${code(k)} ×${cnt}`);
    lines.push(`- **Effects**: ${items.join(', ')}`);
  }
  if (tokens.spacing.size === 0 && tokens.radii.size === 0 && tokens.effects.size === 0) {
    lines.push('_No bound spacing, radius tokens, or effects detected._');
  }
  lines.push('');

  lines.push('### Typography Scale');
  lines.push('');
  if (typeScale.length > 0) {
    lines.push('| Style | Family size/line-height weight | Uses |');
    lines.push('| :--- | :--- | :--- |');
    for (const [key, { count }] of typeScale) lines.push(`| ${styleIds.get(key)} | ${code(key)} | ${count} |`);
  } else {
    lines.push('_No typography styles detected._');
  }
  lines.push('');

  lines.push('### Icons & Image Assets');
  lines.push('');
  if (icons.size > 0) {
    lines.push('**Icons / Vectors:**');
    lines.push('');
    lines.push('| Normalized Name | Raw Layer Name(s) | Dimensions | Uses |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const [norm, info] of icons.entries()) {
      lines.push(`| ${code(norm)} | ${listSome(Array.from(info.rawNames).map(code))} | ${listSome(Array.from(info.dimensions)) || '—'} | ${info.count} |`);
    }
    lines.push('');
  }
  if (images.length > 0) {
    lines.push('**Image Fills:**');
    lines.push('');
    lines.push('| Layer | Dimensions | Scale Mode | Corner Radius |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const img of images) {
      const rad = img.cornerRadiusToken
        ? `${code(img.cornerRadiusToken)}${img.cornerRadius ? ` (${img.cornerRadius})` : ''}`
        : img.cornerRadius || '—';
      lines.push(`| ${code(img.name)} | \`${img.dimensions}\` | \`${img.scaleMode}\` | ${rad} |`);
    }
    lines.push('');
  }
  if (icons.size === 0 && images.length === 0) {
    lines.push('_No icon vectors or image fills detected._');
    lines.push('');
  }

  // 6. Codebase Mapping
  if (options.hasCodebase !== false) {
    lines.push('## 6. Codebase Mapping & Implementation Gaps');
    lines.push('');
    lines.push(`${TODO} the detected stack (framework, styling, UI primitives, icon library); a table with Figma item, codebase target and status (Reuse, Mapped, Missing) for every component, token, icon and image above; what to create or confirm before building`);
    lines.push('');
  }

  return lines.join('\n');
}

// -----------------------------------------------------------------------------
// Terminal Summary Formatter
// -----------------------------------------------------------------------------

function formatTerminalSummary(data) {
  const { specFilePath, rootLayout, stats, textInventory, instances, tokens, icons, images, companionImage } = data;
  const lines = [];
  const fileSize = specFilePath && fs.existsSync(specFilePath)
    ? `(${(fs.statSync(specFilePath).size / 1024).toFixed(1)} KB)`
    : '';
  const dimStr = rootLayout.width != null && rootLayout.height != null
    ? `${Math.round(rootLayout.width)} × ${Math.round(rootLayout.height)} px`
    : 'Fluid';

  lines.push(`\n${style.bold(style.cyan('◆'))}  ${style.bold('Figma Spec Analyzer (figma-to-spec)')}`);
  lines.push(`${style.dim('│')}  ${style.bold('Spec:')}       ${specFilePath || 'inline'} ${style.dim(fileSize)}`);
  lines.push(`${style.dim('│')}  ${style.bold('Root:')}       "${rootLayout.name}" (${rootLayout.type}, ${style.cyan(dimStr)}, ${rootLayout.layoutMode})`);
  if (companionImage) {
    const status = companionImage.exists ? style.green('[Found]') : style.yellow('[Not downloaded]');
    lines.push(`${style.dim('│')}  ${style.bold('Preview:')}    ${companionImage.path} ${status}`);
  }
  lines.push(`${style.dim('│')}  ${style.bold('Nodes:')}      ${stats.totalNodes} nodes (max depth ${stats.maxDepth})`);
  lines.push(`${style.dim('│')}  ${style.bold('Components:')} ${instances.size} unique component(s)`);
  lines.push(`${style.dim('│')}  ${style.bold('Copy:')}       ${textInventory.length} text layer(s)`);
  lines.push(`${style.dim('│')}  ${style.bold('Tokens:')}     ${tokens.semanticColors.size} semantic colors, ${tokens.rawColors.size} raw hex, ${tokens.spacing.size} spacing, ${tokens.radii.size} radii`);
  lines.push(`${style.dim('│')}  ${style.bold('Assets:')}     ${icons.size} icon(s), ${images.length} image layer(s)`);
  lines.push(`${style.green('✔')}  ${style.bold('Analysis complete.')} ${style.dim('Pass --markdown or --output <path> to emit the full spec scaffold.')}\n`);

  return lines.join('\n');
}

// -----------------------------------------------------------------------------
// Serialization Helper
// -----------------------------------------------------------------------------

function serializeAnalysis(data) {
  return JSON.stringify(
    data,
    (key, value) => {
      if (value instanceof Set) return Array.from(value);
      if (value instanceof Map) return Object.fromEntries(value);
      return value;
    },
    2,
  );
}

// -----------------------------------------------------------------------------
// CLI Parsing & Execution
// -----------------------------------------------------------------------------

function printUsage() {
  console.log(`
Spec Analyzer CLI - figma-to-spec
Analyze extracted Figma JSON specs (.specs/*.json) offline to generate Markdown UI & functional specifications.

Usage:
  node analyze_spec.js <path-or-name> [options]

Arguments:
  <path-or-name>         Path to JSON spec (e.g. .specs/card.json) or shorthand (e.g. card)

Options:
  --markdown, -m         Output a structured GitHub Flavored Markdown specification scaffold
  --json, -j             Output the full structured JSON analysis
  --output [path], -o    Write output to a file (defaults to <dir>/<name>-ui.spec.md, or ui.spec.md)
  --force, -f            Overwrite an existing output file (its manual edits are lost)
  --max-depth <number>   Maximum depth for the structural layout tree (default: no limit)
  --no-tree              Omit the structural layout tree section
  --help, -h             Show this help message

Examples:
  node analyze_spec.js .specs/card.json --markdown
  node analyze_spec.js card --markdown --output
  node analyze_spec.js card --markdown --output .specs/card-ui.spec.md
  node analyze_spec.js card --json
`);
}

function parseCliArgs(argv) {
  const result = {
    help: false,
    markdown: false,
    json: false,
    outputPath: null,
    force: false,
    maxDepth: null,
    includeTree: true,
    target: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--markdown' || arg === '-m') {
      result.markdown = true;
    } else if (arg === '--json' || arg === '-j') {
      result.json = true;
    } else if (arg === '--output' || arg === '-o') {
      if (argv[i + 1] && !argv[i + 1].startsWith('-')) {
        result.outputPath = argv[++i];
      } else {
        result.outputPath = 'AUTO';
      }
    } else if (arg === '--force' || arg === '-f') {
      result.force = true;
    } else if (arg === '--max-depth') {
      const nextVal = argv[i + 1];
      if (!nextVal || nextVal.startsWith('-')) {
        throw new Error('Option --max-depth requires a positive integer (e.g. --max-depth 4).');
      }
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --max-depth value "${nextVal}". Expected a positive integer (e.g. --max-depth 4).`);
      }
      result.maxDepth = parsed;
    } else if (arg === '--no-tree') {
      result.includeTree = false;
    } else if (!arg.startsWith('-') && !result.target) {
      result.target = arg;
    }
  }

  return result;
}

// What an application has in its root. Without any of it, there is nothing to map the design to.
const CODEBASE_MARKERS = ['package.json', 'src', 'app', 'components', 'lib', 'index.html', 'composer.json', 'pubspec.yaml', 'Gemfile', 'manage.py'];

function main() {
  const args = process.argv.slice(2);

  try {
    const parsed = parseCliArgs(args);

    if (args.length === 0 || parsed.help) {
      printUsage();
      process.exit(0);
    }

    if (!parsed.target) {
      console.error('Error: Missing spec file argument.');
      printUsage();
      process.exit(1);
    }

    const resolvedPath = resolveSpecPath(parsed.target);
    const rawContent = decodeTextBuffer(fs.readFileSync(resolvedPath));
    let specJson;
    try {
      specJson = JSON.parse(rawContent);
    } catch (parseErr) {
      throw new Error(`Invalid JSON in "${resolvedPath}": ${parseErr.message}`);
    }

    const analysis = analyzeSpec(specJson, resolvedPath, { maxDepth: parsed.maxDepth });

    const hasCodebase = CODEBASE_MARKERS.some((name) => fs.existsSync(name));
    const markdownOptions = { includeTree: parsed.includeTree, hasCodebase };

    if (parsed.outputPath) {
      const outContent = parsed.json ? serializeAnalysis(analysis) : formatMarkdownSpec(analysis, markdownOptions);
      const resolvedOut =
        parsed.outputPath === 'AUTO'
          ? getDefaultOutputPath(resolvedPath, parsed.json)
          : path.resolve(parsed.outputPath);
      const displayOut =
        parsed.outputPath === 'AUTO'
          ? path.relative(process.cwd(), resolvedOut) || resolvedOut
          : parsed.outputPath;
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      if (fs.existsSync(resolvedOut) && fs.statSync(resolvedOut).isFile()) {
        if (fs.realpathSync.native(resolvedOut) === fs.realpathSync.native(resolvedPath)) {
          throw new Error(`"${displayOut}" is the input spec itself. Choose another --output path.`);
        }
        if (!parsed.force) {
          throw new Error(`"${displayOut}" already exists and may contain manual edits. To update it, run again without --output and edit only what changed. --force overwrites it.`);
        }
      }
      fs.writeFileSync(resolvedOut, outContent, 'utf8');
      const sizeKb = (Buffer.byteLength(outContent, 'utf8') / 1024).toFixed(1);
      console.log(`✔ Wrote specification to ${displayOut} (${sizeKb} KB)`);
      if (!parsed.json) {
        console.log(`Read it, then replace every "${TODO}" in place, in one turn. Everything else is complete: do not rewrite the file.`);
        if (!hasCodebase) console.log('This folder has no application code, so there is no section 6 (codebase mapping).');
      }
    } else if (parsed.json) {
      console.log(serializeAnalysis(analysis));
    } else if (parsed.markdown) {
      console.log(formatMarkdownSpec(analysis, markdownOptions));
    } else {
      console.log(formatTerminalSummary(analysis));
    }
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
  getDefaultOutputPath,
  normalizeIconName,
  analyzeSpec,
  formatMarkdownSpec,
  formatTerminalSummary,
  serializeAnalysis,
  parseCliArgs,
};
