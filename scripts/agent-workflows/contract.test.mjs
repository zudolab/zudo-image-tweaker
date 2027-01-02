// What the shared skills, their entries and the dependency resolver promise. Nothing here reaches GitHub or npm.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LEGACY_ENTRIES, SHARED_SKILLS, check, generatedEntries, instructionScopes } from './check.mjs';
import { apply, choose, compareAudits, compareBaselines, editManifest, findSemver, inventory, main as resolveBumps, plan, readAudit, skipsReleaseAge } from './resolve-bumps.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

function scratch(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agent-workflows-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
/** Every file below a directory with its text. */
const filesOf = (root) => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort().map((file) => [path.relative(root, file), readFileSync(file, 'utf8')]));

// ── Instructions and generated entries ──

/** The instruction files and skills of this repository, without the rest. */
function copyOfInstructions(t) {
  const root = scratch(t);
  for (const scope of instructionScopes(ROOT)) {
    for (const file of ['AGENTS.md', 'CLAUDE.md']) put(root, path.join(scope, file), read(path.join(scope, file)));
  }
  for (const name of SHARED_SKILLS) cpSync(path.join(ROOT, '.agents/skills', name), path.join(root, '.agents/skills', name), { recursive: true });
  assert.deepEqual(check(root, { write: true }), []);
  return root;
}

test('the docs site publishes each shared text that a Claude page only points to, and redeploys with it', () => {
  const config = read('doc/zfb.config.ts');
  const listed = config.match(/include: (\["AGENTS\.md".*?\])/)?.[1];
  assert.deepEqual(JSON.parse(listed ?? '[]'), instructionScopes(ROOT).map((scope) => path.posix.join(scope, 'AGENTS.md')));
  assert.match(config, /root: "\.\.\/\.agents\/skills", include: \["\*\/SKILL\.md"\]/);
  for (const scope of instructionScopes(ROOT)) assert.ok(read(path.posix.join(scope, 'CLAUDE.md')).includes('[`AGENTS.md`](AGENTS.md)'), scope);
  const paths = read('.github/workflows/main-deploy.yml').match(/\n {4}paths:\n((?: {6}- .*\n)+)/)[1];
  for (const source of ['doc/**', 'CLAUDE.md', '.claude/**', 'AGENTS.md', '.agents/**']) assert.ok(paths.includes(`- '${source}'`), source);
});

test('this repository is in step, and writing twice gives the same files', (t) => {
  assert.deepEqual(check(ROOT), []);
  assert.deepEqual(instructionScopes(ROOT), ['', 'doc']);
  const root = copyOfInstructions(t);
  const first = filesOf(root);
  assert.deepEqual(check(root, { write: true }), []);
  assert.deepEqual(filesOf(root), first);
  for (const [file, text] of generatedEntries(ROOT)) {
    assert.equal(read(file), text, file);
    assert.equal(first[file], text, file);
  }
});

test('the older name leads to l-release with every argument', () => {
  const entries = new Map(generatedEntries(ROOT));
  assert.deepEqual(LEGACY_ENTRIES, { 'l-make-release': 'l-release' });
  assert.equal(entries.size, 12);
  for (const client of ['.claude', '.grok']) {
    const text = entries.get(`${client}/skills/l-make-release/SKILL.md`);
    assert.match(text, /^---\nname: l-make-release\n/);
    assert.match(text, /Read `\.agents\/skills\/l-release\/SKILL\.md`/);
    assert.match(text, /Pass all arguments on unchanged and in order, including `\$ARGUMENTS`/);
  }
});

for (const [name, change, expected] of [
  ['an edited entry', (root) => put(root, '.claude/skills/l-release/SKILL.md', 'x'), /l-release\/SKILL\.md is out of date/],
  ['a second registration', (root) => put(root, '.codex/skills/l-release/SKILL.md', '---\nname: l-release\n---\n'), /\.codex\/skills\/l-release\/SKILL\.md registers/],
  ['a name taken by another folder', (root) => put(root, '.claude/skills/other/SKILL.md', '---\ndescription: y\nname: "l-zudo-bump"\n---\n'), /other\/SKILL\.md registers l-zudo-bump/],
  ['a linked skills folder', (root) => symlinkSync('../.agents', path.join(root, '.codex')), /\.codex must not be a symlink/],
  ['instructions written into CLAUDE.md', (root) => put(root, 'src/CLAUDE.md', '# src\n'), /src\/CLAUDE\.md must be a regular file whose first line/],
  ['a directory without AGENTS.md', (root) => put(root, 'extra/CLAUDE.md', '@AGENTS.md\n'), /extra\/AGENTS\.md must be a regular file/],
  ['a directory that the index does not name', (root) => { put(root, 'extra/AGENTS.md', '# x\n'); put(root, 'extra/CLAUDE.md', '@AGENTS.md\n'); }, /AGENTS\.md does not name extra\/AGENTS\.md/],
]) {
  test(`check refuses ${name}`, (t) => {
    const root = copyOfInstructions(t);
    change(root);
    assert.match(check(root).join('\n'), expected);
  });
}

