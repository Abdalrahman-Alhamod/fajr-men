// Release title and notes for a tag, used by .github/workflows/release.yml (and runnable locally).
//
//   node .github/scripts/release-notes.mjs v1.9.0            → prints JSON {tag, title, body}
//   node .github/scripts/release-notes.mjs v1.9.0 --check    → also fails unless the app version files equal the tag
//
// The notes come from marketing/github/releases/<tag>.md when it exists (its first line «# …» is the title; the
// owner's note «**لقطة مقترحة…» is dropped), otherwise from the «## [X.Y.Z]» section of CHANGELOG.md. A footer links
// the live app and the full changelog. With --check, package.json, js/version.js (APP_VERSION) and sw.js (VERSION)
// must all equal the tag, and CHANGELOG.md must have a section for it: a tag pushed before the version bump fails
// instead of publishing a release whose app reports another version.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SITE = 'https://abdalrahman-alhamod.github.io/fajr-men/';
const REPO = 'https://github.com/Abdalrahman-Alhamod/fajr-men';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** The «## [X.Y.Z] — date» section of CHANGELOG.md, without its heading, or null. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
  if (end < 0) end = lines.length;
  return { heading: lines[start].replace(/^## /, ''), body: lines.slice(start + 1, end).join('\n').trim() };
}

/** Title and body for `tag` (vX.Y.Z). */
export function releaseNotes(tag) {
  const version = tag.replace(/^v/, '');
  const footer = `\n\n---\n**Open the app:** ${SITE} · **Guides:** ${SITE}guides/ · **Full changelog:** ${REPO}/blob/main/CHANGELOG.md`;
  const file = `marketing/github/releases/${tag}.md`;
  if (existsSync(join(ROOT, file))) {
    const [first, ...rest] = read(file).split('\n');
    const body = rest.filter((l) => !l.startsWith('**لقطة مقترحة')).join('\n').trim();
    return { tag, title: first.replace(/^#\s*/, '').trim() || tag, body: body + footer };
  }
  const sec = changelogSection(read('CHANGELOG.md'), version);
  if (!sec) throw new Error(`no notes for ${tag}: add ${file} or a «## [${version}]» section to CHANGELOG.md`);
  return { tag, title: tag, body: sec.body + footer };
}

/** Problems that must stop a release of `tag` (empty when the versions agree). */
export function versionProblems(tag) {
  const version = tag.replace(/^v/, '');
  const out = [];
  if (!/^\d+\.\d+\.\d+$/.test(version)) out.push(`${tag} is not vX.Y.Z`);
  const pkg = JSON.parse(read('package.json')).version;
  if (pkg !== version) out.push(`package.json version is ${pkg}`);
  const app = read('js/version.js').match(/APP_VERSION = '([^']*)'/)?.[1];
  if (app !== tag) out.push(`js/version.js APP_VERSION is ${app}`);
  const sw = read('sw.js').match(/const VERSION = '([^']*)'/)?.[1];
  if (sw !== tag) out.push(`sw.js VERSION is ${sw}`);
  if (!changelogSection(read('CHANGELOG.md'), version)) out.push(`CHANGELOG.md has no «## [${version}]» section`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tag = process.argv[2];
  if (!tag) { console.error('usage: node .github/scripts/release-notes.mjs vX.Y.Z [--check]'); process.exit(2); }
  if (process.argv.includes('--check')) {
    const bad = versionProblems(tag);
    if (bad.length) { console.error(`Release ${tag} refused:\n- ${bad.join('\n- ')}`); process.exit(1); }
  }
  process.stdout.write(JSON.stringify(releaseNotes(tag)) + '\n');
}
