import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { handleHookEvent } from '../src/loopguard.js';
import { installLoopguard, uninstallLoopguard } from '../src/install-loopguard.js';

const fail = (command, error) => ({ hook_event_name: 'PostToolUseFailure', session_id: 's1', tool_name: 'Bash', tool_input: { command }, error });
const ok = (command) => ({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok', stderr: '' } });

function run(events, opts) {
  let state;
  const messages = [];
  for (const e of events) {
    const r = handleHookEvent(e, state, opts);
    state = r.state;
    messages.push(r.message);
  }
  return messages;
}

test('warns on the 3rd identical failure, and again on the 6th', () => {
  const e = (s) => fail('npm test', `Exit code 1\nError: DATABASE_URL is missing (after ${s}s)`);
  const m = run([e(1.2), e(2.5), e(3.1), e(1), e(2), e(3)]);
  assert.deepEqual(m.map(Boolean), [false, false, true, false, false, true]);
  assert.match(m[2], /`npm test` has now failed 3 times/);
  assert.match(m[2], /DATABASE_URL is missing/);
  assert.match(m[5], /failed 6 times/);
});

test('variations of the same command count together; different errors do not', () => {
  const m = run([
    fail('npm test', 'Error: DATABASE_URL is missing'),
    fail('cd app && npm test -- --watch=false', 'Error: DATABASE_URL is missing'),
    fail('npm test', 'Error: cannot connect to db'),
    fail('npm test 2>&1 | tail -20', 'Error: DATABASE_URL is missing'),
  ]);
  assert.deepEqual(m.map(Boolean), [false, false, false, true]);
});

test('a success resets the count', () => {
  const e = fail('npm test', 'Error: boom');
  assert.deepEqual(run([e, e, ok('npm test'), e, e]).map(Boolean), [false, false, false, false, false]);
});

test('ignores commands that never ran, scratch scripts, other tools and the limit setting is honoured', () => {
  const blocked = fail('npm test', '<tool_use_error>Blocked: sleep 30 followed by: npm test</tool_use_error>');
  assert.deepEqual(run([blocked, blocked, blocked]).map(Boolean), [false, false, false]);
  const script = fail("python3 - <<'EOF'\nraise ValueError\nEOF", 'ValueError');
  assert.deepEqual(run([script, script, script]).map(Boolean), [false, false, false]);
  const read = { ...fail('x', 'Error: x'), tool_name: 'Read' };
  assert.deepEqual(run([read, read, read]).map(Boolean), [false, false, false]);
  const e = fail('make', 'make: *** No rule to make target');
  assert.deepEqual(run([e, e], { limit: 2 }).map(Boolean), [false, true]);
});

test('install copies a hook that runs on its own and keeps other hooks', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settingsPath = path.join(dir, 'settings.json');
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  fs.writeFileSync(settingsPath, JSON.stringify({ model: 'opus', hooks: { PostToolUse: [other], Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }] } }));

  const r = installLoopguard({ dir });
  assert.ok(fs.existsSync(r.backupPath));
  installLoopguard({ dir }); // a second install must not add the hook twice
  let s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.hooks.PostToolUse[0], other);
  assert.equal(s.hooks.PostToolUse.length, 2);
  assert.equal(s.hooks.PostToolUseFailure.length, 1);

  // Run the installed copy exactly as Claude Code would, three times in a fresh state folder.
  const command = s.hooks.PostToolUseFailure[0].hooks[0].command;
  const script = command.match(/"(.+)"/)[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-guard-state-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = JSON.stringify({ ...fail('npm test', 'Exit code 1\nError: boom'), session_id: 'install-test' });
  const outputs = [1, 2, 3].map(() => execFileSync(process.execPath, [script], { input, env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } }).toString());
  assert.equal(outputs[0], '');
  const out = JSON.parse(outputs[2]);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
  assert.match(out.hookSpecificOutput.additionalContext, /failed 3 times/);
  // Bad input must never break the session.
  assert.equal(execFileSync(process.execPath, [script], { input: 'not json' }).toString(), '');

  uninstallLoopguard({ dir });
  s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.deepEqual(s.hooks, { PostToolUse: [other], Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }] });
  assert.ok(!fs.existsSync(r.guardDir));
});

test('uninstall removes the hooks key when nothing else is left', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  installLoopguard({ dir });
  assert.equal(uninstallLoopguard({ dir }).removed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), {});
});
