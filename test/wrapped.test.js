import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { wrappedStats, buildWrappedHtml, buildWrappedSvg } from '../src/wrapped.js';

// Timestamps built from local dates, so the test holds in every timezone.
const at = (month, day, hour = 12) => new Date(2026, month - 1, day, hour).toISOString();
const session = (agent, times, extra = {}) => ({
  agent,
  project: '/home/someone/secret-client-project',
  title: 'Fix the payment bug for ACME',
  contextSamples: times.map((timestamp) => ({ timestamp, inputTokens: 1000 })),
  ...extra,
});

const result = {
  sessions: [
    // Mon Jan 5 late at night, Tue Jan 6, Wed Jan 7 (x3) → a 3-day streak, Wednesday busiest
    session('claude', [at(1, 5, 23), at(1, 6), at(1, 7), at(1, 7, 14), at(1, 7, 16)]),
    session('codex', [at(1, 10), at(1, 11)]), // 2-day streak
    session('claude', [new Date(2025, 11, 31, 12).toISOString()]), // previous year: ignored
    session('claude', []), // no requests: not counted
  ],
};

test('counts active days, sessions, streak and busiest weekday in local time', () => {
  const s = wrappedStats(result, 2026, new Date(2026, 11, 10));
  assert.equal(s.activeDays, 5);
  assert.equal(s.sessions, 2);
  assert.equal(s.longestStreak, 3);
  assert.equal(s.requests, 7);
  assert.equal(s.busiestWeekday, 'Wednesday');
  assert.equal(s.firstDay, '2026-01-05');
  assert.deepEqual(s.agents, ['claude', 'codex']);
  assert.equal(s.inProgress, true);
});

test('streaks continue across month boundaries', () => {
  const s = wrappedStats({ sessions: [session('claude', [at(1, 30), at(1, 31), at(2, 1), at(2, 2)])] }, 2026);
  assert.equal(s.longestStreak, 4);
});

test('labels a finished year without "so far" and handles an empty year', () => {
  const past = wrappedStats(result, 2025, new Date(2026, 0, 2));
  assert.equal(past.inProgress, false);
  assert.equal(past.sessions, 1);
  assert.doesNotMatch(buildWrappedSvg(past), /so far/);
  assert.match(buildWrappedSvg(wrappedStats(result, 2026, new Date(2026, 5, 1))), /My 2026 so far/);

  const empty = wrappedStats(result, 2024, new Date(2026, 0, 2));
  assert.equal(empty.requests, 0);
  assert.equal(empty.busiestWeekday, null);
});

test('the card never contains project names, paths, titles or costs', () => {
  const html = buildWrappedHtml(wrappedStats(result, 2026, new Date(2026, 11, 10)));
  for (const secret of ['secret-client-project', '/home/someone', 'ACME', 'payment bug', '$']) {
    assert.ok(!html.includes(secret), `card leaked: ${secret}`);
  }
  assert.match(html, /Wednesday was my busiest coding day\./);
  assert.match(html, /Claude Code \+ Codex/);
});

test('the download script is the only script and is pinned by the CSP hash', () => {
  const html = buildWrappedHtml(wrappedStats(result, 2026, new Date(2026, 11, 10)));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const hash = createHash('sha256').update(scripts[0][1]).digest('base64');
  assert.ok(html.includes(`script-src 'sha256-${hash}'`));
  assert.match(html, /default-src 'none'/);
});
