#!/usr/bin/env node
// aafaiai coach — CLI entry point.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.js';
import { printReport, buildSuggestions } from '../src/report.js';
import { CODEX_LOG_DIRS, DEFAULT_LOG_DIR } from '../src/parse.js';

const { version: VERSION } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const HELP = `
aafaiai coach — find where your AI coding agent wastes time and money.

Usage
  aafaiai-coach [options]

Options
  --days <n>        Only sessions from the last n days (default 30, 0 = all time)
  --compare         Compare with the preceding period (uses 7 days unless --days is set)
  --project <text>  Only projects whose path contains <text>
  --top <n>         Rows per section (default 10)
  --agent <name>    claude, codex, or all (default all, or claude with --dir)
  --suggest [file]  Write project instructions (default aafaiai-coach-suggestions.md)
  --html [file]     Write a local HTML report (default aafaiai-coach-report.html)
  --json            Print raw results as JSON
  --dir <path>      Use a custom log folder for one agent
  --last            Find the command your last session kept retrying, and what to fix
  --wrapped [year]  Make a shareable Agent Wrapped card (default this year)

Right model for the work (Claude Code and Codex)
  --start "<task>"  Pick a model that fits the task and open the agent with it
                    (Claude Code unless you add --agent codex; this session only).
                    If the wording is unclear, the agent's own small model decides
  --dry-run         With --start: show the choice without opening anything

Live status line (Claude Code)
  --install-statusline    Show live context size and cost in Claude Code
                          (add --force to replace an existing status line)
  --uninstall-statusline  Remove it and restore any previous status line
  --statusline            Render the status line from JSON on stdin

Loop guard (Claude Code)
  --install-loopguard     Warn the agent when the same command keeps failing with the same error
  --uninstall-loopguard   Remove it

Alarm (Claude Code and Codex)
  --install-alarm         Ring and show a notification when the agent finishes and waits for you
                          (Claude Code: only after 30s+ of work; use --agent to pick one)
  --uninstall-alarm       Remove it
  --alarm-test            Ring once now
  -v, --version     Show version
  -h, --help        Show this help

Everything runs on your computer. Nothing is uploaded, except that --start gives
your task to the agent you chose.
`;

function parseArgs(argv) {
  const o = { days: null, top: 10, project: null, json: false, suggest: null, html: null, dir: null, agent: null, compare: false, wrapped: null, mode: null, force: false, start: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--') || v === '-h' || v === '-v') fail(`${a} needs a value`);
      return v;
    };
    const output = (fallback) => argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[++i] : fallback;
    if (a === '--days') o.days = Number(next());
    else if (a === '--top') o.top = Number(next());
    else if (a === '--project') o.project = next();
    else if (a === '--dir') o.dir = next();
    else if (a === '--agent') o.agent = next();
    else if (a === '--last') o.last = true;
    else if (a === '--start') o.start = next().trim();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--compare') o.compare = true;
    else if (['--statusline', '--install-statusline', '--uninstall-statusline', '--install-loopguard', '--uninstall-loopguard', '--install-alarm', '--uninstall-alarm', '--alarm-test'].includes(a)) {
      if (o.mode && o.mode !== a) fail(`${o.mode} and ${a} can't be used together`);
      o.mode = a;
    }
    else if (a === '--force') o.force = true;
    else if (a === '--wrapped') o.wrapped = /^\d{4}$/.test(argv[i + 1] ?? '') ? Number(argv[++i]) : new Date().getFullYear();
    else if (a === '--json') o.json = true;
    else if (a === '--suggest') o.suggest = output('aafaiai-coach-suggestions.md');
    else if (a === '--html') o.html = output('aafaiai-coach-report.html');
    else if (a === '-h' || a === '--help') { console.log(HELP); process.exit(0); }
    else if (a === '-v' || a === '--version') { console.log(VERSION); process.exit(0); }
    else fail(`Unknown option: ${a}`);
  }
  if (o.force && o.mode !== '--install-statusline') fail('--force only works with --install-statusline');
  if (o.dryRun && o.start == null) fail('--dry-run only works with --start');
  if (o.start != null) {
    // One word could be read as a subcommand of the agent, such as "update".
    if (!/\s/.test(o.start)) fail('--start needs a task in quotes, for example --start "fix the login bug"');
    const allowed = new Set(['--start', '--agent', '--dry-run']);
    for (let i = 0; i < argv.length; i++) {
      if (!allowed.has(argv[i])) fail('--start supports --agent and --dry-run (put the task in quotes)');
      if (argv[i] !== '--dry-run') i++;
    }
    if (o.agent === 'all') fail('--start opens one agent: use --agent claude or --agent codex');
  }
  if (o.wrapped != null) {
    const thisYear = new Date().getFullYear();
    if (o.wrapped < 2000 || o.wrapped > thisYear) fail(`--wrapped year must be between 2000 and ${thisYear}`);
    const extra = [['--days', o.days != null], ['--compare', o.compare], ['--html', o.html], ['--suggest', o.suggest]].find(([, used]) => used);
    if (extra) fail(`--wrapped can't be combined with ${extra[0]}`);
  }
  if (o.last && (o.days != null || o.compare || o.html || o.suggest || o.wrapped != null || o.mode || argv.includes('--top'))) {
    fail('--last supports --agent, --project, --dir and --json');
  }
  o.days ??= o.compare ? 7 : 30;
  o.agent ??= o.dir ? 'claude' : 'all';
  if (!Number.isFinite(o.days) || o.days < 0) fail('--days must be 0 or more');
  if (!Number.isInteger(o.top) || o.top < 1) fail('--top must be a whole number of 1 or more');
  if (!['claude', 'codex', 'all'].includes(o.agent)) fail('--agent must be claude, codex, or all');
  if (o.dir && o.agent === 'all') fail('--dir requires a single agent (claude or codex)');
  if (o.compare && o.days === 0) fail('--compare requires a finite period (--days > 0)');
  if (o.html && o.suggest && path.resolve(o.html) === path.resolve(o.suggest)) fail('--html and --suggest need different output files');
  return o;
}

