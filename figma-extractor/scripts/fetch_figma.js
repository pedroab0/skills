#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const os = require('os');
const { URL } = require('url');

// -----------------------------------------------------------------------------
// Environment and Auth Utilities
// -----------------------------------------------------------------------------

function resolveHomeDir() {
  return (
    process.env.HOME ||
    process.env.USERPROFILE ||
    (typeof os.homedir === 'function' ? os.homedir() : '') ||
    ''
  );
}

function decodeEnvBuffer(buf) {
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

function getPowerShellProfilePaths(home) {
  const paths = [];
  if (process.env.PROFILE && process.env.PROFILE.toLowerCase().endsWith('.ps1')) {
    paths.push(process.env.PROFILE);
  }

  const docRoots = [];
  if (home) {
    docRoots.push(
      path.join(home, 'Documents'),
      path.join(home, 'Documentos'),
      path.join(home, 'OneDrive', 'Documents'),
      path.join(home, 'OneDrive', 'Documentos'),
    );
  }

  const oneDriveEnvs = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial,
  ].filter(Boolean);

  for (const od of oneDriveEnvs) {
    docRoots.push(path.join(od, 'Documents'), path.join(od, 'Documentos'));
  }

  const shellDirs = ['PowerShell', 'WindowsPowerShell'];
  const profileFiles = [
    'Microsoft.PowerShell_profile.ps1',
    'Microsoft.VSCode_profile.ps1',
    'profile.ps1',
  ];

  for (const docRoot of docRoots) {
    if (!fs.existsSync(docRoot)) continue;
    for (const shellDir of shellDirs) {
      const fullShellDir = path.join(docRoot, shellDir);
      if (!fs.existsSync(fullShellDir)) continue;
      for (const profileFile of profileFiles) {
        paths.push(path.join(fullShellDir, profileFile));
      }
    }
  }

  if (home) {
    const xdgPsDir = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'powershell');
    if (fs.existsSync(xdgPsDir)) {
      for (const profileFile of profileFiles) {
        paths.push(path.join(xdgPsDir, profileFile));
      }
    }
  }

  return Array.from(new Set(paths));
}

function loadEnv(options = {}) {
  const cwd = options.cwd || process.cwd();
  const home = options.home !== undefined ? options.home : resolveHomeDir();

  const dotEnvCandidates = [
    path.join(cwd, '.env'),
    path.join(cwd, '.env.local'),
    home ? path.join(home, '.env') : null,
  ].filter(Boolean);

  const shellConfigCandidates = [
    home ? path.join(home, '.zshrc') : null,
    home ? path.join(home, '.zprofile') : null,
    home ? path.join(home, '.zshenv') : null,
    home ? path.join(home, '.bashrc') : null,
    home ? path.join(home, '.bash_profile') : null,
    home ? path.join(home, '.profile') : null,
    ...getPowerShellProfilePaths(home),
  ].filter(Boolean);

  const seen = new Set();
  const candidates = [];
  for (const p of dotEnvCandidates) {
    if (!seen.has(p)) {
      seen.add(p);
      candidates.push({ filePath: p, isShellConfig: false });
    }
  }
  for (const p of shellConfigCandidates) {
    if (!seen.has(p)) {
      seen.add(p);
      candidates.push({ filePath: p, isShellConfig: true });
    }
  }

  for (const { filePath, isShellConfig } of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        const rawBuf = fs.readFileSync(filePath);
        const envContent = decodeEnvBuffer(rawBuf);
        if (isShellConfig && !/figma_/i.test(envContent)) {
          continue;
        }
        const lines = envContent.split(/\r?\n/);
        for (const line of lines) {
          if (isShellConfig && !/figma_/i.test(line)) {
            continue;
          }
          const parsed = parseEnvLine(line);
          if (parsed && parsed.key) {
            const isFigmaVar = /^FIGMA_/i.test(parsed.key);
            const envKey = isFigmaVar ? parsed.key.toUpperCase() : parsed.key;
            // For dot-env files, load any variable; for shell configs, only load FIGMA_ variables
            if (!process.env[envKey] && (!isShellConfig || isFigmaVar)) {
              process.env[envKey] = parsed.val;
            }
          }
        }
      } catch (e) {
        // Ignore errors loading env candidates
      }
    }
  }
}

function parseEnvLine(line) {
  if (!line || typeof line !== 'string') return null;
  let trimmed = line.replace(/^\uFEFF/, '').trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return null;
  }

  // Handle PowerShell [Environment]::SetEnvironmentVariable("KEY", "VAL", ...)
  const setEnvMatch = trimmed.match(
    /^\[(?:System\.)?Environment\]::SetEnvironmentVariable\(\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1\s*,\s*(['"])([^'"]*)\3/i,
  );
  if (setEnvMatch) {
    return { key: setEnvMatch[2], val: setEnvMatch[4] };
  }

  // Strip Unix 'export ' or Windows CMD 'set ' prefix (requires whitespace after keyword)
  if (/^export\s+/i.test(trimmed)) {
    trimmed = trimmed.replace(/^export\s+/i, '').trim();
  } else if (/^set\s+/i.test(trimmed)) {
    trimmed = trimmed.replace(/^set\s+/i, '').trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.includes('=')) {
      trimmed = trimmed.slice(1, -1).trim();
    }
  }

  if (!trimmed.includes('=')) {
    return null;
  }

  const eqIdx = trimmed.indexOf('=');
  let key = trimmed.slice(0, eqIdx).trim();

  // Strip PowerShell $env:KEY or ${env:KEY} syntax
  if (/^\$env:/i.test(key)) {
    key = key.replace(/^\$env:/i, '').trim();
  } else if (/^\$\{env:([^}]+)\}$/i.test(key)) {
    key = key.replace(/^\$\{env:([^}]+)\}$/i, '$1').trim();
  }

  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    return null;
  }

  let rest = trimmed.slice(eqIdx + 1).trim();

  let val = '';
  if (rest.startsWith('"')) {
    const closeIdx = rest.indexOf('"', 1);
    val = closeIdx !== -1 ? rest.slice(1, closeIdx) : rest.slice(1);
  } else if (rest.startsWith("'")) {
    const closeIdx = rest.indexOf("'", 1);
    val = closeIdx !== -1 ? rest.slice(1, closeIdx) : rest.slice(1);
  } else {
    // Unquoted: strip trailing inline comments
    val = rest.replace(/\s+#.*$/, '').trim();
  }

  return { key, val };
}

function getFigmaToken() {
  return process.env.FIGMA_ACCESS_TOKEN || process.env.FIGMA_TOKEN || null;
}

function getAuthHeaders(token) {
  if (!token) return {};
  const trimmed = token.trim();
  if (trimmed.startsWith('Bearer ')) {
    return { Authorization: trimmed };
  }
  return { 'X-Figma-Token': trimmed };
}

// -----------------------------------------------------------------------------
// Network Utilities
// -----------------------------------------------------------------------------

function resolveRedirect(location, fromUrl) {
  const target = new URL(location, fromUrl);
  if (fromUrl.protocol === 'https:' && target.protocol !== 'https:') {
    throw new Error(`Refusing to follow a redirect from https to ${target.protocol}//${target.host}`);
  }
  return target;
}

function makeRequest(urlStr, headers = {}, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many HTTP redirects'));
  }

  const parsedUrl = new URL(urlStr);
  const isHttps = parsedUrl.protocol === 'https:';
  const client = isHttps ? https : http;

  const options = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port || (isHttps ? 443 : 80),
    path: parsedUrl.pathname + parsedUrl.search,
    headers: {
      'User-Agent': 'FigmaExtractorAgentSkill/1.0',
      ...headers,
    },
  };

  if (process.env.FIGMA_IGNORE_SSL === 'true' && isHttps) {
    options.rejectUnauthorized = false;
  }

  return new Promise((resolve, reject) => {
    const req = client.get(options, (res) => {
      // Handle HTTP redirects (301, 302, 307, 308)
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location
      ) {
        res.resume();
        let redirectUrl;
        try {
          redirectUrl = resolveRedirect(res.headers.location, parsedUrl);
        } catch (err) {
          return reject(err);
        }
        // The token belongs to the host it was meant for, never to a redirect target.
        const redirectHeaders = redirectUrl.host === parsedUrl.host ? headers : {};
        return resolve(makeRequest(redirectUrl.toString(), redirectHeaders, redirectCount + 1));
      }

      let data = '';
      res.on('error', (err) => {
        reject(new Error(`Connection closed before the response was complete (${err.message})`));
      });
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(data);
        } else {
          const err = new Error(
            `Request failed with status code ${res.statusCode}: ${data}`,
          );
          err.statusCode = res.statusCode;
          err.responseBody = data;
          err.headers = res.headers;
          if (res.headers['retry-after']) {
            const parsed = parseInt(res.headers['retry-after'], 10);
            err.retryAfter = !isNaN(parsed) ? parsed : res.headers['retry-after'];
          }
          if (res.headers['x-figma-rate-limit-type']) {
            err.rateLimitType = res.headers['x-figma-rate-limit-type'];
          }
          reject(err);
        }
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.setTimeout(30000, () => {
      req.destroy();
      reject(new Error('Request timed out after 30 seconds'));
    });
  });
}

