#!/usr/bin/env node
// aafaiai alarm: rings and shows a desktop notification when Claude Code or Codex finishes and waits for you.
//   Claude Code: a Stop hook (JSON on stdin). Rings only if the agent worked for AAFAIAI_ALARM_MIN_SECONDS (default 30).
//   Codex:       the `notify` program in ~/.codex/config.toml (JSON as the last argument, type "agent-turn-complete").
//   Test:        node alarm.js --test
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_MIN_SECONDS = 30;

// The moment the user last typed something, read from the end of the Claude Code transcript.
export function lastPromptTime(transcriptText) {
  const lines = transcriptText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"user"')) continue;
    let e;
    try { e = JSON.parse(lines[i]); } catch { continue; }
    if (e.type !== 'user' || e.isMeta || e.isSidechain) continue;
    const content = e.message?.content;
    const typed = typeof content === 'string' || (Array.isArray(content) && content.some((c) => c?.type === 'text'));
    if (!typed) continue; // tool results are not the user
    const t = Date.parse(e.timestamp);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

function readTail(file, bytes = 4 * 1024 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      return buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).at(-1) || '';
const oneLine = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

// Decide whether to ring, and what to say. Pure, so it can be tested.
export function decide({ agent, input, now = Date.now(), minSeconds = DEFAULT_MIN_SECONDS, transcriptText = '' }) {
  if (agent === 'codex') {
    if (input?.type !== 'agent-turn-complete') return null; // only a finished turn
    const project = base(input?.cwd);
    return { title: `Codex finished${project ? ` · ${project}` : ''}`, body: oneLine(input?.['last-assistant-message'], 140) || 'Waiting for you.' };
  }
  if (input?.stop_hook_active) return null; // a hook made Claude continue; it isn't really done yet
  const started = lastPromptTime(transcriptText);
  // A quick answer, or we can't tell how long it worked: respect the minimum and stay quiet.
  if (minSeconds > 0 && (started == null || now - started < minSeconds * 1000)) return null;
  const project = base(input?.cwd);
  const took = started != null ? Math.round((now - started) / 1000) : null;
  const time = took == null ? '' : took >= 60 ? ` after ${Math.floor(took / 60)}m ${took % 60}s` : ` after ${took}s`;
  const last = oneLine(input?.last_assistant_message, 120);
  return { title: `Claude Code finished${project ? ` · ${project}` : ''}`, body: `Done${time}.${last ? ' ' + last : ' Waiting for you.'}` };
}

// Commands that play a sound and show a notification on this platform. Each is tried; missing ones are skipped.
export function alarmCommands({ title, body }, platform = process.platform, env = process.env, repeat = 1) {
  const sound = env.AAFAIAI_ALARM_SOUND;
  if (platform === 'darwin') {
    return [
      ['afplay', [sound || '/System/Library/Sounds/Glass.aiff']],
      ['osascript', ['-e', `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`]],
    ];
  }
  if (platform === 'win32') {
    const wav = (sound || 'C:\\Windows\\Media\\Alarm01.wav').replace(/'/g, "''");
    const times = Math.min(10, Math.max(1, Math.floor(repeat) || 1));
    return [['powershell', ['-NoProfile', '-Command', `$p = New-Object Media.SoundPlayer '${wav}'; 1..${times} | ForEach-Object { $p.PlaySync() }`]]];
  }
  const file = sound || '/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga';
  return [
    ['notify-send', ['--app-name=aafaiai', title, body]],
    // The first player that exists plays the sound.
    { any: [['pw-play', [file]], ['paplay', [file]], ['canberra-gtk-play', ['-i', 'alarm-clock-elapsed']], ['aplay', ['-q', file]]] },
  ];
}

function onPath(cmd) {
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  return (process.env.PATH || '').split(path.delimiter).some((d) => exts.some((x) => fs.existsSync(path.join(d, cmd + x))));
}

// Start each command in the background so the agent is never kept waiting.
function ring(message, repeat) {
  let started = 0;
  for (const c of alarmCommands(message, process.platform, process.env, repeat)) {
    const choice = Array.isArray(c) ? c : c.any.find(([cmd]) => onPath(cmd));
    if (!choice || !onPath(choice[0])) continue;
    const isSound = !Array.isArray(c) || ['afplay', 'powershell'].includes(choice[0]);
    let [cmd, args] = choice;
    if (isSound && repeat > 1 && process.platform !== 'win32') {
      // Play it several times in a row, in a background shell that outlives this hook. Arguments are passed, not quoted.
      args = ['-c', `for i in $(seq ${repeat}); do "$0" "$@"; done`, cmd, ...args];
      cmd = 'sh';
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    started++;
  }
  if (!started) {
    try { fs.writeFileSync(process.platform === 'win32' ? '\\\\.\\CON' : '/dev/tty', '\x07'); } catch { /* no terminal */ }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const env = process.env;
  const repeat = Math.min(10, Math.max(1, Math.floor(Number(env.AAFAIAI_ALARM_REPEAT) || 1)));
  const minSeconds = env.AAFAIAI_ALARM_MIN_SECONDS != null && env.AAFAIAI_ALARM_MIN_SECONDS !== '' ? Number(env.AAFAIAI_ALARM_MIN_SECONDS) : DEFAULT_MIN_SECONDS;
  let message;
  if (args.includes('--test')) {
    message = { title: 'aafaiai alarm', body: 'This is how it sounds when your agent finishes.' };
  } else if (args.includes('--codex')) {
    let input = {};
    try { input = JSON.parse(args.at(-1)); } catch { /* ring anyway */ }
    message = decide({ agent: 'codex', input });
  } else {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    let input = {};
    try { input = JSON.parse(text); } catch { return; }
    message = decide({ agent: 'claude', input, minSeconds, transcriptText: input.transcript_path ? readTail(input.transcript_path) : '' });
  }
  if (!message) return;
  ring(message, repeat);
  // Give background players a moment to start before this process exits.
  await new Promise((r) => setTimeout(r, 200));
}

// True when this file is the script node was asked to run, even through a symlinked folder
// (macOS /var -> /private/var, or a symlinked ~/.claude): compare real paths, not names.
function isMainScript() {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainScript()) {
  // Never break the agent's session: errors are swallowed and the hook exits 0.
  main().catch(() => {}).finally(() => process.exit(0));
}