// ── What the skills tell an agent to run ──

const commands = (name) => [...read(`.agents/skills/${name}/SKILL.md`).matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]).join('\n');

test('no skill publishes or moves a tag by itself', () => {
  for (const name of SHARED_SKILLS) assert.doesNotMatch(commands(name), /npm publish|git push|git tag|--force|dist-tag (add|rm)|gh release create/, name);
  for (const name of ['l-release-audit', 'l-zudo-bump', 'l-deps-bump']) assert.doesNotMatch(commands(name), /dispatches|-X |git (merge|commit)/, name);
});

test('a dispatch always names the verified commit beside the ref', () => {
  for (const name of ['l-release', 'l-release-recover']) assert.match(commands(name), /release\.yml\/dispatches \\\n.*-f "inputs\[version\]=<version>" -f "inputs\[sha\]=/, name);
  assert.match(commands('l-release'), /git merge --no-ff <frozen develop SHA>/);
});

test('the skills name only files that exist', () => {
  for (const name of SHARED_SKILLS) {
    for (const [, target] of read(`.agents/skills/${name}/SKILL.md`).matchAll(/\]\((\.[^)]+)\)/g)) assert.ok(existsSync(path.join(ROOT, '.agents/skills', name, target)), `${name}: ${target}`);
    for (const [, script] of commands(name).matchAll(/(?:node|bash) (scripts\/\S+)/g)) assert.ok(existsSync(path.join(ROOT, script)), `${name}: ${script}`);
  }
});

// ── Dependency plans ──

const NOW = Date.parse('2027-01-02T00:00:00Z');
const hoursAgo = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
const doc = (versions, tags, extra = {}) => ({
  'dist-tags': tags,
  time: Object.fromEntries(Object.entries(versions).map(([version, hours]) => [version, hoursAgo(hours)])),
  versions: Object.fromEntries(Object.keys(versions).map((version) => [version, extra[version] ?? {}])),
});
const pick = (name, spec, registry, rest = {}) => choose({ name, spec, doc: registry, now: NOW, age: 1440, ageExclude: ['@takazudo/*'], ...rest });

test('each channel stays on its own line', () => {
  const registry = doc({ '1.0.0': 900, '1.2.0': 5, '2.0.0-next.1': 400, '2.0.0-next.3': 3, '2.0.0-beta.9': 2 }, { latest: '1.2.0', next: '2.0.0-next.3' });
  assert.equal(pick('@takazudo/a', '^1.0.0', registry).to, '^1.2.0');
  assert.equal(pick('@takazudo/a', '1.0.0', registry).to, '1.2.0', 'the operator stays');
  assert.equal(pick('@takazudo/a', '2.0.0-next.1', registry).to, '2.0.0-next.3');
  assert.equal(pick('@takazudo/a', '^1.2.0', registry).action, 'current');
});

test('leaving a prerelease line and a broken latest tag are decisions', () => {
  assert.equal(pick('@takazudo/a', '2.0.0-next.1', doc({ '2.0.0-next.1': 90, '2.0.0': 40 }, { latest: '2.0.0' })).action, 'decide');
  assert.equal(pick('@takazudo/a', '^1.0.0', doc({ '1.0.0': 90, '2.0.0-next.1': 40 }, { latest: '2.0.0-next.1' })).action, 'decide');
  const behind = pick('@takazudo/a', '1.0.0-next.1', doc({ '1.0.0-next.1': 90, '1.0.0-next.2': 40 }, { latest: '0.9.0', next: '1.0.0-next.1' }));
  assert.equal(behind.to, '1.0.0-next.2');
  assert.match(behind.reason, /tag still points at 1\.0\.0-next\.1/);
});

