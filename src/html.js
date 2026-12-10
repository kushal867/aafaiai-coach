import { agentLabel, costCoverage, fmtTokens, usd } from './report.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
const date = (value) => {
  const parsed = new Date(value);
  return value != null && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '—';
};
const context = (value) => value == null ? '—' : fmtTokens(value);
const table = (headers, rows, label) => `<div class="table-wrap" role="region" tabindex="0" aria-label="${escape(label)}"><table>
  <thead><tr>${headers.map((h) => `<th scope="col">${escape(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;

function finding(label, headers, rows) {
  return `<section><h2>${label}</h2>${rows.length ? table(headers, rows, label) : '<p class="empty">No matching activity.</p>'}</section>`;
}

function sessionDetails(s) {
  const rows = s.contextSamples.map((sample, i) => [i + 1, date(sample.timestamp), sample.model || '—', sample.inputTokens.toLocaleString('en-US')]);
  return `<details>
    <summary>
      <span><strong>${escape(s.title || s.id)}</strong><small>${escape(agentLabel(s.agent))} · ${escape(s.project)} · ${date(s.start).slice(0, 10)}</small></span>
      <span class="session-stat">${usd(s.costUSD)}<small>${s.turns} requests · ${context(s.avgContext)} avg. input</small></span>
    </summary>
    ${rows.length ? table(['Request', 'Time (UTC)', 'Model', 'Input tokens'], rows, 'Context by request') : '<p class="empty">No recorded token usage.</p>'}
  </details>`;
}

export function buildHtmlReport(result, options) {
  const { totals, projects, sessions, previous } = result;
  const allInput = totals.input + totals.cacheRead + totals.cacheWrite;
  const descriptions = [
    options.days ? `Last ${options.days} days` : 'All time',
    options.project && `Project contains “${options.project}”`,
    'Generated locally',
  ].filter(Boolean);
  const metrics = [
    ['Recorded cost', usd(totals.costUSD), costCoverage(totals)],
    ['Sessions', totals.sessions, `Across ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`],
    ['Model requests', totals.turns.toLocaleString('en-US'), `${fmtTokens(allInput + totals.output)} tokens in and out`],
    ['Cached input', allInput ? `${Math.round(totals.cacheRead / allInput * 100)}%` : '—', 'Share of input tokens'],
  ];
  const comparison = previous ? finding('Period comparison', ['Metric', 'Previous period', 'Current period'], [
    ['Sessions', previous.sessions, totals.sessions],
    ['Model requests', previous.turns, totals.turns],
    ['Recorded cost', usd(previous.costUSD), usd(totals.costUSD)],
    ['Sessions with recorded cost', costCoverage(previous), costCoverage(totals)],
  ]) : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>aafaiai coach | Session report</title>
<style>
  :root { color-scheme: light; --bg: #f8fafc; --surface: #fff; --text: #142242; --muted: #475569; --blue: #1e40af; --line: #dce6f5; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 1rem/1.55 system-ui, sans-serif; }
  main, footer { width: min(100% - 2rem, 70rem); margin: auto; }
  header { padding: 3rem 0 1.5rem; border-bottom: 1px solid var(--line); }
  header p, h1, h2 { margin: 0; }
  .brand { font-weight: 750; color: var(--blue); }
  h1 { margin-top: .25rem; font-size: clamp(2.2rem, 6vw, 3.8rem); line-height: 1.12; letter-spacing: -.04em; }
  h2 { padding: 1rem 1.15rem .65rem; font-size: 1.28rem; }
  .meta { color: var(--muted); margin-top: .6rem; overflow-wrap: anywhere; }
  nav { display: flex; flex-wrap: wrap; gap: .3rem 1.25rem; margin-top: .8rem; }
  nav a { color: var(--blue); display: inline-flex; align-items: center; min-height: 44px; }
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: .75rem; padding: 1.25rem 0; margin: 0; }
  .metrics div, section { background: var(--surface); border: 1px solid var(--line); border-radius: .7rem; }
  .metrics div { padding: 1rem 1.15rem; }
  dt, small { color: var(--muted); }
  dd { margin: .15rem 0; color: var(--blue); font-size: clamp(1.25rem, 3vw, 1.8rem); font-weight: 750; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  small { display: block; font-size: .86rem; overflow-wrap: anywhere; }
  dd small { margin-top: .15rem; font-weight: 400; }
  section { margin-bottom: 1rem; }
  .table-wrap { max-width: 100%; overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; text-align: left; font-variant-numeric: tabular-nums; }
  th, td { padding: .55rem 1.15rem; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
  th { color: var(--muted); font-size: .85rem; background: var(--bg); overflow-wrap: normal; }
  #projects td:first-child { min-width: 9rem; }
  #projects td:not(:first-child), #projects th:not(:first-child) { white-space: nowrap; }
  tr:last-child td { border-bottom: 0; }
  .empty, .section-note { margin: 0; padding: 0 1.15rem .9rem; color: var(--muted); }
  details { border-top: 1px solid var(--line); }
  summary { cursor: pointer; padding: .75rem 1.15rem; min-height: 44px; }
  summary:hover { background: var(--bg); }
  summary span { display: inline-block; vertical-align: top; max-width: 100%; overflow-wrap: anywhere; }
  .session-stat { float: right; text-align: right; margin-left: .75rem; }
  summary::after { content: ''; display: block; clear: both; }
  details .empty { padding-top: .5rem; }
  .findings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 27rem), 1fr)); gap: 0 1rem; align-items: start; }
  .findings > section { min-width: 0; }
  footer { color: var(--muted); padding: 1rem 0 2rem; }
  :focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  @media (max-width: 39rem) {
    .metrics { grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); }
    .metrics div { padding: .7rem .8rem; }
    th, td { padding: .5rem .55rem; }
    .session-stat { display: block; float: none; text-align: left; margin: .35rem 0 0; }
  }
