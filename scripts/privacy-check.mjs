#!/usr/bin/env node
// Fails if anything in this repo could send data off the computer: network modules,
// fetch/XHR/WebSocket/beacon calls, remote URLs in the page, or a missing lockdown policy.
// Run: node scripts/privacy-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const scripts = fs.readdirSync(path.join(ROOT, 'scripts')).filter(f => f.endsWith('.mjs') && f !== 'privacy-check.mjs');
const BANNED_IMPORTS = /from\s+['"](node:)?(http|https|http2|net|tls|dgram|dns)['"]|require\(\s*['"](node:)?(http|https|http2|net|tls|dgram|dns)['"]\s*\)/;
const BANNED_CALLS = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/;
for (const f of scripts) {
  const src = read(path.join('scripts', f));
  if (BANNED_IMPORTS.test(src)) problems.push(`scripts/${f} imports a network module`);
  if (BANNED_CALLS.test(src)) problems.push(`scripts/${f} makes a network call`);
}

const tpl = read('assets/template.html');
if (BANNED_CALLS.test(tpl)) problems.push('assets/template.html makes a network call');
const urls = (tpl.match(/https?:\/\/[^\s"'`)<>]+/g) || []).filter(u => !u.startsWith('http://www.w3.org/'));
for (const u of new Set(urls)) problems.push(`assets/template.html references a remote URL: ${u}`);
if (!/http-equiv="Content-Security-Policy"[^>]*connect-src 'none'/.test(tpl)) problems.push("assets/template.html is missing the Content-Security-Policy with connect-src 'none'");
if (!/default-src 'none'/.test(tpl)) problems.push("assets/template.html CSP must start from default-src 'none'");

for (const svg of fs.readdirSync(path.join(ROOT, 'assets')).filter(f => f.endsWith('.svg'))) {
  const src = read(path.join('assets', svg));
  if (/<script|\son[a-z]+=|href="https?:/i.test(src)) problems.push(`assets/${svg} contains script or a remote link`);
}

if (problems.length) {
  console.error('Privacy check failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log(`Privacy check passed: ${scripts.length} scripts and the page make no network calls, and the page is locked to local content.`);