test('other packages wait 24 hours and stay inside their caret range', () => {
  const registry = doc({ '1.0.0': 900, '1.1.0': 25, '1.2.0': 23, '2.0.0': 500 }, { latest: '1.2.0' });
  assert.equal(pick('left', '^1.0.0', registry).to, '^1.1.0');
  assert.match(pick('left', '^1.0.0', registry).reason, /1\.2\.0 is younger than 24 hours/);
  assert.equal(pick('left', '^1.0.0', registry, { ageExclude: ['left@1.2.0'] }).to, '^1.2.0');
  assert.equal(pick('left', '1.0.0', registry).action, 'keep');
  assert.match(pick('left', '^1.1.0', doc({ '1.1.0': 99, '2.0.0': 50 }, { latest: '2.0.0' })).reason, /outside \^1\.1\.0/);
});

test('a prerelease of another package obeys its pin and range before its line', () => {
  const registry = doc({ '1.0.0-beta.1': 900, '1.0.0-beta.2': 90, '2.0.0-beta.1': 80 }, { latest: '0.9.0', beta: '2.0.0-beta.1' });
  assert.equal(pick('left', '1.0.0-beta.1', registry).action, 'keep');
  assert.equal(pick('left', 'npm:left@1.0.0-beta.1', registry).action, 'keep');
  assert.equal(pick('left', '^1.0.0-beta.1', registry).to, '^1.0.0-beta.2');
  const stable = doc({ '1.0.0-beta.1': 900, '1.0.0-beta.2': 90, '2.0.0': 80 }, { latest: '2.0.0' });
  const kept = pick('left', '^1.0.0-beta.1', stable);
  assert.equal(kept.to, '^1.0.0-beta.2');
  assert.match(kept.reason, /latest 2\.0\.0 is outside/);
});

test('a deprecated version is never a target', () => {
  assert.equal(pick('left', '^1.0.0', doc({ '1.0.0': 900, '1.1.0': 90 }, { latest: '1.1.0' }, { '1.1.0': { deprecated: 'no' } })).action, 'decide');
});

test('exclusions of the release age match a scope, a name or exact versions', () => {
  assert.ok(skipsReleaseAge('@takazudo/zfb', '1.0.0', ['@takazudo/*']));
  assert.ok(!skipsReleaseAge('@takazudo-x/zfb', '1.0.0', ['@takazudo/*']));
  assert.ok(skipsReleaseAge('a', '1.0.1', ['a@1.0.0 || 1.0.1']));
  assert.ok(!skipsReleaseAge('a', '1.0.2', ['a@1.0.0 || 1.0.1']));
});

test('both lockfiles use the same pnpm and the same release age', () => {
  const roots = inventory(ROOT);
  assert.deepEqual(roots.map(({ dir, manifests }) => [dir, manifests.map(({ file }) => file)]), [['.', ['package.json', 'packages/zit/package.json']], ['doc', ['doc/package.json']]]);
  for (const { dir, workspace, workspaceText, manifests } of roots) {
    assert.equal(manifests[0].data.packageManager, 'pnpm@11.5.2', dir);
    assert.equal(workspace.age, 1440, dir);
    assert.ok(workspace.ageExclude.includes('@takazudo/*'), dir);
    for (const entry of workspace.ageExclude) assert.match(entry, /^@takazudo\/\*$|^(@[\w.-]+\/)?[\w.-]+@\d/, 'an exception names exact versions');
    assert.doesNotMatch(workspaceText, /^minimumReleaseAgeStrict:/m);
  }
});

