// Gather files for one side of a comparison.
// A side is either a local git repo (read at a ref, without touching the
// working tree) or a remote GitHub repo (fetched via the `gh` CLI, which
// carries the user's token so private repos work).

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { matchAny } from './glob.js';

const exec = promisify(execFile);

const DEFAULT_MAX_FILE_BYTES = 200 * 1024; // skip files bigger than this
const TEXT_EXT = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java',
  'kt', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'scala', 'sh',
  'json', 'yaml', 'yml', 'toml', 'xml', 'md', 'txt', 'sql', 'proto', 'gradle',
]);

export function isProbablyText(path) {
  const ext = path.split('.').pop().toLowerCase();
  return TEXT_EXT.has(ext);
}

function stripPrefix(path, prefix) {
  if (!prefix) return path;
  const p = prefix.replace(/^\/+|\/+$/g, '');
  if (!p) return path;
  return path.startsWith(p + '/') ? path.slice(p.length + 1) : path;
}

// ---- Local git ----

async function gatherLocal(side) {
  const { path: repoPath, ref = 'HEAD', include, subdir } = side;
  if (!repoPath) throw new Error(`local side "${side.label}" needs a "path"`);

  // Verify the ref exists.
  try {
    await exec('git', ['-C', repoPath, 'rev-parse', '--verify', `${ref}^{commit}`]);
  } catch {
    throw new Error(`ref "${ref}" not found in ${repoPath}`);
  }

  const { stdout } = await exec(
    'git',
    ['-C', repoPath, 'ls-tree', '-r', '--name-only', ref],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  let paths = stdout.split('\n').filter(Boolean);

  const sub = subdir ? subdir.replace(/^\/+|\/+$/g, '') : '';
  if (sub) paths = paths.filter((p) => p === sub || p.startsWith(sub + '/'));

  const files = [];
  for (const p of paths) {
    const rel = stripPrefix(p, sub);
    if (!matchAny(rel, include)) continue;
    if (!isProbablyText(p)) continue;
    try {
      const { stdout: content } = await exec(
        'git',
        ['-C', repoPath, 'show', `${ref}:${p}`],
        { maxBuffer: 32 * 1024 * 1024 },
      );
      if (Buffer.byteLength(content) > DEFAULT_MAX_FILE_BYTES) continue;
      files.push({ path: rel, content });
    } catch {
      // unreadable blob (submodule, symlink) — skip
    }
  }
  return files;
}

// ---- Remote GitHub via gh ----

async function gh(args) {
  const { stdout } = await exec('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function gatherRemote(side) {
  const { repo, ref = 'HEAD', include, subdir } = side;
  if (!repo) throw new Error(`remote side "${side.label}" needs a "repo" (owner/name)`);

  // Resolve ref to a commit sha, then list the tree recursively.
  let sha;
  try {
    sha = JSON.parse(await gh(['api', `repos/${repo}/commits/${ref}`])).sha;
  } catch (e) {
    throw new Error(`cannot resolve ${repo}@${ref} via gh (auth? repo access?): ${e.message}`);
  }

  const tree = JSON.parse(await gh(['api', `repos/${repo}/git/trees/${sha}?recursive=1`]));
  if (tree.truncated) {
    console.warn(`  warning: tree for ${repo}@${ref} is truncated by GitHub; some files may be missing`);
  }

  let entries = tree.tree.filter((e) => e.type === 'blob');
  const sub = subdir ? subdir.replace(/^\/+|\/+$/g, '') : '';
  if (sub) entries = entries.filter((e) => e.path === sub || e.path.startsWith(sub + '/'));

  const files = [];
  for (const e of entries) {
    const rel = stripPrefix(e.path, sub);
    if (!matchAny(rel, include)) continue;
    if (!isProbablyText(e.path)) continue;
    if (e.size != null && e.size > DEFAULT_MAX_FILE_BYTES) continue;
    try {
      const blob = JSON.parse(await gh(['api', `repos/${repo}/git/blobs/${e.sha}`]));
      const content = Buffer.from(blob.content, blob.encoding || 'base64').toString('utf8');
      files.push({ path: rel, content });
    } catch {
      // skip unreadable blob
    }
  }
  return files;
}

export async function gatherSide(side) {
  const files = side.type === 'remote' ? await gatherRemote(side) : await gatherLocal(side);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}
