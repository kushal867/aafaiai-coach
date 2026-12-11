#!/usr/bin/env node
// Writes made-up Claude Code session logs for screenshots and demos. No real data.
//   node scripts/demo-logs.mjs <folder>
//   HOME=/home/dev FORCE_COLOR=1 node bin/aafaiai-coach.js --agent claude --dir <folder>
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/demo-logs.mjs <folder>');
  process.exit(1);
}

const DAY = 86400000;
const now = Date.now();
const home = '/home/dev/projects';

// [id, project, title, days ago, requests, avg context, cost USD, extras]
const sessions = [
  ['a1', 'shop-api', 'Add Stripe checkout flow', 3, 620, 310000, 48.2, { fails: [4, 'npm test', 'Error: DATABASE_URL is missing'], rereads: [['src/routes/checkout.ts', 5, 3200]] }],
  ['a2', 'web-app', 'Redesign the dashboard charts', 6, 410, 240000, 31.75, { rereads: [['src/components/Chart.tsx', 3, 2600]] }],
  ['a3', 'shop-api', 'Fix flaky payment tests', 9, 180, 96000, 9.4, { loop: 'npm run test:payments' }],
  ['a4', 'mobile', 'Push notifications for orders', 12, 120, 61000, 4.1, { fails: [3, 'pnpm build', 'sh: tsc: command not found'] }],
  ['a5', 'web-app', 'Add dark mode toggle', 14, 70, 42000, 2.35, {}],
  ['a6', 'docs', 'Write the API reference', 17, 60, 38000, 1.85, { rereads: [['openapi.yaml', 2, 4100]] }],
  ['a7', 'web-app', 'Fix login redirect', 20, 35, 30000, 1.1, {}],
  ['a8', 'shop-api', 'Upgrade to Node 22', 24, 48, 52000, 1.9, {}],
];

fs.mkdirSync(out, { recursive: true });
for (const [id, project, title, daysAgo, requests, ctx, cost, extra] of sessions) {
  const cwd = `${home}/${project}`;
  const start = now - daysAgo * DAY;
  let t = start;
  let n = 0;
  const rows = [];
  const tick = () => new Date((t += 4000 + (n % 7) * 1500)).toISOString();
  const base = () => ({ sessionId: id, cwd, timestamp: tick() });
  const call = (name, input, content, isError = false) => {
    const tid = `${id}-t${n}`;
    rows.push({ ...base(), type: 'assistant', message: { id: `${id}-m${n++}`, model: 'claude-opus', usage: usage(), content: [{ type: 'tool_use', id: tid, name, input }] } });
    rows.push({ ...base(), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid, content, is_error: isError }] } });
  };
  // Context grows during the session, averaging about ctx.
  const usage = () => {
    const grow = 0.4 + 1.2 * (n / requests);
    return { input_tokens: 40, cache_read_input_tokens: Math.round(ctx * grow * 0.96), cache_creation_input_tokens: Math.round(ctx * grow * 0.04), output_tokens: 180 };
  };

  rows.push({ ...base(), type: 'ai-title', aiTitle: title });
  rows.push({ ...base(), type: 'user', message: { content: title } });
  for (const [file, times, tokens] of extra.rereads || []) {
    for (let i = 0; i < times; i++) call('Read', { file_path: `${cwd}/${file}` }, 'x'.repeat(tokens * 4));
  }
  if (extra.fails) {
    const [times, command, error] = extra.fails;
    for (let i = 0; i < times; i++) {
      t += 4 * 60000; // a few minutes apart, as when the agent tries other things in between
      call('Bash', { command }, `Exit code 1\n${error}`, true);
    }
  }
  if (extra.loop) for (let i = 0; i < 3; i++) call('Bash', { command: extra.loop }, 'Tests: 2 failed, 41 passed');
  const files = ['src/index.ts', 'package.json', 'src/lib/db.ts', 'README.md', 'src/app.ts'];
  while (n < requests) {
    if (n % 3 === 0) call('Read', { file_path: `${cwd}/${files[n % files.length]}?v=${n}` }, 'x'.repeat(800));
    else if (n % 3 === 1) call('Bash', { command: `git diff --stat HEAD~${n % 5}` }, 'ok');
    else rows.push({ ...base(), type: 'assistant', message: { id: `${id}-m${n++}`, model: 'claude-opus', usage: usage(), content: [{ type: 'text', text: 'Working on it.' }] } });
    if (n % 50 === 0) rows.push({ ...base(), type: 'cost-state', totalCostUSD: +(cost * (n / requests)).toFixed(2) });
  }
  rows.push({ ...base(), type: 'cost-state', totalCostUSD: cost });
  const dir = path.join(out, cwd.replace(/\//g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
console.log(`Wrote ${sessions.length} made-up sessions to ${out}`);
