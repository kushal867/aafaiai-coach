# aafaiai coach

[![CI](https://github.com/kushal867/aafaiai-coach/actions/workflows/ci.yml/badge.svg)](https://github.com/kushal867/aafaiai-coach/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/aafaiai-coach)](https://www.npmjs.com/package/aafaiai-coach)
[![Release](https://img.shields.io/github/v/release/kushal867/aafaiai-coach)](https://github.com/kushal867/aafaiai-coach/releases/latest)
[![License: MIT](https://img.shields.io/github/license/kushal867/aafaiai-coach)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Made in Nepal](https://img.shields.io/badge/made%20in-Nepal%20%F0%9F%87%B3%F0%9F%87%B5-DC143C)](https://github.com/kushal867/aafaiai-coach)

**Find out why your AI coding agent is expensive, and stop it wasting money while it works.**

![aafaiai coach report: cost per project and session, re-read files, failing commands, loops, and the biggest saving](docs/report.png)

<sub>Sample report from made-up sessions (`node scripts/demo-logs.mjs`). Your own report stays on your computer.</sub>

aafaiai coach reads your local Claude Code and Codex session logs and tells you where the tokens and money went. Then it helps live: it warns the agent when it keeps retrying a failing command, shows the context size as you work, and rings when the agent is done. Everything runs on your computer; nothing is uploaded (only `--start` passes your task to the agent you chose).

| | What it does |
|---|---|
| **Report** | Cost, tokens and context size per project and session, files the agent keeps re-reading, commands that keep failing, loops, and the single biggest saving |
| **`--last`** | Why did my last session go wrong? The command it kept retrying, and what to put in CLAUDE.md / AGENTS.md |
| **`--start`** | Opens Claude Code or Codex with a model that fits the task: small for a typo, strong for a refactor |
| **Loop guard** | A Claude Code hook: after the same command fails 3 times with the same error, the agent is told to stop retrying |
| **Status line** | Live context size and cost at the bottom of Claude Code, red with a `/compact` hint when it gets expensive |
| **Alarm** | A sound and a notification when Claude Code or Codex finishes and waits for you |
| **`--suggest`** | Draft CLAUDE.md / AGENTS.md lines from what went wrong |
| **Agent Wrapped** | A shareable year-in-review card, counts only |

Node.js 18 or newer is required.

## Quick start

```sh
npx aafaiai-coach                       # the report
npx aafaiai-coach --last                # why did my last session go wrong?
npx aafaiai-coach --start "fix the typo in README"   # right model for the task
npx aafaiai-coach --install-loopguard   # stop retry loops live
npx aafaiai-coach --html --suggest      # interactive report + CLAUDE.md drafts
```

![The interactive HTML report: cost cards, sessions you can search and sort, and cost by project](docs/html-report.png)

Open `aafaiai-coach-report.html` in your browser. Select a project in the cost breakdown or use **Explore sessions** to search, filter by agent, and sort by cost, recency, or average context. Expand a session to see its token trend and the input count for each recorded model request. The report works offline and includes project paths and command details from your logs.

## Why did my last session go wrong?

```bash
npx aafaiai-coach --last
```

Looks at your most recent session and finds the command the agent kept retrying with the same error:

![npx aafaiai-coach --last: npm test failed 4 of 4 runs with the same error, and the line to add to CLAUDE.md](docs/last.png)

Commands that never ran (blocked by a hook, the permission check or the sandbox) and the agent's own one-off scripts are not counted. Run inside Claude Code, it skips the session you are in. Add `--agent`, `--project` or `--json` as needed.

## Start with the right model for the work

```bash
npx aafaiai-coach --start "fix the typo in README"
npx aafaiai-coach --start "refactor the payment code" --agent codex
```

It reads your task, picks a model, and opens the agent in your terminal with the task already sent:

| Task | Claude Code | Codex |
|---|---|---|
| Quick: typo, rename, run the tests, a simple question | Haiku | the small model in your Codex model list, low effort |
| Normal: a feature, a bug fix | Sonnet | the first model in your list, medium effort |
| Hard: refactor, design, security, deep debugging | Opus | the first model in your list, high effort |
| Unclear | your default | your default |

- Clear tasks are sorted by simple word rules on your computer. When the rules can't tell (typos, slang, another language), the agent's own small model is asked for one word. That took about 2 seconds with Claude and 7 with Codex in our tests, and uses a little of your plan or API credit.
- It applies to the new session only. Your default model is not changed. See the choice without opening anything: `--dry-run`.
- The model is chosen at the start on purpose: switching in the middle makes the agent re-read the whole conversation without its cache. Start a new session when the kind of work changes.
- It is a guess from your words, not a guarantee. If the answer is too weak, use `/model` or start again with a stronger one.
- It works in the terminal, not in the VS Code or desktop panels. On Windows it needs `claude.exe` or `codex.exe` on your PATH.

## Loop guard: stop the agent retrying the same failing command

```bash
npx aafaiai-coach --install-loopguard
```

A Claude Code hook. When the same command fails 3 times in a session with the same error, Claude gets a note to stop retrying and find the cause or ask you, instead of burning tokens on a 4th, 5th and 6th try:

![The loop guard: npm test fails three times with the same error, the note appears, and Claude stops to ask](docs/loop-guard.gif)

<sub>Illustration of a session with the loop guard installed. The note is the hook's real text.</sub>

It never blocks a command, it only adds a note. Variations of a command (`cd app && npm test -- --watch=false`) count as the same command; a success resets the count; commands that never ran (blocked by a hook or the permission check) and the agent's own one-off scripts are ignored. Change the limit with `AAFAIAI_LOOP_LIMIT`. Your other hooks are kept and your settings are backed up first. Remove it with `--uninstall-loopguard`.

## Alarm: know when your agent is done

```bash
npx aafaiai-coach --install-alarm
```

![A desktop notification: Claude Code finished · shop-api](docs/alarm.png)

<sub>Illustration. The popup looks like your system's own notifications.</sub>

Go make tea. When Claude Code or Codex finishes and is waiting for you, your computer plays an alarm sound and shows a notification with the project name and the agent's last message. Claude Code rings only after 30+ seconds of work, so quick answers stay quiet (`AAFAIAI_ALARM_MIN_SECONDS` to change). Codex rings after every finished turn.

- Try the sound: `--alarm-test`. Pick your own sound: `AAFAIAI_ALARM_SOUND=/path/to/sound`. Ring several times: `AAFAIAI_ALARM_REPEAT=3`.
- Works on Linux (notify-send + PipeWire/PulseAudio), macOS and Windows. Only one agent: add `--agent claude` or `--agent codex`.
- Claude Code: adds a `Stop` hook and keeps your other hooks. Codex: adds one `notify` line to `~/.codex/config.toml`; if you already use `notify`, it is left alone. Both are backed up first. Remove with `--uninstall-alarm`.

## Live status line for Claude Code

See the context size and cost of your current session at the bottom of Claude Code, updated after every reply:

![The status line: green early in a session, red with a /compact hint once the context passes 150k tokens](docs/statusline.png)

Every request re-sends the whole context, so a large context makes each reply more expensive. The line is green while the context is small, yellow from about 80k tokens, and red with a `/compact` hint from 150k tokens. Set `AAFAIAI_WARN_TOKENS` to change the warning level.

```sh
npx aafaiai-coach --install-statusline     # add it to Claude Code
npx aafaiai-coach --uninstall-statusline   # remove it
```

The installer copies a small script into your Claude Code folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`) and adds the `statusLine` setting. It backs up `settings.json` first and never replaces an existing status line unless you add `--force`. Uninstalling puts back the status line you had before. The script only reads what Claude Code sends it and makes no network calls.

## Agent Wrapped

Your year with AI coding agents, as one shareable image:

```sh
npx aafaiai-coach --wrapped
```

This writes `aafaiai-wrapped-2026.html`. Open it and click **Download PNG** to save a 1080×1350 card with your active coding days, sessions, longest daily streak, and busiest weekday. Days are counted in your computer's timezone, and the card says "so far" while the year is in progress.

The card shows counts only. It never includes project names, file paths, session titles, prompts, or costs, so it is safe to post.

## Options

| Option | What it does |
| --- | --- |
| `--agent <name>` | Choose `claude`, `codex`, or `all`. The default scans both agents when their logs exist. |
| `--days <n>` | Activity from the last n days. Defaults to 30. Use 0 for all time. |
| `--compare` | Compare with the preceding period of equal length. Defaults to seven days. |
| `--project <text>` | Include just the projects whose paths contain this text. |
| `--top <n>` | Set the number of rows per section. The HTML session explorer shows more on demand. Defaults to 10. JSON includes all rows. |
| `--html [file]` | Write a standalone HTML report. Defaults to `aafaiai-coach-report.html`. |
| `--suggest [file]` | Write suggested `CLAUDE.md` and `AGENTS.md` instructions. Defaults to `aafaiai-coach-suggestions.md`. |
| `--json` | Print the analysis as JSON. |
| `--dir <path>` | Read a custom log folder for one agent. Defaults to the Claude format unless `--agent codex` is set. |
| `--wrapped [year]` | Make a shareable Agent Wrapped card for a year. Defaults to this year. Works with `--agent`, `--project`, and `--json`. |
| `--install-statusline` | Show live context size and cost in Claude Code. Add `--force` to replace an existing status line. |
| `--uninstall-statusline` | Remove the status line and restore any previous one. |

## What the numbers mean

- **Recorded cost** comes from Claude Code's session records. Missing costs appear as **Unavailable** (JSON `null`). Totals include sessions with a recorded cost, and the report shows that coverage. A logged cost can differ from your actual bill. Codex usage is shown in tokens because the supported logs do not provide a billing amount.
- **Context** includes uncached input and cached input. One user message can trigger several model requests. The JSON field `turns` counts recorded model requests and `contextSamples` contains each request's input-token count.
- **Repeated reads** are successful repeats of the same read call within a session. Token counts for their output are approximate. Codex read detection covers simple `cat`, `head`, `tail`, and `sed -n` reads, including commands run inside Codex `exec` scripts.
- **Time windows** count each model request, tool call, and failure in the period when it happened. A long session that spans several periods is split between them. Cost is split the same way, using the running totals Claude Code records during a session.
- **Suggestions** go into a separate Markdown report. Review them, fill in any TODOs, then paste the relevant blocks into your project's `CLAUDE.md` or `AGENTS.md`.

The default log folders are `~/.claude/projects` and `~/.codex/{sessions,archived_sessions}`. When set, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` replace those agents' configuration roots.

## Contributing

Ideas and fixes are welcome, and some issues are marked [good first issue](https://github.com/kushal867/aafaiai-coach/labels/good%20first%20issue). Tried it? [Tell us what it found](https://github.com/kushal867/aafaiai-coach/issues/6) (no need to share your report). If it saved you money, a ⭐ helps other people find it.

## For teams

Want this set up for your team: a cost review of your developers' Claude Code / Codex use, CLAUDE.md and AGENTS.md written for your projects, and the loop guard and status line installed? [Open a "Team setup" request](https://github.com/kushal867/aafaiai-coach/issues/new?title=Team%20setup) and aafaiai will get back to you.

Made in Nepal by **aafaiai**. MIT license.
