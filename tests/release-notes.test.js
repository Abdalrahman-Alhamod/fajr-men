// The release workflow's notes and version gate (.github/scripts/release-notes.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changelogSection, releaseNotes, versionProblems } from '../.github/scripts/release-notes.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

test('the current version passes the release gate', () => {
  assert.deepEqual(versionProblems(`v${pkg}`), []);
});

test('a tag that is not the app version is refused, with every mismatch named', () => {
  const bad = versionProblems('v99.0.0');
  assert.ok(bad.some((p) => p.startsWith('package.json')));
  assert.ok(bad.some((p) => p.startsWith('js/version.js')));
  assert.ok(bad.some((p) => p.startsWith('sw.js')));
  assert.ok(bad.some((p) => p.startsWith('CHANGELOG.md')));
  assert.ok(versionProblems('v1.2').some((p) => p.includes('not vX.Y.Z')));
});

test('changelogSection takes one version, up to the next heading', () => {
  const md = '# Changelog\n\n## [Unreleased]\n\n## [2.0.0] — d\n\n### Added\n- a\n\n## [1.0.0] — d\n- old\n';
  assert.deepEqual(changelogSection(md, '2.0.0'), { heading: '[2.0.0] — d', body: '### Added\n- a' });
  assert.equal(changelogSection(md, '1.0.0').body, '- old');
  assert.equal(changelogSection(md, '3.0.0'), null);
});

test('notes for the current version: a title, no owner note, a footer with the live app', () => {
  const n = releaseNotes(`v${pkg}`);
  assert.ok(n.title.length > 0);
  assert.ok(!n.body.includes('لقطة مقترحة'));
  assert.ok(n.body.includes('https://abdalrahman-alhamod.github.io/fajr-men/'));
});