function downloadBinaryFile(urlStr, targetPath, redirectCount = 0) {
  if (redirectCount > 5) {
    return Promise.reject(new Error('Too many HTTP redirects'));
  }

  const parsedUrl = new URL(urlStr);
  const isHttps = parsedUrl.protocol === 'https:';
  const client = isHttps ? https : http;

  const options = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port || (isHttps ? 443 : 80),
    path: parsedUrl.pathname + parsedUrl.search,
    headers: {
      'User-Agent': 'FigmaExtractorAgentSkill/1.0',
    },
  };

  if (process.env.FIGMA_IGNORE_SSL === 'true' && isHttps) {
    options.rejectUnauthorized = false;
  }

  return new Promise((resolve, reject) => {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Written to a temp file first, so a failed download never damages an existing image.
    const tempPath = `${targetPath}.tmp-${process.pid}`;
    let fileStream = null;
    const fail = (err) => {
      if (fileStream) fileStream.destroy();
      fs.unlink(tempPath, () => reject(err));
    };

    const req = client.get(options, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location
      ) {
        res.resume();
        let redirectUrl;
        try {
          redirectUrl = resolveRedirect(res.headers.location, parsedUrl);
        } catch (err) {
          return reject(err);
        }
        return resolve(downloadBinaryFile(redirectUrl.toString(), targetPath, redirectCount + 1));
      }

      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        const err = new Error(`Image download failed with status code ${res.statusCode}`);
        err.statusCode = res.statusCode;
        err.headers = res.headers;
        if (res.headers && res.headers['retry-after']) {
          const parsed = parseInt(res.headers['retry-after'], 10);
          err.retryAfter = !isNaN(parsed) ? parsed : res.headers['retry-after'];
        }
        if (res.headers && res.headers['x-figma-rate-limit-type']) {
          err.rateLimitType = res.headers['x-figma-rate-limit-type'];
        }
        return reject(err);
      }

      fileStream = fs.createWriteStream(tempPath);
      res.on('error', fail);
      fileStream.on('error', fail);
      fileStream.on('finish', () => {
        fileStream.close(() => fs.rename(tempPath, targetPath, (err) => (err ? fail(err) : resolve(targetPath))));
      });
      res.pipe(fileStream);
    });

    req.on('error', fail);

    req.setTimeout(30000, () => {
      req.destroy();
      fail(new Error('Image download timed out after 30 seconds'));
    });
  });
}

// -----------------------------------------------------------------------------
// URL and Node ID Normalization
// -----------------------------------------------------------------------------

function parseFigmaUrl(urlStr) {
  let cleanUrl = (urlStr || '').trim();
  if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
    cleanUrl = 'https://' + cleanUrl;
  }

  try {
    const url = new URL(cleanUrl);
    const pathParts = url.pathname.split('/').filter(Boolean);
    let fileKey = null;

    const keyIdx = pathParts.findIndex((part) =>
      ['file', 'design', 'board', 'proto'].includes(part.toLowerCase()),
    );

    if (keyIdx !== -1 && pathParts[keyIdx + 1]) {
      fileKey = pathParts[keyIdx + 1];
    } else if (pathParts.length > 0 && /^[a-zA-Z0-9_-]{20,}$/.test(pathParts[0])) {
      fileKey = pathParts[0];
    }

    let rawNodeId = url.searchParams.get('node-id');
    let nodeId = rawNodeId ? normalizeNodeId(rawNodeId) : null;

    return { fileKey, nodeId };
  } catch (e) {
    return { fileKey: null, nodeId: null };
  }
}

function normalizeNodeId(nodeId) {
  if (!nodeId) return null;
  let decoded = decodeURIComponent(String(nodeId).trim());
  let normalized = decoded.replace(/-/g, ':');
  normalized = normalized.replace(/^:+|:+$/g, '');
  return normalized;
}

// -----------------------------------------------------------------------------
// Color and Token Utilities
// -----------------------------------------------------------------------------

function formatRgba(color, opacity) {
  if (!color) return undefined;
  const r = Math.min(255, Math.max(0, Math.round((color.r ?? 0) * 255)));
  const g = Math.min(255, Math.max(0, Math.round((color.g ?? 0) * 255)));
  const b = Math.min(255, Math.max(0, Math.round((color.b ?? 0) * 255)));
  const colorAlpha = color.a !== undefined ? color.a : 1;
  const fillOpacity = opacity !== undefined ? opacity : 1;
  const a = Math.min(1, Math.max(0, Number((colorAlpha * fillOpacity).toFixed(2))));

  const hex =
    '#' +
    [r, g, b]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();

  return a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : hex;
}