const REGISTRY = {
  '@takazudo/a': doc({ '1.0.0': 900, '1.1.0': 1 }, { latest: '1.1.0' }, { '1.1.0': { peerDependencies: { '@takazudo/b': '^2.0.0', left: '^1.0.0' } } }),
  '@takazudo/b': doc({ '1.0.0': 900 }, { latest: '1.0.0' }),
  '@takazudo/zfb': doc({ '1.0.0': 900, '1.1.0': 90 }, { latest: '1.1.0' }),
  '@takazudo/zfb-runtime': doc({ '1.0.0': 900, '1.1.0': 90 }, { latest: '1.1.0' }),
  left: doc({ '1.0.0': 900, '1.1.0': 90 }, { latest: '1.1.0' }),
};
const json = (data) => `${JSON.stringify(data, null, 2)}\n`;
/** Two lockfile roots, like this repository: a workspace with one package, and doc/ on its own. */
function workspace(t) {
  const root = scratch(t);
  const age = 'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@takazudo/*"\n';
  put(root, 'pnpm-workspace.yaml', `packages:\n  - "packages/*"\n${age}catalog:\n  left: ^1.0.0\noverrides:\n  "x>y": 1.2.3\n`);
  put(root, 'pnpm-lock.yaml', 'root\n');
  put(root, 'package.json', json({ name: 'root', private: true, dependencies: { '@takazudo/a': '^1.0.0' }, devDependencies: { left: 'catalog:' } }));
  put(root, 'packages/app/package.json', json({ name: 'app', dependencies: { '@takazudo/a': '1.0.0', '@takazudo/b': '1.0.0', '@takazudo/core': 'workspace:*', 'old-a': 'npm:@takazudo/a@1.0.0', left: '^1.0.0' }, peerDependencies: { '@takazudo/b': '^1.0.0' } }));
  put(root, 'packages/notes.md', '');
  put(root, 'doc/pnpm-workspace.yaml', `packages: []\n${age}`);
  put(root, 'doc/pnpm-lock.yaml', 'doc\n');
  put(root, 'doc/package.json', json({ name: 'doc', private: true, dependencies: { '@takazudo/zfb': '1.0.0', '@takazudo/zfb-runtime': '1.0.0', left: '1.0.0' } }));
  const calls = [];
  const lookup = async (name) => { calls.push(name); return REGISTRY[name] ?? assert.fail(`no lookup of ${name} expected`); };
  return { root, lookup, calls };
}
const audit = (...ids) => ({ state: 'ok', advisories: ids.map((id) => ({ id, package: 'p' })) });

test('one plan covers both lockfiles, looks each package up once and audits each lockfile once', async (t) => {
  const { root, lookup, calls } = workspace(t);
  const audited = [];
  const result = await plan(root, { composite: true, lookup, audit: (dir) => { audited.push(path.relative(root, dir)); return audit('G1'); }, now: NOW });
  const row = (file, name, field = 'dependencies') => result.rows.find((item) => item.file === file && item.name === name && item.field === field);
  const app = 'packages/app/package.json';
  assert.equal(row('package.json', '@takazudo/a').action, 'bump');
  assert.equal(row('package.json', 'left', 'devDependencies').action, 'keep');
  assert.equal(row('pnpm-workspace.yaml', 'left', 'catalog').action, 'decide');
  assert.equal(row(app, '@takazudo/core').action, 'keep');
  assert.equal(row(app, 'old-a').to, 'npm:@takazudo/a@1.1.0');
  assert.equal(row(app, '@takazudo/b', 'peerDependencies').action, 'keep');
  assert.match(row(app, 'left').reason, /consumers of the published package get this range/);
  assert.doesNotMatch(row('package.json', '@takazudo/a').reason, /consumers/);
  assert.deepEqual([row('doc/package.json', '@takazudo/zfb').root, row('doc/package.json', '@takazudo/zfb').to], ['doc', '1.1.0']);
  assert.equal(row('doc/package.json', 'left').action, 'keep', 'an exact pin');
  assert.deepEqual(calls.sort(), Object.keys(REGISTRY).sort());
  assert.deepEqual(audited, ['', 'doc']);
  assert.deepEqual(Object.keys(result.baseline), ['.', 'doc']);
  assert.ok(result.peers.some((peer) => peer.file === app && peer.peer === '@takazudo/b' && peer.has === '1.0.0'));
  assert.ok(!result.peers.some((peer) => peer.peer === 'left' && peer.file === app));
  assert.deepEqual(result.overrides, [{ root: '.', selector: 'x>y', spec: '1.2.3' }]);
});

test('zfb packages at two versions, and our own peer range that a bump leaves, are reported', async (t) => {
  const { root, lookup } = workspace(t);
  const split = await plan(root, { lookup, filter: ['@takazudo/zfb'], now: NOW });
  assert.match(JSON.stringify(split.peers), /one shared version.*@takazudo\/zfb-runtime@1\.0\.0/);
  assert.deepEqual((await plan(root, { lookup, filter: ['@takazudo/zfb', '@takazudo/zfb-runtime'], now: NOW })).peers, []);
  put(root, 'packages/app/package.json', json({ name: 'app', peerDependencies: { '@takazudo/zfb': '1.0.0' }, devDependencies: { '@takazudo/zfb': '1.0.0' } }));
  const own = await plan(root, { lookup, filter: ['@takazudo/zfb', '@takazudo/zfb-runtime'], now: NOW });
  assert.deepEqual(own.peers, [{ file: 'packages/app/package.json', package: 'app', peer: '@takazudo/zfb', needs: '1.0.0', has: '1.1.0' }]);
});

