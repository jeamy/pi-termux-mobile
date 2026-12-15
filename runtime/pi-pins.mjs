// The Earendil packages of this runtime and the exact versions package.json pins them to.
// The in-app pi update installs these versions, never npm's latest: the packages pin each
// other exactly and phi-spaces.mjs is built against the same version, so a newer one
// would run untested and migrate the harness database one way (docs: README "pi update").
import { readFileSync } from 'node:fs';
import path from 'node:path';

const SCOPE = '@earendil-works/';
const EXACT = /^\d+\.\d+\.\d+$/;

/** The pinned Earendil dependencies of a package.json object, as [name, version] pairs. */
export function earendilPins(pkg) {
  const pins = Object.entries(pkg?.dependencies ?? {}).filter(([name]) => name.startsWith(SCOPE));
  if (!pins.length) throw new Error('package.json names no @earendil-works dependency');
  for (const [name, version] of pins) {
    if (!EXACT.test(String(version))) throw new Error(`${name} is not pinned to an exact version: ${version}`);
  }
  return pins;
}

export function readEarendilPins(root) {
  return earendilPins(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')));
}

export function installedVersion(root, name) {
  try { return JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version ?? null; }
  catch { return null; }
}

/** What differs between node_modules and the pins: [{ name, installed, pinned }], empty when all match. */
export function pinDrift(pins, installedOf) {
  return pins
    .map(([name, pinned]) => ({ name, installed: installedOf(name), pinned }))
    .filter(({ installed, pinned }) => installed !== pinned);
}

/** The npm install arguments that bring node_modules to the pins without touching package.json or a lockfile. */
export function pinInstallArgs(pins) {
  return ['install', ...pins.map(([name, version]) => `${name}@${version}`),
    '--no-save', '--no-package-lock', '--no-fund', '--no-audit', '--ignore-scripts'];
}
