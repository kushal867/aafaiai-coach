// Reads Claude Code session logs (JSONL) from disk. Nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_LOG_DIR = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const CODEX_LOG_DIRS = ['sessions', 'archived_sessions'].map((dir) => path.join(codexHome, dir));

export function findLogFiles(root) {
  const out = [];
  const walk = (dir) => {
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const p = path.join(dir, it.name);
      if (it.isDirectory()) {
        if (it.name !== 'memory') walk(p);
      } else if (it.isFile() && it.name.endsWith('.jsonl')) {
        out.push(p);
      }
    }
  };
  walk(root);
  return out;
}

export function* readEntries(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry && typeof entry === 'object') yield entry;
    } catch {
      // skip partial or corrupt lines
    }
  }
}