test('an alias counts as its target, and either name selects it', async (t) => {
  const { root, lookup, calls } = workspace(t);
  const names = async (filter) => (await plan(root, { lookup, filter })).rows.map((row) => `${row.file} ${row.name}`);
  assert.deepEqual(await names(['old-a']), ['packages/app/package.json old-a']);
  assert.deepEqual(await names(['@takazudo/a']), ['package.json @takazudo/a', 'packages/app/package.json @takazudo/a', 'packages/app/package.json old-a']);
  assert.ok(!calls.includes('old-a'));
  put(root, 'packages/app/package.json', json({ dependencies: { '@takazudo/fork': 'npm:left@^1.0.0', any: 'npm:@takazudo/b' } }));
  assert.deepEqual((await plan(root, { lookup })).rows.filter((row) => row.file.includes('app')).map((row) => [row.name, row.action]), [['any', 'decide']]);
  await assert.rejects(plan(root, { lookup, filter: ['@takazudo/fork'] }), /left: third-party packages need --composite/);
});

test('files that the plan cannot judge stop it', async (t) => {
  const { root, lookup } = workspace(t);
  const refuses = async (rel, text, expected) => {
    const before = existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : null;
    put(root, rel, text);
    await assert.rejects(plan(root, { lookup }), expected);
    if (before === null) rmSync(path.join(root, rel)); else put(root, rel, before);
  };
  await refuses('tools/package.json', '{}', /tools\/package\.json does not belong to exactly one/);
  await refuses('doc/package-lock.json', '{}', /only pnpm lockfiles/);
  await refuses('doc/pnpm-workspace.yaml', 'packages: []\n', /minimumReleaseAge must be a number/);
  await refuses('doc/pnpm-workspace.yaml', 'packages: [a, b]\nminimumReleaseAge: 1440\n', /one-line form of packages/);
  await refuses('pnpm-workspace.yaml', 'packages:\n  - "**"\nminimumReleaseAge: 1440\n', /package glob/);
  await assert.rejects(plan(root, { lookup, filter: ['left'] }), /--composite/);
  await assert.rejects(plan(root, { lookup, filter: ['@takazudo/none'] }), /no manifest declares/);
});

test('semver is found beside Node.js, elsewhere on the PATH, or in the workspace', (t) => {
  const root = scratch(t);
  const npm = (dir, name = 'npm') => {
    put(root, `${dir}/package.json`, JSON.stringify({ name }));
    put(root, `${dir}/bin/npm-cli.js`, '');
    put(root, `${dir}/node_modules/semver/index.js`, '');
    return path.join(root, dir, 'node_modules/semver/index.js');
  };
  const find = (node, searchPath = '') => findSemver({ execPath: path.join(root, node, 'bin/node'), searchPath, root: path.join(root, 'repo') });
  const same = npm('same/lib/node_modules/npm');
  assert.equal(find('same'), same);
  const cellar = npm('cellar/npm');
  mkdirSync(path.join(root, 'shared/bin'), { recursive: true });
  symlinkSync(path.join(root, 'cellar/npm/bin/npm-cli.js'), path.join(root, 'shared/bin/npm'));
  assert.equal(find('alone', path.join(root, 'shared/bin')), cellar);
  assert.throws(() => find('alone'), /found no semver/);
  put(root, 'repo/node_modules/.pnpm/node_modules/semver/package.json', '{}');
  put(root, 'repo/node_modules/.pnpm/node_modules/semver/index.js', '');
  assert.equal(find('alone'), path.join(root, 'repo/node_modules/.pnpm/node_modules/semver/index.js'));
});

test('without approval nothing is written, and a dry run wins over apply', async (t) => {
  const { root, lookup } = workspace(t);
  const before = filesOf(root);
  const { id } = await plan(root, { lookup });
  const log = () => {};
  await resolveBumps(['all'], { root, lookup, log });
  await resolveBumps(['all', '--composite', '--json', '--dry-run'], { root, lookup, log, audit: () => audit() });
  await resolveBumps(['--dry-run', `--apply=${id}`], { root, lookup, log });
  await assert.rejects(resolveBumps(['--apply=0000'], { root, lookup, log }), /review it again/);
  put(root, 'doc/pnpm-lock.yaml', 'changed\n');
  await assert.rejects(resolveBumps([`--apply=${id}`], { root, lookup, log }), /review it again/, 'a changed lockfile');
  put(root, 'doc/pnpm-lock.yaml', 'doc\n');
  assert.deepEqual(filesOf(root), before);
});