function resolveVariableToken(varAliasOrId, varMap) {
  if (!varAliasOrId || !varMap) return undefined;
  const varId = typeof varAliasOrId === 'object' ? varAliasOrId.id : varAliasOrId;
  return varMap[varId]?.name || undefined;
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// One token for the four sides, or one name (or number) per side when they differ.
function sidesToken(aliases, values, varMap) {
  const tokens = aliases.map((alias) => resolveVariableToken(alias, varMap));
  if (!tokens.some(Boolean)) return undefined;
  if (tokens.every((t) => t === tokens[0])) return tokens[0];
  return tokens.map((t, i) => t || round3(values[i] || 0)).join(' ');
}

// styleToken is the name of the layer's color style. It only identifies a paint that is alone.
function simplifyFills(fills, boundVars, varMap, styleToken) {
  if (!Array.isArray(fills) || fills.length === 0) return undefined;
  const boundFills = Array.isArray(boundVars?.fills) ? boundVars.fills : [];
  const visibleCount = fills.filter((f) => f.visible !== false).length;
  const results = [];

  for (let i = 0; i < fills.length; i++) {
    const fill = fills[i];
    if (fill.visible === false) continue;

    const res = { type: fill.type };
    if (fill.type === 'SOLID' && fill.color) {
      res.color = formatRgba(fill.color, fill.opacity);
    } else if (String(fill.type).startsWith('GRADIENT_')) {
      if (fill.gradientHandlePositions) res.handles = fill.gradientHandlePositions.map((h) => [round3(h.x), round3(h.y)]);
      res.stops = (fill.gradientStops || []).map((stop) => {
        const token = resolveVariableToken(stop.boundVariables?.color, varMap);
        return { position: round3(stop.position), color: formatRgba(stop.color, fill.opacity), ...(token && { token }) };
      });
    } else {
      // The API calls "STRETCH" what Figma shows as Crop.
      if (fill.scaleMode) res.scaleMode = fill.scaleMode === 'STRETCH' ? 'CROP' : fill.scaleMode;
      if (fill.opacity !== undefined && fill.opacity !== 1) res.opacity = round3(fill.opacity);
    }

    const token =
      resolveVariableToken(fill.boundVariables?.color || boundFills[i], varMap) || (visibleCount === 1 ? styleToken : undefined);
    if (token) res.token = token;

    results.push(res);
  }

  return results.length > 0 ? results : undefined;
}

function simplifyStrokes(node, varMap, styleToken) {
  const bound = node.boundVariables || {};
  const paints = simplifyFills(node.strokes, { fills: bound.strokes }, varMap, styleToken);
  if (!paints) return undefined;

  const border = {};
  const sides = ['top', 'right', 'bottom', 'left'];
  const each = node.individualStrokeWeights;
  const weights = each && sides.map((side) => each[side] || 0);
  if (weights && weights.some((w) => w !== weights[0])) border.weights = weights;
  else if (node.strokeWeight !== undefined) border.weight = node.strokeWeight;
  const boundSides = bound.individualStrokeWeights || {};
  const weightToken =
    resolveVariableToken(bound.strokeWeight, varMap) || sidesToken(sides.map((side) => boundSides[side]), weights || [], varMap);
  if (weightToken) border.weightToken = weightToken;
  if (node.strokeAlign) border.align = node.strokeAlign;
  if (node.strokeDashes && node.strokeDashes.length > 0) border.dashed = true;
  return paints.map((paint) => ({ ...paint, ...border }));
}

// The color of a vector: its fill or, for an outline icon, its stroke.
function solidPaint(node, varMap, styleName) {
  const paints = simplifyFills(node.fills, node.boundVariables, varMap, styleName('fill', node)) || [];
  const strokes = simplifyFills(node.strokes, { fills: node.boundVariables?.strokes }, varMap, styleName('stroke', node)) || [];
  return paints.find((p) => p.type === 'SOLID') || strokes.find((p) => p.type === 'SOLID') || null;
}

function simplifyTextStyle(style, token) {
  const typo = {};
  if (style.fontFamily) typo.fontFamily = style.fontFamily;
  if (style.italic) typo.fontStyle = 'Italic';
  if (style.fontSize) typo.fontSize = style.fontSize;
  if (style.fontWeight) typo.fontWeight = style.fontWeight;
  if (style.lineHeightPx) typo.lineHeightPx = Math.round(style.lineHeightPx);
  if (style.letterSpacing) typo.letterSpacing = style.letterSpacing;
  if (style.textCase && style.textCase !== 'ORIGINAL') typo.textCase = style.textCase;
  if (style.textDecoration && style.textDecoration !== 'NONE') typo.textDecoration = style.textDecoration;
  if (style.hyperlink && style.hyperlink.url) typo.link = style.hyperlink.url;
  if (token) typo.token = token;
  return typo;
}

// Splits a text where its style changes. The API gives one style ID per character, and leaves out the last zeros.
function textSegments(node, varMap, styleName) {
  const ids = node.characterStyleOverrides || [];
  const table = node.styleOverrideTable || {};
  const text = node.characters || '';
  const segments = [];
  for (let start = 0; start < text.length; ) {
    const id = ids[start] || 0;
    let end = start + 1;
    while (end < text.length && (ids[end] || 0) === id) end++;
    const override = table[id] || {};
    const fills = override.fills
      ? simplifyFills(override.fills, {}, varMap)
      : simplifyFills(node.fills, node.boundVariables, varMap, styleName('fill'));
    const typography = simplifyTextStyle({ ...node.style, ...override }, id ? undefined : styleName('text'));
    segments.push({ characters: text.slice(start, end), typography, ...(fills && { fills }) });
    start = end;
  }
  return segments.length > 1 ? segments : undefined;
}

// -----------------------------------------------------------------------------
// Component Property & Instance Normalization
// -----------------------------------------------------------------------------

function normalizePropKey(rawKey) {
  if (!rawKey) return '';
  // Strip Figma property ID hash: "Variant#1234:56" -> "Variant", "Has Icon#402" -> "Has Icon"
  let clean = rawKey.replace(/#.*$/, '').trim();
  // Convert to camelCase while preserving Unicode letters (\p{L}) and digits (\p{N})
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
      props[cleanKey] = propDef.value;
    } else {
      props[cleanKey] = propDef;
    }
  }

  return Object.keys(props).length > 0 ? props : undefined;
}

// -----------------------------------------------------------------------------
// AST Pruning & Token Optimization
// -----------------------------------------------------------------------------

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
      return lastSeg && lastSeg.length <= 60 ? lastSeg : 'Image';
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
  return Array.isArray(node.fills) && node.fills.some((f) => f && f.visible !== false && f.type === 'IMAGE');
}

const GRAPHIC_NAME_RE =
  /svg|icon|ícone|icone|logo|marca|brand|illustrat|ilustra|vector|vetor|symbol|simbol|símbolo|glyph|graphic|ornament|pattern|artwork/i;

function hasSvgExportSetting(node) {
  if (!Array.isArray(node.exportSettings) || node.exportSettings.length === 0) return false;
  return node.exportSettings.some((s) => s && String(s.format || '').toUpperCase() === 'SVG');
}

function subtreeHasNoInstances(node, maxNodes = 400) {
  let visited = 0;
  function walk(curr, isRoot) {
    if (!curr || typeof curr !== 'object' || ++visited > maxNodes) return false;
    const t = curr.type || '';
    if (!isRoot && (t === 'INSTANCE' || t === 'COMPONENT' || t === 'COMPONENT_SET')) return false;
    const kids = Array.isArray(curr.children) ? curr.children.filter((c) => c && c.visible !== false) : [];
    for (const k of kids) {
      if (!walk(k, false)) return false;
    }
    return true;
  }
  return walk(node, true);
}

function analyzeVectorSubtree(node, varMap, styleName, maxNodes = 600) {
  let visited = 0;
  let vectorPrimitiveCount = 0;
  let shapeCount = 0;
  let plainRectCount = 0;
  let primaryFill = null;

  const rootType = node.type || '';
  const hasSvgExport = hasSvgExportSetting(node);

  // Preserve Auto-Layout wrapper frames with their own styling (e.g., Icon Badge) unless explicitly exported as SVG
  if (rootType === 'FRAME' && !hasSvgExport && node.layoutMode && node.layoutMode !== 'NONE') {
    const ownFills = simplifyFills(node.fills, node.boundVariables || {}, varMap);
    const ownStrokes = simplifyStrokes(node, varMap);
    if (ownFills || ownStrokes || node.cornerRadius) {
      return { isPure: false, primaryFill: null };
    }
  }

  function check(curr, isRoot) {
    if (!curr || typeof curr !== 'object' || ++visited > maxNodes) return false;
    const t = curr.type || '';
    if (t === 'TEXT' || t === 'SLICE' || t === 'STICKY' || t === 'TABLE') return false;
    if (!isRoot && (t === 'INSTANCE' || t === 'COMPONENT' || t === 'COMPONENT_SET')) return false;
    if (nodeHasImageFill(curr)) return false;

    if (!primaryFill) primaryFill = solidPaint(curr, varMap, styleName);

    if (VECTOR_PRIMITIVE_TYPES.has(t)) {
      vectorPrimitiveCount++;
      return true;
    }

    if (t === 'ELLIPSE') {
      shapeCount++;
      return true;
    }

    if (t === 'RECTANGLE') {
      if (curr.isMask === true || /clip|mask|vector|path|rect|bound|bg/i.test(String(curr.name || ''))) {
        shapeCount++;
      } else {
        plainRectCount++;
      }
      return true;
    }

    if (t === 'GROUP' || t === 'FRAME' || (isRoot && (t === 'INSTANCE' || t === 'COMPONENT'))) {
      if (!isRoot && t === 'FRAME' && curr.layoutMode && curr.layoutMode !== 'NONE') {
        return false;
      }
      const kids = Array.isArray(curr.children) ? curr.children.filter((c) => c && c.visible !== false) : [];
      if (kids.length === 0) return !isRoot;
      for (const k of kids) {
        if (!check(k, false)) return false;
      }
      return true;
    }

    return false;
  }

  const treeOk = check(node, true);
  const w = node.absoluteBoundingBox ? node.absoluteBoundingBox.width : 9999;
  const h = node.absoluteBoundingBox ? node.absoluteBoundingBox.height : 9999;

  if (!treeOk) {
    if (hasSvgExport && w <= 800 && h <= 800 && !nodeHasImageFill(node) && subtreeHasNoInstances(node)) {
      return { isPure: true, primaryFill };
    }
    return { isPure: false, primaryFill: null };
  }

  const isSmallGraphic = w <= 160 && h <= 160;
  const hasGraphicName = GRAPHIC_NAME_RE.test(String(node.name || ''));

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
  return { isPure, primaryFill };
}

function analyzeMaskedImageSubtree(node) {
  const t = node.type || '';
  if (t !== 'GROUP' && t !== 'FRAME') return null;
  if (node.layoutMode && node.layoutMode !== 'NONE') return null;

  const kids = Array.isArray(node.children) ? node.children.filter((c) => c && c.visible !== false) : [];
  if (kids.length === 0 || kids.length > 20) return null;

  let foundImageFill = null;
  let hasMaskOrClip = false;

  function scan(curr) {
    const ct = curr.type || '';
    if (ct === 'TEXT' || ct === 'INSTANCE' || ct === 'COMPONENT') return false;
    if (curr.isMask === true) hasMaskOrClip = true;
    const image = (simplifyFills(curr.fills) || []).find((f) => f.type === 'IMAGE');
    if (image) foundImageFill = image;

    const sub = Array.isArray(curr.children) ? curr.children.filter((c) => c && c.visible !== false) : [];
    for (const s of sub) {
      if (!scan(s)) return false;
    }
    return true;
  }

  if (!scan(node) || !foundImageFill) return null;
  if (!hasMaskOrClip && !/mask|image|img|photo|avatar|banner|thumb/i.test(String(node.name || ''))) {
    return null;
  }
  return foundImageFill;
}

