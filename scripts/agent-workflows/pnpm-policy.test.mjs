// The supply-chain settings of both pnpm-workspace.yaml files, judged by the pinned pnpm itself against a registry on localhost.
// Nothing is downloaded: every case only resolves a lockfile in a temporary project.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

const read = (file) => readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');
const SETTINGS = { '.': read('pnpm-workspace.yaml'), doc: read('doc/pnpm-workspace.yaml') };
const PACKAGE_MANAGER = JSON.parse(read('package.json')).packageManager;
const HOUR = 3_600_000;
const INTEGRITY = `sha512-${Buffer.alloc(64).toString('base64')}`;

/** The block of one top-level key, as it is in the real file. */
const block = (root, key) => new RegExp(`^${key}:.*\\n(?:[ #].*\\n)*`, 'm').exec(SETTINGS[root])?.[0];

// Version -> age in hours and whether it was published with provenance. Losing provenance is a trust downgrade.
const old = { hours: 900, trusted: true };
const FRESH = { '1.0.0': old, '1.1.0': { hours: 1, trusted: true } };
const REGISTRY = {
  '@takazudo/fresh': FRESH, '@takazudo-x/fresh': FRESH, 'fresh': FRESH,
  '@takazudo/with-peer': { '1.0.0': old, '1.1.0': { hours: 1, trusted: true, peerDependencies: { fresh: '^1.0.0' } } },
  'undici-types': { '6.20.0': old, '6.21.0': { hours: 90, trusted: false }, '6.22.0': { hours: 80, trusted: false } },
};

let server;
let origin;
let scratch;
before(async () => {
  scratch = mkdtempSync(path.join(os.tmpdir(), 'pnpm-policy-'));
  server = createServer((request, response) => {
    const name = decodeURIComponent(request.url.slice(1));
    const versions = REGISTRY[name];
    if (!versions) return response.writeHead(404).end('{}');
    const at = ({ hours }) => new Date(Date.now() - hours * HOUR).toISOString();
    const time = Object.fromEntries(Object.entries(versions).map(([version, info]) => [version, at(info)]));
    response.setHeader('content-type', 'application/json');
    return response.end(JSON.stringify({
      name,
      'dist-tags': { latest: Object.keys(versions).at(-1) },
      time,
      modified: Object.values(time).at(-1),
      versions: Object.fromEntries(Object.entries(versions).map(([version, { trusted, peerDependencies }]) => [version, {
        name, version, peerDependencies,
        dist: {
          tarball: `${origin}/${name}/-/${version}.tgz`, integrity: INTEGRITY,
          ...(trusted ? { attestations: { url: `${origin}/a`, provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } } : {}),
        },
      }])),
    }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

let count = 0;
/** Resolve one dependency. The trust policy is off in the repository, so a case that needs it turns it on here. */
async function resolve(root, key, spec, { trust = false, extra } = {}) {
  const dir = path.join(scratch, String(count += 1));
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'case', private: true, packageManager: PACKAGE_MANAGER, dependencies: { [key]: spec, ...extra } }));
  writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), [
    block(root, 'minimumReleaseAge'), block(root, 'minimumReleaseAgeExclude'), block(root, 'trustPolicyExclude') ?? '',
    trust ? 'trustPolicy: no-downgrade\n' : '', 'pmOnFail: ignore\n', `storeDir: ${dir}/store\ncacheDir: ${dir}/cache\nregistry: ${origin}/\n`,
  ].join(''));
  writeFileSync(path.join(dir, '.npmrc'), `registry=${origin}/\n`);
  const env = { ...process.env, CI: 'true', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  const pnpm = (...args) => new Promise((done) => {
    execFile('pnpm', ['install', '--ignore-scripts', ...args], { cwd: dir, env, timeout: 60_000 }, (error, stdout, stderr) => done({ code: error ? error.code ?? 1 : 0, out: stdout + stderr }));
  });
  const { code, out } = await pnpm('--lockfile-only');
  if (code !== 0) return { error: out };
  const lock = readFileSync(path.join(dir, 'pnpm-lock.yaml'), 'utf8');
  const version = new RegExp(`^ {6}'?${key}'?:\\n {8}specifier: .*\\n {8}version: (.*)$`, 'm').exec(lock)[1].replace(/^'?(?:npm:)?(?:@?[^@(]+@)?([^']*)'?$/, '$1');
  return { version, ...(extra && { frozen: (await pnpm('--lockfile-only', '--frozen-lockfile')).code }) };
}

describe('pnpm settings', { concurrency: 4 }, () => {
  for (const root of Object.keys(SETTINGS)) {
    test(`${root}: our own packages do not wait, as a plain dependency and as an alias`, async () => {
      assert.deepEqual(await resolve(root, '@takazudo/fresh', '^1.0.0'), { version: '1.1.0' });
      assert.deepEqual(await resolve(root, '@takazudo/fresh', '1.1.0'), { version: '1.1.0' });
      assert.deepEqual(await resolve(root, 'other-name', 'npm:@takazudo/fresh@1.1.0'), { version: '1.1.0' });
    });

    test(`${root}: other packages wait 24 hours, also from a similar scope or behind our name`, async () => {
      for (const [key, spec] of [['fresh', ''], ['@takazudo-x/fresh', ''], ['@takazudo/other-name', 'npm:fresh@']]) {
        assert.deepEqual(await resolve(root, key, `${spec}^1.0.0`), { version: '1.0.0' }, key);
        assert.match((await resolve(root, key, `${spec}1.1.0`)).error, /MINIMUM_RELEASE_AGE|NO_MATURE/, key);
      }
    });

    test(`${root}: a committed lockfile with a fresh peer-nested package of ours installs frozen`, async () => {
      const lock = await resolve(root, '@takazudo/with-peer', '^1.0.0', { extra: { fresh: '1.0.0' } });
      assert.equal(lock.version, '1.1.0(fresh@1.0.0)');
      assert.equal(lock.frozen, 0);
    });
  }

  test('the trust exception of doc/ is for one version of undici-types', async () => {
    assert.deepEqual(await resolve('doc', 'undici-types', '6.21.0', { trust: true }), { version: '6.21.0' });
    assert.match((await resolve('doc', 'undici-types', '6.22.0', { trust: true })).error, /trust downgrade/);
  });
});
