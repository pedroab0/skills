#!/usr/bin/env node

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

console.log('--- Running SVG Saver Unit Tests ---');
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const CLI = path.join(__dirname, 'save_svgs.js');
const LOGO = `<svg width="40" height="38" viewBox="0 0 40 38" fill="none" xmlns="http://www.w3.org/2000/svg">
<g clip-path="url(#clip0)">
<mask id="m" style="mask-type:luminance" maskUnits="userSpaceOnUse"><path d="M0 0" fill="white"/></mask>
<path fill-rule="evenodd" d="M1 1L2 2" fill="#00B37E"/>
<path d="M3 3" stroke="#00b37e" stroke-width="2"/>
</g>
<defs>
<clipPath id="clip0"><rect width="40" height="38" fill="white"/></clipPath>
</defs>
</svg>
`;
const svg = (inner) => `<svg viewBox="0 0 1 1" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-svgs-')));
const read = (file) => fs.readFileSync(path.join(tmp, file), 'utf8');
const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: tmp, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
};

try {
  const svgs = {
    logo: LOGO,
    flag: svg('<path d="M0" fill="#FF0000"/><path d="M1" fill="#00FF00"/>'),
    gradient: svg('<path d="M0" fill="url(#g)"/><defs><linearGradient id="g"><stop stop-color="#111111"/></linearGradient></defs>'),
    script: svg('<script>alert(1)</script>'),
    handler: svg('<path onload="x()" d="M0"/>'),
    expression: svg('<title>{process.env.SECRET}</title>'),
    page: '<html></html>',
  };
  fs.mkdirSync(path.join(tmp, '.specs', 'home.svgs'), { recursive: true });
  for (const [name, text] of Object.entries(svgs)) fs.writeFileSync(path.join(tmp, '.specs', 'home.svgs', `${name}.svg`), text);
  fs.writeFileSync(path.join(tmp, 'outside.svg'), LOGO);
  fs.writeFileSync(path.join(tmp, '.specs', 'home.json'), JSON.stringify({
    name: 'Home', type: 'FRAME',
    children: [...Object.keys(svgs).map((n) => ({ name: n, type: 'VECTOR', svg: `home.svgs/${n}.svg` })),
      { name: 'x', type: 'VECTOR', svg: '../outside.svg' }, { name: 'y', type: 'VECTOR', svg: 'home.svgs/gone.svg' }],
  }));

  test('writes a typed React component that follows the text color, and never prints the SVG', () => {
    const { status, out } = run('home', 'logo=src/icons/Logo.tsx');
    assert.strictEqual(status, 0, out);
    assert.match(out, /^✔ src\/icons\/Logo\.tsx \(import \{ Logo \}, \d\.\d KB, currentColor, was #00b37e\)\nImport these as components, never through <img>/);
    assert.ok(!out.includes('<path') && !out.includes('<use'));
    assert.strictEqual(read('src/icons/Logo.tsx'), `import type { SVGProps } from 'react';

