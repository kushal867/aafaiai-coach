// Agent Wrapped: a shareable year-in-review card built from local session activity.
// The card shows counts only: no project names, paths, titles, prompts or costs.
import { createHash } from 'node:crypto';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = (n) => n.toLocaleString('en-US');

// All dates use the computer's local timezone, so a late-night session counts on the day the user lived it.
export function wrappedStats(result, year, now = new Date()) {
  const days = new Map(); // local day -> requests
  const weekdays = new Array(7).fill(0);
  const agents = new Set();
  let sessions = 0;
  let requests = 0;

  for (const s of result.sessions) {
    let active = false;
    for (const sample of s.contextSamples ?? []) {
      const d = new Date(sample.timestamp);
      if (Number.isNaN(d.getTime()) || d.getFullYear() !== year) continue;
      active = true;
      requests++;
      weekdays[d.getDay()]++;
      const key = dayKey(d);
      days.set(key, (days.get(key) || 0) + 1);
    }
    if (active) {
      sessions++;
      agents.add(s.agent);
    }
  }

  // Longest run of consecutive active days.
  const sorted = [...days.keys()].sort();
  let longestStreak = 0;
  let run = 0;
  let prev = null;
  for (const key of sorted) {
    const [y, m, d] = key.split('-').map(Number);
    const expected = prev ? dayKey(new Date(prev[0], prev[1] - 1, prev[2] + 1)) : null;
    run = key === expected ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    prev = [y, m, d];
  }

  const busiest = requests ? weekdays.indexOf(Math.max(...weekdays)) : null;
  return {
    year,
    inProgress: year === now.getFullYear(),
    activeDays: days.size,
    sessions,
    longestStreak,
    requests,
    busiestWeekday: busiest == null ? null : WEEKDAYS[busiest],
    firstDay: sorted[0] ?? null,
    agents: [...agents].sort(),
  };
}

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const agentNames = (agents) => agents.map((a) => (a === 'codex' ? 'Codex' : 'Claude Code')).join(' + ');

export function buildWrappedSvg(stats) {
  const label = stats.inProgress ? `${stats.year} so far` : String(stats.year);
  const font = "Ubuntu, 'Noto Sans', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const stat = (x, value, line1, line2) => `
    <text x="${x}" y="760" font-size="128" font-weight="700" fill="#ffffff" text-anchor="middle" letter-spacing="-4">${xml(value)}</text>
    <text x="${x}" y="830" font-size="34" fill="#a9b6d8" text-anchor="middle">${xml(line1)}</text>
    <text x="${x}" y="874" font-size="34" fill="#a9b6d8" text-anchor="middle">${xml(line2)}</text>`;
  const detail = stats.busiestWeekday ? `${stats.busiestWeekday} was my busiest coding day.` : '';
  const small = [`${fmt(stats.requests)} model requests`, agentNames(stats.agents)].filter(Boolean).join('  ·  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350" font-family="${font}">
  <defs>
    <radialGradient id="glowBlue" cx="1" cy="0" r="0.9"><stop offset="0" stop-color="#4f7cff" stop-opacity=".45"/><stop offset="1" stop-color="#4f7cff" stop-opacity="0"/></radialGradient>
    <radialGradient id="glowRed" cx="0" cy="1" r="0.8"><stop offset="0" stop-color="#e5294a" stop-opacity=".38"/><stop offset="1" stop-color="#e5294a" stop-opacity="0"/></radialGradient>
    <linearGradient id="logo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e5294a"/><stop offset="1" stop-color="#4f7cff"/></linearGradient>
    <linearGradient id="rule" x1="0" x2="1"><stop offset="0" stop-color="#e5294a"/><stop offset="1" stop-color="#4f7cff"/></linearGradient>
  </defs>
  <rect width="1080" height="1350" fill="#0b1430"/>
  <rect width="1080" height="1350" fill="url(#glowBlue)"/>
  <rect width="1080" height="1350" fill="url(#glowRed)"/>

  <rect x="88" y="84" width="48" height="48" rx="13" fill="url(#logo)"/>
  <text x="112" y="119" font-size="30" font-weight="800" fill="#fff" text-anchor="middle">a</text>
  <text x="154" y="118" font-size="30" font-weight="700" fill="#f3f6ff">aafaiai coach</text>

  <text x="88" y="300" font-size="32" font-weight="700" fill="#e5294a" letter-spacing="7">AGENT WRAPPED</text>
  <text x="88" y="400" font-size="84" font-weight="700" fill="#ffffff" letter-spacing="-2">My ${xml(label)}</text>
  <text x="88" y="492" font-size="84" font-weight="700" fill="#ffffff" letter-spacing="-2">with AI coding agents</text>
  <rect x="88" y="548" width="200" height="8" rx="4" fill="url(#rule)"/>

  <rect x="88" y="620" width="904" height="300" rx="32" fill="#16244f" stroke="#26386d" stroke-width="2"/>
  <line x1="389" y1="660" x2="389" y2="880" stroke="#26386d" stroke-width="2"/>
  <line x1="691" y1="660" x2="691" y2="880" stroke="#26386d" stroke-width="2"/>
  ${stat(238, fmt(stats.activeDays), 'active', 'coding days')}
  ${stat(540, fmt(stats.sessions), 'agent', 'sessions')}
  ${stat(842, fmt(stats.longestStreak), 'day longest', 'streak')}

  <text x="88" y="1020" font-size="46" font-weight="700" fill="#ffffff">${xml(detail)}</text>
  <text x="88" y="1080" font-size="32" fill="#a9b6d8">${xml(small)}</text>

  <line x1="88" y1="1180" x2="992" y2="1180" stroke="#26386d" stroke-width="2"/>
  <text x="88" y="1250" font-size="30" fill="#a9b6d8">Get yours: <tspan fill="#ffffff" font-weight="700">github.com/kushal867/aafaiai-coach</tspan></text>
</svg>`;
}

