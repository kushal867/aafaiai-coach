# Contributing to aafaiai coach

Thanks for helping! Bug reports, ideas, and pull requests are all welcome.

## Set up

You need Node.js 18 or newer.

```bash
git clone https://github.com/kushal867/aafaiai-coach.git
cd aafaiai-coach
npm install
npm test
node bin/aafaiai-coach.js --days 7
```

## Project layout

| Path | What it does |
|---|---|
| `bin/aafaiai-coach.js` | Command-line options and output files |
| `src/parse.js` | Finds and reads Claude Code session logs |
| `src/codex.js` | Converts Codex logs, including `exec` scripts, to the shared format |
| `src/analyze.js` | Builds sessions, time windows, costs, and findings |
| `src/report.js` | Terminal report and `CLAUDE.md` / `AGENTS.md` suggestions |
| `src/html.js`, `src/report-browser.js`, `src/report.css` | HTML report |
| `test/` | Tests (`node:test`, no extra test framework) |

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Create a branch from `main`.
3. Add a test for what you changed. Log formats change often, so tests based on real log shapes are the most valuable.
4. Run `npm test`.
5. Open a pull request and fill in the template.

## Privacy rules

aafaiai coach reads people's private session logs, so:

- **Never commit real logs**, real file paths, or real costs. Build small made-up fixtures in the test instead.
- The tool must stay local: no network calls without an explicit option the user turns on.

## Releases

Maintainers bump the version with `npm version`, update `CHANGELOG.md`, tag `vX.Y.Z`, and publish a GitHub release.