function visibleTexts(node) {
  if (node.type === 'TEXT') return node.characters && !isRawAssetString(node.characters) ? [node.characters] : [];
  return (node.children || []).filter((c) => c && c.visible !== false).flatMap(visibleTexts);
}

function pruneFigmaNode(node, context = {}, options = {}, _depth = 0, _parent = null) {
  if (!node || typeof node !== 'object') return node;

  const { varMap, components, componentSets, styles } = context;
  // Name of the color, text or effect style applied to a layer. The API uses both "fill" and "fills" as keys.
  const styleName = (kind, target = node) => {
    const ids = target.styles || {};
    return styles?.[ids[kind] || ids[`${kind}s`]]?.name;
  };
  const cleanName = cleanLayerName(node.name, 'Node');
  const bound = node.boundVariables || {};
  const bounds = node.absoluteBoundingBox
    ? {
        width: Math.round(node.absoluteBoundingBox.width),
        height: Math.round(node.absoluteBoundingBox.height),
      }
    : undefined;
  // Auto-layout places its own children. Any other child needs its offset inside the parent.
  const isAbsolute = node.layoutPositioning === 'ABSOLUTE';
  if (bounds && _parent && _parent.absoluteBoundingBox && (isAbsolute || !_parent.layoutMode || _parent.layoutMode === 'NONE')) {
    bounds.x = Math.round(node.absoluteBoundingBox.x - _parent.absoluteBoundingBox.x);
    bounds.y = Math.round(node.absoluteBoundingBox.y - _parent.absoluteBoundingBox.y);
  }

  const opacity = node.opacity !== undefined && node.opacity < 0.999 ? Math.round(node.opacity * 100) / 100 : undefined;

  // 1. Leaf Vector Primitives (VECTOR, BOOLEAN_OPERATION, STAR, LINE, POLYGON)
  if (VECTOR_PRIMITIVE_TYPES.has(node.type)) {
    const vecNode = { name: cleanName, type: 'VECTOR' };
    if (options.includeIds && node.id) vecNode.id = node.id;
    if (node.visible === false) vecNode.visible = false;
    if (isAbsolute) vecNode.layoutPositioning = 'ABSOLUTE';
    if (bounds) vecNode.bounds = bounds;
    if (opacity !== undefined) vecNode.opacity = opacity;
    const fills = simplifyFills(node.fills, bound, varMap, styleName('fill'));
    if (fills) vecNode.fills = fills;
    const strokes = simplifyStrokes(node, varMap, styleName('stroke'));
    if (strokes) vecNode.strokes = strokes;
    if (options.svgIds && node.id) vecNode.svg = node.id;
    return vecNode;
  }

  const pruned = {
    name: cleanName,
    type: node.type,
  };

  if (options.includeIds && node.id) {
    pruned.id = node.id;
  }

  if (node.visible === false) pruned.visible = false;
  if (isAbsolute) pruned.layoutPositioning = 'ABSOLUTE';
  if (opacity !== undefined) pruned.opacity = opacity;

  // Component Instance & Master Resolution
  if (node.type === 'INSTANCE') {
    if (node.componentId && components && components[node.componentId]) {
      const master = components[node.componentId];
      const set = master.componentSetId && componentSets ? componentSets[master.componentSetId] : null;
      pruned.component = {
        name: cleanLayerName(set ? set.name : master.name, cleanName),
        variant: cleanLayerName(master.name, cleanName),
      };
      if (options.includeIds) {
        pruned.component.id = node.componentId;
      }
    }

    const props = normalizeComponentProps(node.componentProperties);
    if (props) pruned.props = props;

  } else if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
    const props = normalizeComponentProps(node.componentProperties);
    if (props) pruned.props = props;
  }

  // 2. Collapse Pure SVG / Icon / Vector Graphic Containers
  if (_depth > 0 || node.type === 'GROUP' || node.type === 'INSTANCE') {
    const vecCheck = analyzeVectorSubtree(node, varMap, styleName);
    if (vecCheck.isPure) {
      if (node.type !== 'INSTANCE' && node.type !== 'COMPONENT') {
        pruned.type = 'VECTOR';
        pruned.isSvg = true;
      }
      if (bounds) pruned.bounds = bounds;
      const ownFills = simplifyFills(node.fills, bound, varMap, styleName('fill'));
      if (ownFills) {
        pruned.fills = ownFills;
      } else if (vecCheck.primaryFill) {
        pruned.fills = [vecCheck.primaryFill];
      }
      if (options.svgIds && node.id) pruned.svg = node.id;
      return pruned;
    }
  }

  // Shallow instances: skip the layers inside, but keep the copy that no prop carries. The selected layer itself stays whole.
  if (node.type === 'INSTANCE' && options.shallowInstances && _depth > 0) {
    if (bounds) pruned.bounds = bounds;
    const known = Object.values(pruned.props || {});
    const texts = visibleTexts(node).filter((text) => !known.includes(text));
    if (texts.length > 0) pruned.texts = texts;
    return pruned;
  }

  // 3. Collapse Masked Image Groups
  const maskedImage = _depth > 0 && analyzeMaskedImageSubtree(node);
  if (maskedImage) {
    if (bounds) pruned.bounds = bounds;
    pruned.fills = [maskedImage];
    if (node.cornerRadius) pruned.cornerRadius = node.cornerRadius;
    return pruned;
  }

  // Layout & Flexbox properties
  if (node.layoutMode && node.layoutMode !== 'NONE') {
    pruned.layoutMode = node.layoutMode;
    if (node.primaryAxisAlignItems && node.primaryAxisAlignItems !== 'MIN') {
      pruned.primaryAxisAlignItems = node.primaryAxisAlignItems;
    }
    if (node.counterAxisAlignItems && node.counterAxisAlignItems !== 'MIN') {
      pruned.counterAxisAlignItems = node.counterAxisAlignItems;
    }

    if (node.itemSpacing) {
      pruned.itemSpacing = node.itemSpacing;
      const spacingToken = resolveVariableToken(bound.itemSpacing, varMap);
      if (spacingToken) pruned.itemSpacingToken = spacingToken;
    }

    if (node.paddingLeft || node.paddingRight || node.paddingTop || node.paddingBottom) {
      pruned.padding = {
        top: node.paddingTop ?? 0,
        right: node.paddingRight ?? 0,
        bottom: node.paddingBottom ?? 0,
        left: node.paddingLeft ?? 0,
      };
      const sides = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
      const padToken = sidesToken(sides.map((side) => bound[side]), sides.map((side) => node[side]), varMap);
      if (padToken) pruned.paddingToken = padToken;
    }

    if (node.layoutWrap && node.layoutWrap !== 'NO_WRAP') {
      pruned.layoutWrap = node.layoutWrap;
      if (node.counterAxisSpacing) pruned.counterAxisSpacing = round3(node.counterAxisSpacing);
    }
  }

  for (const key of ['layoutSizingHorizontal', 'layoutSizingVertical']) {
    if (node[key] === 'FILL' || node[key] === 'HUG') pruned[key] = node[key];
  }

  if (node.layoutGrow) pruned.layoutGrow = node.layoutGrow;
  if (node.layoutAlign && node.layoutAlign !== 'INHERIT') pruned.layoutAlign = node.layoutAlign;

  // Dimensions & Coordinates
  if (bounds) {
    pruned.bounds = bounds;
  }

  if (node.minWidth) pruned.minWidth = node.minWidth;
  if (node.maxWidth) pruned.maxWidth = node.maxWidth;
  if (node.minHeight) pruned.minHeight = node.minHeight;
  if (node.maxHeight) pruned.maxHeight = node.maxHeight;

  // Styling: Fills, Strokes, Borders, Corners
  const fills = simplifyFills(node.fills, bound, varMap, styleName('fill'));
  if (fills) pruned.fills = fills;

  const strokes = simplifyStrokes(node, varMap, styleName('stroke'));
  if (strokes) pruned.strokes = strokes;

  // The API gives a group the radius of its children, but a group has no corners to round.
  const hasCorners = node.type !== 'GROUP';
  if (hasCorners && node.cornerRadius) {
    pruned.cornerRadius = node.cornerRadius;
  } else if (hasCorners && Array.isArray(node.rectangleCornerRadii) && node.rectangleCornerRadii.some((r) => r > 0)) {
    pruned.cornerRadii = node.rectangleCornerRadii;
  }
  const corners = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];
  const radiusToken =
    resolveVariableToken(bound.cornerRadius, varMap) ||
    sidesToken(corners.map((corner) => bound[corner]), node.rectangleCornerRadii || [], varMap);
  if (radiusToken) pruned.cornerRadiusToken = radiusToken;

  // Effects (Drop Shadows, Layer Blurs)
  if (Array.isArray(node.effects) && node.effects.length > 0) {
    const visibleEffects = node.effects.filter((e) => e.visible !== false);
    if (visibleEffects.length > 0) {
      pruned.effects = visibleEffects.map((e) => ({
        type: e.type,
        radius: e.radius,
        ...(e.spread && { spread: round3(e.spread) }),
        color: e.color ? formatRgba(e.color) : undefined,
        offset: e.offset,
      }));
      if (styleName('effect')) pruned.effectToken = styleName('effect');
    }
  }

  // Typography (for TEXT nodes)
  if (node.type === 'TEXT') {
    pruned.characters = isRawAssetString(node.characters) ? '[raw-asset-omitted]' : node.characters;
    if (node.style) {
      const typo = simplifyTextStyle(node.style, styleName('text'));
      if (node.style.textAlignHorizontal && node.style.textAlignHorizontal !== 'LEFT') {
        typo.textAlignHorizontal = node.style.textAlignHorizontal;
      }
      if (node.style.textAlignVertical && node.style.textAlignVertical !== 'TOP') {
        typo.textAlignVertical = node.style.textAlignVertical;
      }
      if (node.style.textTruncation === 'ENDING') typo.maxLines = node.style.maxLines || 1;
      if (Object.keys(typo).length > 0) {
        pruned.typography = typo;
      }
    }
    const segments = textSegments(node, varMap, styleName);
    if (segments) pruned.segments = segments;
  }

  // Recursively process children
  if (Array.isArray(node.children) && node.children.length > 0) {
    const visibleChildren = node.children.filter((c) => c && c.visible !== false);
    if (visibleChildren.length > 0) {
      pruned.children = visibleChildren.map((c) => pruneFigmaNode(c, context, options, _depth + 1, node));
    }
  }

  return pruned;
}

