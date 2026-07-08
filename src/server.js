#!/usr/bin/env node
// CodeCompare web UI — a small local HTTP server that wraps the same pipeline
// as the CLI (gather → prompt → Claude CLI → HTML report) behind a browser
// page. Binds to localhost only; it reads local git repos on your disk.
//
// Usage:  node src/server.js   (or: npm run web)   then open http://localhost:4477

import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gatherSide, isProbablyText } from './sources.js';
import { buildPrompt } from './prompt.js';
import { analyze } from './claude.js';
import { renderReport } from './report.js';

const exec = promisify(execFile);

const PORT = Number(process.env.PORT) || 4477;
const DEFAULT_REPOS_ROOT = join(homedir(), 'Documents', 'GitHub');
const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((res, rej) => {
    let data = '';
    req.on('data', (d) => {
      data += d;
      if (data.length > 1024 * 1024) rej(new Error('request body too large'));
    });
    req.on('end', () => res(data));
    req.on('error', rej);
  });
}

async function isGitRepo(path) {
  try {
    const s = await stat(join(path, '.git'));
    return s.isDirectory() || s.isFile(); // .git file = worktree/submodule
  } catch {
    return false;
  }
}

// ---- API handlers ----

// GET /api/repos?root=  → git repos directly under root (default ~/Documents/GitHub)
async function apiRepos(url) {
  const root = resolve(url.searchParams.get('root') || DEFAULT_REPOS_ROOT);
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (e) {
    throw new Error(`cannot read ${root}: ${e.message}`);
  }
  const repos = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const full = join(root, e.name);
    if (await isGitRepo(full)) repos.push({ name: e.name, path: full });
  }
  repos.sort((a, b) => a.name.localeCompare(b.name));
  return { root, repos };
}

// GET /api/branches?path=  → local + remote branch names, current first
async function apiBranches(url) {
  const path = url.searchParams.get('path');
  if (!path) throw new Error('missing "path"');
  if (!(await isGitRepo(resolve(path)))) throw new Error(`not a git repo: ${path}`);

  const { stdout: cur } = await exec('git', ['-C', path, 'rev-parse', '--abbrev-ref', 'HEAD']);
  const current = cur.trim();

  const { stdout } = await exec('git', [
    '-C', path, 'for-each-ref', 'refs/heads', 'refs/remotes',
    '--format=%(refname:short)',
  ]);
  const seen = new Set();
  const branches = [];
  for (const b of stdout.split('\n').filter(Boolean)) {
    if (b.endsWith('/HEAD')) continue;
    if (seen.has(b)) continue;
    seen.add(b);
    branches.push(b);
  }
  // Current branch first, then local heads before remotes (for-each-ref already
  // lists heads first), alphabetical within each group.
  branches.sort((a, b) => {
    if (a === current) return -1;
    if (b === current) return 1;
    const ar = a.includes('/') ? 1 : 0;
    const br = b.includes('/') ? 1 : 0;
    return ar - br || a.localeCompare(b);
  });
  return { current, branches };
}

// GET /api/files?path=&ref=  → text-like file paths at that ref
async function apiFiles(url) {
  const path = url.searchParams.get('path');
  const ref = url.searchParams.get('ref') || 'HEAD';
  if (!path) throw new Error('missing "path"');

  try {
    await exec('git', ['-C', path, 'rev-parse', '--verify', `${ref}^{commit}`]);
  } catch {
    throw new Error(`ref "${ref}" not found in ${path}`);
  }
  const { stdout } = await exec(
    'git',
    ['-C', path, 'ls-tree', '-r', '--name-only', ref],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const files = stdout.split('\n').filter(Boolean).filter(isProbablyText);
  return { ref, files };
}

// POST /api/analyze — streams NDJSON progress lines, ends with the report.
// Body: { title, focus, model, left: {path, ref, include}, right: {...} }
async function apiAnalyze(req, res) {
  const body = JSON.parse(await readBody(req));
  for (const key of ['left', 'right']) {
    const side = body[key];
    if (!side || !side.path) throw new Error(`missing "${key}.path"`);
  }

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  const emit = (obj) => res.write(JSON.stringify(obj) + '\n');

  const mkSide = (s, fallback) => ({
    type: 'local',
    path: resolve(s.path),
    ref: s.ref || 'HEAD',
    include: s.include && s.include.length ? s.include : undefined,
    label: s.label || `${s.path.split('/').filter(Boolean).pop() || fallback}@${s.ref || 'HEAD'}`,
  });

  const config = {
    title: body.title || 'CodeCompare Report',
    instructions: body.focus || undefined,
    model: body.model || undefined,
    left: mkSide(body.left, 'left'),
    right: mkSide(body.right, 'right'),
  };

  try {
    emit({ phase: 'gather-left', label: config.left.label });
    const leftFiles = await gatherSide(config.left);
    emit({ phase: 'gather-right', label: config.right.label, leftCount: leftFiles.length });
    const rightFiles = await gatherSide(config.right);

    if (leftFiles.length === 0 && rightFiles.length === 0) {
      throw new Error('no files matched on either side (check branch / selected files)');
    }

    const leftMeta = `${config.left.path} @ ${config.left.ref}`;
    const rightMeta = `${config.right.path} @ ${config.right.ref}`;
    const prompt = buildPrompt({ config, leftMeta, rightMeta, leftFiles, rightFiles });

    emit({ phase: 'analyze', leftCount: leftFiles.length, rightCount: rightFiles.length });
    const analysis = await analyze(prompt, config.model);

    const generatedAt = new Date().toISOString();
    const html = renderReport({ config, analysis, leftFiles, rightFiles, generatedAt });
    emit({ phase: 'done', analysis, reportHtml: html });
  } catch (e) {
    emit({ phase: 'error', message: e.message });
  }
  res.end();
}

// ---- Server ----

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(join(WEB_DIR, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } else if (req.method === 'GET' && url.pathname === '/api/repos') {
      sendJson(res, 200, await apiRepos(url));
    } else if (req.method === 'GET' && url.pathname === '/api/branches') {
      sendJson(res, 200, await apiBranches(url));
    } else if (req.method === 'GET' && url.pathname === '/api/files') {
      sendJson(res, 200, await apiFiles(url));
    } else if (req.method === 'POST' && url.pathname === '/api/analyze') {
      await apiAnalyze(req, res);
    } else {
      sendJson(res, 404, { error: 'not found' });
    }
  } catch (e) {
    if (!res.headersSent) sendJson(res, 400, { error: e.message });
    else res.end();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`CodeCompare web UI: http://localhost:${PORT}`);
});
