#!/usr/bin/env node
// aafaiai loop guard: a Claude Code hook that notices when the agent runs the same command
// and gets the same error again and again, and tells it to stop retrying and change approach.
// Runs on PostToolUse and PostToolUseFailure for Bash. It never blocks a command; it only adds a note for Claude.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandKey, errorLine, errorSignature, NOT_RUN_RE } from './last.js';

export const DEFAULT_LIMIT = 3;

function failureText(input) {
  if (input.hook_event_name === 'PostToolUseFailure') return typeof input.error === 'string' ? input.error : '';
  // Some failed calls also reach PostToolUse; there tool_response is the error text as a string.
  if (input.hook_event_name === 'PostToolUse' && typeof input.tool_response === 'string') return input.tool_response;
  return null; // a success
}

// Pure: takes the hook input and this session's state, returns the new state and an optional note for Claude.
export function handleHookEvent(input, state = { fails: {} }, { limit = DEFAULT_LIMIT } = {}) {
  const fails = { ...(state.fails || {}) };
  const command = input?.tool_input?.command;
  if (input?.tool_name !== 'Bash' || typeof command !== 'string' || input.is_interrupt) return { state: { fails }, message: null };
  const key = commandKey(command);
  if (!key) return { state: { fails }, message: null };

  const error = failureText(input);
  if (error == null) {
    // It worked: forget this command's failures.
    for (const [id, f] of Object.entries(fails)) if (f.key === key) delete fails[id];
    return { state: { fails }, message: null };
  }
  if (NOT_RUN_RE.test(error)) return { state: { fails }, message: null };
  const sig = errorSignature(error);
  if (!sig) return { state: { fails }, message: null };

  const id = key + '\u0000' + sig;
  const count = (fails[id]?.count || 0) + 1;
  fails[id] = { key, count };
  if (count < limit || count % limit !== 0) return { state: { fails }, message: null };

  const message = [
    `aafaiai loop guard: \`${key}\` has now failed ${count} times in this session with the same error:`,
    `  ${errorLine(error).slice(0, 300)}`,
    'Running it again the same way will not fix it. Stop retrying. Find the cause (a missing setup step, env var,',
    'dependency or a wrong command), try a different approach, or ask the user. If you find the fix, suggest',
    'adding the working command to CLAUDE.md so this does not happen next time.',
  ].join('\n');
  return { state: { fails }, message };
}

export function stateFile(sessionId, dir = path.join(os.tmpdir(), 'aafaiai-loopguard')) {
  const safe = String(sessionId || 'unknown').replace(/[^\w.-]/g, '_').slice(0, 100);
  return path.join(dir, safe + '.json');
}

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { fails: {} }; }
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

async function main() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let input;
  try { input = JSON.parse(text); } catch { return; }
  const limit = Number(process.env.AAFAIAI_LOOP_LIMIT) >= 2 ? Math.floor(Number(process.env.AAFAIAI_LOOP_LIMIT)) : DEFAULT_LIMIT;
  const file = stateFile(input.session_id);
  const { state, message } = handleHookEvent(input, readState(file), { limit });
  writeState(file, state);
  if (message) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: message },
    }));
  }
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
  // A hook must never break the user's session: any error is swallowed and the hook exits 0.
  main().catch(() => {}).finally(() => process.exit(0));
}
