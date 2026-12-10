// Install or remove the aafaiai loop guard hook in Claude Code's user settings.
import fs from 'node:fs';
import path from 'node:path';
import { claudeConfigDir, readSettings, writeJsonAtomic } from './install-statusline.js';

export const GUARD_DIR = 'aafaiai-loopguard';
const EVENTS = ['PostToolUse', 'PostToolUseFailure'];
const BACKUP_SUFFIX = '.aafaiai-loopguard-backup';
const isOurs = (hook) => typeof hook?.command === 'string' && hook.command.includes(GUARD_DIR);

// Remove our hook from every event, and drop matcher groups and events left empty. Other hooks stay as they are.
function withoutOurs(hooks) {
  const out = { ...hooks };
  for (const event of EVENTS) {
    if (!Array.isArray(out[event])) continue;
    const groups = out[event]
      .map((g) => Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g)
      .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length);
    if (groups.length) out[event] = groups;
    else delete out[event];
  }
  return out;
}

const hasOurs = (hooks) => EVENTS.some((e) => Array.isArray(hooks?.[e]) && hooks[e].some((g) => g?.hooks?.some?.(isOurs)));

export function installLoopguard({ dir = claudeConfigDir() } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const guardDir = path.join(dir, GUARD_DIR);
  const { settings, existed, raw } = readSettings(settingsPath);
  if (settings.hooks != null && (typeof settings.hooks !== 'object' || Array.isArray(settings.hooks))) {
    throw new Error(`"hooks" in ${settingsPath} is not an object, so it was left unchanged.`);
  }
  const updated = hasOurs(settings.hooks);

  // The hook runs on its own, so it gets its own copy of the code it needs.
  fs.mkdirSync(guardDir, { recursive: true });
  for (const name of ['loopguard.js', 'last.js']) fs.copyFileSync(new URL('./' + name, import.meta.url), path.join(guardDir, name));
  fs.writeFileSync(path.join(guardDir, 'package.json'), '{ "type": "module" }\n');

  let backupPath = null;
  if (existed && !updated) {
    backupPath = settingsPath + BACKUP_SUFFIX;
    fs.writeFileSync(backupPath, raw, { mode: 0o600 });
  }
  const hooks = withoutOurs(settings.hooks || {});
  const command = `node "${path.join(guardDir, 'loopguard.js')}"`;
  for (const event of EVENTS) {
    hooks[event] = [...(hooks[event] || []), { matcher: 'Bash', hooks: [{ type: 'command', command, timeout: 10 }] }];
  }
  settings.hooks = hooks;
  writeJsonAtomic(settingsPath, settings);
  return { settingsPath, guardDir, backupPath, updated };
}

export function uninstallLoopguard({ dir = claudeConfigDir() } = {}) {
  const settingsPath = path.join(dir, 'settings.json');
  const { settings, existed } = readSettings(settingsPath);
  const guardDir = path.join(dir, GUARD_DIR);
  if (!existed || !hasOurs(settings.hooks)) {
    fs.rmSync(guardDir, { recursive: true, force: true });
    return { removed: false, settingsPath };
  }
  const hooks = withoutOurs(settings.hooks);
  if (Object.keys(hooks).length) settings.hooks = hooks;
  else delete settings.hooks;
  writeJsonAtomic(settingsPath, settings);
  fs.rmSync(guardDir, { recursive: true, force: true });
  return { removed: true, settingsPath };
}
