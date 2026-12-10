import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyze } from '../src/analyze.js';
import { buildSuggestions } from '../src/report.js';

const now = new Date().toISOString();
const base = { sessionId: 's1', cwd: '/work/app', timestamp: now };

function assistant(id, usage, tools = []) {
  return {
    ...base,
    type: 'assistant',
    message: {
      id,
      usage,
      content: tools.map(([tid, name, input]) => ({ type: 'tool_use', id: tid, name, input })),
    },
  };
}
function result(tid, content, is_error = false) {
  return { ...base, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid, content, is_error }] } };
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-coach-'));
  fs.mkdirSync(path.join(dir, 'proj'));
  const u = { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90, output_tokens: 50 };
  const lines = [
    { ...base, type: 'ai-title', aiTitle: 'Fix login' },
    // one message split across two log lines: usage must count once
    assistant('m1', u, [['t1', 'Read', { file_path: '/work/app/src/a.js' }]]),
    assistant('m1', u, []),
    result('t1', 'x'.repeat(400)),
    assistant('m2', u, [['t2', 'Read', { file_path: '/work/app/src/a.js' }]]),
    result('t2', 'x'.repeat(400)),
    assistant('m3', u, [['t3', 'Read', { file_path: '/work/app/src/a.js' }]]),
    result('t3', 'x'.repeat(400)),
    assistant('m4', u, [['t4', 'Bash', { command: 'npm test' }]]),
    result('t4', 'command not found', true),
    assistant('m5', u, [['t5', 'Bash', { command: 'npm test' }]]),
    result('t5', 'command not found', true),
    assistant('m6', u, [['t6', 'Bash', { command: 'npm test' }]]),
    result('t6', "The user doesn't want to proceed with this tool use.", true),
    { ...base, type: 'cost-state', totalCostUSD: 0.5 },
    { ...base, type: 'cost-state', totalCostUSD: 1.25 },
  ];
  fs.writeFileSync(path.join(dir, 'proj', 's1.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
  return dir;
}

test('counts tokens once per message and takes final cost', () => {
  const r = analyze({ logDir: fixture(), days: 30 });
  assert.equal(r.totals.sessions, 1);
  assert.equal(r.totals.turns, 6);
  assert.equal(r.totals.output, 300);
  assert.equal(r.totals.costUSD, 1.25);
  assert.equal(r.sessions[0].title, 'Fix login');
});

test('finds re-reads, failures, denials and loops', () => {
  const r = analyze({ logDir: fixture(), days: 30 });
  assert.equal(r.rereads[0].extraReads, 2);
  assert.equal(r.rereads[0].wastedTokens, 200);
  assert.equal(r.failures[0].detail, 'npm test');
  assert.equal(r.failures[0].count, 2);
  assert.equal(r.totals.denied, 1);
  assert.ok(r.loops.some((l) => l.tool === 'Bash' && l.count === 3));
});

test('filters by project and suggests CLAUDE.md lines', () => {
  const dir = fixture();
  assert.equal(analyze({ logDir: dir, days: 30, project: 'other' }).totals.sessions, 0);
  const md = buildSuggestions(analyze({ logDir: dir, days: 30 }));
  assert.match(md, /`src\/a\.js`/);
  assert.match(md, /`npm test` failed 2×/);
});
