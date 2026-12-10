#!/usr/bin/env node
// Condense `aafaiai-coach --json` output into a short plain-text summary an agent can read.
// Usage: node summarize.mjs <report.json> [rows]
import fs from 'node:fs';

const [file, rowsArg] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node summarize.mjs <report.json> [rows]');
  process.exit(1);
}
const rows = Number(rowsArg) > 0 ? Number(rowsArg) : 5;
const r = JSON.parse(fs.readFileSync(file, 'utf8'));
const t = r.totals;

const tok = (n) => (n == null ? '—' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const usd = (n) => (n == null ? 'unknown' : '$' + n.toFixed(2));
const clip = (s, n = 110) => {
  s = String(s ?? '').replace(/\s+/g, ' ');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
const allIn = t.input + t.cacheRead + t.cacheWrite;
const out = [];
const head = (s) => out.push('', `## ${s}`);

out.push('# aafaiai coach summary');
out.push(`sessions: ${t.sessions} | recorded cost: ${usd(t.costUSD)} (${t.sessionsWithCost}/${t.sessions} sessions have a recorded cost)`);
out.push(`model requests: ${t.turns} | tokens in: ${tok(allIn)} | out: ${tok(t.output)} | cache hit: ${allIn ? Math.round((t.cacheRead / allIn) * 100) : 0}%`);
out.push(`failed tool calls: ${t.errors} | tool calls denied by user: ${t.denied}`);
if (r.previous) {
  const p = r.previous;
  out.push(`previous period: sessions ${p.sessions}, requests ${p.turns}, cost ${usd(p.costUSD)}`);
}

head(`Top sessions (cost, requests, avg input tokens per request)`);
for (const s of r.sessions.slice(0, rows)) {
  out.push(`- ${usd(s.costUSD)} | ${s.turns} req | avg ctx ${tok(s.avgContext)} | ${s.agent} | ${clip(s.title || s.id, 60)} | ${s.project}`);
}

head('Top projects');
for (const p of r.projects.slice(0, rows)) {
  out.push(`- ${usd(p.costUSD)} | ${p.sessions} sessions | ${tok(p.tokens)} tokens | ${p.errors} failures | ${p.project}`);
}

head('Files re-read (extra reads, approx tokens)');
if (!r.rereads.length) out.push('- none');
for (const x of r.rereads.slice(0, rows)) out.push(`- +${x.extraReads} | ~${tok(x.wastedTokens)} | ${x.file}`);

head('Repeated failures (count, tool, command or input)');
const repeated = r.failures.filter((f) => f.count > 1);
if (!repeated.length) out.push('- none repeated');
for (const f of repeated.slice(0, rows)) out.push(`- ${f.count}x | ${f.tool} | ${clip(f.detail)} | ${f.project}`);

head('Loops (same exact call N times in a row)');
if (!r.loops.length) out.push('- none');
for (const l of r.loops.slice(0, rows)) out.push(`- ${l.count}x | ${l.tool} | ${clip(l.detail, 80)} | session: ${clip(l.session, 40)}`);

console.log(out.join('\n'));
