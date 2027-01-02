#!/usr/bin/env node
// Plans dependency updates of every lockfile in this repository at once. Without --apply it writes nothing.
//
//   node scripts/agent-workflows/resolve-bumps.mjs [all | package ...]   first-party packages (@takazudo/*)
//     --composite          also third-party packages, and `pnpm audit` as the baseline
//     --json               print the whole plan
//     --dry-run            never write, also together with --apply
//     --apply=<plan id>    write the reviewed plan into the package.json files; the installs stay separate steps
//   node scripts/agent-workflows/resolve-bumps.mjs --compare=<plan.json>   audit every lockfile again and compare with the plan
//
// Procedure: .agents/skills/l-zudo-bump/SKILL.md and .agents/skills/l-deps-bump/SKILL.md
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(import.meta.dirname, '../..');
const REGISTRY = 'https://registry.npmjs.org';
const LOOKUPS_AT_ONCE = 8;
const WORKSPACE = 'pnpm-workspace.yaml';
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const isFirstParty = (name) => name.startsWith('@takazudo/');
const LOCK = 'pnpm-lock.yaml';
const FOREIGN_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage', 'worktrees', '__inbox']);
/** Packages that are released together and only work at one shared version. */
const isZfbFamily = (name) => /^@takazudo\/zfb(-|$)/.test(name);

/** The semver package: the copy of npm, wherever npm is installed, or else the one that pnpm hoists in this workspace. */
export function findSemver({ execPath = process.execPath, searchPath = process.env.PATH ?? '', root = ROOT } = {}) {
  const candidates = [];
  for (const dir of [path.dirname(execPath), ...searchPath.split(path.delimiter).filter(Boolean)]) {
    const bin = path.join(dir, 'npm');
    if (existsSync(bin)) candidates.push(path.resolve(path.dirname(realpathSync(bin)), '..'));
    candidates.push(path.join(dir, 'node_modules/npm'), path.resolve(dir, '../lib/node_modules/npm'));
  }
  for (const npm of candidates) {
    const manifest = path.join(npm, 'package.json');
    if (!existsSync(manifest) || JSON.parse(readFileSync(manifest, 'utf8')).name !== 'npm') continue;
    try {
      return createRequire(manifest).resolve('semver');
    } catch { /* an npm without its own modules; try the next one */ }
  }
  const hoisted = path.join(root, 'node_modules/.pnpm/node_modules/semver/package.json');
  if (existsSync(hoisted)) return path.join(path.dirname(hoisted), 'index.js');
  throw new Error('found no semver: run pnpm install, or put npm on the PATH');
}
const semver = createRequire(import.meta.url)(findSemver());

