// Turns raw session log entries into sessions and findings.
import { findLogFiles, readEntries } from './parse.js';
import { readCodexEntries } from './codex.js';
import { NOT_RUN_RE, commandKey, errorSignature } from './last.js';

const DAY_MS = 86400000;

const CHARS_PER_TOKEN = 4; // rough estimate for tool-result sizes
const DENIED_RE = /doesn't want to proceed|was rejected|user rejected|permission.*denied|denied by/i;

function resultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c) => (c && typeof c.text === 'string' ? c.text : '')).join('\n');
  }
  return '';
}

function newBucket() {
  return {
    start: null,
    end: null,
    usageById: new Map(), // message.id -> usage (deduped: one message can span many log lines)
    toolCounts: new Map(),
    sigCounts: new Map(), // longest run of the same exact call in a row
    lastSig: null,
    run: 0,
    reads: new Map(), // read signature -> { file, count, tokens }
    errors: [], // { tool, detail }
    denied: 0,
  };
}

function newSession(id, agent) {
  return {
    id,
    agent,
    project: null,
    title: null,
    costPoints: [], // [time, running total] — Claude Code records cost as a running total
    toolsById: new Map(), // tool_use id -> { name, input, sig }
    resultsSeen: new Set(),
    buckets: { current: newBucket(), previous: newBucket() },
  };
}

function inputDetail(name, input = {}) {
  if (name === 'Bash') return String(input.command ?? '').trim();
  if (input.file_path) return String(input.file_path);
  if (input.pattern) return String(input.pattern);
  if (input.url) return String(input.url);
  return JSON.stringify(input).slice(0, 200);
}

// Running total recorded at or before time t (null = before the window start is unknown).
function costAt(points, t) {
  let best = 0;
  for (const [time, total] of points) if (time < t && total > best) best = total;
  return best;
}

