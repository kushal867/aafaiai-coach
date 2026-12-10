// Adapt Codex rollout records to the shared session analyzer.
import path from 'node:path';
import { readEntries } from './parse.js';

function tokenCount(value) {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function usage(tokens) {
  const input = tokenCount(tokens.input_tokens);
  const cacheRead = Math.min(input, tokenCount(tokens.cached_input_tokens));
  const cacheWrite = Math.min(input - cacheRead, tokenCount(tokens.cache_write_input_tokens));
  return {
    input_tokens: input - cacheRead - cacheWrite,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
    output_tokens: tokenCount(tokens.output_tokens),
  };
}

// Simple file reads, recognized without trying to interpret shell programs.
const READ_PATTERNS = [
  /^(?:cat|head|tail)(?:\s+-n\s*\d+|\s+-\d+)?\s+(?:--\s+)?([\w./-]+)$/,
  /^sed\s+-n\s+(['"]?)\d+(?:,\d+)?p\1\s+([\w./-]+)$/,
];

function shellTool(command, workdir, cwd) {
  if (typeof command !== 'string') return { name: 'Bash', input: { command: '(command built at runtime)' } };
  const trimmed = command.trim();
  const dir = workdir || cwd;
  for (const re of READ_PATTERNS) {
    const m = re.exec(trimmed);
    const file = m && m[m.length - 1];
    if (file && !file.startsWith('-') && typeof dir === 'string') {
      return { name: 'Read', input: { file_path: path.resolve(dir, file), command } };
    }
  }
  return { name: 'Bash', input: { command, ...(workdir && { workdir }) } };
}

function toolInput(item, cwd) {
  let input = item.input;
  if (typeof item.arguments === 'string') {
    try { input = JSON.parse(item.arguments); } catch { input = item.arguments; }
  }
  if (typeof input !== 'object' || !input) return { name: item.name, input: { value: input } };
  const command = input.cmd ?? input.command;
  if (!['exec_command', 'shell', 'shell_command'].includes(item.name) || typeof command !== 'string') {
    return { name: item.name, input };
  }
  return shellTool(command, input.workdir, cwd);
}

// Read a JavaScript string literal starting at s[i] (", ' or `).
function readJsString(s, i) {
  const quote = s[i];
  if (!`"'\``.includes(quote)) return null;
  let raw = '';
  for (let j = i + 1; j < s.length; j++) {
    const ch = s[j];
    if (ch === '\\') {
      raw += ch + (s[j + 1] ?? '');
      j++;
    } else if (ch === quote) {
      let value;
      if (quote === '"') {
        try { value = JSON.parse(quote + raw + quote); } catch {}
      }
      value ??= raw.replace(/\\(.)/gs, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c);
      return { value, end: j }; // template literals keep their ${...} parts as written
    } else {
      raw += ch;
    }
  }
  return null;
}

const skipWs = (s, i) => {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
};

// Skip a JavaScript expression up to the next top-level , or closing bracket.
function skipExpr(s, i) {
  let depth = 0;
  while (i < s.length) {
    const ch = s[i];
    if (`"'\``.includes(ch)) {
      const str = readJsString(s, i);
      i = str ? str.end + 1 : i + 1;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      if (depth === 0) return i;
      depth--;
    } else if (ch === ',' && depth === 0) return i;
    i++;
  }
  return i;
}

// Parse an object literal at s[i] === '{'. String values are read; other values are kept as source text.
function parseObject(s, i) {
  const props = {};
  i++;
  while (i < s.length) {
    i = skipWs(s, i);
    if (s[i] === '}') return { props, end: i };
    const key = /^(?:([A-Za-z_$][\w$]*)|"([^"]*)"|'([^']*)')/.exec(s.slice(i, i + 100));
    if (!key) return { props, end: skipExpr(s, i) };
    const name = key[1] ?? key[2] ?? key[3];
    i = skipWs(s, i + key[0].length);
    if (s[i] === ',' || s[i] === '}') {
      props[name] = { expr: name }; // shorthand {cmd}
      if (s[i] === ',') i++;
      continue;
    }
    if (s[i] !== ':') return { props, end: skipExpr(s, i) };
    const start = skipWs(s, i + 1);
    const str = readJsString(s, start);
    const after = str ? skipWs(s, str.end + 1) : -1;
    if (str && (s[after] === ',' || s[after] === '}')) {
      props[name] = { value: str.value };
      i = after;
    } else {
      i = skipExpr(s, start);
      props[name] = { expr: s.slice(start, i).trim() };
    }
    if (s[i] === ',') i++;
  }
  return { props, end: i };
}

function parseStringArray(s, i) {
  const values = [];
  i++;
  while (i < s.length) {
    i = skipWs(s, i);
    if (s[i] === ']') return { values, end: i };
    const str = readJsString(s, i);
    if (!str) return null;
    values.push(str.value);
    i = skipWs(s, str.end + 1);
    if (s[i] === ',') i++;
    else if (s[i] !== ']') return null;
  }
  return null;
}

// ["a", "b"].map(cmd => tools.exec_command({cmd})) runs one command per array item.
function mappedStrings(s, callIndex, variable) {
  if (!/^[A-Za-z_$][\w$]*$/.test(variable)) return null;
  const prefix = s.slice(Math.max(0, callIndex - 300), callIndex);
  const v = variable.replace(/\$/g, '\\$');
  const re = new RegExp(`\\]\\s*\\.map\\(\\s*(?:async\\s*)?\\(?\\s*${v}\\s*(?:,\\s*\\w+\\s*)?\\)?\\s*=>\\s*(?:\\{\\s*(?:return\\s*)?)?(?:await\\s*)?$`);
  const m = re.exec(prefix);
  if (!m) return null;
  const close = callIndex - prefix.length + m.index;
  for (let k = close - 1; k >= Math.max(0, close - 20000); k--) {
    if (s[k] !== '[') continue;
    const arr = parseStringArray(s, k);
    if (arr && arr.end === close) return arr.values;
  }
  return null;
}

// Codex's `exec` tool runs a small script that calls tools such as
// tools.exec_command({cmd: "..."}). Pull those calls out, in order.
export function parseExecScript(script, cwd) {
  const calls = [];
  const callRe = /tools\.([A-Za-z_]\w*)\s*\(/g;
  let m;
  while ((m = callRe.exec(script))) {
    const name = m[1];
    if (name !== 'exec_command') {
      calls.push({ name, input: {}, fromExec: false });
      continue;
    }
    const open = skipWs(script, callRe.lastIndex);
    if (script[open] !== '{') {
      calls.push({ ...shellTool(null, undefined, cwd), fromExec: true });
      continue;
    }
    const { props, end } = parseObject(script, open);
    callRe.lastIndex = end + 1; // don't look for tool calls inside the command text
    const workdir = props.workdir?.value;
    const commands = props.cmd?.value !== undefined ? [props.cmd.value]
      : (props.cmd?.expr && mappedStrings(script, m.index, props.cmd.expr)) || [null];
    for (const command of commands) calls.push({ ...shellTool(command, workdir, cwd), fromExec: true });
  }
  return calls;
}

// One JSON line per settled exec_command, in call order.
function execResults(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.status === 'rejected') out.push({ failed: true, output: String(o.reason ?? '') });
    const v = o?.value ?? o;
    if (v && typeof v === 'object' && 'exit_code' in v) {
      out.push({ failed: Number.isInteger(v.exit_code) && v.exit_code !== 0, output: typeof v.output === 'string' ? v.output : '' });
    }
  }
  return out;
}

function outputText(output) {
  const content = typeof output === 'object' && output && !Array.isArray(output) ? output.content : output;
  return Array.isArray(content)
    ? content.map((part) => part?.text || '').join('\n')
    : typeof content === 'string' ? content : '';
}

function toolResult(item) {
  const text = outputText(item.output);
  const exitCode = /^Process exited with (?:code\s+)?(-?\d+)\b/m.exec(text);
  const denied = /^(?:exec command rejected by user|rejected by user|denied by user|approval denied)\b/im.test(text);
  const shellHeader = /^(?:(?:Command|Chunk ID|Wall time|Process exited|Original token count|Output|Final output)\b[^\n]*\n)+/;
  return {
    type: 'tool_result',
    tool_use_id: item.call_id,
    content: text.replace(shellHeader, ''),
    is_denied: denied,
    is_error: item.output?.success === false || item.success === false || denied || Boolean(exitCode && Number(exitCode[1]) !== 0),
  };
}

function* scriptResults(item, subs, base) {
  const text = outputText(item.output);
  const shells = subs.filter((s) => s.fromExec);
  const results = execResults(text);
  if (shells.length && results.length === shells.length) {
    const content = shells.map((s, i) => ({ type: 'tool_result', tool_use_id: s.id, content: results[i].output, is_error: results[i].failed }));
    yield { ...base, type: 'user', message: { content } };
    return;
  }
  // Results can't be matched to commands one to one: report one failure for the whole script.
  if (/^Script failed/.test(text) || results.some((r) => r.failed)) {
    const id = item.call_id + '#script';
    const command = shells.map((s) => s.input.command).join(' ; ') || '(exec script)';
    yield { ...base, type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } };
    yield { ...base, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: true }] } };
  }
}

