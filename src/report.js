// Render a self-contained HTML report from the analysis JSON.

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const VERDICT_LABEL = {
  equivalent: 'Equivalent',
  'minor-divergence': 'Minor divergence',
  'major-divergence': 'Major divergence',
};

const SEV_ORDER = { high: 0, medium: 1, low: 2, info: 3 };

function sideMeta(side) {
  if (side.type === 'remote') return `${side.repo} @ ${side.ref || 'HEAD'}`;
  return `${side.path} @ ${side.ref || 'HEAD'}`;
}

export function renderReport({ config, analysis, leftFiles, rightFiles, generatedAt }) {
  const findings = [...(analysis.findings || [])].sort(
    (a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9),
  );

  const counts = findings.reduce((m, f) => {
    m[f.status] = (m[f.status] || 0) + 1;
    return m;
  }, {});

  const rows = findings
    .map(
      (f) => `
      <tr class="status-${esc(f.status)}">
        <td><span class="badge sev-${esc(f.severity)}">${esc(f.severity)}</span></td>
        <td><span class="badge st-${esc(f.status)}">${esc(f.status)}</span></td>
        <td class="area">${esc(f.area)}</td>
        <td>${esc(f.left)}</td>
        <td>${esc(f.right)}</td>
        <td>
          <div class="detail">${esc(f.detail)}</div>
          ${f.recommendation ? `<div class="rec"><strong>Fix:</strong> ${esc(f.recommendation)}</div>` : ''}
        </td>
      </tr>`,
    )
    .join('');

  const fileList = (files) =>
    files.length
      ? `<ul>${files.map((f) => `<li>${esc(f.path)}</li>`).join('')}</ul>`
      : '<em>none</em>';

  const verdict = analysis.verdict || 'unknown';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CodeCompare — ${esc(config.title || 'Report')}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; background: #0f1115; color: #e6e6e6; }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 32px 24px 64px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  .sub { color: #9aa4b2; margin: 0 0 24px; font-size: 13px; }
  .sides { display: flex; gap: 16px; margin: 0 0 24px; flex-wrap: wrap; }
  .side { flex: 1 1 340px; background: #171a21; border: 1px solid #262c38; border-radius: 10px; padding: 16px; }
  .side h3 { margin: 0 0 8px; font-size: 15px; }
  .side code { color: #7fd1ff; font-size: 12px; word-break: break-all; }
  .side ul { margin: 8px 0 0; padding-left: 18px; color: #b7c0cc; font-size: 12px; max-height: 180px; overflow: auto; }
  .verdict { display: inline-block; padding: 6px 14px; border-radius: 999px; font-weight: 600; font-size: 14px; }
  .v-equivalent { background: #123a24; color: #6ee7a0; }
  .v-minor-divergence { background: #3a3312; color: #f5d76e; }
  .v-major-divergence { background: #3a1717; color: #ff8080; }
  .v-unknown { background: #2a2f3a; color: #b7c0cc; }
  .summary { background: #171a21; border: 1px solid #262c38; border-radius: 10px; padding: 16px 20px; margin: 16px 0 28px; }
  .counts { color: #9aa4b2; font-size: 13px; margin-top: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; vertical-align: top; padding: 10px 10px; border-bottom: 1px solid #262c38; }
  th { color: #9aa4b2; font-weight: 600; position: sticky; top: 0; background: #0f1115; }
  td.area { font-weight: 600; }
  .detail { color: #cdd3dc; }
  .rec { margin-top: 6px; color: #8fd7a6; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; white-space: nowrap; }
  .sev-high { background: #3a1717; color: #ff8080; }
  .sev-medium { background: #3a3312; color: #f5d76e; }
  .sev-low { background: #1d2a3a; color: #7fb6ff; }
  .sev-info { background: #24262b; color: #9aa4b2; }
  .st-divergent { background: #3a1717; color: #ff9d9d; }
  .st-matching { background: #123a24; color: #6ee7a0; }
  .st-only-left, .st-only-right { background: #33243a; color: #d3a6ff; }
  tr.status-matching { opacity: .82; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${esc(config.title || 'CodeCompare Report')}</h1>
  <p class="sub">Generated ${esc(generatedAt)}${config.instructions ? ' · Focus: ' + esc(config.instructions) : ''}</p>

  <div class="sides">
    <div class="side">
      <h3>LEFT — ${esc(config.left.label)}</h3>
      <code>${esc(sideMeta(config.left))}</code>
      ${fileList(leftFiles)}
    </div>
    <div class="side">
      <h3>RIGHT — ${esc(config.right.label)}</h3>
      <code>${esc(sideMeta(config.right))}</code>
      ${fileList(rightFiles)}
    </div>
  </div>

  <div>
    <span class="verdict v-${esc(verdict)}">${esc(VERDICT_LABEL[verdict] || verdict)}</span>
  </div>

  <div class="summary">
    ${esc(analysis.summary)}
    <div class="counts">
      ${findings.length} finding(s):
      ${counts.divergent || 0} divergent ·
      ${counts.matching || 0} matching ·
      ${(counts['only-left'] || 0) + (counts['only-right'] || 0)} one-sided
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Severity</th><th>Status</th><th>Area</th>
        <th>${esc(config.left.label)}</th><th>${esc(config.right.label)}</th><th>Detail</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="6"><em>No findings returned.</em></td></tr>'}
    </tbody>
  </table>
</div>
</body>
</html>`;
}
