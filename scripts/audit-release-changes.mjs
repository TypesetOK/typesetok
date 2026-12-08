import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { parseChangelogMarkdown } from './sync-changelog.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runGit(args) {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).trim();
}

export function findPreviousReleaseTag(targetTag) {
  const raw = runGit(['tag', '--sort=-v:refname']);
  const tags = raw
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+/.test(t));

  if (tags.length === 0) return null;
  const normalizedTarget = targetTag ? (targetTag.startsWith('v') ? targetTag : `v${targetTag}`) : '';
  return tags.find((t) => t !== normalizedTarget) || null;
}

export function classifyCommit(subject) {
  const match = subject.match(/^[a-z]+\(([^)]+)\):/i);
  const scope = match ? match[1].toLowerCase() : '';
  if (/\b(ui|tok-ui|story-editor)\b/.test(scope)) return 'ui';
  if (/\btypeset\b/.test(scope)) return 'typeset';
  if (/\bpdf\b/.test(scope)) return 'pdf';
  if (/\bcore\b/.test(scope)) return 'core';
  if (/\b(desktop|engine-service)\b/.test(scope)) return 'desktop';
  return 'other';
}

export function getCommitsSinceTag(prevTag, headRef = 'HEAD') {
  const range = prevTag ? `${prevTag}..${headRef}` : headRef;
  const raw = runGit(['log', range, '--oneline', '--no-merges']);
  if (!raw) return [];
  return raw.split(/\r?\n/).filter(Boolean).map((line) => {
    const spaceIdx = line.indexOf(' ');
    const hash = spaceIdx === -1 ? line : line.slice(0, spaceIdx);
    const subject = spaceIdx === -1 ? '' : line.slice(spaceIdx + 1);
    return { hash, subject, area: classifyCommit(subject) };
  });
}

export function auditReleaseScope({ targetVersion, strict = false } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = (targetVersion || pkg.version).replace(/^v/i, '');
  const targetTag = `v${version}`;
  const prevTag = findPreviousReleaseTag(targetTag);
  const commits = getCommitsSinceTag(prevTag);

  const byArea = { ui: [], typeset: [], pdf: [], core: [], desktop: [], other: [] };
  for (const c of commits) {
    byArea[c.area].push(c);
  }

  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const entries = parseChangelogMarkdown(fs.readFileSync(changelogPath, 'utf8'));
  const entry = entries.find((e) => e.version === version) || null;

  const warnings = [];
  if (!entry) {
    warnings.push(`Missing manual CHANGELOG.md entry for version ${version}. Auto-generated commit notes are disallowed.`);
  } else {
    if (!entry.title?.he && !entry.title?.en) {
      warnings.push(`CHANGELOG entry ${version} is missing a manually written Title.`);
    }
    if (!entry.summary?.he && !entry.summary?.en) {
      warnings.push(`CHANGELOG entry ${version} is missing a manually written Summary.`);
    }
    if (!entry.changes || entry.changes.length === 0) {
      warnings.push(`CHANGELOG entry ${version} is missing ### Changes (full improvements and bugfixes for release notes).`);
    }
    const combinedText = [
      entry.title?.he, entry.title?.en,
      entry.summary?.he, entry.summary?.en,
      ...(entry.highlights || []).flatMap((h) => [h.title?.he, h.title?.en, h.description?.he, h.description?.en]),
      ...(entry.changes || []).flatMap((c) => [c.text?.he, c.text?.en])
    ].filter(Boolean).join('\n');

    const uiFeatCount = byArea.ui.filter((c) => /^(feat|style)\(/i.test(c.subject)).length;
    if (uiFeatCount > 0 && !/(ui|ממשק|TopSystemBar|SpreadCanvas|ContextualInspector|Modal|Theme)/i.test(combinedText)) {
      warnings.push(`Found ${uiFeatCount} UI feature/style commit(s) since ${prevTag || 'start'}, but CHANGELOG entry does not mention UI changes.`);
    }
    if (uiFeatCount >= 5 && entry.importance !== 'major') {
      warnings.push(`Found ${uiFeatCount} UI feature/style commits since ${prevTag || 'start'}, consider setting Importance: major with Highlights.`);
    }
    if (entry.importance === 'major' && (!entry.highlights || entry.highlights.length === 0)) {
      warnings.push(`Major release ${version} is missing ### Highlights for the in-app popup.`);
    }
  }

  return { version, targetTag, prevTag, commits, byArea, entry, warnings };
}

function runCli() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const targetVersion = args.find((a) => !a.startsWith('--'));
  const res = auditReleaseScope({ targetVersion, strict });

  console.log(`[RELEASE-AUDIT] Target: ${res.targetTag} | Previous release tag: ${res.prevTag || '(none)'}`);
  console.log(`[RELEASE-AUDIT] Total non-merge commits since ${res.prevTag || 'initial commit'}: ${res.commits.length}`);
  console.log(
    `[RELEASE-AUDIT] Breakdown -> ui: ${res.byArea.ui.length}, typeset: ${res.byArea.typeset.length}, ` +
    `pdf: ${res.byArea.pdf.length}, core: ${res.byArea.core.length}, desktop: ${res.byArea.desktop.length}, other: ${res.byArea.other.length}`
  );

  if (res.warnings.length > 0) {
    for (const w of res.warnings) {
      console.warn(`[RELEASE-AUDIT] WARNING: ${w}`);
    }
    if (strict) {
      process.exit(1);
    }
  } else {
    console.log('[RELEASE-AUDIT] CHANGELOG entry covers the full release range cleanly.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runCli();
}