export function* readCodexEntries(file) {
  let sessionId;
  let cwd;
  let previousTotal;
  let request = 0;
  const legacyUsage = new Map();
  const recordedTotals = new Set();
  const scripts = new Map(); // exec call_id -> inner tool calls
  let hasRecordWithoutTotal = false;

  for (const { type, payload, timestamp } of readEntries(file)) {
    if (!payload || typeof payload !== 'object') continue;
    if (type === 'session_meta') {
      sessionId = payload.id;
      cwd = payload.cwd;
    }
    if (typeof sessionId !== 'string' || !sessionId) continue;
    const base = { sessionId, cwd, timestamp: timestamp ?? payload.timestamp };

    if (type === 'token_usage_record' && payload.usage) {
      if (payload.thread_token_usage) recordedTotals.add(JSON.stringify(usage(payload.thread_token_usage)));
      else hasRecordWithoutTotal = true;
      const id = payload.response_id || `record:${file}:${++request}`;
      yield { ...base, type: 'assistant', message: { id, usage: usage(payload.usage), model: payload.model } };
    } else if (type === 'event_msg' && payload.type === 'token_count') {
      const info = payload.info;
      if (!info?.total_token_usage || !info.last_token_usage) continue;
      const total = JSON.stringify(usage(info.total_token_usage));
      if (total === previousTotal) continue;
      previousTotal = total;
      if (tokenCount(info.last_token_usage.input_tokens) === 0 && tokenCount(info.last_token_usage.output_tokens) === 0) continue;
      legacyUsage.set(total, { ...base, type: 'assistant', message: { id: `legacy:${total}`, usage: usage(info.last_token_usage) } });
    } else if (type === 'response_item' && payload.call_id) {
      if (['function_call', 'custom_tool_call'].includes(payload.type) && typeof payload.name === 'string') {
        if (payload.name === 'exec' && typeof payload.input === 'string') {
          const subs = parseExecScript(payload.input, cwd).map((c, i) => ({ type: 'tool_use', id: `${payload.call_id}#${i}`, ...c }));
          if (subs.length) {
            scripts.set(payload.call_id, subs);
            yield { ...base, type: 'assistant', message: { content: subs.map(({ fromExec, ...tool }) => tool) } };
            continue;
          }
        }
        const tool = { type: 'tool_use', id: payload.call_id, ...toolInput(payload, cwd) };
        yield { ...base, type: 'assistant', message: { content: [tool] } };
      } else if (['function_call_output', 'custom_tool_call_output'].includes(payload.type)) {
        const subs = scripts.get(payload.call_id);
        if (subs) yield* scriptResults(payload, subs, base);
        else yield { ...base, type: 'user', message: { content: [toolResult(payload)] } };
      }
    } else if (type === 'session_meta' || type === 'turn_context' ||
      (type === 'event_msg' && ['task_started', 'task_complete'].includes(payload.type))) {
      yield base;
    }
  }

  if (!hasRecordWithoutTotal) {
    for (const [total, entry] of legacyUsage) {
      if (!recordedTotals.has(total)) yield entry;
    }
  }
}
