/** Rewrite the service worker's shell list with the built files, so a first visit is enough to go offline. */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? 'dist-site';
const files = ['index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const assets = fs.existsSync(path.join(dir, 'assets')) ? fs.readdirSync(path.join(dir, 'assets')).map((name) => `assets/${name}`) : [];
const shell = ['./', ...files.map((name) => `./${name}`), ...assets.map((name) => `./${name}`)];

const swPath = path.join(dir, 'sw.js');
const source = fs.readFileSync(swPath, 'utf8');
const version = Date.now().toString(36);
const next = source
  .replace(/const CACHE = '[^']*';/, `const CACHE = 'leanzr-shell-${version}';`)
  .replace(/const SHELL = \[[^\]]*\];/, `const SHELL = ${JSON.stringify(shell)};`);
fs.writeFileSync(swPath, next);
console.log(`precache ${shell.length} files in ${swPath}`);
