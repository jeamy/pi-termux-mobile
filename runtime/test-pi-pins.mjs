// The in-app pi update follows package.json's exact pins, every Earendil package, never npm's latest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { earendilPins, installedVersion, pinDrift, pinInstallArgs, readEarendilPins } from './pi-pins.mjs';

const root = new URL('.', import.meta.url).pathname;

test('the runtime pins every Earendil package to one exact version, pi-schema included', () => {
  const pins = readEarendilPins(root);
  const names = pins.map(([name]) => name);
  for (const name of ['@earendil-works/chord', '@earendil-works/pi-ai', '@earendil-works/pi-coding-agent',
    '@earendil-works/pi-durable', '@earendil-works/pi-schema']) assert.ok(names.includes(name), name);
  assert.equal(new Set(pins.map(([, version]) => version)).size, 1, 'one pi version for all packages');
});

test('node_modules holds the pinned versions, so the update shows nothing to do', () => {
  assert.deepEqual(pinDrift(readEarendilPins(root), (name) => installedVersion(root, name)), []);
});

test('a range or tag is refused, as is a package.json without Earendil packages', () => {
  assert.throws(() => earendilPins({ dependencies: { '@earendil-works/pi-ai': '^1.10.0' } }), /exact version/);
  assert.throws(() => earendilPins({ dependencies: { '@earendil-works/pi-ai': 'latest' } }), /exact version/);
  assert.throws(() => earendilPins({ dependencies: { ws: '8.0.0' } }), /no @earendil-works/);
});

test('drift lists what differs or is missing; the install names the pins and saves nothing', () => {
  const pins = [['@earendil-works/pi-ai', '1.10.0'], ['@earendil-works/pi-schema', '1.10.0']];
  const installed = { '@earendil-works/pi-ai': '1.10.0', '@earendil-works/pi-schema': '1.5.2' };
  assert.deepEqual(pinDrift(pins, (name) => installed[name] ?? null),
    [{ name: '@earendil-works/pi-schema', installed: '1.5.2', pinned: '1.10.0' }]);
  assert.deepEqual(pinDrift(pins, () => null).map(({ name }) => name), pins.map(([name]) => name));
  const args = pinInstallArgs(pins);
  assert.deepEqual(args.slice(0, 3), ['install', '@earendil-works/pi-ai@1.10.0', '@earendil-works/pi-schema@1.10.0']);
  assert.ok(args.includes('--no-save') && args.includes('--no-package-lock') && args.includes('--ignore-scripts'));
  assert.ok(!args.some((a) => a.endsWith('@latest')));
});

test('the bridge installs only through the pins', () => {
  const server = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
  assert.ok(!server.includes('@latest`'), 'no install of npm latest in the update');
  assert.match(server, /pinInstallArgs\(pins\)/);
});
