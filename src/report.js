// Terminal report and CLAUDE.md suggestions.
import os from 'node:os';

const useColor = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = {
  bold: paint('1'),
  dim: paint('2'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  cyan: paint('36'),
  magenta: paint('35'),
};

const home = os.homedir();
const short = (p) => (p && p.startsWith(home) ? '~' + p.slice(home.length) : p);
const clip = (s, n) => {
  s = String(s).replace(/\s+/g, ' ');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
export const fmtTokens = (n) =>
  n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
export const usd = (n) => n == null ? 'Unavailable' : '$' + n.toFixed(2);
export const costCoverage = (r) => `${r.sessionsWithCost}/${r.sessions} sessions with recorded cost`;
export const agentLabel = (agent) => agent === 'codex' ? 'Codex' : 'Claude Code';
// Windows logs can mix \ and / in the same path, so compare with both normalized.
const slashes = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
const inProject = (file, project) => Boolean(project) && slashes(file).startsWith(slashes(project) + '/');
const rel = (file, project) => {
  if (inProject(file, project)) return slashes(file).slice(slashes(project).length + 1);
  return short(file);
};

function section(title) {
  console.log('\n' + c.bold(c.cyan('▌ ' + title)));
}

export function printReport(r, opts) {
  const t = r.totals;
  const top = opts.top;
  const allIn = t.input + t.cacheRead + t.cacheWrite;
  const cacheHit = allIn ? (t.cacheRead / allIn) * 100 : 0;

  console.log('');
  console.log(c.bold(c.magenta('  aafaiai coach')) + c.dim('  ·  your AI coding agent, reviewed'));
  console.log(c.dim(`  ${opts.days ? `last ${opts.days} days` : 'all time'}${opts.project ? ` · project contains "${opts.project}"` : ''} · 100% local, nothing uploaded`));

  section('Overview');
  console.log(`  Sessions        ${c.bold(t.sessions)}   across ${r.projects.length} projects`);
  console.log(`  Recorded cost   ${c.bold(usd(t.costUSD))}   ${c.dim(costCoverage(t))}`);
  console.log(`  Model requests  ${c.bold(t.turns)}`);
  console.log(`  Tokens          ${c.bold(fmtTokens(allIn + t.output))}   in ${fmtTokens(allIn)} · out ${fmtTokens(t.output)}`);
  const hitColor = cacheHit >= 80 ? c.green : cacheHit >= 50 ? c.yellow : c.red;
  console.log(`  Cache hit rate  ${hitColor(cacheHit.toFixed(0) + '%')}   ${c.dim('higher = cheaper; long stable sessions cache best')}`);
  console.log(`  Failed tools    ${t.errors ? c.red(t.errors) : c.green(0)}   denied by you: ${t.denied}`);
  if (r.previous) {
    section('Previous period');
    console.log(`  Sessions        ${r.previous.sessions} → ${t.sessions}`);
    console.log(`  Model requests  ${r.previous.turns} → ${t.turns}`);
    console.log(`  Recorded cost   ${usd(r.previous.costUSD)} → ${usd(t.costUSD)}   (${costCoverage(r.previous)} in previous period)`);
  }
  if (!t.sessions) {
    console.log('\n  No sessions match these filters. Try a longer time window or a different project.\n');
    return;
  }

  section('Projects by cost');
  for (const p of r.projects.slice(0, top)) {
    console.log(`  ${usd(p.costUSD).padStart(11)}  ${String(p.sessions).padStart(3)} sess  ${fmtTokens(p.tokens).padStart(7)} tok  ${short(p.project)}${p.sessionsWithCost < p.sessions ? `  (${costCoverage(p)})` : ''}`);
  }

  section('Tools the agent used most');
  console.log('  ' + r.tools.slice(0, top).map((x) => `${x.name} ${c.dim('×' + x.count)}`).join('   '));

  const wasted = r.rereads.reduce((a, x) => a + x.wastedTokens, 0);
  section(`Files read again and again  ${c.dim('≈ ' + fmtTokens(wasted) + ' tokens spent on repeats')}`);
  if (!r.rereads.length) console.log(c.green('  None. Nice.'));
  for (const x of r.rereads.slice(0, top)) {
    console.log(`  ${c.yellow(('+' + x.extraReads).padStart(4))} re-reads  ${c.dim('≈' + fmtTokens(x.wastedTokens).padStart(6))}  ${clip(rel(x.file, x.project), 70)}`);
  }

  section('Commands that keep failing');
  if (!r.failures.length) console.log(c.green('  None. Nice.'));
  for (const f of r.failures.slice(0, top)) {
    console.log(`  ${c.red(('×' + f.count).padStart(4))}  ${c.dim(f.tool.padEnd(6))} ${clip(f.detail, 80)}`);
  }

  section('Loops (same call 3+ times in a row)');
  if (!r.loops.length) console.log(c.green('  None. Nice.'));
  for (const l of r.loops.slice(0, top)) {
    console.log(`  ${c.yellow(('×' + l.count).padStart(4))}  ${c.dim(l.tool.padEnd(6))} ${clip(l.detail, 60)}  ${c.dim('— ' + clip(l.session, 30))}`);
  }

  section(t.sessionsWithCost ? 'Sessions by recorded cost' : 'Sessions');
  for (const s of r.sessions.slice(0, top)) {
    const when = new Date(s.start).toISOString().slice(0, 10);
    const ctx = s.avgContext >= 150000 ? c.red : s.avgContext >= 80000 ? c.yellow : c.green;
    const context = s.avgContext == null ? '—' : fmtTokens(s.avgContext);
    console.log(`  ${usd(s.costUSD).padStart(11)}  ${c.dim(when)}  ${agentLabel(s.agent)}  ${String(s.turns).padStart(5)} requests  avg ctx ${ctx(context)}  ${clip(s.title || s.id, 40)}  ${c.dim(short(s.project))}`);
  }

  section('Coach says');
  for (const tip of tips(r, cacheHit)) console.log('  • ' + tip);
  console.log('\n' + c.dim('  Run with --html for context by request or --suggest for project instructions.'));
  console.log(c.dim('  aafaiai coach · made in Nepal 🇳🇵') + '\n');
}

const HEAVY_CONTEXT = 150000;

function tips(r, cacheHit) {
  const out = [];
  const t = r.totals;
  // The biggest lever on cost: every request re-sends the whole conversation, so big contexts cost on every turn.
  const heavy = r.sessions.filter((s) => s.avgContext >= HEAVY_CONTEXT && s.turns >= 20);
  if (heavy.length) {
    const cost = heavy.reduce((a, s) => a + (s.costUSD ?? 0), 0);
    const share = t.costUSD ? Math.round((cost / t.costUSD) * 100) : null;
    const g = heavy.reduce((a, s) => (s.costUSD ?? 0) > (a.costUSD ?? 0) ? s : a);
    out.push(c.bold(`Biggest saving: ${heavy.length} ${heavy.length === 1 ? 'session' : 'sessions'} averaged over 150k tokens of context per request`) +
      (cost ? c.bold(` and cost ${usd(cost)}${share != null ? ` (${share}% of recorded cost)` : ''}.`) : '.') +
      ` Every request re-sends the whole conversation, so a big context is paid for again on every turn` +
      ` ("${clip(g.title || g.id, 40)}" averaged ${fmtTokens(g.avgContext)}). Start a fresh session for each task, or /compact when it grows.` +
      ` See it live: npx aafaiai-coach --install-statusline`);
  }
  if (r.failures.some((f) => f.tool === 'Bash')) {
    out.push(`Some commands fail again and again with the same error. Write the working command in CLAUDE.md / AGENTS.md (npx aafaiai-coach --suggest drafts it), and let the loop guard stop retries live: npx aafaiai-coach --install-loopguard`);
  }
  if (r.rereads.length) out.push(`The agent keeps reopening the same files. Describe key files in the project's agent instructions.`);
  if (t.denied >= 5) out.push(`You denied ${t.denied} tool calls. Document those boundaries in the project's agent instructions.`);
  if (cacheHit < 50 && t.sessions > 2) out.push(`Low cache hit rate. Fewer, longer sessions on one task usually cost less than many short ones.`);
  if (r.loops.length) out.push(`The agent repeated identical calls. When you see this live, stop it and give a clearer instruction.`);
  if (!out.length) out.push(`No recurring issues were flagged in these sessions.`);
  return out;
}

export function buildSuggestions(r) {
  const byProject = new Map();
  const add = (agent, project, kind, line) => {
    if (/^\/tmp\/|scratchpad/.test(project || '')) return; // temp folders have no instructions file to fix
    const key = JSON.stringify([agent, project]);
    if (!byProject.has(key)) byProject.set(key, { agent, project, files: [], commands: [], other: [] });
    byProject.get(key)[kind].push(line);
  };

  for (const x of r.rereads) {
    if (x.extraReads < 2) continue;
    if (!inProject(x.file, x.project)) continue; // only files inside the project belong in its CLAUDE.md
    add(x.agent, x.project, 'files', `- \`${rel(x.file, x.project)}\` — TODO: one line on what this file holds and when to change it. (re-read ${x.extraReads}× by the agent)`);
  }
  for (const f of r.failures) {
    if (f.count < 2 || f.tool !== 'Bash') continue;
    add(f.agent, f.project, 'commands', `- \`${clip(f.detail, 120)}\` failed ${f.count}×. TODO: write the command that works here, or "don't run this".`);
  }
  const editFails = new Map();
  for (const f of r.failures) if (f.agent === 'claude' && f.tool === 'Edit') editFails.set(f.project, (editFails.get(f.project) || 0) + f.count);
  for (const [p, n] of editFails) {
    if (n >= 3) add('claude', p, 'other', `- Re-read a file before editing it if it may have changed (Edit failed ${n}× in this project).`);
  }
  for (const l of r.loops) {
    add(l.agent, l.project, 'other', `- If the same ${clip(l.tool, 40)} call gives the same result twice, inspect the result and change the approach before retrying.`);
  }

  const lines = [
    '# aafaiai coach — project instruction suggestions',
    '',
    `Generated ${new Date().toISOString().slice(0, 10)}. Paste each block into the indicated file and fill in the TODOs.`,
    '',
  ];
  if (!byProject.size) lines.push('No suggestions for the sessions in this report.');
  for (const s of byProject.values()) {
    const file = s.agent === 'codex' ? 'AGENTS.md' : 'CLAUDE.md';
    lines.push(`## ${short(s.project)} · ${file}`, '', '```markdown');
    if (s.files.length) lines.push('## Key files', ...s.files.slice(0, 10), '');
    if (s.commands.length) lines.push('## Commands', ...s.commands.slice(0, 10), '');
    if (s.other.length) lines.push('## Working rules', ...new Set(s.other), '');
    lines.push('```', '');
  }
  lines.push('---', 'Made with aafaiai coach.');
  return lines.join('\n');
}
