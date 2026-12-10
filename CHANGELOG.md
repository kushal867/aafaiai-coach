# Changelog

All notable changes to aafaiai coach are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Live status line for Claude Code (`--install-statusline`): shows the current context size and session cost after every reply, and turns red with a `/compact` hint at 150k tokens (`AAFAIAI_WARN_TOKENS` to change). The installer backs up `settings.json`, never replaces another status line without `--force`, and `--uninstall-statusline` restores the previous one.
- Agent Wrapped (`--wrapped [year]`): a shareable 1080×1350 year-in-review card with active coding days, sessions, longest daily streak, and busiest weekday, counted in local time. It shows counts only, never project names, paths, titles, prompts or costs. Open the generated page and click Download PNG.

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

[0.2.0]: https://github.com/kushal867/aafaiai-coach/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kushal867/aafaiai-coach/releases/tag/v0.1.0