// -----------------------------------------------------------------------------
// Rate Limit Circuit Breaker & Safety Gate
// -----------------------------------------------------------------------------

const RATE_GATE_WINDOW_MS = 60 * 1000; // 60 seconds sliding window
const MAX_REQUESTS_PER_WINDOW = 5; // Max 5 calls per minute (well below Figma 10/min threshold)
const MIN_REQUEST_INTERVAL_MS = 2500; // Minimum 2.5s between consecutive requests

function getRateGateFilePath() {
  const home = resolveHomeDir();
  return home ? path.join(home, '.figma_ratelimit.json') : path.join(process.cwd(), '.figma_ratelimit.json');
}

function loadRateGateState() {
  const filePath = getRateGateFilePath();
  if (fs.existsSync(filePath)) {
    try {
      const data = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(data);
    } catch (_) {}
  }
  return { files: {} };
}

function saveRateGateState(state) {
  const filePath = getRateGateFilePath();
  try {
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch (_) {}
}

function resetRateGateState(fileKey) {
  const state = loadRateGateState();
  if (!state.files) state.files = {};
  if (fileKey) {
    delete state.files[fileKey];
  } else {
    state.files = {};
  }
  saveRateGateState(state);
}

function recordRateLimitLockout(fileKey, retryAfterSeconds) {
  if (!fileKey || !retryAfterSeconds) return;
  const state = loadRateGateState();
  if (!state.files) state.files = {};
  const fileState = state.files[fileKey] || { timestamps: [], lockedUntil: 0 };
  fileState.lockedUntil = Date.now() + (retryAfterSeconds * 1000);
  fileState.lastRetryAfter = retryAfterSeconds;
  state.files[fileKey] = fileState;
  saveRateGateState(state);
}

async function checkAndApplyRateGate(fileKey, options = {}) {
  if (!fileKey) return;
  const state = loadRateGateState();
  if (!state.files) state.files = {};
  const fileState = state.files[fileKey] || { timestamps: [], lockedUntil: 0 };
  const now = Date.now();

  // 1. Circuit Breaker: Is the file actively locked out by a previous 429 response?
  if (fileState.lockedUntil && fileState.lockedUntil > now) {
    const remainingSec = Math.ceil((fileState.lockedUntil - now) / 1000);
    const unlockDate = new Date(fileState.lockedUntil).toLocaleString();
    const hours = (remainingSec / 3600).toFixed(1);
    const err = new Error(
      `FIGMA_CIRCUIT_BREAKER_ACTIVE: File "${fileKey}" is actively locked by Figma rate limiting until ${unlockDate} (~${remainingSec}s / ~${hours}h remaining). Outgoing API requests to this file are blocked to prevent extending the lockout duration. To continue immediately, duplicate this file in Figma Drafts (Right-click -> Duplicate) to obtain a fresh file key.`
    );
    err.isCircuitBreaker = true;
    err.statusCode = 429;
    err.retryAfter = remainingSec;
    err.lockedUntil = fileState.lockedUntil;
    throw err;
  }

  // 2. Sliding Window: Clean timestamps older than 60 seconds
  fileState.timestamps = (fileState.timestamps || []).filter((t) => now - t < RATE_GATE_WINDOW_MS);

  // 3. Inter-request pacing: Ensure at least MIN_REQUEST_INTERVAL_MS since last call
  if (fileState.timestamps.length > 0 && !options.noWait) {
    const lastTimestamp = fileState.timestamps[fileState.timestamps.length - 1];
    const elapsed = now - lastTimestamp;
    if (elapsed < MIN_REQUEST_INTERVAL_MS) {
      const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  // 4. Sliding window burst limit: Cap at MAX_REQUESTS_PER_WINDOW calls/minute
  if (fileState.timestamps.length >= MAX_REQUESTS_PER_WINDOW && !options.noWait) {
    const oldestTimestamp = fileState.timestamps[0];
    const waitMs = RATE_GATE_WINDOW_MS - (Date.now() - oldestTimestamp) + 200;
    if (waitMs > 0) {
      console.error(
        `[RateLimitGuard] Approaching Figma rate limit: pausing ${(waitMs / 1000).toFixed(1)}s to protect file quota...`
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  // Record this request timestamp
  const currentNow = Date.now();
  fileState.timestamps = (fileState.timestamps || []).filter((t) => currentNow - t < RATE_GATE_WINDOW_MS);
  fileState.timestamps.push(currentNow);
  state.files[fileKey] = fileState;
  saveRateGateState(state);
}

// -----------------------------------------------------------------------------
// Figma API Execution
// -----------------------------------------------------------------------------

async function executeFigmaRequest(url, headers, fileKey, options = {}) {
  if (!options.bypassRateGate && fileKey) {
    await checkAndApplyRateGate(fileKey, options);
  }
  return makeRequest(url, headers);
}

async function fetchFigmaVariables(fileKey, headers, options = {}) {
  const state = loadRateGateState();
  if (!options.retryVariables && state.files && state.files[fileKey] && state.files[fileKey].variablesSupported === false) {
    // This file does not support variables or the token lacks the scope. --tokens and --force ask again.
    return null;
  }

  const url = `https://api.figma.com/v1/files/${fileKey}/variables/local`;
  try {
    const rawData = await executeFigmaRequest(url, headers, fileKey, options);
    const parsed = JSON.parse(rawData);
    if (parsed.status === 200 && parsed.meta) {
      const currentState = loadRateGateState();
      if (currentState.files?.[fileKey]?.variablesSupported === false) {
        delete currentState.files[fileKey].variablesSupported;
        saveRateGateState(currentState);
      }
      return parsed.meta;
    }
    return null;
  } catch (e) {
    // Only re-throw rate limit (429) so callers can respect rate-limiting policies
    if (e.statusCode === 429) {
      throw e;
    }
    // Proactively record lack of variable scope so subsequent runs save an API call
    if (e.statusCode === 403 || e.statusCode === 404) {
      const currentState = loadRateGateState();
      if (!currentState.files) currentState.files = {};
      const fileState = currentState.files[fileKey] || { timestamps: [], lockedUntil: 0 };
      fileState.variablesSupported = false;
      currentState.files[fileKey] = fileState;
      saveRateGateState(currentState);
    }
    return null;
  }
}

function buildVariableMap(variablesMeta) {
  const varMap = {};
  const dictionary = {
    colors: {},
    spacing: {},
    radii: {},
    typography: {},
    other: {},
  };

  if (!variablesMeta || !variablesMeta.variables) {
    return { varMap, dictionary };
  }

  const variables = variablesMeta.variables;
  const collections = variablesMeta.variableCollections || {};

  // The value in the collection's default mode. A variable can point to another one.
  const valueOf = (variable, seen = []) => {
    const modes = variable.valuesByMode || {};
    const val = modes[collections[variable.variableCollectionId]?.defaultModeId] ?? Object.values(modes)[0];
    if (!val || val.type !== 'VARIABLE_ALIAS') return val;
    const target = variables[val.id];
    return target && !seen.includes(val.id) ? valueOf(target, [...seen, val.id]) : undefined;
  };

  for (const [id, variable] of Object.entries(variables)) {
    const name = variable.name;
    const type = variable.resolvedType;
    varMap[id] = { name, resolvedType: type };

    const val = valueOf(variable);

    let formattedVal = val;
    if (type === 'COLOR' && val && typeof val === 'object') {
      formattedVal = formatRgba(val);
    }

    // Categorize into dictionary buckets.
    // Priority order: colors > spacing > radii > typography > other
    // Variables with overlapping keywords (e.g. "text/fill/primary") land in the first matching bucket.
    const lowerName = name.toLowerCase();
    if (type === 'COLOR' || lowerName.includes('color') || lowerName.includes('brand') || lowerName.includes('bg') || lowerName.includes('fill')) {
      dictionary.colors[name] = formattedVal;
    } else if (lowerName.includes('spac') || lowerName.includes('gap') || lowerName.includes('padding') || lowerName.includes('margin') || lowerName.includes('offset')) {
      dictionary.spacing[name] = formattedVal;
    } else if (lowerName.includes('radi') || lowerName.includes('corner') || lowerName.includes('round')) {
      dictionary.radii[name] = formattedVal;
    } else if (lowerName.includes('font') || lowerName.includes('text') || lowerName.includes('size') || lowerName.includes('typography')) {
      dictionary.typography[name] = formattedVal;
    } else {
      dictionary.other[name] = formattedVal;
    }
  }

  return { varMap, dictionary };
}

async function fetchFigmaNodes(fileKey, nodeId, headers, options = {}) {
  let url = `https://api.figma.com/v1/files/${fileKey}`;
  if (nodeId) {
    url += `/nodes?ids=${encodeURIComponent(nodeId)}`;
    if (options.depth) url += `&depth=${options.depth}`;
  } else if (options.depth) {
    url += `?depth=${options.depth}`;
  }

  const rawData = await executeFigmaRequest(url, headers, fileKey, options);
  const parsed = JSON.parse(rawData);

  // Fetch variables unless explicitly disabled
  let varMap = {};
  let tokensDictionary = null;
  let tokensUnavailable = null;
  if (!options.noVariables) {
    let varsMeta = null;
    try {
      varsMeta = await fetchFigmaVariables(fileKey, headers, options);
    } catch (e) {
      // Only a 429 gets here. The node tree already cost a Tier 1 call, so keep it.
      if (!e.isCircuitBreaker) recordRateLimitLockout(fileKey, e.retryAfter);
      tokensUnavailable = `Figma rate-limited the variables request (429), so design token names are missing. Re-run with --force${e.retryAfter ? ` after ${e.retryAfter} seconds` : ' later'} to add them.`;
    }
    const built = buildVariableMap(varsMeta);
    varMap = built.varMap;
    tokensDictionary = built.dictionary;
  }

  const context = {
    varMap,
    components: parsed.components || {},
    componentSets: parsed.componentSets || {},
    styles: parsed.styles || {},
  };
  // Which design this is, so that a spec is never reused for another one.
  const origin = { fileKey, ...(nodeId && { nodeId }) };

  if (nodeId && parsed.nodes) {
    const targetNode = parsed.nodes[nodeId];
    if (!targetNode || !targetNode.document) {
      throw new Error(`Node ID "${nodeId}" not found in Figma file "${fileKey}".`);
    }

    // Merge components if present in target node
    if (targetNode.components) {
      context.components = { ...context.components, ...targetNode.components };
    }
    if (targetNode.componentSets) {
      context.componentSets = { ...context.componentSets, ...targetNode.componentSets };
    }
    if (targetNode.styles) context.styles = { ...context.styles, ...targetNode.styles };

    if (options.raw) {
      const rawRes = {
        name: parsed.name,
        ...origin,
        lastModified: parsed.lastModified,
        thumbnailUrl: parsed.thumbnailUrl,
        node: targetNode.document,
        components: targetNode.components,
        componentSets: targetNode.componentSets,
        schemaVersion: parsed.schemaVersion,
      };
      if (options.includeTokens && tokensDictionary) {
        rawRes.tokens = tokensDictionary;
      }
      if (tokensUnavailable) rawRes.tokensUnavailable = tokensUnavailable;
      return rawRes;
    }

    const res = {
      name: parsed.name,
      ...origin,
      node: pruneFigmaNode(targetNode.document, context, options),
    };
    if (options.includeTokens && tokensDictionary) {
      res.tokens = tokensDictionary;
    }
    if (tokensUnavailable) res.tokensUnavailable = tokensUnavailable;
    return res;
  }

  if (options.raw) {
    const rawRes = {
      name: parsed.name,
      ...origin,
      lastModified: parsed.lastModified,
      document: parsed.document,
      components: parsed.components,
      componentSets: parsed.componentSets,
    };
    if (options.includeTokens && tokensDictionary) {
      rawRes.tokens = tokensDictionary;
    }
    if (tokensUnavailable) rawRes.tokensUnavailable = tokensUnavailable;
    return rawRes;
  }

  const res = {
    name: parsed.name,
    ...origin,
    document: pruneFigmaNode(parsed.document, context, options),
  };
  if (options.includeTokens && tokensDictionary) {
    res.tokens = tokensDictionary;
  }
  if (tokensUnavailable) res.tokensUnavailable = tokensUnavailable;
  return res;
}

async function fetchFigmaImage(fileKey, nodeId, headers, targetPath, options = {}) {
  const scale = options.scale || 2;
  const format = options.format || 'png';
  const url = `https://api.figma.com/v1/images/${fileKey}?ids=${encodeURIComponent(nodeId)}&scale=${scale}&format=${format}`;

  const rawData = await executeFigmaRequest(url, headers, fileKey, options);
  const parsed = JSON.parse(rawData);

  if (parsed.err) {
    throw new Error(`Figma Image API error: ${parsed.err}`);
  }

  const imageUrl = parsed.images ? parsed.images[nodeId] : null;
  if (!imageUrl) {
    throw new Error(`No rendered image returned for node ID "${nodeId}".`);
  }

  const resolvedPath = path.resolve(
    targetPath || `./.specs/figma_${fileKey}_${nodeId.replace(/:/g, '_')}.${format}`,
  );

  await downloadBinaryFile(imageUrl, resolvedPath);
  return {
    path: resolvedPath,
    format,
    scale,
    remoteUrl: imageUrl,
  };
}

// -----------------------------------------------------------------------------
// CLI Argument Parsing
// -----------------------------------------------------------------------------

function parseArguments(argv) {
  const args = argv.slice(2);
  const result = {
    fileKey: null,
    nodeId: null,
    specName: null,
    specJsonPath: null,
    imagePath: null,
    downloadImage: false,
    raw: false,
    depth: null,
    scale: 2,
    format: 'png',
    tokensOnly: false,
    shallowInstances: false,
    noVariables: false,
    includeTokens: false,
    includeIds: false,
    pretty: false,
    help: false,
  };

  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    result.help = true;
    return result;
  }

  const positional = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--raw') {
      result.raw = true;
    } else if (arg === '--spec') {
      if (i + 1 >= args.length) continue;
      result.specName = args[++i];
    } else if (arg === '--image' || arg === '-i' || arg === '--download-image') {
      result.downloadImage = true;
    } else if (arg === '--image-path' || arg === '-o' || arg === '--output') {
      if (i + 1 >= args.length) continue;
      result.imagePath = args[++i];
      result.downloadImage = true;
    } else if (arg === '--depth') {
      if (i + 1 >= args.length) continue;
      result.depth = parseInt(args[++i], 10);
    } else if (arg === '--scale') {
      if (i + 1 >= args.length) continue;
      result.scale = parseFloat(args[++i]);
    } else if (arg === '--format') {
      if (i + 1 >= args.length) continue;
      result.format = args[++i].toLowerCase();
    } else if (arg === '--tokens' || arg === '--variables') {
      result.tokensOnly = true;
    } else if (arg === '--shallow-instances') {
      result.shallowInstances = true;
    } else if (arg === '--no-variables') {
      result.noVariables = true;
    } else if (arg === '--include-tokens') {
      result.includeTokens = true;
    } else if (arg === '--include-ids') {
      result.includeIds = true;
    } else if (arg === '--pretty') {
      result.pretty = true;
    } else if (arg === '--reset-circuit-breaker' || arg === '--reset-rate-gate') {
      result.resetRateGate = true;
    } else if (arg === '--bypass-circuit-breaker' || arg === '--bypass-rate-gate' || arg === '--no-rate-gate') {
      result.bypassRateGate = true;
    } else if (arg === '--force' || arg === '-f' || arg === '--fresh') {
      result.force = true;
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  // Handle atomic --spec <name> paths
  if (result.specName) {
    let rawSpec = result.specName.trim();
    const hasDir = rawSpec.includes('/') || rawSpec.includes('\\');
    const specDir = hasDir ? path.dirname(rawSpec) : './.specs';
    let baseName = path.basename(rawSpec);
    if (baseName.endsWith('.json')) baseName = baseName.slice(0, -5);
    else if (baseName.endsWith('.png')) baseName = baseName.slice(0, -4);

    result.specJsonPath = path.join(specDir, `${baseName}.json`);
    if (!result.imagePath) {
      result.imagePath = path.join(specDir, `${baseName}.png`);
    }
  }

  if (positional.length === 0 && !result.help) {
    return result;
  }

  const first = positional[0];
  const isUrl = first.includes('figma.com') || first.startsWith('http://') || first.startsWith('https://');

  if (isUrl) {
    const parsed = parseFigmaUrl(first);
    result.fileKey = parsed.fileKey;
    result.nodeId = parsed.nodeId || (positional.length >= 2 ? normalizeNodeId(positional[1]) : null);
  } else {
    // Parameters style: <fileKey> [nodeId]
    result.fileKey = positional[0];
    if (positional.length >= 2) {
      result.nodeId = normalizeNodeId(positional[1]);
    }
  }

  return result;
}

function printUsage() {
  console.log(`
Figma Extractor - Design-System-Aware Agent Skill

Usage:
  node fetch_figma.js <FigmaURL> [options]
  node fetch_figma.js <fileKey> [nodeId] [options]

Options:
  --spec <name>                Atomically save ./.specs/<name>.json (add -i to also download preview PNG)
  --image, -i                  Download rendered preview image from Figma (Tier 1 call)
  --image-path, -o <path>      Target path for saved preview image (implies --image)
  --force, -f                  Ignore existing local spec/preview and re-fetch from Figma
  --tokens, --variables        Export only the design token dictionary (colors, spacing, radii)
  --shallow-instances          Collapse internal layers of component instances into props
  --include-tokens             Include complete tokens dictionary in node output
  --include-ids                Keep Figma internal node IDs in pruned AST
  --pretty                     Pretty-print JSON with 2-space indentation (default is minified)
  --raw                        Return full raw Figma API response (unpruned)
  --depth <number>             Traverse node tree down to specific depth
  --scale <1|2|3|4>            Image render scale (default: 2)
  --format <png|svg|jpg|pdf>   Image format (default: png)
  --no-variables               Skip querying /variables/local
  --help, -h                   Show this help message

Examples:
  # Atomic SDD extraction (AST only - 1 Tier 1 call)
  node fetch_figma.js "https://www.figma.com/design/.../App?node-id=4023-474" --spec card

  # Atomic SDD extraction with companion preview image (2 Tier 1 calls)
  node fetch_figma.js "https://www.figma.com/design/.../App?node-id=4023-474" --spec card -i

  # Download preview image to custom path
  node fetch_figma.js "https://www.figma.com/design/.../App?node-id=4023-474" -i -o ./.specs/preview.png

  # Export tokens only
  node fetch_figma.js "https://www.figma.com/design/.../App" --tokens
`);
}

// Guards --force: a spec is what this script or the Figma plugin writes, or an empty file.
function isSpecFile(filePath, tokensOnly) {
  const content = decodeEnvBuffer(fs.readFileSync(filePath)).trim();
  if (!content) return true;
  try {
    const json = JSON.parse(content);
    const root = json.node || json.document || json;
    return /^[A-Z][A-Z_]+$/.test(root.type) || Boolean(tokensOnly && json.tokens);
  } catch (_) {
    return false;
  }
}

// Returns the saved spec when it holds the requested design. Specs from before the origin was stored are trusted by name.
function readReusableSpec(config) {
  const specPath = path.resolve(config.specJsonPath);
  if (!fs.existsSync(specPath)) return null;
  let spec;
  try {
    spec = JSON.parse(decodeEnvBuffer(fs.readFileSync(specPath)));
  } catch (_) {
    return null;
  }
  const isTokens = Boolean(spec.tokens && !spec.node && !spec.document);
  const sameKind = isTokens === Boolean(config.tokensOnly);
  const sameFile = !spec.fileKey || spec.fileKey === config.fileKey;
  // The plugin only knows the node.
  const sameNode = isTokens || !(spec.fileKey || spec.nodeId) || (spec.nodeId || null) === config.nodeId;
  if (sameKind && sameFile && sameNode) return spec;
  const holds = isTokens ? 'design tokens' : `node ${spec.nodeId || '(whole file)'}${spec.fileKey ? ` of file ${spec.fileKey}` : ''}`;
  throw new Error(
    `SPEC_NAME_CONFLICT: ${config.specJsonPath} already holds another design (${holds}). Choose another --spec name, or pass --force to replace it.`,
  );
}

function writeSpecFile(specJsonPath, content) {
  const resolvedPath = path.resolve(specJsonPath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  fs.writeFileSync(resolvedPath, content, 'utf8');
}

// -----------------------------------------------------------------------------
// Main CLI Function
// -----------------------------------------------------------------------------

async function main() {
  loadEnv();
  const config = parseArguments(process.argv);

  if (config.resetRateGate) {
    resetRateGateState(config.fileKey);
    console.log(
      JSON.stringify(
        {
          message: `Rate limit safety gate cleared${config.fileKey ? ` for "${config.fileKey}"` : ''}.`,
          success: true,
        },
        null,
        config.pretty ? 2 : 0,
      ),
    );
    return;
  }

  if (config.help || !config.fileKey) {
    printUsage();
    if (!config.help) {
      console.error(
        JSON.stringify(
          {
            error: 'Missing required Figma URL or fileKey.',
          },
          null,
          config.pretty ? 2 : 0,
        ),
      );
      process.exit(1);
    }
    process.exit(0);
  }

  try {
    // Proactive Spec Reuse: a spec of the same design costs no API call, and needs no token.
    const reused = config.specJsonPath && !config.force ? readReusableSpec(config) : null;
    const missingImage = config.downloadImage && config.nodeId && !fs.existsSync(path.resolve(config.imagePath || ''));
    if (reused && !missingImage) {
      const specLabel = path.basename(config.specJsonPath, '.json');
      const sizeKb = (fs.statSync(path.resolve(config.specJsonPath)).size / 1024).toFixed(1);
      console.log(`\n✔ Reusing local Figma specification for "${specLabel}" (0 API calls):`);
      console.log(`  • AST Spec:  ${config.specJsonPath} (${sizeKb} KB)`);
      if (config.imagePath && fs.existsSync(path.resolve(config.imagePath))) {
        console.log(`  • Preview:   ${config.imagePath}`);
      }
      if (reused.tokensUnavailable) {
        console.log('  ⚠ Tokens:    design token names are missing, because Figma rate-limited that request');
      }
      console.log(`  (Pass --force or -f to re-fetch freshly from Figma API)\n`);
      return;
    }

    if (config.specJsonPath && fs.existsSync(path.resolve(config.specJsonPath)) && !isSpecFile(path.resolve(config.specJsonPath), config.tokensOnly)) {
      throw new Error(
        `SPEC_PATH_NOT_A_SPEC: ${config.specJsonPath} exists and is not a Figma spec, so it was not overwritten. Choose another --spec name, or delete the file.`,
      );
    }

    const token = getFigmaToken();
    if (!token) {
      console.error(
        JSON.stringify(
          {
            error:
              'FIGMA_ACCESS_TOKEN is not set. Please set FIGMA_ACCESS_TOKEN in your environment or in the workspace .env file.',
            isTokenMissing: true,
          },
          null,
          config.pretty ? 2 : 0,
        ),
      );
      process.exit(1);
    }

    const headers = getAuthHeaders(token);

    // Mode: Tokens Only
    if (config.tokensOnly) {
      const varsMeta = await fetchFigmaVariables(config.fileKey, headers, {
        bypassRateGate: config.bypassRateGate,
        retryVariables: true,
      });
      if (!varsMeta) {
        console.error(
          JSON.stringify(
            {
              error:
                'FIGMA_VARIABLES_NOT_ACCESSIBLE: Variables could not be fetched from /variables/local. Ensure your Figma access token has the "file_variables:read" scope and the file belongs to an Organization or Enterprise workspace supporting design tokens.',
              statusCode: 403,
            },
            null,
            config.pretty ? 2 : 0,
          ),
        );
        process.exit(1);
      }
      const { dictionary } = buildVariableMap(varsMeta);
      const tokenPayload = JSON.stringify(
        {
          fileKey: config.fileKey,
          tokens: dictionary,
        },
        null,
        config.pretty ? 2 : 0,
      );
      if (config.specJsonPath) {
        writeSpecFile(config.specJsonPath, tokenPayload);
        const sizeKb = (Buffer.byteLength(tokenPayload, 'utf8') / 1024).toFixed(1);
        console.log(`\n✔ Saved Figma design tokens to ${config.specJsonPath} (${sizeKb} KB)\n`);
      } else {
        console.log(tokenPayload);
      }
      return;
    }

    // 1. Fetch Node JSON, unless only the preview is missing
    const nodeData = reused || await fetchFigmaNodes(config.fileKey, config.nodeId, headers, {
      raw: config.raw,
      depth: config.depth,
      shallowInstances: config.shallowInstances,
      noVariables: config.noVariables,
      includeTokens: config.includeTokens,
      includeIds: config.includeIds,
      bypassRateGate: config.bypassRateGate,
      retryVariables: config.force,
    });

    // 2. Fetch Image Preview if requested. The spec is saved first, so nothing that
    // happens to the image can lose it.
    let imageResult = null;
    if (config.specJsonPath) {
      writeSpecFile(config.specJsonPath, JSON.stringify(nodeData, null, config.pretty ? 2 : 0));
    }
    if (config.downloadImage && config.nodeId) {
      try {
        if (config.imagePath && fs.existsSync(path.resolve(config.imagePath)) && !config.force) {
          imageResult = {
            path: path.resolve(config.imagePath),
            source: 'local',
          };
        } else {
          imageResult = await fetchFigmaImage(
            config.fileKey,
            config.nodeId,
            headers,
            config.imagePath,
            { scale: config.scale, format: config.format, bypassRateGate: config.bypassRateGate },
          );
        }
      } catch (imgErr) {
        const keptOld = config.imagePath && fs.existsSync(path.resolve(config.imagePath));
        imageResult = {
          error: `Failed to download image preview: ${imgErr.message}${keptOld ? ` The previous ${config.imagePath} was kept and may be outdated.` : ''}`,
        };
      }
    }

    // 3. Assemble structured result (compact & token-optimized)
    const output = {
      ...nodeData,
    };

    if (imageResult) {
      output.image = imageResult;
    }

    if (config.specJsonPath) {
      const jsonContent = JSON.stringify(output, null, config.pretty ? 2 : 0);
      if (imageResult) writeSpecFile(config.specJsonPath, jsonContent);

      const sizeKb = (Buffer.byteLength(jsonContent, 'utf8') / 1024).toFixed(1);
      const specLabel = path.basename(config.specJsonPath, '.json');
      console.log(`\n✔ Saved Figma specification for "${specLabel}":`);
      console.log(`  • AST Spec:  ${config.specJsonPath} (${sizeKb} KB)`);
      if (imageResult && !imageResult.error && imageResult.path) {
        console.log(`  • Preview:   ${config.imagePath}`);
      } else if (imageResult && imageResult.error) {
        console.log(`  ⚠ Preview:   ${imageResult.error}`);
      } else {
        console.log(`  • Preview:   (skipped to conserve Tier 1 quota; pass -i to download PNG)`);
      }
      if (nodeData.tokensUnavailable) {
        console.log(`  ⚠ Tokens:    ${nodeData.tokensUnavailable}`);
      }
      console.log(``);
    } else {
      console.log(JSON.stringify(output, null, config.pretty ? 2 : 0));
    }
  } catch (error) {
    if (error.statusCode === 429 && error.retryAfter && !error.isCircuitBreaker) {
      recordRateLimitLockout(config.fileKey, error.retryAfter);
    }
    const errorPayload = formatApiError(error);
    console.error(JSON.stringify(errorPayload, null, config.pretty ? 2 : 0));
    process.exit(1);
  }
}

function formatApiError(error) {
  let errorMessage = error.message;
  let isCircuitBreaker = Boolean(error.isCircuitBreaker);
  let isTokenExpiredOrInvalid = false;
  let isSslError = false;
  let isRateLimited = error.statusCode === 429 || isCircuitBreaker;
  const retryAfter = error.retryAfter !== undefined ? error.retryAfter : null;
  const rateLimitType = error.rateLimitType || null;

  if (isCircuitBreaker) {
    errorMessage = error.message;
  } else if (error.statusCode === 401 || error.statusCode === 403) {
    isTokenExpiredOrInvalid = true;
    errorMessage =
      'FIGMA_TOKEN_EXPIRED_OR_INVALID: The provided Figma access token is expired, invalid, or unauthorized. Create a new token in Figma Settings -> Personal Access Tokens and set FIGMA_ACCESS_TOKEN in your environment or workspace .env file.';
  } else if (error.statusCode === 429) {
    isRateLimited = true;
    let retryMsg = ' Please wait 30-60 seconds before making more requests.';
    if (retryAfter !== null) {
      if (retryAfter > 3600) {
        const hours = Math.round(retryAfter / 3600);
        const days = (retryAfter / 86400).toFixed(1);
        retryMsg = ` Please retry after ${retryAfter} seconds (~${hours} hours / ${days} days). This file or token may have exceeded the monthly Starter plan quota (up to 20 calls/month). Consider moving the file to a paid team or waiting until the quota resets.`;
      } else {
        retryMsg = ` Please retry after ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`;
      }
    }
    const typeMsg = rateLimitType ? ` (Policy: ${rateLimitType})` : '';
    errorMessage = `FIGMA_RATE_LIMIT_EXCEEDED: Figma API rate limit reached.${typeMsg}${retryMsg}`;
  } else if (
    error.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    error.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    (error.message &&
      (error.message.toLowerCase().includes('self-signed') ||
        error.message.toLowerCase().includes('self signed')))
  ) {
    isSslError = true;
    errorMessage =
      'FIGMA_SSL_CERTIFICATE_ERROR: Self-signed certificate error. Set FIGMA_IGNORE_SSL=true in your .env file or environment to bypass.';
  }

  const payload = {
    error: errorMessage,
    statusCode: error.statusCode || null,
    isCircuitBreaker,
    isTokenExpiredOrInvalid,
    isSslError,
    isRateLimited,
  };

  if (retryAfter !== null) {
    payload.retryAfter = retryAfter;
  }
  if (rateLimitType) {
    payload.rateLimitType = rateLimitType;
  }

  return payload;
}

// Export internal functions for unit testing
module.exports = {
  resolveHomeDir,
  decodeEnvBuffer,
  getPowerShellProfilePaths,
  loadEnv,
  parseEnvLine,
  getFigmaToken,
  getAuthHeaders,
  parseFigmaUrl,
  normalizeNodeId,
  formatRgba,
  simplifyFills,
  simplifyStrokes,
  normalizePropKey,
  normalizeComponentProps,
  buildVariableMap,
  pruneFigmaNode,
  parseArguments,
  formatApiError,
  executeFigmaRequest,
  fetchFigmaVariables,
  checkAndApplyRateGate,
  loadRateGateState,
  saveRateGateState,
  resetRateGateState,
  recordRateLimitLockout,
  getRateGateFilePath,
};

if (require.main === module) {
  main();
}
