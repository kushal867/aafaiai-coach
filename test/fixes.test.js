import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { analyze } from '../src/analyze.js';
import { parseExecScript } from '../src/codex.js';

function logDir(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aafaiai-fixes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'session.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  return dir;
}

test('parses commands from Codex exec scripts', () => {
  const cmds = (script) => parseExecScript(script, '/w').map((c) => c.input.command ?? c.name);
  assert.deepEqual(cmds('await Promise.allSettled([tools.exec_command({workdir:"/w/a",cmd:"npm test",max_output_tokens:400}),tools.exec_command({cmd:"git status"})])'), ['npm test', 'git status']);
  assert.deepEqual(cmds('let p="/w";await Promise.allSettled(["ls","npm run build"].map(cmd=>tools.exec_command({cmd,workdir:p,max_output_tokens:cmd.includes("x")?3:5})))'), ['ls', 'npm run build']);
  assert.deepEqual(cmds('text(await tools.exec_command({cmd:`cd ${p} && ls`})); tools.apply_patch("x")'), ['cd ${p} && ls', 'apply_patch']);
  assert.deepEqual(cmds('tools.exec_command({cmd:"echo tools.exec_command({cmd:\\"no\\"})"})'), ['echo tools.exec_command({cmd:"no"})']);
  const read = parseExecScript('tools.exec_command({cmd:"sed -n \'1,80p\' src/a.js",workdir:"/w"})', '/x')[0];
  assert.equal(read.name, 'Read');
  assert.equal(read.input.file_path, path.resolve('/w', 'src/a.js'));
});

test('finds failures inside Codex exec script results', (t) => {
  const timestamp = new Date().toISOString();
  const rec = (type, payload) => ({ timestamp, type, payload });
  const script = 'await Promise.allSettled([tools.exec_command({cmd:"npm test"}),tools.exec_command({cmd:"ls"})]).then(r=>r.forEach(x=>text(x)))';
  const result = (code) => JSON.stringify({ status: 'fulfilled', value: { exit_code: code, output: code ? 'Error: tests failed' : 'x' } });
  const lines = [rec('session_meta', { id: 'c1', cwd: '/w' })];
  for (let i = 0; i < 2; i++) {
    lines.push(rec('response_item', { type: 'custom_tool_call', call_id: `c${i}`, name: 'exec', input: script }));
    lines.push(rec('response_item', { type: 'custom_tool_call_output', call_id: `c${i}`, output: [
      { type: 'input_text', text: 'Script completed\nWall time 0.1 seconds\nOutput:\n' },
      { type: 'input_text', text: `${result(1)}\n${result(0)}` },
    ] }));
  }
  const r = analyze({ sources: [{ agent: 'codex', dir: logDir(t, lines) }], days: 0 });
  assert.deepEqual(r.tools.map((x) => [x.name, x.count]), [['Bash', 4]]);
  assert.equal(r.totals.errors, 2);
  assert.equal(r.failures[0].detail, 'npm test');
  assert.equal(r.failures[0].count, 2);
});

test('counts only activity and cost inside the time window', (t) => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const at = (d) => `2026-${d}T12:00:00Z`;
  const base = { sessionId: 'long', cwd: '/w' };
  const turn = (id, d, out) => ({ ...base, type: 'assistant', timestamp: at(d), message: { id, usage: { input_tokens: 1, output_tokens: out } } });
  const dir = logDir(t, [
    turn('m1', '09-19', 100), // long before the window
    { ...base, type: 'cost-state', totalCostUSD: 500 },
    turn('m2', '11-20', 20), // before the previous window (Dec 3 - Dec 10 is current, Nov 26 - Dec 3 is previous)
    turn('m3', '11-28', 10), // previous period
    { ...base, type: 'cost-state', totalCostUSD: 520 },
    turn('m4', '12-05', 1), // current period
    { ...base, type: 'cost-state', totalCostUSD: 526 },
  ]);
  const r = analyze({ sources: [{ agent: 'claude', dir }], days: 7, compare: true, now });
  assert.equal(r.totals.turns, 1);
  assert.equal(r.totals.output, 1);
  assert.equal(r.totals.costUSD, 6);
  assert.equal(r.sessions[0].start, Date.parse(at('12-05')));
  assert.equal(r.previous.turns, 1);
  assert.equal(r.previous.output, 10);
  assert.equal(r.previous.costUSD, 20);
});

test('matches project files when Windows paths mix \\ and /', async () => {
  const { buildSuggestions } = await import('../src/report.js');
  const md = buildSuggestions({
    rereads: [{ agent: 'claude', project: 'C:\\work\\app', file: 'C:/work/app/src/a.js', extraReads: 3, wastedTokens: 10 }],
    failures: [],
    loops: [],
  });
  assert.match(md, /`src\/a\.js`/);
});
