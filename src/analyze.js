// Turns raw session log entries into sessions and findings.
import { findLogFiles, readEntries } from './parse.js';
import { readCodexEntries } from './codex.js';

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

function newSession(id, agent) {
  return {
    id,
    agent,
    project: null,
    title: null,
    start: null,
    end: null,
    costUSD: null,
    usageById: new Map(), // message.id -> usage (deduped: one message can span many log lines)
    toolsById: new Map(), // tool_use id -> { name, input, sig }
    toolCounts: new Map(),
    sigCounts: new Map(), // longest run of the same exact call in a row
    lastSig: null,
    run: 0,
    reads: new Map(), // read signature -> { file, count, tokens }
    errors: [], // { tool, detail }
    denied: 0,
    resultsSeen: new Set(),
  };
}

function inputDetail(name, input = {}) {
  if (name === 'Bash') return String(input.command ?? '').trim();
  if (input.file_path) return String(input.file_path);
  if (input.pattern) return String(input.pattern);
  if (input.url) return String(input.url);
  return JSON.stringify(input).slice(0, 200);
}

export function analyze({ logDir, sources, days, project, compare = false, now = Date.now() }) {
  const since = days ? now - days * DAY_MS : 0;
  const sessions = new Map();
  const inputs = sources ?? [{ agent: 'claude', dir: logDir }];
  const files = new Map();
  for (const { agent, dir } of inputs) {
    for (const file of findLogFiles(dir)) files.set(file, agent);
  }

  for (const [file, agent] of files) {
    const entries = agent === 'codex' ? readCodexEntries(file) : readEntries(file);
    for (const e of entries) {
      const sid = e.sessionId || e.session_id;
      if (typeof sid !== 'string' || !sid) continue;
      const key = agent + ':' + sid;
      if (!sessions.has(key)) sessions.set(key, newSession(sid, agent));
      const s = sessions.get(key);

      if (e.cwd && !s.project) s.project = e.cwd;
      if (e.timestamp) {
        const t = Date.parse(e.timestamp);
        if (!Number.isNaN(t)) {
          if (!s.start || t < s.start) s.start = t;
          if (!s.end || t > s.end) s.end = t;
        }
      }
      if (e.type === 'ai-title' && e.aiTitle) s.title = e.aiTitle;
      if (e.type === 'cost-state' && Number.isFinite(e.totalCostUSD) && e.totalCostUSD >= 0) {
        s.costUSD = Math.max(s.costUSD ?? 0, e.totalCostUSD);
      }

      const msg = e.message;
      if (e.type === 'assistant' && msg?.usage && msg.id) {
        s.usageById.set(msg.id, { usage: msg.usage, timestamp: e.timestamp, model: msg.model });
      }
      if (!Array.isArray(msg?.content)) continue;

      if (e.type === 'assistant') {
        for (const c of msg.content) {
          if (c?.type !== 'tool_use' || !c.id || s.toolsById.has(c.id)) continue;
          const name = c.name || 'unknown';
          const sig = name + ' ' + JSON.stringify(c.input ?? {});
          s.toolsById.set(c.id, { name, input: c.input ?? {}, sig });
          s.toolCounts.set(name, (s.toolCounts.get(name) || 0) + 1);
          s.run = sig === s.lastSig ? s.run + 1 : 1;
          s.lastSig = sig;
          if (s.run > (s.sigCounts.get(sig) || 0)) s.sigCounts.set(sig, s.run);
        }
      } else if (e.type === 'user') {
        for (const c of msg.content) {
          if (c?.type !== 'tool_result' || !c.tool_use_id || s.resultsSeen.has(c.tool_use_id)) continue;
          const tool = s.toolsById.get(c.tool_use_id);
          if (tool) s.resultsSeen.add(c.tool_use_id);
          const text = resultText(c.content);
          if (c.is_error) {
            if (c.is_denied || DENIED_RE.test(text)) s.denied++;
            else if (tool) s.errors.push({ tool: tool.name, detail: inputDetail(tool.name, tool.input) });
          }
          if (tool && tool.name === 'Read' && !c.is_error && tool.input.file_path) {
            const key = tool.sig;
            const r = s.reads.get(key) || { file: tool.input.file_path, count: 0, tokens: 0 };
            r.count++;
            r.tokens = Math.max(r.tokens, Math.round(text.length / CHARS_PER_TOKEN));
            s.reads.set(key, r);
          }
        }
      }
    }
  }

  // Finalize, then filter by time window and project.
  const out = [];
  const previous = [];
  for (const s of sessions.values()) {
    if (!s.start) continue;
    const isPrevious = since && s.end < since;
    if (isPrevious && (!compare || s.end < since - days * DAY_MS)) continue;
    if (project && !(s.project || '').toLowerCase().includes(project.toLowerCase())) continue;
    const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    s.contextSamples = [];
    for (const { usage: u, timestamp, model } of s.usageById.values()) {
      tokens.input += u.input_tokens || 0;
      tokens.cacheRead += u.cache_read_input_tokens || 0;
      tokens.cacheWrite += u.cache_creation_input_tokens || 0;
      tokens.output += u.output_tokens || 0;
      s.contextSamples.push({
        timestamp: timestamp ?? null,
        model: model ?? null,
        inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
      });
    }
    s.contextSamples.sort((a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0));
    s.tokens = tokens;
    s.turns = s.usageById.size;
    s.project = s.project || '(unknown)';
    (isPrevious ? previous : out).push(s);
  }
  const result = summarize(out);
  if (compare && since) result.previous = summarize(previous).totals;
  return result;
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
      if (r.count < 2) continue;
      const key = JSON.stringify([s.agent, s.project, r.file]);
      const agg = rereads.get(key) || { agent: s.agent, project: s.project, file: r.file, extraReads: 0, wastedTokens: 0, sessions: 0 };
      agg.extraReads += r.count - 1;
      agg.wastedTokens += (r.count - 1) * r.tokens;
      agg.sessions++;
      rereads.set(key, agg);
    }

    for (const err of s.errors) {
      const key = JSON.stringify([s.agent, s.project, err.tool, err.detail]);
      const f = failures.get(key) || { agent: s.agent, project: s.project, tool: err.tool, detail: err.detail, count: 0 };
      f.count++;
      failures.set(key, f);
    }

    for (const [sig, n] of s.sigCounts) {
      if (n < 3) continue;
      const name = sig.slice(0, sig.indexOf(' '));
      if (name === 'Read') continue; // covered by re-reads
      let input = {};
      try { input = JSON.parse(sig.slice(sig.indexOf(' ') + 1)); } catch {}
      loops.push({ agent: s.agent, project: s.project, session: s.title || s.id.slice(0, 8), tool: name, detail: inputDetail(name, input), count: n });
    }
  }

  const byDesc = (k) => (a, b) => (b[k] ?? -1) - (a[k] ?? -1);
  return {
    totals,
    projects: [...projects.values()].sort(byDesc('costUSD')),
    tools: [...tools.entries()].map(([name, count]) => ({ name, count })).sort(byDesc('count')),
    rereads: [...rereads.values()].sort(byDesc('wastedTokens')),
    failures: [...failures.values()].sort(byDesc('count')),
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
      }))
      .sort(byDesc('costUSD')),
  };
}
