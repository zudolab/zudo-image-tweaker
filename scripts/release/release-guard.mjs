#!/usr/bin/env node
// Decides what release.yml may do. Every command here only reads; the workflow does the writes.
//
//   node scripts/release/release-guard.mjs next-version [major|minor|patch|next|stable]
//   node scripts/release/release-guard.mjs identify          (in release.yml: which version and commit)
//   node scripts/release/release-guard.mjs admit             (in release.yml: may this commit be released)
//   node scripts/release/release-guard.mjs verify-published <version> <sha>
//   node scripts/release/release-guard.mjs status <version>  (l-release-recover: what is done already)
//
// Two commits must never be confused. GITHUB_SHA is what the dispatch ref happened to point at, and it is what
// npm writes into the provenance. The `sha` input is the commit that somebody verified. They have to be equal.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const PACKAGE = '@takazudo/zudo-image-tweaker';
export const REPOSITORY = 'zudolab/zudo-image-tweaker';
const WORKFLOW = '.github/workflows/release.yml';
const REGISTRY = 'https://registry.npmjs.org';
const ROOT = path.resolve(import.meta.dirname, '../..');
const NUM = '(0|[1-9]\\d*)';
const VERSION = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:-(next|beta|rc)\\.${NUM})?$`);
const SHA = /^[0-9a-f]{40}$/;
const refuse = (message) => { throw new Error(message); };

export function parseVersion(text) {
  const match = VERSION.exec(text ?? '');
  if (!match) refuse(`"${text}" is not X.Y.Z or X.Y.Z-(next|beta|rc).N`);
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  return { major, minor, patch, line: match[4] ?? null, n: match[5] === undefined ? null : Number(match[5]) };
}

export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (const key of ['major', 'minor', 'patch']) if (x[key] !== y[key]) return x[key] - y[key];
  if (x.line === y.line) return (x.n ?? 0) - (y.n ?? 0);
  if (x.line === null) return 1;
  if (y.line === null) return -1;
  return x.line < y.line ? -1 : 1;
}

export const channelOf = (version) => (parseVersion(version).line ? 'next' : 'latest');

/** The arguments of l-release, and of the older l-make-release entry. */
export function nextVersion(current, arg = '') {
  const { major, minor, patch, line, n } = parseVersion(current);
  const clean = `${major}.${minor}.${patch}`;
  switch (arg) {
    case '': return line ? clean : `${major}.${minor}.${patch + 1}`;
    case 'patch': return `${major}.${minor}.${patch + 1}`;
    case 'minor': return `${major}.${minor + 1}.0`;
    case 'major': return `${major + 1}.0.0-next.1`;
    case 'next':
      if (line && line !== 'next') refuse(`"next" cannot continue the "${line}" line of ${current}`);
      return line ? `${clean}-next.${n + 1}` : `${major}.${minor + 1}.0-next.1`;
    case 'stable': return line ? clean : refuse(`${current} is already stable`);
    default: return refuse(`unknown argument "${arg}": use major, minor, patch, next or stable`);
  }
}

export function releaseNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.indexOf(`## ${version}`);
  if (start < 0) refuse(`packages/zit/CHANGELOG.md has no "## ${version}" section`);
  const end = lines.findIndex((line, at) => at > start && line.startsWith('## '));
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  return notes || refuse(`the "## ${version}" section of packages/zit/CHANGELOG.md is empty`);
}

/** Which version and commit this run is about. Needs no network, so that a wrong request stops at once. */
export function identify({ event, ref, githubSha, headSha, inputVersion = '', inputSha = '', dryRun = false, pkg }) {
  if (!SHA.test(githubSha ?? '')) refuse(`GITHUB_SHA "${githubSha}" is not a full commit SHA`);
  if (headSha !== githubSha) refuse(`the checkout is at ${headSha}, but this run is for ${githubSha}`);
  if (pkg.name !== PACKAGE) refuse(`packages/zit/package.json is ${pkg.name}, not ${PACKAGE}`);
  let version = inputVersion;
  if (event === 'push') {
    if (!ref.startsWith('refs/tags/v')) refuse(`a push to ${ref} never releases; only a v* tag does`);
    version = ref.slice('refs/tags/v'.length);
  } else if (event !== 'workflow_dispatch') {
    refuse(`the event "${event}" never releases`);
  } else {
    if (!dryRun && !(inputVersion && inputSha)) refuse('a dispatched release needs both inputs: version, and sha of the verified commit');
    if (inputSha && !SHA.test(inputSha)) refuse(`the sha input "${inputSha}" is not a full 40-character commit SHA`);
    if (inputSha && inputSha !== githubSha) refuse(`${ref} was at ${githubSha} when this run was dispatched, but ${inputSha} is the commit that was verified. Verify the newer commit, then dispatch again with its SHA.`);
    if (!dryRun && ref !== 'refs/heads/main' && ref !== `refs/tags/v${inputVersion}`) refuse(`a release is dispatched on main, or on its own tag v${inputVersion} to finish it, not on ${ref}`);
    version ||= pkg.version;
  }
  const distTag = channelOf(version);
  if (version !== pkg.version) refuse(`release version ${version} does not match packages/zit/package.json (${pkg.version})`);
  return { version, sha: githubSha, distTag, tagRef: ref.startsWith('refs/tags/') };
}