/** The top-level blocks of pnpm-workspace.yaml that matter here. Every other YAML form is refused, not guessed. */
export function readWorkspace(text) {
  const blocks = new Map();
  let current = null;
  for (const line of text.split('\n')) {
    if (/^\s*(#|$)/.test(line)) continue;
    const top = /^([\w-]+):\s*(.*?)\s*(?:\s#.*)?$/.exec(line);
    if (top) {
      current = [];
      blocks.set(top[1], { value: top[2], lines: current });
    } else if (current) current.push(line);
  }
  const unquote = (value) => value.trim().replace(/^(["'])(.*)\1$/, '$2');
  for (const [key, { value }] of blocks) {
    if (['packages', 'catalog', 'overrides', 'minimumReleaseAgeExclude'].includes(key) && !['', '[]', '{}'].includes(value)) throw new Error(`${WORKSPACE}: cannot read the one-line form of ${key}`);
  }
  const list = (key) => (blocks.get(key)?.lines ?? []).map((line) => {
    const item = /^ {2}- (.+)$/.exec(line);
    if (!item) throw new Error(`${WORKSPACE}: cannot read "${line.trim()}" in ${key}`);
    return unquote(item[1]);
  });
  const map = (key) => Object.fromEntries((blocks.get(key)?.lines ?? []).map((line) => {
    const item = /^ {2}("[^"]+"|'[^']+'|[^\s:]+): (.+)$/.exec(line);
    if (!item) throw new Error(`${WORKSPACE}: cannot read "${line.trim()}" in ${key}`);
    return [unquote(item[1]), unquote(item[2])];
  }));
  if (blocks.has('catalogs')) throw new Error(`${WORKSPACE}: named catalogs are not supported`);
  const packages = list('packages');
  const glob = packages.find((entry) => /[*!?{[]/.test(entry.replace(/\/\*$/, '')));
  if (glob) throw new Error(`${WORKSPACE}: the package glob "${glob}" is not supported`);
  const age = Number(blocks.get('minimumReleaseAge')?.value);
  if (!Number.isInteger(age) || age < 0) throw new Error(`${WORKSPACE}: minimumReleaseAge must be a number of minutes`);
  return { packages, catalog: map('catalog'), overrides: map('overrides'), age, ageExclude: list('minimumReleaseAgeExclude') };
}

/** Every lockfile with its own workspace file, settings and manifests. A manifest that no lockfile covers is an error. */
export function inventory(root) {
  const locks = [];
  const found = [];
  const walk = (dir) => {
    const entries = readdirSync(path.join(root, dir), { withFileTypes: true });
    if (dir !== '.' && entries.some((entry) => entry.name === '.git')) return;
    for (const entry of entries) {
      const rel = path.posix.join(dir, entry.name);
      if (FOREIGN_LOCKS.includes(entry.name)) throw new Error(`${rel}: only pnpm lockfiles are supported`);
      if (entry.name === LOCK) locks.push(dir);
      if (entry.name === 'package.json') found.push(rel);
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) walk(rel);
    }
  };
  walk('.');
  const roots = locks.sort().map((dir) => {
    const workspaceFile = path.posix.join(dir, WORKSPACE);
    const workspaceText = readFileSync(path.join(root, workspaceFile), 'utf8');
    const workspace = readWorkspace(workspaceText);
    const members = workspace.packages.flatMap((entry) => {
      if (!entry.endsWith('/*')) return [entry];
      const parent = entry.slice(0, -2);
      return readdirSync(path.join(root, dir, parent)).sort().map((name) => path.posix.join(parent, name)).filter((member) => existsSync(path.join(root, dir, member, 'package.json')));
    });
    const manifests = ['.', ...members].map((member) => {
      const file = path.posix.join(dir, member, 'package.json');
      const raw = readFileSync(path.join(root, file), 'utf8');
      return { file, raw, data: JSON.parse(raw) };
    });
    return { dir, workspaceFile, workspaceText, lockText: readFileSync(path.join(root, dir, LOCK), 'utf8'), workspace, manifests };
  });
  const covered = roots.flatMap(({ manifests }) => manifests.map(({ file }) => file));
  if (roots.length === 0) throw new Error(`found no ${LOCK}`);
  for (const file of found) if (covered.filter((item) => item === file).length !== 1) throw new Error(`${file} does not belong to exactly one ${LOCK}`);
  return roots;
}

/** An exclusion of the release age names a package, a scope such as `@takazudo/*`, or exact versions of a package. */
export function skipsReleaseAge(name, version, exclude) {
  return exclude.some((entry) => {
    const at = entry.indexOf('@', 1);
    const [pattern, versions] = at < 0 ? [entry, null] : [entry.slice(0, at), entry.slice(at + 1)];
    const matches = pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;
    return matches && (versions === null || versions.split('||').some((item) => item.trim() === version));
  });
}

/** An alias keeps its prefix, so that prefix + operator + version is the spec again. */
const describeSpec = (spec) => {
  const alias = /^(npm:((?:@[^/@\s]+\/)?[^/@\s]+)@?)(.*)$/.exec(spec);
  if (alias && !semver.validRange(alias[2])) {
    const { kind, operator, version } = describeSpec(alias[3]);
    return { kind: kind === 'version' ? 'version' : 'alias', target: alias[2], prefix: alias[1], operator, version };
  }
  for (const [kind, form] of [['workspace', /^workspace:/], ['catalog', /^catalog:/], ['source', /^(file|link|portal|git|https?|github)[:+]|^[\w-]+\/[\w.-]+(#|$)/]]) {
    if (form.test(spec)) return { kind };
  }
  const version = /^([~^]?)(\d.*)$/.exec(spec);
  if (version && semver.valid(version[2])) return { kind: 'version', prefix: '', operator: version[1], version: version[2] };
  return { kind: 'other' };
};

/** One version spec and the registry document of its package, for an alias the target -> { action, to?, reason }. */
export function choose({ name, spec, doc, now = Date.now(), age = 0, ageExclude = [] }) {
  const { prefix, operator, version } = describeSpec(spec);
  const tags = doc['dist-tags'] ?? {};
  const thirdParty = !isFirstParty(name);
  if (thirdParty && operator === '') return { action: 'keep', reason: `exact pin; latest is ${tags.latest ?? 'unknown'}` };
  const published = Object.keys(doc.versions ?? {}).filter((item) => semver.valid(item) && !doc.versions[item].deprecated);
  const inRange = (item) => !thirdParty || semver.satisfies(item, `^${version}`);
  const oldEnough = (item) => age === 0 || skipsReleaseAge(name, item, ageExclude) || now - Date.parse(doc.time?.[item]) >= age * 60_000;
  const newest = (items) => items.sort(semver.rcompare)[0];
  const stable = published.filter((item) => !semver.prerelease(item));
  const line = semver.prerelease(version)?.[0];
  const notes = [];
  let candidates;
  if (line !== undefined) {
    const graduated = stable.filter((item) => inRange(item) && semver.gt(item, version));
    if (graduated.length > 0) return { action: 'decide', reason: `stable ${newest(graduated)} exists; leaving the "${line}" line is the owner's decision` };
    candidates = published.filter((item) => semver.prerelease(item)?.[0] === line && inRange(item));
    if (!thirdParty && tags[line] && newest([...candidates]) !== tags[line]) notes.push(`the "${line}" tag still points at ${tags[line]}`);
  } else {
    if (!stable.includes(tags.latest)) return { action: 'decide', reason: `the "latest" tag is ${tags.latest ?? 'missing'}, not a usable stable version` };
    candidates = stable.filter((item) => semver.lte(item, tags.latest) && inRange(item));
  }
  if (tags.latest && semver.gt(tags.latest, version) && !inRange(tags.latest)) notes.push(`latest ${tags.latest} is outside ^${version}, a separate decision`);
  const target = newest(candidates.filter(oldEnough));
  const waiting = newest([...candidates]);
  if (waiting && waiting !== target) notes.push(`${waiting} is younger than ${age / 60} hours`);
  if (!target || semver.lte(target, version)) return { action: 'current', reason: ['up to date', ...notes].join('; ') };
  return { action: 'bump', to: prefix + operator + target, reason: [line === undefined ? 'stable' : `"${line}" line`, ...notes].join('; ') };
}

async function lookupRegistry(name) {
  const response = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}`, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${name}: the registry answered ${response.status}`);
  return response.json();
}

async function lookupAll(names, lookup) {
  const docs = new Map();
  const queue = [...names];
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) docs.set(name, await lookup(name));
  }));
  return docs;
}

/** A failed or unreadable audit is unknown, never clean. */
export function readAudit({ status, stdout }) {
  let data = null;
  try {
    data = JSON.parse(stdout);
  } catch { /* reported below */ }
  const counts = data?.metadata?.vulnerabilities;
  if (![0, 1].includes(status) || data?.error || !counts || !data.advisories) return { state: 'unknown' };
  const advisories = Object.values(data.advisories).map((item) => ({
    id: item.github_advisory_id ?? String(item.id), package: item.module_name, severity: item.severity, patched: item.patched_versions,
  })).sort((a, b) => `${a.id} ${a.package}`.localeCompare(`${b.id} ${b.package}`));
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  if ((total === 0) !== (advisories.length === 0)) return { state: 'unknown' };
  return { state: 'ok', advisories };
}

export function compareAudits(before, after) {
  if (before?.state !== 'ok' || after?.state !== 'ok') return { state: 'unknown' };
  const key = (item) => `${item.id} ${item.package}`;
  const minus = (a, b) => a.filter((item) => !b.some((other) => key(other) === key(item)));
  return {
    state: 'ok',
    fixed: minus(before.advisories, after.advisories),
    added: minus(after.advisories, before.advisories),
    remaining: after.advisories.filter((item) => before.advisories.some((other) => key(other) === key(item))),
  };
}

/** One comparison for each lockfile. A lockfile that only one side has is unknown. */
export function compareBaselines(before, after) {
  const roots = Object.fromEntries([...new Set([...Object.keys(before ?? {}), ...Object.keys(after)])].map((dir) => [dir, compareAudits(before?.[dir], after[dir])]));
  return { state: Object.values(roots).every(({ state }) => state === 'ok') ? 'ok' : 'unknown', roots };
}

const runAudit = (root) => readAudit(spawnSync('pnpm', ['audit', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

const auditAll = (root, roots, audit) => Object.fromEntries(roots.map(({ dir }) => [dir, audit(path.join(root, dir))]));

/** Peers that the plan does not meet: of the bumped first-party packages, and of our own package. */
function peerRows(rows, docs, manifests) {
  const problems = [];
  for (const { file, data } of manifests) {
    const planned = new Map();
    // The peer range comes first, so that the installed spec of the same package replaces it.
    for (const field of [...FIELDS].reverse()) for (const [name, spec] of Object.entries(data[field] ?? {})) planned.set(name, spec);
    const bumps = rows.filter((row) => row.file === file && row.action === 'bump');
    for (const row of bumps) planned.set(row.name, row.to);
    for (const row of bumps) {
      const range = data.peerDependencies?.[row.name];
      if (range !== undefined && !semver.satisfies(describeSpec(row.to).version, range, { includePrerelease: true })) problems.push({ file, package: data.name, peer: row.name, needs: range, has: row.to });
    }
    const family = [...planned].filter(([name]) => isZfbFamily(name));
    if (new Set(family.map(([, spec]) => spec)).size > 1) problems.push({ file, package: '@takazudo/zfb*', peer: 'one shared version', needs: 'the same spec for all', has: family.map((item) => item.join('@')).join(', ') });
    for (const row of bumps.filter((item) => isFirstParty(item.target))) {
      const manifest = docs.get(row.target).versions[describeSpec(row.to).version];
      for (const [peer, range] of Object.entries(manifest.peerDependencies ?? {})) {
        const spec = planned.get(peer);
        const own = spec === undefined ? null : describeSpec(spec);
        if (own?.kind === 'version' && semver.satisfies(own.version, range, { includePrerelease: true })) continue;
        if (own === null && manifest.peerDependenciesMeta?.[peer]?.optional) continue;
        problems.push({ file, package: `${row.name}@${row.to}`, peer, needs: range, has: spec ?? 'not declared here' });
      }
    }
  }
  return problems;
}

export async function plan(root, { filter = [], composite = false, lookup = lookupRegistry, audit = runAudit, now = Date.now() } = {}) {
  const roots = inventory(root);
  const manifests = roots.flatMap((item) => item.manifests);
  // A filter may use the name in the manifest or, for an alias, the name of the package behind it.
  const wanted = ({ name, target }) => (filter.length > 0 ? filter.includes(name) || filter.includes(target) : composite || isFirstParty(target));
  const declared = [];
  for (const { dir, workspaceFile, workspace, manifests: own } of roots) {
    const declare = (file, field, name, spec, published = false) => {
      const { kind, target = name } = describeSpec(spec);
      declared.push({ root: dir, file, field, name, target, spec, kind, ...(published && { published }) });
    };
    for (const { file, data } of own) {
      for (const field of FIELDS) for (const [name, spec] of Object.entries(data[field] ?? {})) declare(file, field, name, spec, !data.private && ['dependencies', 'optionalDependencies'].includes(field));
    }
    for (const [name, spec] of Object.entries(workspace.catalog)) declare(workspaceFile, 'catalog', name, spec);
  }
  for (const name of filter) if (!declared.some((row) => row.name === name || row.target === name)) throw new Error(`no manifest declares ${name}`);
  const rows = declared.filter(wanted);
  const outside = composite ? [] : rows.filter((row) => !isFirstParty(row.target)).map((row) => row.target);
  if (outside.length > 0) throw new Error(`${[...new Set(outside)].join(', ')}: third-party packages need --composite`);

  const docs = await lookupAll(new Set(rows.filter((row) => row.kind === 'version' && row.field !== 'peerDependencies').map((row) => row.target)), lookup);
  for (const row of rows) {
    if (row.kind === 'workspace') Object.assign(row, { action: 'keep', reason: 'package of this workspace' });
    else if (row.kind === 'catalog') Object.assign(row, { action: 'keep', reason: `follows the catalog of ${path.posix.join(row.root, WORKSPACE)}` });
    else if (row.field === 'peerDependencies') Object.assign(row, { action: 'keep', reason: 'peer range; review by hand' });
    else if (row.kind !== 'version') Object.assign(row, { action: 'decide', reason: row.kind === 'alias' ? 'alias without a plain version' : 'not a plain version' });
    else {
      const { workspace } = roots.find(({ dir }) => dir === row.root);
      Object.assign(row, choose({ name: row.target, spec: row.spec, doc: docs.get(row.target), now, age: workspace.age, ageExclude: workspace.ageExclude }));
      if (row.action === 'bump' && row.published) row.reason += '; consumers of the published package get this range';
      if (row.action === 'bump' && row.field === 'catalog') Object.assign(row, { action: 'decide', reason: `the catalog is edited by hand; ${row.to} is out` });
    }
  }
  const body = {
    rows,
    peers: peerRows(rows, docs, manifests),
    overrides: roots.flatMap(({ dir, workspace }) => Object.entries(workspace.overrides).map(([selector, spec]) => ({ root: dir, selector, spec }))),
    baseline: composite ? auditAll(root, roots, audit) : null,
  };
  const id = createHash('sha256').update(JSON.stringify([rows, roots.map(({ dir, workspaceText, lockText }) => [dir, workspaceText, lockText]), manifests.map(({ file, raw }) => [file, raw])])).digest('hex').slice(0, 16);
  return { id, ...body };
}

/** Replace the specs inside their own field and keep every other byte of the file. */
export function editManifest(raw, changes) {
  let text = raw;
  const literal = (value) => JSON.stringify(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const { field, name, spec, to } of changes) {
    const block = new RegExp(`(\\n\\s*${literal(field)}\\s*:\\s*\\{)([^{}]*)(\\})`).exec(text);
    const entry = new RegExp(`(${literal(name)}\\s*:\\s*)${literal(spec)}`);
    if (!block || !entry.test(block[2])) throw new Error(`cannot find ${name} in ${field}`);
    const start = block.index + block[1].length;
    text = text.slice(0, start) + block[2].replace(entry, (_, key) => key + JSON.stringify(to)) + text.slice(start + block[2].length);
  }
  return text;
}

export function apply(root, reviewed, id) {
  if (reviewed.id !== id) throw new Error(`the plan is now ${reviewed.id}, not ${id}: review it again`);
  const bumps = reviewed.rows.filter((row) => row.action === 'bump');
  const edits = [...new Set(bumps.map((row) => row.file))].map((file) => {
    const target = path.join(root, file);
    return [target, editManifest(readFileSync(target, 'utf8'), bumps.filter((row) => row.file === file))];
  });
  for (const [target, text] of edits) writeFileSync(target, text);
  return { files: edits.length, roots: [...new Set(bumps.map((row) => row.root))] };
}

export async function main(argv, { root, lookup, audit = runAudit, log = console.log }) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { composite: { type: 'boolean' }, json: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, apply: { type: 'string' }, compare: { type: 'string' } },
  });
  if (values.compare !== undefined) {
    const result = compareBaselines(JSON.parse(readFileSync(values.compare, 'utf8')).baseline, auditAll(root, inventory(root), audit));
    log(JSON.stringify(result, null, 2));
    return result.state === 'ok' ? 0 : 1;
  }
  if (positionals.includes('all') && positionals.length > 1) throw new Error('"all" cannot be combined with package names');
  const filter = positionals.filter((name) => name !== 'all');
  const result = await plan(root, { filter, composite: values.composite, lookup, audit });
  if (values.json) log(JSON.stringify(result, null, 2));
  else {
    for (const row of result.rows) {
      if (row.kind === 'workspace' || row.kind === 'catalog' || row.action === 'current') continue;
      log(`${row.action.padEnd(8)} ${row.name}${row.target === row.name ? '' : ` (${row.target})`}  ${row.spec}${row.to ? ` -> ${row.to}` : ''}  (${row.file}, ${row.field})  ${row.reason}`);
    }
    for (const peer of result.peers) log(`peer     ${peer.package} needs ${peer.peer} ${peer.needs}; ${peer.file} has ${peer.has}`);
    for (const [dir, audited] of Object.entries(result.baseline ?? {})) log(`audit    ${dir}: ${audited.state === 'ok' ? `${audited.advisories.length} advisories` : 'unknown'}`);
    log(`plan ${result.id}: ${result.rows.filter((row) => row.action === 'bump').length} of ${result.rows.length} specs would change`);
  }
  if (values.apply !== undefined) {
    if (values['dry-run']) log('dry run: nothing was written');
    else {
      const { files, roots } = apply(root, result, values.apply);
      log(`wrote ${files} files; now once each: ${roots.map((dir) => (dir === '.' ? 'pnpm install' : `pnpm -C ${dir} install`)).join(', ') || 'nothing to install'}`);
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  main(process.argv.slice(2), { root }).then((code) => { process.exitCode = code; }, (error) => {
    console.error(`resolve-bumps: ${error.message}`);
    process.exitCode = 1;
  });
}