export function analyze({ logDir, sources, days, project, compare = false, diagnose = false, now = Date.now() }) {
  const since = days ? now - days * DAY_MS : 0;
  const prevSince = since && compare ? since - days * DAY_MS : null;
  // Which period a moment belongs to: activity is counted where it happened, not where its session started.
  const periodOf = (t) => {
    if (!since) return 'current';
    if (t == null) return null;
    if (t >= since) return 'current';
    if (prevSince != null && t >= prevSince) return 'previous';
    return null;
  };
  const sessions = new Map();
  const inputs = sources ?? [{ agent: 'claude', dir: logDir }];
  const files = new Map();
  for (const { agent, dir } of inputs) {
    for (const file of findLogFiles(dir)) files.set(file, agent);
  }

  for (const [file, agent] of files) {
    const entries = agent === 'codex' ? readCodexEntries(file) : readEntries(file);
    let lastTime = null; // entries without a timestamp (cost, titles) happen at the last seen time
    for (const e of entries) {
      const sid = e.sessionId || e.session_id;
      if (typeof sid !== 'string' || !sid) continue;
      const key = agent + ':' + sid;
      if (!sessions.has(key)) sessions.set(key, newSession(sid, agent));
      const s = sessions.get(key);

      if (e.cwd && !s.project) s.project = e.cwd;
      const parsed = e.timestamp ? Date.parse(e.timestamp) : NaN;
      if (!Number.isNaN(parsed)) lastTime = parsed;
      if (e.type === 'ai-title' && e.aiTitle) s.title = e.aiTitle;
      if (e.type === 'cost-state' && Number.isFinite(e.totalCostUSD) && e.totalCostUSD >= 0) {
        s.costPoints.push([lastTime ?? -Infinity, e.totalCostUSD]);
      }

      const period = periodOf(Number.isNaN(parsed) ? lastTime : parsed);
      if (!period) continue;
      const b = s.buckets[period];
      if (!Number.isNaN(parsed)) {
        if (b.start == null || parsed < b.start) b.start = parsed;
        if (b.end == null || parsed > b.end) b.end = parsed;
      }

      const msg = e.message;
      if (e.type === 'assistant' && msg?.usage && msg.id) {
        b.usageById.set(msg.id, { usage: msg.usage, timestamp: e.timestamp, model: msg.model });
      }
      if (!Array.isArray(msg?.content)) continue;

      if (e.type === 'assistant') {
        for (const c of msg.content) {
          if (c?.type !== 'tool_use' || !c.id || s.toolsById.has(c.id)) continue;
          const name = c.name || 'unknown';
          const sig = name + ' ' + JSON.stringify(c.input ?? {});
          s.toolsById.set(c.id, { name, input: c.input ?? {}, sig });
          b.toolCounts.set(name, (b.toolCounts.get(name) || 0) + 1);
          b.run = sig === b.lastSig ? b.run + 1 : 1;
          b.lastSig = sig;
          if (b.run > (b.sigCounts.get(sig) || 0)) b.sigCounts.set(sig, b.run);
        }
      } else if (e.type === 'user') {
        for (const c of msg.content) {
          if (c?.type !== 'tool_result' || !c.tool_use_id || s.resultsSeen.has(c.tool_use_id)) continue;
          const tool = s.toolsById.get(c.tool_use_id);
          if (tool) s.resultsSeen.add(c.tool_use_id);
          const text = resultText(c.content);
          const denied = c.is_error && (c.is_denied || DENIED_RE.test(text));
          if (denied) b.denied++;
          else if (c.is_error && tool) b.errors.push({ tool: tool.name, detail: inputDetail(tool.name, tool.input), error: text.slice(-4000) });
          if (diagnose && tool && !denied) recordCommandRun(b, s, tool, c, text, lastTime);
          if (tool && tool.name === 'Read' && !c.is_error && tool.input.file_path) {
            const r = b.reads.get(tool.sig) || { file: tool.input.file_path, count: 0, tokens: 0 };
            r.count++;
            r.tokens = Math.max(r.tokens, Math.round(text.length / CHARS_PER_TOKEN));
            b.reads.set(tool.sig, r);
          }
        }
      }
    }
  }

  // Finalize each session's activity per period, then filter by project.
  const out = [];
  const previous = [];
  for (const s of sessions.values()) {
    if (project && !(s.project || '').toLowerCase().includes(project.toLowerCase())) continue;
    for (const [period, from, to] of [['current', since || -Infinity, Infinity], ['previous', prevSince, since]]) {
      const b = s.buckets[period];
      if (b.start == null) continue;
      const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
      const contextSamples = [];
      for (const { usage: u, timestamp, model } of b.usageById.values()) {
        tokens.input += u.input_tokens || 0;
        tokens.cacheRead += u.cache_read_input_tokens || 0;
        tokens.cacheWrite += u.cache_creation_input_tokens || 0;
        tokens.output += u.output_tokens || 0;
        contextSamples.push({
          timestamp: timestamp ?? null,
          model: model ?? null,
          inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
        });
      }
      contextSamples.sort((a, c) => (Date.parse(a.timestamp) || 0) - (Date.parse(c.timestamp) || 0));
      const costUSD = s.costPoints.length
        ? Math.max(0, costAt(s.costPoints, to) - (from === -Infinity ? 0 : costAt(s.costPoints, from)))
        : null;
      (period === 'previous' ? previous : out).push({
        ...b,
        id: s.id,
        agent: s.agent,
        title: s.title,
        project: s.project || '(unknown)',
        costUSD,
        tokens,
        turns: b.usageById.size,
        contextSamples,
      });
    }
  }
  const result = summarize(out);
  if (compare && since) result.previous = summarize(previous).totals;
  return result;
}

// For --last: every shell command run, ok or failed, so a repeated failure can be shown as "X of Y runs".
function recordCommandRun(b, s, tool, c, text, time) {
  const command = tool.input.command;
  if (typeof command !== 'string' || !command.trim() || command === '(command built at runtime)') return;
  if (c.tool_use_id.endsWith('#script')) return;
  const run = { command, directory: tool.input.workdir || s.project, ok: !c.is_error, time };
  if (c.is_error) {
    if (NOT_RUN_RE.test(text)) return;
    const error = text.trim().replace(/^Exit code \d+\s*/i, '').trim();
    if (!/[a-zA-Z]/.test(error)) return;
    run.error = error.length > 4000 ? error.slice(-4000) : error;
  }
  (b.commandRuns ??= []).push(run);
}

const SCRATCH_RE = /\/tmp\/|scratchpad/;

// Repeating these on purpose is normal: waiting for a server, polling, scrolling a page.
function isWaiting(name, input) {
  if (name === 'Bash') return /\b(?:until|while|sleep|wait|tail -f|watch)\b/.test(String(input.command ?? ''));
  return ['scroll', 'wait', 'screenshot', 'mouse_move'].includes(input.action);
}

