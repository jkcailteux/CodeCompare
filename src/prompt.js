// Build the prompt handed to the Claude CLI.
// Bundles both sides' files with per-file and total size caps, and asks for a
// strict JSON response describing behavioral/implementation divergence.

const TOTAL_BUDGET_BYTES = 400 * 1024; // per side, before we start truncating

function renderSide(label, meta, files) {
  let out = `## SIDE: ${label}\n`;
  out += `- source: ${meta}\n`;
  out += `- files: ${files.length}\n\n`;

  let used = 0;
  const skipped = [];
  for (const f of files) {
    const size = Buffer.byteLength(f.content);
    if (used + size > TOTAL_BUDGET_BYTES) {
      skipped.push(f.path);
      continue;
    }
    used += size;
    out += `### FILE: ${f.path}\n\`\`\`\n${f.content}\n\`\`\`\n\n`;
  }
  if (skipped.length) {
    out += `> NOTE: ${skipped.length} file(s) omitted for size: ${skipped.join(', ')}\n\n`;
  }
  return out;
}

const SCHEMA = `{
  "verdict": "equivalent" | "minor-divergence" | "major-divergence",
  "summary": "2-4 sentence plain-English overview of how the two implementations compare",
  "findings": [
    {
      "area": "short label for the behavior/component, e.g. 'retry backoff'",
      "status": "matching" | "divergent" | "only-left" | "only-right",
      "severity": "high" | "medium" | "low" | "info",
      "left": "what the LEFT side does (or null)",
      "right": "what the RIGHT side does (or null)",
      "detail": "explanation of the divergence and why it matters",
      "recommendation": "concrete suggestion to reconcile, or null"
    }
  ]
}`;

export function buildPrompt({ config, leftMeta, rightMeta, leftFiles, rightFiles }) {
  const focus = config.instructions
    ? `\nUser focus for this comparison:\n${config.instructions}\n`
    : '';

  return `You are comparing the same feature implemented in two different code repositories (two SDKs).
Your job: determine whether the two implementations behave the same, and identify any divergence in behavior or implementation.
${focus}
Compare LEFT ("${config.left.label}") against RIGHT ("${config.right.label}").
Focus on OBSERVABLE BEHAVIOR: API surface, defaults, control flow, error handling, edge cases, retry/timeout/pagination logic, validation, and naming that affects consumers. Note structural/stylistic differences only when they change behavior.

For each meaningful point of comparison emit a finding. Use status:
- "matching" when both sides behave equivalently (include the notable ones, briefly)
- "divergent" when behavior differs
- "only-left" / "only-right" when a capability exists on just one side

Respond with ONLY a single JSON object, no prose, no markdown fences, matching exactly this shape:
${SCHEMA}

${renderSide(config.left.label, leftMeta, leftFiles)}
${renderSide(config.right.label, rightMeta, rightFiles)}`;
}
