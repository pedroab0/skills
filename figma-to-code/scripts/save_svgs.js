#!/usr/bin/env node

/**
 * Saves the SVGs of a Figma export into the project, as components
 * https://github.com/pedroab0/skills
 *
 * The extension of the target file picks the format. The SVG itself is never printed,
 * so it costs the agent no tokens.
 *
 * Kept byte-identical in figma-node-builder and figma-to-code (test/test_skills.js).
 */

const fs = require('fs');
const path = require('path');
const { decodeTextBuffer, resolveSpecPath } = require('./inspect_spec.js');

const FORMATS = ['.tsx', '.jsx', '.vue', '.svelte', '.astro', '.svg'];

// "ref=path/Logo.tsx" -> { ref, file }. Every target is checked before anything is read, downloaded or written.
function parseTargets(args) {
  const targets = args.map((arg) => {
    const at = arg.lastIndexOf('=');
    const target = { ref: arg.slice(0, at).trim(), file: arg.slice(at + 1).trim() };
    if (at < 1 || !target.ref || !target.file) throw new Error(`Expected "<svg>=<file>", got "${arg}".`);
    const ext = path.extname(target.file);
    if (!FORMATS.includes(ext)) throw new Error(`Cannot write "${target.file}". Use one of: ${FORMATS.join(', ')}.`);
    if (/^\.[jt]sx$/.test(ext) && !/^[A-Z][A-Za-z0-9]*$/.test(path.basename(target.file, ext))) {
      throw new Error(`"${target.file}" names a React component, so the file name must be like "Logo${ext}".`);
    }
    if (fs.existsSync(target.file)) throw new Error(`${target.file} already exists, so nothing was saved. Use it, or choose another name.`);
    return target;
  });
  if (!targets.length) throw new Error('Name at least one SVG to save, as "<svg>=<file>".');
  const files = targets.map((t) => path.resolve(t.file).toLowerCase());
  if (new Set(files).size !== files.length) throw new Error('Two SVGs have the same target file.');
  return targets;
}

function cleanSvg(text) {
  const svg = text.replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/gi, '').trim();
  if (!/^<svg\b[\s\S]*<\/svg>$/i.test(svg)) throw new Error('not an SVG');
  // This becomes code in the project. Figma never exports any of these.
  if (/<script|<foreignObject|\son\w+\s*=|javascript:|[{}]/i.test(svg)) throw new Error('it contains scripts or code, so it was refused');
  return svg;
}

// An SVG painted with one color follows the text color, so hover and themes work. Masks and clips keep theirs.
function useCurrentColor(svg) {
  const parts = svg.split(/(<(defs|mask|clipPath|filter)\b[\s\S]*?<\/\2>)/);
  const visible = parts.filter((_, i) => i % 3 === 0);
  const paint = /(\s(?:fill|stroke)=)"(?!none")([^"]+)"/g;
  const colors = new Set(visible.flatMap((part) => [...part.matchAll(paint)].map((m) => m[2].toLowerCase())));
  const [color] = colors;
  if (colors.size !== 1 || color.startsWith('url(')) return { svg, color: null };
  return {
    svg: parts.map((part, i) => (i % 3 === 0 ? part.replace(paint, '$1"currentColor"') : i % 3 === 1 ? part : '')).join(''),
    color,
  };
}

const camel = (name) => name.replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase());

function toJsx(svg) {
  return svg.replace(/<[a-zA-Z][^>]*>/g, (tag) =>
    tag.replace(/(\s)([\w:-]+)=("[^"]*"|'[^']*')/g, (_, space, name, value) => {
      if (name === 'style') {
        const rules = value.slice(1, -1).split(';').filter((r) => r.trim()).map((r) => {
          const at = r.indexOf(':');
          return `${JSON.stringify(camel(r.slice(0, at).trim()))}: ${JSON.stringify(r.slice(at + 1).trim())}`;
        });
        return `${space}style={{ ${rules.join(', ')} }}`;
      }
      if (name === 'class') return `${space}className=${value}`;
      return `${space}${/^(data|aria)-/.test(name) ? name : camel(name)}=${value}`;
    }),
  );
}

const withRoot = (svg, extra) => svg.replace(/^<svg\b[^>]*?(?=\s*>)/i, (tag) => `${tag} ${extra}`);