test('an approved plan changes only its own specs, in both roots at once', async (t) => {
  const { root, lookup } = workspace(t);
  const before = filesOf(root);
  const reviewed = await plan(root, { lookup });
  assert.deepEqual(apply(root, reviewed, reviewed.id), { files: 3, roots: ['.', 'doc'] });
  assert.deepEqual(filesOf(root), {
    ...before,
    'package.json': before['package.json'].replace('"^1.0.0"', '"^1.1.0"'),
    'packages/app/package.json': before['packages/app/package.json'].replace('"@takazudo/a": "1.0.0"', '"@takazudo/a": "1.1.0"').replace('npm:@takazudo/a@1.0.0', 'npm:@takazudo/a@1.1.0'),
    'doc/package.json': before['doc/package.json'].replace('zfb": "1.0.0"', 'zfb": "1.1.0"').replace('zfb-runtime": "1.0.0"', 'zfb-runtime": "1.1.0"'),
  });
});

test('the audits before and after are compared for each lockfile', async (t) => {
  const { root, lookup } = workspace(t);
  const saved = path.join(scratch(t), 'plan.json');
  const lines = [];
  const run = (argv, audits) => resolveBumps(argv, { root, lookup, log: (line) => lines.push(line), audit: (dir) => audits[path.relative(root, dir)] });
  await run(['--composite', '--json'], { '': audit('G1'), doc: audit('G2') });
  writeFileSync(saved, lines.pop());
  assert.equal(await run([`--compare=${saved}`], { '': audit(), doc: audit('G2', 'G3') }), 0);
  const { roots } = JSON.parse(lines.pop());
  assert.deepEqual([roots['.'].fixed, roots.doc.remaining, roots.doc.added].map((list) => list.map(({ id }) => id)), [['G1'], ['G2'], ['G3']]);
  assert.equal(await run([`--compare=${saved}`], { '': audit(), doc: { state: 'unknown' } }), 1);
  assert.equal(compareBaselines({ '.': audit() }, { '.': audit(), doc: audit() }).state, 'unknown');
  assert.equal(compareBaselines(null, { '.': audit() }).state, 'unknown', 'a first-party plan has no baseline');
});

test('an edit stays inside its field', () => {
  const raw = '{\n  "dependencies": { "a": "1.0.0" },\n  "devDependencies": { "a": "1.0.0" }\n}\n';
  assert.equal(editManifest(raw, [{ field: 'devDependencies', name: 'a', spec: '1.0.0', to: '1.1.0' }]), raw.replace(/"1\.0\.0" \}\n\}/, '"1.1.0" }\n}'));
});

test('an audit that cannot be read is unknown, never clean', () => {
  const advisories = { 1: { github_advisory_id: 'G1', module_name: 'p', severity: 'high', patched_versions: '>=2' } };
  const clean = { metadata: { vulnerabilities: { high: 0 } }, advisories: {} };
  const answer = (status, data) => readAudit({ status, stdout: typeof data === 'string' ? data : JSON.stringify(data) }).state;
  assert.equal(answer(0, clean), 'ok');
  assert.equal(answer(1, { metadata: { vulnerabilities: { high: 1 } }, advisories }), 'ok');
  assert.equal(answer(0, ''), 'unknown');
  assert.equal(answer(1, { error: { code: 'X' } }), 'unknown');
  assert.equal(answer(1, { metadata: { vulnerabilities: { high: 1 } }, advisories: {} }), 'unknown');
  assert.equal(answer(null, clean), 'unknown');
  assert.equal(compareAudits(audit('G1'), { state: 'unknown' }).state, 'unknown');
  assert.equal(compareAudits(null, audit()).state, 'unknown', 'a first-party plan has no baseline');
  const compared = compareAudits(audit('G1', 'G2'), audit('G2', 'G3'));
  assert.deepEqual([compared.fixed, compared.added, compared.remaining].map((list) => list.map((item) => item.id)), [['G1'], ['G3'], ['G2']]);
});
