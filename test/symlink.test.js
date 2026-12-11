// The installed scripts must work when started through a symlinked folder:
// macOS temp folders (/var -> /private/var) and a symlinked ~/.claude both do this.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const src = (name) => new URL('../src/' + name, import.meta.url);

test('hooks and status line run when their folder is reached through a symlink', { skip: process.platform === 'win32' && 'symlinks need admin rights on Windows' }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-symlink-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const real = path.join(root, 'real');
  fs.mkdirSync(real);
  for (const name of ['loopguard.js', 'last.js', 'statusline.js', 'alarm.js']) fs.copyFileSync(src(name), path.join(real, name));
  fs.writeFileSync(path.join(real, 'package.json'), '{ "type": "module" }\n');
  const link = path.join(root, 'link');
  fs.symlinkSync(real, link, 'dir');
  const env = { ...process.env, TMPDIR: root, TMP: root, TEMP: root, NO_COLOR: '1' };
  const run = (name, input, args = []) => execFileSync(process.execPath, [path.join(link, name), ...args], { input, env }).toString();

  const failure = JSON.stringify({ hook_event_name: 'PostToolUseFailure', session_id: 'symlink', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Error: boom' });
  const outputs = [1, 2, 3].map(() => run('loopguard.js', failure));
  assert.match(outputs[2], /failed 3 times/);

  const status = run('statusline.js', JSON.stringify({ context_window: { total_input_tokens: 42000, context_window_size: 200000, current_usage: { input_tokens: 42000 } } }));
  assert.match(status, /aafaiai/);

  // A Codex event that is not a finished turn makes the alarm exit quietly; reaching main() without error is the point.
  assert.equal(run('alarm.js', '', ['--codex', '{"type":"other"}']), '');
});
