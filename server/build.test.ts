/**
 * What the image ships. A demo build is a localStorage app with no API behind it, and it looks
 * completely normal until someone notices nothing is saved, so the build path is asserted here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the production site build is the real app, not the demo', () => {
  const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
  assert.ok(scripts.site, 'there is a site script');
  assert.doesNotMatch(scripts.site, /VITE_DEMO/, 'the production build must not be built in demo mode');
  assert.match(scripts.demo, /VITE_DEMO/, 'the single-file demo keeps its own script');
});

test('the image builds the production site and serves it', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /npm run site/, 'the image builds the production bundle');
  assert.doesNotMatch(dockerfile, /npm run demo/, 'the image never ships the demo bundle');
  assert.match(dockerfile, /SITE_DIR=\/app\/dist-site/, 'the API serves that bundle');
});

test('the container runs as a normal user and does not reach the network at start-up', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /^USER node$/m, 'the server runs unprivileged');
  assert.doesNotMatch(dockerfile, /CMD \["npx"/, 'npx would resolve a package at start-up');
  assert.match(dockerfile, /CMD \["node_modules\/\.bin\/tsx"/);
});

test('compose refuses to start without a real session secret and never seeds on boot', () => {
  const compose = read('docker-compose.yml');
  assert.doesNotMatch(compose, /JWT_SECRET:-/, 'no default session secret');
  assert.match(compose, /JWT_SECRET: \$\{JWT_SECRET:\?/, 'compose stops and says what is missing');
  assert.doesNotMatch(compose, /server\/seed\.ts/, 'the demo seed is not part of a normal boot');
  assert.match(compose, /server\/migrate\.ts/, 'the schema is applied on boot');
});
