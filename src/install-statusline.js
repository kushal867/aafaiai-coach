// Install or remove the aafaiai live status line in Claude Code's user settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SCRIPT_NAME = 'aafaiai-statusline.mjs';
const BACKUP_SUFFIX = '.aafaiai-backup';
const isOurs = (statusLine) => typeof statusLine?.command === 'string' && statusLine.command.includes(SCRIPT_NAME);

export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

export function readSettings(file) {
  if (!fs.existsSync(file)) return { settings: {}, existed: false, raw: null };
  const raw = fs.readFileSync(file, 'utf8');
  let settings;
  try {
    settings = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    throw new Error(`${file} is not valid JSON, so it was left unchanged. Fix it and try again.`);
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error(`${file} does not contain a JSON object, so it was left unchanged.`);
  }
  return { settings, existed: true, raw };
}

// Write to a temporary file first, so a crash can never leave settings half-written.
export function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode });
  fs.renameSync(tmp, file);
}

export function installStatusline({ dir = claudeConfigDir(), force = false, source = new URL('./statusline.js', import.meta.url) } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const scriptPath = path.join(dir, SCRIPT_NAME);
  const { settings, existed, raw } = readSettings(settingsPath);
  const current = settings.statusLine;

  if (current && !isOurs(current) && !force) {
    const shown = typeof current.command === 'string' ? current.command : JSON.stringify(current);
    throw new Error(`You already have a status line: ${shown}\nRun again with --force to replace it. Your settings will be backed up first.`);
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(source, scriptPath);
  let backupPath = null;
  if (existed && !isOurs(current)) {
    backupPath = settingsPath + BACKUP_SUFFIX;
    fs.writeFileSync(backupPath, raw, { mode: 0o600 });
  }
  settings.statusLine = { type: 'command', command: `node "${scriptPath}"`, padding: 0 };
  writeJsonAtomic(settingsPath, settings);
  return { settingsPath, scriptPath, backupPath, replaced: Boolean(current && !isOurs(current)), updated: isOurs(current) };
}

export function uninstallStatusline({ dir = claudeConfigDir() } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const scriptPath = path.join(dir, SCRIPT_NAME);
  const backupPath = settingsPath + BACKUP_SUFFIX;
  const { settings, existed } = readSettings(settingsPath);
  if (!existed || !isOurs(settings.statusLine)) {
    return { removed: false, restored: false, settingsPath };
  }

  // Put back the status line that --force replaced, if there was one.
  let restored = false;
  if (fs.existsSync(backupPath)) {
    try {
      const previous = JSON.parse(fs.readFileSync(backupPath, 'utf8')).statusLine;
      if (previous && !isOurs(previous)) {
        settings.statusLine = previous;
        restored = true;
      }
    } catch {
      // unreadable backup: just remove ours
    }
  }
  if (!restored) delete settings.statusLine;
  writeJsonAtomic(settingsPath, settings);
  fs.rmSync(scriptPath, { force: true });
  return { removed: true, restored, settingsPath };
}
