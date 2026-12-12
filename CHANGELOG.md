# Changelog

All notable changes to aafaiai coach are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-12

### Added
- `--start "<task>"`: opens Claude Code or Codex (`--agent codex`) with a model that fits the task: small for quick work, stronger for hard work. Clear tasks are sorted by local word rules; unclear wording is judged by the agent's own small model. It affects the new session only. `--dry-run` shows the choice.

### Changed
- Hints in the report and after installing now say `npx aafaiai-coach`.
- The report and `--last` keep their colours when `FORCE_COLOR` is set.
- README: pictures of the report, `--last`, the loop guard, the alarm and the status line.

## [0.3.0] - 2026-12-11

### Added
- Live status line for Claude Code (`--install-statusline`): shows the current context size and session cost after every reply, and turns red with a `/compact` hint at 150k tokens (`AAFAIAI_WARN_TOKENS` to change). The installer backs up `settings.json`, never replaces another status line without `--force`, and `--uninstall-statusline` restores the previous one.
- `--last`: finds the command your most recent session kept retrying with the same error, shows "failed X of Y runs", the key error lines, and what to add to CLAUDE.md / AGENTS.md. Inside Claude Code it skips the session you are in.
- Loop guard (`--install-loopguard`): a Claude Code hook. When the same command fails 3 times in a session with the same error, Claude gets a note to stop retrying and find the cause (`AAFAIAI_LOOP_LIMIT` to change). It never blocks a command; other hooks are kept and settings are backed up.
- Alarm (`--install-alarm`): plays a sound and shows a notification when Claude Code or Codex finishes and waits for you, with the project and the agent's last message. Claude Code rings only after 30+ seconds of work. `--alarm-test` to try it, `--uninstall-alarm` to remove it.
- "Coach says" now leads with the biggest saving: sessions averaging over 150k tokens of context per request, and their share of recorded cost.
- Agent Wrapped (`--wrapped [year]`): a shareable 1080×1350 year-in-review card with active coding days, sessions, longest daily streak, and busiest weekday, counted in local time. It shows counts only, never project names, paths, titles, prompts or costs. Open the generated page and click Download PNG.

### Fixed
- The default report showed false alarms. "Commands that keep failing" listed commands that failed once, commands that never ran (blocked by a hook, the permission check or the sandbox), unnamed scripts, and failures with no error text; variations of one command with the same error are now grouped. "Loops" listed calls whose input was not recorded (so different calls looked identical), polling and page scrolling. "Files read again and again" listed the agent's own temp files.
- Codex `exec` results without an integer exit code are no longer counted as failures.
- The loop guard, alarm and status line did nothing when started through a symlinked folder (macOS temp folders, or a symlinked `~/.claude`).

## [0.2.0] - 2026-12-10

### Added
- Interactive HTML report (`--html`): search sessions by project, title or date, filter by agent, and sort by cost, recency or average context. Opens offline and runs no code except its own, which is pinned by a Content-Security-Policy hash.
- Codex `exec` script support: shell commands that current Codex versions run inside `exec` scripts are now analyzed, including failures, file reads and loops.
- `sed -n 'a,bp' file` and `head`/`tail -n N file` are recognized as file reads in Codex sessions.

### Fixed
- Codex sessions always showed 0 failed tools, because commands inside `exec` scripts were not parsed.
- `--days` and `--compare` counted a whole session in the period where it was last active. A session started months earlier showed its full cost under "last 30 days". Requests, tool calls, failures and cost are now counted in the period when they happened.
- Sessions and projects without a recorded cost are now ordered by tokens instead of arbitrarily.

### Changed
- `react` and `react-dom` are now dependencies, used to render the HTML report. They load only when `--html` is used.
- `aafaiai-coach --version` reads the version from `package.json`.

## [0.1.0] - 2026-12-10

### Added
- First release: local reports on Claude Code and Codex sessions with recorded cost, tokens, cache hit rate, context size per request, repeated file reads, failing commands, loops, and `CLAUDE.md` / `AGENTS.md` suggestions.
- Options: `--days`, `--compare`, `--project`, `--agent`, `--top`, `--html`, `--suggest`, `--json`, `--dir`.

[0.4.0]: https://github.com/kushal867/aafaiai-coach/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kushal867/aafaiai-coach/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kushal867/aafaiai-coach/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kushal867/aafaiai-coach/releases/tag/v0.1.0