</style>
</head>
<body>
<main>
<header>
  <p class="brand">aafaiai coach</p>
  <h1>Agent session report</h1>
  <p class="meta">${escape(descriptions.join(' · '))}</p>
  <nav aria-label="Report sections"><a href="#projects">Projects</a><a href="#sessions">Sessions</a><a href="#findings">Tool findings</a></nav>
</header>
<dl class="metrics">${metrics.map(([label, value, note]) => `<div><dt>${label}</dt><dd>${escape(value)}<small>${escape(note)}</small></dd></div>`).join('')}</dl>
${comparison}
<section id="projects">
  <h2>Projects by recorded cost</h2>
  ${projects.length ? table(['Project', 'Cost', 'Sessions', 'With cost', 'Tokens'], projects.slice(0, options.top).map((p) => [p.project, usd(p.costUSD), p.sessions, p.sessionsWithCost, fmtTokens(p.tokens)]), 'Projects by recorded cost') : '<p class="empty">No sessions match these filters.</p>'}
</section>
<section id="sessions">
  <h2>Sessions</h2>
  <p class="section-note">Open a session for context by model request. Showing ${Math.min(options.top, sessions.length)} of ${sessions.length} sessions.</p>
  ${sessions.slice(0, options.top).map(sessionDetails).join('')}
</section>
<div class="findings" id="findings">
  ${finding('Most used tools', ['Tool', 'Calls'], result.tools.slice(0, options.top).map((x) => [x.name, x.count]))}
  ${finding('Repeated file reads', ['File', 'Extra reads', 'Approx. tokens'], result.rereads.slice(0, options.top).map((x) => [x.file, x.extraReads, fmtTokens(x.wastedTokens)]))}
  ${finding('Tool failures', ['Project', 'Tool', 'Details', 'Count'], result.failures.slice(0, options.top).map((x) => [x.project, x.tool, x.detail, x.count]))}
  ${finding('Repeated tool calls', ['Session', 'Tool', 'Details', 'In a row'], result.loops.slice(0, options.top).map((x) => [x.session, x.tool, x.detail, x.count]))}
</div>
</main>
<footer>Generated on your computer · Contains local project and command details</footer>
</body>
</html>
`;
}
