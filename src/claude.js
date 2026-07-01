// Invoke the local Claude CLI in non-interactive print mode and extract the
// JSON analysis from its response.

import { spawn } from 'node:child_process';

function runClaude(prompt, model) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'json'];
    if (model) args.push('--model', model);
    const child = spawn('claude', args, { stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => reject(new Error(`failed to launch claude CLI: ${e.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`claude CLI exited ${code}: ${stderr.trim() || stdout.trim()}`));
      } else {
        resolve(stdout);
      }
    });

    child.stdin.write(prompt);
    child.stdin.end();
  });
}

// Pull the first balanced JSON object out of a text blob.
function extractJson(text) {
  const start = text.indexOf('{');
  if (start === -1) throw new Error('no JSON object found in model output');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  throw new Error('unbalanced JSON in model output');
}

export async function analyze(prompt, model) {
  const raw = await runClaude(prompt, model);

  // `claude --output-format json` wraps the reply: { type, result, ... }.
  let inner;
  try {
    inner = JSON.parse(raw).result ?? raw;
  } catch {
    inner = raw; // fall back to treating stdout as the reply itself
  }

  return extractJson(inner);
}
