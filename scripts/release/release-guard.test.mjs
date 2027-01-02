// What a release run may and may not do. Nothing here reaches GitHub or npm.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PACKAGE, admit, compareVersions, identify, judgeCi, main, nextVersion, parseVersion, provenanceCommit, reader, releaseNotes } from './release-guard.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
/** A workflow without its comment lines. */
const workflow = (name) => readFileSync(path.join(ROOT, '.github/workflows', name), 'utf8').replace(/^\s*#.*\n/gm, '');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const pkg = { name: PACKAGE, version: '0.2.0' };
const MAIN = 'refs/heads/main';

const dispatch = (over = {}) => identify({ event: 'workflow_dispatch', ref: MAIN, githubSha: A, headSha: A, inputVersion: '0.2.0', inputSha: A, pkg, ...over });
const run = (over = {}) => ({ id: 1, head_sha: A, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', html_url: 'url', ...over });
const world = (over = {}) => ({ mainSha: A, onMain: true, ciRuns: [run()], tagSha: null, published: null, distTags: { latest: '0.1.4' }, ...over });

// ── Arguments ──

test('the arguments keep the meaning that l-make-release gave them', () => {
  const table = [
    ['0.2.0', '', '0.2.1'], ['0.2.0-next.2', '', '0.2.0'],
    ['0.2.0', 'patch', '0.2.1'], ['0.2.0-next.2', 'patch', '0.2.1'],
    ['0.2.1', 'minor', '0.3.0'], ['0.2.0-next.2', 'minor', '0.3.0'],
    ['0.2.0-next.2', 'stable', '0.2.0'],
    ['0.2.0', 'next', '0.3.0-next.1'], ['0.3.0-next.1', 'next', '0.3.0-next.2'],
    ['0.3.0', 'major', '1.0.0-next.1'], ['0.2.0-next.2', 'major', '1.0.0-next.1'],
  ];
  for (const [current, arg, expected] of table) assert.equal(nextVersion(current, arg), expected, `${current} ${arg}`);
  assert.throws(() => nextVersion('0.2.0', 'stable'), /already stable/);
  assert.throws(() => nextVersion('0.2.0', 'mayor'), /unknown argument/);
  assert.throws(() => nextVersion('0.2.0-rc.1', 'next'), /cannot continue/);
});

test('versions have one strict form and order', () => {
  for (const bad of ['v0.2.0', '0.2', '01.2.0', '0.2.0-alpha.1', '0.2.0-next', '0.2.0+1', '0.2.0\n', '', undefined]) assert.throws(() => parseVersion(bad), /is not X\.Y\.Z/);
  const order = ['0.1.9', '0.1.10', '0.2.0-beta.3', '0.2.0-next.2', '0.2.0-next.10', '0.2.0', '1.0.0-next.1'];
  assert.deepEqual([...order].reverse().sort(compareVersions), order);
});

// ── Dispatch ref and verified commit ──

test('a dispatch is for the verified commit, not for whatever the ref points at', () => {
  assert.deepEqual(dispatch(), { version: '0.2.0', sha: A, distTag: 'latest', tagRef: false });
  assert.throws(() => dispatch({ inputSha: B }), /refs\/heads\/main was at a+ .* but b+ is the commit that was verified/);
  assert.throws(() => dispatch({ githubSha: B, headSha: B }), /Verify the newer commit/);
  assert.throws(() => dispatch({ headSha: B }), /the checkout is at b+/);
  assert.throws(() => dispatch({ inputSha: '' }), /needs both inputs/);
  assert.throws(() => dispatch({ inputVersion: '' }), /needs both inputs/);
  assert.throws(() => dispatch({ inputSha: A.slice(0, 12) }), /not a full 40-character/);
});

test('a release starts on main or on its own tag only', () => {
  for (const ref of ['refs/heads/develop', 'refs/heads/release/v0.2.0', 'refs/tags/v0.1.9']) assert.throws(() => dispatch({ ref }), /dispatched on main, or on its own tag/);
  assert.equal(dispatch({ ref: 'refs/tags/v0.2.0' }).tagRef, true);
});

test('only a version tag releases by push', () => {
  const push = (ref, over) => identify({ event: 'push', ref, githubSha: A, headSha: A, pkg, ...over });
  assert.equal(push('refs/tags/v0.2.0').version, '0.2.0');
  for (const ref of ['refs/heads/develop', MAIN, 'refs/tags/release']) assert.throws(() => push(ref), /never releases/);
  assert.throws(() => push('refs/tags/v0.2.1'), /does not match packages\/zit\/package\.json/);
  assert.throws(() => push('refs/tags/vnext'), /is not X\.Y\.Z/);
  assert.throws(() => push('refs/tags/v0.2.0', { event: 'schedule' }), /"schedule" never releases/);
});

test('the version and the package have to be ours', () => {
  assert.throws(() => dispatch({ inputVersion: '0.3.0' }), /0\.3\.0 does not match .* \(0\.2\.0\)/);
  assert.throws(() => dispatch({ pkg: { ...pkg, name: 'other' } }), /is other, not/);
  assert.equal(dispatch({ inputVersion: '0.2.0-next.1', pkg: { ...pkg, version: '0.2.0-next.1' } }).distTag, 'next');
});

test('a dry run needs no inputs, but wrong ones still stop it', () => {
  const dry = { dryRun: true, ref: 'refs/heads/topic', inputVersion: '', inputSha: '' };
  assert.equal(dispatch(dry).version, '0.2.0');
  assert.throws(() => dispatch({ ...dry, inputSha: B }), /is the commit that was verified/);
});

// ── Admission ──

test('a new release creates the tag and publishes', () => {
  assert.deepEqual(admit(dispatch(), world()), { createTag: true, publish: true });
});

test('a tag is never moved', () => {
  assert.throws(() => admit(dispatch(), world({ tagSha: B })), /tag v0\.2\.0 is on b+, not on a+\. A release tag is never moved/);
});

test('a version is never published twice', () => {
  const published = (commit) => world({ tagSha: A, published: { commit }, distTags: { latest: '0.2.0' } });
  assert.deepEqual(admit(dispatch(), published(A)), { createTag: false, publish: false }, 'only the GitHub Release is left');
  assert.throws(() => admit(dispatch(), published(B)), /built from b+, not from a+/);
  assert.throws(() => admit(dispatch(), published(null)), /built from an unknown commit/);
  assert.throws(() => admit(dispatch(), { ...published(A), tagSha: null }), /tag v0\.2\.0 does not exist/);
});

test('an interrupted release goes on at its tag although main has moved', () => {
  const release = dispatch({ ref: 'refs/tags/v0.2.0' });
  assert.deepEqual(admit(release, world({ mainSha: B, tagSha: A })), { createTag: false, publish: true });
  assert.throws(() => admit(dispatch(), world({ mainSha: B })), /main moved to b+/);
  assert.throws(() => admit(release, world()), /no longer exists/);
});

test('the commit has to be on main with its own green CI', () => {
  assert.throws(() => admit(dispatch(), world({ onMain: false })), /is not part of main/);
  assert.throws(() => admit(dispatch(), world({ ciRuns: [] })), /no push run on main/);
  for (const other of [{ head_sha: B }, { event: 'pull_request' }, { event: 'workflow_dispatch' }, { head_branch: 'develop' }]) assert.throws(() => judgeCi([run(other)], A), /no push run on main/);
  assert.throws(() => judgeCi([run(), run({ id: 2, conclusion: 'failure' })], A), /ended with failure/, 'the newest run decides');
  assert.throws(() => judgeCi([run({ conclusion: 'cancelled' })], A), /ended with cancelled/);
  assert.throws(() => judgeCi([run({ status: 'in_progress', conclusion: null })], A), /still in_progress/);
});

test('a dist-tag never goes back', () => {
  assert.throws(() => admit(dispatch(), world({ distTags: { latest: '0.3.0' } })), /not newer than 0\.3\.0, which "latest"/);
  const next = dispatch({ inputVersion: '0.2.0-next.2', pkg: { ...pkg, version: '0.2.0-next.2' } });
  assert.deepEqual(admit(next, world({ distTags: { latest: '0.1.4', next: '0.2.0-next.1' } })), { createTag: true, publish: true });
  assert.throws(() => admit(next, world({ distTags: { latest: '0.1.4', next: '0.2.0-next.2' } })), /"next" points at/);
  assert.throws(() => admit(next, world({ distTags: { latest: '0.2.0' } })), /"latest" points at/);
});

test('the changelog needs a section with text for the version', () => {
  const text = '# Changelog\n\n## 0.2.0\n\n### Fixed\n\n- x\n\n## 0.1.4\n\n## 0.1.3\n\n- y\n';
  assert.equal(releaseNotes(text, '0.2.0'), '### Fixed\n\n- x');
  assert.equal(releaseNotes(text, '0.1.3'), '- y');
  assert.throws(() => releaseNotes(text, '0.1.4'), /is empty/);
  assert.throws(() => releaseNotes(text, '0.2'), /has no "## 0\.2" section/);
});

// ── Reading the servers ──

const digest = Buffer.alloc(64, 7);
const integrity = `sha512-${digest.toString('base64')}`;
const attestation = ({ commit = A, repository = 'https://github.com/zudolab/zudo-image-tweaker', file = '.github/workflows/release.yml', version = '0.2.0' } = {}) => ({
  predicateType: 'https://slsa.dev/provenance/v1',
  bundle: { dsseEnvelope: { payload: Buffer.from(JSON.stringify({
    subject: [{ name: `pkg:npm/%40takazudo/zudo-image-tweaker@${version}`, digest: { sha512: digest.toString('hex') } }],
    predicate: { buildDefinition: { externalParameters: { workflow: { repository, path: file } }, resolvedDependencies: [{ digest: { gitCommit: commit } }] } },
  })).toString('base64') } },
});

test('provenance counts only for this repository, workflow, version and tarball', () => {
  const expected = { version: '0.2.0', integrity };
  assert.equal(provenanceCommit([{ predicateType: 'other' }, attestation()], expected), A);
  for (const wrong of [{ repository: 'https://github.com/x/y' }, { file: '.github/workflows/ci.yml' }, { version: '0.1.0' }]) assert.equal(provenanceCommit([attestation(wrong)], expected), null);
  assert.equal(provenanceCommit([attestation()], { ...expected, integrity: 'sha512-x' }), null);
  assert.equal(provenanceCommit(undefined, expected), null);
});

const notFound = () => Object.assign(new Error('gh'), { stderr: 'gh: Not Found (HTTP 404)' });
function servers({ tag = null, versions = {}, fail } = {}) {
  const gh = async (endpoint) => {
    const answer = (value) => ({ stdout: JSON.stringify(value) });
    if (fail && endpoint.includes(fail)) throw Object.assign(new Error('gh'), { stderr: 'HTTP 502' });
    if (endpoint.endsWith('/git/ref/heads/main')) return answer({ object: { sha: A } });
    if (endpoint.includes('/compare/')) return answer({ status: 'identical' });
    if (endpoint.includes('/ci.yml/runs')) return answer({ workflow_runs: [run()] });
    if (endpoint.includes('/git/ref/tags/')) { if (tag) return answer({ object: tag }); throw notFound(); }
    if (endpoint.includes('/git/tags/')) return answer({ object: { type: 'commit', sha: A } });
    throw notFound();
  };
  const json = async (url) => {
    if (fail && url.includes(fail)) throw new Error(`${url} answered 503`);
    return url.includes('/attestations/') ? { attestations: [attestation()] } : { versions, 'dist-tags': { latest: '0.1.4' } };
  };
  return reader({ gh, json });
}

test('"not found" is an answer, and every other failure stops the release', async () => {
  const release = { version: '0.2.0', sha: A };
  const state = await servers().state(release);
  assert.equal(state.tagSha, null);
  assert.equal(state.published, null);
  for (const fail of ['git/ref/tags', 'git/ref/heads', 'compare', 'ci.yml', 'registry.npmjs.org']) await assert.rejects(servers({ fail }).state(release), /cannot read|answered 503/, fail);
  const dist = { integrity, attestations: {} };
  await assert.rejects(servers({ versions: { '0.2.0': { dist } }, fail: 'attestations' }).state(release), /answered 503/);
  assert.deepEqual((await servers({ versions: { '0.2.0': { dist } } }).state(release)).published, { commit: A });
  assert.deepEqual((await servers({ versions: { '0.2.0': { dist: { integrity } } } }).state(release)).published, { commit: null });
});

test('an annotated tag counts as the commit that it names', async () => {
  assert.equal(await servers({ tag: { type: 'tag', sha: B } }).tagSha('0.2.0'), A);
  assert.equal(await servers({ tag: { type: 'commit', sha: B } }).tagSha('0.2.0'), B);
});

test('after a publish the commit and the dist-tag are checked, with patience for a slow registry', async () => {
  const verify = (answers) => {
    const lines = [];
    const npm = async () => (answers.length > 1 ? answers.shift() : answers[0]);
    return main(['verify-published', '0.2.0', A], { read: { npm }, log: (line) => lines.push(line), wait: async () => {} }).then(() => lines.join());
  };
  const good = { published: { commit: A }, distTags: { latest: '0.2.0' } };
  assert.match(await verify([{ published: null, distTags: { latest: '0.1.4' } }, { ...good, published: { commit: null } }, good]), /was built from a+/);
  await assert.rejects(verify([{ ...good, published: { commit: B } }]), /was built from b+, not from a+/);
  await assert.rejects(verify([{ ...good, distTags: { latest: '0.1.4' } }]), /"latest" still is 0\.1\.4/);
  await assert.rejects(verify([{ ...good, published: { commit: null } }]), /no usable provenance/);
});

test('the command hands the decision to the next steps, and a refusal writes nothing', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'release-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const version = JSON.parse(readFileSync(path.join(ROOT, 'packages/zit/package.json'), 'utf8')).version;
  const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: MAIN, GITHUB_SHA: head, INPUT_VERSION: version, INPUT_SHA: head, GITHUB_ENV: path.join(dir, 'env'), GITHUB_OUTPUT: path.join(dir, 'out') };
  const log = () => {};
  await main(['identify'], { env, log });
  assert.match(readFileSync(env.GITHUB_ENV, 'utf8'), new RegExp(`^RELEASE_VERSION=${version}\nRELEASE_SHA=${head}\nDIST_TAG=`));
  const state = async () => world({ mainSha: head, ciRuns: [run({ head_sha: head })], distTags: {} });
  await main(['admit'], { env, log, read: { state } });
  assert.match(readFileSync(env.GITHUB_ENV, 'utf8'), /\nCREATE_TAG=true\nPUBLISH=true\n$/);
  const before = readFileSync(env.GITHUB_ENV, 'utf8');
  await assert.rejects(main(['admit'], { env, log, read: { state: async () => ({ ...(await state()), tagSha: B }) } }), /never moved/);
  await assert.rejects(main(['identify'], { env: { ...env, INPUT_SHA: B }, log }), /is the commit that was verified/);
  assert.equal(readFileSync(env.GITHUB_ENV, 'utf8'), before);
});

// ── The workflows around it ──

const triggers = (name) => /^on:\n([\s\S]*?)^(?:permissions|concurrency|jobs|env):/m.exec(workflow(name))[1];

test('release.yml starts from a tag or by hand, and never from a branch', () => {
  const on = triggers('release.yml');
  assert.match(on, /^ {2}push:\n {4}tags:\n {6}- "v\*"\n {2}workflow_dispatch:\n/);
  assert.doesNotMatch(on, /branches|schedule|workflow_run|pull_request|workflow_call/);
});

test('release.yml admits before the build and again before its first write', () => {
  const text = workflow('release.yml');
  const at = (part, from = 0) => { const index = text.indexOf(part, from); assert.ok(index >= 0, part); return index; };
  const first = at('release-guard.mjs admit\n');
  const second = at('release-guard.mjs admit\n', first + 1);
  const order = [at('release-guard.mjs identify\n'), first, at('run: pnpm install --frozen-lockfile'), second, at('git/refs" -f ref='), at('npm publish --provenance --access public --tag "$DIST_TAG"\n'), at('gh release create "$TAG"')];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  for (const step of ['Create release tag', 'Publish to npm (OIDC trusted publishing)']) assert.match(text, new RegExp(`name: ${step.replace(/[()]/g, '\\$&')}\n\\s+if: \\$\\{\\{ inputs\\.dry_run != true && env\\.(CREATE_TAG|PUBLISH) == 'true' \\}\\}`));
  assert.match(text, /-f sha="\$RELEASE_SHA"/);
  assert.match(text, /id-token: write/);
  assert.doesNotMatch(text, /secrets\.|registry-url:|cache: pnpm|--force|-X (PATCH|DELETE)/);
});

test('nothing else publishes, and develop is only checked', () => {
  for (const name of ['ci.yml', 'main-deploy.yml', 'registry-drift.yml']) assert.doesNotMatch(workflow(name), /npm publish|id-token:|contents: write/, name);
  assert.match(triggers('ci.yml'), /push:\n {4}branches:\n {6}- main\n {6}- develop\n {2}pull_request:\n {4}branches:\n {6}- main\n {6}- develop\n/);
  assert.match(triggers('main-deploy.yml'), /^ {2}push:\n {4}branches:\n {6}- main\n {4}paths:/);
  assert.doesNotMatch(triggers('main-deploy.yml'), /develop|workflow_dispatch/);
  assert.match(workflow('registry-drift.yml'), /\n {10}ref: main\n/);
});

test('each pushed commit keeps its own CI run', () => {
  const text = workflow('ci.yml');
  assert.match(text, /group: .*github\.event_name == 'pull_request' && github\.ref \|\| github\.sha/);
  assert.match(text, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});