/** The newest push run on main decides. An older green run does not outvote it. */
export function judgeCi(runs, sha) {
  const mine = runs.filter((run) => run.head_sha === sha && run.event === 'push' && run.head_branch === 'main');
  const newest = mine.sort((a, b) => b.id - a.id)[0];
  if (!newest) refuse(`ci.yml has no push run on main for ${sha}`);
  if (newest.status !== 'completed') refuse(`CI for ${sha} is still ${newest.status}: ${newest.html_url}`);
  if (newest.conclusion !== 'success') refuse(`CI for ${sha} ended with ${newest.conclusion}: ${newest.html_url}`);
  return newest;
}

/**
 * What is left to do for an identified release -> { createTag, publish }.
 * state: { mainSha, onMain, ciRuns, tagSha, published, distTags }, where tagSha and published are null only when the
 * server answered "not found", and published is { commit } with commit null when it has no usable provenance.
 */
export function admit({ version, sha, distTag, tagRef }, state) {
  const tag = `v${version}`;
  if (!state.onMain) refuse(`${sha} is not part of main`);
  judgeCi(state.ciRuns, sha);
  if (state.tagSha && state.tagSha !== sha) refuse(`tag ${tag} is on ${state.tagSha}, not on ${sha}. A release tag is never moved: release a new version.`);
  if (!state.tagSha) {
    if (tagRef) refuse(`tag ${tag} no longer exists`);
    if (state.published) refuse(`${PACKAGE}@${version} is on npm, but tag ${tag} does not exist. Investigate before releasing.`);
    if (state.mainSha !== sha) refuse(`main moved to ${state.mainSha} after this run was dispatched for ${sha}. Verify the newer commit, then dispatch again with its SHA.`);
  }
  if (state.published) {
    if (state.published.commit !== sha) refuse(`${PACKAGE}@${version} is on npm already, built from ${state.published.commit ?? 'an unknown commit'}, not from ${sha}. A version is never published twice.`);
    return { createTag: false, publish: false };
  }
  for (const channel of distTag === 'next' ? ['next', 'latest'] : ['latest']) {
    const current = state.distTags[channel];
    if (current && compareVersions(version, current) <= 0) refuse(`${version} is not newer than ${current}, which "${channel}" points at`);
  }
  return { createTag: !state.tagSha, publish: true };
}

/** The commit in the provenance, or null. It counts only for this repository, this workflow and this tarball. */
export function provenanceCommit(attestations, { version, integrity }) {
  for (const { predicateType, bundle } of attestations ?? []) {
    if (predicateType !== 'https://slsa.dev/provenance/v1') continue;
    const statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
    const { externalParameters, resolvedDependencies } = statement.predicate.buildDefinition;
    const digest = `sha512-${Buffer.from(statement.subject[0].digest.sha512, 'hex').toString('base64')}`;
    const { repository, path: file } = externalParameters.workflow;
    if (statement.subject[0].name !== `pkg:npm/${PACKAGE.replace('@', '%40')}@${version}` || digest !== integrity) continue;
    if (repository !== `https://github.com/${REPOSITORY}` || file !== WORKFLOW) continue;
    return resolvedDependencies[0].digest.gitCommit ?? null;
  }
  return null;
}

// ── Reading GitHub and npm. "Not found" is an answer; every other failure stops the release. ──

async function runGh(endpoint) {
  return promisify(execFile)('gh', ['api', endpoint], { maxBuffer: 64 * 1024 * 1024 });
}
async function fetchJson(url) {
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) refuse(`${url} answered ${response.status}`);
  return response.json();
}

