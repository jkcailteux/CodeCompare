# CodeCompare

Compare the **same feature implemented in two different repos** (local branch or
remote GitHub) and get an HTML report of where the implementations diverge in
behavior. Built for keeping multiple SDKs in parity.

It gathers the relevant files from each side, hands them to your **local Claude
CLI** for analysis, and renders a self-contained HTML report. Remote/private
repos are fetched through the `gh` CLI, so they ride on your existing GitHub
token — no extra config.

## Requirements

- Node.js ≥ 18
- [`claude`](https://docs.claude.com/en/docs/claude-code) CLI on your `PATH`
- [`gh`](https://cli.github.com/) CLI, authenticated (`gh auth status`) — only needed for remote sources
- `git` — only needed for local sources

## Install

```bash
cd CodeCompare
npm link      # exposes `codecompare` globally; or run: node src/cli.js
```

## Usage

### Web UI

```bash
npm run web    # then open http://localhost:4477
```

Local-only server (binds 127.0.0.1). Pick each repo from a dropdown (scanned
from `~/Documents/GitHub`) or type a path, choose a branch, and optionally check
specific files in the tree (or add extra include globs). Describe the feature to
focus on, hit **Analyze**, and the report renders inline with download/open
buttons. Nothing checked = all text files on that side (size-capped).

### Config file (recommended)

```bash
codecompare examples/config.example.json --out report.html
```

### Inline spec

```bash
codecompare \
  --left  local:/Users/you/repos/python-sdk@main#src/retry \
  --right remote:myorg/js-sdk@develop#src/transport \
  --left-include '**/retry*.py' \
  --right-include '**/retry*.ts' \
  --focus "retry/backoff behavior and error mapping" \
  --out report.html --json report.json
```

Side spec: `local:/path@ref#subdir` or `remote:owner/name@ref#subdir`
(`@ref` and `#subdir` optional; `ref` defaults to `HEAD`).

## Side options

| field       | applies to | meaning |
|-------------|------------|---------|
| `type`      | both       | `"local"` or `"remote"` |
| `label`     | both       | display name in the report |
| `path`      | local      | path to the git repo on disk |
| `repo`      | remote     | `owner/name` on GitHub |
| `ref`       | both       | branch, tag, or SHA (default `HEAD`) |
| `subdir`    | both       | restrict to this directory; paths reported relative to it |
| `include`   | both       | array of repo/subdir-relative globs (`**`, `*`, `?`) |

Local files are read straight from the branch (`git show <ref>:<file>`), so your
working tree is never touched. Only text-like source files are gathered, and
large files are skipped to keep the prompt within budget (omissions are noted in
the report).

## Output

- `--out` — self-contained HTML report (default `codecompare-report.html`)
- `--json` — raw analysis JSON (verdict + findings)

Each finding carries a severity, a status (`matching` / `divergent` /
`only-left` / `only-right`), what each side does, why it matters, and a
suggested reconciliation.