export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="40" height="38" viewBox="0 0 40 38" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
    <g clipPath="url(#clip0)">
    <mask id="m" style={{ "maskType": "luminance" }} maskUnits="userSpaceOnUse"><path d="M0 0" fill="white"/></mask>
    <path fillRule="evenodd" d="M1 1L2 2" fill="currentColor"/>
    <path d="M3 3" stroke="currentColor" strokeWidth="2"/>
    </g>
    <defs>
    <clipPath id="clip0"><rect width="40" height="38" fill="white"/></clipPath>
    </defs>
    </svg>
  );
}
`);
  });

  test('keeps the colors of a logo with several, and of gradients', () => {
    const { out } = run('home', 'flag=Flag.jsx', 'gradient=Gradient.jsx');
    assert.strictEqual(out.match(/keeps its own colors/g).length, 2);
    assert.match(read('Flag.jsx'), /^export function Flag\(props\) \{[^]*#FF0000[^]*#00FF00/);
    assert.match(read('Gradient.jsx'), /stopColor="#111111"/);
  });

  test('writes Vue, Svelte, Astro and plain SVG files', () => {
    const { out } = run('home', 'logo=Logo.vue', 'logo=Logo.svelte', 'logo=Logo.astro', 'logo=my logo.svg');
    assert.match(out, /Logo\.vue \(import Logo, [^]*my logo\.svg \(\d[^]*<use href=/);
    assert.match(read('Logo.vue'), /^<template>\n<svg [^>]*>[^]*clip-path=[^]*<\/svg>\n<\/template>\n$/);
    assert.match(read('Logo.svelte'), /^<svg [^>]*\{\.\.\.\$\$restProps\}>/);
    assert.match(read('Logo.astro'), /^<svg [^>]*\{\.\.\.Astro\.props\}>/);
    assert.match(read('my logo.svg'), /^<svg [^>]* id="my-logo">/);
  });

  test('refuses scripts, handlers, template expressions and anything that is not an SVG', () => {
    for (const name of ['script', 'handler', 'expression', 'page']) {
      const { status, out } = run('home', 'logo=Ok.tsx', `${name}=Bad.tsx`);
      assert.strictEqual(status, 1, name);
      assert.match(out, new RegExp(`Could not save "${name}"`));
      assert.ok(!fs.existsSync(path.join(tmp, 'Ok.tsx')), 'one bad SVG saves nothing');
    }
  });

  test('never overwrites a file, and rejects unusable targets', () => {
    fs.writeFileSync(path.join(tmp, 'Mine.tsx'), 'mine');
    assert.match(run('home', 'logo=Mine.tsx').out, /already exists/);
    assert.strictEqual(read('Mine.tsx'), 'mine');
    assert.match(run('home', 'logo=Logo.png').out, /Use one of/);
    assert.match(run('home', 'logo=my-logo.tsx').out, /must be like "Logo\.tsx"/);
    assert.match(run('home', 'logo=A.tsx', 'flag=a.tsx').out, /must be like|same target/);
    assert.match(run('home', 'logo=B.tsx', 'flag=./B.tsx').out, /same target file/);
    assert.match(run('home', 'logo').out, /Expected/);
    assert.match(run('home').out, /Name at least one/);
  });

  test('refuses a .svg where the project would load it as an image', () => {
    const inProject = (packages) => {
      fs.mkdirSync(path.join(tmp, 'app'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'app', 'package.json'), JSON.stringify({ devDependencies: Object.fromEntries(packages.map((p) => [p, '1'])) }));
      fs.rmSync(path.join(tmp, 'app', 'src'), { recursive: true, force: true });
      return run('home', 'logo=app/src/logo.svg').out;
    };
    assert.match(inProject(['react', 'typescript', 'vite']), /nothing was saved\. Use a component file, such as "Logo\.tsx"/);
    assert.match(inProject(['react']), /"Logo\.jsx"/);
    assert.match(inProject(['vue']), /"Logo\.vue"/);
    for (const packages of [['react', 'vite-plugin-svgr'], ['react', 'astro'], ['@angular/core'], []]) assert.match(inProject(packages), /^✔ /, packages.join());
    fs.writeFileSync(path.join(tmp, 'app', 'package.json'), 'not json');
    assert.match(run('home', 'logo=app/other.svg').out, /^✔ /);
  });

  test('reports SVGs that are missing, and never reads outside the spec folder', () => {
    for (const name of ['nope', 'gone', 'outside']) {
      const { status, out } = run('home', `${name}=New.tsx`);
      assert.strictEqual(status, 1);
      assert.match(out, /has no SVG file next to home\.json/);
    }
  });

  test('the tree only offers SVGs that exist', () => {
    const tree = spawnSync(process.execPath, [path.join(__dirname, 'inspect_spec.js'), 'home'], { cwd: tmp, encoding: 'utf8' }).stdout;
    assert.match(tree, /VECTOR logo \| svg logo\n/);
    assert.match(tree, /VECTOR y(\n|$)/);
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nResults: ${passed}/${passed} SVG saver tests passed.\n`);
