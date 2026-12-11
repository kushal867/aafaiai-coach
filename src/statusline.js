// aafaiai coach live status line for Claude Code.
// Standalone on purpose: it only uses Node built-ins, so the installer can copy this file
// next to Claude Code's settings and run it directly. Claude Code runs it after every
// assistant message and pipes session details as JSON on stdin.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DEFAULT_WARN_TOKENS = 150000;
const CAUTION_SHARE = 0.55; // yellow from ~55% of the warning level

const tok = (n) => (n >= 1e6 ? +(n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));
const sumUsage = (u) => (u?.input_tokens || 0) + (u?.cache_read_input_tokens || 0) + (u?.cache_creation_input_tokens || 0);

// Fallback for Claude Code versions without `context_window` on stdin:
// read the end of the session log for the latest request's usage, or a compaction.
export function contextFromTranscript(file, maxBytes = 512 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, maxBytes);
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, size - length);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      let e;
      try { e = JSON.parse(lines[i]); } catch { continue; }
      if (e.subtype === 'compact_boundary') return { tokens: e.compactMetadata?.postTokens ?? null, compacted: true };
      if (e.type === 'assistant' && !e.isSidechain && e.message?.usage) return { tokens: sumUsage(e.message.usage), compacted: false };
    }
  } catch {
    // unreadable log: show no context rather than failing the status line
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return { tokens: null, compacted: false };
}

export function currentContext(input) {
  const cw = input?.context_window;
  if (cw && typeof cw === 'object') {
    // current_usage is null before the first response and null or zero right after /compact.
    const fresh = cw.current_usage ? sumUsage(cw.current_usage) : 0;
    if (!fresh) return { tokens: null, compacted: Boolean(cw.total_input_tokens), size: cw.context_window_size ?? null };
    return { tokens: cw.total_input_tokens ?? fresh, compacted: false, size: cw.context_window_size ?? null };
  }
  if (typeof input?.transcript_path === 'string') return { ...contextFromTranscript(input.transcript_path), size: null };
  return { tokens: null, compacted: false, size: null };
}

export function renderStatusLine(input, env = process.env) {
  const color = !env.NO_COLOR;
  const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const warnAt = Number(env.AAFAIAI_WARN_TOKENS) > 0 ? Number(env.AAFAIAI_WARN_TOKENS) : DEFAULT_WARN_TOKENS;
  const columns = Number(env.COLUMNS) || 120;

  const ctx = currentContext(input);
  const parts = [paint('1;35', 'aafaiai')];
  let hint = '';
  if (ctx.tokens == null) {
    parts.push(paint('2', ctx.compacted ? 'ctx compacted' : 'ctx —'));
  } else {
    const level = ctx.tokens >= warnAt ? 'warn' : ctx.tokens >= warnAt * CAUTION_SHARE ? 'caution' : 'ok';
    const code = { ok: '32', caution: '33', warn: '1;31' }[level];
    const share = ctx.size ? `/${tok(ctx.size)}` : '';
    parts.push(paint(code, `${level === 'warn' ? '▲ ' : ''}ctx ${tok(ctx.tokens)}${share}`));
    if (level === 'warn') hint = paint('31', '/compact saves money');
  }
  const cost = input?.cost?.total_cost_usd;
  if (Number.isFinite(cost)) parts.push(`$${cost.toFixed(2)}`);
  if (hint) parts.push(hint);

  let line = parts.join(paint('2', ' · '));
  // Drop the hint on narrow terminals rather than wrapping.
  const visible = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').length;
  if (hint && visible(line) > columns) line = parts.slice(0, -1).join(paint('2', ' · '));
  return line;
}

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let input = {};
  try { input = JSON.parse(text || '{}'); } catch { /* show what we can */ }
  process.stdout.write(renderStatusLine(input) + '\n');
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
  main().catch(() => process.stdout.write('aafaiai\n'));
}
