'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const ignored = new Set(['node_modules', '.git', 'coverage', 'dist', 'build']);
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignored.has(entry.name)) walk(path.join(dir, entry.name));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(path.join(dir, entry.name));
    }
  }
}
walk(root);
let failed = false;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed = true;
    process.stderr.write(`FAIL: ${path.relative(root, file)}\n${result.stderr || result.stdout}`);
  }
}
const htmlPath = path.join(root, 'public', 'index.html');
if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  let inlineChecked = 0;
  for (const [, attributes, code] of blocks) {
    if (!code.trim() || /\bsrc\s*=/.test(attributes)) continue;
    const result = spawnSync(process.execPath, ['--check', '-'], { input: code, encoding: 'utf8' });
    inlineChecked += 1;
    if (result.status !== 0) {
      failed = true;
      process.stderr.write(`FAIL: inline script ${inlineChecked} in public/index.html\n${result.stderr || result.stdout}`);
    }
  }
  if (!failed) console.log(`PASS: ${inlineChecked} inline frontend script blocks checked.`);
}
if (failed) process.exit(1);
console.log(`PASS: JavaScript syntax checked in ${files.length} files.`);