function bump(map, key, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

function summarize(sessions) {
  const totals = { sessions: sessions.length, costUSD: null, sessionsWithCost: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, turns: 0, denied: 0, errors: 0 };
  const projects = new Map();
  const tools = new Map();
  const rereads = new Map(); // project|file -> { project, file, extraReads, wastedTokens, sessions }
  const failures = new Map(); // project|tool|detail -> { project, tool, detail, count }
  const loops = []; // { project, session, tool, detail, count }

  for (const s of sessions) {
    if (s.costUSD !== null) {
      totals.costUSD = (totals.costUSD ?? 0) + s.costUSD;
      totals.sessionsWithCost++;
    }
    totals.input += s.tokens.input;
    totals.cacheRead += s.tokens.cacheRead;
    totals.cacheWrite += s.tokens.cacheWrite;
    totals.output += s.tokens.output;
    totals.turns += s.turns;
    totals.denied += s.denied;
    totals.errors += s.errors.length;

    const p = projects.get(s.project) || { project: s.project, sessions: 0, costUSD: null, sessionsWithCost: 0, tokens: 0, errors: 0 };
    p.sessions++;
    if (s.costUSD !== null) {
      p.costUSD = (p.costUSD ?? 0) + s.costUSD;
      p.sessionsWithCost++;
    }
    p.tokens += s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite + s.tokens.output;
    p.errors += s.errors.length;
    projects.set(s.project, p);

    for (const [name, n] of s.toolCounts) bump(tools, name, n);

    for (const r of s.reads.values()) {
      // Skip the agent's own temp/scratch files and reads we couldn't size.
      if (r.count < 2 || !r.tokens || SCRATCH_RE.test(r.file)) continue;
      const key = JSON.stringify([s.agent, s.project, r.file]);
      const agg = rereads.get(key) || { agent: s.agent, project: s.project, file: r.file, extraReads: 0, wastedTokens: 0, sessions: 0 };
      agg.extraReads += r.count - 1;
      agg.wastedTokens += (r.count - 1) * r.tokens;
      agg.sessions++;
      rereads.set(key, agg);
    }

    for (const err of s.errors) {
      // Not a failure of the command itself: a hook, the permission check or the sandbox stopped it.
      if (NOT_RUN_RE.test(err.error || '')) continue;
      let key;
      if (err.tool === 'Bash') {
        // Group variations of one command with the same error; skip scripts we can't name.
        const command = commandKey(err.detail);
        const signature = errorSignature(err.error || '');
        if (!command || !signature) continue; // no error text: we can't say it failed the same way
        key = JSON.stringify([s.agent, s.project, 'Bash', command, signature]);
      } else {
        key = JSON.stringify([s.agent, s.project, err.tool, err.detail]);
      }
      const f = failures.get(key) || { agent: s.agent, project: s.project, tool: err.tool, detail: err.detail, count: 0 };
      f.count++;
      f.detail = err.detail.split('\n').find((l) => l.trim())?.trim() || err.detail; // latest example
      failures.set(key, f);
    }

    for (const [sig, n] of s.sigCounts) {
      if (n < 3) continue;
      const name = sig.slice(0, sig.indexOf(' '));
      if (name === 'Read') continue; // covered by re-reads
      let input = {};
      try { input = JSON.parse(sig.slice(sig.indexOf(' ') + 1)); } catch {}
      // Inputs we couldn't read look identical even when the calls differed, so they prove nothing.
      if (!Object.keys(input).length || /^\(.*\)$/.test(String(input.command ?? ''))) continue;
      if (isWaiting(name, input)) continue;
      loops.push({ agent: s.agent, project: s.project, session: s.title || s.id.slice(0, 8), tool: name, detail: inputDetail(name, input), count: n });
    }
  }

  const byDesc = (k) => (a, b) => (b[k] ?? -1) - (a[k] ?? -1);
  return {
    totals,
    projects: [...projects.values()].sort((a, b) => (b.costUSD ?? -1) - (a.costUSD ?? -1) || b.tokens - a.tokens),
    tools: [...tools.entries()].map(([name, count]) => ({ name, count })).sort(byDesc('count')),
    rereads: [...rereads.values()].sort(byDesc('wastedTokens')),
    failures: [...failures.values()].filter((f) => f.count >= 2).sort(byDesc('count')),
    loops: loops.sort(byDesc('count')),
    sessions: sessions
      .map((s) => ({
        id: s.id,
        agent: s.agent,
        project: s.project,
        title: s.title,
        start: s.start,
        end: s.end,
        costUSD: s.costUSD,
        turns: s.turns,
        tokens: s.tokens,
        avgContext: s.turns ? Math.round((s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite) / s.turns) : null,
        contextSamples: s.contextSamples,
        errors: s.errors.length,
        denied: s.denied,
        ...(s.commandRuns && { commandRuns: s.commandRuns }),
      }))
      .sort((a, b) => (b.costUSD ?? -1) - (a.costUSD ?? -1) || (b.tokens.input + b.tokens.cacheRead) - (a.tokens.input + a.tokens.cacheRead)),
  };
}