function render(svg, file) {
  const ext = path.extname(file);
  const name = path.basename(file, ext);
  if (ext === '.svg') return `${withRoot(svg.replace(/^(<svg\b[^>]*?)\sid="[^"]*"/i, '$1'), `id="${name.replace(/[^\w-]+/g, '-')}"`)}\n`;
  if (ext === '.vue') return `<template>\n${svg}\n</template>\n`;
  if (ext === '.svelte') return `${withRoot(svg, '{...$$restProps}')}\n`;
  if (ext === '.astro') return `${withRoot(svg, '{...Astro.props}')}\n`;
  // shortcut: .tsx and .jsx mean React, add a format when a Solid or Qwik project needs one
  const typed = ext === '.tsx';
  return `${typed ? "import type { SVGProps } from 'react';\n\n" : ''}export function ${name}(props${typed ? ': SVGProps<SVGSVGElement>' : ''}) {
  return (
    ${withRoot(toJsx(svg), '{...props}').replace(/\n(?=.)/g, '\n    ')}
  );
}
`;
}

// items: [{ ref, file, text }]. Converts all of them first, so one bad SVG leaves no half-finished set behind.
function writeSvgs(items) {
  const ready = items.map(({ ref, file, text }) => {
    try {
      const { svg, color } = useCurrentColor(cleanSvg(text));
      return { file, color, content: render(svg, file) };
    } catch (err) {
      throw new Error(`Could not save "${ref}": ${err.message}.`);
    }
  });
  const lines = ready.map(({ file, color, content }) => {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
    const size = (Buffer.byteLength(content) / 1024).toFixed(1);
    const ext = path.extname(file);
    const name = path.basename(file, ext);
    const usage = /^\.[jt]sx$/.test(ext) ? `import { ${name} }, ` : ext === '.svg' ? '' : `import ${name}, `;
    return `✔ ${file} (${usage}${size} KB, ${color ? `currentColor, was ${color}` : 'keeps its own colors'})`;
  });
  const next = ['Import these as components, never through <img>. They pass props such as className to the <svg>. Where it says currentColor, set the text color. There is no need to open the files.'];
  if (ready.some((r) => path.extname(r.file) === '.svg')) {
    next.push('A .svg needs a project that imports SVGs as components. In plain HTML or Angular use <svg width height><use href="/<file>.svg#<file>" /></svg>.');
  }
  return [...lines, ...next];
}

function readFromSpec(specPath, targets) {
  const dir = path.dirname(specPath);
  const refs = new Map();
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.svg === 'string') refs.set(path.basename(node.svg, '.svg'), node.svg);
    (node.children || []).forEach(walk);
  })(JSON.parse(decodeTextBuffer(fs.readFileSync(specPath))));
  return targets.map((target) => {
    const ref = refs.get(target.ref);
    const source = ref && path.resolve(dir, ref);
    // The path comes from the spec, so it may not leave the spec's folder.
    if (!source || path.relative(dir, source).startsWith('..') || !fs.existsSync(source)) {
      throw new Error(`"${target.ref}" has no SVG file next to ${path.basename(specPath)}. Export the .zip from the Figma plugin and extract all of it.`);
    }
    return { ...target, text: decodeTextBuffer(fs.readFileSync(source)) };
  });
}

function printUsage() {
  console.log(`
Saves SVGs from a Figma plugin export (.zip) into the project, as components.

Usage:
  node save_svgs.js <spec> "<svg>=<file>" ["<svg>=<file>" ...]

Arguments:
  <spec>               Path to JSON spec (e.g. .specs/card.json) or shorthand (e.g. card)
  <svg>                Name after "svg" in the tree printed by inspect_spec.js
  <file>               Target file. Its extension picks the format: .tsx and .jsx (React),
                       .vue, .svelte, .astro, or .svg where the project imports SVGs as components

Options:
  --help, -h           Show this help message
`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) return printUsage();
  try {
    const targets = parseTargets(args.slice(1));
    console.log(writeSvgs(readFromSpec(resolveSpecPath(args[0]), targets)).join('\n'));
  } catch (err) {
    console.error(`\n✖ ${err.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { parseTargets, writeSvgs };
