// Install or remove the aafaiai alarm for Claude Code (a Stop hook) and Codex (the `notify` setting).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeConfigDir, readSettings, writeJsonAtomic } from './install-statusline.js';

export const ALARM_DIR = 'aafaiai-alarm';
const isOurs = (h) => typeof h?.command === 'string' && h.command.includes(ALARM_DIR);

export function codexHome(env = process.env) {
  return env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function copyScript(dir) {
  const target = path.join(dir, ALARM_DIR);
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(new URL('./alarm.js', import.meta.url), path.join(target, 'alarm.js'));
  fs.writeFileSync(path.join(target, 'package.json'), '{ "type": "module" }\n');
  return path.join(target, 'alarm.js');
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

// ---- Claude Code: a Stop hook ----

function withoutOurStop(hooks) {
  const out = { ...hooks };
  if (!Array.isArray(out.Stop)) return out;
  const groups = out.Stop
    .map((g) => Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g)
    .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length);
  if (groups.length) out.Stop = groups;
  else delete out.Stop;
  return out;
}
const claudeHasOurs = (hooks) => Array.isArray(hooks?.Stop) && hooks.Stop.some((g) => g?.hooks?.some?.(isOurs));

export function installClaudeAlarm({ dir = claudeConfigDir() } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const { settings, existed, raw } = readSettings(settingsPath);
  if (settings.hooks != null && (typeof settings.hooks !== 'object' || Array.isArray(settings.hooks))) {
    throw new Error(`"hooks" in ${settingsPath} is not an object, so it was left unchanged.`);
  }
  const updated = claudeHasOurs(settings.hooks);
  const script = copyScript(dir);
  let backupPath = null;
  if (existed && !updated) {
    backupPath = settingsPath + '.aafaiai-alarm-backup';
    fs.writeFileSync(backupPath, raw, { mode: 0o600 });
  }
  const hooks = withoutOurStop(settings.hooks || {});
  hooks.Stop = [...(hooks.Stop || []), { hooks: [{ type: 'command', command: `node "${script}"`, timeout: 10 }] }];
  settings.hooks = hooks;
  writeJsonAtomic(settingsPath, settings);
  return { settingsPath, script, backupPath, updated };
}

export function uninstallClaudeAlarm({ dir = claudeConfigDir() } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const { settings, existed } = readSettings(settingsPath);
  fs.rmSync(path.join(dir, ALARM_DIR), { recursive: true, force: true });
  if (!existed || !claudeHasOurs(settings.hooks)) return { removed: false, settingsPath };
  const hooks = withoutOurStop(settings.hooks);
  if (Object.keys(hooks).length) settings.hooks = hooks;
  else delete settings.hooks;
  writeJsonAtomic(settingsPath, settings);
  return { removed: true, settingsPath };
}

// ---- Codex: the top-level `notify` key in config.toml ----

// Top-level lines are the ones before the first [table] header.
function topLevelNotify(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) return -1;
    if (/^\s*notify\s*=/.test(lines[i])) return i;
  }
  return -1;
}

export function installCodexAlarm({ dir = codexHome() } = {}) {
  const configPath = path.join(dir, 'config.toml');
  const raw = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  const lines = raw ? raw.split('\n') : [];
  const at = topLevelNotify(lines);
  if (at >= 0 && !lines[at].includes(ALARM_DIR)) {
    throw new Error(`Codex already runs a notify program (${configPath}: ${lines[at].trim()}).\nCodex allows only one, so it was left unchanged.`);
  }
  if (at >= 0 && !/\]\s*(?:#.*)?$/.test(lines[at])) {
    throw new Error(`The notify setting in ${configPath} spans several lines, so it was left unchanged.`);
  }
  const script = copyScript(dir);
  // JSON strings are valid TOML basic strings.
  const line = `notify = [${['node', script, '--codex'].map((x) => JSON.stringify(x)).join(', ')}] # aafaiai alarm`;
  let backupPath = null;
  if (at >= 0) lines[at] = line;
  else {
    if (raw) {
      backupPath = configPath + '.aafaiai-alarm-backup';
      fs.writeFileSync(backupPath, raw, { mode: 0o600 });
    }
    lines.unshift(line);
  }
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(configPath, raw ? lines.join('\n') : line + '\n');
  return { configPath, script, backupPath, updated: at >= 0 };
}

export function uninstallCodexAlarm({ dir = codexHome() } = {}) {
  const configPath = path.join(dir, 'config.toml');
  fs.rmSync(path.join(dir, ALARM_DIR), { recursive: true, force: true });
  if (!fs.existsSync(configPath)) return { removed: false, configPath };
  const lines = fs.readFileSync(configPath, 'utf8').split('\n');
  const at = topLevelNotify(lines);
  if (at < 0 || !lines[at].includes(ALARM_DIR)) return { removed: false, configPath };
  lines.splice(at, 1);
  writeAtomic(configPath, lines.join('\n'));
  return { removed: true, configPath };
}
