// Node JSON Extractor - Figma Plugin Backend (code.js)
// Exports compact, design-system-aware Node JSON and companion PNG preview for developer handoff.

figma.showUI(__html__, { width: 440, height: 564, themeColors: true });

function sanitizeFileName(name) {
  if (!name || typeof name !== 'string') return 'spec';
  return name
    .toLowerCase()
    .replace(/[^\w\d-_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'spec';
}

function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

function formatRgba(color, opacity = 1) {
  if (!color || typeof color !== 'object') return undefined;
  if (typeof color.r !== 'number' || typeof color.g !== 'number' || typeof color.b !== 'number') return undefined;
  const r = clamp(Math.round(color.r * 255), 0, 255);
  const g = clamp(Math.round(color.g * 255), 0, 255);
  const b = clamp(Math.round(color.b * 255), 0, 255);
  const alpha = typeof opacity === 'number' ? opacity : 1;
  const a = clamp(Number(alpha.toFixed(3)), 0, 1);

  if (a >= 0.999) {
    const toHex = (c) => c.toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function normalizePropKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return '';
  let clean = rawKey.replace(/#.*$/, '').trim();
  return clean
    .replace(/[^\p{L}\p{N}]+(\p{L})/gu, (_, chr) => chr.toUpperCase())
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .replace(/^\p{Lu}/u, (chr) => chr.toLowerCase());
}

function normalizeComponentProps(componentProperties) {
  if (!componentProperties || typeof componentProperties !== 'object') return undefined;
  const props = {};
  for (const [key, propDef] of Object.entries(componentProperties)) {
    const cleanKey = normalizePropKey(key);
    if (!cleanKey) continue;
    if (propDef && typeof propDef === 'object' && 'value' in propDef) {
      if (typeof propDef.value === 'string' || typeof propDef.value === 'boolean' || typeof propDef.value === 'number') {
        props[cleanKey] = propDef.value;
      }
    } else if (typeof propDef === 'string' || typeof propDef === 'boolean' || typeof propDef === 'number') {
      props[cleanKey] = propDef;
    }
  }
  return Object.keys(props).length > 0 ? props : undefined;
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// Names of the variables and styles used by the selection, by ID. Figma only gives them asynchronously, so they are loaded first.
let tokenNames = new Map();

const isStyleId = (id) => typeof id === 'string' && id !== '';
const TEXT_SEGMENT_FIELDS = ['fontName', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'fills', 'fillStyleId', 'textStyleId', 'hyperlink'];

function getTextSegments(node) {
  try {
    return node.getStyledTextSegments(TEXT_SEGMENT_FIELDS);
  } catch (_) {
    return [];
  }
}

async function loadTokenNames(root) {
  const variables = new Set();
  const styles = new Set();
  const collect = (source) => {
    for (const key of ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'textStyleId']) {
      if (isStyleId(safeGet(source, key))) styles.add(safeGet(source, key));
    }
    const bound = JSON.stringify(['boundVariables', 'fills', 'strokes'].map((key) => safeGet(source, key)));
    for (const id of bound.match(/VariableID:[^"]+/g) || []) variables.add(id);
  };
  const walk = (node) => {
    collect(node);
    collect(vectorPaintSource(node));
    if (safeGet(node, 'type') === 'TEXT') getTextSegments(node).forEach(collect);
    getVisibleChildren(node).forEach(walk);
  };
  walk(root);

  const names = new Map();
  const load = async (id, request) => {
    try {
      const found = await request(id);
      if (found && found.name) names.set(id, found.name);
    } catch (_) {} // Without the name, the layer still has its value.
  };
  await Promise.all([
    ...Array.from(variables, (id) => load(id, (v) => figma.variables.getVariableByIdAsync(v))),
    ...Array.from(styles, (id) => load(id, (v) => figma.getStyleByIdAsync(v))),
  ]);
  return names;
}

const boundToken = (source, field) => {
  const alias = safeGet(safeGet(source, 'boundVariables'), field);
  return alias ? tokenNames.get(alias.id) : undefined;
};

// One token for the four sides, or one name (or number) per side when they differ.
function sidesToken(node, fields) {
  const tokens = fields.map((field) => boundToken(node, field));
  if (!tokens.some(Boolean)) return undefined;
  if (tokens.every((t) => t === tokens[0])) return tokens[0];
  return tokens.map((t, i) => t || round3(safeGet(node, fields[i], 0))).join(' ');
}

// Figma stores where the layer falls in the gradient. The REST API gives the inverse: start, end and width handles in the layer.
function gradientHandles(paint) {
  const t = safeGet(paint, 'gradientTransform');
  if (!Array.isArray(t)) return undefined;
  const [[a, b, c], [d, e, f]] = t;
  const det = a * e - b * d;
  if (!det) return undefined;
  const at = (x, y) => [round3((e * (x - c) - b * (y - f)) / det), round3((a * (y - f) - d * (x - c)) / det)];
  return paint.type === 'GRADIENT_LINEAR' ? [at(0, 0.5), at(1, 0.5), at(0, 1)] : [at(0.5, 0.5), at(1, 0.5), at(0.5, 1)];
}

function simplifyFills(fills, styleId) {
  if (!Array.isArray(fills) || fills.length === 0) return undefined;
  const visible = fills.filter((f) => f && typeof f === 'object' && f.visible !== false);
  const result = [];
  for (const fill of visible) {
    const paint = { type: fill.type };
    if (fill.type === 'SOLID') {
      paint.color = formatRgba(fill.color, fill.opacity);
      if (!paint.color) continue;
    } else if (fill.type === 'IMAGE') {
      paint.scaleMode = fill.scaleMode;
      if (typeof fill.opacity === 'number' && fill.opacity < 0.999) paint.opacity = round3(fill.opacity);
    } else if (typeof fill.type === 'string' && fill.type.startsWith('GRADIENT_')) {
      const opacity = typeof fill.opacity === 'number' ? fill.opacity : 1;
      const handles = gradientHandles(fill);
      if (handles) paint.handles = handles;
      paint.stops = (fill.gradientStops || []).map((stop) => {
        const out = { position: round3(stop.position), color: formatRgba(stop.color, stop.color.a * opacity) };
        const token = boundToken(stop, 'color');
        if (token) out.token = token;
        return out;
      });
    } else {
      continue;
    }
    const token = boundToken(fill, 'color') || (visible.length === 1 ? tokenNames.get(styleId) : undefined);
    if (token) paint.token = token;
    result.push(paint);
  }
  return result.length > 0 ? result : undefined;
}

function simplifyStrokes(node) {
  const paints = simplifyFills(safeGet(node, 'strokes'), safeGet(node, 'strokeStyleId'));
  if (!paints) return undefined;
  const sides = ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight'];
  const weights = sides.map((side) => safeGet(node, side));
  const border = {};
  if (weights.every((w) => typeof w === 'number') && weights.some((w) => w !== weights[0])) border.weights = weights;
  else if (typeof safeGet(node, 'strokeWeight') === 'number') border.weight = node.strokeWeight;
  const weightToken = boundToken(node, 'strokeWeight') || sidesToken(node, sides);
  if (weightToken) border.weightToken = weightToken;
  if (typeof safeGet(node, 'strokeAlign') === 'string') border.align = node.strokeAlign;
  if (safeGet(node, 'dashPattern', []).length > 0) border.dashed = true;
  return paints.map((paint) => Object.assign({}, paint, border));
}

// Where the fills of a vector are. One with several colors, such as a logo, only has them region by region, and the first
// painted region stands for the layer.
function vectorPaintSource(node) {
  if (safeGet(node, 'fills') !== undefined) return node;
  return safeGet(safeGet(node, 'vectorNetwork'), 'regions', []).find((region) => region.fills && region.fills.length > 0) || node;
}

function vectorFills(node) {
  const source = vectorPaintSource(node);
  return simplifyFills(safeGet(source, 'fills'), safeGet(source, 'fillStyleId'));
}

// The color of a vector: its fill or, for an outline icon, its stroke.
function solidPaint(node) {
  const paints = vectorFills(node) || [];
  const strokes = simplifyFills(safeGet(node, 'strokes'), safeGet(node, 'strokeStyleId')) || [];
  return paints.find((p) => p.type === 'SOLID') || strokes.find((p) => p.type === 'SOLID') || null;
}

// Safely access properties on any Figma node, avoiding exceptions on Groups, Mixed symbols, etc.
function safeGet(obj, prop, fallback = undefined) {
  if (!obj || typeof obj !== 'object') return fallback;
  try {
    const val = obj[prop];
    if (typeof val === 'symbol') return fallback; // Filter figma.mixed symbols
    return val !== undefined ? val : fallback;
  } catch (_) {
    return fallback;
  }
}

// Safely resolve TextNode properties with automatic fallback to character range (0, 1) when figma.mixed
function safeGetTextProp(node, prop, rangeMethod, hasChars) {
  const direct = safeGet(node, prop);
  if (direct !== undefined) return direct;
  if (hasChars && rangeMethod && typeof node[rangeMethod] === 'function') {
    try {
      const ranged = node[rangeMethod](0, 1);
      if (typeof ranged !== 'symbol' && ranged !== undefined) {
        return ranged;
      }
    } catch (_) {}
  }
  return undefined;
}

function resolveFontWeight(explicitWeight, fontStyle) {
  if (typeof explicitWeight === 'number' && explicitWeight > 0) {
    return explicitWeight;
  }
  if (!fontStyle || typeof fontStyle !== 'string') return undefined;
  const s = fontStyle.toLowerCase();
  if (/thin|hairline/.test(s)) return 100;
  if (/extra\s*light|ultra\s*light/.test(s)) return 200;
  if (/light/.test(s)) return 300;
  if (/semi\s*bold|demi\s*bold/.test(s)) return 600;
  if (/extra\s*bold|ultra\s*bold/.test(s)) return 800;
  if (/bold/.test(s)) return 700;
  if (/black|heavy/.test(s)) return 900;
  if (/medium/.test(s)) return 500;
  if (/regular|normal|book|roman/.test(s)) return 400;
  return undefined;
}

const VECTOR_PRIMITIVE_TYPES = new Set([
  'VECTOR',
  'BOOLEAN_OPERATION',
  'STAR',
  'LINE',
  'REGULAR_POLYGON',
  'POLYGON',
]);

function cleanLayerName(rawName, fallback = 'Node') {
  if (!rawName || typeof rawName !== 'string') return fallback;
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  if (/^data:image\//i.test(trimmed)) return 'Image';
  if (/^(?:<svg\b|<\?xml\b)/i.test(trimmed)) return 'SVG';
  if (/^https?:\/\//i.test(trimmed) && trimmed.length > 60) {
    try {
      const lastSeg = trimmed.split('?')[0].split('/').pop();
      return (lastSeg && lastSeg.length <= 60) ? lastSeg : 'Image';
    } catch (_) {
      return 'Image';
    }
  }
  const singleLine = trimmed.replace(/\s+/g, ' ');
  return singleLine.length > 80 ? singleLine.slice(0, 80) + '…' : singleLine;
}

function isRawAssetString(str) {
  if (!str || typeof str !== 'string') return false;
  const t = str.trim();
  return /^data:image\//i.test(t) || /^(?:<svg\b|<\?xml\b)/i.test(t);
}

function nodeHasImageFill(node) {
  const fills = safeGet(node, 'fills');
  if (!Array.isArray(fills)) return false;
  return fills.some((f) => f && f.visible !== false && f.type === 'IMAGE');
}

function getVisibleChildren(node) {
  const children = safeGet(node, 'children');
  if (!Array.isArray(children) || children.length === 0) return [];
  return children.filter((c) => {
    try {
      return c && safeGet(c, 'visible', true) !== false;
    } catch (_) {
      return false;
    }
  });
}

const GRAPHIC_NAME_RE =
  /svg|icon|ícone|icone|logo|marca|brand|illustrat|ilustra|vector|vetor|symbol|simbol|símbolo|glyph|graphic|ornament|pattern|artwork/i;

function hasSvgExportSetting(node) {
  const settings = safeGet(node, 'exportSettings');
  if (!Array.isArray(settings) || settings.length === 0) return false;
  return settings.some((s) => s && String(safeGet(s, 'format', '')).toUpperCase() === 'SVG');
}

function subtreeHasNoInstances(node, maxNodes = 400) {
  let visited = 0;
  function walk(curr, isRoot) {
    if (++visited > maxNodes) return false;
    const t = safeGet(curr, 'type', '');
    if (!isRoot && (t === 'INSTANCE' || t === 'COMPONENT' || t === 'COMPONENT_SET')) return false;
    for (const k of getVisibleChildren(curr)) {
      if (!walk(k, false)) return false;
    }
    return true;
  }
  return walk(node, true);
}

// Detects whether a container (GROUP, FRAME, INSTANCE, COMPONENT) is purely an SVG / icon / vector illustration
function analyzeVectorSubtree(node, maxNodes = 600) {
  let visited = 0;
  let vectorPrimitiveCount = 0;
  let shapeCount = 0;
  let plainRectCount = 0;
  let primaryPaint = null;

  const rootType = safeGet(node, 'type', '');
  const hasSvgExport = hasSvgExportSetting(node);

  // An Auto-Layout FRAME with its own styling (e.g., Icon Badge) should keep its wrapper unless marked as SVG export
  if (rootType === 'FRAME' && !hasSvgExport) {
    const rootLm = safeGet(node, 'layoutMode');
    if (rootLm && rootLm !== 'NONE') {
      const ownFills = simplifyFills(safeGet(node, 'fills'));
      const ownStrokes = simplifyStrokes(node);
      const ownCr = safeGet(node, 'cornerRadius');
      if (ownFills || ownStrokes || (typeof ownCr === 'number' && ownCr > 0)) {
        return { isPure: false, primaryPaint: null };
      }
    }
  }

  function check(curr, isRoot) {
    if (++visited > maxNodes) return false;
    const t = safeGet(curr, 'type', '');
    if (t === 'TEXT' || t === 'SLICE' || t === 'STICKY' || t === 'TABLE') return false;
    if (!isRoot && (t === 'INSTANCE' || t === 'COMPONENT' || t === 'COMPONENT_SET')) return false;
    if (nodeHasImageFill(curr)) return false;

    if (!primaryPaint) primaryPaint = solidPaint(curr);

    if (VECTOR_PRIMITIVE_TYPES.has(t)) {
      vectorPrimitiveCount++;
      return true;
    }

    if (t === 'ELLIPSE') {
      shapeCount++;
      return true;
    }

    if (t === 'RECTANGLE') {
      const isMask = safeGet(curr, 'isMask') === true;
      const rName = String(safeGet(curr, 'name', ''));
      if (isMask || /clip|mask|vector|path|rect|bound|bg/i.test(rName)) {
        shapeCount++;
      } else {
        plainRectCount++;
      }
      return true;
    }

    if (t === 'GROUP' || t === 'FRAME' || (isRoot && (t === 'INSTANCE' || t === 'COMPONENT'))) {
      if (!isRoot && t === 'FRAME') {
        const lm = safeGet(curr, 'layoutMode');
        if (lm && lm !== 'NONE') return false;
      }
      const kids = getVisibleChildren(curr);
      if (kids.length === 0) return !isRoot;
      for (const k of kids) {
        if (!check(k, false)) return false;
      }
      return true;
    }

    return false;
  }

  const treeOk = check(node, true);
  if (!treeOk) {
    // Explicit SVG export setting on a self-contained graphic/logo (even if it contains logo <text>)
    const w = safeGet(node, 'width', 0);
    const h = safeGet(node, 'height', 0);
    if (
      hasSvgExport &&
      typeof w === 'number' &&
      typeof h === 'number' &&
      w <= 800 &&
      h <= 800 &&
      !nodeHasImageFill(node) &&
      subtreeHasNoInstances(node)
    ) {
      return { isPure: true, primaryPaint };
    }
    return { isPure: false, primaryPaint: null };
  }

  const w = safeGet(node, 'width', 9999);
  const h = safeGet(node, 'height', 9999);
  const isSmallGraphic = typeof w === 'number' && typeof h === 'number' && w <= 160 && h <= 160;
  const nodeName = String(safeGet(node, 'name', ''));
  const hasGraphicName = GRAPHIC_NAME_RE.test(nodeName);

  const hasEnoughPrimitives =
    vectorPrimitiveCount > 0 ||
    (shapeCount + plainRectCount >= 2 && (hasSvgExport || (isSmallGraphic && hasGraphicName)));

  const rectGuardOk =
    plainRectCount === 0 ||
    vectorPrimitiveCount >= 2 ||
    isSmallGraphic ||
    hasGraphicName ||
    hasSvgExport;

  const isPure = hasEnoughPrimitives && rectGuardOk;
  return { isPure, primaryPaint };
}

// Detects masked image groups (e.g., Mask group with photo + mask shape and zero UI text/components)
function analyzeMaskedImageSubtree(node) {
  const t = safeGet(node, 'type', '');
  if (t !== 'GROUP' && t !== 'FRAME') return null;
  const lm = safeGet(node, 'layoutMode');
  if (lm && lm !== 'NONE') return null;

  const kids = getVisibleChildren(node);
  if (kids.length === 0 || kids.length > 20) return null;

  let foundImageScaleMode = null;
  let hasMaskOrClip = false;

  function scan(curr) {
    const ct = safeGet(curr, 'type', '');
    if (ct === 'TEXT' || ct === 'INSTANCE' || ct === 'COMPONENT') return false;
    if (safeGet(curr, 'isMask') === true) hasMaskOrClip = true;

    const fills = safeGet(curr, 'fills');
    if (Array.isArray(fills)) {
      for (const f of fills) {
        if (f && f.visible !== false && f.type === 'IMAGE') {
          foundImageScaleMode = f.scaleMode || 'FILL';
        }
      }
    }

    const sub = getVisibleChildren(curr);
    for (const s of sub) {
      if (!scan(s)) return false;
    }
    return true;
  }

  if (!scan(node) || !foundImageScaleMode) return null;
  if (!hasMaskOrClip && !/mask|image|img|photo|avatar|banner|thumb/i.test(String(safeGet(node, 'name', '')))) {
    return null;
  }
  return { scaleMode: foundImageScaleMode };
}

function assignCleanCornerRadius(node, pruned) {
  const corners = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];
  const token = boundToken(node, 'cornerRadius') || sidesToken(node, corners);
  if (token) pruned.cornerRadiusToken = token;
  const cornerRadius = safeGet(node, 'cornerRadius');
  if (typeof cornerRadius === 'number' && cornerRadius > 0) {
    pruned.cornerRadius = Math.round(cornerRadius * 100) / 100;
    return;
  }
  const tl = safeGet(node, 'topLeftRadius');
  const tr = safeGet(node, 'topRightRadius');
  const br = safeGet(node, 'bottomRightRadius');
  const bl = safeGet(node, 'bottomLeftRadius');
  const r0 = typeof tl === 'number' && tl > 0 ? Math.round(tl * 100) / 100 : 0;
  const r1 = typeof tr === 'number' && tr > 0 ? Math.round(tr * 100) / 100 : 0;
  const r2 = typeof br === 'number' && br > 0 ? Math.round(br * 100) / 100 : 0;
  const r3 = typeof bl === 'number' && bl > 0 ? Math.round(bl * 100) / 100 : 0;
  if (r0 > 0 || r1 > 0 || r2 > 0 || r3 > 0) {
    if (r0 === r1 && r1 === r2 && r2 === r3) {
      pruned.cornerRadius = r0;
    } else {
      pruned.cornerRadii = [r0, r1, r2, r3];
    }
  }
}

// Takes a text layer's properties or one of its styled segments.
function simplifyTextStyle(source) {
  const typo = {};
  const { fontName, fontSize, lineHeight, letterSpacing } = source;
  if (fontName && fontName.family) typo.fontFamily = fontName.family;
  if (fontName && fontName.style) typo.fontStyle = fontName.style;

  const weight = resolveFontWeight(source.fontWeight, typo.fontStyle);
  if (weight) typo.fontWeight = weight;
  if (typeof fontSize === 'number') typo.fontSize = Math.round(fontSize * 100) / 100;

  // Both can be a percentage of the font size.
  const inPixels = (v) => (v.unit === 'PERCENT' ? (typeof fontSize === 'number' ? (fontSize * v.value) / 100 : 0) : v.value);
  if (lineHeight && typeof lineHeight.value === 'number') {
    const px = Math.round(inPixels(lineHeight));
    if (px > 0) typo.lineHeightPx = px;
  }
  if (letterSpacing && typeof letterSpacing.value === 'number') {
    const px = inPixels(letterSpacing);
    if (Math.abs(px) > 0.01) typo.letterSpacing = Number(px.toFixed(2));
  }

  if (source.textCase && source.textCase !== 'ORIGINAL') typo.textCase = source.textCase;
  if (source.textDecoration && source.textDecoration !== 'NONE') typo.textDecoration = source.textDecoration;
  if (source.hyperlink && source.hyperlink.type === 'URL') typo.link = source.hyperlink.value;
  const token = tokenNames.get(source.textStyleId);
  if (token) typo.token = token;
  return typo;
}

// Vector layers of the last export, as { node, file }. Their SVGs are only rendered when the user asks for the .zip.
let svgLayers = [];

function slug(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// Names the SVG file of a layer. Copies of the same icon share one file.
function registerSvg(node, pruned, svgs) {
  const component = pruned.component;
  const variant = component && component.variant !== component.name ? component.variant.replace(/[^=,]+=/g, '') : '';
  const base = slug(component ? `${component.name} ${variant}` : pruned.name) || 'vector';
  const key = component ? JSON.stringify([component, pruned.props, pruned.fills, pruned.bounds && [pruned.bounds.width, pruned.bounds.height]]) : null;
  const known = key && svgs.layers.find((l) => l.key === key);
  if (known) return known.file;
  let name = base;
  for (let i = 2; svgs.layers.some((l) => l.name === name); i++) name = `${base}-${i}`;
  const file = `${svgs.folder}/${name}.svg`;
  svgs.layers.push({ node, key, name, file });
  return file;
}

async function serializeNode(node, depth = 0, parent = null, svgs = null) {
  if (!node) return null;
  if (depth > 25) {
    return { name: cleanLayerName(safeGet(node, 'name'), 'Node'), type: safeGet(node, 'type', 'FRAME') };
  }

  try {
    const nodeType = safeGet(node, 'type', 'FRAME');
    const cleanName = cleanLayerName(safeGet(node, 'name'), 'Node');

    // Dimensions & Coordinates
    // width and height ignore the rotation, so a vertical line would come out horizontal. The canvas box is what is seen.
    const box = safeGet(node, 'absoluteBoundingBox');
    const width = safeGet(box || node, 'width');
    const height = safeGet(box || node, 'height');
    const bounds =
      typeof width === 'number' && typeof height === 'number'
        ? { width: Math.round(width), height: Math.round(height) }
        : undefined;
    // Auto-layout places its own children. Any other child needs its offset inside the parent.
    // node.x is not that offset inside a group, so compare the canvas positions.
    const isAbsolute = safeGet(node, 'layoutPositioning') === 'ABSOLUTE';
    const parentLayout = safeGet(parent, 'layoutMode');
    const parentBox = safeGet(parent, 'absoluteBoundingBox');
    if (bounds && box && parentBox && (isAbsolute || !parentLayout || parentLayout === 'NONE')) {
      bounds.x = Math.round(box.x - parentBox.x);
      bounds.y = Math.round(box.y - parentBox.y);
    }

    const opacity = safeGet(node, 'opacity');
    const layerOpacity = typeof opacity === 'number' && opacity < 0.999 ? Number(opacity.toFixed(2)) : undefined;

    // 1. Leaf Vector Primitives (VECTOR, BOOLEAN_OPERATION, STAR, LINE, POLYGON) — never dump sub-paths
    if (VECTOR_PRIMITIVE_TYPES.has(nodeType)) {
      const vecNode = { name: cleanName, type: 'VECTOR' };
      if (isAbsolute) vecNode.layoutPositioning = 'ABSOLUTE';
      if (bounds) vecNode.bounds = bounds;
      if (layerOpacity !== undefined) vecNode.opacity = layerOpacity;
      const fills = vectorFills(node);
      if (fills) vecNode.fills = fills;
      const strokes = simplifyStrokes(node);
      if (strokes) vecNode.strokes = strokes;
      if (svgs) vecNode.svg = registerSvg(node, vecNode, svgs);
      return vecNode;
    }

    const pruned = {
      name: cleanName,
      type: nodeType,
    };

    if (safeGet(node, 'visible') === false) pruned.visible = false;
    if (isAbsolute) pruned.layoutPositioning = 'ABSOLUTE';
    if (bounds) pruned.bounds = bounds;
    if (layerOpacity !== undefined) pruned.opacity = layerOpacity;

    // Component Instances & Variants (compatible with dynamic-page getMainComponentAsync)
    if (nodeType === 'INSTANCE') {
      try {
        let main = null;
        if (typeof node.getMainComponentAsync === 'function') {
          try {
            main = await node.getMainComponentAsync();
          } catch (_) {}
        }
        if (!main) {
          main = safeGet(node, 'mainComponent');
        }
        if (main) {
          let setName = null;
          try {
            const parent = safeGet(main, 'parent');
            if (parent && safeGet(parent, 'type') === 'COMPONENT_SET') {
              setName = safeGet(parent, 'name');
            }
          } catch (_) {}

          pruned.component = {
            name: cleanLayerName(setName || safeGet(main, 'name'), pruned.name),
            variant: cleanLayerName(safeGet(main, 'name'), pruned.name),
          };
        }
      } catch (_) {
        pruned.component = {
          name: pruned.name,
          variant: pruned.name,
        };
      }
      try {
        const props = normalizeComponentProps(safeGet(node, 'componentProperties'));
        if (props) pruned.props = props;
      } catch (_) {}
    } else if (nodeType === 'COMPONENT' || nodeType === 'COMPONENT_SET') {
      try {
        const props = normalizeComponentProps(safeGet(node, 'componentProperties'));
        if (props) pruned.props = props;
      } catch (_) {}
    }

    // 2. Collapse Pure SVG / Icon / Vector Graphic Containers (eliminates hundreds of internal Vector nodes)
    if (depth > 0 || nodeType === 'GROUP' || nodeType === 'INSTANCE') {
      const vecCheck = analyzeVectorSubtree(node);
      if (vecCheck.isPure) {
        if (nodeType !== 'INSTANCE' && nodeType !== 'COMPONENT') {
          pruned.type = 'VECTOR';
          pruned.isSvg = true;
        } else {
          assignCleanCornerRadius(node, pruned);
        }
        const ownFills = simplifyFills(safeGet(node, 'fills'), safeGet(node, 'fillStyleId'));
        if (ownFills) {
          pruned.fills = ownFills;
        } else if (vecCheck.primaryPaint) {
          pruned.fills = [vecCheck.primaryPaint];
        }
        if (svgs) pruned.svg = registerSvg(node, pruned, svgs);
        return pruned;
      }
    }

    // 3. Collapse Masked Image Groups (photo + mask shape with zero UI text/components)
    if (depth > 0) {
      const imgGroup = analyzeMaskedImageSubtree(node);
      if (imgGroup) {
        pruned.fills = [{ type: 'IMAGE', scaleMode: imgGroup.scaleMode }];
        assignCleanCornerRadius(node, pruned);
        return pruned;
      }
    }

    // Auto-Layout (Flexbox)
    const layoutMode = safeGet(node, 'layoutMode');
    if (layoutMode && layoutMode !== 'NONE') {
      pruned.layoutMode = layoutMode;
      const primaryAlign = safeGet(node, 'primaryAxisAlignItems');
      const counterAlign = safeGet(node, 'counterAxisAlignItems');
      if (primaryAlign && primaryAlign !== 'MIN') pruned.primaryAxisAlignItems = primaryAlign;
      if (counterAlign && counterAlign !== 'MIN') pruned.counterAxisAlignItems = counterAlign;

      const itemSpacing = safeGet(node, 'itemSpacing');
      if (typeof itemSpacing === 'number' && itemSpacing !== 0) {
        pruned.itemSpacing = Math.round(itemSpacing * 100) / 100;
        const spacingToken = boundToken(node, 'itemSpacing');
        if (spacingToken) pruned.itemSpacingToken = spacingToken;
      }

      const pTop = safeGet(node, 'paddingTop');
      const pRight = safeGet(node, 'paddingRight');
      const pBottom = safeGet(node, 'paddingBottom');
      const pLeft = safeGet(node, 'paddingLeft');
      const top = typeof pTop === 'number' ? pTop : 0;
      const right = typeof pRight === 'number' ? pRight : 0;
      const bottom = typeof pBottom === 'number' ? pBottom : 0;
      const left = typeof pLeft === 'number' ? pLeft : 0;
      if (top > 0 || right > 0 || bottom > 0 || left > 0) {
        pruned.padding = { top, right, bottom, left };
        const paddingToken = sidesToken(node, ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);
        if (paddingToken) pruned.paddingToken = paddingToken;
      }

      const layoutWrap = safeGet(node, 'layoutWrap');
      if (layoutWrap && layoutWrap !== 'NO_WRAP') {
        pruned.layoutWrap = layoutWrap;
        const rowGap = safeGet(node, 'counterAxisSpacing');
        if (typeof rowGap === 'number' && rowGap !== 0) pruned.counterAxisSpacing = round3(rowGap);
      }
    }

    for (const key of ['layoutSizingHorizontal', 'layoutSizingVertical']) {
      const sizing = safeGet(node, key);
      if (sizing === 'FILL' || sizing === 'HUG') pruned[key] = sizing;
    }
    for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
      if (safeGet(node, key)) pruned[key] = safeGet(node, key);
    }

    const layoutGrow = safeGet(node, 'layoutGrow');
    if (typeof layoutGrow === 'number' && layoutGrow !== 0) {
      pruned.layoutGrow = layoutGrow;
    }

    const layoutAlign = safeGet(node, 'layoutAlign');
    if (layoutAlign && layoutAlign !== 'INHERIT') {
      pruned.layoutAlign = layoutAlign;
    }

    // Styling: Fills & Strokes
    const fills = simplifyFills(safeGet(node, 'fills'), safeGet(node, 'fillStyleId'));
    if (fills) pruned.fills = fills;

    const strokes = simplifyStrokes(node);
    if (strokes) pruned.strokes = strokes;

    // Corner Radius (only when > 0)
    assignCleanCornerRadius(node, pruned);

    // Effects (Drop Shadows, Blurs)
    const effects = safeGet(node, 'effects');
    if (Array.isArray(effects) && effects.length > 0) {
      const visibleEffects = effects.filter((e) => e && safeGet(e, 'visible', true) !== false);
      if (visibleEffects.length > 0) {
        pruned.effects = visibleEffects.map((e) => {
          const eff = { type: safeGet(e, 'type') };
          const rad = safeGet(e, 'radius');
          if (typeof rad === 'number' && rad > 0) eff.radius = rad;
          if (safeGet(e, 'spread')) eff.spread = round3(e.spread);
          const color = safeGet(e, 'color');
          const col = color ? formatRgba(color, color.a) : undefined;
          if (col) eff.color = col;
          const off = safeGet(e, 'offset');
          if (off && (off.x || off.y)) eff.offset = off;
          return eff;
        });
        const effectToken = tokenNames.get(safeGet(node, 'effectStyleId'));
        if (effectToken) pruned.effectToken = effectToken;
      }
    }

    // Typography (TEXT)
    if (nodeType === 'TEXT') {
      const rawChars = safeGet(node, 'characters', '');
      const hasChars = typeof rawChars === 'string' && rawChars.length > 0;
      pruned.characters = isRawAssetString(rawChars) ? '[raw-asset-omitted]' : rawChars;

      // Fallback fills when TextNode has mixed character colors (figma.mixed)
      if (!pruned.fills) {
        const rangeFills = simplifyFills(
          safeGetTextProp(node, 'fills', 'getRangeFills', hasChars),
          safeGetTextProp(node, 'fillStyleId', 'getRangeFillStyleId', hasChars)
        );
        if (rangeFills) pruned.fills = rangeFills;
      }

      const segments = hasChars ? getTextSegments(node) : [];
      const textProp = (prop, rangeMethod) => safeGetTextProp(node, prop, rangeMethod, hasChars);
      const typo = simplifyTextStyle({
        // Some layers answer neither of the calls above, and lost their font family.
        fontName: textProp('fontName', 'getRangeFontName') || (segments[0] && segments[0].fontName),
        fontSize: textProp('fontSize', 'getRangeFontSize'),
        fontWeight: textProp('fontWeight', 'getRangeFontWeight'),
        lineHeight: textProp('lineHeight', 'getRangeLineHeight'),
        letterSpacing: textProp('letterSpacing', 'getRangeLetterSpacing'),
        textCase: textProp('textCase', 'getRangeTextCase'),
        textDecoration: textProp('textDecoration', 'getRangeTextDecoration'),
        textStyleId: textProp('textStyleId', 'getRangeTextStyleId'),
        hyperlink: textProp('hyperlink', 'getRangeHyperlink'),
      });
      // Only the segments know that a word in the middle has another style.
      if (segments.length > 1) {
        pruned.segments = segments.map((segment) => {
          const out = { characters: segment.characters, typography: simplifyTextStyle(segment) };
          const segmentFills = simplifyFills(segment.fills, segment.fillStyleId);
          if (segmentFills) out.fills = segmentFills;
          return out;
        });
      }
      const hAlign = safeGet(node, 'textAlignHorizontal');
      if (hAlign && hAlign !== 'LEFT') typo.textAlignHorizontal = hAlign;
      const vAlign = safeGet(node, 'textAlignVertical');
      if (vAlign && vAlign !== 'TOP') typo.textAlignVertical = vAlign;
      if (safeGet(node, 'textTruncation') === 'ENDING') typo.maxLines = safeGet(node, 'maxLines') || 1;

      if (Object.keys(typo).length > 0) {
        pruned.typography = typo;
      }
    }

    // Recursively process children
    const visibleKids = getVisibleChildren(node);
    if (visibleKids.length > 0) {
      const serializedKids = [];
      for (const child of visibleKids) {
        const serializedChild = await serializeNode(child, depth + 1, node, svgs);
        if (serializedChild) serializedKids.push(serializedChild);
      }
      if (serializedKids.length > 0) {
        pruned.children = serializedKids;
      }
    }

    return pruned;
  } catch (err) {
    console.warn('Fallback serialization for node:', err);
    return {
      name: cleanLayerName(safeGet(node, 'name'), 'Node'),
      type: safeGet(node, 'type', 'FRAME'),
    };
  }
}

function uint8ArrayToBase64(bytes) {
  if (!bytes || bytes.length === 0) return null;
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let base64 = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    base64 += chars[b0 >> 2];
    base64 += chars[((b0 & 3) << 4) | (b1 >> 4)];
    base64 += i + 1 < len ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    base64 += i + 2 < len ? chars[b2 & 63] : '=';
  }
  return base64;
}

let currentExportId = 0;

async function exportCurrentSelection() {
  const exportId = ++currentExportId;
  const selection = figma.currentPage.selection;
  if (!selection || selection.length === 0) {
    figma.ui.postMessage({ type: 'NO_SELECTION' });
    return;
  }

  const node = selection[0];
  const safeName = sanitizeFileName(safeGet(node, 'name', 'spec'));

  // 1. Serialize AST Node safely
  let ast = null;
  const svgs = { folder: `${safeName}.svgs`, layers: [] };
  try {
    const names = await loadTokenNames(node);
    if (exportId !== currentExportId) return;
    tokenNames = names;
    ast = await serializeNode(node, 0, null, svgs);
    ast.nodeId = safeGet(node, 'id');
  } catch (err) {
    console.error('Failed to serialize AST:', err);
    ast = { name: safeGet(node, 'name', 'spec'), type: safeGet(node, 'type', 'FRAME') };
  }

  // Abort if selection changed while serializing
  if (exportId !== currentExportId) return;

  // 2. Export Rendered PNG Preview (Scale 2x)
  let imageBytes = null;
  let imageBase64 = null;
  try {
    imageBytes = await node.exportAsync({
      format: 'PNG',
      constraint: { type: 'SCALE', value: 2 },
    });
    imageBase64 = uint8ArrayToBase64(imageBytes);
  } catch (err) {
    console.warn('Preview render skipped:', err);
  }

  // Abort if selection changed while rendering PNG
  if (exportId !== currentExportId) return;

  const nodeWidth = safeGet(node, 'width', 0);
  const nodeHeight = safeGet(node, 'height', 0);

  svgLayers = svgs.layers;
  figma.ui.postMessage({
    type: 'SPEC_EXPORTED',
    exportId: exportId,
    svgCount: svgLayers.length,
    name: safeName,
    originalName: safeGet(node, 'name', 'spec'),
    bounds: {
      width: typeof nodeWidth === 'number' ? Math.round(nodeWidth) : 0,
      height: typeof nodeHeight === 'number' ? Math.round(nodeHeight) : 0,
    },
    nodeType: safeGet(node, 'type', 'FRAME'),
    spec: ast,
    imageBytes: imageBytes,
    imageBase64: imageBase64,
  });
}

// Figma refuses to render a layer that its frame clips away, unless it is asked for the full size of the layer.
// Only then: with it, a border drawn outside the layer would be cut.
async function renderSvg(node) {
  try {
    return await node.exportAsync({ format: 'SVG' });
  } catch (_) {
    return node.exportAsync({ format: 'SVG', useAbsoluteBounds: true });
  }
}

async function exportSvgs(exportId) {
  const files = [];
  let failed = 0;
  if (exportId === currentExportId) {
    for (const layer of svgLayers.slice()) {
      try {
        files.push({ name: layer.file, data: await renderSvg(layer.node) });
      } catch (err) {
        failed++;
        console.warn('SVG export skipped:', layer.file, err);
      }
    }
  }
  figma.ui.postMessage({ type: 'SVGS_EXPORTED', exportId: exportId, stale: exportId !== currentExportId, files: files, failed: failed });
}

// Initial export on launch
exportCurrentSelection();

// Update live when user changes selection in Figma
figma.on('selectionchange', () => {
  try {
    exportCurrentSelection();
  } catch (err) {
    console.error('selectionchange handler error:', err);
  }
});

// Handle UI button requests
figma.ui.onmessage = async (msg) => {
  if (msg.type === 'REFRESH') {
    exportCurrentSelection();
  } else if (msg.type === 'EXPORT_SVGS') {
    exportSvgs(msg.exportId);
  } else if (msg.type === 'NOTIFY') {
    figma.notify(msg.message, msg.error ? { error: true } : undefined);
  }
};
