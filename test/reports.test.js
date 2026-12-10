import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { analyze } from '../src/analyze.js';
import { buildHtmlReport } from '../src/html.js';
import { buildSuggestions } from '../src/report.js';

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-reports-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sources = ['claude', 'codex'].map((agent) => {
    const dir = path.join(root, agent);
    fs.mkdirSync(dir);
    return { agent, dir };
  });
  return sources;
}

function writeLog(dir, lines) {
  fs.writeFileSync(path.join(dir, 'session.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n'));
}

test('keeps unknown and true zero costs distinct and compares by last activity', (t) => {
  const sources = folders(t);
  const cwd = '/work/<script>alert(1)</script>';
  const timestamp = '2026-11-10T00:00:00Z';
  writeLog(sources[0].dir, [
    { sessionId: 'unknown', cwd, timestamp },
    { sessionId: 'zero', cwd, timestamp, type: 'cost-state', totalCostUSD: 0 },
    { sessionId: 'old', cwd, timestamp: '2026-11-05T00:00:00Z', type: 'cost-state', totalCostUSD: 3 },
  ]);
  const report = analyze({ sources, days: 7, compare: true, now: Date.parse('2026-11-16T00:00:00Z') });
  assert.equal(report.totals.costUSD, 0);
  assert.equal(report.totals.sessionsWithCost, 1);
  assert.deepEqual(report.sessions.map((s) => s.costUSD), [0, null]);
  assert.equal(report.previous.costUSD, 3);
  const html = buildHtmlReport(report, { days: 7, top: 1 });
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<style>[\s\S]*\.metrics/);
  assert.match(html, /Unavailable/);
  assert.match(html, /Token usage by project/);
  assert.match(html, /data-filter-project="\/work\/&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
  assert.match(html, /class="project-table-link"/);
  assert.match(html, />1 of 2<\/span>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /id="session-2" hidden=""/);
  const scripts = [...html.matchAll(/<script type="text\/javascript">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const scriptHash = createHash('sha256').update(scripts[0][1]).digest('base64');
  assert.ok(html.includes(`script-src &#x27;sha256-${scriptHash}&#x27;`));
});

test('handles mixed Codex usage records and shell failures', (t) => {
  const sources = folders(t);
  const timestamp = '2026-11-10T00:00:00Z';
  const record = (type, payload) => ({ timestamp, type, payload });
  const old = { input_tokens: 10, cached_input_tokens: 5, output_tokens: 1 };
  const next = { input_tokens: 30, cached_input_tokens: 20, output_tokens: 2 };
  const sum = { input_tokens: 40, cached_input_tokens: 25, output_tokens: 3 };
  const count = (total, last) => record('event_msg', { type: 'token_count', info: { total_token_usage: total, last_token_usage: last } });
  const lines = [
    record('session_meta', { id: 'test', cwd: '/work/app' }),
    { ...count(old, old), timestamp: '2026-11-09T00:01:00Z' },
    { ...count(old, old), timestamp: '2026-11-09T00:02:00Z' },
    record('token_usage_record', { response_id: 'response', usage: next, thread_token_usage: sum, model: 'test-model' }),
    count(sum, next),
  ];
  for (let i = 0; i < 2; i++) {
    lines.push(record('response_item', { type: 'function_call', call_id: `id-${i}`, name: 'exec_command', arguments: '{"cmd":"npm test"}' }));
    lines.push(record('response_item', { type: 'function_call_output', call_id: `id-${i}`, output: 'Process exited with code 1\nOutput:\nError: Oops' }));
  }
  writeLog(sources[1].dir, lines);
  const report = analyze({ sources, days: 0 });
  assert.equal(report.totals.costUSD, null);
  assert.equal(report.totals.turns, 2);
  assert.equal(report.totals.input, 15);
  assert.equal(report.totals.cacheRead, 25);
  assert.equal(report.sessions[0].avgContext, 20);
  assert.deepEqual(report.sessions[0].contextSamples.map((sample) => sample.inputTokens), [10, 30]);
  assert.equal(report.failures[0].count, 2);
  assert.match(buildSuggestions(report), /AGENTS\.md/);
  const html = buildHtmlReport(report, { days: 0, top: 10 });
  assert.match(html, /Context by request/);
  assert.match(html, /30 peak · 20 average/);
  assert.match(html, /role="tab" aria-controls="finding-failures"/);
  assert.match(html, /<pre><code>npm test<\/code><\/pre>/);
});
