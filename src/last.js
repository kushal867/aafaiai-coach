// --last: find the command the agent kept retrying with the same error in its most recent session,
// and say what to write in CLAUDE.md / AGENTS.md so it stops.

// Errors where the command never ran: the harness, a hook, a classifier or a sandbox stopped it.
export const NOT_RUN_RE = /gave no verdict|<tool_use_error>|^\s*Blocked:|hook (?:blocked|error|denied)|PreToolUse|Permission to use .* (?:has been )?denied|Failed to create stream fd: Operation not permitted/i;

const WRAPPERS = new Set(['sudo', 'env', 'npx', 'pnpx', 'bunx', 'time', 'nohup', 'timeout', 'uv', 'poetry']);

const INTERPRETERS = /^(?:\S*\/)?(?:python[\d.]*|node|bash|sh|zsh|ruby|perl|deno|bun|tsx|ts-node)$/;
const SETUP_RE = /^(?:cd|pushd|popd|source|\.|export|set|unset|trap|for|while|if|do|done|then|fi|else|case|esac|echo|printf|sleep|true|false|\{|\})(?:\s|$)/;
// Scripts the agent writes inline (heredocs, python -c, node -e) are one-off code, not project commands.
const INLINE_RE = /<<-?\s*['"]?\w+|(?:^|[\s;&|(])(?:python3?|node|ruby|perl|bash|sh|zsh|deno|bun)\s+(?:-\S+\s+)*-[ce]\s/;

// Split a shell command into steps on newlines, ;, && and || that are outside quotes.
function steps(text) {
  const out = [];
  let cur = '', quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = null; else if (ch === '\\' && quote === '"') cur += text[i++] ?? ''; cur += ch; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '\n' || ch === ';' || ((ch === '&' || ch === '|') && text[i + 1] === ch)) {
      out.push(cur); cur = '';
      if (ch !== '\n' && ch !== ';') i++;
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

// "cd app && FOO=1 npx vitest run --reporter dot" -> "vitest run".
// null for inline scripts and for chains of several commands: we can't tell which step failed.
export function commandKey(command) {
  const text = String(command);
  if (INLINE_RE.test(text)) return null;
  const keys = [];
  for (const part of steps(text)) {
    // Drop "cd X &&" style setup steps and leading VAR=value assignments (quoted values may hold spaces).
    const step = part.trim().replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s*)+/, '');
    if (!step || step.startsWith('#') || SETUP_RE.test(step)) continue;
    const words = step.split(/\s+/);
    if (words.some(w => /\/tmp\/|scratchpad/.test(w))) return null; // the agent's own scratch script
    while (words.length > 1 && (WRAPPERS.has(words[0]) || /^\d+[smh]?$/.test(words[0]))) words.shift();
    // A program or script given through a variable ($S/venv/bin/python $S/check.py) is scratch work too.
    if (/^["']?\$/.test(words[0])) return null;
    if (INTERPRETERS.test(words[0]) && /^["']?\$/.test(words.find((w, i) => i && !w.startsWith('-')) || '')) return null;
    const program = words.shift().replace(/^.*\//, '');
    if (!/^[\w.+-]+$/.test(program)) return null;
    const sub = words.find(w => !w.startsWith('-'));
    const keepSub = sub && /^[\w:@./-]+$/.test(sub) && sub.length <= 60 ? sub : null;
    keys.push([program, keepSub].filter(Boolean).join(' '));
  }
  return keys.length === 1 ? keys[0] : null;
}

const ERROR_LINE_RE = /\*\*\*|error|fail|not found|cannot|can't|unable|denied|refused|missing|undefined|exception|invalid|no such|not set|EADDRINUSE|ENOENT/i;

function meaningfulLines(error) {
  return String(error).split('\n').map(l => l.trim())
    .filter(l => l && !/^at\s/.test(l) && !/^[-=─━*~^]+$/.test(l) && !/^File ".*", line \d+/.test(l));
}

// The line that says what went wrong, with numbers, times, hashes and temp paths removed,
// so "failed after 2.3s" and "failed after 4.1s" count as the same error.
// Empty when no line looks like an error (e.g. grep -c printing 0): we can't say why it failed.
export function errorLine(error) {
  return [...meaningfulLines(error)].reverse().find(l => ERROR_LINE_RE.test(l)) || '';
}

export function errorSignature(error) {
  return errorLine(error).toLowerCase()
    .replace(/\d{4}-\d\d-\d\d[t ]?[\d:.]*z?/g, '<time>')
    .replace(/(?:\/tmp|\/var\/folders|\/private\/var)\/\S+/g, '<tmp>')
    .replace(/\b[0-9a-f]{7,}\b/g, '<hex>')
    .replace(/\d+(?:\.\d+)?\s*(?:ms|s|sec|seconds|m|min)\b/g, '<dur>')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

function suggest(agent, key, error) {
  const file = agent === 'codex' ? 'AGENTS.md' : 'CLAUDE.md';
  const env = /\b([A-Z][A-Z0-9_]{2,})\s+(?:is\s+)?(?:not set|undefined|missing|required|must be set)\b/.exec(error)
    || /(?:missing|undefined|required|set the)\s+(?:env(?:ironment)? var(?:iable)?\s+)?['"`]?([A-Z][A-Z0-9_]{2,})\b/.exec(error);
  if (env) return `Add to ${file}: "${env[1]} must be set before running ${key}. It comes from <where it is defined, e.g. .env>."`;
  const missing = /(?:^|\s|:)([\w.+-]+): (?:command )?not found/m.exec(error) || /command not found: ([\w.+-]+)/.exec(error);
  if (missing) return `${missing[1]} is not installed where the agent runs. Add to ${file}: "Don't use ${missing[1]} here; use <the command that works> instead."`;
  const mod = /Cannot find module '([^']+)'|No module named '([^']+)'|Cannot find package '([^']+)'/.exec(error);
  if (mod) return `Dependency ${mod[1] || mod[2] || mod[3]} is missing. Add to ${file} how this project installs dependencies (for example "run npm install first" or "use the .venv").`;
  if (/EADDRINUSE|address already in use/i.test(error)) {
    return `A server was already running on that port. Add to ${file}: "Check whether the dev server is already running before starting it."`;
  }
  return `If you know the command that works, write it in ${file} so the agent uses it instead of retrying "${key}".`;
}

// sessions: analyze(..., { diagnose: true }).sessions. skipId: the session this command is running inside.
export function diagnoseLast(sessions, { skipId } = {}) {
  const latest = sessions
    .filter(s => s.end != null && s.id !== skipId)
    .reduce((best, s) => !best || s.end > best.end ? s : best, null);
  if (!latest) return { session: null, finding: null };
  const { id, agent, project, title, end } = latest;
  const runs = latest.commandRuns || [];
  const groups = new Map();
  for (const run of runs) {
    const key = run.ok ? null : commandKey(run.command);
    const signature = key && errorSignature(run.error);
    if (!signature) continue;
    const gid = JSON.stringify([key, signature]);
    const g = groups.get(gid) || { key, signature, failures: [] };
    g.failures.push(run);
    groups.set(gid, g);
  }
  const best = [...groups.values()].filter(g => g.failures.length >= 2)
    .sort((a, b) => b.failures.length - a.failures.length || (b.failures.at(-1).time ?? 0) - (a.failures.at(-1).time ?? 0))[0];
  const session = { id, agent, project, title: title ?? null, end, commands: runs.length, failed: runs.filter(r => !r.ok).length };
  if (!best) return { session, finding: null };

  const sameCommand = runs.filter(r => commandKey(r.command) === best.key);
  const last = best.failures.at(-1);
  const laterOk = sameCommand.find(r => r.ok && (r.time ?? -Infinity) >= (last.time ?? -Infinity));
  return {
    session,
    finding: {
      command: best.key,
      example: last.command,
      directory: last.directory,
      failures: best.failures.length,
      runs: sameCommand.length,
      evidence: best.failures.length >= 3 ? 'strong' : 'weak',
      error: last.error,
      times: best.failures.map(f => f.time ?? null),
      fixedAt: laterOk ? laterOk.time ?? null : null,
      suggestion: suggest(agent, best.key, last.error),
    },
  };
}

const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const clock = t => t == null ? '?' : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const base = p => String(p || '').split(/[\\/]/).filter(Boolean).at(-1) || '(unknown)';

// Strip control characters from log text so it can't move the cursor or recolour the terminal.
const clean = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');

export function formatDiagnosis({ session, finding }, { color = false } = {}) {
  const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const [bold, dim, red, green, magenta] = ['1', '2', '31', '32', '35'].map(paint);
  if (!session) return 'No session found.';
  const out = [magenta(bold('Last session')) + dim(` · ${session.agent} · `) + bold(clean(base(session.project))) +
    dim(` · ended ${day(session.end)}`) + (session.title ? dim(` · "${clean(clip(session.title, 50))}"`) : '')];
  if (!finding) {
    out.push(green(session.failed
      ? `${session.failed} of ${session.commands} commands failed, but none failed twice with the same error. Nothing to fix.`
      : `${session.commands} commands ran, none failed. Nothing to fix.`));
  } else {
    const f = finding;
    out.push('', red(bold(`✗ ${clean(f.command)} failed ${f.failures} of ${f.runs} runs with the same error`)) +
      (f.evidence === 'weak' ? dim(' (only 2 failures, so weak evidence)') : ''));
    const first = f.example.split('\n').find(l => l.trim()) || f.example;
    out.push(`  ${dim('$')} ${clean(clip(first.trim(), 100))}${f.example.trim().includes('\n') ? dim('  (multi-line)') : ''}`);
    const lines = meaningfulLines(f.error);
    const at = lines.findLastIndex(l => ERROR_LINE_RE.test(l));
    for (const line of lines.slice(Math.max(0, at - 2), at + 1)) out.push(`  ${dim('│')} ${red(clean(clip(line, 110)))}`);
    out.push(dim(`  at ${f.times.map(clock).join(', ')}`) + (f.fixedAt != null ? green(` · it worked at ${clock(f.fixedAt)}`) : dim(' · it never worked after that')));
    out.push('', green(bold('→ ')) + clean(f.suggestion));
  }
  return out.join('\n');
}
