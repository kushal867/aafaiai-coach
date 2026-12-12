import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { askJudge, chooseModel, classifyTask, codexModels, describePlan, judgeCommand, planStart } from '../src/start.js';

const CLI = fileURLToPath(new URL('../bin/aafaiai-coach.js', import.meta.url));
const MODELS = [
  { slug: 'big', description: 'Go-to model for coding.', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }] },
  { slug: 'small', description: 'Fast and affordable model for easier tasks.', supported_reasoning_levels: [{ effort: 'low' }] },
];
const never = async () => { throw new Error('judge should not be asked'); };

test('sorts tasks by difficulty, and hard words win over quick ones', () => {
  const cases = {
    quick: ['fix the typo in README', 'rename getUser to fetchUser', 'run the tests', 'what does parse.js do'],
    normal: ['add a dark mode button', 'fix the login bug', 'add a commit button to the toolbar'],
    hard: ['refactor the parser', 'rename the auth module', 'investigate the flaky test', `add ${'detail '.repeat(160)}`],
    unclear: ['hello claude', 'kina yo chaldaina', ''],
  };
  for (const [level, tasks] of Object.entries(cases)) for (const t of tasks) assert.equal(classifyTask(t).level, level, t);
});

test('picks a model and effort, and leaves unclear tasks on the user default', () => {
  assert.deepEqual(['quick', 'normal', 'hard'].map((l) => chooseModel('claude', l).model), ['haiku', 'sonnet', 'opus']);
  assert.deepEqual(chooseModel('codex', 'quick', MODELS), { model: 'small', effort: 'low' });
  assert.deepEqual(chooseModel('codex', 'hard', MODELS), { model: 'big', effort: 'high' });
  assert.deepEqual(chooseModel('claude', 'unclear'), {});
  // No model list: change only the effort.
  assert.deepEqual(chooseModel('codex', 'hard', []), { model: undefined, effort: 'high' });
});

test('reads only models Codex lists, best first, and survives a broken file', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-codex-'));
  assert.deepEqual(codexModels(home), []);
  const file = path.join(home, 'models_cache.json');
  fs.writeFileSync(file, JSON.stringify({ models: [
    { slug: 'b', visibility: 'list', priority: 2 }, { slug: 'hidden', visibility: 'hide', priority: 0 },
    { slug: 'a', visibility: 'list', priority: 1 }, { slug: 'x"; bad', visibility: 'list', priority: 0 }] }));
  assert.deepEqual(codexModels(home).map((m) => m.slug), ['a', 'b']);
  fs.writeFileSync(file, '{broken');
  assert.deepEqual(codexModels(home), []);
});

test('asks the small model only when the words are unclear', async () => {
  assert.equal((await planStart('claude', 'add a button', { judge: never })).model, 'sonnet');
  const judged = await planStart('claude', 'kina yo chaldaina', { judge: async () => 'hard' });
  assert.equal(judged.model, 'opus');
  assert.match(describePlan(judged), /judged by Claude's small model/);
  const unsure = await planStart('claude', 'hello claude', { judge: async () => 'unclear' });
  assert.deepEqual(unsure.args, ['--', 'hello claude']);
  assert.match(describePlan(unsure), /your default model/);
});

test('the judge accepts one known word and treats anything else as unclear', async () => {
  const reply = (error, out) => (file, args, options, done) => { done(error, out); };
  assert.equal(await askJudge('claude', 'x y', [], reply(null, 'Normal.\n')), 'normal');
  assert.equal(await askJudge('claude', 'x y', [], reply(null, 'run rm -rf')), 'unclear');
  assert.equal(await askJudge('claude', 'x y', [], reply(new Error('timeout'), 'hard')), 'unclear');
  const { args } = judgeCommand('claude', '--version now');
  assert.deepEqual(args.slice(-2), ['--', '--version now']);
  assert.ok(args.includes('--no-session-persistence'));
});

test('--start opens the agent with the model and passes the task as plain text', { skip: process.platform === 'win32' }, () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-bin-'));
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nprintf "[%s]" "$@"\nexit 7\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const r = spawnSync(process.execPath, [CLI, '--start', 'add a button; $(touch hacked)'], { env, encoding: 'utf8' });
  assert.match(r.stdout, /\[--model\]\[sonnet\]\[--\]\[add a button; \$\(touch hacked\)\]/);
  assert.equal(r.status, 7);
  const missing = spawnSync(process.execPath, [CLI, '--start', 'add a button'], { env: { ...env, PATH: '/nonexistent' }, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /could not find "claude"/);
});

test('--dry-run opens nothing, and wrong combinations are refused', () => {
  assert.match(execFileSync(process.execPath, [CLI, '--start', 'fix the typo', '--dry-run'], { encoding: 'utf8' }), /haiku/);
  for (const args of [['--start', 'update'], ['--start', 'fix it', '--days', '3'], ['--dry-run'], ['--start', 'fix it', '--agent', 'all']]) {
    assert.equal(spawnSync(process.execPath, [CLI, ...args]).status, 1, args.join(' '));
  }
});
