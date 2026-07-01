#!/usr/bin/env node
// CodeCompare — compare a feature/directory across two repos (local branch or
// remote GitHub) with the local Claude CLI, and emit an HTML divergence report.
//
// Usage:
//   codecompare <config.json> [--out report.html] [--json report.json] [--model <id>]
//   codecompare --left <spec> --right <spec> [options]
//
// A side <spec> is:  local:/path/to/repo@ref   or   remote:owner/name@ref
// with optional  #subdir  and  include globs via --left-include / --right-include.

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gatherSide } from './sources.js';
import { buildPrompt } from './prompt.js';
import { analyze } from './claude.js';
import { renderReport } from './report.js';

function parseArgs(argv) {
  const opts = { include: {} };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opts.out = argv[++i];
    else if (a === '--json') opts.json = argv[++i];
    else if (a === '--model') opts.model = argv[++i];
    else if (a === '--title') opts.title = argv[++i];
    else if (a === '--focus') opts.focus = argv[++i];
    else if (a === '--left') opts.left = argv[++i];
    else if (a === '--right') opts.right = argv[++i];
    else if (a === '--left-include') (opts.include.left ||= []).push(argv[++i]);
    else if (a === '--right-include') (opts.include.right ||= []).push(argv[++i]);
    else if (a === '-h' || a === '--help') opts.help = true;
    else positional.push(a);
  }
  opts.config = positional[0];
  return opts;
}

// Parse "local:/path@ref#subdir" or "remote:owner/name@ref#subdir".
function parseSpec(spec, label, include) {
  let type = 'local';
  let rest = spec;
  const m = /^(local|remote):(.*)$/.exec(spec);
  if (m) {
    type = m[1];
    rest = m[2];
  }
  let subdir;
  const hash = rest.indexOf('#');
  if (hash !== -1) {
    subdir = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  let ref;
  const at = rest.lastIndexOf('@');
  if (at > 0) {
    ref = rest.slice(at + 1);
    rest = rest.slice(0, at);
  }
  const side = { type, label, ref, subdir, include };
  if (type === 'remote') side.repo = rest;
  else side.path = resolve(rest);
  return side;
}

async function loadConfig(opts) {
  if (opts.config) {
    const raw = await readFile(opts.config, 'utf8');
    return JSON.parse(raw);
  }
  if (opts.left && opts.right) {
    return {
      title: opts.title || 'CodeCompare Report',
      instructions: opts.focus,
      left: parseSpec(opts.left, 'left', opts.include.left),
      right: parseSpec(opts.right, 'right', opts.include.right),
    };
  }
  return null;
}

const HELP = `CodeCompare — cross-repo feature comparison via the Claude CLI

Usage:
  codecompare <config.json> [options]
  codecompare --left <spec> --right <spec> [options]

Side spec:  local:/path/to/repo@ref#subdir   |   remote:owner/name@ref#subdir

Options:
  --out <file>          HTML report path (default: codecompare-report.html)
  --json <file>         also write the raw analysis JSON
  --model <id>          Claude model to use (passed to claude --model)
  --title <text>        report title (spec mode)
  --focus <text>        what to focus the comparison on (spec mode)
  --left-include <glob>  repo-relative glob to include (repeatable)
  --right-include <glob> repo-relative glob to include (repeatable)
  -h, --help            show this help

Config file: see examples/config.example.json`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const config = await loadConfig(opts);
  if (!config) {
    console.error('error: provide a config file or both --left and --right.\n');
    console.error(HELP);
    process.exit(1);
  }
  if (opts.model) config.model = opts.model;

  // Fill defaults / labels.
  config.left.label ||= config.left.repo || config.left.path || 'left';
  config.right.label ||= config.right.repo || config.right.path || 'right';

  const leftMeta = config.left.type === 'remote'
    ? `${config.left.repo} @ ${config.left.ref || 'HEAD'}`
    : `${config.left.path} @ ${config.left.ref || 'HEAD'}`;
  const rightMeta = config.right.type === 'remote'
    ? `${config.right.repo} @ ${config.right.ref || 'HEAD'}`
    : `${config.right.path} @ ${config.right.ref || 'HEAD'}`;

  console.error(`Gathering LEFT  (${leftMeta}) ...`);
  const leftFiles = await gatherSide(config.left);
  console.error(`  ${leftFiles.length} file(s)`);

  console.error(`Gathering RIGHT (${rightMeta}) ...`);
  const rightFiles = await gatherSide(config.right);
  console.error(`  ${rightFiles.length} file(s)`);

  if (leftFiles.length === 0 && rightFiles.length === 0) {
    console.error('error: no files matched on either side (check subdir / include globs).');
    process.exit(1);
  }

  const prompt = buildPrompt({ config, leftMeta, rightMeta, leftFiles, rightFiles });

  console.error('Analyzing with Claude CLI ...');
  const analysis = await analyze(prompt, config.model);

  const generatedAt = new Date().toISOString();
  const html = renderReport({ config, analysis, leftFiles, rightFiles, generatedAt });

  const outPath = resolve(opts.out || 'codecompare-report.html');
  await writeFile(outPath, html, 'utf8');
  console.error(`\nReport written: ${outPath}`);
  console.error(`Verdict: ${analysis.verdict} — ${(analysis.findings || []).length} finding(s)`);

  if (opts.json) {
    const jsonPath = resolve(opts.json);
    await writeFile(jsonPath, JSON.stringify(analysis, null, 2), 'utf8');
    console.error(`JSON written:   ${jsonPath}`);
  }
}

main().catch((e) => {
  console.error(`\nerror: ${e.message}`);
  process.exit(1);
});
