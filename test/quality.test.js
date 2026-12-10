// The default report must not show false alarms: each case here was found in real logs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { analyze } from '../src/analyze.js';
import { buildSuggestions } from '../src/report.js';

function session(calls, { cwd = '/work/app', usage } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-quality-'));
  const rows = [];
  calls.forEach(([name, input, result, isError], i) => {
    const at = new Date(Date.UTC(2026, 0, 1, 12, 0, i)).toISOString();
    const base = { sessionId: 's1', cwd, timestamp: at };
    rows.push({ ...base, type: 'assistant', message: { id: 'm' + i, usage: usage ?? { input_tokens: 10, output_tokens: 1 }, content: [{ type: 'tool_use', id: 't' + i, name, input }] } });
    rows.push({ ...base, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' + i, content: result, is_error: Boolean(isError) }] } });
  });
  fs.writeFileSync(path.join(dir, 's1.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n'));
  try {
    return analyze({ sources: [{ agent: 'claude', dir }], days: 0 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a command that failed once is not "keeps failing"', () => {
  assert.deepEqual(session([['Bash', { command: 'npm test' }, 'Error: boom', true]]).failures, []);
});

test('variations of one command with the same error are grouped', () => {
  const r = session([
    ['Bash', { command: 'npm test' }, 'Exit code 1\nError: DATABASE_URL is missing', true],
    ['Bash', { command: 'cd app && npm test -- --watch=false' }, 'Exit code 1\nError: DATABASE_URL is missing', true],
  ]);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].count, 2);
});

test('blocked commands, unnamed scripts and failures without error text are not listed', () => {
  const r = session([
    ['Bash', { command: 'npm test' }, '<tool_use_error>Blocked: sleep 30 followed by: npm test</tool_use_error>', true],
    ['Bash', { command: 'npm test' }, '<tool_use_error>Blocked: sleep 30 followed by: npm test</tool_use_error>', true],
    ['Bash', { command: '(command built at runtime)' }, 'Error: x', true],
    ['Bash', { command: '(command built at runtime)' }, 'Error: x', true],
    ['Bash', { command: "ssh box 'grep -c KEY .env'" }, '0', true],
    ['Bash', { command: "ssh box 'grep -c KEY .env'" }, '0', true],
  ]);
  assert.deepEqual(r.failures, []);
});

test('calls whose input was not recorded, and waiting or scrolling, are not loops', () => {
  const same = (name, input) => [name, input, 'ok', false];
  const r = session([
    same('apply_patch', {}), same('apply_patch', {}), same('apply_patch', {}),
    same('Bash', { command: 'sleep 5; curl -s localhost:3000' }), same('Bash', { command: 'sleep 5; curl -s localhost:3000' }), same('Bash', { command: 'sleep 5; curl -s localhost:3000' }),
    same('computer', { action: 'scroll', coordinate: [1, 2] }), same('computer', { action: 'scroll', coordinate: [1, 2] }), same('computer', { action: 'scroll', coordinate: [1, 2] }),
  ]);
  assert.deepEqual(r.loops, []);
  const real = session([same('Bash', { command: 'npm run build' }), same('Bash', { command: 'npm run build' }), same('Bash', { command: 'npm run build' })]);
  assert.equal(real.loops.length, 1);
});

test('re-reads of the agent\'s scratch files are ignored, and temp folders get no suggestions', () => {
  const big = 'x'.repeat(4000);
  const read = (file) => ['Read', { file_path: file }, big, false];
  const r = session([read('/tmp/claude-1000/x/scratchpad/a.py'), read('/tmp/claude-1000/x/scratchpad/a.py'), read('/work/app/src/a.js'), read('/work/app/src/a.js')]);
  assert.deepEqual(r.rereads.map((x) => x.file), ['/work/app/src/a.js']);
  const tmp = session([
    ['Bash', { command: 'ls ./missing' }, 'ls: cannot access ./missing: No such file or directory', true],
    ['Bash', { command: 'ls ./missing' }, 'ls: cannot access ./missing: No such file or directory', true],
  ], { cwd: '/tmp/claude-1000/x/scratchpad' });
  assert.equal(tmp.failures.length, 1);
  assert.doesNotMatch(buildSuggestions(tmp), /scratchpad/);
});
