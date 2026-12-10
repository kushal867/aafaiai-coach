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
  // Recognize simple reads without trying to interpret shell programs.
  const read = /^(?:cat|head|tail)\s+(?:--\s+)?([\w./-]+)$/.exec(command.trim());
  const workingDir = input.workdir || cwd;
  if (read && !read[1].startsWith('-') && typeof workingDir === 'string') {
    return { name: 'Read', input: { file_path: path.resolve(workingDir, read[1]), command } };
  }
  return { name: 'Bash', input: { command, ...(input.workdir && { workdir: input.workdir }) } };
}

function toolResult(item) {
  const output = item.output;
  const content = typeof output === 'object' && output && !Array.isArray(output) ? output.content : output;
  const text = Array.isArray(content)
    ? content.map((part) => part?.text || '').join('\n')
    : typeof content === 'string' ? content : '';
  const exitCode = /^Process exited with (?:code\s+)?(-?\d+)\b/m.exec(text);
  const denied = /^(?:exec command rejected by user|rejected by user|denied by user|approval denied)\b/im.test(text);
  const shellHeader = /^(?:(?:Command|Chunk ID|Wall time|Process exited|Original token count|Output|Final output)\b[^\n]*\n)+/;
  return {
    type: 'tool_result',
    tool_use_id: item.call_id,
    content: text.replace(shellHeader, ''),
    is_denied: denied,
    is_error: output?.success === false || item.success === false || denied || Boolean(exitCode && Number(exitCode[1]) !== 0),
  };
}

export function* readCodexEntries(file) {
  let sessionId;
  let cwd;
  let previousTotal;
  let request = 0;
  const legacyUsage = new Map();
  const recordedTotals = new Set();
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
        const tool = { type: 'tool_use', id: payload.call_id, ...toolInput(payload, cwd) };
        yield { ...base, type: 'assistant', message: { content: [tool] } };
      } else if (['function_call_output', 'custom_tool_call_output'].includes(payload.type)) {
        yield { ...base, type: 'user', message: { content: [toolResult(payload)] } };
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
