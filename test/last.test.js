import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { commandKey, errorSignature, diagnoseLast, formatDiagnosis } from '../src/last.js';

const cli = fileURLToPath(new URL('../bin/aafaiai-coach.js', import.meta.url));

// results: [command, error-or-null] pairs; null means the command succeeded.
function writeSession(dir, agent, id, date, results) {
  const rows = [{ type: 'session_meta', payload: { id, cwd: '/home/me/project' }, timestamp: date + 'T12:00:00Z' }];
  for (const [i, [command, error]] of results.entries()) {
    const timestamp = `${date}T12:${String(i + 1).padStart(2, '0')}:00Z`;
    const call = String(i);
    if (agent === 'codex') {
      rows.push(...[
        { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: command }), call_id: call },
        { type: 'function_call_output', call_id: call, output: error == null ? 'Process exited with code 0\nOutput:\nok' : 'Process exited with code 1\nOutput:\n' + error },
      ].map(payload => ({ timestamp, type: 'response_item', payload })));
    } else {
      rows.push(...[
        ['assistant', { type: 'tool_use', name: 'Bash', id: call, input: { command } }],
        ['user', { type: 'tool_result', tool_use_id: call, content: error ?? 'ok', is_error: error != null }],
      ].map(([type, item]) => ({ type, timestamp, cwd: '/home/me/project', sessionId: id, message: { content: [item] } })));
    }
  }
  fs.writeFileSync(path.join(dir, id + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
}

function runCli(dir, agent, env = {}) {
  return JSON.parse(execFileSync(process.execPath, [cli, '--last', '--agent', agent, '--dir', dir, '--json'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_SESSION_ID: '', ...env } }));
}

for (const agent of ['claude', 'codex']) {
  test(`--last finds the repeated ${agent} failure in the latest session`, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-last-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    writeSession(dir, agent, 'older', '2025-01-01', [['npm test', 'old error'], ['npm test', 'old error'], ['npm test', 'old error']]);
    writeSession(dir, agent, 'latest', '2025-01-02', [
      ['npm test', 'Error: DATABASE_URL is missing (after 2.1s)'],
      ['ls', null],
      ['cd /home/me/project && npm test -- --watch=false', 'Error: DATABASE_URL is missing (after 3.4s)'],
      ['npm test', 'Error: DATABASE_URL is missing (after 1.9s)'],
      ['npm test', null],
    ]);
    const { session, finding } = runCli(dir, agent);
    assert.equal(session.id, 'latest');
    assert.equal(finding.command, 'npm test');
    assert.equal(finding.failures, 3);
    assert.equal(finding.runs, 4);
    assert.equal(finding.evidence, 'strong');
    assert.notEqual(finding.fixedAt, null);
    assert.match(finding.suggestion, new RegExp(`${agent === 'codex' ? 'AGENTS' : 'CLAUDE'}\\.md.*DATABASE_URL`));

    writeSession(dir, agent, 'latest', '2025-01-02', [['npm test', 'first error'], ['npm test', 'a different error']]);
    assert.equal(runCli(dir, agent).finding, null);
  });
}

test('--last skips the session it is running inside', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeSession(dir, 'claude', 'finished', '2025-01-01', [['make', 'make: *** No rule to make target'], ['make', 'make: *** No rule to make target']]);
  writeSession(dir, 'claude', 'open-now', '2025-01-02', [['ls', null]]);
  assert.equal(runCli(dir, 'claude').session.id, 'open-now');
  const { session, finding } = runCli(dir, 'claude', { CLAUDE_CODE_SESSION_ID: 'open-now' });
  assert.equal(session.id, 'finished');
  assert.equal(finding.evidence, 'weak');
});

test('errors where the command never ran are not failures', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Real shapes from Claude Code logs: the auto-mode classifier and the harness stopped the command.
  const classifier = 'The server-side auto mode classifier gave no verdict (error). This action could not be checked, so it was not run. Retry, or ask the user to approve it.';
  writeSession(dir, 'claude', 's1', '2025-01-02', [
    ["cat > gift.html <<'EOF'\n<html>\nEOF", classifier],
    ["cat > gift.html <<'EOF'\n<html>\nEOF", classifier],
    ['sleep 30 && curl localhost', '<tool_use_error>Blocked: sleep 30 followed by: curl localhost</tool_use_error>'],
    ['sleep 30 && curl localhost', '<tool_use_error>Blocked: sleep 30 followed by: curl localhost</tool_use_error>'],
  ]);
  const { session, finding } = runCli(dir, 'claude');
  assert.equal(finding, null);
  assert.equal(session.failed, 0);
});

test('commandKey ignores setup steps, env vars and wrappers', () => {
  assert.equal(commandKey('cd app && FOO=1 npx vitest run --reporter dot'), 'vitest run');
  assert.equal(commandKey('npm test -- --watch=false'), 'npm test');
  assert.equal(commandKey('/usr/bin/python3 -m pytest tests/'), 'python3 pytest');
  assert.equal(commandKey('node test/a.js'), 'node test/a.js');
  assert.equal(commandKey('S=/tmp/x\npython3 "$S/check.py"'), null);
  assert.equal(commandKey('S=/tmp/x\ntimeout 60 $S/venv/bin/python $S/check.py'), null);
  assert.equal(commandKey('git status\ngit diff'), null);
  assert.equal(commandKey("ssh box 'cd /srv; ls'"), 'ssh box');
  assert.equal(commandKey('npm test 2>&1 | tail -20'), 'npm test');
  assert.equal(commandKey('python3 /tmp/x/scratchpad/check.py'), null);
  assert.equal(commandKey('cd "/a b"; S="/tmp/x y/scratchpad"\nls "$S"'), 'ls');
  assert.equal(commandKey("python3 - <<'EOF'\nprint(1)\nEOF"), null);
  assert.equal(commandKey('node -e "console.log(1)"'), null);
});

test('errorSignature ignores numbers, durations and temp paths', () => {
  assert.equal(errorSignature('Traceback (most recent call last):\n  File "a.py", line 3\nKeyError: 12'),
    errorSignature('Traceback (most recent call last):\n  File "a.py", line 9\nKeyError: 40'));
  assert.equal(errorSignature('failed after 2.3s in /tmp/abc123/x'), errorSignature('failed after 41ms in /tmp/zzz/y'));
  assert.notEqual(errorSignature('Error: cannot connect'), errorSignature('Error: file missing'));
  assert.equal(errorSignature('pre-teams.sql\n0'), '');
});

test('formatDiagnosis is short and readable', () => {
  const long = 'x'.repeat(300);
  const text = formatDiagnosis(diagnoseLast([{
    id: 'abc', agent: 'codex', project: '/home/me/shop', end: Date.UTC(2025, 0, 2),
    commandRuns: [1, 2, 3].map(i => ({
      command: `pnpm build --filter ${long}`, ok: false, time: Date.UTC(2025, 0, 2, 12, i),
      error: `line a\nline b\nline c\nsh: tsc: command not found\n\u001b[31mred\u001b[0m`,
    })),
  }]));
  assert.match(text, /codex · shop/);
  assert.match(text, /pnpm build failed 3 of 3 runs/);
  assert.match(text, /tsc is not installed.*AGENTS\.md/);
  assert.doesNotMatch(text, /line a/);
  assert.doesNotMatch(text, /\u001b/);
  assert.ok(text.split('\n').every(l => l.length <= 160));
});