function fail(msg) {
  console.error(`aafaiai-coach: ${msg}\nRun npx aafaiai-coach --help for options.`);
  process.exit(1);
}

const opts = parseArgs(process.argv.slice(2));

if (opts.start != null) {
  const { planStart, describePlan, launch } = await import('../src/start.js');
  const plan = await planStart(opts.agent === 'codex' ? 'codex' : 'claude', opts.start);
  console.log(describePlan(plan));
  if (opts.dryRun) process.exit(0);
  try {
    process.exit(await launch(plan));
  } catch (error) {
    fail(error.message);
  }
}
if (opts.mode === '--statusline') {
  const { renderStatusLine } = await import('../src/statusline.js');
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let input = {};
  try { input = JSON.parse(text || '{}'); } catch { /* render what we can */ }
  console.log(renderStatusLine(input));
  process.exit(0);
}
if (opts.mode === '--install-statusline') {
  const { installStatusline } = await import('../src/install-statusline.js');
  try {
    const r = installStatusline({ force: opts.force });
    console.log(`
  ✓ aafaiai live status line ${r.updated ? 'updated' : 'installed'}
    Script:   ${r.scriptPath}
    Settings: ${r.settingsPath}${r.backupPath ? `\n    Backup:   ${r.backupPath}` : ''}

  Start a new Claude Code session to see it. It turns red with a /compact hint
  when the context reaches 150k tokens (change with AAFAIAI_WARN_TOKENS).
  Remove it any time: npx aafaiai-coach --uninstall-statusline
`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}
if (opts.mode === '--install-loopguard') {
  const { installLoopguard } = await import('../src/install-loopguard.js');
  try {
    const r = installLoopguard();
    console.log(`
  ✓ aafaiai loop guard ${r.updated ? 'updated' : 'installed'}
    Hook:     ${r.guardDir}
    Settings: ${r.settingsPath}${r.backupPath ? `\n    Backup:   ${r.backupPath}` : ''}

  In new Claude Code sessions, when the same command fails 3 times with the same
  error, Claude gets a note to stop retrying and find the cause (change the number
  with AAFAIAI_LOOP_LIMIT). It never blocks a command.
  Remove it any time: npx aafaiai-coach --uninstall-loopguard
`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}
if (opts.mode === '--uninstall-loopguard') {
  const { uninstallLoopguard } = await import('../src/install-loopguard.js');
  try {
    const r = uninstallLoopguard();
    console.log(r.removed ? `✓ Removed the aafaiai loop guard (${r.settingsPath}).` : `No aafaiai loop guard found in ${r.settingsPath}. Nothing changed.`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}
if (opts.mode === '--alarm-test') {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [fileURLToPath(new URL('../src/alarm.js', import.meta.url)), '--test'], { stdio: 'inherit' });
  console.log('Rang the aafaiai alarm. Change the sound with AAFAIAI_ALARM_SOUND=/path/to/sound.');
  process.exit(0);
}
if (opts.mode === '--install-alarm' || opts.mode === '--uninstall-alarm') {
  const m = await import('../src/install-alarm.js');
  const { claudeConfigDir } = await import('../src/install-statusline.js');
  const install = opts.mode === '--install-alarm';
  // Without --agent: every agent that is set up on this computer.
  const agents = opts.agent && opts.agent !== 'all' ? [opts.agent]
    : [['claude', claudeConfigDir()], ['codex', m.codexHome()]].filter(([, d]) => fs.existsSync(d)).map(([a]) => a);
  if (!agents.length) fail('Neither Claude Code nor Codex settings were found.');
  let failed = false;
  for (const agent of agents) {
    const name = agent === 'codex' ? 'Codex' : 'Claude Code';
    try {
      if (install) {
        const r = agent === 'codex' ? m.installCodexAlarm() : m.installClaudeAlarm();
        const where = r.configPath || r.settingsPath;
        console.log(`  ✓ ${name}: alarm ${r.updated ? 'updated' : 'installed'} (${where})${r.backupPath ? `\n    Backup: ${r.backupPath}` : ''}`);
      } else {
        const r = agent === 'codex' ? m.uninstallCodexAlarm() : m.uninstallClaudeAlarm();
        console.log(r.removed ? `  ✓ ${name}: alarm removed` : `  ${name}: no aafaiai alarm found, nothing changed`);
      }
    } catch (error) {
      failed = true;
      console.error(`  ✗ ${name}: ${error.message}`);
    }
  }
  if (install) {
    console.log(`
  It rings in new sessions when the agent finishes and waits for you.
  Claude Code rings only after 30+ seconds of work (AAFAIAI_ALARM_MIN_SECONDS).
  Try it: npx aafaiai-coach --alarm-test · Remove: npx aafaiai-coach --uninstall-alarm`);
  }
  process.exit(failed ? 1 : 0);
}
if (opts.mode === '--uninstall-statusline') {
  const { uninstallStatusline } = await import('../src/install-statusline.js');
  try {
    const r = uninstallStatusline();
    console.log(r.removed
      ? `✓ Removed the aafaiai status line${r.restored ? ' and restored your previous one' : ''} (${r.settingsPath}).`
      : `No aafaiai status line found in ${r.settingsPath}. Nothing changed.`);
  } catch (error) {
    fail(error.message);
  }
  process.exit(0);
}
const defaults = [
  { agent: 'claude', dir: DEFAULT_LOG_DIR },
  ...CODEX_LOG_DIRS.map((dir) => ({ agent: 'codex', dir })),
];
const candidates = opts.dir ? [{ agent: opts.agent, dir: opts.dir }]
  : defaults.filter(({ agent }) => opts.agent === 'all' || opts.agent === agent);
const sources = candidates.filter(({ dir }) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory());
if (!sources.length) fail(`no log folders found: ${candidates.map(({ dir }) => dir).join(', ')}`);

if (opts.last) {
  const { diagnoseLast, formatDiagnosis } = await import('../src/last.js');
  const report = analyze({ sources, days: 0, project: opts.project, diagnose: true });
  // Inside Claude Code, the session running this command is still open: diagnose the one before it.
  const diagnosis = diagnoseLast(report.sessions, { skipId: process.env.CLAUDE_CODE_SESSION_ID });
  const color = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
  console.log(opts.json ? JSON.stringify(diagnosis, null, 2) : formatDiagnosis(diagnosis, { color }));
  process.exit(0);
}

if (opts.wrapped != null) {
  const { wrappedStats, buildWrappedHtml } = await import('../src/wrapped.js');
  const stats = wrappedStats(analyze({ sources, days: 0, project: opts.project }), opts.wrapped);
  if (opts.json) {
    console.log(JSON.stringify(stats, null, 2));
  } else if (!stats.requests) {
    console.log(`No agent activity found in ${opts.wrapped}.`);
  } else {
    const file = `aafaiai-wrapped-${opts.wrapped}.html`;
    try {
      fs.writeFileSync(file, buildWrappedHtml(stats), { mode: 0o600 });
    } catch (error) {
      fail(`could not write ${file}: ${error.message}`);
    }
    console.log(`
  Agent Wrapped · ${opts.wrapped}${stats.inProgress ? ' so far' : ''}
  ${stats.activeDays} active coding days · ${stats.sessions} sessions · ${stats.longestStreak}-day longest streak
  ${stats.busiestWeekday} was your busiest coding day.

  Open ${file} in your browser and click "Download PNG" to share it.
`);
  }
  process.exit(0);
}

const result = analyze({ sources, days: opts.days, project: opts.project, compare: opts.compare });

function writeReport(file, content, label) {
  try {
    fs.writeFileSync(file, content, { mode: 0o600 });
  } catch (error) {
    fail(`could not write ${file}: ${error.message}`);
  }
  console.error(`Wrote ${label} to ${file}`);
}

if (opts.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  printReport(result, opts);
}

if (opts.html) {
  const { buildHtmlReport } = await import('../src/html.js');
  writeReport(opts.html, buildHtmlReport(result, opts), 'HTML report');
}
if (opts.suggest) writeReport(opts.suggest, buildSuggestions(result), 'project instruction suggestions');