export function buildWrappedHtml(stats) {
  const svg = buildWrappedSvg(stats);
  const file = `aafaiai-wrapped-${stats.year}.png`;
  const script = `(() => {
  const button = document.getElementById('download');
  const status = document.getElementById('status');
  button.addEventListener('click', () => {
    const svg = document.querySelector('#card svg');
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;
      canvas.getContext('2d').drawImage(img, 0, 0, 1080, 1350);
      canvas.toBlob((blob) => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = ${JSON.stringify(file)};
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        status.textContent = 'Saved ${file} to your downloads.';
      }, 'image/png');
    };
    img.onerror = () => { status.textContent = 'Could not create the image. Take a screenshot of the card instead.'; };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  });
})();`;
  const hash = createHash('sha256').update(script).digest('base64');
  const csp = `default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Agent Wrapped ${stats.year} · aafaiai coach</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; gap: 1.25rem; padding: 2rem 1rem; box-sizing: border-box; background: #070d22; color: #f3f6ff; font: 16px/1.5 system-ui, sans-serif; }
  #card { width: min(100%, 540px); aspect-ratio: 1080 / 1350; border-radius: 18px; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  #card svg { width: 100%; height: 100%; display: block; }
  .actions { text-align: center; }
  button { font: 600 1.05rem system-ui, sans-serif; padding: .85rem 1.6rem; border: 0; border-radius: 999px; background: #f3f6ff; color: #0b1430; cursor: pointer; }
  button:focus-visible { outline: 3px solid #4f7cff; outline-offset: 3px; }
  p { margin: .6rem 0 0; color: #a9b6d8; font-size: .9rem; max-width: 34rem; }
</style>
</head>
<body>
<div id="card" role="img" aria-label="Agent Wrapped card: ${stats.activeDays} active coding days, ${stats.sessions} sessions, ${stats.longestStreak} day longest streak">${svg}</div>
<div class="actions">
  <button id="download" type="button">Download PNG</button>
  <p id="status" role="status">The card shows counts only: no project names, file paths, prompts or costs.</p>
</div>
<script>${script}</script>
</body>
</html>
`;
}
