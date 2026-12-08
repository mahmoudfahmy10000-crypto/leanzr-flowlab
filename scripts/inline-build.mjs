/** Fold a Vite build into one HTML file so it can be opened from a link. */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? 'dist-demo';
const htmlPath = path.join(dir, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

// Function replacements: a string replacement would expand $& and $` inside the bundle.
const cssHref = html.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/);
if (cssHref) {
  const css = fs.readFileSync(path.join(dir, cssHref[1].replace(/^\//, '')), 'utf8');
  html = html.replace(cssHref[0], () => `<style>${css}</style>`);
}
const scriptSrc = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
if (scriptSrc) {
  const js = fs.readFileSync(path.join(dir, scriptSrc[1].replace(/^\//, '')), 'utf8');
  html = html.replace(scriptSrc[0], () => `<script type="module">${js}</script>`);
}
html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/g, '');
html = html.replace('<html lang="en">', '<html lang="ar" dir="rtl">');
html = html.replace(/<title>.*<\/title>/, '<title>لينزر فلولاب — موازنة الخط</title>');

const out = path.join(dir, 'leanzr-demo.html');
fs.writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} kB), external refs: ${(html.match(/\/assets\//g) ?? []).length}`);
