import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renderStatusLine, contextFromTranscript } from '../src/statusline.js';
import { installStatusline, uninstallStatusline, SCRIPT_NAME } from '../src/install-statusline.js';

const plain = { NO_COLOR: '1', COLUMNS: '120' };
const input = (tokens, cost, extra = {}) => ({
  context_window: { total_input_tokens: tokens, context_window_size: 1000000, current_usage: tokens ? { cache_read_input_tokens: tokens } : null, ...extra },
  cost: { total_cost_usd: cost },
});

test('shows context size, window and cost', () => {
  assert.equal(renderStatusLine(input(42000, 0.85), plain), 'aafaiai · ctx 42k/1M · $0.85');
});

test('warns with a /compact hint at the threshold, configurable by env', () => {
  assert.equal(renderStatusLine(input(182000, 12.4), plain), 'aafaiai · ▲ ctx 182k/1M · $12.40 · /compact saves money');
  assert.equal(renderStatusLine(input(182000, 12.4), { ...plain, AAFAIAI_WARN_TOKENS: '300000' }), 'aafaiai · ctx 182k/1M · $12.40');
});

test('colors by level, and NO_COLOR turns colors off', () => {
  assert.match(renderStatusLine(input(42000, 1), {}), /\x1b\[32mctx 42k/);
  assert.match(renderStatusLine(input(96000, 1), {}), /\x1b\[33mctx 96k/);
  assert.match(renderStatusLine(input(182000, 1), {}), /\x1b\[1;31m▲ ctx 182k/);
  assert.doesNotMatch(renderStatusLine(input(182000, 1), plain), /\x1b/);
});

test('after /compact or before the first response, shows no stale size', () => {
  const compacted = { context_window: { total_input_tokens: 900000, context_window_size: 1000000, current_usage: null }, cost: { total_cost_usd: 5 } };
  assert.equal(renderStatusLine(compacted, plain), 'aafaiai · ctx compacted · $5.00');
  const zeros = { context_window: { total_input_tokens: 900000, current_usage: { input_tokens: 0, cache_read_input_tokens: 0 } } };
  assert.equal(renderStatusLine(zeros, plain), 'aafaiai · ctx compacted');
  assert.equal(renderStatusLine(input(0, 0), plain), 'aafaiai · ctx — · $0.00');
  assert.equal(renderStatusLine({}, plain), 'aafaiai · ctx —');
});

test('drops the hint on narrow terminals', () => {
  assert.equal(renderStatusLine(input(182000, 12.4), { ...plain, COLUMNS: '40' }), 'aafaiai · ▲ ctx 182k/1M · $12.40');
});

test('falls back to the session log on older Claude Code versions', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-sl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 's.jsonl');
  const line = (o) => JSON.stringify(o);
  fs.writeFileSync(log, [
    line({ type: 'assistant', message: { usage: { input_tokens: 2, cache_read_input_tokens: 170000, cache_creation_input_tokens: 998 } } }),
    line({ type: 'assistant', isSidechain: true, message: { usage: { input_tokens: 5 } } }), // subagent: ignored
    '{"partial',
  ].join('\n'));
  assert.deepEqual(contextFromTranscript(log), { tokens: 171000, compacted: false });
  assert.equal(renderStatusLine({ transcript_path: log }, plain), 'aafaiai · ▲ ctx 171k · /compact saves money');
  fs.appendFileSync(log, '\n' + line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 967335, postTokens: 25070 } }));
  assert.deepEqual(contextFromTranscript(log), { tokens: 25070, compacted: true });
  assert.deepEqual(contextFromTranscript(path.join(dir, 'missing.jsonl')), { tokens: null, compacted: false });
});

function configDir(t, settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-cfg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (settings !== undefined) fs.writeFileSync(path.join(dir, 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
  return dir;
}
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));

test('install keeps other settings, copies a runnable script, and backs up', (t) => {
  const dir = configDir(t, { theme: 'dark', permissions: { allow: ['Bash(ls)'] } });
  const r = installStatusline({ dir });
  const s = read(dir);
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(s.statusLine.type, 'command');
  assert.ok(s.statusLine.command.includes(SCRIPT_NAME));
  assert.ok(fs.existsSync(r.scriptPath));
  assert.ok(fs.existsSync(r.backupPath));
  assert.equal(installStatusline({ dir }).updated, true);
});

test('install creates settings when none exist', (t) => {
  const dir = configDir(t);
  installStatusline({ dir });
  assert.ok(read(dir).statusLine.command.includes(SCRIPT_NAME));
});

test('never replaces another status line without --force, and uninstall restores it', (t) => {
  const theirs = { type: 'command', command: '~/my-line.sh' };
  const dir = configDir(t, { statusLine: theirs });
  assert.throws(() => installStatusline({ dir }), /already have a status line: ~\/my-line\.sh/);
  assert.deepEqual(read(dir).statusLine, theirs);

  installStatusline({ dir, force: true });
  assert.ok(read(dir).statusLine.command.includes(SCRIPT_NAME));
  const r = uninstallStatusline({ dir });
  assert.deepEqual(r, { removed: true, restored: true, settingsPath: path.join(dir, 'settings.json') });
  assert.deepEqual(read(dir).statusLine, theirs);
  assert.ok(!fs.existsSync(path.join(dir, SCRIPT_NAME)));
});

test('uninstall removes only our status line', (t) => {
  const dir = configDir(t, { theme: 'dark' });
  installStatusline({ dir });
  uninstallStatusline({ dir });
  assert.deepEqual(read(dir), { theme: 'dark' });
  assert.equal(uninstallStatusline({ dir }).removed, false);
});

test('leaves invalid settings files untouched', (t) => {
  const dir = configDir(t, '{ broken');
  assert.throws(() => installStatusline({ dir }), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{ broken');
  assert.ok(!fs.existsSync(path.join(dir, SCRIPT_NAME)));
});
