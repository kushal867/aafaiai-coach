import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { agentLabel, costCoverage, fmtTokens } from './report.js';

const styles = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
const interactions = readFileSync(new URL('./report-browser.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const scriptHash = createHash('sha256').update(interactions).digest('base64');
const contentPolicy = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd = (value) => value == null ? 'Unavailable' : currency.format(value);

function projectName(project) {
  return project === '(unknown)' ? 'Unknown project' : project.split(/[/\\]/).filter(Boolean).at(-1) || project;
}

function sessionTitle({ title, project, id }) {
  return title || (project !== '(unknown)' ? projectName(project) : id);
}

function formatTimestamp(value) {
  const parsed = new Date(value);
  return value != null && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '—';
}

function ReportTable({ label, headers, rows, className }) {
  return h('div', { className: 'table-wrap', role: 'region', tabIndex: 0, 'aria-label': label },
    h('table', { className },
      h('thead', null,
        h('tr', null, headers.map((header) => h('th', { key: header, scope: 'col' }, header))),
      ),
      h('tbody', null, rows.map((row, index) =>
        h('tr', { key: index }, row.map((cell, column) => h('td', { key: headers[column] }, cell))),
      )),
    ),
  );
}

function ReportSection({ id, label, headers, rows, empty = 'No matching activity.' }) {
  return h('section', { id },
    h('h2', null, label),
    rows.length ? h(ReportTable, { label, headers, rows }) : h('p', { className: 'empty' }, empty),
  );
}

function ReportNavigation() {
  return h('header', { className: 'masthead' },
    h('div', { className: 'masthead-inner' },
      h('p', { className: 'brand' }, h('span', { className: 'brand-mark', 'aria-hidden': true }, 'a.'), 'aafaiai coach'),
      h('nav', { 'aria-label': 'Report sections' },
        h('a', { href: '#sessions' }, 'Sessions'),
        h('a', { href: '#projects' }, 'Projects'),
        h('a', { href: '#findings' }, 'Tool findings'),
      ),
    ),
  );
}

function CostSpotlight({ sessions, totals }) {
  const highestIndex = sessions.findIndex((session) => session.costUSD > 0);
  const highest = sessions[highestIndex];
  if (!highest) return null;
  const share = highest.costUSD / totals.costUSD * 100;

  return h('section', { className: 'spotlight' },
    h('h2', null, 'Highest-cost session'),
    h('div', { className: 'spotlight-cost' },
      h('strong', null, usd(highest.costUSD)), h('span', null, `${Math.round(share)}% of recorded cost`),
    ),
    h('progress', { value: share, max: 100, 'aria-label': 'Share of recorded cost' }),
    h('a', { href: `#session-${highestIndex + 1}`, className: 'spotlight-link' },
      h('span', null, sessionTitle(highest)), h('span', { 'aria-hidden': true }, '↗'),
    ),
  );
}

function ProjectBreakdown({ projects, totals }) {
  if (!projects.length) return null;
  const byCost = totals.costUSD > 0;
  const total = byCost ? totals.costUSD : projects.reduce((sum, item) => sum + item.tokens, 0);
  const values = byCost ? projects.filter((item) => item.costUSD > 0)
    : [...projects].sort((a, b) => b.tokens - a.tokens);

  return h('section', { className: 'project-breakdown' },
    h('div', { className: 'section-heading' },
      h('h2', null, byCost ? 'Recorded cost by project' : 'Token usage by project'),
      h('p', null, 'Select a project to filter the session list.'),
    ),
    h('ul', null, values.slice(0, 5).map((item) =>
      h('li', { key: item.project },
        h('a', {
          href: '#sessions',
          className: 'project-link',
          'data-filter-project': item.project,
          title: item.project,
        },
          h('span', null, projectName(item.project)),
          h('strong', null, byCost ? usd(item.costUSD) : fmtTokens(item.tokens)),
        ),
        h('progress', {
          value: total ? (byCost ? item.costUSD : item.tokens) / total * 100 : 0,
          max: 100,
          'aria-label': `${projectName(item.project)} share of ${byCost ? 'recorded cost' : 'tokens'}`,
        }),
      ),
    )),
    h('div', { className: 'breakdown-footer' },
      h('a', { href: '#projects' }, 'View project table'),
    ),
  );
}

function ProjectsTable({ projects, top }) {
  const rows = projects.slice(0, top).map((item) => [
    h('a', { href: '#sessions', className: 'project-table-link', 'data-filter-project': item.project, title: item.project },
      h('span', null, projectName(item.project)),
      item.project !== '(unknown)' && h('small', null, item.project),
    ),
    h('strong', { className: item.costUSD == null ? 'missing-cost' : 'project-amount' }, usd(item.costUSD)),
    item.sessions.toLocaleString('en-US'),
    h('span', {
      className: 'coverage-pill',
      title: costCoverage(item),
    }, `${item.sessionsWithCost} of ${item.sessions}`),
    fmtTokens(item.tokens),
  ]);

  return h('section', { id: 'projects', 'aria-labelledby': 'projects-heading' },
    h('div', { className: 'section-heading section-heading-split' },
      h('div', null,
        h('h2', { id: 'projects-heading' }, 'Projects by recorded cost'),
        rows.length > 0 && h('p', null, 'Select a project to view its sessions.'),
      ),
      projects.length > rows.length && h('p', null, `Showing ${rows.length} of ${projects.length} projects`),
    ),
    rows.length ? h(ReportTable, {
      label: 'Projects by recorded cost',
      headers: ['Project', 'Recorded cost', 'Sessions', 'Sessions with cost', 'Tokens'],
      className: 'project-table',
      rows,
    }) : h('p', { className: 'empty' }, 'No sessions match these filters.'),
  );
}

function Overview({ totals, projectCount }) {
  const inputTokens = totals.input + totals.cacheRead + totals.cacheWrite;
  const metrics = [
    ['Recorded cost', usd(totals.costUSD), costCoverage(totals)],
    ['Sessions', totals.sessions, `Across ${projectCount} ${projectCount === 1 ? 'project' : 'projects'}`],
    ['Model requests', totals.turns.toLocaleString('en-US'), `${fmtTokens(inputTokens + totals.output)} tokens in and out`],
    ['Cached input', inputTokens ? `${Math.round(totals.cacheRead / inputTokens * 100)}%` : '—', 'Share of input tokens'],
  ];

  return h('dl', { className: 'metrics' }, metrics.map(([label, value, note]) =>
    h('div', { key: label },
      h('dt', null, label),
      h('dd', null, value, h('small', null, note)),
    ),
  ));
}

function PeriodComparison({ previous, totals }) {
  return h(ReportSection, {
    label: 'Period comparison',
    headers: ['Metric', 'Previous period', 'Current period'],
    rows: [
      ['Sessions', previous.sessions, totals.sessions],
      ['Model requests', previous.turns, totals.turns],
      ['Recorded cost', usd(previous.costUSD), usd(totals.costUSD)],
      ['Sessions with recorded cost', costCoverage(previous), costCoverage(totals)],
    ],
  });
}

function ContextChart({ samples, average }) {
  const barCount = Math.min(samples.length, 24);
  const peaks = Array(barCount).fill(0);
  let peak = 0;
  for (const [index, sample] of samples.entries()) {
    const bar = Math.floor(index * barCount / samples.length);
    peaks[bar] = Math.max(peaks[bar], sample.inputTokens);
    peak = Math.max(peak, sample.inputTokens);
  }

  return h('figure', { className: 'context-chart' },
    h('figcaption', null,
      h('strong', null, 'Input tokens over the session'),
      h('span', null, `${fmtTokens(peak)} peak · ${fmtTokens(average)} average`),
    ),
    h('div', { className: 'context-bars', 'aria-hidden': true },
      peaks.map((value, index) =>
        h('span', {
          key: index,
          title: value.toLocaleString('en-US') + ' input tokens',
          style: { '--bar-height': `${peak ? value / peak * 100 : 0}%` },
        }),
      ),
    ),
    h('div', { className: 'context-axis' },
      h('span', null, 'First request'),
      samples.length > 1 && h('span', null, 'Latest request'),
    ),
    samples.length > barCount && h('p', null, 'Bars show the peak within each group of requests.'),
  );
}

function SessionDetails({ session, index, top }) {
  const { agent, id, title, project, start, end, costUSD, turns, avgContext, contextSamples } = session;
  const context = avgContext == null ? '—' : fmtTokens(avgContext);
  const date = formatTimestamp(start);
  const rows = contextSamples.map((sample, index) => [
    index + 1,
    formatTimestamp(sample.timestamp),
    sample.model || '—',
    sample.inputTokens.toLocaleString('en-US'),
  ]);

  return h('details', {
    id: `session-${index + 1}`,
    hidden: index >= top,
    'data-agent': agent,
    'data-project': project,
    'data-search': [title, project, id, agentLabel(agent), date.slice(0, 10)].join(' ').toLowerCase(),
    'data-cost': costUSD ?? -1,
    'data-context': avgContext ?? -1,
    'data-date': end ?? start ?? 0,
  },
    h('summary', null,
      h('span', { className: 'session-main' },
        h('strong', { className: 'session-title' }, sessionTitle(session)),
        h('small', { className: 'session-meta' },
          h('span', { className: `agent agent-${agent}` }, agentLabel(agent)),
          title && h('span', { className: 'session-project-name', title: project }, projectName(project)),
          h('time', { dateTime: date === '—' ? undefined : date }, date.slice(0, 10)),
        ),
      ),
      h('span', { className: 'session-stat' },
        h('strong', { className: costUSD == null ? 'cost-missing' : undefined }, usd(costUSD)),
        h('small', null, `${context} avg. input · ${turns} ${turns === 1 ? 'request' : 'requests'}`),
      ),
    ),
    h('p', { className: 'session-project' }, project),
    rows.length > 0 && h(ContextChart, { samples: contextSamples, average: avgContext }),
    rows.length
      ? h('details', { className: 'request-table', open: rows.length <= 12 },
        h('summary', null, `Request details (${rows.length.toLocaleString('en-US')})`),
        h(ReportTable, { label: 'Context by request', headers: ['Request', 'Time (UTC)', 'Model', 'Input tokens'], rows }),
      )
      : h('p', { className: 'empty' }, 'No recorded token usage.'),
  );
}

function SessionList({ sessions, top }) {
  const agents = [...new Set(sessions.map((session) => session.agent))].sort();
  const shown = Math.min(top, sessions.length);
  return h('section', { id: 'sessions', 'aria-labelledby': 'sessions-heading', 'data-page-size': top },
    h('div', { className: 'section-heading' },
      h('h2', { id: 'sessions-heading' }, 'Explore sessions'),
      h('p', null, 'Expand a session to see input tokens for each model request.'),
    ),
    sessions.length > 0 && h('div', { className: 'filter-bar', hidden: true },
      h('label', { className: 'search-field' }, 'Search sessions',
        h('input', { id: 'session-search', type: 'search', placeholder: 'Project, session, or date', autoComplete: 'off' }),
      ),
      h('label', null, 'Agent',
        h('select', { id: 'session-agent' },
          h('option', { value: '' }, 'All agents'),
          agents.map((agent) => h('option', { key: agent, value: agent }, agentLabel(agent))),
        ),
      ),
      h('label', null, 'Sort by',
        h('select', { id: 'session-sort' },
          h('option', { value: 'cost' }, 'Highest cost'),
          h('option', { value: 'date' }, 'Most recent'),
          h('option', { value: 'context' }, 'Largest avg. context'),
        ),
      ),
    ),
    sessions.length > 0 && h('div', { className: 'list-meta' },
      h('div', { className: 'list-status' },
        h('p', { id: 'session-count', role: 'status' }, `Showing ${shown} of ${sessions.length} sessions`),
        h('button', { id: 'clear-project', type: 'button', className: 'filter-chip', hidden: true }),
      ),
      h('button', { id: 'clear-filters', type: 'button', className: 'text-button', hidden: true }, 'Reset filters'),
    ),
    h('p', { className: 'empty', id: 'session-empty', hidden: sessions.length > 0 },
      'No sessions in this report. Try generating a report for a longer period.',
    ),
    h('div', { id: 'session-items' }, sessions.map((session, index) =>
      h(SessionDetails, { key: `${session.agent}:${session.id}`, session, index, top }),
    )),
    h('div', { className: 'list-actions', hidden: true },
      h('button', { id: 'more-sessions', type: 'button', 'aria-controls': 'session-items' }, 'Show more sessions'),
    ),
  );
}

function readableToolName(name) {
  if (!name.startsWith('mcp__')) return name;
  const parts = name.split('__').slice(1);
  return parts.length < 2 ? name : `${parts.slice(1).join(' ')} · ${parts[0]}`;
}

function FindingRow({ title, path, scope, scopeLabel, tool, detail, preview, count, unit, kind }) {
  return h('details', { className: 'finding-row' },
    h('summary', null,
      h('span', { className: 'finding-main' },
        h('span', { className: 'finding-title' },
          h('strong', null, title),
          h('small', { title: path || scope }, scope),
        ),
        h('code', { className: 'finding-preview' }, preview || detail || 'No recorded arguments'),
      ),
      h('span', { className: `finding-count finding-count-${kind}` },
        h('strong', null, count.toLocaleString('en-US')),
        h('small', null, unit),
      ),
    ),
    h('div', { className: 'finding-detail' },
      h('dl', null,
        h('div', null, h('dt', null, scopeLabel), h('dd', null, path || scope)),
        tool && h('div', null, h('dt', null, 'Tool'), h('dd', null, tool)),
      ),
      h('pre', null, h('code', null, detail || 'No recorded arguments')),
    ),
  );
}

function ToolUsage({ tools }) {
  const maxCalls = tools[0]?.count || 1;
  return h('ul', { className: 'usage-list' }, tools.map((item) =>
    h('li', { key: item.name },
      h('strong', { title: item.name }, readableToolName(item.name)),
      h('progress', { value: item.count, max: maxCalls, 'aria-label': `${item.name} calls` }),
      h('span', null, `${item.count.toLocaleString('en-US')} calls`),
    ),
  ));
}

function ToolFindings({ result, top }) {
  const categories = [
    { id: 'failures', label: 'Tool failures', rows: result.failures, row: (item) => ({
      title: readableToolName(item.tool), scope: projectName(item.project), path: item.project,
      scopeLabel: 'Project', tool: item.tool, detail: item.detail, count: item.count,
      unit: item.count === 1 ? 'failure' : 'failures',
    }) },
    { id: 'retries', label: 'Repeated calls', rows: result.loops, row: (item) => ({
      title: readableToolName(item.tool), scope: item.session, scopeLabel: 'Session',
      tool: item.tool, detail: item.detail, count: item.count, unit: 'in a row',
    }) },
    { id: 'rereads', label: 'Repeated reads', rows: result.rereads, row: (item) => ({
      title: projectName(item.file), scope: `${projectName(item.project)} · ~${fmtTokens(item.wastedTokens)} tokens`,
      path: item.project, scopeLabel: 'Project', detail: item.file, count: item.extraReads,
      preview: item.file.startsWith(item.project + '/') ? item.file.slice(item.project.length + 1) : item.file,
      unit: item.extraReads === 1 ? 'extra read' : 'extra reads',
    }) },
    { id: 'usage', label: 'Tool usage', rows: result.tools },
  ];

  return h('section', { id: 'findings', 'aria-labelledby': 'findings-heading' },
    h('div', { className: 'section-heading' },
      h('h2', { id: 'findings-heading' }, 'Tool findings'),
      h('p', null, 'Review errors, repeated work, and how often the agent used each tool.'),
    ),
    h('div', { className: 'findings-tabs', role: 'tablist', 'aria-label': 'Finding categories', hidden: true },
      categories.map(({ id, label, rows }) =>
        h('button', { key: id, id: `finding-tab-${id}`, type: 'button', role: 'tab', 'aria-controls': `finding-${id}` },
          label, h('span', { className: 'tab-count' }, rows.length.toLocaleString('en-US')),
        ),
      ),
    ),
    categories.map(({ id, label, rows, row }) => {
      const shown = rows.slice(0, top);
      return h('div', { key: id, id: `finding-${id}`, className: 'findings-panel', 'data-findings-count': rows.length },
        h('h3', { className: 'findings-panel-title' }, label),
        rows.length > shown.length && h('p', { className: 'findings-limit' }, `Showing ${shown.length} of ${rows.length} findings`),
        !shown.length && h('p', { className: 'empty' }, 'No matching activity.'),
        shown.length > 0 && (row
          ? shown.map((item, index) => h(FindingRow, { ...row(item), kind: id, key: index }))
          : h(ToolUsage, { tools: shown })),
      );
    }),
  );
}

function SessionReport({ result, options }) {
  const { totals, projects, sessions, previous } = result;
  const { top, days, project } = options;

  return h('html', { lang: 'en' },
    h('head', null,
      h('meta', { charSet: 'utf-8' }),
      h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
      h('meta', { httpEquiv: 'Content-Security-Policy', content: contentPolicy }),
      h('title', null, 'aafaiai coach | Session report'),
      h('style', null, styles),
    ),
    h('body', null,
      h(ReportNavigation),
      h('main', null,
        h('div', { className: 'page-heading' },
          h('div', null,
            h('h1', null, 'Agent session report'),
            project && h('p', { className: 'meta' }, `Project contains “${project}”`),
          ),
          h('p', { className: 'report-period' }, days ? `Last ${days} days` : 'All time'),
        ),
        h(Overview, { totals, projectCount: projects.length }),
        h('div', { className: 'dashboard' },
          h(SessionList, { sessions, top }),
          projects.length > 0 && h('aside', { className: 'insights', 'aria-label': 'Spending and usage' },
            h(CostSpotlight, { sessions, totals }),
            h(ProjectBreakdown, { projects, totals }),
          ),
        ),
        previous && h(PeriodComparison, { previous, totals }),
        h(ProjectsTable, { projects, top }),
        h(ToolFindings, { result, top }),
      ),
      h('footer', null, 'Local report · Contains project paths and command details'),
      sessions.length > 0 && h('script', { type: 'text/javascript', dangerouslySetInnerHTML: { __html: interactions } }),
    ),
  );
}

export function buildHtmlReport(result, options) {
  return '<!doctype html>\n' + renderToStaticMarkup(h(SessionReport, { result, options })) + '\n';
}
