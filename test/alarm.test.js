import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decide, lastPromptTime, alarmCommands } from '../src/alarm.js';
import { installClaudeAlarm, uninstallClaudeAlarm, installCodexAlarm, uninstallCodexAlarm } from '../src/install-alarm.js';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const transcript = (...rows) => rows.map((r) => JSON.stringify(r)).join('\n');
const typed = (sec) => ({ type: 'user', timestamp: new Date(T0 + sec * 1000).toISOString(), message: { content: 'build the app' } });
const toolResult = (sec) => ({ type: 'user', timestamp: new Date(T0 + sec * 1000).toISOString(), message: { content: [{ type: 'tool_result', content: 'ok' }] } });

test('lastPromptTime finds what the user typed, not tool results', () => {
  assert.equal(lastPromptTime(transcript(typed(0), toolResult(50), toolResult(90))), T0);
  assert.equal(lastPromptTime(transcript(typed(0), typed(100), toolResult(120))), T0 + 100_000);
  assert.equal(lastPromptTime('not json\n'), null);
});

test('Claude: quick answers do not ring, long work does', () => {
  const text = transcript(typed(0), toolResult(20));
  const input = { cwd: '/home/me/shop', hook_event_name: 'Stop' };
  assert.equal(decide({ agent: 'claude', input, transcriptText: text, now: T0 + 10_000 }), null);
  const m = decide({ agent: 'claude', input, transcriptText: text, now: T0 + 135_000 });
  assert.equal(m.title, 'Claude Code finished · shop');
  assert.match(m.body, /after 2m 15s/);
  assert.equal(decide({ agent: 'claude', input: { ...input, last_assistant_message: 'Built it.\nAll green.' }, transcriptText: text, now: T0 + 40_000 }).body, 'Done after 40s. Built it. All green.');
  assert.ok(decide({ agent: 'claude', input, transcriptText: text, now: T0 + 10_000, minSeconds: 0 }));
  // No prompt time found: with a minimum set, stay quiet; with no minimum, ring.
  assert.equal(decide({ agent: 'claude', input, transcriptText: '', now: T0 }), null);
  assert.ok(decide({ agent: 'claude', input, transcriptText: '', now: T0, minSeconds: 0 }));
  assert.equal(decide({ agent: 'claude', input: { ...input, stop_hook_active: true }, transcriptText: text, now: T0 + 999_000 }), null);
});

test('Codex: rings on a finished turn with the last message, ignores other events', () => {
  const m = decide({ agent: 'codex', input: { type: 'agent-turn-complete', cwd: '/home/me/shop', 'last-assistant-message': 'All tests pass.\nDone.' } });
  assert.deepEqual(m, { title: 'Codex finished · shop', body: 'All tests pass. Done.' });
  assert.equal(decide({ agent: 'codex', input: { type: 'something-else' } }), null);
  assert.equal(decide({ agent: 'codex', input: {} }), null);
});

test('each platform gets a sound and a notification', () => {
  const msg = { title: 'T', body: 'say "hi"' };
  assert.deepEqual(alarmCommands(msg, 'darwin', {})[0], ['afplay', ['/System/Library/Sounds/Glass.aiff']]);
  assert.match(alarmCommands(msg, 'darwin', {})[1][1][1], /display notification "say \\"hi\\""/);
  assert.match(alarmCommands(msg, 'win32', { AAFAIAI_ALARM_SOUND: "C:\\it's.wav" })[0][1][2], /'C:\\it''s\.wav'/);
  assert.match(alarmCommands(msg, 'win32', {}, 3)[0][1][2], /1\.\.3 \| ForEach-Object/);
  const linux = alarmCommands(msg, 'linux', {});
  assert.equal(linux[0][0], 'notify-send');
  assert.ok(linux[1].any.some(([cmd]) => cmd === 'pw-play'));
});

test('Claude install keeps other Stop hooks, is idempotent, and uninstall restores them', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-alarm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  const original = { theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  fs.writeFileSync(file, JSON.stringify(original));
  installClaudeAlarm({ dir });
  installClaudeAlarm({ dir });
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(s.hooks.Stop.length, 2);
  assert.ok(fs.existsSync(path.join(dir, 'aafaiai-alarm', 'alarm.js')));
  assert.equal(uninstallClaudeAlarm({ dir }).removed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), original);
});

test('Codex install adds a top-level notify line, refuses to replace another, and uninstall restores the file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-alarm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.toml');
  const original = 'model = "gpt-5"\n\n[plugins."x@y"]\nenabled = true\n';
  fs.writeFileSync(file, original);
  const r = installCodexAlarm({ dir });
  installCodexAlarm({ dir });
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  assert.equal(lines.filter((l) => l.startsWith('notify')).length, 1);
  assert.ok(lines.findIndex((l) => l.startsWith('notify')) < lines.findIndex((l) => l.startsWith('[')), 'notify must be top-level');
  assert.deepEqual(JSON.parse(lines[0].match(/= (\[.*\])/)[1]), ['node', r.script, '--codex']);
  assert.equal(fs.readFileSync(r.backupPath, 'utf8'), original);
  uninstallCodexAlarm({ dir });
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  fs.writeFileSync(file, 'notify = ["notify-send", "Codex"]\n' + original);
  assert.throws(() => installCodexAlarm({ dir }), /already runs a notify program/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'notify = ["notify-send", "Codex"]\n' + original);
});

test('Codex install works when there is no config yet', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-alarm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  installCodexAlarm({ dir });
  assert.match(fs.readFileSync(path.join(dir, 'config.toml'), 'utf8'), /^notify = \["node", ".+alarm\.js", "--codex"\] # aafaiai alarm\n$/);
});
