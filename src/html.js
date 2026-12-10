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

function sessionTitle({ title, project, id }) {
  return title || (project !== '(unknown)' && project.split(/[/\\]/).filter(Boolean).at(-1)) || id;
}

function formatTimestamp(value) {
  const parsed = new Date(value);
  return value != null && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '—';
}

function ReportTable({ label, headers, rows }) {
  return h('div', { className: 'table-wrap', role: 'region', tabIndex: 0, 'aria-label': label },
    h('table', null,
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

function ReportHeader({ days, project, sessions, totals }) {
  const descriptions = [days ? `Last ${days} days` : 'All time'];
  if (project) descriptions.push(`Project contains “${project}”`);
  const highestIndex = sessions.findIndex((session) => session.costUSD > 0);
  const highest = sessions[highestIndex];
  const share = highest ? Math.round(highest.costUSD / totals.costUSD * 100) : 0;

  return h('header', null,
    h('div', { className: 'masthead' },
      h('p', { className: 'brand' }, h('span', { className: 'brand-mark', 'aria-hidden': true }, 'a.'), 'aafaiai coach'),
      h('nav', { 'aria-label': 'Report sections' },
        h('a', { href: '#sessions' }, 'Sessions'),
        h('a', { href: '#projects' }, 'Projects'),
        h('a', { href: '#findings' }, 'Tool findings'),
      ),
    ),
    h('div', { className: 'hero' },
      h('div', null,
        h('h1', null, 'Agent session report'),
        h('p', { className: 'meta' }, descriptions.join(' · ')),
      ),
      highest && h('div', { className: 'spotlight' },
        h('p', { className: 'spotlight-label' }, 'Highest-cost session'),
        h('a', { href: `#session-${highestIndex + 1}`, className: 'spotlight-link' },
          h('span', null, sessionTitle(highest)), h('span', { 'aria-hidden': true }, '↗'),
        ),
        h('div', { className: 'spotlight-cost' },
          h('strong', null, usd(highest.costUSD)), h('span', null, `${share}% of recorded cost`),
        ),
        h('progress', { value: share, max: 100, 'aria-label': 'Share of recorded cost' }),
      ),
    ),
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
          h('time', { dateTime: date === '—' ? undefined : date }, date.slice(0, 10)),
        ),
      ),
      h('span', { className: 'session-stat' },
        h('strong', { className: costUSD == null ? 'cost-missing' : undefined }, usd(costUSD)),
        h('small', null, `${context} avg. input · ${turns} ${turns === 1 ? 'request' : 'requests'}`),
      ),
    ),
    h('p', { className: 'session-project' }, project),
    rows.length
      ? h(ReportTable, { label: 'Context by request', headers: ['Request', 'Time (UTC)', 'Model', 'Input tokens'], rows })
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
      h('p', { id: 'session-count', role: 'status' }, `Showing ${shown} of ${sessions.length} sessions`),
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

function ToolFindings({ result, top }) {
  return h('div', { id: 'findings' },
    h('h2', { className: 'findings-heading' }, 'Tool findings'),
    h('div', { className: 'findings' },
      h(ReportSection, {
        label: 'Most used tools',
        headers: ['Tool', 'Calls'],
        rows: result.tools.slice(0, top).map((item) => [item.name, item.count]),
      }),
      h(ReportSection, {
        label: 'Repeated file reads',
        headers: ['File', 'Extra reads', 'Approx. tokens'],
        rows: result.rereads.slice(0, top).map((item) => [item.file, item.extraReads, fmtTokens(item.wastedTokens)]),
      }),
      h(ReportSection, {
        label: 'Tool failures',
        headers: ['Project', 'Tool', 'Details', 'Count'],
        rows: result.failures.slice(0, top).map((item) => [item.project, item.tool, item.detail, item.count]),
      }),
      h(ReportSection, {
        label: 'Repeated tool calls',
        headers: ['Session', 'Tool', 'Details', 'In a row'],
        rows: result.loops.slice(0, top).map((item) => [item.session, item.tool, item.detail, item.count]),
      }),
    ),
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
      h('main', null,
        h(ReportHeader, { days, project, sessions, totals }),
        h(Overview, { totals, projectCount: projects.length }),
        h(SessionList, { sessions, top }),
        previous && h(PeriodComparison, { previous, totals }),
        h(ReportSection, {
          id: 'projects',
          label: 'Projects by recorded cost',
          headers: ['Project', 'Cost', 'Sessions', 'With cost', 'Tokens'],
          rows: projects.slice(0, top).map((item) => [
            item.project, usd(item.costUSD), item.sessions, item.sessionsWithCost, fmtTokens(item.tokens),
          ]),
          empty: 'No sessions match these filters.',
        }),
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
