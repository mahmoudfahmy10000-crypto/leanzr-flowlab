/** Copy the MediaPipe wasm runtime out of node_modules into public/wasm.
 *
 * The pose model is committed (public/models) because nothing else supplies it. The wasm runtime is
 * 15 MB of build machinery that already arrives with the npm package, so it is copied at build time
 * instead of being stored in git a second time. Runtime stays self-hosted either way: the browser
 * fetches it from our own origin, never from a third-party CDN.
 */
import fs from 'node:fs';
import path from 'node:path';

const from = 'node_modules/@mediapipe/tasks-vision/wasm';
const to = 'public/wasm';
const wanted = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

if (!fs.existsSync(from)) {
  console.error(`sync-vision-assets: ${from} is missing; run npm install`);
  process.exit(1);
}
fs.mkdirSync(to, { recursive: true });
let total = 0;
for (const name of wanted) {
  const source = path.join(from, name);
  const target = path.join(to, name);
  fs.copyFileSync(source, target);
  const size = fs.statSync(target).size;
  total += size;
  console.log(`copied ${name} (${(size / 1024 / 1024).toFixed(1)} MB)`);
}
console.log(`vision wasm ready in ${to}: ${(total / 1024 / 1024).toFixed(1)} MB`);