export function reader({ gh = runGh, json = fetchJson } = {}) {
  const api = async (endpoint, { missing = false } = {}) => {
    try {
      return JSON.parse((await gh(`repos/${REPOSITORY}/${endpoint}`)).stdout);
    } catch (error) {
      if (missing && /HTTP 404/.test(error.stderr ?? '')) return null;
      return refuse(`cannot read ${endpoint} from GitHub: ${(error.stderr || error.message).trim()}`);
    }
  };
  const npm = async (version) => {
    const doc = await json(`${REGISTRY}/${PACKAGE.replace('/', '%2F')}`);
    if (!doc?.versions || !doc['dist-tags']) refuse(`the npm registry did not answer for ${PACKAGE}`);
    const dist = doc.versions[version]?.dist;
    if (!dist) return { distTags: doc['dist-tags'], published: null };
    const answer = dist.attestations ? await json(`${REGISTRY}/-/npm/v1/attestations/${PACKAGE.replace('/', '%2F')}@${version}`) : null;
    return { distTags: doc['dist-tags'], published: { commit: provenanceCommit(answer?.attestations, { version, integrity: dist.integrity }) } };
  };
  const tagSha = async (version) => {
    let object = (await api(`git/ref/tags/v${version}`, { missing: true }))?.object;
    while (object?.type === 'tag') object = (await api(`git/tags/${object.sha}`)).object;
    return object?.sha ?? null;
  };
  return {
    npm,
    tagSha,
    hasRelease: async (version) => (await api(`releases/tags/v${version}`, { missing: true })) !== null,
    state: async ({ version, sha }) => {
      const mainSha = (await api('git/ref/heads/main')).object.sha;
      const { status } = await api(`compare/${sha}...${mainSha}`);
      const { workflow_runs: ciRuns } = await api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&branch=main&per_page=100`);
      return { mainSha, onMain: ['ahead', 'identical'].includes(status), ciRuns, tagSha: await tagSha(version), ...(await npm(version)) };
    },
  };
}

// ── Command line ──

export async function main(argv, { env = process.env, read = reader(), log = console.log, wait = sleep } = {}) {
  const [command, ...args] = argv;
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'packages/zit/package.json'), 'utf8'));
  const write = (target, values) => {
    if (target) appendFileSync(target, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
  };
  if (command === 'next-version') {
    if (args.length > 1) refuse('next-version takes one argument at most');
    return log(nextVersion(pkg.version, args[0]));
  }
  if (command === 'verify-published') {
    const [version, sha] = args;
    parseVersion(version);
    if (!SHA.test(sha ?? '')) refuse('verify-published needs a version and a full commit SHA');
    for (let attempt = 1; ; attempt += 1) {
      const { published, distTags } = await read.npm(version);
      const channel = channelOf(version);
      const behind = !distTags[channel] || compareVersions(distTags[channel], version) < 0;
      if (published?.commit === sha && !behind) return log(`${PACKAGE}@${version} was built from ${sha}; "${channel}" is ${distTags[channel]}`);
      // The registry can serve the version before its provenance and dist-tag.
      if (published?.commit && published.commit !== sha) refuse(`${PACKAGE}@${version} was built from ${published.commit}, not from ${sha}`);
      if (attempt === 6) refuse(`${PACKAGE}@${version}: ${!published ? 'not on npm' : behind ? `"${channel}" still is ${distTags[channel] ?? 'missing'}` : 'no usable provenance'}`);
      await wait(attempt * 5_000);
    }
  }
  if (command === 'status') {
    const [version] = args;
    parseVersion(version);
    const { published, distTags } = await read.npm(version);
    return log(JSON.stringify({ version, tag: await read.tagSha(version), published, distTags, githubRelease: await read.hasRelease(version) }, null, 2));
  }
  if (command !== 'identify' && command !== 'admit') refuse(`unknown command "${command ?? ''}"`);

  const { stdout: head } = await promisify(execFile)('git', ['rev-parse', 'HEAD'], { cwd: ROOT });
  const release = identify({
    event: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, githubSha: env.GITHUB_SHA, headSha: head.trim(),
    inputVersion: env.INPUT_VERSION, inputSha: env.INPUT_SHA, dryRun: env.DRY_RUN === 'true', pkg,
  });
  if (command === 'identify') {
    write(env.GITHUB_ENV, { RELEASE_VERSION: release.version, RELEASE_SHA: release.sha, DIST_TAG: release.distTag });
    write(env.GITHUB_OUTPUT, { version: release.version, sha: release.sha });
    return log(`version ${release.version}, commit ${release.sha}, dist-tag ${release.distTag} (${env.GITHUB_EVENT_NAME} on ${env.GITHUB_REF})`);
  }
  releaseNotes(readFileSync(path.join(ROOT, 'packages/zit/CHANGELOG.md'), 'utf8'), release.version);
  const { createTag, publish } = admit(release, await read.state(release));
  write(env.GITHUB_ENV, { CREATE_TAG: createTag, PUBLISH: publish });
  return log(`admitted v${release.version} on ${release.sha} (create tag: ${createTag}, publish: ${publish})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : 'release-guard: '}${error.message}`);
    process.exitCode = 1;
  });
}
